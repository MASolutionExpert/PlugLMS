# PlugLMS v0.2.0-alpha.16 — Prerelease notes

**Date:** 2026-12-07
**Previous prerelease:** `v0.2.0-alpha.15`
**Status:** Prerelease — this build is for testing on a real server. It is **not** Stable; a version
becomes Stable only after the owner approves it on the production host.

---

## What this release changes

This prerelease fixes the new CI job that was introduced in `v0.2.0-alpha.15`. The job itself is
correct, but the harness it runs was not isolated from the environment of the runner, so the
installer scenario for the password rotation failed in CI with a misleading error.

**No database change:** this release contains no schema change and therefore no migration. The
`prisma/schema.prisma` is untouched and no data is rewritten. The changes are the installer test
harness and the version numbers.

### 1. The installer harness now runs in a hermetic environment

- The CI job `installer-and-tools-image` defines `DATABASE_URL`, `SETTINGS_ENCRYPTION_KEY`,
  `SUPER_ADMIN_USERNAME` and `SUPER_ADMIN_PASSWORD` at job level, because the tools image and the
  temporary PostgreSQL need them. Those variables were also visible to the mock-Docker harness.
- Docker Compose resolves `${VAR}` from the **shell environment first** and from the project `.env`
  file second. The mock followed the same order, so the password-rotation scenario encrypted the
  new password with the CI key while the assertion decrypted it with the key of its own sandbox —
  and failed with *"Unsupported state or unable to authenticate data"*. The scenario was right;
  its environment was wrong.
- `deploy/tests/run-installer-tests.sh` now clears the ambient values it owns (`DATABASE_URL`,
  `DATABASE_URL_CONTAINER`, `POSTGRES_*`, `APP_PORT`, `APP_ORIGIN`, `JWT_*`,
  `SETTINGS_ENCRYPTION_KEY`, `OTP_PEPPER`, `GHCR_OWNER`, `IMAGE_TAG`, `SUPER_ADMIN_*`,
  `NEW_SUPER_ADMIN_PASSWORD`) before it starts. Every scenario is therefore driven by the `.env` of
  its sandbox only, exactly as on a real host.
- The mock documents this precedence rule in `deploy/tests/mockbin/docker`, so the order is not
  mistaken for a bug of the mock.

### 2. Nothing else changed in the product

- The installer itself is unchanged; only its **version number** moves to **1.6.2** (the default
  image tag changed).
- The CI pipeline is unchanged apart from a clarifying comment on the harness step.
- The harness still runs **31 checks in 5 scenarios**: tag derivation (with and without `jq`),
  backup abort, `DATABASE_URL_CONTAINER`, tools-image pull and password rotation.

---

## What was tested

- `npm run typecheck` — passes (`tsc --noEmit`).
- `npm run build` — passes (`prisma generate` + `next build`).
- `npm test` — passes: **18 suites, 160 tests**.
- `bash deploy/tests/run-installer-tests.sh` — passes: **31 checks, 5 scenarios**.
- `bash deploy/tests/run-installer-tests.sh` with the CI environment set (the same variables the
  job defines) — passes: **31 checks, 5 scenarios**. This is the case that failed in CI for
  `v0.2.0-alpha.15`.
- `bash -n deploy/install.sh`, `bash -n deploy/tests/run-installer-tests.sh`,
  `bash -n deploy/tests/mockbin/docker` — pass (syntax checks).

**Not tested in this environment:** a real container run. The cloud workspace has no Docker daemon
and no PostgreSQL server, so the tools image was not started here — the CI job does exactly that
on the GitHub runner. A real installation on a live server was not performed either.

---

## How to install / upgrade

The upgrade is done with the installer; it writes the new `.env` value, prepares PostgreSQL and
pulls both images:

```bash
sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.16
```

or, with the interactive menu:

```bash
sudo bash deploy/install.sh --menu   # choose "Update to a newer image tag"
```

If you deploy with Docker Compose directly, pull **both** images and set the new value in `.env`:

```bash
# in .env
DATABASE_URL_CONTAINER=postgresql://pluglms:<password>@172.17.0.1:5432/pluglms?schema=public

IMAGE_TAG=0.2.0-alpha.16 docker compose pull
IMAGE_TAG=0.2.0-alpha.16 docker compose up -d
```

Images: `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.16` and
`ghcr.io/masolutionexpert/pluglms-tools:0.2.0-alpha.16`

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
- **The installer behaves exactly as in `v0.2.0-alpha.15`.** Only the default tag and the
  installer version number changed.
- **No new environment value and no new required configuration.**
- **Upgrade path:** `0.2.0-alpha.15 → 0.2.0-alpha.16`, applied consistently to `package.json`,
  `package-lock.json`, `.env.example`, `docker-compose.yml`, `deploy/install.sh`, `README.md` and
  the fixtures of the installer harness.
- **Rollback:** `sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.15` restores the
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

Stage 5 stays hardened: the deployment paths are covered by an automated harness that runs
hermetically, and the tools image is verified in CI. The remaining findings are still open and
will be delivered as separate prereleases, each with its own version. **Stage 6 starts only after
the owner approves the current state on the real server.**
