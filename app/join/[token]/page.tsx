'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { Button, Input, Space, Typography, message } from 'antd';
import { PhoneOutlined } from '@ant-design/icons';
import { api } from '@/lib/api-client';
import BrandMark from '@/components/BrandMark';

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
    <div className="auth-screen">
      <div
        style={{
          width: '100%',
          maxWidth: 400,
          background: 'var(--surface)',
          borderRadius: 16,
          padding: '32px 24px',
          boxShadow: '0 8px 28px rgba(28, 43, 39, 0.12)',
        }}
      >
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
              <BrandMark size={44} />
            </div>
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
            inputMode="tel"
            onPressEnter={join}
          />
          <Button type="primary" size="large" block loading={joining} onClick={join}>
            ورود به کلاس
          </Button>
        </Space>
      </div>
    </div>
  );
}
