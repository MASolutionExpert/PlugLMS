'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Layout, Space, Tabs, Tag, Typography, message } from 'antd';
import { BookOutlined, HistoryOutlined, LogoutOutlined, SettingOutlined, TeamOutlined } from '@ant-design/icons';
import { api } from '@/lib/api-client';
import { can, clearSession, getSession, type SessionUser } from '@/lib/session';
import UsersPanel from './UsersPanel';
import CoursesPanel from './CoursesPanel';
import SettingsPanel from './SettingsPanel';
import AuditPanel from './AuditPanel';

const { Header, Content } = Layout;
const { Title, Text } = Typography;

const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: 'سوپر ادمین',
  ADMIN: 'اپراتور',
  PARTICIPANT: 'کاربر',
};

export default function DashboardShell() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    const session = getSession();
    if (!session) {
      router.replace('/');
      return;
    }
    setUser(session.user);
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

  const items = [];
  if (can('users.manage')) {
    items.push({
      key: 'users',
      label: (
        <span>
          <TeamOutlined /> کاربران
        </span>
      ),
      children: <UsersPanel />,
    });
  }
  if (can('courses.view') || can('courses.manage')) {
    items.push({
      key: 'courses',
      label: (
        <span>
          <BookOutlined /> دوره‌ها
        </span>
      ),
      children: <CoursesPanel />,
    });
  }
  if (can('settings.manage')) {
    items.push({
      key: 'settings',
      label: (
        <span>
          <SettingOutlined /> تنظیمات
        </span>
      ),
      children: <SettingsPanel />,
    });
  }
  if (can('audit.view')) {
    items.push({
      key: 'audit',
      label: (
        <span>
          <HistoryOutlined /> رفت‌وآمد سیستم
        </span>
      ),
      children: <AuditPanel />,
    });
  }
  items.push({
    key: 'profile',
    label: 'حساب من',
    children: (
      <Space direction="vertical">
        <Text>
          نام: <strong>{user.fullName}</strong>
        </Text>
        <Text>
          نقش‌ها:{' '}
          {user.roles.map((role) => (
            <Tag key={role} color="blue">
              {ROLE_LABEL[role] ?? role}
            </Tag>
          ))}
        </Text>
        <Button onClick={logout} icon={<LogoutOutlined />}>
          خروج
        </Button>
      </Space>
    ),
  });

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Header style={{ background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Title level={4} style={{ margin: 0 }}>
          پنل مدیریت سامانه آموزش
        </Title>
        <Space>
          <Text type="secondary">{user.fullName}</Text>
          <Button type="text" icon={<LogoutOutlined />} onClick={logout}>
            خروج
          </Button>
        </Space>
      </Header>
      <Content style={{ padding: 24 }}>
        <Tabs items={items} />
      </Content>
    </Layout>
  );
}
