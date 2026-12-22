import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { PARTIES } from '../parties';
import type { FinalResults, PartyId } from '../types';

interface Row {
  party: PartyId;
  name: string;
  colour: string;
  votes: number;
  share: number;
}

function rows(provinces: FinalResults['provinces']): Row[] {
  const total = { red: 0, blue: 0, gold: 0, green: 0 } as Record<PartyId, number>;
  for (const p of provinces) for (const r of p.parties) total[r.party] += r.votes;
  const all = Object.values(total).reduce((a, b) => a + b, 0);
  return PARTIES.map((p) => ({ party: p.id, name: p.name, colour: p.colour, votes: total[p.id], share: all ? total[p.id] / all : 0 })).sort(
    (a, b) => b.votes - a.votes,
  );
}

/** Null when there is no single leader (no votes, or a tie for first place). */
function winner(r: Row[]): Row | null {
  if (!r.length || r[0].votes === 0 || (r[1] && r[1].votes === r[0].votes)) return null;
  return r[0];
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/**
 * Shown on every station once an analyst closes voting. The results are only
 * published after closing, so nobody at a station sees counts while voting is open.
 */
export function ClosedScreen({ closedAt }: { closedAt: string | null }) {
  const [results, setResults] = useState<FinalResults | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api
        .finalResults()
        .then((r) => !cancelled && (setResults(r), setError(false)))
        .catch(() => !cancelled && setError(true));
    load();
    return () => {
      cancelled = true;
    };
  }, [closedAt]);

  const national = results ? rows(results.provinces) : [];
  const top = winner(national);
  const cast = results?.provinces.reduce((n, p) => n + p.votesCast, 0) ?? 0;
  const registered = results?.provinces.reduce((n, p) => n + p.registered, 0) ?? 0;
  const max = Math.max(1, ...national.map((r) => r.votes));

  return (
    <div className="wide results">
      <div className="closed-banner">
        <span className="closed-icon" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 26 26">
            <rect x="5" y="11" width="16" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="2.5" />
            <path d="M8.5 11 V8 a4.5 4.5 0 0 1 9 0 V11" fill="none" stroke="currentColor" strokeWidth="2.5" />
          </svg>
        </span>
        <div>
          <h1 tabIndex={-1}>The voting period has closed</h1>
          <p className="hint">
            {closedAt ? `Voting closed at ${new Date(closedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. ` : ''}
            Thank you to everyone who voted.
          </p>
        </div>
      </div>

      {!results ? (
        <p className="hint">{error ? 'The final count isn’t available yet. It will appear here shortly.' : 'Loading the final count…'}</p>
      ) : (
        <>
          <section className="result-summary" aria-label="Summary">
            <div className="stat">
              <span className="stat-label">Votes counted</span>
              <span className="stat-value">{cast}</span>
              <span className="stat-note">of {registered} registered</span>
            </div>
            <div className="stat">
              <span className="stat-label">Turnout</span>
              <span className="stat-value">{pct(registered ? cast / registered : 0)}</span>
            </div>
            <div className="stat" style={top ? { borderLeftColor: top.colour } : undefined}>
              <span className="stat-label">Most votes overall</span>
              <span className="stat-value">{top ? top.name : cast === 0 ? 'No votes' : 'Tied'}</span>
              {top && <span className="stat-note">{top.votes} votes · {pct(top.share)}</span>}
            </div>
          </section>

          <section className="panel" aria-labelledby="party-heading">
            <h2 id="party-heading">Votes per party</h2>
            <ul className="bars">
              {national.map((r) => (
                <li key={r.party}>
                  <span className="bar-name">{r.name}</span>
                  <span className="bar-track">
                    <span className="bar-fill" style={{ width: `${(r.votes / max) * 100}%`, background: r.colour }} />
                  </span>
                  <span className="bar-value">
                    <strong>{r.votes}</strong> · {pct(r.share)}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="prov-heading">
            <h2 id="prov-heading" className="section-title">Results by province</h2>
            <div className="province-grid">
              {results.provinces.map((p) => {
                const r = rows([p]);
                const w = winner(r);
                return (
                  <div key={p.province} className="panel province-card">
                    <div className="province-head">
                      <h3>{p.province}</h3>
                      <span className="hint">{p.votesCast} of {p.registered} voted</span>
                    </div>
                    <div className="stack" role="img" aria-label={r.map((x) => `${x.name} ${x.votes}`).join(', ')}>
                      {r.filter((x) => x.votes > 0).map((x) => (
                        <span key={x.party} style={{ width: pct(x.share), background: x.colour }} />
                      ))}
                    </div>
                    <p className="province-winner">
                      {w ? (
                        <>
                          <span className="swatch" style={{ background: w.colour }} aria-hidden="true" /> {w.name} won with {w.votes}{' '}
                          {w.votes === 1 ? 'vote' : 'votes'} ({pct(w.share)})
                        </>
                      ) : p.votesCast === 0 ? (
                        'No votes were cast'
                      ) : (
                        'Tied for first place'
                      )}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
