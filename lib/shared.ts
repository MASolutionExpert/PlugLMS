/**
 * Normalize an Iranian mobile number.
 * The input may use the +98 / 0098 / 98 / 9 formats or Persian/Arabic digits.
 * Output is the DB shape: no leading zero — 9xxxxxxxxx
 */
export function normalizePhone(input: string): string {
  if (!input) return '';
  // Persian / Arabic digits to Latin
  const fa = '۰۱۲۳۴۵۶۷۸۹';
  const ar = '٠١٢٣٤٥٦٧٨٩';
  let s = String(input).trim().replace(/[۰-۹]/g, (d) => String(fa.indexOf(d)));
  s = s.replace(/[٠-٩]/g, (d) => String(ar.indexOf(d)));
  s = s.replace(/[^0-9+]/g, '');
  // Country prefix
  if (s.startsWith('+98')) s = '0' + s.slice(3);
  else if (s.startsWith('0098')) s = '0' + s.slice(4);
  else if (s.startsWith('98') && s.length === 12) s = '0' + s.slice(2);
  else if (s.startsWith('9') && s.length === 10 && !s.startsWith('09')) s = '0' + s;
  if (s.startsWith('09')) s = s.slice(1); // DB shape without leading zero
  return s;
}

/** Display the number in the standard 09xxxxxxxxx format */
export function displayPhone(dbPhone: string): string {
  const n = normalizePhone(dbPhone);
  return n.startsWith('0') ? n : '0' + n;
}

/** Validate an Iranian mobile number (after normalization it must be 10 digits without a leading zero) */
export function isValidIranMobile(input: string): boolean {
  return /^9[0-9]{9}$/.test(normalizePhone(input));
}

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
  'exams.view',
  'attendance.view',
  'reports.export',
  'participants.manage',
  'audit.view',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** JWT access-token payload carried in the Authorization header */
export interface JwtPayload {
  sub: number;
  username?: string;
  phone?: string;
  roles: string[];
  permissions: string[];
}
