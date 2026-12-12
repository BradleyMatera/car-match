require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cors = require('cors'); // Import cors
const mongoose = require('mongoose');
const fs = require('fs');
const http = require('http');
const https = require('https');
const { randomUUID, createHash } = require('crypto');
const { logger, securityEvent } = require('./logger');
const { createRateLimits } = require('./middleware/rateLimits');
const { ForumThread, ForumPost, ForumCategory, ForumReport } = require('./models/forum');
let UserModel, EventModel, MessageModel; // loaded only when Mongo is configured
let BusinessModel, ReviewModel, MarketplaceModel; // Business Directory + Marketplace models
let DiscoveredEventModel; // SerpAPI-discovered real-world car events (cached)

// Geocode a city+state into lat/lon using OpenStreetMap Nominatim (free, no API key).
// Returns { lat, lon } or null on failure. Rate-limited to 1 req/sec by Nominatim fair-use policy.
const { geocodeLocation, isObjectIdLike } = require('./utils');
const app = express();
// Cloud Run sits behind exactly one Google Front End proxy. Trusting all
// proxies lets clients spoof X-Forwarded-For and bypass IP rate limiting.
app.set('trust proxy', 1);
app.disable('x-powered-by');
const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3001;
const isProduction = process.env.NODE_ENV === 'production';
const ephemeralAllowed = !isProduction || process.env.ALLOW_EPHEMERAL_MODE === 'true';
const devHttpsEnabled = /^true|1|yes$/i.test(String(process.env.DEV_HTTPS || '')) && process.env.NODE_ENV !== 'production';
const parsedDevHttpsPort = parseInt(process.env.DEV_HTTPS_PORT, 10);
const devHttpsPort = Number.isFinite(parsedDevHttpsPort) ? parsedDevHttpsPort : 3443;
const devHttpsCertPath = process.env.DEV_HTTPS_CERT || process.env.SSL_CRT_FILE;
const devHttpsKeyPath = process.env.DEV_HTTPS_KEY || process.env.SSL_KEY_FILE;
// Rate limiting is a critical protection — it cannot be disabled in production.
const disableRateLimiting = /^true|1|yes$/i.test(String(process.env.DISABLE_RATE_LIMIT || '')) && !isProduction;

const { generalLimiter, authLimiter, createSensitiveLimiter } = createRateLimits();
const noopMiddleware = (_req, _res, next) => next();
const useLimiter = (limiter) => (disableRateLimiting ? noopMiddleware : limiter);

const generalLimiterMiddleware = useLimiter(generalLimiter);
const authLimiterMiddleware = useLimiter(authLimiter);
const adminLimiterMiddleware = useLimiter(
  createSensitiveLimiter({
    windowMs: 60 * 60 * 1000,
    max: 20,
    message: 'Too many administrative actions. Please slow down.',
  })
);
const forumWriteLimiter = useLimiter(
  createSensitiveLimiter({
    windowMs: 60 * 60 * 1000,
    max: 80,
    message: 'Too many forum actions from this IP. Please try again later.',
  })
);
const forumModerationLimiter = useLimiter(
  createSensitiveLimiter({
    windowMs: 30 * 60 * 1000,
    max: 40,
    message: 'Too many moderation actions. Please slow down.',
  })
);
const messageWriteLimiter = useLimiter(
  createSensitiveLimiter({
    windowMs: 15 * 60 * 1000,
    max: 120,
    message: 'Too many messages sent from this IP. Please slow down.',
  })
);
const eventWriteLimiter = useLimiter(
  createSensitiveLimiter({
    windowMs: 60 * 60 * 1000,
    max: 40,
    message: 'Too many event actions from this IP. Please wait before trying again.',
  })
);
const rsvpLimiter = useLimiter(
  createSensitiveLimiter({
    windowMs: 10 * 60 * 1000,
    max: 80,
    message: 'Too many RSVP attempts from this IP. Please wait and retry.',
  })
);

// JWT: require secret in non-dev, allow fallback only in development
const JWT_SECRET = process.env.JWT_SECRET;
const TOKEN_VERSION = process.env.TOKEN_VERSION || '1';
// SerpAPI key for Google Events discovery. Injected via Cloud Run --set-secrets from
// GCP Secret Manager. Optional — the /events/refresh-discovered endpoint returns 503
// when unset. See /events/refresh-discovered route for usage and budget notes.
const SERPAPI_KEY = process.env.SERPAPI_KEY;
// Shared secret for GitHub Actions cron to trigger discovered-events refresh
// without needing a JWT. Injected via Cloud Run --set-secrets.
const REFRESH_SECRET = process.env.REFRESH_SECRET;
if (!JWT_SECRET) {
  if (process.env.NODE_ENV !== 'development') {
    logger.fatal('JWT_SECRET is required in production.');
    process.exit(1);
  } else {
    logger.warn('Using insecure development JWT secret');
  }
}

// CORS hardening: allow only configured origins (comma-separated). Allow localhost in dev.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
// Always include GitHub Pages host for this project unless explicitly disabled
const defaultPagesHost = 'https://bradleymatera.github.io';
if (!allowedOrigins.includes(defaultPagesHost)) allowedOrigins.push(defaultPagesHost);

const localhostRegex = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const ghUser = process.env.GITHUB_PAGES_USER && String(process.env.GITHUB_PAGES_USER).trim();
const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) return callback(null, true); // allow curl/postman
    if (allowedOrigins.includes(origin)) return callback(null, true);
    // Allow exact GitHub Pages user if configured
    if (ghUser && origin === `https://${ghUser}.github.io`) return callback(null, true);
    if (process.env.NODE_ENV !== 'production' && localhostRegex.test(origin)) return callback(null, true);
    return callback(new Error('CORS not allowed'), false);
  },
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization'],
  methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
};
app.use(cors(corsOptions));
const devConnectSources = [];
if (process.env.NODE_ENV !== 'production') {
  devConnectSources.push('http://localhost:3000', 'https://localhost:3000');
}
if (devHttpsEnabled) {
  devConnectSources.push(`https://localhost:${devHttpsPort}`);
}
const cspConnectSrc = Array.from(new Set([...allowedOrigins, ...devConnectSources]));

const requestContextMiddleware = (req, res, next) => {
  const requestId = randomUUID();
  req.requestId = requestId;
  const start = process.hrtime.bigint();

  res.on('finish', () => {
    if (req.originalUrl === '/healthz') return;
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    const meta = {
      requestId,
      method: req.method,
      path: req.originalUrl,
      status: res.statusCode,
      durationMs: Number(durationMs.toFixed(2)),
      ip: req.ip,
    };
    if (req.user?.id) meta.userId = String(req.user.id);
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'http';
    logger.log(level, 'Request completed', meta);
    if (res.statusCode === 401 || res.statusCode === 403) {
      securityEvent('Unauthorized request', meta);
    }
  });

  next();
};

app.use(requestContextMiddleware);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "https:", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'", ...cspConnectSrc],
        fontSrc: ["'self'", "https:"],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: [],
      },
    },
  })
);
app.use(express.json({ limit: '4mb' }));
app.use(generalLimiterMiddleware);

// In-memory store for users
// Each user object will now be more detailed as per the new requirements
const users = []; 
const saltRounds = 10;

// In-memory store for messages
const messages = [];

// In-memory store for events
const events = [];

// In-memory fallback stores for Business Directory + Marketplace (used when MongoDB is not connected)
const businesses = [];
const businessReviews = [];
const marketplaceListings = [];

// In-memory store for RSVPs
const rsvps = [];

// --- Forums ---
const forumCategories = [
  { id: 'cat1', name: 'General Discussion', description: 'Talk about anything cars.' },
  { id: 'cat2', name: 'Builds & Projects', description: 'Share your build logs and progress.' },
  { id: 'cat3', name: 'Events & Meetups', description: 'Plan or recap community events.' },
  { id: 'cat4', name: 'Tech & Tuning', description: 'Ask questions, share tips, tuning talk.' },
];

const escapeRegExp = require('./utils/escapeRegExp');

// Strip sensitive fields (password hash, etc.) from a user object before returning it to clients.
// Handles both Mongoose lean() docs and plain in-memory user objects.
const SENSITIVE_USER_KEYS = ['password'];
const sanitizeUser = (user) => {
  if (!user || typeof user !== 'object') return user;
  const cleaned = { ...user };
  for (const key of SENSITIVE_USER_KEYS) delete cleaned[key];
  return cleaned;
};

app.get('/', (req, res) => {
  res.send('Hello from the Car Match backend!');
});

// Simple health and readiness endpoint for Render/monitoring
const healthHandler = (_req, res) => {
  const readyState = mongoose.connection?.readyState ?? 0; // 0=disconnected,1=connected,2=connecting,3=disconnecting
  res.json({
    status: 'ok',
    env: process.env.NODE_ENV || 'development',
    db: {
      configured: Boolean(process.env.MONGODB_URI),
      readyState,
      connected: readyState === 1,
    },
  });
};
app.get('/healthz', healthHandler);
// Cloud Run's Google Front End reserves the exact path `/healthz` and intercepts it
// with its own 404 before user traffic reaches the container. `/health` is not reserved
// and is the path used by keep-warm pingers and monitoring.
app.get('/health', healthHandler);

// Geo coordinates for known cities (used by seed data)
const CITY_GEO = {
  'Los Angeles': { lat: 34.0522, lon: -118.2437 },
  'San Francisco': { lat: 37.7749, lon: -122.4194 },
  'San Diego': { lat: 32.7157, lon: -117.1611 },
  'Chicago': { lat: 41.8781, lon: -87.6298 },
  'Milwaukee': { lat: 43.0389, lon: -87.9065 },
  'Madison': { lat: 43.0731, lon: -89.4012 },
  'Rockford': { lat: 42.2711, lon: -89.0940 },
  'Davis': { lat: 42.0575, lon: -89.4237 },
  'Freeport': { lat: 42.2967, lon: -89.6212 },
  'Galena': { lat: 42.4164, lon: -90.4290 },
  'Dubuque': { lat: 42.5006, lon: -90.6646 },
  'Cedar Rapids': { lat: 41.9778, lon: -91.6656 },
  'Aurora': { lat: 41.7606, lon: -88.3201 },
  'Naperville': { lat: 41.7508, lon: -88.1535 },
  'Indianapolis': { lat: 39.7684, lon: -86.1581 },
  'Detroit': { lat: 42.3314, lon: -83.0458 },
  'St. Louis': { lat: 38.6270, lon: -90.1994 },
  'Minneapolis': { lat: 44.9778, lon: -93.2650 },
};

