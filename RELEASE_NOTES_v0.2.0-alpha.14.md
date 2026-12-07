# PlugLMS v0.2.0-alpha.14 — Prerelease notes

**Date:** 2026-12-07
**Previous prerelease:** `v0.2.0-alpha.13`
**Status:** Prerelease — this build is for testing on a real server. It is **not** Stable; a version
becomes Stable only after the owner approves it on the production host.

---

## What this release changes

This is the **fifth remediation step** of the root-cause audit (stage 5 — deployment and supply
chain). The migrations no longer run inside the application container, the runtime image is slim
and runs as an unprivileged user, the containers reach the host database through the Docker bridge
instead of the host network, the installer derives the image tag from the published release, the
PostgreSQL configuration is backed up before every change and the super-admin password is stored
encrypted and can be rotated.

**No database change:** this release contains no schema change and therefore no migration. The
`prisma/schema.prisma` is untouched and no data is rewritten. The upgrade changes the way the
containers are started, so the `.env` of the server gains one new value
(`DATABASE_URL_CONTAINER`), which the installer writes by itself.

### 1. The migrations and the seed run in a separate one-shot container

Until now the application container ran `prisma migrate deploy → seed → next start` as its start
command. The application image therefore had to carry the Prisma CLI, the schema, the migrations
and the seed — and a database that was briefly unreachable at boot could break the whole start.

- The `Dockerfile` now builds **two** images from the same source:
  - `pluglms:<tag>` — the **runtime** image: the Next.js standalone server (`node server.js`) and
    only the files the application really needs. It no longer contains the Prisma CLI, the
    migrations or the seed.
  - `pluglms-tools:<tag>` — the **tools** image: the Prisma CLI, the schema, the migrations, the
    seed and the credential helpers. It runs `prisma migrate deploy → node prisma/seed.js` and
    exits.
- `docker-compose.yml` runs the tools image as the one-shot service `migrate`
  (`restart: "no"`). The `app` service waits for it with
  `depends_on: migrate: condition: service_completed_successfully`, so the application starts
  **only** when the migrations and the seed finished successfully. A failed migration or a failed
  seed aborts the start instead of booting a broken instance.
- The release workflow builds and pushes **both** images with the same release tag and verifies
  that both tags are pullable before the release is finished.

### 2. The runtime image is slim and unprivileged

- `next.config.mjs` sets `output: "standalone"`, so the runtime image copies only the traced
  server, the traced production dependencies and the static assets — no compiler, no dev
  dependencies, no source.
- The runtime container runs as the unprivileged user `nextjs` (uid/gid `1001`) instead of `root`.
- The Prisma client is included explicitly in the standalone output
  (`outputFileTracingIncludes`), because the file tracer does not always follow the generated
  client in `node_modules/.prisma`.

### 3. The host network is gone — the containers use the Docker bridge

The application container used `network_mode: host`, which shared the whole host network stack
with the container and made the published port of the application indistinguishable from a
service of the host.

- The `network_mode: host` is removed. Both containers are attached to a dedicated bridge network
  (`pluglms`), and the application port is published explicitly
  (`${APP_PORT}:${APP_PORT}`). The database port is still never published.
- The containers reach the host PostgreSQL through the **Docker bridge gateway** (`172.17.0.1`).
  The installer writes that address into the new `.env` value `DATABASE_URL_CONTAINER` — the same
  database as `DATABASE_URL`, addressed from inside the container. `DATABASE_URL` keeps the
  loopback address for the host-side tools (backup, `psql`).
- The installer prepares PostgreSQL for this: it adds the gateway address to `listen_addresses`
  (in `postgresql.conf`) and writes the matching access rules for the Docker networks into
  `pg_hba.conf`.

### 4. The installer derives the image tag from the published release

- `deploy/install.sh` reads the latest published release from the GitHub API and uses its tag for
  the update. The pinned `DEFAULT_TAG` (`0.2.0-alpha.14`) is only the fallback when GitHub cannot
  be reached, and the installer says so in that case.
- The tag is still normalized to lowercase, because Docker rejects uppercase repository paths, and
  the corrected value is written back into `.env`.

### 5. The PostgreSQL configuration is backed up, and a failed backup aborts

- Before **every** change to `pg_hba.conf` or `postgresql.conf`, the file is copied to
  `backups/<file>.<timestamp>.bak`. The copy is the only way back when a hand-edited rule breaks
  the access.
- A failed backup is **fatal**: the installer aborts the change, and the update and the rollback
  are aborted as well — the stack is never touched without a recoverable copy of the data.
- The same rule applies to the database backup of an update and of a rollback: if `pg_dump` fails,
  nothing is changed.

### 6. The super-admin password is encrypted and can be rotated

- The super-admin password is no longer stored in plain text in `.env`. It is kept as
  `SUPER_ADMIN_PASSWORD_ENCRYPTED`: AES-256-GCM with the key derived from
  `SETTINGS_ENCRYPTION_KEY` (format `iv:tag:ciphertext`, base64) — the same scheme the encrypted
  settings use.
- The installer encrypts the password it generates (or the plain value of an `.env` written by an
  older installer) with the tools container and then **removes the plain value** from the file.
- The password is shown to the operator **once**, right after it has been encrypted.
- The rotation is a first-class operation:
  - `sudo bash deploy/install.sh --rotate-admin-password` — asks for (or generates) a new password,
    replaces the stored bcrypt hash in the database and stores the new encrypted value in `.env`.
  - the same action is available in the interactive menu (item **7**).
  - the new password is passed to the container through the environment, never on the command
    line, so it does not show up in the process list.

### 7. The tools image is pulled with the application image

