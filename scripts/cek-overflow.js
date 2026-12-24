/*
 * Pemeriksa overflow horizontal untuk satu halaman.
 *
 * Cara pakai: buka halamannya, tempel seluruh isi berkas ini di Console
 * DevTools. Untuk iPhone/iPad asli: sambungkan ke Mac, lalu pakai Web Inspector
 * Safari. Ulangi setelah mengganti ukuran layar atau memutar perangkat.
 *
 * Yang dilaporkan:
 *   1. halaman yang melebar ke samping,
 *   2. elemen yang terpotong dan tidak terjangkau dengan menggeser,
 *   3. tabel lebar yang tidak bisa digeser sampai kolom terakhir.
 * Tabel yang lebih lebar dari layar tetapi bisa digeser bukan masalah.
 */
(() => {
  const TOLERANSI = 2; // px, pembulatan sub-piksel
  const layar = document.documentElement.clientWidth;
  const gaya = e => getComputedStyle(e);
  const nama = e => [e.tagName.toLowerCase(), ...String(e.className?.baseVal ?? e.className).split(/\s+/).filter(Boolean).slice(0, 4)].join('.');
  const bisaDigeser = e => /auto|scroll/.test(gaya(e).overflowX) && e.scrollWidth > e.clientWidth + 1;
  const terlihat = e => {
    const r = e.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && gaya(e).visibility !== 'hidden' && gaya(e).opacity !== '0' && !e.closest('[aria-hidden="true"]');
  };

  // Siapa yang memotong elemen ini? null = terlihat utuh, terjangkau dengan
  // digeser, atau memang disingkat dengan "...".
  const pemotong = e => {
    let { left, right } = e.getBoundingClientRect();
    let singkat = gaya(e).textOverflow === 'ellipsis';
    let melayang = gaya(e).position === 'fixed';
    for (let a = e.parentElement; a && a !== document.body && !melayang; a = a.parentElement) {
      const s = gaya(a);
      singkat ||= s.textOverflow === 'ellipsis';
      if (s.overflowX !== 'visible') {
        const r = a.getBoundingClientRect();
        const px = Math.max(right - r.right, r.left - left);
        if (px > TOLERANSI) {
          if (!bisaDigeser(a)) return singkat ? null : { oleh: nama(a), px: Math.round(px) };
          ({ left, right } = r);
        }
      }
      melayang = s.position === 'fixed';
    }
    const px = Math.max(right - layar, -left);
    // Laci menu yang sedang tertutup sengaja berada di luar layar.
    return px > TOLERANSI && !e.closest('aside') ? { oleh: 'tepi layar', px: Math.round(px) } : null;
  };

  const elemen = [];
  for (const e of document.querySelectorAll('button, input, select, textarea, a, img, th, td, h1, h2, h3, p, span, label')) {
    const p = terlihat(e) && pemotong(e);
    if (p) elemen.push({ elemen: nama(e), teks: (e.innerText || e.value || e.placeholder || '').trim().slice(0, 40), ...p });
  }

  const tabel = [...document.querySelectorAll('table')].filter(terlihat).flatMap(t => {
    const baris = [...t.rows].sort((a, b) => b.cells.length - a.cells.length)[0];
    const akhir = baris?.cells[baris.cells.length - 1];
    if (!akhir) return [];
    let wadah = t.parentElement;
    while (wadah && !bisaDigeser(wadah)) wadah = wadah.parentElement;
    if (!wadah) return pemotong(akhir) ? [{ tabel: baris.innerText.slice(0, 40), lebar: t.scrollWidth, masalah: 'tidak punya wadah geser' }] : [];
    const semula = wadah.scrollLeft;
    wadah.scrollLeft = wadah.scrollWidth;
    const sampaiUjung = akhir.getBoundingClientRect().right <= Math.min(wadah.getBoundingClientRect().right, layar) + TOLERANSI;
    wadah.scrollLeft = semula;
    return sampaiUjung ? [] : [{ tabel: baris.innerText.slice(0, 40), lebar: t.scrollWidth, masalah: 'kolom terakhir tidak terjangkau' }];
  });

  const main = document.querySelector('main');
  const hasil = {
    layar: `${layar}x${innerHeight}`,
    halamanMelebar: document.documentElement.scrollWidth - layar,
    kontenMelebar: main ? main.scrollWidth - main.clientWidth : 0,
    elemen,
    tabel,
  };
  hasil.aman = hasil.halamanMelebar <= TOLERANSI && hasil.kontenMelebar <= TOLERANSI && !elemen.length && !tabel.length;
  console.log(hasil.aman ? '%cAman: tidak ada overflow' : '%cAda masalah overflow', `font-weight:bold;color:${hasil.aman ? 'green' : 'red'}`, hasil);
  if (elemen.length) console.table(elemen);
  if (tabel.length) console.table(tabel);
  return hasil;
})();
