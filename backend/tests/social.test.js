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
const del = (path, token) => req('DELETE', path, undefined, token);

let seq = 0;
const register = async () => {
  const username = `soc_${Date.now()}_${seq++}`;
  const res = await post('/register', {
    username, password: 'validpassword1', name: 'T', displayTag: `t${String(seq).padStart(3, '0')}`,
    gender: 'other', city: 'Rockford', state: 'IL',
  });
  assert.strictEqual(res.status, 201);
  const { userId } = await res.json();
  const li = await post('/login', { username, password: 'validpassword1' });
  const { token } = await li.json();
  return { username, userId, token };
};

test('follow requires auth', async () => {
  const res = await post('/users/whatever/follow', {});
  assert.strictEqual(res.status, 401);
});

test('follow → counts → unfollow round trip', async () => {
  const a = await register();
  const b = await register();

  const f = await post(`/users/${b.userId}/follow`, {}, a.token);
  assert.strictEqual(f.status, 200);
  assert.strictEqual((await f.json()).following, true);

  const social = await get(`/users/${b.userId}/social`, a.token);
  const counts = await social.json();
  assert.strictEqual(counts.followers, 1);
  assert.strictEqual(counts.viewerFollowing, true);

  const anon = await get(`/users/${b.userId}/social`);
  assert.strictEqual((await anon.json()).viewerFollowing, false);

  const u = await del(`/users/${b.userId}/follow`, a.token);
  assert.strictEqual((await u.json()).following, false);
  const after_ = await (await get(`/users/${b.userId}/social`, a.token)).json();
  assert.strictEqual(after_.followers, 0);
  assert.strictEqual(after_.viewerFollowing, false);
});

test('cannot follow yourself', async () => {
  const a = await register();
  const res = await post(`/users/${a.userId}/follow`, {}, a.token);
  assert.strictEqual(res.status, 400);
});

test('follow nonexistent user 404s', async () => {
  const a = await register();
  const res = await post('/users/no_such_user_zzz/follow', {}, a.token);
  assert.strictEqual(res.status, 404);
});

test('follower emits a notification to the target', async () => {
  const a = await register();
  const demo = await post('/login', { username: 'demo', password: 'password123' });
  const { token: demoTok } = await demo.json();

  await post(`/users/demo/follow`, {}, a.token);
  const notifs = await (await get('/notifications', demoTok)).json();
  const hit = (notifs.data || []).find(n => n.type === 'follow' && (n.text || '').includes(a.username));
  assert.ok(hit, 'expected a follow notification for the target user');
});

test('feed requires auth and is empty with no follows', async () => {
  assert.strictEqual((await get('/feed')).status, 401);
  const a = await register();
  const res = await get('/feed', a.token);
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual((await res.json()).data, []);
});

test('forgot-password returns a uniform response (no enumeration)', async () => {
  const unknown = await post('/auth/forgot-password', { identifier: 'no_such_user_xyz' });
  const known = await post('/auth/forgot-password', { identifier: 'demo' });
  assert.strictEqual(unknown.status, 200);
  assert.strictEqual(known.status, 200);
  assert.strictEqual((await unknown.json()).message, (await known.json()).message);
});

test('reset-password validates input', async () => {
  const bad = await post('/auth/reset-password', { token: '', newPassword: 'x' });
  assert.strictEqual(bad.status, 400);
  const weak = await post('/auth/reset-password', { token: 'a'.repeat(64), newPassword: 'short' });
  assert.strictEqual(weak.status, 400);
});

test('data export returns the account payload', async () => {
  const a = await register();
  assert.strictEqual((await get('/users/me/export')).status, 401);
  const res = await get('/users/me/export', a.token);
  assert.strictEqual(res.status, 200);
  assert.ok((res.headers.get('content-disposition') || '').includes('attachment'));
  const body = await res.json();
  assert.strictEqual(body.user.username, a.username);
  assert.ok(!body.user.password, 'export must not leak the password hash');
  assert.ok(Array.isArray(body.threads) && Array.isArray(body.messages));
});

test('admin overview denies regular members', async () => {
  const a = await register();
  assert.strictEqual((await get('/admin/overview', a.token)).status, 403);
});

test('admin overview fails honestly without the database', async () => {
  const demo = await post('/login', { username: 'demo', password: 'password123' });
  const { token } = await demo.json();
  assert.strictEqual((await get('/admin/overview', token)).status, 503);
});
