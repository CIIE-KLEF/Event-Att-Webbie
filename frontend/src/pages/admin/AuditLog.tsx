import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { SkeletonList } from '../../components/common/Skeleton';
import { auditActionLabel } from '@shared/audit';

interface TimelineStep {
  step: string;
  at?: string;
  detail?: string;
  ok?: boolean;
}

interface AuditRow {
  id: string;
  actor_id: string | null;
  actor_name?: string | null;
  actor_role?: string | null;
  actor_email?: string | null;
  actor_permissions?: string[] | null;
  action: string;
  entity: string;
  entity_id: string;
  target_label?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  status?: string | null;
  severity?: string | null;
  request_id?: string | null;
  http_method?: string | null;
  endpoint?: string | null;
  duration_ms?: number | null;
  ip_address?: string | null;
  user_agent?: string | null;
  error_message?: string | null;
  permission_result?: string | null;
  db_result?: string | null;
  timeline?: TimelineStep[] | null;
  changed_fields?: string[] | null;
  created_at: string;
}

interface AuditListResponse {
  data: AuditRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasMore: boolean;
}

interface AuditMeta {
  actions: string[];
  modules: string[];
  actors: Array<{ id: string; name: string; role: string }>;
}

interface DetailResponse {
  data: AuditRow;
  related: Array<Pick<AuditRow, 'id' | 'action' | 'entity' | 'entity_id' | 'status' | 'severity' | 'error_message' | 'created_at'>>;
}

const PAGE_SIZE = 25;

const IST_FORMAT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

