'use client';
import { useEffect, useMemo, useState } from 'react';
import { dbGet, dbCreate, dbUpdate } from '@/lib/api-db';
import { useToast } from '@/lib/toast';
import ProspekSelect from '@/components/ProspekSelect';
import DpStageList from '@/components/DpStageList';
import { TEMP_META, type Temperatur } from '@/lib/customer-tag';

type Row = {
  key: string;
  customer_id: number | null;
  customer_nama: string;
  customer_phone: string;
  customer_kabupaten: string;
  customer_provinsi: string;
  total_nominal: number;
  jumlah_transaksi: number;
  last_order_date: string;
  last_order_status: string;
  last_order_no: string;
  sumber: string;
};

type Followup = {
  id: number;
  phone: string;
  customer_nama: string | null;
  temperatur: Temperatur | null;
  last_followup_at: string | null;
  next_followup_at: string | null;
  note: string | null;
  fu_count: number | null;
};

const rupiah = (v: number) => `Rp ${Number(v || 0).toLocaleString('id-ID')}`;
const fmtDate = (d: string | null) => {
  if (!d) return '—';
  const [y, m, dd] = String(d).slice(0, 10).split('-');
  if (!y || !m || !dd) return String(d);
  const B = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${Number(dd)} ${B[Number(m) - 1]} ${y}`;
};
function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Avatar — warna solid, dipilih deterministik dari nama.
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

// Normalisasi no HP → format internasional (62xxxx) utk wa.me + key follow-up.
function normPhone(phone: string): string {
  const d = (phone || '').replace(/[^0-9]/g, '');
  if (!d) return '';
  if (d.startsWith('0')) return `62${d.slice(1)}`;
  if (d.startsWith('62')) return d;
  if (d.startsWith('8')) return `62${d}`;
  return d;
}
function waLink(phone: string): string {
  const p = normPhone(phone);
  return p ? `https://wa.me/${p}` : '';
}
function waTextLink(phone: string, text: string): string {
  const p = normPhone(phone);
  return p ? `https://wa.me/${p}?text=${encodeURIComponent(text)}` : '';
}
// Ganti token {nama}/{kota} di template dengan data customer.
function applyTemplate(tpl: string, row: { customer_nama: string; customer_kabupaten: string }): string {
  return (tpl || '')
    .replace(/\{nama\}/gi, row.customer_nama || '')
    .replace(/\{kota\}/gi, row.customer_kabupaten || '')
    .replace(/\{kab\}/gi, row.customer_kabupaten || '');
}
function isDue(fu: Followup | undefined): boolean {
  if (!fu || !fu.next_followup_at) return false;
  return String(fu.next_followup_at).slice(0, 10) <= todayISO();
}

// Upsert 1 baris follow-up per nomor (UNIQUE phone). Dipanggil saat broadcast
// ditandai terkirim → catat tanggal hari ini + jadwal follow-up berikutnya.
async function upsertFollowup(row: Row, nextDate: string, note: string) {
  const phone = normPhone(row.customer_phone);
  if (!phone) return;
  const existing = await dbGet<Followup>('customer_followup', undefined, { phone });
  const payload = {
    customer_nama: row.customer_nama || '',
    last_followup_at: todayISO(),
    next_followup_at: nextDate || null,
    note: (note || '').slice(0, 1000),
  };
  if (existing.length) {
    await dbUpdate('customer_followup', existing[0].id, { ...payload, fu_count: (Number(existing[0].fu_count) || 0) + 1 });
  } else {
    await dbCreate('customer_followup', { phone, ...payload, fu_count: 1 });
  }
}

