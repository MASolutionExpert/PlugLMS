# PlugLMS Project Rules — PROJECT_RULES.md

This file is the **official project charter**. Every agent/developer working on this repository
**must** read it before making any change and comply with it. This charter is owned by the
project owner and cannot be changed without their approval.

---

## 1) Release workflow — no exceptions

1. Every code change must be committed and pushed to the `main` branch of the GitHub repository
   immediately, so a saved version of the current changes always exists.
2. Every new release is published with a **Prerelease** version number
   (e.g. `v0.2.0-alpha.1`, `v0.3.0-rc.1`). **Every change — however small — is released as its own
   new Prerelease** (no batched releases), so it reaches GitHub and can be applied on the server
   immediately; a change is not delivered until its Prerelease exists.
3. The project owner installs and tests the Prerelease on the **real server** and gives approval.
4. Only after the owner approves, that version is recorded and published as **Stable/Latest**.
   "Recording the Stable version" is a **roll-up**: the new Stable version (the number the
   Prerelease line carries, next SemVer step from the previous Stable) gets one `CHANGELOG.md`
   section that **summarizes every change since the previous Stable release** — all Prerelease
   entries of the line combined, including the newest one — and is published as a non-prerelease
   GitHub release, tagged on the Stable changelog commit, with the same summary as its body.
   The Stable entry is never a copy of the last Prerelease's notes. With the Stable recorded,
   the cycle restarts: the next changes land as Prereleases of the following version.
