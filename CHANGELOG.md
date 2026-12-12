# Changelog

All notable changes to PlugLMS and its installer are recorded here, newest first.

From now on, every release adds a brief entry to this file. Standalone
`RELEASE_NOTES_*.md` files are no longer used.

## [0.2.2] — Stable

Stable roll-up of the whole 0.2.2 line: it summarizes every change from
`v0.2.1` through the owner-approved `v0.2.2-alpha.2` (2 prereleases, each
released and tested as it landed). CI builds the `0.2.2` and `latest` images
from the green release tag.

### Added
- Installer (`pluglms-deploy`): the interactive menu header shows the installed
  PlugLMS version and the tag the app container runs, next to the deploy-script
  version (`PlugLMS deploy v2.3.10 · installed PlugLMS 0.2.1 (running: 0.2.1)`).

### Fixed
- Excel roster import (افزودن گروهی): national IDs whose leading zeros Excel
  stripped were already repaired (9 digits → one zero, 8 digits → two zeros,
  via `padStart`); the row is now also checksum-validated after the repair, so
  a genuinely invalid code is rejected per row («کد ملی واردشده معتبر نیست»)
  instead of being stored as a padded 10-digit garbage ID. The
  single-participant popup and the user forms were already checksum-gated and
  stay unchanged.
- `pluglms-deploy update` no longer reports "Already on the newest release" on
  a server that runs the last prerelease after the stable of the same number
  was published (seen as 0.2.1-alpha.15 staying put while 0.2.1 was the newest
  release). The old comparison ranked tags with `sort -V`, which sorts
  `0.2.1-alpha.15` above `0.2.1`; the new `version_gt` follows semver, where a
  prerelease sorts before its own release. `fetch_latest_tag` now picks the
  semver-newest of the last 10 releases instead of trusting the API's creation
  order.

### Tests
- New installer bats tests: the semver ranking (release > its own prereleases,
  kind ranks alpha < beta < rc, numeric suffixes, leading `v`) and
  `fetch_latest_tag` picking the semver-newest tag from a stubbed API list.

### Docs
- The full `CHANGELOG.md` history was restored after an accidental deletion,
  and the stable roll-up rule is codified in `PROJECT_RULES.md` §1.4.

### Upgrade
- On the server: `sudo pluglms-deploy update` — the installer self-bumps to the
  newest release, pulls the `0.2.2` images and runs the migrations.

## [0.2.2-alpha.2] — Excel roster import: checksum-gate the repaired national ID

### Fixed
- The Excel roster import (افزودن گروهی) already repaired national IDs whose
  leading zeros Excel stripped (9 digits → one zero, 8 digits → two zeros, via
  `padStart`); the row is now also checksum-validated after the repair, so a
  genuinely invalid code is rejected per row («کد ملی واردشده معتبر نیست»)
  instead of being stored as a padded 10-digit garbage ID. The
  single-participant popup and the user forms were already checksum-gated and
  stay unchanged.

## [0.2.2-alpha.1] — pluglms-deploy 2.3.10: semver-correct update check, menu shows installed version

### Fixed
- `pluglms-deploy update` no longer reports "Already on the newest release"
  on a server that runs the last prerelease after the stable of the same
  number was published (seen as 0.2.1-alpha.15 staying put while 0.2.1 was
  the newest release). The old comparison ranked tags with `sort -V`, which
  sorts `0.2.1-alpha.15` above `0.2.1`; the new `version_gt` follows semver,
  where a prerelease sorts before its own release. `fetch_latest_tag` now
  picks the semver-newest of the last 10 releases instead of trusting the
  API's creation order.

### Added
- The interactive menu header shows the installed PlugLMS version and the
  tag the app container runs, next to the deploy-script version:
  `PlugLMS deploy v2.3.10 · installed PlugLMS 0.2.1 (running: 0.2.1)`.

### Tests
- New bats tests: the semver ranking (release > its own prereleases, kind
  ranks alpha < beta < rc, numeric suffixes, leading `v`) and
  `fetch_latest_tag` picking the semver-newest tag from a stubbed API list.

## [0.2.1] — Stable

Stable roll-up of the whole 0.2.1 line: it summarizes every change from
`v0.2.0` through the owner-approved `v0.2.1-alpha.15` (15 prereleases, each
released and tested as it landed). CI builds the `0.2.1` and `latest` images
from the green release tag.

