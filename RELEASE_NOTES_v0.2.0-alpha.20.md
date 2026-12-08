# PlugLMS v0.2.0-alpha.20 — Prerelease notes

**Date:** 2026-12-08
**Previous prerelease:** `v0.2.0-alpha.19`
**Status:** Prerelease — this build is for testing on a real server. It is **not** Stable; a version
becomes Stable only after the owner approves it on the production host.

---

## What this release changes

This prerelease moves the database into the deployment stack and rebuilds the installer around it.
The old installation installed PostgreSQL as a host package, published a second
`DATABASE_URL_CONTAINER` for the containers and edited the host's `pg_hba.conf`; every one of
those steps could fail on a server whose package mirrors were unreachable, and the data lived
outside the stack the application is deployed with.

**Database change:** none. This release contains **no** migration and does not touch the schema:
the database service runs the same PostgreSQL 16 the host package provided, and the installer
only reads the migration history (`_prisma_migrations`) and writes dumps and manifest files next
to the installation.

### 1. The database is a Compose service

- The stack has three services: `db` (PostgreSQL 16 Alpine, data in the named volume `pgdata`),
  `migrate` (one-shot migrations + seed) and `app` (the Next.js standalone server).
- PostgreSQL is **not** installed on the host any more: no `apt`/`dnf` package, no host service,
  no `pg_hba.conf` rewrite and no `DATABASE_URL_CONTAINER`. The containers address the database
  by its service name (`db`), and the database port is never published to the network.
- The release workflow mirrors the PostgreSQL image into GHCR
  (`ghcr.io/<owner>/pluglms-postgres:16-alpine`, copied as is from `postgres:16-alpine`, so it
  stays multi-architecture). A server that cannot reach Docker Hub still installs; when the
  mirror is unavailable the installer falls back to the official `postgres:16-alpine` image and
  writes the change back into the `.env`.

### 2. The installer was rebuilt (v2.0.0)

- It is command based now: `install`, `update`, `rollback`, `backup`, `restore`, `import-db`,
  `status`, `logs`, `doctor`, `uninstall` and `menu`, with the options `--tag`, `--service`,
  `--file`, `--from-url`, `--purge` and `-y`/`--yes`.
- The state lives in `/opt/pluglms` (override with `PLUGLMS_HOME`): `.env` (mode `0600`),
  `compose.yml`, `install.sh`, `backups/` and `logs/`.
- The backups are taken inside the database container (`pg_dump`) and are gzipped; the update
  writes a rollback manifest (`backups/rollback-<to-tag>.manifest`) that links the previous tag,
  the new tag and the dump, so a rollback knows both the release and the matching backup.
- The rollback is schema aware: it compares the applied migrations with the migrations of the
  target image and restores the backup when the target does not know them.
- `import-db --from-url <url>` moves a legacy host database into the container database; the
  installer offers it automatically when it finds an old `.env` that still points to a host
  PostgreSQL.
- The `apt` calls touch only the Docker source list and never wait longer than 15 seconds for a
  mirror, so an unreachable regional mirror cannot block the installation.

### 3. The test harness was rebuilt for the new architecture

- `deploy/tests/run-installer-tests.sh` covers the install, the update (backup + manifest +
  auto rollback), the rollback, the backup/restore, the legacy import, the status/logs/doctor,
  the uninstall, the health probes and the Docker mirror fallback.
- The mocks (`docker`, `curl`, `apt-get`, `apt-cache`, `id`) answer the Compose commands the new
  installer uses, including `docker compose exec/run/up/ps` and the release API.
- The harness is isolated from the ambient environment (its own sandbox, its own `PATH` and its
  own timeouts), so it gives the same result on every machine.

### 4. The documentation follows the stack

- The "Server installation" section of `README.md` describes the new stack, the commands, the
  state directory, the backup/rollback behaviour and the `PLUGLMS_*` environment knobs; the
  host-package and `DATABASE_URL_CONTAINER` descriptions are gone.
- `docker-compose.yml` (the development stack) and `.env.example` use the same `db` service and
  the same volume as the production stack.

---

## What to test on the real server

1. **Fresh install** — `sudo bash deploy/install.sh install`:
   `docker compose ps` shows `db` healthy, `migrate` exited with `0` and `app` healthy;
   `http://SERVER_IP:8080/api/health` answers.
2. **Update from the previous prerelease** — `sudo bash deploy/install.sh update --yes`:
   a dump and a rollback manifest appear in `/opt/pluglms/backups/`, the new tag runs and the
   app answers.
3. **Rollback** — `sudo bash deploy/install.sh rollback`: the previous tag runs again; when the
   target release does not know the applied migrations, the matching dump is restored first.
4. **Backup and restore** — `sudo bash deploy/install.sh backup` and
   `sudo bash deploy/install.sh restore --file <file>`.
5. **A server that still runs the host PostgreSQL** — the installer finds the old `.env` and
   offers the import; `sudo bash deploy/install.sh import-db --from-url <old-url>` moves the data
   into the container database.
6. **The `doctor` output** — `sudo bash deploy/install.sh doctor` reports the host, the
   deployment and the reachability of the registry.

---

## How to install or upgrade

```bash
# fresh server
git clone https://github.com/MASolutionExpert/PlugLMS.git
cd PlugLMS
sudo bash deploy/install.sh install

# existing installation (the stored .env is kept)
sudo bash deploy/install.sh update --yes
```

The build environment of this release has no Docker daemon and no root access, so the automated
verification is limited to the installer harness, the syntax checks, the build, the unit tests
and the type check. The end-to-end run on a real server is the owner's test.
