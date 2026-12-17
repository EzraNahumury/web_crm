import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

// Pemisahan customer berdasar tahap pembayaran (order_payments.tipe):
//   - design   = order yang SUDAH punya DP Design (dp_desain) TAPI belum DP
//                Produksi (dp_produksi). "Customer baru DP Design".
//   - produksi = order yang SUDAH punya DP Produksi (dp_produksi).
//                "Customer sudah DP Produksi".
// Granular per ORDER. Order batal/cancel dikecualikan.

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type OrderRow = {
  id: number; no_order: string | null; customer_id: number | null; customer_nama: string | null;
  customer_phone: string | null; customer_kabupaten: string | null;
  tanggal_order: string | Date | null; status: string | null;
  dp_desain: number | string | null; dp_produksi: number | string | null;
};
type PayRow = { order_id: number; tipe: string | null; amount: number | string | null; created_at: string | Date | null };

const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const toISO = (v: unknown): string => {
  if (v == null || v === '') return '';
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return '';
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  return String(v).slice(0, 10);
};
const EXCLUDE = new Set(['DIBATALKAN', 'BATAL', 'CANCELED', 'CANCELLED']);

export async function GET() {
  try {
    const [orders, pays] = await Promise.all([
      query<OrderRow>('SELECT id, no_order, customer_id, customer_nama, customer_phone, customer_kabupaten, tanggal_order, status, dp_desain, dp_produksi FROM orders ORDER BY id DESC'),
      query<PayRow>('SELECT order_id, tipe, amount, created_at FROM order_payments').catch(() => []),
    ]);

    // Pembayaran per order: ambil dp_desain & dp_produksi (pertama yang ketemu).
    const payByOrder = new Map<number, { design?: PayRow; produksi?: PayRow }>();
    for (const p of pays) {
      const oid = Number(p.order_id);
      if (!oid) continue;
      const slot = payByOrder.get(oid) || {};
      const t = String(p.tipe || '');
      if (t === 'dp_desain' && !slot.design) slot.design = p;
      if (t === 'dp_produksi' && !slot.produksi) slot.produksi = p;
      payByOrder.set(oid, slot);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const design: any[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const produksi: any[] = [];
    for (const o of orders) {
      const st = String(o.status || '').toUpperCase();
      if (EXCLUDE.has(st)) continue;
      const pay = payByOrder.get(Number(o.id)) || {};
      // Deteksi tahap: dari order_payments ATAU fallback kolom scalar legacy
      // (orders.dp_desain / orders.dp_produksi) utk order lama tanpa baris payment.
      const dDesain = num(pay.design?.amount) || num(o.dp_desain);
      const dProd = num(pay.produksi?.amount) || num(o.dp_produksi);
      const hasD = dDesain > 0;
      const hasP = dProd > 0;
      if (!hasD && !hasP) continue;
      const base = {
        id: Number(o.id),
        no_order: (o.no_order || '').trim(),
        customer_nama: (o.customer_nama || '').trim(),
        customer_phone: (o.customer_phone || '').trim(),
        customer_kabupaten: (o.customer_kabupaten || '').trim(),
        tanggal_order: toISO(o.tanggal_order),
        status: st,
        dp_desain_amount: dDesain,
        dp_desain_tgl: toISO(pay.design?.created_at),
        dp_produksi_amount: dProd,
        dp_produksi_tgl: toISO(pay.produksi?.created_at),
      };
      if (hasP) produksi.push(base);
      else design.push(base); // hasD && !hasP
    }

    return NextResponse.json({ success: true, design, produksi });
  } catch (err) {
    console.error('GET /api/analisa/dp-stage error:', err);
    return NextResponse.json({ success: false, error: String(err) }, { status: 500 });
  }
}
