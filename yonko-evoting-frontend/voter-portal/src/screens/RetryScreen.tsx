import { LoaderCircle, WifiOff } from 'lucide-react';

interface Props {
  attempt: number;
  maxAttempts: number;
  failed: boolean;
  onReset: () => void;
}

export function RetryScreen({ attempt, maxAttempts, failed, onReset }: Props) {
  if (failed) {
    return (
      <div className="card">
        <WifiOff className="alert-icon" size={56} strokeWidth={2.25} aria-hidden="true" />
        <h1 tabIndex={-1}>We couldn’t record your vote</h1>
        <p className="lead">Please call the polling official. Don’t leave the terminal.</p>
        <p className="hint">This has been logged for an official to review. The log holds only the province and time.</p>
        <button className="btn" type="button" onClick={onReset}>Official: return to start</button>
      </div>
    );
  }
  return (
    <div className="card">
      <p className="status" role="status">
        <LoaderCircle className="spin" size={20} aria-hidden="true" /> Retrying… attempt {attempt} of {maxAttempts}
      </p>
      <h1 tabIndex={-1}>Connection lost. Your vote hasn’t been confirmed yet.</h1>
      <p className="lead">Please stay at the terminal. We’re resending your vote now. You don’t need to choose again.</p>
    </div>
  );
}
