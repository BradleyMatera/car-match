// Production REST client that talks to the live backend (Google Cloud Run).
// Falls back to localhost in development when no base URL override is provided.

const API_BASE_URL = (
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_BASE_URL)
  || (typeof window !== 'undefined' && window.location?.hostname && (
      /github\.io$/.test(window.location.hostname)
        ? 'https://car-match-backend-235262169348.us-central1.run.app'
        : `${window.location.protocol}//${window.location.hostname}:3001`
     ))
  || ''
);

const json = (resp) => resp.json();
const STATUS_FALLBACKS = {
  400: 'The request was rejected — check the submitted values.',
  401: 'Your session has expired — please sign in again.',
  403: 'You do not have permission to do that.',
  404: 'Not found — it may have been removed.',
  408: 'The request timed out — please try again.',
  413: 'That upload is too large.',
  429: 'Too many requests — slow down and try again shortly.',
  500: 'Server error — please try again.',
  502: 'The service is unreachable right now — try again shortly.',
  503: 'The service is temporarily unavailable — try again shortly.',
};
const ok = async (resp) => {
  if (!resp.ok) {
    let msg;
    try {
      const e = await resp.json();
      if (e && e.message) msg = e.message;
    } catch {}
    const err = new Error(msg || STATUS_FALLBACKS[resp.status] || `HTTP ${resp.status}`);
    err.status = resp.status;
    throw err;
  }
  return resp;
};

const authHeader = (token) => ({ Authorization: `Bearer ${token}` });
const jsonHeader = { 'Content-Type': 'application/json' };

const getStoredToken = () => {
  if (typeof localStorage !== 'undefined') return localStorage.getItem('authToken');
  return null;
};
const getStoredUser = () => {
  if (typeof localStorage !== 'undefined') {
    const raw = localStorage.getItem('currentUser');
    if (raw) {
      try { return JSON.parse(raw); } catch {}
    }
  }
  return null;
};

const ensureString = (value) => (value == null ? undefined : String(value));

const normalizeEvent = (raw = {}) => {
  const createdByUserId = raw.createdByUserId != null
    ? ensureString(raw.createdByUserId)
    : raw.organizerId != null
      ? ensureString(raw.organizerId)
      : undefined;
  const comments = Array.isArray(raw.comments)
    ? raw.comments.map((comment) => ({
        ...comment,
        userId: comment?.userId != null ? ensureString(comment.userId) : ensureString(comment?.userId?.id || comment?.user),
      }))
    : [];
  const rsvps = Array.isArray(raw.rsvps)
    ? raw.rsvps.map((entry) => (entry && typeof entry === 'object' && 'toString' in entry ? entry.toString() : ensureString(entry)))
    : [];
  return {
    id: raw.id != null ? ensureString(raw.id) : ensureString(raw._id),
    title: raw.title || raw.name,
    name: raw.name || raw.title,
    date: raw.date,
    location: raw.location,
    description: raw.description,
    image: raw.image,
    thumbnail: raw.thumbnail,
    schedule: raw.schedule || [],
    comments,
    rsvps,
    rsvpCount: rsvps.length || raw.rsvpCount || 0,
    createdByUserId,
    createdByUsername: raw.createdByUsername || raw.organizerUsername,
    tags: raw.tags || [],
    threadId: raw.threadId ? ensureString(raw.threadId) : undefined,
    sourceUrl: raw.sourceUrl,
    source: raw.source,
    ticketUrl: raw.ticketUrl,
    providers: Array.isArray(raw.providers)
      ? raw.providers.filter((p) => p && p.link).map((p) => ({ name: p.name, link: p.link }))
      : [],
    mapLink: raw.mapLink,
    dateText: raw.dateText,
    venue: raw.venue && typeof raw.venue === 'object' ? {
      name: raw.venue.name,
      address: Array.isArray(raw.venue.address) ? raw.venue.address : [],
      city: raw.venue.city,
      state: raw.venue.state,
      link: raw.venue.link,
    } : undefined,
  };
};

const normalizeUser = (raw = {}) => {
  const baseId = raw.id ?? raw._id ?? raw.userId;
  const developerOverride = !!raw.developerOverride;
  const inferredRole = raw.role || (developerOverride ? 'admin' : 'user');
  return {
    id: ensureString(baseId),
    username: raw.username || '',
    name: raw.name || raw.displayTag || raw.username || '',
    displayTag: raw.displayTag || raw.name || raw.username || '',
    email: raw.email || '',
    premiumStatus: !!raw.premiumStatus,
    developerOverride,
    role: inferredRole,
    location: raw.location || {},
    biography: raw.biography || '',
    profileImage: raw.profileImage || '',
    preferences: raw.preferences || {},
  };
};