// Seed demo users with rich, realistic data so the app "feels real".
// Demo accounts — including the 'demo' admin — must NEVER exist in production.
// They only seed when not in production, or when SEED_DEMO_DATA=true is set
// explicitly for a throwaway demo environment.
const seedDemoData = () => {
  if (users.length > 0) return; // already seeded
  try {
    const demoUsers = [
      {
        username: 'demo', password: 'password123', name: 'Bradley Matera', displayTag: 'Demo',
        gender: 'male', city: 'Davis', state: 'IL',
        email: 'demo@carmatch.app',
        biography: 'Founder of CarMatch and lifelong car enthusiast. Started this community to connect drivers across the Midwest. Currently restoring a 1968 Mustang Fastback and tracking a 2023 GR Corolla. Always down to talk cars, meet up at shows, or help with build advice.',
        carInterests: ['Muscle Cars', 'JDM', 'Track Days', 'Restoration', 'Drag Racing', 'Car Shows'],
        profileImage: '',
        premiumStatus: false,
        developerOverride: true,
        role: 'admin',
        cars: [
          { id: 1, name: 'The Project', make: 'Ford', model: 'Mustang Fastback', year: 1968, description: 'Numbers-matching 289 V8 with a C4 auto trans. Frame-off restoration in progress — about 60% done. Original Wimbledon White, adding a subtle modern suspension upgrade while keeping the classic look.', photos: [] },
          { id: 2, name: 'Daily Driver', make: 'Toyota', model: 'GR Corolla Circuit Edition', year: 2023, description: 'Intake, cat-back exhaust, and E85 tune. 320whp on the dyno. Track day weapon that still gets 28 mpg on the highway. Heavy white with red accents.', photos: [] },
        ],
        preferences: {
          notifications: { messagesEmail: true, forumRepliesEmail: true, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'dark', textSize: 'normal' },
          connections: { instagram: '@carmatch.app', twitter: '@carmatchapp', website: 'https://bradleymatera.github.io/car-match/' },
        },
      },
      {
        username: 'jane', password: 'password123', name: 'Jane Smith', displayTag: 'JSpeed',
        gender: 'female', city: 'Chicago', state: 'IL',
        email: 'jane@carmatch.app',
        biography: 'Track instructor at Autobahn Country Club and HPDE coach. Been racing for 12 years — started in autocross, moved to time attack, now instructing. Big believer that seat time beats horsepower every time. My GT3 is my third 911 and I will never not own a flat-six.',
        carInterests: ['Track Days', 'Porsche', 'Autocross', 'Time Attack', 'HPDE', 'European'],
        profileImage: '',
        premiumStatus: true,
        developerOverride: false,
        role: 'moderator',
        cars: [
          { id: 1, name: 'Track Weapon', make: 'Porsche', model: '911 GT3', year: 2023, description: 'Spec: 992.1 GT3, 6-speed manual (yes, I chose the stick). Guards Red with black leather. PCS coilovers, Pagid RSL29 pads, Recaro buckets. 1:32.4 at Autobahn full course.', photos: [] },
          { id: 2, name: 'Winter Beater', make: 'Subaru', model: 'WRX', year: 2019, description: 'Base model WRX, 6MT. Winter setup with Blizzaks. It is not fast but it gets me to the track in January.', photos: [] },
        ],
        preferences: {
          notifications: { messagesEmail: true, forumRepliesEmail: true, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'dark', textSize: 'normal' },
          connections: { instagram: '@jspeed_racing', twitter: '@janesmith', website: '' },
        },
      },
      {
        username: 'mike', password: 'password123', name: 'Mike Davis', displayTag: 'MDrives',
        gender: 'male', city: 'Milwaukee', state: 'WI',
        email: 'mike@carmatch.app',
        biography: 'Diesel truck guy turned JDM convert. Started with a lifted F-250, then drove my buddy\'s STI and never looked back. Now building an EJ255 swapped GC8 Impreza coupe in my two-car garage. Welding, fabrication, and questionable wiring are my specialties.',
        carInterests: ['JDM', 'Subaru', 'Engine Swaps', 'Fabrication', 'Rally', 'Drift'],
        profileImage: '',
        premiumStatus: false,
        developerOverride: false,
        role: 'user',
        cars: [
          { id: 1, name: 'GC8 Swap Project', make: 'Subaru', model: 'Impreza Coupe', year: 1998, description: 'EJ255 from a 2008 WRX, 5-speed manual, R180 rear diff. Full weld-in roll cage, coilovers, two-tone paint (WRC blue and white). About 80% done — just need to finish wiring and interior.', photos: [] },
          { id: 2, name: 'The Tow Rig', make: 'Ford', model: 'F-250 Super Duty', year: 2014, description: '6.7 Power Stroke, deleted, tuned, straight piped. Hauls the Impreza to track days and pulls my buddy\'s drift car too. 200k miles and still going strong.', photos: [] },
        ],
        preferences: {
          notifications: { messagesEmail: true, forumRepliesEmail: false, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'system', textSize: 'normal' },
          connections: { instagram: '@mdrives_garage', twitter: '', website: '' },
        },
      },
      {
        username: 'tony', password: 'password123', name: 'Tony Reyes', displayTag: 'TReyes',
        gender: 'male', city: 'Rockford', state: 'IL',
        email: 'tony@carmatch.app',
        biography: 'Third-generation mechanic — my grandpa opened Reyes Auto Repair in 1962 and I took over in 2015. I work on everything but my passion is American muscle from the 60s and 70s. Currently own a numbers-matching 1970 Chevelle SS 396 and a 1965 GTO project.',
        carInterests: ['Muscle Cars', 'Classic Restoration', 'American V8', 'Car Shows', 'Drag Racing', 'Mechanic'],
        profileImage: '',
        premiumStatus: true,
        developerOverride: false,
        role: 'user',
        cars: [
          { id: 1, name: 'Big Block', make: 'Chevrolet', model: 'Chevelle SS 396', year: 1970, description: 'Numbers-matching L78 396/375hp, M22 rock crusher 4-speed, 3.73 Posi. Cortez Silver with black stripes. Show-quality restoration completed in 2021. Best of Show at Rockford Autofest 2022.', photos: [] },
          { id: 2, name: 'The Goat Project', make: 'Pontiac', model: 'GTO', year: 1965, description: '389 Tri-Power, 4-speed, basket case when I bought it for $4k. Slowly restoring it in the shop between customer cars. Maybe 2 years out from done.', photos: [] },
        ],
        preferences: {
          notifications: { messagesEmail: true, forumRepliesEmail: true, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'light', textSize: 'large' },
          connections: { instagram: '@reyesauto_rockford', twitter: '', website: 'https://reyesautorepair.com' },
        },
      },
      {
        username: 'sarah', password: 'password123', name: 'Sarah Chen', displayTag: 'SChen',
        gender: 'female', city: 'Madison', state: 'WI',
        email: 'sarah@carmatch.app',
        biography: 'Automotive photographer and content creator. I shoot for a few local dealerships and magazines, but my real love is grassroots car meets and track days. Currently building an E36 M3 track car with my boyfriend — first time doing a full build and documenting everything on YouTube.',
        carInterests: ['BMW', 'Track Days', 'Car Photography', 'E36', 'European', 'Content Creation'],
        profileImage: '',
        premiumStatus: false,
        developerOverride: false,
        role: 'user',
        cars: [
          { id: 1, name: 'Track Build', make: 'BMW', model: 'M3', year: 1997, description: 'E36 M3, S52 with Schrick cams, coilovers, big brakes, half-cage, Recaro Pole Positions. Dakar Yellow. Purpose-built for HPDE and time attack. 245whp on the dyno.', photos: [] },
          { id: 2, name: 'Camera Hauler', make: 'Volkswagen', model: 'Golf GTI', year: 2020, description: 'MK7.5 GTI, 6-speed. APR Stage 1, intake, and coilovers. Daily driver and gear hauler. Surprisingly quick and practical.', photos: [] },
        ],
        preferences: {
          notifications: { messagesEmail: true, forumRepliesEmail: true, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'dark', textSize: 'normal' },
          connections: { instagram: '@sarahchenphoto', twitter: '@sarahchenphoto', website: 'https://sarahchenphoto.com' },
        },
      },
      {
        username: 'derek', password: 'password123', name: 'Derek Johnson', displayTag: 'DJett',
        gender: 'male', city: 'Indianapolis', state: 'IN',
        email: 'derek@carmatch.app',
        biography: 'Drag racer through and through. Grew up at Muncie Dragway watching my dad run a 1969 Dart. Now I campaign a 2015 Mustang GT with a ProCharger in the 10-second index. Best pass: 10.43 at 131 mph. Looking to break into the 9s next season with a built bottom end.',
        carInterests: ['Drag Racing', 'Mustang', 'Forced Induction', 'American V8', 'Track Days', 'Engine Building'],
        profileImage: '',
        premiumStatus: false,
        developerOverride: false,
        role: 'user',
        cars: [
          { id: 1, name: 'Ten-Second Toy', make: 'Ford', model: 'Mustang GT', year: 2015, description: '5.0 Coyote with ProCharger D1SC, 10psi, ID1300 injectors, BAP, JLT intake, long tubes, off-road X-pipe, Magnaflow Competition. MT82-D4 trans, 4.10 gears, Mickey Thompson ET Street R. 10.43 @ 131 on pump gas.', photos: [] },
          { id: 2, name: 'Trailer Queen Hauler', make: 'Chevrolet', model: 'Silverado 2500HD', year: 2018, description: '6.0 LQ4, tow rig for the Mustang. Nothing fancy but it gets the job done. 130k miles of reliable hauling.', photos: [] },
        ],
        preferences: {
          notifications: { messagesEmail: false, forumRepliesEmail: true, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'dark', textSize: 'normal' },
          connections: { instagram: '@djett_racing', twitter: '', website: '' },
        },
      },
      {
        username: 'maria', password: 'password123', name: 'Maria Gonzalez', displayTag: 'MGonz',
        gender: 'female', city: 'Aurora', state: 'IL',
        email: 'maria@carmatch.app',
        biography: 'JDM all the way. My first car was a 1992 Civic Si and I never stopped loving Hondas. Currently building a K-swap EG hatch for autocross and dailying an FK8 Type R. I can talk about VTEC, camber, and tire pressures for hours. Also a huge fan of the local cars-and-coffee scene.',
        carInterests: ['JDM', 'Honda', 'Autocross', 'K-Swap', 'Cars & Coffee', 'VTEC'],
        profileImage: '',
        premiumStatus: true,
        developerOverride: false,
        role: 'user',
        cars: [
          { id: 1, name: 'K-Swap Hatch', make: 'Honda', model: 'Civic Hatchback Si', year: 1993, description: 'EG hatch with K24A2 swap, RBC intake, SSR headers, K-Tuned exhaust, Hondata FlashPro. 230whp. Coilovers, rear sway, 15x9 RPF1s with 225 RS4s. Autocross build in Street Touring class.', photos: [] },
          { id: 2, name: 'Daily Type R', make: 'Honda', model: 'Civic Type R', year: 2018, description: 'FK8, Championship White. Stock turbo, intake, and FlashPro tune. 320whp. Daily driver that also does track days. Best FWD car ever made, fight me.', photos: [] },
        ],
        preferences: {
          notifications: { messagesEmail: true, forumRepliesEmail: true, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'dark', textSize: 'normal' },
          connections: { instagram: '@mgonz_vtec', twitter: '@maria_gonzalez', website: '' },
        },
      },
      {
        username: 'kevin', password: 'password123', name: 'Kevin O\'Brien', displayTag: 'KOB',
        gender: 'male', city: 'Dubuque', state: 'IA',
        email: 'kevin@carmatch.app',
        biography: 'Truck guy, off-roader, and overland enthusiast. Built my Tacoma over 3 years and now it goes everywhere — Moab, Colorado, the UP. Also have a 1979 Bronco that is my forever project. If it has 4WD and a lift, I want to see it.',
        carInterests: ['Off-Road', 'Trucks', 'Overlanding', 'Toyota', 'Ford Bronco', 'Rock Crawling'],
        profileImage: '',
        premiumStatus: false,
        developerOverride: false,
        role: 'user',
        cars: [
          { id: 1, name: 'Overland Rig', make: 'Toyota', model: 'Tacoma TRD Off-Road', year: 2018, description: '3-inch lift, 33-inch BFG KO2s, C4 bumper, Warn Zeon 10-S, Total Chaos UCAs, skid plates, bed rack with RTT, dual battery, fridge. 80k miles of adventures and counting.', photos: [] },
          { id: 2, name: 'Forever Project', make: 'Ford', model: 'Bronco', year: 1979, description: '351M, C6 auto, 4-inch lift, 35s. Rust repair in progress — floors, rockers, and tailpan. Going to be a trail rig when done, not a show truck.', photos: [] },
        ],
        preferences: {
          notifications: { messagesEmail: true, forumRepliesEmail: false, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'system', textSize: 'large' },
          connections: { instagram: '@kob_overland', twitter: '', website: '' },
        },
      },
      {
        username: 'ashley', password: 'password123', name: 'Ashley Turner', displayTag: 'ATurn',
        gender: 'female', city: 'Naperville', state: 'IL',
        email: 'ashley@carmatch.app',
        biography: 'Newer to the car scene but all in. Started with a stock Mazda3 in 2021, now I have a lowered GR86 with full bolt-ons and I autocross monthly. Love the community aspect — everyone is so welcoming and willing to teach. Hoping to do my first track day this summer.',
        carInterests: ['Autocross', 'Toyota', 'GR86', 'Cars & Coffee', 'European', 'Track Days'],
        profileImage: '',
        premiumStatus: false,
        developerOverride: false,
        role: 'user',
        cars: [
          { id: 1, name: 'Autocross Toy', make: 'Toyota', model: 'GR86', year: 2023, description: 'Intake, cat-back, coilovers, 18x8.5 wheels with 245/40 RE71RS. Lowered 1.5 inches. Running CS class in autocross. Still learning but getting faster every event.', photos: [] },
        ],
        preferences: {
          notifications: { messagesEmail: true, forumRepliesEmail: true, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'dark', textSize: 'normal' },
          connections: { instagram: '@aturn_cars', twitter: '', website: '' },
        },
      },
      {
        username: 'jordan', password: 'password123', name: 'Jordan Bailey', displayTag: 'JBay',
        gender: 'other', city: 'Detroit', state: 'MI',
        email: 'jordan@carmatch.app',
        biography: 'I work at a supplier for the Big Three and I have gasoline in my veins. Grew up in the Motor City, currently daily a Hellcat and weekend a Fox Body Mustang. Big into cars and coffee, Woodward Dream Cruise, and anything with a V8. Also dabble in EV conversions — heresy, I know.',
        carInterests: ['Muscle Cars', 'Mopar', 'Hellcat', 'Fox Body', 'Woodward Cruise', 'EV Conversions'],
        profileImage: '',
        premiumStatus: false,
        developerOverride: false,
        role: 'user',
        cars: [
          { id: 1, name: 'The Hellcat', make: 'Dodge', model: 'Challenger R/T Scat Pack', year: 2020, description: '392 Hemi, 6-speed manual (yes I know the Hellcat is faster, I like the stick). Go Mango orange. Cat-back, intake, and a tune. 485hp at the crank, sounds like thunder.', photos: [] },
          { id: 2, name: 'Fox Body', make: 'Ford', model: 'Mustang LX 5.0', year: 1991, description: '302 HO, T5, 3.73s. Stock-ish with bolt-ons and a cam. Oxford White with pony wheels. My weekend cruiser and Woodward Dream Cruise car.', photos: [] },
        ],
        preferences: {
          notifications: { messagesEmail: true, forumRepliesEmail: true, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'dark', textSize: 'normal' },
          connections: { instagram: '@jbay_motorcity', twitter: '@jordanbailey', website: '' },
        },
      },
    ];
    demoUsers.forEach((u) => {
      const hashed = bcrypt.hashSync(u.password, 10);
      users.push({
        id: users.length + 1,
        username: u.username,
        password: hashed,
        name: u.name,
        displayTag: u.displayTag,
        gender: u.gender,
        email: u.email,
        location: { city: u.city, state: u.state, geoCoordinates: CITY_GEO[u.city] || { lat: 0, lon: 0 } },
        interests: u.carInterests || [], biography: u.biography || '', profileImage: u.profileImage || '', lastLoginTimestamp: null,
        premiumStatus: u.premiumStatus || false,
        developerOverride: u.developerOverride || false,
        role: u.role || 'user',
        cars: u.cars || [],
        preferences: u.preferences || {
          notifications: { messagesEmail: true, forumRepliesEmail: true, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'system', textSize: 'normal' },
          connections: { instagram: '', twitter: '', website: '' },
        },
        activityMetadata: { messageCountToday: 0, lastMessageDate: null },
        tierSpecificHistory: {}, createdAt: new Date().toISOString()
      });
    });

    // No fake/seed events — only real events from SerpAPI discovery
  } catch (e) {
    logger.error('Seed demo data failed', { error: e });
  }
};
const demoDataSeeded = process.env.SEED_DEMO_DATA === 'true' || !isProduction;
if (demoDataSeeded) {
  seedDemoData();
}

