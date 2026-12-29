# CIIE Portal — Cloudflare migration, permissions and audit upgrade

Date: 28 December 2026

## 1. Current state

| Item | Value |
|---|---|
| Official Cloudflare account | `ciieklef@gmail.com` — account ID `e007737c15b044f0552fe782099d53af` |
| Live API Worker | https://ciie-portal-api.ciieklef.workers.dev |
| Worker version | `c5d2636b-c743-4c1f-8a6b-d3c450ee0e35` (`ciie-portal-api`, official account) |
| Pages project | `ciie-portal` (official account) |
| Live site (Pages) | https://ciie-portal.pages.dev (new frontend, deployment `778e0c45`) |
| Custom domain | https://hti.ccwu.cc — active on Pages, HTTPS certificate active (Google CA) |
| Supabase project | `pcvdveneytcbzwsskgtp` (unchanged, credentials preserved) |
| Database migration | `20261228000000_granular_permissions_audit.sql`, `20261229000000_mentor_analytics.sql` applied |

`worker/wrangler.toml` now pins `account_id = "e007737c15b044f0552fe782099d53af"`.

### Official account resources

| Resource | Binding / name | Value |
|---|---|---|
| Worker | `ciie-portal-api` | https://ciie-portal-api.ciieklef.workers.dev |
| KV namespace | `RATE_LIMITS` | `c367fb6ed73a4e8aa47f4397c49dde7c` |
| R2 bucket | `R2_BUCKET` / `ciie-private-documents` | exists in official account |
| Durable Object | `RateLimiter` (migration tag `v1`, SQLite class) | deployed |
| Cron trigger | `30 2 * * *` (proof reminders) | deployed |
| Worker secrets | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | set (values not in repository) |
| Pages project | `ciie-portal` | https://ciie-portal.pages.dev, custom domain `hti.ccwu.cc` |

R2 check: the database references zero stored files. The backup `r2/keys.json` lists zero keys, so no
document objects needed copying. The Worker `/api/health` check reports `database: ok` and `r2: ok`.

## 2. Backup (taken before any live database change)

Location on this computer (outside the repository):
`C:/Users/tarun/AppData/Local/Temp/ciie-migration-backup/`

- `db/<table>.json` — every row of every `public` table (profiles 360, audit_logs 177, events 13,
  faculty_permissions 8, approval_steps 1, idempotency_keys 2, documents 0, event_documents 0,
  event_requests 0, approvals 0, event_audit_logs 0, designations 6).
- `db/auth_users.json` — 362 login records (id, email, role, dates only).
- `r2/keys.json` — stored document keys from the database (0 objects).
- `manifest.json` — counts and timestamp.

## 3. Completed code work

- Granular event permissions with own/all separation and grouped UI.
- Second administrator limits: no self changes, no admin-only key changes, no primary-admin edits,
  no role changes, no account deletion.
- Sidebar and URL guards follow permissions. The Worker enforces every key on the API.
- Faculty creation root cause fixed: `profiles_designation_check` allowed only five keys, while the form
  offers labels such as `HOD (Head of Department)`. The constraint now accepts any 2–80 character label.
  Duplicate emails return 409 with a clear message. A failed profile insert deletes the new login.
- Detailed audit logs: new columns, automatic request metadata, timeline, denial logging, filters,
  pagination, sorting and a detail overlay with previous/updated values and copy/export.
- Database migration maps old grants to new keys and gives existing event approvers
  `events.review`, `events.approve` and `events.reject` so the current workflow keeps working.
- Fixes found during browser testing:
  - `POST /api/admin/faculty` now returns `email` with the temporary password, so the credentials card
    shows the email.
  - `GET /api/profile/counsellors` now accepts `admin.access.manage`, so a second administrator can use
    the People edit form without a denied request.
  - The admin sidebar no longer shows duplicate **People** and **Audit log** links.

### Follow-up fixes (29 December 2026)

- Deleted accounts: `removePerson` now verifies the login is gone and retries by email. Faculty,
  student, signup and import creation clear a leftover login that has no profile, then create the
  account again. Three orphan logins from earlier partial deletes were removed from the live database.
- New single student account form on the People page (`Add a student`) and `POST /api/admin/students`:
  email, name, student ID, department, year, phone, team, optional counsellor. It returns a unique
  temporary password and writes a `CREATE_STUDENT` audit entry.
- Login errors: the API client no longer tries to refresh a session on login errors, so the screen
  shows the real reason: wrong captcha, account not found, or wrong password. `POST /api/auth/login`
  now returns `ACCOUNT_NOT_FOUND` or `INVALID_PASSWORD` with a clear message.
