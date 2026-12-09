# PlugLMS installer profile (Phase 0 report)

This report was written **before** any installer code, as required by the installer prompt.
Every installer decision in `scripts/project.conf` traces back to a finding here.

## 1) Stack and runtime

| Item | Finding | Evidence |
| --- | --- | --- |
| Language / runtime | TypeScript on Node.js; engines `>=20.9.0`, but Prisma 7.10.1 requires Node **>= 22** | `package.json` (`engines`), `.github/workflows/ci.yml` ("Prisma 7.10.1 requires Node >=22") |
| Framework | Next.js 16.5.0 (App Router), React 19.3.1, AntD 5, strict TS | `package.json`, `PROJECT_RULES.md` §2 |
| Layout | Single package, **no monorepo**: `app/` + `components/` + `lib/` + `prisma/` | `PROJECT_RULES.md` §2, repo root |
| Build step | Yes: `prisma generate && next build` (`npm run build`) | `package.json` `scripts.build` |
| Lockfile | `package-lock.json` present → install with `npm ci` | repo root |
| Runtime command | One process: `next start` on `APP_PORT` (default 8080). `output: 'standalone'` is set for the Docker image; on a host install `next start` serves the same app from the repo tree | `package.json` `scripts.start`, `next.config.mjs`, `Dockerfile` |
| WebSockets / SSE | **None.** The webinar engine PlugNmeet is an *external* server; this app talks to it server-to-server over HTTPS (`lib/plugnmeet.ts`, axios). No Upgrade headers needed in nginx | `PROJECT_RULES.md` §2, `lib/plugnmeet.ts` |

## 2) Process model

One service only. The same process serves the UI and the API (single Next.js monolith,
`PROJECT_RULES.md` §2 "one container — the same process serves the UI and the API").
The database is **not** part of the app process; it is provisioned by the installer as a host
service and reached over the loopback interface.

## 3) Database

| Item | Finding | Evidence |
| --- | --- | --- |
| Engine | **PostgreSQL only** (charter; no other engine may be supported) | `PROJECT_RULES.md` §2, §7 |
| Selection | `DATABASE_URL` env var (Prisma 7 reads it from `prisma.config.ts`, not the schema) | `prisma.config.ts`, `.env.example` |
| ORM / migrations | Prisma only; migrations in `prisma/migrations/<ts>_<name>/migration.sql`; apply with `npx prisma migrate deploy` | `prisma/schema.prisma`, `PROJECT_RULES.md` §7.2 |
| Auto-migrate at boot | **No.** The app never migrates; a separate one-shot step runs migrate + seed before the app starts | `PROJECT_RULES.md` §7.6, `docker-compose.yml` (`migrate` service) |
| Seed | `node prisma/seed.js` — idempotent (upserts; never resets an existing super admin) | `prisma/seed.js` |
| Backup / restore | `pg_dump` / `psql` against `DATABASE_URL` (plain SQL format, friendly across versions). No project script exists; standard client tools are the app's mechanism | §7 charter silence + `DATABASE_URL` |
| Super-admin credential | Stored **only encrypted**: `SUPER_ADMIN_PASSWORD_ENCRYPTED` = `iv:tag:cipher` (base64, AES-256-GCM, key = SHA-256 of `SETTINGS_ENCRYPTION_KEY`). Plain `SUPER_ADMIN_PASSWORD` is legacy-only and warned about. Helper: `scripts/rotate-super-admin-password.js --encrypt-only` (reads `NEW_SUPER_ADMIN_PASSWORD`, prints `ENCRYPTED=<payload>`) | `prisma/admin-credentials.js`, `scripts/rotate-super-admin-password.js` |

## 4) Config and secrets (from `.env.example` and every `process.env` read in `lib/`)

