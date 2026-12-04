import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import { createHmac } from 'crypto';

export interface PlugnmeetConfig {
  baseUrl: string;
  apiKey: string;
  apiSecret: string;
}

export interface PlugnmeetResponse {
  status: boolean | string; // بسته به نسخه سرور ممکن است boolean یا رشته باشد
  msg: string;
  token?: string; // در پاسخ getJoinToken
  [key: string]: unknown;
}

/**
 * کلاینت PlugNmeet — اتصال سرور-به-سرور طبق اسناد رسمی.
 * هر درخواست باید شامل هدرهای API-KEY و HASH-SIGNATURE باشد که هش HMAC-SHA256
 * از بدنه خام JSON با کلید Secret است.
 */
@Injectable()
export class PlugnmeetClient {
  private readonly logger = new Logger(PlugnmeetClient.name);
  private http: AxiosInstance | null = null;
  private apiKey = '';
  private apiSecret = '';

  configure(config: PlugnmeetConfig) {
    this.apiKey = config.apiKey;
    this.apiSecret = config.apiSecret;
    this.http = axios.create({
      baseURL: config.baseUrl.replace(/\/+$/, ''),
      headers: { 'Content-Type': 'application/json' },
      timeout: 15000,
    });
  }

  isConfigured(): boolean {
    return this.http !== null;
  }

  /** امضای درخواست: HMAC-SHA256 از بدنه خام با کلید Secret → هگز */
  sign(body: unknown, apiSecret: string = this.apiSecret): string {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    return createHmac('sha256', apiSecret).update(raw).digest('hex');
  }

  /** ارسال درخواست POST به اندپوینت‌های PlugNmeet با هدرهای احراز */
  async post<T = PlugnmeetResponse>(path: string, body: Record<string, unknown>): Promise<T> {
    if (!this.http) throw new Error('اتصال PlugNmeet پیکربندی نشده است');
    const signature = this.sign(body);
    const res = await this.http.post<T>(path, body, {
      headers: {
        'API-KEY': this.apiKey,
        'HASH-SIGNATURE': signature,
      },
    });
    return res.data;
  }
}
