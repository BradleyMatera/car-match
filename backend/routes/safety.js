// Member safety: user blocks + typed abuse reports (messages, marketplace,
// profiles, businesses). Dual-mode: blocks work in-memory for dev/tests;
// reports require Mongo (same contract as forum reports — 503 without it).
const express = require('express');
const mongoose = require('mongoose');
const crypto = require('crypto');
const { logger, securityEvent } = require('../logger');
const { isObjectIdLike } = require('../utils');
const { REPORT_REASONS, REPORT_TARGETS } = require('../models/safety');

const dbReady = () => mongoose.connection.readyState === 1;

// Shared by routes that must honor blocks (messages, social, notifications).
// Symmetric: a block in EITHER direction counts — once blocked, neither
// party can initiate contact.
function makeBlockChecker({ getUserBlockModel, userBlocks }) {
  return async function isBlockedBetween(a, b) {
    if (!a || !b || String(a) === String(b)) return false;
    const A = String(a), B = String(b);
    if (dbReady() && getUserBlockModel && getUserBlockModel()) {
      try {
        const hit = await getUserBlockModel().findOne({ $or: [
          { blockerId: A, blockedId: B },
          { blockerId: B, blockedId: A },
        ] }).lean();
        return !!hit;
      } catch (e) {
        logger.warn('Block check failed', { error: e });
        return false;
      }
    }
    return userBlocks.some(x =>
      (String(x.blockerId) === A && String(x.blockedId) === B) ||
      (String(x.blockerId) === B && String(x.blockedId) === A));
  };
}

// One-direction check for notification suppression: did `recipient` block `actor`?
function makeDirectionalChecker({ getUserBlockModel, userBlocks }) {
  return async function didBlock(recipient, actor) {
    if (!recipient || !actor || String(recipient) === String(actor)) return false;
    const R = String(recipient), A = String(actor);
    if (dbReady() && getUserBlockModel && getUserBlockModel()) {
      try {
        return !!(await getUserBlockModel().findOne({ blockerId: R, blockedId: A }).lean());
      } catch (e) {
        logger.warn('Block check failed', { error: e });
        return false;
      }
    }
    return userBlocks.some(x => String(x.blockerId) === R && String(x.blockedId) === A);
  };
}

const newCaseId = () => 'CM-' + crypto.randomBytes(4).toString('hex').toUpperCase();
const clip = (v, n) => String(v == null ? '' : v).slice(0, n);

