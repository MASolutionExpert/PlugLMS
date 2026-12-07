-- Record a timed-out exam attempt as metadata next to the real score.
-- The column is additive: existing attempts keep their score and are marked as not timed out.
ALTER TABLE "exam_attempts" ADD COLUMN "timed_out" BOOLEAN NOT NULL DEFAULT false;
