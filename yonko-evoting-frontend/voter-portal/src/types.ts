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

export type RejectionReason = 'not_registered' | 'already_voted' | 'wrong_province';

export type CheckInResult =
  | { ok: true; ballotToken: string; expiresAt: string }
  | { ok: false; reason: RejectionReason };

export type CastResult =
  | { ok: true }
  | { ok: false; kind: 'network' | 'expired' | 'rejected' };
