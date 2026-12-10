'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Empty, Grid, Space, Spin, Tabs, Tag, Typography, message } from 'antd';
import { PlayCircleOutlined, FileTextOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { api } from '@/lib/api-client';
import { clearSession, getSession, type SessionUser } from '@/lib/session';
import ParticipantExamPanel from '@/components/ParticipantExamPanel';
import AppHeader from '@/components/AppHeader';

const { Text, Title } = Typography;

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
  const screens = Grid.useBreakpoint();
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
    <div style={{ minHeight: '100dvh' }}>
      <AppHeader userName={user.fullName} onLogout={logout} />
      <main className="page-pad">
        <div className="app-content">
          <Tabs
            items={[
              {
                key: 'courses',
                label: 'دوره‌های من',
                children: loading && courses.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '48px 0' }}>
                    <Spin />
                  </div>
                ) : courses.length === 0 ? (
                  <Empty description="هنوز در هیچ دوره‌ای ثبت نشده‌اید" />
                ) : (
                  <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                    {courses.map((course) => {
                      const status = STATUS_LABEL[course.status] ?? { text: course.status, color: 'default' };
                      return (
                        <Card key={course.id} loading={loading}>
                          <div
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              marginBottom: 8,
                            }}
                          >
                            <Title level={5} style={{ margin: 0 }}>
                              {course.title}
                            </Title>
                            <Tag color={status.color}>{status.text}</Tag>
                          </div>
                          {course.description ? (
                            <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
                              {course.description}
                            </Text>
                          ) : null}
                          <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
                            شروع: {course.startsAt ? dayjs(course.startsAt).format('YYYY/MM/DD HH:mm') : '—'}
                          </Text>
                          <Button
                            type="primary"
                            icon={<PlayCircleOutlined />}
                            block={!screens.sm}
                            disabled={!course.canJoin}
                            loading={joiningId === course.id}
                            onClick={() => void join(course.id)}
                          >
                            ورود به کلاس
                          </Button>
                        </Card>
                      );
                    })}
                  </Space>
                ),
              },
              // The participant exam-taking flow (phase 5 closes the phase 3 participant-side gap).
              {
                key: 'exams',
                label: (
                  <span>
                    <FileTextOutlined /> آزمون‌های من
                  </span>
                ),
                children: <ParticipantExamPanel />,
              },
            ]}
          />
        </div>
      </main>
    </div>
  );
}
