import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { ElectionState } from '../types';

const POLL_MS = 5000;

/**
 * Keeps this station in step with the election-wide switch. It checks every
 * 5 seconds; in demo mode it also reacts at once when the dashboard, open in
 * another tab, changes the status.
 */
export function useElection() {
  const [election, setElection] = useState<ElectionState | null>(null);

  const refresh = useCallback(() => {
    api.electionStatus().then(setElection).catch(() => undefined);
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, POLL_MS);
    window.addEventListener('storage', refresh);
    return () => {
      clearInterval(t);
      window.removeEventListener('storage', refresh);
    };
  }, [refresh]);

  return { election, refresh };
}
