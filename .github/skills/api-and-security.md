# Skill: api-and-security

**Scope:** every new or changed NestJS endpoint, DTO, guard, or auth/secret handling in
`apps/server`. Implements charter sections 2 (RBAC) and 4 (security).

## Every endpoint checklist

- Lives in a **domain module** (`auth`, `users`, `settings`, `courses`, ...), not a god-controller.
- Is covered by `JwtAuthGuard` (or is an explicitly public route: `auth/otp/*`, `auth/login`,
  `auth/refresh`, `health`).
- Declares the permission(s) it needs with `@RequirePermissions(...)` → enforced by `RolesGuard`.
  `SUPER_ADMIN` bypasses all permission checks by design.
- Input is a DTO validated by `class-validator`; the global `ValidationPipe` uses `whitelist`,
  `forbidNonWhitelisted`, and `transform`.
- Returns a typed value; no `any`, no untyped passthrough of client data.
- Writes an audit log for state-changing actions (`AuditService.log`), scoped to the actor.

## Ownership & scoping (never trust the client)

- The actor's id and role come from the JWT payload (`@CurrentUser()`), never from a request body.
- Any query that returns/changes user data is scoped by that id/role. A raw id from the client is
  not proof of ownership.
- Admin-level routes are additionally protected by a permission, not just authentication.

## Authentication rules

- Participant login = SMS OTP only. Operator/super-admin = username + bcrypt password.
- OTP codes stored **hashed** (SHA-256), TTL 120s, max 5 attempts, 5 codes / 10 min per phone,
  resend delay. All enforced server-side in `AuthService`.
- Passwords: bcrypt, >= 10 rounds, never logged, never returned.
- JWT access (15m) + refresh (30d). Refresh tokens stored **hashed** and rotatable/revocable;
  logout revokes.

## Secrets

- Never commit or log a secret. Never print a token/key in a response or log line.
- Sensitive settings are stored encrypted with AES-256-GCM (`SETTINGS_ENCRYPTION_KEY`) via
  `encryptSecret`/`decryptSecret`, and are masked (`••••`) in list responses.
- Env-only secrets go in `.env` (git-ignored); `.env.example` carries placeholders only.

## Validation & error contract

- Throw the precise Nest exception (`BadRequestException`, `NotFoundException`,
  `ConflictException`, `UnauthorizedException`, `ForbiddenException`).
- **User-facing messages stay Persian** (they render in the UI). Internal/log messages are English.
- Never swallow an error silently. If a failure must not break the main flow (e.g. audit logging),
  catch it and log — do not hide it.

## Definition of done for an endpoint

- Guarded + permission-checked + validated DTO + real DB logic + audit log where it changes state.
- Build, typecheck, and existing unit tests green.
- New logic that is unit-testable has a spec in the same folder (`*.spec.ts`).
