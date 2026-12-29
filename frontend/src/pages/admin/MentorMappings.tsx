import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../../lib/api';
import { downloadWorkbook, downloadCsv } from '../../lib/excel';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { SkeletonList } from '../../components/common/Skeleton';
import { Overlay, Pagination, Select, StatCard } from '../../components/mentor/MentorBits';
import { ELIGIBLE_BATCHES } from '@shared/mentor';

interface MappingStudent {
  id: string;
  name: string;
  registrationId: string;
  batch: string;
  dept: string;
  email: string;
  status: string;
  mentorId: string | null;
  mentorName: string | null;
  assignedAt: string | null;
}

interface MappingMentor {
  id: string;
  name: string;
  displayName: string;
  email: string | null;
  empId: string | null;
  dept: string | null;
  designation: string | null;
  assignedCount: number;
}

interface MappingHistoryRow {
  id: string;
  active: boolean;
  studentName: string;
  mentorName: string;
  action: string;
  byName: string;
  assignedAt: string;
  unassignedAt: string | null;
  note: string;
}

interface MappingsResponse {
  students: MappingStudent[];
  mentors: MappingMentor[];
  counts: { eligible: number; mapped: number; unmapped: number; Y23: number; Y24: number; Y25: number };
  history: MappingHistoryRow[];
}

interface ImportRow {
  row: number;
  studentId: string;
  mentorEmail: string;
  mentorEmpId?: string;
}

interface ImportPreview {
  fileName: string;
  rows: ImportRow[];
  invalid: Array<{ row: number; message: string }>;
}

const normHeader = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const REG_HEADERS = ['studentid', 'registrationid', 'regid', 'registrationnumber', 'studentregistrationid', 'studentregid', 'rollnumber', 'rollno'];
const MENTOR_EMAIL_HEADERS = ['mentoremail', 'mentor', 'mentoremailaddress', 'mentoremailid', 'facultyemail', 'mentorid'];
const MENTOR_EMP_HEADERS = ['mentorempid', 'mentoremployeeid', 'employeeid', 'empid'];

