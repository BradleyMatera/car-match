// Session records: works against the Session mongoose model when connected,
// or an injected in-memory array otherwise. A session is "live" while it has
// no revokedAt; revocation marks the record rather than deleting it so the
// sessions endpoint doubles as login history.
const mongoose = require('mongoose');
const crypto = require('crypto');
const { logger } = require('../logger');

const SESSION_TTL_MS = 90 * 24 * 3600 * 1000;
const TOUCH_INTERVAL_MS = 60 * 1000; // lastSeenAt write throttle

// Coarse "Browser · OS" label from a User-Agent string. Deliberately
// conservative — unidentified values fall back rather than guess.
const sessionLabel = (ua) => {
  const s = String(ua || '');
  let browser = 'Unknown browser';
  if (/Edg\//.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera\//.test(s)) browser = 'Opera';
  else if (/Firefox\//.test(s)) browser = 'Firefox';
  else if (/Chrome\//.test(s)) browser = 'Chrome';
  else if (/Safari\//.test(s)) browser = 'Safari';
  let os = 'Unknown OS';
  if (/iPhone|iPad|iPod/.test(s)) os = 'iOS';
  else if (/Android/.test(s)) os = 'Android';
  else if (/Windows/.test(s)) os = 'Windows';
  else if (/Mac OS X/.test(s)) os = 'macOS';
  else if (/Linux/.test(s)) os = 'Linux';
  else if (/CrOS/.test(s)) os = 'ChromeOS';
  return `${browser} · ${os}`;
};

module.exports = function createSessionStore({ getSessionModel, sessions }) {
  const dbReady = () => mongoose.connection.readyState === 1 && getSessionModel && getSessionModel();
  const mem = () => sessions; // injected array

  const shape = (s) => ({
    id: String(s._id || s.id),
    createdAt: s.createdAt,
    lastSeenAt: s.lastSeenAt,
    label: s.label || '',
    ip: s.ip ? 'on record' : '', // surface presence, not the address itself
    current: !!s.current,
    revokedAt: s.revokedAt || null,
    revokedReason: s.revokedReason || null,
  });

  const pruneMem = (userId) => {
    const cutoff = Date.now() - SESSION_TTL_MS;
    for (let i = mem().length - 1; i >= 0; i--) {
      const s = mem()[i];
      if (String(s.userId) === String(userId) && new Date(s.createdAt).getTime() < cutoff) mem().splice(i, 1);
    }
  };

  const create = async ({ userId, ip, userAgent }) => {
    const rec = {
      userId: String(userId),
      createdAt: new Date(),
      lastSeenAt: new Date(),
      ip: String(ip || '').slice(0, 64),
      userAgent: String(userAgent || '').slice(0, 300),
      label: sessionLabel(userAgent),
      revokedAt: null,
      revokedReason: null,
    };
    if (dbReady()) {
      const doc = await getSessionModel().create(rec);
      return { id: doc._id.toString() };
    }
    rec.id = crypto.randomUUID();
    mem().push(rec);
    pruneMem(rec.userId);
    return { id: rec.id };
  };

  // Is this sid still live for this user? Fails closed on lookup errors.
  const isLive = async ({ userId, sid }) => {
    if (!sid) return false;
    try {
      if (dbReady()) {
        const doc = await getSessionModel().findOne({ _id: sid, userId: String(userId) }).select('revokedAt').lean();
        return !!(doc && !doc.revokedAt);
      }
      const s = mem().find(x => String(x.id) === String(sid) && String(x.userId) === String(userId));
      return !!(s && !s.revokedAt);
    } catch (e) {
      logger.warn('Session lookup failed', { error: e.message, userId });
      return false;
    }
  };

  // Opportunistic lastSeenAt bump, throttled to once per minute per session.
  const touch = async ({ userId, sid }) => {
    try {
      const now = Date.now();
      const before = new Date(now - TOUCH_INTERVAL_MS);
      if (dbReady()) {
        await getSessionModel().updateOne({ _id: sid, userId: String(userId), revokedAt: null, lastSeenAt: { $lt: before } }, { $set: { lastSeenAt: new Date(now) } });
      } else {
        const s = mem().find(x => String(x.id) === String(sid) && String(x.userId) === String(userId));
        if (s && !s.revokedAt && new Date(s.lastSeenAt).getTime() < before.getTime()) s.lastSeenAt = new Date(now);
      }
    } catch (_) { /* lastSeen is advisory — never block the request */ }
  };

  const listForUser = async ({ userId, currentSid }) => {
    let rows = [];
    if (dbReady()) {
      rows = await getSessionModel().find({ userId: String(userId) }).sort({ createdAt: -1 }).limit(50).lean();
    } else {
      pruneMem(userId);
      rows = mem().filter(s => String(s.userId) === String(userId))
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 50);
    }
    return rows.map(s => shape({ ...s, current: String(s._id || s.id) === String(currentSid) }));
  };

  const revoke = async ({ userId, sid, reason = 'user' }) => {
    if (dbReady()) {
      const r = await getSessionModel().updateOne(
        { _id: sid, userId: String(userId), revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: reason } });
      return r.matchedCount > 0;
    }
    const s = mem().find(x => String(x.id) === String(sid) && String(x.userId) === String(userId));
    if (!s || s.revokedAt) return false;
    s.revokedAt = new Date(); s.revokedReason = reason;
    return true;
  };

  // Returns count revoked. The caller is responsible for also bumping
  // user.sessionsRevokedAt so legacy (sid-less) tokens die too.
  const revokeAllExcept = async ({ userId, keepSid, reason = 'revoke-others' }) => {
    if (dbReady()) {
      const r = await getSessionModel().updateMany(
        { userId: String(userId), _id: { $ne: keepSid }, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: reason } });
      return r.modifiedCount;
    }
    let n = 0;
    for (const s of mem()) {
      if (String(s.userId) === String(userId) && String(s.id) !== String(keepSid) && !s.revokedAt) {
        s.revokedAt = new Date(); s.revokedReason = reason; n++;
      }
    }
    return n;
  };

  return { create, isLive, touch, listForUser, revoke, revokeAllExcept, sessionLabel };
};
