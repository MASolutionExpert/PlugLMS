# v0.2.0-alpha.28 — installer: the source clone could never succeed on a fresh server

## Root cause (server-verified from install.log)

The "Application source" step failed with `[x] git clone failed.` on the real
server (pluglms-deploy v1.0.3, Ubuntu 22.04). The log showed no git error
because the clone command sent all output to `/dev/null`.

The failure was deterministic, not network-related: `source_fetch` runs
`mkdir -p "${INSTALL_DIR}" "${LOG_DIR}" "${DATA_DIR}"` first — and `LOG_DIR`
(`/opt/pluglms/logs`, which already holds `install.log` from preflight) and
`DATA_DIR` (`/opt/pluglms/data`) live **inside** `INSTALL_DIR`
(`/opt/pluglms`). `git clone <url> /opt/pluglms` therefore always failed with:

```
fatal: destination path '/opt/pluglms' already exists and is not an empty directory.
```

Reproduced locally: exit 128, same message.

## Fixes

- **Clone without `git clone`** (`install_clone_source` in
  `scripts/lib/update.sh`): `git init` + `git remote add origin` +
  `git fetch --force origin tag <tag>` + `git checkout -f <tag>` — this works
  in a non-empty directory, keeps `logs/` and `data/`, and leaves `.git` in
  place for later updates.
- **Errors are no longer swallowed**: every git step runs through `run_silent`,
  so the real git error is printed and written to
  `/opt/pluglms/logs/install.log` instead of a bare "git clone failed."
- **Retries**: the fetch is attempted 3 times (3 s pause between attempts) for
  slow or filtered GitHub connections; after the third failure it stops with a
  clear message naming the repo and the tag.
- **`data/` is never cleaned**: `git clean -fd` in `install_clone_source`,
  `update_fetch_source` and `update_rollback` now runs with `-e data -e logs`,
  and `.gitignore` ignores `data/` and the `.pluglms-migrate-started` marker.
  Previously `git clean -fd` would have deleted `data/` (untracked) on a
  re-install or rollback.
- Re-run safety: if a previous attempt died between `git init` and the fetch,
  the next run sees `.git` and takes the existing `update_fetch_source` path,
  which self-heals.
- **`run_silent` preserved no failure status (found by the new retry test)**:
  `rc=$?` was read inside the `if !` branch, which always evaluates to 0 — so
  every failed command wrapped by `run_silent` (build, migrate, seed, the
  admin-password encryption, the new git steps) **returned success**. Callers
  could not retry or roll back. `rc` is now captured with `|| rc=$?` before
  the branch, and the real exit status is returned.

## Versions

- Installer: `pluglms-deploy` 1.0.3 → **1.0.4**
- Application: 0.2.0-alpha.27 → **0.2.0-alpha.28**

## Checks

- `bash -n scripts/install.sh scripts/lib/update.sh` — clean.
- `shellcheck -x scripts/install.sh scripts/lib/*.sh` — clean.
- `bats tests/bats` — 52/52 green (3 new regression tests: clone into a
  non-empty INSTALL_DIR with a real git remote; fetch retry 3× then clear
  failure; run_silent preserves a failing command's exit status).
- `npm run build` — exit 0.
- `npm run test` — 192/192 green.

## Install / upgrade

Fresh install on the server:

```bash
curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/install.sh | sudo bash
```

Upgrade an existing install:

```bash
sudo pluglms-deploy    # pick 2 (Update)
```

## What to test on the real server

1. The install should now reach the build step after "Application source"
   (`[+] Cloning … (v0.2.0-alpha.28)…` then `[+] Source ready: v0.2.0-alpha.28`).
2. If any git step fails, the log now contains the real git error — paste the
   tail of `/opt/pluglms/logs/install.log` if it stops again.
3. `/opt/pluglms/logs/install.log` and `/opt/pluglms/data/` must still exist
   after the install completes.