const syncInMemoryUsersWithDatabase = async () => {
  if (mongoose.connection.readyState !== 1 || !UserModel) return;
  for (let i = 0; i < users.length; i += 1) {
    const memUser = users[i];
    if (!memUser) continue;
    const loginUsername = memUser.username;
    const query = { username: loginUsername };
    let dbUser = await UserModel.findOne(query);
    if (!dbUser) {
      dbUser = await UserModel.create({
        mockId: String(memUser.id || i + 1),
        username: loginUsername,
        email: memUser.email || `${loginUsername}@example.com`,
        password: memUser.password,
        name: memUser.name,
        displayTag: memUser.displayTag,
        gender: memUser.gender,
        location: memUser.location,
        premiumStatus: memUser.premiumStatus,
        developerOverride: memUser.developerOverride,
        role: memUser.role || 'user',
        activityMetadata: memUser.activityMetadata || { messageCountToday: 0, lastMessageDate: null },
        biography: memUser.biography || '',
        profileImage: memUser.profileImage || '',
        carInterests: memUser.interests || [],
        cars: memUser.cars || [],
        preferences: memUser.preferences || {
          notifications: { messagesEmail: true, forumRepliesEmail: true, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'system', textSize: 'normal' },
          connections: { instagram: '', twitter: '', website: '' },
        },
      });
    } else {
      // Backfill rich seed data (cars, preferences, bio, interests) for existing DB users
      // that were created before the seed data was expanded. Only updates fields that are
      // empty/missing so we never overwrite user-made changes.
      const updates = {};
      if ((!dbUser.biography || dbUser.biography === '') && memUser.biography) updates.biography = memUser.biography;
      if ((!dbUser.carInterests || dbUser.carInterests.length === 0) && memUser.interests?.length) updates.carInterests = memUser.interests;
      if ((!dbUser.cars || dbUser.cars.length === 0) && memUser.cars?.length) updates.cars = memUser.cars;
      if (!dbUser.preferences && memUser.preferences) {
        updates.preferences = memUser.preferences;
      } else if (dbUser.preferences && memUser.preferences) {
        // Backfill individual preference sub-fields that are missing or empty
        const dbConn = dbUser.preferences.connections || {};
        const memConn = memUser.preferences.connections || {};
        if (!dbConn.instagram && !dbConn.twitter && !dbConn.website && (memConn.instagram || memConn.twitter || memConn.website)) {
          updates['preferences.connections'] = memConn;
        }
      }
      if ((!dbUser.email || dbUser.email === `${loginUsername}@example.com`) && memUser.email) updates.email = memUser.email;
      // Backfill name if it's still the generic "Demo User" placeholder
      if (dbUser.name === 'Demo User' && memUser.name && memUser.name !== 'Demo User') updates.name = memUser.name;
      if (Object.keys(updates).length > 0) {
        await UserModel.updateOne({ _id: dbUser._id }, { $set: updates });
        dbUser = await UserModel.findOne(query);
      }
    }
    const canonicalId = dbUser._id.toString();
    users[i] = {
      ...memUser,
      id: canonicalId,
      password: dbUser.password,
      premiumStatus: !!dbUser.premiumStatus,
      developerOverride: !!dbUser.developerOverride,
      role: dbUser.role || memUser.role || 'user',
      activityMetadata: dbUser.activityMetadata || memUser.activityMetadata || { messageCountToday: 0, lastMessageDate: null },
      tierSpecificHistory: dbUser.tierSpecificHistory || memUser.tierSpecificHistory || {},
      cars: dbUser.cars || memUser.cars || [],
      preferences: dbUser.preferences || memUser.preferences || {},
      biography: dbUser.biography || memUser.biography || '',
      profileImage: dbUser.profileImage || memUser.profileImage || '',
      interests: dbUser.carInterests || memUser.interests || [],
      email: dbUser.email || memUser.email || '',
    };
  }
  const userByUsername = new Map(users.map(u => [u.username, u]));
  events.forEach((event) => {
    if (event.createdByUsername && userByUsername.has(event.createdByUsername)) {
      event.createdByUserId = userByUsername.get(event.createdByUsername).id;
    }
  });
};

// MongoDB connection (optional but recommended for persistence)
const MONGODB_URI = process.env.MONGODB_URI;
// Production requires durable storage. Without it, accounts, messages, events
// and listings silently vanish on every instance restart or scale event.
// ALLOW_EPHEMERAL_MODE=true is the explicit opt-out for throwaway demos.
if (isProduction && !MONGODB_URI && !ephemeralAllowed) {
  logger.fatal('MONGODB_URI is required in production. Set ALLOW_EPHEMERAL_MODE=true only for throwaway demo deploys.');
  process.exit(1);
}
// Gate for state-changing routes: in production, writes must hit MongoDB.
// In dev (or explicit ephemeral mode) the in-memory stores remain usable.
const writesAllowed = () => mongoose.connection.readyState === 1 || ephemeralAllowed;
const requireWritableStore = (_req, res, next) => {
  if (!writesAllowed()) {
    return res.status(503).json({ message: 'Storage temporarily unavailable. Please try again later.' });
  }
  next();
};
if (MONGODB_URI) {
  mongoose
    .connect(MONGODB_URI, { serverSelectionTimeoutMS: 5000 })
    .then(async () => {
      logger.info('Connected to MongoDB', {
        host: mongoose.connection.host,
        db: mongoose.connection.name,
        env: process.env.NODE_ENV || 'development',
      });
      if (!isProduction) {
        logger.warn('Non-production process connected to a real MongoDB — writes WILL hit this database', {
          host: mongoose.connection.host,
          db: mongoose.connection.name,
        });
      }
      // Load additional models now that a connection exists
      UserModel = require('./models/user');
      EventModel = require('./models/event');
      MessageModel = require('./models/message');
      ({ BusinessModel, ReviewModel, MarketplaceModel } = require('./models/business'));
      ({ DiscoveredEventModel } = require('./models/discoveredEvent'));
      // Seed demo forum threads if none
      const count = await ForumThread.countDocuments();
      if (count === 0) {
        await ForumThread.create([
          { categoryId: 'cat1', title: 'Welcome to CarMatch Forums!', authorUsername: 'car_lover', createdAt: new Date(), lastPostAt: new Date(), replies: 0 },
          { categoryId: 'cat2', title: '1968 Mustang Fastback Restoration Log', authorUsername: 'car_lover', createdAt: new Date(), lastPostAt: new Date(), replies: 0 },
        ]);
      }
      // Seed dynamic forum categories if none exist
      try {
        const catCount = await ForumCategory.countDocuments();
        if (catCount === 0) {
          await ForumCategory.create(forumCategories.map((c, i) => ({
            id: c.id, name: c.name, description: c.description, order: i,
          })));
        }
      } catch (ce) {
        logger.warn('Forum category seed warning', { error: ce });
      }
      // Ensure events collection exists; if empty, leave seeding to a dedicated script
      await EventModel.init().catch(()=>{});
      await MessageModel.init().catch(()=>{});
      await UserModel.init().catch(()=>{});
      await syncInMemoryUsersWithDatabase().catch(e => logger.warn('syncInMemoryUsersWithDatabase failed', { error: e?.message || e }));

      // Delete all fake/seeded events — only keep real discovered events
      try {
        const fakeEvents = await EventModel.find({ tags: { $nin: ['discovered'] } }).lean();
        if (fakeEvents.length > 0) {
          // Delete associated forum threads and posts for fake events
          const fakeThreadIds = fakeEvents.filter(e => e.threadId).map(e => e.threadId);
          if (fakeThreadIds.length > 0) {
            await ForumPost.deleteMany({ threadId: { $in: fakeThreadIds } });
            await ForumThread.deleteMany({ _id: { $in: fakeThreadIds } });
          }
          await EventModel.deleteMany({ tags: { $nin: ['discovered'] } });
          // Also remove from in-memory cache
          for (let i = events.length - 1; i >= 0; i--) {
            if (!events[i].tags || !events[i].tags.includes('discovered')) {
              events.splice(i, 1);
            }
          }
          logger.info('Deleted fake/seeded events', { count: fakeEvents.length });
        }
      } catch (fe) {
        logger.warn('Fake event cleanup warning', { error: fe });
      }

      // Ensure every remaining (real) event has a forum thread under Events & Meetups (cat3)
      try {
        const evs = await EventModel.find({ $or: [ { threadId: { $exists: false } }, { threadId: null } ] }).lean();
        for (const e of evs) {
          const title = e.name || e.title || 'Event';
          const thread = await ForumThread.create({ categoryId: 'cat3', title, authorId: e.createdByUserId, authorUsername: e.createdByUsername });
          await EventModel.updateOne({ _id: e._id }, { $set: { threadId: thread._id } });
        }
        // Clean up orphaned threads in cat3 that no longer have a matching event
        const allEventThreadIds = (await EventModel.find({ threadId: { $exists: true } }).lean()).map(e => e.threadId.toString());
        const cat3Threads = await ForumThread.find({ categoryId: 'cat3' }).lean();
        const orphanedThreads = cat3Threads.filter(t => !allEventThreadIds.includes(t._id.toString()));
        if (orphanedThreads.length > 0) {
          const orphanIds = orphanedThreads.map(t => t._id);
          await ForumPost.deleteMany({ threadId: { $in: orphanIds } });
          await ForumThread.deleteMany({ _id: { $in: orphanIds } });
          logger.info('Deleted orphaned event threads', { count: orphanedThreads.length });
        }
      } catch (se) {
        logger.warn('Event-thread sync warning', { error: se });
      }

      // Delete all fake/seeded businesses — only keep real discovered businesses
      try {
        const fakeBusinesses = await BusinessModel.find({ tags: { $nin: ['discovered'] } }).lean();
        if (fakeBusinesses.length > 0) {
          const fakeIds = fakeBusinesses.map(b => b._id);
          await ReviewModel.deleteMany({ businessId: { $in: fakeIds } });
          await BusinessModel.deleteMany({ tags: { $nin: ['discovered'] } });
          logger.info('Deleted fake/seeded businesses', { count: fakeBusinesses.length });
        }
      } catch (be) {
        logger.warn('Fake business cleanup warning', { error: be });
      }
    })
    .catch(err => {
      logger.error('MongoDB connection failed', { error: err });
    });
} else {
  logger.warn('MONGODB_URI not set; forums will not persist across restarts.');
}

// --- Maintenance: backfill helpers ---
async function backfillEventsUsers({ dryRun = false } = {}) {
  if (mongoose.connection.readyState !== 1 || !EventModel || !UserModel) {
    throw new Error('Database not connected or models unavailable');
  }
  const byId = new Map();
  const byUsername = new Map();
  const users = await UserModel.find({}, { username: 1 }).lean();
  users.forEach(u => { byId.set(String(u._id), u); if (u.username) byUsername.set(String(u.username), u); });

  const events = await EventModel.find({}).lean();
  let updated = 0; let rsvpFixed = 0;
  for (const e of events) {
    const set = {}; const pushOps = {};
    // createdByUserId / createdByUsername
    let ownerId = e.createdByUserId != null ? String(e.createdByUserId) : null;
    let ownerUser = ownerId ? byId.get(ownerId) : null;
    if (!ownerUser && e.organizerId) { ownerId = String(e.organizerId); ownerUser = byId.get(ownerId); }
    if (!ownerUser && e.createdByUsername) { ownerUser = byUsername.get(String(e.createdByUsername)); ownerId = ownerUser ? String(ownerUser._id) : ownerId; }
    if (!ownerUser && e.organizerUsername) { ownerUser = byUsername.get(String(e.organizerUsername)); ownerId = ownerUser ? String(ownerUser._id) : ownerId; }
    // If still missing, pick a stable fallback (first user) to satisfy invariant
    if (!ownerUser && users[0]) { ownerUser = users[0]; ownerId = String(ownerUser._id); }
    if (ownerUser) {
      if (String(e.createdByUserId || '') !== ownerId) set.createdByUserId = new mongoose.Types.ObjectId(ownerId);
      if ((e.createdByUsername || '') !== String(ownerUser.username || '')) set.createdByUsername = ownerUser.username || undefined;
    }

    // Normalize event id field (keep numeric id if present, else ensure .id mirrors string _id for frontend)
    if (e.id == null && e._id) set.id = e.id || undefined; // leave as-is to avoid collisions

    // Normalize RSVP list to user _id strings
    const newRsvps = [];
    const orig = Array.isArray(e.rsvps) ? e.rsvps : [];
    for (const v of orig) {
      let uid = null;
      if (v == null) continue;
      if (typeof v === 'object' && v.userId) uid = String(v.userId);
      else if (typeof v === 'string') uid = v;
      else if (typeof v === 'number') uid = String(v);
      // map username/mockId to _id if needed
      if (uid && !byId.has(uid)) {
        const maybeUser = byUsername.get(uid);
        if (maybeUser) uid = String(maybeUser._id);
      }
      if (uid && byId.has(uid)) newRsvps.push(uid);
    }
    const needRsvpUpdate = JSON.stringify(newRsvps) !== JSON.stringify(orig);
    if (needRsvpUpdate) {
      set.rsvps = newRsvps.map((uid) => new mongoose.Types.ObjectId(uid));
      rsvpFixed++;
    }

    if (Array.isArray(e.comments)) {
      const updatedComments = e.comments.map((comment) => {
        const mappedUserId = comment.userId ? String(comment.userId) : comment.user ? String(comment.user) : null;
        let normalizedUserId = mappedUserId;
        if (mappedUserId && !byId.has(mappedUserId)) {
          const maybeUser = byUsername.get(mappedUserId);
          if (maybeUser) normalizedUserId = String(maybeUser._id);
        }
        return {
          ...comment,
          userId: normalizedUserId ? new mongoose.Types.ObjectId(normalizedUserId) : comment.userId,
        };
      });
      set.comments = updatedComments;
    }

    if (Object.keys(set).length) {
      updated++;
      if (!dryRun) await EventModel.updateOne({ _id: e._id }, { $set: set });
    }
  }
  return { eventsChecked: events.length, eventsUpdated: updated, rsvpsNormalized: rsvpFixed };
}

