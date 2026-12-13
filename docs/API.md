API Reference (Backend)

Base URL (prod): https://car-match-backend-235262169348.us-central1.run.app

Auth
- POST /register — { username, password, name, displayTag, gender, city, state }
- POST /login — { username, password } → { token, user... }
- GET /protected (auth) — returns current user basics

Users
- PUT /users/:userId/upgrade-to-premium (auth)
- PUT /users/:userId/toggle-dev-override (auth)

Preferences (auth — canonical shape defined in backend/utils/preferences.js)
- GET /users/me/preferences → { preferences } merged onto defaults
- PUT /users/me/preferences — body { preferences } or bare partial; invalid values/unknown keys dropped → { ok, preferences }

Sessions (auth — sign-in records + revocation)
- GET /users/me/sessions → { data:[{ id, label, createdAt, lastSeenAt, current, revokedAt, revokedReason }] }
- DELETE /users/me/sessions/:sid → { ok }
- POST /users/me/sessions/revoke-others → { ok, revoked } — also kills legacy tokens via sessionsRevokedAt cutoff

Messages
- POST /messages (auth) — { recipientUsername, text }
- GET /messages/inbox (auth) — query:
  - category=inbox|unread|sent|locked|system
  - filterGender=male|female|other
  - filterRadius=<miles>
  - sortBy=timestamp|proximity

Events
- GET /events
- GET /events/:eventId
- POST /events (auth) — { name, description, date, location, image? } → `{ message, data }`
- PUT /events/:eventId (auth) — body mirrors creation payload (partial updates); responds `{ message, data }`
- DELETE /events/:eventId (auth) — returns `{ ok: true }` on success
- POST /events/:eventId/rsvp (auth)
- DELETE /events/:eventId/rsvp (auth)
- GET /my-rsvps (auth)
- POST /events/:eventId/ensure-thread — ensures a forum thread exists and returns its id
- Comments (auth):
  - POST /events/:eventId/comments — { text }
  - PUT /events/:eventId/comments/:commentId — { text }
  - DELETE /events/:eventId/comments/:commentId

Forums
- GET /forums/categories
- GET /forums/stats — summary per category (threads/posts/latest)
- GET /forums/categories/:categoryId/threads?search=&page=&pageSize=
- POST /forums/threads (auth) — { categoryId, title }
- GET /forums/threads/:threadId — thread + posts (+event if linked)
- POST /forums/threads/:threadId/posts (auth) — { body }
- PATCH /forums/threads/:threadId/pin (auth) — { pinned: true|false }
- PATCH /forums/threads/:threadId/lock (auth) — { locked: true|false }
- DELETE /forums/threads/:threadId (auth)
- POST /forums/posts/:postId/report (auth)

Stats
- GET /stats/site — { users, threads, posts, events }

Auth header
- Authorization: Bearer <JWT>

Notes
- CORS is restricted via `ALLOWED_ORIGINS` on the server; allow host‑only origins (e.g., `https://bradleymatera.github.io`).
- JWT payload includes `tokenVersion`; tokens with older versions are rejected when `TOKEN_VERSION` is bumped.
- Default rate limits (beta): ~50 auth attempts per 5 minutes and ~180 sensitive actions per 30 minutes; exceeding the window yields HTTP 429.
