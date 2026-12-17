import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { buildAksesorisSet, sumQtyExcludingAksesoris } from '@/lib/qty-aksesoris';
import { isVisibleTanggalOrder } from '@/lib/data-cutoff';

// GET /api/admin-ppic/jadwal
//
// Jadwal PPIC — MANUAL (production schedule yang dibuat PPIC sendiri).
//   - Batch & isi customer dibuat manual oleh PPIC (ppic_batch /
//     ppic_batch_item). Customer dipilih dari CS Order/WO.
//   - Kolom LAYOUT / PRINT / PRESS / CUTTING / SEWING = tanggal manual
//     (ppic_batch_item.tgl_*). TIDAK menyentuh wo_progress.
//   - Kolom FINISHING & SHIPMENT READY = tanggal MANUAL (ppic_batch_item
//     .tgl_finishing / .tgl_shipment), diisi sendiri oleh PPIC (klik tanggal).
//   - Kalau customer sudah muncul di Laporan Progress SHIPMENT → baris
//     di-LOCK (tidak bisa diedit lagi).
//   - QTY & PAKET dihitung live dari order asal (exclude aksesoris);
//     fallback ke snapshot yang tersimpan saat item ditambah.
//
// Juga mengembalikan `candidates` = daftar WO yang bisa dimasukkan ke batch
// (dipakai autocomplete "Tambah Customer").

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Kolom proses kiri→kanan. type 'manual' = tanggal diinput PPIC; 'auto' =
// dihitung dari laporan progress.
// col      = kolom tanggal TARGET manual (ppic_batch_item.tgl_*).
// prog     = tabel Laporan Progress sumber STATUS (realisasi). STATUS ✅ hanya
//            nyala kalau customer sudah dilaporkan di tabel itu — bukan sekadar
//            tanggal target terisi. SEWING tak punya laporan sendiri → pakai
//            progress_steam (tahap persis setelah sewing) sebagai proksi.
const COLUMNS: { key: string; label: string; type: 'manual' | 'auto'; col?: string; endCol?: string; range?: boolean; prog?: string }[] = [
  { key: 'layout',    label: 'LAYOUT',         type: 'manual', col: 'tgl_layout',   prog: 'progress_layouting' },
  { key: 'print',     label: 'PRINT',          type: 'manual', col: 'tgl_print',    prog: 'progress_printing' },
  { key: 'press',     label: 'PRESS',          type: 'manual', col: 'tgl_press',    prog: 'progress_press' },
  { key: 'cutting',   label: 'CUTTING',        type: 'manual', col: 'tgl_cutting',  prog: 'progress_cutting' },
  { key: 'sewing',    label: 'SEWING',         type: 'manual', col: 'tgl_sewing',    endCol: 'tgl_sewing_end',    range: true, prog: 'progress_steam' },
  { key: 'finishing', label: 'FINISHING',      type: 'manual', col: 'tgl_finishing', endCol: 'tgl_finishing_end', range: true, prog: 'progress_finishing' },
  { key: 'shipment',  label: 'SHIPMENT READY', type: 'manual', col: 'tgl_shipment', prog: 'progress_shipment' },
];

interface BatchRow { id: number; nama: string | null; tanggal: string | Date | null; urutan: number | null; }
interface ItemRow {
  id: number; batch_id: number; wo_id: number | null; order_id: number | null;
  customer_nama: string | null; paket: string | null; qty: number | null;
  tgl_layout: string | Date | null; tgl_print: string | Date | null; tgl_press: string | Date | null;
  tgl_cutting: string | Date | null; tgl_sewing: string | Date | null; tgl_sewing_end: string | Date | null;
  tgl_finishing: string | Date | null; tgl_finishing_end: string | Date | null; tgl_shipment: string | Date | null; urutan: number | null;
}
interface WoRow { id: number; no_wo: string | null; order_id: number | null; customer_nama: string | null; paket: string | null; jumlah: number | null; status: string | null; }
interface OrdRow { id: number; customer_nama: string | null; status: string | null; tanggal_order: string | Date | null; }
interface OiRow { order_id: number; paket_nama: string | null; qty: number | null; }
interface ProgRow { customer: string | null; tanggal: string | Date | null; }

