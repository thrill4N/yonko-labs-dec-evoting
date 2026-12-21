import type { Party } from '../types';

export function PartySymbol({ party, size = 88 }: { party: Party; size?: number }) {
  if (party.symbolUrl) {
    return <img className="symbol" src={party.symbolUrl} alt="" width={size} height={size} />;
  }
  // Placeholder until the official symbols are added: the party's colour with its initial.
  return (
    <span className="symbol placeholder" style={{ width: size, height: size, background: party.colour }} aria-hidden="true">
      {party.name.replace('The ', '').charAt(0)}
    </span>
  );
}
