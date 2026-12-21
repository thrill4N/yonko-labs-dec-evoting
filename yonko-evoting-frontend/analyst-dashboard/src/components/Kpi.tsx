import type { ReactNode } from 'react';

export function Kpi({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="kpi">
      <span className="kpi-label">{label}</span>
      <span className="kpi-value">{value}</span>
      {note && <span className="kpi-note">{note}</span>}
    </div>
  );
}

export function LiveBadge({ live, updatedAt }: { live: boolean; updatedAt?: string }) {
  return (
    <span className={live ? 'live on' : 'live off'} role="status">
      <span className="dot" aria-hidden="true" />
      {live ? 'Live' : 'Reconnecting'}
      {updatedAt && <span className="muted"> · updated {new Date(updatedAt).toLocaleTimeString()}</span>}
    </span>
  );
}
