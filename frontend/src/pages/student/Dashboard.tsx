import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { request } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { Button } from '../../components/ui/button';
import { Badge, statusBadgeVariant } from '../../components/ui/badge';
import { SkeletonList } from '../../components/common/Skeleton';
import type { DashboardStats, FacultyDesignation } from '@shared/types';
import { DESIGNATION_LABELS } from '@shared/types';
import { formatDateTime } from '../../lib/utils';

export function StudentDashboard() {
  const { profile } = useAuth();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['dashboard-stats'],
    queryFn: () => request<DashboardStats>('/api/requests/stats')
  });

  const firstName = profile?.name?.split(' ')[0];

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-5 border-b border-line pb-6">
        <div>
          <p className="text-[12px] font-semibold text-accent-600">Your record</p>
          <h1 className="mt-2 font-display text-[34px] leading-tight tracking-tight">
            Welcome back{firstName ? `, ${firstName}` : ''}
          </h1>
          <p className="page-sub">
            Event permissions and medical leave, from request to final decision.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/new-event">
            <Button>New event request</Button>
          </Link>
          <Link to="/new-medical">
            <Button variant="outline">Medical leave</Button>
          </Link>
        </div>
      </header>

      <section
        aria-label="Your faculty counsellor"
        className="border border-line bg-card px-5 py-4 shadow-dossier"
      >
        <p className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-primary-600">
          Your faculty counsellor
        </p>
        {profile?.counsellor_name ? (
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className="font-display text-2xl tracking-tight">{profile.counsellor_name}</p>
            {profile.counsellor_designation && (
              <p className="text-[13px] font-medium text-muted-foreground">
                {DESIGNATION_LABELS[profile.counsellor_designation as FacultyDesignation]}
              </p>
            )}
            {profile.counsellor_dept && (
              <p className="text-[13px] text-muted-foreground">· {profile.counsellor_dept}</p>
            )}
          </div>
        ) : (
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            No counsellor is assigned yet. The office will assign one.
          </p>
        )}
      </section>

      <section aria-label="Request counts" className="grid grid-cols-2 border border-line bg-card sm:grid-cols-4">
        <CountCell label="Pending" value={data?.pendingCount} index={0} />
        <CountCell label="Approved" value={data?.approvedCount} index={1} />
        <CountCell label="Rejected" value={data?.rejectedCount} index={2} />
        <CountCell label="Completed" value={data?.completedCount} index={3} />
      </section>

      <section className="border border-line bg-card shadow-dossier">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="panel-title">Recent activity</h2>
          <Link to="/history" className="text-[12.5px] font-medium text-accent-600 underline-offset-4 hover:underline">
            Full history
          </Link>
        </div>

        {isLoading ? (
          <div className="p-5">
            <SkeletonList count={3} />
          </div>
        ) : isError ? (
          <div className="px-5 py-8 text-sm text-danger">
            Your activity could not load.{' '}
            <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>
              Try again
            </Button>
          </div>
        ) : data && data.recentActivity.length === 0 ? (
          <div className="px-5 py-10">
            <p className="font-display text-lg">No requests yet</p>
            <p className="mt-1.5 max-w-sm text-[13.5px] leading-relaxed text-muted-foreground">
              Start with an event request if you are travelling for a competition, or a medical leave
              if you need time away from class.
            </p>
            <div className="mt-5 flex gap-2">
              <Link to="/new-event">
                <Button size="sm">Create event request</Button>
              </Link>
              <Link to="/new-medical">
                <Button size="sm" variant="outline">
                  Apply for leave
                </Button>
              </Link>
            </div>
          </div>
        ) : (
          <ul>
            {(data?.recentActivity || []).map((item) => {
              const { variant, label, icon } = statusBadgeVariant(item.status);
              return (
                <li key={`${item.type}-${item.id}`}>
                  <Link
                    to={item.type === 'event' ? `/event/${item.id}` : `/medical/${item.id}`}
                    className="data-row transition-colors hover:bg-muted/40"
                  >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{item.title}</p>
                    <p className="mt-0.5 text-[12px] text-muted-foreground">
                      {item.type === 'event' ? 'Event permission' : 'Medical leave'} ·{' '}
                      {formatDateTime(item.updatedAt)}
                      {item.type === 'event' && (item.status === 'Approved' || item.status === 'Proof Pending') && (
                        <span className="font-medium text-accent-600"> · Open to upload proof</span>
                      )}
                    </p>
                  </div>
                  <Badge variant={variant}>
                    <span aria-hidden="true">{icon}</span> {label}
                  </Badge>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

const cellBorders = [
  'border-b border-r sm:border-b-0',
  'border-b sm:border-b-0 sm:border-r',
  'border-r',
  ''
];

function CountCell({ label, value, index }: { label: string; value?: number; index: number }) {
  return (
    <div className={`border-line px-5 py-5 ${cellBorders[index]}`}>
      <p className="text-[12px] font-medium text-muted-foreground">{label}</p>
      <p className="stat-value mt-1">{value ?? '—'}</p>
    </div>
  );
}
