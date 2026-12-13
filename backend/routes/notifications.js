// In-app notifications — extracted pattern: factory + injected deps.
// `notify` is injected into other route modules to generate notifications
// at write time; these routes only read/mutate notification state.
const express = require('express');
const mongoose = require('mongoose');
const { isObjectIdLike } = require('../utils');
const { logger } = require('../logger');
const { CATEGORY_BY_TYPE, mergeWithDefaults } = require('../utils/preferences');

module.exports = function createNotificationRoutes({ authenticateToken, requireWritableStore, getNotificationModel, notifications }) {
  const router = express.Router();

  router.get('/notifications', authenticateToken, async (req, res) => {
    try {
      const userId = String(req.user.id || req.user.userId);
      if (mongoose.connection.readyState === 1 && getNotificationModel()) {
        const [docs, unreadCount] = await Promise.all([
          getNotificationModel().find({ userId }).sort({ createdAt: -1 }).limit(50).lean(),
          getNotificationModel().countDocuments({ userId, read: false }),
        ]);
        return res.json({ unreadCount, data: docs.map(d => ({ id: d._id.toString(), type: d.type, text: d.text, link: d.link, read: d.read, createdAt: d.createdAt })) });
      }
      const mine = notifications.filter(n => String(n.userId) === userId).slice(-50).reverse();
      res.json({ unreadCount: notifications.filter(n => String(n.userId) === userId && !n.read).length, data: mine });
    } catch (error) {
      logger.error('Get notifications error', { error, requestId: req.requestId });
      res.status(500).json({ message: 'Error fetching notifications' });
    }
  });

  router.patch('/notifications/read-all', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const userId = String(req.user.id || req.user.userId);
      if (mongoose.connection.readyState === 1 && getNotificationModel()) {
        await getNotificationModel().updateMany({ userId, read: false }, { $set: { read: true } });
        return res.json({ ok: true });
      }
      notifications.forEach(n => { if (String(n.userId) === userId) n.read = true; });
      res.json({ ok: true });
    } catch (error) {
      logger.error('Read-all notifications error', { error, requestId: req.requestId });
      res.status(500).json({ message: 'Error updating notifications' });
    }
  });

  router.patch('/notifications/:id/read', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const userId = String(req.user.id || req.user.userId);
      const { id } = req.params;
      if (mongoose.connection.readyState === 1 && getNotificationModel()) {
        if (!isObjectIdLike(id)) return res.status(404).json({ message: 'Notification not found' });
        const r = await getNotificationModel().updateOne({ _id: id, userId }, { $set: { read: true } });
        if (!r.matchedCount) return res.status(404).json({ message: 'Notification not found' });
        return res.json({ ok: true });
      }
      const n = notifications.find(x => String(x.id) === String(id) && String(x.userId) === userId);
      if (!n) return res.status(404).json({ message: 'Notification not found' });
      n.read = true;
      res.json({ ok: true });
    } catch (error) {
      logger.error('Read notification error', { error, requestId: req.requestId });
      res.status(500).json({ message: 'Error updating notification' });
    }
  });

  return router;
};

// Shared generator injected into writers (messages/forums/events).
// `notifications` = in-memory array fallback; model used when connected.
// Enforcement: the notification type maps to a preference category; the
// recipient's notifications.inapp/<category> gates the in-app record and
// notifications.email/<category> gates the transactional email. Both
// channels are checked for every type — a user can silence either or both.
module.exports.makeNotifier = ({ getNotificationModel, notifications, getUserModel, users, didBlock }) =>
  async function notify({ userId, type, text, link, actorId }) {
    if (!userId || !text) return;
    // Block-derived alert suppression: if the recipient has blocked the
    // actor, no in-app notification and no email leave the system.
    if (actorId && didBlock) {
      try { if (await didBlock(userId, actorId)) return; }
      catch (e) { logger.warn('Notify block check failed', { error: e, userId }); }
    }
    const category = CATEGORY_BY_TYPE[type] || 'system';
    // Recipient prefs resolve in both storage modes.
    let recipient = null;
    try {
      if (mongoose.connection.readyState === 1 && getUserModel && getUserModel()) {
        recipient = await getUserModel().findById(userId).select('email preferences').lean();
      } else if (users) {
        recipient = users.find(u => String(u.id || u._id) === String(userId));
      }
    } catch (e) {
      logger.warn('Notify recipient lookup failed', { error: e, userId });
    }
    const prefs = mergeWithDefaults(recipient && recipient.preferences).notifications;

    if (prefs.inapp[category] !== false) {
      try {
        if (mongoose.connection.readyState === 1 && getNotificationModel()) {
          await getNotificationModel().create({ userId: String(userId), type, text, link });
        } else {
          notifications.push({ id: notifications.length + 1, userId: String(userId), type, text, link, read: false, createdAt: new Date().toISOString() });
        }
      } catch (e) {
        logger.warn('Notify failed', { error: e, userId });
      }
    }
    try {
      if (prefs.email[category] === false) return;
      // Registration stores username@example.com placeholders — never send to them.
      if (!recipient || !recipient.email || /@example\.com$/i.test(recipient.email)) return;
      const { sendEmail, notificationEmail } = require('../utils/mailer');
      sendEmail({ to: recipient.email, ...notificationEmail({ text, link }) })
        .catch(e => logger.warn('notify email error', { error: e, userId }));
    } catch (e) {
      logger.warn('Notify email lookup failed', { error: e, userId });
    }
  };
