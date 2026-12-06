# PlugLMS v0.2.0-alpha.8 — Prerelease notes

**Status:** Prerelease. The owner installs and tests this build on the real server; it becomes
Stable/Latest only after that approval (PROJECT_RULES §1).

**Base:** tag `v0.2.0-alpha.7`. This build has **no database migration** — no new migration file, no schema
edit, no destructive change. The application code is unchanged; the release packages the hardened `deploy/install.sh`
and the refreshed release tag. The release gates (`npm run build`, `npm run typecheck`, `npm test`) were run green on
this commit (9 suites / 67 tests).

## What changed

### Installer review and hardening
`deploy/install.sh` was reviewed end to end and its installer/update paths were tightened:

- **Upgrade path now fails loudly and reproducibly.** `do_update` only prompts for the image tag when no explicit
  `--image-tag` was supplied, so it no longer discards a scripted pin. When the tag is unchanged it still
  recreates the stack and says so.
- **Container recreation is correct.** `do_rollback` now runs `compose up -d --force-recreate`, so an existing app
  container cannot keep serving the previous image after a rollback.
- **Rollback is backed up first.** Rollback offers a database backup before switching images, matching the upgrade
  path.
- **No truncated backups.** A failed `pg_dump` deletes the partially written SQL file and reports that no usable
  backup was kept.
- **Compose project name is consistent.** `compose()` exports `COMPOSE_PROJECT_NAME` so commands that depend on the
  project name see the same value as the statically labelled `docker ps`/`docker exec` filters.
- **Prerequisite fail-fast.** A failed Docker GPG-key download now aborts instead of continuing to write a broken
  APT source entry.

### Installer UX
- The interactive menu is now a clean numbered list (`1`–`6`, `q`) rendered without leftover box-drawing
  artefacts; blank input quits and unknown entries print a friendly message instead of an error.
- The menu header shows the installer version and the image tag in use (read from `.env` when not yet loaded).
- `--help` no longer points at an `alpha.9` tag that does not exist; its example uses the current prerelease.
- README already documents the interactive menu; the upgrade line now names `--upgrade` explicitly.

### Version bump
`0.2.0-alpha.7 → 0.2.0-alpha.8` applied consistently to `package.json`, `package-lock.json` (which was stale at
`0.2.0-alpha.3` and is now in sync), `.env.example`, `docker-compose.yml` and the installer's `DEFAULT_TAG`.

## What to test on the real server

1. Deploy with `IMAGE_TAG=0.2.0-alpha.8` (or build locally). The container command (`prisma migrate deploy` →
   idempotent seed → `next start`) is unchanged.
2. `sudo bash deploy/install.sh` on a terminal: the numbered menu appears with installer version and the configured
   image tag; `3` shows `compose ps` without error.
3. Run `sudo bash deploy/install.sh --upgrade` (or menu option `2`): it lists the current tag, pulls, recreates the
   stack and waits for `/api/health`.
4. Run `sudo bash deploy/install.sh --upgrade --yes`: it must not prompt and must use the pinned tag.
5. Re-run `sudo bash deploy/install.sh --yes` once afterward to confirm the ordinary install/repair path still works
   with an existing `.env` (secrets should be unchanged).
6. In a disposable environment, verify a rollback (`6`) stops on the confirmation and that the old image comes back.
7. Confirm `npm test` and `npm run build` are green on the release commit.

## Upgrade / installation notes

- Pull `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.8` (set `IMAGE_TAG`, or run `bash deploy/install.sh`, which pins
  the same tag).
- **No manual SQL. No migration is included**; the container command is unchanged.
- `sudo bash deploy/install.sh --upgrade` is the explicit upgrade path; re-running the installer with no flags keeps
  the existing `.env` untouched and never rotates live secrets.
- Nothing is dropped or renamed; the change is additive. Anyone running alpha.7 or later can roll back by pinning the
  previous image tag.

## Known limitations (intentional, not defects)

- The installer only performs automated Docker installation on apt-based hosts; on other distributions it stops with
  instructions and expects Docker to be installed first.
- Rollback cannot downgrade the database schema; it only reverts the container image.
