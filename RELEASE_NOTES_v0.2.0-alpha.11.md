# PlugLMS v0.2.0-alpha.11 — Prerelease notes

**Date:** 2026-12-07
**Previous prerelease:** `v0.2.0-alpha.10`
**Status:** Prerelease — this build is for testing on a real server. It is **not** Stable; a version
becomes Stable only after the owner approves it on the production host.

---

## What this release changes

This is the **second remediation step** of the root-cause audit. It closes the silent data-loss
paths, fixes the exam score that a timeout used to destroy, protects the OTP hash with a pepper
and makes the public origin a configuration value instead of a request header.

### 1. The prune can no longer delete exam attempts by accident

The housekeeping job inside the container removes records that can no longer be used: expired or
consumed OTP challenges, refresh tokens that were expired or revoked, and — this is the new part
— **old finished exam attempts**.

The attempt prune is now an **explicit, opt-in policy**:

- `EXAM_ATTEMPT_RETENTION_DAYS` is the switch. When it is unset or empty, **finished attempts are
  never deleted** — the retention window of an exam is a decision of the owner, not a default of the
  application.
- `MAINTENANCE_DRY_RUN=true` turns every delete into a count: the run reports exactly what it
  would reclaim and removes nothing. Set it back to `false` to let it actually prune.
- Guarded rows are never touched: an `in_progress` attempt is always kept, and an attempt whose
  `finishedAt` was never written keeps its score row (the undocumented "unknown" boundary is only
  applied when it is asked for explicitly).
- The prune result is logged as `removed` / `would remove`, with the dry-run marker, so the log
  says what happened instead of staying silent.

New unit tests cover the predicates (expired OTP codes, revoked refresh tokens, the attempt
boundary and its guards) and the maintenance harness (dry-run counts, the disabled-attempt-prune
switch).

### 2. A removed exam question is archived, not deleted

Deleting a question used to delete its row — and with it the answers and the score of every
attempt that had already seen it. The delete endpoint now **archives** the question
(`archivedAt`):

- The row stays, so the attempts that already saw the question keep their answers and their score.
- Archived questions are hidden from the exam UI and from **new** attempts; the API answers `409`
  when a question is deleted twice.
- The question order is no longer renumbered. A new question is appended with
  `position = max(position) + 1` (archived questions included), so the positions of the existing
  questions never change behind the back of a running attempt.

### 3. The exam snapshot uses stable question ids

The attempt snapshot stored the question **positions**, so renumbering or archiving could shift a
running attempt onto the wrong question. The snapshot is now **version 2** and stores the question
ids:

```json
{ "version": 2, "questionIds": [12, 9, 15] }
```

An attempt that was started with the old version 1 snapshot (index-based) is migrated on resume:
the stored order is resolved against the ids that were still valid, so an attempt in progress
across this upgrade continues with the questions it was actually showing.

### 4. A timed-out attempt keeps its real score

When the time ran out, the attempt was stored with `awarded = 0`, whatever the participant had
actually answered. Now the score of the answers that were given is computed and stored, and the
timeout is recorded **next to the score** as metadata (`timedOut`, new column `timed_out`):

- The response of the submit endpoint reports `timedOut` together with `awarded` and `total`.
- The participant panel submits automatically when the countdown reaches zero, and shows the
  timeout as a separate badge — the score is no longer silently zeroed.

Existing attempts keep their old score: the column is additive and defaults to `false`.

### 5. The OTP hash is protected by a pepper

The OTP code was stored as a plain SHA-256 hash. Six digits is a tiny key space, so a database
dump allowed every outstanding code to be brute-forced offline. The hash is now an **HMAC-SHA-256
over a server-side pepper** (`OTP_PEPPER`):

- The pepper is never stored and never leaves the server.
- The application **refuses to start** in production without it (at least 16 characters, and the
  `CHANGE_ME` placeholder from `.env.example` is rejected). There is no built-in fallback.
- The installer generates a random pepper when the `.env` has none, and validates the value before
  it starts the stack.

### 6. `APP_ORIGIN` is a configuration value

Participant links were built from the `Origin` / `Host` header of the incoming request, so the
public address of the deployment was whatever the caller claimed. The origin now comes from the
configuration:

- `APP_ORIGIN` is **mandatory in production**; the application fails fast at startup (the
  instrumentation hook) and the link builder refuses to use a request header. The header fallback
  only remains in development.
- The value must be an absolute `http(s)` URL; the installer checks it and asks for the real
  domain instead of guessing from the request.

---

## What was tested

- `npm run build` — passes (`prisma generate` + `next build`).
- `npm run typecheck` — passes (`tsc --noEmit`).
- `npm test` — passes: **12 suites, 101 tests** (new: `lib/crypto.test.ts`, `lib/exams.test.ts`).
- `bash -n deploy/install.sh` — passes (syntax check).

### Database verification (real PostgreSQL)

The two schema changes were verified against a **real PostgreSQL instance** (an embedded
PostgreSQL server, not SQLite and not an inspection of the SQL):

