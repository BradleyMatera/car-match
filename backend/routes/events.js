// Event routes — extracted from server.js. CRUD, RSVP, comments (mirrored
// into forum threads), ensure-thread. Dual-mode.
const express = require('express');
const mongoose = require('mongoose');
const { logger, securityEvent } = require('../logger');
const { ForumThread, ForumPost } = require('../models/forum');

module.exports = function createEventRoutes({
  authenticateToken, requireWritableStore, eventWriteLimiter, rsvpLimiter,
  events, rsvps, getEventModel, getUserModel, ephemeralAllowed,
  domain, eventsRefreshStatus, eventsRefreshTrigger, notify,
}) {
  const router = express.Router();

  // Auto-thread intro body — carries every outbound posting the event has
  // (provider listings, tickets, maps) so the discussion post is a real
  // jumping-off point, not a bare date string.
  const buildEventIntro = (ev) => {
    const locStr = ev.location || '';
    const where = ev.venue?.name && locStr.startsWith(ev.venue.name)
      ? locStr
      : [ev.venue?.name, locStr].filter(Boolean).join(' — ');
    let body = `When: ${ev.dateText || ev.date || 'Date TBD'}\nWhere: ${where || 'TBA'}`;
    if (ev.description) body += `\n\n${ev.description}`;
    const providers = (Array.isArray(ev.providers) ? ev.providers : []).filter((p) => p?.link);
    if (ev.sourceUrl && !providers.some((p) => p.link === ev.sourceUrl)) providers.unshift({ name: 'Source', link: ev.sourceUrl });
    if (providers.length) body += `\n\nFind it online:\n${providers.map((p) => `- ${p.name || 'Listing'}: ${p.link}`).join('\n')}`;
    if (ev.ticketUrl && !providers.some((p) => p.link === ev.ticketUrl)) body += `\nTickets: ${ev.ticketUrl}`;
    if (ev.mapLink) body += `\nVenue on Google Maps: ${ev.mapLink}`;
    if (!providers.length && !ev.ticketUrl && !ev.mapLink) {
      const q = [ev.title || ev.name, ev.venue?.name, ev.venue?.city, ev.venue?.state].filter(Boolean).join(' ');
      if (q) body += `\n\nFind it online: https://www.google.com/search?q=${encodeURIComponent(q)}`;
    }
    return body;
  };

  router.post('/events', eventWriteLimiter, authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const { name, description, date, location, image, thumbnail, schedule = [], tags = [], sourceUrl, ticketUrl, providers, mapLink, venue, dateText } = req.body;
      const creatorRawId = req.user.id || req.user.userId;
      const ownerObjectId = domain.toObjectId(creatorRawId);
      if (mongoose.connection.readyState === 1 && getEventModel() && !ownerObjectId) {
        return res.status(400).json({ message: 'Authenticated user is missing a persistent identifier' });
      }
      const createdByUserId = ownerObjectId ? ownerObjectId.toString() : String(creatorRawId);
      const createdByUsername = req.user.username;

      if (!name || !description || !date || !location) {
        return res.status(400).json({ message: 'Name, description, date, and location are required for an event' });
      }

      const nextId = await domain.computeNextEventId();
      const newEvent = {
        id: nextId,
        name,
        title: name,
        description,
        date,
        location,
        image,
        thumbnail,
        schedule,
        tags,
        source: 'member',
        sourceUrl: typeof sourceUrl === 'string' && /^https?:\/\//i.test(sourceUrl) ? sourceUrl : undefined,
        ticketUrl: typeof ticketUrl === 'string' && /^https?:\/\//i.test(ticketUrl) ? ticketUrl : undefined,
        providers: Array.isArray(providers)
          ? providers.filter((p) => p && typeof p.link === 'string' && /^https?:\/\//i.test(p.link)).map((p) => ({ name: String(p.name || 'Listing').slice(0, 80), link: p.link })).slice(0, 10)
          : [],
        mapLink: typeof mapLink === 'string' && /^https?:\/\//i.test(mapLink) ? mapLink : undefined,
        dateText: typeof dateText === 'string' ? dateText.slice(0, 200) : undefined,
        venue: venue && typeof venue === 'object' ? {
          name: typeof venue.name === 'string' ? venue.name.slice(0, 200) : undefined,
          address: Array.isArray(venue.address) ? venue.address.filter(a => typeof a === 'string').slice(0, 6) : [],
          city: typeof venue.city === 'string' ? venue.city.slice(0, 100) : undefined,
          state: typeof venue.state === 'string' ? venue.state.slice(0, 50) : undefined,
          link: typeof venue.link === 'string' && /^https?:\/\//i.test(venue.link) ? venue.link : undefined,
        } : undefined,
        createdByUserId,
        createdByUsername,
        rsvps: [],
        comments: [],
      };
      const existingIdx = events.findIndex((e) => String(e.id) === String(nextId));
      if (existingIdx > -1) events.splice(existingIdx, 1);
      events.push({ ...newEvent });
      let saved = newEvent;
      if (mongoose.connection.readyState === 1 && getEventModel()) {
        saved = await getEventModel().create({
          id: nextId,
          name,
          title: name,
          description,
          date,
          location,
          image,
          thumbnail,
          schedule,
          tags,
          source: 'member',
          sourceUrl: newEvent.sourceUrl,
          ticketUrl: newEvent.ticketUrl,
          providers: newEvent.providers,
          mapLink: newEvent.mapLink,
          dateText: newEvent.dateText,
          venue: newEvent.venue,
          createdByUserId: ownerObjectId,
          createdByUsername,
          rsvps: [],
          comments: [],
        });
        // Auto-create forum thread for event under Events & Meetups (cat3)
        try {
          const thread = await ForumThread.create({ categoryId: 'cat3', title: name, authorId: createdByUserId, authorUsername: createdByUsername, autoGenerated: true });
          await getEventModel().updateOne({ _id: saved._id }, { $set: { threadId: thread._id } });
          saved.threadId = thread._id;
          // Introductory forum post
          const intro = buildEventIntro(newEvent);
          await ForumPost.create({ threadId: thread._id, authorId: createdByUserId, authorUsername: createdByUsername, body: intro });
        } catch (e) {
          logger.warn('Auto thread create failed', { error: e, requestId: req.requestId, eventId: saved?._id || newEvent.id });
        }
      }
      const normalized = domain.normalizeEventRecord(saved);
      domain.syncEventCache(normalized);
      securityEvent('Event created', { requestId: req.requestId, eventId: normalized?.id, createdByUserId });
      res.status(201).json({ message: 'Event created successfully', data: normalized });
    } catch (error) {
      logger.error('Create event error', { error, requestId: req.requestId });
      res.status(500).json({ message: 'Error creating event' });
    }
  });

  // RSVP to an event endpoint
  router.post('/events/:eventId/rsvp', rsvpLimiter, authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const eventIdParam = req.params.eventId;
      const rsvpUserId = String(req.user.id || req.user.userId);
      const rsvpObjectId = domain.toObjectId(rsvpUserId);
      if (mongoose.connection.readyState === 1 && getEventModel() && !rsvpObjectId) {
        return res.status(400).json({ message: 'Authenticated user is missing a persistent identifier' });
      }
      const { ev, source } = await domain.findEventByParam(eventIdParam);
      if (!ev) return res.status(404).json({ message: 'Event not found' });

      if (source === 'db' && mongoose.connection.readyState === 1 && getEventModel()) {
        const ownerId = ev.createdByUserId ? ev.createdByUserId.toString() : undefined;
        if (ownerId && ownerId === rsvpUserId) {
          return res.status(409).json({ message: 'Organizers are automatically listed for their event.' });
        }

        const hasRsvp = Array.isArray(ev.rsvps) && ev.rsvps.map((r) => r?.toString?.() || String(r)).includes(rsvpUserId);
        if (hasRsvp) {
          return res.status(409).json({ message: 'Already RSVPed to this event' });
        }

        await getEventModel().updateOne({ _id: ev._id }, { $addToSet: { rsvps: rsvpObjectId } });
        const updated = await getEventModel().findById(ev._id).lean();
        securityEvent('Event RSVP added', {
          requestId: req.requestId,
          eventId: updated?._id?.toString() || eventIdParam,
          userId: rsvpUserId,
        });
        if (notify && ownerId && ownerId !== rsvpUserId) {
          notify({
            userId: ownerId,
            actorId: rsvpUserId,
            type: 'event_rsvp',
            text: `${req.user.username} is attending "${String(ev.title || ev.name || 'your event').slice(0, 60)}"`,
            link: `/events?event=${ev._id || ev.id}`,
          });
        }
        return res.status(201).json({ message: 'RSVP successful', data: domain.normalizeEventRecord(updated) });
      }

      // Fallback in-memory operation
      const event = ev;
      if (!event) return res.status(404).json({ message: 'Event not found' });
      if (Array.isArray(event.rsvps) && event.rsvps.includes(rsvpUserId)) {
        return res.status(409).json({ message: 'Already RSVPed to this event' });
      }
      event.rsvps = Array.isArray(event.rsvps) ? [...event.rsvps, rsvpUserId] : [rsvpUserId];
      rsvps.push({ id: rsvps.length + 1, eventId: event.id, userId: rsvpUserId, timestamp: new Date().toISOString() });
      return res.status(201).json({ message: 'RSVP successful', data: event });
    } catch (error) {
      logger.error('RSVP error', { error, requestId: req.requestId, eventId: req.params.eventId });
      res.status(500).json({ message: 'Error RSVPing to event' });
    }
  });

  // Cancel RSVP (toggle off)
  router.delete('/events/:eventId/rsvp', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const eventIdParam = req.params.eventId;
      const rsvpUserId = String(req.user.id || req.user.userId);
      const rsvpObjectId = domain.toObjectId(rsvpUserId);
      if (mongoose.connection.readyState === 1 && getEventModel() && !rsvpObjectId) {
        return res.status(400).json({ message: 'Authenticated user is missing a persistent identifier' });
      }
      const { ev, source } = await domain.findEventByParam(eventIdParam);
      if (!ev) return res.status(404).json({ message: 'Event not found' });

      if (source === 'db' && mongoose.connection.readyState === 1 && getEventModel()) {
        await getEventModel().updateOne({ _id: ev._id }, { $pull: { rsvps: rsvpObjectId } });
        const updated = await getEventModel().findById(ev._id).lean();
        securityEvent('Event RSVP removed', {
          requestId: req.requestId,
          eventId: updated?._id?.toString() || eventIdParam,
          userId: rsvpUserId,
        });
        return res.json({ message: 'RSVP removed', data: domain.normalizeEventRecord(updated) });
      }

      const event = ev;
      if (!event) return res.status(404).json({ message: 'Event not found' });
      if (Array.isArray(event.rsvps)) {
        event.rsvps = event.rsvps.filter((v) => String(v) !== rsvpUserId);
      }
      const index = rsvps.findIndex((entry) => String(entry.eventId) === String(event.id) && String(entry.userId) === rsvpUserId);
      if (index > -1) rsvps.splice(index, 1);
      return res.json({ message: 'RSVP removed', data: event });
    } catch (error) {
      logger.error('Cancel RSVP error', { error, requestId: req.requestId, eventId: req.params.eventId });
      res.status(500).json({ message: 'Error cancelling RSVP' });
    }
  });

  // Get all events endpoint
  router.get('/events', async (req, res) => {
    try {
      if (mongoose.connection.readyState === 1 && getEventModel()) {
        const docs = await getEventModel().find({ archived: { $ne: true } }).lean();
        const items = docs.map(domain.normalizeEventRecord);
        return res.json(items);
      }
      res.json(events.map(domain.normalizeEventRecord));
    } catch (error) {
      logger.error('Get events error', { error, requestId: req.requestId });
      res.status(500).json({ message: 'Error fetching events' });
    }
  });

  // Get single event (by numeric id or ObjectId)
  // Refresh job status — registered before the :eventId param route.
  router.get('/events/refresh-status', eventsRefreshStatus);

  router.get('/events/:eventId', async (req, res) => {
    try {
      const { ev, source } = await domain.findEventByParam(req.params.eventId);
      if (!ev) return res.status(404).json({ message: 'Event not found' });
      const payload = domain.normalizeEventRecord(ev);
      res.json(payload);
    } catch (e) {
      logger.error('Get event error', { error: e, requestId: req.requestId, eventId: req.params.eventId });
      res.status(500).json({ message: 'Error fetching event' });
    }
  });

  // Ensure an event has a linked forum thread; create if missing, return normalized event
  router.post('/events/:eventId/ensure-thread', eventWriteLimiter, requireWritableStore, async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1 || !getEventModel()) return res.status(503).json({ message: 'Database not available' });
      const { ev, source } = await domain.findEventByParam(req.params.eventId);
      if (!ev || source !== 'db') return res.status(404).json({ message: 'Event not found' });
      const doc = await getEventModel().findById(ev._id);
      if (!doc.threadId) {
        const title = doc.name || doc.title || 'Event';
        const thread = await ForumThread.create({ categoryId: 'cat3', title, authorId: doc.createdByUserId, authorUsername: doc.createdByUsername, autoGenerated: true });
        doc.threadId = thread._id;
        await doc.save();
        // Post intro
        try {
          const intro = buildEventIntro(doc);
          await ForumPost.create({ threadId: thread._id, authorId: doc.createdByUserId, authorUsername: doc.createdByUsername, body: intro });
        } catch (e) {
          logger.warn('Intro post failed', { error: e, requestId: req.requestId, eventId: req.params.eventId });
        }
      }
      return res.json(domain.normalizeEventRecord(doc));
    } catch (e) {
      logger.error('Ensure thread error', { error: e, requestId: req.requestId, eventId: req.params.eventId });
      res.status(500).json({ message: 'Error ensuring thread' });
    }
  });

  // Get user's RSVPs endpoint
  router.get('/my-rsvps', authenticateToken, async (req, res) => {
    try {
      const rsvpUserId = String(req.user.id || req.user.userId);
      const rsvpObjectId = domain.toObjectId(rsvpUserId);
      if (mongoose.connection.readyState === 1 && getEventModel()) {
        if (!rsvpObjectId) {
          return res.status(400).json({ message: 'Authenticated user is missing a persistent identifier' });
        }
        const docs = await getEventModel().find({ rsvps: rsvpObjectId }).lean();
        return res.json(docs.map(domain.normalizeEventRecord));
      }

      // Fallback: derive from in-memory events
      const inMemory = events
        .filter((event) => Array.isArray(event.rsvps) && event.rsvps.includes(rsvpUserId))
        .map((event) => domain.normalizeEventRecord(event));
      res.json(inMemory);
    } catch (error) {
      logger.error('Get my RSVPs error', { error, requestId: req.requestId });
      res.status(500).json({ message: 'Error fetching your RSVPs' });
    }
  });

  // Event comments
  router.post('/events/:eventId/comments', eventWriteLimiter, authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const eventIdParam = req.params.eventId;
      const { text } = req.body;
      if (!text) return res.status(400).json({ message: 'text required' });
      const { ev, source } = await domain.findEventByParam(eventIdParam);
      if (!ev) return res.status(404).json({ message: 'Event not found' });
      if (source === 'db') {
        const doc = await getEventModel().findById(ev._id);
        const commentUserId = new mongoose.Types.ObjectId(req.user.id || req.user.userId);
        const comment = { id: Date.now(), user: req.user.username, userId: commentUserId, text, timestamp: new Date().toISOString() };
        // Mirror to forum thread if available
        if (doc.threadId) {
          try {
            const fp = await ForumPost.create({ threadId: doc.threadId, authorId: comment.userId, authorUsername: comment.user, body: text });
            comment.forumPostId = fp._id;
          } catch (mir) {
            logger.warn('Forum mirror failed', { error: mir, requestId: req.requestId, eventId: eventIdParam });
          }
        }
        doc.comments = doc.comments || [];
        doc.comments.push(comment);
        await doc.save();
        return res.status(201).json({ ...comment, userId: commentUserId.toString() });
      }
      const comment = { id: Date.now(), user: req.user.username, userId: req.user.id || req.user.userId, text, timestamp: new Date().toISOString() };
      ev.comments = ev.comments || [];
      ev.comments.push(comment);
      securityEvent('Event comment added', { requestId: req.requestId, eventId: eventIdParam, userId: comment.userId });
      res.status(201).json(comment);
    } catch (e) {
      logger.error('Add comment error', { error: e, requestId: req.requestId, eventId: req.params.eventId });
      res.status(500).json({ message: 'Error adding comment' });
    }
  });

  router.put('/events/:eventId/comments/:commentId', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const eventIdParam = req.params.eventId;
      const commentId = parseInt(req.params.commentId, 10);
      const { text } = req.body;
      if (!text) return res.status(400).json({ message: 'text required' });
      const { ev, source } = await domain.findEventByParam(eventIdParam);
      if (!ev) return res.status(404).json({ message: 'Event not found' });
      const userId = String(req.user.id || req.user.userId);
      if (source === 'db') {
        const doc = await getEventModel().findById(ev._id);
        const c = (doc.comments || []).find(x => x.id === commentId);
        if (!c) return res.status(404).json({ message: 'Comment not found' });
        const can = String(c.userId) === userId || String(doc.createdByUserId) === userId || req.user.developerOverride;
        if (!can) return res.status(403).json({ message: 'Forbidden' });
        c.text = text;
        // Mirror to forum post if present
        if (c.forumPostId) {
          try { await ForumPost.updateOne({ _id: c.forumPostId }, { $set: { body: text } }); } catch (e) { logger.warn('Forum mirror edit failed', { error: e, requestId: req.requestId, eventId: eventIdParam }); }
        }
        await doc.save();
        securityEvent('Event comment edited', { requestId: req.requestId, eventId: eventIdParam, commentId, userId });
        return res.json({ ...c, userId: c.userId ? c.userId.toString() : undefined });
      }
      const c = (ev.comments || []).find(x => x.id === commentId);
      if (!c) return res.status(404).json({ message: 'Comment not found' });
      const can = String(c.userId) === userId || req.user.developerOverride;
      if (!can) return res.status(403).json({ message: 'Forbidden' });
      c.text = text;
      securityEvent('Event comment edited', { requestId: req.requestId, eventId: eventIdParam, commentId, userId });
      res.json(c);
    } catch (e) {
      logger.error('Edit comment error', { error: e, requestId: req.requestId, eventId: req.params.eventId, commentId: req.params.commentId });
      res.status(500).json({ message: 'Error editing comment' });
    }
  });

  router.delete('/events/:eventId/comments/:commentId', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const eventIdParam = req.params.eventId;
      const commentId = parseInt(req.params.commentId, 10);
      const { ev, source } = await domain.findEventByParam(eventIdParam);
      if (!ev) return res.status(404).json({ message: 'Event not found' });
      const userId = String(req.user.id || req.user.userId);
      if (source === 'db') {
        const doc = await getEventModel().findById(ev._id);
        const idx = (doc.comments || []).findIndex(x => x.id === commentId);
        if (idx === -1) return res.status(404).json({ message: 'Comment not found' });
        const c = doc.comments[idx];
        const can = String(c.userId) === userId || String(doc.createdByUserId) === userId || req.user.developerOverride;
        if (!can) return res.status(403).json({ message: 'Forbidden' });
        const removed = doc.comments.splice(idx, 1)[0];
        if (removed && removed.forumPostId) {
          try { await ForumPost.deleteOne({ _id: removed.forumPostId }); } catch (e) { logger.warn('Forum mirror delete failed', { error: e, requestId: req.requestId, eventId: eventIdParam }); }
        }
        await doc.save();
        securityEvent('Event comment deleted', { requestId: req.requestId, eventId: eventIdParam, commentId, userId });
        return res.json({ ok: true });
      }
      const idx = (ev.comments || []).findIndex(x => x.id === commentId);
      if (idx === -1) return res.status(404).json({ message: 'Comment not found' });
      const c = ev.comments[idx];
      const can = String(c.userId) === userId || req.user.developerOverride;
      if (!can) return res.status(403).json({ message: 'Forbidden' });
      ev.comments.splice(idx, 1);
      securityEvent('Event comment deleted', { requestId: req.requestId, eventId: eventIdParam, commentId, userId });
      res.json({ ok: true });
    } catch (e) {
      logger.error('Delete comment error', { error: e, requestId: req.requestId, eventId: req.params.eventId, commentId: req.params.commentId });
      res.status(500).json({ message: 'Error deleting comment' });
    }
  });

  router.delete('/events/:eventId', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const eventIdParam = req.params.eventId;
      const { ev, source } = await domain.findEventByParam(eventIdParam);
      if (!ev) return res.status(404).json({ message: 'Event not found' });
      const userId = String(req.user.id || req.user.userId);
      if (source === 'db') {
        const doc = await getEventModel().findById(ev._id);
        const can = String(doc.createdByUserId) === userId || req.user.developerOverride;
        if (!can) return res.status(403).json({ message: 'Forbidden' });
        // Delete associated thread and posts if any
        if (doc.threadId) {
          try {
            await ForumPost.deleteMany({ threadId: doc.threadId });
            await ForumThread.deleteOne({ _id: doc.threadId });
          } catch (e) {
            logger.warn('Delete thread cascade failed', { error: e, requestId: req.requestId, eventId: eventIdParam });
          }
        }
        await getEventModel().deleteOne({ _id: ev._id });
        securityEvent('Event deleted', { requestId: req.requestId, eventId: eventIdParam, userId });
        events.splice(events.findIndex((e) => String(e.id) === String(eventIdParam)), 1);
        return res.json({ ok: true });
      }
      // Memory fallback — same owner check as the db path
      const idx = events.findIndex(e => String(e.id) === String(eventIdParam));
      if (idx === -1) return res.status(404).json({ message: 'Event not found' });
      const memEv = events[idx];
      const canMem = String(memEv.createdByUserId || memEv.createdBy) === userId || req.user.developerOverride;
      if (!canMem) return res.status(403).json({ message: 'Forbidden' });
      events.splice(idx, 1);
      securityEvent('Event deleted', { requestId: req.requestId, eventId: eventIdParam, userId });
      res.json({ ok: true });
    } catch (e) {
      logger.error('Delete event error', { error: e, requestId: req.requestId, eventId: req.params.eventId });
      res.status(500).json({ message: 'Error deleting event' });
    }
  });

  router.put('/events/:eventId', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const eventIdParam = req.params.eventId;
      const { ev, source } = await domain.findEventByParam(eventIdParam);
      if (!ev) return res.status(404).json({ message: 'Event not found' });
      const userId = String(req.user.id || req.user.userId);
      const allowed = ((f) => ({ name: f.name, description: f.description, date: f.date, location: f.location, image: f.image, thumbnail: f.thumbnail, schedule: f.schedule, tags: f.tags, sourceUrl: f.sourceUrl, ticketUrl: f.ticketUrl, providers: f.providers, mapLink: f.mapLink, dateText: f.dateText, venue: f.venue }))(req.body || {});
      if (allowed.sourceUrl !== undefined && !(typeof allowed.sourceUrl === 'string' && /^https?:\/\//i.test(allowed.sourceUrl))) allowed.sourceUrl = undefined;
      if (allowed.ticketUrl !== undefined && !(typeof allowed.ticketUrl === 'string' && /^https?:\/\//i.test(allowed.ticketUrl))) allowed.ticketUrl = undefined;
      if (allowed.mapLink !== undefined && !(typeof allowed.mapLink === 'string' && /^https?:\/\//i.test(allowed.mapLink))) allowed.mapLink = undefined;
      if (allowed.providers !== undefined) {
        allowed.providers = Array.isArray(allowed.providers)
          ? allowed.providers.filter((p) => p && typeof p.link === 'string' && /^https?:\/\//i.test(p.link)).map((p) => ({ name: String(p.name || 'Listing').slice(0, 80), link: p.link })).slice(0, 10)
          : undefined;
      }
      if (source === 'db') {
        const doc = await getEventModel().findById(ev._id);
        const can = String(doc.createdByUserId) === userId || req.user.developerOverride;
        if (!can) return res.status(403).json({ message: 'Forbidden' });
        const oldName = doc.name || doc.title;
        Object.assign(doc, allowed);
        await doc.save();
        // If name changed, update thread title; if description changed, add a system post
        if (doc.threadId) {
          try {
            if (allowed.name && allowed.name !== oldName) {
              await ForumThread.updateOne({ _id: doc.threadId }, { $set: { title: allowed.name } });
            }
            if (allowed.description) {
              const body = `Event details updated by organizer.\n\n${allowed.description}`;
              await ForumPost.create({ threadId: doc.threadId, authorId: userId, authorUsername: req.user.username, body });
            }
          } catch (e) {
            logger.warn('Thread update note failed', { error: e, requestId: req.requestId, eventId: eventIdParam });
          }
        }
        securityEvent('Event updated', { requestId: req.requestId, eventId: eventIdParam, userId });
        const normalized = domain.normalizeEventRecord(doc);
        domain.syncEventCache(normalized);
        return res.json({ message: 'Event updated successfully', data: normalized });
      }
      // Memory fallback — same field whitelist + owner check as the db path
      const idx = events.findIndex(e => String(e.id) === String(eventIdParam));
      if (idx === -1) return res.status(404).json({ message: 'Event not found' });
      const memEv = events[idx];
      const canMem = String(memEv.createdByUserId || memEv.createdBy) === userId || req.user.developerOverride;
      if (!canMem) return res.status(403).json({ message: 'Forbidden' });
      Object.assign(memEv, allowed);
      securityEvent('Event updated', { requestId: req.requestId, eventId: eventIdParam, userId });
      res.json({ message: 'Event updated successfully', data: domain.normalizeEventRecord(events[idx]) });
    } catch (e) {
      logger.error('Update event error', { error: e, requestId: req.requestId, eventId: req.params.eventId });
      res.status(500).json({ message: 'Error updating event' });
    }
  });


  return router;
};
