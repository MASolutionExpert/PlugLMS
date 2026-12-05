import { z } from 'zod';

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

export const addParticipantsSchema = z.object({
  text: z.string().trim().min(1, 'فهرست شماره‌ها خالی است').max(20000, 'فهرست شماره‌ها بیش از حد بزرگ است'),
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

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type CreateCourseInput = z.infer<typeof createCourseSchema>;
export type UpdateCourseInput = z.infer<typeof updateCourseSchema>;

export type ParseResult<T> = { ok: true; data: T } | { ok: false; message: string };

/** Parse a body with a schema, returning the first Persian message on failure. */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown): ParseResult<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    return { ok: false, message: result.error.issues[0]?.message ?? 'درخواست نامعتبر است' };
  }
  return { ok: true, data: result.data };
}
