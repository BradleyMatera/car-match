// SerpAPI discovery refresh pipeline — events (google_events) + businesses
// (google_maps). Long-running pooled fetches + incremental upserts; invoked
// as fire-and-forget background jobs behind 202 endpoints.
//
// Requires --no-cpu-throttling on Cloud Run: after the 202 response the
// instance's CPU is throttled to near-zero otherwise and jobs stall.
const { createHash, randomBytes, timingSafeEqual } = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');
const { logger, securityEvent } = require('../logger');
const { ForumThread, ForumPost } = require('../models/forum');

const SERPAPI_KEY = process.env.SERPAPI_KEY;
const REFRESH_SECRET = process.env.REFRESH_SECRET;
const JWT_SECRET = process.env.JWT_SECRET;
const saltRounds = 10;
// Stable per-instance identity for run-lease ownership diagnostics.
const INSTANCE_ID = `${process.env.K_REVISION || 'local'}-${randomBytes(3).toString('hex')}`;

// Auth check shared by the refresh trigger + status endpoints:
// shared secret (GitHub Actions cron) OR admin JWT.
const checkRefreshAuth = (req, res) => {
  const provided = String(req.headers['x-refresh-secret'] || '');
  const hasRefreshSecret = Boolean(REFRESH_SECRET) && provided.length === REFRESH_SECRET.length
    && timingSafeEqual(Buffer.from(provided), Buffer.from(REFRESH_SECRET));
  if (hasRefreshSecret) return true;
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ message: 'Authentication required' });
    return false;
  }
  try {
    const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
    const isAdmin = decoded.role === 'admin' || decoded.developerOverride === true;
    if (!isAdmin) {
      securityEvent('Unauthorized discovered-events refresh attempt', { requestId: req.requestId, userId: decoded.id || decoded.userId, ip: req.ip });
      res.status(403).json({ message: 'Forbidden: admin only' });
      return false;
    }
    return true;
  } catch (e) {
    res.status(401).json({ message: 'Invalid token' });
    return false;
  }
};

// Bounded-concurrency pool: SerpAPI throttles parallel bursts (connections get
// reset/stalled), so refresh jobs run a small pool instead of firing all
// queries at once. Returns Promise.allSettled-shaped results.
const runPool = async (items, worker, size = 4, gapMs = 400) => {
  const out = new Array(items.length);
  let i = 0;
  const next = async () => {
    while (i < items.length) {
      const idx = i++;
      try {
        out[idx] = { status: 'fulfilled', value: await worker(items[idx]) };
      } catch (reason) {
        out[idx] = { status: 'rejected', reason };
      }
      await new Promise((r) => setTimeout(r, gapMs));
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, next));
  return out;
};

// Fetch one SerpAPI URL with a hard timeout and one retry — bursts get
// throttled, and an un-timeoutted fetch can pin a background job forever.
const serpApiFetch = async (url, label) => {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await fetch(url, {
        headers: { 'Accept': 'application/json' },
        signal: AbortSignal.timeout(20000),
      });
      if (!resp.ok) {
        throw new Error(`SerpAPI HTTP ${resp.status} for "${label}"`);
      }
      return await resp.json();
    } catch (e) {
      if (attempt === 1) throw e;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
};

// Best-effort parser for SerpAPI Google Events date text into a JS Date.
// Handles "Today", "Tomorrow", "Yesterday", and common date formats. Returns
// null when the text can't be confidently parsed.
const parseSerpApiDateText = (text) => {
  if (!text || typeof text !== 'string') return null;
  const lower = text.toLowerCase();
  const now = new Date();
  try {
    if (lower.startsWith('today')) {
      const timeMatch = text.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      if (timeMatch) {
        let h = parseInt(timeMatch[1], 10);
        const m = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
        const ap = timeMatch[3].toLowerCase();
        if (ap === 'pm' && h !== 12) h += 12;
        if (ap === 'am' && h === 12) h = 0;
        d.setHours(h, m, 0, 0);
      }
      return d;
    }
    if (lower.startsWith('tomorrow')) {
      const timeMatch = text.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
      const d = new Date(now);
      d.setDate(d.getDate() + 1);
      d.setHours(0, 0, 0, 0);
      if (timeMatch) {
        let h = parseInt(timeMatch[1], 10);
        const m = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
        const ap = timeMatch[3].toLowerCase();
        if (ap === 'pm' && h !== 12) h += 12;
        if (ap === 'am' && h === 12) h = 0;
        d.setHours(h, m, 0, 0);
      }
      return d;
    }
    if (lower.startsWith('yesterday')) {
      const d = new Date(now);
      d.setDate(d.getDate() - 1);
      d.setHours(0, 0, 0, 0);
      return d;
    }
    // Try native Date parse for formats like "Mon, Jan 15, 2025" or "Jan 15, 2025"
    const parsed = new Date(text);
    if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 2020) {
      return parsed;
    }
    // Try extracting a full date "Jan 15, 2025"
    const dateSub = text.match(/[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}/);
    if (dateSub) {
      const d2 = new Date(dateSub[0]);
      if (!Number.isNaN(d2.getTime())) return d2;
    }
    // Try "Jul 25" or "Jul 25 – Jul 26" (no year — assume current or next year)
    const monthDayMatch = text.match(/([A-Za-z]{3,9})\s+(\d{1,2})(?:\s*[–-]\s*(?:[A-Za-z]{3,9}\s+)?(\d{1,2}))?/);
    if (monthDayMatch) {
      const monthStr = monthDayMatch[1];
      const day = parseInt(monthDayMatch[2], 10);
      const yearGuess = now.getFullYear();
      const d3 = new Date(`${monthStr} ${day}, ${yearGuess}`);
      if (!Number.isNaN(d3.getTime())) {
        // If the date is in the past by more than 30 days, assume next year
        if (d3 < now && (now - d3) > 30 * 86400000) {
          d3.setFullYear(yearGuess + 1);
        }
        d3.setHours(0, 0, 0, 0);
        return d3;
      }
    }
    // Try day-of-week only "Sat, 10 AM – 3 PM" — find next occurrence of that weekday
    const dowMatch = text.match(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)/i);
    if (dowMatch) {
      const dows = ['sun','mon','tue','wed','thu','fri','sat'];
      const targetDow = dows.indexOf(dowMatch[1].toLowerCase());
      if (targetDow >= 0) {
        const d4 = new Date(now);
        d4.setHours(0, 0, 0, 0);
        let diff = (targetDow - d4.getDay() + 7) % 7;
        if (diff === 0) diff = 7; // If today is that day, use next week
        d4.setDate(d4.getDate() + diff);
        return d4;
      }
    }
  } catch (e) {
    // best-effort; leave null
  }
  return null;
};

