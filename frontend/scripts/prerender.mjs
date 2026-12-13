// CL-01 prerender: after `vite build`, emit per-route static HTML so crawlers
// and non-JS clients get a real title, meta, and readable content on GitHub
// Pages. Each route gets build/<route>/index.html; the React app mounts over
// the injected markup on load. Live data is fetched from the API at build
// time; every fetch is failure-tolerant and falls back to static copy.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILD_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'build');
const SITE = 'https://bradleymatera.github.io/car-match';
const API_BASE = (process.env.REACT_APP_API_BASE_URL
  || 'https://car-match-backend-235262169348.us-central1.run.app').replace(/\/$/, '');

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const fetchJson = async (path, timeoutMs = 8000) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${path}`, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

const li = (href, label, sub) =>
  `<li><a href="${esc(href)}">${esc(label)}</a>${sub ? ` <span class="pr-sub">${esc(sub)}</span>` : ''}</li>`;

const shell = (title, lead, inner) => `
<div data-prerender style="font-family:Manrope,system-ui,sans-serif;background:#111418;color:#e8e6e1;min-height:100vh">
  <nav style="padding:16px 24px;border-bottom:1px solid #2a2f36;display:flex;gap:18px;flex-wrap:wrap">
    <a href="${SITE}/" style="color:#e8b13c;font-weight:700;text-decoration:none">CarMatch</a>
    <a href="${SITE}/events" style="color:#e8e6e1;text-decoration:none">Events</a>
    <a href="${SITE}/forums" style="color:#e8e6e1;text-decoration:none">Forums</a>
    <a href="${SITE}/members" style="color:#e8e6e1;text-decoration:none">Members</a>
    <a href="${SITE}/businesses" style="color:#e8e6e1;text-decoration:none">Shops</a>
    <a href="${SITE}/marketplace" style="color:#e8e6e1;text-decoration:none">Marketplace</a>
  </nav>
  <main style="max-width:880px;margin:0 auto;padding:40px 24px">
    <h1 style="font-size:2rem;margin:0 0 12px">${esc(title)}</h1>
    <p style="color:#9aa0a8;line-height:1.6;margin:0 0 28px">${esc(lead)}</p>
    ${inner}
  </main>
  <noscript><p style="padding:16px 24px;color:#9aa0a8">CarMatch is a JavaScript app — enable JS for the full interactive experience. This page shows a static summary.</p></noscript>
