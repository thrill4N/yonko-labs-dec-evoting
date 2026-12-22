import { AlertCircle, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import type { AppPath } from '../../lib/router';
import { useAuth } from '../AuthContext';
import { useVoterFlow } from '../VoterFlowContext';
import { VoterStepIndicator } from '../VoterStepIndicator';

interface RegistrationFailedPageProps {
  navigate: (next: AppPath, options?: { replace?: boolean }) => void;
}

export function RegistrationFailedPage({ navigate }: RegistrationFailedPageProps) {
  const { signOutUser } = useAuth();
  const { state, dispatch, failure, clearFailure, clearAllVoterMemory } = useVoterFlow();

  const info = failure || {
    code: 'VERIFICATION_FAILED',
    title: 'Registration verification failed',
    message: 'We could not verify your voter registration status. Please double-check your 13-digit ID and try again.',
    stage: 'checkin' as const,
  };

  function handleTryAgain() {
    clearFailure();
    dispatch({ type: 'RESET_VOTER' });
    navigate(state.terminalToken ? '/vote/check-in' : '/terminal/setup', { replace: true });
  }

  function handleReopenTerminal() {
    clearFailure();
    dispatch({ type: 'CHANGE_PROVINCE' });
    navigate('/terminal/setup', { replace: true });
  }

  async function handleFinishAndSignOut() {
    clearAllVoterMemory();
    await signOutUser();
    navigate('/', { replace: true });
  }

  return (
    <div className="max-w-lg mx-auto py-4 sm:py-8 space-y-6 panel-enter">
      <VoterStepIndicator current="registration" failed />

      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-10 space-y-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-[#FEF2F2] flex items-center justify-center text-[#B3261E]">
            {info.code === 'ALREADY_VOTED' ? (
              <ShieldAlert className="w-8 h-8" />
            ) : (
              <AlertCircle className="w-8 h-8" />
            )}
          </div>
          <p className="text-xs font-mono font-medium text-[#B3261E]">
            Registration status: Failed · {info.code}
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-[#0B1220]">{info.title}</h1>
          <p className="text-sm text-[#475569] leading-relaxed">{info.message}</p>
        </div>

        {info.code === 'NOT_REGISTERED' && (
          <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-4 space-y-1.5 text-sm text-[#0B1220]">
            <p className="font-semibold">Registered voters only</p>
            <p className="text-xs text-[#475569] leading-relaxed">
              Only registered voters can proceed to the ballot pages. Check that you entered all 13 digits correctly (including leading zeros) and try again. If your ID is not on the roll, contact a DEC polling official to complete registration.
            </p>
          </div>
        )}

        {info.code === 'WRONG_PROVINCE' && (
          <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-4 space-y-1.5 text-sm text-[#0B1220]">
            <p className="font-semibold">Check your assigned province</p>
            <p className="text-xs text-[#475569] leading-relaxed">
              Your identification number is registered in a different province than this terminal. You can try again with the right terminal or ask a polling official for assistance.
            </p>
          </div>
        )}

        {info.missingKeys && info.missingKeys.length > 0 && (
          <div className="pt-1 flex flex-wrap justify-center gap-1.5">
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

        <div className="space-y-3 pt-1">
          {info.stage === 'terminal' ? (
            <button
              type="button"
              onClick={handleReopenTerminal}
              className="w-full min-h-[48px] px-6 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Re-open polling terminal</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleTryAgain}
              className="w-full min-h-[48px] px-6 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Try again</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleFinishAndSignOut()}
            className="w-full min-h-[46px] px-6 rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold text-[#0B1220] hover:bg-[#F8FAFC] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4 text-[#475569]" />
            <span>Exit and sign out</span>
          </button>
        </div>
      </div>
    </div>
  );
}
