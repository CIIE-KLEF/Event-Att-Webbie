import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, requestUpload, downloadDocument, ApiRequestError } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import type { EventRequest, Approval, DocumentRecord, ResolvedApproverStep, TeamMember, FacultyDesignation } from '@shared/types';
import { DESIGNATION_LABELS } from '@shared/types';
import { Badge, statusBadgeVariant } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { RequestTimeline } from '../../components/timeline/RequestTimeline';
import { SkeletonList } from '../../components/common/Skeleton';
import { formatDate, formatDateTime, formatBytes } from '../../lib/utils';
import { FileDropzone } from '../../components/common/FileDropzone';
import { buildProofPdf } from '../../lib/proof';
import { useState } from 'react';

interface RequestDetailData {
  request: EventRequest & {
    request_type: 'event';
    approvals: Approval[];
    documents: DocumentRecord[];
  };
  approvers: ResolvedApproverStep[];
  counsellor: {
    id: string;
    name: string;
    call_sign: string;
    designation: FacultyDesignation | null;
    dept: string | null;
    email: string | null;
  } | null;
}

export function RequestDetailPage() {
  const { id = '' } = useParams();
  const { profile } = useAuth();
  const queryClient = useQueryClient();

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['request', 'event', id],
    queryFn: () => request<RequestDetailData>(`/api/requests/event/${id}`),
    enabled: !!id
  });

  const [proofFiles, setProofFiles] = useState<File[]>([]);

  const uploadProof = useMutation({
    mutationFn: async (files: File[]) => {
      const proof = await buildProofPdf(files);
      const form = new FormData();
      form.append('file', proof);
      form.append('category', 'event_proof');
      form.append('requestId', id);
      await requestUpload('/api/documents/upload', form);
    },
    onSuccess: () => {
      toast.success('Proof uploaded. A reviewer will verify it shortly.');
      queryClient.invalidateQueries({ queryKey: ['request', 'event', id] });
      setProofFiles([]);
    },
    onError: (err: unknown) => {
      const msg = err instanceof ApiRequestError ? err.message : 'Upload failed. Please try again.';
      toast.error(msg);
    }
  });

  async function handleWithdraw() {
    if (!window.confirm('Withdraw this request? This cannot be undone once reviewers have started.')) return;
    try {
      await request(`/api/requests/event/${id}`, { method: 'DELETE' });
      toast.success('Request withdrawn.');
      queryClient.invalidateQueries({ queryKey: ['requests'] });
      window.location.href = '/history';
    } catch (err) {
      const msg = err instanceof ApiRequestError ? err.message : 'Could not withdraw the request.';
      toast.error(msg);
    }
  }

  if (isLoading) return <SkeletonList count={4} />;

  if (isError || !data) {
    return (
      <Card>
        <CardContent className="py-8 text-center">
          <p className="text-sm text-danger">{(error as Error)?.message || 'Could not load this request.'}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => window.location.reload()}>
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const event = data.request;
  const { variant, label, icon } = statusBadgeVariant(event.status);
  const student = profile?.id === event.student_id;
  const canWithdraw = student && event.status === 'Pending';
  const canUploadProof = student && (event.status === 'Approved' || event.status === 'Proof Pending');
  const members: TeamMember[] = Array.isArray(event.members) ? event.members : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="page-title text-2xl">Event request</h1>
          <p className="text-sm text-muted-foreground">{event.event_name}</p>
        </div>
        <Badge variant={variant} className="text-sm">
          <span aria-hidden="true">{icon}</span> {label}
        </Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Event details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="space-y-2 text-sm">
              <DetailRow label="Event" value={event.event_name} />
              <DetailRow label="Dates" value={`${formatDate(event.start_date)} → ${formatDate(event.end_date)}`} />
              <DetailRow label="Venue" value={event.venue} />
              <DetailRow label="Purpose" value={event.purpose} />
              <DetailRow label="Details" value={event.details} />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Approval timeline</CardTitle>
            <CardDescription>Every approver in the current hierarchy must approve.</CardDescription>
          </CardHeader>
          <CardContent>
            <RequestTimeline approvals={event.approvals || []} approvers={data.approvers} requestStatus={event.status} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Student and team</CardTitle>
          <CardDescription>
            {data.counsellor
              ? `Counsellor: ${data.counsellor.call_sign}${
                  data.counsellor.designation ? ` · ${DESIGNATION_LABELS[data.counsellor.designation]}` : ''
                }`
              : 'No counsellor assigned yet'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <DetailRow label="Name" value={event.requester_name || '—'} />
            <DetailRow label="Student ID" value={event.requester_id || '—'} />
            <DetailRow label="Year" value={event.requester_year || '—'} />
            <DetailRow label="Phone" value={event.requester_phone || '—'} />
            <DetailRow label="Team" value={event.team_name || '—'} />
          </dl>
          <div className="border-t border-line pt-3">
            <p className="text-[12px] font-semibold text-accent-600">Team leader</p>
            <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
              <DetailRow label="Name" value={event.team_leader_name || '—'} />
              <DetailRow label="ID" value={event.team_leader_id || '—'} />
              <DetailRow label="Phone" value={event.team_leader_phone || '—'} />
              <DetailRow label="Year" value={event.team_leader_year || '—'} />
            </dl>
          </div>
          {members.length > 0 && (
            <div className="border-t border-line pt-3">
              <p className="text-[12px] font-semibold text-accent-600">Members</p>
              <ul className="mt-2 divide-y divide-line border border-line">
                {members.map((m, i) => (
                  <li key={`${m.id}-${i}`} className="px-3 py-2 text-[13px]">
                    <span className="font-medium">{m.name}</span> · ID {m.id} · Year {m.year} · {m.phone}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Documents</CardTitle>
          <CardDescription>
            Upload a participation certificate or proof after the event (PDF, JPG or PNG, up to 3 MB each). Several files are merged into one PDF.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {(event.documents || [])
            .filter((d) => !d.deleted_at)
            .map((doc) => (
              <div key={doc.id} className="flex flex-wrap items-center justify-between gap-2 border border-line bg-card p-3">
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
            <div className="space-y-2 border-t pt-3">
              <label htmlFor="proof-upload" className="label">Upload participation proof</label>
              <FileDropzone
                id="proof-upload"
                files={proofFiles}
                onChange={setProofFiles}
                disabled={uploadProof.isPending}
              />
              <Button
                size="sm"
                disabled={proofFiles.length === 0 || uploadProof.isPending}
                onClick={() => uploadProof.mutate(proofFiles)}
              >
                {uploadProof.isPending ? 'Uploading…' : 'Upload proof'}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {canWithdraw && (
        <div className="border border-accent-600/30 bg-accent-50 p-4">
          <p className="text-sm">Still Pending? You can withdraw this request.</p>
          <Button variant="destructive" size="sm" className="mt-2" onClick={handleWithdraw}>
            Withdraw request
          </Button>
        </div>
      )}

      <div className="text-right">
        <Link
          to={
            profile?.role === 'admin'
              ? '/admin/requests'
              : profile?.role === 'faculty'
                ? '/faculty/queue'
                : '/history'
          }
          className="text-sm text-accent-600 hover:underline"
        >
          ← {profile?.role === 'admin' ? 'Back to all requests' : profile?.role === 'faculty' ? 'Back to review queue' : 'Back to history'}
        </Link>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[90px_1fr] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}
