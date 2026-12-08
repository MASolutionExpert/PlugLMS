/**
 * The decrypted settings are cached in memory, so the cache itself is part of the behaviour of the
 * system: a stale value must never be served after a write, and a secret that cannot be decrypted
 * must fail loudly instead of degrading into an apparently working configuration.
 */

jest.mock('./prisma', () => ({
  prisma: {
    setting: { findMany: jest.fn(), upsert: jest.fn() },
  },
}));

jest.mock('./crypto', () => ({
  decryptSecret: jest.fn((value: string) => `decrypted:${value}`),
  encryptSecret: jest.fn((value: string) => `encrypted:${value}`),
}));

jest.mock('./sms', () => ({ configureSms: jest.fn() }));
jest.mock('./plugnmeet', () => ({ configurePlugnmeet: jest.fn() }));

import { prisma } from './prisma';
import { decryptSecret } from './crypto';
import {
  SETTING_KEYS,
  SettingsDecryptionError,
  getMaskedSettings,
  getSmsSettings,
  invalidateSettingsCache,
  readSettings,
  saveSmsSettings,
} from './settings';
import { SmsProviderConfigError } from './sms-config';

const mockFindMany = prisma.setting.findMany as unknown as jest.Mock;
const mockUpsert = prisma.setting.upsert as unknown as jest.Mock;
const mockDecrypt = decryptSecret as unknown as jest.Mock;

beforeEach(() => {
  invalidateSettingsCache();
  mockFindMany.mockReset();
  mockUpsert.mockReset();
  mockDecrypt.mockReset();
  mockDecrypt.mockImplementation((value: string) => `decrypted:${value}`);
  mockUpsert.mockResolvedValue({});
});

describe('the settings cache', () => {
  it('reads the table once for several reads', async () => {
    mockFindMany.mockResolvedValue([{ key: SETTING_KEYS.smsSender, value: '100100' }]);

    const first = await readSettings();
    const second = await readSettings();

    expect(mockFindMany).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    expect(second.get(SETTING_KEYS.smsSender)).toBe('100100');
  });

  it('shares one load between concurrent readers', async () => {
    mockFindMany.mockResolvedValue([]);

    await Promise.all([readSettings(), readSettings(), readSettings()]);

    expect(mockFindMany).toHaveBeenCalledTimes(1);
  });

  it('drops the cache after a settings write', async () => {
    mockFindMany.mockResolvedValue([]);

    await readSettings();
    await saveSmsSettings({ provider: 'console', sender: '200200' });

    expect(mockUpsert).toHaveBeenCalledTimes(2);

    await readSettings();
    expect(mockFindMany).toHaveBeenCalledTimes(2);
  });

  it('fails closed when a stored secret cannot be decrypted', async () => {
    mockFindMany.mockResolvedValue([{ key: SETTING_KEYS.smsApiKey, value: 'cipher-text' }]);
    mockDecrypt.mockImplementation(() => {
      throw new Error('the encryption key does not match');
    });

    await expect(readSettings()).rejects.toBeInstanceOf(SettingsDecryptionError);
    // A failed load is never cached: the next read tries again.
    await expect(readSettings()).rejects.toBeInstanceOf(SettingsDecryptionError);
    expect(mockFindMany).toHaveBeenCalledTimes(2);
  });

  it('never returns a stored secret to the API', async () => {
    mockFindMany.mockResolvedValue([
      { key: SETTING_KEYS.smsApiKey, value: 'cipher-text' },
      { key: SETTING_KEYS.plugnmeetApiKey, value: 'cipher-text' },
      { key: SETTING_KEYS.plugnmeetApiSecret, value: 'cipher-text' },
    ]);

    const masked = await getMaskedSettings();

    expect(masked.sms.apiKeyConfigured).toBe(true);
    expect(masked.plugnmeet.apiKeyConfigured).toBe(true);
    expect(masked.plugnmeet.apiSecretConfigured).toBe(true);
    expect(JSON.stringify(masked)).not.toContain('decrypted:cipher-text');
  });

  it('rejects an unknown provider name instead of falling back to another driver', async () => {
    mockFindMany.mockResolvedValue([{ key: SETTING_KEYS.smsProvider, value: 'twilio' }]);

    await expect(getSmsSettings()).rejects.toBeInstanceOf(SmsProviderConfigError);
  });

  it('uses the environment only as a fallback', async () => {
    mockFindMany.mockResolvedValue([]);
    const previous = process.env.SMS_PROVIDER;

    process.env.SMS_PROVIDER = 'kavenegar';
    expect((await getSmsSettings()).provider).toBe('kavenegar');

    delete process.env.SMS_PROVIDER;
    expect((await getSmsSettings()).provider).toBe('console');

    if (previous === undefined) delete process.env.SMS_PROVIDER;
    else process.env.SMS_PROVIDER = previous;
  });
});
