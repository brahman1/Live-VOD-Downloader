import { ButtonHTMLAttributes, ReactNode, useEffect, useRef } from 'react';

export const APP_NAME = 'Aval';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** Three streams (video sites, files, torrents) joining into one arrow pointing down. */
export function Logo({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M5 3.5c0 7 7 6 7 12.5M12 3.5V16M19 3.5c0 7-7 6-7 12.5M7.5 15.5 12 20.5l4.5-5" />
    </svg>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' };

const VARIANTS = {
  primary: 'bg-accent text-on-accent hover:bg-accent-strong font-semibold',
  secondary: 'bg-surface text-ink border border-line hover:bg-raised font-semibold',
  ghost: 'text-ink2 hover:bg-raised hover:text-ink',
  danger: 'bg-surface text-err border border-line hover:bg-err/10 font-semibold',
};

export function Button({ variant = 'secondary', size = 'md', className, type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg whitespace-nowrap transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
        size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-[13px]',
        VARIANTS[variant],
        className,
      )}
      {...props}
    />
  );
}

/** Square button that only shows an icon: the label is read by screen readers and shown on hover. */
export function IconButton({ label, className, type = 'button', children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cx('inline-grid place-items-center w-7 h-7 rounded-md text-ink2 hover:bg-raised hover:text-ink transition-colors disabled:opacity-40 disabled:cursor-not-allowed [&>svg]:w-4 [&>svg]:h-4', className)}
      {...props}
    >
      {children}
    </button>
  );
}

export type TagTone = 'live' | 'ok' | 'warn' | 'err' | 'accent' | 'muted';

const TAG_TONES: Record<TagTone, string> = {
  live: 'bg-live/12 text-live',
  ok: 'bg-ok/12 text-ok',
  warn: 'bg-warn/14 text-warn',
  err: 'bg-err/12 text-err',
  accent: 'bg-accent-soft text-accent',
  muted: 'bg-raised text-ink2',
};

export function Tag({ tone = 'muted', children, className }: { tone?: TagTone; children: ReactNode; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1 px-1.5 py-px rounded-full text-[11px] font-semibold whitespace-nowrap', TAG_TONES[tone], className)}>
      {children}
    </span>
  );
}

/** A choice among a few options, shown as joined buttons. */
export function Segmented<T extends string>({ value, onChange, options, label }: {
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: ReactNode; disabled?: boolean; title?: string }>;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 p-0.5 rounded-lg bg-raised border border-line">
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={option.disabled}
          title={option.title}
          onClick={() => onChange(option.value)}
          className={cx(
            'h-7 px-2.5 rounded-md text-xs font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center gap-1.5',
            value === option.value ? 'bg-surface text-ink shadow-[0_0_0_1px_var(--line)]' : 'text-ink2 hover:text-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (value: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start justify-between gap-4 py-2">
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold text-ink">{label}</span>
        {hint && <span className="block text-xs text-ink2">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={event => onChange(event.target.checked)} className="mt-0.5 w-4 h-4 shrink-0 accent-accent cursor-pointer" />
    </label>
  );
}

/** Centered box above the window, closed by Escape or a click outside. */
export function Dialog({ title, onClose, children, width = 'max-w-xl' }: { title: string; onClose: () => void; children: ReactNode; width?: string }) {
  const panel = useRef<HTMLDivElement>(null);
  // Read while rendering: a field of the dialog that focuses itself does so before any effect runs.
  const opener = useRef(document.activeElement as HTMLElement | null);

  // Focus enters the dialog (so Escape closes it) and returns to where it was afterwards.
  useEffect(() => {
    const previous = opener.current;
    if (panel.current && !panel.current.contains(document.activeElement)) panel.current.focus();
    return () => previous?.focus?.();
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-6"
      onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={event => { if (event.key === 'Escape') onClose(); }}
    >
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={cx('w-full max-h-full overflow-auto bg-surface border border-line rounded-xl shadow-2xl focus:outline-none', width)}>
        {children}
      </div>
    </div>
  );
}
