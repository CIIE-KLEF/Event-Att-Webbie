import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ApiRequestError,
  downloadEventFile,
  eventFileObjectUrl,
  openEventFile,
  request,
  requestUpload
} from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { SkeletonList } from '../../components/common/Skeleton';
import { useAuth } from '../../hooks/useAuth';
import {
  PERMISSION_KEYS,
  type EventDocument,
  type EventStatus,
  type PortalEvent
} from '@shared/types';
import { eventCapabilities } from '@shared/rbac';
import {
  EVENT_STATUS_TONE,
  deadlineText,
  fromLocalInput,
  toLocalInput
} from '../../lib/events';
import {
  EVENT_FORM_FIELDS,
  extractEventFromPdf,
  type EventFormField,
  type ExtractedEvent
} from '../../lib/eventExtract';
import { downloadBlob, makeQrPng, type GeneratedQr } from '../../lib/qr';
import { EventHistory } from './ManageEvents';

type FormState = Record<EventFormField, string>;

const EMPTY_FORM: FormState = {
  title: '',
  organisation: '',
  category: '',
  shortDescription: '',
  description: '',
  eligibility: '',
  location: '',
  eventMode: '',
  applicationDeadline: '',
  timezone: '',
  registrationUrl: '',
  officialWebsite: '',
  benefits: '',
  importantDates: '',
  requiredDocuments: '',
  contactInfo: ''
};

const FIELD_META: Array<{ key: EventFormField; label: string; hint?: string; required?: boolean; long?: boolean }> = [
  { key: 'title', label: 'Event title', required: true },
  { key: 'organisation', label: 'Organisation', required: true },
  { key: 'category', label: 'Category', required: true, hint: 'For example: National Incubator, Hackathon, Fellowship' },
  { key: 'shortDescription', label: 'Short description', long: true, hint: 'One or two lines for event cards (max 300 characters)' },
  { key: 'description', label: 'Full description', required: true, long: true },
  { key: 'eligibility', label: 'Eligibility', long: true },
  { key: 'location', label: 'Location' },
  { key: 'timezone', label: 'Timezone', hint: 'For example: Asia/Kolkata or UTC' },
  { key: 'registrationUrl', label: 'Official registration / application link', hint: 'Must start with https://' },
  { key: 'officialWebsite', label: 'Official website', hint: 'Must start with https://' },
  { key: 'benefits', label: 'Benefits / funding', long: true },
  { key: 'importantDates', label: 'Important dates', long: true },
  { key: 'requiredDocuments', label: 'Required documents', long: true },
  { key: 'contactInfo', label: 'Contact details', long: true }
];

const UPLOAD_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function eventToForm(event: PortalEvent): FormState {
  return {
    title: event.title || '',
    organisation: event.organisation || '',
    category: event.category || '',
    shortDescription: event.short_description || '',
    description: event.description || '',
    eligibility: event.eligibility || '',
    location: event.location || '',
    eventMode: event.event_mode || '',
    applicationDeadline: toLocalInput(event.application_deadline),
    timezone: event.timezone || '',
    registrationUrl: event.registration_url || '',
    officialWebsite: event.official_website || '',
    benefits: event.benefits || '',
    importantDates: event.important_dates || '',
    requiredDocuments: event.required_documents || '',
    contactInfo: event.contact_info || ''
  };
}

function formToPayload(form: FormState) {
  return {
    ...form,
    applicationDeadline: form.applicationDeadline ? fromLocalInput(form.applicationDeadline) : null
  };
}

