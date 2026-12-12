'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  ArrowRightOutlined,
  FileExcelOutlined,
  InboxOutlined,
  LinkOutlined,
  ReloadOutlined,
  SearchOutlined,
  TeamOutlined,
  UserAddOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { api } from '@/lib/api-client';
import { can } from '@/lib/session';
import ExamPanel from '@/components/ExamPanel';
import AttendancePanel from '@/components/AttendancePanel';
import GradesPanel from '@/components/GradesPanel';
import ReportPanel from '@/components/ReportPanel';
import UserFormModal, { UserFormValues } from '@/components/UserFormModal';

const { Title, Text } = Typography;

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

interface ImportOutcome {
  added: number;
  alreadyInCourse: number;
  usersCreated: number;
  usersEnriched: number;
  duplicates: number;
  rowErrors: { row: number; reason: string }[];
  total: number;
}

/** An existing user the database search found; enrollable with one click. */
interface DbUserHit {
  id: number;
  fullName: string;
  phone: string;
  nationalId: string | null;
  isActive: boolean;
}

const fmt = (value: string | null) => (value ? dayjs(value).format('YYYY/MM/DD HH:mm') : '—');

function apiErrorMessage(error: unknown, fallback: string): string {
  return (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}

function importSummaryText(outcome: ImportOutcome): string {
  return `افزوده شد: ${outcome.added} — کاربر جدید: ${outcome.usersCreated} — قبلاً عضو بودند: ${outcome.alreadyInCourse}`;
}

export default function CoursePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const courseId = params?.id;

  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [links, setLinks] = useState<JoinLink[]>([]);
  const [loading, setLoading] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkFile, setBulkFile] = useState<File | null>(null);
  const [bulkUploading, setBulkUploading] = useState(false);
  // «افزودن از دیتابیس»: the popup that searches existing users and enrolls one in a click.
  const [dbOpen, setDbOpen] = useState(false);
  const [dbQuery, setDbQuery] = useState('');
  const [dbResults, setDbResults] = useState<DbUserHit[]>([]);
  const [dbSearching, setDbSearching] = useState(false);
  const [dbAddingId, setDbAddingId] = useState<number | null>(null);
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

  /** Single participant: the same popup as user creation, writing through the shared roster path. */
  const addParticipant = async (values: UserFormValues) => {
    if (!courseId) return;
    setAdding(true);
    try {
      const { data } = await api.post<ImportOutcome>(`/api/courses/${courseId}/participants`, {
        entries: [{ phone: values.phone, nationalId: values.nationalId, fullName: values.fullName }],
      });
      if (data.rowErrors.length > 0) {
        message.error(data.rowErrors[0].reason);
        return;
      }
      if (data.added === 0 && data.alreadyInCourse > 0) {
        message.info('این کاربر قبلاً در دوره ثبت شده است');
      } else {
        message.success(importSummaryText(data));
      }
      setAddOpen(false);
      await load();
    } catch (error) {
      message.error(apiErrorMessage(error, 'افزودن شرکت‌کننده ناموفق بود'));
      throw error;
    } finally {
      setAdding(false);
    }
  };

  /** Bulk import: .xlsx with columns left→right: phone, national ID, full name. */
  const importExcel = async () => {
    if (!courseId) return;
    if (!bulkFile) {
      message.error('فایل اکسل را انتخاب کنید');
      return;
    }
    setBulkUploading(true);
    try {
      const form = new FormData();
      form.append('file', bulkFile);
      const { data } = await api.post<ImportOutcome>(`/api/courses/${courseId}/participants/import`, form);
      message.success(importSummaryText(data));
      if (data.duplicates > 0) message.info(`${data.duplicates} ردیف تکراری نادیده گرفته شد`);
      if (data.rowErrors.length > 0) {
        message.warning(`ردیف‌های نامعتبر: ${data.rowErrors.length} — نمونه: ${data.rowErrors[0].reason}`);
      }
      setBulkOpen(false);
      setBulkFile(null);
      await load();
    } catch (error) {
      message.error(apiErrorMessage(error, 'ثبت گروهی ناموفق بود'));
    } finally {
      setBulkUploading(false);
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

  // «افزودن از دیتابیس»: search the users register and enroll an existing user in one click,
  // through the same roster endpoint as manual entry — no new user record is created.
  const searchDbUsers = useCallback(
    async (q: string) => {
      if (!courseId) return;
      setDbSearching(true);
      try {
        const { data } = await api.get<{ items: DbUserHit[] }>(
          `/api/courses/${courseId}/participants/search`,
          { params: q.trim() ? { q: q.trim() } : undefined },
        );
        setDbResults(data.items);
      } catch (error) {
        message.error(apiErrorMessage(error, 'جستجوی کاربران ناموفق بود'));
      } finally {
        setDbSearching(false);
      }
    },
    [courseId],
  );

  // Debounced search while the popup is open; an empty query lists the newest users.
  useEffect(() => {
    if (!dbOpen) return undefined;
    const timer = setTimeout(() => void searchDbUsers(dbQuery), 300);
    return () => clearTimeout(timer);
  }, [dbOpen, dbQuery, searchDbUsers]);

  const addFromDb = async (hit: DbUserHit) => {
    if (!courseId) return;
    setDbAddingId(hit.id);
    try {
      const { data } = await api.post<ImportOutcome>(`/api/courses/${courseId}/participants`, {
        entries: [{ phone: hit.phone, nationalId: hit.nationalId, fullName: hit.fullName }],
      });
      if (data.rowErrors.length > 0) {
        message.error(data.rowErrors[0].reason);
        return;
      }
      message.success(`${hit.fullName} به دوره افزوده شد`);
      setDbResults((rows) => rows.filter((row) => row.id !== hit.id));
      await load();
    } catch (error) {
      message.error(apiErrorMessage(error, 'افزودن به دوره ناموفق بود'));
    } finally {
      setDbAddingId(null);
    }
  };

  const closeDbSearch = () => {
    setDbOpen(false);
    setDbQuery('');
    setDbResults([]);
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

  const dbColumns = [
    {
      title: 'نام',
      dataIndex: 'fullName',
      render: (fullName: string, row: DbUserHit) => (
        <Space>
          <span>{fullName}</span>
          {row.isActive ? null : <Tag color="orange">غیرفعال</Tag>}
        </Space>
      ),
    },
    {
      title: 'شماره موبایل',
      dataIndex: 'phone',
      render: (phone: string) => <span dir="ltr">{phone}</span>,
    },
    {
      title: 'کد ملی',
      dataIndex: 'nationalId',
      render: (nationalId: string | null) => (nationalId ? <span dir="ltr">{nationalId}</span> : <Text type="secondary">—</Text>),
    },
    {
      title: 'افزودن',
      key: 'add',
      render: (_: unknown, row: DbUserHit) => (
        <Button
          size="small"
          type="primary"
          icon={<UserAddOutlined />}
          loading={dbAddingId === row.id}
          onClick={() => void addFromDb(row)}
        >
          افزودن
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
                <Card title="ورود شرکت‌کنندگان به دوره">
                  <Space direction="vertical" style={{ width: '100%' }} size="middle">
                    <Space wrap>
                      <Button type="primary" icon={<UserAddOutlined />} onClick={() => setAddOpen(true)}>
                        افزودن کاربر
                      </Button>
                      <Button icon={<TeamOutlined />} onClick={() => setBulkOpen(true)}>
                        افزودن گروهی
                      </Button>
                      <Button icon={<SearchOutlined />} onClick={() => setDbOpen(true)}>
                        افزودن از دیتابیس
                      </Button>
                    </Space>
                    <Text type="secondary">
                      برای افزودن تکی، از دکمه «افزودن کاربر» استفاده کنید (همان فرم ایجاد کاربر: نام، شماره موبایل و کد
                      ملی). اگر کاربر قبلاً در بخش کاربران ثبت شده، از «افزودن از دیتابیس» استفاده کنید تا مشخصات دوباره
                      وارد نشود. برای ثبت گروهی، فایل اکسل با سه ستون از چپ به راست — شماره، کد ملی، نام نام خانوادگی —
                      را از طریق «افزودن گروهی» بارگذاری کنید. به هر شرکت‌کننده یک لینک ورود اختصاصی داده می‌شود.
                    </Text>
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
            ? [{ key: 'attendance', label: 'حضور غیاب', children: <AttendancePanel courseId={courseId ?? ''} /> }]
            : []),
          ...(can('exams.view') || can('exams.manage')
            ? [{ key: 'grades', label: 'نمرات', children: <GradesPanel courseId={courseId ?? ''} /> }]
            : []),
          ...(can('attendance.view') || can('reports.export')
            ? [{ key: 'report', label: 'گزارش', children: <ReportPanel courseId={courseId ?? ''} /> }]
            : []),
        ]}
      />

      <UserFormModal
        open={addOpen}
        title="افزودن کاربر به دوره"
        okText="افزودن به دوره"
        confirmLoading={adding}
        variant="participant"
        onOk={addParticipant}
        onCancel={() => setAddOpen(false)}
      />

      <Modal
        title={
          <Space>
            <FileExcelOutlined style={{ color: '#1a7f37' }} />
            افزودن گروهی با فایل اکسل
          </Space>
        }
        open={bulkOpen}
        onCancel={() => {
          setBulkOpen(false);
          setBulkFile(null);
        }}
        onOk={() => void importExcel()}
        okText="ثبت گروهی"
        cancelText="انصراف"
        okButtonProps={{ disabled: !bulkFile }}
        confirmLoading={bulkUploading}
      >
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Alert
            type="info"
            showIcon
            message="ستون‌های فایل، از چپ به راست: ۱) شماره موبایل ۲) کد ملی ۳) نام نام خانوادگی"
            description="ردیف اول می‌تواند عنوان ستون‌ها باشد. کد ملی باید معتبر و ۱۰ رقمی باشد؛ اگر با صفر شروع می‌شود، ستون را متنی کنید یا صفرها را بنویسید."
          />
          <Upload.Dragger
            accept=".xlsx"
            maxCount={1}
            beforeUpload={(file) => {
              setBulkFile(file);
              return false;
            }}
            onRemove={() => setBulkFile(null)}
            fileList={bulkFile ? [{ uid: 'bulk', name: bulkFile.name, status: 'done' as const }] : []}
          >
            <p className="ant-upload-drag-icon">
              <InboxOutlined />
            </p>
            <p className="ant-upload-text">فایل اکسل (xlsx.) را بکشید و رها کنید یا کلیک کنید</p>
            <p className="ant-upload-hint">حداکثر ۵ مگابایت — حداکثر ۱۰۰۰ ردیف در هر بار</p>
          </Upload.Dragger>
        </Space>
      </Modal>

      <Modal
        title={
          <Space>
            <SearchOutlined style={{ color: '#1677ff' }} />
            افزودن از دیتابیس
          </Space>
        }
        open={dbOpen}
        onCancel={closeDbSearch}
        footer={null}
        width={640}
      >
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: 'rgba(0,0,0,0.45)' }} />}
            placeholder="جستجو با نام، شماره موبایل یا کد ملی…"
            value={dbQuery}
            onChange={(event) => setDbQuery(event.target.value)}
          />
          <Table
            rowKey="id"
            size="small"
            loading={dbSearching}
            columns={dbColumns}
            dataSource={dbResults}
            pagination={false}
            locale={{
              emptyText: dbQuery.trim() ? 'کاربری با این مشخصات یافت نشد' : 'برای جستجو، نام، شماره یا کد ملی را وارد کنید',
            }}
          />
          <Text type="secondary">
            کاربران دارای نقش «شرکت‌کننده» که هنوز عضو این دوره نیستند. با زدن «افزودن»، همان کاربر ثبت‌شده به دوره
            اضافه می‌شود و لازم نیست مشخصاتش دوباره وارد شود.
          </Text>
        </Space>
      </Modal>
      </div>
    </div>
  );
}
