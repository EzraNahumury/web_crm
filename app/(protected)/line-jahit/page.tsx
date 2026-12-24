'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { dbGet, dbCreate, dbUpdate, dbDelete } from '@/lib/api-db';
import { useToast } from '@/lib/toast';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const BULAN_ID = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];

function currentYm(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function fmtDayShort(iso: string): string {
  const [, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  if (!m || !d) return iso;
  return `${d} ${['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'][m - 1]}`;
}

interface Paket {
  id: number;
  nama: string;
  kolom_prefix: string;
  urutan: number;
  rate_atasan: number;
  rate_celana: number;
}

interface Attendance {
  id: number;
  tanggal: string;
  jumlah_standar: number;
  jumlah_special: number;
  created_at?: string;
}

interface LineJahitRow {
  id: number;
  tanggal: string;
  customer: string;
  [key: string]: string | number; // qty kolom dinamis
}

// Palet warna paket — dipakai bergilir sesuai urutan. Class Tailwind
// ditulis literal supaya JIT scanner Tailwind bisa detect.
const PAKET_PALETTE = [
  { // 1 — kuning (default STANDAR)
    tableHead: 'bg-yellow-500/20',
    tableSub: 'bg-yellow-500/10',
    formHead: 'bg-yellow-500/15 text-yellow-200 border-yellow-500/30',
    formRing: 'focus:border-yellow-500/40',
  },
  { // 2 — biru (default KLASIK)
    tableHead: 'bg-blue-500/20',
    tableSub: 'bg-blue-500/10',
    formHead: 'bg-blue-500/15 text-blue-200 border-blue-500/30',
    formRing: 'focus:border-blue-500/40',
  },
  { // 3 — pink (default PRO)
    tableHead: 'bg-pink-500/20',
    tableSub: 'bg-pink-500/10',
    formHead: 'bg-pink-500/15 text-pink-200 border-pink-500/30',
    formRing: 'focus:border-pink-500/40',
  },
  { // 4 — hijau
    tableHead: 'bg-emerald-500/20',
    tableSub: 'bg-emerald-500/10',
    formHead: 'bg-emerald-500/15 text-emerald-200 border-emerald-500/30',
    formRing: 'focus:border-emerald-500/40',
  },
  { // 5 — oranye
    tableHead: 'bg-orange-500/20',
    tableSub: 'bg-orange-500/10',
    formHead: 'bg-orange-500/15 text-orange-200 border-orange-500/30',
    formRing: 'focus:border-orange-500/40',
  },
  { // 6 — ungu
    tableHead: 'bg-violet-500/20',
    tableSub: 'bg-violet-500/10',
    formHead: 'bg-violet-500/15 text-violet-200 border-violet-500/30',
    formRing: 'focus:border-violet-500/40',
  },
];

type PaletteEntry = typeof PAKET_PALETTE[number];

function paketColor(urutan: number): PaletteEntry {
  const idx = ((urutan || 1) - 1) % PAKET_PALETTE.length;
  return PAKET_PALETTE[idx < 0 ? 0 : idx];
}

// Gaji harian penjahit. Konstan sesuai keputusan operator.
const GAJI_STANDAR_PER_HARI = 100_000;
const GAJI_SPECIAL_PER_HARI = 160_000;

// Rate dasar (rate terendah = 1 poin). Hardcoded 5000 supaya poin scale
// tidak berubah kalau operator ganti rate paket Standar nanti.
const BASE_RATE_POIN = 5000;

function poinAtasan(p: Paket): number {
  return (Number(p.rate_atasan) || BASE_RATE_POIN) / BASE_RATE_POIN;
}
function poinCelana(p: Paket): number {
  return (Number(p.rate_celana) || BASE_RATE_POIN) / BASE_RATE_POIN;
}

function realisasiPoin(row: LineJahitRow, paketList: Paket[]): number {
  let total = 0;
  for (const p of paketList) {
    total += (Number(row[`${p.kolom_prefix}_atasan`]) || 0) * poinAtasan(p);
    total += (Number(row[`${p.kolom_prefix}_celana`]) || 0) * poinCelana(p);
  }
  return total;
}

function fmtRupiah(n: number): string {
  return 'Rp ' + Math.round(n || 0).toLocaleString('id-ID');
}

function fmtPoin(n: number): string {
  const val = Math.round(n * 10) / 10;
  return val.toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
}

type SubMenu = 'line-jahit' | 'kedatangan' | 'borongan' | 'cmt';

export default function LineJahitPage() {
  const toast = useToast();
  const [month, setMonth] = useState(currentYm());
  const [rows, setRows] = useState<LineJahitRow[]>([]);
  const [paketList, setPaketList] = useState<Paket[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [boronganRows, setBoronganRows] = useState<Row[]>([]);
  const [cmtRows, setCmtRows] = useState<Row[]>([]);
  const [exporting, setExporting] = useState(false);
  const [loading, setLoading] = useState(true);

  // Form state.
  const [newTanggal, setNewTanggal] = useState('');
  const [newCustomer, setNewCustomer] = useState('');
  const [newQty, setNewQty] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Row yang lagi di-edit lewat modal.
  const [editingRow, setEditingRow] = useState<LineJahitRow | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  // Modal tambah paket baru.
  const [showAddPaket, setShowAddPaket] = useState(false);

  // Sub-menu aktif (Line Jahit table vs Kedatangan Penjahit).
  const [activeMenu, setActiveMenu] = useState<SubMenu>('line-jahit');

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [allRows, allPaket, allAtt, allBorongan, allCmt] = await Promise.all([
        dbGet('line_jahit').catch(() => []),
        dbGet('line_jahit_paket').catch(() => []),
        dbGet('penjahit_attendance').catch(() => []),
        dbGet('penjahit_borongan').catch(() => []),
        dbGet('cmt').catch(() => []),
      ]);
      const [y, m] = month.split('-').map(Number);
      const monthPrefix = `${y}-${String(m).padStart(2, '0')}`;
      const byMonth = (arr: Row[]) => (arr as Row[])
        .filter(r => String(r.tanggal || '').slice(0, 7) === monthPrefix)
        .sort((a, b) => String(a.tanggal).localeCompare(String(b.tanggal)) || Number(a.id) - Number(b.id));
      setBoronganRows(byMonth(allBorongan as Row[]));
      setCmtRows(byMonth(allCmt as Row[]));
      const filtered = (allRows as Row[]).filter(r => {
        const t = String(r.tanggal || '').slice(0, 7);
        return t === monthPrefix;
      }).sort((a, b) =>
        String(a.tanggal).localeCompare(String(b.tanggal)) || Number(a.id) - Number(b.id)
      );
      setRows(filtered as LineJahitRow[]);
      const paketSorted = (allPaket as Paket[]).slice().sort((a, b) => (a.urutan || 0) - (b.urutan || 0));
      setPaketList(paketSorted);
      const attFiltered = (allAtt as Attendance[]).filter(a =>
        String(a.tanggal || '').slice(0, 7) === monthPrefix
      ).sort((a, b) =>
        String(b.tanggal).localeCompare(String(a.tanggal)) || Number(b.id) - Number(a.id)
      );
      setAttendance(attFiltered);
    } catch {}
    setLoading(false);
  }, [month]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const monthLabel = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    return `${BULAN_ID[m - 1]?.toUpperCase() || ''} ${y}`;
  }, [month]);

  // ─── Export (Excel + PDF) — satu laporan mencakup 4 seksi: Line Jahit
  //     internal, Kedatangan Penjahit, Penjahit Borongan, CMT (bulan terpilih).
  const pkSorted = useMemo(() => paketList.slice().sort((a, b) => (a.urutan || 0) - (b.urutan || 0)), [paketList]);

  function parseRealisasiJson(raw: unknown): Record<string, number> {
    try { const o = JSON.parse(String(raw || '{}')); return o && typeof o === 'object' ? o as Record<string, number> : {}; }
    catch { return {}; }
  }

  function buildSections() {
    const d = (s: unknown) => fmtDayShort(String(s).slice(0, 10));
    const r1 = (n: number) => Math.round(n * 10) / 10;
    // 1) Line Jahit internal (per customer, qty per paket + poin).
    const internalHead = ['NO', 'TANGGAL', 'CUSTOMER', ...pkSorted.flatMap(p => [`${p.nama} ATASAN`, `${p.nama} CELANA`]), 'POIN'];
    const internalBody: (string | number)[][] = rows.map((r, i) => [
      i + 1, d(r.tanggal), String(r.customer || ''),
      ...pkSorted.flatMap(p => [Number(r[`${p.kolom_prefix}_atasan`]) || 0, Number(r[`${p.kolom_prefix}_celana`]) || 0]),
      r1(realisasiPoin(r, paketList)),
    ]);
    // Total internal (per paket atasan/celana, pcs, poin).
    const intPaketSums = pkSorted.map(p => {
      let a = 0, c = 0;
      for (const r of rows) { a += Number(r[`${p.kolom_prefix}_atasan`]) || 0; c += Number(r[`${p.kolom_prefix}_celana`]) || 0; }
      return [a, c] as [number, number];
    });
    const intPcs = intPaketSums.reduce((s, [a, c]) => s + a + c, 0);
    const intPoin = rows.reduce((s, r) => s + realisasiPoin(r, paketList), 0);
    const internalFoot: (string | number)[] = ['TOTAL', '', '', ...intPaketSums.flat(), r1(intPoin)];

    // 2) Kedatangan penjahit.
    const kedatanganHead = ['NO', 'TANGGAL', 'PENJAHIT STANDAR', 'PENJAHIT SPECIAL', 'TOTAL'];
    const attSorted = attendance.slice().sort((a, b) => String(a.tanggal).localeCompare(String(b.tanggal)));
    const kedatanganBody: (string | number)[][] = attSorted.map((a, i) => {
      const s = Number(a.jumlah_standar) || 0, sp = Number(a.jumlah_special) || 0;
      return [i + 1, d(a.tanggal), s, sp, s + sp];
    });
    let sStd = 0, sSpc = 0;
    for (const a of attendance) { sStd += Number(a.jumlah_standar) || 0; sSpc += Number(a.jumlah_special) || 0; }
    const kedatanganFoot: (string | number)[] = ['TOTAL', '', sStd, sSpc, sStd + sSpc];

    // 3/4) Penjahit Luar (Borongan + CMT) — per penjahit + WO, qty di realisasi_json.
    const luarHead = ['NO', 'TANGGAL', 'NAMA PENJAHIT', 'NAMA WO', ...pkSorted.flatMap(p => [`${p.nama} ATASAN`, `${p.nama} CELANA`]), 'TOTAL PCS', 'POIN'];
    const buildLuar = (arr: Row[]): (string | number)[][] => arr.map((r, i) => {
      const data = parseRealisasiJson(r.realisasi_json);
      const cells: (string | number)[] = [i + 1, d(r.tanggal), String(r.nama_penjahit || ''), String(r.nama_wo || '')];
      let tot = 0;
      for (const p of pkSorted) {
        const a = Number(data[`${p.kolom_prefix}_atasan`]) || 0, c = Number(data[`${p.kolom_prefix}_celana`]) || 0;
        cells.push(a, c); tot += a + c;
      }
      cells.push(tot, r1(realisasiPoin(data as unknown as LineJahitRow, paketList)));
      return cells;
    });
    const luarTotals = (arr: Row[]) => {
      const paketSums = pkSorted.map(p => {
        let a = 0, c = 0;
        for (const r of arr) { const data = parseRealisasiJson(r.realisasi_json); a += Number(data[`${p.kolom_prefix}_atasan`]) || 0; c += Number(data[`${p.kolom_prefix}_celana`]) || 0; }
        return [a, c] as [number, number];
      });
      const pcs = paketSums.reduce((s, [a, c]) => s + a + c, 0);
      const poin = arr.reduce((s, r) => s + realisasiPoin(parseRealisasiJson(r.realisasi_json) as unknown as LineJahitRow, paketList), 0);
      const foot: (string | number)[] = ['TOTAL', '', '', '', ...paketSums.flat(), pcs, r1(poin)];
      return { foot, pcs, poin };
    };
    const bT = luarTotals(boronganRows);
    const cT = luarTotals(cmtRows);

    const grand = {
      intPcs, intPoin: r1(intPoin),
      borPcs: bT.pcs, borPoin: r1(bT.poin),
      cmtPcs: cT.pcs, cmtPoin: r1(cT.poin),
      allPcs: intPcs + bT.pcs + cT.pcs,
      allPoin: r1(intPoin + bT.poin + cT.poin),
    };

    return {
      internal: { head: internalHead, body: internalBody, foot: internalFoot },
      kedatangan: { head: kedatanganHead, body: kedatanganBody, foot: kedatanganFoot },
      borongan: { head: luarHead, body: buildLuar(boronganRows), foot: bT.foot },
      cmt: { head: luarHead, body: buildLuar(cmtRows), foot: cT.foot },
      grand,
    };
  }

  async function handleExportExcel() {
    setExporting(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const XLSX = (await import('xlsx-js-style')).default as any;
      const sec = buildSections();
      const headStyle = { font: { bold: true }, fill: { fgColor: { rgb: 'E2E8F0' } } };
      const titleStyle = { font: { bold: true, sz: 13 } };
      const footStyle = { font: { bold: true }, fill: { fgColor: { rgb: 'FDE68A' } } };
      const mkSheet = (title: string, head: string[], body: (string | number)[][], foot?: (string | number)[]) => {
        const aoa = [
          [{ v: title, s: titleStyle }],
          head.map(h => ({ v: h, s: headStyle })),
          ...body,
          ...(foot ? [foot.map(c => ({ v: c, s: footStyle }))] : []),
        ];
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(0, head.length - 1) } }];
        return ws;
      };
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, mkSheet(`Line Jahit — ${monthLabel}`, sec.internal.head, sec.internal.body, sec.internal.foot), 'Line Jahit');
      XLSX.utils.book_append_sheet(wb, mkSheet(`Kedatangan Penjahit — ${monthLabel}`, sec.kedatangan.head, sec.kedatangan.body, sec.kedatangan.foot), 'Kedatangan');
      XLSX.utils.book_append_sheet(wb, mkSheet(`Penjahit Borongan — ${monthLabel}`, sec.borongan.head, sec.borongan.body, sec.borongan.foot), 'Borongan');
      XLSX.utils.book_append_sheet(wb, mkSheet(`CMT — ${monthLabel}`, sec.cmt.head, sec.cmt.body, sec.cmt.foot), 'CMT');
      // Sheet Ringkasan — total keseluruhan (internal + luar).
      const g = sec.grand;
      const ringkasanAoa = [
        [{ v: `Ringkasan Total Jahit — ${monthLabel}`, s: titleStyle }],
        ['SEKSI', 'TOTAL PCS', 'TOTAL POIN'].map(h => ({ v: h, s: headStyle })),
        ['Sewing Internal (Line Jahit)', g.intPcs, g.intPoin],
        ['Sewing Luar — Borongan', g.borPcs, g.borPoin],
        ['Sewing Luar — CMT', g.cmtPcs, g.cmtPoin],
        [{ v: 'TOTAL KESELURUHAN', s: footStyle }, { v: g.allPcs, s: footStyle }, { v: g.allPoin, s: footStyle }],
      ];
      const wsR = XLSX.utils.aoa_to_sheet(ringkasanAoa);
      wsR['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }];
      XLSX.utils.book_append_sheet(wb, wsR, 'Ringkasan');
      XLSX.writeFile(wb, `laporan-line-jahit-${month}.xlsx`);
      toast.success('Excel Terunduh', `Laporan Line Jahit ${monthLabel}.`);
    } catch (e) { console.error('Export Excel gagal', e); toast.error('Gagal', 'Export Excel gagal.'); }
    setExporting(false);
  }

  async function handleExportPdf() {
    setExporting(true);
    try {
      const { default: jsPDF } = await import('jspdf');
      const autoTableMod = await import('jspdf-autotable');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const autoTable = (autoTableMod as any).default;
      const sec = buildSections();
      const doc = new jsPDF({ orientation: 'l', unit: 'mm', format: 'a4' });
      doc.setFontSize(16); doc.setFont('helvetica', 'bold');
      doc.text(`LAPORAN LINE JAHIT — ${monthLabel}`, 14, 16);
      doc.setFontSize(9); doc.setFont('helvetica', 'normal');
      doc.text('AYRES Production', 14, 22);
      let y = 28;
      const section = (title: string, head: string[], body: (string | number)[][], foot: (string | number)[], fill: [number, number, number]) => {
        if (y > 185) { doc.addPage(); y = 16; }
        doc.setFontSize(11); doc.setFont('helvetica', 'bold'); doc.text(title, 14, y);
        autoTable(doc, {
          startY: y + 2,
          head: [head],
          body: body.length
            ? body.map(r => r.map(c => String(c)))
            : [[{ content: 'Tidak ada data', colSpan: head.length, styles: { halign: 'center', textColor: 150 } }]],
          foot: body.length ? [foot.map(c => String(c))] : undefined,
          footStyles: { fillColor: [241, 245, 249], textColor: 20, fontStyle: 'bold' },
          theme: 'striped',
          headStyles: { fillColor: fill },
          styles: { fontSize: 7, cellPadding: 1.2 },
          margin: { left: 14, right: 14 },
        });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        y = (doc as any).lastAutoTable.finalY + 7;
      };
      section('Penjahit Internal — Line Jahit', sec.internal.head, sec.internal.body, sec.internal.foot, [30, 64, 175]);
      section('Kedatangan Penjahit', sec.kedatangan.head, sec.kedatangan.body, sec.kedatangan.foot, [124, 58, 237]);
      section('Penjahit Borongan', sec.borongan.head, sec.borongan.body, sec.borongan.foot, [217, 119, 6]);
      section('CMT', sec.cmt.head, sec.cmt.body, sec.cmt.foot, [225, 29, 72]);

      // Total keseluruhan (internal + luar).
      const g = sec.grand;
      if (y > 170) { doc.addPage(); y = 16; }
      doc.setFontSize(11); doc.setFont('helvetica', 'bold'); doc.text('Total Keseluruhan Jahit', 14, y);
      autoTable(doc, {
        startY: y + 2,
        head: [['SEKSI', 'TOTAL PCS', 'TOTAL POIN']],
        body: [
          ['Sewing Internal (Line Jahit)', String(g.intPcs), String(g.intPoin)],
          ['Sewing Luar — Borongan', String(g.borPcs), String(g.borPoin)],
          ['Sewing Luar — CMT', String(g.cmtPcs), String(g.cmtPoin)],
        ],
        foot: [['TOTAL KESELURUHAN', String(g.allPcs), String(g.allPoin)]],
        footStyles: { fillColor: [15, 118, 110], textColor: 255, fontStyle: 'bold' },
        theme: 'grid',
        headStyles: { fillColor: [15, 118, 110] },
        styles: { fontSize: 9 },
        columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' } },
        margin: { left: 14, right: 14 },
      });
      doc.save(`laporan-line-jahit-${month}.pdf`);
      toast.success('PDF Terunduh', `Laporan Line Jahit ${monthLabel}.`);
    } catch (e) { console.error('Export PDF gagal', e); toast.error('Gagal', 'Export PDF gagal.'); }
    setExporting(false);
  }

  const groupedByDate = useMemo(() => {
    const g: Record<string, LineJahitRow[]> = {};
    for (const r of rows) {
      const key = String(r.tanggal).slice(0, 10);
      (g[key] ||= []).push(r);
    }
    return g;
  }, [rows]);

  // Target poin per tanggal — dari beban gaji penjahit ÷ rate dasar.
  // beban_gaji = Σ (jumlah_standar × 100k + jumlah_special × 160k) untuk
  // tanggal itu. target = beban_gaji / BASE_RATE_POIN.
  const targetByDate = useMemo(() => {
    const t: Record<string, number> = {};
    for (const a of attendance) {
      const key = String(a.tanggal).slice(0, 10);
      const beban = (Number(a.jumlah_standar) || 0) * GAJI_STANDAR_PER_HARI
                  + (Number(a.jumlah_special) || 0) * GAJI_SPECIAL_PER_HARI;
      t[key] = (t[key] || 0) + beban / BASE_RATE_POIN;
    }
    return t;
  }, [attendance]);

  // Summary per paket + grand total. Struktur:
  // per: { [paket_id]: { atasan, celana } }
  const summary = useMemo(() => {
    const per: Record<number, { atasan: number; celana: number }> = {};
    let grandAtasan = 0;
    let grandCelana = 0;
    for (const p of paketList) {
      let a = 0;
      let c = 0;
      for (const r of rows) {
        a += Number(r[`${p.kolom_prefix}_atasan`]) || 0;
        c += Number(r[`${p.kolom_prefix}_celana`]) || 0;
      }
      per[p.id] = { atasan: a, celana: c };
      grandAtasan += a;
      grandCelana += c;
    }
    return { per, grandAtasan, grandCelana, grandTotal: grandAtasan + grandCelana };
  }, [rows, paketList]);

  async function addRow() {
    if (!newTanggal) { toast.warning('Validasi', 'Pilih tanggal.'); return; }
    if (!newCustomer.trim()) { toast.warning('Validasi', 'Isi nama customer.'); return; }
    setSaving(true);
    try {
      const payload: Row = { tanggal: newTanggal, customer: newCustomer.trim() };
      for (const p of paketList) {
        payload[`${p.kolom_prefix}_atasan`] = Number(newQty[`${p.kolom_prefix}_atasan`]) || 0;
        payload[`${p.kolom_prefix}_celana`] = Number(newQty[`${p.kolom_prefix}_celana`]) || 0;
      }
      await dbCreate('line_jahit', payload);
      setNewCustomer('');
      setNewQty({});
      await fetchAll();
      toast.success('Row Ditambahkan', `${newCustomer.trim()} tanggal ${fmtDayShort(newTanggal)}.`);
    } catch (e) { toast.error('Gagal', String(e)); }
    setSaving(false);
  }

  async function updateCell(id: number, key: string, val: number) {
    try {
      await dbUpdate('line_jahit', id, { [key]: val });
      setRows(prev => prev.map(r => r.id === id ? { ...r, [key]: val } as LineJahitRow : r));
    } catch (e) { toast.error('Gagal Update', String(e)); }
  }

  async function updateCustomer(id: number, val: string) {
    const trimmed = val.trim();
    if (!trimmed) return;
    try {
      await dbUpdate('line_jahit', id, { customer: trimmed });
      setRows(prev => prev.map(r => r.id === id ? { ...r, customer: trimmed } : r));
    } catch (e) { toast.error('Gagal Update', String(e)); }
  }

  async function saveEditRow(updated: LineJahitRow) {
    setEditSaving(true);
    try {
      const payload: Row = { tanggal: updated.tanggal, customer: updated.customer };
      for (const p of paketList) {
        payload[`${p.kolom_prefix}_atasan`] = Number(updated[`${p.kolom_prefix}_atasan`]) || 0;
        payload[`${p.kolom_prefix}_celana`] = Number(updated[`${p.kolom_prefix}_celana`]) || 0;
      }
      await dbUpdate('line_jahit', updated.id, payload);
      setEditingRow(null);
      await fetchAll();
      toast.success('Baris Diperbarui', `${updated.customer} berhasil diupdate.`);
    } catch (e) { toast.error('Gagal Update', String(e)); }
    setEditSaving(false);
  }

  async function deleteRow(id: number, customer: string) {
    const yes = await toast.confirm({
      title: 'Hapus Row?',
      message: `Baris "${customer}" akan dihapus permanen.`,
      type: 'danger',
      confirmText: 'Ya, Hapus',
    });
    if (!yes) return;
    try {
      await dbDelete('line_jahit', id);
      await fetchAll();
      toast.deleted('Row Dihapus');
    } catch (e) { toast.error('Gagal', String(e)); }
  }

  async function handlePaketAdded() {
    setShowAddPaket(false);
    await fetchAll();
    toast.success('Paket Ditambahkan', 'Header baru muncul di tabel.');
  }

  async function handleDeletePaket(p: Paket) {
    const yes = await toast.confirm({
      title: `Hapus paket "${p.nama}"?`,
      message: `Kolom ${p.kolom_prefix}_atasan dan ${p.kolom_prefix}_celana akan dihapus permanen dari database. Semua qty ${p.nama} di seluruh baris akan hilang.`,
      type: 'danger',
      confirmText: 'Ya, Hapus Paket',
    });
    if (!yes) return;
    try {
      const res = await fetch(`/api/line-jahit/hapus-paket?id=${p.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error('Gagal', data.error || 'Gagal hapus paket.');
      } else {
        await fetchAll();
        toast.deleted(`Paket ${p.nama} dihapus`);
      }
    } catch (e) { toast.error('Gagal', String(e)); }
  }

  const paketCount = paketList.length;
  const bodyColCount = 6 + paketCount * 2; // TANGGAL + CUSTOMER + qty + TARGET + REALISASI + SELISIH + AKSI

  if (loading) return (
    <div className="space-y-4">
      <div className="h-32 bg-white/[0.03] rounded-2xl animate-pulse" />
      <div className="h-64 bg-white/[0.03] rounded-2xl animate-pulse" />
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-br from-cyan-500/[0.14] via-blue-500/[0.06] to-transparent p-5 sm:p-6">
        <div aria-hidden className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-cyan-500/10 blur-3xl pointer-events-none" />
        <div className="relative title-row">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-cyan-500/25 to-cyan-500/5 border border-cyan-500/25 grid place-items-center shrink-0">
              <svg className="w-5 h-5 text-cyan-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 6.878V6a2.25 2.25 0 012.25-2.25h7.5A2.25 2.25 0 0118 6v.878m-12 0c.235-.083.487-.128.75-.128h10.5c.263 0 .515.045.75.128m-12 0A2.25 2.25 0 004.5 9v.878m13.5-3A2.25 2.25 0 0119.5 9v.878m0 0a2.246 2.246 0 00-.75-.128H5.25c-.263 0-.515.045-.75.128m15 0A2.25 2.25 0 0121 12v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6c0-.98.626-1.813 1.5-2.122" />
              </svg>
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">Line Jahit · {monthLabel}</h1>
              <p className="text-[13px] text-slate-300 mt-0.5">
                Catatan jahit internal per tanggal + customer. {paketCount} paket × 2 tipe (Atasan/Celana).
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider hidden sm:block">Bulan</label>
            <input
              type="month"
              value={month}
              onChange={e => setMonth(e.target.value)}
              className="bg-[#111827] border border-white/10 text-white text-sm rounded-xl px-3 py-2 focus:outline-none focus:border-cyan-500/40 date-input"
            />
            <button
              onClick={() => setMonth(currentYm())}
              className="text-xs font-medium text-slate-300 hover:text-white px-3 py-2 rounded-xl border border-white/10 bg-[#111827] hover:bg-white/[0.04] transition-colors"
            >
              Bulan Ini
            </button>
            <button
              onClick={handleExportExcel}
              disabled={exporting}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-green-700 hover:bg-green-600 disabled:opacity-50 px-3 py-2 rounded-xl transition-colors shadow-lg shadow-green-700/20"
              title="Export semua (Line Jahit, Kedatangan, Borongan, CMT) ke Excel"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>
              {exporting ? '...' : 'Excel'}
            </button>
            <button
              onClick={handleExportPdf}
              disabled={exporting}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 disabled:opacity-50 px-3 py-2 rounded-xl transition-colors shadow-lg shadow-red-500/20"
              title="Export semua (Line Jahit, Kedatangan, Borongan, CMT) ke PDF"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>
              {exporting ? '...' : 'PDF'}
            </button>
            <button
              onClick={() => setShowAddPaket(true)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 px-3 py-2 rounded-xl transition-colors shadow-lg shadow-emerald-500/20"
              title="Tambah header paket baru (misal: WARRIOR)"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.25}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
              Tambah Header
            </button>
          </div>
        </div>
      </div>

      {/* Sub-menu tabs — grup PENJAHIT INTERNAL (Line Jahit + Kedatangan) di
          kiri, lalu grup Borongan + CMT. */}
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-widest text-cyan-300/80 mb-1.5 px-1">Penjahit Internal</div>
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#111827] border border-white/[0.06]">
            <button
              onClick={() => setActiveMenu('line-jahit')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                activeMenu === 'line-jahit'
                  ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                  : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              Line Jahit
            </button>
            <button
              onClick={() => setActiveMenu('kedatangan')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                activeMenu === 'kedatangan'
                  ? 'bg-violet-600 text-white shadow-lg shadow-violet-500/20'
                  : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              Kedatangan Penjahit
            </button>
          </div>
        </div>
        <div>
          <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-1.5 px-1">Penjahit Luar</div>
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#111827] border border-white/[0.06]">
            <button
              onClick={() => setActiveMenu('borongan')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                activeMenu === 'borongan'
                  ? 'bg-amber-600 text-white shadow-lg shadow-amber-500/20'
                  : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              Penjahit Borongan
            </button>
            <button
              onClick={() => setActiveMenu('cmt')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                activeMenu === 'cmt'
                  ? 'bg-rose-600 text-white shadow-lg shadow-rose-500/20'
                  : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              CMT
            </button>
          </div>
        </div>
      </div>

      {activeMenu === 'line-jahit' && (
      <>
      {/* Form Tambah Baris — full width (Kedatangan pindah ke sidebar) */}
      <div className="rounded-2xl bg-[#111827] border border-white/[0.06] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-cyan-500/15 border border-cyan-500/25 grid place-items-center">
            <svg className="w-4 h-4 text-cyan-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
          </div>
          <p className="text-sm font-semibold text-white">Tambah Baris Baru</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Tanggal *</label>
            <input
              type="date"
              value={newTanggal}
              onChange={e => setNewTanggal(e.target.value)}
              min={`${month}-01`}
              max={`${month}-31`}
              className="w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-cyan-500/40 date-input"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Customer *</label>
            <input
              type="text"
              value={newCustomer}
              onChange={e => setNewCustomer(e.target.value)}
              placeholder="Nama customer..."
              className="w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-cyan-500/40"
            />
          </div>
        </div>

        {/* Qty per paket — dinamis, auto-wrap */}
        <div className="flex flex-wrap gap-3">
          {paketList.map(p => (
            <div key={p.id} className="flex-1 min-w-[220px]">
              <QtyBlock
                title={p.nama}
                palette={paketColor(p.urutan)}
                atasan={newQty[`${p.kolom_prefix}_atasan`] || ''}
                celana={newQty[`${p.kolom_prefix}_celana`] || ''}
                onAtasan={v => setNewQty(pr => ({ ...pr, [`${p.kolom_prefix}_atasan`]: v }))}
                onCelana={v => setNewQty(pr => ({ ...pr, [`${p.kolom_prefix}_celana`]: v }))}
              />
            </div>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => { setNewTanggal(''); setNewCustomer(''); setNewQty({}); }}
            disabled={saving}
            className="text-sm font-medium text-slate-400 hover:text-white border border-white/10 hover:bg-white/[0.04] disabled:opacity-40 px-4 py-2 rounded-lg transition-colors"
          >
            Reset
          </button>
          <button
            onClick={addRow}
            disabled={saving}
            className="inline-flex items-center gap-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors shadow-lg shadow-cyan-500/20"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.25}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
            {saving ? 'Menyimpan...' : 'Tambah Baris'}
          </button>
        </div>
      </div>

      {/* Tabel Line Jahit — full width */}
      <div className="@container rounded-2xl bg-[#111827] border border-white/[0.06]">
          <div className="rounded-t-2xl px-4 py-2 bg-[var(--surface-1)] text-[var(--text)] border-b border-[var(--border)] font-bold text-sm tracking-wide">
            BULAN {monthLabel}
          </div>

          {/* Kartu sempit: tabel dapat wadah geser sendiri (header tetap sticky di
              dalamnya). Kartu lebar: overflow dibiarkan visible, supaya header
              sticky mengikuti gulir halaman seperti biasa. */}
          <div className="@max-4xl:overflow-auto @max-4xl:max-h-[75dvh] short:max-h-none">
          <table className="w-full min-w-[720px] text-sm border-collapse">
              <thead style={{ position: 'sticky', top: 0, zIndex: 40 }}>
                <tr className="text-[var(--text)]">
                  <th rowSpan={3} className="bg-rose-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold w-24 align-middle">TANGGAL</th>
                  <th rowSpan={3} className="bg-rose-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold align-middle">CUSTOMER</th>
                  <th colSpan={paketCount * 2} className="bg-orange-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold">PAKET</th>
                  <th rowSpan={3} className="bg-emerald-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold w-20 align-middle">TARGET</th>
                  <th rowSpan={3} className="bg-sky-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold w-20 align-middle">REALISASI</th>
                  <th rowSpan={3} className="bg-amber-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold w-20 align-middle">SELISIH</th>
                  <th rowSpan={3} className="bg-rose-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold w-20 align-middle"></th>
                </tr>
                <tr className="text-[var(--text)]">
                  {paketList.map(p => {
                    const c = paketColor(p.urutan);
                    return (
                      <th key={p.id} colSpan={2} className={`${c.tableHead} border border-[var(--border)] px-2 py-1.5 text-center font-semibold relative`}>
                        <div className="leading-tight">{p.nama}</div>
                        <div className="text-[9px] font-normal text-slate-500 leading-tight" title={`Rate atasan ${fmtRupiah(p.rate_atasan)} · celana ${fmtRupiah(p.rate_celana)}`}>
                          {fmtPoin(poinAtasan(p))} / {fmtPoin(poinCelana(p))} poin
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeletePaket(p)}
                          title={`Hapus paket ${p.nama}`}
                          className="tap absolute top-0.5 right-0.5 text-rose-600 hover:text-white hover:bg-rose-500 rounded p-0.5 opacity-40 hover:opacity-100 transition-all"
                        >
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </th>
                    );
                  })}
                </tr>
                <tr className="text-[var(--text-muted)] text-xs">
                  {paketList.flatMap(p => {
                    const c = paketColor(p.urutan);
                    return [
                      <th key={`${p.id}-a`} className={`${c.tableSub} border border-[var(--border)] px-1.5 py-1 text-center font-medium w-16`}>ATASAN</th>,
                      <th key={`${p.id}-c`} className={`${c.tableSub} border border-[var(--border)] px-1.5 py-1 text-center font-medium w-16`}>CELANA</th>,
                    ];
                  })}
                </tr>
              </thead>
              <tbody>
                {Object.keys(groupedByDate).length === 0 ? (
                  <tr>
                    <td colSpan={bodyColCount} className="border border-[var(--border)] px-3 py-8 text-center text-sm text-slate-500 bg-[var(--surface-1)]">
                      Belum ada data untuk bulan ini. Tambah baris di atas.
                    </td>
                  </tr>
                ) : (
                  Object.entries(groupedByDate).map(([date, group]) => (
                    group.map((r, i) => (
                      <tr key={r.id} className="bg-[var(--surface-1)] hover:bg-[var(--surface-2)] text-[var(--text)] text-sm">
                        {i === 0 && (
                          <td rowSpan={group.length} className="border border-[var(--border)] px-2 py-2 text-center text-[var(--text-muted)] font-medium align-middle">
                            {fmtDayShort(date)}
                          </td>
                        )}
                        <td className="border border-[var(--border)] px-2 py-1">
                          <input
                            type="text"
                            defaultValue={r.customer}
                            onBlur={e => {
                              if (e.target.value !== r.customer) updateCustomer(r.id, e.target.value);
                            }}
                            className="w-full bg-transparent focus:bg-[var(--surface-2)] focus:outline-none px-1 py-0.5 rounded"
                          />
                        </td>
                        {paketList.flatMap(p => {
                          const keyA = `${p.kolom_prefix}_atasan`;
                          const keyC = `${p.kolom_prefix}_celana`;
                          return [
                            <td key={`${p.id}-a`} className="border border-[var(--border)] px-1 py-1 text-center">
                              <QtyCell
                                value={Number(r[keyA]) || 0}
                                onCommit={val => updateCell(r.id, keyA, val)}
                              />
                            </td>,
                            <td key={`${p.id}-c`} className="border border-[var(--border)] px-1 py-1 text-center">
                              <QtyCell
                                value={Number(r[keyC]) || 0}
                                onCommit={val => updateCell(r.id, keyC, val)}
                              />
                            </td>,
                          ];
                        })}
                        {i === 0 && (
                          <td rowSpan={group.length} className="border border-[var(--border)] px-2 py-1 text-center align-middle tabular-nums font-semibold text-[var(--success)] bg-emerald-500/15" title={`Target poin harian = beban gaji ÷ ${BASE_RATE_POIN}`}>
                            {(targetByDate[date] || 0) > 0
                              ? fmtPoin(targetByDate[date])
                              : <span className="text-slate-300 font-normal">—</span>}
                          </td>
                        )}
                        {i === 0 && (() => {
                          const totalRp = group.reduce((s, gr) => s + realisasiPoin(gr, paketList), 0);
                          return (
                            <td rowSpan={group.length} className="border border-[var(--border)] px-2 py-1 text-center align-middle tabular-nums font-semibold text-[var(--info)] bg-sky-500/15" title={`Realisasi harian = Σ qty × poin`}>
                              {totalRp > 0 ? fmtPoin(totalRp) : <span className="text-slate-300 font-normal">—</span>}
                            </td>
                          );
                        })()}
                        {i === 0 && (() => {
                          const tgt = targetByDate[date] || 0;
                          const totalRp = group.reduce((s, gr) => s + realisasiPoin(gr, paketList), 0);
                          if (tgt === 0 && totalRp === 0) {
                            return (
                              <td rowSpan={group.length} className="border border-[var(--border)] px-2 py-1 text-center align-middle text-slate-300">—</td>
                            );
                          }
                          const diff = totalRp - tgt;
                          const isPositive = diff >= 0;
                          const cls = isPositive
                            ? 'bg-emerald-500/15 text-[var(--success)]'
                            : 'bg-rose-500/15 text-[var(--danger)]';
                          const sign = isPositive ? '+' : '−';
                          return (
                            <td rowSpan={group.length} className={`border border-[var(--border)] px-2 py-1 text-center align-middle tabular-nums font-bold ${cls}`} title={`Selisih = Realisasi − Target`}>
                              {sign}{fmtPoin(Math.abs(diff))}
                            </td>
                          );
                        })()}
                        <td className="border border-[var(--border)] px-1 py-1 text-center">
                          <div className="flex items-center justify-center gap-0.5">
                            <button
                              onClick={() => setEditingRow(r)}
                              className="text-[var(--warning)] hover:text-[var(--warning)] p-1 rounded hover:bg-amber-500/10"
                              title="Edit baris"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0115.75 21H5.25A2.25 2.25 0 013 18.75V8.25A2.25 2.25 0 015.25 6H10" />
                              </svg>
                            </button>
                            <button
                              onClick={() => deleteRow(r.id, r.customer)}
                              className="text-rose-500 hover:text-[var(--danger)] p-1 rounded hover:bg-rose-500/10"
                              title="Hapus baris"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                              </svg>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  ))
                )}
              </tbody>
              {rows.length > 0 && (
                <tfoot>
                  <tr className="bg-yellow-500/25 text-[var(--text)] text-sm font-bold">
                    <td colSpan={2} className="border border-[var(--border)] px-3 py-2 text-center uppercase tracking-wide">Total</td>
                    {paketList.flatMap(p => {
                      const s = summary.per[p.id] || { atasan: 0, celana: 0 };
                      return [
                        <td key={`${p.id}-a`} className="border border-[var(--border)] px-2 py-2 text-center">{s.atasan}</td>,
                        <td key={`${p.id}-c`} className="border border-[var(--border)] px-2 py-2 text-center">{s.celana}</td>,
                      ];
                    })}
                    <td className="border border-[var(--border)] px-2 py-2 text-center tabular-nums text-[var(--success)]">
                      {fmtPoin(Object.values(targetByDate).reduce((a, b) => a + b, 0))}
                    </td>
                    <td className="border border-[var(--border)] px-2 py-2 text-center tabular-nums text-[var(--info)]">
                      {fmtPoin(rows.reduce((s, r) => s + realisasiPoin(r, paketList), 0))}
                    </td>
                    {(() => {
                      const totalTgt = Object.values(targetByDate).reduce((a, b) => a + b, 0);
                      const totalRp = rows.reduce((s, r) => s + realisasiPoin(r, paketList), 0);
                      const diff = totalRp - totalTgt;
                      const isPositive = diff >= 0;
                      const cls = isPositive ? 'text-[var(--success)]' : 'text-[var(--danger)]';
                      const sign = isPositive ? '+' : '−';
                      return (
                        <td className={`border border-[var(--border)] px-2 py-2 text-center tabular-nums ${cls}`}>
                          {sign}{fmtPoin(Math.abs(diff))}
                        </td>
                      );
                    })()}
                    <td className="border border-[var(--border)] px-1 py-2"></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
      </div>

      {/* Summary panel — di bawah tabel Line Jahit */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="rounded-2xl overflow-x-auto border border-white/[0.06]">
          <div className="bg-yellow-500/25 text-[var(--text)] text-center py-2 font-bold text-sm">
            PENJAHIT INTERNAL BULAN {monthLabel.split(' ')[0]}
          </div>
          <table className="w-full text-sm bg-[var(--surface-1)] text-[var(--text)]">
            <tbody>
              {paketList.map(p => {
                const c = paketColor(p.urutan);
                const s = summary.per[p.id] || { atasan: 0, celana: 0 };
                return (
                  <FragmentRow key={p.id} paket={p} palette={c} atasan={s.atasan} celana={s.celana} />
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="rounded-2xl overflow-x-auto border border-orange-500/40">
          <div className="bg-orange-500/40 text-[var(--text)] text-center py-2 font-bold text-sm uppercase tracking-wider">
            Grand Total
          </div>
          <table className="w-full text-sm bg-orange-500/20 text-[var(--text)]">
            <tbody>
              <tr>
                <td className="border border-[var(--border)] px-3 py-2 font-semibold">GRAND TOTAL ATASAN</td>
                <td className="border border-[var(--border)] px-3 py-2 text-right font-bold tabular-nums">{summary.grandAtasan}</td>
              </tr>
              <tr>
                <td className="border border-[var(--border)] px-3 py-2 font-semibold">GRAND TOTAL CELANA</td>
                <td className="border border-[var(--border)] px-3 py-2 text-right font-bold tabular-nums">{summary.grandCelana}</td>
              </tr>
              <tr>
                <td className="border border-[var(--border)] px-3 py-2 font-bold uppercase">Grand Total</td>
                <td className="border border-[var(--border)] px-3 py-2 text-right font-bold tabular-nums text-lg">{summary.grandTotal}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      </>
      )}

      {activeMenu === 'kedatangan' && (
        <KedatanganView month={month} onSubmitted={fetchAll} />
      )}

      {activeMenu === 'borongan' && (
        <BoronganCmtView table="penjahit_borongan" title="Penjahit Borongan" accent="amber" month={month} paketList={paketList} />
      )}
      {activeMenu === 'cmt' && (
        <BoronganCmtView table="cmt" title="CMT" accent="rose" month={month} paketList={paketList} />
      )}

      {editingRow && (
        <EditRowModal
          row={editingRow}
          paketList={paketList}
          saving={editSaving}
          onCancel={() => setEditingRow(null)}
          onSave={saveEditRow}
        />
      )}

      {showAddPaket && (
        <AddPaketModal
          onCancel={() => setShowAddPaket(false)}
          onAdded={handlePaketAdded}
        />
      )}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────
   Sub-komponen tabel summary (2 baris per paket). Dipisah supaya JSX
   parent tidak crowded — logic-nya cuma render 2 <tr> berturut-turut.
   ───────────────────────────────────────────────────────────────────── */
function FragmentRow({ paket, palette, atasan, celana }: {
  paket: Paket; palette: PaletteEntry; atasan: number; celana: number;
}) {
  return (
    <>
      <tr>
        <td rowSpan={2} className={`${palette.tableHead} border border-[var(--border)] px-3 py-2 font-bold text-center align-middle`}>{paket.nama}</td>
        <td className={`${palette.tableSub} border border-[var(--border)] px-3 py-2`}>ATASAN</td>
        <td className="border border-[var(--border)] px-3 py-2 text-right font-bold tabular-nums">{atasan}</td>
      </tr>
      <tr>
        <td className={`${palette.tableSub} border border-[var(--border)] px-3 py-2`}>CELANA</td>
        <td className="border border-[var(--border)] px-3 py-2 text-right font-bold tabular-nums">{celana}</td>
      </tr>
    </>
  );
}

/* ─────────────────────────────────────────────────────────────────────
   EditRowModal — dinamis mengikuti paketList, jadi kolom baru otomatis
   muncul di form edit tanpa perlu ubah komponen.
   ───────────────────────────────────────────────────────────────────── */
function EditRowModal({
  row, paketList, saving, onCancel, onSave,
}: {
  row: LineJahitRow;
  paketList: Paket[];
  saving: boolean;
  onCancel: () => void;
  onSave: (updated: LineJahitRow) => void;
}) {
  const [tanggal, setTanggal] = useState(String(row.tanggal).slice(0, 10));
  const [customer, setCustomer] = useState(row.customer);
  const [qty, setQty] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const p of paketList) {
      init[`${p.kolom_prefix}_atasan`] = String(row[`${p.kolom_prefix}_atasan`] || '');
      init[`${p.kolom_prefix}_celana`] = String(row[`${p.kolom_prefix}_celana`] || '');
    }
    return init;
  });

  function handleSubmit() {
    if (!tanggal || !customer.trim()) return;
    const updated: LineJahitRow = { ...row, tanggal, customer: customer.trim() };
    for (const p of paketList) {
      updated[`${p.kolom_prefix}_atasan`] = Number(qty[`${p.kolom_prefix}_atasan`]) || 0;
      updated[`${p.kolom_prefix}_celana`] = Number(qty[`${p.kolom_prefix}_celana`]) || 0;
    }
    onSave(updated);
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={saving ? undefined : onCancel} />
      <div className="relative bg-[#1a1f35] border border-white/[0.08] rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden animate-toast-in">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.06] bg-gradient-to-r from-amber-500/[0.10] to-transparent">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/25 grid place-items-center">
              <svg className="w-5 h-5 text-amber-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0115.75 21H5.25A2.25 2.25 0 013 18.75V8.25A2.25 2.25 0 015.25 6H10" />
              </svg>
            </div>
            <div>
              <h3 className="text-lg font-bold text-white">Edit Baris</h3>
              <p className="text-xs text-slate-500 mt-0.5">Ubah tanggal, customer, atau qty per paket.</p>
            </div>
          </div>
          <button onClick={onCancel} disabled={saving} className="text-slate-500 hover:text-white transition-colors p-1.5 hover:bg-white/[0.05] rounded-lg disabled:opacity-50">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6 space-y-4 max-h-[70dvh] overflow-y-auto">
          <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Tanggal *</label>
              <input
                type="date"
                value={tanggal}
                onChange={e => setTanggal(e.target.value)}
                className="w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-amber-500/40 date-input"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Customer *</label>
              <input
                type="text"
                value={customer}
                onChange={e => setCustomer(e.target.value)}
                placeholder="Nama customer..."
                className="w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-amber-500/40"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            {paketList.map(p => (
              <div key={p.id} className="flex-1 min-w-[220px]">
                <QtyBlock
                  title={p.nama}
                  palette={paketColor(p.urutan)}
                  atasan={qty[`${p.kolom_prefix}_atasan`] || ''}
                  celana={qty[`${p.kolom_prefix}_celana`] || ''}
                  onAtasan={v => setQty(pr => ({ ...pr, [`${p.kolom_prefix}_atasan`]: v }))}
                  onCelana={v => setQty(pr => ({ ...pr, [`${p.kolom_prefix}_celana`]: v }))}
                />
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-white/[0.06] bg-white/[0.015]">
          <button onClick={onCancel} disabled={saving}
            className="px-5 py-2.5 rounded-xl border border-white/10 text-sm font-medium text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors disabled:opacity-50">
            Batal
          </button>
          <button onClick={handleSubmit} disabled={saving || !tanggal || !customer.trim()}
            className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors shadow-lg shadow-amber-500/20">
            {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────
   AddPaketModal — dialog untuk tambah paket baru. Input nama →
   hitung preview kolom prefix (informational) → panggil endpoint.
   ───────────────────────────────────────────────────────────────────── */
function AddPaketModal({ onCancel, onAdded }: {
  onCancel: () => void;
  onAdded: () => void;
}) {
  const toast = useToast();
  const [nama, setNama] = useState('');
  const [rateAtasan, setRateAtasan] = useState('5000');
  const [rateCelana, setRateCelana] = useState('5000');
  const [saving, setSaving] = useState(false);

  const preview = nama
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);

  const valid = /^[a-z][a-z0-9_]{0,23}$/.test(preview);
  const nA = Number(rateAtasan) || 0;
  const nC = Number(rateCelana) || 0;
  const rateValid = nA >= 100 && nA <= 1000000 && nC >= 100 && nC <= 1000000;

  async function handleApply() {
    if (!nama.trim()) { toast.warning('Validasi', 'Isi nama paket.'); return; }
    if (!valid) { toast.warning('Validasi', 'Nama harus dimulai huruf latin (a-z).'); return; }
    if (!rateValid) { toast.warning('Validasi', 'Rate harus antara 100 dan 1.000.000.'); return; }
    setSaving(true);
    try {
      const res = await fetch('/api/line-jahit/tambah-paket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nama: nama.trim(), rate_atasan: nA, rate_celana: nC }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error('Gagal', data.error || 'Gagal tambah paket.');
      } else {
        onAdded();
      }
    } catch (e) {
      toast.error('Gagal', String(e));
    }
    setSaving(false);
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={saving ? undefined : onCancel} />
      <div className="relative bg-[#1a1f35] border border-white/[0.08] rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-toast-in">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.06] bg-gradient-to-r from-emerald-500/[0.10] to-transparent">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/25 grid place-items-center">
              <svg className="w-5 h-5 text-emerald-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
            </div>
            <div>
              <h3 className="text-lg font-bold text-white">Tambah Header Paket</h3>
              <p className="text-xs text-slate-500 mt-0.5">Header baru akan muncul di semua baris.</p>
            </div>
          </div>
          <button onClick={onCancel} disabled={saving} className="text-slate-500 hover:text-white transition-colors p-1.5 hover:bg-white/[0.05] rounded-lg disabled:opacity-50">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Nama Paket *</label>
            <input
              type="text"
              value={nama}
              onChange={e => setNama(e.target.value)}
              placeholder="Contoh: WARRIOR"
              autoFocus
              className="w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-emerald-500/40"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Rate Atasan (Rp)</label>
              <input
                type="text"
                inputMode="numeric"
                value={rateAtasan}
                onChange={e => setRateAtasan(e.target.value.replace(/\D/g, ''))}
                placeholder="5000"
                className="w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-emerald-500/40 tabular-nums"
              />
              <p className="text-[10px] text-slate-500 mt-1">= {fmtPoin(nA / BASE_RATE_POIN)} poin</p>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Rate Celana (Rp)</label>
              <input
                type="text"
                inputMode="numeric"
                value={rateCelana}
                onChange={e => setRateCelana(e.target.value.replace(/\D/g, ''))}
                placeholder="5000"
                className="w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-emerald-500/40 tabular-nums"
              />
              <p className="text-[10px] text-slate-500 mt-1">= {fmtPoin(nC / BASE_RATE_POIN)} poin</p>
            </div>
          </div>

          {nama && (
            <div className="text-[11px] text-slate-500 space-y-1">
              <div>Preview kolom: <span className="font-mono text-slate-300">{preview}_atasan</span>, <span className="font-mono text-slate-300">{preview}_celana</span></div>
              {!valid && (
                <div className="text-rose-400">Nama harus dimulai huruf latin (a-z).</div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-white/[0.06] bg-white/[0.015]">
          <button onClick={onCancel} disabled={saving}
            className="px-5 py-2.5 rounded-xl border border-white/10 text-sm font-medium text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors disabled:opacity-50">
            Batal
          </button>
          <button onClick={handleApply} disabled={saving || !valid || !rateValid}
            className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors shadow-lg shadow-emerald-500/20">
            {saving ? 'Menambahkan...' : 'Apply'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────
   KedatanganPenjahitForm — form kecil di sebelah Tambah Baris.
   Input tanggal + jumlah_standar + jumlah_special, submit ke tabel
   penjahit_attendance. Append-only log: tiap submit bikin row baru.
   ───────────────────────────────────────────────────────────────────── */
function KedatanganPenjahitForm({ defaultMonth, onSubmitted }: {
  defaultMonth: string;
  onSubmitted: () => void | Promise<void>;
}) {
  const toast = useToast();
  const [tanggal, setTanggal] = useState('');
  const [standar, setStandar] = useState('');
  const [special, setSpecial] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit() {
    if (!tanggal) { toast.warning('Validasi', 'Pilih tanggal.'); return; }
    const nStandar = Number(standar) || 0;
    const nSpecial = Number(special) || 0;
    if (nStandar === 0 && nSpecial === 0) {
      toast.warning('Validasi', 'Isi setidaknya salah satu jumlah penjahit.');
      return;
    }
    setSaving(true);
    try {
      await dbCreate('penjahit_attendance', {
        tanggal,
        jumlah_standar: nStandar,
        jumlah_special: nSpecial,
      });
      setTanggal('');
      setStandar('');
      setSpecial('');
      await onSubmitted();
      toast.success('Kedatangan Dicatat', `${nStandar + nSpecial} penjahit datang.`);
    } catch (e) { toast.error('Gagal', String(e)); }
    setSaving(false);
  }

  return (
    <div className="rounded-2xl bg-[#111827] border border-white/[0.06] p-5 space-y-4 h-fit">
      <div className="flex items-center gap-2">
        <div className="w-7 h-7 rounded-lg bg-violet-500/15 border border-violet-500/25 grid place-items-center">
          <svg className="w-4 h-4 text-violet-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
          </svg>
        </div>
        <div>
          <p className="text-sm font-semibold text-white leading-tight">Pencatatan Kedatangan Penjahit</p>
          <p className="text-[11px] text-slate-500">Log jumlah penjahit yang datang.</p>
        </div>
      </div>

      <div className="space-y-3">
        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Tanggal *</label>
          <input
            type="date"
            value={tanggal}
            onChange={e => setTanggal(e.target.value)}
            min={`${defaultMonth}-01`}
            max={`${defaultMonth}-31`}
            className="w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-violet-500/40 date-input"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Jumlah Penjahit Standar</label>
          <input
            type="text"
            inputMode="numeric"
            value={standar}
            onChange={e => setStandar(e.target.value.replace(/\D/g, ''))}
            placeholder="0"
            className="w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-violet-500/40 tabular-nums"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Jumlah Penjahit Special</label>
          <input
            type="text"
            inputMode="numeric"
            value={special}
            onChange={e => setSpecial(e.target.value.replace(/\D/g, ''))}
            placeholder="0"
            className="w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-violet-500/40 tabular-nums"
          />
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={() => { setTanggal(''); setStandar(''); setSpecial(''); }}
          disabled={saving}
          className="text-sm font-medium text-slate-400 hover:text-white border border-white/10 hover:bg-white/[0.04] disabled:opacity-40 px-4 py-2 rounded-lg transition-colors"
        >
          Reset
        </button>
        <button
          onClick={submit}
          disabled={saving}
          className="inline-flex items-center gap-2 bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors shadow-lg shadow-violet-500/20"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.25}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
          {saving ? 'Menyimpan...' : 'Catat'}
        </button>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────
   KedatanganView — sub-tab Kedatangan Penjahit di menu Line Jahit.
   Cuma menampilkan FORM Pencatatan Kedatangan. History, rate gaji,
   dan total gaji sudah dipindah ke menu Analisa · Line Jahit.
   ───────────────────────────────────────────────────────────────────── */
function KedatanganView({ month, onSubmitted }: {
  month: string;
  onSubmitted: () => void | Promise<void>;
}) {
  return (
    <div className="max-w-lg">
      <KedatanganPenjahitForm defaultMonth={month} onSubmitted={onSubmitted} />
    </div>
  );
}


// Inline editable numeric cell.
function QtyCell({ value, onCommit }: { value: number; onCommit: (val: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [local, setLocal] = useState(String(value || ''));

  useEffect(() => { setLocal(String(value || '')); }, [value]);

  if (editing) {
    return (
      <input
        type="text"
        inputMode="numeric"
        autoFocus
        value={local}
        onChange={e => setLocal(e.target.value.replace(/\D/g, ''))}
        onBlur={() => {
          setEditing(false);
          const n = Number(local) || 0;
          if (n !== value) onCommit(n);
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); }
          if (e.key === 'Escape') { setLocal(String(value || '')); setEditing(false); }
        }}
        className="w-full bg-transparent text-center focus:outline-none focus:bg-[var(--surface-2)] rounded tabular-nums"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      className="w-full text-center hover:bg-[var(--surface-2)] rounded px-1 py-0.5 tabular-nums"
    >
      {value > 0 ? value : <span className="text-slate-300">—</span>}
    </button>
  );
}

// Blok inputan qty per paket. Palette dilewatkan dari parent (sesuai
// urutan paket) supaya paket baru dapat warna otomatis.
function QtyBlock({
  title, palette, atasan, celana, onAtasan, onCelana,
}: {
  title: string;
  palette: PaletteEntry;
  atasan: string;
  celana: string;
  onAtasan: (v: string) => void;
  onCelana: (v: string) => void;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] overflow-hidden h-full">
      <div className={`px-3 py-1.5 border-b ${palette.formHead} text-[11px] font-bold uppercase tracking-widest text-center`}>
        {title}
      </div>
      <div className="grid grid-cols-2 gap-2 p-2">
        <label className="block">
          <span className="block text-[10px] font-medium text-slate-500 mb-1 text-center">Atasan</span>
          <input
            type="text"
            inputMode="numeric"
            value={atasan}
            onChange={e => onAtasan(e.target.value.replace(/\D/g, ''))}
            placeholder="0"
            className={`w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-2 py-1.5 focus:outline-none ${palette.formRing} text-center tabular-nums`}
          />
        </label>
        <label className="block">
          <span className="block text-[10px] font-medium text-slate-500 mb-1 text-center">Celana</span>
          <input
            type="text"
            inputMode="numeric"
            value={celana}
            onChange={e => onCelana(e.target.value.replace(/\D/g, ''))}
            placeholder="0"
            className={`w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-2 py-1.5 focus:outline-none ${palette.formRing} text-center tabular-nums`}
          />
        </label>
      </div>
    </div>
  );
}

/* ═══ Penjahit Borongan / CMT — input realisasi per penjahit + WO ═══
   Sama seperti Line Jahit (penjahit internal) tapi field-nya tanggal, nama
   penjahit, nama WO, + realisasi qty per paket (kartu QtyBlock). realisasi
   disimpan sebagai realisasi_json ({prefix_atasan/celana: number}). */
const BORONGAN_ACCENT: Record<'amber' | 'rose', { btn: string; ring: string }> = {
  amber: { btn: 'bg-amber-600 hover:bg-amber-500 shadow-amber-500/20', ring: 'focus:border-amber-500/40' },
  rose: { btn: 'bg-rose-600 hover:bg-rose-500 shadow-rose-500/20', ring: 'focus:border-rose-500/40' },
};

function parseRealisasi(raw: unknown): Record<string, number> {
  try {
    const o = JSON.parse(String(raw || '{}'));
    return o && typeof o === 'object' ? (o as Record<string, number>) : {};
  } catch { return {}; }
}

function BoronganCmtView({ table, title, accent, month, paketList }: {
  table: 'penjahit_borongan' | 'cmt';
  title: string;
  accent: 'amber' | 'rose';
  month: string;
  paketList: Paket[];
}) {
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [tanggal, setTanggal] = useState('');
  const [namaPenjahit, setNamaPenjahit] = useState('');
  const [namaWo, setNamaWo] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const a = BORONGAN_ACCENT[accent];

  const monthLabel = (() => {
    const [y, m] = month.split('-').map(Number);
    return `${BULAN_ID[(m || 1) - 1]?.toUpperCase() || ''} ${y || ''}`;
  })();

  const fetchRows = useCallback(async () => {
    setLoading(true);
    try {
      const all = await dbGet<Row>(table).catch(() => []);
      setRows((all as Row[])
        .filter(r => String(r.tanggal || '').slice(0, 7) === month)
        .sort((x, y) => String(y.tanggal).localeCompare(String(x.tanggal)) || Number(y.id) - Number(x.id)));
    } catch { setRows([]); }
    setLoading(false);
  }, [table, month]);
  useEffect(() => { fetchRows(); }, [fetchRows]);

  async function save() {
    if (!tanggal) { toast.warning('Validasi', 'Pilih tanggal.'); return; }
    if (!namaPenjahit.trim()) { toast.warning('Validasi', 'Isi nama penjahit.'); return; }
    setSaving(true);
    try {
      const realisasi: Record<string, number> = {};
      for (const p of paketList) {
        realisasi[`${p.kolom_prefix}_atasan`] = Number(qty[`${p.kolom_prefix}_atasan`]) || 0;
        realisasi[`${p.kolom_prefix}_celana`] = Number(qty[`${p.kolom_prefix}_celana`]) || 0;
      }
      await dbCreate(table, {
        tanggal,
        nama_penjahit: namaPenjahit.trim(),
        nama_wo: namaWo.trim(),
        realisasi_json: JSON.stringify(realisasi),
      });
      setNamaPenjahit(''); setNamaWo(''); setQty({});
      await fetchRows();
      toast.success('Tersimpan', `${title} tanggal ${fmtDayShort(tanggal)} berhasil disimpan.`);
    } catch (e) { toast.error('Gagal', String(e)); }
    setSaving(false);
  }

  async function remove(id: number) {
    const yes = await toast.confirm({ title: `Hapus ${title}?`, message: 'Baris ini akan dihapus permanen.', type: 'danger', confirmText: 'Ya, Hapus' });
    if (!yes) return;
    try { await dbDelete(table, id); await fetchRows(); toast.success('Dihapus', 'Baris berhasil dihapus.'); }
    catch (e) { toast.error('Gagal', String(e)); }
  }

  const colSpan = 6 + paketList.length;

  return (
    <div className="space-y-5">
      {/* Form input */}
      <div className="rounded-2xl bg-[#111827] border border-white/[0.06] p-5 space-y-4">
        <p className="text-sm font-semibold text-white">Tambah {title}</p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Tanggal *</label>
            <input type="date" value={tanggal} onChange={e => setTanggal(e.target.value)} min={`${month}-01`} max={`${month}-31`}
              className={`w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none ${a.ring} date-input`} />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Nama Penjahit *</label>
            <input type="text" value={namaPenjahit} onChange={e => setNamaPenjahit(e.target.value)} placeholder="Nama penjahit..."
              className={`w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none ${a.ring}`} />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">Nama WO</label>
            <input type="text" value={namaWo} onChange={e => setNamaWo(e.target.value)} placeholder="No / nama WO..."
              className={`w-full bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-2 focus:outline-none ${a.ring}`} />
          </div>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-2">Realisasi (qty per paket)</label>
          <div className="flex flex-wrap gap-3">
            {paketList.map(p => (
              <div key={p.id} className="flex-1 min-w-[220px]">
                <QtyBlock title={p.nama} palette={paketColor(p.urutan)}
                  atasan={qty[`${p.kolom_prefix}_atasan`] || ''} celana={qty[`${p.kolom_prefix}_celana`] || ''}
                  onAtasan={v => setQty(pr => ({ ...pr, [`${p.kolom_prefix}_atasan`]: v }))}
                  onCelana={v => setQty(pr => ({ ...pr, [`${p.kolom_prefix}_celana`]: v }))} />
              </div>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" onClick={() => { setTanggal(''); setNamaPenjahit(''); setNamaWo(''); setQty({}); }} disabled={saving}
            className="text-sm font-medium text-slate-400 hover:text-white border border-white/10 hover:bg-white/[0.04] disabled:opacity-40 px-4 py-2 rounded-lg transition-colors">Reset</button>
          <button onClick={save} disabled={saving}
            className={`inline-flex items-center gap-2 ${a.btn} disabled:opacity-40 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors shadow-lg`}>
            {saving ? 'Menyimpan...' : `Simpan ${title}`}
          </button>
        </div>
      </div>

      {/* Tabel data */}
      <div className="rounded-2xl bg-[#111827] border border-white/[0.06] overflow-hidden">
        <div className="rounded-t-2xl px-4 py-2 bg-[var(--surface-1)] text-[var(--text)] border-b border-[var(--border)] font-bold text-sm tracking-wide">
          {title.toUpperCase()} · {monthLabel}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm bg-[var(--surface-1)] text-[var(--text)] border-collapse">
            <thead>
              <tr className="text-[11px] text-slate-600 uppercase tracking-wide">
                <th className="bg-[var(--surface-2)] border border-[var(--border)] px-2 py-1.5">No</th>
                <th className="bg-[var(--surface-2)] border border-[var(--border)] px-2 py-1.5">Tanggal</th>
                <th className="bg-[var(--surface-2)] border border-[var(--border)] px-2 py-1.5 text-left">Nama Penjahit</th>
                <th className="bg-[var(--surface-2)] border border-[var(--border)] px-2 py-1.5 text-left">Nama WO</th>
                {paketList.map(p => (
                  <th key={p.id} className="bg-[var(--surface-2)] border border-[var(--border)] px-2 py-1.5">
                    {p.nama}
                    <div className="text-[9px] normal-case font-normal text-slate-400">Atasan / Celana</div>
                  </th>
                ))}
                <th className="bg-[var(--surface-2)] border border-[var(--border)] px-2 py-1.5">Total</th>
                <th className="bg-[var(--surface-2)] border border-[var(--border)] px-2 py-1.5">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={colSpan} className="border border-[var(--border)] px-3 py-6 text-center text-xs text-slate-400">Memuat...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={colSpan} className="border border-[var(--border)] px-3 py-6 text-center text-xs text-slate-400">Belum ada data bulan ini.</td></tr>
              ) : rows.map((r, i) => {
                const real = parseRealisasi(r.realisasi_json);
                let totA = 0, totC = 0;
                for (const p of paketList) {
                  totA += Number(real[`${p.kolom_prefix}_atasan`]) || 0;
                  totC += Number(real[`${p.kolom_prefix}_celana`]) || 0;
                }
                return (
                  <tr key={r.id}>
                    <td className="border border-[var(--border)] px-2 py-1.5 text-center text-slate-500">{i + 1}</td>
                    <td className="border border-[var(--border)] px-2 py-1.5 text-center whitespace-nowrap">{fmtDayShort(String(r.tanggal))}</td>
                    <td className="border border-[var(--border)] px-2 py-1.5 font-medium">{String(r.nama_penjahit || '')}</td>
                    <td className="border border-[var(--border)] px-2 py-1.5">{String(r.nama_wo || '') || <span className="text-slate-300">—</span>}</td>
                    {paketList.map(p => {
                      const av = Number(real[`${p.kolom_prefix}_atasan`]) || 0;
                      const cv = Number(real[`${p.kolom_prefix}_celana`]) || 0;
                      return (
                        <td key={p.id} className="border border-[var(--border)] px-2 py-1.5 text-center tabular-nums">
                          {av || cv ? `${av} / ${cv}` : <span className="text-slate-300">—</span>}
                        </td>
                      );
                    })}
                    <td className="border border-[var(--border)] px-2 py-1.5 text-center font-bold tabular-nums text-[var(--success)]">{totA + totC}</td>
                    <td className="border border-[var(--border)] px-2 py-1.5 text-center">
                      <button onClick={() => remove(Number(r.id))} title="Hapus"
                        className="inline-flex items-center justify-center w-7 h-7 rounded-md text-rose-600 hover:text-white hover:bg-rose-500 border border-[var(--border)] hover:border-rose-500 transition-colors">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}><path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" /></svg>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
