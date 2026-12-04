import { Layout, Menu, Typography, Button, Avatar, Dropdown } from 'antd';
import {
  TeamOutlined,
  BookOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  UserOutlined,
  LogoutOutlined,
} from '@ant-design/icons';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';

const { Header, Sider, Content, Footer } = Layout;
const { Text } = Typography;

export default function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();

  const selectedKey = location.pathname.split('/')[1] || 'users';

  const items = [
    { key: 'users', icon: <TeamOutlined />, label: 'کاربران' },
    { key: 'courses', icon: <BookOutlined />, label: 'دوره‌ها' },
    { key: 'roles', icon: <SafetyCertificateOutlined />, label: 'نقش‌ها و دسترسی‌ها' },
    { key: 'settings', icon: <SettingOutlined />, label: 'تنظیمات سیستم' },
  ];

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider theme="dark" width={240}>
        <div style={{ color: '#fff', padding: 20, fontSize: 18, fontWeight: 700 }}>
          PlugLMS
          <div style={{ fontSize: 12, fontWeight: 400, opacity: 0.7 }}>پنل مدیریت</div>
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[selectedKey]}
          items={items}
          onClick={({ key }) => navigate(`/${key}`)}
        />
      </Sider>
      <Layout>
        <Header
          style={{
            background: '#fff',
            padding: '0 24px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
          }}
        >
          <Text strong style={{ fontSize: 16 }}>
            {items.find((i) => i.key === selectedKey)?.label || 'داشبورد'}
          </Text>
          <Dropdown
            menu={{
              items: [
                {
                  key: 'logout',
                  icon: <LogoutOutlined />,
                  label: 'خروج',
                  onClick: async () => {
                    await logout();
                    navigate('/login');
                  },
                },
              ],
            }}
          >
            <Button type="text" style={{ height: 'auto' }}>
              <Avatar icon={<UserOutlined />} style={{ background: '#1677ff' }} />
              <Text style={{ marginLeft: 8 }}>{user?.fullName}</Text>
            </Button>
          </Dropdown>
        </Header>
        <Content style={{ padding: 24 }}>
          <Outlet />
        </Content>
        <Footer style={{ textAlign: 'center', background: 'transparent', padding: '12px' }}>
          <Text type="secondary">PlugLMS © {new Date().getFullYear()}</Text>
        </Footer>
      </Layout>
    </Layout>
  );
}