- Tab switch refresh: Supabase sends `SIGNED_IN` again when a hidden tab becomes visible. The auth
  provider now ignores that event for the same signed-in user, so the page does not show the session
  loader or refetch the profile. The idle timer also pauses while the tab is hidden and restarts when
  the tab is visible again.

### Mentor analytics and mapping (29 December 2026)

- Migration `20261229000000_mentor_analytics.sql` applied to the live Supabase database (no existing rows
  changed):
  - `event_requests.event_category` (optional) and `event_requests.completed_at` (set by
    `mark_event_completed`; backfilled for existing Completed rows).
  - `mentor_mappings` table with one active primary mentor per student (partial unique index), history kept
    through inactive rows, and database triggers that allow only active faculty mentors and Y23/Y24/Y25
    students. Seeded from existing `counsellor_id` assignments (none existed).
  - `notifications` table with a unique `dedupe_key` for in-app notifications.
  - All new tables are service-role only (`REVOKE ALL` from `anon` and `authenticated`, RLS on).
- New Worker routes:
  - `GET /api/admin/mentor/analytics`, `GET /api/admin/mentor/analytics/report` — primary administrator only.
  - `GET/POST/DELETE /api/admin/mentor/mappings...` (assign/reassign, remove, bulk import, export, history)
    — primary administrator only.
  - `GET /api/mentor/dashboard`, `/events/:eventKey`, `/students/:studentId`, `/report` — faculty mentors,
    read-only and limited to currently mapped mentees (the mentor ID always comes from the session).
  - `GET /api/notifications`, `POST /api/notifications/read` — signed-in user's own notifications only.
- New frontend pages and sidebar items:
  - Admin: **Participation analytics** (`/admin/analytics`) and **Mentor mapping** (`/admin/mentor-mappings`).
  - Faculty: **My mentees** (`/faculty/mentees`) and **Notifications** (`/notifications` with unread badge).
  - Student request form has an optional **Event category** field used by analytics filters.
- Analytics rules: Y23/Y24/Y25 only (verified year first, registration-ID prefix fallback); one student per
  event counts once even with repeat requests; Pending, Approved (not verified) and Verified Completed
  (status `Completed`) are separate; weekly (Monday start) and monthly trends use event start dates in IST;
  per-event Y23/Y24/Y25 student counts; clickable cards, tables and rows open detailed viewers.
- Mentor notifications: in-app rows plus optional Resend email through the existing notification service.
  Hooks fire on request submit, final approval, rejection, proof upload and verified completion; dedupe keys
  stop duplicate in-app rows and duplicate emails. `FEATURE_EMAIL_NOTIFICATIONS` is still `false` in
  production, so only in-app notifications are active.
- Mentor document access: an active mentor can download only event proof of their current mentees. The
  existing approval-step access is unchanged; reassignment or mapping removal revokes mentor-only access
  immediately.
- Verification:
  - `npm run typecheck` passed; `npm test` 13 files / 107 tests passed (new `tests/mentor-analytics.test.ts`,
    22 tests); production frontend build passed.
  - Live API checks with temporary accounts: **106/106 passed** — admin analytics and filters, batch/event/
    mentor/student/weekly/monthly reports, analytics math (no double count, status separation, IST weeks and
    months), mapping assign, duplicate prevention, reassignment, remove, bulk import errors, mapping history,
    role guards for student/faculty/secondary admin, mentor dashboard isolation, event detail, document
    access before/after reassignment, notifications and dedupe, read markers, cleanup.
  - Live browser checks on https://ciie-portal.pages.dev: **28/28 passed** — admin analytics cards, charts,
    event table and detail overlay, search filter, export controls, mentor mapping page, People regression,
    mentor dashboard, event/student overlays with timeline and proof, notifications and mark-read, direct-URL
    guards for student and faculty. Test accounts and data were removed after the run; production tables are
    back to their original state (359 student profiles, 0 event requests, 0 mappings, 0 notifications).
- Deployed Worker version `c5d2636b-c743-4c1f-8a6b-d3c450ee0e35`; Pages deployment `778e0c45`.

## 4. Deployment steps completed

