# v0.2.0-alpha.27 — installer: source fetch no longer crashes before clone

Installer: `pluglms-deploy v1.0.3` (line-2 marker `# pluglms-deploy-version: 1.0.3`).

## What broke on the server

At the "Application source" step the install died with:

```
[x] Failed at line 14: tail -1 (exit 128)
[x] No tags found on https://github.com/MASolutionExpert/PlugLMS. Use --tag or an offline zip.
```

## Root cause

`latest_remote_tag` (scripts/lib/update.sh line 14) ran `git ls-remote --tags --refs origin`.
At install time the target folder is not a git repository yet, so `origin` does not
resolve and git exits 128 (`fatal: 'origin' does not appear to be a git repository`).
The ERR trap reported the crash, the tag stayed empty, and the fallback message
blamed "no tags" instead of the real problem. Reproduced locally outside a repo.

## Fixes

- `latest_remote_tag` now lists tags from `${REPO_URL}` directly, not `origin`.
- It never fails the install: on error it warns with the real reason (and the exit
  code) and returns empty, so the caller dies with one clear message.
- New bats regression test: a failing `git` reports the warning, prints no tag,
  and a fake tag list still resolves newest-first (`v1.10.0` beats `v1.2.0`).

## Checks

- `bats tests/bats`: 49/49 green (1 new test).
- `shellcheck -x scripts/install.sh scripts/lib/*.sh`: clean.
- `npm run build` and `npm run test`: green.
- Piped smoke test (`curl -fsSL …/scripts/install.sh | bash -s -- --dry-run`):
  no 404, stops at the root check as expected.

## Install / upgrade

```bash
curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/install.sh | sudo bash
```

The previous failed run left `/opt/pluglms` partly created; re-running the installer
is safe (it re-creates users/dirs idempotently and asks the same questions).

## What to test on the server

1. Re-run the installer; it should pass "Application source" and clone the newest tag.
2. Confirm the app builds and starts, and the panel answers on the chosen port.
