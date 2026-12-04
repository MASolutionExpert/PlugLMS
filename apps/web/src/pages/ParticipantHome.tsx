import { useCallback, useEffect, useState } from 'react';
import { Card, Empty, Typography, List, Tag, Button, message, Space, Input } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { api } from '../api/client';
import { useAuth } from '../AuthContext';

const { Title, Text } = Typography;

interface CourseRow {
  id: number;
  title: string;
  description: string | null;
  status: string;
  roomReady: boolean;
  startsAt: string | null;
}

export default function ParticipantHome() {
  const { user } = useAuth();
  const [rows, setRows] = useState<CourseRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [entering, setEntering] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/courses');
      setRows(data.items);
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'خطا در بارگذاری دوره‌ها');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /** Enter a course: request a per-phone join link, then open the real PlugNmeet room. */
  const enter = async (course: CourseRow) => {
    setEntering(course.id);
    try {
      const { data } = await api.post(`/courses/${course.id}/join-link`, { phone: phoneInput || user?.phone });
      const res = await api.post(`/courses/${course.id}/enter`, { token: data.token });
      if (res.data?.joinUrl) {
        message.success('در حال اتصال به کلاس...');
        window.open(res.data.joinUrl, '_blank');
      } else {
        message.error('ورود به کلاس ناموفق بود');
      }
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(msg || 'ورود به کلاس ناموفق بود');
    } finally {
      setEntering(null);
    }
  };

  return (
    <Card>
      <Title level={4}>دوره‌های من</Title>
      {!user?.phone && (
        <Space style={{ marginBottom: 16 }}>
          <Input
            dir="ltr"
            placeholder="شماره موبایل شما"
            value={phoneInput}
            onChange={(e) => setPhoneInput(e.target.value)}
            style={{ width: 200 }}
          />
        </Space>
      )}
      <List
        loading={loading}
        dataSource={rows}
        locale={{ emptyText: <Empty description="هنوز دوره‌ای برای شما تعریف نشده است." /> }}
        renderItem={(c) => (
          <List.Item
            actions={[
              c.status === 'active' && c.roomReady ? (
                <Button type="primary" loading={entering === c.id} onClick={() => enter(c)}>
                  ورود به کلاس
                </Button>
              ) : (
                <Tag>در دسترس نیست</Tag>
              ),
            ]}
          >
            <List.Item.Meta
              title={c.title}
              description={
                <Space direction="vertical" size="small">
                  {c.description && <Text type="secondary">{c.description}</Text>}
                  <Space>
                    {c.status === 'active' ? <Tag color="green">فعال</Tag> : <Tag>غیرفعال</Tag>}
                    {c.roomReady ? <Tag color="blue">اتاق آماده</Tag> : <Tag color="orange">در حال آماده‌سازی</Tag>}
                  </Space>
                </Space>
              }
            />
          </List.Item>
        )}
      />
      <Button icon={<ReloadOutlined />} onClick={load} style={{ marginTop: 8 }}>
        به‌روزرسانی
      </Button>
    </Card>
  );
}
