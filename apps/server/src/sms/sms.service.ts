import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConsoleSmsProvider } from './console.provider';
import { KavenegarProvider } from './kavenegar.provider';
import { SmsProvider, SmsSendResult } from './sms-provider.interface';

/**
 * SMS service — real driver selected by the active settings (Kavenegar or console).
 * The active provider and keys are read from Settings (with fallback to environment variables).
 */
@Injectable()
export class SmsService implements OnModuleInit {
  private readonly logger = new Logger(SmsService.name);
  private provider: SmsProvider = new ConsoleSmsProvider();

  onModuleInit() {
    // Default driver chosen at startup from the env var (panel settings override it later)
    const envProvider = (process.env.SMS_PROVIDER || 'console').toLowerCase();
    this.provider = this.buildProvider(envProvider);
  }

  /** Build a driver from a name and the given keys (from panel or environment) */
  buildProvider(providerName: string): SmsProvider {
    if (providerName === 'kavenegar') {
      const key = process.env.KAVENEGAR_API_KEY || '';
      const sender = process.env.KAVENEGAR_SENDER || '';
      if (!key) {
        this.logger.warn('Kavenegar API key is not set; falling back to the console driver.');
        return new ConsoleSmsProvider();
      }
      try {
        return new KavenegarProvider(key, sender);
      } catch (e) {
        this.logger.warn(`Failed to build the Kavenegar driver: ${String(e)}; using the console driver.`);
        return new ConsoleSmsProvider();
      }
    }
    return new ConsoleSmsProvider();
  }

  /** Re-select the driver from the super admin panel */
  setProvider(providerName: string) {
    this.provider = this.buildProvider(providerName);
  }

  sendOtp(phone: string, code: string): Promise<SmsSendResult> {
    return this.provider.sendOtp(phone, code);
  }

  send(phone: string, text: string): Promise<SmsSendResult> {
    return this.provider.send(phone, text);
  }
}
