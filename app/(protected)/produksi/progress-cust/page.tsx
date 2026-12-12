'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { dbGet } from '@/lib/api-db';

type Row = Record<string, any>;

const rupiah = (v: number) => `Rp ${Number(v || 0).toLocaleString('id-ID')}`;
const fmtDate = (d: string) => {
  if (!d) return '—';
  const [y, m, dd] = String(d).slice(0, 10).split('-');
  if (!y || !m || !dd) return String(d).slice(0, 10);
  const B = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${Number(dd)} ${B[Number(m) - 1]} ${y}`;
};
const todayISO = new Date().toISOString().slice(0, 10);
const daysBetween = (fromISO: string, toISO: string) => {
  const p = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1).getTime(); };
  if (!fromISO || !toISO) return 0;
  return Math.round((p(toISO) - p(fromISO)) / 86400000);
};

// Milestone visual (konvexa stage-icon row). Tiap milestone diwakili 1 stage
// representatif; "done" kalau wo_progress stage itu SELESAI.
type Milestone = { key: string; label: string; rep: string; group: string[]; icon: React.ReactNode };
const ICON = (d: string) => (<svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.7}><path strokeLinecap="round" strokeLinejoin="round" d={d} /></svg>);
const MILESTONES: Milestone[] = [
  { key: 'layout', label: 'Layout', rep: 'Approval Layout', group: ['Printing Layout', 'Approval Layout'], icon: ICON('M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15') },
  { key: 'print', label: 'Printing', rep: 'Printing Process', group: ['Printing Process'], icon: ICON('M6.72 13.829c-.24.03-.48.062-.72.096m.72-.096a42.415 42.415 0 0110.56 0m-10.56 0L6.34 18m10.94-4.171c.24.03.48.062.72.096m-.72-.096L17.66 18m0 0l.229 2.523a1.125 1.125 0 01-1.12 1.227H7.231c-.662 0-1.18-.568-1.12-1.227L6.34 18m11.318 0h1.091A2.25 2.25 0 0021 15.75V9.456c0-1.081-.768-2.015-1.837-2.175a48.055 48.055 0 00-1.913-.247M6.34 18H5.25A2.25 2.25 0 013 15.75V9.456c0-1.081.768-2.015 1.837-2.175a48.041 48.041 0 011.913-.247m10.5 0a48.536 48.536 0 00-10.5 0m10.5 0V3.375c0-.621-.504-1.125-1.125-1.125h-8.25c-.621 0-1.125.504-1.125 1.125v3.659M18 10.5h.008v.008H18V10.5z') },
  { key: 'press', label: 'Press', rep: 'Sublim Press', group: ['Sublim Press'], icon: ICON('M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25') },
  { key: 'cutting', label: 'Cutting', rep: 'Fabric Cutting', group: ['Fabric Cutting', 'QC Panel Process'], icon: ICON('M7.848 8.25l1.536.887M7.848 8.25a3 3 0 11-5.196-3 3 3 0 015.196 3zm1.536.887a2.165 2.165 0 011.083 1.839c.005.351.054.695.14 1.024M9.384 9.137l10.962 6.329M12.964 11.4l2.925-5.063m-7.19 15.27a2.998 2.998 0 11-5.196-3 2.998 2.998 0 015.196 3z') },
  { key: 'jahit', label: 'Jahit', rep: 'Sewing', group: ['Sewing', 'QC Jersey', 'Steam Jersey'], icon: ICON('M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z') },
  { key: 'finishing', label: 'Finishing', rep: 'Barang Jadi - Siap Kirim', group: ['Finishing', 'QC Final', 'Packing', 'Barang Jadi - Siap Kirim'], icon: ICON('M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9') },
  { key: 'kirim', label: 'Kirim', rep: 'Shipment', group: ['Shipment'], icon: ICON('M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-6.75') },
];

const PAGE_SIZES = [10, 25, 50];

export default function ProgressCustPage() {
  const [wos, setWos] = useState<Row[]>([]);
  const [orders, setOrders] = useState<Row[]>([]);
  const [stages, setStages] = useState<Row[]>([]);
  const [progress, setProgress] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [w, o, s, p] = await Promise.all([
          dbGet('work_orders').catch(() => []),
          dbGet('orders').catch(() => []),
          dbGet('production_stages').catch(() => []),
          dbGet('wo_progress').catch(() => []),
        ]);
        if (cancelled) return;
        setWos(w as Row[]); setOrders(o as Row[]); setStages(s as Row[]); setProgress(p as Row[]);
        setError('');
      } catch (e) { if (!cancelled) setError(String(e)); }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, []);

  const stageById = useMemo(() => {
    const m = new Map<number, string>();
    for (const s of stages) m.set(Number(s.id), String(s.nama));
    return m;
  }, [stages]);
  const stageIdByName = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of stages) m.set(String(s.nama), Number(s.id));
    return m;
  }, [stages]);
  const ordersById = useMemo(() => {
    const m = new Map<number, Row>();
    for (const o of orders) m.set(Number(o.id), o);
    return m;
  }, [orders]);
  // wo_progress: work_order_id -> (stage_id -> status)
  const progByWo = useMemo(() => {
    const m = new Map<number, Map<number, string>>();
    for (const p of progress) {
      const wid = Number(p.work_order_id);
      if (!m.has(wid)) m.set(wid, new Map());
      m.get(wid)!.set(Number(p.stage_id), String(p.status || '').toUpperCase());
    }
    return m;
  }, [progress]);

  const picFromJobTicket = (o: Row | undefined): string => {
    if (!o?.job_ticket_json) return '';
    try { const j = typeof o.job_ticket_json === 'string' ? JSON.parse(o.job_ticket_json) : o.job_ticket_json; return String(j?.picCs || j?.pic_cs || '').trim(); }
    catch { return ''; }
  };

  const rows = useMemo(() => {
    const shipmentId = stageIdByName.get('Shipment');
    const list = wos.map(w => {
      const wid = Number(w.id);
      const prog = progByWo.get(wid) || new Map<number, string>();
      const ord = ordersById.get(Number(w.order_id));
      const curName = stageById.get(Number(w.current_stage_id)) || '';
      const curMilestone = MILESTONES.find(ms => ms.group.includes(curName))?.key || '';
      const shipmentDone = shipmentId != null && prog.get(shipmentId) === 'SELESAI';
      const steps = MILESTONES.map(ms => {
        const repId = stageIdByName.get(ms.rep);
        const done = repId != null && prog.get(repId) === 'SELESAI';
        const current = !done && (ms.key === curMilestone);
        return { ...ms, done, current };
      });
      const deadline = String(w.deadline || '').slice(0, 10);
      const kurang = Number(ord?.kekurangan ?? 0);
      const sales = picFromJobTicket(ord) || String(ord?.reseller_nama || '').trim();
      const paketStr = String(w.paket || ord?.pilihan_paket || '').toLowerCase();
      const prioritas = paketStr.includes('prioritas') || paketStr.includes('express');
      return {
        id: wid,
        no_wo: String(w.no_wo || ''),
        no_order: String(ord?.no_order || ''),
        customer: String(w.customer_nama || ord?.customer_nama || ''),
        phone: String(ord?.customer_phone || ''),
        paket: String(w.paket || ''),
        jumlah: Number(w.jumlah || 0),
        sales,
        dibuat: String(ord?.tanggal_order || w.created_at || '').slice(0, 10),
        deadline,
        keterangan: String(ord?.keterlambatan_reason || '').trim(),
        kurang,
        status: String(w.status || '').toUpperCase(),
        shipmentDone,
        prioritas,
        steps,
      };
    });
    // Sembunyikan WO yang Shipment-nya SELESAI (pindah ke Riwayat Produksi).
    return list.filter(r => !r.shipmentDone).sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
  }, [wos, ordersById, progByWo, stageById, stageIdByName]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r =>
      r.customer.toLowerCase().includes(q) || r.no_wo.toLowerCase().includes(q)
      || r.no_order.toLowerCase().includes(q) || r.paket.toLowerCase().includes(q)
      || r.sales.toLowerCase().includes(q));
  }, [rows, search]);

  useEffect(() => { setPage(1); }, [search, pageSize]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const waLink = (phone: string) => {
    const d = phone.replace(/[^0-9]/g, '');
    if (!d) return '';
    return `https://wa.me/${d.startsWith('0') ? '62' + d.slice(1) : d}`;
  };

  function statusChip(r: typeof rows[number]) {
    if (!r.deadline) return <Chip bg="#F1F5F9" text="#64748B">—</Chip>;
    const dl = daysBetween(todayISO, r.deadline);
    if (dl < 0) return <Chip bg="#FEE2E2" text="#B91C1C">Telat {Math.abs(dl)} hari</Chip>;
    if (dl === 0) return <Chip bg="#FFEDD5" text="#C2410C">Hari ini</Chip>;
    if (dl <= 5) return <Chip bg="#FEF9C3" text="#A16207">{dl} hari lagi</Chip>;
    return <Chip bg="#DCFCE7" text="#15803D">{dl} hari lagi</Chip>;
  }

  return (
    <div className="kvx-surface rounded-2xl bg-[#F5F6F8] border border-slate-200/70 p-4 sm:p-6 min-h-[70vh]">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
        <div>
          <h1 className="text-[22px] font-extrabold text-slate-800 tracking-tight">Progress Produksi Cust</h1>
          <p className="text-[13px] text-slate-500 mt-0.5">
            {loading ? 'Memuat…' : <>Progress produksi per customer · <strong className="text-slate-700">{rows.length}</strong> WO aktif. Klik icon tahap untuk lihat status.</>}
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
          </svg>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari customer, WO, paket, sales…"
            className="w-full pl-9 pr-3 h-[42px] rounded-xl bg-white border border-slate-200 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100" />
        </div>
      </div>

      {error && <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-600 mb-4">{error}</div>}

      {/* Card */}
      <div className="rounded-2xl bg-white border border-slate-200/80 overflow-hidden shadow-[0_1px_3px_rgba(16,24,40,0.04)]">
        <div className="overflow-x-auto">
          <table className="w-full text-sm" style={{ minWidth: 1200 }}>
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200/80 text-[11px] text-slate-400 font-semibold uppercase tracking-wider">
                <th className="text-left px-4 py-3">No</th>
                <th className="text-left px-4 py-3">Desain</th>
                <th className="text-left px-4 py-3">Pelanggan</th>
                <th className="text-left px-4 py-3 whitespace-nowrap">Dibuat</th>
                <th className="text-left px-4 py-3 whitespace-nowrap">Target Selesai</th>
                <th className="text-right px-4 py-3 whitespace-nowrap">Kurang Bayar</th>
                <th className="text-center px-4 py-3">Status</th>
                <th className="text-center px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-b border-slate-100"><td colSpan={8} className="px-4 py-5"><div className="h-8 bg-slate-100 rounded animate-pulse" /></td></tr>
                ))
              ) : pageRows.length === 0 ? (
                <tr><td colSpan={8} className="py-16 text-center text-sm text-slate-400">{search ? 'Tidak ada hasil.' : 'Tidak ada WO dalam produksi.'}</td></tr>
              ) : (
                pageRows.map((r, idx) => {
                  const wa = waLink(r.phone);
                  return (
                    <tr key={r.id} className={`border-b border-slate-100 last:border-0 hover:bg-slate-50/60 transition-colors align-top ${r.prioritas ? 'bg-orange-50/40' : ''}`}>
                      <td className="px-4 py-4 text-slate-400 font-medium">{(safePage - 1) * pageSize + idx + 1}</td>
                      {/* Desain thumbnail */}
                      <td className="px-4 py-4">
                        <div className="w-14 h-14 rounded-lg bg-slate-100 border border-slate-200 grid place-items-center text-[10px] text-slate-400 text-center leading-tight">Belum ada gambar</div>
                      </td>
                      {/* Pelanggan + progress */}
                      <td className="px-4 py-4 min-w-[360px]">
                        <div className="flex items-center gap-2 flex-wrap">
                          {r.prioritas && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-red-500 text-white">PRIORITAS</span>}
                          <span className="font-bold text-orange-600">{r.paket || r.customer}</span>
                        </div>
                        {r.no_order && <div className="text-[12px] font-semibold text-slate-700 mt-0.5">{r.no_order}</div>}
                        <div className="text-[13px] text-slate-700">{r.customer || '—'}
                          {r.phone && <span className="text-slate-400"> · {r.phone}</span>}
                        </div>
                        <div className="text-[11px] text-slate-400">{r.no_wo}{r.sales && <> · Sales: {r.sales}</>}{r.jumlah ? <> · {r.jumlah} pcs</> : null}</div>
                        {/* Stage icon row */}
                        <div className="flex items-center gap-0 mt-2">
                          {r.steps.map((st, i) => (
                            <div key={st.key} className="flex items-center">
                              <div
                                title={`${st.label}: ${st.done ? 'Selesai' : st.current ? 'Sedang dikerjakan' : 'Belum'}`}
                                className={`w-8 h-8 rounded-lg grid place-items-center transition-colors ${
                                  st.done ? 'bg-orange-500 text-white' : st.current ? 'bg-orange-100 text-orange-600 ring-2 ring-orange-400' : 'bg-slate-100 text-slate-300'
                                }`}>
                                {st.icon}
                              </div>
                              {i < r.steps.length - 1 && <div className={`w-3 h-[2px] ${st.done ? 'bg-orange-400' : 'bg-slate-200'}`} />}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-4 text-slate-600 whitespace-nowrap">{fmtDate(r.dibuat)}</td>
                      <td className="px-4 py-4 text-slate-600 whitespace-nowrap">{fmtDate(r.deadline)}</td>
                      <td className="px-4 py-4 text-right whitespace-nowrap">
                        {r.kurang > 0 ? <span className="font-semibold text-rose-600">{rupiah(r.kurang)}</span> : <span className="text-slate-400">Lunas</span>}
                      </td>
                      <td className="px-4 py-4 text-center whitespace-nowrap">{statusChip(r)}</td>
                      <td className="px-4 py-4 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1.5">
                          <Link href="/produksi" className="px-3 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold transition-colors">Proses</Link>
                          {wa && <a href={wa} target="_blank" rel="noopener noreferrer" title="WhatsApp customer" className="w-8 h-8 grid place-items-center rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-colors">
                            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163a11.867 11.867 0 01-1.587-5.945C.16 5.335 5.495 0 12.05 0a11.817 11.817 0 018.413 3.488 11.824 11.824 0 013.48 8.414c-.003 6.557-5.338 11.892-11.893 11.892a11.9 11.9 0 01-5.688-1.448L.057 24z" /></svg>
                          </a>}
                        </div>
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
          <div className="flex items-center justify-between flex-wrap gap-3 px-4 sm:px-5 py-3.5 border-t border-slate-200/80 bg-slate-50/40">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>Tampilkan</span>
              <select value={pageSize} onChange={e => setPageSize(Number(e.target.value))} className="rounded-lg bg-white border border-slate-200 px-2 py-1 text-slate-700 focus:outline-none focus:border-orange-400">
                {PAGE_SIZES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <span>baris · {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} dari {filtered.length}</span>
            </div>
            {totalPages > 1 && (
              <div className="flex items-center gap-1">
                <PageBtn disabled={safePage <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>‹</PageBtn>
                <span className="px-2 text-xs text-slate-500">Hal {safePage}/{totalPages}</span>
                <PageBtn disabled={safePage >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>›</PageBtn>
              </div>
            )}
          </div>
        )}
      </div>

      <p className="text-[11px] text-slate-400 mt-3 px-1">
        Icon tahap menandai progress tiap WO (oranye = selesai, bergaris = sedang dikerjakan, abu = belum). Tahap diselesaikan di menu Produksi. WO yang semua tahap selesai (sudah dikirim) pindah ke History Produksi.
      </p>
    </div>
  );
}

function Chip({ children, bg, text }: { children: React.ReactNode; bg: string; text: string }) {
  return <span className="inline-block px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap" style={{ background: bg, color: text }}>{children}</span>;
}
function PageBtn({ children, onClick, disabled }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean }) {
  return <button onClick={onClick} disabled={disabled} className="min-w-[34px] h-[34px] px-2 rounded-lg text-sm font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent transition-colors">{children}</button>;
}
