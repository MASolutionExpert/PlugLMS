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

## Server installation (install bundle)

Everything a fresh Ubuntu/Debian server needs is installed by one command. The script prepares the
host (Docker Engine and the **Compose v2** plugin, installed from the official Docker repository
with regional mirrors as a fallback), writes a `.env` with random secrets, pulls the release
images, starts the stack and waits for the app to answer `/api/health`.

The application is deployed as a **Docker Compose stack with three services**:

| Service | Image | Role |
| --- | --- | --- |
| `db` | `ghcr.io/<owner>/pluglms-postgres:16-alpine` | PostgreSQL 16 (Alpine); the data lives in the named volume `pgdata` |
| `migrate` | `ghcr.io/<owner>/pluglms-tools:<tag>` | one-shot job: `prisma migrate deploy` + the idempotent seed |
| `app` | `ghcr.io/<owner>/pluglms:<tag>` | the Next.js standalone server (UI and API in one process) |

The database is **not** installed on the host any more: PostgreSQL is a Compose service, it is
never published to the network, and the containers address it by its service name (`db`). The
PostgreSQL image is mirrored into GHCR by the release workflow, so a server that cannot reach
Docker Hub still installs; when the mirror is unavailable the installer falls back to the
official `postgres:16-alpine` image and writes the change back to the `.env`.

The deployment state lives in `/opt/pluglms` (override with `PLUGLMS_HOME`):

```
/opt/pluglms/
  .env            configuration and secrets (mode 0600)
  compose.yml     the stack definition of the deployed release
  install.sh      the installer of the deployed release
  backups/        database dumps (gzipped) and the rollback manifests
  logs/           installer logs
```

### Commands

```bash
# 1) Get the install bundle (from this repo's Releases, or clone it)
git clone https://github.com/MASolutionExpert/PlugLMS.git
cd PlugLMS

# 2) Run the installer as root (sudo is not required when already root)
sudo bash deploy/install.sh install
```

| Command | What it does |
| --- | --- |
| `install` | prepare the host, write the `.env`, pull the images, migrate, start, verify the health |
| `update` | back up, pull the new tag, migrate, recreate, verify; rolls back automatically when the new release is not healthy |
| `rollback` | go back to the previous tag; schema aware (the database backup is restored when the target release does not know the applied migrations) |
| `backup` | write a `pg_dump` of the database into `backups/` (gzipped) |
| `restore` | restore a dump (the file is selected interactively or with `--file`) |
| `import-db` | import a legacy host database into the container database (`--from-url <url>`) |
| `status` | the deployed release, the state directory, the health and the containers |
| `logs` | the container logs (`--service app\|db\|migrate`) |
| `doctor` | diagnose the host (Docker, disk, registry) and the deployment |
| `uninstall` | stop and remove the containers; `--purge` also removes the volume and the state directory |
| `menu` | interactive menu (the default when the script runs on a terminal) |

Options: `--tag <version>`, `--service <name>`, `--file <path>`, `--from-url <url>`, `--purge`,
`-y`/`--yes` (no confirmation prompts), `-h`/`--help`, `-v`/`--version`.

```bash
sudo bash deploy/install.sh install --tag 0.2.0-alpha.20   # install a specific release
sudo bash deploy/install.sh install --yes                   # unattended install
sudo bash deploy/install.sh update --yes                    # update to the latest release
sudo bash deploy/install.sh update --tag 0.2.0-alpha.21 --yes
sudo bash deploy/install.sh rollback                        # go back to the previous release
sudo bash deploy/install.sh backup                          # write a database dump
sudo bash deploy/install.sh restore --file /opt/pluglms/backups/20260101T000000Z-manual.sql.gz
sudo bash deploy/install.sh import-db --from-url 'postgresql://user:pass@old-host:5432/pluglms'
sudo bash deploy/install.sh status
sudo bash deploy/install.sh logs --service app
sudo bash deploy/install.sh doctor
sudo bash deploy/install.sh uninstall --purge
```

An update pulls the tag of the **latest published release** (read from the GitHub API; the pinned
`DEFAULT_TAG` is only the fallback when GitHub cannot be reached). It writes a database backup
**before** anything is changed and aborts when that backup fails — nothing is changed without a
recoverable copy of the data. The backup and the target tag are recorded in a rollback manifest
(`backups/rollback-<to-tag>.manifest`), so `rollback` knows both the previous release and the
matching dump. When the new release does not become healthy, the installer restores the previous
images and the backup automatically.

