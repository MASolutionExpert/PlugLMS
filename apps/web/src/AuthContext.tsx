import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, setAccessToken } from './api/client';

export interface AuthUser {
  id: number;
  fullName: string;
  phone: string;
  roles: string[];
  permissions: string[];
}

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  login: (data: {
    accessToken: string;
    refreshToken: string;
    user: AuthUser;
  }) => void;
  logout: () => Promise<void>;
  hasPermission: (p: string) => boolean;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // بازیابی نشست از refresh token ذخیره‌شده
    const refreshToken = localStorage.getItem('pluglms_refresh');
    if (!refreshToken) {
      setLoading(false);
      return;
    }
    api
      .post('/auth/refresh', { refreshToken })
      .then(({ data }) => {
        setAccessToken(data.accessToken);
        localStorage.setItem('pluglms_refresh', data.refreshToken);
        setUser(data.user);
      })
      .catch(() => {
        localStorage.removeItem('pluglms_refresh');
        setAccessToken(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback((data: { accessToken: string; refreshToken: string; user: AuthUser }) => {
    setAccessToken(data.accessToken);
    localStorage.setItem('pluglms_refresh', data.refreshToken);
    setUser(data.user);
  }, []);

  const logout = useCallback(async () => {
    const refreshToken = localStorage.getItem('pluglms_refresh');
    try {
      if (refreshToken) await api.post('/auth/logout', { refreshToken });
    } catch {
      // ignore
    }
    localStorage.removeItem('pluglms_refresh');
    setAccessToken(null);
    setUser(null);
  }, []);

  const hasPermission = useCallback(
    (p: string) => Boolean(user?.roles.includes('SUPER_ADMIN') || user?.permissions.includes(p)),
    [user],
  );

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, hasPermission }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
