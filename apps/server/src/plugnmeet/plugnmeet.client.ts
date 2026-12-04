import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import { createHmac } from 'crypto';

export interface PlugnmeetConfig {
  baseUrl: string;
  apiKey: string;
  apiSecret: string;
}

export interface PlugnmeetResponse {
  status: boolean | string; // may be boolean or a string depending on the server version
  msg: string;
  token?: string; // present in the getJoinToken response
  [key: string]: unknown;
}

/**
 * PlugNmeet client — server-to-server connection per the official docs.
 * Every request must carry the API-KEY and HASH-SIGNATURE headers, where HASH-SIGNATURE is the
 * HMAC-SHA256 of the raw JSON body keyed with the Secret.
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

  /** Request signature: HMAC-SHA256 of the raw body keyed with the Secret → hex */
  sign(body: unknown, apiSecret: string = this.apiSecret): string {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    return createHmac('sha256', apiSecret).update(raw).digest('hex');
  }

  /** Send a POST request to a PlugNmeet endpoint with the auth headers */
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
