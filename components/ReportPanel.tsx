'use client';

/**
 * The report tab of the course page — the aggregate overview only.
 *
 * The per-participant detail (who attended, who scored what) lives in the «حضور غیاب» and
 * «نمرات» tabs, so this panel asks the API for the overview mode (`overview=1`) and never
 * renders a participant table. Three ring charts carry the headline numbers; the counters and
 * the course/exam facts sit below them.
 */

import { useCallback, useEffect, useState } from 'react';
import { Button, Card, Col, Descriptions, Progress, Row, Space, Tag, Typography, message } from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { api } from '@/lib/api-client';
import { can } from '@/lib/session';

const { Text, Title } = Typography;

interface CourseReport {
  course: {
    id: number;
    title: string;
    status: string;
    startsAt: string | null;
    endsAt: string | null;
    participantCount: number;
    maxParticipants: number;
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
}

function apiErrorMessage(error: unknown, fallback: string): string {
  return (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}

/** Green when a rate is healthy, orange in the middle, red when it needs attention. */
function rateColor(rate: number): string {
  if (rate >= 75) return '#1a7f37';
  if (rate >= 50) return '#d48806';
  return '#cf1322';
}

function RingChart({ percent, label, value }: { percent: number; label: string; value: string }) {
  return (
    <div style={{ textAlign: 'center' }}>
      <Progress
        type="circle"
        percent={percent}
        size={128}
        strokeColor={rateColor(percent)}
        format={() => (
          <span>
            <span style={{ fontSize: 20, fontWeight: 600 }}>{percent}%</span>
          </span>
        )}
      />
      <div style={{ marginTop: 8 }}>
        <Text strong>{label}</Text>
        <div>
          <Text type="secondary" style={{ fontSize: 12 }}>{value}</Text>
        </div>
      </div>
    </div>
  );
}

const STATUS_LABEL: Record<string, { text: string; color: string }> = {
  draft: { text: 'پیش‌نویس', color: 'default' },
  active: { text: 'فعال', color: 'green' },
  archived: { text: 'بایگانی', color: 'orange' },
  scheduled: { text: 'زمان‌بندی‌شده', color: 'blue' },
  open: { text: 'فعال', color: 'green' },
};

function StatusTag({ value }: { value: string | null }) {
  if (!value) return <Tag>—</Tag>;
  const label = STATUS_LABEL[value] ?? { text: value, color: 'default' };
  return <Tag color={label.color}>{label.text}</Tag>;
}

const fmt = (value: string | null) => (value ? dayjs(value).format('YYYY/MM/DD HH:mm') : '—');

export default function ReportPanel({ courseId }: { courseId: string }) {
  const [report, setReport] = useState<CourseReport | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<{ item: CourseReport }>(
        `/api/courses/${courseId}/report?overview=1`,
      );
      setReport(data.item);
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      if (status !== 404) message.error(apiErrorMessage(error, 'بارگذاری گزارش ناموفق بود'));
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const exportReport = (format: 'csv' | 'xlsx') => {
    // The export always carries the full detail, regardless of the overview mode on screen.
    window.location.href = `/api/courses/${courseId}/report/export?format=${format}`;
  };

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

  const { summary, course, exam } = report;
  // The share of the enrolled participants who took the exam at all.
  const examParticipation = summary.participants > 0
    ? Math.round((summary.gradedCount / summary.participants) * 10000) / 100
    : 0;

  return (
    <Card title="گزارش کلی دوره" style={{ marginBottom: 16 }}>
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        <div className="toolbar toolbar-between" style={{ marginBottom: 0 }}>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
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

        <Row gutter={[24, 24]} justify="center" style={{ padding: '16px 0' }}>
          <Col xs={24} sm={8} style={{ textAlign: 'center' }}>
            <RingChart
              percent={summary.attendanceRate}
              label="نرخ حضور"
              value={`${summary.attended} از ${summary.participants} شرکت‌کننده`}
            />
          </Col>
          <Col xs={24} sm={8} style={{ textAlign: 'center' }}>
            <RingChart
              percent={examParticipation}
              label="شرکت در آزمون"
              value={exam.exists ? `${summary.gradedCount} از ${summary.participants} شرکت‌کننده` : 'آزمونی تعریف نشده'}
            />
          </Col>
          <Col xs={24} sm={8} style={{ textAlign: 'center' }}>
            <RingChart
              percent={summary.averagePercentage}
              label="میانگین نمره آزمون"
              value={
                exam.exists
                  ? `${summary.averageScore} از ${exam.maximumScore ?? 0} امتیاز`
                  : 'آزمونی تعریف نشده'
              }
            />
          </Col>
        </Row>

        <Row gutter={[16, 16]}>
          <Col xs={12} sm={6}>
            <Card size="small" styles={{ body: { padding: '12px 16px' } }}>
              <Text type="secondary">حاضر</Text>
              <Title level={4} style={{ margin: 0, color: '#1a7f37' }}>{summary.attended}</Title>
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small" styles={{ body: { padding: '12px 16px' } }}>
              <Text type="secondary">غایب</Text>
              <Title level={4} style={{ margin: 0, color: '#cf1322' }}>{summary.absent}</Title>
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small" styles={{ body: { padding: '12px 16px' } }}>
              <Text type="secondary">ظرفیت دوره</Text>
              <Title level={4} style={{ margin: 0 }}>
                {course.participantCount}
                <Text type="secondary" style={{ fontSize: 14 }}> از {course.maxParticipants}</Text>
              </Title>
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small" styles={{ body: { padding: '12px 16px' } }}>
              <Text type="secondary">شرکت‌کننده در آزمون</Text>
              <Title level={4} style={{ margin: 0 }}>{summary.gradedCount}</Title>
            </Card>
          </Col>
        </Row>

        <Descriptions column={{ xs: 1, sm: 2, lg: 3 }} size="small" bordered>
          <Descriptions.Item label="دوره">{course.title}</Descriptions.Item>
          <Descriptions.Item label="وضعیت دوره">
            <StatusTag value={course.status} />
          </Descriptions.Item>
          <Descriptions.Item label="بازه برگزاری">
            {fmt(course.startsAt)} — {fmt(course.endsAt)}
          </Descriptions.Item>
          <Descriptions.Item label="آزمون">
            {exam.exists ? exam.title : <Text type="secondary">آزمونی تعریف نشده است</Text>}
          </Descriptions.Item>
          <Descriptions.Item label="وضعیت آزمون">
            {exam.exists ? <StatusTag value={exam.status} /> : '—'}
          </Descriptions.Item>
          <Descriptions.Item label="حداکثر امتیاز آزمون">
            {exam.exists ? exam.maximumScore : '—'}
          </Descriptions.Item>
        </Descriptions>

        <Text type="secondary">
          جزئیات هر شرکت‌کننده (حضور و نمره) در تب‌های «حضور غیاب» و «نمرات» موجود است. حضور از طریق
          رویداد واقعی ورود به وبینار ثبت می‌شود.
        </Text>
      </Space>
    </Card>
  );
}
