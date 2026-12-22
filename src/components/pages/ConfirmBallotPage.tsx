import { useRef } from 'react';
import { ArrowLeft, RefreshCw, ShieldCheck } from 'lucide-react';
import { castBallot } from '../../lib/api';
import type { AppPath } from '../../lib/router';
import { ApiClientError, PARTIES, type PartyCode } from '../../types';
import { PartySymbol } from '../PartySymbol';
import { useVoterFlow } from '../VoterFlowContext';
import { VoterStepIndicator } from '../VoterStepIndicator';

interface ConfirmBallotPageProps {
  navigate: (next: AppPath, options?: { replace?: boolean }) => void;
}

export function ConfirmBallotPage({ navigate }: ConfirmBallotPageProps) {
  const { state, dispatch, setFailure, clearFailure } = useVoterFlow();
  const inFlightRef = useRef(false);
  const chosenParty = PARTIES.find((p) => p.code === state.selectedParty) || null;

  async function handleCastBallot() {
    if (!state.terminalToken || !state.ballotToken || !state.selectedParty) {
      setFailure({
        code: 'MISSING_BALLOT_TOKEN',
        title: 'Ballot session unavailable',
        message: 'Ask a polling official for assistance before starting a new check-in.',
        stage: 'checkin',
      });
      navigate('/vote/failed', { replace: true });
      return;
    }

    if (!state.confirmedFinal) {
      dispatch({
        type: 'SET_FIELD_ERRORS',
        errors: {
          confirm: 'Tick the confirmation checkbox to confirm your vote is final and anonymous.',
        },
      });
      return;
    }
    if (inFlightRef.current) return;

    clearFailure();
    inFlightRef.current = true;
    dispatch({ type: 'SET_SUBMITTING', submitting: true });
    try {
      await castBallot(state.terminalToken, state.ballotToken, state.selectedParty as PartyCode);
      dispatch({ type: 'BALLOT_RECORDED' });
      navigate('/vote/success', { replace: true });
    } catch (err) {
      const isExpired =
        err instanceof ApiClientError &&
        (err.code === 'TOKEN_EXPIRED' || err.code === 'INVALID_TOKEN');

      dispatch({
        type: 'INCREMENT_RETRY',
        alert: {
          tone: 'warning',
          title: isExpired ? 'Ballot token expired' : 'Submission not confirmed',
          message:
            err instanceof ApiClientError
              ? err.message
              : 'The connection dropped before confirmation.',
        },
      });

      setFailure({
        code: err instanceof ApiClientError ? err.code : 'NETWORK_ERROR',
        title: isExpired ? 'Ballot token expired' : 'Vote submission could not be confirmed',
        message: isExpired
          ? 'Your one-time ballot token expired before the vote could be saved. Log this lost token so a polling official can record it by province and time only.'
          : `${
              err instanceof ApiClientError
                ? err.message
                : 'The server response was interrupted.'
            } Your original one-time ballot token is still held safely in memory — retry without creating a duplicate vote.`,
        missingKeys: err instanceof ApiClientError ? err.missingKeys : undefined,
        stage: 'ballot',
        canRetrySameToken: !isExpired,
        canLogLostToken: isExpired || state.retryCount >= 2,
      });
      navigate('/vote/failed', { replace: true });
    } finally {
      inFlightRef.current = false;
    }
  }

  if (!chosenParty) return null;

  return (
    <div className="max-w-xl mx-auto py-4 sm:py-8 space-y-6 panel-enter">
      <VoterStepIndicator current="ballot" />

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-[#475569]">
          Confirm ballot · {state.activeProvince?.name}
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1220]">
          Confirm your ballot
        </h1>
        <p className="text-sm text-[#475569]">
          Once cast, your vote cannot be viewed or changed.
        </p>
      </div>

      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 space-y-7 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="pb-6 border-b border-[#E2E8F0] flex items-center gap-5">
          <PartySymbol party={chosenParty.code} size={56} className="shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#475569]">Selected party</p>
            <p className="text-2xl font-bold text-[#0B1220] mt-0.5">{chosenParty.name}</p>
          </div>
        </div>

        <div className="space-y-2">
          <label className="flex items-start gap-3.5 cursor-pointer">
            <input
              type="checkbox"
              checked={state.confirmedFinal}
              onChange={(e) =>
                dispatch({ type: 'SET_CONFIRMED_FINAL', confirmed: e.target.checked })
              }
              className="mt-0.5 h-5 w-5 rounded accent-[#0F1F3D] shrink-0"
            />
            <span className="text-sm text-[#0B1220] leading-relaxed">
              I confirm that <strong>{chosenParty.name}</strong> is my choice and understand my vote is final and anonymous.
            </span>
          </label>
          {state.fieldErrors.confirm && (
            <p role="alert" className="text-xs font-medium text-[#B3261E] pl-8">
              {state.fieldErrors.confirm}
            </p>
          )}
        </div>

        <div className="pt-4 border-t border-[#E2E8F0] flex flex-col-reverse sm:flex-row gap-3">
          <button
            type="button"
            disabled={state.submitting}
            onClick={() => {
              dispatch({ type: 'BACK_TO_BALLOT' });
              navigate('/vote/ballot', { replace: true });
            }}
            className="sm:w-auto w-full min-h-[48px] px-5 rounded-xl border border-[#E2E8F0] bg-white text-sm font-medium text-[#0B1220] hover:bg-[#F8FAFC] disabled:opacity-60 inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Go back</span>
          </button>
          <button
            type="button"
            disabled={state.submitting}
            onClick={() => void handleCastBallot()}
            className="flex-1 min-h-[48px] px-6 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            {state.submitting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Submitting ballot…</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                <span>Cast ballot</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