// Admin endpoint: run backfill (requires developerOverride on user)
app.post('/admin/backfill-events-users', adminLimiterMiddleware, authenticateToken, async (req, res) => {
  try {
    if (!req.user?.developerOverride) return res.status(403).json({ message: 'Forbidden' });
    const result = await backfillEventsUsers({ dryRun: Boolean(req.query.dry) });
    res.json({ ok: true, ...result });
  } catch (e) {
    logger.error('Backfill events/users failed', { error: e, requestId: req.requestId, userId: req.user?.id });
    res.status(500).json({ message: e.message || 'Backfill failed' });
  }
});

// Forums API + /stats/site — extracted to ./routes/forums.js.
app.use('/', require('./routes/forums')({ authenticateToken, requireWritableStore, forumWriteLimiter, forumModerationLimiter, events, forumCategories, getEventModel: () => EventModel }));
const REGISTRATION_RULES = {
  username: { min: 3, max: 254 },
  password: { min: 8, max: 128 },
  name: { max: 100 },
  displayTag: { pattern: /^[a-zA-Z0-9_]{3,15}$/ },
  email: { pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  state: { pattern: /^[A-Z]{2}$/ },
  gender: { allowed: ['male', 'female', 'other', 'prefer_not_to_say'] },
};

const validateRegistration = ({ username, password, name, displayTag, gender, city, state, email }) => {
  if (!username || !password || !name || !displayTag || !gender || !city || !state) {
    return 'Username, password, name, displayTag, gender, city, and state are required';
  }
  const u = String(username);
  if (u.length < REGISTRATION_RULES.username.min || u.length > REGISTRATION_RULES.username.max) {
    return 'Username must be between 3 and 254 characters';
  }
  if (u.includes('@') && !REGISTRATION_RULES.email.pattern.test(u)) {
    return 'Invalid email address';
  }
  const pw = String(password);
  if (pw.length < REGISTRATION_RULES.password.min || pw.length > REGISTRATION_RULES.password.max) {
    return 'Password must be between 8 and 128 characters';
  }
  if (String(name).length > REGISTRATION_RULES.name.max) return 'Name is too long';
  if (!REGISTRATION_RULES.displayTag.pattern.test(String(displayTag))) {
    return 'Display tag must be 3-15 characters: letters, numbers, and underscores only';
  }
  if (!REGISTRATION_RULES.gender.allowed.includes(String(gender))) return 'Invalid gender option';
  if (!REGISTRATION_RULES.state.pattern.test(String(state).toUpperCase())) return 'State must be a 2-letter abbreviation';
  if (email && !REGISTRATION_RULES.email.pattern.test(String(email))) return 'Invalid email address';
  return null;
};

// User registration endpoint
app.post('/register', authLimiterMiddleware, requireWritableStore, async (req, res) => {
  try {
    const { 
      username, 
      password, 
      name, 
      displayTag, 
      gender, 
      city, 
      state,
      email: rawEmail,
      bio,
      carInterests,
      profileImage,
    } = req.body;

    const validationError = validateRegistration({ username, password, name, displayTag, gender, city, state, email: rawEmail });
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    // Check if user already exists (in-memory)
    let existingUser = users.find(user => user.username === username || (rawEmail && user.email === rawEmail));
    // Also check Mongo if available
    if (!existingUser && mongoose.connection.readyState === 1 && UserModel) {
      const email = rawEmail || (username.includes('@') ? username : undefined);
      existingUser = await UserModel.findOne({ $or: [ { username }, ...(email?[{ email }]:[]) ] }).lean();
    }
    if (existingUser) {
      return res.status(409).json({ message: 'Username already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, saltRounds);
    const nextInMemoryId = users.length + 1;
    const baseUser = {
      username,
      password: hashedPassword,
      name,
      displayTag,
      gender,
      location: {
        city,
        state,
        geoCoordinates: await geocodeLocation(city, state) || { lat: 0, lon: 0 },
      },
      interests: Array.isArray(carInterests) ? carInterests : [],
      biography: bio || "",
      profileImage: profileImage || "",
      lastLoginTimestamp: null,
      premiumStatus: false,
      developerOverride: false,
      role: 'user',
      activityMetadata: { messageCountToday: 0, lastMessageDate: null },
      tierSpecificHistory: {},
      createdAt: new Date().toISOString(),
    };

    let persistentId = String(nextInMemoryId);
    if (mongoose.connection.readyState === 1 && UserModel) {
      const created = await UserModel.create({
        mockId: String(nextInMemoryId),
        username: baseUser.username,
        email: rawEmail || (username.includes('@') ? username : undefined) || `${baseUser.username}@example.com`,
        password: baseUser.password,
        name: baseUser.name,
        displayTag: baseUser.displayTag,
        gender: baseUser.gender,
        location: baseUser.location,
        premiumStatus: baseUser.premiumStatus,
        developerOverride: baseUser.developerOverride,
        role: baseUser.role,
        activityMetadata: baseUser.activityMetadata,
        biography: baseUser.biography,
        profileImage: baseUser.profileImage,
        carInterests: baseUser.interests,
        cars: [],
        lastLoginTimestamp: null,
        preferences: {
          notifications: { messagesEmail: true, forumRepliesEmail: true, eventRemindersEmail: true },
          privacy: { showProfile: true, showEmail: false, searchable: true },
          display: { theme: 'system', textSize: 'normal' },
          connections: { instagram: '', twitter: '', website: '' },
        },
      });
      persistentId = created._id.toString();
    }

    const newUser = {
      id: persistentId,
      ...baseUser,
    };
    if (mongoose.connection.readyState === 1 && UserModel && mongoose.Types.ObjectId.isValid(persistentId)) {
      newUser._id = new mongoose.Types.ObjectId(persistentId);
    }
    users.push(newUser);

    logger.info('User registered', { requestId: req.requestId, userId: newUser.id, username: newUser.username });
    res.status(201).json({ message: 'User registered successfully', userId: newUser.id });
  } catch (error) {
    logger.error('Registration error', { error, requestId: req.requestId, body: { username: req.body?.username } });
    res.status(500).json({ message: 'Error registering user' });
  }
});

// User login endpoint
app.post('/login', authLimiterMiddleware, async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ message: 'Username and password are required' });
    }

    const loginId = String(username || '').trim();
    let authenticatedUser = null;

    if (mongoose.connection.readyState === 1 && UserModel) {
      const query = loginId.includes('@') ? { email: loginId } : { username: loginId };
      const dbUser = await UserModel.findOne(query).lean();
      if (dbUser) {
        const ok = await bcrypt.compare(password, dbUser.password);
        if (!ok) {
          securityEvent('Login failed (password mismatch)', { username: loginId, requestId: req.requestId, ip: req.ip });
          return res.status(401).json({ message: 'Invalid username or password' });
        }
        authenticatedUser = {
          id: dbUser._id.toString(),
          username: dbUser.username,
          name: dbUser.name || dbUser.username,
          displayTag: dbUser.displayTag || dbUser.username,
          gender: dbUser.gender,
          location: dbUser.location || {},
          interests: dbUser.carInterests || [],
          biography: dbUser.biography || '',
          profileImage: dbUser.profileImage || '',
          cars: dbUser.cars || [],
          preferences: dbUser.preferences || {},
          email: dbUser.email || '',
          lastLoginTimestamp: new Date().toISOString(),
          premiumStatus: !!dbUser.premiumStatus,
          developerOverride: !!dbUser.developerOverride,
          role: dbUser.role || 'user',
          activityMetadata: dbUser.activityMetadata || { messageCountToday: 0, lastMessageDate: null },
          tierSpecificHistory: dbUser.tierSpecificHistory || {},
          createdAt: (dbUser.createdAt instanceof Date ? dbUser.createdAt : new Date()).toISOString(),
        };

        // Persist lastLoginTimestamp to MongoDB
        try {
          await UserModel.updateOne({ _id: dbUser._id }, { $set: { lastLoginTimestamp: authenticatedUser.lastLoginTimestamp } });
        } catch (loginMetaErr) {
          logger.error('Failed to persist lastLoginTimestamp on DB login', { error: loginMetaErr, requestId: req.requestId });
        }

        const idx = users.findIndex(u => u.username === dbUser.username);
        const cachePayload = {
          id: authenticatedUser.id,
          username: authenticatedUser.username,
          password: dbUser.password,
          name: authenticatedUser.name,
          displayTag: authenticatedUser.displayTag,
          gender: authenticatedUser.gender,
          location: authenticatedUser.location,
          interests: authenticatedUser.interests,
          biography: authenticatedUser.biography,
          profileImage: authenticatedUser.profileImage,
          cars: authenticatedUser.cars,
          preferences: authenticatedUser.preferences,
          email: authenticatedUser.email,
          lastLoginTimestamp: authenticatedUser.lastLoginTimestamp,
          premiumStatus: authenticatedUser.premiumStatus,
          developerOverride: authenticatedUser.developerOverride,
          role: authenticatedUser.role,
          activityMetadata: authenticatedUser.activityMetadata,
          tierSpecificHistory: authenticatedUser.tierSpecificHistory,
          createdAt: authenticatedUser.createdAt,
        };
        if (idx > -1) {
          users[idx] = cachePayload;
        } else {
          users.push(cachePayload);
        }
      }
    }

    if (!authenticatedUser) {
      const cachedUser = users.find(u => u.username === loginId || u.email === loginId);
      if (!cachedUser) {
        securityEvent('Login failed (user not found)', { username: loginId, requestId: req.requestId, ip: req.ip });
        return res.status(401).json({ message: 'Invalid username or password' });
      }
      const isMatch = await bcrypt.compare(password, cachedUser.password);
      if (!isMatch) {
        securityEvent('Login failed (password mismatch)', { username: cachedUser.username, requestId: req.requestId, ip: req.ip });
        return res.status(401).json({ message: 'Invalid username or password' });
      }
      const canonicalId = mongoose.Types.ObjectId.isValid(cachedUser.id) ? cachedUser.id : String(cachedUser.id);
      cachedUser.id = canonicalId;
      cachedUser.lastLoginTimestamp = new Date().toISOString();
      // Persist lastLoginTimestamp to MongoDB so it survives restarts
      if (mongoose.connection.readyState === 1 && UserModel) {
        try {
          await UserModel.updateOne({ _id: canonicalId }, { $set: { lastLoginTimestamp: cachedUser.lastLoginTimestamp } });
        } catch (loginMetaErr) {
          logger.error('Failed to persist lastLoginTimestamp', { error: loginMetaErr, requestId: req.requestId });
        }
      }
      authenticatedUser = {
        id: canonicalId,
        username: cachedUser.username,
        name: cachedUser.name,
        displayTag: cachedUser.displayTag,
        gender: cachedUser.gender,
        location: cachedUser.location,
        interests: cachedUser.interests,
        biography: cachedUser.biography,
        profileImage: cachedUser.profileImage,
        cars: cachedUser.cars || [],
        preferences: cachedUser.preferences || {},
        email: cachedUser.email || '',
        lastLoginTimestamp: cachedUser.lastLoginTimestamp,
        premiumStatus: cachedUser.premiumStatus,
        developerOverride: cachedUser.developerOverride,
        role: cachedUser.role || 'user',
        activityMetadata: cachedUser.activityMetadata || { messageCountToday: 0, lastMessageDate: null },
        tierSpecificHistory: cachedUser.tierSpecificHistory || {},
        createdAt: cachedUser.createdAt || new Date().toISOString(),
      };
    }

    const tokenPayload = { 
      userId: String(authenticatedUser.id), 
      username: authenticatedUser.username, 
      premiumStatus: authenticatedUser.premiumStatus,
      developerOverride: authenticatedUser.developerOverride,
      role: authenticatedUser.role || 'user'
    };
    tokenPayload.tokenVersion = TOKEN_VERSION;
    const token = jwt.sign(tokenPayload, JWT_SECRET || 'dev-insecure-secret', { expiresIn: '1h' });

    securityEvent('Login success', { userId: tokenPayload.userId, username: authenticatedUser.username, requestId: req.requestId, ip: req.ip });
    res.json({ 
      token, 
      userId: tokenPayload.userId, 
      username: authenticatedUser.username,
      name: authenticatedUser.name,
      displayTag: authenticatedUser.displayTag,
      premiumStatus: authenticatedUser.premiumStatus,
      developerOverride: authenticatedUser.developerOverride,
      role: authenticatedUser.role || 'user'
    });
  } catch (error) {
    logger.error('Login error', { error, requestId: req.requestId, username: req.body?.username });
    res.status(500).json({ message: 'Error logging in' });
  }
});

