import { prisma } from './prisma';
import { decryptSecret, encryptSecret } from './crypto';
import { configureSms } from './sms';
import { configurePlugnmeet } from './plugnmeet';
import { parseSmsProviderName, type SmsProviderName } from './sms-config';

export type { SmsProviderName };

/**
 * System settings (super admin panel). Sensitive values are stored encrypted with AES-256-GCM and
 * are never returned by the API (only a "configured" flag). Environment variables act as fallback
 * so a fresh install boots with the values from .env.
 */

export const SETTING_KEYS = {
  smsProvider: 'sms.provider',
  smsApiKey: 'sms.kavenegar.apiKey',
  smsSender: 'sms.kavenegar.sender',
  plugnmeetBaseUrl: 'plugnmeet.baseUrl',
  plugnmeetApiKey: 'plugnmeet.apiKey',
  plugnmeetApiSecret: 'plugnmeet.apiSecret',
} as const;

const SECRET_KEYS = new Set<string>([SETTING_KEYS.smsApiKey, SETTING_KEYS.plugnmeetApiKey, SETTING_KEYS.plugnmeetApiSecret]);

export interface SmsSettings {
  provider: SmsProviderName;
  apiKey: string;
  sender: string;
}

export interface PlugnmeetSettings {
  baseUrl: string;
  apiKey: string;
  apiSecret: string;
}

export interface MaskedSettings {
  sms: { provider: SmsProviderName; sender: string; apiKeyConfigured: boolean };
  plugnmeet: { baseUrl: string; apiKeyConfigured: boolean; apiSecretConfigured: boolean };
}

/**
 * The decrypted settings are cached in memory for a short while.
 *
 * Every request that talks to an external service loads the settings, decrypts the secrets and
 * then hands them to the SMS / PlugNmeet clients. Without a cache each request paid for a full
 * table read plus an AES-256-GCM decryption per secret; the cache keeps that cost off the hot
 * path. The window is short (a minute) so a settings change made in the panel is picked up
 * quickly, and an explicit invalidation is issued as soon as a value is written.
 */
const SETTINGS_CACHE_TTL_MS = 60_000;

let cachedSettings: Map<string, string> | null = null;
let cachedAt = 0;
let inFlightLoad: Promise<Map<string, string>> | null = null;

/** Raised when a stored secret cannot be decrypted with the configured encryption key. */
export class SettingsDecryptionError extends Error {
  constructor(readonly key: string) {
    super(`Stored setting "${key}" could not be decrypted with the configured SETTINGS_ENCRYPTION_KEY.`);
    this.name = 'SettingsDecryptionError';
  }
}

/**
 * Drop the cached settings.
 *
 * Called after every write so a change made in the super-admin panel takes effect immediately
 * instead of after the cache window.
 */
export function invalidateSettingsCache(): void {
  cachedSettings = null;
  cachedAt = 0;
  inFlightLoad = null;
}

async function loadSettings(): Promise<Map<string, string>> {
  const rows = await prisma.setting.findMany();
  const map = new Map<string, string>();
  for (const row of rows) {
    if (SECRET_KEYS.has(row.key)) {
      try {
        map.set(row.key, decryptSecret(row.value));
      } catch {
        // A secret encrypted with a different SETTINGS_ENCRYPTION_KEY cannot be used. Treating it
        // as unset would silently send messages with the environment fallback (or no credentials
        // at all), so the failure is surfaced instead of being swallowed.
        throw new SettingsDecryptionError(row.key);
      }
    } else {
      map.set(row.key, row.value);
    }
  }
  return map;
}

/**
 * The stored settings, decrypted.
 *
 * A value that cannot be decrypted raises an error rather than being silently ignored: a
 * half-readable configuration must not degrade into an apparently working one.
 */
export async function readSettings(): Promise<Map<string, string>> {
  if (cachedSettings && Date.now() - cachedAt < SETTINGS_CACHE_TTL_MS) {
    return cachedSettings;
  }
  if (inFlightLoad) return inFlightLoad;

  inFlightLoad = loadSettings()
    .then((map) => {
      cachedSettings = map;
      cachedAt = Date.now();
      return map;
    })
    .finally(() => {
      inFlightLoad = null;
    });

  return inFlightLoad;
}

