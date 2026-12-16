'use client';
import React from 'react';

/* Input / Textarea / Select / SearchInput / Label — design token.
   inputClass diekspor untuk dipakai di field custom. */

export const inputClass =
  'w-full bg-[var(--surface-inset)] border border-[var(--border)] rounded-lg px-3 py-2.5 text-sm ' +
  'text-[var(--text)] placeholder:text-[var(--text-subtle)] transition-colors ' +
  'focus:outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)]';

export function Label({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <label className={`block text-xs font-medium text-[var(--text-muted)] mb-1.5 ${className}`}>{children}</label>;
}

export function Input({ className = '', ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${inputClass} ${className}`} {...props} />;
}

export function Textarea({ className = '', ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${inputClass} ${className}`} {...props} />;
}

export function Select({ className = '', children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`${inputClass} ${className}`} {...props}>{children}</select>;
}

export function SearchInput({ className = '', ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="relative">
      <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
      </svg>
      <input className={`${inputClass} pl-9 ${className}`} {...props} />
    </div>
  );
}
