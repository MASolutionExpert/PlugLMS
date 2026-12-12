'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Popconfirm, Space, Switch, Table, Tag, Typography, message } from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { api } from '@/lib/api-client';
import UserFormModal, { UserFormValues } from '@/components/UserFormModal';

const { Text } = Typography;

export interface UserRow {
  id: number;
  fullName: string;
  phone: string;
  username: string | null;
  nationalId: string | null;
  isActive: boolean;
  roles: { name: string; nameFa: string }[];
}

/** 'staff' lists operators/admins (super admin only); 'participants' lists plain users. */
export type UsersScope = 'staff' | 'participants';

const COPY: Record<UsersScope, { hint: string; add: string; created: string; updated: string; deleted: string }> = {
  staff: {
    hint: 'اپراتورها و مدیران سامانه',
    add: 'افزودن کارمند',
    created: 'کارمند ایجاد شد',
    updated: 'کارمند به‌روزرسانی شد',
    deleted: 'کارمند حذف شد',
  },
  participants: {
    hint: 'کاربران سازمانی',
    add: 'افزودن کاربر',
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
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [formKey, setFormKey] = useState(0);

  // Quick search: name / username / phone / national ID, matched server-side; the input is
  // debounced so typing stays smooth and only one request per pause goes out.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ scope });
      if (debouncedQuery) params.set('q', debouncedQuery);
      const { data } = await api.get<{ items: UserRow[] }>(`/api/users?${params.toString()}`);
      setRows(data.items);
    } catch (error) {
      message.error(apiError(error, 'بارگذاری فهرست ناموفق بود'));
    } finally {
      setLoading(false);
    }
  }, [scope, debouncedQuery]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setFormKey((key) => key + 1);
    setModalOpen(true);
  };

  const openEdit = (row: UserRow) => {
    setEditing(row);
    setFormKey((key) => key + 1);
    setModalOpen(true);
  };

  const submit = async (values: UserFormValues) => {
    setSaving(true);
    try {
      if (editing) {
        const payload: Record<string, unknown> = {
          fullName: values.fullName,
          phone: values.phone,
        };
        if (values.nationalId) payload.nationalId = values.nationalId;
        if (isStaff) {
          payload.username = values.username;
          if (values.password) payload.password = values.password;
        }
        await api.patch(`/api/users/${editing.id}`, payload);
        message.success(copy.updated);
      } else {
        const payload = isStaff
          ? {
              fullName: values.fullName,
              phone: values.phone,
              nationalId: values.nationalId,
              username: values.username,
              password: values.password,
              roleNames: ['ADMIN'],
            }
          : { fullName: values.fullName, phone: values.phone, nationalId: values.nationalId, roleNames: ['PARTICIPANT'] };
        await api.post('/api/users', payload);
        message.success(copy.created);
      }
      setModalOpen(false);
      setEditing(null);
      await load();
    } catch (error) {
      message.error(apiError(error, editing ? 'ذخیره تغییرات ناموفق بود' : 'ایجاد ناموفق بود'));
      throw error;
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
    {
      title: 'شماره موبایل',
      dataIndex: 'phone',
      render: (phone: string) => <span dir="ltr">{phone}</span>,
    },
    {
      title: 'کد ملی',
      dataIndex: 'nationalId',
      render: (nationalId: string | null) => <span dir="ltr">{nationalId || '—'}</span>,
    },
    ...(isStaff
      ? [
          {
            title: 'نام کاربری',
            dataIndex: 'username',
            render: (value: string | null) => <span dir="ltr">{value || '—'}</span>,
          },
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
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: 'var(--ant-color-text-tertiary, rgba(0,0,0,0.45))' }} />}
          placeholder="جستجو: نام، شماره موبایل یا کد ملی"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          style={{ maxWidth: 320 }}
        />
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
        size="middle"
      />

      <UserFormModal
        key={formKey}
        open={modalOpen}
        title={editing ? (isStaff ? 'ویرایش کارمند' : 'ویرایش کاربر') : copy.add}
        confirmLoading={saving}
        variant={isStaff ? 'staff' : 'participant'}
        initial={editing}
        onOk={submit}
        onCancel={() => setModalOpen(false)}
      />
    </div>
  );
}
