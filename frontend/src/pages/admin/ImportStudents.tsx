import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { DESIGNATION_LABELS, FACULTY_DESIGNATIONS, type FacultyDesignation } from '@shared/types';

// Rows per request. Each row makes 2 server calls, and a Worker has a small
// call limit per request. 20 rows per batch stays under the limit.
const BATCH_SIZE = 20;

type FieldKey =
  | 'role'
  | 'name'
  | 'email'
  | 'studentId'
  | 'empId'
  | 'year'
  | 'programType'
  | 'phone'
  | 'dept'
  | 'teamName'
  | 'counsellor'
  | 'designation'
  | 'isCounsellor';

const FIELDS: Array<{ key: FieldKey; label: string; required?: boolean; hint?: string }> = [
  { key: 'role', label: 'Role (student or faculty)', hint: 'Optional. Rows with a designation count as faculty.' },
  { key: 'name', label: 'Full name', required: true },
  { key: 'email', label: 'Email', required: true },
  { key: 'studentId', label: 'Student ID / USN' },
  { key: 'empId', label: 'Employee ID' },
  { key: 'year', label: 'Year', hint: 'Y23, Y24 or Y25' },
  { key: 'programType', label: 'Program', hint: 'Regular or PBL' },
  { key: 'phone', label: 'Phone number' },
  { key: 'dept', label: 'Branch / department' },
  { key: 'teamName', label: 'Team name' },
  { key: 'designation', label: 'Faculty designation', hint: 'Professor, HOD, Assistant Professor, Deputy HOD or Associate Professor' },
  { key: 'isCounsellor', label: 'Is a counsellor? (yes/no)', hint: 'Marks the faculty member as a student counsellor' },
  { key: 'counsellor', label: 'Counsellor (name or email)', hint: 'Optional for students. If found, the student is assigned to that counsellor' }
];

const GUESSES: Record<FieldKey, RegExp> = {
  role: /^(role|type|category)$/i,
  name: /name/i,
  email: /mail/i,
  studentId: /usn|roll|student\s*id|reg(istration)?\s*(no|number)/i,
  empId: /emp(loyee)?\s*id/i,
  year: /year|sem/i,
  programType: /program/i,
  phone: /phone|mobile|contact/i,
  dept: /branch|dept|department/i,
  teamName: /team/i,
  designation: /designation|position/i,
  isCounsellor: /(is\s*)?counsell?or\s*(flag|status)|is\s*counsell?or/i,
  counsellor: /counsel.*(name|email|mentor)|mentor|advisor|guide/i
};

interface Draft {
  row: number;
  role: string;
  name: string;
  email: string;
  studentId: string;
  empId: string;
  year: string;
  programType: string;
  phone: string;
  dept: string;
  teamName: string;
  designation: string;
  isCounsellor: string;
  counsellor: string;
}

interface ImportResult {
  studentsCreated: number;
  facultyCreated: number;
  updated: number;
  duplicates: number;
  rejected: number;
  missing: number;
  needsReview: number;
  temporaryCredentials: Array<{ email: string; password: string; expiresAt: string }>;
  errors: Array<{ row: number; email: string; message: string; type: string }>;
}

function normalizeDesignation(value: string): FacultyDesignation | '' {
  const text = value.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  if (!text) return '';
  if (text === 'professor') return 'professor';
  if (text === 'hod' || text.includes('head of department')) return 'hod';
  if (text.includes('assistant professor')) return 'assistant_professor';
  if (text.includes('deputy hod') || text.includes('deputy head')) return 'deputy_hod';
  if (text.includes('associate professor')) return 'associate_professor';
  return '';
}

const isYes = (value: string) => /^(y|yes|true|1)$/i.test(value.trim());

