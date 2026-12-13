# AGENTS.md — backend/

Node 18 + Express 5 API. See root `AGENTS.md` for the big picture.

## Run

```bash
npm i
NODE_ENV=development JWT_SECRET=dev node server.js   # http://localhost:3001, in-memory stores
# With persistence:
MONGODB_URI='mongodb+srv://...' JWT_SECRET=dev node server.js
# Local HTTPS:
DEV_HTTPS=true DEV_HTTPS_CERT=../certs/dev/server.crt DEV_HTTPS_KEY=../certs/dev/server.key node server.js
```

## Layout

- `server.js` — entry point: middleware wiring, in-memory stores, seed logic, route mounting, boot. ~1,000 lines. All route handlers live in `routes/`.
- `routes/` — Express routers by domain: `users.js` (auth+profile+password reset+email verify), `messages.js`, `events.js`, `forums.js` (+/stats/site), `businesses.js` (+marketplace+reviews), `vehicle.js` (NHTSA + fueleconomy.gov proxies), `social.js` (follow/feed), `notifications.js`, `admin.js` (ops dashboard API, db-only). Each is a `createX(deps)` factory mounted in server.js; models arrive via `get*Model()` getters (lazy mongo init), shared state via injected arrays/getters.
- `events/domain.js` — shared event helpers (toObjectId, computeNextEventId, syncEventCache, findEventByParam, normalizeEventRecord) used by routes/events.js and refresh/.
- `refresh/index.js` — SerpAPI discovery pipeline (events + businesses). Exports the 4 refresh route handlers via `createRefresh(deps)`; instantiated in server.js. Requires `--no-cpu-throttling` on Cloud Run.
- `middleware/rateLimits.js` — `generalLimiter`, `authLimiter`, `createSensitiveLimiter`. Disabled wholesale when `DISABLE_RATE_LIMIT=1`.
- `models/` — Mongoose schemas: `user.js`, `event.js`, `discoveredEvent.js`, `message.js`, `forum.js` (threads/posts/reports), `business.js`, `notification.js`, `session.js` (per-login session records + history), `safety.js` (UserBlock + AbuseReport), `passwordResetToken.js`, `emailVerificationToken.js`, `emailOutbox.js` (durable send queue w/ retry sweeper), `emailSuppression.js` (bounce/complaint list via Resend svix webhook `POST /webhooks/resend`). Loaded only when `MONGODB_URI` is set.
- `utils/preferences.js` — canonical preference shape, defaults, legacy-key translation (`mergeWithDefaults`), write sanitizer (`sanitizePreferencesPatch`). All preference writes must go through it.
- `utils/sessions.js` — session store factory (Mongo `Session` model or injected memory array): create, live-check, list, revoke, revokeAllExcept.
- `utils/mailer.js` — Resend REST send + enqueue (`sendEmail` writes to `EmailOutbox`; `startOutboxWorker` retries). `utils/escapeRegExp.js`.
- `logger/index.js` — Winston + daily-rotate-file. Custom levels include `security`. `securityEvent(msg, meta)` emits to `security-*.log`. In production, console transport is off unless `LOG_TO_CONSOLE=true` (set this on Cloud Run).
- `seed/` + `scripts/seedFromMock.js` — seed MongoDB from historical mock data.
- `Dockerfile` / `.dockerignore` — container build for Cloud Run.

## Data layer: dual mode

The backend has TWO storage modes and switches automatically on `MONGODB_URI`:
- **Mongo mode**: Mongoose models (`UserModel`, `EventModel`, `MessageModel`, `ForumThread`, `ForumPost`).
- **In-memory mode**: module-level arrays (`users`, `events`, `messages`) + forum caches. Seeded with demo users (`demo`/`jane`/`mike`, password `password123`) and demo events on boot.

Every route handles BOTH paths (look for `source === 'db'` vs `// Memory fallback`). When adding a route, implement both branches or it breaks in-memory mode.

## Auth

- `POST /register` → bcrypt-hashed password, returns JWT.
- `POST /login` → verifies bcrypt, returns JWT `{ token, userId, username, ... }`.
- `authenticateToken` validates JWT, checks `tokenVersion` vs `TOKEN_VERSION` (bump to force re-login), rejects `suspended` users (both db and memory modes), and invalidates tokens issued before `passwordChangedAt` (per-user invalidation on password change/reset). Tokens carrying `sid` are live-checked against the session store (revocation is immediate); sid-less legacy tokens are killed by `user.sessionsRevokedAt`.
- JWT payload: `{ userId, username, role, developerOverride, tokenVersion, sid, iat }`.
- `JWT_SECRET` required when `NODE_ENV !== 'development'`.
- Password reset: `POST /auth/forgot-password` (uniform response — no enumeration), `POST /auth/reset-password`. Email verify: `POST /auth/verify-email`, `POST /users/me/resend-verification`. Tokens are sha256-stored, single-use, TTL'd by Mongo.