### Added
- Courses: a «تکرار» (duplicate) action copies a course as a reusable template
  — capacity, schedule, exam draft with its questions, and a fresh PlugNmeet
  room; course participants are intentionally not copied.
- Participants tab: «افزودن از دیتابیس» adds existing users found by a search
  over name, national ID or phone (Persian/Arabic digits normalized), without
  re-entering their details.
- Users: national ID (کد ملی) with the official mod-11 checksum, unique
  system-wide; live user search (`GET /api/users?q=`); Excel bulk enrollment
  of up to 1000 participants (phone, national ID, full name) in one
  transaction.
- Staff/participants split: a dedicated «کارمندان» tab for operators and
  admins, user hard-delete with self-delete and super-admin guards, and
  server-side limits so operators manage participants only.
- Course page: «حضور غیاب» and «نمرات» tabs with CSV/XLSX exports, backed by
  the real presence duration recorded from PlugNmeet join/leave webhooks.
- Exams: question editing with structural locking once answers are recorded,
  an answer-key column, and an exam settings modal.
- Report tab: overview-only view with three minimal ring charts (attendance,
  grading, average percentage); the detailed CSV/XLSX exports stay unchanged.
- Installer (`pluglms-deploy`): the `db` command family (backup, restore,
  list, status, health, doctor, migrate), `uninstall`, and `mirrors` for
  servers where Docker Hub/ghcr.io are slow or blocked; releases ship
  `deploy.sh` as a release asset.

### Changed
- Full UI/UX rebuild: responsive dashboard shell (desktop sidebar, mobile
  drawer), sticky headers, self-hosted Vazirmatn font, and a design-token
  theme (RTL, fa-IR) across every panel and page.
- Exam tab shows one aggregate status card (attempts, participants, weighted
  average) instead of listing per-user attempts.
- Installer hardened: free-disk preflight before pulls, configuration recovery
  after a truncated `.env`, install heals a lost database password (P1000),
  self-update verifies the installed script, pull retries with tag rollback,
  pending-update detection from the running tag, and test coverage for the
  install password-sync path.
- Release notes consolidated into this `CHANGELOG.md`; installer contract
  tests keep the `.env` template and the compose map in sync.

### Fixed
- Installer unblocked after failed updates (a failed pull rolls the image tag
  back; `status` shows the tag the server actually runs).
- `db doctor` no longer misreads checks from compose stderr noise, and its
  exit code follows its contract again.
- Panel headers on mobile no longer clip their content.

## [0.2.1-alpha.15] — participant search, exam/report overview, course duplicate

### Added
- Participants tab: an "افزودن از دیتابیس" (add from database) button opens a
  search modal backed by `GET /api/courses/[id]/participants/search`. It matches
  existing users by name, national ID or phone number (Persian/Arabic digits
  are normalized, leading zeros and the 98 prefix are tolerated) and lists the
  20 best matches (newest users first for an empty query) while hiding users
  already in the course. Adding reuses the existing participants endpoint, so
  their details are never re-entered.
- Courses list: a "تکرار" (duplicate) action next to "مدیریت". `POST
  /api/courses/[id]/duplicate` copies a course as a reusable template inside a
  transaction: the new course starts as a `draft`, keeps title (prefixed with
  «(کپی)» unless overridden), capacity, schedule (optional overrides), exam
  draft and its active questions with options (positions renumbered), then
  provisions a fresh PlugNmeet room and audits `duplicate_course`. Course
  participants are intentionally not copied, so one course can be duplicated
  many times for different dates.

### Changed
- Exam tab: the "تلاش‌های آزمون" box no longer lists per-user attempts; it shows
  a single aggregate status card (total/in-progress/graded attempts,
  participants, weighted average score and percentage, latest submission).
- Report tab: now an overview-only view of the course, class and exam — three
  minimal ring charts (attendance, grading, average percentage) plus summary
  cards, without the per-user table. The detailed export endpoints (CSV/XLSX)
  and the detailed report API remain unchanged; `overview=1` skips the row
  queries. `maxParticipants` was added to the report course payload.

## [0.2.1-alpha.14] — installer: registry mirrors for slow networks (deploy.sh 2.3.9)

