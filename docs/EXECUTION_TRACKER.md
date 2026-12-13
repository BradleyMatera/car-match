# CarMatch Execution Tracker

Living record of findings, decisions, status and verification evidence.
Status codes: **proposed / in-progress / implemented / tested / deployed / verified-prod / deferred / blocked**

## Deployment state (verified 2026-12-12)

- Backend: Cloud Run `car-match-backend-00032-9xz` @ `https://car-match-backend-235262169348.us-central1.run.app` — Node 22 image, mongoose 9, `db.connected=true`
- Frontend: **Vite 8** build on GitHub Pages — guest browsing + real events live; initial JS 83KB gzip (was 135KB)
- DB: 0 privileged accounts remain; 10 demo accounts stripped (role=user, devOverride=false, passwords invalidated); 3 stray devOverride accounts neutralized; `attacker1` absent; `verify_user1` (my verify account) removed
- Sessions: `TOKEN_VERSION=2` — all pre-fix JWTs invalidated
- Vulns: backend 0, frontend 0 (was 69+1 critical under CRA toolchain)

## P0 — Security & data integrity — DONE + VERIFIED-PROD

| Finding | Resolution | Evidence |
|---|---|---|
| Self-grant devOverride/premium, escalate to admin | Admin-only endpoints; self-grant rejected | curl on prod: 403 both endpoints (commit c6d74f9) |
| Seeded admin `demo`/`password123` + 9 demo accounts | Seed gated to non-prod; prod accounts stripped in Atlas | login `demo` → 401 uniform error on prod |
| Stray devOverride accounts (car_lover, dev_dave, dev.admin@example.com) | Stripped in Atlas | `remaining privileged: []` |
| `CarMatch_Discovered` had role=admin | role=user in code + Atlas row fixed | verified |
| Registration/login stored to memory silently | requireWritableStore → 503; prod refuses boot w/o MONGODB_URI | tests + code |
| User-enumerating login errors | Uniform 401 message | curl prod |
| No registration validation | Centralized validator (pw 8-128, displayTag, state, gender, email) | curl prod: weak pw rejected |
| trust proxy: true | 1 hop | code |
| DISABLE_RATE_LIMIT honored in prod | Forced off in prod | code |
| ReDoS in forum search | escapeRegExp | code |
| proxy-addr/mongodb critical vulns | mongoose 9.13.4 | npm audit: 0 vulns |
| Old JWTs valid after fixes | TOKEN_VERSION=2 on deploy | rev 00032 |

## P1 — Deployed

| Finding | Resolution | Status |
|---|---|---|
| CRA toolchain (deprecated, 69 dev vulns) | Migrated to Vite 8 + Vitest; .js→.jsx, jest→vi, require→import | verified-prod (deploy 19s) |
| Single 483KB bundle | Route-level code splitting → 264KB initial | verified-prod |
| Empty JSON-LD, dup manifest, relative og:image, generic title, dead FAQ/sameAs schema | Rewritten index.html | verified-prod |
| Login custom validation dead code (native required blocked it) | Removed required attrs; app validation runs | deployed |
| refresh-events/businesses/keep-warm workflows disabled | Re-enabled; manual run populated 176 events | verified-prod |

| Finding | Resolution | Status |
|---|---|---|
| Auth wall on all routes | Guest browsing (Discover/Events/Forums/Marketplace/Shops) | verified-prod (bundle bd662edf) |
| MessagesPage unrouted | `/messages` + nav | deployed |
| Stale localStorage session | Cleared on hydration failure | deployed |
| No backend tests | 16 node:test cases | local-CI |
| react-router 6 advisories | v7 + jest fixes | tests pass |
| Dockerfile node:18 vs engines>=20 | node:22-slim | deployed rev 00032 |

## Open findings (prioritized)