async function writeSetting(key: string, value: string, isSecret = false): Promise<void> {
  const stored = isSecret ? encryptSecret(value) : value;
  await prisma.setting.upsert({
    where: { key },
    update: { value: stored, isSecret },
    create: { key, value: stored, isSecret },
  });
}

export async function getSmsSettings(): Promise<SmsSettings> {
  const map = await readSettings();
  // The panel value wins; the environment is the fallback. An unknown name is an error
  // instead of a silent fallback to another driver.
  const raw = (map.get(SETTING_KEYS.smsProvider) ?? process.env.SMS_PROVIDER ?? '').trim();
  const provider = raw ? parseSmsProviderName(raw) : 'console';
  return {
    provider,
    apiKey: map.get(SETTING_KEYS.smsApiKey) || process.env.KAVENEGAR_API_KEY || '',
    sender: map.get(SETTING_KEYS.smsSender) || process.env.KAVENEGAR_SENDER || '',
  };
}

export async function getPlugnmeetSettings(): Promise<PlugnmeetSettings> {
  const map = await readSettings();
  return {
    baseUrl: (map.get(SETTING_KEYS.plugnmeetBaseUrl) || process.env.PLUGNMEET_BASE_URL || '').trim(),
    apiKey: map.get(SETTING_KEYS.plugnmeetApiKey) || process.env.PLUGNMEET_API_KEY || '',
    apiSecret: map.get(SETTING_KEYS.plugnmeetApiSecret) || process.env.PLUGNMEET_API_SECRET || '',
  };
}

export async function getMaskedSettings(): Promise<MaskedSettings> {
  const [sms, plugnmeet] = await Promise.all([getSmsSettings(), getPlugnmeetSettings()]);
  return {
    sms: { provider: sms.provider, sender: sms.sender, apiKeyConfigured: !!sms.apiKey },
    plugnmeet: {
      baseUrl: plugnmeet.baseUrl,
      apiKeyConfigured: !!plugnmeet.apiKey,
      apiSecretConfigured: !!plugnmeet.apiSecret,
    },
  };
}

/**
 * Persist SMS settings. An empty apiKey keeps the stored value, so the super admin can change the
 * sender without re-entering the secret.
 */
export async function saveSmsSettings(input: { provider: SmsProviderName; apiKey?: string; sender?: string }): Promise<void> {
  await writeSetting(SETTING_KEYS.smsProvider, input.provider);
  if (input.apiKey) await writeSetting(SETTING_KEYS.smsApiKey, input.apiKey, true);
  if (input.sender !== undefined) await writeSetting(SETTING_KEYS.smsSender, input.sender);
  invalidateSettingsCache();
}

/** Persist PlugNmeet settings; empty key/secret keep the stored value. */
export async function savePlugnmeetSettings(input: {
  baseUrl?: string;
  apiKey?: string;
  apiSecret?: string;
}): Promise<void> {
  if (input.baseUrl !== undefined) await writeSetting(SETTING_KEYS.plugnmeetBaseUrl, input.baseUrl);
  if (input.apiKey) await writeSetting(SETTING_KEYS.plugnmeetApiKey, input.apiKey, true);
  if (input.apiSecret) await writeSetting(SETTING_KEYS.plugnmeetApiSecret, input.apiSecret, true);
  invalidateSettingsCache();
}

/**
 * Load the stored settings and configure the runtime clients (SMS driver, PlugNmeet client).
 * Called by every route that talks to an external service, so a settings change applies
 * immediately without a restart.
 */
export async function applyRuntimeSettings(): Promise<{ sms: SmsSettings; plugnmeet: PlugnmeetSettings }> {
  const [sms, plugnmeet] = await Promise.all([getSmsSettings(), getPlugnmeetSettings()]);
  // The webinar client is configured first: a broken SMS configuration must not take the
  // PlugNmeet client down with it.
  configurePlugnmeet(plugnmeet);
  configureSms(sms);
  return { sms, plugnmeet };
}
