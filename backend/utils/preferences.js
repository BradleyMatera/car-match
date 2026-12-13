// Canonical user preferences: one module owns the shape, the defaults, and
// validation. Both storage modes read through `mergeWithDefaults` (which also
// translates legacy flat keys) and all writes go through
// `sanitizePreferencesPatch`. A key not listed here cannot be persisted.

const NOTIFICATION_CATEGORIES = ['messages', 'forumReplies', 'follows', 'eventRsvps', 'eventReminders', 'system'];
const NOTIFICATION_CHANNELS = ['inapp', 'email'];

const DEFAULTS = Object.freeze({
  notifications: {
    inapp: { messages: true, forumReplies: true, follows: true, eventRsvps: true, eventReminders: true, system: true },
    email: { messages: true, forumReplies: true, follows: false, eventRsvps: true, eventReminders: true, system: false },
  },
  privacy: {
    showProfile: true,
    searchable: true,
    showEmail: false,
    showGarage: true,
    allowMessages: 'everyone', // everyone | followed | none
  },
  display: { theme: 'system', textSize: 'normal', design: 'editorial' },
  security: { loginAlerts: true },
  connections: { instagram: '', twitter: '', website: '' },
});

const ENUMS = {
  'privacy.allowMessages': ['everyone', 'followed', 'none'],
  'display.theme': ['light', 'dark', 'system'],
  'display.textSize': ['normal', 'large'],
  'display.design': ['editorial', 'classic', 'midnight'],
};

// Legacy flat keys stored by the pre-matrix schema → canonical path.
const LEGACY_NOTIFICATION_KEYS = {
  messagesEmail: 'messages',
  forumRepliesEmail: 'forumReplies',
  eventRemindersEmail: 'eventRsvps',
};

// Notification type (Notification.type enum) → preference category key.
const CATEGORY_BY_TYPE = {
  message: 'messages',
  forum_reply: 'forumReplies',
  event_rsvp: 'eventRsvps',
  event_reminder: 'eventReminders',
  follow: 'follows',
  system: 'system',
};

const defaultPreferences = () => JSON.parse(JSON.stringify(DEFAULTS));

// Merge a stored (possibly partial or legacy-shaped) preference doc onto the
// canonical defaults. Never mutates inputs.
const mergeWithDefaults = (stored) => {
  const out = defaultPreferences();
  if (!stored || typeof stored !== 'object') return out;
  const n = stored.notifications || {};
  for (const ch of NOTIFICATION_CHANNELS) {
    const src = (n[ch] && typeof n[ch] === 'object') ? n[ch] : {};
    for (const c of NOTIFICATION_CATEGORIES) {
      if (typeof src[c] === 'boolean') out.notifications[ch][c] = src[c];
    }
  }
  for (const [legacy, category] of Object.entries(LEGACY_NOTIFICATION_KEYS)) {
    if (typeof n[legacy] === 'boolean') out.notifications.email[category] = n[legacy];
  }
  const pv = stored.privacy || {};
  for (const k of ['showProfile', 'searchable', 'showEmail', 'showGarage']) {
    if (typeof pv[k] === 'boolean') out.privacy[k] = pv[k];
  }
  if (ENUMS['privacy.allowMessages'].includes(pv.allowMessages)) out.privacy.allowMessages = pv.allowMessages;
  const d = stored.display || {};
  if (ENUMS['display.theme'].includes(d.theme)) out.display.theme = d.theme;
  if (ENUMS['display.textSize'].includes(d.textSize)) out.display.textSize = d.textSize;
  if (ENUMS['display.design'].includes(d.design)) out.display.design = d.design;
  const s = stored.security || {};
  if (typeof s.loginAlerts === 'boolean') out.security.loginAlerts = s.loginAlerts;
  const c = stored.connections || {};
  for (const k of ['instagram', 'twitter', 'website']) {
    if (typeof c[k] === 'string') out.connections[k] = c[k].slice(0, 200);
  }
  return out;
};

// Validate a client patch. Returns a clean partial containing only known keys
// with well-typed, in-range values. Unknown keys and invalid values are
// dropped rather than rejected — a settings save should never fail wholesale
// because one field was stale.
const sanitizePreferencesPatch = (patch) => {
  const clean = {};
  if (!patch || typeof patch !== 'object') return clean;
  const n = patch.notifications;
  if (n && typeof n === 'object') {
    for (const ch of NOTIFICATION_CHANNELS) {
      const src = n[ch];
      if (!src || typeof src !== 'object') continue;
      for (const c of NOTIFICATION_CATEGORIES) {
        if (typeof src[c] === 'boolean') {
          clean.notifications = clean.notifications || {};
          clean.notifications[ch] = clean.notifications[ch] || {};
          clean.notifications[ch][c] = src[c];
        }
      }
    }
    for (const [legacy, category] of Object.entries(LEGACY_NOTIFICATION_KEYS)) {
      if (typeof n[legacy] === 'boolean') {
        clean.notifications = clean.notifications || {};
        clean.notifications.email = clean.notifications.email || {};
        clean.notifications.email[category] = n[legacy];
      }
    }
  }
  const pv = patch.privacy;
  if (pv && typeof pv === 'object') {
    for (const k of ['showProfile', 'searchable', 'showEmail', 'showGarage']) {
      if (typeof pv[k] === 'boolean') {
        clean.privacy = clean.privacy || {};
        clean.privacy[k] = pv[k];
      }
    }
    if (ENUMS['privacy.allowMessages'].includes(pv.allowMessages)) {
      clean.privacy = clean.privacy || {};
      clean.privacy.allowMessages = pv.allowMessages;
    }
  }
  const d = patch.display;
  if (d && typeof d === 'object') {
    if (ENUMS['display.theme'].includes(d.theme)) {
      clean.display = clean.display || {};
      clean.display.theme = d.theme;
    }
    if (ENUMS['display.textSize'].includes(d.textSize)) {
      clean.display = clean.display || {};
      clean.display.textSize = d.textSize;
    }
    if (ENUMS['display.design'].includes(d.design)) {
      clean.display = clean.display || {};
      clean.display.design = d.design;
    }
  }
  const s = patch.security;
  if (s && typeof s === 'object' && typeof s.loginAlerts === 'boolean') {
    clean.security = { loginAlerts: s.loginAlerts };
  }
  const c = patch.connections;
  if (c && typeof c === 'object') {
    for (const k of ['instagram', 'twitter', 'website']) {
      if (typeof c[k] === 'string') {
        clean.connections = clean.connections || {};
        clean.connections[k] = c[k].slice(0, 200);
      }
    }
  }
  return clean;
};

// Deep-merge a sanitized partial into a canonical prefs object.
const applyPatch = (prefs, patch) => {
  const out = JSON.parse(JSON.stringify(prefs || DEFAULTS));
  for (const [group, fields] of Object.entries(patch || {})) {
    if (fields && typeof fields === 'object' && !Array.isArray(fields)) {
      out[group] = out[group] || {};
      for (const [k, v] of Object.entries(fields)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          out[group][k] = { ...(out[group][k] || {}), ...v };
        } else {
          out[group][k] = v;
        }
      }
    }
  }
  return out;
};

module.exports = {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  CATEGORY_BY_TYPE,
  DEFAULTS,
  defaultPreferences,
  mergeWithDefaults,
  sanitizePreferencesPatch,
  applyPatch,
};
