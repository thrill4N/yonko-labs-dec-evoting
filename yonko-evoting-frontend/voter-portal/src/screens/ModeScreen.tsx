import { ChartColumn, Vote } from 'lucide-react';
import type { ElectionStatus, Province } from '../types';

// Shown once the polling official has set up the terminal. "View analytics"
// opens the separate Analyst Dashboard, which still needs its own sign-in.
// In production both apps share one domain; in dev the dashboard runs on its own port.
const ANALYTICS_URL =
  import.meta.env.VITE_ANALYTICS_URL ?? (import.meta.env.DEV ? 'http://localhost:5174/analytics/' : '/analytics/');

const STATUS_TEXT: Record<ElectionStatus, string> = {
  open: 'Voting is open',
  not_open: 'Voting hasn’t opened yet. Analysts open it from the dashboard.',
  closed: 'Voting has closed',
};

interface Props {
  province: Province;
  status: ElectionStatus | null;
  onCastVotes: () => void;
}

export function ModeScreen({ province, status, onCastVotes }: Props) {
  return (
    <div className="wide narrow">
      <p className="eyebrow">Terminal ready · {province}</p>
      <h1 tabIndex={-1}>What would you like to open?</h1>
      {status && <p className={status === 'open' ? 'mode-status open' : 'mode-status waiting'} role="status">{STATUS_TEXT[status]}</p>}
      <div className="mode-grid">
        <button type="button" className="mode-card" onClick={onCastVotes}>
          <Vote size={44} strokeWidth={2} aria-hidden="true" />
          <span className="mode-title">Cast vote</span>
          <span className="mode-desc">Open voting on this terminal for voters registered in {province}.</span>
        </button>
        <a className="mode-card" href={ANALYTICS_URL}>
          <ChartColumn size={44} strokeWidth={2} aria-hidden="true" />
          <span className="mode-title">View analytics</span>
          <span className="mode-desc">Open the results dashboard. Analysts sign in with their analyst ID.</span>
        </a>
      </div>
    </div>
  );
}
