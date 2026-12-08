# PlugLMS v0.2.0-alpha.18 — Prerelease notes

**Date:** 2026-12-08
**Previous prerelease:** `v0.2.0-alpha.17`
**Status:** Prerelease — this build is for testing on a real server. It is **not** Stable; a version
becomes Stable only after the owner approves it on the production host.

---

## What this release changes

This prerelease closes the stage 7 findings of the root audit: the SMS delivery had to **fail
closed**, and the one-time codes had to stop ending up in the server log on a production server.

**Database change:** none. This release contains **no** migration and does not touch the schema:
the SMS provider is a runtime/environment concern, and the provider that the super admin selected
is already stored in the `settings` table.

### 1. The console driver is refused on a production server

The console driver writes the one-time code to the server log — it is a development tool. It is
now allowed only where it is harmless:

- **development** (`NODE_ENV` is not `production`): the code is printed to the log, as before;
- **production**: the driver is **refused** unless the operator sets `ALLOW_CONSOLE_SMS=true`
  explicitly. The flag is parsed strictly: `true` / `false` (any case, surrounding spaces are
  ignored); **any other value is a hard error**, so a typo can never silently change the policy.
- When the console driver does run on a production server (with the explicit opt-in), it prints a
  loud warning **once**, saying that the codes land in the server log.

The decision lives in one small module, `lib/sms-config.ts`, so the rule is applied identically
everywhere (runtime, startup assertion, settings API, installer).

### 2. An unusable configuration is an error, never a silent downgrade

- There is **no default driver any more**: the module does not fall back to the console driver when
  the configuration is missing or broken.
- The provider name is parsed strictly: only `console` and `kavenegar` are accepted. An unknown
  name (a typo in the panel, in the `.env` or in the database) is an error — it is never silently
  replaced by another driver. The same applies to the settings that are read back from the API.
- **Kavenegar without an API key is an error**, not a reason to print the code to the log.
- After a failed configuration no driver is left behind: the next send fails loudly as well.

### 3. The user is told what is wrong (Persian, user-facing)

- The OTP endpoint answers with `503` and
  «ارسال پیامک به دلیل پیکربندی نادرست سرویس پیامک ممکن نیست؛ با مدیر سامانه تماس بگیرید»
  instead of pretending that a code was sent. The attempt is written to the audit log.
- The "send a test message" button answers with `503` and
  «پیکربندی سرویس پیامک نامعتبر است؛ ارسال پیامک آزمایشی ممکن نیست».
- The settings API refuses to **save** the console provider on a production server
  («در سرور عملیاتی، ارائه‌دهنده کنسول مجاز نیست؛ ارائه‌دهنده کاوه‌نگار را انتخاب کنید»), and
  reports an unusable stored configuration instead of failing with a stack trace.
- The webinar client (PlugNmeet) is configured **before** the SMS driver, so a broken SMS
  configuration no longer takes the webinar client down with it; the PlugNmeet connection test
  keeps working.

### 4. The startup refuses an unusable SMS environment

`instrumentation.ts` now asserts the SMS environment fallback together with the other startup
values (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `APP_ORIGIN`, `OTP_PEPPER`,
`JOIN_LINK_TTL_HOURS`, `MAINTENANCE_ENABLED`): on a production server the application refuses to
start with `SMS_PROVIDER=console` and no `ALLOW_CONSOLE_SMS=true`, and it refuses to start with an
unknown provider name or an unusable `ALLOW_CONSOLE_SMS`.

An **empty** `SMS_PROVIDER` is not a boot error: the super-admin panel is the primary source, so
the provider may still be configured there.

### 5. The installer, the Compose file and the `.env` no longer default to the console driver

- `deploy/install.sh` writes a fresh `.env` with `SMS_PROVIDER=kavenegar` and
  `ALLOW_CONSOLE_SMS=false`; the interactive first run asks for the provider.
- The installer validates the SMS configuration on install and on upgrade: an unknown provider is
  refused, and an `.env` from an older installer (which selected `console`) is detected. In the
  interactive mode the operator is asked whether to accept the risk (the codes in the log); in the
  non-interactive mode (`--yes`) the installer stops with a clear error instead of choosing by
  itself.
- `docker-compose.yml` and `.env.example` no longer default to `console`; both carry
  `ALLOW_CONSOLE_SMS=false` and an empty provider.
- The installer moves to version **1.6.4**.

### 6. The charter matched the code again

`PROJECT_RULES.md` section 4 said that the OTP codes are stored hashed with SHA-256; the code has
been storing them as **HMAC-SHA-256** (the code is combined with `OTP_PEPPER`) since the beginning.
The charter is corrected, and the SMS provider policy is now part of it.

---

## What was tested

- `npm run typecheck` — passes (`tsc --noEmit`).
- `npm run build` — passes (`prisma generate` + `next build`).
- `npm test` — passes, 21 suites / 192 tests, including the new `lib/sms.test.ts`:
  - the console driver is refused on a production server without the opt-in and refused with
    `ALLOW_CONSOLE_SMS=false`;
  - the console driver is accepted with `ALLOW_CONSOLE_SMS=true` (and warns once about the log);
  - the console driver still prints the code in development;
  - Kavenegar without an API key is an error and never reaches the log;
  - Kavenegar with an API key sends through the provider;
  - the provider name and the `ALLOW_CONSOLE_SMS` flag are parsed strictly;
  - the startup assertion refuses the console provider and an unknown provider, and accepts an
    empty provider.
