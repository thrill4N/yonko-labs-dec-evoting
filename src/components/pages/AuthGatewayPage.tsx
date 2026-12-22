import { useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import type { AppPath } from '../../lib/router';
import type { HealthStatus } from '../../types';
import { DatabaseSetupNotice } from '../DatabaseSetupNotice';

interface AuthGatewayPageProps {
  health: HealthStatus | null;
  onRefreshHealth: () => void;
  refreshingHealth: boolean;
  navigate: (next: AppPath) => void;
}

type PortalRole = 'voter' | 'analyst';

export function AuthGatewayPage({
  health,
  onRefreshHealth,
  refreshingHealth,
  navigate,
}: AuthGatewayPageProps) {
  const [role, setRole] = useState<PortalRole | ''>('');
  const [error, setError] = useState<string | null>(null);
  const needsConfig = Boolean(health && health.missingKeys.length > 0);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!role) {
      setError('Select a role before continuing.');
      return;
    }
    setError(null);
    navigate(role === 'voter' ? '/voter/login' : '/analyst/login');
  }

  return (
    <div className="min-h-[calc(100vh-10rem)] flex flex-col justify-center max-w-xl mx-auto space-y-6 panel-enter">
      <div className="space-y-2 text-center">
        <p className="text-xs font-semibold text-[#475569]">
          Democracy Land Electoral Commission
        </p>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#0B1220] leading-[1.12]">
          Select your access portal
        </h1>
        <p className="text-sm text-[#475569] leading-relaxed">
          Voting pages and election analytics are strictly separated. Choose your role to continue.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 space-y-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
      >
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold text-[#0B1220] mb-3">
            Access role
          </legend>

          <label
            className={`flex items-start gap-3.5 p-4 rounded-xl border cursor-pointer transition-colors ${
              role === 'voter'
                ? 'border-[#0F1F3D] bg-[#F8FAFC] ring-1 ring-[#0F1F3D]'
                : 'border-[#E2E8F0] bg-white hover:border-[#94A3B8]'
            }`}
          >
            <input
              type="radio"
              name="portalRole"
              value="voter"
              checked={role === 'voter'}
              onChange={() => {
                setRole('voter');
                setError(null);
              }}
              className="mt-0.5 h-5 w-5 accent-[#0F1F3D] shrink-0"
            />
            <span className="min-w-0 space-y-1">
              <span className="block text-[15px] font-semibold text-[#0B1220]">
                Voter portal
              </span>
              <span className="block text-sm text-[#475569] leading-relaxed">
                Sign in or create an account, verify your voter registration status, and cast your ballot across separate guided pages.
              </span>
            </span>
          </label>

          <label
            className={`flex items-start gap-3.5 p-4 rounded-xl border cursor-pointer transition-colors ${
              role === 'analyst'
                ? 'border-[#0F1F3D] bg-[#F8FAFC] ring-1 ring-[#0F1F3D]'
                : 'border-[#E2E8F0] bg-white hover:border-[#94A3B8]'
            }`}
          >
            <input
              type="radio"
              name="portalRole"
              value="analyst"
              checked={role === 'analyst'}
              onChange={() => {
                setRole('analyst');
                setError(null);
              }}
              className="mt-0.5 h-5 w-5 accent-[#0F1F3D] shrink-0"
            />
            <span className="min-w-0 space-y-1">
              <span className="block text-[15px] font-semibold text-[#0B1220]">
                Election analyst
              </span>
              <span className="block text-sm text-[#475569] leading-relaxed">
                Sign in with your 8-character analyst ID and password (or Google) to view aggregate totals and audit checks.
              </span>
            </span>
          </label>

          {error && (
            <p role="alert" className="text-xs font-medium text-[#B3261E] pt-1">
              {error}
            </p>
          )}
        </fieldset>

        <button
          type="submit"
          className="w-full min-h-[48px] px-6 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <span>Continue</span>
          <ArrowRight className="w-4 h-4" />
        </button>

        <p className="text-xs text-[#475569] text-center leading-relaxed">
          Unregistered voters cannot access the ballot page. Voter registration is handled offline by a DEC polling official.
        </p>
      </form>

      {needsConfig && health && (
        <DatabaseSetupNotice
          missingKeys={health.missingKeys}
          onRetry={onRefreshHealth}
          retrying={refreshingHealth}
        />
      )}
    </div>
  );
}
