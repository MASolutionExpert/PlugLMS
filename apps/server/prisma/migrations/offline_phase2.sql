-- ═══════════════════════════════════════════════════════════════
--  PlugLMS — مایگریشن آفلاین: افزودن جدول‌های فاز ۲ (دوره‌ها و شرکت‌کنندگان)
--  این فایل برای آپگرید دستی از v0.1.0-alpha.1 به فاز ۲ در نظر گرفته شده.
-- ═══════════════════════════════════════════════════════════════

-- دوره‌ها
CREATE TABLE IF NOT EXISTS "courses" (
  "id"          SERIAL PRIMARY KEY,
  "title"       TEXT NOT NULL,
  "description" TEXT,
  "status"      TEXT NOT NULL DEFAULT 'draft', -- draft | active | archived
  "room_id"     TEXT UNIQUE, -- شناسه اتاق در PlugNmeet (ساخته‌شده هنگام فعال‌سازی)
  "created_by"  INTEGER REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- شرکت‌کنندگان دوره (شماره‌های مجاز)
CREATE TABLE IF NOT EXISTS "course_participants" (
  "course_id"  INTEGER NOT NULL REFERENCES "courses"("id") ON DELETE CASCADE,
  "user_id"    INTEGER NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "added_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("course_id", "user_id")
);
