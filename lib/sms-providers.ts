import axios from 'axios';
import { SmsProvider, SmsSendResult } from './sms-provider';

/**
 * Console SMS driver — for the development environment.
 * The OTP code is printed to the server log; no real SMS is sent.
 */
export class ConsoleSmsProvider implements SmsProvider {
  async sendOtp(phone: string, code: string): Promise<SmsSendResult> {
    console.log(`[SMS:console] OTP for ${phone}: ${code}`);
    return { success: true, messageId: 'console' };
  }

  async send(phone: string, text: string): Promise<SmsSendResult> {
    console.log(`[SMS:console] Message to ${phone}: ${text}`);
    return { success: true, messageId: 'console' };
  }
}

/**
 * Kavenegar SMS driver — sends real SMS through the official REST API.
 * Docs: https://kavenegar.com/rest.html
 */
export class KavenegarProvider implements SmsProvider {
  constructor(
    private readonly apiKey: string,
    private readonly sender: string,
  ) {
    if (!apiKey) throw new Error('Kavenegar API key is not set');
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
      console.error(`[SMS:kavenegar] Failed to send SMS to ${phone}: ${msg}`);
      return { success: false, error: msg };
    }
  }
}
