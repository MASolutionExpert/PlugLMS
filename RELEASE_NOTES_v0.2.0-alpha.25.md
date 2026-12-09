# v0.2.0-alpha.25 — Fix the piped installer bootstrap (404 on the scripts tree)

## What was broken

Running the one-line installer (`curl … | sudo bash`) failed right after the
banner:

```
[+] Piped run: fetching the installer modules…
curl: (22) The requested URL returned error: 404
[x] Cannot download project.conf from https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main.
```

## Root cause

The piped bootstrap built the download URL without the `scripts/` prefix. It
asked for `<raw-base>/project.conf` and `<raw-base>/lib/<mod>.sh`, but the
files live at `scripts/project.conf` and `scripts/lib/<mod>.sh` in the
repository — so raw.githubusercontent.com answered 404 for every module. The
`curl: (23)` of the previous release and this 404 had the same family of
cause: the piped path was never exercised end-to-end in CI (the piped bats
test used the offline `PLUGLMS_SCRIPTS_BASE` override).

## What changed

- `scripts/install.sh`: `bootstrap_fetch` now downloads
  `<raw-base>/scripts/<rel>` (the real repository layout) into the local
  layout without the `scripts/` part; the error message prints the full URL
  that failed; installer version 1.0.1.
- `tests/bats/installer.bats`: new test 42 — a fake `curl` serves the repo
  checkout by URL path and asserts the piped bootstrap asks for
  `<raw-base>/scripts/…` (fully offline; catches this regression class).

## Checks

- `bash -n scripts/install.sh` — OK
- `shellcheck -x scripts/install.sh scripts/lib/*.sh` — clean
- `bats tests/bats` — 42/42
- `npm run build` — OK; `npm run test` — 21 suites / 192 tests passed
- After push: the real one-line installer was smoke-tested from `main`
  (piped, non-root, `--dry-run`): it fetched all 16 modules from
  `raw.githubusercontent.com` and stopped at the root check.

## Known limits (unchanged)

Real-server paths (PostgreSQL, systemd, nginx, TLS, update/rollback) still
need the owner's server test before Stable.
