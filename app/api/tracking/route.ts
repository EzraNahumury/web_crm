import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { computeDeadlineLock } from '@/lib/business-days';
import { buildAksesorisSet, sumQtyExcludingAksesoris } from '@/lib/qty-aksesoris';

// Stages the customer is allowed to see on the tracking timeline. Every
// other stage stays inside the wo_progress table (still drives current
// stage + progressPercent) but is filtered out before the JSON goes to
// the customer.
const CUSTOMER_VISIBLE_STAGES = new Set([
  'Proofing',
  'Printing Process',
  'Sublim Press',
  'Fabric Cutting',
  'Sewing',
  'Finishing',
  'QC Final',
  'Packing',
  'Barang Jadi - Siap Kirim',
  'Shipment',
]);

// Label yang DITAMPILKAN ke customer (nama DB tetap dipakai untuk matching
// stage & progress). 'Barang Jadi - Siap Kirim' tampil sebagai 'Finished'.
const CUSTOMER_STAGE_LABEL: Record<string, string> = {
  'Barang Jadi - Siap Kirim': 'Finished',
};
const custLabel = (nama: string) => CUSTOMER_STAGE_LABEL[nama] || nama;

interface WoRow {
  id: number;
  no_wo: string;
  tracking_hash: string | null;
  order_id: number;
  customer_nama: string;
  paket: string;
  bahan: string;
  jumlah: number;
  up_produksi: string;
  deadline: string;
  keterangan: string;
  current_stage_id: number | null;
  status: string;
}

interface OrderRow {
  id: number;
  no_order: string;
  customer_phone: string;
  tanggal_order: string;
  estimasi_deadline: string;
  nominal_order: number;
  pilihan_paket: string | null;
  tanggal_acc_proofing: string | Date | null;
  deadline_lock: string | Date | null;
}

interface WpRow {
  stage_id: number;
  status: string;
  started_at: string | null;
  completed_at: string | null;
}

interface StageRow {
  id: number;
  urutan: number;
  nama: string;
}

