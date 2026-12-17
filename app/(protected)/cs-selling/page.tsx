'use client';
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { dbGet, dbCreate, dbUpdate, dbDelete } from '@/lib/api-db';
import { invalidateCache } from '@/lib/cache';
import { useToast } from '@/lib/toast';
import { Pagination, paginate } from '@/lib/pagination';
import { fetchWilayah, type Wilayah, type WilayahLevel } from '@/lib/wilayah';
import ProspekSelect from '@/components/ProspekSelect';
import { normPhone, type Temperatur } from '@/lib/customer-tag';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

function useWilayah(level: WilayahLevel, parentId?: string) {
  const [data, setData] = useState<Wilayah[]>([]);
  useEffect(() => {
    let cancelled = false;
    if (level === 'provinces' || parentId) {
      fetchWilayah(level, parentId).then(d => { if (!cancelled) setData(d); });
    } else {
      setData([]);
    }
    return () => { cancelled = true; };
  }, [level, parentId]);
  return { data };
}

function fmtRp(n: number) { return new Intl.NumberFormat('id-ID').format(n); }
function parseRp(s: string): number { return parseInt(s.replace(/\D/g, ''), 10) || 0; }
function fmtDate(v: string | Date | null | undefined): string {
  if (!v) return '-';
  const m = String(v).match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return '-';
}

// Fallback bank list dipakai kalau master `bank` belum siap (migration
// 035 belum landing di lingkungan lama). Sekali migration jalan, dropdown
// baca dari DB dan admin bisa CRUD sendiri via Master → Bank.
const BANK_OPTIONS_FALLBACK = ['BRI', 'BCA', 'BNI', 'MANDIRI', 'DANA', 'WISE', 'FLIP', 'F-BANK', 'SHOOPE PAY', 'GOPAY'];
const METHOD_OPTIONS = ['TF', 'QRIS', 'CASH', 'DLL'];

interface Option { value: string; label: string; sublabel?: string }