</div>`;

const list = (items, emptyText) =>
  items.length
    ? `<ul style="list-style:none;padding:0;margin:0;display:grid;gap:10px">${items.join('')}</ul>`
    : `<p>${esc(emptyText)}</p>`;

const routes = [
  {
    path: '',
    title: 'CarMatch — Car shows, builds & automotive community',
    description: 'Discover real car events, join forums, find local auto shops, and connect with car enthusiasts near you.',
    h1: 'The drivers’ network',
    lead: 'Local meets, member builds, forums, and shops — built by and for people who drive.',
    body: async () => {
      const stats = await fetchJson('/stats/site');
      if (!stats) return '<p>Upcoming car events, member garages, and community forums.</p>';
      return `<p>${esc(stats.events ?? 0)} events · ${esc(stats.threads ?? 0)} threads · ${esc(stats.posts ?? 0)} posts · ${esc(stats.users ?? 0)} members</p>`;
    },
  },
  {
    path: 'events',
    title: 'Events — CarMatch',
    description: 'Upcoming meets, drives and shows near you.',
    h1: 'Events',
    lead: 'Upcoming meets, drives and shows near you.',
    body: async () => {
      const events = await fetchJson('/events');
      const upcoming = (Array.isArray(events) ? events : [])
        .filter((e) => e && e.date && e.date >= new Date().toISOString().slice(0, 10))
        .sort((a, b) => String(a.date).localeCompare(String(b.date)))
        .slice(0, 12);
      return list(upcoming.map((e) => li(`${SITE}/events?event=${e.id}`, e.title || e.name, `${e.date} · ${e.location || ''}`)), 'No upcoming events listed yet.');
    },
  },
  {
    path: 'forums',
    title: 'Forums — CarMatch',
    description: 'Member discussions, builds and event talk.',
    h1: 'Forums',
    lead: 'Member discussions, build logs, and event talk.',
    body: async () => {
      const cats = await fetchJson('/forums/categories');
      const items = (Array.isArray(cats) ? cats : [])
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((c) => li(`${SITE}/forums`, c.name, c.description));
      return list(items, 'Forum categories load in the app.');
    },
  },
  {
    path: 'members',
    title: 'Members — CarMatch',
    description: 'Builders, collectors and event organizers in the community.',
    h1: 'Members',
    lead: 'Builders, collectors and event organizers in the community.',
    body: async () => {
      const dir = await fetchJson('/users/directory?limit=12');
      const members = (dir && dir.data) || [];
      return list(members.map((m) => li(`${SITE}/u/${m.username}`, m.name || m.username, [m.location?.city, m.location?.state].filter(Boolean).join(', '))), 'Member directory loads in the app.');
    },
  },
  {
    path: 'businesses',
    title: 'Shops — CarMatch',
    description: 'Find automotive businesses near you.',
    h1: 'Shops',
    lead: 'Automotive businesses: repair, detailing, parts and more.',
    body: async () => {
      const res = await fetchJson('/businesses?limit=12');
      const shops = (res && res.data) || (Array.isArray(res) ? res : []);
      return list(shops.slice(0, 12).map((b) => li(`${SITE}/businesses`, b.businessName || b.name, [b.category, b.city, b.state].filter(Boolean).join(' · '))), 'Business directory loads in the app.');
    },
  },
  {
    path: 'marketplace',
    title: 'Marketplace — CarMatch',
    description: 'Parts, cars, tools and services from members.',
    h1: 'Marketplace',
    lead: 'Parts, cars, tools and services from members.',
    body: async () => {
      const res = await fetchJson('/marketplace?limit=12');
      const listings = (res && res.data) || (Array.isArray(res) ? res : []);
      return list(listings.slice(0, 12).map((l) => li(`${SITE}/marketplace?listing=${l.id}`, l.title, [l.price != null ? `$${l.price}` : null, l.location?.city, l.location?.state].filter(Boolean).join(' · '))), 'Listings load in the app.');
    },
  },
  {
    path: 'clubs',
    title: 'Clubs — CarMatch',
    description: 'Member-run car clubs — find your crew or start your own.',
    h1: 'Clubs',
    lead: 'Member-run car clubs — find your crew or start your own.',
    body: async () => {
      const res = await fetchJson('/clubs');
      const items = ((res && res.data) || [])
        .map((c) => li(`${SITE}/clubs?club=${c.id}`, c.name, `${c.memberCount} members · led by ${c.ownerUsername}`));
      return list(items, 'No clubs yet — the first one is yours to start.');
    },
  },
  {
    path: 'vehicle-lookup',
    title: 'Vehicle Lookup — CarMatch',
    description: 'Decode a VIN or check factory recalls and specs.',
    h1: 'Vehicle Lookup',
    lead: 'Decode a VIN, check NHTSA recalls, and browse factory details.',
    body: async () => '<p>VIN decoding, recall checks, and factory specs are available in the app.</p>',
  },
  {
    path: 'login',
    title: 'Sign in — CarMatch',
    description: 'Sign in to CarMatch to manage your garage, RSVPs, and messages.',
    h1: 'Sign in',
    lead: 'Access your garage, events, forums, and messages.',
    body: async () => `<p>New here? <a href="${SITE}/signup" style="color:#e8b13c">Create an account</a>.</p>`,
  },
  {
    path: 'signup',
    title: 'Join CarMatch',
    description: 'Create a CarMatch account — build a garage, join events, and connect with drivers.',
    h1: 'Join CarMatch',
    lead: 'Build a garage, RSVP to events, and connect with drivers near you.',
    body: async () => '<p>Free to join. Your garage, your events, your community.</p>',
  },
];

const main = async () => {
  const template = readFileSync(join(BUILD_DIR, 'index.html'), 'utf8');
  let written = 0;
  for (const route of routes) {
    const canonical = route.path ? `${SITE}/${route.path}/` : `${SITE}/`;
    let html = template;
    const setMeta = (pattern, content) => { html = html.replace(pattern, content); };
    setMeta(/<title>[^<]*<\/title>/, `<title>${esc(route.title)}</title>`);
    setMeta(/<meta name="description" content="[^"]*"\s*\/>/, `<meta name="description" content="${esc(route.description)}" />`);
    setMeta(/<link rel="canonical" href="[^"]*"\s*\/>/, `<link rel="canonical" href="${canonical}" />`);
    setMeta(/<meta property="og:title" content="[^"]*"\s*\/>/, `<meta property="og:title" content="${esc(route.title)}" />`);
    setMeta(/<meta property="og:description" content="[^"]*"\s*\/>/, `<meta property="og:description" content="${esc(route.description)}" />`);
    setMeta(/<meta property="og:url" content="[^"]*"\s*\/>/, `<meta property="og:url" content="${canonical}" />`);
    setMeta(/<meta name="twitter:title" content="[^"]*"\s*\/>/, `<meta name="twitter:title" content="${esc(route.title)}" />`);
    setMeta(/<meta name="twitter:description" content="[^"]*"\s*\/>/, `<meta name="twitter:description" content="${esc(route.description)}" />`);
    const inner = await route.body();
    html = html.replace('<div id="root"></div>', `<div id="root">${shell(route.h1, route.lead, inner)}</div>`);
    const outDir = route.path ? join(BUILD_DIR, route.path) : BUILD_DIR;
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'index.html'), html);
    written++;
  }
  console.log(`prerender: wrote ${written} route(s) (api: ${API_BASE})`);
};

main().catch((e) => {
  console.error('prerender failed:', e);
  process.exit(1);
});
