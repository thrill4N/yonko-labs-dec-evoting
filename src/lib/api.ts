import {
  ApiClientError,
  type AuditResponse,
  type ChainVerificationResult,
  type CheckpointResult,
  type ElectionLifecycleState,
  type HealthStatus,
  type PartyCode,
  type ProvinceCode,
  type ResultsSnapshot,
  type SrdAnalystSession,
} from '../types';

const REQUEST_TIMEOUT_MS = 10_000;

function readCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('dec_csrf='));
  if (!match) return null;
  return decodeURIComponent(match.slice('dec_csrf='.length));
}

async function requestJson<T>(
  path: string,
  options: RequestInit & { token?: string | null; csrf?: boolean } = {}
): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  if (options.csrf && !options.token) {
    const csrfToken = readCsrfCookie();
    if (csrfToken) {
      headers.set('X-CSRF-Token', csrfToken);
    }
  }

  try {
    const response = await fetch(path, {
      ...options,
      headers,
      signal: controller.signal,
      credentials: 'same-origin',
    });

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const body = isJson ? await response.json() : null;

    if (!response.ok) {
      const apiErr = (body as { error?: { code?: string; message?: string; missingKeys?: string[] } })
        ?.error;
      throw new ApiClientError(
        response.status,
        apiErr?.code || `HTTP_${response.status}`,
        apiErr?.message || 'The server could not complete your request. Please try again.',
        apiErr?.missingKeys || []
      );
    }

    return body as T;
  } catch (err) {
    if (err instanceof ApiClientError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiClientError(
        408,
        'REQUEST_TIMEOUT',
        'The request timed out after 10 seconds. Check your connection and try again.'
      );
    }
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Unable to reach the voting server. Check your connection and retry.'
    );
  } finally {
    window.clearTimeout(timeout);
  }
}

export function getHealth(): Promise<HealthStatus> {
  return requestJson<HealthStatus>('/api/health');
}

export function setupTerminal(
  province: ProvinceCode,
  pin: string
): Promise<{
  terminalToken: string;
  province: { code: ProvinceCode; name: string };
  expiresInSeconds: number;
}> {
  return requestJson('/api/terminal/setup', {
    method: 'POST',
    body: JSON.stringify({ province, pin }),
  });
}

export function checkInVoter(
  terminalToken: string,
  idNumber: string
): Promise<{
  eligible: boolean;
  ballotToken: string;
  province: { code: ProvinceCode; name: string };
  expiresInSeconds: number;
}> {
  return requestJson('/api/checkin', {
    method: 'POST',
    token: terminalToken,
    body: JSON.stringify({ idNumber }),
  });
}

export function castBallot(
  terminalToken: string,
  ballotToken: string,
  party: PartyCode
): Promise<{ status: 'recorded' | 'already_recorded'; recorded: boolean }> {
  return requestJson('/api/ballots', {
    method: 'POST',
    token: terminalToken,
    body: JSON.stringify({ ballotToken, party }),
  });
}

export function logLostToken(terminalToken: string): Promise<{ logged: boolean }> {
  return requestJson('/api/audit/lost-token', {
    method: 'POST',
    token: terminalToken,
  });
}

export function loginAnalystSrd(
  analystId: string,
  password: string
): Promise<{ analyst: { id: string; name: string; surname: string; authMethod: 'srd' } }> {
  return requestJson('/api/analyst/login', {
    method: 'POST',
    body: JSON.stringify({ analystId, password }),
  });
}

export function getCurrentAnalystSrd(): Promise<{ analyst: SrdAnalystSession }> {
  return requestJson('/api/analyst/me');
}

export function logoutAnalystSrd(): Promise<{ signedOut: boolean }> {
  return requestJson('/api/analyst/logout', {
    method: 'POST',
    csrf: true,
  });
}

export function fetchElectionState(
  firebaseIdToken?: string | null
): Promise<ElectionLifecycleState> {
  return requestJson('/api/election/status', {
    token: firebaseIdToken || null,
  });
}

export function openElection(
  firebaseIdToken?: string | null
): Promise<ElectionLifecycleState> {
  return requestJson('/api/election/open', {
    method: 'POST',
    token: firebaseIdToken || null,
    csrf: true,
  });
}

export function closeElection(
  firebaseIdToken?: string | null
): Promise<ElectionLifecycleState> {
  return requestJson('/api/election/close', {
    method: 'POST',
    token: firebaseIdToken || null,
    csrf: true,
  });
}

export function fetchResults(firebaseIdToken?: string | null): Promise<ResultsSnapshot> {
  return requestJson('/api/results', {
    token: firebaseIdToken || null,
  });
}

export function fetchAudit(firebaseIdToken?: string | null): Promise<AuditResponse> {
  return requestJson('/api/audit', {
    token: firebaseIdToken || null,
  });
}

export function verifyAuditChain(
  firebaseIdToken?: string | null
): Promise<ChainVerificationResult> {
  return requestJson('/api/audit/verify', {
    method: 'POST',
    token: firebaseIdToken || null,
    csrf: true,
  });
}

export function recordBallotCheckpoint(
  firebaseIdToken?: string | null
): Promise<CheckpointResult> {
  return requestJson('/api/audit/checkpoint', {
    method: 'POST',
    token: firebaseIdToken || null,
    csrf: true,
  });
}

export function subscribeResultsStream(
  firebaseIdToken: string | null,
  onSnapshot: (snapshot: ResultsSnapshot) => void,
  onError: (err: ApiClientError) => void
): () => void {
  const controller = new AbortController();

  (async () => {
    try {
      const headers: Record<string, string> = {
        Accept: 'text/event-stream',
      };
      if (firebaseIdToken) {
        headers.Authorization = `Bearer ${firebaseIdToken}`;
      }

      const response = await fetch('/api/results/stream', {
        headers,
        credentials: 'same-origin',
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        let code = `HTTP_${response.status}`;
        let message = 'Live stream unavailable.';
        let missingKeys: string[] = [];
        try {
          const data = (await response.json()) as {
            error?: { code?: string; message?: string; missingKeys?: string[] };
          };
          code = data.error?.code || code;
          message = data.error?.message || message;
          missingKeys = data.error?.missingKeys || [];
        } catch {
          // ignore non-JSON body
        }
        onError(new ApiClientError(response.status, code, message, missingKeys));
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';

        for (const frame of frames) {
          const dataLines = frame
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim());
          if (dataLines.length === 0) continue;
          try {
            const parsed = JSON.parse(dataLines.join('\n')) as ResultsSnapshot;
            onSnapshot(parsed);
          } catch {
            // Skip malformed frame
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      onError(new ApiClientError(0, 'STREAM_INTERRUPTED', 'Live update stream disconnected.'));
    }
  })();

  return () => controller.abort();
}
