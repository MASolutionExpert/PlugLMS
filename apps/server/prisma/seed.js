// PlugLMS — seed داده‌های اولیه
// اعمال مایگریشن آفلاین (ایجاد جداول + نقش‌ها + پرمیشن‌ها) سپس ساخت سوپر ادمین
const { PrismaClient } = require('@prisma/client');
const fs = require('fs');
const path = require('path');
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

async function applyMigrationFile(sqlFile) {
  const sqlPath = path.join(__dirname, 'migrations', sqlFile);
  if (!fs.existsSync(sqlPath)) return;
  const sql = fs.readFileSync(sqlPath, 'utf8');
  const statements = sql
    .split(/;\s*[\r\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('--'));
  for (const stmt of statements) {
    try {
      await prisma.$executeRawUnsafe(stmt);
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      if (!/already exists|duplicate key/i.test(msg)) {
        console.warn(`[seed] هشدار در اجرای دستور SQL: ${msg}`);
      }
    }
  }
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
  await applyMigrationFile('offline_init.sql');
  await applyMigrationFile('offline_phase2.sql');
  await createSuperAdmin();
  console.log('[seed] تکمیل شد.');
}

main()
  .catch((e) => {
    console.error('[seed] خطا:', e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
