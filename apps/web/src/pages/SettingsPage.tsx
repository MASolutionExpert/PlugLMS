import { useEffect, useState } from 'react';
import {
  Card,
  Tabs,
  Form,
  Input,
  Button,
  Space,
  message,
  Alert,
  Select,
  Typography,
  Table,
  Tag,
} from 'antd';
import { ApiOutlined, MessageOutlined, SaveOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { api } from '../api/client';
import { useAuth } from '../AuthContext';
import type { ColumnsType } from 'antd/es/table';

const { Title, Text } = Typography;

interface SettingRow {
  key: string;
  label: string;
  secret: boolean;
  configured: boolean;
  value: string;
}

export default function SettingsPage() {
  const { hasPermission } = useAuth();
  const [settings, setSettings] = useState<SettingRow[]>([]);
  const [pnForm] = Form.useForm();
  const [smsForm] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const canManage = hasPermission('settings.manage');

  const load = async () => {
    try {
      const { data } = await api.get('/settings');
      setSettings(data);
      const map = new Map(data.map((s: SettingRow) => [s.key, s.value]));
      pnForm.setFieldsValue({
        baseUrl: map.get('plugnmeet.base_url') || '',
        apiKey: map.get('plugnmeet.api_key') || '',
      });
      smsForm.setFieldsValue({
        provider: map.get('sms.provider') || 'console',
        sender: map.get('sms.kavenegar_sender') || '',
      });
    } catch {
      message.error('خطا در بارگذاری تنظیمات');
    }
  };

  useEffect(() => {
    if (canManage) load();
  }, [canManage]);

  const savePlugnmeet = async () => {
    const values = await pnForm.validateFields();
    setSaving(true);
    setTestResult(null);
    try {
      const { data } = await api.post('/settings/plugnmeet/save-test', values);
      setTestResult({ ok: data.ok, msg: data.msg });
      if (data.ok) message.success('اتصال PlugNmeet برقرار و ذخیره شد');
      else message.warning(`ذخیره شد اما تست اتصال ناموفق: ${data.msg}`);
      load();
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در ذخیره/تست');
    } finally {
      setSaving(false);
    }
  };

  const testSaved = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const { data } = await api.post('/settings/plugnmeet/test');
      setTestResult({ ok: data.ok, msg: data.msg });
      data.ok ? message.success('اتصال سالم است') : message.error('اتصال ناموفق');
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در تست');
    } finally {
      setTesting(false);
    }
  };

  const saveSms = async () => {
    const values = await smsForm.validateFields();
    setSaving(true);
    try {
      await api.put('/settings/sms.provider', { key: 'sms.provider', value: values.provider });
      if (values.sender) {
        await api.put('/settings/sms.kavenegar_sender', {
          key: 'sms.kavenegar_sender',
          value: values.sender,
        });
      }
      const apiKey = smsForm.getFieldValue('kavenegarApiKey');
      if (apiKey) {
        await api.put('/settings/sms.kavenegar_api_key', {
          key: 'sms.kavenegar_api_key',
          value: apiKey,
        });
        smsForm.setFieldValue('kavenegarApiKey', '');
      }
      message.success('تنظیمات پیامک ذخیره شد');
      load();
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در ذخیره');
    } finally {
      setSaving(false);
    }
  };

  const settingColumns: ColumnsType<SettingRow> = [
    { title: 'تنظیم', dataIndex: 'label' },
    {
      title: 'وضعیت',
      dataIndex: 'configured',
      render: (v, r) =>
        r.secret ? (
          <Tag color={v ? 'green' : 'default'}>{v ? 'پیکربندی شده' : 'تنظیم نشده'}</Tag>
        ) : (
          <Text code>{r.value || '—'}</Text>
        ),
    },
  ];

  return (
    <Card>
      <Title level={4}>تنظیمات سیستم</Title>
      <Tabs
        items={[
          {
            key: 'plugnmeet',
            label: (
              <span>
                <ApiOutlined /> وبینار (PlugNmeet)
              </span>
            ),
            children: (
              <Space direction="vertical" size="large" style={{ width: '100%' }}>
                <Alert
                  type="info"
                  showIcon
                  message="اتصال سرور-به-سرور"
                  description="آدرس سرور PlugNmeet و کلیدهای API را وارد کنید. دکمه ذخیره، اتصال را با یک درخواست واقعی تست می‌کند و فقط در صورت موفقیت ذخیره می‌ماند."
                />
                <Form form={pnForm} layout="vertical" disabled={!canManage}>
                  <Form.Item
                    name="baseUrl"
                    label="آدرس سرور PlugNmeet"
                    rules={[{ required: true, message: 'آدرس الزامی است' }]}>
                    <Input dir="ltr" placeholder="https://plug.yourdomain.com" />
                  </Form.Item>
                  <Form.Item
                    name="apiKey"
                    label="API Key"
                    rules={[{ required: true, message: 'کلید API الزامی است' }]}>
                    <Input dir="ltr" placeholder="plugNmeet API Key" />
                  </Form.Item>
                  <Form.Item name="apiSecret" label="API Secret" help="اگر خالی بماند، Secret قبلی حفظ می‌شود.">
                    <Input.Password dir="ltr" placeholder="plugNmeet API Secret" />
                  </Form.Item>
                  <Space>
                    <Button
                      type="primary"
                      icon={<SaveOutlined />}
                      loading={saving}
                      onClick={savePlugnmeet}
                    >
                      ذخیره و تست اتصال
                    </Button>
                    <Button icon={<ThunderboltOutlined />} loading={testing} onClick={testSaved}>
                      تست اتصال ذخیره‌شده
                    </Button>
                  </Space>
                </Form>
                {testResult && (
                  <Alert
                    type={testResult.ok ? 'success' : 'error'}
                    showIcon
                    message={testResult.ok ? 'اتصال موفق' : 'اتصال ناموفق'}
                    description={testResult.msg}
                  />
                )}
              </Space>
            ),
          },
          {
            key: 'sms',
            label: (
              <span>
                <MessageOutlined /> پیامک
              </span>
            ),
            children: (
              <Space direction="vertical" size="large" style={{ width: '100%' }}>
                <Alert
                  type="info"
                  showIcon
                  message="سرویس‌دهنده پیامک"
                  description="در حالت «کنسول» کدهای تأیید در لاگ سرور چاپ می‌شوند (مناسب توسعه). برای ارسال واقعی، کاوه‌نگار را انتخاب و کلید API را وارد کنید."
                />
                <Form form={smsForm} layout="vertical" disabled={!canManage}>
                  <Form.Item name="provider" label="سرویس‌دهنده">
                    <Select
                      options={[
                        { value: 'console', label: 'کنسول (توسعه — بدون ارسال واقعی)' },
                        { value: 'kavenegar', label: 'کاوه‌نگار (ارسال واقعی)' },
                      ]}
                    />
                  </Form.Item>
                  <Form.Item
                    name="kavenegarApiKey"
                    label="کلید API کاوه‌نگار"
                    help="برای امنیت، کلید ذخیره‌شده نمایش داده نمی‌شود؛ فقط در صورت وارد کردن مقدار جدید به‌روزرسانی می‌شود."
                  >
                    <Input.Password dir="ltr" placeholder={settings.find((s) => s.key === 'sms.kavenegar_api_key')?.configured ? '•••••••• (پیکربندی شده)' : 'کلید کاوه‌نگار'} />
                  </Form.Item>
                  <Form.Item name="sender" label="شماره فرستنده (اختیاری)">
                    <Input dir="ltr" placeholder="مثال: 10004346" />
                  </Form.Item>
                  <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={saveSms}>
                    ذخیره
                  </Button>
                </Form>
              </Space>
            ),
          },
          {
            key: 'raw',
            label: 'همه تنظیمات',
            children: <Table rowKey="key" columns={settingColumns} dataSource={settings} pagination={false} />,
          },
        ]}
      />
    </Card>
  );
}
