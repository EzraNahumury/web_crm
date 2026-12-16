import React from 'react';

/* Table building blocks — head/cell seragam dengan token.
   Pakai: <TableWrap minWidth={1000}><thead><tr><Th>..</Th></tr></thead><tbody>..</tbody></TableWrap> */

type Align = 'left' | 'right' | 'center';
const alignCls = (a: Align) => (a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left');

export function TableWrap({
  children, minWidth, className = '',
}: {
  children: React.ReactNode;
  minWidth?: number;
  className?: string;
}) {
  return (
    <div className={`rounded-xl bg-[var(--surface-1)] border border-[var(--border)] overflow-hidden ${className}`}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" style={minWidth ? { minWidth } : undefined}>{children}</table>
      </div>
    </div>
  );
}

export function Th({ children, align = 'left', className = '' }: { children?: React.ReactNode; align?: Align; className?: string }) {
  return (
    <th className={`bg-[var(--surface-2)] text-[11px] text-[var(--text-subtle)] font-semibold ${alignCls(align)} px-4 py-3 uppercase tracking-wider whitespace-nowrap ${className}`}>
      {children}
    </th>
  );
}

export function Td({ children, align = 'left', className = '' }: { children?: React.ReactNode; align?: Align; className?: string }) {
  return <td className={`px-4 py-3 text-[var(--text)] ${alignCls(align)} ${className}`}>{children}</td>;
}

export function Tr({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <tr className={`border-b border-[var(--border-soft)] last:border-0 hover:bg-[var(--hover)] transition-colors ${className}`}>{children}</tr>;
}
