import { Lock, LockOpen, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { api, usingMock } from '../api/client';
import { resetDemo } from '../api/mock';
import type { ElectionState } from '../types';

type Pending = 'open' | 'close' | 'reset' | null;

const CONFIRM: Record<Exclude<Pending, null>, { text: string; button: string }> = {
  open: { text: 'Open voting at every station in all four provinces?', button: 'Open voting' },
  close: { text: 'Close voting at every station? This is final: voting can’t be reopened, and stations will show the results.', button: 'Close voting' },
  reset: { text: 'Reset the demo? All demo votes are cleared and the election goes back to not opened.', button: 'Reset demo' },
};

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

interface Props {
  election: ElectionState | null;
  onChange: (e: ElectionState) => void;
}

/** The election-wide switch. Every station checks it, and the server enforces it on check-in and casting. */
export function ElectionControl({ election, onChange }: Props) {
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      if (pending === 'open') onChange(await api.openElection());
      if (pending === 'close') onChange(await api.closeElection());
      if (pending === 'reset') {
        resetDemo();
        onChange(await api.electionStatus());
      }
      setPending(null);
    } catch {
      setError('That didn’t go through. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!election) return <div className="election"><span className="election-label">Checking voting status…</span></div>;
  const { status } = election;

  return (
    <div className="election" aria-live="polite">
      <span className="election-label">Election</span>
      <span className={`election-status ${status}`}>
        <span className="dot" aria-hidden="true" />
        {status === 'open' ? 'Voting open' : status === 'closed' ? 'Voting closed' : 'Not opened yet'}
      </span>
      {status === 'open' && <span className="election-time">since {fmt(election.openedAt)}</span>}
      {status === 'closed' && <span className="election-time">at {fmt(election.closedAt)} · final results published</span>}

      {pending ? (
        <div className="confirm" role="alertdialog" aria-label={CONFIRM[pending].button}>
          <p>{CONFIRM[pending].text}</p>
          <div className="confirm-row">
            <button type="button" className="btn ghost small" onClick={() => setPending(null)} disabled={busy}>Cancel</button>
            <button type="button" className={pending === 'close' ? 'btn danger small' : 'btn light small'} onClick={confirm} disabled={busy}>
              {busy ? 'Working…' : CONFIRM[pending].button}
            </button>
          </div>
        </div>
      ) : (
        <>
          {status === 'not_open' && <button type="button" className="btn light" onClick={() => setPending('open')}><LockOpen size={16} aria-hidden="true" />Open voting</button>}
          {status === 'open' && <button type="button" className="btn danger" onClick={() => setPending('close')}><Lock size={16} aria-hidden="true" />Close voting</button>}
          {usingMock && <button type="button" className="reset-link" onClick={() => setPending('reset')}><RotateCcw size={14} aria-hidden="true" />Reset demo</button>}
        </>
      )}
      {error && <p className="election-error" role="alert">{error}</p>}
    </div>
  );
}
