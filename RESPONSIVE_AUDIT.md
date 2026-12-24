# Audit Responsive AYRES CRM

Tanggal audit: 24 Desember 2026. Versi yang diaudit: commit `208b4e4` (isi produksi saat audit).

## 1. Ringkasan

**Status: 91 halaman sudah diperbaiki dan diuji ulang di simulasi Chromium. Belum diuji di iPhone, iPad, atau Safari asli (daftar uji di bagian 9).** Tabel dan angka pertama di bawah adalah kondisi sebelum perbaikan; hasil sesudahnya ada di bagian 5, 6, dan 8.

91 halaman (seluruh menu, submenu, halaman tersembunyi, dan halaman publik) dibuka satu per satu di 16 ukuran layar sentuh dan 5 ukuran desktop, total 1.911 pengukuran. Setelah itu 149 modal, tab, dan panel dibuka lewat klik asli, dan setiap tabel lebar digeser dengan gerakan jari.

| Prioritas | Jumlah halaman | Arti |
|---|---|---|
| Critical | 18 | Data atau tombol tidak bisa dijangkau sama sekali |
| High | 21 | Kontrol terpotong atau bertumpuk |
| Medium | 9 | Sebagian elemen terpotong, fungsi utama masih jalan |
| Low | 33 | Tata letak aman, hanya zoom otomatis iOS atau target sentuh kecil |
| Tidak ada masalah | 10 | |

Keluhan "tabel tidak bisa digeser" terbukti, dan penyebabnya dua:

1. Area konten utama dikunci `overflow-x-hidden` sejak commit `d8d3f7b` (24 Desember), saat scrollbar horizontal di dasar window dibuat. Di layar sentuh, isi yang lebih lebar dari layar jadi terpotong permanen. Ini regresi dari perubahan kami sendiri, bukan masalah lama.
2. Sebagian tabel dibungkus kartu `overflow-hidden` tanpa wadah geser. Ini masalah lama.

## 2. Metode dan keterbatasan

- Aplikasi dijalankan lokal dari build produksi dengan database uji terpisah berisi data fiktif. Database asli dan server produksi tidak disentuh.
- Browser: Chromium 147 lewat Playwright, mode sentuh (`hasTouch`, `isMobile`, `pointer: coarse`) dan mode desktop (`pointer: fine`).
- Uji geser memakai event sentuh asli (`touchStart`, `touchMove`, `touchEnd`) dan selalu diawali kontrol pada halaman polos, supaya alat yang tidak bekerja tidak terbaca sebagai tabel terkunci.
- **Belum diuji di perangkat fisik, Safari iOS, Safari iPadOS, maupun WebKit.** Semua hasil di dokumen ini berasal dari simulasi Chromium. Perilaku khusus Safari (toolbar yang mengecilkan layar, zoom otomatis saat mengetik, area notch) hanya bisa dipastikan di perangkat asli. Daftar uji manual ada di bagian 9.

Ukuran layar sentuh: 320×568, 360×800, 390×844, 844×390, 600×960, 640×900, 768×1024, 820×1180, 900×1200, 960×1280, 1024×768, 1024×1366, 1100×800, 1180×820, 1200×850, 1366×1024. Desktop: 1024×768, 1100×800, 1280×800, 1440×900, 1920×1080.

## 3. Susunan tampilan

- Next.js 16 (App Router), React 19, Tailwind v4. Tidak ada `tailwind.config`; semua token warna ada di `app/globals.css`, tema gelap sebagai default dan tema terang lewat `[data-theme="light"]`.
- `app/(protected)/layout.tsx` memegang sidebar, header, dan `<main>`. Yang bergulir adalah `<main>`, bukan window.
- Sidebar 244px tampil tetap mulai lebar 1024px, di bawah itu jadi drawer. Akibatnya di iPad landscape (1024–1180) ruang konten tinggal 732–888px, padahal kelas `lg:` di halaman menghitung lebar layar penuh.
- Primitif bersama ada di `components/ui/*` dan `lib/pagination.tsx`, tetapi sebagian besar halaman menulis header, modal, dan pembungkus tabel sendiri dengan kelas yang disalin.

