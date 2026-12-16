import React from 'react';

/* Badge / StatusPill — soft tint + warna semantik dari token. */

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

const TONE: Record<Tone, string> = {
  neutral: 'bg-[var(--hover)] text-[var(--text-muted)] border border-[var(--border)]',
  accent: 'bg-[var(--accent-soft)] text-[var(--accent)] border border-transparent',
  success: 'bg-[var(--success-soft)] text-[var(--success)] border border-transparent',
  warning: 'bg-[var(--warning-soft)] text-[var(--warning)] border border-transparent',
  danger: 'bg-[var(--danger-soft)] text-[var(--danger)] border border-transparent',
  info: 'bg-[var(--info-soft)] text-[var(--info)] border border-transparent',
};

const DOT: Record<Tone, string> = {
  neutral: 'bg-[var(--text-subtle)]',
  accent: 'bg-[var(--accent)]',
  success: 'bg-[var(--success)]',
  warning: 'bg-[var(--warning)]',
  danger: 'bg-[var(--danger)]',
  info: 'bg-[var(--info)]',
};

export function Badge({ tone = 'neutral', className = '', children }: { tone?: Tone; className?: string; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full whitespace-nowrap ${TONE[tone]} ${className}`}>
      {children}
    </span>
  );
}

export function StatusPill({ tone = 'neutral', children }: { tone?: Tone; children: React.ReactNode }) {
  return (
    <Badge tone={tone}>
      <span className={`w-1.5 h-1.5 rounded-full ${DOT[tone]}`} />
      {children}
    </Badge>
  );
}
