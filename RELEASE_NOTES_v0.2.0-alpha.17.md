# PlugLMS v0.2.0-alpha.17 — Prerelease notes

**Date:** 2026-12-08
**Previous prerelease:** `v0.2.0-alpha.16`
**Status:** Prerelease — this build is for testing on a real server. It is **not** Stable; a version
becomes Stable only after the owner approves it on the production host.

---

## What this release changes

This prerelease closes the four findings of the stage 6 audit (root audit, findings in block 37,
evidence in block 58):

1. the charter and the documentation described framework versions that the project does not use;
2. `MAINTENANCE_ENABLED` accepted any value and silently enabled or disabled the housekeeping job;
3. `exams.time_limit_seconds` was persisted and exposed but never enforced — it duplicated
   `exams.duration_seconds`;
4. the browser client could not tell an expired access token from a refused session, so it cleared
   a valid session on a transient failure.

**Database change:** this release contains **one** migration, which drops the unused column
`exams.time_limit_seconds`. No data is rewritten: every value in that column was meaningless.
See "Compatibility notes" below for the rollback path.

### 1. The documentation matches the real framework versions

- `PROJECT_RULES.md` section 2 now states the versions the project actually runs on: **Next.js 16
  (App Router), React 19, Ant Design 5, TypeScript (strict)** (it said Next.js 15 / React 18).
- `README.md` shows the same stack line (`Next.js 16 (App Router)`, `React 19 + Ant Design 5`).
- `.github/skills/frontend-rtl.md` names React 19 instead of React 18.
- The installed versions are unchanged: `next 16.5.0`, `react`/`react-dom` `19.3.1`,
  `antd 5.21.4`, `typescript 5.9.3`, `prisma`/`@prisma/client` `7.10.1`, `zod ^3.23.8`.

### 2. `MAINTENANCE_ENABLED` is a strict flag

- The flag is now read by one parser (`parseMaintenanceEnabled` in `lib/maintenance.ts`):
  - unset (or empty) → the housekeeping job is **enabled** (the previous behaviour);
  - `true` / `false` (any case, surrounding spaces are ignored) → the flag is honoured;
  - **any other value is a hard error**: the application refuses to start instead of guessing.
- The value is asserted at startup like the other configuration values (`instrumentation.ts`):
  `MAINTENANCE_ENABLED`, the JWT secrets, `APP_ORIGIN`, `OTP_PEPPER` and `JOIN_LINK_TTL_HOURS` are
  now five checked settings.
- `.env.example` and `README.md` document the accepted values.

### 3. The unused `timeLimitSeconds` is gone, and the schema can no longer drift

- The column `exams.time_limit_seconds` is removed from `prisma/schema.prisma`, from the Zod
  schemas (`lib/validation.ts`), from the exam API (`app/api/courses/[id]/exam/route.ts`), from the
  server-side exam view (`lib/exams.ts`) and from the exam panel (`components/ExamPanel.tsx`).
- The new migration `20261208120000_stage6_drop_exam_time_limit_seconds` drops the column.
  **Forward plan (owner approved):** if a per-question timer is ever wanted, it comes back as a
  **new** column added by a **new** migration, together with the server-side enforcement it needs.
  This migration is one-way and is not reverted.
- **The CI pipeline now proves that the schema matches the migrations.** The job
  `installer-and-tools-image` applies every migration to a fresh PostgreSQL and then runs
  `prisma migrate diff --from-url <fresh-db> --to-schema-datamodel prisma/schema.prisma
  --exit-code`. A non-empty diff fails the build, so a release can no longer ship a schema that
  the migration set does not reproduce (charter 7.5 / 7.7).

### 4. The client tells an expired token from a refused session

- The API answers a rejected request with a machine-readable code next to the Persian message:
  - `TOKEN_EXPIRED` — the access token ran out; the client can rotate it with the refresh token;
  - `UNAUTHORIZED` — the session is missing, malformed, revoked or signed with another key;
  - `ACCOUNT_INACTIVE` — the account behind the token is not active anymore.
- The refresh endpoint answers the same way (`TOKEN_EXPIRED` for a refresh token that ran out,
  `UNAUTHORIZED` for one that is invalid or revoked) and no longer answers `500` when the request
  body is not JSON.