## 4. Akar masalah

| Kode | Akar masalah | Lokasi | Dampak terukur | Prioritas | Rencana perbaikan |
|---|---|---|---|---|---|
| A | `<main>` dikunci `overflow-x-hidden` | `app/(protected)/layout.tsx`, `ContentScroll` | Uji A/B geser jari di 390px: terkunci 0 dari 459px, dengan `auto` sampai ujung. Kena 11 halaman | Critical | Kembalikan ke `auto`, scrollbar bawaan arah horizontal disembunyikan agar tidak dobel, lalu benahi isi yang melebar di tiap halaman |
| B | Tabel di kartu `overflow-hidden` tanpa wadah geser | Line Jahit, Analisa Line Jahit, WO 3, Deadline Lock, laporan PIC, Setting, modal Pembelian Bahan dan Rekap Bahan | Tabel 313–824px di wadah 228–340px | Critical | Tambah wadah geser di sekitar tabel, header tetap sejajar |
| C | Header halaman: `lg:flex-row` + grup tombol `shrink-0` di dalam kartu `overflow-hidden` | Pola yang disalin di 43 header | Tombol terpotong sampai 565px di 1024px, masih 149px di desktop 1440px | High | Satu kelas bersama yang membungkus berdasarkan ruang yang ada, bukan lebar layar |
| D | Grup tombol pagination tidak bisa turun baris | `lib/pagination.tsx` | Terpotong 16–144px di 320–390px | Medium | Perbaiki di komponen bersama |
| E | Modal tanpa batas tinggi, diposisikan di tengah | Stok, Work Orders, Real Pengeluaran, Antrian Design, Setting, dan modal lain dengan pola sama | Tombol Simpan dan Batal di luar layar di 844×390 (dan 320×568, 1024×768 untuk Stok) | Critical | Batas tinggi + gulir di dalam modal lewat satu kelas bersama |
| F | Judul dan tombol sebaris tanpa ruang turun baris | Header seksi Antrian Design, tab Work Order, CS Order, kartu progress | Judul gepeng, tombol menimpa teks | High | Baris dibuat bisa membungkus |
| G | Lembar kerja berukuran tetap | Lembar Spesifikasi WO 1 (`340px 1fr 240px`) | Kolom kanan hilang sampai 640px | Critical | Lembar tetap utuh di dalam wadah geser |
| H | Tombol hanya muncul saat kursor di atasnya | WO 2: ganti nama kolom, ukuran huruf, hapus kolom | Tidak terlihat di layar sentuh, tapi tetap bisa tersentuh | High | Tampilkan selalu bila perangkat tidak punya hover |
| I | Huruf input di bawah 16px | 69 halaman | Safari iPhone memperbesar halaman saat mengetik | Medium | 16px khusus layar ponsel |
| J | Strip scrollbar dasar window memakai scrollbar bawaan | `ContentScroll` | Di layar sentuh tebalnya 0px: kosong dan tidak bisa dipegang | High | Gambar pegangan sendiri bila scrollbar bawaan tidak punya tebal |
| K | Tinggi layout `100vh` | `app/(protected)/layout.tsx` | Tidak bisa dibuktikan di Chromium; di Safari iOS bagian bawah lazim tertutup toolbar | Medium | `100dvh` |
| L | Sidebar tetap di iPad landscape | `app/(protected)/layout.tsx` | 244px dari 1024–1180px habis untuk menu | High | Drawer bila perangkat sentuh dan lebar di bawah 1280px; desktop tidak berubah |
| M | Papan TV tanpa tata letak layar kecil | `components/progress/kit.tsx`, `/progress/all`, `/progress/harian`, `/progress/telat` | 7 kolom dipaksa di 320–390px, angka terpotong | High | Susunan bertumpuk khusus layar kecil, tampilan TV tetap |
| N | Target sentuh di bawah 24px | 23 halaman | Sulit ditekan | Low | Perbesar area tekan di perangkat sentuh |
| O | Tidak ada tanda bahwa tabel masih berlanjut ke kanan | Semua tabel lebar | Pengguna mengira kolom hilang | High | Tepi memudar otomatis selama masih ada kolom di sisi itu |
| P | `inert` dipasang di pembungkus wadah geser | Work Order, akun lihat-saja | WO 2 dan WO 4 tidak bisa digeser jari (0px), WO 2 juga tidak dengan roda mouse | Critical | Kunci dipindah ke isi, wadah geser tetap aktif |
| Q | Menu `absolute` di dalam wadah geser | Kalender ACC dan Export di CS Order, Sort di Antrian Design | Kalender baris bawah tidak terlihat sama sekali, juga di 1440px | High | Komponen `lib/floating.tsx`: dirender di luar tabel dan dijepit ke layar |
| R | Lembar invoice menyempit mengikuti layar | `orders/pembayaran-modal.tsx` | Export dari HP berukuran 664×3488, dari laptop 1792×2624; 5 kolom isian di bawah 40px | High | Lembar minimal 700px dan digeser |
| S | Penutup menu memakai `mousedown` | 12 tempat | Safari iPhone lazim tidak mengirimnya saat area kosong disentuh; tidak bisa dibuktikan di Chromium | Medium | `pointerdown` |
| T | Jam dirender di server | Papan TV | Error hydration di console | Low | Jam baru diisi di browser |