export function ImportStudents() {
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<string[][]>([]);
  const emptyMapping: Record<FieldKey, string> = {
    role: '',
    name: '',
    email: '',
    studentId: '',
    empId: '',
    year: '',
    programType: '',
    phone: '',
    dept: '',
    teamName: '',
    designation: '',
    isCounsellor: '',
    counsellor: ''
  };
  const [mapping, setMapping] = useState<Record<FieldKey, string>>(emptyMapping);
  const [defaultPassword, setDefaultPassword] = useState('');
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setResult(null);
    setDrafts(null);
    setFileName(file.name);

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const XLSX = await import('xlsx');
        const wb = XLSX.read(reader.result, { type: 'array' });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false, defval: '' });
        if (!grid.length) {
          toast.error('The file has no rows.');
          return;
        }
        const head = (grid[0] as unknown[]).map((h) => (h || '').toString().trim());
        const body = grid.slice(1).map((row) => (row as unknown[]).map((c) => (c ?? '').toString().trim()));
        setHeaders(head);
        setRawRows(body);

        const next: Record<FieldKey, string> = { ...emptyMapping };
        (Object.keys(GUESSES) as FieldKey[]).forEach((field) => {
          const found = head.find((h) => GUESSES[field].test(h));
          next[field] = found || '';
        });
        // The counsellor and "is counsellor" guesses can land on the same header.
        if (next.isCounsellor && next.counsellor === next.isCounsellor) {
          next.counsellor = head.find((h) => /counsel.*(name|email|mentor)|mentor|advisor/i.test(h)) || '';
        }
        setMapping(next);
        toast.success(`Read ${body.length} rows and ${head.length} columns.`);
      } catch {
        toast.error('Could not read this file. Use .xlsx, .xls or .csv.');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  const missingRequired = !mapping.name || !mapping.email;

  function buildDrafts() {
    const rows = rawRows
      .map((row, index) => {
        const out: Record<string, string> = {};
        (Object.keys(mapping) as FieldKey[]).forEach((field) => {
          const header = mapping[field];
          if (!header) return;
          const idx = headers.indexOf(header);
          if (idx >= 0) out[field] = (row[idx] || '').toString().trim();
        });
        return {
          row: index + 2,
          role: (out.role || '').toLowerCase(),
          name: out.name || '',
          email: (out.email || '').toLowerCase(),
          studentId: out.studentId || '',
          empId: out.empId || '',
          year: out.year || '',
          programType: out.programType || '',
          phone: out.phone || '',
          dept: out.dept || '',
          teamName: out.teamName || '',
          designation: out.designation || '',
          isCounsellor: out.isCounsellor || '',
          counsellor: out.counsellor || ''
        } as Draft;
      })
      .filter((r) => r.name || r.email);

    setDrafts(rows);
    toast.success(`${rows.length} rows ready to check.`);
  }

  // Duplicate check key: email, or the student ID / employee ID.
  function idKeyOf(kind: 'student' | 'faculty', d: Draft): string {
    const id = (kind === 'faculty' ? d.empId : d.studentId).trim().toUpperCase();
    return id ? `${kind}:${id}` : '';
  }

  const summary = useMemo(() => {
    if (!drafts) return null;
    const seen = new Set<string>();
    const seenIds = new Set<string>();
    let students = 0;
    let faculty = 0;
    let duplicates = 0;
    let invalid = 0;
    let missing = 0;

    for (const d of drafts) {
      const kind = kindOf(d);
      const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email);
      if (!d.name || !emailOk) {
        invalid += 1;
        continue;
      }
      const idKey = idKeyOf(kind, d);
      if (seen.has(d.email) || (idKey && seenIds.has(idKey))) {
        duplicates += 1;
        continue;
      }
      seen.add(d.email);
      if (idKey) seenIds.add(idKey);
      if (kind === 'faculty') {
        faculty += 1;
        if (!normalizeDesignation(d.designation)) invalid += 1;
        if (!d.dept) missing += 1;
      } else {
        students += 1;
        if (!d.studentId || !d.year || !d.dept) missing += 1;
      }
    }

    return { total: drafts.length, students, faculty, duplicates, invalid, missing };
  }, [drafts]);

  // Faculty only when the role says so or a valid designation is given.
  // An employee ID alone never turns a student into faculty.
  function kindOf(d: Draft): 'student' | 'faculty' {
    if (d.role.includes('faculty') || d.role.includes('staff') || d.role.includes('teacher')) return 'faculty';
    if (normalizeDesignation(d.designation)) return 'faculty';
    return 'student';
  }

  function updateDraft(index: number, patch: Partial<Draft>) {
    if (!drafts) return;
    const next = [...drafts];
    next[index] = { ...next[index], ...patch };
    setDrafts(next);
  }

  const [progress, setProgress] = useState('');
  const importMutation = useMutation({
    mutationFn: async () => {
      const all = (drafts || []).map((d) => ({
        kind: kindOf(d),
        name: d.name,
        email: d.email,
        studentId: d.studentId || null,
        empId: d.empId || null,
        year: d.year || null,
        programType: d.programType || null,
        phone: d.phone || null,
        dept: d.dept || null,
        teamName: d.teamName || null,
        counsellor: d.counsellor || null,
        designation: normalizeDesignation(d.designation) || null,
        isCounsellor: mapping.isCounsellor ? isYes(d.isCounsellor) : undefined
      }));
      const total: ImportResult = {
        studentsCreated: 0, facultyCreated: 0, updated: 0, duplicates: 0,
        rejected: 0, missing: 0, needsReview: 0, temporaryCredentials: [], errors: []
      };
      // Send in batches, one after another, and add up the results.
      for (let i = 0; i < all.length; i += BATCH_SIZE) {
        const end = Math.min(i + BATCH_SIZE, all.length);
        setProgress(`Importing ${end} of ${all.length} rows…`);
        try {
          const send = () =>
            request<ImportResult>(
              '/api/import/rows',
              {
                method: 'POST',
                body: JSON.stringify({ rows: all.slice(i, i + BATCH_SIZE), defaultPassword: defaultPassword || undefined })
              },
              undefined,
              90_000
            );
          let part: ImportResult;
          try {
            part = await send();
          } catch {
            // One free retry: rows saved in the first try are updated, not duplicated.
            await new Promise((resolve) => window.setTimeout(resolve, 1500));
            part = await send();
          }
          total.studentsCreated += part.studentsCreated;
          total.facultyCreated += part.facultyCreated;
          total.updated += part.updated;
          total.duplicates += part.duplicates;
          total.rejected += part.rejected;
          total.missing += part.missing;
          total.needsReview += part.needsReview;
          total.temporaryCredentials.push(...part.temporaryCredentials);
          total.errors.push(...part.errors);
        } catch (err) {
          const message = err instanceof ApiRequestError ? err.message : 'The server did not accept the data.';
          total.errors.push({
            row: i + 1,
            email: '',
            message: `Rows ${i + 1} to ${end} could not be uploaded: ${message}`,
            type: 'upload_failed'
          });
          break;
        }
      }
      return total;
    },
    onSettled: () => setProgress(''),
    onSuccess: (res) => {
      setResult(res);
      if (res.errors.some((e) => e.type === 'upload_failed')) {
        toast.error('Import stopped before all rows were uploaded. See the import summary.');
      } else {
        setDrafts(null);
        toast.success(
          `Import done: ${res.facultyCreated} faculty and ${res.studentsCreated} students created, ${res.updated} updated.`
        );
      }
    },
    onError: (err: unknown) => {
      const message = err instanceof ApiRequestError ? err.message : 'Import failed.';
      setResult({
        studentsCreated: 0,
        facultyCreated: 0,
        updated: 0,
        duplicates: 0,
        rejected: 0,
        missing: 0,
        needsReview: 0,
        temporaryCredentials: [],
        errors: [{ row: 0, email: '', message, type: 'upload_failed' }]
      });
      toast.error(message);
    }
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <h1 className="page-title">Import data</h1>
        <p className="page-sub">
          Upload one Excel file with students and faculty counsellors. The portal reads the rows,
          separates the two kinds, checks every field, and shows a summary before the final import.
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>1. Choose file</CardTitle>
          <CardDescription>.xlsx, .xls or .csv. The first row must hold the headers.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input type="file" accept=".xlsx,.xls,.csv" onChange={handleFile} />
          {fileName && (
            <p className="text-xs text-muted-foreground">
              {fileName} · {rawRows.length} rows · {headers.length} columns
            </p>
          )}
        </CardContent>
      </Card>

      {headers.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>2. Map headers</CardTitle>
            <CardDescription>Pick the file column for each field. Required fields are marked.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              {FIELDS.map((field) => (
                <div key={field.key}>
                  <label htmlFor={`map-${field.key}`} className="label">
                    {field.label}{field.required ? ' *' : ''}
                  </label>
                  <select
                    id={`map-${field.key}`}
                    value={mapping[field.key]}
                    onChange={(e) => setMapping({ ...mapping, [field.key]: e.target.value })}
                    className="h-10 w-full rounded-md border border-line bg-card px-2 text-sm"
                  >
                    <option value="">— Not mapped —</option>
                    {headers.map((h, i) => (
                      <option key={`${h}-${i}`} value={h}>{h || '(empty header)'}</option>
                    ))}
                  </select>
                  {field.hint && <p className="mt-1 text-[11.5px] text-muted-foreground">{field.hint}</p>}
                </div>
              ))}
            </div>

            <div className="max-w-xs">
              <label htmlFor="default-password" className="label">Student password for new accounts</label>
              <Input
                id="default-password"
                value={defaultPassword}
                placeholder="Blank = unique password per student"
                onChange={(e) => setDefaultPassword(e.target.value)}
              />
              <p className="mt-1 text-[11.5px] text-muted-foreground">
                Every new student and faculty gets a unique password shown after the import. Only fill this to share one password.
              </p>
            </div>

            <Button onClick={buildDrafts} disabled={missingRequired || rawRows.length === 0}>
              Check {rawRows.length} rows
            </Button>
            {missingRequired && <p className="text-xs text-danger">Map both the name and email columns first.</p>}
          </CardContent>
        </Card>
      )}

      {drafts && summary && (
        <Card>
          <CardHeader>
            <CardTitle>3. Review and correct</CardTitle>
            <CardDescription>
              Fix any row marked Invalid before you import. Valid rows are imported. Existing emails are
              updated and never duplicated.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Summary label="Students" value={summary.students} />
              <Summary label="Faculty" value={summary.faculty} />
              <Summary label="Duplicates" value={summary.duplicates} tone="warning" />
              <Summary label="Invalid" value={summary.invalid} tone="danger" />
              <Summary label="Missing details" value={summary.missing} tone="warning" />
              <Summary label="Total rows" value={summary.total} />
            </dl>

            <div className="max-h-[420px] overflow-auto border border-line">
              <table className="w-full min-w-[760px] text-left text-[12.5px]">
                <thead className="sticky top-0 bg-muted/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Row</th>
                    <th className="px-3 py-2 font-semibold">Kind</th>
                    <th className="px-3 py-2 font-semibold">Name</th>
                    <th className="px-3 py-2 font-semibold">Email</th>
                    <th className="px-3 py-2 font-semibold">Year</th>
                    <th className="px-3 py-2 font-semibold">Designation</th>
                    <th className="px-3 py-2 font-semibold">Counsellor</th>
                    <th className="px-3 py-2 font-semibold">State</th>
                  </tr>
                </thead>
                <tbody>
                  {drafts.map((d, index) => {
                    const kind = kindOf(d);
                    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email);
                    const designation = normalizeDesignation(d.designation);
                    const idKey = idKeyOf(kind, d);
                    const duplicate = drafts.findIndex((x, i) => i < index && (x.email === d.email || (!!idKey && idKeyOf(kindOf(x), x) === idKey))) >= 0;
                    const invalid =
                      !d.name ||
                      !emailOk ||
                      (kind === 'faculty' && !designation) ||
                      duplicate;
                    return (
                      <tr key={`${d.row}-${index}`} className="border-t border-line align-top">
                        <td className="px-2 py-1.5 text-muted-foreground">{d.row}</td>
                        <td className="px-2 py-1.5">{kind === 'faculty' ? 'Faculty' : 'Student'}</td>
                        <td className="px-2 py-1.5">
                          <input
                            className="h-8 w-full min-w-[120px] rounded border border-line bg-card px-2"
                            value={d.name}
                            onChange={(e) => updateDraft(index, { name: e.target.value })}
                            aria-label={`Name for row ${d.row}`}
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <input
                            className="h-8 w-full min-w-[160px] rounded border border-line bg-card px-2"
                            value={d.email}
                            onChange={(e) => updateDraft(index, { email: e.target.value.toLowerCase() })}
                            aria-label={`Email for row ${d.row}`}
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <input
                            className="h-8 w-full min-w-[90px] rounded border border-line bg-card px-2"
                            value={d.year}
                            onChange={(e) => updateDraft(index, { year: e.target.value })}
                            aria-label={`Year for row ${d.row}`}
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          {kind === 'faculty' ? (
                            <select
                              className="h-8 w-full min-w-[140px] rounded border border-line bg-card px-1"
                              value={designation}
                              onChange={(e) => updateDraft(index, { designation: e.target.value })}
                              aria-label={`Designation for row ${d.row}`}
                            >
                              <option value="">— Pick —</option>
                              {FACULTY_DESIGNATIONS.map((value) => (
                                <option key={value} value={value}>{DESIGNATION_LABELS[value]}</option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-2 py-1.5">
                          <input
                            className="h-8 w-full min-w-[120px] rounded border border-line bg-card px-2"
                            value={d.counsellor}
                            onChange={(e) => updateDraft(index, { counsellor: e.target.value })}
                            aria-label={`Counsellor for row ${d.row}`}
                            disabled={kind === 'faculty'}
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          {duplicate ? (
                            <span className="font-semibold text-warning">Duplicate</span>
                          ) : invalid ? (
                            <span className="font-semibold text-danger">Invalid</span>
                          ) : (
                            <span className="font-semibold text-success">Ready</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <Button
              onClick={() => importMutation.mutate()}
              disabled={importMutation.isPending || summary.students + summary.faculty === 0}
            >
              {importMutation.isPending
                ? progress || 'Importing…'
                : `Import ${summary.students + summary.faculty} valid rows`}
            </Button>
          </CardContent>
        </Card>
      )}

      {result && (
        <Card>
          <CardHeader>
            <CardTitle>Import summary</CardTitle>
            <CardDescription>
              {result.facultyCreated} faculty created · {result.studentsCreated} students created ·{' '}
              {result.updated} updated · {result.duplicates} duplicates · {result.rejected} rejected ·{' '}
              {result.missing} with missing details · {result.needsReview} need review
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {result.temporaryCredentials.length > 0 && (
              <div>
                <p className="text-[12.5px] font-semibold">Faculty temporary passwords (valid 72 hours)</p>
                <ul className="mt-2 divide-y divide-line border border-line text-[12.5px]">
                  {result.temporaryCredentials.map((cred) => (
                    <li key={cred.email} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                      <span>{cred.email}</span>
                      <span className="font-mono">{cred.password}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-[11.5px] text-muted-foreground">
                  Share each password privately. Faculty must change it and set up MFA at first login.
                </p>
              </div>
            )}
            {result.errors.length > 0 && (
              <div>
                <p className="text-[12.5px] font-semibold text-danger">Rows that need attention</p>
                <ul className="mt-2 max-h-64 space-y-1 overflow-auto text-[12.5px]">
                  {result.errors.slice(0, 100).map((e, i) => (
                    <li key={`${e.row}-${i}`}>
                      {e.row > 0 ? `Row ${e.row} (${e.email || 'no email'}): ${e.message}` : e.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Summary({
  label,
  value,
  tone
}: {
  label: string;
  value: number;
  tone?: 'warning' | 'danger';
}) {
  return (
    <div className="border border-line bg-card px-3 py-2">
      <dt className="text-[11.5px] text-muted-foreground">{label}</dt>
      <dd
        className={`mt-0.5 font-display text-xl ${
          tone === 'danger' && value > 0 ? 'text-danger' : tone === 'warning' && value > 0 ? 'text-warning' : ''
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
