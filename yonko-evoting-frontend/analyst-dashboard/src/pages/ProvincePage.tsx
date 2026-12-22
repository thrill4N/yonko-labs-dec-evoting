import { Navigate, useOutletContext, useParams } from 'react-router-dom';
import { useLiveResults } from '../hooks/useLiveResults';
import { Kpi, LiveBadge } from '../components/Kpi';
import type { ShellContext } from '../components/Shell';
import { PartyBarChart } from '../components/PartyBarChart';
import { ShareDonut } from '../components/ShareDonut';
import { leader, partyRows, pct } from '../results';
import { PROVINCES, type Province } from '../types';

export function ProvincePage() {
  const { province } = useParams();
  const { results, live, error } = useLiveResults();
  const { election } = useOutletContext<ShellContext>();
  if (!PROVINCES.includes(province as Province)) return <Navigate to="/overview" replace />;
  if (!results) return <p className="loading">{error ?? 'Loading results…'}</p>;

  const p = results.provinces.find((x) => x.province === province)!;
  const rows = partyRows([p]);
  const l = leader(rows);
  const rate = p.registered ? p.votesCast / p.registered : 0;
  const margin = rows.length > 1 ? rows[0].votes - rows[1].votes : 0;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>{p.province}</h1>
          <p className="muted">{election?.status === 'closed' ? 'Final province results' : 'Province results'}</p>
        </div>
        <LiveBadge live={live} updatedAt={results.updatedAt} closedAt={election?.status === 'closed' ? election.closedAt : null} />
      </header>

      <section className="kpis" aria-label="Key figures">
        <Kpi label="Votes cast" value={p.votesCast} note={`of ${p.registered} registered`} />
        <Kpi label="Turnout" value={pct(rate)} />
        <Kpi label="Leading party" value={l ? l.name : 'Tied'} note={l ? `ahead by ${margin} ${margin === 1 ? 'vote' : 'votes'}` : undefined} />
        <Kpi label="Still to vote" value={p.registered - p.votesCast} />
      </section>

      <div className="grid-2">
        <section className="panel">
          <h2>Votes per party</h2>
          <PartyBarChart rows={rows} />
        </section>
        <section className="panel">
          <h2>Share of the vote</h2>
          <ShareDonut rows={rows} centre={`${p.votesCast} votes`} />
        </section>
      </div>

      <section className="panel">
        <h2>Turnout</h2>
        <div className="meter" role="img" aria-label={`Turnout ${pct(rate)}`}>
          <span style={{ width: pct(rate) }} />
        </div>
        <p className="muted">{p.votesCast} of {p.registered} registered voters in {p.province} have voted.</p>
      </section>
    </>
  );
}
