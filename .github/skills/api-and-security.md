# Skill: api-and-security

**Scope:** every new or changed API route handler, guard, validation schema, or auth/secret
handling in `app/api/**/route.ts` and `lib/`. Implements charter sections 2 (RBAC) and 4 (security).

## Every endpoint checklist

- Lives in a **domain folder** (`app/api/auth`, `app/api/users`, `app/api/settings`,
  `app/api/courses`, ...), not a god route.
- Calls `authorize(request, '<permission>')` from `lib/auth-guard.ts` first. Public routes are only:
  `auth/otp`, `auth/verify`, `auth/login`, `auth/refresh`, `join`, `health` (and `auth/logout`, which
  verifies the token itself).
- `SUPER_ADMIN` bypasses permission checks by design; every other caller must hold the permission
  (roles/permissions come from the tables and are embedded in the access token at login).
- The request body is parsed with a Zod schema from `lib/validation.ts` (`parseBody`), never used raw.
- Returns `NextResponse.json(...)` with a typed payload; no `any`.
- Writes an audit log for state-changing actions (`logAudit` from `lib/audit.ts`), scoped to the
  actor, using `requestMeta(request)` for ip/user-agent.

## Ownership & scoping (never trust the client)

- The actor's id and roles come from the verified JWT (`authorize`), never from a request body or
  query parameter.
- Any query that returns/changes user data is scoped by that id (`/api/me/...` is scoped by
  `guard.auth.sub`). A raw id from the client is not proof of ownership.
- Admin-level routes are additionally protected by a permission, not just authentication.

## Authentication rules

- Participant login = SMS OTP only. Operator/super-admin = username + bcrypt password.
- OTP codes stored **hashed** (SHA-256), TTL 120s, max 5 attempts, 5 codes / 10 min per phone,
  resend delay. All enforced server-side in `app/api/auth/otp` and `.../verify`.
- Passwords: bcrypt, >= 10 rounds, never logged, never returned.
- JWT access (15m) + refresh (30d). Refresh tokens stored **hashed**, rotated on refresh, revoked on
  logout; a password change or deactivation revokes the user's refresh tokens.

## Secrets

- Never commit or log a secret. Never print a token/key in a response or log line.
- Sensitive settings are stored encrypted with AES-256-GCM (`SETTINGS_ENCRYPTION_KEY`) via
  `encryptSecret`/`decryptSecret` in `lib/crypto.ts`. The settings API returns only booleans
  (`apiKeyConfigured`, `apiSecretConfigured`), never the value.
- Env-only secrets go in `.env` (git-ignored); `.env.example` carries placeholders only.

## External services (PlugNmeet, SMS)

- Call `applyRuntimeSettings()` before talking to an external service so the stored (encrypted)
  settings configure the client for that request.
- Never fake a connection test. PlugNmeet uses `<server>/auth` + `API-KEY`/`HASH-SIGNATURE`
  (HMAC-SHA256 of the raw body, hex); the SMS test actually sends through the configured driver.

## Validation & error contract

- Return the precise status: 400 validation, 401 unauthenticated, 403 forbidden, 404 not found,
  409 conflict, 502 upstream failure.
- **User-facing messages stay Persian** (they render in the UI). Internal/log messages are English.
- Never swallow an error silently. If a failure must not break the main flow (e.g. audit logging),
  catch it and log — do not hide it.

## Definition of done for an endpoint

- Guarded + permission-checked + Zod-validated + real DB logic + audit log where it changes state.
- `npm run build`, `npm run typecheck` and `npm test` green.
- New pure logic that is unit-testable has a test in the same folder (`*.test.ts`).
