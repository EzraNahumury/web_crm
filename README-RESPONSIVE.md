# Responsive AYRES CRM: HP, iPad, Desktop

24 Desember 2026. Ringkasan hasil audit dan perbaikan tampilan di semua menu.
Detail per halaman: [RESPONSIVE_AUDIT.md](RESPONSIVE_AUDIT.md).

**Status:** 91 halaman sudah diperbaiki dan lolos uji di simulasi Chromium.
Belum diuji di iPhone, iPad, atau Safari asli.

## Akar masalah dan perbaikan

| Masalah | Penyebab | Perbaikan |
|---|---|---|
| Tabel tidak bisa digeser | Area konten dikunci arah horizontal sejak commit `d8d3f7b` (regresi dari fitur scrollbar dasar window) | Kunci dilepas. Scrollbar dasar window tetap ada dan bisa digeser jari |
| Kolom tabel terpotong | Tabel di dalam kartu tanpa wadah geser | Wadah geser per tabel, tepi kanan memudar selama masih ada kolom |
| iPad landscape sempit | Menu samping memakan 244px | Jadi tombol menu di layar sentuh di bawah 1280px. Laptop tidak berubah |
| Tombol header terpotong | Judul dan tombol dipaksa sebaris | Turun baris mengikuti ruang yang ada |
| Tombol Simpan di luar layar | Modal lebih tinggi dari layar HP landscape | Modal bisa digulir sampai tombolnya |
| Akun lihat-saja tidak bisa menggeser WO 2 dan WO 4 | Penguncian edit ikut mematikan geser | Yang dikunci hanya isinya |
| Kalender ACC, Export, dan Sort tertutup | Menu ikut terpotong tabel atau keluar layar | Menu tampil di atas halaman dan selalu di dalam layar |
| Invoice terjepit saat diexport dari HP | Lembar menyempit mengikuti layar | Lebar minimal 700px, digeser |

## Hasil uji

| Pengujian | Sebelum | Sesudah |
|---|---|---|
| Halaman dengan elemen terpotong, sentuh (16 ukuran) | 47 | 0 |
| Halaman dengan elemen terpotong, desktop (5 ukuran) | 17 | 0 |
| Tabel yang tidak bisa digeser sampai kolom terakhir (3 ukuran) | 22 | 0 |
| Halaman dengan tombol modal tidak terjangkau | 4 | 0 |

Tombol Kembalikan untuk SPV Produksi tetap tampil di 6 ukuran layar. Export
invoice di 844, 820, dan 1440px identik dengan versi lama. API, database, dan
dependency tidak berubah.

## Sebelum dan sesudah

Data di gambar fiktif.

![HP portrait](docs/responsive/hp-390.jpg)
![HP landscape](docs/responsive/hp-landscape-844.jpg)
![iPad portrait](docs/responsive/ipad-820.jpg)
![iPad landscape](docs/responsive/ipad-1180.jpg)

## Yang masih harus dicek manual

1. iPhone Safari: geser tabel CS Order, Line Jahit, dan WO 1 sampai WO 4 sampai kolom terakhir, portrait dan landscape.
2. iPhone Safari: ketik di kolom isian (halaman tidak boleh membesar) dan simpan dari modal saat keyboard terbuka.
3. iPhone Safari: buka menu Sort, sentuh area kosong, menu harus tertutup.
4. iPad: portrait, landscape, dan Split View.
5. iPad: seret urutan kolom WO 2 dan pakai kotak hijau isi cepat.
6. iPhone dari ikon Home Screen: header tidak tertutup jam.
7. Android Chrome: ulangi nomor 1 dan 2.

## Untuk developer

- Header halaman atau kartu: pakai kelas `.title-row`.
- Tombol ikon kecil: tambah kelas `.tap` supaya area sentuhnya lebih lebar.
- Menu atau kalender kecil: pakai `Floating` dari `lib/floating.tsx`.
- Tabel lebar: bungkus dengan `overflow-x-auto`, jangan `overflow-hidden`.
- Jangan pasang `overflow-x-hidden` di `<main>`, atau `inert` di wadah geser.
- Cek halaman kapan saja: tempel isi `scripts/cek-overflow.js` di Console browser.
