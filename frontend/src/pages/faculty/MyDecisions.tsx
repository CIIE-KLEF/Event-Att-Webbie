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
import { DownloadExcel } from '../../components/common/DownloadExcel';

interface DecidedItem {
  id: string;
  request_type: 'event' | 'medical';
  event_name?: string;
  reason?: string;
  status: RequestStatus;
  student_name?: string;
  created_at: string;
  approvals?: Array<{
    approver_role: string | null;
    approver_key?: string | null;
    approver_id?: string;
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
        `/api/requests${qs.toString() ? `?${qs}` : ''}`
      );
      return {
        ...res,
        data: res.data.filter((item) =>
          (item.approvals || []).some((a) => a.approver_id === profile?.id)
        )
      };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : undefined)
  });

  const allItems = (data?.pages || []).flatMap((p) => p.data);

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <h1 className="page-title">My decisions</h1>
        <p className="page-sub">Every request you have approved or rejected, with your comments.</p>
        <div className="mt-4">
          <DownloadExcel endpoint="/api/faculty/report/approvals" label="Download my decisions (Excel)" filename="my_decisions" sheetName="Decisions" />
        </div>
      </header>

      {isLoading ? (
        <SkeletonList count={4} />
      ) : isError ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-danger">
            Could not load decisions.{' '}
            <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : allItems.length === 0 ? (
        <Card>
          <CardContent className="px-5 py-10">
            <p className="font-display text-lg">No decisions yet</p>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
              Requests appear here after you approve or reject them from the review queue.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
      <ul className="divide-y divide-line border border-line bg-card shadow-dossier">
        {allItems.map((item) => {
          const myApproval = (item.approvals || []).find((a) => a.approver_id === profile?.id);
          const { variant, label, icon } = statusBadgeVariant(item.status);
          const title = item.request_type === 'event' ? item.event_name : item.reason;
          return (
            <li key={`${item.request_type}-${item.id}`}>
              <Link
                to={item.request_type === 'event' ? `/event/${item.id}` : `/medical/${item.id}`}
                className="block px-5 py-4 transition-colors hover:bg-muted/40"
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
                              ? 'font-semibold text-success'
                              : 'font-semibold text-accent-600'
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
        </>
      )}
    </div>
  );
}
