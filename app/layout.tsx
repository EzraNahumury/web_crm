import type { Metadata, Viewport } from 'next';
import { Poppins } from 'next/font/google';
import './globals.css';
import { AuthProvider } from '@/lib/auth-context';
import { ToastProvider } from '@/lib/toast';
import { ThemeProvider } from '@/lib/theme-context';

// Font global = Poppins (mengikuti gaya konvexa). Dimuat sebagai CSS var
// --font-poppins; globals.css memetakan --font-sans ke var ini.
const poppins = Poppins({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-poppins',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Produksi Manager – AYRES',
  description: 'Sistem Manajemen Produksi',
  appleWebApp: { capable: true, statusBarStyle: 'black-translucent', title: 'AYRES' },
};

// Viewport dipisah (Next 15). IZINKAN pinch-zoom (maximumScale 5, userScalable)
// — sebelumnya maximum-scale=1 + user-scalable=no mengunci zoom, bikin konten
// mungil (banyak text-[10px]) tak terbaca di tablet/HP (lapor: iPad 11").
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  themeColor: '#09090b',
};

// Pre-hydration theme script — prevents flash of wrong theme
const themeInitScript = `(function(){try{var t=localStorage.getItem('theme');document.documentElement.setAttribute('data-theme', t==='light'?'light':'dark');}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" data-theme="dark">
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className={`${poppins.variable} antialiased`}>
        <ThemeProvider>
          <AuthProvider><ToastProvider>{children}</ToastProvider></AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
