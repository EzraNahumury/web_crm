'use client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { dbCreate, dbUpdate, dbDelete } from '@/lib/api-db';
import { useToast } from '@/lib/toast';
import PeriodPicker from '@/components/PeriodPicker';

type ProcCell = { tgl: string; done: boolean; auto: boolean; tglEnd?: string; real?: string };
type JadwalRow = {
  id: number; woId: number | null; orderId: number | null;
  customer: string; paket: string; qty: number; locked: boolean;
  proc: Record<string, ProcCell>;
};
type Batch = { id: number; nama: string; tanggal: string; urutan: number; rows: JadwalRow[]; totalQty: number };
type StageDef = { key: string; label: string; type: 'manual' | 'auto'; range?: boolean };
type Candidate = { woId: number | null; orderId: number | null; noWo: string; customer: string; paket: string; qty: number };
// Identitas unik candidate/row: pakai WO kalau ada, kalau belum pakai order.
function candKey(x: { woId: number | null; orderId: number | null }): string {
  return x.woId != null ? `w${x.woId}` : `o${x.orderId}`;
}

// key kolom manual → nama field di ppic_batch_item.
const COL_FIELD: Record<string, string> = {
  layout: 'tgl_layout', print: 'tgl_print', press: 'tgl_press', cutting: 'tgl_cutting', sewing: 'tgl_sewing',
  finishing: 'tgl_finishing', shipment: 'tgl_shipment',
};
// Kolom range (Sewing/Finishing) punya tanggal AKHIR terpisah.
const COL_FIELD_END: Record<string, string> = {
  sewing: 'tgl_sewing_end', finishing: 'tgl_finishing_end',
};

const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const DAYS_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MFULL = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

function parseISO(s: string): Date | null {
  if (!s) return null;
  const m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}
function fmtShort(iso: string): string {
  const d = parseISO(iso);
  if (!d) return '';
  return `${d.getDate()} ${MONTHS_ID[d.getMonth()]}`;
}
function fmtLong(iso: string): string {
  const d = parseISO(iso);
  if (!d) return iso;
  return `${DAYS_ID[d.getDay()]}, ${d.getDate()} ${MFULL[d.getMonth()]} ${d.getFullYear()}`;
}
// Label grup bulan dari key 'YYYY-MM' (atau 'none' = tanpa tanggal).
function monthLabel(key: string): string {
  if (key === 'none') return 'Tanpa Tanggal';
  const [y, m] = key.split('-');
  return `${MFULL[Number(m) - 1] || m} ${y}`;
}

