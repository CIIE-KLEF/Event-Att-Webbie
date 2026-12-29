# CIIE Student Portal & Events Management System

A student portal for CIIE (Centre for Innovation, Incubation and Entrepreneurship). Students request
permission to attend external events, faculty review and approve those requests through a fixed approval
chain, and administrators manage accounts, approval steps and records. The portal now also includes an
Events dashboard where students discover published opportunities, and an event management module for
administrators and individually authorised faculty.

---

## 1. Project overview

- Three dashboards are kept: **Student**, **Faculty** and **Admin**. No new role system was added.
- The existing **event permission workflow** (student request → approval steps → proof upload → completion)
  is preserved. The new Events module is separate: it lists and manages opportunities. It does not replace
  permission requests.
- Access to event management is controlled by **granular permissions** stored in `faculty_permissions`.
  Faculty receive nothing by default. Administrators hold every permission.

## 2. Main features

- Email and password login with CAPTCHA, login lockout, optional MFA for faculty onboarding, password reset.
- Event permission requests with team members, multi-step approval, proof upload and completion.
- Student Events dashboard with search, filters, details, official links and QR codes (published events only).
- Admin event management: create, edit, delete, publish, unpublish, archive, audit trail.
- CSV import with column mapping, preview, corrections, duplicate detection and per-row results.
- PDF text extraction for event review forms (nothing is saved or published automatically).
- QR code generation with decode verification, upload, replace, download and remove.
- Faculty permission management with grant, revoke and history.
- Admin user management with protected role/status changes.

## 3. Three-dashboard architecture

| Role | Dashboard | Entry route |
|---|---|---|
| Visitor | Public landing page at `/` (no automatic redirect; shows Sign in, Create account, or Open dashboard when signed in) | `/` |
| Student | Student dashboard, request workflow, Events | `/dashboard`, `/new-request`, `/history`, `/events` |
| Faculty | Review queue, my decisions, my students, permitted event tools | `/faculty/queue`, `/faculty/decisions`, `/faculty/students` |
| Admin | All requests, users, approval setup, audit log, import, events, permissions | `/admin/...` |

Admins keep full existing access. Faculty keep approval and student viewing access. Students remain
read-only for events.

## 4. Student functionality

- Sign up (with CAPTCHA), sign in, reset password, restore session.
- Create an event permission request and track its status and approval timeline.
- Upload event proof after approval and view history.
- Browse published events, search by event or organisation, filter by category, mode and deadline state
  (upcoming, open, closing soon, closed).
- Open an event for full description, organisation, eligibility, important dates, required documents,
  benefits/funding, deadline and timezone, official website, registration link, poster, attachments and QR.
- Students cannot create, edit, delete or publish events, and cannot see drafts or archived events.

## 5. Faculty functionality

- Review requests assigned to their approval step and approve or reject them.
- View decisions and assigned students.
- Faculty with explicit permissions can open **Manage events** and use only the actions granted
  (`events.view`, `events.create`, `events.edit`, `events.delete`, `events.publish`, `events.archive`,
  `events.manage_documents`, `events.manage_qr`).
- Faculty can edit or delete only events they created. Publish, archive, document and QR actions always
  check the matching permission on the server.

## 6. Admin and Super Admin functionality

- Manage users: create faculty, edit details, set role and status, reset passwords.
- Faculty creation accepts predefined and custom designation text. A failed profile save rolls back the new
  login, so no partial or orphaned account stays behind. Duplicate emails return a clear conflict message.
- Admins cannot change their own role or status; the server also blocks the last active admin from being
  demoted or deactivated.
- Manage approval steps (event requests only).
- View all requests, audit log and export data.
- Manage events and documents, and manage faculty permissions.
- Only the primary administrator can grant or revoke `faculty.permissions.manage`,
  `admin.accounts.manage`, `admin.accounts.reset`, `admin.access.manage` and `admin.logs.view`.

## 6a. Audit logs

- `/admin/audit` shows date and time (IST), user, role, action, module, target record, status and severity.
- Filters: search, date range, user, role, action, module, status/attention and sort order. The list is
  paginated.
- Clicking an entry opens a detail overlay without leaving the page. It shows the log ID, request
  (correlation) ID, actor details and permissions, method and endpoint, previous and updated values with
  changed fields, permission and database results, timeline, duration, IP address, user agent and error.
  Copy and JSON export are available. Related entries from the same request are listed together.
