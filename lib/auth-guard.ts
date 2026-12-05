import { NextResponse, type NextRequest } from 'next/server';
import { verifyAccessToken } from './jwt';
import type { JwtPayload, Permission } from './shared';

/** Extract and verify the JWT from the Authorization header. Returns null if absent/invalid. */
export function getAuth(request: NextRequest): JwtPayload | null {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  return verifyAccessToken(token);
}

/**
 * Permission check driven by the RBAC tables (permissions granted to the user's roles at login).
 * SUPER_ADMIN bypasses permission checks by design (charter section 2).
 */
export function hasPermission(auth: JwtPayload, permission: Permission): boolean {
  return auth.roles.includes('SUPER_ADMIN') || auth.permissions.includes(permission);
}

export type Authorization =
  | { ok: true; auth: JwtPayload }
  | { ok: false; response: NextResponse };

/**
 * Guard a route handler: requires a valid access token and at least one of the given permissions.
 * No endpoint may be served without this (charter section 2).
 */
export function authorize(request: NextRequest, ...permissions: Permission[]): Authorization {
  const auth = getAuth(request);
  if (!auth) {
    return { ok: false, response: NextResponse.json({ error: 'احراز هویت لازم است' }, { status: 401 }) };
  }
  const allowed = permissions.length === 0 || permissions.some((permission) => hasPermission(auth, permission));
  if (!allowed) {
    return { ok: false, response: NextResponse.json({ error: 'دسترسی کافی ندارید' }, { status: 403 }) };
  }
  return { ok: true, auth };
}
