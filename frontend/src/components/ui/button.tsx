import { forwardRef } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const buttonVariants = cva(
  'inline-flex select-none items-center justify-center gap-2 rounded-md text-[13.5px] font-semibold tracking-[0.01em] transition-[background-color,border-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-600 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: {
        primary:
          'bg-primary-700 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] hover:bg-primary-600 active:bg-primary-900',
        secondary: 'bg-muted text-foreground hover:bg-muted/70',
        outline: 'border border-line bg-card text-foreground hover:border-foreground/25 hover:bg-muted/50',
        ghost: 'text-foreground hover:bg-muted/70',
        success: 'bg-success text-white hover:bg-success/90 active:bg-success/90',
        danger: 'bg-danger text-white hover:bg-danger/90 active:bg-danger/90',
        destructive: 'bg-accent-600 text-white hover:bg-accent-700 active:bg-accent-700'
      },
      size: {
        sm: 'h-8 px-3 text-[12.5px]',
        md: 'h-10 px-4',
        lg: 'h-11 px-5 text-sm'
      }
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md'
    }
  }
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => (
    <button className={cn(buttonVariants({ variant, size }), className)} type={type} ref={ref} {...props} />
  )
);
Button.displayName = 'Button';
