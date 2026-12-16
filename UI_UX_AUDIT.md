# UI/UX AUDIT — AYRES PRODUCTION SYSTEM

> Fase 1 dari redesign total. **Dokumen audit — belum ada perubahan kode.**
> Tanggal: 2026-12-16 · Arah yang disetujui: **Dark theme konsisten** (SaaS enterprise minimalist), konversi halaman konvexa-light → dark, font Poppins dipertahankan.

---

## A. System Overview

| Aspek | Detail |
|---|---|
| Framework | Next.js 15/16 (App Router, webpack), React 19, TypeScript |
| Styling | Tailwind CSS v4 (konfigurasi via `@theme` di `app/globals.css`, **tidak ada `tailwind.config`**) |
| Font | **Poppins** (400–800) via `next/font`, variabel `--font-poppins` |
| Database | MySQL (mysql2) via `lib/db.ts`; CRUD generik `/api/db/[table]`; helper klien `lib/api-db.ts` (`dbGet/dbCreate/dbUpdate/dbDelete`) |
| Auth | `lib/auth-context.tsx` + `lib/session.ts` + `lib/hash.ts`; endpoint `/api/auth/*` |
| Theme | **Dark = default** (body `#09090b`). Light = opt-in via `[data-theme="light"]` + toggle (`lib/theme-context.tsx`), localStorage |
| Routing | App Router; grup `(protected)` (butuh login) + halaman publik (`/`, `/tracking/*`, `/progress/*` monitor/TV) |
| Layout | `app/(protected)/layout.tsx` → `AdminLayout` (sidebar) untuk SEMUA user; `DefaultLayout` (top-nav) tersisa untuk role cs/produksi tapi tidak dipakai (semua lewat AdminLayout) |

### Arsitektur styling (penyebab inkonsistensi)
- **Tidak ada komponen primitif bersama** (Button, Card, Input, Select, Modal, Table, Badge). Setiap halaman menuliskan ulang styling dengan **warna hex arbitrary** (`bg-[#111827]`, `bg-[#0f172a]`, dst).
- `app/globals.css` berisi **lapisan `!important` besar** (`[data-theme="light"] …`) yang membalik ratusan class dark → light. Ini menandakan tidak ada token warna semantik; warna di-hardcode lalu "ditambal" per-class.
- Warna permukaan dark yang BEREDAR di kode (dari globals.css): `#09090b`, `#0a0e17`, `#0c1120`, `#0d1117`, `#0f172a`, `#0f1626`, `#111827`, `#141a2e`, `#161618`, `#1a1f35`. Semuanya nyaris sama tapi beda-beda → tidak ada 1 "surface" token.
- **Dua keluarga aksen** bercampur: biru (`#3B82F6` / blue-500, sidebar aktif) vs indigo/ungu (`--color-primary: #4f46e5`, checkbox `#6366f1`, avatar `DefaultLayout` indigo-600).

---

## B. Menu & Submenu Inventory

Diambil dari `ADMIN_NAV` di `app/(protected)/layout.tsx`. Status audit awal: **Pending** semua.