export function EventEditor() {
  const { eventId } = useParams();
  const isNew = !eventId || eventId === 'new';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { profile } = useAuth();
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [extractResult, setExtractResult] = useState<ExtractedEvent | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);
  const [uploading, setUploading] = useState('');
  const [posterPreview, setPosterPreview] = useState('');
  const [uploadedQrPreview, setUploadedQrPreview] = useState('');
  const [generatedQr, setGeneratedQr] = useState<GeneratedQr | null>(null);
  const [qrError, setQrError] = useState('');
  const posterInput = useRef<HTMLInputElement>(null);
  const attachmentInput = useRef<HTMLInputElement>(null);
  const qrInput = useRef<HTMLInputElement>(null);
  const pdfInput = useRef<HTMLInputElement>(null);

  const perms = useMemo(
    () => new Set<string>(profile?.role === 'admin' ? PERMISSION_KEYS : profile?.permissions || []),
    [profile]
  );
  const can = (key: string) => perms.has(key);
  const caps = useMemo(
    () => eventCapabilities(profile?.role, profile?.permissions || [], profile?.id),
    [profile]
  );

  const detailQuery = useQuery({
    queryKey: ['event', 'detail', eventId],
    queryFn: () => request<{ event: PortalEvent; documents: EventDocument[] }>(`/api/events/${eventId}`),
    enabled: !isNew
  });

  const event = detailQuery.data?.event;
  const documents = detailQuery.data?.documents ?? [];

  useEffect(() => {
    if (event) setForm(eventToForm(event));
  }, [event?.id, event?.updated_at]);

  const canSave = isNew ? caps.canCreate : caps.canEdit(event?.created_by ?? null);

  const saveMutation = useMutation({
    mutationFn: (payload: FormState) =>
      isNew
        ? request<{ success: boolean; event: PortalEvent }>('/api/events', {
            method: 'POST',
            body: JSON.stringify(formToPayload(payload))
          })
        : request<{ success: boolean; event: PortalEvent }>(`/api/events/${eventId}`, {
            method: 'PATCH',
            body: JSON.stringify(formToPayload(payload))
          }),
    onSuccess: (res) => {
      toast.success(isNew ? 'Event saved as a draft.' : 'Event saved.');
      setFormError('');
      qc.invalidateQueries({ queryKey: ['events'] });
      if (isNew) {
        navigate(`/admin/events/${res.event.id}`, { replace: true });
      } else {
        qc.setQueryData(['event', 'detail', eventId], (old: { event: PortalEvent; documents: EventDocument[] } | undefined) =>
          old ? { ...old, event: res.event } : old
        );
        qc.invalidateQueries({ queryKey: ['event', 'audit', eventId] });
      }
    },
    onError: (err) => {
      const message = err instanceof ApiRequestError ? err.message : 'Could not save the event.';
      setFormError(message);
      toast.error(message);
    }
  });

  const statusMutation = useMutation({
    mutationFn: (status: EventStatus) =>
      request<{ success: boolean; event: PortalEvent }>(`/api/events/${eventId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status })
      }),
    onSuccess: (_res, status) => {
      toast.success(status === 'published' ? 'Event published.' : status === 'draft' ? 'Event unpublished.' : 'Event archived.');
      setConfirmArchive(false);
      setConfirmUnpublish(false);
      qc.invalidateQueries({ queryKey: ['events'] });
      qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
      qc.invalidateQueries({ queryKey: ['event', 'audit', eventId] });
    },
    onError: (err) => toast.error(err instanceof ApiRequestError ? err.message : 'Could not change the status.')
  });

  const deleteDocMutation = useMutation({
    mutationFn: (docId: string) => request<{ success: boolean }>(`/api/events/${eventId}/documents/${docId}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('File removed.');
      qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
      qc.invalidateQueries({ queryKey: ['events'] });
    },
    onError: (err) => toast.error(err instanceof ApiRequestError ? err.message : 'Could not remove the file.')
  });

  const latestPoster = [...documents].reverse().find((d) => d.kind === 'poster') || null;
  const latestQr = [...documents].reverse().find((d) => d.kind === 'qr') || null;
  const attachments = documents.filter((d) => d.kind === 'attachment');

  // Authenticated previews for draft posters and uploaded QR images.
  useEffect(() => {
    let url = '';
    let cancelled = false;
    if (latestPoster && latestPoster.file_type.startsWith('image/')) {
      eventFileObjectUrl(event!.id, latestPoster.id)
        .then((u) => {
          if (cancelled) URL.revokeObjectURL(u);
          else {
            url = u;
            setPosterPreview(u);
          }
        })
        .catch(() => setPosterPreview(''));
    } else {
      setPosterPreview('');
    }
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [latestPoster?.id, event?.id]);

  useEffect(() => {
    let url = '';
    let cancelled = false;
    if (latestQr) {
      eventFileObjectUrl(event!.id, latestQr.id)
        .then((u) => {
          if (cancelled) URL.revokeObjectURL(u);
          else {
            url = u;
            setUploadedQrPreview(u);
          }
        })
        .catch(() => setUploadedQrPreview(''));
    } else {
      setUploadedQrPreview('');
    }
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [latestQr?.id, event?.id]);

  // Live QR preview for the registration link in the form.
  useEffect(() => {
    const url = form.registrationUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      setGeneratedQr(null);
      setQrError('');
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      makeQrPng(url)
        .then((result) => {
          if (!cancelled) {
            setGeneratedQr(result);
            setQrError('');
          }
        })
        .catch(() => {
          if (!cancelled) {
            setGeneratedQr(null);
            setQrError('Could not generate a QR code for this link.');
          }
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [form.registrationUrl]);

  function setField(key: EventFormField, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleExtract(file: File | null) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      setExtractResult({
        fields: {},
        found: [],
        missing: [...EVENT_FORM_FIELDS],
        rawText: '',
        note: 'Image posters and other files need manual entry. Fill the form from the poster and check every field.'
      });
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      toast.error('The PDF is larger than 15 MB.');
      return;
    }
    setExtracting(true);
    setExtractResult(null);
    try {
      const result = await extractEventFromPdf(file);
      setExtractResult(result);
      applyExtraction(result, overwrite);
    } catch {
      toast.error('Could not read the PDF. Fill the form manually from the poster.');
    } finally {
      setExtracting(false);
      if (pdfInput.current) pdfInput.current.value = '';
    }
  }

  function applyExtraction(result: ExtractedEvent, replace: boolean) {
    let filled = 0;
    setForm((prev) => {
      const next = { ...prev };
      for (const key of EVENT_FORM_FIELDS) {
        const value = result.fields[key];
        if (!value) continue;
        if (replace || !prev[key].trim()) {
          next[key] = value;
          filled++;
        }
      }
      return next;
    });
    if (filled === 0) toast.info('No empty field could be filled from this PDF.');
    else toast.success(`${filled} field${filled === 1 ? '' : 's'} filled from the PDF. Check them before saving.`);
  }

  async function uploadFile(file: File | null, kind: 'poster' | 'attachment' | 'qr') {
    if (!file || !event) return;
    if (!UPLOAD_TYPES.includes(file.type)) {
      toast.error('Only PDF, PNG, JPG, JPEG and WebP files are allowed.');
      return;
    }
    if (kind === 'qr' && file.type === 'application/pdf') {
      toast.error('A QR upload must be a PNG, JPG or WebP image.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error('File is larger than the 5 MB limit.');
      return;
    }
    setUploading(kind);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', kind);
      await requestUpload(`/api/events/${event.id}/documents`, fd);
      toast.success(kind === 'poster' ? 'Poster uploaded.' : kind === 'qr' ? 'QR image uploaded.' : 'Attachment uploaded.');
      qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
      qc.invalidateQueries({ queryKey: ['events'] });
      qc.invalidateQueries({ queryKey: ['event', 'audit', eventId] });
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : 'Upload failed.');
    } finally {
      setUploading('');
    }
  }

  if (!isNew && detailQuery.isLoading) return <SkeletonList count={4} />;
  if (!isNew && (detailQuery.isError || !event)) {
    const err = detailQuery.error;
    const notAllowed = err instanceof ApiRequestError && err.status === 403;
    return (
      <Card>
        <CardContent className="py-10 text-center">
          <p className="font-display text-lg">{notAllowed ? 'You do not have access' : 'Event not found'}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {err instanceof ApiRequestError ? err.message : 'This event could not be loaded.'}
          </p>
          <Link to="/admin/events" className="mt-4 inline-block">
            <Button size="sm" variant="outline">Back to manage events</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const status = event?.status;
  const canPublish = can('events.publish');
  const canArchive = can('events.archive');
  const canManageDocs = can('events.manage_documents');
  const canManageQr = can('events.manage_qr');
  const canViewAudit = caps.canViewEvent(event?.created_by ?? null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/admin/events" className="text-sm font-medium text-accent-600 hover:underline">
          ← Back to manage events
        </Link>
        {event && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={EVENT_STATUS_TONE[event.status] || 'default'}>{event.status}</Badge>
            <span className="text-[12px] text-muted-foreground">{deadlineText(event)}</span>
          </div>
        )}
      </div>

      <header className="border-b border-line pb-4">
        <p className="text-[12px] font-semibold text-accent-600">Event management</p>
        <h1 className="mt-2 page-title">{isNew ? 'New event' : 'Edit event'}</h1>
        <p className="page-sub">
          Save as a draft first. Publishing is a separate action and needs the publish permission. Nothing is
          published automatically.
        </p>
      </header>

      {!canSave && (
        <div className="border border-warning/40 bg-warning/5 p-4 text-[13px]">
          You do not have permission to {isNew ? 'create events' : caps.canEdit(event?.created_by ?? null) ? 'edit events' : 'edit this event (you can edit only events you created)'}.
          You can read the details, but saving is disabled.
        </div>
      )}

      {event && (
        <div className="flex flex-wrap gap-2">
          {status === 'draft' && canPublish && (
            <Button size="sm" disabled={statusMutation.isPending} onClick={() => statusMutation.mutate('published')}>
              Publish event
            </Button>
          )}
          {status === 'published' && canPublish && (
            <Button size="sm" variant="outline" onClick={() => setConfirmUnpublish(true)}>
              Unpublish
            </Button>
          )}
          {status === 'archived' && canPublish && (
            <Button size="sm" variant="outline" disabled={statusMutation.isPending} onClick={() => statusMutation.mutate('published')}>
              Publish again
            </Button>
          )}
          {status !== 'archived' && canArchive && (
            <Button size="sm" variant="outline" onClick={() => setConfirmArchive(true)}>
              Archive
            </Button>
          )}
          {status === 'published' && (
            <Link to={`/events/${event.id}`}>
              <Button size="sm" variant="ghost">View public page</Button>
            </Link>
          )}
        </div>
      )}

      {/* PDF extraction */}
      <Card>
        <CardHeader>
          <CardTitle>Extract details from a PDF or poster</CardTitle>
          <CardDescription>
            Optional. Choose a text PDF (or poster PDF) and the form is filled with the details found in the file.
            Only empty fields are filled unless you tick overwrite. Check every value before saving.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={pdfInput}
              type="file"
              accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"
              className="max-w-xs text-[13px]"
              aria-label="PDF or poster to extract"
              onChange={(e) => handleExtract(e.target.files?.[0] ?? null)}
              disabled={extracting}
            />
            {extracting && <span className="text-[12.5px] text-muted-foreground">Reading the PDF…</span>}
            <label className="flex items-center gap-1.5 text-[12.5px]">
              <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
              Overwrite fields that already have text
            </label>
          </div>
          {extractResult && (
            <div className="border border-line bg-muted/40 p-3 text-[12.5px]">
              <p className="font-medium">{extractResult.note}</p>
              {extractResult.found.length > 0 && (
                <p className="mt-1.5">
                  <span className="font-semibold text-success">Found:</span> {extractResult.found.join(', ')}
                </p>
              )}
              {extractResult.missing.length > 0 && (
                <p className="mt-1">
                  <span className="font-semibold text-warning">Not extracted — fill these yourself:</span>{' '}
                  {extractResult.missing.join(', ')}
                </p>
              )}
              {extractResult.found.length > 0 && (
                <Button size="sm" variant="outline" className="mt-2" onClick={() => applyExtraction(extractResult, overwrite)}>
                  Apply extracted fields again
                </Button>
              )}
              {extractResult.rawText && (
                <details className="mt-2">
                  <summary className="cursor-pointer font-medium text-accent-600">Show extracted text</summary>
                  <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap border border-line bg-card p-2 text-[11.5px]">
                    {extractResult.rawText}
                  </pre>
                </details>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSave) return;
          setFormError('');
          saveMutation.mutate(form);
        }}
      >
        <Card>
          <CardHeader>
            <CardTitle>Event details</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-3 sm:grid-cols-2">
              {FIELD_META.map((meta) => {
                const id = `event-${meta.key}`;
                return (
                  <div key={meta.key} className={meta.long ? 'sm:col-span-2' : ''}>
                    <label htmlFor={id} className="mb-1 block text-[12.5px] font-medium">
                      {meta.label}
                      {meta.required && <span className="text-danger"> *</span>}
                    </label>
                    {meta.long ? (
                      <textarea
                        id={id}
                        value={form[meta.key]}
                        onChange={(e) => setField(meta.key, e.target.value)}
                        rows={meta.key === 'description' ? 6 : 3}
                        disabled={!canSave}
                        className="w-full rounded-md border border-line bg-card px-3 py-2 text-[13.5px] disabled:opacity-70"
                      />
                    ) : meta.key === 'eventMode' ? (
                      <select
                        id={id}
                        value={form.eventMode}
                        onChange={(e) => setField('eventMode', e.target.value)}
                        disabled={!canSave}
                        className="h-10 w-full rounded-md border border-line bg-card px-3 text-sm disabled:opacity-70"
                      >
                        <option value="">Not specified</option>
                        <option value="online">Online</option>
                        <option value="offline">Offline / in person</option>
                        <option value="hybrid">Hybrid</option>
                      </select>
                    ) : meta.key === 'applicationDeadline' ? (
                      <Input
                        id={id}
                        type="datetime-local"
                        value={form.applicationDeadline}
                        onChange={(e) => setField('applicationDeadline', e.target.value)}
                        disabled={!canSave}
                      />
                    ) : (
                      <Input
                        id={id}
                        value={form[meta.key]}
                        onChange={(e) => setField(meta.key, e.target.value)}
                        disabled={!canSave}
                        placeholder={meta.key === 'timezone' ? 'Asia/Kolkata' : undefined}
                      />
                    )}
                    {meta.hint && <p className="mt-1 text-[11.5px] text-muted-foreground">{meta.hint}</p>}
                  </div>
                );
              })}
            </div>
            {formError && <p className="mt-3 text-[13px] font-medium text-danger">{formError}</p>}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={!canSave || saveMutation.isPending}>
                {saveMutation.isPending ? 'Saving…' : isNew ? 'Save as draft' : 'Save changes'}
              </Button>
              {isNew && <span className="text-[12px] text-muted-foreground">New events are always saved as drafts.</span>}
              {!isNew && form.applicationDeadline && (
                <span className="text-[12px] text-muted-foreground">
                  Deadline in your local time. Set the timezone field to match the official deadline.
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      </form>

      {isNew ? (
        <Card>
          <CardContent className="p-4 text-[13px] text-muted-foreground">
            Save the draft first to upload a poster, PDF attachments and QR images, and to see the audit history.
          </CardContent>
        </Card>
      ) : (
        event && (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Poster and attachments</CardTitle>
                <CardDescription>PDF, PNG, JPG, JPEG or WebP. Maximum 5 MB per file. Files are stored privately.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="mb-1.5 text-[12.5px] font-semibold">Poster</p>
                  {latestPoster ? (
                    <div className="flex flex-wrap items-start gap-3 border border-line p-3">
                      {posterPreview ? (
                        <img src={posterPreview} alt="Event poster preview" className="max-h-48 border border-line bg-muted object-contain" />
                      ) : (
                        <div className="flex h-24 w-36 items-center justify-center border border-line bg-muted text-[11.5px] text-muted-foreground">
                          {latestPoster.file_type === 'application/pdf' ? 'PDF poster' : 'No preview'}
                        </div>
                      )}
                      <div className="space-y-2">
                        <p className="text-[13px] font-medium">{latestPoster.file_name}</p>
                        <p className="text-[11.5px] text-muted-foreground">
                          {(latestPoster.file_size / 1024 / 1024).toFixed(2)} MB · uploaded {new Date(latestPoster.created_at).toLocaleString('en-IN')}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant="outline" onClick={() => openEventFile(event.id, latestPoster.id).catch(() => toast.error('Could not open the poster.'))}>
                            Open
                          </Button>
                          {canManageDocs && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={deleteDocMutation.isPending}
                              onClick={() => {
                                if (window.confirm('Remove the poster from this event?')) deleteDocMutation.mutate(latestPoster.id);
                              }}
                            >
                              Remove poster
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[12.5px] text-muted-foreground">No poster uploaded.</p>
                  )}
                  {canManageDocs && (
                    <div className="mt-2">
                      <input
                        ref={posterInput}
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
                        disabled={uploading === 'poster'}
                        onChange={(e) => {
                          uploadFile(e.target.files?.[0] ?? null, 'poster');
                          e.target.value = '';
                        }}
                        className="text-[12.5px]"
                        aria-label="Upload poster"
                      />
                      <p className="mt-1 text-[11.5px] text-muted-foreground">
                        {latestPoster ? 'Uploading a new poster replaces the current one.' : 'Upload an image or PDF poster.'}
                      </p>
                    </div>
                  )}
                </div>

                <div className="border-t border-line pt-3">
                  <p className="mb-1.5 text-[12.5px] font-semibold">Attachments ({attachments.length})</p>
                  {attachments.length === 0 ? (
                    <p className="text-[12.5px] text-muted-foreground">No attachments.</p>
                  ) : (
                    <ul className="space-y-2">
                      {attachments.map((doc) => (
                        <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 border border-line p-2.5">
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-medium">{doc.file_name}</p>
                            <p className="text-[11.5px] text-muted-foreground">{(doc.file_size / 1024 / 1024).toFixed(2)} MB</p>
                          </div>
                          <div className="flex gap-2">
                            <Button size="sm" variant="outline" onClick={() => openEventFile(event.id, doc.id).catch(() => toast.error('Could not open the file.'))}>
                              Open
                            </Button>
                            {canManageDocs && (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={deleteDocMutation.isPending}
                                onClick={() => {
                                  if (window.confirm(`Remove "${doc.file_name}"?`)) deleteDocMutation.mutate(doc.id);
                                }}
                              >
                                Remove
                              </Button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  {canManageDocs && (
                    <div className="mt-2">
                      <input
                        ref={attachmentInput}
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
                        disabled={uploading === 'attachment'}
                        onChange={(e) => {
                          uploadFile(e.target.files?.[0] ?? null, 'attachment');
                          e.target.value = '';
                        }}
                        className="text-[12.5px]"
                        aria-label="Upload attachment"
                      />
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>QR code</CardTitle>
                <CardDescription>
                  The system generates a QR code from the official registration link and checks that it decodes to
                  the same link. You can also upload an existing QR image, replace it or remove it.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {generatedQr ? (
                  <div>
                    <p className="mb-1.5 text-[12.5px] font-semibold">Generated from the registration link</p>
                    <img src={generatedQr.dataUrl} alt="Generated QR code" className="h-40 w-40 border border-line bg-white p-2" />
                    {generatedQr.verified ? (
                      <p className="mt-1.5 text-[12px] font-medium text-success">
                        Verified: the QR image decodes to {form.registrationUrl.trim()}
                      </p>
                    ) : (
                      <p className="mt-1.5 text-[12px] font-medium text-warning">
                        Not verified: the decoded value was {generatedQr.decodedText || 'empty'}. Check the link.
                      </p>
                    )}
                    <div className="mt-2">
                      <Button size="sm" variant="outline" onClick={() => downloadBlob(generatedQr.blob, `${event.slug}-qr.png`)}>
                        Download PNG
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[12.5px] text-muted-foreground">
                    {qrError || 'Add a valid official registration link in the form above to generate a QR code.'}
                  </p>
                )}

                <div className="border-t border-line pt-3">
                  <p className="mb-1.5 text-[12.5px] font-semibold">Uploaded QR image</p>
                  {latestQr ? (
                    <div className="flex flex-wrap items-start gap-3 border border-line p-3">
                      {uploadedQrPreview && (
                        <img src={uploadedQrPreview} alt="Uploaded QR preview" className="h-32 w-32 border border-line bg-white p-1" />
                      )}
                      <div className="space-y-2">
                        <p className="text-[13px] font-medium">{latestQr.file_name}</p>
                        <p className="text-[11.5px] text-muted-foreground">
                          {(latestQr.file_size / 1024 / 1024).toFixed(2)} MB · this image is shown to students
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant="outline" onClick={() => downloadEventFile(event.id, latestQr.id, latestQr.file_name).catch(() => toast.error('Download failed.'))}>
                            Download
                          </Button>
                          {canManageQr && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={deleteDocMutation.isPending}
                              onClick={() => {
                                if (window.confirm('Remove the uploaded QR image from this event?')) deleteDocMutation.mutate(latestQr.id);
                              }}
                            >
                              Remove QR
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[12.5px] text-muted-foreground">No QR image uploaded.</p>
                  )}
                  {canManageQr && (
                    <div className="mt-2">
                      <input
                        ref={qrInput}
                        type="file"
                        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                        disabled={uploading === 'qr'}
                        onChange={(e) => {
                          uploadFile(e.target.files?.[0] ?? null, 'qr');
                          e.target.value = '';
                        }}
                        className="text-[12.5px]"
                        aria-label="Upload QR image"
                      />
                      <p className="mt-1 text-[11.5px] text-muted-foreground">
                        {latestQr ? 'Uploading a new image replaces the current QR image.' : 'Upload the QR image from the official poster.'}
                      </p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {canViewAudit && (
              <Card>
                <CardHeader>
                  <CardTitle>Audit history</CardTitle>
                </CardHeader>
                <CardContent>
                  <EventHistory eventId={event.id} />
                </CardContent>
              </Card>
            )}
          </>
        )
      )}

      {confirmArchive && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md border border-line bg-card p-5 shadow-dossier">
            <h2 className="font-display text-xl">Archive this event?</h2>
            <p className="mt-2 text-[13.5px] text-muted-foreground">
              The event will no longer appear to students. You can publish it again later.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmArchive(false)} disabled={statusMutation.isPending}>Cancel</Button>
              <Button variant="destructive" onClick={() => statusMutation.mutate('archived')} disabled={statusMutation.isPending}>
                {statusMutation.isPending ? 'Working…' : 'Archive event'}
              </Button>
            </div>
          </div>
        </div>
      )}
      {confirmUnpublish && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md border border-line bg-card p-5 shadow-dossier">
            <h2 className="font-display text-xl">Unpublish this event?</h2>
            <p className="mt-2 text-[13.5px] text-muted-foreground">
              The event goes back to draft and is removed from the student Events page until you publish it again.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmUnpublish(false)} disabled={statusMutation.isPending}>Cancel</Button>
              <Button variant="destructive" onClick={() => statusMutation.mutate('draft')} disabled={statusMutation.isPending}>
                {statusMutation.isPending ? 'Working…' : 'Unpublish'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
