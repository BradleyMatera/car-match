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
  const username = `safe_${Date.now()}_${seq++}`;
  const res = await post('/register', {
    username, password: 'validpassword1', name: 'T', displayTag: `s${String(seq).padStart(3, '0')}`,
    gender: 'other', city: 'Rockford', state: 'IL',
  });
  assert.strictEqual(res.status, 201);
  const { userId } = await res.json();
  const li = await post('/login', { username, password: 'validpassword1' });
  const { token } = await li.json();
  return { username, userId, token };
};

test('block stops messages in both directions, unblock restores', async () => {
  const a = await register();
  const b = await register();

  const ok = await post('/messages', { recipientUsername: b.username, text: 'hi' }, a.token);
  assert.strictEqual(ok.status, 201);

  const blk = await post(`/users/${b.userId}/block`, {}, a.token);
  assert.strictEqual(blk.status, 201);

  const blocked1 = await post('/messages', { recipientUsername: b.username, text: 'again' }, a.token);
  assert.strictEqual(blocked1.status, 403);
  const blocked2 = await post('/messages', { recipientUsername: a.username, text: 'back at you' }, b.token);
  assert.strictEqual(blocked2.status, 403);

  const list = await get('/users/me/blocks', a.token);
  const blocks = (await list.json()).data;
  assert.strictEqual(blocks.length, 1);
  assert.strictEqual(blocks[0].username, b.username);

  const unb = await del(`/users/${b.userId}/block`, a.token);
  assert.strictEqual(unb.status, 200);
  const okAgain = await post('/messages', { recipientUsername: b.username, text: 'unblocked' }, a.token);
  assert.strictEqual(okAgain.status, 201);
});

test('block cuts the follow channel', async () => {
  const a = await register();
  const b = await register();

  await post(`/users/${b.userId}/block`, {}, a.token);
  const f1 = await post(`/users/${a.userId}/follow`, {}, b.token);
  assert.strictEqual(f1.status, 403);
  const f2 = await post(`/users/${b.userId}/follow`, {}, a.token);
  assert.strictEqual(f2.status, 403);
});

test('block requires auth and rejects self-block', async () => {
  const anon = await post('/users/x/block', {});
  assert.strictEqual(anon.status, 401);
  const a = await register();
  const self = await post(`/users/${a.userId}/block`, {}, a.token);
  assert.strictEqual(self.status, 400);
});

test('typed reports need Mongo — honest 503 in memory mode', async () => {
  const a = await register();
  const res = await post('/reports', {
    targetType: 'message', targetId: '65f000000000000000000000', reason: 'spam',
  }, a.token);
  assert.strictEqual(res.status, 503);
  const mine = await get('/reports/mine', a.token);
  assert.strictEqual(mine.status, 503);
});
