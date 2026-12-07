# PlugLMS v0.2.0-alpha.12 — Prerelease notes

**Date:** 2026-12-07
**Previous prerelease:** `v0.2.0-alpha.11`
**Status:** Prerelease — this build is for testing on a real server. It is **not** Stable; a version
becomes Stable only after the owner approves it on the production host.

---

## What this release changes

This is the **third remediation step** of the root-cause audit. It makes the participant import
atomic, turns the attendance table into a real uniqueness guarantee, gives the join link an expiry
and a single use, and makes the audit pagination stable.

### 1. The participant import is one transaction

Importing participants used to write the users in one transaction and the course memberships and
the access links in a second one. A failure between them left the database in a half imported
state: users who existed without a role and without a membership, and participants without a join
link.

The import now runs inside **one** `prisma.$transaction`:

- The user, the `user_roles` row, the `course_participants` row and the `course_access_tokens` row
  are written together. Either the whole import is committed, or nothing is.
- The writes that can legitimately repeat (`user_roles`, `course_participants`) use
  `createMany({ skipDuplicates: true })`, because a unique violation inside a PostgreSQL
  transaction aborts the whole transaction — the duplicates are therefore skipped instead of
  crashing the import.
- Every import guarantees that the participant ends up with a **valid** join link: an existing
  live link is kept, an expired or already used link is rotated, and a missing link is created.
- The response reports the import in detail: `added`, `alreadyInCourse`, `usersCreated`,
  `duplicates`, `invalid` and `total`.

### 2. One attendance row per participant and course

The attendance table had no uniqueness rule, so the same phone number could be recorded many times
for the same course, and two concurrent requests could both insert.

- `course_attendance` now has a unique constraint on `(course_id, phone)`, declared in
  `prisma/schema.prisma` and created by the migration
  `20261207120000_stage3_attendance_unique`.
- The migration **removes the existing duplicates first** (keeping the oldest `joined_at`, and
  breaking a tie by the smallest id) and then creates the unique index. The index is created
  without `IF NOT EXISTS`, so the migration fails loudly if the expected state is missing.
- The attendance write path (`lib/attendance.ts`) is now atomic and tolerates the duplicate error
  (`P2002`): the duplicate is treated as "already recorded" — the call returns without a second
  row instead of crashing the request.

### 3. The join link expires and can be used only once

A join link was valid forever and could be used again and again. It now behaves like a ticket:

- Every issued token gets an `expires_at`, derived from the TTL in `JOIN_LINK_TTL_HOURS`
  (default `72`, allowed range `1`–`720`). An invalid value is a configuration error
  (`JoinLinkConfigError`) — the application does **not** silently fall back to another value. The
  production server validates the setting on boot, so a container with an unusable value refuses
  to start (like the JWT secrets in stage 1) instead of failing on the first import.
- The join endpoint consumes the token **atomically** (`used_at IS NULL AND expires_at > now`), so
  two parallel requests cannot both use the same link. An expired or already used token is
  answered with `410 Gone`.
- If the link cannot be built after the token was consumed, the token is released again instead of
  being burned.
- The course page shows the state of the link — **valid**, **expired** or **used** — and offers a
  **«لینک جدید»** (*new link*) button that rotates the link through
  `POST /api/courses/[id]/links`. The rotation is written to the audit log
  (`rotate_join_link`).

### 4. The audit pagination is stable

The audit list was ordered by the creation time only. Two entries with the same timestamp could
appear on two pages, or be skipped entirely, while the user paged through the log.

- The list is now ordered by `created_at DESC, id DESC`, so the order is total and reproducible.
- The cursor points at a single entry; if that entry was removed in the meantime, the list answers
  with an empty page instead of an error (`P2025` is handled).
- The page size is clamped to the allowed range.

### 5. The phone number is normalised once

The phone number is stored in the database without the leading zero (`9123456789`), while the
links show it with the leading zero (`09123456789`). The comparison in the course page therefore
never matched, and the join link was shown as "being created" forever.

- Both sides now use the same `phoneKey`, so the link state, the expiry and the participant list
  refer to the same person.

---

## What was tested

- `npm run build` — passes (`prisma generate` + `next build`).
- `npm run typecheck` — passes (`tsc --noEmit`).
- `npm test` — passes: **15 suites, 124 tests** (new: `lib/attendance.test.ts`,
  `lib/join-token.test.ts`, `lib/prisma.test.ts`; extended: `lib/audit-list.test.ts`).
- `bash -n deploy/install.sh` — passes (syntax check).

### Database verification (real PostgreSQL)

The two schema changes were verified against a **real PostgreSQL instance** (an embedded
PostgreSQL server, not SQLite and not an inspection of the SQL):

