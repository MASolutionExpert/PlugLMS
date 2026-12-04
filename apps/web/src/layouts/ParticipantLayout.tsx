import { Layout, Menu, Typography, Button, Avatar, Dropdown } from 'antd';
import { BookOutlined, UserOutlined, LogoutOutlined } from '@ant-design/icons';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../AuthContext';

const { Header, Sider, Content } = Layout;
const { Text } = Typography;

export default function ParticipantLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();

  return (
    <Layout style={{ minHeight: '100vh' }}>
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
        <Text strong style={{ fontSize: 18 }}>
          سامانه آموزش سازمانی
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
            <Avatar style={{ background: '#1677ff' }}>{user?.fullName?.[0]}</Avatar>
            <Text style={{ marginLeft: 8 }}>{user?.fullName}</Text>
          </Button>
        </Dropdown>
      </Header>
      <Layout>
        <Sider theme="light" width={220} style={{ borderLeft: '1px solid #f0f0f0' }}>
          <Menu
            mode="inline"
            selectedKeys={[location.pathname]}
            items={[{ key: '/', icon: <BookOutlined />, label: 'دوره‌های من' }]}
          />
        </Sider>
        <Content style={{ padding: 24 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
