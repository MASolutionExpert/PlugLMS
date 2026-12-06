import axios, { AxiosInstance } from 'axios';
import jwt from 'jsonwebtoken';
import { createHash, createHmac, timingSafeEqual } from 'crypto';

export interface PlugnmeetConfig {
  baseUrl: string;
  apiKey: string;
  apiSecret: string;
}

export interface PlugnmeetResponse {
  status: boolean | string; // the server returns a boolean, older versions a string
  msg: string;
  token?: string;
  [key: string]: unknown;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
}

function isOk(status: PlugnmeetResponse['status']): boolean {
  return status === true || status === 'true';
}

function describeError(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const status = err.response?.status;
    const body = err.response?.data as { msg?: string } | undefined;
    if (status === 401 || status === 403) {
      return `کلید یا Secret نامعتبر است (HTTP ${status})`;
    }
    if (status) {
      return `سرور PlugNmeet خطا برگرداند (HTTP ${status})${body?.msg ? `: ${body.msg}` : ''}`;
    }
    return `اتصال به سرور PlugNmeet برقرار نشد: ${err.message}`;
  }
  return err instanceof Error ? err.message : 'خطای ناشناخته در ارتباط با PlugNmeet';
}

/**
 * PlugNmeet client (server-to-server), following the official API:
 *   base path   <server>/auth
 *   headers     API-KEY + HASH-SIGNATURE (HMAC-SHA256 of the raw JSON body, hex, keyed by Secret)
 *   join URL    <server>?access_token=<token>
 */
export class PlugnmeetClient {
  private http: AxiosInstance | null = null;
  private apiKey = '';
  private apiSecret = '';
  private serverUrl = '';

  configure(config: PlugnmeetConfig): void {
    const baseUrl = (config.baseUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl || !config.apiKey || !config.apiSecret) {
      this.http = null;
      this.apiKey = '';
      this.apiSecret = '';
      this.serverUrl = '';
      return;
    }
    this.serverUrl = baseUrl;
    this.apiKey = config.apiKey;
    this.apiSecret = config.apiSecret;
    this.http = axios.create({
      baseURL: `${baseUrl}/auth`,
      headers: { 'Content-Type': 'application/json' },
      timeout: 15000,
    });
  }

  isConfigured(): boolean {
    return this.http !== null;
  }

  get serverBaseUrl(): string {
    return this.serverUrl;
  }

  /** Request signature: HMAC-SHA256 of the raw body keyed with the Secret → hex */
  sign(body: unknown, apiSecret: string = this.apiSecret): string {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    return createHmac('sha256', apiSecret).update(raw).digest('hex');
  }

  private async post<T = PlugnmeetResponse>(path: string, body: Record<string, unknown>): Promise<T> {
    if (!this.http) throw new Error('اتصال PlugNmeet پیکربندی نشده است');
    // Sign exactly the bytes that are sent, so the server recomputes the same hash.
    const raw = JSON.stringify(body);
    const res = await this.http.post<T>(path, raw, {
      headers: {
        'Content-Type': 'application/json',
        'API-KEY': this.apiKey,
        'HASH-SIGNATURE': this.sign(raw, this.apiSecret),
      },
    });
    return res.data;
  }

  /** Real credential check: an authenticated response proves the key/secret pair is accepted. */
  async testConnection(): Promise<ConnectionTestResult> {
    if (!this.http) {
      return { ok: false, message: 'آدرس سرور و کلیدهای PlugNmeet پیکربندی نشده‌اند' };
    }
    try {
      const result = await this.post('/room/isRoomActive', { room_id: 'pluglms-connection-test' });
      if (typeof result.status === 'undefined') {
        return { ok: false, message: 'پاسخ سرور PlugNmeet قابل شناسایی نیست' };
      }
      return { ok: true, message: 'اتصال به سرور PlugNmeet برقرار است و کلیدها معتبرند' };
    } catch (err) {
      return { ok: false, message: describeError(err) };
    }
  }

  async createRoom(input: {
    roomId: string;
    title: string;
    welcomeMessage?: string;
    maxParticipants: number;
  }): Promise<PlugnmeetResponse> {
    return this.post('/room/create', {
      room_id: input.roomId,
      metadata: {
        room_title: input.title,
        welcome_message: input.welcomeMessage ?? '',
      },
      max_participants: input.maxParticipants,
    });
  }

