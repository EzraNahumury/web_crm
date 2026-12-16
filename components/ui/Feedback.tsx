import React from 'react';

/* Spinner / Skeleton / EmptyState — loading & empty state seragam. */

export function Spinner({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={`animate-spin text-[var(--text-subtle)] ${className}`} fill="none" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-[var(--hover)] ${className}`} />;
}

export function EmptyState({
  icon, title, description, action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      {icon && <div className="w-12 h-12 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] grid place-items-center">{icon}</div>}
      <p className="text-sm font-medium text-[var(--text)]">{title}</p>
      {description && <p className="text-xs text-[var(--text-subtle)] max-w-xs">{description}</p>}
      {action}
    </div>
  );
}
