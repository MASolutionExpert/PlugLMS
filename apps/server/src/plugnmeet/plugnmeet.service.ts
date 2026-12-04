import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PlugnmeetClient, PlugnmeetConfig } from './plugnmeet.client';
import { decryptSecret } from '../common/crypto.util';

/**
 * سرویس PlugNmeet — بارگذاری پیکربندی از Settings و ارائه عملیات اتاق.
 */
@Injectable()
export class PlugnmeetService {
  private readonly logger = new Logger(PlugnmeetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: PlugnmeetClient,
  ) {}

  /** خواندن پیکربندی از دیتابیس و پیکربندی کلاینت. true = موفق */
  async loadConfig(): Promise<boolean> {
    const baseUrl = await this.getSetting('plugnmeet.base_url');
    const apiKey = await this.getSetting('plugnmeet.api_key');
    const apiSecret = await this.getSecretSetting('plugnmeet.api_secret');
    if (!baseUrl || !apiKey || !apiSecret) return false;
    this.client.configure({ baseUrl, apiKey, apiSecret } as PlugnmeetConfig);
    return true;
  }

  /** آیا اتصال PlugNmeet پیکربندی شده است؟ */
  async checkConfigured(): Promise<boolean> {
    return this.loadConfig().catch(() => false);
  }

  /** تست اتصال واقعی: صدازدن isRoomActive با شناسه تصادفی */
  async testConnection(baseUrl: string, apiKey: string, apiSecret: string) {
    const probe = new PlugnmeetClient();
    probe.configure({ baseUrl, apiKey, apiSecret });
    const roomId = `probe_${Date.now()}`;
    const res = await probe.post('/auth/room/isRoomActive', { room_id: roomId });
    const ok = res && (res.status === true || res.status === 'true');
    return { ok, msg: res?.msg ?? 'بدون پاسخ' };
  }

  /** ساخت اتاق جدید */
  async createRoom(roomId: string, title: string, maxParticipants = 100) {
    if (!(await this.loadConfig())) throw new Error('اتصال PlugNmeet پیکربندی نشده است');
    return this.client.post('/auth/room/create', {
      room_id: roomId,
      name: title,
      max_participants: maxParticipants,
      metadata: { room_features: { allow_webcams: true, allow_screen_share: true } },
    });
  }

  /** تولید توکن ورود برای کاربر */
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

  /** پایان دادن اتاق */
  async endRoom(roomId: string) {
    if (!(await this.loadConfig())) throw new Error('اتصال PlugNmeet پیکربندی نشده است');
    return this.client.post('/auth/room/endRoom', { room_id: roomId });
  }

  /** بررسی فعال بودن اتاق */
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
    // اگر مقدار قبلاً رمزنگاری شده باشد (قالب iv:tag:enc) رمزگشایی می‌شود؛ وگرنه خام برگردانده می‌شود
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
