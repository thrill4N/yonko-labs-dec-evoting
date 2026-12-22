import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, RefreshCw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  closeElection,
  fetchElectionState,
  fetchResults,
  openElection,
  subscribeResultsStream,
} from '../../lib/api';
import type { AppPath } from '../../lib/router';
import {
  ApiClientError,
  type ElectionLifecycleState,
  type HealthStatus,
  type ResultsSnapshot,
} from '../../types';
import { useAuth } from '../AuthContext';
import { DatabaseSetupNotice } from '../DatabaseSetupNotice';
import { PartySymbol } from '../PartySymbol';

interface AnalystOverviewPageProps {
  health: HealthStatus | null;
  onRefreshHealth: () => void;
  refreshingHealth: boolean;
  navigate: (next: AppPath) => void;
}

export function AnalystOverviewPage({
  health,
  onRefreshHealth,
  refreshingHealth,
  navigate,
}: AnalystOverviewPageProps) {
  const { authMethod, analystLabel, getIdToken } = useAuth();
  const [snapshot, setSnapshot] = useState<ResultsSnapshot | null>(null);
  const [electionState, setElectionState] = useState<ElectionLifecycleState | null>(null);
  const [electionStateError, setElectionStateError] = useState<string | null>(null);
  const [electionStateBusy, setElectionStateBusy] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [liveStatus, setLiveStatus] = useState<'connecting' | 'live' | 'paused'>('connecting');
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
          message: 'Unable to load national totals.',
          missingKeys: [],
        });
      }
    } finally {
      setFetching(false);
    }
  }, [authMethod, getIdToken]);

  const loadElectionState = useCallback(async () => {
    try {
      const token = authMethod === 'firebase' ? await getIdToken() : null;
      setElectionState(await fetchElectionState(token));
      setElectionStateError(null);
    } catch (err) {
      setElectionStateError(
        err instanceof ApiClientError ? err.message : 'Unable to load election status.'
      );
    }
  }, [authMethod, getIdToken]);

  const changeElectionState = async (action: 'open' | 'close') => {
    if (
      action === 'close' &&
      !window.confirm('Closing voting is final and will prevent new voter check-ins. Continue?')
    ) {
      return;
    }
    setElectionStateBusy(true);
    setElectionStateError(null);
    try {
      const token = authMethod === 'firebase' ? await getIdToken() : null;
      const nextState =
        action === 'open' ? await openElection(token) : await closeElection(token);
      setElectionState(nextState);
    } catch (err) {
      setElectionStateError(
        err instanceof ApiClientError ? err.message : 'Unable to change election status.'
      );
    } finally {
      setElectionStateBusy(false);
    }
  };

  useEffect(() => {
    void loadElectionState();
  }, [loadElectionState]);

  useEffect(() => {
    let cancelled = false;
    let stopStream: (() => void) | null = null;
    (async () => {
      await loadSnapshot();
      const token = authMethod === 'firebase' ? await getIdToken() : null;
      if (cancelled) return;
      setLiveStatus('connecting');
      stopStream = subscribeResultsStream(
        token,
        (next) => {
          setSnapshot(next);
          setLiveStatus('live');
          setErrorState(null);
        },
        () => setLiveStatus('paused')
      );
    })();
    return () => {
      cancelled = true;
      stopStream?.();
    };
  }, [authMethod, getIdToken, loadSnapshot]);

  const national = snapshot?.national;
  const hasAnyVotes = (national?.votesCast ?? 0) > 0;
  const leader = national?.parties[0];
  const updatedTime = snapshot
    ? new Date(snapshot.generatedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;

  return (
    <div className="space-y-6 panel-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-[#475569]">
            {analystLabel}
            {updatedTime && ` · ${liveStatus === 'live' ? 'Live SSE' : 'Snapshot'} ${updatedTime}`}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1220]">
            National Overview
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={fetching}
            onClick={() => void loadSnapshot()}
            className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl border border-[#E2E8F0] bg-white text-sm font-medium text-[#0B1220] hover:bg-[#F8FAFC] disabled:opacity-60 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${fetching ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/analyst/provinces')}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#0F1F3D] text-white text-sm font-medium hover:bg-[#0B1220] whitespace-nowrap cursor-pointer"
          >
            <span>By province</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <section
        aria-labelledby="election-lifecycle-title"
        className="rounded-2xl border border-[#E2E8F0] bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div>
          <h2 id="election-lifecycle-title" className="text-sm font-semibold text-[#0B1220]">
            Voting lifecycle
          </h2>
          <p className="mt-1 text-sm text-[#475569]">
            Status:{' '}
            <span className="font-semibold text-[#0B1220]">
              {electionState?.status === 'not_open'
                ? 'Not open'
                : electionState?.status === 'open'
                  ? 'Open'
                  : electionState?.status === 'closed'
                    ? 'Closed'
                    : 'Checking'}
            </span>
          </p>
          <p className="mt-1 text-xs text-[#64748B]">
            Closing voting is final. No new voter check-ins are allowed after closure.
          </p>
          {electionStateError && (
            <p role="alert" className="mt-2 text-sm text-[#B3261E]">
              {electionStateError}
            </p>
          )}
        </div>
        {electionState?.status === 'not_open' && (
          <button
            type="button"
            disabled={electionStateBusy}
            onClick={() => void changeElectionState('open')}
            className="min-h-[40px] px-4 rounded-xl bg-[#0F1F3D] text-white text-sm font-medium hover:bg-[#0B1220] disabled:opacity-60 cursor-pointer"
          >
            Open voting
          </button>
        )}
        {electionState?.status === 'open' && (
          <button
            type="button"
            disabled={electionStateBusy}
            onClick={() => void changeElectionState('close')}
            className="min-h-[40px] px-4 rounded-xl border border-[#B3261E]/30 bg-[#FEF2F2] text-[#7F1D1D] text-sm font-medium hover:bg-[#FEE2E2] disabled:opacity-60 cursor-pointer"
          >
            Close voting
          </button>
        )}
      </section>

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

      {national && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
              <p className="text-xs font-medium text-[#475569]">Total votes cast</p>
              <p className="text-3xl font-bold text-[#0B1220] tabular-nums mt-2">
                {national.votesCast.toLocaleString()}
              </p>
              <p className="text-xs text-[#475569] mt-1 tabular-nums">
                of {national.registered.toLocaleString()} registered
              </p>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
              <p className="text-xs font-medium text-[#475569]">National turnout</p>
              <p className="text-3xl font-bold text-[#0B1220] tabular-nums mt-2">
                {national.turnoutPct.toFixed(1)}%
              </p>
              <p className="text-xs text-[#475569] mt-1">All 4 provinces</p>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
              <p className="text-xs font-medium text-[#475569]">Leading party</p>
              <p className="text-2xl font-bold text-[#0B1220] mt-2 truncate">
                {hasAnyVotes && leader ? leader.name : 'No votes yet'}
              </p>
              <p className="text-xs text-[#475569] mt-1 tabular-nums">
                {hasAnyVotes && leader ? `${leader.votes.toLocaleString()} votes` : 'Awaiting ballots'}
              </p>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
              <p className="text-xs font-medium text-[#475569]">Provinces reporting</p>
              <p className="text-3xl font-bold text-[#0B1220] tabular-nums mt-2">
                {national.provincesReporting} / {national.totalProvinces}
              </p>
              <p className="text-xs text-[#475569] mt-1">Aggregate totals only</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-2xl p-6">
              <h2 className="text-base font-semibold text-[#0B1220] mb-4">National votes by party</h2>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={national.parties} margin={{ top: 8, right: 12, left: -12, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fill: '#334155', fontSize: 12 }} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fill: '#475569', fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip cursor={{ fill: '#F1F5F9' }} contentStyle={{ borderRadius: '10px', borderColor: '#E2E8F0', fontSize: '12px' }} />
                    <Bar dataKey="votes" radius={[6, 6, 0, 0]} maxBarSize={56}>
                      {national.parties.map((p) => (
                        <Cell key={p.code} fill={p.colour} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-2xl p-6 flex flex-col">
              <h2 className="text-base font-semibold text-[#0B1220] mb-4">National ranking</h2>
              <div className="space-y-3 flex-1">
                {national.parties.map((party) => (
                  <div key={party.code} className="flex items-center gap-3 py-2 border-b border-[#F1F5F9] last:border-0">
                    <span className="w-7 text-xs font-mono tabular-nums text-[#475569]">#{party.rank}</span>
                    <PartySymbol party={party.code} size={30} className="shrink-0" />
                    <span className="flex-1 text-sm font-semibold text-[#0B1220]">{party.name}</span>
                    <span className="text-sm font-mono tabular-nums font-bold text-[#0B1220]">
                      {party.votes.toLocaleString()}
                    </span>
                    <span className="w-12 text-right text-xs font-mono tabular-nums text-[#475569]">
                      {party.sharePct.toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
              {hasAnyVotes && (
                <div className="h-[110px] w-full mt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={national.parties} dataKey="votes" nameKey="name" innerRadius={28} outerRadius={46} paddingAngle={2}>
                        {national.parties.map((p) => (
                          <Cell key={p.code} fill={p.colour} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(val) => `${Number(val).toLocaleString()} votes`} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
