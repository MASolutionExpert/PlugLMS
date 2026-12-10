# Skill: phase-delivery

**Scope:** how work is structured, committed, tested and released in this repo. Implements charter
sections 1, 5 and 6. (Section 7 of the charter is the DB/migration-specific rule set.)

## Modular feature recipe (charter: fully modular)

Each feature = one back-end domain + its front-end surface, inside the same Next.js app.

- Back-end: `app/api/<domain>/route.ts` (+ nested routes) using `lib/` modules for logic and
  `lib/validation.ts` for Zod schemas. Tests live next to the pure logic (`lib/*.test.ts`).
- Front-end: a page under `app/` and/or a panel under `components/`, wired to the real endpoints with
  the shared axios instance (`lib/api-client.ts`).
- Shared types stay in `lib/shared.ts` (enums, permissions, JWT payload).

## Build the back-end first (golden rule: nothing fake)

- Do **not** write UI that fakes data. Build the real API against real tables, then connect real UI.
- A deferred part states plainly in the UI "built in phase X" — no misleading placeholder, no dead
  button, no demo empty table.

## Commit & push cadence

- Commit early and often; every push to `main` runs CI.
- Commit messages: **English**, imperative, concise (e.g. `Add course room provisioning`).
- Keep the working tree green before you push (`npm run build`, `npm run typecheck`, `npm test`).

## Release workflow (no exceptions)

1. Bump the version (SemVer). Feature work → Minor with a Prerelease suffix
   (e.g. `v0.2.0-alpha.1`).
2. **Every change — however small — ships as its own new Prerelease.** No batched releases: the
   owner applies each prerelease on the server as soon as it is published.
3. Publish a GitHub **Prerelease**; keep its body short and in English (what was built, what to
   test) and add a brief section to `CHANGELOG.md`. Standalone release-note files are not used.
4. The release tag triggers `release.yml`, which builds and pushes the single `pluglms` image to
   GHCR.
5. Owner installs/tests on the real server and approves.
6. Only then the same version is marked **Stable/Latest**.

## Definition of done (whole feature)

- Real back-end logic; DB designed via migration; permission-guarded routes; Persian UI wired to the
  real API; build + typecheck + tests green; shipped as a Prerelease.

## Language policy reminder

Developer-facing text (comments, docs, CI, scripts, commits, changelog entries) is **English**. The
product UI (`app/` pages/layouts, `components/`, user-facing API messages, SMS template) is
**Persian RTL**.
