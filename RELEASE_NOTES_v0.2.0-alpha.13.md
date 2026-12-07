# PlugLMS v0.2.0-alpha.13 — Prerelease notes

**Date:** 2026-12-07
**Previous prerelease:** `v0.2.0-alpha.12`
**Status:** Prerelease — this build is for testing on a real server. It is **not** Stable; a version
becomes Stable only after the owner approves it on the production host.

---

## What this release changes

This is the **fourth remediation step** of the root-cause audit (stage 4 — performance and query
bounds). The course report and the exam view are paged in the database, the decrypted settings are
cached, the health endpoint checks the database, and every exam score is measured by one shared
helper.

**No database change:** this release contains no schema change and therefore no migration. No new
environment value is needed either — the upgrade is a normal image upgrade.

### 1. The course report is paged in the database

The course report loaded **every** participant of the course, joined the attendance of every
participant and read the exam score of every participant — in one request and in one answer. On a
large course this was slow, used a lot of memory and pushed a large JSON payload to the browser.

- `GET /api/courses/[id]/report` now takes a `cursor` and a `limit` (default `50`, capped at `100`)
  and answers with one page of participants plus `nextCursor`.
- The page is fetched with a **keyset query** on `course_participants`
  (`ORDER BY added_at ASC, user_id ASC`, cursor `(course_id, user_id)`), so a participant is never
  skipped or repeated while the user pages through the list — even when somebody joins the course
  in the meantime. One extra row is read to find out whether a next page exists.
- The **summary always describes the whole course**, not the current page: the participant count,
  the attendance, the attendance rate, the number of graded attempts, the average score and the
  average percentage are computed by the database (`count` / `groupBy`), so they stay identical on
  every page.
- The export (`GET /api/courses/[id]/report/export`) walks **all** pages and therefore still
  contains every participant in the CSV and in the XLSX file.
- The report panel of the course page shows the new «صفحه قبلی» / «صفحه بعدی» (previous / next
  page) controls and the number of the current page.

### 2. The exam view is paged in the database

The exam tab loaded **all** questions, **all** archived questions and **all** attempts of the
exam in a single request.

- `GET /api/courses/[id]/exam` now accepts `questionsCursor` / `questionsLimit`,
  `archivedCursor` / `archivedLimit` and `attemptsCursor` / `attemptsLimit`. The three lists have
  **three independent cursors**, so paging in one list does not move the others.
- The questions and the archived questions are paged by their position, the attempts by their id
  (`ORDER BY submitted_at DESC, id DESC`).
- The counters of the exam — the number of questions, the number of archived questions, the
  number of attempts, the number of graded attempts and the score of the latest attempt — are
  computed by the database over the whole exam and stay constant while paging.
- A malformed cursor or limit is refused with the Persian message
  «پارامتر صفحه نامعتبر است» instead of being ignored.

### 3. The exam attempts are listed

The exam panel now shows a **«تلاش‌های آزمون»** (exam attempts) table: who took the exam, when,
the number of the attempt, its state and the score with its percentage. The table is paged with
the same Persian controls as the questions.

### 4. The decrypted settings are cached

Every settings request decrypted the stored secrets again, with the AES-256-GCM key, on every
call. The decrypted settings are now cached in memory for **60 seconds**.

- Concurrent readers share **one** load, so a burst of requests does not decrypt the same secrets
  again and again.
- Every write (`saveSmsSettings`, `savePlugnmeetSettings`) **invalidates** the cache, so a new
  setting is used immediately — the cache never serves a value that was just replaced.
- A secret that cannot be decrypted (wrong `SETTINGS_ENCRYPTION_KEY`, damaged value) raises a
  `SettingsDecryptionError` and the settings are **not** served. The application fails closed: a
  partially readable configuration is never presented as a working one, and the error is not
  swallowed.

### 5. The health endpoint checks the database

`GET /api/health` only checked that the process was alive: it answered `200` even when the
database was gone, so a broken instance looked healthy to the installer and to the monitoring.

- The endpoint now probes the database. When the database answers, it replies `200` with
  `status: "ok"` and `db: "up"`; when it does not, it replies **`503`** with `status: "error"` and
  `db: "down"`.
- The installer waits for this endpoint after an update, so a container that cannot reach the
  database is now reported as a failed update instead of a successful one.

### 6. One shared score denominator

The score of an attempt was computed in several places, each of them with its own idea of the
denominator: the sum of the question points, the total recorded with the attempt or the maximum
score of the exam. The same attempt could therefore show two different percentages in two tabs.

- `lib/exam.ts` now exports the shared helpers `examDenominator`, `attemptDenominator`,
  `examPercentage` and `examScore`. The denominator is the **advertised maximum score** of the
  exam; the total recorded with the attempt wins over the current maximum score, because it is
  the scale the participant was actually examined on.
- `scoreExam` is unchanged — it still scores the raw questions — and `examScore` maps its raw
  result onto the scale of the exam.
