// Forums API routes + /stats/site — extracted from server.js.
const express = require('express');
const mongoose = require('mongoose');
const { logger, securityEvent } = require('../logger');
const { ForumThread, ForumPost, ForumCategory, ForumReport } = require('../models/forum');
const escapeRegExp = require('../utils/escapeRegExp');

const isForumModerator = (user = {}) => Boolean(user.developerOverride || user.role === 'admin' || user.role === 'moderator');

module.exports = function createForumRoutes({ authenticateToken, requireWritableStore, forumWriteLimiter, forumModerationLimiter, events, forumCategories, getEventModel, notify }) {
  const router = express.Router();

  // --- Forums API ---
  router.get('/forums/categories', async (req, res) => {
    try {
      if (mongoose.connection.readyState === 1) {
        const cats = await ForumCategory.find({}).sort({ order: 1 }).lean();
        if (cats.length) {
          return res.json(cats.map(c => ({ id: c.id, name: c.name, description: c.description, order: c.order })));
        }
      }
      // Fallback to hardcoded array when DB not connected or empty
      return res.json(forumCategories);
    } catch (e) {
      logger.error('Forum categories error', { error: e, requestId: req.requestId });
      return res.json(forumCategories);
    }
  });

  // Forum stats per category (threads/posts/latest)
  router.get('/forums/stats', async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1) {
        // No DB: return categories with zero counts
        return res.json(forumCategories.map(c => ({
          id: c.id, name: c.name, description: c.description,
          threads: 0, posts: 0, latestThread: null,
        })));
      }
      const results = [];
      for (const c of forumCategories) {
        const threads = await ForumThread.find({ categoryId: c.id }).sort({ lastPostAt: -1 }).limit(1).lean();
        const threadCount = await ForumThread.countDocuments({ categoryId: c.id });
        // Count posts for this category via thread ids
        let postsCount = 0;
        const ids = await ForumThread.find({ categoryId: c.id }, { _id: 1 }).lean();
        if (ids.length) postsCount = await ForumPost.countDocuments({ threadId: { $in: ids.map(t => t._id) } });
        results.push({
          id: c.id, name: c.name, description: c.description,
          threads: threadCount, posts: postsCount,
          latestThread: threads[0] ? { id: threads[0]._id, title: threads[0].title, lastPostAt: threads[0].lastPostAt } : null,
        });
      }
      res.json(results);
    } catch (e) {
      logger.error('Forum stats error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error computing forum stats' });
    }
  });

  // Site-wide snapshot metrics
  router.get('/stats/site', async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1) {
        return res.json({ users: 0, threads: 0, posts: 0, events: events.length });
      }
      const [users, threads, posts, eventsCount] = await Promise.all([
        (async ()=> { try { const U = require('../models/user'); return await U.countDocuments({}); } catch { return 0; } })(),
        ForumThread.countDocuments({}),
        ForumPost.countDocuments({}),
        (async ()=> { try { return await getEventModel().countDocuments({}); } catch { return 0; } })(),
      ]);
      res.json({ users, threads, posts, events: eventsCount });
    } catch (e) {
      logger.error('Site stats error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error computing site stats' });
    }
  });

  router.get('/forums/categories/:categoryId/threads', async (req, res) => {
    const { categoryId } = req.params;
    const { search = '', page = '1', pageSize = '20' } = req.query;
    const p = Math.max(1, parseInt(page, 10) || 1);
    const ps = Math.min(100, Math.max(1, parseInt(pageSize, 10) || 20));
    try {
      if (mongoose.connection.readyState === 1) {
        const filter = { categoryId };
        if (search) filter.title = { $regex: escapeRegExp(String(search)).slice(0, 100), $options: 'i' };
        // Include auto-created event threads in this category (event sync above ensures presence)
        const total = await ForumThread.countDocuments(filter);
        const items = await ForumThread.find(filter)
          .sort({ pinned: -1, lastPostAt: -1 })
          .skip((p - 1) * ps)
          .limit(ps)
          .lean();
        return res.json({ items, page: p, pageSize: ps, total });
      }
      // Fallback (no DB): empty list
      return res.json({ items: [], page: p, pageSize: ps, total: 0 });
    } catch (e) {
      logger.error('List threads error', { error: e, requestId: req.requestId, params: { categoryId } });
      res.status(500).json({ message: 'Error fetching threads' });
    }
  });

  router.post('/forums/threads', forumWriteLimiter, authenticateToken, requireWritableStore, async (req, res) => {
    const { categoryId, title } = req.body;
    if (!categoryId || !title) return res.status(400).json({ message: 'categoryId and title required' });
    const cat = forumCategories.find(c => c.id === categoryId);
    if (!cat) return res.status(404).json({ message: 'Category not found' });
    try {
      if (mongoose.connection.readyState === 1) {
        const doc = await ForumThread.create({ categoryId, title: String(title), authorId: req.user.id, authorUsername: req.user.username });
        return res.status(201).json(doc.toObject());
      }
      return res.status(503).json({ message: 'Database not available' });
    } catch (e) {
      logger.error('Create thread error', { error: e, requestId: req.requestId, userId: req.user?.id, body: { categoryId } });
      res.status(500).json({ message: 'Error creating thread' });
    }
  });

  router.get('/forums/threads/:threadId', async (req, res) => {
    const { threadId } = req.params;
    try {
      if (mongoose.connection.readyState === 1) {
        const thread = await ForumThread.findById(threadId).lean();
        if (!thread) return res.status(404).json({ message: 'Thread not found' });
        const posts = await ForumPost.find({ threadId: thread._id }).sort({ createdAt: 1 }).lean();
        // If thread is tied to an event, include a hint for UI
        let event = null;
        if (getEventModel()) {
          event = await getEventModel().findOne({ threadId: thread._id }).lean();
        }
        return res.json({ thread, posts, event });
      }
      return res.status(503).json({ message: 'Database not available' });
    } catch (e) {
      logger.error('Get thread error', { error: e, requestId: req.requestId, params: { threadId } });
      res.status(500).json({ message: 'Error fetching thread' });
    }
  });

  router.post('/forums/threads/:threadId/posts', forumWriteLimiter, authenticateToken, requireWritableStore, async (req, res) => {
    const { threadId } = req.params;
    const { body } = req.body;
    if (!body) return res.status(400).json({ message: 'body required' });
    try {
      if (mongoose.connection.readyState === 1) {
        const thread = await ForumThread.findById(threadId);
        if (!thread) return res.status(404).json({ message: 'Thread not found' });
        if (thread.locked) return res.status(423).json({ message: 'Thread is locked' });
        const post = await ForumPost.create({ threadId: thread._id, authorId: req.user.id, authorUsername: req.user.username, body: String(body) });
        thread.replies = (thread.replies || 0) + 1;
        thread.lastPostAt = new Date();
        await thread.save();
        if (notify && thread.authorId && String(thread.authorId) !== String(req.user.id)) {
          notify({
            userId: thread.authorId,
            type: 'forum_reply',
            text: `${req.user.username} replied to your thread "${String(thread.title).slice(0, 60)}"`,
            link: '/forums',
          });
        }
        return res.status(201).json(post.toObject());
      }
      return res.status(503).json({ message: 'Database not available' });
    } catch (e) {
      logger.error('Add post error', { error: e, requestId: req.requestId, params: { threadId } });
      res.status(500).json({ message: 'Error adding post' });
    }
  });

  router.patch('/forums/threads/:threadId/pin', forumModerationLimiter, authenticateToken, requireWritableStore, async (req, res) => {
    const { threadId } = req.params;
    const { pinned } = req.body;
    try {
      if (mongoose.connection.readyState === 1) {
        const threadDoc = await ForumThread.findById(threadId);
        if (!threadDoc) return res.status(404).json({ message: 'Thread not found' });
        // If thread belongs to an event, only event owner or devOverride may pin
        const ev = await getEventModel().findOne({ threadId: threadDoc._id });
        const isMod = isForumModerator(req.user);
        if (ev) {
          const uid = String(req.user.id || req.user.userId);
          const can = isMod || String(ev.createdByUserId) === uid;
          if (!can) return res.status(403).json({ message: 'Forbidden' });
        } else if (!isMod) {
          return res.status(403).json({ message: 'Moderator role required' });
        }
        threadDoc.pinned = !!pinned;
        await threadDoc.save();
        securityEvent('Thread pinned status changed', {
          requestId: req.requestId,
          threadId,
          userId: req.user.id,
          role: req.user.role,
          pinned: !!pinned,
        });
        return res.json({ ok: true, thread: threadDoc.toObject() });
      }
      return res.status(503).json({ message: 'Database not available' });
    } catch (e) {
      logger.error('Pin thread error', { error: e, requestId: req.requestId, params: { threadId } });
      res.status(500).json({ message: 'Error pinning thread' });
    }
  });

  router.patch('/forums/threads/:threadId/lock', forumModerationLimiter, authenticateToken, requireWritableStore, async (req, res) => {
    const { threadId } = req.params;
    const { locked } = req.body;
    try {
      if (mongoose.connection.readyState === 1) {
        const threadDoc = await ForumThread.findById(threadId);
        if (!threadDoc) return res.status(404).json({ message: 'Thread not found' });
        const ev = await getEventModel().findOne({ threadId: threadDoc._id });
        const isMod = isForumModerator(req.user);
        if (ev) {
          const uid = String(req.user.id || req.user.userId);
          const can = isMod || String(ev.createdByUserId) === uid;
          if (!can) return res.status(403).json({ message: 'Forbidden' });
        } else if (!isMod) {
          return res.status(403).json({ message: 'Moderator role required' });
        }
        threadDoc.locked = !!locked;
        await threadDoc.save();
        securityEvent('Thread lock status changed', {
          requestId: req.requestId,
          threadId,
          userId: req.user.id,
          role: req.user.role,
          locked: !!locked,
        });
        return res.json({ ok: true, thread: threadDoc.toObject() });
      }
      return res.status(503).json({ message: 'Database not available' });
    } catch (e) {
      logger.error('Lock thread error', { error: e, requestId: req.requestId, params: { threadId } });
      res.status(500).json({ message: 'Error locking thread' });
    }
  });

  router.delete('/forums/threads/:threadId', forumModerationLimiter, authenticateToken, requireWritableStore, async (req, res) => {
    const { threadId } = req.params;
    try {
      if (mongoose.connection.readyState === 1) {
        const thread = await ForumThread.findById(threadId);
        if (!thread) return res.status(404).json({ message: 'Thread not found' });
        const ev = await getEventModel().findOne({ threadId: thread._id });
        const isMod = isForumModerator(req.user);
        if (ev) {
          const uid = String(req.user.id || req.user.userId);
          const can = isMod || String(ev.createdByUserId) === uid;
          if (!can) return res.status(403).json({ message: 'Forbidden' });
        } else if (!isMod) {
          return res.status(403).json({ message: 'Moderator role required' });
        }
        await ForumThread.deleteOne({ _id: thread._id });
        await ForumPost.deleteMany({ threadId: thread._id });
        securityEvent('Thread deleted', {
          requestId: req.requestId,
          threadId,
          userId: req.user.id,
          role: req.user.role,
        });
        return res.json({ ok: true });
      }
      return res.status(503).json({ message: 'Database not available' });
    } catch (e) {
      logger.error('Delete thread error', { error: e, requestId: req.requestId, params: { threadId } });
      res.status(500).json({ message: 'Error deleting thread' });
    }
  });

  router.post('/forums/posts/:postId/report', forumWriteLimiter, authenticateToken, requireWritableStore, async (req, res) => {
    // Store the report when DB is available; otherwise reject.
    const { postId } = req.params;
    const { reason } = req.body || {};
    try {
      if (!(mongoose.connection.readyState === 1 && ForumReport)) {
        return res.status(503).json({ message: 'Database not available' });
      }
      const report = await ForumReport.create({
        postId,
        reportedBy: req.user.id,
        reportedByUsername: req.user.username,
        reason: reason ? String(reason) : '',
        createdAt: new Date(),
        status: 'pending',
      });
      securityEvent('Forum post reported', {
        requestId: req.requestId,
        postId,
        reportedBy: req.user.id,
        reportedByUsername: req.user.username,
      });
      return res.status(201).json({ ok: true, reportId: report._id });
    } catch (e) {
      logger.error('Forum post report error', { error: e, requestId: req.requestId, params: { postId } });
      res.status(500).json({ message: 'Error reporting post' });
    }
  });


  return router;
};
