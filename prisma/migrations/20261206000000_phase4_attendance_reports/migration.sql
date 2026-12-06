-- PlugLMS — Phase 4: attendance and reports
-- Additive only: no drops, no renames, no column type changes (charter 7.3).
-- Introduces the course attendance table. A row is written only when PlugNmeet tells us the
-- participant actually entered the room (the `participant_joined` webhook handled in
-- app/api/plugnmeet/webhook/route.ts), so there is no synthetic attendance and no fabricated
-- "absent" row.
-- The DDL below mirrors the Prisma schema exactly (unique/index/FK names included), so a no-op
-- `prisma migrate diff` keeps schema and migrations in parity (charter 7.5).

CREATE TABLE "course_attendance" (
  "id"          SERIAL PRIMARY KEY,
  "course_id"   INTEGER NOT NULL,
  "user_id"     INTEGER NOT NULL,
  "phone"       TEXT NOT NULL,
  "joined_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "source"      TEXT NOT NULL DEFAULT 'dashboard',
  "ip"          TEXT,
  "user_agent"  TEXT,
  "created_at"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "course_attendance" ADD CONSTRAINT "course_attendance_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_attendance" ADD CONSTRAINT "course_attendance_user_id_fkey"   FOREIGN KEY ("user_id")   REFERENCES "users"("id")   ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "course_attendance_course_id_user_id_joined_at_idx" ON "course_attendance"("course_id", "user_id", "joined_at");
CREATE INDEX "course_attendance_user_id_idx" ON "course_attendance"("user_id");
