import type { z } from 'zod';
import { NextRequest, NextResponse } from 'next/server';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { plugnmeetSchema } from '@/lib/validation';
import { applyRuntimeSettings } from '@/lib/settings';
import { plugnmeet } from '@/lib/plugnmeet';
import { prisma } from '@/lib/prisma';
import { recordAttendance, recordParticipantLeave } from '@/lib/attendance';
import { normalizePhone, isValidIranMobile } from '@/lib/shared';

type PlugnmeetEvent = z.infer<typeof plugnmeetSchema>;

/**
 * Resolve a join/leave event to the course, user and phone it belongs to.
 *
 * Both `participant_joined` and `participant_left` must resolve the same way: the room maps to a
 * course, the event's `participant.user_id` (`phone-<digits>`) maps to a phone, the phone to a
 * user, and the user must be enrolled in that course. Anything else is acknowledged without
 * action — we never fabricate attendance for a phone number that is not in the roster.
 */
async function resolveEventParticipant(
  event: PlugnmeetEvent,
): Promise<{ ok: true; courseId: number; userId: number; phone: string } | { ok: false; reason: string }> {
  // room → course. Unknown rooms are someone else's meeting.
  const roomId = event.room?.room_id ?? '';
  const course = await prisma.course.findUnique({ where: { roomId }, select: { id: true } });
  if (!course) return { ok: false, reason: 'unknown_room' };

  // `participant.user_id` is `phone-<digits>` (what buildJoinUrl sent as getJoinToken user_id).
  const participantId = event.participant?.user_id ?? '';
  if (!participantId.startsWith('phone-')) {
    return { ok: false, reason: 'not_a_participant' };
  }
  const phone = normalizePhone(participantId.slice('phone-'.length));
  if (!isValidIranMobile(phone)) return { ok: false, reason: 'invalid_phone' };

  const user = await prisma.user.findUnique({ where: { phone }, select: { id: true } });
  if (!user) return { ok: false, reason: 'unknown_user' };

  const membership = await prisma.courseParticipant.findUnique({
    where: { courseId_userId: { courseId: course.id, userId: user.id } },
  });
  if (!membership) return { ok: false, reason: 'not_enrolled' };

  return { ok: true, courseId: course.id, userId: user.id, phone };
}

/**
 * POST /api/plugnmeet/webhook — receive real PlugNmeet webhook events.
 *
 * This is the attendance capture point. PlugNmeet fires `participant_joined` when a participant
 * actually enters the room and `participant_left` when they leave it — not when we merely mint a
 * join token, which proves nothing on its own. Attendance (and its duration) is recorded here only
 * after:
 *   (a) the signed webhook JWT verifies against our PlugNmeet API key/secret, proving the event
 *       came from our own configured PlugNmeet server, and
 *   (b) the event resolves to a phone number that is actually enrolled in the matching course.
 *
 * Other events are acknowledged but ignored, so PlugNmeet does not retry them.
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
    // Unknown event shapes (e.g. `room_finished`) are acknowledged without action so PlugNmeet
    // does not retry them forever. Only the two participant events are acted on.
    return NextResponse.json({ ok: true, ignored: true });
  }

  const event = parsed.data;
  if (event.event !== 'participant_joined' && event.event !== 'participant_left') {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const resolved = await resolveEventParticipant(event);
  if (!resolved.ok) {
    return NextResponse.json({ ok: true, ignored: true, reason: resolved.reason });
  }

  const meta = requestMeta(request);
  const roomId = event.room?.room_id ?? '';

  if (event.event === 'participant_joined') {
    // 4) Record attendance. `recordAttendance` is idempotent (one row per participant/course);
    //    a re-join reopens the presence segment.
    await recordAttendance({
      courseId: resolved.courseId,
      userId: resolved.userId,
      phone: resolved.phone,
      source: 'webinar',
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    await logAudit({
      userId: resolved.userId,
      action: 'webinar_attendance',
      entity: 'course',
      entityId: resolved.courseId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      meta: { roomId, phone: `0${resolved.phone}`, source: 'webinar' },
    });
  } else {
    // `participant_left`: close the presence segment and add it to the stored duration.
    await recordParticipantLeave({ courseId: resolved.courseId, phone: resolved.phone });

    await logAudit({
      userId: resolved.userId,
      action: 'webinar_leave',
      entity: 'course',
      entityId: resolved.courseId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      meta: { roomId, phone: `0${resolved.phone}` },
    });
  }

  return NextResponse.json({ ok: true });
}

/**
 * This endpoint intentionally skips the standard `authorize` RBAC middleware: it accepts signed
 * server-to-server webhooks from PlugNmeet, not application user JWTs. The webhook signature is
 * the authentication. It must be dynamic (raw body read per request).
 */
export const dynamic = 'force-dynamic';
