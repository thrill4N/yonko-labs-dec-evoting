import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Results } from '../types';

/** Loads the totals once, then keeps them current over SSE (FR-4.2). */
export function useLiveResults() {
  const [results, setResults] = useState<Results | null>(null);
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .results()
      .then((r) => !cancelled && setResults(r))
      .catch(() => !cancelled && setError('Couldn’t load the results. Retrying…'));
    const stop = api.subscribe(
      (r) => {
        if (cancelled) return;
        setResults(r);
        setError(null);
      },
      (ok) => !cancelled && setLive(ok),
    );
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  return { results, live, error };
}
