/**
 * Normalize an Iranian mobile number.
 * The input may use the +98 / 0098 / 98 / 9 formats or Persian/Arabic digits.
 * Output is the DB shape: no leading zero — 9xxxxxxxxx
 */
export function normalizePhone(input: string): string {
  if (!input) return '';
  let s = normalizeDigits(input).replace(/[^0-9+]/g, '');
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

/** Persian / Arabic digits to Latin digits (everything else is kept). */
export function normalizeDigits(input: string): string {
  const fa = '۰۱۲۳۴۵۶۷۸۹';
  const ar = '٠١٢٣٤٥٦٧٨٩';
  return String(input ?? '')
    .replace(/[۰-۹]/g, (d) => String(fa.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(ar.indexOf(d)));
}

/**
 * Normalize an Iranian national ID (کد ملی): Persian/Arabic digits to Latin, then only digits.
 * Storage/search shape is the plain 10-digit string (leading zeros are significant).
 */
export function normalizeNationalId(input: string): string {
  return normalizeDigits(input).replace(/[^0-9]/g, '');
}

/**
 * Validate an Iranian national ID against the official checksum (mod 11):
 * sum(digit[i] × (10 − i)) for i = 0..8, remainder r; check digit must equal r when r < 2,
 * otherwise 11 − r. Codes typed into Excel lose their leading zeros, so an 8–9 digit value is
 * padded to 10 before validation — the checksum still gates the result.
 */
export function isValidIranNationalId(input: string): boolean {
  let digits = normalizeNationalId(input);
  if (digits.length === 8 || digits.length === 9) digits = digits.padStart(10, '0');
  if (!/^\d{10}$/.test(digits)) return false;
  if (/^(\d)\1{9}$/.test(digits)) return false; // all ten digits identical
  const sum = digits
    .slice(0, 9)
    .split('')
    .reduce((acc, digit, index) => acc + Number(digit) * (10 - index), 0);
  const remainder = sum % 11;
  const check = Number(digits[9]);
  return check === (remainder < 2 ? remainder : 11 - remainder);
}

/**
 * Format a presence duration in seconds as a short Persian string with Latin digits:
 * 45 → «45 ثانیه», 1385 → «23 دقیقه و 5 ثانیه», 4980 → «1 ساعت و 23 دقیقه».
 */
export function formatPresenceDuration(seconds: number): string {
  const total = Math.max(0, Math.trunc(seconds) || 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return minutes > 0 ? `${hours} ساعت و ${minutes} دقیقه` : `${hours} ساعت`;
  if (minutes > 0) return secs > 0 ? `${minutes} دقیقه و ${secs} ثانیه` : `${minutes} دقیقه`;
  return `${secs} ثانیه`;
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
