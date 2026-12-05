-- PlugLMS — Phase 2: courses and participants
-- Additive only: no drops, no renames. Adds phase-2 columns to the existing `courses` table
-- (created by the init migration) and introduces the per-phone access-token table.
-- Note: no IF NOT EXISTS here — this migration must fail loudly if its expected starting state
-- (the init migration's `courses` table) is missing.

-- ── courses: new phase-2 columns ────────────────────────────
ALTER TABLE "courses" ADD COLUMN     "room_ready"       BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "courses" ADD COLUMN     "max_participants" INTEGER NOT NULL DEFAULT 100;
ALTER TABLE "courses" ADD COLUMN     "starts_at"        TIMESTAMP(3);
ALTER TABLE "courses" ADD COLUMN     "ends_at"          TIMESTAMP(3);
CREATE INDEX "courses_status_idx" ON "courses"("status");

-- ── per-phone access links ──────────────────────────────────
-- FK is declared with an explicit name and ON UPDATE CASCADE to match Prisma's rendering
-- (inline REFERENCES would leave the name/update-rule at PostgreSQL defaults = drift).
CREATE TABLE "course_access_tokens" (
  "id"         SERIAL PRIMARY KEY,
  "course_id"  INTEGER NOT NULL,
  "phone"      TEXT NOT NULL,
  "token"      TEXT NOT NULL UNIQUE,
  "expires_at" TIMESTAMP(3),
  "used_at"    TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "course_access_tokens_course_id_phone_key" UNIQUE ("course_id", "phone")
);
ALTER TABLE "course_access_tokens" ADD CONSTRAINT "course_access_tokens_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "course_access_tokens_phone_idx" ON "course_access_tokens"("phone");

-- ══ Phase 2 permission seed (idempotent) ══════════════════
-- participants.manage: manage course participants (invite/import by phone).
-- Super admin gets it implicitly (RolesGuard grants full access); the operator role gets it
-- explicitly here. ON CONFLICT keeps this migration re-runnable/seed-idempotent.

INSERT INTO "permissions" ("name", "category", "description") VALUES
  ('participants.manage', 'courses', 'مدیریت شرکت‌کنندگان دوره‌ها')
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r.id, p.id FROM "roles" r JOIN "permissions" p
  ON p.name = 'participants.manage'
WHERE r.name = 'ADMIN'
ON CONFLICT DO NOTHING;
