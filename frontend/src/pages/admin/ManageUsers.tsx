import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../../lib/api';

import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { SkeletonList } from '../../components/common/Skeleton';
import { Badge } from '../../components/ui/badge';

import type { FacultyDesignation, UserStatus } from '@shared/types';

interface UserItem {
  id: string;
  role: string;
  faculty_designation?: FacultyDesignation | null;
  status: UserStatus;
  name: string;
  dept: string;
  created_at: string;
}

const DESIGNATIONS: Array<{ value: FacultyDesignation; label: string }> = [
  { value: 'student_counsellor', label: 'Student Counsellor' },
  { value: 'laukya', label: 'Prof. Laukya' },
  { value: 'raju', label: 'Prof. Raju' },
  { value: 'suresh', label: 'Dr. Suresh' },
  { value: 'general_faculty', label: 'General Faculty' }
];

export function ManageUsers() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');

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
      facultyDesignation: FacultyDesignation;
    }): Promise<{ temporaryPassword?: string }> => {
      return request<{ temporaryPassword?: string }>('/api/admin/faculty', {
        method: 'POST',
        body: JSON.stringify(input)
      });
    },
    onSuccess: (_res: { temporaryPassword?: string }) => {
      toast.success('Faculty account created. Share the temporary password securely.');
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err: unknown) => {
      const msg = err instanceof ApiRequestError ? err.message : 'Could not create faculty account.';
      toast.error(msg);
    }
  });

  const updateMutation = useMutation({
    mutationFn: async (input: { userId: string; status?: UserStatus; facultyDesignation?: FacultyDesignation | null }) => {
      return request(`/api/admin/users/${input.userId}`, {
        method: 'PATCH',
        body: JSON.stringify(input)
      });
    },
    onSuccess: () => {
      toast.success('Profile updated.');
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err: unknown) => {
      const msg = err instanceof ApiRequestError ? err.message : 'Could not update the profile.';
      toast.error(msg);
    }
  });

  // Local form state for new faculty
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newDept, setNewDept] = useState('');
  const [newDesignation, setNewDesignation] = useState<FacultyDesignation>('general_faculty');

  function submitNew() {
    if (!newEmail || !newName || !newDept) {
      toast.error('Please fill in all fields.');
      return;
    }
    createMutation.mutate({
      email: newEmail,
      name: newName,
      dept: newDept,
      facultyDesignation: newDesignation
    });
  }

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <h1 className="page-title">Manage faculty & accounts</h1>
        <p className="page-sub">Issue accounts, set designations, and remove access when needed.</p>
      </header>

      {/* Create faculty */}
      <Card>
        <CardHeader>
          <CardTitle>Create new faculty account</CardTitle>
          <CardDescription>A temporary password will be generated for first login.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="faculty-email" className="label">Email</label>
              <Input id="faculty-email" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="faculty@ciie.edu.in" />
            </div>
            <div>
              <label htmlFor="faculty-name" className="label">Full name</label>
              <Input id="faculty-name" value={newName} onChange={(e) => setNewName(e.target.value)} />
            </div>
            <div>
              <label htmlFor="faculty-dept" className="label">Department</label>
              <Input id="faculty-dept" value={newDept} onChange={(e) => setNewDept(e.target.value)} />
            </div>
            <div>
              <label htmlFor="faculty- designation" className="label">Designation</label>
              <select
                id="faculty-designation"
                value={newDesignation}
                onChange={(e) => setNewDesignation(e.target.value as FacultyDesignation)}
                className="h-9 w-full rounded-md border border-line bg-card px-3 text-sm"
              >
                {DESIGNATIONS.map((d) => (
                  <option key={d.value} value={d.value}>{d.label}</option>
                ))}
              </select>
            </div>
          </div>
          <Button onClick={submitNew} disabled={createMutation.isPending}>
            {createMutation.isPending ? 'Creating…' : 'Create account'}
          </Button>
        </CardContent>
      </Card>

      {/* User list */}
      <Card>
        <CardHeader>
          <CardTitle>All users</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-3">
            <Input
              placeholder="Search by name or department"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search users"
            />
          </div>
          {isLoading ? (
            <SkeletonList count={3} />
          ) : isError ? (
            <p className="text-sm text-danger">
              Could not load users. <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>Retry</Button>
            </p>
          ) : (
            <ul className="divide-y">
              {allUsers.map((user) => {
                const statusBadge = user.status === 'active' ? 'success' : 'destructive';
                const active = user.status === 'active';
                return (
                  <li key={user.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div>
                      <p className="text-sm font-medium">{user.name}</p>
                      <p className="text-xs text-muted-foreground">{user.dept} · {user.role}{user.faculty_designation ? ` · ${user.faculty_designation.replace('_', ' ')}` : ''}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={statusBadge}>{user.status}</Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={updateMutation.isPending}
                        onClick={() =>
                          updateMutation.mutate({
                            userId: user.id,
                            status: active ? 'deactivated' : 'active'
                          })
                        }
                      >
                        {active ? 'Deactivate' : 'Reactivate'}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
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
    </div>
  );
}
