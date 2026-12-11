'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Avatar, Button, Drawer, Grid, Layout, Menu, Tag, Typography, message } from 'antd';
import {
  BookOutlined,
  HistoryOutlined,
  LogoutOutlined,
  MenuOutlined,
  SettingOutlined,
  SolutionOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { api } from '@/lib/api-client';
import { can, clearSession, getSession, type SessionUser } from '@/lib/session';
import UsersPanel from './UsersPanel';
import CoursesPanel from './CoursesPanel';
import SettingsPanel from './SettingsPanel';
import AuditPanel from './AuditPanel';
import BrandMark from './BrandMark';

const { Header, Sider, Content } = Layout;
const { Title, Text } = Typography;

type ViewKey = 'users' | 'staff' | 'courses' | 'settings' | 'audit';

const VIEW_META: Record<ViewKey, { title: string; description: string }> = {
  staff: { title: 'کارمندان', description: 'اپراتورها و مدیران سامانه' },
  users: { title: 'کاربران', description: 'کاربران سازمان، نقش‌ها و دسترسی‌ها' },
  courses: { title: 'دوره‌ها', description: 'دوره‌ها، اتاق‌های وبینار و شرکت‌کنندگان' },
  settings: { title: 'تنظیمات', description: 'پیامک، وبینار و نگهداشت داده‌ها' },
  audit: { title: 'رفت‌وآمد سیستم', description: 'رویدادهای ثبت‌شده در سامانه' },
};

const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: 'سوپر ادمین',
  ADMIN: 'اپراتور',
  PARTICIPANT: 'کاربر',
};

export default function DashboardShell() {
  const router = useRouter();
  const screens = Grid.useBreakpoint();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [view, setView] = useState<ViewKey>('courses');
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    const session = getSession();
    if (!session) {
      router.replace('/');
      return;
    }
    setUser(session.user);
    if (session.user.roles.includes('SUPER_ADMIN') || can('courses.view') || can('courses.manage')) {
      setView('courses');
    } else if (can('users.manage')) {
      setView('users');
    } else if (can('settings.manage')) {
      setView('settings');
    } else if (can('audit.view')) {
      setView('audit');
    }
  }, [router]);

  const logout = async () => {
    const session = getSession();
    try {
      if (session) await api.post('/api/auth/logout', { refreshToken: session.refreshToken });
    } catch {
      // A failed logout call must not block clearing the local session.
    }
    clearSession();
    message.success('از حساب خارج شدید');
    router.replace('/');
  };

  if (!user) return null;

  const isSuperAdmin = user.roles.includes('SUPER_ADMIN');

  const navItems = (
    [
      isSuperAdmin && can('users.manage') && { key: 'staff', icon: <SolutionOutlined />, label: 'کارمندان' },
      can('users.manage') && { key: 'users', icon: <TeamOutlined />, label: 'کاربران' },
      (can('courses.view') || can('courses.manage')) && { key: 'courses', icon: <BookOutlined />, label: 'دوره‌ها' },
      can('settings.manage') && { key: 'settings', icon: <SettingOutlined />, label: 'تنظیمات' },
      can('audit.view') && { key: 'audit', icon: <HistoryOutlined />, label: 'رفت‌وآمد سیستم' },
    ] as { key: ViewKey; icon: ReactNode; label: string }[]
  ).filter(Boolean);

  const panels: Partial<Record<ViewKey, ReactNode>> = {
    staff: <UsersPanel scope="staff" />,
    users: <UsersPanel scope="participants" />,
    courses: <CoursesPanel />,
    settings: <SettingsPanel />,
    audit: <AuditPanel />,
  };

  const brand = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '18px 16px 14px' }}>
      <BrandMark size={34} />
      <div>
        <div style={{ fontWeight: 600, fontSize: 15, lineHeight: 1.3 }}>سامانه آموزش</div>
        <Text type="secondary" style={{ fontSize: 12 }}>
          PlugLMS · پنل مدیریت
        </Text>
      </div>
    </div>
  );

  const userBlock = (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '12px 16px',
        borderTop: '1px solid var(--line)',
      }}
    >
      <Avatar style={{ background: 'var(--brand-soft)', color: 'var(--brand)', fontWeight: 600 }}>
        {user.fullName.trim().charAt(0)}
      </Avatar>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {user.fullName}
        </div>
        <div style={{ marginTop: 2 }}>
          {user.roles.map((role) => (
            <Tag key={role} style={{ marginInlineEnd: 4, fontSize: 11, lineHeight: '18px' }}>
              {ROLE_LABEL[role] ?? role}
            </Tag>
          ))}
        </div>
      </div>
      <Button type="text" size="small" icon={<LogoutOutlined />} onClick={logout} aria-label="خروج" />
    </div>
  );

  const menu = (
    <Menu
      mode="inline"
      selectedKeys={[view]}
      items={navItems}
      onClick={({ key }) => {
        setView(key as ViewKey);
        setNavOpen(false);
      }}
      style={{ borderInlineEnd: 0, paddingBlock: 4 }}
    />
  );

  const meta = VIEW_META[view];

  return (
    <Layout style={{ minHeight: '100dvh' }}>
      {screens.lg && (
        <Sider
          width={248}
          theme="light"
          style={{
            borderInlineEnd: '1px solid var(--line)',
            position: 'sticky',
            top: 0,
            height: '100dvh',
            overflow: 'auto',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100%' }}>
            {brand}
            {menu}
            <div style={{ marginTop: 'auto' }}>{userBlock}</div>
          </div>
        </Sider>
      )}
      <Layout>
        <Header
          style={{
            background: 'var(--surface)',
            borderBottom: '1px solid var(--line)',
            display: 'flex',
            flexWrap: 'nowrap',
            alignItems: 'center',
            gap: 12,
            paddingInline: screens.lg ? 24 : 12,
            paddingBlock: 8,
            lineHeight: 1.3,
            height: 'auto',
            minHeight: 56,
            position: 'sticky',
            top: 0,
            zIndex: 20,
          }}
        >
          {!screens.lg && (
            <Button type="text" icon={<MenuOutlined />} onClick={() => setNavOpen(true)} aria-label="منو" />
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <Title
              level={5}
              style={{
                margin: 0,
                lineHeight: 1.4,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {meta.title}
            </Title>
          </div>
          {!screens.md && <BrandMark size={28} />}
        </Header>
        <Content style={{ padding: screens.lg ? '24px 24px 56px' : '16px 12px 48px' }}>
          <div className="app-content">
            {screens.md && (
              <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
                {meta.description}
              </Text>
            )}
            {navItems.map((item) => (
              <div key={item.key} style={{ display: view === item.key ? 'block' : 'none' }}>
                {panels[item.key]}
              </div>
            ))}
          </div>
        </Content>
      </Layout>
      <Drawer
        placement="left"
        width={280}
        open={navOpen}
        onClose={() => setNavOpen(false)}
        styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column' } }}
        title={null}
        closeIcon={null}
      >
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100%' }}>
          {brand}
          {menu}
          <div style={{ marginTop: 'auto' }}>{userBlock}</div>
        </div>
      </Drawer>
    </Layout>
  );
}
