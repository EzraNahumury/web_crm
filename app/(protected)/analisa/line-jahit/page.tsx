'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { dbGet, dbDelete } from '@/lib/api-db';
import { useToast } from '@/lib/toast';

// Read-only view Line Jahit untuk menu Analisa.
// Menampilkan tabel produksi + summary + kedatangan penjahit + gaji,
// TANPA form input, tombol edit/delete, atau modal tambah header/paket.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const BULAN_ID = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];

function currentYm(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function fmtDayShort(iso: string): string {
  const [, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  if (!m || !d) return iso;
  return `${d} ${['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'][m - 1]}`;
}

interface Paket {
  id: number;
  nama: string;
  kolom_prefix: string;
  urutan: number;
  rate_atasan: number;
  rate_celana: number;
}

interface Attendance {
  id: number;
  tanggal: string;
  jumlah_standar: number;
  jumlah_special: number;
}

interface LineJahitRow {
  id: number;
  tanggal: string;
  customer: string;
  [key: string]: string | number;
}

const GAJI_STANDAR_PER_HARI = 100_000;
const GAJI_SPECIAL_PER_HARI = 160_000;
const BASE_RATE_POIN = 5000;

const PAKET_PALETTE = [
  { tableHead: 'bg-yellow-500/20', tableSub: 'bg-yellow-500/10' },
  { tableHead: 'bg-blue-500/20', tableSub: 'bg-blue-500/10' },
  { tableHead: 'bg-pink-500/20', tableSub: 'bg-pink-500/10' },
  { tableHead: 'bg-emerald-500/20', tableSub: 'bg-emerald-500/10' },
  { tableHead: 'bg-orange-500/20', tableSub: 'bg-orange-500/10' },
  { tableHead: 'bg-violet-500/20', tableSub: 'bg-violet-500/10' },
];

function paketColor(urutan: number) {
  const idx = ((urutan || 1) - 1) % PAKET_PALETTE.length;
  return PAKET_PALETTE[idx < 0 ? 0 : idx];
}

function poinAtasan(p: Paket): number {
  return (Number(p.rate_atasan) || BASE_RATE_POIN) / BASE_RATE_POIN;
}
function poinCelana(p: Paket): number {
  return (Number(p.rate_celana) || BASE_RATE_POIN) / BASE_RATE_POIN;
}

function realisasiPoin(row: LineJahitRow, paketList: Paket[]): number {
  let total = 0;
  for (const p of paketList) {
    total += (Number(row[`${p.kolom_prefix}_atasan`]) || 0) * poinAtasan(p);
    total += (Number(row[`${p.kolom_prefix}_celana`]) || 0) * poinCelana(p);
  }
  return total;
}

function fmtRupiah(n: number): string {
  return 'Rp ' + Math.round(n || 0).toLocaleString('id-ID');
}
function fmtPoin(n: number): string {
  const val = Math.round(n * 10) / 10;
  return val.toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
}

type SubMenu = 'line-jahit' | 'kedatangan' | 'grafik';

export default function AnalisaLineJahitPage() {
  const [month, setMonth] = useState(currentYm());
  const [rows, setRows] = useState<LineJahitRow[]>([]);
  const [paketList, setPaketList] = useState<Paket[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeMenu, setActiveMenu] = useState<SubMenu>('line-jahit');
  const toast = useToast();

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [allRows, allPaket, allAtt] = await Promise.all([
        dbGet('line_jahit').catch(() => []),
        dbGet('line_jahit_paket').catch(() => []),
        dbGet('penjahit_attendance').catch(() => []),
      ]);
      const [y, m] = month.split('-').map(Number);
      const monthPrefix = `${y}-${String(m).padStart(2, '0')}`;
      const filtered = (allRows as Row[]).filter(r => {
        const t = String(r.tanggal || '').slice(0, 7);
        return t === monthPrefix;
      }).sort((a, b) =>
        String(a.tanggal).localeCompare(String(b.tanggal)) || Number(a.id) - Number(b.id)
      );
      setRows(filtered as LineJahitRow[]);
      setPaketList((allPaket as Paket[]).slice().sort((a, b) => (a.urutan || 0) - (b.urutan || 0)));
      setAttendance((allAtt as Attendance[]).filter(a =>
        String(a.tanggal || '').slice(0, 7) === monthPrefix
      ).sort((a, b) =>
        String(a.tanggal).localeCompare(String(b.tanggal)) || Number(a.id) - Number(b.id)
      ));
    } catch {}
    setLoading(false);
  }, [month]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  // Hapus 1 baris kedatangan penjahit (kalau salah input). Konfirmasi dulu,
  // lalu refetch supaya total gaji ikut ke-update.
  const handleDeleteAttendance = useCallback(async (id: number) => {
    const yes = await toast.confirm({
      title: 'Hapus Kedatangan?',
      message: 'Baris kedatangan penjahit ini akan dihapus permanen dan total gaji dihitung ulang.',
      type: 'danger',
      confirmText: 'Ya, Hapus',
    });
    if (!yes) return;
    try {
      await dbDelete('penjahit_attendance', id);
      toast.success('Dihapus', 'Baris kedatangan berhasil dihapus.');
      await fetchAll();
    } catch (e) {
      toast.error('Gagal Menghapus', String(e));
    }
  }, [toast, fetchAll]);

  const monthLabel = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    return `${BULAN_ID[m - 1]?.toUpperCase() || ''} ${y}`;
  }, [month]);

  const groupedByDate = useMemo(() => {
    const g: Record<string, LineJahitRow[]> = {};
    for (const r of rows) {
      const key = String(r.tanggal).slice(0, 10);
      (g[key] ||= []).push(r);
    }
    return g;
  }, [rows]);

  const targetByDate = useMemo(() => {
    const t: Record<string, number> = {};
    for (const a of attendance) {
      const key = String(a.tanggal).slice(0, 10);
      const beban = (Number(a.jumlah_standar) || 0) * GAJI_STANDAR_PER_HARI
                  + (Number(a.jumlah_special) || 0) * GAJI_SPECIAL_PER_HARI;
      t[key] = (t[key] || 0) + beban / BASE_RATE_POIN;
    }
    return t;
  }, [attendance]);

  const summary = useMemo(() => {
    const per: Record<number, { atasan: number; celana: number }> = {};
    let grandAtasan = 0, grandCelana = 0;
    for (const p of paketList) {
      let a = 0, c = 0;
      for (const r of rows) {
        a += Number(r[`${p.kolom_prefix}_atasan`]) || 0;
        c += Number(r[`${p.kolom_prefix}_celana`]) || 0;
      }
      per[p.id] = { atasan: a, celana: c };
      grandAtasan += a;
      grandCelana += c;
    }
    return { per, grandAtasan, grandCelana, grandTotal: grandAtasan + grandCelana };
  }, [rows, paketList]);

  const paketCount = paketList.length;
  const bodyColCount = 5 + paketCount * 2; // TANGGAL + CUSTOMER + qty + TARGET + REALISASI + SELISIH (no aksi)

  if (loading) return (
    <div className="space-y-4">
      <div className="h-32 bg-white/[0.03] rounded-2xl animate-pulse" />
      <div className="h-64 bg-white/[0.03] rounded-2xl animate-pulse" />
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Hero — tanpa tombol Tambah Header */}
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-br from-cyan-500/[0.14] via-blue-500/[0.06] to-transparent p-5 sm:p-6">
        <div aria-hidden className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-cyan-500/10 blur-3xl pointer-events-none" />
        <div className="relative title-row">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-cyan-500/25 to-cyan-500/5 border border-cyan-500/25 grid place-items-center shrink-0">
              <svg className="w-5 h-5 text-cyan-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18L9 11.25l4.306 4.306a11.95 11.95 0 015.814-5.518l2.74-1.22m0 0l-5.94-2.281m5.94 2.28l-2.28 5.941" />
              </svg>
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">Analisa · Line Jahit · {monthLabel}</h1>
              <p className="text-[13px] text-slate-300 mt-0.5">
                View analisa produksi jahit + kedatangan penjahit. Read-only.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider hidden sm:block">Bulan</label>
            <input
              type="month"
              value={month}
              onChange={e => setMonth(e.target.value)}
              className="bg-[#111827] border border-white/10 text-white text-sm rounded-xl px-3 py-2 focus:outline-none focus:border-cyan-500/40 date-input"
            />
            <button
              onClick={() => setMonth(currentYm())}
              className="text-xs font-medium text-slate-300 hover:text-white px-3 py-2 rounded-xl border border-white/10 bg-[#111827] hover:bg-white/[0.04] transition-colors"
            >
              Bulan Ini
            </button>
          </div>
        </div>
      </div>

      {/* Sub-menu tabs */}
      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#111827] border border-white/[0.06]">
        <button
          onClick={() => setActiveMenu('line-jahit')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
            activeMenu === 'line-jahit'
              ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
              : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
          }`}
        >
          Line Jahit
        </button>
        <button
          onClick={() => setActiveMenu('kedatangan')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
            activeMenu === 'kedatangan'
              ? 'bg-violet-600 text-white shadow-lg shadow-violet-500/20'
              : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
          }`}
        >
          Kedatangan Penjahit
        </button>
        <button
          onClick={() => setActiveMenu('grafik')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
            activeMenu === 'grafik'
              ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-500/20'
              : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
          }`}
        >
          Target vs Realisasi
        </button>
      </div>

      {activeMenu === 'line-jahit' && (
      <>
      {/* Tabel Line Jahit — full width */}
      <div className="@container rounded-2xl bg-[#111827] border border-white/[0.06]">
        <div className="rounded-t-2xl px-4 py-2 bg-[var(--surface-1)] text-[var(--text)] border-b border-[var(--border)] font-bold text-sm tracking-wide">
          BULAN {monthLabel}
        </div>
        {/* Kartu sempit: tabel dapat wadah geser sendiri (header tetap sticky di
            dalamnya). Kartu lebar: overflow dibiarkan visible, supaya header
            sticky mengikuti gulir halaman seperti biasa. */}
        <div className="@max-4xl:overflow-auto @max-4xl:max-h-[75dvh] short:max-h-none">
        <table className="w-full min-w-[720px] text-sm border-collapse">
          <thead style={{ position: 'sticky', top: 0, zIndex: 40 }}>
            <tr className="text-[var(--text)]">
              <th rowSpan={3} className="bg-rose-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold w-24 align-middle">TANGGAL</th>
              <th rowSpan={3} className="bg-rose-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold align-middle">CUSTOMER</th>
              <th colSpan={paketCount * 2} className="bg-orange-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold">PAKET</th>
              <th rowSpan={3} className="bg-emerald-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold w-20 align-middle">TARGET</th>
              <th rowSpan={3} className="bg-sky-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold w-20 align-middle">REALISASI</th>
              <th rowSpan={3} className="bg-amber-500/20 border border-[var(--border)] px-2 py-2 text-center font-bold w-20 align-middle">SELISIH</th>
            </tr>
            <tr className="text-[var(--text)]">
              {paketList.map(p => {
                const c = paketColor(p.urutan);
                return (
                  <th key={p.id} colSpan={2} className={`${c.tableHead} border border-[var(--border)] px-2 py-1.5 text-center font-semibold`}>
                    <div className="leading-tight">{p.nama}</div>
                    <div className="text-[9px] font-normal text-slate-500 leading-tight">
                      {fmtPoin(poinAtasan(p))} / {fmtPoin(poinCelana(p))} poin
                    </div>
                  </th>
                );
              })}
            </tr>
            <tr className="text-[var(--text-muted)] text-xs">
              {paketList.flatMap(p => {
                const c = paketColor(p.urutan);
                return [
                  <th key={`${p.id}-a`} className={`${c.tableSub} border border-[var(--border)] px-1.5 py-1 text-center font-medium w-16`}>ATASAN</th>,
                  <th key={`${p.id}-c`} className={`${c.tableSub} border border-[var(--border)] px-1.5 py-1 text-center font-medium w-16`}>CELANA</th>,
                ];
              })}
            </tr>
          </thead>
          <tbody>
            {Object.keys(groupedByDate).length === 0 ? (
              <tr>
                <td colSpan={bodyColCount} className="border border-[var(--border)] px-3 py-8 text-center text-sm text-slate-500 bg-[var(--surface-1)]">
                  Belum ada data untuk bulan ini.
                </td>
              </tr>
            ) : (
              Object.entries(groupedByDate).map(([date, group]) => (
                group.map((r, i) => (
                  <tr key={r.id} className="bg-[var(--surface-1)] text-[var(--text)] text-sm">
                    {i === 0 && (
                      <td rowSpan={group.length} className="border border-[var(--border)] px-2 py-2 text-center text-[var(--text-muted)] font-medium align-middle">
                        {fmtDayShort(date)}
                      </td>
                    )}
                    <td className="border border-[var(--border)] px-2 py-1 text-[var(--text-muted)]">{r.customer}</td>
                    {paketList.flatMap(p => {
                      const keyA = `${p.kolom_prefix}_atasan`;
                      const keyC = `${p.kolom_prefix}_celana`;
                      const vA = Number(r[keyA]) || 0;
                      const vC = Number(r[keyC]) || 0;
                      return [
                        <td key={`${p.id}-a`} className="border border-[var(--border)] px-1 py-1 text-center tabular-nums">
                          {vA > 0 ? vA : <span className="text-slate-300">—</span>}
                        </td>,
                        <td key={`${p.id}-c`} className="border border-[var(--border)] px-1 py-1 text-center tabular-nums">
                          {vC > 0 ? vC : <span className="text-slate-300">—</span>}
                        </td>,
                      ];
                    })}
                    {i === 0 && (
                      <td rowSpan={group.length} className="border border-[var(--border)] px-2 py-1 text-center align-middle tabular-nums font-semibold text-[var(--success)] bg-emerald-500/15">
                        {(targetByDate[date] || 0) > 0
                          ? fmtPoin(targetByDate[date])
                          : <span className="text-slate-300 font-normal">—</span>}
                      </td>
                    )}
                    {i === 0 && (() => {
                      const totalRp = group.reduce((s, gr) => s + realisasiPoin(gr, paketList), 0);
                      return (
                        <td rowSpan={group.length} className="border border-[var(--border)] px-2 py-1 text-center align-middle tabular-nums font-semibold text-[var(--info)] bg-sky-500/15">
                          {totalRp > 0 ? fmtPoin(totalRp) : <span className="text-slate-300 font-normal">—</span>}
                        </td>
                      );
                    })()}
                    {i === 0 && (() => {
                      const tgt = targetByDate[date] || 0;
                      const totalRp = group.reduce((s, gr) => s + realisasiPoin(gr, paketList), 0);
                      if (tgt === 0 && totalRp === 0) {
                        return (
                          <td rowSpan={group.length} className="border border-[var(--border)] px-2 py-1 text-center align-middle text-slate-300">—</td>
                        );
                      }
                      const diff = totalRp - tgt;
                      const isPositive = diff >= 0;
                      const cls = isPositive
                        ? 'bg-emerald-500/15 text-[var(--success)]'
                        : 'bg-rose-500/15 text-[var(--danger)]';
                      const sign = isPositive ? '+' : '−';
                      return (
                        <td rowSpan={group.length} className={`border border-[var(--border)] px-2 py-1 text-center align-middle tabular-nums font-bold ${cls}`}>
                          {sign}{fmtPoin(Math.abs(diff))}
                        </td>
                      );
                    })()}
                  </tr>
                ))
              ))
            )}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="bg-yellow-500/25 text-[var(--text)] text-sm font-bold">
                <td colSpan={2} className="border border-[var(--border)] px-3 py-2 text-center uppercase tracking-wide">Total</td>
                {paketList.flatMap(p => {
                  const s = summary.per[p.id] || { atasan: 0, celana: 0 };
                  return [
                    <td key={`${p.id}-a`} className="border border-[var(--border)] px-2 py-2 text-center">{s.atasan}</td>,
                    <td key={`${p.id}-c`} className="border border-[var(--border)] px-2 py-2 text-center">{s.celana}</td>,
                  ];
                })}
                <td className="border border-[var(--border)] px-2 py-2 text-center tabular-nums text-[var(--success)]">
                  {fmtPoin(Object.values(targetByDate).reduce((a, b) => a + b, 0))}
                </td>
                <td className="border border-[var(--border)] px-2 py-2 text-center tabular-nums text-[var(--info)]">
                  {fmtPoin(rows.reduce((s, r) => s + realisasiPoin(r, paketList), 0))}
                </td>
                {(() => {
                  const totalTgt = Object.values(targetByDate).reduce((a, b) => a + b, 0);
                  const totalRp = rows.reduce((s, r) => s + realisasiPoin(r, paketList), 0);
                  const diff = totalRp - totalTgt;
                  const isPositive = diff >= 0;
                  const cls = isPositive ? 'text-[var(--success)]' : 'text-[var(--danger)]';
                  const sign = isPositive ? '+' : '−';
                  return (
                    <td className={`border border-[var(--border)] px-2 py-2 text-center tabular-nums ${cls}`}>
                      {sign}{fmtPoin(Math.abs(diff))}
                    </td>
                  );
                })()}
              </tr>
              {(() => {
                const totalTgt = Object.values(targetByDate).reduce((a, b) => a + b, 0);
                const totalRp = rows.reduce((s, r) => s + realisasiPoin(r, paketList), 0);
                const diffPoin = totalRp - totalTgt;
                const tgtRupiah = totalTgt * BASE_RATE_POIN;
                const realRupiah = totalRp * BASE_RATE_POIN;
                const diffRupiah = diffPoin * BASE_RATE_POIN;
                const isPositive = diffRupiah >= 0;
                const sign = isPositive ? '+' : '−';
                return (
                  <tr className="bg-yellow-500/20 text-[var(--text)] text-xs font-semibold">
                    <td colSpan={2 + paketCount * 2} className="border border-[var(--border)] px-3 py-2 text-right uppercase tracking-wide">Total (Rp)</td>
                    <td className="border border-[var(--border)] px-2 py-2 text-center tabular-nums text-[var(--success)]">{fmtRupiah(tgtRupiah)}</td>
                    <td className="border border-[var(--border)] px-2 py-2 text-center tabular-nums text-[var(--info)]">{fmtRupiah(realRupiah)}</td>
                    <td className={`border border-[var(--border)] px-2 py-2 text-center tabular-nums ${isPositive ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
                      {sign}{fmtRupiah(Math.abs(diffRupiah))}
                    </td>
                  </tr>
                );
              })()}
            </tfoot>
          )}
        </table>
        </div>
      </div>

      {/* Summary panels */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="rounded-2xl overflow-x-auto border border-white/[0.06]">
          <div className="bg-yellow-500/25 text-[var(--text)] text-center py-2 font-bold text-sm">
            PENJAHIT INTERNAL BULAN {monthLabel.split(' ')[0]}
          </div>
          <table className="w-full text-sm bg-[var(--surface-1)] text-[var(--text)]">
            <tbody>
              {paketList.map(p => {
                const c = paketColor(p.urutan);
                const s = summary.per[p.id] || { atasan: 0, celana: 0 };
                return (
                  <FragmentRow key={p.id} paket={p} palette={c} atasan={s.atasan} celana={s.celana} />
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="rounded-2xl overflow-x-auto border border-orange-500/40">
          <div className="bg-orange-500/40 text-[var(--text)] text-center py-2 font-bold text-sm uppercase tracking-wider">
            Grand Total
          </div>
          <table className="w-full text-sm bg-orange-500/20 text-[var(--text)]">
            <tbody>
              <tr>
                <td className="border border-[var(--border)] px-3 py-2 font-semibold">GRAND TOTAL ATASAN</td>
                <td className="border border-[var(--border)] px-3 py-2 text-right font-bold tabular-nums">{summary.grandAtasan}</td>
              </tr>
              <tr>
                <td className="border border-[var(--border)] px-3 py-2 font-semibold">GRAND TOTAL CELANA</td>
                <td className="border border-[var(--border)] px-3 py-2 text-right font-bold tabular-nums">{summary.grandCelana}</td>
              </tr>
              <tr>
                <td className="border border-[var(--border)] px-3 py-2 font-bold uppercase">Grand Total</td>
                <td className="border border-[var(--border)] px-3 py-2 text-right font-bold tabular-nums text-lg">{summary.grandTotal}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      </>
      )}

      {activeMenu === 'kedatangan' && (
        <KedatanganReadOnlyView monthLabel={monthLabel} attendance={attendance} onDelete={handleDeleteAttendance} />
      )}

      {activeMenu === 'grafik' && (
        <GrafikView
          month={month}
          monthLabel={monthLabel}
          rows={rows}
          paketList={paketList}
          targetByDate={targetByDate}
        />
      )}
    </div>
  );
}

function FragmentRow({ paket, palette, atasan, celana }: {
  paket: Paket;
  palette: typeof PAKET_PALETTE[number];
  atasan: number;
  celana: number;
}) {
  return (
    <>
      <tr>
        <td rowSpan={2} className={`${palette.tableHead} border border-[var(--border)] px-3 py-2 font-bold text-center align-middle`}>{paket.nama}</td>
        <td className={`${palette.tableSub} border border-[var(--border)] px-3 py-2`}>ATASAN</td>
        <td className="border border-[var(--border)] px-3 py-2 text-right font-bold tabular-nums">{atasan}</td>
      </tr>
      <tr>
        <td className={`${palette.tableSub} border border-[var(--border)] px-3 py-2`}>CELANA</td>
        <td className="border border-[var(--border)] px-3 py-2 text-right font-bold tabular-nums">{celana}</td>
      </tr>
    </>
  );
}

function KedatanganReadOnlyView({ monthLabel, attendance, onDelete }: {
  monthLabel: string;
  attendance: Attendance[];
  onDelete: (id: number) => void;
}) {
  const totalStandar = attendance.reduce((s, r) => s + (Number(r.jumlah_standar) || 0), 0);
  const totalSpecial = attendance.reduce((s, r) => s + (Number(r.jumlah_special) || 0), 0);
  const gajiStandar = totalStandar * GAJI_STANDAR_PER_HARI;
  const gajiSpecial = totalSpecial * GAJI_SPECIAL_PER_HARI;
  const grandGaji = gajiStandar + gajiSpecial;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 xl:grid-cols-[280px_minmax(0,1fr)] gap-5 items-start">
        <div className="rounded-2xl bg-[#111827] border border-white/[0.06] p-4 space-y-3">
          <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Rate Gaji Harian</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-yellow-500/10 border border-yellow-500/30 p-3">
              <p className="text-[10px] text-yellow-300 font-semibold uppercase tracking-wider">Standar</p>
              <p className="text-sm text-white font-bold mt-1 tabular-nums">{fmtRupiah(GAJI_STANDAR_PER_HARI)}</p>
              <p className="text-[10px] text-slate-500">per hari</p>
            </div>
            <div className="rounded-lg bg-pink-500/10 border border-pink-500/30 p-3">
              <p className="text-[10px] text-pink-300 font-semibold uppercase tracking-wider">Special</p>
              <p className="text-sm text-white font-bold mt-1 tabular-nums">{fmtRupiah(GAJI_SPECIAL_PER_HARI)}</p>
              <p className="text-[10px] text-slate-500">per hari</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-[#111827] border border-white/[0.06] overflow-hidden">
          <div className="px-4 py-2 bg-violet-500/25 text-[var(--text)] border-b border-[var(--border)] font-bold text-sm tracking-wide text-center">
            KEDATANGAN PENJAHIT · {monthLabel}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm bg-[var(--surface-1)] text-[var(--text)] border-collapse">
              <thead>
                <tr className="text-[11px] text-[var(--text-muted)] uppercase tracking-wide">
                  <th className="bg-violet-500/20 border border-[var(--border)] px-2 py-1.5 text-center font-semibold">Tanggal</th>
                  <th className="bg-violet-500/10 border border-[var(--border)] px-2 py-1.5 text-center font-semibold">Standar</th>
                  <th className="bg-violet-500/10 border border-[var(--border)] px-2 py-1.5 text-center font-semibold">Special</th>
                  <th className="bg-violet-500/20 border border-[var(--border)] px-2 py-1.5 text-right font-semibold">Gaji Hari Itu</th>
                  <th className="bg-violet-500/20 border border-[var(--border)] px-2 py-1.5 text-center font-semibold">Delete</th>
                </tr>
              </thead>
              <tbody>
                {attendance.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="border border-[var(--border)] px-3 py-6 text-center text-xs text-slate-500">
                      Belum ada catatan kedatangan bulan ini.
                    </td>
                  </tr>
                ) : (
                  attendance.map(r => {
                    const nS = Number(r.jumlah_standar) || 0;
                    const nSp = Number(r.jumlah_special) || 0;
                    const gaji = nS * GAJI_STANDAR_PER_HARI + nSp * GAJI_SPECIAL_PER_HARI;
                    return (
                      <tr key={r.id}>
                        <td className="border border-[var(--border)] px-2 py-1.5 text-center font-medium text-[var(--text-muted)]">{fmtDayShort(r.tanggal)}</td>
                        <td className="border border-[var(--border)] px-2 py-1.5 text-center tabular-nums">{nS > 0 ? nS : <span className="text-slate-300">—</span>}</td>
                        <td className="border border-[var(--border)] px-2 py-1.5 text-center tabular-nums">{nSp > 0 ? nSp : <span className="text-slate-300">—</span>}</td>
                        <td className="border border-[var(--border)] px-2 py-1.5 text-right tabular-nums font-semibold text-[var(--success)]">{fmtRupiah(gaji)}</td>
                        <td className="border border-[var(--border)] px-2 py-1.5 text-center">
                          <button
                            onClick={() => onDelete(r.id)}
                            title="Hapus baris kedatangan ini"
                            className="inline-flex items-center justify-center w-7 h-7 rounded-md text-rose-600 hover:text-white hover:bg-rose-500 border border-[var(--border)] hover:border-rose-500 transition-colors"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                            </svg>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {attendance.length > 0 && (
                <tfoot>
                  <tr className="bg-violet-500/25 text-[var(--text)] font-bold text-xs">
                    <td className="border border-[var(--border)] px-2 py-2 text-center uppercase">Total</td>
                    <td className="border border-[var(--border)] px-2 py-2 text-center tabular-nums">{totalStandar}</td>
                    <td className="border border-[var(--border)] px-2 py-2 text-center tabular-nums">{totalSpecial}</td>
                    <td className="border border-[var(--border)] px-2 py-2 text-right tabular-nums text-[var(--success)]">{fmtRupiah(grandGaji)}</td>
                    <td className="border border-[var(--border)] px-2 py-2"></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      </div>

      <div className="rounded-2xl overflow-hidden border border-violet-500/40">
        <div className="bg-violet-500/40 text-[var(--text)] text-center py-2 font-bold text-sm uppercase tracking-wider">
          Total Gaji Penjahit Bulan {monthLabel.split(' ')[0]}
        </div>
        <div className="overflow-x-auto">
        <table className="w-full text-sm bg-violet-500/10 text-[var(--text)]">
          <tbody>
            <tr>
              <td className="border border-[var(--border)] px-3 py-2 font-semibold">Standar ({totalStandar} kedatangan × Rp 100.000)</td>
              <td className="border border-[var(--border)] px-3 py-2 text-right font-bold tabular-nums whitespace-nowrap sm:w-56">{fmtRupiah(gajiStandar)}</td>
            </tr>
            <tr>
              <td className="border border-[var(--border)] px-3 py-2 font-semibold">Special ({totalSpecial} kedatangan × Rp 160.000)</td>
              <td className="border border-[var(--border)] px-3 py-2 text-right font-bold tabular-nums">{fmtRupiah(gajiSpecial)}</td>
            </tr>
            <tr>
              <td className="border border-[var(--border)] bg-violet-500/25 px-3 py-2 font-bold uppercase">Grand Total Gaji</td>
              <td className="border border-[var(--border)] bg-violet-500/25 px-3 py-2 text-right font-bold tabular-nums text-lg">{fmtRupiah(grandGaji)}</td>
            </tr>
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────
   GrafikView — sub-tab Grafik. LineChart 2-series per hari:
   - Target (biru) — targetByDate dari attendance (beban gaji / rate)
   - Realisasi (emerald) — sum realisasiPoin(row) per tanggal
   Style mirror grafik ADS INTERNAL — data-heavy line chart, gap fill
   kalau hari kosong.
   ───────────────────────────────────────────────────────────────────── */
function GrafikView({ month, monthLabel, rows, paketList, targetByDate }: {
  month: string;
  monthLabel: string;
  rows: LineJahitRow[];
  paketList: Paket[];
  targetByDate: Record<string, number>;
}) {
  const dayList = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    if (!y || !m) return [];
    const last = new Date(y, m, 0).getDate();
    const out: string[] = [];
    for (let d = 1; d <= last; d++) {
      out.push(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
    return out;
  }, [month]);

  const realisasiByDate = useMemo(() => {
    const t: Record<string, number> = {};
    for (const r of rows) {
      const key = String(r.tanggal || '').slice(0, 10);
      if (!key) continue;
      t[key] = (t[key] || 0) + realisasiPoin(r, paketList);
    }
    return t;
  }, [rows, paketList]);

  const chartData = useMemo(() => {
    return dayList.map(d => {
      const target = Math.round(targetByDate[d] || 0);
      const realisasi = Math.round(realisasiByDate[d] || 0);
      const [, mm, dd] = d.split('-').map(Number);
      return { tanggal: d, label: `${dd}/${mm}`, target, realisasi };
    });
  }, [dayList, targetByDate, realisasiByDate]);

  const totalTarget = useMemo(() => chartData.reduce((s, p) => s + p.target, 0), [chartData]);
  const totalRealisasi = useMemo(() => chartData.reduce((s, p) => s + p.realisasi, 0), [chartData]);
  const konv = totalTarget > 0 ? (totalRealisasi / totalTarget) * 100 : 0;
  const selisih = totalRealisasi - totalTarget;
  const activeDays = chartData.filter(p => p.target > 0 || p.realisasi > 0).length;

  return (
    <div className="rounded-2xl bg-[#111827] border border-white/[0.06] overflow-hidden">
      <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="text-sm font-semibold text-white">Target vs Realisasi · {monthLabel}</p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Biru = target poin (dari beban gaji penjahit ÷ rate dasar). Emerald = realisasi poin (dari input Line Jahit).
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <ChipStat label="Target" value={fmtPoin(totalTarget)} color="blue" />
          <ChipStat label="Realisasi" value={fmtPoin(totalRealisasi)} color="emerald" />
          <ChipStat
            label="Selisih"
            value={`${selisih >= 0 ? '+' : ''}${fmtPoin(selisih)}`}
            color={selisih >= 0 ? 'emerald' : 'rose'}
          />
          <ChipStat label="Konv" value={totalTarget > 0 ? `${konv.toFixed(1)}%` : '—'} color="fuchsia" />
          <ChipStat label="Hari Aktif" value={String(activeDays)} color="amber" />
        </div>
      </div>
      <div className="overflow-x-auto">
        {totalTarget === 0 && totalRealisasi === 0 ? (
          <div className="py-16 text-center text-sm text-slate-500">
            Belum ada data target/realisasi di bulan ini.
            <p className="text-xs text-slate-600 mt-1">Input Line Jahit + Kedatangan Penjahit di menu Line Jahit dulu.</p>
          </div>
        ) : (
          <table className="w-full min-w-[520px]">
            <thead>
              <tr className="border-b border-white/[0.06]">
                <th className="text-[11px] text-slate-500 font-medium text-left px-6 py-2.5 uppercase tracking-wider">Tanggal</th>
                <th className="text-[11px] text-slate-500 font-medium text-right px-6 py-2.5 uppercase tracking-wider">Target (poin)</th>
                <th className="text-[11px] text-slate-500 font-medium text-right px-6 py-2.5 uppercase tracking-wider">Realisasi (poin)</th>
                <th className="text-[11px] text-slate-500 font-medium text-right px-6 py-2.5 uppercase tracking-wider">Selisih</th>
                <th className="text-[11px] text-slate-500 font-medium text-right px-6 py-2.5 uppercase tracking-wider">Konv</th>
              </tr>
            </thead>
            <tbody>
              {chartData.filter(p => p.target > 0 || p.realisasi > 0).map(p => {
                const diff = p.realisasi - p.target;
                const k = p.target > 0 ? (p.realisasi / p.target) * 100 : 0;
                return (
                  <tr key={p.tanggal} className="border-b border-white/[0.04] hover:bg-white/[0.02] transition-colors">
                    <td className="px-6 py-2.5 text-sm text-white tabular-nums">{p.label}</td>
                    <td className="px-6 py-2.5 text-right text-sm text-blue-300 tabular-nums">{fmtPoin(p.target)}</td>
                    <td className="px-6 py-2.5 text-right text-sm text-emerald-400 tabular-nums">{fmtPoin(p.realisasi)}</td>
                    <td className={`px-6 py-2.5 text-right text-sm tabular-nums ${diff >= 0 ? 'text-emerald-400' : 'text-rose-300'}`}>{diff >= 0 ? '+' : '−'}{fmtPoin(Math.abs(diff))}</td>
                    <td className="px-6 py-2.5 text-right text-sm text-fuchsia-300 tabular-nums">{p.target > 0 ? k.toFixed(1) + '%' : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-white/[0.02] font-semibold">
                <td className="px-6 py-2.5 text-sm text-white">TOTAL</td>
                <td className="px-6 py-2.5 text-right text-sm text-blue-300 tabular-nums">{fmtPoin(totalTarget)}</td>
                <td className="px-6 py-2.5 text-right text-sm text-emerald-400 tabular-nums">{fmtPoin(totalRealisasi)}</td>
                <td className={`px-6 py-2.5 text-right text-sm tabular-nums ${selisih >= 0 ? 'text-emerald-400' : 'text-rose-300'}`}>{selisih >= 0 ? '+' : '−'}{fmtPoin(Math.abs(selisih))}</td>
                <td className="px-6 py-2.5 text-right text-sm text-fuchsia-300 tabular-nums">{totalTarget > 0 ? konv.toFixed(1) + '%' : '—'}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
}

function ChipStat({ label, value, color }: {
  label: string;
  value: string;
  color: 'blue' | 'emerald' | 'fuchsia' | 'amber' | 'rose';
}) {
  const scheme = {
    blue: 'border-blue-500/30 bg-blue-500/10 text-blue-200',
    emerald: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
    fuchsia: 'border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-200',
    amber: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
    rose: 'border-rose-500/30 bg-rose-500/10 text-rose-200',
  }[color];
  return (
    <div className={`inline-flex items-center gap-1.5 rounded-lg border ${scheme} px-3 py-1.5`}>
      <span className="text-[10px] font-bold uppercase tracking-widest opacity-70">{label}</span>
      <span className="text-sm font-bold tabular-nums">{value}</span>
    </div>
  );
}
