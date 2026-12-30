import { SYSTEM_ADMIN_ID as SYSTEM_ADMIN, type RequestStatus, type UserRole } from './types';

// Pure mentor and participation analytics rules shared by the Worker, the
// browser and the tests. The Worker enforces the same rules on every request.

export const ELIGIBLE_BATCHES = ['Y23', 'Y24', 'Y25'] as const;
export type EligibleBatch = (typeof ELIGIBLE_BATCHES)[number];

export function isEligibleBatchValue(value: unknown): value is EligibleBatch {
  return value === 'Y23' || value === 'Y24' || value === 'Y25';
}

/**
 * Resolve the eligible batch for a student. Verified profile year wins.
 * When the year is missing, the registration-ID format decides: 23xxxxxxxx
 * is Y23, 24xxxxxxxx is Y24 and 25xxxxxxxx is Y25.
 */
export function resolveEligibleBatch(
  year: string | null | undefined,
  registrationId: string | null | undefined
): EligibleBatch | null {
  const text = (year || '').trim().toUpperCase();
  if (isEligibleBatchValue(text)) return text;
  // A set year outside Y23/Y24/Y25 is respected, not overridden.
  if (text !== '') return null;
  const digits = (registrationId || '').replace(/\D/g, '');
  if (digits.startsWith('23')) return 'Y23';
  if (digits.startsWith('24')) return 'Y24';
  if (digits.startsWith('25')) return 'Y25';
  return null;
}

/** Only the primary administrator sees admin analytics and mentor mappings. */
export function isPrimaryAdmin(profile: { id?: string | null; role?: string | null } | null | undefined): boolean {
  return !!profile && profile.role === 'admin' && profile.id === SYSTEM_ADMIN;
}

export type ParticipationBucket = 'pending' | 'approved' | 'verified' | 'rejected';

/** Status groups: an approved request is not proof of attendance. */
export function participationBucket(status: RequestStatus | string): ParticipationBucket {
  switch (status) {
    case 'Completed':
      return 'verified';
    case 'Approved':
    case 'Proof Pending':
      return 'approved';
    case 'Rejected':
      return 'rejected';
    default:
      return 'pending';
  }
}

export const BUCKET_LABELS: Record<ParticipationBucket, string> = {
  pending: 'Pending approval',
  approved: 'Approved (not yet verified)',
  verified: 'Verified completed',
  rejected: 'Rejected'
};

const BUCKET_RANK: Record<ParticipationBucket, number> = {
  verified: 4,
  approved: 3,
  pending: 2,
  rejected: 1
};

/** One event is identified by its name and dates, so repeat requests do not double count. */
export function eventKey(eventName: string | null | undefined, startDate: string | null | undefined, endDate: string | null | undefined): string {
  const name = (eventName || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const start = (startDate || '').trim().slice(0, 10);
  const end = (endDate || '').trim().slice(0, 10);
  return `${name}|${start}|${end}`;
}

// ---------------------------------------------------------------------------
// IST date helpers. Event dates are calendar dates (YYYY-MM-DD); "today" is
// the current date in India time (UTC+05:30).
// ---------------------------------------------------------------------------
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function istDateString(date: Date = new Date()): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function dateMs(dateStr: string): number {
  return Date.parse(`${dateStr}T00:00:00Z`);
}

function msToDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Monday of the week that holds this calendar date. */
export function weekStart(dateStr: string): string {
  const ms = dateMs(dateStr);
  const day = new Date(ms).getUTCDay(); // 0 = Sunday
  const offset = day === 0 ? -6 : 1 - day;
  return msToDate(ms + offset * DAY_MS);
}

export function weekEnd(dateStr: string): string {
  return msToDate(dateMs(weekStart(dateStr)) + 6 * DAY_MS);
}

export function monthKey(dateStr: string): string {
  return (dateStr || '').slice(0, 7);
}

export function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  if (!y || !m) return key;
  const d = new Date(Date.UTC(y, m - 1, 1));
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function weekLabel(start: string): string {
  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${weekEnd(start)}T00:00:00Z`);
  const fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  return `${fmt(s)} – ${fmt(e)}`;
}

/** Inclusive IST range helpers for quick filters. */
export function thisWeekRange(now: Date = new Date()): { from: string; to: string } {
  const today = istDateString(now);
  return { from: weekStart(today), to: weekEnd(today) };
}

export function thisMonthRange(now: Date = new Date()): { from: string; to: string } {
  const today = istDateString(now);
  const key = monthKey(today);
  const [y, m] = key.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${key}-01`, to: `${key}-${String(lastDay).padStart(2, '0')}` };
}

