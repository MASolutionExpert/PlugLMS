// PlugLMS — super-admin credential helpers
//
// The super-admin password is never stored in plain text: the installer keeps an
// AES-256-GCM ciphertext in `.env` (`SUPER_ADMIN_PASSWORD_ENCRYPTED`) and the
// seed decrypts it with `SETTINGS_ENCRYPTION_KEY` before hashing it with bcrypt.
//
// The payload format and the key derivation are identical to `lib/crypto.ts`
// (`iv:tag:ciphertext`, base64, key = SHA-256 of SETTINGS_ENCRYPTION_KEY), so
// the same key protects the settings and the admin credential.
'use strict';

const { createCipheriv, createDecipheriv, createHash, randomBytes } = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/**
 * Derives the 32-byte AES key from SETTINGS_ENCRYPTION_KEY.
 * There is no fallback key: without the setting the credential cannot be
 * encrypted or decrypted at all.
 */
function encryptionKey() {
  const raw = process.env.SETTINGS_ENCRYPTION_KEY || '';
  if (!raw.trim()) {
    throw new Error(
      'SETTINGS_ENCRYPTION_KEY is not configured; the super-admin password cannot be encrypted or decrypted.',
    );
  }
  return createHash('sha256').update(raw).digest();
}

/** Encrypts a secret into the `iv:tag:ciphertext` payload format. */
function encryptSecret(plainText) {
  if (typeof plainText !== 'string' || plainText.length === 0) {
    throw new Error('The value to encrypt must be a non-empty string.');
  }
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(':');
}

/** Decrypts an `iv:tag:ciphertext` payload. */
function decryptSecret(payload) {
  const parts = String(payload || '').trim().split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encryption payload format (expected iv:tag:ciphertext).');
  }
  const [ivB64, tagB64, encB64] = parts;
  if (!ivB64 || !tagB64 || !encB64) {
    throw new Error('Invalid encryption payload format (expected iv:tag:ciphertext).');
  }
  const decipher = createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(encB64, 'base64')), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Resolves the super-admin password from the environment.
 *
 * `SUPER_ADMIN_PASSWORD_ENCRYPTED` is the current form. `SUPER_ADMIN_PASSWORD`
 * (plain text) is only accepted for an `.env` written by an older installer and
 * is reported as `plain`, so the caller can warn that it must be rotated.
 *
 * @returns {{password: string, source: 'SUPER_ADMIN_PASSWORD_ENCRYPTED'|'SUPER_ADMIN_PASSWORD'|'none'}}
 */
function resolveSuperAdminPassword() {
  const encrypted = (process.env.SUPER_ADMIN_PASSWORD_ENCRYPTED || '').trim();
  if (encrypted) {
    try {
      return { password: decryptSecret(encrypted), source: 'SUPER_ADMIN_PASSWORD_ENCRYPTED' };
    } catch (error) {
      throw new Error(`SUPER_ADMIN_PASSWORD_ENCRYPTED could not be decrypted: ${error.message}`);
    }
  }

  const plain = process.env.SUPER_ADMIN_PASSWORD || '';
  if (plain.length > 0) {
    return { password: plain, source: 'SUPER_ADMIN_PASSWORD' };
  }

  return { password: '', source: 'none' };
}

module.exports = { encryptSecret, decryptSecret, resolveSuperAdminPassword };
