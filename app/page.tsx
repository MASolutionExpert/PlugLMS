'use client';

import { useState } from 'react';
import { Card, Tabs, Input, Button, message, Typography, Space } from 'antd';
import { PhoneOutlined, UserOutlined, LockOutlined } from '@ant-design/icons';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api-client';

const { Title, Text } = Typography;

export default function LoginPage() {
  const router = useRouter();
  const [tab, setTab] = useState('otp');
  const [phone, setPhone] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const requestOtp = async () => {
    if (!phone || phone.length < 10) {
      message.error('شماره موبایل را کامل وارد کنید');
      return;
    }
    setSending(true);
    try {
      await api.post('/api/auth/otp', { phone });
      message.success('کد تأیید ارسال شد');
      setOtpSent(true);
    } catch (e: any) {
      message.error(e?.response?.data?.error || 'ارسال کد ناموفق بود');
    } finally {
      setSending(false);
    }
  };

  const verifyOtp = async () => {
    if (!code || code.length !== 6) {
      message.error('کد ۶ رقمی را وارد کنید');
      return;
    }
    setVerifying(true);
    try {
      const { data } = await api.post('/api/auth/verify', { phone, code });
      localStorage.setItem('pluglms_token', data.accessToken);
      message.success('خوش آمدید');
      router.push('/dashboard');
    } catch (e: any) {
      message.error(e?.response?.data?.error || 'کد نادرست است');
    } finally {
      setVerifying(false);
    }
  };

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const loginWithPassword = async () => {
    if (!username || !password) {
      message.error('نام کاربری و رمز عبور را وارد کنید');
      return;
    }
    setLoggingIn(true);
    try {
      const { data } = await api.post('/api/auth/login', { username, password });
      localStorage.setItem('pluglms_token', data.accessToken);
      message.success('خوش آمدید');
      router.push('/dashboard');
    } catch (e: any) {
      message.error(e?.response?.data?.error || 'ورود ناموفق بود');
    } finally {
      setLoggingIn(false);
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
      <Card style={{ width: 420, boxShadow: '0 8px 32px rgba(0,0,0,0.08)' }}>
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <Title level={3} style={{ marginBottom: 4 }}>
            سامانه آموزش سازمانی
          </Title>
          <Text type="secondary">PlugLMS — ورود به حساب</Text>
        </div>

        <Tabs
          activeKey={tab}
          onChange={setTab}
          centered
          items={[
            {
              key: 'otp',
              label: (
                <span>
                  <PhoneOutlined /> ورود کاربر
                </span>
              ),
              children: (
                <Space direction="vertical" style={{ width: '100%' }} size="large">
                  <Text type="secondary">شماره موبایل ثبت‌شده را وارد کنید.</Text>
                  <Input
                    size="large"
                    prefix={<PhoneOutlined />}
                    placeholder="09xxxxxxxxx"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    dir="ltr"
                    disabled={otpSent}
                  />
                  {!otpSent ? (
                    <Button type="primary" size="large" block loading={sending} onClick={requestOtp}>
                      دریافت کد تأیید
                    </Button>
                  ) : (
                    <>
                      <Text type="secondary">کد تأیید پیامک‌شده را وارد کنید (اعتبار ۲ دقیقه).</Text>
                      <Input
                        size="large"
                        placeholder="کد ۶ رقمی"
                        value={code}
                        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        maxLength={6}
                        dir="ltr"
                        style={{ textAlign: 'center', letterSpacing: 6, fontSize: 20 }}
                        onPressEnter={verifyOtp}
                      />
                      <Button type="primary" size="large" block loading={verifying} onClick={verifyOtp}>
                        تأیید و ورود
                      </Button>
                      <Button type="link" onClick={() => { setOtpSent(false); setCode(''); }} style={{ padding: 0 }}>
                        تغییر شماره
                      </Button>
                    </>
                  )}
                </Space>
              ),
            },
            {
              key: 'password',
              label: (
                <span>
                  <UserOutlined /> ورود اپراتور
                </span>
              ),
              children: (
                <Space direction="vertical" style={{ width: '100%' }} size="large">
                  <Text type="secondary">برای اپراتور و سوپر ادمین.</Text>
                  <Input
                    size="large"
                    prefix={<UserOutlined />}
                    placeholder="نام کاربری"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    dir="ltr"
                  />
                  <Input.Password
                    size="large"
                    prefix={<LockOutlined />}
                    placeholder="رمز عبور"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onPressEnter={loginWithPassword}
                  />
                  <Button type="primary" size="large" block loading={loggingIn} onClick={loginWithPassword}>
                    ورود
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}
