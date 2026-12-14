import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, useMemo } from 'react';

import { request, ApiRequestError } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { Button } from '../../components/ui/button';
import { Badge, statusBadgeVariant } from '../../components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { SkeletonList } from '../../components/common/Skeleton';
import { RequestTimeline } from '../../components/timeline/RequestTimeline';
import type {
  Approval,
  EventRequest,
  MedicalRequest,
  RequestStatus,
  ResolvedApproverStep,
  TeamMember
} from '@shared/types';
import { formatDate } from '../../lib/utils';
import { toast } from 'sonner';

interface QueueItem {
  id: string;
  request_type: 'event' | 'medical';
  event_name?: string;
  reason?: string;
  status: RequestStatus;
  student_name?: string;
  created_at: string;
  version: number;
}

interface DetailData {
  request: EventRequest & MedicalRequest & {
    request_type: 'event' | 'medical';
    approvals: Approval[];
  };
  approvers: ResolvedApproverStep[];
  counsellor: { id: string; name: string; call_sign: string } | null;
}

export function ReviewQueue() {
  const { profile } = useAuth();
  const [statusFilter, setStatusFilter] = useState<RequestStatus | ''>('');
  const [activeItem, setActiveItem] = useState<QueueItem | null>(null);
  const [decision, setDecision] = useState<'approved' | 'rejected'>('approved');
  const [comment, setComment] = useState('');
  const [publicResponse, setPublicResponse] = useState('');
  const queryClient = useQueryClient();

  const { data: approverData } = useQuery({
    queryKey: ['approvers'],
    queryFn: () => request<{ event: ResolvedApproverStep[]; medical: ResolvedApproverStep[] }>('/api/profile/approvers')
  });

  const myStep = (type: 'event' | 'medical'): ResolvedApproverStep | undefined => {
    const steps = type === 'event' ? approverData?.event : approverData?.medical;
    return (steps || []).find((s) => s.faculty_id === profile?.id);
  };

  const eventStep = myStep('event');
  const medicalStep = myStep('medical');

  const detailQuery = useQuery({
    queryKey: ['review-detail', activeItem?.request_type, activeItem?.id],
    queryFn: () => request<DetailData>(`/api/requests/${activeItem?.request_type}/${activeItem?.id}`),
    enabled: !!activeItem
  });

  const { data, isLoading, isError, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ['requests', 'faculty', statusFilter, profile?.id],
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const qs = new URLSearchParams();
      qs.set('limit', '50');
      if (pageParam) qs.set('cursor', pageParam);
      if (statusFilter) qs.set('status', statusFilter);
      const res = await request<{ data: QueueItem[]; nextCursor: string | null; hasMore: boolean }>(
        `/api/requests${qs.toString() ? `?${qs}` : ''}`
      );
      return {
        ...res,
        data: res.data.filter(
          (item) =>
            (item.request_type === 'event' && !!eventStep) ||
            (item.request_type === 'medical' && !!medicalStep)
        )
      };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : undefined)
  });

  const allItems = useMemo(
    () =>
      (data?.pages || [])
        .flatMap((p) => p.data)
        .filter((item) => item.status !== 'Completed' && item.status !== 'Rejected'),
    [data]
  );

  const statusOptions: Array<RequestStatus | ''> = ['', 'Pending', 'Partially Approved', 'Proof Pending'];

  const reviewed = detailQuery.data?.request;
  const finalStatuses = ['Approved', 'Rejected', 'Proof Pending', 'Completed'];
  const alreadyDecided = (reviewed?.approvals || []).some((a: { approver_id: string }) => a.approver_id === profile?.id);
  const decisionLocked = !!reviewed && (alreadyDecided || finalStatuses.includes(reviewed.status));

  const decideMutation = useMutation({
    mutationFn: async () => {
      if (!activeItem) throw new Error('No active request');
      const idempotencyKey = crypto.randomUUID();
      return request('/api/approvals/decision', {
        method: 'POST',
        body: JSON.stringify({
          requestType: activeItem.request_type,
          requestId: activeItem.id,
          decision,
          comment: decision === 'rejected' ? comment : comment || null,
          publicResponse: publicResponse.trim() || null,
          expectedVersion: activeItem.version,
          idempotencyKey
        })
      });
    },
    onSuccess: () => {
      toast.success(decision === 'approved' ? 'Request approved.' : 'Request rejected.');
      queryClient.invalidateQueries({ queryKey: ['requests'] });
      queryClient.invalidateQueries({ queryKey: ['review-detail'] });
      setActiveItem(null);
      setComment('');
      setPublicResponse('');
      setDecision('approved');
    },
    onError: (err: unknown) => {
      const msg = err instanceof ApiRequestError ? err.message : 'Decision could not be recorded.';
      toast.error(msg);
    }
  });

  const activeStep = activeItem ? myStep(activeItem.request_type) : undefined;

  const statsQuery = useQuery({
    queryKey: ['requests', 'faculty-stats', profile?.id],
    queryFn: () =>
      request<{ pendingCount: number; approvedCount: number; rejectedCount: number; awaitingMyDecision: number }>('/api/requests/stats')
  });
  const stats = statsQuery.data;
  const summary = [
    { label: 'Awaiting my decision', value: stats?.awaitingMyDecision, tone: 'text-primary-700' },
    { label: 'Pending', value: stats?.pendingCount, tone: 'text-amber-600' },
    { label: 'Approved', value: stats?.approvedCount, tone: 'text-success' },
    { label: 'Rejected', value: stats?.rejectedCount, tone: 'text-danger' }
  ];

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-5">
        <div>
          <h1 className="page-title">Faculty dashboard</h1>
          <p className="page-sub">
            Requests waiting for your decision.
            {activeStep ? ` You are shown to students as “${activeStep.shown_name}”.` : ''}
          </p>
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as RequestStatus | '')}
          className="h-9 rounded-md border border-line bg-card px-3 text-sm"
          aria-label="Filter by status"
        >
          {statusOptions.map((opt) => (
            <option key={opt || 'all'} value={opt}>
              {opt || 'All active'}
            </option>
          ))}
        </select>
      </header>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {summary.map((card) => (
          <Card key={card.label}>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{card.label}</p>
              <p className={`text-2xl font-semibold ${card.tone}`}>{card.value ?? '—'}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {isLoading ? (
        <SkeletonList count={4} />
      ) : isError ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-danger">
            Could not load queue. <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>Retry</Button>
          </CardContent>
        </Card>
      ) : allItems.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            No pending requests for your review.
          </CardContent>
        </Card>
      ) : (
        <>
          <ul className="divide-y divide-line border border-line bg-card shadow-dossier">
            {allItems.map((item) => {
              const { variant, label, icon } = statusBadgeVariant(item.status);
              const title = item.request_type === 'event' ? item.event_name : item.reason;
              return (
                <li key={`${item.request_type}-${item.id}`}>
                  <div className="px-5 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{title}</p>
                        <p className="text-xs text-muted-foreground">
                          {item.request_type === 'event' ? 'Event' : 'Medical'} · {item.student_name || 'Student'} ·{' '}
                          {formatDate(item.created_at)}
                        </p>
                      </div>
                      <Badge variant={variant}>
                        <span aria-hidden="true">{icon}</span> {label}
                      </Badge>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-3"
                      onClick={() => setActiveItem(item)}
                    >
                      Review & decide
                    </Button>
                  </div>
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

      {activeItem && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={() => setActiveItem(null)}>
          <Card className="my-8 w-full max-w-2xl bg-background" onClick={(e) => e.stopPropagation()}>
            <CardHeader>
              <CardTitle>
                Review {activeItem.request_type === 'event' ? 'event request' : 'medical leave'}
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                {activeItem.event_name || activeItem.reason}
                {activeStep ? ` · Deciding as ${activeStep.shown_name}` : ''}
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              {detailQuery.isLoading ? (
                <SkeletonList count={2} />
              ) : detailQuery.data ? (
                <div className="space-y-3 text-sm">
                  <dl className="grid gap-2 sm:grid-cols-2">
                    {activeItem.request_type === 'event' ? (
                      <>
                        <Row label="Name" value={detailQuery.data.request.requester_name || '—'} />
                        <Row label="Student ID" value={detailQuery.data.request.requester_id || '—'} />
                        <Row label="Year" value={detailQuery.data.request.requester_year || '—'} />
                        <Row label="Phone" value={detailQuery.data.request.requester_phone || '—'} />
                        <Row label="Team" value={detailQuery.data.request.team_name || '—'} />
                        <Row
                          label="Dates"
                          value={`${formatDate(detailQuery.data.request.start_date)} → ${formatDate(detailQuery.data.request.end_date)}`}
                        />
                        <Row label="Venue" value={detailQuery.data.request.venue || '—'} />
                        <Row label="Counsellor" value={detailQuery.data.counsellor?.call_sign || '—'} />
                      </>
                    ) : (
                      <>
                        <Row label="Patient" value={detailQuery.data.request.patient_name || '—'} />
                        <Row label="Student ID" value={detailQuery.data.request.patient_id || '—'} />
                        <Row label="Year" value={detailQuery.data.request.patient_year || '—'} />
                        <Row label="Phone" value={detailQuery.data.request.patient_phone || '—'} />
                        <Row
                          label="Leave"
                          value={`${formatDate(detailQuery.data.request.leave_start)} → ${formatDate(detailQuery.data.request.leave_end)}`}
                        />
                        <Row label="Counsellor" value={detailQuery.data.counsellor?.call_sign || '—'} />
                      </>
                    )}
                  </dl>

                  <div className="border-t border-line pt-3">
                    <p className="text-xs text-muted-foreground">Reason / details</p>
                    <p className="mt-1 whitespace-pre-wrap text-[13px]">
                      {activeItem.request_type === 'event'
                        ? detailQuery.data.request.details
                        : detailQuery.data.request.reason}
                    </p>
                  </div>

                  {activeItem.request_type === 'event' &&
                    Array.isArray((detailQuery.data.request as EventRequest).members) &&
                    ((detailQuery.data.request as EventRequest).members || []).length > 0 && (
                      <div className="border-t border-line pt-3">
                        <p className="text-xs text-muted-foreground">Team members</p>
                        <ul className="mt-1 space-y-1 text-[13px]">
                          {((detailQuery.data.request as EventRequest).members as TeamMember[]).map((m, i) => (
                            <li key={`${m.id}-${i}`}>
                              {m.name} · ID {m.id} · Year {m.year} · {m.phone}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                  <div className="border-t border-line pt-3">
                    <p className="text-xs text-muted-foreground">Approval history</p>
                    <div className="mt-2">
                      <RequestTimeline
                        approvals={detailQuery.data.request.approvals || []}
                        approvers={detailQuery.data.approvers}
                        requestStatus={detailQuery.data.request.status}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-danger">Could not load the request details.</p>
              )}

              {decisionLocked ? (
                <p className="border-t border-line pt-3 text-sm text-muted-foreground">
                  {alreadyDecided ? 'You have already recorded your decision. It is final.' : `This request is ${reviewed?.status}. The decision is final.`}
                </p>
              ) : (
              <div className="flex gap-2 border-t border-line pt-3">
                <Button
                  variant={decision === 'approved' ? 'success' : 'outline'}
                  size="sm"
                  onClick={() => setDecision('approved')}
                  aria-pressed={decision === 'approved'}
                >
                  Approve
                </Button>
                <Button
                  variant={decision === 'rejected' ? 'danger' : 'outline'}
                  size="sm"
                  onClick={() => setDecision('rejected')}
                  aria-pressed={decision === 'rejected'}
                >
                  Reject
                </Button>
              </div>
              )}

              <div>
                <label htmlFor="decision-comment" className="label">
                  {decision === 'rejected' ? 'Internal reason (required)' : 'Internal note (optional)'}
                </label>
                <textarea
                  id="decision-comment"
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder={decision === 'rejected' ? 'Please explain why this request is being rejected.' : ''}
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  aria-invalid={decision === 'rejected' && comment.trim().length < 5}
                />
                <p className="mt-1 text-[11.5px] text-muted-foreground">
                  Private. Only you can read this note. The student never sees it.
                </p>
                {decision === 'rejected' && comment.trim().length < 5 && (
                  <p className="field-error">A reason of at least 5 characters is required.</p>
                )}
              </div>

              <div>
                <label htmlFor="public-response" className="label">
                  Note for the student (optional, visible)
                </label>
                <textarea
                  id="public-response"
                  rows={2}
                  value={publicResponse}
                  onChange={(e) => setPublicResponse(e.target.value)}
                  placeholder="A short explanation the student may read."
                  className="w-full rounded-md border bg-background p-2 text-sm"
                />
                <p className="mt-1 text-[11.5px] text-muted-foreground">
                  This note appears on the student timeline. Do not copy the private note here.
                </p>
              </div>

              <div className="flex justify-end gap-2 border-t pt-3">
                <Button variant="ghost" onClick={() => setActiveItem(null)}>
                  Cancel
                </Button>
                <Button
                  variant={decision === 'approved' ? 'success' : 'danger'}
                  disabled={decisionLocked || decideMutation.isPending || (decision === 'rejected' && comment.trim().length < 5)}
                  onClick={() => decideMutation.mutate()}
                >
                  {decideMutation.isPending ? 'Submitting…' : `Confirm ${decision}`}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[90px_1fr] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}
