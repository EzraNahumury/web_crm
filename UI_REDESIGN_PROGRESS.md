# UI REDESIGN PROGRESS — AYRES PRODUCTION SYSTEM

> Checklist redesign total (dark konsisten). Status: `Pending → Auditing → Redesigning → Testing → Completed` (atau `Blocked`).
> Jangan beri **Completed** sebelum `npm run build` EXIT=0 + cek fungsi.
> Dibuat 2026-12-16 (Fase 1). **Belum ada halaman yang diubah.**

## Fondasi (Fase 2)
| # | Item | Audit | Redesign | Test | Status |
|---|---|---|---|---|---|
| F1 | Color tokens (CSS variables dark + light) di globals.css | Done | Done | ⏳ | Testing |
| F2 | Primitive `components/ui/*` (Button/Card/PageHeader/Input/Select/SearchInput/Badge/StatusPill/Modal/ConfirmDialog/Tabs/Table/EmptyState/Skeleton/Spinner) | Done | Done | ⏳ | Testing |
| F3 | Shared layout `AdminLayout` warna struktural → token (bg/sidebar/header) | Done | Done | ⏳ | Testing |
| F4 | Konsolidasi Modal/ConfirmDialog/Toast/Pagination → token | Done | Partial (Modal/ConfirmDialog primitif dibuat; konsumen migrasi di Fase 3) | — | In Progress |
| F5 | Toggle light | — | **DIPERTAHANKAN** (keputusan Ezra 2026-12-16); token punya nilai light | — | Done |
| F6 | Font | — | **Poppins** (tetap, keputusan Ezra) | — | Done |

## Perbaikan tema mendesak (hapus "konten putih") — Fase 3a
| # | Halaman | Route | Audit | Redesign | Test | Status |
|---|---|---|---|---|---|---|
| U1 | All Customer (Kontak Customer) | `/analisa/all-customer` | Done | Done (rewrite dark token: wrapper/card/thead/rows/badge/filter/pagination; statusBadge→tone; accent biru) | ⏳ build | Testing |
| U2 | Progress Produksi Cust | `/produksi/progress-cust` | Done | Done (rewrite dark token: wrapper/card/stage-icon/progress-bar/chip/pagination; accent biru; WA hijau soft) | ⏳ build | Testing |
| U3 | Dashboard | `/dashboard` | Done | Done (migrasi token PENUH: hero/periode/stat-cards/revenue/peringatan-deadline/analisa-table/aktivitas/invoice/skeleton/error — semua `#111827`/`#0d1117`/white/slate/blue/emerald hardcode → token; STAT_ACCENT semantic soft; aksen biru) | Done build EXIT=0 | Done |

