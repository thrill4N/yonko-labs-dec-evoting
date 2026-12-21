import type { Party, PartyId } from './types';

export const PARTIES: Party[] = [
  { id: 'red', name: 'The Red Party', colour: '#B3261E' },
  { id: 'blue', name: 'The Blue Party', colour: '#1F5FAD' },
  { id: 'gold', name: 'The Gold Party', colour: '#B8860B' },
  { id: 'green', name: 'The Green Party', colour: '#2E7D4F' },
];

export const partyById = (id: PartyId) => PARTIES.find((p) => p.id === id)!;