Yang sudah benar dan tidak perlu diubah: 172 tabel lebar yang punya wadah geser sendiri terbukti bisa digeser sampai kolom terakhir tanpa ikut menggeser halaman, dan tidak ada halaman yang melebar di level dokumen.

## 5. Hasil per halaman

<!-- tabel:mulai -->

**Dashboard**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 1 | `/dashboard` | "7 lewat deadline" terpotong 18px | F I | 320 | Medium | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |

**Merchandiser**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 2 | `/merchandiser/petunjuk` | tidak ada | - | - | - | Selesai | bersih di 21 viewport |
| 3 | `/merchandiser/design` | pagination terpotong 72px | D I | 320, 360, 390 | Medium | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 4 | `/merchandiser/proofing` | pagination terpotong 72px | D I | 320, 360, 390 | Medium | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 5 | `/merchandiser/job-ticket` | header: "Muat / Buat" terpotong 29px | C I | 320 | High | Selesai | bersih di 21 viewport |
| 6 | `/merchandiser/ringkasan` | tidak ada | - | - | - | Selesai | bersih di 21 viewport |

**CS Selling**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 7 | `/cs-selling` | pagination terpotong 144px | D I | 320, 360, 390 | Medium | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 8 | `/cs-selling/form-leads` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 1 tabel sampai ujung |
| 9 | `/cs-selling/resubmit-finance` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |

**Antrian Design**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 10 | `/antrian-design` | isi melebar 166px dari layar, terkunci; modal "Batalkan": tombol tak terjangkau | A E I N | 320, 360, 390, 844 | Critical | Selesai | bersih di 21 viewport |
| 11 | `/antrian-design/history-reject` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |

**CS Order**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 12 | `/orders` | pagination terpotong 144px; tombol bertumpuk: Semua Status Baru Proses x × Export | D F I N | 320, 360, 390 | High | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 13 | `/orders/bukti-pembayaran` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport |
| 14 | `/orders/laporan` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 1 tabel sampai ujung |
| 15 | `/orders/laporan-deadline` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 0 tabel sampai ujung |
| 16 | `/orders/20` | tata letak aman | N | - | Low | Selesai | bersih di 21 viewport; geser sentuh 0 tabel sampai ujung |

**Admin PPIC**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 17 | `/admin-ppic/jadwal-ppic` | tata letak aman | I N | - | Low | Selesai | bersih di 21 viewport; geser sentuh 12 tabel sampai ujung |
| 18 | `/admin-ppic/checklist-progress` | tidak ada | - | - | - | Selesai | bersih di 21 viewport |
| 19 | `/admin-ppic/data-waste-proses` | tidak ada | - | - | - | Selesai | bersih di 21 viewport |