  async isRoomActive(roomId: string): Promise<boolean> {
    const result = await this.post('/room/isRoomActive', { room_id: roomId });
    return isOk(result.status);
  }

  /**
   * Make sure the room exists and is live. PlugNmeet rooms are temporary, so the room is created
   * again for each session; an already-active room counts as ready.
   */
  async ensureRoom(input: { roomId: string; title: string; maxParticipants: number }): Promise<ConnectionTestResult> {
    if (!this.http) {
      return { ok: false, message: 'اتصال PlugNmeet پیکربندی نشده است' };
    }
    try {
      if (await this.isRoomActive(input.roomId)) return { ok: true, message: 'اتاق وبینار فعال است' };
    } catch (err) {
      return { ok: false, message: describeError(err) };
    }
    try {
      const created = await this.createRoom({
        roomId: input.roomId,
        title: input.title,
        welcomeMessage: `به دوره ${input.title} خوش آمدید`,
        maxParticipants: input.maxParticipants,
      });
      if (isOk(created.status)) return { ok: true, message: 'اتاق وبینار ساخته شد' };
      if (await this.isRoomActive(input.roomId)) return { ok: true, message: 'اتاق وبینار فعال است' };
      return { ok: false, message: created.msg || 'ساخت اتاق وبینار ناموفق بود' };
    } catch (err) {
      return { ok: false, message: describeError(err) };
    }
  }

  async getJoinToken(input: {
    roomId: string;
    userId: string;
    name: string;
    isAdmin?: boolean;
  }): Promise<{ ok: true; token: string } | { ok: false; message: string }> {
    if (!this.http) return { ok: false, message: 'اتصال PlugNmeet پیکربندی نشده است' };
    try {
      const result = await this.post('/room/getJoinToken', {
        room_id: input.roomId,
        user_info: {
          name: input.name,
          user_id: input.userId,
          is_admin: input.isAdmin ?? false,
        },
      });
      if (!isOk(result.status) || !result.token) {
        return { ok: false, message: result.msg || 'دریافت مجوز ورود به کلاس ناموفق بود' };
      }
      return { ok: true, token: result.token };
    } catch (err) {
      return { ok: false, message: describeError(err) };
    }
  }

  joinUrl(token: string): string {
    return `${this.serverUrl}?access_token=${encodeURIComponent(token)}`;
  }

  /**
   * Verify an outbound PlugNmeet webhook request (the PlugNmeet server calling us).
   *
   * PlugNmeet signs every webhook with a short-lived JWT (plugnmeet-protocol/webhook/notifier.go):
   *   bodyHash = base64( sha256(rawBody) )
   *   token    = HS256 JWT, issuer = API key, claim { sha256: bodyHash }, signed with the API secret
   * and webhook/verify.go validates it the same way. We mirror that here so only our own
   * PlugNmeet server can post attendance events; no extra shared secret is invented. The same
   * API key/secret used for the S2S API signs these webhooks.
   *
   * The vendor's Node.js blog sample hashes the body as hex, while the shipped Go server uses
   * base64. We accept either so a server version difference cannot silently drop attendance.
   *
   * @param rawBody  the exact request body as received (hash the raw text, never a re-serialization)
   * @param token    the Authorization (or Hash-Token) header value
   */
  verifyWebhookSignature(rawBody: string, token: string): boolean {
    if (!this.apiKey || !this.apiSecret || !token) return false;
    const raw = token.trim();
    let claim: string | undefined;
    try {
      const decoded = jwt.verify(raw, this.apiSecret, {
        algorithms: ['HS256'],
        issuer: this.apiKey,
      }) as { sha256?: unknown };
      if (typeof decoded?.sha256 === 'string') claim = decoded.sha256;
    } catch {
      return false;
    }
    if (!claim) return false;
    const bodyB64 = createHash('sha256').update(rawBody, 'utf8').digest('base64');
    const bodyHex = createHash('sha256').update(rawBody, 'utf8').digest('hex');
    // Compare constant-time; tolerate a hex-digest variant used by some PlugNmeet builds/docs.
    return safeEqual(claim, bodyB64) || safeEqual(claim, bodyHex);
  }
}

/** Constant-time string compare that tolerates unequal lengths (returns false, never throws). */
function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Shared singleton, configured from the stored settings on every external call. */
export const plugnmeet = new PlugnmeetClient();

export function configurePlugnmeet(config: PlugnmeetConfig): void {
  plugnmeet.configure(config);
}
