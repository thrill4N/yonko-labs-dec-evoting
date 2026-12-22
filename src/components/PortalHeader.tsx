import { ArrowLeft, BarChart3, LogOut, MapPin, ShieldCheck } from 'lucide-react';
import { isAnalystPath, isVoterPath, type AppPath } from '../lib/router';
import { useAuth } from './AuthContext';
import { DecCrest } from './DecCrest';
import { useVoterFlow } from './VoterFlowContext';

interface PortalHeaderProps {
  path: AppPath;
  navigate: (next: AppPath, options?: { replace?: boolean }) => void;
}

const ANALYST_LINKS: Array<{ path: AppPath; label: string; icon: typeof BarChart3 }> = [
  { path: '/analyst/dashboard', label: 'Overview', icon: BarChart3 },
  { path: '/analyst/provinces', label: 'Provinces', icon: MapPin },
  { path: '/analyst/audit', label: 'Audit', icon: ShieldCheck },
];

export function PortalHeader({ path, navigate }: PortalHeaderProps) {
  const { isAnalystAuthenticated, isVoterAuthenticated, analystLabel, userEmail, signOutUser } =
    useAuth();
  const { state, clearAllVoterMemory } = useVoterFlow();

  const inVoterMode = isVoterPath(path);
  const inAnalystMode = isAnalystPath(path) && isAnalystAuthenticated;

  async function handleAnalystSignOut() {
    await signOutUser();
    navigate('/', { replace: true });
  }

  async function handleVoterSignOut() {
    clearAllVoterMemory();
    await signOutUser();
    navigate('/', { replace: true });
  }

  return (
    <>
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E2E8F0]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-6">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              if (inAnalystMode) {
                navigate('/analyst/dashboard');
              } else if (isVoterAuthenticated) {
                navigate(state.terminalToken ? '/vote/check-in' : '/terminal/setup');
              } else {
                navigate('/');
              }
            }}
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer text-left"
          >
            <DecCrest size={28} />
            <span className="text-[15px] font-bold tracking-tight text-[#0B1220]">
              DEC E-Voting
            </span>
          </button>

          {/* Zone 2: STRICT role-isolated navigation */}
          {inAnalystMode ? (
            <nav aria-label="Analyst navigation" className="hidden sm:flex items-center gap-8 h-full">
              {ANALYST_LINKS.map(({ path: linkPath, label }) => {
                const active = path === linkPath;
                return (
                  <button
                    key={linkPath}
                    type="button"
                    onClick={() => navigate(linkPath)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative h-full inline-flex items-center text-sm whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'font-semibold text-[#0B1220]'
                        : 'font-medium text-[#475569] hover:text-[#0B1220]'
                    }`}
                  >
                    {label}
                    <span
                      aria-hidden="true"
                      className={`absolute bottom-0 inset-x-0 h-[2px] bg-[#0F1F3D] transition-opacity ${
                        active ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                  </button>
                );
              })}
            </nav>
          ) : inVoterMode && state.activeProvince ? (
            <div className="hidden sm:flex items-center gap-3 text-sm text-[#475569] whitespace-nowrap shrink-0">
              <span>
                Province:{' '}
                <strong className="font-semibold text-[#0B1220]">
                  {state.activeProvince.name}
                </strong>
              </span>
            </div>
          ) : (
            <div aria-hidden="true" />
          )}

          {/* Zone 3: Single contextual action */}
          <div className="flex items-center shrink-0">
            {inAnalystMode ? (
              <button
                type="button"
                onClick={() => void handleAnalystSignOut()}
                title={analystLabel}
                className="inline-flex items-center gap-2 min-h-[38px] px-3.5 rounded-lg border border-[#E2E8F0] bg-white text-sm font-medium text-[#0B1220] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4 text-[#475569]" />
                <span>Sign out</span>
              </button>
            ) : path === '/voter/register-account' ? (
              <button
                type="button"
                onClick={() => navigate('/voter/login')}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg border border-[#E2E8F0] bg-white text-sm font-medium text-[#0B1220] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 text-[#475569]" />
                <span>Back</span>
              </button>
            ) : path === '/voter/login' || path === '/analyst/login' ? (
              <button
                type="button"
                onClick={() => navigate('/')}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg border border-[#E2E8F0] bg-white text-sm font-medium text-[#0B1220] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 text-[#475569]" />
                <span>Back</span>
              </button>
            ) : inVoterMode && isVoterAuthenticated ? (
              <button
                type="button"
                onClick={() => void handleVoterSignOut()}
                title={userEmail}
                className="inline-flex items-center gap-2 min-h-[38px] px-3.5 rounded-lg border border-[#E2E8F0] bg-white text-sm font-medium text-[#0B1220] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4 text-[#475569]" />
                <span>Sign out</span>
              </button>
            ) : (
              <span className="text-xs font-medium text-[#475569] whitespace-nowrap">
                Authorized access only
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Mobile bottom tab bar ONLY for signed-in analysts (voters never see analyst tabs) */}
      {inAnalystMode && (
        <nav
          aria-label="Mobile analyst navigation"
          className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#E2E8F0] grid grid-cols-3 pb-[env(safe-area-inset-bottom)]"
        >
          {ANALYST_LINKS.map(({ path: linkPath, label, icon: Icon }) => {
            const active = path === linkPath;
            return (
              <button
                key={linkPath}
                type="button"
                onClick={() => navigate(linkPath)}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[54px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                  active ? 'text-[#0F1F3D]' : 'text-[#475569]'
                }`}
              >
                <Icon className={`w-5 h-5 ${active ? 'stroke-[2.2]' : 'stroke-[1.75]'}`} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </>
  );
}
