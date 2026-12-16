# DESIGN SYSTEM — AYRES PRODUCTION SYSTEM

> Konsep: **Modern Enterprise SaaS — Minimalist Dark Interface.**
> Referensi kualitas: Linear, Vercel, Stripe, shadcn/ui. Dark konsisten, bersih, hemat dekorasi.
> Status: **proposal Fase 2** (belum diimplementasi ke kode). Font **Poppins** dipertahankan.

---

## 1. Prinsip
1. **Satu sumber warna** → CSS variables (token), bukan hex arbitrary per halaman.
2. **Dark-first**. Pengecualian hanya karena alasan UX jelas (login = dark; tracking customer = light).
3. **Primitive reusable** — semua halaman pakai komponen yang sama.
4. Hemat gradient/glassmorphism. Aksen dipakai terukur, bukan di semua elemen.
5. Informasi > dekorasi. Nyaman dipakai berjam-jam.
6. Konsisten: radius, spacing, shadow, border, typography terstandar.

---

## 2. Color Tokens (dark)

Didefinisikan sebagai CSS variables di `:root` pada `app/globals.css`, dikonsumsi via util Tailwind arbitrary `bg-[var(--surface)]` ATAU util semantik. Acuan dari master prompt + rekonsiliasi warna existing.

```css
:root {
  /* Background & surface */
  --bg:            #0B0F19;  /* page background (was #09090b/#0a0e17) */
  --sidebar:       #0D1320;  /* sidebar + header (was #0c1120/#0a0e17) */
  --surface-1:     #141C2B;  /* card/panel utama (was #111827/#0f172a/#141a2e) */
  --surface-2:     #192335;  /* panel sekunder / header tabel (was #1a1f35/#0f1626) */
  --surface-inset: #0D1117;  /* input / inset / <option> */
  --hover:         #202D42;  /* hover surface */

  /* Border */
  --border:        #263449;  /* border utama */
  --border-soft:   rgba(255,255,255,0.06); /* divider halus */

  /* Text */
  --text:          #F1F5F9;  /* primary */
  --text-muted:    #94A3B8;  /* secondary */
  --text-subtle:   #64748B;  /* muted / metadata */

  /* Accent & semantic (SATU keluarga aksen: biru) */
  --accent:        #3B82F6;  /* primary accent (buang indigo #4f46e5/#6366f1) */
  --accent-hover:  #2563EB;
  --accent-soft:   rgba(59,130,246,0.12);
  --success:       #10B981;
  --warning:       #F59E0B;
  --danger:        #EF4444;
  --info:          #38BDF8;
}
```

### Pemetaan hex lama → token (untuk konversi)
| Hex lama | Token |
|---|---|
| `#09090b`, `#0a0e17` | `--bg` |
| `#0c1120` | `--sidebar` |
| `#111827`, `#0f172a`, `#141a2e` | `--surface-1` |
| `#1a1f35`, `#0f1626` | `--surface-2` |
| `#0d1117` | `--surface-inset` |
| indigo `#4f46e5` / `#6366f1`, zinc-indigo avatar | `--accent` (biru) |
| `.kvx-surface #F5F6F8`, `bg-white` (3 halaman konvexa) | `--surface-1` / `--surface-2` (konversi ke dark) |

---

## 3. Typography
- Font: **Poppins** (`--font-poppins`). Mono: Geist Mono (`--font-geist-mono`).
- Skala (hierarki tetap, bukan semua besar):

| Peran | Ukuran / weight |
|---|---|
| Page title | `text-xl` (20px) / `font-bold` |
| Section title | `text-base` (16px) / `font-semibold` |
| Card title | `text-sm` (14px) / `font-semibold` |
| Body | `text-sm` (14px) / `font-normal` |
| Supporting | `text-[13px]` / `text-[var(--text-muted)]` |
| Label | `text-xs` / `font-medium uppercase tracking-wide` |
| Table heading | `text-[11px]` / `font-semibold uppercase tracking-wider` / `--text-subtle` |
| Metadata | `text-[11px]` / `--text-subtle` |

---

