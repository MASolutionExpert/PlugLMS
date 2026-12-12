'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Descriptions, Space, Table, Tag, Typography, message } from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { api } from '@/lib/api-client';
import { can } from '@/lib/session';

const { Text } = Typography;

interface ReportRow {
  userId: number;
  fullName: string;
  phone: string;
  attended: boolean;
  joinedAt: string | null;
  joinSource: string | null;
  joinCount: number;
  examTaken: boolean;
  awarded: number | null;
  total: number | null;
  percentage: number | null;
}

interface CourseReport {
  course: {
    id: number;
    title: string;
    status: string;
    startsAt: string | null;
    endsAt: string | null;
    participantCount: number;
  };
  exam: {
    exists: boolean;
    title: string | null;
    status: string | null;
    maximumScore: number | null;
  };
  summary: {
    participants: number;
    attended: number;
    absent: number;
    attendanceRate: number;
    gradedCount: number;
    averageScore: number;
    averagePercentage: number;
  };
  rows: ReportRow[];
  /** The cursor of the next page of participants; null when this is the last page. */
  nextCursor: number | null;
}

function apiErrorMessage(error: unknown, fallback: string): string {
  return (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}

export default function ReportPanel({ courseId }: { courseId: string }) {
  const [report, setReport] = useState<CourseReport | null>(null);
  const [loading, setLoading] = useState(false);
  // Server-side pagination: the cursor of every visited page, so "previous" can walk back.
  const [cursorStack, setCursorStack] = useState<Array<number | null>>([null]);
  const cursor = cursorStack[cursorStack.length - 1] ?? null;

  const load = useCallback(
    async (target: number | null) => {
      setLoading(true);
      try {
        const query = target === null ? '' : `?cursor=${target}`;
        const { data } = await api.get<{ item: CourseReport }>(
          `/api/courses/${courseId}/report${query}`,
        );
        setReport(data.item);
      } catch (error) {
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status !== 404) message.error(apiErrorMessage(error, 'بارگذاری گزارش ناموفق بود'));
        setReport(null);
      } finally {
        setLoading(false);
      }
    },
    [courseId],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  const nextPage = () => {
    if (!report || report.nextCursor === null) return;
    setCursorStack([...cursorStack, report.nextCursor]);
    void load(report.nextCursor);
  };

  const prevPage = () => {
    if (cursorStack.length <= 1) return;
    const stack = cursorStack.slice(0, -1);
    setCursorStack(stack);
    void load(stack[stack.length - 1] ?? null);
  };

  const exportReport = (format: 'csv' | 'xlsx') => {
    // Browser handles the download natively with the token it already holds.
    window.location.href = `/api/courses/${courseId}/report/export?format=${format}`;
  };

  const columns = [
    { title: '#', dataIndex: 'userId', width: 56 },
    { title: 'نام', dataIndex: 'fullName' },
    { title: 'شماره موبایل', dataIndex: 'phone', render: (phone: string) => <span dir="ltr">{phone}</span> },
    {
      title: 'حضور',
      dataIndex: 'attended',
      width: 110,
      render: (attended: boolean) =>
        attended ? <Tag color="green">حاضر</Tag> : <Tag color="red">غایب</Tag>,
    },
    {
      title: 'زمان ورود',
      dataIndex: 'joinedAt',
      render: (value: string | null) => (value ? dayjs(value).format('YYYY/MM/DD HH:mm') : '—'),
    },
    {
      title: 'امتیاز آزمون',
      key: 'score',
      render: (_: unknown, row: ReportRow) =>
        row.examTaken ? `${row.awarded} از ${row.total} (${row.percentage}%)` : '—',
    },
  ];

  if (loading && !report) {
    return <Card loading style={{ marginBottom: 16 }} />;
  }

  if (!report) {
    return (
      <Card title="گزارش دوره" style={{ marginBottom: 16 }}>
        <Text type="secondary">گزارشی برای این دوره یافت نشد.</Text>
      </Card>
    );
  }

  return (
    <Card title="گزارش حضور و امتیاز" style={{ marginBottom: 16 }}>
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        <div className="toolbar toolbar-between" style={{ marginBottom: 0 }}>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load(cursor)}>
            به‌روزرسانی
          </Button>
          {can('reports.export') ? (
            <div className="toolbar">
              <Button icon={<DownloadOutlined />} onClick={() => exportReport('csv')}>
                خروجی CSV
              </Button>
              <Button type="primary" icon={<DownloadOutlined />} onClick={() => exportReport('xlsx')}>
                خروجی اکسل
              </Button>
            </div>
          ) : null}
        </div>
        <Descriptions column={{ xs: 1, sm: 2, lg: 3 }} size="small" bordered>
          <Descriptions.Item label="شرکت‌کنندگان">{report.summary.participants}</Descriptions.Item>
          <Descriptions.Item label="حاضر">
            <Tag color="green">{report.summary.attended}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="غایب">
            <Tag color="red">{report.summary.absent}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="نرخ حضور">{report.summary.attendanceRate}٪</Descriptions.Item>
          <Descriptions.Item label="شرکت‌کننده در آزمون">{report.summary.gradedCount}</Descriptions.Item>
          <Descriptions.Item label="میانگین امتیاز">{report.summary.averageScore}</Descriptions.Item>
          <Descriptions.Item label="میانگین درصد">{report.summary.averagePercentage}٪</Descriptions.Item>
        </Descriptions>

        {report.rows.length === 0 ? (
          <Alert type="info" showIcon message="هنوز شرکت‌کننده‌ای در این دوره ثبت نشده است." />
        ) : (
          <Table
            rowKey="userId"
            columns={columns}
            dataSource={report.rows}
            pagination={false}
            scroll={{ x: 'max-content' }}
          />
        )}

        <Space wrap>
          <Button onClick={prevPage} disabled={cursorStack.length <= 1} loading={loading}>
            صفحه قبلی
          </Button>
          <Button onClick={nextPage} disabled={report.nextCursor === null} loading={loading}>
            صفحه بعدی
          </Button>
          <Text type="secondary">
            {report.rows.length > 0
              ? `${report.rows.length} شرکت‌کننده در این صفحه`
              : 'شرکت‌کننده‌ای در این صفحه نیست'}
            {' — '}
            مجموع {report.summary.participants} شرکت‌کننده
          </Text>
        </Space>

        <Text type="secondary">
          حضور از طریق رویداد واقعی ورود به وبینار ثبت می‌شود؛ شرکت‌کننده‌ای که وارد نشده باشد در فهرست
          «غایب» است.
        </Text>
      </Space>
    </Card>
  );
}
