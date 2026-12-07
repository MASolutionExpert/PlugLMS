-- PlugLMS — Stage 3: one attendance row per participant per course.
--
-- The attendance table could hold several rows for the same participant: the old write path did a
-- check-then-create, so two concurrent deliveries of the same `participant_joined` event both saw
-- "no row yet" and both inserted. This migration removes the duplicates — keeping the earliest
-- join, which is the moment the participant actually entered the room — and adds the unique
-- constraint that makes a duplicate impossible from now on.
--
-- The DDL mirrors the Prisma schema exactly (constraint name included), so a no-op
-- `prisma migrate diff` keeps schema and migrations in parity (charter 7.5).

DELETE FROM "course_attendance" a
USING "course_attendance" b
WHERE a."course_id" = b."course_id"
  AND a."phone" = b."phone"
  AND (a."joined_at" > b."joined_at" OR (a."joined_at" = b."joined_at" AND a."id" > b."id"));

CREATE UNIQUE INDEX "course_attendance_course_id_phone_key" ON "course_attendance"("course_id", "phone");