### Fixed
- The deploy-script version marker on line 2 of `scripts/deploy.sh` now matches
  `SCRIPT_VERSION` (both `2.3.9`), which unblocks the failing
  `SCRIPT_VERSION matches the line-2 marker` bats test that broke the
  "Deploy script quality" CI job on the last three pushes.

### Added
- `pluglms-deploy mirrors` (alias `change-mirrors`, menu item «Registry mirrors
  (change mirrors)») for deployments on servers where pulling from Docker Hub
  and ghcr.io is slow or blocked. Subcommands: `status` (probe docker.io,
  ghcr.io and the mirrors; show the current `.env` image refs), `on
  [--mirror URL]... [--ghcr REGISTRY]` and `off [--ghcr]`. `on` probes each
  candidate from the server, writes only the reachable ones into
  `/etc/docker/daemon.json` under `registry-mirrors` (safe JSON merge via
  python3 or jq, preserving all other keys), restarts the Docker daemon and
  prints what Docker actually picked up. Built-in candidates:
  `https://docker.arvancloud.ir` and `https://docker.mirrors.liara.ir`.
- `--ghcr REGISTRY` rewrites `APP_IMAGE`/`TOOLS_IMAGE`/`DB_IMAGE` in
  `/opt/pluglms/.env` so the PlugLMS images pull from a ghcr-compatible mirror
  registry (a daemon registry-mirror entry alone cannot proxy ghcr.io);
  `mirrors off --ghcr` resets them to `ghcr.io`.

## [0.2.1-alpha.13] — attendance duration, and the attendance/grades tabs on the course page

### Added
- Presence duration: `course_attendance` now records the real time a participant
  spent in the webinar. Three additive columns (`last_joined_at`, `left_at`,
  `duration_seconds`, migration
  `prisma/migrations/20261212130000_attendance_duration`) are fed by the
  PlugNmeet `participant_left` webhook event (the webhook now resolves both
  join and leave through one shared path and audits the leave as
  `webinar_leave`). Only closed join→leave segments accumulate, so a
  redelivered event can never inflate the total; a duplicate join reopens the
  segment instead of failing.
- Course page: two new tabs next to گزارش — «حضور غیاب» (every enrolled
  participant with کد ملی، نام، حاضر/غایب from real join events, and the
  presence duration; a participant still in the room is tagged «در جلسه») and
  «نمرات» (every person who actually attempted the exam with کد ملی، نام،
  نمره کسب شده from their latest attempt; an ungraded attempt shows «در حال
  آزمون», never zero). Both tables are paged, RTL, and gated by the existing
  permissions (`attendance.view` / `exams.view`|`exams.manage`).
- Exports: each of the two tabs has خروجی CSV and خروجی اکسل buttons above
  the table (permission `reports.export`, like the report tab; every export
  is audited). The CSV is UTF-8 with a BOM and CRLF endings; the workbook is
  written by the new shared XLSX writer (`lib/xlsx-writer.ts`, which the
  report export now also uses — output unchanged), with national IDs stored
  as text so leading zeros survive Excel.
- API: `GET /api/courses/[id]/attendance`,
  `GET /api/courses/[id]/attendance/export`, `GET /api/courses/[id]/grades`,
  `GET /api/courses/[id]/grades/export` (all `authorize`-guarded; unknown
  course answers 404).

### Tests
- New suites for the registers (`course-registers.test.ts`), the register
  exports (`registers-export.test.ts`), the presence-duration formatter, and
  the extended attendance write path (re-join, duplicate leave, open-segment
  math, legacy rows).

## [0.2.1-alpha.12] — installer 2.3.8: national ID, user search, and Excel bulk enrollment

### Added
- National ID (کد ملی) on users: the create-user popup in both the
  super-admin and operator panels now has a national ID field validated with
  the official Iranian mod-11 checksum (Persian/Arabic digits accepted,
  8–9-digit IDs padded with the leading zero, ten identical digits
  rejected). The field is stored as `User.nationalId`, unique across the
  whole system, so it can serve as the user identifier. A manual SQL
  migration is provided in `prisma/migrations/20261212120000_users_national_id`.
- API: `POST /api/users` and `PATCH /api/users/[id]` accept an optional
  `nationalId` (checksum-enforced when present). Registering an ID that
  already belongs to another user returns 409 «این کد ملی قبلاً ثبت شده
  است»; a registered ID cannot be changed later (409). Enriching a legacy
  placeholder user (name = phone number) with a real name and ID is allowed.