1. `prisma migrate deploy` on a **fresh database** applied all migrations from zero.
2. `npm run db:seed` ran twice — the second run was a no-op.
3. `prisma migrate deploy` again reported `No pending migrations to apply.`
4. `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma` reported
   `No difference detected.` — the migrations reproduce the schema exactly.
5. The two stage-3 migrations were replayed on a prepared state: the three duplicate attendance
   rows of one phone number were reduced to the **oldest** join, the unique index was present, a
   new duplicate was rejected by the database (`23505`), and the token without an expiry received
   `created_at + 72 hours`.

**Not tested in this environment:** a real installation on a live server. The cloud workspace has no
Docker daemon, so the container boot, the health probe and the installer menu were not exercised
against a real host. Please run the upgrade on the test server and confirm that the app comes up
healthy and that a login works.

---

## How to install / upgrade

One new environment value is needed in production. The installer writes it into a fresh `.env`:

- `JOIN_LINK_TTL_HOURS` — the lifetime of a join link in hours (default `72`, allowed range
  `1`–`720`). An invalid value is refused with a clear error instead of being ignored.

```bash
sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.12
```

or, with the interactive menu:

```bash
sudo bash deploy/install.sh --menu   # choose "Update to a newer image tag"
```

If you deploy with Docker Compose directly:

```bash
IMAGE_TAG=0.2.0-alpha.12 docker compose pull && IMAGE_TAG=0.2.0-alpha.12 docker compose up -d
```

Image: `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.12`

### If the container does not start

The only expected reason is an unusable `.env`. Check the log:

```bash
docker compose logs app
```

A message such as `JOIN_LINK_TTL_HOURS` is not a number means the value has to be corrected in
`.env` (a whole number between `1` and `720`).

---

## Compatibility notes

- **Two additive migrations**, both applied automatically by the container startup command
  (`prisma migrate deploy → seed → next start`):
  - `20261207120000_stage3_attendance_unique` — removes the duplicate attendance rows (keeping the
    oldest `joined_at`) and creates the unique index
    `course_attendance_course_id_phone_key`.
  - `20261207120100_stage3_join_token_expiry` — gives every existing token without an expiry the
    backfilled value `created_at + 72 hours`.
- **The duplicates are removed on purpose.** The removed attendance rows are the later joins of a
  phone number that was already in the course; the first join of every participant is kept. No
  other table is touched.
- **Existing links keep working until they are used.** A token that already existed receives an
  expiry of `created_at + 72 hours`; a link that was handed out more than three days ago is
  therefore expired after the upgrade and can be replaced with the **«لینک جدید»** button.
- **Existing sessions stay valid.** The JWT secrets are unchanged.
- **Upgrade path:** `0.2.0-alpha.11 → 0.2.0-alpha.12`, applied consistently to `package.json`,
  `package-lock.json`, `.env.example`, `docker-compose.yml`, `deploy/install.sh` and `README.md`.
- **Rollback:** `sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.11` restores the
  previous image. The unique index and the backfilled expiry stay in the database — the older
  application ignores them, and Prisma does not remove them on its own, so no data is lost by
  rolling back. The duplicates that were removed by the migration are **not** restored by the
  rollback.

---

## What to test on the real server

1. The container comes up healthy and the super admin can sign in (`/api/health`).
2. A participant list can be imported; the response reports `added` / `alreadyInCourse` /
   `duplicates` / `invalid`, and the participants appear in the course.
3. The join link of the course shows **valid** with its expiry, and a second import does not
   create a second attendance row for the same phone number.
4. The join link works once: opening it a second time answers `410`, and the page shows **used**.
5. An expired link shows **expired**; the **«لینک جدید»** button issues a new, valid link.
6. The audit log pages through without repeating or skipping an entry.

---

## Next steps (from the audit)

This release covers **stage 3** of the audit (the transactional and referential integrity of the
participant import, the attendance uniqueness, the join-token lifecycle and the audit
pagination). The remaining findings are still open and will be delivered as separate
prereleases, each with its own version:

1. ~~Stage 1 — remove the hardcoded JWT fallback secrets~~ *(v0.2.0-alpha.10)*.
2. ~~Stage 2 — retention and cleanup of the data that is written but never removed~~ *(v0.2.0-alpha.11)*.
3. ~~Stage 3 — transactional participant import, attendance uniqueness, join-token expiry and
   stable audit pagination~~ *(this release)*.
4. Stage 4 — enforce the origin on the state-changing endpoints (same-origin check), so a
   cross-site request cannot use a valid session.
5. Stage 5 — OTP handling: a bounded number of attempts and a uniform response for "unknown phone"
   and "wrong code", so the endpoint cannot be used to test which phone numbers exist.

Please report the result of the upgrade on the test server, in particular whether the container
started normally and whether the super admin can sign in.
