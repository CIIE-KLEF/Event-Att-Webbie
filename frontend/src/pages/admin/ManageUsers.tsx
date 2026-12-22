import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { request, ApiRequestError } from '../../lib/api';
import { DownloadExcel } from '../../components/common/DownloadExcel';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { SkeletonList } from '../../components/common/Skeleton';
import { Badge } from '../../components/ui/badge';
import type { Profile, UserRole, UserStatus } from '@shared/types';
import { designationLabel } from '@shared/types';
import { groupByYearAndTeam } from '../../lib/studentGroups';
import { useAuth } from '../../hooks/useAuth';

interface UserItem extends Profile {
  status: UserStatus;
}

interface FacultyLite {
  id: string;
  name: string;
  display_name: string | null;
  designation: string | null;
  is_counsellor: boolean;
  email: string | null;
}

const emptyEdit = {
  name: '',
  email: '',
  role: 'student' as UserRole,
  designation: '',
  isCounsellor: false,
  dept: '',
  phone: '',
  year: '',
  studentId: '',
  empId: '',
  displayName: '',
  teamName: '',
  counsellorId: '',
  password: ''
};

export function ManageUsers() {
  const { profile: me } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'all' | 'groups'>('all');
  const [editing, setEditing] = useState<UserItem | null>(null);
  const [form, setForm] = useState(emptyEdit);

  // Saved designations (predefined and custom) for suggestions. Typed text is also accepted.
  const { data: designationData } = useQuery({
    queryKey: ['designations'],
    queryFn: () => request<{ data: string[] }>('/api/profile/designations')
  });
  const designationOptions = designationData?.data || [];

  const { data: counsellorData } = useQuery({
    queryKey: ['counsellors'],
    queryFn: () => request<{ data: FacultyLite[] }>('/api/profile/counsellors')
  });

  const { data, isLoading, isError, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ['admin-users', search],
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const qs = new URLSearchParams();
      qs.set('limit', '50');
      if (pageParam) qs.set('cursor', pageParam);
      if (search) qs.set('search', search);
      return request<{ data: UserItem[]; nextCursor: string | null; hasMore: boolean }>(
        `/api/admin/users${qs.toString() ? `?${qs}` : ''}`
      );
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : undefined)
  });

  const allUsers = (data?.pages || []).flatMap((p) => p.data);

  const createMutation = useMutation({
    mutationFn: async (input: {
      email: string;
      name: string;
      dept: string;
      designation: string;
      isCounsellor?: boolean;
      empId?: string;
      phone?: string;
      displayName?: string;
    }): Promise<{ email: string; temporaryPassword?: string; temporaryPasswordExpiresAt?: string }> => {
      return request<{ email: string; temporaryPassword?: string; temporaryPasswordExpiresAt?: string }>('/api/admin/faculty', {
        method: 'POST',
        body: JSON.stringify(input)
      });
    },
    onSuccess: (res) => {
      toast.success('Faculty account created.');
      if (res.temporaryPassword) {
        setCredentials({
          email: res.email,
          password: res.temporaryPassword,
          expiresAt: res.temporaryPasswordExpiresAt,
          note: 'Give this password to the faculty member. It is valid for 72 hours.'
        });
      }
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err: unknown) => {
      const msg = err instanceof ApiRequestError ? err.message : 'Could not create faculty account.';
      toast.error(msg);
    }
  });

  const updateMutation = useMutation({
    mutationFn: async (input: Record<string, unknown>) => {
      const { userId, ...rest } = input as { userId: string };
      return request(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(rest)
      });
    },
    onSuccess: () => {
      toast.success('Profile updated.');
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      setEditing(null);
    },
    onError: (err: unknown) => {
      const msg = err instanceof ApiRequestError ? err.message : 'Could not update the profile.';
      toast.error(msg);
    }
  });

  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newDept, setNewDept] = useState('');
  const [newEmpId, setNewEmpId] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newCallSign, setNewCallSign] = useState('');
  const [newDesignation, setNewDesignation] = useState('assistant_professor');
  const [newIsCounsellor, setNewIsCounsellor] = useState(false);
  const [credentials, setCredentials] = useState<{
    email: string;
    password: string;
    expiresAt?: string | null;
    note?: string;
  } | null>(null);
  const [revealingId, setRevealingId] = useState<string | null>(null);

  async function showTemporaryPassword(id: string) {
    setRevealingId(id);
    try {
      const res = await request<{ email: string; temporaryPassword: string; expiresAt: string | null }>(
        `/api/admin/users/${id}/temp-password`
      );
      setCredentials({
        email: res.email,
        password: res.temporaryPassword,
        expiresAt: res.expiresAt,
        note: 'Give this password to the faculty member. It is cleared after the first password change.'
      });
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not read the temporary password.');
    } finally {
      setRevealingId(null);
    }
  }

  const resetMfaMutation = useMutation({
    mutationFn: async (id: string) =>
      request<{ temporaryPassword: string; temporaryPasswordExpiresAt: string }>(`/api/admin/users/${id}/mfa-reset`, {
        method: 'POST'
      }),
    onSuccess: (res, id) => {
      const user = allUsers.find((u) => u.id === id);
      toast.success('MFA reset. Share the new temporary password.');
      setCredentials({
        email: user?.email || '',
        password: res.temporaryPassword,
        expiresAt: res.temporaryPasswordExpiresAt,
        note: 'MFA is off. The faculty member sets a new password, then a new authenticator.'
      });
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not reset MFA.');
    }
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => request(`/api/admin/users/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Removed.');
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not remove this account.');
    }
  });

  function submitNew() {
    if (!newEmail || !newName || !newDept) {
      toast.error('Please fill in email, name and department.');
      return;
    }
    createMutation.mutate({
      email: newEmail,
      name: newName,
      dept: newDept,
      designation: newDesignation,
      isCounsellor: newIsCounsellor,
      empId: newEmpId || undefined,
      phone: newPhone || undefined,
      displayName: newCallSign || undefined
    });
  }

  function openEdit(user: UserItem) {
    setEditing(user);
    setForm({
      name: user.name || '',
      email: user.email || '',
      role: user.role,
      designation: user.designation || '',
      isCounsellor: !!user.is_counsellor,
      dept: user.dept || '',
      phone: user.phone || '',
      year: user.year || '',
      studentId: user.student_id || '',
      empId: user.emp_id || '',
      displayName: user.display_name || '',
      teamName: user.team_name || '',
      counsellorId: user.counsellor_id || '',
      password: ''
    });
  }

  function submitEdit() {
    if (!editing) return;
    updateMutation.mutate({
      userId: editing.id,
      name: form.name,
      email: form.email || undefined,
      role: form.role,
      designation: form.role === 'faculty' ? form.designation || null : null,
      isCounsellor: form.isCounsellor,
      dept: form.dept,
      phone: form.phone || null,
      year: form.year || null,
      studentId: form.studentId || null,
      empId: form.empId || null,
      displayName: form.displayName || null,
      teamName: form.teamName || null,
      counsellorId: form.counsellorId || null,
      password: form.password || undefined
    });
  }

  const counsellors = counsellorData?.data || [];

  const renderUser = (user: UserItem) => (
    <li key={user.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{user.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {user.email || 'no email'} · {user.dept} ·                       {user.role}
                      {user.designation
                        ? ` · ${designationLabel(user.designation)}`
                        : ''}
                      {user.is_counsellor ? ' · Counsellor' : ''}
                      {user.student_id ? ` · ID ${user.student_id}` : ''}
                      {user.team_name ? ` · ${user.team_name}` : ''}
                      {user.role === 'faculty'
                        ? ` · MFA ${user.mfa_enabled ? 'on' : 'not set'}`
                        : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={user.status === 'active' ? 'success' : 'destructive'}>{user.status}</Badge>
                    {user.role === 'faculty' && user.must_change_password && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={revealingId === user.id}
                        onClick={() => showTemporaryPassword(user.id)}
                      >
                        {revealingId === user.id ? 'Loading…' : 'Temp password'}
                      </Button>
                    )}
                    {user.role === 'faculty' && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={resetMfaMutation.isPending}
                        onClick={() => {
                          if (window.confirm('Reset MFA and issue a new temporary password for this faculty member?')) {
                            resetMfaMutation.mutate(user.id);
                          }
                        }}
                      >
                        Reset MFA
                      </Button>
                    )}
                    <Button variant="outline" size="sm" onClick={() => openEdit(user)}>
                      Edit
                    </Button>
                    {user.role !== 'admin' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-danger"
                        disabled={removeMutation.isPending}
                        onClick={() => {
                          if (window.confirm(`Remove ${user.name}? Their login is deleted. This cannot be undone.`)) {
                            removeMutation.mutate(user.id);
                          }
                        }}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                </li>
  );

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <datalist id="designation-options">
          {designationOptions.map((d) => (
            <option key={d} value={designationLabel(d)} />
          ))}
        </datalist>
        <h1 className="page-title">People</h1>
        <p className="page-sub">Students and faculty. Click Edit to change anything about an account.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link to="/admin/import" className="inline-flex items-center rounded-md border border-line px-3 py-1.5 text-sm">Import from Excel</Link>
          <DownloadExcel endpoint="/api/admin/report/students" label="Download students (Excel)" filename="students" sheetName="Students" />
          <DownloadExcel endpoint="/api/admin/report/approvals" label="Download approvals (Excel)" filename="approvals" sheetName="Approvals" />
        </div>
      </header>

      <details className="rounded-lg border border-line bg-card p-4">
      <summary className="cursor-pointer text-sm font-semibold">Add a faculty member</summary>
      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Create faculty account</CardTitle>
          <CardDescription>
            A unique temporary password is generated. The faculty member must change it and set up MFA at first login.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="faculty-email" className="label">Email</label>
              <Input id="faculty-email" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="faculty@ciie.edu.in" />
            </div>
            <div>
              <label htmlFor="faculty-name" className="label">Employee name</label>
              <Input id="faculty-name" value={newName} onChange={(e) => setNewName(e.target.value)} />
            </div>
            <div>
              <label htmlFor="faculty-emp" className="label">Employee ID</label>
              <Input id="faculty-emp" value={newEmpId} onChange={(e) => setNewEmpId(e.target.value)} />
            </div>
            <div>
              <label htmlFor="faculty-dept" className="label">Department</label>
              <Input id="faculty-dept" value={newDept} onChange={(e) => setNewDept(e.target.value)} />
            </div>
            <div>
              <label htmlFor="faculty-phone" className="label">Phone number</label>
              <Input id="faculty-phone" type="tel" inputMode="numeric" maxLength={10} value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
            </div>
            <div>
              <label htmlFor="faculty-designation" className="label">Designation</label>
              <Input id="faculty-designation" list="designation-options" value={newDesignation} onChange={(e) => setNewDesignation(e.target.value)} placeholder="Pick or type a designation" />
            </div>
            <div>
              <label htmlFor="faculty-callsign" className="label">Call sign shown to students</label>
              <Input id="faculty-callsign" value={newCallSign} onChange={(e) => setNewCallSign(e.target.value)} placeholder="e.g. Student Counsellor" />
            </div>
            <label className="flex items-center gap-2 pb-2 text-[13px] sm:col-span-2">
              <input
                type="checkbox"
                checked={newIsCounsellor}
                onChange={(e) => setNewIsCounsellor(e.target.checked)}
              />
              This faculty member is a student counsellor
            </label>
          </div>
          <Button onClick={submitNew} disabled={createMutation.isPending}>
            {createMutation.isPending ? 'Creating…' : 'Create account'}
          </Button>
        </CardContent>
      </Card>
      </details>

      {credentials && (
        <Card className="border-primary-500/40 bg-primary-50/40">
          <CardHeader>
            <CardTitle>Temporary password</CardTitle>
            <CardDescription>{credentials.note}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-3 border border-line bg-card px-3 py-2">
              <div>
                <p className="text-[12px] text-muted-foreground">Email</p>
                <p className="font-mono text-[13px]">{credentials.email}</p>
              </div>
              <div>
                <p className="text-[12px] text-muted-foreground">Password</p>
                <p className="font-mono text-[13px] font-semibold">{credentials.password}</p>
              </div>
              {credentials.expiresAt && (
                <div>
                  <p className="text-[12px] text-muted-foreground">Expires</p>
                  <p className="text-[13px]">{new Date(credentials.expiresAt).toLocaleString()}</p>
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  navigator.clipboard?.writeText(
                    `Email: ${credentials.email}\nTemporary password: ${credentials.password}`
                  );
                  toast.success('Credentials copied.');
                }}
              >
                Copy
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCredentials(null)}>
                Dismiss
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>All users</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-3">
            <Input
              placeholder="Search name, email, department, student ID or team"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search users"
            />
          </div>
          <div className="mb-3 flex gap-2 text-sm">
            <Button variant={view === 'all' ? 'primary' : 'outline'} size="sm" onClick={() => setView('all')}>All people</Button>
            <Button variant={view === 'groups' ? 'primary' : 'outline'} size="sm" onClick={() => setView('groups')}>Students by year and team</Button>
          </div>
          {isLoading ? (
            <SkeletonList count={3} />
          ) : isError ? (
            <p className="text-sm text-danger">
              Could not load users. <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>Retry</Button>
            </p>
          ) : (
            view === 'groups' ? (
              <div className="space-y-5">
                {groupByYearAndTeam(allUsers.filter((u) => u.role === 'student')).map((group) => (
                  <section key={group.year} className="space-y-2">
                    <h3 className="text-sm font-semibold">
                      {group.year === 'other' ? 'Year not set' : group.year} · {group.count} students
                    </h3>
                    {group.teams.map((team) => (
                      <details key={team.key || 'no-team'} className="rounded-md border border-line" open>
                        <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
                          {team.name} · {team.members.length} {team.members.length === 1 ? 'member' : 'members'}
                        </summary>
                        <ul className="divide-y divide-line px-3">{team.members.map(renderUser)}</ul>
                      </details>
                    ))}
                  </section>
                ))}
              </div>
            ) : (
              <ul className="divide-y">
                {allUsers.map(renderUser)}
              </ul>
            )
          )}
          {hasNextPage && (
            <div className="mt-3 text-center">
              <Button variant="outline" size="sm" onClick={() => fetchNextPage()} disabled={isLoading}>
                Load more
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {editing && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={() => setEditing(null)}>
          <Card className="my-8 w-full max-w-2xl bg-background" onClick={(e) => e.stopPropagation()}>
            <CardHeader>
              <CardTitle>Edit {editing.name}</CardTitle>
              <CardDescription>{editing.email}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="edit-name" className="label">Name</label>
                <Input id="edit-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label htmlFor="edit-email" className="label">Email</label>
                <Input id="edit-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div>
                <label htmlFor="edit-role" className="label">Role</label>
                <select
                  id="edit-role"
                  value={form.role}
                  disabled={editing?.id === me?.id}
                  onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
                  className="h-10 w-full rounded-md border border-line bg-card px-3 text-sm disabled:opacity-60"
                >
                  <option value="student">Student</option>
                  <option value="faculty">Faculty</option>
                  <option value="admin">Admin</option>
                </select>
                {editing?.id === me?.id && (
                  <p className="mt-1 text-[11.5px] text-muted-foreground">You cannot change your own role.</p>
                )}
              </div>
              <div>
                <label htmlFor="edit-designation" className="label">Designation</label>
                <Input id="edit-designation" list="designation-options" value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} placeholder="Pick or type a designation" disabled={form.role === 'student'} />
              </div>
              <label className="flex items-center gap-2 pb-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={form.isCounsellor}
                  onChange={(e) => setForm({ ...form, isCounsellor: e.target.checked })}
                  disabled={form.role === 'student'}
                />
                Student counsellor
              </label>
              <div>
                <label htmlFor="edit-dept" className="label">Department / branch</label>
                <Input id="edit-dept" value={form.dept} onChange={(e) => setForm({ ...form, dept: e.target.value })} />
              </div>
              <div>
                <label htmlFor="edit-phone" className="label">Phone</label>
                <Input id="edit-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
              <div>
                <label htmlFor="edit-year" className="label">Year</label>
                <Input id="edit-year" placeholder="Y23 / Y24 / Y25" maxLength={3} value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })} />
              </div>
              <div>
                <label htmlFor="edit-student-id" className="label">Student ID</label>
                <Input id="edit-student-id" value={form.studentId} onChange={(e) => setForm({ ...form, studentId: e.target.value })} />
              </div>
              <div>
                <label htmlFor="edit-emp-id" className="label">Employee ID</label>
                <Input id="edit-emp-id" value={form.empId} onChange={(e) => setForm({ ...form, empId: e.target.value })} />
              </div>
              <div>
                <label htmlFor="edit-callsign" className="label">Call sign</label>
                <Input id="edit-callsign" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
              </div>
              <div>
                <label htmlFor="edit-team" className="label">Team</label>
                <Input id="edit-team" value={form.teamName} onChange={(e) => setForm({ ...form, teamName: e.target.value })} />
              </div>
              <div>
                <label htmlFor="edit-counsellor" className="label">Assigned counsellor</label>
                <select
                  id="edit-counsellor"
                  value={form.counsellorId}
                  onChange={(e) => setForm({ ...form, counsellorId: e.target.value })}
                  className="h-10 w-full rounded-md border border-line bg-card px-3 text-sm"
                >
                  <option value="">Not assigned</option>
                  {counsellors.map((c) => (
                    <option key={c.id} value={c.id}>{c.display_name || c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="edit-password" className="label">Set new password (optional)</label>
                <Input id="edit-password" type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Leave blank to keep" />
              </div>

              <div className="mt-2 flex justify-end gap-2 border-t border-line pt-3 sm:col-span-2">
                <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                <Button onClick={submitEdit} disabled={updateMutation.isPending}>
                  {updateMutation.isPending ? 'Saving…' : 'Save changes'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
