import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Encrypt/decrypt sensitive settings with AES-256-GCM.
 * Key: SETTINGS_ENCRYPTION_KEY — hashed with SHA-256 to always yield 32 bytes.
 */
function getKey(): Buffer {
  const raw = process.env.SETTINGS_ENCRYPTION_KEY || '';
  if (!raw) throw new Error('SETTINGS_ENCRYPTION_KEY is not configured');
  return createHash('sha256').update(raw).digest();
}

export function encryptSecret(plain: string): string {
  const key = getKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join(':');
}

export function decryptSecret(payload: string): string {
  const key = getKey();
  const [ivB64, tagB64, encB64] = payload.split(':');
  if (!ivB64 || !tagB64 || !encB64) throw new Error('Invalid encryption payload format');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const dec = Buffer.concat([decipher.update(Buffer.from(encB64, 'base64')), decipher.final()]);
  return dec.toString('utf8');
}

/**
 * Raised when the pepper for the OTP hashes is missing or unusable.
 *
 * The pepper is a server-side secret that is mixed into the hash of a one-time code. Without it
 * every stored hash is a plain SHA-256 of a 6-digit number, which can be brute-forced offline
 * from a database dump. The application never falls back to a built-in pepper: the value has to
 * come from the environment, and a missing configuration is a hard error.
 */
export class OtpPepperConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OtpPepperConfigError';
  }
}

/** Minimum length of the OTP pepper. */
const MIN_PEPPER_LENGTH = 16;

/**
 * Reads the OTP pepper from the environment and refuses to continue without it.
 *
 * In production a missing pepper is fatal: the app must not serve logins that are protected only
 * by a guessable hash. In development and test the pepper may also come from `OTP_PEPPER` — there
 * is no implicit fallback in either mode, so a test must set it explicitly.
 */
export function requireOtpPepper(env: Record<string, string | undefined> = process.env): string {
  const value = (env.OTP_PEPPER ?? '').trim();
  if (!value) {
    throw new OtpPepperConfigError(
      'OTP_PEPPER is not configured. Set OTP_PEPPER to a random string of at least ' +
        `${MIN_PEPPER_LENGTH} characters (scripts/install.sh generates one).`,
    );
  }
  if (value.includes('CHANGE_ME')) {
    throw new OtpPepperConfigError(
      'OTP_PEPPER still contains the sample placeholder from .env.example. Generate a real random secret before starting the application.',
    );
  }
  if (value.length < MIN_PEPPER_LENGTH) {
    throw new OtpPepperConfigError(
      `OTP_PEPPER must be at least ${MIN_PEPPER_LENGTH} characters long (got ${value.length}).`,
    );
  }
  return value;
}

/**
 * Verifies that the OTP pepper is configured and strong enough.
 * Called once at server startup so a misconfigured deployment fails to boot.
 */
export function assertOtpPepperConfigured(): void {
  requireOtpPepper();
}

/**
 * Hash an OTP code with HMAC-SHA-256 over the server-side pepper (the code is short and the
 * hash is stored in the DB). The pepper is never stored and never leaves the server, so a
 * database dump alone cannot be brute-forced into the 6-digit codes.
 */
export function hashOtp(code: string): string {
  const pepper = requireOtpPepper();
  return createHmac('sha256', pepper).update(code, 'utf8').digest('hex');
}

/**
 * Compare a submitted OTP code with a stored hash in constant time.
 * A plain string comparison would leak the number of matching leading characters through timing.
 */
export function verifyOtpHash(code: string, storedHash: string): boolean {
  const actual = Buffer.from(hashOtp(code), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
