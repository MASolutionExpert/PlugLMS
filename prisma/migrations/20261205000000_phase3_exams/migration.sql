-- PlugLMS — Phase 3: exam builder
-- One exam per course; questions are authored separately in display order; an attempt receives a
-- private snapshot order and stores the submitted answers for grading.
-- Additive only: no drops, no re-typed columns (charter 7.3).
-- The DDL below mirrors the Prisma schema exactly (unique/unique-index names included), so a
-- no-op `prisma migrate diff` keeps schema and migrations in parity (charter 7.5).

-- One exam per course: `exams.course_id` is UNIQUE and carries the FK, so the relation lives on
-- the Exam side and `courses` has no exam column.
CREATE TABLE "exams" (
  "id"                   SERIAL PRIMARY KEY,
  "course_id"            INTEGER NOT NULL,
  "title"                TEXT NOT NULL,
  "description"          TEXT,
  "status"               TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'scheduled', 'open')),
  "duration_seconds"     INTEGER NOT NULL DEFAULT 900,           -- total wall-clock limit in seconds
  "maximum_score"        INTEGER NOT NULL DEFAULT 100,
  "attempt_limit"        INTEGER NOT NULL DEFAULT 1,
  "time_limit_seconds"   INTEGER NOT NULL DEFAULT 900,           -- per-question time budget
  "shuffle_questions"    BOOLEAN NOT NULL DEFAULT true,
  "created_at"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"           TIMESTAMP(3) NOT NULL
);
ALTER TABLE "exams" ADD CONSTRAINT "exams_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "exams" ADD CONSTRAINT "exams_course_id_key" UNIQUE ("course_id");
CREATE INDEX "exams_status_idx" ON "exams" ("status");

-- ── exam questions ─────────────────────────────────────
-- `type` mirrors EXAM_QUESTION_TYPES at lib/exam.ts.
CREATE TABLE "exam_questions" (
  "id"              SERIAL PRIMARY KEY,
  "exam_id"         INTEGER NOT NULL,
  "position"        INTEGER NOT NULL,
  "prompt"          TEXT NOT NULL,
  "type"            TEXT NOT NULL,
  "score"           INTEGER NOT NULL,
  "reference"       TEXT,
  "explanation"     TEXT,
  "created_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"      TIMESTAMP(3) NOT NULL
);
ALTER TABLE "exam_questions" ADD CONSTRAINT "exam_questions_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "exam_questions" ADD CONSTRAINT "exam_questions_exam_id_position_key" UNIQUE ("exam_id", "position");
CREATE INDEX "exam_questions_exam_id_idx" ON "exam_questions" ("exam_id");

CREATE TABLE "exam_question_options" (
  "id"             SERIAL PRIMARY KEY,
  "question_id"    INTEGER NOT NULL,
  "label"          TEXT NOT NULL,
  "is_correct"     BOOLEAN NOT NULL DEFAULT false,
  "position"       INTEGER NOT NULL,
  "created_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "exam_question_options" ADD CONSTRAINT "exam_question_options_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "exam_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "exam_question_options" ADD CONSTRAINT "exam_question_options_question_id_position_key" UNIQUE ("question_id", "position");
CREATE INDEX "exam_question_options_question_id_is_correct_idx" ON "exam_question_options" ("question_id", "is_correct");

-- ── exam attempts ──────────────────────────────────────
-- `snapshot_order` stores the question ids in the order the participant saw them.
CREATE TABLE "exam_attempts" (
  "id"                SERIAL PRIMARY KEY,
  "exam_id"           INTEGER NOT NULL,
  "user_id"           INTEGER NOT NULL,
  "attempt_number"    INTEGER NOT NULL DEFAULT 1,
  "status"            TEXT NOT NULL DEFAULT 'in_progress' CHECK ("status" IN ('in_progress', 'submitted', 'graded')),
  "snapshot_order"    JSONB NOT NULL DEFAULT '[]',
  "awarded"           INTEGER,
  "total"             INTEGER,
  "submitted_at"      TIMESTAMP(3),
  "finished_at"       TIMESTAMP(3),
  "started_at"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"        TIMESTAMP(3) NOT NULL
);
ALTER TABLE "exam_attempts" ADD CONSTRAINT "exam_attempts_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "exam_attempts" ADD CONSTRAINT "exam_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "exam_attempts_exam_id_user_id_idx" ON "exam_attempts" ("exam_id", "user_id");
ALTER TABLE "exam_attempts" ADD CONSTRAINT "exam_attempts_exam_id_user_id_attempt_number_key" UNIQUE ("exam_id", "user_id", "attempt_number");

CREATE TABLE "exam_attempt_answers" (
  "id"          SERIAL PRIMARY KEY,
  "attempt_id"  INTEGER NOT NULL,
  "question_id" INTEGER NOT NULL,
  "answer"      JSONB NOT NULL DEFAULT '{}',
  "created_at"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"  TIMESTAMP(3) NOT NULL
);
ALTER TABLE "exam_attempt_answers" ADD CONSTRAINT "exam_attempt_answers_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "exam_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "exam_attempt_answers" ADD CONSTRAINT "exam_attempt_answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "exam_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "exam_attempt_answers" ADD CONSTRAINT "exam_attempt_answers_attempt_id_question_id_key" UNIQUE ("attempt_id", "question_id");

-- ══ Phase 3 permission seed (idempotent) ══════════════════
-- exams.view: view exams and exam results. exams.manage (create/update exam + questions) is
-- granted in the init migration's permission list; here the view permission is added and granted
-- to the operator role.
INSERT INTO "permissions" ("name", "category", "description") VALUES
  ('exams.view', 'exams', 'مشاهده آزمون‌ها و نتایج')
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r.id, p.id FROM "roles" r JOIN "permissions" p
  ON p.name = 'exams.view'
WHERE r.name = 'ADMIN'
ON CONFLICT DO NOTHING;
