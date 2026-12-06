# PlugLMS v0.2.0-alpha.9 — Prerelease notes

**Status:** Prerelease. The owner installs and tests this build on the real server; it becomes
Stable/Latest only after that approval (PROJECT_RULES §1).

**Base:** tag `v0.2.0-alpha.8`. This build has **no database migration** — no new migration file, no
schema edit, no destructive change. The application code is unchanged; the release changes how the
database is provisioned on the server and records the new release policy.

## What changed

### PostgreSQL is installed on the host, not as a container
The database is no longer a container that has to be pulled from a registry. `deploy/install.sh`
now installs the PostgreSQL server with the distribution package manager, runs it as a host service
and creates the application role and database on it:

- **apt:** `postgresql-16` when the distribution repository offers it, otherwise `postgresql`;
  the client tools come from `postgresql-client`.
- **dnf / yum:** `postgresql-server postgresql`.
- **apk:** `postgresql postgresql-client`.
- The service is started with whichever init system the host has (`systemctl`, `service`,
  `pg_ctlcluster` for versions 16 → 12); on the RHEL family `postgresql-setup initdb` prepares the
  data directory first.
- The server is reached on `127.0.0.1:5432`. The installer waits until it accepts connections and
  prints the recent PostgreSQL logs if it does not come up.
- The application role (`POSTGRES_USER`) and database (`POSTGRES_DB`) are created if they do not
  exist, the password is aligned with `.env`, and `GRANT ALL ON SCHEMA public` is applied to the
  application role.
- Because some distributions ship an `ident` rule for `127.0.0.1`, the installer adds
  `host <database> <user> 127.0.0.1/32 md5` to `pg_hba.conf` and reloads the configuration.
- No database image is ever pulled, and no `pgdata` volume has to be managed by Docker.

### Application container
- `docker-compose.yml` contains a single `app` service with `network_mode: host`, so the container
  reaches the host PostgreSQL on `127.0.0.1:5432` without publishing a database port.
- The application now listens on `${APP_PORT:-8080}` inside the host network (`PORT` is passed to
  `next start`) and the health probe uses that same port.
- The `db` service and the `pgdata` volume were removed from the compose file.

### Existing installations are repaired automatically
- An `.env` written by an older installer still pointed at the container host `db`. The installer
  now rewrites `DATABASE_URL` to `127.0.0.1:5432`, keeps the existing user, database and password,
  and removes the obsolete `POSTGRES_IMAGE` key.
- If `DATABASE_URL` points to a PostgreSQL server **outside** this host, that external server is
  used as it is: no local PostgreSQL is installed, started or managed by the installer.

### Backups, status and logs use the host database
- `--backup` now runs the host `pg_dump` against the configured database instead of `docker exec`.
  When `pg_dump` is missing or the server does not answer, the installer reports the reason and
  deletes the incomplete file instead of keeping a truncated backup.
- `--status` reports whether PostgreSQL accepts connections on `127.0.0.1:5432`.
- The log menu entry shows the app container logs and, when available, the last 50 lines of the
  PostgreSQL service log (`journalctl -u postgresql`).
- Installer version: `1.4.0`.

### Release policy: every change is its own prerelease
The charter now states explicitly that **every change — however small — ships as its own new
Prerelease**, so each fix can be applied on the server immediately. This was recorded in
`PROJECT_RULES.md` (§1), `AGENTS.md`, `CLAUDE.md`, `.github/skills/phase-delivery.md` and the
README. Releases still become Stable only after the owner approves them on the real server.

### Version bump
`0.2.0-alpha.8 → 0.2.0-alpha.9` applied consistently to `package.json`, `package-lock.json`,
`.env.example`, `docker-compose.yml` and the installer's `DEFAULT_TAG`.

## What to test on the real server

1. **Fresh host:** run `sudo bash deploy/install.sh --yes`. The installer must install PostgreSQL
   as a host package, start the service, create the role and the database, add the `pg_hba.conf`
   rule, pull `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.9` and reach a healthy app on
   `http://SERVER_IP:8080`.
2. **Verify the database is really on the host:** `systemctl status postgresql` must be active and
   `docker ps` must show only the PlugLMS app container — no database container.
3. **Log in** with the super-admin credentials printed at the end of the install and confirm the
   dashboard loads (the schema and the seed ran on the host database).
4. **Upgrade path:** `sudo bash deploy/install.sh --upgrade --yes` must keep the existing `.env`
   (secrets unchanged), repair an old `db`-host `DATABASE_URL` to `127.0.0.1`, and recreate the
   app container with the new tag.
5. **Backup:** `sudo bash deploy/install.sh --backup` must write a `.sql` file under the backup
   directory and report the path.
6. **Status and logs:** `--status` must report that PostgreSQL accepts connections on
   `127.0.0.1:5432`; the log menu entry must show the app and PostgreSQL logs.
7. **External database:** with `DATABASE_URL` pointing to another host, the installer must not
   install or manage a local PostgreSQL and must say so in the output.

## Upgrade / installation notes

- Pull `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.9` (set `IMAGE_TAG`, or run
  `bash deploy/install.sh`, which pins the same tag).
- **No manual SQL. No migration is included**; the container command is unchanged.
- **Data migration from the old container volume:** the previous `pgdata` Docker volume is no
  longer used. Data from the old container database is **not** copied automatically — export it
  with `pg_dump` before the upgrade and import it into the host database afterwards
  (`pg_dump -h <old-db> ... > dump.sql`, then `psql -h 127.0.0.1 -U pluglms pluglms < dump.sql`).
  The old volume itself can be removed after the import has been verified.
- The PostgreSQL server package on the host is now managed by the distribution package manager,
  so security updates and backups follow the normal host routine instead of the container
  lifecycle.

## Known limitations (intentional, not defects)

- The installer manages a **local** PostgreSQL on the host; a managed database service (a cloud
  PostgreSQL, for example) is used as it is and is never touched by the installer.
- The installer cannot migrate data out of the old `pgdata` volume automatically; the data import
  is a deliberate manual step.
- Only PostgreSQL is supported as the database engine (PROJECT_RULES §2).
