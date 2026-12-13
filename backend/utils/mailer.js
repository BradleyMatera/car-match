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
const drainOutbox = async ({ limit = 25 } = {}) => {
  if (!dbReady() || !getOutbox()) return { processed: 0, skipped: 'db-unavailable' };
  let processed = 0;
  for (let i = 0; i < limit; i++) {
    const doc = await claimOutboxDoc();
    if (!doc) break;
    await processOutboxDoc(doc);
    processed++;
  }
  return { processed };
};

const startOutboxWorker = ({ intervalMs = 60000, batch = 10 } = {}) => {
  return setInterval(async () => {
    try {
      await drainOutbox({ limit: batch });
    } catch (e) {
      logger.warn('outbox sweep error', { error: e.message });
    }
  }, intervalMs);
};

// sendEmail keeps its signature for callers; now durable when Mongo is up.
const sendEmail = enqueueEmail;

const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escAttr = esc;

// Transactional shell — light-theme responsive layout (review T24-03
// reference): dark header with CarMatch wordmark + gold lane markings, one
// solid-red action, visible fallback URL, live text only, no remote artwork.
// activity=1 renders the preferences footer (optional mail only).
const txHtml = ({ heading, message, actionUrl, actionLabel, guidance, activity }) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting">
<style>@media screen and (max-width:480px){.pad{padding:24px 18px!important}h1{font-size:26px!important;line-height:32px!important}.button{display:block!important;text-align:center!important}}</style>
</head>
<body style="margin:0;padding:0;background:#eef0f3;font-family:Arial,Helvetica,sans-serif;color:#18212c">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${esc(heading)} — CarMatch</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#eef0f3"><tr><td align="center" style="padding:20px 8px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff" style="max-width:560px;table-layout:fixed">
<tr><td bgcolor="#121b27" style="padding:20px 28px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
<td style="font:bold italic 24px Arial,sans-serif;color:#ffffff">Car<span style="color:#ffc44d">Match</span></td>
<td width="66" align="right"><table aria-hidden="true" role="presentation" width="66" cellspacing="0" cellpadding="0" border="0"><tr style="font-size:1px;line-height:4px"><td width="10" bgcolor="#ffc44d">&nbsp;</td><td width="6">&nbsp;</td><td width="16" bgcolor="#ffc44d">&nbsp;</td><td width="6">&nbsp;</td><td width="28" bgcolor="#ffc44d">&nbsp;</td></tr></table></td>
</tr></table></td></tr>
<tr><td class="pad" style="padding:32px;font:16px/25px Arial,sans-serif;color:#18212c;overflow-wrap:anywhere">
<h1 style="margin:0 0 16px;font:bold 30px/36px Arial,sans-serif">${esc(heading)}</h1>
<p style="margin:0 0 24px">${esc(message)}</p>
${actionUrl ? `<table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin-bottom:24px"><tr><td bgcolor="#b51e24" style="border-radius:6px;mso-padding-alt:14px 22px">
<a class="button" href="${escAttr(actionUrl)}" style="display:inline-block;padding:14px 22px;color:#ffffff;font:bold 16px/22px Arial,sans-serif;text-decoration:none">${esc(actionLabel)}</a>
</td></tr></table>` : ''}
<p style="margin:0 0 22px;font:16px/24px Arial,sans-serif">${esc(guidance)}</p>
${actionUrl ? `<p style="margin:0 0 6px;font:14px/21px Arial,sans-serif;color:#465466">If the button doesn't work, copy this link into your browser.</p>
<a href="${escAttr(actionUrl)}" style="font:14px/21px Arial,sans-serif;color:#174f82;text-decoration:underline;word-break:break-all;overflow-wrap:anywhere">${esc(actionUrl)}</a>` : ''}
</td></tr>
<tr><td style="border-top:1px solid #d8dfe6;padding:20px 28px;font:14px/22px Arial,sans-serif;color:#465466">
${activity
  ? `You enabled activity emails from CarMatch.<br><a href="${escAttr(SITE_URL + '/profile')}" style="color:#174f82;text-decoration:underline">Manage email preferences</a>`
  : `CarMatch account security · Keep account links private.`}
</td></tr>
</table></td></tr></table></body></html>`;

const txText = ({ heading, message, actionUrl, actionLabel, guidance, activity }) =>
  `${heading}\n\n${message}\n\n${actionUrl ? `${actionLabel}: ${actionUrl}\n\n` : ''}${guidance}\n\n${activity ? `Manage email preferences: ${SITE_URL}/profile\n\n` : ''}— CarMatch`;

// Generic subject — activity details stay behind sign-in (a wrong mailbox or
// a shared lock screen must not reveal sender names, titles or associations).
const notificationEmail = ({ text, link }) => {
  const actionUrl = link ? `${SITE_URL}${link}` : SITE_URL;
  const t = {
    heading: 'New activity on CarMatch',
    message: 'You have new activity on CarMatch. Sign in to view the details.',
    actionUrl, actionLabel: 'View activity',
    guidance: 'Details stay behind sign-in for your privacy.',
    activity: true,
  };
  return { subject: 'New activity on CarMatch', text: txText(t), html: txHtml(t) };
};

const passwordResetEmail = ({ link }) => {
  const t = {
    heading: 'Reset your CarMatch password',
    message: 'Someone requested a password reset for your CarMatch account.',
    actionUrl: `${SITE_URL}${link}`, actionLabel: 'Reset password',
    guidance: 'This link expires in 1 hour. If you didn’t request this, ignore this email — your password won’t change.',
    activity: false,
  };
  return { subject: 'Reset your CarMatch password', text: txText(t), html: txHtml(t) };
};

const verifyEmailEmail = ({ link, name }) => {
  const t = {
    heading: 'Verify your CarMatch email',
    message: `Hey ${name || 'driver'} — confirm this mailbox belongs to you to secure your CarMatch account.`,
    actionUrl: `${SITE_URL}${link}`, actionLabel: 'Verify email',
    guidance: 'This link expires in 24 hours. If you didn’t create this account or request this change, ignore this email.',
    activity: false,
  };
  return { subject: 'Verify your CarMatch email', text: txText(t), html: txHtml(t) };
};

const securityEmail = ({ text, link }) => {
  const t = {
    heading: 'CarMatch security alert',
    message: text,
    actionUrl: `${SITE_URL}${link || '/forgot-password'}`, actionLabel: 'Secure my account',
    guidance: 'If this wasn’t you, reset your password immediately and review your recent account activity.',
    activity: false,
  };
  return { subject: 'CarMatch security alert', text: txText(t), html: txHtml(t) };
};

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

module.exports = { sendEmail, enqueueEmail, sendViaResend, startOutboxWorker, drainOutbox, verifyResendSignature, notificationEmail, passwordResetEmail, verifyEmailEmail, securityEmail, txHtml, txText };
