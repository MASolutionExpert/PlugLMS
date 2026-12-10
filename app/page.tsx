'use client';

import { useState } from 'react';
import { Button, Grid, Input, Segmented, Space, Typography, message } from 'antd';
import { LockOutlined, PhoneOutlined, UserOutlined } from '@ant-design/icons';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api-client';
import { saveSession, type Session } from '@/lib/session';
import BrandMark from '@/components/BrandMark';

const { Title, Text } = Typography;

function apiErrorMessage(error: unknown, fallback: string): string {
  return (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}

export default function LoginPage() {
  const router = useRouter();
  const screens = Grid.useBreakpoint();
  const [tab, setTab] = useState('otp');

  const [phone, setPhone] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const finishLogin = (session: Session) => {
    saveSession(session);
    const isOperator = session.user.roles.some((role) => role === 'SUPER_ADMIN' || role === 'ADMIN');
    message.success('خوش آمدید');
    router.push(isOperator ? '/dashboard' : '/my');
  };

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
    } catch (error) {
      message.error(apiErrorMessage(error, 'ارسال کد ناموفق بود'));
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
      const { data } = await api.post<Session>('/api/auth/verify', { phone, code });
      finishLogin(data);
    } catch (error) {
      message.error(apiErrorMessage(error, 'کد نادرست است'));
    } finally {
      setVerifying(false);
    }
  };

  const loginWithPassword = async () => {
    if (!username || !password) {
      message.error('نام کاربری و رمز عبور را وارد کنید');
      return;
    }
    setLoggingIn(true);
    try {
      const { data } = await api.post<Session>('/api/auth/login', { username, password });
      finishLogin(data);
    } catch (error) {
      message.error(apiErrorMessage(error, 'ورود ناموفق بود'));
    } finally {
      setLoggingIn(false);
    }
  };

  const formWidth = { width: '100%', maxWidth: 360, margin: '0 auto' } as const;

  const otpForm = (
    <Space direction="vertical" style={formWidth} size="large">
      <Text type="secondary" style={{ display: 'block' }}>
        شماره موبایل ثبت‌شده را وارد کنید.
      </Text>
      <Input
        size="large"
        prefix={<PhoneOutlined />}
        placeholder="09xxxxxxxxx"
        value={phone}
        onChange={(event) => setPhone(event.target.value)}
        dir="ltr"
        disabled={otpSent}
        inputMode="tel"
      />
      {!otpSent ? (
        <Button type="primary" size="large" block loading={sending} onClick={requestOtp}>
          دریافت کد تأیید
        </Button>
      ) : (
        <>
          <Text type="secondary" style={{ display: 'block' }}>
            کد تأیید پیامک‌شده را وارد کنید (اعتبار ۲ دقیقه).
          </Text>
          <Input
            size="large"
            placeholder="کد ۶ رقمی"
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            maxLength={6}
            dir="ltr"
            inputMode="numeric"
            style={{ textAlign: 'center', letterSpacing: 6, fontSize: 20 }}
            onPressEnter={verifyOtp}
          />
          <Button type="primary" size="large" block loading={verifying} onClick={verifyOtp}>
            تأیید و ورود
          </Button>
          <Button
            type="link"
            style={{ padding: 0 }}
            onClick={() => {
              setOtpSent(false);
              setCode('');
            }}
          >
            تغییر شماره
          </Button>
        </>
      )}
    </Space>
  );

  const passwordForm = (
    <Space direction="vertical" style={formWidth} size="large">
      <Text type="secondary" style={{ display: 'block' }}>
        برای اپراتور و سوپر ادمین.
      </Text>
      <Input
        size="large"
        prefix={<UserOutlined />}
        placeholder="نام کاربری"
        value={username}
        onChange={(event) => setUsername(event.target.value)}
        dir="ltr"
      />
      <Input.Password
        size="large"
        prefix={<LockOutlined />}
        placeholder="رمز عبور"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        onPressEnter={loginWithPassword}
      />
      <Button type="primary" size="large" block loading={loggingIn} onClick={loginWithPassword}>
        ورود
      </Button>
    </Space>
  );

  return (
    <div className="auth-screen">
      <div
        style={{
          display: 'flex',
          width: '100%',
          maxWidth: 880,
          background: 'var(--surface)',
          borderRadius: 16,
          overflow: 'hidden',
          boxShadow: '0 8px 28px rgba(28, 43, 39, 0.12)',
        }}
      >
        <section style={{ flex: 1, padding: screens.md ? '40px 32px' : '28px 20px', minWidth: 0 }}>
          {/* On phones the brand row replaces the side panel. */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 24, justifyContent: 'center' }}>
            <BrandMark size={34} />
            <div style={{ textAlign: 'start' }}>
              <div style={{ fontWeight: 600, fontSize: 15 }}>سامانه آموزش سازمانی</div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                PlugLMS
              </Text>
            </div>
          </div>

          <Segmented
            block
            value={tab}
            onChange={(value) => setTab(value as string)}
            options={[
              { label: 'ورود کاربر', value: 'otp' },
              { label: 'ورود اپراتور', value: 'password' },
            ]}
            style={{ marginBottom: 24 }}
          />

          {tab === 'otp' ? otpForm : passwordForm}
        </section>

        {screens.md && (
          <aside
            style={{
              flex: 1,
              background: 'var(--brand)',
              color: '#FFFFFF',
              padding: '40px 32px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'flex-end',
              gap: 16,
              backgroundImage:
                'radial-gradient(circle at 1px 1px, rgba(255, 255, 255, 0.14) 1px, transparent 0)',
              backgroundSize: '22px 22px',
            }}
          >
            <div style={{ marginTop: 'auto' }}>
              <BrandMark size={44} tone="white" />
              <Title level={3} style={{ color: '#FFFFFF', margin: '20px 0 8px' }}>
                آموزش سازمانی، بدون دردسر
              </Title>
              <Text style={{ color: 'rgba(255, 255, 255, 0.85)', display: 'block', lineHeight: 1.9 }}>
                دوره‌های حضوری و وبیناری با آزمون و گواهی حضور؛ ورود کاربران فقط با شماره موبایل.
              </Text>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