function SearchableSelect({
  value, options, placeholder = 'Pilih...', disabled, onChange, maxHeight = 240,
}: {
  value: string; options: Option[]; placeholder?: string; disabled?: boolean;
  onChange: (v: string) => void; maxHeight?: number;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedLabel = useMemo(
    () => options.find(o => o.value === value)?.label ?? '',
    [options, value]
  );
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter(o => o.label.toLowerCase().includes(q) || (o.sublabel || '').toLowerCase().includes(q));
  }, [options, search]);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) { setOpen(false); setSearch(''); }
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);
  useEffect(() => { if (open && inputRef.current) inputRef.current.focus(); }, [open]);

  const triggerCls = `w-full bg-[#0d1117] border border-white/10 text-white text-left focus:border-blue-500/50 focus:outline-none rounded-lg px-4 py-2.5 text-sm transition-colors cursor-pointer flex items-center justify-between gap-2 ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`;

  return (
    <div ref={wrapRef} className="relative">
      <button type="button" onClick={() => !disabled && setOpen(o => !o)} className={triggerCls} disabled={disabled}>
        <span className={selectedLabel ? 'text-white' : 'text-slate-500'}>{selectedLabel || placeholder}</span>
        <svg className={`w-4 h-4 text-slate-500 transition-transform shrink-0 ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && (
        <div className="absolute z-30 mt-1 w-full bg-[#0d1117] border border-white/10 rounded-lg shadow-xl overflow-hidden">
          <div className="p-2 border-b border-white/10">
            <input ref={inputRef} type="text" value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Cari..."
              className="w-full bg-[#0a0e17] border border-white/10 rounded px-3 py-1.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500/50" />
          </div>
          <div style={{ maxHeight }} className="overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-slate-500">Tidak ada hasil</div>
            ) : filtered.map(o => (
              <button key={o.value} type="button"
                onClick={() => { onChange(o.value); setOpen(false); setSearch(''); }}
                className={`w-full text-left px-3 py-2 text-sm transition-colors ${o.value === value ? 'bg-blue-600/20 text-blue-300' : 'text-slate-300 hover:bg-white/[0.04]'}`}>
                <div>{o.label}</div>
                {o.sublabel && <div className="text-[11px] text-slate-500 truncate">{o.sublabel}</div>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────── DRAWER ───────────────────────────

function CsSellingDrawer({ open, onClose, onSaved, customers, leads, resellers, editOrder, editPayments }: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  customers: Row[];
  leads: Row[];
  // Reseller list dari DB terpisah — di-merge ke customer dropdown
  // supaya CS Selling bisa search + pick reseller langsung.
  resellers: Row[];
  // When present, drawer runs in edit mode — pre-fills fields and
  // saves via UPDATE instead of INSERT.
  editOrder?: Row | null;
  editPayments?: Row[];
}) {
  const toast = useToast();
  const [saving, setSaving] = useState(false);

  const [customer, setCustomer] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [alamat, setAlamat] = useState('');
  const [provId, setProvId] = useState('');
  const [provinsi, setProvinsi] = useState('');
  const [kabId, setKabId] = useState('');
  const [kabupaten, setKabupaten] = useState('');
  const [kecId, setKecId] = useState('');
  const [kecamatan, setKecamatan] = useState('');
  // Customer luar negeri: dropdown wilayah Indonesia tidak berlaku. Saat ON,
  // provinsi dikunci ke "Luar Negeri" dan kabupaten jadi input bebas (negara/
  // kota) — tetap wajib diisi, tapi bisa diisi alamat internasional.
  const [luarNegeri, setLuarNegeri] = useState(false);
  const [noHp, setNoHp] = useState('');
  const [leadId, setLeadId] = useState('');
  const [namaTim, setNamaTim] = useState('');

  const [dpAmount, setDpAmount] = useState(0);
  const [dpBank, setDpBank] = useState('');
  const [dpMethod, setDpMethod] = useState('');
  const [dpMethodOther, setDpMethodOther] = useState('');
  const [bankList, setBankList] = useState<Row[]>([]);

  const [buktiTf, setBuktiTf] = useState<string | null>(null);
  const [buktiTfName, setBuktiTfName] = useState('');
  const [keterangan, setKeterangan] = useState('');
  // Pilihan Layanan — mirrors the legacy create drawer:
  //   Reguler  → no extra field
  //   Express  → wajib pilih Durasi Express
  //   Prioritas → wajib pilih Deadline Lock (tanggal)
  const [pilihanLayanan, setPilihanLayanan] = useState('');
  const [expressDurasi, setExpressDurasi] = useState('');
  const [deadlineLock, setDeadlineLock] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data: provinces } = useWilayah('provinces');
  const { data: regencies } = useWilayah('regencies', provId);
  const { data: districts } = useWilayah('districts', kabId);

  // Marker snapshot reseller — kalau user pick reseller dari dropdown,
  // simpan di sini supaya save handler tulis ke orders.reseller_*.
  const [pickedReseller, setPickedReseller] = useState<{ id: string; nama: string; kota: string } | null>(null);

  // Helper pick reseller field (case-insensitive full map).
  function pickReselField(row: Row, keys: string[]): string {
    const map: Record<string, unknown> = {};
    for (const k of Object.keys(row)) map[k.toLowerCase()] = row[k];
    for (const k of keys) {
      const v = map[k.toLowerCase()];
      if (v != null && String(v).trim()) return String(v).trim();
    }
    return '';
  }

  // Merge customer options: customer local + reseller. Reseller
  // di-prefix value "res:{id}" supaya bisa dibedakan dari customer
  // local biasa saat handleCustomerPick jalan.
  const customerOptions: Option[] = useMemo(() => {
    const custOpts: Option[] = customers.map(c => ({
      value: String(c.id), label: String(c.nama || ''),
      sublabel: [c.no_hp, c.kabupaten_kota].filter(Boolean).join(' · '),
    }));
    const resOpts: Option[] = resellers.map(r => {
      const nama = pickReselField(r, ['full_name', 'nama', 'name']);
      const wa = pickReselField(r, ['wa_number', 'whatsapp', 'no_hp', 'no_wa', 'phone']);
      const kota = pickReselField(r, ['city', 'kota']);
      const id = String(r.id ?? '');
      return {
        value: `res:${id}`,
        label: `${nama} [RESELLER]`,
        sublabel: [wa, kota].filter(Boolean).join(' · '),
      };
    }).filter(o => o.label && o.label !== ' [RESELLER]');
    return [...custOpts, ...resOpts];
  }, [customers, resellers]);
  const leadOptions: Option[] = useMemo(
    () => leads.map(l => ({ value: String(l.id), label: String(l.nama || '') })),
    [leads]
  );

  function handleCustomerPick(v: string) {
    // Reseller value prefixed dengan "res:{id}" — detect + fetch dari
    // resellers list, snapshot ke pickedReseller.
    if (v.startsWith('res:')) {
      const rid = v.slice(4);
      const r = resellers.find(x => String(x.id ?? '') === rid);
      if (r) {
        const nama = pickReselField(r, ['full_name', 'nama', 'name']);
        const wa = pickReselField(r, ['wa_number', 'whatsapp', 'no_hp', 'no_wa', 'phone']);
        const kota = pickReselField(r, ['city', 'kota']);
        const alamat = pickReselField(r, ['address', 'alamat_lengkap', 'alamat']);
        const provinsi = pickReselField(r, ['province', 'provinsi']);
        // Kosongkan customerId supaya save handler bikin customer local
        // baru (auto-register) dari data reseller.
        setCustomerId('');
        setCustomer(nama);
        setNoHp(wa);
        setAlamat(alamat);
        setProvinsi(provinsi);
        setKabupaten(kota);
        setPickedReseller({ id: rid, nama, kota });
      }
      return;
    }
    setCustomerId(v);
    const c = customers.find(x => String(x.id) === v);
    if (c) {
      setCustomer(String(c.nama || ''));
      setNoHp(String(c.no_hp || ''));
      setAlamat(String(c.alamat_lengkap || ''));
      setProvinsi(String(c.provinsi || ''));
      setKabupaten(String(c.kabupaten_kota || ''));
      setKecamatan(String(c.kecamatan || ''));
      setPickedReseller(null);
    }
  }

  // Prefill on open when editing an existing order. Runs on every
  // (open + editOrder id) change so switching between edits reloads
  // the form. We rely on the caller passing latest editPayments too.
  // When switching from an edit back to a fresh create, reset state
  // so we don't leak the previous edit's values.
  // Fetch master bank tiap kali drawer dibuka supaya perubahan dari
  // Master → Bank langsung kepakai tanpa reload page. Fallback ke
  // BANK_OPTIONS_FALLBACK kalau tabel belum ada / kosong.
  useEffect(() => {
    if (!open) return;
    dbGet('bank')
      .then(rows => setBankList(Array.isArray(rows) ? rows : []))
      .catch(() => setBankList([]));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (!editOrder) { reset(); return; }
    const o = editOrder;
    setCustomer(String(o.customer_nama || ''));
    setCustomerId(o.customer_id ? String(o.customer_id) : '');
    setAlamat(String(o.customer_alamat || ''));
    setProvinsi(String(o.customer_provinsi || ''));
    setKabupaten(String(o.customer_kabupaten || ''));
    setKecamatan(String(o.customer_kecamatan || ''));
    // Order luar negeri disimpan dengan provinsi = "Luar Negeri" (deterministik).
    setLuarNegeri(String(o.customer_provinsi || '').trim().toLowerCase() === 'luar negeri');
    setNoHp(String(o.customer_phone || ''));
    setLeadId(o.lead_id ? String(o.lead_id) : '');
    setNamaTim(String(o.nama_tim || ''));
    setKeterangan(String(o.keterangan || ''));
    // NB (keterangan) bisa diubah di Rincian Order (pembayaran-modal) SETELAH
    // daftar CS Selling di-cache, jadi `editOrder` bisa basi. Ambil keterangan
    // TERBARU dari DB supaya simpan edit (mis. ganti alamat) TIDAK menimpa NB
    // custom dengan nilai lama/kosong (bug: ubah alamat → NB balik ke template).
    (async () => {
      try {
        const fresh = await dbGet('orders', undefined, { id: Number(o.id) });
        const fk = (fresh as Array<{ keterangan?: unknown }>)[0]?.keterangan;
        if (fk !== undefined) setKeterangan(String(fk ?? ''));
      } catch { /* biarkan nilai dari daftar */ }
    })();
    // Decode pilihan_paket. Reguler/Prioritas are stored plain;
    // Express is "Express - <durasi>".
    const raw = String(o.pilihan_paket || '');
    if (raw.startsWith('Express')) {
      setPilihanLayanan('Express');
      const parts = raw.split(' - ');
      setExpressDurasi(parts[1] || '');
    } else if (raw === 'Prioritas') {
      setPilihanLayanan('Prioritas');
      setDeadlineLock(String(o.deadline_lock || '').slice(0, 10));
    } else if (raw === 'Reguler') {
      setPilihanLayanan('Reguler');
    } else {
      setPilihanLayanan('');
    }
    const dpDesain = (editPayments || []).find(p => String(p.tipe) === 'dp_desain');
    if (dpDesain) {
      setDpAmount(Number(dpDesain.amount) || 0);
      setDpBank(String(dpDesain.bank_name || ''));
      setDpMethod(String(dpDesain.method || ''));
      setDpMethodOther(String(dpDesain.method_other || ''));
      setBuktiTf(dpDesain.bukti_tf ? String(dpDesain.bukti_tf) : null);
      setBuktiTfName(String(dpDesain.bukti_tf_name || ''));
    } else {
      setDpAmount(Number(o.dp_desain) || 0);
    }
  }, [open, editOrder, editPayments]);

  // Wilayah dropdowns key on internal IDs (from the wilayah API), but the
  // saved order only carries the display names. On edit-mode open, derive
  // each ID from the loaded list by matching the stored name so the
  // SearchableSelect renders the current selection (and the child levels
  // can cascade). Runs whenever the API list finishes loading.
  // Cocokkan nama tersimpan ke daftar API secara CASE-INSENSITIVE, lalu
  // normalisasi ke nama kanonik API. Order lama (emsifa) menyimpan HURUF BESAR
  // ("ACEH"), wilayah.id pakai Title Case ("Aceh") — tanpa ini dropdown edit
  // order lama tidak ke-highlight. Data tersimpan tidak diubah kecuali user
  // memang menyimpan ulang.
  useEffect(() => {
    if (luarNegeri || !editOrder || !provinces.length || provId) return;
    if (!provinsi) return;
    const p = provinces.find(x => x.name.toLowerCase() === provinsi.toLowerCase());
    if (p) { setProvId(p.id); if (p.name !== provinsi) setProvinsi(p.name); }
  }, [luarNegeri, editOrder, provinces, provinsi, provId]);

  useEffect(() => {
    if (luarNegeri || !editOrder || !regencies.length || kabId) return;
    if (!kabupaten) return;
    const r = regencies.find(x => x.name.toLowerCase() === kabupaten.toLowerCase());
    if (r) { setKabId(r.id); if (r.name !== kabupaten) setKabupaten(r.name); }
  }, [luarNegeri, editOrder, regencies, kabupaten, kabId]);

  useEffect(() => {
    if (luarNegeri || !editOrder || !districts.length || kecId) return;
    if (!kecamatan) return;
    const d = districts.find(x => x.name.toLowerCase() === kecamatan.toLowerCase());
    if (d) { setKecId(d.id); if (d.name !== kecamatan) setKecamatan(d.name); }
  }, [luarNegeri, editOrder, districts, kecamatan, kecId]);

  function reset() {
    setCustomer(''); setCustomerId(''); setAlamat('');
    setProvId(''); setProvinsi(''); setKabId(''); setKabupaten(''); setKecId(''); setKecamatan('');
    setLuarNegeri(false);
    setNoHp(''); setLeadId(''); setNamaTim('');
    setDpAmount(0); setDpBank(''); setDpMethod(''); setDpMethodOther('');
    setKeterangan('');
    setPilihanLayanan(''); setExpressDurasi(''); setDeadlineLock('');
    setBuktiTf(null); setBuktiTfName('');
    setPickedReseller(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  async function handleFile(f: File) {
    // Drag-drop from WhatsApp Desktop can carry a text/plain payload
    // for the chat metadata — reject anything that isn't a real image
    // or PDF so we don't upload noise.
    if (!(f.type.startsWith('image/') || f.type === 'application/pdf')) {
      toast.error('Tipe File Tidak Didukung', 'Hanya gambar (PNG/JPG) atau PDF yang bisa diupload sebagai bukti TF.');
      return;
    }
    if (f.size > 50 * 1024 * 1024) {
      toast.error('File Terlalu Besar', 'Ukuran maksimal 50 MB. Kompres foto TF-nya dulu.');
      return;
    }
    // Upload to the persistent UPLOAD_DIR (survives redeploys) via the
    // existing /api/upload route. On failure, fall back to base64 in the
    // column so the flow still works locally without a filesystem.
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const res = await fetch('/api/upload', { method: 'POST', body: fd });
      const j = await res.json();
      if (res.ok && j?.url) {
        setBuktiTf(String(j.url));
        setBuktiTfName(String(j.originalName || f.name));
      } else {
        throw new Error(j?.error || 'Upload gagal');
      }
    } catch (err) {
      console.warn('bukti TF filesystem upload failed, using base64 fallback:', err);
      const reader = new FileReader();
      reader.onload = () => {
        setBuktiTf(String(reader.result || ''));
        setBuktiTfName(f.name);
      };
      reader.readAsDataURL(f);
    }
    setUploading(false);
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) handleFile(f);
  }

  async function handleSave() {
    const missing: string[] = [];
    if (!customer.trim()) missing.push('Nama Customer');
    if (!alamat.trim()) missing.push('Alamat');
    // Kabupaten/Kota WAJIB — tanpa ini order tidak bisa diteruskan ke CS Order
    // (dipakai untuk analisa sebaran customer per kabupaten di Dashboard/Analisa).
    // Luar negeri: isi negara/kota bebas.
    if (!kabupaten.trim()) missing.push(luarNegeri ? 'Negara/Kota' : 'Kabupaten/Kota');
    if (!noHp.trim()) missing.push('No HP');
    if (!leadId) missing.push('Leads');
    if (!pilihanLayanan) missing.push('Pilihan Layanan');
    if (pilihanLayanan === 'Express' && !expressDurasi) missing.push('Durasi Express');
    if (pilihanLayanan === 'Prioritas' && !deadlineLock) missing.push('Deadline Lock');
    if (missing.length > 0) {
      toast.warning('Wajib Diisi', missing.join(', '));
      return;
    }
    setSaving(true);
    try {
      let custId: number | null = customerId ? Number(customerId) : null;
      if (!custId) {
        const match = customers.find(
          c => String(c.nama || '').trim().toLowerCase() === customer.trim().toLowerCase()
        );
        if (match) {
          custId = Number(match.id);
        } else {
          custId = await dbCreate('customers', {
            nama: customer.trim(),
            no_hp: noHp || null,
            alamat_lengkap: alamat || null,
            kecamatan: kecamatan || null,
            kabupaten_kota: kabupaten || null,
            provinsi: provinsi || null,
          });
        }
      }

      const todayIso = new Date().toISOString().split('T')[0];
      // orders.estimasi_deadline is NOT NULL in the base schema — CS Order
      // will overwrite it via Pembayaran, but on strict-mode DBs the insert
      // silently fails without a value here, so give it a 7-day placeholder.
      const weekLaterIso = (() => {
        const d = new Date(); d.setDate(d.getDate() + 7);
        return d.toISOString().split('T')[0];
      })();

      // Reproduce the legacy create drawer's encoding:
      //   Express with a durasi becomes "Express - 3 hari"
      //   Prioritas stores its picked date in deadline_lock
      const pilihanPaketValue = pilihanLayanan
        ? (pilihanLayanan === 'Express' && expressDurasi ? `Express - ${expressDurasi}` : pilihanLayanan)
        : null;

      // Shared payload minus keys that only apply to insert vs update.
      // Kalau pickedReseller ada, snapshot reseller_id/nama/kota juga.
      //
      // Kalau editing order yang finance_status='REJECTED', reset finance
      // fields ke null supaya order kembali ke queue 'Menunggu' di
      // Approval Finance — CS Selling bisa perbaiki data / upload bukti
      // ulang, lalu Finance review lagi. Analog dengan flow bukti
      // pembayaran DP Produksi (orders/bukti-pembayaran).
      const wasRejected = editOrder && String(editOrder.finance_status || '').toUpperCase() === 'REJECTED';
      const sharedPayload: Record<string, unknown> = {
        customer_id: custId,
        customer_nama: customer.trim(),
        customer_phone: noHp || null,
        customer_alamat: alamat || null,
        customer_kecamatan: kecamatan || null,
        customer_kabupaten: kabupaten || null,
        customer_provinsi: provinsi || null,
        lead_id: leadId ? Number(leadId) : null,
        nama_tim: namaTim || null,
        dp_desain: dpAmount || 0,
        keterangan: keterangan.trim() || null,
        pilihan_paket: pilihanPaketValue,
        deadline_lock: pilihanLayanan === 'Prioritas' && deadlineLock ? deadlineLock : null,
        reseller_id: pickedReseller?.id || null,
        reseller_nama: pickedReseller?.nama || null,
        reseller_kota: pickedReseller?.kota || null,
      };
      if (wasRejected) {
        sharedPayload.finance_status = null;
        sharedPayload.finance_notes = null;
        sharedPayload.finance_approved_by = null;
        sharedPayload.finance_approved_at = null;
      }

      let orderId: number;
      let noOrder = '';

      if (editOrder) {
        // Edit mode — update in place, keep no_order / status / dates.
        orderId = Number(editOrder.id);
        noOrder = String(editOrder.no_order || `#${orderId}`);
        try {
          await dbUpdate('orders', orderId, sharedPayload);
        } catch (err) {
          console.error('[cs-selling] update order failed:', err);
          toast.error('Gagal Update', String(err));
          setSaving(false);
          return;
        }
      } else {
        const allOrders = await dbGet('orders');
        const maxNum = allOrders.reduce((max: number, o: { no_order?: string }) => {
          const m = o.no_order?.match(/^ORD(\d+)$/);
          return m ? Math.max(max, parseInt(m[1], 10)) : max;
        }, 0);
        noOrder = `ORD${String(maxNum + 1).padStart(3, '0')}`;

        const baseOrderPayload = {
          ...sharedPayload,
          no_order: noOrder,
          tanggal_order: todayIso,
          estimasi_deadline: weekLaterIso,
          status: 'SELLING',
        };

        try {
          orderId = await dbCreate('orders', { ...baseOrderPayload, created_via: 'CS_SELLING' });
        } catch (err) {
          console.warn('orders insert with created_via failed, retrying without:', err);
          orderId = await dbCreate('orders', baseOrderPayload);
        }
        console.log('[cs-selling] order created', { orderId, noOrder, status: 'SELLING' });
      }

      // Verify the DB actually stored 'SELLING' — legacy schema had
      // orders.status as ENUM without 'SELLING', which silently coerces
      // to the default 'PENDING' on non-strict MySQL. If we see that,
      // force-run migrations, then try to UPDATE the status back.
      // Skip when editing — the row's status was already set correctly
      // at create time and we don't want to bump it out of a downstream
      // state (e.g. PENDING → SELLING).
      if (!editOrder) try {
        const check = await dbGet('orders', undefined, { id: orderId });
        const storedStatus = String((check[0] as Row)?.status || '').toUpperCase();
        if (storedStatus !== 'SELLING') {
          console.warn('[cs-selling] status coerced to', storedStatus, '- forcing migrations + repair');
          try {
            await fetch('/api/admin/run-migrations').then(r => r.json());
            await dbUpdate('orders', orderId, { status: 'SELLING' });
            const recheck = await dbGet('orders', undefined, { id: orderId });
            const nowStatus = String((recheck[0] as Row)?.status || '').toUpperCase();
            if (nowStatus !== 'SELLING') {
              toast.error(
                'Migrasi Belum Aktif',
                'Kolom status masih ENUM lama. Jalankan /api/admin/run-migrations manual lalu redeploy.'
              );
            }
          } catch (repairErr) {
            console.error('[cs-selling] status repair failed:', repairErr);
            toast.error(
              'Status Order Tidak Konsisten',
              'Order tersimpan tapi status bukan SELLING. Hubungi admin untuk repair schema.'
            );
          }
        }
      } catch (verifyErr) {
        console.warn('[cs-selling] status verify failed:', verifyErr);
      }

      if (dpAmount > 0 || buktiTf) {
        // Try the full insert first (needs migration 021 for bukti_tf).
        // If the column doesn't exist yet, retry without it so at least
        // the amount + bank + method land in order_payments.
        const basePayment = {
          order_id: orderId,
          tipe: 'dp_desain',
          amount: dpAmount || 0,
          bank_name: dpBank || null,
          method: dpMethod || null,
          method_other: dpMethod === 'DLL' ? (dpMethodOther || null) : null,
          urutan: 1,
        };
        const fullPayment = { ...basePayment, bukti_tf: buktiTf || null, bukti_tf_name: buktiTfName || null };

        // When editing, reuse the existing dp_desain row if there is one
        // so we don't stack duplicates. Otherwise insert fresh.
        const existingDp = editOrder ? (editPayments || []).find(p => String(p.tipe) === 'dp_desain') : null;
        try {
          if (existingDp) {
            await dbUpdate('order_payments', Number(existingDp.id), fullPayment);
          } else {
            await dbCreate('order_payments', fullPayment);
          }
        } catch (err) {
          console.warn('order_payments write with bukti_tf failed, retrying without:', err);
          try {
            if (existingDp) {
              await dbUpdate('order_payments', Number(existingDp.id), basePayment);
            } else {
              await dbCreate('order_payments', basePayment);
            }
            if (buktiTf) {
              toast.warning('Bukti TF Belum Tersimpan',
                'Order + nominal tersimpan tapi bukti TF gagal upload. Jalankan /api/admin/run-migrations lalu upload ulang.');
            }
          } catch (err2) {
            console.warn('order_payments fallback write also failed:', err2);
            toast.warning('Detail DP Belum Tersimpan',
              'Order tersimpan tapi detail bank/bukti TF belum. Jalankan /api/admin/run-migrations.');
          }
        }
      }

      invalidateCache('wp_orders', 'wp_dashboard');
      if (editOrder) {
        if (wasRejected) {
          toast.success('Order Dikirim Ulang', `${noOrder} kembali ke Approval Finance untuk review ulang.`);
        } else {
          toast.success('Order CS Selling Diperbarui', `${noOrder} berhasil diperbarui.`);
        }
      } else {
        toast.success('Order CS Selling Tersimpan', `${noOrder} diteruskan ke CS Order untuk dilengkapi.`);
      }
      reset();
      // Wait for the parent to refetch so the new row is definitely on
      // screen before the drawer disappears — closes the race where the
      // user sees an empty table for a split second post-save.
      await Promise.resolve(onSaved());
      onClose();
    } catch (e) {
      toast.error('Gagal Menyimpan', String(e));
    }
    setSaving(false);
  }

  if (!open) return null;

  const inputCls = 'w-full bg-[#0d1117] border border-white/10 text-white placeholder-slate-500 focus:border-blue-500/50 focus:outline-none rounded-lg px-4 py-2.5 text-sm transition-colors';
  const labelCls = 'block text-sm font-medium text-white mb-1.5';

  return (
    <>
      <div className="fixed inset-0 bg-black/50 z-40" onClick={onClose} />
      <div className="fixed inset-y-0 right-0 z-50 w-full max-w-[440px] bg-[#0c1120] border-l border-white/[0.06] shadow-2xl shadow-black/50 flex flex-col animate-slide-in-right">
        <div className="px-6 py-5 border-b border-white/[0.06] flex items-center justify-between shrink-0">
          <h2 className="text-lg font-bold text-white">
            {editOrder ? `Update Order ${editOrder.no_order || ''}` : 'Buat Order Baru'}
          </h2>
          <button onClick={onClose} className="text-slate-500 hover:text-white transition-colors p-1">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Banner CATATAN FINANCE — muncul kalau order rejected. CS
              Selling bisa lihat alasan reject + tau kalau save akan
              re-submit ke queue Menunggu. */}
          {editOrder && String(editOrder.finance_status || '').toUpperCase() === 'REJECTED' && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-4">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-rose-500/20 border border-rose-500/40 grid place-items-center text-rose-200 shrink-0 mt-0.5">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" /></svg>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold text-rose-300 uppercase tracking-widest">Catatan Finance</p>
                  <p className="text-sm text-rose-100 mt-1 whitespace-pre-wrap">
                    {editOrder.finance_notes || <span className="text-slate-400 italic">Ditolak tanpa catatan.</span>}
                  </p>
                  <p className="text-[11px] text-rose-300/80 mt-2">
                    Perbaiki data / upload ulang bukti transfer, lalu klik Update. Order otomatis kembali ke Approval Finance.
                  </p>
                </div>
              </div>
            </div>
          )}

          <section>
            <h3 className="text-sm font-bold text-white mb-3">Data Customer</h3>
            <div className="space-y-3">
              <div>
                <label className={labelCls}>Nama Customer <span className="text-rose-400">*</span></label>
                <div className="space-y-1.5">
                  <SearchableSelect
                    value={pickedReseller ? `res:${pickedReseller.id}` : customerId}
                    options={customerOptions}
                    placeholder="Cari customer/reseller atau ketik nama baru..."
                    onChange={handleCustomerPick}
                  />
                  <input type="text" value={customer} onChange={e => { setCustomer(e.target.value); setCustomerId(''); setPickedReseller(null); }}
                    placeholder="atau ketik nama baru..." className={inputCls} />
                </div>
                {pickedReseller && (
                  <div className="mt-1.5 inline-flex items-center gap-1.5 text-[10px] font-medium px-2 py-1 rounded-md border border-rose-500/40 text-rose-300 bg-rose-500/10">
                    <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path d="M10 12a2 2 0 100-4 2 2 0 000 4z"/><path fillRule="evenodd" d="M.458 10C1.732 5.943 5.522 3 10 3s8.268 2.943 9.542 7c-1.274 4.057-5.064 7-9.542 7S1.732 14.057.458 10zM14 10a4 4 0 11-8 0 4 4 0 018 0z" clipRule="evenodd"/></svg>
                    Dari data reseller · {pickedReseller.kota || '-'}
                  </div>
                )}
                <p className="text-[10px] text-slate-500 mt-1">
                  Sumber: {customers.length} customer lokal · {resellers.length} reseller
                </p>
              </div>
              <div>
                <label className={labelCls}>Alamat Lengkap <span className="text-rose-400">*</span></label>
                <input type="text" value={alamat} onChange={e => setAlamat(e.target.value)}
                  placeholder="Jl. Contoh No. 123" className={inputCls} />
              </div>
              {/* Toggle: customer luar negeri. ON → provinsi dikunci "Luar Negeri",
                  kabupaten jadi input bebas (negara/kota). */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer select-none py-1">
                  <input type="checkbox" checked={luarNegeri}
                    onChange={e => {
                      const on = e.target.checked;
                      setLuarNegeri(on);
                      setProvId(''); setKabId(''); setKecId(''); setKecamatan('');
                      setKabupaten('');
                      setProvinsi(on ? 'Luar Negeri' : '');
                    }}
                    className="w-4 h-4 rounded border-white/20 bg-[#0d1117] accent-blue-500" />
                  <span className="text-sm text-slate-200">Customer luar negeri (internasional)</span>
                </label>
              </div>
              {luarNegeri ? (
                <div>
                  <label className={labelCls}>Negara / Kota <span className="text-rose-400">*</span></label>
                  <input type="text" value={kabupaten} onChange={e => setKabupaten(e.target.value)}
                    placeholder="cth: Limbang, Malaysia" className={inputCls} />
                  <p className="text-[11px] text-slate-500 mt-1">Isi negara/kota manual — dropdown wilayah hanya untuk Indonesia.</p>
                </div>
              ) : (
                <>
                  <div>
                    <label className={labelCls}>Provinsi</label>
                    <SearchableSelect
                      value={provId}
                      options={provinces.map(p => ({ value: p.id, label: p.name }))}
                      placeholder="Pilih provinsi..."
                      onChange={v => {
                        setProvId(v);
                        const p = provinces.find(x => x.id === v);
                        setProvinsi(p?.name || '');
                        setKabId(''); setKabupaten(''); setKecId(''); setKecamatan('');
                      }}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Kabupaten/Kota <span className="text-rose-400">*</span></label>
                    <SearchableSelect
                      value={kabId}
                      options={regencies.map(r => ({ value: r.id, label: r.name }))}
                      placeholder={provId ? 'Pilih kab/kota...' : 'Pilih provinsi dulu'}
                      disabled={!provId}
                      onChange={v => {
                        setKabId(v);
                        const r = regencies.find(x => x.id === v);
                        setKabupaten(r?.name || '');
                        setKecId(''); setKecamatan('');
                      }}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Kecamatan</label>
                    <SearchableSelect
                      value={kecId}
                      options={districts.map(d => ({ value: d.id, label: d.name }))}
                      placeholder={kabId ? 'Pilih kab/kota dulu...' : 'Pilih kab/kota dulu'}
                      disabled={!kabId}
                      onChange={v => {
                        setKecId(v);
                        const d = districts.find(x => x.id === v);
                        setKecamatan(d?.name || '');
                      }}
                    />
                  </div>
                </>
              )}
              <div>
                <label className={labelCls}>No HP <span className="text-rose-400">*</span></label>
                <input type="text" value={noHp} onChange={e => setNoHp(e.target.value)}
                  placeholder="08123456789" className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Pilihan Leads <span className="text-rose-400">*</span></label>
                <SearchableSelect
                  value={leadId}
                  options={leadOptions}
                  placeholder="Pilih leads..."
                  onChange={setLeadId}
                />
                <p className="text-[11px] text-slate-500 mt-1">Sumber pilihan dari Master → Leads.</p>
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-sm font-bold text-white mb-3">Data Order</h3>
            <div className="space-y-3">
              <div>
                <label className={labelCls}>Nama Tim</label>
                <input type="text" value={namaTim} onChange={e => setNamaTim(e.target.value)}
                  placeholder="Nama tim" className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Pilihan Layanan <span className="text-rose-400">*</span></label>
                <select
                  value={pilihanLayanan}
                  onChange={e => {
                    const v = e.target.value;
                    setPilihanLayanan(v);
                    if (v !== 'Express') setExpressDurasi('');
                    if (v !== 'Prioritas') setDeadlineLock('');
                  }}
                  className={`${inputCls} appearance-none cursor-pointer`}
                >
                  <option value="">Pilih layanan...</option>
                  <option value="Reguler">Reguler</option>
                  <option value="Express">Express</option>
                  <option value="Prioritas">Prioritas</option>
                </select>
              </div>
              {pilihanLayanan === 'Express' && (
                <div>
                  <label className={labelCls}>Durasi Express <span className="text-rose-400">*</span></label>
                  <select value={expressDurasi} onChange={e => setExpressDurasi(e.target.value)}
                    className={`${inputCls} appearance-none cursor-pointer`}>
                    <option value="">Pilih durasi...</option>
                    <option value="1 hari">1 hari</option>
                    <option value="3 hari">3 hari</option>
                    <option value="5 hari">5 hari</option>
                    <option value="7 hari">7 hari</option>
                    <option value="10 - 12 hari">10 - 12 hari</option>
                  </select>
                </div>
              )}
              {pilihanLayanan === 'Prioritas' && (
                <div>
                  <label className={labelCls}>Deadline Lock <span className="text-rose-400">*</span></label>
                  <input type="date" value={deadlineLock} onChange={e => setDeadlineLock(e.target.value)}
                    className={inputCls} />
                  <p className="text-[11px] text-slate-500 mt-1">CS input tanggal deadline khusus untuk pesanan Prioritas.</p>
                </div>
              )}
            </div>
          </section>

          <section>
            <h3 className="text-sm font-bold text-white mb-3">DP Desain</h3>
            <div className="space-y-2">
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-slate-500">Rp</span>
                <input type="text" value={fmtRp(dpAmount)} onChange={e => setDpAmount(parseRp(e.target.value))}
                  className={`${inputCls} pl-10`} placeholder="0" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={dpBank} onChange={e => setDpBank(e.target.value)}
                  className="w-full bg-[#0d1117] border border-white/10 text-white rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-blue-500/40 appearance-none cursor-pointer">
                  <option value="">Nama Bank...</option>
                  {(bankList.length > 0
                    ? bankList.map(b => String(b.nama))
                    : BANK_OPTIONS_FALLBACK
                  ).map(b => <option key={b} value={b}>{b}</option>)}
                </select>
                <select value={dpMethod} onChange={e => {
                  const m = e.target.value; setDpMethod(m);
                  if (m !== 'DLL') setDpMethodOther('');
                }} className="w-full bg-[#0d1117] border border-white/10 text-white rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-blue-500/40 appearance-none cursor-pointer">
                  <option value="">Metode...</option>
                  {METHOD_OPTIONS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              {dpMethod === 'DLL' && (
                <input type="text" value={dpMethodOther} onChange={e => setDpMethodOther(e.target.value)}
                  placeholder="Ketik metode pembayaran..." className={`${inputCls} text-xs`} />
              )}
              <div className="pt-2">
                <label className={`${labelCls} text-xs`}>Keterangan</label>
                <textarea
                  value={keterangan}
                  onChange={e => setKeterangan(e.target.value)}
                  rows={3}
                  placeholder="Catatan tambahan untuk order/DP ini..."
                  className={`${inputCls} resize-none`}
                />
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-sm font-bold text-white mb-3">Upload DP Desain</h3>
            <label className={labelCls}>Bukti TF</label>
            {!buktiTf ? (
              <label
                onDragEnter={(e) => { e.preventDefault(); if (!uploading) setDragOver(true); }}
                onDragOver={(e) => { e.preventDefault(); if (!uploading) setDragOver(true); }}
                onDragLeave={(e) => {
                  if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                  setDragOver(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f && !uploading) handleFile(f);
                }}
                className={`flex flex-col items-center justify-center gap-2 border-2 border-dashed rounded-lg py-6 cursor-pointer transition-colors ${
                  uploading
                    ? 'border-white/10 opacity-60 cursor-wait'
                    : dragOver
                      ? 'border-blue-500/60 bg-blue-500/10'
                      : 'border-white/10 hover:border-blue-500/40 hover:bg-white/[0.02]'
                }`}
              >
                {uploading ? (
                  <>
                    <svg className="w-7 h-7 text-blue-400 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                    <span className="text-xs text-slate-400">Mengupload...</span>
                  </>
                ) : (
                  <>
                    <svg className={`w-7 h-7 ${dragOver ? 'text-blue-400' : 'text-slate-500'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                    </svg>
                    <span className={`text-xs ${dragOver ? 'text-blue-300' : 'text-slate-400'}`}>
                      {dragOver ? 'Lepaskan file di sini' : 'Klik atau drop file untuk upload'}
                    </span>
                    <span className="text-[10px] text-slate-500">PNG, JPG, PDF · max 50 MB · drag dari WhatsApp / folder OK</span>
                  </>
                )}
                <input ref={fileInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={onFileChange} disabled={uploading} />
              </label>
            ) : (
              <div className="border border-white/10 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <svg className="w-4 h-4 text-emerald-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span className="text-xs text-slate-300 truncate">{buktiTfName || 'bukti.tf'}</span>
                  </div>
                  <button onClick={() => { setBuktiTf(null); setBuktiTfName(''); if (fileInputRef.current) fileInputRef.current.value = ''; }}
                    className="text-xs text-slate-500 hover:text-rose-400">Ganti</button>
                </div>
                {(buktiTf.startsWith('data:image') || /\.(png|jpe?g|gif|webp)$/i.test(buktiTfName) || buktiTf.startsWith('/api/files/') || buktiTf.startsWith('/uploads/')) && (
                  // Preview works for both base64 fallbacks and URL-based files.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={buktiTf} alt="Bukti TF" className="max-h-48 rounded border border-white/10" />
                )}
              </div>
            )}
          </section>
        </div>

        <div className="px-6 py-4 border-t border-white/[0.06] flex items-center justify-end gap-2 shrink-0">
          <button onClick={onClose} disabled={saving}
            className="text-sm font-medium text-slate-400 hover:text-white px-4 py-2 rounded-lg transition-colors disabled:opacity-50">
            Batal
          </button>
          <button onClick={handleSave} disabled={saving}
            className="text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 px-5 py-2 rounded-lg transition-colors disabled:opacity-50">
            {saving ? 'Menyimpan...' : (editOrder ? 'Update' : 'Simpan')}
          </button>
        </div>
      </div>
    </>
  );
}

// ─────────────────────────── LIST PAGE ───────────────────────────

export default function CsSellingPage() {
  const [orders, setOrders] = useState<Row[]>([]);
  const [payments, setPayments] = useState<Row[]>([]);
  const [leads, setLeads] = useState<Row[]>([]);
  const [customers, setCustomers] = useState<Row[]>([]);
  // Reseller list dari DB terpisah — fetch di page-level, teruskan
  // ke drawer supaya bisa merge di customer dropdown.
  const [resellers, setResellers] = useState<Row[]>([]);
  // Label prospek (cold/warm/hot) per nomor WA — dari customer_followup,
  // sinkron dgn All Customer.
  const [tags, setTags] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // When editOrder is set, the drawer opens in edit mode with the row's
  // data pre-filled. Closing the drawer clears it, so opening "Buat
  // Order Baru" always lands in create mode.
  const [editOrder, setEditOrder] = useState<Row | null>(null);
  const toast = useToast();

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [o, p, l, c, t] = await Promise.all([
        dbGet('orders'),
        dbGet('order_payments').catch(() => []),
        dbGet('leads').catch(() => []),
        dbGet('customers').catch(() => []),
        dbGet('customer_followup').catch(() => []),
      ]);
      // Peek at how many SELLING rows the DB actually returned — helpful
      // when the count in the UI looks off after a save.
      const sellingCount = (o as Row[]).filter(x => String(x.status || '').toUpperCase() === 'SELLING').length;
      console.log('[cs-selling] fetched', { total: o.length, selling: sellingCount });
      setOrders(o);
      setPayments(p);
      setLeads(l);
      setCustomers(c);
      setTags(t);
      // Fetch reseller list — swallow error kalau env belum diset atau
      // DB reseller down, biar drawer tetap jalan tanpa reseller.
      try {
        const rRes = await fetch('/api/reseller/pendaftar');
        const rJson = await rRes.json();
        if (rJson.success) {
          setResellers(rJson.data.rows || []);
          console.log('[cs-selling] reseller loaded:', rJson.data.rows?.length || 0);
        } else {
          console.warn('[cs-selling] reseller fetch failed:', rJson.error);
        }
      } catch (rErr) {
        console.warn('[cs-selling] reseller fetch error:', rErr);
      }
    } catch (e) { console.error(e); }
    setLoading(false);
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  // Payments belonging to the currently-editing order, passed into the
  // drawer so it can pre-fill DP Desain amount + bukti TF.
  const editPayments = useMemo(() => {
    if (!editOrder) return [];
    return payments.filter(p => Number(p.order_id) === Number(editOrder.id));
  }, [payments, editOrder]);

  function openEdit(o: Row) {
    setEditOrder(o);
    setDrawerOpen(true);
  }

  async function handleDelete(o: Row) {
    const yes = await toast.confirm({
      title: 'Hapus Order?',
      message: `Order ${o.no_order || `#${o.id}`} akan dihapus permanen. Pembayaran + bukti TF-nya juga terhapus.`,
      type: 'danger',
      confirmText: 'Ya, Hapus',
    });
    if (!yes) return;
    const orderId = Number(o.id);
    try {
      // Best-effort delete each related order_payments row. If the FK is
      // set to ON DELETE CASCADE these become redundant but harmless.
      const rowPayments = payments.filter(p => Number(p.order_id) === orderId);
      for (const p of rowPayments) {
        try { await dbDelete('order_payments', Number(p.id)); } catch {}
      }
      await dbDelete('orders', orderId);
      invalidateCache('wp_orders', 'wp_dashboard');
      toast.deleted('Order Dihapus', `${o.no_order || `#${orderId}`} berhasil dihapus.`);
      await fetchAll();
    } catch (e) {
      toast.error('Gagal Hapus', String(e));
    }
  }

  // One-shot migration bootstrap. In production, new schema migrations
  // (like widening orders.status from ENUM to VARCHAR so 'SELLING' can
  // be stored) may not have applied yet if the auto-migration hook
  // didn't fire. Silently hit the admin endpoint the first time this
  // page mounts so subsequent CS Selling saves land correctly.
  const bootstrappedRef = useRef(false);
  useEffect(() => {
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;
    fetch('/api/admin/run-migrations')
      .then(r => r.json())
      .then(j => console.log('[cs-selling] migration bootstrap:', j))
      .catch(err => console.warn('[cs-selling] migration bootstrap failed:', err));
  }, []);

  // CS Selling scope: only rows still waiting for CS Order to pick up.
  // Once CS Order saves the Pembayaran, status flips SELLING → PENDING
  // and the row leaves this menu completely — CS Selling doesn't track
  // completed orders, that's the CS Order table's job.
  // Every order CS Selling originated, except those already in production
  // (DONE). CS Selling stays visible after CS Order takes over so the
  // team can watch their submission move through Finance → CS Order.
  const rows = useMemo(() => {
    return orders
      .filter((o: Row) => {
        const st = String(o.status || '').toUpperCase();
        const via = String(o.created_via || '').toUpperCase();
        if (st === 'DONE') return false;
        return via === 'CS_SELLING' || st === 'SELLING';
      })
      .sort((a: Row, b: Row) => Number(b.id) - Number(a.id));
  }, [orders]);

  const filtered = useMemo(() => {
    return rows.filter((r: Row) => {
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return String(r.no_order || '').toLowerCase().includes(q)
        || String(r.customer_nama || '').toLowerCase().includes(q)
        || String(r.customer_phone || '').toLowerCase().includes(q);
    });
  }, [rows, search]);

  // Reset page saat search berubah supaya tidak stuck di halaman kosong.
  useEffect(() => { setPage(1); }, [search]);

  const paged = paginate(filtered, page, pageSize);

  const paymentsByOrder = useMemo(() => {
    const m: Record<number, Row[]> = {};
    for (const p of payments) {
      const oid = Number(p.order_id);
      if (!m[oid]) m[oid] = [];
      m[oid].push(p);
    }
    return m;
  }, [payments]);

  const leadById = useMemo(() => {
    const m: Record<number, string> = {};
    for (const l of leads) m[Number(l.id)] = String(l.nama || '');
    return m;
  }, [leads]);

  // Label prospek per nomor WA (62xxxx). Sinkron dgn All Customer.
  const tagByPhone = useMemo(() => {
    const m = new Map<string, Row>();
    for (const t of tags) { const p = normPhone(String(t.phone || '')); if (p) m.set(p, t); }
    return m;
  }, [tags]);

  // Reload label saja (tanpa setLoading → tak ada flash) setelah ubah dropdown.
  const reloadTags = useCallback(async () => {
    try { setTags(await dbGet('customer_followup')); } catch { /* abaikan */ }
  }, []);

  // All rows here are SELLING by construction — the filter above drops
  // anything else, so we just use rows.length for the single stat card.

  const menungguCount = rows.filter((r: Row) => String(r.status || '').toUpperCase() === 'SELLING').length;
  const totalRows = rows.length;

  return (
    <div className="space-y-5 max-w-7xl mx-auto">
      {/* Hero header — gradient card seperti Dashboard, dengan icon chip
          dan CTA di kanan. */}
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-br from-fuchsia-500/[0.14] via-pink-500/[0.06] to-transparent p-5 sm:p-6">
        <div aria-hidden className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-fuchsia-500/10 blur-3xl pointer-events-none" />
        <div className="relative flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-fuchsia-500/25 to-fuchsia-500/5 border border-fuchsia-500/25 grid place-items-center shrink-0">
              <svg className="w-5 h-5 text-fuchsia-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007zM8.625 10.5a.375.375 0 11-.75 0 .375.375 0 01.75 0zm7.5 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
              </svg>
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">CS Selling</h1>
              <p className="text-[13px] text-slate-300 mt-0.5 max-w-xl">
                Input order awal + DP Desain. Detail (paket, deadline, DP Produksi) dilanjutkan di CS Order.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button onClick={fetchAll} disabled={loading}
              title="Refresh"
              className="text-sm font-medium text-slate-300 hover:text-white border border-white/10 hover:bg-white/[0.06] bg-[#111827] px-3 py-2.5 rounded-xl transition-colors flex items-center gap-2 disabled:opacity-50">
              <svg className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
              </svg>
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button onClick={() => { setEditOrder(null); setDrawerOpen(true); }}
              className="text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 px-4 py-2.5 rounded-xl transition-colors flex items-center gap-2 shadow-lg shadow-blue-500/20">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.25}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
              Buat Order
            </button>
          </div>
        </div>
      </div>

      {/* Stat strip — 2 chip untuk konteks cepat. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="relative overflow-hidden rounded-2xl border border-fuchsia-500/20 bg-[#111827] p-4">
          <div aria-hidden className="absolute -top-6 -right-6 w-20 h-20 rounded-full bg-fuchsia-500/10 blur-2xl pointer-events-none" />
          <div className="relative flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-fuchsia-500/15 border border-fuchsia-500/25 grid place-items-center text-fuchsia-300 shrink-0">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}><path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold text-fuchsia-300/70 uppercase tracking-widest">Menunggu CS Order</p>
              <p className="text-2xl font-bold text-white tabular-nums leading-tight mt-0.5">{menungguCount}</p>
            </div>
          </div>
        </div>
        <div className="relative overflow-hidden rounded-2xl border border-blue-500/20 bg-[#111827] p-4">
          <div aria-hidden className="absolute -top-6 -right-6 w-20 h-20 rounded-full bg-blue-500/10 blur-2xl pointer-events-none" />
          <div className="relative flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-500/25 grid place-items-center text-blue-300 shrink-0">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.75}><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 3h1.386c.51 0 .955.343 1.087.835l.383 1.437M7.5 14.25a3 3 0 00-3 3h15.75m-12.75-3h11.218c1.121-2.3 2.1-4.684 2.924-7.138a60.114 60.114 0 00-16.536-1.84M7.5 14.25L5.106 5.272M6 20.25a.75.75 0 11-1.5 0 .75.75 0 011.5 0zm12.75 0a.75.75 0 11-1.5 0 .75.75 0 011.5 0z" /></svg>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold text-blue-300/70 uppercase tracking-widest">Total di tabel</p>
              <p className="text-2xl font-bold text-white tabular-nums leading-tight mt-0.5">{totalRows}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Search bar dalam kartu terpisah dengan icon chip. */}
      <div className="rounded-2xl bg-[#111827] border border-white/[0.06] p-3">
        <div className="relative">
          <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input type="text" value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Cari no order, customer, no HP..."
            className="w-full pl-10 pr-3 py-2.5 bg-transparent text-white text-sm placeholder-slate-500 focus:outline-none" />
        </div>
      </div>

      <div className="rounded-2xl bg-[#111827] border border-white/[0.06] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px]">
            <thead>
              <tr className="border-b border-white/[0.06] text-[10px] text-slate-500 font-semibold uppercase tracking-widest bg-white/[0.015]">
                <th className="text-left px-4 py-3.5">No</th>
                <th className="text-left px-4 py-3.5">No Order</th>
                <th className="text-left px-4 py-3.5">Customer</th>
                <th className="text-left px-4 py-3.5">Leads</th>
                <th className="text-left px-4 py-3.5">No HP</th>
                <th className="text-left px-4 py-3.5">Prospek</th>
                <th className="text-right px-4 py-3.5">DP Desain</th>
                <th className="text-center px-4 py-3.5">Bukti TF</th>
                <th className="text-left px-4 py-3.5">Tgl Order</th>
                <th className="text-left px-4 py-3.5">Finance</th>
                <th className="text-right px-4 py-3.5">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={11} className="px-4 py-16 text-center">
                  <div className="flex flex-col items-center gap-3">
                    <div className="w-10 h-10 rounded-full border-2 border-blue-500/20 border-t-blue-400 animate-spin" />
                    <span className="text-sm text-slate-500">Memuat data order...</span>
                  </div>
                </td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={11} className="px-4 py-16 text-center">
                  <div className="flex flex-col items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-fuchsia-500/15 to-transparent border border-fuchsia-500/20 grid place-items-center">
                      <svg className="w-6 h-6 text-fuchsia-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007zM8.625 10.5a.375.375 0 11-.75 0 .375.375 0 01.75 0zm7.5 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
                      </svg>
                    </div>
                    <p className="text-sm text-slate-300 font-medium">Belum ada order</p>
                    <p className="text-xs text-slate-500 max-w-xs">Klik <strong className="text-white">Buat Order</strong> di kanan atas untuk mencatat order baru dari customer.</p>
                  </div>
                </td></tr>
              ) : paged.slice.map((o: Row, i: number) => {
                // Nomor urut absolut (global), bukan reset per halaman.
                const rowIdx = (paged.current - 1) * paged.count + i;
                const p = paymentsByOrder[Number(o.id)] || [];
                const dpDesain = p.find((x: Row) => String(x.tipe) === 'dp_desain');
                const dpAmt = Number(dpDesain?.amount || o.dp_desain || 0);
                const hasBukti = !!dpDesain?.bukti_tf;
                const fs = String(o.finance_status || '').toUpperCase();
                const financeChip =
                  fs === 'APPROVED'
                    ? { label: 'Approved', cls: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30', dot: 'bg-emerald-400' }
                    : fs === 'REJECTED'
                      ? { label: 'Ditolak', cls: 'text-rose-300 bg-rose-500/10 border-rose-500/30', dot: 'bg-rose-400' }
                      : { label: 'Menunggu', cls: 'text-amber-300 bg-amber-500/10 border-amber-500/30', dot: 'bg-amber-400' };
                const custInitial = String(o.customer_nama || '?').trim().charAt(0).toUpperCase();
                return (
                  <tr key={o.id} className="border-b border-white/[0.03] hover:bg-white/[0.02] transition-colors group">
                    <td className="px-4 py-3.5 text-sm text-slate-500 tabular-nums">{rowIdx + 1}</td>
                    <td className="px-4 py-3.5 text-sm text-blue-300 font-semibold">{o.no_order}</td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-fuchsia-500/20 to-fuchsia-500/5 border border-fuchsia-500/20 grid place-items-center text-[11px] font-bold text-fuchsia-200 shrink-0">
                          {custInitial}
                        </div>
                        <span className="text-sm text-white font-medium truncate max-w-[220px]" title={o.customer_nama}>{o.customer_nama}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-sm text-slate-300">{leadById[Number(o.lead_id)] || '-'}</td>
                    <td className="px-4 py-3.5 text-sm text-slate-400 tabular-nums">{o.customer_phone || '-'}</td>
                    <td className="px-4 py-3.5">
                      <ProspekSelect
                        value={(tagByPhone.get(normPhone(String(o.customer_phone || '')))?.temperatur || '') as Temperatur}
                        phone={String(o.customer_phone || '')}
                        nama={String(o.customer_nama || '')}
                        onChanged={reloadTags}
                      />
                    </td>
                    <td className="px-4 py-3.5 text-sm text-slate-300 text-right tabular-nums">
                      {dpAmt > 0 ? `Rp ${fmtRp(dpAmt)}` : '-'}
                    </td>
                    <td className="px-4 py-3.5 text-center">
                      {hasBukti ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full border border-emerald-500/30 text-emerald-300 bg-emerald-500/10">
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
                          Ada
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-600">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <TglOrderCell
                        order={o}
                        onSaved={async () => { await fetchAll(); }}
                      />
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        title={o.finance_notes ? `Catatan Finance: ${o.finance_notes}` : undefined}
                        className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full border whitespace-nowrap ${financeChip.cls}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${financeChip.dot}`} />
                        {financeChip.label}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => openEdit(o)}
                          title="Edit order"
                          className="text-slate-500 hover:text-amber-400 transition-colors p-1"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0115.75 21H5.25A2.25 2.25 0 013 18.75V8.25A2.25 2.25 0 015.25 6H10" />
                          </svg>
                        </button>
                        <button
                          onClick={() => handleDelete(o)}
                          title="Hapus order"
                          className="text-slate-500 hover:text-rose-400 transition-colors p-1"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                          </svg>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Pagination
          current={paged.current}
          total={paged.total}
          count={paged.count}
          pageSize={pageSize}
          onChange={setPage}
          onPageSizeChange={s => { setPageSize(s); setPage(1); }}
        />
      </div>

      <CsSellingDrawer
        open={drawerOpen}
        onClose={() => { setDrawerOpen(false); setEditOrder(null); }}
        onSaved={fetchAll}
        customers={customers}
        resellers={resellers}
        leads={leads}
        editOrder={editOrder}
        editPayments={editPayments}
      />
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────
   TglOrderCell — clickable date cell dengan native picker.
   Pola sama dengan TanggalOrderCell di CS Order supaya UX konsisten.
   ───────────────────────────────────────────────────────────────────── */
function TglOrderCell({ order, onSaved }: {
  order: Row;
  onSaved: () => Promise<void> | void;
}) {
  const [saving, setSaving] = useState(false);
  const [local, setLocal] = useState<string>(() => String(order.tanggal_order || '').slice(0, 10));
  const inputRef = useRef<HTMLInputElement>(null);

  // Kalau parent refetch data, sync ulang local supaya tampil terbaru.
  useEffect(() => {
    setLocal(String(order.tanggal_order || '').slice(0, 10));
  }, [order.tanggal_order]);

  const iso = String(local).slice(0, 10);
  const display = iso ? fmtDate(iso) : '-';

  async function commit(newIso: string) {
    if (newIso === iso) return;
    setSaving(true);
    const prev = local;
    setLocal(newIso); // optimistic
    try {
      await dbUpdate('orders', Number(order.id), { tanggal_order: newIso || null });
      await onSaved();
    } catch (e) {
      setLocal(prev);
      console.error('Failed to save tanggal_order', e);
      alert('Gagal menyimpan tanggal: ' + String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="relative inline-block" onClick={e => e.stopPropagation()}>
      <button
        type="button"
        disabled={saving}
        onClick={() => {
          const el = inputRef.current;
          if (!el) return;
          if (typeof el.showPicker === 'function') el.showPicker();
          else el.focus();
        }}
        title="Klik untuk edit Tgl Order"
        className="group inline-flex items-center gap-1.5 rounded-md px-2 py-1 -mx-2 -my-1 hover:bg-white/[0.04] transition-colors cursor-pointer disabled:cursor-wait"
      >
        <span className={`text-sm ${iso ? 'text-slate-300' : 'text-slate-500'}`}>{display}</span>
        {saving ? (
          <svg className="w-3 h-3 text-blue-400 animate-spin shrink-0" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        ) : (
          <svg className="w-3 h-3 text-slate-500 group-hover:text-blue-400 transition-colors shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5" />
          </svg>
        )}
      </button>
      <input
        ref={inputRef}
        type="date"
        value={iso}
        onChange={e => commit(e.target.value)}
        className="absolute inset-0 opacity-0 pointer-events-none"
        tabIndex={-1}
      />
    </div>
  );
}
