'use client';

import { useEffect, useState } from 'react';
import { Card, Typography, Button, Table, Space, message } from 'antd';
import { useRouter } from 'next/navigation';
import { LogoutOutlined } from '@ant-design/icons';
import { api } from '@/lib/api-client';

const { Title } = Typography;

interface UserRow {
  id: number;
  fullName: string;
  phone: string;
  isActive: boolean;
  roles: { name: string; nameFa: string }[];
}

export default function UsersPage() {
  const router = useRouter();
  const [rows, setRows] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/api/users');
      setRows(data.items);
    } catch (e: any) {
      if (e?.response?.status === 401) router.push('/');
      else message.error(e?.response?.data?.error || 'خطا در بارگذاری');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const logout = () => {
    localStorage.removeItem('pluglms_token');
    router.push('/');
  };

  const columns = [
    { title: '#', dataIndex: 'id', width: 60 },
    { title: 'نام کامل', dataIndex: 'fullName' },
    { title: 'شماره موبایل', dataIndex: 'phone', render: (p: string) => <span dir="ltr">{p}</span> },
    {
      title: 'وضعیت',
      dataIndex: 'isActive',
      render: (v: boolean) => (v ? 'فعال' : 'غیرفعال'),
    },
  ];

  return (
    <div style={{ padding: 24 }}>
      <Space style={{ marginBottom: 16, width: '100%', justifyContent: 'space-between' }}>
        <Title level={3}>مدیریت کاربران</Title>
        <Button icon={<LogoutOutlined />} onClick={logout}>
          خروج
        </Button>
      </Space>
      <Table rowKey="id" columns={columns} dataSource={rows} loading={loading} pagination={{ pageSize: 20 }} />
    </div>
  );
}