const BUSINESS_SEARCH_QUERIES = [
  { q: 'auto repair shop', category: 'repair-shop' },
  { q: 'auto parts store', category: 'parts-store' },
  { q: 'performance auto shop', category: 'performance-shop' },
  { q: 'car detailing', category: 'detailing' },
  { q: 'towing service', category: 'towing' },
  { q: 'tire shop', category: 'general-automotive' },
  { q: 'car dealership', category: 'general-automotive' },
  { q: 'auto body repair', category: 'repair-shop' },
  { q: 'oil change', category: 'general-automotive' },
  { q: 'transmission repair', category: 'repair-shop' },
];

// Core queries run daily (within free tier). Google Events only returns
// results for event-specific phrasings — generic "car show" returns nothing.
// Verified working: "auto shows near me", "cars and coffee <metro>".
const REFRESH_CORE_QUERIES = [
  'auto shows near me',
  'cars and coffee near me',
  'car meet near me',
  'cars and coffee Chicago',
  'car meet Chicago',
];

// Extended queries run when ?full=1 — metro-specific phrasings that verified
// to return real google_events results (state/city names matter).
const REFRESH_EXTENDED_QUERIES = [
  'auto show Chicago', 'cars and coffee Milwaukee', 'car meet Milwaukee',
  'cars and coffee Madison WI', 'car meet Indianapolis', 'auto show Indianapolis',
  'cars and coffee Detroit', 'auto show Detroit', 'car meet St Louis',
  'cars and coffee Minneapolis', 'car meet Minneapolis', 'auto show Minneapolis',
  'cars and coffee Des Moines', 'car meet Kansas City', 'auto show St Louis',
  'cars and coffee Rockford IL', 'car meet Wisconsin', 'auto show Milwaukee',
  'swap meet Illinois', 'drag racing events Illinois', 'track days Midwest',
  'classic car show Illinois', 'muscle car show Midwest', 'cars and coffee Peoria',
  'car meet Springfield IL', 'cars and coffee Bloomington IL', 'auto show Quad Cities',
];

// In-process job state — tracks the job on THIS instance only (Cloud Run can
// host multiple instances).
let discoveredRefreshJob = { running: false, startedAt: null, finishedAt: null, result: null, error: null };
let businessRefreshJob = { running: false, startedAt: null, finishedAt: null, result: null, error: null };

