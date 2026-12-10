'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { PlusOutlined, ReloadOutlined, DeleteOutlined, QuestionCircleOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { api } from '@/lib/api-client';

const { Text } = Typography;

/** Question type as stored on the server; the option shape mirrors the API. */
type QuestionType = 'single' | 'multiple' | 'true_false' | 'short_text';

interface ExamOption {
  id: number;
  label: string;
}

interface ExamQuestion {
  id: number;
  position: number;
  prompt: string;
  type: string;
  score: number;
  reference: string | null;
  explanation: string | null;
  /** Set when the question was archived (soft-deleted); archived questions leave new attempts. */
  archivedAt: string | null;
  options: ExamOption[];
}

interface PageInfo {
  /** The number of rows in the whole list, not only in this page. */
  total: number;
  /** The cursor of the next page, or null when this is the last page. */
  nextCursor: number | null;
}

interface ExamAttemptRow {
  attemptId: number;
  userId: number;
  fullName: string;
  attemptNumber: number;
  status: string;
  awarded: number | null;
  total: number | null;
  percentage: number | null;
  startedAt: string;
  submittedAt: string | null;
}

interface ExamView {
  id: number;
  courseId: number;
  title: string;
  description: string | null;
  status: 'draft' | 'scheduled' | 'open';
  durationSeconds: number;
  maximumScore: number;
  attemptLimit: number;
  shuffleQuestions: boolean;
  questions: ExamQuestion[];
  archivedQuestions: ExamQuestion[];
  questionsPage: PageInfo;
  archivedQuestionsPage: PageInfo;
  attempts: { total: number; graded: number; latestAwarded: number | null };
  attemptRows: ExamAttemptRow[];
  attemptsPage: PageInfo;
}

const STATUS_LABEL: Record<ExamView['status'], { text: string; color: string }> = {
  draft: { text: 'پیش‌نویس', color: 'default' },
  scheduled: { text: 'زمان‌بندی‌شده', color: 'blue' },
  open: { text: 'فعال', color: 'green' },
};

const TYPE_LABEL: Record<QuestionType, string> = {
  single: 'تک‌گزینه‌ای',
  multiple: 'چندگزینه‌ای',
  true_false: 'درست/غلط',
  short_text: 'پاسخ کوتاه',
};

