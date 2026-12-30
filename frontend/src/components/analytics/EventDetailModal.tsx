import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { request, ApiRequestError } from '../../lib/api';
import { Overlay, BucketBadge } from '../mentor/MentorBits';
import { SkeletonList } from '../common/Skeleton';
import type { ParticipationBucket } from '@shared/mentor';

// Loaded lazily by ParticipationDashboard: the detail request runs only when a
// reviewer opens an event, so the dashboard itself stays light.
const BATCH_COLORS: Record<string, string> = { Y23: '#2563EB', Y24: '#A32A3B', Y25: '#2F6B4F' };

export interface EventDetail {
  event: { eventName: string; category: string; startDate: string; endDate: string; location: string | null };
  counts: Record<ParticipationBucket, number>;
  totalParticipatingStudents: number;
  roster: Array<{
    batch: string;
    participating: number;
    teams: Array<{
      team: string;
      mentors: string[];
      students: Array<{ studentId: string; name: string; registrationId: string; mentorName: string; status: string; bucket: ParticipationBucket }>;
    }>;
  }>;
}

export default function EventDetailModal({
  eventKey,
  params,
  onClose
}: {
  eventKey: string;
  params: Record<string, string>;
  onClose: () => void;
}) {
  const [retry, setRetry] = useState(0);
  const query = useQuery({
    queryKey: ['analytics-event', eventKey, params, retry],
    queryFn: () => {
      const search = new URLSearchParams({ ...params, eventKey }).toString();
      return request<EventDetail>(`/api/analytics/event?${search}`);
    },
    staleTime: 60_000
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const data = query.data;
  const title = data?.event.eventName || 'Event details';

  return (
    <Overlay
      title={title}
      subtitle={data ? formatEventMeta(data) : undefined}
      onClose={onClose}
    >
      {query.isLoading ? (
        <SkeletonList count={3} />
      ) : query.isError ? (
        <div role="alert" className="space-y-2 text-[13px] text-danger">
          <p>{query.error instanceof ApiRequestError ? query.error.message : 'Could not load event details.'}</p>
          <button type="button" className="underline" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : data ? (
        <>
          <section aria-label="Summary" className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <Stat label="Participating students" value={data.totalParticipatingStudents} />
            <Stat label="Verified" value={data.counts.verified} />
            <Stat label="Approved" value={data.counts.approved} />
            <Stat label="Pending" value={data.counts.pending} />
            <Stat label="Rejected" value={data.counts.rejected} />
          </section>

          <section aria-label="Batch breakdown" className="grid grid-cols-3 gap-2">
            {data.roster.map((b) => (
              <div key={b.batch} className="border border-line bg-card p-3">
                <div className="flex items-center gap-2 text-[12.5px] font-medium">
                  <span aria-hidden className="inline-block h-2.5 w-2.5" style={{ background: BATCH_COLORS[b.batch] }} />
                  {b.batch}
                </div>
                <p className="mt-1 text-[20px] font-semibold tabular-nums">{b.participating}</p>
                <p className="text-[11.5px] text-muted-foreground">participating students</p>
              </div>
            ))}
          </section>

          {data.roster.map((b) => (
            <section key={b.batch} aria-label={`${b.batch} students`} className="space-y-2">
              <h3 className="text-[14px] font-semibold">
                {b.batch}
                <span className="ml-2 text-[12px] font-normal text-muted-foreground">
                  {b.teams.reduce((n, t) => n + t.students.length, 0)} students in {b.teams.length} team{b.teams.length === 1 ? '' : 's'}
                </span>
              </h3>
              {b.teams.length === 0 && <p className="text-[13px] text-muted-foreground">No students from this batch.</p>}
              {b.teams.map((t) => (
                <details key={t.team} className="border border-line bg-card" open={b.teams.length <= 3}>
                  <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2 text-[13px] font-medium">
                    <span>
                      {t.team}
                      <span className="ml-2 font-normal text-muted-foreground">
                        {t.mentors.length ? `Mentor: ${t.mentors.join(', ')}` : 'No mentor mapped'}
                      </span>
                    </span>
                    <span className="text-[12px] font-normal text-muted-foreground">{t.students.length} student{t.students.length === 1 ? '' : 's'}</span>
                  </summary>
                  <div className="overflow-x-auto border-t border-line">
                    <table className="w-full min-w-[480px] text-left text-[12.5px]">
                      <thead className="bg-muted/40 text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2">Student</th>
                          <th className="px-3 py-2">Registration ID</th>
                          <th className="px-3 py-2">Mentor</th>
                          <th className="px-3 py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {t.students.map((s) => (
                          <tr key={s.studentId}>
                            <td className="px-3 py-2 font-medium">{s.name}</td>
                            <td className="px-3 py-2">{s.registrationId || '—'}</td>
                            <td className="px-3 py-2">{s.mentorName}</td>
                            <td className="px-3 py-2"><BucketBadge bucket={s.bucket} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ))}
            </section>
          ))}
        </>
      ) : null}
    </Overlay>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="border border-line bg-card p-3">
      <p className="text-[20px] font-semibold tabular-nums">{value}</p>
      <p className="text-[11.5px] text-muted-foreground">{label}</p>
    </div>
  );
}

function formatEventMeta(d: EventDetail): string {
  const dates = d.event.startDate === d.event.endDate ? d.event.startDate : `${d.event.startDate} to ${d.event.endDate}`;
  return [dates, d.event.category, d.event.location ? `Location: ${d.event.location}` : null].filter(Boolean).join(' · ');
}
