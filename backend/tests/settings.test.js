// Settings platform verification matrix: every preference tested end-to-end —
// stored → read back canonically → enforced on the surface it controls.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('http');

process.env.NODE_ENV = 'development';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.LOG_LEVEL = 'error';
process.env.DISABLE_RATE_LIMIT = '1';
delete process.env.MONGODB_URI;

const { app } = require('../server');

let server;
let base;

before(async () => {
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server && server.close());

const req = (method, path, body, token) =>
  fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const post = (path, body, token) => req('POST', path, body, token);
const get = (path, token) => req('GET', path, undefined, token);
const put = (path, body, token) => req('PUT', path, body, token);
const patch = (path, body, token) => req('PATCH', path, body, token);
const del = (path, token) => req('DELETE', path, undefined, token);

let seq = 0;
const register = async () => {
  const username = `set_${Date.now()}_${seq++}`;
  const res = await post('/register', {
    username, password: 'validpassword1', name: 'T', displayTag: `s${String(seq).padStart(3, '0')}${Date.now() % 1000}`,
    gender: 'other', city: 'Rockford', state: 'IL',
  });
  assert.strictEqual(res.status, 201);
  const { userId } = await res.json();
  const li = await post('/login', { username, password: 'validpassword1' });
  const { token } = await li.json();
  return { username, userId, token };
};

const login = (username) => post('/login', { username, password: 'validpassword1' });

// ── Canonical preference read/write ──────────────────────────────────────

test('preferences GET returns the full canonical shape', async () => {
  const a = await register();
  const res = await get('/users/me/preferences', a.token);
  assert.strictEqual(res.status, 200);
  const p = (await res.json()).preferences;
  for (const c of ['messages', 'forumReplies', 'follows', 'eventRsvps', 'eventReminders', 'system']) {
    assert.strictEqual(typeof p.notifications.inapp[c], 'boolean', `inapp.${c}`);
    assert.strictEqual(typeof p.notifications.email[c], 'boolean', `email.${c}`);
  }
  assert.strictEqual(typeof p.privacy.showProfile, 'boolean');
  assert.strictEqual(typeof p.privacy.showGarage, 'boolean');
  assert.ok(['everyone', 'followed', 'none'].includes(p.privacy.allowMessages));
  assert.ok(['light', 'dark', 'system'].includes(p.display.theme));
  assert.strictEqual(typeof p.security.loginAlerts, 'boolean');
});

test('preferences PUT merges partials and drops invalid values', async () => {
  const a = await register();
  const res = await put('/users/me/preferences', {
    preferences: {
      notifications: { inapp: { follows: false }, email: { messages: 'yes' } },
      privacy: { allowMessages: 'bogus-value', showGarage: false },
      junk: { evil: true },
    },
  }, a.token);
  assert.strictEqual(res.status, 200);
  const p = (await res.json()).preferences;
  assert.strictEqual(p.notifications.inapp.follows, false, 'valid bool persisted');
  assert.strictEqual(p.notifications.email.messages, true, 'non-bool dropped, default kept');
  assert.strictEqual(p.privacy.allowMessages, 'everyone', 'invalid enum dropped');
  assert.strictEqual(p.privacy.showGarage, false, 'valid privacy bool persisted');
  assert.ok(!('junk' in p), 'unknown group dropped');

  const back = await (await get('/users/me/preferences', a.token)).json();
  assert.deepStrictEqual(back.preferences, p, 'round-trip is stable');
});

test('legacy PATCH /users/:id preferences path is also sanitized', async () => {
  const a = await register();
  const res = await patch(`/users/${a.userId}`, {
    preferences: { notifications: { inapp: { messages: false } }, display: { theme: 'mauve' }, hacker: true },
  }, a.token);
  assert.strictEqual(res.status, 200);
  const p = (await res.json()).user.preferences;
  assert.strictEqual(p.notifications.inapp.messages, false);
  assert.strictEqual(p.display.theme, 'system', 'invalid enum dropped');
  assert.ok(!('hacker' in p));
});

// ── Sessions ──────────────────────────────────────────────────────────────

test('login records a session visible in the sessions list', async () => {
  const a = await register();
  const res = await get('/users/me/sessions', a.token);
  assert.strictEqual(res.status, 200);
  const sessions = (await res.json()).data;
  assert.ok(sessions.length >= 1);
  const cur = sessions.find(s => s.current);
  assert.ok(cur, 'current session flagged');
  assert.ok(cur.label, 'device label present');
  assert.strictEqual(cur.revokedAt, null);
});

test('revoking another session kills its token immediately', async () => {
  const a = await register();
  const t2 = (await (await login(a.username)).json()).token;
  assert.strictEqual((await post('/users/me/sessions/revoke-others', {}, t2)).status, 200);
  assert.strictEqual((await get('/users/me', a.token)).status, 401, 'revoked session token rejected');
  assert.strictEqual((await get('/users/me', t2)).status, 200, 'current session survives');
});

test('DELETE /users/me/sessions/:sid revokes that one session', async () => {
  const a = await register();
  const t2 = (await (await login(a.username)).json()).token;
  const list = (await (await get('/users/me/sessions', t2)).json()).data;
  const victim = list.find(s => !s.current);
  assert.ok(victim);
  assert.strictEqual((await del(`/users/me/sessions/${victim.id}`, t2)).status, 200);
  assert.strictEqual((await get('/users/me', a.token)).status, 401);
});

test('revoked sessions stay listed as history', async () => {
  const a = await register();
  const t2 = (await (await login(a.username)).json()).token;
  await post('/users/me/sessions/revoke-others', {}, t2);
  const list = (await (await get('/users/me/sessions', t2)).json()).data;
  assert.ok(list.some(s => s.revokedAt && s.revokedReason === 'revoke-others'), 'history row retained');
});

// ── Privacy enforcement ───────────────────────────────────────────────────

test('allowMessages=none blocks delivery; everyone allows it', async () => {
  const a = await register();
  const b = await register();
  assert.strictEqual((await post('/messages', { recipientUsername: b.username, text: 'hi' }, a.token)).status, 201);
  await put('/users/me/preferences', { privacy: { allowMessages: 'none' } }, b.token);
  assert.strictEqual((await post('/messages', { recipientUsername: b.username, text: 'hi' }, a.token)).status, 403);
});

test('allowMessages=followed only admits members the recipient follows', async () => {
  const a = await register();
  const b = await register();
  await put('/users/me/preferences', { privacy: { allowMessages: 'followed' } }, b.token);
  assert.strictEqual((await post('/messages', { recipientUsername: b.username, text: 'hi' }, a.token)).status, 403, 'non-followed sender rejected');
  assert.strictEqual((await post(`/users/${a.userId}/follow`, {}, b.token)).status, 200, 'recipient follows sender');
  assert.strictEqual((await post('/messages', { recipientUsername: b.username, text: 'hi' }, a.token)).status, 201, 'followed sender admitted');
});

test('showGarage=false hides cars on the public profile, not from the owner', async () => {
  const a = await register();
  await patch(`/users/${a.userId}`, { cars: [{ id: 1, name: 'Project', make: 'Ford', model: 'Mustang', year: 1968 }] }, a.token);
  await put('/users/me/preferences', { privacy: { showGarage: false } }, a.token);
  const anon = await (await get(`/users/${a.username}/public`)).json();
  assert.deepStrictEqual(anon.user.cars, [], 'cars hidden from public');
  const owner = await (await get(`/users/${a.username}/public`, a.token)).json();
  assert.strictEqual(owner.user.cars.length, 1, 'owner still sees own garage');
});

// ── Notification matrix enforcement ───────────────────────────────────────

test('inapp.follows=false suppresses the follow notification entirely', async () => {
  const a = await register();
  const b = await register();
  await put('/users/me/preferences', { notifications: { inapp: { follows: false } } }, b.token);
  assert.strictEqual((await post(`/users/${b.userId}/follow`, {}, a.token)).status, 200);
  const notifs = await (await get('/notifications', b.token)).json();
  assert.ok(!(notifs.data || []).some(n => n.type === 'follow' && (n.text || '').includes(a.username)),
    'no follow notification should have been created');
});

test('inapp.follows=true (default) still delivers the follow notification', async () => {
  const a = await register();
  const b = await register();
  assert.strictEqual((await post(`/users/${b.userId}/follow`, {}, a.token)).status, 200);
  const notifs = await (await get('/notifications', b.token)).json();
  assert.ok((notifs.data || []).some(n => n.type === 'follow' && (n.text || '').includes(a.username)));
});

// ── Scheduled event reminders ─────────────────────────────────────────────

const adminLogin = async () => (await post('/login', { username: 'demo', password: 'password123' })).json();

test('event reminders: RSVP users get one event_reminder inside the 48h window, runs are idempotent', async () => {
  const owner = await register();
  const guest = await register();
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);
  const ev = await post('/events', { name: 'Reminder Test Meet', description: 'd', date: tomorrow, location: 'Rockford' }, owner.token);
  assert.strictEqual(ev.status, 201);
  const evData = (await ev.json()).data;
  assert.strictEqual((await post(`/events/${evData.id}/rsvp`, {}, guest.token)).status, 201);

  assert.strictEqual((await post('/internal/event-reminders', {})).status, 401, 'unauthenticated run rejected');
  const { token: adminToken } = await adminLogin();
  const run = await post('/internal/event-reminders', {}, adminToken);
  assert.strictEqual(run.status, 200);
  const out = await run.json();
  assert.ok(out.sent >= 1, `expected >=1 reminder dispatched, got ${out.sent}`);

  const notifs = (await (await get('/notifications', guest.token)).json()).data || [];
  const reminder = notifs.find(n => n.type === 'event_reminder');
  assert.ok(reminder, 'guest should have an event_reminder notification');
  assert.ok(reminder.text.includes('Reminder Test Meet'));
  assert.ok((reminder.link || '').includes('event='));

  const run2 = await post('/internal/event-reminders', {}, adminToken);
  assert.strictEqual((await run2.json()).sent, 0, 'second run must not re-remind');
});

