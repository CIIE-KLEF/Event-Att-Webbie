import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../../lib/api';
import { downloadWorkbook } from '../../lib/excel';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { SkeletonList } from '../common/Skeleton';
import { detectColumns, IMPORT_FIELDS, IMPORT_FIELD_LABELS, type ImportField } from '@shared/mentorImport';
import { ELIGIBLE_BATCHES } from '@shared/mentor';

// Excel/CSV mentor-mapping import, opened from Mentor Management. The file is
// read in the browser; the Worker plans and applies it (primary administrator only).

const MAX_ROWS = 5000;
const BASE = '/api/admin/mentor/mappings/import';

type Mode = 'add' | 'update' | 'replace';
type Step = 'file' | 'review' | 'done';
type View = 'import' | 'history';

interface RowIn {
  row: number;
  studentId: string;
  studentName: string;
  batch: string;
  section: string;
  team: string;
  mentorName: string;
  mentorEmail: string;
  mentorEmpId: string;
}

interface PlannedRow {
  row: number;
  status: string;
  message: string;
  registrationId: string;
  studentName: string;
  batch: string | null;
  mentorName: string;
  warning?: string;
}

interface Summary {
  totalRecords: number;
  mapped: number;
  updated: number;
  unchanged: number;
  pendingRegistrations: number;
  unmatchedMentors: number;
  duplicates: number;
  removed: number;
  failed: number;
  byBatch: Record<string, { mapped: number; updated: number; unchanged: number; pending: number }>;
}

interface PlanResponse {
  summary: Summary;
  rows: PlannedRow[];
  writes: { creates: number; reassigns: number; removals: number; pending: number };
}

interface ApplyResponse {
  runId: string;
  summary: Summary;
  // Null when the server returns a stored run for a repeated client key (a retry after a timeout).
  applied: { created: number; reassigned: number; removed: number; pending: number } | null;
  replayed?: boolean;
  failedRows: Array<{ row: number; registrationId: string; studentName: string; status: string; message: string }>;
}

interface RunRow {
  id: string;
  created_at: string;
  file_name: string | null;
  mode: Mode;
  replace_batches: string[];
  summary: Summary;
  rolled_back_at: string | null;
}

const STATUS_LABEL: Record<string, string> = {
  new: 'New mapping',
  reassign: 'Reassign',
  unchanged: 'Unchanged',
  kept: 'Kept (add mode)',
  pending: 'Pending registration',
  duplicate: 'Duplicate',
  removed: 'Removed (replace)',
  'unmatched-mentor': 'Unmatched mentor',
  'ambiguous-mentor': 'Ambiguous mentor',
  invalid: 'Invalid',
  conflict: 'Conflict'
};
const FAILED = new Set(['unmatched-mentor', 'ambiguous-mentor', 'invalid', 'conflict']);
const SAFE_EXPORT = /^[=+\-@]/;

/** Keeps exported spreadsheets free of live formulas. */
function safeCell(value: unknown): string | number {
  if (typeof value === 'number') return value;
  const text = value === null || value === undefined ? '' : String(value);
  return SAFE_EXPORT.test(text) ? `'${text}` : text;
}