// deps: { computeNextEventId, normalizeEventRecord, events, getEventModel, notify }
//   events — the in-memory mirror array GET /events reads from in memory mode.
module.exports = function createRefresh(deps) {
  const { computeNextEventId, normalizeEventRecord, events, getEventModel, notify } = deps;

  // Long-running SerpAPI google_maps refresh — pooled fetches + incremental
  // upserts keyed on title|address; never wipes on a bad upstream day.
  async function runDiscoveredBusinessesRefresh(requestId) {
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connection.asPromise();
    }
    const { BusinessModel, ReviewModel } = require('../models/business');
    if (!BusinessModel) throw new Error('Business models not available');

    // Davis, IL coordinates (Lee County) — 50 mile radius
    const ll = '@41.8,-89.2,11z';
    const searchUrl = (q) => `https://serpapi.com/search.json?engine=google_maps&q=${encodeURIComponent(q)}&type=search&ll=${encodeURIComponent(ll)}&api_key=${encodeURIComponent(SERPAPI_KEY)}`;

    const fetchOne = async ({ q, category }) => ({ q, category, json: await serpApiFetch(searchUrl(q), q) });
    const settled = await runPool(BUSINESS_SEARCH_QUERIES, fetchOne, 4);

    const seen = new Set();
    const allDocs = [];
    const results = [];

    for (const r of settled) {
      if (r.status !== 'fulfilled') {
        const sq = BUSINESS_SEARCH_QUERIES[settled.indexOf(r)];
        results.push({ query: sq.q, found: 0, error: String(r.reason?.message || r.reason) });
        continue;
      }
      const { q, category, json } = r.value;
      const places = Array.isArray(json?.local_results) ? json.local_results : [];
      let count = 0;
      for (const p of places) {
        const dedupeKey = p.place_id || `${p.title}|${p.address}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        const addrParts = (p.address || '').split(',').map(s => s.trim());
        let city = '', state = '', zip = '', streetAddr = '';
        if (addrParts.length >= 3) {
          streetAddr = addrParts[0];
          city = addrParts[1];
          const stateZip = addrParts[2].match(/^([A-Z]{2})\s+(\d{5})/);
          if (stateZip) { state = stateZip[1]; zip = stateZip[2]; }
        } else if (addrParts.length === 2) {
          streetAddr = addrParts[0];
          const stateZip = addrParts[1].match(/^([A-Z]{2})\s+(\d{5})/);
          if (stateZip) { state = stateZip[1]; zip = stateZip[2]; }
        }

        allDocs.push({
          sourceKey: createHash('sha1').update(String(dedupeKey).toLowerCase().trim()).digest('hex'),
          businessName: p.title || 'Unknown',
          category,
          description: p.description || `${p.type || q} in ${city || 'the area'}`,
          services: p.types ? p.types.filter(Boolean) : [p.type || q],
          address: p.address || '',
          city,
          state,
          zipCode: zip,
          geoCoordinates: p.gps_coordinates ? { lat: p.gps_coordinates.latitude, lon: p.gps_coordinates.longitude } : { lat: 0, lon: 0 },
          phone: p.phone || '',
          website: p.website || '',
          hours: p.open_state || '',
          logo: p.thumbnail || p.serpapi_thumbnail || '',
          photos: p.thumbnail ? [p.thumbnail] : [],
          rating: p.rating || 0,
          reviewCount: p.reviews || 0,
          verified: true,
          tags: ['discovered', category],
          ownerId: 'discovered-system',
          ownerUsername: 'CarMatch_Discovered',
        });
        count++;
      }
      results.push({ query: q, found: count });
    }

    // Incremental ingest: upsert on sourceKey, then prune only records that
    // disappeared upstream AND are >30 days stale. Low yield (<10) skips the
    // prune entirely — a bad SerpAPI day must not wipe the directory.
    let createdCount = 0;
    let updatedCount = 0;
    let prunedCount = 0;
    const now = new Date();
    for (const doc of allDocs) {
      try {
        const existing = await BusinessModel.findOne({ sourceKey: doc.sourceKey }).lean();
        if (existing) {
          await BusinessModel.updateOne({ _id: existing._id }, {
            $set: {
              refreshedAt: now, rating: doc.rating, reviewCount: doc.reviewCount,
              phone: doc.phone || existing.phone, website: doc.website || existing.website,
              hours: doc.hours || existing.hours, logo: doc.logo || existing.logo,
              archived: false, archivedAt: null,
              updatedAt: now,
            },
          });
          updatedCount++;
        } else {
          await BusinessModel.create({ ...doc, refreshedAt: now });
          createdCount++;
        }
      } catch (e) {
        logger.warn('Failed to upsert discovered business', { name: doc.businessName, error: e?.message });
      }
    }

    const failedBizQueries = results.filter(r => r.error).length;
    if (allDocs.length >= 10 && failedBizQueries === 0) {
      const grace = new Date(Date.now() - 30 * 24 * 3600 * 1000);
      const stale = await BusinessModel.find({
        tags: 'discovered',
        archived: { $ne: true },
        sourceKey: { $nin: allDocs.map(d => d.sourceKey) },
        refreshedAt: { $lt: grace },
      }).lean();
      if (stale.length > 0) {
        const staleIds = stale.map(b => b._id);
        await BusinessModel.updateMany(
          { _id: { $in: staleIds } },
          { $set: { archived: true, archivedAt: new Date() } }
        );
        prunedCount = stale.length;
      }
    } else {
      logger.warn('businesses/refresh-discovered: incomplete coverage — keeping existing listings', { count: allDocs.length, failedQueries: failedBizQueries });
    }

    logger.info('Discovered businesses refresh complete', { created: createdCount, updated: updatedCount, pruned: prunedCount, total: allDocs.length, requestId });
    return {
      message: 'Discovered businesses refreshed',
      count: createdCount,
      updated: updatedCount,
      pruned: prunedCount,
      total: allDocs.length,
      failedQueries: failedBizQueries,
      results,
    };
  }

  // Runs the SerpAPI google_events refresh end-to-end. Long-running (30+
  // upstream calls plus per-event DB writes) — invoked in the background.
  async function runDiscoveredEventsRefresh(queries, requestId, opts = {}) {
    const searchUrl = (q) => `https://serpapi.com/search.json?engine=google_events&q=${encodeURIComponent(q)}&gl=us&hl=en&api_key=${encodeURIComponent(SERPAPI_KEY)}`;

    const fetchSerpApi = async (query) => ({ query, json: await serpApiFetch(searchUrl(query), query) });
    const settled = await runPool(queries, fetchSerpApi, 4);

    const allDocs = [];
    const results = [];
    for (const r of settled) {
      if (r.status !== 'fulfilled') {
        const query = queries[settled.indexOf(r)];
        logger.warn('SerpAPI query failed', { query, error: r.reason?.message || r.reason });
        results.push({ query, found: 0, error: String(r.reason?.message || r.reason) });
        continue;
      }
      const { query, json } = r.value;
      const eventsResults = Array.isArray(json?.events_results) ? json.events_results : [];
      for (const ev of eventsResults) {
        const dateText = ev?.date?.when || ev?.date?.start_date || (typeof ev?.date === 'string' ? ev.date : null);
        let parsedDate = parseSerpApiDateText(ev?.date?.when);
        if (!parsedDate && ev?.date?.start_date) {
          parsedDate = parseSerpApiDateText(ev.date.start_date);
        }
        const addressArr = Array.isArray(ev?.address) ? ev.address : [];
        const venueName = ev?.venue?.name || '';
        const cityMatch = addressArr.find((a) => /,\s*[A-Z]{2}/.test(a || ''));
        let city = '';
        let state = '';
        if (cityMatch) {
          const parts = cityMatch.split(',').map((s) => s.trim());
          city = parts[0] || '';
          const stateZip = (parts[1] || '').trim().split(/\s+/);
          state = stateZip[0] || '';
        }
        // Every outbound posting the source exposes — the real external
        // listings (facebook.com/events/…, eventbrite, carevents, venue sites).
        // Previously only the first entry survived; the rest were dropped.
        const providers = (Array.isArray(ev?.ticket_info) ? ev.ticket_info : [])
          .filter((t) => t?.link && /^https?:\/\//i.test(t.link))
          .map((t) => ({ name: t.source || t.link_type || 'Listing', link: t.link }))
          .filter((t, i, arr) => arr.findIndex((x) => x.link === t.link) === i);
        const mapLink = /^https?:\/\//i.test(ev?.event_location_map?.link || '') ? ev.event_location_map.link : '';
        const venueLink = /^https?:\/\//i.test(ev?.venue?.link || '') ? ev.venue.link : '';
        allDocs.push({
          title: ev?.title || 'Untitled event',
          dateText: dateText || '',
          dateStart: parsedDate,
          location: {
            name: venueName,
            address: addressArr,
            city,
            state,
          },
          providers,
          mapLink,
          venueLink,
          eventToken: ev?.event_token || '',
          // google_events results carry no top-level link — the outbound
          // listing lives in ticket_info. First entry is the original source
          // (carevents/FB/eventbrite/…); a distinct tickets-type entry is the
          // paid registration link when the source exposes one.
          link: (() => {
            const ti = Array.isArray(ev?.ticket_info) ? ev.ticket_info : [];
            return ti.find(t => t?.link_type === 'more info')?.link || ti[0]?.link || '';
          })(),
          ticketLink: (() => {
            const ti = Array.isArray(ev?.ticket_info) ? ev.ticket_info : [];
            const src = ti.find(t => t?.link_type === 'more info')?.link || ti[0]?.link || '';
            return ti.find(t => t?.link && t.link !== src && t?.link_type === 'tickets')?.link || '';
          })(),
          thumbnail: ev?.thumbnail || ev?.image || '',
          description: ev?.description || '',
          searchQuery: query,
          source: 'google_events',
        });
      }
      results.push({ query, found: eventsResults.length });
    }

    // Detail pass: the list payload truncates ticket_info and drops it
    // entirely on ~20% of results. google_event_details (1 call per event)
    // returns the full provider list — the real outbound postings. Bounded:
    // SerpAPI free tier is 250 searches/mo, so cap per run and keep a reserve.
    const needDetails = allDocs.filter((d) => d.providers.length === 0 && d.eventToken);
    if (needDetails.length) {
      const envBudget = Number(opts.detailBudget ?? process.env.REFRESH_DETAIL_BUDGET);
      let budget = Number.isFinite(envBudget) && envBudget >= 0 ? envBudget : 25;
      try {
        const acct = await serpApiFetch(`https://serpapi.com/account.json?api_key=${encodeURIComponent(SERPAPI_KEY)}`, 'account');
        const left = Number(acct?.total_searches_left);
        if (Number.isFinite(left)) budget = Math.min(budget, Math.max(0, left - 15));
      } catch (e) {
        logger.warn('SerpAPI quota check failed — skipping detail pass', { error: e?.message });
        budget = 0;
      }
      const targets = needDetails.slice(0, budget);
      logger.info('Event detail pass', { need: needDetails.length, budget, targets: targets.length });
      const detailFetch = async (doc) => {
        try {
          const url = `https://serpapi.com/search.json?engine=google_event_details&event_token=${encodeURIComponent(doc.eventToken)}&api_key=${encodeURIComponent(SERPAPI_KEY)}`;
          const dj = await serpApiFetch(url, `details:${doc.title.slice(0, 30)}`);
          const ed = dj?.event_details;
          if (!ed) return;
          const ti = (Array.isArray(ed.ticket_info) ? ed.ticket_info : [])
            .filter((t) => t?.link && /^https?:\/\//i.test(t.link))
            .map((t) => ({ name: t.source || 'Listing', link: t.link }))
            .filter((t, i, arr) => arr.findIndex((x) => x.link === t.link) === i);
          if (ti.length) {
            doc.providers = ti;
            doc.link = doc.link || ti[0].link;
            const alt = ti.find((t) => t.link !== doc.link);
            if (!doc.ticketLink && alt) doc.ticketLink = alt.link;
          }
          if (!doc.description && ed.description) doc.description = ed.description;
          if (!doc.dateText && ed.date?.when) doc.dateText = ed.date.when;
          if (!doc.venueLink && /^https?:\/\//i.test(ed.venue?.link || '')) doc.venueLink = ed.venue.link;
          if (!doc.location.name && ed.venue?.name) doc.location.name = ed.venue.name;
        } catch (e) {
          logger.warn('Event detail fetch failed', { title: doc.title, error: e?.message });
        }
      };
      await runPool(targets, detailFetch, 4);
    }

    // Incremental ingest: upsert each discovered event by a stable sourceKey
    // (title+date+location), stamp refreshedAt, then prune only stale records
    // — never wipe the feed on a bad upstream day.
    let createdCount = 0;
    let updatedCount = 0;
    let prunedCount = 0;
    if (mongoose.connection.readyState === 1) {
      const UserModel = require('../models/user');
      const EventModel = require('../models/event');
      if (!UserModel || !EventModel) throw new Error('Event models not available');
      // Find or create a system user to be the "creator" of discovered events
      let systemUser = await UserModel.findOne({ username: 'CarMatch_Discovered' }).lean();
      if (!systemUser) {
        systemUser = await UserModel.create({
          mockId: '0',
          username: 'CarMatch_Discovered',
          email: 'discovered@carmatch.internal',
          password: await bcrypt.hash(Math.random().toString(36), saltRounds),
          name: 'CarMatch Events',
          displayTag: 'CarMatch',
          gender: 'prefer_not_to_say',
          location: { city: 'USA', state: 'US', geoCoordinates: { lat: 0, lon: 0 } },
          role: 'user',
          developerOverride: false,
          premiumStatus: false,
          biography: 'Automated event discovery via SerpAPI',
          profileImage: '',
          carInterests: [],
        });
      }
      const systemUserId = systemUser._id;

      const seenKeys = new Set();
      const now = new Date();
      for (const doc of allDocs) {
        try {
          const keyMaterial = [doc.title, doc.dateText, doc.location.name, doc.location.city, doc.location.state]
            .join('|').toLowerCase().replace(/\s+/g, ' ').trim();
          const sourceKey = createHash('sha1').update(keyMaterial).digest('hex');
          if (seenKeys.has(sourceKey)) continue;
          seenKeys.add(sourceKey);

          const locParts = [];
          if (doc.location.name) locParts.push(doc.location.name);
          if (doc.location.city) locParts.push(doc.location.city);
          if (doc.location.state) locParts.push(doc.location.state);
          const locationStr = locParts.join(', ') || 'See event link for details';

          const venueDoc = {
            name: doc.location.name || undefined,
            address: doc.location.address || [],
            city: doc.location.city || undefined,
            state: doc.location.state || undefined,
            link: doc.venueLink || undefined,
          };
          const existing = await EventModel.findOne({ sourceKey });
          if (existing) {
            // Still advertised upstream — refresh timestamp, image + description
            await EventModel.updateOne({ _id: existing._id }, {
              $set: {
                refreshedAt: now,
                image: doc.thumbnail || existing.image || '',
                thumbnail: doc.thumbnail || existing.thumbnail || '',
                date: doc.dateStart ? doc.dateStart.toISOString().split('T')[0] : existing.date,
                location: locationStr,
                source: 'google_events',
                sourceUrl: doc.link || existing.sourceUrl || undefined,
                ticketUrl: doc.ticketLink || (existing.ticketUrl && existing.ticketUrl !== doc.link ? existing.ticketUrl : undefined),
                providers: doc.providers.length ? doc.providers : (existing.providers || []),
                mapLink: doc.mapLink || existing.mapLink || undefined,
                eventToken: doc.eventToken || existing.eventToken || undefined,
                dateText: doc.dateText || existing.dateText || undefined,
                venue: venueDoc,
                description: doc.description || existing.description || '',
                archived: false, archivedAt: null,
              },
            });
            updatedCount++;
            continue;
          }

          const nextId = await computeNextEventId();
          const eventDoc = await EventModel.create({
            id: nextId,
            name: doc.title,
            title: doc.title,
            description: doc.description || '',
            date: doc.dateStart ? doc.dateStart.toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
            dateText: doc.dateText || undefined,
            location: locationStr,
            venue: venueDoc,
            source: 'google_events',
            sourceUrl: doc.link || undefined,
            ticketUrl: doc.ticketLink || undefined,
            providers: doc.providers,
            mapLink: doc.mapLink || undefined,
            eventToken: doc.eventToken || undefined,
            image: doc.thumbnail || '',
            thumbnail: doc.thumbnail || '',
            tags: ['discovered', doc.searchQuery.replace(/\s+/g, '-')],
            sourceKey,
            refreshedAt: now,
            createdByUserId: systemUserId,
            createdByUsername: 'CarMatch_Discovered',
            rsvps: [],
            comments: [],
          });

          // Auto-create a discussion thread for this event
          try {
            const thread = await ForumThread.create({
              categoryId: 'cat3',
              title: doc.title,
              authorId: systemUserId,
              authorUsername: 'CarMatch_Discovered',
              autoGenerated: true,
            });
            await EventModel.updateOne({ _id: eventDoc._id }, { $set: { threadId: thread._id } });
            const introWhere = doc.location.name && locationStr.startsWith(doc.location.name)
              ? locationStr
              : [doc.location.name, locationStr].filter(Boolean).join(' — ');
            let introBody = `When: ${doc.dateText || doc.dateStart?.toDateString() || 'Date TBD'}\nWhere: ${introWhere || 'TBA'}`;
            if (doc.description) introBody += `\n\n${doc.description}`;
            const introProviders = (doc.providers || []).filter((p) => p?.link);
            if (doc.link && !introProviders.some((p) => p.link === doc.link)) introProviders.unshift({ name: 'Source', link: doc.link });
            if (introProviders.length) introBody += `\n\nFind it online:\n${introProviders.map((p) => `- ${p.name}: ${p.link}`).join('\n')}`;
            if (doc.ticketLink && !introProviders.some((p) => p.link === doc.ticketLink)) introBody += `\nTickets: ${doc.ticketLink}`;
            if (doc.mapLink) introBody += `\nVenue on Google Maps: ${doc.mapLink}`;
            if (!introProviders.length && !doc.ticketLink && !doc.mapLink) {
              const q = [doc.title, doc.location.name, doc.location.city, doc.location.state].filter(Boolean).join(' ');
              if (q) introBody += `\n\nFind it online: https://www.google.com/search?q=${encodeURIComponent(q)}`;
            }
            await ForumPost.create({
              threadId: thread._id,
              authorId: systemUserId,
              authorUsername: 'CarMatch_Discovered',
              body: introBody,
            });
          } catch (te) {
            logger.warn('Auto thread create failed for discovered event', { title: doc.title, error: te?.message });
          }

          events.push(normalizeEventRecord(eventDoc));
          createdCount++;
        } catch (e) {
          logger.warn('Failed to create discovered event', { title: doc.title, error: e?.message });
        }
      }

      // Archive stale discovered events (never hard-delete): not seen in this
      // run AND last refreshed >7 days ago, OR already past-dated. Skipped
      // entirely when the upstream yield is suspiciously low (<10 docs) — a
      // bad SerpAPI day must not hide the feed. Threads/posts are preserved.
      const failedEventQueries = results.filter(r => r.error).length;
      if (allDocs.length >= 10 && failedEventQueries === 0) {
        const grace = new Date(Date.now() - 7 * 24 * 3600 * 1000);
        const today = new Date().toISOString().split('T')[0];
        const stale = await EventModel.find({
          tags: 'discovered',
          archived: { $ne: true },
          $or: [
            { sourceKey: { $nin: [...seenKeys] }, refreshedAt: { $lt: grace } },
            { date: { $lt: today } },
          ],
        }).lean();
        if (stale.length > 0) {
          const staleIds = stale.map(e => e._id);
          await EventModel.updateMany(
            { _id: { $in: staleIds } },
            { $set: { archived: true, archivedAt: new Date() } }
          );
          const staleSet = new Set(staleIds.map(String));
          for (let i = events.length - 1; i >= 0; i--) {
            if (staleSet.has(String(events[i]._id))) events.splice(i, 1);
          }
          prunedCount = stale.length;
        }
      } else {
        logger.warn('refresh-discovered: incomplete coverage — keeping existing events', { count: allDocs.length, failedQueries: results.filter(r => r.error).length });
      }
    } else {
      logger.warn('refresh-discovered: MongoDB not connected, events not created', { count: allDocs.length });
    }

    logger.info('Discovered events refresh complete', { created: createdCount, updated: updatedCount, pruned: prunedCount, total: allDocs.length, queries: queries.length, requestId });
    return {
      message: 'Discovered events refreshed',
      count: createdCount,
      updated: updatedCount,
      pruned: prunedCount,
      total: allDocs.length,
      queries: queries.length,
      failedQueries: results.filter(r => r.error).length,
      results,
    };
  }

  // Shared 202-trigger: check auth, claim a persisted run lease (SRE-02 —
  // multi-instance safe; a second trigger while a live lease exists is a
  // no-op, and a dead worker's lease expires so the next trigger reclaims),
  // arm a watchdog so `running` can never stick, run in background.
  // Falls back to process-local job state only when Mongo is down.
  const makeTrigger = (getJob, setJob, run, failLabel, getQueryCount, isEvents, kind) => async (req, res) => {
    if (!checkRefreshAuth(req, res)) return;
    if (!SERPAPI_KEY) {
      return res.status(503).json({ message: 'SerpAPI key not configured' });
    }
    const requestId = req.requestId;
    const now = new Date();
    const leaseMs = 12 * 60 * 1000;
    const dbUp = mongoose.connection.readyState === 1;
    const RefreshRun = dbUp ? require('../models/refreshRun').RefreshRun : null;

    const scope = isEvents
      ? (req.query.full === '1' || req.query.full === 'true' || req.body?.full === true ? 'full' : 'core')
      : 'default';
    const queryCount = getQueryCount(req);
    let runDoc = null;

    if (RefreshRun) {
      // Expire abandoned leases before deciding — a crashed instance's
      // 'running' row must not block the schedule forever.
      try {
        await RefreshRun.updateMany(
          { kind, status: 'running', leaseUntil: { $lt: now } },
          { $set: { status: 'failed', error: 'lease expired — worker died or exceeded deadline', finishedAt: now } }
        );
      } catch (e) {
        logger.warn('Lease expiry sweep failed', { error: e?.message, kind });
      }
      const live = await RefreshRun.findOne({ kind, status: 'running' }).lean().catch(() => null);
      if (live) {
        return res.status(202).json({ message: 'Refresh already running', running: true, runId: live.runId, startedAt: live.startedAt });
      }
      try {
        runDoc = await RefreshRun.create({
          runId: `${kind}-${Date.now()}-${randomBytes(4).toString('hex')}`,
          kind, scope, status: 'running',
          ownerInstance: INSTANCE_ID,
          leaseUntil: new Date(now.getTime() + leaseMs),
          deadline: new Date(now.getTime() + leaseMs),
          queryCount,
          startedAt: now,
        });
      } catch (e) {
        if (e && e.code === 11000) {
          return res.status(202).json({ message: 'Refresh already running', running: true });
        }
        throw e;
      }
    } else {
      const job = getJob();
      if (job.running) {
        return res.status(202).json({ message: 'Refresh already running', running: true, startedAt: job.startedAt });
      }
    }

    const runArgs = [];
    if (isEvents) {
      const queries = scope === 'full' ? [...REFRESH_CORE_QUERIES, ...REFRESH_EXTENDED_QUERIES] : REFRESH_CORE_QUERIES;
      logger.info('Event refresh mode', { full: scope === 'full', queryCount: queries.length, requestId });
      runArgs.push(queries);
    }
    runArgs.push(requestId);
    // Optional per-run override for the google_event_details budget —
    // secret-gated route, so a manual dispatch can spend more of the month's
    // quota backfilling source links without an env redeploy.
    if (isEvents) {
      const rawBudget = Number(req.query.detailBudget ?? req.body?.detailBudget);
      runArgs.push({ detailBudget: Number.isFinite(rawBudget) ? Math.min(Math.max(rawBudget, 0), 100) : undefined });
    }

    const finishRun = (fields) => {
      if (!runDoc) return;
      RefreshRun.updateOne({ _id: runDoc._id }, { $set: fields })
        .catch(e => logger.warn('Run record update failed', { error: e?.message, runId: runDoc.runId }));
    };

    setJob({ running: true, startedAt: now.toISOString(), finishedAt: null, result: null, error: null });
    const watchdog = setTimeout(() => {
      const j = getJob();
      if (j.running) {
        logger.error(`${failLabel} refresh watchdog timeout`, { requestId });
        setJob({ running: false, startedAt: j.startedAt, finishedAt: new Date().toISOString(), result: null, error: 'Job exceeded 12 minute watchdog' });
        finishRun({ status: 'failed', error: 'watchdog timeout', finishedAt: new Date() });
      }
    }, leaseMs);
    watchdog.unref();
    run(...runArgs)
      .finally(() => clearTimeout(watchdog))
      .then((result) => {
        const j = getJob();
        setJob({ running: false, startedAt: j.startedAt, finishedAt: new Date().toISOString(), result, error: null });
        const counts = result ? { count: result.count, updated: result.updated, pruned: result.pruned, total: result.total, failedQueries: result.failedQueries } : null;
        finishRun({ status: 'succeeded', result, counts, finishedAt: new Date() });
      })
      .catch((error) => {
        logger.error(`${failLabel} refresh failed`, { error: error?.message || error, requestId });
        const j = getJob();
        setJob({ running: false, startedAt: j.startedAt, finishedAt: new Date().toISOString(), result: null, error: String(error?.message || error) });
        finishRun({ status: 'failed', error: String(error?.message || error), finishedAt: new Date() });
      });

    return res.status(202).json({ message: 'Refresh started', running: true, runId: runDoc ? runDoc.runId : undefined, queryCount, scope });
  };

  const makeStatus = (getJob, kind) => async (req, res) => {
    if (!checkRefreshAuth(req, res)) return;
    // Prefer the persisted run record — it reflects the true fleet-wide
    // state. Process-local state is only a no-DB fallback.
    if (mongoose.connection.readyState === 1) {
      try {
        const { RefreshRun } = require('../models/refreshRun');
        const now = new Date();
        const live = await RefreshRun.findOne({ kind, status: 'running', leaseUntil: { $gt: now } }).lean();
        if (live) {
          return res.json({ running: true, runId: live.runId, startedAt: live.startedAt, scope: live.scope, result: null, error: null });
        }
        // Expire any stale running row we observe, then return latest terminal run.
        await RefreshRun.updateMany(
          { kind, status: 'running', leaseUntil: { $lte: now } },
          { $set: { status: 'failed', error: 'lease expired — worker died or exceeded deadline', finishedAt: now } }
        );
        const last = await RefreshRun.findOne({ kind }).sort({ createdAt: -1 }).lean();
        if (last) {
          return res.json({
            running: false, runId: last.runId, startedAt: last.startedAt, finishedAt: last.finishedAt,
            scope: last.scope, result: last.result || null, error: last.error || null,
          });
        }
      } catch (e) {
        logger.warn('Run status lookup failed', { error: e?.message, kind });
      }
    }
    return res.json(getJob());
  };

  return {
    eventsRefreshTrigger: makeTrigger(
      () => discoveredRefreshJob,
      (j) => { discoveredRefreshJob = j; },
      runDiscoveredEventsRefresh,
      'Discovered events',
      (req) => (req.query.full === '1' || req.query.full === 'true' || req.body?.full === true
        ? REFRESH_CORE_QUERIES.length + REFRESH_EXTENDED_QUERIES.length
        : REFRESH_CORE_QUERIES.length),
      true,
      'events',
    ),
    eventsRefreshStatus: makeStatus(() => discoveredRefreshJob, 'events'),
    businessesRefreshTrigger: makeTrigger(
      () => businessRefreshJob,
      (j) => { businessRefreshJob = j; },
      runDiscoveredBusinessesRefresh,
      'Discovered businesses',
      () => BUSINESS_SEARCH_QUERIES.length,
      false,
      'businesses',
    ),
    businessesRefreshStatus: makeStatus(() => businessRefreshJob, 'businesses'),
    // T24-01: external scheduler (Cloud Scheduler / GH cron) drains the email
    // outbox independent of web traffic. Same shared-secret/admin auth.
    outboxDrain: async (req, res) => {
      if (!checkRefreshAuth(req, res)) return;
      try {
        const { drainOutbox } = require('../utils/mailer');
        const out = await drainOutbox({ limit: 25 });
        return res.json({ ok: true, ...out });
      } catch (e) {
        logger.error('Outbox drain error', { error: e?.message, requestId: req.requestId });
        return res.status(500).json({ message: 'Drain failed' });
      }
    },
    // Scheduled event reminders — Cloud Scheduler hits this hourly. Every
    // RSVP'd user gets one `event_reminder` notification (in-app + email per
    // their eventReminders prefs) when an event they're attending enters the
    // next-48h window. remindedUserIds makes repeat runs idempotent and lets
    // late RSVPs still get reminded on the next run.
    eventReminders: async (req, res) => {
      if (!checkRefreshAuth(req, res)) return;
      const REMINDER_WINDOW_MS = 48 * 3600 * 1000;
      const MAX_PER_RUN = 200;
      try {
        const now = Date.now();
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        const inWindow = (dateStr) => {
          const d = new Date(`${dateStr}T00:00:00`);
          return !Number.isNaN(d.getTime()) && d.getTime() >= todayStart.getTime() && d.getTime() <= todayStart.getTime() + REMINDER_WINDOW_MS;
        };
        const textFor = (ev) => `Reminder: "${String(ev.title || ev.name || 'event').slice(0, 60)}" is on ${ev.date}${ev.location ? ` at ${ev.location}` : ''}`;
        const linkFor = (ev) => `/events?event=${ev._id || ev.id}`;
        let scanned = 0; let sent = 0; let eventsTouched = 0;
        if (mongoose.connection.readyState === 1 && getEventModel && getEventModel()) {
          const EventModel = getEventModel();
          const docs = await EventModel.find({ archived: { $ne: true }, 'rsvps.0': { $exists: true } })
            .select('_id id title name date location rsvps remindedUserIds').lean();
          for (const ev of docs) {
            if (sent >= MAX_PER_RUN) break;
            if (!inWindow(ev.date)) continue;
            scanned++;
            const reminded = new Set((ev.remindedUserIds || []).map((r) => String(r)));
            const fresh = (ev.rsvps || []).map((r) => String(r)).filter((id) => !reminded.has(id));
            if (!fresh.length) continue;
            eventsTouched++;
            for (const uid of fresh) {
              if (sent >= MAX_PER_RUN) break;
              try {
                await notify({ userId: uid, type: 'event_reminder', text: textFor(ev), link: linkFor(ev) });
                sent++;
              } catch (e) { logger.warn('Event reminder notify failed', { error: e?.message, eventId: String(ev._id), userId: uid }); }
            }
            await EventModel.updateOne({ _id: ev._id }, { $addToSet: { remindedUserIds: { $each: fresh } } }).catch((e) => logger.warn('Event reminder mark failed', { error: e?.message, eventId: String(ev._id) }));
          }
        } else {
          for (const ev of events || []) {
            if (sent >= MAX_PER_RUN) break;
            if (ev.archived || !Array.isArray(ev.rsvps) || !ev.rsvps.length || !inWindow(ev.date)) continue;
            scanned++;
            const reminded = new Set((ev.remindedUserIds || []).map((r) => String(r)));
            const fresh = ev.rsvps.map((r) => String(r)).filter((id) => !reminded.has(id));
            if (!fresh.length) continue;
            eventsTouched++;
            ev.remindedUserIds = [...(ev.remindedUserIds || []), ...fresh];
            for (const uid of fresh) {
              if (sent >= MAX_PER_RUN) break;
              try {
                await notify({ userId: uid, type: 'event_reminder', text: textFor(ev), link: linkFor(ev) });
                sent++;
              } catch (e) { logger.warn('Event reminder notify failed', { error: e?.message, eventId: ev.id, userId: uid }); }
            }
          }
        }
        return res.json({ ok: true, scanned, eventsTouched, sent, windowHours: 48, ranAt: new Date(now).toISOString() });
      } catch (e) {
        logger.error('Event reminders error', { error: e?.message, requestId: req.requestId });
        return res.status(500).json({ message: 'Reminder run failed' });
      }
    },
  };
};