// ---------------------------------------------------------------------------
// Participation records and analytics
// ---------------------------------------------------------------------------
export interface ParticipationRecord {
  requestId: string;
  requestIds: string[];
  studentId: string;
  studentName: string;
  registrationId: string;
  batch: EligibleBatch;
  dept: string;
  /** Team from the event request, else the student profile. Null when unknown. */
  teamName?: string | null;
  mentorId: string | null;
  mentorName: string;
  eventKey: string;
  eventName: string;
  eventCategory: string;
  eventStartDate: string;
  eventEndDate: string;
  venue: string;
  purpose: string;
  status: RequestStatus;
  bucket: ParticipationBucket;
  submittedAt: string;
  verifiedAt: string | null;
}

export interface ParticipationFilters {
  from?: string | null;
  to?: string | null;
  batch?: EligibleBatch | 'all' | null;
  mentorId?: string | null;
  eventKey?: string | null;
  category?: string | null;
  search?: string | null;
  studentId?: string | null;
}

export interface StudentRef {
  id: string;
  name: string;
  student_id: string | null;
  year: string | null;
  dept: string | null;
  status?: string | null;
  team_name?: string | null;
}

export interface MentorMappingRef {
  student_id: string;
  mentor_id: string | null;
  active: boolean;
}

export interface RawRequestRef {
  id: string;
  student_id: string;
  event_name: string;
  event_category?: string | null;
  start_date: string;
  end_date: string;
  venue: string | null;
  purpose: string | null;
  team_name?: string | null;
  status: RequestStatus;
  created_at: string;
  updated_at?: string | null;
  completed_at?: string | null;
  deleted_at?: string | null;
}

/** Build deduped participation records. One student + one event counts once. */
export function buildParticipationRecords(
  requests: RawRequestRef[],
  students: Map<string, StudentRef>,
  mentorByStudent: Map<string, { id: string; name: string }>
): ParticipationRecord[] {
  const byKey = new Map<string, ParticipationRecord>();
  for (const req of requests) {
    if (req.deleted_at) continue;
    const student = students.get(req.student_id);
    if (!student) continue;
    const batch = resolveEligibleBatch(student.year, student.student_id);
    if (!batch) continue;

    const key = eventKey(req.event_name, req.start_date, req.end_date);
    const dedupeKey = `${req.student_id}|${key}`;
    const status = req.status;
    const bucket = participationBucket(status);
    const mentor = mentorByStudent.get(req.student_id) || null;
    const record: ParticipationRecord = {
      requestId: req.id,
      requestIds: [req.id],
      studentId: req.student_id,
      studentName: student.name,
      registrationId: student.student_id || '',
      batch,
      dept: student.dept || '',
      teamName: (req.team_name || student.team_name || '').trim() || null,
      mentorId: mentor?.id || null,
      mentorName: mentor?.name || 'Unassigned',
      eventKey: key,
      eventName: req.event_name,
      eventCategory: (req.event_category || '').trim() || 'Uncategorized',
      eventStartDate: (req.start_date || '').slice(0, 10),
      eventEndDate: (req.end_date || '').slice(0, 10),
      venue: req.venue || '',
      purpose: req.purpose || '',
      status,
      bucket,
      submittedAt: req.created_at,
      verifiedAt: bucket === 'verified' ? req.completed_at || req.updated_at || req.created_at : null
    };

    const existing = byKey.get(dedupeKey);
    if (!existing) {
      byKey.set(dedupeKey, record);
      continue;
    }
    // Keep the most advanced status and all request IDs. Never double count.
    const keepNew = BUCKET_RANK[bucket] > BUCKET_RANK[existing.bucket];
    const requestIds = [...new Set([...existing.requestIds, req.id])];
    const primary = keepNew ? record : existing;
    byKey.set(dedupeKey, { ...primary, requestIds });
  }
  return [...byKey.values()].sort((a, b) => {
    const byDate = b.eventStartDate.localeCompare(a.eventStartDate);
    if (byDate !== 0) return byDate;
    return a.studentName.localeCompare(b.studentName);
  });
}

