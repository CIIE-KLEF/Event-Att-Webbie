import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../lib/api';
import { useAuth } from '../hooks/useAuth';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { PasswordInput } from '../components/ui/password-input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { SkeletonList } from '../components/common/Skeleton';
import type { Profile } from '@shared/types';

import { designationLabel } from '@shared/types';

export function ProfilePage() {
  const { profile } = useAuth();
  const queryClient = useQueryClient();
  const [mfaPassword, setMfaPassword] = useState('');
  const [form, setForm] = useState({
    name: '',
    dept: '',
    phone: '',
    year: '',
    studentId: '',
    empId: '',
    displayName: '',
    avatarUrl: ''
  });

  function pickPicture(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Choose a PNG, JPEG or WebP image.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error('Use an image smaller than 8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        if (dataUrl.length > 350000) {
          toast.error('The picture is too large. Try a smaller image.');
          return;
        }
        setForm((f) => ({ ...f, avatarUrl: dataUrl }));
        toast.success('Picture ready. Save your profile to keep it.');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }

  // Faculty change their own designation here. Saved text is checked and stored once.
  const [designationDraft, setDesignationDraft] = useState<string | null>(null);
  const { data: designationOptionsData } = useQuery({
    queryKey: ['designations'],
    queryFn: () => request<{ data: string[] }>('/api/profile/designations')
  });
  const designationSave = useMutation({
    mutationFn: (value: string) =>
      request<{ designation: string }>('/api/profile/designation', {
        method: 'PATCH',
        body: JSON.stringify({ designation: value })
      }),
    onSuccess: () => {
      toast.success('Designation saved');
      setDesignationDraft(null);
      queryClient.invalidateQueries({ queryKey: ['own-profile'] });
    },
    onError: (err) => toast.error(err instanceof ApiRequestError ? err.message : 'Could not save the designation.')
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
        displayName: p.display_name || '',
        avatarUrl: p.avatar_url || ''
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
          displayName: form.displayName || null,
          avatarUrl: form.avatarUrl || null
        })
      }),
    onSuccess: () => {
      toast.success('Profile saved.');
      queryClient.invalidateQueries({ queryKey: ['own-profile'] });
      setTimeout(() => window.location.reload(), 300);
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not save your profile.');
    }
  });

  const resetMfa = useMutation({
    mutationFn: async () =>
      request('/api/profile/mfa/reset', {
        method: 'POST',
        body: JSON.stringify({ password: mfaPassword })
      }),
    onSuccess: () => {
      toast.success('MFA is off. Add your new authenticator now.');
      window.location.href = '/onboarding/mfa';
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not reset MFA.');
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
          <p className="mt-1 font-display text-lg">{p.counsellor_name || p.counsellor_call_sign}</p>
          <p className="text-[12.5px] text-muted-foreground">
            {p.counsellor_designation
              ? designationLabel(p.counsellor_designation)
              : ''}
            {p.counsellor_designation && p.counsellor_dept ? ' · ' : ''}
            {p.counsellor_dept || ''}
          </p>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{isStudent ? 'Student details' : 'Faculty details'}</CardTitle>
          <CardDescription>{p?.email || profile?.email} · {p?.role}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="flex items-center gap-4 sm:col-span-2">
            {form.avatarUrl ? (
              <img
                src={form.avatarUrl}
                alt="Your profile picture"
                className="h-20 w-20 rounded-full object-cover ring-1 ring-line"
              />
            ) : (
              <span className="flex h-20 w-20 items-center justify-center rounded-full bg-muted font-display text-2xl text-muted-foreground">
                {form.name?.slice(0, 1).toUpperCase() || 'U'}
              </span>
            )}
            <div className="space-y-2">
              <label htmlFor="profile-picture" className="label mb-0">Profile picture</label>
              <input
                id="profile-picture"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={pickPicture}
                className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary-600 file:px-3 file:py-1.5 file:text-sm file:text-white"
              />
              <p className="text-[11.5px] text-muted-foreground">
                The portal crops it to a square. Maximum 8 MB.
              </p>
              {form.avatarUrl && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setForm({ ...form, avatarUrl: '' })}
                >
                  Remove picture
                </Button>
              )}
            </div>
          </div>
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
            <Input id="profile-phone" type="tel" inputMode="numeric" maxLength={10} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>

          {isStudent && (
            <>
              <div>
                <label htmlFor="profile-student-id" className="label">Student ID</label>
                <Input id="profile-student-id" value={form.studentId} onChange={(e) => setForm({ ...form, studentId: e.target.value })} />
              </div>
              <div>
                <label htmlFor="profile-year" className="label">Year</label>
                <Input id="profile-year" placeholder="Y23 / Y24 / Y25" maxLength={3} value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })} />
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
                <div className="flex gap-2">
                  <Input
                    id="profile-designation"
                    list="designation-options"
                    value={designationDraft ?? designationLabel(p?.designation) ?? ''}
                    onChange={(e) => setDesignationDraft(e.target.value)}
                    placeholder="Pick or type your designation"
                  />
                  <datalist id="designation-options">
                    {(designationOptionsData?.data || []).map((d) => (
                      <option key={d} value={designationLabel(d)} />
                    ))}
                  </datalist>
                  {designationDraft !== null && designationDraft.trim() !== designationLabel(p?.designation) && (
                    <Button
                      size="sm"
                      disabled={designationSave.isPending || designationDraft.trim().length < 2}
                      onClick={() => designationSave.mutate(designationDraft.trim())}
                    >
                      {designationSave.isPending ? 'Saving…' : 'Save'}
                    </Button>
                  )}
                </div>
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

      {isFaculty && (
        <Card>
          <CardHeader>
            <CardTitle>Two-factor authentication</CardTitle>
            <CardDescription>
              Status: {p?.mfa_enabled ? 'on' : 'not set'}. Reset it to move to a new phone or a new
              authenticator app. You must set up MFA again before the dashboard opens.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="max-w-sm">
              <label htmlFor="mfa-password" className="label">Confirm your password</label>
              <PasswordInput
                id="mfa-password"
                autoComplete="current-password"
                value={mfaPassword}
                onChange={(e) => setMfaPassword(e.target.value)}
              />
            </div>
            <Button
              variant="outline"
              disabled={resetMfa.isPending || mfaPassword.length < 1}
              onClick={() => {
                if (window.confirm('Reset MFA? You must add a new authenticator now.')) {
                  resetMfa.mutate();
                }
              }}
            >
              {resetMfa.isPending ? 'Resetting…' : 'Reset authenticator'}
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="flex justify-end">
        <Button onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save profile'}
        </Button>
      </div>
    </div>
  );
}