- `/faculty/logs` (**My logs**) shows the signed-in user's own entries with the same viewer.
- Passwords, tokens, service keys, MFA secrets and avatar data are removed before saving a log.
- `audit_logs` is append-only (database trigger blocks UPDATE and DELETE) and is readable only through the
  Worker by admins or holders of `admin.logs.view`. Denied (403) access attempts are logged too.

## 7. Event discovery and management

- **Student list:** `/events`. **Event details:** `/events/:id` (the API also accepts the slug).
- **Manage list:** `/admin/events`. **Create/edit:** `/admin/events/new`, `/admin/events/:id`.
- Lifecycle: `draft` → `published` → `archived`. Soft delete sets `deleted_at` and `archived`.
- All new events, CSV imports and extracted drafts start as **draft**. Nothing is published automatically.
- Published event posters and uploaded QR images are served by
  `GET /api/public/events/:id/image/:kind`; drafts return 404 there.
- Attachments and draft files stay private and require an authenticated request through the Worker.
- Event audit records are written to `event_audit_logs` and the main `audit_logs` table.

### Event fields

`title`, `organisation`, `category`, `short_description`, `description`, `eligibility`, `location`,
`event_mode` (`online`, `offline`, `hybrid`), `application_deadline`, `timezone`, `registration_url`,
`official_website`, `benefits`, `important_dates`, `required_documents`, `contact_info`, `qr_code_path`,
`poster_path`, `status`, `created_by`, `updated_by`, `created_at`, `updated_at`, `published_at`, `deleted_at`.

### Initial event data

The migration seeds 13 draft events: 12 taken from `startup_funding_posters_2026-11-19.pdf` and one Google
Summer of Code 2027 entry based on the official Google Open Source blog announcement. All are `draft` and
can be reviewed and published by an administrator. Deadlines that were not stated in the source are left
empty ("Deadline not announced"). `ON CONFLICT (slug) DO NOTHING` prevents duplicates on re-run.

## 8. Faculty permission management

- Page: `/admin/permissions`. API: `/api/permissions/faculty` (list), `/api/permissions/faculty/:id`
  (replace active permissions), `/api/permissions/faculty/:id/history`, `/api/permissions/me`.
- Event permission keys:
  - Read: `events.view.own`, `events.view.all`
  - Create, edit, delete: `events.create`, `events.edit.own`, `events.edit.all`, `events.delete.own`,
    `events.delete.all`
  - Review and approval: `events.review`, `events.approve`, `events.reject`
  - Publish and files: `events.publish`, `events.archive`, `events.manage_documents`, `events.manage_qr`
  - Export: `events.export`
- Account and log keys: `faculty.permissions.manage`, `admin.accounts.manage`, `admin.accounts.reset`,
  `admin.access.manage`, `admin.logs.view`.
- `own` keys act only on records the person created; `all` keys act on every record. Admins hold every
  permission. New faculty receive nothing by default.
- The **Second administrator** group gives a faculty member account and log access without making the
  person a primary administrator. Only the primary administrator can grant or change these keys. A second
  administrator cannot edit the primary administrator account, change any role, change their own
  permissions, or remove accounts.
- Approval still follows the hierarchy. `events.approve` or `events.reject` alone is not enough; the person
  must also hold the assigned approval step. The permission alone never bypasses the mandatory chain.
- Active grants have `revoked_at IS NULL`; a partial unique index allows one active grant per faculty and
  key. Revoked rows stay for history.
- Every grant and revoke is written to `audit_logs`.

## 9. Existing event permission workflow

- Tables: `event_requests`, `approvals`, `approval_steps`, `documents`, `audit_logs`.
- Routes: `/api/requests`, `/api/approvals`, `/api/documents`, `/api/profile`.
- Status rules: all active approval steps must approve; one rejection rejects. After full approval the status
  moves to `Proof Pending`; after proof upload and counsellor completion it becomes `Completed`.
- Database functions used by the Worker: `process_request_decision` (now event-only), `derive_event_status`
  and `mark_event_completed`. The Worker keeps the existing final-decision guard and rate limits.

## 10. Technology stack

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite 5, TypeScript 5, Tailwind CSS 3, shadcn/ui-style components (Radix not used), TanStack Query 5, React Hook Form 7, Zod 3, `pdfjs-dist`, `qrcode`, `jsqr`, `xlsx`, `pdf-lib` |
| Backend | Cloudflare Workers, Hono, Zod validators, Durable Object + KV rate limiting |
| Auth and DB | Supabase Auth, PostgreSQL, Row Level Security, database functions |
| Files | Cloudflare R2 private bucket `ciie-private-documents` |
| CI/CD | GitHub Actions (`.github/workflows`) |

