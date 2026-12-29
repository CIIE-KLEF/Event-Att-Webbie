import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiRequestError, downloadEventFile, openEventFile, request } from '../../lib/api';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { SkeletonList } from '../../components/common/Skeleton';
import { useAuth } from '../../hooks/useAuth';
import type { EventDocument, PortalEvent } from '@shared/types';
import { eventCapabilities } from '@shared/rbac';
import {
  DEADLINE_LABELS,
  DEADLINE_TONE,
  MODE_LABELS,
  deadlineState,
  deadlineText,
  eventPosterUrl,
  eventQrUrl,
  shortDate
} from '../../lib/events';
import { downloadBlob, makeQrPng, type GeneratedQr } from '../../lib/qr';

interface DetailResponse {
  event: PortalEvent;
  documents: EventDocument[];
}

export function EventDetailPage() {
  const { eventId = '' } = useParams();
  const { profile } = useAuth();
  const [posterFailed, setPosterFailed] = useState(false);
  const [qr, setQr] = useState<GeneratedQr | null>(null);
  const [qrError, setQrError] = useState('');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['event', 'detail', eventId],
    queryFn: () => request<DetailResponse>(`/api/events/${encodeURIComponent(eventId)}`),
    enabled: !!eventId
  });

  const event = data?.event;

  useEffect(() => {
    if (!event?.registration_url) {
      setQr(null);
      return;
    }
    let cancelled = false;
    setQrError('');
    makeQrPng(event.registration_url)
      .then((result) => {
        if (!cancelled) setQr(result);
      })
      .catch(() => {
        if (!cancelled) setQrError('Could not generate the QR code. Use the official link button.');
      });
    return () => {
      cancelled = true;
    };
  }, [event?.registration_url]);

  if (isLoading) return <SkeletonList count={4} />;
  if (isError || !event) {
    return (
      <Card>
        <CardContent className="py-10 text-center">
          <p className="font-display text-lg">Event not found</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {error instanceof ApiRequestError ? error.message : 'This event is not available.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link to="/events">
              <Button size="sm">Back to events</Button>
            </Link>
            <Button size="sm" variant="outline" onClick={() => refetch()}>
              Try again
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const state = deadlineState(event);
  const attachments = (data?.documents || []).filter((d) => d.kind === 'attachment');
  const canManage = profile ? eventCapabilities(profile.role, profile.permissions || [], profile.id).canViewEvent(event.created_by) : false;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/events" className="text-sm font-medium text-accent-600 hover:underline">
          ← Back to events
        </Link>
        {event.status !== 'published' && (
          <p className="text-[12px] font-medium text-warning">
            {event.status === 'draft' ? 'Draft preview' : 'Archived event'} · not visible to students
          </p>
        )}
      </div>

      {event.status !== 'published' && canManage && (
        <div className="border border-line bg-muted/50 px-4 py-3 text-[13px]">
          This event is not published. <Link to={`/admin/events/${event.id}`} className="font-medium text-accent-600 hover:underline">Open the editor</Link> to publish it.
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.55fr_1fr]">
        <div className="space-y-5">
          <Card>
            {event.poster_path && !posterFailed && (
              <img
                src={eventPosterUrl(event.id)}
                alt={`${event.title} poster`}
                className="max-h-[420px] w-full border-b border-line bg-muted object-contain"
                onError={() => setPosterFailed(true)}
              />
            )}
            <CardContent className="space-y-3 pt-5">
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="default">{event.category}</Badge>
                <Badge variant={DEADLINE_TONE[state]}>{DEADLINE_LABELS[state]}</Badge>
                {event.event_mode && <Badge variant="default">{MODE_LABELS[event.event_mode]}</Badge>}
              </div>
              <h1 className="font-display text-[30px] leading-tight tracking-tight">{event.title}</h1>
              <p className="text-[14px] font-medium text-muted-foreground">{event.organisation}</p>
              <div className="whitespace-pre-line border-t border-line pt-4 text-[14px] leading-relaxed">
                {event.description}
              </div>
            </CardContent>
          </Card>

          {event.eligibility && (
            <Card>
              <CardHeader>
                <CardTitle>Eligibility</CardTitle>
              </CardHeader>
              <CardContent className="whitespace-pre-line text-[13.5px] leading-relaxed">{event.eligibility}</CardContent>
            </Card>
          )}

          {event.benefits && (
            <Card>
              <CardHeader>
                <CardTitle>Benefits / funding</CardTitle>
              </CardHeader>
              <CardContent className="whitespace-pre-line text-[13.5px] leading-relaxed">{event.benefits}</CardContent>
            </Card>
          )}

          {attachments.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Attachments</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {attachments.map((doc) => (
                  <div key={doc.id} className="flex items-center justify-between gap-2 border border-line p-3">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium">{doc.file_name}</p>
                      <p className="text-[11.5px] text-muted-foreground">
                        {(doc.file_size / 1024 / 1024).toFixed(2)} MB
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => openEventFile(event.id, doc.id).catch(() => toast.error('Could not open the file.'))}>
                        Open
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => downloadEventFile(event.id, doc.id, doc.file_name).catch(() => toast.error('Download failed.'))}>
                        Download
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Key details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-2.5 text-[13px]">
                <Row label="Application deadline" value={deadlineText(event)} />
                <Row label="Timezone" value={event.timezone || 'Not stated'} />
                <Row label="Mode" value={event.event_mode ? MODE_LABELS[event.event_mode] : 'Not specified'} />
                <Row label="Location" value={event.location || 'Not stated'} />
                {event.important_dates && <Row label="Important dates" value={event.important_dates} />}
                {event.required_documents && <Row label="Required documents" value={event.required_documents} />}
                {event.contact_info && <Row label="Contact" value={event.contact_info} />}
                {event.official_website && (
                  <div className="grid grid-cols-[110px_1fr] gap-2">
                    <dt className="text-muted-foreground">Official website</dt>
                    <dd>
                      <a href={event.official_website} target="_blank" rel="noopener noreferrer" className="break-all text-accent-600 underline-offset-4 hover:underline">
                        {event.official_website}
                      </a>
                    </dd>
                  </div>
                )}
              </dl>

              {event.registration_url ? (
                <a href={event.registration_url} target="_blank" rel="noopener noreferrer" className="mt-4 block">
                  <Button className="w-full">Open official application link</Button>
                </a>
              ) : (
                <p className="mt-4 text-[12.5px] text-muted-foreground">No official registration link is listed.</p>
              )}
              {event.registration_url && (
                <p className="mt-2 break-all text-[11.5px] text-muted-foreground">{event.registration_url}</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>QR code</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {event.qr_code_path && (
                <div>
                  <p className="mb-1.5 text-[12px] font-medium text-muted-foreground">Uploaded QR code</p>
                  <img
                    src={eventQrUrl(event.id)}
                    alt="Uploaded event QR code"
                    className="h-40 w-40 border border-line bg-white p-2"
                  />
                  <a href={eventQrUrl(event.id)} download={`${event.slug}-qr.png`} className="mt-2 block">
                    <Button size="sm" variant="outline">Download uploaded QR</Button>
                  </a>
                </div>
              )}

              {qr ? (
                <div>
                  <p className="mb-1.5 text-[12px] font-medium text-muted-foreground">
                    Scan to open the official application link
                  </p>
                  <img src={qr.dataUrl} alt="QR code for the official application link" className="h-40 w-40 border border-line bg-white p-2" />
                  {qr.verified ? (
                    <p className="mt-1.5 text-[11.5px] font-medium text-success">QR verified: it opens {event.registration_url}</p>
                  ) : (
                    <p className="mt-1.5 text-[11.5px] font-medium text-warning">
                      The QR image could not be verified in this browser. Use the official link button above.
                    </p>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    onClick={() => downloadBlob(qr.blob, `${event.slug}-application-qr.png`)}
                  >
                    Download QR
                  </Button>
                </div>
              ) : qrError ? (
                <p className="text-[12.5px] text-warning">{qrError}</p>
              ) : !event.registration_url && !event.qr_code_path ? (
                <p className="text-[12.5px] text-muted-foreground">No QR code or application link is available for this event.</p>
              ) : null}
            </CardContent>
          </Card>

          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            Listed on {shortDate(event.published_at || event.created_at)}. Always confirm details on the
            official website before you apply.
          </p>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[110px_1fr] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-line break-words">{value}</dd>
    </div>
  );
}
