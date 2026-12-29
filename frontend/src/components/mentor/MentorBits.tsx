import { useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../../lib/api';
import { downloadWorkbook, downloadCsv } from '../../lib/excel';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { REPORT_KINDS, type ReportKind, type TrendPoint } from '@shared/mentor';

// Shared UI pieces for the participation analytics and mentor pages.

export function StatCard({
  label,
  value,
  hint,
  onClick,
  tone = 'default'
}: {
  label: string;
  value: string | number;
  hint?: string;
  onClick?: () => void;
  tone?: 'default' | 'success' | 'warning' | 'danger';
}) {
  const toneClass =
    tone === 'success'
      ? 'border-success/30'
      : tone === 'warning'
        ? 'border-warning/30'
        : tone === 'danger'
          ? 'border-danger/30'
          : 'border-line';
  const inner = (
    <>
      <p className="text-[11.5px] font-medium leading-tight text-muted-foreground">{label}</p>
      <p className="stat-value mt-1">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`stat-3d ${toneClass} border bg-card px-4 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-600`}
      >
        {inner}
      </button>
    );
  }
  return <div className={`stat-3d ${toneClass} border bg-card px-4 py-3`}>{inner}</div>;
}

export function TrendBars({
  title,
  points,
  onPick
}: {
  title: string;
  points: TrendPoint[];
  onPick?: (point: TrendPoint) => void;
}) {
  const max = Math.max(1, ...points.map((p) => p.participations + p.pending + p.approved));
  return (
    <div className="border border-line bg-card p-4">
      <p className="text-[13px] font-semibold">{title}</p>
      {points.length === 0 ? (
        <p className="py-6 text-center text-[12.5px] text-muted-foreground">No participation data for this view.</p>
      ) : (
        <div className="mt-3 space-y-1.5">
          {points.map((p) => {
            const total = p.pending + p.approved + p.verified;
            const width = (v: number) => `${Math.max(0, (v / max) * 100)}%`;
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => onPick?.(p)}
                className="block w-full text-left hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-600"
                title={`${p.label}: ${total} participations (${p.verified} verified, ${p.approved} approved, ${p.pending} pending)`}
              >
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="truncate">{p.label}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {total} total · {p.verified} verified
                  </span>
                </div>
                <div className="mt-0.5 flex h-2.5 w-full overflow-hidden rounded-sm bg-muted">
                  <span className="bar-3d block bg-success" style={{ width: width(p.verified) }} />
                  <span className="bar-3d block bg-warning" style={{ width: width(p.approved) }} />
                  <span className="bar-3d block bg-primary-500" style={{ width: width(p.pending) }} />
                </div>
              </button>
            );
          })}
          <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-muted-foreground">
            <span><span className="mr-1 inline-block h-2 w-2 bg-success align-middle" />Verified completed</span>
            <span><span className="mr-1 inline-block h-2 w-2 bg-warning align-middle" />Approved (not verified)</span>
            <span><span className="mr-1 inline-block h-2 w-2 bg-primary-500 align-middle" />Pending</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function Overlay({
  title,
  subtitle,
  onClose,
  children,
  wide = true
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-3 sm:p-4" onClick={onClose}>
      <div
        className={`my-6 w-full ${wide ? 'max-w-5xl' : 'max-w-2xl'} border border-line bg-background shadow-dossier`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-line bg-background px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate font-display text-lg">{title}</h2>
            {subtitle && <p className="text-[12px] text-muted-foreground">{subtitle}</p>}
          </div>
          <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
        </div>
        <div className="space-y-4 p-4">{children}</div>
      </div>
    </div>
  );
}

export function BucketBadge({ bucket }: { bucket: 'pending' | 'approved' | 'verified' | 'rejected' }) {
  const map = {
    verified: { variant: 'success' as const, label: 'Verified completed' },
    approved: { variant: 'warning' as const, label: 'Approved' },
    pending: { variant: 'info' as const, label: 'Pending' },
    rejected: { variant: 'destructive' as const, label: 'Rejected' }
  };
  const item = map[bucket];
  return <Badge variant={item.variant}>{item.label}</Badge>;
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[12.5px]">
      <span className="text-muted-foreground">
        Page {page} of {pages} · {total} rows
      </span>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

/** Dropdown of report kinds with Excel and CSV download buttons. */
export function ExportControls({
  endpoint,
  params,
  filenamePrefix
}: {
  endpoint: string;
  params: Record<string, string>;
  filenamePrefix: string;
}) {
  const [kind, setKind] = useState<ReportKind>('complete');
  const [busy, setBusy] = useState<'excel' | 'csv' | null>(null);

  async function load() {
    const search = new URLSearchParams();
    search.set('kind', kind);
    Object.entries(params).forEach(([key, value]) => {
      if (value) search.set(key, value);
    });
    const res = await request<{ rows: Array<Record<string, unknown>> }>(`${endpoint}?${search.toString()}`);
    return res.rows;
  }

  async function run(format: 'excel' | 'csv') {
    setBusy(format);
    try {
      const rows = await load();
      if (rows.length === 0) {
        toast.info('No rows to export for this view.');
        return;
      }
      const date = new Date().toISOString().slice(0, 10);
      if (format === 'excel') {
        await downloadWorkbook(`${filenamePrefix}_${kind}_${date}.xlsx`, kind, rows);
      } else {
        downloadCsv(`${filenamePrefix}_${kind}_${date}.csv`, rows);
      }
      toast.success(`Downloaded ${rows.length} rows.`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not download the report.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        value={kind}
        onChange={(e) => setKind(e.target.value as ReportKind)}
        aria-label="Report type"
        className="h-8 rounded-md border border-line bg-card px-2 text-[12.5px]"
      >
        {REPORT_KINDS.map((k) => (
          <option key={k.key} value={k.key}>{k.label}</option>
        ))}
      </select>
      <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => run('excel')}>
        {busy === 'excel' ? 'Preparing…' : 'Export Excel'}
      </Button>
      <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => run('csv')}>
        {busy === 'csv' ? 'Preparing…' : 'Export CSV'}
      </Button>
    </div>
  );
}

/** Paginated detailed record table used by the detail overlays. */
export function RecordTable({
  records,
  pageSize = 15
}: {
  records: Array<{
    requestId: string;
    requestIds?: string[];
    studentId: string;
    studentName: string;
    registrationId: string;
    batch: string;
    mentorName: string;
    eventKey: string;
    eventName: string;
    eventCategory: string;
    eventStartDate: string;
    eventEndDate: string;
    status: string;
    bucket: 'pending' | 'approved' | 'verified' | 'rejected';
    verifiedAt: string | null;
    submittedAt?: string;
  }>;
  pageSize?: number;
}) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      records.filter((r) => {
        if (!term) return true;
        return [r.studentName, r.registrationId, r.batch, r.mentorName, r.eventName, r.eventCategory, r.status]
          .join(' ')
          .toLowerCase()
          .includes(term);
      }),
    [records, term]
  );
  const start = (page - 1) * pageSize;
  const rows = filtered.slice(start, start + pageSize);

  return (
    <div className="space-y-3">
      <Input
        placeholder="Search student, registration ID, mentor, batch or event"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(1);
        }}
        aria-label="Search participation records"
      />
      {filtered.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-muted-foreground">No participation records match this view.</p>
      ) : (
        <div className="overflow-x-auto border border-line">
          <table className="w-full min-w-[720px] text-left text-[12.5px]">
            <thead className="bg-muted/50 text-[11.5px] text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Student</th>
                <th className="px-3 py-2">Registration ID</th>
                <th className="px-3 py-2">Batch</th>
                <th className="px-3 py-2">Mentor</th>
                <th className="px-3 py-2">Event</th>
                <th className="px-3 py-2">Category</th>
                <th className="px-3 py-2">Event dates</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={`${r.studentId}-${r.eventKey}`}>
                  <td className="px-3 py-2 font-medium">{r.studentName}</td>
                  <td className="px-3 py-2">{r.registrationId || '—'}</td>
                  <td className="px-3 py-2">{r.batch}</td>
                  <td className="px-3 py-2">{r.mentorName}</td>
                  <td className="px-3 py-2">{r.eventName}</td>
                  <td className="px-3 py-2">{r.eventCategory}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {r.eventStartDate}
                    {r.eventEndDate && r.eventEndDate !== r.eventStartDate ? ` – ${r.eventEndDate}` : ''}
                  </td>
                  <td className="px-3 py-2">
                    <BucketBadge bucket={r.bucket} />
                    {r.verifiedAt && (
                      <span className="mt-1 block text-[10.5px] text-muted-foreground">
                        {String(r.verifiedAt).slice(0, 10)}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={page} pageSize={pageSize} total={filtered.length} onPage={setPage} />
    </div>
  );
}

/** Filter bar pieces shared by both dashboards. */
export function PeriodFilter({
  from,
  to,
  onChange
}: {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
}) {
  const setQuick = (mode: 'all' | 'week' | 'month') => {
    if (mode === 'all') onChange('', '');
    else if (mode === 'week') {
      const r = getWeekRange();
      onChange(r.from, r.to);
    } else {
      const r = getMonthRange();
      onChange(r.from, r.to);
    }
  };
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="flex gap-1.5">
        <Button variant="outline" size="sm" onClick={() => setQuick('all')}>All time</Button>
        <Button variant="outline" size="sm" onClick={() => setQuick('week')}>This week</Button>
        <Button variant="outline" size="sm" onClick={() => setQuick('month')}>This month</Button>
      </div>
      <div>
        <label htmlFor="filter-from" className="label">From (IST)</label>
        <Input id="filter-from" type="date" value={from} onChange={(e) => onChange(e.target.value, to)} className="h-9 w-[150px]" />
      </div>
      <div>
        <label htmlFor="filter-to" className="label">To (IST)</label>
        <Input id="filter-to" type="date" value={to} onChange={(e) => onChange(from, e.target.value)} className="h-9 w-[150px]" />
      </div>
    </div>
  );
}

function getWeekRange() {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const day = ist.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  const monday = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + offset));
  const sunday = new Date(monday.getTime() + 6 * 24 * 60 * 60 * 1000);
  return { from: monday.toISOString().slice(0, 10), to: sunday.toISOString().slice(0, 10) };
}

function getMonthRange() {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth();
  const first = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
  return { from: first, to: last };
}

export function Select({
  label,
  id,
  value,
  onChange,
  children
}: {
  label: string;
  id: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full min-w-[130px] rounded-md border border-line bg-card px-2 text-[12.5px]"
      >
        {children}
      </select>
    </div>
  );
}
