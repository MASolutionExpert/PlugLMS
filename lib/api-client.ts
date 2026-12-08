import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { AUTH_ERROR_CODES } from './auth-codes';
import { clearSession, getAccessToken, getRefreshToken, saveSession, type Session } from './session';

type RetriableConfig = InternalAxiosRequestConfig & { _retry?: boolean };

export const api = axios.create({ baseURL: '' });

api.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/** The machine-readable code of a failed response, when the server sent one. */
export function responseErrorCode(error: unknown): string | null {
  const data = (error as AxiosError<{ code?: string }>)?.response?.data;
  return typeof data?.code === 'string' ? data.code : null;
}

/**
 * The outcome of a refresh attempt.
 *
 * - refreshed: a new token pair was issued.
 * - rejected: the server answered and refused the refresh token; the session is dead.
 * - unavailable: the request never reached the server; the session may still be valid.
 */
export type RefreshOutcome =
  | { status: 'refreshed'; accessToken: string }
  | { status: 'rejected' }
  | { status: 'unavailable' };

let refreshInFlight: Promise<RefreshOutcome> | null = null;

/** Rotate the token pair once per burst of 401s; concurrent callers share the same request. */
async function refreshAccessToken(): Promise<RefreshOutcome> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return { status: 'rejected' };
  if (!refreshInFlight) {
    const attempt: Promise<RefreshOutcome> = axios
      .post<Session>('/api/auth/refresh', { refreshToken })
      .then((res): RefreshOutcome => {
        saveSession(res.data);
        return { status: 'refreshed', accessToken: res.data.accessToken };
      })
      .catch((error: unknown): RefreshOutcome => {
        // The server answered: it refuses this session, so it must be cleared.
        if (axios.isAxiosError(error) && error.response) return { status: 'rejected' };
        // The network failed: the session may still be valid, so it is kept.
        return { status: 'unavailable' };
      })
      .finally(() => {
        refreshInFlight = null;
      });
    refreshInFlight = attempt;
    return attempt;
  }
  return refreshInFlight;
}

/** Send the user back to the login page after the server refused the session. */
function redirectToLogin(): void {
  if (typeof window !== 'undefined') window.location.href = '/';
}

api.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const config = error.config as RetriableConfig | undefined;
    const url = config?.url ?? '';
    const isAuthCall = url.startsWith('/api/auth/');
    if (error.response?.status === 401 && config && !config._retry && !isAuthCall) {
      config._retry = true;
      const code = responseErrorCode(error);

      // Only an expired access token can be rotated with the refresh token.
      if (code === AUTH_ERROR_CODES.TOKEN_EXPIRED) {
        const outcome = await refreshAccessToken();
        if (outcome.status === 'refreshed') {
          config.headers.Authorization = `Bearer ${outcome.accessToken}`;
          return api.request(config);
        }
        if (outcome.status === 'rejected') {
          clearSession();
          redirectToLogin();
        }
        // The network failed: the session is kept, and the request fails as it is.
        return Promise.reject(error);
      }

      // Any other 401 is an explicit refusal of the session: it is cleared.
      clearSession();
      redirectToLogin();
    }
    return Promise.reject(error);
  },
);
