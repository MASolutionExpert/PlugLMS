import { z } from 'zod';
import { isValidIranNationalId, normalizeNationalId } from './shared';

/**
 * Request validation schemas. Validation messages are user-facing, so they stay Persian
 * (charter section 9). Keys/technical identifiers stay English.
 */

export const ASSIGNABLE_ROLES = ['ADMIN', 'PARTICIPANT'] as const;

const fullName = z
  .string()
  .trim()
  .min(3, 'نام کامل باید حداقل ۳ کاراکتر باشد')
  .max(120, 'نام کامل بیش از حد طولانی است');

const phone = z.string().trim().min(1, 'شماره موبایل لازم است');

/**
 * Iranian national ID (کد ملی). Optional at the API level (legacy accounts and the phone-only
 * import have none), but validated with the official checksum when present. The stored shape is
 * the plain 10-digit string with its leading zeros.
 */
const nationalId = z
  .string()
  .trim()
  .max(20, 'کد ملی بیش از حد طولانی است')
  .refine((value) => value === '' || isValidIranNationalId(value), {
    message: 'کد ملی واردشده معتبر نیست',
  })
  .transform((value) => (value === '' ? undefined : normalizeNationalId(value).padStart(10, '0')));

const optionalDate = z
  .string()
  .trim()
  .datetime({ offset: true, message: 'قالب تاریخ/ساعت نامعتبر است' })
  .optional()
  .or(z.literal('').transform(() => undefined));

export const createUserSchema = z
  .object({
    fullName,
    phone,
    nationalId: nationalId.optional(),
    username: z.string().trim().min(3, 'نام کاربری حداقل ۳ کاراکتر است').max(50).optional().or(z.literal('')),
    password: z.string().min(8, 'رمز عبور باید حداقل ۸ کاراکتر باشد').max(72).optional().or(z.literal('')),
    roleNames: z.array(z.enum(ASSIGNABLE_ROLES)).min(1, 'حداقل یک نقش لازم است'),
  })
  .refine((data) => !data.password || !!data.username, {
    message: 'برای رمز عبور، نام کاربری هم لازم است',
    path: ['username'],
  });

export const updateUserSchema = z.object({
  fullName: fullName.optional(),
  phone: z.string().trim().max(20).optional().or(z.literal('')),
  nationalId: nationalId.optional(),
  isActive: z.boolean().optional(),
  username: z.string().trim().min(3).max(50).optional().or(z.literal('')),
  password: z.string().min(8, 'رمز عبور باید حداقل ۸ کاراکتر باشد').max(72).optional().or(z.literal('')),
  roleNames: z.array(z.enum(ASSIGNABLE_ROLES)).min(1, 'حداقل یک نقش لازم است').optional(),
});

export const courseStatus = z.enum(['draft', 'active', 'archived'], {
  errorMap: () => ({ message: 'وضعیت دوره نامعتبر است' }),
});

export const createCourseSchema = z
  .object({
    title: z.string().trim().min(3, 'عنوان دوره حداقل ۳ کاراکتر است').max(150, 'عنوان دوره بیش از حد طولانی است'),
    description: z.string().trim().max(2000).optional().or(z.literal('')),
    maxParticipants: z.coerce.number().int().min(1, 'حداقل ۱ شرکت‌کننده').max(1000, 'حداکثر ۱۰۰۰ شرکت‌کننده'),
    startsAt: optionalDate,
    endsAt: optionalDate,
  })
  .refine((data) => !data.startsAt || !data.endsAt || new Date(data.endsAt) > new Date(data.startsAt), {
    message: 'زمان پایان باید بعد از زمان شروع باشد',
    path: ['endsAt'],
  });

export const updateCourseSchema = z
  .object({
    title: z.string().trim().min(3, 'عنوان دوره حداقل ۳ کاراکتر است').max(150).optional(),
    description: z.string().trim().max(2000).optional(),
    status: courseStatus.optional(),
    maxParticipants: z.coerce.number().int().min(1).max(1000).optional(),
    startsAt: optionalDate,
    endsAt: optionalDate,
  })
  .refine((data) => !data.startsAt || !data.endsAt || new Date(data.endsAt) > new Date(data.startsAt), {
    message: 'زمان پایان باید بعد از زمان شروع باشد',
    path: ['endsAt'],
  });