## Key endpoints (full list in `docs/API.md`)

- Auth: `POST /register`, `POST /login`, `GET /protected`, `GET /users/me`
- Users: `PATCH /users/:userId`, `DELETE /users/:userId`, `PUT /users/:userId/upgrade-to-premium`, `PUT /users/:userId/toggle-dev-override`, `PUT /admin/users/:userId/role`
- Preferences: `GET /users/me/preferences` (canonical, merged), `PUT /users/me/preferences` (sanitized partial → returns canonical)
- Sessions: `GET /users/me/sessions`, `DELETE /users/me/sessions/:sid`, `POST /users/me/sessions/revoke-others`
- Messages: `POST /messages`, `GET /messages/inbox?category=&filterGender=&filterRadius=&sortBy=`
- Events: `GET /events`, `GET /events/:eventId`, `POST /events`, `PUT /events/:eventId`, `DELETE /events/:eventId`, `POST /events/:eventId/rsvp`, `DELETE /events/:eventId/rsvp`, `GET /my-rsvps`, `POST /events/:eventId/ensure-thread`, comments CRUD
- Forums: `GET /forums/categories`, `GET /forums/stats`, `GET /forums/categories/:categoryId/threads`, `POST /forums/threads`, `GET /forums/threads/:threadId`, `POST /forums/threads/:threadId/posts`, `PATCH .../pin`, `PATCH .../lock`, `DELETE /forums/threads/:threadId`, `POST /forums/posts/:postId/report`
- Stats: `GET /stats/site` (honest numbers — excludes seed/system/demo accounts + autoGenerated threads), `GET /healthz`
- Social: `POST|DELETE /users/:id/follow`, `GET /users/:id/social`, `GET /feed`
- Admin (role==='admin', db-only): `GET /admin/overview`, `GET /admin/users`, `PATCH /admin/users/:id/suspend`, `GET /admin/reports`, `PATCH /admin/reports/:id`
- Vehicle: NHTSA recall/decode proxy + `GET /vehicle/fuel-economy` (fueleconomy.gov — currently edge-blocked from datacenter egress, returns honest 502)
- Webhooks: `POST /webhooks/resend` (svix-verified; needs `RESEND_WEBHOOK_SECRET`)

## CORS / security

- `ALLOWED_ORIGINS` CSV allow-list. `https://bradleymatera.github.io` is always included. localhost allowed in non-production.
- `helmet` for hardened headers; CSP `connect-src` includes allowed origins.
- Rate limits: ~50 auth attempts / 5 min, ~180 sensitive actions / 30 min (configurable in `middleware/rateLimits.js`).
- `securityEvent` is called on 401/403 and sensitive mutations (event create/update/delete, role change, etc.).

## Deploy (Cloud Run)

```bash
# Build + push image
gcloud builds submit ./backend \
  --tag us-central1-docker.pkg.dev/car-match-prod-bm/car-match/backend:latest \
  --project=car-match-prod-bm

# Deploy (see docs/DEPLOYMENT.md for the full env-var set)
gcloud run deploy car-match-backend \
  --image us-central1-docker.pkg.dev/car-match-prod-bm/car-match/backend:latest \
  --region us-central1 --allow-unauthenticated --port 8080 \
  --no-cpu-throttling \
  --env-vars-file <env.yaml>  \  # NOT --set-env-vars: inline values with : and / get mangled on Windows
  --project=car-match-prod-bm

# env.yaml needs: NODE_ENV=production TOKEN_VERSION=1 LOG_TO_CONSOLE=true
# LOG_DIR=/tmp/logs SITE_URL=https://bradleymatera.github.io/car-match
# (secrets like JWT_SECRET/MONGODB_URI are set via --set-secrets or already bound)
```

The container listens on `PORT` (Cloud Run injects `8080`). No code change was needed to containerize.

## Conventions

- Route paths are the API contract — the frontend depends on them. Keep them identical when moving code.
- Never `fetch` from a model directly in a route without handling both db and in-memory branches.
- Don't commit `logger/logs/`, `.env`, or `node_modules/`.
- Keep `npm run audit` (`--audit-level=critical`) passing.
