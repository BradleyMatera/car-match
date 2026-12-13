// Shared events domain helpers — used by routes/events.js and the
// SerpAPI refresh pipeline (refresh/index.js).
const mongoose = require('mongoose');
const { logger } = require('../logger');
const { isObjectIdLike } = require('../utils');

module.exports = function createEventsDomain({ events, getEventModel, ephemeralAllowed }) {

  // --- Helpers: Events ---
  const toObjectId = (value) => {
    if (value == null) return null;
    const str = String(value);
    return mongoose.Types.ObjectId.isValid(str) ? new mongoose.Types.ObjectId(str) : null;
  };

  const computeNextEventId = async () => {
    let nextId = events.length + 1;
    if (mongoose.connection.readyState === 1 && getEventModel()) {
      try {
        const latest = await getEventModel().findOne({}).sort({ id: -1 }).lean();
        if (latest && typeof latest.id !== 'undefined') {
          const numeric = Number(latest.id);
          if (!Number.isNaN(numeric)) {
            nextId = numeric + 1;
          } else {
            nextId = Date.now();
          }
        } else {
          nextId = Math.max(nextId, 1);
        }
      } catch (e) {
        logger.warn('Unable to compute next event id from Mongo', { error: e });
        nextId = Math.max(nextId, Date.now());
      }
    }
    return nextId;
  };

  const syncEventCache = (normalizedEvent) => {
    if (!normalizedEvent || typeof normalizedEvent.id === 'undefined') return;
    const key = String(normalizedEvent.id);
    const index = events.findIndex((e) => String(e.id) === key);
    if (index > -1) {
      events[index] = {
        ...events[index],
        ...normalizedEvent,
      };
    } else {
      events.push({ ...normalizedEvent });
    }
  };
  async function findEventByParam(eventIdParam) {
    // Prefer persistent DB if available
    const n = Number(eventIdParam);
    if (!Number.isNaN(n) && mongoose.connection.readyState === 1 && getEventModel()) {
      let doc = await getEventModel().findOne({ id: n });
      if (!doc) {
        doc = await getEventModel().findOne({ id: String(eventIdParam) });
      }
      if (doc) return { ev: doc, source: 'db' };
    }
    if (mongoose.connection.readyState === 1 && getEventModel() && isObjectIdLike(eventIdParam)) {
      const doc = await getEventModel().findById(eventIdParam);
      if (doc) return { ev: doc, source: 'db' };
    }
    // Fallback to in-memory. Normalize to string compare: syncEventCache stores
    // normalized records whose id is a string, while seeds/legacy items keep
    // numeric ids.
    if (!Number.isNaN(n) && ephemeralAllowed) {
      const evMem = events.find(e => String(e.id) === String(n));
      if (evMem) return { ev: evMem, source: 'mem' };
    }
    return { ev: null, source: null };
  }

  function normalizeEventRecord(raw) {
    if (!raw) return null;
    const doc = raw.toObject ? raw.toObject() : raw;
    const normalizedRsvps = Array.isArray(doc.rsvps)
      ? doc.rsvps.map((entry) => (entry && entry.toString ? entry.toString() : String(entry)))
      : [];
    const normalizedComments = Array.isArray(doc.comments)
      ? doc.comments.map((comment) => ({
          ...comment,
          userId: comment?.userId ? comment.userId.toString() : undefined,
        }))
      : [];

    const createdByUserId = doc.createdByUserId ? doc.createdByUserId.toString() : undefined;

    return {
      id: doc.id != null ? String(doc.id) : doc._id ? doc._id.toString() : undefined,
      title: doc.title || doc.name,
      name: doc.name || doc.title,
      date: doc.date,
      location: doc.location,
      description: doc.description,
      image: doc.image,
      thumbnail: doc.thumbnail,
      schedule: doc.schedule || [],
      comments: normalizedComments,
      rsvps: normalizedRsvps,
      rsvpCount: normalizedRsvps.length,
      createdByUserId,
      createdByUsername: doc.createdByUsername,
      tags: doc.tags || [],
      threadId: doc.threadId,
      source: doc.source,
      sourceUrl: doc.sourceUrl,
      ticketUrl: doc.ticketUrl,
      providers: Array.isArray(doc.providers)
        ? doc.providers.map((p) => ({ name: p?.name, link: p?.link })).filter((p) => p.link)
        : [],
      mapLink: doc.mapLink,
      dateText: doc.dateText,
      venue: doc.venue,
      organizerUsername: doc.organizerUsername,
    };
  }

  // Mark a message as read or unread

  return { toObjectId, computeNextEventId, syncEventCache, findEventByParam, normalizeEventRecord };
};
