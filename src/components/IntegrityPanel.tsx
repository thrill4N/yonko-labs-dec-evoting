import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { fetchAudit, recordBallotCheckpoint, verifyAuditChain } from '../lib/api';
import {
  ApiClientError,
  type AuditResponse,
  type ChainVerificationResult,
  type HealthStatus,
} from '../types';
import { AnalystSignInCard } from './AnalystSignInCard';
import { useAuth } from './AuthContext';
import { DatabaseSetupNotice } from './DatabaseSetupNotice';

interface IntegrityPanelProps {
  health: HealthStatus | null;
  onRefreshHealth: () => void;
  refreshingHealth: boolean;
}

const EVENT_LABELS: Record<string, string> = {
  genesis: 'Genesis',
  terminal_setup: 'Terminal setup',
  checkin_rejected: 'Check-in rejected',
  analyst_login: 'Analyst sign-in',
  analyst_login_failed: 'Failed sign-in',
  analyst_locked: 'Account locked',
  lost_token: 'Lost token',
  ballot_checkpoint: 'Ballot checkpoint',
  chain_verified: 'Chain verified',
};

type EventFilter =
  | 'all'
  | 'terminal_setup'
  | 'checkin_rejected'
  | 'analyst_login'
  | 'lost_token'
  | 'ballot_checkpoint';

const FILTER_OPTIONS: Array<{ id: EventFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'terminal_setup', label: 'Terminal' },
  { id: 'checkin_rejected', label: 'Rejections' },
  { id: 'analyst_login', label: 'Sign-ins' },
  { id: 'lost_token', label: 'Lost tokens' },
  { id: 'ballot_checkpoint', label: 'Checkpoints' },
];