| No | Menu Utama | Submenu | Route | Page file (`app/…`) |
|---|---|---|---|---|
| 1 | Dashboard | — | `/dashboard` | `(protected)/dashboard/page.tsx` |
| 2 | Merchandiser | Petunjuk | `/merchandiser/petunjuk` | `(protected)/merchandiser/petunjuk/page.tsx` |
| 3 | Merchandiser | Design | `/merchandiser/design` | `(protected)/merchandiser/design/page.tsx` |
| 4 | Merchandiser | Proofing | `/merchandiser/proofing` | `(protected)/merchandiser/proofing/page.tsx` |
| 5 | Merchandiser | Job Ticket | `/merchandiser/job-ticket` | `(protected)/merchandiser/job-ticket/page.tsx` |
| 6 | Merchandiser | Ringkasan | `/merchandiser/ringkasan` | `(protected)/merchandiser/ringkasan/page.tsx` |
| 7 | Merchandiser › CS Selling | Daftar Order | `/cs-selling` | `(protected)/cs-selling/page.tsx` |
| 8 | Merchandiser › CS Selling | Form Leads | `/cs-selling/form-leads` | `(protected)/cs-selling/form-leads/page.tsx` |
| 9 | Merchandiser › CS Selling | Resubmit Finance | `/cs-selling/resubmit-finance` | `(protected)/cs-selling/resubmit-finance/page.tsx` |
| 10 | Merchandiser › Antrian Design | Antrian | `/antrian-design` | `(protected)/antrian-design/page.tsx` |
| 11 | Merchandiser › Antrian Design | History Reject | `/antrian-design/history-reject` | `(protected)/antrian-design/history-reject/page.tsx` |
| 12 | Merchandiser › CS Order | Rincian Order | `/orders` | `(protected)/orders/page.tsx` |
| 13 | Merchandiser › CS Order | Bukti Pembayaran | `/orders/bukti-pembayaran` | `(protected)/orders/bukti-pembayaran/page.tsx` |
| 14 | Merchandiser › CS Order | Laporan | `/orders/laporan` | `(protected)/orders/laporan/page.tsx` |
| 15 | Merchandiser › CS Order | Laporan Deadline | `/orders/laporan-deadline` | `(protected)/orders/laporan-deadline/page.tsx` |
| 16 | Admin PPIC | Jadwal PPIC | `/admin-ppic/jadwal-ppic` | `(protected)/admin-ppic/jadwal-ppic/page.tsx` |
| 17 | Admin PPIC | Checklist Progress | `/admin-ppic/checklist-progress` | `(protected)/admin-ppic/checklist-progress/page.tsx` |
| 18 | Admin PPIC | Data Waste Proses | `/admin-ppic/data-waste-proses` | `(protected)/admin-ppic/data-waste-proses/page.tsx` |
| 19 | Work Orders | — | `/work-orders` | `(protected)/work-orders/page.tsx` |
| 19b | Work Orders | (detail) | `/work-orders/[id]` | `(protected)/work-orders/[id]/page.tsx` |
| 20 | Gudang | Stok | `/stok` | `(protected)/stok/page.tsx` |
| 21 | Gudang | Forecasting Bahan | `/gudang/forecasting-bahan` | `(protected)/gudang/forecasting-bahan/page.tsx` |
| 22 | Gudang | Real Pengeluaran Bahan | `/gudang/real-pengeluaran-bahan` | `(protected)/gudang/real-pengeluaran-bahan/page.tsx` |
| 23 | Gudang | Pembelian Bahan | `/gudang/pembelian-bahan` | `(protected)/gudang/pembelian-bahan/page.tsx` |
| 24 | Gudang | Approval Gudang | `/approval-gudang` | `(protected)/approval-gudang/page.tsx` |
| 25 | Quality Assurance | — | `/quality-assurance` | `(protected)/quality-assurance/page.tsx` |
| 26 | Produksi | Produksi | `/produksi` | `(protected)/produksi/page.tsx` |
| 27 | Produksi | Progress Produksi Cust | `/produksi/progress-cust` | `(protected)/produksi/progress-cust/page.tsx` ⚠️ konvexa-light |
| 28 | Produksi | History Produksi | `/produksi/history` | `(protected)/produksi/history/page.tsx` |
| 29 | Produksi | Tracking Reject | `/produksi/tracking-reject` | `(protected)/produksi/tracking-reject/page.tsx` |
| 30 | Progress Produksi | Progress Design | `/progress/design` | `(protected)/progress/design/page.tsx` |
| 31 | Progress Produksi | Progress Proofing | `/progress/proofing` | `(protected)/progress/proofing/page.tsx` |
| 32 | Progress Produksi | Progress Layouting | `/progress/layouting` | `(protected)/progress/layouting/page.tsx` |
| 33 | Progress Produksi | Progress Printing | `/progress/printing` | `(protected)/progress/printing/page.tsx` |
| 34 | Progress Produksi | Progress Press | `/progress/press` | `(protected)/progress/press/page.tsx` |
| 35 | Progress Produksi | Progress Cutting | `/progress/cutting` | `(protected)/progress/cutting/page.tsx` |
| 36 | Progress Produksi | Line Jahit | `/line-jahit` | `(protected)/line-jahit/page.tsx` |
| 37 | Progress Produksi | Progress Steam | `/progress/steam` | `(protected)/progress/steam/page.tsx` |
| 38 | Progress Produksi | Progress Materi Finishing | `/progress/materi-finishing` | `(protected)/progress/materi-finishing/page.tsx` |
| 39 | Progress Produksi | Progress Finishing | `/progress/finishing` | `(protected)/progress/finishing/page.tsx` |
| 40 | Progress Produksi | Progress Shipment | `/progress/shipment` | `(protected)/progress/shipment/page.tsx` |
| 41 | Finance | Approval Finance | `/approval-finance` | `(protected)/approval-finance/page.tsx` |
| 42 | Finance | Pekerjaan Pesanan | `/finance/pekerjaan-pesanan` | `(protected)/finance/pekerjaan-pesanan/page.tsx` |
| 43 | Finance | Finalisasi Pekerjaan Pesanan | `/finance/finalisasi-pekerjaan-pesanan` | `(protected)/finance/finalisasi-pekerjaan-pesanan/page.tsx` |
| 44 | Finance | Laporan Produksi Harian | `/finance/laporan-produksi-harian` | `(protected)/finance/laporan-produksi-harian/page.tsx` |
| 45 | Finance | Laporan Barang Jadi | `/finance/laporan-barang-jadi` | `(protected)/finance/laporan-barang-jadi/page.tsx` |
| 46 | Finance | Pembelian Barang Gudang | `/finance/pembelian-gudang` | `(protected)/finance/pembelian-gudang/page.tsx` |
| 47 | Finance | Laporan Finance | `/finance/laporan` | `(protected)/finance/laporan/page.tsx` |
| 48 | Setting | — | `/setting` | `(protected)/setting/page.tsx` |
| 49 | Master | — | `/master` | `(protected)/master/page.tsx` |
| 50 | Analisa | Grafik | `/analisa/grafik` | `(protected)/analisa/grafik/page.tsx` |
| 51 | Analisa | Grafik CS | `/analisa/grafik-cs` | `(protected)/analisa/grafik-cs/page.tsx` |
| 52 | Analisa | Grafik Leads | `/analisa/grafik-leads` | `(protected)/analisa/grafik-leads/page.tsx` |
| 53 | Analisa | Line Jahit | `/analisa/line-jahit` | `(protected)/analisa/line-jahit/page.tsx` |
| 54 | Analisa | Progress Produksi | `/analisa/progress-produksi` | `(protected)/analisa/progress-produksi/page.tsx` |
| 55 | Analisa | Analisa CS | `/analisa/analisa-cs` | `(protected)/analisa/analisa-cs/page.tsx` |
| 56 | Analisa | Lap. Printing & Press | `/progress/pic-erick` | `app/progress/pic-erick/page.tsx` (publik) |
| 57 | Analisa | Lap. Cutting & Sewing | `/progress/pic-amboss` | `app/progress/pic-amboss/page.tsx` (publik) |
| 58 | Analisa | Lap. Finishing & Shipment | `/progress/pic-intan` | `app/progress/pic-intan/page.tsx` (publik) |
| 59 | Analisa | Lap. Design & Layouting | `/progress/pic-vina` | `app/progress/pic-vina/page.tsx` (publik) |
| 60 | Reseller | All Customer | `/analisa/all-customer` | `(protected)/analisa/all-customer/page.tsx` ⚠️ konvexa-light |
| 61 | Reseller | Data Reseller | `/analisa/data-reseller` | `(protected)/analisa/data-reseller/page.tsx` |
| 62 | Reseller | Order per Reseller | `/analisa/reseller-order` | `(protected)/analisa/reseller-order/page.tsx` |
| 63 | Reseller | Grafik Reseller | `/analisa/grafik-reseller` | `(protected)/analisa/grafik-reseller/page.tsx` |

