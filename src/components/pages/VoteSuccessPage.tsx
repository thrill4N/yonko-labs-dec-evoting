import { useCallback, useState } from 'react';
import { CheckCircle2, LogOut, RotateCcw, ShieldCheck } from 'lucide-react';
import type { AppPath } from '../../lib/router';
import { useAuth } from '../AuthContext';
import { useVoterFlow } from '../VoterFlowContext';
import { VoterStepIndicator } from '../VoterStepIndicator';

interface VoteSuccessPageProps {
  navigate: (next: AppPath, options?: { replace?: boolean }) => void;
}

export function VoteSuccessPage({ navigate }: VoteSuccessPageProps) {
  const { signOutUser } = useAuth();
  const { state, dispatch, clearFailure, clearAllVoterMemory } = useVoterFlow();
  const [finishing, setFinishing] = useState(false);

  const handleRestartVoting = useCallback(() => {
    clearFailure();
    dispatch({ type: 'RESET_VOTER' });
    navigate(state.terminalToken ? '/vote/check-in' : '/terminal/setup', { replace: true });
  }, [clearFailure, dispatch, navigate, state.terminalToken]);

  const handleFinishVoting = useCallback(async () => {
    setFinishing(true);
    clearAllVoterMemory();
    await signOutUser();
    navigate('/', { replace: true });
  }, [clearAllVoterMemory, navigate, signOutUser]);

  return (
    <div className="max-w-lg mx-auto py-4 sm:py-8 space-y-6 panel-enter">
      <VoterStepIndicator current="status" />

      <div className="w-full bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-10 text-center space-y-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="w-16 h-16 mx-auto rounded-2xl bg-[#E8F3EC] flex items-center justify-center text-[#14532D]">
          <CheckCircle2 className="w-8 h-8" />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-[#14532D]">Vote status: Captured</p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1220]">
            Vote captured successfully
          </h1>
          <p className="text-sm text-[#475569] leading-relaxed max-w-sm mx-auto">
            Your ballot has been recorded anonymously. For your privacy, no receipt, identification number, or party choice is shown or saved.
          </p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs text-[#475569] inline-flex items-center justify-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#14532D] shrink-0" />
          <span>Session cleared · Vote stored separately from voter identity</span>
        </div>

        <div className="pt-2 space-y-3">
          <button
            type="button"
            disabled={finishing}
            onClick={() => void handleFinishVoting()}
            className="w-full min-h-[48px] px-6 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>{finishing ? 'Signing out…' : 'Finish voting'}</span>
          </button>

          <button
            type="button"
            disabled={finishing}
            onClick={handleRestartVoting}
            className="w-full min-h-[46px] px-6 rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold text-[#0B1220] hover:bg-[#F8FAFC] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4 text-[#475569]" />
            <span>Restart voting (next voter)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
