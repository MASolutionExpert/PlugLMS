import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Card,
  Table,
  Space,
  Input,
  Modal,
  Form,
  Tag,
  message,
  Popconfirm,
  Typography,
} from 'antd';
import { PlusOutlined, ReloadOutlined, TeamOutlined, LinkOutlined } from '@ant-design/icons';
import { api } from '../api/client';
import { useAuth } from '../AuthContext';
import type { ColumnsType } from 'antd/es/table';

const { Title, Text } = Typography;

interface CourseRow {
  id: number;
  title: string;
  description: string | null;
  status: string;
  roomReady: boolean;
  maxParticipants: number;
  participantCount: number;
  createdAt: string;
}

const STATUS_LABEL: Record<string, { text: string; color: string }> = {
  draft: { text: 'پیش‌نویس', color: 'default' },
  active: { text: 'فعال', color: 'green' },
  archived: { text: 'بایگانی', color: 'red' },
};

export default function CoursesPage() {
  const { hasPermission } = useAuth();
  const [rows, setRows] = useState<CourseRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<CourseRow | null>(null);
  const [participantsFor, setParticipantsFor] = useState<CourseRow | null>(null);
  const [form] = Form.useForm();

  const canManage = hasPermission('courses.manage');
  const canManageParticipants = hasPermission('participants.manage') || canManage;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/courses', { params: { page, pageSize } });
      setRows(data.items);
      setTotal(data.total);
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در بارگذاری دوره‌ها');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  const submitCreate = async () => {
    const values = await form.validateFields();
    try {
      await api.post('/courses', values);
      message.success('دوره ساخته شد');
      setCreateOpen(false);
      form.resetFields();
      load();
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در ساخت دوره');
    }
  };

  const activate = async (c: CourseRow) => {
    try {
      await api.post(`/courses/${c.id}/activate`);
      message.success('اتاق وبینار ساخته و دوره فعال شد');
      load();
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در ساخت اتاق وبینار');
    }
  };

  const toggleStatus = async (c: CourseRow) => {
    const next = c.status === 'active' ? 'draft' : 'active';
    try {
      await api.put(`/courses/${c.id}`, { status: next });
      message.success('وضعیت دوره تغییر کرد');
      load();
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در تغییر وضعیت');
    }
  };

  const columns: ColumnsType<CourseRow> = [
    { title: '#', dataIndex: 'id', width: 60 },
    { title: 'عنوان', dataIndex: 'title' },
    {
      title: 'وضعیت',
      dataIndex: 'status',
      render: (s: string) => {
        const meta = STATUS_LABEL[s] ?? { text: s, color: 'default' };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    {
      title: 'اتاق وبینار',
      dataIndex: 'roomReady',
      render: (v: boolean) => (v ? <Tag color="green">آماده</Tag> : <Tag color="orange">ساخته نشده</Tag>),
    },
    {
      title: 'شرکت‌کنندگان',
      dataIndex: 'participantCount',
      render: (v: number, c) => (
        <Button
          type="link"
          icon={<TeamOutlined />}
          onClick={() => setParticipantsFor(c)}
          disabled={!canManageParticipants}
        >
          {v}
        </Button>
      ),
    },
    { title: 'ظرفیت', dataIndex: 'maxParticipants', width: 90 },
    {
      title: 'عملیات',
      render: (_, c) => (
        <Space>
          {canManage && !c.roomReady && (
            <Button type="primary" size="small" onClick={() => activate(c)}>
              ساخت اتاق و فعال‌سازی
            </Button>
          )}
          {canManage && c.roomReady && (
            <Popconfirm
              title={c.status === 'active' ? 'غیرفعال‌سازی دوره؟' : 'فعال‌سازی دوره؟'}
              onConfirm={() => toggleStatus(c)}
            >
              <Button size="small">{c.status === 'active' ? 'غیرفعال‌سازی' : 'فعال‌سازی'}</Button>
            </Popconfirm>
          )}
          {canManage && (
            <Button size="small" onClick={() => setEditing(c)}>
              ویرایش
            </Button>
          )}
        </Space>
      ),
    },
  ];

  return (
    <Card
      extra={
        <Space>
          <Button icon={<ReloadOutlined />} onClick={load} />
          {canManage && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              دوره جدید
            </Button>
          )}
        </Space>
      }
    >
      <Title level={4}>دوره‌ها</Title>
      <Table
        rowKey="id"
        columns={columns}
        dataSource={rows}
        loading={loading}
        pagination={{
          current: page,
          pageSize,
          total,
          showTotal: (t) => `مجموع ${t} دوره`,
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
          },
        }}
      />

      {/* Create course */}
      <Modal
        title="ایجاد دوره جدید"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={submitCreate}
        okText="ذخیره"
        cancelText="انصراف"
        destroyOnClose
      >
        <Form form={form} layout="vertical" initialValues={{ maxParticipants: 100 }}>
          <Form.Item name="title" label="عنوان دوره" rules={[{ required: true, message: 'عنوان الزامی است' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="description" label="توضیحات">
            <Input.TextArea rows={3} />
          </Form.Item>
          <Form.Item name="maxParticipants" label="حداکثر شرکت‌کنندگان">
            <Input type="number" />
          </Form.Item>
        </Form>
      </Modal>

      {/* Edit course */}
      <EditCourseModal
        course={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          load();
        }}
      />

      {/* Participants */}
      {participantsFor && (
        <ParticipantsModal course={participantsFor} canManage={canManageParticipants} onClose={() => setParticipantsFor(null)} />
      )}
    </Card>
  );
}

function EditCourseModal({
  course,
  onClose,
  onSaved,
}: {
  course: CourseRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (course) form.setFieldsValue({ title: course.title, description: course.description });
  }, [course, form]);

  const save = async () => {
    if (!course) return;
    const values = await form.validateFields();
    setSaving(true);
    try {
      await api.put(`/courses/${course.id}`, values);
      message.success('دوره به‌روزرسانی شد');
      onSaved();
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در ذخیره');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="ویرایش دوره"
      open={!!course}
      onCancel={onClose}
      onOk={save}
      okText="ذخیره"
      cancelText="انصراف"
      destroyOnClose
      confirmLoading={saving}
    >
      <Form form={form} layout="vertical">
        <Form.Item name="title" label="عنوان دوره" rules={[{ required: true, message: 'عنوان الزامی است' }]}>
          <Input />
        </Form.Item>
        <Form.Item name="description" label="توضیحات">
          <Input.TextArea rows={3} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function ParticipantsModal({
  course,
  canManage,
  onClose,
}: {
  course: CourseRow;
  canManage: boolean;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<{ userId: number; fullName: string; phone: string; isActive: boolean }[]>([]);
  const [loading, setLoading] = useState(false);
  const [bulk, setBulk] = useState('');
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get(`/courses/${course.id}/participants`);
      setRows(data.items);
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در بارگذاری شرکت‌کنندگان');
    } finally {
      setLoading(false);
    }
  }, [course.id]);

  useEffect(() => {
    load();
  }, [load]);

  const add = async () => {
    if (!bulk.trim()) return;
    setAdding(true);
    try {
      const { data } = await api.post(`/courses/${course.id}/participants`, { phones: bulk });
      message.success(`${data.added} نفر افزوده شد${data.skipped ? `، ${data.skipped} نفر رد شد` : ''}`);
      setBulk('');
      load();
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در افزودن شرکت‌کنندگان');
    } finally {
      setAdding(false);
    }
  };

  const remove = async (userId: number) => {
    try {
      await api.delete(`/courses/${course.id}/participants/${userId}`);
      message.success('شرکت‌کننده حذف شد');
      load();
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در حذف');
    }
  };

  const columns: ColumnsType<{ userId: number; fullName: string; phone: string; isActive: boolean }> = [
    { title: 'نام', dataIndex: 'fullName' },
    { title: 'شماره موبایل', dataIndex: 'phone', render: (p) => <span dir="ltr">{p}</span> },
    {
      title: 'وضعیت',
      dataIndex: 'isActive',
      render: (v: boolean) => (v ? <Tag color="green">فعال</Tag> : <Tag color="red">غیرفعال</Tag>),
    },
    {
      title: 'عملیات',
      render: (_, r) =>
        canManage && (
          <Popconfirm title="حذف از دوره؟" onConfirm={() => remove(r.userId)}>
            <Button type="link" danger>
              حذف
            </Button>
          </Popconfirm>
        ),
    },
  ];

  return (
    <Modal
      title={`شرکت‌کنندگان دوره «${course.title}»`}
      open
      onCancel={onClose}
      footer={null}
      width={720}
      destroyOnClose
    >
      {canManage && (
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Input.TextArea
            rows={3}
            dir="ltr"
            placeholder="شماره‌ها را با کاما یا خط جدید جدا کنید: 09123456789, 09121112233"
            value={bulk}
            onChange={(e) => setBulk(e.target.value)}
          />
          <Button type="primary" icon={<PlusOutlined />} loading={adding} onClick={add}>
            افزودن شرکت‌کنندگان
          </Button>
        </Space>
      )}
      <Table
        style={{ marginTop: 16 }}
        rowKey="userId"
        columns={columns}
        dataSource={rows}
        loading={loading}
        pagination={false}
        locale={{ emptyText: <Text type="secondary">هنوز شرکت‌کننده‌ای افزوده نشده است</Text> }}
      />
    </Modal>
  );
}
