'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Space, Table, Tag, Typography, message } from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import { api } from '@/lib/api-client';
import { can } from '@/lib/session';

const { Text } = Typography;

interface GradesRow {
  userId: number;
  fullName: string;
  nationalId: string | null;
  awarded: number | null;
  total: number | null;
  percentage: number | null;
  inProgress: boolean;
}

interface GradesRegister {
  course: { id: number; title: string };
  exam: { exists: boolean; title: string | null; maximumScore: number | null };
  summary: { gradedCount: number; averagePercentage: number | null };
  rows: GradesRow[];
}

function apiErrorMessage(error: unknown, fallback: string): string {
  return (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}

export default function GradesPanel({ courseId }: { courseId: string }) {
  const [register, setRegister] = useState<GradesRegister | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<{ item: GradesRegister }>(`/api/courses/${courseId}/grades`);
      setRegister(data.item);
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      if (status !== 404) message.error(apiErrorMessage(error, 'بارگذاری نمرات ناموفق بود'));
      setRegister(null);
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const exportRegister = (format: 'csv' | 'xlsx') => {
    window.location.href = `/api/courses/${courseId}/grades/export?format=${format}`;
  };

  const columns = [
    {
      title: 'کد ملی',
      dataIndex: 'nationalId',
      width: 140,
      render: (value: string | null) => <span dir="ltr">{value ?? '—'}</span>,
    },
    { title: 'نام نام خانوادگی', dataIndex: 'fullName' },
    {
      title: 'نمره کسب شده',
      key: 'score',
      width: 180,
      render: (_: unknown, row: GradesRow) => {
        if (row.inProgress || row.awarded === null) return <Tag color="blue">در حال آزمون</Tag>;
        return (
          <span dir="ltr" style={{ unicodeBidi: 'plaintext' }}>
            {`${row.awarded} / ${row.total}`}
            {row.percentage !== null ? <Tag style={{ marginInlineStart: 8 }}>{row.percentage}٪</Tag> : null}
          </span>
        );
      },
    },
  ];

  if (loading && !register) {
    return <Card loading style={{ marginBottom: 16 }} />;
  }

  if (!register) {
    return (
      <Card title="نمرات" style={{ marginBottom: 16 }}>
        <Text type="secondary">دوره یافت نشد.</Text>
      </Card>
    );
  }

  if (!register.exam.exists) {
    return (
      <Card title="نمرات دوره" style={{ marginBottom: 16 }}>
        <Alert type="info" showIcon message="برای این دوره آزمونی ساخته نشده است." />
      </Card>
    );
  }

  return (
    <Card title="نمرات آزمون دوره" style={{ marginBottom: 16 }}>
      <div className="toolbar toolbar-between" style={{ marginBottom: 16 }}>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          به‌روزرسانی
        </Button>
        {can('reports.export') ? (
          <div className="toolbar">
            <Button icon={<DownloadOutlined />} onClick={() => exportRegister('csv')}>
              خروجی CSV
            </Button>
            <Button type="primary" icon={<DownloadOutlined />} onClick={() => exportRegister('xlsx')}>
              خروجی اکسل
            </Button>
          </div>
        ) : null}
      </div>
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        {register.rows.length === 0 ? (
          <Alert type="info" showIcon message="هنوز کسی در آزمون این دوره شرکت نکرده است." />
        ) : (
          <Table
            rowKey="userId"
            columns={columns}
            dataSource={register.rows}
            pagination={{ pageSize: 20 }}
            scroll={{ x: 'max-content' }}
          />
        )}
        <Text type="secondary">
          نمرهٔ هر نفر از جدیدترین تلاشِ ثبت‌شده او در آزمون گرفته می‌شود؛ کسی که آزمون او هنوز
          کامل نشده باشد «در حال آزمون» است.
        </Text>
      </Space>
    </Card>
  );
}
