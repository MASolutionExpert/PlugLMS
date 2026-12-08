# Skill: frontend-rtl

**Scope:** every change under `app/` pages and `components/`. Next.js App Router + React 19 + Ant
Design 5, fully **Persian / RTL**. Implements charter section 9 (the product UI language).

## This is the Persian zone

The UI is the one place Persian is required. All visible text is Persian:
page titles, table headers, buttons, form labels, placeholders, `Empty`/`Alert` text, modal
`okText`/`cancelText`, pagination `showTotal`, and toast `message.*` strings.

- `app/layout.tsx` keeps `<html lang="fa" dir="rtl">`.
- `ConfigProvider` uses the Persian AntD locale (`fa_IR`) and `direction="rtl"`.
- Numbers where user-facing may render with a Persian locale.

## API-facing rules

- Use the shared axios instance `api` from `lib/api-client.ts` (attaches the access token and
  refreshes once on 401). Do not create ad-hoc `axios` calls in components.
- Session data lives in `lib/session.ts` (`saveSession`/`getSession`/`can`); never render a token.
- Never fake data in the UI: bind to the real endpoint. A deferred feature says "built in phase X"
  via an `Empty`/`Alert`, never a misleading mock.
- Every client page that needs a session checks it in `useEffect` and redirects to `/` when absent.

## Component conventions

- Functional components + hooks only; server components stay thin (the page renders the client
  panel).
- Permissions gate actions via `can('<perm>')` from `lib/session.ts`; hide controls the actor cannot
  use (matching the server-side `authorize`).
- Directionality: use `dir="ltr"` on inputs that hold Latin content (phone numbers, URLs, keys,
  join links) so they stay readable inside the RTL layout.

## Definition of done for a page/feature

- Wired to the real API; loading/error states handled (toast on failure); permission-gated actions.
- Persian/RTL rendering correct; `npm run build` green.
