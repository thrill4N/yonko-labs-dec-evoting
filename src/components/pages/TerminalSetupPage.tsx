import { useRef, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowRight, Eye, EyeOff, Lock } from 'lucide-react';
import { setupTerminal } from '../../lib/api';
import type { AppPath } from '../../lib/router';
import { ApiClientError, PROVINCES, type HealthStatus } from '../../types';
import { DatabaseSetupNotice } from '../DatabaseSetupNotice';
import { useVoterFlow } from '../VoterFlowContext';
import { VoterStepIndicator } from '../VoterStepIndicator';

interface TerminalSetupPageProps {
  health: HealthStatus | null;
  onRefreshHealth: () => void;
  refreshingHealth: boolean;
  navigate: (next: AppPath, options?: { replace?: boolean }) => void;
}

export function TerminalSetupPage({
  health,
  onRefreshHealth,
  refreshingHealth,
  navigate,
}: TerminalSetupPageProps) {
  const { state, dispatch, clearFailure } = useVoterFlow();
  const [showPin, setShowPin] = useState(false);
  const inFlightRef = useRef(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    clearFailure();
    dispatch({ type: 'SET_ALERT', alert: null });

    const errors: { province?: string; pin?: string } = {};
    if (!state.selectedProvince) {
      errors.province = 'Select the polling station province before continuing.';
    }
    const cleanedPin = state.pin.trim();
    if (!cleanedPin) {
      errors.pin = 'Enter the polling official PIN to open this terminal.';
    } else if (!/^\d+$/.test(cleanedPin)) {
      errors.pin = 'Official PIN must contain numbers only.';
    } else if (cleanedPin.length < 4 || cleanedPin.length > 12) {
      errors.pin = 'Official PIN must be between 4 and 12 digits.';
    }

    dispatch({ type: 'SET_FIELD_ERRORS', errors });
    if (Object.keys(errors).length > 0 || !state.selectedProvince || inFlightRef.current) return;

    inFlightRef.current = true;
    dispatch({ type: 'SET_SUBMITTING', submitting: true });
    try {
      const res = await setupTerminal(state.selectedProvince, cleanedPin);
      dispatch({
        type: 'TERMINAL_OPENED',
        terminalToken: res.terminalToken,
        province: res.province,
      });
      navigate('/vote/check-in', { replace: true });
    } catch (err) {
      dispatch({ type: 'SET_SUBMITTING', submitting: false });
      if (err instanceof ApiClientError && err.code === 'INVALID_OFFICIAL_PIN') {
        dispatch({ type: 'SET_FIELD_ERRORS', errors: { pin: err.message } });
      } else {
        dispatch({
          type: 'SET_ALERT',
          alert: {
            tone: 'error',
            title:
              err instanceof ApiClientError &&
              (err.code === 'DATABASE_NOT_CONFIGURED' || err.code === 'OFFICIAL_PIN_NOT_CONFIGURED')
                ? 'Server configuration required'
                : 'Could not open terminal',
            message:
              err instanceof ApiClientError
                ? err.message
                : 'Unable to open the terminal right now. Please try again.',
            missingKeys: err instanceof ApiClientError ? err.missingKeys : undefined,
          },
        });
      }
    } finally {
      inFlightRef.current = false;
    }
  }

  const needsConfig = Boolean(health && health.missingKeys.length > 0);

  return (
    <div className="max-w-2xl mx-auto py-4 sm:py-8 space-y-6 panel-enter">
      <VoterStepIndicator current="station" />

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-[#475569]">Station setup · Polling official</p>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1220]">
          Open polling terminal
        </h1>
        <p className="text-sm text-[#475569]">
          Assign this terminal to one province before verifying voter registration status.
        </p>
      </div>

      {needsConfig && health && (
        <DatabaseSetupNotice
          missingKeys={health.missingKeys}
          onRetry={onRefreshHealth}
          retrying={refreshingHealth}
        />
      )}

      <form
        onSubmit={handleSubmit}
        noValidate
        className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 space-y-7 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
      >
        {state.alert && (
          <div
            role="alert"
            className="rounded-xl border border-[#B3261E]/30 bg-[#FEF2F2] p-4 flex items-start gap-3 text-sm text-[#7F1D1D]"
          >
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-[#B3261E]" />
            <div className="space-y-1.5 min-w-0">
              <p className="font-semibold">{state.alert.title}</p>
              <p className="leading-relaxed">{state.alert.message}</p>
              {state.alert.missingKeys && state.alert.missingKeys.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {state.alert.missingKeys.map((key) => (
                    <code
                      key={key}
                      className="px-2 py-0.5 rounded bg-white border border-[#B3261E]/20 text-[11px] font-mono"
                    >
                      {key}
                    </code>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        <fieldset>
          <legend className="text-sm font-semibold text-[#0B1220] mb-3">
            Select province
          </legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {PROVINCES.map((prov) => {
              const checked = state.selectedProvince === prov.code;
              return (
                <label
                  key={prov.code}
                  className={`flex items-center gap-3.5 min-h-[64px] px-4 py-3.5 rounded-xl border transition-colors cursor-pointer ${
                    checked
                      ? 'border-[#0F1F3D] bg-[#F8FAFC] ring-1 ring-[#0F1F3D]'
                      : 'border-[#E2E8F0] bg-white hover:border-[#94A3B8]'
                  }`}
                >
                  <input
                    type="radio"
                    name="province"
                    value={prov.code}
                    checked={checked}
                    onChange={() =>
                      dispatch({ type: 'SELECT_PROVINCE', province: prov.code })
                    }
                    className="h-5 w-5 accent-[#0F1F3D] shrink-0"
                  />
                  <span className="flex-1 flex items-baseline justify-between gap-2 min-w-0">
                    <span className="text-[15px] font-semibold text-[#0B1220]">{prov.name}</span>
                    <span className="font-mono text-xs text-[#475569]">{prov.code}</span>
                  </span>
                </label>
              );
            })}
          </div>
          {state.fieldErrors.province && (
            <p role="alert" className="text-xs font-medium text-[#B3261E] mt-2">
              {state.fieldErrors.province}
            </p>
          )}
        </fieldset>

        <div className="pt-6 border-t border-[#E2E8F0]">
          <label htmlFor="official-pin" className="block text-sm font-semibold text-[#0B1220] mb-2">
            Official PIN
          </label>
          <div className="relative">
            <Lock className="w-4 h-4 text-[#475569] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="official-pin"
              type={showPin ? 'text' : 'password'}
              inputMode="numeric"
              autoComplete="off"
              maxLength={12}
              value={state.pin}
              onChange={(e) => {
                const raw = e.target.value;
                dispatch({
                  type: 'SET_PIN',
                  pin: raw.replace(/\D/g, '').slice(0, 12),
                  error: /[^0-9]/.test(raw)
                    ? 'Only numeric digits (0–9) are accepted.'
                    : undefined,
                });
              }}
              placeholder="Enter 4–12 digit PIN"
              aria-invalid={Boolean(state.fieldErrors.pin)}
              className={`w-full min-h-[48px] pl-10 pr-12 rounded-xl border bg-white text-sm font-mono tabular-nums text-[#0B1220] placeholder:text-[#64748B] ${
                state.fieldErrors.pin
                  ? 'border-[#B3261E] bg-[#FEF2F2]/30'
                  : 'border-[#CBD5E1] focus:border-[#0F1F3D]'
              }`}
            />
            <button
              type="button"
              onClick={() => setShowPin((v) => !v)}
              aria-label={showPin ? 'Hide official PIN' : 'Show official PIN'}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center rounded-lg text-[#475569] hover:text-[#0B1220] hover:bg-[#F1F5F9] cursor-pointer"
            >
              {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {state.fieldErrors.pin ? (
            <p role="alert" className="text-xs font-medium text-[#B3261E] mt-2">
              {state.fieldErrors.pin}
            </p>
          ) : (
            <p className="text-xs text-[#475569] mt-2">
              Province assignments are logged in the audit chain without storing the PIN.
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={state.submitting}
          className="w-full min-h-[48px] px-6 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <span>{state.submitting ? 'Opening terminal…' : 'Open terminal'}</span>
          {!state.submitting && <ArrowRight className="w-4 h-4" />}
        </button>
      </form>
    </div>
  );
}
