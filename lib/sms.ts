import type { SmsProvider, SmsSendResult } from './sms-provider';
import { ConsoleSmsProvider, KavenegarProvider } from './sms-providers';
import {
  assertConsoleSmsAllowed,
  parseSmsProviderName,
  SmsProviderConfigError,
} from './sms-config';
import type { SmsSettings } from './settings';

/**
 * SMS service. The driver is selected from the stored settings (super admin panel) with the
 * environment as fallback; `applyRuntimeSettings()` calls `configureSms` before each send.
 *
 * There is no default driver: an unconfigured or unusable configuration is an error, never a
 * silent fallback to the console driver.
 */
let provider: SmsProvider | null = null;

export function configureSms(settings: SmsSettings): void {
  // A failed configuration leaves no driver behind: the next send must fail loudly too.
  provider = null;
  const name = parseSmsProviderName(settings.provider);
  if (name === 'kavenegar') {
    const apiKey = settings.apiKey.trim();
    if (!apiKey) {
      throw new SmsProviderConfigError('Kavenegar is selected but no API key is configured.');
    }
    provider = new KavenegarProvider(apiKey, settings.sender.trim());
    return;
  }
  assertConsoleSmsAllowed();
  provider = new ConsoleSmsProvider();
}

export function sendOtp(phone: string, code: string): Promise<SmsSendResult> {
  return currentProvider().sendOtp(phone, code);
}

export function sendSms(phone: string, text: string): Promise<SmsSendResult> {
  return currentProvider().send(phone, text);
}

function currentProvider(): SmsProvider {
  if (!provider) {
    throw new SmsProviderConfigError('The SMS provider is not configured.');
  }
  return provider;
}
