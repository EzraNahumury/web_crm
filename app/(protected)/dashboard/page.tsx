'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { apiGetDashboardForce, apiGetOrdersForce } from '@/lib/api';
import { DashboardStats, Order } from '@/lib/types';
import { formatDate } from '@/lib/utils';
import { isVisibleTanggalOrder } from '@/lib/data-cutoff';
import DateRangePicker, { formatPeriod } from '../laporan/date-range-picker';

const MONTHS_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
function monthStartISO(y: number, m: number) { return `${y}-${String(m + 1).padStart(2, '0')}-01`; }
function monthEndISO(y: number, m: number) {
  const last = new Date(y, m + 1, 0).getDate();
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}
function fmtRp(n: number): string { return 'Rp ' + Math.round(n || 0).toLocaleString('id-ID'); }
function pctOf(part: number, whole: number): number { return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0; }

// Avatar inisial berwarna (gaya konvexa) — dipakai di Invoice/Aktivitas terbaru.
const AVATAR_COLORS = ['#0EA5A4', '#3B82F6', '#10B981', '#F97316', '#8B5CF6', '#F43F5E', '#F59E0B', '#06B6D4', '#EC4899', '#6366F1'];
function avatarColor(name: string): string {
  let h = 0; for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function initials(name: string): string {
  const p = name.trim().split(/\s+/).filter(Boolean);
  if (p.length === 0) return '?';
  return (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p[1][0]).toUpperCase();
}
// "Hari ini" / "x hari lalu" dari tanggal ISO.
function relTimeFromISO(iso: string): string {
  const d = String(iso || '').slice(0, 10);
  if (!d) return '';
  const [y, m, dd] = d.split('-').map(Number);
  if (!y || !m || !dd) return '';
  const diff = Math.round((Date.now() - new Date(y, m - 1, dd).getTime()) / 86400000);
  if (diff <= 0) return 'hari ini';
  if (diff === 1) return 'kemarin';
  return `${diff} hari lalu`;
}
// Status bayar order → badge (konvexa: Belum bayar / Sebagian / Lunas).
function payStatus(o: Order): { label: string; cls: string; dot: string } {
  const paid = (o.dpDesainAmount || 0) + (o.dpProduksiAmount || 0);
  const nominal = o.sallaryProduct || 0;
  if ((o.pelunasanStatus || '').toUpperCase() === 'APPROVED' || (nominal > 0 && paid >= nominal)) return { label: 'Lunas', cls: 'bg-[var(--success-soft)] text-[var(--success)]', dot: 'bg-[var(--success)]' };
  if (paid > 0) return { label: 'Sebagian', cls: 'bg-[var(--warning-soft)] text-[var(--warning)]', dot: 'bg-[var(--warning)]' };
  return { label: 'Belum bayar', cls: 'bg-[var(--danger-soft)] text-[var(--danger)]', dot: 'bg-[var(--danger)]' };
}

// Analisa order periode (dari /api/analisa/grafik — qty & nominal sudah
// mengecualikan aksesoris, distribusi per kabupaten).
type AnalisaPaket = { paket: string; total_qty: number; order_count: number; nominal: number };
type AnalisaKab = { kabupaten: string; total_qty: number; customer_count: number; order_count: number };
type AnalisaData = { paket: AnalisaPaket[]; kabupaten: AnalisaKab[]; totals: { qty: number; nominal: number; orders: number } };

export default function DashboardPage() {
  const { user } = useAuth();
  const router = useRouter();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Periode dashboard — default bulan berjalan. from/to kosong = semua periode.
  const [from, setFrom] = useState(() => monthStartISO(new Date().getFullYear(), new Date().getMonth()));
  const [to, setTo] = useState(() => monthEndISO(new Date().getFullYear(), new Date().getMonth()));
  const [analisa, setAnalisa] = useState<AnalisaData>({ paket: [], kabupaten: [], totals: { qty: 0, nominal: 0, orders: 0 } });
  // Qty pcs dihitung BASIS DEADLINE (bukan tanggal order) khusus untuk kartu
  // "Qty Masuk", supaya ANGKANYA SAMA dengan Laporan Deadline CS Order.
  const [deadlineQty, setDeadlineQty] = useState(0);

  useEffect(() => {
    if (user && user.role !== 'admin') {
      router.replace(user.role === 'cs' ? '/orders' : '/produksi');
      return;
    }
    fetchData();
  }, [user]);

  // Analisa order per periode (qty pcs, nominal, % paket & kabupaten).
  useEffect(() => {
    const url = (basis: string) => {
      const qs = new URLSearchParams();
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      qs.set('basis', basis);
      return `/api/analisa/grafik?${qs.toString()}`;
    };
    let cancelled = false;
    // BASIS ORDER (tanggal order) → Total Nilai Order, Jenis Paket, Kabupaten,
    // dan tabel % per paket/kabupaten.
    fetch(url('order'))
      .then(r => r.json())
      .then(j => {
        if (cancelled || !j.success) return;
        setAnalisa({
          paket: j.data.paket || [],
          kabupaten: j.data.kabupaten || [],
          totals: { qty: Number(j.data.totals?.qty) || 0, nominal: Number(j.data.totals?.nominal) || 0, orders: Number(j.data.totals?.orders) || 0 },
        });
      })
      .catch(() => {});
    // BASIS DEADLINE → khusus kartu "Qty Masuk", supaya sama persis dengan
    // total qty di Laporan Deadline CS Order (dihitung per tanggal DEADLINE).
    fetch(url('deadline'))
      .then(r => r.json())
      .then(j => {
        if (cancelled || !j.success) return;
        setDeadlineQty(Number(j.data.totals?.qty) || 0);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [from, to]);

  async function fetchData() {
    try {
      const [statsRes, ordersRes] = await Promise.all([
        apiGetDashboardForce(),
        apiGetOrdersForce(),
      ]);
      if (statsRes.success && statsRes.data) setStats(statsRes.data);
      if (ordersRes.success && ordersRes.data) setOrders(ordersRes.data);
      if (!statsRes.success) setError(statsRes.error || 'Gagal memuat data');
      else setError('');
    } catch { setError('Gagal terhubung ke server.'); }
    setLoading(false);
  }

  // Filter cutoff — konsisten dengan CS Order / Produksi / WO / Monitoring.
  // Data legacy pre-2026-07-13 tetap ada di DB tapi tidak dihitung ke KPI.
  const visibleOrders = orders.filter(o => isVisibleTanggalOrder(o.rawTanggalOrder));
  // Filter PERIODE (by tanggal_order). from/to kosong = semua periode.
  const periodOrders = visibleOrders.filter(o => {
    if (!from && !to) return true;
    const d = String(o.rawTanggalOrder || '').slice(0, 10);
    if (!d) return false;
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  });
  // Hanya order yang SUDAH lewat deadline (OVERDUE). Yang mendekati (HIGH/NEAR)
  // tidak ditampilkan di dashboard — sesuai revisi "tampilkan yang sudah
  // melewati deadline saja". OVERDUE = order belum DONE & deadline sudah lewat.
  const overdueOrders = periodOrders.filter(o => o.riskLevel === 'OVERDUE');

  // KPI dihitung dari periodOrders (bukan stats global) supaya ikut periode.
  const totalOrders = periodOrders.length;
  const pendingCount = periodOrders.filter(o => o.status === 'OPEN').length;
  const doneCount = periodOrders.filter(o => o.status === 'DONE').length;
  const activeCount = totalOrders - doneCount;
  const overdueCount = periodOrders.filter(o => o.riskLevel === 'OVERDUE').length;
  const totalRevenue = periodOrders.reduce((s, o) => s + (o.sallaryProduct || 0), 0);
  const completionRate = totalOrders > 0 ? Math.round((doneCount / totalOrders) * 100) : 0;
  // Order terbaru (periode) untuk section Invoice Terbaru + Aktivitas Terbaru.
  const recentOrders = [...periodOrders]
    .sort((a, b) => String(b.rawTanggalOrder || '').localeCompare(String(a.rawTanggalOrder || '')))
    .slice(0, 7);
  const periodLabel = (from && to) ? formatPeriod(from, to) : 'Semua Periode';
  const selYear = from ? Number(from.slice(0, 4)) : new Date().getFullYear();
  const selMonth = from ? Number(from.slice(5, 7)) - 1 : new Date().getMonth();
  const years = Array.from(new Set(visibleOrders.map(o => String(o.rawTanggalOrder || '').slice(0, 4)).filter(Boolean))).sort();
  if (!years.includes(String(selYear))) years.push(String(selYear));
  years.sort();
  const setMonthYear = (y: number, m: number) => { setFrom(monthStartISO(y, m)); setTo(monthEndISO(y, m)); };
  const now = new Date();
  const greeting = now.getHours() < 11 ? 'Selamat pagi' : now.getHours() < 15 ? 'Selamat siang' : now.getHours() < 18 ? 'Selamat sore' : 'Selamat malam';
  const displayName = user?.nama || user?.username || 'Admin';

  if (loading) return <DashboardSkeleton />;

  if (error) return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <div className="w-12 h-12 rounded-full bg-red-500/10 border border-red-500/20 grid place-items-center mb-4">
        <svg className="w-6 h-6 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
      </div>
      <h3 className="text-lg font-semibold text-white mb-2">Gagal Memuat Data</h3>
      <p className="text-sm text-slate-500 mb-4 max-w-sm">{error}</p>
      <button onClick={() => { setLoading(true); fetchData(); }} className="bg-blue-600 text-white px-5 py-2 rounded-lg text-sm font-medium hover:bg-blue-500 transition-colors">Coba Lagi</button>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Hero header — gradient + greeting + quick actions.
          Grid decorative background diberi opacity rendah supaya
          nuansanya premium tanpa mengganggu keterbacaan. */}
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-br from-blue-600/[0.18] via-indigo-600/[0.10] to-transparent p-6 sm:p-8">
        <div
          aria-hidden
          className="absolute inset-0 opacity-40 pointer-events-none"
          style={{
            backgroundImage: `radial-gradient(circle at 20% 20%, rgba(59,130,246,0.25) 0%, transparent 45%),
                              radial-gradient(circle at 85% 80%, rgba(16,185,129,0.15) 0%, transparent 40%)`,
          }}
        />
        <div className="relative flex flex-col sm:flex-row sm:items-end sm:justify-between gap-5">
          <div>
            <div className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-blue-300/80 bg-blue-500/10 border border-blue-500/20 rounded-full px-3 py-1 mb-3">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse" />
              Dashboard AYRES
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
              {greeting}, {displayName} 👋
            </h1>
            <p className="text-sm text-slate-300 mt-1.5 max-w-xl">
              Ringkasan periode <strong className="text-white">{periodLabel}</strong>. Ada <strong className="text-white">{pendingCount}</strong> order pending
              dan <strong className={overdueCount > 0 ? 'text-red-400' : 'text-white'}>{overdueCount}</strong> WO terlambat.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <Link href="/orders?create=1"
              className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold px-4 py-2.5 rounded-xl transition-all shadow-lg shadow-blue-500/20">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
              Order Baru
            </Link>
            <Link href="/master"
              className="inline-flex items-center gap-2 border border-white/10 bg-[#111827] hover:bg-white/[0.06] text-slate-200 hover:text-white text-sm font-medium px-4 py-2.5 rounded-xl transition-colors">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375" /></svg>
              Master
            </Link>
          </div>
        </div>
      </div>

      {/* Periode selector — tgl (range) + pilihan bulan & tahun. Semua KPI
          di bawah ikut periode ini. "Semua" = tanpa filter tanggal. */}
      <div className="rounded-2xl bg-[#111827] border border-white/[0.06] p-3 flex flex-wrap items-center gap-3">
        <span className="text-xs text-slate-500 uppercase tracking-wider">Periode</span>
        <select value={selMonth} onChange={e => setMonthYear(selYear, Number(e.target.value))}
          className="bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-1.5 focus:outline-none focus:border-blue-500/40 cursor-pointer">
          {MONTHS_ID.map((m, i) => <option key={m} value={i}>{m}</option>)}
        </select>
        <select value={selYear} onChange={e => setMonthYear(Number(e.target.value), selMonth)}
          className="bg-[#0d1117] border border-white/10 text-white text-sm rounded-lg px-3 py-1.5 focus:outline-none focus:border-blue-500/40 cursor-pointer">
          {years.map(y => <option key={y} value={y}>{y}</option>)}
        </select>
        <div className="h-6 w-px bg-white/10 hidden sm:block" />
        <DateRangePicker from={from || monthStartISO(selYear, selMonth)} to={to || monthEndISO(selYear, selMonth)} onFromChange={setFrom} onToChange={setTo} />
        <button onClick={() => { setFrom(''); setTo(''); }}
          className={`text-xs px-3 py-1.5 rounded-lg border transition-colors ${(!from && !to) ? 'bg-blue-600 border-blue-500 text-white' : 'border-white/10 text-slate-400 hover:text-white hover:bg-white/[0.04]'}`}>
          Semua
        </button>
        <span className="text-[11px] text-slate-500 ml-auto">{periodLabel}</span>
      </div>

      {/* Stat cards — glass panel dengan gradient aksen per card.
          Dua row: satu Revenue lebar penuh, sisanya 4 kolom. */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <RevenueCard
          value={`Rp ${totalRevenue.toLocaleString('id-ID')}`}
          orders={totalOrders}
          done={doneCount}
          completionRate={completionRate}
        />
        <div className="lg:col-span-3 grid grid-cols-2 xl:grid-cols-4 gap-4">
          <StatCard
            label="Customer Orders"
            value={String(totalOrders)}
            trend="Total"
            accent="blue"
            icon={
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 3h1.386c.51 0 .955.343 1.087.835l.383 1.437M7.5 14.25a3 3 0 00-3 3h15.75m-12.75-3h11.218c1.121-2.3 2.1-4.684 2.924-7.138a60.114 60.114 0 00-16.536-1.84M7.5 14.25L5.106 5.272M6 20.25a.75.75 0 11-1.5 0 .75.75 0 011.5 0zm12.75 0a.75.75 0 11-1.5 0 .75.75 0 011.5 0z" />
              </svg>
            }
          />
          <StatCard
            label="Qty Masuk (pcs)"
            value={deadlineQty.toLocaleString('id-ID')}
            trend="Deadline"
            accent="cyan"
            icon={
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
              </svg>
            }
          />
          <StatCard
            label="WO Aktif"
            value={String(activeCount)}
            trend="Produksi"
            accent="cyan"
            icon={
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 6.878V6a2.25 2.25 0 012.25-2.25h7.5A2.25 2.25 0 0118 6v.878m-12 0c.235-.083.487-.128.75-.128h10.5c.263 0 .515.045.75.128m-12 0A2.25 2.25 0 004.5 9v.878m13.5-3A2.25 2.25 0 0119.5 9v.878m0 0a2.246 2.246 0 00-.75-.128H5.25c-.263 0-.515.045-.75.128m15 0A2.25 2.25 0 0121 12v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6c0-.98.626-1.813 1.5-2.122" />
              </svg>
            }
          />
          <StatCard
            label="WO Terlambat"
            value={String(overdueCount)}
            trend={overdueCount > 0 ? 'Perlu tindakan' : 'On track'}
            accent={overdueCount > 0 ? 'red' : 'emerald'}
            icon={
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
              </svg>
            }
          />
        </div>
      </div>

      {/* Analisa Order periode — nilai + distribusi paket/kabupaten */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Total Nilai Order" value={fmtRp(analisa.totals.nominal)} trend="Periode" accent="emerald"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" /></svg>} />
        <StatCard label="Jenis Paket" value={String(analisa.paket.length)} trend="Varian" accent="blue"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" /></svg>} />
        <StatCard label="Kabupaten" value={String(analisa.kabupaten.length)} trend="Sebaran" accent="amber"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" /></svg>} />
      </div>

      {/* Peringatan Deadline — glass panel dengan strip merah tipis di kiri
          untuk menekankan urgensi tanpa harus mewarnai seluruh card. */}
      <div className="relative rounded-2xl bg-[#111827] border border-white/[0.06] p-6 overflow-hidden">
        {overdueOrders.length > 0 && (
          <div className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-red-500/80 via-red-500/40 to-transparent" />
        )}
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-red-500/25 to-red-500/5 border border-red-500/20 grid place-items-center">
              <svg className="w-[18px] h-[18px] text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
              </svg>
            </div>
            <div>
              <h2 className="text-base font-bold text-white leading-tight">Peringatan Deadline</h2>
              <p className="text-xs text-slate-500 mt-0.5">Order yang sudah melewati deadline (belum selesai)</p>
            </div>
          </div>
          {overdueOrders.length > 0 && (
            <span className="text-xs bg-red-500/10 text-red-300 px-3 py-1.5 rounded-full font-semibold border border-red-500/20 whitespace-nowrap">
              {overdueOrders.length} lewat deadline
            </span>
          )}
        </div>
        {overdueOrders.length === 0 ? (
          <div className="text-center py-10">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-500/20 to-emerald-500/5 border border-emerald-500/20 grid place-items-center mx-auto mb-3">
              <svg className="w-6 h-6 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
            </div>
            <p className="text-sm font-medium text-slate-300">Semua order berjalan sesuai jadwal</p>
            <p className="text-xs text-slate-500 mt-1">Tidak ada order yang lewat deadline saat ini</p>
          </div>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-2 -mx-1 px-1 snap-x">
            {overdueOrders.map(order => {
              const daysLate = order.daysLeft != null && order.daysLeft < 0 ? Math.abs(order.daysLeft) : null;
              const isHigh = order.riskLevel === 'HIGH';
              return (
                <div
                  key={order.rowIndex}
                  className={`snap-start min-w-[280px] rounded-xl border p-4 shrink-0 transition-transform hover:scale-[1.02] hover:shadow-xl ${
                    isHigh
                      ? 'border-amber-500/25 bg-gradient-to-br from-amber-500/[0.08] to-transparent'
                      : 'border-red-500/25 bg-gradient-to-br from-red-500/[0.08] to-transparent'
                  }`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <span className={`inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-md ${
                      isHigh ? 'bg-amber-500/15 text-amber-300 border border-amber-500/25' : 'bg-red-500/15 text-red-300 border border-red-500/25'
                    }`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${isHigh ? 'bg-amber-400' : 'bg-red-400'}`} />
                      {isHigh ? 'Mendesak' : 'Terlambat'}
                    </span>
                    {daysLate != null && (
                      <span className="text-[11px] text-red-300 font-semibold">-{daysLate} hari</span>
                    )}
                  </div>
                  <p className="text-sm font-bold text-white truncate">{order.customer || 'Customer'}</p>
                  <p className="text-xs text-slate-400 mt-1 truncate">
                    {order.noWorkOrder || `WO-${order.no}`} · {order.paket1}
                  </p>
                  <div className="mt-3 pt-3 border-t border-white/[0.04] flex items-center justify-between">
                    <span className="text-[10px] text-slate-500 uppercase tracking-wider">Deadline</span>
                    <span className="text-xs text-white font-medium">{formatDate(order.tglSelesai || order.dlCust)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Analisa — % per paket & per kabupaten (di bawah Peringatan Deadline) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* A2: % per paket */}
        <AnalisaTableCard
          title="Order per Paket"
          subtitle={`${analisa.totals.qty.toLocaleString('id-ID')} pcs · ${periodLabel}`}
          emptyText="Belum ada order di periode ini."
          rows={analisa.paket.slice(0, 10).map(p => ({ label: p.paket, qty: p.total_qty, pct: pctOf(p.total_qty, analisa.totals.qty), extra: p.order_count + ' order' }))}
          barClass="bg-blue-500"
          moreCount={Math.max(0, analisa.paket.length - 10)}
        />
        {/* A2: % per kabupaten */}
        <AnalisaTableCard
          title="Customer per Kabupaten"
          subtitle={`${analisa.kabupaten.length} kabupaten · ${periodLabel}`}
          emptyText="Belum ada data kabupaten di periode ini."
          rows={analisa.kabupaten.slice(0, 10).map(k => ({ label: k.kabupaten, qty: k.total_qty, pct: pctOf(k.total_qty, analisa.totals.qty), extra: k.customer_count + ' cust' }))}
          barClass="bg-purple-500"
          moreCount={Math.max(0, analisa.kabupaten.length - 10)}
        />
      </div>

      {/* Aktivitas Terbaru + Invoice Terbaru — gaya konvexa (theme-aware). */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <ActivityCard orders={recentOrders} />
        <RecentInvoiceCard orders={recentOrders} />
      </div>
    </div>
  );
}

// Aktivitas Terbaru — feed order/invoice terbaru dengan waktu relatif.
function ActivityCard({ orders }: { orders: Order[] }) {
  return (
    <div className="rounded-2xl bg-[#111827] border border-white/[0.06] overflow-hidden">
      <div className="px-6 py-4 border-b border-white/[0.06] flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/25 grid place-items-center text-amber-300">
          <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" /></svg>
        </div>
        <div>
          <h2 className="text-base font-bold text-white leading-tight">Aktivitas Terbaru</h2>
          <p className="text-xs text-slate-500 mt-0.5">Order & invoice terakhir masuk</p>
        </div>
      </div>
      {orders.length === 0 ? (
        <div className="px-6 py-10 text-center text-sm text-slate-500">Belum ada aktivitas di periode ini.</div>
      ) : (
        <ul className="divide-y divide-white/[0.04]">
          {orders.map(o => {
            const ps = payStatus(o);
            return (
              <li key={o.rowIndex} className="px-6 py-3 flex items-center gap-3">
                <span className={`w-2 h-2 rounded-full shrink-0 ${ps.dot}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-white truncate">
                    Order · <span className="font-semibold">{o.customer || 'Customer'}</span>
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">{o.paket1 || '—'}{o.qty ? ` ×${o.qty}` : ''} · {fmtRp(o.sallaryProduct || 0)}</p>
                </div>
                <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0">{relTimeFromISO(o.rawTanggalOrder || '')}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// Invoice Terbaru — daftar order terbaru + status bayar (konvexa #20).
function RecentInvoiceCard({ orders }: { orders: Order[] }) {
  return (
    <div className="rounded-2xl bg-[#111827] border border-white/[0.06] overflow-hidden">
      <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-orange-500/15 border border-orange-500/25 grid place-items-center text-orange-300">
            <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25z" /></svg>
          </div>
          <div>
            <h2 className="text-base font-bold text-white leading-tight">Invoice Terbaru</h2>
            <p className="text-xs text-slate-500 mt-0.5">Order terakhir + status bayar</p>
          </div>
        </div>
        <Link href="/orders" className="text-xs font-medium text-orange-300 hover:text-orange-200 bg-orange-500/10 hover:bg-orange-500/15 border border-orange-500/20 px-3 py-1.5 rounded-lg transition-colors shrink-0">Lihat semua</Link>
      </div>
      {orders.length === 0 ? (
        <div className="px-6 py-10 text-center text-sm text-slate-500">Belum ada invoice di periode ini.</div>
      ) : (
        <ul className="divide-y divide-white/[0.04]">
          {orders.map(o => {
            const ps = payStatus(o);
            return (
              <li key={o.rowIndex} className="px-6 py-3 flex items-center gap-3">
                <div className="w-9 h-9 rounded-full grid place-items-center text-white text-xs font-bold shrink-0" style={{ background: avatarColor(o.customer || '?') }}>
                  {initials(o.customer || '?')}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-white truncate">{o.customer || 'Customer'}</p>
                  <p className="text-[11px] text-slate-500 truncate">{o.paket1 || '—'}{o.qty ? ` ×${o.qty}` : ''}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-bold text-white tabular-nums whitespace-nowrap">{fmtRp(o.sallaryProduct || 0)}</p>
                  <span className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-semibold ${ps.cls}`}>{ps.label}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* ── Components ── */

// Revenue card — versi lebar penuh dengan mini progress bar completion.
function RevenueCard({ value, orders, done, completionRate }: {
  value: string; orders: number; done: number; completionRate: number;
}) {
  return (
    <div className="lg:col-span-2 relative overflow-hidden rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-emerald-500/[0.12] via-emerald-500/[0.04] to-transparent p-5">
      <div
        aria-hidden
        className="absolute -top-16 -right-16 w-64 h-64 rounded-full bg-emerald-500/10 blur-3xl pointer-events-none"
      />
      <div className="relative">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/25 grid place-items-center">
              <svg className="w-[18px] h-[18px] text-emerald-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v12m-3-2.818l.879.659c1.171.879 3.07.879 4.242 0 1.172-.879 1.172-2.303 0-3.182C13.536 12.219 12.768 12 12 12c-.725 0-1.45-.22-2.003-.659-1.106-.879-1.106-2.303 0-3.182s2.9-.879 4.006 0l.415.33M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <span className="text-[11px] font-semibold text-emerald-300/80 uppercase tracking-wider">Total Pendapatan</span>
          </div>
          <span className="text-[10px] font-medium text-emerald-300/60 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full">
            {orders} orders
          </span>
        </div>
        <p className="text-2xl sm:text-3xl font-bold text-white tabular-nums leading-tight">{value}</p>
        <div className="mt-4">
          <div className="flex items-center justify-between text-[11px] mb-1.5">
            <span className="text-slate-400">Selesai: <strong className="text-emerald-300">{done}</strong> / {orders}</span>
            <span className="text-emerald-300 font-semibold">{completionRate}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-white/[0.05] overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 rounded-full transition-all duration-500"
              style={{ width: `${completionRate}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

const STAT_ACCENT: Record<string, { border: string; glow: string; iconBg: string; iconText: string; trendText: string }> = {
  blue:    { border: 'border-blue-500/20',    glow: 'bg-blue-500/10',    iconBg: 'bg-blue-500/15 border-blue-500/25',       iconText: 'text-blue-300',    trendText: 'text-blue-300/70' },
  amber:   { border: 'border-amber-500/20',   glow: 'bg-amber-500/10',   iconBg: 'bg-amber-500/15 border-amber-500/25',     iconText: 'text-amber-300',   trendText: 'text-amber-300/70' },
  cyan:    { border: 'border-cyan-500/20',    glow: 'bg-cyan-500/10',    iconBg: 'bg-cyan-500/15 border-cyan-500/25',       iconText: 'text-cyan-300',    trendText: 'text-cyan-300/70' },
  red:     { border: 'border-red-500/20',     glow: 'bg-red-500/10',     iconBg: 'bg-red-500/15 border-red-500/25',         iconText: 'text-red-300',     trendText: 'text-red-300/70' },
  emerald: { border: 'border-emerald-500/20', glow: 'bg-emerald-500/10', iconBg: 'bg-emerald-500/15 border-emerald-500/25', iconText: 'text-emerald-300', trendText: 'text-emerald-300/70' },
};

function StatCard({ label, value, trend, icon, accent }: {
  label: string; value: string; trend: string; icon: React.ReactNode;
  accent: keyof typeof STAT_ACCENT;
}) {
  const a = STAT_ACCENT[accent];
  return (
    <div className={`relative overflow-hidden rounded-2xl border ${a.border} bg-[#111827] p-4 transition-all hover:border-white/20`}>
      <div aria-hidden className={`absolute -top-8 -right-8 w-24 h-24 rounded-full ${a.glow} blur-2xl pointer-events-none`} />
      <div className="relative">
        <div className="flex items-start justify-between mb-3">
          <div className={`w-9 h-9 rounded-xl ${a.iconBg} border grid place-items-center ${a.iconText}`}>
            {icon}
          </div>
          <span className={`text-[10px] font-medium ${a.trendText} uppercase tracking-wider`}>{trend}</span>
        </div>
        <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">{label}</p>
        <p className="text-xl sm:text-2xl font-bold text-white tabular-nums mt-0.5">{value}</p>
      </div>
    </div>
  );
}

// Tabel ringkas analisa (dipakai untuk % per paket & per kabupaten di dashboard).
function AnalisaTableCard({ title, subtitle, emptyText, rows, barClass, moreCount }: {
  title: string; subtitle: string; emptyText: string;
  rows: { label: string; qty: number; pct: number; extra: string }[];
  barClass: string; moreCount: number;
}) {
  return (
    <div className="rounded-2xl bg-[#111827] border border-white/[0.06] overflow-hidden">
      <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-white">{title}</h2>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>
        <Link href="/analisa/grafik" className="text-xs font-medium text-blue-300 hover:text-blue-200 bg-blue-500/10 hover:bg-blue-500/15 border border-blue-500/20 px-3 py-1.5 rounded-lg transition-colors shrink-0">Detail</Link>
      </div>
      {rows.length === 0 ? (
        <div className="px-6 py-10 text-center text-sm text-slate-500">{emptyText}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px]">
            <thead>
              <tr className="border-b border-white/[0.06]">
                <th className="text-[10px] text-slate-500 font-semibold text-left px-5 py-2.5 uppercase tracking-wider w-8">#</th>
                <th className="text-[10px] text-slate-500 font-semibold text-left px-5 py-2.5 uppercase tracking-wider">Nama</th>
                <th className="text-[10px] text-slate-500 font-semibold text-right px-5 py-2.5 uppercase tracking-wider">Qty</th>
                <th className="text-[10px] text-slate-500 font-semibold text-left px-5 py-2.5 uppercase tracking-wider w-36">%</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.label + i} className="border-b border-white/[0.03] hover:bg-white/[0.02] transition-colors">
                  <td className="px-5 py-2.5 text-xs text-slate-500 tabular-nums">{i + 1}</td>
                  <td className="px-5 py-2.5 text-sm text-white font-medium">
                    <span className="truncate inline-block max-w-[160px] align-middle" title={r.label}>{r.label}</span>
                    <span className="text-[10px] text-slate-500 ml-1.5">{r.extra}</span>
                  </td>
                  <td className="px-5 py-2.5 text-right text-sm text-emerald-400 font-semibold tabular-nums">{r.qty.toLocaleString('id-ID')}</td>
                  <td className="px-5 py-2.5">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-1.5 bg-white/[0.06] rounded-full overflow-hidden min-w-[50px]">
                        <div className={`h-full rounded-full ${barClass}`} style={{ width: `${Math.min(r.pct, 100)}%` }} />
                      </div>
                      <span className="text-[11px] text-slate-400 tabular-nums w-9 text-right">{r.pct}%</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {moreCount > 0 && <p className="px-5 py-2.5 text-[11px] text-slate-500 border-t border-white/[0.04]">+{moreCount} lainnya — lihat semua di menu Analisa.</p>}
        </div>
      )}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="h-32 rounded-2xl bg-gradient-to-br from-white/[0.04] to-transparent animate-pulse" />
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="lg:col-span-2 h-40 rounded-2xl bg-white/[0.03] animate-pulse" />
        <div className="lg:col-span-3 grid grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map(i => <div key={i} className="h-[110px] rounded-2xl bg-white/[0.03] animate-pulse" />)}
        </div>
      </div>
      <div className="h-52 rounded-2xl bg-white/[0.03] animate-pulse" />
      <div className="h-72 rounded-2xl bg-white/[0.03] animate-pulse" />
    </div>
  );
}
