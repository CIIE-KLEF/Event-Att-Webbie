import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../lib/api';
import { useAuth } from '../hooks/useAuth';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { SkeletonList } from '../components/common/Skeleton';
import type { Profile } from '@shared/types';

const DESIGNATION_LABELS: Record<string, string> = {
  student_counsellor: 'Student Counsellor',
  laukya: 'Prof. Laukya',
  raju: 'Prof. Raju',
  suresh: 'Dr. Suresh',
  general_faculty: 'General Faculty'
};

export function ProfilePage() {
  const { profile } = useAuth();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: '',
    dept: '',
    phone: '',
    year: '',
    studentId: '',
    empId: '',
    displayName: ''
  });

  const { data, isLoading } = useQuery({
    queryKey: ['own-profile'],
    queryFn: () => request<{ profile: Profile }>('/api/profile')
  });

  useEffect(() => {
    if (data?.profile) {
      const p = data.profile;
      setForm({
        name: p.name || '',
        dept: p.dept || '',
        phone: p.phone || '',
        year: p.year || '',
        studentId: p.student_id || '',
        empId: p.emp_id || '',
        displayName: p.display_name || ''
      });
    }
  }, [data]);

  const save = useMutation({
    mutationFn: async () =>
      request<{ profile: Profile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name: form.name,
          dept: form.dept,
          phone: form.phone || null,
          year: form.year || null,
          studentId: form.studentId || null,
          empId: form.empId || null,
          displayName: form.displayName || null
        })
      }),
    onSuccess: () => {
      toast.success('Profile saved.');
      queryClient.invalidateQueries({ queryKey: ['own-profile'] });
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not save your profile.');
    }
  });

  const isStudent = (profile?.role || data?.profile.role) === 'student';
  const isFaculty = (profile?.role || data?.profile.role) === 'faculty';

  if (isLoading) return <SkeletonList count={3} />;

  const p = data?.profile;

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <h1 className="page-title">My profile</h1>
        <p className="page-sub">Your details appear on every request and to your approvers.</p>
      </header>

      {isStudent && p?.counsellor_call_sign && (
        <div className="border border-primary-500/20 bg-primary-50 px-5 py-4">
          <p className="text-[12px] font-semibold text-primary-600">Your assigned counsellor</p>
          <p className="mt-1 font-display text-lg">{p.counsellor_call_sign}</p>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{isStudent ? 'Student details' : 'Faculty details'}</CardTitle>
          <CardDescription>{p?.email || profile?.email} · {p?.role}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="profile-name" className="label">Full name</label>
            <Input id="profile-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label htmlFor="profile-dept" className="label">{isStudent ? 'Branch' : 'Department'}</label>
            <Input id="profile-dept" value={form.dept} onChange={(e) => setForm({ ...form, dept: e.target.value })} />
          </div>
          <div>
            <label htmlFor="profile-phone" className="label">Phone number</label>
            <Input id="profile-phone" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>

          {isStudent && (
            <>
              <div>
                <label htmlFor="profile-student-id" className="label">Student ID</label>
                <Input id="profile-student-id" value={form.studentId} onChange={(e) => setForm({ ...form, studentId: e.target.value })} />
              </div>
              <div>
                <label htmlFor="profile-year" className="label">Year</label>
                <Input id="profile-year" value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })} />
              </div>
              <div>
                <label htmlFor="profile-team" className="label">Team</label>
                <Input id="profile-team" value={p?.team_name || ''} disabled />
              </div>
            </>
          )}

          {isFaculty && (
            <>
              <div>
                <label htmlFor="profile-emp-id" className="label">Employee ID</label>
                <Input id="profile-emp-id" value={form.empId} onChange={(e) => setForm({ ...form, empId: e.target.value })} />
              </div>
              <div>
                <label htmlFor="profile-designation" className="label">Designation</label>
                <Input
                  id="profile-designation"
                  value={DESIGNATION_LABELS[p?.faculty_designation || ''] || p?.faculty_designation || '—'}
                  disabled
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="profile-callsign" className="label">Call sign shown to students</label>
                <Input
                  id="profile-callsign"
                  placeholder="e.g. Student Counsellor"
                  value={form.displayName}
                  onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                />
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Students see this name on the approval timeline instead of your full name.
                </p>
              </div>
            </>
          )}

          {!isStudent && !isFaculty && (
            <div className="sm:col-span-2">
              <label htmlFor="profile-callsign-admin" className="label">Call sign</label>
              <Input
                id="profile-callsign-admin"
                value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })}
              />
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save profile'}
        </Button>
      </div>
    </div>
  );
}
