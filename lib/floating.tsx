'use client';

import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

const GAP = 6;  // jarak panel ke tombolnya
const EDGE = 8; // jarak minimum panel ke tepi layar

/**
 * Panel kecil (menu, kalender) yang menempel ke tombolnya.
 *
 * Dirender di <body>. Panel `absolute` di dalam tabel terpotong wadah gulir
 * tabelnya, dan di header yang turun baris `right-0` membuatnya keluar layar.
 * Di sini posisinya selalu dijepit ke dalam layar dan mengikuti tombol saat
 * halaman digulir.
 */
export function Floating({ anchor, align = 'left', children }: {
  anchor: RefObject<HTMLElement | null>;
  align?: 'left' | 'right';
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const place = () => {
      const panel = panelRef.current;
      if (!panel || !anchor.current) return;
      const a = anchor.current.getBoundingClientRect();
      const w = panel.offsetWidth;
      const h = panel.offsetHeight;
      const maxLeft = document.documentElement.clientWidth - w - EDGE;
      const maxTop = window.innerHeight - h - EDGE;
      const below = a.bottom + GAP;
      const above = a.top - GAP - h;
      const left = align === 'right' ? a.right - w : a.left;
      const top = below > maxTop && above >= EDGE ? above : below;
      panel.style.left = `${Math.max(EDGE, Math.min(left, maxLeft))}px`;
      panel.style.top = `${Math.max(EDGE, Math.min(top, maxTop))}px`;
      // Hanya bila panel lebih tinggi dari layar; overflow memotong bayangannya.
      panel.style.overflowY = panel.scrollHeight > panel.clientHeight ? 'auto' : '';
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [anchor, align]);

  return createPortal(
    // pointerdown berhenti di sini: penutup "klik di luar" milik pemanggil memasang
    // listener di document dan akan menganggap isi panel sebagai luar.
    <div ref={panelRef} onPointerDown={e => e.stopPropagation()}
      className="fixed z-50 max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)]">
      {children}
    </div>,
    document.body,
  );
}
