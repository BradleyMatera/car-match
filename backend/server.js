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
let UserModel, EventModel, MessageModel, NotificationModel, PasswordResetTokenModel, EmailVerificationTokenModel; // loaded only when Mongo is configured
let BusinessModel, ReviewModel, MarketplaceModel; // Business Directory + Marketplace models
let UserBlockModel, AbuseReportModel; // member safety (blocks + typed abuse reports)
let DiscoveredEventModel; // SerpAPI-discovered real-world car events (cached)
let SessionModel; // per-login session records (revocation + login history)
let ClubModel; // member-run car clubs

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
      // Redact identifiers embedded in request paths (VIN etc.) — T16-02.
      path: String(req.originalUrl || '').replace(/(\/decode-vin\/)[^/?]+/i, '$1<redacted>'),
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
// Resend webhooks need the raw body for svix signature verification — mount
// before the JSON parser so bytes arrive unmodified.
app.use('/webhooks/resend', express.raw({ type: 'application/json', limit: '256kb' }));
app.post('/webhooks/resend', async (req, res) => {
  const { verifyResendSignature } = require('./utils/mailer');
  const raw = req.body instanceof Buffer ? req.body.toString('utf8') : '';
  if (!verifyResendSignature(raw, req.headers)) return res.sendStatus(401);
  let event;
  try { event = JSON.parse(raw); } catch { return res.sendStatus(400); }
  try {
    const email = (event.data && event.data.to && event.data.to[0] || '').toLowerCase();
    const resendId = event.data && event.data.email_id;
    if (email && (event.type === 'email.bounced' || event.type === 'email.complained')) {
      const Suppression = mongoose.models.EmailSuppression;
      if (Suppression) {
        await Suppression.updateOne(
          { email },
          { $set: { reason: event.type === 'email.bounced' ? 'bounce' : 'complaint', detail: resendId || '' } },
          { upsert: true }
        );
      }
      logger.warn('email suppressed via webhook', { email, type: event.type });
    }
    if (resendId && mongoose.models.EmailOutbox) {
      const statusMap = { 'email.delivered': 'sent', 'email.bounced': 'failed', 'email.complained': 'failed' };
      const status = statusMap[event.type];
      if (status) await mongoose.models.EmailOutbox.updateOne({ resendId }, { $set: { status, lastError: status === 'failed' ? event.type : null } });
    }
    res.sendStatus(200);
  } catch (e) {
    logger.warn('resend webhook error', { error: e.message });
    res.sendStatus(500);
  }
});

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
const notifications = [];
const userBlocks = []; // in-memory fallback for blocks when Mongo is off
const clubs = []; // in-memory fallback for car clubs
const sessions = []; // in-memory fallback for session records when Mongo is off
const sessionStore = require('./utils/sessions')({ getSessionModel: () => SessionModel, sessions });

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
// Demo seeding must never run against production — refuse to boot if the
// flag is set there (T14-03: an explicit seed flag in prod is a config bug).
if (isProduction && process.env.SEED_DEMO_DATA === 'true') {
  logger.error('SEED_DEMO_DATA=true is not allowed in production — refusing to start');
  process.exit(1);
}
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
      NotificationModel = require('./models/notification');
      PasswordResetTokenModel = require('./models/passwordResetToken');
      EmailVerificationTokenModel = require('./models/emailVerificationToken');
      ({ UserBlock: UserBlockModel, AbuseReport: AbuseReportModel } = require('./models/safety'));
      SessionModel = require('./models/session');
      ClubModel = require('./models/club');
      require('./models/emailOutbox');
      require('./models/emailSuppression');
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
      if (SessionModel) await SessionModel.init().catch(()=>{});
      await syncInMemoryUsersWithDatabase().catch(e => logger.warn('syncInMemoryUsersWithDatabase failed', { error: e?.message || e }));

      // Durable email outbox: retry sweep every 60s (no-cpu-throttling keeps
      // the timer alive between requests on Cloud Run).
      try {
        const { startOutboxWorker } = require('./utils/mailer');
        const sweep = startOutboxWorker();
        sweep.unref && sweep.unref();
        logger.info('Email outbox sweeper started');
      } catch (e) {
        logger.warn('Email outbox worker failed to start', { error: e?.message || e });
      }

      // Ensure every non-archived event has a forum thread under Events & Meetups
      // (cat3). Claim the slot atomically first so concurrent instances cannot
      // create duplicate threads for the same event.
      try {
        const evs = await EventModel.find({ archived: { $ne: true }, $or: [ { threadId: { $exists: false } }, { threadId: null } ] }).lean();
        for (const e of evs) {
          const threadId = new mongoose.Types.ObjectId();
          const claimed = await EventModel.updateOne(
            { _id: e._id, $or: [ { threadId: { $exists: false } }, { threadId: null } ] },
            { $set: { threadId } }
          );
          if (claimed.modifiedCount !== 1) continue;
          try {
            const title = e.name || e.title || 'Event';
            await ForumThread.create({ _id: threadId, categoryId: 'cat3', title, authorId: e.createdByUserId, authorUsername: e.createdByUsername, autoGenerated: true });
          } catch (te) {
            await EventModel.updateOne({ _id: e._id, threadId }, { $unset: { threadId: '' } }).catch(()=>{});
            logger.warn('Event-thread creation failed, claim released', { eventId: String(e._id), error: te?.message || te });
          }
        }
      } catch (se) {
        logger.warn('Event-thread sync warning', { error: se });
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

const notifModule = require('./routes/notifications');
const safetyModule = require('./routes/safety');
const isBlockedBetween = safetyModule.makeBlockChecker({ getUserBlockModel: () => UserBlockModel, userBlocks });
const didBlock = safetyModule.makeDirectionalChecker({ getUserBlockModel: () => UserBlockModel, userBlocks });
const notify = notifModule.makeNotifier({ getNotificationModel: () => NotificationModel, notifications, getUserModel: () => UserModel, users, didBlock });
app.use('/', safetyModule({
  authenticateToken, requireWritableStore, writeLimiter: forumWriteLimiter,
  getUserBlockModel: () => UserBlockModel, getAbuseReportModel: () => AbuseReportModel,
  getUserModel: () => UserModel, getMessageModel: () => MessageModel,
  getMarketplaceModel: () => MarketplaceModel, getBusinessModel: () => BusinessModel,
  userBlocks, users,
}));
app.use('/', notifModule({ authenticateToken, requireWritableStore, getNotificationModel: () => NotificationModel, notifications }));

// Forums API + /stats/site — extracted to ./routes/forums.js.
app.use('/', require('./routes/forums')({ authenticateToken, requireWritableStore, forumWriteLimiter, forumModerationLimiter, events, forumCategories, getEventModel: () => EventModel, notify }));
// Auth + user routes — extracted to ./routes/users.js.
app.use('/', require('./routes/users')({ authenticateToken, requireWritableStore, authLimiterMiddleware, getUserModel: () => UserModel, users, getEventModel: () => EventModel, getForumThreadModel: () => ForumThread, getForumPostModel: () => ForumPost, getMarketplaceModel: () => MarketplaceModel, getPasswordResetTokenModel: () => PasswordResetTokenModel, getEmailVerificationTokenModel: () => EmailVerificationTokenModel, getMessageModel: () => MessageModel, getNotificationModel: () => NotificationModel, getBusinessModel: () => BusinessModel, getReviewModel: () => ReviewModel, sessionStore, getSessionModel: () => SessionModel }));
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
      if (dbUser && dbUser.suspended) {
        securityEvent('Suspended account token rejected', { requestId: req.requestId, userId: payloadUserId });
        return res.status(403).json({ message: 'Account suspended.' });
      }
      if (dbUser && dbUser.passwordChangedAt && decodedPayload.iat && new Date(dbUser.passwordChangedAt).getTime() > decodedPayload.iat * 1000) {
        securityEvent('Token rejected (password changed after issue)', { requestId: req.requestId, userId: payloadUserId });
        return res.status(401).json({ message: 'Session expired. Please sign in again.' });
      }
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
          name: dbUser.name || dbUser.username,
          sessionsRevokedAt: dbUser.sessionsRevokedAt || null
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
          sessionsRevokedAt: dbUser.sessionsRevokedAt || null,
          createdAt: (dbUser.createdAt instanceof Date ? dbUser.createdAt : new Date()).toISOString(),
        };
        if (idx > -1) users[idx] = cachePayload; else users.push(cachePayload);
      }
    }
    // Fall back to the in-memory store only when the DB didn't produce a user.
    if (!fullUser && ephemeralAllowed) {
      fullUser = users.find(u => String(u.id) === payloadUserId || u.username === decodedPayload.username);
    }
    if (fullUser && fullUser.suspended) {
      securityEvent('Suspended account token rejected', { requestId: req.requestId, userId: payloadUserId });
      return res.status(403).json({ message: 'Account suspended.' });
    }
    if (!fullUser) {
      securityEvent('Authenticated user not found', { requestId: req.requestId, userId: decodedPayload.userId, username: decodedPayload.username });
      return res.sendStatus(401);
    }
    const canonicalId = fullUser.id ? String(fullUser.id) : payloadUserId;
    // Session enforcement. sid-bearing tokens are live-checked against the
    // session store (revocation is immediate); legacy sid-less tokens are
    // killed by the user's sessionsRevokedAt cutoff minted on revoke-others.
    const sid = decodedPayload.sid ? String(decodedPayload.sid) : null;
    if (sid) {
      const live = await sessionStore.isLive({ userId: canonicalId, sid });
      if (!live) {
        securityEvent('Revoked session token rejected', { requestId: req.requestId, userId: canonicalId, sid });
        return res.status(401).json({ message: 'Session expired. Please sign in again.' });
      }
      sessionStore.touch({ userId: canonicalId, sid });
    } else if (fullUser.sessionsRevokedAt && decodedPayload.iat
      && new Date(fullUser.sessionsRevokedAt).getTime() > decodedPayload.iat * 1000) {
      securityEvent('Token rejected (legacy session revoked)', { requestId: req.requestId, userId: canonicalId });
      return res.status(401).json({ message: 'Session expired. Please sign in again.' });
    }
    req.user = {
      ...fullUser,
      id: canonicalId,
      role: fullUser.role || decodedPayload.role || 'user',
      sessionId: sid,
    };
    next(); // proceed to the protected route
  });
}

