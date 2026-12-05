import { prisma } from './prisma';
import { decryptSecret, encryptSecret } from './crypto';
import { configureSms } from './sms';
import { configurePlugnmeet } from './plugnmeet';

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

export type SmsProviderName = 'console' | 'kavenegar';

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

async function readSettings(): Promise<Map<string, string>> {
  const rows = await prisma.setting.findMany();
  const map = new Map<string, string>();
  for (const row of rows) {
    if (SECRET_KEYS.has(row.key)) {
      try {
        map.set(row.key, decryptSecret(row.value));
      } catch {
        // A value encrypted with a different SETTINGS_ENCRYPTION_KEY cannot be used; treat it as unset.
        console.warn(`[settings] Could not decrypt "${row.key}"; ignoring it.`);
      }
    } else {
      map.set(row.key, row.value);
    }
  }
  return map;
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
  const provider = (map.get(SETTING_KEYS.smsProvider) || process.env.SMS_PROVIDER || 'console').toLowerCase();
  return {
    provider: provider === 'kavenegar' ? 'kavenegar' : 'console',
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
}

/**
 * Load the stored settings and configure the runtime clients (SMS driver, PlugNmeet client).
 * Called by every route that talks to an external service, so a settings change applies
 * immediately without a restart.
 */
export async function applyRuntimeSettings(): Promise<{ sms: SmsSettings; plugnmeet: PlugnmeetSettings }> {
  const [sms, plugnmeet] = await Promise.all([getSmsSettings(), getPlugnmeetSettings()]);
  configureSms(sms);
  configurePlugnmeet(plugnmeet);
  return { sms, plugnmeet };
}
