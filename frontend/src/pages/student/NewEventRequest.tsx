import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request } from '../../lib/api';
import { useDraftAutosave } from '../../hooks/useIndexedDB';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import type { EventRequest } from '@shared/types';

const EventFormSchema = z.object({
  eventName: z.string().min(3).max(150),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  venue: z.string().min(2).max(150),
  purpose: z.string().min(10).max(500),
  details: z.string().min(10).max(2000)
});

type EventFormInput = z.infer<typeof EventFormSchema>;

export function NewEventRequest() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [submitting, setSubmitting] = useState(false);
  const [resumeDraft, setResumeDraft] = useState(false);

  const { saveDraft, loadDraft, clearDraft } = useDraftAutosave('draft:new-event');

  const form = useForm<EventFormInput>({
    resolver: zodResolver(EventFormSchema),
    defaultValues: { eventName: '', startDate: '', endDate: '', venue: '', purpose: '', details: '' }
  });
  const { register, handleSubmit, setValue, watch, formState: { errors, isDirty } } = form;

  const values = watch();

  // Load draft on mount
  useEffect(() => {
    loadDraft().then((draft) => {
      if (draft && typeof draft === 'object') {
        const d = draft as Partial<EventFormInput>;
        if (d.eventName || d.startDate || d.venue) {
          setResumeDraft(true);
          setTimeout(() => {
            if (d.eventName) setValue('eventName', d.eventName);
            if (d.startDate) setValue('startDate', d.startDate);
            if (d.endDate) setValue('endDate', d.endDate);
            if (d.venue) setValue('venue', d.venue);
            if (d.purpose) setValue('purpose', d.purpose);
            if (d.details) setValue('details', d.details);
          }, 0);
        }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Autosave loop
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
    <Card className="mx-auto max-w-2xl">
      <CardHeader>
        <CardTitle>New external event request</CardTitle>
        <CardDescription>
          You will need approvals from the Student Counsellor, Prof. Laukya, and Prof. Raju.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {resumeDraft && (
          <div className="mb-4 rounded-md bg-primary-50 p-3 text-sm text-primary-700 dark:bg-primary-950 dark:text-primary-300">
            Draft restored. Pick up where you left off.
          </div>
        )}
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div>
            <label htmlFor="eventName" className="mb-1 block text-sm font-medium">Event name</label>
            <Input id="eventName" {...register('eventName')} aria-invalid={!!errors.eventName} />
            {errors.eventName && <p className="mt-1 text-xs text-red-600">{errors.eventName.message}</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="startDate" className="mb-1 block text-sm font-medium">Start date</label>
              <Input id="startDate" type="date" {...register('startDate')} aria-invalid={!!errors.startDate} />
              {errors.startDate && <p className="mt-1 text-xs text-red-600">{errors.startDate.message}</p>}
            </div>
            <div>
              <label htmlFor="endDate" className="mb-1 block text-sm font-medium">End date</label>
              <Input id="endDate" type="date" {...register('endDate')} aria-invalid={!!errors.endDate} />
              {errors.endDate && <p className="mt-1 text-xs text-red-600">{errors.endDate.message}</p>}
            </div>
          </div>

          <div>
            <label htmlFor="venue" className="mb-1 block text-sm font-medium">Venue / location</label>
            <Input id="venue" {...register('venue')} aria-invalid={!!errors.venue} />
            {errors.venue && <p className="mt-1 text-xs text-red-600">{errors.venue.message}</p>}
          </div>

          <div>
            <label htmlFor="purpose" className="mb-1 block text-sm font-medium">Purpose</label>
            <Textarea id="purpose" rows={2} {...register('purpose')} aria-invalid={!!errors.purpose} />
            {errors.purpose && <p className="mt-1 text-xs text-red-600">{errors.purpose.message}</p>}
          </div>

          <div>
            <label htmlFor="details" className="mb-1 block text-sm font-medium">Event details</label>
            <Textarea id="details" rows={4} {...register('details')} aria-invalid={!!errors.details} />
            {errors.details && <p className="mt-1 text-xs text-red-600">{errors.details.message}</p>}
          </div>

          <div className="flex items-center justify-between border-t pt-4">
            <p className="text-xs text-muted-foreground">
              {navigator.onLine ? 'Connection: online' : 'Offline — draft will be kept locally'}
            </p>
            <Button type="submit" disabled={submitting || mutation.isPending}>
              {submitting || mutation.isPending ? 'Submitting…' : 'Submit request'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}