module.exports = function createSafetyRoutes({
  authenticateToken, requireWritableStore, writeLimiter,
  getUserBlockModel, getAbuseReportModel, getUserModel,
  getMessageModel, getMarketplaceModel, getBusinessModel,
  userBlocks, users,
}) {
  const router = express.Router();

  // ── Blocks ──────────────────────────────────────────────────────────────
  router.post('/users/:id/block', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const targetId = String(req.params.id);
      const meId = String(req.user.id);
      if (targetId === meId) return res.status(400).json({ message: 'Cannot block yourself' });

      let target = null;
      if (dbReady() && getUserModel && getUserModel()) {
        const u = isObjectIdLike(targetId)
          ? await getUserModel().findById(targetId).lean().catch(() => null)
          : await getUserModel().findOne({ username: targetId }).lean().catch(() => null);
        if (!u) return res.status(404).json({ message: 'User not found' });
        target = { id: String(u._id), username: u.username };
      } else if (!users.some(u => String(u.id) === targetId || u.username === targetId)) {
        return res.status(404).json({ message: 'User not found' });
      } else {
        const u = users.find(u => String(u.id) === targetId || u.username === targetId);
        target = { id: String(u.id), username: u.username };
      }
      const blockedUsername = target.username;
      const blockedIdFinal = target.id;

      if (dbReady() && getUserBlockModel && getUserBlockModel()) {
        await getUserBlockModel().updateOne(
          { blockerId: meId, blockedId: blockedIdFinal },
          { $setOnInsert: { blockerId: meId, blockerUsername: req.user.username, blockedId: blockedIdFinal, blockedUsername, createdAt: new Date() } },
          { upsert: true }
        );
      } else {
        const exists = userBlocks.some(x => String(x.blockerId) === meId && String(x.blockedId) === blockedIdFinal);
        if (!exists) userBlocks.push({ blockerId: meId, blockerUsername: req.user.username, blockedId: blockedIdFinal, blockedUsername, createdAt: new Date().toISOString() });
      }
      securityEvent('User blocked', { requestId: req.requestId, blockerId: meId, blockedId: blockedIdFinal });
      res.status(201).json({ ok: true, blocked: true });
    } catch (e) {
      logger.error('Block error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error blocking user' });
    }
  });

  router.delete('/users/:id/block', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const targetId = String(req.params.id);
      const meId = String(req.user.id);
      if (dbReady() && getUserBlockModel && getUserBlockModel()) {
        await getUserBlockModel().deleteOne({ blockerId: meId, blockedId: targetId });
      } else {
        const i = userBlocks.findIndex(x => String(x.blockerId) === meId && String(x.blockedId) === targetId);
        if (i !== -1) userBlocks.splice(i, 1);
      }
      res.json({ ok: true, blocked: false });
    } catch (e) {
      logger.error('Unblock error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error unblocking user' });
    }
  });

  router.get('/users/me/blocks', authenticateToken, async (req, res) => {
    try {
      const meId = String(req.user.id);
      let rows;
      if (dbReady() && getUserBlockModel && getUserBlockModel()) {
        rows = await getUserBlockModel().find({ blockerId: meId }).sort({ createdAt: -1 }).limit(500).lean();
      } else {
        rows = userBlocks.filter(x => String(x.blockerId) === meId);
      }
      res.json({ data: rows.map(x => ({ userId: String(x.blockedId), username: x.blockedUsername || '', createdAt: x.createdAt })) });
    } catch (e) {
      logger.error('List blocks error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error listing blocks' });
    }
  });

  // ── Typed abuse reports ─────────────────────────────────────────────────
  router.post('/reports', writeLimiter, authenticateToken, requireWritableStore, async (req, res) => {
    try {
      if (!(dbReady() && getAbuseReportModel && getAbuseReportModel())) {
        return res.status(503).json({ message: 'Reporting unavailable — storage offline' });
      }
      const { targetType, targetId, reason, details } = req.body || {};
      if (!REPORT_TARGETS.includes(targetType)) return res.status(400).json({ message: 'Invalid targetType' });
      if (!targetId || !isObjectIdLike(String(targetId))) return res.status(400).json({ message: 'Invalid targetId' });
      if (!REPORT_REASONS.includes(reason)) return res.status(400).json({ message: 'Invalid reason' });

      // Restricted evidence snapshot — captured at filing so staff review
      // survives the subject editing or deleting the reported content.
      let evidence = null, subjectUserId = '', subjectUsername = '';
      if (targetType === 'message' && getMessageModel && getMessageModel()) {
        const m = await getMessageModel().findById(targetId).lean().catch(() => null);
        if (!m) return res.status(404).json({ message: 'Message not found' });
        // Only a conversation participant may report a message.
        const meId = String(req.user.id);
        if (String(m.senderId) !== meId && String(m.recipientId) !== meId) {
          return res.status(403).json({ message: 'Forbidden' });
        }
        evidence = { text: clip(m.text, 500), senderUsername: clip(m.senderUsername, 60), timestamp: m.timestamp || m.createdAt };
        subjectUserId = String(m.senderId || '');
        subjectUsername = clip(m.senderUsername, 60);
      } else if (targetType === 'listing' && getMarketplaceModel && getMarketplaceModel()) {
        const l = await getMarketplaceModel().findById(targetId).lean().catch(() => null);
        if (!l) return res.status(404).json({ message: 'Listing not found' });
        evidence = { title: clip(l.title, 120), price: l.price, sellerUsername: clip(l.sellerUsername, 60), description: clip(l.description, 500) };
        subjectUserId = String(l.sellerId || '');
        subjectUsername = clip(l.sellerUsername, 60);
      } else if (targetType === 'business' && getBusinessModel && getBusinessModel()) {
        const b = await getBusinessModel().findById(targetId).lean().catch(() => null);
        if (!b) return res.status(404).json({ message: 'Business not found' });
        evidence = { name: clip(b.name, 120), city: clip(b.city, 80), state: clip(b.state, 20), description: clip(b.description, 500) };
        subjectUserId = String(b.ownerId || b.createdBy || '');
        subjectUsername = clip(b.ownerUsername || b.createdByUsername || '', 60);
      } else if (targetType === 'user' && getUserModel && getUserModel()) {
        const u = await getUserModel().findById(targetId).lean().catch(() => null);
        if (!u) return res.status(404).json({ message: 'User not found' });
        evidence = { username: clip(u.username, 60), displayName: clip(u.displayName, 80), bio: clip(u.bio, 300) };
        subjectUserId = String(u._id);
        subjectUsername = clip(u.username, 60);
      } else {
        return res.status(503).json({ message: 'Target type unavailable' });
      }
      if (subjectUserId && subjectUserId === String(req.user.id)) {
        return res.status(400).json({ message: 'Cannot report your own content' });
      }

      // Dedupe: one open case per reporter per target — repeat filings
      // return the existing receipt instead of stacking queue noise.
      const existing = await getAbuseReportModel().findOne({
        reporterId: String(req.user.id), targetType, targetId: String(targetId), status: 'pending',
      }).lean();
      if (existing) return res.status(200).json({ ok: true, caseId: existing.caseId, status: existing.status, deduplicated: true });

      const report = await getAbuseReportModel().create({
        caseId: newCaseId(),
        targetType, targetId: String(targetId),
        reason, details: clip(details, 1000),
        reporterId: String(req.user.id), reporterUsername: req.user.username,
        subjectUserId, subjectUsername, evidence,
        status: 'pending', createdAt: new Date(),
      });
      securityEvent('Abuse report filed', {
        requestId: req.requestId, caseId: report.caseId, targetType, reason,
        reporterId: req.user.id, subjectUserId,
      });
      res.status(201).json({ ok: true, caseId: report.caseId, status: 'pending' });
    } catch (e) {
      logger.error('Report error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error filing report' });
    }
  });

  // Reporter-side case receipts — status visible to the filer only.
  router.get('/reports/mine', authenticateToken, async (req, res) => {
    try {
      if (!(dbReady() && getAbuseReportModel && getAbuseReportModel())) {
        return res.status(503).json({ message: 'Reporting unavailable — storage offline' });
      }
      const rows = await getAbuseReportModel()
        .find({ reporterId: String(req.user.id) })
        .sort({ createdAt: -1 }).limit(50)
        .select('caseId targetType reason status createdAt').lean();
      res.json({ data: rows.map(r => ({ caseId: r.caseId, targetType: r.targetType, reason: r.reason, status: r.status, createdAt: r.createdAt })) });
    } catch (e) {
      logger.error('My reports error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error loading reports' });
    }
  });

  return router;
};

module.exports.makeBlockChecker = makeBlockChecker;
module.exports.makeDirectionalChecker = makeDirectionalChecker;
