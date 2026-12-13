// Car clubs: create/list/detail/join/leave/delete + owner-notification.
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
const patch = (path, body, token) => req('PATCH', path, body, token);
const del = (path, token) => req('DELETE', path, undefined, token);

let seq = 0;
const register = async () => {
  const username = `club_${Date.now()}_${seq++}`;
  const res = await post('/register', {
    username, password: 'validpassword1', name: 'T', displayTag: `c${String(seq).padStart(3, '0')}${Date.now() % 1000}`,
    gender: 'other', city: 'Rockford', state: 'IL',
  });
  assert.strictEqual(res.status, 201);
  const { userId } = await res.json();
  const li = await post('/login', { username, password: 'validpassword1' });
  const { token } = await li.json();
  return { username, userId, token };
};

const makeClub = async (token, name = `Club ${Date.now()}_${seq++}`) => {
  const res = await post('/clubs', { name, tag: 'TST', description: 'Test club', city: 'Rockford', state: 'IL' }, token);
  assert.strictEqual(res.status, 201);
  return (await res.json()).data;
};

test('create requires auth; creator becomes owner + first member', async () => {
  assert.strictEqual((await post('/clubs', { name: 'Unauth Club' })).status, 401);
  const owner = await register();
  const club = await makeClub(owner.token, 'Rockford Classics');
  assert.strictEqual(club.ownerUsername, owner.username);
  assert.strictEqual(club.memberCount, 1);
  assert.strictEqual(club.members[0].username, owner.username);
});

test('club names must be unique (case-insensitive) and >= 3 chars', async () => {
  const owner = await register();
  assert.strictEqual((await post('/clubs', { name: 'ab' }, owner.token)).status, 400);
  await makeClub(owner.token, 'Unique Name Club');
  assert.strictEqual((await post('/clubs', { name: 'unique name CLUB' }, owner.token)).status, 409);
});

test('list + detail return clubs with member counts', async () => {
  const owner = await register();
  const club = await makeClub(owner.token);
  const list = (await (await get('/clubs')).json()).data;
  const row = list.find(c => c.id === club.id);
  assert.ok(row, 'club should appear in list');
  assert.strictEqual(row.memberCount, 1);
  const detail = (await (await get(`/clubs/${club.id}`)).json()).data;
  assert.strictEqual(detail.members[0].username, owner.username);
  assert.strictEqual((await get('/clubs/does-not-exist')).status, 404);
});

test('join/leave lifecycle + owner notification', async () => {
  const owner = await register();
  const guest = await register();
  const club = await makeClub(owner.token);

  const join = await post(`/clubs/${club.id}/join`, {}, guest.token);
  assert.strictEqual(join.status, 201);
  assert.strictEqual((await join.json()).data.memberCount, 2);
  assert.strictEqual((await post(`/clubs/${club.id}/join`, {}, guest.token)).status, 409, 'rejoin rejected');

  const notifs = (await (await get('/notifications', owner.token)).json()).data || [];
  assert.ok(notifs.some(n => (n.text || '').includes(guest.username) && (n.text || '').includes('joined')),
    'owner should be notified of the join');

  const leave = await del(`/clubs/${club.id}/leave`, guest.token);
  assert.strictEqual(leave.status, 200);
  assert.strictEqual((await leave.json()).data.memberCount, 1);
  assert.strictEqual((await del(`/clubs/${club.id}/leave`, guest.token)).status, 409, 'non-member leave rejected');
});

test('owner cannot leave; only owner/admin can edit or delete', async () => {
  const owner = await register();
  const other = await register();
  const club = await makeClub(owner.token);

  assert.strictEqual((await del(`/clubs/${club.id}/leave`, owner.token)).status, 400, 'owner leave rejected');
  assert.strictEqual((await patch(`/clubs/${club.id}`, { name: 'Hijacked' }, other.token)).status, 403);
  assert.strictEqual((await del(`/clubs/${club.id}`, other.token)).status, 403);

  const upd = await patch(`/clubs/${club.id}`, { description: 'Updated desc' }, owner.token);
  assert.strictEqual(upd.status, 200);
  assert.strictEqual((await upd.json()).data.description, 'Updated desc');

  assert.strictEqual((await del(`/clubs/${club.id}`, owner.token)).status, 200);
  assert.strictEqual((await get(`/clubs/${club.id}`)).status, 404);
});
