# PlugLMS v0.2.0-alpha.10 — Prerelease notes

**Date:** 2026-12-06
**Previous prerelease:** `v0.2.0-alpha.9`
**Status:** Prerelease — this build is for testing on a real server. It is **not** Stable; a version
becomes Stable only after the owner approves it on the production host.

---

## What this release changes

This is the first remediation step of the root-cause audit: **the hardcoded JWT fallback secrets are
gone**. The application no longer contains any usable secret of its own.

Before this release, `lib/jwt.ts` fell back to two literals that were committed to the repository:

```ts
process.env.JWT_ACCESS_SECRET  || 'dev-secret-change-me'
process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret-change-me'
```

Anyone who had read the source code — or any copy of the public repository — could sign a valid
access or refresh token with those values. A missing environment variable therefore degraded
into *working authentication with a publicly known key*, which is the worst possible failure mode:
the service looked healthy and authenticated requests that it should have rejected.

### The new behaviour

- **No fallback, ever.** `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are read from the environment
  and validated on every use.
- **Missing secret → explicit error.** `JwtSecretConfigError` is thrown with the name of the
  missing variable and how to fix it. Token verification does not swallow this error and turn it
  into a "token invalid" answer, so a misconfiguration can never masquerade as an expired session.
- **Weak secret → explicit error.** A secret shorter than 32 characters is rejected. The installer
  already generated 40-character random secrets, so a correctly installed server is unaffected.
- **Sample placeholder → explicit error.** A value that still contains `CHANGE_ME` (the placeholder
  from `.env.example`) is rejected, so copying the example file without editing it cannot silently
  become a running deployment.
- **Fail fast at startup.** The Next.js instrumentation hook validates both secrets when the server
  boots in production. A container with an unusable configuration now stops at startup instead of
  starting up and failing to authenticate anybody. The build phase and the test suite are
  unaffected, because the validation only runs on a production server boot.

### The installer follows the same rule

`deploy/install.sh` now checks the length and the placeholder of both JWT secrets before it pulls an
image or starts the stack. A `.env` that the application would reject is reported by the installer
with the offending key name, instead of turning into a container that never becomes healthy.

---

## What was tested

- `npm run build` — passes (`prisma generate` + `next build`).
- `npm run typecheck` — passes (`tsc --noEmit`).
- `npm test` — passes: **10 suites, 76 tests** (9 new tests in `lib/jwt.test.ts`).
- `bash -n deploy/install.sh` — passes (syntax check).

The new unit tests cover the configuration contract directly: a missing access secret, a missing
refresh secret, a secret shorter than 32 characters, the `CHANGE_ME` placeholder, two strong
secrets being accepted, a successful sign/verify round trip for both token kinds, a token signed
with a different secret being rejected, and verification reporting a configuration error instead
of returning `null`.

**Not tested in this environment:** a real installation on a live server. The cloud workspace has no
Docker daemon and no PostgreSQL server, so the container boot, the health probe and the installer
menu were not exercised against a real host. Please run the upgrade on the test server and confirm
that the app comes up healthy and that a login works.

---

## How to install / upgrade

Nothing changes in the configuration of a correctly installed server: `deploy/install.sh` already
wrote random 40-character secrets into `.env`, so the existing file keeps working and the live
sessions stay valid.

```bash
sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.10
```

or, with the interactive menu:

```bash
sudo bash deploy/install.sh --menu   # choose "Update to a newer image tag"
```

If you deploy with Docker Compose directly:

```bash
IMAGE_TAG=0.2.0-alpha.10 docker compose pull && IMAGE_TAG=0.2.0-alpha.10 docker compose up -d
```

Image: `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.10`

### If the container does not start

The only expected reason is an unusable `.env`. Check the log:

```bash
docker compose logs app
```

A message such as `JWT_ACCESS_SECRET must be at least 32 characters long` means the value in `.env`
has to be replaced. Generate one with:

```bash
openssl rand -base64 48 | tr -dc 'A-Za-z0-9._-' | head -c 40
```

Paste it into `JWT_ACCESS_SECRET` (and a different one into `JWT_REFRESH_SECRET`), then start the
stack again.

---

## Compatibility notes

- **No database migration.** The schema is untouched by this release.
- **Existing sessions stay valid.** The signing secrets are unchanged on an installed server, so the
  access and refresh tokens already issued remain usable until they expire.
- **Upgrade path:** `0.2.0-alpha.9 → 0.2.0-alpha.10`, applied consistently to `package.json`,
  `package-lock.json`, `.env.example`, `docker-compose.yml`, `deploy/install.sh` and `README.md`.
- **Rollback:** `sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.9` restores the
  previous image. No schema downgrade is needed, because nothing in the database changed.

---

## Next steps (from the audit)

This release covers **stage 1 only**. The remaining findings of the root-cause audit are still open
and will be delivered as separate prereleases, each with its own version:

1. ~~Stage 1 — remove the hardcoded JWT fallback secrets~~ *(this release)*.
2. Stage 2 — retention and cleanup of the data that is written but never removed.
3. Stage 3 — `APP_ORIGIN`: derive the public origin from the configuration instead of from the
   request, and enforce it on the state-changing endpoints.
4. Stage 4 — OTP handling: one-way hashing of the OTP, a bounded number of attempts and a uniform
   response for "unknown phone" and "wrong code".

Please report the result of the upgrade on the test server, in particular whether the container
started normally and whether the super admin can sign in.
