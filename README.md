# PlugLMS — Organizational Training Platform

An organizational learning management system (LMS) with [PlugNmeet](https://www.plugnmeet.org)
webinars, SMS OTP login, and full access control (RBAC).

- **Stack:** a single **Next.js 16 (App Router) monolith** + Prisma + PostgreSQL
- **UI:** React 19 + Ant Design 5, **Persian / RTL**
- **One process, one container:** the Next.js app serves both the UI (`app/`) and the API
  (`app/api/`)
- **Webinar:** PlugNmeet engine (server-to-server via API-KEY + HMAC-SHA256 signature)

## Project charter

Release, development and security rules are recorded in [`PROJECT_RULES.md`](PROJECT_RULES.md) and
are mandatory for everyone. Summary: every change is pushed immediately and **released as its own new Prerelease**, so it can
be applied on the server; the owner tests on a real server, and only after approval does a version
become **Stable**. No fake/demo features are built — everything is built from the root.

**Language policy:** all developer-facing content (docs, comments, CI, Dockerfiles, scripts,
commits, release notes) is written in **English**. The product's end-user interface (`app/`
pages/layouts, `components/`, user-facing API messages, SMS template) stays **Persian / RTL**. See
sections 8-9 of `PROJECT_RULES.md`.

## Project layout

```
app/                     Next.js App Router — Persian RTL pages + API route handlers
  api/auth/...           OTP request/verify, username/password login, refresh, logout
  api/users/             user management (users.manage)
  api/roles/             roles and permissions list (users.manage)
  api/settings/          super-admin settings + real connection tests (settings.manage)
  api/courses/           courses, participants, per-phone join links, room provisioning
  api/me/                participant's own courses and class entry
  api/join/              public entry through a per-phone access link
  api/plugnmeet/webhook/ inbound PlugNmeet webhook — captures real webinar attendance
  api/health/            liveness probe
  dashboard/             operator / super-admin panel
  courses/[id]/          course page: status, participants, join links
  my/                    participant dashboard
  join/[token]/          participant entry page (phone verification)
components/              client UI panels (users, courses, settings, shell)
lib/                     shared server code (prisma, jwt, auth-guard, settings, sms, plugnmeet,
                         validation, crypto, audit, join flow, phone import)
prisma/                  schema, migrations, idempotent seed
```

## Roles and permissions

RBAC is table-driven: roles and permissions are rows in PostgreSQL, and every route handler calls
`authorize(request, '<permission>')` from `lib/auth-guard.ts`. `SUPER_ADMIN` bypasses permission
checks; `ADMIN` (operator) gets the operational permissions; `PARTICIPANT` logs in with SMS OTP and
sees only their own courses.

- Settings secrets (Kavenegar API key, PlugNmeet key/secret) are stored AES-256-GCM encrypted and are
  never returned by the API — only a "configured" flag.

## Server installation (installer v3)

