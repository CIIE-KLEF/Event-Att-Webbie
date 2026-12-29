import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { request, ApiRequestError } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { SkeletonList } from '../../components/common/Skeleton';
import {
  ExportControls,
  Overlay,
  PeriodFilter,
  RecordTable,
  Select,
  StatCard,
  TrendBars
} from '../../components/mentor/MentorBits';
import {
  ELIGIBLE_BATCHES,
  type ParticipationAnalytics,
  type ParticipationRecord
} from '@shared/mentor';

interface AnalyticsResponse {
  analytics: ParticipationAnalytics;
  records: ParticipationRecord[];
  options: {
    events: Array<{ key: string; label: string; start: string }>;
    categories: string[];
    mentors: Array<{ id: string; name: string }>;
  };
  scope: { eligibleStudents: number; batches: string[] };
  generatedAt: string;
}

interface DetailState {
  title: string;
  subtitle?: string;
  records: ParticipationRecord[];
}

export function AdminAnalytics() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [batch, setBatch] = useState('all');
  const [mentorId, setMentorId] = useState('');
  const [eventKey, setEventKey] = useState('');
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<DetailState | null>(null);

  const params: Record<string, string> = {};
  if (from) params.from = from;
  if (to) params.to = to;
  if (batch !== 'all') params.batch = batch;
  if (mentorId) params.mentorId = mentorId;
  if (eventKey) params.eventKey = eventKey;
  if (category) params.category = category;
  if (search.trim()) params.search = search.trim();

  const query = useQuery({
    queryKey: ['mentor-analytics', params],
    queryFn: () => request<AnalyticsResponse>(`/api/admin/mentor/analytics?${new URLSearchParams(params).toString()}`)
  });

  const data = query.data;
  const analytics = data?.analytics;
  const records = data?.records || [];

  const openRecords = (title: string, subtitle: string, rows: ParticipationRecord[]) => {
    setDetail({ title, subtitle, records: rows });
  };

  const eventSubtitle = useMemo(() => {
    if (!eventKey || !data) return '';
    const ev = data.analytics.byEvent.find((e) => e.eventKey === eventKey);
    return ev ? `${ev.eventName} · ${ev.eventStartDate}${ev.eventEndDate !== ev.eventStartDate ? ` – ${ev.eventEndDate}` : ''}` : '';
  }, [eventKey, data]);

  if (query.isError) {
    const forbidden = query.error instanceof ApiRequestError && query.error.status === 403;
    return (
      <Card>
        <CardContent className="py-10 text-center">
          <p className="font-display text-lg">{forbidden ? 'You do not have access' : 'Could not load analytics'}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {forbidden
              ? 'Participation analytics is available only to the primary administrator.'
              : query.error instanceof ApiRequestError
                ? query.error.message
                : 'Try again in a moment.'}
          </p>
          {!forbidden && <Button size="sm" variant="outline" className="mt-4" onClick={() => query.refetch()}>Try again</Button>}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <p className="text-[12px] font-semibold text-accent-600">Administration</p>
        <h1 className="mt-2 page-title">Event participation analytics</h1>
        <p className="page-sub">
          Batch-wise participation for Y23, Y24 and Y25 students. Approved requests are shown separately from verified
          completed participation. Weekly and monthly views use the actual event dates in India time (IST).
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <ExportControls endpoint="/api/admin/mentor/analytics/report" params={params} filenamePrefix="participation_analytics" />
          <Button variant="outline" size="sm" onClick={() => query.refetch()} disabled={query.isFetching}>
            {query.isFetching ? 'Refreshing…' : 'Refresh'}
          </Button>
        </div>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Filters</CardTitle>
          <CardDescription>All filters apply to the cards, tables, charts and exports.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <PeriodFilter from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Select label="Batch" id="analytics-batch" value={batch} onChange={setBatch}>
              <option value="all">All three batches (Y23, Y24, Y25)</option>
              {ELIGIBLE_BATCHES.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </Select>
            <Select label="Mentor" id="analytics-mentor" value={mentorId} onChange={setMentorId}>
              <option value="">All mentors</option>
              <option value="unassigned">Unassigned</option>
              {(data?.options.mentors || []).map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </Select>
            <Select label="Event" id="analytics-event" value={eventKey} onChange={setEventKey}>
              <option value="">All events</option>
              {(data?.options.events || []).map((e) => (
                <option key={e.key} value={e.key}>{e.label}</option>
              ))}
            </Select>
            <Select label="Event category" id="analytics-category" value={category} onChange={setCategory}>
              <option value="">All categories</option>
              {(data?.options.categories || []).map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
            <div>
              <label htmlFor="analytics-search" className="label">Search student or event</label>
              <Input
                id="analytics-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, registration ID, event"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setFrom('');
                setTo('');
                setBatch('all');
                setMentorId('');
                setEventKey('');
                setCategory('');
                setSearch('');
              }}
            >
              Clear filters
            </Button>
            {data && (
              <span className="text-[12px] text-muted-foreground">
                Eligible students in scope: {data.scope.eligibleStudents} · batches: {ELIGIBLE_BATCHES.join(', ')}
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {query.isLoading || !analytics ? (
        <SkeletonList count={6} />
      ) : (
        <>
          <section aria-label="Participation summary" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <StatCard
              label="Unique students who attended (verified)"
              value={analytics.summary.verifiedUniqueStudents}
              hint={`${analytics.summary.uniqueStudents} with any request`}
              tone="success"
              onClick={() =>
                openRecords('Verified participating students', 'Students with at least one verified completed participation', records.filter((r) => r.bucket === 'verified'))
              }
            />
            <StatCard
              label="Total student participations"
              value={analytics.summary.totalParticipations}
              hint="Approved, pending and verified (not rejected)"
              onClick={() => openRecords('All student participations', 'Every non-rejected participation in this view', records.filter((r) => r.bucket !== 'rejected'))}
            />
            <StatCard
              label="Total events attended (verified)"
              value={analytics.summary.eventsAttended}
              hint={`${analytics.summary.eventsRequested} events requested`}
              tone="success"
              onClick={() =>
                openRecords('Verified events', 'Events with at least one verified completed participation', records.filter((r) => r.bucket === 'verified'))
              }
            />
            <StatCard
              label="Verified completed participations"
              value={analytics.summary.verified}
              hint="Proof uploaded and verified"
              tone="success"
              onClick={() => openRecords('Verified completed participation', 'Completed requests with verified participation', records.filter((r) => r.bucket === 'verified'))}
            />
            <StatCard
              label="Approved (not yet verified)"
              value={analytics.summary.approved}
              hint="Approved or proof pending; attendance not verified"
              tone="warning"
              onClick={() => openRecords('Approved (not yet verified)', 'Approved requests without verified completion. This is not proof of attendance.', records.filter((r) => r.bucket === 'approved'))}
            />
            <StatCard
              label="Pending participation"
              value={analytics.summary.pending}
              hint="Pending or partially approved"
              onClick={() => openRecords('Pending participation requests', 'Requests still in approval', records.filter((r) => r.bucket === 'pending'))}
            />
            <StatCard
              label="Rejected requests"
              value={analytics.summary.rejected}
              hint="Not counted as participation"
              tone="danger"
              onClick={() => openRecords('Rejected requests', 'Rejected event requests', records.filter((r) => r.bucket === 'rejected'))}
            />
            <StatCard
              label="All filtered records"
              value={analytics.summary.totalRecords}
              hint={`${records.length} unique student-event records`}
              onClick={() => openRecords('All participation records', 'All unique student-event records in this view', records)}
            />
          </section>

          <Card>
            <CardHeader>
              <CardTitle>Batch-wise participation statistics</CardTitle>
              <CardDescription>Unique students per batch. Click a row to see the records.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto border border-line">
                <table className="w-full min-w-[720px] text-left text-[12.5px]">
                  <thead className="bg-muted/50 text-[11.5px] text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Batch</th>
                      <th className="px-3 py-2">Unique students</th>
                      <th className="px-3 py-2">Verified students</th>
                      <th className="px-3 py-2">Participations</th>
                      <th className="px-3 py-2">Events</th>
                      <th className="px-3 py-2">Pending</th>
                      <th className="px-3 py-2">Approved</th>
                      <th className="px-3 py-2">Verified</th>
                      <th className="px-3 py-2">Rejected</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {analytics.byBatch.map((b) => (
                      <tr
                        key={b.batch}
                        className="cursor-pointer hover:bg-muted/30"
                        onClick={() => openRecords(`${b.batch} participation`, `${b.uniqueStudents} students in this view`, records.filter((r) => r.batch === b.batch))}
                      >
                        <td className="px-3 py-2 font-semibold">{b.batch}</td>
                        <td className="px-3 py-2">{b.uniqueStudents}</td>
                        <td className="px-3 py-2">{b.verifiedStudents}</td>
                        <td className="px-3 py-2">{b.participations}</td>
                        <td className="px-3 py-2">{b.events}</td>
                        <td className="px-3 py-2">{b.pending}</td>
                        <td className="px-3 py-2">{b.approved}</td>
                        <td className="px-3 py-2 font-medium text-success">{b.verified}</td>
                        <td className="px-3 py-2">{b.rejected}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <section className="grid gap-4 lg:grid-cols-2">
            <TrendBars
              title="Weekly participation trend (IST weeks)"
              points={analytics.weeklyTrend}
              onPick={(p) =>
                openRecords(`Week ${p.label}`, p.start, records.filter((r) => r.eventStartDate >= p.start && r.eventStartDate <= (p.end || p.start)))
              }
            />
            <TrendBars
              title="Monthly participation trend (IST months)"
              points={analytics.monthlyTrend}
              onPick={(p) =>
                openRecords(`Month ${p.label}`, p.key, records.filter((r) => r.eventStartDate.startsWith(p.key)))
              }
            />
          </section>

          <Card>
            <CardHeader>
              <CardTitle>Event-wise participation statistics</CardTitle>
              <CardDescription>
                Y23, Y24 and Y25 show unique students in that batch (and how many are verified). Click an event to open the
                detailed viewer.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {analytics.byEvent.length === 0 ? (
                <p className="py-6 text-center text-[13px] text-muted-foreground">No event participation records in this view.</p>
              ) : (
                <div className="overflow-x-auto border border-line">
                  <table className="w-full min-w-[900px] text-left text-[12.5px]">
                    <thead className="bg-muted/50 text-[11.5px] text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Event</th>
                        <th className="px-3 py-2">Dates</th>
                        <th className="px-3 py-2">Category</th>
                        <th className="px-3 py-2">Y23</th>
                        <th className="px-3 py-2">Y24</th>
                        <th className="px-3 py-2">Y25</th>
                        <th className="px-3 py-2">Unique</th>
                        <th className="px-3 py-2">Pending</th>
                        <th className="px-3 py-2">Approved</th>
                        <th className="px-3 py-2">Verified</th>
                        <th className="px-3 py-2">Rejected</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {analytics.byEvent.map((e) => (
                        <tr
                          key={e.eventKey}
                          className="cursor-pointer hover:bg-muted/30"
                          onClick={() =>
                            openRecords(e.eventName, `${e.eventStartDate}${e.eventEndDate !== e.eventStartDate ? ` – ${e.eventEndDate}` : ''} · ${e.venue || 'Venue not set'}`, records.filter((r) => r.eventKey === e.eventKey))
                          }
                        >
                          <td className="px-3 py-2 font-medium">{e.eventName}</td>
                          <td className="whitespace-nowrap px-3 py-2">
                            {e.eventStartDate}
                            {e.eventEndDate !== e.eventStartDate ? ` – ${e.eventEndDate}` : ''}
                          </td>
                          <td className="px-3 py-2">{e.eventCategory}</td>
                          {ELIGIBLE_BATCHES.map((b) => (
                            <td key={b} className="px-3 py-2">
                              <span className="font-medium">{e.batches[b].students}</span>
                              <span className="block text-[10.5px] text-muted-foreground">{e.batches[b].verified} verified</span>
                            </td>
                          ))}
                          <td className="px-3 py-2">{e.uniqueStudents}</td>
                          <td className="px-3 py-2">{e.pending}</td>
                          <td className="px-3 py-2">{e.approved}</td>
                          <td className="px-3 py-2 font-medium text-success">{e.verified}</td>
                          <td className="px-3 py-2">{e.rejected}</td>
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
              <CardTitle>Mentor-wise participation statistics</CardTitle>
              <CardDescription>Current active mentor of each student. Click a row to see the records.</CardDescription>
            </CardHeader>
            <CardContent>
              {analytics.byMentor.length === 0 ? (
                <p className="py-6 text-center text-[13px] text-muted-foreground">No participation records in this view.</p>
              ) : (
                <div className="overflow-x-auto border border-line">
                  <table className="w-full min-w-[900px] text-left text-[12.5px]">
                    <thead className="bg-muted/50 text-[11.5px] text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Mentor</th>
                        <th className="px-3 py-2">Students</th>
                        <th className="px-3 py-2">Verified students</th>
                        <th className="px-3 py-2">Participations</th>
                        <th className="px-3 py-2">Events</th>
                        <th className="px-3 py-2">Y23</th>
                        <th className="px-3 py-2">Y24</th>
                        <th className="px-3 py-2">Y25</th>
                        <th className="px-3 py-2">Pending</th>
                        <th className="px-3 py-2">Approved</th>
                        <th className="px-3 py-2">Verified</th>
                        <th className="px-3 py-2">Rejected</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {analytics.byMentor.map((m) => (
                        <tr
                          key={m.mentorId || 'unassigned'}
                          className="cursor-pointer hover:bg-muted/30"
                          onClick={() =>
                            openRecords(
                              `Mentor: ${m.mentorName}`,
                              `${m.uniqueStudents} unique students in this view`,
                              records.filter((r) => (m.mentorId ? r.mentorId === m.mentorId : !r.mentorId))
                            )
                          }
                        >
                          <td className="px-3 py-2 font-medium">{m.mentorName}</td>
                          <td className="px-3 py-2">{m.uniqueStudents}</td>
                          <td className="px-3 py-2">{m.verifiedStudents}</td>
                          <td className="px-3 py-2">{m.participations}</td>
                          <td className="px-3 py-2">{m.events}</td>
                          <td className="px-3 py-2">{m.batches.Y23}</td>
                          <td className="px-3 py-2">{m.batches.Y24}</td>
                          <td className="px-3 py-2">{m.batches.Y25}</td>
                          <td className="px-3 py-2">{m.pending}</td>
                          <td className="px-3 py-2">{m.approved}</td>
                          <td className="px-3 py-2 font-medium text-success">{m.verified}</td>
                          <td className="px-3 py-2">{m.rejected}</td>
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
              <CardTitle>Detailed participation viewer</CardTitle>
              <CardDescription>
                {records.length} unique student-event records for the current filters. Search and page through the list.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <RecordTable records={records} />
            </CardContent>
          </Card>
        </>
      )}

      {detail && (
        <Overlay title={detail.title} subtitle={detail.subtitle} onClose={() => setDetail(null)}>
          {eventKey && detail.records.length > 0 && detail.records[0].eventKey === eventKey && (
            <p className="border border-line bg-card px-3 py-2 text-[12.5px] text-muted-foreground">{eventSubtitle || detail.subtitle}</p>
          )}
          <RecordTable records={detail.records} />
        </Overlay>
      )}
    </div>
  );
}
