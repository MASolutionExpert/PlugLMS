/**
 * Machine-readable codes of the authentication failures.
 *
 * The browser client decides what to do with a 401 from these codes alone: an expired
 * access token can be rotated with the refresh token, while a session the server refuses
 * must be cleared. They are shared by the API routes and the browser client, so they live
 * in a module without any server-only import.
 */
export const AUTH_ERROR_CODES = {
  /** The access token is expired: the client may rotate it with the refresh token. */
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  /** The session is not valid at all (missing, malformed or revoked): it must be cleared. */
  UNAUTHORIZED: 'UNAUTHORIZED',
  /** The account behind the token is not active anymore: the session must be cleared. */
  ACCOUNT_INACTIVE: 'ACCOUNT_INACTIVE',
} as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES];
