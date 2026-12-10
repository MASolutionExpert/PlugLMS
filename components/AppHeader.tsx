'use client';

import { Avatar, Button, Typography } from 'antd';
import { LogoutOutlined } from '@ant-design/icons';
import BrandMark from './BrandMark';

const { Text } = Typography;

/** Slim top bar for participant-facing pages: brand, user, logout. */
export default function AppHeader({
  userName,
  onLogout,
}: {
  userName: string;
  onLogout: () => void;
}) {
  return (
    <header
      style={{
        background: 'var(--surface)',
        borderBottom: '1px solid var(--line)',
        position: 'sticky',
        top: 0,
        zIndex: 20,
      }}
    >
      <div
        className="app-content"
        style={{
          padding: '0 16px',
          height: 60,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <BrandMark size={32} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, lineHeight: 1.3 }}>سامانه آموزش</div>
          <Text type="secondary" style={{ fontSize: 12 }}>
            PlugLMS
          </Text>
        </div>
        <Avatar style={{ background: 'var(--brand-soft)', color: 'var(--brand)', fontWeight: 600 }}>
          {userName.trim().charAt(0)}
        </Avatar>
        <Button type="text" icon={<LogoutOutlined />} onClick={onLogout} aria-label="خروج" />
      </div>
    </header>
  );
}
