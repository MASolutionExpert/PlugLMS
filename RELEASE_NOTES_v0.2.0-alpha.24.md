# Release Notes — v0.2.0-alpha.24

## What was fixed

**The one-line piped install (`curl … | sudo bash`) crashed before it did
anything.** Two errors were reported and three real bugs sat behind them:

- **`bash: line 68: BASH_SOURCE[0]: unbound variable`** — the scripts-tree
  lookup dereferenced `BASH_SOURCE[0]` under `set -u`, which is unset when the
  script arrives on stdin. Fixed with a `SELF_PATH=""` guard. Two deeper bugs
  were fixed in the same pass:
  - the crash-recovery `on_error` trap itself referenced colors and the log
    path before they existed, so a piped crash could crash again — now
    hardened with defaults;
  - the end-of-file `main` guard compared `BASH_SOURCE[0]` to `$0` — always
    false on stdin, so a piped run could never reach `main` at all. It now
    defaults to `$0`.
- **`curl: (23) Failure writing output to destination`** — not an installer
  bug: curl reported that bash had quit mid-pipe (the unbound-variable crash
  above). Gone once the crash is gone.

**The new installer could not have worked past that line anyway:**

- **`scripts/project.conf` never existed** — the "single project config"
  every module reads (install dir, repo URL, ports, service user, secrets,
  DB, health, nginx settings) was never committed. It is now in the repo and
  the installer sources it. A bats test asserts every required variable is
  defined.
- **The standalone copy found no libraries** — `/usr/local/bin/pluglms-deploy`
  looked for `lib/` in `/usr/local/bin`. The installer now resolves its
  scripts tree in order: `PLUGLMS_SCRIPTS_BASE` (test / air-gapped override),
  next to the script, the installed app (`/opt/pluglms/scripts`), or — piped —
  a one-time download of `project.conf` + `lib/*.sh` from the repo
  (`BOOTSTRAP_RAW_BASE`), cleaned up on exit.
- **`BUILD_COMMANDS` (`npm ci && npm run build`) is shell syntax** — it now
  runs through `bash -c` at both call sites (install + update, including the
  rollback path).

## Tests

Three new bats tests reproduce the failure modes: project.conf completeness,
a piped `--dry-run` run (loads everything, stops cleanly at the root check,
no unbound-variable output), and a standalone copy finding the installed
tree. `tests/bats/` is now 41 tests.

## Verification status

Verified in CI/sandbox: `bash -n`, `shellcheck -x`, `bats` (41/41),
`npm run build`, `npm run test` (192/192), piped `--dry-run` run as non-root,
`--version`/`--help`. Not verified (needs a real root server): the full
install path (PostgreSQL, systemd, nginx, TLS) and the update/rollback path.
