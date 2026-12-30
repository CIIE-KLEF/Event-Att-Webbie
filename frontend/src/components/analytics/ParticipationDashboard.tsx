import { useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { request, ApiRequestError } from '../../lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { SkeletonList } from '../common/Skeleton';
import { ExportControls } from '../mentor/MentorBits';
import { thisMonthRange, thisWeekRange, istDateString } from '@shared/mentor';

// Palette from the site's design tokens (primary, accent, success, warning).
const BATCH_COLORS: Record<string, string> = { Y23: '#2563EB', Y24: '#A32A3B', Y25: '#2F6B4F' };
const STATUS_COLORS = { pending: '#8A5A12', approved: '#2563EB', verified: '#2F6B4F', rejected: '#A32A3B' };
const STATUS_LABELS = { pending: 'Pending approval', approved: 'Approved (not verified)', verified: 'Verified completed', rejected: 'Rejected' };

interface DashboardResponse {
  scope: { batches: string[]; primary: boolean };
  charts: {
    summary: { pending: number; approved: number; verified: number; rejected: number; totalRecords: number };
    byBatch: Array<{ batch: string; uniqueStudents: number; verifiedStudents: number }>;
    assignedByBatch: Record<string, number>;
    byEvent: Array<{ eventKey: string; eventName: string; uniqueStudents: number; verifiedStudents: number }>;
    weeklyByBatch: Array<{ key: string; label: string; Y23: number; Y24: number; Y25: number }>;
    monthlyByBatch: Array<{ key: string; label: string; Y23: number; Y24: number; Y25: number }>;
    frequency: Array<{ label: string; students: number }>;
  };
  records: Array<{
    studentName: string;
    registrationId: string;
    batch: string;
    mentorName: string;
    eventName: string;
    eventStartDate: string;
    status: string;
    bucket: string;
  }>;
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
          <Charts data={data} />
        )
      ) : null}
    </div>
  );
}

function Charts({ data }: { data: DashboardResponse }) {
  const { charts, records } = data;
  const batchBars = charts.byBatch.map((b) => ({
    batch: b.batch,
    'Assigned students': charts.assignedByBatch[b.batch] || 0,
    'Unique participants': b.uniqueStudents,
    'Verified participation': b.verifiedStudents
  }));
  const statusData = (Object.keys(STATUS_LABELS) as Array<keyof typeof STATUS_LABELS>).map((k) => ({
    name: STATUS_LABELS[k],
    key: k,
    value: charts.summary[k]
  }));
  const eventBars = [...charts.byEvent]
    .sort((a, b) => b.uniqueStudents - a.uniqueStudents)
    .slice(0, 10)
    .map((e) => ({ name: e.eventName.length > 28 ? `${e.eventName.slice(0, 27)}…` : e.eventName, students: e.uniqueStudents, verified: e.verifiedStudents }));
  const batchesInUse = data.scope.batches;

  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Weekly participation" description="Participations by batch, per IST week of the event.">
          {charts.weeklyByBatch.length === 0 ? (
            <EmptyState text="No weekly data yet." compact />
          ) : (
            <Chart>
              <BarChart data={charts.weeklyByBatch}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--line, #E2E8F0)" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                {batchesInUse.map((b) => (
                  <Bar key={b} dataKey={b} name={b} fill={BATCH_COLORS[b]} radius={[2, 2, 0, 0]} />
                ))}
              </BarChart>
            </Chart>
          )}
        </ChartCard>

        <ChartCard title="Monthly participation trend" description="Participations per batch by event month.">
          {charts.monthlyByBatch.length === 0 ? (
            <EmptyState text="No monthly data yet." compact />
          ) : (
            <Chart>
              <LineChart data={charts.monthlyByBatch}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--line, #E2E8F0)" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                {batchesInUse.map((b) => (
                  <Line key={b} type="monotone" dataKey={b} name={b} stroke={BATCH_COLORS[b]} strokeWidth={2} dot={{ r: 3 }} />
                ))}
              </LineChart>
            </Chart>
          )}
        </ChartCard>

        <ChartCard title="Batch-wise distribution" description="Assigned students, unique participants and verified participation.">
          <Chart>
            <BarChart data={batchBars}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--line, #E2E8F0)" />
              <XAxis dataKey="batch" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Legend />
              <Bar dataKey="Assigned students" fill="#94A3B8" radius={[2, 2, 0, 0]} />
              <Bar dataKey="Unique participants" fill="#2563EB" radius={[2, 2, 0, 0]} />
              <Bar dataKey="Verified participation" fill="#2F6B4F" radius={[2, 2, 0, 0]} />
            </BarChart>
          </Chart>
        </ChartCard>

        <ChartCard title="Request status" description="Pending, approved, verified and rejected requests.">
          <Chart>
            <PieChart>
              <Pie data={statusData} dataKey="value" nameKey="name" innerRadius="55%" outerRadius="85%" paddingAngle={2}>
                {statusData.map((s) => (
                  <Cell key={s.key} fill={STATUS_COLORS[s.key]} />
                ))}
              </Pie>
              <Tooltip />
              <Legend />
            </PieChart>
          </Chart>
        </ChartCard>

        <ChartCard title="Event-wise participation" description="Top 10 events by unique students." className="lg:col-span-2">
          {eventBars.length === 0 ? (
            <EmptyState text="No events in this view." compact />
          ) : (
            <Chart height={Math.max(220, eventBars.length * 34)}>
              <BarChart data={eventBars} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--line, #E2E8F0)" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="name" width={180} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="students" name="Unique students" fill="#2563EB" radius={[0, 2, 2, 0]} />
                <Bar dataKey="verified" name="Verified" fill="#2F6B4F" radius={[0, 2, 2, 0]} />
              </BarChart>
            </Chart>
          )}
        </ChartCard>

        <ChartCard title="Participation frequency" description="How many students attended 1, 2, 3 or more distinct events.">
          <Chart>
            <BarChart data={charts.frequency}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--line, #E2E8F0)" />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="students" name="Students" fill="#1D4ED8" radius={[2, 2, 0, 0]} />
            </BarChart>
          </Chart>
        </ChartCard>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-[15px]">Participant records</CardTitle>
          <CardDescription>Showing up to 25 of {records.length} rows for the filters above.</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full min-w-[640px] text-left text-[12.5px]">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Student</th>
                <th className="px-3 py-2">Reg ID</th>
                <th className="px-3 py-2">Batch</th>
                <th className="px-3 py-2">Event</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {records.slice(0, 25).map((r, i) => (
                <tr key={`${r.registrationId}-${r.eventName}-${i}`}>
                  <td className="px-3 py-2 font-medium">{r.studentName}</td>
                  <td className="px-3 py-2">{r.registrationId || '—'}</td>
                  <td className="px-3 py-2">{r.batch}</td>
                  <td className="px-3 py-2">{r.eventName}</td>
                  <td className="px-3 py-2">{r.eventStartDate}</td>
                  <td className="px-3 py-2">{r.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
      <p className="text-[11.5px] text-muted-foreground">Last updated {istDateString()} (IST).</p>
    </div>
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

function Chart({ children, height = 260 }: { children: ReactNode; height?: number }) {
  return (
    <div role="img" className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {children as ReactElement}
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
