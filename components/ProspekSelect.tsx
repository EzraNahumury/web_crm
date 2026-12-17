'use client';
import { useEffect, useState } from 'react';
import { upsertTemperatur, TEMP_META, type Temperatur } from '@/lib/customer-tag';

// Dropdown label prospek (Cold/Warm/Hot) per customer — dipakai di CS Selling
// & All Customer. Menyimpan via nomor WA, lalu memanggil onChanged() supaya
// parent refresh. Optimistic: nilai lokal langsung berubah, revert kalau gagal.
export default function ProspekSelect({ value, phone, nama, onChanged }: {
  value: Temperatur;
  phone: string;
  nama: string;
  onChanged?: () => void;
}) {
  const [val, setVal] = useState<Temperatur>(value || '');
  const [saving, setSaving] = useState(false);
  useEffect(() => { setVal(value || ''); }, [value]);

  const hasPhone = !!(phone || '').replace(/[^0-9]/g, '');
  const meta = val ? TEMP_META[val] : null;

  async function change(next: Temperatur) {
    const prev = val;
    setVal(next);
    setSaving(true);
    try {
      await upsertTemperatur(phone, nama, next);
      onChanged?.();
    } catch {
      setVal(prev); // revert kalau gagal
    } finally {
      setSaving(false);
    }
  }

  return (
    <select
      value={val}
      disabled={saving || !hasPhone}
      onChange={e => change(e.target.value as Temperatur)}
      title={hasPhone ? 'Ubah label prospek' : 'Tidak ada nomor WA'}
      className={`text-[11px] font-semibold rounded-md border px-1.5 py-1 bg-transparent focus:outline-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
        meta ? meta.cls : 'text-slate-500 border-white/15'
      }`}
    >
      <option value="">— Prospek</option>
      <option value="cold">Cold</option>
      <option value="warm">Warm</option>
      <option value="hot">Hot</option>
    </select>
  );
}
