'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Input,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { ArrowRightOutlined, LinkOutlined, ReloadOutlined, UserAddOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { api } from '@/lib/api-client';
import { can } from '@/lib/session';
import ExamPanel from '@/components/ExamPanel';
import ReportPanel from '@/components/ReportPanel';

const { Title, Text } = Typography;
const { TextArea } = Input;

interface Participant {
  userId: number;
  fullName: string;
  phone: string;
  addedAt: string;
  linkToken?: string | null;
}

interface CourseDetail {
  id: number;
  title: string;
  description: string | null;
  status: 'draft' | 'active' | 'archived';
  roomId: string | null;
  roomReady: boolean;
  maxParticipants: number;
  startsAt: string | null;
  endsAt: string | null;
  participants: Participant[];
}

interface JoinLink {
  phone: string;
  fullName: string;
  link: string;
  usedAt: string | null;
  expiresAt: string | null;
  status: 'active' | 'expired' | 'used';
}

const fmt = (value: string | null) => (value ? dayjs(value).format('YYYY/MM/DD HH:mm') : '—');

function apiErrorMessage(error: unknown, fallback: string): string {
  return (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}

export default function CoursePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const courseId = params?.id;

  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [links, setLinks] = useState<JoinLink[]>([]);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState('');
  const [importing, setImporting] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);
  const [rotating, setRotating] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!courseId) return;
    setLoading(true);
    try {
      const [courseRes, linksRes] = await Promise.all([
        api.get<{ item: CourseDetail }>(`/api/courses/${courseId}`),
        api.get<{ items: JoinLink[] }>(`/api/courses/${courseId}/links`).catch(() => ({ data: { items: [] } })),
      ]);
      setCourse(courseRes.data.item);
      setLinks(linksRes.data.items);
    } catch (error) {
      message.error(apiErrorMessage(error, 'بارگذاری دوره ناموفق بود'));
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const importParticipants = async () => {
    if (!text.trim()) {
      message.error('فهرست شماره‌ها را وارد کنید');
      return;
    }
    setImporting(true);
    try {
      const { data } = await api.post<{
        added: number;
        alreadyInCourse: number;
        usersCreated: number;
        duplicates: number;
        invalid: string[];
      }>(`/api/courses/${courseId}/participants`, { text });
      message.success(
        `افزوده شد: ${data.added} — قبلاً عضو بودند: ${data.alreadyInCourse} — کاربر جدید: ${data.usersCreated}`,
      );
      if (data.invalid.length > 0) {
        message.warning(`شماره‌های نامعتبر (${data.invalid.length}): ${data.invalid.slice(0, 5).join('، ')}`);
      }
      setText('');
      await load();
    } catch (error) {
      message.error(apiErrorMessage(error, 'افزودن شرکت‌کنندگان ناموفق بود'));
    } finally {
      setImporting(false);
    }
  };

  const removeParticipant = async (phone: string) => {
    try {
      await api.delete(`/api/courses/${courseId}/participants`, { params: { phone } });
      message.success('شرکت‌کننده حذف شد');
      await load();
    } catch (error) {
      message.error(apiErrorMessage(error, 'حذف شرکت‌کننده ناموفق بود'));
    }
  };

  const changeStatus = async (status: CourseDetail['status']) => {
    setSavingStatus(true);
    try {
      const { data } = await api.patch<{ room: { ok: boolean; message: string } | null }>(`/api/courses/${courseId}`, {
        status,
      });
      message.success('وضعیت دوره ذخیره شد');
      if (status === 'active' && data.room && !data.room.ok) message.warning(data.room.message);
      await load();
    } catch (error) {
      message.error(apiErrorMessage(error, 'ذخیره وضعیت ناموفق بود'));
    } finally {
      setSavingStatus(false);
    }
  };

  const provisionRoom = async () => {
    setProvisioning(true);
    try {
      const { data } = await api.post<{ room: { ok: boolean; message: string } }>(`/api/courses/${courseId}/room`);
      if (data.room.ok) message.success(data.room.message);
      else message.error(data.room.message);
      await load();
    } catch (error) {
      message.error(apiErrorMessage(error, 'ساخت اتاق وبینار ناموفق بود'));
    } finally {
      setProvisioning(false);
    }
  };

  const rotateLink = async (phone: string) => {
    setRotating(phone);
    try {
      await api.post(`/api/courses/${courseId}/links`, { phone });
      message.success('لینک جدید صادر شد');
      await load();
    } catch (error) {
      message.error(apiErrorMessage(error, 'صدور لینک جدید ناموفق بود'));
    } finally {
      setRotating(null);
    }
  };

  // The links endpoint reports the phone in display format (09xxxxxxxxx) while the participant list
  // carries the stored format (9xxxxxxxxx): compare them without the leading zero.
  const phoneKey = (value: string) => value.replace(/^0+/, '');
  const linkByPhone = new Map(links.map((link) => [phoneKey(link.phone), link]));

  const columns = [
    { title: '#', dataIndex: 'userId', width: 60 },
    { title: 'نام', dataIndex: 'fullName' },
    { title: 'شماره موبایل', dataIndex: 'phone', render: (phone: string) => <span dir="ltr">{phone}</span> },
    {
      title: 'لینک ورود',
      key: 'link',
      render: (_: unknown, row: Participant) => {
        const link = linkByPhone.get(phoneKey(row.phone));
        if (!link) return <Tag>در حال ساخت</Tag>;
        return (
          <Space direction="vertical" size={4}>
            <Space>
              <LinkOutlined />
              <Text copyable={{ text: link.link }} style={{ maxWidth: 240, display: 'inline-block' }} ellipsis>
                {link.link}
              </Text>
              {link.status === 'active' ? <Tag color="green">معتبر</Tag> : null}
              {link.status === 'expired' ? <Tag color="orange">منقضی</Tag> : null}
              {link.status === 'used' ? <Tag>استفاده‌شده</Tag> : null}
            </Space>
            <Space size={8}>
              <Text type="secondary">{link.expiresAt ? `انقضا: ${fmt(link.expiresAt)}` : 'انقضا: نامشخص'}</Text>
              <Button
                size="small"
                icon={<ReloadOutlined />}
                loading={rotating === row.phone}
                onClick={() => void rotateLink(row.phone)}
              >
                لینک جدید
              </Button>
            </Space>
          </Space>
        );
      },
    },
    {
      title: 'حذف',
      key: 'remove',
      render: (_: unknown, row: Participant) => (
        <Button danger type="link" onClick={() => removeParticipant(row.phone)}>
          حذف
        </Button>
      ),
    },
  ];

  return (
    <div className="page-pad">
      <div className="app-content">
      <div className="toolbar toolbar-between">
        <Button icon={<ArrowRightOutlined />} onClick={() => router.push('/dashboard')}>
          بازگشت به پنل
        </Button>
        <div className="toolbar">
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            به‌روزرسانی
          </Button>
          <Button loading={provisioning} onClick={provisionRoom}>
            ساخت / بررسی اتاق وبینار
          </Button>
        </div>
      </div>

      <Card title={course ? course.title : 'دوره'} loading={loading && !course} style={{ marginBottom: 16 }}>
        {course ? (
          <Space direction="vertical" style={{ width: '100%' }} size="middle">
            <Descriptions column={{ xs: 1, sm: 2 }} size="small" bordered>
              <Descriptions.Item label="وضعیت">
                <Select
                  value={course.status}
                  loading={savingStatus}
                  style={{ width: 140 }}
                  onChange={(value) => void changeStatus(value as CourseDetail['status'])}
                  options={[
                    { value: 'draft', label: 'پیش‌نویس' },
                    { value: 'active', label: 'فعال' },
                    { value: 'archived', label: 'بایگانی' },
                  ]}
                />
              </Descriptions.Item>
              <Descriptions.Item label="اتاق وبینار">
                {course.roomReady ? <Tag color="green">آماده</Tag> : <Tag>ساخته نشده</Tag>}
                {course.roomId ? <Text type="secondary" dir="ltr"> ({course.roomId})</Text> : null}
              </Descriptions.Item>
              <Descriptions.Item label="شروع">{fmt(course.startsAt)}</Descriptions.Item>
              <Descriptions.Item label="پایان">{fmt(course.endsAt)}</Descriptions.Item>
              <Descriptions.Item label="ظرفیت">{course.maxParticipants} نفر</Descriptions.Item>
              <Descriptions.Item label="شرکت‌کنندگان">{course.participants.length} نفر</Descriptions.Item>
            </Descriptions>
            {course.description ? <Text type="secondary">{course.description}</Text> : null}
          </Space>
        ) : (
          <Alert type="warning" showIcon message="دوره یافت نشد" />
        )}
      </Card>

      <Tabs
        defaultActiveKey="participants"
        items={[
          {
            key: 'participants',
            label: 'شرکت‌کنندگان',
            children: (
              <Space direction="vertical" style={{ width: '100%' }} size="middle">
                <Card title="افزودن شرکت‌کننده با شماره موبایل">
                  <Space direction="vertical" style={{ width: '100%' }}>
                    <Text type="secondary">
                      شماره‌ها را با کاما، فاصله یا خط جدید جدا کنید؛ خروجی اکسل را به‌صورت ستون شماره بچسبانید. هر شماره یک
                      لینک ورود اختصاصی می‌گیرد.
                    </Text>
                    <TextArea
                      rows={4}
                      value={text}
                      onChange={(event) => setText(event.target.value)}
                      placeholder={'09123456789\n09351112233, 09901234567'}
                      dir="ltr"
                    />
                    <Button type="primary" icon={<UserAddOutlined />} loading={importing} onClick={importParticipants}>
                      افزودن به دوره
                    </Button>
                  </Space>
                </Card>

                <Card title={<Title level={5} style={{ margin: 0 }}>شرکت‌کنندگان</Title>}>
                  <Table
                    rowKey="userId"
                    columns={columns}
                    dataSource={course?.participants ?? []}
                    pagination={{ pageSize: 20 }}
                    scroll={{ x: 'max-content' }}
                  />
                </Card>
              </Space>
            ),
          },
          ...(can('exams.manage')
            ? [{ key: 'exam', label: 'آزمون', children: <ExamPanel courseId={courseId ?? ''} /> }]
            : []),
          ...(can('attendance.view') || can('reports.export')
            ? [{ key: 'report', label: 'گزارش', children: <ReportPanel courseId={courseId ?? ''} /> }]
            : []),
        ]}
      />
      </div>
    </div>
  );
}
