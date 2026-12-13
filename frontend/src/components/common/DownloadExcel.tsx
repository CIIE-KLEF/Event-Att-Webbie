import { useState } from 'react';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../../lib/api';
import { downloadWorkbook } from '../../lib/excel';
import { Button } from '../ui/button';

// Downloads a report from the Worker and saves it as a formatted .xlsx file.
export function DownloadExcel({
  endpoint,
  label,
  filename,
  sheetName
}: {
  endpoint: string;
  label: string;
  filename: string;
  sheetName: string;
}) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const res = await request<{ rows: Record<string, unknown>[] }>(endpoint);
      if (res.rows.length === 0) {
        toast.info('Nothing to download yet.');
        return;
      }
      const date = new Date().toISOString().slice(0, 10);
      await downloadWorkbook(`${filename}_${date}.xlsx`, sheetName, res.rows);
      toast.success(`Downloaded ${res.rows.length} rows.`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not download the report.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button variant="outline" size="sm" onClick={download} disabled={busy}>
      {busy ? 'Preparing…' : label}
    </Button>
  );
}
