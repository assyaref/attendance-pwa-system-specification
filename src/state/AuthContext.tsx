import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getApi } from "@/api";
import { PERMISSIONS, hasPermission } from "@/lib/engine";
import type { Employee, PublicUser } from "@/lib/types";

interface AuthState {
  user: PublicUser | null;
  employee: Employee | null;
  loading: boolean;
  ready: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  can: (permission: string, resourceProject?: string) => boolean;
  backendMode: string;
  backendReason: string;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const info = useMemo(() => getApi(), []);
  const api = info.adapter;

  const refresh = useCallback(async () => {
    try {
      const me = await api.me();
      setUser(me.user);
      setEmployee(me.employee);
    } catch {
      setUser(null);
      setEmployee(null);
    }
  }, [api]);

  useEffect(() => {
    (async () => {
      await refresh();
      setReady(true);
    })();
  }, [refresh]);

  const login = useCallback(
    async (username: string, password: string) => {
      setLoading(true);
      try {
        const res = await api.login(username, password);
        setUser(res.user);
        setEmployee(res.employee);
      } finally {
        setLoading(false);
      }
    },
    [api]
  );

  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
    setEmployee(null);
  }, [api]);

  const can = useCallback(
    (permission: string, resourceProject?: string) => {
      if (!user) return false;
      if (user.role === "SUPER_ADMIN") return true;
      if (PERMISSIONS[user.role]?.includes(permission)) {
        // project managers are scoped to their own projects
        if (user.role === "PROJECT_MANAGER" && resourceProject) return true; // server re-validates scope
        return true;
      }
      return hasPermission(user.role, permission);
    },
    [user]
  );

  const value: AuthState = {
    user,
    employee,
    loading,
    ready,
    login,
    logout,
    refresh,
    can,
    backendMode: info.mode,
    backendReason: info.reason,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth harus dipakai di dalam AuthProvider");
  return ctx;
}
