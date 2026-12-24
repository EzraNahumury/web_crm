'use client';
import { useState, useEffect, useMemo } from 'react';
import { dbGet } from '@/lib/api-db';
import { buildAksesorisSet, sumQtyExcludingAksesoris } from '@/lib/qty-aksesoris';
import PeriodPicker, { monthStartISO, monthEndISO, formatPeriod } from '@/components/PeriodPicker';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type Grouping = 'hari' | 'minggu' | 'bulan';
type Kategori = 'KAIN' | 'AKSESORIS' | 'MATERIAL';
type CellItem = { wid: number; no_wo: string; customer: string; phone: string; kota: string; jumlah: number; qty: number; dates: string[] };
type CellDetail = { bahan: string; colLabel: string; satuan: string; items: CellItem[]; total: number; totalPcs: number };

type ReportData = {
  cols: { key: string; label: string }[];
  rows: { key: string; nama: string; cells: Map<string, number>; total: number }[];
  colTotals: Map<string, number>;
  grandTotal: number;
  orderCountByCol: Map<string, number>;
  totalOrders: number;
  cellDetail: Map<string, Map<number, { qty: number; dates: Set<string> }>>;
};

const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

const fmtNum = (n: number) => {
  if (!n) return '';
  return Number.isInteger(n) ? n.toLocaleString('id-ID') : n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
};
const fmtKg = (n: number) => (Number.isInteger(n) ? n.toLocaleString('id-ID') : n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtRp = (n: number) => 'Rp ' + Math.round(n).toLocaleString('id-ID');
const dateOnly = (v: unknown): string => {
  if (!v) return '';
  const s = String(v);
  const m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(s);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// Senin minggu dari sebuah tanggal ISO.
function weekStartISO(iso: string): string {
  const d = new Date(iso + 'T00:00:00');
  const day = (d.getDay() + 6) % 7; // 0 = Senin
  d.setDate(d.getDate() - day);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function addDaysISO(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const dayLabel = (iso: string) => { const [, m, d] = iso.split('-'); return `${Number(d)} ${MS[Number(m) - 1]}`; };
const monthLabel = (ym: string) => { const [y, m] = ym.split('-'); return `${MS[Number(m) - 1]} ${y}`; };
function weekLabel(startIso: string) {
  const end = addDaysISO(startIso, 6);
  const [, sm, sd] = startIso.split('-');
  const [, em, ed] = end.split('-');
  return `${Number(sd)} ${MS[Number(sm) - 1]} – ${Number(ed)} ${MS[Number(em) - 1]}`;
}

// Kategori sebuah baris detail. BAHAN_UTAMA (atau kosong) = KAIN.
function katOf(d: Row): Kategori {
  const kat = String(d.kategori || '').toUpperCase().replace(/\s+/g, '_');
  if (kat === 'AKSESORIS') return 'AKSESORIS';
  if (kat === 'MATERIAL_TAMBAHAN') return 'MATERIAL';
  return 'KAIN';
}

// Konfigurasi tampilan per kategori: judul, satuan, warna aksen.
const KAT_META: Record<Kategori, { title: string; satuan: string; tag: string; totalText: string; totalBg: string; headText: string; headBg: string; btnHover: string; footBg: string; footText: string }> = {
  KAIN: {
    title: 'KAIN', satuan: 'kg', tag: 'text-emerald-300/80',
    totalText: 'text-emerald-400', totalBg: 'bg-emerald-500/[0.04]',
    headText: 'text-emerald-300', headBg: 'bg-emerald-500/[0.05]',
    btnHover: 'hover:bg-emerald-500/15 hover:text-emerald-300',
    footBg: 'bg-cyan-500/[0.08]', footText: 'text-cyan-300',
  },
  AKSESORIS: {
    title: 'AKSESORIS', satuan: 'pcs', tag: 'text-sky-300/80',
    totalText: 'text-sky-400', totalBg: 'bg-sky-500/[0.04]',
    headText: 'text-sky-300', headBg: 'bg-sky-500/[0.05]',
    btnHover: 'hover:bg-sky-500/15 hover:text-sky-300',
    footBg: 'bg-sky-500/[0.08]', footText: 'text-sky-300',
  },
  MATERIAL: {
    title: 'MATERIAL TAMBAHAN', satuan: 'pcs', tag: 'text-amber-300/80',
    totalText: 'text-amber-400', totalBg: 'bg-amber-500/[0.04]',
    headText: 'text-amber-300', headBg: 'bg-amber-500/[0.05]',
    btnHover: 'hover:bg-amber-500/15 hover:text-amber-300',
    footBg: 'bg-amber-500/[0.08]', footText: 'text-amber-300',
  },
};

export default function ReportRealPengeluaranBahanPage() {
  const now = new Date();
  const [from, setFrom] = useState(() => monthStartISO(now.getFullYear(), now.getMonth()));
  const [to, setTo] = useState(() => monthEndISO(now.getFullYear(), now.getMonth()));
  const [grouping, setGrouping] = useState<Grouping>('hari');
  const [search, setSearch] = useState('');
  const [headers, setHeaders] = useState<Row[]>([]);
  const [details, setDetails] = useState<Row[]>([]);
  const [wos, setWos] = useState<Row[]>([]);
  const [ords, setOrds] = useState<Row[]>([]);
  const [items, setItems] = useState<Row[]>([]);
  const [barangCs, setBarangCs] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [cell, setCell] = useState<CellDetail | null>(null); // popup detail per sel
  // Asumsi evaluasi kain (editable, tersimpan di localStorage).
  const [standarGr, setStandarGr] = useState(250);
  const [hargaKain, setHargaKain] = useState(60000);
  const [wasteAktual, setWasteAktual] = useState(0);
  const [pcsInput, setPcsInput] = useState(''); // kosong = pakai jumlah order

  async function fetchData() {
    setLoading(true);
    try {
      const [h, d, w, o, oi, bcs] = await Promise.all([
        dbGet('wo_pengeluaran').catch(() => []),
        dbGet('wo_pengeluaran_bahan').catch(() => []),
        dbGet('work_orders').catch(() => []),
        dbGet('orders').catch(() => []),
        // order_items + barang_cs → hitung jumlah order MURNI (buang aksesoris /
        // baris variable spt FULL KANCING, SAKU, EXPRESS, size 2XL-9XL dll yg
        // hitung_qty=0). Tanpa ini qty order ketambah baris variable (628 vs 164).
        dbGet('order_items').catch(() => []),
        dbGet('barang_cs').catch(() => []),
      ]);
      setHeaders(h);
      setDetails(d);
      setWos(w);
      setOrds(o);
      setItems(oi);
      setBarangCs(bcs);
    } catch { /* abaikan */ }
    setLoading(false);
  }
  useEffect(() => { fetchData(); }, []);
  useEffect(() => {
    const onFocus = () => fetchData();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  // work_order_id → tanggal pengeluaran (header.tanggal, fallback created_at).
  const dateByWo = useMemo(() => {
    const m = new Map<number, string>();
    for (const h of headers) {
      const wid = Number(h.work_order_id);
      if (!wid) continue;
      m.set(wid, dateOnly(h.tanggal) || dateOnly(h.created_at));
    }
    return m;
  }, [headers]);

  // order_id → jumlah order MURNI (jersey asli), buang baris variable/aksesoris
  // (barang_cs hitung_qty=0). Sama persis dgn perhitungan di menu Produksi /
  // Work Orders, biar qty konsisten. Tanpa ini baris FULL KANCING/SAKU/EXPRESS/
  // size kehitung → qty membengkak (mis. 628 padahal jersey asli 164).
  const qtyByOrder = useMemo(() => {
    const aksSet = buildAksesorisSet(barangCs);
    const byOrder: Record<number, Row[]> = {};
    for (const it of items) {
      const oid = Number(it.order_id);
      if (!oid) continue;
      (byOrder[oid] ||= []).push(it);
    }
    const out: Record<number, number> = {};
    for (const oid of Object.keys(byOrder).map(Number)) {
      out[oid] = sumQtyExcludingAksesoris(byOrder[oid], aksSet);
    }
    return out;
  }, [items, barangCs]);

  // work_order_id → info customer (no_wo + nama + no HP + kota + jumlah order).
  const woInfo = useMemo(() => {
    const ordById = new Map<number, Row>();
    for (const o of ords) ordById.set(Number(o.id), o);
    const m = new Map<number, { no_wo: string; customer: string; phone: string; kota: string; jumlah: number }>();
    for (const w of wos) {
      const oid = Number(w.order_id);
      const o = ordById.get(oid);
      // Jumlah murni dari order_items (exclude aksesoris); fallback work_orders.jumlah
      // kalau order tsb tak punya baris order_items (WO manual lama).
      const jumlah = qtyByOrder[oid] !== undefined ? qtyByOrder[oid] : (Number(w.jumlah) || 0);
      m.set(Number(w.id), {
        no_wo: String(w.no_wo || ''),
        customer: String(w.customer_nama || o?.customer_nama || '-'),
        phone: String(o?.customer_phone || ''),
        kota: String(o?.customer_kabupaten || ''),
        jumlah,
      });
    }
    return m;
  }, [wos, ords, qtyByOrder]);

  // Bangun matrix (baris = bahan, kolom = periode) untuk SATU subset detail.
  // Dipakai 3× (kain / aksesoris / material) supaya tiap kategori terbagi
  // sendiri di satu layar.
  const reports = useMemo(() => {
    const colKeyOf = (iso: string): { key: string; label: string } => {
      if (grouping === 'bulan') { const ym = iso.slice(0, 7); return { key: ym, label: monthLabel(ym) }; }
      if (grouping === 'minggu') { const w = weekStartISO(iso); return { key: w, label: weekLabel(w) }; }
      return { key: iso, label: dayLabel(iso) };
    };
    const inRange = (iso: string) => (!from || iso >= from) && (!to || iso <= to);

    const build = (subset: Row[]): ReportData => {
      const colMap = new Map<string, string>();
      const orderSet = new Map<string, Set<number>>();
      const bahanMap = new Map<string, { key: string; nama: string; cells: Map<string, number>; total: number }>();
      const cellDetail = new Map<string, Map<number, { qty: number; dates: Set<string> }>>();

      for (const d of subset) {
        const wid = Number(d.work_order_id);
        const iso = dateByWo.get(wid) || '';
        if (!iso || !inRange(iso)) continue;
        const qty = Number(d.kuantitas) || 0;
        const namaRaw = String(d.bahan || '').trim();
        if (!namaRaw) continue;
        const { key: colKey, label } = colKeyOf(iso);
        colMap.set(colKey, label);
        if (!orderSet.has(colKey)) orderSet.set(colKey, new Set());
        if (wid) orderSet.get(colKey)!.add(wid);

        const bKey = namaRaw.toUpperCase();
        if (!bahanMap.has(bKey)) bahanMap.set(bKey, { key: bKey, nama: namaRaw, cells: new Map(), total: 0 });
        const b = bahanMap.get(bKey)!;
        b.cells.set(colKey, (b.cells.get(colKey) || 0) + qty);
        b.total += qty;

        if (wid) {
          const ck = `${bKey}@@${colKey}`;
          if (!cellDetail.has(ck)) cellDetail.set(ck, new Map());
          const wm = cellDetail.get(ck)!;
          const cur = wm.get(wid) || { qty: 0, dates: new Set<string>() };
          cur.qty += qty;
          cur.dates.add(iso);
          wm.set(wid, cur);
        }
      }

      const cols = Array.from(colMap.entries())
        .map(([key, label]) => ({ key, label }))
        .sort((a, b) => a.key.localeCompare(b.key));
      const rows = Array.from(bahanMap.values()).sort((a, b) => b.total - a.total);
      const colTotals = new Map<string, number>();
      for (const c of cols) colTotals.set(c.key, rows.reduce((s, r) => s + (r.cells.get(c.key) || 0), 0));
      const grandTotal = rows.reduce((s, r) => s + r.total, 0);
      const orderCountByCol = new Map<string, number>();
      for (const c of cols) orderCountByCol.set(c.key, orderSet.get(c.key)?.size || 0);
      const totalOrders = new Set<number>();
      for (const [, set] of orderSet) for (const w of set) totalOrders.add(w);
      return { cols, rows, colTotals, grandTotal, orderCountByCol, totalOrders: totalOrders.size, cellDetail };
    };

    const sub: Record<Kategori, Row[]> = { KAIN: [], AKSESORIS: [], MATERIAL: [] };
    for (const d of details) sub[katOf(d)].push(d);
    return {
      KAIN: build(sub.KAIN),
      AKSESORIS: build(sub.AKSESORIS),
      MATERIAL: build(sub.MATERIAL),
    } as Record<Kategori, ReportData>;
  }, [details, dateByWo, grouping, from, to]);

  // Buka popup detail sebuah sel: daftar WO + customer + qty + jumlah order.
  function openCell(report: ReportData, kat: Kategori, bahanNama: string, bahanKey: string, col: { key: string; label: string }) {
    const wm = report.cellDetail.get(`${bahanKey}@@${col.key}`);
    if (!wm || wm.size === 0) return;
    const items: CellItem[] = Array.from(wm.entries()).map(([wid, v]) => {
      const info = woInfo.get(wid) || { no_wo: '', customer: '-', phone: '', kota: '', jumlah: 0 };
      return { wid, ...info, qty: v.qty, dates: Array.from(v.dates).sort() };
    }).sort((a, b) => b.qty - a.qty);
    const total = items.reduce((s, it) => s + it.qty, 0);
    const totalPcs = items.reduce((s, it) => s + it.jumlah, 0);
    setCell({ bahan: bahanNama, colLabel: col.label, satuan: KAT_META[kat].satuan, items, total, totalPcs });
  }

  // Muat / simpan asumsi evaluasi ke localStorage.
  useEffect(() => {
    try {
      const raw = localStorage.getItem('report-kain-eval');
      if (raw) {
        const s = JSON.parse(raw);
        if (s.standarGr != null) setStandarGr(Number(s.standarGr) || 250);
        if (s.hargaKain != null) setHargaKain(Number(s.hargaKain) || 60000);
        if (s.wasteAktual != null) setWasteAktual(Number(s.wasteAktual) || 0);
        if (s.pcsInput != null) setPcsInput(String(s.pcsInput));
      }
    } catch { /* abaikan */ }
  }, []);
  useEffect(() => {
    try { localStorage.setItem('report-kain-eval', JSON.stringify({ standarGr, hargaKain, wasteAktual, pcsInput })); } catch { /* abaikan */ }
  }, [standarGr, hargaKain, wasteAktual, pcsInput]);

  // Evaluasi: total kain (kg) dari matrix KAIN, sisanya dari asumsi editable.
  const kainReport = reports.KAIN;
  const evalData = useMemo(() => {
    const totalKain = kainReport.grandTotal;                    // kg (satuan kuantitas kain)
    const pcs = Number(pcsInput) || kainReport.totalOrders || 0; // total produk (pcs)
    const avg = pcs > 0 ? (totalKain * 1000) / pcs : 0;         // gr / pcs
    const kainJadi = (pcs * standarGr) / 1000;                  // kg jadi produk
    const selisih = Math.max(0, totalKain - kainJadi);          // kg tidak jadi produk
    const waste = Math.min(Math.max(0, wasteAktual), selisih);  // waste tercatat
    const nonWaste = Math.max(0, selisih - waste);              // kain non-waste (hilang tak jelas)
    const biaya = nonWaste * hargaKain;                         // biaya kain tidak jadi
    return { totalKain, pcs, avg, kainJadi, selisih, waste, nonWaste, biaya };
  }, [kainReport.grandTotal, kainReport.totalOrders, pcsInput, standarGr, hargaKain, wasteAktual]);
  const ekstrim = evalData.avg > standarGr; // rata-rata di atas acuan → sorot merah

  async function handleExport() {
    const anyData = (['KAIN', 'AKSESORIS', 'MATERIAL'] as Kategori[]).some(k => reports[k].rows.length > 0);
    if (!anyData) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const XLSX = (await import('xlsx-js-style')).default as any;
      const wb = XLSX.utils.book_new();
      const hStyle = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '2563EB' } }, alignment: { horizontal: 'center' } };
      for (const kat of ['KAIN', 'AKSESORIS', 'MATERIAL'] as Kategori[]) {
        const rep = reports[kat];
        if (rep.rows.length === 0) continue;
        const meta = KAT_META[kat];
        const head = ['NO', 'NAMA BAHAN', ...rep.cols.map(c => c.label), `TOTAL (${meta.satuan})`];
        const data: (string | number)[][] = [[`PENGGUNAAN ${meta.title}`], [], head];
        rep.rows.forEach((r, i) => {
          data.push([i + 1, r.nama, ...rep.cols.map(c => r.cells.get(c.key) || 0), r.total]);
        });
        data.push(['', 'TOTAL', ...rep.cols.map(c => rep.colTotals.get(c.key) || 0), rep.grandTotal]);
        data.push(['', 'JUMLAH ORDER', ...rep.cols.map(c => rep.orderCountByCol.get(c.key) || 0), rep.totalOrders]);
        const ws = XLSX.utils.aoa_to_sheet(data);
        for (let c = 0; c < head.length; c++) { const a = XLSX.utils.encode_cell({ r: 2, c }); if (ws[a]) ws[a].s = hStyle; }
        ws['!cols'] = [{ wch: 5 }, { wch: 26 }, ...rep.cols.map(() => ({ wch: 11 })), { wch: 12 }];
        XLSX.utils.book_append_sheet(wb, ws, meta.title.slice(0, 28));
      }
      XLSX.writeFile(wb, `report-real-pengeluaran-bahan-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (e) {
      alert('Gagal unduh Excel: ' + String(e));
    }
  }

  const hasAnyData = (['KAIN', 'AKSESORIS', 'MATERIAL'] as Kategori[]).some(k => reports[k].rows.length > 0);

  return (
    <div className="space-y-5">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-br from-emerald-500/[0.14] via-teal-500/[0.06] to-transparent p-5 sm:p-6">
        <div aria-hidden className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-emerald-500/10 blur-3xl pointer-events-none" />
        <div className="relative title-row">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-emerald-500/25 to-emerald-500/5 border border-emerald-500/25 grid place-items-center shrink-0">
              <svg className="w-5 h-5 text-emerald-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3v11.25A2.25 2.25 0 006 16.5h12M3.75 3h-1.5m1.5 0h16.5m0 0h1.5m-1.5 0v11.25A2.25 2.25 0 0118 16.5h-2.25m-7.5 0h7.5m-7.5 0l-1 3m8.5-3l1 3m0 0l.5 1.5m-.5-1.5h-9.5m0 0l-.5 1.5" />
              </svg>
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">Report Real Pengeluaran Bahan</h1>
              <p className="text-[13px] text-slate-300 mt-0.5">
                Rekap aktual bahan keluar gudang — <span className="text-emerald-300 font-medium">Kain</span>, <span className="text-sky-300 font-medium">Aksesoris</span> &amp; <span className="text-amber-300 font-medium">Material</span> terbagi per satuan · <span className="text-white font-medium">{formatPeriod(from, to)}</span>
              </p>
            </div>
          </div>
          <button onClick={handleExport} disabled={!hasAnyData}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition-all disabled:opacity-50">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>
            Excel
          </button>
        </div>
      </div>

      {/* Period + grouping */}
      <PeriodPicker from={from} to={to} onFrom={setFrom} onTo={setTo} />
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="inline-flex rounded-lg border border-white/10 bg-[#111827] p-0.5">
          {([['hari', 'Per Hari'], ['minggu', 'Per Minggu'], ['bulan', 'Per Bulan']] as const).map(([v, l]) => (
            <button key={v} onClick={() => setGrouping(v)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${grouping === v ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'}`}>
              {l}
            </button>
          ))}
        </div>
        <div className="relative max-w-xs w-full">
          <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" /></svg>
          <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari nama bahan…"
            className="w-full pl-9 pr-3 h-[40px] rounded-lg bg-[#0d1117] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500/40" />
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl bg-[#111827] border border-white/[0.06] px-6 py-16 text-center text-sm text-slate-500">Memuat…</div>
      ) : (
        <>
          {/* ═══ KAIN (selalu tampil) ═══ */}
          <MatrixSection kat="KAIN" report={reports.KAIN} search={search} onCell={openCell} alwaysShow />

          {/* ═══ Evaluasi Penggunaan Kain ═══ */}
          {reports.KAIN.rows.length > 0 && (
            <div className="rounded-xl bg-[#111827] border border-white/[0.06] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-white/[0.06]">
                <h2 className="text-sm font-bold text-white">EVALUASI PENGGUNAAN KAIN</h2>
                <p className="text-xs text-slate-400 mt-0.5">Rata-rata pemakaian kain per jersey &amp; estimasi biaya kain tidak jadi produk. Asumsi bisa diubah (tersimpan di browser).</p>
              </div>
              <div className="p-5 space-y-5">
                {/* Asumsi editable */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="block">
                    <span className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Total Produk (pcs)</span>
                    <input inputMode="numeric" value={pcsInput} onChange={e => setPcsInput(e.target.value.replace(/[^0-9]/g, ''))} placeholder={`auto: ${kainReport.totalOrders}`}
                      className="w-full h-10 rounded-lg bg-[#0d1117] border border-white/10 text-sm text-white px-3 focus:outline-none focus:border-emerald-500/40" />
                  </label>
                  <label className="block">
                    <span className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Standar gr / Jersey</span>
                    <input type="number" value={standarGr} onChange={e => setStandarGr(Number(e.target.value) || 0)}
                      className="w-full h-10 rounded-lg bg-[#0d1117] border border-white/10 text-sm text-white px-3 focus:outline-none focus:border-emerald-500/40" />
                  </label>
                  <label className="block">
                    <span className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Harga Kain / kg (Rp)</span>
                    <input type="number" value={hargaKain} onChange={e => setHargaKain(Number(e.target.value) || 0)}
                      className="w-full h-10 rounded-lg bg-[#0d1117] border border-white/10 text-sm text-white px-3 focus:outline-none focus:border-emerald-500/40" />
                  </label>
                  <label className="block">
                    <span className="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Waste Aktual (kg)</span>
                    <input type="number" value={wasteAktual} onChange={e => setWasteAktual(Number(e.target.value) || 0)}
                      className="w-full h-10 rounded-lg bg-[#0d1117] border border-white/10 text-sm text-white px-3 focus:outline-none focus:border-emerald-500/40" />
                  </label>
                </div>

                {/* Hasil utama */}
                <div className="grid sm:grid-cols-2 gap-3">
                  <div className={`rounded-xl border p-4 ${ekstrim ? 'border-rose-500/30 bg-rose-500/[0.07]' : 'border-emerald-500/30 bg-emerald-500/[0.07]'}`}>
                    <div className="text-[11px] uppercase tracking-wider text-slate-400">Rata-rata pemakaian / jersey</div>
                    <div className={`text-3xl font-bold tabular-nums mt-1 ${ekstrim ? 'text-rose-400' : 'text-emerald-400'}`}>{fmtKg(evalData.avg)} <span className="text-base font-medium">gr/pcs</span></div>
                    <div className="text-[12px] text-slate-400 mt-1">{fmtKg(evalData.totalKain)} kg ÷ {evalData.pcs.toLocaleString('id-ID')} pcs · acuan 200–250 gr</div>
                  </div>
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/[0.07] p-4">
                    <div className="text-[11px] uppercase tracking-wider text-slate-400">Estimasi biaya kain tidak jadi</div>
                    <div className="text-3xl font-bold tabular-nums mt-1 text-rose-400">{fmtRp(evalData.biaya)}</div>
                    <div className="text-[12px] text-slate-400 mt-1">{fmtKg(evalData.nonWaste)} kg non-waste × {fmtRp(hargaKain)}/kg</div>
                  </div>
                </div>

                {/* Tabel rincian (kg) */}
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border border-white/[0.08] rounded-lg overflow-hidden">
                    <thead>
                      <tr className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-slate-400">
                        <th className="px-3 py-2 text-left font-semibold">Satuan: kg</th>
                        <th className="px-3 py-2 text-right font-semibold">Total Kain</th>
                        <th className="px-3 py-2 text-right font-semibold">Kain Jadi Produk</th>
                        <th className="px-3 py-2 text-right font-semibold">Waste Aktual</th>
                        <th className="px-3 py-2 text-right font-semibold">Kain Non-Waste</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="tabular-nums border-t border-white/[0.06]">
                        <td className="px-3 py-2.5 text-left text-slate-400 text-xs">Pemakaian → produk</td>
                        <td className="px-3 py-2.5 text-right text-white font-semibold">{fmtKg(evalData.totalKain)}</td>
                        <td className="px-3 py-2.5 text-right text-emerald-300">{fmtKg(evalData.kainJadi)}</td>
                        <td className="px-3 py-2.5 text-right text-amber-300">{fmtKg(evalData.waste)}</td>
                        <td className="px-3 py-2.5 text-right text-rose-300 font-semibold">{fmtKg(evalData.nonWaste)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Narasi evaluasi */}
                <div className="rounded-xl border border-white/[0.06] bg-white/[0.015] p-4 text-[13px] text-slate-300 leading-relaxed space-y-2">
                  <p>Total pemakaian kain <strong className="text-white">{fmtKg(evalData.totalKain)} kg</strong> untuk <strong className="text-white">{evalData.pcs.toLocaleString('id-ID')} pcs</strong> produk → rata-rata <strong className={ekstrim ? 'text-rose-400' : 'text-emerald-400'}>{fmtKg(evalData.avg)} gr/pcs</strong>.</p>
                  {ekstrim && (
                    <p className="text-rose-300">⚠ Di atas standar (200–250 gr/pcs). Indikasi: (1) waste tinggi, (2) layouting tidak efisien, (3) gramasi kain berat. Perlu evaluasi menekan waste &amp; efisiensi layouting.</p>
                  )}
                  <p>Kain jadi produk = {evalData.pcs.toLocaleString('id-ID')} × {standarGr} gr = <strong className="text-white">{fmtKg(evalData.kainJadi)} kg</strong>. Sisa tidak jadi produk <strong className="text-white">{fmtKg(evalData.selisih)} kg</strong> (waste aktual {fmtKg(evalData.waste)} kg + non-waste {fmtKg(evalData.nonWaste)} kg).</p>
                  <p>Estimasi biaya kain non-waste (hilang tak jelas) = {fmtKg(evalData.nonWaste)} × {fmtRp(hargaKain)} = <strong className="text-rose-400">{fmtRp(evalData.biaya)}</strong>. Angka ini harus ditekan agar produksi lebih efisien.</p>
                </div>
              </div>
            </div>
          )}

          {/* ═══ AKSESORIS (tampil kalau ada data) ═══ */}
          <MatrixSection kat="AKSESORIS" report={reports.AKSESORIS} search={search} onCell={openCell} />

          {/* ═══ MATERIAL TAMBAHAN (tampil kalau ada data) ═══ */}
          <MatrixSection kat="MATERIAL" report={reports.MATERIAL} search={search} onCell={openCell} />

          {!hasAnyData && (
            <div className="rounded-xl bg-[#111827] border border-white/[0.06] px-6 py-16 text-center text-sm text-slate-500">Tidak ada pengeluaran bahan pada periode ini.</div>
          )}
        </>
      )}

      {cell && <CellDetailModal cell={cell} onClose={() => setCell(null)} />}
    </div>
  );
}

