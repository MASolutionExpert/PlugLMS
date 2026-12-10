'use client';

import { App as AntApp, ConfigProvider } from 'antd';
import faIR from 'antd/locale/fa_IR';
import type { ReactNode } from 'react';
import { antdTheme } from '@/lib/theme';

/** The one place where locale, RTL and the design tokens are applied. */
export default function Providers({ children }: { children: ReactNode }) {
  return (
    <ConfigProvider locale={faIR} direction="rtl" theme={antdTheme}>
      <AntApp style={{ minHeight: 'inherit' }}>{children}</AntApp>
    </ConfigProvider>
  );
}
