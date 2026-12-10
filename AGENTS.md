# AGENTS.md — PlugLMS

Every agent working on this repository must:

1. **Before any change**, read `PROJECT_RULES.md` in full; that file is the official project
   charter and compliance with it is mandatory.
2. The most important rules, summarized:
   - Every change is committed and pushed to `main` immediately and **shipped as its own new
     Prerelease** (never as a bare commit only), so the owner can apply it on the server; releases
     become **Stable** only after the owner approves and tests on a real server.
   - Database is **PostgreSQL only**. The project is a **single Next.js monolith**: pages under
     `app/`, API route handlers under `app/api/**/route.ts`, shared server code in `lib/`, Prisma
     schema in `prisma/`. There is no separate server and no workspace/packages split.
   - **RBAC is table-driven from the root**; no endpoint is served without `authorize(...)` from
     `lib/auth-guard.ts` and a permission. Requests are validated with Zod (`lib/validation.ts`).
   - **No demo/fake/mock code**; every feature is built from the root in the back-end first.
   - **No secret is ever written** into code, files, logs, or chat.
   - **Database/ORM/migration rules in section 7 of the charter are critical** — see the dedicated
     skill `database-migrations` in `.github/skills/` and follow it for every schema change.
3. The current phase and the phase roadmap are in section 5 of `PROJECT_RULES.md`; do not move to
   the next phase without owner approval.
4. Before committing: `npm run build` and `npm run test` at the repository root must be green
   (`npm run typecheck` too when only types changed).
5. **Language policy:** all developer-facing content (docs, comments, CI, Dockerfiles, scripts,
   commits, changelog entries) is written in **English**. The only Persian in the repository is the
   product's user-facing UI (`app/` pages/layouts, `components/`, user-facing API messages, SMS
   template). See sections 8-9 of `PROJECT_RULES.md`.
