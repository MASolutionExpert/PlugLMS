// PlugLMS — initial data seed
// Creates base roles/permissions and the first super admin.
// NOTE: table creation is handled by `prisma migrate deploy` (migration.sql);
// this script only inserts initial data and is idempotent (safe to run repeatedly).
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const bcrypt = require('bcryptjs');
const { resolveSuperAdminPassword } = require('./admin-credentials');

// Prisma 7 requires a driver adapter; a bare `new PrismaClient()` throws.
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('[seed] DATABASE_URL is not set; cannot initialize PrismaClient.');
  process.exit(1);
}
const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

// Normalize an Iranian mobile number to the DB shape (no leading zero — 9xxxxxxxxx).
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

// Data values below (nameFa / description / fullName) are user-facing and stay Persian
// because they render inside the UI. Code comments and log messages are English.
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
  { name: 'exams.view', category: 'exams', description: 'مشاهده آزمون‌ها و نتایج' },
  { name: 'attendance.view', category: 'attendance', description: 'مشاهده حضور و غیاب' },
  { name: 'reports.export', category: 'reports', description: 'خروجی گرفتن گزارش‌ها' },
  { name: 'participants.manage', category: 'courses', description: 'مدیریت شرکت‌کنندگان دوره‌ها' },
  { name: 'audit.view', category: 'audit', description: 'مشاهده گزارش رفت‌وآمد سیستم' },
];

const ADMIN_PERMISSIONS = [
  'users.manage', 'courses.manage', 'courses.view', 'exams.manage', 'exams.view', 'attendance.view', 'reports.export',
  'participants.manage', 'audit.view',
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
  console.log('[seed] Base roles and permissions are ready.');
}

async function createSuperAdmin() {
  const username = process.env.SUPER_ADMIN_USERNAME || 'superadmin';
  const phone = process.env.SUPER_ADMIN_PHONE;

  // The password is read from the encrypted value in `.env`; the plain value is
  // only accepted for an `.env` written by an older installer.
  const credential = resolveSuperAdminPassword();
  if (credential.source === 'SUPER_ADMIN_PASSWORD') {
    console.warn(
      '[seed] SUPER_ADMIN_PASSWORD is still stored in plain text; rotate it with ' +
        '`node scripts/rotate-super-admin-password.js --apply` and remove the plain value.',
    );
  }

  const existing = await prisma.user.findFirst({
    where: { roles: { some: { role: { name: 'SUPER_ADMIN' } } } },
  });
  if (existing) {
    // An existing super admin keeps its password: the seed never resets it.
    console.log('[seed] Super admin already exists; skipping.');
    return;
  }

  if (!credential.password) {
    // Creating an account without a password would leave an admin that cannot
    // log in, so the seed fails instead of writing a broken row.
    throw new Error(
      'No super-admin password is configured. Set SUPER_ADMIN_PASSWORD_ENCRYPTED in .env ' +
        '(scripts/install.sh writes it) and run the seed again.',
    );
  }

  let dbPhone = '9000000000';
  if (phone) {
    dbPhone = normalizePhone(phone) || dbPhone;
  }

  const passwordHash = await bcrypt.hash(credential.password, 10);
  const user = await prisma.user.create({
    data: {
      fullName: 'سوپر ادمین', // user-facing, shown in the UI
      phone: dbPhone,
      username,
      password: passwordHash,
      isActive: true,
      roles: { create: [{ role: { connect: { name: 'SUPER_ADMIN' } } }] },
    },
  });

  console.log(`[seed] Super admin created (id: ${user.id}, username: ${username}).`);
}

async function main() {
  await seedRbac();
  await createSuperAdmin();
  console.log('[seed] Done.');
}

main()
  .catch((e) => {
    console.error('[seed] Error:', e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
