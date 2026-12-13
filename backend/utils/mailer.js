// Transactional email via Resend REST API (no SDK dep — fetch is native).
// Delivery goes through a durable Mongo outbox: every message is persisted
// first, then sent (immediately on enqueue, or by the sweeper for retries).
// No-op when RESEND_API_KEY is unset (local dev default).
const mongoose = require('mongoose');
const crypto = require('crypto');
const { logger } = require('../logger');

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM || 'CarMatch <carmatch@bradleymatera.dev>';
const SITE_URL = process.env.SITE_URL || 'https://bradleymatera.github.io/car-match';
const MAX_ATTEMPTS = 5;

const getOutbox = () => mongoose.models.EmailOutbox || null;
const getSuppression = () => mongoose.models.EmailSuppression || null;
const dbReady = () => mongoose.connection.readyState === 1;

const WORKER_ID = crypto.randomBytes(6).toString('hex');
const LEASE_MS = 2 * 60 * 1000; // claim expires after 2 min; reclaimed by next sweep
const RETENTION_MS = 30 * 24 * 3600 * 1000; // redacted terminal records kept 30d

const sendViaResend = async ({ to, subject, text, html }) => {
  if (!RESEND_API_KEY) return { skipped: true };
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: EMAIL_FROM, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      logger.warn('email send failed', { status: resp.status, err: body.slice(0, 120) });
      return { ok: false, error: `resend ${resp.status}` };
    }
    const data = await resp.json().catch(() => ({}));
    return { ok: true, id: data.id };
  } catch (e) {
    logger.warn('email send error', { error: e.message });
    return { ok: false, error: e.message };
  }
};

// Terminal handling: erase message bodies (they can carry live tokens/links)
// and schedule the redacted record for TTL purge.
const TERMINAL_UPDATE = { $unset: { html: '', text: '' }, $set: { purgeAt: new Date(Date.now() + RETENTION_MS) } };

const processOutboxDoc = async (doc) => {
  const Outbox = getOutbox();
  const Suppression = getSuppression();
  // Recheck suppression at dispatch — an address suppressed after enqueue
  // must never be mailed.
  if (Suppression) {
    const suppressed = await Suppression.exists({ email: String(doc.to).toLowerCase() });
    if (suppressed) {
      await Outbox.updateOne({ _id: doc._id }, {
        $set: { status: 'suppressed', lastError: 'suppressed', purgeAt: new Date(Date.now() + RETENTION_MS) },
        $unset: { html: '', text: '' },
      });
      return;
    }
  }
  const result = await sendViaResend(doc);
  if (result.ok) {
    await Outbox.updateOne({ _id: doc._id }, {
      $set: { status: 'sent', resendId: result.id, sentAt: new Date(), lastError: null, purgeAt: new Date(Date.now() + RETENTION_MS) },
      $unset: { html: '', text: '' },
    });
    return;
  }
  const attempts = (doc.attempts || 0) + 1;
  const failed = result.skipped || attempts >= MAX_ATTEMPTS;
  await Outbox.updateOne({ _id: doc._id }, {
    $set: {
      status: failed ? 'failed' : 'pending',
      attempts,
      lastError: result.error || 'skipped',
      nextAttemptAt: new Date(Date.now() + Math.min(3600, Math.pow(2, attempts)) * 60 * 1000),
      ...(failed ? { purgeAt: new Date(Date.now() + RETENTION_MS) } : {}),
      claimedAt: null, claimedBy: null,
    },
    ...(failed ? { $unset: { html: '', text: '' } } : {}),
  });
};

// Atomically lease one due row to this worker. Returns the claimed doc or null.
const claimOutboxDoc = async () => {
  const Outbox = getOutbox();
  const now = new Date();
  const leaseCutoff = new Date(now.getTime() - LEASE_MS);
  return Outbox.findOneAndUpdate(
    {
      status: 'pending',
      nextAttemptAt: { $lte: now },
      $or: [{ claimedAt: null }, { claimedAt: { $exists: false } }, { claimedAt: { $lt: leaseCutoff } }],
    },
    { $set: { claimedAt: now, claimedBy: WORKER_ID } },
    { sort: { createdAt: 1 }, new: true }
  );
};

// Enqueue-and-attempt: durable first, best-effort immediate send, sweeper
// covers retries. Without a DB the message is dropped with a recorded error —
// a direct send would bypass suppression checks.
const enqueueEmail = async ({ to, subject, text, html, kind = 'notification' }) => {
  if (!to || !subject) return { skipped: true };
  const Outbox = getOutbox();
  const Suppression = getSuppression();
  if (!dbReady() || !Outbox) {
    logger.warn('email dropped — outbox unavailable', { kind });
    return { ok: false, error: 'outbox-unavailable' };
  }

  const toNorm = to.toLowerCase();
  if (Suppression) {
    const suppressed = await Suppression.exists({ email: toNorm });
    if (suppressed) {
      // Record suppression without retaining the message bodies.
      await Outbox.create({ to: toNorm, kind, status: 'suppressed', lastError: 'suppressed', purgeAt: new Date(Date.now() + RETENTION_MS) });
      return { ok: false, suppressed: true };
    }
  }
  const doc = await Outbox.create({ to: toNorm, subject, text, html, kind });
  // Claim before sending so a concurrent sweep can't pick the same row.
  const claimed = await Outbox.findOneAndUpdate(
    { _id: doc._id, status: 'pending' },
    { $set: { claimedAt: new Date(), claimedBy: WORKER_ID } },
    { new: true }
  );
  if (claimed) await processOutboxDoc(claimed).catch(e => logger.warn('outbox process error', { error: e.message }));
  return { ok: true, queued: true };
};

