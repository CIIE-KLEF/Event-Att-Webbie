import { describe, it, expect } from 'vitest';
import { fetchAllRows, PAGE_SIZE } from '../worker/src/services/paging';

// Fake PostgREST range(): returns rows [from, to] of a fixed table.
function table(n: number) {
  const rows = Array.from({ length: n }, (_, i) => ({ id: i }));
  const calls: Array<[number, number]> = [];
  const readPage = (from: number, to: number) => {
    calls.push([from, to]);
    return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
  };
  return { readPage, calls };
}

describe('fetchAllRows', () => {
  it('returns every row beyond the old 5,000-row cap', async () => {
    const { readPage } = table(5001 + 1234);
    const rows = await fetchAllRows<{ id: number }>(readPage);
    expect(rows).toHaveLength(6235);
    expect(rows[5000]).toEqual({ id: 5000 });
  });

  it('stops after a short page and does not request an extra empty page', async () => {
    const { readPage, calls } = table(PAGE_SIZE + 3);
    await fetchAllRows(readPage);
    expect(calls).toEqual([
      [0, PAGE_SIZE - 1],
      [PAGE_SIZE, 2 * PAGE_SIZE - 1]
    ]);
  });

  it('requests one more page when the row count is an exact multiple of the page size', async () => {
    const { readPage, calls } = table(PAGE_SIZE);
    const rows = await fetchAllRows(readPage);
    expect(rows).toHaveLength(PAGE_SIZE);
    expect(calls).toHaveLength(2);
  });

  it('throws on a failed page instead of returning a partial or empty result', async () => {
    const readPage = () => Promise.resolve({ data: null, error: { message: 'boom' } });
    await expect(fetchAllRows(readPage)).rejects.toThrow('Participation read failed: boom');
  });

  it('returns an empty list for an empty table', async () => {
    const { readPage } = table(0);
    expect(await fetchAllRows(readPage)).toEqual([]);
  });
});