**Work Orders**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 20 | `/work-orders` | isi melebar 183px dari layar, terkunci; pagination terpotong 108px; modal "Buat WO dari Order": tombol tak terjangkau | A D E I | 320, 360, 390, 844 | Critical | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 21 | `/work-orders/1` | isi melebar 5px dari layar, terkunci | A N | 320 | High | Selesai | bersih di 21 viewport |
| 22 | `/work-orders/1?tab=wo1` | isi melebar 362px dari layar, terkunci | A N | 320, 360, 390, 600, 640 | Critical | Selesai | bersih di 21 viewport |
| 23 | `/work-orders/1?tab=wo2` | isi melebar 188px dari layar, terkunci; tombol bertumpuk: Ubah nama kolom × A+ | A F I N | 320–1920 | Critical | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 24 | `/work-orders/1?tab=wo3` | tabel 517px di wadah 270px tak bisa digeser; isi melebar 72px dari layar, terkunci | A B I N | 320, 360, 390 | Critical | Selesai | bersih di 21 viewport; geser sentuh 1 tabel sampai ujung |
| 25 | `/work-orders/1?tab=wo4` | isi melebar 160px dari layar, terkunci | A I N | 320, 360, 390 | Critical | Selesai | bersih di 21 viewport; geser sentuh 1 tabel sampai ujung |

**Gudang**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 26 | `/stok` | header: "PERIODE PDF (OPS.)" terpotong 62px; modal "BARANG MASUK 280": tombol tak terjangkau | C E I | 320, 360, 844, 1024 | Critical | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 27 | `/gudang/forecasting-bahan` | header: "Buat Forecasting" terpotong 140px; pagination terpotong 20px; modal "Rekap Bahan": tabel terkunci | B C D I | 320, 390, 1024, 1100 | Critical | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 28 | `/gudang/real-pengeluaran-bahan` | isi melebar 29px dari layar, terkunci; pagination terpotong 92px; modal "Buat Pengeluaran": tombol tak terjangkau | A D E I N | 320, 360, 390, 844 | Critical | Selesai | bersih di 21 viewport; geser sentuh 5 tabel sampai ujung |
| 29 | `/gudang/report-real-pengeluaran-bahan` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 10 tabel sampai ujung |
| 30 | `/gudang/pembelian-bahan` | pagination terpotong 20px; modal "Buat Formulir": tabel terkunci; modal "Lihat detail": tabel terkunci | B D I | 320, 390 | Critical | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 31 | `/approval-gudang` | tidak ada | - | - | - | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |

**Quality Assurance**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 32 | `/quality-assurance` | tidak ada | - | - | - | Selesai | bersih di 21 viewport |

**Produksi**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 33 | `/produksi` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport |
| 34 | `/produksi/progress-cust` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 35 | `/produksi/history` | tata letak aman | I N | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 36 | `/produksi/tracking-reject` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport |

**Progress Produksi**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 37 | `/progress/design` | header: "Bulan Ini" terpotong 565px | C I N | 1024–1440 | High | Selesai | bersih di 21 viewport; geser sentuh 1 tabel sampai ujung |
| 38 | `/progress/proofing` | header: "Bulan Ini" terpotong 565px | C I N | 1024–1440 | High | Selesai | bersih di 21 viewport; geser sentuh 1 tabel sampai ujung |
| 39 | `/progress/layouting` | header: "Bulan Ini" terpotong 565px; "Majukan → Barang Jadi - Si" terpotong 17px | C F I | 320–1440 | High | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 40 | `/progress/printing` | header: "Bulan Ini" terpotong 565px; "Majukan → Barang Jadi - Si" terpotong 17px | C F I N | 320–1440 | High | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 41 | `/progress/press` | header: "Bulan Ini" terpotong 565px; "Tambah" terpotong 78px | C F I N | 320–1440 | High | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 42 | `/progress/cutting` | header: "Bulan Ini" terpotong 565px; "Majukan → Barang Jadi - Si" terpotong 17px | C F I | 320–1440 | High | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 43 | `/line-jahit` | tabel 824px di wadah 270px tak bisa digeser; isi melebar 529px dari layar, terkunci; header: "Tambah Header" terpotong 106px | A B C I N | 320–1100 | Critical | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 44 | `/progress/steam` | header: "Bulan Ini" terpotong 565px; "Majukan → Barang Jadi - Si" terpotong 17px | C F I | 320–1440 | High | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 45 | `/progress/materi-finishing` | header: "Bulan Ini" terpotong 565px | C I | 1024–1440 | High | Selesai | bersih di 21 viewport; geser sentuh 1 tabel sampai ujung |
| 46 | `/progress/finishing` | header: "Bulan Ini" terpotong 565px; "Majukan → Barang Jadi - Si" terpotong 17px | C F I | 320–1440 | High | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 47 | `/progress/shipment` | header: "Bulan Ini" terpotong 565px; "Majukan → Barang Jadi - Si" terpotong 17px | C F I | 320–1440 | High | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |

**Finance**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 48 | `/approval-finance` | pagination terpotong 16px | D I | 320 | Medium | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 49 | `/finance/pekerjaan-pesanan` | pagination terpotong 52px | D I | 360, 390 | Medium | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 50 | `/finance/finalisasi-pekerjaan-pesanan` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 51 | `/finance/laporan-produksi-harian` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 5 tabel sampai ujung |
| 52 | `/finance/laporan-barang-jadi` | header: "2026-12-24" terpotong 104px | C I | 320, 360, 390 | High | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 53 | `/finance/pembelian-gudang` | pagination terpotong 20px | D I | 320 | Medium | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 54 | `/finance/laporan` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |

**Setting**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 55 | `/setting` | tab "Kelola Users": tabel terkunci | B I N | 320, 390 | Critical | Selesai | bersih di 21 viewport |

**Master**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 56 | `/master` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 0 tabel sampai ujung |

**Analisa**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 57 | `/analisa/grafik` | header: "2026-11-25" terpotong 168px | C I | 320, 640, 1024, 1100, 1180 | High | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 58 | `/analisa/grafik-cs` | header: "Bulan Ini" terpotong 41px | C I | 320 | High | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 59 | `/analisa/grafik-leads` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 60 | `/analisa/line-jahit` | tabel 790px di wadah 270px tak bisa digeser; isi melebar 496px dari layar, terkunci | A B I | 320–1024 | Critical | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 61 | `/analisa/progress-produksi` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 62 | `/analisa/analisa-cs` | header: "Hari Ini" terpotong 168px; "100.0%" terpotong 56px | C F I | 320, 360, 1024, 1100, 1180 | High | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 63 | `/progress/pic-erick` | tabel 399px di wadah 228px tak bisa digeser | B | 320, 360, 390 | Critical | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 64 | `/progress/pic-amboss` | tabel 403px di wadah 228px tak bisa digeser | B | 320, 360, 390 | Critical | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 65 | `/progress/pic-intan` | tabel 402px di wadah 228px tak bisa digeser | B | 320, 360, 390 | Critical | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 66 | `/progress/pic-vina` | tabel 401px di wadah 228px tak bisa digeser | B | 320, 360, 390 | Critical | Selesai | bersih di 21 viewport; geser sentuh 0 tabel sampai ujung |

**Reseller**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 67 | `/analisa/all-customer` | pagination terpotong 84px; "›" terpotong 14px | D F I N | 320, 360, 390 | Medium | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 68 | `/analisa/data-reseller` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 69 | `/analisa/reseller-order` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 2 tabel sampai ujung |
| 70 | `/analisa/grafik-reseller` | tidak ada | - | - | - | Selesai | bersih di 21 viewport; geser sentuh 1 tabel sampai ujung |

