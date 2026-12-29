import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiRequestError, request } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { SkeletonList } from '../../components/common/Skeleton';
import { useAuth } from '../../hooks/useAuth';
import {
  PERMISSION_KEYS,
  type EventAuditLog,
  type EventStatus,
  type PortalEvent
} from '@shared/types';
import { eventCapabilities } from '@shared/rbac';
import { DEADLINE_TONE, EVENT_STATUS_TONE, deadlineState, deadlineText, shortDate } from '../../lib/events';
import {
  EVENT_CSV_COLUMNS,
  csvRowErrors,
  csvRowToPayload,
  eventCsvTemplate,
  parseEventCsv
} from '../../lib/csv';

interface ImportResultRow {
  row: number;
  title: string | null;
  status: 'created' | 'skipped' | 'invalid';
  errors?: string[];
  reason?: string;
  id?: string;
}

interface ImportResponse {
  success: boolean;
  created: number;
  skipped: number;
  invalid: number;
  results: ImportResultRow[];
}

export function ManageEvents() {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | EventStatus>('all');
  const [showImport, setShowImport] = useState(false);
  const [openHistory, setOpenHistory] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PortalEvent | null>(null);
  const [confirmArchive, setConfirmArchive] = useState<PortalEvent | null>(null);

  const perms = useMemo(
    () => new Set<string>(profile?.role === 'admin' ? PERMISSION_KEYS : profile?.permissions || []),
    [profile]
  );
  const can = (key: string) => perms.has(key);
  const caps = useMemo(
    () => eventCapabilities(profile?.role, profile?.permissions || [], profile?.id),
    [profile]
  );

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['events', 'manage'],
    queryFn: () => request<{ data: PortalEvent[] }>('/api/events?scope=manage&status=all'),
    enabled: caps.canViewList
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: EventStatus }) =>
      request<{ success: boolean; event: PortalEvent }>(`/api/events/${id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status })
      }),
    onSuccess: (_res, vars) => {
      toast.success(
        vars.status === 'published' ? 'Event published.' : vars.status === 'draft' ? 'Event unpublished.' : 'Event archived.'
      );
      qc.invalidateQueries({ queryKey: ['events'] });
    },
    onError: (err) => toast.error(err instanceof ApiRequestError ? err.message : 'Could not change the status.')
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => request<{ success: boolean }>(`/api/events/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Event deleted.');
      setConfirmDelete(null);
      qc.invalidateQueries({ queryKey: ['events'] });
    },
    onError: (err) => toast.error(err instanceof ApiRequestError ? err.message : 'Could not delete the event.')
  });

  if (!caps.canViewList) {
    return <NoPermission />;
  }

  const events = data?.data ?? [];
  const term = search.trim().toLowerCase();
  const visible = events.filter((e) => {
    if (statusFilter !== 'all' && e.status !== statusFilter) return false;
    if (term && !e.title.toLowerCase().includes(term) && !e.organisation.toLowerCase().includes(term) && !e.category.toLowerCase().includes(term)) {
      return false;
    }
    return true;
  });

  const counts = {
    all: events.length,
    draft: events.filter((e) => e.status === 'draft').length,
    published: events.filter((e) => e.status === 'published').length,
    archived: events.filter((e) => e.status === 'archived').length
  };

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-5">
        <div>
          <p className="text-[12px] font-semibold text-accent-600">Administration</p>
          <h1 className="mt-2 page-title">Manage events</h1>
          <p className="page-sub">
            Create, edit, publish and archive events. New records are saved as drafts and are not visible to
            students until you publish them.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {caps.canCreate && (
            <>
              <Button variant="outline" onClick={() => setShowImport((v) => !v)}>
                {showImport ? 'Close CSV import' : 'Import CSV'}
              </Button>
              <Link to="/admin/events/new">
                <Button>New event</Button>
              </Link>
            </>
          )}
        </div>
      </header>

      {showImport && caps.canCreate && (
        <CsvImportPanel
          existing={events}
          onDone={() => {
            qc.invalidateQueries({ queryKey: ['events'] });
          }}
        />
      )}

      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <Input
          placeholder="Search by title, organisation or category"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search managed events"
        />
        <div className="flex flex-wrap gap-1.5">
          {(['all', 'draft', 'published', 'archived'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={
                statusFilter === key
                  ? 'border border-accent-600 bg-accent-50 px-3 py-1.5 text-[12.5px] font-semibold capitalize text-accent-700'
                  : 'border border-line bg-card px-3 py-1.5 text-[12.5px] font-medium capitalize text-muted-foreground hover:text-foreground'
              }
            >
              {key} ({counts[key]})
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <SkeletonList count={4} />
      ) : isError ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-danger">
            {error instanceof ApiRequestError ? error.message : 'Could not load events.'}{' '}
            <Button size="sm" variant="ghost" onClick={() => refetch()}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : visible.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center">
            <p className="font-display text-lg">No events found</p>
            <p className="mt-1 text-[13.5px] text-muted-foreground">
              {events.length === 0 ? 'Create the first event or import a CSV file.' : 'No event matches this search or status filter.'}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {visible.map((event) => {
            const state = deadlineState(event);
            return (
              <Card key={event.id}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={EVENT_STATUS_TONE[event.status] || 'default'}>{event.status}</Badge>
                        <Badge variant="default">{event.category}</Badge>
                        <Badge variant={DEADLINE_TONE[state]}>{deadlineText(event)}</Badge>
                      </div>
                      <h2 className="mt-2 font-display text-[19px] leading-snug">{event.title}</h2>
                      <p className="text-[12.5px] text-muted-foreground">
                        {event.organisation} · updated {shortDate(event.updated_at)}
                        {event.published_at ? ` · published ${shortDate(event.published_at)}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {caps.canEdit(event.created_by) && (
                        <Link to={`/admin/events/${event.id}`}>
                          <Button size="sm" variant="outline">Edit</Button>
                        </Link>
                      )}
                      {event.status === 'published' ? (
                        <>
                          <Link to={`/events/${event.id}`}>
                            <Button size="sm" variant="ghost">View public page</Button>
                          </Link>
                          {can('events.publish') && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={statusMutation.isPending}
                              onClick={() => statusMutation.mutate({ id: event.id, status: 'draft' })}
                            >
                              Unpublish
                            </Button>
                          )}
                        </>
                      ) : event.status === 'draft' ? (
                        can('events.publish') && (
                          <Button
                            size="sm"
                            disabled={statusMutation.isPending}
                            onClick={() => statusMutation.mutate({ id: event.id, status: 'published' })}
                          >
                            Publish
                          </Button>
                        )
                      ) : (
                        can('events.publish') && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={statusMutation.isPending}
                            onClick={() => statusMutation.mutate({ id: event.id, status: 'published' })}
                          >
                            Publish again
                          </Button>
                        )
                      )}
                      {event.status !== 'archived' && can('events.archive') && (
                        <Button size="sm" variant="outline" onClick={() => setConfirmArchive(event)}>
                          Archive
                        </Button>
                      )}
                      {caps.canDelete(event.created_by) && (
                        <Button size="sm" variant="destructive" onClick={() => setConfirmDelete(event)}>
                          Delete
                        </Button>
                      )}
                      {caps.canViewEvent(event.created_by) && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setOpenHistory(openHistory === event.id ? null : event.id)}
                        >
                          {openHistory === event.id ? 'Hide history' : 'History'}
                        </Button>
                      )}
                    </div>
                  </div>
                  {openHistory === event.id && <EventHistory eventId={event.id} />}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {confirmDelete && (
        <ConfirmBox
          title="Delete this event?"
          body={`"${confirmDelete.title}" will be removed from students and from the event list. The record and audit trail stay in the database for recovery.`}
          confirmLabel="Delete event"
          busy={deleteMutation.isPending}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => deleteMutation.mutate(confirmDelete.id)}
        />
      )}
      {confirmArchive && (
        <ConfirmBox
          title="Archive this event?"
          body={`"${confirmArchive.title}" will no longer appear to students. You can publish it again later.`}
          confirmLabel="Archive event"
          busy={statusMutation.isPending}
          onCancel={() => setConfirmArchive(null)}
          onConfirm={() => {
            statusMutation.mutate(
              { id: confirmArchive.id, status: 'archived' },
              { onSuccess: () => setConfirmArchive(null) }
            );
          }}
        />
      )}
    </div>
  );
}

function NoPermission() {
  return (
    <Card>
      <CardContent className="py-10 text-center">
        <p className="font-display text-lg">You do not have access</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Event management needs the <code>events.view.own</code> or <code>events.view.all</code> permission. Ask an administrator to grant it to you.
        </p>
        <Link to="/" className="mt-4 inline-block">
          <Button size="sm" variant="outline">Back to home page</Button>
        </Link>
      </CardContent>
    </Card>
  );
}

export function EventHistory({ eventId }: { eventId: string }) {
  const { data, isLoading } = useQuery({
    queryKey: ['event', 'audit', eventId],
    queryFn: () => request<{ data: EventAuditLog[] }>(`/api/events/${eventId}/audit`)
  });
  if (isLoading) return <p className="text-[12.5px] text-muted-foreground">Loading history…</p>;
  const logs = data?.data ?? [];
  if (logs.length === 0) return <p className="text-[12.5px] text-muted-foreground">No changes recorded yet.</p>;
  return (
    <ol className="space-y-1.5 border-t border-line pt-3 text-[12.5px]">
      {logs.map((log) => (
        <li key={log.id} className="flex flex-wrap gap-x-2">
          <span className="font-mono text-[11.5px] text-muted-foreground">{new Date(log.created_at).toLocaleString('en-IN')}</span>
          <span className="font-semibold capitalize">{log.action.replace(/_/g, ' ')}</span>
          <span className="text-muted-foreground">by {log.actor_name || 'system'}</span>
        </li>
      ))}
    </ol>
  );
}

function ConfirmBox({
  title,
  body,
  confirmLabel,
  busy,
  onCancel,
  onConfirm
}: {
  title: string;
  body: string;
  confirmLabel: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-md border border-line bg-card p-5 shadow-dossier">
        <h2 className="font-display text-xl">{title}</h2>
        <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">{body}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CSV import: read file, preview and correct rows, import, report each row.
// ---------------------------------------------------------------------------
function CsvImportPanel({ existing, onDone }: { existing: PortalEvent[]; onDone: () => void }) {
  const [rows, setRows] = useState<Array<Record<string, string>>>([]);
  const [mappedHeaders, setMappedHeaders] = useState<Array<string | null>>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [fileName, setFileName] = useState('');
  const [parseError, setParseError] = useState('');
  const [results, setResults] = useState<ImportResponse | null>(null);

  const importMutation = useMutation({
    mutationFn: (payloadRows: Array<Record<string, string>>) =>
      request<ImportResponse>('/api/events/import', {
        method: 'POST',
        body: JSON.stringify({ rows: payloadRows.map(csvRowToPayload) })
      }),
    onSuccess: (res) => {
      setResults(res);
      toast.success(`Import finished: ${res.created} created, ${res.skipped} skipped, ${res.invalid} failed.`);
      onDone();
    },
    onError: (err) => toast.error(err instanceof ApiRequestError ? err.message : 'Import failed.')
  });

  const existingKeys = useMemo(
    () => new Set(existing.map((e) => `${e.title.trim().toLowerCase()}|${e.organisation.trim().toLowerCase()}`)),
    [existing]
  );

  const rowChecks = useMemo(() => {
    const seen = new Set<string>();
    return rows.map((row) => {
      const errors = csvRowErrors(row);
      const key = `${(row.title || '').trim().toLowerCase()}|${(row.organisation || '').trim().toLowerCase()}`;
      const duplicate = !!row.title && !!row.organisation && (existingKeys.has(key) || seen.has(key));
      if (!errors.length && !duplicate && row.title && row.organisation) seen.add(key);
      return { errors, duplicate, importable: errors.length === 0 && !duplicate };
    });
  }, [rows, existingKeys]);

  const importableCount = rowChecks.filter((c) => c.importable).length;

  function handleFile(file: File | null) {
    setParseError('');
    setResults(null);
    if (!file) return;
    setFileName(file.name);
    if (!/\.csv$/i.test(file.name) && file.type !== 'text/csv' && file.type !== 'text/plain') {
      setParseError('Choose a .csv file.');
      setRows([]);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setParseError('The CSV file is larger than 2 MB. Split it into smaller files.');
      setRows([]);
      return;
    }
    file
      .text()
      .then((text) => {
        const parsed = parseEventCsv(text);
        if (parsed.headers.length === 0) {
          setParseError('The file is empty.');
          return;
        }
        if (parsed.rows.length === 0) {
          setParseError('No data rows found below the header row.');
        }
        if (parsed.rows.length > 200) {
          setParseError(`Found ${parsed.rows.length} rows. Import at most 200 rows at a time.`);
        }
        setHeaders(parsed.headers);
        setMappedHeaders(parsed.mappedHeaders);
        setRows(parsed.rows.slice(0, 200));
      })
      .catch(() => setParseError('Could not read the file.'));
  }

  function updateCell(index: number, key: string, value: string) {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, [key]: value } : r)));
  }

  function downloadTemplate() {
    const blob = new Blob([eventCsvTemplate()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'events-import-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  const mappedCount = mappedHeaders.filter(Boolean).length;
  const visibleKeys = EVENT_CSV_COLUMNS.map((c) => c.key);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>Import events from CSV</CardTitle>
            <CardDescription>
              Step 1: choose a CSV file. Step 2: check and correct the preview. Step 3: import. Imported rows are
              saved as drafts. Nothing is published automatically.
            </CardDescription>
          </div>
          <Button size="sm" variant="ghost" onClick={downloadTemplate}>
            Download CSV template
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
            className="max-w-xs"
            aria-label="CSV file"
          />
          {fileName && <span className="text-[12.5px] text-muted-foreground">{fileName}</span>}
        </div>

        {parseError && <p className="text-[13px] font-medium text-danger">{parseError}</p>}

        {headers.length > 0 && (
          <div className="border border-line bg-muted/40 p-3 text-[12.5px]">
            <p className="font-semibold">Column mapping</p>
            <p className="mt-1 text-muted-foreground">
              {mappedCount} of {headers.length} columns matched to event fields. Unmatched columns are ignored.
            </p>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {headers.map((header, i) => (
                <li key={`${header}-${i}`} className="border border-line bg-card px-2 py-0.5">
                  {header} → {mappedHeaders[i] ? <span className="font-medium text-success">{mappedHeaders[i]}</span> : <span className="text-muted-foreground">ignored</span>}
                </li>
              ))}
            </ul>
            {mappedCount === 0 && (
              <p className="mt-2 font-medium text-danger">No column matched. Rename the headers like the template and try again.</p>
            )}
          </div>
        )}

        {rows.length > 0 && !results && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px]">
                Preview: <strong>{rows.length}</strong> rows · <strong>{importableCount}</strong> ready to import ·{' '}
                <strong>{rowChecks.filter((c) => c.duplicate).length}</strong> duplicates ·{' '}
                <strong>{rowChecks.filter((c) => c.errors.length > 0).length}</strong> with errors
              </p>
              <Button
                disabled={importMutation.isPending || rows.length === 0}
                onClick={() => importMutation.mutate(rows)}
              >
                {importMutation.isPending ? 'Importing…' : `Import ${rows.length} rows`}
              </Button>
            </div>
            <div className="space-y-3">
              {rows.map((row, index) => {
                const check = rowChecks[index];
                return (
                  <div key={index} className="border border-line p-3">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="text-[12px] font-semibold">Row {index + 2}</span>
                      {check.duplicate ? (
                        <Badge variant="warning">Duplicate — will be skipped</Badge>
                      ) : check.errors.length > 0 ? (
                        <Badge variant="destructive">Fix errors</Badge>
                      ) : (
                        <Badge variant="success">Ready</Badge>
                      )}
                      {existingKeys.has(`${(row.title || '').trim().toLowerCase()}|${(row.organisation || '').trim().toLowerCase()}`) && (
                        <span className="text-[11.5px] text-muted-foreground">An event with this title and organisation already exists.</span>
                      )}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {visibleKeys
                        .filter((key) => key in row)
                        .map((key) => {
                          const column = EVENT_CSV_COLUMNS.find((c) => c.key === key)!;
                          const long = ['description', 'eligibility', 'benefits', 'importantDates', 'requiredDocuments'].includes(key);
                          return (
                            <label key={key} className={long ? 'sm:col-span-2' : ''}>
                              <span className="mb-1 block text-[11.5px] font-medium text-muted-foreground">
                                {column.label}
                                {column.required ? ' *' : ''}
                              </span>
                              {long ? (
                                <textarea
                                  value={row[key] ?? ''}
                                  onChange={(e) => updateCell(index, key, e.target.value)}
                                  rows={2}
                                  className="w-full rounded-md border border-line bg-card px-3 py-2 text-[13px]"
                                />
                              ) : (
                                <Input value={row[key] ?? ''} onChange={(e) => updateCell(index, key, e.target.value)} className="h-9 text-[13px]" />
                              )}
                            </label>
                          );
                        })}
                    </div>
                    {check.errors.length > 0 && (
                      <ul className="mt-2 list-disc pl-5 text-[12px] text-danger">
                        {check.errors.map((err) => (
                          <li key={err}>{err}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-[12px] text-muted-foreground">
              Deadline format: YYYY-MM-DD (set to 11:59 PM IST) or a full date-time with offset, for example
              2027-03-30T18:00:00+05:30. Mode: online, offline or hybrid.
            </p>
          </>
        )}

        {results && (
          <div className="space-y-2 border-t border-line pt-3">
            <p className="text-[13.5px] font-semibold">
              Import result: {results.created} created · {results.skipped} skipped · {results.invalid} failed
            </p>
            <div className="max-h-72 overflow-auto border border-line">
              <table className="w-full text-left text-[12.5px]">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="px-2 py-1.5">Row</th>
                    <th className="px-2 py-1.5">Title</th>
                    <th className="px-2 py-1.5">Result</th>
                    <th className="px-2 py-1.5">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {results.results.map((r) => (
                    <tr key={r.row} className="border-t border-line">
                      <td className="px-2 py-1.5">{r.row}</td>
                      <td className="px-2 py-1.5">{r.title || '—'}</td>
                      <td className="px-2 py-1.5 capitalize">{r.status}</td>
                      <td className="px-2 py-1.5">
                        {r.status === 'created' ? 'Saved as draft' : r.reason || (r.errors ? r.errors.join('; ') : '')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Button size="sm" variant="outline" onClick={() => { setResults(null); setRows([]); setHeaders([]); setFileName(''); }}>
              Import another file
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
