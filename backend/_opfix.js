const mongoose = require('mongoose');
(async () => {
  await mongoose.connect(process.env.MONGODB_URI);
  const E = require('./models/event');
  const { ForumPost } = require('./models/forum');
  const evs = await E.find({ source: 'google_events', threadId: { $exists: true, $ne: null } }).lean();
  let updated = 0, withLinks = 0, fallback = 0;
  for (const ev of evs) {
    const locStr = ev.location || '';
    const where = ev.venue?.name && locStr.startsWith(ev.venue.name) ? locStr : [ev.venue?.name, locStr].filter(Boolean).join(' — ');
    let body = 'When: ' + (ev.dateText || ev.date || 'Date TBD') + '\nWhere: ' + (where || 'TBA');
    if (ev.description) body += '\n\n' + ev.description;
    const providers = (ev.providers || []).filter(p => p && p.link);
    if (ev.sourceUrl && !providers.some(p => p.link === ev.sourceUrl)) providers.unshift({ name: 'Source', link: ev.sourceUrl });
    if (providers.length) body += '\n\nFind it online:\n' + providers.map(p => '- ' + (p.name || 'Listing') + ': ' + p.link).join('\n');
    if (ev.ticketUrl && !providers.some(p => p.link === ev.ticketUrl)) body += '\nTickets: ' + ev.ticketUrl;
    if (ev.mapLink) body += '\nVenue on Google Maps: ' + ev.mapLink;
    if (!providers.length && !ev.ticketUrl && !ev.mapLink) {
      const q = [ev.title || ev.name, ev.venue?.name, ev.venue?.city, ev.venue?.state].filter(Boolean).join(' ');
      if (q) { body += '\n\nFind it online: https://www.google.com/search?q=' + encodeURIComponent(q); fallback++; }
    } else withLinks++;
    const r = await ForumPost.updateOne({ threadId: ev.threadId }, { $set: { body } });
    if (r.modifiedCount) updated++;
  }
  console.log({ threads: evs.length, updated, withLinks, fallback });
  await mongoose.disconnect();
})();