- The browser client (`lib/api-client.ts`) now:
  - rotates the token pair **only** on `TOKEN_EXPIRED`, and retries the failed request once;
  - clears the session and returns to the login page when the server explicitly refuses it;
  - **keeps** the session when the refresh request never reached the server (a network failure is
    not a refusal), and lets the request fail instead of logging the user out.

---

## What was tested

- `npm run typecheck` — passes (`tsc --noEmit`).
- `npm run build` — passes (`prisma generate` + `next build`).
- `npm test` — passes, including the new suites:
  - `lib/api-client.test.ts` — refresh on `TOKEN_EXPIRED`, session cleared on an explicit refusal,
    session kept on a network failure;
  - `lib/auth-guard.test.ts` — the 401 codes of the guard;
  - `lib/jwt.test.ts` — an expired token is reported as expired, a foreign one as invalid;
  - `lib/maintenance.test.ts` — the accepted and refused values of `MAINTENANCE_ENABLED`.
- `bash deploy/tests/run-installer-tests.sh` — passes (tag derivation, backup, tools-image pull and
  password rotation).
- `bash -n deploy/install.sh`, `bash -n deploy/tests/run-installer-tests.sh` — pass.

**Not tested in this environment:** a real container run. The cloud workspace has no Docker daemon
and no PostgreSQL server, so the migration from zero and the empty schema diff are **not** verified
here — the new CI step does exactly that on the GitHub runner, against a fresh `postgres:16-alpine`.
A real installation on a live server was not performed either.

---

## How to install / upgrade

The upgrade is done with the installer; it writes the new `.env` value, takes a database backup,
prepares PostgreSQL and pulls both images:

```bash
sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.17
```

or, with the interactive menu:

```bash
sudo bash deploy/install.sh --menu   # choose "Update to a newer image tag"
```

If you deploy with Docker Compose directly, pull **both** images and set the new value in `.env`:

```bash
# in .env
DATABASE_URL_CONTAINER=postgresql://pluglms:<password>@172.17.0.1:5432/pluglms?schema=public

IMAGE_TAG=0.2.0-alpha.17 docker compose pull
IMAGE_TAG=0.2.0-alpha.17 docker compose up -d
```

Images: `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.17` and
`ghcr.io/masolutionexpert/pluglms-tools:0.2.0-alpha.17`

### If the container does not start

The expected reasons are an incomplete `.env` (the `DATABASE_URL_CONTAINER` is missing when
Compose is started directly) or a PostgreSQL that does not accept the bridge address. Check the
logs:

```bash
docker compose logs migrate   # the migrations and the seed
docker compose logs app       # the application
```

---

## Compatibility notes

- **One migration:** `20261208120000_stage6_drop_exam_time_limit_seconds` drops
  `exams.time_limit_seconds`. The column was never read by the attempt logic, so no behaviour
  changes; the seed stays idempotent.
- **The installer moves to version 1.6.3** (only the default image tag changed; the scenarios are
  the same).
- **No new environment value and no new required configuration.** `MAINTENANCE_ENABLED` keeps its
  meaning and becomes stricter: an invalid value now stops the boot.
- **Upgrade path:** `0.2.0-alpha.16 → 0.2.0-alpha.17`, applied consistently to `package.json`,
  `package-lock.json`, `.env.example`, `docker-compose.yml`, `deploy/install.sh`, `README.md` and
  the fixtures of the installer harness.
- **Rollback:** rolling the image back alone is **not** enough, because the previous image reads
  the column that the migration dropped. Restore the database backup the installer took before the
  upgrade (`docker compose logs migrate` shows its path) and then run
  `sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.16`.

---

## What to test on the real server

1. Run the upgrade. The installer must report that it derived the tag from the latest release,
   took a backup and pulled both images.
2. The `migrate` container must finish with exit code `0` (`docker compose ps -a migrate`), and
   the app must come up healthy (`/api/health` answers `200` with `db: "up"`).
3. The exam builder must still work: create an exam with questions and run it. The per-question
   time budget is no longer part of the form (the attempt keeps its total duration).
4. The session handling must behave as described: sign in, let the access token expire and confirm
   that the app keeps working (it refreshes silently); then clear the stored refresh token and
   confirm that the app returns to the login page instead of looping.
5. The housekeeping flag: with `MAINTENANCE_ENABLED` unset or `true`, the prune must run; with an
   invalid value (for example `yes`), the application must refuse to start and say why.

---

## Next steps (from the audit)

Stage 6 closes the four findings of the audit. The remaining findings are still open and will be
delivered as separate prereleases, each with its own version.
