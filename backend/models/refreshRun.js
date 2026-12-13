const mongoose = require('mongoose');

// Persisted refresh-run record (SRE-02). Replaces process-local job state:
// a second Cloud Run instance sees the same lease and cannot start a
// duplicate paid SerpAPI run or report a falsely-idle status. An expired
// lease marks the run failed so a dead worker is reclaimable.
const RefreshRunSchema = new mongoose.Schema({
  runId: { type: String, required: true, unique: true },
  kind: { type: String, enum: ['events', 'businesses'], required: true },
  scope: { type: String, default: 'default' },
  status: { type: String, enum: ['running', 'succeeded', 'failed'], required: true, index: true },
  ownerInstance: { type: String },
  leaseUntil: { type: Date },
  deadline: { type: Date },
  queryCount: { type: Number },
  counts: { type: mongoose.Schema.Types.Mixed },
  result: { type: mongoose.Schema.Types.Mixed },
  error: { type: String },
  startedAt: { type: Date },
  finishedAt: { type: Date },
  createdAt: { type: Date, default: Date.now },
});
// Latest-run lookups for the status endpoint
RefreshRunSchema.index({ kind: 1, createdAt: -1 });
// One live run per kind — the atomic claim against duplicate triggers
RefreshRunSchema.index(
  { kind: 1 },
  { unique: true, partialFilterExpression: { status: 'running' } }
);
// Run history retention — 60 days
RefreshRunSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 24 * 3600 });

const RefreshRun = mongoose.models.RefreshRun || mongoose.model('RefreshRun', RefreshRunSchema);
module.exports = { RefreshRun };
