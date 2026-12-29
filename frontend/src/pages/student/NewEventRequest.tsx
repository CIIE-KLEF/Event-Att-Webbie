import { useEffect, useState } from 'react';
import { phoneField, yearField } from '@cii/shared';
import { useNavigate } from 'react-router-dom';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { useDraftAutosave } from '../../hooks/useIndexedDB';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import type { EventRequest } from '@shared/types';

const memberSchema = z.object({
  name: z.string().min(2, 'Name is required'),
  id: z.string().min(1, 'ID is required'),
  phone: phoneField,
  year: yearField
});

const EventFormSchema = z.object({
  eventName: z.string().min(3).max(150),
  eventCategory: z.string().max(80).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  venue: z.string().min(2).max(150),
  purpose: z.string().min(10).max(500),
  details: z.string().min(10).max(2000),
  requesterName: z.string().min(2, 'Your name is required'),
  requesterId: z.string().min(1, 'Your student ID is required'),
  requesterPhone: phoneField,
  requesterYear: yearField,
  teamName: z.string().min(2, 'Team name is required').max(100),
  teamLeaderName: z.string().min(2, 'Team leader name is required'),
  teamLeaderId: z.string().min(1, 'Team leader ID is required'),
  teamLeaderPhone: phoneField,
  teamLeaderYear: yearField,
  members: z.array(memberSchema).max(30)
});

type EventFormInput = z.infer<typeof EventFormSchema>;

