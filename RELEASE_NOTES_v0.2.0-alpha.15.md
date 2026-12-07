# PlugLMS v0.2.0-alpha.15 — Prerelease notes

**Date:** 2026-12-07
**Previous prerelease:** `v0.2.0-alpha.14`
**Status:** Prerelease — this build is for testing on a real server. It is **not** Stable; a version
becomes Stable only after the owner approves it on the production host.

---

## What this release changes

This is the **stage-5 hardening** step of the root-cause audit: the installer paths that were
introduced in `v0.2.0-alpha.14` are now exercised automatically, the failures that this exercise
found are fixed, and a CI job builds the tools image and runs the migrations and the seed against
a temporary PostgreSQL.

**No database change:** this release contains no schema change and therefore no migration. The
`prisma/schema.prisma` is untouched and no data is rewritten. The changes are the installer, the
tools image and the CI pipeline.

### 1. The installer paths are covered by a mock-Docker harness

The installer talks to Docker, to PostgreSQL and to GitHub. Until now none of that was tested, so
a broken path could only be found on the server itself.

- `deploy/tests/run-installer-tests.sh` exercises the installer against **mock commands** on
  `PATH` (`deploy/tests/mockbin/`: `docker`, `curl`, `psql`, `id`, `apt-get`, `apt-cache`,
  `pg_isready`, `systemctl`, `service`). The mocks only answer; they never touch the host.
- Five scenarios, **31 checks**:
  1. the release tag derivation — with `jq` and with the fallback parser, including a draft
     release that must be skipped and an unreachable GitHub that must not invent a tag,
  2. the PostgreSQL backup abort — a failing backup must stop the change of `postgresql.conf` and
     of `pg_hba.conf`, and both files must stay untouched,
  3. `DATABASE_URL_CONTAINER` — for a local database (the Docker bridge gateway) and for an
     external one (the address is kept),
  4. the tools image pull — both images are pulled, the tag and the owner are written back to
     `.env`, and a missing tools image aborts the pull,
  5. the super-admin password rotation — the password is encrypted, stored, shown once, removed
     from the plain form in `.env` and handed to the container through the environment instead of
     the command line.
- `deploy/install.sh` ends with a source guard, so a single function can be sourced and
  exercised in isolation without running the whole installer.
- The harness is **test infrastructure**, not product code: it is not shipped in any image and it
  is not part of the deployment.
- The harness runs in CI as well, so the installer paths cannot rot unnoticed.

### 2. The fixes the harness found

- **The password rotation aborted before it did anything.** `do_rotate_password` declared the
  password variable without a value while the script runs with `set -u`, so every non-interactive
  rotation died with `new_pass: unbound variable` — before the password was generated, encrypted
  or stored. The variable is initialized now.
- **The rotation replaced the pinned release tag.** The rotation did not read `IMAGE_TAG` from
  `.env`, so `fetch_image` fell back to `DEFAULT_TAG` and **rewrote `.env`** with it: a host that
  ran a newer prerelease than the default was silently downgraded by the next password rotation.
  The rotation now uses the tag of the deployed release, exactly like the install and the update.
- **The fallback tag parser did not skip drafts.** Without `jq` the parser took the first
  `tag_name` of the release list — even a draft. Both parsers now skip drafts and return the same
  tag.
- The installer version is now **1.6.1**.

### 3. The tools image now carries the generated Prisma client

- The `tools` stage of the `Dockerfile` copied `node_modules` from the `deps` stage. But the
  generated client (`node_modules/.prisma/client`) only exists after `prisma generate` runs in
  the `builder` stage — so `node prisma/seed.js` inside the tools image aborted with
  *"@prisma/client did not initialize yet"*.
- The tools stage now takes the dependency tree from the **builder** stage, i.e. exactly the tree
  the Prisma client was generated into. The image contents are otherwise unchanged.

### 4. A CI job builds the tools image and runs migrate + seed

The new job `installer-and-tools-image` in `.github/workflows/ci.yml`:

1. runs the mock-Docker installer harness,
2. builds the `tools` target of the `Dockerfile` — the same image the release workflow builds,
3. starts a **temporary PostgreSQL 16** service and runs the one-shot job of
   `docker-compose.yml` inside the container: `prisma migrate deploy → node prisma/seed.js`,
4. runs the seed a **second** time and requires the idempotent answer
   (*"Super admin already exists"*),
5. queries the database and requires that the super admin was really written.

Until now nothing in the pipeline started the tools image, so a broken migration image could be
published unnoticed.

---

## What was tested

- `npm run typecheck` — passes (`tsc --noEmit`).
- `npm run build` — passes (`prisma generate` + `next build`).
- `npm test` — passes: **18 suites, 160 tests**.
- `bash deploy/tests/run-installer-tests.sh` — passes: **31 checks, 5 scenarios**.
- `bash -n deploy/install.sh` — passes (syntax check).

**Not tested in this environment:** a real container run. The cloud workspace has no Docker
daemon and no PostgreSQL server, so the tools image was not started here — the new CI job does
exactly that on the GitHub runner. A real installation on a live server was not performed either.

---

## How to install / upgrade

The upgrade is done with the installer; it writes the new `.env` value, prepares PostgreSQL and
pulls both images:

```bash
sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.15
```

or, with the interactive menu:

```bash
sudo bash deploy/install.sh --menu   # choose "Update to a newer image tag"
```

If you deploy with Docker Compose directly, pull **both** images and set the new value in `.env`:

```bash
# in .env
DATABASE_URL_CONTAINER=postgresql://pluglms:<password>@172.17.0.1:5432/pluglms?schema=public

IMAGE_TAG=0.2.0-alpha.15 docker compose pull
IMAGE_TAG=0.2.0-alpha.15 docker compose up -d
```

Images: `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.15` and
`ghcr.io/masolutionexpert/pluglms-tools:0.2.0-alpha.15`

### If the container does not start

The expected reasons are an incomplete `.env` (the `DATABASE_URL_CONTAINER` is missing when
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
- **The `.env` keeps its tag.** A password rotation no longer replaces `IMAGE_TAG` with the
  default tag. Only the password values are written by a rotation.
- **The tools image has more content than before:** it now contains the generated Prisma client
  (a few MB more). The image tag and the command are unchanged.
- **No new environment value and no new required configuration.**
- **Upgrade path:** `0.2.0-alpha.14 → 0.2.0-alpha.15`, applied consistently to `package.json`,
  `package-lock.json`, `.env.example`, `docker-compose.yml`, `deploy/install.sh` and `README.md`.
- **Rollback:** `sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.14` restores the
  previous images. Nothing has to be undone in the database.

---

## What to test on the real server

1. Run the upgrade. The installer must report that it derived the tag from the latest release and
   that it pulled both images.
2. The `migrate` container must finish with exit code `0` (`docker compose ps -a migrate`), and
   the app must come up healthy (`/api/health` answers `200` with `db: "up"`).
3. The super admin must be able to sign in with the **old** password — the upgrade does not reset
   it.
4. Rotate the password (`sudo bash deploy/install.sh --rotate-admin-password`): the rotation must
   finish without an error, show the new password once, remove the plain value from `.env` and
   leave `IMAGE_TAG` untouched.
5. Sign in with the **new** password and confirm that it works.
6. Restart the host (or the PostgreSQL service) and confirm that the containers still reach the
   database.

---

## Next steps (from the audit)

Stage 5 is now hardened: the deployment paths are covered by an automated harness and the tools
image is verified in CI. The remaining findings are still open and will be delivered as separate
prereleases, each with its own version. **Stage 6 starts only after the owner approves the
current state on the real server.**
