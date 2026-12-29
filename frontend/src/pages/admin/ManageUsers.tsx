import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { request, ApiRequestError } from '../../lib/api';
import { DownloadExcel } from '../../components/common/DownloadExcel';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { SkeletonList } from '../../components/common/Skeleton';
import { Badge } from '../../components/ui/badge';
import { SYSTEM_ADMIN_ID, type Profile, type UserRole, type UserStatus, designationLabel } from '@shared/types';
import { groupByYearAndTeam, yearOf, STUDENT_YEARS, type StudentYear } from '../../lib/studentGroups';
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

type YearFilter = 'all' | StudentYear;

const emptyEdit = {
  name: '',
  email: '',
  role: 'student' as UserRole,
  designation: '',
  isCounsellor: false,
  dept: '',
  phone: '',
  year: '',
  programType: '',
  studentId: '',
  empId: '',
  displayName: '',
  teamName: '',
  counsellorId: '',
  password: ''
};

const yearLabels: Record<StudentYear, string> = {
  Y23: 'Y23',
  Y24: 'Y24',
  Y25: 'Y25',
  other: 'Year not set'
};

export function ManageUsers() {
  const { profile: me } = useAuth();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') || '';
  const rawYear = params.get('year') || 'all';
  const yearFilter: YearFilter =
    rawYear === 'Y23' || rawYear === 'Y24' || rawYear === 'Y25' || rawYear === 'other' ? rawYear : 'all';
  const [editing, setEditing] = useState<UserItem | null>(null);
  const [form, setForm] = useState(emptyEdit);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkForm, setBulkForm] = useState({
    year: '',
    programType: '',
    dept: '',
    teamName: '',
    counsellorId: '',
    status: ''
  });

  // Keep the filter in the URL, so switching tabs or going back keeps the same view.
  function updateParams(patch: { q?: string; year?: string }) {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([key, value]) => {
      if (!value || value === 'all') next.delete(key);
      else next.set(key, value);
    });
    setParams(next, { replace: true });
  }

  // A second administrator can get access without the admin role.
  const perms = useMemo(
    () => new Set<string>(me?.role === 'admin' ? ['__all'] : me?.permissions || []),
    [me]
  );
  const isAdmin = me?.role === 'admin';
  const canEditAccess = isAdmin || perms.has('admin.access.manage');
  const canResetAccounts = isAdmin || perms.has('admin.accounts.reset');
  const canOpenPeople = canEditAccess || canResetAccounts;

  // Saved designations (predefined and custom) for suggestions. Typed text is also accepted.
  const { data: designationData } = useQuery({
    queryKey: ['designations'],
    queryFn: () => request<{ data: string[] }>('/api/profile/designations'),
    enabled: canEditAccess
  });
  const designationOptions = designationData?.data || [];

  const { data: counsellorData } = useQuery({
    queryKey: ['counsellors'],
    queryFn: () => request<{ data: FacultyLite[] }>('/api/profile/counsellors'),
    enabled: canEditAccess
  });

  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin-students'],
    queryFn: () =>
      request<{ data: UserItem[]; counts: Record<string, number> }>('/api/admin/students'),
    enabled: canOpenPeople
  });

  // The system administrator is never part of this list, at any cost.
  const allStudents = useMemo(
    () =>
      (data?.data || []).filter((u) => u.id !== SYSTEM_ADMIN_ID && u.role === 'student'),
    [data]
  );
  const counts = data?.counts || { all: allStudents.length, Y23: 0, Y24: 0, Y25: 0, other: 0 };

  const term = search.trim().toLowerCase();
  const visibleStudents = useMemo(() => {
    return allStudents.filter((u) => {
      if (yearFilter !== 'all' && yearOf(u.year) !== yearFilter) return false;
      if (!term) return true;
      return [u.name, u.email, u.dept, u.student_id, u.team_name, u.year]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term));
    });
  }, [allStudents, yearFilter, term]);

  const groups = useMemo(() => groupByYearAndTeam(visibleStudents), [visibleStudents]);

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
      queryClient.invalidateQueries({ queryKey: ['admin-students'] });
      queryClient.invalidateQueries({ queryKey: ['permissions', 'faculty'] });
    },
    onError: (err: unknown) => {
      const msg = err instanceof ApiRequestError ? err.message : 'Could not create faculty account.';
      toast.error(msg);
    }
  });

  const createStudentMutation = useMutation({
    mutationFn: async (input: {
      email: string;
      name: string;
      dept: string;
      studentId: string;
      year: string;
      programType?: string;
      phone?: string;
      teamName?: string;
      counsellorId?: string;
    }): Promise<{ email: string; temporaryPassword?: string }> => {
      return request<{ email: string; temporaryPassword?: string }>('/api/admin/students', {
        method: 'POST',
        body: JSON.stringify(input)
      });
    },
    onSuccess: (res) => {
      toast.success('Student account created.');
      if (res.temporaryPassword) {
        setCredentials({
          email: res.email,
          password: res.temporaryPassword,
          note: 'Give this password to the student. They can change it in My profile.'
        });
      }
      setStudentEmail('');
      setStudentName('');
      setStudentId('');
      setStudentDept('');
      setStudentPhone('');
      setStudentTeam('');
      setStudentCounsellor('');
      queryClient.invalidateQueries({ queryKey: ['admin-students'] });
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err: unknown) => {
      const msg = err instanceof ApiRequestError ? err.message : 'Could not create student account.';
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
      queryClient.invalidateQueries({ queryKey: ['admin-students'] });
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
  const [studentEmail, setStudentEmail] = useState('');
  const [studentName, setStudentName] = useState('');
  const [studentId, setStudentId] = useState('');
  const [studentDept, setStudentDept] = useState('');
  const [studentYear, setStudentYear] = useState('Y23');
  const [studentProgram, setStudentProgram] = useState('');
  const [studentPhone, setStudentPhone] = useState('');
  const [studentTeam, setStudentTeam] = useState('');
  const [studentCounsellor, setStudentCounsellor] = useState('');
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
      const user = allStudents.find((u) => u.id === id);
      toast.success('MFA reset. Share the new temporary password.');
      setCredentials({
        email: user?.email || '',
        password: res.temporaryPassword,
        expiresAt: res.temporaryPasswordExpiresAt,
        note: 'MFA is off. The faculty member sets a new password, then a new authenticator.'
      });
      queryClient.invalidateQueries({ queryKey: ['admin-students'] });
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not reset MFA.');
    }
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => request(`/api/admin/users/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Removed.');
      queryClient.invalidateQueries({ queryKey: ['admin-students'] });
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not remove this account.');
    }
  });

  const bulkUpdateMutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) =>
      request('/api/admin/users/bulk-update', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: (res: any) => {
      toast.success(`Updated ${res?.updated ?? 0} student(s).`);
      queryClient.invalidateQueries({ queryKey: ['admin-students'] });
      setBulkEditOpen(false);
      clearSelection();
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not update the selected students.');
    }
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (ids: string[]) =>
      request('/api/admin/users/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) }),
    onSuccess: (res: any) => {
      toast.success(`Removed ${res?.removed ?? 0} student(s).`);
      queryClient.invalidateQueries({ queryKey: ['admin-students'] });
      clearSelection();
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not remove the selected students.');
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

  function submitNewStudent() {
    if (!studentEmail || !studentName || !studentDept || !studentId) {
      toast.error('Please fill in email, name, student ID and department.');
      return;
    }
    createStudentMutation.mutate({
      email: studentEmail,
      name: studentName,
      dept: studentDept,
      studentId,
      year: studentYear,
      phone: studentPhone || undefined,
      teamName: studentTeam || undefined,
      counsellorId: studentCounsellor || undefined,
      programType: studentProgram || undefined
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
      programType: (user as any).program_type || '',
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
    if (canEditAccess) {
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
        programType: form.programType || null,
        studentId: form.studentId || null,
        empId: form.empId || null,
        displayName: form.displayName || null,
        teamName: form.teamName || null,
        counsellorId: form.counsellorId || null,
        password: form.password || undefined
      });
    } else if (form.password) {
      // Only a password reset is allowed for this account.
      updateMutation.mutate({ userId: editing.id, password: form.password });
    }
  }

  const counsellors = counsellorData?.data || [];
  const canSaveEdit = canEditAccess || (canResetAccounts && !!form.password);

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function selectAllVisible() {
    setSelected(new Set(visibleStudents.map((s) => s.id)));
  }
  function clearSelection() {
    setSelected(new Set());
  }

  if (!canOpenPeople) {
    return (
      <Card>
        <CardContent className="py-10 text-center">
          <p className="font-display text-lg">You do not have access</p>
          <p className="mt-1 text-sm text-muted-foreground">
            The People page needs the admin.accounts.reset or admin.access.manage permission.
          </p>
          <Link to="/" className="mt-4 inline-block">
            <Button size="sm" variant="outline">Back to home page</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const renderUser = (user: UserItem) => (
    <li key={user.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
      {canEditAccess && (
        <input
          type="checkbox"
          checked={selected.has(user.id)}
          onChange={() => toggleSelect(user.id)}
          aria-label={`Select ${user.name}`}
          className="h-4 w-4"
        />
      )}
      <div className="min-w-0">
        <p className="text-sm font-medium">{user.name}</p>
        <p className="text-xs text-muted-foreground">
          {user.email || 'no email'} · {user.dept} · {user.role}
          {user.designation ? ` · ${designationLabel(user.designation)}` : ''}
          {user.is_counsellor ? ' · Counsellor' : ''}
          {user.student_id ? ` · ID ${user.student_id}` : ''}
          {user.team_name ? ` · ${user.team_name}` : ''}
          {user.role === 'faculty' ? ` · MFA ${user.mfa_enabled ? 'on' : 'not set'}` : ''}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Badge variant={user.status === 'active' ? 'success' : 'destructive'}>{user.status}</Badge>
        {user.role === 'faculty' && user.must_change_password && canResetAccounts && (
          <Button
            variant="outline"
            size="sm"
            disabled={revealingId === user.id}
            onClick={() => showTemporaryPassword(user.id)}
          >
            {revealingId === user.id ? 'Loading…' : 'Temp password'}
          </Button>
        )}
        {user.role === 'faculty' && canResetAccounts && (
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
        {(canEditAccess || canResetAccounts) && (
          <Button variant="outline" size="sm" onClick={() => openEdit(user)}>
            {canEditAccess ? 'Edit' : 'Reset password'}
          </Button>
        )}
        {isAdmin && user.role !== 'admin' && (
          <Button
            variant="ghost"
            size="sm"
            className="text-danger"
            disabled={removeMutation.isPending}
            onClick={() => {
              if (window.confirm(`Remove ${user.name}? Their login, requests, approvals and documents are deleted. This cannot be undone.`)) {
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

  const yearTabs: Array<{ key: YearFilter; label: string; count: number }> = [
    { key: 'all', label: 'All years', count: counts.all || 0 },
    ...[...STUDENT_YEARS, 'other' as StudentYear]
      .filter((y) => y !== 'other' || (counts.other || 0) > 0)
      .map((y) => ({
        key: y as YearFilter,
        label: yearLabels[y],
        count: counts[y] || 0
      }))
  ];

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <datalist id="designation-options">
          {designationOptions.map((d) => (
            <option key={d} value={designationLabel(d)} />
          ))}
        </datalist>
        <h1 className="page-title">People</h1>
        <p className="page-sub">Students by year and team. Click Edit to change an account.</p>
        {canEditAccess && (
          <div className="mt-4 flex flex-wrap gap-2">
            {isAdmin && <Link to="/admin/import" className="inline-flex items-center rounded-md border border-line px-3 py-1.5 text-sm">Import from Excel</Link>}
            <DownloadExcel endpoint="/api/admin/report/students" label="Download students (Excel)" filename="students" sheetName="Students" />
            {isAdmin && <DownloadExcel endpoint="/api/admin/report/approvals" label="Download approvals (Excel)" filename="approvals" sheetName="Approvals" />}
          </div>
        )}
      </header>

      {canEditAccess && (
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
      )}

      {canEditAccess && (
        <details className="rounded-lg border border-line bg-card p-4">
          <summary className="cursor-pointer text-sm font-semibold">Add a student</summary>
          <Card className="mt-4">
            <CardHeader>
              <CardTitle>Create student account</CardTitle>
              <CardDescription>
                A unique temporary password is generated. Give it to the student so they can sign in.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="student-email" className="label">Email</label>
                  <Input id="student-email" type="email" value={studentEmail} onChange={(e) => setStudentEmail(e.target.value)} placeholder="student@kluniversity.in" />
                </div>
                <div>
                  <label htmlFor="student-name" className="label">Student name</label>
                  <Input id="student-name" value={studentName} onChange={(e) => setStudentName(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="student-id" className="label">Student ID</label>
                  <Input id="student-id" value={studentId} onChange={(e) => setStudentId(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="student-dept" className="label">Department / branch</label>
                  <Input id="student-dept" value={studentDept} onChange={(e) => setStudentDept(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="student-year" className="label">Year</label>
                  <select
                    id="student-year"
                    value={studentYear}
                    onChange={(e) => setStudentYear(e.target.value)}
                    className="h-10 w-full rounded-md border border-line bg-card px-3 text-sm"
                  >
                    <option value="Y23">Y23</option>
                    <option value="Y24">Y24</option>
                    <option value="Y25">Y25</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="student-program" className="label">Program</label>
                  <select
                    id="student-program"
                    value={studentProgram}
                    onChange={(e) => setStudentProgram(e.target.value)}
                    className="h-10 w-full rounded-md border border-line bg-card px-3 text-sm"
                  >
                    <option value="">Auto from year</option>
                    <option value="Regular">Regular</option>
                    <option value="PBL">PBL</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="student-phone" className="label">Phone number</label>
                  <Input id="student-phone" type="tel" inputMode="numeric" maxLength={10} value={studentPhone} onChange={(e) => setStudentPhone(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="student-team" className="label">Team name</label>
                  <Input id="student-team" value={studentTeam} onChange={(e) => setStudentTeam(e.target.value)} placeholder="Optional" />
                </div>
                <div>
                  <label htmlFor="student-counsellor" className="label">Assigned counsellor</label>
                  <select
                    id="student-counsellor"
                    value={studentCounsellor}
                    onChange={(e) => setStudentCounsellor(e.target.value)}
                    className="h-10 w-full rounded-md border border-line bg-card px-3 text-sm"
                  >
                    <option value="">Not assigned</option>
                    {counsellors.map((person) => (
                      <option key={person.id} value={person.id}>{person.display_name || person.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <Button onClick={submitNewStudent} disabled={createStudentMutation.isPending}>
                {createStudentMutation.isPending ? 'Creating…' : 'Create student account'}
              </Button>
            </CardContent>
          </Card>
        </details>
      )}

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
              onChange={(e) => updateParams({ q: e.target.value })}
              aria-label="Search students"
            />
          </div>
          <div className="mb-3">
            <p className="mb-2 text-[13px] font-semibold">Students by year and team</p>
            <div className="flex flex-wrap gap-2 text-sm" role="tablist" aria-label="Filter by year">
              {yearTabs.map((tab) => (
                <Button
                  key={tab.key}
                  role="tab"
                  aria-selected={yearFilter === tab.key}
                  variant={yearFilter === tab.key ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => updateParams({ year: tab.key })}
                >
                  {tab.label} · {tab.count} {tab.count === 1 ? 'student' : 'students'}
                </Button>
              ))}
            </div>
          </div>
          {selected.size > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-2 border border-line bg-muted/40 p-2">
              <span className="text-[13px] font-medium">{selected.size} selected</span>
              {canEditAccess && (
                <Button size="sm" variant="outline" onClick={() => setBulkEditOpen(true)}>
                  Modify selected
                </Button>
              )}
              {isAdmin && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-danger"
                  disabled={bulkDeleteMutation.isPending}
                  onClick={() => {
                    if (window.confirm(`Remove ${selected.size} selected student(s)? This cannot be undone.`)) {
                      bulkDeleteMutation.mutate([...selected]);
                    }
                  }}
                >
                  Remove selected
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={clearSelection}>
                Clear
              </Button>
            </div>
          )}
          {canEditAccess && visibleStudents.length > 0 && (
            <div className="mb-3">
              <Button size="sm" variant="ghost" onClick={selectAllVisible}>
                Select all visible
              </Button>
            </div>
          )}
          {isLoading ? (
            <SkeletonList count={3} />
          ) : isError ? (
            <p className="text-sm text-danger">
              Could not load users. <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>Retry</Button>
            </p>
          ) : groups.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">
              {allStudents.length === 0 ? 'No students yet.' : 'No student matches this filter.'}
            </p>
          ) : (
            <div className="space-y-5">
              {groups.map((group) => (
                <section key={group.year} className="space-y-2">
                  <h3 className="text-sm font-semibold">
                    {group.year === 'other' ? 'Year not set' : group.year} · {group.count} {group.count === 1 ? 'student' : 'students'}
                  </h3>
                  {group.teams.map((team) => (
                    <details key={team.key || 'no-team'} className="rounded-md border border-line" open>
                      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
                        {team.name} · {team.members.length} {team.members.length === 1 ? 'student' : 'students'}
                      </summary>
                      <ul className="divide-y divide-line px-3">{team.members.map(renderUser)}</ul>
                    </details>
                  ))}
                </section>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {bulkEditOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={() => setBulkEditOpen(false)}>
          <Card className="my-8 w-full max-w-xl bg-background" onClick={(e) => e.stopPropagation()}>
            <CardHeader>
              <CardTitle>Modify selected students</CardTitle>
              <CardDescription>Only fields you fill in will change. Leave a field empty to keep its value.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label">Year</label>
                <select value={bulkForm.year} onChange={(e) => setBulkForm({ ...bulkForm, year: e.target.value })} className="h-10 w-full rounded-md border border-line bg-card px-3 text-sm">
                  <option value="">Keep</option>
                  <option value="Y23">Y23</option>
                  <option value="Y24">Y24</option>
                  <option value="Y25">Y25</option>
                </select>
              </div>
              <div>
                <label className="label">Program</label>
                <select value={bulkForm.programType} onChange={(e) => setBulkForm({ ...bulkForm, programType: e.target.value })} className="h-10 w-full rounded-md border border-line bg-card px-3 text-sm">
                  <option value="">Keep</option>
                  <option value="Regular">Regular</option>
                  <option value="PBL">PBL</option>
                </select>
              </div>
              <div>
                <label className="label">Department</label>
                <Input value={bulkForm.dept} onChange={(e) => setBulkForm({ ...bulkForm, dept: e.target.value })} placeholder="Keep" />
              </div>
              <div>
                <label className="label">Team</label>
                <Input value={bulkForm.teamName} onChange={(e) => setBulkForm({ ...bulkForm, teamName: e.target.value })} placeholder="Keep" />
              </div>
              <div>
                <label className="label">Counsellor</label>
                <select value={bulkForm.counsellorId} onChange={(e) => setBulkForm({ ...bulkForm, counsellorId: e.target.value })} className="h-10 w-full rounded-md border border-line bg-card px-3 text-sm">
                  <option value="">Keep</option>
                  <option value="__clear__">Clear</option>
                  {counsellors.map((c) => (
                    <option key={c.id} value={c.id}>{c.display_name || c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Status</label>
                <select value={bulkForm.status} onChange={(e) => setBulkForm({ ...bulkForm, status: e.target.value })} className="h-10 w-full rounded-md border border-line bg-card px-3 text-sm">
                  <option value="">Keep</option>
                  <option value="active">Active</option>
                  <option value="deactivated">Deactivated</option>
                </select>
              </div>
              <div className="mt-2 flex justify-end gap-2 border-t border-line pt-3 sm:col-span-2">
                <Button variant="ghost" onClick={() => setBulkEditOpen(false)}>Cancel</Button>
                <Button
                  disabled={bulkUpdateMutation.isPending}
                  onClick={() => {
                    const payload: Record<string, unknown> = { ids: [...selected] };
                    if (bulkForm.year) payload.year = bulkForm.year;
                    if (bulkForm.programType) payload.programType = bulkForm.programType;
                    if (bulkForm.dept) payload.dept = bulkForm.dept;
                    if (bulkForm.teamName) payload.teamName = bulkForm.teamName;
                    if (bulkForm.counsellorId && bulkForm.counsellorId !== '__clear__') payload.counsellorId = bulkForm.counsellorId;
                    if (bulkForm.counsellorId === '__clear__') payload.counsellorId = null;
                    if (bulkForm.status) payload.status = bulkForm.status;
                    bulkUpdateMutation.mutate(payload);
                  }}
                >
                  {bulkUpdateMutation.isPending ? 'Saving…' : 'Apply changes'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={() => setEditing(null)}>
          <Card className="my-8 w-full max-w-2xl bg-background" onClick={(e) => e.stopPropagation()}>
            <CardHeader>
              <CardTitle>{canEditAccess ? `Edit ${editing.name}` : `Reset password: ${editing.name}`}</CardTitle>
              <CardDescription>{editing.email}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2">
              {canEditAccess && (
                <>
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
                    <label htmlFor="edit-program" className="label">Program</label>
                    <select
                      id="edit-program"
                      value={form.programType}
                      onChange={(e) => setForm({ ...form, programType: e.target.value })}
                      className="h-10 w-full rounded-md border border-line bg-card px-3 text-sm"
                    >
                      <option value="">Auto from year</option>
                      <option value="Regular">Regular</option>
                      <option value="PBL">PBL</option>
                    </select>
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
                </>
              )}
              {canResetAccounts && (
                <div className={canEditAccess ? '' : 'sm:col-span-2'}>
                  <label htmlFor="edit-password" className="label">Set new password (optional)</label>
                  <Input id="edit-password" type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Leave blank to keep" />
                </div>
              )}

              <div className="mt-2 flex justify-end gap-2 border-t border-line pt-3 sm:col-span-2">
                <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                <Button onClick={submitEdit} disabled={updateMutation.isPending || !canSaveEdit}>
                  {updateMutation.isPending ? 'Saving…' : canEditAccess ? 'Save changes' : 'Reset password'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
