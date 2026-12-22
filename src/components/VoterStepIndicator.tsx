import { Check } from 'lucide-react';

export type VoterFlowStep = 'account' | 'station' | 'registration' | 'ballot' | 'status';

interface VoterStepIndicatorProps {
  current: VoterFlowStep;
  failed?: boolean;
}

const STEPS: Array<{ id: VoterFlowStep; label: string }> = [
  { id: 'account', label: 'Account' },
  { id: 'station', label: 'Station' },
  { id: 'registration', label: 'Registration' },
  { id: 'ballot', label: 'Vote' },
  { id: 'status', label: 'Status' },
];

export function VoterStepIndicator({ current, failed = false }: VoterStepIndicatorProps) {
  const activeIdx = STEPS.findIndex((s) => s.id === current);

  return (
    <nav aria-label="Voting progress" className="w-full max-w-2xl mx-auto">
      <ol className="flex items-center justify-between gap-2">
        {STEPS.map((step, idx) => {
          const isCompleted = idx < activeIdx;
          const isActive = idx === activeIdx;
          const isError = isActive && failed;

          return (
            <li key={step.id} className="flex items-center flex-1 last:flex-none min-w-0">
              <div className="flex items-center gap-2 shrink-0">
                <span
                  aria-current={isActive ? 'step' : undefined}
                  className={`w-6 h-6 rounded-full text-xs font-semibold inline-flex items-center justify-center shrink-0 transition-colors ${
                    isError
                      ? 'bg-[#B3261E] text-white'
                      : isCompleted
                        ? 'bg-[#14532D] text-white'
                        : isActive
                          ? 'bg-[#0F1F3D] text-white'
                          : 'bg-[#E2E8F0] text-[#475569]'
                  }`}
                >
                  {isCompleted ? <Check className="w-3.5 h-3.5" strokeWidth={2.5} /> : idx + 1}
                </span>
                <span
                  className={`text-xs whitespace-nowrap hidden sm:inline ${
                    isError
                      ? 'font-semibold text-[#B3261E]'
                      : isActive
                        ? 'font-semibold text-[#0B1220]'
                        : isCompleted
                          ? 'font-medium text-[#14532D]'
                          : 'font-medium text-[#64748B]'
                  }`}
                >
                  {step.label}
                </span>
              </div>
              {idx < STEPS.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`h-px flex-1 mx-2 sm:mx-3 ${
                    idx < activeIdx ? 'bg-[#14532D]' : 'bg-[#CBD5E1]'
                  }`}
                />
              )}
            </li>
          );
        })}
      </ol>
      <p className="sm:hidden text-xs font-medium text-[#475569] mt-2 text-center">
        Step {activeIdx + 1} of {STEPS.length}:{' '}
        <span className={failed ? 'text-[#B3261E] font-semibold' : 'text-[#0B1220] font-semibold'}>
          {STEPS[activeIdx]?.label}
        </span>
      </p>
    </nav>
  );
}
