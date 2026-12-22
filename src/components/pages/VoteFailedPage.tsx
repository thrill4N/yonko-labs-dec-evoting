import { useState } from 'react';
import { AlertCircle, ArrowLeft, RefreshCw, ShieldAlert } from 'lucide-react';
import { logLostToken } from '../../lib/api';
import type { AppPath } from '../../lib/router';
import { useVoterFlow } from '../VoterFlowContext';
import { VoterStepIndicator } from '../VoterStepIndicator';

interface VoteFailedPageProps {
  navigate: (next: AppPath, options?: { replace?: boolean }) => void;
}

export function VoteFailedPage({ navigate }: VoteFailedPageProps) {
  const { state, dispatch, failure, clearFailure } = useVoterFlow();
  const [logging, setLogging] = useState(false);
  const [logged, setLogged] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);

  const info = failure || {
    code: 'UNKNOWN_ERROR',
    title: 'Voting step could not be completed',
    message: 'Please return to check-in or ask a polling official for assistance.',
    stage: 'checkin' as const,
  };

  function handleRetryBallot() {
    clearFailure();
    navigate('/vote/confirm', { replace: true });
  }

  function handleReturnToCheckIn() {
    clearFailure();
    dispatch({ type: 'RESET_VOTER' });
    navigate(state.terminalToken ? '/vote/check-in' : '/terminal/setup', { replace: true });
  }

  function handleReopenTerminal() {
    clearFailure();
    dispatch({ type: 'CHANGE_PROVINCE' });
    navigate('/terminal/setup', { replace: true });
  }

  async function handleLogLostToken() {
    if (!state.terminalToken) return;
    setLogging(true);
    setLogError(null);
    try {
      await logLostToken(state.terminalToken);
      setLogged(true);
      dispatch({ type: 'LOST_TOKEN_LOGGED' });
    } catch (err) {
      setLogError(
        err instanceof Error
          ? err.message
          : 'Could not record the lost token right now. Please ask a polling official.'
      );
    } finally {
      setLogging(false);
    }
  }

  return (
    <div className="max-w-lg mx-auto py-4 sm:py-8 space-y-6 panel-enter">
      <VoterStepIndicator current="status" failed />

      <div className="w-full bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-10 space-y-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-[#FEF2F2] flex items-center justify-center text-[#B3261E]">
            {info.stage === 'ballot' ? (
              <ShieldAlert className="w-8 h-8" />
            ) : (
              <AlertCircle className="w-8 h-8" />
            )}
          </div>
          <p className="text-xs font-mono font-medium text-[#475569]">{info.code}</p>
          <h1 className="text-2xl font-bold tracking-tight text-[#0B1220]">{info.title}</h1>
          <p className="text-sm text-[#475569] leading-relaxed">{info.message}</p>
        </div>

        {info.code === 'NOT_REGISTERED' && (
          <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-4 space-y-1.5 text-sm text-[#0B1220]">
            <p className="font-semibold">Registration required before voting</p>
            <p className="text-xs text-[#475569] leading-relaxed">
              Only registered voters can open the ballot pages. Self-service registration is not available inside this voting terminal — please visit a Democracy Land Electoral Commission (DEC) polling official to verify or complete your registration before checking in again.
            </p>
          </div>
        )}

        {info.missingKeys && info.missingKeys.length > 0 && (
          <div className="pt-2 flex flex-wrap justify-center gap-1.5">
            {info.missingKeys.map((k) => (
              <code
                key={k}
                className="px-2 py-1 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-mono text-[#0B1220]"
              >
                {k}
              </code>
            ))}
          </div>
        )}

        {logged && (
          <p
            role="status"
            className="rounded-xl border border-[#14532D]/25 bg-[#E8F3EC]/70 p-3.5 text-xs font-medium text-[#14532D] text-center"
          >
            Lost token recorded by province and time only. No voter ID, hash, or party choice was saved.
          </p>
        )}

        {logError && (
          <p
            role="alert"
            className="rounded-xl border border-[#B3261E]/25 bg-[#FEF2F2] p-3.5 text-xs font-medium text-[#B3261E] text-center"
          >
            {logError}
          </p>
        )}

        <div className="pt-2 space-y-3">
          {info.stage === 'ballot' && info.canRetrySameToken && state.ballotToken && (
            <button
              type="button"
              onClick={handleRetryBallot}
              className="w-full min-h-[48px] px-6 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry with same ballot token</span>
            </button>
          )}

          {info.stage === 'ballot' && info.canLogLostToken && !logged && state.terminalToken && (
            <button
              type="button"
              disabled={logging}
              onClick={() => void handleLogLostToken()}
              className="w-full min-h-[48px] px-6 rounded-xl border border-[#B3261E]/35 text-[#B3261E] text-sm font-semibold hover:bg-[#FEF2F2] disabled:opacity-60 cursor-pointer"
            >
              {logging ? 'Recording notice…' : 'Log lost token'}
            </button>
          )}

          {info.stage === 'terminal' ? (
            <button
              type="button"
              onClick={handleReopenTerminal}
              className="w-full min-h-[48px] px-6 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] cursor-pointer"
            >
              Re-open polling terminal
            </button>
          ) : (
            <button
              type="button"
              onClick={handleReturnToCheckIn}
              className={`w-full min-h-[48px] px-6 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer ${
                info.stage === 'ballot' && info.canRetrySameToken && state.ballotToken
                  ? 'border border-[#E2E8F0] bg-white text-[#0B1220] hover:bg-[#F8FAFC]'
                  : 'bg-[#0F1F3D] text-white hover:bg-[#0B1220]'
              }`}
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Return to voter check-in</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
