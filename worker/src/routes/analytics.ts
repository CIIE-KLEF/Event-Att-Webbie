import { Hono, type Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  ELIGIBLE_BATCHES,
  buildAnalyticsOptions,
  buildBatchActivity,
  buildEventRoster,
  buildParticipationAnalytics,
  filterParticipationRecords,
  isPrimaryAdmin,
  scopeRecordsToBatches,
  type EligibleBatch,
  type ParticipationFilters
} from '@cii/shared';
import { requireAuth } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import { loadParticipationDataset } from '../services/participation';
import { getAnalyticsScope } from '../services/permissions';
import type { Env } from '../config';

// Participation dashboard. The Worker limits every number to the viewer's
// batch scope. The browser never receives a batch it was not granted.
const analytics = new Hono<{ Bindings: Env }>();
analytics.use('*', requireAuth);

const DashboardQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  batch: z.enum(['all', 'Y23', 'Y24', 'Y25']).optional(),
  mentorId: z.string().max(80).optional(),
  eventKey: z.string().max(400).optional(),
  category: z.string().max(100).optional()
});

const EventQuery = DashboardQuery.extend({
  eventKey: z.string().min(1).max(400)
});

/** Shared access check and scoped record load for both dashboard endpoints. */
async function scopedRecords(c: Context<{ Bindings: Env }>, q: z.infer<typeof DashboardQuery>) {
  const profile = c.get('profile');
  const scope = await getAnalyticsScope(c.env, profile);
  if (!scope.allowed) return { error: 'FORBIDDEN' as const, scope, profile };
  if (q.batch && q.batch !== 'all' && !scope.batches.includes(q.batch as EligibleBatch)) {
    return { error: 'BATCH_NOT_GRANTED' as const, scope, profile };
  }
  const dataset = await loadParticipationDataset(c.env);
  const scoped = scopeRecordsToBatches(dataset.records, scope.batches);
  const filters: ParticipationFilters = {
    from: q.from || null,
    to: q.to || null,
    batch: q.batch || 'all',
    // Mentor filter is for the primary administrator; faculty scope is batch only.
    mentorId: scope.primary ? q.mentorId || null : null,
    eventKey: q.eventKey || null,
    category: q.category || null
  };
  const filtered = filterParticipationRecords(scoped, filters);
  return { error: null, scope, profile, dataset, scoped, filtered };
}

analytics.get('/dashboard', zValidator('query', DashboardQuery), async (c) => {
  const r = await scopedRecords(c, c.req.valid('query'));
  if (r.error === 'FORBIDDEN') {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have access to the analytics dashboard.');
  }
  if (r.error === 'BATCH_NOT_GRANTED') {
    return errorResponse(c, 403, 'BATCH_NOT_GRANTED', 'You do not have access to this batch.');
  }
  const { scope, profile, dataset, scoped, filtered } = r;
  const result = buildParticipationAnalytics(filtered);

  // Eligible population ignores the period and event filters, so rates stay honest.
  const eligible: Record<EligibleBatch, number> = { Y23: 0, Y24: 0, Y25: 0 };
  for (const s of dataset.students.values()) {
    const b = s.batch as EligibleBatch;
    if (scope.batches.includes(b)) eligible[b] += 1;
  }

  const options = buildAnalyticsOptions(
    scoped,
    scope.primary ? dataset.mentors.map((m) => ({ id: m.id, name: m.display_name || m.name })) : []
  );

  return c.json({
    scope: { batches: scope.batches, primary: scope.primary, allBatches: [...ELIGIBLE_BATCHES] },
    charts: {
      summary: result.summary,
      batchActivity: buildBatchActivity(filtered, eligible).filter((b) => scope.batches.includes(b.batch)),
      // Venue and purpose are only sent by the event detail endpoint.
      eventOverview: result.byEvent.slice(0, 50).map(({ venue: _venue, ...e }) => e)
    },
    options: { ...options, mentors: isPrimaryAdmin(profile) ? options.mentors : [] },
    generatedAt: new Date().toISOString()
  });
});

// Lazy detail for one event. Loaded only when the popup opens.
analytics.get('/event', zValidator('query', EventQuery), async (c) => {
  const r = await scopedRecords(c, c.req.valid('query'));
  if (r.error === 'FORBIDDEN') {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have access to the analytics dashboard.');
  }
  if (r.error === 'BATCH_NOT_GRANTED') {
    return errorResponse(c, 403, 'BATCH_NOT_GRANTED', 'You do not have access to this batch.');
  }
  const { filtered } = r;
  const head = filtered[0];
  if (!head) {
    return errorResponse(c, 404, 'EVENT_NOT_FOUND', 'No participation records for this event in your view.');
  }
  const counts = { pending: 0, approved: 0, verified: 0, rejected: 0 };
  for (const rec of filtered) counts[rec.bucket] += 1;

  return c.json({
    event: {
      eventName: head.eventName,
      category: head.eventCategory,
      startDate: head.eventStartDate,
      endDate: head.eventEndDate,
      // The event request form records a location, not an organiser.
      location: head.venue || null
    },
    counts,
    totalParticipatingStudents: new Set(filtered.filter((rec) => rec.bucket === 'verified').map((rec) => rec.studentId)).size,
    roster: buildEventRoster(filtered.filter((rec) => rec.bucket !== 'rejected')),
    generatedAt: new Date().toISOString()
  });
});

export default analytics;
