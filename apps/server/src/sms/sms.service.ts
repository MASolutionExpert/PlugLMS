import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConsoleSmsProvider } from './console.provider';
import { KavenegarProvider } from './kavenegar.provider';
import { SmsProvider, SmsSendResult } from './sms-provider.interface';

/**
 * سرویس پیامک — درایور واقعی بر اساس تنظیمات فعال (Kavenegar یا کنسول).
 * provider فعال و کلیدها از Settings خوانده می‌شوند (با فال‌بک به متغیرهای محیطی).
 */
@Injectable()
export class SmsService implements OnModuleInit {
  private readonly logger = new Logger(SmsService.name);
  private provider: SmsProvider = new ConsoleSmsProvider();

  onModuleInit() {
    // درایور پیش‌فرض هنگام راه‌اندازی بر اساس متغیر محیطی (تنظیمات پنل بعداً override می‌کند)
    const envProvider = (process.env.SMS_PROVIDER || 'console').toLowerCase();
    this.provider = this.buildProvider(envProvider);
  }

  /** ساخت درایور بر اساس نام و کلیدهای داده‌شده (از پنل یا محیط) */
  buildProvider(providerName: string): SmsProvider {
    if (providerName === 'kavenegar') {
      const key = process.env.KAVENEGAR_API_KEY || '';
      const sender = process.env.KAVENEGAR_SENDER || '';
      if (!key) {
        this.logger.warn('کلید کاوه‌نگار تنظیم نشده؛ به درایور کنسول فال‌بک می‌شود.');
        return new ConsoleSmsProvider();
      }
      try {
        return new KavenegarProvider(key, sender);
      } catch (e) {
        this.logger.warn(`ساخت درایور کاوه‌نگار ناموفق: ${String(e)}؛ کنسول استفاده می‌شود.`);
        return new ConsoleSmsProvider();
      }
    }
    return new ConsoleSmsProvider();
  }

  /** بازتنظیم درایور از پنل سوپر ادمین */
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
