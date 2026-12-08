# PlugLMS v0.2.0-alpha.21 — Prerelease notes

**Date:** 2026-12-08
**Previous prerelease:** `v0.2.0-alpha.20`
**Status:** Prerelease — this build is for testing on a real server. It is **not** Stable; a version
becomes Stable only after the owner approves it on the production host.

---

## What this release changes

This prerelease fixes the release pipeline of `v0.2.0-alpha.20`: the application and tools images
were pushed, but the PostgreSQL mirror was not, because the release workflow copied the upstream
manifest without the metadata that links a package to this repository.

**Database change:** none. This release contains **no** migration and does not touch the schema:
the database service runs the same PostgreSQL 16 as before, and the installer only reads the
migration history (`_prisma_migrations`) and writes dumps and manifest files next to the
installation.

### 1. The PostgreSQL mirror is published again

- `v0.2.0-alpha.20` published the mirror with `docker buildx imagetools create`. That copies the
  upstream manifest as it is, without the `org.opencontainers.image.source` label, so the
  `pluglms-postgres` package was not linked to this repository and the workflow token was refused
  with `403 write_package`. The step failed and the verification step was skipped.
- The mirror is now built from `deploy/postgres-mirror.Dockerfile`: a wrapper around the official
  `postgres:16-alpine` image that adds the source, revision and title labels of this repository.
  The package is linked to the repository, so the workflow token may push it.
- The content of the image is unchanged: same base image, same layers, same entrypoint and same
  configuration. The wrapper only adds metadata and is built for `linux/amd64` and `linux/arm64`,
  so the mirror stays multi-architecture.
- The verification step now checks all three published tags (`pluglms`, `pluglms-tools` and
  `pluglms-postgres`) with the same retry loop, and fails the release when one of them is not
  retrievable.

### 2. The version is pinned to `0.2.0-alpha.21`

- `package.json`, `package-lock.json` and the `DEFAULT_TAG` fallback of the installer point to
  `0.2.0-alpha.21`. The pinned tag is only the fallback: `update` still reads the latest published
  release from the GitHub API.

### 3. Nothing else changed

- The installer (`v2.0.0`), the Compose stack (`db`, `migrate`, `app`), the test harness and the
  "Server installation" section of `README.md` are the ones of `v0.2.0-alpha.20`.

---

## What to test on the real server

1. **The mirror is reachable** — `docker pull ghcr.io/masolutionexpert/pluglms-postgres:16-alpine`
   succeeds and reports the PostgreSQL 16 image.
2. **Fresh install** — `sudo bash deploy/install.sh install`:
   `docker compose ps` shows `db` healthy, `migrate` exited with `0` and `app` healthy;
   `http://SERVER_IP:8080/api/health` answers.
3. **The mirror fallback still works** — when the mirror cannot be pulled, the installer falls
   back to the official `postgres:16-alpine` image and writes the change back into the `.env`.
4. **Update from the previous prerelease** — `sudo bash deploy/install.sh update --yes`:
   a dump and a rollback manifest appear in `/opt/pluglms/backups/`, the new tag runs and the
   app answers.
5. **Rollback, backup and restore** — `sudo bash deploy/install.sh rollback`,
   `sudo bash deploy/install.sh backup` and
   `sudo bash deploy/install.sh restore --file <file>`.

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
verification is limited to the installer harness, the syntax checks, the build, the unit tests and
the type check. The end-to-end run on a real server is the owner's test.
