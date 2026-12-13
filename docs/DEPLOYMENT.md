Deployment Guide

Overview
- Frontend: Deployed to GitHub Pages via GitHub Actions.
- Backend: Hosted on Google Cloud Run (free tier) as a container. GitHub Pages cannot host a backend.
- Keep-warm: A GitHub Actions workflow pings `/health` every 5 minutes so the Cloud Run instance stays warm and users never hit a cold start.

Frontend (GitHub Pages)
- Workflow: `.github/workflows/deploy-frontend.yml`
- Repo Variables (Settings → Secrets and variables → Actions → Variables):
  - `REACT_APP_API_BASE_URL`: your backend base URL (the Cloud Run `*.run.app` URL)
  - `REACT_APP_USE_REAL_EVENTS=true`: fetch events from backend (mock kept for demo richness otherwise)
  - `CLOUD_RUN_URL`: same backend URL, used by the keep-warm workflow
- Deploys from `main` only. You can also trigger a manual run via Actions (workflow_dispatch).
- App URL: `https://bradleymatera.github.io/car-match/`

Backend (Google Cloud Run)

Prerequisites:
- A GCP project with billing enabled (the free tier requires a billing account on file but does not charge as long as you stay within limits).
- `gcloud` CLI authenticated with permissions on the project.
- Google Cloud APIs enabled: `run.googleapis.com`, `artifactregistry.googleapis.com`, `cloudbuild.googleapis.com`.

One-time setup:
1) Create (or pick) a GCP project and link billing:
   ```
   gcloud projects create car-match-prod-bm --name="Car Match Prod"
   gcloud billing projects link car-match-prod-bm --billing-account=<BILLING_ACCOUNT_ID>
   gcloud services enable run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com --project=car-match-prod-bm
   ```
2) Create an Artifact Registry Docker repo:
   ```
   gcloud artifacts repositories create car-match \
     --repository-format=docker --location=us-central1 --project=car-match-prod-bm
   gcloud auth configure-docker us-central1-docker.pkg.dev --project=car-match-prod-bm
   ```

Deploy (build + push + run):
3) Build and push the image (Cloud Build builds the `backend/Dockerfile` in GCP):
   ```
   gcloud builds submit ./backend \
     --tag us-central1-docker.pkg.dev/car-match-prod-bm/car-match/backend:latest \
     --project=car-match-prod-bm
   ```
4) Create an env-vars file (gitignored) so values with commas survive intact. Example `.deploy/env.yaml`:
   ```
   NODE_ENV: production
   TOKEN_VERSION: "1"
   LOG_TO_CONSOLE: "true"
   LOG_DIR: /tmp/logs
   SITE_URL: "https://bradleymatera.github.io/car-match"
   ALLOWED_ORIGINS: "https://bradleymatera.github.io,http://localhost:3000,https://localhost:3000"
   JWT_SECRET: "<strong random secret>"
   MONGODB_URI: "mongodb+srv://USER:ENCODED_PASS@cluster/car-match?retryWrites=true&w=majority"
   ```
   `MONGODB_URI` is **required** in production — the server refuses to boot without it. `ALLOW_EPHEMERAL_MODE=true` is the explicit opt-out for throwaway demo deploys only; it makes the backend lose all data on every restart, so never set it for the real service.
5) Deploy:
   ```
   gcloud run deploy car-match-backend \
     --image us-central1-docker.pkg.dev/car-match-prod-bm/car-match/backend:latest \
     --region us-central1 --allow-unauthenticated --port 8080 \
     --memory 512Mi --cpu 1 --concurrency 80 --max-instances 3 --timeout 60 \
     --no-cpu-throttling \
     --env-vars-file .deploy/env.yaml \
     --project car-match-prod-bm
   ```
   `--no-cpu-throttling` is required: the event/business refresh jobs run in the
   background after returning 202, and default CPU throttling starves them once
   no request is in flight (observed: refresh stalls >12 min, fetches time out).

   WARNING: do NOT use `--set-env-vars` for `SITE_URL` or `LOG_DIR` — on Windows
   shells gcloud mangles `:` and `/` in inline values (produced
   `SITE_URL=https;\\bradleymatera.github.io\car-match`, which broke every
   emailed link). Always deploy env vars via `--env-vars-file`. `SITE_URL` is
   the public frontend origin prefixed onto all email links.
