'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, DatePicker, Form, Input, InputNumber, Modal, Space, Table, Tag, Typography, message } from 'antd';
import { CopyOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useRouter } from 'next/navigation';
import dayjs, { type Dayjs } from 'dayjs';
import { api } from '@/lib/api-client';

const { Text } = Typography;

export interface CourseRow {
  id: number;
  title: string;
  status: string;
  roomReady: boolean;
  participants: number;
  maxParticipants: number;
  startsAt: string | null;
  endsAt: string | null;
}

const STATUS_LABEL: Record<string, { text: string; color: string }> = {
  draft: { text: 'پیش‌نویس', color: 'default' },
  active: { text: 'فعال', color: 'green' },
  archived: { text: 'بایگانی', color: 'orange' },
};

const faDateTime = (value: string | null) => (value ? dayjs(value).format('YYYY/MM/DD HH:mm') : '—');

interface CreateCourseForm {
  title: string;
  description?: string;
  maxParticipants: number;
  startsAt?: Dayjs;
  endsAt?: Dayjs;
}

/** The duplicate form is the same shape, minus the description (it is copied as-is). */
interface DuplicateCourseForm {
  title: string;
  maxParticipants: number;
  startsAt?: Dayjs;
  endsAt?: Dayjs;
}

export default function CoursesPanel() {
  const router = useRouter();
  const [rows, setRows] = useState<CourseRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm<CreateCourseForm>();
  const [duplicateSource, setDuplicateSource] = useState<CourseRow | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const [duplicateForm] = Form.useForm<DuplicateCourseForm>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<{ items: CourseRow[] }>('/api/courses');
      setRows(data.items);
    } catch (error) {
      const message_ = (error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'بارگذاری دوره‌ها ناموفق بود';
      message.error(message_);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createCourse = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const { data } = await api.post<{ room: { ok: boolean; message: string } }>('/api/courses', {
        title: values.title,
        description: values.description,
        maxParticipants: values.maxParticipants,
        startsAt: values.startsAt ? values.startsAt.toISOString() : undefined,
        endsAt: values.endsAt ? values.endsAt.toISOString() : undefined,
      });
      if (data.room.ok) message.success('دوره ساخته شد و اتاق وبینار آماده است');
      else message.warning(`دوره ساخته شد؛ اتاق وبینار آماده نشد: ${data.room.message}`);
      setOpen(false);
      form.resetFields();
      await load();
    } catch (error) {
      const message_ = (error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'ایجاد دوره ناموفق بود';
      message.error(message_);
    } finally {
      setSaving(false);
    }
  };

  /** Open the duplicate popup with the source course's settings prefilled. */
  const openDuplicate = (row: CourseRow) => {
    setDuplicateSource(row);
    duplicateForm.setFieldsValue({
      title: `${row.title} (کپی)`,
      maxParticipants: row.maxParticipants,
      startsAt: row.startsAt ? dayjs(row.startsAt) : undefined,
      endsAt: row.endsAt ? dayjs(row.endsAt) : undefined,
    });
  };

  const closeDuplicate = () => {
    setDuplicateSource(null);
    duplicateForm.resetFields();
  };

  const submitDuplicate = async () => {
    if (!duplicateSource) return;
    const values = await duplicateForm.validateFields();
    setDuplicating(true);
    try {
      const { data } = await api.post<{
        id: number;
        title: string;
        examCopied: boolean;
        questionsCopied: number;
        room: { ok: boolean; message: string };
      }>(`/api/courses/${duplicateSource.id}/duplicate`, {
        title: values.title,
        maxParticipants: values.maxParticipants,
        startsAt: values.startsAt ? values.startsAt.toISOString() : undefined,
        endsAt: values.endsAt ? values.endsAt.toISOString() : undefined,
      });
      message.success(`دوره «${data.title}» ساخته شد (${data.questionsCopied} سؤال آزمون کپی شد)`);
      if (!data.room.ok) message.warning(data.room.message);
      closeDuplicate();
      await load();
    } catch (error) {
      const message_ = (error as { response?: { data?: { error?: string } } })?.response?.data?.error || 'تکرار دوره ناموفق بود';
      message.error(message_);
    } finally {
      setDuplicating(false);
    }
  };

  const columns = [
    { title: '#', dataIndex: 'id', width: 60 },
    { title: 'عنوان دوره', dataIndex: 'title' },
    {
      title: 'وضعیت',
      dataIndex: 'status',
      render: (status: string) => {
        const label = STATUS_LABEL[status] ?? { text: status, color: 'default' };
        return <Tag color={label.color}>{label.text}</Tag>;
      },
    },
    {
      title: 'اتاق وبینار',
      dataIndex: 'roomReady',
      render: (ready: boolean) => (ready ? <Tag color="green">آماده</Tag> : <Tag>ساخته نشده</Tag>),
    },
    {
      title: 'شرکت‌کنندگان',
      dataIndex: 'participants',
      render: (count: number, row: CourseRow) => `${count} از ${row.maxParticipants}`,
    },
    { title: 'شروع', dataIndex: 'startsAt', render: faDateTime },
    {
      title: 'مدیریت',
      key: 'actions',
      render: (_: unknown, row: CourseRow) => (
        <Space>
          <Button type="link" onClick={() => router.push(`/courses/${row.id}`)}>
            باز کردن
          </Button>
          <Button
            type="link"
            icon={<CopyOutlined />}
            onClick={() => openDuplicate(row)}
          >
            تکرار
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div className="toolbar toolbar-between">
        <Text type="secondary">دوره‌ها، اتاق وبینار و شرکت‌کنندگان</Text>
        <div className="toolbar">
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            به‌روزرسانی
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
            دوره جدید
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
        title="دوره جدید"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={createCourse}
        okText="ساخت دوره"
        cancelText="انصراف"
        confirmLoading={saving}
      >
        <Form form={form} layout="vertical" initialValues={{ maxParticipants: 100 }}>
          <Form.Item label="عنوان دوره" name="title" rules={[{ required: true, message: 'عنوان دوره را وارد کنید' }]}>
            <Input placeholder="مثلاً آموزش ایمنی کار" />
          </Form.Item>
          <Form.Item label="توضیحات" name="description">
            <Input.TextArea rows={3} placeholder="توضیح کوتاه دوره" />
          </Form.Item>
          <Form.Item label="حداکثر شرکت‌کننده" name="maxParticipants" rules={[{ required: true }]}>
            <InputNumber min={1} max={1000} style={{ width: '100%' }} />
          </Form.Item>
          <div className="toolbar">
            <Form.Item label="زمان شروع" name="startsAt">
              <DatePicker showTime format="YYYY/MM/DD HH:mm" />
            </Form.Item>
            <Form.Item label="زمان پایان" name="endsAt">
              <DatePicker showTime format="YYYY/MM/DD HH:mm" />
            </Form.Item>
          </div>
        </Form>
      </Modal>

      <Modal
        title={
          <Space>
            <CopyOutlined />
            تکرار دوره
          </Space>
        }
        open={duplicateSource !== null}
        onCancel={closeDuplicate}
        onOk={() => void submitDuplicate()}
        okText="ساخت کپی"
        cancelText="انصراف"
        confirmLoading={duplicating}
      >
        <Form form={duplicateForm} layout="vertical">
          <Form.Item label="عنوان دوره جدید" name="title" rules={[{ required: true, message: 'عنوان دوره را وارد کنید' }]}>
            <Input placeholder="مثلاً آموزش ایمنی کار (کپی)" />
          </Form.Item>
          <Form.Item label="حداکثر شرکت‌کننده" name="maxParticipants" rules={[{ required: true }]}>
            <InputNumber min={1} max={1000} style={{ width: '100%' }} />
          </Form.Item>
          <div className="toolbar">
            <Form.Item label="زمان شروع" name="startsAt">
              <DatePicker showTime format="YYYY/MM/DD HH:mm" />
            </Form.Item>
            <Form.Item label="زمان پایان" name="endsAt">
              <DatePicker showTime format="YYYY/MM/DD HH:mm" />
            </Form.Item>
          </div>
        </Form>
        <Space direction="vertical" size={2}>
          <Text type="secondary">توضیحات، آزمون و همهٔ سؤال‌های فعال آن به‌همراه تنظیمات کپی می‌شوند.</Text>
          <Text type="secondary">شرکت‌کنندگان دورهٔ اصلی کپی نمی‌شوند؛ لیست کپی خالی شروع می‌شود.</Text>
        </Space>
      </Modal>
    </div>
  );
}
