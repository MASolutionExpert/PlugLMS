'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { Button, Card, Input, Space, Typography, message } from 'antd';
import { PhoneOutlined } from '@ant-design/icons';
import { api } from '@/lib/api-client';

const { Title, Text } = Typography;

function apiErrorMessage(error: unknown, fallback: string): string {
  return (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}

export default function JoinPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token ?? '';
  const [phone, setPhone] = useState('');
  const [joining, setJoining] = useState(false);

  const join = async () => {
    if (!phone) {
      message.error('شماره موبایل را وارد کنید');
      return;
    }
    setJoining(true);
    try {
      const { data } = await api.post<{ joinUrl: string }>('/api/join', { token, phone });
      window.location.href = data.joinUrl;
    } catch (error) {
      message.error(apiErrorMessage(error, 'ورود به کلاس ناموفق بود'));
    } finally {
      setJoining(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #1677ff15, #722ed115)',
        padding: 16,
      }}
    >
      <Card style={{ width: 420 }}>
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          <div style={{ textAlign: 'center' }}>
            <Title level={4} style={{ marginBottom: 4 }}>
              ورود به کلاس آنلاین
            </Title>
            <Text type="secondary">شماره موبایلی را وارد کنید که برای آن دعوت شده‌اید.</Text>
          </div>
          <Input
            size="large"
            prefix={<PhoneOutlined />}
            placeholder="09xxxxxxxxx"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            dir="ltr"
            onPressEnter={join}
          />
          <Button type="primary" size="large" block loading={joining} onClick={join}>
            ورود به کلاس
          </Button>
        </Space>
      </Card>
    </div>
  );
}
