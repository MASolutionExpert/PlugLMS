import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PlugnmeetService } from '../plugnmeet/plugnmeet.service';
import { normalizePhone, isValidIranMobile, displayPhone } from '@pluglms/shared';

/** Split a raw phone input (string with commas/newlines/spaces, or array) into normalized DB numbers. */
function parsePhones(input: { phones?: string; phoneList?: string[] }): string[] {
  const raw: string[] = [];
  if (input.phoneList) raw.push(...input.phoneList);
  if (input.phones) raw.push(...String(input.phones).split(/[,\n\r;]+/));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const norm = normalizePhone(item);
    if (!norm) continue;
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

@Injectable()
export class CoursesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly plugnmeet: PlugnmeetService,
  ) {}

  /** Create a course and provision its PlugNmeet room immediately (real, no fake). */
  async create(data: {
    title: string;
    description?: string;
    maxParticipants?: number;
    startsAt?: string;
    endsAt?: string;
    actorId?: number;
  }) {
    const max = data.maxParticipants ?? 100;
    const course = await this.prisma.course.create({
      data: {
        title: data.title,
        description: data.description,
        maxParticipants: max,
        startsAt: data.startsAt ? new Date(data.startsAt) : null,
        endsAt: data.endsAt ? new Date(data.endsAt) : null,
        createdBy: data.actorId,
        status: 'draft',
      },
    });

    // Provision the webinar room from PlugNmeet. If PlugNmeet is not configured the course stays
    // a draft and roomReady=false; the operator can retry provisioning later via activate.
    let roomReady = false;
    let roomId: string | null = null;
    try {
      roomId = `course_${course.id}_${randomBytes(6).toString('hex')}`;
      await this.plugnmeet.createRoom(roomId, data.title, max);
      roomReady = true;
    } catch (e) {
      // Keep the course, surface that the room is not ready yet.
      this.audit.log({
        userId: data.actorId,
        action: 'course_room_provision_failed',
        entity: 'course',
        entityId: course.id,
        meta: { error: String(e) },
      });
    }

    const updated = await this.prisma.course.update({
      where: { id: course.id },
      data: { roomId, roomReady },
    });

    await this.audit.log({
      userId: data.actorId,
      action: 'create_course',
      entity: 'course',
      entityId: course.id,
    });
    return this.toDto(updated);
  }

  /** List courses. Operators see all; participants see only their own (by role). */
  async list(opts: { page?: number; pageSize?: number; status?: string; viewer?: { roles: string[]; phone?: string; userId: number } }) {
    const page = Math.max(1, opts.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 20));
    const isOperator = opts.viewer?.roles.includes('SUPER_ADMIN') || opts.viewer?.roles.includes('ADMIN');

    const where: Record<string, unknown> = {};
    if (opts.status) where.status = opts.status;
    if (!isOperator) {
      // Participant: only courses they are enrolled in.
      where.participants = { some: { userId: opts.viewer?.userId } };
    }

    const [items, total] = await Promise.all([
      this.prisma.course.findMany({
        where,
        include: { participants: { include: { user: { select: { id: true, fullName: true, phone: true } } } }, createdByUser: { select: { id: true, fullName: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.course.count({ where }),
    ]);

    return {
      items: items.map((c) => this.toDto(c)),
      total,
      page,
      pageSize,
    };
  }

  async get(id: number, viewer?: { roles: string[]; userId: number }) {
    const course = await this.prisma.course.findUnique({
      where: { id },
      include: { participants: { include: { user: { select: { id: true, fullName: true, phone: true, isActive: true } } } }, createdByUser: { select: { id: true, fullName: true } } },
    });
    if (!course) throw new NotFoundException('دوره یافت نشد');

    const isOperator = viewer?.roles.includes('SUPER_ADMIN') || viewer?.roles.includes('ADMIN');
    if (!isOperator && !course.participants.some((p) => p.userId === viewer?.userId)) {
      throw new ForbiddenException('دسترسی به این دوره ندارید');
    }
    return this.toDto(course);
  }

  async update(id: number, data: { title?: string; description?: string; status?: string; maxParticipants?: number; startsAt?: string; endsAt?: string; actorId?: number }) {
    const existing = await this.prisma.course.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('دوره یافت نشد');

    const updateData: Record<string, unknown> = {};
    if (data.title !== undefined) updateData.title = data.title;
    if (data.description !== undefined) updateData.description = data.description;
    if (data.status !== undefined) {
      if (!['draft', 'active', 'archived'].includes(data.status)) throw new BadRequestException('وضعیت دوره نامعتبر است');
      updateData.status = data.status;
    }
    if (data.maxParticipants !== undefined) updateData.maxParticipants = data.maxParticipants;
    if (data.startsAt !== undefined) updateData.startsAt = data.startsAt ? new Date(data.startsAt) : null;
    if (data.endsAt !== undefined) updateData.endsAt = data.endsAt ? new Date(data.endsAt) : null;

    const updated = await this.prisma.course.update({ where: { id }, data: updateData });
    await this.audit.log({ userId: data.actorId, action: 'update_course', entity: 'course', entityId: id });
    return this.toDto(updated);
  }

  /** (Re)provision the PlugNmeet room for a course and mark it active. */
  async activate(id: number, actorId?: number) {
    const course = await this.prisma.course.findUnique({ where: { id } });
    if (!course) throw new NotFoundException('دوره یافت نشد');

    const roomId = course.roomId ?? `course_${course.id}_${randomBytes(6).toString('hex')}`;
    await this.plugnmeet.createRoom(roomId, course.title, course.maxParticipants);
    const updated = await this.prisma.course.update({
      where: { id },
      data: { roomId, roomReady: true, status: 'active' },
    });
    await this.audit.log({ userId: actorId, action: 'activate_course', entity: 'course', entityId: id, meta: { roomId } });
    return this.toDto(updated);
  }

  /** Add participants by phone. Auto-creates a PARTICIPANT user if the phone is unknown. */
  async addParticipants(id: number, input: { phones?: string; phoneList?: string[] }, actorId?: number) {
    const course = await this.prisma.course.findUnique({ where: { id } });
    if (!course) throw new NotFoundException('دوره یافت نشد');

    const phones = parsePhones(input);
    if (phones.length === 0) throw new BadRequestException('هیچ شماره معتبری ارسال نشده است');

    const participantRole = await this.prisma.role.findUnique({ where: { name: 'PARTICIPANT' } });
    if (!participantRole) throw new BadRequestException('نقش کاربر یافت نشد');

    let added = 0;
    let skipped = 0;
    for (const phone of phones) {
      if (!isValidIranMobile(phone)) {
        skipped++;
        continue;
      }
      // Ensure a user exists for this phone (create as PARTICIPANT if missing).
      let user = await this.prisma.user.findUnique({ where: { phone } });
      if (!user) {
        user = await this.prisma.user.create({
          data: {
            fullName: displayPhone(phone),
            phone,
            isActive: true,
            roles: { create: [{ roleId: participantRole.id }] },
          },
        });
      }
      const exists = await this.prisma.courseParticipant.findUnique({
        where: { courseId_userId: { courseId: id, userId: user.id } },
      });
      if (exists) {
        skipped++;
        continue;
      }
      await this.prisma.courseParticipant.create({ data: { courseId: id, userId: user.id } });
      added++;
    }

    await this.audit.log({
      userId: actorId,
      action: 'course_add_participants',
      entity: 'course',
      entityId: id,
      meta: { requested: phones.length, added, skipped },
    });
    return { added, skipped, requested: phones.length };
  }

  async listParticipants(id: number) {
    const course = await this.prisma.course.findUnique({ where: { id } });
    if (!course) throw new NotFoundException('دوره یافت نشد');
    const rows = await this.prisma.courseParticipant.findMany({
      where: { courseId: id },
      include: { user: { select: { id: true, fullName: true, phone: true, isActive: true, lastLoginAt: true } } },
      orderBy: { addedAt: 'desc' },
    });
    return {
      items: rows.map((r) => ({
        userId: r.user.id,
        fullName: r.user.fullName,
        phone: displayPhone(r.user.phone),
        isActive: r.user.isActive,
        lastLoginAt: r.user.lastLoginAt,
        addedAt: r.addedAt,
      })),
      total: rows.length,
    };
  }

  async removeParticipant(id: number, userId: number, actorId?: number) {
    const row = await this.prisma.courseParticipant.findUnique({
      where: { courseId_userId: { courseId: id, userId } },
    });
    if (!row) throw new NotFoundException('این کاربر در دوره ثبت نشده است');
    await this.prisma.courseParticipant.delete({ where: { courseId_userId: { courseId: id, userId } } });
    await this.audit.log({ userId: actorId, action: 'course_remove_participant', entity: 'course', entityId: id, meta: { participantUserId: userId } });
    return { ok: true };
  }

  /**
   * Participant requests their personal join link. The phone must already be a defined participant
   * of an active, room-ready course. Issues/returns a per-phone access token.
   */
  async requestJoinLink(courseId: number, phoneRaw: string) {
    const phone = normalizePhone(phoneRaw);
    if (!isValidIranMobile(phone)) throw new BadRequestException('شماره موبایل نامعتبر است');

    const course = await this.prisma.course.findUnique({ where: { id: courseId } });
    if (!course) throw new NotFoundException('دوره یافت نشد');
    if (course.status !== 'active') throw new BadRequestException('این دوره فعال نیست');
    if (!course.roomReady) throw new BadRequestException('اتاق این دوره آماده نیست');

    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user) throw new ForbiddenException('این شماره برای این دوره تعریف نشده است');

    const enrolled = await this.prisma.courseParticipant.findUnique({
      where: { courseId_userId: { courseId, userId: user.id } },
    });
    if (!enrolled) throw new ForbiddenException('این شماره برای این دوره تعریف نشده است');

    // Reuse an existing unexpired token, else mint a new one.
    const existing = await this.prisma.courseAccessToken.findUnique({
      where: { courseId_phone: { courseId, phone } },
    });
    const token =
      existing && (!existing.expiresAt || existing.expiresAt.getTime() > Date.now())
        ? existing.token
        : await this.mintToken(courseId, phone);

    return { token, courseId };
  }

  /**
   * Enter a course with a per-phone access token. Validates the token, the phone match, and
   * enrollment, then issues a real PlugNmeet join token.
   */
  async enter(courseId: number, token: string, displayName?: string) {
    const row = await this.prisma.courseAccessToken.findUnique({ where: { token } });
    if (!row || row.courseId !== courseId) throw new ForbiddenException('لینک ورود نامعتبر است');
    if (row.expiresAt && row.expiresAt.getTime() < Date.now()) throw new ForbiddenException('لینک ورود منقضی شده است');
    if (row.usedAt) throw new ForbiddenException('این لینک قبلاً استفاده شده است');

    const course = await this.prisma.course.findUnique({ where: { id: courseId } });
    if (!course || course.status !== 'active' || !course.roomReady) throw new BadRequestException('این دوره در دسترس نیست');

    const user = await this.prisma.user.findUnique({ where: { phone: row.phone } });
    if (!user || !user.isActive) throw new ForbiddenException('حساب شما فعال نیست');

    const enrolled = await this.prisma.courseParticipant.findUnique({
      where: { courseId_userId: { courseId, userId: user.id } },
    });
    if (!enrolled) throw new ForbiddenException('این شماره برای این دوره تعریف نشده است');

    const name = displayName?.trim() || user.fullName;
    const { token: joinToken, joinUrl } = await this.plugnmeet.getJoinUrl(course.roomId!, {
      name,
      user_id: String(user.id),
      is_admin: false,
    });

    // Single-use: mark used after a successful join token is issued.
    await this.prisma.courseAccessToken.update({ where: { id: row.id }, data: { usedAt: new Date() } });
    await this.audit.log({ userId: user.id, action: 'course_enter', entity: 'course', entityId: courseId });

    return { token: joinToken, joinUrl, roomId: course.roomId };
  }

  private async mintToken(courseId: number, phone: string) {
    const token = randomBytes(24).toString('hex');
    await this.prisma.courseAccessToken.upsert({
      where: { courseId_phone: { courseId, phone } },
      create: { courseId, phone, token },
      update: { token, usedAt: null, expiresAt: null },
    });
    return token;
  }

  private toDto(c: {
    id: number;
    title: string;
    description: string | null;
    status: string;
    roomId: string | null;
    roomReady: boolean;
    maxParticipants: number;
    startsAt: Date | null;
    endsAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    participants?: { user: { id: number; fullName: string; phone: string; isActive?: boolean } }[];
    createdByUser?: { id: number; fullName: string } | null;
  }) {
    return {
      id: c.id,
      title: c.title,
      description: c.description,
      status: c.status,
      roomReady: c.roomReady,
      maxParticipants: c.maxParticipants,
      startsAt: c.startsAt,
      endsAt: c.endsAt,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      createdBy: c.createdByUser ? { id: c.createdByUser.id, fullName: c.createdByUser.fullName } : null,
      participants: (c.participants ?? []).map((p) => ({
        userId: p.user.id,
        fullName: p.user.fullName,
        phone: displayPhone(p.user.phone),
        isActive: p.user.isActive ?? true,
      })),
      participantCount: (c.participants ?? []).length,
    };
  }
}