### Halaman accessible tapi TIDAK di sidebar (jangan dilupakan)
| Grup | Route | Page file | Catatan |
|---|---|---|---|
| PPIC (di-comment) | `/monitoring-produksi` (+`/history`) | `(protected)/monitoring-produksi/…` | Masih bisa diakses via URL |
| PPIC (di-comment) | `/crm-deadline-lock` | `(protected)/crm-deadline-lock/page.tsx` | |
| PPIC (di-comment) | `/crm-finishing` (+`/history`) | `(protected)/crm-finishing/…` | |
| PPIC (di-comment) | `/laporan/produksi` | `(protected)/laporan/produksi/page.tsx` | |
| PPIC (di-comment) | `/laporan/penggunaan-bahan` | `(protected)/laporan/penggunaan-bahan/page.tsx` | |
| Analisa granular | `/analisa/progress-printing` `-press` `-cutting` `-steam` `-finishing` `-shipment` | `(protected)/analisa/progress-*/page.tsx` | Akses PIC granular |
| Detail | `/orders/[id]` | `(protected)/orders/[id]/page.tsx` | Rincian order |

### Halaman PUBLIK (layout sendiri, bukan AdminLayout)
| Route | Page file | Fungsi |
|---|---|---|
| `/` | `app/page.tsx` | **Login** (desain "cosmic/glow" sengaja selalu dark) |
| `/tracking/[noWorkOrder]` | `app/tracking/[noWorkOrder]/page.tsx` | **Tracking customer** (sengaja selalu light/beige) |
| `/progress` | `app/progress/page.tsx` | Index monitor |
| `/progress/all` | `app/progress/all/page.tsx` | Slideshow TV semua proses |
| `/progress/harian` `/telat` `/deadline` `/reject` | `app/progress/*/page.tsx` | Papan monitor/TV |
| `/progress/pic-erick` `-amboss` `-intan` `-vina` | `app/progress/pic-*/page.tsx` | Laporan visual per proses (dilink dari menu Analisa) |

