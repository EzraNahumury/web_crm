'use client';

// Period selector gaya dashboard: dropdown bulan + tahun, range Dari/Sampai,
// prev/next (±1 hari), quick (Hari Ini / 7 Hari / 30 Hari / Semua) + label.
// from/to kosong ('') = "Semua Periode". Dipakai di Report Real Pengeluaran
// Bahan & Jadwal PPIC. Pakai design token biar jalan di dark & light.

const MONTHS_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function monthStartISO(y: number, m: number): string {
  return `${y}-${String(m + 1).padStart(2, '0')}-01`;
}
export function monthEndISO(y: number, m: number): string {
  const last = new Date(y, m + 1, 0).getDate();
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}
function daysAgoISO(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function shiftISO(dateStr: string, days: number): string {
  if (!dateStr) return dateStr;
  const d = new Date(dateStr + 'T00:00:00');
  if (isNaN(d.getTime())) return dateStr;
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function formatPeriod(from: string, to: string): string {
  if (!from || !to) return 'Semua Periode';
  const f = new Date(from + 'T00:00:00');
  const t = new Date(to + 'T00:00:00');
  if (isNaN(f.getTime()) || isNaN(t.getTime())) return '';
  return `${f.getDate()} ${MS[f.getMonth()]} ${f.getFullYear()} – ${t.getDate()} ${MS[t.getMonth()]} ${t.getFullYear()}`;
}

export default function PeriodPicker({ from, to, onFrom, onTo }: {
  from: string; to: string;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
}) {
  const now = new Date();
  const selYear = from ? Number(from.slice(0, 4)) : now.getFullYear();
  const selMonth = from ? Number(from.slice(5, 7)) - 1 : now.getMonth();
  const years: number[] = [];
  for (let y = now.getFullYear() + 1; y >= 2024; y--) years.push(y);
  if (!years.includes(selYear)) { years.push(selYear); years.sort((a, b) => b - a); }
  const setMonthYear = (y: number, m: number) => { onFrom(monthStartISO(y, m)); onTo(monthEndISO(y, m)); };
  const shiftBoth = (d: number) => { if (from) onFrom(shiftISO(from, d)); if (to) onTo(shiftISO(to, d)); };
  const isAll = !from && !to;

  const selCls = 'bg-[var(--surface-inset)] border border-[var(--border)] text-[var(--text)] text-sm rounded-lg px-3 py-1.5 focus:outline-none focus:border-[var(--accent)] cursor-pointer';
  const navCls = 'w-8 h-8 rounded-lg border border-[var(--border)] grid place-items-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--hover)] transition-colors';
  const quickCls = 'px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded-lg transition-colors';

  return (
    <div className="rounded-2xl bg-[var(--surface-1)] border border-[var(--border)] p-3 flex flex-wrap items-center gap-2 sm:gap-3">
      <span className="text-xs text-[var(--text-subtle)] uppercase tracking-wider">Periode</span>
      <select value={selMonth} onChange={e => setMonthYear(selYear, Number(e.target.value))} className={selCls}>
        {MONTHS_ID.map((m, i) => <option key={m} value={i}>{m}</option>)}
      </select>
      <select value={selYear} onChange={e => setMonthYear(Number(e.target.value), selMonth)} className={selCls}>
        {years.map(y => <option key={y} value={y}>{y}</option>)}
      </select>
      <div className="h-6 w-px bg-[var(--border)] hidden sm:block" />
      <button onClick={() => shiftBoth(-1)} className={navCls} title="Mundur 1 hari">
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
      </button>
      <div className="flex items-center gap-1.5">
        <span className="text-xs text-[var(--text-subtle)]">Dari:</span>
        <input type="date" value={from || monthStartISO(selYear, selMonth)} onChange={e => onFrom(e.target.value)}
          className="bg-[var(--surface-inset)] border border-[var(--border)] text-[var(--text)] text-sm rounded-lg px-3 py-1.5 focus:outline-none focus:border-[var(--accent)] date-input" />
      </div>
      <div className="flex items-center gap-1.5">
        <span className="text-xs text-[var(--text-subtle)]">Sampai:</span>
        <input type="date" value={to || monthEndISO(selYear, selMonth)} onChange={e => onTo(e.target.value)}
          className="bg-[var(--surface-inset)] border border-[var(--border)] text-[var(--text)] text-sm rounded-lg px-3 py-1.5 focus:outline-none focus:border-[var(--accent)] date-input" />
      </div>
      <button onClick={() => shiftBoth(1)} className={navCls} title="Maju 1 hari">
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
      </button>
      <div className="flex items-center gap-1 ml-1 flex-wrap">
        <button onClick={() => { onFrom(todayISO()); onTo(todayISO()); }} className={quickCls}>Hari Ini</button>
        <button onClick={() => { onFrom(daysAgoISO(6)); onTo(todayISO()); }} className={quickCls}>7 Hari</button>
        <button onClick={() => { onFrom(daysAgoISO(29)); onTo(todayISO()); }} className={quickCls}>30 Hari</button>
        <button onClick={() => { onFrom(''); onTo(''); }}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${isAll ? 'bg-[var(--accent)] border-[var(--accent)] text-white' : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--hover)]'}`}>
          Semua
        </button>
      </div>
      <span className="text-[11px] text-[var(--text-subtle)] ml-auto">{formatPeriod(from, to)}</span>
    </div>
  );
}
