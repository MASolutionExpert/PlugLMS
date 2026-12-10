'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Form, Input, Modal, Select, Space, Switch, Table, Tag, Typography, message } from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { api } from '@/lib/api-client';

const { Text } = Typography;

export interface UserRow {
  id: number;
  fullName: string;
  phone: string;
  username: string | null;
  isActive: boolean;
  roles: { name: string; nameFa: string }[];
}

interface CreateUserForm {
  fullName: string;
  phone: string;
  roleNames: string[];
  username?: string;
  password?: string;
}

export default function UsersPanel() {
  const [rows, setRows] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm<CreateUserForm>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<{ items: UserRow[] }>('/api/users');
      setRows(data.items);
    } catch (error) {
      const message_ =
        (error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'بارگذاری کاربران ناموفق بود';
      message.error(message_);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createUser = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      await api.post('/api/users', values);
      message.success('کاربر ایجاد شد');
      setOpen(false);
      form.resetFields();
      await load();
    } catch (error) {
      const message_ = (error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'ایجاد کاربر ناموفق بود';
      message.error(message_);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (row: UserRow, isActive: boolean) => {
    try {
      await api.patch(`/api/users/${row.id}`, { isActive });
      setRows((current) => current.map((item) => (item.id === row.id ? { ...item, isActive } : item)));
      message.success(isActive ? 'کاربر فعال شد' : 'کاربر غیرفعال شد');
    } catch (error) {
      const message_ = (error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'تغییر وضعیت ناموفق بود';
      message.error(message_);
    }
  };

  const columns = [
    { title: '#', dataIndex: 'id', width: 60 },
    { title: 'نام کامل', dataIndex: 'fullName' },
    {
      title: 'شماره موبایل',
      dataIndex: 'phone',
      render: (phone: string) => <span dir="ltr">{phone}</span>,
    },
    { title: 'نام کاربری', dataIndex: 'username', render: (value: string | null) => value || '—' },
    {
      title: 'نقش‌ها',
      dataIndex: 'roles',
      render: (roles: UserRow['roles']) => (
        <Space wrap>
          {roles.map((role) => (
            <Tag key={role.name} color={role.name === 'SUPER_ADMIN' ? 'red' : role.name === 'ADMIN' ? 'blue' : 'green'}>
              {role.nameFa}
            </Tag>
          ))}
        </Space>
      ),
    },
    {
      title: 'وضعیت',
      dataIndex: 'isActive',
      render: (isActive: boolean, row: UserRow) => (
        <Switch checked={isActive} onChange={(checked) => toggleActive(row, checked)} />
      ),
    },
  ];

  return (
    <div>
      <div className="toolbar toolbar-between">
        <Text type="secondary">کاربران سازمانی، نقش‌ها و دسترسی‌ها</Text>
        <div className="toolbar">
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            به‌روزرسانی
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
            افزودن کاربر
          </Button>
        </div>
      </div>

      <Table
        rowKey="id"
        columns={columns}
        dataSource={rows}
        loading={loading}
        pagination={{ pageSize: 20 }}
        scroll={{ x: 'max-content' }}
      />

      <Modal
        title="افزودن کاربر"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={createUser}
        okText="ذخیره"
        cancelText="انصراف"
        confirmLoading={saving}
      >
        <Form form={form} layout="vertical" initialValues={{ roleNames: ['PARTICIPANT'] }}>
          <Form.Item label="نام کامل" name="fullName" rules={[{ required: true, message: 'نام کامل را وارد کنید' }]}>
            <Input placeholder="نام و نام خانوادگی" />
          </Form.Item>
          <Form.Item
            label="شماره موبایل"
            name="phone"
            rules={[{ required: true, message: 'شماره موبایل را وارد کنید' }]}
          >
            <Input placeholder="09xxxxxxxxx" dir="ltr" />
          </Form.Item>
          <Form.Item label="نقش" name="roleNames" rules={[{ required: true, message: 'نقش را انتخاب کنید' }]}>
            <Select
              mode="multiple"
              placeholder="نقش کاربر"
              options={[
                { value: 'ADMIN', label: 'اپراتور' },
                { value: 'PARTICIPANT', label: 'کاربر' },
              ]}
            />
          </Form.Item>
          <Form.Item
            label="نام کاربری (برای اپراتور)"
            name="username"
            extra="اپراتور و سوپر ادمین با نام کاربری و رمز عبور وارد می‌شوند."
          >
            <Input dir="ltr" placeholder="username" />
          </Form.Item>
          <Form.Item label="رمز عبور" name="password" extra="حداقل ۸ کاراکتر؛ فقط همراه نام کاربری.">
            <Input.Password dir="ltr" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