export function IntegrityPanel({
  health,
  onRefreshHealth,
  refreshingHealth,
}: IntegrityPanelProps) {
  const { isAuthenticated, authMethod, analystLabel, loading, getIdToken } = useAuth();
  const [audit, setAudit] = useState<AuditResponse | null>(null);
  const [verification, setVerification] = useState<ChainVerificationResult | null>(null);
  const [checkpointNotice, setCheckpointNotice] = useState<string | null>(null);
  const [eventFilter, setEventFilter] = useState<EventFilter>('all');
  const [fetching, setFetching] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [checkpointing, setCheckpointing] = useState(false);
  const [errorState, setErrorState] = useState<{
    code: string;
    message: string;
    missingKeys: string[];
  } | null>(null);

  const loadAudit = useCallback(async () => {
    if (!isAuthenticated) return;
    const token = authMethod === 'firebase' ? await getIdToken() : null;
    setFetching(true);
    setErrorState(null);
    try {
      const data = await fetchAudit(token);
      setAudit(data);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorState({
          code: err.code,
          message: err.message,
          missingKeys: err.missingKeys,
        });
      } else {
        setErrorState({
          code: 'NETWORK_ERROR',
          message: 'Could not load audit records.',
          missingKeys: [],
        });
      }
    } finally {
      setFetching(false);
    }
  }, [isAuthenticated, authMethod, getIdToken]);

  useEffect(() => {
    if (isAuthenticated) {
      void loadAudit();
    } else {
      setAudit(null);
      setVerification(null);
      setCheckpointNotice(null);
      setErrorState(null);
    }
  }, [isAuthenticated, loadAudit]);

  async function handleVerifyChain() {
    const token = authMethod === 'firebase' ? await getIdToken() : null;
    setVerifying(true);
    setErrorState(null);
    setCheckpointNotice(null);
    try {
      const result = await verifyAuditChain(token);
      setVerification(result);
      await loadAudit();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorState({
          code: err.code,
          message: err.message,
          missingKeys: err.missingKeys,
        });
      }
    } finally {
      setVerifying(false);
    }
  }

  async function handleRecordCheckpoint() {
    const token = authMethod === 'firebase' ? await getIdToken() : null;
    setCheckpointing(true);
    setErrorState(null);
    setCheckpointNotice(null);
    try {
      const res = await recordBallotCheckpoint(token);
      setCheckpointNotice(
        `Checkpoint recorded (${res.totalBallots.toLocaleString()} total ballots across 4 provinces).`
      );
      await loadAudit();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorState({
          code: err.code,
          message: err.message,
          missingKeys: err.missingKeys,
        });
      }
    } finally {
      setCheckpointing(false);
    }
  }

  if (loading) {
    return (
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-10 text-center text-sm text-[#475569]">
        Checking analyst session…
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <AnalystSignInCard
        eyebrow="Protected audit workspace"
        heading="Audit log and reconciliation"
        description="Sign in with your 8-character analyst ID and password (or Google) to inspect hash-chained audit events, record checkpoints, and verify province counts."
      />
    );
  }

  const allReconciled = audit ? audit.reconciliation.every((r) => r.healthy) : false;
  const filteredEvents = audit
    ? eventFilter === 'all'
      ? audit.events
      : eventFilter === 'analyst_login'
        ? audit.events.filter((e) =>
            ['analyst_login', 'analyst_login_failed', 'analyst_locked'].includes(e.eventType)
          )
        : audit.events.filter((e) => e.eventType === eventFilter)
    : [];

  return (
    <div className="space-y-6 panel-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-[#475569]">
            Verification and reconciliation · {analystLabel}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1220]">
            Audit &amp; Integrity
          </h1>
        </div>
        <button
          type="button"
          disabled={fetching}
          onClick={() => void loadAudit()}
          className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 rounded-xl border border-[#E2E8F0] bg-white text-sm font-medium text-[#0B1220] hover:bg-[#F8FAFC] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${fetching ? 'animate-spin' : ''}`} />
          <span>{fetching ? 'Refreshing…' : 'Refresh'}</span>
        </button>
      </div>

      {(errorState?.code === 'DATABASE_NOT_CONFIGURED' ||
        (health && health.missingKeys.length > 0 && !audit)) && (
        <DatabaseSetupNotice
          defaultOpen
          missingKeys={errorState?.missingKeys?.length ? errorState.missingKeys : health?.missingKeys || []}
          message={errorState?.message}
          onRetry={() => {
            onRefreshHealth();
            void loadAudit();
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-2xl p-6 flex flex-col justify-between gap-6">
          <div className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-[#0B1220]">SHA-256 audit hash chain</h2>
              <p className="text-sm text-[#475569] mt-1">
                Checks every link from genesis through the latest append-only entry in Project A.
              </p>
            </div>

            {verification && (
              <div
                role="status"
                className={`rounded-xl border p-4 flex items-start gap-3 text-sm ${
                  verification.valid
                    ? 'border-[#14532D]/25 bg-[#E8F3EC]/70 text-[#14532D]'
                    : 'border-[#B3261E]/30 bg-[#FEF2F2] text-[#7F1D1D]'
                }`}
              >
                {verification.valid ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#14532D]" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#B3261E]" />
                )}
                <div className="min-w-0 space-y-0.5">
                  <p className="font-semibold">
                    {verification.valid
                      ? `Chain intact — ${verification.entriesChecked} entries verified`
                      : `Hash mismatch detected at entry #${verification.brokenAtSeq}`}
                  </p>
                  {verification.headHashPrefix && (
                    <p className="text-xs font-mono">
                      Head hash: {verification.headHashPrefix}…
                    </p>
                  )}
                </div>
              </div>
            )}

            {checkpointNotice && (
              <div
                role="status"
                className="rounded-xl border border-[#14532D]/25 bg-[#E8F3EC]/70 p-3.5 text-sm font-medium text-[#14532D]"
              >
                {checkpointNotice}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={verifying || !audit}
              onClick={() => void handleVerifyChain()}
              className="min-h-[44px] px-5 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{verifying ? 'Verifying…' : 'Verify chain now'}</span>
            </button>
            <button
              type="button"
              disabled={checkpointing || !audit}
              onClick={() => void handleRecordCheckpoint()}
              className="min-h-[44px] px-5 rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold text-[#0B1220] hover:bg-[#F8FAFC] disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              <BookmarkCheck className="w-4 h-4 text-[#475569]" />
              <span>{checkpointing ? 'Recording…' : 'Record checkpoint'}</span>
            </button>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-2xl p-6 flex flex-col justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#0B1220]">Reconciliation status</h2>
            <p
              className={`text-2xl font-bold mt-2 tracking-tight ${
                !audit
                  ? 'text-[#475569]'
                  : allReconciled
                    ? 'text-[#14532D]'
                    : 'text-[#B3261E]'
              }`}
            >
              {!audit
                ? 'Waiting for databases'
                : allReconciled
                  ? 'All provinces balanced'
                  : 'Review recommended'}
            </p>
          </div>
          <p className="pt-4 border-t border-[#E2E8F0] text-xs text-[#475569] leading-relaxed">
            Stored ballots must equal party tallies and never exceed voter check-ins. No individual voter rows are ever joined to ballots.
          </p>
        </section>
      </div>

      {audit && (
        <>
          <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E2E8F0]">
              <h2 className="text-base font-semibold text-[#0B1220]">Province reconciliation</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#334155]">
                    <th className="py-3 px-6">Province</th>
                    <th className="py-3 px-6 text-right">Registered</th>
                    <th className="py-3 px-6 text-right">Checked in</th>
                    <th className="py-3 px-6 text-right">Ballots</th>
                    <th className="py-3 px-6 text-right">Tally sum</th>
                    <th className="py-3 px-6 text-right">Gap</th>
                    <th className="py-3 px-6">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-sm">
                  {audit.reconciliation.map((row) => (
                    <tr key={row.provinceCode} className="hover:bg-[#F8FAFC]/70">
                      <td className="py-3.5 px-6 font-semibold text-[#0B1220]">
                        {row.provinceName}
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono tabular-nums text-[#475569]">
                        {row.registered}
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono tabular-nums text-[#0B1220]">
                        {row.votersMarked}
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono tabular-nums text-[#0B1220]">
                        {row.ballotsStored}
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono tabular-nums text-[#0B1220]">
                        {row.tallySum}
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono tabular-nums text-[#475569]">
                        {row.gapPending}
                      </td>
                      <td
                        className={`py-3.5 px-6 font-semibold ${
                          row.healthy ? 'text-[#14532D]' : 'text-[#B3261E]'
                        }`}
                      >
                        {row.healthy ? 'Balanced' : 'Needs review'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E2E8F0] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-[#0B1220]">Audit log entries</h2>
              <div className="flex flex-wrap gap-1 p-1 bg-[#F1F5F9] rounded-lg">
                {FILTER_OPTIONS.map((opt) => {
                  const active = eventFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setEventFilter(opt.id)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        active
                          ? 'bg-white text-[#0B1220] shadow-xs'
                          : 'text-[#475569] hover:text-[#0B1220]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#334155]">
                    <th className="py-3 px-6">Seq</th>
                    <th className="py-3 px-6">Event</th>
                    <th className="py-3 px-6">Hash</th>
                    <th className="py-3 px-6">Previous</th>
                    <th className="py-3 px-6">Recorded</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-sm">
                  {filteredEvents.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 px-6 text-center text-sm text-[#475569]">
                        No matching audit entries for this filter.
                      </td>
                    </tr>
                  ) : (
                    filteredEvents.map((ev) => (
                      <tr key={ev.seq} className="hover:bg-[#F8FAFC]/70">
                        <td className="py-3 px-6 tabular-nums font-mono text-xs text-[#475569]">
                          #{ev.seq}
                        </td>
                        <td className="py-3 px-6 font-medium text-[#0B1220]">
                          {EVENT_LABELS[ev.eventType] || ev.eventType}
                        </td>
                        <td className="py-3 px-6 font-mono text-xs text-[#475569]">
                          {ev.hashPrefix}…
                        </td>
                        <td className="py-3 px-6 font-mono text-xs text-[#475569]">
                          {ev.prevHashPrefix}…
                        </td>
                        <td className="py-3 px-6 text-xs text-[#475569] whitespace-nowrap font-mono tabular-nums">
                          {new Date(ev.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
