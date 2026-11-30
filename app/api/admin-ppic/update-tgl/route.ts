import { NextRequest, NextResponse } from 'next/server';
import { execute } from '@/lib/db';

// POST /api/admin-ppic/update-tgl
// Body: { work_order_id, stage_id, tgl: 'YYYY-MM-DD', done: boolean }
//
// Mengoreksi TANGGAL satu proses di Jadwal PPIC langsung ke wo_progress:
//   - done=true  → update completed_at (tanggal selesai proses).
//   - done=false → update started_at  (tanggal mulai / sedang dikerjakan).
// Hanya baris yang SUDAH ADA yang diupdate (tidak membuat baris baru / tidak
// mengubah status), supaya alur produksi tidak terganggu. Tanggal disimpan
// jam 12:00 WIB (05:00 UTC) agar konversi tanggal WIB tetap sama.

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const woId = Number(body.work_order_id);
    const stageId = Number(body.stage_id);
    const tgl = String(body.tgl || '');
    const done = body.done !== false; // default true

    if (!woId || !stageId) {
      return NextResponse.json({ success: false, error: 'work_order_id & stage_id wajib' }, { status: 400 });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) {
      return NextResponse.json({ success: false, error: 'Format tanggal harus YYYY-MM-DD' }, { status: 400 });
    }

    // 12:00 WIB = 05:00 UTC → wibDate(nilai ini) = tgl (tidak geser hari).
    const ts = `${tgl} 05:00:00`;
    const col = done ? 'completed_at' : 'started_at';

    const affected = await execute(
      `UPDATE wo_progress SET \`${col}\` = ? WHERE work_order_id = ? AND stage_id = ?`,
      [ts, woId, stageId],
    );

    if (!affected || Number(affected) === 0) {
      return NextResponse.json({ success: false, error: 'Baris progress proses ini belum ada — tanggal hanya bisa diubah untuk proses yang sudah tercatat.' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('update-tgl error:', err);
    return NextResponse.json({ success: false, error: String(err) }, { status: 500 });
  }
}