/** One participant row of a roster (single popup or Excel import): phone, national ID, full name. */
export const rosterEntrySchema = z.object({
  phone: z.string().trim().min(1, 'شماره موبایل لازم است').max(20),
  nationalId: z
    .string()
    .trim()
    .max(20, 'کد ملی بیش از حد طولانی است')
    .refine((value) => value === '' || isValidIranNationalId(value), { message: 'کد ملی واردشده معتبر نیست' })
    .optional()
    .or(z.literal('')),
  fullName: z
    .string()
    .trim()
    .min(3, 'نام کامل باید حداقل ۳ کاراکتر باشد')
    .max(120, 'نام کامل بیش از حد طولانی است')
    .optional()
    .or(z.literal('')),
});

/**
 * POST /api/courses/[id]/participants accepts two shapes: the legacy pasted phone list ({ text })
 * and structured rows ({ entries }) that carry name and national ID per participant.
 */
export const addParticipantsSchema = z.union([
  z.object({ text: z.string().trim().min(1, 'فهرست شماره‌ها خالی است').max(20000, 'فهرست شماره‌ها بیش از حد بزرگ است') }),
  z.object({ entries: z.array(rosterEntrySchema).min(1, 'فهرست شرکت‌کنندگان خالی است').max(1000, 'حداکثر ۱۰۰۰ ردیف در هر بار') }),
]);

/**
 * POST /api/courses/[id]/duplicate — copy a course and its exam as a fresh template. Every field
 * is optional: an absent value keeps the source course's value (the title gains a «(کپی)» suffix).
 * Participants are never copied — the duplicate starts with an empty roster by design.
 */
export const duplicateCourseSchema = z
  .object({
    title: z.string().trim().min(3, 'عنوان دوره حداقل ۳ کاراکتر است').max(150, 'عنوان دوره بیش از حد طولانی است').optional(),
    maxParticipants: z.coerce.number().int().min(1, 'حداقل ۱ شرکت‌کننده').max(1000, 'حداکثر ۱۰۰۰ شرکت‌کننده').optional(),
    startsAt: optionalDate,
    endsAt: optionalDate,
  })
  .refine((data) => !data.startsAt || !data.endsAt || new Date(data.endsAt) > new Date(data.startsAt), {
    message: 'زمان پایان باید بعد از زمان شروع باشد',
    path: ['endsAt'],
  });

/** Rotate the join link of one participant. A join link is one-time and time-limited, so the
 * operator needs to replace a link that was used, expired, or handed to the wrong person.
 */
export const rotateJoinLinkSchema = z.object({
  phone: z.string().trim().min(1, 'شماره موبایل لازم است'),
});

// ── Exams (phase 3) ──────────────────────────────────────────────────

export const examStatus = z.enum(['draft', 'scheduled', 'open'], {
  errorMap: () => ({ message: 'وضعیت آزمون نامعتبر است' }),
});

export const examQuestionType = z.enum(['single', 'multiple', 'true_false', 'short_text'], {
  errorMap: () => ({ message: 'نوع سؤال نامعتبر است' }),
});

/** The exam status is a stored DB column; its CHECK constraint mirrors this enum. */
const examStatusField = examStatus.optional();

export const createExamSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'عنوان آزمون باید حداقل ۳ کاراکتر باشد')
    .max(150, 'عنوان آزمون بیش از حد طولانی است'),
  description: z.string().trim().max(2000).optional().or(z.literal('')),
  status: examStatusField,
  durationSeconds: z
    .number()
    .int('مدت آزمون باید عدد صحیح باشد')
    .min(60, 'مدت آزمون باید حداقل ۶۰ ثانیه باشد')
    .max(7200, 'مدت آزمون باید حداکثر ۷۲۰۰ ثانیه باشد')
    .default(900),
  maximumScore: z
    .number()
    .int('حداکثر امتیاز باید عدد صحیح باشد')
    .min(1, 'حداکثر امتیاز باید حداقل ۱ باشد')
    .max(10000, 'حداکثر امتیاز باید حداکثر ۱۰۰۰۰ باشد')
    .default(100),
  attemptLimit: z
    .number()
    .int('تعداد تلاش باید عدد صحیح باشد')
    .min(1, 'تعداد تلاش باید حداقل ۱ باشد')
    .max(10, 'حداکثر تلاش باید حداکثر ۱۰ باشد')
    .default(1),
  shuffleQuestions: z.boolean().default(true),
});