export function MentorImportWizard({ onApplied }: { onApplied: () => void }) {
  const queryClient = useQueryClient();
  const [view, setView] = useState<View>('import');
  const [step, setStep] = useState<Step>('file');
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<string[]>([]);
  const [sheetName, setSheetName] = useState('');
  const [workbook, setWorkbook] = useState<Record<string, unknown[][]> | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<ImportField, string | null>>(() => detectColumns([]));
  const [mode, setMode] = useState<Mode>('update');
  const [replaceBatches, setReplaceBatches] = useState<string[]>([]);
  const [edits, setEdits] = useState<Record<number, Partial<RowIn>>>({});
  const [editingRow, setEditingRow] = useState<number | null>(null);
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [planFilter, setPlanFilter] = useState<'attention' | 'all' | string>('attention');
  const [confirmed, setConfirmed] = useState(false);
  const [result, setResult] = useState<ApplyResponse | null>(null);
  const [busyParse, setBusyParse] = useState(false);

  // Rows from the selected sheet, mapped to the import fields, with inline fixes applied.
  const rows = useMemo<RowIn[]>(() => {
    if (!workbook || !sheetName) return [];
    const data = workbook[sheetName] || [];
    const index = (field: ImportField) => (mapping[field] ? headers.indexOf(mapping[field] as string) : -1);
    const at = (r: unknown[], i: number) => (i >= 0 ? String(r[i] ?? '').trim() : '');
    const out: RowIn[] = [];
    data.slice(1).forEach((r, i) => {
      if (!Array.isArray(r) || r.every((c) => String(c ?? '').trim() === '')) return;
      const rowNumber = i + 2;
      const base: RowIn = {
        row: rowNumber,
        studentId: at(r, index('studentId')),
        studentName: at(r, index('studentName')),
        batch: at(r, index('batch')),
        section: at(r, index('section')),
        team: at(r, index('team')),
        mentorName: at(r, index('mentorName')),
        mentorEmail: at(r, index('mentorEmail')),
        mentorEmpId: at(r, index('mentorEmpId'))
      };
      out.push({ ...base, ...(edits[rowNumber] || {}) });
    });
    return out;
  }, [workbook, sheetName, headers, mapping, edits]);

  const planMutation = useMutation({
    mutationFn: () =>
      request<PlanResponse>(`${BASE}/plan`, {
        method: 'POST',
        body: JSON.stringify({ fileName, mode, replaceBatches, rows })
      }),
    onSuccess: (res) => {
      setPlan(res);
      setConfirmed(false);
    },
    onError: (err: unknown) => toast.error(err instanceof ApiRequestError ? err.message : 'Could not check the file.')
  });

  // One key per import attempt: a retry after a timeout sends the same key, so the server cannot apply twice.
  const clientKeyRef = useRef<string>(crypto.randomUUID());
  const applyMutation = useMutation({
    mutationFn: () =>
      request<ApplyResponse>(`${BASE}/apply`, {
        method: 'POST',
        body: JSON.stringify({ fileName, mode, replaceBatches, rows, confirm: true, clientKey: clientKeyRef.current })
      }),
    onSuccess: (res) => {
      setResult(res);
      setStep('done');
      toast.success(res.replayed ? 'This import was already applied.' : `Import applied: ${res.applied?.created ?? 0} created, ${res.applied?.reassigned ?? 0} reassigned.`);
      clientKeyRef.current = crypto.randomUUID();
      queryClient.invalidateQueries({ queryKey: ['mentor-mappings'] });
      queryClient.invalidateQueries({ queryKey: ['mentor-import-runs'] });
      onApplied();
    },
    onError: (err: unknown) => toast.error(err instanceof ApiRequestError ? err.message : 'The import failed. Nothing was changed.')
  });

  const historyQuery = useQuery({
    queryKey: ['mentor-import-runs'],
    queryFn: () => request<{ runs: RunRow[] }>(`${BASE}/runs`),
    enabled: view === 'history'
  });

  const rollbackMutation = useMutation({
    mutationFn: (id: string) => request<{ result: { restored: number; skipped: number } }>(`${BASE}/runs/${id}/rollback`, { method: 'POST' }),
    onSuccess: (res) => {
      toast.success(`Rolled back: ${res.result.restored} restored, ${res.result.skipped} skipped because they changed later.`);
      queryClient.invalidateQueries({ queryKey: ['mentor-import-runs'] });
      queryClient.invalidateQueries({ queryKey: ['mentor-mappings'] });
      onApplied();
    },
    onError: (err: unknown) => toast.error(err instanceof ApiRequestError ? err.message : 'Rollback failed.')
  });

  async function onPickFile(file: File) {
    if (file.size > 5 * 1024 * 1024) {
      toast.error('The file is larger than 5 MB. Split it into smaller files.');
      return;
    }
    setBusyParse(true);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellFormula: false, cellHTML: false });
      const book: Record<string, unknown[][]> = {};
      for (const name of wb.SheetNames) {
        book[name] = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '', raw: true, blankrows: false });
      }
      const names = wb.SheetNames.filter((n) => (book[n] || []).length > 0);
      if (names.length === 0) {
        toast.error('The file has no data.');
        return;
      }
      const first = names[0];
      const head = (book[first][0] || []).map((h) => String(h ?? '').trim());
      setFileName(file.name);
      setWorkbook(book);
      setSheets(names);
      setSheetName(first);
      setHeaders(head);
      setMapping(detectColumns(head));
      setEdits({});
      setPlan(null);
      setResult(null);
    } catch {
      toast.error('Could not read the file. Use .xlsx, .xls or .csv.');
    } finally {
      setBusyParse(false);
    }
  }

  function chooseSheet(name: string) {
    setSheetName(name);
    const head = ((workbook?.[name] || [])[0] || []).map((h) => String(h ?? '').trim());
    setHeaders(head);
    setMapping(detectColumns(head));
    setEdits({});
    setPlan(null);
  }

  function downloadTemplate() {
    void downloadWorkbook('mentor_mapping_template.xlsx', 'Mentor mapping', [
      {
        'Student Registration ID': '2300032994',
        'Student Name': 'Example Student',
        'Academic Batch': 'Y23',
        Section: 'A',
        'Team Name': 'Team Alpha',
        'Mentor Name': 'Dr. Example Mentor',
        'Mentor Email': 'mentor@kluniversity.in',
        'Mentor Faculty ID': ''
      }
    ]);
  }

  function runCheck() {
    if (rows.length === 0) {
      toast.error('No rows to check.');
      return;
    }
    if (rows.length > MAX_ROWS) {
      toast.error(`Import at most ${MAX_ROWS.toLocaleString()} rows at a time. This file has ${rows.length.toLocaleString()}.`);
      return;
    }
    if (mode === 'replace' && replaceBatches.length === 0) {
      toast.error('Choose at least one batch to replace.');
      return;
    }
    setStep('review');
    planMutation.mutate();
  }

  const requiredMissing = !mapping.studentId || (!mapping.mentorEmail && !mapping.mentorEmpId && !mapping.mentorName);
  const visibleRows = (plan?.rows || []).filter((r) =>
    planFilter === 'all' ? true : planFilter === 'attention' ? FAILED.has(r.status) || r.status === 'duplicate' : r.status === planFilter
  );
  const busy = planMutation.isPending || applyMutation.isPending;

  function exportFailed(list: PlannedRow[]) {
    const data = list.map((r) => ({
      Row: r.row,
      'Registration ID': safeCell(r.registrationId),
      'Student name': safeCell(r.studentName),
      Status: STATUS_LABEL[r.status] || r.status,
      Problem: safeCell(r.message),
      'Mentor (as given)': safeCell(r.mentorName)
    }));
    void downloadWorkbook(`mentor_import_failed_rows_${new Date().toISOString().slice(0, 10)}.xlsx`, 'Failed rows', data);
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2" role="tablist" aria-label="Import views">
        <Button size="sm" variant={view === 'import' ? 'primary' : 'outline'} onClick={() => setView('import')} aria-selected={view === 'import'}>Import</Button>
        <Button size="sm" variant={view === 'history' ? 'primary' : 'outline'} onClick={() => setView('history')} aria-selected={view === 'history'}>History and rollback</Button>
      </div>

      {view === 'history' && (
        <div className="space-y-2">
          {historyQuery.isLoading ? (
            <SkeletonList count={2} />
          ) : (historyQuery.data?.runs || []).length === 0 ? (
            <p className="text-[13px] text-muted-foreground">No imports yet.</p>
          ) : (
            <div className="max-h-96 overflow-auto border border-line">
              <table className="w-full min-w-[640px] text-left text-[12px]">
                <thead className="bg-muted/50 text-[11px] text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">When (IST)</th>
                    <th className="px-3 py-2">File</th>
                    <th className="px-3 py-2">Mode</th>
                    <th className="px-3 py-2">Applied</th>
                    <th className="px-3 py-2">Failed</th>
                    <th className="px-3 py-2"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {historyQuery.data!.runs.map((run) => (
                    <tr key={run.id}>
                      <td className="px-3 py-2">{new Date(run.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
                      <td className="px-3 py-2">{run.file_name || '—'}</td>
                      <td className="px-3 py-2">{run.mode}{run.replace_batches.length ? ` (${run.replace_batches.join(', ')})` : ''}</td>
                      <td className="px-3 py-2">{run.summary.mapped + run.summary.updated} mapped, {run.summary.pendingRegistrations} pending</td>
                      <td className="px-3 py-2">{run.summary.failed}</td>
                      <td className="px-3 py-2 text-right">
                        {run.rolled_back_at ? (
                          <Badge variant="default">Rolled back</Badge>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={rollbackMutation.isPending}
                            onClick={() => {
                              if (window.confirm('Undo this import? Only mappings still unchanged since the import are reverted.')) rollbackMutation.mutate(run.id);
                            }}
                          >
                            Roll back
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {view === 'import' && step === 'file' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 border border-line px-3 py-2 text-[13px] hover:bg-muted">
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void onPickFile(f);
                  e.target.value = '';
                }}
              />
              {busyParse ? 'Reading file…' : 'Choose Excel or CSV file'}
            </label>
            <Button size="sm" variant="ghost" onClick={downloadTemplate}>Download Excel template</Button>
            {fileName && <span className="text-[12.5px] text-muted-foreground">{fileName}</span>}
          </div>

          {workbook && (
            <div className="space-y-3 border border-line p-3">
              {sheets.length > 1 && (
                <label className="block text-[12.5px] font-medium">
                  Worksheet
                  <select value={sheetName} onChange={(e) => chooseSheet(e.target.value)} className="ml-2 border border-line bg-background px-2 py-1 text-[13px]">
                    {sheets.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>
              )}
              <div>
                <p className="text-[13px] font-semibold">Column mapping</p>
                <p className="text-[12px] text-muted-foreground">We matched columns by their names. Change any that are wrong.</p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {IMPORT_FIELDS.map((field) => (
                  <label key={field} className="space-y-1 text-[12px] font-medium text-muted-foreground">
                    {IMPORT_FIELD_LABELS[field]}
                    <select
                      value={mapping[field] || ''}
                      onChange={(e) => setMapping((m) => ({ ...m, [field]: e.target.value || null }))}
                      className="w-full border border-line bg-background px-2 py-1.5 text-[13px] text-foreground"
                    >
                      <option value="">Not in file</option>
                      {headers.filter(Boolean).map((h) => (
                        <option key={h} value={h}>{h}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <p className="text-[12px] text-muted-foreground">
                {rows.length.toLocaleString()} data rows in “{sheetName}”. A mentor can be matched by email, faculty ID or an unambiguous name.
              </p>
              {requiredMissing && (
                <p role="alert" className="text-[12.5px] text-danger">Choose a column for the registration ID and one for the mentor (email, faculty ID or name).</p>
              )}
              <div className="flex gap-2">
                <Button size="sm" disabled={requiredMissing || rows.length === 0 || busyParse} onClick={runCheck}>Check file</Button>
              </div>
            </div>
          )}
        </div>
      )}

      {view === 'import' && step === 'review' && (
        <div className="space-y-4">
          <fieldset className="space-y-2 border border-line p-3">
            <legend className="px-1 text-[13px] font-semibold">What should happen to existing mappings?</legend>
            {(
              [
                ['add', 'Add new mappings only. Existing mentors are kept.'],
                ['update', 'Update mappings. Students in the file are reassigned to the mentor in the file.'],
                ['replace', 'Replace mappings for the selected batches. Students in those batches who are missing from the file are ended.']
              ] as Array<[Mode, string]>
            ).map(([value, label]) => (
              <label key={value} className="flex items-start gap-2 text-[13px]">
                <input type="radio" name="mode" checked={mode === value} onChange={() => setMode(value)} className="mt-1" />
                <span>{label}</span>
              </label>
            ))}
            {mode === 'replace' && (
              <div className="flex flex-wrap gap-3 pl-6 text-[13px]" role="group" aria-label="Batches to replace">
                {ELIGIBLE_BATCHES.map((b) => (
                  <label key={b} className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={replaceBatches.includes(b)}
                      onChange={(e) => setReplaceBatches((prev) => (e.target.checked ? [...prev, b] : prev.filter((x) => x !== b)))}
                    />
                    {b}
                  </label>
                ))}
              </div>
            )}
            <div>
              <Button size="sm" variant="outline" disabled={busy} onClick={runCheck}>Re-check with these settings</Button>
            </div>
          </fieldset>

          {planMutation.isPending && !plan && <SkeletonList count={3} />}

          {plan && (
            <>
              <section aria-label="Import summary" className="grid grid-cols-2 gap-2 text-[12.5px] sm:grid-cols-4 lg:grid-cols-6">
                {[
                  ['Records', plan.summary.totalRecords],
                  ['Mapped', plan.summary.mapped],
                  ['Updated', plan.summary.updated],
                  ['Unchanged', plan.summary.unchanged],
                  ['Pending registration', plan.summary.pendingRegistrations],
                  ['Unmatched mentors', plan.summary.unmatchedMentors],
                  ['Duplicates', plan.summary.duplicates],
                  ['Failed', plan.summary.failed],
                  ['Removed', plan.summary.removed]
                ].map(([label, value]) => (
                  <div key={String(label)} className="border border-line p-2">
                    <p className="text-[18px] font-semibold tabular-nums">{value}</p>
                    <p className="text-muted-foreground">{label}</p>
                  </div>
                ))}
              </section>

              <table className="w-full max-w-md text-left text-[12px]">
                <caption className="pb-1 text-left text-[12px] font-medium">By batch</caption>
                <thead className="text-muted-foreground">
                  <tr><th className="py-1">Batch</th><th>Mapped</th><th>Updated</th><th>Unchanged</th><th>Pending</th></tr>
                </thead>
                <tbody>
                  {ELIGIBLE_BATCHES.map((b) => {
                    const s = plan.summary.byBatch[b];
                    return (
                      <tr key={b} className="border-t border-line">
                        <td className="py-1 font-medium">{b}</td>
                        <td>{s.mapped}</td><td>{s.updated}</td><td>{s.unchanged}</td><td>{s.pending}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <div className="flex flex-wrap items-center gap-2">
                <label className="text-[12.5px]">
                  Show
                  <select value={planFilter} onChange={(e) => setPlanFilter(e.target.value)} className="ml-2 border border-line bg-background px-2 py-1 text-[12.5px]">
                    <option value="attention">Needs attention</option>
                    <option value="all">All rows</option>
                    {Object.keys(STATUS_LABEL).map((s) => (
                      <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                    ))}
                  </select>
                </label>
                {plan.summary.failed > 0 && (
                  <Button size="sm" variant="outline" onClick={() => exportFailed(plan.rows.filter((r) => FAILED.has(r.status)))}>
                    Download failed rows (Excel)
                  </Button>
                )}
              </div>

              <div className="max-h-96 overflow-auto border border-line">
                <table className="w-full min-w-[760px] text-left text-[12px]">
                  <thead className="sticky top-0 bg-muted/60 text-[11px] text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1.5">Row</th>
                      <th className="px-2 py-1.5">Registration ID</th>
                      <th className="px-2 py-1.5">Student</th>
                      <th className="px-2 py-1.5">Batch</th>
                      <th className="px-2 py-1.5">Mentor</th>
                      <th className="px-2 py-1.5">Status</th>
                      <th className="px-2 py-1.5">Detail</th>
                      <th className="px-2 py-1.5"><span className="sr-only">Fix</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {visibleRows.slice(0, 300).map((r) => {
                      const failed = FAILED.has(r.status);
                      const source = rows.find((x) => x.row === r.row);
                      return (
                        <tr key={`${r.row}-${r.registrationId}-${r.status}`} className={failed ? 'bg-danger-soft' : ''}>
                          <td className="px-2 py-1.5">{r.row || '—'}</td>
                          <td className="px-2 py-1.5">{r.registrationId}</td>
                          <td className="px-2 py-1.5">{r.studentName || '—'}</td>
                          <td className="px-2 py-1.5">{r.batch || '—'}</td>
                          <td className="px-2 py-1.5">{r.mentorName || '—'}</td>
                          <td className="px-2 py-1.5"><Badge variant={failed ? 'destructive' : 'default'}>{STATUS_LABEL[r.status] || r.status}</Badge></td>
                          <td className="px-2 py-1.5 text-muted-foreground">
                            {r.message}
                            {r.warning && <span className="block text-[11px] text-warning">{r.warning}</span>}
                          </td>
                          <td className="px-2 py-1.5">
                            {failed && source && (
                              <Button size="sm" variant="ghost" onClick={() => setEditingRow(editingRow === r.row ? null : r.row)}>
                                {editingRow === r.row ? 'Close' : 'Fix'}
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {editingRow !== null && (() => {
                const src = rows.find((x) => x.row === editingRow);
                if (!src) return null;
                const patch = (key: keyof RowIn, value: string) =>
                  setEdits((prev) => ({ ...prev, [editingRow]: { ...prev[editingRow], [key]: value } }));
                return (
                  <div className="grid gap-2 border border-line p-3 sm:grid-cols-3">
                    <p className="sm:col-span-3 text-[12.5px] font-medium">Correct row {editingRow}, then re-check</p>
                    {(['studentId', 'mentorEmail', 'mentorName'] as const).map((key) => (
                      <label key={key} className="space-y-1 text-[12px] text-muted-foreground">
                        {key === 'studentId' ? 'Registration ID' : key === 'mentorEmail' ? 'Mentor email' : 'Mentor name'}
                        <input
                          value={src[key]}
                          onChange={(e) => patch(key, e.target.value)}
                          className="w-full border border-line bg-background px-2 py-1.5 text-[13px] text-foreground"
                        />
                      </label>
                    ))}
                    <div className="sm:col-span-3">
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => { setEditingRow(null); runCheck(); }}>Save and re-check</Button>
                    </div>
                  </div>
                );
              })()}

              <label className="flex items-start gap-2 border border-line p-3 text-[13px]">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-1" />
                <span>
                  I have reviewed these changes. Apply {plan.writes.creates + plan.writes.reassigns + plan.writes.pending + plan.writes.removals} change(s):
                  {' '}{plan.writes.creates} new, {plan.writes.reassigns} reassigned, {plan.writes.removals} ended, {plan.writes.pending} pending. Rows that failed are skipped.
                  Reassigned mentors lose access as soon as this is applied.
                </span>
              </label>

              {applyMutation.isPending && (
                <div role="status" className="space-y-1 text-[12.5px]">
                  <div className="h-2 w-full overflow-hidden bg-muted"><div className="h-full w-1/3 animate-pulse bg-primary-600" /></div>
                  <p>Applying {rows.length.toLocaleString()} rows in one transaction. Large files can take a moment.</p>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={!confirmed || busy || (plan.writes.creates + plan.writes.reassigns + plan.writes.pending + plan.writes.removals) === 0}
                  onClick={() => applyMutation.mutate()}
                >
                  {applyMutation.isPending ? 'Applying…' : 'Apply import'}
                </Button>
                <Button variant="ghost" disabled={busy} onClick={() => { setStep('file'); setPlan(null); }}>Back</Button>
              </div>
            </>
          )}
        </div>
      )}

      {view === 'import' && step === 'done' && result && (
        <div className="space-y-3 text-[13px]">
          <p className="font-semibold">Import applied (run {result.runId.slice(0, 8)}).</p>
          {result.applied ? (
            <p>
              {result.applied.created} created, {result.applied.reassigned} reassigned, {result.applied.removed} ended,{' '}
              {result.applied.pending} pending registration. {result.summary.failed} rows were skipped.
            </p>
          ) : (
            <p>This import had already been applied. The retry changed nothing.</p>
          )}
          {result.failedRows.length > 0 && (
            <Button size="sm" variant="outline" onClick={() => exportFailed(result.failedRows.map((r) => ({ ...r, batch: null, mentorName: '', warning: undefined })) as PlannedRow[])}>
              Download failed rows (Excel)
            </Button>
          )}
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => { setStep('file'); setWorkbook(null); setPlan(null); setResult(null); setFileName(''); }}>Import another file</Button>
          </div>
        </div>
      )}
    </div>
  );
}

export default MentorImportWizard;
