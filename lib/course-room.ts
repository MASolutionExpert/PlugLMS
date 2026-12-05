import { prisma } from './prisma';
import { makeRoomId } from './courses';
import { plugnmeet } from './plugnmeet';
import { applyRuntimeSettings } from './settings';

export interface RoomProvisionResult {
  ok: boolean;
  roomId: string;
  message: string;
}

/**
 * Provision the PlugNmeet room of a course from the stored settings. Never fakes success: when the
 * settings are missing the course stays `roomReady = false` and the real reason is returned.
 */
export async function provisionCourseRoom(input: {
  courseId: number;
  title: string;
  maxParticipants: number;
  roomId?: string | null;
}): Promise<RoomProvisionResult> {
  const roomId = input.roomId || makeRoomId(input.courseId);
  const { plugnmeet: settings } = await applyRuntimeSettings();

  if (!settings.baseUrl || !settings.apiKey || !settings.apiSecret) {
    return {
      ok: false,
      roomId,
      message: 'تنظیمات وبینار (PlugNmeet) کامل نشده است؛ اتاق پس از ذخیره تنظیمات ساخته می‌شود',
    };
  }

  const result = await plugnmeet.ensureRoom({
    roomId,
    title: input.title,
    maxParticipants: input.maxParticipants,
  });

  if (result.ok) {
    await prisma.course.update({ where: { id: input.courseId }, data: { roomId, roomReady: true } });
  }

  return { ok: result.ok, roomId, message: result.message };
}