// Endpoint to simulate upgrading a user to premium
// Message sending endpoint
// Private message routes — extracted to ./routes/messages.js.
app.use('/', require('./routes/admin')({
  authenticateToken, adminLimiterMiddleware,
  getUserModel: () => UserModel, getEventModel: () => EventModel, getMessageModel: () => MessageModel,
  getForumThreadModel: () => ForumThread, getForumPostModel: () => ForumPost, getForumReportModel: () => ForumReport,
  getMarketplaceModel: () => MarketplaceModel, getBusinessModel: () => BusinessModel,
  getAbuseReportModel: () => AbuseReportModel,
}));
app.use('/', require('./routes/social')({
  authenticateToken, requireWritableStore,
  getUserModel: () => UserModel, users, notify,
  getForumThreadModel: () => ForumThread, getForumPostModel: () => ForumPost,
  getEventModel: () => EventModel, getMarketplaceModel: () => MarketplaceModel,
  isBlockedBetween,
}));
app.use('/', require('./routes/search')({
  getUserModel: () => UserModel, users, events, businesses,
  getForumThreadModel: () => ForumThread, getEventModel: () => EventModel,
  getMarketplaceModel: () => MarketplaceModel, getBusinessModel: () => BusinessModel,
}));
app.use('/', require('./routes/messages')({ authenticateToken, requireWritableStore, messageWriteLimiter, getMessageModel: () => MessageModel, getUserModel: () => UserModel, messages, users, notify, isBlockedBetween }));
app.use('/', require('./routes/clubs')({ authenticateToken, requireWritableStore, getClubModel: () => ClubModel, clubs, notify }));
// Events domain + routes — helpers shared with refresh pipeline; extracted modules.
const eventsDomain = require('./events/domain')({ events, getEventModel: () => EventModel, ephemeralAllowed });
const { computeNextEventId, normalizeEventRecord, findEventByParam, syncEventCache } = eventsDomain;
const {
  eventsRefreshTrigger, eventsRefreshStatus,
  businessesRefreshTrigger, businessesRefreshStatus, outboxDrain, eventReminders,
} = require('./refresh')({ computeNextEventId, normalizeEventRecord, events, getEventModel: () => EventModel, notify });
app.post('/internal/outbox-drain', outboxDrain);
app.post('/internal/event-reminders', eventReminders);
app.use('/', require('./routes/events')({ authenticateToken, requireWritableStore, eventWriteLimiter, rsvpLimiter, events, rsvps, getEventModel: () => EventModel, getUserModel: () => UserModel, ephemeralAllowed, domain: eventsDomain, eventsRefreshStatus, eventsRefreshTrigger, notify }));

// Event creation endpoint
// NHTSA vehicle proxy routes — extracted to ./routes/vehicle.js.
app.use('/', require('./routes/vehicle')({ createSensitiveLimiter, useLimiter }));

// ============================================================
// Business Directory + Marketplace routes — extracted to ./routes/businesses.js.
app.use('/', require('./routes/businesses')({
  authenticateToken, requireWritableStore,
  getBusinessModel: () => BusinessModel, getReviewModel: () => ReviewModel, getMarketplaceModel: () => MarketplaceModel,
  businesses, businessReviews, marketplaceListings,
  businessesRefreshStatus, businessesRefreshTrigger,
  getUserModel: () => UserModel, users,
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