- User search: a fast, live search box in the users panel (both panels)
  matches the national ID, the name, the phone number, or any fragment of
  these. Search runs server-side (`GET /api/users?q=`) with a 300 ms client
  debounce.
- Course participants: the exact same user-input popup is now used on each
  course page — «افزودن کاربر» opens the shared form and creates/inserts the
  participant, and a new «افزودن گروهی» button opens an Excel upload
  (ExcelJS, up to 1000 rows) with a three-column layout from left to right:
  phone, national ID, full name. Rows are validated and normalized, the
  batch is written in one transaction, and the response reports per-row
  errors, duplicates, users created, and memberships added.
- Roster import engine (`lib/course-participants.ts`): deduplicates rows,
  rejects national-ID conflicts per row without aborting the batch, creates
  missing users, fills in the real name/national ID for placeholder users,
  grants the PARTICIPANT role, issues join links, and enrolls every
  imported user — including the users the same transaction just created
  (fixed: newly created users were previously not enrolled).

### Tests
- New suites for the national ID checksum/normalization, the roster
  normalization and import transaction, and the Excel parsing (Persian
  digits, stripped leading zeros, rich-text cells, row limit).

## [0.2.1-alpha.11] — installer 2.3.7: exam question editing, answer key, and exam settings

### Added
- Exam panel: questions can now be edited through a shared create/edit modal
  (`PATCH /api/courses/[id]/exam/questions?questionId=`). When a question
  already has recorded answers, its structural fields (type, options, and
  reference answer) are locked server-side with 409; the prompt, the score,
  and the explanation stay editable.
- Question table: new answer-key column (correct options or the reference
  answer) and an orange tag for questions with recorded answers.
- Exam settings modal: title, description, duration in minutes, maximum
  score, attempt limit, status, and question shuffling, saved via
  `PATCH /api/courses/[id]/exam`.
- Course report: the average exam percentage is now shown in the summary.

## [0.2.1-alpha.10] — installer 2.3.6: test coverage for the install password-sync path

### Tests
- `deploy.sh` (installer 2.3.6): extracted the install-time database password
  stage into `install_db_password_stage` (behavior unchanged) so it can be
  tested directly.
- New bats tests for the install password-sync path: `db_sync_password` sends
  `ALTER USER` over stdin only (never on a command line, never in output) and
  fails fast on an empty password; the install stage generates and registers a
  lost password, starts the db alone on an existing volume, waits for
  readiness, aligns the password, and fails loudly when the database never
  becomes ready or the alignment fails.
- Added the two-phase migration rule (expand → backfill → contract) to the
  `database-migrations` skill.

## [0.2.1-alpha.9] — installer 2.3.5: install heals a lost database password (P1000)

### Fixed
- `install` now recovers lost configuration keys from the still-existing
  containers before it reads or writes `.env` (the same recovery `update`
  already did), so a truncated `.env` no longer leads to a fresh secret.
- When an existing `db-data` volume is found and `POSTGRES_PASSWORD` had to be
  generated (the old one was lost with `.env`), `install` starts the database
  alone first and sets the database user's password to the value in `.env` over
  the trusted local socket, so migrations no longer fail with PostgreSQL error
  `P1000` (password authentication failed) after a lost `.env`. No password is
  printed or logged; `POSTGRES_PASSWORD` is never rotated while it is known.
- Cosmetic: fixed a misindented line in the `.env` heal block.

### Audit
- Re-reviewed the alpha.7/alpha.8 hardening (disk-space preflight, config
  recovery, pull retries with tag rollback, pending-update finishing,
  uninstall, self-update verification): all root-cause fixes, none of them
  masks an error.

## [0.2.1-alpha.8] — installer 2.3.4: self-update verifies the installed script

### Fixed
- `self-update` now verifies the copy it writes to `/opt/pluglms/deploy.sh`
  (`bash -n` plus a version-header check) and aborts loudly if the file on disk
  is not the downloaded script. A damaged leftover file on the server used to be
  executed by the next command and could run the wrong action (an accidental
  full uninstall on one server); the evidence is gone, so this closes the gap.
- The release now also ships `scripts/deploy.sh` as a release asset, so the
  installer can be downloaded from the release page when
  `raw.githubusercontent.com` is unreachable or unreliable from the server.