// Middleware to verify JWT
async function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

  if (token == null) {
    securityEvent('Missing bearer token', { requestId: req.requestId, path: req.originalUrl, ip: req.ip });
    return res.sendStatus(401); // if there isn't any token
  }

  jwt.verify(token, JWT_SECRET || 'dev-insecure-secret', async (err, decodedPayload) => { 
    if (err) {
      securityEvent('JWT verification error', { error: err.message, requestId: req.requestId, path: req.originalUrl, ip: req.ip });
      return res.sendStatus(403); // if token is no longer valid
    }
    if (decodedPayload && decodedPayload.tokenVersion && decodedPayload.tokenVersion !== TOKEN_VERSION) {
      securityEvent('Token version mismatch', { requestId: req.requestId, tokenVersion: decodedPayload.tokenVersion, expected: TOKEN_VERSION, ip: req.ip });
      return res.status(401).json({ message: 'Token version expired. Please re-login.' });
    }
    // Resolve the authoritative user record. When MongoDB is connected it is
    // checked FIRST — the in-memory array is only a cache and can hold stale
    // privilege flags (role, developerOverride, premiumStatus) after an admin
    // action or a restart; in-memory is the source of truth in dev/demo mode.
    const payloadUserId = decodedPayload.userId ? String(decodedPayload.userId) : null;
    let fullUser = null;
    if (mongoose.connection.readyState === 1 && UserModel) {
      const orClauses = [];
      if (payloadUserId && mongoose.Types.ObjectId.isValid(payloadUserId)) {
        orClauses.push({ _id: new mongoose.Types.ObjectId(payloadUserId) });
      }
      if (decodedPayload.username) {
        orClauses.push({ username: decodedPayload.username });
      }
      const dbUser = orClauses.length ? await UserModel.findOne({ $or: orClauses }).lean() : null;
      if (dbUser) {
        fullUser = {
          id: dbUser._id.toString(),
          username: dbUser.username,
          premiumStatus: !!dbUser.premiumStatus,
          developerOverride: !!dbUser.developerOverride,
          role: dbUser.role || 'user',
          activityMetadata: dbUser.activityMetadata || { messageCountToday: 0, lastMessageDate: null },
          location: dbUser.location || {},
          gender: dbUser.gender || 'other',
          name: dbUser.name || dbUser.username
        };
        const idx = users.findIndex(u => u.username === dbUser.username);
        const cachePayload = {
          id: fullUser.id,
          username: dbUser.username,
          password: dbUser.password,
          name: dbUser.name || dbUser.username,
          displayTag: dbUser.displayTag || dbUser.username,
          gender: dbUser.gender,
          location: dbUser.location || {},
          interests: dbUser.carInterests || [],
          biography: dbUser.biography || '',
          profileImage: dbUser.profileImage || '',
          cars: dbUser.cars || [],
          preferences: dbUser.preferences || {},
          email: dbUser.email || '',
          lastLoginTimestamp: dbUser.lastLoginTimestamp || null,
          premiumStatus: !!dbUser.premiumStatus,
          developerOverride: !!dbUser.developerOverride,
          role: dbUser.role || 'user',
          activityMetadata: dbUser.activityMetadata || { messageCountToday: 0, lastMessageDate: null },
          tierSpecificHistory: dbUser.tierSpecificHistory || {},
          createdAt: (dbUser.createdAt instanceof Date ? dbUser.createdAt : new Date()).toISOString(),
        };
        if (idx > -1) users[idx] = cachePayload; else users.push(cachePayload);
      }
    }
    // Fall back to the in-memory store only when the DB didn't produce a user.
    if (!fullUser && ephemeralAllowed) {
      fullUser = users.find(u => String(u.id) === payloadUserId || u.username === decodedPayload.username);
    }
    if (!fullUser) {
      securityEvent('Authenticated user not found', { requestId: req.requestId, userId: decodedPayload.userId, username: decodedPayload.username });
      return res.sendStatus(401);
    }
    const canonicalId = fullUser.id ? String(fullUser.id) : payloadUserId;
    req.user = {
      ...fullUser,
      id: canonicalId,
      role: fullUser.role || decodedPayload.role || 'user',
    };
    next(); // proceed to the protected route
  });
}

// Endpoint to simulate upgrading a user to premium
app.put('/users/:userId/upgrade-to-premium', authenticateToken, requireWritableStore, async (req, res) => {
  // In a real app, only an admin or a payment success callback would hit this.
  // For simulation, any authenticated user can call this on THEMSELVES if they are an admin, or if it's for dev testing.
  // For simplicity here, we'll allow an admin (or dev override user) to upgrade anyone.
  // Or a user to upgrade themselves.
  
  const targetUserId = String(req.params.userId);
  const actingUser = req.user; // User performing the action

  // Self-upgrade is allowed (premium is a simulated tier — no payments yet).
  // Upgrading OTHER users is admin-only; premium status alone grants nothing.
  const actingIsAdmin = actingUser.role === 'admin' || actingUser.developerOverride;
  if (String(actingUser.id || actingUser.userId) !== targetUserId && !actingIsAdmin) {
      return res.status(403).json({ message: "Forbidden: You can only upgrade yourself." });
  }

  const userToUpgrade = users.find(u => String(u.id) === targetUserId);
  if (!userToUpgrade) {
    return res.status(404).json({ message: 'User to upgrade not found' });
  }

  userToUpgrade.premiumStatus = true;
  // Persist premium upgrade to MongoDB when available
  try {
    if (mongoose.connection.readyState === 1 && UserModel) {
      await UserModel.updateOne({ _id: targetUserId }, { $set: { premiumStatus: true } });
    }
  } catch (dbErr) {
    logger.error('Premium upgrade DB persist error', { error: dbErr, requestId: req.requestId, targetUserId });
  }
  securityEvent('User upgraded to premium', {
    requestId: req.requestId,
    targetUserId,
    actingUserId: actingUser.id,
    actingUsername: actingUser.username,
  });
  res.json({ message: `User ${userToUpgrade.username} is now premium. Please re-login to update JWT if needed.`, user: sanitizeUser(userToUpgrade) });
});

// Endpoint to toggle developer override for a user
app.put('/users/:userId/toggle-dev-override', authenticateToken, requireWritableStore, async (req, res) => {
  // Similar authorization logic as above, typically admin-only
  const targetUserId = String(req.params.userId);
  const actingUser = req.user;

  // developerOverride grants admin-equivalent powers across the API, so it may
  // only ever be granted by an existing admin — never self-granted.
  if (!(actingUser.developerOverride || actingUser.role === 'admin')) {
      return res.status(403).json({ message: "Forbidden: Admin or developer access required." });
  }
  // Prevent privilege escalation chains: an admin may not toggle their own
  // override flag (it is either already set, or removing it is meaningless).
  if (String(actingUser.id || actingUser.userId) === targetUserId) {
      return res.status(400).json({ message: "Cannot modify your own developer override." });
  }

  const userToToggle = users.find(u => String(u.id) === targetUserId);
  if (!userToToggle) {
    return res.status(404).json({ message: 'User to toggle not found' });
  }

  userToToggle.developerOverride = !userToToggle.developerOverride;
  const newValue = userToToggle.developerOverride;
  // Persist dev override toggle to MongoDB when available
  try {
    if (mongoose.connection.readyState === 1 && UserModel) {
      await UserModel.updateOne({ _id: targetUserId }, { $set: { developerOverride: newValue } });
    }
  } catch (dbErr) {
    logger.error('Dev override DB persist error', { error: dbErr, requestId: req.requestId, targetUserId });
  }
  securityEvent('Developer override toggled', {
    requestId: req.requestId,
    targetUserId,
    actingUserId: actingUser.id,
    actingUsername: actingUser.username,
    newValue,
  });
  res.json({ message: `User ${userToToggle.username} developer override is now ${newValue}. Please re-login to update JWT.`, user: sanitizeUser(userToToggle) });
});

// Assign role (admin/moderator) endpoint
app.put('/admin/users/:userId/role', authenticateToken, requireWritableStore, async (req, res) => {
  try {
    if (!(req.user.developerOverride || req.user.role === 'admin')) {
      return res.status(403).json({ message: 'Forbidden: Admin or developer access required.' });
    }

    const targetUserId = String(req.params.userId);
    const { role } = req.body || {};
    const allowedRoles = ['user', 'moderator', 'admin'];
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ message: 'Invalid role specified.' });
    }

    const memIdx = users.findIndex(u => String(u.id) === targetUserId || String(u._id || u.id) === targetUserId);
    if (memIdx > -1) {
      users[memIdx] = { ...users[memIdx], role };
    }

    if (mongoose.connection.readyState === 1 && UserModel) {
      await UserModel.updateOne({ _id: targetUserId }, { $set: { role } });
    }

    securityEvent('User role updated', {
      requestId: req.requestId,
      targetUserId,
      actingUserId: req.user.id,
      actingUsername: req.user.username,
      newRole: role,
    });

    res.json({ ok: true, userId: targetUserId, role });
  } catch (error) {
    logger.error('Assign role error', { error, requestId: req.requestId, targetUserId: req.params.userId });
    res.status(500).json({ message: 'Error assigning role' });
  }
});


// Example protected route
app.get('/protected', authenticateToken, (req, res) => {
  res.json({
    message: 'This is a protected route',
    user: {
      id: req.user.id,
      username: req.user.username,
      premium: req.user.premiumStatus,
      devOverride: req.user.developerOverride,
      role: req.user.role || 'user',
    },
  });
});

// Get current user (normalized) with preferences
app.get('/users/me', authenticateToken, async (req, res) => {
  try {
    let user = req.user;
    if (mongoose.connection.readyState === 1 && UserModel) {
      const dbUser = await UserModel.findOne({ _id: req.user.id }).lean();
      if (dbUser) user = { ...user, ...dbUser, id: dbUser._id.toString() };
    }
    res.json({ user: sanitizeUser(user) });
  } catch (e) {
    res.status(500).json({ message: 'Error fetching user' });
  }
});

// Update user profile/settings
app.patch('/users/:userId', authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const userId = String(req.params.userId);
    const acting = String(req.user.id || req.user.userId);
    if (acting !== userId && !req.user.developerOverride) return res.status(403).json({ message: 'Forbidden' });

    // Whitelist fields
    const b = req.body || {};
    const set = {};
    const allow = ['name','displayTag','gender','biography','profileImage'];
    allow.forEach(k => { if (b[k] !== undefined) set[k] = b[k]; });
    if (b.carInterests) set.carInterests = Array.isArray(b.carInterests) ? b.carInterests : [];
    if (b.cars) set.cars = Array.isArray(b.cars) ? b.cars : [];
    if (b.location) {
      set.location = { ...req.user.location, ...b.location };
    }
    if (b.preferences) {
      const p = b.preferences;
      if (p.notifications) set['preferences.notifications'] = p.notifications;
      if (p.privacy) set['preferences.privacy'] = p.privacy;
      if (p.display) set['preferences.display'] = p.display;
      if (p.connections) set['preferences.connections'] = p.connections;
    }

    // Update in-memory if exists
    const memIdx = users.findIndex(u => String(u.id) === userId);
    if (memIdx > -1) {
      const { ['preferences.notifications']: n, ['preferences.privacy']: pv, ['preferences.display']: d, ['preferences.connections']: c, ...flat } = set;
      users[memIdx] = { ...users[memIdx], ...flat, preferences: {
        ...(users[memIdx].preferences || {}),
        ...(n !== undefined ? { notifications: n } : {}),
        ...(pv !== undefined ? { privacy: pv } : {}),
        ...(d !== undefined ? { display: d } : {}),
        ...(c !== undefined ? { connections: c } : {}),
      } };
    }
    // Update Mongo if connected
    let updated;
    if (mongoose.connection.readyState === 1 && UserModel) {
      await UserModel.updateOne({ _id: userId }, { $set: set });
      updated = await UserModel.findById(userId).lean();
    }
    const responseUser = updated ? { ...updated, id: updated._id.toString() } : users[memIdx] || { id: userId, ...set };
    securityEvent('User profile updated', { requestId: req.requestId, userId, actingUserId: acting });
    res.json({ ok: true, user: sanitizeUser(responseUser) });
  } catch (e) {
    logger.error('Update user error', { error: e, requestId: req.requestId, params: { userId } });
    res.status(500).json({ message: 'Error updating user' });
  }
});

// Delete account (danger zone)
app.delete('/users/:userId', authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const userId = String(req.params.userId);
    const acting = String(req.user.id || req.user.userId);
    if (acting !== userId && !req.user.developerOverride) return res.status(403).json({ message: 'Forbidden' });
    // Remove from memory
    const idx = users.findIndex(u => String(u.id) === userId);
    if (idx > -1) users.splice(idx, 1);
    // Remove from DB
    if (mongoose.connection.readyState === 1 && UserModel) await UserModel.deleteOne({ _id: userId });
    securityEvent('User account deleted', { requestId: req.requestId, userId, actingUserId: acting });
    res.json({ ok: true });
  } catch (e) {
    logger.error('Delete user error', { error: e, requestId: req.requestId, params: { userId } });
    res.status(500).json({ message: 'Error deleting user' });
  }
});

// Change own password (self only — verifies current password first)
app.post('/users/:userId/password', authLimiterMiddleware, authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const userId = String(req.params.userId);
    const acting = String(req.user.id || req.user.userId);
    if (acting !== userId) return res.status(403).json({ message: 'Forbidden' });

    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: 'currentPassword and newPassword are required' });
    }
    const pw = String(newPassword);
    if (pw.length < REGISTRATION_RULES.password.min || pw.length > REGISTRATION_RULES.password.max) {
      return res.status(400).json({ message: 'Password must be between 8 and 128 characters' });
    }
    if (pw === String(currentPassword)) {
      return res.status(400).json({ message: 'New password must differ from the current password' });
    }

    let existingHash = null;
    let dbDoc = null;
    if (mongoose.connection.readyState === 1 && UserModel) {
      dbDoc = await UserModel.findById(userId);
      if (!dbDoc) return res.status(404).json({ message: 'User not found' });
      existingHash = dbDoc.password;
    } else {
      const mem = users.find(u => String(u.id) === userId);
      if (!mem) return res.status(404).json({ message: 'User not found' });
      existingHash = mem.password;
    }

    const ok = await bcrypt.compare(String(currentPassword), existingHash);
    if (!ok) {
      securityEvent('Password change rejected (bad current password)', { requestId: req.requestId, userId, ip: req.ip });
      return res.status(403).json({ message: 'Current password is incorrect' });
    }

    const hash = await bcrypt.hash(pw, saltRounds);
    if (dbDoc) {
      dbDoc.password = hash;
      await dbDoc.save();
    }
    const mem = users.find(u => String(u.id) === userId);
    if (mem) mem.password = hash;

    securityEvent('Password changed', { requestId: req.requestId, userId, ip: req.ip });
    res.json({ ok: true, message: 'Password updated' });
  } catch (e) {
    logger.error('Change password error', { error: e, requestId: req.requestId, params: { userId: req.params.userId } });
    res.status(500).json({ message: 'Error changing password' });
  }
});

