import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';
import type { RequestStatus } from '@shared/types';

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[12px] font-semibold leading-5 tracking-[0.01em]',
  {
    variants: {
      variant: {
        default: 'border-line bg-muted text-foreground',
        success: 'border-success/25 bg-success-soft text-success',
        warning: 'border-warning/25 bg-warning-soft text-warning',
        destructive: 'border-danger/25 bg-danger-soft text-danger',
        info: 'border-primary-500/20 bg-primary-50 text-primary-600'
      }
    },
    defaultVariants: { variant: 'default' }
  }
);

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

// Status -> variant + icon mapping (color + text + icon, never color alone)
export function statusBadgeVariant(status: RequestStatus): {
  variant: 'success' | 'warning' | 'destructive' | 'info' | 'default';
  label: string;
  icon: string;
} {
  switch (status) {
    case 'Approved':
      return { variant: 'success', label: 'Approved', icon: '✓' };
    case 'Completed':
      return { variant: 'success', label: 'Completed', icon: '✓' };
    case 'Rejected':
      return { variant: 'destructive', label: 'Rejected', icon: '✕' };
    case 'Pending':
      return { variant: 'info', label: 'Pending', icon: '•' };
    case 'Partially Approved':
      return { variant: 'warning', label: 'Partially Approved', icon: '◐' };
    case 'Proof Pending':
      return { variant: 'warning', label: 'Proof Pending', icon: '▣' };
  }
}
