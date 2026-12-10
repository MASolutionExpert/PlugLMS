# PlugLMS

An organizational learning management system (LMS) with [PlugNmeet](https://www.plugnmeet.org)
webinars, SMS OTP login, and full access control (RBAC).

- **Stack:** a single **Next.js 16 (App Router) monolith** + Prisma + PostgreSQL
- **UI:** React 19 + Ant Design 5, **Persian / RTL**
- **One process:** the Next.js app serves both the UI (`app/`) and the API (`app/api/`)
- **Webinar:** PlugNmeet engine (server-to-server via API-KEY + HMAC-SHA256 signature)

## Project charter

Release, development and security rules are recorded in [`PROJECT_RULES.md`](PROJECT_RULES.md) and
are mandatory for everyone. Summary: every change is pushed immediately and **released as its own
new Prerelease**, so it can be applied on the server; the owner tests on a real server, and only
after approval does a version become **Stable**. No fake/demo features are built — everything is
built from the root.

**Language policy:** all developer-facing content (docs, comments, CI, Dockerfiles, scripts,
commits, release notes) is written in **English**. The product's end-user interface (`app/`
pages/layouts, `components/`, user-facing API messages, SMS template) stays **Persian / RTL**. See
sections 8-9 of `PROJECT_RULES.md`.

## Project layout

```
app/                     Next.js App Router — Persian RTL pages + API route handlers
  api/auth/...           OTP request/verify, username/password login, refresh, logout
  api/users/             user management (users.manage)
  api/roles/             roles and permissions list (users.manage)
  api/settings/          super-admin settings + real connection tests (settings.manage)
  api/courses/           courses, participants, per-phone join links, room provisioning
  api/me/                participant's own courses and class entry
  api/join/              public entry through a per-phone access link
  api/plugnmeet/webhook/ inbound PlugNmeet webhook — captures real webinar attendance
  api/health/            liveness probe
  dashboard/             operator / super-admin panel
  courses/[id]/          course page: status, participants, join links
  my/                    participant dashboard
  join/[token]/          participant entry page (phone verification)
components/              client UI panels (users, courses, settings, shell)
lib/                     shared server code (prisma, jwt, auth-guard, settings, sms, plugnmeet,
                         validation, crypto, audit, join flow, phone import)
prisma/                  schema, migrations, idempotent seed
scripts/                 rotate-super-admin-password.js + the one-file deploy script
                         (scripts/deploy.sh, command pluglms-deploy)
```

## Roles and permissions

RBAC is table-driven: roles and permissions are rows in PostgreSQL, and every route handler calls
`authorize(request, '<permission>')` from `lib/auth-guard.ts`. `SUPER_ADMIN` bypasses permission
checks; `ADMIN` (operator) gets the operational permissions; `PARTICIPANT` logs in with SMS OTP and
sees only their own courses.

- Settings secrets (Kavenegar API key, PlugNmeet key/secret) are stored AES-256-GCM encrypted and are
  never returned by the API — only a "configured" flag.

## Server installation and updates

The server deploys with **Docker Compose from the per-release GHCR images** — one script,
`scripts/deploy.sh` (command `pluglms-deploy`), no build and no clone on the server:

```bash
curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/deploy.sh -o pluglms-deploy.sh && bash pluglms-deploy.sh install
```

The install sets up Docker if needed, writes `/opt/pluglms` (compose + `.env` with generated
secrets), pulls the newest release image, encrypts the generated super-admin password (only the
ciphertext is stored), starts db + migrate/seed + app, waits for `/api/health`, optionally sets up
nginx + TLS for a domain, and prints the password **once**.

Every later release ships as an update command (backup → newest tag → pull → recreate → health check):

```bash
sudo pluglms-deploy update
```

Other commands: `status`, `logs`, `backup`, `restart`, `remove`, `self-update`, `menu`, `--version`.
- Full documentation (files, env vars, smoke tests, rollback): [`docs/DEPLOY.md`](docs/DEPLOY.md)

## Local development

```bash
npm ci                      # reproducible install from package-lock.json
cp .env.example .env        # set the values
npx prisma migrate deploy   # apply migrations
npm run db:seed             # roles + super admin
npm run dev                 # http://localhost:3000
npm test                    # unit tests
npm run typecheck           # types only
```

For any database schema change, read the [`database-migrations`](.github/skills/database-migrations.md)
skill first.

## Super-admin settings

In the panel → **Settings**:

- **SMS:** provider (console for development, Kavenegar for real SMS), API key, sender, and "send a
  test message" — the test really sends through the configured driver. The console driver writes
  the one-time code to the server log, so it is refused on a production server unless
  `ALLOW_CONSOLE_SMS=true` is set explicitly in `.env`.
- **Webinar (PlugNmeet):** server URL, API key, API secret, and "test connection" — a real signed
  request to `<server>/auth/room/isRoomActive` proves the credentials. Keys are stored encrypted.

Saving settings applies them immediately (no restart): the SMS driver and PlugNmeet client are
reconfigured from the database on the next external call.

## Courses and participants (phase 2)

- Creating a course provisions its PlugNmeet room (`pluglms-course-<id>`, recreated per session).
- Participants are imported by phone (single, comma-separated, or a pasted Excel column); each phone
  becomes a `PARTICIPANT` user, a course member, and gets one unique access link:
  `/join/<token>`.
- The access link is valid **only for the phone number it was issued for**; on entry the phone is
  checked against the token row, then a real PlugNmeet join token is issued.
- The access link is **one-time and expiring**: it is consumed by the first successful entry, and it
  stops working at its expiry (`JOIN_LINK_TTL_HOURS`, default 72 hours). The course page shows the
  state of every link (معتبر / منقضی / استفاده‌شده) and can issue a fresh one ("لینک جدید").
- The participant dashboard (`/my`) lists the caller's courses and joins the class through the same
  server-side flow.

## Attendance capture (phase 4)

Attendance is captured from a **real webinar-join event**, not from issuing a join token. A join
token only proves our server asked PlugNmeet for a URL — the participant may never actually open it.
So PlugNmeet fires `participant_joined` when someone truly enters the room, and our webhook
`POST /api/plugnmeet/webhook` verifies that event's signature and records attendance for the phone
that is enrolled in the matching course.

**Required server-side configuration.** For any attendance to be captured, the PlugNmeet server must
be told to send its webhooks to this app. On the PlugNmeet host, edit `config.yaml`:

```yaml
client:
  webhook_conf:
    enable: true
    url: "https://<pluglms-host>/api/plugnmeet/webhook"
```

Then restart the PlugNmeet server. Without this, no events arrive and the course report shows
everyone as absent — that is a configuration gap, not a bug.

How the webhook is trusted: PlugNmeet signs each webhook with a short-lived HS256 JWT carried in the
`Authorization` header, signed with the same API secret, whose `sha256` claim is the
`base64(sha256(raw body))`. The app verifies that JWT and recomputes the body hash before doing
anything, so a forged event is rejected with `401`. Events for other event types, unknown rooms, or
phones that are not enrolled in the course are acknowledged but ignored — attendance is never
fabricated for a phone that was not actually in the roster.

The public join link (`/join/<token>`) and the participant dashboard both work whether or not
`webhook_conf` is enabled; they always issue a real join token. Only the *attendance record* depends
on the webhook being configured.

## License

MIT
