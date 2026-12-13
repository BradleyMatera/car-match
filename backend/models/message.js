const mongoose = require('mongoose');

const MessageSchema = new mongoose.Schema({
  senderId: mongoose.Schema.Types.Mixed, // string from mock or number from seeded demo
  senderUsername: String,
  senderEffectivePremiumStatus: Boolean,
  recipientId: mongoose.Schema.Types.Mixed,
  recipientUsername: String,
  recipientEffectivePremiumStatus: Boolean,
  text: String,
  timestamp: { type: Date, default: Date.now },
  read: { type: Boolean, default: false },
  category: String,
  systemMessage: { type: Boolean, default: false },
}, { timestamps: true });

MessageSchema.index({ recipientId: 1, timestamp: -1 });
MessageSchema.index({ senderId: 1, timestamp: -1 });
MessageSchema.index({ recipientId: 1, read: 1 });

module.exports = mongoose.models.Message || mongoose.model('Message', MessageSchema);

