import { useState } from 'react';
import { ArrowRight, CheckCircle2, RotateCcw, ShieldCheck } from 'lucide-react';
import { logLostToken } from '../../lib/api';
import type { AppPath } from '../../lib/router';
import { useVoterFlow } from '../VoterFlowContext';
import { VoterStepIndicator } from '../VoterStepIndicator';

interface RegistrationVerifiedPageProps {
  navigate: (next: AppPath, options?: { replace?: boolean }) => void;
}

export function RegistrationVerifiedPage({ navigate }: RegistrationVerifiedPageProps) {
  const { state, dispatch, clearFailure } = useVoterFlow();
  const [cancelling, setCancelling] = useState(false);

  function handleProceedToVote() {
    clearFailure();
    dispatch({ type: 'PROCEED_TO_BALLOT' });
    navigate('/vote/ballot', { replace: true });
  }

  async function handleCancelAndRestart() {
    setCancelling(true);
    try {
      if (state.terminalToken && state.ballotToken) {
        await logLostToken(state.terminalToken);
      }
    } catch {
      // Always allow clearing local voter state safely
    } finally {
      setCancelling(false);
    }
    clearFailure();
    dispatch({ type: 'RESET_VOTER' });
    navigate(state.terminalToken ? '/vote/check-in' : '/terminal/setup', { replace: true });
  }

  return (
    <div className="max-w-lg mx-auto py-4 sm:py-8 space-y-6 panel-enter">
      <VoterStepIndicator current="registration" />

      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-10 space-y-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-[#E8F3EC] flex items-center justify-center text-[#14532D]">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <p className="text-xs font-semibold text-[#14532D]">Registration status: Verified</p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1220]">
            Eligible to vote
          </h1>
          <p className="text-sm text-[#475569] leading-relaxed max-w-sm">
            The system confirmed that your identification number is registered for this province and has not yet cast a ballot.
          </p>
        </div>

        <dl className="border-y border-[#E2E8F0] py-4 space-y-2.5 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-[#475569]">Assigned province</dt>
            <dd className="font-semibold text-[#0B1220]">
              {state.activeProvince?.name || 'Verified'}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-[#475569]">Ballot eligibility</dt>
            <dd className="font-semibold text-[#14532D]">Approved · Single-use token ready</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-[#475569]">Voter privacy</dt>
            <dd className="font-medium text-[#0B1220] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#14532D]" />
              <span>ID cleared from memory</span>
            </dd>
          </div>
        </dl>

        <div className="space-y-3">
          <button
            type="button"
            disabled={cancelling}
            onClick={handleProceedToVote}
            className="w-full min-h-[48px] px-6 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Proceed to vote</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={cancelling}
            onClick={() => void handleCancelAndRestart()}
            className="w-full min-h-[46px] px-6 rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold text-[#0B1220] hover:bg-[#F8FAFC] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4 text-[#475569]" />
            <span>{cancelling ? 'Resetting…' : 'Cancel and start over'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