- The exam view, the participant summary and the course report all use the same helper, so one
  attempt has exactly one score everywhere.

---

## What was tested

- `npm run typecheck` — passes (`tsc --noEmit`).
- `npm run build` — passes (`prisma generate` + `next build`, 21 pages).
- `npm test` — passes: **18 suites, 160 tests** (new: `lib/exam-view.test.ts`,
  `lib/reports.test.ts`, `lib/settings.test.ts`; extended: `lib/exam.test.ts`).
- `bash -n deploy/install.sh` — passes (syntax check).

The new tests pin the behaviour that could otherwise drift silently: the score helpers (the
denominator, the percentage, the mapping onto the scale of the exam), the settings cache (one load
for several readers, the shared load of concurrent readers, the invalidation after a write, the
fail-closed behaviour of a secret that cannot be decrypted) and both paged views (the cursor of
the next page, the page size that is capped at `100`, the summary of the whole course and the
rejection of a malformed page parameter).

**Not tested in this environment:** a real installation on a live server. The cloud workspace has no
Docker daemon, so the container boot, the health probe against a running PostgreSQL and the
installer menu were not exercised against a real host. Please run the upgrade on the test server
and confirm that the app comes up healthy and that a login works.

---

## How to install / upgrade

Nothing has to be configured: there is no new environment value and no migration.

```bash
sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.13
```

or, with the interactive menu:

```bash
sudo bash deploy/install.sh --menu   # choose "Update to a newer image tag"
```

If you deploy with Docker Compose directly:

```bash
IMAGE_TAG=0.2.0-alpha.13 docker compose pull && IMAGE_TAG=0.2.0-alpha.13 docker compose up -d
```

Image: `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.13`

### If the container does not start

The only expected reason is an unusable `.env` (the same reasons as in the previous releases). Check
the log:

```bash
docker compose logs app
```

---

## Compatibility notes

- **No migration.** `prisma/schema.prisma` is unchanged, so the container startup
  (`prisma migrate deploy → seed → next start`) has nothing new to apply and no data is rewritten.
- **No new environment value.** The existing `.env` of the server stays valid.
- **The data is untouched.** The caches live in the memory of the process and are gone after a
  restart; nothing is stored in the database.
- **The API grew two parameters.** The report endpoint accepts `cursor` and `limit`, the exam
  endpoint accepts the six page parameters. Older clients that send no parameter still receive the
  first page (default `50` rows) — they simply no longer receive the whole list in one answer.
- **Upgrade path:** `0.2.0-alpha.12 → 0.2.0-alpha.13`, applied consistently to `package.json`,
  `package-lock.json`, `.env.example`, `docker-compose.yml`, `deploy/install.sh` and `README.md`.
- **Rollback:** `sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.12` restores the
  previous image. Nothing has to be undone in the database.

---

## What to test on the real server

1. The container comes up healthy and the super admin can sign in (`/api/health` answers `200`
   with `db: "up"`).
2. Open a course with many participants and page through the report with «صفحه بعدی»: no
   participant is skipped or repeated, and the numbers of the summary stay the same on every page.
3. Export the report as CSV and as XLSX and confirm that **all** participants are in the file, not
   only the first page.
4. Open the exam tab of a course with many questions and attempts: the questions, the archived
   questions and the attempts page independently, the «تلاش‌های آزمون» table shows the score and
   the percentage of every attempt of the page, and the counters do not change while paging.
5. Save the SMS or the PlugNmeet settings, reload the settings page and use the service: the new
   value is used immediately (the cache was invalidated by the write).
6. Stop PostgreSQL and call `/api/health`: it must answer `503` with `db: "down"`, and the
   installer must report the update as failed.

---

## Next steps (from the audit)

This release covers **stage 4** of the audit (the query bounds: the paged course report and exam
view, the cached settings, the database-aware health check and the shared score denominator). The
remaining findings are still open and will be delivered as separate prereleases, each with its own
version:

1. ~~Stage 1 — remove the hardcoded JWT fallback secrets~~ *(v0.2.0-alpha.10)*.
2. ~~Stage 2 — retention and cleanup of the data that is written but never removed~~
   *(v0.2.0-alpha.11)*.
3. ~~Stage 3 — transactional participant import, attendance uniqueness, join-token expiry and
   stable audit pagination~~ *(v0.2.0-alpha.12)*.
4. ~~Stage 4 — performance and query bounds: the paged course report and exam view, the cached
   settings, the database-aware health check and the shared score denominator~~ *(this release)*.
5. Stage 5 — deployment and supply chain: separate the migrations and the seed from the container
   command, drop `network_mode: host`, produce a slim runtime image, let the installer derive the
   image tag from the release, encrypt/rotate the super-admin password, back up `pg_hba.conf` and
   fail an upgrade when the backup fails.

Please report the result of the upgrade on the test server, in particular whether the container
started normally and whether the super admin can sign in.
