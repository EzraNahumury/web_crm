'use client';
import { useState, useEffect, useMemo } from 'react';
import { dbGet } from '@/lib/api-db';
import PeriodPicker, { monthStartISO, monthEndISO, formatPeriod } from '@/components/PeriodPicker';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type Grouping = 'hari' | 'minggu' | 'bulan';
type CellItem = { wid: number; no_wo: string; customer: string; phone: string; kota: string; jumlah: number; qty: number; dates: string[] };
type CellDetail = { bahan: string; colLabel: string; items: CellItem[]; total: number; totalPcs: number };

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
      const [h, d, w, o] = await Promise.all([
        dbGet('wo_pengeluaran').catch(() => []),
        dbGet('wo_pengeluaran_bahan').catch(() => []),
        dbGet('work_orders').catch(() => []),
        dbGet('orders').catch(() => []),
      ]);
      setHeaders(h);
      setDetails(d);
      setWos(w);
      setOrds(o);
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

  // work_order_id → info customer (no_wo + nama + no HP + kota). Nama dari WO
  // (snapshot), fallback orders; HP & kota dari orders (join via order_id).
  const woInfo = useMemo(() => {
    const ordById = new Map<number, Row>();
    for (const o of ords) ordById.set(Number(o.id), o);
    const m = new Map<number, { no_wo: string; customer: string; phone: string; kota: string; jumlah: number }>();
    for (const w of wos) {
      const o = ordById.get(Number(w.order_id));
      m.set(Number(w.id), {
        no_wo: String(w.no_wo || ''),
        customer: String(w.customer_nama || o?.customer_nama || '-'),
        phone: String(o?.customer_phone || ''),
        kota: String(o?.customer_kabupaten || ''),
        jumlah: Number(w.jumlah) || 0, // jumlah order (pcs) dari WO
      });
    }
    return m;
  }, [wos, ords]);

  // Matrix: baris = bahan, kolom = periode (hari/minggu/bulan).
  const report = useMemo(() => {
    const colKeyOf = (iso: string): { key: string; label: string } => {
      if (grouping === 'bulan') { const ym = iso.slice(0, 7); return { key: ym, label: monthLabel(ym) }; }
      if (grouping === 'minggu') { const w = weekStartISO(iso); return { key: w, label: weekLabel(w) }; }
      return { key: iso, label: dayLabel(iso) };
    };
    const inRange = (iso: string) => (!from || iso >= from) && (!to || iso <= to);

    const colMap = new Map<string, string>();         // key → label
    const orderSet = new Map<string, Set<number>>();  // colKey → set WO (jumlah order)
    const bahanMap = new Map<string, { key: string; nama: string; cells: Map<string, number>; total: number }>();
    // Detail per sel: `${bahanKey}@@${colKey}` → (work_order_id → {qty, tanggal}).
    const cellDetail = new Map<string, Map<number, { qty: number; dates: Set<string> }>>();

    for (const d of details) {
      // KHUSUS KAIN: hanya kategori BAHAN UTAMA (kain). Aksesoris & material
      // tambahan dibuang sesuai permintaan.
      const kat = String(d.kategori || '').toUpperCase().replace(/\s+/g, '_');
      if (kat === 'AKSESORIS' || kat === 'MATERIAL_TAMBAHAN') continue;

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
  }, [details, dateByWo, grouping, from, to]);

  // Buka popup detail sebuah sel (bahan × periode): daftar WO + customer + qty.
  function openCell(r: { key: string; nama: string }, c: { key: string; label: string }) {
    const wm = report.cellDetail.get(`${r.key}@@${c.key}`);
    if (!wm || wm.size === 0) return;
    const items: CellItem[] = Array.from(wm.entries()).map(([wid, v]) => {
      const info = woInfo.get(wid) || { no_wo: '', customer: '-', phone: '', kota: '', jumlah: 0 };
      return { wid, ...info, qty: v.qty, dates: Array.from(v.dates).sort() };
    }).sort((a, b) => b.qty - a.qty);
    const total = items.reduce((s, it) => s + it.qty, 0);
    const totalPcs = items.reduce((s, it) => s + it.jumlah, 0);
    setCell({ bahan: r.nama, colLabel: c.label, items, total, totalPcs });
  }

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return report.rows;
    return report.rows.filter(r => r.nama.toLowerCase().includes(q));
  }, [report.rows, search]);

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

  // Evaluasi: total kain (kg) dari matrix, sisanya dari asumsi editable.
  const evalData = useMemo(() => {
    const totalKain = report.grandTotal;                       // kg (satuan kuantitas kain)
    const pcs = Number(pcsInput) || report.totalOrders || 0;    // total produk (pcs)
    const avg = pcs > 0 ? (totalKain * 1000) / pcs : 0;         // gr / pcs
    const kainJadi = (pcs * standarGr) / 1000;                  // kg jadi produk
    const selisih = Math.max(0, totalKain - kainJadi);          // kg tidak jadi produk
    const waste = Math.min(Math.max(0, wasteAktual), selisih);  // waste tercatat
    const nonWaste = Math.max(0, selisih - waste);              // kain non-waste (hilang tak jelas)
    const biaya = nonWaste * hargaKain;                         // biaya kain tidak jadi
    return { totalKain, pcs, avg, kainJadi, selisih, waste, nonWaste, biaya };
  }, [report.grandTotal, report.totalOrders, pcsInput, standarGr, hargaKain, wasteAktual]);
  const ekstrim = evalData.avg > standarGr; // rata-rata di atas acuan → sorot merah

  async function handleExport() {
    if (report.rows.length === 0) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const XLSX = (await import('xlsx-js-style')).default as any;
      const head = ['NO', 'NAMA BAHAN', ...report.cols.map(c => c.label), 'TOTAL'];
      const data: (string | number)[][] = [['PENGGUNAAN BAHAN'], [], head];
      report.rows.forEach((r, i) => {
        data.push([i + 1, r.nama, ...report.cols.map(c => r.cells.get(c.key) || 0), r.total]);
      });
      data.push(['', 'TOTAL', ...report.cols.map(c => report.colTotals.get(c.key) || 0), report.grandTotal]);
      data.push(['', 'JUMLAH ORDER', ...report.cols.map(c => report.orderCountByCol.get(c.key) || 0), report.totalOrders]);
      const ws = XLSX.utils.aoa_to_sheet(data);
      const hStyle = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '2563EB' } }, alignment: { horizontal: 'center' } };
      for (let c = 0; c < head.length; c++) { const a = XLSX.utils.encode_cell({ r: 2, c }); if (ws[a]) ws[a].s = hStyle; }
      ws['!cols'] = [{ wch: 5 }, { wch: 24 }, ...report.cols.map(() => ({ wch: 11 })), { wch: 12 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Penggunaan Bahan');
      XLSX.writeFile(wb, `report-real-pengeluaran-bahan-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (e) {
      alert('Gagal unduh Excel: ' + String(e));
    }
  }

  return (
    <div className="space-y-5">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-br from-emerald-500/[0.14] via-teal-500/[0.06] to-transparent p-5 sm:p-6">
        <div aria-hidden className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-emerald-500/10 blur-3xl pointer-events-none" />
        <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-emerald-500/25 to-emerald-500/5 border border-emerald-500/25 grid place-items-center shrink-0">
              <svg className="w-5 h-5 text-emerald-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3v11.25A2.25 2.25 0 006 16.5h12M3.75 3h-1.5m1.5 0h16.5m0 0h1.5m-1.5 0v11.25A2.25 2.25 0 0118 16.5h-2.25m-7.5 0h7.5m-7.5 0l-1 3m8.5-3l1 3m0 0l.5 1.5m-.5-1.5h-9.5m0 0l-.5 1.5" />
              </svg>
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">Report Real Pengeluaran Bahan</h1>
              <p className="text-[13px] text-slate-300 mt-0.5">
                Rekap aktual <span className="text-white font-medium">kain</span> keluar gudang (khusus Bahan Utama, tanpa aksesoris) · <span className="text-white font-medium">{formatPeriod(from, to)}</span>
              </p>
            </div>
          </div>
          <button onClick={handleExport} disabled={report.rows.length === 0}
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

      {/* Matrix */}
      <div className="rounded-xl bg-[#111827] border border-white/[0.06] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between flex-wrap gap-2">
          <h2 className="text-sm font-bold text-white">PENGGUNAAN BAHAN <span className="text-emerald-300/80 font-semibold">(KAIN)</span></h2>
          <span className="text-xs text-slate-400">{visibleRows.length} kain · {report.cols.length} periode · total {fmtNum(report.grandTotal) || 0} · klik angka buat detail</span>
        </div>
        {loading ? (
          <div className="px-6 py-16 text-center text-sm text-slate-500">Memuat…</div>
        ) : report.cols.length === 0 ? (
          <div className="px-6 py-16 text-center text-sm text-slate-500">Tidak ada pengeluaran bahan pada periode ini.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-white/[0.08] bg-white/[0.02]">
                  <th className="sticky left-0 z-10 bg-[#141c2b] text-[10px] text-slate-400 font-semibold text-center px-3 py-2.5 uppercase tracking-wider w-12">NO</th>
                  <th className="sticky left-12 z-10 bg-[#141c2b] text-[10px] text-slate-400 font-semibold text-left px-3 py-2.5 uppercase tracking-wider min-w-[160px]">NAMA BAHAN</th>
                  {report.cols.map(c => (
                    <th key={c.key} className="text-[10px] text-slate-300 font-semibold text-right px-3 py-2.5 whitespace-nowrap border-l border-white/[0.05]">{c.label}</th>
                  ))}
                  <th className="text-[10px] text-emerald-300 font-bold text-right px-3 py-2.5 border-l border-white/[0.08] bg-emerald-500/[0.05]">TOTAL</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r, i) => (
                  <tr key={r.nama} className="border-b border-white/[0.04] hover:bg-white/[0.02]">
                    <td className="sticky left-0 z-10 bg-[#111827] text-center text-slate-500 tabular-nums px-3 py-2">{i + 1}</td>
                    <td className="sticky left-12 z-10 bg-[#111827] text-white font-medium px-3 py-2 whitespace-nowrap">{r.nama}</td>
                    {report.cols.map(c => {
                      const v = r.cells.get(c.key) || 0;
                      if (!v) return <td key={c.key} className="text-right px-3 py-2 tabular-nums border-l border-white/[0.03] text-slate-700">·</td>;
                      return (
                        <td key={c.key} className="p-0 border-l border-white/[0.03]">
                          <button type="button" onClick={() => openCell(r, c)}
                            className="block w-full text-right px-3 py-2 tabular-nums text-slate-200 hover:bg-emerald-500/15 hover:text-emerald-300 transition-colors cursor-pointer"
                            title="Klik: detail customer & pemakaian">
                            {fmtNum(v)}
                          </button>
                        </td>
                      );
                    })}
                    <td className="text-right px-3 py-2 tabular-nums font-bold text-emerald-400 border-l border-white/[0.08] bg-emerald-500/[0.04]">{fmtNum(r.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-white/[0.1] bg-white/[0.03] font-semibold">
                  <td className="sticky left-0 z-10 bg-[#161f30]" />
                  <td className="sticky left-12 z-10 bg-[#161f30] text-right text-xs text-slate-300 uppercase tracking-wider px-3 py-2.5">Total</td>
                  {report.cols.map(c => (
                    <td key={c.key} className="text-right px-3 py-2.5 tabular-nums text-slate-200 border-l border-white/[0.05]">{fmtNum(report.colTotals.get(c.key) || 0)}</td>
                  ))}
                  <td className="text-right px-3 py-2.5 tabular-nums text-cyan-300 font-bold border-l border-white/[0.08] bg-cyan-500/[0.08]">{fmtNum(report.grandTotal)}</td>
                </tr>
                <tr className="border-t border-white/[0.06] bg-white/[0.015]">
                  <td className="sticky left-0 z-10 bg-[#141b29]" />
                  <td className="sticky left-12 z-10 bg-[#141b29] text-right text-xs text-amber-300/80 uppercase tracking-wider px-3 py-2.5">Jumlah Order</td>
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

      {/* ═══ Evaluasi Penggunaan Kain ═══ */}
      {!loading && report.rows.length > 0 && (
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
                <input inputMode="numeric" value={pcsInput} onChange={e => setPcsInput(e.target.value.replace(/[^0-9]/g, ''))} placeholder={`auto: ${report.totalOrders}`}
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

      {cell && <CellDetailModal cell={cell} onClose={() => setCell(null)} />}
    </div>
  );
}

/* ═══ Popup detail per sel: data customer + jumlah pemakaian kain ═══ */
function CellDetailModal({ cell, onClose }: { cell: CellDetail; onClose: () => void }) {
  const waLink = (phone: string) => {
    const p = phone.replace(/[^0-9]/g, '').replace(/^0/, '62');
    return p.length >= 9 ? `https://wa.me/${p}` : '';
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="bg-[#0f172a] border border-white/10 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between px-6 py-4 border-b border-white/10 shrink-0">
          <div>
            <h3 className="text-lg font-bold text-white">{cell.bahan}</h3>
            <p className="text-[13px] text-slate-400 mt-0.5">
              Periode <span className="text-emerald-300 font-medium">{cell.colLabel}</span> ·
              <span className="text-white font-semibold"> {cell.items.length}</span> order ·
              <span className="text-sky-300 font-semibold"> {cell.totalPcs.toLocaleString('id-ID')}</span> pcs ·
              kain <span className="text-emerald-300 font-semibold">{fmtNum(cell.total) || 0}</span>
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
              <div className="text-right shrink-0">
                <div className="text-emerald-400 font-bold tabular-nums text-lg leading-none">{fmtNum(it.qty)}</div>
                <div className="text-[10px] text-slate-500 uppercase tracking-wider mt-0.5">qty kain</div>
                {it.jumlah > 0 && <div className="text-[12px] text-sky-300 font-semibold tabular-nums mt-1.5">{it.jumlah.toLocaleString('id-ID')} pcs</div>}
              </div>
            </div>
          ))}
          {cell.items.length === 0 && <div className="text-center text-sm text-slate-500 py-10">Tidak ada detail.</div>}
        </div>
      </div>
    </div>
  );
}
