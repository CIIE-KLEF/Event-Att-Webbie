# Project progress

Branch: `feature/dashboard-mentor-import`. Production is not deployed from this branch. Final production merge and deploy need Tarun's approval.

## Environments

| Item | Value |
|---|---|
| Production Worker | `ciie-portal-api` (ciie-portal-api.ciieklef.workers.dev) |
| Production Supabase | `pcvdveneytcbzwsskgtp` |
| Preview Worker | `ciie-portal-api-preview` (https://ciie-portal-api-preview.ciieklef.workers.dev) |
| Preview Supabase | `gqoryefldwshollggtyl` |
| Preview KV | `RATE_LIMITS` id `215688b59b1a43f981b2f18903622c34` (separate from production) |
| Preview R2 | `ciie-preview-private-documents` (separate from production) |
| Preview secrets | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (names only; values never recorded here) |

## Completed

| Task | Commit | Verification |
|---|---|---|
| Remove public student self-registration (`/api/auth/signup`, Signup page, links, config) | `a93e848` | typecheck clean, 154 tests |
| Participation reads paged (no 5,000-row cap), errors thrown, chunks parallel | `bc6efc8` | 159 tests (5 new in `tests/paging.test.ts`) |
| Isolated `[env.preview]` (KV, R2, Durable Object migration, vars) | `9f694fb` | dry run |
| Preview cron disabled (`[env.preview.triggers] crons = []`) | uncommitted at time of writing | deploy output |
| Preview Worker deployed | — | `/api/health` returns database ok, r2 ok |
| Preview schema compared with production | — | md5 of columns, functions, policies and triggers identical (229 columns, 15 functions, 15 policies, 5 triggers) |

## Pending

1. ~~Preview seed~~ **Done.** The 7 `preview_dev_seed` profiles were kept in place (their IDs are referenced by about 25 foreign keys) and their identity fields rewritten to `*.test@example.test`. Backup of the original fields: `$TEMP/claude/scratch/preview-seed-backup-2026-12-31.json`. Passwords for the synthetic accounts: `$TEMP/claude/scratch/preview-test-password.txt`. Sign-in verified against the preview Auth API: correct password returns 200 with a token, wrong password returns 400. Root causes found on the way: null `auth.users.created_at` (GoTrue 500), no identity rows (login fails), null `instance_id`.
2. **Preview frontend:** not deployed. Needs `APP_URL` for the preview in `[env.preview.vars]`, and a Pages project separate from production.
3. **Supabase Auth:** turn off "Allow new users to sign up" for production and preview (dashboard, Tarun).
4. **Login and `/me`:** already at the minimum DB hops for the current design. Local JWT verification needs a written security review (signing keys, revocation, suspension) before implementation.
5. **Dashboard aggregation:** move the participation calculations into SQL functions. Current state is paged raw reads.
6. **Excel mentor import:** idempotency keys, persisted run status, bulk writes, progress, and tests at 100/500/1,000/3,000 students.
7. **Security audit:** mentor cross-access, document download authorization, direct API with manipulated IDs, cache after permission change, secondary admin restrictions.
8. **Notifications:** email on preview disabled. Reminder dedupe and cancellation exist in code. Needs test on preview.
9. **Monitoring:** Grafana Cloud Free not set up. No account created.
10. **Measurements:** browser E2E, Lighthouse mobile, k6, before/after timings. None run.

## Measured so far (production, read-only, 24 h window to 2026-12-31 12:00 UTC)

- Postgres execution of the profiles query: 0.97 ms.
- Supabase gateway origin time for the same request: 320–470 ms.
- From this machine to the Worker: `/api/auth/me` (401, no DB) 0.26–0.34 s; `/api/auth/mfa-required` (one profile query) 0.91–1.08 s; `/api/health` 0.74–2.0 s.
- Supabase edge logs: no 4xx or 5xx responses in the window (934 × 200, 57 × 201).
- Client abort at 20 s (`frontend/src/lib/api.ts`). Not reproduced. Cause not confirmed.

## Blockers

- Preview seed provenance: needs a backup decision before replacement (Tarun confirms the backup location is acceptable).
- Supabase Auth signup toggle: dashboard only.

## Next execution steps

1. Commit the preview cron change.
2. Back up the 7 preview profiles to `C:/Users/tarun/AppData/Local/Temp/claude/scratch/` (not the repo), then replace with synthetic accounts.
3. Add `APP_URL` to `[env.preview.vars]` once the preview frontend URL is known. Deploy the frontend to a separate Pages project.
4. Run the login and dashboard against the preview Worker; record timings.
5. Then items 5–6 above, each with tests and a commit.

## Session update: preview deployed, import benchmarks, retry safety

Verified on preview (`ciie-portal-api-preview` and `ciie-portal-preview`, `gqoryefldwshollggtyl`). Production is untouched.

**Deployed**
- Preview Worker: https://ciie-portal-api-preview.ciieklef.workers.dev (version `abac8131`). CORS and `APP_URL` set to the preview frontend. Smart Placement enabled on preview only (`[env.preview.placement] mode = "smart"`), not yet measured.
- Preview frontend: https://ciie-portal-preview.pages.dev (deployment `d521f98d`). Built with the preview API and preview Supabase URL and publishable key. Checked: bundle references only the preview hosts.

**Preview schema**
- Hashes of columns, functions, policies and triggers match production.
- Two migrations added on preview only: `20261231030000_mentor_import_rollback_counts` (rollback reports `deactivated`), `20261231040000_mentor_import_idempotency` (`client_key` with a unique index). Both are in `supabase/migrations/` and must be applied to production before the Worker that uses them is deployed.

**Synthetic data (preview only)**
- 7 accounts `*.test@example.test` (password in the scratch note, not the repo). Sign-in through `/api/auth/login` returns a token; wrong password returns 400.
- 3,000 students `syn0001…syn3000@student.example.test`, 1,000 each in Y23, Y24, Y25.

**Measured on preview (wall-clock from this machine, real requests)**
- Login (admin, student, faculty): 2.0–2.8 s. Before any optimisation.
- `/api/auth/me` TTFB: 0.80–1.14 s.
- Dashboard TTFB: 1.44–2.05 s.
- Import plan (mentor.test, `mode=add`): 100 rows 1.57 s, 500 rows 2.87 s, 1,000 rows 2.88 s, 3,000 rows 2.45 s.
- Import apply: 100 rows 2.0 s, 500 rows 1.6 s, 1,000 rows 2.7 s, 3,000 rows 2.5 s.

**Verified persistence (independent SQL, not the API response)**
- 100 / 500 / 1,000 / 3,000 imports: distinct students with an active primary mapping to `mentor.test` equal the rows imported (100, 500, 1,000, 3,000). Zero extra rows.
- Rollback on each run deactivates every created mapping. The response previously said `restored: 0` (a reporting bug, fixed in migration `…030000`; the database was always correct).
- Retry safety: applying twice with the same `clientKey` returns the first run ID and writes nothing the second time (one run row, 3,000 active mappings, 3,000 change rows).

**Decisions**
- Local JWT verification: **not implemented.** Supabase signs tokens with ES256 and publishes a JWKS, so it is technically possible. But verifying locally cannot see a logout or account suspension until the token expires. Your rule was to keep `auth.getUser()` when that equivalence can't be kept. So `requireAuth` still makes two database hops per request.
- Dashboard SQL aggregation: **not done.** At this data size the dashboard is one parallel read wave plus auth, so the time is spent on hops, not on rows. The aggregation would reduce payload size and CPU as the data grows. I'd schedule it after the import work.

**Known issues**
- `frontend/index.html` still preconnects to the production API. Harmless for correctness, but the preview page opens a connection to production. Fix before any production deploy.
- Login is 2.0–2.8 s, above the 1–2 s target. The cause is two GoTrue and profile round trips at roughly 0.6–0.7 s each.
- No browser E2E, Lighthouse or k6 run yet.

**Next**
1. Browser test of login, dashboard and an import through the wizard on preview.
2. Mentor access audit (cross-mentor reads, document downloads, stale cache after reassignment).
3. Grafana Cloud Free setup and an uptime check on `/api/health`.

## Session update 2: browser checks, access control, robots

**Browser (Chrome DevTools, preview frontend, isolated profile)**
- Login page has no "Create account" link (signup removal confirmed in the UI).
- Admin sign-in (captcha typed as shown): click to `/admin/users` in 2.9 s.
- Cold dashboard load (`/admin/analytics`, reload with cache ignored): DOMContentLoaded 338 ms; `/api/auth/me` 460 ms; `/api/analytics/dashboard` 1,297 ms, starting only at 1,024 ms after the app's auth bootstrap. Dashboard ready about 2.3 s after navigation.
- Dashboard renders real preview data: batch counts 1000 / 1002 / 1000 eligible (the 1002 includes two seed students), event overview renders.
- Lighthouse mobile on the dashboard: Accessibility 98, Best Practices 96, SEO 92, Agentic 50. The performance score is not produced by this tool and has not been measured. Failing audits: logo `img` aspect ratio, heading order (`h3` after `h1`), an event button whose accessible name differs from its label, and `robots.txt` (now fixed: the SPA was serving HTML for it).

**Access control (`scripts/security-smoke.mjs`, live on preview): 7 of 7 pass**
- Anonymous → dashboard: 401. Student → dashboard: 403. Student → mentor import plan and apply: 403.
- Faculty without MFA onboarding → dashboard: 403. Forged token: 401. Missing bearer: 401.
- Suspension is enforced immediately: a student whose account was set to `deactivated` was refused with a token issued before the change (403 `ACCOUNT_DEACTIVATED`). Account restored afterwards.

**Still open**
- Cross-mentor isolation needs a mentor account that has completed MFA onboarding (a TOTP secret to test with). `mentor.test` has not, so the mentor-scoped routes have not been exercised.
- Document download authorisation for mentors: not tested.
- Grafana Cloud Free: no account, no dashboards.
- Login target 1–2 s: 2.9 s measured in the browser. Not met.
- Dashboard aggregation SQL and the k6 load test: not done.
- Preview `index.html` still preconnects to the production API host.

## Session update 3: mentor isolation (preview)

**Preview state changed for this test (preview only, not production)**
- `mentor.test@example.test` enrolled in TOTP MFA (secret held only in a test process, not stored).
- Granted `mentor.dashboard.view` to `mentor.test` (granted_by `admin.test`). No faculty account had any permission on preview before this; the mentor route is refused without it, which is the intended default.

**Measured (live preview Worker, MFA session)**

| Check | Expected | Got |
|---|---|---|
| Mentor dashboard, no `X-MFA-Token` | 401 | 401 `MFA_REQUIRED` |
| Mentor dashboard, with MFA | 200 | 200 |
| Student mapped to this mentor (`syn0001`) | 200 | 200 |
| Student not mapped (`student1`) | 403 | 403 |
| Student not mapped (`student2`) | 403 | 403 |
| Admin mentor mappings list | 403 | 403 |
| Overall analytics dashboard | 403 | 403 |

**Not measured**
- Revocation timing: that a revoked `mentor.dashboard.view` takes effect on the next request. The permission is read per request in `worker/src/services/permissions.ts`; this was read from code, not tested live.
- Document download authorisation by mentors.
- Cross-mentor reads beyond these two students (only one mentor account is enrolled).