> **Total: 63 entri sidebar + 11 halaman non-sidebar + 11 halaman publik.**

---

## C. UI/UX Problem Analysis

### P1 — Inkonsistensi tema (PRIORITAS UTAMA)
- **3 halaman hardcode LIGHT** meski app dark: `analisa/all-customer`, `produksi/progress-cust`, dan section baru di `dashboard` (Aktivitas Terbaru / Invoice Terbaru). Pakai `.kvx-surface bg-[#F5F6F8]`, `bg-white`, `text-slate-800`. → inilah "konten putih di shell gelap".
- Harus dikonversi ke dark sesuai token baru.

### P2 — Tak ada design token / primitive
- 10 warna surface hampir identik dipakai bergantian. Tidak ada `Card`, `Button`, `Input`, `Modal`, `Table` bersama → tiap halaman beda radius, padding, border, warna.
- Modal berbeda-beda: `ChangePasswordModal` `#1a1f35`, `PickerModal` `#111827`, `Wo4ForecastModal` `#0f172a`. Tidak seragam.

### P3 — Aksen ganda
- Biru (admin) vs indigo/ungu (`--color-primary #4f46e5`, checkbox `#6366f1`, DefaultLayout indigo). Perlu 1 aksen (biru `#3B82F6`).

### P4 — Hero header dekoratif tidak seragam
- Beberapa halaman (mis. Forecasting Bahan) punya "hero" gradient besar; halaman lain tidak. Page header tidak konsisten (judul, deskripsi, primary action).

### P5 — Form control default browser
- `<select>` mengandalkan `select option { background }` global; `<input type=date>` butuh class `.date-input` manual. Focus ring tidak seragam (`focus:border-blue-500/40` vs lainnya).

### P6 — State kosong / loading / error tidak seragam
- Empty state & skeleton ditulis ad-hoc per halaman (ada yang "Memuat data…", ada spinner, ada skeleton bar).

### P7 — Tabel padat
- Banyak tabel lebar (`min-w-[1000px]`+) tanpa pola sticky header / kolom prioritas / responsive yang konsisten.

### P8 — Light override rapuh
- Lapisan `!important` di globals.css harus di-maintain manual tiap ada warna baru. Rawan "ketinggalan" → area light tak sengaja.

---

## D. Design System Analysis (kondisi saat ini)

| Kategori | Temuan |
|---|---|
| Warna surface | 10 hex berbeda, tanpa token. |
| Aksen | 2 keluarga (biru + indigo). |
| Teks | slate-/zinc- campur (slate dominan, zinc di DefaultLayout/login). |
| Radius | `rounded-lg` / `rounded-xl` / `rounded-2xl` campur tanpa aturan. |
| Shadow | `shadow-lg shadow-blue-500/20` ad-hoc; banyak kartu tanpa shadow. |
| Border | `border-white/[0.06]` dominan (dark). |
| Spacing | `px-5 py-6` / `p-6` / `gap-3` bervariasi. |
| Typography | Poppins global; hierarki ukuran ad-hoc (`text-[22px]`, `text-xl`, `text-[13px]`). |
| Ikon | Heroicons inline SVG (konsisten set, ukuran `w-[18px]`). |

→ Rekomendasi tokenisasi penuh di **DESIGN_SYSTEM.md**.

---