// Message sending endpoint
app.post('/messages', messageWriteLimiter, authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const { recipientUsername, text } = req.body;
    // req.user.username is the sender's username from the JWT
    const senderUsername = req.user.username; 

    if (!recipientUsername || !text) {
      return res.status(400).json({ message: 'Recipient username and text are required' });
    }

    let recipientUser = users.find(user => user.username === recipientUsername);
    if (!recipientUser && mongoose.connection.readyState === 1 && UserModel) {
      const dbUser = await UserModel.findOne({ username: recipientUsername }).lean();
      if (dbUser) {
        recipientUser = { id: dbUser._id.toString(), username: dbUser.username, premiumStatus: !!dbUser.premiumStatus, developerOverride: !!dbUser.developerOverride };
      }
    }
    if (!recipientUser) return res.status(404).json({ message: 'Recipient not found' });

    // req.user is now the full sender object from authenticateToken
    const senderUser = req.user; 

    // Premium Logic for sending messages
    // Effective premium status considers both actual premium and dev override
    const isSenderEffectivelyPremium = senderUser.premiumStatus || senderUser.developerOverride;
    const dailyMessageLimit = 5; // Example limit for free users

    // Reset daily count if it's a new day
    const today = new Date().toISOString().split('T')[0];
    if (senderUser.activityMetadata.lastMessageDate !== today) {
      senderUser.activityMetadata.messageCountToday = 0;
      senderUser.activityMetadata.lastMessageDate = today;
    }

    if (!isSenderEffectivelyPremium && senderUser.activityMetadata.messageCountToday >= dailyMessageLimit) {
      return res.status(403).json({ 
        message: `Free users are limited to ${dailyMessageLimit} new messages per day. Upgrade to premium for unlimited messaging.`,
        action: "upgradeRequired" // For frontend to trigger paywall UI
      });
    }
    
    // Reply Gating: Free user cannot reply to premium-initiated messages
    // This requires checking if the message is a reply and the original sender's status.
    // For now, we'll focus on the daily limit and message blurring.
    // A more complex implementation would check `req.body.replyToMessageId`

    const isRecipientEffectivelyPremium = recipientUser.premiumStatus || recipientUser.developerOverride;

    const newMessage = {
      id: messages.length + 1,
      senderId: senderUser.id,
      senderUsername: senderUsername,
      senderEffectivePremiumStatus: isSenderEffectivelyPremium, 
      recipientId: recipientUser.id,
      recipientUsername: recipientUsername,
      recipientEffectivePremiumStatus: isRecipientEffectivelyPremium,
      text,
      timestamp: new Date().toISOString(),
      read: false,
      category: 'Inbox', // Default category, can be adjusted by recipient's view
      systemMessage: false, // Flag for system messages
      // replyEligibility, expiration can be added
    };
    messages.push(newMessage);

    if (mongoose.connection.readyState === 1 && MessageModel) {
      await MessageModel.create(newMessage);
    }

    if (!isSenderEffectivelyPremium) {
      senderUser.activityMetadata.messageCountToday += 1;
      // Persist activity metadata to MongoDB so daily limits survive restarts
      if (mongoose.connection.readyState === 1 && UserModel) {
        try {
          await UserModel.updateOne(
            { _id: senderUser.id },
            { $set: {
              'activityMetadata.messageCountToday': senderUser.activityMetadata.messageCountToday,
              'activityMetadata.lastMessageDate': senderUser.activityMetadata.lastMessageDate,
            } }
          );
        } catch (metaErr) {
          logger.error('Failed to persist activityMetadata', { error: metaErr, requestId: req.requestId });
        }
      }
    }

    securityEvent('Direct message sent', {
      requestId: req.requestId,
      fromUserId: senderUser.id,
      toUserId: recipientUser.id,
      toUsername: recipientUser.username,
    });
    logger.debug('Message queue size', { count: messages.length });
    res.status(201).json({ message: 'Message sent successfully', data: newMessage });
  } catch (error) {
    logger.error('Send message error', { error, requestId: req.requestId, recipient: req.body?.recipientUsername });
    res.status(500).json({ message: 'Error sending message' });
  }
});

// Helper function to calculate distance between two geo-coordinates (Haversine formula)
function getDistanceInMiles(lat1, lon1, lat2, lon2) {
  const R = 3959; // Radius of the Earth in miles
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// --- Helpers: Events ---
const toObjectId = (value) => {
  if (value == null) return null;
  const str = String(value);
  return mongoose.Types.ObjectId.isValid(str) ? new mongoose.Types.ObjectId(str) : null;
};

const computeNextEventId = async () => {
  let nextId = events.length + 1;
  if (mongoose.connection.readyState === 1 && EventModel) {
    try {
      const latest = await EventModel.findOne({}).sort({ id: -1 }).lean();
      if (latest && typeof latest.id !== 'undefined') {
        const numeric = Number(latest.id);
        if (!Number.isNaN(numeric)) {
          nextId = numeric + 1;
        } else {
          nextId = Date.now();
        }
      } else {
        nextId = Math.max(nextId, 1);
      }
    } catch (e) {
      logger.warn('Unable to compute next event id from Mongo', { error: e });
      nextId = Math.max(nextId, Date.now());
    }
  }
  return nextId;
};

const syncEventCache = (normalizedEvent) => {
  if (!normalizedEvent || typeof normalizedEvent.id === 'undefined') return;
  const key = String(normalizedEvent.id);
  const index = events.findIndex((e) => String(e.id) === key);
  if (index > -1) {
    events[index] = {
      ...events[index],
      ...normalizedEvent,
    };
  } else {
    events.push({ ...normalizedEvent });
  }
};
async function findEventByParam(eventIdParam) {
  // Prefer persistent DB if available
  const n = Number(eventIdParam);
  if (!Number.isNaN(n) && mongoose.connection.readyState === 1 && EventModel) {
    let doc = await EventModel.findOne({ id: n });
    if (!doc) {
      doc = await EventModel.findOne({ id: String(eventIdParam) });
    }
    if (doc) return { ev: doc, source: 'db' };
  }
  if (mongoose.connection.readyState === 1 && EventModel && isObjectIdLike(eventIdParam)) {
    const doc = await EventModel.findById(eventIdParam);
    if (doc) return { ev: doc, source: 'db' };
  }
  // Fallback to in-memory
  if (!Number.isNaN(n) && ephemeralAllowed) {
    const evMem = events.find(e => e.id === n);
    if (evMem) return { ev: evMem, source: 'mem' };
  }
  return { ev: null, source: null };
}

function normalizeEventRecord(raw) {
  if (!raw) return null;
  const doc = raw.toObject ? raw.toObject() : raw;
  const normalizedRsvps = Array.isArray(doc.rsvps)
    ? doc.rsvps.map((entry) => (entry && entry.toString ? entry.toString() : String(entry)))
    : [];
  const normalizedComments = Array.isArray(doc.comments)
    ? doc.comments.map((comment) => ({
        ...comment,
        userId: comment?.userId ? comment.userId.toString() : undefined,
      }))
    : [];

  const createdByUserId = doc.createdByUserId ? doc.createdByUserId.toString() : undefined;

  return {
    id: doc.id != null ? String(doc.id) : doc._id ? doc._id.toString() : undefined,
    title: doc.title || doc.name,
    name: doc.name || doc.title,
    date: doc.date,
    location: doc.location,
    description: doc.description,
    image: doc.image,
    thumbnail: doc.thumbnail,
    schedule: doc.schedule || [],
    comments: normalizedComments,
    rsvps: normalizedRsvps,
    rsvpCount: normalizedRsvps.length,
    createdByUserId,
    createdByUsername: doc.createdByUsername,
    tags: doc.tags || [],
    threadId: doc.threadId,
  };
}

// Mark a message as read or unread
app.patch('/messages/:messageId/read', authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const messageId = req.params.messageId;
    const readStatus = Boolean(req.body.read);
    const userId = String(req.user.id || req.user.userId);

    // Update in-memory if present — only the recipient may toggle read state;
    // a sender flipping it would inject unread badges into someone's inbox.
    const memIdx = messages.findIndex(m => String(m.id) === messageId || String(m._id) === messageId);
    if (memIdx !== -1) {
      if (messages[memIdx].recipientId !== userId) {
        return res.status(403).json({ message: 'Forbidden' });
      }
      messages[memIdx].read = readStatus;
    }

    // Update in MongoDB if connected
    if (mongoose.connection.readyState === 1 && MessageModel) {
      const msg = await MessageModel.findById(messageId);
      if (!msg) return res.status(404).json({ message: 'Message not found' });
      if (String(msg.recipientId) !== userId) {
        return res.status(403).json({ message: 'Forbidden' });
      }
      msg.read = readStatus;
      await msg.save();
    }

    res.json({ ok: true, read: readStatus });
  } catch (e) {
    logger.error('Mark message read error', { error: e, requestId: req.requestId });
    res.status(500).json({ message: 'Error updating message' });
  }
});

// Inbox endpoint to fetch messages for the logged-in user
app.get('/messages/inbox', authenticateToken, async (req, res) => {
  try {
    const loggedInUser = req.user; 
    const isUserEffectivelyPremium = loggedInUser.premiumStatus || loggedInUser.developerOverride;

    let allUserRelatedMessages = [];
    if (mongoose.connection.readyState === 1 && MessageModel) {
      allUserRelatedMessages = await MessageModel.find({ $or: [ { recipientId: loggedInUser.id }, { senderId: loggedInUser.id } ] }).lean();
    } else {
      allUserRelatedMessages = messages.filter(msg => msg.recipientId === loggedInUser.id || msg.senderId === loggedInUser.id);
    }

    // Apply premium visibility rules and categorize messages
    let processedMessages = [];
    for (const msg of allUserRelatedMessages) {
      let displayMessage = { ...msg }; // Create a copy to modify for display

      // Determine effective premium status of the other party in the conversation
      const otherPartyIsPremium = (msg.senderId === loggedInUser.id) ? msg.recipientEffectivePremiumStatus : msg.senderEffectivePremiumStatus;

      displayMessage.category = 'Inbox'; // Default
      if (msg.senderId === loggedInUser.id) {
        displayMessage.category = 'Sent';
      } else if (msg.recipientId === loggedInUser.id && !msg.read) {
        displayMessage.category = 'Unread'; // Also Inbox, but specifically unread
      }


      // Rule: Free users see blurred/truncated content from premium members if they are the recipient
      if (msg.recipientId === loggedInUser.id && !isUserEffectivelyPremium && otherPartyIsPremium) {
        displayMessage.text = msg.text.substring(0, 20) + "... (Upgrade to premium to read full message)";
        displayMessage.category = 'Locked'; 
        displayMessage.isLocked = true; // Flag for UI
      } else {
        displayMessage.isLocked = false;
      }
      
      // Mark as read if recipient is viewing and it's unread (persisting the change)
      if (msg.recipientId === loggedInUser.id && !msg.read) {
        const originalMessageIndex = messages.findIndex(m => m.id === msg.id);
        if (originalMessageIndex !== -1) messages[originalMessageIndex].read = true;
        if (mongoose.connection.readyState === 1 && MessageModel && msg._id) {
          await MessageModel.updateOne({ _id: msg._id }, { $set: { read: true } });
        }
        displayMessage.read = true; // Reflect in the copy being sent
      }
      processedMessages.push(displayMessage);
    }
    
    // Filtering by category query parameter
    const queryCategory = req.query.category;
    const filterGender = req.query.filterGender; // e.g., ?filterGender=male
    const filterRadius = req.query.filterRadius ? parseInt(req.query.filterRadius, 10) : null; // e.g., ?filterRadius=10 (in miles)

    if (queryCategory) {
      // Category filtering logic (as before)
      switch (queryCategory.toLowerCase()) {
        case 'inbox': 
          processedMessages = processedMessages.filter(msg => msg.recipientId === loggedInUser.id);
          break;
        case 'unread':
          processedMessages = processedMessages.filter(msg => msg.recipientId === loggedInUser.id && !msg.read && !msg.isLocked);
          break;
        case 'sent':
          processedMessages = processedMessages.filter(msg => msg.senderId === loggedInUser.id);
          break;
        case 'locked': 
          processedMessages = processedMessages.filter(msg => msg.recipientId === loggedInUser.id && msg.isLocked);
          break;
        default:
          break;
      }
    }

    // Apply premium filters only if the user is effectively premium
    if (isUserEffectivelyPremium) {
      // Cache for sender details looked up from DB (avoids repeated queries)
      const senderDetailCache = new Map();
      const getSenderDetails = async (senderId) => {
        const key = String(senderId);
        if (senderDetailCache.has(key)) return senderDetailCache.get(key);
        // Try in-memory first
        let sender = users.find(u => String(u.id) === key);
        if (!sender && mongoose.connection.readyState === 1 && UserModel) {
          // Fall back to DB when sender isn't in the in-memory array
          try {
            const dbSender = await UserModel.findById(key).lean();
            if (dbSender) {
              sender = {
                id: dbSender._id ? dbSender._id.toString() : key,
                gender: dbSender.gender,
                location: dbSender.location,
              };
            }
          } catch (dbErr) {
            logger.warn('Sender DB lookup failed', { error: dbErr, requestId: req.requestId, senderId: key });
          }
        }
        senderDetailCache.set(key, sender || null);
        return sender || null;
      };

      if (filterGender) {
        const keepIds = new Set();
        for (const msg of processedMessages) {
          const sender = await getSenderDetails(msg.senderId);
          if (sender && sender.gender && String(sender.gender).toLowerCase() === String(filterGender).toLowerCase()) {
            keepIds.add(msg.id);
          }
        }
        processedMessages = processedMessages.filter(msg => keepIds.has(msg.id));
      }

      if (filterRadius && loggedInUser.location && loggedInUser.location.geoCoordinates) {
        const userLat = loggedInUser.location.geoCoordinates.lat;
        const userLon = loggedInUser.location.geoCoordinates.lon;
        
        const keepIds = new Set();
        for (const msg of processedMessages) {
          const sender = await getSenderDetails(msg.senderId);
          if (sender && sender.location && sender.location.geoCoordinates) {
            const senderLat = sender.location.geoCoordinates.lat;
            const senderLon = sender.location.geoCoordinates.lon;
            const distance = getDistanceInMiles(userLat, userLon, senderLat, senderLon);
            if (distance <= filterRadius) keepIds.add(msg.id);
          }
          // Don't include if sender location is missing
        }
        processedMessages = processedMessages.filter(msg => keepIds.has(msg.id));
      }
    } else {
      // Optionally, if a non-premium user tries to use these filters, inform them.
      if (filterGender || filterRadius) {
         // Could add a header or a field in the response indicating filters were ignored.
         // For now, filters are silently ignored for non-premium.
      }
    }

    // Sort messages by timestamp, newest first (or by proximity if requested and premium)
    const sortBy = req.query.sortBy;
    if (isUserEffectivelyPremium && sortBy === 'proximity' && loggedInUser.location && loggedInUser.location.geoCoordinates) {
        const userLat = loggedInUser.location.geoCoordinates.lat;
        const userLon = loggedInUser.location.geoCoordinates.lon;
        // Cache sender details for sort (avoids repeated queries)
        const sortSenderCache = new Map();
        const getSortSender = async (senderId) => {
          const key = String(senderId);
          if (sortSenderCache.has(key)) return sortSenderCache.get(key);
          let sender = users.find(u => String(u.id) === key);
          if (!sender && mongoose.connection.readyState === 1 && UserModel) {
            try {
              const dbSender = await UserModel.findById(key).lean();
              if (dbSender) {
                sender = {
                  id: dbSender._id ? dbSender._id.toString() : key,
                  location: dbSender.location,
                };
              }
            } catch (dbErr) {
              logger.warn('Sender DB lookup (sort) failed', { error: dbErr, requestId: req.requestId, senderId: key });
            }
          }
          sortSenderCache.set(key, sender || null);
          return sender || null;
        };
        // Pre-fetch senders for all messages to sort synchronously
        const senderMap = new Map();
        for (const msg of processedMessages) {
          const s = await getSortSender(msg.senderId);
          senderMap.set(String(msg.senderId), s);
        }
        processedMessages.sort((a, b) => {
            const senderA = senderMap.get(String(a.senderId));
            const senderB = senderMap.get(String(b.senderId));
            if (senderA && senderA.location && senderA.location.geoCoordinates && senderB && senderB.location && senderB.location.geoCoordinates) {
                const distA = getDistanceInMiles(userLat, userLon, senderA.location.geoCoordinates.lat, senderA.location.geoCoordinates.lon);
                const distB = getDistanceInMiles(userLat, userLon, senderB.location.geoCoordinates.lat, senderB.location.geoCoordinates.lon);
                return distA - distB;
            }
            return 0; // Default if location data is missing for sorting
        });
    } else {
        processedMessages.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)); // Default sort
    }
    
    res.json(processedMessages);
  } catch (error) {
    logger.error('Inbox error', { error: error, requestId: req.requestId });
    res.status(500).json({ message: 'Error fetching messages' });
  }
});

