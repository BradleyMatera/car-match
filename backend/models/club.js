const mongoose = require('mongoose');

const ClubMemberSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  username: String,
  joinedAt: Date,
}, { _id: false });

const ClubSchema = new mongoose.Schema({
  name: { type: String, required: true, index: true },
  tag: String, // short badge, e.g. "JDM IL"
  description: String,
  city: String,
  state: String,
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  ownerUsername: String,
  members: [ClubMemberSchema], // owner is always a member
}, { timestamps: true });

module.exports = mongoose.models.Club || mongoose.model('Club', ClubSchema);