The installer is a single script, `deploy/install.sh` (version 3). It has **no interactive menu and
no package manager**: it never runs `apt`, never installs Docker, and never touches
`systemctl`. Its prerequisites are **Docker Engine and the Compose v2 plugin**, which must already
be on the server; when one is missing, the script fails with a pointer to the official install
guide (https://docs.docker.com/engine/install/) instead of trying to install anything.

All images are pulled **from GHCR only** — there is no Docker Hub fallback. The PostgreSQL image is
mirrored into GHCR by the release workflow (`ghcr.io/<owner>/pluglms-postgres:16-alpine`), so a
server without Docker Hub access still installs.

Before anything is changed, the preflight verifies:

- the script runs as root,
- the `docker` binary exists and the daemon answers,
- Compose v2 is available,
- the **Docker Root Dir is writable** — a read-only data root is the usual cause of
  `Error response from daemon: read-only file system` during pulls, and the script fails with the
  exact remediation (remount read-write, or set a writable `data-root` in
  `/etc/docker/daemon.json`, then verify with `docker pull hello-world`). `doctor` reports the same
  condition.

The application is deployed as a **Docker Compose stack with three services** (`deploy/compose.yml`):

| Service | Image | Role |
| --- | --- | --- |
| `db` | `ghcr.io/<owner>/pluglms-postgres:16-alpine` | PostgreSQL 16 (Alpine); the data lives in the named volume `pgdata` |
| `migrate` | `ghcr.io/<owner>/pluglms-tools:<tag>` | one-shot job: `prisma migrate deploy` + the idempotent seed |
| `app` | `ghcr.io/<owner>/pluglms:<tag>` | the Next.js standalone server (UI and API in one process) |

The database is a Compose service, not a host package: no apt repository is involved, it is never
published to the network, and the containers address it by its service name (`db`).

### Commands

```bash
# 1) Get the code
git clone https://github.com/MASolutionExpert/PlugLMS.git
cd PlugLMS

# 2) Run the installer as root (Docker Engine + Compose v2 must already be installed)
sudo bash deploy/install.sh install
```

| Command | What it does |
| --- | --- |
| `install [--tag TAG]` | preflight, pull the images, write `deploy/.env`, start `db`, encrypt the super-admin password, migrate, start, wait for `/api/health` |
| `update [--tag TAG]` | preflight, pull the new tag, migrate, recreate the stack, verify the health |
| `status` | the containers (`docker compose ps`) and the health endpoint |
| `logs [--service S]` | follow the container logs |
| `backup [--out FILE]` | `pg_dump` of the database into `deploy/state/backups/` |
| `restore --file FILE` | pipe a dump back into `psql` (asks for confirmation) |
| `doctor` | diagnose Docker, Compose, the Docker Root Dir writability and a GHCR pull |
| `uninstall [--purge]` | stop the stack; `--purge` also removes the volumes and `deploy/.env` |
| `help` | show the usage |

There is no menu and no default command: running the script without a subcommand prints the usage
and exits with code 2. Options: `--tag`, `--owner`, `--service`, `--out`, `--file`, `--purge`,
`-h`/`--help`.

```bash
sudo bash deploy/install.sh install --tag 0.2.0-alpha.22   # install a specific release
sudo bash deploy/install.sh update --tag 0.2.0-alpha.23    # move to a new release
sudo bash deploy/install.sh status
sudo bash deploy/install.sh logs --service app
sudo bash deploy/install.sh backup
sudo bash deploy/install.sh restore --file deploy/state/backups/pluglms-backup-<date>.sql
sudo bash deploy/install.sh doctor
sudo bash deploy/install.sh uninstall --purge
```

### Configuration and state

Everything the installer manages lives next to the stack definition (override the paths with
`PLUGLMS_ENV_FILE`, `PLUGLMS_COMPOSE_FILE`, `PLUGLMS_STATE_DIR`, `PLUGLMS_BACKUP_DIR`):

```
deploy/
  .env             configuration and secrets (mode 0600, never committed)
  compose.yml      the stack definition
  state/backups/   database dumps
```

`install` writes `deploy/.env` with random secrets (`POSTGRES_PASSWORD`, `SETTINGS_ENCRYPTION_KEY`,
`OTP_PEPPER`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, mode 0600) and the tag in `IMAGE_TAG`.
Re-running `install` keeps an existing `.env` and only updates the tag, so secrets are never
rotated by accident.

The super-admin password is generated randomly, shown **once** in the install summary, and stored
only in its encrypted form (`SUPER_ADMIN_PASSWORD_ENCRYPTED`, AES-256-GCM with
`SETTINGS_ENCRYPTION_KEY`) — the plain value is never written to any file. The encryption runs in
the one-shot `migrate` service via
`node scripts/rotate-super-admin-password.js --encrypt-only`.

Environment variables the installer reads:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PLUGLMS_HEALTH_ATTEMPTS` | `60` | how many times the health endpoint is probed after a start |
| `PLUGLMS_HEALTH_INTERVAL` | `3` | seconds between two health probes |
| `PLUGLMS_ENV_FILE` / `PLUGLMS_STATE_DIR` / `PLUGLMS_BACKUP_DIR` | under `deploy/` | where the `.env`, state and backups live |
| `PLUGLMS_TAG` / `PLUGLMS_OWNER` | latest release / `masolutionexpert` | the image tag and the GHCR owner |
| `PLUGLMS_ASSUME_YES` | `0` | `1` answers every confirmation with yes (non-interactive runs) |

- App: `http://SERVER_IP:8080` (`APP_PORT` in `deploy/.env`)
- Health endpoint: `http://SERVER_IP:8080/api/health`

`APP_ORIGIN` must be set to the public base URL of the deployment (for example
`https://lms.example.com`): every participant link is built from it. The migrations and the seed
run in the separate one-shot `migrate` service, never in the application container; the app starts
only after that job finished successfully (`service_completed_successfully`).

## Local development

```bash
npm ci                      # reproducible install from package-lock.json
cp .env.example .env        # set the values
npx prisma migrate deploy   # apply migrations
npm run db:seed             # roles + super admin
npm run dev                 # http://localhost:3000
npm test                    # unit tests
npm run typecheck           # types only
```

For any database schema change, read the [`database-migrations`](.github/skills/database-migrations.md)
skill first.

## Super-admin settings

In the panel → **Settings**:

- **SMS:** provider (console for development, Kavenegar for real SMS), API key, sender, and "send a
  test message" — the test really sends through the configured driver. The console driver writes
  the one-time code to the server log, so it is refused on a production server unless
  `ALLOW_CONSOLE_SMS=true` is set explicitly in `.env`.
- **Webinar (PlugNmeet):** server URL, API key, API secret, and "test connection" — a real signed
  request to `<server>/auth/room/isRoomActive` proves the credentials. Keys are stored encrypted.

Saving settings applies them immediately (no restart): the SMS driver and PlugNmeet client are
reconfigured from the database on the next external call.

## Courses and participants (phase 2)

- Creating a course provisions its PlugNmeet room (`pluglms-course-<id>`, recreated per session).
- Participants are imported by phone (single, comma-separated, or a pasted Excel column); each phone
  becomes a `PARTICIPANT` user, a course member, and gets one unique access link:
  `/join/<token>`.
- The access link is valid **only for the phone number it was issued for**; on entry the phone is
  checked against the token row, then a real PlugNmeet join token is issued.
- The access link is **one-time and expiring**: it is consumed by the first successful entry, and it
  stops working at its expiry (`JOIN_LINK_TTL_HOURS`, default 72 hours). The course page shows the
  state of every link (معتبر / منقضی / استفاده‌شده) and can issue a fresh one ("لینک جدید").
- The participant dashboard (`/my`) lists the caller's courses and joins the class through the same
  server-side flow.

## Attendance capture (phase 4)

Attendance is captured from a **real webinar-join event**, not from issuing a join token. A join
token only proves our server asked PlugNmeet for a URL — the participant may never actually open it.
So PlugNmeet fires `participant_joined` when someone truly enters the room, and our webhook
`POST /api/plugnmeet/webhook` verifies that event's signature and records attendance for the phone
that is enrolled in the matching course.

**Required server-side configuration.** For any attendance to be captured, the PlugNmeet server must
be told to send its webhooks to this app. On the PlugNmeet host, edit `config.yaml`:

```yaml
client:
  webhook_conf:
    enable: true
    url: "https://<pluglms-host>/api/plugnmeet/webhook"
```

Then restart the PlugNmeet server. Without this, no events arrive and the course report shows
everyone as absent — that is a configuration gap, not a bug.

How the webhook is trusted: PlugNmeet signs each webhook with a short-lived HS256 JWT carried in the
`Authorization` header, signed with the same API secret, whose `sha256` claim is the
`base64(sha256(raw body))`. The app verifies that JWT and recomputes the body hash before doing
anything, so a forged event is rejected with `401`. Events for other event types, unknown rooms, or
phones that are not enrolled in the course are acknowledged but ignored — attendance is never
fabricated for a phone that was not actually in the roster.

The public join link (`/join/<token>`) and the participant dashboard both work whether or not
`webhook_conf` is enabled; they always issue a real join token. Only the *attendance record* depends
on the webhook being configured.

## License

MIT
