import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';
import type { RequestStatus } from '@shared/types';

const badgeVariants = cva('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium', {
  variants: {
    variant: {
      default: 'bg-muted text-foreground',
      success: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200',
      warning: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200',
      destructive: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200',
      info: 'bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200'
    }
  },
  defaultVariants: { variant: 'default' }
});

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

// Status -> variant + icon mapping (color + text + icon, never color alone)
export function statusBadgeVariant(status: RequestStatus): { variant: 'success' | 'warning' | 'destructive' | 'info' | 'default'; label: string; icon: string } {
  switch (status) {
    case 'Approved':
      return { variant: 'success', label: 'Approved', icon: '✓' };
    case 'Completed':
      return { variant: 'success', label: 'Completed', icon: '✓' };
    case 'Rejected':
      return { variant: 'destructive', label: 'Rejected', icon: '✕' };
    case 'Pending':
      return { variant: 'info', label: 'Pending', icon: '⏳' };
    case 'Partially Approved':
      return { variant: 'warning', label: 'Partially Approved', icon: '◔' };
    case 'Proof Pending':
      return { variant: 'warning', label: 'Proof Pending', icon: '📎' };
  }
}