// Event creation endpoint
app.post('/events', eventWriteLimiter, authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const { name, description, date, location, image, thumbnail, schedule = [], tags = [] } = req.body;
    const creatorRawId = req.user.id || req.user.userId;
    const ownerObjectId = toObjectId(creatorRawId);
    if (mongoose.connection.readyState === 1 && EventModel && !ownerObjectId) {
      return res.status(400).json({ message: 'Authenticated user is missing a persistent identifier' });
    }
    const createdByUserId = ownerObjectId ? ownerObjectId.toString() : String(creatorRawId);
    const createdByUsername = req.user.username;

    if (!name || !description || !date || !location) {
      return res.status(400).json({ message: 'Name, description, date, and location are required for an event' });
    }

    const nextId = await computeNextEventId();
    const newEvent = {
      id: nextId,
      name,
      title: name,
      description,
      date,
      location,
      image,
      thumbnail,
      schedule,
      tags,
      createdByUserId,
      createdByUsername,
      rsvps: [],
      comments: [],
    };
    const existingIdx = events.findIndex((e) => String(e.id) === String(nextId));
    if (existingIdx > -1) events.splice(existingIdx, 1);
    events.push({ ...newEvent });
    let saved = newEvent;
    if (mongoose.connection.readyState === 1 && EventModel) {
      saved = await EventModel.create({
        id: nextId,
        name,
        title: name,
        description,
        date,
        location,
        image,
        thumbnail,
        schedule,
        tags,
        createdByUserId: ownerObjectId,
        createdByUsername,
        rsvps: [],
        comments: [],
      });
      // Auto-create forum thread for event under Events & Meetups (cat3)
      try {
        const thread = await ForumThread.create({ categoryId: 'cat3', title: name, authorId: createdByUserId, authorUsername: createdByUsername });
        await EventModel.updateOne({ _id: saved._id }, { $set: { threadId: thread._id } });
        saved.threadId = thread._id;
        // Introductory forum post
        const intro = `Event: ${name}\nDate: ${date}\nLocation: ${newEvent.location}\n\n${newEvent.description || ''}`;
        await ForumPost.create({ threadId: thread._id, authorId: createdByUserId, authorUsername: createdByUsername, body: intro });
      } catch (e) {
        logger.warn('Auto thread create failed', { error: e, requestId: req.requestId, eventId: saved?._id || newEvent.id });
      }
    }
    const normalized = normalizeEventRecord(saved);
    syncEventCache(normalized);
    securityEvent('Event created', { requestId: req.requestId, eventId: normalized?.id, createdByUserId });
    res.status(201).json({ message: 'Event created successfully', data: normalized });
  } catch (error) {
    logger.error('Create event error', { error, requestId: req.requestId });
    res.status(500).json({ message: 'Error creating event' });
  }
});

// RSVP to an event endpoint
app.post('/events/:eventId/rsvp', rsvpLimiter, authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const eventIdParam = req.params.eventId;
    const rsvpUserId = String(req.user.id || req.user.userId);
    const rsvpObjectId = toObjectId(rsvpUserId);
    if (mongoose.connection.readyState === 1 && EventModel && !rsvpObjectId) {
      return res.status(400).json({ message: 'Authenticated user is missing a persistent identifier' });
    }
    const { ev, source } = await findEventByParam(eventIdParam);
    if (!ev) return res.status(404).json({ message: 'Event not found' });

    if (source === 'db' && mongoose.connection.readyState === 1 && EventModel) {
      const ownerId = ev.createdByUserId ? ev.createdByUserId.toString() : undefined;
      if (ownerId && ownerId === rsvpUserId) {
        return res.status(409).json({ message: 'Organizers are automatically listed for their event.' });
      }

      const hasRsvp = Array.isArray(ev.rsvps) && ev.rsvps.map((r) => r?.toString?.() || String(r)).includes(rsvpUserId);
      if (hasRsvp) {
        return res.status(409).json({ message: 'Already RSVPed to this event' });
      }

      await EventModel.updateOne({ _id: ev._id }, { $addToSet: { rsvps: rsvpObjectId } });
      const updated = await EventModel.findById(ev._id).lean();
      securityEvent('Event RSVP added', {
        requestId: req.requestId,
        eventId: updated?._id?.toString() || eventIdParam,
        userId: rsvpUserId,
      });
      return res.status(201).json({ message: 'RSVP successful', data: normalizeEventRecord(updated) });
    }

    // Fallback in-memory operation
    const event = ev;
    if (!event) return res.status(404).json({ message: 'Event not found' });
    if (Array.isArray(event.rsvps) && event.rsvps.includes(rsvpUserId)) {
      return res.status(409).json({ message: 'Already RSVPed to this event' });
    }
    event.rsvps = Array.isArray(event.rsvps) ? [...event.rsvps, rsvpUserId] : [rsvpUserId];
    rsvps.push({ id: rsvps.length + 1, eventId: event.id, userId: rsvpUserId, timestamp: new Date().toISOString() });
    return res.status(201).json({ message: 'RSVP successful', data: event });
  } catch (error) {
    logger.error('RSVP error', { error, requestId: req.requestId, eventId: req.params.eventId });
    res.status(500).json({ message: 'Error RSVPing to event' });
  }
});

// Cancel RSVP (toggle off)
app.delete('/events/:eventId/rsvp', authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const eventIdParam = req.params.eventId;
    const rsvpUserId = String(req.user.id || req.user.userId);
    const rsvpObjectId = toObjectId(rsvpUserId);
    if (mongoose.connection.readyState === 1 && EventModel && !rsvpObjectId) {
      return res.status(400).json({ message: 'Authenticated user is missing a persistent identifier' });
    }
    const { ev, source } = await findEventByParam(eventIdParam);
    if (!ev) return res.status(404).json({ message: 'Event not found' });

    if (source === 'db' && mongoose.connection.readyState === 1 && EventModel) {
      await EventModel.updateOne({ _id: ev._id }, { $pull: { rsvps: rsvpObjectId } });
      const updated = await EventModel.findById(ev._id).lean();
      securityEvent('Event RSVP removed', {
        requestId: req.requestId,
        eventId: updated?._id?.toString() || eventIdParam,
        userId: rsvpUserId,
      });
      return res.json({ message: 'RSVP removed', data: normalizeEventRecord(updated) });
    }

    const event = ev;
    if (!event) return res.status(404).json({ message: 'Event not found' });
    if (Array.isArray(event.rsvps)) {
      event.rsvps = event.rsvps.filter((v) => String(v) !== rsvpUserId);
    }
    const index = rsvps.findIndex((entry) => String(entry.eventId) === String(event.id) && String(entry.userId) === rsvpUserId);
    if (index > -1) rsvps.splice(index, 1);
    return res.json({ message: 'RSVP removed', data: event });
  } catch (error) {
    logger.error('Cancel RSVP error', { error, requestId: req.requestId, eventId: req.params.eventId });
    res.status(500).json({ message: 'Error cancelling RSVP' });
  }
});

// Get all events endpoint
app.get('/events', async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1 && EventModel) {
      const docs = await EventModel.find({}).lean();
      const items = docs.map(normalizeEventRecord);
      return res.json(items);
    }
    res.json(events.map(normalizeEventRecord));
  } catch (error) {
    logger.error('Get events error', { error, requestId: req.requestId });
    res.status(500).json({ message: 'Error fetching events' });
  }
});

// SerpAPI refresh pipeline (events + businesses discovery) — ./refresh/index.js.
const {
  eventsRefreshTrigger, eventsRefreshStatus,
  businessesRefreshTrigger, businessesRefreshStatus,
} = require('./refresh')({ computeNextEventId, normalizeEventRecord, events });

// Get single event (by numeric id or ObjectId)
// Refresh job status — registered before the :eventId param route.
app.get('/events/refresh-status', eventsRefreshStatus);

app.get('/events/:eventId', async (req, res) => {
  try {
    const { ev, source } = await findEventByParam(req.params.eventId);
    if (!ev) return res.status(404).json({ message: 'Event not found' });
    const payload = normalizeEventRecord(ev);
    res.json(payload);
  } catch (e) {
    logger.error('Get event error', { error: e, requestId: req.requestId, eventId: req.params.eventId });
    res.status(500).json({ message: 'Error fetching event' });
  }
});

// Ensure an event has a linked forum thread; create if missing, return normalized event
app.post('/events/:eventId/ensure-thread', eventWriteLimiter, requireWritableStore, async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1 || !EventModel) return res.status(503).json({ message: 'Database not available' });
    const { ev, source } = await findEventByParam(req.params.eventId);
    if (!ev || source !== 'db') return res.status(404).json({ message: 'Event not found' });
    const doc = await EventModel.findById(ev._id);
    if (!doc.threadId) {
      const title = doc.name || doc.title || 'Event';
      const thread = await ForumThread.create({ categoryId: 'cat3', title, authorId: doc.createdByUserId, authorUsername: doc.createdByUsername });
      doc.threadId = thread._id;
      await doc.save();
      // Post intro
      try {
        const intro = `Event: ${title}\nDate: ${doc.date}\nLocation: ${doc.location}\n\n${doc.description || ''}`;
        await ForumPost.create({ threadId: thread._id, authorId: doc.createdByUserId, authorUsername: doc.createdByUsername, body: intro });
      } catch (e) {
        logger.warn('Intro post failed', { error: e, requestId: req.requestId, eventId: req.params.eventId });
      }
    }
    return res.json(normalizeEventRecord(doc));
  } catch (e) {
    logger.error('Ensure thread error', { error: e, requestId: req.requestId, eventId: req.params.eventId });
    res.status(500).json({ message: 'Error ensuring thread' });
  }
});

