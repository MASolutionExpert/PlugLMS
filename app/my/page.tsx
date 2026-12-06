'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Empty, Layout, Space, Tabs, Tag, Typography, message } from 'antd';
import { LogoutOutlined, PlayCircleOutlined, FileTextOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { api } from '@/lib/api-client';
import { can, clearSession, getSession, type SessionUser } from '@/lib/session';
import ParticipantExamPanel from '@/components/ParticipantExamPanel';

const { Header, Content } = Layout;
const { Title, Text } = Typography;

interface MyCourse {
  id: number;
  title: string;
  description: string | null;
  status: string;
  startsAt: string | null;
  endsAt: string | null;
  canJoin: boolean;
}

const STATUS_LABEL: Record<string, { text: string; color: string }> = {
  draft: { text: 'در انتظار شروع', color: 'default' },
  active: { text: 'در حال برگزاری', color: 'green' },
  archived: { text: 'پایان‌یافته', color: 'orange' },
};

function apiErrorMessage(error: unknown, fallback: string): string {
  return (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}

export default function MyCoursesPage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [courses, setCourses] = useState<MyCourse[]>([]);
  const [loading, setLoading] = useState(false);
  const [joiningId, setJoiningId] = useState<number | null>(null);

  const logout = () => {
    clearSession();
    router.replace('/');
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<{ items: MyCourse[] }>('/api/me/courses');
      setCourses(data.items);
    } catch (error) {
      message.error(apiErrorMessage(error, 'بارگذاری دوره‌ها ناموفق بود'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const session = getSession();
    if (!session) {
      router.replace('/');
      return;
    }
    setUser(session.user);
    void load();
  }, [load, router]);

  const join = async (courseId: number) => {
    setJoiningId(courseId);
    try {
      const { data } = await api.post<{ joinUrl: string }>(`/api/me/courses/${courseId}/join`);
      window.open(data.joinUrl, '_blank', 'noopener');
    } catch (error) {
      message.error(apiErrorMessage(error, 'ورود به کلاس ناموفق بود'));
    } finally {
      setJoiningId(null);
    }
  };

  if (!user) return null;

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Header style={{ background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Title level={4} style={{ margin: 0 }}>
          دوره‌های من
        </Title>
        <Space>
          <Text type="secondary">{user.fullName}</Text>
          <Button type="text" icon={<LogoutOutlined />} onClick={logout}>
            خروج
          </Button>
        </Space>
      </Header>
      <Content style={{ padding: 24 }}>
        <Tabs
          items={[
            {
              key: 'courses',
              label: 'دوره‌های من',
              children:
                courses.length === 0 && !loading ? (
                  <Empty description="هنوز در هیچ دوره‌ای ثبت نشده‌اید" />
                ) : (
                  <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                    {courses.map((course) => {
                      const status = STATUS_LABEL[course.status] ?? { text: course.status, color: 'default' };
                      return (
                        <Card key={course.id} loading={loading}>
                          <Space direction="vertical" style={{ width: '100%' }}>
                            <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                              <Title level={5} style={{ margin: 0 }}>
                                {course.title}
                              </Title>
                              <Tag color={status.color}>{status.text}</Tag>
                            </Space>
                            {course.description ? <Text type="secondary">{course.description}</Text> : null}
                            <Text type="secondary">
                              شروع: {course.startsAt ? dayjs(course.startsAt).format('YYYY/MM/DD HH:mm') : '—'}
                            </Text>
                            <Button
                              type="primary"
                              icon={<PlayCircleOutlined />}
                              disabled={!course.canJoin}
                              loading={joiningId === course.id}
                              onClick={() => void join(course.id)}
                            >
                              ورود به کلاس
                            </Button>
                          </Space>
                        </Card>
                      );
                    })}
                  </Space>
                ),
            },
            // The participant exam-taking flow (phase 5 closes the phase 3 participant-side gap).
            {
              key: 'exams',
              label: <span><FileTextOutlined /> آزمون‌های من</span>,
              children: <ParticipantExamPanel />,
            },
          ]}
        />
      </Content>
    </Layout>
  );
}
