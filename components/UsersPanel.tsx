'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Form, Input, Modal, Popconfirm, Space, Switch, Table, Tag, Typography, message } from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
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

/** 'staff' lists operators/admins (super admin only); 'participants' lists plain users. */
export type UsersScope = 'staff' | 'participants';

const COPY: Record<UsersScope, { hint: string; add: string; singular: string; created: string; updated: string; deleted: string }> = {
  staff: {
    hint: 'اپراتورها و مدیران سامانه',
    add: 'افزودن کارمند',
    singular: 'کارمند',
    created: 'کارمند ایجاد شد',
    updated: 'کارمند به‌روزرسانی شد',
    deleted: 'کارمند حذف شد',
  },
  participants: {
    hint: 'کاربران سازمانی',
    add: 'افزودن کاربر',
    singular: 'کاربر',
    created: 'کاربر ایجاد شد',
    updated: 'کاربر به‌روزرسانی شد',
    deleted: 'کاربر حذف شد',
  },
};

function apiError(error: unknown, fallback: string): string {
  return (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}

export default function UsersPanel({ scope }: { scope: UsersScope }) {
  const isStaff = scope === 'staff';
  const copy = COPY[scope];
  const [rows, setRows] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<{ items: UserRow[] }>(`/api/users?scope=${scope}`);
      setRows(data.items);
    } catch (error) {
      message.error(apiError(error, 'بارگذاری فهرست ناموفق بود'));
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    setCreateOpen(true);
  };

  const openEdit = (row: UserRow) => {
    setEditing(row);
    form.resetFields();
    form.setFieldsValue({
      fullName: row.fullName,
      phone: row.phone,
      username: row.username ?? undefined,
      password: undefined,
    });
    setCreateOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      if (editing) {
        const payload: Record<string, unknown> = {
          fullName: values.fullName,
          phone: values.phone,
        };
        if (isStaff) {
          payload.username = values.username;
          if (values.password) payload.password = values.password;
        }
        await api.patch(`/api/users/${editing.id}`, payload);
        message.success(copy.updated);
      } else {
        const payload = isStaff
          ? { fullName: values.fullName, phone: values.phone, username: values.username, password: values.password, roleNames: ['ADMIN'] }
          : { fullName: values.fullName, phone: values.phone, roleNames: ['PARTICIPANT'] };
        await api.post('/api/users', payload);
        message.success(copy.created);
      }
      setCreateOpen(false);
      setEditing(null);
      form.resetFields();
      await load();
    } catch (error) {
      message.error(apiError(error, editing ? 'ذخیره تغییرات ناموفق بود' : 'ایجاد ناموفق بود'));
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
      message.error(apiError(error, 'تغییر وضعیت ناموفق بود'));
    }
  };

  const remove = async (row: UserRow) => {
    try {
      await api.delete(`/api/users/${row.id}`);
      setRows((current) => current.filter((item) => item.id !== row.id));
      message.success(copy.deleted);
    } catch (error) {
      message.error(apiError(error, 'حذف ناموفق بود'));
    }
  };

  const columns = [
    { title: '#', dataIndex: 'id', width: 60 },
    { title: 'نام کامل', dataIndex: 'fullName' },
    ...(isStaff
      ? [
          {
            title: 'نام کاربری',
            dataIndex: 'username',
            render: (value: string | null) => <span dir="ltr">{value || '—'}</span>,
          },
        ]
      : [
          {
            title: 'شماره موبایل',
            dataIndex: 'phone',
            render: (phone: string) => <span dir="ltr">{phone}</span>,
          },
        ]),
    ...(isStaff
      ? [
          {
            title: 'نقش‌ها',
            dataIndex: 'roles',
            render: (roles: UserRow['roles']) => (
              <Space wrap>
                {roles.map((role) => (
                  <Tag key={role.name} color={role.name === 'SUPER_ADMIN' ? 'red' : 'blue'}>
                    {role.nameFa}
                  </Tag>
                ))}
              </Space>
            ),
          },
        ]
      : []),
    {
      title: 'وضعیت',
      dataIndex: 'isActive',
      width: 90,
      render: (isActive: boolean, row: UserRow) => (
        <Switch checked={isActive} onChange={(checked) => toggleActive(row, checked)} />
      ),
    },
    {
      title: 'عملیات',
      key: 'actions',
      width: 100,
      render: (_: unknown, row: UserRow) => (
        <Space size={0}>
          <Button
            type="text"
            size="small"
            icon={<EditOutlined />}
            onClick={() => openEdit(row)}
            aria-label={`ویرایش ${row.fullName}`}
          />
          <Popconfirm
            title={isStaff ? 'این کارمند حذف شود؟' : 'این کاربر حذف شود؟'}
            description={isStaff ? 'دسترسی ورود او نیز از بین می‌رود.' : 'داده‌های مرتبط با او نیز حذف می‌شود.'}
            okText="حذف"
            cancelText="انصراف"
            okButtonProps={{ danger: true }}
            onConfirm={() => void remove(row)}
          >
            <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={`حذف ${row.fullName}`} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div className="toolbar toolbar-between">
        <Text type="secondary">{copy.hint}</Text>
        <div className="toolbar">
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            به‌روزرسانی
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            {copy.add}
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
        title={editing ? (isStaff ? 'ویرایش کارمند' : 'ویرایش کاربر') : copy.add}
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void submit()}
        okText="ذخیره"
        cancelText="انصراف"
        confirmLoading={saving}
        forceRender
      >
        <Form form={form} layout="vertical">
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
          {isStaff && (
            <>
              <Form.Item
                label="نام کاربری"
                name="username"
                rules={[{ required: true, message: 'نام کاربری را وارد کنید' }]}
                extra="ورود اپراتور با نام کاربری و رمز عبور انجام می‌شود."
              >
                <Input dir="ltr" placeholder="username" autoComplete="off" />
              </Form.Item>
              <Form.Item
                label="رمز عبور"
                name="password"
                rules={editing ? [] : [{ required: true, message: 'رمز عبور را وارد کنید' }]}
                extra={editing ? 'برای تغییر رمز پر کنید؛ در غیر این صورت خالی بماند.' : 'حداقل ۸ کاراکتر.'}
              >
                <Input.Password dir="ltr" autoComplete="new-password" />
              </Form.Item>
              {!editing && (
                <Text type="secondary" style={{ display: 'block', marginTop: -8 }}>
                  نقش: اپراتور
                </Text>
              )}
            </>
          )}
        </Form>
      </Modal>
    </div>
  );
}
