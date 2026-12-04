import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { SmsProvider, SmsSendResult } from './sms-provider.interface';

/**
 * Kavenegar SMS driver — sends real OTP messages through the official REST API.
 * Docs: https://kavenegar.com/rest.html
 */
@Injectable()
export class KavenegarProvider implements SmsProvider {
  private readonly logger = new Logger('SMS[kavenegar]');

  constructor(
    private readonly apiKey: string,
    private readonly sender: string,
  ) {
    if (!apiKey) throw new Error('کلید API کاوه‌نگار تنظیم نشده است');
  }

  async sendOtp(phone: string, code: string): Promise<SmsSendResult> {
    const text = `کد تأیید ورود به سامانه آموزش: ${code}`;
    return this.send(phone, text);
  }

  async send(phone: string, text: string): Promise<SmsSendResult> {
    try {
      const params: Record<string, string> = { receptor: phone, message: text };
      if (this.sender) params.sender = this.sender;
      const url = `https://api.kavenegar.com/v1/${this.apiKey}/sms/send.json`;
      const res = await axios.get(url, { params, timeout: 15000 });
      const entries = res.data?.return?.message?.[0];
      return { success: true, messageId: String(entries ?? 'unknown') };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      this.logger.error(`Failed to send SMS to ${phone}: ${msg}`);
      return { success: false, error: msg };
    }
  }
}
