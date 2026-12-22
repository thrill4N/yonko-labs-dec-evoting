import { useEffect, useRef, type ReactNode } from 'react';
import { MapPin, Vote } from 'lucide-react';
import type { Province } from '../types';

interface Props {
  province: Province | null;
  /** Changes on every screen, so focus moves to the new heading for screen readers. */
  screenKey: string;
  children: ReactNode;
}

export function Layout({ province, screenKey, children }: Props) {
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    mainRef.current?.querySelector<HTMLElement>('h1')?.focus();
  }, [screenKey]);

  return (
    <div className="terminal">
      <header className="terminal-header">
        <span className="brand"><Vote size={22} aria-hidden="true" />DEC Voting Terminal</span>
        <span className={province ? 'province-chip' : 'province-chip unset'}>
          <MapPin size={16} aria-hidden="true" />
          Province: {province ?? 'not set'}
        </span>
      </header>
      <main ref={mainRef} className="terminal-main">
        {children}
      </main>
    </div>
  );
}
