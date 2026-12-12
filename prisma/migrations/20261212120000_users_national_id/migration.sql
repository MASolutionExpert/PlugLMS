-- PlugLMS — Users: national ID (کد ملی).
--
-- The Iranian national ID is the natural unique identifier of a user across the whole system, so
-- it becomes a unique, nullable column. It is nullable because staff accounts seeded before this
-- change (and the legacy phone-only import) have no national ID yet; existing rows are never
-- backfilled with fabricated values (charter 3 / 7.3 — additive change only).
--
-- The DDL mirrors the Prisma schema exactly (constraint name included), so a no-op
-- `prisma migrate diff` keeps schema and migrations in parity (charter 7.5).

ALTER TABLE "users" ADD COLUMN "national_id" TEXT;

CREATE UNIQUE INDEX "users_national_id_key" ON "users"("national_id");
