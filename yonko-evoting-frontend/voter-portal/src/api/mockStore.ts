import { PROVINCES, type ElectionState, type PartyId, type Province } from '../types';

/**
 * Demo-mode only. Both apps are served from one domain, so they share this
 * localStorage record: closing the election on the dashboard updates every
 * voting-station tab, and votes cast here show up in the dashboard's charts.
 * It holds the election status and vote counts only, never voter data.
 * (The same file exists in analyst-dashboard/src/api/mockStore.ts.)
 */
export const STORE_KEY = 'dec-demo-election';
export const PARTY_IDS: PartyId[] = ['red', 'blue', 'gold', 'green'];
export const REGISTERED_PER_PROVINCE = 25;

export interface DemoStore extends ElectionState {
  tally: Record<Province, Record<PartyId, number>>;
}

const zero = () => ({ red: 0, blue: 0, gold: 0, green: 0 });

function seed(): DemoStore {
  return {
    status: 'open',
    openedAt: new Date(Date.now() - 60 * 60_000).toISOString(),
    closedAt: null,
    tally: {
      Ballotia: { red: 6, blue: 4, gold: 2, green: 3 },
      Liberia: { red: 3, blue: 7, gold: 2, green: 2 },
      Votara: { red: 4, blue: 3, gold: 5, green: 4 },
      Franchisia: { red: 5, blue: 2, gold: 1, green: 6 },
    },
  };
}

let memory: DemoStore | null = null; // fallback when storage is blocked

export function readStore(): DemoStore {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return JSON.parse(raw) as DemoStore;
  } catch {
    /* fall through */
  }
  return memory ?? (memory = seed());
}

export function writeStore(s: DemoStore) {
  memory = s;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: this tab still works on its own */
  }
}

export function updateStore(change: (s: DemoStore) => void): DemoStore {
  const s = readStore();
  change(s);
  writeStore(s);
  return s;
}

/** A fresh, unopened election with no votes, for running the demo from the start. */
export function resetStore(): DemoStore {
  const s: DemoStore = {
    status: 'not_open',
    openedAt: null,
    closedAt: null,
    tally: Object.fromEntries(PROVINCES.map((p) => [p, zero()])) as DemoStore['tally'],
  };
  writeStore(s);
  return s;
}
