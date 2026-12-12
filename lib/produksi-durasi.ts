// Estimasi durasi tiap tahap produksi (dalam hari kerja) untuk hitung
// "target selesai" per WO. Hari kerja mengikuti aturan business-days.ts:
// Minggu skip, Sabtu tetap kerja, plus libur nasional.
//
// Baseline (day 0) = tanggal Approval Design mulai (wo_progress row
// 'Approval Design' status TERSEDIA).
//
// Stage same-day (QC Jersey, Steam Jersey, Packing, Barang Jadi - Siap Kirim)
// pakai durasi 0 — dilakukan di hari yang sama dengan stage sebelumnya.
//
// Stage pre-produksi (Waiting List, Approval WO) dan pasca (Shipment)
// tidak menambah hari; mereka bukan bagian dari SLA produksi.

import { addBusinessDays } from './business-days';

export const STAGE_DURATIONS: Record<string, number> = {
  'Approval Design': 0,        // baseline — hari H
  'Approval Pattern': 1,
  'Proofing': 1,
  'Approval Proofing': 0,      // ACC customer — hari yang sama dgn Proofing
  'Revisi': 1,                 // revisi design — +1 hari kerja
  'Approval WO': 1,
  'Printing Layout': 1,        // ← start of production SLA proper
  'Approval Layout': 1,
  'Printing Process': 1,
  'Sublim Press': 1,
  'Fabric Cutting': 1,
  'QC Panel Process': 1,
  'Sewing': 3,
  'QC Jersey': 1,              // pasangan QC Jersey + Steam Jersey = +1 hari
  'Steam Jersey': 0,           // same-day dengan QC Jersey
  'Finishing': 1,
  'QC Final': 1,                // QC akhir = +1 hari kerja
  'Packing': 0,                 // packing same-day dengan QC Final
  'Barang Jadi - Siap Kirim': 0, // barang jadi siap kirim = same-day (holding)
};

// Urutan resmi produksi yang dihitung untuk target selesai. Waiting
// List + Shipment sengaja tidak masuk.
export const STAGE_ORDER: string[] = [
  'Approval Design',
  'Approval Pattern',
  'Proofing',
  'Approval WO',
  'Printing Layout',
  'Approval Layout',
  'Printing Process',
  'Sublim Press',
  'Fabric Cutting',
  'QC Panel Process',
  'Sewing',
  'QC Jersey',
  'Steam Jersey',
  'Finishing',
  'QC Final',
  'Packing',
  'Barang Jadi - Siap Kirim',
];

/**
 * Hitung target tanggal selesai (per stage) berdasarkan tanggal mulai
 * Approval Design. Return map stageName → ISO date target.
 *
 * @param startISO tanggal Approval Design mulai (YYYY-MM-DD)
 * @param holidays set libur nasional
 */
export function computeStageTargets(
  startISO: string,
  holidays: Set<string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!startISO) return out;
  let cursor = startISO;
  for (const stage of STAGE_ORDER) {
    const d = STAGE_DURATIONS[stage] ?? 0;
    cursor = d > 0 ? addBusinessDays(cursor, d, holidays) : cursor;
    out[stage] = cursor;
  }
  return out;
}

/**
 * Target selesai keseluruhan WO (tahap produksi terakhir sebelum Shipment =
 * 'Barang Jadi - Siap Kirim') berdasarkan tanggal Approval Design mulai.
 * Packing & Barang Jadi durasinya 0 → target tetap sama dgn QC Final (lama).
 */
export function computeTargetSelesai(
  approvalDesignStartISO: string,
  holidays: Set<string>,
): string {
  const targets = computeStageTargets(approvalDesignStartISO, holidays);
  return targets['Barang Jadi - Siap Kirim'] || '';
}

/**
 * Total hari kerja yang dibutuhkan dari Approval Design sampai QC Final.
 * Dihitung dari STAGE_DURATIONS supaya konsisten kalau angkanya berubah.
 */
export function totalDurasiHariKerja(): number {
  return STAGE_ORDER.reduce((sum, s) => sum + (STAGE_DURATIONS[s] ?? 0), 0);
}

/**
 * Klasifikasi status vs target per stage.
 *   'aman'  → belum lewat target
 *   'warning' → sudah dekat/di hari-H target
 *   'terlambat' → sudah lewat target
 */
export type LateStatus = 'aman' | 'warning' | 'terlambat';

export function classifyLate(
  targetISO: string,
  todayISO: string,
): LateStatus {
  if (!targetISO || !todayISO) return 'aman';
  if (todayISO > targetISO) return 'terlambat';
  if (todayISO === targetISO) return 'warning';
  return 'aman';
}

// ─── Kapasitas harian per stage ──────────────────────────────────────
// Unit 'wo' → dihitung per Work Order (misal Proofing: 1 WO = 1 model,
// tidak peduli jumlah pcs).
// Unit 'pcs' → dihitung per satuan pcs.
// null → tidak ada limit (misal Approval Design/Pattern/WO/Layout yang
// murni approval workflow tanpa batasan fisik).
export type CapacityUnit = 'wo' | 'pcs';

export interface StageCapacity {
  limit: number;
  unit: CapacityUnit;
}

export const STAGE_CAPACITY: Record<string, StageCapacity | null> = {
  'Waiting List': null,
  'Approval Design': null,
  'Approval Pattern': null,
  'Proofing': { limit: 15, unit: 'wo' },
  'Approval Proofing': null,
  'Revisi': null,
  'Approval WO': null,
  'Printing Layout': { limit: 300, unit: 'pcs' },
  'Approval Layout': null,
  'Printing Process': { limit: 350, unit: 'pcs' },
  'Sublim Press': { limit: 250, unit: 'pcs' },
  'Fabric Cutting': { limit: 250, unit: 'pcs' },
  'QC Panel Process': { limit: 250, unit: 'pcs' },
  'Sewing': { limit: 200, unit: 'pcs' },
  'QC Jersey': { limit: 200, unit: 'pcs' },
  'Steam Jersey': { limit: 200, unit: 'pcs' },
  'Finishing': { limit: 250, unit: 'pcs' },
  'QC Final': { limit: 250, unit: 'pcs' },
  'Packing': { limit: 250, unit: 'pcs' },
  'Barang Jadi - Siap Kirim': null,
  'Shipment': null,
};

// Status pemakaian kapasitas.
//   'aman'   → di bawah 80% limit
//   'hampir' → 80% – kurang dari 100% limit
//   'penuh'  → sama persis dengan limit
//   'lebih'  → melebihi limit (overload)
export type CapacityStatus = 'aman' | 'hampir' | 'penuh' | 'lebih';

export function classifyCapacity(current: number, limit: number): CapacityStatus {
  if (limit <= 0) return 'aman';
  if (current > limit) return 'lebih';
  if (current === limit) return 'penuh';
  if (current >= limit * 0.8) return 'hampir';
  return 'aman';
}
