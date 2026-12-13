const mongoose = require('mongoose');

// Member-to-member blocking. Enforced symmetrically: either direction
// prevents new direct contact and blocks-derived notifications.
const UserBlockSchema = new mongoose.Schema({
  blockerId: { type: String, required: true, index: true },
  blockerUsername: { type: String },
  blockedId: { type: String, required: true, index: true },
  blockedUsername: { type: String },
  createdAt: { type: Date, default: Date.now },
});
UserBlockSchema.index({ blockerId: 1, blockedId: 1 }, { unique: true });

const REPORT_REASONS = ['spam', 'harassment', 'scam', 'impersonation', 'inappropriate', 'other'];
const REPORT_TARGETS = ['message', 'listing', 'user', 'business'];

// Typed abuse case outside the forum report path. A restricted evidence
// snapshot is stored at filing time so staff review survives edits or
// deletes by the subject; the whole case (evidence included) expires 90
// days after filing via TTL index. The reporter's identity is never
// surfaced to the subject — reports are only read by admins and the
// reporter's own case list.
const AbuseReportSchema = new mongoose.Schema({
  caseId: { type: String, required: true, unique: true },
  targetType: { type: String, enum: REPORT_TARGETS, required: true },
  targetId: { type: String, required: true },
  reason: { type: String, enum: REPORT_REASONS, required: true },
  details: { type: String, maxlength: 1000, default: '' },
  reporterId: { type: String, required: true, index: true },
  reporterUsername: { type: String },
  subjectUserId: { type: String },
  subjectUsername: { type: String },
  evidence: { type: mongoose.Schema.Types.Mixed },
  status: { type: String, enum: ['pending', 'resolved', 'dismissed'], default: 'pending', index: true },
  createdAt: { type: Date, default: Date.now },
});
// Dedupe: one open case per reporter per target
AbuseReportSchema.index({ reporterId: 1, targetType: 1, targetId: 1, status: 1 });
// Evidence + case retention deadline: 90 days
AbuseReportSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

const UserBlock = mongoose.models.UserBlock || mongoose.model('UserBlock', UserBlockSchema);
const AbuseReport = mongoose.models.AbuseReport || mongoose.model('AbuseReport', AbuseReportSchema);

module.exports = { UserBlock, AbuseReport, REPORT_REASONS, REPORT_TARGETS };
