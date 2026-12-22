import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { usingMock } from '../api/client';
import { PROVINCES, type ElectionState } from '../types';
import { ElectionControl } from './ElectionControl';
import { useElection } from '../hooks/useElection';

export interface ShellContext {
  election: ElectionState | null;
}

export function Shell() {
  const { analyst, signOut } = useAuth();
  const navigate = useNavigate();
  const { election, setElection } = useElection();

  async function handleSignOut() {
    await signOut();
    navigate('/login', { replace: true });
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="logo">
          DEC Results
          <span>Analyst dashboard</span>
        </div>
        <nav aria-label="Main">
          <NavLink to="/overview">Overview</NavLink>
          <p className="nav-group">Provinces</p>
          {PROVINCES.map((p) => (
            <NavLink key={p} to={`/provinces/${p}`} className="sub">
              {p}
            </NavLink>
          ))}
          <NavLink to="/audit">Audit &amp; integrity</NavLink>
        </nav>
        <ElectionControl election={election} onChange={setElection} />
        <div className="sidebar-foot">
          <span className="who">Signed in as {analyst?.analystId}</span>
          <button type="button" className="btn ghost" onClick={handleSignOut}>Sign out</button>
          {usingMock && <span className="demo">Demo mode: simulated votes</span>}
        </div>
      </aside>
      <main className="content">
        <Outlet context={{ election } satisfies ShellContext} />
      </main>
    </div>
  );
}