### How to update
- On the server: `sudo pluglms-deploy self-update` (now refuses to install a
  broken file), or re-install from the release asset:
  `curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/deploy.sh -o /tmp/deploy.sh && bash -n /tmp/deploy.sh && sudo bash /tmp/deploy.sh install`.

## [0.2.1-alpha.7] — installer 2.3.3: uninstall command + hardened update

### Added
- `pluglms-deploy uninstall` (alias: `remove`) removes the whole stack: containers,
  database volume, networks, the project images with their pull cache,
  `/opt/pluglms` (compose file, `.env`, logs) and the global command. Database
  backups in `/opt/pluglms/backups` are kept by default; `--purge-backups`
  deletes them too. The interactive menu offers the same action.
- `update` now checks the free disk space before pulling (needs 3 GB) and stops
  with clear cleanup hints instead of dying on "No space left on device" and
  leaving a pending update behind.

### Fixed
- `update` recovers configuration that a full-disk crash truncated in `.env`:
  before anything is changed, missing/empty `POSTGRES_*` values are restored
  from the db container and the app secrets (JWT, settings key, OTP pepper, SMS)
  from the app container. Values are never printed or logged.
- The `.env` heal pass no longer invents a `POSTGRES_PASSWORD` (the database
  volume was initialized with the original one); a lost password stops the
  update with a clear error instead of a broken database login later.
- Missing `POSTGRES_USER`/`POSTGRES_DB` are defaulted to `pluglms` again.
- `update` verifies every required configuration key before pulling images and
  stops with a per-key list when the configuration is incomplete, instead of
  failing half-way (broken backup, failed migration).
- When `SUPER_ADMIN_PASSWORD_ENCRYPTED` was lost, `update` asks for a new
  super-admin password (same rules as install) instead of letting the
  migration/seed fail; without a terminal it stops with an actionable message.

### Upgrade
- `sudo pluglms-deploy self-update && sudo pluglms-deploy update`

## [0.2.1-alpha.6] — installer: unblock failed updates

### Fixed
- The installer no longer locks itself out after a failed update. It now
  decides whether an update is pending by comparing the tag of the running
  (or stopped) app container with the configured tag in `.env`, not by
  reading `.env` alone. A server whose containers still run an older tag is
  recognized as pending even when the API reports the newest release.
- `update` no longer silently reports "Already on the newest release" while
  the server actually runs the previous release because a previous pull
  failed.
- A failed `docker compose pull` now rolls `IMAGE_TAG` in `.env` back to the
  tag that actually runs, so `.env` never claims a release the server does
  not have and later updates are not blocked.
- Image pulls now retry up to 3 times with a 20-second pause between
  attempts, riding out stalls on large layers when pulling from ghcr.io. The
  full pull output is written to the deploy log.
- `status` and the update banner now also show the tag the server is
  actually running, so drift is visible at a glance.

## [0.2.1-alpha.5] — staff/participants split + mobile header fix

### Added
- The super-admin panel now has a dedicated **کارمندان** (staff) tab listing
  operators and admins, separate from the **کاربران** (participants) tab for
  regular users. Both tabs support create, edit and delete.
- `DELETE /api/users/[id]`: hard delete with self-delete and super-admin
  guards, audited as `delete_user`, cascading through the existing FK rules.
- `GET /api/users?scope=staff|participants` scopes listings by role class
  (staff = `SUPER_ADMIN`/`ADMIN`; participants = plain `PARTICIPANT`).

### Changed
- Operators (`ADMIN`) only see and manage participants: they cannot create
  admins, edit staff accounts, or delete staff/super-admin accounts. Every
  restriction is enforced server-side (403), not just hidden in the UI.
- A `SUPER_ADMIN` account can never be deleted by anyone, and nobody can
  delete their own account.
- `updateUserSchema` accepts an optional `phone`, so a participant's phone can
  be corrected from the panel.

### Fixed
- Panel headers on mobile: the sticky header was fixed-height with hidden
  overflow, clipping the description line and half the title bar on narrow
  screens. The header now hugs its content, the section description renders in
  the page under the header, the toolbar wraps instead of overflowing, and the
  admin name is hidden on very small screens.

