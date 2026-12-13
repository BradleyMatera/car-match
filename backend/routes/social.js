// Social graph: follow/unfollow, follower lists, personalized activity feed.
// following lives on the follower user doc (array of user-id strings).
const express = require('express');
const mongoose = require('mongoose');
const { logger } = require('../logger');

module.exports = function createSocialRoutes({
  authenticateToken, requireWritableStore,
  getUserModel, users, notify,
  getForumThreadModel, getForumPostModel, getEventModel, getMarketplaceModel,
  isBlockedBetween,
}) {
  const router = express.Router();
  const dbReady = () => mongoose.connection.readyState === 1 && getUserModel();

  const resolveTarget = async (idOrUsername) => {
    if (dbReady()) {
      const q = mongoose.Types.ObjectId.isValid(idOrUsername)
        ? { _id: idOrUsername }
        : { username: idOrUsername };
      return getUserModel().findOne(q).lean();
    }
    return users.find(u => String(u.id) === String(idOrUsername) || u.username === idOrUsername);
  };

  const isFollowing = (me, targetId) =>
    Array.isArray(me.following) && me.following.map(String).includes(String(targetId));

  router.post('/users/:id/follow', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const target = await resolveTarget(req.params.id);
      if (!target) return res.status(404).json({ message: 'User not found' });
      const targetId = String(target._id || target.id);
      const meId = String(req.user.id || req.user.userId);
      if (targetId === meId) return res.status(400).json({ message: 'You cannot follow yourself' });
      // Blocks cut the follow channel too — a blocked user cannot follow
      // or re-follow the member who blocked them (or vice versa).
      if (isBlockedBetween && await isBlockedBetween(meId, targetId)) {
        return res.status(403).json({ message: 'Unable to follow this member' });
      }

      let newlyFollowed = false;
      if (dbReady()) {
        const me = await getUserModel().findById(meId).select('following').lean();
        newlyFollowed = !((me && me.following) || []).map(String).includes(targetId);
        await getUserModel().updateOne({ _id: meId }, { $addToSet: { following: targetId } });
      } else {
        const me = users.find(u => String(u.id) === meId);
        if (!me) return res.status(404).json({ message: 'User not found' });
        me.following = Array.isArray(me.following) ? me.following : [];
        newlyFollowed = !me.following.includes(targetId);
        if (newlyFollowed) me.following.push(targetId);
      }
      if (newlyFollowed && notify && req.user.username !== (target.username || '')) {
        notify({
          userId: targetId, type: 'follow', actorId: meId,
          text: `${req.user.username} started following you`,
          link: `/u/${req.user.username}`,
        }).catch(() => {});
      }
      res.json({ ok: true, following: true });
    } catch (e) {
      logger.error('Follow error', { error: e.message, requestId: req.requestId });
      res.status(500).json({ message: 'Error following user' });
    }
  });

  router.delete('/users/:id/follow', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const target = await resolveTarget(req.params.id);
      if (!target) return res.status(404).json({ message: 'User not found' });
      const targetId = String(target._id || target.id);
      const meId = String(req.user.id || req.user.userId);
      if (dbReady()) {
        await getUserModel().updateOne({ _id: meId }, { $pull: { following: targetId } });
      } else {
        const me = users.find(u => String(u.id) === meId);
        if (me && Array.isArray(me.following)) {
          me.following = me.following.filter(x => String(x) !== targetId);
        }
      }
      res.json({ ok: true, following: false });
    } catch (e) {
      logger.error('Unfollow error', { error: e.message, requestId: req.requestId });
      res.status(500).json({ message: 'Error unfollowing user' });
    }
  });

  router.get('/users/:id/social', async (req, res) => {
    try {
      const target = await resolveTarget(req.params.id);
      if (!target) return res.status(404).json({ message: 'User not found' });
      const targetId = String(target._id || target.id);
      const followingCount = Array.isArray(target.following) ? target.following.length : 0;
      let followersCount = 0;
      if (dbReady()) {
        followersCount = await getUserModel().countDocuments({ following: targetId });
      } else {
        followersCount = users.filter(u => Array.isArray(u.following) && u.following.map(String).includes(targetId)).length;
      }
      // Is the authenticated viewer following this user? (optional auth)
      let viewerFollowing = false;
      const auth = req.headers.authorization || '';
      if (auth.startsWith('Bearer ')) {
        try {
          const jwt = require('jsonwebtoken');
          const decoded = jwt.verify(auth.slice(7), process.env.JWT_SECRET);
          if (decoded && String(decoded.tokenVersion || '1') === (process.env.TOKEN_VERSION || '1')) {
            const viewerId = String(decoded.userId || decoded.id || '');
            if (dbReady()) {
              const viewer = await getUserModel().findById(viewerId).select('following').lean();
              viewerFollowing = isFollowing(viewer || {}, targetId);
            } else {
              const viewer = users.find(u => String(u.id) === viewerId);
              viewerFollowing = isFollowing(viewer || {}, targetId);
            }
          }
        } catch (_) { /* anonymous */ }
      }
      res.json({ followers: followersCount, following: followingCount, viewerFollowing });
    } catch (e) {
      logger.error('Social stats error', { error: e.message, requestId: req.requestId });
      res.status(500).json({ message: 'Error fetching social stats' });
    }
  });

  // Personalized activity feed: recent activity from accounts the viewer follows.
  router.get('/feed', authenticateToken, async (req, res) => {
    try {
      const meId = String(req.user.id || req.user.userId);
      const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
      let followingIds = [];
      if (dbReady()) {
        const me = await getUserModel().findById(meId).select('following').lean();
        followingIds = (me && me.following) || [];
      } else {
        const me = users.find(u => String(u.id) === meId);
        followingIds = (me && me.following) || [];
      }
      if (!followingIds.length) return res.json({ data: [] });

      // Map followed ids → usernames for authorUsername queries
      let names = [];
      if (dbReady()) {
        const ids = followingIds.filter(id => mongoose.Types.ObjectId.isValid(id));
        const docs = await getUserModel().find({ _id: { $in: ids } }).select('username').lean();
        names = docs.map(d => d.username);
      } else {
        names = users.filter(u => followingIds.includes(String(u.id))).map(u => u.username);
      }
      if (!names.length) return res.json({ data: [] });

      const items = [];
      if (dbReady()) {
        const [threads, posts, events, listings] = await Promise.all([
          getForumThreadModel ? getForumThreadModel().find({ authorUsername: { $in: names }, autoGenerated: { $ne: true } }).sort({ createdAt: -1 }).limit(limit).lean() : [],
          getForumPostModel ? getForumPostModel().find({ authorUsername: { $in: names } }).sort({ createdAt: -1 }).limit(limit).lean() : [],
          getEventModel ? getEventModel().find({ createdByUsername: { $in: names } }).sort({ createdAt: -1 }).limit(limit).lean() : [],
          getMarketplaceModel ? getMarketplaceModel().find({ sellerUsername: { $in: names }, status: 'active' }).sort({ createdAt: -1 }).limit(limit).lean() : [],
        ]);
        for (const t of threads) items.push({ kind: 'thread', id: String(t._id), title: t.title, by: t.authorUsername, link: `/forums?open=${t._id}`, at: t.createdAt });
        for (const p of posts) items.push({ kind: 'post', id: String(p._id), title: (p.body || '').slice(0, 90), by: p.authorUsername, link: `/forums?open=${p.threadId}`, at: p.createdAt });
        for (const e of events) items.push({ kind: 'event', id: String(e._id), title: e.name || e.title, by: e.createdByUsername, link: `/events?event=${e._id}`, at: e.createdAt });
        for (const l of listings) items.push({ kind: 'listing', id: String(l._id), title: l.title, by: l.sellerUsername, link: `/marketplace?listing=${l._id}`, at: l.createdAt });
      }
      items.sort((a, b) => new Date(b.at) - new Date(a.at));
      res.json({ data: items.slice(0, limit) });
    } catch (e) {
      logger.error('Feed error', { error: e.message, requestId: req.requestId });
      res.status(500).json({ message: 'Error fetching feed' });
    }
  });

  return router;
};
