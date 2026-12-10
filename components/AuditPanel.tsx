'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Card, Input, Space, Table, Typography, message } from 'antd';
import dayjs from 'dayjs';
import { ReloadOutlined } from '@ant-design/icons';
import { api } from '@/lib/api-client';
import type { AuditEntry } from '@/lib/audit-list';

const { Text } = Typography;

interface AuditPageResponse {
  items: AuditEntry[];
  nextCursor: number | null;
}

/** Compact one-line summary of an entry's meta blob; objects are flattened to keep the column stable. */
function summarizeMeta(meta: Record<string, unknown> | null): string {
  if (!meta) return '—';
  const entries = Object.entries(meta);
  if (entries.length === 0) return '—';
  return entries.map(([key, value]) => (value !== null && typeof value === 'object' ? `${key}: [نقش/مقدار]` : `${key}: ${String(value)}`)).join(' · ');
}

export default function AuditPanel() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [actionFilter, setActionFilter] = useState('');
  const [nextCursor, setNextCursor] = useState<number | null>(null);

  // Cursor pagination: an explicit reset=false appends the next page to the running list so the
  // operator can walk the trail without losing earlier rows. Any filter change resets the list.
  const load = useCallback(
    async (cursor: number | null, action: string, reset = true) => {
      setLoading(true);
      try {
        const query = new URLSearchParams();
        if (action) query.set('action', action);
        if (cursor !== null) query.set('cursor', String(cursor));
        query.set('limit', '50');
        const { data } = await api.get<AuditPageResponse>(`/api/audit?${query.toString()}`);
        setEntries((current) => (reset ? data.items : [...current, ...data.items]));
        setNextCursor(data.nextCursor);
      } catch (error) {
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status !== 404) message.error('بارگذاری گزارش رفت‌وآمد ناموفق بود');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(null, '');
  }, [load]);

  const applyFilter = () => {
    setEntries([]);
    void load(null, actionFilter.trim());
  };

  const columns = [
    {
      title: 'زمان',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 190,
      render: (value: string) => dayjs(value).format('YYYY/MM/DD HH:mm:ss'),
    },
    { title: 'کاربر', dataIndex: 'userFullName', key: 'user', render: (value: string | null) => value || 'سیستمی' },
    {
      title: 'عملیات',
      dataIndex: 'action',
      key: 'action',
      render: (value: string) => <code>{value}</code>,
    },
    {
      title: 'موضوع',
      key: 'entity',
      render: (_: unknown, row: AuditEntry) => (row.entity ? `${row.entity} #${row.entityId ?? '—'}` : '—'),
    },
    { title: 'جزئیات', key: 'meta', width: 380, render: (_: unknown, row: AuditEntry) => summarizeMeta(row.meta) },
    {
      title: 'آی‌پی',
      dataIndex: 'ip',
      width: 160,
      render: (value: string | null) => (value ? <span dir="ltr">{value}</span> : '—'),
    },
  ];

  return (
    <Card
      title="گزارش رفت‌وآمد سیستم"
      style={{ marginBottom: 16 }}
      extra={<Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load(null, actionFilter.trim())}>به‌روزرسانی</Button>}
    >
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        <Space wrap>
          <Input
            value={actionFilter}
            onChange={(event) => setActionFilter(event.target.value)}
            placeholder="فیلتر بر اساس عملیات (مثلاً login)"
            onPressEnter={applyFilter}
            style={{ width: 'min(320px, 100%)' }}
          />
          <Button type="primary" onClick={applyFilter}>جست‌وجو</Button>
          <Button onClick={() => void load(null, '')}>پاک‌کردن فیلتر</Button>
        </Space>
        <Table
          rowKey="id"
          columns={columns}
          dataSource={entries}
          pagination={false}
          loading={loading}
          scroll={{ x: 'max-content' }}
        />
        <Space wrap>
          {nextCursor !== null ? (
            <Button loading={loading} onClick={() => void load(nextCursor, actionFilter.trim(), false)}>
              بار بعدی
            </Button>
          ) : null}
          <Text type="secondary">
            {entries.length > 0
              ? `نمایش آخرین ${entries.length} رکورد`
              : 'برای این دوره هنوز رویدادی ثبت نشده است.'}
          </Text>
        </Space>
      </Space>
    </Card>
  );
}
