import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, requestUpload } from '../../lib/api';
import { useDraftAutosave } from '../../hooks/useIndexedDB';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';

const MedicalFormSchema = z.object({
  leaveStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  leaveEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().min(10).max(1000)
});

type MedicalFormInput = z.infer<typeof MedicalFormSchema>;

const MAX_SIZE = 5 * 1024 * 1024;

export function NewMedicalLeave() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { saveDraft, loadDraft, clearDraft } = useDraftAutosave('draft:new-medical');

  const form = useForm<MedicalFormInput>({
    resolver: zodResolver(MedicalFormSchema),
    defaultValues: { leaveStart: '', leaveEnd: '', reason: '' }
  });
  const { register, handleSubmit, setValue, watch, formState: { isDirty, errors } } = form;

  const values = watch();

  // Load draft on mount
  useEffect(() => {
    loadDraft().then((draft) => {
      if (draft && typeof draft === 'object') {
        const d = draft as Partial<MedicalFormInput>;
        if (d.leaveStart || d.reason) {
          setTimeout(() => {
            if (d.leaveStart) setValue('leaveStart', d.leaveStart);
            if (d.leaveEnd) setValue('leaveEnd', d.leaveEnd);
            if (d.reason) setValue('reason', d.reason);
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

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) {
      setFile(null);
      return;
    }
    if (f.type !== 'application/pdf') {
      toast.error('Only PDF files are accepted for medical proof.');
      return;
    }
    if (f.size > MAX_SIZE) {
      toast.error(`File is ${(f.size / 1024 / 1024).toFixed(1)} MB. Maximum is 5 MB.`);
      return;
    }
    setFile(f);
  }

  const mutation = useMutation({
    mutationFn: async (payload: MedicalFormInput): Promise<{ requestId: string }> => {
      const idempotencyKey = crypto.randomUUID();
      const createRes = await request<{ success: boolean; request: { id: string } }>('/api/requests/medical', {
        method: 'POST',
        body: JSON.stringify({ ...payload, idempotencyKey })
      });
      if (file) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('category', 'medical_proof');
        fd.append('requestId', createRes.request.id);
        await requestUpload('/api/documents/upload', fd);
      }
      return { requestId: createRes.request.id };
    },
    onSuccess: (data) => {
      clearDraft();
      queryClient.invalidateQueries({ queryKey: ['requests'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      toast.success('Medical leave submitted successfully.');
      navigate(`/medical/${data.requestId}`);
    },
    onError: (err: unknown) => {
      const message = err instanceof Error ? err.message : 'Submission failed. Draft saved locally.';
      toast.error(message);
      setSubmitting(false);
    }
  });

  const onSubmit = handleSubmit((payload) => {
    if (!file) {
      toast.error('Please attach your medical proof PDF (up to 5 MB).');
      return;
    }
    if (navigator.onLine === false) {
      toast.error('You are offline. Reconnect before submitting.');
      return;
    }
    setSubmitting(true);
    mutation.mutate(payload);
  });

  return (
    <Card className="mx-auto max-w-2xl">
      <CardHeader>
        <CardTitle>New medical leave request</CardTitle>
        <CardDescription>
          Any one of the Student Counsellor, Prof. Raju, or Dr. Suresh can decide your request.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="leaveStart" className="mb-1 block text-sm font-medium">Leave start date</label>
              <Input id="leaveStart" type="date" {...register('leaveStart')} aria-invalid={!!errors.leaveStart} />
              {errors.leaveStart && <p className="mt-1 text-xs text-red-600">{errors.leaveStart.message}</p>}
            </div>
            <div>
              <label htmlFor="leaveEnd" className="mb-1 block text-sm font-medium">Leave end date</label>
              <Input id="leaveEnd" type="date" {...register('leaveEnd')} aria-invalid={!!errors.leaveEnd} />
              {errors.leaveEnd && <p className="mt-1 text-xs text-red-600">{errors.leaveEnd.message}</p>}
            </div>
          </div>

          <div>
            <label htmlFor="reason" className="mb-1 block text-sm font-medium">Reason for leave</label>
            <Textarea id="reason" rows={3} {...register('reason')} aria-invalid={!!errors.reason} />
            {errors.reason && <p className="mt-1 text-xs text-red-600">{errors.reason.message}</p>}
          </div>

          <div>
            <label htmlFor="medicalFile" className="mb-1 block text-sm font-medium">Medical proof (PDF, max 5 MB)</label>
            <Input
              id="medicalFile"
              type="file"
              accept="application/pdf"
              onChange={handleFileChange}
              className="file:mr-3 file:rounded-md file:border-0 file:bg-primary-600 file:px-3 file:py-1.5 file:text-sm file:text-white"
            />
            {file && (
              <p className="mt-1 text-xs text-muted-foreground">
                Selected: {file.name} ({(file.size / 1024 / 1024).toFixed(2)} MB)
              </p>
            )}
          </div>

          <div className="flex items-center justify-between border-t pt-4">
            <p className="text-xs text-muted-foreground">
              {navigator.onLine ? 'Connection: online' : 'Offline — cannot submit'}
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