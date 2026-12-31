// Reads every row, one page at a time. A fixed .limit() dropped rows silently once a
// table grew past it. A failed page throws instead of looking like an empty table.
export const PAGE_SIZE = 1000;

export type PageResult = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

export async function fetchAllRows<T>(readPage: (from: number, to: number) => PageResult): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await readPage(from, from + PAGE_SIZE - 1);
    if (error) throw new Error('Participation read failed: ' + error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE_SIZE) return out;
  }
}
