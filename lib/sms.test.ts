/**
 * The SMS driver selection is a security boundary: the console driver writes the one-time code
 * to the server log. It may therefore never be selected silently — an unusable configuration is
 * an error, and on a production server the console driver needs an explicit opt-in.
 */

jest.mock('axios', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

import axios from 'axios';
import { configureSms, sendOtp, sendSms } from './sms';
import {
  assertSmsEnvironmentConfigured,
  consoleSmsAllowed,
  parseSmsProviderName,
  SmsProviderConfigError,
} from './sms-config';

const mockGet = axios.get as unknown as jest.Mock;
const originalEnv = { ...process.env };

function setEnv(values: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

let logSpy: jest.SpyInstance;
let warnSpy: jest.SpyInstance;

beforeEach(() => {
  process.env = { ...originalEnv };
  mockGet.mockReset();
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  logSpy.mockRestore();
  warnSpy.mockRestore();
});

afterAll(() => {
  process.env = originalEnv;
});

describe('the console SMS driver', () => {
  it('is refused on a production server without the explicit opt-in', () => {
    setEnv({ NODE_ENV: 'production', ALLOW_CONSOLE_SMS: undefined });

    expect(() => configureSms({ provider: 'console', apiKey: '', sender: '' })).toThrow(
      SmsProviderConfigError,
    );
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('is refused on a production server when the opt-in is disabled', () => {
    setEnv({ NODE_ENV: 'production', ALLOW_CONSOLE_SMS: 'false' });

    expect(() => configureSms({ provider: 'console', apiKey: '', sender: '' })).toThrow(
      SmsProviderConfigError,
    );
  });

  it('is accepted on a production server with the explicit opt-in', async () => {
    setEnv({ NODE_ENV: 'production', ALLOW_CONSOLE_SMS: 'true' });

    configureSms({ provider: 'console', apiKey: '', sender: '' });
    const result = await sendOtp('09120000000', '123456');

    expect(result.success).toBe(true);
    expect(logSpy).toHaveBeenCalledWith('[SMS:console] OTP for 09120000000: 123456');
    // The operator is told once that the codes end up in the server log.
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('prints the code in development', async () => {
    setEnv({ NODE_ENV: 'development', ALLOW_CONSOLE_SMS: undefined });

    configureSms({ provider: 'console', apiKey: '', sender: '' });
    const result = await sendOtp('09120000000', '654321');

    expect(result.success).toBe(true);
    expect(logSpy).toHaveBeenCalledWith('[SMS:console] OTP for 09120000000: 654321');
    expect(warnSpy).not.toHaveBeenCalled();
  });
});

describe('the Kavenegar driver', () => {
  it('is an error without an API key, never a fallback to the console', async () => {
    setEnv({ NODE_ENV: 'production', ALLOW_CONSOLE_SMS: undefined });

    expect(() => configureSms({ provider: 'kavenegar', apiKey: '', sender: '100100' })).toThrow(
      SmsProviderConfigError,
    );
    expect(() => sendSms('09120000000', 'test')).toThrow(SmsProviderConfigError);
    expect(logSpy).not.toHaveBeenCalled();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('sends through the provider when the API key is set', async () => {
    setEnv({ NODE_ENV: 'production', ALLOW_CONSOLE_SMS: undefined });
    mockGet.mockResolvedValue({ data: { return: { message: [{ id: 42 }] } } });

    configureSms({ provider: 'kavenegar', apiKey: 'key-123', sender: '100100' });
    const result = await sendOtp('09120000000', '123456');

    expect(result.success).toBe(true);
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(String(mockGet.mock.calls[0][0])).toContain('/v1/key-123/sms/send.json');
    expect(logSpy).not.toHaveBeenCalled();
  });
});

describe('the provider name', () => {
  it('is parsed strictly', () => {
    expect(parseSmsProviderName('kavenegar')).toBe('kavenegar');
    expect(parseSmsProviderName('  CONSOLE ')).toBe('console');
    expect(() => parseSmsProviderName('twilio')).toThrow(SmsProviderConfigError);
    expect(() => parseSmsProviderName('')).toThrow(SmsProviderConfigError);
  });

  it('refuses an unusable console opt-in', () => {
    setEnv({ NODE_ENV: 'production', ALLOW_CONSOLE_SMS: 'yes' });
    expect(() => consoleSmsAllowed()).toThrow(SmsProviderConfigError);
  });

  it('allows the console driver outside production', () => {
    setEnv({ NODE_ENV: 'development', ALLOW_CONSOLE_SMS: undefined });
    expect(consoleSmsAllowed()).toBe(true);
  });
});

describe('the startup assertion', () => {
  it('refuses the console provider on a production server', () => {
    setEnv({ NODE_ENV: 'production', SMS_PROVIDER: 'console', ALLOW_CONSOLE_SMS: undefined });
    expect(() => assertSmsEnvironmentConfigured()).toThrow(SmsProviderConfigError);
  });

  it('refuses an unknown provider name', () => {
    setEnv({ NODE_ENV: 'production', SMS_PROVIDER: 'twilio', ALLOW_CONSOLE_SMS: 'false' });
    expect(() => assertSmsEnvironmentConfigured()).toThrow(SmsProviderConfigError);
  });

  it('accepts an empty provider: the panel may configure it', () => {
    setEnv({ NODE_ENV: 'production', SMS_PROVIDER: '', ALLOW_CONSOLE_SMS: 'false' });
    expect(() => assertSmsEnvironmentConfigured()).not.toThrow();
  });
});
