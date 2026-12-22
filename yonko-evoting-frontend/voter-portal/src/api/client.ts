import type { CastResult, CheckInResult, ElectionState, FinalResults, PartyId, Province, RejectionReason, TerminalSession } from '../types';
import { mockApi } from './mock';

/**
 * Everything the Voter Portal asks of the backend. The FastAPI service must
 * implement these four endpoints (see README, "API contract").
 */
export interface VoterApi {
  setupTerminal(province: Province, pin: string): Promise<TerminalSession>;
  checkIn(session: TerminalSession, idNumber: string): Promise<CheckInResult>;
  castBallot(session: TerminalSession, ballotToken: string, party: PartyId): Promise<CastResult>;
  reportLostToken(session: TerminalSession): Promise<void>;
  /** Public: whether voting is open, so every station follows the same switch. */
  electionStatus(): Promise<ElectionState>;
  /** Public once voting has closed (the server refuses it before then). */
  finalResults(): Promise<FinalResults>;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const BASE = import.meta.env.VITE_API_BASE ?? '/api';

async function post<T>(path: string, body: unknown, terminalToken?: string): Promise<{ status: number; data: T }> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(terminalToken ? { Authorization: `Bearer ${terminalToken}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

const httpApi: VoterApi = {
  async setupTerminal(province, pin) {
    const { status, data } = await post<{ terminalToken?: string; detail?: string }>('/terminal/setup', { province, pin });
    if (status !== 200 || !data.terminalToken) {
      throw new ApiError(data.detail ?? 'The PIN was not accepted.', status);
    }
    return { province, terminalToken: data.terminalToken };
  },

  async checkIn(session, idNumber) {
    // The ID is sent as text so IDs that start with 0 keep their leading zero.
    const { status, data } = await post<{ ballotToken?: string; expiresAt?: string; reason?: RejectionReason }>(
      '/checkin',
      { idNumber },
      session.terminalToken,
    );
    if (status === 200 && data.ballotToken && data.expiresAt) {
      return { ok: true, ballotToken: data.ballotToken, expiresAt: data.expiresAt };
    }
    if (data.reason) return { ok: false, reason: data.reason };
    throw new ApiError('Check-in failed unexpectedly.', status);
  },

  async castBallot(session, ballotToken, party) {
    try {
      const { status } = await post('/ballots', { ballotToken, party }, session.terminalToken);
      // The server stores each token's random number under a unique constraint,
      // so a retry of a ballot that was already saved also returns 200.
      if (status === 200 || status === 201) return { ok: true };
      if (status === 410) return { ok: false, kind: 'expired' };
      return { ok: false, kind: 'rejected' };
    } catch {
      return { ok: false, kind: 'network' };
    }
  },

  async reportLostToken(session) {
    // Province and time only: never the voter's ID or the token.
    await post('/audit/lost-token', {}, session.terminalToken).catch(() => undefined);
  },

  async electionStatus() {
    const res = await fetch(`${BASE}/election/status`);
    if (!res.ok) throw new ApiError('Could not read the election status.', res.status);
    return (await res.json()) as ElectionState;
  },

  async finalResults() {
    const res = await fetch(`${BASE}/results/final`);
    if (!res.ok) throw new ApiError('Final results are not available yet.', res.status);
    return (await res.json()) as FinalResults;
  },
};

export const api: VoterApi = import.meta.env.VITE_USE_MOCK === 'false' ? httpApi : mockApi;
export const usingMock = api === mockApi;
