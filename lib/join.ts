import { prisma } from './prisma';
import { makeRoomId } from './courses';
import { plugnmeet } from './plugnmeet';
import { applyRuntimeSettings } from './settings';

export type JoinResult = { ok: true; joinUrl: string } | { ok: false; status: number; message: string };

/**
 * Real join flow used by both the participant dashboard and the per-phone access link:
 * ensure the PlugNmeet room is live, then issue a join token for this participant.
 *
 * Attendance is NOT recorded here on purpose. Issuing a token only proves our server asked for
 * a join URL — the participant may never actually open it. Attendance is captured instead from
 * PlugNmeet's outbound `participant_joined` webhook (app/api/plugnmeet/webhook/route.ts), which
 * is the real signal that the person entered the room.
 */
export async function buildJoinUrl(input: {
  courseId: number;
  phone: string;
  fullName: string;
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

  return { ok: true, joinUrl: plugnmeet.joinUrl(token.token) };
}
