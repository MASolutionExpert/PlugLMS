import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PlugnmeetClient, PlugnmeetConfig } from './plugnmeet.client';
import { decryptSecret } from '../common/crypto.util';

/**
 * PlugNmeet service — loads configuration from Settings and exposes room operations.
 */
@Injectable()
export class PlugnmeetService {
  private readonly logger = new Logger(PlugnmeetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: PlugnmeetClient,
  ) {}

  /** Read configuration from the database and configure the client. true = success */
  async loadConfig(): Promise<boolean> {
    const baseUrl = await this.getSetting('plugnmeet.base_url');
    const apiKey = await this.getSetting('plugnmeet.api_key');
    const apiSecret = await this.getSecretSetting('plugnmeet.api_secret');
    if (!baseUrl || !apiKey || !apiSecret) return false;
    this.client.configure({ baseUrl, apiKey, apiSecret } as PlugnmeetConfig);
    return true;
  }

  /** Is the PlugNmeet connection configured? */
  async checkConfigured(): Promise<boolean> {
    return this.loadConfig().catch(() => false);
  }

  /** Real connection test: call isRoomActive with a random id */
  async testConnection(baseUrl: string, apiKey: string, apiSecret: string) {
    const probe = new PlugnmeetClient();
    probe.configure({ baseUrl, apiKey, apiSecret });
    const roomId = `probe_${Date.now()}`;
    const res = await probe.post('/auth/room/isRoomActive', { room_id: roomId });
    const ok = res && (res.status === true || res.status === 'true');
    return { ok, msg: res?.msg ?? 'بدون پاسخ' };
  }

  /** Create a new room */
  async createRoom(roomId: string, title: string, maxParticipants = 100) {
    if (!(await this.loadConfig())) throw new Error('اتصال PlugNmeet پیکربندی نشده است');
    return this.client.post('/auth/room/create', {
      room_id: roomId,
      name: title,
      max_participants: maxParticipants,
      metadata: { room_features: { allow_webcams: true, allow_screen_share: true } },
    });
  }

  /** Generate a join token for a user */
  async getJoinToken(roomId: string, userInfo: { name: string; user_id: string; is_admin?: boolean }) {
    if (!(await this.loadConfig())) throw new Error('اتصال PlugNmeet پیکربندی نشده است');
    return this.client.post('/auth/room/getJoinToken', {
      room_id: roomId,
      user_info: {
        name: userInfo.name,
        user_id: userInfo.user_id,
        is_admin: userInfo.is_admin ?? false,
        hidden: false,
      },
    });
  }

  /**
   * Issue a join token and return the full PlugNmeet join URL that opens the room for the user.
   * This is the real, end-to-end entry path for a participant.
   */
  async getJoinUrl(
    roomId: string,
    userInfo: { name: string; user_id: string; is_admin?: boolean },
  ): Promise<{ token: string; joinUrl: string }> {
    if (!(await this.loadConfig())) throw new Error('اتصال PlugNmeet پیکربندی نشده است');
    const res = (await this.getJoinToken(roomId, userInfo)) as { token?: string };
    const token = res?.token;
    if (!token) throw new Error('ورود به اتاق ناموفق بود');
    const base = (await this.getSetting('plugnmeet.base_url'))?.replace(/\/+$/, '') ?? '';
    // PlugNmeet opens a room by carrying the access token in the URL fragment.
    const joinUrl = `${base}/?access-token=${encodeURIComponent(token)}`;
    return { token, joinUrl };
  }

  /** End a room */
  async endRoom(roomId: string) {
    if (!(await this.loadConfig())) throw new Error('اتصال PlugNmeet پیکربندی نشده است');
    return this.client.post('/auth/room/endRoom', { room_id: roomId });
  }

  /** Check whether a room is active */
  async isRoomActive(roomId: string) {
    if (!(await this.loadConfig())) throw new Error('اتصال PlugNmeet پیکربندی نشده است');
    return this.client.post('/auth/room/isRoomActive', { room_id: roomId });
  }

  private async getSetting(key: string): Promise<string | null> {
    const row = await this.prisma.setting.findUnique({ where: { key } });
    return row?.value ?? null;
  }

  private async getSecretSetting(key: string): Promise<string | null> {
    const row = await this.prisma.setting.findUnique({ where: { key } });
    if (!row) return null;
    // If the value is already encrypted (iv:tag:enc format) it is decrypted; otherwise returned raw
    if (row.value.includes(':')) {
      try {
        return decryptSecret(row.value);
      } catch {
        return row.value;
      }
    }
    return row.value;
  }
}