1. `prisma migrate deploy` on a **fresh database** applied all migrations from zero.
2. `npm run db:seed` ran twice — the second run was a no-op.
3. `prisma migrate deploy` again reported `No pending migrations to apply.`
4. `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma` reported
   `No difference detected.` — the migrations reproduce the schema exactly.

**Not tested in this environment:** a real installation on a live server. The cloud workspace has no
Docker daemon, so the container boot, the health probe and the installer menu were not exercised
against a real host. Please run the upgrade on the test server and confirm that the app comes up
healthy and that a login works.

---

## How to install / upgrade

Two new environment values are needed in production. The installer takes care of both:

- `OTP_PEPPER` — generated automatically if the `.env` has none (pending OTP codes stop working
  after the rotation, which is intended).
- `APP_ORIGIN` — the public base URL. The installer pre-fills it with the detected host address
  and asks for the real domain. Set it to the address the participants actually use, for example
  `https://lms.example.com`.

```bash
sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.11
```

or, with the interactive menu:

```bash
sudo bash deploy/install.sh --menu   # choose "Update to a newer image tag"
```

If you deploy with Docker Compose directly:

```bash
IMAGE_TAG=0.2.0-alpha.11 docker compose pull && IMAGE_TAG=0.2.0-alpha.11 docker compose up -d
```

Image: `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.11`

### If the container does not start

The only expected reason is an unusable `.env`. Check the log:

```bash
docker compose logs app
```

A message such as `APP_ORIGIN is not configured` or `OTP_PEPPER is not configured` means the value
has to be added to `.env`. Generate a pepper with:

```bash
openssl rand -base64 48 | tr -dc 'A-Za-z0-9._-' | head -c 40
```

### Trying the attempt prune safely

The attempt prune is off by default. To see what it would reclaim before it removes anything:

```bash
# in .env
EXAM_ATTEMPT_RETENTION_DAYS=90
MAINTENANCE_DRY_RUN=true
```

Restart the container, read the `[maintenance] dry-run prune would remove …` line in the log, and
then set `MAINTENANCE_DRY_RUN=false` to let it actually prune.

---

## Compatibility notes

- **Two additive migrations**, both applied automatically by the container startup command
  (`prisma migrate deploy → seed → next start`):
  - `20261207000000_phase5_question_archive` — adds the nullable column `archived_at` to
    `exam_questions`.
  - `20261207010000_phase5_attempt_timeout` — adds the column `timed_out` to `exam_attempts`
    (`NOT NULL DEFAULT false`).
  - No data is dropped, no column is renamed, no type is narrowed; both migrations fail loudly if
    their expected state is missing.
- **The data is kept.** Nothing is deleted by this release: the prune of exam attempts stays
  disabled until `EXAM_ATTEMPT_RETENTION_DAYS` is set, and the questions that were deleted through
  the old API are still in the database (with `archivedAt` set only for the ones deleted from now
  on — the rows deleted before this release cannot be restored).
- **Existing sessions stay valid.** The JWT secrets are unchanged.
- **Pending OTP codes:** after the pepper is generated, the codes that were sent before the upgrade
  no longer verify and have to be requested again.
- **Upgrade path:** `0.2.0-alpha.10 → 0.2.0-alpha.11`, applied consistently to `package.json`,
  `package-lock.json`, `.env.example`, `docker-compose.yml`, `deploy/install.sh` and `README.md`.
- **Rollback:** `sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.10` restores the
  previous image. The two columns stay in the database — the older application ignores them, and
  Prisma does not remove a column on its own, so no data is lost by rolling back.

---

## What to test on the real server

1. The container comes up healthy and the super admin can sign in (`/api/health`).
2. A participant can request an OTP, verify it and reach the dashboard.
3. An exam can be built, a question can be deleted, and the attempt that is already running keeps
   showing the same questions.
4. An exam that is answered after the time ran out shows the real score and the timeout badge.
5. `MAINTENANCE_DRY_RUN=true` produces a `would remove` log line and deletes nothing; with the
   attempt prune disabled (no `EXAM_ATTEMPT_RETENTION_DAYS`) the line reports that the attempt
   prune is switched off.

---

## Next steps (from the audit)

This release covers **stage 2** of the audit (plus the `APP_ORIGIN` and OTP-pepper work that the
stages 3 and 4 asked for). The remaining findings are still open and will be delivered as
separate prereleases, each with its own version:

1. ~~Stage 1 — remove the hardcoded JWT fallback secrets~~ *(v0.2.0-alpha.10)*.
2. ~~Stage 2 — retention and cleanup of the data that is written but never removed~~ *(this
   release)*.
3. Stage 3 — enforce the origin on the state-changing endpoints (same-origin check), so a
   cross-site request cannot use a valid session.
4. Stage 4 — OTP handling: a bounded number of attempts and a uniform response for "unknown phone"
   and "wrong code", so the endpoint cannot be used to test which phone numbers exist.

Please report the result of the upgrade on the test server, in particular whether the container
started normally and whether the super admin can sign in.
