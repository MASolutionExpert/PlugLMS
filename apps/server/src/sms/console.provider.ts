import { Injectable, Logger } from '@nestjs/common';
import { SmsProvider, SmsSendResult } from './sms-provider.interface';

/**
 * Console SMS driver — for the development environment.
 * The OTP code is printed to the server log; no real SMS is sent.
 */
@Injectable()
export class ConsoleSmsProvider implements SmsProvider {
  private readonly logger = new Logger('SMS[console]');

  async sendOtp(phone: string, code: string): Promise<SmsSendResult> {
    this.logger.log(`📲 کد تأیید برای ${phone}: ${code}`);
    return { success: true, messageId: 'console' };
  }

  async send(phone: string, text: string): Promise<SmsSendResult> {
    this.logger.log(`📲 پیام به ${phone}: ${text}`);
    return { success: true, messageId: 'console' };
  }
}