export function filterParticipationRecords(records: ParticipationRecord[], filters: ParticipationFilters): ParticipationRecord[] {
  const from = filters.from || null;
  const to = filters.to || null;
  const batch = filters.batch && filters.batch !== 'all' ? filters.batch : null;
  const term = (filters.search || '').trim().toLowerCase();
  const category = (filters.category || '').trim().toLowerCase();
  return records.filter((r) => {
    // Calendar date comparison in IST uses the event start date directly.
    if (from && r.eventStartDate < from) return false;
    if (to && r.eventStartDate > to) return false;
    if (batch && r.batch !== batch) return false;
    if (filters.mentorId === 'unassigned') {
      if (r.mentorId) return false;
    } else if (filters.mentorId && r.mentorId !== filters.mentorId) {
      return false;
    }
    if (filters.eventKey && r.eventKey !== filters.eventKey) return false;
    if (category && category !== 'all' && r.eventCategory.toLowerCase() !== category) return false;
    if (filters.studentId && r.studentId !== filters.studentId) return false;
    if (term) {
      const hay = [r.studentName, r.registrationId, r.eventName, r.eventCategory, r.mentorName, r.batch]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });
}

export interface BucketCounts {
  pending: number;
  approved: number;
  verified: number;
  rejected: number;
}

export interface BatchStat extends BucketCounts {
  batch: EligibleBatch;
  uniqueStudents: number;
  verifiedStudents: number;
  participations: number;
  events: number;
}

export interface EventBatchBreakdown {
  students: number;
  verified: number;
}

export interface EventStat extends BucketCounts {
  eventKey: string;
  eventName: string;
  eventCategory: string;
  eventStartDate: string;
  eventEndDate: string;
  venue: string;
  uniqueStudents: number;
  verifiedStudents: number;
  participations: number;
  batches: Record<EligibleBatch, EventBatchBreakdown>;
}

export interface MentorStat extends BucketCounts {
  mentorId: string | null;
  mentorName: string;
  uniqueStudents: number;
  verifiedStudents: number;
  participations: number;
  events: number;
  batches: Record<EligibleBatch, number>;
}

export interface TrendPoint extends BucketCounts {
  key: string;
  label: string;
  start: string;
  end?: string;
  participations: number;
}

export interface AnalyticsSummary extends BucketCounts {
  uniqueStudents: number;
  verifiedUniqueStudents: number;
  totalParticipations: number;
  eventsRequested: number;
  eventsAttended: number;
  totalRecords: number;
}

export interface ParticipationAnalytics {
  summary: AnalyticsSummary;
  byBatch: BatchStat[];
  byEvent: EventStat[];
  byMentor: MentorStat[];
  weeklyTrend: TrendPoint[];
  monthlyTrend: TrendPoint[];
}

function countBuckets(records: ParticipationRecord[], out: BucketCounts): BucketCounts {
  for (const r of records) out[r.bucket] += 1;
  return out;
}

function emptyBuckets(): BucketCounts {
  return { pending: 0, approved: 0, verified: 0, rejected: 0 };
}

function uniqueCount(records: ParticipationRecord[], predicate?: (r: ParticipationRecord) => boolean): number {
  const set = new Set<string>();
  for (const r of records) {
    if (!predicate || predicate(r)) set.add(r.studentId);
  }
  return set.size;
}

export function buildParticipationAnalytics(records: ParticipationRecord[]): ParticipationAnalytics {
  const valid = records.filter((r) => r.bucket !== 'rejected');
  const summary: AnalyticsSummary = {
    ...countBuckets(records, emptyBuckets()),
    uniqueStudents: uniqueCount(records, (r) => r.bucket === 'verified'),
    verifiedUniqueStudents: uniqueCount(records, (r) => r.bucket === 'verified'),
    totalParticipations: valid.length,
    eventsRequested: new Set(valid.map((r) => r.eventKey)).size,
    eventsAttended: new Set(records.filter((r) => r.bucket === 'verified').map((r) => r.eventKey)).size,
    totalRecords: records.length
  };

  const byBatch: BatchStat[] = ELIGIBLE_BATCHES.map((batch) => {
    const rows = records.filter((r) => r.batch === batch);
    const validRows = rows.filter((r) => r.bucket !== 'rejected');
    return {
      batch,
      ...countBuckets(rows, emptyBuckets()),
      uniqueStudents: uniqueCount(validRows),
      verifiedStudents: uniqueCount(rows, (r) => r.bucket === 'verified'),
      participations: validRows.length,
      events: new Set(validRows.map((r) => r.eventKey)).size
    };
  });

  const eventMap = new Map<string, EventStat>();
  for (const r of records) {
    let stat = eventMap.get(r.eventKey);
    if (!stat) {
      stat = {
        eventKey: r.eventKey,
        eventName: r.eventName,
        eventCategory: r.eventCategory,
        eventStartDate: r.eventStartDate,
        eventEndDate: r.eventEndDate,
        venue: r.venue,
        ...emptyBuckets(),
        uniqueStudents: 0,
        verifiedStudents: 0,
        participations: 0,
        batches: {
          Y23: { students: 0, verified: 0 },
          Y24: { students: 0, verified: 0 },
          Y25: { students: 0, verified: 0 }
        }
      };
      eventMap.set(r.eventKey, stat);
    }
    stat[r.bucket] += 1;
  }
  for (const stat of eventMap.values()) {
    const rows = records.filter((r) => r.eventKey === stat.eventKey);
    const validRows = rows.filter((r) => r.bucket !== 'rejected');
    stat.uniqueStudents = uniqueCount(validRows);
    stat.verifiedStudents = uniqueCount(rows, (r) => r.bucket === 'verified');
    stat.participations = validRows.length;
    for (const batch of ELIGIBLE_BATCHES) {
      stat.batches[batch] = {
        students: uniqueCount(validRows, (r) => r.batch === batch),
        verified: uniqueCount(rows, (r) => r.batch === batch && r.bucket === 'verified')
      };
    }
  }

  const byEvent = [...eventMap.values()].sort((a, b) => {
    const byDate = b.eventStartDate.localeCompare(a.eventStartDate);
    return byDate !== 0 ? byDate : a.eventName.localeCompare(b.eventName);
  });

  const mentorMap = new Map<string, MentorStat>();
  for (const r of records) {
    const id = r.mentorId || '__unassigned__';
    let stat = mentorMap.get(id);
    if (!stat) {
      stat = {
        mentorId: r.mentorId,
        mentorName: r.mentorName || 'Unassigned',
        ...emptyBuckets(),
        uniqueStudents: 0,
        verifiedStudents: 0,
        participations: 0,
        events: 0,
        batches: { Y23: 0, Y24: 0, Y25: 0 }
      };
      mentorMap.set(id, stat);
    }
    stat[r.bucket] += 1;
  }
  for (const stat of mentorMap.values()) {
    const key = stat.mentorId || '__unassigned__';
    const rows = records.filter((r) => (r.mentorId || '__unassigned__') === key);
    const validRows = rows.filter((r) => r.bucket !== 'rejected');
    stat.uniqueStudents = uniqueCount(validRows);
    stat.verifiedStudents = uniqueCount(rows, (r) => r.bucket === 'verified');
    stat.participations = validRows.length;
    stat.events = new Set(validRows.map((r) => r.eventKey)).size;
    for (const batch of ELIGIBLE_BATCHES) {
      stat.batches[batch] = uniqueCount(validRows, (r) => r.batch === batch);
    }
  }
  const byMentor = [...mentorMap.values()].sort((a, b) => {
    if (!a.mentorId) return 1;
    if (!b.mentorId) return -1;
    return a.mentorName.localeCompare(b.mentorName);
  });

  // Trends use the actual event start date and are grouped in IST calendar weeks/months.
  const monthMap = new Map<string, TrendPoint>();
  for (const r of records) {
    const key = monthKey(r.eventStartDate);
    if (!key) continue;
    let point = monthMap.get(key);
    if (!point) {
      point = { key, label: monthLabel(key), start: `${key}-01`, ...emptyBuckets(), participations: 0 };
      monthMap.set(key, point);
    }
    point[r.bucket] += 1;
    if (r.bucket !== 'rejected') point.participations += 1;
  }
  const monthlyTrend = [...monthMap.values()].sort((a, b) => a.key.localeCompare(b.key));

  const weekMap = new Map<string, TrendPoint>();
  for (const r of records) {
    const start = r.eventStartDate ? weekStart(r.eventStartDate) : '';
    if (!start) continue;
    let point = weekMap.get(start);
    if (!point) {
      point = {
        key: start,
        label: weekLabel(start),
        start,
        end: weekEnd(start),
        ...emptyBuckets(),
        participations: 0
      };
      weekMap.set(start, point);
    }
    point[r.bucket] += 1;
    if (r.bucket !== 'rejected') point.participations += 1;
  }
  const weeklyTrend = [...weekMap.values()].sort((a, b) => a.key.localeCompare(b.key));

  return { summary, byBatch, byEvent, byMentor, weeklyTrend, monthlyTrend };
}

// ---------------------------------------------------------------------------
// Report rows (flat rows for Excel and CSV export)
// ---------------------------------------------------------------------------
export type ReportKind = 'complete' | 'batch' | 'mentor' | 'student' | 'weekly' | 'monthly' | 'event';

export const REPORT_KINDS: Array<{ key: ReportKind; label: string }> = [
  { key: 'complete', label: 'Complete participation report' },
  { key: 'batch', label: 'Batch-wise report' },
  { key: 'mentor', label: 'Mentor-wise report' },
  { key: 'student', label: 'Student-wise report' },
  { key: 'weekly', label: 'Weekly report' },
  { key: 'monthly', label: 'Monthly report' },
  { key: 'event', label: 'Event-wise report' }
];

function baseReportRows(records: ParticipationRecord[]): Array<Record<string, unknown>> {
  return records.map((r) => ({
    Student: r.studentName,
    'Registration ID': r.registrationId,
    Batch: r.batch,
    Department: r.dept,
    Mentor: r.mentorName,
    Event: r.eventName,
    Category: r.eventCategory,
    'Event start': r.eventStartDate,
    'Event end': r.eventEndDate,
    Venue: r.venue,
    'Request status': r.status,
    'Participation': BUCKET_LABELS[r.bucket],
    'Submitted on': r.submittedAt ? String(r.submittedAt).slice(0, 10) : '',
    'Verified on': r.verifiedAt ? String(r.verifiedAt).slice(0, 10) : ''
  }));
}

/** Flat rows for the selected report kind. Empty rows return []. */
export function buildReportRows(records: ParticipationRecord[], kind: ReportKind): Array<Record<string, unknown>> {
  const analytics = buildParticipationAnalytics(records);
  switch (kind) {
    case 'batch':
      return analytics.byBatch.map((b) => ({
        Batch: b.batch,
        'Unique students': b.uniqueStudents,
        'Verified students': b.verifiedStudents,
        Participations: b.participations,
        Events: b.events,
        Pending: b.pending,
        Approved: b.approved,
        'Verified completed': b.verified,
        Rejected: b.rejected
      }));
    case 'mentor':
      return analytics.byMentor.map((m) => ({
        Mentor: m.mentorName,
        'Unique students': m.uniqueStudents,
        'Verified students': m.verifiedStudents,
        Participations: m.participations,
        Events: m.events,
        Y23: m.batches.Y23,
        Y24: m.batches.Y24,
        Y25: m.batches.Y25,
        Pending: m.pending,
        Approved: m.approved,
        'Verified completed': m.verified,
        Rejected: m.rejected
      }));
    case 'student': {
      const map = new Map<string, ParticipationRecord[]>();
      for (const r of records) {
        const list = map.get(r.studentId) || [];
        list.push(r);
        map.set(r.studentId, list);
      }
      return [...map.values()]
        .map((rows) => {
          const first = rows[0];
          const valid = rows.filter((r) => r.bucket !== 'rejected');
          return {
            Student: first.studentName,
            'Registration ID': first.registrationId,
            Batch: first.batch,
            Department: first.dept,
            Mentor: first.mentorName,
            Participations: valid.length,
            Events: new Set(valid.map((r) => r.eventKey)).size,
            Pending: rows.filter((r) => r.bucket === 'pending').length,
            Approved: rows.filter((r) => r.bucket === 'approved').length,
            'Verified completed': rows.filter((r) => r.bucket === 'verified').length,
            Rejected: rows.filter((r) => r.bucket === 'rejected').length
          };
        })
        .sort((a, b) => `${a.Student} ${a['Registration ID']}`.localeCompare(`${b.Student} ${b['Registration ID']}`));
    }
    case 'weekly':
      return analytics.weeklyTrend.map((p) => ({
        Week: p.label,
        'Week start (IST)': p.start,
        'Week end (IST)': p.end || '',
        Participations: p.participations,
        Pending: p.pending,
        Approved: p.approved,
        'Verified completed': p.verified,
        Rejected: p.rejected
      }));
    case 'monthly':
      return analytics.monthlyTrend.map((p) => ({
        Month: p.label,
        'Month key': p.key,
        Participations: p.participations,
        Pending: p.pending,
        Approved: p.approved,
        'Verified completed': p.verified,
        Rejected: p.rejected
      }));
    case 'event':
      return analytics.byEvent.map((e) => ({
        Event: e.eventName,
        Category: e.eventCategory,
        'Start date': e.eventStartDate,
        'End date': e.eventEndDate,
        Venue: e.venue,
        'Y23 students': e.batches.Y23.students,
        'Y24 students': e.batches.Y24.students,
        'Y25 students': e.batches.Y25.students,
        'Y23 verified': e.batches.Y23.verified,
        'Y24 verified': e.batches.Y24.verified,
        'Y25 verified': e.batches.Y25.verified,
        'Unique students': e.uniqueStudents,
        'Verified students': e.verifiedStudents,
        Participations: e.participations,
        Pending: e.pending,
        Approved: e.approved,
        'Verified completed': e.verified,
        Rejected: e.rejected
      }));
    case 'complete':
    default:
      return baseReportRows(records);
  }
}

/** Filter choices for the analytics UI, built from unfiltered records. */
export function buildAnalyticsOptions(records: ParticipationRecord[], mentors: Array<{ id: string; name: string }>) {
  const eventMap = new Map<string, { key: string; label: string; start: string }>();
  const categories = new Set<string>();
  for (const r of records) {
    if (!eventMap.has(r.eventKey)) {
      eventMap.set(r.eventKey, {
        key: r.eventKey,
        label: `${r.eventName} (${r.eventStartDate}${r.eventEndDate && r.eventEndDate !== r.eventStartDate ? ` – ${r.eventEndDate}` : ''})`,
        start: r.eventStartDate
      });
    }
    if (r.eventCategory) categories.add(r.eventCategory);
  }
  return {
    events: [...eventMap.values()].sort((a, b) => b.start.localeCompare(a.start) || a.label.localeCompare(b.label)),
    categories: [...categories].sort((a, b) => a.localeCompare(b)),
    mentors: [...mentors].sort((a, b) => a.name.localeCompare(b.name))
  };
}

export type { UserRole };

// ---------------------------------------------------------------------------
// Dashboard chart data (pure, so the Worker and tests share one rule set)
// ---------------------------------------------------------------------------

/** Maps granted analytics batch keys (analytics.batch.Y23 ...) to batches. Unknown keys are ignored. */
export function batchesFromPermissionKeys(keys: readonly string[]): EligibleBatch[] {
  return ELIGIBLE_BATCHES.filter((b) => keys.includes(`analytics.batch.${b}`));
}

/** Limit records to the batches a viewer may see. Empty allowance returns nothing. */
export function scopeRecordsToBatches(records: ParticipationRecord[], allowed: readonly EligibleBatch[]): ParticipationRecord[] {
  const set = new Set<string>(allowed);
  return records.filter((r) => set.has(r.batch));
}

export interface BatchTrendPoint {
  key: string;
  label: string;
  Y23: number;
  Y24: number;
  Y25: number;
}

/** Valid participations per batch per IST week or month (rejected requests are not counted). */
export function buildBatchTrend(records: ParticipationRecord[], granularity: 'week' | 'month'): BatchTrendPoint[] {
  const map = new Map<string, BatchTrendPoint>();
  for (const r of records) {
    if (r.bucket === 'rejected' || !r.eventStartDate) continue;
    const key = granularity === 'week' ? weekStart(r.eventStartDate) : monthKey(r.eventStartDate);
    let point = map.get(key);
    if (!point) {
      point = {
        key,
        label: granularity === 'week' ? weekLabel(key) : monthLabel(key),
        Y23: 0,
        Y24: 0,
        Y25: 0
      };
      map.set(key, point);
    }
    point[r.batch] += 1;
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** How often each student takes part: students grouped by distinct valid events attended. */
export function buildFrequency(records: ParticipationRecord[]): Array<{ label: string; students: number }> {
  const perStudent = new Map<string, Set<string>>();
  for (const r of records) {
    if (r.bucket === 'rejected') continue;
    const set = perStudent.get(r.studentId) || new Set<string>();
    set.add(r.eventKey);
    perStudent.set(r.studentId, set);
  }
  const buckets = [
    { label: '1 event', students: 0 },
    { label: '2 events', students: 0 },
    { label: '3 events', students: 0 },
    { label: '4+ events', students: 0 }
  ];
  for (const set of perStudent.values()) {
    const n = set.size;
    buckets[Math.min(n, 4) - 1].students += 1;
  }
  return buckets;
}

// ---------------------------------------------------------------------------
// Dashboard v2 builders. Inputs are already scoped and filtered by the Worker.
// ---------------------------------------------------------------------------

export interface BatchActivity {
  batch: EligibleBatch;
  /** Eligible students in the batch. Null when the population is unknown. */
  eligibleStudents: number | null;
  /** Unique students with at least one verified participation in the view. */
  participatingStudents: number;
  verifiedParticipations: number;
  /** Percent of eligible students who participated. Null when not computable. */
  participationRate: number | null;
}

export function buildBatchActivity(
  records: ParticipationRecord[],
  eligible: Record<EligibleBatch, number>
): BatchActivity[] {
  return ELIGIBLE_BATCHES.map((batch) => {
    const verified = records.filter((r) => r.batch === batch && r.bucket === 'verified');
    const participating = new Set(verified.map((r) => r.studentId)).size;
    const population = eligible[batch] > 0 ? eligible[batch] : null;
    return {
      batch,
      eligibleStudents: population,
      participatingStudents: participating,
      verifiedParticipations: verified.length,
      participationRate: population ? Math.round((participating / population) * 1000) / 10 : null
    };
  });
}

export interface RosterStudent {
  studentId: string;
  name: string;
  registrationId: string;
  mentorName: string;
  status: RequestStatus;
  bucket: ParticipationBucket;
}

export interface RosterTeam {
  team: string;
  mentors: string[];
  students: RosterStudent[];
}

export interface RosterBatch {
  batch: EligibleBatch;
  participating: number;
  teams: RosterTeam[];
}

/** Students of one event grouped by batch, then team. Missing teams go to "Unassigned". */
export function buildEventRoster(records: ParticipationRecord[]): RosterBatch[] {
  return ELIGIBLE_BATCHES.map((batch) => {
    const rows = records.filter((r) => r.batch === batch);
    const teams = new Map<string, RosterTeam>();
    for (const r of rows) {
      const team = r.teamName?.trim() || 'Unassigned';
      let entry = teams.get(team);
      if (!entry) {
        entry = { team, mentors: [], students: [] };
        teams.set(team, entry);
      }
      if (r.mentorId && !entry.mentors.includes(r.mentorName)) entry.mentors.push(r.mentorName);
      entry.students.push({
        studentId: r.studentId,
        name: r.studentName,
        registrationId: r.registrationId,
        mentorName: r.mentorName,
        status: r.status,
        bucket: r.bucket
      });
    }
    const ordered = [...teams.values()]
      .map((t) => ({ ...t, students: t.students.sort((a, b) => a.name.localeCompare(b.name)) }))
      .sort((a, b) => (a.team === 'Unassigned' ? 1 : b.team === 'Unassigned' ? -1 : a.team.localeCompare(b.team)));
    return {
      batch,
      participating: new Set(rows.filter((r) => r.bucket === 'verified').map((r) => r.studentId)).size,
      teams: ordered
    };
  });
}
