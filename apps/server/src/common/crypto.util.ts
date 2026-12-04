import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/**
 * رمزنگاری/رمزگشایی تنظیمات محرمانه با AES-256-GCM.
 * کلید: SETTINGS_ENCRYPTION_KEY — باید ۳۲ کاراکتر باشد (هگز یا رشته).
 */
function getKey(): Buffer {
  const raw = process.env.SETTINGS_ENCRYPTION_KEY || '';
  if (!raw) throw new Error('SETTINGS_ENCRYPTION_KEY تنظیم نشده است');
  // اگر ۳۲ کاراکتر هگز بود → ۱۶ بایت، پس آن را hash می‌کنیم تا همیشه ۳۲ بایت شود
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
  if (!ivB64 || !tagB64 || !encB64) throw new Error('قالب رمزنگاری نامعتبر است');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(encB64, 'base64')),
    decipher.final(),
  ]);
  return dec.toString('utf8');
}

/** هش کد OTP با SHA-256 */
export function hashOtp(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}
