import { NextRequest, NextResponse } from 'next/server';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { plugnmeetSchema } from '@/lib/validation';
import { applyRuntimeSettings } from '@/lib/settings';
import { plugnmeet } from '@/lib/plugnmeet';
import { prisma } from '@/lib/prisma';
import { recordAttendance } from '@/lib/attendance';
import { normalizePhone, isValidIranMobile } from '@/lib/shared';

/**
 * POST /api/plugnmeet/webhook — receive real PlugNmeet webhook events.
 *
 * This is the attendance capture point. PlugNmeet fires `participant_joined` when a participant
 * actually enters the room — not when we merely mint a join token, which proves nothing on its own.
 * Attendance is recorded here only after:
 *   (a) the signed webhook JWT verifies against our PlugNmeet API key/secret, proving the event
 *       came from our own configured PlugNmeet server, and
 *   (b) the event's `participant.user_id` (`phone-<digits>`) + `room.room_id` resolve to a phone
 *       number that is actually enrolled in the matching course.
 *
 * Events other than `participant_joined` are acknowledged but ignored, so PlugNmeet does not retry
 * them. (`participant_left` could feed duration reporting in a later phase.)
 *
 * Permission: none — this endpoint is for server-to-server webhook calls from PlugNmeet. Its
 * authentication is the webhook signature (see below), not the application's RBAC JWT.
 */
export async function POST(request: NextRequest) {
  // 1) Read the raw body exactly once — the signature is computed over these exact bytes.
  const rawBody = await request.text();

  // 2) Verify the PlugNmeet webhook signature. PlugNmeet sends a short-lived HS256 JWT in the
  //    Authorization (or Hash-Token) header, signed with the API secret, whose `sha256` claim is
  //    base64(sha256(rawBody)). Verifying it proves the event came from our own PlugNmeet server.
  const token = request.headers.get('authorization') ?? request.headers.get('hash-token') ?? '';
  const { plugnmeet: settings } = await applyRuntimeSettings();
  if (!settings.baseUrl || !settings.apiKey || !settings.apiSecret) {
    return errorResponse('تنظیمات وبینار (PlugNmeet) هنوز کامل نشده است', 503);
  }
  if (!plugnmeet.verifyWebhookSignature(rawBody, token)) {
    return errorResponse('امضای وب‌هوک نامعتبر است', 401);
  }

  // 3) Parse the verified body against the real webhook schema.
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return errorResponse('بدنه وب‌هوک JSON معتبر نیست', 400);
  }
  const parsed = plugnmeetSchema.safeParse(body);
  if (!parsed.success) {
    // Unknown event shapes (e.g. `participant_left`, `room_finished`) are acknowledged without
    // action so PlugNmeet does not retry them forever. Only `participant_joined` is acted on.
    return NextResponse.json({ ok: true, ignored: true });
  }

  const event = parsed.data;
  if (event.event !== 'participant_joined') {
    return NextResponse.json({ ok: true, ignored: true });
  }

  // 4) Resolve room → course. Unknown rooms are acknowledged without action (someone else's meeting).
  const roomId = event.room?.room_id ?? '';
  const course = await prisma.course.findUnique({ where: { roomId }, select: { id: true } });
  if (!course) {
    return NextResponse.json({ ok: true, ignored: true, reason: 'unknown_room' });
  }

  // 5) `participant.user_id` is `phone-<digits>` (what buildJoinUrl sent as getJoinToken user_id).
  const userId = event.participant?.user_id ?? '';
  if (!userId.startsWith('phone-')) {
    return NextResponse.json({ ok: true, ignored: true, reason: 'not_a_participant' });
  }
  const rawPhone = userId.slice('phone-'.length);
  const phone = normalizePhone(rawPhone);
  if (!isValidIranMobile(phone)) {
    return NextResponse.json({ ok: true, ignored: true, reason: 'invalid_phone' });
  }

  // 6) The phone must map to an existing user, and that user must be enrolled in this course.
  //    Never fabricate attendance for a phone number that is not in the roster — that is what
  //    "real" means here.
  const user = await prisma.user.findUnique({ where: { phone }, select: { id: true } });
  if (!user) {
    return NextResponse.json({ ok: true, ignored: true, reason: 'unknown_user' });
  }
  const membership = await prisma.courseParticipant.findUnique({
    where: { courseId_userId: { courseId: course.id, userId: user.id } },
  });
  if (!membership) {
    return NextResponse.json({ ok: true, ignored: true, reason: 'not_enrolled' });
  }

  // 7) Record attendance. `recordAttendance` is idempotent (one row per participant/course).
  const meta = requestMeta(request);
  await recordAttendance({
    courseId: course.id,
    userId: user.id,
    phone,
    source: 'webinar',
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  await logAudit({
    userId: user.id,
    action: 'webinar_attendance',
    entity: 'course',
    entityId: course.id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    meta: { roomId, phone: `0${phone}`, source: 'webinar' },
  });

  return NextResponse.json({ ok: true });
}

/**
 * This endpoint intentionally skips the standard `authorize` RBAC middleware: it accepts signed
 * server-to-server webhooks from PlugNmeet, not application user JWTs. The webhook signature is
 * the authentication. It must be dynamic (raw body read per request).
 */
export const dynamic = 'force-dynamic';
