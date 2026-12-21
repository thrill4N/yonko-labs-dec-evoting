import { useState, type FormEvent } from 'react';
import { PROVINCES, type Province, type TerminalSession } from '../types';
import { api } from '../api/client';

export function SetupScreen({ onReady }: { onReady: (session: TerminalSession) => void }) {
  const [province, setProvince] = useState<Province | ''>('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!province) return setError('Choose a province.');
    if (!pin) return setError('Enter the official PIN.');
    setBusy(true);
    setError(null);
    try {
      onReady(await api.setupTerminal(province, pin));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed. Try again.');
      setPin('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit} noValidate>
      <p className="eyebrow">Polling official only</p>
      <h1 tabIndex={-1}>Set up this terminal</h1>
      <label className="field">
        Province
        <select value={province} onChange={(e) => setProvince(e.target.value as Province)} required>
          <option value="">Choose a province</option>
          {PROVINCES.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
      </label>
      <label className="field">
        Official PIN
        <input type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} required />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" type="submit" disabled={busy}>
        {busy ? 'Checking…' : 'Save and open voting'}
      </button>
      <p className="hint">Every change is written to the audit log.</p>
    </form>
  );
}
