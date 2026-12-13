// Car clubs — member-run groups. Dual-mode like the other feature routes:
// Mongo via ClubModel when connected, in-memory `clubs` array otherwise.
const express = require('express');
const mongoose = require('mongoose');
const { logger, securityEvent } = require('../logger');
const { isObjectIdLike } = require('../utils');

const dbReady = () => mongoose.connection.readyState === 1;
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

const norm = (c) => ({
  id: String(c._id || c.id),
  name: c.name,
  tag: c.tag,
  description: c.description,
  city: c.city,
  state: c.state,
  ownerId: String(c.ownerId || ''),
  ownerUsername: c.ownerUsername,
  memberCount: (c.members || []).length,
  members: (c.members || []).map((m) => ({
    userId: String(m.userId || ''),
    username: m.username,
    joinedAt: m.joinedAt,
  })),
  createdAt: c.createdAt,
});

const isMember = (club, userId) =>
  (club.members || []).some((m) => String(m.userId) === String(userId));

module.exports = function createClubRoutes({
  authenticateToken, requireWritableStore, getClubModel, clubs, notify,
}) {
  const router = express.Router();

  const clubModel = () => (dbReady() && getClubModel ? getClubModel() : null);

  const findClub = async (param) => {
    const model = clubModel();
    if (model) {
      const doc = isObjectIdLike(param)
        ? await model.findById(param).lean().catch(() => null)
        : null;
      return { club: doc, source: 'db' };
    }
    const c = (clubs || []).find((x) => String(x.id) === String(param));
    return { club: c || null, source: 'mem' };
  };

  router.get('/clubs', async (req, res) => {
    try {
      const q = clip(req.query.q, 60).toLowerCase();
      const model = clubModel();
      let list;
      if (model) {
        const filter = q ? { $or: [{ name: new RegExp(escRe(q), 'i') }, { tag: new RegExp(escRe(q), 'i') }] } : {};
        const docs = await model.find(filter).sort({ createdAt: -1 }).limit(100).lean();
        list = docs.map(norm);
      } else {
        list = (clubs || [])
          .filter((c) => !q || c.name.toLowerCase().includes(q) || (c.tag || '').toLowerCase().includes(q))
          .map(norm);
      }
      list.sort((a, b) => b.memberCount - a.memberCount || a.name.localeCompare(b.name));
      res.json({ data: list });
    } catch (e) {
      logger.error('List clubs error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error loading clubs' });
    }
  });

  router.post('/clubs', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const name = clip(req.body?.name, 60);
      if (name.length < 3) return res.status(400).json({ message: 'Club name must be at least 3 characters' });
      const doc = {
        name,
        tag: clip(req.body?.tag, 12) || undefined,
        description: clip(req.body?.description, 500),
        city: clip(req.body?.city, 60),
        state: clip(req.body?.state, 30),
      };
      const meId = String(req.user.id || req.user.userId);
      const member = { userId: meId, username: req.user.username, joinedAt: new Date() };
      const model = clubModel();
      if (model) {
        const dupe = await model.findOne({ name: new RegExp(`^${escRe(name)}$`, 'i') }).lean();
        if (dupe) return res.status(409).json({ message: 'A club with that name already exists' });
        const ownerOid = isObjectIdLike(meId) ? meId : null;
        if (!ownerOid) return res.status(400).json({ message: 'Authenticated user is missing a persistent identifier' });
        const created = await model.create({
          ...doc, ownerId: ownerOid, ownerUsername: req.user.username,
          members: [{ ...member, userId: ownerOid }],
        });
        securityEvent('Club created', { requestId: req.requestId, clubId: String(created._id), ownerId: meId });
        return res.status(201).json({ message: 'Club created', data: norm(created.toObject()) });
      }
      if ((clubs || []).some((c) => c.name.toLowerCase() === name.toLowerCase())) {
        return res.status(409).json({ message: 'A club with that name already exists' });
      }
      const club = { id: `club-${Date.now()}`, ...doc, ownerId: meId, ownerUsername: req.user.username, members: [{ ...member, joinedAt: member.joinedAt.toISOString() }] };
      clubs.push(club);
      securityEvent('Club created', { requestId: req.requestId, clubId: club.id, ownerId: meId });
      res.status(201).json({ message: 'Club created', data: norm(club) });
    } catch (e) {
      logger.error('Create club error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error creating club' });
    }
  });

  router.get('/clubs/:id', async (req, res) => {
    try {
      const { club } = await findClub(req.params.id);
      if (!club) return res.status(404).json({ message: 'Club not found' });
      res.json({ data: norm(club) });
    } catch (e) {
      logger.error('Get club error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error loading club' });
    }
  });

  const canManage = (req, club) =>
    String(club.ownerId) === String(req.user.id || req.user.userId) ||
    req.user.role === 'admin' || req.user.developerOverride === true;

  router.patch('/clubs/:id', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const { club, source } = await findClub(req.params.id);
      if (!club) return res.status(404).json({ message: 'Club not found' });
      if (!canManage(req, club)) return res.status(403).json({ message: 'Only the club owner can edit it' });
      const allowed = {};
      if (req.body?.name !== undefined) {
        const name = clip(req.body.name, 60);
        if (name.length < 3) return res.status(400).json({ message: 'Club name must be at least 3 characters' });
        allowed.name = name;
      }
      for (const k of ['tag', 'description', 'city', 'state']) {
        if (req.body?.[k] !== undefined) allowed[k] = clip(req.body[k], k === 'description' ? 500 : k === 'tag' ? 12 : 60);
      }
      if (source === 'db') {
        await clubModel().updateOne({ _id: club._id }, { $set: allowed });
        const updated = await clubModel().findById(club._id).lean();
        return res.json({ message: 'Club updated', data: norm(updated) });
      }
      Object.assign(club, allowed);
      res.json({ message: 'Club updated', data: norm(club) });
    } catch (e) {
      logger.error('Update club error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error updating club' });
    }
  });

  router.delete('/clubs/:id', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const { club, source } = await findClub(req.params.id);
      if (!club) return res.status(404).json({ message: 'Club not found' });
      if (!canManage(req, club)) return res.status(403).json({ message: 'Only the club owner can delete it' });
      if (source === 'db') {
        await clubModel().deleteOne({ _id: club._id });
      } else {
        const idx = clubs.findIndex((x) => String(x.id) === String(club.id));
        if (idx !== -1) clubs.splice(idx, 1);
      }
      securityEvent('Club deleted', { requestId: req.requestId, clubId: String(club._id || club.id), by: req.user.username });
      res.json({ message: 'Club deleted' });
    } catch (e) {
      logger.error('Delete club error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error deleting club' });
    }
  });

  router.post('/clubs/:id/join', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const { club, source } = await findClub(req.params.id);
      if (!club) return res.status(404).json({ message: 'Club not found' });
      const meId = String(req.user.id || req.user.userId);
      if (isMember(club, meId)) return res.status(409).json({ message: 'Already a member' });
      const member = { userId: meId, username: req.user.username, joinedAt: new Date() };
      if (source === 'db') {
        if (!isObjectIdLike(meId)) return res.status(400).json({ message: 'Authenticated user is missing a persistent identifier' });
        await clubModel().updateOne({ _id: club._id }, { $push: { members: { ...member, userId: meId } } });
        const updated = await clubModel().findById(club._id).lean();
        notifyOwner(req, updated);
        return res.status(201).json({ message: 'Joined club', data: norm(updated) });
      }
      club.members = [...(club.members || []), { ...member, joinedAt: member.joinedAt.toISOString() }];
      notifyOwner(req, club);
      res.status(201).json({ message: 'Joined club', data: norm(club) });
    } catch (e) {
      logger.error('Join club error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error joining club' });
    }
  });

  router.delete('/clubs/:id/leave', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const { club, source } = await findClub(req.params.id);
      if (!club) return res.status(404).json({ message: 'Club not found' });
      const meId = String(req.user.id || req.user.userId);
      if (String(club.ownerId) === meId) {
        return res.status(400).json({ message: 'Club owners can’t leave — delete the club instead' });
      }
      if (!isMember(club, meId)) return res.status(409).json({ message: 'Not a member' });
      if (source === 'db') {
        await clubModel().updateOne({ _id: club._id }, { $pull: { members: { userId: meId } } });
        const updated = await clubModel().findById(club._id).lean();
        return res.json({ message: 'Left club', data: norm(updated) });
      }
      club.members = (club.members || []).filter((m) => String(m.userId) !== meId);
      res.json({ message: 'Left club', data: norm(club) });
    } catch (e) {
      logger.error('Leave club error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error leaving club' });
    }
  });

  function notifyOwner(req, club) {
    const ownerId = String(club.ownerId || '');
    const meId = String(req.user.id || req.user.userId);
    if (!notify || !ownerId || ownerId === meId) return;
    try {
      notify({
        userId: ownerId,
        actorId: meId,
        type: 'system',
        text: `${req.user.username} joined "${String(club.name).slice(0, 60)}"`,
        link: `/clubs?club=${club._id || club.id}`,
      });
    } catch (e) {
      logger.warn('Club join notify failed', { error: e?.message });
    }
  }

  return router;
};