// Label + kelas badge (design token soft tint) status order terakhir.
function statusBadge(status: string): { label: string; cls: string; dot: string } {
  const s = (status || '').toUpperCase();
  const T = {
    success: { cls: 'bg-[var(--success-soft)] text-[var(--success)]', dot: 'bg-[var(--success)]' },
    info: { cls: 'bg-[var(--info-soft)] text-[var(--info)]', dot: 'bg-[var(--info)]' },
    accent: { cls: 'bg-[var(--accent-soft)] text-[var(--accent)]', dot: 'bg-[var(--accent)]' },
    warning: { cls: 'bg-[var(--warning-soft)] text-[var(--warning)]', dot: 'bg-[var(--warning)]' },
    neutral: { cls: 'bg-[var(--hover)] text-[var(--text-muted)]', dot: 'bg-[var(--text-subtle)]' },
  };
  if (s === 'DONE' || s === 'SELESAI') return { label: 'Selesai', ...T.success };
  if (s === 'IN_PROGRESS' || s === 'PROSES_PRODUKSI') return { label: 'Proses Produksi', ...T.info };
  if (s === 'CONFIRMED') return { label: 'Dikonfirmasi', ...T.accent };
  if (s === 'PENDING') return { label: 'Pending', ...T.warning };
  if (s === 'SELLING') return { label: 'Lead', ...T.neutral };
  if (!s) return { label: '—', ...T.neutral };
  return { label: status, ...T.neutral };
}

const PAGE_SIZES = [10, 25, 50, 100];
const DEFAULT_TEMPLATE = 'Halo {nama}, terima kasih sudah mempercayakan order ke AYRES 🙏\nApakah ada rencana order lagi? Kami siap bantu desain & produksinya. Balas pesan ini ya 😊';

