import { ArrowLeft, Check } from 'lucide-react';
import { PARTIES } from '../parties';
import type { PartyId } from '../types';
import { PartySymbol } from '../components/PartySymbol';

interface Props {
  party: PartyId;
  busy: boolean;
  onBack: () => void;
  onConfirm: () => void;
}

export function ConfirmScreen({ party, busy, onBack, onConfirm }: Props) {
  const p = PARTIES.find((x) => x.id === party)!;
  return (
    <div className="card">
      <p className="eyebrow">Confirm your vote</p>
      <h1 tabIndex={-1} className="chosen" style={{ borderLeftColor: p.colour }}>
        <PartySymbol party={p} size={72} />
        {p.name}
      </h1>
      <p className="lead">Once you confirm, your vote is final and cannot be changed.</p>
      <div className="row">
        <button className="btn" type="button" onClick={onBack} disabled={busy}><ArrowLeft size={20} aria-hidden="true" />Go back</button>
        <button className="btn primary" type="button" onClick={onConfirm} disabled={busy}>
          {!busy && <Check size={20} aria-hidden="true" />}
          {busy ? 'Recording…' : 'Confirm vote'}
        </button>
      </div>
    </div>
  );
}
