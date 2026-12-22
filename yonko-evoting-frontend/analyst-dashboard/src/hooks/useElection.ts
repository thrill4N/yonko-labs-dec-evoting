import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { ElectionState } from '../types';

/** The election-wide status. Updates the moment voting opens or closes (live), with a 5 s check as backup. */
export function useElection() {
  const [election, setElection] = useState<ElectionState | null>(null);

  const refresh = useCallback(() => {
    api.electionStatus().then(setElection).catch(() => undefined);
  }, []);

  useEffect(() => {
    refresh();
    const stop = api.subscribe({ election: setElection });
    const t = setInterval(refresh, 5000);
    window.addEventListener('storage', refresh);
    return () => {
      stop();
      clearInterval(t);
      window.removeEventListener('storage', refresh);
    };
  }, [refresh]);

  return { election, setElection, refresh };
}
