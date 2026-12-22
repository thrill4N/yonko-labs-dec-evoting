import { CircleCheckBig } from 'lucide-react';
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
      <CircleCheckBig className="done-icon" size={72} strokeWidth={2} aria-hidden="true" />
      <h1 tabIndex={-1}>Thank you. Your vote has been recorded.</h1>
      <p className="hint" aria-live="polite">This screen resets for the next voter in {left} seconds.</p>
      <button className="btn primary" type="button" onClick={onNext}>Next voter</button>
    </div>
  );
}
