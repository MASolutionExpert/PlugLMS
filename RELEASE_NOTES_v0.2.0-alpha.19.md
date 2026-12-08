# PlugLMS v0.2.0-alpha.19 — Prerelease notes

**Date:** 2026-12-08
**Previous prerelease:** `v0.2.0-alpha.18`
**Status:** Prerelease — this build is for testing on a real server. It is **not** Stable; a version
becomes Stable only after the owner approves it on the production host.

---

## What this release changes

This prerelease closes the stage 8 findings of the root audit: the upgrade path had no enforced
backup and no way back. An update that failed after a migration left the server on a new image
with a schema that the old image could not read, and the only "rollback" replaced the container
without touching the database.

**Database change:** none. This release contains **no** migration and does not touch the schema:
the installer only reads the migration history (`_prisma_migrations`) and writes dumps and
manifest files next to the installation.

### 1. The backup before an update and before a rollback is mandatory

- The installer no longer asks *"Back up the database before updating?"*. The backup is always
  taken, and a failing backup **aborts** the update before a single container is touched.
- The same is true for the rollback: it takes its own backup first, so the database that the
  rollback discards is still recoverable afterwards.
- The dump is now **restorable** instead of being a plain copy:
  `pg_dump --clean --if-exists --no-owner --no-privileges`. It drops the objects it recreates
  (so a restore cannot fail on existing tables) and it carries no owner and no privilege
  statements (so it can be restored with the application role and the objects keep their owner).
- The dump file name is unique (`backups/pluglms-<timestamp>.sql`): two backups in the same second
  cannot overwrite each other. A failed dump leaves **no** partial file behind.

### 2. Every update writes a rollback manifest

Each update writes `backups/rollback-<timestamp>.manifest` next to the dump it took:

```text
PREVIOUS_IMAGE_TAG=0.2.0-alpha.18
TARGET_IMAGE_TAG=0.2.0-alpha.19
DUMP_FILE=backups/pluglms-20261208-141530.sql
APPLIED_MIGRATIONS=20240101000000_init,20240202000000_add_users
```

The manifest is the link between an image tag and the database as it was on that tag. It is
written **before** the containers are recreated, so a failed update still leaves the way back.

### 3. The rollback is schema aware and fails closed

Before the rollback changes anything, the installer compares two sets:

- the migrations the database has **finished** (read from `public._prisma_migrations`);
- the migrations the **target** image carries (read from the tools image:
  `/app/prisma/migrations`).

The outcome decides what happens:

| State | Result |
| --- | --- |
| The database has no migration the target image lacks | the rollback only replaces the container |
| The database is ahead of the target image | the database is **restored** from the dump of that tag first, then the container is replaced |
| The database state or the image state cannot be read | the rollback is **refused**; nothing is changed |
| The manifest or the dump for the target tag is missing | the rollback is **refused**; nothing is changed |
| The restore fails | the rollback is **aborted**; the containers keep the current image |

The restore is done with the application role (`psql -v ON_ERROR_STOP=1 -d <database> -f <dump>`),
so the objects keep their owner. The image tag in the `.env` only changes **after** the restore
succeeded — a failed restore leaves the installation exactly as it was.

### 4. The menu can restore the database from a backup

The installer menu has a new entry, **"Restore the database from a backup"**. It lists the dumps of
the backup directory (newest first), asks for the number of the backup, and restores it with the
same routine that the rollback uses. The restore stops the application container while the schema
is replaced and recreates the stack afterwards.

### 5. The image pull and the `.env` are separated

`fetch_image` was split into `pull_release_images` (pull only) and `fetch_image` (pull and write
the tag to the `.env`). The rollback pulls the target image **before** it touches the database and
writes the tag to the `.env` only after the restore succeeded.

---

## Compatibility notes

- **No migration:** the schema is unchanged, so there is no database step and no data is rewritten.
- **The installer moves to version 1.6.5** (the backup is mandatory, the rollback is schema aware
  and the menu has a restore entry).
- **New files on the host:** `backups/pluglms-<timestamp>.sql` (the dump) and
  `backups/rollback-<timestamp>.manifest` (the manifest of the update that took it).
- **Behaviour change:** the update and the rollback abort when the backup fails. A host where the
  PostgreSQL client tools are missing cannot be updated any more — install `postgresql-client` first.
- **Upgrade path:** `0.2.0-alpha.18 → 0.2.0-alpha.19`, applied consistently to `package.json`,
  `package-lock.json`, `.env.example`, `docker-compose.yml`, `deploy/install.sh`, `README.md` and
  the fixtures of the installer harness.
- **Rollback:** rolling back to a tag that the database is ahead of restores the database from the
  dump of that tag. The dump of the update that moved away from it is the one that is used, so it
  has to be kept.

---

## What to test on the real server

1. Run the upgrade. The installer must take the backup without asking, report the dump it wrote
   and write the manifest (`backups/rollback-<timestamp>.manifest`).
2. The `migrate` container must finish with exit code `0` (`docker compose ps -a migrate`), and
   the app must come up healthy (`/api/health` answers `200` with `db: "up"`).
3. The dump must be restorable: `head -20 backups/pluglms-<timestamp>.sql` shows the `DROP TABLE
   IF EXISTS` statements of the `--clean` dump, and no `ALTER ... OWNER TO` statement.
4. The rollback to the previous tag must restore the database first when the schema is ahead, and
   must refuse (without changing anything) when the manifest or the dump of the tag is missing.
5. The new menu entry must list the dumps and restore the selected one; the application must come
   up healthy afterwards.

---

## Next steps (from the audit)

Stage 8 closes the upgrade and rollback findings of the audit. All ten stages of the root audit
are covered now; the remaining work is the owner test on the production host and the decision
about the Stable release.