## 4. Spacing, Radius, Shadow, Border
- **Spacing scale:** 4 / 8 / 12 / 16 / 20 / 24. Padding kartu `p-5`; gap grid `gap-4`; padding sel tabel `px-4 py-3`.
- **Radius:** kontrol kecil (badge/button/input) `rounded-lg` (8px); kartu/panel `rounded-xl` (12px); modal `rounded-2xl` (16px). **Tidak campur sembarangan.**
- **Shadow:** kartu flat (andalkan border). Elevasi hanya untuk modal/dropdown: `shadow-2xl shadow-black/40`. Tombol primary boleh `shadow-lg shadow-[var(--accent)]/20`.
- **Border:** `border border-[var(--border)]` untuk kartu; divider `--border-soft`.

---

## 5. Komponen primitif (yang harus dibuat/dirapikan)

Lokasi usul: `components/ui/*`. Yang sudah ada dievaluasi dulu (jangan duplikat).

| Komponen | Status | Catatan |
|---|---|---|
| `Button` (variant: primary/secondary/ghost/danger; size sm/md) | **baru** | Ganti tombol hardcode |
| `Card` / `Panel` | **baru** | `--surface-1` + border + radius-xl |
| `PageHeader` (title, desc, breadcrumb opsional, actions) | **baru** | Seragamkan header |
| `Input` / `Textarea` | **baru** | focus ring `--accent`, bg `--surface-inset` |
| `Select` | **baru** | styled, bukan default browser |
| `SearchInput` | **baru** | ikon kaca pembesar kiri |
| `DateInput` | **ada** (`.date-input` global) | bungkus jadi komponen |
| `Modal` / `Dialog` | **konsolidasi** | 3 modal berbeda → 1 shell (`--surface-2`, radius-2xl) |
| `ConfirmDialog` | **ada** (duplikat beberapa tempat) | satukan |
| `Drawer` | **ada** (`animate-slide-in-right`) | tokenize |
| `Table` (head/row/cell, sticky head, empty, loading) | **baru** | pola tabel seragam |
| `Pagination` | **ada** (`lib/pagination.tsx`) | tokenize warna |
| `Badge` / `StatusPill` | **baru** | status produksi/finance seragam |
| `Tabs` | **baru** | mis. RekapModal, tracking-reject |
| `Toast` | **ada** (`lib/toast.tsx`) | tokenize |
| `EmptyState` | **baru** | ikon + judul + hint + action |
| `Skeleton` | **baru** | loading bar seragam |
| `Tooltip` | **baru** | ganti `title=""` native di tempat penting |

### Kontrak visual ringkas
- **Button primary:** `bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white rounded-lg px-4 py-2 text-sm font-semibold`.
- **Card:** `bg-[var(--surface-1)] border border-[var(--border)] rounded-xl`.
- **Input:** `bg-[var(--surface-inset)] border border-[var(--border)] rounded-lg px-3 py-2 text-sm text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)]`.
- **Table head:** `bg-[var(--surface-2)] text-[var(--text-subtle)] text-[11px] uppercase tracking-wider`.
- **StatusPill:** soft bg semantik + dot (success/warning/danger/info/neutral).

---

## 6. Interaksi & animasi (terukur)
- Transisi warna `transition-colors` 150ms untuk hover.
- Modal/drawer: fade + scale/slide halus (sudah ada `animate-toast-in`, `animate-slide-in-right`, `fadeIn`).
- Hover row tabel: `hover:bg-[var(--hover)]`.
- Hindari animasi yang mengganggu kerja (no parallax berat, no auto-motion di area data).

---

## 7. Dark/Light strategy
- **Default dark** lewat token (tanpa selector).
- Keputusan terbuka (lihat audit §Keputusan): **hapus toggle light** → buang lapisan `!important` light (kecuali `.login-page` dark-freeze & `.tracking-page` light). ATAU pertahankan toggle (maintenance tinggi).
- Jika toggle dipertahankan: light mode diturunkan dari token (`[data-theme="light"] { --bg: … }`) BUKAN ratusan override per-class.

---

## 8. Aturan konversi (saat redesign tiap halaman)
1. Ganti hex surface → token sesuai tabel §2.
2. Ganti tombol/kartu/input/modal/tabel ad-hoc → primitive §5.
3. Samakan page header → `PageHeader`.
4. Aksen indigo/ungu → `--accent` biru.
5. Hapus hero gradient berlebihan; sisakan header ringkas.
6. Pastikan tidak ada `bg-white`/`#F5F6F8` tersisa (kecuali tracking).
7. Jangan sentuh handler data / props / endpoint.
8. `npm run build` EXIT=0 tiap halaman.
