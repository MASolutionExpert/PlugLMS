-- PlugLMS — Stage 3: every participant join link gets a real expiry.
--
-- Links used to be issued without an expiry date, so a link that leaked (or was forwarded) stayed
-- valid forever. Existing links are given the documented default lifetime (72 hours, the value of
-- JOIN_LINK_TTL_HOURS) measured from the moment they were issued: a link that is older than that
-- is expired after this migration, and the operator can issue a fresh one from the course page
-- with the "لینک جدید" button.
UPDATE "course_access_tokens"
SET "expires_at" = "created_at" + INTERVAL '72 hours'
WHERE "expires_at" IS NULL;
