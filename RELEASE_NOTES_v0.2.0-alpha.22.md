# Release Notes — v0.2.0-alpha.22

## What changed

**Installer v3: `deploy/install.sh` was rewritten from scratch.** The old installer (v1.x/v2)
tried to do too much on the host and failed in the places this project actually installs: it had
an interactive menu, it installed Docker with `apt` (which broke on servers with unreachable
mirrors or read-only `/var/lib/apt/lists`), and it fell back to Docker Hub. v3 drops all of that:

- **No interactive menu, no default command.** Every action is an explicit subcommand:
  `install | update | status | logs | backup | restore | doctor | uninstall | help`.
  Running the script without a subcommand prints the usage and exits with code 2 — the old
  `unknown argument: install` confusion is gone because `install` is now the first thing you type.
- **No package manager.** The installer never runs `apt`, never installs Docker and never touches
  `systemctl`. Docker Engine and the Compose v2 plugin are prerequisites; when they are missing,
  the installer prints the official install guide link and stops.
- **GHCR-only pulls.** Every image comes from `ghcr.io/<owner>/...` and a guard refuses any
  non-GHCR image, so there is no Docker Hub fallback path left. The PostgreSQL image stays the
  GHCR mirror (`pluglms-postgres:16-alpine`).
- **Read-only Docker Root Dir preflight.** Before anything is changed, the installer checks that
  the Docker Root Dir reported by `docker info` is writable. A read-only data root is the real
  cause of `Error response from daemon: read-only file system` during pulls on this server; the
  installer now fails up front with the three concrete fixes (remount read-write, set a writable
  `data-root` in `/etc/docker/daemon.json`, verify with `docker pull hello-world`) instead of
  failing later at pull time. `doctor` reports the same condition on demand.
- **Explicit state under `deploy/`.** The generated `.env` (mode 0600), the stack definition
  (`deploy/compose.yml`) and the backups (`deploy/state/backups/`) live next to the code; paths
  are overridable with `PLUGLMS_ENV_FILE`, `PLUGLMS_STATE_DIR`, `PLUGLMS_BACKUP_DIR`.
- **Super-admin password stays encrypted.** `install` generates it randomly, shows it once in the
  summary, encrypts it in the one-shot `migrate` service
  (`rotate-super-admin-password.js --encrypt-only`) and stores only
  `SUPER_ADMIN_PASSWORD_ENCRYPTED` in `.env` — the plain value is never written to a file.
- **Test harness rewritten for v3.** `deploy/tests/run-installer-tests.sh` now covers 16 cases
  (72 assertions): usage/exit codes, no-menu/no-apt guarantees, daemon and Compose preflights,
  the read-only Docker Root Dir message, the full install flow (GHCR pulls, 0600 env, cipher
  round-trip against the printed password), idempotent re-install, update, backup/restore,
  doctor, uninstall/purge and the GHCR guard.
- README's "Server installation" section was rewritten for v3.

`deploy/compose.yml` (db / migrate / app) is unchanged in this release.

## How to install / upgrade

```bash
# Docker Engine + Compose v2 must already be installed (docs.docker.com/engine/install/)
git clone https://github.com/MASolutionExpert/PlugLMS.git   # or: git pull
cd PlugLMS
sudo bash deploy/install.sh install            # fresh install
sudo bash deploy/install.sh update             # upgrade an existing deployment (keeps .env)
```

The installer pulls only from GHCR, verifies the Docker Root Dir before pulling, and waits for
`/api/health` before it reports success.

## What to test on the server

1. `sudo bash deploy/install.sh` (no arguments) → prints the usage, exits 2.
2. `sudo bash deploy/install.sh install` → completes without any apt/systemctl call and prints the
   super-admin password once; confirm it is not in `deploy/.env` as plain text.
3. `sudo bash deploy/install.sh doctor` → shows the Docker Root Dir as writable and the GHCR pull
   as OK; if the data root is read-only it must say so (this is the previous failure mode).
4. `sudo bash deploy/install.sh update --tag <newer-tag>` → updates `IMAGE_TAG` and restarts.
5. `backup` → writes a dump under `deploy/state/backups/`; `restore --file <dump>` → asks for
   confirmation and replays it.
6. `uninstall` keeps `.env`; `uninstall --purge` removes containers, volumes and `.env`.
