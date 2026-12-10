# CLAUDE.md — PlugLMS

This repository follows `AGENTS.md` and `PROJECT_RULES.md`. Before any work, read `PROJECT_RULES.md`
(the official project charter) and `AGENTS.md` and comply with them: every change ships as its own new
Prerelease (no batched releases) → owner tests on a real server → approval → Stable release.
Database is PostgreSQL; the application is a
single Next.js monolith (App Router pages in `app/`, route handlers in `app/api/`, shared server
code in `lib/`, Prisma in `prisma/`); RBAC is table-driven from the root and every endpoint is
guarded by a permission; requests are validated with Zod; demo/fake code is forbidden; committing
secrets is forbidden.

Language policy: developer-facing content (docs, comments, CI, Dockerfiles, scripts, commits,
changelog entries) is written in **English**. The product's end-user UI (`app/` pages/layouts,
`components/`, user-facing API messages, SMS template) stays **Persian / RTL**. See sections 8-9 of
`PROJECT_RULES.md`.

For any database schema change, read and follow the `database-migrations` skill in
`.github/skills/` and the rules in section 7 of `PROJECT_RULES.md`.
