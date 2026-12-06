import { prisma } from './prisma';
import { makeRoomId } from './courses';
import { plugnmeet } from './plugnmeet';
import { applyRuntimeSettings } from './settings';
import { recordAttendance } from './attendance';

export type JoinResult = { ok: true; joinUrl: string } | { ok: false; status: number; message: string };

/**
 * Real join flow used by both the participant dashboard and the per-phone access link:
 * ensure the PlugNmeet room is live, then issue a join token for this participant.
 *
 * This is also the attendance capture point (phase 4): issuing a join token is the one real
 * signal that the participant entered the webinar, so it is recorded here.
 */
export async function buildJoinUrl(input: {
  courseId: number;
  phone: string;
  fullName: string;
  /** Which entry path triggered the join; stored for reporting. */
  source: 'dashboard' | 'link';
  ip?: string;
  userAgent?: string;
}): Promise<JoinResult> {
  const course = await prisma.course.findUnique({ where: { id: input.courseId } });
  if (!course) return { ok: false, status: 404, message: 'دوره یافت نشد' };
  if (course.status !== 'active') {
    return { ok: false, status: 409, message: 'این دوره در حال حاضر فعال نیست' };
  }

  const { plugnmeet: settings } = await applyRuntimeSettings();
  if (!settings.baseUrl || !settings.apiKey || !settings.apiSecret) {
    return { ok: false, status: 409, message: 'تنظیمات وبینار (PlugNmeet) هنوز کامل نشده است' };
  }

  const roomId = course.roomId || makeRoomId(course.id);
  const room = await plugnmeet.ensureRoom({
    roomId,
    title: course.title,
    maxParticipants: course.maxParticipants,
  });
  if (!room.ok) return { ok: false, status: 502, message: room.message };

  if (!course.roomId || !course.roomReady) {
    await prisma.course.update({ where: { id: course.id }, data: { roomId, roomReady: true } });
  }

  const token = await plugnmeet.getJoinToken({
    roomId,
    userId: `phone-${input.phone}`,
    name: input.fullName,
  });
  if (!token.ok) return { ok: false, status: 502, message: token.message };

  // The token was issued, so the participant really entered — record attendance.
  const user = await prisma.user.findUnique({ where: { phone: input.phone }, select: { id: true } });
  if (user) {
    await recordAttendance({
      courseId: course.id,
      userId: user.id,
      phone: input.phone,
      source: input.source,
      ip: input.ip,
      userAgent: input.userAgent,
    });
  }

  return { ok: true, joinUrl: plugnmeet.joinUrl(token.token) };
}
