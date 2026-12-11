import { useInfiniteQuery } from '@tanstack/react-query';
import { request } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Card, CardContent } from '../../components/ui/card';
import { SkeletonList } from '../../components/common/Skeleton';
import { formatDateTime } from '../../lib/utils';

interface AuditItem {
  id: string;
  action: string;
  entity: string;
  entity_id: string;
  actor_name?: string;
  actor_id?: string;
  ip_hash: string;
  created_at: string;
  before?: unknown;
  after?: unknown;
}

export function AuditLog() {
  const { data, isLoading, isError, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ['admin-audit'],
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const qs = new URLSearchParams();
      qs.set('limit', '50');
      if (pageParam) qs.set('cursor', pageParam);
      return request<{ data: AuditItem[]; nextCursor: string | null; hasMore: boolean }>(
        `/api/admin/audit-logs${qs.toString() ? `?${qs}` : ''}`
      );
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : undefined)
  });

  const allItems = (data?.pages || []).flatMap((p) => p.data);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-5">
        <div>
          <h1 className="page-title">Audit log</h1>
          <p className="page-sub">A read-only record of every action taken in the portal.</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            const url = '/api/admin/export/audit_logs';
            fetch(url, { headers: { Authorization: `Bearer ${localStorage.getItem('sb-access-token')}` } })
              .then((r) => r.json())
              .then((d) => {
                const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = `audit-log-${new Date().toISOString().split('T')[0]}.json`;
                a.click();
                URL.revokeObjectURL(a.href);
              })
              .catch(() => alert('Export failed.'));
          }}
        >
          Export CSV
        </Button>
      </header>

      {isLoading ? (
        <SkeletonList count={5} />
      ) : isError ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-danger">
            Could not load audit log. <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>Retry</Button>
          </CardContent>
        </Card>
      ) : allItems.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">No audit entries yet.</CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">Time</th>
                    <th className="px-3 py-2 font-medium">Actor</th>
                    <th className="px-3 py-2 font-medium">Action</th>
                    <th className="px-3 py-2 font-medium">Entity</th>
                    <th className="px-3 py-2 font-medium">Entity ID</th>
                  </tr>
                </thead>
                <tbody>
                  {allItems.map((item) => (
                    <tr key={item.id} className="border-b last:border-0">
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{formatDateTime(item.created_at)}</td>
                      <td className="px-3 py-2">{item.actor_name || item.actor_id || 'system'}</td>
                      <td className="px-3 py-2 font-medium">{item.action}</td>
                      <td className="px-3 py-2">{item.entity}</td>
                      <td className="max-w-[120px] truncate px-3 py-2 text-xs">{item.entity_id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
          {hasNextPage && (
            <div className="text-center">
              <Button variant="outline" onClick={() => fetchNextPage()} disabled={isLoading}>
                Load more
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
