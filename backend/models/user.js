const mongoose = require('mongoose');

const LocationSchema = new mongoose.Schema({
  city: String,
  state: String,
  geoCoordinates: { lat: Number, lon: Number },
}, { _id: false });

const ActivitySchema = new mongoose.Schema({
  messageCountToday: { type: Number, default: 0 },
  lastMessageDate: { type: String, default: null },
}, { _id: false });

const CarSchema = new mongoose.Schema({
  id: Number,
  name: String,
  make: String,
  model: String,
  year: Number,
  description: String,
  photos: [String],
}, { _id: false });

const PreferencesNotificationsSchema = new mongoose.Schema({
  messagesEmail: { type: Boolean, default: true },
  forumRepliesEmail: { type: Boolean, default: true },
  eventRemindersEmail: { type: Boolean, default: true },
}, { _id: false });

const PreferencesPrivacySchema = new mongoose.Schema({
  showProfile: { type: Boolean, default: true },
  showEmail: { type: Boolean, default: false },
  searchable: { type: Boolean, default: true },
}, { _id: false });

const PreferencesDisplaySchema = new mongoose.Schema({
  theme: { type: String, enum: ['light','dark','system'], default: 'system' },
  textSize: { type: String, enum: ['normal','large'], default: 'normal' },
}, { _id: false });

const ConnectionsSchema = new mongoose.Schema({
  instagram: String,
  twitter: String,
  website: String,
}, { _id: false });

const PreferencesSchema = new mongoose.Schema({
  notifications: { type: PreferencesNotificationsSchema, default: () => ({}) },
  privacy: { type: PreferencesPrivacySchema, default: () => ({}) },
  display: { type: PreferencesDisplaySchema, default: () => ({}) },
  connections: { type: ConnectionsSchema, default: () => ({}) },
}, { _id: false });

const UserSchema = new mongoose.Schema({
  mockId: String, // e.g., 'user1' from mock data
  username: { type: String, index: true, unique: true },
  email: { type: String },
  password: String, // bcrypt hash (default for seeded users)
  name: String,
  displayTag: String,
  gender: String,
  location: LocationSchema,
  premiumStatus: { type: Boolean, default: false },
  developerOverride: { type: Boolean, default: false },
  activityMetadata: ActivitySchema,
  biography: String,
  profileImage: String,
  carInterests: [String],
  cars: [CarSchema],
  role: { type: String, enum: ['user', 'moderator', 'admin'], default: 'user' },
  savedListings: { type: [String], default: [] },
  emailVerified: { type: Boolean, default: false },
  // Staged address awaiting proof of mailbox ownership. Recovery and
  // notifications keep using the verified `email` until this is promoted
  // by a matched verification transaction (prevents typo recovery hijack).
  pendingEmail: { type: String, default: null },
  passwordChangedAt: { type: Date, default: null },
  accountType: { type: String, enum: ['member', 'seed', 'demo', 'system', 'admin'], default: 'member' },
  following: { type: [String], default: [] },
  suspended: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
  lastLoginTimestamp: { type: String, default: null },
  preferences: { type: PreferencesSchema, default: () => ({}) },
});

// Enforce email uniqueness only when email exists
UserSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } });
UserSchema.index({ role: 1 });
UserSchema.index({ accountType: 1 });

module.exports = mongoose.models.User || mongoose.model('User', UserSchema);
