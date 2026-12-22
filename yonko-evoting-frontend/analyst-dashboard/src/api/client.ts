import type { Analyst, AuditReport, ElectionState, LoginResult, Results } from '../types';
import { mockApi } from './mock';

/** What a page wants to hear about. Every handler is optional. */
export interface LiveHandlers {
  /** New vote totals. */
  totals?: (r: Results) => void;
  /** The audit log has a new entry: reload the audit report. */
  audit?: () => void;
  /** Voting was opened or closed. */
  election?: (e: ElectionState) => void;
  /** true while the live connection is up. */
  status?: (live: boolean) => void;
}

/**
 * Everything the Analyst Dashboard asks of the backend (see README, "API
 * contract"). The session is an HttpOnly cookie set by the server, so this
 * code never sees or stores a token.
 */
export interface DashboardApi {
  login(analystId: string, password: string): Promise<LoginResult>;
  logout(): Promise<void>;
  me(): Promise<Analyst | null>;
  results(): Promise<Results>;
  /** Listen for live updates. Returns a function that stops listening. */
  subscribe(handlers: LiveHandlers): () => void;
  audit(): Promise<AuditReport>;
  verifyChain(): Promise<AuditReport>;
  electionStatus(): Promise<ElectionState>;
  /** Analysts only. Logged in the audit trail. */
  openElection(): Promise<ElectionState>;
  /** Analysts only. Final: voting cannot be reopened. Logged in the audit trail. */
  closeElection(): Promise<ElectionState>;
}

const BASE = import.meta.env.VITE_API_BASE ?? '/api';

async function request<T>(path: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

async function getOk<T>(path: string): Promise<T> {
  const { status, data } = await request<T>(path);
  if (status !== 200) throw new Error(`GET ${path} failed (${status})`);
  return data;
}

// One live connection (Server-Sent Events) shared by every page that listens.
// If it drops, we check every 5 s until it comes back.
const listeners = new Set<LiveHandlers>();
let source: EventSource | null = null;
let connected = false;
let poll: ReturnType<typeof setInterval> | null = null;

const notify = (fn: (h: LiveHandlers) => void) => listeners.forEach(fn);

function startPolling() {
  if (poll) return;
  poll = setInterval(() => {
    getOk<Results>('/results').then((r) => notify((h) => h.totals?.(r))).catch(() => undefined);
    getOk<ElectionState>('/election/status').then((e) => notify((h) => h.election?.(e))).catch(() => undefined);
    notify((h) => h.audit?.());
  }, 5000);
}

function stopPolling() {
  if (poll) clearInterval(poll);
  poll = null;
}

function connect() {
  source = new EventSource(`${BASE}/results/stream`, { withCredentials: true });
  source.addEventListener('totals', (e) => {
    const r = JSON.parse((e as MessageEvent).data) as Results;
    notify((h) => h.totals?.(r));
  });
  source.addEventListener('audit', () => notify((h) => h.audit?.()));
  source.addEventListener('election', (e) => {
    const s = JSON.parse((e as MessageEvent).data) as ElectionState;
    notify((h) => h.election?.(s));
  });
  source.onopen = () => {
    connected = true;
    stopPolling();
    notify((h) => h.status?.(true));
  };
  source.onerror = () => {
    connected = false;
    notify((h) => h.status?.(false));
    startPolling();
  };
}

function disconnect() {
  source?.close();
  source = null;
  connected = false;
  stopPolling();
}

const httpApi: DashboardApi = {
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
  subscribe(handlers) {
    listeners.add(handlers);
    if (!source) connect();
    else handlers.status?.(connected);
    return () => {
      listeners.delete(handlers);
      if (listeners.size === 0) disconnect();
    };
  },
  audit: () => getOk<AuditReport>('/audit'),
  async verifyChain() {
    const { status, data } = await request<AuditReport>('/audit/verify', { method: 'POST' });
    if (status !== 200) throw new Error(`Verify failed (${status})`);
    return data;
  },
  electionStatus: () => getOk<ElectionState>('/election/status'),
  async openElection() {
    const { status, data } = await request<ElectionState>('/election/open', { method: 'POST' });
    if (status !== 200) throw new Error(`Open failed (${status})`);
    return data;
  },
  async closeElection() {
    const { status, data } = await request<ElectionState>('/election/close', { method: 'POST' });
    if (status !== 200) throw new Error(`Close failed (${status})`);
    return data;
  },
};

export const usingMock = import.meta.env.VITE_USE_MOCK !== 'false';
export const api: DashboardApi = usingMock ? mockApi : httpApi;
