import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api } from './api/client';
import type { Analyst } from './types';

interface AuthState {
  analyst: Analyst | null;
  checking: boolean;
  setAnalyst: (a: Analyst | null) => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [analyst, setAnalyst] = useState<Analyst | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    api
      .me()
      .then(setAnalyst)
      .catch(() => setAnalyst(null))
      .finally(() => setChecking(false));
  }, []);

  const signOut = useCallback(async () => {
    await api.logout().catch(() => undefined);
    setAnalyst(null);
  }, []);

  return <AuthContext.Provider value={{ analyst, checking, setAnalyst, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** Sends anyone who isn't signed in to /login (FR-3.1). */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { analyst, checking } = useAuth();
  const location = useLocation();
  if (checking) return <p className="loading">Checking your session…</p>;
  if (!analyst) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}
