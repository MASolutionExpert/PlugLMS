'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Space, Table, Tag, Typography, message } from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import { api } from '@/lib/api-client';
import { can } from '@/lib/session';
import { formatPresenceDuration } from '@/lib/shared';

const { Text } = Typography;

interface AttendanceRow {
  userId: number;
  fullName: string;
  nationalId: string | null;
  attended: boolean;
  inRoom: boolean;
  durationSeconds: number;
}

interface AttendanceRegister {
  course: { id: number; title: string; participantCount: number };
  summary: { participants: number; present: number; absent: number; inRoom: number };
  rows: AttendanceRow[];
}

function apiErrorMessage(error: unknown, fallback: string): string {
  return (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}

export default function AttendancePanel({ courseId }: { courseId: string }) {
  const [register, setRegister] = useState<AttendanceRegister | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<{ item: AttendanceRegister }>(`/api/courses/${courseId}/attendance`);
      setRegister(data.item);
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      if (status !== 404) message.error(apiErrorMessage(error, 'بارگذاری حضور و غیاب ناموفق بود'));
      setRegister(null);
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const exportRegister = (format: 'csv' | 'xlsx') => {
    window.location.href = `/api/courses/${courseId}/attendance/export?format=${format}`;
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
      title: 'وضعیت حضور غیاب',
      dataIndex: 'attended',
      width: 150,
      render: (attended: boolean, row: AttendanceRow) =>
        attended ? (
          <Space size={4} wrap>
            <Tag color="green">حاضر</Tag>
            {row.inRoom ? <Tag color="blue">در جلسه</Tag> : null}
          </Space>
        ) : (
          <Tag color="red">غایب</Tag>
        ),
    },
    {
      title: 'مدت زمان حضور',
      key: 'duration',
      width: 200,
      render: (_: unknown, row: AttendanceRow) =>
        row.attended ? formatPresenceDuration(row.durationSeconds) : '—',
    },
  ];

  if (loading && !register) {
    return <Card loading style={{ marginBottom: 16 }} />;
  }

  if (!register) {
    return (
      <Card title="حضور و غیاب" style={{ marginBottom: 16 }}>
        <Text type="secondary">دوره یافت نشد.</Text>
      </Card>
    );
  }

  return (
    <Card title="حضور و غیاب دوره" style={{ marginBottom: 16 }}>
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
          <Alert type="info" showIcon message="هنوز شرکت‌کننده‌ای در این دوره ثبت نشده است." />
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
          وضعیت از رویداد واقعی ورود و خروج وبینار ثبت می‌شود؛ شرکت‌کننده‌ای که وارد نشده باشد «غایب»
          است. مدت زمان حضور کسی که اکنون در جلسه است، تا همین لحظه شمرده می‌شود.
        </Text>
      </Space>
    </Card>
  );
}
