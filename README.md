# PlugLMS — Organizational Training Platform

An organizational learning management system (LMS) with [PlugNmeet](https://www.plugnmeet.org)
webinars, an exam builder, SMS OTP login, and full access control (RBAC).

- **Stack:** Next.js 15 (App Router) + Prisma + PostgreSQL
- **UI:** React + Ant Design, **Persian / RTL**
- **Single container:** one Next.js app serves both the UI (`app/`) and the API (`app/api/`)
- **Webinar:** PlugNmeet engine (server-to-server connection via API-KEY + HMAC-SHA256)

## Project charter

Release, development and security rules are recorded in [`PROJECT_RULES.md`](PROJECT_RULES.md) and
are mandatory for everyone. Summary: every change is pushed immediately; releases are
**Prerelease**, the owner tests on a real server, and only after approval does a version become
**Stable**. No fake/demo features are built — everything is built from the root.

**Language policy:** all developer-facing content (docs, comments, CI, Dockerfiles, scripts,
commits, release notes) is written in **English**. The product's end-user interface (`app/`
pages/layouts, user-facing API messages, SMS template) stays **Persian / RTL**. See sections 8-9 of
`PROJECT_RULES.md`.

## Project layout

```
app/                 Next.js App Router — pages (Persian RTL) + API route handlers
  api/auth/...       OTP request/verify, username/password login, refresh, logout
  api/users/         user management (RBAC-guarded)
  api/health/        liveness probe
lib/                 shared server code (prisma, jwt, auth, sms, plugnmeet, crypto, audit)
prisma/              schema, migrations, idempotent seed
```

## Server installation (install bundle)

Prerequisite: Linux with **Docker** and **Docker Compose**.

```bash
# 1) Download the install bundle (from this repo's Releases, or clone it)
git clone https://github.com/MASolutionExpert/PlugLMS.git
cd PlugLMS

# 2) Run the installer (it generates a .env with random secrets)
bash deploy/install.sh
```

The install script: checks prerequisites → generates `.env` with random secrets → builds and starts
the containers (PostgreSQL + the Next.js app) → applies migrations, seeds the super admin and starts
the server → prints the URL and login credentials.

- App: `http://SERVER_IP:8080`
- Health endpoint: `http://SERVER_IP:8080/api/health`
- The super admin password is in `.env` (`SUPER_ADMIN_PASSWORD`) — change it after the first login.

## Local development

```bash
npm install
cp .env.example .env        # set the values
npx prisma migrate deploy   # apply migrations
npm run db:seed             # roles + super admin
npm run dev                 # http://localhost:3000
npm test                    # unit tests
```

For any database schema change, read the [`database-migrations`](.github/skills/database-migrations.md)
skill first.

## PlugNmeet connection (super admin)

In the super admin panel → Settings → the "Webinar (PlugNmeet)" tab, enter the server URL,
`API Key` and `API Secret`, then click "Save and connection-test". The connection follows the
official docs using the `API-KEY` and `HASH-SIGNATURE` headers (HMAC-SHA256 of the body with the
Secret).

## License

MIT
