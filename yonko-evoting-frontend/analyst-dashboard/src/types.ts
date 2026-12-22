export const PROVINCES = ['Ballotia', 'Liberia', 'Votara', 'Franchisia'] as const;
export type Province = (typeof PROVINCES)[number];

export type PartyId = 'red' | 'blue' | 'gold' | 'green';

export interface Party {
  id: PartyId;
  name: string;
  colour: string;
}

export interface ProvinceTotals {
  province: Province;
  registered: number;
  votesCast: number;
  parties: { party: PartyId; votes: number }[];
}

export interface Results {
  provinces: ProvinceTotals[];
  updatedAt: string;
}

/** One election-wide switch. Stations follow it; only analysts can change it. */
export type ElectionStatus = 'not_open' | 'open' | 'closed';

export interface ElectionState {
  status: ElectionStatus;
  openedAt: string | null;
  closedAt: string | null;
}

export interface Analyst {
  analystId: string;
}

export type LoginResult =
  | { ok: true; analyst: Analyst }
  | { ok: false; reason: 'invalid'; attemptsLeft: number }
  | { ok: false; reason: 'locked' };

export interface AuditEvent {
  time: string;
  type: string;
  detail: string;
}

export interface AuditReport {
  chain: { intact: boolean; entriesChecked: number; checkedAt: string; brokenAt?: number };
  reconciliation: { province: Province; votersMarked: number; ballots: number; tallySum: number }[];
  events: AuditEvent[];
}
