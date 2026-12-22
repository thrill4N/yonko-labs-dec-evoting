import { useCallback, useEffect, useState } from 'react';

export type AppPath =
  | '/'
  | '/voter/login'
  | '/voter/register-account'
  | '/terminal/setup'
  | '/vote/check-in'
  | '/vote/registration-status'
  | '/vote/registration-failed'
  | '/vote/ballot'
  | '/vote/confirm'
  | '/vote/success'
  | '/vote/failed'
  | '/analyst/login'
  | '/analyst/dashboard'
  | '/analyst/provinces'
  | '/analyst/audit';

const KNOWN_PATHS = new Set<string>([
  '/',
  '/voter/login',
  '/voter/register-account',
  '/terminal/setup',
  '/vote/check-in',
  '/vote/registration-status',
  '/vote/registration-failed',
  '/vote/ballot',
  '/vote/confirm',
  '/vote/success',
  '/vote/failed',
  '/analyst/login',
  '/analyst/dashboard',
  '/analyst/provinces',
  '/analyst/audit',
]);

export function normalizePath(pathname: string): AppPath {
  const trimmed = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (KNOWN_PATHS.has(trimmed)) {
    return trimmed as AppPath;
  }
  return '/';
}

export function isVoterPath(path: AppPath): boolean {
  return (
    path === '/voter/login' ||
    path === '/voter/register-account' ||
    path === '/terminal/setup' ||
    path.startsWith('/vote/')
  );
}

export function isAnalystPath(path: AppPath): boolean {
  return path.startsWith('/analyst/');
}

export function useRouter() {
  const [path, setPath] = useState<AppPath>(() => normalizePath(window.location.pathname));

  useEffect(() => {
    const onPopState = () => {
      setPath(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((next: AppPath, options?: { replace?: boolean }) => {
    const current = normalizePath(window.location.pathname);
    if (current !== next) {
      if (options?.replace) {
        window.history.replaceState(null, '', next);
      } else {
        window.history.pushState(null, '', next);
      }
    }
    setPath(next);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return { path, navigate };
}
