import { PROVINCES, type AuditEvent, type AuditReport, type ElectionState, type PartyId, type Results } from '../types';
import type { DashboardApi } from './client';
import { PARTY_IDS, REGISTERED_PER_PROVINCE, STORE_KEY, readStore, resetStore, updateStore, type DemoStore } from './mockStore';

/**
 * In-browser stand-in for the backend so the dashboard can be demoed alone.
 * Sign in with AN4829K1 / demo-pass. Five wrong passwords lock the account.
 * While voting is open, a simulated vote from "another station" arrives every
 * 2.5 s. Votes cast on the voter portal in another tab are counted too (see
 * mockStore.ts). "Reset demo" starts a fresh, unopened election with no votes.
 */
const DEMO_ID = 'AN4829K1';
const DEMO_PASSWORD = 'demo-pass';
const MAX_TRIES = 5;
const WEIGHTS = [0.31, 0.27, 0.18, 0.24];

let signedIn = false;
let failures = 0;

const events: AuditEvent[] = [
  { time: iso(-48), type: 'terminal_setup', detail: 'Terminal set to Ballotia' },
  { time: iso(-47), type: 'terminal_setup', detail: 'Terminal set to Liberia' },
  { time: iso(-46), type: 'terminal_setup', detail: 'Terminal set to Votara' },
  { time: iso(-45), type: 'terminal_setup', detail: 'Terminal set to Franchisia' },
  { time: iso(-30), type: 'analyst_login', detail: 'Analyst signed in' },
  { time: iso(-12), type: 'lost_token', detail: 'Ballot token lost in Votara' },
];

function iso(minutesFromNow: number) {
  return new Date(Date.now() + minutesFromNow * 60_000).toISOString();
}
const delay = <T,>(v: T, ms = 250) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const sum = (o: Record<PartyId, number>) => PARTY_IDS.reduce((s, p) => s + o[p], 0);
const stateOf = ({ status, openedAt, closedAt }: DemoStore): ElectionState => ({ status, openedAt, closedAt });

function snapshot(): Results {
  const { tally } = readStore();
  return {
    updatedAt: new Date().toISOString(),
    provinces: PROVINCES.map((province) => ({
      province,
      registered: REGISTERED_PER_PROVINCE,
      votesCast: sum(tally[province]),
      parties: PARTY_IDS.map((party) => ({ party, votes: tally[province][party] })),
    })),
  };
}

function castRandomVote(): boolean {
  const s = readStore();
  if (s.status !== 'open') return false;
  const open = PROVINCES.filter((p) => sum(s.tally[p]) < REGISTERED_PER_PROVINCE);
  if (!open.length) return false;
  const province = open[Math.floor(Math.random() * open.length)];
  let r = Math.random();
  let i = 0;
  while (i < WEIGHTS.length - 1 && r > WEIGHTS[i]) r -= WEIGHTS[i++];
  updateStore((x) => {
    x.tally[province][PARTY_IDS[i]] += 1;
  });
  return true;
}

function report(): AuditReport {
  const { tally } = readStore();
  const total = PROVINCES.reduce((s, p) => s + sum(tally[p]), 0);
  return {
    chain: { intact: true, entriesChecked: events.length + total, checkedAt: new Date().toISOString() },
    reconciliation: PROVINCES.map((province) => {
      const n = sum(tally[province]);
      return { province, votersMarked: n, ballots: n, tallySum: n };
    }),
    events: [...events].reverse(),
  };
}

/** Demo mode only: a fresh, unopened election with no votes. */
export function resetDemo() {
  resetStore();
  events.push({ time: iso(0), type: 'demo_reset', detail: 'Demo data reset' });
}

export const mockApi: DashboardApi = {
  async login(analystId, password) {
    if (failures >= MAX_TRIES) return delay({ ok: false, reason: 'locked' } as const);
    if (analystId.trim().toUpperCase() === DEMO_ID && password === DEMO_PASSWORD) {
      failures = 0;
      signedIn = true;
      events.push({ time: iso(0), type: 'analyst_login', detail: 'Analyst signed in' });
      return delay({ ok: true, analyst: { analystId: DEMO_ID } } as const);
    }
    failures += 1;
    if (failures >= MAX_TRIES) {
      events.push({ time: iso(0), type: 'analyst_locked', detail: 'Analyst account locked after 5 failed sign-ins' });
      return delay({ ok: false, reason: 'locked' } as const);
    }
    return delay({ ok: false, reason: 'invalid', attemptsLeft: MAX_TRIES - failures } as const);
  },
  async logout() {
    signedIn = false;
  },
  async me() {
    return delay(signedIn ? { analystId: DEMO_ID } : null, 50);
  },
  async results() {
    return delay(snapshot());
  },
  subscribe(h) {
    h.status?.(true);
    const push = () => {
      h.totals?.(snapshot());
      h.audit?.();
      h.election?.(stateOf(readStore()));
    };
    // Only the totals listener simulates votes, so several listeners don't vote twice.
    const t = h.totals
      ? setInterval(() => {
          if (castRandomVote()) push();
        }, 2500)
      : undefined;
    // Votes cast on a voter-portal tab, or a status change from another tab.
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORE_KEY) push();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      clearInterval(t);
      window.removeEventListener('storage', onStorage);
    };
  },
  async audit() {
    return delay(report());
  },
  async verifyChain() {
    events.push({ time: iso(0), type: 'chain_verified', detail: 'Audit chain verified by analyst' });
    return delay(report(), 600);
  },
  async electionStatus() {
    return stateOf(readStore());
  },
  async openElection() {
    const s = updateStore((x) => {
      if (x.status === 'not_open') {
        x.status = 'open';
        x.openedAt = new Date().toISOString();
      }
    });
    events.push({ time: iso(0), type: 'election_opened', detail: 'Voting opened at all stations' });
    return delay(stateOf(s), 400);
  },
  async closeElection() {
    const s = updateStore((x) => {
      if (x.status === 'open') {
        x.status = 'closed';
        x.closedAt = new Date().toISOString();
      }
    });
    events.push({ time: iso(0), type: 'election_closed', detail: 'Voting closed at all stations' });
    return delay(stateOf(s), 400);
  },
};
