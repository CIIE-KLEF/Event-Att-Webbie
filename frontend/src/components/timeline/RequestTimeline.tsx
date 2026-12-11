import type { Approval } from '@shared/types';
import { formatDateTime } from '../../lib/utils';
import { cn } from '../../lib/utils';

interface RequestTimelineProps {
  approvals: Approval[];
  expectedApprovers: string[];
  requestStatus: string;
}

export function RequestTimeline({ approvals, expectedApprovers, requestStatus }: RequestTimelineProps) {
  const byRole = new Map(approvals.map((a) => [a.approver_role, a]));

  const isTerminal = ['Approved', 'Rejected', 'Completed'].includes(requestStatus);

  return (
    <ol className="relative ml-3 space-y-6 border-l pl-6" aria-label="Approval timeline">
      {expectedApprovers.map((role) => {
        const approval = byRole.get(role as Approval['approver_role']);
        const isDecided = !!approval;
        const isApproved = approval?.decision === 'approved';
        const isRejected = approval?.decision === 'rejected';

        const dotClass = isApproved
          ? 'border-emerald-500 bg-emerald-500'
          : isRejected
            ? 'border-red-500 bg-red-500'
            : isTerminal && !isDecided
              ? 'border-border bg-muted'
              : 'border-primary-500 bg-background';

        const statusText = isApproved ? 'Approved' : isRejected ? 'Rejected' : isTerminal ? 'Not required' : 'Pending';

        return (
          <li key={role} className="relative">
            <span
              className={cn(
                'absolute -left-[1.4rem] flex h-5 w-5 items-center justify-center rounded-full border-2 text-[10px] text-white',
                dotClass
              )}
              aria-hidden="true"
            >
              {isApproved ? '✓' : isRejected ? '✕' : '•'}
            </span>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-sm font-medium capitalize">{role.replace('_', ' ')}</span>
              <span
                className={cn(
                  'text-xs font-medium',
                  isApproved && 'text-emerald-600',
                  isRejected && 'text-red-600',
                  !isDecided && 'text-muted-foreground'
                )}
              >
                {statusText}
              </span>
            </div>
            {approval?.comment && (
              <blockquote className="mt-1 rounded-md bg-muted p-2 text-xs italic text-muted-foreground">
                “{approval.comment}”
              </blockquote>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {approval ? formatDateTime(approval.decided_at) : 'Awaiting decision'}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
