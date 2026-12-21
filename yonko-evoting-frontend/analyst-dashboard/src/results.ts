import { PARTIES } from './parties';
import type { PartyId, ProvinceTotals, Results } from './types';

export interface PartyRow {
  party: PartyId;
  name: string;
  colour: string;
  votes: number;
  share: number;
}

/** Party rows for one province or the whole country, sorted by votes. */
export function partyRows(provinces: ProvinceTotals[]): PartyRow[] {
  const totals: Record<PartyId, number> = { red: 0, blue: 0, gold: 0, green: 0 };
  for (const p of provinces) for (const r of p.parties) totals[r.party] += r.votes;
  const all = Object.values(totals).reduce((a, b) => a + b, 0);
  return PARTIES.map((p) => ({
    party: p.id,
    name: p.name,
    colour: p.colour,
    votes: totals[p.id],
    share: all ? totals[p.id] / all : 0,
  })).sort((a, b) => b.votes - a.votes);
}

export function turnout(provinces: ProvinceTotals[]) {
  const cast = provinces.reduce((s, p) => s + p.votesCast, 0);
  const registered = provinces.reduce((s, p) => s + p.registered, 0);
  return { cast, registered, rate: registered ? cast / registered : 0 };
}

export const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function leader(rows: PartyRow[]): PartyRow | null {
  if (!rows.length || rows[0].votes === 0) return null;
  return rows[1] && rows[1].votes === rows[0].votes ? null : rows[0];
}

export function timeLabel(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export type { Results };
