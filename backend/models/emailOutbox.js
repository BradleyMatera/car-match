const mongoose = require('mongoose');

// Durable outbound-mail queue. Fire-and-forget fetch() during a request is
// unreliable on Cloud Run (instance can freeze between requests); a persisted
// row + sweeper guarantees eventual delivery or a recorded failure.
const EmailOutboxSchema = new mongoose.Schema({
  to: { type: String, required: true, index: true },
  subject: { type: String, required: true },
  text: String,
  html: String,
  kind: { type: String, default: 'notification' }, // notification|security|lifecycle
  status: { type: String, enum: ['pending', 'sent', 'failed', 'suppressed'], default: 'pending', index: true },
  attempts: { type: Number, default: 0 },
  lastError: String,
  resendId: String,
  sentAt: Date,
  nextAttemptAt: { type: Date, default: Date.now, index: true },
}, { timestamps: true });

module.exports = mongoose.models.EmailOutbox || mongoose.model('EmailOutbox', EmailOutboxSchema);
