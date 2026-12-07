-- Soft delete for exam questions: a removed question keeps its row (and therefore the answers and
-- scores of the attempts that already saw it) and is hidden from the exam UI and from new attempts.
ALTER TABLE "exam_questions" ADD COLUMN "archived_at" TIMESTAMP(3);
