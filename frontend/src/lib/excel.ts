
// Writes one sheet with a bold-free but tidy layout: sized columns and a filter on the header row.
// xlsx is loaded on demand so it stays out of the first page load.
export async function downloadWorkbook(filename: string, sheetName: string, rows: Record<string, unknown>[]) {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.json_to_sheet(rows);
  const headers = rows.length ? Object.keys(rows[0]) : [];
  ws['!cols'] = headers.map((h) => ({
    wch: Math.min(45, Math.max(h.length, ...rows.map((r) => String(r[h] ?? '').length)) + 2)
  }));
  if (headers.length) {
    ws['!autofilter'] = {
      ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: headers.length - 1 } })
    };
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, filename);
}
