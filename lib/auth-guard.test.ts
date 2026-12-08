/**
 * The guard tells the client what happened with a rejected request: an expired access
 * token can be rotated with the refresh token, an unauthorized session cannot.
 */

import jwt from 'jsonwebtoken';
import { NextRequest } from 'next/server';
import { authorize } from './auth-guard';
import { AUTH_ERROR_CODES } from './auth-codes';

const ORIGINAL_ENV = process.env;
const SECRET = 'access-secret-for-tests-0123456789';

function requestWith(token?: string): NextRequest {
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  return new NextRequest('http://localhost/api/courses', { headers });
}

function validToken(permissions: string[] = []): string {
  return jwt.sign({ sub: 7, phone: '09120000000', roles: [], permissions }, SECRET, { expiresIn: 60 });
}

describe('authorize', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.JWT_ACCESS_SECRET = SECRET;
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('reports a missing token as unauthorized', async () => {
    const result = authorize(requestWith());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.response.status).toBe(401);
    const body = await result.response.json();
    expect(body.code).toBe(AUTH_ERROR_CODES.UNAUTHORIZED);
  });

  it('reports an expired token as expired', async () => {
    const expired = jwt.sign(
      { sub: 7, phone: '09120000000', roles: [], permissions: [] },
      SECRET,
      { expiresIn: -10 },
    );
    const result = authorize(requestWith(expired));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.response.status).toBe(401);
    const body = await result.response.json();
    expect(body.code).toBe(AUTH_ERROR_CODES.TOKEN_EXPIRED);
  });

  it('reports a token signed with another secret as unauthorized', async () => {
    const foreign = jwt.sign(
      { sub: 7, phone: '09120000000', roles: [], permissions: [] },
      'a-different-access-secret-0123456789',
      { expiresIn: 60 },
    );
    const result = authorize(requestWith(foreign));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const body = await result.response.json();
    expect(body.code).toBe(AUTH_ERROR_CODES.UNAUTHORIZED);
  });

  it('lets a permitted request through', () => {
    const result = authorize(requestWith(validToken(['course:read'])), 'course:read' as never);
    expect(result.ok).toBe(true);
  });

  it('answers 403 when the permission is missing', () => {
    const result = authorize(requestWith(validToken([])), 'course:read' as never);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.response.status).toBe(403);
  });
});