export function NewEventRequest() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { profile } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [resumeDraft, setResumeDraft] = useState(false);

  const { saveDraft, loadDraft, clearDraft } = useDraftAutosave('draft:new-event');

  const form = useForm<EventFormInput>({
    resolver: zodResolver(EventFormSchema),
    defaultValues: {
      eventName: '',
      eventCategory: '',
      startDate: '',
      endDate: '',
      venue: '',
      purpose: '',
      details: '',
      requesterName: profile?.name || '',
      requesterId: profile?.student_id || '',
      requesterPhone: profile?.phone || '',
      requesterYear: profile?.year || '',
      teamName: '',
      teamLeaderName: '',
      teamLeaderId: '',
      teamLeaderPhone: '',
      teamLeaderYear: '',
      members: []
    }
  });
  const { register, handleSubmit, setValue, watch, control, formState: { errors, isDirty } } = form;
  const { fields, append, remove } = useFieldArray({ control, name: 'members' });

  // Fill new details when the profile loads.
  useEffect(() => {
    if (!profile) return;
    if (profile.name) setValue('requesterName', profile.name);
    if (profile.student_id) setValue('requesterId', profile.student_id);
    if (profile.phone) setValue('requesterPhone', profile.phone);
    if (profile.year) setValue('requesterYear', profile.year);
  }, [profile, setValue]);

  const values = watch();

  useEffect(() => {
    loadDraft().then((draft) => {
      if (draft && typeof draft === 'object') {
        const d = draft as Partial<EventFormInput>;
        if (d.eventName || d.teamName) {
          setResumeDraft(true);
          setTimeout(() => {
            Object.entries(d).forEach(([key, value]) => {
              if (key === '_ts') return;
              if (key === 'members' && Array.isArray(value)) {
                setValue('members', value as EventFormInput['members']);
              } else if (typeof value === 'string' && key in EventFormSchema.shape) {
                setValue(key as keyof EventFormInput, value as never);
              }
            });
          }, 0);
        }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isDirty) return;
    const interval = setInterval(() => {
      saveDraft({ ...values, _ts: Date.now() });
    }, 3000);
    return () => clearInterval(interval);
  }, [isDirty, values, saveDraft]);

  const mutation = useMutation({
    mutationFn: async (payload: EventFormInput) => {
      const idempotencyKey = crypto.randomUUID();
      return request<{ success: boolean; request: EventRequest }>('/api/requests/event', {
        method: 'POST',
        body: JSON.stringify({ ...payload, idempotencyKey })
      });
    },
    onSuccess: (data) => {
      clearDraft();
      queryClient.invalidateQueries({ queryKey: ['requests'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      toast.success('Event request submitted successfully.');
      navigate(`/event/${data.request.id}`);
    },
    onError: (err: unknown) => {
      const message = err instanceof Error ? err.message : 'Submission failed. Your draft has been saved locally.';
      toast.error(message);
      setSubmitting(false);
    }
  });

  const onSubmit = handleSubmit((data) => {
    if (navigator.onLine === false) {
      toast.error('You are offline. Your draft is saved locally. Reconnect before submitting.');
      return;
    }
    setSubmitting(true);
    mutation.mutate(data);
  });

  return (
    <div className="space-y-6">
      <header className="max-w-[760px] border-b border-line pb-5">
        <h1 className="page-title">New event request</h1>
        <p className="page-sub">
          External activities need approval from the Student Counsellor, Prof. Laukya, and Prof. Raju.
        </p>
      </header>

      <form onSubmit={onSubmit} className="max-w-[760px] space-y-6" noValidate>
        {resumeDraft && (
          <div className="border border-accent-600/25 bg-accent-50 p-3 text-sm text-accent-700">
            Draft restored. Pick up where you left off.
          </div>
        )}

        <Card>
          <CardHeader><CardTitle>Your details</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="requesterName" className="label">Full name</label>
              <Input id="requesterName" {...register('requesterName')} aria-invalid={!!errors.requesterName} />
              {errors.requesterName && <p className="field-error">{errors.requesterName.message}</p>}
            </div>
            <div>
              <label htmlFor="requesterId" className="label">Student ID</label>
              <Input id="requesterId" {...register('requesterId')} aria-invalid={!!errors.requesterId} />
              {errors.requesterId && <p className="field-error">{errors.requesterId.message}</p>}
            </div>
            <div>
              <label htmlFor="requesterPhone" className="label">Phone number</label>
              <Input id="requesterPhone" type="tel" inputMode="numeric" maxLength={10} {...register('requesterPhone')} aria-invalid={!!errors.requesterPhone} />
              {errors.requesterPhone && <p className="field-error">{errors.requesterPhone.message}</p>}
            </div>
            <div>
              <label htmlFor="requesterYear" className="label">Year</label>
              <Input id="requesterYear" placeholder="Y23 / Y24 / Y25" maxLength={3} {...register('requesterYear')} aria-invalid={!!errors.requesterYear} />
              {errors.requesterYear && <p className="field-error">{errors.requesterYear.message}</p>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Event details</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label htmlFor="eventName" className="label">Event name</label>
              <Input id="eventName" {...register('eventName')} aria-invalid={!!errors.eventName} />
              {errors.eventName && <p className="field-error">{errors.eventName.message}</p>}
            </div>

            <div>
              <label htmlFor="eventCategory" className="label">Event category (optional)</label>
              <Input id="eventCategory" placeholder="e.g. Hackathon, Conference, Workshop, Sports" {...register('eventCategory')} aria-invalid={!!errors.eventCategory} />
              {errors.eventCategory && <p className="field-error">{errors.eventCategory.message}</p>}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="startDate" className="label">Start date</label>
                <Input id="startDate" type="date" {...register('startDate')} aria-invalid={!!errors.startDate} />
                {errors.startDate && <p className="field-error">{errors.startDate.message}</p>}
              </div>
              <div>
                <label htmlFor="endDate" className="label">End date</label>
                <Input id="endDate" type="date" {...register('endDate')} aria-invalid={!!errors.endDate} />
                {errors.endDate && <p className="field-error">{errors.endDate.message}</p>}
              </div>
            </div>

            <div>
              <label htmlFor="venue" className="label">Venue / location</label>
              <Input id="venue" {...register('venue')} aria-invalid={!!errors.venue} />
              {errors.venue && <p className="field-error">{errors.venue.message}</p>}
            </div>

            <div>
              <label htmlFor="purpose" className="label">Purpose</label>
              <Textarea id="purpose" rows={2} {...register('purpose')} aria-invalid={!!errors.purpose} />
              {errors.purpose && <p className="field-error">{errors.purpose.message}</p>}
            </div>

            <div>
              <label htmlFor="details" className="label">Event details</label>
              <Textarea id="details" rows={4} {...register('details')} aria-invalid={!!errors.details} />
              {errors.details && <p className="field-error">{errors.details.message}</p>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Team details</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label htmlFor="teamName" className="label">Team name</label>
              <Input id="teamName" {...register('teamName')} aria-invalid={!!errors.teamName} />
              {errors.teamName && <p className="field-error">{errors.teamName.message}</p>}
            </div>

            <div className="border border-line p-4">
              <p className="mb-3 text-[12px] font-semibold text-accent-600">Team leader</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="teamLeaderName" className="label">Name</label>
                  <Input id="teamLeaderName" {...register('teamLeaderName')} aria-invalid={!!errors.teamLeaderName} />
                  {errors.teamLeaderName && <p className="field-error">{errors.teamLeaderName.message}</p>}
                </div>
                <div>
                  <label htmlFor="teamLeaderId" className="label">ID</label>
                  <Input id="teamLeaderId" {...register('teamLeaderId')} aria-invalid={!!errors.teamLeaderId} />
                  {errors.teamLeaderId && <p className="field-error">{errors.teamLeaderId.message}</p>}
                </div>
                <div>
                  <label htmlFor="teamLeaderPhone" className="label">Phone number</label>
                  <Input id="teamLeaderPhone" type="tel" inputMode="numeric" maxLength={10} {...register('teamLeaderPhone')} aria-invalid={!!errors.teamLeaderPhone} />
                  {errors.teamLeaderPhone && <p className="field-error">{errors.teamLeaderPhone.message}</p>}
                </div>
                <div>
                  <label htmlFor="teamLeaderYear" className="label">Year</label>
                  <Input id="teamLeaderYear" placeholder="Y23 / Y24 / Y25" maxLength={3} {...register('teamLeaderYear')} aria-invalid={!!errors.teamLeaderYear} />
                  {errors.teamLeaderYear && <p className="field-error">{errors.teamLeaderYear.message}</p>}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[12px] font-semibold text-accent-600">Team members</p>
                <Button variant="outline" size="sm" onClick={() => append({ name: '', id: '', phone: '', year: '' })}>
                  Add member
                </Button>
              </div>

              {fields.length === 0 && (
                <p className="text-[13px] text-muted-foreground">
                  No other members. Add each member with name, ID, phone and year.
                </p>
              )}

              {fields.map((field, index) => (
                <div key={field.id} className="border border-line p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[12.5px] font-semibold">Member {index + 1}</p>
                    <Button variant="ghost" size="sm" onClick={() => remove(index)}>Remove</Button>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor={`member-name-${index}`} className="label">Name</label>
                      <Input id={`member-name-${index}`} {...register(`members.${index}.name`)} />
                      {errors.members?.[index]?.name && <p className="field-error">{errors.members[index]?.name?.message}</p>}
                    </div>
                    <div>
                      <label htmlFor={`member-id-${index}`} className="label">ID</label>
                      <Input id={`member-id-${index}`} {...register(`members.${index}.id`)} />
                      {errors.members?.[index]?.id && <p className="field-error">{errors.members[index]?.id?.message}</p>}
                    </div>
                    <div>
                      <label htmlFor={`member-phone-${index}`} className="label">Phone number</label>
                      <Input id={`member-phone-${index}`} type="tel" inputMode="numeric" maxLength={10} {...register(`members.${index}.phone`)} />
                      {errors.members?.[index]?.phone && <p className="field-error">{errors.members[index]?.phone?.message}</p>}
                    </div>
                    <div>
                      <label htmlFor={`member-year-${index}`} className="label">Year</label>
                      <Input id={`member-year-${index}`} {...register(`members.${index}.year`)} />
                      {errors.members?.[index]?.year && <p className="field-error">{errors.members[index]?.year?.message}</p>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <div className="flex items-center justify-between border-t border-line pt-4">
          <p className="text-xs text-muted-foreground">
            {navigator.onLine ? 'Connection: online' : 'Offline — draft will be kept locally'}
          </p>
          <Button type="submit" disabled={submitting || mutation.isPending}>
            {submitting || mutation.isPending ? 'Submitting…' : 'Submit request'}
          </Button>
        </div>
      </form>
    </div>
  );
}