The migrations and the seed run in the separate one-shot `migrate` service, never in the
application container: the app image holds only the Next.js standalone server and starts after
the migration job finished successfully (`service_completed_successfully`).

### Configuration

The values that are not written by the installer itself are read from the environment:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PLUGLMS_HOME` | `/opt/pluglms` | the state directory (`.env`, `compose.yml`, `backups/`) |
| `PLUGLMS_HEALTH_ATTEMPTS` | `90` | how many times the health endpoint is probed after a start |
| `PLUGLMS_HEALTH_INTERVAL` | `3` | seconds between two health probes |
| `PLUGLMS_DB_WAIT_ATTEMPTS` | `60` | how many times the database container is probed |
| `PLUGLMS_DB_WAIT_INTERVAL` | `2` | seconds between two database probes |
| `PLUGLMS_APT_KEYRING_DIR` | `/etc/apt/keyrings` | where the Docker apt key is stored |
| `PLUGLMS_APT_SOURCES_DIR` | `/etc/apt/sources.list.d` | where the Docker apt source is written |
| `PLUGLMS_DOCKER_MIRRORS` | Docker, Aliyun and Tencent | comma separated list of the Docker download mirrors |
| `PLUGLMS_ASSUME_YES` | `0` | `1` answers every confirmation with yes |
| `PLUGLMS_SKIP_SELF_UPDATE` | `0` | `1` keeps the local installer and stack definition instead of downloading the ones of the new tag |

The `apt` calls of the installer touch only the Docker source list and never wait longer than 15
seconds for a mirror, so an unreachable regional mirror cannot block the installation.

- App: `http://SERVER_IP:8080`
- Health endpoint: `http://SERVER_IP:8080/api/health`
- The super admin password is stored encrypted in `.env`
  (`SUPER_ADMIN_PASSWORD_ENCRYPTED`, AES-256-GCM with `SETTINGS_ENCRYPTION_KEY`) — the plain
  password is never written to the file. To rotate it, run the helper of the tools image and
  copy the printed `ENCRYPTED=` payload into `SUPER_ADMIN_PASSWORD_ENCRYPTED`:

```bash
export NEW_SUPER_ADMIN_PASSWORD='<new-password>'
sudo -E docker compose --project-name pluglms --env-file /opt/pluglms/.env \
  -f /opt/pluglms/compose.yml run --rm -T -e NEW_SUPER_ADMIN_PASSWORD migrate \
  node scripts/rotate-super-admin-password.js --apply
```

### Required runtime configuration

Two values are mandatory in production — the application refuses to start without them instead of
falling back to a guess:

- `APP_ORIGIN` — the public base URL of the deployment (for example `https://lms.example.com`).
  Every participant link is built from it, so it is never derived from a request header (a caller
  could point it anywhere). The installer pre-fills it with the detected host address and asks for
  the real domain; `.env.example` documents the format.
- `OTP_PEPPER` — a random secret of at least 16 characters that is mixed into the OTP hash
  (HMAC-SHA-256). Without it, a database dump makes every 6-digit code brute-forceable. The
  installer generates one when the `.env` has none; rotating it invalidates the codes that are
  still waiting to be verified.

The container's housekeeping job (prune of expired OTP codes, expired/revoked refresh tokens and
old finished exam attempts) is driven by three optional values:

- `MAINTENANCE_ENABLED` — `true` (the default, and the value when it is unset) runs the
  housekeeping job; `false` disables it completely. Only these two values are accepted: any
  other value is a hard error and the application refuses to start instead of guessing.
- `EXAM_ATTEMPT_RETENTION_DAYS` — how many days a **finished** exam attempt is kept. It is empty by
  default, which keeps every attempt forever: the retention window is the owner's decision.
- `MAINTENANCE_DRY_RUN` — set it to `true` to make the prune only count what it would delete,
  without deleting anything. Run it once to inspect the effect, then set it back to `false`.

A participant join link is a one-time invitation, so its lifetime is configurable:

- `JOIN_LINK_TTL_HOURS` — how long a participant join link stays valid, in hours (default: `72`,
  allowed range: `1`–`720`). A link stops working at its expiry and can be used only once; when it
  expires, the operator issues a fresh one from the course page ("لینک جدید"). A malformed value is
  a hard error: the application refuses to run with it instead of issuing links that never expire.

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
