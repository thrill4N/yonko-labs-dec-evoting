import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { ElectionState } from '../types';

/** The election-wide status, checked every 5 s (and at once on a change from another tab in demo mode). */
export function useElection() {
  const [election, setElection] = useState<ElectionState | null>(null);

  const refresh = useCallback(() => {
    api.electionStatus().then(setElection).catch(() => undefined);
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 5000);
    window.addEventListener('storage', refresh);
    return () => {
      clearInterval(t);
      window.removeEventListener('storage', refresh);
    };
  }, [refresh]);

  return { election, setElection, refresh };
}
