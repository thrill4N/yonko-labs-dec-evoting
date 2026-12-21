import { useEffect, useState } from 'react';

const RESET_SECONDS = 10;

// No party name here, so the next person in line can't see it (FR-2.5).
export function DoneScreen({ onNext }: { onNext: () => void }) {
  const [left, setLeft] = useState(RESET_SECONDS);

  useEffect(() => {
    if (left <= 0) {
      onNext();
      return;
    }
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left, onNext]);

  return (
    <div className="card center">
      <svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true">
        <circle cx="36" cy="36" r="33" fill="none" stroke="currentColor" strokeWidth="4" />
        <path d="M22 37 L32 47 L51 27" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <h1 tabIndex={-1}>Thank you. Your vote has been recorded.</h1>
      <p className="hint" aria-live="polite">This screen resets for the next voter in {left} seconds.</p>
      <button className="btn primary" type="button" onClick={onNext}>Next voter</button>
    </div>
  );
}
