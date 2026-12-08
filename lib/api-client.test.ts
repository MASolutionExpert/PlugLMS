/**
 * Client refresh flow: the browser rotates the token pair only when the server says the
 * access token expired, and it clears the session only when the server refuses it.
 * A network failure must never destroy a session that may still be valid.
 */

import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { api, responseErrorCode } from './api-client';
import { getSession, saveSession, type Session } from './session';

const session: Session = {
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
  user: { id: 1, fullName: 'Reza', phone: '09120000000', roles: ['ADMIN'], permissions: [] },
};

interface FakeWindow {
  location: { href: string };
  localStorage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
}

function installFakeWindow(): FakeWindow {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (key: string): string | null => store.get(key) ?? null,
    setItem: (key: string, value: string): void => {
      store.set(key, value);
    },
    removeItem: (key: string): void => {
      store.delete(key);
    },
  };
  const fake: FakeWindow = {
    location: { href: '' },
    localStorage,
  };
  const globals = globalThis as { window?: unknown; localStorage?: unknown };
  globals.window = fake;
  globals.localStorage = localStorage;
  return fake;
}

function unauthorized(config: InternalAxiosRequestConfig, code: string): AxiosError {
  return new AxiosError('Request failed with status code 401', 'ERR_BAD_REQUEST', config, null, {
    data: { error: 'احراز هویت لازم است', code },
    status: 401,
    statusText: 'Unauthorized',
    headers: {},
    config,
  });
}

function authorizationOf(config: InternalAxiosRequestConfig): string | undefined {
  const value = config.headers?.Authorization;
  return typeof value === 'string' ? value : undefined;
}

describe('api client refresh flow', () => {
  let fakeWindow: FakeWindow;
  let postSpy: jest.SpyInstance;

  beforeEach(() => {
    fakeWindow = installFakeWindow();
    saveSession(session);
    postSpy = jest.spyOn(axios, 'post');
  });

  afterEach(() => {
    postSpy.mockRestore();
    const globals = globalThis as { window?: unknown; localStorage?: unknown };
    delete globals.window;
    delete globals.localStorage;
  });

  it('refreshes the token pair and retries the request when the access token expired', async () => {
    postSpy.mockResolvedValue({ data: { ...session, accessToken: 'fresh-access' } } as never);
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      if (config.url !== '/api/courses') throw new Error(`unexpected request: ${config.url}`);
      if (authorizationOf(config) === 'Bearer fresh-access') {
        return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config };
      }
      throw unauthorized(config, 'TOKEN_EXPIRED');
    };

    const response = await api.get('/api/courses');

    expect(response.data).toEqual({ ok: true });
    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(postSpy).toHaveBeenCalledWith('/api/auth/refresh', { refreshToken: 'refresh-token' });
    expect(getSession()?.accessToken).toBe('fresh-access');
    expect(fakeWindow.location.href).toBe('');
  });

  it('clears the session and returns to the login page when the server refuses the session', async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      throw unauthorized(config, 'UNAUTHORIZED');
    };

    await expect(api.get('/api/courses')).rejects.toBeTruthy();

    expect(postSpy).not.toHaveBeenCalled();
    expect(getSession()).toBeNull();
    expect(fakeWindow.location.href).toBe('/');
  });

  it('keeps the session when the refresh request never reached the server', async () => {
    postSpy.mockRejectedValue(new AxiosError('Network Error', 'ERR_NETWORK'));
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      throw unauthorized(config, 'TOKEN_EXPIRED');
    };

    await expect(api.get('/api/courses')).rejects.toBeTruthy();

    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(getSession()).not.toBeNull();
    expect(fakeWindow.location.href).toBe('');
  });

  it('reads the machine-readable code of a failed response', () => {
    const error = unauthorized({ headers: {} } as InternalAxiosRequestConfig, 'TOKEN_EXPIRED');
    expect(responseErrorCode(error)).toBe('TOKEN_EXPIRED');
    expect(responseErrorCode(new Error('no response'))).toBeNull();
  });
});
