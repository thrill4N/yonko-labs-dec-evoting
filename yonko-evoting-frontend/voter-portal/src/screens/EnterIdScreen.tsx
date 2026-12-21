import { useState, type FormEvent } from 'react';

interface Props {
  busy: boolean;
  error: string | null;
  onSubmit: (idNumber: string) => void;
  /** Back to the official's menu (Cast vote / View analytics). */
  onMenu: () => void;
}

export function EnterIdScreen({ busy, error, onSubmit, onMenu }: Props) {
  // Kept as a string so IDs that start with 0 keep their leading zero.
  const [idNumber, setIdNumber] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{13}$/.test(idNumber)) {
      setLocalError('Enter all 13 digits of your ID number.');
      return;
    }
    setLocalError(null);
    onSubmit(idNumber);
  }

  const shown = localError ?? error;
  return (
    <form className="card" onSubmit={submit} noValidate>
      <h1 tabIndex={-1}>Welcome. Enter your ID number to vote.</h1>
      <label className="field">
        13-digit ID number
        <input
          className="id-input"
          inputMode="numeric"
          autoComplete="off"
          maxLength={13}
          value={idNumber}
          onChange={(e) => setIdNumber(e.target.value.replace(/\D/g, ''))}
          aria-describedby="id-help"
          aria-invalid={shown ? true : undefined}
        />
      </label>
      <p id="id-help" className="hint">Show your photo ID to the polling official first.</p>
      {shown && <p className="error" role="alert">{shown}</p>}
      <button className="btn primary" type="submit" disabled={busy}>
        {busy ? 'Checking…' : 'Continue'}
      </button>
      <button className="link-btn" type="button" onClick={onMenu}>Official menu</button>
    </form>
  );
}
