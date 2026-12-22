export const PROVINCES = ['Ballotia', 'Liberia', 'Votara', 'Franchisia'] as const;
export type Province = (typeof PROVINCES)[number];

export type PartyId = 'red' | 'blue' | 'gold' | 'green';

export interface Party {
  id: PartyId;
  name: string;
  colour: string; // hex, used for the colour band
  /** URL of the official symbol from the Resource Drive; null shows a placeholder. */
  symbolUrl: string | null;
}

export interface TerminalSession {
  province: Province;
  /** Opaque terminal credential returned by the server after the official's PIN check. */
  terminalToken: string;
}

export type RejectionReason = 'not_registered' | 'already_voted' | 'wrong_province' | 'voting_not_open' | 'voting_closed';

/** One election-wide switch, set by an analyst on the dashboard. */
export type ElectionStatus = 'not_open' | 'open' | 'closed';

export interface ElectionState {
  status: ElectionStatus;
  openedAt: string | null;
  closedAt: string | null;
}

/** Published by the server only once voting has closed. */
export interface FinalResults {
  closedAt: string;
  provinces: {
    province: Province;
    registered: number;
    votesCast: number;
    parties: { party: PartyId; votes: number }[];
  }[];
}

export type CheckInResult =
  | { ok: true; ballotToken: string; expiresAt: string }
  | { ok: false; reason: RejectionReason };

export type CastResult =
  | { ok: true }
  | { ok: false; kind: 'network' | 'expired' | 'rejected' };
