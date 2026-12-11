import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { request, ApiRequestError } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';

type FieldKey = 'name' | 'email' | 'studentId' | 'year' | 'phone' | 'dept' | 'teamName' | 'counsellor';

const FIELDS: Array<{ key: FieldKey; label: string; required?: boolean; hint?: string }> = [
  { key: 'name', label: 'Student name', required: true },
  { key: 'email', label: 'Email', required: true },
  { key: 'studentId', label: 'Student ID' },
  { key: 'year', label: 'Year' },
  { key: 'phone', label: 'Phone number' },
  { key: 'dept', label: 'Branch / department' },
  { key: 'teamName', label: 'Team name' },
  { key: 'counsellor', label: 'Counsellor (name or email)', hint: 'Assigns the counsellor shown to the student' }
];

const GUESSES: Record<FieldKey, RegExp> = {
  name: /name|student\s*name/i,
  email: /mail/i,
  studentId: /usn|roll|student\s*id|reg(istration)?\s*(no|number)/i,
  year: /year|sem/i,
  phone: /phone|mobile|contact/i,
  dept: /branch|dept|department/i,
  teamName: /team/i,
  counsellor: /counsel|council|mentor|advisor|guide/i
};

interface ImportResult {
  created: number;
  updated: number;
  failed: number;
  errors: Array<{ row: number; email: string; message: string }>;
}

export function ImportStudents() {
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<FieldKey, string>>({
    name: '',
    email: '',
    studentId: '',
    year: '',
    phone: '',
    dept: '',
    teamName: '',
    counsellor: ''
  });
  const [defaultPassword, setDefaultPassword] = useState('Ciie@2026');
  const [result, setResult] = useState<ImportResult | null>(null);

  const mappedRows = useMemo(() => {
    if (!rawRows.length) return [];
    return rawRows
      .map((row) => {
        const out: Record<string, string> = {};
        (Object.keys(mapping) as FieldKey[]).forEach((field) => {
          const header = mapping[field];
          if (!header) return;
          const idx = headers.indexOf(header);
          if (idx >= 0) out[field] = (row[idx] || '').toString().trim();
        });
        return out;
      })
      .filter((r) => r.name || r.email);
  }, [rawRows, mapping, headers]);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setResult(null);
    setFileName(file.name);

    const reader = new FileReader();
    reader.onload = () => {
      try {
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

        const next: Record<FieldKey, string> = { ...mapping };
        (Object.keys(GUESSES) as FieldKey[]).forEach((field) => {
          const found = head.find((h) => GUESSES[field].test(h));
          next[field] = found || '';
        });
        setMapping(next);
        toast.success(`Read ${body.length} rows and ${head.length} columns.`);
      } catch {
        toast.error('Could not read this file. Use .xlsx, .xls or .csv.');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  const importMutation = useMutation({
    mutationFn: async () => {
      const rows = mappedRows
        .filter((r) => r.name && r.email)
        .map((r) => ({
          name: r.name,
          email: r.email,
          studentId: r.studentId || null,
          year: r.year || null,
          phone: r.phone || null,
          dept: r.dept || null,
          teamName: r.teamName || null,
          counsellor: r.counsellor || null
        }));
      return request<ImportResult>('/api/admin/import/students', {
        method: 'POST',
        body: JSON.stringify({ rows, defaultPassword })
      });
    },
    onSuccess: (res) => {
      setResult(res);
      toast.success(`Import done: ${res.created} created, ${res.updated} updated, ${res.failed} failed.`);
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Import failed.');
    }
  });

  const missingRequired = !mapping.name || !mapping.email;

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <h1 className="page-title">Import students</h1>
        <p className="page-sub">
          Upload an Excel file. Map the headers to the portal fields, check the preview, then import.
          One row per student. Use the team and counsellor columns to assign them.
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
          <CardContent className="grid gap-3 sm:grid-cols-2">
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
                  {headers.map((h) => (
                    <option key={h} value={h}>{h || '(empty header)'}</option>
                  ))}
                </select>
                {field.hint && <p className="mt-1 text-[11.5px] text-muted-foreground">{field.hint}</p>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {mappedRows.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>3. Preview and import</CardTitle>
            <CardDescription>
              {mappedRows.length} rows will be sent. Existing emails are updated, not duplicated.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="overflow-x-auto border border-line">
              <table className="w-full text-left text-[12.5px]">
                <thead className="bg-muted/50">
                  <tr>
                    {FIELDS.map((f) => (
                      <th key={f.key} className="px-3 py-2 font-semibold">{f.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {mappedRows.slice(0, 5).map((row, i) => (
                    <tr key={i} className="border-t border-line">
                      {FIELDS.map((f) => (
                        <td key={f.key} className="px-3 py-1.5">{row[f.key] || '—'}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="max-w-xs">
              <label htmlFor="default-password" className="label">Default password for new accounts</label>
              <Input
                id="default-password"
                value={defaultPassword}
                onChange={(e) => setDefaultPassword(e.target.value)}
              />
              <p className="mt-1 text-[11.5px] text-muted-foreground">Students can change it after login.</p>
            </div>

            <Button
              onClick={() => importMutation.mutate()}
              disabled={importMutation.isPending || missingRequired || defaultPassword.length < 8}
            >
              {importMutation.isPending ? 'Importing…' : `Import ${mappedRows.length} students`}
            </Button>
            {missingRequired && (
              <p className="text-xs text-danger">Map both the name and email columns first.</p>
            )}
          </CardContent>
        </Card>
      )}

      {result && (
        <Card>
          <CardHeader>
            <CardTitle>Result</CardTitle>
            <CardDescription>
              {result.created} created · {result.updated} updated · {result.failed} failed
            </CardDescription>
          </CardHeader>
          {result.errors.length > 0 && (
            <CardContent>
              <ul className="space-y-1 text-[12.5px] text-danger">
                {result.errors.slice(0, 20).map((e, i) => (
                  <li key={i}>Row {e.row} ({e.email}): {e.message}</li>
                ))}
              </ul>
            </CardContent>
          )}
        </Card>
      )}
    </div>
  );
}
