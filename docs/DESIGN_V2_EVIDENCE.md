# Design v2 — Evidence Pack & Departure Ledger

Branch: `feature/design-system-v2` · Mandate: `CarMatch-Devin` package (21 approved screens, 42 reference JPGs at 1440/390px).

## Switch / rollback

- `?design=v2` query param activates the parallel `V2App` route table; persisted via `DesignProvider` (`src/design/context.jsx`, localStorage).
- Default render path is unchanged v1. Revert instantly by clearing the param/localStorage — no deploy or migration needed.
- Rollback: revert commit `63e1204` (+ follow-up fix commit) or remove the query param; all data/API routes untouched.

## Screen ledger

| Route | v2 screen | Data source | Departure |
|---|---|---|---|
| `/` | `v2/Home.jsx` | site stats, forum categories/threads, events, listings, businesses | none |
| `/events` | `v2/Events.jsx` | `api.getEvents` | **delegated**: `?event=`/`?manage=` render v1 `Events` inside v2 chrome (calendar, create/edit/cancel, RSVP, comments preserved) |
| `/forums` | `v2/Forums.jsx` | categories + threads | **delegated**: thread detail view → v1 `Forums` inside v2 chrome (replies, pagination, moderation preserved) |
| `/marketplace` | `v2/Marketplace.jsx` | listings | **delegated**: listing detail/create/edit → v1 dialogs inside v2 chrome |
| `/businesses` | `v2/Businesses.jsx` | directory + search | `?biz=` deep link added to v1 `BusinessDirectory` for detail delegation |
| `/members` | `v2/Members.jsx` | member directory | none |
| `/u/:username` | `v2/PublicProfile.jsx` | public profile + stats | human variant of mock's system publisher; system provenance shown via accountType |
| `/vehicle-lookup` | `v2/VehicleLookup.jsx` | v1 `VehicleLookup` embedded in v2 pane | all 5 tools keep v1 forms/results (NHTSA paths unchanged) |
| `/search` | `v2/Search.jsx` | `/search` API | real tabs per result group, `?q=` deep link, abort handling |
| `/feed` | `v2/Feed.jsx` | `/feed` + RSVPs + directory | none |
| `/messages` | `v2/Messages.jsx` | inbox/sent/system/unread | conversation thread delegates to v1 detail |
| `/profile` (+4 tabs) | `v2/Profile.jsx` | full account surface | all 5 tabs functional; garage CRUD, settings incl. export/delete/safety/password |
| `/login` | `v2/Login.jsx` | real auth | `remember-me` now alters persistence (sessionStorage when unchecked) |
| `/signup` | `v2/SignUp.jsx` | 3-step real flow | visual system carried across all steps |
| `/reset-password` | `v2/ResetPassword.jsx` | token states | missing/expired/valid states per mock |
| `/verify-email` | `v2/VerifyEmail.jsx` | token states + resend | added real `resendVerification` control |
| `/admin` | `v2/Admin.jsx` | overview/reports/users | mock's extra tabs (imports/delivery/audit) folded into existing 3 capabilities; server auth unchanged |

## Fixes found during verification pass

- `.v2-links` was flex only on home — wrapped on every interior page → global flex.
- `.v2-paper .v2-btn` overrode ghost-button color → white "Sign out" on ivory. Added `.v2-btn.v2-ghost{color:var(--fg)}`.
- v1 `Events`' `position:fixed; z-index:-1` `.events-bg` painted over the v2 header on delegated views → `.v2-header` now `position:relative; z-index:5; background:var(--bg)` (transparent on home).
- `vite preview` locks `build/assets` on Windows — `npm run build` intermittently EPERM; kill the preview before building.
- Admin: failed report/member fetches left perpetual "Loading…" → explicit error states.
- Members/Feed "suggested" lists included the viewer → filtered out.
- Mobile: icon links shrank to 0 width (flex-shrink) → `flex-shrink:0`; sign-out moved into the collapsed menu ≤950px; Inbox/Members/Journal/Staff added to mobile menu so nothing is lost.
- Footer "Join free" shown to signed-in users → "My profile".
- `prefers-reduced-motion` honored (transitions/scroll-behavior).

## Viewport matrix (documentElement.scrollWidth vs width, 11 routes)

`design-evidence/viewport-matrix-final.json`: **all clean** at 320, 375, 390, 430, 768, 950, 951, 1024, 1060, 1061, 1180, 1280, 1440, 1920.

Intermediate-band departures from the mock's two-state layout:

- **951–1060px**: hamburger collapse begins at 1060px instead of 950px — the desktop nav + full member controls measurably overflowed (evidence: viewport-matrix.json first pass, +107–237px). Layout tokens still transition at 950px.
- **1061–1280px**: tightened nav/link gaps and compact sign-out button — without it 1024/1180 overflowed.
- **≤430px**: "Inbox"/"Staff" header text links hide (still reachable via burger menu + footer).

## Screenshots captured (design-evidence/*.jpg)

home (1440+390, verified earlier), events, forums, login, profile (+garage/settings/events/messages tabs), feed, messages, admin, marketplace, businesses, members, search, u/jane, vehicle-lookup, mobile header/nav-open, events-manage delegation. All against the production build (`vite preview`) with the local in-memory backend (`demo`/`password123` admin account).

## Known limitations / honest gaps

- **Delegated drill-downs** retain v1 styling inside v2 chrome (event detail/manage, forum thread, listing detail, business detail, message thread). Visually mixed on those views — largest remaining departure.
- **42-image pixel comparison** not performed as an automated diff; verification was per-screen visual inspection against references. Dynamic data (empty in-memory backend) means several screens show honest empty states instead of the mocks' populated fixtures.
- In-memory backend: admin overview/reports and `/reports/mine`, `/users/me/blocks` return 503/404 offline — UI now reports those honestly rather than hanging.
- 320px events flagged once (+29) as a font-loading race; re-probe showed no offender.
- Cross-browser/device checks (Safari, Android hardware) not run — Chromium emulation only.
- Production `SITE_URL`/`SEED` conflicts, `resend-webhook-secret`, Resend key rotation remain Bradley-side actions (unchanged by this batch).