**Tidak tampil di sidebar (URL langsung)**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 71 | `/monitoring-produksi` | header: "Semua" terpotong 47px | C I N | 320, 360 | High | Selesai | bersih di 21 viewport; geser sentuh 4 tabel sampai ujung |
| 72 | `/monitoring-produksi/history` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 73 | `/crm-deadline-lock` | tabel 652px di wadah 270px tak bisa digeser | B I | 320, 360, 390, 600, 640 | Critical | Selesai | bersih di 21 viewport; geser sentuh 5 tabel sampai ujung |
| 74 | `/crm-finishing` | tata letak aman | I N | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 75 | `/crm-finishing/history` | tata letak aman | I N | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 76 | `/laporan/produksi` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 77 | `/laporan/penggunaan-bahan` | pagination terpotong 55px | D I | 320, 360 | Medium | Selesai | bersih di 21 viewport; geser sentuh 4 tabel sampai ujung |
| 78 | `/analisa/progress-printing` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 79 | `/analisa/progress-press` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 80 | `/analisa/progress-cutting` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 81 | `/analisa/progress-steam` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 82 | `/analisa/progress-finishing` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |
| 83 | `/analisa/progress-shipment` | tata letak aman | I | - | Low | Selesai | bersih di 21 viewport; geser sentuh 3 tabel sampai ujung |

**Publik**

| # | Halaman | Masalah sebelum | Akar | Lebar terdampak | Prioritas | Status | Hasil uji sesudah |
|---|---|---|---|---|---|---|---|
| 84 | `/` | tata letak aman | I N | - | Low | Selesai | bersih di 21 viewport |
| 85 | `/tracking/[hash]` | tata letak aman | N | - | Low | Selesai | bersih di 21 viewport |
| 86 | `/progress` | tidak ada | - | - | - | Selesai | bersih di 21 viewport |
| 87 | `/progress/all` | isi melebar 15px dari layar, terkunci; "TARGET ✓" terpotong 102px; tombol bertumpuk: Layouting × › | M | 320–1920 | High | Selesai | bersih di 21 viewport |
| 88 | `/progress/harian` | isi melebar 13px dari layar, terkunci; "TARGET ✓" terpotong 104px | M | 320–1920 | High | Selesai | bersih di 21 viewport |
| 89 | `/progress/reject` | tidak ada | - | - | - | Selesai | bersih di 21 viewport |
| 90 | `/progress/deadline` | tidak ada | - | - | - | Selesai | bersih di 21 viewport |
| 91 | `/progress/telat` | "JUMLAH" terpotong 40px | M | 320, 360, 390 | High | Selesai | bersih di 21 viewport |

<!-- tabel:selesai -->

## 6. Modal, tab, dan panel

86 modal dan 63 tab atau panel dibuka di 320, 390, 844 (landscape), 820, 1024, dan 1180px.

| Halaman | Modal | Masalah | Status |
|---|---|---|---|
| `/stok` | Barang Masuk, Barang Keluar | Tombol Simpan dan Batal di luar layar di 320×568, 844×390, 1024×768 | Selesai |
| `/work-orders` | Buat WO dari Order | Tombol di luar layar di 844×390 | Selesai |
| `/gudang/real-pengeluaran-bahan` | Buat Pengeluaran | Tombol di luar layar di 320×568 dan 844×390 | Selesai |
| `/antrian-design` | Batalkan | Tombol di luar layar di 844×390 | Selesai |
| `/gudang/pembelian-bahan` | Buat Formulir, Lihat detail | Tabel barang terpotong 97–461px di 320 dan 390 | Selesai |
| `/gudang/forecasting-bahan` | Rekap Bahan | Kolom PCS terpotong 93–163px di 320 dan 390 | Selesai |

