import { SmsProvider, SmsSendResult } from './sms-provider';
import { ConsoleSmsProvider, KavenegarProvider } from './sms-providers';

/**
 * SMS service — the real driver is selected from the active settings
 * (Kavenegar or console). Keys fall back to environment variables.
 */
let provider: SmsProvider = new ConsoleSmsProvider();

function buildProvider(providerName: string): SmsProvider {
  const name = (providerName || 'console').toLowerCase();
  if (name === 'kavenegar') {
    const key = process.env.KAVENEGAR_API_KEY || '';
    const sender = process.env.KAVENEGAR_SENDER || '';
    if (!key) {
      console.warn('[sms] Kavenegar API key is not set; using the console driver.');
      return new ConsoleSmsProvider();
    }
    try {
      return new KavenegarProvider(key, sender);
    } catch (e) {
      console.warn(`[sms] Failed to build the Kavenegar driver: ${String(e)}; using the console driver.`);
      return new ConsoleSmsProvider();
    }
  }
  return new ConsoleSmsProvider();
}

/** Initialize the driver at server startup from the configured env provider. */
export function initSms(): void {
  provider = buildProvider(process.env.SMS_PROVIDER || 'console');
}

/** Re-select the driver from the super-admin panel (settings). */
export function setSmsProvider(providerName: string): void {
  provider = buildProvider(providerName);
}

export function sendOtp(phone: string, code: string): Promise<SmsSendResult> {
  return provider.sendOtp(phone, code);
}

export function sendSms(phone: string, text: string): Promise<SmsSendResult> {
  return provider.send(phone, text);
}

// Select the default driver as soon as the module is imported server-side.
initSms();
