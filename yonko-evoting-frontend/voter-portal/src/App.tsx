import { useCallback, useState } from 'react';
import { Layout } from './components/Layout';
import { api, usingMock } from './api/client';
import type { PartyId, RejectionReason, TerminalSession } from './types';
import { SetupScreen } from './screens/SetupScreen';
import { EnterIdScreen } from './screens/EnterIdScreen';
import { RejectedScreen } from './screens/RejectedScreen';
import { BallotScreen } from './screens/BallotScreen';
import { ConfirmScreen } from './screens/ConfirmScreen';
import { DoneScreen } from './screens/DoneScreen';
import { RetryScreen } from './screens/RetryScreen';
import { ModeScreen } from './screens/ModeScreen';

type Screen =
  | { name: 'setup' }
  | { name: 'mode' }
  | { name: 'enterId' }
  | { name: 'rejected'; reason: RejectionReason }
  | { name: 'ballot' }
  | { name: 'confirm'; party: PartyId }
  | { name: 'retry'; attempt: number; failed: boolean }
  | { name: 'done' };

interface Ballot {
  token: string;
  expiresAt: number;
}

const MAX_ATTEMPTS = 3;
const SESSION_KEY = 'dec-terminal';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Only the terminal's own setup survives a page reload. Nothing about a voter
// is ever written to browser storage (FR-2.5).
function loadSession(): TerminalSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as TerminalSession) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [session, setSession] = useState<TerminalSession | null>(loadSession);
  const [screen, setScreen] = useState<Screen>(session ? { name: 'mode' } : { name: 'setup' });
  const [ballot, setBallot] = useState<Ballot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Clears every trace of the last voter and returns to Enter ID.
  const resetForNextVoter = useCallback(() => {
    setBallot(null);
    setError(null);
    setBusy(false);
    setScreen({ name: 'enterId' });
  }, []);

  function handleSetup(s: TerminalSession) {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
    } catch {
      /* storage unavailable: the terminal still works until reload */
    }
    setSession(s);
    setScreen({ name: 'mode' });
  }

  async function handleCheckIn(idNumber: string) {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.checkIn(session, idNumber);
      if (result.ok) {
        setBallot({ token: result.ballotToken, expiresAt: Date.parse(result.expiresAt) });
        setScreen({ name: 'ballot' });
      } else {
        setScreen({ name: 'rejected', reason: result.reason });
      }
    } catch {
      setError('We couldn’t reach the server. Please try again or call the polling official.');
    } finally {
      setBusy(false);
    }
  }

  // FR-2.6: keep the same token and retry while it is still valid.
  async function handleConfirm(party: PartyId) {
    if (!session || !ballot) return;
    setBusy(true);
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (attempt > 1) {
        setScreen({ name: 'retry', attempt, failed: false });
        await sleep(1500 * (attempt - 1));
      }
      if (Date.now() > ballot.expiresAt) break;
      const result = await api.castBallot(session, ballot.token, party);
      if (result.ok) {
        setBallot(null); // the token is spent; forget it straight away
        setBusy(false);
        setScreen({ name: 'done' });
        return;
      }
      if (result.kind !== 'network') break;
    }
    await api.reportLostToken(session);
    setBallot(null);
    setBusy(false);
    setScreen({ name: 'retry', attempt: MAX_ATTEMPTS, failed: true });
  }

  let body;
  switch (screen.name) {
    case 'setup':
      body = <SetupScreen onReady={handleSetup} />;
      break;
    case 'mode':
      body = <ModeScreen province={session!.province} onCastVotes={resetForNextVoter} />;
      break;
    case 'enterId':
      body = <EnterIdScreen busy={busy} error={error} onSubmit={handleCheckIn} onMenu={() => setScreen({ name: 'mode' })} />;
      break;
    case 'rejected':
      body = <RejectedScreen reason={screen.reason} province={session!.province} onBack={resetForNextVoter} />;
      break;
    case 'ballot':
      body = <BallotScreen onChoose={(party) => setScreen({ name: 'confirm', party })} />;
      break;
    case 'confirm':
      body = (
        <ConfirmScreen
          party={screen.party}
          busy={busy}
          onBack={() => setScreen({ name: 'ballot' })}
          onConfirm={() => handleConfirm(screen.party)}
        />
      );
      break;
    case 'retry':
      body = <RetryScreen attempt={screen.attempt} maxAttempts={MAX_ATTEMPTS} failed={screen.failed} onReset={resetForNextVoter} />;
      break;
    case 'done':
      body = <DoneScreen onNext={resetForNextVoter} />;
      break;
  }

  return (
    <Layout province={session?.province ?? null} screenKey={JSON.stringify(screen)}>
      {body}
      {usingMock && <p className="demo-banner">Demo mode: no backend. See README for demo IDs.</p>}
    </Layout>
  );
}
