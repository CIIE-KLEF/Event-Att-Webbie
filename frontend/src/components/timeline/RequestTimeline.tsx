import type { Approval, ResolvedApproverStep } from '@shared/types';
import { formatDateTime } from '../../lib/utils';
import { cn } from '../../lib/utils';

interface RequestTimelineProps {
  approvals: Approval[];
  approvers: ResolvedApproverStep[];
  requestStatus: string;
}

export function RequestTimeline({ approvals, approvers, requestStatus }: RequestTimelineProps) {
  const byKey = new Map(approvals.map((a) => [a.approver_key || a.approver_role, a]));
  const isTerminal = ['Approved', 'Rejected', 'Completed'].includes(requestStatus);

  if (!approvers || approvers.length === 0) {
    return (
      <p className="text-[13px] text-muted-foreground">
        No approval steps are set for this request type yet.
      </p>
    );
  }

  return (
    <ol className="relative space-y-5 border-l border-line pl-5" aria-label="Approval timeline">
      {approvers.map((step) => {
        const approval = byKey.get(step.approver_key);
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
          <li key={step.id} className="relative">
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
              <span className="text-[13.5px] font-semibold">
                {step.shown_name || step.call_sign}
              </span>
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
            {approval?.public_response && (
              <p className="mt-1.5 border-l-2 border-success/40 bg-success-soft px-3 py-2 text-[12.5px] leading-relaxed">
                {approval.public_response}
              </p>
            )}
            {approval?.comment && (
              <p className="mt-1.5 border-l-2 border-line bg-muted/50 px-3 py-2 text-[12.5px] leading-relaxed text-muted-foreground">
                Private note: {approval.comment}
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
