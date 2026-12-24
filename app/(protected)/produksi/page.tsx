'use client';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { dbGet, dbUpdate, dbCreate } from '@/lib/api-db';
import { useToast } from '@/lib/toast';
import { useAuth } from '@/lib/auth-context';
import { GUDANG_FORM_ITEMS } from '@/lib/gudang-form-items';
import { isVisibleTanggalOrder } from '@/lib/data-cutoff';
import { computeDeadlineLock, hasJaket } from '@/lib/business-days';
import { buildAksesorisSet, sumQtyExcludingAksesoris } from '@/lib/qty-aksesoris';
import {
  computeStageTargets,
  totalDurasiHariKerja,
  classifyLate,
  classifyCapacity,
  STAGE_DURATIONS,
  STAGE_CAPACITY,
} from '@/lib/produksi-durasi';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;


// Stages shown in the produksi tabs, ordered exactly as the flow runs.
// Order + Waiting List → auto-created on order save (WO.wo_confirmed=0).
// At Proofing, the "Selesai & Lanjut" is gated until wo.wo_confirmed=1
// (marked when the WO is detailed via the Work Orders menu).
// QC Panel Process + Sewing get an extra Reject button.
const PROD_STAGES = [
  'Waiting List', 'Proofing', 'Approval Proofing', 'Revisi', 'Approval Design', 'Approval Pattern',
  'Approval WO', 'Printing Layout', 'Approval Layout', 'Printing Process',
  'Sublim Press', 'Fabric Cutting', 'QC Panel Process', 'Sewing',
  'QC Jersey', 'Steam Jersey', 'Finishing', 'QC Final', 'Packing', 'Barang Jadi - Siap Kirim',
  'Shipment',
];

// Stages that offer the Reject flow. QC Panel Process, Sewing, QC Jersey, dan
// QC Final semua branch pada pass/fail decision.
const REJECT_STAGES = new Set(['QC Panel Process', 'Sewing', 'QC Jersey', 'QC Final']);

// Format ISO YYYY-MM-DD → "12 Sep 2026" untuk label short.
function fmtDateLabel(iso: string): string {
  if (!iso) return '-';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const B = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
  return `${d} ${B[m - 1]} ${y}`;
}

// "3 hari lalu" / "hari ini" — dipakai di note warning kalau sudah lewat SLA.
function daysBetweenLabel(fromISO: string, toISO: string): string {
  if (!fromISO || !toISO) return '';
  const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1).getTime(); };
  const diff = Math.round((parse(toISO) - parse(fromISO)) / 86400000);
  if (diff <= 0) return 'hari ini';
  return `terlambat ${diff} hari kalender`;
}

