import { PROVINCES, type AuditEvent, type AuditReport, type PartyId, type Results } from '../types';
import type { DashboardApi } from './client';

/**
 * In-browser stand-in for the backend so the dashboard can be demoed alone.
 * Sign in with AN4829K1 / demo-pass. Three wrong passwords left, then locked.
 * A new vote arrives every 2.5 s until each province reaches its register size.
 */
const DEMO_ID = 'AN4829K1';
const DEMO_PASSWORD = 'demo-pass';
const MAX_TRIES = 5;
const PARTY_IDS: PartyId[] = ['red', 'blue', 'gold', 'green'];
const WEIGHTS = [0.31, 0.27, 0.18, 0.24];

let signedIn = false;
let failures = 0;

// Starting totals: some votes already cast in each province.
const tally: Record<string, Record<PartyId, number>> = {
  Ballotia: { red: 6, blue: 4, gold: 2, green: 3 },
  Liberia: { red: 3, blue: 7, gold: 2, green: 2 },
  Votara: { red: 4, blue: 3, gold: 5, green: 4 },
  Franchisia: { red: 5, blue: 2, gold: 1, green: 6 },
};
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

function snapshot(): Results {
  return {
    updatedAt: new Date().toISOString(),
    provinces: PROVINCES.map((province) => ({
      province,
      registered: 25,
      votesCast: sum(tally[province]),
      parties: PARTY_IDS.map((party) => ({ party, votes: tally[province][party] })),
    })),
  };
}

function castRandomVote(): boolean {
  const open = PROVINCES.filter((p) => sum(tally[p]) < 25);
  if (!open.length) return false;
  const province = open[Math.floor(Math.random() * open.length)];
  let r = Math.random();
  let i = 0;
  while (i < WEIGHTS.length - 1 && r > WEIGHTS[i]) r -= WEIGHTS[i++];
  tally[province][PARTY_IDS[i]] += 1;
  return true;
}

function report(): AuditReport {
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
  subscribe(onUpdate, onStatus) {
    onStatus(true);
    const t = setInterval(() => {
      if (castRandomVote()) onUpdate(snapshot());
    }, 2500);
    return () => clearInterval(t);
  },
  async audit() {
    return delay(report());
  },
  async verifyChain() {
    events.push({ time: iso(0), type: 'chain_verified', detail: 'Audit chain verified by analyst' });
    return delay(report(), 600);
  },
};