export default function JadwalPpicPage() {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [stages, setStages] = useState<StageDef[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [totalWo, setTotalWo] = useState(0);
  const [totalQty, setTotalQty] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [newNama, setNewNama] = useState('');
  const [newTanggal, setNewTanggal] = useState('');
  const [creating, setCreating] = useState(false);
  // Filter periode (by tanggal batch). Kosong = Semua (keseluruhan).
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const toast = useToast();

  // Scroll disimpan saat refresh "silent" (tanpa skeleton loading) supaya habis
  // simpan tanggal / tambah customer, halaman TIDAK lompat ke atas lagi.
  const scrollRef = useRef<number | null>(null);
  const fetchData = useCallback(async (silent = false) => {
    if (silent) scrollRef.current = window.scrollY; else setLoading(true);
    try {
      const res = await fetch('/api/admin-ppic/jadwal');
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Gagal memuat data');
      setBatches(json.batches || []);
      setStages(json.stages || []);
      setCandidates(json.candidates || []);
      setTotalWo(Number(json.totalWo) || 0);
      setTotalQty(Number(json.totalQty) || 0);
      setError('');
    } catch (e) {
      setError(String(e));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);
  const refresh = useCallback(() => fetchData(true), [fetchData]);

  useEffect(() => { fetchData(); }, [fetchData]);
  // Kembalikan posisi scroll setelah data silent-refresh (batches berubah).
  useLayoutEffect(() => {
    if (scrollRef.current != null) {
      const y = scrollRef.current; scrollRef.current = null;
      window.scrollTo(0, y);
    }
  }, [batches]);
  useEffect(() => {
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  // Collapse per-batch + per-bulan, biar list batch panjang (sampai 50) ringkas.
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [collapsedMonths, setCollapsedMonths] = useState<Set<string>>(new Set());
  const didDefault = useRef(false);
  useEffect(() => {
    if (didDefault.current || batches.length === 0) return;
    didDefault.current = true;
    if (batches.length > 6) setCollapsed(new Set(batches.map(b => b.id)));
  }, [batches]);
  const toggleCollapse = useCallback((id: number) => setCollapsed(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
  const expandBatch = useCallback((id: number) => setCollapsed(p => { if (!p.has(id)) return p; const n = new Set(p); n.delete(id); return n; }), []);
  const toggleMonth = useCallback((k: string) => setCollapsedMonths(p => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; }), []);
  const expandAll = useCallback(() => setCollapsed(new Set()), []);
  const collapseAll = useCallback(() => setCollapsed(new Set(batches.map(b => b.id))), [batches]);

  async function createBatch() {
    if (!newNama.trim()) { toast.warning('Validasi', 'Isi nama batch dulu.'); return; }
    setCreating(true);
    try {
      await dbCreate('ppic_batch', { nama: newNama.trim(), tanggal: newTanggal || null, urutan: batches.length });
      setNewNama(''); setNewTanggal('');
      toast.success('Batch dibuat', `Batch "${newNama.trim()}" ditambahkan.`);
      await refresh();
    } catch (e) { toast.error('Gagal', String(e)); }
    setCreating(false);
  }

  const lockedCount = useMemo(() => {
    let n = 0;
    for (const b of batches) for (const r of b.rows) if (r.locked) n++;
    return n;
  }, [batches]);

  // Nomor batch global stabil (urutan asli), dipakai label "Batch N".
  const indexById = useMemo(() => { const m = new Map<number, number>(); batches.forEach((b, i) => m.set(b.id, i + 1)); return m; }, [batches]);
  // Filter periode by tanggal batch. Kosong = semua. Batch tanpa tanggal hanya
  // muncul saat "Semua" (tak bisa dicocokkan ke rentang tanggal).
  const filteredBatches = useMemo(() => {
    if (!from && !to) return batches;
    return batches.filter(b => {
      const d = b.tanggal || '';
      if (!d) return false;
      return (!from || d >= from) && (!to || d <= to);
    });
  }, [batches, from, to]);
  // Kelompokkan batch per BULAN (dari tanggal batch); yang tanpa tanggal di akhir.
  const groups = useMemo(() => {
    const map = new Map<string, Batch[]>();
    for (const b of filteredBatches) {
      const key = b.tanggal ? b.tanggal.slice(0, 7) : 'none';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(b);
    }
    const keys = Array.from(map.keys()).sort((a, b) => (a === 'none' ? 1 : b === 'none' ? -1 : a.localeCompare(b)));
    return keys.map(k => ({ key: k, label: monthLabel(k), batches: map.get(k)! }));
  }, [filteredBatches]);

  // Export Excel — satu sheet, per batch.
  const exportExcel = useCallback(async () => {
    if (batches.length === 0) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const XLSX = (await import('xlsx-js-style')).default as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const aoa: any[][] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const merges: any[] = [];
    const COLS = 4 + stages.length * 2;
    const headStyle = { font: { bold: true }, fill: { fgColor: { rgb: 'E2E8F0' } }, alignment: { horizontal: 'center' } };
    const subStyle = { font: { bold: true, sz: 9, color: { rgb: '64748B' } }, alignment: { horizontal: 'center' } };
    const dateStyle = { font: { bold: true, color: { rgb: '1E293B' } }, fill: { fgColor: { rgb: 'C7D2FE' } } };

    aoa.push([{ v: 'JADWAL PPIC — PRODUCTION SCHEDULE', s: { font: { bold: true, sz: 14 } } }]);
    merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: COLS - 1 } });
    aoa.push([]);

    for (const b of batches) {
      const r0 = aoa.length;
      const title = `BATCH: ${b.nama}${b.tanggal ? `  ·  ${fmtLong(b.tanggal)}` : ''}  ·  ${b.rows.length} customer · ${b.totalQty} pcs`;
      aoa.push([{ v: title, s: dateStyle }]);
      merges.push({ s: { r: r0, c: 0 }, e: { r: r0, c: COLS - 1 } });

      const hr = aoa.length;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const head: any[] = ['NO', 'NAMA CUSTOMER', 'QTY', 'PAKET'].map(h => ({ v: h, s: headStyle }));
      for (const s of stages) { head.push({ v: s.label, s: headStyle }); head.push({ v: '', s: headStyle }); }
      aoa.push(head);
      stages.forEach((_s, i) => { const c = 4 + i * 2; merges.push({ s: { r: hr, c }, e: { r: hr, c: c + 1 } }); });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sub: any[] = [{ v: '', s: headStyle }, { v: '', s: headStyle }, { v: '', s: headStyle }, { v: '', s: headStyle }];
      for (const _s of stages) { sub.push({ v: 'TGL', s: subStyle }); sub.push({ v: 'STATUS', s: subStyle }); }
      aoa.push(sub);

      b.rows.forEach((r, i) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const row: any[] = [i + 1, `${r.customer}${r.locked ? ' 🔒' : ''}`, r.qty, r.paket];
        for (const s of stages) {
          const c = r.proc[s.key];
          if (!c) { row.push(''); row.push(''); }
          else {
            // Kolom range (Sewing/Finishing) → "mulai – selesai".
            const tglStr = c.tgl ? (c.tglEnd ? `${fmtShort(c.tgl)} – ${fmtShort(c.tglEnd)}` : fmtShort(c.tgl)) : '';
            row.push(tglStr); row.push(c.done ? '✓' : '');
          }
        }
        aoa.push(row);
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tot: any[] = [{ v: '', s: { font: { bold: true } } }, { v: 'TOTAL', s: { font: { bold: true } } }, { v: b.totalQty, s: { font: { bold: true } } }, ''];
      for (const _s of stages) { tot.push(''); tot.push(''); }
      aoa.push(tot);
      aoa.push([]);
    }

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!merges'] = merges;
    ws['!cols'] = [{ wch: 5 }, { wch: 28 }, { wch: 7 }, { wch: 30 }, ...stages.flatMap(() => [{ wch: 9 }, { wch: 9 }])];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Jadwal PPIC');
    XLSX.writeFile(wb, `Jadwal-PPIC-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }, [batches, stages]);

  if (loading) return (
    <div className="space-y-4">
      <div className="h-24 bg-white/[0.03] rounded-2xl animate-pulse" />
      <div className="h-96 bg-white/[0.03] rounded-xl animate-pulse" />
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-br from-indigo-500/[0.14] via-blue-500/[0.06] to-transparent p-5 sm:p-6">
        <div aria-hidden className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-indigo-500/10 blur-3xl pointer-events-none" />
        <div className="relative title-row items-start">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-indigo-500/25 to-indigo-500/5 border border-indigo-500/25 grid place-items-center shrink-0">
              <svg className="w-5 h-5 text-indigo-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5m-9-6h.008v.008H12v-.008z" />
              </svg>
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">Jadwal PPIC</h1>
              <p className="text-[13px] text-slate-300 mt-0.5">Production Schedule — batch & customer diatur manual oleh PPIC</p>
            </div>
          </div>
          <button onClick={exportExcel} disabled={batches.length === 0}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-green-300 border border-green-500/25 bg-green-500/10 hover:bg-green-500/15 disabled:opacity-40 px-3 py-2 rounded-xl transition-colors shrink-0"
            title="Download Excel jadwal">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>
            Export Excel
          </button>
        </div>
        <p className="relative mt-3 text-[11px] text-slate-400/80 leading-relaxed">
          Kolom <strong className="text-slate-200">TGL</strong> = target manual (klik isi). <strong className="text-emerald-300">✓ STATUS</strong> = sudah dilaporkan di Laporan Progress tahap itu (realisasi) — bukan sekadar tanggal terisi; ✓ <span className="text-amber-300">kuning</span> = terlapor lewat target.
          <strong className="text-slate-200">Sewing</strong> & <strong className="text-slate-200">Finishing</strong> bisa diisi <strong>range</strong> (tgl mulai – selesai). Begitu customer masuk Laporan Progress <strong>Shipment</strong> → baris <strong className="text-amber-300">terkunci</strong> (🔒).
        </p>
      </div>

      {/* Ringkasan */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Total Customer" value={totalWo.toLocaleString('id-ID')} color="text-white" />
        <Stat label="Total Qty (pcs)" value={totalQty.toLocaleString('id-ID')} color="text-emerald-400" />
        <Stat label="Jumlah Batch" value={batches.length.toLocaleString('id-ID')} color="text-indigo-300" />
        <Stat label="Baris Terkunci" value={lockedCount.toLocaleString('id-ID')} color={lockedCount > 0 ? 'text-amber-400' : 'text-slate-300'} />
      </div>

      {/* Buat Batch */}
      <div className="rounded-2xl bg-[#111827] border border-white/[0.06] p-4 sm:p-5">
        <p className="text-sm font-semibold text-white mb-3">Buat Batch Baru</p>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input value={newNama} onChange={e => setNewNama(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') createBatch(); }}
            placeholder="Nama batch — mis. Batch 1 / Kirim 20 Des"
            className="flex-1 bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-indigo-500/40" />
          <input type="date" value={newTanggal} onChange={e => setNewTanggal(e.target.value)} title="Tanggal batch (opsional)"
            className="bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-indigo-500/40 date-input" />
          <button onClick={createBatch} disabled={creating}
            className="inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors shadow-lg shadow-indigo-500/20">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.25}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
            {creating ? '...' : 'Tambah Batch'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-4 text-sm text-red-300">{error}</div>
      )}

      {batches.length === 0 && !error ? (
        <div className="rounded-xl bg-[#111827] border border-white/[0.06] py-16 text-center">
          <svg className="w-12 h-12 mx-auto text-slate-600 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5" />
          </svg>
          <p className="text-sm text-slate-500">Belum ada batch. Buat batch dulu di atas, lalu tambahkan customer.</p>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Filter periode batch (keseluruhan / per bulan) — gaya dashboard. */}
          <PeriodPicker from={from} to={to} onFrom={setFrom} onTo={setTo} />
          {/* Toolbar collapse */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs text-slate-500">{filteredBatches.length} batch · dikelompokkan per bulan{(from || to) ? ' · filter periode aktif' : ''}</p>
            <div className="flex items-center gap-1.5">
              <button onClick={expandAll} className="text-[11px] font-medium text-slate-300 hover:text-white border border-white/10 hover:border-white/20 bg-white/[0.03] px-2.5 py-1 rounded-lg transition-colors">Buka semua</button>
              <button onClick={collapseAll} className="text-[11px] font-medium text-slate-300 hover:text-white border border-white/10 hover:border-white/20 bg-white/[0.03] px-2.5 py-1 rounded-lg transition-colors">Tutup semua</button>
            </div>
          </div>
          {filteredBatches.length === 0 ? (
            <div className="rounded-xl bg-[#111827] border border-white/[0.06] py-12 text-center text-sm text-slate-500">
              Tidak ada batch di periode ini. Klik <strong className="text-slate-300">Semua</strong> untuk lihat keseluruhan.
            </div>
          ) : groups.map(g => {
            const mc = collapsedMonths.has(g.key);
            const mQty = g.batches.reduce((s, b) => s + b.totalQty, 0);
            const mCust = g.batches.reduce((s, b) => s + b.rows.length, 0);
            return (
              <div key={g.key} className="space-y-3">
                <button onClick={() => toggleMonth(g.key)} className="w-full flex items-center gap-2 text-left px-1 py-1 group">
                  <svg className={`w-4 h-4 text-slate-500 transition-transform ${mc ? '-rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" /></svg>
                  <span className="text-sm font-bold text-white uppercase tracking-wide shrink-0">{g.label}</span>
                  <span className="text-[11px] text-slate-500 shrink-0">· {g.batches.length} batch · {mCust} cust · {mQty.toLocaleString('id-ID')} pcs</span>
                  <span className="flex-1 h-px bg-white/[0.06] ml-2" />
                </button>
                {!mc && g.batches.map(b => (
                  <BatchCard key={b.id} batch={b} stages={stages} candidates={candidates}
                    index={indexById.get(b.id) || 0} onChanged={refresh}
                    collapsed={collapsed.has(b.id)} onToggleCollapse={() => toggleCollapse(b.id)} onExpand={() => expandBatch(b.id)} />
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="rounded-xl bg-[#111827] border border-white/[0.06] p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`text-lg font-bold mt-1 ${color}`}>{value}</p>
    </div>
  );
}

function BatchCard({ batch, stages, candidates, index, onChanged, collapsed, onToggleCollapse, onExpand }: {
  batch: Batch; stages: StageDef[]; candidates: Candidate[]; index: number; onChanged: () => void;
  collapsed: boolean; onToggleCollapse: () => void; onExpand: () => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [nama, setNama] = useState(batch.nama);
  const [tanggal, setTanggal] = useState(batch.tanggal);
  const [adding, setAdding] = useState(false);

  // Persentase KEGAGALAN (terlambat) per tahap (batch ini). Denominator = baris
  // yang SUDAH dilaporkan (done) & punya target (tgl). Gagal = real > tgl (mirror
  // logika "late" di ProcCellView). null = belum ada data terlapor → tampil "–".
  const stageFailPct = useMemo(() => {
    const res: Record<string, number | null> = {};
    for (const s of stages) {
      let done = 0, late = 0;
      for (const r of batch.rows) {
        const cell = r.proc[s.key];
        if (cell && cell.done && cell.real && cell.tgl) {
          done++;
          if (cell.real > cell.tgl) late++;
        }
      }
      res[s.key] = done > 0 ? Math.round((late / done) * 100) : null;
    }
    return res;
  }, [batch.rows, stages]);

  async function saveBatch() {
    if (!nama.trim()) { toast.warning('Validasi', 'Nama batch tidak boleh kosong.'); return; }
    try {
      await dbUpdate('ppic_batch', batch.id, { nama: nama.trim(), tanggal: tanggal || null });
      setEditing(false);
      toast.success('Tersimpan', 'Batch diperbarui.');
      onChanged();
    } catch (e) { toast.error('Gagal', String(e)); }
  }
  async function deleteBatch() {
    const yes = await toast.confirm({
      title: 'Hapus Batch?',
      message: `Batch "${batch.nama}" beserta ${batch.rows.length} customer di dalamnya akan dihapus permanen.`,
      type: 'danger', confirmText: 'Ya, Hapus',
    });
    if (!yes) return;
    try { await dbDelete('ppic_batch', batch.id); toast.success('Dihapus', 'Batch dihapus.'); onChanged(); }
    catch (e) { toast.error('Gagal', String(e)); }
  }
  async function addCustomer(c: Candidate) {
    if (batch.rows.some(r => candKey(r) === candKey(c))) { toast.warning('Sudah ada', `${c.customer} sudah ada di batch ini.`); return; }
    try {
      await dbCreate('ppic_batch_item', {
        batch_id: batch.id, wo_id: c.woId, order_id: c.orderId, customer_nama: c.customer,
        paket: c.paket || null, qty: c.qty || 0, urutan: batch.rows.length,
      });
      toast.success('Ditambahkan', `${c.customer} masuk batch.`);
      setAdding(false);
      onExpand();
      onChanged();
    } catch (e) { toast.error('Gagal', String(e)); }
  }
  async function deleteItem(r: JadwalRow) {
    const yes = await toast.confirm({ title: 'Hapus dari Batch?', message: `${r.customer} akan dikeluarkan dari batch ini.`, type: 'warning', confirmText: 'Ya, Hapus' });
    if (!yes) return;
    try { await dbDelete('ppic_batch_item', r.id); toast.success('Dihapus', 'Customer dikeluarkan.'); onChanged(); }
    catch (e) { toast.error('Gagal', String(e)); }
  }
  async function saveManualDate(itemId: number, stageKey: string, tgl: string) {
    const field = COL_FIELD[stageKey];
    if (!field) return;
    try {
      await dbUpdate('ppic_batch_item', itemId, { [field]: tgl || null });
      toast.success('Tanggal diperbarui', tgl ? `Tersimpan ${tgl}.` : 'Tanggal dikosongkan.');
      onChanged();
    } catch (e) { toast.error('Gagal update tanggal', String(e)); }
  }
  // Sewing/Finishing = range (tanggal mulai + selesai) → simpan 2 kolom sekaligus.
  async function saveManualRange(itemId: number, stageKey: string, start: string, end: string) {
    const field = COL_FIELD[stageKey];
    const endField = COL_FIELD_END[stageKey];
    if (!field || !endField) return;
    try {
      await dbUpdate('ppic_batch_item', itemId, { [field]: start || null, [endField]: end || null });
      toast.success('Tanggal diperbarui', start ? `Tersimpan ${start}${end ? ` – ${end}` : ''}.` : 'Tanggal dikosongkan.');
      onChanged();
    } catch (e) { toast.error('Gagal update tanggal', String(e)); }
  }

  // Root TANPA overflow-hidden supaya scrollbar sticky (StickyScrollX) bisa
  // nempel ke viewport, bukan ter-clip di dalam card. Corner atas di-clip via
  // rounded-t-xl pada header.
  return (
    <div className="rounded-xl bg-[#111827] border border-white/[0.06]">
      {/* Batch header */}
      <div className="px-4 sm:px-5 py-3.5 rounded-t-xl bg-gradient-to-r from-indigo-600/25 to-transparent border-b border-white/[0.08] flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button onClick={onToggleCollapse} title={collapsed ? 'Buka tabel' : 'Tutup tabel'}
            className="text-slate-400 hover:text-white p-1 -ml-1 rounded hover:bg-white/[0.05] shrink-0">
            <svg className={`w-4 h-4 transition-transform ${collapsed ? '-rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" /></svg>
          </button>
          {editing ? (
            <div className="flex items-center gap-2 flex-wrap">
              <input value={nama} onChange={e => setNama(e.target.value)} placeholder="Nama batch"
                className="bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-2 py-1 focus:outline-none focus:border-indigo-500/40" />
              <input type="date" value={tanggal} onChange={e => setTanggal(e.target.value)}
                className="bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-2 py-1 focus:outline-none focus:border-indigo-500/40 date-input" />
              <button onClick={saveBatch} className="text-xs font-semibold text-emerald-300 border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/15 px-2.5 py-1 rounded-lg">Simpan</button>
              <button onClick={() => { setEditing(false); setNama(batch.nama); setTanggal(batch.tanggal); }} className="text-xs text-slate-400 hover:text-white px-2 py-1">Batal</button>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 flex-wrap min-w-0">
              <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-200 bg-indigo-500/20 border border-indigo-400/30 rounded-md px-2 py-1 shrink-0">Batch {index}</span>
              <span className="text-sm font-semibold text-white truncate">{batch.nama || '(Tanpa Nama)'}</span>
              {batch.tanggal && <span className="text-xs text-slate-300 shrink-0">· {fmtLong(batch.tanggal)}</span>}
              <button onClick={() => setEditing(true)} title="Edit batch" className="tap text-slate-400 hover:text-indigo-300 p-1 rounded hover:bg-white/[0.05] shrink-0">
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}><path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z" /></svg>
              </button>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-slate-300">{batch.rows.length} customer · <span className="text-emerald-300 font-semibold">{batch.totalQty.toLocaleString('id-ID')} pcs</span></span>
          {!editing && !adding && (
            <button onClick={() => { onExpand(); setAdding(true); }} title="Tambah customer ke batch ini"
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-300 border border-indigo-500/25 bg-indigo-500/10 hover:bg-indigo-500/15 px-2.5 py-1 rounded-lg transition-colors shrink-0">
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.25}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
              Customer
            </button>
          )}
          <button onClick={deleteBatch} title="Hapus batch" className="text-rose-400 hover:text-rose-300 p-1 rounded hover:bg-rose-500/10 shrink-0">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}><path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166M18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165" /></svg>
          </button>
        </div>
      </div>

      {adding && (
        <div className="px-4 sm:px-5 py-3 border-b border-white/[0.06] bg-white/[0.01]">
          <AddCustomerPicker candidates={candidates} existingKeys={batch.rows.map(candKey)} onPick={addCustomer} onCancel={() => setAdding(false)} />
        </div>
      )}

      {!collapsed && (
      <StickyScrollX minWidth={1020}>
        <table className="w-full border-collapse text-sm" style={{ minWidth: 1020 }}>
          <thead>
            <tr className="border-b border-white/[0.08]">
              <ThFixed rowSpan={2} className="w-10 text-center">NO</ThFixed>
              <ThFixed rowSpan={2} className="text-left min-w-[180px]">NAMA CUSTOMER</ThFixed>
              <ThFixed rowSpan={2} className="w-16 text-right">QTY</ThFixed>
              <ThFixed rowSpan={2} className="text-left min-w-[120px]">PAKET</ThFixed>
              {stages.map(s => (
                <th key={s.key} colSpan={2}
                  className={`text-[10px] font-semibold px-2 py-2 uppercase tracking-wider text-center border-l border-white/[0.08] ${s.type === 'auto' ? 'text-sky-300 bg-sky-500/[0.06]' : 'text-slate-300 bg-white/[0.02]'}`}>
                  {s.label}{s.type === 'auto' && <span className="block text-[8px] font-normal text-sky-400/70 normal-case">otomatis</span>}
                </th>
              ))}
              <ThFixed rowSpan={2} className="w-12 text-center">·</ThFixed>
            </tr>
            <tr className="border-b border-white/[0.08]">
              {stages.map(s => <ThSub key={s.key} />)}
            </tr>
          </thead>
          <tbody>
            {batch.rows.length === 0 ? (
              <tr><td colSpan={5 + stages.length * 2} className="px-4 py-8 text-center text-sm text-slate-500">Belum ada customer. Klik "Tambah Customer" di bawah.</td></tr>
            ) : batch.rows.map((r, i) => (
              <tr key={r.id} className={`border-b border-white/[0.04] hover:bg-white/[0.02] transition-colors ${r.locked ? 'bg-amber-500/[0.03]' : ''}`}>
                <td className="px-2 py-2.5 text-center text-slate-500 tabular-nums">{i + 1}</td>
                <td className="px-3 py-2.5 text-white font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    {r.locked && (
                      <svg className="w-3.5 h-3.5 text-amber-400 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-label="terkunci"><path fillRule="evenodd" d="M10 1a4 4 0 00-4 4v2H5a2 2 0 00-2 2v7a2 2 0 002 2h10a2 2 0 002-2V9a2 2 0 00-2-2h-1V5a4 4 0 00-4-4zm2 6V5a2 2 0 10-4 0v2h4z" clipRule="evenodd" /></svg>
                    )}
                    {r.customer}
                  </span>
                </td>
                <td className="px-2 py-2.5 text-right text-emerald-400 font-semibold tabular-nums">{r.qty.toLocaleString('id-ID')}</td>
                <td className="px-3 py-2.5 text-slate-300">{r.paket || <span className="text-slate-600">—</span>}</td>
                {stages.map(s => {
                  const cell = r.proc[s.key] || { tgl: '', done: false, auto: s.type === 'auto' };
                  return <ProcCellView key={s.key} cell={cell} locked={r.locked} range={s.range}
                    onSave={s.type === 'manual' && !s.range ? (v => saveManualDate(r.id, s.key, v)) : undefined}
                    onSaveRange={s.type === 'manual' && s.range ? ((a, b) => saveManualRange(r.id, s.key, a, b)) : undefined} />;
                })}
                <td className="px-1 py-2.5 text-center">
                  <button onClick={() => deleteItem(r)} title="Keluarkan dari batch" className="tap text-rose-500 hover:text-rose-400 p-1 rounded hover:bg-rose-500/10">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-white/[0.03] font-semibold">
              <td className="px-2 py-2.5" />
              <td className="px-3 py-2.5 text-right text-xs text-slate-300 uppercase tracking-wider">Total Batch {index}</td>
              <td className="px-2 py-2.5 text-right text-emerald-400 tabular-nums">{batch.totalQty.toLocaleString('id-ID')}</td>
              <td className="px-3 py-2.5" />
              {stages.map(s => {
                const pct = stageFailPct[s.key];
                // Kegagalan: 0% = bagus (hijau), makin tinggi makin merah.
                const pctCls = pct == null ? 'text-slate-600' : pct <= 0 ? 'text-emerald-400' : pct <= 20 ? 'text-amber-400' : 'text-rose-400';
                return (
                  <td key={s.key} colSpan={2} className="border-l border-white/[0.06] text-center">
                    <span className={`text-[11px] font-bold ${pctCls}`} title="Persentase kegagalan / terlambat (terlapor telat ÷ total terlapor)">
                      {pct == null ? '–' : `${pct}%`}
                    </span>
                  </td>
                );
              })}
              <td />
            </tr>
          </tfoot>
        </table>
      </StickyScrollX>
      )}
    </div>
  );
}

// Tabel lebar + scrollbar horizontal "sticky" di atas, sinkron dgn isi tabel.
// Jadi scroll samping bisa dipakai tanpa harus scroll ke bawah dulu.
function StickyScrollX({ children, minWidth }: { children: React.ReactNode; minWidth: number }) {
  const topRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(minWidth);
  const syncing = useRef(false);

  useEffect(() => {
    const body = bodyRef.current;
    const table = body?.querySelector('table');
    if (!table) return;
    const measure = () => setW(table.scrollWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(table);
    return () => ro.disconnect();
  }, []);

  const onScroll = (from: 'top' | 'body') => {
    if (syncing.current) { syncing.current = false; return; }
    const top = topRef.current, body = bodyRef.current;
    if (!top || !body) return;
    syncing.current = true;
    if (from === 'top') body.scrollLeft = top.scrollLeft;
    else top.scrollLeft = body.scrollLeft;
  };

  return (
    <div>
      {/* Scrollbar sticky di atas — selalu kelihatan saat scroll ke bawah */}
      <div ref={topRef} onScroll={() => onScroll('top')}
        className="sticky-scrollx sticky top-0 z-30 overflow-x-auto overflow-y-hidden bg-[#0d1117] border-b border-white/[0.06]"
        style={{ height: 13 }}>
        <div style={{ width: w, height: 1 }} />
      </div>
      <div ref={bodyRef} onScroll={() => onScroll('body')} className="sticky-scrollx overflow-x-auto">
        {children}
      </div>
    </div>
  );
}

function AddCustomerPicker({ candidates, existingKeys, onPick, onCancel }: {
  candidates: Candidate[]; existingKeys: string[]; onPick: (c: Candidate) => void; onCancel: () => void;
}) {
  const [q, setQ] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);
  const existing = useMemo(() => new Set(existingKeys), [existingKeys]);
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    const base = candidates.filter(c => !existing.has(candKey(c)));
    const filtered = s ? base.filter(c => c.customer.toLowerCase().includes(s) || c.noWo.toLowerCase().includes(s)) : base;
    return filtered.slice(0, 200);
  }, [q, candidates, existing]);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) onCancel(); };
    document.addEventListener('pointerdown', onDoc);
    return () => document.removeEventListener('pointerdown', onDoc);
  }, [onCancel]);
  return (
    <div ref={boxRef} className="relative max-w-md">
      <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Cari customer / no WO untuk ditambahkan..."
        className="w-full bg-[#0d1117] border border-indigo-500/40 text-white text-sm rounded-lg px-3 py-2 focus:outline-none" />
      <div className="absolute z-40 mt-1 w-full max-h-80 overflow-y-auto bg-[#0d1117] border border-white/10 rounded-lg shadow-2xl shadow-black/60">
        {matches.length === 0 ? (
          <p className="px-3 py-3 text-xs text-slate-500">Tidak ada customer cocok. (Order yang masih lead/sudah selesai/batal tidak muncul.)</p>
        ) : matches.map(c => (
          <button key={candKey(c)} type="button" onMouseDown={e => { e.preventDefault(); onPick(c); }}
            className="w-full text-left px-3 py-2 hover:bg-white/[0.05] border-b border-white/[0.04] last:border-0 transition-colors">
            <p className="text-sm text-white truncate">{c.customer}</p>
            <p className="text-xs text-slate-500 truncate">{c.noWo || '—'}{c.paket ? ` · ${c.paket}` : ''} · {c.qty} pcs</p>
          </button>
        ))}
      </div>
    </div>
  );
}

function ProcCellView({ cell, locked, onSave, onSaveRange, range }: { cell: ProcCell; locked: boolean; onSave?: (tgl: string) => void; onSaveRange?: (start: string, end: string) => void; range?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState('');            // tanggal mulai (atau tunggal)
  const [valEnd, setValEnd] = useState('');      // tanggal selesai (range)
  const canEdit = (!!onSave || !!onSaveRange) && !locked; // auto columns (no save) & locked rows read-only
  // Commit HANYA saat blur / Enter, bukan tiap keystroke. Sebelumnya onChange
  // langsung setEditing(false)+onSave → ketik tahun tersimpan parsial, memicu
  // refresh (onChanged), tahun loncat ke 1902, dan field ketutup tiap ketik.
  const commitSingle = () => { setEditing(false); if (val !== (cell.tgl || '')) onSave?.(val); };
  const commitRange = () => {
    setEditing(false);
    if (val !== (cell.tgl || '') || valEnd !== (cell.tglEnd || '')) onSaveRange?.(val, valEnd);
  };
  const resetEsc = () => { setVal(cell.tgl || ''); setValEnd(cell.tglEnd || ''); setEditing(false); };
  const tglColor = cell.auto ? (cell.done ? 'text-sky-300' : 'text-slate-500') : (cell.done ? 'text-slate-200' : 'text-slate-400');
  // Teks tampilan: range → "mulai – selesai" (selesai opsional); tunggal → 1 tanggal.
  const tampil = (iso: string) => fmtShort(iso).replace(' ', '\u00A0'); // tanggal tidak pecah dua baris
  const display = range
    ? (cell.tgl ? (cell.tglEnd ? `${tampil(cell.tgl)} – ${tampil(cell.tglEnd)}` : tampil(cell.tgl)) : '')
    : (cell.tgl ? tampil(cell.tgl) : '');
  // STATUS ✅ = sudah dilaporkan di Laporan Progress. late = terlapor lewat target.
  const late = cell.done && !!cell.real && !!cell.tgl && cell.real > cell.tgl;
  return (
    <>
      <td className={`px-1.5 py-2.5 text-center text-[11px] tabular-nums border-l border-white/[0.06] ${tglColor}`}>
        {editing && canEdit ? (
          range ? (
            // Dua input: commit saat fokus keluar dari grup (bukan saat pindah antar input).
            <div className="inline-flex items-center gap-1"
              onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) commitRange(); }}>
              <input type="date" value={val} autoFocus title="Tanggal mulai"
                onChange={e => setVal(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget as HTMLInputElement).blur(); } else if (e.key === 'Escape') resetEsc(); }}
                className="bg-[#0d1117] border border-indigo-500/50 text-white text-[11px] rounded px-1 py-0.5 w-[104px] date-input" />
              <span className="text-slate-500">–</span>
              <input type="date" value={valEnd} title="Tanggal selesai"
                onChange={e => setValEnd(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget as HTMLInputElement).blur(); } else if (e.key === 'Escape') resetEsc(); }}
                className="bg-[#0d1117] border border-indigo-500/50 text-white text-[11px] rounded px-1 py-0.5 w-[104px] date-input" />
            </div>
          ) : (
            <input type="date" value={val} autoFocus
              onChange={e => setVal(e.target.value)}
              onBlur={commitSingle}
              onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                else if (e.key === 'Escape') { setVal(cell.tgl || ''); setEditing(false); }
              }}
              className="bg-[#0d1117] border border-indigo-500/50 text-white text-[11px] rounded px-1 py-0.5 w-[116px] date-input" />
          )
        ) : canEdit ? (
          <button type="button" onClick={() => { setVal(cell.tgl || ''); setValEnd(cell.tglEnd || ''); setEditing(true); }} title="Klik untuk ubah tanggal"
            className="hover:text-indigo-300 hover:underline decoration-dotted underline-offset-2 cursor-pointer">
            {display || <span className="text-slate-600">+ tgl</span>}
          </button>
        ) : (
          display || <span className="text-slate-700">·</span>
        )}
      </td>
      <td className="px-1.5 py-2.5 text-center">
        {cell.done ? (
          <svg className={`w-4 h-4 inline ${late ? 'text-amber-400' : 'text-emerald-400'}`} viewBox="0 0 20 20" fill="currentColor" aria-label="selesai">
            <title>{cell.real ? `Terlapor ${fmtShort(cell.real)}${late ? ' · lewat target' : ''}` : 'Sudah dilaporkan'}</title>
            <path fillRule="evenodd" d="M16.704 5.29a1 1 0 010 1.42l-7.5 7.5a1 1 0 01-1.42 0l-3.5-3.5a1 1 0 011.42-1.42l2.79 2.79 6.79-6.79a1 1 0 011.42 0z" clipRule="evenodd" />
          </svg>
        ) : (
          <span className="w-3.5 h-3.5 rounded border border-white/20 inline-block" aria-label="belum dilaporkan" title="Belum dilaporkan di Laporan Progress" />
        )}
      </td>
    </>
  );
}

function ThFixed({ children, className = '', rowSpan }: { children?: React.ReactNode; className?: string; rowSpan?: number }) {
  return (
    <th rowSpan={rowSpan}
      className={`text-[10px] text-slate-400 font-semibold px-3 py-2 uppercase tracking-wider align-middle bg-white/[0.02] ${className}`}>
      {children}
    </th>
  );
}
function ThSub() {
  return (
    <>
      <th className="text-[9px] text-slate-500 font-medium px-1.5 py-1.5 uppercase tracking-wider text-center border-l border-white/[0.08]">Tgl</th>
      <th className="text-[9px] text-slate-500 font-medium px-1.5 py-1.5 uppercase tracking-wider text-center">Status</th>
    </>
  );
}
