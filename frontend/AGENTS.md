# AGENTS.md — frontend/

React 19 SPA (Vite 8) deployed to GitHub Pages. See root `AGENTS.md` for the big picture.

## Run

```bash
npm i
npm start                      # vite dev — http://localhost:3000/car-match/
npm run build                  # vite build → ./build
npm test                       # vitest run
npm run preview                # serve the production build locally
```

## Layout

- `index.html` (root) — Vite entry HTML with all SEO/meta/JSON-LD. `src/index.jsx` — React entry. `src/App.jsx` — root component, `BrowserRouter` w/ `basename` = Vite `BASE_URL`, route table.
- `src/api/client.js` — **the only module that talks to the backend**. All fetch calls live here. Add new endpoints here; do not `fetch` from components.
- `src/context/AuthContext.jsx` — session state (`currentUser`, `token`, `login`, `logout`, `updateCurrentUser`). Token + user persisted in `localStorage` (`authToken`, `currentUser`). Hydrates on mount via `api.getCurrentUser()`; clears stale session on failure.
- `src/components/<Feature>/` — one folder per feature: `Home`, `Events`, `Forums`, `Profile`, `MessagesPage`, `Login`, `SignUp`, `Layout`, plus design-system primitives (`Container`, `Flex`, `Grid`, `Section`, `Spacing`). Each has `index.jsx`, `<Feature>.css`, and usually a `README.md`. Tests live as `*.test.jsx` beside components.
- `src/utils/seo.js` — `applySEO({ title, description, canonical, jsonLd })` per page. `src/utils/analytics.js` — `trackPageView`.
- `public/` — manifest, robots.txt, static assets (copied verbatim into `build/`).

## Routing

`BrowserRouter` with `basename={import.meta.env.BASE_URL}` (a `404.html` SPA-fallback redirect makes deep links work on GitHub Pages). Routes in `App.jsx`:
- Guests (logged out) can browse `/` (Discover), `/events`, `/forums`, `/marketplace`, `/businesses` (Shops), `/members`, `/u/:username`, `/vehicle-lookup` (Garage Tools), `/login`, `/signup`, `/reset-password`, `/verify-email`. Components gate authed actions individually; protected-only pages redirect to `/login`.
- Logged in: all of the above plus `/feed`, `/messages`, `/profile`, `/settings`, `/admin` (admin role only).
- Deep-link params: `/forums?open=<threadId>`, `/events?event=<id>`, `/marketplace?listing=<id>` — feed items and notifications emit these shapes.

## API base URL resolution (`src/api/client.js`)

Priority:
1. `import.meta.env.VITE_API_BASE_URL` (build-time; the deploy workflow maps repo variable `REACT_APP_API_BASE_URL` → `VITE_API_BASE_URL`).
2. If on `github.io` → the Cloud Run backend URL.
3. Else → `${protocol}//${hostname}:3001` (local dev).

Changing the backend URL = rebuild + redeploy the frontend (it's baked at build time).

## Env (build time)

- `VITE_API_BASE_URL` — backend URL (Cloud Run `*.run.app`). `.env.development.sample` shows local wiring.
- `VITE_GA_MEASUREMENT_ID` — optional GA4 measurement ID.

## Deploy (GitHub Pages)

- Workflow: `.github/workflows/deploy-frontend.yml`. Runs on push to `main` + `workflow_dispatch`.
- Reads repo **variables** `REACT_APP_API_BASE_URL` and `REACT_APP_USE_REAL_EVENTS` at build time.
- Publishes `frontend/build` to the `gh-pages` branch via `peaceiris/actions-gh-pages`.
- Live URL: https://bradleymatera.github.io/car-match/
- Manual: `cd frontend && npm run deploy` (uses `gh-pages` package, requires `homepage` in `package.json` which is set).

## Conventions

- Plain CSS, component-scoped. No Tailwind. Global vars/resets in `src/global.css`.
- Functional components + hooks. Context for auth only.
- All backend calls go through `src/api/client.js`. Components consume `api.*` methods + read `currentUser`/`token` from `AuthContext`.
- Loading state: components that fetch should show a loading indicator (spinner/skeleton) — important because the backend is on Cloud Run and may have a rare ~1-5s cold start (mitigated by the keep-warm workflow).
- Files with JSX use `.jsx`; `import.meta.env` (not `process.env`) for env vars; tests use `vi.*` (Vitest), not `jest.*`.
- `eslint-plugin-security` with `security/detect-object-injection: error` is enabled — avoid dynamic property access patterns that trip it.

## Verification

- `npm run build` must succeed before pushing (CI also runs `npm audit`).
- If you change `api/client.js`, check every caller of the changed method.
- If you change routing in `App.js`, test both logged-out and logged-in states.
- After deploy: confirm the live site loads and can log in without multi-minute waits.
