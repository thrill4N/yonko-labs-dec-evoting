import type { Province } from '../types';

// Shown once the polling official has set up the terminal. "View analytics"
// opens the separate Analyst Dashboard, which still needs its own sign-in.
// In production both apps share one domain; in dev the dashboard runs on its own port.
const ANALYTICS_URL =
  import.meta.env.VITE_ANALYTICS_URL ?? (import.meta.env.DEV ? 'http://localhost:5174/analytics/' : '/analytics/');

export function ModeScreen({ province, onCastVotes }: { province: Province; onCastVotes: () => void }) {
  return (
    <div className="wide narrow">
      <p className="eyebrow">Terminal ready · {province}</p>
      <h1 tabIndex={-1}>What would you like to open?</h1>
      <div className="mode-grid">
        <button type="button" className="mode-card" onClick={onCastVotes}>
          <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
            <rect x="6" y="18" width="32" height="20" rx="3" fill="none" stroke="currentColor" strokeWidth="3" />
            <path d="M15 18 V8 h14 v10" fill="none" stroke="currentColor" strokeWidth="3" />
            <path d="M17 13 l4 4 l7 -7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
          </svg>
          <span className="mode-title">Cast vote</span>
          <span className="mode-desc">Open voting on this terminal for voters registered in {province}.</span>
        </button>
        <a className="mode-card" href={ANALYTICS_URL}>
          <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
            <path d="M8 36 V22 M18 36 V12 M28 36 V18 M38 36 V8" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
          </svg>
          <span className="mode-title">View analytics</span>
          <span className="mode-desc">Open the results dashboard. Analysts sign in with their analyst ID.</span>
        </a>
      </div>
    </div>
  );
}
