# Skill: frontend-rtl

**Scope:** every change under `apps/web`. React 18 + Vite + Ant Design 5, fully **Persian / RTL**.
Implements charter section 9 (the product UI language).

## This is the Persian zone

The front-end is the one place Persian is required. All visible text is Persian:
page titles, table headers, buttons, form labels, placeholders, `Empty`/`Alert` text, modal
`okText`/`cancelText`, pagination `showTotal`, and toast `message.*` strings.

- `index.html` keeps `lang="fa" dir="rtl"`.
- `ConfigProvider` uses the Persian AntD locale and RTL direction (see `main.tsx`).
- Numbers/dates render with a Persian locale where user-facing (e.g. `toLocaleString('fa-IR')`).

## API-facing rules

- Use the shared axios instance `api` from `src/api/client.ts` (it attaches the access token and
  auto-refreshes on 401). Do not create ad-hoc `axios` calls in components.
- Never store or render a secret/token beyond what `client.ts` already manages.
- Never fake data in the UI: bind to the real endpoint. A deferred feature says "built in phase X"
  via an `Empty`/`Alert`, never a misleading mock.

## Component conventions

- Functional components + hooks only.
- Permissions gate actions via `useAuth().hasPermission('<perm>')`; hide/disable controls the actor
  cannot use (matching the server-side `RolesGuard`).
- Directionality: use `dir="ltr"` on inputs that hold Latin content (phone numbers, URLs, keys) so
  they stay readable inside the RTL layout.

## Definition of done for a page/feature

- Wired to the real API; loading/error states handled (toast on failure); permission-gated actions.
- Persian/RTL rendering correct; build (`npm run build:web`) green.