function formatIST(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${IST_FORMAT.format(date)} IST`;
}

function statusVariant(status: string | null | undefined): 'success' | 'destructive' | 'warning' | 'default' {
  if (status === 'failed') return 'destructive';
  if (status === 'needs_attention') return 'warning';
  if (status === 'success') return 'success';
  return 'default';
}

function statusLabel(status: string | null | undefined): string {
  if (status === 'failed') return 'Failed';
  if (status === 'needs_attention') return 'Needs attention';
  if (status === 'success') return 'Success';
  return status || 'Recorded';
}

function severityVariant(severity: string | null | undefined): 'destructive' | 'warning' | 'default' {
  if (severity === 'error') return 'destructive';
  if (severity === 'warning') return 'warning';
  return 'default';
}

function pretty(value: unknown): string {
  if (value === null || value === undefined) return '—';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function StatusBadge({ status }: { status: string | null | undefined }) {
  return <Badge variant={statusVariant(status)}>{statusLabel(status)}</Badge>;
}

function SeverityBadge({ severity }: { severity: string | null | undefined }) {
  return <Badge variant={severityVariant(severity)}>{(severity || 'info').toUpperCase()}</Badge>;
}

function FilterSelect({
  label,
  value,
  onChange,
  options
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11.5px] font-medium text-muted-foreground">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full rounded-md border border-line bg-card px-2 text-[12.5px]"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function DetailModal({
  rowId,
  mode,
  fallback,
  onClose
}: {
  rowId: string;
  mode: 'admin' | 'own';
  fallback: AuditRow;
  onClose: () => void;
}) {
  const endpoint = mode === 'admin' ? `/api/admin/audit-logs/${rowId}` : `/api/profile/logs/${rowId}`;
  const { data, isLoading, isError } = useQuery({
    queryKey: ['audit-log-detail', mode, rowId],
    queryFn: () => request<DetailResponse>(endpoint)
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const log: AuditRow = data?.data || fallback;
  const related = data?.related || [];
  const timeline = useMemo<TimelineStep[]>(() => {
    if (Array.isArray(log.timeline) && log.timeline.length > 0) return log.timeline;
    return related.map((item) => ({
      step: auditActionLabel(item.action),
      detail: item.error_message || item.entity,
      at: item.created_at,
      ok: item.status !== 'failed'
    }));
  }, [log, related]);

  const exportJson = JSON.stringify({ log, related }, null, 2);

  async function copyDetails() {
    try {
      await navigator.clipboard.writeText(exportJson);
      toast.success('Log details copied.');
    } catch {
      toast.error('Could not copy. Select the text and copy it manually.');
    }
  }

  function downloadDetails() {
    const blob = new Blob([exportJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit-log-${log.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const changed = log.changed_fields && log.changed_fields.length > 0 ? log.changed_fields : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Log details"
      onClick={onClose}
    >
      <div
        className="my-4 w-full max-w-4xl border border-line bg-card shadow-dossier"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex flex-wrap items-start justify-between gap-3 border-b border-line bg-card px-5 py-4">
          <div>
            <p className="text-[11.5px] font-semibold uppercase tracking-wide text-accent-600">Log details</p>
            <h2 className="mt-1 font-display text-xl leading-snug">{auditActionLabel(log.action)}</h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <StatusBadge status={log.status} />
              <SeverityBadge severity={log.severity} />
              <span className="text-[12px] text-muted-foreground">{formatIST(log.created_at)}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={copyDetails}>
              Copy details
            </Button>
            <Button size="sm" variant="outline" onClick={downloadDetails}>
              Export JSON
            </Button>
            <Button size="sm" variant="ghost" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>

        <div className="space-y-5 px-5 py-5">
          {isLoading && <p className="text-[12.5px] text-muted-foreground">Loading complete details…</p>}
          {isError && (
            <p className="text-[12.5px] text-danger">
              Could not load the full entry. The basic details below are from the list.
            </p>
          )}

          <section>
            <h3 className="mb-2 text-[13px] font-semibold">Overview</h3>
            <dl className="grid gap-x-6 gap-y-2 text-[12.5px] sm:grid-cols-2">
              <Detail label="Log ID" value={log.id} mono />
              <Detail label="Request / correlation ID" value={log.request_id || '—'} mono />
              <Detail label="Timestamp (IST)" value={formatIST(log.created_at)} />
              <Detail label="Timestamp (UTC)" value={new Date(log.created_at).toISOString()} />
              <Detail label="Actor name" value={log.actor_name || 'System'} />
              <Detail label="Actor user ID" value={log.actor_id || '—'} mono />
              <Detail label="Actor role" value={log.actor_role || '—'} />
              <Detail label="Action" value={log.action} mono />
              <Detail label="Affected module" value={log.entity} />
              <Detail label="Target record" value={log.target_label || log.entity_id || '—'} mono />
              <Detail label="Request" value={log.http_method || log.endpoint ? `${log.http_method || ''} ${log.endpoint || ''}`.trim() : '—'} mono />
              <Detail label="Execution duration" value={log.duration_ms !== null && log.duration_ms !== undefined ? `${log.duration_ms} ms` : '—'} />
              <Detail label="IP address" value={log.ip_address || 'Not recorded'} mono />
              <Detail label="User agent" value={log.user_agent || 'Not recorded'} />
            </dl>
            {Array.isArray(log.actor_permissions) && log.actor_permissions.length > 0 && (
              <div className="mt-3">
                <p className="mb-1 text-[11.5px] font-medium text-muted-foreground">Actor permissions at view time</p>
                <div className="flex flex-wrap gap-1">
                  {log.actor_permissions.map((permission) => (
                    <span key={permission} className="border border-line bg-muted/50 px-1.5 py-0.5 font-mono text-[10.5px]">
                      {permission}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section>
            <h3 className="mb-2 text-[13px] font-semibold">Outcome and checks</h3>
            <dl className="grid gap-x-6 gap-y-2 text-[12.5px] sm:grid-cols-2">
              <Detail label="Final outcome" value={statusLabel(log.status)} />
              <Detail label="Permission validation" value={log.permission_result || 'Not separately recorded'} />
              <Detail label="Database operation" value={log.db_result || 'Not separately recorded'} />
              <Detail label="Error information" value={log.error_message || 'None'} danger={!!log.error_message} />
            </dl>
          </section>

          {changed.length > 0 && (
            <section>
              <h3 className="mb-2 text-[13px] font-semibold">Changed fields</h3>
              <div className="flex flex-wrap gap-1.5">
                {changed.map((field) => (
                  <span key={field} className="border border-line bg-muted/50 px-2 py-0.5 font-mono text-[11px]">
                    {field}
                  </span>
                ))}
              </div>
            </section>
          )}

          <section>
            <h3 className="mb-2 text-[13px] font-semibold">Previous and updated values</h3>
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="border border-danger/30 bg-danger/5">
                <p className="border-b border-danger/20 px-3 py-2 text-[12px] font-semibold text-danger">Previous values (before)</p>
                <pre className="max-h-72 overflow-auto px-3 py-2 text-[11.5px] leading-relaxed">{pretty(log.before)}</pre>
              </div>
              <div className="border border-success/30 bg-success/5">
                <p className="border-b border-success/20 px-3 py-2 text-[12px] font-semibold text-success">Updated values (after)</p>
                <pre className="max-h-72 overflow-auto px-3 py-2 text-[11.5px] leading-relaxed">{pretty(log.after)}</pre>
              </div>
            </div>
          </section>

          <section>
            <h3 className="mb-2 text-[13px] font-semibold">Event timeline</h3>
            {timeline.length === 0 ? (
              <p className="text-[12.5px] text-muted-foreground">One recorded step: {auditActionLabel(log.action)}.</p>
            ) : (
              <ol className="space-y-2 border-l-2 border-line pl-4">
                {timeline.map((step, index) => (
                  <li key={index} className="relative text-[12.5px]">
                    <span
                      className={
                        step.ok === false
                          ? 'absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-danger'
                          : 'absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-success'
                      }
                    />
                    <p className="font-medium">{step.step}</p>
                    {step.detail && <p className="text-muted-foreground">{step.detail}</p>}
                    {step.at && <p className="text-[11px] text-muted-foreground">{formatIST(step.at)}</p>}
                  </li>
                ))}
              </ol>
            )}
          </section>

          {related.length > 1 && (
            <section>
              <h3 className="mb-2 text-[13px] font-semibold">Other entries in this request</h3>
              <ul className="divide-y divide-line border border-line text-[12.5px]">
                {related.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span>
                      <span className="font-medium">{auditActionLabel(item.action)}</span>
                      <span className="text-muted-foreground"> · {item.entity}</span>
                      {item.error_message && <span className="block text-danger">{item.error_message}</span>}
                    </span>
                    <span className="flex items-center gap-2">
                      <StatusBadge status={item.status} />
                      <span className="text-[11.5px] text-muted-foreground">{formatIST(item.created_at)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function Detail({ label, value, mono, danger }: { label: string; value: string; mono?: boolean; danger?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd className={`mt-0.5 break-words ${mono ? 'font-mono text-[11.5px]' : ''} ${danger ? 'text-danger' : ''}`}>
        {value}
      </dd>
    </div>
  );
}

interface LogsViewProps {
  mode: 'admin' | 'own';
  title: string;
  subtitle: string;
}

function LogsView({ mode, title, subtitle }: LogsViewProps) {
  const endpoint = mode === 'admin' ? '/api/admin/audit-logs' : '/api/profile/logs';
  const [params, setParams] = useSearchParams();
  const [openRow, setOpenRow] = useState<AuditRow | null>(null);

  const q = params.get('q') || '';
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const role = params.get('role') || '';
  const actorId = params.get('actorId') || '';
  const action = params.get('action') || '';
  const moduleName = params.get('module') || '';
  const status = params.get('status') || '';
  const sort = params.get('sort') === 'oldest' ? 'oldest' : 'newest';
  const page = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);
  const [searchText, setSearchText] = useState(q);

  const setFilter = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (!value || value === 'newest' && key === 'sort') next.delete(key);
      else next.set(key, value);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };

  // Keep search input and URL in step when the browser Back button is used.
  useEffect(() => {
    setSearchText((current) => (current.trim() === q ? current : q));
  }, [q]);

  const query = useMemo(() => {
    const qs = new URLSearchParams();
    qs.set('limit', String(PAGE_SIZE));
    qs.set('page', String(page));
    qs.set('sort', sort);
    if (q.trim()) qs.set('q', q.trim());
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    if (action) qs.set('action', action);
    if (moduleName) qs.set('module', moduleName);
    if (status) {
      if (status === 'attention') qs.set('attention', 'true');
      else qs.set('status', status);
    }
    if (mode === 'admin') {
      if (role) qs.set('role', role);
      if (actorId) qs.set('actorId', actorId);
    }
    return qs.toString();
  }, [mode, action, actorId, from, moduleName, page, q, role, sort, status, to]);

  const { data, isLoading, isError, isFetching } = useQuery({
    queryKey: ['audit-logs-view', mode, query],
    queryFn: () => request<AuditListResponse>(`${endpoint}?${query}`),
    placeholderData: (previous) => previous
  });

  const { data: meta } = useQuery({
    queryKey: ['audit-logs-meta'],
    queryFn: () => request<AuditMeta>('/api/admin/audit-logs/meta'),
    enabled: mode === 'admin'
  });

  const rows = data?.data || [];
  const hasFilters = Boolean(q || from || to || role || actorId || action || moduleName || status);
  const totalPages = data?.totalPages || 1;

  return (
    <div className="space-y-4">
      <header className="border-b border-line pb-5">
        <h1 className="page-title">{title}</h1>
        <p className="page-sub">{subtitle}</p>
      </header>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setFilter({ q: searchText.trim() });
              }}
            >
              <Input
                placeholder="Search action, module, target, actor or error"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                aria-label="Search logs"
              />
            </form>
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={() => setFilter({ q: searchText.trim() })}>
                Search
              </Button>
              {hasFilters && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSearchText('');
                    setParams(new URLSearchParams(), { replace: true });
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-muted-foreground">From date</span>
              <Input type="date" value={from} onChange={(e) => setFilter({ from: e.target.value })} className="h-9 text-[12.5px]" />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-muted-foreground">To date</span>
              <Input type="date" value={to} onChange={(e) => setFilter({ to: e.target.value })} className="h-9 text-[12.5px]" />
            </label>
            <FilterSelect
              label="Status"
              value={status}
              onChange={(value) => setFilter({ status: value })}
              options={[
                { value: '', label: 'All statuses' },
                { value: 'success', label: 'Success' },
                { value: 'failed', label: 'Failed' },
                { value: 'needs_attention', label: 'Needs attention' },
                { value: 'attention', label: 'Failures and attention only' }
              ]}
            />
            <FilterSelect
              label="Sort"
              value={sort}
              onChange={(value) => setFilter({ sort: value })}
              options={[
                { value: 'newest', label: 'Newest first' },
                { value: 'oldest', label: 'Oldest first' }
              ]}
            />
            {mode === 'admin' && (
              <>
                <FilterSelect
                  label="User role"
                  value={role}
                  onChange={(value) => setFilter({ role: value })}
                  options={[
                    { value: '', label: 'All roles' },
                    { value: 'admin', label: 'Admin' },
                    { value: 'faculty', label: 'Faculty' },
                    { value: 'student', label: 'Student' },
                    { value: 'system', label: 'System' }
                  ]}
                />
                <FilterSelect
                  label="User"
                  value={actorId}
                  onChange={(value) => setFilter({ actorId: value })}
                  options={[
                    { value: '', label: 'All users' },
                    ...(meta?.actors || []).map((actor) => ({
                      value: actor.id,
                      label: `${actor.name} (${actor.role})`
                    }))
                  ]}
                />
                <FilterSelect
                  label="Action"
                  value={action}
                  onChange={(value) => setFilter({ action: value })}
                  options={[
                    { value: '', label: 'All actions' },
                    ...(meta?.actions || []).map((item) => ({ value: item, label: auditActionLabel(item) }))
                  ]}
                />
                <FilterSelect
                  label="Module"
                  value={moduleName}
                  onChange={(value) => setFilter({ module: value })}
                  options={[
                    { value: '', label: 'All modules' },
                    ...(meta?.modules || []).map((item) => ({ value: item, label: item }))
                  ]}
                />
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {isLoading ? (
        <SkeletonList count={5} />
      ) : isError ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-danger">
            Could not load the log. <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>Retry</Button>
          </CardContent>
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            {hasFilters ? 'No log entry matches these filters.' : 'No log entries yet.'}
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-[12.5px]">
                <thead className="border-b bg-muted/60 text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">Date and time (IST)</th>
                    <th className="px-3 py-2 font-medium">User</th>
                    <th className="px-3 py-2 font-medium">Role</th>
                    <th className="px-3 py-2 font-medium">Action</th>
                    <th className="px-3 py-2 font-medium">Module</th>
                    <th className="px-3 py-2 font-medium">Target record</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Severity</th>
                    <th className="px-3 py-2 font-medium"></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.id}
                      className="cursor-pointer border-b align-top last:border-0 hover:bg-muted/30"
                      onClick={() => setOpenRow(row)}
                    >
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{formatIST(row.created_at)}</td>
                      <td className="px-3 py-2">{row.actor_name || 'System'}</td>
                      <td className="px-3 py-2 capitalize">{row.actor_role || 'system'}</td>
                      <td className="px-3 py-2 font-medium">{auditActionLabel(row.action)}</td>
                      <td className="px-3 py-2">{row.entity}</td>
                      <td className="max-w-[180px] truncate px-3 py-2 font-mono text-[11.5px]" title={row.target_label || row.entity_id}>
                        {row.target_label || row.entity_id || '—'}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge status={row.status} />
                        {row.error_message && (
                          <span className="mt-1 block max-w-[220px] truncate text-[11px] text-danger" title={row.error_message}>
                            {row.error_message}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <SeverityBadge severity={row.severity} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenRow(row);
                          }}
                        >
                          View
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
            <span className="text-muted-foreground">
              Page {data?.page || page} of {totalPages} · {data?.total ?? rows.length} entries
              {isFetching ? ' · loading…' : ''}
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1 || isFetching}
                onClick={() => setFilter({ page: String(page - 1) })}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= totalPages || isFetching}
                onClick={() => setFilter({ page: String(page + 1) })}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}

      {openRow && (
        <DetailModal
          rowId={openRow.id}
          mode={mode}
          fallback={openRow}
          onClose={() => setOpenRow(null)}
        />
      )}
    </div>
  );
}

export function AuditLog() {
  return (
    <LogsView
      mode="admin"
      title="Audit log"
      subtitle="Every action in the portal. Click an entry to see the full request, permission check, values and timeline."
    />
  );
}

export function MyLogs() {
  return (
    <LogsView
      mode="own"
      title="My logs"
      subtitle="Your own activity, including failures from imports you ran and why they failed. Click an entry for details."
    />
  );
}