test('event reminders: events outside the window are untouched', async () => {
  const owner = await register();
  const guest = await register();
  const farOut = new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const ev = await post('/events', { name: 'Far Away Meet', description: 'd', date: farOut, location: 'Rockford' }, owner.token);
  const evData = (await ev.json()).data;
  await post(`/events/${evData.id}/rsvp`, {}, guest.token);
  const { token: adminToken } = await adminLogin();
  const out = await (await post('/internal/event-reminders', {}, adminToken)).json();
  assert.strictEqual(out.sent, 0, 'no reminders for events beyond 48h');
});

test('event reminders: inapp.eventReminders=false suppresses the notification', async () => {
  const owner = await register();
  const guest = await register();
  await put('/users/me/preferences', { notifications: { inapp: { eventReminders: false } } }, guest.token);
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);
  const ev = await post('/events', { name: 'Muted Meet', description: 'd', date: tomorrow, location: 'Rockford' }, owner.token);
  const evData = (await ev.json()).data;
  await post(`/events/${evData.id}/rsvp`, {}, guest.token);
  const { token: adminToken } = await adminLogin();
  await post('/internal/event-reminders', {}, adminToken);
  const notifs = (await (await get('/notifications', guest.token)).json()).data || [];
  assert.ok(!notifs.some(n => n.type === 'event_reminder' && (n.text || '').includes('Muted Meet')),
    'inapp.eventReminders=false must suppress the in-app record');
});
