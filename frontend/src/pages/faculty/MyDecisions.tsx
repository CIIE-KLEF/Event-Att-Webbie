import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { request } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { Badge, statusBadgeVariant } from '../../components/ui/badge';
import { Card, CardContent } from '../../components/ui/card';
import { SkeletonList } from '../../components/common/Skeleton';
import { Button } from '../../components/ui/button';
import { formatDateTime } from '../../lib/utils';
import type { RequestStatus } from '@shared/types';

interface DecidedItem {
  id: string;
  request_type: 'event' | 'medical';
  event_name?: string;
  reason?: string;
  status: RequestStatus;
  student_name?: string;
  created_at: string;
  approvals?: Array<{
    approver_role: string;
    decision: string;
    decided_at: string;
    comment?: string;
  }>;
}

export function MyDecisions() {
  const { profile } = useAuth();

  const { data, isLoading, isError, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ['my-decisions', profile?.id],
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const qs = new URLSearchParams();
      qs.set('limit', '50');
      if (pageParam) qs.set('cursor', pageParam);
      const res = await request<{ data: DecidedItem[]; nextCursor: string | null; hasMore: boolean }>(
        `/api/requests/${qs.toString() ? `?${qs}` : ''}`
      );
      const designation = profile?.faculty_designation;
      return {
        ...res,
        data: res.data.filter((item) =>
          (item.approvals || []).some((a) => a.approver_role === designation)
        )
      };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : undefined)
  });

  const allItems = (data?.pages || []).flatMap((p) => p.data);
  const designation = profile?.faculty_designation;

  if (isLoading) return <SkeletonList count={4} />;
  if (isError) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-red-600">
          Could not load decisions. <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>Retry</Button>
        </CardContent>
      </Card>
    );
  }

  if (allItems.length === 0) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          You have not made any decisions yet.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">My decisions</h1>
      <ul className="space-y-2">
        {allItems.map((item) => {
          const myApproval = (item.approvals || []).find((a) => a.approver_role === designation);
          const { variant, label, icon } = statusBadgeVariant(item.status);
          const title = item.request_type === 'event' ? item.event_name : item.reason;
          return (
            <li key={`${item.request_type}-${item.id}`}>
              <Link
                to={item.request_type === 'event' ? `/event/${item.id}` : `/medical/${item.id}`}
                className="block rounded-lg border p-4 transition-colors hover:bg-muted"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{title}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.request_type === 'event' ? 'Event' : 'Medical'} · {item.student_name || 'Student'}
                    </p>
                    {myApproval && (
                      <p className="mt-1 text-xs">
                        <span
                          className={
                            myApproval.decision === 'approved'
                              ? 'font-medium text-emerald-600'
                              : 'font-medium text-red-600'
                          }
                        >
                          {myApproval.decision === 'approved' ? 'You approved' : 'You rejected'}
                        </span>{' '}
                        {formatDateTime(myApproval.decided_at)}
                        {myApproval.comment ? (
                          <span className="text-muted-foreground"> · “{myApproval.comment}”</span>
                        ) : null}
                      </p>
                    )}
                  </div>
                  <Badge variant={variant}>
                    <span aria-hidden="true">{icon}</span> {label}
                  </Badge>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
      {hasNextPage && (
        <div className="text-center">
          <Button variant="outline" onClick={() => fetchNextPage()} disabled={isLoading}>
            Load more
          </Button>
        </div>
      )}
    </div>
  );
}
