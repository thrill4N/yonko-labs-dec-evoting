import { PARTIES } from '../parties';
import type { PartyId } from '../types';
import { PartySymbol } from '../components/PartySymbol';

export function BallotScreen({ onChoose }: { onChoose: (party: PartyId) => void }) {
  return (
    <div className="wide">
      <h1 tabIndex={-1}>Choose one party</h1>
      <div className="party-grid">
        {PARTIES.map((p) => (
          <button key={p.id} type="button" className="party-card" style={{ borderLeftColor: p.colour }} onClick={() => onChoose(p.id)}>
            <PartySymbol party={p} />
            <span className="party-name">{p.name}</span>
          </button>
        ))}
      </div>
      <p className="hint">Tap a party, then confirm on the next screen. You can change your mind before confirming.</p>
    </div>
  );
}
