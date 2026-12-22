import type {
  Analyst,
  AuditReport,
  CastResult,
  CheckInResult,
  ElectionState,
  FinalResults,
  LoginResult,
  PartyId,
  Province,
  Results,
  RejectionReason,
  TerminalSession,
} from '../domain';

/**
 * Everything the Analyst Dashboard asks of the backend (see README, "API
 * contract"). The session is an HttpOnly cookie set by the server, so this
 * code never sees or stores a token.
 */
export interface UnifiedApi {
  login(analystId: string, password: string): Promise<LoginResult>;
  logout(): Promise<void>;
  me(): Promise<Analyst | null>;
  results(): Promise<Results>;
  /** Calls onUpdate with fresh totals. Returns a function that stops listening. */
  subscribe(onUpdate: (r: Results) => void, onStatus: (live: boolean) => void): () => void;
  audit(): Promise<AuditReport>;
  verifyChain(): Promise<AuditReport>;
  electionStatus(): Promise<ElectionState>;
  /** Analysts only. Logged in the audit trail. */
  openElection(): Promise<ElectionState>;
  /** Analysts only. Final: voting cannot be reopened. Logged in the audit trail. */
  closeElection(): Promise<ElectionState>;
  setupTerminal(province: Province, pin: string): Promise<TerminalSession>;
  checkIn(session: TerminalSession, idNumber: string): Promise<CheckInResult>;
  castBallot(session: TerminalSession, ballotToken: string, party: PartyId): Promise<CastResult>;
  reportLostToken(session: TerminalSession): Promise<void>;
  finalResults(): Promise<FinalResults>;
}

const BASE = import.meta.env.VITE_API_BASE ?? '/api';
const CSRF_COOKIE_NAME = 'dec_csrf';

function readCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const prefix = `${CSRF_COOKIE_NAME}=`;
  const match = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return match ? decodeURIComponent(match.slice(prefix.length)) : null;
}

async function request<T>(path: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = readCsrfCookie();
    if (csrf && !headers.has('X-CSRF-Token')) {
      headers.set('X-CSRF-Token', csrf);
    }
  }
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

function errorMessage(data: unknown, fallback: string): string {
  if (
    data &&
    typeof data === 'object' &&
    'error' in data &&
    data.error &&
    typeof data.error === 'object' &&
    'message' in data.error &&
    typeof data.error.message === 'string'
  ) {
    return data.error.message;
  }
  if (data && typeof data === 'object' && 'detail' in data && typeof data.detail === 'string') {
    return data.detail;
  }
  return fallback;
}

async function getOk<T>(path: string): Promise<T> {
  const { status, data } = await request<T>(path);
  if (status !== 200) throw new Error(errorMessage(data, `GET ${path} failed (${status})`));
  return data;
}

const httpApi: UnifiedApi = {
  async login(analystId, password) {
    const { status, data } = await request<{ analystId?: string; reason?: string; attemptsLeft?: number }>(
      '/analyst/login',
      { method: 'POST', body: JSON.stringify({ analystId, password }) },
    );
    if (status === 200 && data.analystId) return { ok: true, analyst: { analystId: data.analystId } };
    if (status === 423 || data.reason === 'locked') return { ok: false, reason: 'locked' };
    return { ok: false, reason: 'invalid', attemptsLeft: data.attemptsLeft ?? 0 };
  },
  async logout() {
    await request('/analyst/logout', { method: 'POST' });
  },
  async me() {
    const { status, data } = await request<Analyst>('/analyst/me');
    return status === 200 ? data : null;
  },
  results: () => getOk<Results>('/results'),
  subscribe(onUpdate, onStatus) {
    // Server-Sent Events first; if the stream drops, poll every 5 s until it reconnects.
    let poll: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (poll) return;
      poll = setInterval(() => httpApi.results().then(onUpdate).catch(() => undefined), 5000);
    };
    const stopPolling = () => {
      if (poll) clearInterval(poll);
      poll = null;
    };
    const es = new EventSource(`${BASE}/results/stream`, { withCredentials: true });
    es.addEventListener('totals', (e) => onUpdate(JSON.parse((e as MessageEvent).data) as Results));
    es.onopen = () => {
      stopPolling();
      onStatus(true);
    };
    es.onerror = () => {
      onStatus(false);
      startPolling();
    };
    return () => {
      es.close();
      stopPolling();
    };
  },
  audit: () => getOk<AuditReport>('/audit'),
  async verifyChain() {
    const { status, data } = await request<AuditReport>('/audit/verify', { method: 'POST' });
    if (status !== 200) throw new Error(errorMessage(data, `Verify failed (${status})`));
    return data;
  },
  electionStatus: () => getOk<ElectionState>('/election/status'),
  async openElection() {
    const { status, data } = await request<ElectionState>('/election/open', { method: 'POST' });
    if (status !== 200) throw new Error(errorMessage(data, `Open failed (${status})`));
    return data;
  },
  async closeElection() {
    const { status, data } = await request<ElectionState>('/election/close', { method: 'POST' });
    if (status !== 200) throw new Error(errorMessage(data, `Close failed (${status})`));
    return data;
  },
  async setupTerminal(province, pin) {
    const { status, data } = await request<{ terminalToken?: string; detail?: string; error?: { message?: string } }>(
      '/terminal/setup',
      { method: 'POST', body: JSON.stringify({ province, pin }) },
    );
    if (status !== 200 || !data.terminalToken) {
      throw new Error(errorMessage(data, 'The PIN was not accepted.'));
    }
    return { province, terminalToken: data.terminalToken };
  },
  async checkIn(session, idNumber) {
    const { status, data } = await request<{
      ballotToken?: string;
      expiresAt?: string;
      reason?: RejectionReason;
    }>('/checkin', {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.terminalToken}` },
      body: JSON.stringify({ idNumber }),
    });
    if (status === 200 && data.ballotToken && data.expiresAt) {
      return { ok: true, ballotToken: data.ballotToken, expiresAt: data.expiresAt };
    }
    if (data.reason) return { ok: false, reason: data.reason };
    throw new Error(errorMessage(data, 'Check-in failed unexpectedly.'));
  },
  async castBallot(session, ballotToken, party) {
    try {
      const { status } = await request<{ recorded?: boolean }>('/ballots', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.terminalToken}` },
        body: JSON.stringify({ ballotToken, party }),
      });
      if (status === 200 || status === 201) return { ok: true };
      if (status === 410) return { ok: false, kind: 'expired' };
      if (status >= 500) return { ok: false, kind: 'network' };
      return { ok: false, kind: 'rejected' };
    } catch {
      return { ok: false, kind: 'network' };
    }
  },
  async reportLostToken(session) {
    await request('/audit/lost-token', {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.terminalToken}` },
      body: JSON.stringify({}),
    }).catch(() => undefined);
  },
  async finalResults() {
    return getOk<FinalResults>('/results/final');
  },
};

export const api = httpApi;
