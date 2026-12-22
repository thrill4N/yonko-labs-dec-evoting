import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Delete, Keyboard } from 'lucide-react';
import { checkInVoter } from '../../lib/api';
import type { AppPath } from '../../lib/router';
import { ApiClientError } from '../../types';
import { useVoterFlow } from '../VoterFlowContext';
import { VoterStepIndicator } from '../VoterStepIndicator';

interface VoterCheckInPageProps {
  navigate: (next: AppPath, options?: { replace?: boolean }) => void;
}

function formatIdPreview(digits: string): string {
  const padded = digits.padEnd(13, '•');
  return `${padded.slice(0, 5)}  ${padded.slice(5, 10)}  ${padded.slice(10, 13)}`;
}

export function VoterCheckInPage({ navigate }: VoterCheckInPageProps) {
  const { state, dispatch, setFailure, clearFailure } = useVoterFlow();
  const [showKeypad, setShowKeypad] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function handleChange(raw: string) {
    const hasNonDigit = /[^0-9]/.test(raw);
    const digitsOnly = raw.replace(/\D/g, '').slice(0, 13);
    dispatch({
      type: 'SET_VOTER_ID',
      voterId: digitsOnly,
      error: hasNonDigit ? 'Only digits (0–9) are accepted. Other characters were ignored.' : undefined,
    });
  }

  function handleKeypadPress(key: string) {
    if (key === 'clear') {
      dispatch({ type: 'SET_VOTER_ID', voterId: '', error: undefined });
      return;
    }
    if (key === 'back') {
      dispatch({
        type: 'SET_VOTER_ID',
        voterId: state.voterId.slice(0, -1),
        error: undefined,
      });
      return;
    }
    if (state.voterId.length < 13) {
      dispatch({
        type: 'SET_VOTER_ID',
        voterId: `${state.voterId}${key}`,
        error: undefined,
      });
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    clearFailure();

    if (!state.voterId) {
      dispatch({
        type: 'SET_FIELD_ERRORS',
        errors: { voterId: 'Enter your 13-digit identification number.' },
      });
      return;
    }
    if (!/^\d{13}$/.test(state.voterId)) {
      dispatch({
        type: 'SET_FIELD_ERRORS',
        errors: {
          voterId: `Enter all 13 digits (${state.voterId.length} of 13 entered). Leading zeros are preserved.`,
        },
      });
      return;
    }
    if (!state.terminalToken || inFlightRef.current) return;

    inFlightRef.current = true;
    dispatch({ type: 'SET_SUBMITTING', submitting: true });
    try {
      const res = await checkInVoter(state.terminalToken, state.voterId);
      setShowKeypad(false);
      dispatch({ type: 'CHECKIN_SUCCEEDED', ballotToken: res.ballotToken });
      navigate('/vote/registration-status', { replace: true });
    } catch (err) {
      dispatch({ type: 'SET_SUBMITTING', submitting: false });
      dispatch({ type: 'SET_VOTER_ID', voterId: '', error: undefined });

      if (err instanceof ApiClientError) {
        const titleMap: Record<string, string> = {
          ALREADY_VOTED: 'Already checked in to vote',
          WRONG_PROVINCE: 'Registered in a different province',
          NOT_REGISTERED: 'Identification number not registered',
          RATE_LIMITED: 'Too many check-in attempts',
          INVALID_TOKEN: 'Terminal session expired',
          TOKEN_EXPIRED: 'Terminal session expired',
          DATABASE_NOT_CONFIGURED: 'Database not configured',
        };
        const isTerminalExpired = err.code === 'INVALID_TOKEN' || err.code === 'TOKEN_EXPIRED';
        setFailure({
          code: err.code,
          title: titleMap[err.code] || 'Eligibility check failed',
          message: isTerminalExpired
            ? 'This polling terminal session has expired. Ask a polling official to re-open the terminal with their PIN.'
            : err.message,
          missingKeys: err.missingKeys,
          stage: isTerminalExpired ? 'terminal' : 'checkin',
        });
      } else {
        setFailure({
          code: 'NETWORK_ERROR',
          title: 'Connection error',
          message: 'Unable to verify voter eligibility right now. Check your connection and try again.',
          stage: 'checkin',
        });
      }
      navigate('/vote/registration-failed', { replace: true });
    } finally {
      inFlightRef.current = false;
    }
  }

  const idComplete = state.voterId.length === 13;

  return (
    <div className="max-w-xl mx-auto py-4 sm:py-8 space-y-6 panel-enter">
      <VoterStepIndicator current="registration" />

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-[#475569]">
          Registration verification · {state.activeProvince?.name}
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1220]">
          Verify registration status
        </h1>
        <p className="text-sm text-[#475569]">
          Enter your 13-digit identification number to check your registration status before voting. It is hashed before lookup and never saved as plain text.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 space-y-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
      >
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="voter-id" className="text-sm font-semibold text-[#0B1220]">
              13-digit identification number
            </label>
            <button
              type="button"
              onClick={() => setShowKeypad((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F1F3D] hover:text-[#0B1220] cursor-pointer"
            >
              <Keyboard className="w-3.5 h-3.5" />
              <span>{showKeypad ? 'Hide keypad' : 'Touch keypad'}</span>
            </button>
          </div>

          <input
            ref={inputRef}
            id="voter-id"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={13}
            value={state.voterId}
            onChange={(e) => handleChange(e.target.value)}
            placeholder="Enter 13 digits"
            aria-invalid={Boolean(state.fieldErrors.voterId)}
            className={`w-full min-h-[58px] px-4 rounded-xl border bg-white text-2xl font-mono tabular-nums tracking-[0.14em] text-[#0B1220] placeholder:text-[#64748B] placeholder:tracking-normal placeholder:text-base ${
              state.fieldErrors.voterId
                ? 'border-[#B3261E] bg-[#FEF2F2]/30'
                : idComplete
                  ? 'border-[#14532D]'
                  : 'border-[#CBD5E1] focus:border-[#0F1F3D]'
            }`}
          />

          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="font-mono tabular-nums tracking-wider text-[#475569]">
              {formatIdPreview(state.voterId)}
            </span>
            <span
              className={`font-mono tabular-nums font-semibold ${
                idComplete ? 'text-[#14532D]' : 'text-[#475569]'
              }`}
            >
              {state.voterId.length} / 13
            </span>
          </div>

          <div className="h-1 w-full rounded-full bg-[#E2E8F0] overflow-hidden" aria-hidden="true">
            <div
              className={`h-full transition-all duration-150 ${
                idComplete ? 'bg-[#1E6B3E]' : 'bg-[#0F1F3D]'
              }`}
              style={{ width: `${(state.voterId.length / 13) * 100}%` }}
            />
          </div>

          {state.fieldErrors.voterId ? (
            <p role="alert" className="text-xs font-medium text-[#B3261E]">
              {state.fieldErrors.voterId}
            </p>
          ) : (
            <p className="text-xs text-[#475569]">
              Leading zeros are preserved automatically.
            </p>
          )}

          {showKeypad && (
            <div className="pt-2 grid grid-cols-3 gap-2 max-w-xs mx-auto">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                <button
                  key={digit}
                  type="button"
                  onClick={() => handleKeypadPress(digit)}
                  className="min-h-[48px] rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-base font-semibold font-mono tabular-nums text-[#0B1220] hover:bg-[#E2E8F0]/60 cursor-pointer"
                >
                  {digit}
                </button>
              ))}
              <button
                type="button"
                onClick={() => handleKeypadPress('clear')}
                className="min-h-[48px] rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#475569] hover:bg-[#F8FAFC] cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => handleKeypadPress('0')}
                className="min-h-[48px] rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-base font-semibold font-mono tabular-nums text-[#0B1220] hover:bg-[#E2E8F0]/60 cursor-pointer"
              >
                0
              </button>
              <button
                type="button"
                aria-label="Delete last digit"
                onClick={() => handleKeypadPress('back')}
                className="min-h-[48px] rounded-xl border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC] flex items-center justify-center cursor-pointer"
              >
                <Delete className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={state.submitting}
          className="w-full min-h-[48px] px-6 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <span>{state.submitting ? 'Verifying registration…' : 'Check registration status'}</span>
          {!state.submitting && <ArrowRight className="w-4 h-4" />}
        </button>
      </form>
    </div>
  );
}
