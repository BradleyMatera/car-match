const mongoose = require('mongoose');

// Addresses we must not mail — populated by Resend bounce/complaint webhooks
// and manual admin action. Checked before every outbox send.
const EmailSuppressionSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, index: true },
  reason: { type: String, default: 'bounce' }, // bounce|complaint|manual
  detail: String,
}, { timestamps: true });

module.exports = mongoose.models.EmailSuppression || mongoose.model('EmailSuppression', EmailSuppressionSchema);
