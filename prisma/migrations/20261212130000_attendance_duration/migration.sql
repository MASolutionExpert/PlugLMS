-- PlugLMS — Attendance: duration of presence (مدت زمان حضور).
--
-- Additive change only (charter 7.3): three new nullable/defaulted columns on course_attendance.
-- Existing rows keep their meaning; duration starts at 0 and is accumulated from real PlugNmeet
-- `participant_left` events going forward. No existing column or row is modified or dropped.
--
-- The DDL mirrors the Prisma schema exactly (column names and defaults included), so a no-op
-- `prisma migrate diff` keeps schema and migrations in parity (charter 7.5).

ALTER TABLE "course_attendance" ADD COLUMN "last_joined_at" TIMESTAMP(3);

ALTER TABLE "course_attendance" ADD COLUMN "left_at" TIMESTAMP(3);

ALTER TABLE "course_attendance" ADD COLUMN "duration_seconds" INTEGER NOT NULL DEFAULT 0;
