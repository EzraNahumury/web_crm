'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { dbGet, dbUpdate } from '@/lib/api-db';
import { isVisibleTanggalOrder } from '@/lib/data-cutoff';
import { computeDeadlineLock, hasJaket } from '@/lib/business-days';
import { buildAksesorisSet, sumQtyExcludingAksesoris } from '@/lib/qty-aksesoris';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

// Map production_stages.nama → label pendek yang tampil di kolom STATUS.
// Same style seperti di lembar rekap manual (JAHIT, FINISHING, KIRIM, dst).
const STATUS_SHORTHAND: Record<string, string> = {
  'Sewing': 'SEWING',
  'Finishing': 'FINISHING',
  'Steam Jersey': 'STEAM',
  'QC Jersey': 'QC JERSEY',
  'QC Final': 'QC FINAL',
  'Packing': 'PACKING',
  'Barang Jadi - Siap Kirim': 'BRG JADI',
  'QC Panel Process': 'QC PANEL',
  'Fabric Cutting': 'CUTTING',
  'Sublim Press': 'SUBLIM',
  'Printing Process': 'PRINTING',
  'Printing Layout': 'LAYOUT',
  'Approval Layout': 'ACC LAYOUT',
  'Approval WO': 'ACC WO',
  'Approval Pattern': 'ACC PATTERN',
  'Approval Design': 'ACC DESAIN',
  'Proofing': 'PROOFING',
  'Waiting List': 'WAITING',
  'Shipment': 'KIRIM',
};

function fmtDL(iso: string): string {
  if (!iso) return '';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const day = Number(m[3]);
  const mo = Number(m[2]) - 1;
  const yr = Number(m[1]);
  return `${day} ${MONTHS_ID[mo]} ${yr}`;
}

