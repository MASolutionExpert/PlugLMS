export { normalizePhone, displayPhone, isValidIranMobile } from './phone';

/** نقش‌های پایه سیستم (RBAC از ریشه) */
export enum RoleName {
  SUPER_ADMIN = 'SUPER_ADMIN',
  ADMIN = 'ADMIN',
  PARTICIPANT = 'PARTICIPANT',
}

/** پرمیشن‌های قابل تخصیص */
export const PERMISSIONS = [
  'users.manage',
  'roles.manage',
  'settings.manage',
  'courses.manage',
  'courses.view',
  'exams.manage',
  'attendance.view',
  'reports.export',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** پاسخ استاندارد API */
export interface ApiResponse<T = unknown> {
  status: 'success' | 'error';
  message?: string;
  data?: T;
}

/** کاربر */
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
