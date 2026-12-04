export { normalizePhone, displayPhone, isValidIranMobile } from './phone';

/** Base system roles (RBAC from the root) */
export enum RoleName {
  SUPER_ADMIN = 'SUPER_ADMIN',
  ADMIN = 'ADMIN',
  PARTICIPANT = 'PARTICIPANT',
}

/** Assignable permissions */
export const PERMISSIONS = [
  'users.manage',
  'roles.manage',
  'settings.manage',
  'courses.manage',
  'courses.view',
  'exams.manage',
  'attendance.view',
  'reports.export',
  'participants.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** Standard API response */
export interface ApiResponse<T = unknown> {
  status: 'success' | 'error';
  message?: string;
  data?: T;
}

/** User */
export interface UserDto {
  id: number;
  fullName: string;
  phone: string;
  isActive: boolean;
  roles: string[];
}

export interface JwtPayload {
  sub: number;
  username?: string;
  phone?: string;
  roles: string[];
  permissions: string[];
}
