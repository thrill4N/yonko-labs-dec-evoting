import type { Analyst, AuditReport, ElectionState, LoginResult, Results } from '../types';
import { mockApi } from './mock';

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
  /** Calls onUpdate with fresh totals. Returns a function that stops listening. */
  subscribe(onUpdate: (r: Results) => void, onStatus: (live: boolean) => void): () => void;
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