function apiErrorMessage(error: unknown, fallback: string): string {
  return (error as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}

interface QuestionFormValues {
  prompt: string;
  type: QuestionType;
  score: number;
  explanation?: string;
  reference?: string;
  /** Single-choice / multiple-choice options authored in the form. */
  options?: Array<{ label: string; isCorrect: boolean }>;
  /** True/false: the correct label ('درست' | 'غلط'); the two options are built from it. */
  correctLabel?: string;
}

export default function ExamPanel({ courseId }: { courseId: string }) {
  const [exam, setExam] = useState<ExamView | null>(null);
  const [loading, setLoading] = useState(false);
  // Server-side pagination: the cursor of every visited page of each paged list.
  const [questionCursors, setQuestionCursors] = useState<Array<number | null>>([null]);
  const [archivedCursors, setArchivedCursors] = useState<Array<number | null>>([null]);
  const [attemptCursors, setAttemptCursors] = useState<Array<number | null>>([null]);
  const [creating, setCreating] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [savingQuestion, setSavingQuestion] = useState(false);
  const [questionOpen, setQuestionOpen] = useState(false);
  const [form] = Form.useForm<QuestionFormValues>();
  const [createForm] = Form.useForm<{ title: string }>();
  const [selectedType, setSelectedType] = useState<QuestionType>('single');

  const load = useCallback(
    async (cursors?: { questions?: number | null; archived?: number | null; attempts?: number | null }) => {
      setLoading(true);
      try {
        // The questions and the attempts are paged on the server: the client asks for one page of
        // each list and follows the cursors it gets back.
        const query = new URLSearchParams();
        if (cursors?.questions) query.set('questionsCursor', String(cursors.questions));
        if (cursors?.archived) query.set('archivedCursor', String(cursors.archived));
        if (cursors?.attempts) query.set('attemptsCursor', String(cursors.attempts));
        const suffix = query.toString();
        const { data } = await api.get<{ item: ExamView }>(
          `/api/courses/${courseId}/exam${suffix ? `?${suffix}` : ''}`,
        );
        setExam(data.item);
      } catch (error) {
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status !== 404) message.error(apiErrorMessage(error, 'بارگذاری آزمون ناموفق بود'));
        setExam(null);
      } finally {
        setLoading(false);
      }
    },
    [courseId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const currentQuestionCursor = questionCursors[questionCursors.length - 1] ?? null;
  const currentArchivedCursor = archivedCursors[archivedCursors.length - 1] ?? null;
  const currentAttemptCursor = attemptCursors[attemptCursors.length - 1] ?? null;

  /** Reload one of the paged lists. */
  const loadList = (kind: 'questions' | 'archived' | 'attempts', cursor: number | null) => {
    if (kind === 'questions') void load({ questions: cursor });
    else if (kind === 'archived') void load({ archived: cursor });
    else void load({ attempts: cursor });
  };

  const nextQuestionPage = () => {
    const next = exam?.questionsPage.nextCursor;
    if (next === null || next === undefined) return;
    setQuestionCursors([...questionCursors, next]);
    loadList('questions', next);
  };

  const prevQuestionPage = () => {
    if (questionCursors.length <= 1) return;
    const stack = questionCursors.slice(0, -1);
    setQuestionCursors(stack);
    loadList('questions', stack[stack.length - 1] ?? null);
  };

  const nextArchivedPage = () => {
    const next = exam?.archivedQuestionsPage.nextCursor;
    if (next === null || next === undefined) return;
    setArchivedCursors([...archivedCursors, next]);
    loadList('archived', next);
  };

  const prevArchivedPage = () => {
    if (archivedCursors.length <= 1) return;
    const stack = archivedCursors.slice(0, -1);
    setArchivedCursors(stack);
    loadList('archived', stack[stack.length - 1] ?? null);
  };

  const nextAttemptPage = () => {
    const next = exam?.attemptsPage.nextCursor;
    if (next === null || next === undefined) return;
    setAttemptCursors([...attemptCursors, next]);
    loadList('attempts', next);
  };

  const prevAttemptPage = () => {
    if (attemptCursors.length <= 1) return;
    const stack = attemptCursors.slice(0, -1);
    setAttemptCursors(stack);
    loadList('attempts', stack[stack.length - 1] ?? null);
  };

  /** Reload every list of the current page (after a change of the exam). */
  const reloadCurrentPages = () =>
    load({
      questions: currentQuestionCursor,
      archived: currentArchivedCursor,
      attempts: currentAttemptCursor,
    });

  const createExam = async () => {
    const values = await createForm.validateFields();
    setCreating(true);
    try {
      await api.post<{ item: ExamView }>(`/api/courses/${courseId}/exam`, {
        title: values.title,
        status: 'draft',
      });
      setQuestionCursors([null]);
      setArchivedCursors([null]);
      setAttemptCursors([null]);
      await load();
      message.success('آزمون ساخته شد؛ اکنون سؤال‌ها را اضافه کنید');
      setCreateOpen(false);
      createForm.resetFields();
    } catch (error) {
      message.error(apiErrorMessage(error, 'ساخت آزمون ناموفق بود'));
    } finally {
      setCreating(false);
    }
  };

  const changeStatus = async (status: ExamView['status']) => {
    try {
      await api.patch<{ item: ExamView }>(`/api/courses/${courseId}/exam`, { status });
      await reloadCurrentPages();
      message.success('وضعیت آزمون ذخیره شد');
    } catch (error) {
      message.error(apiErrorMessage(error, 'ذخیره وضعیت ناموفق بود'));
    }
  };

  const openQuestion = () => {
    setSelectedType('single');
    form.resetFields();
    setQuestionOpen(true);
  };

  const addQuestion = async () => {
    const values = await form.validateFields();
    const payload: Record<string, unknown> = {
      prompt: values.prompt,
      type: values.type,
      score: values.score,
      explanation: values.explanation,
    };
    if (values.type === 'short_text') {
      payload.reference = values.reference;
      payload.options = [];
    } else if (values.type === 'true_false') {
      // Exactly one of the two fixed options is marked correct.
      const correct = values.correctLabel === 'درست' ? 'درست' : 'غلط';
      payload.options = [
        { label: 'درست', isCorrect: correct === 'درست' },
        { label: 'غلط', isCorrect: correct === 'غلط' },
      ];
    } else {
      payload.options = values.options ?? [];
    }
    setSavingQuestion(true);
    try {
      await api.post<{ item: ExamView }>(`/api/courses/${courseId}/exam/questions`, payload);
      await reloadCurrentPages();
      message.success('سؤال افزوده شد');
      setQuestionOpen(false);
      form.resetFields();
      setSelectedType('single');
    } catch (error) {
      message.error(apiErrorMessage(error, 'افزودن سؤال ناموفق بود'));
    } finally {
      setSavingQuestion(false);
    }
  };

  const removeQuestion = async (questionId: number) => {
    try {
      await api.delete<{ item: ExamView }>(`/api/courses/${courseId}/exam/questions`, {
        params: { questionId },
      });
      await reloadCurrentPages();
      message.success('سؤال بایگانی شد و از آزمون‌های جدید کنار گذاشته شد');
    } catch (error) {
      message.error(apiErrorMessage(error, 'بایگانی سؤال ناموفق بود'));
    }
  };

  const columns = [
    { title: '#', dataIndex: 'position', width: 56, render: (value: number) => value + 1 },
    { title: 'متن سؤال', dataIndex: 'prompt' },
    {
      title: 'نوع',
      dataIndex: 'type',
      width: 120,
      render: (type: string) => TYPE_LABEL[type as QuestionType] ?? type,
    },
    { title: 'امتیاز', dataIndex: 'score', width: 80 },
    {
      title: 'حذف',
      key: 'actions',
      width: 80,
      render: (_: unknown, row: ExamQuestion) => (
        <Button danger type="link" icon={<DeleteOutlined />} onClick={() => void removeQuestion(row.id)}>
          حذف
        </Button>
      ),
    },
  ];

  const archivedColumns = [
    { title: '#', dataIndex: 'position', width: 56, render: (value: number) => value + 1 },
    { title: 'متن سؤال', dataIndex: 'prompt' },
    {
      title: 'نوع',
      dataIndex: 'type',
      width: 120,
      render: (type: string) => TYPE_LABEL[type as QuestionType] ?? type,
    },
    { title: 'امتیاز', dataIndex: 'score', width: 80 },
    {
      title: 'وضعیت',
      key: 'archivedAt',
      width: 140,
      render: (_: unknown, row: ExamQuestion) => (
        <Tag color="default">{row.archivedAt ? 'بایگانی‌شده' : '—'}</Tag>
      ),
    },
  ];

  const attemptColumns = [
    { title: 'شرکت‌کننده', dataIndex: 'fullName' },
    { title: 'تلاش', dataIndex: 'attemptNumber', width: 72 },
    {
      title: 'وضعیت',
      dataIndex: 'status',
      width: 110,
      render: (status: string) => (
        <Tag color={status === 'graded' ? 'green' : status === 'in_progress' ? 'blue' : 'default'}>
          {status === 'graded' ? 'تصحیح‌شده' : status === 'in_progress' ? 'در حال پاسخ' : status}
        </Tag>
      ),
    },
    {
      title: 'امتیاز',
      key: 'score',
      width: 170,
      render: (_: unknown, row: ExamAttemptRow) =>
        row.awarded === null ? '—' : `${row.awarded} از ${row.total} (${row.percentage}%)`,
    },
    {
      title: 'زمان ارسال',
      dataIndex: 'submittedAt',
      width: 160,
      render: (value: string | null) => (value ? dayjs(value).format('YYYY/MM/DD HH:mm') : '—'),
    },
  ];

  if (loading && !exam) {
    return <Card loading style={{ marginBottom: 16 }} />;
  }

  if (!exam) {
    return (
      <Card title="آزمون دوره" style={{ marginBottom: 16 }}>
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Text type="secondary">برای این دوره هنوز آزمونی ساخته نشده است.</Text>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            loading={creating}
            onClick={() => setCreateOpen(true)}
          >
            ساخت آزمون
          </Button>
          <Modal
            title="آزمون جدید"
            open={createOpen}
            onOk={createExam}
            onCancel={() => setCreateOpen(false)}
            okText="ساخت آزمون"
            cancelText="انصراف"
            confirmLoading={creating}
          >
            <Form form={createForm} layout="vertical">
              <Form.Item
                label="عنوان آزمون"
                name="title"
                rules={[{ required: true, message: 'عنوان آزمون را وارد کنید' }]}
              >
                <Input placeholder="مثلاً آزمون پایان دوره" />
              </Form.Item>
            </Form>
          </Modal>
        </Space>
      </Card>
    );
  }

  return (
    <Card title={<span><QuestionCircleOutlined /> آزمون: {exam.title}</span>} style={{ marginBottom: 16 }}>
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        <div className="toolbar toolbar-between" style={{ marginBottom: 0 }}>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void reloadCurrentPages()}>
            به‌روزرسانی
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={openQuestion}>
            سؤال جدید
          </Button>
        </div>
        <Descriptions column={{ xs: 1, sm: 2 }} size="small" bordered>
          <Descriptions.Item label="وضعیت">
            <Select
              value={exam.status}
              style={{ width: 150 }}
              onChange={(value) => void changeStatus(value as ExamView['status'])}
              options={[
                { value: 'draft', label: 'پیش‌نویس' },
                { value: 'scheduled', label: 'زمان‌بندی‌شده' },
                { value: 'open', label: 'فعال' },
              ]}
            />
          </Descriptions.Item>
          <Descriptions.Item label="سؤال‌ها">{exam.questionsPage.total} سؤال</Descriptions.Item>
          <Descriptions.Item label="سؤال‌های بایگانی‌شده">{exam.archivedQuestionsPage.total} سؤال</Descriptions.Item>
          <Descriptions.Item label="حداکثر امتیاز">{exam.maximumScore}</Descriptions.Item>
          <Descriptions.Item label="مدت آزمون">{Math.round(exam.durationSeconds / 60)} دقیقه</Descriptions.Item>
          <Descriptions.Item label="تعداد تلاش مجاز">{exam.attemptLimit}</Descriptions.Item>
          <Descriptions.Item label="ترتیب تصادفی">
            {exam.shuffleQuestions ? <Tag color="green">فعال</Tag> : <Tag>غیرفعال</Tag>}
          </Descriptions.Item>
        </Descriptions>

        {exam.questionsPage.total === 0 ? (
          <Alert type="info" showIcon message="هنوز سؤالی اضافه نشده است؛ با دکمه «سؤال جدید» شروع کنید." />
        ) : (
          <Table
            rowKey="id"
            columns={columns}
            dataSource={exam.questions}
            pagination={false}
            scroll={{ x: 'max-content' }}
          />
        )}

        <Space wrap>
          <Button onClick={prevQuestionPage} disabled={questionCursors.length <= 1} loading={loading}>
            صفحه قبلی
          </Button>
          <Button
            onClick={nextQuestionPage}
            disabled={exam.questionsPage.nextCursor === null}
            loading={loading}
          >
            صفحه بعدی
          </Button>
          <Text type="secondary">
            {exam.questions.length} سؤال در این صفحه — مجموع {exam.questionsPage.total} سؤال
          </Text>
        </Space>

        {exam.archivedQuestionsPage.total > 0 && (
          <Card
            size="small"
            title="سؤال‌های بایگانی‌شده"
            extra={<Tag>{exam.archivedQuestionsPage.total} سؤال</Tag>}
            styles={{ body: { paddingTop: 8 } }}
          >
            <Text type="secondary">
              این سؤال‌ها در آزمون‌های جدید نمایش داده نمی‌شوند؛ تلاش‌های قبلی که آن‌ها را دیده‌اند دست‌نخورده باقی می‌مانند.
            </Text>
            <Table
              rowKey="id"
              size="small"
              columns={archivedColumns}
              dataSource={exam.archivedQuestions}
              pagination={false}
              scroll={{ x: 'max-content' }}
              style={{ marginTop: 12 }}
            />
            <Space wrap style={{ marginTop: 12 }}>
              <Button onClick={prevArchivedPage} disabled={archivedCursors.length <= 1} loading={loading}>
                صفحه قبلی
              </Button>
              <Button
                onClick={nextArchivedPage}
                disabled={exam.archivedQuestionsPage.nextCursor === null}
                loading={loading}
              >
                صفحه بعدی
              </Button>
              <Text type="secondary">
                {exam.archivedQuestions.length} سؤال در این صفحه — مجموع {exam.archivedQuestionsPage.total} سؤال
              </Text>
            </Space>
          </Card>
        )}

        <Card
          size="small"
          title="تلاش‌های آزمون"
          extra={<Tag>{exam.attemptsPage.total} تلاش</Tag>}
          styles={{ body: { paddingTop: 8 } }}
        >
          {exam.attemptRows.length === 0 ? (
            <Text type="secondary">هنوز تلاشی برای این آزمون ثبت نشده است.</Text>
          ) : (
            <Table
              rowKey="attemptId"
              size="small"
              columns={attemptColumns}
              dataSource={exam.attemptRows}
              pagination={false}
              scroll={{ x: 'max-content' }}
            />
          )}
          <Space wrap style={{ marginTop: 12 }}>
            <Button onClick={prevAttemptPage} disabled={attemptCursors.length <= 1} loading={loading}>
              صفحه قبلی
            </Button>
            <Button
              onClick={nextAttemptPage}
              disabled={exam.attemptsPage.nextCursor === null}
              loading={loading}
            >
              صفحه بعدی
            </Button>
            <Text type="secondary">
              {exam.attemptRows.length} تلاش در این صفحه — مجموع {exam.attemptsPage.total} تلاش
            </Text>
          </Space>
        </Card>
      </Space>

      <Modal
        title="سؤال جدید"
        open={questionOpen}
        onOk={addQuestion}
        onCancel={() => setQuestionOpen(false)}
        okText="افزودن سؤال"
        cancelText="انصراف"
        confirmLoading={savingQuestion}
      >
        <Form form={form} layout="vertical" initialValues={{ type: 'single', score: 10 }}>
          <Form.Item
            label="متن سؤال"
            name="prompt"
            rules={[{ required: true, message: 'متن سؤال را وارد کنید' }]}
          >
            <Input.TextArea rows={2} placeholder="متن سؤال را بنویسید" />
          </Form.Item>
          <Space size="middle" style={{ width: '100%' }} wrap>
            <Form.Item label="نوع سؤال" name="type" style={{ minWidth: 150 }}>
              <Select
                onChange={(value) => setSelectedType(value as QuestionType)}
                options={[
                  { value: 'single', label: 'تک‌گزینه‌ای' },
                  { value: 'multiple', label: 'چندگزینه‌ای' },
                  { value: 'true_false', label: 'درست/غلط' },
                  { value: 'short_text', label: 'پاسخ کوتاه' },
                ]}
              />
            </Form.Item>
            <Form.Item
              label="امتیاز"
              name="score"
              rules={[{ required: true, message: 'امتیاز را وارد کنید' }]}
            >
              <InputNumber min={0} max={1000} style={{ width: 120 }} />
            </Form.Item>
          </Space>

          {selectedType === 'short_text' ? (
            <Form.Item
              label="پاسخ مرجع"
              name="reference"
              rules={[{ required: true, message: 'پاسخ مرجع را وارد کنید' }]}
            >
              <Input placeholder="پاسخ صحیح (مقایسه بدون حساسیت به بزرگی و کوچکی)" />
            </Form.Item>
          ) : selectedType === 'true_false' ? (
            <Form.Item
              label="گزینه صحیح"
              name={['correctLabel']}
              rules={[{ required: true, message: 'گزینه صحیح را انتخاب کنید' }]}
            >
              <Radio.Group
                options={[
                  { value: 'درست', label: 'درست' },
                  { value: 'غلط', label: 'غلط' },
                ]}
              />
            </Form.Item>
          ) : (
            <Form.List name="options" initialValue={[{ label: '' }, { label: '' }]}>
              {(fields, { add, remove }) => (
                <Space direction="vertical" style={{ width: '100%' }}>
                  <Text type="secondary">
                    {selectedType === 'multiple'
                      ? 'گزینه‌های صحیح را علامت بزنید (چند گزینه مجاز است).'
                      : 'فقط یک گزینه صحیح انتخاب کنید.'}
                  </Text>
                  {fields.map((field) => (
                    <Space key={field.key} style={{ display: 'flex', width: '100%' }} align="center" wrap>
                      <Form.Item
                        name={[field.name, 'label']}
                        rules={[{ required: true, message: 'متن گزینه را وارد کنید' }]}
                        style={{ flex: '1 1 180px', marginBottom: 0 }}
                      >
                        <Input placeholder={`گزینه ${field.name + 1}`} />
                      </Form.Item>
                      <Form.Item name={[field.name, 'isCorrect']} valuePropName="checked" style={{ marginBottom: 0 }}>
                        <Radio>صحیح</Radio>
                      </Form.Item>
                      {fields.length > 2 && (
                        <Button danger type="link" icon={<DeleteOutlined />} onClick={() => remove(field.name)} />
                      )}
                    </Space>
                  ))}
                  {fields.length < 6 && (
                    <Button type="dashed" onClick={() => add({ label: '', isCorrect: false })} block>
                      افزودن گزینه
                    </Button>
                  )}
                </Space>
              )}
            </Form.List>
          )}

          <Form.Item label="توضیح (اختیاری)" name="explanation">
            <Input.TextArea rows={2} placeholder="توضیحی که پس از تصحیح نشان داده می‌شود" />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
