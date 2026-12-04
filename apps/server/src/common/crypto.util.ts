import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/**
 * Encrypt/decrypt sensitive settings with AES-256-GCM.
 * Key: SETTINGS_ENCRYPTION_KEY — must be 32 characters (hex or a string).
 */
function getKey(): Buffer {
  const raw = process.env.SETTINGS_ENCRYPTION_KEY || '';
  if (!raw) throw new Error('SETTINGS_ENCRYPTION_KEY is not configured');
  // If it is 32 hex chars → 16 bytes, so hash it to always get 32 bytes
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
  const dec = Buffer.concat([
    decipher.update(Buffer.from(encB64, 'base64')),
    decipher.final(),
  ]);
  return dec.toString('utf8');
}

/** Hash an OTP code with SHA-256 (no salt; the code is short and the hash is stored in the DB) */
export function hashOtp(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}
