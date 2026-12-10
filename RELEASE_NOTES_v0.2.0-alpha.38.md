# Release Notes — v0.2.0-alpha.38 (pluglms-deploy 2.2.4)

## Why this release

The previous install ended with the app crash-looping:

```
SmsProviderConfigError: The console SMS driver is not allowed on a production
server; configure Kavenegar or set ALLOW_CONSOLE_SMS=true explicitly.
```

Root cause: the installer only repaired `.env` keys that were **empty** or still
the `CHANGE_ME` sample placeholder. A server installed by the old v1 script holds
`SMS_PROVIDER=console` together with `ALLOW_CONSOLE_SMS=false` — both non-empty,
so both were kept, and the application (by design) refuses to boot on a production
server with the console SMS driver and no explicit opt-in. The installer then went
on to print the success frame even though the health wait had failed.

## What changed (pluglms-deploy 2.2.4)

1. **Boot-safety repair for the whole `.env`.** On every install and update the
   script now repairs any value that would stop the application from booting,
   with a printed warning for each repair:
   - `ALLOW_CONSOLE_SMS=false` (or an unusable value) while the SMS provider is
     `console` → set to `true` (one-time codes are written to the server log
     until Kavenegar is configured in the super-admin panel).
   - Unknown `SMS_PROVIDER` (anything but `console`/`kavenegar`) → `console`.
   - Unusable `MAINTENANCE_ENABLED` / `MAINTENANCE_DRY_RUN` → defaults.
   - `JOIN_LINK_TTL_HOURS` that is not a whole number in 1–720 → `72`.
   - `APP_ORIGIN` missing or not an absolute http(s) URL → `http://localhost:PORT`.
   `SMS_PROVIDER=kavenegar` with `ALLOW_CONSOLE_SMS=false` is kept as-is (that is
   the correct production configuration), and Kavenegar without an API key draws
   a warning.

2. **No more success frame on a dead app.** When the app does not become healthy,
   the install/update now ends with an error that names the next commands
   (`pluglms-deploy logs`, then `pluglms-deploy update`) and exits non-zero,
   instead of printing "installed successfully".

3. **`pluglms-deploy update` heals the configuration too.** The update command now
   runs the same `.env` completion/repair pass as the install.

4. **The housekeeping settings reach the container.** `MAINTENANCE_ENABLED`,
   `MAINTENANCE_INTERVAL_HOURS`, `MAINTENANCE_DRY_RUN` and
   `EXAM_ATTEMPT_RETENTION_DAYS` are now written into `.env` and passed through
   Docker Compose to the app; before, they were documented but silently dropped.

## What was NOT changed

- No application code, no database schema, no secrets. `POSTGRES_PASSWORD` and
  `SETTINGS_ENCRYPTION_KEY` keep the protection rules from 2.2.3 (never rotated
  while a super-admin password is stored / the volume was initialized with it).

## How to apply on the server

```bash
curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/deploy.sh | bash -s -- install
```

The one-liner re-runs the install with pluglms-deploy 2.2.4 and image tag
`0.2.0-alpha.38`; it repairs the `.env` (you will see one warning line per
repaired value) and waits for a healthy app before printing the success frame.
Then verify with `pluglms-deploy status`.

## What to test

1. The install ends with the green success frame (no `SmsProviderConfigError`).
2. `pluglms-deploy status` reports the health check as OK.
3. `https://pluglms.portablepowerbank.ir` loads and the saved admin password logs in.
4. Participant OTP login writes the one-time code to `pluglms-deploy logs`
   (console driver) until Kavenegar is configured in the panel.
