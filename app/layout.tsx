import type { Metadata } from 'next';
import { ConfigProvider } from 'antd';
import faIR from 'antd/locale/fa_IR';
import './globals.css';

export const metadata: Metadata = {
  title: 'PlugLMS — سامانه آموزش سازمانی',
  description: 'سامانه آموزش سازمانی با وبینار PlugNmeet، آزمون‌ساز و ورود پیامکی OTP',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fa" dir="rtl">
      <body>
        <ConfigProvider locale={faIR} direction="rtl">
          {children}
        </ConfigProvider>
      </body>
    </html>
  );
}