- `lib/settings.test.ts` — an unknown provider name in the database is rejected instead of falling
  back to another driver.
- `bash deploy/tests/run-installer-tests.sh` — passes (6 scenarios, 41 assertions), including the
  new SMS scenario: an empty provider is refused, Kavenegar is accepted, the console provider needs
  `ALLOW_CONSOLE_SMS=true`, an unknown provider and an unusable flag are refused, and a fresh
  `.env` does not select the console driver.
- `bash -n deploy/install.sh`, `bash -n deploy/tests/run-installer-tests.sh` — pass.

**Not tested in this environment:** a real container run. The cloud workspace has no Docker daemon
and no PostgreSQL server, so the container start and the install on a live server were not
performed here. This release contains no migration, so the migration-from-zero and schema-diff
checks of the CI pipeline are unchanged.

---

## How to install / upgrade

The upgrade is done with the installer; it writes the new `.env` value, takes a database backup,
prepares PostgreSQL and pulls both images:

```bash
sudo bash deploy/install.sh --upgrade --image-tag 0.2.0-alpha.18
```

or, with the interactive menu:

```bash
sudo bash deploy/install.sh --menu   # choose "Update to a newer image tag"
```

If you deploy with Docker Compose directly, pull **both** images and set the new value in `.env`:

```bash
# in .env
DATABASE_URL_CONTAINER=postgresql://pluglms:<password>@172.17.0.1:5432/pluglms?schema=public

IMAGE_TAG=0.2.0-alpha.18 docker compose pull
IMAGE_TAG=0.2.0-alpha.18 docker compose up -d
```

Images: `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.18` and
`ghcr.io/masolutionexpert/pluglms-tools:0.2.0-alpha.18`

### The SMS configuration after the upgrade

The upgrade does **not** change the provider that the super admin selected in the panel. The
environment (`SMS_PROVIDER` in `.env`) is only the fallback, and the panel wins.

- **Kavenegar (the production path):** select it in the panel (Settings → SMS) and store the API
  key and the sender there. Nothing else is needed.
- **Console on a production server:** the driver is refused. If it is really wanted there, set
  `ALLOW_CONSOLE_SMS=true` in `.env` — and know that every one-time code is written to the server
  log. The application warns about it once.

### If the container does not start

The expected reasons are an incomplete `.env` (the `DATABASE_URL_CONTAINER` is missing when
Compose is started directly) or a PostgreSQL that does not accept the bridge address. A production
server that still has `SMS_PROVIDER=console` in its `.env` and no `ALLOW_CONSOLE_SMS=true` now
**refuses to start** and says why. Check the logs:

```bash
docker compose logs migrate   # the migrations and the seed
docker compose logs app       # the application
```

---

## Compatibility notes

- **No migration:** the schema is unchanged, so there is no database step and no data is rewritten.
- **The installer moves to version 1.6.4** (the default image tag changed and the SMS provider is
  validated now).
- **One new environment value:** `ALLOW_CONSOLE_SMS` (default `false`). It is only read when the
  console driver is selected; the value `false` means "the console driver is not allowed on a
  production server". An existing `.env` without the key keeps working — the key is added with the
  default `false` by the installer.
- **Behaviour change:** the console driver is no longer used automatically on a production server.
  A server that relied on it (codes in the log) must set `ALLOW_CONSOLE_SMS=true` explicitly or
  configure Kavenegar.
- **Upgrade path:** `0.2.0-alpha.17 → 0.2.0-alpha.18`, applied consistently to `package.json`,
  `package-lock.json`, `.env.example`, `docker-compose.yml`, `deploy/install.sh`, `README.md` and
  the fixtures of the installer harness.
- **Rollback:** rolling the image back is enough — there is no schema change. The
  `ALLOW_CONSOLE_SMS` key in the `.env` is simply ignored by the older image.

---

## What to test on the real server

1. Run the upgrade. The installer must report that it derived the tag from the latest release,
   took a backup and pulled both images. It must also accept the SMS configuration (with the
   provider that is already in the `.env`).
2. The `migrate` container must finish with exit code `0` (`docker compose ps -a migrate`), and
   the app must come up healthy (`/api/health` answers `200` with `db: "up"`).
3. The SMS login must still work: request a code for a participant and confirm that the code
   arrives (Kavenegar). Confirm in the panel that the provider is `kavenegar` and that the API key
   is marked as configured.
4. The "send a test message" button must report a successful test.
5. The production policy: with `SMS_PROVIDER=console` in the `.env` and no `ALLOW_CONSOLE_SMS`,
   the application must refuse to start and name the reason. With `ALLOW_CONSOLE_SMS=true` it must
   start and warn once about the codes in the log.
6. The panel must refuse to save the console provider on the production server, and the PlugNmeet
   connection test must still work while the SMS configuration is broken.

---

## Next steps (from the audit)

Stage 7 closes the SMS findings of the audit. The remaining findings are still open and will be
delivered as separate prereleases, each with its own version.