## E. Redesign Roadmap (urutan pengerjaan Fase 3+)

Urutan dipilih: **fondasi dulu → halaman bermasalah → menu per menu (traffic tinggi dulu)**.

1. **Design system global** (DESIGN_SYSTEM.md → implement): token CSS variables dark, primitive bersama (Button, Card, Input, Select, Modal, Table, Badge, PageHeader, EmptyState, Skeleton). *Belum ubah halaman.*
2. **Shared layout**: `AdminLayout` (sidebar, topbar, content), konsolidasi warna ke token. Pertahankan logika `menuAccess`.
3. **Perbaikan tema mendesak** (hapus "konten putih"): konversi `all-customer`, `progress-cust`, section `dashboard` → dark token.
4. **Dashboard** (menu 1).
5. **Merchandiser** + submenu (CS Selling, Antrian Design, CS Order) (menu 2).
6. **Work Orders** + detail (menu 19).
7. **Gudang** (menu 20–24).
8. **Produksi** (menu 26–29).
9. **Progress Produksi** (menu 30–40).
10. **Finance** (menu 41–47).
11. **Admin PPIC** (menu 16–18).
12. **Quality Assurance** (menu 25).
13. **Analisa** (menu 50–59).
14. **Reseller** (menu 60–63).
15. **Setting & Master** (menu 48–49).
16. **Halaman publik**: login (tetap dark), tracking (tetap light — keputusan UX), papan monitor `/progress/*`.
17. **Final QA** (UI_QA_REPORT.md).

> Tiap menu: Inspect → Audit → Redesign → Functional preservation → Validasi (`npm run build` EXIT=0 + cek manual) sebelum lanjut.

---

## F. Risk Analysis — JANGAN RUSAK

Redesign = **UI only**. Logika bisnis/data WAJIB utuh.

| Area | File/mekanisme | Risiko bila rusak |
|---|---|---|
| Auth | `lib/auth-context.tsx`, `lib/session.ts`, `lib/hash.ts`, `/api/auth/*`, `ChangePasswordModal` | User tak bisa login / ganti password |
| Role & akses menu | `layout.tsx`: `ADMIN_NAV`, `MENU_HREF_MAP`, `hasHrefAccess`, `visibleChildren` | Menu bocor / hilang untuk role tertentu. **Jangan ubah nama/urutan menu tanpa izin.** |
| Data cutoff | `lib/data-cutoff.ts` (`isVisibleTanggalOrder`) | Data lama muncul/hilang salah |
| DB layer | `lib/db.ts`, `lib/api-db.ts`, `/api/db/[table]` | Semua CRUD |
| Migrasi | `lib/migrate.ts` | Skema DB |
| Produksi stage | `lib/advance-stage.ts` (`PROD_STAGES_ORDER`), `produksi/page.tsx` gate pelunasan (Shipment) | Workflow produksi, gate keuangan |
| SLA/durasi | `lib/produksi-durasi.ts` | Target selesai |
| Forecast/Pengeluaran | `wo_forecast`, `wo_forecast_bahan`, `wo_pengeluaran`, deduct stok | Rekap & stok gudang |
| Finance flow | `components/FinancePesananPage.tsx`, approval finance, bukti pembayaran | Pembayaran/approval |
| Toast/pagination/input | `lib/toast.tsx`, `lib/pagination.tsx`, `lib/decimal-input.tsx` | Dipakai lintas halaman — ubah hati-hati (perubahan mengena global) |
| Theme | `lib/theme-context.tsx` + globals.css light layer | Bila toggle light dipensiunkan, pastikan tidak ada halaman yang bergantung padanya |

**Aturan:** tidak menghapus fitur, tidak data dummy, tidak ubah endpoint/skema, tidak ubah logika akses. Validasi build tiap langkah.

---

## Keputusan terbuka (perlu konfirmasi Ezra sebelum Fase 3)
1. **Toggle "Mode Terang" dipertahankan atau dihapus?** Master prompt mau 1 identitas dark. Jika dihapus → bisa buang lapisan `!important` light (lebih bersih) kecuali login (dark) & tracking (light) yang di-freeze. Rekomendasi: **hapus toggle**, sisakan pengecualian login/tracking.
2. **Font**: tetap Poppins (sudah global, baru dipilih) atau ganti Inter/Geist (disebut di master prompt). Rekomendasi: **tetap Poppins**.
