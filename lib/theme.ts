import type { ThemeConfig } from 'antd';

/**
 * The single design-token source for the app: a quiet, organizational system.
 * Deep viridian brand, green-tinted ink, hairline borders instead of heavy shadows.
 */
export const antdTheme: ThemeConfig = {
  token: {
    colorPrimary: '#0F6B5C',
    colorInfo: '#0F6B5C',
    colorLink: '#0F6B5C',
    colorTextBase: '#1C2B27',
    colorTextSecondary: '#5E6E69',
    colorTextDescription: '#5E6E69',
    colorBgLayout: '#F4F6F5',
    colorBorder: '#D9E1DE',
    colorBorderSecondary: '#E7ECEA',
    borderRadius: 8,
    controlHeight: 36,
    fontSize: 14,
    fontFamily: "var(--font-vazir), 'Vazirmatn', 'Segoe UI', Tahoma, sans-serif",
    boxShadow: '0 1px 2px rgba(28, 43, 39, 0.05), 0 4px 16px rgba(28, 43, 39, 0.06)',
    boxShadowSecondary: '0 8px 28px rgba(28, 43, 39, 0.12)',
  },
  components: {
    Layout: {
      headerBg: '#FFFFFF',
      headerHeight: 60,
      bodyBg: '#F4F6F5',
      siderBg: '#FFFFFF',
    },
    Menu: {
      itemBg: 'transparent',
      itemSelectedBg: '#E7F1EE',
      itemSelectedColor: '#0F6B5C',
      itemActiveColor: '#0F6B5C',
      itemHoverBg: '#F0F4F3',
      itemHeight: 40,
      itemMarginInline: 8,
      itemBorderRadius: 8,
      activeBarBorderWidth: 0,
    },
    Table: {
      headerBg: '#F7F9F8',
      headerColor: '#41514C',
      cellPaddingBlock: 12,
      borderColor: '#E7ECEA',
    },
    Button: {
      fontWeight: 500,
      primaryShadow: 'none',
      defaultShadow: 'none',
    },
    Card: {
      paddingLG: 20,
    },
    Segmented: {
      itemSelectedBg: '#FFFFFF',
      trackBg: '#EEF2F1',
    },
    Modal: {
      titleFontSize: 16,
    },
    Tag: {
      borderRadiusSM: 6,
    },
  },
};
