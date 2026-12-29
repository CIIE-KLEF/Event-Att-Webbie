import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiRequestError, request } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { SkeletonList } from '../../components/common/Skeleton';
import { useAuth } from '../../hooks/useAuth';
import {
  PERMISSION_KEYS,
  PERMISSION_LABELS,
  PERMISSION_GROUPS,
  ADMIN_ONLY_PERMISSIONS,
  designationLabel,
  type FacultyPermission,
  type PermissionKey
} from '@shared/types';

interface FacultyRow {
  id: string;
  name: string;
  email: string | null;
  dept: string | null;
  designation: string | null;
  status: string;
  is_counsellor: boolean | null;
  permissions: PermissionKey[];
}

const ADMIN_ONLY = ADMIN_ONLY_PERMISSIONS;

const sameSet = (a: PermissionKey[], b: PermissionKey[]) =>
  a.length === b.length && a.every((k) => b.includes(k));

// Compact summary badges on each faculty card.
const BADGE_GROUPS: Array<{ label: string; keys: PermissionKey[] }> = [
  {
    label: 'Events',
    keys: PERMISSION_GROUPS.filter((g) => g.id.startsWith('events')).flatMap((g) => g.keys)
  },
  {
    label: 'Second admin',
    keys: PERMISSION_GROUPS.find((g) => g.id === 'accounts')?.keys || []
  },
  {
    label: 'Logs',
    keys: PERMISSION_GROUPS.find((g) => g.id === 'logs')?.keys || []
  }
];

