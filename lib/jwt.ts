import jwt from 'jsonwebtoken';
import { createHash } from 'crypto';

const ACCESS_TTL_SEC = 15 * 60; // 15 minutes
const REFRESH_TTL_SEC = 30 * 24 * 3600; // 30 days

/** Minimum length for a JWT signing secret. */
const MIN_SECRET_LENGTH = 32;

/**
 * Raised when the JWT secrets are missing or too weak to be used.
 *
 * The application never falls back to a built-in secret: a shared fallback would
 * let anybody who knows the source code mint valid tokens. A missing or weak
 * configuration is therefore a hard error, reported instead of being hidden.
 */
export class JwtSecretConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JwtSecretConfigError';
  }
}

/**
 * Reads a signing secret from the environment and refuses to continue with an
 * unusable value.
 *
 * @param name Environment variable that holds the secret.
 */
function requireSecret(name: 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET'): string {
  const value = (process.env[name] ?? '').trim();

  if (!value) {
    throw new JwtSecretConfigError(
      `${name} is not configured. Set ${name} to a random string of at least ${MIN_SECRET_LENGTH} characters (deploy/install.sh generates one).`,
    );
  }
  if (value.includes('CHANGE_ME')) {
    throw new JwtSecretConfigError(
      `${name} still contains the sample placeholder from .env.example. Generate a real random secret before starting the application.`,
    );
  }
  if (value.length < MIN_SECRET_LENGTH) {
    throw new JwtSecretConfigError(
      `${name} must be at least ${MIN_SECRET_LENGTH} characters long (got ${value.length}).`,
    );
  }

  return value;
}

/**
 * Verifies that both signing secrets are configured and strong enough.
 * Called once at server startup so a misconfigured deployment fails to boot
 * instead of failing later on the first login.
 */
export function assertJwtSecretsConfigured(): void {
  requireSecret('JWT_ACCESS_SECRET');
  requireSecret('JWT_REFRESH_SECRET');
}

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

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function signAccessToken(payload: AccessTokenPayload): string {
  // The secret is read outside the try/catch on purpose: a configuration error
  // must surface as an error, not as an invalid token.
  const secret = requireSecret('JWT_ACCESS_SECRET');
  return jwt.sign(payload, secret, { expiresIn: ACCESS_TTL_SEC });
}

export function signRefreshToken(userId: number): string {
  const secret = requireSecret('JWT_REFRESH_SECRET');
  const payload: RefreshTokenPayload = { sub: userId, type: 'refresh' };
  return jwt.sign(payload, secret, { expiresIn: REFRESH_TTL_SEC });
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
  const secret = requireSecret('JWT_ACCESS_SECRET');
  try {
    return jwt.verify(token, secret) as unknown as AccessTokenPayload;
  } catch {
    return null;
  }
}

export function verifyRefreshToken(token: string): RefreshTokenPayload | null {
  const secret = requireSecret('JWT_REFRESH_SECRET');
  try {
    const payload = jwt.verify(token, secret) as unknown as RefreshTokenPayload;
    if (payload.type !== 'refresh') return null;
    return payload;
  } catch {
    return null;
  }
}
