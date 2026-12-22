import { useState } from 'react';
import { ChevronDown, ChevronUp, RefreshCw } from 'lucide-react';

interface DatabaseSetupNoticeProps {
  missingKeys: string[];
  message?: string;
  onRetry?: () => void;
  retrying?: boolean;
  defaultOpen?: boolean;
}

export function DatabaseSetupNotice({
  missingKeys,
  message,
  onRetry,
  retrying = false,
  defaultOpen = false,
}: DatabaseSetupNoticeProps) {
  const [expanded, setExpanded] = useState(defaultOpen);

  return (
    <div
      role="status"
      className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden"
    >
      <div className="px-4 py-3 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer"
        >
          <span className="text-sm font-semibold text-[#0B1220] truncate">
            Database setup pending
          </span>
          <span className="text-xs text-[#475569] whitespace-nowrap shrink-0 tabular-nums">
            · {missingKeys.length} {missingKeys.length === 1 ? 'key' : 'keys'} missing
          </span>
          {expanded ? (
            <ChevronUp className="w-4 h-4 text-[#475569] shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#475569] shrink-0" />
          )}
        </button>

        {onRetry && (
          <button
            type="button"
            disabled={retrying}
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-[#E2E8F0] text-xs font-medium text-[#0B1220] hover:bg-[#F8FAFC] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
            {retrying ? 'Checking…' : 'Check connection'}
          </button>
        )}
      </div>

      {expanded && (
        <div className="px-4 pb-4 pt-3 border-t border-[#E2E8F0] space-y-3 bg-[#F8FAFC]/60">
          <p className="text-xs text-[#475569] leading-relaxed">
            {message ||
              'Add your isolated Supabase PostgreSQL URIs and server secrets in your server environment (.env). Live voting, results, and integrity verification require both databases.'}
          </p>
          {missingKeys.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {missingKeys.map((key) => (
                <code
                  key={key}
                  className="px-2 py-1 rounded bg-white border border-[#E2E8F0] text-[11px] font-mono text-[#0B1220]"
                >
                  {key}
                </code>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
