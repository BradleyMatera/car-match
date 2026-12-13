// Backfill structured source fields on events ingested before the
// sourceUrl/venue/dateText/ticketUrl fields existed. Parses the legacy
// emoji-tagged description lines (📅 date, 🔗 link, 📍 location) into real
// fields and strips them from the description text. Also rewrites the OP
// body of auto-generated discussion threads to the clean "When:/Where:/Source:"
// format. Run: MONGODB_URI=... node scripts/backfillEventSources.js
const mongoose = require('mongoose');

const uri = process.env.MONGODB_URI;
if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }

const EMOJI_LINE = /^(📅|📍|🔗)\s*/;

const parseLegacyDescription = (raw) => {
  const out = { dateText: undefined, sourceUrl: undefined, locationText: undefined, description: [] };
  for (const line of String(raw || '').split('\n')) {
    const t = line.trim();
    if (!t) { out.description.push(''); continue; }
    if (t.startsWith('📅')) out.dateText = t.replace(EMOJI_LINE, '').trim();
    else if (t.startsWith('🔗')) {
      const m = t.replace(EMOJI_LINE, '').replace(/^More info:\s*/i, '').trim();
      const url = m.match(/https?:\/\/\S+/);
      if (url) out.sourceUrl = url[0];
    } else if (t.startsWith('📍')) out.locationText = t.replace(EMOJI_LINE, '').trim();
    else out.description.push(line);
  }
  out.description = out.description.join('\n').trim();
  return out;
};

const rewriteThreadBody = (raw) => {
  const p = parseLegacyDescription(raw);
  const when = p.dateText || 'Date TBD';
  const where = p.locationText;
  const parts = [`When: ${when}`];
  if (where) parts.push(`Where: ${where}`);
  if (p.description) parts.push('', p.description);
  if (p.sourceUrl) parts.push('', `Source: ${p.sourceUrl}`);
  return parts.join('\n');
};

(async () => {
  await mongoose.connect(uri);
  const EventModel = require('../models/event');
  const { ForumThread, ForumPost } = require('../models/forum');

  const events = await EventModel.find({ 'tags.0': 'discovered' }).lean();
  let evUpdated = 0, threadsUpdated = 0;

  for (const ev of events) {
    const p = parseLegacyDescription(ev.description);
    const locParts = String(ev.location || '').split(',').map(s => s.trim()).filter(Boolean);
    const venue = {
      name: ev.venue?.name || locParts[0] || undefined,
      address: ev.venue?.address?.length ? ev.venue.address : [],
      city: ev.venue?.city || (locParts.length >= 3 ? locParts[locParts.length - 2] : undefined),
      state: ev.venue?.state || (locParts.length >= 2 ? locParts[locParts.length - 1] : undefined),
    };
    const set = {
      source: ev.source || 'google_events',
      venue,
      dateText: ev.dateText || p.dateText || undefined,
      sourceUrl: ev.sourceUrl || p.sourceUrl || undefined,
      description: p.description || '',
    };
    if (!set.dateText) delete set.dateText;
    if (!set.sourceUrl) delete set.sourceUrl;
    await EventModel.updateOne({ _id: ev._id }, { $set: set });
    evUpdated++;

    if (ev.threadId) {
      const op = await ForumPost.findOne({ threadId: ev.threadId }).sort({ createdAt: 1 }).lean();
      if (op && /📅|📍|🔗/.test(op.body || '')) {
        await ForumPost.updateOne({ _id: op._id }, { $set: { body: rewriteThreadBody(op.body) } });
        threadsUpdated++;
      }
    }
  }

  console.log(`Backfill complete — ${evUpdated} events updated, ${threadsUpdated} thread OPs rewritten`);
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
