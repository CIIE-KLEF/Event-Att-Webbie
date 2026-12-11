import { useParams, Link, useLocation } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, requestUpload, downloadDocument, ApiRequestError } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import type {
  EventRequest,
  MedicalRequest,
  Approval,
  DocumentRecord,
  ResolvedApproverStep,
  TeamMember,
  FacultyDesignation
} from '@shared/types';
import { DESIGNATION_LABELS } from '@shared/types';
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

const MAX_SIZE = 3 * 1024 * 1024;

export function RequestDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const type = location.pathname.startsWith('/medical') ? 'medical' : 'event';
  const isEvent = type === 'event';
  const { profile } = useAuth();
  const queryClient = useQueryClient();

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['request', type, id],
    queryFn: () => request<RequestDetailData>(`/api/requests/${type}/${id}`),
    enabled: !!id
  });

  const [proofFile, setProofFile] = useState<File | null>(null);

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
          <p className="text-sm text-danger">{(error as Error)?.message || 'Could not load this request.'}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => window.location.reload()}>
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const r = data.request;
  const event = r as EventRequest;
  const medical = r as MedicalRequest;
  const { variant, label, icon } = statusBadgeVariant(r.status);
  const student = profile?.id === r.student_id;
  const canWithdraw = student && r.status === 'Pending';
  const canUploadProof = isEvent && student && (r.status === 'Approved' || r.status === 'Proof Pending');
  const members: TeamMember[] = Array.isArray(event.members) ? event.members : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="page-title text-2xl">
            {isEvent ? 'Event request' : 'Medical leave request'}
          </h1>
          <p className="text-sm text-muted-foreground">
            {isEvent ? event.event_name : medical.reason}
          </p>
        </div>
        <Badge variant={variant} className="text-sm">
          <span aria-hidden="true">{icon}</span> {label}
        </Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{isEvent ? 'Event details' : 'Leave details'}</CardTitle>
          </CardHeader>
          <CardContent>
            {isEvent ? (
              <dl className="space-y-2 text-sm">
                <DetailRow label="Event" value={event.event_name} />
                <DetailRow label="Dates" value={`${formatDate(event.start_date)} → ${formatDate(event.end_date)}`} />
                <DetailRow label="Venue" value={event.venue} />
                <DetailRow label="Purpose" value={event.purpose} />
                <DetailRow label="Details" value={event.details} />
              </dl>
            ) : (
              <dl className="space-y-2 text-sm">
                <DetailRow label="Leave" value={`${formatDate(medical.leave_start)} → ${formatDate(medical.leave_end)}`} />
                <DetailRow label="Reason" value={medical.reason} />
                <DetailRow label="Patient" value={medical.patient_name || '—'} />
                <DetailRow label="Student ID" value={medical.patient_id || '—'} />
                <DetailRow label="Year" value={medical.patient_year || '—'} />
                <DetailRow label="Phone" value={medical.patient_phone || '—'} />
              </dl>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Approval timeline</CardTitle>
            <CardDescription>
              {isEvent
                ? 'Every approver in the current hierarchy must approve.'
                : 'Any one approver in the current hierarchy may decide the request.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RequestTimeline
              approvals={r.approvals || []}
              approvers={data.approvers}
              requestStatus={r.status}
            />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{isEvent ? 'Student and team' : 'Student details'}</CardTitle>
          <CardDescription>
            {data.counsellor
              ? `Counsellor: ${data.counsellor.call_sign}${
                  data.counsellor.designation
                    ? ` · ${DESIGNATION_LABELS[data.counsellor.designation]}`
                    : ''
                }`
              : 'No counsellor assigned yet'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isEvent ? (
            <>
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
            </>
          ) : (
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <DetailRow label="Name" value={medical.patient_name || '—'} />
              <DetailRow label="Student ID" value={medical.patient_id || '—'} />
              <DetailRow label="Year" value={medical.patient_year || '—'} />
              <DetailRow label="Phone" value={medical.patient_phone || '—'} />
            </dl>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Documents</CardTitle>
          <CardDescription>
            {isEvent
              ? 'Upload a participation certificate or proof (PDF, JPG, PNG, max 3 MB) after the event.'
              : 'Medical proof is visible only to you and the assigned reviewers.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {(r.documents || [])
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
            <div className="border-t pt-3">
              <label htmlFor="proof-upload" className="label">
                Upload participation proof (max 3 MB)
              </label>
              <input
                id="proof-upload"
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                className="w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary-600 file:px-3 file:py-1.5 file:text-sm file:text-white"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  if (f && f.size > MAX_SIZE) {
                    toast.error(`File is ${(f.size / 1024 / 1024).toFixed(1)} MB. Maximum is 3 MB.`);
                    setProofFile(null);
                    e.target.value = '';
                    return;
                  }
                  setProofFile(f);
                }}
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
