import { useEffect, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { logLostToken } from '../../lib/api';
import type { AppPath } from '../../lib/router';
import { PARTIES } from '../../types';
import { PartySymbol } from '../PartySymbol';
import { useVoterFlow } from '../VoterFlowContext';
import { VoterStepIndicator } from '../VoterStepIndicator';

interface BallotPageProps {
  navigate: (next: AppPath, options?: { replace?: boolean }) => void;
}

export function BallotPage({ navigate }: BallotPageProps) {
  const { state, dispatch, clearFailure } = useVoterFlow();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const idx = Number(event.key) - 1;
      if (idx >= 0 && idx < PARTIES.length && event.key === String(idx + 1)) {
        dispatch({ type: 'SELECT_PARTY', party: PARTIES[idx].code });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dispatch]);

  function handleContinue(e: FormEvent) {
    e.preventDefault();
    if (!state.selectedParty) {
      dispatch({
        type: 'SET_FIELD_ERRORS',
        errors: { party: 'Select one political party before continuing.' },
      });
      return;
    }
    dispatch({ type: 'GO_TO_CONFIRM' });
    navigate('/vote/confirm');
  }

  async function handleCancel() {
    if (state.terminalToken && state.ballotToken) {
      try {
        await logLostToken(state.terminalToken);
      } catch {
        // Still clear local state safely
      }
    }
    clearFailure();
    dispatch({ type: 'RESET_VOTER' });
    navigate('/vote/check-in', { replace: true });
  }

  return (
    <div className="max-w-2xl mx-auto py-4 sm:py-8 space-y-6 panel-enter">
      <VoterStepIndicator current="ballot" />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[#14532D]">
            Registration verified · Cast ballot
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1220]">
            {state.activeProvince?.name} Ballot
          </h1>
        </div>
        <p className="text-xs font-medium text-[#475569]">Select 1 party · Keys 1–4</p>
      </div>

      <form
        onSubmit={handleContinue}
        noValidate
        className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 space-y-7 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
      >
        <fieldset>
          <legend className="sr-only">Choose one political party</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {PARTIES.map((party, idx) => {
              const selected = state.selectedParty === party.code;
              return (
                <label
                  key={party.code}
                  className={`flex items-center gap-4 min-h-[96px] p-5 rounded-xl border transition-all cursor-pointer ${
                    selected
                      ? 'border-[#0F1F3D] bg-[#F8FAFC] ring-1 ring-[#0F1F3D]'
                      : 'border-[#E2E8F0] bg-white hover:border-[#94A3B8]'
                  }`}
                >
                  <input
                    type="radio"
                    name="party"
                    value={party.code}
                    checked={selected}
                    onChange={() =>
                      dispatch({ type: 'SELECT_PARTY', party: party.code })
                    }
                    className="h-5 w-5 accent-[#0F1F3D] shrink-0"
                  />
                  <PartySymbol party={party.code} size={46} className="shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-bold text-[#0B1220]">{party.name}</span>
                    <span className="block text-xs text-[#475569] mt-0.5 tabular-nums">
                      Option {idx + 1}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {state.fieldErrors.party && (
            <p role="alert" className="text-xs font-medium text-[#B3261E] mt-3">
              {state.fieldErrors.party}
            </p>
          )}
        </fieldset>

        <div className="pt-4 border-t border-[#E2E8F0] flex flex-col-reverse sm:flex-row items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => void handleCancel()}
            className="sm:w-auto w-full min-h-[44px] px-4 rounded-xl text-sm font-medium text-[#475569] hover:text-[#0B1220] hover:bg-[#F8FAFC] cursor-pointer"
          >
            Cancel and clear
          </button>
          <button
            type="submit"
            className="w-full sm:w-auto min-h-[48px] px-7 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            <span>Review choice</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
