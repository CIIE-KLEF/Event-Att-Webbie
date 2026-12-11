import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, requestUpload, downloadDocument, ApiRequestError } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { EVENT_APPROVERS, MEDICAL_APPROVERS } from '@shared/status';
import type { EventRequest, MedicalRequest, Approval, DocumentRecord } from '@shared/types';
import { Badge, statusBadgeVariant } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { RequestTimeline } from '../../components/timeline/RequestTimeline';
import { SkeletonList } from '../../components/common/Skeleton';
import { formatDate, formatDateTime, formatBytes } from '../../lib/utils';
import { useState } from 'react';

interface RequestDetailData {
  request: (EventRequest | MedicalRequest) & {
    request_type: 'event' | 'medical';
    approvals: Approval[];
    documents: DocumentRecord[];
  };
}

export function RequestDetailPage() {
  const { type = 'event', id = '' } = useParams();
  const isEvent = type === 'event';
  const { profile } = useAuth();
  const queryClient = useQueryClient();

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['request', type, id],
    queryFn: () => request<RequestDetailData>(`/api/requests/${type}/${id}`),
    enabled: !!id
  });

  const [proofFile, setProofFile] = useState<File | null>(null);

  const expectedApprovers = isEvent ? EVENT_APPROVERS : MEDICAL_APPROVERS;

  const uploadProof = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      form.append('category', 'event_proof');
      form.append('requestId', id);
      await requestUpload('/api/documents/upload', form);
    },
    onSuccess: () => {
      toast.success('Proof uploaded. A reviewer will verify it shortly.');
      queryClient.invalidateQueries({ queryKey: ['request', type, id] });
      setProofFile(null);
    },
    onError: (err: unknown) => {
      const msg = err instanceof ApiRequestError ? err.message : 'Upload failed. Please try again.';
      toast.error(msg);
    }
  });

  async function handleWithdraw() {
    if (!window.confirm('Withdraw this request? This cannot be undone once reviewers have started.')) return;
    try {
      await request(`/api/requests/${type}/${id}`, { method: 'DELETE' });
      toast.success('Request withdrawn.');
      queryClient.invalidateQueries({ queryKey: ['requests'] });
      window.location.href = '/history';
    } catch (err) {
      const msg = err instanceof ApiRequestError ? err.message : 'Could not withdraw the request.';
      toast.error(msg);
    }
  }

  if (isLoading) {
    return <SkeletonList count={4} />;
  }

  if (isError || !data) {
    return (
      <Card>
        <CardContent className="py-8 text-center">
          <p className="text-sm text-red-600">{(error as Error)?.message || 'Could not load this request.'}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => window.location.reload()}>
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const r = data.request;
  const { variant, label, icon } = statusBadgeVariant(r.status);
  const student = profile?.id === r.student_id;
  const canWithdraw = student && r.status === 'Pending';
  const canUploadProof =
    isEvent && student && (r.status === 'Approved' || r.status === 'Proof Pending');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">
            {isEvent ? 'Event request' : 'Medical leave request'}
          </h1>
          <p className="text-sm text-muted-foreground">
            {isEvent ? (r as EventRequest).event_name : (r as MedicalRequest).reason}
          </p>
        </div>
        <Badge variant={variant} className="text-sm">
          <span aria-hidden="true">{icon}</span> {label}
        </Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Request details</CardTitle>
          </CardHeader>
          <CardContent>
            {isEvent ? (
              <dl className="space-y-2 text-sm">
                <DetailRow label="Event" value={(r as EventRequest).event_name} />
                <DetailRow
                  label="Dates"
                  value={`${formatDate((r as EventRequest).start_date)} → ${formatDate((r as EventRequest).end_date)}`}
                />
                <DetailRow label="Venue" value={(r as EventRequest).venue} />
                <DetailRow label="Purpose" value={(r as EventRequest).purpose} />
                <DetailRow label="Details" value={(r as EventRequest).details} />
              </dl>
            ) : (
              <dl className="space-y-2 text-sm">
                <DetailRow
                  label="Leave period"
                  value={`${formatDate((r as MedicalRequest).leave_start)} → ${formatDate((r as MedicalRequest).leave_end)}`}
                />
                <DetailRow label="Reason" value={(r as MedicalRequest).reason} />
              </dl>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Approval timeline</CardTitle>
            <CardDescription>
              {isEvent
                ? 'All three faculty members must approve. Any single rejection rejects the request.'
                : 'Any one faculty member may approve or reject the request.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RequestTimeline
              approvals={r.approvals || []}
              expectedApprovers={expectedApprovers as string[]}
              requestStatus={r.status}
            />
          </CardContent>
        </Card>
      </div>

      {/* Documents */}
      <Card>
        <CardHeader>
          <CardTitle>Documents</CardTitle>
          <CardDescription>
            {isEvent
              ? 'Upload a participation certificate or proof (PDF, JPG, PNG, up to 5 MB) after the event.'
              : 'Medical proof is visible only to you and the three designated reviewers.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {(r.documents || [])
            .filter((d) => !d.deleted_at)
            .map((doc) => (
              <div key={doc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                <div>
                  <p className="text-sm font-medium">{doc.original_filename || doc.mime}</p>
                  <p className="text-xs text-muted-foreground">
                    {doc.category.replace('_', ' ')} · {formatBytes(doc.size_bytes)} · {formatDateTime(doc.uploaded_at)}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => downloadDocument(doc.id).catch(() => toast.error('Download failed.'))}
                >
                  Download
                </Button>
              </div>
            ))}

          {canUploadProof && (
            <div className="border-t pt-3">
              <label htmlFor="proof-upload" className="mb-1 block text-sm font-medium">
                Upload participation proof
              </label>
              <input
                id="proof-upload"
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                className="w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary-600 file:px-3 file:py-1.5 file:text-sm file:text-white"
                onChange={(e) => setProofFile(e.target.files?.[0] || null)}
              />
              <div className="mt-2 flex gap-2">
                <Button
                  size="sm"
                  disabled={!proofFile || uploadProof.isPending}
                  onClick={() => proofFile && uploadProof.mutate(proofFile)}
                >
                  {uploadProof.isPending ? 'Uploading…' : 'Upload proof'}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {canWithdraw && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950">
          <p className="text-sm">Still Pending? You can withdraw this request.</p>
          <Button variant="destructive" size="sm" className="mt-2" onClick={handleWithdraw}>
            Withdraw request
          </Button>
        </div>
      )}

      <div className="text-right">
        <Link to="/history" className="text-sm text-primary-600 hover:underline">
          ← Back to history
        </Link>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[80px_1fr] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}
