import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SmsService } from '../sms/sms.service';
import { PlugnmeetService } from '../plugnmeet/plugnmeet.service';
import { encryptSecret, decryptSecret } from '../common/crypto.util';

/** Keys editable from the super admin panel */
const SETTING_KEYS: Record<string, { secret: boolean; label: string }> = {
  'plugnmeet.base_url': { secret: false, label: 'آدرس سرور PlugNmeet' },
  'plugnmeet.api_key': { secret: false, label: 'کلید API' },
  'plugnmeet.api_secret': { secret: true, label: 'Secret API' },
  'sms.provider': { secret: false, label: 'سرویس‌دهنده پیامک' },
  'sms.kavenegar_api_key': { secret: true, label: 'کلید کاوه‌نگار' },
  'sms.kavenegar_sender': { secret: false, label: 'شماره فرستنده کاوه‌نگار' },
};

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sms: SmsService,
    private readonly plugnmeet: PlugnmeetService,
  ) {}

  /** List settings, masking secret values */
  async getAll() {
    const rows = await this.prisma.setting.findMany();
    const map = new Map(rows.map((r) => [r.key, r]));
    return Object.entries(SETTING_KEYS).map(([key, meta]) => {
      const row = map.get(key);
      let value: string = row?.value ?? '';
      let configured = Boolean(row);
      if (meta.secret && row) {
        configured = value.includes(':') || value.length > 0;
        value = configured ? '••••••••' : '';
      }
      return {
        key,
        label: meta.label,
        secret: meta.secret,
        configured,
        value,
      };
    });
  }

  /** Store a setting (secret values are encrypted) */
  async set(key: string, value: string, actorId?: number) {
    const meta = SETTING_KEYS[key];
    if (!meta) throw new BadRequestException('کلید تنظیم نامعتبر است');

    const stored = meta.secret ? encryptSecret(value) : value;
    await this.prisma.setting.upsert({
      where: { key },
      create: { key, value: stored, isSecret: meta.secret },
      update: { value: stored, isSecret: meta.secret },
    });

    // Apply related settings immediately
    if (key === 'sms.provider') this.sms.setProvider(value);
    if (key === 'plugnmeet.api_key' || key === 'plugnmeet.api_secret') {
      await this.plugnmeet.loadConfig();
    }

    await this.audit.log({
      userId: actorId,
      action: 'update_settings',
      entity: 'setting',
      meta: { key },
    });
    return { key, ok: true };
  }

  /** Save webinar settings in a group + run a real connection test */
  async savePlugnmeet(
    config: { baseUrl: string; apiKey: string; apiSecret?: string },
    actorId?: number,
  ) {
    if (!config.apiSecret) {
      // Keep the existing secret if a new one was not provided
      const existing = await this.prisma.setting.findUnique({
        where: { key: 'plugnmeet.api_secret' },
      });
      if (!existing) throw new BadRequestException('Secret وارد نشده است');
    }
    await this.set('plugnmeet.base_url', config.baseUrl, actorId);
    await this.set('plugnmeet.api_key', config.apiKey, actorId);
    if (config.apiSecret) await this.set('plugnmeet.api_secret', config.apiSecret, actorId);

    // Real connection test
    const test = await this.plugnmeet.testConnection(config.baseUrl, config.apiKey, config.apiSecret ?? '');
    await this.audit.log({
      userId: actorId,
      action: 'test_plugnmeet',
      meta: { ok: test.ok },
    });
    return test;
  }

  /** Connection test using the stored settings */
  async testSavedPlugnmeet(actorId?: number) {
    const baseUrl = await this.readSetting('plugnmeet.base_url');
    const apiKey = await this.readSetting('plugnmeet.api_key');
    const secret = await this.readSecret('plugnmeet.api_secret');
    if (!baseUrl || !apiKey || !secret) {
      throw new BadRequestException('اتصال PlugNmeet هنوز کامل پیکربندی نشده است');
    }
    const test = await this.plugnmeet.testConnection(baseUrl, apiKey, secret);
    await this.audit.log({ userId: actorId, action: 'test_plugnmeet', meta: { ok: test.ok } });
    return test;
  }

  private async readSetting(key: string): Promise<string | null> {
    const row = await this.prisma.setting.findUnique({ where: { key } });
    return row?.value ?? null;
  }

  private async readSecret(key: string): Promise<string | null> {
    const row = await this.prisma.setting.findUnique({ where: { key } });
    if (!row) return null;
    if (!row.value.includes(':')) return row.value;
    return decryptSecret(row.value);
  }
}
