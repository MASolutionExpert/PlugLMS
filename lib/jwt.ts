import jwt from 'jsonwebtoken';
import { createHash } from 'crypto';

const ACCESS_TTL_SEC = 15 * 60; // 15 minutes
const REFRESH_TTL_SEC = 30 * 24 * 3600; // 30 days

export interface AccessTokenPayload {
  sub: number;
  phone: string;
  roles: string[];
  permissions: string[];
}

export interface RefreshTokenPayload {
  sub: number;
  type: 'refresh';
}

function accessSecret(): string {
  return process.env.JWT_ACCESS_SECRET || 'dev-secret-change-me';
}

function refreshSecret(): string {
  return process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret-change-me';
}

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, accessSecret(), { expiresIn: ACCESS_TTL_SEC });
}

export function signRefreshToken(userId: number): string {
  const payload: RefreshTokenPayload = { sub: userId, type: 'refresh' };
  return jwt.sign(payload, refreshSecret(), { expiresIn: REFRESH_TTL_SEC });
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
  try {
    return jwt.verify(token, accessSecret()) as unknown as AccessTokenPayload;
  } catch {
    return null;
  }
}

export function verifyRefreshToken(token: string): RefreshTokenPayload | null {
  try {
    const payload = jwt.verify(token, refreshSecret()) as unknown as RefreshTokenPayload;
    if (payload.type !== 'refresh') return null;
    return payload;
  } catch {
    return null;
  }
}
