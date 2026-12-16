'use client';
import React from 'react';

/* Button primitif — pakai design token. variant + size.
   buttonVariants() diekspor supaya <Link> bisa pakai gaya yang sama. */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
export type ButtonSize = 'sm' | 'md';

const BASE =
  'inline-flex items-center justify-center gap-2 font-semibold rounded-lg transition-colors ' +
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-soft)] ' +
  'disabled:opacity-50 disabled:cursor-not-allowed';

const SIZES: Record<ButtonSize, string> = {
  sm: 'text-xs px-3 py-1.5',
  md: 'text-sm px-4 py-2.5',
};

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white shadow-lg shadow-[var(--accent)]/20',
  secondary: 'border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--hover)]',
  ghost: 'text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--hover)]',
  danger: 'bg-[var(--danger)] text-white hover:brightness-110',
  subtle: 'bg-[var(--accent-soft)] text-[var(--accent)] hover:brightness-110',
};

export function buttonVariants(variant: ButtonVariant = 'primary', size: ButtonSize = 'md'): string {
  return `${BASE} ${SIZES[size]} ${VARIANTS[variant]}`;
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({ variant = 'primary', size = 'md', className = '', ...props }: ButtonProps) {
  return <button className={`${buttonVariants(variant, size)} ${className}`} {...props} />;
}