// YYYY-MM-DD dari DATE/DATETIME/string apa pun, tanpa geser timezone.
function dateOnly(value: unknown): string {
  if (!value) return '';
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return '';
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  const s = String(value);
  const m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(s);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// Normalisasi nama customer untuk pencocokan ke laporan progress (teks bebas).
const normCust = (s: unknown) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const norm = (s: string) => s.toLowerCase().trim();

// Map normalizedCustomer → tanggal entri TERAKHIR di sebuah laporan progress.
function latestDateByCustomer(rows: ProgRow[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const r of rows) {
    const key = normCust(r.customer);
    if (!key) continue;
    const d = dateOnly(r.tanggal);
    if (!d) { if (!m.has(key)) m.set(key, ''); continue; }
    const cur = m.get(key);
    if (!cur || d > cur) m.set(key, d);
  }
  return m;
}

export async function GET(_req: NextRequest) {
  try {
    const [batches, items, wos, orders, orderItems, barangCs, shipment, pLayout, pPrint, pPress, pCutting, pSteam, pFinishing] = await Promise.all([
      query<BatchRow>('SELECT id, nama, tanggal, urutan FROM ppic_batch').catch(() => []),
      query<ItemRow>('SELECT id, batch_id, wo_id, order_id, customer_nama, paket, qty, tgl_layout, tgl_print, tgl_press, tgl_cutting, tgl_sewing, tgl_sewing_end, tgl_finishing, tgl_finishing_end, tgl_shipment, urutan FROM ppic_batch_item').catch(() => []),
      query<WoRow>('SELECT id, no_wo, order_id, customer_nama, paket, jumlah, status FROM work_orders').catch(() => []),
      query<OrdRow>('SELECT id, customer_nama, status, tanggal_order FROM orders').catch(() => []),
      query<OiRow>('SELECT order_id, paket_nama, qty FROM order_items').catch(() => []),
      query<{ nama: string; hitung_qty: number | null }>('SELECT nama, hitung_qty FROM barang_cs').catch(() => []),
      query<ProgRow>('SELECT customer, tanggal FROM progress_shipment').catch(() => []),
      query<ProgRow>('SELECT customer, tanggal FROM progress_layouting').catch(() => []),
      query<ProgRow>('SELECT customer, tanggal FROM progress_printing').catch(() => []),
      query<ProgRow>('SELECT customer, tanggal FROM progress_press').catch(() => []),
      query<ProgRow>('SELECT customer, tanggal FROM progress_cutting').catch(() => []),
      query<ProgRow>('SELECT customer, tanggal FROM progress_steam').catch(() => []),
      query<ProgRow>('SELECT customer, tanggal FROM progress_finishing').catch(() => []),
    ]);

    const aksesorisSet = buildAksesorisSet(
      (barangCs as { nama: string; hitung_qty: number | null }[]).map(b => ({ nama: b.nama, hitung_qty: b.hitung_qty ?? 1 }))
    );

    // Qty per order (exclude aksesoris) + daftar paket utama per order.
    const itemsByOrder = new Map<number, OiRow[]>();
    for (const it of orderItems) {
      const oid = Number(it.order_id);
      if (!oid) continue;
      if (!itemsByOrder.has(oid)) itemsByOrder.set(oid, []);
      itemsByOrder.get(oid)!.push(it);
    }
    const qtyByOrder = new Map<number, number>();
    const paketByOrder = new Map<number, string>();
    for (const [oid, its] of itemsByOrder.entries()) {
      qtyByOrder.set(oid, sumQtyExcludingAksesoris(
        its.map(it => ({ paket_nama: it.paket_nama || '', qty: Number(it.qty) || 0 })), aksesorisSet
      ));
      const names = Array.from(new Set(
        its.map(it => String(it.paket_nama || '').trim()).filter(n => n && !aksesorisSet.has(norm(n)))
      ));
      paketByOrder.set(oid, names.join(', '));
    }

    const woById = new Map<number, WoRow>();
    for (const w of wos) woById.set(Number(w.id), w);

    // Resolusi qty/paket/customer sebuah item (live dari order; fallback snapshot).
    function resolve(item: { wo_id: number | null; order_id: number | null; customer_nama: string | null; paket: string | null; qty: number | null }) {
      const wo = item.wo_id != null ? woById.get(Number(item.wo_id)) : undefined;
      const orderId = Number(item.order_id ?? wo?.order_id ?? 0) || 0;
      const customer = String(wo?.customer_nama || item.customer_nama || '').trim();
      let qty = 0;
      if (orderId && qtyByOrder.has(orderId)) qty = qtyByOrder.get(orderId)!;
      else if (item.qty != null) qty = Number(item.qty) || 0;
      else qty = Number(wo?.jumlah) || 0;
      let paket = String(wo?.paket || item.paket || '').trim();
      if (!paket && orderId && paketByOrder.get(orderId)) paket = paketByOrder.get(orderId)!;
      return { orderId, customer, qty, paket };
    }

    // Hanya progress_shipment yang masih dipakai — untuk LOCK baris begitu
    // customer sudah benar-benar masuk Laporan Progress Shipment (dikirim).
    const shipmentMap = latestDateByCustomer(shipment);
    // Realisasi per tahap dari Laporan Progress (keyed nama customer teks bebas).
    // Dipakai untuk STATUS ✅ + tanggal realisasi (real) tiap kolom.
    const progMaps: Record<string, Map<string, string>> = {
      progress_layouting: latestDateByCustomer(pLayout),
      progress_printing: latestDateByCustomer(pPrint),
      progress_press: latestDateByCustomer(pPress),
      progress_cutting: latestDateByCustomer(pCutting),
      progress_steam: latestDateByCustomer(pSteam),
      progress_finishing: latestDateByCustomer(pFinishing),
      progress_shipment: shipmentMap,
    };

    // Item per batch.
    const itemsByBatch = new Map<number, ItemRow[]>();
    for (const it of items) {
      const bid = Number(it.batch_id);
      if (!itemsByBatch.has(bid)) itemsByBatch.set(bid, []);
      itemsByBatch.get(bid)!.push(it);
    }

    type ProcCell = { tgl: string; done: boolean; auto: boolean; tglEnd?: string; real?: string };
    let totalWo = 0;
    let grandQty = 0;

    const outBatches = (batches as BatchRow[])
      .slice()
      .sort((a, b) => (Number(a.urutan) - Number(b.urutan)) || (Number(a.id) - Number(b.id)))
      .map(b => {
        const its = (itemsByBatch.get(Number(b.id)) || [])
          .slice()
          .sort((x, y) => (Number(x.urutan) - Number(y.urutan)) || (Number(x.id) - Number(y.id)));
        const rows = its.map(it => {
          const { orderId, customer, qty, paket } = resolve(it);
          const ckey = normCust(customer);
          const locked = ckey ? shipmentMap.has(ckey) : false;
          // Semua kolom (Layout..Shipment Ready) kini tanggal manual dari
          // ppic_batch_item. Tidak ada lagi kolom auto dari laporan progress.
          // Sewing & Finishing = RANGE (tgl mulai + tgl_*_end selesai).
          const proc: Record<string, ProcCell> = {};
          for (const c of COLUMNS) {
            const tgl = dateOnly((it as unknown as Record<string, unknown>)[c.col as string]);
            // STATUS = realisasi dari Laporan Progress (bukan sekadar tgl target
            // terisi). real = tanggal laporan TERAKHIR customer di tahap itu.
            const prog = c.prog ? progMaps[c.prog] : undefined;
            const real = (prog && ckey && prog.get(ckey)) || '';
            const done = prog ? (!!ckey && prog.has(ckey)) : !!tgl;
            const cell: ProcCell = { tgl, done, auto: false, real };
            if (c.endCol) cell.tglEnd = dateOnly((it as unknown as Record<string, unknown>)[c.endCol]);
            proc[c.key] = cell;
          }
          return {
            id: Number(it.id),
            woId: it.wo_id != null ? Number(it.wo_id) : null,
            orderId: orderId || null,
            customer: customer || '(Tanpa Nama)',
            paket, qty, locked, proc,
          };
        });
        const totalQty = rows.reduce((s, r) => s + (Number(r.qty) || 0), 0);
        totalWo += rows.length;
        grandQty += totalQty;
        return { id: Number(b.id), nama: String(b.nama || ''), tanggal: dateOnly(b.tanggal), urutan: Number(b.urutan) || 0, rows, totalQty };
      });

    // Kandidat "Tambah Customer" = CS ORDER aktif (tabel orders), bukan hanya
    // work_orders. WO baru terbentuk saat DP Produksi, jadi kalau candidate
    // cuma dari work_orders, customer yang masih tahap CS Order (WO belum ada)
    // TIDAK muncul sama sekali di picker (bug: "pilihan customer tidak muncul").
    // Ambil dari orders → attach WO kalau sudah ada (untuk noWo + match lock).
    // Exclude lead (SELLING), selesai (DONE), dan dibatalkan. Pakai cutoff yang
    // sama dengan menu CS Order supaya daftar bersih (tanpa order legacy).
    const EXCLUDE_ORDER_ST = new Set(['SELLING', 'DONE', 'DIBATALKAN', 'BATAL', 'CANCELED', 'CANCELLED']);
    const woByOrder = new Map<number, WoRow>();
    for (const w of wos as WoRow[]) {
      const oid = Number(w.order_id);
      if (oid && !woByOrder.has(oid)) woByOrder.set(oid, w);
    }
    const candidates = (orders as OrdRow[])
      .filter(o => {
        const st = String(o.status || '').toUpperCase();
        if (EXCLUDE_ORDER_ST.has(st)) return false;
        return isVisibleTanggalOrder(dateOnly(o.tanggal_order) || null);
      })
      .map(o => {
        const wo = woByOrder.get(Number(o.id));
        const { orderId, customer, qty, paket } = resolve({
          wo_id: wo?.id ?? null, order_id: o.id, customer_nama: o.customer_nama,
          paket: wo?.paket ?? null, qty: wo?.jumlah ?? null,
        });
        return {
          woId: wo?.id != null ? Number(wo.id) : null,
          orderId: orderId || Number(o.id),
          noWo: String(wo?.no_wo || ''),
          customer: customer || '(Tanpa Nama)',
          paket, qty,
        };
      })
      .sort((a, b) => a.customer.localeCompare(b.customer, 'id') || String(a.noWo).localeCompare(String(b.noWo)));

    return NextResponse.json({
      success: true,
      stages: COLUMNS.map(c => ({ key: c.key, label: c.label, type: c.type, range: !!c.range })),
      batches: outBatches,
      candidates,
      totalWo,
      totalQty: grandQty,
    });
  } catch (err) {
    console.error('Jadwal PPIC error:', err);
    return NextResponse.json({ success: false, error: 'Server error' }, { status: 500 });
  }
}