function monthKey(iso: string): string {
  if (!iso) return '_no_dl_';
  const m = iso.match(/^(\d{4})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}` : '_no_dl_';
}

function monthLabel(key: string): string {
  if (key === '_no_dl_') return 'Belum Ada Deadline';
  const [y, mo] = key.split('-').map(Number);
  return `${MONTHS_ID[mo - 1]} ${y}`;
}

// Warna row berdasarkan status stage. Mirror gaya lembar manual:
// KIRIM (Shipment done / terkirim) → hijau, QC Panel/Cutting → merah,
// selain itu default (transparan).
function rowStyle(status: string): { bg: string; text: string } {
  const s = status.toUpperCase();
  // Text pakai tone 600 (bukan 200) supaya tetap kebaca di MODE TERANG (bg
  // putih) maupun gelap — warna 200 sebelumnya nyaris tak terlihat di putih.
  if (s === 'KIRIM') return { bg: 'rgba(16,185,129,0.12)', text: '#059669' };
  if (s.includes('QC PANEL') || s.includes('QC CUTTING') || s === 'CUTTING') return { bg: 'rgba(244,63,94,0.10)', text: '#e11d48' };
  if (s === 'SEWING' || s === 'FINISHING') return { bg: 'transparent', text: 'inherit' };
  return { bg: 'transparent', text: 'inherit' };
}

interface WoRowExpanded {
  id: number;
  no_wo: string;
  customer: string;
  qty: number;
  paket: string;
  variant: string;
  ket: string;
  note: string;
  dl: string;              // YYYY-MM-DD atau ''
  dlDisplay: string;       // "1 Agustus 2026"
  status: string;          // "JAHIT", "KIRIM", "FINISHING", dsb
  monthKey: string;
}

export default function LaporanProduksiPage() {
  const [stages, setStages] = useState<Row[]>([]);
  const [progress, setProgress] = useState<Row[]>([]);
  const [wos, setWos] = useState<Row[]>([]);
  const [orders, setOrders] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [holidays, setHolidays] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  // Local edits untuk KET/NOTE — auto-save on blur.
  const [editing, setEditing] = useState<Record<number, { ket?: string; note?: string }>>({});
  // Sort kolom (klik header). null = urutan default (Deadline asc).
  type SortKey = 'customer' | 'qty' | 'paket' | 'dl' | 'status';
  const [sortBy, setSortBy] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null);
  const toggleSort = (key: SortKey) =>
    setSortBy(cur => (cur?.key === key ? (cur.dir === 'asc' ? { key, dir: 'desc' } : null) : { key, dir: 'asc' }));
  // Bulan yang ditampilkan (1 tabel saja, tidak memanjang). Format YYYY-MM.
  // Default = bulan berjalan. Kosong = tampilkan semua bulan.
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [s, p, w, o, h, oi, bcs] = await Promise.all([
        dbGet('production_stages'),
        dbGet('wo_progress'),
        dbGet('work_orders'),
        dbGet('orders').catch(() => []),
        dbGet('libur_nasional').catch(() => []),
        dbGet('order_items').catch(() => []),
        dbGet('barang_cs').catch(() => []),
      ]);
      setStages(s.sort((a: Row, b: Row) => (a.urutan || 0) - (b.urutan || 0)));
      setProgress(p);
      // Recompute wo.jumlah exclude aksesoris (barang_cs.hitung_qty=0).
      const aksSet = buildAksesorisSet(bcs as Row[]);
      const itemsByOrder: Record<number, Row[]> = {};
      for (const it of oi as Row[]) {
        const oid = Number(it.order_id);
        if (!oid) continue;
        if (!itemsByOrder[oid]) itemsByOrder[oid] = [];
        itemsByOrder[oid].push(it);
      }
      const qtyByOrder: Record<number, number> = {};
      for (const oid of Object.keys(itemsByOrder).map(Number)) {
        qtyByOrder[oid] = sumQtyExcludingAksesoris(itemsByOrder[oid], aksSet);
      }
      const wFixed = (w as Row[]).map(wo => {
        const oid = Number(wo.order_id);
        if (oid && qtyByOrder[oid] !== undefined) {
          return { ...wo, jumlah: qtyByOrder[oid] };
        }
        return wo;
      });
      setWos(wFixed);
      setOrders(o);
      const hs = new Set<string>();
      for (const row of h as Row[]) {
        const t = row.tanggal;
        if (!t) continue;
        if (t instanceof Date) {
          hs.add(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`);
        } else {
          const m = String(t).match(/(\d{4})-(\d{2})-(\d{2})/);
          if (m) hs.add(`${m[1]}-${m[2]}-${m[3]}`);
        }
      }
      setHolidays(hs);
    } catch {}
    setLoading(false);
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);
  useEffect(() => {
    const onFocus = () => fetchAll();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [fetchAll]);

  const ordersById = useMemo(() => {
    const m: Record<number, Row> = {};
    for (const o of orders) m[Number(o.id)] = o;
    return m;
  }, [orders]);

  const stagesByIdMap = useMemo(() => {
    const m: Record<number, Row> = {};
    for (const s of stages) m[Number(s.id)] = s;
    return m;
  }, [stages]);

  // Progress grouped by work_order_id → all rows for that WO.
  const progressByWo = useMemo(() => {
    const m: Record<number, Row[]> = {};
    for (const p of progress) {
      const k = Number(p.work_order_id);
      if (!m[k]) m[k] = [];
      m[k].push(p);
    }
    return m;
  }, [progress]);

  // Build main dataset — 1 baris per WO, sorted by DL ASC, dikelompokkan
  // per bulan di render nanti.
  const rowsExpanded: WoRowExpanded[] = useMemo(() => {
    const list: WoRowExpanded[] = [];
    for (const wo of wos) {
      const ord = ordersById[Number(wo.order_id)];
      // Cutoff strict: HARUS punya order dengan tanggal_order >= 13 Juli.
      // WO orphan (tanpa order) atau tanggal_order kosong di-hide, beda
      // dengan menu Produksi yang lebih longgar (untuk hindari legacy
      // data bocor ke laporan bulanan).
      if (!ord?.tanggal_order) continue;
      if (!isVisibleTanggalOrder(ord.tanggal_order)) continue;

      // Deadline Lock — compute via biz-days rule. Kalau prioritas tanpa
      // deadline_lock manual, hasilnya '' (kosong sesuai request user).
      const dl = ord
        ? computeDeadlineLock({
            pilihanPaket: ord.pilihan_paket,
            tanggalAccProofing: ord.tanggal_acc_proofing,
            deadlineLock: ord.deadline_lock,
            holidays,
            isJaket: hasJaket([String(ord.paket || wo.paket || '')]),
          })
        : '';

      // STATUS — derive murni dari wo_progress + status_terkirim, SAMA
      // dengan tab counter di menu Produksi.
      //   1. status_terkirim=1 (CS centang History Produksi) → KIRIM
      //   2. Ada progress row Shipment SELESAI → KIRIM (Finance approved pelunasan)
      //   3. Else: pilih stage aktif dengan (urutan * 10) + weight:
      //        SEDANG=3, TERSEDIA=2, SELESAI=1 — highest wins.
      //      WO yang lagi TERSEDIA/SEDANG di Shipment tab akan status
      //      SHIPMENT (bukan KIRIM), sesuai perilaku menu Produksi.
      //   4. Kalau progress kosong → status kosong ('—' di UI).
      // NOTE: sengaja TIDAK pakai wo.status='SELESAI' sebagai shortcut
      // karena data legacy banyak yang status='SELESAI' tanpa proper
      // Shipment SELESAI progress — bikin KIRIM inflated.
      const woProg = progressByWo[Number(wo.id)] || [];
      let stageNama = '';
      const shipmentDoneRow = woProg.find(p => {
        const stg = stagesByIdMap[Number(p.stage_id)];
        return stg && String(stg.nama) === 'Shipment' && String(p.status || '').toUpperCase() === 'SELESAI';
      });
      if (Number(ord?.status_terkirim) === 1 || shipmentDoneRow) {
        stageNama = 'Shipment';
      } else {
        let bestUrut = -1;
        let bestNama = '';
        for (const p of woProg) {
          const st = String(p.status || '').toUpperCase();
          const stg = stagesByIdMap[Number(p.stage_id)];
          if (!stg) continue;
          const ur = Number(stg.urutan || 0);
          const weight = st === 'SEDANG' ? 3 : st === 'TERSEDIA' ? 2 : st === 'SELESAI' ? 1 : 0;
          if (weight === 0) continue;
          const combined = ur * 10 + weight;
          if (combined > bestUrut) {
            bestUrut = combined;
            bestNama = String(stg.nama || '');
          }
        }
        stageNama = bestNama;
      }
      const status = stageNama ? (STATUS_SHORTHAND[stageNama] || stageNama.toUpperCase()) : '';

      // Split paket → main + variant (misal "PRO A" → PRO / A). Kalau
      // tidak match pattern, seluruh paket masuk kolom PAKET dan variant kosong.
      const paketRaw = String(wo.paket || ord?.paket || '').trim();
      let paketMain = paketRaw;
      let variant = '';
      const mv = paketRaw.match(/^(.+?)\s+([A-Z0-9]{1,3})$/i);
      if (mv) {
        paketMain = mv[1].trim();
        variant = mv[2].trim().toUpperCase();
      }

      const woId = Number(wo.id);
      const editedKet = editing[woId]?.ket;
      const editedNote = editing[woId]?.note;

      list.push({
        id: woId,
        no_wo: String(wo.no_wo || ''),
        customer: String(wo.customer_nama || ''),
        qty: Number(wo.jumlah || 0),
        paket: paketRaw,
        variant,
        ket: editedKet !== undefined ? editedKet : String(wo.laporan_ket || ''),
        note: editedNote !== undefined ? editedNote : String(wo.laporan_note || ''),
        dl,
        dlDisplay: dl ? fmtDL(dl) : '',
        status,
        monthKey: monthKey(dl),
      });
    }
    // Sort: DL asc (rows tanpa DL di bawah).
    list.sort((a, b) => {
      if (!a.dl && !b.dl) return a.customer.localeCompare(b.customer);
      if (!a.dl) return 1;
      if (!b.dl) return -1;
      if (a.dl !== b.dl) return a.dl.localeCompare(b.dl);
      return a.customer.localeCompare(b.customer);
    });
    return list;
  }, [wos, ordersById, progressByWo, stagesByIdMap, holidays, editing]);

  // Apply search filter (customer name, no wo, paket, status).
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rowsExpanded;
    return rowsExpanded.filter(r =>
      r.customer.toLowerCase().includes(q) ||
      r.no_wo.toLowerCase().includes(q) ||
      r.paket.toLowerCase().includes(q) ||
      r.status.toLowerCase().includes(q),
    );
  }, [rowsExpanded, search]);

  // Bulan-bulan yang ADA datanya (untuk info + fallback picker).
  const monthKeys = useMemo(() => {
    const set = new Set(filteredRows.map(r => r.monthKey).filter(k => k !== '_no_dl_'));
    return Array.from(set).sort();
  }, [filteredRows]);

  // Baris yang tampil: filter ke selectedMonth (kalau diset) + sort kolom.
  // Default (tanpa sortBy) tetap urutan Deadline asc dari rowsExpanded.
  const visibleRows = useMemo(() => {
    const base = selectedMonth ? filteredRows.filter(r => r.monthKey === selectedMonth) : filteredRows;
    if (!sortBy) return base;
    const cmp = (a: WoRowExpanded, b: WoRowExpanded) => {
      let av: string | number = '';
      let bv: string | number = '';
      switch (sortBy.key) {
        case 'qty': av = a.qty; bv = b.qty; break;
        case 'customer': av = a.customer.toLowerCase(); bv = b.customer.toLowerCase(); break;
        case 'paket': av = a.paket.toLowerCase(); bv = b.paket.toLowerCase(); break;
        case 'status': av = a.status; bv = b.status; break;
        case 'dl': av = a.dl || '9999-99-99'; bv = b.dl || '9999-99-99'; break;
      }
      const r = av < bv ? -1 : av > bv ? 1 : 0;
      return sortBy.dir === 'asc' ? r : -r;
    };
    return base.slice().sort(cmp);
  }, [filteredRows, selectedMonth, sortBy]);

  async function saveKet(woId: number, val: string) {
    // Optimistic: state sudah update via onChange. Persist ke DB.
    try {
      await dbUpdate('work_orders', woId, { laporan_ket: val });
      // Update local wos untuk consistency.
      setWos(prev => prev.map(w => Number(w.id) === woId ? { ...w, laporan_ket: val } : w));
      setEditing(prev => {
        const cp = { ...prev };
        if (cp[woId]) { delete cp[woId].ket; if (!cp[woId].note && cp[woId].note !== '') delete cp[woId]; }
        return cp;
      });
    } catch {
      // biarkan editing state supaya user bisa retry
    }
  }
  async function saveNote(woId: number, val: string) {
    try {
      await dbUpdate('work_orders', woId, { laporan_note: val });
      setWos(prev => prev.map(w => Number(w.id) === woId ? { ...w, laporan_note: val } : w));
      setEditing(prev => {
        const cp = { ...prev };
        if (cp[woId]) { delete cp[woId].note; if (!cp[woId].ket && cp[woId].ket !== '') delete cp[woId]; }
        return cp;
      });
    } catch {}
  }

  // Rows untuk export: diurut per DEADLINE lalu dikelompokkan per tanggal
  // supaya tiap ganti tanggal bisa dikasih pemisah (penanda).
  function buildExportGroups(): { date: string; rows: WoRowExpanded[] }[] {
    const sorted = [...visibleRows].sort((a, b) => {
      const da = a.dl || '9999-99-99', db = b.dl || '9999-99-99';
      return da < db ? -1 : da > db ? 1 : a.customer.localeCompare(b.customer);
    });
    const groups: { date: string; rows: WoRowExpanded[] }[] = [];
    for (const r of sorted) {
      const d = r.dlDisplay || 'Tanpa Deadline';
      const last = groups[groups.length - 1];
      if (last && last.date === d) last.rows.push(r);
      else groups.push({ date: d, rows: [r] });
    }
    return groups;
  }

  const [pdfBusy, setPdfBusy] = useState(false);
  async function downloadPdf() {
    if (visibleRows.length === 0) return;
    setPdfBusy(true);
    try {
      const { default: jsPDF } = await import('jspdf');
      const autoTable = (await import('jspdf-autotable')).default;
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const pageW = doc.internal.pageSize.getWidth();
      doc.setFontSize(13); doc.setFont('helvetica', 'bold');
      doc.text(`LAPORAN PRODUKSI — ${monthLabelSel}`, pageW / 2, 14, { align: 'center' });
      doc.setFontSize(9); doc.setFont('helvetica', 'normal');
      doc.text(`${visibleRows.length} WO · ${totalQty} pcs`, pageW / 2, 20, { align: 'center' });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const body: any[] = [];
      let no = 0;
      for (const g of buildExportGroups()) {
        body.push([{ content: `Deadline ${g.date}`, colSpan: 8, styles: { fillColor: [226, 232, 240], textColor: [30, 41, 59], fontStyle: 'bold', halign: 'left' } }]);
        for (const r of g.rows) {
          no++;
          body.push([no, r.customer || '-', r.no_wo || '-', r.qty, r.paket || '-', r.ket || '-', r.dlDisplay || '-', r.note || '-']);
        }
      }
      autoTable(doc, {
        startY: 25,
        margin: { left: 8, right: 8 },
        head: [['No', 'Customer', 'No WO', 'Qty', 'Paket', 'Ket', 'Deadline', 'Note']],
        body,
        styles: { fontSize: 8, cellPadding: 1.5, overflow: 'linebreak', valign: 'middle' },
        headStyles: { fillColor: [79, 70, 229], textColor: 255, fontStyle: 'bold', halign: 'center', fontSize: 8 },
        columnStyles: {
          0: { cellWidth: 9, halign: 'center' }, 1: { cellWidth: 48 }, 2: { cellWidth: 24 },
          3: { cellWidth: 13, halign: 'center' }, 4: { cellWidth: 66 }, 6: { cellWidth: 28, halign: 'center' },
          7: { cellWidth: 30 },
        },
      });
      doc.save(`Laporan-Produksi-${selectedMonth || 'semua'}.pdf`);
    } catch (e) { console.error('PDF gagal', e); }
    setPdfBusy(false);
  }

  const [excelBusy, setExcelBusy] = useState(false);
  async function downloadExcel() {
    if (visibleRows.length === 0) return;
    setExcelBusy(true);
    try {
      const ExcelJSmod = await import('exceljs');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ExcelJS: any = (ExcelJSmod as any).default || ExcelJSmod;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Laporan Produksi');
      ws.columns = [
        { header: 'No', width: 6 }, { header: 'Customer', width: 32 }, { header: 'No WO', width: 14 },
        { header: 'Qty', width: 8 }, { header: 'Paket', width: 44 }, { header: 'Ket', width: 20 },
        { header: 'Deadline', width: 18 }, { header: 'Note', width: 20 },
      ];
      const head = ws.getRow(1);
      head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      head.alignment = { vertical: 'middle', horizontal: 'center' };
      for (let c = 1; c <= 8; c++) head.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };
      let no = 0;
      for (const g of buildExportGroups()) {
        // Baris pemisah per tanggal (merge 8 kolom) + border tebal di atas.
        const dr = ws.addRow([`Deadline ${g.date}`]);
        ws.mergeCells(dr.number, 1, dr.number, 8);
        dr.font = { bold: true };
        for (let c = 1; c <= 8; c++) {
          dr.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
          dr.getCell(c).border = { top: { style: 'medium' } };
        }
        for (const r of g.rows) {
          no++;
          const row = ws.addRow([no, r.customer || '-', r.no_wo || '-', r.qty, r.paket || '-', r.ket || '-', r.dlDisplay || '-', r.note || '-']);
          row.getCell(1).alignment = { horizontal: 'center' };
          row.getCell(4).alignment = { horizontal: 'center' };
          row.getCell(5).alignment = { wrapText: true, vertical: 'top' };
        }
      }
      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = `Laporan-Produksi-${selectedMonth || 'semua'}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) { console.error('Excel gagal', e); }
    setExcelBusy(false);
  }

  const totalWo = visibleRows.length;
  const totalQty = visibleRows.reduce((s, r) => s + r.qty, 0);
  const monthLabelSel = selectedMonth ? monthLabel(selectedMonth) : 'Semua Bulan';
  const thisMonth = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })();

  if (loading) return (
    <div className="space-y-4">
      <div className="h-14 bg-white/[0.03] rounded-lg animate-pulse" />
      {[1,2,3].map(i => <div key={i} className="h-24 bg-white/[0.03] rounded-xl animate-pulse" />)}
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Hero header */}
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-br from-violet-500/[0.14] via-indigo-500/[0.06] to-transparent p-5 sm:p-6">
        <div aria-hidden className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-violet-500/10 blur-3xl pointer-events-none" />
        <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-violet-500/25 to-violet-500/5 border border-violet-500/25 grid place-items-center shrink-0">
              <svg className="w-5 h-5 text-violet-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25" />
              </svg>
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">Laporan Produksi</h1>
              <p className="text-[13px] text-slate-300 mt-0.5">
                Rekap per WO · <span className="text-white font-medium">{monthLabelSel} · {totalWo} WO · {totalQty} pcs</span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto lg:max-w-[580px] lg:justify-end">
            <span className="text-xs text-slate-500 uppercase tracking-wider hidden sm:inline shrink-0">Bulan</span>
            <input type="month" value={selectedMonth} onChange={e => setSelectedMonth(e.target.value)}
              className="bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-blue-500/40 date-input shrink-0" />
            <button onClick={() => setSelectedMonth(thisMonth)}
              className="text-xs text-slate-400 hover:text-white px-3 py-2 rounded-lg border border-white/10 hover:bg-white/[0.04] transition-colors shrink-0">
              Bulan Ini
            </button>
            <button onClick={downloadPdf} disabled={pdfBusy || visibleRows.length === 0}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300 border border-emerald-500/25 bg-emerald-500/10 hover:bg-emerald-500/15 disabled:opacity-40 px-3 py-2 rounded-lg transition-colors shrink-0"
              title="Download PDF laporan bulan ini">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
              {pdfBusy ? 'Membuat...' : 'Download PDF'}
            </button>
            <button onClick={downloadExcel} disabled={excelBusy || visibleRows.length === 0}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-300 border border-teal-500/25 bg-teal-500/10 hover:bg-teal-500/15 disabled:opacity-40 px-3 py-2 rounded-lg transition-colors shrink-0"
              title="Download Excel laporan bulan ini (ada pemisah per tanggal)">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m-6-8h6M5 21h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2z" /></svg>
              {excelBusy ? 'Membuat...' : 'Download Excel'}
            </button>
            <div className="relative flex-1 basis-full sm:basis-[220px] min-w-[180px]">
              <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" /></svg>
              <input value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Cari customer, WO, paket, status..."
                className="w-full bg-white/[0.03] border border-white/10 text-white text-sm rounded-lg pl-9 pr-3 py-2.5 focus:outline-none focus:border-blue-500/40" />
            </div>
          </div>
        </div>
      </div>

      {visibleRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 py-16 text-center">
          <p className="text-sm text-slate-400">Tidak ada data untuk {monthLabelSel}.</p>
          {selectedMonth && monthKeys.length > 0 && (
            <p className="text-xs text-slate-500 mt-1.5">Bulan yang ada data: {monthKeys.map(monthLabel).join(' · ')}.</p>
          )}
        </div>
      ) : (
        <div className="rounded-xl bg-[#111827] border border-white/[0.06] overflow-hidden">
          <div className="px-6 py-3 border-b border-white/[0.06] bg-blue-500/[0.06]">
            <h2 className="text-lg font-bold text-blue-300 tracking-wide">{monthLabelSel}</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">Deadline Lock · {visibleRows.length} WO · {totalQty} pcs</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm">
              <thead>
                <tr className="border-b border-white/[0.06] bg-white/[0.02]">
                  <th className="text-[10px] text-slate-500 font-semibold text-center px-2 py-3 uppercase tracking-wider w-12">NO</th>
                  <SortTh label="CUST" col="customer" align="left" className="px-3 min-w-[240px]" sortBy={sortBy} onSort={toggleSort} />
                  <SortTh label="QTY" col="qty" align="center" className="px-2 w-16" sortBy={sortBy} onSort={toggleSort} />
                  <SortTh label="PAKET" col="paket" align="left" className="px-3 min-w-[140px]" sortBy={sortBy} onSort={toggleSort} />
                  <th className="text-[10px] text-slate-500 font-semibold text-left px-3 py-3 uppercase tracking-wider min-w-[100px]">KET</th>
                  <SortTh label="DEADLINE" col="dl" align="left" className="px-3 min-w-[140px]" sortBy={sortBy} onSort={toggleSort} />
                  <SortTh label="STATUS" col="status" align="left" className="px-3 min-w-[110px]" sortBy={sortBy} onSort={toggleSort} />
                  <th className="text-[10px] text-slate-500 font-semibold text-left px-3 py-3 uppercase tracking-wider min-w-[160px]">NOTE</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r, i) => {
                  const style = rowStyle(r.status);
                  const localKet = editing[r.id]?.ket ?? r.ket;
                  const localNote = editing[r.id]?.note ?? r.note;
                  return (
                    <tr key={r.id} className="border-b border-white/[0.03] hover:bg-white/[0.02] transition-colors" style={style.bg !== 'transparent' ? { background: style.bg } : undefined}>
                      <td className="px-2 py-2.5 text-center text-slate-500 tabular-nums text-xs">{i + 1}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-col leading-tight">
                          <span className="font-semibold text-white text-[13px] truncate max-w-[280px]" title={r.customer}>{r.customer}</span>
                          <span className="text-[10px] text-blue-400 mt-0.5">{r.no_wo}</span>
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-center tabular-nums font-semibold text-white">{r.qty}</td>
                      <td className="px-3 py-2.5 text-slate-200 uppercase text-xs font-semibold tracking-wide">{r.paket || '—'}</td>
                      <td className="px-3 py-2.5">
                        <input
                          value={localKet}
                          onChange={e => setEditing(prev => ({ ...prev, [r.id]: { ...prev[r.id], ket: e.target.value } }))}
                          onBlur={e => { if (e.target.value !== r.ket) saveKet(r.id, e.target.value); }}
                          className="w-full bg-transparent text-slate-300 text-xs px-1 py-0.5 rounded focus:bg-white/[0.06] focus:outline-none"
                          placeholder="—"
                        />
                      </td>
                      <td className="px-3 py-2.5 text-slate-300 text-xs whitespace-nowrap">{r.dlDisplay || <span className="text-slate-600">—</span>}</td>
                      <td className="px-3 py-2.5 text-xs font-semibold uppercase tracking-wider" style={style.text !== 'inherit' ? { color: style.text } : undefined}>
                        {r.status || <span className="text-slate-600">—</span>}
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          value={localNote}
                          onChange={e => setEditing(prev => ({ ...prev, [r.id]: { ...prev[r.id], note: e.target.value } }))}
                          onBlur={e => { if (e.target.value !== r.note) saveNote(r.id, e.target.value); }}
                          className="w-full bg-transparent text-slate-300 text-xs px-1 py-0.5 rounded focus:bg-white/[0.06] focus:outline-none"
                          placeholder="—"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

type SortColKey = 'customer' | 'qty' | 'paket' | 'dl' | 'status';
function SortTh({ label, col, align, className = '', sortBy, onSort }: {
  label: string;
  col: SortColKey;
  align: 'left' | 'center';
  className?: string;
  sortBy: { key: SortColKey; dir: 'asc' | 'desc' } | null;
  onSort: (k: SortColKey) => void;
}) {
  const active = sortBy?.key === col;
  return (
    <th
      onClick={() => onSort(col)}
      title="Klik untuk urutkan (naik/turun)"
      className={`text-[10px] text-slate-500 font-semibold ${align === 'center' ? 'text-center' : 'text-left'} py-3 uppercase tracking-wider cursor-pointer select-none hover:text-slate-300 transition-colors ${className}`}
    >
      <span className={`inline-flex items-center gap-1 ${align === 'center' ? 'justify-center' : ''}`}>
        {label}
        <span className={`text-[9px] ${active ? 'text-blue-400' : 'text-slate-600'}`}>
          {active ? (sortBy!.dir === 'asc' ? '▲' : '▼') : '⇅'}
        </span>
      </span>
    </th>
  );
}
