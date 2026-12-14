import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../../lib/api';
import { groupByYearAndTeam } from '../../lib/studentGroups';
import { DownloadExcel } from '../../components/common/DownloadExcel';
import { useAuth } from '../../hooks/useAuth';
import { Button } from '../../components/ui/button';
import { Badge } from '../../components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { SkeletonList } from '../../components/common/Skeleton';
import type { AssignedStudent } from '@shared/types';
import { formatDateTime } from '../../lib/utils';

interface StudentDetail {
  student: AssignedStudent;
  requests: Array<{
    id: string;
    requestType: 'event' | 'medical';
    event_name?: string;
    reason?: string;
    status: string;
    created_at: string;
  }>;
}

const YEARS = [
  { key: 'Y23', label: 'Y23' },
  { key: 'Y24', label: 'Y24' },
  { key: 'Y25', label: 'Y25' }
] as const;

// Students whose year is not Y23/Y24/Y25 land in 'other' (shown as Year not set).
function yearKey(value: string | null | undefined): string {
  const text = (value || '').trim().toUpperCase();
  return YEARS.some((y) => y.key === text) ? text : 'other';
}

export function MyStudents() {
  const { profile } = useAuth();
  const [year, setYear] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['my-students'],
    queryFn: () => request<{ data: AssignedStudent[] }>('/api/faculty/students')
  });

  const students = data?.data || [];

  const queryClient = useQueryClient();
  const removeMutation = useMutation({
    mutationFn: (id: string) => request(`/api/faculty/students/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Student removed.');
      queryClient.invalidateQueries({ queryKey: ['my-students'] });
    },
    onError: (err: unknown) => {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not remove this student.');
    }
  });

  const counts = useMemo(() => {
    const base: Record<string, number> = { all: students.length, first: 0, second: 0, third: 0, fourth: 0, other: 0 };
    for (const s of students) base[yearKey(s.year)] = (base[yearKey(s.year)] || 0) + 1;
    return base;
  }, [students]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return students.filter((s) => {
      if (year !== 'all' && yearKey(s.year) !== year) return false;
      if (!term) return true;
      return [s.name, s.student_id, s.email, s.dept, s.team_name]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(term));
    });
  }, [students, year, search]);

  const detailQuery = useQuery({
    queryKey: ['my-student-detail', openId],
    queryFn: () => request<StudentDetail>(`/api/faculty/students/${openId}`),
    enabled: !!openId
  });

  const renderStudent = (s: AssignedStudent) => (
    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{s.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {s.student_id || 'No ID'} · {s.year || 'Year not set'} · {s.dept}
                      {s.team_name ? ` · ${s.team_name}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={s.status === 'active' ? 'success' : 'destructive'}>{s.status}</Badge>
                    <Button variant="outline" size="sm" onClick={() => setOpenId(s.id)}>
                      Open profile
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-danger"
                      disabled={removeMutation.isPending}
                      onClick={() => {
                        if (window.confirm(`Remove ${s.name}? Their login is deleted. This cannot be undone.`)) {
                          removeMutation.mutate(s.id);
                        }
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </li>
  );

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <h1 className="page-title">My assigned students</h1>
        <p className="page-sub">
          Students allocated to you for counselling. Counts and lists come from the live student records.
        </p>
        <div className="mt-4">
          <DownloadExcel endpoint="/api/faculty/report/students" label="Download my students (Excel)" filename="my_students" sheetName="Students" />
        </div>
      </header>

      <div className="grid grid-cols-2 border border-line bg-card sm:grid-cols-4">
        {YEARS.map((y, i) => (
          <button
            key={y.key}
            type="button"
            onClick={() => setYear(y.key)}
            className={`border-line px-5 py-4 text-left transition-colors hover:bg-muted/40 ${
              i < 2 ? 'border-b' : ''
            } ${i % 2 === 0 ? 'border-r' : ''} sm:border-b-0 sm:border-r ${
              year === y.key ? 'bg-primary-50' : ''
            }`}
          >
            <p className="text-[12px] font-medium text-muted-foreground">{y.label}</p>
            <p className="stat-value mt-1">{counts[y.key] ?? 0}</p>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setYear('all')}
          className={`border px-3 py-1.5 text-[12.5px] font-medium ${
            year === 'all' ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-line text-muted-foreground'
          }`}
        >
          All students ({counts.all})
        </button>
        {YEARS.map((y) => (
          <button
            key={y.key}
            type="button"
            onClick={() => setYear(y.key)}
            className={`border px-3 py-1.5 text-[12.5px] font-medium ${
              year === y.key ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-line text-muted-foreground'
            }`}
          >
            {y.label} ({counts[y.key] ?? 0})
          </button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{year === 'all' ? 'All assigned students' : YEARS.find((y) => y.key === year)?.label}</CardTitle>
          <CardDescription>{visible.length} shown</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input
            placeholder="Search name, student ID, email, branch or team"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search assigned students"
          />

          {isLoading ? (
            <SkeletonList count={4} />
          ) : isError ? (
            <p className="text-sm text-danger">Could not load your students.</p>
          ) : visible.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No students match this view. An administrator assigns students to counsellors.
            </p>
          ) : (
          <div className="space-y-5">
            {groupByYearAndTeam(visible).map((group) => (
              <section key={group.year} className="space-y-2">
                <h3 className="text-sm font-semibold">
                  {group.year === 'other' ? 'Year not set' : group.year} · {group.count} students
                </h3>
                {group.teams.map((team) => (
                  <details key={team.key || 'no-team'} className="rounded-md border border-line" open>
                    <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
                      {team.name} · {team.members.length} {team.members.length === 1 ? 'member' : 'members'}
                    </summary>
                    <ul className="divide-y divide-line px-3">{team.members.map(renderStudent)}</ul>
                  </details>
                ))}
              </section>
            ))}
          </div>
          )}
        </CardContent>
      </Card>

      {openId && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4"
          onClick={() => setOpenId(null)}
        >
          <Card className="my-8 w-full max-w-2xl bg-background" onClick={(e) => e.stopPropagation()}>
            <CardHeader>
              <CardTitle>{detailQuery.data?.student.name || 'Student profile'}</CardTitle>
              <CardDescription>
                {profile?.name ? `Counsellor: ${profile.name}` : ''}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {detailQuery.isLoading ? (
                <SkeletonList count={3} />
              ) : detailQuery.data ? (
                <>
                  <dl className="grid gap-2 text-sm sm:grid-cols-2">
                    <Row label="Student ID" value={detailQuery.data.student.student_id || '—'} />
                    <Row label="Year" value={detailQuery.data.student.year || '—'} />
                    <Row label="Branch" value={detailQuery.data.student.dept} />
                    <Row label="Email" value={detailQuery.data.student.email || '—'} />
                    <Row label="Phone" value={detailQuery.data.student.phone || '—'} />
                    <Row label="Team" value={detailQuery.data.student.team_name || '—'} />
                  </dl>

                  <div className="border-t border-line pt-3">
                    <p className="text-xs font-semibold text-muted-foreground">Recent requests</p>
                    {detailQuery.data.requests.length === 0 ? (
                      <p className="mt-2 text-sm text-muted-foreground">No requests yet.</p>
                    ) : (
                      <ul className="mt-2 divide-y divide-line border border-line">
                        {detailQuery.data.requests.map((r) => (
                          <li key={`${r.requestType}-${r.id}`} className="px-3 py-2 text-[13px]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span>{r.requestType === 'event' ? r.event_name : r.reason}</span>
                              <span className="text-xs text-muted-foreground">{r.status}</span>
                            </div>
                            <p className="text-[11.5px] text-muted-foreground">{formatDateTime(r.created_at)}</p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-sm text-danger">Could not load this student.</p>
              )}
              <div className="flex justify-end border-t border-line pt-3">
                <Button variant="ghost" onClick={() => setOpenId(null)}>Close</Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[90px_1fr] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}
