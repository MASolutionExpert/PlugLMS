import type { SmsProvider, SmsSendResult } from './sms-provider';
import { ConsoleSmsProvider, KavenegarProvider } from './sms-providers';
import type { SmsSettings } from './settings';

/**
 * SMS service. The driver is selected from the stored settings (super admin panel) with the
 * environment as fallback; `applyRuntimeSettings()` calls `configureSms` before each send.
 */
let provider: SmsProvider = new ConsoleSmsProvider();

export function configureSms(settings: SmsSettings): void {
  if (settings.provider === 'kavenegar' && settings.apiKey) {
    provider = new KavenegarProvider(settings.apiKey, settings.sender);
    return;
  }
  provider = new ConsoleSmsProvider();
}

export function sendOtp(phone: string, code: string): Promise<SmsSendResult> {
  return provider.sendOtp(phone, code);
}

export function sendSms(phone: string, text: string): Promise<SmsSendResult> {
  return provider.send(phone, text);
}
