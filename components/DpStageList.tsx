'use client';
import { useEffect, useMemo, useState } from 'react';
import BroadcastModal, { type BroadcastRecipient } from '@/components/BroadcastModal';

// Daftar customer per tahap DP (dipakai 2 halaman: Baru DP Design & Sudah DP
// Produksi). Granular per ORDER. Data dari /api/analisa/dp-stage.
type DpRow = {
  id: number;
  no_order: string;
  customer_nama: string;
  customer_phone: string;
  customer_kabupaten: string;
  tanggal_order: string;
  status: string;
  dp_desain_amount: number;
  dp_desain_tgl: string;
  dp_produksi_amount: number;
  dp_produksi_tgl: string;
};

const rupiah = (v: number) => (v > 0 ? `Rp ${Number(v || 0).toLocaleString('id-ID')}` : '—');
const fmtDate = (d: string) => {
  if (!d) return '—';
  const [y, m, dd] = String(d).slice(0, 10).split('-');
  if (!y || !m || !dd) return String(d);
  const B = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${Number(dd)} ${B[Number(m) - 1]} ${y}`;
};
const AVATAR_COLORS = ['#0EA5A4', '#3B82F6', '#10B981', '#F97316', '#8B5CF6', '#F43F5E', '#F59E0B', '#06B6D4', '#EC4899', '#6366F1'];
function avatarColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}
function normPhone(phone: string): string {
  const d = (phone || '').replace(/[^0-9]/g, '');
  if (!d) return '';
  if (d.startsWith('0')) return `62${d.slice(1)}`;
  if (d.startsWith('62')) return d;
  if (d.startsWith('8')) return `62${d}`;
  return d;
}
function statusBadge(status: string): { label: string; cls: string } {
  const s = (status || '').toUpperCase();
  if (s === 'DONE' || s === 'SELESAI') return { label: 'Selesai', cls: 'bg-[var(--success-soft)] text-[var(--success)]' };
  if (s === 'IN_PROGRESS' || s === 'PROSES_PRODUKSI') return { label: 'Proses Produksi', cls: 'bg-[var(--info-soft)] text-[var(--info)]' };
  if (s === 'CONFIRMED') return { label: 'Dikonfirmasi', cls: 'bg-[var(--accent-soft)] text-[var(--accent)]' };
  if (s === 'PENDING') return { label: 'Pending', cls: 'bg-[var(--warning-soft)] text-[var(--warning)]' };
  if (s === 'SELLING') return { label: 'Lead', cls: 'bg-[var(--hover)] text-[var(--text-muted)]' };
  if (!s) return { label: '—', cls: 'bg-[var(--hover)] text-[var(--text-muted)]' };
  return { label: status, cls: 'bg-[var(--hover)] text-[var(--text-muted)]' };
}

const PAGE_SIZES = [10, 25, 50, 100];

export default function DpStageList({ stage, title, subtitle }: {
  stage: 'design' | 'produksi';
  title: string;
  subtitle: string;
}) {
  const [rows, setRows] = useState<DpRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [showBroadcast, setShowBroadcast] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch('/api/analisa/dp-stage', { cache: 'no-store' });
        const json = await res.json();
        if (cancelled) return;
        if (!json.success) throw new Error(json.error || 'Gagal memuat data');
        setRows((stage === 'produksi' ? json.produksi : json.design) || []);
        setError('');
      } catch (e) {
        if (!cancelled) setError(String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [stage]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r =>
      r.customer_nama.toLowerCase().includes(q)
      || r.no_order.toLowerCase().includes(q)
      || r.customer_phone.toLowerCase().includes(q)
      || r.customer_kabupaten.toLowerCase().includes(q)
    );
  }, [rows, search]);

  useEffect(() => { setPage(1); }, [search, pageSize]);
  useEffect(() => { setSelected(new Set()); }, [stage]);

  // Seleksi untuk broadcast WA — hanya baris yang punya nomor WA.
  const filteredWithPhone = useMemo(() => filtered.filter(r => normPhone(r.customer_phone)), [filtered]);
  const selectedRecipients = useMemo<BroadcastRecipient[]>(
    () => filteredWithPhone
      .filter(r => selected.has(r.id))
      .map(r => ({ customer_nama: r.customer_nama, customer_phone: r.customer_phone, customer_kabupaten: r.customer_kabupaten })),
    [filteredWithPhone, selected]
  );
  const allSel = filteredWithPhone.length > 0 && filteredWithPhone.every(r => selected.has(r.id));
  const someSel = !allSel && filteredWithPhone.some(r => selected.has(r.id));
  const toggleRow = (id: number) => setSelected(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setSelected(s => {
    const n = new Set(s);
    if (allSel) filteredWithPhone.forEach(r => n.delete(r.id));
    else filteredWithPhone.forEach(r => n.add(r.id));
    return n;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const totalDp = useMemo(
    () => filtered.reduce((s, r) => s + (stage === 'produksi' ? r.dp_produksi_amount : r.dp_desain_amount), 0),
    [filtered, stage]
  );
  const showProduksi = stage === 'produksi';
  const COLS = showProduksi ? 10 : 9;

  async function handleDownload() {
    if (filtered.length === 0) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const XLSX = (await import('xlsx-js-style')).default as any;
      const head = ['No Order', 'Customer', 'Kab/Kota', 'No HP', 'Tgl Order', 'DP Design', 'Tgl DP Design'];
      if (showProduksi) head.push('DP Produksi', 'Tgl DP Produksi');
      head.push('Status');
      const data: (string | number)[][] = [head];
      for (const r of filtered) {
        const line: (string | number)[] = [r.no_order, r.customer_nama, r.customer_kabupaten, r.customer_phone, r.tanggal_order, r.dp_desain_amount, r.dp_desain_tgl];
        if (showProduksi) line.push(r.dp_produksi_amount, r.dp_produksi_tgl);
        line.push(statusBadge(r.status).label);
        data.push(line);
      }
      const ws = XLSX.utils.aoa_to_sheet(data);
      const hs = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '2563EB' } }, alignment: { horizontal: 'center' } };
      for (let c = 0; c < head.length; c++) { const a = XLSX.utils.encode_cell({ r: 0, c }); if (ws[a]) ws[a].s = hs; }
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, stage === 'produksi' ? 'DP Produksi' : 'DP Design');
      XLSX.writeFile(wb, `${stage === 'produksi' ? 'customer-dp-produksi' : 'customer-baru-dp-design'}-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (e) {
      alert('Gagal unduh Excel: ' + String(e));
    }
  }

  return (
    <div className="min-h-[70vh]">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
        <div>
          <h1 className="text-xl font-bold text-[var(--text)] tracking-tight">{title}</h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-0.5">
            {loading ? 'Memuat…' : <>{subtitle} · <strong className="text-[var(--text)]">{filtered.length}</strong> order · DP {rupiah(totalDp)}</>}
          </p>
        </div>
        <button onClick={handleDownload} disabled={filtered.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--success)] hover:brightness-110 text-white text-sm font-semibold transition-all disabled:opacity-50">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>
          Excel ({filtered.length})
        </button>
      </div>

      <div className="relative mb-4 max-w-md">
        <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
        </svg>
        <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari customer, no order, no HP…"
          className="w-full pl-9 pr-3 h-[42px] rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] text-sm text-[var(--text)] placeholder:text-[var(--text-subtle)] focus:outline-none focus:border-[var(--accent)]" />
      </div>

      {error && <div className="rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/30 p-4 text-sm text-[var(--danger)] mb-4">{error}</div>}

      {/* Controls: broadcast WA utk baris terpilih */}
      {selectedRecipients.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap mb-3">
          <span className="text-xs text-[var(--text-muted)]">{selectedRecipients.length} dipilih (ada no WA)</span>
          <button onClick={() => setSelected(new Set())} className="text-xs text-[var(--text-muted)] hover:text-[var(--text)] px-2 py-1.5 rounded-lg hover:bg-[var(--hover)]">Bersihkan</button>
          <button onClick={() => setShowBroadcast(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--success)] hover:brightness-110 text-white text-xs font-semibold transition-all">
            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163a11.867 11.867 0 01-1.587-5.945C.16 5.335 5.495 0 12.05 0a11.817 11.817 0 018.413 3.488 11.824 11.824 0 013.48 8.414c-.003 6.557-5.338 11.892-11.893 11.892a11.9 11.9 0 01-5.688-1.448L.057 24zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884a9.86 9.86 0 001.51 5.26l-.999 3.648 3.979-1.207z" /></svg>
            Broadcast WA ({selectedRecipients.length})
          </button>
        </div>
      )}

      <div className="rounded-xl bg-[var(--surface-1)] border border-[var(--border)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm" style={{ minWidth: showProduksi ? 1124 : 944 }}>
            <thead>
              <tr className="border-b border-[var(--border)]">
                <th className="bg-[var(--surface-2)] w-10 px-3 py-3 text-center">
                  <input type="checkbox" aria-label="Pilih semua"
                    checked={allSel}
                    ref={el => { if (el) el.indeterminate = someSel; }}
                    onChange={toggleAll}
                    className="w-4 h-4 accent-[var(--accent)] cursor-pointer align-middle" />
                </th>
                <Th>No Order</Th>
                <Th>Customer</Th>
                <Th>Kab/Kota</Th>
                <Th>Tgl Order</Th>
                <Th align="right">DP Design</Th>
                {showProduksi && <Th align="right">DP Produksi</Th>}
                <Th>Status</Th>
                <Th>WhatsApp</Th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i} className="border-b border-[var(--border-soft)]"><td colSpan={COLS} className="px-4 py-4"><div className="h-6 bg-[var(--hover)] rounded animate-pulse" /></td></tr>
                ))
              ) : pageRows.length === 0 ? (
                <tr><td colSpan={COLS} className="py-16 text-center text-sm text-[var(--text-subtle)]">{search ? 'Tidak ada hasil.' : 'Belum ada customer di tahap ini.'}</td></tr>
              ) : (
                pageRows.map(r => {
                  const badge = statusBadge(r.status);
                  const p = normPhone(r.customer_phone);
                  const checked = selected.has(r.id);
                  return (
                    <tr key={r.id} className={`border-b border-[var(--border-soft)] last:border-0 hover:bg-[var(--hover)] transition-colors ${checked ? 'bg-[var(--accent-soft)]' : ''}`}>
                      <td className="px-3 py-3 text-center">
                        {p ? (
                          <input type="checkbox" aria-label={`Pilih ${r.customer_nama}`} checked={checked} onChange={() => toggleRow(r.id)}
                            className="w-4 h-4 accent-[var(--accent)] cursor-pointer align-middle" />
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-[var(--accent)] font-semibold whitespace-nowrap">{r.no_order || '—'}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full grid place-items-center text-white text-xs font-bold shrink-0" style={{ background: avatarColor(r.customer_nama || '?') }}>{initials(r.customer_nama || '?')}</div>
                          <div className="font-semibold text-[var(--text)] truncate max-w-[220px]">{r.customer_nama || '—'}</div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[var(--text-muted)] whitespace-nowrap">{r.customer_kabupaten || '—'}</td>
                      <td className="px-4 py-3 text-[var(--text)] whitespace-nowrap">{fmtDate(r.tanggal_order)}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="font-semibold text-[var(--text)]">{rupiah(r.dp_desain_amount)}</div>
                        {r.dp_desain_tgl && <div className="text-[11px] text-[var(--text-subtle)]">{fmtDate(r.dp_desain_tgl)}</div>}
                      </td>
                      {showProduksi && (
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="font-semibold text-[var(--text)]">{rupiah(r.dp_produksi_amount)}</div>
                          {r.dp_produksi_tgl && <div className="text-[11px] text-[var(--text-subtle)]">{fmtDate(r.dp_produksi_tgl)}</div>}
                        </td>
                      )}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${badge.cls}`}>{badge.label}</span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {p ? (
                          <a href={`https://wa.me/${p}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[var(--success)] hover:brightness-110 text-sm font-medium">
                            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163a11.867 11.867 0 01-1.587-5.945C.16 5.335 5.495 0 12.05 0a11.817 11.817 0 018.413 3.488 11.824 11.824 0 013.48 8.414c-.003 6.557-5.338 11.892-11.893 11.892a11.9 11.9 0 01-5.688-1.448L.057 24zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884a9.86 9.86 0 001.51 5.26l-.999 3.648 3.979-1.207z" /></svg>
                            {r.customer_phone}
                          </a>
                        ) : <span className="text-[var(--text-subtle)] text-xs">—</span>}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {!loading && filtered.length > 0 && (
          <div className="flex items-center justify-between flex-wrap gap-3 px-4 sm:px-5 py-3.5 border-t border-[var(--border)] bg-[var(--surface-2)]">
            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <span>Tampilkan</span>
              <select value={pageSize} onChange={e => setPageSize(Number(e.target.value))} className="rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] px-2 py-1 text-[var(--text)] focus:outline-none focus:border-[var(--accent)]">
                {PAGE_SIZES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <span>baris · {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} dari {filtered.length}</span>
            </div>
            {totalPages > 1 && (
              <div className="flex items-center gap-1">
                <PageBtn disabled={safePage <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>‹</PageBtn>
                <span className="px-2 text-xs text-[var(--text-muted)]">Hal {safePage}/{totalPages}</span>
                <PageBtn disabled={safePage >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>›</PageBtn>
              </div>
            )}
          </div>
        )}
      </div>

      {showBroadcast && (
        <BroadcastModal
          recipients={selectedRecipients}
          onClose={() => setShowBroadcast(false)}
          onDone={() => { setShowBroadcast(false); setSelected(new Set()); }}
        />
      )}
    </div>
  );
}

function Th({ children, align = 'left' }: { children: React.ReactNode; align?: 'left' | 'right' | 'center' }) {
  const a = align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left';
  return <th className={`bg-[var(--surface-2)] text-[11px] text-[var(--text-subtle)] font-semibold ${a} px-4 py-3 uppercase tracking-wider whitespace-nowrap`}>{children}</th>;
}
function PageBtn({ children, onClick, disabled }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled}
      className="min-w-[34px] h-[34px] px-2 rounded-lg text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-30 disabled:hover:bg-transparent transition-colors">
      {children}
    </button>
  );
}
