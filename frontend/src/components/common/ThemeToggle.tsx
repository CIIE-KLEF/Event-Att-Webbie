import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { cn } from '../../lib/utils';

interface ThemeToggleProps {
  /** 'rail' sits on the dark side rail, 'plain' sits on a normal page. */
  variant?: 'rail' | 'plain';
  iconOnly?: boolean;
  className?: string;
}

export function ThemeToggle({ variant = 'plain', iconOnly = false, className }: ThemeToggleProps) {
  const [dark, setDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.theme = dark ? 'dark' : 'light';
  }, [dark]);

  const label = dark ? 'Switch to day mode' : 'Switch to night mode';

  return (
    <button
      type="button"
      onClick={() => setDark((value) => !value)}
      aria-label={label}
      aria-pressed={dark}
      title={label}
      className={cn(
        'inline-flex items-center justify-center gap-2 border px-3 py-2 text-[12.5px] font-medium transition-colors',
        variant === 'rail'
          ? 'border-white/15 text-white/70 hover:border-white/30 hover:text-white'
          : 'border-line bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground',
        iconOnly ? 'h-9 w-9 px-0' : 'w-full',
        className
      )}
    >
      {dark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
      {!iconOnly && <span>{dark ? 'Day mode' : 'Night mode'}</span>}
    </button>
  );
}
