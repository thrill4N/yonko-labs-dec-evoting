export const PROVINCES = ['Ballotia', 'Liberia', 'Votara', 'Franchisia'] as const;
export type Province = (typeof PROVINCES)[number];

export type PartyId = 'red' | 'blue' | 'gold' | 'green';

export interface Party {
  id: PartyId;
  name: string;
  colour: string;
  symbolUrl: string | null;
}

export const PARTIES: Party[] = [
  { id: 'red', name: 'The Red Party', colour: '#B3261E', symbolUrl: null },
  { id: 'blue', name: 'The Blue Party', colour: '#1F5FAD', symbolUrl: null },
  { id: 'gold', name: 'The Gold Party', colour: '#B8860B', symbolUrl: null },
  { id: 'green', name: 'The Green Party', colour: '#2E7D4F', symbolUrl: null },
];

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

export interface TerminalSession {
  province: Province;
  terminalToken: string;
}

export type RejectionReason =
  | 'not_registered'
  | 'already_voted'
  | 'wrong_province'
  | 'voting_not_open'
  | 'voting_closed';

export type CheckInResult =
  | { ok: true; ballotToken: string; expiresAt: string }
  | { ok: false; reason: RejectionReason };

export type CastResult =
  | { ok: true }
  | { ok: false; kind: 'network' | 'expired' | 'rejected' };

export interface FinalResults {
  closedAt: string;
  provinces: ProvinceTotals[];
}
