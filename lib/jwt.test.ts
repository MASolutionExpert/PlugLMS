import jwt from 'jsonwebtoken';
import {
  JwtSecretConfigError,
  assertJwtSecretsConfigured,
  inspectAccessToken,
  inspectRefreshToken,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from './jwt';

const ORIGINAL_ENV = process.env;

function setSecret(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe('JWT secret configuration', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    setSecret('JWT_ACCESS_SECRET', undefined);
    setSecret('JWT_REFRESH_SECRET', undefined);
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('rejects a missing access secret instead of using a fallback', () => {
    setSecret('JWT_REFRESH_SECRET', 'a'.repeat(40));
    expect(() => signAccessToken({ sub: 1, phone: '1', roles: [], permissions: [] })).toThrow(
      JwtSecretConfigError,
    );
    expect(() => signAccessToken({ sub: 1, phone: '1', roles: [], permissions: [] })).toThrow(
      /JWT_ACCESS_SECRET is not configured/,
    );
  });

  it('rejects a missing refresh secret instead of using a fallback', () => {
    setSecret('JWT_ACCESS_SECRET', 'a'.repeat(40));
    expect(() => signRefreshToken(1)).toThrow(/JWT_REFRESH_SECRET is not configured/);
  });

  it('rejects a secret shorter than 32 characters', () => {
    setSecret('JWT_ACCESS_SECRET', 'too-short');
    setSecret('JWT_REFRESH_SECRET', 'b'.repeat(40));
    expect(() => assertJwtSecretsConfigured()).toThrow(/at least 32 characters/);
  });

  it('rejects the sample placeholder from .env.example', () => {
    setSecret('JWT_ACCESS_SECRET', 'CHANGE_ME_random_32_plus_chars');
    setSecret('JWT_REFRESH_SECRET', 'b'.repeat(40));
    expect(() => assertJwtSecretsConfigured()).toThrow(/sample placeholder/);
  });

  it('accepts two strong, different secrets', () => {
    setSecret('JWT_ACCESS_SECRET', 'a'.repeat(40));
    setSecret('JWT_REFRESH_SECRET', 'b'.repeat(40));
    expect(() => assertJwtSecretsConfigured()).not.toThrow();
  });
});

describe('JWT tokens with configured secrets', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.JWT_ACCESS_SECRET = 'access-secret-for-tests-0123456789';
    process.env.JWT_REFRESH_SECRET = 'refresh-secret-for-tests-012345678';
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('signs and verifies an access token', () => {
    const token = signAccessToken({ sub: 7, phone: '09120000000', roles: ['user'], permissions: ['x'] });
    const payload = verifyAccessToken(token);
    expect(payload).not.toBeNull();
    expect(payload?.sub).toBe(7);
    expect(payload?.permissions).toEqual(['x']);
  });

  it('signs and verifies a refresh token', () => {
    const token = signRefreshToken(7);
    expect(verifyRefreshToken(token)?.sub).toBe(7);
  });

  it('does not accept an access token signed with another secret', () => {
    const token = signAccessToken({ sub: 7, phone: '09120000000', roles: [], permissions: [] });
    process.env.JWT_ACCESS_SECRET = 'a-different-access-secret-0123456789';
    expect(verifyAccessToken(token)).toBeNull();
  });

  it('reports a missing secret when verifying a token', () => {
    setSecret('JWT_ACCESS_SECRET', undefined);
    expect(() => verifyAccessToken('anything')).toThrow(JwtSecretConfigError);
  });
});

describe('Token inspection', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.JWT_ACCESS_SECRET = 'access-secret-for-tests-0123456789';
    process.env.JWT_REFRESH_SECRET = 'refresh-secret-for-tests-012345678';
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('reports an expired access token as expired', () => {
    const token = jwt.sign(
      { sub: 7, phone: '09120000000', roles: [], permissions: [] },
      process.env.JWT_ACCESS_SECRET as string,
      { expiresIn: -10 },
    );
    const result = inspectAccessToken(token);
    if (result.ok) throw new Error('the expired token was accepted');
    expect(result.reason).toBe('expired');
  });

  it('reports an access token signed with another secret as invalid', () => {
    const token = jwt.sign(
      { sub: 7, phone: '09120000000', roles: [], permissions: [] },
      'a-different-access-secret-0123456789',
      { expiresIn: 60 },
    );
    const result = inspectAccessToken(token);
    if (result.ok) throw new Error('the foreign token was accepted');
    expect(result.reason).toBe('invalid');
  });

  it('reports a garbage token as invalid', () => {
    const result = inspectAccessToken('not-a-token');
    if (result.ok) throw new Error('the garbage token was accepted');
    expect(result.reason).toBe('invalid');
  });

  it('reports an expired refresh token as expired', () => {
    const token = jwt.sign({ sub: 7, type: 'refresh' }, process.env.JWT_REFRESH_SECRET as string, {
      expiresIn: -10,
    });
    const result = inspectRefreshToken(token);
    if (result.ok) throw new Error('the expired token was accepted');
    expect(result.reason).toBe('expired');
  });

  it('reports an access token used as a refresh token as invalid', () => {
    const token = signAccessToken({ sub: 7, phone: '09120000000', roles: [], permissions: [] });
    const result = inspectRefreshToken(token);
    if (result.ok) throw new Error('the access token was accepted as a refresh token');
    expect(result.reason).toBe('invalid');
  });
});