6) Note the returned `Service URL` (e.g. `https://car-match-backend-<number>.us-central1.run.app`).
7) In your GitHub repo, set the `REACT_APP_API_BASE_URL` and `CLOUD_RUN_URL` variables to that URL.

Keep-warm (avoids cold starts):
- `.github/workflows/keep-warm.yml` runs every 5 minutes (`cron: "*/5 * * * *"`), hitting `<CLOUD_RUN_URL>/health`.
- Requires the `CLOUD_RUN_URL` repo variable. ~8,640 requests/month, far under Cloud Run's 2M/month free tier.
- Note: use `/health`, NOT `/healthz`. Cloud Run's Google Front End reserves the exact `/healthz` path and returns its own 404 before traffic reaches the container. `/health` is an alias in `server.js` and is not reserved.

Free-tier limits to watch (Cloud Run):
- 2 million requests/month
- 360,000 vCPU-seconds/month
- 180,000 GiB-seconds/month
- 1 GB outbound data transfer/month (North America)
- `--max-instances 3` caps runaway scale. Stay within these and the card on file is not charged.

Local Development
- Backend: `cd backend && npm i && NODE_ENV=development JWT_SECRET=dev node server.js` (in-memory stores; demo accounts `demo`/`jane`/`mike` with `password123` are seeded in dev only — production never seeds them. `SEED_DEMO_DATA=true` forces seeding on, which must never be set in production.)
- Frontend: `cd frontend && npm i && npm start`
- By default, frontend uses `http://localhost:3001` as API. You can override with `.env` in `frontend`:
  - `REACT_APP_API_BASE_URL=http://localhost:3001`
  - `REACT_APP_USE_REAL_EVENTS=true` (optional)

Notes
- CORS is restricted via `ALLOWED_ORIGINS`. For local dev, localhost is allowed outside production.
- The backend is in-memory by default outside production; set `MONGODB_URI` for durability. In-memory data resets when the instance is replaced. In production (`NODE_ENV=production`), writes return `503 Storage temporarily unavailable` if MongoDB is disconnected, rather than silently falling back to ephemeral memory.
- Health endpoint: `GET /health` returns `{ status: "ok", db: { connected: true|false } }`. (`/healthz` also exists but is intercepted by Cloud Run's GFE — use `/health` for monitoring.)
- The frontend bakes `REACT_APP_API_BASE_URL` at build time. Changing the backend URL requires a new Pages build (push to `main` or manual workflow run).
- Mixed content: GitHub Pages is HTTPS, so the backend must be HTTPS. Cloud Run provides HTTPS automatically — never point the frontend at an HTTP backend URL.

## Scheduled jobs

- **Outbox drain**: Cloud Scheduler job `outbox-drain` (us-central1) POSTs
  `/internal/outbox-drain` every 2 minutes with `x-refresh-secret`. Recreate
  with `gcloud scheduler jobs create http outbox-drain --schedule="*/2 * * * *"
  --uri="<service-url>/internal/outbox-drain" --http-method=POST
  --headers="x-refresh-secret=<refresh-secret value>,Content-Type=application/json" --message-body="{}"`.
  The in-process sweeper remains as fallback when an instance is awake.
- **Event reminders**: Cloud Scheduler job `event-reminders` (us-central1)
  POSTs `/internal/event-reminders` hourly (`15 * * * *`, UTC) with
  `x-refresh-secret`. Each RSVP'd user gets one `event_reminder`
  notification (in-app + email per their `eventReminders` prefs) when an
  event enters the 48h window; `Event.remindedUserIds` makes runs
  idempotent and covers late RSVPs.
- **Discovery refresh**: `refresh-events.yml` + `refresh-businesses.yml` in
  GitHub Actions. Scope is chosen by `github.event.schedule` (not wall time);
  polling fails on timeout or terminal error. Runs are leased in Mongo
  (`refreshruns` collection) — duplicate triggers no-op and dead workers'
  leases expire.

## Secrets bound to Cloud Run

`JWT_SECRET`, `MONGODB_URI`, `RESEND_API_KEY`, `SERPAPI_KEY`, `REFRESH_SECRET`
(via `--set-secrets`). `resend-webhook-secret` exists in code but is not yet
created in Secret Manager — add before enabling webhook verification.
