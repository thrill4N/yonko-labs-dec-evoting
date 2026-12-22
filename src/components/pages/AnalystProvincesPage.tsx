import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fetchResults, subscribeResultsStream } from '../../lib/api';
import {
  ApiClientError,
  PROVINCES,
  type HealthStatus,
  type ProvinceCode,
  type ResultsSnapshot,
} from '../../types';
import { useAuth } from '../AuthContext';
import { DatabaseSetupNotice } from '../DatabaseSetupNotice';
import { PartySymbol } from '../PartySymbol';

interface AnalystProvincesPageProps {
  health: HealthStatus | null;
  onRefreshHealth: () => void;
  refreshingHealth: boolean;
}

export function AnalystProvincesPage({
  health,
  onRefreshHealth,
  refreshingHealth,
}: AnalystProvincesPageProps) {
  const { authMethod, getIdToken } = useAuth();
  const [selectedCode, setSelectedCode] = useState<ProvinceCode>('BAL');
  const [snapshot, setSnapshot] = useState<ResultsSnapshot | null>(null);
  const [fetching, setFetching] = useState(false);
  const [errorState, setErrorState] = useState<{
    code: string;
    message: string;
    missingKeys: string[];
  } | null>(null);

  const loadSnapshot = useCallback(async () => {
    const token = authMethod === 'firebase' ? await getIdToken() : null;
    setFetching(true);
    setErrorState(null);
    try {
      const data = await fetchResults(token);
      setSnapshot(data);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorState({ code: err.code, message: err.message, missingKeys: err.missingKeys });
      } else {
        setErrorState({
          code: 'NETWORK_ERROR',
          message: 'Unable to load provincial results.',
          missingKeys: [],
        });
      }
    } finally {
      setFetching(false);
    }
  }, [authMethod, getIdToken]);

  useEffect(() => {
    let cancelled = false;
    let stopStream: (() => void) | null = null;
    (async () => {
      await loadSnapshot();
      const token = authMethod === 'firebase' ? await getIdToken() : null;
      if (cancelled) return;
      stopStream = subscribeResultsStream(
        token,
        (next) => {
          setSnapshot(next);
          setErrorState(null);
        },
        () => {}
      );
    })();
    return () => {
      cancelled = true;
      stopStream?.();
    };
  }, [authMethod, getIdToken, loadSnapshot]);

  const province = snapshot?.provinces.find((p) => p.code === selectedCode) || null;
  const hasVotes = (province?.votesCast ?? 0) > 0;

  return (
    <div className="space-y-6 panel-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-[#475569]">Per-province breakdown</p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1220]">
            Provincial Results
          </h1>
        </div>
        <button
          type="button"
          disabled={fetching}
          onClick={() => void loadSnapshot()}
          className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl border border-[#E2E8F0] bg-white text-sm font-medium text-[#0B1220] hover:bg-[#F8FAFC] disabled:opacity-60 whitespace-nowrap cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${fetching ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Radio-Button Province Picker */}
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Choose province</legend>
        {PROVINCES.map((prov) => {
          const checked = selectedCode === prov.code;
          return (
            <label
              key={prov.code}
              className={`inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl border text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                checked
                  ? 'border-[#0F1F3D] bg-[#0F1F3D] text-white'
                  : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#94A3B8] hover:text-[#0B1220]'
              }`}
            >
              <input
                type="radio"
                name="province-picker"
                value={prov.code}
                checked={checked}
                onChange={() => setSelectedCode(prov.code)}
                className="sr-only"
              />
              <span>{prov.name}</span>
            </label>
          );
        })}
      </fieldset>

      {(errorState?.code === 'DATABASE_NOT_CONFIGURED' ||
        (health && health.missingKeys.length > 0 && !snapshot)) && (
        <DatabaseSetupNotice
          defaultOpen
          missingKeys={errorState?.missingKeys?.length ? errorState.missingKeys : health?.missingKeys || []}
          message={errorState?.message}
          onRetry={() => {
            onRefreshHealth();
            void loadSnapshot();
          }}
          retrying={refreshingHealth || fetching}
        />
      )}

      {errorState && errorState.code !== 'DATABASE_NOT_CONFIGURED' && (
        <div
          role="alert"
          className="rounded-xl border border-[#B3261E]/30 bg-[#FEF2F2] p-4 flex items-start gap-3 text-sm text-[#7F1D1D]"
        >
          <AlertCircle className="w-5 h-5 shrink-0 text-[#B3261E]" />
          <span>{errorState.message}</span>
        </div>
      )}

      {province && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
              <p className="text-xs font-medium text-[#475569]">Registered voters</p>
              <p className="text-3xl font-bold text-[#0B1220] tabular-nums mt-2">
                {province.registered.toLocaleString()}
              </p>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
              <p className="text-xs font-medium text-[#475569]">Votes cast</p>
              <p className="text-3xl font-bold text-[#0B1220] tabular-nums mt-2">
                {province.votesCast.toLocaleString()}
              </p>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
              <p className="text-xs font-medium text-[#475569]">Turnout</p>
              <p className="text-3xl font-bold text-[#0B1220] tabular-nums mt-2">
                {province.turnoutPct.toFixed(1)}%
              </p>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
              <p className="text-xs font-medium text-[#475569]">Reconciliation</p>
              <p
                className={`text-2xl font-bold mt-2 ${
                  province.consistent ? 'text-[#14532D]' : 'text-[#B3261E]'
                }`}
              >
                {province.consistent ? 'Balanced' : 'Review'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-2xl p-6">
              <h2 className="text-base font-semibold text-[#0B1220] mb-4">
                {province.name} party votes
              </h2>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={province.parties} margin={{ top: 8, right: 12, left: -12, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fill: '#334155', fontSize: 12 }} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fill: '#475569', fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip cursor={{ fill: '#F1F5F9' }} contentStyle={{ borderRadius: '10px', borderColor: '#E2E8F0', fontSize: '12px' }} />
                    <Bar dataKey="votes" radius={[6, 6, 0, 0]} maxBarSize={56}>
                      {province.parties.map((p) => (
                        <Cell key={p.code} fill={p.colour} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-2xl p-6">
              <h2 className="text-base font-semibold text-[#0B1220] mb-4">
                {province.name} ranking
              </h2>
              <div className="space-y-3">
                {province.parties.map((party) => (
                  <div key={party.code} className="flex items-center gap-3 py-2 border-b border-[#F1F5F9] last:border-0">
                    <span className="w-7 text-xs font-mono tabular-nums text-[#475569]">#{party.rank}</span>
                    <PartySymbol party={party.code} size={30} className="shrink-0" />
                    <span className="flex-1 text-sm font-semibold text-[#0B1220]">{party.name}</span>
                    <span className="text-sm font-mono tabular-nums font-bold text-[#0B1220]">
                      {party.votes.toLocaleString()}
                    </span>
                    <span className="w-12 text-right text-xs font-mono tabular-nums text-[#475569]">
                      {hasVotes ? `${party.sharePct.toFixed(1)}%` : '0.0%'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
