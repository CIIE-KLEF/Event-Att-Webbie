# CIIE Student Event Permission & Medical Leave Portal

Production-grade web app where students request external event permission or medical leave,
faculty approve or reject according to a strict approval workflow, and admins manage accounts
and oversee records.

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 18 + Vite + TypeScript + Tailwind CSS + shadcn/ui components |
| State & data | TanStack Query (optimistic updates) + React Hook Form + Zod |
| API | Cloudflare Workers (Hono router) |
| Auth & DB | Supabase free project (Auth + PostgreSQL + RLS) |
| Files | Cloudflare R2 private bucket (10 GB free, no egress) |
| Bot protection | Cloudflare Turnstile (free) |
| CI/CD | GitHub Actions |
| Styling | Tailwind CSS, dark/light mode via `prefers-color-scheme` |

## Architecture

```
React/Vite (Cloudflare Pages)
        │
        ├── Supabase Auth (JWT sessions)
        │
        └── Cloudflare Worker (Hono API)
                ├── Supabase PostgreSQL (RLS + stored functions)
                └── Cloudflare R2 (private document storage)
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for diagrams and workflows.

## Folder Structure

```
frontend/    — React app (pages, components, hooks)
worker/      — Cloudflare Worker API (Hono routes, middleware, R2, audit)
shared/      — Shared Zod schemas and TypeScript types
supabase/    — Migrations, RLS policies, seed data
tests/       — Vitest unit tests + Playwright E2E smoke tests
docs/        — Architecture, original README and TECH_STACK
.github/     — CI workflow and nightly backup job
```

## Quick Start (Local Development)

### Prerequisites
- Node.js 20 LTS + npm
- A Supabase project (free tier)
- A Cloudflare account (Workers + R2)
- PostgreSQL 14+ (optional, for local migration testing)

### 1. Install
```bash
npm install
```

### 2. Configure environment
Copy `.env.example` to `.env` and fill in your Supabase URL + anon key:
```bash
cp .env.example .env
```

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to your Supabase project values.
Set `VITE_API_URL` to your Worker's local dev URL (default: `http://localhost:8787`).

### 3. Apply Supabase migrations
Either use the Supabase CLI:
```bash
npx supabase db push
```
or manually execute `supabase/migrations/*.sql` in order in your Supabase SQL editor:
1. `20260301000000_schema.sql` — tables, types, indexes
2. `20260301000001_rls.sql` — RLS policies + append-only audit trigger
3. `20260301000002_functions.sql` — stored functions (status derivation + atomic decisions)

### 4. Seed test data (optional, synthetic only)
```bash
# Run supabase/seed/seed.sql in Supabase SQL editor
# Synthetic users: admin@ciie.edu.in, counsellor@ciie.edu.in, laukya@ciie.edu.in, etc.
# Dev password for all seeded users: replace with your chosen test password via Supabase Auth
```

### 5. Run Worker locally
```bash
npm run dev:worker
# Opens http://localhost:8787
# Requires: wrangler local secrets set (see below)
```

Set Worker secrets for local dev:
```bash
cd worker
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler dev
```

### 6. Run Frontend
```bash
npm run dev:frontend
# Opens http://localhost:5173
```

## Deploying

### Cloudflare Pages (Frontend)
1. Push to GitHub
2. In Cloudflare Pages: connect the repo, build command `npm run build -w @cii/frontend`, output dir `frontend/dist`
3. Set environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_URL`, `VITE_TURNSTILE_SITE_KEY`

### Cloudflare Worker (API)
```bash
cd worker
npx wrangler deploy
```
Set secrets:
```bash
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put TURNSTILE_SECRET_KEY
# Optional:
npx wrangler secret put RESEND_API_KEY
```
Create the R2 bucket:
```bash
npx wrangler r2 bucket create ciie-private-documents
```
Create a KV namespace for rate limits:
```bash
npx wrangler kv namespace create RATE_LIMITS
```

## Free Tier Limits

| Service | Free Limit | Notes |
|---|---|---|
| Supabase | 500 MB DB, 50k MAU auth, pauses after ~7 days inactivity | Keep app active with a cron ping or daily user login. Archive old rows to stay under 500 MB. |
| Cloudflare Workers | 100,000 requests/day | ~3.4M requests/month. Well above 3,000 students' normal usage. |
| Cloudflare R2 | 10 GB storage, 1M Class A ops/month, 2M Class B ops/month | No egress fees. A card on file is required even at zero usage. |
| Cloudflare Pages | Unlimited builds, 200 GB bandwidth/month | More than enough for a campus portal. |
| GitHub Actions | 2,000 min/month free (public repos: unlimited) | Backup job runs ~2 min daily ≈ 60 min/month. Well within limit. |
| Resend | 3,000 emails/month free | Only when `FEATURE_EMAIL_NOTIFICATIONS=true`. |
| Brevo | 300 emails/day free | Alternative to Resend; switch via env var. |

**Keeping Supabase alive:** The free project pauses after ~7 days of zero API calls.
Add a daily cron job (e.g., in GitHub Actions) that hits your Worker's `/api/health`
endpoint to keep the project warm.

**Staying under R2 limits:** At 3,000 students × 15 uploads/year × 3 MB avg ≈ 135 GB/year.
Enforce the 2-year retention policy: archive documents older than 24 months from R2
(delete the object, set `deleted_at` in the DB). R2 free tier holds 10 GB;
monitor usage in the R2 dashboard.

## Security Notes

- Supabase service-role key lives **only** in Worker secrets. The browser never sees it.
- All document access is gated through the Worker — no public R2 URLs.
- Medical PDFs send `Cache-Control: private, no-store`.
- RLS enforces access at the database level; the Worker adds a second authorization layer.
- Audit logs are append-only (trigger blocks UPDATE/DELETE).
- Login lockout: 10 failed attempts → 15-minute lock per email.
- Rate limits: 10/min on auth, 15/min on uploads, 30/min on decisions.

## Tests

```bash
# Unit tests (Zod schemas, status engine, worker permissions)
npm test

# Type-check all packages
npm run typecheck

# E2E smoke tests (requires running frontend + worker)
npx playwright test
```

## Open Decisions (Defaults Applied)

| Decision | Default | How to Change |
|---|---|---|
| Student accounts | Admin-created (self-signup behind flag) | Set `FEATURE_STUDENT_SELF_SIGNUP=true` + `ALLOWED_SELF_SIGNUP_DOMAIN` |
| Medical rejection | One rejection rejects immediately | Set `FEATURE_SINGLE_REJECTION_REJECTS=false` to allow other approvers to override |
| Medical PDF visibility | Student + 3 medical approvers + admin only | Update RLS policy in `supabase/migrations/20260301000001_rls.sql` |
| Retention | 2 years, then archive (manual) | Add a scheduled R2 cleanup job |
| Event proof file types | PDF, JPG, PNG — 5 MB max | Update `ALLOWED_EVENT_PROOF_MIMES` in `worker/src/config.ts` |
| Who marks completed | Student Counsellor | Update `requireRole` check in `worker/src/routes/approvals.ts` |

## Backup & Restore

**Nightly backup** (GitHub Actions → `backup.yml`): exports `audit_logs` table to a
30-day GitHub artifact. To restore, download the latest artifact and `COPY FROM` it
into a fresh database after applying migrations.

**R2 restore**: R2 objects are not covered by the DB backup. Before archiving
documents, confirm you have downloaded copies you need.

## Original Documents

- [docs/README.md](docs/README.md) — original project requirements
- [docs/TECH_STACK.md](docs/TECH_STACK.md) — original architecture notes
