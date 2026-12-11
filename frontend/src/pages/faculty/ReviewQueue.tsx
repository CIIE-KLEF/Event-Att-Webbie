import { useInfiniteQuery } from '@tanstack/react-query';
import { useState, useMemo } from 'react';

import { request, ApiRequestError } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { Button } from '../../components/ui/button';
import { Badge, statusBadgeVariant } from '../../components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { SkeletonList } from '../../components/common/Skeleton';
import type { RequestStatus } from '@shared/types';
import { formatDate } from '../../lib/utils';
import { toast } from 'sonner';
import { useMutation, useQueryClient } from '@tanstack/react-query';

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

const MAX_SIZE = 5 * 1024 * 1024;

export function ReviewQueue() {
  const { profile } = useAuth();
  const [statusFilter, setStatusFilter] = useState<RequestStatus | ''>('');
  const [activeItem, setActiveItem] = useState<QueueItem | null>(null);
  const [decision, setDecision] = useState<'approved' | 'rejected'>('approved');
  const [comment, setComment] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const isMedicalApprover =
    profile?.faculty_designation && ['student_counsellor', 'raju', 'suresh'].includes(profile.faculty_designation);
  const isEventApprover =
    profile?.faculty_designation && ['student_counsellor', 'laukya', 'raju'].includes(profile.faculty_designation);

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
        data: res.data.filter((item) =>
          (item.request_type === 'event' && isEventApprover) ||
          (item.request_type === 'medical' && isMedicalApprover)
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

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    setFileError(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setDocFile(f || null);
    setPreviewUrl(f ? URL.createObjectURL(f) : null);
    if (!f) return;
    if (activeItem?.request_type === 'medical') {
      if (f.type !== 'application/pdf') {
        setFileError('Only PDF files are accepted for medical proof.');
        setDocFile(null);
        setPreviewUrl(null);
      } else if (f.size > MAX_SIZE) {
        setFileError(`File is ${(f.size / 1024 / 1024).toFixed(1)} MB. Maximum is 5 MB.`);
        setDocFile(null);
        setPreviewUrl(null);
      }
    } else {
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(f.type)) {
        setFileError('Please upload a PDF, JPG, or PNG file.');
        setDocFile(null);
        setPreviewUrl(null);
      } else if (f.size > MAX_SIZE) {
        setFileError(`File is ${(f.size / 1024 / 1024).toFixed(1)} MB. Maximum is 5 MB.`);
        setDocFile(null);
        setPreviewUrl(null);
      }
    }
  }

  const queryClient = useQueryClient();

  const decideMutation = useMutation({
    mutationFn: async () => {
      if (!activeItem) throw new Error('No active request');
      const idempotencyKey = crypto.randomUUID();
      return request(`/api/approvals/decision`, {
        method: 'POST',
        body: JSON.stringify({
          requestType: activeItem.request_type,
          requestId: activeItem.id,
          decision,
          comment: decision === 'rejected' ? comment : comment || null,
          expectedVersion: activeItem.version,
          idempotencyKey
        })
      });
    },
    onSuccess: () => {
      toast.success(
        decision === 'approved' ? 'Request approved.' : 'Request rejected.'
      );
      queryClient.invalidateQueries({ queryKey: ['requests'] });
      setActiveItem(null);
      setComment('');
      setDocFile(null);
      setDecision('approved');
    },
    onError: (err: unknown) => {
      const msg = err instanceof ApiRequestError ? err.message : 'Decision could not be recorded.';
      toast.error(msg);
    }
  });

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-5">
        <div>
          <h1 className="page-title">Review queue</h1>
          <p className="page-sub">Requests waiting for your decision.</p>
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

      {/* Decision modal */}
      {activeItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setActiveItem(null)}>
          <Card className="w-full max-w-lg bg-background" onClick={(e) => e.stopPropagation()}>
            <CardHeader>
              <CardTitle>
                Review {activeItem.request_type === 'event' ? 'event request' : 'medical leave'}
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                {activeItem.event_name || activeItem.reason}
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              {/* Document preview */}
              <div>
                <label htmlFor="review-doc" className="label">
                  Document (PDF / image, max 5 MB)
                </label>
                <input
                  id="review-doc"
                  type="file"
                  accept="application/pdf,image/jpeg,image/png"
                  className="w-full text-sm"
                  onChange={handleFileChange}
                />
                {docFile && previewUrl && activeItem.request_type === 'event' && (
                  <img src={previewUrl} alt="Document preview" className="mt-2 max-h-48 rounded-md border" />
                )}
                {docFile && previewUrl && activeItem.request_type === 'medical' && (
                  <iframe src={previewUrl} title="PDF preview" className="mt-2 h-64 w-full rounded-md border" />
                )}
                {fileError && <p className="field-error">{fileError}</p>}
              </div>

              <div className="flex gap-2">
                <Button
                  variant={decision === 'approved' ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => setDecision('approved')}
                >
                  Approve
                </Button>
                <Button
                  variant={decision === 'rejected' ? 'destructive' : 'outline'}
                  size="sm"
                  onClick={() => setDecision('rejected')}
                >
                  Reject
                </Button>
              </div>

              <div>
                <label htmlFor="decision-comment" className="label">
                  {decision === 'rejected' ? 'Reason for rejection (required)' : 'Comment (optional)'}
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
                {decision === 'rejected' && comment.trim().length < 5 && (
                  <p className="field-error">A reason of at least 5 characters is required.</p>
                )}
              </div>

              <div className="flex justify-end gap-2 border-t pt-3">
                <Button variant="ghost" onClick={() => setActiveItem(null)}>
                  Cancel
                </Button>
                <Button
                  disabled={
                    decideMutation.isPending ||
                    (decision === 'rejected' && comment.trim().length < 5)
                  }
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
