import { randomBytes } from 'crypto';

/** Deterministic PlugNmeet room id for a course; a room is temporary, this id is reused. */
export function makeRoomId(courseId: number): string {
  return `pluglms-course-${courseId}`;
}

/** Opaque, unguessable token carried in a participant access link. */
export function makeAccessToken(): string {
  return randomBytes(24).toString('base64url');
}

/** Join link a participant receives by SMS: <origin>/join/<token> */
export function makeJoinLink(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, '')}/join/${token}`;
}

export type CourseStatus = 'draft' | 'active' | 'archived';

export function isCourseStatus(value: unknown): value is CourseStatus {
  return value === 'draft' || value === 'active' || value === 'archived';
}
