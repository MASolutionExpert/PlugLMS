import type { NextRequest } from 'next/server';
import { verifyAccessToken } from './jwt';
import type { JwtPayload } from './shared';

/** Extract and verify the JWT from the Authorization header. Returns null if absent/invalid. */
export function getAuth(request: NextRequest): JwtPayload | null {
  const token = request.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) return null;
  return verifyAccessToken(token);
}

/** True when the caller is an operator or super admin. */
export function isOperator(auth: JwtPayload | null): boolean {
  return !!auth && (auth.roles.includes('SUPER_ADMIN') || auth.roles.includes('ADMIN'));
}
