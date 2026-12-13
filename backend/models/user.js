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

const JournalEntrySchema = new mongoose.Schema({
  id: String,
  type: { type: String, enum: ['maintenance', 'upgrade', 'event', 'note'], default: 'note' },
  date: String, // YYYY-MM-DD
  title: String,
  note: String,
  cost: Number,
  odometer: Number,
}, { _id: false });

const CarSchema = new mongoose.Schema({
  id: mongoose.Schema.Types.Mixed, // legacy numeric ids + 'car-<ts>' client ids
  name: String,
  make: String,
  model: String,
  year: Number,
  description: String,
  photos: [String],
  journal: [JournalEntrySchema],
}, { _id: false });

// Shape mirrors utils/preferences.js DEFAULTS — keep the two in sync.
// The Mixed subdocs below are intentionally permissive at the schema layer;
// `sanitizePreferencesPatch` is the actual gate on writes, and
// `mergeWithDefaults` normalizes legacy/partial docs on read.
const PreferencesSchema = new mongoose.Schema({
  notifications: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
  privacy: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
  display: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
  security: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
  connections: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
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
  // Revoke-others cutoff: tokens minted before this instant are rejected even
  // if they predate the session system (no sid claim). Matches the
  // passwordChangedAt invalidation pattern.
  sessionsRevokedAt: { type: Date, default: null },
  preferences: { type: PreferencesSchema, default: () => ({}) },
});

// Enforce email uniqueness only when email exists
UserSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } });
UserSchema.index({ role: 1 });
UserSchema.index({ accountType: 1 });

module.exports = mongoose.models.User || mongoose.model('User', UserSchema);