- `fetch_image` pulls `ghcr.io/<owner>/pluglms:<tag>` **and** `ghcr.io/<owner>/pluglms-tools:<tag>`.
  A missing tools image is reported clearly instead of failing later inside the compose run.

---

## What was tested

- `npm run typecheck` — passes (`tsc --noEmit`).
- `npm run build` — passes (`prisma generate` + `next build`).
- `npm test` — passes: **18 suites, 160 tests**.
- `bash -n deploy/install.sh` — passes (syntax check).

**Not tested in this environment:** a real installation on a live server. The cloud workspace has no
Docker daemon, no PostgreSQL server and no GitHub CLI, so the container boot, the health probe
against a running PostgreSQL, the migration job and the installer menu were not exercised against
a real host. Please run the upgrade on the test server and confirm that the app comes up healthy
and that a login works.

---

## How to install / upgrade

The upgrade is done with the installer; it writes the new `.env` value, prepares PostgreSQL and
pulls both images:

```bash
sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.14
```

or, with the interactive menu:

```bash
sudo bash deploy/install.sh --menu   # choose "Update to a newer image tag"
```

If you deploy with Docker Compose directly, pull **both** images and set the new value in `.env`:

```bash
# in .env
DATABASE_URL_CONTAINER=postgresql://pluglms:<password>@172.17.0.1:5432/pluglms?schema=public

IMAGE_TAG=0.2.0-alpha.14 docker compose pull
IMAGE_TAG=0.2.0-alpha.14 docker compose up -d
```

Images: `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.14` and
`ghcr.io/masolutionexpert/pluglms-tools:0.2.0-alpha.14`

### If the container does not start

The expected reasons are an incomplete `.env` (the new `DATABASE_URL_CONTAINER` is missing when
Compose is started directly) or a PostgreSQL that does not accept the bridge address. Check the
logs:

```bash
docker compose logs migrate   # the migrations and the seed
docker compose logs app       # the application
```

---

## Compatibility notes

- **No migration.** `prisma/schema.prisma` is unchanged; the migration job has nothing new to
  apply and no data is rewritten. The seed stays idempotent.
- **One new environment value.** `DATABASE_URL_CONTAINER` is written by the installer. When
  Compose is started by hand, it must be present — Compose refuses to start without it. The
  existing `DATABASE_URL` keeps its meaning (the host-side URL).
- **The plain password disappears from `.env`.** After the first run of the new installer,
  `SUPER_ADMIN_PASSWORD` is replaced by `SUPER_ADMIN_PASSWORD_ENCRYPTED`. The **seed** only uses
  the password when the super admin does not exist yet; an existing super admin keeps its
  password, so the upgrade does not lock anybody out.
- **The data is untouched.** The only change on the database side is the PostgreSQL configuration:
  `listen_addresses` and the access rules in `pg_hba.conf` (both backed up in `backups/`).
- **The application port is published explicitly** (`${APP_PORT}:${APP_PORT}`). The URL of the
  installation does not change, but a host that already had another service on that port still
  conflicts exactly as before.
- **Upgrade path:** `0.2.0-alpha.13 → 0.2.0-alpha.14`, applied consistently to `package.json`,
  `package-lock.json`, `.env.example`, `docker-compose.yml`, `deploy/install.sh` and `README.md`.
- **Rollback:** `sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.13` restores the
  previous image. The old image expects the host network and `DATABASE_URL` in the container, so
  roll back with the old `docker-compose.yml` of that tag as well; nothing has to be undone in the
  database.

---

## What to test on the real server

1. Run the upgrade. The installer must report that it derived the tag from the latest release,
   that it backed up `pg_hba.conf` (and `postgresql.conf` if it changed it) and that it pulled
   both images.
2. The `migrate` container must finish with exit code `0` (`docker compose ps -a migrate`), and
   the app must come up healthy (`/api/health` answers `200` with `db: "up"`).
3. The super admin must be able to sign in with the **old** password — the upgrade does not reset
   it.
4. Check that `.env` contains `SUPER_ADMIN_PASSWORD_ENCRYPTED` and **no** plain
   `SUPER_ADMIN_PASSWORD`.
5. Rotate the password (`sudo bash deploy/install.sh --rotate-admin-password`), sign in with the
   new password, and confirm that the plain value is not in `.env` and not in the process list.
6. Restart the host (or the PostgreSQL service) and confirm that the containers still reach the
   database — this proves that the new `listen_addresses` and the new access rules are in effect.

---

## Next steps (from the audit)

This release covers **stage 5** of the audit (the deployment and the supply chain: the separate
migration container, the slim runtime image, the Docker bridge instead of the host network, the
release-derived image tag, the backed-up PostgreSQL configuration and the encrypted, rotatable
super-admin password). The remaining findings are still open and will be delivered as separate
prereleases, each with its own version:

1. ~~Stage 1 — remove the hardcoded JWT fallback secrets~~ *(v0.2.0-alpha.10)*.
2. ~~Stage 2 — retention and cleanup of the data that is written but never removed~~
   *(v0.2.0-alpha.11)*.
3. ~~Stage 3 — transactional participant import, attendance uniqueness, join-token expiry and
   stable audit pagination~~ *(v0.2.0-alpha.12)*.
4. ~~Stage 4 — performance and query bounds: the paged course report and exam view, the cached
   settings, the database-aware health check and the shared score denominator~~
   *(v0.2.0-alpha.13)*.
5. ~~Stage 5 — deployment and supply chain: the separate migration container, the slim runtime
   image, the Docker bridge, the release-derived image tag, the backed-up PostgreSQL configuration
   and the encrypted, rotatable super-admin password~~ *(this release)*.

Please report the result of the upgrade on the test server, in particular whether the migration
container finished successfully, whether the application came up healthy and whether the super
admin can sign in.
