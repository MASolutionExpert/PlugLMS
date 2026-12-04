# PlugLMS — Organizational Training Platform

An organizational learning management system (LMS) with [PlugNmeet](https://www.plugnmeet.org)
webinars, an exam builder, SMS OTP login, and full access control (RBAC).

- **Back-end:** NestJS + Prisma + PostgreSQL
- **Front-end:** React + Vite + Ant Design (Persian, RTL)
- **Monorepo:** TypeScript on both sides (`packages/shared` for shared types)
- **Webinar:** PlugNmeet engine (server-to-server connection via API-KEY + HMAC-SHA256)

## Project charter

Release, development and security rules are recorded in [`PROJECT_RULES.md`](PROJECT_RULES.md) and
are mandatory for everyone. Summary: every change is pushed immediately; releases are
**Prerelease**, the owner tests on a real server, and only after approval does a version become
**Stable**. No fake/demo features are built — everything is built from the root in the back-end.

**Language policy:** all developer-facing content (docs, comments, CI, Dockerfiles, scripts,
commits, release notes) is written in **English**. The product's end-user interface (`apps/web`
pages/layouts, user-facing API messages, SMS template) stays **Persian / RTL**. See sections 8-9 of
`PROJECT_RULES.md`.

## Engineering skills

Operational playbooks live in [`.github/skills/`](.github/skills/) and are followed for the work
they cover:

| Skill | Scope |
|---|---|
| [`database-migrations`](.github/skills/database-migrations.md) | Prisma schema changes, migration hygiene, destructive-change ladder, verification on clean PostgreSQL |
| [`api-and-security`](.github/skills/api-and-security.md) | Endpoint checklist, RBAC guards, validation, secrets, audit logging |
| [`phase-delivery`](.github/skills/phase-delivery.md) | Modular feature recipe, commit cadence, release workflow, Definition of Done |
| [`frontend-rtl`](.github/skills/frontend-rtl.md) | Persian/RTL UI, API client usage, permission gating |

## Phase roadmap

| Phase | Content | Status |
|---|---|---|
| 1 | Foundation: install, CI/CD, database, RBAC, OTP login, three panels, super-admin settings (SMS + PlugNmeet), PlugNmeet module | Published |
| 2 | Courses, phone input (single/comma/Excel), webinar room per course, participant dashboard | Next |
| 3 | Real exam builder and an exam tab on the course page | Pending |
| 4 | Attendance, scores, reports and Excel export | Pending |
| 5 | Cleanup, security, documentation, stable v1.0.0 | Pending |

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
the containers (PostgreSQL + API + Web) → applies migrations and seeds the super admin → prints the
URL and login credentials.

- Web: `http://SERVER_IP:8080`
- Back-end health endpoint: `http://SERVER_IP:8080/api/v1/health`
- The super admin password is in `.env` (`SUPER_ADMIN_PASSWORD`) — change it after the first login.

## Local development

```bash
npm install
cp .env.example .env        # set the values
npm run build && npm test
npm run db:deploy           # apply migrations
npm run db:seed             # roles + super admin
npm run dev:server          # back-end on 3000
npm run dev:web             # front-end on 5173 (proxies /api to 3000)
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
