const mongoose = require('mongoose');

// Durable outbound-mail queue. Fire-and-forget fetch() during a request is
// unreliable on Cloud Run (instance can freeze between requests); a persisted
// row + sweeper guarantees eventual delivery or a recorded failure.
const EmailOutboxSchema = new mongoose.Schema({
  to: { type: String, required: true, index: true },
  subject: { type: String },
  text: String,
  html: String,
  kind: { type: String, default: 'notification' }, // notification|security|lifecycle
  status: { type: String, enum: ['pending', 'sent', 'failed', 'suppressed'], default: 'pending', index: true },
  attempts: { type: Number, default: 0 },
  lastError: String,
  resendId: String,
  sentAt: Date,
  nextAttemptAt: { type: Date, default: Date.now, index: true },
  // Lease fields: a worker must claim a row before sending so the immediate
  // sender, overlapping ticks and sibling instances cannot double-send.
  claimedAt: Date,
  claimedBy: String,
  // Set on terminal states (sent/failed/suppressed); TTL index purges the
  // redacted record after retention. Message bodies are erased at terminal.
  purgeAt: Date,
}, { timestamps: true });

EmailOutboxSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.models.EmailOutbox || mongoose.model('EmailOutbox', EmailOutboxSchema);
