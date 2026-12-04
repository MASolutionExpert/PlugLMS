// PlugLMS — seed داده‌های اولیه
// ساخت نقش‌ها/پرمیشن‌های پایه و سوپر ادمین اولیه.
// توجه: ساخت جداول از عهده prisma migrate deploy برمی‌آید (فایل migration.sql)؛
// این اسکریپت فقط داده‌های اولیه را وارد می‌کند و idempotent است.
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

// نرمال‌سازی شماره موبایل ایران — شکل دیتابیس بدون صفر (9xxxxxxxxx)
function normalizePhone(input) {
  if (!input) return '';
  const fa = '۰۱۲۳۴۵۶۷۸۹';
  const ar = '٠١٢٣٤٥٦٧٨٩';
  let s = String(input).trim().replace(/[۰-۹]/g, (d) => String(fa.indexOf(d)));
  s = s.replace(/[٠-٩]/g, (d) => String(ar.indexOf(d)));
  s = s.replace(/[^0-9+]/g, '');
  if (s.startsWith('+98')) s = '0' + s.slice(3);
  else if (s.startsWith('0098')) s = '0' + s.slice(4);
  else if (s.startsWith('98') && s.length === 12) s = '0' + s.slice(2);
  else if (s.startsWith('9') && s.length === 10 && !s.startsWith('09')) s = '0' + s;
  if (s.startsWith('09')) s = s.slice(1);
  return s;
}

const ROLES = [
  { name: 'SUPER_ADMIN', nameFa: 'سوپر ادمین', description: 'دسترسی کامل به همه بخش‌ها' },
  { name: 'ADMIN', nameFa: 'اپراتور', description: 'مدیریت دوره‌ها، آزمون‌ها، حضور و گزارش‌ها' },
  { name: 'PARTICIPANT', nameFa: 'کاربر', description: 'کاربر سازمانی که با تأیید پیامکی وارد می‌شود' },
];

const PERMISSIONS = [
  { name: 'users.manage', category: 'users', description: 'مدیریت کاربران (ایجاد، ویرایش، غیرفعال‌سازی)' },
  { name: 'roles.manage', category: 'users', description: 'مدیریت نقش‌ها و پرمیشن‌ها' },
  { name: 'settings.manage', category: 'settings', description: 'مدیریت تنظیمات سیستم' },
  { name: 'courses.manage', category: 'courses', description: 'ایجاد و مدیریت دوره‌ها' },
  { name: 'courses.view', category: 'courses', description: 'مشاهده دوره‌ها' },
  { name: 'exams.manage', category: 'exams', description: 'ایجاد و مدیریت آزمون‌ها' },
  { name: 'attendance.view', category: 'attendance', description: 'مشاهده حضور و غیاب' },
  { name: 'reports.export', category: 'reports', description: 'خروجی گرفتن گزارش‌ها' },
];

const ADMIN_PERMISSIONS = [
  'users.manage', 'courses.manage', 'courses.view', 'exams.manage', 'attendance.view', 'reports.export',
];

async function seedRbac() {
  for (const r of ROLES) {
    await prisma.role.upsert({
      where: { name: r.name },
      update: { nameFa: r.nameFa, description: r.description },
      create: { name: r.name, nameFa: r.nameFa, description: r.description, isSystem: true },
    });
  }
  for (const p of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { name: p.name },
      update: { category: p.category, description: p.description },
      create: p,
    });
  }

  const allPerms = await prisma.permission.findMany();
  const superRole = await prisma.role.findUnique({ where: { name: 'SUPER_ADMIN' } });
  for (const p of allPerms) {
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: superRole.id, permissionId: p.id } },
      update: {},
      create: { roleId: superRole.id, permissionId: p.id },
    });
  }

  const adminRole = await prisma.role.findUnique({ where: { name: 'ADMIN' } });
  for (const name of ADMIN_PERMISSIONS) {
    const p = await prisma.permission.findUnique({ where: { name } });
    if (p) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: adminRole.id, permissionId: p.id } },
        update: {},
        create: { roleId: adminRole.id, permissionId: p.id },
      });
    }
  }
  console.log('[seed] نقش‌ها و پرمیشن‌های پایه آماده شد.');
}

async function createSuperAdmin() {
  const username = process.env.SUPER_ADMIN_USERNAME || 'superadmin';
  const password = process.env.SUPER_ADMIN_PASSWORD;
  const phone = process.env.SUPER_ADMIN_PHONE;

  const existing = await prisma.user.findFirst({
    where: { roles: { some: { role: { name: 'SUPER_ADMIN' } } } },
  });
  if (existing) {
    console.log('[seed] سوپر ادمین از قبل موجود است؛ رد شد.');
    return;
  }

  let dbPhone = '9000000000';
  if (phone) {
    dbPhone = normalizePhone(phone) || dbPhone;
  }

  const passwordHash = password ? await bcrypt.hash(password, 10) : null;
  const user = await prisma.user.create({
    data: {
      fullName: 'سوپر ادمین',
      phone: dbPhone,
      username,
      password: passwordHash,
      isActive: true,
      roles: { create: [{ role: { connect: { name: 'SUPER_ADMIN' } } }] },
    },
  });

  console.log(`[seed] سوپر ادمین ساخته شد (شناسه: ${user.id}، نام کاربری: ${username}).`);
}

async function main() {
  await seedRbac();
  await createSuperAdmin();
  console.log('[seed] تکمیل شد.');
}

main()
  .catch((e) => {
    console.error('[seed] خطا:', e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
