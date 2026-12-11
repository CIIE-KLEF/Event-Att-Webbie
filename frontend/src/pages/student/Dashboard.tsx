import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { request } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Badge, statusBadgeVariant } from '../../components/ui/badge';
import { SkeletonList } from '../../components/common/Skeleton';
import type { DashboardStats } from '@shared/types';
import { formatDateTime } from '../../lib/utils';

export function StudentDashboard() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['dashboard-stats'],
    queryFn: () => request<DashboardStats>('/api/requests/stats')
  });

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Welcome back</h1>
        <p className="mt-1 text-sm text-muted-foreground">Track your event permissions and medical leaves.</p>
      </header>

      {/* Quick actions */}
      <div className="flex flex-wrap gap-3">
        <Link to="/new-event">
          <Button>New event request</Button>
        </Link>
        <Link to="/new-medical">
          <Button variant="outline">New medical leave</Button>
        </Link>
      </div>

      {/* Counts */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <CountTile label="Pending" value={data?.pendingCount} />
        <CountTile label="Approved" value={data?.approvedCount} />
        <CountTile label="Rejected" value={data?.rejectedCount} />
        <CountTile label="Completed" value={data?.completedCount} />
      </div>

      {/* Recent activity */}
      <Card>
        <CardHeader>
          <CardTitle>Recent activity</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <SkeletonList count={3} />
          ) : isError ? (
            <p className="text-sm text-red-600">Could not load your activity. <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>Retry</Button></p>
          ) : data && data.recentActivity.length === 0 ? (
            <p className="text-sm text-muted-foreground">No requests yet. Start by submitting an event or medical leave request.</p>
          ) : (
            <ul className="space-y-2">
              {(data?.recentActivity || []).map((item) => {
                const { variant, label, icon } = statusBadgeVariant(item.status);
                return (
                  <li key={`${item.type}-${item.id}`} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{item.title}</p>
                      <p className="text-xs text-muted-foreground">{formatDateTime(item.updatedAt)}</p>
                    </div>
                    <Badge variant={variant}>
                      <span aria-hidden="true">{icon}</span> {label}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function CountTile({ label, value }: { label: string; value?: number }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-1 text-3xl font-semibold tabular-nums">{value ?? '—'}</p>
      </CardContent>
    </Card>
  );
}
