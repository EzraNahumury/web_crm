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

// Milestone visual (stage-icon row). SATU milestone = SATU stage produksi nyata
// (urut sesuai PROD_STAGES_ORDER di lib/advance-stage.ts). "Revisi" tidak
// ditampilkan (loop kondisional, bukan tahap maju).
// done = wo_progress stage itu SELESAI; current = current_stage_id WO = stage itu.
type Milestone = { key: string; label: string; stage: string; icon: React.ReactNode };
const ICON = (d: string) => (<svg className="w-[16px] h-[16px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.7}><path strokeLinecap="round" strokeLinejoin="round" d={d} /></svg>);

// Icon per fase (dipakai ulang antar stage sejenis — mis. semua QC = kaca pembesar).
const I_CLOCK = 'M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z';
const I_DOC = 'M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z';
const I_CHECK = 'M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z';
const I_PENCIL = 'M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0115.75 21H5.25A2.25 2.25 0 013 18.75V8.25A2.25 2.25 0 015.25 6H10';
const I_PATTERN = 'M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z';
const I_CLIP = 'M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25z';
const I_LAYOUT = 'M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15';
const I_PRINT = 'M6.72 13.829c-.24.03-.48.062-.72.096m.72-.096a42.415 42.415 0 0110.56 0m-10.56 0L6.34 18m10.94-4.171c.24.03.48.062.72.096m-.72-.096L17.66 18m0 0l.229 2.523a1.125 1.125 0 01-1.12 1.227H7.231c-.662 0-1.18-.568-1.12-1.227L6.34 18m11.318 0h1.091A2.25 2.25 0 0021 15.75V9.456c0-1.081-.768-2.015-1.837-2.175a48.055 48.055 0 00-1.913-.247M6.34 18H5.25A2.25 2.25 0 013 15.75V9.456c0-1.081.768-2.015 1.837-2.175a48.041 48.041 0 011.913-.247m10.5 0a48.536 48.536 0 00-10.5 0m10.5 0V3.375c0-.621-.504-1.125-1.125-1.125h-8.25c-.621 0-1.125.504-1.125 1.125v3.659M18 10.5h.008v.008H18V10.5z';
const I_PRESS = 'M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25';
const I_SCISSORS = 'M7.848 8.25l1.536.887M7.848 8.25a3 3 0 11-5.196-3 3 3 0 015.196 3zm1.536.887a2.165 2.165 0 011.083 1.839c.005.351.054.695.14 1.024M9.384 9.137l10.962 6.329M12.964 11.4l2.925-5.063m-7.19 15.27a2.998 2.998 0 11-5.196-3 2.998 2.998 0 015.196 3z';
const I_MAGNIFY = 'M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z';
const I_SEW = 'M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z';
const I_STEAM = 'M2.25 15a4.5 4.5 0 004.5 4.5H18a3.75 3.75 0 001.332-7.257 3 3 0 00-3.758-3.848 5.25 5.25 0 00-10.233 2.33A4.502 4.502 0 002.25 15z';
const I_SPARKLES = 'M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456z';
const I_BOX = 'M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z';
const I_CUBE = 'M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9';
const I_TRUCK = 'M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-6.75';

const MILESTONES: Milestone[] = [
  { key: 'waiting', label: 'Waiting List', stage: 'Waiting List', icon: ICON(I_CLOCK) },
  { key: 'proofing', label: 'Proofing', stage: 'Proofing', icon: ICON(I_DOC) },
  { key: 'appr-proof', label: 'Approval Proofing', stage: 'Approval Proofing', icon: ICON(I_CHECK) },
  { key: 'appr-design', label: 'Approval Design', stage: 'Approval Design', icon: ICON(I_PENCIL) },
  { key: 'appr-pattern', label: 'Approval Pattern', stage: 'Approval Pattern', icon: ICON(I_PATTERN) },
  { key: 'appr-wo', label: 'Approval WO', stage: 'Approval WO', icon: ICON(I_CLIP) },
  { key: 'print-layout', label: 'Printing Layout', stage: 'Printing Layout', icon: ICON(I_LAYOUT) },
  { key: 'appr-layout', label: 'Approval Layout', stage: 'Approval Layout', icon: ICON(I_CHECK) },
  { key: 'print', label: 'Printing Process', stage: 'Printing Process', icon: ICON(I_PRINT) },
  { key: 'press', label: 'Sublim Press', stage: 'Sublim Press', icon: ICON(I_PRESS) },
  { key: 'cutting', label: 'Fabric Cutting', stage: 'Fabric Cutting', icon: ICON(I_SCISSORS) },
  { key: 'qc-panel', label: 'QC Panel Process', stage: 'QC Panel Process', icon: ICON(I_MAGNIFY) },
  { key: 'sewing', label: 'Sewing (Jahit)', stage: 'Sewing', icon: ICON(I_SEW) },
  { key: 'qc-jersey', label: 'QC Jersey', stage: 'QC Jersey', icon: ICON(I_MAGNIFY) },
  { key: 'steam', label: 'Steam Jersey', stage: 'Steam Jersey', icon: ICON(I_STEAM) },
  { key: 'finishing', label: 'Finishing', stage: 'Finishing', icon: ICON(I_SPARKLES) },
  { key: 'qc-final', label: 'QC Final', stage: 'QC Final', icon: ICON(I_MAGNIFY) },
  { key: 'packing', label: 'Packing', stage: 'Packing', icon: ICON(I_BOX) },
  { key: 'barang-jadi', label: 'Barang Jadi - Siap Kirim', stage: 'Barang Jadi - Siap Kirim', icon: ICON(I_CUBE) },
  { key: 'kirim', label: 'Shipment', stage: 'Shipment', icon: ICON(I_TRUCK) },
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
  // Cache gambar desain per WO (wo_spesifikasi.dokumen_desain), di-load lazy
  // hanya untuk baris di halaman aktif — base64 besar, tak mungkin load 726 WO.
  const [desainByWo, setDesainByWo] = useState<Map<number, string>>(new Map());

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
      const shipmentDone = shipmentId != null && prog.get(shipmentId) === 'SELESAI';
      // Monotonic: mustahil tahap N selesai tapi tahap N-1 belum. Jadi sebuah
      // tahap dianggap SELESAI kalau tahap itu SELESAI, ATAU ada tahap SESUDAHNYA
      // yang SELESAI, ATAU WO sudah di tahap lebih dalam (current_stage
      // melewatinya). Hilangkan tampilan "loncat" (depan kosong, belakang isi).
      const curIdx = MILESTONES.findIndex(ms => ms.stage === curName);
      let maxDoneIdx = -1;
      MILESTONES.forEach((ms, i) => {
        const sid = stageIdByName.get(ms.stage);
        if (sid != null && prog.get(sid) === 'SELESAI') maxDoneIdx = i;
      });
      const steps = MILESTONES.map((ms, i) => {
        const done = i <= maxDoneIdx || (curIdx > 0 && i < curIdx);
        const current = !done && i === curIdx;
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

  // Lazy-load gambar desain untuk baris halaman aktif saja.
  const pageWoKey = pageRows.map(r => r.id).join(',');
  useEffect(() => {
    const ids = pageWoKey ? pageWoKey.split(',').map(Number) : [];
    const missing = ids.filter(id => id && !desainByWo.has(id));
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      const entries = await Promise.all(missing.map(async id => {
        try {
          const specs = await dbGet<Row>('wo_spesifikasi', undefined, { work_order_id: id });
          const withImg = specs.find(s => String(s.dokumen_desain || '').trim());
          return [id, withImg ? String(withImg.dokumen_desain) : ''] as [number, string];
        } catch { return [id, ''] as [number, string]; }
      }));
      if (cancelled) return;
      setDesainByWo(prev => { const m = new Map(prev); for (const [id, img] of entries) m.set(id, img); return m; });
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageWoKey]);

  const waLink = (phone: string) => {
    const d = phone.replace(/[^0-9]/g, '');
    if (!d) return '';
    return `https://wa.me/${d.startsWith('0') ? '62' + d.slice(1) : d}`;
  };

  function statusChip(r: typeof rows[number]) {
    const NEUTRAL = 'bg-[var(--hover)] text-[var(--text-muted)]';
    const DANGER = 'bg-[var(--danger-soft)] text-[var(--danger)]';
    const WARNING = 'bg-[var(--warning-soft)] text-[var(--warning)]';
    const SUCCESS = 'bg-[var(--success-soft)] text-[var(--success)]';
    if (!r.deadline) return <Chip cls={NEUTRAL}>—</Chip>;
    const dl = daysBetween(todayISO, r.deadline);
    if (dl < 0) return <Chip cls={DANGER}>Telat {Math.abs(dl)} hari</Chip>;
    if (dl === 0) return <Chip cls={WARNING}>Hari ini</Chip>;
    if (dl <= 5) return <Chip cls={WARNING}>{dl} hari lagi</Chip>;
    return <Chip cls={SUCCESS}>{dl} hari lagi</Chip>;
  }

  return (
    <div className="min-h-[70vh]">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
        <div>
          <h1 className="text-xl font-bold text-[var(--text)] tracking-tight">Progress Produksi Cust</h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-0.5">
            {loading ? 'Memuat…' : <>Progress produksi per customer · <strong className="text-[var(--text)]">{rows.length}</strong> WO aktif. Klik icon tahap untuk lihat status.</>}
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
          </svg>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari customer, WO, paket, sales…"
            className="w-full pl-9 pr-3 h-[42px] rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] text-sm text-[var(--text)] placeholder:text-[var(--text-subtle)] focus:outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)]" />
        </div>
      </div>

      {error && <div className="rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/30 p-4 text-sm text-[var(--danger)] mb-4">{error}</div>}

      {/* Card */}
      <div className="rounded-xl bg-[var(--surface-1)] border border-[var(--border)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm" style={{ minWidth: 1200 }}>
            <thead>
              <tr className="bg-[var(--surface-2)] border-b border-[var(--border)] text-[11px] text-[var(--text-subtle)] font-semibold uppercase tracking-wider">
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
                  <tr key={i} className="border-b border-[var(--border-soft)]"><td colSpan={8} className="px-4 py-5"><div className="h-8 bg-[var(--hover)] rounded animate-pulse" /></td></tr>
                ))
              ) : pageRows.length === 0 ? (
                <tr><td colSpan={8} className="py-16 text-center text-sm text-[var(--text-subtle)]">{search ? 'Tidak ada hasil.' : 'Tidak ada WO dalam produksi.'}</td></tr>
              ) : (
                pageRows.map((r, idx) => {
                  const wa = waLink(r.phone);
                  return (
                    <tr key={r.id} className={`border-b border-[var(--border-soft)] last:border-0 hover:bg-[var(--hover)] transition-colors align-top ${r.prioritas ? 'bg-[var(--warning-soft)]' : ''}`}>
                      <td className="px-4 py-4 text-[var(--text-subtle)] font-medium">{(safePage - 1) * pageSize + idx + 1}</td>
                      {/* Desain thumbnail — gambar desain WO; klik → detail WO */}
                      <td className="px-4 py-4">
                        <Link href={`/work-orders/${r.id}`} title="Buka detail Work Order"
                          className="block w-14 h-14 rounded-lg overflow-hidden border border-[var(--border)] bg-[var(--surface-inset)] hover:ring-2 hover:ring-[var(--accent)] transition-all">
                          {desainByWo.get(r.id)
                            ? <img src={desainByWo.get(r.id)} alt="Desain WO" className="w-full h-full object-cover" />
                            : <span className="w-full h-full grid place-items-center text-[10px] text-[var(--text-subtle)] text-center leading-tight px-1">
                                {desainByWo.has(r.id) ? 'Belum ada gambar' : '…'}
                              </span>}
                        </Link>
                      </td>
                      {/* Pelanggan + progress */}
                      <td className="px-4 py-4 min-w-[360px]">
                        <div className="flex items-center gap-2 flex-wrap">
                          {r.prioritas && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-[var(--danger)] text-white">PRIORITAS</span>}
                          <span className="font-bold text-[var(--accent)]">{r.paket || r.customer}</span>
                        </div>
                        {r.no_order && <div className="text-[12px] font-semibold text-[var(--text)] mt-0.5">{r.no_order}</div>}
                        <div className="text-[13px] text-[var(--text)]">{r.customer || '—'}
                          {r.phone && <span className="text-[var(--text-subtle)]"> · {r.phone}</span>}
                        </div>
                        <div className="text-[11px] text-[var(--text-subtle)]">{r.no_wo}{r.sales && <> · Sales: {r.sales}</>}{r.jumlah ? <> · {r.jumlah} pcs</> : null}</div>
                        {/* Stage icon row — 1 icon per tahap produksi (20 tahap) */}
                        <div className="flex items-center gap-1.5 mt-2 mb-1">
                          <span className="text-[10px] font-semibold text-[var(--text-subtle)]">
                            {r.steps.filter(s => s.done).length}/{r.steps.length} tahap
                          </span>
                          <div className="flex-1 h-1 rounded-full bg-[var(--hover)] overflow-hidden min-w-[60px] max-w-[180px]">
                            <div className="h-full bg-[var(--accent)] rounded-full transition-all" style={{ width: `${(r.steps.filter(s => s.done).length / r.steps.length) * 100}%` }} />
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1 max-w-[560px]">
                          {r.steps.map(st => (
                            <div
                              key={st.key}
                              title={`${st.label}: ${st.done ? 'Selesai' : st.current ? 'Sedang dikerjakan' : 'Belum'}`}
                              className={`w-7 h-7 rounded-md grid place-items-center transition-colors ${
                                st.done ? 'bg-[var(--accent)] text-white' : st.current ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-2 ring-[var(--accent)]' : 'bg-[var(--hover)] text-[var(--text-subtle)]'
                              }`}>
                              {st.icon}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-4 text-[var(--text-muted)] whitespace-nowrap">{fmtDate(r.dibuat)}</td>
                      <td className="px-4 py-4 text-[var(--text-muted)] whitespace-nowrap">{fmtDate(r.deadline)}</td>
                      <td className="px-4 py-4 text-right whitespace-nowrap">
                        {r.kurang > 0 ? <span className="font-semibold text-[var(--danger)]">{rupiah(r.kurang)}</span> : <span className="text-[var(--text-subtle)]">Lunas</span>}
                      </td>
                      <td className="px-4 py-4 text-center whitespace-nowrap">{statusChip(r)}</td>
                      <td className="px-4 py-4 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1.5">
                          <Link href="/produksi" className="px-3 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold transition-colors">Proses</Link>
                          {wa && <a href={wa} target="_blank" rel="noopener noreferrer" title="WhatsApp customer" className="w-8 h-8 grid place-items-center rounded-lg bg-[var(--success-soft)] text-[var(--success)] hover:brightness-110 transition-colors">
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

      <p className="text-[11px] text-[var(--text-subtle)] mt-3 px-1">
        Icon tahap menandai progress tiap WO (biru = selesai, bergaris = sedang dikerjakan, abu = belum). Tahap diselesaikan di menu Produksi. WO yang semua tahap selesai (sudah dikirim) pindah ke History Produksi.
      </p>
    </div>
  );
}

function Chip({ children, cls }: { children: React.ReactNode; cls: string }) {
  return <span className={`inline-block px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap ${cls}`}>{children}</span>;
}
function PageBtn({ children, onClick, disabled }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean }) {
  return <button onClick={onClick} disabled={disabled} className="min-w-[34px] h-[34px] px-2 rounded-lg text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-30 disabled:hover:bg-transparent transition-colors">{children}</button>;
}
