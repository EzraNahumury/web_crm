'use client';
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { dbGet, dbCreate, dbUpdate } from '@/lib/api-db';
import { invalidateCache } from '@/lib/cache';
import { useToast } from '@/lib/toast';
import { sha256Hex } from '@/lib/hash';
import { buildAksesorisSet, sumQtyExcludingAksesoris } from '@/lib/qty-aksesoris';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

function fmtRp(n: number) { return new Intl.NumberFormat('id-ID').format(n); }
function fmtDate(v: string | Date | null | undefined): string {
  if (!v) return '-';
  const m = String(v).match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(v);
  return `${m[3]}/${m[2]}/${m[1]}`;
}

interface DpUpload {
  paymentId: number;
  // Display label for the row (e.g. "DP Produksi #II").
  label: string;
  urutan: number;
  amount: number;
  tanggal: string;
  // Kalau row ini pakai metode Cash, upload area disembunyikan dan
  // row otomatis "lengkap" tanpa perlu bukti TF — cukup dicatat note.
  isCash: boolean;
  existingBuktiTf: string | null;
  existingBuktiTfName: string | null;
  // Local state for a fresh upload — replaces existing on save.
  file: File | null;
  buktiTf: string | null;
  buktiTfName: string;
}

export default function BuktiPembayaranPage() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [orders, setOrders] = useState<Row[]>([]);
  const [payments, setPayments] = useState<Row[]>([]);
  const [pickedOrderId, setPickedOrderId] = useState<string>('');
  const [rows, setRows] = useState<DpUpload[]>([]);
  // Keterangan yang diisi CS Order kalau order tidak punya DP sama sekali
  // (tidak DP Desain, tidak DP Produksi). Dipakai buat menjelaskan ke
  // Finance kenapa tidak ada bukti transfer.
  const [keteranganTanpaDp, setKeteranganTanpaDp] = useState('');
  const [dragOverId, setDragOverId] = useState<number | null>(null);
  const inputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  // Lightbox untuk lihat bukti full-size. null = tertutup.
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);
  // Combobox "Pilih Order" — bisa diketik untuk cari (bukan <select> statis).
  const [orderSearch, setOrderSearch] = useState('');
  const [orderOpen, setOrderOpen] = useState(false);
  const orderBoxRef = useRef<HTMLDivElement>(null);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [o, p] = await Promise.all([
        dbGet('orders').catch(() => []),
        dbGet('order_payments').catch(() => []),
      ]);
      setOrders(o);
      setPayments(p);
    } catch (e) { console.error(e); }
    setLoading(false);
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  // Bukti Pembayaran candidates:
  //   • CS_SELLING orders whose Rincian is done (status > SELLING) dan
  //     belum upload bukti (bukti_uploaded !== 1), ATAU
  //   • Order yang sudah upload bukti tapi ditolak Finance
  //     (finance_status === 'REJECTED') — perlu re-upload dengan bukti
  //     baru. Catatan Finance tampil di form supaya CS tahu alasannya.
  // Order yang MASIH punya DP Produksi tanpa bukti TF (proof belum lengkap).
  // Kasus: order sudah di-approve Finance lewat jalur "tanpa DP" / DP diisi
  // belakangan, jadi bukti_uploaded=1 tapi bukti transfernya belum ada.
  // Order begini tetap harus bisa dipilih di sini supaya CS bisa lengkapi.
  //
  // PENTING: gate ke SCALAR orders.dp_produksi > 0 (sumber kebenaran DP
  // Produksi, sama dengan logika build rows). Tanpa gate ini, order "tanpa DP
  // Produksi" (scalar 0) yang punya baris dp_produksi BASI di order_payments
  // — mis. sisa dari "DP Desain jadi DP Produksi" — akan salah muncul lagi
  // walau sudah di-approve Finance.
  const ordersNeedingProof = useMemo(() => {
    const dpScalar = new Map<number, number>();
    for (const o of orders) dpScalar.set(Number(o.id), Number(o.dp_produksi) || 0);

    // Dedupe baris dp_produksi kembar per (order, urutan) — prioritaskan yang
    // SUDAH punya bukti_tf, PERSIS seperti buildRows. Tanpa dedup ini, baris
    // duplikat KOSONG (urutan sama, sisa dari row dibuat 2x di order_payments)
    // bikin order salah dianggap "butuh bukti" walau installment-nya sudah ada
    // buktinya di baris kembarnya → order yang sudah upload+submit tetap muncul
    // lagi di list (bug BRAYEN PATANDUK dkk).
    const byKey = new Map<string, Row>();
    for (const p of payments) {
      if (String(p.tipe) !== 'dp_produksi') continue;
      const oid = Number(p.order_id);
      if ((dpScalar.get(oid) || 0) <= 0) continue; // order tanpa DP Produksi → abaikan baris basi
      const amt = Number(p.amount) || (Number(p.tunai) || 0) + (Number(p.trf) || 0);
      if (amt <= 0) continue;
      const key = `${oid}:${Number(p.urutan) || 0}`;
      const ex = byKey.get(key);
      if (!ex) { byKey.set(key, p); continue; }
      if (!ex.bukti_tf && p.bukti_tf) byKey.set(key, p);
    }

    const s = new Set<number>();
    for (const p of byKey.values()) {
      const isCash = String(p.method || '').toUpperCase() === 'CASH';
      const hasProof = p.bukti_tf && String(p.bukti_tf).trim();
      if (!isCash && !hasProof) s.add(Number(p.order_id));
    }
    return s;
  }, [payments, orders]);

  const candidateOrders = useMemo(() => {
    return orders
      .filter(o => {
        const via = String(o.created_via || '').toUpperCase();
        const st = String(o.status || '').toUpperCase();
        const bu = Number(o.bukti_uploaded);
        const fs = String(o.finance_status || '').toUpperCase();
        if (via !== 'CS_SELLING') return false;
        if (st === 'SELLING' || st === 'DONE') return false;
        if (fs === 'REJECTED') return true; // ditolak Finance → re-upload
        const needsProof = ordersNeedingProof.has(Number(o.id));
        // Belum pernah upload bukti (bu != 1) → WAJIB tampil. Ini termasuk
        // kasus normal: DP Desain baru di-approve Finance (finance_status=
        // 'APPROVED' = gate CS Order baru kebuka) tapi bukti DP Produksi / notes
        // belum diisi. JANGAN di-exclude gara-gara fs='APPROVED' — itu approval
        // DP DESAIN dari CS Selling, BUKAN approval invoice final.
        if (bu !== 1) return true;
        // Sudah pernah upload bukti (bu=1):
        // - fs='APPROVED' di sini = invoice final sudah di-approve → SELESAI,
        //   kecuali masih ada DP Produksi (scalar>0) yang belum ada bukti TF-nya.
        // - selain itu (nunggu review) → tampil hanya kalau masih kurang bukti.
        return needsProof;
      })
      .sort((a, b) => Number(b.id) - Number(a.id));
  }, [orders, ordersNeedingProof]);

  const pickedOrder = useMemo(
    () => orders.find(o => String(o.id) === pickedOrderId) || null,
    [orders, pickedOrderId]
  );

  // Filter kandidat sesuai ketikan (no order / nama customer).
  const filteredCandidates = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    if (!q) return candidateOrders;
    return candidateOrders.filter(o =>
      String(o.no_order || '').toLowerCase().includes(q) ||
      String(o.customer_nama || '').toLowerCase().includes(q)
    );
  }, [candidateOrders, orderSearch]);

  // Tutup dropdown kalau klik di luar.
  useEffect(() => {
    if (!orderOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (orderBoxRef.current && !orderBoxRef.current.contains(e.target as Node)) setOrderOpen(false);
    };
    document.addEventListener('pointerdown', onDoc);
    return () => document.removeEventListener('pointerdown', onDoc);
  }, [orderOpen]);

  function pickOrder(o: Row) {
    setPickedOrderId(String(o.id));
    setOrderSearch(`${o.no_order} · ${o.customer_nama || '-'}`);
    setOrderOpen(false);
  }
  function clearPickedOrder() {
    setPickedOrderId('');
    setOrderSearch('');
    setOrderOpen(false);
  }

  // Pre-fill keterangan tanpa DP kalau order sudah pernah di-save
  // dengan keterangan (biar CS Order bisa edit/lihat lagi).
  useEffect(() => {
    setKeteranganTanpaDp(String(pickedOrder?.bukti_notes || ''));
  }, [pickedOrder]);

  // Sync rows whenever the picker changes. Rules:
  //   • Hanya row dp_produksi yang muncul di sini — DP Desain sudah
  //     di-upload di CS Selling (repeat order pun sudah punya bukti
  //     dari cycle sebelumnya, jadi tidak perlu upload ulang).
  //   • Row dengan amount 0 di-skip.
  //   • Row dengan method='CASH' tetap muncul tapi upload disembunyikan
  //     (isCash=true) — pembayaran cash tidak butuh bukti transfer.
  useEffect(() => {
    if (!pickedOrderId) { setRows([]); return; }
    const oid = Number(pickedOrderId);
    // Sumber kebenaran DP Produksi = orders.dp_produksi (di-set saat Rincian
    // Order). Kalau 0 → order tidak punya DP Produksi, JANGAN paksa upload
    // bukti (cukup notes) — walaupun ada row dp_produksi lama yang tertinggal
    // di order_payments (pembayaran-modal sengaja tidak hapus row lama).
    const ordScalar = orders.find(o => Number(o.id) === oid);
    if ((Number(ordScalar?.dp_produksi) || 0) <= 0) { setRows([]); return; }
    const orderPays = payments
      .filter(p => Number(p.order_id) === oid);

    const relevant = orderPays.filter(p => {
      const tipe = String(p.tipe);
      const amt = Number(p.amount) || (Number(p.tunai) || 0) + (Number(p.trf) || 0);
      if (amt <= 0) return false;
      return tipe === 'dp_produksi';
    });

    relevant.sort((a, b) => (Number(a.urutan) || 0) - (Number(b.urutan) || 0));

    // Dedupe: buang baris dp_produksi kembar (urutan sama) — kadang ada row
    // duplikat tertinggal di order_payments (mis. dibuat 2x). Prioritaskan
    // row yang SUDAH punya bukti_tf; kalau sama, ambil yang pertama.
    const byUrutan = new Map<number, Row>();
    for (const p of relevant) {
      const key = Number(p.urutan) || 0;
      const ex = byUrutan.get(key);
      if (!ex) { byUrutan.set(key, p); continue; }
      if (!ex.bukti_tf && p.bukti_tf) byUrutan.set(key, p);
    }
    const deduped = Array.from(byUrutan.values())
      .sort((a, b) => (Number(a.urutan) || 0) - (Number(b.urutan) || 0));

    // Roman numeral untuk penamaan DP Produksi #II/#III/dst (row I di
    // schedule konseptual adalah DP Desain, sudah dihandle di CS Selling).
    const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
    setRows(
      deduped.map(p => {
        const idxProduksi = Number(p.urutan) || 0;
        const label = `DP Produksi #${roman[idxProduksi + 1] || String(idxProduksi + 2)}`;
        const isCash = String(p.method || '').toUpperCase() === 'CASH';
        return {
          paymentId: Number(p.id),
          label,
          urutan: idxProduksi,
          amount: Number(p.amount) || (Number(p.tunai) || 0) + (Number(p.trf) || 0),
          tanggal: String(p.tanggal || '').slice(0, 10),
          isCash,
          existingBuktiTf: p.bukti_tf ? String(p.bukti_tf) : null,
          existingBuktiTfName: p.bukti_tf_name ? String(p.bukti_tf_name) : null,
          file: null,
          buktiTf: null,
          buktiTfName: '',
        };
      })
    );
  }, [pickedOrderId, payments, orders]);

  function updateRow(paymentId: number, patch: Partial<DpUpload>) {
    setRows(rs => rs.map(r => r.paymentId === paymentId ? { ...r, ...patch } : r));
  }

  async function handleFile(paymentId: number, f: File) {
    // Reject anything that isn't a real payment proof (image / PDF).
    // Drag-drop from WhatsApp Desktop sometimes drops the message
    // metadata as text/plain — this guard keeps that out.
    if (!(f.type.startsWith('image/') || f.type === 'application/pdf')) {
      toast.error('Tipe File Tidak Didukung', 'Hanya gambar (PNG/JPG) atau PDF yang bisa diupload sebagai bukti TF.');
      return;
    }
    if (f.size > 50 * 1024 * 1024) {
      toast.error('File Terlalu Besar', 'Ukuran maksimal 50 MB. Kompres foto TF-nya dulu.');
      return;
    }
    // Upload immediately so we already have a URL by the time user
    // clicks Simpan. On failure, fall back to a base64 data URI so
    // the flow still works.
    try {
      const fd = new FormData();
      fd.append('file', f);
      const res = await fetch('/api/upload', { method: 'POST', body: fd });
      const j = await res.json();
      if (res.ok && j?.url) {
        updateRow(paymentId, { file: f, buktiTf: String(j.url), buktiTfName: String(j.originalName || f.name) });
        return;
      }
      throw new Error(j?.error || 'Upload gagal');
    } catch (err) {
      console.warn('filesystem upload failed, using base64:', err);
      const reader = new FileReader();
      reader.onload = () => {
        updateRow(paymentId, { file: f, buktiTf: String(reader.result || ''), buktiTfName: f.name });
      };
      reader.readAsDataURL(f);
    }
  }

  function onFileChange(paymentId: number, e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) handleFile(paymentId, f);
  }

  function clearFile(paymentId: number) {
    updateRow(paymentId, { file: null, buktiTf: null, buktiTfName: '' });
    const ref = inputRefs.current[paymentId];
    if (ref) ref.value = '';
  }

  // Row cash otomatis "lengkap" — tidak butuh bukti TF.
  const filledCount = rows.filter(r => r.isCash || r.buktiTf || r.existingBuktiTf).length;
  const hasDp = rows.length > 0;
  const canSaveDp = pickedOrder && hasDp && filledCount === rows.length;
  // Order tanpa DP: cukup isi keterangan (min 3 huruf) supaya Finance
  // tahu konteks pembayaran.
  const canSaveTanpaDp = pickedOrder && !hasDp && keteranganTanpaDp.trim().length >= 3;
  const canSave = canSaveDp || canSaveTanpaDp;

  async function handleSave() {
    if (!pickedOrder) return;
    if (!canSave) {
      if (!hasDp) {
        toast.warning('Keterangan Wajib Diisi', 'Isi keterangan minimal 3 huruf untuk order tanpa DP.');
      } else {
        toast.warning('Bukti Belum Lengkap', 'Semua DP Produksi harus punya bukti TF sebelum kirim ke Finance.');
      }
      return;
    }
    setSaving(true);
    try {
      // Persist each row's bukti_tf into order_payments if it changed.
      for (const r of rows) {
        if (!r.buktiTf) continue; // no new upload, keep existing
        try {
          await dbUpdate('order_payments', r.paymentId, {
            bukti_tf: r.buktiTf,
            bukti_tf_name: r.buktiTfName || null,
          });
        } catch (err) {
          console.warn('bukti_tf update failed for payment', r.paymentId, err);
        }
      }

      // Flip bukti_uploaded=1 + reset finance_status so Approval Finance
      // gets the order into its Menunggu tab for full-invoice review.
      // KECUALI order yang sudah APPROVED (kasus melengkapi bukti belakangan):
      // pertahankan APPROVED supaya tidak dilempar balik ke antrian Finance.
      // Legacy DB without bukti_uploaded column: fall back gracefully.
      const buktiNotesFinal = !hasDp ? keteranganTanpaDp.trim() : null;
      const wasApproved = String(pickedOrder.finance_status || '').toUpperCase() === 'APPROVED';
      const financeStatusAfter = wasApproved ? 'APPROVED' : null;
      const financeNotesAfter = wasApproved ? (pickedOrder.finance_notes ?? null) : null;
      // Tanggal upload bukti DP Produksi (WIB) — dipakai sebagai "DP Produksi
      // Diterima" di tracker Merchandiser. Hanya diisi saat bukti memang berisi
      // DP produksi (hasDp) dan belum pernah terisi, supaya tetap tanggal upload
      // pertama walau CS melengkapi bukti belakangan.
      const dpBuktiTgl = hasDp && !String(pickedOrder.dp_produksi_bukti_at || '')
        ? new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' })
        : null;
      try {
        await dbUpdate('orders', Number(pickedOrder.id), {
          bukti_uploaded: 1,
          bukti_notes: buktiNotesFinal,
          finance_status: financeStatusAfter,
          finance_notes: financeNotesAfter,
          ...(dpBuktiTgl ? { dp_produksi_bukti_at: dpBuktiTgl } : {}),
        });
      } catch (err) {
        console.warn('orders update with bukti_uploaded/bukti_notes failed, retrying:', err);
        try {
          await dbUpdate('orders', Number(pickedOrder.id), {
            bukti_uploaded: 1,
            finance_status: financeStatusAfter,
            finance_notes: financeNotesAfter,
          });
        } catch {
          try {
            await dbUpdate('orders', Number(pickedOrder.id), {
              finance_status: financeStatusAfter,
              finance_notes: financeNotesAfter,
            });
            toast.warning('Kolom bukti_uploaded / bukti_notes Belum Ada',
              'Jalankan /api/admin/run-migrations lalu ulangi simpan.');
          } catch {}
        }
      }

      // Auto-create WO (placeholder, wo_confirmed=0) supaya order langsung
      // muncul di Produksi → Waiting List sebagai read-only. Gate Waiting
      // List → Approval Design tetap dijaga oleh finance_status='APPROVED',
      // jadi row tidak bisa maju sampai Finance verify. Gate Proofing →
      // Approval WO dijaga oleh wo_confirmed=1 supaya admin wajib buka
      // menu Work Orders dan detail WO-nya dulu sebelum proses lanjut.
      try {
        const orderId = Number(pickedOrder.id);
        const allWos = await dbGet('work_orders');
        const existingWo = (allWos as Row[]).find(w => Number(w.order_id) === orderId);
        if (!existingWo) {
          const now = new Date();
          const prefix = `WO${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
          const suffixRe = new RegExp(`^${prefix}-(\\d+)$`);
          const maxNum = (allWos as Row[]).reduce((max: number, w: Row) => {
            const m = String(w.no_wo || '').match(suffixRe);
            return m ? Math.max(max, parseInt(m[1], 10)) : max;
          }, 0);
          const noWo = `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;
          const trackingHash = await sha256Hex(noWo);

          const stagesRaw = await dbGet('production_stages');
          const sortedStages = (stagesRaw as Row[])
            .filter(s => s.active === undefined || s.active === 1 || s.active === true)
            .sort((a, b) => (Number(a.urutan) || 0) - (Number(b.urutan) || 0));
          const firstStageId = sortedStages[0]?.id;

          const orderItems = await dbGet('order_items').catch(() => []);
          const rowsForOrder = (orderItems as Row[]).filter(it => Number(it.order_id) === orderId);
          const paketNames = rowsForOrder.map(it => String(it.paket_nama || '')).filter(Boolean).join(', ') || '-';
          // Filter aksesoris waktu hitung totalQty untuk work_orders.jumlah
          // (lihat lib/qty-aksesoris.ts).
          const barangCsAll = await dbGet('barang_cs').catch(() => []);
          const aksesorisSet = buildAksesorisSet(barangCsAll as Row[]);
          const totalQty = sumQtyExcludingAksesoris(rowsForOrder, aksesorisSet);
          // work_orders.deadline NOT NULL di base schema. Kasih placeholder
          // +7 hari; admin nanti overwrite via menu Work Orders sesuai
          // jadwal produksi sebenarnya.
          const woDeadline = (() => {
            const d = new Date(); d.setDate(d.getDate() + 7);
            return d.toISOString().split('T')[0];
          })();

          const woId = await dbCreate('work_orders', {
            no_wo: noWo,
            tracking_hash: trackingHash,
            order_id: orderId,
            customer_nama: String(pickedOrder.customer_nama || '').trim(),
            paket: paketNames,
            bahan: '-',
            jumlah: totalQty,
            deadline: woDeadline,
            keterangan: String(pickedOrder.keterangan || ''),
            status: 'PROSES_PRODUKSI',
            current_stage_id: firstStageId,
            // wo_confirmed=0: WO cuma placeholder — Admin harus detail via
            // menu Work Orders sebelum row Proofing bisa lanjut ke Approval WO.
            wo_confirmed: 0,
          });

          for (const stage of sortedStages) {
            try {
              await dbCreate('wo_progress', {
                work_order_id: woId,
                stage_id: stage.id,
                status: stage.id === firstStageId ? 'TERSEDIA' : 'BELUM',
              });
            } catch {}
          }

          try {
            await dbUpdate('orders', orderId, {
              tracking_link: `/tracking/${trackingHash}`,
            });
          } catch {}
        }
      } catch (err) {
        console.warn('auto-create WO from Bukti Pembayaran failed:', err);
        toast.warning('WO Belum Terbentuk',
          'Order tersimpan tapi WO otomatis belum terbentuk. Buat manual dari menu Work Orders.');
      }

      invalidateCache('wp_orders', 'wp_dashboard');
      toast.success('Bukti Pembayaran Tersimpan',
        `${pickedOrder.no_order} diteruskan ke Approval Finance untuk review invoice.`);
      setPickedOrderId('');
      setOrderSearch('');
      await fetchAll();
    } catch (e) {
      toast.error('Gagal Menyimpan', String(e));
    }
    setSaving(false);
  }

  const inputCls = 'w-full bg-[#0d1117] border border-white/10 text-white text-sm focus:outline-none focus:border-blue-500/40 rounded-lg px-3 py-2';

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      {/* Hero header */}
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-br from-amber-500/[0.14] via-orange-500/[0.06] to-transparent p-5 sm:p-6">
        <div aria-hidden className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-amber-500/10 blur-3xl pointer-events-none" />
        <div className="relative flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-amber-500/25 to-amber-500/5 border border-amber-500/25 grid place-items-center shrink-0">
            <svg className="w-5 h-5 text-amber-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 8.25H7.5a2.25 2.25 0 00-2.25 2.25v9a2.25 2.25 0 002.25 2.25h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25H15m0-3l-3-3m0 0l-3 3m3-3V15" />
            </svg>
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">Bukti Pembayaran</h1>
            <p className="text-[13px] text-slate-300 mt-0.5 max-w-2xl">
              Upload bukti transfer untuk tiap DP Produksi. Setelah lengkap, order diteruskan ke Approval Finance untuk review invoice.
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-2xl bg-[#111827] border border-white/[0.06] p-5 space-y-4">
        <div>
          <label className="block text-sm font-medium text-white mb-1.5">
            Pilih Order <span className="text-rose-400">*</span>
          </label>
          <div ref={orderBoxRef} className="relative">
            <input
              type="text"
              value={orderSearch}
              onChange={e => { setOrderSearch(e.target.value); setOrderOpen(true); }}
              onFocus={() => setOrderOpen(true)}
              onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); if (filteredCandidates[0]) pickOrder(filteredCandidates[0]); }
                else if (e.key === 'Escape') setOrderOpen(false);
              }}
              placeholder="Ketik no order / nama customer…"
              disabled={loading}
              autoComplete="off"
              className={`${inputCls} pr-9`}
            />
            {pickedOrderId ? (
              <button type="button" onClick={clearPickedOrder} title="Hapus pilihan"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white p-1">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            ) : (
              <svg className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
            )}
            {orderOpen && !loading && (
              <div className="absolute z-30 mt-1 w-full max-h-72 overflow-y-auto bg-[#0d1117] border border-white/10 rounded-lg shadow-xl">
                {filteredCandidates.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs text-slate-500">Tidak ada order cocok</div>
                ) : filteredCandidates.map(o => (
                  <button key={o.id} type="button" onClick={() => pickOrder(o)}
                    className={`w-full text-left px-3 py-2 text-sm transition-colors ${String(o.id) === pickedOrderId ? 'bg-blue-600/20 text-blue-300' : 'text-slate-300 hover:bg-white/[0.04]'}`}>
                    {o.no_order} · {o.customer_nama || '-'}
                  </button>
                ))}
              </div>
            )}
          </div>
          {!loading && candidateOrders.length === 0 && (
            <p className="text-[11px] text-slate-500 mt-1.5">
              Tidak ada order yang menunggu upload bukti. Order muncul di sini setelah CS Order menyimpan Rincian Order dan sebelum Finance approve invoice.
            </p>
          )}
        </div>

        {pickedOrder && (
          <div className="text-[11px] text-slate-500 border border-white/[0.06] bg-white/[0.02] rounded-lg p-3 flex flex-wrap gap-x-6 gap-y-1">
            <span>Customer: <strong className="text-slate-300">{pickedOrder.customer_nama}</strong></span>
            <span>No HP: <strong className="text-slate-300">{pickedOrder.customer_phone || '-'}</strong></span>
            <span>Tgl Order: <strong className="text-slate-300">{fmtDate(pickedOrder.tanggal_order)}</strong></span>
          </div>
        )}

        {pickedOrder && String(pickedOrder.finance_status || '').toUpperCase() === 'REJECTED' && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/[0.08] p-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-rose-500/20 border border-rose-500/40 grid place-items-center shrink-0">
                <svg className="w-5 h-5 text-rose-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
                </svg>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-rose-300 mb-1">Catatan Finance</p>
                <p className="text-sm text-white whitespace-pre-wrap">{String(pickedOrder.finance_notes || '(Tidak ada catatan)').trim()}</p>
                {pickedOrder.finance_approved_by && (
                  <p className="text-[11px] text-rose-300/70 mt-2">
                    Ditolak oleh <strong className="text-rose-200">{String(pickedOrder.finance_approved_by)}</strong>
                    {pickedOrder.finance_approved_at && (
                      <> pada {new Date(String(pickedOrder.finance_approved_at)).toLocaleString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</>
                    )}
                  </p>
                )}
                <p className="text-[11px] text-slate-400 mt-2">Upload bukti baru + simpan untuk kirim ulang ke Approval Finance.</p>
              </div>
            </div>
          </div>
        )}
      </div>

      {pickedOrder && rows.length === 0 && (
        <div className="rounded-xl bg-[#111827] border border-white/[0.06] p-5 space-y-4">
          <div className="flex items-start gap-3 rounded-lg bg-amber-500/[0.06] border border-amber-500/25 p-3">
            <svg className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
            </svg>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-amber-200">Order Tanpa DP Produksi</p>
              <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">
                Order ini tidak ada nominal DP Produksi, jadi tidak perlu upload bukti transfer.
                Cukup isi keterangan di bawah untuk menjelaskan konteksnya (mis. langsung naik produksi,
                pembayaran full cash, customer VIP, dll) supaya Finance bisa langsung approve invoice.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-white mb-1.5">
              Keterangan <span className="text-rose-400">*</span>
            </label>
            <textarea
              value={keteranganTanpaDp}
              onChange={e => setKeteranganTanpaDp(e.target.value)}
              rows={5}
              placeholder="Contoh: Pembayaran full cash di tempat, tidak melalui transfer. Customer akan bayar setelah barang dikirim, dsb."
              className="w-full bg-[#0d1117] border border-white/10 text-white placeholder-slate-500 rounded-lg px-4 py-3 text-sm focus:outline-none focus:border-blue-500/40 resize-none"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Keterangan wajib diisi minimal 3 huruf. Finance akan lihat catatan ini di modal review.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button onClick={clearPickedOrder} disabled={saving}
              className="text-sm font-medium text-slate-400 hover:text-white px-4 py-2 rounded-lg transition-colors disabled:opacity-50">
              Batal
            </button>
            <button onClick={handleSave} disabled={!canSave || saving}
              className="text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 px-5 py-2 rounded-lg transition-colors disabled:opacity-40">
              {saving ? 'Menyimpan...' : 'Simpan & Kirim ke Finance'}
            </button>
          </div>
        </div>
      )}

      {pickedOrder && rows.length > 0 && (
        <div className="rounded-xl bg-[#111827] border border-white/[0.06] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">
              Upload Bukti DP Produksi ({filledCount}/{rows.length})
            </h2>
            <span className="text-[11px] text-slate-500">
              DP Desain sudah di-upload di CS Selling, jadi tidak perlu di sini.
            </span>
          </div>

          <div className="space-y-3">
            {rows.map((r) => {
              const activeBukti = r.buktiTf || r.existingBuktiTf;
              const activeName = r.buktiTfName || r.existingBuktiTfName || 'bukti.tf';
              const isDragging = dragOverId === r.paymentId;
              return (
                <div key={r.paymentId} className="border border-white/10 rounded-lg p-4 bg-[#0d1117]">
                  <div className="flex items-start justify-between gap-4 mb-3">
                    <div>
                      <div className="text-sm font-semibold text-white">
                        {r.label}
                        {r.isCash && (
                          <span className="ml-2 text-[10px] font-medium px-2 py-0.5 rounded-full border border-amber-500/30 text-amber-300 bg-amber-500/10">
                            Cash
                          </span>
                        )}
                        {!r.isCash && r.existingBuktiTf && !r.buktiTf && (
                          <span className="ml-2 text-[10px] font-medium px-2 py-0.5 rounded-full border border-emerald-500/30 text-emerald-300 bg-emerald-500/10">
                            Bukti sudah ada
                          </span>
                        )}
                        {!r.isCash && r.buktiTf && (
                          <span className="ml-2 text-[10px] font-medium px-2 py-0.5 rounded-full border border-blue-500/30 text-blue-300 bg-blue-500/10">
                            Baru diupload
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {r.tanggal ? fmtDate(r.tanggal) : 'Tanggal belum diset'} · Nominal Rp {fmtRp(r.amount)}
                      </div>
                    </div>
                    {!r.isCash && activeBukti && (
                      <button
                        onClick={() => clearFile(r.paymentId)}
                        className="text-xs text-slate-500 hover:text-rose-400 shrink-0"
                      >
                        Ganti
                      </button>
                    )}
                  </div>

                  {r.isCash ? (
                    <div className="border-2 border-dashed border-amber-500/30 rounded-lg py-6 px-4 text-center bg-amber-500/5">
                      <div className="text-sm text-amber-200 font-medium">Pembayaran CASH</div>
                      <div className="text-[11px] text-amber-400/70 mt-1">Bukti transfer tidak diperlukan — cukup dicatat sebagai pembayaran tunai.</div>
                    </div>
                  ) : !activeBukti ? (
                    <label
                      onDragEnter={(e) => { e.preventDefault(); setDragOverId(r.paymentId); }}
                      onDragOver={(e) => { e.preventDefault(); setDragOverId(r.paymentId); }}
                      onDragLeave={(e) => {
                        // Only clear when the pointer actually leaves the label,
                        // not when it hops between child nodes.
                        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                        setDragOverId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragOverId(null);
                        const f = e.dataTransfer.files?.[0];
                        if (f) handleFile(r.paymentId, f);
                      }}
                      className={`flex flex-col items-center justify-center gap-2 border-2 border-dashed rounded-lg py-6 cursor-pointer transition-colors ${
                        isDragging
                          ? 'border-blue-500/60 bg-blue-500/10'
                          : 'border-white/10 hover:border-blue-500/40 hover:bg-white/[0.02]'
                      }`}
                    >
                      <svg className={`w-6 h-6 ${isDragging ? 'text-blue-400' : 'text-slate-500'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                      </svg>
                      <span className={`text-xs ${isDragging ? 'text-blue-300' : 'text-slate-400'}`}>
                        {isDragging ? 'Lepaskan file di sini' : 'Klik atau drop file untuk upload'}
                      </span>
                      <span className="text-[10px] text-slate-500">PNG, JPG, PDF · max 50 MB · drag dari WhatsApp / folder OK</span>
                      <input
                        ref={el => { inputRefs.current[r.paymentId] = el; }}
                        type="file"
                        accept="image/*,application/pdf"
                        className="hidden"
                        onChange={(e) => onFileChange(r.paymentId, e)}
                      />
                    </label>
                  ) : (
                    <label
                      onDragEnter={(e) => { e.preventDefault(); setDragOverId(r.paymentId); }}
                      onDragOver={(e) => { e.preventDefault(); setDragOverId(r.paymentId); }}
                      onDragLeave={(e) => {
                        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                        setDragOverId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragOverId(null);
                        const f = e.dataTransfer.files?.[0];
                        if (f) handleFile(r.paymentId, f);
                      }}
                      className={`block space-y-2 border-2 border-dashed rounded-lg p-3 cursor-pointer transition-colors ${
                        isDragging
                          ? 'border-blue-500/60 bg-blue-500/10'
                          : 'border-transparent hover:border-white/15 hover:bg-white/[0.02]'
                      }`}
                    >
                      <input
                        ref={el => { inputRefs.current[r.paymentId] = el; }}
                        type="file"
                        accept="image/*,application/pdf"
                        className="hidden"
                        onChange={(e) => onFileChange(r.paymentId, e)}
                      />
                      <div className="flex items-center gap-2">
                        <svg className="w-4 h-4 text-emerald-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span className="text-xs text-slate-300 truncate">{activeName}</span>
                        <span className={`ml-auto text-[10px] shrink-0 ${isDragging ? 'text-blue-300' : 'text-slate-500'}`}>
                          {isDragging ? 'Lepas untuk ganti' : 'Klik atau drop file baru untuk ganti'}
                        </span>
                      </div>
                      {(activeBukti.startsWith('data:image')
                        || /\.(png|jpe?g|gif|webp)$/i.test(activeName)
                        || activeBukti.startsWith('/api/files/')) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setLightbox({ url: activeBukti, name: activeName });
                          }}
                          title="Klik untuk lihat gambar full-size"
                          className="block group relative"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={activeBukti} alt="Bukti TF" className="max-h-40 rounded border border-white/10 group-hover:border-white/30 transition-colors" />
                          <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity rounded flex items-center justify-center text-white text-xs font-medium">
                            <svg className="w-5 h-5 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                              <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                            </svg>
                            Lihat
                          </span>
                        </button>
                      )}
                    </label>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button onClick={clearPickedOrder} disabled={saving}
              className="text-sm font-medium text-slate-400 hover:text-white px-4 py-2 rounded-lg transition-colors disabled:opacity-50">
              Batal
            </button>
            <button onClick={handleSave} disabled={!canSave || saving}
              className="text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 px-5 py-2 rounded-lg transition-colors disabled:opacity-40">
              {saving ? 'Menyimpan...' : 'Simpan & Kirim ke Finance'}
            </button>
          </div>
        </div>
      )}

      {lightbox && (
        <div
          className="fixed inset-0 z-[200] bg-black/85 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setLightbox(null)}
        >
          <button
            type="button"
            onClick={() => setLightbox(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white grid place-items-center transition-colors z-10"
            aria-label="Tutup"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
          <a
            href={lightbox.url}
            download={lightbox.name}
            onClick={(e) => e.stopPropagation()}
            className="absolute top-4 left-4 text-xs font-medium text-white bg-white/10 hover:bg-white/20 px-3 py-2 rounded-lg transition-colors flex items-center gap-2 z-10"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
            </svg>
            Download
          </a>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightbox.url}
            alt={lightbox.name}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
