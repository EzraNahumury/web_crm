'use client';

// Finance · Laporan Barang Jadi.
// Permintaan finance: laporan BARANG JADI (selesai & siap kirim) per hari dan
// per periode. "Barang jadi" = WO yang tahap SHIPMENT-nya SELESAI.
//
// Sumber data: wo_progress (status SELESAI + completed_at) untuk stage Shipment
// × work_orders/orders/order_items (qty jersey, aksesoris dikecualikan).
// Dikelompokkan per TANGGAL selesai Shipment (WIB). Read-only.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { dbGet } from '@/lib/api-db';
import { buildAksesorisSet } from '@/lib/qty-aksesoris';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

function wibDate(value: unknown): string {
  if (!value) return '';
  const d = new Date(value as string);
  if (isNaN(d.getTime())) return String(value).slice(0, 10);
  try { return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }); } catch { return String(value).slice(0, 10); }
}
function wibTime(value: unknown): string {
  if (!value) return '';
  const d = new Date(value as string);
  if (isNaN(d.getTime())) return '';
  try { return d.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
}
function todayWIB(): string {
  try { return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }); }
  catch { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; }
}
function fmtPanjang(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${HARI[dow]}, ${d} ${BULAN[m - 1]} ${y}`;
}

interface WoInfo { id: number; no_wo: string; customer: string; qty: number; paket: string }
interface JadiItem { wo: WoInfo; date: string; time: string }
interface DayGroup { date: string; items: JadiItem[]; qty: number }

// Nama stage yang dianggap "barang jadi" (siap kirim).
const SHIPMENT_STAGE = 'shipment';

export default function LaporanBarangJadiPage() {
  const [mode, setMode] = useState<'harian' | 'periode'>('periode');
  const [date, setDate] = useState(todayWIB());
  const [from, setFrom] = useState(() => { const t = todayWIB(); return `${t.slice(0, 7)}-01`; });
  const [to, setTo] = useState(todayWIB());
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [woById, setWoById] = useState<Map<number, WoInfo>>(new Map());
  const [shipmentStageIds, setShipmentStageIds] = useState<Set<number>>(new Set());
  const [progress, setProgress] = useState<Row[]>([]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [wos, orders, items, barangCs, stages, prog] = await Promise.all([
        dbGet('work_orders'),
        dbGet('orders'),
        dbGet('order_items'),
        dbGet('barang_cs').catch(() => []),
        dbGet('production_stages'),
        dbGet('wo_progress'),
      ]);
      const aksesorisSet = buildAksesorisSet(barangCs as Row[]);
      const orderMap: Record<string, Row> = {};
      for (const o of orders as Row[]) orderMap[String(o.id)] = o;
      const itemsByOrder: Record<string, { paket: string[]; qty: number }> = {};
      for (const it of items as Row[]) {
        const key = String(it.order_id);
        if (!itemsByOrder[key]) itemsByOrder[key] = { paket: [], qty: 0 };
        if (it.paket_nama) itemsByOrder[key].paket.push(String(it.paket_nama));
        const nama = String(it.paket_nama || '').trim().toLowerCase();
        if (!aksesorisSet.has(nama)) itemsByOrder[key].qty += Number(it.qty) || 0;
      }
      const wm = new Map<number, WoInfo>();
      for (const w of wos as Row[]) {
        const ord = orderMap[String(w.order_id)];
        const oi = itemsByOrder[String(w.order_id)];
        wm.set(Number(w.id), {
          id: Number(w.id),
          no_wo: String(w.no_wo || ''),
          customer: String(ord?.customer_nama || w.customer_nama || '-'),
          qty: oi ? oi.qty : (Number(w.jumlah) || 0),
          paket: oi ? oi.paket.join(', ') : String(w.paket || '-'),
        });
      }
      setWoById(wm);
      const ship = new Set<number>();
      for (const s of stages as Row[]) {
        if (String(s.nama || '').trim().toLowerCase() === SHIPMENT_STAGE) ship.add(Number(s.id));
      }
      setShipmentStageIds(ship);
      setProgress(prog as Row[]);
    } catch { setWoById(new Map()); setShipmentStageIds(new Set()); setProgress([]); }
    setLoading(false);
  }, []);
  useEffect(() => { fetchData(); }, [fetchData]);

  const matchDate = useCallback((iso: string): boolean => {
    if (!iso) return false;
    if (mode === 'harian') return iso === date;
    if (from && iso < from) return false;
    if (to && iso > to) return false;
    return true;
  }, [mode, date, from, to]);

  // Barang jadi = WO yang stage Shipment-nya SELESAI pada rentang terpilih,
  // dikelompokkan per tanggal selesai. Satu WO dihitung sekali per hari.
  const days = useMemo<DayGroup[]>(() => {
    const byDate = new Map<string, Map<number, JadiItem>>();
    for (const p of progress) {
      if (String(p.status || '').toUpperCase() !== 'SELESAI') continue;
      if (!shipmentStageIds.has(Number(p.stage_id))) continue;
      const d = wibDate(p.completed_at);
      if (!matchDate(d)) continue;
      const wo = woById.get(Number(p.work_order_id));
      if (!wo) continue;
      if (!byDate.has(d)) byDate.set(d, new Map());
      const dayMap = byDate.get(d)!;
      if (!dayMap.has(wo.id)) dayMap.set(wo.id, { wo, date: d, time: wibTime(p.completed_at) });
    }
    const out: DayGroup[] = Array.from(byDate.entries()).map(([d, m]) => {
      const items = Array.from(m.values()).sort((a, b) => a.time.localeCompare(b.time) || a.wo.no_wo.localeCompare(b.wo.no_wo));
      return { date: d, items, qty: items.reduce((s, it) => s + it.wo.qty, 0) };
    });
    out.sort((a, b) => a.date.localeCompare(b.date));
    return out;
  }, [progress, shipmentStageIds, woById, matchDate]);

  const filteredDays = useMemo<DayGroup[]>(() => {
    const q = search.trim().toLowerCase();
    if (!q) return days;
    return days
      .map(g => {
        const items = g.items.filter(it =>
          it.wo.no_wo.toLowerCase().includes(q)
          || it.wo.customer.toLowerCase().includes(q)
          || it.wo.paket.toLowerCase().includes(q));
        return { date: g.date, items, qty: items.reduce((s, it) => s + it.wo.qty, 0) };
      })
      .filter(g => g.items.length > 0);
  }, [days, search]);

  const totalWo = filteredDays.reduce((s, g) => s + g.items.length, 0);
  const totalQty = filteredDays.reduce((s, g) => s + g.qty, 0);
  const periodeLabel = mode === 'harian' ? fmtPanjang(date) : `${fmtPanjang(from)} — ${fmtPanjang(to)}`;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-br from-teal-500/[0.14] via-emerald-500/[0.05] to-transparent p-5 sm:p-6">
        <div aria-hidden className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-teal-500/10 blur-3xl pointer-events-none" />
        <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-teal-500/25 to-teal-500/5 border border-teal-500/25 grid place-items-center shrink-0">
              <svg className="w-5 h-5 text-teal-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}><path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">Laporan Barang Jadi</h1>
              <p className="text-[13px] text-slate-300 mt-0.5">WO yang sudah <span className="text-white font-medium">selesai Shipment</span> (siap kirim) · {periodeLabel}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0d1117] border border-white/[0.06]">
              {([{ k: 'harian' as const, l: 'Harian' }, { k: 'periode' as const, l: 'Periode' }]).map(b => (
                <button key={b.k} onClick={() => setMode(b.k)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${mode === b.k ? 'bg-teal-600 text-white' : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'}`}>{b.l}</button>
              ))}
            </div>
            {mode === 'harian' ? (
              <input type="date" value={date} onChange={e => setDate(e.target.value)}
                className="bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-teal-500/40 date-input" />
            ) : (
              <div className="flex items-center gap-1.5">
                <input type="date" value={from} onChange={e => setFrom(e.target.value)}
                  className="bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-teal-500/40 date-input" />
                <span className="text-slate-500 text-xs">s/d</span>
                <input type="date" value={to} onChange={e => setTo(e.target.value)}
                  className="bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-teal-500/40 date-input" />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Ringkasan */}
      <div className="grid grid-cols-2 gap-4">
        <div className="rounded-xl bg-[#111827] border border-white/[0.06] p-5">
          <p className="text-xs text-slate-500">Total WO Barang Jadi</p>
          <p className="text-2xl font-bold text-white mt-1 tabular-nums">{totalWo.toLocaleString('id-ID')}</p>
        </div>
        <div className="rounded-xl bg-[#111827] border border-white/[0.06] p-5">
          <p className="text-xs text-slate-500">Total Qty (pcs)</p>
          <p className="text-2xl font-bold text-emerald-400 mt-1 tabular-nums">{totalQty.toLocaleString('id-ID')}</p>
        </div>
      </div>

      <div className="relative">
        <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" /></svg>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari WO, customer, paket..."
          className="w-full bg-white/[0.03] border border-white/10 text-white text-sm rounded-lg pl-9 pr-3 py-2.5 focus:outline-none focus:border-teal-500/40" />
      </div>

      {loading ? (
        <div className="h-40 grid place-items-center"><div className="w-8 h-8 rounded-full border-2 border-teal-500/20 border-t-teal-400 animate-spin" /></div>
      ) : filteredDays.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 py-16 text-center">
          <p className="text-sm text-slate-400">Belum ada barang jadi (selesai Shipment) di periode ini.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredDays.map(g => (
            <div key={g.date} className="rounded-xl bg-[#111827] border border-white/[0.06] overflow-hidden">
              <div className="px-5 py-3 border-b border-white/[0.06] bg-teal-500/[0.06] flex items-center justify-between flex-wrap gap-2">
                <h2 className="text-sm font-bold text-teal-300">{fmtPanjang(g.date)}</h2>
                <span className="text-xs text-slate-300">{g.items.length} WO · <span className="text-emerald-300 font-semibold">{g.qty.toLocaleString('id-ID')} pcs</span></span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[560px]">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[11px] text-slate-500 uppercase tracking-wider">
                      <th className="text-left px-4 py-2.5 w-10">#</th>
                      <th className="text-left px-4 py-2.5">Customer</th>
                      <th className="text-left px-4 py-2.5">Paket</th>
                      <th className="text-left px-4 py-2.5 w-24">No. WO</th>
                      <th className="text-right px-4 py-2.5 w-16">Qty</th>
                      <th className="text-right px-4 py-2.5 w-16">Jam</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.items.map((it, i) => (
                      <tr key={it.wo.id} className="border-b border-white/[0.04] hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 text-slate-500 tabular-nums">{i + 1}</td>
                        <td className="px-4 py-2.5 text-white font-medium">{it.wo.customer}</td>
                        <td className="px-4 py-2.5 text-slate-300">{it.wo.paket}</td>
                        <td className="px-4 py-2.5 text-slate-400 tabular-nums">{it.wo.no_wo}</td>
                        <td className="px-4 py-2.5 text-right text-emerald-400 font-semibold tabular-nums">{it.wo.qty.toLocaleString('id-ID')}</td>
                        <td className="px-4 py-2.5 text-right text-slate-500 tabular-nums">{it.time}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-white/[0.02] font-semibold">
                      <td className="px-4 py-2.5" colSpan={4}><span className="text-xs text-slate-400 uppercase tracking-wider">Total {fmtPanjang(g.date).split(',')[0]}</span></td>
                      <td className="px-4 py-2.5 text-right text-emerald-400 tabular-nums">{g.qty.toLocaleString('id-ID')}</td>
                      <td className="px-4 py-2.5" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
