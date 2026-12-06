'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Select, Space, Tag, Typography, message } from 'antd';
import {
  ApiOutlined,
  CloudServerOutlined,
  DeleteOutlined,
  ReloadOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import { api } from '@/lib/api-client';

const { Text, Title } = Typography;

interface MaskedSettings {
  sms: { provider: 'console' | 'kavenegar'; sender: string; apiKeyConfigured: boolean };
  plugnmeet: { baseUrl: string; apiKeyConfigured: boolean; apiSecretConfigured: boolean };
}

interface SmsForm {
  provider: 'console' | 'kavenegar';
  apiKey?: string;
  sender?: string;
  testPhone?: string;
}

interface PlugnmeetForm {
  baseUrl?: string;
  apiKey?: string;
  apiSecret?: string;
}

interface MaintenanceRun {
  mode: string;
  wasAt: string;
  pruned: { otpCodes: number; refreshTokens: number; examAttempts: number; total: number };
}

export default function SettingsPanel() {
  const [settings, setSettings] = useState<MaskedSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingSms, setSavingSms] = useState(false);
  const [savingPlugnmeet, setSavingPlugnmeet] = useState(false);
  const [testingSms, setTestingSms] = useState(false);
  const [testingPlugnmeet, setTestingPlugnmeet] = useState(false);
  const [pruning, setPruning] = useState(false);
  const [maintenanceRun, setMaintenanceRun] = useState<MaintenanceRun | null>(null);
  const [smsForm] = Form.useForm<SmsForm>();
  const [plugnmeetForm] = Form.useForm<PlugnmeetForm>();

  const apply = useCallback((data: MaskedSettings) => {
    setSettings(data);
    smsForm.setFieldsValue({
      provider: data.sms.provider,
      sender: data.sms.sender,
      testPhone: '',
    });
    plugnmeetForm.setFieldsValue({ baseUrl: data.plugnmeet.baseUrl });
  }, [plugnmeetForm, smsForm]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<MaskedSettings>('/api/settings');
      apply(data);
    } catch (error) {
      const message_ = (error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'بارگذاری تنظیمات ناموفق بود';
      message.error(message_);
    } finally {
      setLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveSms = async () => {
    const values = await smsForm.validateFields(['provider', 'apiKey', 'sender']);
    setSavingSms(true);
    try {
      const { data } = await api.put<MaskedSettings>('/api/settings', {
        sms: { provider: values.provider, apiKey: values.apiKey ?? '', sender: values.sender ?? '' },
      });
      apply(data);
      message.success('تنظیمات پیامک ذخیره شد');
    } catch (error) {
      const message_ = (error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'ذخیره تنظیمات پیامک ناموفق بود';
      message.error(message_);
    } finally {
      setSavingSms(false);
    }
  };

  const testSms = async () => {
    const phone = smsForm.getFieldValue('testPhone') as string | undefined;
    setTestingSms(true);
    try {
      const { data } = await api.post<{ ok: boolean; message: string }>('/api/settings/test', {
        target: 'sms',
        phone: phone ?? '',
      });
      if (data.ok) message.success(data.message);
      else message.error(data.message);
    } catch (error) {
      const message_ = (error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'آزمون پیامک ناموفق بود';
      message.error(message_);
    } finally {
      setTestingSms(false);
    }
  };

  const savePlugnmeet = async () => {
    const values = await plugnmeetForm.validateFields();
    setSavingPlugnmeet(true);
    try {
      const { data } = await api.put<MaskedSettings>('/api/settings', {
        plugnmeet: {
          baseUrl: values.baseUrl ?? '',
          apiKey: values.apiKey ?? '',
          apiSecret: values.apiSecret ?? '',
        },
      });
      apply(data);
      message.success('تنظیمات وبینار ذخیره شد');
    } catch (error) {
      const message_ = (error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'ذخیره تنظیمات وبینار ناموفق بود';
      message.error(message_);
    } finally {
      setSavingPlugnmeet(false);
    }
  };

  const testPlugnmeet = async () => {
    setTestingPlugnmeet(true);
    try {
      const { data } = await api.post<{ ok: boolean; message: string }>('/api/settings/test', {
        target: 'plugnmeet',
      });
      if (data.ok) message.success(data.message);
      else message.error(data.message);
    } catch (error) {
      const message_ = (error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'آزمون اتصال ناموفق بود';
      message.error(message_);
    } finally {
      setTestingPlugnmeet(false);
    }
  };

  const runPrune = async () => {
    setPruning(true);
    try {
      const { data } = await api.post<{ item: MaintenanceRun }>('/api/maintenance/prune');
      setMaintenanceRun(data.item);
      message.success('نگهداشت داده‌ها اجرا شد');
    } catch (error) {
      const message_ = (error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'نگهداشت داده‌ها ناموفق بود';
      message.error(message_);
    } finally {
      setPruning(false);
    }
  };

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space style={{ width: '100%', justifyContent: 'space-between' }}>
        <Text type="secondary">تنظیمات پیامک و وبینار؛ مقادیر حساس رمزنگاری‌شده ذخیره می‌شوند.</Text>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          به‌روزرسانی
        </Button>
      </Space>

      <Card
        title={
          <Space>
            <ApiOutlined /> پیامک (SMS)
          </Space>
        }
      >
        <Form form={smsForm} layout="vertical">
          <Form.Item label="سرویس‌دهنده" name="provider" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'console', label: 'کنسول (فقط توسعه)' },
                { value: 'kavenegar', label: 'کاوه‌نگار' },
              ]}
            />
          </Form.Item>
          <Form.Item
            label="کلید API کاوه‌نگار"
            name="apiKey"
            extra={
              settings?.sms.apiKeyConfigured
                ? 'کلید ذخیره شده است؛ برای تغییر مقدار جدید وارد کنید.'
                : 'کلید API از پنل کاوه‌نگار.'
            }
          >
            <Input.Password dir="ltr" placeholder={settings?.sms.apiKeyConfigured ? '••••••••' : 'API key'} />
          </Form.Item>
          <Form.Item label="شماره فرستنده" name="sender">
            <Input dir="ltr" placeholder="10004346" />
          </Form.Item>
          <Form.Item label="شماره برای دریافت پیام آزمایشی" name="testPhone">
            <Input dir="ltr" placeholder="09xxxxxxxxx" />
          </Form.Item>
          <Space>
            <Button type="primary" icon={<SaveOutlined />} loading={savingSms} onClick={saveSms}>
              ذخیره تنظیمات پیامک
            </Button>
            <Button loading={testingSms} onClick={testSms}>
              ارسال پیام آزمایشی
            </Button>
          </Space>
        </Form>
      </Card>

      <Card
        title={
          <Space>
            <CloudServerOutlined /> وبینار (PlugNmeet)
          </Space>
        }
      >
        <Form form={plugnmeetForm} layout="vertical">
          <Form.Item label="آدرس سرور" name="baseUrl" extra="مثلاً https://meet.example.com">
            <Input dir="ltr" placeholder="https://meet.example.com" />
          </Form.Item>
          <Form.Item
            label="API Key"
            name="apiKey"
            extra={settings?.plugnmeet.apiKeyConfigured ? 'کلید ذخیره شده است.' : undefined}
          >
            <Input.Password dir="ltr" placeholder={settings?.plugnmeet.apiKeyConfigured ? '••••••••' : 'API key'} />
          </Form.Item>
          <Form.Item
            label="API Secret"
            name="apiSecret"
            extra={settings?.plugnmeet.apiSecretConfigured ? 'Secret ذخیره شده است.' : undefined}
          >
            <Input.Password dir="ltr" placeholder={settings?.plugnmeet.apiSecretConfigured ? '••••••••' : 'API secret'} />
          </Form.Item>
          <Space>
            <Button type="primary" icon={<SaveOutlined />} loading={savingPlugnmeet} onClick={savePlugnmeet}>
              ذخیره تنظیمات وبینار
            </Button>
            <Button loading={testingPlugnmeet} onClick={testPlugnmeet}>
              آزمون اتصال
            </Button>
          </Space>
          <Alert
            style={{ marginTop: 16 }}
            type="info"
            showIcon
            message="اتصال با هدرهای API-KEY و HASH-SIGNATURE (HMAC-SHA256 با Secret) انجام می‌شود."
          />
          <div style={{ marginTop: 8 }}>
            <Text type="secondary">
              وضعیت اتاق‌ها:{' '}
              {settings?.plugnmeet.baseUrl ? (
                <Tag color="green">پیکربندی شده</Tag>
              ) : (
                <Tag>پیکربندی نشده</Tag>
              )}
            </Text>
          </div>
        </Form>
      </Card>

      <Card
        title={
          <Space>
            <DeleteOutlined /> نگهداشت داده‌ها (پاک‌سازی خودکار)
          </Space>
        }
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Text type="secondary">
            کدهای پیامکی منقضی/مصرف‌شده، توکن‌های تازه‌سازی منقضی/لغو‌شده و تلاش‌های آزمون تمام‌شدهٔ قدیمی‌تر از ۹۰ روز پاک می‌شوند. این پاک‌سازی به‌صورت خودکار و دوره‌ای اجرا می‌شود؛ دکمهٔ زیر همان عملیات را اکنون اجرا می‌کند.
          </Text>
          <Space>
            <Button icon={<DeleteOutlined />} loading={pruning} onClick={runPrune}>
              اجرای نگهداشت اکنون
            </Button>
            {maintenanceRun ? (
              <Text type="secondary">
                آخرین اجرا: {maintenanceRun.pruned.total} رکورد (کد پیامک {maintenanceRun.pruned.otpCodes}، توکن {maintenanceRun.pruned.refreshTokens}، تلاش آزمون {maintenanceRun.pruned.examAttempts})
              </Text>
            ) : null}
          </Space>
        </Space>
      </Card>
    </Space>
  );
}
