'use client';

export const DEFAULT_PAGE_SIZE = 10;
export const DEFAULT_PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100, 250];

/**
 * Slice array for current page. Always returns a safe page (clamped to total pages).
 * Returns the slice + meta { current, total, count, from, to }.
 */
export function paginate<T>(rows: T[], page: number, pageSize: number = DEFAULT_PAGE_SIZE) {
  const count = rows.length;
  const total = Math.max(1, Math.ceil(count / pageSize));
  const current = Math.min(Math.max(1, page), total);
  const from = (current - 1) * pageSize + (count > 0 ? 1 : 0);
  const to = Math.min(current * pageSize, count);
  const slice = rows.slice((current - 1) * pageSize, current * pageSize);
  return { slice, current, total, count, from, to };
}

type PaginationProps = {
  current: number;
  total: number;
  count: number;
  pageSize?: number;
  onChange: (page: number) => void;
  // Kalau di-set, tampilkan dropdown 'Rows' di pojok kanan. Callback ini
  // yang harus reset page ke 1 dan update state pageSize di caller.
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
};

export function Pagination({
  current, total, count, pageSize = DEFAULT_PAGE_SIZE, onChange,
  onPageSizeChange, pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
}: PaginationProps) {
  // Kalau tidak butuh pagination sama sekali (semua row muat di 1 halaman)
  // DAN tidak ada onPageSizeChange, skip render. Kalau ada selector, tetap
  // render supaya user bisa ubah page size.
  if (count <= pageSize && !onPageSizeChange) return null;

  const startIdx = (current - 1) * pageSize + 1;
  const endIdx = Math.min(current * pageSize, count);
  const btn = 'inline-flex items-center justify-center w-8 h-8 pointer-coarse:w-9 pointer-coarse:h-9 text-xs font-medium rounded-lg transition-colors';
  const arrow = `${btn} text-slate-400 border border-white/10 hover:bg-white/[0.04] disabled:opacity-40 disabled:cursor-not-allowed`;

  const numbers = (items: PageItem[]) => items.map((p, i) => p === 'ellipsis' ? (
    <span key={`e-${i}`} className="px-1 text-xs text-slate-500">…</span>
  ) : (
    <button
      key={p}
      onClick={() => onChange(p)}
      className={`${btn} ${p === current ? 'bg-blue-600 text-white' : 'text-slate-400 border border-white/10 hover:bg-white/[0.04]'}`}
    >{p}</button>
  ));

  return (
    <div className="px-4 sm:px-6 py-3 border-t border-white/[0.06] flex items-center justify-between flex-wrap gap-3">
      <span className="text-xs text-slate-500">
        {count > 0 ? `Menampilkan ${startIdx}–${endIdx} dari ${count}` : 'Tidak ada data'}
      </span>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {total > 1 && (
          <div className="flex items-center gap-1">
            <button
              onClick={() => onChange(Math.max(1, current - 1))}
              disabled={current === 1}
              className={arrow}
              aria-label="Halaman sebelumnya"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" /></svg>
            </button>
            <div className="hidden sm:flex items-center gap-1">{numbers(pageItems(current, total, total <= 7 ? 7 : 1))}</div>
            <div className="flex sm:hidden items-center gap-1">{numbers(pageItems(current, total, total <= 4 ? 4 : 0))}</div>
            <button
              onClick={() => onChange(Math.min(total, current + 1))}
              disabled={current === total}
              className={arrow}
              aria-label="Halaman berikutnya"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" /></svg>
            </button>
          </div>
        )}
        {onPageSizeChange && (
          // Select bawaan: daftarnya digambar browser, jadi tidak pernah keluar layar.
          <label className="flex items-center gap-2 text-xs text-slate-500">
            Rows
            <select
              value={pageSize}
              onChange={e => onPageSizeChange(Number(e.target.value))}
              className="px-2 py-1.5 rounded-lg border border-white/10 bg-[#0d1117] text-xs text-slate-300 hover:bg-white/[0.04] transition-colors tabular-nums"
            >
              {pageSizeOptions.map(opt => <option key={opt} value={opt}>{opt}</option>)}
            </select>
          </label>
        )}
      </div>
    </div>
  );
}

type PageItem = number | 'ellipsis';

/** Nomor halaman yang ditampilkan: pertama, terakhir, dan `around` halaman di kiri-kanan yang aktif. */
function pageItems(current: number, total: number, around: number): PageItem[] {
  const out: PageItem[] = [];
  for (let p = 1; p <= total; p++) {
    if (p === 1 || p === total || Math.abs(p - current) <= around) out.push(p);
    else if (out[out.length - 1] !== 'ellipsis') out.push('ellipsis');
  }
  return out;
}