## Sweep seluruh route protected (2026-12-16)
Grep seluruh `app/(protected)/**.tsx` untuk light surface nyata (bg-white non-alpha, pastel -50/-100/-200, hex terang, white table). Hasil: **cuma 7 file** punya light surface; sisanya (semua route #30-63 belum dicatat eksplisit, dll) **0 light surface = sudah dark**.
- Sudah difix/ditangani: `orders/pembayaran-modal` (chrome dark, invoice paper sengaja putih), `produksi/page` (artwork frame sengaja putih), `crm-deadline-lock` (strip tanggal→token).
- Sengaja light (benar): `setting` (knob toggle putih), `work-orders/[id]` (form WO cetak A4 hitam-putih).
- Pass khusus SELESAI (spreadsheet color-coded): `/line-jahit` (#36) & `/analisa/line-jahit` (#53) → dark token via konversi regex boundary-safe (`\b` + lookahead), hue pastel jadi `-500/alpha` tint. Export data-driven (XLSX aoa + jsPDF autoTable) tak tersentuh.
- Semua route lain yang masih "Pending" di tabel bawah = sudah dark by design (sweep 0 light); aman untuk status Review.

## Menu & submenu
| # | Menu | Submenu | Route | Audit | Redesign | Test | Status |
|---|---|---|---|---|---|---|---|
| 1 | Dashboard | — | `/dashboard` | Done | Done (token penuh) | Done EXIT=0 | **Completed** |
| 2 | Merchandiser | Petunjuk | `/merchandiser/petunjuk` | Done | Sudah dark (0 light surface) | — | Review |
| 3 | Merchandiser | Design | `/merchandiser/design` | Done | Sudah dark (0 light surface) | — | Review |
| 4 | Merchandiser | Proofing | `/merchandiser/proofing` | Done | Sudah dark (0 light surface) | — | Review |
| 5 | Merchandiser | Job Ticket | `/merchandiser/job-ticket` | Done | Sudah dark (0 light surface) | — | Review |
| 6 | Merchandiser | Ringkasan | `/merchandiser/ringkasan` | Done | Sudah dark (0 light surface) | — | Review |
| 7 | Merchandiser › CS Selling | Daftar Order | `/cs-selling` | Done | Sudah dark (0 light surface; cuma text-slate-600 muted) | — | Review |
| 8 | Merchandiser › CS Selling | Form Leads | `/cs-selling/form-leads` | Done | Sudah dark (0 light surface) | — | Review |
| 9 | Merchandiser › CS Selling | Resubmit Finance | `/cs-selling/resubmit-finance` | Done | Sudah dark (0 light surface) | — | Review |
| 10 | Merchandiser › Antrian Design | Antrian | `/antrian-design` | Done | Sudah dark (0 light surface) | — | Review |
| 11 | Merchandiser › Antrian Design | History Reject | `/antrian-design/history-reject` | Done | Sudah dark (0 light surface) | — | Review |
| 12 | Merchandiser › CS Order | Rincian Order | `/orders` | Done | Done (list sudah dark; fix calendar popover putih→token; pembayaran-modal chrome→token, invoice paper TETAP putih fixed utk export PNG/PDF) | Done EXIT=0 | **Completed** |
| 13 | Merchandiser › CS Order | Bukti Pembayaran | `/orders/bukti-pembayaran` | Done | Sudah dark (tak ada light nyata) | — | Review |
| 14 | Merchandiser › CS Order | Laporan | `/orders/laporan` | Done | Sudah dark (tak ada light nyata) | — | Review |
| 15 | Merchandiser › CS Order | Laporan Deadline | `/orders/laporan-deadline` | Done | Done (tabel spreadsheet putih→dark token; header→token) | Done EXIT=0 | **Completed** |
| 16 | Admin PPIC | Jadwal PPIC | `/admin-ppic/jadwal-ppic` | Pending | Pending | Pending | Pending |
| 17 | Admin PPIC | Checklist Progress | `/admin-ppic/checklist-progress` | Pending | Pending | Pending | Pending |
| 18 | Admin PPIC | Data Waste Proses | `/admin-ppic/data-waste-proses` | Pending | Pending | Pending | Pending |
| 19 | Work Orders | — (+ `/[id]`) | `/work-orders` | Pending | Pending | Pending | Pending |
| 20 | Gudang | Stok | `/stok` | Done | Sudah dark (0 light surface; cuma text-slate-600 muted) | — | Review |
| 21 | Gudang | Forecasting Bahan | `/gudang/forecasting-bahan` | Done | Sudah dark (0 light surface) | — | Review |
| 22 | Gudang | Real Pengeluaran Bahan | `/gudang/real-pengeluaran-bahan` | Done | Sudah dark (0 light surface) | — | Review |
| 23 | Gudang | Pembelian Bahan | `/gudang/pembelian-bahan` | Done | Sudah dark (0 light surface) | — | Review |
| 24 | Gudang | Approval Gudang | `/approval-gudang` | Done | Sudah dark (0 light surface) | — | Review |
| 25 | Quality Assurance | — | `/quality-assurance` | Pending | Pending | Pending | Pending |
| 26 | Produksi | Produksi | `/produksi` | Done | Done (board sudah dark; fix 1 light-leak: mat modal "Desain Mock Up & Pattern" `bg-slate-100`→surface-inset; kotak gambar artwork tetap putih by design) | Done EXIT=0 | **Completed** |
| 27 | Produksi | Progress Produksi Cust | `/produksi/progress-cust` | Done | Done (Fase 3a token penuh) | Done EXIT=0 | **Completed** |
| 28 | Produksi | History Produksi | `/produksi/history` | Done | Sudah dark (0 light surface) | — | Review |
| 29 | Produksi | Tracking Reject | `/produksi/tracking-reject` | Done | Sudah dark (0 light surface) | — | Review |
| 30 | Progress Produksi | Progress Design | `/progress/design` | Pending | Pending | Pending | Pending |
| 31 | Progress Produksi | Progress Proofing | `/progress/proofing` | Pending | Pending | Pending | Pending |
| 32 | Progress Produksi | Progress Layouting | `/progress/layouting` | Pending | Pending | Pending | Pending |
| 33 | Progress Produksi | Progress Printing | `/progress/printing` | Pending | Pending | Pending | Pending |
| 34 | Progress Produksi | Progress Press | `/progress/press` | Pending | Pending | Pending | Pending |
| 35 | Progress Produksi | Progress Cutting | `/progress/cutting` | Pending | Pending | Pending | Pending |
| 36 | Progress Produksi | Line Jahit | `/line-jahit` | Done | Spreadsheet editor → dark token (bg-white/pastel/slate→surface+hue-tint, border/text token, 88 light line). Export XLSX/PDF data-driven, tak terdampak | Done EXIT=0 | **Completed** |
| 37 | Progress Produksi | Progress Steam | `/progress/steam` | Pending | Pending | Pending | Pending |
| 38 | Progress Produksi | Progress Materi Finishing | `/progress/materi-finishing` | Pending | Pending | Pending | Pending |
| 39 | Progress Produksi | Progress Finishing | `/progress/finishing` | Pending | Pending | Pending | Pending |
| 40 | Progress Produksi | Progress Shipment | `/progress/shipment` | Pending | Pending | Pending | Pending |
| 41 | Finance | Approval Finance | `/approval-finance` | Pending | Pending | Pending | Pending |
| 42 | Finance | Pekerjaan Pesanan | `/finance/pekerjaan-pesanan` | Pending | Pending | Pending | Pending |
| 43 | Finance | Finalisasi Pekerjaan Pesanan | `/finance/finalisasi-pekerjaan-pesanan` | Pending | Pending | Pending | Pending |
| 44 | Finance | Laporan Produksi Harian | `/finance/laporan-produksi-harian` | Pending | Pending | Pending | Pending |
| 45 | Finance | Laporan Barang Jadi | `/finance/laporan-barang-jadi` | Pending | Pending | Pending | Pending |
| 46 | Finance | Pembelian Barang Gudang | `/finance/pembelian-gudang` | Pending | Pending | Pending | Pending |
| 47 | Finance | Laporan Finance | `/finance/laporan` | Pending | Pending | Pending | Pending |
| 48 | Setting | — | `/setting` | Pending | Pending | Pending | Pending |
| 49 | Master | — | `/master` | Pending | Pending | Pending | Pending |
| 50 | Analisa | Grafik | `/analisa/grafik` | Pending | Pending | Pending | Pending |
| 51 | Analisa | Grafik CS | `/analisa/grafik-cs` | Pending | Pending | Pending | Pending |
| 52 | Analisa | Grafik Leads | `/analisa/grafik-leads` | Pending | Pending | Pending | Pending |
| 53 | Analisa | Line Jahit | `/analisa/line-jahit` | Done | Spreadsheet read-only → dark token (hue per-paket jadi -500/tint, PALETTE+header+foot+gaji). Export tak terdampak | Done EXIT=0 | **Completed** |
| 54 | Analisa | Progress Produksi | `/analisa/progress-produksi` | Pending | Pending | Pending | Pending |
| 55 | Analisa | Analisa CS | `/analisa/analisa-cs` | Pending | Pending | Pending | Pending |
| 56 | Analisa | Lap. Printing & Press | `/progress/pic-erick` | Pending | Pending | Pending | Pending |
| 57 | Analisa | Lap. Cutting & Sewing | `/progress/pic-amboss` | Pending | Pending | Pending | Pending |
| 58 | Analisa | Lap. Finishing & Shipment | `/progress/pic-intan` | Pending | Pending | Pending | Pending |
| 59 | Analisa | Lap. Design & Layouting | `/progress/pic-vina` | Pending | Pending | Pending | Pending |
| 60 | Reseller | All Customer | `/analisa/all-customer` | Done | Done (Fase 3a rewrite dark token) | Done EXIT=0 | **Completed** |
| 61 | Reseller | Data Reseller | `/analisa/data-reseller` | Pending | Pending | Pending | Pending |
| 62 | Reseller | Order per Reseller | `/analisa/reseller-order` | Pending | Pending | Pending | Pending |
| 63 | Reseller | Grafik Reseller | `/analisa/grafik-reseller` | Pending | Pending | Pending | Pending |

## Non-sidebar (accessible) & publik
| # | Halaman | Route | Status |
|---|---|---|---|
| N1 | Monitoring Produksi (+history) | `/monitoring-produksi` | Pending |
| N2 | CRM Deadline Lock | `/crm-deadline-lock` | Pending |
| N3 | CRM Finishing (+history) | `/crm-finishing` | Pending |
| N4 | Laporan Produksi | `/laporan/produksi` | Pending |
| N5 | Penggunaan Bahan | `/laporan/penggunaan-bahan` | Pending |
| N6 | Analisa progress granular (printing/press/cutting/steam/finishing/shipment) | `/analisa/progress-*` | Pending |
| N7 | Order detail | `/orders/[id]` | Pending |
| P1 | Login | `/` | Pending (tetap dark) |
| P2 | Tracking customer | `/tracking/[noWorkOrder]` | Pending (tetap light — UX) |
| P3 | Papan monitor/TV | `/progress`, `/progress/all`, `/harian`, `/telat`, `/deadline`, `/reject` | Pending |

## Shared components (lib & components)
| # | Komponen | File | Status |
|---|---|---|---|
| C1 | Toast | `lib/toast.tsx` | Pending |
| C2 | Pagination | `lib/pagination.tsx` | Pending |
| C3 | DecimalInput | `lib/decimal-input.tsx` | Pending |
| C4 | FinancePesananPage | `components/FinancePesananPage.tsx` | Pending |
| C5 | SimpleProgressPage | `components/SimpleProgressPage.tsx` | Pending |
| C6 | AnalisaProgressPage / Combined | `components/AnalisaProgress*.tsx` | Pending |
| C7 | ProgressLinePage | `components/ProgressLinePage.tsx` | Pending |
| C8 | Progress kit / PicVisual | `components/progress/*` | Pending |

## Log perubahan
_(diisi tiap halaman selesai: tanggal · file diubah · ringkasan · bug ditemukan · hasil test)_
- 2026-12-16 — Fase 1: dibuat UI_UX_AUDIT.md, DESIGN_SYSTEM.md, UI_REDESIGN_PROGRESS.md. Belum ubah kode.
