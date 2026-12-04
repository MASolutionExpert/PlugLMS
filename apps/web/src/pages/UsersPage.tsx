import { useCallback, useEffect, useState } from 'react';
import { Button, Card, Table, Space, Input, Select, Modal, Form, Switch, Tag, message, Popconfirm } from 'antd';
import { PlusOutlined, SearchOutlined, ReloadOutlined } from '@ant-design/icons';
import { api } from '../api/client';
import { useAuth } from '../AuthContext';
import type { ColumnsType } from 'antd/es/table';

interface UserRow {
  id: number;
  fullName: string;
  phone: string;
  isActive: boolean;
  lastLoginAt: string | null;
  roles: { name: string; nameFa: string }[];
}

const ROLE_OPTIONS = [
  { value: 'PARTICIPANT', label: 'کاربر' },
  { value: 'ADMIN', label: 'اپراتور' },
  { value: 'SUPER_ADMIN', label: 'سوپر ادمین' },
];

export default function UsersPage() {
  const { hasPermission } = useAuth();
  const [rows, setRows] = useState<UserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [role, setRole] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [form] = Form.useForm();

  const canManage = hasPermission('users.manage');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/users', {
        params: { page, pageSize, role, search: search || undefined },
      });
      setRows(data.items);
      setTotal(data.total);
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در بارگذاری کاربران');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, role, search]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    setModalOpen(true);
  };

  const openEdit = (u: UserRow) => {
    setEditing(u);
    form.setFieldsValue({
      fullName: u.fullName,
      phone: u.phone,
      roleNames: u.roles.map((r) => r.name),
      isActive: u.isActive,
    });
    setModalOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    try {
      if (editing) {
        await api.put(`/users/${editing.id}`, values);
        message.success('کاربر به‌روزرسانی شد');
      } else {
        await api.post('/users', values);
        message.success('کاربر ساخته شد');
      }
      setModalOpen(false);
      load();
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در ذخیره');
    }
  };

  const toggleActive = async (u: UserRow) => {
    try {
      await api.put(`/users/${u.id}`, { isActive: !u.isActive });
      load();
    } catch {
      message.error('خطا در تغییر وضعیت');
    }
  };

  const columns: ColumnsType<UserRow> = [
    { title: '#', dataIndex: 'id', width: 60 },
    { title: 'نام کامل', dataIndex: 'fullName' },
    { title: 'شماره موبایل', dataIndex: 'phone', render: (p) => <span dir="ltr">{p}</span> },
    {
      title: 'نقش‌ها',
      dataIndex: 'roles',
      render: (roles: UserRow['roles']) =>
        roles.map((r) => <Tag key={r.name} color="blue">{r.nameFa}</Tag>),
    },
    {
      title: 'فعال',
      dataIndex: 'isActive',
      render: (v, u) =>
        canManage ? (
          <Popconfirm title="تغییر وضعیت؟" onConfirm={() => toggleActive(u)}>
            <Switch checked={v} />
          </Popconfirm>
        ) : (
          <Tag color={v ? 'green' : 'red'}>{v ? 'فعال' : 'غیرفعال'}</Tag>
        ),
    },
    {
      title: 'آخرین ورود',
      dataIndex: 'lastLoginAt',
      render: (d) => (d ? new Date(d).toLocaleString('fa-IR') : '—'),
    },
    {
      title: 'عملیات',
      render: (_, u) =>
        canManage && <Button type="link" onClick={() => openEdit(u)}>ویرایش</Button>,
    },
  ];

  return (
    <Card
      extra={
        <Space>
          <Select
            allowClear
            placeholder="نقش"
            style={{ width: 140 }}
            options={ROLE_OPTIONS}
            value={role}
            onChange={(v) => { setRole(v); setPage(1); }}
          />
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="جست‌وجو (نام یا شماره)"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            style={{ width: 220 }}
          />
          <Button icon={<ReloadOutlined />} onClick={load} />
          {canManage && (
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
              کاربر جدید
            </Button>
          )}
        </Space>
      }
    >
      <Table
        rowKey="id"
        columns={columns}
        dataSource={rows}
        loading={loading}
        pagination={{
          current: page,
          pageSize,
          total,
          showTotal: (t) => `مجموع ${t} کاربر`,
          onChange: (p, ps) => { setPage(p); setPageSize(ps); },
        }}
      />

      <Modal
        title={editing ? 'ویرایش کاربر' : 'ایجاد کاربر جدید'}
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={submit}
        okText="ذخیره"
        cancelText="انصراف"
        destroyOnClose
      >
        <Form form={form} layout="vertical" initialValues={{ isActive: true, roleNames: ['PARTICIPANT'] }}>
          <Form.Item name="fullName" label="نام کامل" rules={[{ required: true, message: 'نام الزامی است' }]}>
            <Input />
          </Form.Item>
          <Form.Item
            name="phone"
            label="شماره موبایل"
            rules={[{ required: true, message: 'شماره الزامی است' }]}>
            <Input dir="ltr" placeholder="09xxxxxxxxx" />
          </Form.Item>
          <Form.Item name="roleNames" label="نقش‌ها" rules={[{ required: true, message: 'حداقل یک نقش' }]}>
            <Select mode="multiple" options={ROLE_OPTIONS} />
          </Form.Item>
          <Form.Item name="isActive" label="فعال" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