const combineEventResponse = (payload) => {
  if (!payload) return payload;
  if (Array.isArray(payload)) return payload.map((event) => ({ ...normalizeEvent(event), eventId: ensureString(event.id ?? event._id) }));
  if (payload.data) {
    return { ...payload, data: normalizeEvent(payload.data) };
  }
  return normalizeEvent(payload);
};

const api = {
  // --- Auth ---
  registerUser: async (userData) =>
    ok(await fetch(`${API_BASE_URL}/register`, { method: 'POST', headers: jsonHeader, body: JSON.stringify(userData) })).then(json),

  loginUser: async (username, password) => {
    const data = await ok(await fetch(`${API_BASE_URL}/login`, {
      method: 'POST',
      headers: jsonHeader,
      body: JSON.stringify({ username, password }),
    })).then(json);
    return {
      token: data.token,
      user: normalizeUser({
        id: data.userId,
        userId: data.userId,
        username: data.username,
        name: data.name,
        displayTag: data.displayTag,
        premiumStatus: data.premiumStatus,
        developerOverride: data.developerOverride,
        role: data.role,
      }),
    };
  },

  forgotPassword: async (identifier) =>
    ok(await fetch(`${API_BASE_URL}/auth/forgot-password`, {
      method: 'POST', headers: jsonHeader, body: JSON.stringify({ identifier }),
    })).then(json),

  resetPassword: async (token, newPassword) =>
    ok(await fetch(`${API_BASE_URL}/auth/reset-password`, {
      method: 'POST', headers: jsonHeader, body: JSON.stringify({ token, newPassword }),
    })).then(json),

  verifyEmail: async (token) =>
    ok(await fetch(`${API_BASE_URL}/auth/verify-email`, {
      method: 'POST', headers: jsonHeader, body: JSON.stringify({ token }),
    })).then(json),

  resendVerification: async (token) =>
    ok(await fetch(`${API_BASE_URL}/users/me/resend-verification`, {
      method: 'POST', headers: { ...jsonHeader, ...authHeader(token) },
    })).then(json),

  // --- Social ---
  followUser: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/users/${encodeURIComponent(id)}/follow`, {
      method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: '{}',
    })).then(json),

  blockUser: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/users/${encodeURIComponent(id)}/block`, {
      method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: '{}',
    })).then(json),
  unblockUser: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/users/${encodeURIComponent(id)}/block`, {
      method: 'DELETE', headers: authHeader(token),
    })).then(json),
  getBlocks: async (token) =>
    ok(await fetch(`${API_BASE_URL}/users/me/blocks`, { headers: authHeader(token) })).then(json),
  reportTarget: async (token, { targetType, targetId, reason, details }) =>
    ok(await fetch(`${API_BASE_URL}/reports`, {
      method: 'POST', headers: { ...jsonHeader, ...authHeader(token) },
      body: JSON.stringify({ targetType, targetId, reason, details }),
    })).then(json),
  getMyReports: async (token) =>
    ok(await fetch(`${API_BASE_URL}/reports/mine`, { headers: authHeader(token) })).then(json),
  unfollowUser: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/users/${encodeURIComponent(id)}/follow`, {
      method: 'DELETE', headers: { ...jsonHeader, ...authHeader(token) },
    })).then(json),

  getSocialStats: async (id, token) =>
    ok(await fetch(`${API_BASE_URL}/users/${encodeURIComponent(id)}/social`, {
      headers: token ? authHeader(token) : {},
    })).then(json),

  getFeed: async (token, limit = 20) =>
    ok(await fetch(`${API_BASE_URL}/feed?limit=${limit}`, {
      headers: authHeader(token),
    })).then(json),

  search: async (q, token, { signal } = {}) =>
    ok(await fetch(`${API_BASE_URL}/search?q=${encodeURIComponent(q)}`, {
      headers: token ? authHeader(token) : {},
      signal,
    })).then(json),

  // --- Admin ---
  getAdminOverview: async (token) =>
    ok(await fetch(`${API_BASE_URL}/admin/overview`, { headers: authHeader(token) })).then(json),
  getAdminUsers: async (token, q = '') =>
    ok(await fetch(`${API_BASE_URL}/admin/users?q=${encodeURIComponent(q)}`, { headers: authHeader(token) })).then(json),
  suspendUser: async (token, id, suspend) =>
    ok(await fetch(`${API_BASE_URL}/admin/users/${encodeURIComponent(id)}/suspend`, {
      method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ suspend }),
    })).then(json),
  getAdminReports: async (token) =>
    ok(await fetch(`${API_BASE_URL}/admin/reports`, { headers: authHeader(token) })).then(json),
  resolveAdminReport: async (token, id, status, removePost = false) =>
    ok(await fetch(`${API_BASE_URL}/admin/reports/${encodeURIComponent(id)}`, {
      method: 'PATCH', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ status, removePost }),
    })).then(json),

  getCurrentUser: async () => {
    const token = getStoredToken();
    if (!token) throw new Error('Not authenticated');
    const data = await ok(await fetch(`${API_BASE_URL}/users/me`, { headers: authHeader(token) })).then(json);
    return normalizeUser(data?.user || {});
  },

  // --- Messages ---
  fetchMessages: async (token, category, filters = {}) => {
    let qs = `?category=${encodeURIComponent(category || 'inbox')}`;
    if (filters.filterGender) qs += `&filterGender=${encodeURIComponent(filters.filterGender)}`;
    if (filters.filterRadius) qs += `&filterRadius=${encodeURIComponent(filters.filterRadius)}`;
    if (filters.sortBy) qs += `&sortBy=${encodeURIComponent(filters.sortBy)}`;
    return ok(await fetch(`${API_BASE_URL}/messages/inbox${qs}`, { headers: { ...jsonHeader, ...authHeader(token) } })).then(json);
  },

  sendMessage: async (...args) => {
    if (typeof args[0] === 'string') {
      const [token, recipientUsername, text] = args;
      return ok(await fetch(`${API_BASE_URL}/messages`, {
        method: 'POST',
        headers: { ...jsonHeader, ...authHeader(token) },
        body: JSON.stringify({ recipientUsername, text }),
      })).then(json);
    }
    return Promise.reject(new Error('sendMessage requires auth token'));
  },

  // --- Events ---
  getEvents: async () => {
    const events = await ok(await fetch(`${API_BASE_URL}/events`)).then(json);
    return Array.isArray(events) ? events.map(normalizeEvent) : [];
  },
  getDiscoveredEvents: async (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return ok(await fetch(`${API_BASE_URL}/events${qs ? '?' + qs : ''}`)).then(json);
  },

  getEvent: async (eventId) => combineEventResponse(await ok(await fetch(`${API_BASE_URL}/events/${encodeURIComponent(eventId)}`)).then(json)),

  ensureEventThread: async (eventId) => combineEventResponse(await ok(await fetch(`${API_BASE_URL}/events/${encodeURIComponent(eventId)}/ensure-thread`, { method: 'POST', headers: { ...jsonHeader }, body: '{}' })).then(json)),

  createEvent: async (token, payload) => combineEventResponse(await ok(await fetch(`${API_BASE_URL}/events`, {
    method: 'POST',
    headers: { ...jsonHeader, ...authHeader(token) },
    body: JSON.stringify(payload),
  })).then(json)),

  updateEvent: async (token, eventId, payload) => combineEventResponse(await ok(await fetch(`${API_BASE_URL}/events/${encodeURIComponent(eventId)}`, {
    method: 'PUT',
    headers: { ...jsonHeader, ...authHeader(token) },
    body: JSON.stringify(payload),
  })).then(json)),

  deleteEvent: async (token, eventId) =>
    ok(await fetch(`${API_BASE_URL}/events/${encodeURIComponent(eventId)}`, { method: 'DELETE', headers: { ...authHeader(token) } })).then(json),

  rsvpToEvent: async (token, eventId) => combineEventResponse(await ok(await fetch(`${API_BASE_URL}/events/${encodeURIComponent(eventId)}/rsvp`, {
    method: 'POST',
    headers: { ...jsonHeader, ...authHeader(token) },
    body: '{}',
  })).then(json)),

  cancelRsvp: async (token, eventId) => combineEventResponse(await ok(await fetch(`${API_BASE_URL}/events/${encodeURIComponent(eventId)}/rsvp`, {
    method: 'DELETE',
    headers: { ...authHeader(token) },
  })).then(json)),

  getMyRsvps: async (token) => {
    const events = await ok(await fetch(`${API_BASE_URL}/my-rsvps`, { headers: { ...jsonHeader, ...authHeader(token) } })).then(json);
    return combineEventResponse(events);
  },

  getUserEvents: async (userId) => {
    const token = getStoredToken();
    let uid = userId != null ? ensureString(userId) : undefined;
    if (!uid && token) {
      try {
        const me = await api.getCurrentUser();
        uid = me?.id ? ensureString(me.id) : undefined;
      } catch {}
    }
    const [all, mine] = await Promise.all([
      api.getEvents(),
      token ? api.getMyRsvps(token) : Promise.resolve([]),
    ]);
    const rsvpIds = new Set((mine || []).map((event) => ensureString(event.eventId || event.id)));
    return (all || []).filter((event) => {
      const eid = ensureString(event.id);
      const ownerId = ensureString(event.createdByUserId);
      return (uid && ownerId && ownerId === uid) || (eid && rsvpIds.has(eid));
    });
  },

  // --- Forums ---
  getForumCategories: async () => ok(await fetch(`${API_BASE_URL}/forums/categories`)).then(json),
  getForumStats: async () => ok(await fetch(`${API_BASE_URL}/forums/stats`)).then(json),
  getSiteStats: async () => ok(await fetch(`${API_BASE_URL}/stats/site`)).then(json),

  getThreadsByCategory: async (categoryId, { search = '', page = 1, pageSize = 20 } = {}) => {
    const qs = new URLSearchParams({ search, page: String(page), pageSize: String(pageSize) }).toString();
    return ok(await fetch(`${API_BASE_URL}/forums/categories/${encodeURIComponent(categoryId)}/threads?${qs}`)).then(json);
  },

  getThreadById: async (threadId) => {
    const data = await ok(await fetch(`${API_BASE_URL}/forums/threads/${encodeURIComponent(threadId)}`)).then(json);
    if (data && data.event) {
      return { ...data, event: normalizeEvent(data.event) };
    }
    return data;
  },

  createThread: async (token, { categoryId, title }) =>
    ok(await fetch(`${API_BASE_URL}/forums/threads`, { method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ categoryId, title }) })).then(json),

  addPostToThread: async (token, { threadId, body }) =>
    ok(await fetch(`${API_BASE_URL}/forums/threads/${encodeURIComponent(threadId)}/posts`, { method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ body }) })).then(json),

  pinThread: async (token, threadId, pinned) =>
    ok(await fetch(`${API_BASE_URL}/forums/threads/${encodeURIComponent(threadId)}/pin`, { method: 'PATCH', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ pinned }) })).then(json),

  lockThread: async (token, threadId, locked) =>
    ok(await fetch(`${API_BASE_URL}/forums/threads/${encodeURIComponent(threadId)}/lock`, { method: 'PATCH', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ locked }) })).then(json),

  deleteThread: async (token, threadId) =>
    ok(await fetch(`${API_BASE_URL}/forums/threads/${encodeURIComponent(threadId)}`, { method: 'DELETE', headers: { ...authHeader(token) } })).then(json),

  reportPost: async (token, postId, reason) =>
    ok(await fetch(`${API_BASE_URL}/forums/posts/${encodeURIComponent(postId)}/report`, { method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ reason }) })).then(json),

  // --- Account management ---
  upgradeToPremium: async (token, userId) =>
    ok(await fetch(`${API_BASE_URL}/users/${encodeURIComponent(userId)}/upgrade-to-premium`, { method: 'PUT', headers: { ...jsonHeader, ...authHeader(token) } })).then(json),

  toggleDevOverride: async (token, userId) =>
    ok(await fetch(`${API_BASE_URL}/users/${encodeURIComponent(userId)}/toggle-dev-override`, { method: 'PUT', headers: { ...jsonHeader, ...authHeader(token) } })).then(json),

  // --- Account / Settings ---
  getMe: async (token) => ok(await fetch(`${API_BASE_URL}/users/me`, { headers: { ...authHeader(token) } })).then(json),
  getPublicProfile: async (username) =>
    ok(await fetch(`${API_BASE_URL}/users/${encodeURIComponent(username)}/public`)).then(json),
  getMemberDirectory: async (q = '', token = null) => {
    const qs = q ? `?q=${encodeURIComponent(q)}` : '';
    return ok(await fetch(`${API_BASE_URL}/users/directory${qs}`, { headers: token ? { ...authHeader(token) } : {} })).then(json);
  },
  updateUser: async (token, userId, data) =>
    ok(await fetch(`${API_BASE_URL}/users/${encodeURIComponent(userId)}`, { method: 'PATCH', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify(data) })).then(json),
  // --- Preferences (canonical shape; server owns defaults + validation) ---
  getPreferences: async (token) =>
    ok(await fetch(`${API_BASE_URL}/users/me/preferences`, { headers: { ...authHeader(token) } })).then(json),
  updatePreferences: async (token, patch) =>
    ok(await fetch(`${API_BASE_URL}/users/me/preferences`, { method: 'PUT', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ preferences: patch }) })).then(json),
  // --- Sessions (active sign-ins + login history) ---
  getSessions: async (token) =>
    ok(await fetch(`${API_BASE_URL}/users/me/sessions`, { headers: { ...authHeader(token) } })).then(json),
  revokeSession: async (token, sid) =>
    ok(await fetch(`${API_BASE_URL}/users/me/sessions/${encodeURIComponent(sid)}`, { method: 'DELETE', headers: { ...authHeader(token) } })).then(json),
  revokeOtherSessions: async (token) =>
    ok(await fetch(`${API_BASE_URL}/users/me/sessions/revoke-others`, { method: 'POST', headers: { ...authHeader(token) } })).then(json),
  exportMyData: async (token) => {
    const resp = await ok(await fetch(`${API_BASE_URL}/users/me/export`, { headers: { ...authHeader(token) } }));
    return resp.blob();
  },
  deleteUser: async (token, userId) =>
    ok(await fetch(`${API_BASE_URL}/users/${encodeURIComponent(userId)}`, { method: 'DELETE', headers: { ...authHeader(token) } })).then(json),

  // --- Legacy shims (no mocks) ---
  initMockData: () => Promise.resolve(),
  changePassword: async (token, userId, currentPassword, newPassword) =>
    ok(await fetch(`${API_BASE_URL}/users/${encodeURIComponent(userId)}/password`, { method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ currentPassword, newPassword }) })).then(json),
  markMessageAsReadUnread: async (token, messageId, read) =>
    ok(await fetch(`${API_BASE_URL}/messages/${encodeURIComponent(messageId)}/read`, { method: 'PATCH', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ read }) })).then(json),
  addEventComment: async (token, eventId, text) =>
    ok(await fetch(`${API_BASE_URL}/events/${encodeURIComponent(eventId)}/comments`, { method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ text }) })).then(json),
  editEventComment: async (token, eventId, commentId, text) =>
    ok(await fetch(`${API_BASE_URL}/events/${encodeURIComponent(eventId)}/comments/${encodeURIComponent(commentId)}`, { method: 'PUT', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ text }) })).then(json),
  deleteEventComment: async (token, eventId, commentId) =>
    ok(await fetch(`${API_BASE_URL}/events/${encodeURIComponent(eventId)}/comments/${encodeURIComponent(commentId)}`, { method: 'DELETE', headers: { ...authHeader(token) } })).then(json),
  updateProfile: async (data) => {
    const cur = getStoredUser() || {};
    const next = { ...cur, ...data };
    if (typeof localStorage !== 'undefined') localStorage.setItem('currentUser', JSON.stringify(next));
    return next;
  },

  // --- NHTSA Vehicle Data (free, no API key — proxied through backend) ---
  // POST body keeps the VIN out of upstream/access logs (T16-02).
  decodeVin: async (vin) =>
    ok(await fetch(`${API_BASE_URL}/vehicle/decode-vin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vin }),
    })).then(json),
  getRecalls: async (make, model, year) =>
    ok(await fetch(`${API_BASE_URL}/vehicle/recalls?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&year=${encodeURIComponent(year)}`)).then(json),
  getSafetyRatings: async (make, model, year) =>
    ok(await fetch(`${API_BASE_URL}/vehicle/safety-ratings?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&year=${encodeURIComponent(year)}`)).then(json),
  getComplaints: async (make, model, year) =>
    ok(await fetch(`${API_BASE_URL}/vehicle/complaints?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&year=${encodeURIComponent(year)}`)).then(json),
  getFuelEconomy: async (make, model, year) =>
    ok(await fetch(`${API_BASE_URL}/vehicle/fuel-economy?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&year=${encodeURIComponent(year)}`)).then(json),
  getFuelEconomyById: async (id) =>
    ok(await fetch(`${API_BASE_URL}/vehicle/fuel-economy?id=${encodeURIComponent(id)}`)).then(json),

  // --- Business Directory ---
  createBusiness: async (token, data) =>
    ok(await fetch(`${API_BASE_URL}/businesses`, { method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify(data) })).then(json),
  getBusinesses: async (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return ok(await fetch(`${API_BASE_URL}/businesses${qs ? '?' + qs : ''}`)).then(json);
  },
  getBusiness: async (id) =>
    ok(await fetch(`${API_BASE_URL}/businesses/${encodeURIComponent(id)}`)).then(json),
  updateBusiness: async (token, id, data) =>
    ok(await fetch(`${API_BASE_URL}/businesses/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify(data) })).then(json),
  deleteBusiness: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/businesses/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { ...authHeader(token) } })).then(json),
  addReview: async (token, businessId, rating, text) =>
    ok(await fetch(`${API_BASE_URL}/businesses/${encodeURIComponent(businessId)}/reviews`, { method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify({ rating, text }) })).then(json),
  getReviews: async (businessId, params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return ok(await fetch(`${API_BASE_URL}/businesses/${encodeURIComponent(businessId)}/reviews${qs ? '?' + qs : ''}`)).then(json);
  },

  // --- Marketplace / Classifieds ---
  createListing: async (token, data) =>
    ok(await fetch(`${API_BASE_URL}/marketplace`, { method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify(data) })).then(json),
  getListings: async (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return ok(await fetch(`${API_BASE_URL}/marketplace${qs ? '?' + qs : ''}`)).then(json);
  },
  getListing: async (id) =>
    ok(await fetch(`${API_BASE_URL}/marketplace/${encodeURIComponent(id)}`)).then(json),
  updateListing: async (token, id, data) =>
    ok(await fetch(`${API_BASE_URL}/marketplace/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify(data) })).then(json),
  deleteListing: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/marketplace/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { ...authHeader(token) } })).then(json),
  markListingSold: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/marketplace/${encodeURIComponent(id)}/sold`, { method: 'PATCH', headers: { ...authHeader(token) } })).then(json),
  saveListing: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/marketplace/${encodeURIComponent(id)}/save`, { method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: '{}' })).then(json),
  unsaveListing: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/marketplace/${encodeURIComponent(id)}/save`, { method: 'DELETE', headers: { ...authHeader(token) } })).then(json),
  getNotifications: async (token) =>
    ok(await fetch(`${API_BASE_URL}/notifications`, { headers: { ...authHeader(token) } })).then(json),
  markNotificationRead: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH', headers: { ...jsonHeader, ...authHeader(token) }, body: '{}' })).then(json),
  markAllNotificationsRead: async (token) =>
    ok(await fetch(`${API_BASE_URL}/notifications/read-all`, { method: 'PATCH', headers: { ...jsonHeader, ...authHeader(token) }, body: '{}' })).then(json),

  getSavedListings: async (token) =>
    ok(await fetch(`${API_BASE_URL}/users/me/saved-listings`, { headers: { ...authHeader(token) } })).then(json),

  getClubs: async (q = '') =>
    ok(await fetch(`${API_BASE_URL}/clubs${q ? `?q=${encodeURIComponent(q)}` : ''}`)).then(json),
  getClub: async (id) =>
    ok(await fetch(`${API_BASE_URL}/clubs/${encodeURIComponent(id)}`)).then(json),
  createClub: async (token, payload) =>
    ok(await fetch(`${API_BASE_URL}/clubs`, { method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify(payload) })).then(json),
  updateClub: async (token, id, payload) =>
    ok(await fetch(`${API_BASE_URL}/clubs/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { ...jsonHeader, ...authHeader(token) }, body: JSON.stringify(payload) })).then(json),
  deleteClub: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/clubs/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { ...authHeader(token) } })).then(json),
  joinClub: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/clubs/${encodeURIComponent(id)}/join`, { method: 'POST', headers: { ...jsonHeader, ...authHeader(token) }, body: '{}' })).then(json),
  leaveClub: async (token, id) =>
    ok(await fetch(`${API_BASE_URL}/clubs/${encodeURIComponent(id)}/leave`, { method: 'DELETE', headers: { ...authHeader(token) } })).then(json),
};

export default api;
