const mongoose = require('mongoose');

// One record per authenticated login. The JWT carries `sid`; middleware
// validates the session is still live, so revocation is a real kill rather
// than waiting out the token TTL. Doubles as the login-history source —
// revoked sessions remain listed (marked) until TTL expiry.
const SessionSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  createdAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now },
  ip: { type: String, default: '' },
  userAgent: { type: String, default: '' },
  label: { type: String, default: '' }, // coarse "Browser · OS" derived from UA
  revokedAt: { type: Date, default: null },
  revokedReason: { type: String, enum: ['user', 'revoke-others', 'password-change', 'account-deleted', 'expired'], default: null },
});
// Session history retention: 90 days.
SessionSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });
SessionSchema.index({ userId: 1, revokedAt: 1 });

module.exports = mongoose.models.Session || mongoose.model('Session', SessionSchema);
