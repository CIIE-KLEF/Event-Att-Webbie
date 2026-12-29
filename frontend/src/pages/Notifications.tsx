import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../lib/api';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { Badge } from '../components/ui/badge';
import { SkeletonList } from '../components/common/Skeleton';

interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

export function Notifications() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => request<{ data: NotificationRow[]; unread: number }>('/api/notifications')
  });

  const markMutation = useMutation({
    mutationFn: (input: { ids?: string[]; all?: boolean }) =>
      request<{ unread: number }>('/api/notifications/read', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err: unknown) => toast.error(err instanceof ApiRequestError ? err.message : 'Could not update notifications.')
  });

  async function open(row: NotificationRow) {
    if (!row.read_at) {
      try {
        await request('/api/notifications/read', { method: 'POST', body: JSON.stringify({ ids: [row.id] }) });
      } catch {
        // Navigation is still useful even if the read marker fails.
      }
      qc.invalidateQueries({ queryKey: ['notifications'] });
    }
    if (row.link) navigate(row.link);
  }

  const rows = data?.data || [];

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <h1 className="page-title">Notifications</h1>
        <p className="page-sub">Updates about your assigned mentees and their event participation.</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Badge variant={data?.unread ? 'info' : 'default'}>{data?.unread || 0} unread</Badge>
          <Button
            size="sm"
            variant="outline"
            disabled={(data?.unread || 0) === 0 || markMutation.isPending}
            onClick={() => markMutation.mutate({ all: true })}
          >
            Mark all as read
          </Button>
        </div>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Recent notifications</CardTitle>
          <CardDescription>Click a notification to open the related mentee event view.</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <SkeletonList count={4} />
          ) : isError ? (
            <p className="text-sm text-danger">Could not load notifications.</p>
          ) : rows.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-muted-foreground">No notifications yet.</p>
          ) : (
            <ul className="divide-y divide-line border border-line">
              {rows.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => open(row)}
                    className={`block w-full px-3 py-2.5 text-left transition-colors hover:bg-muted/40 ${
                      row.read_at ? '' : 'bg-primary-50/50'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold">{row.title}</span>
                      <span className="text-[11px] text-muted-foreground">
                        {new Date(row.created_at).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-muted-foreground">{row.body}</p>
                    {!row.read_at && <span className="mt-1 inline-block text-[11px] font-medium text-accent-600">Unread</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
