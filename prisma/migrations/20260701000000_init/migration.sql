-- PlugLMS — Initial migration (phase 1)
-- Applied by `prisma migrate deploy` onto a fresh PostgreSQL.
-- Data values below are user-facing and intentionally stay Persian (they render in the UI).
--
-- Prisma-parity notes (so `prisma migrate diff` stays empty, charter 7.5):
--   * Foreign keys are declared with explicit `*_fkey` names and `ON DELETE ... ON UPDATE CASCADE`
--     exactly as Prisma renders them from the schema. Inline `REFERENCES` would leave the FK
--     name and update-rule at PostgreSQL defaults, which Prisma reports as drift.
--   * `audit_logs.meta` is nullable (`Json?` in the schema) with a `'{}'` default.
--
-- The first (init) migration keeps `CREATE TABLE IF NOT EXISTS` to tolerate a pre-existing
-- partial database; later migrations must not.

-- ── RBAC: roles ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "roles" (
  "id"          SERIAL PRIMARY KEY,
  "name"        TEXT NOT NULL UNIQUE,
  "name_fa"     TEXT NOT NULL,
  "description" TEXT,
  "is_system"   BOOLEAN NOT NULL DEFAULT false,
  "created_at"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ── RBAC: permissions ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS "permissions" (
  "id"          SERIAL PRIMARY KEY,
  "name"        TEXT NOT NULL UNIQUE,
  "description" TEXT,
  "category"    TEXT
);

-- ── RBAC: role-permission join ──────────────────────────────
CREATE TABLE IF NOT EXISTS "role_permissions" (
  "role_id"       INTEGER NOT NULL,
  "permission_id" INTEGER NOT NULL,
  "created_at"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("role_id", "permission_id")
);
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey"       FOREIGN KEY ("role_id")       REFERENCES "roles"("id")       ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Users ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "users" (
  "id"             SERIAL PRIMARY KEY,
  "full_name"      TEXT NOT NULL,
  "phone"          TEXT NOT NULL UNIQUE,
  "username"       TEXT UNIQUE,
  "email"          TEXT UNIQUE,
  "password"       TEXT,
  "is_active"      BOOLEAN NOT NULL DEFAULT true,
  "last_login_at"  TIMESTAMP(3),
  "created_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ── User-role join ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "user_roles" (
  "user_id" INTEGER NOT NULL,
  "role_id" INTEGER NOT NULL,
  PRIMARY KEY ("user_id", "role_id")
);
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── SMS one-time passcodes ─────────────────────────────────
-- `phone` references the unique `users.phone` (one-to-one, matching the schema relation).
CREATE TABLE IF NOT EXISTS "otp_codes" (
  "id"           SERIAL PRIMARY KEY,
  "phone"        TEXT NOT NULL,
  "code_hash"    TEXT NOT NULL,
  "attempts"     INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 5,
  "expires_at"   TIMESTAMP(3) NOT NULL,
  "is_used"      BOOLEAN NOT NULL DEFAULT false,
  "created_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "otp_codes_phone_idx" ON "otp_codes"("phone");
ALTER TABLE "otp_codes" ADD CONSTRAINT "otp_codes_phone_fkey" FOREIGN KEY ("phone") REFERENCES "users"("phone") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Audit log ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id"         SERIAL PRIMARY KEY,
  "user_id"    INTEGER,
  "action"     TEXT NOT NULL,
  "entity"     TEXT,
  "entity_id"  INTEGER,
  "ip"         TEXT,
  "user_agent" TEXT,
  "meta"       JSONB DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "audit_logs_created_at_idx" ON "audit_logs"("created_at");
CREATE INDEX IF NOT EXISTS "audit_logs_user_id_idx" ON "audit_logs"("user_id");
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── System settings ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "settings" (
  "id"         SERIAL PRIMARY KEY,
  "key"        TEXT NOT NULL UNIQUE,
  "value"      TEXT NOT NULL,
  "is_secret"  BOOLEAN NOT NULL DEFAULT false,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ── Refresh tokens ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "refresh_tokens" (
  "id"         SERIAL PRIMARY KEY,
  "user_id"    INTEGER NOT NULL,
  "token_hash" TEXT NOT NULL UNIQUE,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "refresh_tokens_user_id_idx" ON "refresh_tokens"("user_id");
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ══ RBAC seed data ════════════════════════════════════════

INSERT INTO "roles" ("name", "name_fa", "description", "is_system") VALUES
  ('SUPER_ADMIN', 'سوپر ادمین', 'دسترسی کامل به همه بخش‌ها', true),
  ('ADMIN', 'اپراتور', 'مدیریت دوره‌ها، آزمون‌ها، حضور و گزارش‌ها', true),
  ('PARTICIPANT', 'کاربر', 'کاربر سازمانی که با تأیید پیامکی وارد می‌شود', true)
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "permissions" ("name", "category", "description") VALUES
  ('users.manage',     'users',     'مدیریت کاربران (ایجاد، ویرایش، غیرفعال‌سازی)'),
  ('roles.manage',     'users',     'مدیریت نقش‌ها و پرمیشن‌ها'),
  ('settings.manage',  'settings',  'مدیریت تنظیمات سیستم'),
  ('courses.manage',   'courses',   'ایجاد و مدیریت دوره‌ها'),
  ('courses.view',     'courses',   'مشاهده دوره‌ها'),
  ('exams.manage',     'exams',     'ایجاد و مدیریت آزمون‌ها'),
  ('attendance.view',  'attendance','مشاهده حضور و غیاب'),
  ('reports.export',   'reports',   'خروجی گرفتن گزارش‌ها')
ON CONFLICT ("name") DO NOTHING;

-- Super admin: all permissions
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r.id, p.id FROM "roles" r CROSS JOIN "permissions" p
WHERE r.name = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;

-- Operator permissions
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r.id, p.id FROM "roles" r JOIN "permissions" p
  ON p.name IN ('users.manage', 'courses.manage', 'courses.view', 'exams.manage', 'attendance.view', 'reports.export')
WHERE r.name = 'ADMIN'
ON CONFLICT DO NOTHING;

-- ══ Phase 2: courses and participants ══════════════════════

CREATE TABLE IF NOT EXISTS "courses" (
  "id"          SERIAL PRIMARY KEY,
  "title"       TEXT NOT NULL,
  "description" TEXT,
  "status"      TEXT NOT NULL DEFAULT 'draft',
  "room_id"     TEXT UNIQUE,
  "created_by"  INTEGER,
  "created_at"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "courses" ADD CONSTRAINT "courses_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "course_participants" (
  "course_id"  INTEGER NOT NULL,
  "user_id"    INTEGER NOT NULL,
  "added_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("course_id", "user_id")
);
ALTER TABLE "course_participants" ADD CONSTRAINT "course_participants_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_participants" ADD CONSTRAINT "course_participants_user_id_fkey"   FOREIGN KEY ("user_id")   REFERENCES "users"("id")   ON DELETE CASCADE ON UPDATE CASCADE;
