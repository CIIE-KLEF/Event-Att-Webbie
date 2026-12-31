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
