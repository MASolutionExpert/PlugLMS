# PlugLMS v0.2.0-alpha.30 — installer 1.0.6

## Root cause (found on the real server)

The alpha.29 install passed PostgreSQL and Build and died at the new
"Secrets" step with:

```
[x] Command failed (encrypt admin password): env NEW_SUPER_ADMIN_PASSWORD=… node scripts/rotate-super-admin-password.js --encrypt-only
[rotate] Error: SETTINGS_ENCRYPTION_KEY is not configured; the super-admin password cannot be encrypted or decrypted.
```

`install_admin_credential()` runs the encryption helper as a plain
`node` process but never gave it `SETTINGS_ENCRYPTION_KEY`. The helper
reads that key from the environment and never loads `.env` itself, and
the piped (`curl … | bash`) path does not export `.env` either — so the
step could never succeed. (The function also contained a mangled
leftover line that ran `mask_register` as a command with an env prefix;
it is gone now.)

## Fix

- `install_admin_credential` passes `SETTINGS_ENCRYPTION_KEY` from
  `.env` to the helper explicitly (and registers it for masking), and
  dies with a clear message if the key is missing from `.env`.
- `run_silent` now masks registered secrets in its failure line.
  Regression: the raw command — including the generated super-admin
  password — was written to the log in plain text. The password printed
  in the alpha.29 log was **never applied** (the install stopped before
  it was stored); a fresh one is generated on the next run. Delete or
  redact the old `/opt/pluglms/logs/install.log` if you want the string
  gone.
- First install now runs the database schema and seed. Regression:
  only the update flow ran `prisma migrate deploy` + seed, so a first
  install would have started on an empty database. The new
  "Database schema and seed" step runs after the secrets are written
  (the seed needs the encrypted super-admin password) and before the
  first start; `db_seed` exports the `.env` values the plain-node seed
  needs (`DATABASE_URL`, `SUPER_ADMIN_USERNAME`, `SUPER_ADMIN_PHONE`,
  `SUPER_ADMIN_PASSWORD_ENCRYPTED`, `SETTINGS_ENCRYPTION_KEY`).
- Installer 1.0.5 → **1.0.6**; app 0.2.0-alpha.29 → **0.2.0-alpha.30**.

## Checks

- `bash -n` clean; `shellcheck -x` clean on the installer and all libs.
- `bats tests/bats` — **55/55** green. New regression tests:
  `db_seed` must export the `.env` values the plain-node seed needs,
  and `run_silent` must mask registered secrets in its failure line.
- `npm run build` green; `npm run test` 192/192.
- CI ("Installer quality") and "Release Images" verified green on this
  commit; piped `echo | bash scripts/install.sh` stops at the root
  check as designed.

## Install / upgrade

```bash
curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/install.sh | sudo bash
```

The install is idempotent: re-running it keeps the existing `data/` and
`logs/`, reuses the existing PostgreSQL role/database and secrets, and
continues from where the last run stopped (the "Secrets" step is now
skipped for the password because alpha.30 writes
`SUPER_ADMIN_PASSWORD_ENCRYPTED` on this run).

## What to test on the server

1. Re-run the installer — it must pass "Encrypting the super-admin
   password" and continue through "Database schema and seed" to
   Ownership/systemd, nginx and first start.
2. The failure lines must show masked secrets (`NEW_SUPER_ADMIN_PASSWORD=****`).
3. At the end, the frame prints the super-admin password once; store it.
4. If anything else fails, send `/opt/pluglms/logs/install.log`.
