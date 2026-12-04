# Skill: phase-delivery

**Scope:** how work is structured, committed, tested and released in this repo. Implements charter
sections 1, 5 and 6. (Section 7 of the charter is the DB/migration-specific rule set.)

## Modular feature recipe (charter: fully modular)

Each feature = one back-end domain module + its front-end surface.

- Back-end: `apps/server/src/<domain>/` with `*.module.ts`, `*.controller.ts`, `*.service.ts`,
  `dto/*.dto.ts`, and `*.spec.ts` where logic is testable. Register the module in `app.module.ts`.
- Front-end: a page under `apps/web/src/pages/` + a route + a menu entry in the matching layout.
- Shared types/enums go in `packages/shared` and are re-exported from its `src/index.ts`.

## Build the back-end first (golden rule: nothing fake)

- Do **not** write UI that fakes data. Build the real API against real tables, then connect real UI.
- A deferred part states plainly in the UI "built in phase X" — no misleading placeholder, no dead
  button, no demo empty table.

## Commit & push cadence

- Commit early and often; every push to `main` runs CI.
- Commit messages: **English**, imperative, concise (e.g. `Add course room provisioning`).
- Keep working tree green before you push (`npm run build` + `npm run test`).

## Release workflow (no exceptions)

1. Bump the version (SemVer). Feature work → Minor with a Prerelease suffix
   (e.g. `v0.2.0-alpha.1`).
2. Publish a GitHub **Prerelease** with English release notes: what was built, what to test, how to
   install/upgrade.
3. The release tag triggers `release.yml`, which builds and pushes the `server` and `web` images to
   GHCR.
4. Owner installs/tests on the real server and approves.
5. Only then the same version is marked **Stable/Latest**.

## Definition of done (whole feature)

- Real back-end logic; DB designed via migration; Guard + permission on routes; Persian UI wired to
  the real API; build + typecheck + tests green; shipped as a Prerelease.

## Language policy reminder

Developer-facing text (comments, docs, CI, scripts, commits, release notes) is **English**. The
product UI (`apps/web` pages/layouts, user-facing API messages, SMS template) is **Persian RTL**.