// Get user's RSVPs endpoint
app.get('/my-rsvps', authenticateToken, async (req, res) => {
  try {
    const rsvpUserId = String(req.user.id || req.user.userId);
    const rsvpObjectId = toObjectId(rsvpUserId);
    if (mongoose.connection.readyState === 1 && EventModel) {
      if (!rsvpObjectId) {
        return res.status(400).json({ message: 'Authenticated user is missing a persistent identifier' });
      }
      const docs = await EventModel.find({ rsvps: rsvpObjectId }).lean();
      return res.json(docs.map(normalizeEventRecord));
    }

    // Fallback: derive from in-memory events
    const inMemory = events
      .filter((event) => Array.isArray(event.rsvps) && event.rsvps.includes(rsvpUserId))
      .map((event) => normalizeEventRecord(event));
    res.json(inMemory);
  } catch (error) {
    logger.error('Get my RSVPs error', { error, requestId: req.requestId });
    res.status(500).json({ message: 'Error fetching your RSVPs' });
  }
});

// Event comments
app.post('/events/:eventId/comments', eventWriteLimiter, authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const eventIdParam = req.params.eventId;
    const { text } = req.body;
    if (!text) return res.status(400).json({ message: 'text required' });
    const { ev, source } = await findEventByParam(eventIdParam);
    if (!ev) return res.status(404).json({ message: 'Event not found' });
    if (source === 'db') {
      const doc = await EventModel.findById(ev._id);
      const commentUserId = new mongoose.Types.ObjectId(req.user.id || req.user.userId);
      const comment = { id: Date.now(), user: req.user.username, userId: commentUserId, text, timestamp: new Date().toISOString() };
      // Mirror to forum thread if available
      if (doc.threadId) {
        try {
          const fp = await ForumPost.create({ threadId: doc.threadId, authorId: comment.userId, authorUsername: comment.user, body: text });
          comment.forumPostId = fp._id;
        } catch (mir) {
          logger.warn('Forum mirror failed', { error: mir, requestId: req.requestId, eventId: eventIdParam });
        }
      }
      doc.comments = doc.comments || [];
      doc.comments.push(comment);
      await doc.save();
      return res.status(201).json({ ...comment, userId: commentUserId.toString() });
    }
    const comment = { id: Date.now(), user: req.user.username, userId: req.user.id || req.user.userId, text, timestamp: new Date().toISOString() };
    ev.comments = ev.comments || [];
    ev.comments.push(comment);
    securityEvent('Event comment added', { requestId: req.requestId, eventId: eventIdParam, userId: comment.userId });
    res.status(201).json(comment);
  } catch (e) {
    logger.error('Add comment error', { error: e, requestId: req.requestId, eventId: req.params.eventId });
    res.status(500).json({ message: 'Error adding comment' });
  }
});

app.put('/events/:eventId/comments/:commentId', authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const eventIdParam = req.params.eventId;
    const commentId = parseInt(req.params.commentId, 10);
    const { text } = req.body;
    if (!text) return res.status(400).json({ message: 'text required' });
    const { ev, source } = await findEventByParam(eventIdParam);
    if (!ev) return res.status(404).json({ message: 'Event not found' });
    const userId = String(req.user.id || req.user.userId);
    if (source === 'db') {
      const doc = await EventModel.findById(ev._id);
      const c = (doc.comments || []).find(x => x.id === commentId);
      if (!c) return res.status(404).json({ message: 'Comment not found' });
      const can = String(c.userId) === userId || String(doc.createdByUserId) === userId || req.user.developerOverride;
      if (!can) return res.status(403).json({ message: 'Forbidden' });
      c.text = text;
      // Mirror to forum post if present
      if (c.forumPostId) {
        try { await ForumPost.updateOne({ _id: c.forumPostId }, { $set: { body: text } }); } catch (e) { logger.warn('Forum mirror edit failed', { error: e, requestId: req.requestId, eventId: eventIdParam }); }
      }
      await doc.save();
      securityEvent('Event comment edited', { requestId: req.requestId, eventId: eventIdParam, commentId, userId });
      return res.json({ ...c, userId: c.userId ? c.userId.toString() : undefined });
    }
    const c = (ev.comments || []).find(x => x.id === commentId);
    if (!c) return res.status(404).json({ message: 'Comment not found' });
    const can = String(c.userId) === userId || req.user.developerOverride;
    if (!can) return res.status(403).json({ message: 'Forbidden' });
    c.text = text;
    securityEvent('Event comment edited', { requestId: req.requestId, eventId: eventIdParam, commentId, userId });
    res.json(c);
  } catch (e) {
    logger.error('Edit comment error', { error: e, requestId: req.requestId, eventId: req.params.eventId, commentId: req.params.commentId });
    res.status(500).json({ message: 'Error editing comment' });
  }
});

app.delete('/events/:eventId/comments/:commentId', authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const eventIdParam = req.params.eventId;
    const commentId = parseInt(req.params.commentId, 10);
    const { ev, source } = await findEventByParam(eventIdParam);
    if (!ev) return res.status(404).json({ message: 'Event not found' });
    const userId = String(req.user.id || req.user.userId);
    if (source === 'db') {
      const doc = await EventModel.findById(ev._id);
      const idx = (doc.comments || []).findIndex(x => x.id === commentId);
      if (idx === -1) return res.status(404).json({ message: 'Comment not found' });
      const c = doc.comments[idx];
      const can = String(c.userId) === userId || String(doc.createdByUserId) === userId || req.user.developerOverride;
      if (!can) return res.status(403).json({ message: 'Forbidden' });
      const removed = doc.comments.splice(idx, 1)[0];
      if (removed && removed.forumPostId) {
        try { await ForumPost.deleteOne({ _id: removed.forumPostId }); } catch (e) { logger.warn('Forum mirror delete failed', { error: e, requestId: req.requestId, eventId: eventIdParam }); }
      }
      await doc.save();
      securityEvent('Event comment deleted', { requestId: req.requestId, eventId: eventIdParam, commentId, userId });
      return res.json({ ok: true });
    }
    const idx = (ev.comments || []).findIndex(x => x.id === commentId);
    if (idx === -1) return res.status(404).json({ message: 'Comment not found' });
    const c = ev.comments[idx];
    const can = String(c.userId) === userId || req.user.developerOverride;
    if (!can) return res.status(403).json({ message: 'Forbidden' });
    ev.comments.splice(idx, 1);
    securityEvent('Event comment deleted', { requestId: req.requestId, eventId: eventIdParam, commentId, userId });
    res.json({ ok: true });
  } catch (e) {
    logger.error('Delete comment error', { error: e, requestId: req.requestId, eventId: req.params.eventId, commentId: req.params.commentId });
    res.status(500).json({ message: 'Error deleting comment' });
  }
});

app.delete('/events/:eventId', authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const eventIdParam = req.params.eventId;
    const { ev, source } = await findEventByParam(eventIdParam);
    if (!ev) return res.status(404).json({ message: 'Event not found' });
    const userId = String(req.user.id || req.user.userId);
    if (source === 'db') {
      const doc = await EventModel.findById(ev._id);
      const can = String(doc.createdByUserId) === userId || req.user.developerOverride;
      if (!can) return res.status(403).json({ message: 'Forbidden' });
      // Delete associated thread and posts if any
      if (doc.threadId) {
        try {
          await ForumPost.deleteMany({ threadId: doc.threadId });
          await ForumThread.deleteOne({ _id: doc.threadId });
        } catch (e) {
          logger.warn('Delete thread cascade failed', { error: e, requestId: req.requestId, eventId: eventIdParam });
        }
      }
      await EventModel.deleteOne({ _id: ev._id });
      securityEvent('Event deleted', { requestId: req.requestId, eventId: eventIdParam, userId });
      events.splice(events.findIndex((e) => String(e.id) === String(eventIdParam)), 1);
      return res.json({ ok: true });
    }
    // Memory fallback
    const idx = events.findIndex(e => String(e.id) === String(eventIdParam));
    if (idx > -1) events.splice(idx, 1);
    securityEvent('Event deleted', { requestId: req.requestId, eventId: eventIdParam, userId });
    res.json({ ok: true });
  } catch (e) {
    logger.error('Delete event error', { error: e, requestId: req.requestId, eventId: req.params.eventId });
    res.status(500).json({ message: 'Error deleting event' });
  }
});

app.put('/events/:eventId', authenticateToken, requireWritableStore, async (req, res) => {
  try {
    const eventIdParam = req.params.eventId;
    const { ev, source } = await findEventByParam(eventIdParam);
    if (!ev) return res.status(404).json({ message: 'Event not found' });
    const userId = String(req.user.id || req.user.userId);
    if (source === 'db') {
      const doc = await EventModel.findById(ev._id);
      const can = String(doc.createdByUserId) === userId || req.user.developerOverride;
      if (!can) return res.status(403).json({ message: 'Forbidden' });
      const allowed = ((f) => ({ name: f.name, description: f.description, date: f.date, location: f.location, image: f.image, thumbnail: f.thumbnail, schedule: f.schedule, tags: f.tags }))(req.body || {});
      const oldName = doc.name || doc.title;
      Object.assign(doc, allowed);
      await doc.save();
      // If name changed, update thread title; if description changed, add a system post
      if (doc.threadId) {
        try {
          if (allowed.name && allowed.name !== oldName) {
            await ForumThread.updateOne({ _id: doc.threadId }, { $set: { title: allowed.name } });
          }
          if (allowed.description) {
            const body = `Event details updated by organizer.\n\n${allowed.description}`;
            await ForumPost.create({ threadId: doc.threadId, authorId: userId, authorUsername: req.user.username, body });
          }
        } catch (e) {
          logger.warn('Thread update note failed', { error: e, requestId: req.requestId, eventId: eventIdParam });
        }
      }
      securityEvent('Event updated', { requestId: req.requestId, eventId: eventIdParam, userId });
      const normalized = normalizeEventRecord(doc);
      syncEventCache(normalized);
      return res.json({ message: 'Event updated successfully', data: normalized });
    }
    // Memory fallback
    const idx = events.findIndex(e => String(e.id) === String(eventIdParam));
    if (idx === -1) return res.status(404).json({ message: 'Event not found' });
    Object.assign(events[idx], req.body || {});
    securityEvent('Event updated', { requestId: req.requestId, eventId: eventIdParam, userId });
    res.json({ message: 'Event updated successfully', data: normalizeEventRecord(events[idx]) });
  } catch (e) {
    logger.error('Update event error', { error: e, requestId: req.requestId, eventId: req.params.eventId });
    res.status(500).json({ message: 'Error updating event' });
  }
});

// NHTSA vehicle proxy routes — extracted to ./routes/vehicle.js.
app.use('/', require('./routes/vehicle')({ createSensitiveLimiter, useLimiter }));

// ============================================================
// Business Directory + Marketplace routes — extracted to ./routes/businesses.js.
app.use('/', require('./routes/businesses')({
  authenticateToken, requireWritableStore,
  getBusinessModel: () => BusinessModel, getReviewModel: () => ReviewModel, getMarketplaceModel: () => MarketplaceModel,
  businesses, businessReviews, marketplaceListings,
  businessesRefreshStatus, businessesRefreshTrigger,
}));

// ---------------------------------------------------------------------------
// Discovered Events (SerpAPI integration) — pipeline lives in ./refresh.
// Auth: shared refresh secret (GitHub Actions cron) OR admin JWT.
// POST returns 202 and runs in the background; poll GET /events/refresh-status.
// Requires --no-cpu-throttling on Cloud Run (see docs/DEPLOYMENT.md).
// ---------------------------------------------------------------------------
app.post('/events/refresh-discovered', eventsRefreshTrigger);
// JSON 404 for unmatched API routes
app.use((req, res) => {
  res.status(404).json({ message: 'Not found' });
});

// Centralized error handler — JSON parse errors, unexpected throws
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request body too large' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Invalid JSON body' });
  }
  logger.error('Unhandled error', { error: err, requestId: req.requestId, path: req.originalUrl });
  res.status(500).json({ message: 'Internal server error' });
});

const httpServer = http.createServer(app);

// When MongoDB is configured, wait for it to connect before listening so
// the first requests on cold start don't hit a disconnected DB. If the DB
// fails to connect within the timeout, start anyway (in-memory fallback).
const startServer = () => {
  httpServer.listen(port, () => {
    logger.info('HTTP server listening', { port });
  });
};

if (require.main === module) {
  if (MONGODB_URI) {
    // The mongoose.connect() promise resolves when connected. Wait for it
    // (or a 10s timeout) before starting the HTTP server.
    const mongoReady = new Promise((resolve) => {
      if (mongoose.connection.readyState === 1) return resolve();
      mongoose.connection.once('connected', () => resolve());
      setTimeout(() => resolve(), 10000); // Don't block forever
    });
    mongoReady.then(() => {
      if (mongoose.connection.readyState === 1) {
        logger.info('MongoDB ready, starting HTTP server');
      } else {
        logger.warn('MongoDB not ready after 10s, starting HTTP server with in-memory fallback');
      }
      startServer();
    });
  } else {
    startServer();
  }
}

if (require.main === module && devHttpsEnabled) {
  if (!devHttpsCertPath || !devHttpsKeyPath) {
    logger.warn('DEV_HTTPS enabled but DEV_HTTPS_CERT/DEV_HTTPS_KEY not provided. HTTPS server not started.');
  } else {
    try {
      const httpsOptions = {
        key: fs.readFileSync(devHttpsKeyPath),
        cert: fs.readFileSync(devHttpsCertPath),
      };
      const httpsServer = https.createServer(httpsOptions, app);
      httpsServer.listen(devHttpsPort, () => {
        logger.info('HTTPS server listening', { port: devHttpsPort });
      });
    } catch (err) {
      logger.error('Failed to start HTTPS server', { error: err });
    }
  }
}

module.exports = { app, httpServer };