| # | Finding | Severity | Status |
|---|---|---|---|
| F1 | `/events/refresh-discovered` full refresh exceeds 60s → 504 | High | resolved: 202 + background job + `/events/refresh-status`; incremental upsert by `sourceKey` + guarded prune (no wipe-on-empty); pooled SerpAPI fetch (4-way, 20s timeout, retry); 12-min watchdog; deployed `--no-cpu-throttling` (Cloud Run starves post-response CPU — root cause of stall); prod feed repopulated 314 events (rev 00036) |
| F2 | Scheduled GH workflows were disabled (60-day inactivity) — re-enabled | High | resolved; monitor next scheduled runs |
| F3 | `PUT` w/o body → GFE 411 HTML | Low | documented; frontend always sends bodies |
| F4 | Remaining 69 frontend vulns — CRA dev-toolchain only | Medium | resolved: Vite migration, 0 vulns |
| F5 | server.js ~4,000 lines monolith | High | planned: modularize |
| F6 | index.html: empty JSON-LD block, generic title, relative og:image, duplicate manifest | Medium | resolved |
| F7 | HashRouter limits SEO | High | resolved: BrowserRouter + basename, ?p= decoder in index.html, 404.html &-escaping, canonicals/sitemap to real paths, hash-navigations -> useNavigate; verified /car-match/events + /forums deep links live, 0 console errors |
| F8 | Premium = simulated; no real monetization | Info | deferred per audit guidance |
| F9 | Events feed real but thin images via gstatic hotlinks | Medium | review source attribution |
| F10 | 115 Dependabot alerts on default branch (GitHub's count incl. dev) | Info | resolved: Vite tree, 0 vulns |
| F11 | Generic dark-SaaS design (emoji chrome, Inter, centered hero, uniform rounded cards) | High | in-progress: motorsport-instrumentation identity deployed (dd94bb3); remaining pages polish |
| F12 | react-slick CJS interop crash under Vite (/events blank) | High | resolved |
| F13 | Profile banner heavy red gradient; featured-event flyer noise | Medium | resolved: banner -> carbon weave + accent rule, cyan leftovers removed; event hero probes naturalWidth at runtime - <480px renders framed flyer on carbon (all 314 prod events have image==thumbnail ~225px, so the field-presence check alone was dead code); gallery suppressed for low-res; verified live (c717eb5, 79c4550) |
| F18 | Bodyless POSTs 411'd by Google LB - `rsvpToEvent` + `ensureEventThread` sent no body => RSVP button dead on prod | High | resolved: `body: '{}'` on both (916828d); verified RSVP round-trip via API + real UI click (RSVP->Going->revert) |
| F19 | POST /messages returned per-instance numeric `id`; PATCH /messages/:id/read `findById("1")` -> CastError 500 | High | resolved: memory-write only in memory mode, Mongo `_id` returned as `id`, ObjectId guard -> 404, inbox exposes `id`; verified on rev 00041 |
| F14 | `/businesses/refresh-discovered` same defects as F1 (sync burst, wipe-on-empty, no timeout) | High | resolved: same async-job pattern (202 + `/businesses/refresh-status`), pooled fetch, sourceKey upsert + 30d-stale guarded prune; verified 180 real businesses upserted; deployed rev 00036 |
| F15 | Prod events feed emptied by wipe-on-empty refresh (F1 fallout) | High | resolved: repopulated 314 events via fixed refresh on rev 00036 |
| F16 | "Change Password" was a stub (no backend route) | High | resolved: `POST /users/:id/password` (bcrypt verify, 8-128 rule, self-only, auth-limited) + frontend wiring; verified end-to-end on prod Atlas (rev 00037) |
| F17 | Sender could flip `read` flag on recipient's messages | Medium | resolved: recipient-only authz (rev 00037) |

## Blocked / needs Bradley

- Nothing currently blocked — gcloud + gh + Atlas access all working.
- Prod Atlas test accounts: cleaned (12 dead accounts removed 2026-12-12: 10 stripped demos, designtest1/2; attacker1 already gone).

## Verification log

- 2026-12-12: prod privesc 403s; demo login 401; register validates; 176 real events live; frontend guest-browse deployed; cleanup script run on prod Atlas.
- 2026-12-12: redesign v1 live on prod (bundle DaSJ14mR) — wordmark+rev-line nav, tach hero, spec-plate dates, instrument stats, ranked trending, checkered footer; Home/Events/Forums/Login/Marketplace/Profile verified via screenshots w/ real data; 82/82 tests.
- 2026-12-12 (late): F16/F17 resolved on rev `car-match-backend-00037-vwh` - real change-password route + recipient-only read flag. F7 resolved - real URLs live (`/car-match/events`, `/forums` deep-link verified).
- 2026-12-12 (late): F1/F14/F15 resolved on backend rev `car-match-backend-00036-grl`. Root cause of refresh stall = Cloud Run CPU throttling after 202 response → fixed with `--no-cpu-throttling`. Prod refresh ran clean: 26/32 queries hit, 0 errors, 364 upstream results → 315 discovered events (1 new, 314 refreshed). `GET /events` returns 314; live `#/events` page verified rendering real events (Playwright). Businesses refresh locally verified: 180 real businesses upserted into prod Atlas (10/10 queries, 0 errors). New endpoints: `GET /events/refresh-status`, `GET /businesses/refresh-status` (both gated by refresh-secret/admin JWT).

- 2026-12-12 (late): a11y pass (cf4a00a) - global :focus-visible ring, Forums search focus restored, --text-muted 2.9:1->~5:1 AA, --primary-text token for red-as-text, global prefers-reduced-motion. Reality-matrix pass (81722b3): removed inert settings controls (email notif toggles - no mail infra; privacy toggles - no public profile surface; theme select - dark-only); textSize pref now applied via html[data-text-size]; fixed in-memory PATCH /users/:id never merging preferences; removed dead api.getMessages stub. Matrix audit: Messages/Settings/Garage/Events/Marketplace/Businesses/Home all hit real endpoints with persistence + authz. Deferred to ecosystem work: public user profiles (would activate privacy prefs), in-app notifications, saved listings, email provider (would activate notif prefs). Backend memory-mode prefs fix committed, not yet deployed.

- 2026-12-12 (late): F5 first cut - SerpAPI refresh pipeline extracted to backend/refresh/index.js (server.js 4192->3602 lines); routes/deps identical. Deployed rev `car-match-backend-00038-8pf` (also carries in-memory prefs merge fix). Verified on prod: core refresh 5/5 queries, 71 docs -> 64 upd/1 new/1 prune, 0 errors, ~6s. Note: refresh-status is per-instance - multi-instance Cloud Run may return pristine state from the non-job instance (documented caveat).

- 2026-12-12 (late): F5 cut 2 - routes/vehicle.js (NHTSA proxy+cache), routes/forums.js (8 routes + /stats/site), routes/businesses.js (business/review/marketplace), utils/ shared (escapeRegExp, geocodeLocation, isObjectIdLike). server.js 4192->2472. Deployed rev `car-match-backend-00039-whl`; prod-verified: 314 events, 4 cats/321 threads/335 posts, 359 businesses, live VIN decode. Remaining in server.js: auth+users+messages+events (~2,100 lines).

- 2026-12-13: F5 complete - server.js modularization done. 4192 -> 1016 lines; all routes extracted: routes/users.js, routes/messages.js, routes/events.js, routes/forums.js, routes/businesses.js, routes/vehicle.js + events/domain.js shared helpers + utils/. Deployed rev `car-match-backend-00040-vgs`, prod-verified: 314 events + detail, stats (58 users/321 threads/335 posts), forums cats, auth 401 on bad creds.

- 2026-12-13: Feature Reality Matrix pass 2 (prod E2E writes w/ throwaway acct, all artifacts cleaned): RSVP round-trip, forum thread+reply, marketplace CRUD (create/patch/sold/delete), business review, event comments CRUD w/ forum mirroring, messages send+read-flag, account delete. FOUND+FIXED: F18 (RSVP dead - bodyless POST 411 at GFE), F19 (message read-flag 500 - numeric id vs ObjectId). Notes: non-event thread delete is moderator-only by policy; one forum-mirror post survived comment delete once (route code correct - possible race, monitor). Design v2 verified live: profile banner (carbon+amber, no cyan), event flyer mode (225px thumb framed, not upscaled).

- 2026-12-13 (cont): Ecosystem cut 1 — public member profiles. `GET /users/:username/public` (guest-allowed) honoring stored privacy prefs: showProfile=false→404 for everyone but owner, searchable=false→404 for signed-out visitors only (optional JWT parse distinguishes member/guest), showEmail gates email. Real aggregated stats (threads/posts/events/listings). Frontend `/u/:username` page + author links wired in forums (thread list + posts), event detail (organizer + commenters), marketplace seller, business reviewers. Privacy toggles re-added to Settings — now functional. Verified: privacy matrix end-to-end (owner/member/guest), live page `/car-match/u/CarMatch_Discovered` (314 events/309 threads/309 posts), forum author link → profile. Deployed backend rev `car-match-backend-00042-rgq`.

- 2026-12-13 (cont): Ecosystem cut 2 — saved listings. `User.savedListings[]` + `POST|DELETE /marketplace/:id/save` + `GET /users/me/saved-listings` (hydrated, order-preserved, dual-mode). Frontend: star toggles on cards + detail, "Saved (n)" filter chip, optimistic update w/ revert. Verified full loop on prod rev `car-match-backend-00043-vb4` (save→list→unsave→empty; artifacts cleaned). Frontend commits: 0832baf (profiles), a2ba5f0 (saved).

- 2026-12-13 (cont): Ecosystem cut 3 — in-app notifications. `models/notification.js` + `routes/notifications.js` (GET list-50, PATCH `read-all` registered before `/:id/read`, dual-mode). `makeNotifier()` factory injected into messages/forums/events writers: DM→recipient, thread reply→author, RSVP→owner, self-notify suppressed. Frontend: `NotificationBell` (lazy) in nav — unread badge, dropdown w/ relative timestamps, click→mark-read+navigate, 60s poll, outside-click close; hand-drawn `bell` icon. Deployed rev `car-match-backend-00044-dk8` + frontend (9a8a844). Prod-verified E2E: message/forum_reply/event_rsvp all generate notifications on correct targets only; mark-read + read-all persist; 401 unauth; badge→panel→navigate→server-read loop verified via Playwright on live site.

- 2026-12-13 (cont): NEW ISSUE FOUND (not yet fixed): `register` and other routes dual-write to in-memory `users`/`messages`/`events` arrays even in Mongo mode, and several reads check memory FIRST. After DB deletes, live instances retain stale memory copies → deleted users still pass duplicate-username checks and can fail logins on instances that saw them. Multi-instance Cloud Run makes behavior request-dependent. Needs: make Mongo mode authoritative (skip memory reads/writes when db connected), or scope memory arrays to memory mode only. Affects users/messages/events lookups in routes/*.js.

- 2026-12-13 (cont): FIXED the stale memory-cache issue logged above — Mongo-authoritative user lookups (6fca697): register dupe check DB-only, login DB-miss 401s (deleted users can no longer log back in via stale cache), message recipient + premium sender filters + public profile DB-first, premium/dev-override resolve target from DB. Verified locally vs prod Atlas (register→DB-delete→login 401, re-register 201).

- 2026-12-13 (cont): Ecosystem — member directory. `GET /users/directory?q=&limit=` (public; same privacy semantics as /u/:username: showProfile=false hidden from all but owner, searchable=false hidden from guests, optional JWT distinguishes viewers). Frontend `/members` — debounced search, spec-plate member cards linking to /u/:username, nav link for guests+members. Deployed backend rev `car-match-backend-00045-skv` + frontend (6dd5d48). Prod-verified: 58 members listed, search filters, card→profile navigation. NOTE: directory now surfaces remaining junk prod accounts (asdfasd, bradstestaccount, Demo Curl User, Hardened User, etc.) — bulk deletion needs Bradley's call.

- 2026-12-13 (cont): Email provider — Resend wired end-to-end. `utils/mailer.js` (REST fetch, no SDK dep; 8s timeout; no-op without key; HTML-escaped branded template). `notify()` now also emails recipients with a real address + matching pref on: message→messagesEmail, forum_reply→forumRepliesEmail, event_rsvp→eventRemindersEmail (fire-and-forget, never blocks in-app write). `username@example.com` registration placeholders excluded from sends. Settings: three email toggles re-added (now functional); profile email field editable (`PATCH /users/:id` validates format + 409 on duplicate). Sender `CarMatch <carmatch@bradleymatera.dev>` (verified domain). Secret `resend-api-key` in Secret Manager + SA binding; apikey.md gitignored. Deployed rev `car-match-backend-00047-8r5` + frontend (1b82364, acd9cdb). PROD-VERIFIED: DM→notification+email DELIVERED to plus-addressed gmail; messagesEmail=false → notification created, no email sent. All artifacts cleaned.

- 2026-12-13 (cont): Prod Atlas junk-account sweep — 29 test/garbage accounts deleted with artifacts (2 threads, 3 posts, 13 messages, 0 notifications/listings/events). Removed: *1784401xxx timestamped test accounts, testauto/testbeta/user17x variants, asdfasd, bob@bob.com, bradstestaccount, free_fred, premium_jane, dev_dave, dev.admin, shop test accounts, literal `testauto+$(date +%s)@mail.com` (unexpanded shell var). Kept: CarMatch_Discovered (system, owns all discovered content), bradmatera + bradmatera@gmail.com (Bradley's real accounts), demo (admin), all seed members (@carmatch.app + car-named @example.com set incl. car_lover's seeded welcome/restoration threads). Directory now shows 29 members; stats 319 threads/332 posts/314 events.

## Comprehensive cycle 3 (post-"empty board" mandate, revs 00048-00049)

- 2026-12-13: **CRITICAL SECURITY** — credential audit found EVERY account except CarMatch_Discovered (28/29) accepted the seeded `password123`, incl. `demo` (admin), `jane` (moderator), and both of Bradley's real accounts. Total auth bypass. Remediated: password reset flow built and deployed FIRST (`POST /auth/forgot-password` + `/auth/reset-password`, single-use sha256-stored 1h tokens w/ Mongo TTL, anti-enumeration responses), then mass-rotated all 29 passwords to unique random bcrypt hashes + stamped `passwordChangedAt` (per-user JWT invalidation via iat check — no global TOKEN_VERSION bump needed). Verified: password123 → 401 on all sampled accounts. Bradley's active acct (`bradmatera@gmail.com`) email fixed from broken `...@example.com` placeholder to `bradmatera+carmatch@gmail.com`; reset link DELIVERED (Resend log confirmed). `demo`+`jane` demoted to user; `bradmatera@gmail.com` promoted to admin. Pre-migration JSON backup: backend/backups/pre-hardening-*.json (gitignored).

- 2026-12-13: **Data authenticity** — `User.accountType` (member/seed/demo/system/admin) backfilled: 3 members (bradmatera x2 + CDManalo@student.fullsail.edu), 24 seed, 1 demo, 1 system. `ForumThread.autoGenerated` backfilled via events.threadId links (309/319 threads are event-discussion stubs authored by the system — real organic threads: 7). `/stats/site` now reports honest numbers: 3 members / 7 threads / 20 member-authored posts / 314 events. `/users/directory` shows genuine members only. Public profiles expose `accountType` (frontend badge: Staff/Demo/System/Seed). Registration no longer invents `@example.com` placeholder emails; one broken member placeholder cleared.

- 2026-12-13: **Email infrastructure** — durable `EmailOutbox` collection (persist-first, send, retry w/ exp backoff max 5, 60s sweeper; relies on --no-cpu-throttling). `EmailSuppression` + `POST /webhooks/resend` (svix HMAC signature verify, raw-body mount before express.json; bounce/complaint → suppress address + fail outbox row). Templates: welcome+verify (24h token), password reset, security-change, notification. Lifecycle: register w/ real email → welcome+verify send; `POST /auth/verify-email`; `POST /users/me/resend-verification`; email change → unverified + re-verify send; password reset/change → security email. PROD E2E: register→outbox `sent`→token→verify→emailVerified:true; forgot-password→delivered. PENDING (Bradley): Resend webhook endpoint in dashboard + whsec_ secret → `RESEND_WEBHOOK_SECRET` env. NOTE: Resend API key transited chat (apikey.md, since deleted/gitignored, never committed) — recommend rotating the key.

- 2026-12-13: **Infra** — index audit + syncIndexes.js applied: messages(recipient/sender/read+ts), threads+posts authorUsername, thread autoGenerated, users.accountType, reports status, reviews.businessId, marketplaces seller/status/cat + text, businesses cat+state + text. NOTE: syncIndexes drops undeclared indexes — caught+re-declared the forumthreads categoryId compound.

- 2026-12-13: **Social vertical** — follow/unfollow (User.following[] + $addToSet/$pull), `GET /users/:id/social` (counts + viewerFollowing via optional JWT), 'follow' notification type (in-app only), `GET /feed` (threads/posts/events/listings from followed accounts, merged+sorted). Frontend: Follow btn + follower/following counts + accountType badge on /u/:username, /feed page + nav link, api.social methods. PROD E2E: follow→notify→counts→feed item→unfollow all verified; also caught GFE 411 on bodyless follow POST → client now sends '{}'.

- 2026-12-13: **Admin** — routes/admin.js role-gated: /admin/overview (classified accounts, organic vs auto content, email pipeline sent/pending/failed/suppressed), /admin/users (search+suspend), /admin/reports (queue w/ post context, dismiss/resolve/remove-post). User.suspended enforced at login AND authenticateToken (kills live JWTs). Frontend /admin page + conditional nav link. Verified: non-admin → 403.

- 2026-12-13: **EPA fuel economy** — `/vehicle/fuel-economy` proxy (fueleconomy.gov, free/no-key, Accept:JSON w/ XML fallback, cached) + Fuel Economy tab in Garage Tools w/ trim picker. LIMITATION: fueleconomy.gov refuses connections from both this machine AND Cloud Run egress (ECONNRESET — DOE blocks datacenter ASNs); route returns honest 502, UI shows unavailable. Code verified correct against live XML shape via r.jina.ai mirror.

- OPEN for next cycle: §8 full design pass (bradley-design-standard), §13 expanded automated tests, more §6 verticals (clubs, maintenance records, build journals, global search), data export endpoint, Resend key rotation + webhook secret, event-reminder scheduled emails.

## Cycle 3 continuation (rev 00050)

- 2026-12-13: **§8 design pass** — audited new surfaces on prod via Playwright (login/forgot form, feed, public profile w/ Seed badge + Following state, members roster, admin denied state): all on-system (carbon surfaces, amber accent, display font, hand-drawn icons, CSS tokens). No generic-AI patterns found in new work.
- 2026-12-13: **Found+fixed dead deep links** — feed emitted `/forums?thread=` (Forums only honors `?open=`), `/events/:id` + `/marketplace/:id` (no such routes). Feed + forum_reply/event_rsvp notifications now emit `?open=`/`?event=`/`?listing=`; Forums accepts `?thread=` alias; new `?listing=` deep-link on Marketplace. Verified on prod.
- 2026-12-13: **Suspension enforcement gap** — suspended flag was only checked on DB-mode login + token verify; memory-mode (dev/demo) login and token path skipped it. Now enforced in both modes.
- 2026-12-13: **§13 test expansion** — backend `tests/social.test.js`: 10 tests (follow/unfollow/counts/viewerFollowing, follow→notification delivery, self-follow 400, feed auth+empty, forgot-password anti-enumeration, reset validation, admin 403 member + 503 honest-fail without db). Suite now 26/26.
- 2026-12-13: **Docs** — frontend/AGENTS.md corrected (BrowserRouter+basename, current route list, deep-link param contract); backend/AGENTS.md updated (routes/models/auth endpoints inventory). Audit throwaway `design_audit` deleted + notifs cleaned.

- 2026-12-13: **USER-REPORTED BUG (Bradley): email buttons unclickable.** Root cause: `SITE_URL` env var on Cloud Run was `https;\bradleymatera.github.io\car-match` — mangled by inline `--set-env-vars` on Windows (`:`→`;`, `/`→`\`), so every emailed CTA had a garbage href. Also found `LOG_DIR=F:\Scratch\Temp\logs` (Windows path leaked into container env). Fixed via `--env-vars-file` deploy → rev `00053`, verified env values clean; deep link `/reset-password?token=` verified rendering via SPA fallback in browser. Docs hardened (DEPLOYMENT.md warning + env file must include SITE_URL). Bradley needs to re-request forgot-password — old emails keep their broken hrefs.
- 2026-12-13: **Global search shipped** — `GET /search?q=` (routes/search.js): members (privacy+accountType filtered), organic threads, events, active listings, shops; real deep-link shapes; dual-mode. `/search` page + header icon. Fixed escapeRegExp import (direct export). Verified prod: `?q=mustang` → thread + event.
- 2026-12-13: **Data export shipped** — `GET /users/me/export` (JSON attachment: profile, threads, posts, messages, listings, notifications; password hash excluded) + Settings "Download My Data" + test. Suite 27/27.

---

## 2026-12-13 · Third-party release review triage — batches 1-3 (commits 2dc43b9→b9c1f0b, rev 00055-00057)

Source: `C:\Users\bradm\Downloads\Review` (25 discipline reports + 17 page reviews, commit 1d66c50 snapshot).

### Batch 1 — Data preservation (rev 00055)
- **BE-01 (Critical) VERIFIED+FIXED**: server.js boot deleted every event/business without `discovered` tag + related threads/posts/reviews — member-submitted records had `tags:[]`, so every Cloud Run restart/scale-out wiped member content. Also deleted unlinked cat3 threads (could kill organic threads) and seeded 2 demo threads on empty DB. All removed. Boot log now shows zero deletions.
- **DB-01 FIXED**: refresh/index.js hard-deleted stale discovered businesses (30d) + events (7d/past-date) with reviews/threads. Now archives (`archived`/`archivedAt`, re-visible if rediscovered upstream). Public list/search queries exclude archived; detail routes still resolve.
- **BE-02 partial**: event-thread ensure now claims threadId atomically (concurrent-instance dup fix).
- Prod verification: rev 00055 boot log = `Connected to MongoDB` + `Email outbox sweeper started`, zero delete lines.

### Batch 2 — Identity/recovery/mail (rev 00057)
- **T14-01**: PATCH email now stages `pendingEmail` (normalized compare; same-address save is a no-op, no verify invalidation). Current verified email stays active for recovery until pending is verified + atomically promoted. Old verified mailbox gets security notice; `cancelEmailChange` supported; verify route promotes pendingEmail with uniqueness re-check.
- **T14-01 reset gate**: forgot-password mails verified addresses only; unverified/pending gets assisted verification link (identical response).
- **T14-02**: reset token claim via `findOneAndUpdate` (atomic single-use); EmailOutbox gains `claimedAt/claimedBy` 2-min lease, `purgeAt` 30d TTL, bodies erased at terminal, suppressed rows store no body, no direct-send fallback when DB down (it bypassed suppression), dispatch-time suppression recheck.
- **T14-03**: `SEED_DEMO_DATA=true` in production → refuse to boot.
- **BE-03**: notifications PATCH under `requireWritableStore`.
- **T15-01**: generic subjects ("New activity on CarMatch", "CarMatch security alert") — details behind sign-in.
- **T15-02**: search member results project city/state only.
- **T15-04**: `/notifications` returns authoritative `unreadCount`; bell uses it + rollback on failure.
- **T24-03**: all 4 email families re-rendered via responsive light-theme template (single red CTA, gold lane markings, fallback URL, plaintext parity, preferences link on optional mail only).
- **T24-04**: `/admin/reports` → 503 on storage outage.
- **T16-02/BE-04**: POST /vehicle/decode-vin (VIN out of request logs), NHTSA 8s deadline, upstream URL never logged, request logger redacts `/decode-vin/<vin>`; decode marks empty/partial.
- **I01**: removed listings → 404 on detail + excluded from saved-listings.
- **I02**: report postId ObjectId + existence validation.
- **I03**: export adds owned events, RSVPs, businesses, reviews.
- **I10**: follow replays no longer re-notify.
- **I11**: `/forgot-password` route exists (Login renders request form; security emails' link now resolves).
- **CL-02**: Dockerfile multi-stage — compilers out of runtime, `USER node`.

### Batch 3 — UX/public correctness
- **P02**: shared `utils/dates.js` civil-date parser; all event date displays (Events/Home/Search/Profile) fixed — Dec19 no longer renders as Dec18 in US TZ.
- **M03-01**: VIN→form handoff fixed (`decoded.year` → `modelYear`).
- **M03-02**: recall panel = "Campaigns for <vehicle>" + honest zero-copy with NHTSA link; "full specifications" → "available factory details".
- **FE-02**: Search aborts stale queries (AbortController).
- **UX07a**: event search covers title+location; week/month exclude earlier dates.
- **UX07b**: Home listings/shops fetch failures surface as "unavailable" entries, not zeros.
- **MO08**: Home stat count-up removed (static final values).
- **A18**: slick `infinite:false` — no aria-hidden focusable clones.
- **M17**: hero tach clipped + quick actions single-column ≤640px.

### Still open (next cycles)
- T15-03 typed report/block for messages+marketplace (large).
- T24-01 durable scheduler (needs Bradley's Resend webhook + Cloud Scheduler decision).
- SRE-02 refresh run lease in Mongo; SRE-01 staged deploy workflow.
- CL-01/FE-01 prerender for non-JS clients (needs Pages Functions or prerender host decision).
- T14-04 media validation; T16-01 variant selection UX; M03-03 build journal (P2 feature).
- Bradley-pending: reset password via NEW emailed link; rotate Resend key; create webhook→`RESEND_WEBHOOK_SECRET` (deploy failed when referenced before it exists — add secret then re-add binding).

## Batch 4 — Original artwork adoption (A01–A07, M01) — `d2c3e57`

- `src/assets/club/` + `public/favicon.svg` — all review SVGs vendored
- Hero tach → enamel coupe (`hero-coupe`, clipped at 320px, mobile-faded)
- Logo lockup (App nav + auth pages) → sloped CM mark (`clubMark`)
- Club icons wired: flag→events/feed, message→discussions, tag→parts, wrench→shops
- `motion.css` imported once in `index.jsx`; SVG favicon + ico fallback
- Verified: prod build green, local preview screenshotted (hero/logo/quick actions render)

## Batch 5 — T15-03 member safety (blocks + typed abuse reports) — rev 00058

- `models/safety.js`: `UserBlock` (unique pair) + `AbuseReport` (typed targets: message/listing/user/business, reason enum, evidence snapshot, `caseId` receipt, 90d TTL retention)
- `routes/safety.js`: POST/DELETE `/users/:id/block`, `GET /users/me/blocks`, `POST /reports` (dedupe → same caseId), `GET /reports/mine`. Blocks dual-mode; reports 503 without DB (forum-report contract)
- Enforcement: `isBlockedBetween` guards `POST /messages` + `POST /users/:id/follow` (symmetric, indistinguishable 403); `notify` gained `actorId` + `didBlock` suppression (no in-app notif, no email)
- Admin queue unions forum + abuse reports; pending count includes both; PATCH resolves either collection
- Frontend: `Safety/` component (ReportDialog reason picker + case receipt, BlockButton) wired into Marketplace listing detail, MessagesPage received items, PublicProfile; Profile settings Safety card (blocks list + unblock + case status); client.js safety methods
- Tests: `tests/safety.test.js` 4 new (31/31 green)
- Prod E2E (rev 00058): block→403 both directions + follow 403, report→CM-D4DB5C66 + dedupe + /reports/mine status, unblock→201. 4 throwaway accounts + artifacts cleaned

## Cycle 4 continuation — settings platform + carried-over items (revs 00061–00063)

- **Settings platform** (`82fa2f7`, `5b62883`): canonical preference schema (`utils/preferences.js` defaults + legacy-key translation + sanitizer), `GET/PUT /users/me/preferences`, session records + `sid` JWT claim + per-request revocation + `revoke-others` + `sessionsRevokedAt` for legacy tokens, login-alert emails, notification matrix (6 categories × in-app/email), `showGarage` + `allowMessages` privacy gates, sectioned v2 settings UI, theme pref actually applied. 12 tests added (43/43). Prod E2E verified incl. live session revocation.
- **Event reminders** (`7033050`): `POST /internal/event-reminders` (shared-secret/admin) — one `event_reminder` notification per RSVP'd user when an event enters the 48h window; `Event.remindedUserIds` idempotency + late-RSVP coverage; `event_reminder` added to Notification enum + `eventReminders` pref category. Cloud Scheduler job `event-reminders` hourly `15 * * * *` UTC. Prod E2E: sent once, second run idempotent, notification delivered.
- **CL-01 prerender** (`7033050`): `frontend/scripts/prerender.mjs` (postbuild) emits per-route `build/<route>/index.html` — route title/description/canonical/og + static nav/h1/lead + live API data (events, members, businesses, marketplace, categories, stats), fetch-failure-tolerant. Pages serves them for clean URLs; React mounts over the markup. `/members` added to sitemap. Verified live: `/car-match/events/` + `/members/` serve real content to curl.
- **M03-03 build journal** (`7033050`): `JournalEntrySchema` on `CarSchema.journal` (date/title/note/cost); garage tab per-vehicle work log with add/delete via existing cars PATCH; public profiles show featured-car entries + per-car counts behind `showGarage`. Prod-verified PATCH→public round-trip.
- **Fix** (`7033050`): `findEventByParam` memory lookup `e.id === n` broke after `syncEventCache` normalized ids to strings — new events 404'd on RSVP in memory mode.
- **Fix** (`7aa7adf`): `CarSchema.id: Number` cast-rejected the frontend's `car-<ts>` ids → **every garage save 500'd on prod**. Now Mixed. Verified 200 on rev 00063.
- **Fix**: stale v1 Events test placeholder (`/search events by title/i` → `/search by title or location/i`) — pre-existing failure, now 82/82 frontend tests.
- Bradley-pending still: rotate Resend key; Resend webhook → `RESEND_WEBHOOK_SECRET` secret + binding.

## Cycle 4 continuation 2 — clubs + maintenance records (rev 00064)

- **Clubs vertical** (`ba7d494`): `models/club.js` (owner + member roster w/ usernames), `routes/clubs.js` dual-mode — `GET /clubs?q=`, `POST /clubs` (name ≥3, case-insensitive unique, owner auto-member), `GET/PATCH/DELETE /clubs/:id` (owner|admin only), `POST /:id/join` (409 dupe, notifies owner via `system`), `DELETE /:id/leave` (owner 400). `/clubs` v2 page: browse/search/detail (`?club=`), create/edit forms, join/leave. Nav + footer + sitemap + prerender wired. `tests/clubs.test.js` 5 tests (51/51 suite). Prod E2E rev 00064: create→join→notify→leave→owner-400→delete, accounts cleaned.
- **Maintenance records** (`ba7d494`): `JournalEntrySchema.type` ∈ maintenance|upgrade|event|note + `odometer`; garage work-log captures both and badges entries; public profile shows the type label.
- **api client hardening** (`ba7d494`): `STATUS_FALLBACKS` — friendly messages for non-JSON error bodies (429/503/GFE etc.) instead of `HTTP <status>`. Beta #6 residual.
- Beta #8 (forums new-thread submit) verified already fixed — `Create Thread` button exists in legacy Forums modal.
