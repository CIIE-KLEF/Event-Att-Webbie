import { describe, it, expect } from 'vitest';
import {
  batchesFromPermissionKeys,
  scopeRecordsToBatches,
  buildBatchTrend,
  buildFrequency,
  type ParticipationRecord
} from '../shared/src/mentor';
import { hasPermissionKey, hasAnyPermissionKey } from '../shared/src/rbac';

function rec(p: Partial<ParticipationRecord>): ParticipationRecord {
  return {
    requestId: 'r', requestIds: ['r'], studentId: 's1', studentName: 'A', registrationId: '23', batch: 'Y23',
    dept: '', mentorId: null, mentorName: 'Unassigned', eventKey: 'e|2026-01-05|2026-01-05', eventName: 'E',
    eventCategory: 'Tech', eventStartDate: '2026-01-05', eventEndDate: '2026-01-05', venue: '', purpose: '',
    status: 'Completed', bucket: 'verified', submittedAt: '', verifiedAt: null, ...p
  } as ParticipationRecord;
}

describe('analytics batch scope', () => {
  it('maps granted batch keys to batches and ignores unknown keys', () => {
    expect(batchesFromPermissionKeys(['analytics.batch.Y24', 'analytics.view', 'analytics.batch.X9'])).toEqual(['Y24']);
    expect(batchesFromPermissionKeys([])).toEqual([]);
  });

  it('returns nothing when no batch is allowed', () => {
    const rows = [rec({ batch: 'Y23' }), rec({ batch: 'Y25' })];
    expect(scopeRecordsToBatches(rows, [])).toEqual([]);
    expect(scopeRecordsToBatches(rows, ['Y25']).map((r) => r.batch)).toEqual(['Y25']);
  });

  it('faculty analytics need both the dashboard and analytics keys', () => {
    const onlyDashboard = ['faculty.dashboard.view'];
    expect(hasPermissionKey('faculty', onlyDashboard, 'analytics.view')).toBe(false);
    expect(hasPermissionKey('faculty', ['analytics.view'], 'analytics.view')).toBe(true);
    expect(hasPermissionKey('student', ['analytics.view'], 'analytics.view')).toBe(false);
    expect(hasAnyPermissionKey('admin', [], ['analytics.view'])).toBe(true);
  });
});

describe('batch trend and frequency charts', () => {
  it('counts valid participations per batch per week and skips rejected rows', () => {
    const rows = [
      rec({ batch: 'Y23', eventStartDate: '2026-01-05' }),
      rec({ batch: 'Y24', studentId: 's2', eventStartDate: '2026-01-06' }),
      rec({ batch: 'Y25', studentId: 's3', eventStartDate: '2026-01-06', bucket: 'rejected', status: 'Rejected' })
    ];
    const trend = buildBatchTrend(rows, 'week');
    expect(trend).toHaveLength(1);
    expect(trend[0]).toMatchObject({ key: '2026-01-05', Y23: 1, Y24: 1, Y25: 0 });
  });

  it('groups month trend by IST month key', () => {
    const trend = buildBatchTrend([rec({ eventStartDate: '2026-02-28' }), rec({ eventStartDate: '2026-03-01', studentId: 's2' })], 'month');
    expect(trend.map((t) => t.key)).toEqual(['2026-02', '2026-03']);
  });

  it('buckets students by distinct events attended, capping at 4+', () => {
    const rows: ParticipationRecord[] = [];
    for (let i = 0; i < 5; i++) rows.push(rec({ studentId: 'heavy', eventKey: `e${i}` }));
    rows.push(rec({ studentId: 'once', eventKey: 'x' }));
    rows.push(rec({ studentId: 'once', eventKey: 'x' })); // same event, counted once
    rows.push(rec({ studentId: 'rej', eventKey: 'y', bucket: 'rejected' }));
    const freq = buildFrequency(rows);
    expect(freq.find((f) => f.label === '1 event')!.students).toBe(1);
    expect(freq.find((f) => f.label === '4+ events')!.students).toBe(1);
    expect(freq.find((f) => f.label === '2 events')!.students).toBe(0);
  });
});