/* ═══ Satu section matrix per kategori (kain / aksesoris / material) ═══ */
function MatrixSection({ kat, report, search, onCell, alwaysShow }: {
  kat: Kategori;
  report: ReportData;
  search: string;
  onCell: (report: ReportData, kat: Kategori, bahanNama: string, bahanKey: string, col: { key: string; label: string }) => void;
  alwaysShow?: boolean;
}) {
  const meta = KAT_META[kat];
  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return report.rows;
    return report.rows.filter(r => r.nama.toLowerCase().includes(q));
  }, [report.rows, search]);

  // Section non-kain disembunyikan kalau memang tidak ada datanya.
  if (!alwaysShow && report.rows.length === 0) return null;

  return (
    <div className="rounded-xl bg-[#111827] border border-white/[0.06] overflow-hidden">
      <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-sm font-bold text-white">PENGGUNAAN BAHAN <span className={`${meta.tag} font-semibold`}>({meta.title} · {meta.satuan})</span></h2>
        <span className="text-xs text-slate-400">{visibleRows.length} item · {report.cols.length} periode · total {fmtNum(report.grandTotal) || 0} {meta.satuan} · klik angka buat detail</span>
      </div>
      {report.cols.length === 0 ? (
        <div className="px-6 py-12 text-center text-sm text-slate-500">Tidak ada pengeluaran {meta.title.toLowerCase()} pada periode ini.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-white/[0.08] bg-white/[0.02]">
                <th className="sticky max-sm:static left-0 z-10 bg-[#141c2b] text-[10px] text-slate-400 font-semibold text-center px-3 py-2.5 uppercase tracking-wider w-12">NO</th>
                <th className="sticky left-12 max-sm:left-0 z-10 bg-[#141c2b] text-[10px] text-slate-400 font-semibold text-left px-3 py-2.5 uppercase tracking-wider min-w-[160px] max-sm:min-w-[140px]">NAMA BAHAN</th>
                {report.cols.map(c => (
                  <th key={c.key} className="text-[10px] text-slate-300 font-semibold text-right px-3 py-2.5 whitespace-nowrap border-l border-white/[0.05]">{c.label}</th>
                ))}
                <th className={`text-[10px] font-bold text-right px-3 py-2.5 border-l border-white/[0.08] ${meta.headText} ${meta.headBg}`}>TOTAL</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((r, i) => (
                <tr key={r.nama} className="border-b border-white/[0.04] hover:bg-white/[0.02]">
                  <td className="sticky max-sm:static left-0 z-10 bg-[#111827] text-center text-slate-500 tabular-nums px-3 py-2">{i + 1}</td>
                  <td className="sticky left-12 max-sm:left-0 z-10 bg-[#111827] text-white font-medium px-3 py-2 whitespace-nowrap max-sm:whitespace-normal max-sm:max-w-[140px]">{r.nama}</td>
                  {report.cols.map(c => {
                    const v = r.cells.get(c.key) || 0;
                    if (!v) return <td key={c.key} className="text-right px-3 py-2 tabular-nums border-l border-white/[0.03] text-slate-700">·</td>;
                    return (
                      <td key={c.key} className="p-0 border-l border-white/[0.03]">
                        <button type="button" onClick={() => onCell(report, kat, r.nama, r.key, c)}
                          className={`block w-full text-right px-3 py-2 tabular-nums text-slate-200 transition-colors cursor-pointer ${meta.btnHover}`}
                          title="Klik: detail customer & pemakaian">
                          {fmtNum(v)}
                        </button>
                      </td>
                    );
                  })}
                  <td className={`text-right px-3 py-2 tabular-nums font-bold border-l border-white/[0.08] ${meta.totalText} ${meta.totalBg}`}>{fmtNum(r.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-white/[0.1] bg-white/[0.03] font-semibold">
                <td className="sticky max-sm:static left-0 z-10 bg-[#161f30]" />
                <td className="sticky left-12 max-sm:left-0 z-10 bg-[#161f30] text-right text-xs text-slate-300 uppercase tracking-wider px-3 py-2.5">Total ({meta.satuan})</td>
                {report.cols.map(c => (
                  <td key={c.key} className="text-right px-3 py-2.5 tabular-nums text-slate-200 border-l border-white/[0.05]">{fmtNum(report.colTotals.get(c.key) || 0)}</td>
                ))}
                <td className={`text-right px-3 py-2.5 tabular-nums font-bold border-l border-white/[0.08] ${meta.footText} ${meta.footBg}`}>{fmtNum(report.grandTotal)}</td>
              </tr>
              <tr className="border-t border-white/[0.06] bg-white/[0.015]">
                <td className="sticky max-sm:static left-0 z-10 bg-[#141b29]" />
                <td className="sticky left-12 max-sm:left-0 z-10 bg-[#141b29] text-right text-xs text-amber-300/80 uppercase tracking-wider px-3 py-2.5">Jumlah Order</td>
                {report.cols.map(c => (
                  <td key={c.key} className="text-right px-3 py-2.5 tabular-nums text-amber-300/90 border-l border-white/[0.05]">{report.orderCountByCol.get(c.key) || ''}</td>
                ))}
                <td className="text-right px-3 py-2.5 tabular-nums text-amber-300 font-bold border-l border-white/[0.08] bg-amber-500/[0.08]">{report.totalOrders}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

/* ═══ Popup detail per sel: data customer + qty pemakaian + jumlah order ═══ */
function CellDetailModal({ cell, onClose }: { cell: CellDetail; onClose: () => void }) {
  const waLink = (phone: string) => {
    const p = phone.replace(/[^0-9]/g, '').replace(/^0/, '62');
    return p.length >= 9 ? `https://wa.me/${p}` : '';
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="bg-[#0f172a] border border-white/10 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[88dvh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between px-6 py-4 border-b border-white/10 shrink-0">
          <div>
            <h3 className="text-lg font-bold text-white">{cell.bahan}</h3>
            <p className="text-[13px] text-slate-400 mt-0.5">
              Periode <span className="text-emerald-300 font-medium">{cell.colLabel}</span> ·
              <span className="text-white font-semibold"> {cell.items.length}</span> order ·
              <span className="text-sky-300 font-semibold"> {cell.totalPcs.toLocaleString('id-ID')}</span> pcs order ·
              pakai <span className="text-emerald-300 font-semibold">{fmtNum(cell.total) || 0} {cell.satuan}</span>
            </p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-2 rounded-lg hover:bg-white/[0.05] shrink-0">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {cell.items.map((it, i) => (
            <div key={it.wid} className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-slate-500 text-xs tabular-nums">{i + 1}.</span>
                  <span className="text-white font-semibold truncate">{it.customer || '-'}</span>
                  {it.no_wo && <span className="text-[11px] text-blue-300 font-medium bg-blue-500/10 px-1.5 py-0.5 rounded">{it.no_wo}</span>}
                </div>
                <div className="text-[12px] text-slate-400 mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                  {it.kota && <span>📍 {it.kota}</span>}
                  {it.phone && (
                    waLink(it.phone)
                      ? <a href={waLink(it.phone)} target="_blank" rel="noopener noreferrer" className="text-emerald-400 hover:underline" onClick={e => e.stopPropagation()}>📱 {it.phone}</a>
                      : <span>📱 {it.phone}</span>
                  )}
                  {it.dates.length > 0 && <span className="text-slate-500">🗓 {it.dates.map(d => { const [, m, dd] = d.split('-'); return `${Number(dd)}/${Number(m)}`; }).join(', ')}</span>}
                </div>
              </div>
              {/* Kanan: QTY ORDER (pcs) di atas — paling dicari staf — lalu pemakaian bahan */}
              <div className="text-right shrink-0">
                <div className="text-sky-300 font-bold tabular-nums text-lg leading-none">{it.jumlah > 0 ? it.jumlah.toLocaleString('id-ID') : '—'}</div>
                <div className="text-[10px] text-slate-500 uppercase tracking-wider mt-0.5">qty order (pcs)</div>
                <div className="text-[12px] text-emerald-300 font-semibold tabular-nums mt-1.5">{fmtNum(it.qty) || 0} {cell.satuan}</div>
                <div className="text-[10px] text-slate-500 uppercase tracking-wider">pakai bahan</div>
              </div>
            </div>
          ))}
          {cell.items.length === 0 && <div className="text-center text-sm text-slate-500 py-10">Tidak ada detail.</div>}
        </div>
      </div>
    </div>
  );
}
