# Feature maturity register — settings platform audit

Date: 2025. Branch: `feature/design-system-v2`. Workstream 1 of the
product-maturity directive: settings that actually control the experience.

Method: every preference and control in the codebase traced end-to-end —
stored → validated → enforced → surfaced in UI. A setting that is stored but
not enforced is listed as a defect.

## Findings (pre-change baseline)

| # | Area | Current state | Verdict |
|---|------|---------------|---------|
| F1 | Preference storage | `preferences.{notifications,privacy,display,connections}` subdoc on User | Partial |
| F2 | Validation | `PATCH /users/:userId` copies `preferences.*` verbatim — no type/enum checks, unknown keys persist | Defect |
| F3 | Defaults | Mongoose subdoc defaults only apply to new docs; stored partials read raw | Defect |
| F4 | In-app notifications | Always created for all 5 types | Gap — no user control |
| F5 | Email notifications | 3 category toggles enforced in `makeNotifier`; `follow`/`system` have no email path | Gap — partial granularity |
| F6 | Privacy — profile | `showProfile`, `searchable` enforced on `/users/:username/public` + `/users/directory`, both storage modes | Working |
| F7 | Privacy — email | `showEmail` gates email field on public profile | Working |
| F8 | Privacy — garage | `cars` array always returned on public profile | Gap — no gate |
| F9 | Privacy — messaging | Only blocks gate messages | Gap — no `allowMessages` pref |
| F10 | Blocking | `UserBlock` symmetric on messages, follows, notify suppression | Working |
| F11 | Sessions | Stateless JWT (1h), `tokenVersion` global kill, `passwordChangedAt` invalidation | Gap — no session records, no per-device revoke, no login history |
| F12 | Login alert email | None | Gap |
| F13 | Theme pref | `display.theme` stored, never applied | Defect — stored not enforced |
| F14 | Text size pref | `display.textSize` applied via `data-textSize` in App.jsx | Working |
| F15 | Settings UI | Single-column mix in Profile v2 `settings` tab: identity, visibility, notifications, safety, password, export, delete | Gap — no sessions UI, no granular notification matrix, no garage/messaging prefs |

## Design decisions for the platform build

- Canonical preference doc: `backend/utils/preferences.js` — one place
  defines defaults, allowed values, and the sanitizer. Both PATCH
  `/users/:userId` and a dedicated `PUT /users/me/preferences` run through it.
- Backward compat: legacy flat keys (`messagesEmail` etc.) are translated by
  the merge function — no data migration needed.
- Notifications become a category × channel matrix:
  `inapp`/`email` × {messages, forumReplies, follows, eventRsvps,
  eventReminders, system}. Security emails (password/email change, login
  alert) bypass the matrix and are controlled by `security.loginAlerts`.
- Sessions: `Session` model + in-memory array fallback. JWT gains `sid`.
  Middleware verifies session only when `sid` present (old tokens expire in
  ≤1h anyway); `sessionsRevokedAt` on the user doc kills legacy tokens via
  `iat` comparison.
- Privacy additions: `showGarage` (gates `cars` on public profile),
  `allowMessages` ∈ {everyone, followed, none} (enforced in `POST /messages`).

## Verification matrix — setting → stored → enforced → tested

All checks green on `feature/design-system-v2` (memory mode; Mongo mode shares
the same code paths via `mergeWithDefaults`). `tests/settings.test.js` = 12
cases; full suite 43/43.

| Setting | Stored at | Enforced at | Verified |
|---------|-----------|-------------|----------|
| notifications.inapp.<cat> | `preferences.notifications.inapp` | `makeNotifier` gates record creation | test + manual |
| notifications.email.<cat> | `preferences.notifications.email` | `makeNotifier` gates outbox enqueue | test (flag path) |
| privacy.showProfile | `preferences.privacy` | `/users/:u/public` 404, `/users/directory` filter | existing tests |
| privacy.searchable | `preferences.privacy` | anonymous public profile + directory | existing tests |
| privacy.showEmail | `preferences.privacy` | email field on public profile | existing tests |
| privacy.showGarage | `preferences.privacy` | `cars` stripped on public profile (owner exempt) | test + manual |
| privacy.allowMessages | `preferences.privacy` | `POST /messages` 403 (none / non-followed) | test + manual |
| security.loginAlerts | `preferences.security` | `/login` sends sign-in alert email | code path; real email absent in memory mode |
| display.theme | `preferences.display` | `App.jsx` → `html[data-theme]` → v2.css palette | manual (bg rgb flip verified) |
| display.textSize | `preferences.display` | `html[data-textSize]` (pre-existing) | manual |
| sessions | `Session` model / `sessions[]` | `authenticateToken` sid live-check | test + manual (401 after revoke) |
| revoke-others | sessions + `user.sessionsRevokedAt` | kills sid sessions + legacy iat<cutoff tokens | test + manual |

Endpoints added: `GET/PUT /users/me/preferences`, `GET /users/me/sessions`,
`DELETE /users/me/sessions/:sid`, `POST /users/me/sessions/revoke-others`.
JWT now carries `sid`; password change revokes all sessions
(`reason: password-change`); account deletion marks sessions
`account-deleted`.
