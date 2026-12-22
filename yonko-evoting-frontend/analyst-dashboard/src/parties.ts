import { PARTIES, type PartyId } from './domain';
export { PARTIES } from './domain';
export type { PartyId } from './domain';

export const partyById = (id: PartyId) => PARTIES.find((p) => p.id === id)!;
