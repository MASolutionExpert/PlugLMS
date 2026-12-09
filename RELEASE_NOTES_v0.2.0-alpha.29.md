# PlugLMS v0.2.0-alpha.29 — installer 1.0.5

## Root cause (found on the real server)

The alpha.28 install got past the source clone and died at
"Creating PostgreSQL role" with:

```
/tmp/pluglms-deploy.*/lib/db.sh: line 20: run_as_root: command not found
[x] Creating the role failed.
```

`psql_admin()` in `scripts/lib/db.sh` called a helper named `run_as_root`
that **does not exist anywhere** in the installer. Every call to it
(role creation, database creation, grants, uninstall drop) died with
"command not found". The neighboring `role_exists()` / `db_exists()`
already called `sudo -u postgres psql` directly — `psql_admin` was the
only broken one.

## Fix

- `psql_admin` now calls `sudo -u postgres psql` directly, like its
  neighbors. This is safe because the installer only runs as root
  (`require_root` preflight) and both call sites (`db_provision`,
  `menu_remove`) enforce that.
- Installer 1.0.4 → **1.0.5**; app 0.2.0-alpha.28 → **0.2.0-alpha.29**.

## Checks

- `bash -n` clean; `shellcheck -x` clean on the installer and all libs.
- `bats tests/bats` — **53/53** green (new regression test: `psql_admin`
  must invoke `sudo -u postgres psql` directly and never reference a
  `run_as_root` helper).
- `npm run build` green; `npm run test` 192/192.
- CI ("Installer quality") and "Release Images" verified green on this
  commit; piped `curl … | bash -s -- --dry-run` stops at the root check
  as designed.

## Install / upgrade

```bash
curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/install.sh | sudo bash
```

The install is idempotent: re-running it keeps the existing `data/` and
`logs/`, reuses the existing PostgreSQL role/database (the role password
is reset to the configured value) and continues from where the last run
stopped.

## What to test on the server

1. Re-run the installer — it must pass "Creating PostgreSQL role" and
   "Creating database" and continue to Build.
2. If anything else fails, the log now shows the real failing command:
   `sudo less /opt/pluglms/logs/install.log`.
