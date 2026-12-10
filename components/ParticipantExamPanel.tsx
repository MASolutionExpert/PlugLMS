'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Empty,
  Form,
  Input,
  Modal,
  Progress,
  Radio,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { FileTextOutlined, ReloadOutlined, SendOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { api } from '@/lib/api-client';
import { can } from '@/lib/session';

const { Text, Title } = Typography;

/** Question type as stored on the server; the participant's view never carries the correct answer. */
type QuestionType = 'single' | 'multiple' | 'true_false' | 'short_text';

interface ParticipantQuestion {
  id: number;
  prompt: string;
  type: QuestionType;
  score: number;
  options: Array<{ id: number; label: string }>;
}

interface ExamSummary {
  examId: number;
  courseId: number;
  courseTitle: string;
  title: string;
  description: string | null;
  durationSeconds: number;
  maximumScore: number;
  attemptLimit: number;
  questionCount: number;
  usedAttempts: number;
  inProgress: boolean;
  latestAwarded: number | null;
  latestPercentage: number | null;
}

interface AttemptView {
  attemptId: number;
  attemptNumber: number;
  status: 'in_progress' | 'graded';
  startedAt: string;
  submittedAt: string | null;
  total: number;
  awarded: number | null;
  percentage: number | null;
  /** True when the answers arrived after the time limit; the score is still the real one. */
  timedOut: boolean;
  questions: ParticipantQuestion[];
  answers: Record<number, { selected?: number[]; text?: string }>;
}

/** Local draft of one question's answer while the participant is still editing it. */
interface DraftAnswer {
  selected: number[];
  text: string;
}

function apiErrorMessage(error: unknown, fallback: string): string {
  return (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}

const TYPE_LABEL: Record<QuestionType, string> = {
  single: 'تک‌گزینه‌ای',
  multiple: 'چندگزینه‌ای',
  true_false: 'درست/غلط',
  short_text: 'پاسخ کوتاه',
};

/** Countdown until the attempt deadline; ticks once per second on the client only. */
function useCountdown(deadlineMs: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadlineMs === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [deadlineMs]);
  if (deadlineMs === null) return null;
  const remaining = Math.max(0, Math.floor((deadlineMs - now) / 1000));
  return remaining;
}

export default function ParticipantExamPanel() {
  const router = useRouter();
  const [exams, setExams] = useState<ExamSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const [activeExam, setActiveExam] = useState<ExamSummary | null>(null);
  const [attempt, setAttempt] = useState<AttemptView | null>(null);
  const [starting, setStarting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [drafts, setDrafts] = useState<Record<number, DraftAnswer>>({});
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  /** Guards the automatic submission that fires when the countdown reaches zero. */
  const autoSubmittedRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<{ items: ExamSummary[] }>('/api/me/exams');
      setExams(data.items);
    } catch (error) {
      message.error(apiErrorMessage(error, 'بارگذاری آزمون‌ها ناموفق بود'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Deadline: started_at + duration, plus the same 60s grace the server uses so the
  // countdown matches what the submit endpoint will accept.
  const deadlineMs = useMemo(() => {
    if (!attempt || attempt.status !== 'in_progress') return null;
    return new Date(attempt.startedAt).getTime() + (activeExam?.durationSeconds ?? 0) * 1000 + 60_000;
  }, [attempt, activeExam]);
  const remainingSec = useCountdown(deadlineMs);

  const openStart = (exam: ExamSummary) => {
    setActiveExam(exam);
    setStartOpen(true);
  };

  const begin = async () => {
    if (!activeExam) return;
    setStarting(true);
    try {
      const { data } = await api.post<{ item: AttemptView }>(`/api/exams/${activeExam.examId}/attempts`);
      hydrate(data.item);
      message.success('آزمون شروع شد؛ موفق باشید');
      setStartOpen(false);
    } catch (error) {
      message.error(apiErrorMessage(error, 'شروع آزمون ناموفق بود'));
    } finally {
      setStarting(false);
    }
  };

  const hydrate = (view: AttemptView) => {
    setAttempt(view);
    autoSubmittedRef.current = false;
    const initial: Record<number, DraftAnswer> = {};
    for (const question of view.questions) {
      const saved = view.answers[question.id] ?? {};
      initial[question.id] = { selected: saved.selected ?? [], text: saved.text ?? '' };
    }
    setDrafts(initial);
  };

  const setAnswer = (questionId: number, patch: Partial<DraftAnswer>) => {
    setDrafts((current) => ({
      ...current,
      [questionId]: { selected: current[questionId]?.selected ?? [], text: current[questionId]?.text ?? '', ...patch },
    }));
  };

  const submit = useCallback(async (options: { automatic?: boolean } = {}) => {
    if (!attempt || !activeExam) return;
    setSubmitting(true);
    try {
      const answers = Object.entries(drafts).map(([questionId, draft]) => ({
        questionId: Number(questionId),
        selected: draft.selected,
        text: draft.text || undefined,
      }));
      const { data } = await api.put<{ item: AttemptView }>(`/api/exams/${activeExam.examId}/attempts`, {
        attemptId: attempt.attemptId,
        answers,
      });
      setAttempt(data.item);
      setConfirmSubmit(false);
      message.success(
        data.item.timedOut
          ? `زمان آزمون به پایان رسید؛ پاسخ‌های ارسالی شما تصحیح شد؛ امتیاز شما ${data.item.awarded} از ${data.item.total}`
          : `آزمون تصحیح شد؛ امتیاز شما ${data.item.awarded} از ${data.item.total}`,
      );
      void load();
    } catch (error) {
      message.error(apiErrorMessage(error, 'ارسال پاسخ‌ها ناموفق بود'));
      if (options.automatic) autoSubmittedRef.current = false;
    } finally {
      setSubmitting(false);
    }
  }, [attempt, activeExam, drafts, load]);

  // When the countdown reaches zero the current answers are submitted automatically, so the score
  // the participant had earned is graded instead of the attempt staying unfinished. A failed
  // automatic submission is retried by the participant with the regular send button.
  useEffect(() => {
    if (remainingSec !== 0) return;
    if (!attempt || attempt.status !== 'in_progress') return;
    if (autoSubmittedRef.current) return;
    autoSubmittedRef.current = true;
    void submit({ automatic: true });
  }, [remainingSec, attempt, submit]);

  const closeAttempt = () => {
    setAttempt(null);
    setActiveExam(null);
    setDrafts({});
    void load();
  };

  const answeredCount = useMemo(
    () => Object.values(drafts).filter((draft) => draft.selected.length > 0 || draft.text.trim()).length,
    [drafts],
  );
  const totalQuestions = attempt?.questions.length ?? 0;

  const columns = [
    { title: '#', dataIndex: 'examId', width: 60 },
    { title: 'عنوان آزمون', dataIndex: 'title' },
    { title: 'دوره', dataIndex: 'courseTitle' },
    { title: 'سؤال‌ها', dataIndex: 'questionCount', width: 80, render: (v: number) => `${v} سؤال` },
    {
      title: 'مدت آزمون',
      dataIndex: 'durationSeconds',
      width: 100,
      render: (seconds: number) => `${Math.round(seconds / 60)} دقیقه`,
    },
    {
      title: 'تلاش‌های باقی‌مانده',
      key: 'attempts',
      width: 120,
      render: (_: unknown, row: ExamSummary) => `${Math.max(0, row.attemptLimit - row.usedAttempts)} از ${row.attemptLimit}`,
    },
    {
      title: 'آخرین نتیجه',
      key: 'result',
      width: 160,
      render: (_: unknown, row: ExamSummary) =>
        row.latestAwarded === null ? <Tag>بدون نتیجه</Tag> : <Tag color="green">{row.latestAwarded} از {row.maximumScore}</Tag>,
    },
    {
      title: 'اقدام',
      key: 'action',
      width: 160,
      render: (_: unknown, row: ExamSummary) => {
        const outOfAttempts = row.usedAttempts >= row.attemptLimit && !row.inProgress;
        if (row.inProgress) {
          return (
            <Button type="primary" size="small" onClick={() => openStart(row)}>
              ادامه تلاش
            </Button>
          );
        }
        return (
          <Button
            type="primary"
            size="small"
            disabled={outOfAttempts || row.questionCount === 0}
            onClick={() => openStart(row)}
          >
            شروع آزمون
          </Button>
        );
      },
    },
  ];

  const renderQuestion = (question: ParticipantQuestion, index: number) => {
    const draft = drafts[question.id] ?? { selected: [], text: '' };
    return (
      <Card key={question.id} style={{ marginBottom: 16 }} title={`سؤال ${index + 1} — ${TYPE_LABEL[question.type] ?? question.type} (${question.score} امتیاز)`}>
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Text strong>{question.prompt}</Text>
          {question.type === 'short_text' ? (
            <Input.TextArea
              rows={2}
              dir="rtl"
              value={draft.text}
              placeholder="پاسخ خود را بنویسید"
              onChange={(event) => setAnswer(question.id, { text: event.target.value })}
            />
          ) : question.type === 'multiple' ? (
            <Checkbox.Group
              value={draft.selected}
              onChange={(values) => setAnswer(question.id, { selected: values as number[] })}
              options={question.options.map((option, optionIndex) => ({
                value: optionIndex,
                label: option.label,
              }))}
            />
          ) : (
            <Radio.Group
              value={draft.selected[0]}
              onChange={(event) => setAnswer(question.id, { selected: [event.target.value] })}
              options={question.options.map((option, optionIndex) => ({
                value: optionIndex,
                label: option.label,
              }))}
            />
          )}
        </Space>
      </Card>
    );
  };

  const examResult = attempt && attempt.status === 'graded' ? attempt : null;

  if (examResult) {
    const pct = examResult.percentage ?? 0;
    return (
      <Card title={<span><FileTextOutlined /> نتیجه آزمون: {activeExam?.title}</span>} style={{ marginBottom: 16 }}>
        <Space direction="vertical" style={{ width: '100%' }} size="large">
          <Space size="large" align="center" wrap>
            <Progress type="circle" percent={pct} status={pct >= 50 ? 'success' : 'exception'} />
            <Space direction="vertical" size="small">
              <Title level={4} style={{ margin: 0 }}>
                امتیاز: {examResult.awarded} از {examResult.total}
              </Title>
              <Text type="secondary">
                تلاش شماره {examResult.attemptNumber} — ارسال: {examResult.submittedAt ? dayjs(examResult.submittedAt).format('YYYY/MM/DD HH:mm') : '—'}
              </Text>
            </Space>
          </Space>
          {examResult.timedOut && (
            <Alert
              type="warning"
              showIcon
              message="زمان آزمون شما به پایان رسیده بود"
              description="پاسخ‌هایی که تا پایان زمان ثبت شده بودند تصحیح شدند و امتیاز بالا بر اساس همان پاسخ‌هاست؛ وضعیت اتمام زمان برای استاد ثبت شده است."
            />
          )}
          <Alert type="info" showIcon message="در آزمون‌های آینده، تلاش‌های مجاز شما در جدول بالا نمایش داده می‌شود." />
          <Button onClick={closeAttempt}>بازگشت به فهرست آزمون‌ها</Button>
        </Space>
      </Card>
    );
  }

  if (attempt && attempt.status === 'in_progress') {
    const remainingText = remainingSec === null ? '—' : `${Math.floor(remainingSec / 60)}:${String(remainingSec % 60).padStart(2, '0')}`;
    const answeredProgress = totalQuestions > 0 ? Math.round((answeredCount / totalQuestions) * 100) : 0;
    return (
      <Card
        title={<span><FileTextOutlined /> {activeExam?.title} — تلاش {attempt.attemptNumber}</span>}
        style={{ marginBottom: 16 }}
        extra={
          <Space wrap size={8}>
            <Tag color={remainingSec !== null && remainingSec <= 60 ? 'red' : 'blue'}>زمان باقی‌مانده: {remainingText}</Tag>
            <Progress percent={answeredProgress} style={{ width: 'min(120px, 28vw)' }} size="small" />
          </Space>
        }
      >
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Alert
            type="warning"
            showIcon
            message="سؤال‌ها برای شما ترتیب تصادفی دارند؛ پاسخ‌های شما به‌طور خودکار ذخیره نمی‌شوند تا زمانی که دکمه ارسال را بزنید."
          />
          {attempt.questions.map(renderQuestion)}
          <Space>
            <Button type="primary" icon={<SendOutlined />} onClick={() => setConfirmSubmit(true)}>
              ارسال و پایان آزمون
            </Button>
          </Space>
        </Space>

        <Modal
          title="ارسال نهایی"
          open={confirmSubmit}
          onOk={() => void submit()}
          onCancel={() => setConfirmSubmit(false)}
          okText="ارسال"
          cancelText="بازگشت"
          confirmLoading={submitting}
        >
          <Text>
            {answeredCount} از {totalQuestions} سؤال پاسخ‌داده شده است. پس از ارسال، پاسخ‌ها قابل تغییر نیستند و امتیاز شما محاسبه می‌شود.
          </Text>
        </Modal>
      </Card>
    );
  }

  return (
    <div>
      <div className="toolbar toolbar-between">
        <Text type="secondary">آزمون‌های فعال در دوره‌هایی که در آن‌ها ثبت‌نام دارید</Text>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          به‌روزرسانی
        </Button>
      </div>

      {exams.length === 0 && !loading ? (
        <Empty description="در حال حاضر آزمون فعالی برای شما وجود ندارد" />
      ) : (
        <Table
          rowKey="examId"
          columns={columns}
          dataSource={exams}
          loading={loading}
          pagination={false}
          scroll={{ x: 'max-content' }}
        />
      )}

      <Modal
        title={`شروع آزمون: ${activeExam?.title ?? ''}`}
        open={startOpen}
        onOk={begin}
        onCancel={() => setStartOpen(false)}
        okText={activeExam?.inProgress ? 'ادامه تلاش' : 'شروع آزمون'}
        cancelText="انصراف"
        confirmLoading={starting}
      >
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Text>
            این آزمون {activeExam?.questionCount} سؤال دارد و مدت آن {activeExam ? Math.round(activeExam.durationSeconds / 60) : 0} دقیقه است.
            از لحظه شروع، زمان شما شروع می‌شود.
          </Text>
          <Text type="secondary">
            ترتیب سؤال‌ها ممکن است تصادفی باشد. در صورت بسته‌شدن صفحه، می‌توانید تلاش را ادامه دهید؛ با رسیدن زمان به صفر،
            پاسخ‌های ثبت‌شده به‌صورت خودکار ارسال و تصحیح می‌شوند و وضعیت اتمام زمان برای استاد ثبت می‌شود.
          </Text>
        </Space>
      </Modal>
    </div>
  );
}
