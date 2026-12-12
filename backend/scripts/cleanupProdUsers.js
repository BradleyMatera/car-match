// Cleanup seeded/demo/test accounts in a MongoDB (production) database.
//
// The demo users below were seeded with password `password123` and some had
// admin/developerOverride privileges. The server no longer seeds them, but
// existing rows persist in Atlas — this script strips their privileges and
// invalidates their passwords, or with --delete removes the rows entirely.
//
// Usage:
//   MONGODB_URI='mongodb+srv://...' node scripts/cleanupProdUsers.js           # strip mode (dry-report + apply)
//   MONGODB_URI='mongodb+srv://...' node scripts/cleanupProdUsers.js --delete  # delete rows
//   MONGODB_URI='mongodb+srv://...' node scripts/cleanupProdUsers.js --dry     # report only
//
// Requires backend deps installed (`npm i` in backend/).

const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const TARGETS = [
  'demo', 'jane', 'mike', 'tony', 'sarah',
  'derek', 'maria', 'kevin', 'ashley', 'jordan',
  'attacker1', 'designtest1', 'designtest2', // accounts created during security/design testing
];

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI required');
    process.exit(1);
  }
  const mode = process.argv.includes('--delete') ? 'delete'
    : process.argv.includes('--dry') ? 'dry' : 'strip';

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  const col = mongoose.connection.collection('users');

  const found = await col.find({ username: { $in: TARGETS } }).toArray();
  console.log(`mode=${mode} found=${found.length}/${TARGETS.length}`);
  for (const u of found) {
    console.log(` - ${u.username} role=${u.role} devOverride=${!!u.developerOverride} premium=${!!u.premiumStatus}`);
  }
  const missing = TARGETS.filter(t => !found.some(u => u.username === t));
  if (missing.length) console.log(`not present: ${missing.join(', ')}`);

  if (mode === 'dry' || !found.length) {
    await mongoose.disconnect();
    return;
  }

  if (mode === 'delete') {
    const r = await col.deleteMany({ username: { $in: TARGETS } });
    console.log(`deleted=${r.deletedCount}`);
  } else {
    const deadPassword = await bcrypt.hash(`disabled-${Date.now()}-${Math.random()}`, 10);
    const r = await col.updateMany(
      { username: { $in: TARGETS } },
      { $set: { role: 'user', developerOverride: false, premiumStatus: false, password: deadPassword } }
    );
    console.log(`stripped=${r.modifiedCount} (role=user, devOverride=false, premium=false, password invalidated)`);
  }

  // Report (never auto-strip) any other privileged account — those may be
  // intentionally provisioned admins.
  const extra = await col.find(
    { username: { $nin: TARGETS.concat(['CarMatch_Discovered']) },
      $or: [{ role: 'admin' }, { developerOverride: true }] },
    { projection: { username: 1, role: 1, developerOverride: 1 } }
  ).toArray();
  if (extra.length) {
    console.log('WARNING: other privileged accounts present (not modified):');
    extra.forEach(u => console.log(` ! ${u.username} role=${u.role} devOverride=${!!u.developerOverride}`));
  }

  await mongoose.disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