// 60s sweeper for retries. Relies on --no-cpu-throttling to keep ticking
// between requests; every tick drains up to `batch` due messages via atomic
// claims, so overlapping ticks and sibling instances cannot double-send.
const startOutboxWorker = ({ intervalMs = 60000, batch = 10 } = {}) => {
  return setInterval(async () => {
    try {
      if (!dbReady() || !getOutbox()) return;
      for (let i = 0; i < batch; i++) {
        const doc = await claimOutboxDoc();
        if (!doc) break;
        await processOutboxDoc(doc);
      }
    } catch (e) {
      logger.warn('outbox sweep error', { error: e.message });
    }
  }, intervalMs);
};

// sendEmail keeps its signature for callers; now durable when Mongo is up.
const sendEmail = enqueueEmail;

const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Generic subject — activity details stay behind sign-in (a wrong mailbox or
// a shared lock screen must not reveal sender names, titles or associations).
const notificationEmail = ({ text, link }) => ({
  subject: 'New activity on CarMatch',
  text: `You have new activity on CarMatch. Sign in to view details: ${SITE_URL}${link || ''}\n\n— CarMatch`,
  html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#0b0b0f;color:#e8e8ec;border-radius:8px">
  <div style="font-size:12px;letter-spacing:2px;color:#f0a500;text-transform:uppercase;margin-bottom:12px">CarMatch</div>
  <p style="font-size:15px;line-height:1.5;margin:0 0 16px">${esc(text)}</p>
  ${link ? `<a href="${SITE_URL}${esc(link)}" style="display:inline-block;background:#e10600;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">View on CarMatch</a>` : ''}
  <p style="font-size:11px;color:#828a95;margin-top:24px">You're receiving this because of your CarMatch notification preferences.</p>
</div>`,
});

const shell = (bodyHtml) => `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#0b0b0f;color:#e8e8ec;border-radius:8px">
  <div style="font-size:12px;letter-spacing:2px;color:#f0a500;text-transform:uppercase;margin-bottom:12px">CarMatch</div>
  ${bodyHtml}
</div>`;

const ctaButton = (href, label) => `<a href="${href}" style="display:inline-block;background:#e10600;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">${esc(label)}</a>`;

const passwordResetEmail = ({ link }) => {
  const url = `${SITE_URL}${link}`;
  return {
    subject: 'Reset your CarMatch password',
    text: `Someone requested a password reset for your CarMatch account.\n\nReset your password: ${url}\n\nThis link expires in 1 hour. If you didn't request this, you can ignore this email — your password won't change.\n\n— CarMatch`,
    html: shell(`<p style="font-size:15px;line-height:1.5;margin:0 0 16px">Someone requested a password reset for your CarMatch account.</p>
  <p style="margin:0 0 16px">${ctaButton(url, 'Reset password')}</p>
  <p style="font-size:11px;color:#828a95">This link expires in 1 hour. If you didn't request this, ignore this email — your password won't change.</p>`),
  };
};

const verifyEmailEmail = ({ link, name }) => {
  const url = `${SITE_URL}${link}`;
  return {
    subject: 'Welcome to CarMatch — verify your email',
    text: `Hey ${name || 'driver'},\n\nWelcome to CarMatch! Verify this email address to secure your account:\n\n${url}\n\nThis link expires in 24 hours.\n\n— CarMatch`,
    html: shell(`<p style="font-size:15px;line-height:1.5;margin:0 0 16px">Hey ${esc(name || 'driver')} — welcome to CarMatch. Verify this email address to secure your account:</p>
  <p style="margin:0 0 16px">${ctaButton(url, 'Verify email')}</p>
  <p style="font-size:11px;color:#828a95">This link expires in 24 hours. If you didn't create this account, ignore this email.</p>`),
  };
};

const securityEmail = ({ text, link }) => ({
  subject: 'CarMatch security alert',
  text: `${text}\n\nIf this wasn't you, secure your account immediately: ${SITE_URL}${link || '/forgot-password'}\n\n— CarMatch`,
  html: shell(`<p style="font-size:15px;line-height:1.5;margin:0 0 16px">${esc(text)}</p>
  <p style="margin:0 0 16px">${ctaButton(`${SITE_URL}${link || '/login'}`, 'Review account')}</p>
  <p style="font-size:11px;color:#828a95">If this wasn't you, reset your password immediately.</p>`),
});

// Resend (svix) webhook signature verification — signature is over
// `${id}.${timestamp}.${rawBody}` with the whsec_ base64 secret.
const verifyResendSignature = (rawBody, headers, secret = process.env.RESEND_WEBHOOK_SECRET) => {
  if (!secret) return false;
  const id = headers['svix-id'];
  const timestamp = headers['svix-timestamp'];
  const signatures = headers['svix-signature'];
  if (!id || !timestamp || !signatures) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  try {
    const secretBytes = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
    const expected = crypto.createHmac('sha256', secretBytes)
      .update(`${id}.${timestamp}.${rawBody}`).digest('base64');
    return signatures.split(' ').some(s => {
      const candidate = s.split(',')[1];
      return candidate && crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(expected));
    });
  } catch { return false; }
};

module.exports = { sendEmail, enqueueEmail, sendViaResend, startOutboxWorker, verifyResendSignature, notificationEmail, passwordResetEmail, verifyEmailEmail, securityEmail, shell, ctaButton };
