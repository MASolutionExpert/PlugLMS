# PlugLMS v0.2.0-alpha.7 — Prerelease notes

**Status:** Prerelease. The owner installs and tests this build on the real server; it becomes
Stable/Latest only after that approval (PROJECT_RULES §1).

**Base:** tag `v0.2.0-alpha.6`. This build continues Phase 5 (cleanup & hardening). It contains
**no database migration** — no new migration file, no schema edit, no destructive change. The only
additions are a housekeeping module, one API route, the Next.js instrumentation hook that schedules
the housekeeping, and a super-admin button on the Settings tab. The release gates (`npm run build`,
`npm run typecheck`, `npm test`) were run green on this commit (9 suites / 67 tests).

## What to build

### Data-retention housekeeping (closes the open limitation from alpha.6)
The alpha.6 notes listed `refresh_tokens`, `otp_codes` and expired `exam_attempts` as records that
were "pruned only by application logic"; an opportunistic housekeeping job was still outstanding.
This build delivers it.

- `lib/retention.ts` defines the retention rules as pure, unit-testable predicates:
  - **OTP codes** are removed when expired (`expiresAt < now`) **or** already consumed (`isUsed`).
    A fresh unused code always survives — a participant mid-login is never interrupted.
  - **Refresh tokens** are removed when expired **or** revoked (logout, password change, role
    change). A live token always survives.
  - **Exam attempts** are removed when `status != 'in_progress'` **and** `finishedAt` is older than
    the retention window (default **90 days**, `DEFAULT_EXAM_ATTEMPT_RETENTION_DAYS`). An attempt
    that is still in progress is never deleted, whatever its age. With the boundary marker
    `UNKNOWN_ATTEMPT_CUTOFF`, an un-stamped finished attempt may also be reclaimed; the default
    boundary keeps it so no recorded score is silently dropped.
- `pruneExpiredRecords` runs the three `deleteMany` statements **independently rather than inside
  one transaction**: each is idempotent, so a prune interrupted halfway resumes on the next run
  instead of rolling back nothing.
- `instrumentation.ts` starts the prune on a timer at server boot (every
  `MAINTENANCE_INTERVAL_HOURS` hours, default 6; set `MAINTENANCE_ENABLED=false` to disable). The
  timer is stored on `globalThis`, so a dev hot-reload does not stack parallel timers, and it is
  `unref()`'d so it never keeps the process alive by itself. The hook is skipped on the edge runtime
  and during `phase-production-build`.
- Every run writes exactly one log line (total reclaimed, or "nothing to reclaim"); failures are
  logged and swallowed so housekeeping can never take the app down.
- `POST /api/maintenance/prune` (**super-admin only**, enforced in the handler) runs the same prune
  on demand, records `run_maintenance` in the audit log with the per-table counts, and is exposed by
  a **«اجرای نگهداشت اکنون»** button on the Settings tab that shows the counts of the last run.

## What to test on the real server

1. Deploy with `IMAGE_TAG=0.2.0-alpha.7` (or build locally). The container command
   (`prisma migrate deploy → seed → next start`) is unchanged; on boot, look for one
   `[maintenance] scheduled prune:` line in the logs.
2. **OTP codes are protected:** request an OTP for a test participant but do not verify it yet.
   Press «اجرای نگهداشت اکنون» from the Settings tab as super admin. Confirm the fresh code still
   verifies successfully afterwards (the prune must not have touched it).
3. Consume an OTP (login with it), then run the prune again; the consumed row is reclaimed. Repeat
   and confirm the second run no longer reports it.
4. **Refresh tokens are protected:** log in and, before the access token expires, run the prune.
   Confirm the session still works and can still be refreshed. Then log out and run the prune; the
   revoked token is reclaimed.
5. **In-progress exam attempts are protected:** start an exam as a participant, run the prune, and
   confirm the attempt is still open and can be submitted. Then submit and run the prune: the graded
   attempt must survive (it is younger than 90 days).
6. **Role check:** call `POST /api/maintenance/prune` with an operator account; expect `403`
   («فقط سوپر ادمین می‌تواند نگهداشت داده‌ها را اجرا کند») and that the call does not appear in the
   audit log.
7. **Unauthenticated call:** `POST /api/maintenance/prune` without a token returns `401`.
8. **Audit:** the successful super-admin call appears in the Audit tab with action
   `run_maintenance` and the per-table counts in the meta column.
9. Confirm `npm test` and `npm run build` are green on the release commit.

## Upgrade / installation notes

- Pull `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.7` (set `IMAGE_TAG` in `docker-compose.yml` or
  run `bash deploy/install.sh`, which pins the same tag).
- No manual SQL. **No migration is included**; the container command is unchanged.
- Add `MAINTENANCE_INTERVAL_HOURS=6` to your `.env` (or leave it out to take the default). Setting
  `MAINTENANCE_ENABLED=false` disables the scheduled prune; the manual button still works.
- Nothing is dropped or renamed; the change is additive. Anyone running alpha.6 can roll back by
  resetting `IMAGE_TAG`.

## Known limitations (intentional, not defects)

- The housekeeping runs inside the Next.js server process (one container, no separate cron/worker);
  the interval is therefore not sub-hour precise. For stricter cadences, point an external scheduler
  at `POST /api/maintenance/prune`.
- The default 90-day exam-attempt window is conservative; a stricter policy needs an owner decision
  (and a release note), not a silent change.
- The prune is not yet wired into CI; a future improvement can assert the retention predicates
  against a real database in addition to the unit tests.