export const updateExamSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'عنوان آزمون باید حداقل ۳ کاراکتر باشد')
    .max(150, 'عنوان آزمون بیش از حد طولانی است')
    .optional(),
  description: z.string().trim().max(2000).optional().or(z.literal('')),
  status: examStatusField,
  durationSeconds: z.number().int().min(60, 'مدت آزمون باید حداقل ۶۰ ثانیه باشد').max(7200).optional(),
  maximumScore: z.number().int().min(1).max(10000).optional(),
  attemptLimit: z.number().int().min(1).max(10).optional(),
  shuffleQuestions: z.boolean().optional(),
});

/** Question score bounds are validated up front; nothing below zero reaches storage. */
const questionScore = z
  .number()
  .int('امتیاز سؤال باید عدد صحیح باشد')
  .min(0, 'امتیاز سؤال نمی‌تواند منفی باشد')
  .max(1000, 'امتیاز سؤال باید حداکثر ۱۰۰۰ باشد');

const optionSchema = z.object({
  label: z
    .string()
    .trim()
    .min(2, 'متن گزینه باید حداقل ۲ کاراکتر باشد')
    .max(300, 'متن گزینه بیش از حد طولانی است'),
  isCorrect: z.boolean().default(false),
});

/**
 * Question authored from the examiner tab. Option count and correct-answer rules are type-dependent:
 * single/true_false keep exactly one correct option; multiple allows more than one; short_text has
 * no selectable options (the answer is typed).
 */
export const examQuestionSchema = z
  .object({
    prompt: z
      .string()
      .trim()
      .min(3, 'متن سؤال باید حداقل ۳ کاراکتر باشد')
      .max(1000, 'متن سؤال بیش از حد طولانی است'),
    type: examQuestionType,
    score: questionScore,
    explanation: z.string().trim().max(500, 'توضیح بیش از حد طولانی است').optional().or(z.literal('')),
    reference: z
      .string()
      .trim()
      .min(1, 'پاسخ مرجع سؤال کوتاه الزامی است')
      .max(300, 'پاسخ مرجع بیش از حد طولانی است')
      .optional()
      .or(z.literal('')),
    options: z.array(optionSchema).max(10, 'حداکثر ۱۰ گزینه مجاز است').default([]),
  })
  .refine(
    (data) => {
      // short_text is graded against a typed reference; the other types need real options.
      if (data.type === 'short_text') return true;
      return data.options.length >= 2;
    },
    {
      message: 'تعداد گزینه‌ها با نوع سؤال همخوان نیست',
      path: ['options'],
    },
  )
  .refine(
    (data) => {
      // A short_text question must carry a reference sentence to be gradable.
      if (data.type !== 'short_text') return true;
      return !!data.reference && data.reference.trim().length > 0;
    },
    {
      message: 'برای سؤال پاسخ کوتاه، پاسخ مرجع لازم است',
      path: ['reference'],
    },
  )
  .refine(
    (data) => {
      if (data.type === 'short_text') return true;
      const correct = data.options.filter((option) => option.isCorrect).length;
      return correct >= 1;
    },
    {
      message: 'حداقل یک گزینه صحیح لازم است',
      path: ['options'],
    },
  )
  .refine(
    (data) => {
      if (data.type === 'single' || data.type === 'true_false') {
        return data.options.filter((option) => option.isCorrect).length === 1;
      }
      return true;
    },
    {
      message: 'در سؤال تک‌گزینه‌ای فقط یک گزینه صحیح مجاز است',
      path: ['options'],
    },
  );