export default function ProduksiPage() {
  const { user } = useAuth();
  const [activeStage, setActiveStage] = useState(PROD_STAGES[0]);
  const [visualisasiOpen, setVisualisasiOpen] = useState(false);
  const [stages, setStages] = useState<Row[]>([]);
  const [progress, setProgress] = useState<Row[]>([]);
  const [wos, setWos] = useState<Row[]>([]);
  const [ordersById, setOrdersById] = useState<Record<number, Row>>({});
  const [holidays, setHolidays] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  // Reset the search box whenever CS switches to a different stage tab.
  useEffect(() => { setSearch(''); }, [activeStage]);
  // Global search di hero — cari across ALL stages. Kalau match, chip
  // hasil tampil dengan info stage saat ini + button langsung navigate
  // ke tab-nya.
  const [globalSearch, setGlobalSearch] = useState('');
  // Views modal — muncul setelah Approval WO, buka popup dengan
  // gambar Desain Mock Up + Pattern dari WO1 spec.
  const [viewsWoId, setViewsWoId] = useState<number | null>(null);
  const toast = useToast();

  // Reject flow: modal state + form fields.
  // For Dengan Penambahan Bahan the form is the "Form Permintaan Gudang" —
  // a structured table where each predefined item row can carry bahan,
  // warna, and kuantitas. Only rows with any value are persisted.
  interface RejectRow { item: string; bahan: string; warna: string; kuantitas: string; isSize?: boolean; color?: string }
  const [rejectItem, setRejectItem] = useState<Row | null>(null);
  const [rejectTipe, setRejectTipe] = useState<'WITH_BAHAN' | 'WITHOUT_BAHAN'>('WITHOUT_BAHAN');
  const [rejectKeterangan, setRejectKeterangan] = useState('');
  const [rejectRows, setRejectRows] = useState<RejectRow[]>([]);
  const [rejectSaving, setRejectSaving] = useState(false);
  const [rejects, setRejects] = useState<Row[]>([]);

  // Pelunasan flow state — pop-up modal saat operator klik Selesai
  // & Lanjut di stage Shipment (tahap terakhir).
  const [pelunasanItem, setPelunasanItem] = useState<Row | null>(null);
  const [pelunasanFile, setPelunasanFile] = useState<File | null>(null);
  const [pelunasanBukti, setPelunasanBukti] = useState<string | null>(null);
  const [pelunasanBuktiName, setPelunasanBuktiName] = useState('');
  const [pelunasanUploading, setPelunasanUploading] = useState(false);
  const [pelunasanSaving, setPelunasanSaving] = useState(false);
  const [pelunasanDragOver, setPelunasanDragOver] = useState(false);

  // Rollback multi-tahap (admin): kembalikan WO ke tahap lebih awal mana saja
  // (mis. WO yang terlanjur salah di Shipment → Packing).
  const [rollbackItem, setRollbackItem] = useState<Row | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState('');

  function makeInitialRejectRows(): RejectRow[] {
    return GUDANG_FORM_ITEMS.map(it => ({
      item: it.item, bahan: '', warna: '', kuantitas: '', isSize: it.isSize, color: it.color,
    }));
  }

  function openRejectModal(item: Row) {
    setRejectItem(item);
    setRejectTipe('WITHOUT_BAHAN');
    setRejectKeterangan('');
    setRejectRows(makeInitialRejectRows());
  }
  function closeRejectModal() {
    setRejectItem(null);
    setRejectKeterangan('');
    setRejectRows([]);
    setRejectSaving(false);
  }
  function updateRejectRow(idx: number, key: 'bahan'|'warna'|'kuantitas', val: string) {
    setRejectRows(rs => rs.map((r, i) => i === idx ? { ...r, [key]: val } : r));
  }
  function addCustomRejectRow() {
    setRejectRows(rs => [...rs, { item: '', bahan: '', warna: '', kuantitas: '' }]);
  }
  function removeRejectRow(idx: number) {
    setRejectRows(rs => rs.filter((_, i) => i !== idx));
  }
  function updateCustomItemName(idx: number, val: string) {
    setRejectRows(rs => rs.map((r, i) => i === idx ? { ...r, item: val } : r));
  }

  async function submitReject() {
    if (!rejectItem) return;
    if (!rejectKeterangan.trim()) {
      toast.error('Keterangan Wajib', 'Isi keterangan alasan reject.');
      return;
    }
    const filledRows = rejectRows.filter(r =>
      r.item.trim() && (r.bahan.trim() || r.warna.trim() || r.kuantitas.trim())
    );
    if (rejectTipe === 'WITH_BAHAN' && filledRows.length === 0) {
      toast.error('Form Kosong', 'Isi minimal satu baris Bahan / Warna / Kuantitas untuk permintaan gudang.');
      return;
    }
    setRejectSaving(true);
    try {
      const rejectId = await dbCreate('stage_rejects', {
        work_order_id: rejectItem.work_order_id,
        stage_id: rejectItem.stage_id,
        tipe: rejectTipe,
        keterangan: rejectKeterangan.trim(),
        // Legacy free-text field kept as JSON summary for older readers.
        bahan_request: rejectTipe === 'WITH_BAHAN' ? JSON.stringify(filledRows) : null,
        status: rejectTipe === 'WITH_BAHAN' ? 'PENDING' : 'RETURNED',
      });

      if (rejectTipe === 'WITH_BAHAN') {
        // Persist structured rows so the gudang UI can render them
        // as the exact same form.
        for (let i = 0; i < filledRows.length; i++) {
          const r = filledRows[i];
          try {
            await dbCreate('stage_reject_items', {
              reject_id: rejectId,
              urutan: i + 1,
              item: r.item.trim(),
              bahan: r.bahan.trim() || null,
              warna: r.warna.trim() || null,
              kuantitas: r.kuantitas.trim() || null,
            });
          } catch (err) {
            console.warn('stage_reject_items insert failed:', err);
          }
        }
      }
      toast.success(
        rejectTipe === 'WITH_BAHAN' ? 'Form Dikirim ke Gudang' : 'Reject Tercatat',
        rejectTipe === 'WITH_BAHAN'
          ? 'Form permintaan gudang tersimpan. Menunggu approval gudang.'
          : 'Barang dikembalikan ke proses produksi, tidak butuh bahan baru.'
      );
      closeRejectModal();
      await fetchData();
    } catch (e) {
      toast.error('Gagal Simpan Reject', String(e));
    }
    setRejectSaving(false);
  }

  // Cancel a pending reject (before gudang acts on it) so the WO can
  // proceed without waiting. Only makes sense for WITH_BAHAN rejects
  // that are still PENDING. Marks the reject as CANCELLED.
  async function cancelReject(rejectId: number) {
    const yes = await toast.confirm({
      title: 'Batalkan Permintaan Gudang?',
      message: 'Permintaan bahan ini akan dibatalkan. WO bisa dilanjutkan tanpa bahan baru.',
      type: 'warning',
      confirmText: 'Ya, Batalkan',
    });
    if (!yes) return;
    try {
      await dbUpdate('stage_rejects', rejectId, { status: 'CANCELLED' });
      toast.success('Dibatalkan', 'Permintaan gudang dibatalkan.');
      await fetchData();
    } catch (e) { toast.error('Gagal', String(e)); }
  }

  // Determine if user has full access (admin/super admin) or limited stage access
  const isFullAccess = !user?.stageAccess || user.stageAccess.length === 0;

  // Check if user can manage a specific stage (has write access)
  const canManageStage = useCallback((stageId: number) => {
    if (isFullAccess) return true;
    return user?.stageAccess?.includes(stageId) || false;
  }, [isFullAccess, user?.stageAccess]);

  const fetchData = useCallback(async () => {
    try {
      const [s, p, w, r, o, hol, oi, bcs] = await Promise.all([
        dbGet('production_stages'),
        dbGet('wo_progress'),
        dbGet('work_orders'),
        // stage_rejects may not exist yet if migration 018 hasn't run,
        // swallow the error so the page still loads.
        dbGet('stage_rejects').catch(() => []),
        // orders — needed for the Waiting List → next-stage finance gate.
        dbGet('orders').catch(() => []),
        // libur_nasional — dipakai untuk hitung target durasi produksi.
        dbGet('libur_nasional').catch(() => []),
        // order_items + barang_cs — dipakai untuk recompute wo.jumlah
        // exclude aksesoris (hitung_qty=0). Sebelumnya wo.jumlah dari DB
        // saja, stale kalau operator toggle barang_cs.hitung_qty setelah
        // WO di-create.
        dbGet('order_items').catch(() => []),
        dbGet('barang_cs').catch(() => []),
      ]);
      setRejects(r);
      // Build qty override map: order_id → sum(items.qty) yang bukan aksesoris.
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
      // Override wo.jumlah dengan qty yang sudah exclude aksesoris.
      // Cuma kalau order-nya punya items — kalau tidak, pakai wo.jumlah asli
      // (fallback aman untuk WO manual tanpa order_items).
      const woWithFixedQty = (w as Row[]).map(wo => {
        const oid = Number(wo.order_id);
        if (oid && qtyByOrder[oid] !== undefined) {
          return { ...wo, jumlah: qtyByOrder[oid] };
        }
        return wo;
      });
      // downstream setWos gets the recomputed jumlah, jadi Total Qty +
      // pcs badge langsung reflect exclusion aksesoris.
      const ordersMap: Record<number, Row> = {};
      for (const row of o as Row[]) ordersMap[Number(row.id)] = row;
      setOrdersById(ordersMap);
      // Rebuild holiday set. Kolom tanggal biasanya DATE atau
      // TIMESTAMP; ambil 10 char pertama supaya cocok dengan format
      // ISO yang dipakai addBusinessDays.
      const holSet = new Set<string>(
        (hol as Row[]).map((r: Row) => String(r.tanggal || '').slice(0, 10)).filter(Boolean)
      );
      setHolidays(holSet);
      // Urutan tahap = urutan PROD_STAGES (canonical, sama dengan tab), BUKAN
      // production_stages.urutan dari DB. Ini penting: "Selesai & Lanjut"
      // memakai stages[idx+1], jadi kalau DB urutan belum ke-reorder (mis.
      // migrasi reorder Proofing belum jalan di server), Waiting List malah
      // lompat ke Approval Design. Dengan pakai PROD_STAGES, alur selalu
      // Waiting List → Proofing → Approval Design → ... konsisten dengan tab.
      const stageOrder = (nama: unknown) => { const i = PROD_STAGES.indexOf(String(nama)); return i === -1 ? 999 : i; };
      // Filter out inactive stages (QC Cutting retired in migration 016)
      const sortedStages = s
        .filter((r: Row) => r.active === undefined || r.active === 1 || r.active === true)
        .sort((a: Row, b: Row) => stageOrder(a.nama) - stageOrder(b.nama));
      let updatedProgress: Row[] = p;

      // Auto-create missing wo_progress rows untuk WO yang belum SELESAI.
      // Sebelumnya cuma filter status='PROSES_PRODUKSI' — bug: WO dengan
      // status 'PROSES', 'CONFIRMED', 'IN_PROGRESS' (variasi lama) atau
      // status apapun yang bukan enum standar tidak dapat backfill →
      // stage berikutnya kosong → WO hilang dari tab meski progress
      // menunjukkan Finishing (done).
      //
      // Sekarang inklusif: backfill untuk SEMUA WO kecuali yang SELESAI
      // atau DIBATALKAN. Ini nutup gap untuk WO lama dengan status
      // legacy.
      const activeWos = w.filter((wo: Row) => {
        const st = String(wo.status || '').toUpperCase();
        return st !== 'SELESAI' && st !== 'DIBATALKAN' && st !== 'CANCELED' && st !== 'CANCELLED';
      });
      let didBackfill = false;
      for (const wo of activeWos) {
        const woProgressStages = new Set(
          p.filter((pr: Row) => pr.work_order_id === wo.id).map((pr: Row) => Number(pr.stage_id))
        );
        const missing = sortedStages.filter(s => !woProgressStages.has(Number(s.id)));
        if (missing.length === 0) continue;

        const startingStage = sortedStages[0];
        const woHasAnyProgress = woProgressStages.size > 0;

        for (const stage of missing) {
          // Fresh WO (no rows at all yet) → first stage starts TERSEDIA.
          // Existing WO getting a backfill of a newly-added stage →
          // default status BELUM; transition code will bump to TERSEDIA
          // when the previous stage's Selesai runs.
          const isFresh = !woHasAnyProgress && Number(stage.id) === Number(startingStage.id);
          try {
            await dbCreate('wo_progress', {
              work_order_id: wo.id,
              stage_id: stage.id,
              status: isFresh ? 'TERSEDIA' : 'BELUM',
            });
            didBackfill = true;
          } catch (err) { console.warn('wo_progress backfill failed:', err); }
        }

        if (!wo.current_stage_id && startingStage) {
          try {
            await dbUpdate('work_orders', Number(wo.id), { current_stage_id: startingStage.id });
          } catch {}
        }
      }
      if (didBackfill) updatedProgress = await dbGet('wo_progress');

      // Sync-forward repair: kalau ada stage yang BELUM tapi previous
      // stage sudah SELESAI, bump ke TERSEDIA. Ini menutup gap untuk WO
      // yang dulu klik 'Selesai & Lanjut' saat row next-stage belum ada
      // (backfill baru bikin row status BELUM di fetch berikutnya, tapi
      // tidak auto-promote karena handleSelesai sudah tidak dipanggil
      // lagi). WO kasus IMAM: Finishing SELESAI, QC Final BELUM →
      // sekarang di-promote otomatis ke TERSEDIA supaya muncul di tab.
      let didRepair = false;
      for (const wo of activeWos) {
        const woProgress = updatedProgress
          .filter((pr: Row) => pr.work_order_id === wo.id)
          .sort((a: Row, b: Row) => {
            const stageA = sortedStages.find(s => Number(s.id) === Number(a.stage_id));
            const stageB = sortedStages.find(s => Number(s.id) === Number(b.stage_id));
            return stageOrder(stageA?.nama) - stageOrder(stageB?.nama);
          });
        // Stage aktif (TERSEDIA/SEDANG) — normalnya HARUS tepat 1 per WO.
        const activeRows = woProgress.filter((pr: Row) => {
          const st = String(pr.status || '').toUpperCase();
          return st === 'TERSEDIA' || st === 'SEDANG';
        });

        if (activeRows.length > 1) {
          // >1 stage aktif = korup (mis. efek reorder Proofing yang sempat
          // auto-promote gap: WO past Approval Design/Pattern jadi punya
          // Proofing TERSEDIA juga). Pertahankan yang PALING BELAKANG di urutan
          // canonical (= stage kerja sebenarnya), balikin sisanya ke BELUM.
          const keep = activeRows[activeRows.length - 1];
          for (const pr of activeRows) {
            if (Number(pr.id) === Number(keep.id)) continue;
            try { await dbUpdate('wo_progress', Number(pr.id), { status: 'BELUM' }); didRepair = true; }
            catch (err) { console.warn('repair revert extra-active failed:', err); }
          }
          try { await dbUpdate('work_orders', Number(wo.id), { current_stage_id: keep.stage_id }); }
          catch (err) { console.warn('repair set current_stage failed:', err); }
          continue;
        }

        if (activeRows.length === 1) continue; // sudah normal, tidak perlu diapa-apakan

        // Tidak ada stage aktif → WO mungkin nyangkut. Promote stage tepat
        // SETELAH SELESAI TERAKHIR (bukan gap SELESAI→BELUM pertama). Penting:
        // dengan patokan SELESAI terakhir, stage yang posisinya SEBELUM progres
        // terjauh (mis. Proofing pos-2 untuk WO yang sudah lewat Approval
        // Design/Pattern) TIDAK ikut ke-promote → tidak ada mass-promote lagi.
        let lastSelesaiIdx = -1;
        for (let i = 0; i < woProgress.length; i++) {
          if (String(woProgress[i].status || '').toUpperCase() === 'SELESAI') lastSelesaiIdx = i;
        }
        if (lastSelesaiIdx >= 0 && lastSelesaiIdx + 1 < woProgress.length) {
          const nextRow = woProgress[lastSelesaiIdx + 1];
          if (String(nextRow.status || '').toUpperCase() === 'BELUM') {
            const nextName = sortedStages.find(s => Number(s.id) === Number(nextRow.stage_id))?.nama;
            // JANGAN auto-maju ke Shipment. Shipment = tahap final + pemicu
            // pelunasan, HARUS aksi operator eksplisit ("Selesai & Lanjut").
            // Repair yang auto-promote ke Shipment inilah penyebab WO (yang
            // punya gap QC/Packing/Barang Jadi SELESAI dari cascade migrasi
            // split) tiba-tiba lompat ke Shipment padahal masih finishing.
            // Gantinya: parkir di 'Barang Jadi - Siap Kirim' (tahap tahan =
            // barang jadi tapi belum dikirim) dengan reopen stage itu.
            if (nextName === 'Shipment') {
              const holdRow = woProgress[lastSelesaiIdx]; // SELESAI terakhir sblm Shipment
              const holdName = sortedStages.find(s => Number(s.id) === Number(holdRow?.stage_id))?.nama;
              if (holdRow && holdName === 'Barang Jadi - Siap Kirim') {
                try {
                  await dbUpdate('wo_progress', Number(holdRow.id), { status: 'TERSEDIA', completed_at: null });
                  await dbUpdate('work_orders', Number(wo.id), { current_stage_id: holdRow.stage_id });
                  didRepair = true;
                } catch (err) { console.warn('sync-forward repair (parkir Barang Jadi) failed:', err); }
              }
              // Kalau tahap tahan tak ada, biarkan apa adanya — jangan paksa Shipment.
            } else {
              try {
                await dbUpdate('wo_progress', Number(nextRow.id), { status: 'TERSEDIA' });
                await dbUpdate('work_orders', Number(wo.id), { current_stage_id: nextRow.stage_id });
                didRepair = true;
              } catch (err) { console.warn('sync-forward repair failed:', err); }
            }
          }
        }
      }
      if (didRepair) updatedProgress = await dbGet('wo_progress');

      setStages(sortedStages);
      setProgress(updatedProgress);
      // Sembunyikan WO yang order-nya legacy (sebelum cutoff). Data tidak
      // dihapus — cuma tidak muncul di UI Produksi. Lihat lib/data-cutoff.ts.
      // Pakai woWithFixedQty supaya jumlah sudah exclude aksesoris.
      const filteredWos = woWithFixedQty.filter((wo: Row) => {
        const ord = ordersMap[Number(wo.order_id)];
        return isVisibleTanggalOrder(ord?.tanggal_order);
      });
      setWos(filteredWos);
    } catch {}
    setLoading(false);
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Find stage record by name
  const activeStageRow = stages.find((s: Row) => s.nama === activeStage);
  const activeStageId = activeStageRow?.id;
  const activeStageCanManage = activeStageId ? canManageStage(activeStageId) : false;

  // Set WO id yang lolos cutoff. Dipakai buat filter row wo_progress
  // saat menghitung badge tab supaya count sinkron dengan antrian.
  const visibleWoIds = new Set(wos.map((w: Row) => Number(w.id)));
  const visibleProgress = progress.filter((p: Row) => visibleWoIds.has(Number(p.work_order_id)));

  // Set WO ID yang match global search — dipakai untuk filter
  // wo_progress rows di badge tab counter + antrian list per stage.
  // Kalau globalSearch kosong, semua WO lolos.
  const globalMatchedWoIds = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return null; // null = no filter (semua lolos)
    const s = new Set<number>();
    for (const w of wos as Row[]) {
      if (
        String(w.no_wo || '').toLowerCase().includes(q)
        || String(w.customer_nama || '').toLowerCase().includes(q)
      ) s.add(Number(w.id));
    }
    return s;
  }, [globalSearch, wos]);

  // Progress yg lolos filter global. Kalau ada globalSearch active
  // → cuma progress yg WO-nya match. Kalau tidak, pakai visibleProgress
  // apa adanya.
  const searchedProgress = useMemo(() => {
    if (!globalMatchedWoIds) return visibleProgress;
    return visibleProgress.filter((p: Row) => globalMatchedWoIds.has(Number(p.work_order_id)));
  }, [visibleProgress, globalMatchedWoIds]);

  // Count matched per stage — untuk auto-jump ke tab pertama yang punya
  // hasil kalau tab aktif kosong.
  const matchedCountByStage = useMemo(() => {
    const c: Record<string, number> = {};
    if (!globalMatchedWoIds) return c;
    for (const stageName of PROD_STAGES) {
      const stageRow = stages.find(s => s.nama === stageName);
      if (!stageRow) continue;
      c[stageName] = searchedProgress.filter(p =>
        Number(p.stage_id) === Number(stageRow.id)
        && (p.status === 'TERSEDIA' || p.status === 'SEDANG')
      ).length;
    }
    return c;
  }, [globalMatchedWoIds, searchedProgress, stages]);

  // Auto-jump ke stage pertama yang punya hasil kalau tab aktif kosong.
  useEffect(() => {
    if (!globalSearch.trim()) return;
    if (matchedCountByStage[activeStage] && matchedCountByStage[activeStage] > 0) return;
    const firstWithMatch = PROD_STAGES.find(s => matchedCountByStage[s] > 0);
    if (firstWithMatch && firstWithMatch !== activeStage) {
      setActiveStage(firstWithMatch);
    }
  }, [globalSearch, matchedCountByStage, activeStage]);

  // Hari ini dalam format ISO — dipakai untuk klasifikasi telat vs target.
  const todayISO = useMemo(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, []);

  // Map work_order_id → { startISO, targetsByStage, targetSelesai }.
  //
  // targetSelesai = HARUS konsisten dengan CS Orders 'Tgl Selesai'
  // (yang pakai computeDeadlineLock dari orders.tanggal_acc_proofing /
  // orders.deadline_lock). Sebelumnya di-compute ulang dari
  // Approval Design started_at + Σ durasi stages → mismatch dengan
  // Rincian Order (contoh WO IMAM: 24 Jul di CS Orders vs 7 Agu di
  // Produksi).
  //
  // startISO tetap dari Approval Design started_at untuk per-stage
  // targets (dipakai buat SLA per stage).
  const woTargets = useMemo(() => {
    const stagesByName: Record<string, number> = {};
    for (const s of stages) stagesByName[String(s.nama)] = Number(s.id);
    const adId = stagesByName['Approval Design'];
    const out: Record<number, { startISO: string; targets: Record<string, string>; targetSelesai: string }> = {};
    for (const wo of wos) {
      const adProgress = adId
        ? progress.find(p => Number(p.work_order_id) === Number(wo.id) && Number(p.stage_id) === Number(adId))
        : undefined;
      const start = String(adProgress?.started_at || adProgress?.created_at || wo.created_at || '').slice(0, 10);
      if (!start) continue;
      const targets = computeStageTargets(start, holidays);

      // Compute deadline final dari orders (konsisten dengan CS Orders).
      // Fallback ke target tahap produksi terakhir ('Barang Jadi - Siap
      // Kirim', perhitungan lama) kalau orders data tidak ada (edge case).
      const ord = ordersById[Number(wo.order_id)];
      let targetSelesai = targets['Barang Jadi - Siap Kirim'] || '';
      if (ord) {
        const deadlineFromOrder = computeDeadlineLock({
          pilihanPaket: ord.pilihan_paket,
          tanggalAccProofing: ord.tanggal_acc_proofing,
          deadlineLock: ord.deadline_lock,
          holidays,
          isJaket: hasJaket([String(ord.paket || '')]),
        });
        if (deadlineFromOrder) targetSelesai = deadlineFromOrder;
      }

      out[Number(wo.id)] = { startISO: start, targets, targetSelesai };
    }
    return out;
  }, [wos, progress, stages, holidays, ordersById]);

  // Show actionable WOs at this stage. Includes legacy SEDANG rows so any
  // in-flight work from the old two-click flow still shows here and can be
  // advanced with a single click.
  const tersediaItems = searchedProgress.filter((p: Row) =>
    p.stage_id === activeStageId && (p.status === 'TERSEDIA' || p.status === 'SEDANG')
  );

  // Merge with WO data
  function getWoForProgress(items: Row[]): Row[] {
    return items.map((p: Row) => {
      const wo = wos.find((w: Row) => w.id === p.work_order_id);
      return { ...p, wo };
    }).filter(item => item.wo);
  }

  const tersediaWosRaw = getWoForProgress(tersediaItems);
  const tersediaWos = (() => {
    const q = search.trim().toLowerCase();
    const filtered = q ? tersediaWosRaw.filter(item => {
      const wo = item.wo;
      return String(wo?.no_wo || '').toLowerCase().includes(q)
        || String(wo?.customer_nama || '').toLowerCase().includes(q)
        || String(wo?.paket || '').toLowerCase().includes(q);
    }) : tersediaWosRaw;
    // Urutkan by target selesai final ASC — deadline paling dekat naik
    // di atas. WO tanpa target (belum ada tanggal_deadline) taruh di
    // paling bawah supaya operator fokus ke yang urgent dulu.
    return filtered.slice().sort((a, b) => {
      // Shipment: WO yang sudah submit pelunasan & menunggu approval finance
      // (pelunasan PENDING) ditaruh PALING BAWAH — supaya operator fokus ke WO
      // yang masih perlu diproses dulu (Full Finished / Submit Pelunasan) di atas.
      if (activeStage === 'Shipment') {
        const pa = isPelunasanPending(a) ? 1 : 0;
        const pb = isPelunasanPending(b) ? 1 : 0;
        if (pa !== pb) return pa - pb;
      }
      const tA = woTargets[Number(a.wo?.id)]?.targetSelesai || '';
      const tB = woTargets[Number(b.wo?.id)]?.targetSelesai || '';
      if (!tA && !tB) return 0;
      if (!tA) return 1;
      if (!tB) return -1;
      return tA.localeCompare(tB);
    });
  })();
  const tersediaQty = tersediaWos.reduce((sum, item) => sum + (item.wo?.jumlah || 0), 0);

  // Hitung WO yang lewat SLA di stage aktif (stage target atau final QC).
  // Track sekaligus jumlah WO + total pcs supaya chip counter merah bisa
  // menampilkan angka sesuai unit kapasitas stage (WO atau pcs).
  const tersediaLate = tersediaWos.reduce((acc, item) => {
    const wo = item.wo;
    if (!wo) return acc;
    const info = woTargets[Number(wo.id)];
    if (!info) return acc;
    // WO yang sudah Partial/Full Finished → deadline beku, tidak dihitung telat.
    if (wo.finished_partial_at || wo.finished_full_at) return acc;
    const stageT = info.targets?.[activeStage];
    const finalT = info.targetSelesai;
    const stageLate = stageT ? classifyLate(stageT, todayISO) === 'terlambat' : false;
    const finalLate = finalT ? classifyLate(finalT, todayISO) === 'terlambat' : false;
    if (stageLate || finalLate) {
      acc.wo += 1;
      acc.pcs += Number(wo.jumlah) || 0;
    }
    return acc;
  }, { wo: 0, pcs: 0 });
  const tersediaLateCount = tersediaLate.wo;

  // Proofing TIDAK lagi menunggu konfirmasi WO. Setelah Proofing dipindah ke
  // depan (tepat setelah Waiting List, sebelum WO didetailkan di menu Work
  // Orders), tahap ini berada lebih awal dari titik pengisian detail WO —
  // jadi tidak masuk akal memblokirnya menunggu wo_confirmed. Proofing bebas
  // lanjut ke tahap berikutnya. (Param dipertahankan agar pemanggil tetap.)
  function isProofingGated(_item: Row): boolean {
    return false;
  }

  // Gate for Waiting List → Approval Design. Two-step CS Order flow:
  //   1. CS Order fills Rincian Order → WO auto-created here, but
  //      bukti_uploaded is still 0 (user hasn't uploaded proofs yet).
  //   2. CS Order fills Bukti Pembayaran → bukti_uploaded=1 and
  //      finance_status resets to NULL so Finance can review the
  //      full invoice.
  //   3. Finance approves → finance_status='APPROVED'. Only now is
  //      the Waiting List row cleared to move on.
  // Legacy CS_ORDER rows never touched this flow, so they aren't gated.
  function isWaitingListGated(item: Row): boolean {
    if (activeStage !== 'Waiting List') return false;
    const ord = ordersById[Number(item.wo?.order_id)];
    if (!ord) return false;
    const via = String(ord.created_via || '').toUpperCase();
    if (via !== 'CS_SELLING') return false;
    const fs = String(ord.finance_status || '').toUpperCase();
    const buktiDone = Number(ord.bukti_uploaded) === 1;
    return !(fs === 'APPROVED' && buktiDone);
  }

  // Return the most recent non-terminal reject for a given WO at the
  // current stage, or null. Non-terminal = PENDING (waiting gudang) or
  // RETURNED (rework in place). APPROVED / GUDANG_REJECTED / CANCELLED
  // are considered resolved and no longer block progression.
  function getActiveReject(workOrderId: number, stageId: number): Row | null {
    const list = rejects
      .filter((rj: Row) => rj.work_order_id === workOrderId && rj.stage_id === stageId)
      .sort((a: Row, b: Row) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    const latest = list[0];
    if (!latest) return null;
    const s = String(latest.status || '').toUpperCase();
    if (s === 'PENDING' || s === 'RETURNED') return latest;
    return null;
  }

  // A pending WITH_BAHAN reject blocks the "Selesai & Lanjut" button
  // until gudang either approves it or produksi cancels the request.
  // WITHOUT_BAHAN (RETURNED) doesn't block — the operator just clicks
  // Selesai once the rework is done.
  function isRejectGated(item: Row): boolean {
    const active = getActiveReject(item.work_order_id, item.stage_id);
    if (!active) return false;
    return String(active.tipe) === 'WITH_BAHAN' && String(active.status).toUpperCase() === 'PENDING';
  }

  // Pelunasan gate: sudah submit bukti dan menunggu Finance approve.
  // Selama PENDING, tombol Submit Pelunasan di Shipment terkunci
  // dengan label 'Menunggu Finance'. Pelunasan sekarang di stage
  // Shipment — waktu Finance approve, WO ditandai selesai (bukan
  // pindah stage lagi karena Shipment adalah stage terakhir).
  function isPelunasanPending(item: Row): boolean {
    if (activeStage !== 'Shipment') return false;
    const ord = ordersById[Number(item.wo?.order_id)];
    if (!ord) return false;
    return String(ord.pelunasan_status || '').toUpperCase() === 'PENDING';
  }

  function openPelunasanModal(item: Row) {
    setPelunasanItem(item);
    setPelunasanFile(null);
    setPelunasanBukti(null);
    setPelunasanBuktiName('');
    setPelunasanDragOver(false);
  }
  function closePelunasanModal() {
    setPelunasanItem(null);
    setPelunasanFile(null);
    setPelunasanBukti(null);
    setPelunasanBuktiName('');
    setPelunasanUploading(false);
    setPelunasanSaving(false);
    setPelunasanDragOver(false);
  }

  async function handlePelunasanFile(f: File) {
    if (!(f.type.startsWith('image/') || f.type === 'application/pdf')) {
      toast.error('Tipe File Tidak Didukung', 'Hanya gambar (PNG/JPG) atau PDF yang bisa diupload sebagai bukti pelunasan.');
      return;
    }
    if (f.size > 50 * 1024 * 1024) {
      toast.error('File Terlalu Besar', 'Ukuran maksimal 50 MB. Kompres foto TF-nya dulu.');
      return;
    }
    setPelunasanUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const res = await fetch('/api/upload', { method: 'POST', body: fd });
      const j = await res.json();
      if (res.ok && j?.url) {
        setPelunasanFile(f);
        setPelunasanBukti(String(j.url));
        setPelunasanBuktiName(String(j.originalName || f.name));
      } else {
        throw new Error(j?.error || 'Upload gagal');
      }
    } catch (err) {
      console.warn('pelunasan upload failed, using base64:', err);
      const reader = new FileReader();
      reader.onload = () => {
        setPelunasanFile(f);
        setPelunasanBukti(String(reader.result || ''));
        setPelunasanBuktiName(f.name);
      };
      reader.readAsDataURL(f);
    }
    setPelunasanUploading(false);
  }

  async function submitPelunasan() {
    if (!pelunasanItem) return;
    if (!pelunasanBukti) {
      toast.error('Bukti Belum Diupload', 'Upload bukti pelunasan dulu sebelum submit.');
      return;
    }
    setPelunasanSaving(true);
    try {
      const orderId = Number(pelunasanItem.wo?.order_id);
      await dbUpdate('orders', orderId, {
        pelunasan_bukti_tf: pelunasanBukti,
        pelunasan_bukti_tf_name: pelunasanBuktiName || null,
        pelunasan_status: 'PENDING',
        pelunasan_notes: null,
      });
      toast.success('Bukti Pelunasan Terkirim', 'Order dikirim ke Approval Finance untuk review pelunasan.');
      closePelunasanModal();
      await fetchData();
    } catch (e) {
      toast.error('Gagal Submit', String(e));
    }
    setPelunasanSaving(false);
  }

  // Single-click handler: marks the current stage SELESAI (with both started_at
  // and completed_at) and advances the next stage to TERSEDIA in one shot.
  async function handleSelesai(progressRow: Row) {
    if (isWaitingListGated(progressRow)) {
      const ord = ordersById[Number(progressRow.wo?.order_id)];
      const buktiPending = ord && Number(ord.bukti_uploaded) !== 1;
      toast.error(
        buktiPending ? 'Bukti Pembayaran Belum Lengkap' : 'Menunggu Approval Finance',
        buktiPending
          ? 'CS Order belum upload bukti pembayaran DP Produksi di menu Bukti Pembayaran.'
          : 'Finance belum menyetujui invoice. Buka menu Approval Finance untuk review.'
      );
      return;
    }
    if (isProofingGated(progressRow)) {
      toast.error('WO Belum Dikonfirmasi', 'Buat/konfirmasi Work Order di Menu Work Orders terlebih dahulu.');
      return;
    }
    if (isRejectGated(progressRow)) {
      toast.error('Menunggu Approval Gudang', 'Permintaan bahan reject masih menunggu approval gudang.');
      return;
    }

    // Special-case Shipment: stage terakhir. Sebelum mark SELESAI,
    // minta operator upload bukti pelunasan dan tunggu Finance approve.
    // Finance approve → WO ditandai SELESAI (bukan advance karena
    // Shipment stage terakhir).
    const currentStage = stages.find((s: Row) => s.id === progressRow.stage_id);
    if (currentStage?.nama === 'Shipment') {
      if (isPelunasanPending(progressRow)) {
        toast.error('Menunggu Approval Finance', 'Bukti pelunasan sudah dikirim, tunggu Finance review di menu Approval Finance.');
        return;
      }
      openPelunasanModal(progressRow);
      return;
    }

    try {
      const now = new Date().toISOString();
      const startedAt = progressRow.started_at || now;
      await dbUpdate('wo_progress', progressRow.id, { status: 'SELESAI', started_at: startedAt, completed_at: now });

      // Auto-deduct stok ketika tahap "Fabric Cutting" diselesaikan
      const currentStage = stages.find((s: Row) => s.id === progressRow.stage_id);
      if (currentStage?.nama === 'Fabric Cutting') {
        try {
          const res = await fetch('/api/wo/deduct-stok', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ wo_id: progressRow.work_order_id }),
          });
          const data = await res.json();
          if (!res.ok && data.error === 'Stok tidak cukup' && Array.isArray(data.insufficient)) {
            // Rollback progress status — stok tidak cukup, batalkan SELESAI
            await dbUpdate('wo_progress', progressRow.id, { status: 'TERSEDIA', completed_at: null });
            const detail = data.insufficient
              .map((i: { bahan: string; available: number; needed: number }) => `${i.bahan}: butuh ${i.needed}, tersedia ${i.available}`)
              .join(' • ');
            toast.error('Stok Tidak Cukup', `Tidak bisa selesaikan Fabric Cutting. ${detail}`);
            await fetchData();
            return;
          }
          if (data.success && data.deducted > 0) {
            toast.success('Stok Dipotong', `${data.deducted} item dipotong dari stok${data.skipped ? ` (${data.skipped} di-skip karena tidak ada di master barang)` : ''}.`);
          } else if (data.success && data.skipped > 0) {
            toast.warning('Stok Tidak Dipotong', `${data.skipped} item di-skip karena nama bahan tidak cocok dengan master barang.`);
          }
        } catch (e) { console.error('Deduct stok failed', e); }
      }

      // Revisi selesai: begitu WO lanjut dari stage ini, tandai semua reject di
      // stage ini RESOLVED supaya hilang dari Tracking Reject. (Reject selalu
      // dibuat di stage tempat WO berada, jadi resolve saat advance dari stage
      // itu = revisi/rework-nya sudah kelar.)
      try {
        const nowTs = new Date().toISOString().slice(0, 19).replace('T', ' ');
        const toResolve = rejects.filter((rj: Row) =>
          Number(rj.work_order_id) === Number(progressRow.work_order_id) &&
          Number(rj.stage_id) === Number(progressRow.stage_id) &&
          !['RESOLVED', 'CANCELLED'].includes(String(rj.status || '').toUpperCase()));
        for (const rj of toResolve) {
          await dbUpdate('stage_rejects', Number(rj.id), { status: 'RESOLVED', resolved_at: nowTs });
        }
      } catch (err) { console.warn('resolve reject on advance failed:', err); }

      const currentStageIdx = stages.findIndex((s: Row) => s.id === progressRow.stage_id);
      // Approval Proofing: "Selesai & Lanjut" MELEWATI Revisi → langsung ke
      // Approval Design. Revisi hanya dimasuki lewat tombol Revisi khusus.
      let nextStageIdx = currentStageIdx + 1;
      if (currentStage?.nama === 'Approval Proofing') {
        const adIdx = stages.findIndex((s: Row) => String(s.nama) === 'Approval Design');
        if (adIdx >= 0) nextStageIdx = adIdx;
      }
      if (nextStageIdx <= stages.length - 1) {
        const nextStage = stages[nextStageIdx];
        const nextProgress = progress.find((p: Row) => p.work_order_id === progressRow.work_order_id && p.stage_id === nextStage.id);
        if (nextProgress) {
          await dbUpdate('wo_progress', nextProgress.id, { status: 'TERSEDIA' });
        } else {
          // Row belum ada (kasus WO lama yang lahir sebelum stage
          // berikutnya di-tambah lewat migrasi). Bikin langsung di
          // status TERSEDIA supaya tab stage berikutnya langsung
          // menerima WO ini.
          try {
            await dbCreate('wo_progress', {
              work_order_id: progressRow.work_order_id,
              stage_id: nextStage.id,
              status: 'TERSEDIA',
            });
          } catch (err) { console.warn('advance: create next wo_progress failed:', err); }
        }
        await dbUpdate('work_orders', progressRow.work_order_id, { current_stage_id: nextStage.id });
        toast.success('Selesai', `Dipindahkan ke ${nextStage.nama}.`);
      } else {
        await dbUpdate('work_orders', progressRow.work_order_id, { status: 'SELESAI' });
        toast.success('Selesai', 'Work Order telah selesai semua tahap.');
      }
      await fetchData();
    } catch (e) { toast.error('Gagal', String(e)); }
  }

  // Approval Proofing → tombol "Revisi": pindahkan WO ke tahap Revisi (bukan
  // Approval Design). Dari Revisi, Selesai & Lanjut lanjut normal ke Approval
  // Design.
  async function handleRevisi(item: Row) {
    const revisiStage = stages.find((s: Row) => String(s.nama) === 'Revisi');
    if (!revisiStage) { toast.error('Gagal', 'Tahap Revisi tidak ditemukan.'); return; }
    const yes = await toast.confirm({
      title: 'Masukkan ke Revisi?',
      message: `WO ${item.wo?.no_wo || ''} akan dipindahkan ke tahap Revisi.`,
      type: 'warning',
      confirmText: 'Ya, Revisi',
    });
    if (!yes) return;
    try {
      const now = new Date().toISOString();
      await dbUpdate('wo_progress', item.id, { status: 'SELESAI', started_at: item.started_at || now, completed_at: now });
      const rp = progress.find((p: Row) => p.work_order_id === item.work_order_id && p.stage_id === revisiStage.id);
      if (rp) await dbUpdate('wo_progress', rp.id, { status: 'TERSEDIA' });
      else await dbCreate('wo_progress', { work_order_id: item.work_order_id, stage_id: revisiStage.id, status: 'TERSEDIA' });
      await dbUpdate('work_orders', item.work_order_id, { current_stage_id: revisiStage.id });
      toast.success('Masuk Revisi', 'WO dipindahkan ke tahap Revisi.');
      await fetchData();
    } catch (e) { toast.error('Gagal', String(e)); }
  }

  // Admin: kembalikan WO ke tahap lebih awal MANA SAJA (bukan cuma 1 langkah).
  // Dipakai mis. buat WO yang terlanjur salah di Shipment → dikembalikan ke
  // Packing. Buka modal pemilih tahap tujuan (default 'Packing' bila lebih
  // awal). Tidak memulihkan stok yang sudah dipotong (itu aksi fisik gudang).
  function openRollbackModal(item: Row) {
    const idx = stages.findIndex((s: Row) => s.id === item.stage_id);
    if (idx <= 0) { toast.error('Tidak Bisa', 'Sudah di tahap pertama, tidak ada tahap sebelumnya.'); return; }
    const packingIdx = stages.findIndex((s: Row) => String(s.nama) === 'Packing');
    const def = (packingIdx >= 0 && packingIdx < idx) ? 'Packing' : String(stages[idx - 1].nama);
    setRollbackTarget(def);
    setRollbackItem(item);
  }

  async function handleRollbackTo(progressRow: Row, targetName: string) {
    const curIdx = stages.findIndex((s: Row) => s.id === progressRow.stage_id);
    const targetIdx = stages.findIndex((s: Row) => String(s.nama) === targetName);
    if (targetIdx < 0 || curIdx < 0 || targetIdx >= curIdx) {
      toast.error('Tidak Bisa', 'Tahap tujuan harus lebih awal dari tahap sekarang.');
      return;
    }
    try {
      // Tahap tujuan → TERSEDIA (reopen); semua tahap SETELAHnya s/d tahap
      // sekarang → BELUM (reset timestamp). Tahap sebelum tujuan tak disentuh.
      for (let i = targetIdx; i <= curIdx; i++) {
        const st = stages[i];
        const pr = progress.find((p: Row) => p.work_order_id === progressRow.work_order_id && p.stage_id === st.id);
        if (i === targetIdx) {
          if (pr) await dbUpdate('wo_progress', pr.id, { status: 'TERSEDIA', completed_at: null });
          else await dbCreate('wo_progress', { work_order_id: progressRow.work_order_id, stage_id: st.id, status: 'TERSEDIA' });
        } else if (pr) {
          await dbUpdate('wo_progress', pr.id, { status: 'BELUM', started_at: null, completed_at: null });
        }
      }
      // WO balik ke produksi → status PROSES, bersihkan tanda finished supaya
      // deadline jalan lagi & tombol Partial/Full Finished muncul lagi nanti.
      await dbUpdate('work_orders', progressRow.work_order_id, {
        current_stage_id: stages[targetIdx].id,
        status: 'PROSES_PRODUKSI',
        finished_partial_at: null,
        finished_full_at: null,
      });
      toast.success('Dikembalikan', `WO ${progressRow.wo?.no_wo || ''} dikembalikan ke ${targetName}.`);
      setRollbackItem(null);
      await fetchData();
    } catch (e) { toast.error('Gagal', String(e)); }
  }

  // Shipment "Partial Finished": tandai WO finished sebagian + kembalikan ke
  // QC Final. Deadline dibekukan (warning lewat deadline final
  // berhenti tampil). Tanggal finished = hari klik.
  async function handlePartialFinished(item: Row) {
    const qcStage = stages.find((s: Row) => String(s.nama) === 'QC Final');
    if (!qcStage) { toast.error('Gagal', 'Stage QC Final tidak ditemukan.'); return; }
    const yes = await toast.confirm({
      title: 'Partial Finished?',
      message: `WO ${item.wo?.no_wo || ''} ditandai Partial Finished dan dikembalikan ke QC Final. Deadline berhenti berjalan.`,
      type: 'warning',
      confirmText: 'Ya, Partial Finished',
    });
    if (!yes) return;
    try {
      // Shipment (stage sekarang) → BELUM; QC Final → TERSEDIA (buat kalau belum ada).
      await dbUpdate('wo_progress', item.id, { status: 'BELUM', started_at: null, completed_at: null });
      const qcProg = progress.find((p: Row) => p.work_order_id === item.work_order_id && p.stage_id === qcStage.id);
      if (qcProg) await dbUpdate('wo_progress', qcProg.id, { status: 'TERSEDIA', completed_at: null });
      else await dbCreate('wo_progress', { work_order_id: item.work_order_id, stage_id: qcStage.id, status: 'TERSEDIA' });
      await dbUpdate('work_orders', item.work_order_id, { current_stage_id: qcStage.id, finished_partial_at: todayISO, status: 'PROSES_PRODUKSI' });
      toast.success('Partial Finished', `WO kembali ke QC Final. Tgl finished partial: ${fmtDateLabel(todayISO)}.`);
      await fetchData();
    } catch (e) { toast.error('Gagal', String(e)); }
  }

  // Shipment "Full Finished": tandai WO selesai penuh, TETAP di Shipment.
  // Deadline dibekukan. Tanggal finished = hari klik.
  async function handleFullFinished(item: Row) {
    const yes = await toast.confirm({
      title: 'Full Finished?',
      message: `WO ${item.wo?.no_wo || ''} ditandai Full Finished. Tetap di Shipment, deadline berhenti berjalan.`,
      type: 'info',
      confirmText: 'Ya, Full Finished',
    });
    if (!yes) return;
    try {
      await dbUpdate('work_orders', item.work_order_id, { finished_full_at: todayISO });
      toast.success('Full Finished', `WO ditandai Full Finished. Tgl finished full: ${fmtDateLabel(todayISO)}.`);
      await fetchData();
    } catch (e) { toast.error('Gagal', String(e)); }
  }

  if (loading) return (
    <div className="space-y-4">
      <div className="h-12 bg-white/[0.03] rounded-lg animate-pulse" />
      {[1,2].map(i => <div key={i} className="h-32 bg-white/[0.03] rounded-xl animate-pulse" />)}
    </div>
  );

  function WoCard({ item, actions }: { item: Row; actions: React.ReactNode }) {
    const wo = item.wo;
    const activeReject = getActiveReject(item.work_order_id, item.stage_id);
    const rejectPending = activeReject && String(activeReject.status).toUpperCase() === 'PENDING';
    const rejectReturned = activeReject && String(activeReject.status).toUpperCase() === 'RETURNED';
    const pelunasanPending = isPelunasanPending(item);
    // Target selesai per WO (Barang Jadi - Siap Kirim). Kalau tanggal
    // Approval Design belum tercatat, targetInfo tidak muncul.
    const targetInfo = woTargets[Number(wo.id)];
    const targetSelesaiStage = targetInfo?.targets?.[activeStage] || '';
    const targetSelesaiFinal = targetInfo?.targetSelesai || '';
    // Penanda Shipment Partial/Full Finished. Kalau salah satu terisi, deadline
    // DIBEKUKAN — warning lewat deadline tidak lagi dihitung/ditampilkan.
    const normDate = (v: unknown): string => {
      if (!v) return '';
      const m = String(v instanceof Date ? v.toISOString() : v).match(/(\d{4})-(\d{2})-(\d{2})/);
      return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
    };
    const finishedPartial = normDate(wo.finished_partial_at);
    const finishedFull = normDate(wo.finished_full_at);
    const isFinished = !!(finishedPartial || finishedFull);
    // Status telat untuk stage aktif: kalau hari ini > target stage ini,
    // artinya sudah lewat SLA yang dijanjikan untuk lanjut ke stage berikut.
    // Kalau WO sudah finished (partial/full), deadline berhenti → selalu 'aman'.
    const lateStatus = (!isFinished && targetSelesaiStage) ? classifyLate(targetSelesaiStage, todayISO) : 'aman';
    const finalLateStatus = (!isFinished && targetSelesaiFinal) ? classifyLate(targetSelesaiFinal, todayISO) : 'aman';
    // Danger level: terlambat final (lewat QC Final target) lebih parah
    // dari terlambat stage. Kalau salah satu terlambat, styling card
    // seluruh row berubah jadi merah gelap dengan strip kiri agar
    // langsung kelihatan tanpa harus baca chip.
    const isDangerLate = finalLateStatus === 'terlambat' || lateStatus === 'terlambat';
    const isWarnLate = !isDangerLate && (finalLateStatus === 'warning' || lateStatus === 'warning');
    const cardWrapCls = isDangerLate
      ? 'relative flex flex-col gap-2 px-6 py-4 border-b border-red-500/25 bg-gradient-to-r from-red-500/[0.08] to-transparent hover:from-red-500/[0.12] transition-colors'
      : isWarnLate
        ? 'relative flex flex-col gap-2 px-6 py-4 border-b border-amber-500/20 bg-gradient-to-r from-amber-500/[0.05] to-transparent hover:from-amber-500/[0.08] transition-colors'
        : 'flex flex-col gap-2 px-6 py-4 border-b border-white/[0.04] last:border-0 hover:bg-white/[0.02] transition-colors';
    return (
      <div className={cardWrapCls}>
        {isDangerLate && (
          <span aria-hidden className="absolute left-0 top-2 bottom-2 w-0.5 rounded-r-full bg-red-500" />
        )}
        {isWarnLate && (
          <span aria-hidden className="absolute left-0 top-2 bottom-2 w-0.5 rounded-r-full bg-amber-500" />
        )}
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-sm font-medium text-blue-400 whitespace-nowrap">{wo.no_wo}</span>
              <span className={`text-sm font-semibold ${isDangerLate ? 'text-red-100' : 'text-white'}`}>{wo.customer_nama}</span>
              {finalLateStatus === 'terlambat' && (
                <span
                  title={`Target selesai final (QC Final) ${fmtDateLabel(targetSelesaiFinal)} — sudah lewat`}
                  className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border border-red-500/50 text-white bg-red-500/40 whitespace-nowrap"
                >
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" /></svg>
                  Lewat Deadline
                </span>
              )}
              {finalLateStatus !== 'terlambat' && lateStatus === 'terlambat' && (
                <span
                  title={`Target stage ini ${fmtDateLabel(targetSelesaiStage)} — sudah lewat`}
                  className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border border-red-500/40 text-red-300 bg-red-500/15 whitespace-nowrap"
                >
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" /></svg>
                  Terlambat SLA
                </span>
              )}
              {finalLateStatus !== 'terlambat' && lateStatus !== 'terlambat' && lateStatus === 'warning' && (
                <span
                  title={`Target stage ini ${fmtDateLabel(targetSelesaiStage)} — hari ini deadline`}
                  className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border border-amber-500/40 text-amber-300 bg-amber-500/15 whitespace-nowrap"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                  Hari-H
                </span>
              )}
              {rejectPending && (
                <span
                  title={String(activeReject.keterangan || '')}
                  className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full border border-rose-500/40 text-rose-300 bg-rose-500/15 whitespace-nowrap"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                  Reject: Menunggu Gudang
                </span>
              )}
              {rejectReturned && (
                <span
                  title={String(activeReject.keterangan || '')}
                  className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full border border-amber-500/40 text-amber-300 bg-amber-500/15 whitespace-nowrap"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                  Reject: Perbaiki di Tempat
                </span>
              )}
              {pelunasanPending && (
                <span
                  title="Bukti pelunasan sudah dikirim, menunggu Finance approve"
                  className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full border border-fuchsia-500/40 text-fuchsia-300 bg-fuchsia-500/15 whitespace-nowrap"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-fuchsia-400" />
                  Menunggu Review Finance
                </span>
              )}
              {finishedFull && (
                <span title={`Full Finished ${fmtDateLabel(finishedFull)} — deadline berhenti`}
                  className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border border-emerald-500/40 text-emerald-300 bg-emerald-500/15 whitespace-nowrap">
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
                  Full Finished
                </span>
              )}
              {!finishedFull && finishedPartial && (
                <span title={`Partial Finished ${fmtDateLabel(finishedPartial)} — deadline berhenti`}
                  className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border border-sky-500/40 text-sky-300 bg-sky-500/15 whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
                  Partial Finished
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 mt-1.5 text-xs">
              <span className="text-slate-300 font-medium">{wo.paket}</span>
              <span className="text-slate-600">|</span>
              <span className="text-slate-400">{wo.jumlah} pcs</span>
              {targetSelesaiFinal && !isFinished && (
                <>
                  <span className="text-slate-600">|</span>
                  <span className={`inline-flex items-center gap-1 ${finalLateStatus === 'terlambat' ? 'text-red-300' : finalLateStatus === 'warning' ? 'text-amber-300' : 'text-slate-400'}`}>
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}><path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5" /></svg>
                    Target selesai: <strong className="font-semibold">{fmtDateLabel(targetSelesaiFinal)}</strong>
                  </span>
                </>
              )}
            </div>
            {isFinished && (
              <div className={`mt-1.5 text-[11px] leading-snug max-w-2xl rounded-lg px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 border ${finishedFull ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-100' : 'bg-sky-500/10 border-sky-500/25 text-sky-100'}`}>
                <span className="inline-flex items-center gap-1">
                  <svg className="w-3.5 h-3.5 opacity-80" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}><path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" /></svg>
                  Tgl Deadline Lock: <strong className="font-semibold">{targetSelesaiFinal ? fmtDateLabel(targetSelesaiFinal) : '—'}</strong>
                </span>
                <span className="inline-flex items-center gap-1">
                  <svg className="w-3.5 h-3.5 opacity-80" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                  {finishedFull ? 'Tgl Finished Full' : 'Tgl Finished Partial'}: <strong className="font-semibold">{fmtDateLabel(finishedFull || finishedPartial)}</strong>
                </span>
                <span className="opacity-70 italic">Deadline berhenti</span>
              </div>
            )}
            {finalLateStatus === 'terlambat' && (
              <div className="mt-1.5 text-[11px] leading-snug max-w-2xl bg-red-500/20 border border-red-500/40 text-red-100 rounded-lg px-3 py-2 flex items-start gap-2">
                <svg className="w-4 h-4 shrink-0 mt-0.5 text-red-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" /></svg>
                <div>
                  <strong className="text-red-200 uppercase tracking-wider text-[10px]">Lewat Deadline Final</strong>
                  <div className="mt-0.5">
                    Target <strong>QC Final</strong> di <strong>{fmtDateLabel(targetSelesaiFinal)}</strong> — {daysBetweenLabel(targetSelesaiFinal, todayISO)}. Segera koordinasi dengan admin!
                  </div>
                </div>
              </div>
            )}
            {finalLateStatus !== 'terlambat' && lateStatus === 'terlambat' && (
              <div className="mt-1.5 text-[11px] leading-snug max-w-2xl bg-red-500/10 border border-red-500/20 text-red-200 rounded-lg px-2.5 py-1.5">
                ⚠ Stage <strong>{activeStage}</strong> harusnya selesai di <strong>{fmtDateLabel(targetSelesaiStage)}</strong> ({daysBetweenLabel(targetSelesaiStage, todayISO)}).
              </div>
            )}
            {activeReject && activeReject.keterangan && (
              <div className="mt-1.5 text-[11px] text-slate-500 leading-snug max-w-2xl">
                <span className="text-slate-600">Keterangan:</span> {String(activeReject.keterangan)}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {actions}
          </div>
        </div>
        {rejectPending && (
          <div className="flex items-center gap-2 text-[11px]">
            <span className="text-slate-500">Menunggu approval gudang.</span>
            <button
              onClick={() => cancelReject(Number(activeReject.id))}
              className="text-slate-400 hover:text-white underline underline-offset-2"
            >
              Batalkan permintaan
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Hero header */}
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-br from-emerald-500/[0.12] via-teal-500/[0.05] to-transparent p-5 sm:p-6">
        <div aria-hidden className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-emerald-500/10 blur-3xl pointer-events-none" />
        <div className="relative flex items-center gap-3 flex-wrap">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-emerald-500/25 to-emerald-500/5 border border-emerald-500/25 grid place-items-center shrink-0">
            <svg className="w-5 h-5 text-emerald-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 6.878V6a2.25 2.25 0 012.25-2.25h7.5A2.25 2.25 0 0118 6v.878m-12 0c.235-.083.487-.128.75-.128h10.5c.263 0 .515.045.75.128m-12 0A2.25 2.25 0 004.5 9v.878m13.5-3A2.25 2.25 0 0119.5 9v.878m0 0a2.246 2.246 0 00-.75-.128H5.25c-.263 0-.515.045-.75.128m15 0A2.25 2.25 0 0121 12v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6c0-.98.626-1.813 1.5-2.122" />
            </svg>
          </div>
          <div className="flex-1 min-w-[200px]">
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">Produksi</h1>
            <p className="text-[13px] text-slate-300 mt-0.5">
              Antrian per tahap produksi. Klik <strong className="text-white">Selesai & Lanjut</strong> untuk memindahkan WO ke tahap berikutnya.
            </p>
          </div>
          {/* Global search — cari WO / customer di semua stage. Hasil
              tampil sebagai dropdown chip dengan nama stage-nya + button
              jump ke tab. */}
          <div className="relative w-full sm:w-72 shrink-0">
            <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
            </svg>
            <input
              type="text"
              value={globalSearch}
              onChange={e => setGlobalSearch(e.target.value)}
              placeholder="Cari di semua stage..."
              title="Filter WO/customer di semua stage sekaligus. Auto-jump ke tab yang punya hasil."
              className="w-full bg-[#0d1117] border border-white/10 text-white text-sm placeholder-slate-500 rounded-xl pl-9 pr-8 py-2.5 focus:outline-none focus:border-emerald-500/40"
            />
            {globalSearch && (
              <button
                onClick={() => setGlobalSearch('')}
                title="Clear"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white p-1"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setVisualisasiOpen(true)}
              title="Lihat visualisasi beban antrian vs kapasitas per stage"
              className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold px-3.5 py-2.5 rounded-xl transition-colors shadow-lg shadow-blue-500/20"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
              </svg>
              Visualisasi
            </button>
            <div className="hidden md:flex items-center gap-2 bg-[#111827] border border-white/10 rounded-xl px-4 py-2.5">
              <svg className="w-4 h-4 text-emerald-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <div>
                <p className="text-[10px] font-semibold text-emerald-300/70 uppercase tracking-widest">Total Durasi SLA</p>
                <p className="text-sm font-bold text-white leading-tight">{totalDurasiHariKerja()} hari kerja</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {visualisasiOpen && (
        <VisualisasiModal
          onClose={() => setVisualisasiOpen(false)}
          progress={visibleProgress}
          wos={wos}
          stages={stages}
        />
      )}

      {/* Stage Tabs — pill style, indicator biru di bawah */}
      <div className="rounded-2xl bg-[#111827] border border-white/[0.06] overflow-x-auto">
        <div className="flex gap-0 min-w-max px-2 py-2">
          {PROD_STAGES.map(stage => {
            const stageRow = stages.find((s: Row) => s.nama === stage);
            const stageId = stageRow?.id;
            const count = searchedProgress.filter((p: Row) => p.stage_id === stageId && (p.status === 'TERSEDIA' || p.status === 'SEDANG')).length;
            const hasAccess = stageId ? canManageStage(stageId) : false;
            const isActiveTab = activeStage === stage;
            return (
              <button key={stage} onClick={() => setActiveStage(stage)}
                className={`relative flex items-center gap-2 px-4 py-2.5 rounded-xl text-[13px] font-medium whitespace-nowrap transition-all ${
                  isActiveTab
                    ? 'text-white bg-gradient-to-b from-blue-500/25 to-blue-500/10 border border-blue-500/30 shadow-inner'
                    : hasAccess
                      ? 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.03] border border-transparent'
                      : 'text-slate-600 hover:text-slate-500 border border-transparent'
                }`}>
                {stage}
                {!hasAccess && !isFullAccess && (
                  <svg className="w-3 h-3 text-slate-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
                  </svg>
                )}
                {count > 0 && (
                  <span className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 text-[10px] font-bold rounded-full ${
                    isActiveTab ? 'bg-white/20 text-white' : 'bg-blue-500/20 text-blue-300'
                  }`}>{count}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Read-only banner for non-permitted stages */}
      {!activeStageCanManage && !isFullAccess && (
        <div className="mt-4 flex items-center gap-3 p-4 rounded-xl bg-amber-500/5 border border-amber-500/20">
          <svg className="w-5 h-5 text-amber-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
          <p className="text-sm text-amber-400">Mode hanya lihat — Anda tidak memiliki akses untuk mengelola tahap <strong>{activeStage}</strong>.</p>
        </div>
      )}

      <div className="space-y-4 pt-6">
        {/* Antrian Section (one-click finish + advance) */}
        <div className="rounded-xl bg-[#111827] border border-white/[0.06] p-6 space-y-4">
          <div className="title-row [--title-basis:14rem]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/10 grid place-items-center shrink-0">
              <svg className="w-5 h-5 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-semibold text-white">Antrian {activeStage}</h2>
              <div className="flex items-center gap-4 mt-1 flex-wrap">
                <span className="text-xs text-slate-500">Total Qty: <strong className="text-white">{tersediaQty}</strong></span>
                <span className="text-xs text-slate-500">
                  Jumlah WO: <strong className="text-white">{tersediaWos.length}</strong>
                  {search && tersediaWosRaw.length !== tersediaWos.length && (
                    <span className="text-slate-500"> / {tersediaWosRaw.length}</span>
                  )}
                </span>
                {STAGE_DURATIONS[activeStage] !== undefined && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 text-emerald-300">
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    Durasi SLA:
                    {STAGE_DURATIONS[activeStage] === 0
                      ? <strong>hari yang sama</strong>
                      : <strong>+{STAGE_DURATIONS[activeStage]} hari kerja</strong>}
                  </span>
                )}
              </div>
            </div>
          </div>
            {tersediaLateCount > 0 && (() => {
              // Tampilkan jumlah pcs kalau stage aktif punya kapasitas
              // per pcs (Printing Layout ke bawah). Stage per-WO (Proofing)
              // atau tanpa limit → tampilkan WO saja.
              const cap = STAGE_CAPACITY[activeStage];
              const showPcs = cap?.unit === 'pcs';
              return (
                <div
                  title={`Jumlah WO yang sudah lewat target SLA (stage aktif atau QC Final). ${showPcs ? `Total ${tersediaLate.pcs} pcs.` : ''} Cek chip merah 'Terlambat SLA' / 'Lewat Deadline' di daftar antrian.`}
                  className="flex items-center gap-2 shrink-0 bg-red-500/[0.12] border border-red-500/40 rounded-xl px-3 py-2 shadow-lg shadow-red-500/10"
                >
                  <div className="w-8 h-8 rounded-lg bg-red-500/20 border border-red-500/40 grid place-items-center text-red-200">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
                    </svg>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-red-300 uppercase tracking-widest">Terlambat SLA</p>
                    <p className="text-lg font-bold text-white leading-tight tabular-nums">
                      {tersediaLateCount} WO
                      {showPcs && (
                        <span className="text-[11px] font-medium text-red-200 ml-1.5">
                          · {tersediaLate.pcs} pcs
                        </span>
                      )}
                    </p>
                  </div>
                </div>
              );
            })()}
          </div>
          {/* Capacity meter — beban antrian vs kapasitas harian.
              Unit 'wo' untuk Proofing (per WO), 'pcs' untuk stage produksi
              fisik. Stage tanpa limit (Approval Design/Pattern/WO/Layout)
              di-skip supaya tidak nampil section kosong. */}
          {(() => {
            const cap = STAGE_CAPACITY[activeStage];
            if (!cap) return null;
            const current = cap.unit === 'wo' ? tersediaWos.length : tersediaQty;
            const pct = cap.limit > 0 ? Math.min(100, Math.round((current / cap.limit) * 100)) : 0;
            const overPct = cap.limit > 0 && current > cap.limit ? Math.round(((current - cap.limit) / cap.limit) * 100) : 0;
            const status = classifyCapacity(current, cap.limit);
            const barColor =
              status === 'lebih' ? 'bg-gradient-to-r from-red-500 to-red-400'
              : status === 'penuh' ? 'bg-gradient-to-r from-amber-500 to-orange-400'
              : status === 'hampir' ? 'bg-gradient-to-r from-amber-400 to-yellow-400'
              : 'bg-gradient-to-r from-emerald-500 to-teal-400';
            const wrapCls =
              status === 'lebih' ? 'border-red-500/30 bg-red-500/[0.06]'
              : status === 'penuh' ? 'border-orange-500/30 bg-orange-500/[0.06]'
              : status === 'hampir' ? 'border-amber-500/25 bg-amber-500/[0.05]'
              : 'border-white/[0.06] bg-white/[0.02]';
            const iconColor =
              status === 'lebih' ? 'text-red-300'
              : status === 'penuh' ? 'text-orange-300'
              : status === 'hampir' ? 'text-amber-300'
              : 'text-emerald-300';
            const statusChip =
              status === 'lebih' ? { label: 'OVER LIMIT', cls: 'border-red-500/40 bg-red-500/20 text-red-100' }
              : status === 'penuh' ? { label: 'PENUH', cls: 'border-orange-500/40 bg-orange-500/20 text-orange-100' }
              : status === 'hampir' ? { label: 'HAMPIR PENUH', cls: 'border-amber-500/35 bg-amber-500/15 text-amber-100' }
              : { label: 'AMAN', cls: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-100' };
            return (
              <div className={`rounded-xl border p-3 ${wrapCls}`}>
                <div className="flex items-center gap-3 flex-wrap">
                  <div className={`w-9 h-9 rounded-lg bg-white/[0.03] border border-white/10 grid place-items-center shrink-0 ${iconColor}`}>
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3v11.25A2.25 2.25 0 006 16.5h2.25M3.75 3h-1.5m1.5 0h16.5m0 0h1.5m-1.5 0v11.25A2.25 2.25 0 0118 16.5h-2.25m-7.5 0h7.5m-7.5 0l-1 3m8.5-3l1 3m0 0l.5 1.5m-.5-1.5h-9.5m0 0l-.5 1.5m.75-9l3-3 2.148 2.148A12.061 12.061 0 0116.5 7.605" />
                    </svg>
                  </div>
                  <div className="flex-1 min-w-[180px]">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-widest">Kapasitas Harian</span>
                      <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border ${statusChip.cls}`}>
                        {status === 'lebih' && (
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" /></svg>
                        )}
                        {statusChip.label}
                      </span>
                    </div>
                    <div className="mt-1 flex items-baseline gap-2">
                      <span className={`text-lg font-bold tabular-nums ${status === 'lebih' ? 'text-red-100' : 'text-white'}`}>{current}</span>
                      <span className="text-[13px] text-slate-500">/ {cap.limit} {cap.unit === 'wo' ? 'WO' : 'pcs'}</span>
                      {status === 'lebih' && (
                        <span className="ml-1 text-[11px] font-semibold text-red-300">(+{current - cap.limit} {cap.unit === 'wo' ? 'WO' : 'pcs'}, {overPct}% over)</span>
                      )}
                    </div>
                    <div className="mt-2 relative h-2 rounded-full bg-white/[0.05] overflow-hidden">
                      <div
                        className={`h-full ${barColor} rounded-full transition-all duration-500`}
                        style={{ width: `${pct}%` }}
                      />
                      {status === 'lebih' && (
                        <div aria-hidden className="absolute inset-y-0 right-0 w-1 bg-red-500/60 rounded-r-full animate-pulse" />
                      )}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500">
                      <span>0</span>
                      <span className="text-slate-400">
                        {cap.unit === 'wo' ? 'per model WO' : 'per pcs (semua ukuran)'}
                      </span>
                      <span>{cap.limit}</span>
                    </div>
                  </div>
                </div>
                {status === 'lebih' && (
                  <div className="mt-3 flex items-start gap-2 text-[11px] leading-snug bg-red-500/10 border border-red-500/25 text-red-100 rounded-lg px-3 py-2">
                    <svg className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" /></svg>
                    <div>
                      <strong>Overload!</strong> Beban antrian melebihi kapasitas harian. Prioritaskan WO paling mendekati deadline atau lakukan overtime.
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
          {/* Per-stage search di baris sendiri supaya tidak kepotong /
              ke-wrap tersembunyi pas ruang antrian sempit atau role
              dengan sidebar yang lebih lebar. Selalu terlihat untuk
              semua role (super admin, proofing, produksi, dsb). */}
          <div className="relative w-full">
            <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
            </svg>
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Cari WO, customer, paket..."
              className="w-full bg-[#0d1117] border border-white/10 text-white text-sm placeholder-slate-500 rounded-lg pl-9 pr-8 py-2 focus:outline-none focus:border-blue-500/40"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                title="Clear"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white p-1"
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            )}
          </div>
        </div>

        {/* List */}
        <div className="rounded-xl bg-[#111827] border border-white/[0.06] overflow-hidden">
          {tersediaWos.length === 0 ? (
            <div className="px-6 py-10 text-center">
              <p className="text-sm text-slate-500">
                {search
                  ? `Tidak ada perintah kerja yang cocok dengan "${search}".`
                  : 'Tidak ada perintah kerja yang tersedia untuk tahap ini.'}
              </p>
            </div>
          ) : (
            tersediaWos.map(item => {
              const gatedWaiting = isWaitingListGated(item);
              const gatedProof = isProofingGated(item);
              const gatedReject = isRejectGated(item);
              const gatedPelunasan = isPelunasanPending(item);
              const gated = gatedWaiting || gatedProof || gatedReject || gatedPelunasan;
              // Differentiate whether the block is at the Bukti step or
              // the Finance approve step so the operator knows who
              // needs to act.
              const waitingOrd = gatedWaiting ? ordersById[Number(item.wo?.order_id)] : null;
              const buktiPending = waitingOrd && Number(waitingOrd.bukti_uploaded) !== 1;
              // At Shipment (stage terakhir), tombol utamanya label
              // 'Submit Pelunasan' — buka upload modal, bukan straight
              // advance. Setelah Finance approve, WO ditandai SELESAI.
              const isShipmentStage = activeStage === 'Shipment';
              const gateLabel = gatedPelunasan
                ? 'Menunggu Finance'
                : gatedWaiting
                  ? (buktiPending ? 'Menunggu Bukti' : 'Menunggu Finance')
                  : gatedProof
                    ? 'Menunggu WO'
                    : gatedReject
                      ? 'Menunggu Gudang'
                      : isShipmentStage
                        ? 'Submit Pelunasan'
                        : 'Selesai & Lanjut';
              const gateTitle = gatedPelunasan
                ? 'Bukti pelunasan sudah dikirim, tunggu Finance review'
                : gatedWaiting
                  ? (buktiPending
                      ? 'CS Order belum upload bukti pembayaran DP Produksi'
                      : 'Finance belum approve invoice — buka menu Approval Finance')
                  : gatedProof
                    ? 'Buat/konfirmasi WO di Menu Work Orders dulu'
                    : gatedReject
                      ? 'Permintaan bahan reject masih menunggu approval gudang'
                      : isShipmentStage
                        ? 'Upload bukti pelunasan → dikirim ke Finance untuk review; setelah approve WO selesai'
                        : undefined;
              // Views button muncul untuk semua stage SETELAH "Approval WO"
              // (index > 4 di PROD_STAGES). Buka modal berisi gambar
              // Desain Mock Up + Pattern dari WO1 spec.
              const showViewsBtn = PROD_STAGES.indexOf(activeStage) > PROD_STAGES.indexOf('Approval WO');
              return (
              <WoCard key={item.id} item={item} actions={
                <>
                  {/* Views (lihat desain mock up + pattern) — SELALU tersedia untuk
                      stage setelah Approval WO, termasuk akun read-only spt QC Final,
                      supaya bisa lihat mockup walau tidak mengelola stage. */}
                  {showViewsBtn && (
                    <button onClick={() => setViewsWoId(Number(item.wo?.id) || null)}
                      className="text-xs font-medium text-sky-300 border border-sky-500/20 bg-sky-500/10 px-3 py-1.5 rounded-lg hover:bg-sky-500/20 transition-colors flex items-center gap-1.5"
                      title="Lihat desain mock up + pattern">
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" /><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                      Views
                    </button>
                  )}
                  {activeStageCanManage || isFullAccess ? (
                  <>
                    {/* Kembalikan tampil utk siapa pun yg bisa manage tahap ini
                        (sama dgn tombol Selesai/Finished di blok ini) — termasuk
                        SPV Produksi, bukan cuma full-access. Bukan tahap pertama. */}
                    {stages.findIndex((s: Row) => s.id === item.stage_id) > 0 && (
                      <button onClick={() => openRollbackModal(item)}
                        className="text-xs font-medium text-amber-400 border border-amber-500/20 bg-amber-500/10 px-3 py-1.5 rounded-lg hover:bg-amber-500/20 transition-colors flex items-center gap-1.5"
                        title="Kembalikan WO ke tahap lebih awal (mis. ke Packing)">
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3" /></svg>
                        Kembalikan
                      </button>
                    )}
                    {activeStage === 'Approval Proofing' && (
                      <button onClick={() => handleRevisi(item)}
                        className="text-xs font-medium text-amber-300 border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 rounded-lg hover:bg-amber-500/20 transition-colors flex items-center gap-1.5"
                        title="Masukkan WO ke tahap Revisi">
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" /></svg>
                        Revisi
                      </button>
                    )}
                    {REJECT_STAGES.has(activeStage) && (
                      <button onClick={() => openRejectModal(item)}
                        className="text-xs font-medium text-rose-400 border border-rose-500/20 bg-rose-500/10 px-3 py-1.5 rounded-lg hover:bg-rose-500/20 transition-colors">
                        Reject
                      </button>
                    )}
                    {/* Shipment: Partial / Full Finished. Sembunyikan kalau
                        WO sudah Full Finished (biar tidak diklik ganda). */}
                    {isShipmentStage && !item.wo?.finished_full_at && (
                      <>
                        <button onClick={() => handlePartialFinished(item)}
                          className="text-xs font-medium text-sky-300 border border-sky-500/20 bg-sky-500/10 px-3 py-1.5 rounded-lg hover:bg-sky-500/20 transition-colors"
                          title="Tandai selesai sebagian → kembali ke QC Final, deadline berhenti">
                          Partial Finished
                        </button>
                        <button onClick={() => handleFullFinished(item)}
                          className="text-xs font-medium text-emerald-300 border border-emerald-500/25 bg-emerald-500/15 px-3 py-1.5 rounded-lg hover:bg-emerald-500/25 transition-colors"
                          title="Tandai selesai penuh → tetap di Shipment, deadline berhenti">
                          Full Finished
                        </button>
                      </>
                    )}
                    <button onClick={() => handleSelesai(item)}
                      disabled={gated}
                      title={gateTitle}
                      className={`text-xs font-medium border px-3 py-1.5 rounded-lg transition-colors ${
                        gated
                          ? 'text-slate-500 border-white/[0.06] bg-white/[0.02] cursor-not-allowed'
                          : 'text-emerald-400 border-emerald-500/20 bg-emerald-500/10 hover:bg-emerald-500/20'
                      }`}>
                      {gateLabel}
                    </button>
                  </>
                  ) : (
                    <span className="text-xs text-slate-600 italic">Read only</span>
                  )}
                </>
              } />
              );
            })
          )}
        </div>
      </div>

      {rollbackItem && (() => {
        const curIdx = stages.findIndex((s: Row) => s.id === rollbackItem.stage_id);
        const earlier = curIdx > 0 ? stages.slice(0, curIdx) : [];
        const curName = stages[curIdx]?.nama || '';
        return (
          <>
            <div className="fixed inset-0 bg-black/50 z-40" onClick={() => setRollbackItem(null)} />
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => setRollbackItem(null)}>
              <div className="w-full max-w-md bg-[#111827] border border-white/[0.08] rounded-xl shadow-2xl shadow-black/50" onClick={e => e.stopPropagation()}>
                <div className="px-5 py-4 border-b border-white/[0.06]">
                  <h3 className="text-base font-bold text-white">Kembalikan WO</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {rollbackItem.wo?.no_wo || 'WO'} · {rollbackItem.wo?.customer_nama || ''} — sekarang di <strong className="text-amber-300">{curName}</strong>.
                  </p>
                </div>
                <div className="p-5 space-y-3">
                  <label className="block">
                    <span className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Kembalikan ke tahap</span>
                    <select value={rollbackTarget} onChange={e => setRollbackTarget(e.target.value)}
                      className="w-full h-10 rounded-lg bg-[#0d1117] border border-white/10 text-sm text-white px-3 focus:outline-none focus:border-amber-500/40">
                      {earlier.map((s: Row) => <option key={s.id} value={String(s.nama)}>{String(s.nama)}</option>)}
                    </select>
                  </label>
                  <p className="text-[12px] text-amber-300/80 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2 leading-relaxed">
                    Tahap <strong>{rollbackTarget}</strong> dibuka lagi (TERSEDIA). Semua tahap setelahnya s/d {curName} di-reset. Tanda finished dibersihkan. Stok yang terlanjur dipotong TIDAK dikembalikan otomatis.
                  </p>
                </div>
                <div className="px-5 py-4 border-t border-white/[0.06] flex justify-end gap-2">
                  <button onClick={() => setRollbackItem(null)}
                    className="px-4 py-2 rounded-lg border border-white/10 text-sm text-slate-300 hover:bg-white/[0.04]">Batal</button>
                  <button onClick={() => handleRollbackTo(rollbackItem, rollbackTarget)}
                    className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-sm font-semibold">Ya, Kembalikan</button>
                </div>
              </div>
            </div>
          </>
        );
      })()}

      {rejectItem && (
        <>
          <div className="fixed inset-0 bg-black/50 z-40" onClick={closeRejectModal} />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className={`w-full ${rejectTipe === 'WITH_BAHAN' ? 'max-w-4xl' : 'max-w-md'} bg-[#111827] border border-white/[0.06] rounded-xl shadow-2xl shadow-black/50 flex flex-col max-h-[92dvh]`}>
              <div className="px-6 py-5 border-b border-white/[0.06] flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-base font-semibold text-white">Reject di Tahap {activeStage}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    WO {rejectItem.wo?.no_wo} · {rejectItem.wo?.customer_nama}
                  </p>
                </div>
                <button onClick={closeRejectModal} className="text-slate-500 hover:text-white p-1">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>

              <div className="px-6 py-5 space-y-4 overflow-y-auto">
                <div>
                  <label className="block text-sm font-medium text-white mb-2">Jenis Reject</label>
                  <div className="grid grid-cols-1 gap-2">
                    <label className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${rejectTipe === 'WITHOUT_BAHAN' ? 'border-rose-500/40 bg-rose-500/10' : 'border-white/10 bg-[#0d1117] hover:border-white/20'}`}>
                      <input type="radio" name="rejectTipe" checked={rejectTipe === 'WITHOUT_BAHAN'} onChange={() => setRejectTipe('WITHOUT_BAHAN')} className="mt-1 accent-rose-500" />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-white">Tanpa Penambahan Bahan</div>
                        <div className="text-xs text-slate-500 mt-0.5">Barang dikembalikan ke proses untuk diperbaiki, tidak butuh bahan baru dari gudang.</div>
                      </div>
                    </label>
                    <label className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${rejectTipe === 'WITH_BAHAN' ? 'border-rose-500/40 bg-rose-500/10' : 'border-white/10 bg-[#0d1117] hover:border-white/20'}`}>
                      <input type="radio" name="rejectTipe" checked={rejectTipe === 'WITH_BAHAN'} onChange={() => setRejectTipe('WITH_BAHAN')} className="mt-1 accent-rose-500" />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-white">Dengan Penambahan Bahan</div>
                        <div className="text-xs text-slate-500 mt-0.5">Kirim form permintaan bahan ke gudang; produksi lanjut setelah bahan siap.</div>
                      </div>
                    </label>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-white mb-1.5">Keterangan Reject <span className="text-rose-400">*</span></label>
                  <textarea
                    value={rejectKeterangan}
                    onChange={e => setRejectKeterangan(e.target.value)}
                    rows={3}
                    placeholder="Contoh: jahitan lepas di bagian bahu, warna tidak sesuai proofing..."
                    className="w-full bg-[#0d1117] border border-white/10 text-white placeholder-slate-500 focus:border-blue-500/50 focus:outline-none rounded-lg px-3 py-2 text-sm"
                  />
                </div>

                {rejectTipe === 'WITH_BAHAN' && (
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label className="block text-sm font-medium text-white">
                        Form Permintaan Gudang <span className="text-rose-400">*</span>
                      </label>
                      <span className="text-[11px] text-slate-500">
                        CUST = <span className="text-slate-300">{rejectItem.wo?.customer_nama || '-'}</span>
                      </span>
                    </div>
                    <div className="border border-white/10 rounded-lg overflow-hidden">
                      <div className="overflow-x-auto max-h-[52dvh] overflow-y-auto">
                        <table className="w-full min-w-[640px] text-xs">
                          <thead className="sticky top-0 bg-[#0d1117] z-10">
                            <tr className="border-b border-white/10">
                              <th className="w-10 px-2 py-2 text-slate-400 font-medium text-center">NO</th>
                              <th className="text-left px-3 py-2 text-slate-400 font-medium">ITEM</th>
                              <th className="text-left px-3 py-2 text-slate-400 font-medium">BAHAN</th>
                              <th className="text-left px-3 py-2 text-slate-400 font-medium">WARNA</th>
                              <th className="text-left px-3 py-2 text-slate-400 font-medium">KUANTITAS</th>
                              <th className="w-8" />
                            </tr>
                          </thead>
                          <tbody>
                            {rejectRows.map((row, idx) => {
                              const colorTint: Record<string, string> = {
                                gray: 'bg-slate-500/10',
                                peach: 'bg-orange-500/10',
                                blue: 'bg-blue-500/10',
                                green: 'bg-emerald-500/10',
                                yellow: 'bg-yellow-500/10',
                                red: 'bg-rose-500/15',
                              };
                              const rowBg = row.color ? colorTint[row.color] : (row.isSize ? 'bg-white/[0.02]' : '');
                              const isPredefined = idx < GUDANG_FORM_ITEMS.length;
                              return (
                                <tr key={idx} className={`border-b border-white/[0.04] ${rowBg}`}>
                                  <td className="text-center text-slate-500 tabular-nums px-2 py-1.5">{idx + 1}</td>
                                  <td className={`px-3 py-1.5 ${row.isSize ? 'pl-8 text-slate-400 font-semibold' : 'text-slate-200 font-medium'}`}>
                                    {isPredefined ? (
                                      row.item
                                    ) : (
                                      <input
                                        type="text"
                                        value={row.item}
                                        onChange={e => updateCustomItemName(idx, e.target.value)}
                                        placeholder="Nama item"
                                        className="w-full bg-transparent border-b border-white/10 text-slate-200 px-1 py-0.5 focus:outline-none focus:border-blue-500/50"
                                      />
                                    )}
                                  </td>
                                  <td className="px-1.5 py-1">
                                    <input type="text" value={row.bahan}
                                      onChange={e => updateRejectRow(idx, 'bahan', e.target.value)}
                                      className="w-full bg-transparent border-b border-white/10 text-slate-200 px-2 py-1 focus:outline-none focus:border-blue-500/50" />
                                  </td>
                                  <td className="px-1.5 py-1">
                                    <input type="text" value={row.warna}
                                      onChange={e => updateRejectRow(idx, 'warna', e.target.value)}
                                      className="w-full bg-transparent border-b border-white/10 text-slate-200 px-2 py-1 focus:outline-none focus:border-blue-500/50" />
                                  </td>
                                  <td className="px-1.5 py-1">
                                    <input type="text" value={row.kuantitas}
                                      onChange={e => updateRejectRow(idx, 'kuantitas', e.target.value)}
                                      className="w-full bg-transparent border-b border-white/10 text-slate-200 px-2 py-1 focus:outline-none focus:border-blue-500/50" />
                                  </td>
                                  <td className="px-1">
                                    {!isPredefined && (
                                      <button onClick={() => removeRejectRow(idx)} title="Hapus baris"
                                        className="text-slate-600 hover:text-rose-400 p-1">
                                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                    <div className="flex items-center justify-between mt-2">
                      <button onClick={addCustomRejectRow}
                        className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-1">
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
                        Tambah baris custom
                      </button>
                      <p className="text-[11px] text-slate-500">Isi kolom Bahan / Warna / Kuantitas hanya untuk baris yang diperlukan.</p>
                    </div>
                  </div>
                )}
              </div>

              <div className="px-6 py-4 border-t border-white/[0.06] flex items-center justify-end gap-2 shrink-0">
                <button onClick={closeRejectModal} disabled={rejectSaving}
                  className="text-sm font-medium text-slate-400 hover:text-white px-4 py-2 rounded-lg transition-colors disabled:opacity-50">
                  Batal
                </button>
                <button onClick={submitReject} disabled={rejectSaving}
                  className="text-sm font-medium text-white bg-rose-600 hover:bg-rose-500 px-4 py-2 rounded-lg transition-colors disabled:opacity-50">
                  {rejectSaving ? 'Menyimpan...' : 'Simpan Reject'}
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {pelunasanItem && (
        <>
          <div className="fixed inset-0 bg-black/50 z-40" onClick={pelunasanSaving ? undefined : closePelunasanModal} />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="w-full max-w-lg bg-[#111827] border border-white/[0.06] rounded-xl shadow-2xl shadow-black/50 flex flex-col max-h-[92dvh]">
              <div className="px-6 py-4 border-b border-white/[0.06] flex items-start justify-between shrink-0">
                <div>
                  <h3 className="text-base font-semibold text-white">Upload Bukti Pelunasan</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    WO {pelunasanItem.wo?.no_wo} · {pelunasanItem.wo?.customer_nama}
                  </p>
                </div>
                <button onClick={closePelunasanModal} disabled={pelunasanSaving}
                  className="text-slate-500 hover:text-white p-1 disabled:opacity-50">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>

              <div className="px-6 py-5 space-y-4 overflow-y-auto">
                <div className="text-[11px] text-slate-500 border border-white/[0.06] bg-white/[0.02] rounded-lg p-3 leading-relaxed">
                  Upload bukti transfer pelunasan customer. Setelah submit, order dikirim ke <strong className="text-white">Approval Finance</strong> untuk review. WO tetap di stage Shipment dengan status <em>menunggu review Finance</em>. Setelah Finance approve, order otomatis dinyatakan <strong className="text-white">SELESAI</strong>.
                </div>

                {!pelunasanBukti ? (
                  <label
                    onDragEnter={(e) => { e.preventDefault(); if (!pelunasanUploading) setPelunasanDragOver(true); }}
                    onDragOver={(e) => { e.preventDefault(); if (!pelunasanUploading) setPelunasanDragOver(true); }}
                    onDragLeave={(e) => {
                      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                      setPelunasanDragOver(false);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setPelunasanDragOver(false);
                      const f = e.dataTransfer.files?.[0];
                      if (f && !pelunasanUploading) handlePelunasanFile(f);
                    }}
                    className={`flex flex-col items-center justify-center gap-2 border-2 border-dashed rounded-lg py-8 cursor-pointer transition-colors ${
                      pelunasanUploading
                        ? 'border-white/10 opacity-60 cursor-wait'
                        : pelunasanDragOver
                          ? 'border-blue-500/60 bg-blue-500/10'
                          : 'border-white/10 hover:border-blue-500/40 hover:bg-white/[0.02]'
                    }`}
                  >
                    {pelunasanUploading ? (
                      <>
                        <svg className="w-8 h-8 text-blue-400 animate-spin" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                        </svg>
                        <span className="text-sm text-slate-300">Mengupload...</span>
                      </>
                    ) : (
                      <>
                        <svg className={`w-8 h-8 ${pelunasanDragOver ? 'text-blue-400' : 'text-slate-500'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                        </svg>
                        <span className={`text-sm ${pelunasanDragOver ? 'text-blue-300' : 'text-slate-300'}`}>
                          {pelunasanDragOver ? 'Lepaskan file di sini' : 'Klik atau drop file untuk upload'}
                        </span>
                        <span className="text-[11px] text-slate-500">PNG, JPG, PDF · max 50 MB · drag dari WhatsApp / folder OK</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handlePelunasanFile(f);
                      }}
                      disabled={pelunasanUploading}
                    />
                  </label>
                ) : (
                  <div className="border border-white/10 rounded-lg p-3 space-y-2 bg-[#0d1117]">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <svg className="w-4 h-4 text-emerald-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span className="text-xs text-slate-300 truncate">{pelunasanBuktiName || pelunasanFile?.name || 'bukti.tf'}</span>
                      </div>
                      <button
                        onClick={() => { setPelunasanFile(null); setPelunasanBukti(null); setPelunasanBuktiName(''); }}
                        className="text-xs text-slate-500 hover:text-rose-400 shrink-0"
                      >
                        Ganti
                      </button>
                    </div>
                    {(pelunasanBukti.startsWith('data:image')
                      || /\.(png|jpe?g|gif|webp)$/i.test(pelunasanBuktiName)
                      || pelunasanBukti.startsWith('/api/files/')) && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={pelunasanBukti} alt="Bukti Pelunasan" className="max-h-64 rounded border border-white/10 mx-auto" />
                    )}
                  </div>
                )}
              </div>

              <div className="px-6 py-4 border-t border-white/[0.06] flex items-center justify-end gap-2 shrink-0">
                <button onClick={closePelunasanModal} disabled={pelunasanSaving}
                  className="text-sm font-medium text-slate-400 hover:text-white px-4 py-2 rounded-lg transition-colors disabled:opacity-50">
                  Batal
                </button>
                <button onClick={submitPelunasan} disabled={pelunasanSaving || pelunasanUploading || !pelunasanBukti}
                  className="text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 px-5 py-2 rounded-lg transition-colors disabled:opacity-40">
                  {pelunasanSaving ? 'Menyimpan...' : 'Submit ke Finance'}
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {viewsWoId != null && (
        <ViewsModal woId={viewsWoId} onClose={() => setViewsWoId(null)} />
      )}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────
   VisualisasiModal — 2 grafik yang menunjukkan beban antrian saat ini
   dibanding kapasitas harian per stage. Chart pakai Recharts (LineChart)
   sesuai contoh line chart di briefing.
   Chart 1: stage per WO (Proofing 15/hari).
   Chart 2: stage per pcs (Printing Layout dst).
   ───────────────────────────────────────────────────────────────────── */

interface VisualisasiModalProps {
  onClose: () => void;
  progress: Row[];
  wos: Row[];
  stages: Row[];
}

function VisualisasiModal({ onClose, progress, wos, stages }: VisualisasiModalProps) {
  // Peta stage id → nama dari data DB (bukan hard-coded label).
  const stageById = useMemo(() => {
    const m: Record<number, string> = {};
    for (const s of stages) m[Number(s.id)] = String(s.nama);
    return m;
  }, [stages]);

  // Untuk tiap stage yang punya kapasitas, hitung beban antrian saat ini:
  // - Unit WO: count wo_progress TERSEDIA/SEDANG.
  // - Unit pcs: sum jumlah dari WO yang wo_progress-nya TERSEDIA/SEDANG.
  const rows = useMemo(() => {
    // work_orders lookup untuk sum pcs
    const woById: Record<number, Row> = {};
    for (const w of wos) woById[Number(w.id)] = w;

    const list: {
      stage: string;
      shortLabel: string;
      unit: 'wo' | 'pcs';
      limit: number;
      current: number;
    }[] = [];
    for (const [stage, cap] of Object.entries(STAGE_CAPACITY)) {
      if (!cap) continue;
      const stageRow = stages.find(s => String(s.nama) === stage);
      if (!stageRow) continue;
      const stageId = Number(stageRow.id);
      const progressRows = progress.filter(p =>
        Number(p.stage_id) === stageId && (p.status === 'TERSEDIA' || p.status === 'SEDANG')
      );
      let current = 0;
      if (cap.unit === 'wo') {
        current = progressRows.length;
      } else {
        current = progressRows.reduce((sum, p) => {
          const wo = woById[Number(p.work_order_id)];
          return sum + (Number(wo?.jumlah) || 0);
        }, 0);
      }
      list.push({
        stage,
        shortLabel: stage.replace('Barang Jadi - Siap Kirim', 'Brg Jadi')
          .replace('QC Panel Process', 'QC Panel')
          .replace('Printing Layout', 'Print Layout')
          .replace('Printing Process', 'Printing')
          .replace('Sublim Press', 'Sublim')
          .replace('Fabric Cutting', 'Fabric'),
        unit: cap.unit,
        limit: cap.limit,
        current,
      });
    }
    return list;
  }, [progress, wos, stages, stageById]);

  const woRows = rows.filter(r => r.unit === 'wo');
  const pcsRows = rows.filter(r => r.unit === 'pcs');

  return (
    <>
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[60]" onClick={onClose} />
      <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 overflow-y-auto pointer-events-none">
        <div
          className="bg-[#0f1626] border border-white/[0.08] rounded-2xl shadow-2xl w-full max-w-5xl my-8 flex flex-col max-h-[92dvh] pointer-events-auto"
          onClick={e => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.06] bg-gradient-to-r from-blue-500/[0.10] to-transparent">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-500/25 grid place-items-center">
                <svg className="w-5 h-5 text-blue-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
                </svg>
              </div>
              <div>
                <h3 className="text-lg font-bold text-white">Visualisasi Beban Antrian</h3>
                <p className="text-xs text-slate-500 mt-0.5">Beban antrian saat ini vs kapasitas harian per stage.</p>
              </div>
            </div>
            <button onClick={onClose} className="text-slate-500 hover:text-white transition-colors p-1.5 hover:bg-white/[0.05] rounded-lg">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Body: 2 chart section */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            <ChartSection
              title="Stage per WO"
              subtitle="Stage yang kapasitasnya dihitung per Work Order (Proofing)."
              rows={woRows}
              unitLabel="WO"
              accent="cyan"
            />
            <ChartSection
              title="Stage per Pcs"
              subtitle="Stage produksi fisik yang kapasitasnya dihitung per pcs."
              rows={pcsRows}
              unitLabel="pcs"
              accent="emerald"
            />
          </div>
        </div>
      </div>
    </>
  );
}

// Line chart section — 2 line (Antrian sekarang vs Kapasitas harian).
// Pakai Recharts LineChart sesuai gaya contoh 'Data Penjualan' di briefing.
function ChartSection({
  title, subtitle, rows, unitLabel, accent,
}: {
  title: string;
  subtitle: string;
  rows: { stage: string; shortLabel: string; unit: string; limit: number; current: number }[];
  unitLabel: string;
  accent: 'cyan' | 'emerald';
}) {
  const currentColor = accent === 'cyan' ? '#22d3ee' : '#34d399';
  const currentColorDim = accent === 'cyan' ? 'rgba(34, 211, 238, 0.15)' : 'rgba(52, 211, 153, 0.15)';
  const overLimit = rows.some(r => r.current > r.limit);

  if (rows.length === 0) {
    return (
      <div className="rounded-xl bg-[#0d1117] border border-white/10 p-6 text-center">
        <p className="text-sm text-slate-500">Tidak ada stage dengan unit {unitLabel} yang aktif.</p>
      </div>
    );
  }

  return (
    <div className="rounded-xl bg-[#0d1117] border border-white/10 overflow-hidden">
      <div className="px-5 py-3 border-b border-white/[0.06] flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h4 className="text-sm font-bold text-white">{title}</h4>
          <p className="text-[11px] text-slate-500 mt-0.5">{subtitle}</p>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5" style={{ backgroundColor: currentColor }} />
            <span className="text-slate-300">Antrian ({unitLabel})</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t border-dashed border-red-400" />
            <span className="text-slate-300">Kapasitas harian</span>
          </span>
        </div>
      </div>
      <div className="p-4">
        <RechartLine rows={rows} currentColor={currentColor} currentColorDim={currentColorDim} unitLabel={unitLabel} />
      </div>
      {overLimit && (
        <div className="px-5 py-3 border-t border-red-500/25 bg-red-500/[0.06] text-[11px] text-red-200 flex items-start gap-2">
          <svg className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
          </svg>
          <span>
            Ada stage yang beban antriannya <strong>melebihi</strong> kapasitas harian — cek titik yang di atas garis merah putus-putus.
          </span>
        </div>
      )}
    </div>
  );
}

function RechartLine({
  rows, currentColor, currentColorDim, unitLabel,
}: {
  rows: { stage: string; shortLabel: string; unit: string; limit: number; current: number }[];
  currentColor: string;
  currentColorDim: string;
  unitLabel: string;
}) {
  // Import Recharts lazily via dynamic import supaya bundle main
  // Produksi tidak membengkak kalau modal tidak dibuka.
  const [Chart, setChart] = useState<React.ReactNode>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const R = await import('recharts');
      if (!alive) return;
      const data = rows.map(r => ({
        stage: r.shortLabel,
        antrian: r.current,
        kapasitas: r.limit,
      }));
      const max = Math.max(...data.map(d => Math.max(d.antrian, d.kapasitas))) * 1.15;
      setChart(
        <R.ResponsiveContainer width="100%" height={280}>
          <R.LineChart data={data} margin={{ top: 10, right: 20, left: 0, bottom: 40 }}>
            <R.CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
            <R.XAxis
              dataKey="stage"
              tick={{ fill: '#94a3b8', fontSize: 11 }}
              angle={-25}
              textAnchor="end"
              height={60}
              interval={0}
            />
            <R.YAxis
              tick={{ fill: '#94a3b8', fontSize: 11 }}
              domain={[0, Math.ceil(max)]}
              width={45}
              label={{ value: unitLabel, position: 'insideLeft', angle: -90, fill: '#64748b', fontSize: 11, dx: 10 }}
            />
            <R.Tooltip
              contentStyle={{
                backgroundColor: '#0f1626',
                border: '1px solid rgba(255,255,255,0.1)',
                borderRadius: 8,
                fontSize: 12,
                color: '#e2e8f0',
              }}
              labelStyle={{ color: '#f1f5f9', fontWeight: 600, marginBottom: 4 }}
            />
            <R.Line
              type="monotone"
              dataKey="antrian"
              name={`Antrian (${unitLabel})`}
              stroke={currentColor}
              strokeWidth={2.5}
              dot={{ r: 4, fill: currentColor, stroke: currentColorDim, strokeWidth: 3 }}
              activeDot={{ r: 6 }}
            />
            <R.Line
              type="monotone"
              dataKey="kapasitas"
              name="Kapasitas harian"
              stroke="#f87171"
              strokeDasharray="6 4"
              strokeWidth={2}
              dot={{ r: 3, fill: '#f87171' }}
            />
          </R.LineChart>
        </R.ResponsiveContainer>
      );
    })();
    return () => { alive = false; };
  }, [rows, currentColor, currentColorDim, unitLabel]);

  if (!Chart) return (
    <div className="h-[280px] grid place-items-center">
      <div className="w-8 h-8 rounded-full border-2 border-blue-500/20 border-t-blue-400 animate-spin" />
    </div>
  );
  return <>{Chart}</>;
}

/* ─────────────────────────────────────────────────────────────────────
   ViewsModal — popup gambar Desain Mock Up + Pattern per WO.
   Muncul dari button "Views" di card produksi (setelah Approval WO).
   Fetch wo_spesifikasi on-demand supaya base64 image tidak ikut load
   di list utama. Kalau WO punya beberapa spec, tampil semua.
   ───────────────────────────────────────────────────────────────────── */
function ViewsModal({ woId, onClose }: { woId: number; onClose: () => void }) {
  const [specs, setSpecs] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [wo, setWo] = useState<Row | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [specRows, woArr] = await Promise.all([
          dbGet<Row>('wo_spesifikasi', undefined, { work_order_id: woId }),
          dbGet<Row>('work_orders', undefined, { id: woId }),
        ]);
        if (!cancelled) {
          setSpecs(specRows);
          setWo(woArr[0] || null);
        }
      } catch {
        if (!cancelled) { setSpecs([]); setWo(null); }
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [woId]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="bg-[#0f172a] border border-white/10 rounded-2xl shadow-2xl max-w-6xl w-full max-h-[92dvh] overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div>
            <h3 className="text-lg font-bold text-white">Desain Mock Up & Pattern</h3>
            {wo && (
              <p className="text-xs text-slate-500 mt-0.5">
                <span className="text-blue-400 font-medium">{String(wo.no_wo || '')}</span>
                {' · '}
                <span className="text-slate-300">{String(wo.customer_nama || '')}</span>
              </p>
            )}
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-2 rounded-lg hover:bg-white/[0.05] transition-colors">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
        <div className="overflow-y-auto flex-1 p-6 space-y-6">
          {loading ? (
            <div className="h-64 grid place-items-center">
              <div className="w-8 h-8 rounded-full border-2 border-blue-500/20 border-t-blue-400 animate-spin" />
            </div>
          ) : specs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 py-14 text-center">
              <p className="text-sm text-slate-400">WO belum punya spesifikasi.</p>
            </div>
          ) : (
            specs.map((spec, idx) => (
              <div key={spec.id || idx} className="rounded-xl border border-white/10 overflow-hidden">
                <div className="px-4 py-2 bg-white/[0.03] border-b border-white/10">
                  <p className="text-sm font-semibold text-white">{String(spec.nama_spesifikasi || `Spec #${idx + 1}`)}</p>
                  {spec.paket && <p className="text-[11px] text-slate-500 mt-0.5">Paket: {String(spec.paket)}</p>}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3 bg-[var(--surface-inset)]">
                  <div className="rounded-lg overflow-hidden border border-slate-300 bg-white">
                    <div className="bg-emerald-800 text-white text-xs font-bold text-center py-2 tracking-wider">DESAIN MOCK UP</div>
                    <div className="p-3 min-h-[280px] flex items-center justify-center">
                      {spec.dokumen_desain
                        ? <img src={String(spec.dokumen_desain)} alt="Desain Mock Up" className="max-w-full max-h-[520px] object-contain" />
                        : <span className="text-slate-400 text-xs">— tidak ada gambar desain —</span>}
                    </div>
                  </div>
                  <div className="rounded-lg overflow-hidden border border-slate-300 bg-white">
                    <div className="bg-slate-800 text-white text-xs font-bold text-center py-2 tracking-wider">PATTERN</div>
                    <div className="p-3 min-h-[280px] flex items-center justify-center">
                      {spec.dokumen_pattern
                        ? <img src={String(spec.dokumen_pattern)} alt="Pattern" className="max-w-full max-h-[520px] object-contain" />
                        : <span className="text-slate-400 text-xs">— tidak ada gambar pattern —</span>}
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
