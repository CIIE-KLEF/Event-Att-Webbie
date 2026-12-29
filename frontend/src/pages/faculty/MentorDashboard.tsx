import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { request, ApiRequestError, downloadDocument } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { cn } from '../../lib/utils';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { SkeletonList } from '../../components/common/Skeleton';
import {
  BucketBadge,
  ExportControls,
  Overlay,
  RecordTable,
  StatCard,
  TrendBars
} from '../../components/mentor/MentorBits';
import {
  ELIGIBLE_BATCHES,
  thisWeekRange,
  thisMonthRange,
  type AnalyticsSummary,
  type BatchStat,
  type EventStat,
  type ParticipationRecord,
  type TrendPoint
} from '@shared/mentor';

interface MenteeRow {
  id: string;
  name: string;
  registrationId: string;
  batch: string;
  dept: string;
  teamName: string;
  email: string;
  status: string;
  participations: number;
  events: number;
  pending: number;
  approved: number;
  verified: number;
  rejected: number;
  lastParticipation: string | null;
}

interface MentorDashboardResponse {
  mentor: { id: string; name: string };
  summary: AnalyticsSummary & {
    totalMentees: number;
    batchCounts: Record<string, number>;
    participatingMentees: number;
    verifiedMentees: number;
    thisWeek: number;
    thisMonth: number;
  };
  mentees: MenteeRow[];
  analytics: {
    byBatch: BatchStat[];
    byEvent: EventStat[];
    weeklyTrend: TrendPoint[];
    monthlyTrend: TrendPoint[];
  };
  records: ParticipationRecord[];
  options: {
    events: Array<{ key: string; label: string; start: string }>;
    categories: string[];
  };
  roster: Array<{ id: string; name: string; registrationId: string; batch: string; dept: string; teamName: string }>;
}

interface EventDetailResponse {
  event: {
    eventKey: string;
    eventName: string;
    eventCategory: string;
    startDate: string;
    endDate: string;
    venue: string;
  };
  participants: Array<{
    requestId: string;
    studentId: string;
    studentName: string;
    registrationId: string;
    batch: string;
    section: string;
    department: string;
    teamName: string;
    eventName: string;
    eventCategory: string;
    startDate: string;
    endDate: string;
    venue: string;
    purpose: string;
    details: string;
    status: string;
    bucket: 'pending' | 'approved' | 'verified' | 'rejected';
    submittedAt: string;
    verifiedAt: string | null;
    approvals: Array<{
      approverName: string;
      approverKey: string | null;
      decision: string;
      publicResponse: string | null;
      decidedAt: string;
    }>;
    documents: Array<{
      id: string;
      fileName: string;
      mime: string;
      sizeBytes: number;
      uploadedAt: string;
      category: string;
    }>;
  }>;
}

interface StudentDetailResponse {
  student: {
    id: string;
    name: string;
    registrationId: string;
    batch: string;
    section: string;
    department: string;
    teamName: string;
    email: string;
    status: string;
  };
  summary: AnalyticsSummary;
  records: ParticipationRecord[];
  requests: Array<{
    id: string;
    event_name: string;
    event_category: string | null;
    start_date: string;
    end_date: string;
    venue: string | null;
    purpose: string | null;
    details: string | null;
    status: string;
    created_at: string;
    completed_at: string | null;
    updated_at: string | null;
    proof_count: number;
  }>;
}

type OverlayState =
  | { type: 'records'; title: string; subtitle?: string; records: ParticipationRecord[] }
  | { type: 'event'; title: string; eventKey: string }
  | { type: 'student'; title: string; studentId: string }
  | null;

function durationDays(start: string, end: string): number {
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 1;
  return Math.round((b - a) / 86400000) + 1;
}

