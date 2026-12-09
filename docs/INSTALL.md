# Installing PlugLMS on a server (Debian 12 / Ubuntu 22.04 / 24.04)

The host installer sets everything up on a clean server **without Docker**:
apt packages, Node.js 22, PostgreSQL, nginx with TLS, secrets, migrations, a
hardened systemd service and a one-line install command. Evidence for every
decision: [`installer-profile.md`](installer-profile.md).

## One-line install

```bash
curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/install.sh | sudo bash
```

The script asks a few questions (domain, TLS mode, port, database, super-admin
name), installs the stack, and prints the URL plus the super-admin password
**once** (only its encrypted form is stored in `.env`).

## The service menu

After the first install, the same script lives on the server as
`pluglms-deploy`:

| Option | Action |
| ------ | ------ |
| 1 | **Install** — full guided install (also used to re-run a failed step) |
| 2 | **Update** — backup → newest release tag → build → migrate → seed → health check; automatic rollback on failure |
| 3 | **Restart** — restart the service and wait for `/api/health` |
| 4 | **Edit settings** — open `/opt/pluglms/.env` in an editor, then reload and re-check health |
| 5 | **Database tools** — backup now / restore / migrations / re-seed / list backups |
| 6 | **Remove** — stop and delete app + service + nginx site; database and app dir only with a second confirmation |
| 7 | **Update this menu** — replace `pluglms-deploy` with the newest installer |
| 8 | **Mirrors** — set runtime/apt/package mirrors for this run |
| 9 | **Logs** — installer log or `journalctl` for the app |
| 0 | **Exit** |

## What is installed where

| Path | Purpose |
| ---- | ------- |
| `/opt/pluglms` | Application (git checkout of the release tag) |
| `/opt/pluglms/.env` | All configuration, mode `0600`, loaded by systemd |
| `/opt/pluglms/data/` | Data directory — never touched by updates |
| `/opt/pluglms/data/backups/<timestamp>/` | Per-update backup: `database.sql`, `.env`, `commit.txt` |
| `/opt/pluglms/logs/install.log` | Installer log |
| `/etc/systemd/system/pluglms.service` | The app service (runs as user `pluglms`, no shell) |
| `/etc/nginx/sites-available/pluglms.conf` | Reverse proxy (HTTP first, TLS rewrites it) |
| `/usr/local/bin/pluglms-deploy` | The menu command |

## Environment variables in `.env`

Written by the installer: `NODE_ENV`, `PORT`/`APP_PORT`, `DATABASE_URL`,
`POSTGRES_PASSWORD`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`,
`SETTINGS_ENCRYPTION_KEY`, `OTP_PEPPER`, `SUPER_ADMIN_USERNAME`,
`SUPER_ADMIN_PASSWORD_ENCRYPTED`. Optional integrations (PlugNmeet, SMS
provider keys) are set in the app under **Settings**, or uncommented in
`.env` (`PLUGNMEET_*`, `SMS_PROVIDER`, `KAVENEGAR_*`).

Secret rules: generated from `/dev/urandom`, validated by format, never
rotated by the installer. `SETTINGS_ENCRYPTION_KEY` encrypts stored settings —
if it is missing but the database has data, the installer **stops** instead of
generating a new key (that would make existing data unreadable). Restore the
old `.env` from `data/backups/<timestamp>/.env` instead.

## Non-interactive install (automation)

```bash
sudo -E env \
  PLUGLMS_NONINTERACTIVE=1 \
  PLUGLMS_DOMAINS=lms.example.com \
  PLUGLMS_TLS_MODE=letsencrypt \
  PLUGLMS_TLS_EMAIL=admin@example.com \
  PLUGLMS_APP_PORT=8080 \
  bash install.sh
```

Answers are read from `PLUGLMS_*` variables and fall back to defaults
(`APP_PORT=8080` — or the first free port when it is busy, DB
`pluglms`/`pluglms` on `127.0.0.1:5432` with a generated password,
certificate notices without an email). A destructive action (remove, restore)
additionally needs `PLUGLMS_CONFIRM_DESTRUCTIVE=yes`.

Useful flags: `--dry-run` (show the plan, change nothing), `--tag vX.Y.Z`
(pin a release), `--offline /path/to/PlugLMS-vX.Y.Z.zip` (install without
internet for the source), `--noninteractive`.

## Mirrors (restricted networks)

Applies per run, in the menu (option 8) or as environment variables:

- `MIRROR_RUNTIME` — Node.js tarball mirror, served like
  `https://nodejs.org/dist` (used instead of the NodeSource apt repo).
- `MIRROR_APT_EXTRA` — one extra apt `deb` line, added for the run.
- `MIRROR_PKG` — mirror that serves offline `.deb` / release `.zip` files.

## Update and rollback

`pluglms-deploy` → 2: creates `data/backups/<timestamp>/` (database via
`pg_dump`, `.env`, previous commit), fetches the newest release tag, runs
`npm ci` + build, then `npx prisma migrate deploy` and the idempotent seed,
regenerates the systemd/nginx configs, restarts and waits for
`/api/health`. If any step fails, the previous version is restored
(source checkout, database backup, restart) and the failure is reported.
Old backups are pruned; the newest five are kept.

## Restore a backup

```bash
pluglms-deploy          # → 5 (Database tools) → 2 (Restore)
# or manually:
sudo -u postgres psql pluglms -f /opt/pluglms/data/backups/<ts>/database.sql
```

## Verification of a running install

```bash
systemctl status pluglms
curl -fsS http://127.0.0.1:8080/api/health   # {"status":"ok",...}
journalctl -u pluglms -f
```

Docker images (`ghcr.io/masolutionexpert/pluglms`, `…-tools`) are still built
per release for container-based deployments; the host installer does not use
them.
