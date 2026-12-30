import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  ELIGIBLE_BATCHES,
  buildAnalyticsOptions,
  buildBatchTrend,
  buildFrequency,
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

analytics.get('/dashboard', zValidator('query', DashboardQuery), async (c) => {
  const profile = c.get('profile');
  const scope = await getAnalyticsScope(c.env, profile);
  if (!scope.allowed) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have access to the analytics dashboard.');
  }
  const q = c.req.valid('query');
  if (q.batch && q.batch !== 'all' && !scope.batches.includes(q.batch as EligibleBatch)) {
    return errorResponse(c, 403, 'BATCH_NOT_GRANTED', 'You do not have access to this batch.');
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
  const result = buildParticipationAnalytics(filtered);

  const assigned: Record<EligibleBatch, number> = { Y23: 0, Y24: 0, Y25: 0 };
  for (const s of dataset.students.values()) {
    const b = s.batch as EligibleBatch;
    if (scope.batches.includes(b)) assigned[b] += 1;
  }

  const options = buildAnalyticsOptions(
    scoped,
    scope.primary ? dataset.mentors.map((m) => ({ id: m.id, name: m.display_name || m.name })) : []
  );

  return c.json({
    scope: { batches: scope.batches, primary: scope.primary, allBatches: [...ELIGIBLE_BATCHES] },
    charts: {
      summary: result.summary,
      byBatch: result.byBatch.filter((b) => scope.batches.includes(b.batch)),
      assignedByBatch: assigned,
      byEvent: result.byEvent.slice(0, 50).map(({ venue: _venue, ...e }) => e),
      weeklyByBatch: buildBatchTrend(filtered, 'week'),
      monthlyByBatch: buildBatchTrend(filtered, 'month'),
      monthlyTrend: result.monthlyTrend,
      frequency: buildFrequency(filtered)
    },
    // Participant rows for drill-down. Venue and purpose are not sent.
    records: filtered.map((r) => ({
      studentName: r.studentName,
      registrationId: r.registrationId,
      batch: r.batch,
      mentorName: r.mentorName,
      eventName: r.eventName,
      eventCategory: r.eventCategory,
      eventStartDate: r.eventStartDate,
      eventEndDate: r.eventEndDate,
      status: r.status,
      bucket: r.bucket
    })),
    options: { ...options, mentors: isPrimaryAdmin(profile) ? options.mentors : [] },
    generatedAt: new Date().toISOString()
  });
});

export default analytics;