| Variable | Class | Notes |
| --- | --- | --- |
| `NODE_ENV`, `APP_PORT` | optional tuning | port default 8080 |
| `APP_ORIGIN` | **required at install** | public base URL; the app refuses to start without it in production (`lib/http.ts`) |
| `DATABASE_URL` | **required at install** | built from the Postgres answers |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | **generated secret** | ≥ 32 chars, no fallback (`lib/jwt.ts`) |
| `SETTINGS_ENCRYPTION_KEY` | **generated secret** | exactly 32 or 64 hex chars (`lib/crypto.ts`); **data-encrypting** — losing it loses the encrypted settings and the admin credential |
| `OTP_PEPPER` | **generated secret** | ≥ 16 chars (`lib/crypto.ts`) |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | install questions | used to provision the role/db and to build `DATABASE_URL` |
| `SUPER_ADMIN_USERNAME` | install question (default `superadmin`) | |
| `SUPER_ADMIN_PASSWORD_ENCRYPTED` | **generated** by the installer via the node helper; the plain password is printed once and never stored | `prisma/admin-credentials.js` |
| `SUPER_ADMIN_PHONE` | optional | |
| `SMS_PROVIDER`, `ALLOW_CONSOLE_SMS`, `KAVENEGAR_*` | optional (fallback; primary is the DB settings) | strict parse, `console` refused in production |
| `PLUGNMEET_*` | optional (fallback) | |
| `MAINTENANCE_*`, `EXAM_ATTEMPT_RETENTION_DAYS`, `JOIN_LINK_TTL_HOURS` | optional tuning | strict validation in the app |
| `POSTGRES_IMAGE`, `GHCR_OWNER`, `IMAGE_TAG` | Docker-stack only (dev compose / GHCR images) — **not** used by the host installer | `.env.example`, `docker-compose.yml` |

## 5) System packages

`package.json` has **no native dependencies** (no sharp/ffmpeg/imagemagick), and no shell-outs to
system binaries in `lib/`. Required system packages: `curl`, `ca-certificates`, `git`, `nginx`,
`postgresql` (server) + `postgresql-client` (pg_dump/psql), and `certbot` + `python3-certbot-nginx`
only when TLS mode = Let's Encrypt. Node 22 comes from NodeSource.

## 6) Health

`GET /api/health` exists: 200 when the DB answers `SELECT 1`, 503 otherwise — a good install/update
gate. Evidence: `app/api/health/route.ts`. No project change needed.

## 7) Existing deploy assets

| Asset | Finding |
| --- | --- |
| `Dockerfile` (runtime + tools) and root `docker-compose.yml` | development stack + GHCR release images — **kept**; they are the container distribution channel, independent of the host installer |
| `deploy/` (installer v3: `install.sh`, `compose.yml`, `postgres-mirror.Dockerfile`, `tests/`) | the old Docker-Compose installer — **removed** in the same change that introduces `scripts/install.sh` |
| CI workflows | `ci.yml` (build/test + tools-image DB verification) and `release.yml` (GHCR images on release). The postgres-mirror step exists only for the old installer and is removed with it |
| Version source | `package.json` `version` (currently `0.2.0-alpha.22`); release tags are `v<version>` |
| CHANGELOG | release notes files `RELEASE_NOTES_*.md` per release |

## 8) State on disk (must survive updates)

- PostgreSQL cluster: `/var/lib/postgresql` (apt-managed) — untouched by updates.
- Application `.env`: `/opt/pluglms/.env` — written once, never overwritten non-empty values.
- Backups: `/opt/pluglms/data/backups/` — never touched by updates or removal without confirmation.
- Logs: journald (`journalctl -u pluglms`) + `/opt/pluglms/logs/install.log`.
- No uploads directory exists on disk; participant imports are pasted text and all data lives in
  PostgreSQL. The `data/` directory therefore only carries backups.

## 9) Open questions (answered by the charter or left to the installer's questions)

- Domain / TLS mode / ports / DB credentials → asked by the installer at runtime (repo cannot answer).
- Which DB to support → charter: PostgreSQL only (no question needed).
- Deploy target → Debian 12 / Ubuntu 22.04 / 24.04; the installer verifies the distro in preflight.
