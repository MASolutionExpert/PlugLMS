# Release Notes — v0.2.0-alpha.23

## What was built

**The Docker installer is gone; a native host installer replaces it.**

- **Removed the old installer entirely**: the whole `deploy/` directory
  (installer v3 script, its compose stack, its test suite, the mockbin helper
  and the postgres-mirror Dockerfile). No Docker is needed on the server
  anymore. The release workflow no longer builds the postgres mirror image,
  and the CI tools-image job no longer runs the old harness.
- **New host installer** (`scripts/install.sh`, menu command
  `pluglms-deploy`) built from the Phase 0 report
  (`docs/installer-profile.md`):
  - One-line pipe-safe install: reads answers from `/dev/tty` so
    `curl … | sudo bash` cannot misparse.
  - Preflight (distro/Arch/internet/disk/RAM/port), guided questions,
    apt packages, Node.js 22, a shell-less service user, source from a
    release tag or offline zip, `.env` (mode 0600), PostgreSQL provisioning,
    build, secret generation with strict precedence rules, super-admin
    password stored only encrypted (via the repo helper), systemd unit with
    hardening, nginx HTTP-first then TLS (Let's Encrypt / own cert /
    self-signed), global `pluglms-deploy` command, health-gated finish with a
    printed-once password.
  - Menu on the server: Install, Update (timestamped backup in
    `data/backups`, automatic rollback), Restart, Edit settings, Database
    tools, Remove, Update this menu, Mirrors, Logs, Exit.
  - Non-interactive mode via `PLUGLMS_*` variables, `--dry-run`,
    `--tag`, `--offline <zip>`, mirror variables (`MIRROR_RUNTIME`,
    `MIRROR_APT_EXTRA`, `MIRROR_PKG`), optional hooks in `scripts/hooks/`.
- **Tests + CI**: bats unit tests for the pure functions (version compare,
  validators, env read/write, secret generation/regex, domain parsing, nginx
  + systemd rendering, DATABASE_URL building) in `tests/bats/`; a new
  `installer-quality` CI job (shellcheck + bats). All installer scripts pass
  `shellcheck -x`.
- **Docs**: `docs/INSTALL.md` (full operator manual) and
  `docs/installer-profile.md` (Phase 0 evidence). README now points at the
  new installer. References to the old path were fixed across
  `lib/`, `prisma/seed.js`, `.env.example` and `docker-compose.yml`.

## What to test on the real server

1. `curl -fsSL <raw>/scripts/install.sh | sudo bash` on a fresh Debian 12 /
   Ubuntu 22.04 server — full install with a domain + Let's Encrypt.
2. Re-run `pluglms-deploy` → 2 (Update) — backup created, app updated,
   health green; kill the service mid-update to see the rollback.
3. Menu 3/4/5/9 (restart, settings edit, backup/restore, logs).
4. Menu 6 (Remove) on a scratch install — database and app dir confirmations.
5. `--dry-run` and a non-interactive install with `PLUGLMS_*` answers.

## Install / upgrade

Fresh server: see `docs/INSTALL.md` (one command). Upgrading an existing
Docker-based deployment is out of scope for this release — migrate manually
(pg_dump from the old stack, then install natively and restore via menu 5).

## Verification status

Verified in CI/sandbox: `bash -n`, `shellcheck -x`, `bats`, `npm run build`,
`npm run test`. Not verified (needs a real server): systemd start, nginx +
Let's Encrypt, real PostgreSQL provisioning, the update rollback path.