// YYYY-MM-DD dari DATE/DATETIME/string apa pun, tanpa geser timezone.
function ymd(v: unknown): string {
  if (!v) return '';
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return '';
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  const m = String(v).match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  // The URL slug can be either a SHA-256 hash (new format) or a no_wo
  // (legacy URLs). The client passes whichever value was in the URL via no_wo.
  const slug = searchParams.get('no_wo');
  if (!slug) return NextResponse.json({ success: false, error: 'no_wo required' }, { status: 400 });

  try {
    // Try hash first (unguessable, new format), fall back to no_wo for legacy links.
    let wos = await query<WoRow>('SELECT * FROM work_orders WHERE tracking_hash = ? LIMIT 1', [slug]);
    if (wos.length === 0) {
      wos = await query<WoRow>('SELECT * FROM work_orders WHERE no_wo = ? LIMIT 1', [slug]);
    }
    if (wos.length === 0) {
      return NextResponse.json({ success: false, error: 'Work order tidak ditemukan' });
    }
    const wo = wos[0];

    // Fetch order info
    const orders = await query<OrderRow>('SELECT * FROM orders WHERE id = ? LIMIT 1', [wo.order_id]);
    const order = orders[0] || null;

    // Fetch all production stages
    const stages = await query<StageRow>('SELECT * FROM production_stages ORDER BY urutan ASC');

    // Fetch wo_progress for this work order
    const progress = await query<WpRow>(
      'SELECT stage_id, status, started_at, completed_at FROM wo_progress WHERE work_order_id = ? ORDER BY stage_id ASC',
      [wo.id]
    );

    // Build stage progress map
    const progressMap: Record<number, WpRow> = {};
    for (const p of progress) progressMap[p.stage_id] = p;

    // Compute progress based on the stages the customer actually sees,
    // so 70% on the bar corresponds to 5/7 checkmarks on the timeline
    // rather than 5/15 hidden internal steps.
    const visibleStages = stages.filter(s => CUSTOMER_VISIBLE_STAGES.has(s.nama));
    const visibleTotal = visibleStages.length;

    // Sebuah stage dihitung SELESAI untuk customer kalau wo_progress-nya
    // SELESAI, ATAU WO sudah MELEWATINYA (current stage lebih dalam / urutan
    // lebih besar). Ini menutup kasus di mana WO sudah maju (mis. sudah di
    // Printing Layout) tapi flag SELESAI tahap sebelumnya (mis. Proofing) tidak
    // ter-set di wo_progress — yang bikin tracking keliru menampilkan 0%.
    const currentStage = wo.current_stage_id != null ? stages.find(s => s.id === wo.current_stage_id) : undefined;
    const currentUrutan = currentStage ? currentStage.urutan : -1;

    // Tahap akhir FINISHING & SHIPMENT direkam operator lewat menu "Laporan
    // Progress" (tabel progress_finishing / progress_shipment, keyed nama
    // customer) yang TIDAK menyentuh wo_progress. Tanpa ini tracking customer
    // mandek di Sewing walau barang sudah finishing/dikirim. Tandai juga dari
    // laporan itu (match nama customer, abai besar-kecil & spasi depan/belakang),
    // selaras dengan cara Jadwal PPIC membaca progress.
    const custNama = String(wo.customer_nama || '').trim();
    let finishingDate = '';
    let shipmentDate = '';
    if (custNama) {
      try {
        const fr = await query<{ tanggal: string | Date | null }>(
          'SELECT `tanggal` FROM `progress_finishing` WHERE LOWER(TRIM(`customer`)) = LOWER(TRIM(?)) ORDER BY `tanggal` DESC LIMIT 1',
          [custNama]
        );
        finishingDate = fr[0] ? ymd(fr[0].tanggal) : '';
      } catch {}
      try {
        const sr = await query<{ tanggal: string | Date | null }>(
          'SELECT `tanggal` FROM `progress_shipment` WHERE LOWER(TRIM(`customer`)) = LOWER(TRIM(?)) ORDER BY `tanggal` DESC LIMIT 1',
          [custNama]
        );
        shipmentDate = sr[0] ? ymd(sr[0].tanggal) : '';
      } catch {}
    }
    const inFinishing = !!finishingDate;
    const inShipment = !!shipmentDate;

    // "Sudah lewat" dasar: wo_progress SELESAI, atau WO sudah di tahap lebih
    // dalam, atau tercatat di Laporan Progress Finishing/Shipment (shipment
    // otomatis mengimplikasikan finishing selesai).
    const baseDone = (s: StageRow): boolean => {
      if (progressMap[s.id]?.status === 'SELESAI') return true;
      if (currentUrutan > 0 && s.urutan < currentUrutan) return true;
      if (s.nama === 'Shipment' && inShipment) return true;
      if (s.nama === 'Finishing' && (inFinishing || inShipment)) return true;
      return false;
    };
    // Monotonic: tahap VISIBLE terjauh yang selesai → semua tahap visible
    // sebelumnya ikut selesai, supaya timeline customer tak berlubang.
    const maxVisDone = visibleStages.reduce((mx, s) => (baseDone(s) ? Math.max(mx, s.urutan) : mx), -1);
    const stageDone = (s: StageRow): boolean => baseDone(s) || (maxVisDone >= 0 && s.urutan <= maxVisDone);

    const stageActive = (s: StageRow): boolean => {
      if (stageDone(s)) return false;
      const st = progressMap[s.id]?.status;
      if (st === 'SEDANG' || st === 'TERSEDIA') return true;
      return currentStage ? s.id === currentStage.id : false;
    };

    const visibleSelesai = visibleStages.filter(stageDone).length;
    const progressPercent = visibleTotal > 0 ? Math.round((visibleSelesai / visibleTotal) * 100) : 0;

    // "Current stage" — tahap visible yang sedang aktif; kalau tidak ada, tahap
    // visible terakhir yang sudah selesai. Tahap internal (Approval Design,
    // Printing Layout, dll) disembunyikan dari kartu ringkasan.
    let currentStageName = 'Belum mulai';
    if (progressPercent >= 100) {
      currentStageName = 'Selesai';
    } else {
      const activeVisible = visibleStages.find(stageActive);
      if (activeVisible) {
        currentStageName = custLabel(activeVisible.nama);
      } else {
        const doneVisible = [...visibleStages].reverse().find(stageDone);
        if (doneVisible) currentStageName = custLabel(doneVisible.nama);
      }
    }

    // Build stage list with status — only the stages the customer is
    // meant to see. Renumber the visible ones 1..N so the timeline stays
    // sequential even though hidden stages sit between them internally.
    const stageList = visibleStages.map((s, i) => {
      const p = progressMap[s.id];
      // completed_at: utamakan wo_progress; kalau kosong tapi selesai lewat
      // Laporan Progress, pakai tanggal laporan itu.
      let completed: string | Date | null = p?.completed_at || null;
      if (!completed) {
        if (s.nama === 'Finishing' && (inFinishing || inShipment)) completed = finishingDate || shipmentDate || null;
        else if (s.nama === 'Shipment' && inShipment) completed = shipmentDate || null;
      }
      return {
        id: s.id,
        urutan: i + 1,
        nama: custLabel(s.nama),
        status: stageDone(s) ? 'SELESAI' : (p?.status || 'BELUM'),
        started_at: p?.started_at || null,
        completed_at: completed,
      };
    });

    // Jaga tanggal timeline NAIK monoton untuk customer: sebuah tahap tak boleh
    // "mulai" / "selesai" lebih awal dari tahap sebelumnya. Mencegah data lintas-
    // pass (mis. WO pernah sampai Shipment lalu dikembalikan via Partial Finished,
    // started_at Shipment ketinggalan di tanggal lama) yang bikin "Shipment
    // dimulai 14 Des" padahal Sewing baru selesai 17 Des. Tanggal selesai tahap
    // sebelumnya jadi lantai minimum tahap berikutnya.
    let prevYmd = '';
    for (const s of stageList) {
      if (s.completed_at) {
        let c = ymd(s.completed_at);
        if (c) {
          if (prevYmd && c < prevYmd) { c = prevYmd; s.completed_at = c; }
          if (c > prevYmd) prevYmd = c;
        }
      }
      if (s.started_at) {
        const st = ymd(s.started_at);
        if (st && prevYmd && st < prevYmd) s.started_at = prevYmd;
      }
    }

    // Tgl Selesai = deadline lock (same math as the CRM Deadline Lock
    // board). Reguler = ACC + 21 working days, Express = ACC + N working
    // days, Prioritas = manual orders.deadline_lock. Falls back to
    // estimasi_deadline / wo.deadline if the order isn't tagged yet.
    let holidays = new Set<string>();
    try {
      const holidayRows = await query<{ tanggal: string | Date }>('SELECT tanggal FROM libur_nasional');
      holidays = new Set(
        holidayRows
          .map(h => {
            if (!h.tanggal) return '';
            if (h.tanggal instanceof Date) {
              return `${h.tanggal.getFullYear()}-${String(h.tanggal.getMonth() + 1).padStart(2, '0')}-${String(h.tanggal.getDate()).padStart(2, '0')}`;
            }
            const m = String(h.tanggal).match(/(\d{4})-(\d{2})-(\d{2})/);
            return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
          })
          .filter(Boolean)
      );
    } catch {}
    const tglSelesai = order
      ? computeDeadlineLock({
          pilihanPaket: order.pilihan_paket,
          tanggalAccProofing: order.tanggal_acc_proofing,
          deadlineLock: order.deadline_lock,
          holidays,
        })
      : '';
    const displayDeadline = tglSelesai || order?.estimasi_deadline || wo.deadline;

    // Admin/CS contact number for the "Hubungi via WhatsApp" button.
    // Prefer the `admin_whatsapp` row in the settings table so it can be
    // edited without a redeploy; fall back to the ADMIN_WHATSAPP env var.
    let adminWhatsapp = '';
    try {
      const setRows = await query<{ value: string | null }>(
        "SELECT `value` FROM `settings` WHERE `key_name` = 'admin_whatsapp' LIMIT 1"
      );
      adminWhatsapp = String(setRows[0]?.value || '').trim();
    } catch {}
    if (!adminWhatsapp) adminWhatsapp = String(process.env.ADMIN_WHATSAPP || '').trim();

    // Jumlah pcs = qty produksi murni: total order_items TANPA baris aksesoris
    // (barang_cs dengan hitung_qty=0, mis. "KERAH KOMBINASI" / tambahan size).
    // work_orders.jumlah bisa keliru memasukkan aksesoris (mis. 16 jersey + 17
    // kerah + 1 size = 34), jadi dihitung ulang dari order_items — konsisten
    // dengan Forecasting / Laporan Deadline / Monitoring yang juga mengecualikan
    // aksesoris. Fallback ke wo.jumlah hanya kalau order_items kosong (legacy).
    let jumlah = Number(wo.jumlah) || 0;
    // Daftar paket juga dihitung ulang dari order_items supaya SELALU lengkap
    // & terkini. work_orders.paket adalah string yang dibekukan saat WO dibuat,
    // jadi item yang ditambahkan ke Rincian belakangan (mis. size 6XL) tidak
    // ikut. Fallback ke wo.paket hanya kalau order_items kosong (legacy).
    let paketList = String(wo.paket || '');
    try {
      const items = await query<{ paket_nama: string; qty: number }>(
        'SELECT paket_nama, qty FROM order_items WHERE order_id = ? ORDER BY id ASC',
        [wo.order_id]
      );
      if (items.length > 0) {
        const barangCs = await query<{ nama: string; hitung_qty: number }>('SELECT nama, hitung_qty FROM barang_cs');
        jumlah = sumQtyExcludingAksesoris(items, buildAksesorisSet(barangCs));
        const names = items.map(it => String(it.paket_nama || '').trim()).filter(Boolean);
        if (names.length > 0) paketList = names.join(', ');
      }
    } catch { /* biarkan fallback wo.jumlah / wo.paket */ }

    return NextResponse.json({
      success: true,
      data: {
        no_wo: wo.no_wo,
        no_order: order?.no_order || '',
        customer_nama: wo.customer_nama,
        customer_phone: order?.customer_phone || '',
        admin_whatsapp: adminWhatsapp,
        paket: paketList,
        bahan: wo.bahan || '',
        jumlah,
        keterangan: wo.keterangan || '',
        tanggal_order: order?.tanggal_order || wo.up_produksi || '',
        deadline: displayDeadline,
        status: wo.status,
        progressPercent,
        currentStageName,
        stages: stageList,
      },
    });
  } catch (err) {
    console.error('Tracking error:', err);
    return NextResponse.json({ success: false, error: 'Server error' }, { status: 500 });
  }
}