5. Versioning follows [SemVer](https://semver.org/): breaking change → Major, new feature → Minor,
   fix → Patch.
6. Every release records a **brief entry in `CHANGELOG.md`** (in English, newest first, one section
   per version): what was built, what to test, how to install/upgrade. Standalone
   `RELEASE_NOTES_*.md` files are no longer used; the GitHub release body stays short and points to
   `CHANGELOG.md`.

> **Note on user-facing language:** changelog entries, docs and all repository/CI content are
> written in **English** (see section 8). The *product UI* itself remains **Persian / RTL**
> (see section 9).

## 2) Fixed technical rules (changed only with owner approval)

- **Database is PostgreSQL only.** No other ORM or engine, and no other database, may replace it.
- **The system is a single Next.js monolith.** Front-end and back-end are the *same* TypeScript
  application — there is no separate API server and no workspace/packages split:
  - **Framework:** Next.js 16 (App Router), React 19, Ant Design 5, TypeScript (strict).
  - **Back-end:** Next.js route handlers under `app/api/**/route.ts`; shared server code (Prisma,
    JWT, guards, SMS, PlugNmeet, settings) lives in `lib/`.
  - **Front-end:** pages and layouts under `app/` (Persian, RTL), reusable client components in
    `components/`.
  - **Database access:** Prisma only (`@prisma/client`), schema in `prisma/schema.prisma`.
  - **Request validation:** Zod schemas in `lib/validation.ts`; no unvalidated request body reaches
    a query.
  - **Deployment:** one container — the same process serves the UI and the API.
- **The system is fully modular:** every feature is a domain (e.g. `auth`, `users`, `settings`,
  `courses`) with its own route handlers, `lib/` modules and pages.
- **RBAC from the root:** roles and permissions are table-driven; no endpoint may remain without a
  permission check (`authorize(...)` from `lib/auth-guard.ts`). Base roles: `SUPER_ADMIN`,
  `ADMIN` (operator), `PARTICIPANT` (user). `SUPER_ADMIN` bypasses permission checks by design.
  Custom roles with any scope must be built on this same root.
- **Participant login is via SMS OTP** verification. Operators and super admins log in with
  username/password.
- **The webinar engine is PlugNmeet**; server-to-server connection uses the `API-KEY` and
  `HASH-SIGNATURE` headers (HMAC-SHA256 of the request body with the Secret) per the official docs,
  against the `<server>/auth` base path.
- The user interface is **Persian and RTL** (this is the only place Persian is allowed — see
  section 9).

## 3) Golden rule: nothing fake or demo

- Every feature must first be built **from the root in the back-end** with real logic and real
  connections to the database/services; then real UI is attached to it.
- **Forbidden:** fake data, mocks, hardcoded responses, dead buttons, demo empty tables,
  "coming soon" with no real back-end, removing validation, swallowing errors, or hiding behind
  `any`.
- If a part is genuinely deferred to a later phase, the UI must state explicitly "this section is
  built in phase X" with no misleading appearance.
- Every API route must be documented and testable; code that compiles but has no real logic is
  incomplete and must not be committed.

## 4) Security — always, from day one

- No token, key, password or secret is ever written/committed into code, files, logs or chat.
  Sensitive configuration is kept only via `.env` (outside git) or the encrypted super-admin
  Settings (AES-256-GCM with `SETTINGS_ENCRYPTION_KEY`).
- Passwords are stored with bcrypt (at least 10 rounds); OTP codes are stored as HMAC-SHA-256
  (the code is combined with `OTP_PEPPER`), never in plain text.
- OTP: 6 digits, default expiry 120 seconds, max 5 attempts, send-rate limit (5 codes / 10 minutes
  per phone number), resend button with delay.
- All user-related queries are scoped by the id and role from the token; a raw id sent from the
  client is never accepted as proof of ownership.
- All endpoint input is validated with Zod (`lib/validation.ts`) before it reaches the database.
- Phone numbers are normalized before storage (`+98`/`0098`/`9` → `09…`, Persian digits → Latin).
- The settings API never returns a stored secret — only a "configured" flag.
- The SMS provider is parsed strictly ("console" or "kavenegar"); an unknown name is an error,
  never a silent fallback to another driver. The console driver writes the one-time code to the
  server log, so it is a development tool: on a production server it is refused unless the
  operator sets `ALLOW_CONSOLE_SMS=true` explicitly, and the application refuses to start with
  it.

## 5) Development phases — each phase starts and closes with owner approval

- **Phase 1 — Foundation (built):** install infrastructure (Docker/Compose/install script),
  GitHub CI/CD, database schema (RBAC, users, OTP, settings, audit log), OTP login +
  username/password login, JWT with refresh, user management, super-admin settings (SMS +
  PlugNmeet with real connection test), the PlugNmeet client module and the SMS module with a real
  driver (Kavenegar + console for development).
- **Phase 2 — Courses & participants (built):** course model, participant import by phone
  (single / comma-separated / pasted column), a PlugNmeet webinar room per course, a participant
  link valid only for defined phone numbers, participant dashboard with their courses and class
  entry, operator course page with per-participant join links.
- **Phase 3 — Exam builder (next):** real exam engine (question, option, score, time, random
  order), exam tab on the course page, initial exam inputs (phone + name), participation only for
  defined phone numbers.
- **Phase 4 — Attendance & reports:** attendance captured from webinar events by phone, exam
  scores, course report tab, real Excel export.
- **Phase 5 — Cleanup & hardening:** security review, logs, optimization, final documentation,
  stable release `v1.0.0`.

## 6) Code rules

- Language: strict TypeScript; no `any` without justification.
- Commits with a clear message, **in English**, imperative mood (e.g. `Add course module`).
- Before any release, at minimum: full build, typecheck and existing unit tests must be green.
- Sensitive files (`.env` and similar) are never committed; only `.env.example`.
- `AGENTS.md` and `CLAUDE.md` refer to this charter and must be kept consistent with it.

## 7) Database, ORM & migration rules (CRITICAL — mandatory from day one)

The database layer is the highest-risk part of this project. These rules exist to guarantee that
`prisma migrate deploy` always produces a correct schema on a fresh PostgreSQL, that no data is
lost, and that every schema change is reviewable and reversible.

### 7.1) Single source of truth

- `prisma/schema.prisma` is the **only** source of truth for the schema.
- Hand-written SQL must **never** be applied to a database directly; schema changes are made only
  through Prisma migrations.
- After any `schema.prisma` change, run `prisma generate` and commit the regenerated client usage
  (never commit generated client code itself; it is git-ignored).

### 7.2) Creating migrations

- Schema changes are captured with `prisma migrate dev --name <change_summary>` (local/dev, needs a
  reachable database) and applied to servers with `prisma migrate deploy` (production, no prompts).
- Every migration lives in `prisma/migrations/<timestamp>_<name>/migration.sql`.
- **Timestamp ordering:** a migration folder timestamp is a sort key. New migrations must be created
  with a timestamp **later** than all existing ones and roughly equal to "now". Never hand-write a
  migration with a future date, and never reuse/renumber an existing timestamp. If ordering is ever
  wrong, fix it immediately before release.
- **Never edit, delete or renumber a migration that has already been applied** to any real
  database. Corrections happen as a **new** migration (additive/forward-fix), not by rewriting
  history.
- **Migration hygiene:** one logical change per migration, keep it small and reviewable, and always
  review the generated SQL before committing it. `CREATE TABLE` statements in the very first (init)
  migration may use `IF NOT EXISTS`; **all later migrations must not** — a later migration must
  fail loudly if its expected state is missing, rather than silently skipping.

### 7.3) Destructive and data-safe changes

- Prefer **additive** changes (add nullable column, add table, add index) over destructive ones.
- Never drop a column/table or narrow a type without an explicit forward plan and owner approval.
- Renames are done in two steps across two releases: (1) add the new column, backfill, start
  writing to both; (2) remove the old column after the owner confirms. Never rename-and-drop in a
  single migration.
- Backfills of existing rows are done with idempotent `UPDATE ... WHERE <condition>` statements,
  never a full-table blind rewrite.

### 7.4) Indexes and constraints

- Every foreign key gets an index. Every column used in a `WHERE`, `ORDER BY` or `JOIN` hot path
  gets an index. Unique constraints for natural keys (`phone`, `username`, `email`, `key`).
- Composite/uniqueness constraints that combine columns are declared explicitly and mirrored in
  `schema.prisma` (`@@unique`, `@@index`, `@@id`) so the schema and SQL never diverge.
- `ON DELETE` behavior (`Cascade` / `SetNull` / `Restrict`) is chosen deliberately per relation and
  documented with a short comment in `schema.prisma`.

### 7.5) Relation integrity (schema ↔ migration parity)

- Every `@relation` must declare `fields` that are a real, properly-constrained column set. Prisma
  requires FK target columns to be `@unique` (for `fields` of equal cardinality). A relation whose
  `fields`/`references` cardinality does not match must be fixed immediately — it breaks
  `prisma generate`.
- **The migration set must reproduce the schema exactly.** Before a release that touches the DB,
  compare a fresh `prisma migrate deploy` result against `schema.prisma` (for example with
  `prisma migrate diff --from-url <fresh-db> --to-schema-datamodel prisma/schema.prisma`); the diff
  must be empty. No release may ship with a non-empty diff.

### 7.6) Seeding

- Seeding is **idempotent** and safe to run many times (`upsert` on natural keys; never blind
  `create`).
- Seeds contain **only** data, never schema/table creation. Schema creation is `prisma migrate
  deploy`'s job exclusively.
- Seed and migrations must stay in sync: if a migration adds a table that needs default rows, the
  seed (not the migration) provides those rows.
- The migrations and the seed run in a **separate one-shot tools container**
  (`prisma migrate deploy → node prisma/seed.js`) and fail fast on the first non-zero exit. The
  application container starts only after that job finished successfully
  (`service_completed_successfully`), so any failure aborts startup instead of booting a broken
  instance. The application image itself never migrates the database.

### 7.7) Migration verification before release

- Before publishing a release that changes the schema, verify on a **clean/fresh PostgreSQL** that
  `prisma migrate deploy` succeeds from zero, that the schema diff is empty (7.5) and that a second
  `seed` run is a no-op.
- Prefer validating on real PostgreSQL (a container, or an embedded/temporary instance) rather than
  assuming the SQL is correct by inspection.

## 8) Repository & language policy (all code, docs, CI and GitHub)

- **All developer-facing content is written in English**, with no exceptions. This includes:
  documentation (`README.md`, `PROJECT_RULES.md`, `AGENTS.md`, `CLAUDE.md`), source-code comments,
  Prisma `schema.prisma` comments and migration SQL comments, seed descriptions, GitHub Actions
  workflows, Dockerfiles, `deploy/` scripts, `.env.example`, package descriptions, commit messages,
  pull requests, issues and changelog entries.
- **Reason:** mixed Persian/English in code and configuration causes encoding and tooling problems
  (broken builds, unparseable files, confusing diffs, hard-to-search errors). Keeping the
  repository uniformly English keeps builds and CI reliable and the code searchable.
- **The only Persian in the repository is the product's user-facing interface** — see section 9.

## 9) Product UI language (the one Persian zone)

- The end-user application **must be fully Persian and right-to-left (RTL)**. This applies to:
  `app/` pages and layouts, `components/` UI text, UI labels/buttons/placeholders, table headers,
  `Ant Design` `ConfigProvider` locale, and the HTML `lang="fa" dir="rtl"` document.
- **User-facing back-end strings are also Persian** because they are displayed in the UI: API
  validation/error messages (e.g. OTP and login errors, settings and course errors) and the SMS OTP
  message template. These reach the end user, so they stay Persian.
- Everything that is **not** shown to an end user (logs, internal log messages, comments, docs, CI,
  scripts) is English per section 8.

## 10) Installer rules (scripts/deploy.sh — the installer never breaks a healthy install)

`scripts/deploy.sh` is the single self-contained server installer (`pluglms-deploy`: `install |`
`update | diagnose | backup | rollback | uninstall`). It manages the whole stack: the `.env`, the
secrets, the Compose project and the per-release GHCR images. These rules keep it from ever
turning a healthy installation into a broken one.

### 10.1) Environment contract (app ↔ installer)

- Every variable the application reads (`process.env.*`, including the boot assertions in
  `instrumentation.ts`) must exist in every place the installer owns:
  1. the fresh `.env` template in `write_env_file`,
  2. the upgrade fill list in `write_env_file`,
  3. the embedded compose environment of the `app` service in `write_compose_file`
     (tools-only variables such as `SUPER_ADMIN_PASSWORD_ENCRYPTED` belong to the
     `migrate`/`seed` services, not to `app`),
  4. `.env.example`.
- A variable the application never reads must not be kept in or added to these places (dead keys
  are removed, never accumulated).
- `bats tests/deploy.bats` enforces this contract; every new application variable extends the test.

### 10.2) Healing, not breaking

- `normalize_boot_env` repairs boot-blocking `.env` values in place (missing/placeholder/too-short
  secrets, a malformed `MAINTENANCE_ENABLED`, a wrong `APP_ORIGIN`) and logs what it repaired; the
  application itself keeps its strict boot validation and must never be loosened to accept a
  broken configuration.
- `POSTGRES_PASSWORD` is never rotated: the database volume was initialized with it.
- `SETTINGS_ENCRYPTION_KEY` is never rotated while `SUPER_ADMIN_PASSWORD_ENCRYPTED` is set — the
  stored password would become undecryptable. Rotate the key only after re-issuing the
  super-admin password.
- `update` heals the `.env` first, then pulls the new images.

### 10.3) Success is health-gated

- `install` and `update` report success only after `/api/health` answers 200 (`wait_healthy`). A
  failed gate never reports success; `update` rolls back to the previous image tag on failure.
- A piped install (`curl … | bash`) never reads stdin: it first places the script copy at
  `/usr/local/bin/pluglms-deploy`, then runs non-interactively with generated defaults.

### 10.4) One tag everywhere

- The `app` and `tools` images always run the same `IMAGE_TAG`. The operator upgrades the server
  with `sudo pluglms-deploy update`; the installer bumps itself from the latest GitHub release.

### 10.5) Database operations (the `db` subcommand family)

- PostgreSQL only. `pluglms-deploy db` offers `backup`, `restore`, `list`, `status`,
  `health`, `doctor`, `migrate` plus a database menu in the interactive menu (option 5,
  with backup, restore and doctor).
- The application container never runs migrations. Only the one-shot `migrate`
  service does (`prisma migrate deploy` + seed), driven by the installer.
- The database password never appears on a command line, in an argument list or in a
  log: `psql`/`pg_dump` run inside the `db` container with its own environment, and
  the deploy log is secret-masked.
- `db restore` is destructive, so it must: ask for confirmation (TTY, `--yes`, or
  explicit `NONINTERACTIVE=1`), keep a fresh "pre-restore" backup of the current
  data before anything is dropped, stop the app during the restore, feed the dump
  to `psql` with `ON_ERROR_STOP=1`, run the migrate service afterwards, and gate
  the end of the run on app health. Any failure leaves clear messages about which
  state the database is in and which backups exist.
- `db doctor` is read-only and prints one `[ok]/[warn]/[FAIL]` line per check
  (containers, `pg_isready`, `SELECT 1`, server version, database size, app
  `/api/health`, migration state, broken rows in `_prisma_migrations`, schema
  parity with `prisma/schema.prisma`, backup age). Exit code 1 on any `[FAIL]`.
