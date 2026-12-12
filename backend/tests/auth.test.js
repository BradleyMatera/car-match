const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('http');

process.env.NODE_ENV = 'development';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.LOG_LEVEL = 'error';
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

const post = (path, body, token) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

const put = (path, body, token) =>
  fetch(`${base}${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });

const register = (overrides = {}) =>
  post('/register', {
    username: `user_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    password: 'validpassword1',
    name: 'Test User',
    displayTag: 'tester1',
    gender: 'other',
    city: 'Rockford',
    state: 'IL',
    ...overrides,
  });

const login = async (username, password) => post('/login', { username, password });

test('health endpoint responds', async () => {
  const res = await fetch(`${base}/health`);
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.status, 'ok');
});

test('register rejects weak password', async () => {
  const res = await register({ password: 'short' });
  assert.strictEqual(res.status, 400);
});

test('register rejects invalid displayTag', async () => {
  const res = await register({ displayTag: 'bad tag!' });
  assert.strictEqual(res.status, 400);
});

test('register rejects invalid state', async () => {
  const res = await register({ state: 'Illinois' });
  assert.strictEqual(res.status, 400);
});

test('register succeeds with valid data', async () => {
  const res = await register();
  assert.strictEqual(res.status, 201);
  const body = await res.json();
  assert.ok(body.userId);
});

test('login returns uniform error for unknown user and wrong password', async () => {
  const unknown = await login('no_such_user_xyz', 'whatever1');
  assert.strictEqual(unknown.status, 401);
  const unknownBody = await unknown.json();

  const reg = await register({ username: 'known_user_test' });
  assert.strictEqual(reg.status, 201);
  const wrong = await login('known_user_test', 'wrongpassword1');
  assert.strictEqual(wrong.status, 401);
  const wrongBody = await wrong.json();

  assert.strictEqual(unknownBody.message, wrongBody.message);
});

test('seeded demo admin can log in in dev mode', async () => {
  const res = await login('demo', 'password123');
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.ok(body.token);
});

test('regular user cannot self-grant developerOverride', async () => {
  const reg = await register({ username: 'selfescalator' });
  const { userId } = await reg.json();
  const li = await login('selfescalator', 'validpassword1');
  const { token } = await li.json();

  const res = await put(`/users/${userId}/toggle-dev-override`, {}, token);
  assert.strictEqual(res.status, 403);
});

test('admin can toggle developerOverride for another user', async () => {
  const reg = await register({ username: 'toggle_target' });
  const { userId } = await reg.json();
  const adminLogin = await login('demo', 'password123');
  const { token } = await adminLogin.json();

  const res = await put(`/users/${userId}/toggle-dev-override`, {}, token);
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.user.developerOverride, true);
});

test('admin cannot toggle their own developerOverride', async () => {
  const adminLogin = await login('demo', 'password123');
  const { token, userId } = await adminLogin.json();
  const res = await put(`/users/${userId}/toggle-dev-override`, {}, token);
  assert.strictEqual(res.status, 400);
});

test('user cannot upgrade another user to premium', async () => {
  const r1 = await register({ username: 'pleb_one' });
  const { userId: id1 } = await r1.json();
  const r2 = await register({ username: 'pleb_two' });
  const { userId: id2 } = await r2.json();
  const li = await login('pleb_one', 'validpassword1');
  const { token } = await li.json();
  const res = await put(`/users/${id2}/upgrade-to-premium`, {}, token);
  assert.strictEqual(res.status, 403);
});

test('user can upgrade self to premium', async () => {
  const r = await register({ username: 'self_upgrader' });
  const { userId } = await r.json();
  const li = await login('self_upgrader', 'validpassword1');
  const { token } = await li.json();
  const res = await put(`/users/${userId}/upgrade-to-premium`, {}, token);
  assert.strictEqual(res.status, 200);
});

test('regular user cannot assign roles', async () => {
  const r = await register({ username: 'role_attacker' });
  const { userId } = await r.json();
  const li = await login('role_attacker', 'validpassword1');
  const { token } = await li.json();
  const res = await put(`/admin/users/${userId}/role`, { role: 'admin' }, token);
  assert.strictEqual(res.status, 403);
});

test('events list is publicly readable', async () => {
  const res = await fetch(`${base}/events`);
  assert.strictEqual(res.status, 200);
  assert.ok(Array.isArray(await res.json()));
});

test('unauthenticated requests to protected routes are rejected', async () => {
  const res = await fetch(`${base}/users/me`);
  assert.strictEqual(res.status, 401);
});

test('unknown routes return JSON 404', async () => {
  const res = await fetch(`${base}/definitely-not-a-route`);
  assert.strictEqual(res.status, 404);
  const body = await res.json();
  assert.strictEqual(body.message, 'Not found');
});
