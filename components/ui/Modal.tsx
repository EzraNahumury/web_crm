'use client';
import React, { useEffect } from 'react';

/* Modal shell seragam — overlay + panel token. Esc untuk tutup.
   Dipakai bersama ModalHeader / ModalFooter. */

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

const MAX: Record<ModalSize, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-3xl',
  xl: 'max-w-5xl',
};

export function Modal({
  open, onClose, children, size = 'md', className = '',
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  size?: ModalSize;
  className?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div
        className={`relative bg-[var(--surface-2)] border border-[var(--border)] rounded-2xl shadow-2xl shadow-black/40 w-full ${MAX[size]} max-h-[92dvh] overflow-hidden flex flex-col animate-toast-in ${className}`}
        onClick={e => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

export function ModalHeader({
  title, description, onClose,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  onClose?: () => void;
}) {
  return (
    <div className="flex items-start justify-between px-6 py-4 border-b border-[var(--border)]">
      <div className="min-w-0">
        <h3 className="text-lg font-bold text-[var(--text)] truncate">{title}</h3>
        {description && <p className="text-xs text-[var(--text-muted)] mt-0.5">{description}</p>}
      </div>
      {onClose && (
        <button onClick={onClose} className="text-[var(--text-subtle)] hover:text-[var(--text)] p-2 rounded-lg hover:bg-[var(--hover)] transition-colors shrink-0" title="Tutup (Esc)">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      )}
    </div>
  );
}

export function ModalBody({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <div className={`overflow-y-auto flex-1 p-6 ${className}`}>{children}</div>;
}

export function ModalFooter({ children }: { children: React.ReactNode }) {
  return <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-[var(--border)] bg-[var(--surface-1)]">{children}</div>;
}
