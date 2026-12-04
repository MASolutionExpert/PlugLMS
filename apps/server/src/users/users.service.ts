import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { normalizePhone, isValidIranMobile, displayPhone } from '@pluglms/shared';

interface UserWithRoles {
  id: number;
  fullName: string;
  phone: string;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  roles: { role: { name: string; nameFa: string } }[];
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: { page?: number; pageSize?: number; role?: string; search?: string }) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const where: Record<string, unknown> = {};

    if (query.role) where.roles = { some: { role: { name: query.role } } };
    if (query.search) {
      const digits = normalizePhone(query.search);
      where.OR = [
        { fullName: { contains: query.search, mode: 'insensitive' } },
        ...(digits ? [{ phone: { contains: digits } }] : []),
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        include: { roles: { include: { role: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      items: items.map((u) => this.toDto(u)),
      total,
      page,
      pageSize,
    };
  }

  async get(id: number): Promise<Record<string, unknown>> {
    const u = await this.prisma.user.findUnique({
      where: { id },
      include: { roles: { include: { role: true } } },
    });
    if (!u) throw new NotFoundException('کاربر یافت نشد');
    return this.toDto(u);
  }

  /** Create a user (by an operator) */
  async create(data: {
    fullName: string;
    phone: string;
    roleNames: string[];
    username?: string;
    password?: string;
    actorId?: number;
  }) {
    const phone = normalizePhone(data.phone);
    if (!isValidIranMobile(phone)) throw new BadRequestException('شماره موبایل نامعتبر است');

    const exists = await this.prisma.user.findUnique({ where: { phone } });
    if (exists) throw new ConflictException('این شماره قبلاً ثبت شده است');

    const roles = await this.prisma.role.findMany({
      where: { name: { in: data.roleNames } },
    });
    if (roles.length !== data.roleNames.length) {
      throw new BadRequestException('یکی از نقش‌ها نامعتبر است');
    }

    const passwordHash = data.password ? await bcrypt.hash(data.password, 10) : null;
    const user = await this.prisma.user.create({
      data: {
        fullName: data.fullName,
        phone,
        username: data.username,
        password: passwordHash,
        roles: { create: data.roleNames.map((name) => ({ role: { connect: { name } } })) },
      },
    });

    await this.audit.log({
      userId: data.actorId,
      action: 'create_user',
      entity: 'user',
      entityId: user.id,
    });
    return this.get(user.id);
  }

  /** Update a user */
  async update(
    id: number,
    data: {
      fullName?: string;
      isActive?: boolean;
      roleNames?: string[];
      username?: string;
      password?: string;
      actorId?: number;
    },
  ) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('کاربر یافت نشد');

    const updateData: Record<string, unknown> = {};
    if (data.fullName !== undefined) updateData.fullName = data.fullName;
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    if (data.username !== undefined) updateData.username = data.username;
    if (data.password) updateData.password = await bcrypt.hash(data.password, 10);
    if (data.roleNames) {
      const roles = await this.prisma.role.findMany({
        where: { name: { in: data.roleNames } },
      });
      if (roles.length !== data.roleNames.length) {
        throw new BadRequestException('یکی از نقش‌ها نامعتبر است');
      }
      updateData.roles = {
        deleteMany: {},
        create: data.roleNames.map((name) => ({ role: { connect: { name } } })),
      };
    }

    await this.prisma.user.update({ where: { id }, data: updateData });
    await this.audit.log({
      userId: data.actorId,
      action: 'update_user',
      entity: 'user',
      entityId: id,
    });
    return this.get(id);
  }

  /** Assign a role to a user */
  async assignRole(id: number, roleName: string, actorId?: number) {
    const role = await this.prisma.role.findUnique({ where: { name: roleName } });
    if (!role) throw new BadRequestException('نقش نامعتبر است');
    await this.prisma.userRole.upsert({
      where: { userId_roleId: { userId: id, roleId: role.id } },
      create: { userId: id, roleId: role.id },
      update: {},
    });
    await this.audit.log({
      userId: actorId,
      action: 'assign_role',
      entity: 'user',
      entityId: id,
      meta: { roleName },
    });
    return this.get(id);
  }

  private toDto(u: UserWithRoles): Record<string, unknown> {
    return {
      id: u.id,
      fullName: u.fullName,
      phone: displayPhone(u.phone),
      isActive: u.isActive,
      lastLoginAt: u.lastLoginAt,
      createdAt: u.createdAt,
      roles: u.roles.map((r) => ({ name: r.role.name, nameFa: r.role.nameFa })),
    };
  }
}
