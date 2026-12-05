-- PlugLMS — Initial migration (phase 1)
-- Applied by `prisma migrate deploy` onto a fresh PostgreSQL.
-- Data values below are user-facing and intentionally stay Persian (they render in the UI).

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
  "role_id"       INTEGER NOT NULL REFERENCES "roles"("id") ON DELETE CASCADE,
  "permission_id" INTEGER NOT NULL REFERENCES "permissions"("id") ON DELETE CASCADE,
  "created_at"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("role_id", "permission_id")
);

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
  "user_id" INTEGER NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role_id" INTEGER NOT NULL REFERENCES "roles"("id") ON DELETE CASCADE,
  PRIMARY KEY ("user_id", "role_id")
);

-- ── SMS one-time passcodes ─────────────────────────────────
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

-- ── Audit log ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id"         SERIAL PRIMARY KEY,
  "user_id"    INTEGER REFERENCES "users"("id") ON DELETE SET NULL,
  "action"     TEXT NOT NULL,
  "entity"     TEXT,
  "entity_id"  INTEGER,
  "ip"         TEXT,
  "user_agent" TEXT,
  "meta"       JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "audit_logs_created_at_idx" ON "audit_logs"("created_at");
CREATE INDEX IF NOT EXISTS "audit_logs_user_id_idx" ON "audit_logs"("user_id");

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
  "user_id"    INTEGER NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" TEXT NOT NULL UNIQUE,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "refresh_tokens_user_id_idx" ON "refresh_tokens"("user_id");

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
  "created_by"  INTEGER REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "course_participants" (
  "course_id"  INTEGER NOT NULL REFERENCES "courses"("id") ON DELETE CASCADE,
  "user_id"    INTEGER NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "added_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("course_id", "user_id")
);
