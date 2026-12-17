// Label prospek customer (cold / warm / hot). Disimpan di tabel
// customer_followup (keyed nomor WA ter-normalisasi 62xxxx), jadi label SINKRON
// di CS Selling & All Customer — satu nomor, satu label.
import { dbGet, dbCreate, dbUpdate } from './api-db';

export type Temperatur = '' | 'cold' | 'warm' | 'hot';

export type CustomerTagRow = {
  id: number;
  phone: string;
  customer_nama: string | null;
  temperatur: Temperatur | null;
  last_followup_at: string | null;
  next_followup_at: string | null;
  note: string | null;
  fu_count: number | null;
};

// Normalisasi no HP → format internasional 62xxxx (key follow-up/label).
export function normPhone(phone: string): string {
  const d = (phone || '').replace(/[^0-9]/g, '');
  if (!d) return '';
  if (d.startsWith('0')) return `62${d.slice(1)}`;
  if (d.startsWith('62')) return d;
  if (d.startsWith('8')) return `62${d}`;
  return d;
}

export const TEMP_META: Record<'cold' | 'warm' | 'hot', { label: string; cls: string; dot: string }> = {
  cold: { label: 'Cold', cls: 'text-sky-300 bg-sky-500/10 border-sky-500/40', dot: 'bg-sky-400' },
  warm: { label: 'Warm', cls: 'text-amber-300 bg-amber-500/10 border-amber-500/40', dot: 'bg-amber-400' },
  hot: { label: 'Hot', cls: 'text-rose-300 bg-rose-500/10 border-rose-500/40', dot: 'bg-rose-400' },
};

// Upsert label prospek by nomor WA. HANYA set temperatur + nama — tidak
// menyentuh field follow-up (last/next/note/fu_count) di baris yang sama.
export async function upsertTemperatur(phone: string, nama: string, temperatur: Temperatur): Promise<void> {
  const p = normPhone(phone);
  if (!p) throw new Error('Nomor WA kosong — tidak bisa diberi label');
  const existing = await dbGet<CustomerTagRow>('customer_followup', undefined, { phone: p });
  if (existing.length) {
    await dbUpdate('customer_followup', existing[0].id, {
      temperatur: temperatur || null,
      customer_nama: nama || existing[0].customer_nama || '',
    });
  } else {
    await dbCreate('customer_followup', { phone: p, customer_nama: nama || '', temperatur: temperatur || null, fu_count: 0 });
  }
}