export default function AllCustomerPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [followups, setFollowups] = useState<Followup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [kab, setKab] = useState('');
  const [sumber, setSumber] = useState('');
  const [tempFilter, setTempFilter] = useState('');
  const [dueOnly, setDueOnly] = useState(false);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [downloading, setDownloading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showBroadcast, setShowBroadcast] = useState(false);
  // Tab: semua customer vs pemisahan per tahap DP (granular per order).
  const [view, setView] = useState<'all' | 'design' | 'produksi'>('all');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch('/api/analisa/all-customer');
        const json = await res.json();
        if (cancelled) return;
        if (!json.success) throw new Error(json.error || 'Gagal memuat data');
        setRows(json.data || []);
        setError('');
      } catch (e) {
        if (!cancelled) setError(String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const loadFollowups = async () => {
    try { setFollowups(await dbGet<Followup>('customer_followup')); } catch { /* tabel belum ada / abaikan */ }
  };
  useEffect(() => { loadFollowups(); }, []);

  const fuByPhone = useMemo(() => {
    const m = new Map<string, Followup>();
    for (const f of followups) { const p = normPhone(f.phone || ''); if (p) m.set(p, f); }
    return m;
  }, [followups]);

  const kabOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) if (r.customer_kabupaten) set.add(r.customer_kabupaten);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const dueCount = useMemo(
    () => rows.reduce((n, r) => n + (isDue(fuByPhone.get(normPhone(r.customer_phone))) ? 1 : 0), 0),
    [rows, fuByPhone]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(r => {
      if (kab && r.customer_kabupaten !== kab) return false;
      if (sumber === 'Langsung' && r.sumber !== 'Langsung') return false;
      if (sumber === 'Reseller' && !r.sumber.startsWith('Reseller')) return false;
      if (tempFilter && (fuByPhone.get(normPhone(r.customer_phone))?.temperatur || '') !== tempFilter) return false;
      if (dueOnly && !isDue(fuByPhone.get(normPhone(r.customer_phone)))) return false;
      if (!q) return true;
      return (
        r.customer_nama.toLowerCase().includes(q)
        || r.customer_phone.toLowerCase().includes(q)
        || r.customer_kabupaten.toLowerCase().includes(q)
        || r.customer_provinsi.toLowerCase().includes(q)
        || r.sumber.toLowerCase().includes(q)
      );
    });
  }, [rows, search, kab, sumber, tempFilter, dueOnly, fuByPhone]);

  useEffect(() => { setPage(1); }, [search, kab, sumber, tempFilter, dueOnly, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  // Selection (lintas halaman, by row.key).
  const toggleRow = (key: string) => setSelected(p => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const allFilteredSelected = filtered.length > 0 && filtered.every(r => selected.has(r.key));
  const someFilteredSelected = filtered.some(r => selected.has(r.key)) && !allFilteredSelected;
  const toggleAllFiltered = () => setSelected(p => {
    const n = new Set(p);
    if (filtered.every(r => n.has(r.key))) { for (const r of filtered) n.delete(r.key); }
    else { for (const r of filtered) n.add(r.key); }
    return n;
  });
  const clearSel = () => setSelected(new Set());
  const selectedRows = useMemo(() => rows.filter(r => selected.has(r.key)), [rows, selected]);
  const selectedWithPhone = useMemo(() => selectedRows.filter(r => normPhone(r.customer_phone)), [selectedRows]);

  async function handleDownload() {
    if (filtered.length === 0) return;
    setDownloading(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const XLSX = (await import('xlsx-js-style')).default as any;
      const sheetData: (string | number)[][] = [];
      sheetData.push(['Nama Customer', 'Kabupaten/Kota', 'Provinsi', 'No HP', 'Prospek', 'Terakhir Order', 'Status Terakhir', 'Nominal Transaksi', 'Jumlah Transaksi', 'Sumber', 'Follow-up Terakhir', 'Jadwal Follow-up']);
      for (const r of filtered) {
        const fu = fuByPhone.get(normPhone(r.customer_phone));
        const temp = fu?.temperatur ? (TEMP_META[fu.temperatur as 'cold' | 'warm' | 'hot']?.label || '') : '';
        sheetData.push([
          r.customer_nama, r.customer_kabupaten, r.customer_provinsi, r.customer_phone, temp,
          r.last_order_date, statusBadge(r.last_order_status).label,
          r.total_nominal, r.jumlah_transaksi, r.sumber,
          fu?.last_followup_at ? String(fu.last_followup_at).slice(0, 10) : '',
          fu?.next_followup_at ? String(fu.next_followup_at).slice(0, 10) : '',
        ]);
      }
      const ws = XLSX.utils.aoa_to_sheet(sheetData);
      const headerStyle = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '2563EB' } }, alignment: { horizontal: 'center', vertical: 'center' } };
      for (let c = 0; c < sheetData[0].length; c++) {
        const addr = XLSX.utils.encode_cell({ r: 0, c });
        if (ws[addr]) ws[addr].s = headerStyle;
      }
      ws['!cols'] = [{ wch: 28 }, { wch: 22 }, { wch: 20 }, { wch: 16 }, { wch: 10 }, { wch: 14 }, { wch: 16 }, { wch: 18 }, { wch: 14 }, { wch: 24 }, { wch: 16 }, { wch: 16 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'All Customer');
      XLSX.writeFile(wb, `all-customer-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (e) {
      console.error('Excel download failed:', e);
      alert('Gagal mengunduh Excel: ' + String(e));
    } finally {
      setDownloading(false);
    }
  }

  const totalNominalAll = useMemo(() => filtered.reduce((s, r) => s + r.total_nominal, 0), [filtered]);
  const COLS = 10;

  return (
    <div className="min-h-[70vh]">
      {/* Tab: Semua Customer / Baru DP Design / Sudah DP Produksi */}
      <div className="flex items-center gap-1 mb-5 border-b border-[var(--border)] overflow-x-auto">
        {([['all', 'Semua Customer'], ['design', 'Baru DP Design'], ['produksi', 'Sudah DP Produksi']] as const).map(([v, l]) => (
          <button key={v} onClick={() => setView(v)}
            className={`relative px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors ${view === v ? 'text-[var(--accent)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
            {l}
            {view === v && <span className="absolute left-0 right-0 -bottom-px h-0.5 bg-[var(--accent)] rounded-full" />}
          </button>
        ))}
      </div>

      {view !== 'all' ? (
        <DpStageList
          stage={view === 'design' ? 'design' : 'produksi'}
          title={view === 'design' ? 'Customer Baru DP Design' : 'Customer Sudah DP Produksi'}
          subtitle={view === 'design' ? 'Sudah bayar DP Design, belum DP Produksi' : 'Sudah bayar DP Produksi'}
        />
      ) : (
      <>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
        <div>
          <h1 className="text-xl font-bold text-[var(--text)] tracking-tight">Kontak Customer</h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-0.5">
            {loading ? 'Memuat…' : <>Total <strong className="text-[var(--text)]">{rows.length}</strong> customer · {rupiah(totalNominalAll)} nilai transaksi</>}
          </p>
        </div>
        <button
          onClick={handleDownload}
          disabled={downloading || filtered.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--success)] hover:brightness-110 text-white text-sm font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
          </svg>
          {downloading ? 'Menyiapkan…' : `Excel (${filtered.length})`}
        </button>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Select label="Kab/Kota" value={kab} onChange={setKab} options={[{ v: '', l: 'Semua kab/kota' }, ...kabOptions.map(k => ({ v: k, l: k }))]} />
        <Select label="Sumber" value={sumber} onChange={setSumber} options={[{ v: '', l: 'Semua sumber' }, { v: 'Langsung', l: 'Langsung' }, { v: 'Reseller', l: 'Reseller' }]} />
        <Select label="Prospek" value={tempFilter} onChange={setTempFilter} options={[{ v: '', l: 'Semua prospek' }, { v: 'cold', l: 'Cold' }, { v: 'warm', l: 'Warm' }, { v: 'hot', l: 'Hot' }]} />
        <div>
          <label className="block text-[11px] font-semibold text-[var(--text-subtle)] uppercase tracking-wider mb-1">Cari</label>
          <div className="relative">
            <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
            </svg>
            <input
              type="text" value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Nama, no HP, wilayah…"
              className="w-full pl-9 pr-3 h-[42px] rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] text-sm text-[var(--text)] placeholder:text-[var(--text-subtle)] focus:outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)]"
            />
          </div>
        </div>
      </div>

      {error && <div className="rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/30 p-4 text-sm text-[var(--danger)] mb-4">{error}</div>}

      {/* Controls bar: filter jatuh tempo + aksi broadcast */}
      <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
        <button
          onClick={() => setDueOnly(v => !v)}
          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
            dueOnly ? 'bg-[var(--warning-soft)] text-[var(--warning)] border-[var(--warning)]/40' : 'bg-[var(--surface-inset)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text)]'
          }`}
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          Jatuh tempo follow-up
          <span className={`ml-0.5 px-1.5 rounded-full ${dueOnly ? 'bg-[var(--warning)]/20' : 'bg-[var(--hover)]'}`}>{dueCount}</span>
        </button>

        {selected.size > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-[var(--text-muted)]">{selected.size} dipilih{selectedWithPhone.length !== selected.size ? ` · ${selectedWithPhone.length} ada no WA` : ''}</span>
            <button onClick={clearSel} className="text-xs text-[var(--text-muted)] hover:text-[var(--text)] px-2 py-1.5 rounded-lg hover:bg-[var(--hover)]">Bersihkan</button>
            <button
              onClick={() => setShowBroadcast(true)}
              disabled={selectedWithPhone.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--success)] hover:brightness-110 disabled:opacity-40 text-white text-xs font-semibold transition-all"
            >
              <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163a11.867 11.867 0 01-1.587-5.945C.16 5.335 5.495 0 12.05 0a11.817 11.817 0 018.413 3.488 11.824 11.824 0 013.48 8.414c-.003 6.557-5.338 11.892-11.893 11.892a11.9 11.9 0 01-5.688-1.448L.057 24zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884a9.86 9.86 0 001.51 5.26l-.999 3.648 3.979-1.207z" /></svg>
              Broadcast WA ({selectedWithPhone.length})
            </button>
          </div>
        )}
      </div>

      {/* Table card */}
      <div className="rounded-xl bg-[var(--surface-1)] border border-[var(--border)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm" style={{ minWidth: 1140 }}>
            <thead>
              <tr className="border-b border-[var(--border)]">
                <th className="bg-[var(--surface-2)] w-10 px-3 py-3 text-center">
                  <input type="checkbox" aria-label="Pilih semua"
                    checked={allFilteredSelected}
                    ref={el => { if (el) el.indeterminate = someFilteredSelected; }}
                    onChange={toggleAllFiltered}
                    className="w-4 h-4 accent-[var(--accent)] cursor-pointer align-middle" />
                </th>
                <Th>Nama</Th>
                <Th>Kab/Kota</Th>
                <Th>Terakhir Order</Th>
                <Th align="right">Nominal Transaksi</Th>
                <Th align="center">Jumlah Transaksi</Th>
                <Th>Sumber</Th>
                <Th>Prospek</Th>
                <Th>Follow-up</Th>
                <Th>WhatsApp</Th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i} className="border-b border-[var(--border-soft)]">
                    <td colSpan={COLS} className="px-4 py-4"><div className="h-6 bg-[var(--hover)] rounded animate-pulse" /></td>
                  </tr>
                ))
              ) : pageRows.length === 0 ? (
                <tr>
                  <td colSpan={COLS} className="py-16 text-center">
                    <svg className="w-12 h-12 mx-auto text-[var(--text-subtle)] mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
                    </svg>
                    <p className="text-sm text-[var(--text-subtle)]">{search || kab || sumber || dueOnly ? 'Tidak ada hasil untuk filter ini.' : 'Belum ada data customer.'}</p>
                  </td>
                </tr>
              ) : (
                pageRows.map(row => {
                  const badge = statusBadge(row.last_order_status);
                  const wa = waLink(row.customer_phone);
                  const fu = fuByPhone.get(normPhone(row.customer_phone));
                  const due = isDue(fu);
                  const checked = selected.has(row.key);
                  return (
                    <tr key={row.key} className={`border-b border-[var(--border-soft)] last:border-0 hover:bg-[var(--hover)] transition-colors ${checked ? 'bg-[var(--accent-soft)]' : ''}`}>
                      {/* Checkbox */}
                      <td className="px-3 py-3 text-center">
                        <input type="checkbox" aria-label={`Pilih ${row.customer_nama}`} checked={checked} onChange={() => toggleRow(row.key)}
                          className="w-4 h-4 accent-[var(--accent)] cursor-pointer align-middle" />
                      </td>
                      {/* Nama + avatar */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full grid place-items-center text-white text-xs font-bold shrink-0" style={{ background: avatarColor(row.customer_nama || '?') }}>
                            {initials(row.customer_nama || '?')}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-[var(--text)] truncate">{row.customer_nama || '—'}</div>
                            {row.customer_provinsi && <div className="text-xs text-[var(--text-subtle)] truncate">{row.customer_provinsi}</div>}
                          </div>
                        </div>
                      </td>
                      {/* Kab/Kota */}
                      <td className="px-4 py-3 text-[var(--text-muted)] whitespace-nowrap">{row.customer_kabupaten || '—'}</td>
                      {/* Terakhir order + status */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="text-[var(--text)]">{fmtDate(row.last_order_date)}</div>
                        <span className={`inline-flex items-center gap-1.5 mt-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${badge.cls}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
                          {badge.label}
                        </span>
                      </td>
                      {/* Nominal */}
                      <td className="px-4 py-3 text-right font-semibold text-[var(--text)] whitespace-nowrap">{rupiah(row.total_nominal)}</td>
                      {/* Jumlah transaksi */}
                      <td className="px-4 py-3 text-center">
                        <span className="inline-block min-w-[28px] px-2 py-0.5 rounded-lg bg-[var(--hover)] text-[var(--text)] text-xs font-bold">{row.jumlah_transaksi}</span>
                      </td>
                      {/* Sumber */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        {row.sumber === 'Langsung' ? (
                          <span className="text-[var(--text-muted)] text-xs">Langsung</span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-medium">{row.sumber}</span>
                        )}
                      </td>
                      {/* Prospek (cold/warm/hot) — sinkron dgn CS Selling via nomor WA */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <ProspekSelect
                          value={(fu?.temperatur || '') as Temperatur}
                          phone={row.customer_phone}
                          nama={row.customer_nama}
                          onChanged={loadFollowups}
                        />
                      </td>
                      {/* Follow-up */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        {fu ? (
                          <div className="text-xs leading-tight">
                            <div className="text-[var(--text-muted)]">Terakhir: <span className="text-[var(--text)]">{fmtDate(fu.last_followup_at)}</span>{fu.fu_count ? <span className="text-[var(--text-subtle)]"> ·{fu.fu_count}×</span> : null}</div>
                            <div className={due ? 'text-[var(--warning)] font-semibold' : 'text-[var(--text-subtle)]'}>
                              Berikutnya: {fu.next_followup_at ? fmtDate(fu.next_followup_at) : '—'}{due ? ' ⏰' : ''}
                            </div>
                          </div>
                        ) : <span className="text-[var(--text-subtle)] text-xs">Belum pernah</span>}
                      </td>
                      {/* WhatsApp */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        {wa ? (
                          <a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[var(--success)] hover:brightness-110 text-sm font-medium">
                            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163a11.867 11.867 0 01-1.587-5.945C.16 5.335 5.495 0 12.05 0a11.817 11.817 0 018.413 3.488 11.824 11.824 0 013.48 8.414c-.003 6.557-5.338 11.892-11.893 11.892a11.9 11.9 0 01-5.688-1.448L.057 24zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884a9.86 9.86 0 001.51 5.26l-.999 3.648 3.979-1.207z" /></svg>
                            {row.customer_phone}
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

        {/* Pagination */}
        {!loading && filtered.length > 0 && (
          <div className="flex items-center justify-between flex-wrap gap-3 px-4 sm:px-5 py-3.5 border-t border-[var(--border)] bg-[var(--surface-2)]">
            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <span>Tampilkan</span>
              <select value={pageSize} onChange={e => setPageSize(Number(e.target.value))} className="rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] px-2 py-1 text-[var(--text)] focus:outline-none focus:border-[var(--accent)]">
                {PAGE_SIZES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <span>baris · Menampilkan {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} dari {filtered.length}</span>
            </div>
            {totalPages > 1 && (
              <div className="flex items-center gap-1">
                <PageBtn disabled={safePage <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>‹</PageBtn>
                {buildPageRange(safePage, totalPages).map((p, i) =>
                  p === '…' ? <span key={`g-${i}`} className="px-2 text-[var(--text-subtle)]">…</span>
                    : <PageBtn key={p} active={p === safePage} onClick={() => setPage(p as number)}>{p}</PageBtn>
                )}
                <PageBtn disabled={safePage >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>›</PageBtn>
              </div>
            )}
          </div>
        )}
      </div>

      {showBroadcast && (
        <BroadcastModal
          recipients={selectedWithPhone}
          onClose={() => setShowBroadcast(false)}
          onDone={async () => { setShowBroadcast(false); clearSel(); await loadFollowups(); }}
        />
      )}
      </>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Broadcast WA — compose template lalu kirim satu-per-satu via wa.me.
// wa.me = buka WhatsApp dengan teks sudah terisi (nama auto). User tap Send
// manual. Lampiran gambar TIDAK didukung wa.me (butuh gateway WA). Tiap nomor
// yang ditandai terkirim → dicatat follow-up + tanggal follow-up berikutnya.
// ─────────────────────────────────────────────────────────────────────────────
function BroadcastModal({ recipients, onClose, onDone }: {
  recipients: Row[]; onClose: () => void; onDone: () => void;
}) {
  const toast = useToast();
  const [tpl, setTpl] = useState(DEFAULT_TEMPLATE);
  const [phase, setPhase] = useState<'compose' | 'send'>('compose');
  const [idx, setIdx] = useState(0);
  const [nextDate, setNextDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [sentCount, setSentCount] = useState(0);

  const total = recipients.length;
  const current = recipients[idx];
  const preview = current ? applyTemplate(tpl, current) : '';

  function openWA() {
    if (!current) return;
    const link = waTextLink(current.customer_phone, applyTemplate(tpl, current));
    if (link) window.open(link, '_blank', 'noopener,noreferrer');
  }
  function advance() {
    if (idx + 1 >= total) { finish(); return; }
    setIdx(i => i + 1);
    setNextDate('');
  }
  function finish() {
    toast.success('Broadcast selesai', `${sentCount} customer ditandai follow-up.`);
    onDone();
  }
  async function markSentNext() {
    if (!current) return;
    setSaving(true);
    try {
      await upsertFollowup(current, nextDate, applyTemplate(tpl, current));
      setSentCount(c => c + 1);
      advance();
    } catch (e) {
      toast.error('Gagal catat follow-up', String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[100] grid place-items-center p-4">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative w-full max-w-lg rounded-2xl bg-[var(--surface-1)] border border-[var(--border)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border)] bg-[var(--surface-2)]">
          <div className="flex items-center gap-2">
            <svg className="w-5 h-5 text-[var(--success)]" fill="currentColor" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163a11.867 11.867 0 01-1.587-5.945C.16 5.335 5.495 0 12.05 0a11.817 11.817 0 018.413 3.488 11.824 11.824 0 013.48 8.414c-.003 6.557-5.338 11.892-11.893 11.892a11.9 11.9 0 01-5.688-1.448L.057 24zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884a9.86 9.86 0 001.51 5.26l-.999 3.648 3.979-1.207z" /></svg>
            <span className="text-sm font-bold text-[var(--text)]">Broadcast WhatsApp · {total} customer</span>
          </div>
          <button onClick={onClose} className="text-[var(--text-muted)] hover:text-[var(--text)] p-1 rounded hover:bg-[var(--hover)]">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {phase === 'compose' ? (
          <div className="p-5 space-y-3">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-subtle)] uppercase tracking-wider mb-1">Pesan</label>
              <textarea value={tpl} onChange={e => setTpl(e.target.value)} rows={6}
                className="w-full rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] px-3 py-2 text-sm text-[var(--text)] focus:outline-none focus:border-[var(--accent)] resize-y" />
              <p className="text-[11px] text-[var(--text-subtle)] mt-1">
                Token: <code className="text-[var(--accent)]">{'{nama}'}</code> (nama customer), <code className="text-[var(--accent)]">{'{kota}'}</code> (kab/kota) — otomatis diganti per customer.
              </p>
            </div>
            {current && (
              <div className="rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] p-3">
                <p className="text-[11px] text-[var(--text-subtle)] mb-1">Contoh untuk <strong className="text-[var(--text)]">{current.customer_nama}</strong>:</p>
                <p className="text-sm text-[var(--text)] whitespace-pre-wrap">{preview}</p>
              </div>
            )}
            <div className="rounded-lg bg-[var(--warning-soft)] border border-[var(--warning)]/30 p-2.5 text-[11px] text-[var(--warning)]">
              Mode wa.me: WhatsApp dibuka per nomor dgn teks sudah terisi, kamu tap <strong>Kirim</strong> manual. Lampiran gambar belum didukung (perlu gateway WA).
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button onClick={onClose} className="px-4 py-2 rounded-lg text-sm text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--hover)]">Batal</button>
              <button onClick={() => { setPhase('send'); setIdx(0); }} disabled={total === 0 || !tpl.trim()}
                className="px-4 py-2 rounded-lg bg-[var(--success)] hover:brightness-110 disabled:opacity-40 text-white text-sm font-semibold">
                Mulai kirim ({total})
              </button>
            </div>
          </div>
        ) : (
          <div className="p-5 space-y-3">
            {/* Progress */}
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>Customer {Math.min(idx + 1, total)} dari {total}</span>
              <span>{sentCount} terkirim</span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--hover)] overflow-hidden">
              <div className="h-full bg-[var(--success)] transition-all" style={{ width: `${total ? (idx / total) * 100 : 0}%` }} />
            </div>

            {current ? (
              <>
                <div className="rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 rounded-full grid place-items-center text-white text-[11px] font-bold shrink-0" style={{ background: avatarColor(current.customer_nama || '?') }}>
                      {initials(current.customer_nama || '?')}
                    </div>
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text)] truncate text-sm">{current.customer_nama}</div>
                      <div className="text-[11px] text-[var(--text-subtle)]">{current.customer_phone}</div>
                    </div>
                  </div>
                  <p className="text-sm text-[var(--text)] whitespace-pre-wrap max-h-32 overflow-y-auto">{preview}</p>
                </div>

                <button onClick={openWA}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--success)] hover:brightness-110 text-white text-sm font-semibold">
                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163a11.867 11.867 0 01-1.587-5.945C.16 5.335 5.495 0 12.05 0a11.817 11.817 0 018.413 3.488 11.824 11.824 0 013.48 8.414c-.003 6.557-5.338 11.892-11.893 11.892a11.9 11.9 0 01-5.688-1.448L.057 24zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884a9.86 9.86 0 001.51 5.26l-.999 3.648 3.979-1.207z" /></svg>
                  Buka WhatsApp
                </button>

                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-subtle)] uppercase tracking-wider mb-1">Jadwal follow-up berikutnya (opsional)</label>
                  <input type="date" value={nextDate} onChange={e => setNextDate(e.target.value)}
                    className="w-full rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] px-3 py-2 text-sm text-[var(--text)] focus:outline-none focus:border-[var(--accent)] date-input" />
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button onClick={advance} disabled={saving} className="px-3 py-2 rounded-lg text-sm text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--hover)]">Lewati</button>
                  <button onClick={markSentNext} disabled={saving}
                    className="px-4 py-2 rounded-lg bg-[var(--accent)] hover:brightness-110 disabled:opacity-40 text-white text-sm font-semibold">
                    {saving ? 'Menyimpan…' : (idx + 1 >= total ? 'Tandai terkirim & selesai' : 'Tandai terkirim & lanjut')}
                  </button>
                </div>
              </>
            ) : (
              <div className="py-8 text-center">
                <p className="text-sm text-[var(--text-muted)]">Semua customer selesai diproses.</p>
                <button onClick={finish} className="mt-3 px-4 py-2 rounded-lg bg-[var(--accent)] text-white text-sm font-semibold">Selesai</button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Th({ children, align = 'left' }: { children: React.ReactNode; align?: 'left' | 'right' | 'center' }) {
  const a = align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left';
  return <th className={`bg-[var(--surface-2)] text-[11px] text-[var(--text-subtle)] font-semibold ${a} px-4 py-3 uppercase tracking-wider whitespace-nowrap`}>{children}</th>;
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { v: string; l: string }[] }) {
  return (
    <div>
      <label className="block text-[11px] font-semibold text-[var(--text-subtle)] uppercase tracking-wider mb-1">{label}</label>
      <select value={value} onChange={e => onChange(e.target.value)}
        className="w-full h-[42px] rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] px-3 text-sm text-[var(--text)] focus:outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)]">
        {options.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
      </select>
    </div>
  );
}

function PageBtn({ children, onClick, disabled, active }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; active?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled}
      className={`min-w-[34px] h-[34px] px-2 rounded-lg text-sm font-medium transition-colors ${
        active ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-30 disabled:hover:bg-transparent'
      }`}>
      {children}
    </button>
  );
}

function buildPageRange(current: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const out: (number | '…')[] = [1];
  if (current > 3) out.push('…');
  for (let p = Math.max(2, current - 1); p <= Math.min(total - 1, current + 1); p++) out.push(p);
  if (current < total - 2) out.push('…');
  out.push(total);
  return out;
}
