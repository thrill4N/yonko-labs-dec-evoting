import { Clock } from 'lucide-react';

export function NotOpenScreen({ onMenu }: { onMenu: () => void }) {
  return (
    <div className="card center">
      <span className="status" role="status">
        <Clock size={20} aria-hidden="true" /> Waiting for voting to open
      </span>
      <h1 tabIndex={-1}>Voting hasn’t opened yet</h1>
      <p className="lead">This station will be ready as soon as the election officials open voting. You don’t need to do anything.</p>
      <button className="link-btn" type="button" onClick={onMenu}>Official menu</button>
    </div>
  );
}
