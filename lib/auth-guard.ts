import { NextResponse, type NextRequest } from 'next/server';
import { inspectAccessToken } from './jwt';
import { AUTH_ERROR_CODES } from './auth-codes';
import type { JwtPayload, Permission } from './shared';

/**
 * The 401 answer of a guarded route.
 *
 * The Persian message is shown to the user; the machine-readable code tells the client
 * what to do: an expired access token can be rotated with the refresh token, while an
 * unauthorized session must be cleared.
 */
function unauthorized(code: string): NextResponse {
  return NextResponse.json({ error: 'احراز هویت لازم است', code }, { status: 401 });
}

/** Extract and verify the JWT from the Authorization header. Returns null if absent/invalid. */
export function getAuth(request: NextRequest): JwtPayload | null {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const inspection = inspectAccessToken(token);
  return inspection.ok ? inspection.payload : null;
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
 *
 * A rejected request reports why it was rejected: an expired token answers with
 * TOKEN_EXPIRED (the client can refresh it), everything else with UNAUTHORIZED (the client
 * must clear the session).
 */
export function authorize(request: NextRequest, ...permissions: Permission[]): Authorization {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) {
    return { ok: false, response: unauthorized(AUTH_ERROR_CODES.UNAUTHORIZED) };
  }

  const inspection = inspectAccessToken(token);
  if (!inspection.ok) {
    const code =
      inspection.reason === 'expired' ? AUTH_ERROR_CODES.TOKEN_EXPIRED : AUTH_ERROR_CODES.UNAUTHORIZED;
    return { ok: false, response: unauthorized(code) };
  }

  const auth = inspection.payload;
  const allowed = permissions.length === 0 || permissions.some((permission) => hasPermission(auth, permission));
  if (!allowed) {
    return { ok: false, response: NextResponse.json({ error: 'دسترسی کافی ندارید' }, { status: 403 }) };
  }
  return { ok: true, auth };
}
