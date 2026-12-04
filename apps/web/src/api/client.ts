import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

export const api = axios.create({ baseURL: '/api/v1' });

/** توکن‌ها در حافظه (access) و localStorage (refresh برای reload) */
let accessToken: string | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
  if (token) localStorage.setItem('pluglms_access', token);
  else localStorage.removeItem('pluglms_access');
}

export function getAccessToken() {
  return accessToken;
}

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  return config;
});

/** در 401 تلاش برای تازه‌سازی توکن با صف درخواست‌ها */
let refreshing: Promise<string | null> | null = null;

api.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const original = error.config as InternalAxiosRequestConfig & { _retry?: boolean };
    if (error.response?.status === 401 && !original._retry && !original.url?.includes('/auth/')) {
      original._retry = true;
      const refreshToken = localStorage.getItem('pluglms_refresh');
      if (refreshToken) {
        refreshing = refreshing ?? refreshAccessToken(refreshToken);
        const newToken = await refreshing;
        refreshing = null;
        if (newToken) {
          setAccessToken(newToken);
          original.headers.Authorization = `Bearer ${newToken}`;
          return api(original);
        }
      }
      setAccessToken(null);
      localStorage.removeItem('pluglms_refresh');
    }
    return Promise.reject(error);
  },
);

async function refreshAccessToken(refreshToken: string): Promise<string | null> {
  try {
    const { data } = await axios.post('/api/v1/auth/refresh', { refreshToken });
    localStorage.setItem('pluglms_refresh', data.refreshToken);
    return data.accessToken;
  } catch {
    return null;
  }
}