/** Answer submitted by a participant for one question (client sends option indices or typed text). */
export const examAnswerSchema = z.object({
  questionId: z.number().int().positive('شناسه سؤال نامعتبر است'),
  selected: z.array(z.number().int().nonnegative()).max(10).default([]),
  text: z.string().trim().max(500).optional().or(z.literal('')),
});

/**
 * Partial edit of an exam question (PATCH). Every field is optional; the route merges the patch
 * onto the current question and validates the effective state with {@link examQuestionSchema}, so
 * the create rules (option count, correct-answer count, reference) have one single source of truth.
 */
export const examQuestionUpdateSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(3, 'متن سؤال باید حداقل ۳ کاراکتر باشد')
    .max(1000, 'متن سؤال بیش از حد طولانی است')
    .optional(),
  type: examQuestionType.optional(),
  score: questionScore.optional(),
  explanation: z.string().trim().max(500, 'توضیح بیش از حد طولانی است').optional().or(z.literal('')),
  reference: z
    .string()
    .trim()
    .min(1, 'پاسخ مرجع سؤال کوتاه الزامی است')
    .max(300, 'پاسخ مرجع بیش از حد طولانی است')
    .optional()
    .or(z.literal('')),
  options: z.array(optionSchema).max(10, 'حداکثر ۱۰ گزینه مجاز است').optional(),
});

export const submitExamAttemptSchema = z.object({
  attemptId: z.number().int().positive('شناسه تلاش آزمون نامعتبر است'),
  answers: z.array(examAnswerSchema).max(200, 'پاسخ‌های ارسالی بیش از حد مجاز است'),
});

export const smsSettingsSchema = z.object({
  provider: z.enum(['console', 'kavenegar'], { errorMap: () => ({ message: 'سرویس پیامک نامعتبر است' }) }),
  apiKey: z.string().trim().max(200).optional().or(z.literal('')),
  sender: z.string().trim().max(50).optional().or(z.literal('')),
});

export const plugnmeetSettingsSchema = z.object({
  baseUrl: z
    .string()
    .trim()
    .url('آدرس سرور PlugNmeet نامعتبر است')
    .max(300)
    .optional()
    .or(z.literal('')),
  apiKey: z.string().trim().max(200).optional().or(z.literal('')),
  apiSecret: z.string().trim().max(200).optional().or(z.literal('')),
});

export const connectionTestSchema = z.object({
  target: z.enum(['sms', 'plugnmeet'], { errorMap: () => ({ message: 'نوع آزمون نامعتبر است' }) }),
  phone: z.string().trim().optional().or(z.literal('')),
});

export const joinSchema = z.object({
  token: z.string().trim().min(10, 'لینک ورود نامعتبر است'),
  phone,
});

// ── PlugNmeet webhook (phase 4 attendance) ──────────────────────────

/**
 * Inbound PlugNmeet webhook payload. These keys stay English (charter section 8) because they are
 * wire-format identifiers from PlugNmeet's `CommonNotifyEvent`, not user-facing UI. Only the fields
 * the attendance capture reads are named; anything else is stripped and left unused.
 */
export const plugnmeetSchema = z.object({
  event: z.string().trim().min(1).max(100),
  room: z
    .object({
      room_id: z.string().trim().min(1).max(300),
    })
    .optional(),
  participant: z
    .object({
      user_id: z.string().trim().min(1).max(300),
    })
    .optional(),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type CreateCourseInput = z.infer<typeof createCourseSchema>;
export type UpdateCourseInput = z.infer<typeof updateCourseSchema>;
export type CreateExamInput = z.infer<typeof createExamSchema>;
export type UpdateExamInput = z.infer<typeof updateExamSchema>;
export type ExamQuestionInput = z.infer<typeof examQuestionSchema>;
export type ExamAnswerInput = z.infer<typeof examAnswerSchema>;
export type SubmitExamAttemptInput = z.infer<typeof submitExamAttemptSchema>;

export type ParseResult<T> = { ok: true; data: T } | { ok: false; message: string };

/** Parse a body with a schema, returning the first Persian message on failure. */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown): ParseResult<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    return { ok: false, message: result.error.issues[0]?.message ?? 'درخواست نامعتبر است' };
  }
  return { ok: true, data: result.data };
}