### Test
- `npm run build`, `npm run typecheck` and `npm run test` green.
- Dashboard verified in a browser at 390px and 1280px with mocked API data
  (staff tab visibility by role, participants tab, no header clipping).

## [0.2.1-alpha.4] — UI/UX rebuild

### Changed
- Full front-end rebuild for responsiveness: a new dashboard shell with a desktop
  sidebar and a mobile drawer for navigation, sticky headers, and panels that stay
  mounted while switching sections.
- Login page is a split brand panel on desktop and a single card on mobile; the
  one-time join (setup) page follows the same pattern.
- Self-hosted Vazirmatn variable font ships in `public/fonts` (OFL license) and is
  wired through `next/font/local`; no font, icon or asset is loaded from an online
  service.
- New design-token system (`lib/theme.ts`: viridian primary, 36px controls, 8px
  radii) applied through a single `ConfigProvider` with RTL and fa-IR locale.
- Responsive sweep of every panel and page: tables scroll horizontally on narrow
  screens, Descriptions use fluid column counts, toolbars wrap, fixed-width cards
  and inputs become fluid.

### Test
- `npm run build`, `npm run typecheck` and `npm run test` (192 tests) green.
- Pages verified server-rendering RTL (`dir="rtl"`, `lang="fa"`) with the bundled
  font; no external URLs referenced anywhere in the UI code.

## [0.2.1-alpha.3] — pluglms-deploy 2.3.1

### Fixed
- `db doctor` no longer misreads checks when `docker compose` writes warnings to
  stderr (for example `The "KAVENEGAR_OTP_TEMPLATE" variable is not set.` from a
  stale compose file): every psql-based check now captures stdout only, so the
  `SELECT 1` test, the PostgreSQL version and the `_prisma_migrations` count
  cannot be polluted by compose noise.
- `pluglms-deploy update` now regenerates `/opt/pluglms/docker-compose.yml` from
  the current template, which removes stale `${KAVENEGAR_OTP_TEMPLATE}` style
  references left by older installers (the source of those warnings).
- `db doctor` exit code follows its contract again: 1 only when a `[FAIL]`
  finding exists; warnings alone return 0.
- The schema-parity check now prints the `prisma migrate diff` output on drift
  (first lines on screen, full diff masked in `logs/deploy.log`) and says
  "could not run the schema diff" when the diff errored without output, instead
  of a misleading "run db migrate" advice.

### Changed
- Main menu option 5 is now the single **Database** entry (backup / restore /
  doctor) and replaces the separate "Backup database" + "Database menu" entries.

## [0.2.1-alpha.2] — pluglms-deploy 2.3.0

### Added
- `pluglms-deploy db` subcommand family: `backup`, `restore`, `list`, `status`,
  `health`, `doctor`, `migrate` (plus `db help` and a `db` option in the
  interactive menu).
- `db doctor`: read-only database health report with one `[ok]/[warn]/[FAIL]`
  line per check and exit code 1 on any failure.
- `db restore`: confirmation, automatic safety backup of the current data,
  `psql ON_ERROR_STOP=1` restore, migrate afterwards, app restart and a
  health-gated finish.
- `db migrate`: apply pending migrations on demand without updating.
- Documented the database operations in `docs/DEPLOY.md` and
  `PROJECT_RULES.md` §10.5.

## [0.2.1-alpha.1] — Unreleased

### Changed
- Consolidated all release notes into this `CHANGELOG.md`; deleted every
  `RELEASE_NOTES_*.md` file and `ATTENDANCE_CAPTURE_REVIEW.md` (its conclusion
  already lives in `README.md`).
- Installer (`pluglms-deploy`) bumped to **2.2.5**:
  - Removed the dead `KAVENEGAR_OTP_TEMPLATE` key from the fresh `.env`
    template, the upgrade fill list and the compose passthrough (the app never
    reads it).
  - Removed the dead `SUPER_ADMIN_PASSWORD_ENCRYPTED` passthrough from the
    compose `app` service (only the `migrate`/`seed` services read it).
  - Added installer contract tests (every app-required key must exist in the
    fresh `.env` template and the compose environment map).
- Documented the installer rules in `PROJECT_RULES.md` §10 so the installer
  never leaves a healthy installation broken.
- `.env.example` now pins `IMAGE_TAG=latest` instead of an old alpha tag.
- Recorded local branch cleanup; removed stale branches
  `backup/phase3-verified-dcf2b33`, `freebuff-base`, `phase3-verified`.

