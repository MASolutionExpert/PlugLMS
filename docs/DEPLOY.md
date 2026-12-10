# Deploying PlugLMS with pluglms-deploy

`scripts/deploy.sh` (command name `pluglms-deploy`) installs and updates PlugLMS on a
fresh Debian 12 / Ubuntu 22.04 / 24.04 server in one line. It deploys the app with
**Docker Compose** from the **prebuilt images that every release publishes to GHCR** —
the server never builds the app and never clones the repository.

## One-line install

```bash
curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/deploy.sh | bash -s -- install
```

The script:

1. Checks root rights and installs Docker if it is missing (get.docker.com).
2. Asks a few questions (port, optional domain, optional HTTPS, super-admin name/phone);
   `install --yes` skips every question. Without a terminal (panels, CI, closed stdin) the
   install never asks and never fails on input: it uses flags, then environment variables
   (`PLUGLMS_PORT`, `PLUGLMS_DOMAIN`, `PLUGLMS_HTTPS`, `PLUGLMS_ADMIN_USER`, `PLUGLMS_ADMIN_PHONE`,
   `PLUGLMS_ADMIN_PASSWORD`,
   `PLUGLMS_CERT_EMAIL`), then the existing `/opt/pluglms/.env`, then the defaults, and prints the chosen
   configuration. Prompts read `/dev/tty`, so piping through `curl | bash` stays safe.
3. Writes `/opt/pluglms/docker-compose.yml` (stack: db + one-shot migrate/seed + app) and
   `/opt/pluglms/.env` (mode 0600) with generated secrets.
4. Pulls the images for the newest release tag from
   `ghcr.io/masolutionexpert/pluglms` and `.../pluglms-tools`.
5. Encrypts the generated super-admin password with the tools image
   (`scripts/rotate-super-admin-password.js --encrypt-only`) and stores only the
   ciphertext in `.env`. The install stops if encryption fails, so no plain password
   is ever kept.
6. Starts the stack, waits for `/api/health`, optionally configures nginx + certbot
TLS (a TLS failure does not abort the install), and installs the global command
`/usr/local/bin/pluglms-deploy`. When the app does not become healthy, the install
ends with an error that points to `pluglms-deploy logs` instead of a success frame.
7. Prints a success frame with the address, username, and the password — **shown once**.

## Update (every release)

```bash
sudo pluglms-deploy update
```

The update dumps a gzip database backup to `/opt/pluglms/backups/`, heals the
`.env` (fills missing keys, repairs boot-blocking values), regenerates
`/opt/pluglms/docker-compose.yml` from the current template (so a compose file
written by an older installer cannot keep stale variable references that make
`docker compose` print warnings), resolves the newest
release tag from the GitHub API (prereleases included), pins `IMAGE_TAG` in `.env`,
pulls the new image, recreates the containers (migrations run automatically through the
one-shot `migrate` service), waits for `/api/health`, and prunes old images.
Running it again when the server is already current does nothing.

## Commands

| Command | Action |
| ------- | ------ |
| `install [options]` | Full install; interactive only when a terminal exists. Options: `--yes`, `--port`, `--domain`, `--https`/`--no-https`, `--cert-email`, `--admin-user`, `--admin-phone`, `--admin-password` (see `install --help`) |
| `update` | Backup → newest release tag → pull → recreate → health check |
| `status` | Container list + health check |
| `logs` | Follow the app container logs |
| `backup` | Manual database dump to `/opt/pluglms/backups/` |
| `db <action>` | Database operations: `backup`, `restore`, `list`, `status`, `health`, `doctor`, `migrate` (see below) |
| `restart` | Restart the stack |
| `remove` | Stop everything and delete containers, data, and config (asks twice) |
| `self-update` | Replace the deploy script itself with the newest one from `main` |
| `menu` | Interactive menu (also the default when run from a terminal) |
| `--version` | Print the deploy script version |

## Database operations (`pluglms-deploy db`)

PostgreSQL only. The app never migrates itself: migrations run through the
one-shot `migrate` service, driven by the installer.

| Action | What it does |
| ------ | ------------ |
| `db backup` | Gzip dump of the database into `/opt/pluglms/backups/` (mode 0600) |
| `db restore FILE` | Restore a gzip dump. Asks for confirmation (or `--yes`), saves a safety backup of the current data first, stops the app, restores with `ON_ERROR_STOP=1`, migrates, restarts the app, and waits for health |
| `db list` | List the backups, newest first |
| `db status` | Same as `pluglms-deploy status` |
| `db health` | Quick check: database accepts connections and the app answers `/api/health` |
| `db doctor` | Read-only full check (containers, `pg_isready`, schema/`_prisma_migrations` state, schema parity, backup age) with one `[ok]/[warn]/[FAIL]` line per check; compose stderr noise (interpolation warnings) never changes a check; exit 1 only on a `[FAIL]`. On schema drift it prints the `prisma migrate diff` output (full diff in `logs/deploy.log`) |
| `db migrate` | Apply pending migrations now (`prisma migrate deploy` + seed) |

The database password never appears on a command line or in a log: `psql`
runs inside the `db` container with its own environment.

## What lives where on the server

| Path | Purpose |
| ---- | ------- |
| `/opt/pluglms/docker-compose.yml` | Production stack (written by the script) |
| `/opt/pluglms/.env` | All configuration and secrets, mode 0600 |
| `/opt/pluglms/deploy.sh` | The installed copy of the deploy script |
| `/opt/pluglms/logs/deploy.log` | Deploy log (secrets masked) |
| `/opt/pluglms/backups/` | Timestamped gzip database dumps |
| `/usr/local/bin/pluglms-deploy` | Global command |

## Environment variables in `.env`

Written by the script: `IMAGE_TAG`, `DB_IMAGE`, `TOOLS_IMAGE`, `POSTGRES_*`,
`APP_BIND`, `APP_PORT`, `APP_ORIGIN`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`,
`SETTINGS_ENCRYPTION_KEY`, `OTP_PEPPER`, `SUPER_ADMIN_USERNAME`,
`SUPER_ADMIN_PASSWORD_ENCRYPTED`, `SUPER_ADMIN_PHONE`, SMS settings,
`JOIN_LINK_TTL_HOURS` and the housekeeping settings (`MAINTENANCE_ENABLED`,
`MAINTENANCE_INTERVAL_HOURS`, `MAINTENANCE_DRY_RUN`,
`EXAM_ATTEMPT_RETENTION_DAYS`). Edit `APP_ORIGIN` there if the public address
changes, then run `sudo pluglms-deploy restart`.
On every install and update the script repairs `.env` values that would stop
the application from booting (for example `ALLOW_CONSOLE_SMS=false` while the
SMS provider is `console`); it prints a warning for each repaired value.

SMS (Kavenegar) and PlugNmeet credentials are configured in the super-admin panel
(Settings); they are stored encrypted in the database.

## Smoke tests before use

```bash
bash -n scripts/deploy.sh                    # syntax
shellcheck -x scripts/deploy.sh              # static analysis
bats tests/deploy.bats                       # pure-function unit tests
echo | bash scripts/deploy.sh --version      # piped execution is safe
```

Without a terminal and without arguments the script only prints its usage and exits 1 —
piping it through `curl | bash` can never start an interactive installer by accident.

## Rollback

Restore the pre-update database dump (`sudo pluglms-deploy db restore
/opt/pluglms/backups/<dump>.sql.gz`) and pin the previous release in `.env`
(`IMAGE_TAG=0.2.0-alpha.30`), then `sudo pluglms-deploy restart`.
