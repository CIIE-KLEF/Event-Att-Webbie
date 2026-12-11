import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { SkeletonList } from '../../components/common/Skeleton';
import type { ApprovalStep, RequestType } from '@shared/types';

interface FacultyLite {
  id: string;
  name: string;
  display_name: string | null;
  faculty_designation: string | null;
  email: string | null;
}

const DESIGNATION_OPTIONS = [
  { value: 'student_counsellor', label: 'Student Counsellor' },
  { value: 'laukya', label: 'Prof. Laukya' },
  { value: 'raju', label: 'Prof. Raju' },
  { value: 'suresh', label: 'Dr. Suresh' },
  { value: 'general_faculty', label: 'General Faculty' }
];

const keyLabel = (key: string, faculty: FacultyLite[]) => {
  if (key.startsWith('faculty:')) {
    const f = faculty.find((x) => x.id === key.slice('faculty:'.length));
    return f ? `Faculty: ${f.name}` : key;
  }
  return DESIGNATION_OPTIONS.find((d) => d.value === key)?.label || key;
};

export function ApprovalSetup() {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Record<string, ApprovalStep>>({});
  const [newType, setNewType] = useState<RequestType>('event');
  const [newOrder, setNewOrder] = useState(1);
  const [newKey, setNewKey] = useState('student_counsellor');
  const [newCallSign, setNewCallSign] = useState('');

  const { data, isLoading, isError } = useQuery({
    queryKey: ['approval-steps'],
    queryFn: () =>
      request<{ data: ApprovalStep[]; faculty: FacultyLite[] }>('/api/admin/approval-steps')
  });

  useEffect(() => {
    if (data?.data) {
      const map: Record<string, ApprovalStep> = {};
      data.data.forEach((s) => {
        map[s.id] = s;
      });
      setRows(map);
    }
  }, [data]);

  const faculty = data?.faculty || [];
  const steps = Object.values(rows).sort(
    (a, b) => a.request_type.localeCompare(b.request_type) || a.step_order - b.step_order
  );

  const saveMutation = useMutation({
    mutationFn: async (step: ApprovalStep) =>
      request(`/api/admin/approval-steps/${step.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          stepOrder: step.step_order,
          approverKey: step.approver_key,
          callSign: step.call_sign,
          active: step.active
        })
      }),
    onSuccess: () => {
      toast.success('Approval step saved.');
      queryClient.invalidateQueries({ queryKey: ['approval-steps'] });
      queryClient.invalidateQueries({ queryKey: ['approvers'] });
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not save the step.');
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => request(`/api/admin/approval-steps/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Approval step removed.');
      queryClient.invalidateQueries({ queryKey: ['approval-steps'] });
      queryClient.invalidateQueries({ queryKey: ['approvers'] });
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not remove the step.');
    }
  });

  const addMutation = useMutation({
    mutationFn: async () =>
      request('/api/admin/approval-steps', {
        method: 'POST',
        body: JSON.stringify({
          requestType: newType,
          stepOrder: Number(newOrder) || 1,
          approverKey: newKey,
          callSign: newCallSign || keyLabel(newKey, faculty),
          active: true
        })
      }),
    onSuccess: () => {
      toast.success('Approval step added.');
      setNewCallSign('');
      queryClient.invalidateQueries({ queryKey: ['approval-steps'] });
      queryClient.invalidateQueries({ queryKey: ['approvers'] });
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not add the step.');
    }
  });

  const approverSelect = (
    value: string,
    onChange: (v: string) => void,
    id: string
  ) => (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 w-full rounded-md border border-line bg-card px-2 text-sm"
    >
      <optgroup label="By designation">
        {DESIGNATION_OPTIONS.map((d) => (
          <option key={d.value} value={d.value}>{d.label}</option>
        ))}
      </optgroup>
      {faculty.length > 0 && (
        <optgroup label="One faculty member">
          {faculty.map((f) => (
            <option key={f.id} value={`faculty:${f.id}`}>{f.name}{f.email ? ` (${f.email})` : ''}</option>
          ))}
        </optgroup>
      )}
    </select>
  );

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <h1 className="page-title">Approval hierarchy</h1>
        <p className="page-sub">
          Set who approves each request type, in which order, and the call sign students see.
          A request is approved when every active step approves.
        </p>
      </header>

      {isLoading ? (
        <SkeletonList count={3} />
      ) : isError ? (
        <Card><CardContent className="py-6 text-sm text-danger">Could not load the hierarchy.</CardContent></Card>
      ) : (
        (['event', 'medical'] as RequestType[]).map((type) => {
          const typeSteps = steps.filter((s) => s.request_type === type);
          return (
            <Card key={type}>
              <CardHeader>
                <CardTitle>{type === 'event' ? 'Event requests' : 'Medical leave'}</CardTitle>
                <CardDescription>
                  {type === 'event'
                    ? 'All active steps must approve. A single rejection rejects the request.'
                    : 'Any one active step can approve or reject.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {typeSteps.length === 0 && (
                  <p className="text-sm text-muted-foreground">No steps. Students cannot get a decision yet.</p>
                )}
                {typeSteps.map((step) => (
                  <div key={step.id} className="grid gap-2 border border-line p-3 sm:grid-cols-[70px_1fr_1fr_auto]">
                    <div>
                      <label htmlFor={`order-${step.id}`} className="label text-xs">Order</label>
                      <Input
                        id={`order-${step.id}`}
                        type="number"
                        min={1}
                        max={20}
                        value={step.step_order}
                        onChange={(e) => setRows({ ...rows, [step.id]: { ...step, step_order: Number(e.target.value) || 1 } })}
                      />
                    </div>
                    <div>
                      <label htmlFor={`key-${step.id}`} className="label text-xs">Approver</label>
                      {approverSelect(step.approver_key, (v) => setRows({ ...rows, [step.id]: { ...step, approver_key: v } }), `key-${step.id}`)}
                    </div>
                    <div>
                      <label htmlFor={`sign-${step.id}`} className="label text-xs">Call sign shown to students</label>
                      <Input
                        id={`sign-${step.id}`}
                        value={step.call_sign}
                        onChange={(e) => setRows({ ...rows, [step.id]: { ...step, call_sign: e.target.value } })}
                      />
                    </div>
                    <div className="flex items-end gap-2">
                      <label className="flex items-center gap-1 pb-2 text-xs">
                        <input
                          type="checkbox"
                          checked={step.active}
                          onChange={(e) => setRows({ ...rows, [step.id]: { ...step, active: e.target.checked } })}
                        />
                        Active
                      </label>
                      <Button size="sm" onClick={() => saveMutation.mutate(step)} disabled={saveMutation.isPending}>
                        Save
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => deleteMutation.mutate(step.id)}
                        disabled={deleteMutation.isPending}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          );
        })
      )}

      <Card>
        <CardHeader>
          <CardTitle>Add approval step</CardTitle>
          <CardDescription>Use a designation, or pick one faculty member.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-[1fr_80px_1fr_1fr_auto]">
          <div>
            <label htmlFor="new-type" className="label">Request type</label>
            <select
              id="new-type"
              value={newType}
              onChange={(e) => setNewType(e.target.value as RequestType)}
              className="h-10 w-full rounded-md border border-line bg-card px-2 text-sm"
            >
              <option value="event">Event</option>
              <option value="medical">Medical</option>
            </select>
          </div>
          <div>
            <label htmlFor="new-order" className="label">Order</label>
            <Input id="new-order" type="number" min={1} max={20} value={newOrder} onChange={(e) => setNewOrder(Number(e.target.value))} />
          </div>
          <div>
            <label htmlFor="new-key" className="label">Approver</label>
            {approverSelect(newKey, setNewKey, 'new-key')}
          </div>
          <div>
            <label htmlFor="new-sign" className="label">Call sign</label>
            <Input id="new-sign" value={newCallSign} onChange={(e) => setNewCallSign(e.target.value)} placeholder="Optional" />
          </div>
          <div className="flex items-end">
            <Button onClick={() => addMutation.mutate()} disabled={addMutation.isPending}>
              {addMutation.isPending ? 'Adding…' : 'Add'}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