export function MentorDashboard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const focusId = searchParams.get('focus');
  const handledFocus = useRef<string | null>(null);
  const [period, setPeriod] = useState<'all' | 'week' | 'month'>('all');
  const [batch, setBatch] = useState('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [overlay, setOverlay] = useState<OverlayState>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const params: Record<string, string> = {};
  if (period === 'week') {
    const r = thisWeekRange();
    params.from = r.from;
    params.to = r.to;
  } else if (period === 'month') {
    const r = thisMonthRange();
    params.from = r.from;
    params.to = r.to;
  }
  if (batch !== 'all') params.batch = batch;
  if (debouncedSearch) params.search = debouncedSearch;

  const query = useQuery({
    queryKey: ['mentor-dashboard', params],
    queryFn: () => request<MentorDashboardResponse>(`/api/mentor/dashboard?${new URLSearchParams(params).toString()}`)
  });

  const data = query.data;
  const records = data?.records || [];

  const eventQuery = useQuery({
    queryKey: ['mentor-event', overlay?.type === 'event' ? overlay.eventKey : null],
    queryFn: () => request<EventDetailResponse>(`/api/mentor/events/${encodeURIComponent((overlay as { eventKey: string }).eventKey)}`),
    enabled: overlay?.type === 'event'
  });

  const studentQuery = useQuery({
    queryKey: ['mentor-student', overlay?.type === 'student' ? overlay.studentId : null],
    queryFn: () => request<StudentDetailResponse>(`/api/mentor/students/${(overlay as { studentId: string }).studentId}`),
    enabled: overlay?.type === 'student'
  });

  // Notification link support: ?focus=<requestId> opens that event for the mentor.
  useEffect(() => {
    if (!focusId || !data || handledFocus.current === focusId) return;
    const match = data.records.find((r) => r.requestIds.includes(focusId));
    handledFocus.current = focusId;
    if (match) {
      setOverlay({ type: 'event', title: match.eventName, eventKey: match.eventKey });
    }
    // Remove the query param after use so refresh does not reopen it.
    const next = new URLSearchParams(searchParams);
    next.delete('focus');
    setSearchParams(next, { replace: true });
  }, [focusId, data, searchParams, setSearchParams]);

  const openRecords = (title: string, subtitle: string, rows: ParticipationRecord[]) => {
    setOverlay({ type: 'records', title, subtitle, records: rows });
  };

  async function handleDownload(docId: string) {
    setDownloading(docId);
    try {
      await downloadDocument(docId);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not download the document.');
    } finally {
      setDownloading(null);
    }
  }

  const summary = data?.summary;
  const byEvent = data?.analytics.byEvent || [];

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <p className="text-[12px] font-semibold text-accent-600">Mentor</p>
        <h1 className="mt-2 page-title">Dashboard</h1>
        <p className="page-sub">
          Read-only participation view for the students currently mapped to you. You can see only your own mentees and
          their event data. Approved requests are shown separately from verified completed participation.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <ExportControls endpoint="/api/mentor/report" params={params} filenamePrefix="my_mentees_participation" />
          <Button variant="outline" size="sm" onClick={() => query.refetch()} disabled={query.isFetching}>
            {query.isFetching ? 'Refreshing…' : 'Refresh'}
          </Button>
        </div>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Filters</CardTitle>
          <CardDescription>Period and batch apply to the whole view. Search filters mentees and participation records.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {(['all', 'week', 'month'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={cn('border px-3 py-1.5 text-[12.5px] font-medium', period === p ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-line text-muted-foreground hover:text-foreground')}
              >
                {p === 'all' ? 'All time' : p === 'week' ? 'This week' : 'This month'}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setBatch('all')}
              className={cn('border px-3 py-1.5 text-[12.5px] font-medium', batch === 'all' ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-line text-muted-foreground hover:text-foreground')}
            >
              All batches
            </button>
            {ELIGIBLE_BATCHES.map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBatch(b)}
                className={cn('border px-3 py-1.5 text-[12.5px] font-medium', batch === b ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-line text-muted-foreground hover:text-foreground')}
              >
                {b}
              </button>
            ))}
          </div>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search mentees, events, registration ID…"
            className="w-full border border-line bg-card px-3 py-2 text-[13px]"
          />
        </CardContent>
      </Card>

      {query.isError ? (
        <Card>
          <CardContent className="py-10 text-center">
            <p className="font-display text-lg">Could not load your mentees</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {query.error instanceof ApiRequestError ? query.error.message : 'Try again in a moment.'}
            </p>
            <Button size="sm" variant="outline" className="mt-4" onClick={() => query.refetch()}>Try again</Button>
          </CardContent>
        </Card>
      ) : query.isLoading || !data || !summary ? (
        <SkeletonList count={6} />
      ) : (
        <>
          <section aria-label="Mentee summary" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <StatCard label="Total assigned mentees" value={summary.totalMentees} hint="Currently mapped to you" />
            <StatCard label="Y23" value={summary.batchCounts.Y23 || 0} />
            <StatCard label="Y24" value={summary.batchCounts.Y24 || 0} />
            <StatCard label="Y25" value={summary.batchCounts.Y25 || 0} />
            <StatCard
              label="Mentees participating in events"
              value={summary.participatingMentees}
              hint={`${summary.verifiedMentees} with verified attendance`}
              onClick={() =>
                openRecords('Mentees with participation', 'All non-rejected participation of your mentees', records.filter((r) => r.bucket !== 'rejected'))
              }
            />
            <StatCard
              label="Participations this week (IST)"
              value={summary.thisWeek}
              hint="Actual event dates in this week"
            />
            <StatCard
              label="Participations this month (IST)"
              value={summary.thisMonth}
              hint="Actual event dates in this month"
            />
            <StatCard
              label="Verified completed events"
              value={summary.eventsAttended}
              hint="Events with verified attendance"
              tone="success"
              onClick={() => openRecords('Verified completed participation', 'Proof uploaded and verified', records.filter((r) => r.bucket === 'verified'))}
            />
            <StatCard
              label="Verified completed participations"
              value={summary.verified}
              tone="success"
              onClick={() => openRecords('Verified completed participation', 'Proof uploaded and verified', records.filter((r) => r.bucket === 'verified'))}
            />
            <StatCard
              label="Pending requests"
              value={summary.pending}
              hint="Pending or partially approved"
              onClick={() => openRecords('Pending requests', 'Requests still in approval', records.filter((r) => r.bucket === 'pending'))}
            />
            <StatCard
              label="Approved requests"
              value={summary.approved}
              hint="Approved or proof pending; not yet verified"
              tone="warning"
              onClick={() => openRecords('Approved requests', 'Approved, not yet verified as attended', records.filter((r) => r.bucket === 'approved'))}
            />
            <StatCard
              label="Total participations in filter"
              value={summary.totalParticipations}
              hint={`${summary.totalRecords} records · ${summary.rejected} rejected`}
              onClick={() => openRecords('All filtered participation records', 'All unique student-event records in this view', records)}
            />
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <TrendBars
              title="Weekly participation summary (IST weeks)"
              points={data.analytics.weeklyTrend}
              onPick={(p) =>
                openRecords(`Week ${p.label}`, p.start, records.filter((r) => r.eventStartDate >= p.start && r.eventStartDate <= (p.end || p.start)))
              }
            />
            <TrendBars
              title="Monthly participation summary (IST months)"
              points={data.analytics.monthlyTrend}
              onPick={(p) =>
                openRecords(`Month ${p.label}`, p.key, records.filter((r) => r.eventStartDate.startsWith(p.key)))
              }
            />
          </section>

          <Card>
            <CardHeader>
              <CardTitle>Batch-wise distribution</CardTitle>
              <CardDescription>Participation of your mentees in each eligible batch.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto border border-line">
                <table className="w-full min-w-[620px] text-left text-[12.5px]">
                  <thead className="bg-muted/50 text-[11.5px] text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Batch</th>
                      <th className="px-3 py-2">Assigned mentees</th>
                      <th className="px-3 py-2">Unique students</th>
                      <th className="px-3 py-2">Participations</th>
                      <th className="px-3 py-2">Pending</th>
                      <th className="px-3 py-2">Approved</th>
                      <th className="px-3 py-2">Verified</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.analytics.byBatch.map((b) => (
                      <tr
                        key={b.batch}
                        className="cursor-pointer hover:bg-muted/30"
                        onClick={() => openRecords(`${b.batch} participation`, `${b.uniqueStudents} students in this view`, records.filter((r) => r.batch === b.batch))}
                      >
                        <td className="px-3 py-2 font-semibold">{b.batch}</td>
                        <td className="px-3 py-2">{summary.batchCounts[b.batch] || 0}</td>
                        <td className="px-3 py-2">{b.uniqueStudents}</td>
                        <td className="px-3 py-2">{b.participations}</td>
                        <td className="px-3 py-2">{b.pending}</td>
                        <td className="px-3 py-2">{b.approved}</td>
                        <td className="px-3 py-2 font-medium text-success">{b.verified}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Event-wise participation breakdown</CardTitle>
              <CardDescription>Click an event to view complete details of the mentees who attended it.</CardDescription>
            </CardHeader>
            <CardContent>
              {byEvent.length === 0 ? (
                <p className="py-6 text-center text-[13px] text-muted-foreground">No event participation records in this view.</p>
              ) : (
                <div className="overflow-x-auto border border-line">
                  <table className="w-full min-w-[860px] text-left text-[12.5px]">
                    <thead className="bg-muted/50 text-[11.5px] text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Event</th>
                        <th className="px-3 py-2">Dates</th>
                        <th className="px-3 py-2">Category</th>
                        <th className="px-3 py-2">Y23</th>
                        <th className="px-3 py-2">Y24</th>
                        <th className="px-3 py-2">Y25</th>
                        <th className="px-3 py-2">Mentees</th>
                        <th className="px-3 py-2">Pending</th>
                        <th className="px-3 py-2">Approved</th>
                        <th className="px-3 py-2">Verified</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {byEvent.map((e) => (
                        <tr
                          key={e.eventKey}
                          className="cursor-pointer hover:bg-muted/30"
                          onClick={() => setOverlay({ type: 'event', title: e.eventName, eventKey: e.eventKey })}
                        >
                          <td className="px-3 py-2 font-medium">{e.eventName}</td>
                          <td className="whitespace-nowrap px-3 py-2">
                            {e.eventStartDate}{e.eventEndDate !== e.eventStartDate ? ` – ${e.eventEndDate}` : ''}
                          </td>
                          <td className="px-3 py-2">{e.eventCategory}</td>
                          <td className="px-3 py-2">{e.batches.Y23.students}</td>
                          <td className="px-3 py-2">{e.batches.Y24.students}</td>
                          <td className="px-3 py-2">{e.batches.Y25.students}</td>
                          <td className="px-3 py-2">{e.uniqueStudents}</td>
                          <td className="px-3 py-2">{e.pending}</td>
                          <td className="px-3 py-2">{e.approved}</td>
                          <td className="px-3 py-2 font-medium text-success">{e.verified}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Dashboard</CardTitle>
              <CardDescription>Click a student to view their participation history and event details.</CardDescription>
            </CardHeader>
            <CardContent>
              {data.mentees.length === 0 ? (
                <p className="py-6 text-center text-[13px] text-muted-foreground">
                  {data.roster.length === 0
                    ? 'No students are mapped to you yet. An administrator assigns mentors.'
                    : 'No mentee matches these filters.'}
                </p>
              ) : (
                <div className="overflow-x-auto border border-line">
                  <table className="w-full min-w-[820px] text-left text-[12.5px]">
                    <thead className="bg-muted/50 text-[11.5px] text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Student</th>
                        <th className="px-3 py-2">Registration ID</th>
                        <th className="px-3 py-2">Batch</th>
                        <th className="px-3 py-2">Department</th>
                        <th className="px-3 py-2">Participations</th>
                        <th className="px-3 py-2">Pending</th>
                        <th className="px-3 py-2">Approved</th>
                        <th className="px-3 py-2">Verified</th>
                        <th className="px-3 py-2">Last event</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {data.mentees.map((s) => (
                        <tr
                          key={s.id}
                          className="cursor-pointer hover:bg-muted/30"
                          onClick={() => setOverlay({ type: 'student', title: s.name, studentId: s.id })}
                        >
                          <td className="px-3 py-2 font-medium">{s.name}</td>
                          <td className="px-3 py-2">{s.registrationId || '—'}</td>
                          <td className="px-3 py-2">{s.batch}</td>
                          <td className="px-3 py-2">{s.dept || '—'}</td>
                          <td className="px-3 py-2">{s.participations}</td>
                          <td className="px-3 py-2">{s.pending}</td>
                          <td className="px-3 py-2">{s.approved}</td>
                          <td className="px-3 py-2 font-medium text-success">{s.verified}</td>
                          <td className="px-3 py-2">{s.lastParticipation || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {overlay?.type === 'records' && (
        <Overlay title={overlay.title} subtitle={overlay.subtitle} onClose={() => setOverlay(null)}>
          <RecordTable records={overlay.records} />
        </Overlay>
      )}

      {overlay?.type === 'event' && (
        <Overlay title={overlay.title} subtitle="Dashboard at this event" onClose={() => setOverlay(null)}>
          {eventQuery.isLoading ? (
            <SkeletonList count={3} />
          ) : eventQuery.isError ? (
            <p className="text-[13px] text-danger">
              {eventQuery.error instanceof ApiRequestError ? eventQuery.error.message : 'Could not load the event details.'}
            </p>
          ) : eventQuery.data ? (
            <div className="space-y-4">
              <div className="border border-line bg-card px-3 py-2 text-[12.5px]">
                <p className="font-semibold">{eventQuery.data.event.eventName}</p>
                <p className="text-muted-foreground">
                  {eventQuery.data.event.eventCategory} · {eventQuery.data.event.startDate}
                  {eventQuery.data.event.endDate !== eventQuery.data.event.startDate ? ` – ${eventQuery.data.event.endDate}` : ''} ·{' '}
                  {durationDays(eventQuery.data.event.startDate, eventQuery.data.event.endDate)}{' '}
                  {durationDays(eventQuery.data.event.startDate, eventQuery.data.event.endDate) === 1 ? 'day' : 'days'} ·{' '}
                  {eventQuery.data.event.venue || 'Venue not recorded'}
                </p>
              </div>
              {eventQuery.data.participants.map((p) => (
                <div key={p.requestId} className="space-y-3 border border-line bg-card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-[14px] font-semibold">{p.studentName}</p>
                      <p className="text-[12px] text-muted-foreground">
                        Reg ID {p.registrationId || '—'} · Batch {p.batch} · Section {p.section || '—'} · {p.department || 'Department not set'}
                        {p.teamName ? ` · Team ${p.teamName}` : ''}
                      </p>
                    </div>
                    <BucketBadge bucket={p.bucket} />
                  </div>

                  <dl className="grid gap-x-4 gap-y-1.5 text-[12.5px] sm:grid-cols-2">
                    <Row label="Event" value={p.eventName} />
                    <Row label="Category" value={p.eventCategory} />
                    <Row label="Dates" value={`${p.startDate}${p.endDate !== p.startDate ? ` – ${p.endDate}` : ''}`} />
                    <Row label="Duration" value={`${durationDays(p.startDate, p.endDate)} ${durationDays(p.startDate, p.endDate) === 1 ? 'day' : 'days'}`} />
                    <Row label="Venue / organising institution" value={p.venue || '—'} />
                    <Row label="Internal or external" value="Not recorded" />
                    <Row label="Purpose" value={p.purpose || '—'} />
                    <Row label="Submitted on" value={new Date(p.submittedAt).toLocaleString('en-IN')} />
                    <Row label="Verification status" value={p.bucket === 'verified' ? `Verified${p.verifiedAt ? ` on ${String(p.verifiedAt).slice(0, 10)}` : ''}` : 'Not verified as attended'} />
                  </dl>
                  {p.details && (
                    <div className="text-[12.5px]">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Event details</p>
                      <p className="mt-0.5 whitespace-pre-wrap">{p.details}</p>
                    </div>
                  )}

                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Approval timeline</p>
                    {p.approvals.length === 0 ? (
                      <p className="mt-1 text-[12px] text-muted-foreground">No approvals recorded yet.</p>
                    ) : (
                      <ul className="mt-1 space-y-1 text-[12.5px]">
                        {p.approvals.map((a, idx) => (
                          <li key={`${p.requestId}-${idx}`} className="flex flex-wrap items-center gap-2">
                            <Badge variant={a.decision === 'approved' ? 'success' : 'destructive'}>{a.decision}</Badge>
                            <span className="font-medium">{a.approverName}</span>
                            <span className="text-muted-foreground">{new Date(a.decidedAt).toLocaleString('en-IN')}</span>
                            {a.publicResponse && <span className="w-full text-[12px] text-muted-foreground">Note: {a.publicResponse}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Participation proof and certificates</p>
                    {p.documents.length === 0 ? (
                      <p className="mt-1 text-[12px] text-muted-foreground">No proof uploaded yet.</p>
                    ) : (
                      <ul className="mt-1 space-y-1 text-[12.5px]">
                        {p.documents.map((doc) => (
                          <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 border border-line px-2 py-1.5">
                            <span>
                              {doc.fileName}
                              <span className="ml-2 text-[11px] text-muted-foreground">
                                {String(doc.uploadedAt).slice(0, 10)} · {(doc.sizeBytes / 1024).toFixed(0)} KB
                              </span>
                            </span>
                            <Button size="sm" variant="outline" disabled={downloading === doc.id} onClick={() => handleDownload(doc.id)}>
                              {downloading === doc.id ? 'Downloading…' : 'Download'}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </Overlay>
      )}

      {overlay?.type === 'student' && (
        <Overlay title={overlay.title} subtitle="Mentee participation history" onClose={() => setOverlay(null)}>
          {studentQuery.isLoading ? (
            <SkeletonList count={3} />
          ) : studentQuery.isError ? (
            <p className="text-[13px] text-danger">
              {studentQuery.error instanceof ApiRequestError ? studentQuery.error.message : 'Could not load this student.'}
            </p>
          ) : studentQuery.data ? (
            <div className="space-y-4">
              <dl className="grid gap-x-4 gap-y-1.5 text-[12.5px] border border-line bg-card p-3 sm:grid-cols-2">
                <Row label="Name" value={studentQuery.data.student.name} />
                <Row label="Registration ID" value={studentQuery.data.student.registrationId || '—'} />
                <Row label="Batch" value={studentQuery.data.student.batch} />
                <Row label="Section" value={studentQuery.data.student.section || '—'} />
                <Row label="Department" value={studentQuery.data.student.department || '—'} />
                <Row label="Team" value={studentQuery.data.student.teamName || '—'} />
                <Row label="Email" value={studentQuery.data.student.email || '—'} />
                <Row label="Status" value={studentQuery.data.student.status || '—'} />
              </dl>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <StatCard label="Participations" value={studentQuery.data.summary.totalParticipations} />
                <StatCard label="Pending" value={studentQuery.data.summary.pending} />
                <StatCard label="Approved" value={studentQuery.data.summary.approved} tone="warning" />
                <StatCard label="Verified completed" value={studentQuery.data.summary.verified} tone="success" />
              </div>
              <div>
                <p className="mb-2 text-[12.5px] font-semibold">Participation history</p>
                <RecordTable records={studentQuery.data.records} pageSize={10} />
              </div>
              <div>
                <p className="mb-2 text-[12.5px] font-semibold">Requests and proof</p>
                {studentQuery.data.requests.length === 0 ? (
                  <p className="text-[12.5px] text-muted-foreground">No requests yet.</p>
                ) : (
                  <ul className="divide-y divide-line border border-line text-[12.5px]">
                    {studentQuery.data.requests.map((r) => (
                      <li key={r.id} className="px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">{r.event_name}</span>
                          <span className="text-muted-foreground">{r.status}</span>
                        </div>
                        <p className="text-[11.5px] text-muted-foreground">
                          {r.start_date}{r.end_date !== r.start_date ? ` – ${r.end_date}` : ''} · {r.event_category || 'Uncategorized'} ·{' '}
                          {r.proof_count} proof {r.proof_count === 1 ? 'file' : 'files'} · submitted {String(r.created_at).slice(0, 10)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : null}
        </Overlay>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[150px_1fr] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}
