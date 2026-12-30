import { lazy, Suspense, useCallback, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { request, ApiRequestError } from '../../lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { SkeletonList } from '../common/Skeleton';
import { ExportControls } from '../mentor/MentorBits';
import { thisMonthRange, thisWeekRange, istDateString } from '@shared/mentor';

// Loaded only when an event is opened, so the dashboard's first paint stays light.
const EventDetailModal = lazy(() => import('./EventDetailModal'));

// Consistent batch colours across every chart and the event bars.
const BATCH_COLORS: Record<string, string> = { Y23: '#2563EB', Y24: '#A32A3B', Y25: '#2F6B4F' };
const EVENTS_PER_PAGE = 15;

interface BatchActivity {
  batch: string;
  eligibleStudents: number | null;
  participatingStudents: number;
  verifiedParticipations: number;
  participationRate: number | null;
}

interface EventOverview {
  eventKey: string;
  eventName: string;
  eventStartDate: string;
  eventCategory: string;
  uniqueStudents: number;
  verifiedStudents: number;
  batches: Record<string, { students: number; verified: number }>;
}

interface DashboardResponse {
  scope: { batches: string[]; primary: boolean };
  charts: {
    summary: { pending: number; approved: number; verified: number; rejected: number; totalRecords: number };
    batchActivity: BatchActivity[];
    eventOverview: EventOverview[];
  };
  options: {
    events: Array<{ key: string; label: string }>;
    mentors: Array<{ id: string; name: string }>;
  };
}

type Period = 'week' | 'month' | 'custom' | 'all';

export function ParticipationDashboard({
  title,
  exportEndpoint
}: {
  title?: string;
  /** Primary administrator only: shows the Excel/CSV export controls. */
  exportEndpoint?: string;
}) {
  const [period, setPeriod] = useState<Period>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [batch, setBatch] = useState('all');
  const [eventKey, setEventKey] = useState('');
  const [mentorId, setMentorId] = useState('');
  const [openEvent, setOpenEvent] = useState<string | null>(null);

  // Dates are IST calendar dates. Presets are resolved in IST.
  const range = useMemo(() => {
    if (period === 'week') return thisWeekRange();
    if (period === 'month') return thisMonthRange();
    if (period === 'custom') return { from: customFrom, to: customTo };
    return { from: '', to: '' };
  }, [period, customFrom, customTo]);

  const params: Record<string, string> = {};
  if (range.from) params.from = range.from;
  if (range.to) params.to = range.to;
  if (batch !== 'all') params.batch = batch;
  if (eventKey) params.eventKey = eventKey;
  if (mentorId) params.mentorId = mentorId;

  const query = useQuery({
    queryKey: ['analytics-dashboard', params],
    queryFn: () => {
      const search = new URLSearchParams(params).toString();
      return request<DashboardResponse>(`/api/analytics/dashboard${search ? `?${search}` : ''}`);
    },
    staleTime: 60_000,
    placeholderData: (prev) => prev
  });

  const data = query.data;
  const invalidRange = period === 'custom' && !!customFrom && !!customTo && customFrom > customTo;
  // The popup inherits the period, batch and mentor filters. The event itself comes from the click.
  const { eventKey: _selectedEvent, ...detailParams } = params;
  const closeEvent = useCallback(() => setOpenEvent(null), []);

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">{title || 'Participation dashboard'}</h1>
          <p className="text-[12.5px] text-muted-foreground">
            Dates are in India time (IST). Figures count only the batches you can see.
          </p>
        </div>
        {exportEndpoint && (
          <ExportControls endpoint={exportEndpoint} params={params} filenamePrefix="participation" />
        )}
      </header>

      {/* Filters */}
      <section aria-label="Filters" className="grid gap-3 border border-line bg-card p-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="space-y-1">
          <span className="text-[12px] font-medium text-muted-foreground">Period</span>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Period">
            {(
              [
                ['week', 'This week'],
                ['month', 'This month'],
                ['custom', 'Custom'],
                ['all', 'All time']
              ] as Array<[Period, string]>
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={period === value}
                onClick={() => setPeriod(value)}
                className={`border px-2.5 py-1.5 text-[12.5px] ${period === value ? 'border-primary-600 bg-primary-600 text-white' : 'border-line bg-background hover:bg-muted'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {period === 'custom' && (
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-[12px] font-medium text-muted-foreground">
              From
              <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="w-full border border-line bg-background px-2 py-1.5 text-[13px] text-foreground" />
            </label>
            <label className="space-y-1 text-[12px] font-medium text-muted-foreground">
              To
              <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="w-full border border-line bg-background px-2 py-1.5 text-[13px] text-foreground" />
            </label>
          </div>
        )}
        <label className="space-y-1 text-[12px] font-medium text-muted-foreground">
          Batch
          <select value={batch} onChange={(e) => setBatch(e.target.value)} className="w-full border border-line bg-background px-2 py-1.5 text-[13px] text-foreground">
            <option value="all">All my batches</option>
            {(data?.scope.batches || ['Y23', 'Y24', 'Y25']).map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-[12px] font-medium text-muted-foreground">
          Event
          <select value={eventKey} onChange={(e) => setEventKey(e.target.value)} className="w-full border border-line bg-background px-2 py-1.5 text-[13px] text-foreground">
            <option value="">All events</option>
            {(data?.options.events || []).map((e) => (
              <option key={e.key} value={e.key}>{e.label}</option>
            ))}
          </select>
        </label>
        {data?.scope.primary && (
          <label className="space-y-1 text-[12px] font-medium text-muted-foreground">
            Mentor
            <select value={mentorId} onChange={(e) => setMentorId(e.target.value)} className="w-full border border-line bg-background px-2 py-1.5 text-[13px] text-foreground">
              <option value="">All mentors</option>
              {data.options.mentors.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </label>
        )}
      </section>

      {invalidRange && <p className="text-[13px] text-danger">The start date is after the end date.</p>}

      {query.isLoading && !data ? (
        <SkeletonList count={3} />
      ) : query.isError ? (
        <p role="alert" className="text-[13px] text-danger">
          {query.error instanceof ApiRequestError ? query.error.message : 'Could not load analytics. Try again.'}
        </p>
      ) : data ? (
        data.charts.summary.totalRecords === 0 ? (
          <EmptyState text="No participation records match these filters yet." />
        ) : (
          <div className="space-y-5">
            <BatchActivityCard rows={data.charts.batchActivity} />
            <EventOverviewCard events={data.charts.eventOverview} onOpen={setOpenEvent} />
          </div>
        )
      ) : null}

      <p className="text-[11.5px] text-muted-foreground">Last updated {istDateString()} (IST).</p>

      {openEvent && (
        <Suspense fallback={null}>
          <EventDetailModal eventKey={openEvent} params={detailParams} onClose={closeEvent} />
        </Suspense>
      )}
    </div>
  );
}

function BatchActivityCard({ rows }: { rows: BatchActivity[] }) {
  const chartRows = rows.map((r) => ({
    batch: r.batch,
    'Participating students': r.participatingStudents,
    'Verified participations': r.verifiedParticipations
  }));
  return (
    <ChartCard title="Batch activity overview" description="Verified participation by batch for the selected period. Rates use the eligible students in each batch.">
      <div className="grid gap-3 sm:grid-cols-3">
        {rows.map((r) => (
          <div key={r.batch} className="border border-line p-3">
            <div className="flex items-center gap-2 text-[13px] font-medium">
              <span aria-hidden className="inline-block h-2.5 w-2.5" style={{ background: BATCH_COLORS[r.batch] }} />
              {r.batch}
            </div>
            <p className="mt-2 text-[22px] font-semibold tabular-nums">{r.participatingStudents}</p>
            <p className="text-[12px] text-muted-foreground">participating students · {r.verifiedParticipations} verified participations</p>
            <p className="mt-2 text-[12px] text-muted-foreground">
              {r.participationRate === null
                ? 'Eligible student count unavailable, so no rate is shown.'
                : `${r.participationRate}% of ${r.eligibleStudents} eligible students`}
            </p>
          </div>
        ))}
      </div>
      <div className="mt-4">
        <Chart height={220}>
          <BarChart data={chartRows}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--line, #E2E8F0)" />
            <XAxis dataKey="batch" tick={{ fontSize: 11 }} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip />
            <Legend />
            <Bar dataKey="Participating students" fill="#2563EB" radius={[2, 2, 0, 0]} />
            <Bar dataKey="Verified participations" fill="#2F6B4F" radius={[2, 2, 0, 0]} />
          </BarChart>
        </Chart>
      </div>
    </ChartCard>
  );
}

function EventOverviewCard({ events, onOpen }: { events: EventOverview[]; onOpen: (key: string) => void }) {
  const [shown, setShown] = useState(EVENTS_PER_PAGE);
  if (events.length === 0) {
    return <EmptyState text="No events in this view." compact />;
  }
  const batches = Object.keys(BATCH_COLORS);
  const totalFor = (e: EventOverview) => batches.reduce((n, b) => n + (e.batches[b]?.students || 0), 0);
  const maxTotal = Math.max(1, ...events.map(totalFor));
  const visible = events.slice(0, shown);

  return (
    <ChartCard title="Event participation overview" description="Unique students per batch for each event. Select an event to see its teams and students.">
      <div className="mb-3 flex flex-wrap gap-4 text-[12px]" aria-hidden>
        {batches.map((b) => (
          <span key={b} className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5" style={{ background: BATCH_COLORS[b] }} />
            {b}
          </span>
        ))}
      </div>
      <ul className="divide-y divide-line">
        {visible.map((e) => {
          const total = totalFor(e);
          return (
            <li key={e.eventKey}>
              <button
                type="button"
                onClick={() => onOpen(e.eventKey)}
                aria-label={`${e.eventName}: ${batches.map((b) => `${b} ${e.batches[b]?.students || 0}`).join(', ')} students. Open details.`}
                className="grid w-full gap-2 py-3 text-left hover:bg-muted/40 focus-visible:outline focus-visible:outline-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:items-center"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium">{e.eventName}</span>
                  <span className="block text-[11.5px] text-muted-foreground">
                    {e.eventStartDate} · {e.eventCategory} · {total} student{total === 1 ? '' : 's'}
                  </span>
                </span>
                <span className="flex h-6 w-full overflow-hidden bg-muted/40" style={{ width: `${Math.max(4, (total / maxTotal) * 100)}%` }}>
                  {batches.map((b) => {
                    const n = e.batches[b]?.students || 0;
                    if (!n) return null;
                    return (
                      <span
                        key={b}
                        className="flex items-center justify-center text-[11px] font-medium text-white"
                        style={{ background: BATCH_COLORS[b], width: `${(n / total) * 100}%` }}
                      >
                        {n}
                      </span>
                    );
                  })}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {events.length > shown && (
        <button type="button" className="mt-3 text-[12.5px] underline" onClick={() => setShown((n) => n + EVENTS_PER_PAGE)}>
          Show more events ({events.length - shown} more)
        </button>
      )}
    </ChartCard>
  );
}

function ChartCard({ title, description, children, className }: { title: string; description: string; children: ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-[15px]">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Chart({ children, height = 260 }: { children: ReactElement; height?: number }) {
  return (
    <div role="img" aria-label="Chart" className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {children}
      </ResponsiveContainer>
    </div>
  );
}

function EmptyState({ text, compact }: { text: string; compact?: boolean }) {
  return (
    <div className={`flex items-center justify-center border border-dashed border-line bg-muted/30 px-4 text-center text-[13px] text-muted-foreground ${compact ? 'h-40' : 'py-12'}`}>
      {text}
    </div>
  );
}

export default ParticipationDashboard;
