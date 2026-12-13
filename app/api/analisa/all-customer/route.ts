import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

// Read-only: returns ONE ROW PER CUSTOMER (aggregated across their orders),
// matching the konvexa-style "All Customer" contacts view:
//   - nama, kabupaten/provinsi, no HP (WhatsApp)
//   - terakhir order (tanggal + status order terakhir)
//   - nominal transaksi (SUM nominal_order), jumlah transaksi (COUNT order)
//   - sumber (reseller_nama order terakhir, atau 'Langsung')
// Tidak ada write / perubahan skema.

type OrderRow = {
  id: number;
  no_order: string | null;
  customer_id: number | null;
  customer_nama: string | null;
  customer_phone: string | null;
  customer_kabupaten: string | null;
  customer_provinsi: string | null;
  nominal_order: number | string | null;
  tanggal_order: string | null;
  status: string | null;
  reseller_nama: string | null;
};

const n = (v: number | string | null | undefined) =>
  v == null || v === '' ? 0 : Number(v);

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

// mysql2 mengembalikan kolom DATE/DATETIME sebagai objek Date (bukan string),
// jadi .slice() gagal ("slice is not a function"). Handle Date + string + null.
const toISODate = (v: unknown): string => {
  if (v == null || v === '') return '';
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(v).slice(0, 10);
};

type CustAgg = {
  key: string;
  customer_id: number | null;
  customer_nama: string;
  customer_phone: string;
  customer_kabupaten: string;
  customer_provinsi: string;
  total_nominal: number;
  jumlah_transaksi: number;
  last_order_date: string;
  last_order_status: string;
  last_order_no: string;
  sumber: string;
};

export async function GET() {
  try {
    const orders = await query<OrderRow>(
      `SELECT
         id, no_order, customer_id, customer_nama, customer_phone,
         customer_kabupaten, customer_provinsi,
         nominal_order, tanggal_order, status, reseller_nama
       FROM orders
       ORDER BY id ASC`
    );

    const map = new Map<string, CustAgg>();
    for (const o of orders) {
      const nama = (o.customer_nama || '').trim();
      // Kunci: pakai customer_id kalau ada, kalau tidak pakai nama ter-normalisasi.
      const key = o.customer_id != null ? `id:${o.customer_id}` : `nm:${norm(nama || `order-${o.id}`)}`;
      let agg = map.get(key);
      if (!agg) {
        agg = {
          key,
          customer_id: o.customer_id,
          customer_nama: nama,
          customer_phone: (o.customer_phone || '').trim(),
          customer_kabupaten: (o.customer_kabupaten || '').trim(),
          customer_provinsi: (o.customer_provinsi || '').trim(),
          total_nominal: 0,
          jumlah_transaksi: 0,
          last_order_date: '',
          last_order_status: '',
          last_order_no: '',
          sumber: '',
        };
        map.set(key, agg);
      }
      agg.total_nominal += n(o.nominal_order);
      agg.jumlah_transaksi += 1;

      const d = toISODate(o.tanggal_order);
      // Order "terakhir" = tanggal paling baru; tie-break pakai id (query ASC
      // jadi order id lebih besar menang kalau tanggal sama/ kosong).
      const isNewer = d >= agg.last_order_date; // '' <= any date; id ASC ensures later id wins on tie
      if (isNewer) {
        agg.last_order_date = d || agg.last_order_date;
        agg.last_order_status = (o.status || '').trim();
        agg.last_order_no = (o.no_order || '').trim();
        // Field customer terbaru (nama/hp/wilayah) ikut order terbaru kalau terisi.
        if (nama) agg.customer_nama = nama;
        if ((o.customer_phone || '').trim()) agg.customer_phone = (o.customer_phone || '').trim();
        if ((o.customer_kabupaten || '').trim()) agg.customer_kabupaten = (o.customer_kabupaten || '').trim();
        if ((o.customer_provinsi || '').trim()) agg.customer_provinsi = (o.customer_provinsi || '').trim();
        agg.sumber = (o.reseller_nama || '').trim() ? `Reseller: ${(o.reseller_nama || '').trim()}` : 'Langsung';
      }
    }

    const data = Array.from(map.values())
      .sort((a, b) => (b.last_order_date || '').localeCompare(a.last_order_date || ''));

    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error('GET /api/analisa/all-customer error:', err);
    return NextResponse.json({ success: false, error: String(err) }, { status: 500 });
  }
}