## 11. Architecture diagram

```
Browser (React + Vite on Cloudflare Pages)
   │  Supabase Auth SDK ──► Supabase Auth (JWT)
   │  fetch + Bearer token
   ▼
Cloudflare Worker (Hono, /api/*)
   ├── auth middleware: verify JWT, load profile, MFA ticket check
   ├── routes: auth, profile, requests, approvals, documents,
   │           faculty, admin, events, permissions, publicEvents
   ├── services: permissions, db, r2, reports, removal, audit, reminder
   ├── Supabase PostgreSQL (service role + RLS)
   └── Cloudflare R2 (private files)
```

## 12. Project folder structure

```
frontend/                 React app
  public/                 _headers, fonts (WOFF2), logo.webp, _redirects
  src/lib/                api.ts, perf.ts, events.ts, csv.ts, eventExtract.ts, qr.ts, supabase.ts
  src/pages/events/       Events.tsx, EventDetail.tsx
  src/pages/admin/        ManageEvents.tsx, EventEditor.tsx, FacultyPermissions.tsx, ...
  src/hooks/              useAuth.ts, AuthProvider.tsx
  src/components/         layout/AppShell.tsx, common/ErrorBoundary.tsx, Loading.tsx, Captcha.tsx, ui/*
worker/                   Cloudflare Worker
  src/routes/             events.ts, permissions.ts, publicEvents.ts, requests.ts, approvals.ts, ...
  src/services/           permissions.ts, r2.ts, db.ts, removal.ts, reports.ts, ...
  src/index.ts            Hono app and route mounting
shared/src/               types.ts, schemas.ts, status.ts
supabase/migrations/      ordered SQL migrations
tests/                    Vitest unit tests (+ tests/e2e Playwright smoke spec)
docs/                     PERFORMANCE.md, ARCHITECTURE.md, TECH_STACK.md
```

## 13. Environment variables

Frontend (root `.env`, read by `frontend/vite.config.ts` with `envDir` pointing to the repository root):

| Variable | Purpose |
|---|---|
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Supabase anon key (public) |
| `VITE_API_URL` | Worker base URL, e.g. `http://localhost:8787` or `https://ciie-portal-api.ciieklef.workers.dev` |

Worker (`worker/wrangler.toml` vars and secrets):

| Name | Kind | Purpose |
|---|---|---|
| `SUPABASE_URL` | secret | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | secret | Service role key (server only) |
| `RESEND_API_KEY` | secret, optional | Email notifications (off when `FEATURE_EMAIL_NOTIFICATIONS=false`) |
| `FEATURE_EMAIL_NOTIFICATIONS` | var | `true`/`false` |
| `FEATURE_MALWARE_SCANNER` | var | `true`/`false` |
| `ALLOWED_SELF_SIGNUP_DOMAIN` | var | Comma-separated allowed signup domains |
| `FEATURE_STUDENT_SELF_SIGNUP` | var | `true`/`false` |
| `CORS_ALLOWED_ORIGINS` | var | Comma-separated origins |
| `APP_URL` | var | Public site URL for reset links |
| `ENVIRONMENT` | var | `production` or `development` |
| `R2_BUCKET`, `RATE_LIMITS`, `RATE_LIMITER` | bindings | R2, KV and Durable Object bindings |

## 14. Local installation

```bash
npm install
cp .env.example .env      # fill VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_API_URL
npm run dev:worker        # Worker at http://localhost:8787 (set worker/.dev.vars secrets)
npm run dev:frontend      # Frontend at http://localhost:5173
```

Checks:

```bash
npm run typecheck
npm test
npm run build
```

## 15. Database setup

Apply migrations in order in the Supabase SQL editor, or with the Supabase CLI (`npx supabase db push`):

1. `20260301000000_schema.sql`
2. `20260301000001_rls.sql`
3. `20260301000002_functions.sql`
4. ... later migrations in `supabase/migrations/`
5. `20261222000000_events_permissions_cleanup.sql` — creates `events`, `event_documents`,
   `faculty_permissions`, `event_audit_logs`; enables RLS; makes `process_request_decision` event-only;
   drops obsolete request objects; seeds 13 events.
