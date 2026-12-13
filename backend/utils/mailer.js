// Transactional email via Resend REST API (no SDK dep — fetch is native).
// No-op when RESEND_API_KEY is unset (local dev default).
const { logger } = require('../logger');

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM || 'CarMatch <carmatch@bradleymatera.dev>';
const SITE_URL = process.env.SITE_URL || 'https://bradleymatera.github.io/car-match';

const sendEmail = async ({ to, subject, text, html }) => {
  if (!to || !subject) return { skipped: true };
  if (!RESEND_API_KEY) {
    logger.info('email skipped (no RESEND_API_KEY)', { to, subject });
    return { skipped: true };
  }
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: EMAIL_FROM, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      logger.warn('email send failed', { status: resp.status, to, subject, body: body.slice(0, 200) });
      return { ok: false };
    }
    return { ok: true };
  } catch (e) {
    logger.warn('email send error', { error: e.message, to, subject });
    return { ok: false };
  }
};

const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const notificationEmail = ({ text, link }) => ({
  subject: text,
  text: `${text}\n\nView on CarMatch: ${SITE_URL}${link || ''}\n\n— CarMatch`,
  html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#0b0b0f;color:#e8e8ec;border-radius:8px">
  <div style="font-size:12px;letter-spacing:2px;color:#f0a500;text-transform:uppercase;margin-bottom:12px">CarMatch</div>
  <p style="font-size:15px;line-height:1.5;margin:0 0 16px">${esc(text)}</p>
  ${link ? `<a href="${SITE_URL}${esc(link)}" style="display:inline-block;background:#e10600;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">View on CarMatch</a>` : ''}
  <p style="font-size:11px;color:#828a95;margin-top:24px">You're receiving this because of your CarMatch notification preferences.</p>
</div>`,
});

module.exports = { sendEmail, notificationEmail };
