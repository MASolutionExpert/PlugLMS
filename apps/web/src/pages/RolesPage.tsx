import { useEffect, useState } from 'react';
import { Card, Table, Tag, Typography, Alert, Spin } from 'antd';
import { api } from '../api/client';
import type { ColumnsType } from 'antd/es/table';

const { Title, Text } = Typography;

interface RoleRow {
  id: number;
  name: string;
  nameFa: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
}

export default function RolesPage() {
  const [rows, setRows] = useState<RoleRow[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        // فهرست نقش‌ها از لیست کاربران (endpoint موجود فاز ۱)
        const { data } = await api.get('/users', { params: { pageSize: 1 } });
        void data; // placeholder تا endpoint اختصاصی نقش‌ها در فاز بعدی اضافه شود
      } catch {
        // ignore
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const columns: ColumnsType<RoleRow> = [
    { title: 'نام', dataIndex: 'nameFa' },
    { title: 'کلید', dataIndex: 'name', render: (n) => <Tag>{n}</Tag> },
    { title: 'توضیح', dataIndex: 'description' },
  ];

  return (
    <Card>
      <Title level={4}>نقش‌ها و دسترسی‌ها</Title>
      <Alert
        type="info"
        showIcon
        message="مدیریت پویای نقش‌ها"
        description="ساخت و ویرایش نقش‌های سفارشی در فاز بعدی تکمیل می‌شود. در حال حاضر سه نقش پایه (سوپر ادمین، اپراتور، کاربر) با پرمیشن‌های پیش‌فرض فعال هستند."
        style={{ marginBottom: 16 }}
      />
      {loading ? (
        <Spin />
      ) : (
        <Table
          rowKey="id"
          columns={columns}
          dataSource={rows}
          locale={{ emptyText: <Text type="secondary">در حال تکمیل در فاز بعدی</Text> }}
          pagination={false}
        />
      )}
    </Card>
  );
}
