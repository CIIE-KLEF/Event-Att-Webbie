import { useEffect, useState } from 'react';
import { phoneField, yearField } from '@cii/shared';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, requestUpload } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { useDraftAutosave } from '../../hooks/useIndexedDB';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';

const MedicalFormSchema = z.object({
  leaveStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  leaveEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().min(10).max(1000),
  patientName: z.string().min(2, 'Your name is required'),
  patientId: z.string().min(1, 'Your student ID is required'),
  patientPhone: phoneField,
  patientYear: yearField
});

type MedicalFormInput = z.infer<typeof MedicalFormSchema>;

const MAX_SIZE = 3 * 1024 * 1024;

export function NewMedicalLeave() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { profile } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { saveDraft, loadDraft, clearDraft } = useDraftAutosave('draft:new-medical');

  const form = useForm<MedicalFormInput>({
    resolver: zodResolver(MedicalFormSchema),
    defaultValues: {
      leaveStart: '',
      leaveEnd: '',
      reason: '',
      patientName: profile?.name || '',
      patientId: profile?.student_id || '',
      patientPhone: profile?.phone || '',
      patientYear: profile?.year || ''
    }
  });
  const { register, handleSubmit, setValue, watch, formState: { isDirty, errors } } = form;

  useEffect(() => {
    if (!profile) return;
    if (profile.name) setValue('patientName', profile.name);
    if (profile.student_id) setValue('patientId', profile.student_id);
    if (profile.phone) setValue('patientPhone', profile.phone);
    if (profile.year) setValue('patientYear', profile.year);
  }, [profile, setValue]);

  const values = watch();

  useEffect(() => {
    loadDraft().then((draft) => {
      if (draft && typeof draft === 'object') {
        const d = draft as Partial<MedicalFormInput> & { _ts?: number };
        if (d.leaveStart || d.reason) {
          setTimeout(() => {
            (Object.keys(MedicalFormSchema.shape) as Array<keyof MedicalFormInput>).forEach((key) => {
              if (typeof d[key] === 'string') setValue(key, d[key] as string);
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
      toast.error(`File is ${(f.size / 1024 / 1024).toFixed(1)} MB. Maximum is 3 MB.`);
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
      toast.error('Please attach your medical proof PDF (up to 3 MB).');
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
    <div className="space-y-6">
      <header className="max-w-[680px] border-b border-line pb-5">
        <h1 className="page-title">Medical leave</h1>
        <p className="page-sub">
          Any one of the Student Counsellor, Prof. Raju, or Dr. Suresh can decide your request. Attach
          one PDF as proof, up to 3 MB.
        </p>
      </header>

      <form onSubmit={onSubmit} className="max-w-[680px] space-y-6" noValidate>
        <Card>
          <CardHeader><CardTitle>Your details</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="patientName" className="label">Full name</label>
              <Input id="patientName" {...register('patientName')} aria-invalid={!!errors.patientName} />
              {errors.patientName && <p className="field-error">{errors.patientName.message}</p>}
            </div>
            <div>
              <label htmlFor="patientId" className="label">Student ID</label>
              <Input id="patientId" {...register('patientId')} aria-invalid={!!errors.patientId} />
              {errors.patientId && <p className="field-error">{errors.patientId.message}</p>}
            </div>
            <div>
              <label htmlFor="patientPhone" className="label">Phone number</label>
              <Input id="patientPhone" type="tel" inputMode="numeric" maxLength={10} {...register('patientPhone')} aria-invalid={!!errors.patientPhone} />
              {errors.patientPhone && <p className="field-error">{errors.patientPhone.message}</p>}
            </div>
            <div>
              <label htmlFor="patientYear" className="label">Year</label>
              <Input id="patientYear" placeholder="Y23 / Y24 / Y25" maxLength={3} {...register('patientYear')} aria-invalid={!!errors.patientYear} />
              {errors.patientYear && <p className="field-error">{errors.patientYear.message}</p>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Leave details</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="leaveStart" className="label">Leave start date</label>
                <Input id="leaveStart" type="date" {...register('leaveStart')} aria-invalid={!!errors.leaveStart} />
                {errors.leaveStart && <p className="field-error">{errors.leaveStart.message}</p>}
              </div>
              <div>
                <label htmlFor="leaveEnd" className="label">Leave end date</label>
                <Input id="leaveEnd" type="date" {...register('leaveEnd')} aria-invalid={!!errors.leaveEnd} />
                {errors.leaveEnd && <p className="field-error">{errors.leaveEnd.message}</p>}
              </div>
            </div>

            <div>
              <label htmlFor="reason" className="label">Reason for leave</label>
              <Textarea id="reason" rows={3} {...register('reason')} aria-invalid={!!errors.reason} />
              {errors.reason && <p className="field-error">{errors.reason.message}</p>}
            </div>

            <div>
              <label htmlFor="medicalFile" className="label">Medical proof (PDF, max 3 MB)</label>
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
          </CardContent>
        </Card>

        <div className="flex items-center justify-between border-t border-line pt-4">
          <p className="text-xs text-muted-foreground">
            {navigator.onLine ? 'Connection: online' : 'Offline — cannot submit'}
          </p>
          <Button type="submit" disabled={submitting || mutation.isPending}>
            {submitting || mutation.isPending ? 'Submitting…' : 'Submit request'}
          </Button>
        </div>
      </form>
    </div>
  );
}
