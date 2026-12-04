import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomInt } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { hashOtp } from '../common/crypto.util';
import { normalizePhone, isValidIranMobile } from '@pluglms/shared';

const OTP_TTL_SEC = 120;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_WINDOW_SEC = 60;
const OTP_RATE_WINDOW_SEC = 600;
const OTP_RATE_MAX = 5;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly sms: SmsService,
  ) {}

  // ── SMS OTP login (participant) ─────────────────────────────

  /** Send a verification code to the phone (only for active PARTICIPANT users) */
  async requestOtp(phoneRaw: string) {
    const phone = normalizePhone(phoneRaw);
    if (!isValidIranMobile(phone)) throw new BadRequestException('شماره موبایل نامعتبر است');

    // The user must exist and be active
    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user || !user.isActive) throw new BadRequestException('این شماره در سامانه ثبت نشده است');

    // Send-rate limit: at most OTP_RATE_MAX codes per time window
    const since = new Date(Date.now() - OTP_RATE_WINDOW_SEC * 1000);
    const recent = await this.prisma.otpCode.count({
      where: { phone, createdAt: { gte: since } },
    });
    if (recent >= OTP_RATE_MAX) {
      throw new ConflictException('تعداد درخواست بیش از حد مجاز؛ کمی بعد دوباره تلاش کنید');
    }

    // Delay between two sends
    const last = await this.prisma.otpCode.findFirst({
      where: { phone },
      orderBy: { createdAt: 'desc' },
    });
    if (last && Date.now() - last.createdAt.getTime() < OTP_RESEND_WINDOW_SEC * 1000) {
      throw new ConflictException('برای ارسال مجدد کمی صبر کنید');
    }

    // Generate a 6-digit code
    const code = String(randomInt(100000, 999999));
    await this.prisma.otpCode.create({
      data: {
        phone,
        codeHash: hashOtp(code),
        maxAttempts: OTP_MAX_ATTEMPTS,
        expiresAt: new Date(Date.now() + OTP_TTL_SEC * 1000),
      },
    });

    const result = await this.sms.sendOtp(phone, code);
    if (!result.success) {
      this.logger.error(`OTP delivery to ${phone} failed: ${result.error}`);
      throw new BadRequestException('ارسال پیامک ناموفق بود؛ دوباره تلاش کنید');
    }
    return { sent: true, expiresIn: OTP_TTL_SEC };
  }

  /** Verify the code and issue tokens */
  async verifyOtp(phoneRaw: string, code: string) {
    const phone = normalizePhone(phoneRaw);
    if (!isValidIranMobile(phone)) throw new BadRequestException('شماره موبایل نامعتبر است');

    const otp = await this.prisma.otpCode.findFirst({
      where: { phone, isUsed: false },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp) throw new BadRequestException('کدی برای این شماره یافت نشد');

    if (otp.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('کد منقضی شده است؛ دوباره درخواست دهید');
    }
    if (otp.attempts >= otp.maxAttempts) {
      throw new BadRequestException('تعداد تلاش بیش از حد؛ کد جدید درخواست دهید');
    }

    const valid = hashOtp(code) === otp.codeHash;
    if (!valid) {
      await this.prisma.otpCode.update({
        where: { id: otp.id },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException('کد وارد شده نادرست است');
    }

    await this.prisma.otpCode.update({
      where: { id: otp.id },
      data: { isUsed: true },
    });

    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user || !user.isActive) throw new UnauthorizedException('حساب شما فعال نیست');

    return this.issueTokens(user.id, phone);
  }

  // ── Username/password login (operator and super admin) ─────

  async loginWithPassword(username: string, password: string) {
    const user = await this.prisma.user.findFirst({
      where: { username, isActive: true },
      include: { roles: { include: { role: { include: { rolePermissions: { include: { permission: true } } } } } } },
    });
    if (!user || !user.password) {
      throw new UnauthorizedException('نام کاربری یا رمز عبور نادرست است');
    }
    const ok = await bcrypt.compare(password, user.password);
    if (!ok) throw new UnauthorizedException('نام کاربری یا رمز عبور نادرست است');

    return this.issueTokens(user.id, user.phone);
  }

  // ── Issue and refresh tokens ──────────────────────────────

  private async issueTokens(userId: number, phone: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        roles: { include: { role: { include: { rolePermissions: { include: { permission: true } } } } } },
      },
    });
    if (!user) throw new UnauthorizedException();

    const roles = user.roles.map((r) => r.role.name);
    const permissions = [
      ...new Set(user.roles.flatMap((r) => r.role.rolePermissions.map((p) => p.permission.name))),
    ];

    const payload = {
      sub: user.id,
      phone: user.phone,
      roles,
      permissions,
    };
    const accessToken = this.jwt.sign(payload, {
      secret: process.env.JWT_ACCESS_SECRET,
      expiresIn: '15m',
    });
    const refreshToken = this.jwt.sign(
      { sub: user.id, type: 'refresh' },
      { secret: process.env.JWT_REFRESH_SECRET, expiresIn: '30d' },
    );

    // Store the refresh token hash so it can be revoked
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: createHash('sha256').update(refreshToken).digest('hex'),
        expiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000),
      },
    });

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        fullName: user.fullName,
        phone: user.phone,
        roles,
        permissions,
      },
    };
  }

  async refresh(refreshToken: string) {
    let payload: { sub: number; type?: string };
    try {
      payload = this.jwt.verify(refreshToken, { secret: process.env.JWT_REFRESH_SECRET });
    } catch {
      throw new UnauthorizedException('توکن تازه‌سازی نامعتبر است');
    }
    if (payload.type !== 'refresh') throw new UnauthorizedException();

    const tokenHash = createHash('sha256').update(refreshToken).digest('hex');
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    if (!stored || stored.revokedAt || stored.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('توکن تازه‌سازی منقضی یا لغو شده است');
    }

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.isActive) throw new UnauthorizedException('حساب فعال نیست');

    // Token rotation: revoke the old one and issue a new one
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });
    return this.issueTokens(user.id, user.phone);
  }

  async logout(refreshToken: string, userId: number) {
    const tokenHash = createHash('sha256').update(refreshToken).digest('hex');
    await this.prisma.refreshToken.updateMany({
      where: { userId, tokenHash },
      data: { revokedAt: new Date() },
    });
    return { ok: true };
  }
}
