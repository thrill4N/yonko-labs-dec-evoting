import { ArrowLeft } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api, usingMock } from '../api/client';
import { useAuth } from '../auth';

export function LoginPage() {
  const { analyst, setAnalyst } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [analystId, setAnalystId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);

  if (analyst) return <Navigate to="/overview" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!analystId.trim() || !password) {
      setError('Enter your analyst ID and password.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.login(analystId.trim(), password);
      if (result.ok) {
        setAnalyst(result.analyst);
        const from = (location.state as { from?: string } | null)?.from;
        navigate(from && from !== '/login' ? from : '/overview', { replace: true });
        return;
      }
      setPassword('');
      if (result.reason === 'locked') {
        setLocked(true);
        setError('This account is locked after 5 failed sign-ins. Ask an administrator to unlock it.');
      } else {
        // Same message whether the ID or the password was wrong, so IDs can't be guessed.
        setError(`Analyst ID or password is incorrect. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? 'try' : 'tries'} left before the account locks.`);
      }
    } catch {
      setError('Couldn’t reach the server. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit} noValidate>
        <p className="eyebrow">DEC Results</p>
        <h1>Analyst sign-in</h1>
        <label className="field">
          Analyst ID
          <input value={analystId} onChange={(e) => setAnalystId(e.target.value)} autoComplete="username" placeholder="e.g. AN4829K1" disabled={locked} />
        </label>
        <label className="field">
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" disabled={locked} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary" type="submit" disabled={busy || locked}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="hint">Only registered analysts can view results. Every sign-in is logged.</p>
        <a className="back-link" href={import.meta.env.VITE_VOTER_URL ?? (import.meta.env.DEV ? 'http://localhost:5173/' : '/')}><ArrowLeft size={14} aria-hidden="true" />Back to the voting terminal</a>
        {usingMock && <p className="demo">Demo mode: sign in with AN4829K1 / demo-pass</p>}
      </form>
    </div>
  );
}