export function MentorMappings() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [batch, setBatch] = useState('all');
  const [mapFilter, setMapFilter] = useState<'all' | 'mapped' | 'unmapped'>('all');
  const [mentorFilter, setMentorFilter] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assignMentor, setAssignMentor] = useState('');
  const [reassignStudent, setReassignStudent] = useState<MappingStudent | null>(null);
  const [reassignMentor, setReassignMentor] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [importResult, setImportResult] = useState<{
    assigned: number;
    reassigned: number;
    skipped: number;
    errors: Array<{ studentId: string; message: string }>;
    rejectedRows: Array<{ row: number; studentId: string; message: string }>;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const PAGE_SIZE = 15;

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['mentor-mappings'],
    queryFn: () => request<MappingsResponse>('/api/admin/mentor/mappings')
  });

  const students = data?.students || [];
  const mentors = data?.mentors || [];

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return students.filter((s) => {
      if (batch !== 'all' && s.batch !== batch) return false;
      if (mapFilter === 'mapped' && !s.mentorId) return false;
      if (mapFilter === 'unmapped' && s.mentorId) return false;
      if (mentorFilter && s.mentorId !== mentorFilter) return false;
      if (!term) return true;
      return [s.name, s.registrationId, s.batch, s.dept, s.mentorName || '']
        .join(' ')
        .toLowerCase()
        .includes(term);
    });
  }, [students, search, batch, mapFilter, mentorFilter]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages);
  const visible = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['mentor-mappings'] });
    qc.invalidateQueries({ queryKey: ['mentor-analytics'] });
  };

  const assignMutation = useMutation({
    mutationFn: (input: { mentorId: string; studentIds: string[] }) =>
      request<{ success: boolean; assigned: number; reassigned: number; skipped: number; errors: Array<{ studentId: string; message: string }> }>(
        '/api/admin/mentor/mappings/assign',
        { method: 'POST', body: JSON.stringify(input) }
      ),
    onSuccess: (res) => {
      const parts = [`${res.assigned} assigned`, `${res.reassigned} reassigned`, `${res.skipped} unchanged`];
      toast.success(parts.join(', ') + '.');
      if (res.errors.length > 0) {
        toast.error(`${res.errors.length} rows could not be saved: ${res.errors[0].message}`);
      }
      setSelected(new Set());
      setReassignStudent(null);
      setReassignMentor('');
      invalidate();
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not save the mapping.');
    }
  });

  const removeMutation = useMutation({
    mutationFn: (studentId: string) =>
      request(`/api/admin/mentor/mappings/${studentId}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Mapping removed. The previous mentor can no longer see this student.');
      invalidate();
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not remove the mapping.');
    }
  });

  const importMutation = useMutation({
    mutationFn: async (rows: ImportRow[]) => {
      const totals = {
        assigned: 0,
        reassigned: 0,
        skipped: 0,
        errors: [] as Array<{ studentId: string; message: string }>,
        rejectedRows: [] as Array<{ row: number; studentId: string; message: string }>
      };
      for (let i = 0; i < rows.length; i += 100) {
        const chunk = rows.slice(i, i + 100);
        const res = await request<{
          assigned: number;
          reassigned: number;
          skipped: number;
          errors: Array<{ studentId: string; message: string }>;
          rejectedRows: Array<{ row: number; studentId: string; message: string }>;
        }>('/api/admin/mentor/mappings/import', {
          method: 'POST',
          body: JSON.stringify({ rows: chunk.map(({ studentId, mentorEmail, mentorEmpId }) => ({ studentId, mentorEmail, mentorEmpId })) })
        });
        totals.assigned += res.assigned;
        totals.reassigned += res.reassigned;
        totals.skipped += res.skipped;
        totals.errors.push(...res.errors);
        totals.rejectedRows.push(...res.rejectedRows.map((r) => ({ ...r, row: r.row + i })));
      }
      return totals;
    },
    onSuccess: (res) => {
      setImportResult(res);
      setPreview(null);
      if (res.assigned + res.reassigned > 0) {
        toast.success(`${res.assigned} assigned, ${res.reassigned} reassigned.`);
      }
      if (res.rejectedRows.length + res.errors.length > 0) {
        toast.error(`${res.rejectedRows.length + res.errors.length} rows had a problem. See the import results.`);
      }
      invalidate();
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'The import failed.');
    }
  });

  const [exportBusy, setExportBusy] = useState<'excel' | 'csv' | null>(null);
  async function exportMappings(format: 'excel' | 'csv') {
    setExportBusy(format);
    try {
      const res = await request<{ rows: Array<Record<string, unknown>> }>('/api/admin/mentor/mappings/export');
      if (res.rows.length === 0) {
        toast.info('No active mappings to export.');
        return;
      }
      const date = new Date().toISOString().slice(0, 10);
      if (format === 'excel') await downloadWorkbook(`mentor_mappings_${date}.xlsx`, 'Mentor mappings', res.rows);
      else downloadCsv(`mentor_mappings_${date}.csv`, res.rows);
      toast.success(`Downloaded ${res.rows.length} mappings.`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not export mappings.');
    } finally {
      setExportBusy(null);
    }
  }

  async function onPickFile(file: File) {
    try {
      const XLSX = await import('xlsx');
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      if (rawRows.length === 0) {
        toast.error('The file has no data rows.');
        return;
      }
      const headerMap = new Map<string, string>();
      for (const key of Object.keys(rawRows[0])) headerMap.set(normHeader(key), key);
      const findCol = (candidates: string[]) => {
        for (const c of candidates) {
          const key = headerMap.get(c);
          if (key) return key;
        }
        return null;
      };
      const regCol = findCol(REG_HEADERS);
      const emailCol = findCol(MENTOR_EMAIL_HEADERS);
      const empCol = findCol(MENTOR_EMP_HEADERS);
      if (!regCol || !emailCol) {
        toast.error('The file needs a column for student registration ID and a column for mentor email.');
        return;
      }
      const rows: ImportRow[] = [];
      const invalid: Array<{ row: number; message: string }> = [];
      rawRows.forEach((raw, index) => {
        const row = index + 2; // header is row 1
        const studentId = String(raw[regCol] ?? '').trim();
        const mentorEmail = String(raw[emailCol] ?? '').trim().toLowerCase();
        const mentorEmpId = empCol ? String(raw[empCol] ?? '').trim() : '';
        if (!studentId) {
          invalid.push({ row, message: 'Student registration ID is missing.' });
          return;
        }
        if (!mentorEmail && !mentorEmpId) {
          invalid.push({ row, message: `Mentor email is missing for ${studentId}.` });
          return;
        }
        if (mentorEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mentorEmail)) {
          invalid.push({ row, message: `Mentor email is not valid for ${studentId}.` });
          return;
        }
        rows.push({ row, studentId, mentorEmail, mentorEmpId: mentorEmpId || undefined });
      });
      if (rows.length === 0) {
        toast.error('No valid rows were found in the file.');
        return;
      }
      setImportResult(null);
      setPreview({ fileName: file.name, rows, invalid });
    } catch {
      toast.error('Could not read the file. Use a CSV or Excel file.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  function downloadTemplate() {
    downloadCsv('mentor_mapping_template.csv', [
      { 'Student Registration ID': '2300032994', 'Mentor Email': 'mentor@kluniversity.in' }
    ]);
  }

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleVisible() {
    setSelected((prev) => {
      const next = new Set(prev);
      const allSelected = visible.every((s) => next.has(s.id));
      visible.forEach((s) => {
        if (allSelected) next.delete(s.id);
        else next.add(s.id);
      });
      return next;
    });
  }

  if (isError) {
    const forbidden = error instanceof ApiRequestError && error.status === 403;
    return (
      <Card>
        <CardContent className="py-10 text-center">
          <p className="font-display text-lg">{forbidden ? 'You do not have access' : 'Could not load mentor mappings'}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {forbidden
              ? 'Mentor mapping is available only to the primary administrator.'
              : error instanceof ApiRequestError
                ? error.message
                : 'Try again in a moment.'}
          </p>
          {!forbidden && <Button size="sm" variant="outline" className="mt-4" onClick={() => refetch()}>Try again</Button>}
        </CardContent>
      </Card>
    );
  }

  const selectedStudents = students.filter((s) => selected.has(s.id));
  const reassignPreview = selectedStudents.filter((s) => s.mentorId && s.mentorId !== assignMentor);

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <p className="text-[12px] font-semibold text-accent-600">Administration</p>
        <h1 className="mt-2 page-title">Mentor mapping</h1>
        <p className="page-sub">
          Assign Y23, Y24 and Y25 students to existing faculty mentors. Each student has one active primary mentor.
          Old mappings stay in history, and a reassigned student is removed from the old mentor's view at once.
        </p>
      </header>

      {isLoading || !data ? (
        <SkeletonList count={5} />
      ) : (
        <>
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <StatCard label="Eligible students" value={data.counts.eligible} hint="Y23, Y24 and Y25" />
            <StatCard label="Mapped" value={data.counts.mapped} tone="success" onClick={() => { setMapFilter('mapped'); setPage(1); }} />
            <StatCard label="Unmapped" value={data.counts.unmapped} tone="warning" onClick={() => { setMapFilter('unmapped'); setPage(1); }} />
            <StatCard label="Y23" value={data.counts.Y23} />
            <StatCard label="Y24 / Y25" value={`${data.counts.Y24} / ${data.counts.Y25}`} />
          </section>

          <Card>
            <CardHeader>
              <CardTitle>Mentors and assigned student counts</CardTitle>
              <CardDescription>Click a mentor card to filter the student list.</CardDescription>
            </CardHeader>
            <CardContent>
              {mentors.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">No active faculty accounts exist yet. Create a faculty account first.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {mentors.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setMentorFilter(mentorFilter === m.id ? '' : m.id);
                        setPage(1);
                      }}
                      className={`border px-3 py-2.5 text-left transition-colors hover:bg-muted/40 ${
                        mentorFilter === m.id ? 'border-primary-600 bg-primary-50' : 'border-line bg-card'
                      }`}
                    >
                      <p className="text-[13px] font-semibold">{m.displayName}</p>
                      <p className="truncate text-[11.5px] text-muted-foreground">
                        {m.email || 'No email'} · {m.dept || 'Department not set'}
                      </p>
                      <p className="mt-1 text-[12px]">
                        <span className="font-semibold">{m.assignedCount}</span>{' '}
                        {m.assignedCount === 1 ? 'student assigned' : 'students assigned'}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Assign students</CardTitle>
              <CardDescription>Select students below, then choose a mentor. Existing mappings to a new mentor are reassignments.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="sm:col-span-2">
                  <label htmlFor="mapping-search" className="label">Search students</label>
                  <Input
                    id="mapping-search"
                    value={search}
                    onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                    placeholder="Name, registration ID, batch or mentor"
                  />
                </div>
                <Select label="Batch" id="mapping-batch" value={batch} onChange={(v) => { setBatch(v); setPage(1); }}>
                  <option value="all">All batches</option>
                  {ELIGIBLE_BATCHES.map((b) => <option key={b} value={b}>{b}</option>)}
                </Select>
                <Select label="Mapping status" id="mapping-status" value={mapFilter} onChange={(v) => { setMapFilter(v as 'all' | 'mapped' | 'unmapped'); setPage(1); }}>
                  <option value="all">All students</option>
                  <option value="mapped">Mapped</option>
                  <option value="unmapped">Unmapped</option>
                </Select>
                <Select label="Mentor" id="mapping-mentor-filter" value={mentorFilter} onChange={(v) => { setMentorFilter(v); setPage(1); }}>
                  <option value="">Any mentor</option>
                  {mentors.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                </Select>
              </div>

              <div className="flex flex-wrap items-end gap-2 border border-line bg-muted/20 p-3">
                <Select label="Assign selected to" id="mapping-assign-mentor" value={assignMentor} onChange={setAssignMentor}>
                  <option value="">Choose a faculty mentor</option>
                  {mentors.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                </Select>
                <Button
                  disabled={!assignMentor || selected.size === 0 || assignMutation.isPending}
                  onClick={() => {
                    const msg =
                      reassignPreview.length > 0
                        ? `Assign ${selected.size} students to the selected mentor? ${reassignPreview.length} students will be reassigned from their current mentor.`
                        : `Assign ${selected.size} students to the selected mentor?`;
                    if (window.confirm(msg)) {
                      assignMutation.mutate({ mentorId: assignMentor, studentIds: [...selected] });
                    }
                  }}
                >
                  {assignMutation.isPending ? 'Saving…' : `Assign selected (${selected.size})`}
                </Button>
                <Button variant="ghost" size="sm" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>
                  Clear selection
                </Button>
                {selected.size > 0 && (
                  <span className="text-[12px] text-muted-foreground">
                    {selected.size} selected{reassignPreview.length > 0 ? ` · ${reassignPreview.length} will be reassigned` : ''}
                  </span>
                )}
              </div>

              {filtered.length === 0 ? (
                <p className="py-6 text-center text-[13px] text-muted-foreground">No students match this view.</p>
              ) : (
                <div className="overflow-x-auto border border-line">
                  <table className="w-full min-w-[820px] text-left text-[12.5px]">
                    <thead className="bg-muted/50 text-[11.5px] text-muted-foreground">
                      <tr>
                        <th className="px-2 py-2">
                          <input
                            type="checkbox"
                            aria-label="Select all visible students"
                            checked={visible.length > 0 && visible.every((s) => selected.has(s.id))}
                            onChange={toggleVisible}
                          />
                        </th>
                        <th className="px-3 py-2">Student</th>
                        <th className="px-3 py-2">Registration ID</th>
                        <th className="px-3 py-2">Batch</th>
                        <th className="px-3 py-2">Department</th>
                        <th className="px-3 py-2">Mentor</th>
                        <th className="px-3 py-2">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {visible.map((s) => (
                        <tr key={s.id} className={selected.has(s.id) ? 'bg-primary-50/50' : ''}>
                          <td className="px-2 py-2">
                            <input
                              type="checkbox"
                              aria-label={`Select ${s.name}`}
                              checked={selected.has(s.id)}
                              onChange={() => toggleSelected(s.id)}
                            />
                          </td>
                          <td className="px-3 py-2">
                            <p className="font-medium">{s.name}</p>
                            <p className="text-[11px] text-muted-foreground">{s.email}</p>
                          </td>
                          <td className="px-3 py-2">{s.registrationId || '—'}</td>
                          <td className="px-3 py-2">{s.batch}</td>
                          <td className="px-3 py-2">{s.dept || '—'}</td>
                          <td className="px-3 py-2">
                            {s.mentorName ? (
                              <>
                                <span className="font-medium">{s.mentorName}</span>
                                {s.assignedAt && (
                                  <span className="block text-[10.5px] text-muted-foreground">since {String(s.assignedAt).slice(0, 10)}</span>
                                )}
                              </>
                            ) : (
                              <Badge variant="warning">Unmapped</Badge>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => { setReassignStudent(s); setReassignMentor(s.mentorId || ''); }}
                              >
                                {s.mentorId ? 'Reassign' : 'Assign'}
                              </Button>
                              {s.mentorId && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-danger"
                                  disabled={removeMutation.isPending}
                                  onClick={() => {
                                    if (window.confirm(`Remove the mentor mapping for ${s.name}? The student becomes unmapped and ${s.mentorName} loses access.`)) {
                                      removeMutation.mutate(s.id);
                                    }
                                  }}
                                >
                                  Remove
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <Pagination page={safePage} pageSize={PAGE_SIZE} total={filtered.length} onPage={setPage} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Bulk import and export</CardTitle>
              <CardDescription>
                Import a CSV or Excel file with columns for student registration ID and mentor email. Existing mappings are
                updated (reassigned) and never duplicated. Use the export to keep a backup.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onPickFile(file);
                  }}
                />
                <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                  Choose CSV or Excel file
                </Button>
                <Button variant="ghost" size="sm" onClick={downloadTemplate}>Download CSV template</Button>
                <Button variant="outline" size="sm" disabled={exportBusy !== null} onClick={() => exportMappings('excel')}>
                  {exportBusy === 'excel' ? 'Preparing…' : 'Export mappings (Excel)'}
                </Button>
                <Button variant="outline" size="sm" disabled={exportBusy !== null} onClick={() => exportMappings('csv')}>
                  {exportBusy === 'csv' ? 'Preparing…' : 'Export mappings (CSV)'}
                </Button>
              </div>

              {preview && (
                <div className="space-y-2 border border-line p-3">
                  <p className="text-[13px] font-semibold">
                    {preview.fileName}: {preview.rows.length} valid {preview.rows.length === 1 ? 'row' : 'rows'}
                    {preview.invalid.length > 0 ? `, ${preview.invalid.length} invalid rows will be skipped` : ''}
                  </p>
                  <div className="max-h-48 overflow-y-auto border border-line">
                    <table className="w-full text-left text-[12px]">
                      <thead className="bg-muted/50 text-[11px] text-muted-foreground">
                        <tr>
                          <th className="px-2 py-1.5">Row</th>
                          <th className="px-2 py-1.5">Student registration ID</th>
                          <th className="px-2 py-1.5">Mentor email</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {preview.rows.slice(0, 50).map((r) => (
                          <tr key={`${r.row}-${r.studentId}`}>
                            <td className="px-2 py-1.5">{r.row}</td>
                            <td className="px-2 py-1.5">{r.studentId}</td>
                            <td className="px-2 py-1.5">{r.mentorEmail || r.mentorEmpId}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {preview.invalid.length > 0 && (
                    <ul className="max-h-28 overflow-y-auto text-[11.5px] text-danger">
                      {preview.invalid.slice(0, 30).map((i) => (
                        <li key={i.row}>Row {i.row}: {i.message}</li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={importMutation.isPending}
                      onClick={() => importMutation.mutate(preview.rows)}
                    >
                      {importMutation.isPending ? 'Importing…' : `Import ${preview.rows.length} rows`}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={importMutation.isPending} onClick={() => setPreview(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}

              {importResult && (
                <div className="space-y-1 border border-line p-3 text-[12.5px]">
                  <p className="font-semibold">
                    Import result: {importResult.assigned} assigned, {importResult.reassigned} reassigned, {importResult.skipped} unchanged.
                  </p>
                  {(importResult.rejectedRows.length > 0 || importResult.errors.length > 0) && (
                    <ul className="max-h-40 overflow-y-auto text-[11.5px] text-danger">
                      {importResult.rejectedRows.map((r) => (
                        <li key={`r-${r.row}-${r.studentId}`}>Row {r.row} ({r.studentId}): {r.message}</li>
                      ))}
                      {importResult.errors.map((r, idx) => (
                        <li key={`e-${idx}-${r.studentId}`}>{r.studentId}: {r.message}</li>
                      ))}
                    </ul>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setImportResult(null)}>Dismiss</Button>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Mapping history</CardTitle>
              <CardDescription>Recent assignments, reassignments and removals.</CardDescription>
            </CardHeader>
            <CardContent>
              {data.history.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">No mentor mappings yet.</p>
              ) : (
                <div className="max-h-80 overflow-y-auto overflow-x-auto border border-line">
                  <table className="w-full min-w-[720px] text-left text-[12px]">
                    <thead className="bg-muted/50 text-[11px] text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Student</th>
                        <th className="px-3 py-2">Mentor</th>
                        <th className="px-3 py-2">Action</th>
                        <th className="px-3 py-2">By</th>
                        <th className="px-3 py-2">Assigned</th>
                        <th className="px-3 py-2">Removed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {data.history.map((h) => (
                        <tr key={h.id}>
                          <td className="px-3 py-2">{h.studentName}</td>
                          <td className="px-3 py-2">{h.mentorName}</td>
                          <td className="px-3 py-2">
                            <Badge variant={h.active ? 'success' : 'default'}>
                              {h.active ? 'Assigned' : h.action === 'reassigned' ? 'Reassigned' : 'Removed'}
                            </Badge>
                          </td>
                          <td className="px-3 py-2">{h.byName}</td>
                          <td className="px-3 py-2">{h.assignedAt ? new Date(h.assignedAt).toLocaleString('en-IN') : '—'}</td>
                          <td className="px-3 py-2">{h.unassignedAt ? new Date(h.unassignedAt).toLocaleString('en-IN') : '—'}</td>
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

      {reassignStudent && (
        <Overlay
          title={`${reassignStudent.mentorId ? 'Reassign' : 'Assign'} ${reassignStudent.name}`}
          subtitle={`${reassignStudent.registrationId} · ${reassignStudent.batch}`}
          wide={false}
          onClose={() => setReassignStudent(null)}
        >
          <div className="space-y-3">
            <p className="text-[13px] text-muted-foreground">
              Current mentor: <strong>{reassignStudent.mentorName || 'Unmapped'}</strong>. Saving changes the active mapping
              and keeps the old mapping in history.
            </p>
            <Select label="New mentor" id="reassign-mentor" value={reassignMentor} onChange={setReassignMentor}>
              <option value="">Choose a faculty mentor</option>
              {mentors.map((m) => (
                <option key={m.id} value={m.id}>{m.displayName}</option>
              ))}
            </Select>
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <Button variant="ghost" onClick={() => setReassignStudent(null)}>Cancel</Button>
              <Button
                disabled={!reassignMentor || assignMutation.isPending || reassignMentor === reassignStudent.mentorId}
                onClick={() => assignMutation.mutate({ mentorId: reassignMentor, studentIds: [reassignStudent.id] })}
              >
                {assignMutation.isPending ? 'Saving…' : 'Save mapping'}
              </Button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}
