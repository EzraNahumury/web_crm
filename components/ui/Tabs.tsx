'use client';
import React from 'react';

/* Tabs segmented — design token. Generic atas value string. */

export function Tabs<T extends string>({
  tabs, value, onChange, className = '',
}: {
  tabs: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={`inline-flex items-center gap-1 bg-[var(--surface-inset)] rounded-lg p-1 border border-[var(--border)] ${className}`}>
      {tabs.map(t => (
        <button
          key={t.value}
          onClick={() => onChange(t.value)}
          className={`text-xs font-semibold px-3 py-1.5 rounded-md transition-colors ${
            value === t.value ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