1. Wrangler logged in as `ciieklef@gmail.com`; account ID verified as `e007737c15b044f0552fe782099d53af`.
2. `worker/wrangler.toml` pinned to that account and the official KV namespace.
3. Worker secrets verified and Worker deployed (version `032ea382-fb48-4127-9836-dad0ed6c8454`).
4. Frontend built with `VITE_API_URL=https://ciie-portal-api.ciieklef.workers.dev` and deployed to the
   official Pages project `ciie-portal` (deployment `76b7dd6b`, live URL https://ciie-portal.pages.dev).
5. Custom domain `hti.ccwu.cc` added to the Pages project.
6. Worker `CORS_ALLOWED_ORIGINS` includes `https://hti.ccwu.cc`, `https://ciie-portal.pages.dev`,
   `https://ciie-portal-2qg.pages.dev` and local dev origins. `APP_URL` is `https://hti.ccwu.cc`.
7. `.github/workflows/deploy.yml` added (manual `workflow_dispatch`; official account pinned).
8. `extension/manifest.json` and `extension/popup.js` already use `hti.ccwu.cc` and the official Worker.
9. Supabase Auth URL configuration updated through the Supabase Management API: Site URL
   `https://hti.ccwu.cc`; redirect URLs `https://hti.ccwu.cc`, `https://hti.ccwu.cc/**`,
   `https://ciie-portal.pages.dev`, `https://ciie-portal.pages.dev/**`,
   `https://ciie-portal-2qg.pages.dev/**`, and local dev origins (`localhost:5173`, `5174`, `3000`).
   The Supabase project and credentials were not changed. Dashboard ownership verification stays pending.

## 5. Verification done

- `npm run typecheck` — passed.
- `npm test` — 12 files, 83 tests passed.
- Frontend build — passed.
- Live API checks against `https://ciie-portal-api.ciieklef.workers.dev`: health, CORS preflight for
  `https://hti.ccwu.cc`, auth roles, audit endpoints, faculty creation and denial logging.
- Real browser checks (headless Chromium against https://ciie-portal.pages.dev): **38/39 passed**.
  The only miss was a transient `ERR_HTTP2_PROTOCOL_ERROR` console entry during a page reload; every
  functional UI check passed.
  - Admin: sidebar links (no duplicates), faculty creation with `HOD (Head of Department)` and temporary
    password card, permission change with confirm dialog and badge update, persisted after reload,
    audit list/search/detail overlay with request ID, actor permissions, before/after values and JSON
    export.
  - Second administrator: People, Permissions and Audit links; admin-only links hidden; People list;
    own permissions locked; admin-only permission locked with explanation; audit detail opens.
  - Faculty (P Sai Laukya): allowed sidebar links only; People/Permissions/Audit hidden; direct URLs
    redirected; Manage events and review queue open; My logs detail opens.
  - Student: student links only; dashboard loads; `/admin/audit` and `/admin/permissions` redirect away.
  - Temporary test accounts were deleted; no test profiles or auth users remain.
- Admin/secondary/faculty/student API checks from the earlier test run: 39/39 passed.
- Follow-up live checks after the 29 December deploy: API 17/17 passed (login errors, student create,
  delete, re-create same email, orphan login cleanup, duplicate student ID) and browser 9/9 passed on
  https://ciie-portal.pages.dev (login error messages and creating a student from the People section).

## 6. DNSHE record (needed for https://hti.ccwu.cc)

Add this record in DNSHE for `ccwu.cc` (keep the existing DNSHE nameservers):

| Type | Name / host | Value / target | TTL |
|---|---|---|---|
| CNAME | `hti` | `ciie-portal.pages.dev` | Automatic / default |

The record was added in DNSHE and verified: `hti.ccwu.cc` resolves through a CNAME to
`ciie-portal.pages.dev`, and Cloudflare Pages shows the domain and certificate as `active`. An external
HTTPS fetch returned the portal landing page (`Student Requests & Permissions · KL MDI&E`).

Note for this computer/network: a Sophos firewall intercepts `hti.ccwu.cc` with its own certificate
and returns HTTP 403 from the KL network. The site itself is active; use another network or ask IT to
allow `hti.ccwu.cc` on this network.

## 7. Pending

1. Add GitHub repository secrets for `.github/workflows/deploy.yml`: `CLOUDFLARE_API_TOKEN`,
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. The workflow is manual (`workflow_dispatch`).
2. Commit and push the current working-tree changes when ready; the live deployment already uses them.
3. Keep the old Worker (account `ade99daa2e4b1300f16396c89d4aeb98`,
   `ciie-portal-api.tarungudipatimadhav.workers.dev`) and old Pages deployment `48940a23` until removal is
   approved.
4. Rotate the previously exposed Cloudflare token `cfut_k2BY...` if not done yet.

## 8. Rollback

- Frontend: Pages deployment history keeps deployment `48940a23` (old frontend) and `0cd28f77` (first new
  frontend build). Roll back in the Cloudflare dashboard (Pages → ciie-portal → Deployments).
- Worker: previous official Worker version `08127145-d95f-43c2-9da9-99caf0a6e131` (first migrated build)
  and the old Worker on account `ade99daa2e4b1300f16396c89d4aeb98` (version `422e9685-101c-4a72-8afe-3b01ad15d1b6`)
  remain available. Roll back with `wrangler rollback` or the dashboard.
- Database: the migration only adds permission keys and audit columns. Old permission rows were renamed,
  so a code rollback also needs the old permission keys restored; the backup JSON has the original rows.
