import { NextRequest, NextResponse } from 'next/server';
import { query, insert } from '@/lib/db';

// Tarik baris Proofing dari sheet Design: untuk setiap order yang status
// Design-nya "Lanjut ke Proofing", buat baris di merch_proofing bila belum ada.
//
// Aturan "Lanjut ke Proofing" (identik dengan designStatus di lib/merchandiser):
//   DP Produksi Diterima terisi  DAN  Data Detail Lengkap = 'Ya'.
//
// IDEMPOTEN: baris yang SUDAH ada (per No. Order) TIDAK disentuh sama sekali —
// tanggal proofing yang sudah diisi merchandiser tidak hilang / tidak reset.
// Hanya membuat baris BARU untuk order yang baru lanjut proofing. Customer &
// tgl DP Produksi tidak disimpan di sini (di-join live dari merch_design oleh
// halaman), jadi tarik ulang otomatis memakai data Design terbaru.

export const dynamic = 'force-dynamic';

type DesignRow = { no_order: string | null; dp_produksi_diterima: unknown; data_detail_lengkap: unknown };
type ProofRow = { no_order: string | null };

function hasDate(v: unknown): boolean {
  return /\d{4}-\d{2}-\d{2}/.test(String(v instanceof Date ? v.toISOString() : (v ?? '')));
}

export async function POST(_req: NextRequest) {
  try {
    const [design, existing] = await Promise.all([
      query<DesignRow>('SELECT no_order, dp_produksi_diterima, data_detail_lengkap FROM `merch_design`').catch(() => [] as DesignRow[]),
      query<ProofRow>('SELECT no_order FROM `merch_proofing`').catch(() => [] as ProofRow[]),
    ]);

    const have = new Set<string>();
    for (const p of existing) { const n = String(p.no_order || '').trim(); if (n) have.add(n); }

    let created = 0, skipped = 0;
    const seen = new Set<string>();
    for (const d of design) {
      const no = String(d.no_order || '').trim();
      if (!no) { skipped++; continue; }
      // Hanya yang sudah "Lanjut ke Proofing".
      const lanjut = hasDate(d.dp_produksi_diterima) && String(d.data_detail_lengkap || '').trim() === 'Ya';
      if (!lanjut) { skipped++; continue; }
      // Sudah ada → jangan buat ulang / jangan timpa data manual.
      if (have.has(no) || seen.has(no)) { skipped++; continue; }
      seen.add(no);
      await insert('INSERT INTO `merch_proofing` (`no_order`) VALUES (?)', [no]);
      created++;
    }

    return NextResponse.json({ success: true, created, skipped });
  } catch (err) {
    return NextResponse.json({ success: false, error: String(err) }, { status: 500 });
  }
}
