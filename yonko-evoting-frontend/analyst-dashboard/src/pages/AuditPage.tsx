import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { AuditReport } from '../types';
import { timeLabel } from '../results';

const EVENT_LABELS: Record<string, string> = {
  terminal_setup: 'Terminal setup',
  terminal_setup_failed: 'Terminal PIN refused',
  checkin_rejected: 'Check-in rejected',
  analyst_login: 'Analyst sign-in',
  analyst_login_failed: 'Failed sign-in',
  analyst_locked: 'Account locked',
  lost_token: 'Lost ballot token',
  chain_verified: 'Chain verified',
  election_opened: 'Voting opened',
  election_closed: 'Voting closed',
  checkpoint: 'Ballot box checkpoint',
  demo_reset: 'Demo reset',
};

export function AuditPage() {
  const [report, setReport] = useState<AuditReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api
        .audit()
        .then((r) => {
          if (cancelled) return;
          setReport(r);
          setError(null);
        })
        .catch(() => !cancelled && setError('Couldn’t load the audit report.'));
    load();
    // Reload when the audit log changes (votes, check-ins, sign-ins...).
    // Wait a moment so a burst of changes causes one reload, not many.
    const stop = api.subscribe({
      audit: () => {
        clearTimeout(timer);
        timer = setTimeout(load, 300);
      },
      // Reconciliation counts change with every vote.
      totals: () => {
        clearTimeout(timer);
        timer = setTimeout(load, 300);
      },
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      stop();
    };
  }, []);

  async function verify() {
    setVerifying(true);
    setError(null);
    try {
      setReport(await api.verifyChain());
    } catch {
      setError('Verification failed to run. Try again.');
    } finally {
      setVerifying(false);
    }
  }

  if (!report) return <p className="loading">{error ?? 'Loading audit report…'}</p>;
  const { chain } = report;
  const allMatch = report.reconciliation.every((r) => r.votersMarked === r.ballots && r.ballots === r.tallySum);

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Audit &amp; integrity</h1>
          <p className="muted">Checks that no vote was added, lost or changed</p>
        </div>
        <button className="btn primary" type="button" onClick={verify} disabled={verifying}>
          {verifying ? 'Verifying…' : 'Verify chain now'}
        </button>
      </header>
      {error && <p className="error" role="alert">{error}</p>}

      <div className="grid-2">
        <section className={chain.intact ? 'panel status-panel ok' : 'panel status-panel bad'} aria-live="polite">
          <h2>Audit log chain</h2>
          <p className="status-big">{chain.intact ? 'Intact' : `Broken at entry ${chain.brokenAt ?? '?'}`}</p>
          <p className="muted">
            {chain.entriesChecked} entries checked · last checked {timeLabel(chain.checkedAt)}
          </p>
          <p className="hint">Each entry stores the hash of the one before it, so any edit or deletion breaks the chain.</p>
        </section>
        <section className={allMatch ? 'panel status-panel ok' : 'panel status-panel bad'}>
          <h2>Vote reconciliation</h2>
          <p className="status-big">{allMatch ? 'All provinces match' : 'Mismatch found'}</p>
          <p className="hint">Voters marked as voted, ballots stored and the tally must be equal in every province.</p>
        </section>
      </div>

      <section className="panel">
        <h2>Reconciliation by province</h2>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Province</th>
              <th scope="col" className="num">Voters marked</th>
              <th scope="col" className="num">Ballots stored</th>
              <th scope="col" className="num">Tally total</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {report.reconciliation.map((r) => {
              const ok = r.votersMarked === r.ballots && r.ballots === r.tallySum;
              return (
                <tr key={r.province}>
                  <th scope="row">{r.province}</th>
                  <td className="num">{r.votersMarked}</td>
                  <td className="num">{r.ballots}</td>
                  <td className="num">{r.tallySum}</td>
                  <td><span className={ok ? 'pill ok' : 'pill bad'}>{ok ? 'Match' : 'Mismatch'}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="panel">
        <h2>Recent events</h2>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Event</th>
              <th scope="col">Detail</th>
            </tr>
          </thead>
          <tbody>
            {report.events.map((e, i) => (
              <tr key={`${e.time}-${i}`}>
                <td className="mono">{timeLabel(e.time)}</td>
                <td>{EVENT_LABELS[e.type] ?? e.type}</td>
                <td>{e.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">The log never holds ID numbers or which party anyone chose.</p>
      </section>
    </>
  );
}
