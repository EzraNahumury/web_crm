// Shared "Selesai & Lanjut" logic — advance ONE work order's current
// actionable production stage by exactly one step.
//
// This mirrors app/(protected)/produksi/page.tsx `handleSelesai` server
// effects faithfully so advancing a stage from the Progress menus
// (Printing / Press / Cutting / …) behaves IDENTICALLY to clicking
// "Selesai & Lanjut" in the Produksi menu. Keep the two in sync:
//   - PROD_STAGES_ORDER must equal produksi/page.tsx PROD_STAGES.
//   - gate checks (Waiting List finance, reject PENDING, Shipment pelunasan)
//   - Fabric Cutting stok deduction + rollback on insufficient
//   - resolve stage_rejects on advance
//   - Approval Proofing skips Revisi → Approval Design
//
// Modal-driven paths (Shipment pelunasan, reject-with-bahan form) are NOT
// handled here — those must be done from the Produksi menu, so this helper
// refuses them with a clear message instead of doing a partial/unsafe move.
import { dbGet, dbUpdate, dbCreate } from './api-db';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

// Canonical stage order — MUST match produksi/page.tsx PROD_STAGES.
export const PROD_STAGES_ORDER = [
  'Waiting List', 'Proofing', 'Approval Proofing', 'Revisi', 'Approval Design', 'Approval Pattern',
  'Approval WO', 'Printing Layout', 'Approval Layout', 'Printing Process',
  'Sublim Press', 'Fabric Cutting', 'QC Panel Process', 'Sewing',
  'QC Jersey', 'Steam Jersey', 'Finishing', 'QC Final', 'Packing', 'Barang Jadi - Siap Kirim',
  'Shipment',
] as const;

export interface AdvanceResult {
  ok: boolean;
  type: 'success' | 'error' | 'warning';
  title: string;
  message: string;
  /** Stage name that was marked SELESAI (when ok). */
  fromStage?: string;
  /** Next stage name, or 'SELESAI' when the WO finished all stages. */
  toStage?: string;
}

const err = (title: string, message: string): AdvanceResult => ({ ok: false, type: 'error', title, message });
const warn = (title: string, message: string): AdvanceResult => ({ ok: false, type: 'warning', title, message });

function stageOrderOf(nama: unknown): number {
  const i = (PROD_STAGES_ORDER as readonly string[]).indexOf(String(nama));
  return i === -1 ? 999 : i;
}

/**
 * Look up a WO's CURRENT actionable stage (status TERSEDIA/SEDANG) without
 * mutating anything. Returns the stage name or null. Used by the UI to show
 * where tracking currently sits + to preview the next stage.
 */
export function currentStageName(
  workOrderId: number,
  progress: Row[],
  stages: Row[],
): string | null {
  const nameOf = (p: Row) => stages.find(s => Number(s.id) === Number(p.stage_id))?.nama;
  const woProgress = progress
    .filter(p => Number(p.work_order_id) === Number(workOrderId))
    .slice()
    .sort((a, b) => stageOrderOf(nameOf(a)) - stageOrderOf(nameOf(b)));
  const active = woProgress.filter(p => {
    const st = String(p.status || '').toUpperCase();
    return st === 'TERSEDIA' || st === 'SEDANG';
  });
  if (active.length === 0) return null;
  // Last in canonical order = the real work stage (matches produksi repair).
  return String(nameOf(active[active.length - 1]) || '') || null;
}

/** Preview the stage that an advance from `fromName` would move to. */
export function nextStageName(fromName: string, stages: Row[]): string | null {
  const sorted = stages
    .filter((r: Row) => r.active === undefined || r.active === 1 || r.active === true)
    .slice()
    .sort((a: Row, b: Row) => stageOrderOf(a.nama) - stageOrderOf(b.nama));
  const idx = sorted.findIndex((s: Row) => String(s.nama) === fromName);
  if (idx < 0) return null;
  let nextIdx = idx + 1;
  if (fromName === 'Approval Proofing') {
    const adIdx = sorted.findIndex((s: Row) => String(s.nama) === 'Approval Design');
    if (adIdx >= 0) nextIdx = adIdx;
  }
  if (nextIdx > sorted.length - 1) return 'SELESAI';
  return String(sorted[nextIdx].nama);
}

