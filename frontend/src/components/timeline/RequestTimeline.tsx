import type { Approval } from '@shared/types';
import { formatDateTime } from '../../lib/utils';
import { cn } from '../../lib/utils';

interface RequestTimelineProps {
  approvals: Approval[];
  expectedApprovers: string[];
  requestStatus: string;
}

const roleNames: Record<string, string> = {
  student_counsellor: 'Student Counsellor',
  laukya: 'Prof. Laukya',
  raju: 'Prof. Raju',
  suresh: 'Dr. Suresh',
  general_faculty: 'Faculty'
};

export function RequestTimeline({ approvals, expectedApprovers, requestStatus }: RequestTimelineProps) {
  const byRole = new Map(approvals.map((a) => [a.approver_role, a]));
  const isTerminal = ['Approved', 'Rejected', 'Completed'].includes(requestStatus);

  return (
    <ol className="relative space-y-5 border-l border-line pl-5" aria-label="Approval timeline">
      {expectedApprovers.map((role) => {
        const approval = byRole.get(role as Approval['approver_role']);
        const isApproved = approval?.decision === 'approved';
        const isRejected = approval?.decision === 'rejected';

        const markerClass = isApproved
          ? 'border-success bg-success text-white'
          : isRejected
            ? 'border-accent-600 bg-accent-600 text-white'
            : isTerminal
              ? 'border-line bg-muted text-muted-foreground'
              : 'border-primary-500 bg-card text-primary-500';

        const statusText = isApproved ? 'Approved' : isRejected ? 'Rejected' : isTerminal ? 'Not needed' : 'Awaiting';

        return (
          <li key={role} className="relative">
            <span
              className={cn(
                'absolute -left-[1.72rem] flex h-[18px] w-[18px] items-center justify-center border text-[10px] leading-none',
                markerClass
              )}
              aria-hidden="true"
            >
              {isApproved ? '✓' : isRejected ? '✕' : ''}
            </span>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-[13.5px] font-semibold">{roleNames[role] || role.replace('_', ' ')}</span>
              <span
                className={cn(
                  'text-[11.5px] font-semibold',
                  isApproved && 'text-success',
                  isRejected && 'text-accent-600',
                  !approval && 'text-muted-foreground'
                )}
              >
                {statusText}
              </span>
            </div>
            {approval?.comment && (
              <p className="mt-1.5 border-l-2 border-line bg-muted/50 px-3 py-2 text-[12.5px] leading-relaxed text-muted-foreground">
                {approval.comment}
              </p>
            )}
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              {approval ? formatDateTime(approval.decided_at) : 'No decision recorded'}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
