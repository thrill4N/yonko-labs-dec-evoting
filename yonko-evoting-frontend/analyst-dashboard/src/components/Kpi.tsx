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

export function LiveBadge({ live, updatedAt, closedAt }: { live: boolean; updatedAt?: string; closedAt?: string | null }) {
  if (closedAt) {
    return (
      <span className="live final" role="status">
        <span className="dot" aria-hidden="true" />
        Final results<span className="muted"> · voting closed {new Date(closedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      </span>
    );
  }
  return (
    <span className={live ? 'live on' : 'live off'} role="status">
      <span className="dot" aria-hidden="true" />
      {live ? 'Live' : 'Reconnecting'}
      {updatedAt && <span className="muted"> · updated {new Date(updatedAt).toLocaleTimeString()}</span>}
    </span>
  );
}