## [0.2.0] — Stable

First stable release, published from the owner-approved `v0.2.0-alpha.38`
content. Identical to alpha.38; CI builds the `0.2.0` and `latest` images.

## [0.2.0-alpha.38] — pluglms-deploy 2.2.4

- `normalize_boot_env` repairs boot-blocking `.env` values in place: it rewrites
  empty/broken secrets, resets a malformed `MAINTENANCE_ENABLED`, and fixes a
  wrong `APP_ORIGIN`.
- Install and update now gate success on the app actually answering
  `/api/health` with 200; a failed gate never reports success.
- Raw one-liner install prints `pluglms-deploy 2.2.4`.

## [0.2.0-alpha.37] — pluglms-deploy 2.2.3

- Rotated placeholder secrets on upgrade; removed the fallback JWT secret path.
- Piped installs now place the script copy at `/usr/local/bin/pluglms-deploy`
  before reading stdin.

## [0.2.0-alpha.36] — pluglms-deploy 2.2.2

- Added a `diagnose` subcommand: it inspects containers, `.env`, compose output
  and health, and prints a repair plan.

## [0.2.0-alpha.31..35] — installer v2 → single-file deploy.sh

- Merged the multi-file installer into one self-contained `scripts/deploy.sh`
  with `install | update | diagnose | backup | rollback | uninstall`.
- Update flow re-checks health and can roll back to the previous image tag.

## [0.2.0-alpha.30] — installer v3

- installer v3: full-owning installer; pinned images; host firewall guidance.

## [0.2.0-alpha.22..29] — installer v1 → v2

- installer v2 replaced the v1 bootstrap: managed `.env`, generated secrets,
  managed compose stack, backup/rollback support.

## [0.2.0-alpha.21] — mirror fix

- Fixed the deployment mirror so CI builds ship the right commits.

## [0.2.0-alpha.20] — Postgres in the stack

- Moved PostgreSQL into the managed compose stack; the installer no longer
  touches a host database.

## [0.2.0-alpha.19] — backup / rollback

- Added `backup` and `rollback` subcommands to the installer.

## [0.2.0-alpha.18] — SMS fail-closed

- SMS failures no longer mask the underlying error; OTP delivery fails closed.

## [0.2.0-alpha.17] — strict MAINTENANCE

- `MAINTENANCE_ENABLED` accepts only strict boolean values; anything else fails
  boot validation.

## [0.2.0-alpha.15..16] — CI

- CI builds and pushes the app and tools images on release; contract checks on
  push.

## [0.2.0-alpha.14] — tools container / encrypted password

- Added a `tools` image that runs migrations and seeding; super-admin password
  is stored encrypted (`SUPER_ADMIN_PASSWORD_ENCRYPTED`) via
  `scripts/rotate-super-admin-password.js`.

## [0.2.0-alpha.13] — DB paging

- Added server-side paging to the largest admin tables.

## [0.2.0-alpha.12] — atomic import / one-time links

- CSV import became atomic per row; one-time join links.

## [0.2.0-alpha.11] — OTP pepper / APP_ORIGIN

- Added `OTP_PEPPER`; boot now validates `APP_ORIGIN`.

## [0.2.0-alpha.10] — no fallback JWT secrets

- Removed fallback JWT secrets: boot fails when secrets are missing or
  placeholders.

## [0.2.0-alpha.9] — host PostgreSQL

- Switched from SQLite to PostgreSQL on the host (later moved into the stack in
  alpha.20).

## [0.2.0-alpha.8] — installer hardening

- Hardened the first installer: secret generation, idempotent steps.

## [0.2.0-alpha.7] — housekeeping

- Repo housekeeping; removed dead code.

## [0.2.0-alpha.6] — exam flow

- Exam attempt flow with retention (`EXAM_ATTEMPT_RETENTION_DAYS`).

## [0.2.0-alpha.5] — webhook attendance

- Attendance capture via webhook; reviewed in `ATTENDANCE_CAPTURE_REVIEW.md`
  (conclusion now in `README.md`).

## [0.2.0-alpha.1..4] — phases 1–3

- Initial phases: RBAC from the root, course/class/student management, OTP
  login with SMS providers (Kavenegar + console), join links, sessions.
