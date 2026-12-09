# Release Notes — v0.2.0-alpha.26

Installer: `pluglms-deploy v1.0.2` (line-2 marker `# pluglms-deploy-version: 1.0.2`).

## Fixed

1. **The "Email for certificate notices" question was a dead end.**
   The default is `-` (meaning "none"), but pressing Enter filled in `-` and the
   email validator rejected `-` — so every answer failed and the installer died
   with "Too many invalid answers". Now:
   - On an optional question (`-` default), Enter keeps the answer empty, and a
     lone `-`, `none`, `no`, `skip` or `n/a` also means "no value".
   - `is_email` accepts an empty value (the email is optional for Let's
     Encrypt) and shows a clear hint for a malformed one.
2. **certbot without an email.** With no email the installer now runs
   `certbot --nginx … --register-unsafely-without-email …` instead of
   `certbot … -m ""` (which would fail). With an email nothing changes.
3. **The email question was asked twice.** `install.sh` asked for the
   certificate-notices email and `tls_letsencrypt` asked again right after.
   The second ask now happens only when the email was not answered yet.
4. **Busy default port.** When the default port (8080) is busy and no
   `PLUGLMS_APP_PORT` answer is set, the port question now defaults to the
   first free port above it (`first_free_port`, scans up to 100 ports) instead
   of only printing a warning.
5. Clearer validation hint when a required path question is answered empty
   (`is_path`: "a path is required here" instead of "refusing the root path").

## Tested

- `bash -n` and `shellcheck -x` on `scripts/install.sh` and all modules — clean.
- `bats tests/bats` — 48/48 (6 new tests: optional email question, `-`/`none`
  normalization, certbot no-email flag, no re-prompt, `first_free_port`).
- `npm ci`, `npm run build`, `npm run test` — green.
- Real piped smoke test from raw.githubusercontent.com (`--dry-run`) — no 404,
  all modules fetched.

## Install / upgrade

```bash
curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/install.sh | sudo bash
```

Upgrade an installed server: run `pluglms-deploy` → 7 (Update this menu), then
2 (Update).

## What to test on the real server

- The piped installer; at the email question press **Enter** (or type `-`) —
  the install must continue and request the certificate without an email.
- With 8080 busy, the port question should show a free port as the default.
