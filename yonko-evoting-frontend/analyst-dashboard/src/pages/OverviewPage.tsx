import { Link, useOutletContext } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useLiveResults } from '../hooks/useLiveResults';
import { Kpi, LiveBadge } from '../components/Kpi';
import type { ShellContext } from '../components/Shell';
import { PartyBarChart } from '../components/PartyBarChart';
import { ShareDonut } from '../components/ShareDonut';
import { leader, partyRows, pct, turnout } from '../results';
import { PARTIES } from '../parties';

export function OverviewPage() {
  const { results, live, error } = useLiveResults();
  const { election } = useOutletContext<ShellContext>();
  if (!results) return <p className="loading">{error ?? 'Loading results…'}</p>;

  const national = partyRows(results.provinces);
  const t = turnout(results.provinces);
  const lead = leader(national);

  // One row per province, one column per party, for the grouped chart.
  const byProvince = results.provinces.map((p) => ({
    province: p.province,
    ...Object.fromEntries(p.parties.map((r) => [r.party, r.votes])),
  }));

  return (
    <>
      <header className="page-head">
        <div>
          <h1>{election?.status === 'closed' ? 'Final results' : 'National overview'}</h1>
          <p className="muted">All four provinces combined{election?.status === 'not_open' ? ' · voting hasn’t opened yet' : ''}</p>
        </div>
        <LiveBadge live={live} updatedAt={results.updatedAt} closedAt={election?.status === 'closed' ? election.closedAt : null} />
      </header>
      {error && <p className="error">{error}</p>}

      <section className="kpis" aria-label="Key figures">
        <Kpi label="Votes cast" value={t.cast} note={`of ${t.registered} registered`} />
        <Kpi label="Turnout" value={pct(t.rate)} />
        <Kpi label="Leading party" value={lead ? lead.name : 'Tied'} note={lead ? `${lead.votes} votes · ${pct(lead.share)}` : election?.status === 'closed' ? 'Tied for first place' : 'No single leader yet'} />
        <Kpi label="Provinces reporting" value={`${results.provinces.filter((p) => p.votesCast > 0).length} / ${results.provinces.length}`} />
      </section>

      <div className="grid-2">
        <section className="panel">
          <h2>Votes per party</h2>
          <PartyBarChart rows={national} />
        </section>
        <section className="panel">
          <h2>Share of the vote</h2>
          <ShareDonut rows={national} centre={`${t.cast} votes`} />
        </section>
      </div>

      <section className="panel">
        <h2>Votes by province</h2>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={byProvince} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
            <CartesianGrid vertical={false} stroke="#e4e1d8" />
            <XAxis dataKey="province" tick={{ fill: '#14213d', fontSize: 13 }} axisLine={false} tickLine={false} />
            <YAxis allowDecimals={false} tick={{ fill: '#4a5568', fontSize: 12 }} axisLine={false} tickLine={false} />
            <Tooltip cursor={{ fill: 'rgba(20,33,61,0.05)' }} />
            <Legend formatter={(v: string) => <span style={{ color: '#14213d', fontSize: 13 }}>{v}</span>} />
            {PARTIES.map((p) => (
              <Bar key={p.id} dataKey={p.id} name={p.name} fill={p.colour} radius={[3, 3, 0, 0]} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </section>

      <section className="panel">
        <h2>Province ranking</h2>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Province</th>
              <th scope="col">Leading party</th>
              <th scope="col" className="num">Votes cast</th>
              <th scope="col" className="num">Turnout</th>
              <th scope="col"><span className="sr-only">Open</span></th>
            </tr>
          </thead>
          <tbody>
            {results.provinces.map((p) => {
              const rows = partyRows([p]);
              const l = leader(rows);
              return (
                <tr key={p.province}>
                  <th scope="row">{p.province}</th>
                  <td>
                    {l ? (
                      <>
                        <span className="swatch" style={{ background: l.colour }} aria-hidden="true" /> {l.name}
                      </>
                    ) : (
                      'Tied'
                    )}
                  </td>
                  <td className="num">{p.votesCast}</td>
                  <td className="num">{pct(p.registered ? p.votesCast / p.registered : 0)}</td>
                  <td><Link to={`/provinces/${p.province}`}>View</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
