import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { request } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Badge, statusBadgeVariant } from '../../components/ui/badge';
import { Card, CardContent } from '../../components/ui/card';
import { SkeletonList } from '../../components/common/Skeleton';
import { formatDate } from '../../lib/utils';
import type { RequestStatus } from '@shared/types';

interface AdminRequestItem {
  id: string;
  request_type: 'event' | 'medical';
  event_name?: string;
  reason?: string;
  status: RequestStatus;
  student_name?: string;
  created_at: string;
}

const STATUS_OPTIONS: Array<RequestStatus | ''> = [
  '',
  'Pending',
  'Partially Approved',
  'Approved',
  'Rejected',
  'Proof Pending',
  'Completed'
];

export function AllRequests() {
  const [statusFilter, setStatusFilter] = useState<RequestStatus | ''>('');
  const [search, setSearch] = useState('');

  const { data, isLoading, isError, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ['admin-requests', statusFilter, search],
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const qs = new URLSearchParams();
      qs.set('limit', '50');
      if (pageParam) qs.set('cursor', pageParam);
      if (statusFilter) qs.set('status', statusFilter);
      if (search) qs.set('search', search);
      return request<{ data: AdminRequestItem[]; nextCursor: string | null; hasMore: boolean }>(
        `/api/requests${qs.toString() ? `?${qs}` : ''}`
      );
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : undefined)
  });

  const allItems = (data?.pages || []).flatMap((p) => p.data);

  return (
    <div className="space-y-4">
      <header className="border-b border-line pb-5">
        <h1 className="page-title">All requests</h1>
        <p className="page-sub">Every event permission and medical leave, across all departments.</p>
      </header>

      <div className="flex flex-wrap gap-2">
        <div className="flex-1">
          <Input
            placeholder="Search by event name or reason"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search requests"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as RequestStatus | '')}
          className="h-9 rounded-md border border-line bg-card px-3 text-sm"
          aria-label="Filter by status"
        >
          {STATUS_OPTIONS.map((opt) => (
            <option key={opt || 'all'} value={opt}>
              {opt || 'All statuses'}
            </option>
          ))}
        </select>
      </div>

      {isLoading ? (
        <SkeletonList count={4} />
      ) : isError ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-danger">
            Could not load requests. <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>Retry</Button>
          </CardContent>
        </Card>
      ) : allItems.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">No requests found.</CardContent>
        </Card>
      ) : (
        <>
          <ul className="divide-y divide-line border border-line bg-card shadow-dossier">
            {allItems.map((item) => {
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
                          {item.request_type === 'event' ? 'Event' : 'Medical'} · {item.student_name || 'Unknown'} ·{' '}
                          {formatDate(item.created_at)}
                        </p>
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