/**
 * Advance the WO's current actionable stage by one step. Fetches fresh data
 * itself so callers only need the WO id.
 */
export async function advanceWoStage(workOrderId: number): Promise<AdvanceResult> {
  let stagesRaw: Row[], progAll: Row[], woAll: Row[], ordAll: Row[], rejAll: Row[];
  try {
    [stagesRaw, progAll, woAll, ordAll, rejAll] = await Promise.all([
      dbGet<Row>('production_stages'),
      dbGet<Row>('wo_progress'),
      dbGet<Row>('work_orders'),
      dbGet<Row>('orders').catch(() => []),
      dbGet<Row>('stage_rejects').catch(() => []),
    ]);
  } catch (e) {
    return err('Gagal Muat Data', String(e));
  }

  const wo = woAll.find(w => Number(w.id) === Number(workOrderId));
  if (!wo) return err('WO Tidak Ditemukan', 'Work Order tidak ada di sistem.');

  const stages = stagesRaw
    .filter((r: Row) => r.active === undefined || r.active === 1 || r.active === true)
    .slice()
    .sort((a: Row, b: Row) => stageOrderOf(a.nama) - stageOrderOf(b.nama));

  const nameOf = (p: Row) => stages.find(s => Number(s.id) === Number(p.stage_id))?.nama;
  const woProgress = progAll
    .filter(p => Number(p.work_order_id) === Number(wo.id))
    .slice()
    .sort((a, b) => stageOrderOf(nameOf(a)) - stageOrderOf(nameOf(b)));

  const activeRows = woProgress.filter(p => {
    const st = String(p.status || '').toUpperCase();
    return st === 'TERSEDIA' || st === 'SEDANG';
  });
  if (activeRows.length === 0) {
    const st = String(wo.status || '').toUpperCase();
    if (st === 'SELESAI') return warn('Sudah Selesai', 'Semua tahap WO ini sudah selesai.');
    return warn('Tidak Ada Tahap Aktif', 'WO ini belum punya tahap yang siap dimajukan. Cek di menu Produksi.');
  }
  const current = activeRows[activeRows.length - 1];
  const currentStage = stages.find(s => Number(s.id) === Number(current.stage_id));
  const name = String(currentStage?.nama || '');

  // ── Gates (mirror produksi/page.tsx) ──────────────────────────────
  // Waiting List → Approval Design finance gate (CS_SELLING orders only).
  if (name === 'Waiting List') {
    const ord = ordAll.find(o => Number(o.id) === Number(wo.order_id));
    if (ord && String(ord.created_via || '').toUpperCase() === 'CS_SELLING') {
      const fs = String(ord.finance_status || '').toUpperCase();
      const buktiDone = Number(ord.bukti_uploaded) === 1;
      if (!(fs === 'APPROVED' && buktiDone)) {
        return warn('Belum Bisa Dimajukan',
          buktiDone
            ? 'Menunggu Approval Finance. Selesaikan dari menu Produksi / Approval Finance.'
            : 'Bukti pembayaran DP Produksi belum lengkap. Lewat menu Produksi dulu.');
      }
    }
  }

  // Reject WITH_BAHAN yang masih PENDING memblokir kemajuan.
  const activeReject = rejAll
    .filter((rj: Row) => Number(rj.work_order_id) === Number(wo.id) && Number(rj.stage_id) === Number(current.stage_id))
    .sort((a: Row, b: Row) => String(b.created_at || '').localeCompare(String(a.created_at || '')))[0];
  if (activeReject) {
    const s = String(activeReject.status || '').toUpperCase();
    if (String(activeReject.tipe) === 'WITH_BAHAN' && s === 'PENDING') {
      return warn('Menunggu Approval Gudang', 'Permintaan bahan reject masih menunggu approval gudang.');
    }
  }

  // Shipment butuh bukti pelunasan (modal) — tidak bisa dari sini.
  if (name === 'Shipment') {
    return warn('Perlu Bukti Pelunasan', 'Tahap Shipment perlu upload bukti pelunasan — selesaikan dari menu Produksi.');
  }

  // ── Advance ───────────────────────────────────────────────────────
  const now = new Date().toISOString();
  try {
    await dbUpdate('wo_progress', Number(current.id), {
      status: 'SELESAI', started_at: current.started_at || now, completed_at: now,
    });
  } catch (e) {
    return err('Gagal', `Gagal menandai tahap selesai: ${String(e)}`);
  }

  let stokNote = '';
  if (name === 'Fabric Cutting') {
    try {
      const res = await fetch('/api/wo/deduct-stok', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wo_id: current.work_order_id }),
      });
      const data = await res.json();
      if (!res.ok && data.error === 'Stok tidak cukup' && Array.isArray(data.insufficient)) {
        // Rollback — stok tidak cukup, batalkan SELESAI.
        await dbUpdate('wo_progress', Number(current.id), { status: 'TERSEDIA', completed_at: null });
        const detail = data.insufficient
          .map((i: { bahan: string; available: number; needed: number }) => `${i.bahan}: butuh ${i.needed}, tersedia ${i.available}`)
          .join(' • ');
        return err('Stok Tidak Cukup', `Tidak bisa selesaikan Fabric Cutting. ${detail}`);
      }
      if (data.success && data.deducted > 0) stokNote = ` ${data.deducted} item stok dipotong.`;
    } catch (e) { console.error('Deduct stok failed', e); }
  }

  // Resolve reject di stage ini (revisi/rework selesai saat advance).
  try {
    const nowTs = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const toResolve = rejAll.filter((rj: Row) =>
      Number(rj.work_order_id) === Number(current.work_order_id) &&
      Number(rj.stage_id) === Number(current.stage_id) &&
      !['RESOLVED', 'CANCELLED'].includes(String(rj.status || '').toUpperCase()));
    for (const rj of toResolve) {
      await dbUpdate('stage_rejects', Number(rj.id), { status: 'RESOLVED', resolved_at: nowTs });
    }
  } catch (e) { console.warn('resolve reject on advance failed:', e); }

  // Hitung tahap berikutnya (Approval Proofing → lompat ke Approval Design).
  const curIdx = stages.findIndex(s => Number(s.id) === Number(current.stage_id));
  let nextIdx = curIdx + 1;
  if (name === 'Approval Proofing') {
    const adIdx = stages.findIndex(s => String(s.nama) === 'Approval Design');
    if (adIdx >= 0) nextIdx = adIdx;
  }

  try {
    if (nextIdx <= stages.length - 1) {
      const next = stages[nextIdx];
      const nextProgress = progAll.find(p => Number(p.work_order_id) === Number(wo.id) && Number(p.stage_id) === Number(next.id));
      if (nextProgress) {
        await dbUpdate('wo_progress', Number(nextProgress.id), { status: 'TERSEDIA' });
      } else {
        await dbCreate('wo_progress', { work_order_id: wo.id, stage_id: next.id, status: 'TERSEDIA' });
      }
      await dbUpdate('work_orders', Number(wo.id), { current_stage_id: next.id });
      return { ok: true, type: 'success', title: 'Tracking Dimajukan', message: `Tahap "${name}" selesai → lanjut ke "${next.nama}".${stokNote}`, fromStage: name, toStage: String(next.nama) };
    }
    await dbUpdate('work_orders', Number(wo.id), { status: 'SELESAI' });
    return { ok: true, type: 'success', title: 'WO Selesai', message: `Tahap "${name}" selesai → Work Order selesai semua tahap.${stokNote}`, fromStage: name, toStage: 'SELESAI' };
  } catch (e) {
    return err('Gagal', `Tahap ditandai selesai tapi gagal memajukan ke tahap berikutnya: ${String(e)}. Cek di menu Produksi.`);
  }
}
