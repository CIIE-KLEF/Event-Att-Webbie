# Portal upgrade report: dashboard, mentor import, reminders

Branch: `feature/dashboard-mentor-import`. Nothing is deployed to production, and no
migration has been applied to the shared Supabase project. Both need your approval first.

## 1. What changed

| Area | Change | Where |
|---|---|---|
| Dashboard | Removed monthly trend, frequency, pie, top-10 events, participant table and the old batch distribution. | `frontend/src/components/analytics/ParticipationDashboard.tsx` |
| Batch activity | Y23/Y24/Y25 cards and chart: participating students, verified participations, rate only when the eligible count is known. | `shared/src/mentor.ts` (`buildBatchActivity`) |
| Event overview | Year-wise stacked bars, consistent batch colours, each event clickable. | same as above |
| Event popup | Lazy-loaded modal: dates, category, location, status counts, batch breakdown, teams (collapsible) with mentor, names, registration IDs and status. Teams come from the request, then the student profile, else "Unassigned". | `EventDetailModal.tsx`, `GET /api/analytics/event` |
| Dashboard API | Response slimmed: no participant rows, no venue, no monthly series. | `worker/src/routes/analytics.ts` |
| Excel mapping | Column auto-detection with manual override, pure planner, preview with classifications, inline fixes, add/update/replace modes, pending registrations, failed-row download, history and rollback. | `shared/src/mentorImport.ts`, `worker/src/routes/mentorImport.ts`, `MentorImportWizard.tsx` |
| Import engine | Apply and rollback run as single Postgres transactions. Rollback skips anything changed after the import. | `supabase/migrations/20261231000000_mentor_import.sql` |
| Assignment path | Manual assign and the legacy import now use the batched transaction instead of a per-student loop. | `worker/src/routes/mentorAdmin.ts` |
| Reminders | Rebuilt as a delivery ledger with dedupe, per-stage schedule, proof re-check before every send, backoff, attempt limit, caps, and in-app delivery. SMS is a provider-independent interface with no provider yet. | `worker/src/services/proofReminder.ts`, `reminderPolicy.ts`, `20261231010000_proof_reminder_ledger.sql` |
| Observability | One JSON log line per request with `X-Request-Id` and `Server-Timing`. | `worker/src/index.ts` |

## 2. Test results (local, this branch)

- `npm run typecheck`: clean across shared, worker and frontend.
- `npm test`: 18 files, 154 tests passing. New: 6 dashboard builder tests, 14 import planner tests, 8 reminder service tests against an in-memory database, 9 reminder policy tests.
- `npm run build -w @cii/frontend`: succeeds. The event popup ships as its own chunk.
- SQL: the import and reminder functions were run against PGlite (Postgres in WASM) with a minimal schema. 14 checks pass, covering the stale-preview guard, atomic apply, pending activation, rollback, rollback after a later manual edit, and a profile save that must not be blocked. The harness found and fixed one real bug: rollback could undo a manual reassignment. It is not in the repo.

Not tested: a real Postgres with the full schema and RLS, the live Worker, browser rendering, Lighthouse, k6 load tests, and the mentor/faculty document-access rules.

## 3. Timeout root cause (section 3), as far as the code shows

The production error "The server took too long to answer" has not been measured against live traffic, so no root cause is confirmed. Code findings:

1. **Per-student loop in mapping writes.** Each student made several sequential queries, and the eligible-student list was reloaded for each assignment call. A 3,000-row import meant thousands of round-trips. Fixed on this branch: one load, one transaction.
2. **Reminder job re-scanned everything daily.** Email is off in production (`FEATURE_EMAIL_NOTIFICATIONS = "false"`), so `sendEmail` returned false for every request and nothing was recorded, so the same requests were re-read every run. Fixed: the ledger records each reminder.
3. **Dashboard loads the whole dataset per request** (up to 5,000 profiles, 5,000 requests and 5,000 mappings) and then filters in memory. Not fixed. This is the most likely cause of slow dashboard loads as data grows; the next step is database-side aggregation.

To confirm the cause, use the new `Server-Timing` header and the `evt: req` log lines, then check Supabase query times in the dashboard.

## 4. Notification providers (section 5 and 6)

- **Email:** the existing Resend integration works when `FEATURE_EMAIL_NOTIFICATIONS=true` and `RESEND_API_KEY` is set. Resend's free plan is about 100 emails a day, so the job caps at 90 per run. Not switched on here.
- **In-app:** now live once the migration is applied. This is the only channel that runs with the current production settings.
- **SMS:** no provider is chosen. Indian transactional SMS needs a DLT-registered sender ID and approved templates, and providers charge per message. Not purchased or enabled. `smsProviderFor()` returns null until you approve a provider. Template wording lives in `reminderSmsText()`; it must match the DLT template exactly.

## 5. Grafana and monitoring (sections 6 and 7)

Free-tier facts from public pages (checked 2026-12-31, search snippets only; verify before relying on them):

- Grafana Cloud Free keeps metrics, logs, traces and k6 data for 14 days, with a 50 GB monthly cap on logs and traces and a 10,000 active-series metrics limit ([Grafana free tier](https://grafana.com/products/cloud/free-tier), [pricing](https://grafana.com/pricing/)).
- Alerting and synthetic monitoring limits were not found in the search results. Check Grafana's pricing page directly.
- Cloudflare Workers free plan: 100,000 requests a day and 10 ms CPU per invocation. Cron triggers: 5 per account on the free plan. Workers Logs retention is reported inconsistently (3 or 7 days) ([Workers limits](https://developers.cloudflare.com/workers/platform/limits), [pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)).

Not done: no Grafana account was created and no data was sent to any external service. Recommended approach when approved: Cloudflare-native logs for the Worker, and an uptime check from Grafana Cloud Free that hits only `/api/health`. Student records and document content must never go to a monitoring provider.

Risk: the reminder job does database work for up to 200 deliveries per run. CPU time is capped on the free plan, so check the Worker's CPU usage after the migration.

## 6. Permissions (section 2) and documents

- The new analytics endpoints reuse the existing faculty and admin scope check. Mentors get no access through them.
- Not audited: the document download route has no mentor-specific rule, and mentor access to documents of their own students was not verified. This needs a dedicated review before production.

## 7. Migrations to review before applying

Apply in order, to the shared Supabase project only after you approve:

1. `20261231000000_mentor_import.sql`: import run tables, pending mappings, activation trigger, apply and rollback functions.
2. `20261231010000_proof_reminder_ledger.sql`: reminder delivery ledger.

The current Worker code calls the first migration's functions in the manual assign path, so apply the migration before deploying the Worker.

## 8. Remaining limitations

- Performance targets (section 8) and Lighthouse/k6 results (section 9): not measured. No fabricated numbers are given.
- Cache invalidation: the Worker has no cache. Mentor views read the database live, so a reassignment takes effect immediately. If caching is added later, it must be invalidated on mapping changes.
- Organiser is not shown in the event popup, because event requests do not store one.
- The brief's production URL (`hti.ccwu.cc`) and the configured URL (`hti-portal.pages.dev`) disagree. Reminder links use `APP_URL`.
- The brief asks for approval before production deployment. Not done.