6. `20261226000000_remove_person_data.sql` — adds `remove_person_data(uuid)`, which deletes all
   linked requests, approvals, documents and idempotency rows when an admin removes a person.
7. `20261228000000_granular_permissions_audit.sql` — maps old permission grants to the granular
   event keys, backfills review/approve/reject for existing event approvers, relaxes the designation
   check, and adds detailed audit columns and indexes. Applied in production on 28 Dec 2026.

The new tables must exist before deploying the Worker that serves `/api/events` and `/api/permissions`.
Optional synthetic seed data is in `supabase/seed/seed.sql`.

## 16. Supabase configuration

- Auth: email/password provider enabled. Email verification and password recovery use the configured
  Supabase templates.
- `profiles` holds role (`student`, `faculty`, `admin`), status and onboarding flags.
- RLS is enabled on all tables. The Worker uses the service role key, so every browser-side read is also
  filtered by policy; `events` has a SELECT policy for published, non-deleted rows only and no browser
  write grants. `faculty_permissions`, `event_audit_logs` and `event_documents` have no browser grants.
- Existing stored functions stay executable only by `service_role`.

## 17. Cloudflare Worker setup

```bash
cd worker
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler deploy
```

`worker/wrangler.toml` pins the official account `e007737c15b044f0552fe782099d53af`
(`ciieklef@gmail.com`) and binds the KV namespace `RATE_LIMITS` (`c367fb6ed73a4e8aa47f4397c49dde7c`),
the `RateLimiter` Durable Object, the R2 bucket `ciie-private-documents`, and the daily cron
`30 2 * * *` (proof reminders). Live API: `https://ciie-portal-api.ciieklef.workers.dev`.
Health check: `/api/health`.

## 17a. Custom domain and DNS

- Site: `https://hti.ccwu.cc` — Cloudflare Pages custom domain on project `ciie-portal`, status active
  with a Google certificate (verified 28 Dec 2026).
- DNS is managed at DNSHE for `ccwu.cc` (nameservers `a.nic.dnshe.org`, `b.nic.dnshe.org`).
- DNSHE record: type `CNAME`, name `hti`, target `ciie-portal.pages.dev`, TTL default.
- Supabase Auth (configured 28 Dec 2026): Site URL `https://hti.ccwu.cc`; redirect URLs include
  `https://hti.ccwu.cc/**`, `https://ciie-portal.pages.dev/**`, `https://ciie-portal-2qg.pages.dev/**`
  and local dev origins.

## 18. Cloudflare Pages deployment

Every frontend deploy goes to the `ciie-portal` Pages project in the official Cloudflare account
`e007737c15b044f0552fe782099d53af` (`ciieklef@gmail.com`). The project serves
the single public address is `https://hti.ccwu.cc`. Any `*.pages.dev` visit is redirected there by
`frontend/index.html`. The API Worker in the same account is `https://ciie-portal-api.ciieklef.workers.dev`
(API only, not a site). Run the build from the repository root so `frontend/vite.config.ts` reads the root
`.env` (it sets `envDir` to the parent folder).

```bash
cd frontend && npm run build && cd ..
CLOUDFLARE_ACCOUNT_ID=e007737c15b044f0552fe782099d53af \
npx wrangler pages deploy frontend/dist --project-name=ciie-portal --branch=main
```

Run the Pages deploy from the repository root: `frontend/wrangler.toml` holds `account_id`, which Pages rejects.
The deploy updates `hti.ccwu.cc`. The previous Pages
deployment (`48940a23` on 27 Dec 2026) and the old Worker on account `ade99daa2e4b1300f16396c89d4aeb98`
stay available for rollback until removal is approved.

