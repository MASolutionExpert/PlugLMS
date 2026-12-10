import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import Providers from '@/components/Providers';
import './globals.css';

/** Vazirmatn, self-hosted (public/fonts, OFL license included); one variable file, all weights. */
const vazirmatn = localFont({
  src: '../public/fonts/Vazirmatn-Variable.woff2',
  weight: '100 900',
  display: 'swap',
  variable: '--font-vazir',
  fallback: ['Segoe UI', 'Tahoma', 'sans-serif'],
});

export const metadata: Metadata = {
  title: 'PlugLMS — سامانه آموزش سازمانی',
  description: 'سامانه آموزش سازمانی با وبینار PlugNmeet، آزمون‌ساز و ورود پیامکی OTP',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0F6B5C',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fa" dir="rtl" className={vazirmatn.variable}>
      <body className={vazirmatn.className}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