Uji ulang sesudah perbaikan: 113 modal dan 58 panel dibuka, tidak ada tombol yang tak terjangkau. Pengujian ini juga menemukan masalah yang tidak muncul di audit awal, semuanya sudah diperbaiki: modal Broadcast, Input Bahan di Real Pengeluaran, detail Pembelian Gudang di Finance, tombol Simpan Forecasting di 320px, kepala Target vs Realisasi di Analisa Line Jahit, dan tombol Barang CS di Master.

## 7. Urutan pengerjaan

1. Tata letak global: tinggi layar, sidebar, header, area konten, strip scrollbar.
2. Komponen bersama: wadah tabel, header halaman, pagination, modal, input.
3. Per menu, sesuai urutan sidebar.
4. Uji ulang penuh di semua ukuran, build produksi, lint, dan pemeriksaan tipe.

## 8. Catatan pengerjaan dan hasil uji

| Pengujian | Sebelum | Sesudah |
|---|---|---|
| Halaman dengan isi keluar layar (sentuh, 91 × 16 ukuran) | 12 | 0 |
| Halaman dengan elemen terpotong (sentuh) | 47 | 0 |
| Halaman dengan elemen terpotong (desktop, 91 × 5 ukuran) | 17 | 0 |
| Tabel yang tidak bisa digeser jari sampai kolom terakhir (390, 844 landscape, 820) | 22 | 0 (189 tabel sampai ujung) |
| Halaman dengan modal yang tombolnya tidak terjangkau | 4 | 0 |
| Halaman dengan input di bawah 16px di ukuran HP | 69 | 0 |

Uji lain di build produksi lokal: 34 cek fungsi (isi cepat WO 2, kalender, Sort, Export, akun lihat-saja), 33 cek strip scrollbar dan sidebar, 12 cek tombol Kembalikan untuk SPV Produksi, dan 16 ukuran sentuh dalam tema terang. Semuanya lulus. `tsc` bersih, lint tidak bertambah dari 114 masalah lama, `npm run build` berhasil.

Desktop: papan TV sama persis di 27 dari 33 tampilan; 6 sisanya berbeda hanya karena lencana "TARGET ✓" yang dulu terpotong kini turun baris. Export invoice di 844, 820, dan 1440px identik per piksel dengan versi lama. Dari HP hasilnya sekarang 1400×2624.

Regresi yang muncul saat pengerjaan dan sudah diperbaiki: papan Monitoring Produksi sempat tidak bisa digeser karena `overscroll-behavior: contain` dipasang di wadah bersarang. Aturan itu sekarang hanya ada di `<main>`.

Sengaja tidak diubah: akun lihat-saja tidak bisa berpindah tab spesifikasi WO 1 dan form WO 4 (perilaku lama), beberapa kotak centang di tabel berukuran 20px, dan logo putih di lembar invoice.

Gambar sebelum dan sesudah ada di `docs/responsive/` (data fiktif). Jumlah order di gambar berbeda karena uji fungsi mengubah data uji.

Pemeriksaan ulang kapan saja: tempel isi `scripts/cek-overflow.js` di Console browser pada halaman yang ingin dicek.

## 9. Uji manual di perangkat fisik

Belum dikerjakan. Prioritas dari atas:

1. iPhone Safari: geser tabel di CS Order, Line Jahit, dan WO 1 sampai WO 4 sampai kolom terakhir, potret dan landscape.
2. iPhone Safari: ketik di kolom isian, halaman tidak boleh membesar sendiri. Buka modal, tampilkan keyboard, tombol Simpan harus tetap bisa dicapai.
3. iPhone Safari: buka menu Sort atau kalender lalu sentuh area kosong, menu harus tertutup.
4. iPad: potret, landscape, dan Split View. Menu samping harus jadi tombol di bawah 1280px.
5. iPad: seret urutan kolom WO 2 (tidak bisa diuji di simulasi) dan pakai kotak hijau isi cepat.
6. Aplikasi dibuka dari ikon Home Screen iPhone: pastikan header tidak tertutup jam. Bila tertutup, ganti `statusBarStyle` di `app/layout.tsx` menjadi `black`.
7. Android Chrome: ulangi nomor 1 dan 2.