`.github/workflows/deploy.yml` runs the same steps when started manually (`workflow_dispatch`). It needs
these GitHub repository secrets: `CLOUDFLARE_API_TOKEN` (official account token with Workers Scripts,
Workers KV, Pages, R2 edit), `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Set
`VITE_API_URL`/`VITE_SUPABASE_*` as Pages environment variables only for Git-based builds.
`frontend/public/_headers` sets immutable caching for `/assets/*`, 7-day caching for `/fonts/*` and
`/*.webp`, and revalidation for `/` and `/index.html`. `frontend/public/_redirects` provides the SPA
fallback.

## 19. R2 storage setup

```bash
cd worker
npx wrangler r2 bucket create ciie-private-documents
```

- Event files: PDF, PNG, JPG/JPEG and WebP, max 5 MB, MIME type and magic-byte checks, stored under
  `events/<eventId>/<uuid>.<ext>`.
- Event proof files: PDF, JPG, PNG (see `worker/src/config.ts`), max 3 MB.
- No public R2 URLs. Files are streamed by the Worker after authentication and permission checks.
- Published event poster and uploaded QR images can be read publicly through
  `/api/public/events/:id/image/:kind` (published events only).

## 20. Security and RLS

- Supabase service role key stays in Worker secrets; never shipped to the browser.
- Worker checks role and permission keys on every event and permission route (hiding buttons is not the
  security boundary). Faculty edit/delete only their own events.
- Login lockout: 10 failed attempts → 15-minute lock per email. Rate limits: auth 10/min, uploads 15/min,
  decisions 30/min, event create 30/min, event import 10/min, event document upload 30/min.
- Upload validation: MIME list, 5 MB limit, magic-byte signature check (PDF, PNG, JPEG, WebP).
- Private files: authenticated Worker download with `Cache-Control: private, ...`; no sign URLs exposed.
- Audit: `audit_logs` is append-only; event changes also go to `event_audit_logs`.
- Sensitive admin changes: self role/status changes blocked, last-admin guard, admin-only permission keys,
  confirmation dialogs in the UI.
- Public event information exposes no student data.

## 21. Performance optimisation

See [docs/PERFORMANCE.md](docs/PERFORMANCE.md) for the full report.

- Branded splash markup in `index.html`, self-hosted WOFF2 fonts with `font-display: swap`, preloads.
- React ErrorBoundary, explicit auth states (`initialising`, `unauthenticated`, `authenticated`, `error`),
  request timeouts, one retry on failed lazy chunks, retry button on auth errors.
- Lazy-loaded routes for dashboards, event pages and admin modules; vendor chunks for react, query,
  supabase and forms; heavy libraries (`xlsx`, `pdfjs-dist`, `qrcode`/`jsqr`, `pdf-lib`) load only with
  the pages that need them.
- Cache headers verified live: hashed `/assets/*` are `immutable` for one year; `index.html` revalidates.
- TanStack Query caching with `staleTime` on the student Events list; no health polling in the UI.

## 22. Testing

```bash
npm run typecheck   # shared, worker, frontend
npm test            # Vitest unit tests (schemas, status engine, permissions, cryptography, etc.)
npm run build       # TypeScript + Vite production build
```

Playwright E2E: `tests/e2e/smoke.spec.ts` exists, but Playwright is not installed in this workspace.
There is no ESLint configuration in the repository, so no lint step is available.

## 23. Backup and maintenance

- `.github/workflows` contains the CI workflow and nightly backup job (`backup.yml`) that exports audit
  data to a 30-day GitHub artifact.
- R2 objects are not in the database backup. Download copies before removing documents.
- Daily Worker cron (`30 2 * * *`) sends proof reminders when email notifications are enabled. Resend is
  not configured in production currently (`FEATURE_EMAIL_NOTIFICATIONS=false`), so reminders send nothing.
- Retention: archive old records manually and delete stored R2 objects to stay in the free tier.

## 24. Troubleshooting

| Problem | Check |
|---|---|
| Blank page or stuck loading | Hard-refresh; the splash and error boundary should appear instead. Check browser console for chunk load failures; redeploy Pages so asset hashes match. |
| `401` from the API | Session expired; sign in again. Confirm `VITE_API_URL` and `CORS_ALLOWED_ORIGINS` match the site origin. |
| `403` or certificate error on `hti.ccwu.cc` from one network | A local firewall (for example Sophos at KL University) can intercept the new domain. The domain is active in Cloudflare; test from another network or ask IT to allow `hti.ccwu.cc`. |
| `/api/events` or `/api/permissions` returns a database error | Apply migration `20261222000000_events_permissions_cleanup.sql`. |
| Events page is empty | Only `published` events are listed; publish draft events in `/admin/events`. |
| Faculty cannot open Manage events | Grant the needed permissions in `/admin/permissions`; faculty have none by default. |
| Poster/QR image 404 on the public page | The event is not published, or no poster/QR is uploaded. |
| PDF extraction finds no text | The poster has no text layer (image-only). Enter details manually; OCR is not implemented. |
| Permission changes fail | Only the primary administrator can change the second-administrator keys; second administrators cannot change their own permissions, roles, or the primary administrator account. |