export function FacultyPermissions() {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const isAdmin = profile?.role === 'admin';
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, PermissionKey[]>>({});
  const [pendingSave, setPendingSave] = useState<FacultyRow | null>(null);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['permissions', 'faculty'],
    queryFn: () => request<{ data: FacultyRow[]; permissionKeys: PermissionKey[] }>('/api/permissions/faculty')
  });

  const saveMutation = useMutation({
    mutationFn: ({ id, permissions }: { id: string; permissions: PermissionKey[] }) =>
      request<{ success: boolean; permissions: PermissionKey[] }>(`/api/permissions/faculty/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ permissions })
      }),
    onSuccess: (res, vars) => {
      toast.success('Permissions saved.');
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[vars.id];
        return next;
      });
      setPendingSave(null);
      qc.invalidateQueries({ queryKey: ['permissions', 'faculty'] });
      qc.invalidateQueries({ queryKey: ['permissions', 'history', vars.id] });
      // If the signed-in user changed their own list (not possible here), refresh profile permissions.
      if (vars.id === profile?.id) qc.invalidateQueries({ queryKey: ['auth'] });
      return res;
    },
    onError: (err) => toast.error(err instanceof ApiRequestError ? err.message : 'Could not save permissions.')
  });

  const faculty = data?.data ?? [];
  const term = search.trim().toLowerCase();
  const visible = faculty.filter((f) => {
    if (!term) return true;
    return (
      f.name.toLowerCase().includes(term) ||
      (f.email || '').toLowerCase().includes(term) ||
      (f.dept || '').toLowerCase().includes(term)
    );
  });

  const pendingChanges = useMemo(() => {
    if (!pendingSave) return { added: [] as PermissionKey[], removed: [] as PermissionKey[] };
    const before = pendingSave.permissions;
    const after = drafts[pendingSave.id] ?? before;
    return {
      added: after.filter((k) => !before.includes(k)),
      removed: before.filter((k) => !after.includes(k))
    };
  }, [pendingSave, drafts]);

  if (isError) {
    const forbidden = error instanceof ApiRequestError && error.status === 403;
    return (
      <Card>
        <CardContent className="py-10 text-center">
          <p className="font-display text-lg">{forbidden ? 'You do not have access' : 'Could not load faculty'}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {forbidden
              ? 'Faculty permission management needs the faculty.permissions.manage permission.'
              : error instanceof ApiRequestError
                ? error.message
                : 'Try again in a moment.'}
          </p>
          {!forbidden && (
            <Button size="sm" variant="outline" className="mt-4" onClick={() => refetch()}>
              Try again
            </Button>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <header className="border-b border-line pb-5">
        <p className="text-[12px] font-semibold text-accent-600">Administration</p>
        <h1 className="mt-2 page-title">Faculty permissions</h1>
        <p className="page-sub">
          Grant event permissions to individual faculty members. Faculty get only the permissions you tick here.
          Own keys work only on events the person created. All keys work on every event. The{' '}
          <strong>Second administrator</strong> group gives account and log access without making the person a primary
          administrator. Only the primary administrator can grant or change those keys. Account roles and status are
          managed on the{' '}
          <Link to="/admin/users" className="font-medium text-accent-600 hover:underline">People</Link> page.
        </p>
      </header>

      <Input
        placeholder="Search faculty by name, email or department"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        aria-label="Search faculty"
        className="max-w-md"
      />

      {isLoading ? (
        <SkeletonList count={4} />
      ) : visible.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center">
            <p className="font-display text-lg">No faculty found</p>
            <p className="mt-1 text-[13.5px] text-muted-foreground">
              {faculty.length === 0 ? 'No faculty accounts exist yet.' : 'No faculty member matches this search.'}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {visible.map((person) => {
            const isOpen = openId === person.id;
            const effective = drafts[person.id] ?? person.permissions;
            const dirty = !sameSet(effective, person.permissions);
            const isSelf = person.id === profile?.id;

            return (
              <Card key={person.id}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h2 className="font-display text-[18px] leading-snug">{person.name}</h2>
                        {person.status !== 'active' && <Badge variant="destructive">{person.status}</Badge>}
                        {person.is_counsellor && <Badge variant="default">Counsellor</Badge>}
                        {isSelf && <Badge variant="default">You</Badge>}
                      </div>
                      <p className="text-[12.5px] text-muted-foreground">
                        {[designationLabel(person.designation), person.dept, person.email].filter(Boolean).join(' · ')}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {person.permissions.length === 0 ? (
                          <span className="text-[12px] text-muted-foreground">No permissions assigned</span>
                        ) : (
                          BADGE_GROUPS.map((group) => {
                            const count = group.keys.filter((key) => person.permissions.includes(key)).length;
                            if (count === 0) return null;
                            return (
                              <Badge key={group.label} variant="default">
                                {group.label} · {count}/{group.keys.length}
                              </Badge>
                            );
                          })
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setOpenId(isOpen ? null : person.id)}
                      >
                        {isOpen ? 'Close' : 'History'}
                      </Button>
                      <Button size="sm" onClick={() => setOpenId(isOpen ? null : person.id)}>
                        {isOpen ? 'Hide permissions' : 'Edit permissions'}
                      </Button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="space-y-3 border-t border-line pt-3">
                      {isSelf && (
                        <p className="text-[12.5px] font-medium text-warning">You cannot change your own permissions.</p>
                      )}
                      <fieldset disabled={isSelf} className="space-y-4">
                        <legend className="mb-1 text-[12.5px] font-semibold">Permissions for {person.name}</legend>
                        {PERMISSION_GROUPS.map((group) => (
                          <section key={group.id} className="border border-line">
                            <div className="border-b border-line bg-muted/40 px-3 py-2">
                              <p className="text-[13px] font-semibold">{group.label}</p>
                              <p className="text-[11.5px] text-muted-foreground">{group.description}</p>
                            </div>
                            <div className="grid gap-2 p-3 sm:grid-cols-2">
                              {group.keys.map((key) => {
                                const checked = effective.includes(key);
                                const locked = !isAdmin && ADMIN_ONLY.includes(key);
                                return (
                                  <label
                                    key={key}
                                    className={
                                      locked
                                        ? 'flex items-start gap-2 border border-line bg-muted/40 p-2 text-[12.5px] opacity-70'
                                        : 'flex items-start gap-2 border border-line p-2 text-[12.5px] hover:bg-muted/30'
                                    }
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      disabled={isSelf || locked}
                                      onChange={(e) => {
                                        const next = e.target.checked
                                          ? [...effective, key]
                                          : effective.filter((k) => k !== key);
                                        setDrafts((prev) => ({
                                          ...prev,
                                          [person.id]: PERMISSION_KEYS.filter((k) => next.includes(k))
                                        }));
                                      }}
                                      className="mt-0.5"
                                    />
                                    <span>
                                      <span className="block font-medium">{PERMISSION_LABELS[key]}</span>
                                      {locked && (
                                        <span className="block text-[11px] text-muted-foreground">
                                          Only the primary administrator can change this.
                                        </span>
                                      )}
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          </section>
                        ))}
                      </fieldset>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          disabled={!dirty || saveMutation.isPending || isSelf}
                          onClick={() => setPendingSave(person)}
                        >
                          Save permissions
                        </Button>
                        {dirty && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={saveMutation.isPending}
                            onClick={() =>
                              setDrafts((prev) => {
                                const next = { ...prev };
                                delete next[person.id];
                                return next;
                              })
                            }
                          >
                            Discard changes
                          </Button>
                        )}
                        {dirty && <span className="text-[12px] font-medium text-warning">Unsaved changes</span>}
                      </div>
                      <PermissionHistory facultyId={person.id} />
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {pendingSave && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md border border-line bg-card p-5 shadow-dossier">
            <h2 className="font-display text-xl">Save permission changes?</h2>
            <p className="mt-1 text-[12.5px] text-muted-foreground">These changes take effect immediately for {pendingSave.name}.</p>
            <div className="mt-3 space-y-2 text-[13px]">
              {pendingChanges.added.length > 0 && (
                <div>
                  <p className="font-semibold text-success">Grant:</p>
                  <ul className="mt-1 space-y-0.5">
                    {pendingChanges.added.map((k) => (
                      <li key={k}>+ {PERMISSION_LABELS[k]}</li>
                    ))}
                  </ul>
                </div>
              )}
              {pendingChanges.removed.length > 0 && (
                <div>
                  <p className="font-semibold text-danger">Revoke:</p>
                  <ul className="mt-1 space-y-0.5">
                    {pendingChanges.removed.map((k) => (
                      <li key={k}>− {PERMISSION_LABELS[k]}</li>
                    ))}
                  </ul>
                </div>
              )}
              {pendingChanges.added.length === 0 && pendingChanges.removed.length === 0 && (
                <p className="text-muted-foreground">No permissions changed.</p>
              )}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPendingSave(null)} disabled={saveMutation.isPending}>
                Cancel
              </Button>
              <Button
                onClick={() => saveMutation.mutate({ id: pendingSave.id, permissions: drafts[pendingSave.id] ?? pendingSave.permissions })}
                disabled={saveMutation.isPending || (pendingChanges.added.length === 0 && pendingChanges.removed.length === 0)}
              >
                {saveMutation.isPending ? 'Saving…' : 'Confirm and save'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PermissionHistory({ facultyId }: { facultyId: string }) {
  const { data, isLoading } = useQuery({
    queryKey: ['permissions', 'history', facultyId],
    queryFn: () => request<{ data: FacultyPermission[] }>(`/api/permissions/faculty/${facultyId}/history`)
  });
  return (
    <div className="border-t border-line pt-3">
      <p className="mb-1.5 text-[12.5px] font-semibold">Permission history</p>
      {isLoading ? (
        <p className="text-[12px] text-muted-foreground">Loading history…</p>
      ) : (data?.data.length ?? 0) === 0 ? (
        <p className="text-[12px] text-muted-foreground">No permissions have been granted yet.</p>
      ) : (
        <ul className="space-y-1.5 text-[12.5px]">
          {data!.data.map((row) => (
            <li key={row.id} className="flex flex-wrap items-baseline gap-x-2">
              <Badge variant={row.revoked_at ? 'destructive' : 'success'}>
                {row.revoked_at ? 'Revoked' : 'Granted'}
              </Badge>
              <span className="font-medium">{PERMISSION_LABELS[row.permission_key] || row.permission_key}</span>
              <span className="text-muted-foreground">
                {row.revoked_at
                  ? `${new Date(row.granted_at).toLocaleString('en-IN')} → revoked ${new Date(row.revoked_at).toLocaleString('en-IN')}`
                  : new Date(row.granted_at).toLocaleString('en-IN')}
              </span>
              <span className="text-muted-foreground">by {row.granted_by_name || 'system'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
