import { useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './components/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PortalHeader } from './components/PortalHeader';
import { VoterFlowProvider, useVoterFlow } from './components/VoterFlowContext';
import { AnalystAuditPage } from './components/pages/AnalystAuditPage';
import { AnalystLoginPage } from './components/pages/AnalystLoginPage';
import { AnalystOverviewPage } from './components/pages/AnalystOverviewPage';
import { AnalystProvincesPage } from './components/pages/AnalystProvincesPage';
import { AuthGatewayPage } from './components/pages/AuthGatewayPage';
import { BallotPage } from './components/pages/BallotPage';
import { ConfirmBallotPage } from './components/pages/ConfirmBallotPage';
import { RegistrationFailedPage } from './components/pages/RegistrationFailedPage';
import { RegistrationVerifiedPage } from './components/pages/RegistrationVerifiedPage';
import { TerminalSetupPage } from './components/pages/TerminalSetupPage';
import { VoteFailedPage } from './components/pages/VoteFailedPage';
import { VoteSuccessPage } from './components/pages/VoteSuccessPage';
import { VoterCheckInPage } from './components/pages/VoterCheckInPage';
import { VoterLoginPage } from './components/pages/VoterLoginPage';
import { VoterSignUpPage } from './components/pages/VoterSignUpPage';
import { getHealth } from './lib/api';
import { isAnalystPath, isVoterPath, useRouter } from './lib/router';
import type { HealthStatus } from './types';

function AppRouter() {
  const { path, navigate } = useRouter();
  const { isAnalystAuthenticated, isVoterAuthenticated, loading } = useAuth();
  const { state: voterState, failure } = useVoterFlow();
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [refreshingHealth, setRefreshingHealth] = useState(false);

  const refreshHealth = useCallback(async () => {
    setRefreshingHealth(true);
    try {
      const next = await getHealth();
      setHealth(next);
    } catch {
      // Handled per-page where relevant
    } finally {
      setRefreshingHealth(false);
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  // Strict role & step route guards:
  // 1. Both voters and analysts must sign in via email/password (or SRD/Google for analysts).
  // 2. Signed-in voters can NEVER view analyst pages or analyst navigation.
  // 3. Signed-in analysts are redirected away from voter pages.
  // 4. Only voters verified against the register (ballotToken issued) can see registration-status, ballot, or confirm pages.
  useEffect(() => {
    if (loading) return;

    const protectedAnalyst =
      path === '/analyst/dashboard' ||
      path === '/analyst/provinces' ||
      path === '/analyst/audit';

    const protectedVoter = path === '/terminal/setup' || path.startsWith('/vote/');

    if (isAnalystAuthenticated && (path === '/' || isVoterPath(path))) {
      navigate('/analyst/dashboard', { replace: true });
      return;
    }

    if (
      isVoterAuthenticated &&
      (path === '/' ||
        path === '/voter/login' ||
        path === '/voter/register-account' ||
        isAnalystPath(path))
    ) {
      navigate(voterState.terminalToken ? '/vote/check-in' : '/terminal/setup', {
        replace: true,
      });
      return;
    }

    if (protectedAnalyst && !isAnalystAuthenticated) {
      navigate('/analyst/login', { replace: true });
      return;
    }

    if (protectedVoter && !isVoterAuthenticated) {
      navigate('/voter/login', { replace: true });
      return;
    }

    if (path === '/vote/check-in' && !voterState.terminalToken) {
      navigate('/terminal/setup', { replace: true });
      return;
    }

    if (
      path === '/vote/registration-status' &&
      (!voterState.ballotToken || voterState.phase !== 'verified')
    ) {
      navigate(
        voterState.ballotToken && voterState.phase === 'ballot'
          ? '/vote/ballot'
          : voterState.ballotToken && voterState.phase === 'confirm'
            ? '/vote/confirm'
            : voterState.terminalToken
              ? '/vote/check-in'
              : '/terminal/setup',
        { replace: true }
      );
      return;
    }

    if (path === '/vote/registration-failed' && !failure) {
      navigate(voterState.terminalToken ? '/vote/check-in' : '/terminal/setup', {
        replace: true,
      });
      return;
    }

    if (path === '/vote/ballot' && (!voterState.ballotToken || voterState.phase !== 'ballot')) {
      navigate(
        voterState.ballotToken && voterState.phase === 'verified'
          ? '/vote/registration-status'
          : voterState.ballotToken && voterState.phase === 'confirm'
            ? '/vote/confirm'
            : voterState.terminalToken
              ? '/vote/check-in'
              : '/terminal/setup',
        { replace: true }
      );
      return;
    }

    if (
      path === '/vote/confirm' &&
      (!voterState.ballotToken || !voterState.selectedParty || voterState.phase !== 'confirm')
    ) {
      navigate(
        voterState.ballotToken && voterState.phase === 'ballot'
          ? '/vote/ballot'
          : voterState.ballotToken && voterState.phase === 'verified'
            ? '/vote/registration-status'
            : voterState.terminalToken
              ? '/vote/check-in'
              : '/terminal/setup',
        { replace: true }
      );
      return;
    }

    if (path === '/vote/success' && voterState.phase !== 'done') {
      navigate(voterState.terminalToken ? '/vote/check-in' : '/terminal/setup', {
        replace: true,
      });
      return;
    }

    if (path === '/vote/failed' && !failure) {
      navigate(voterState.terminalToken ? '/vote/check-in' : '/terminal/setup', {
        replace: true,
      });
    }
  }, [
    path,
    loading,
    isAnalystAuthenticated,
    isVoterAuthenticated,
    voterState.terminalToken,
    voterState.ballotToken,
    voterState.selectedParty,
    voterState.phase,
    failure,
    navigate,
  ]);

  const inAnalystMode = isAnalystPath(path) && isAnalystAuthenticated;

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F8] text-[#0B1220]">
      <PortalHeader path={path} navigate={navigate} />

      <main
        className={`flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 ${
          inAnalystMode ? 'pb-24 sm:pb-12' : 'pb-12'
        }`}
      >
        {path === '/' && (
          <AuthGatewayPage
            health={health}
            onRefreshHealth={() => void refreshHealth()}
            refreshingHealth={refreshingHealth}
            navigate={navigate}
          />
        )}

        {path === '/voter/login' && !isVoterAuthenticated && !isAnalystAuthenticated && (
          <VoterLoginPage navigate={navigate} />
        )}
        {path === '/voter/register-account' && !isVoterAuthenticated && !isAnalystAuthenticated && (
          <VoterSignUpPage navigate={navigate} />
        )}

        {path === '/terminal/setup' && isVoterAuthenticated && (
          <TerminalSetupPage
            health={health}
            onRefreshHealth={() => void refreshHealth()}
            refreshingHealth={refreshingHealth}
            navigate={navigate}
          />
        )}
        {path === '/vote/check-in' && isVoterAuthenticated && voterState.terminalToken && (
          <VoterCheckInPage navigate={navigate} />
        )}
        {path === '/vote/registration-status' &&
          isVoterAuthenticated &&
          voterState.ballotToken &&
          voterState.phase === 'verified' && <RegistrationVerifiedPage navigate={navigate} />}
        {path === '/vote/registration-failed' && isVoterAuthenticated && failure && (
          <RegistrationFailedPage navigate={navigate} />
        )}
        {path === '/vote/ballot' &&
          isVoterAuthenticated &&
          voterState.ballotToken &&
          voterState.phase === 'ballot' && <BallotPage navigate={navigate} />}
        {path === '/vote/confirm' &&
          isVoterAuthenticated &&
          voterState.ballotToken &&
          voterState.selectedParty &&
          voterState.phase === 'confirm' && <ConfirmBallotPage navigate={navigate} />}
        {path === '/vote/success' && isVoterAuthenticated && voterState.phase === 'done' && (
          <VoteSuccessPage navigate={navigate} />
        )}
        {path === '/vote/failed' && isVoterAuthenticated && failure && (
          <VoteFailedPage navigate={navigate} />
        )}

        {path === '/analyst/login' && !isAnalystAuthenticated && !isVoterAuthenticated && (
          <AnalystLoginPage navigate={navigate} />
        )}
        {path === '/analyst/dashboard' && isAnalystAuthenticated && (
          <AnalystOverviewPage
            health={health}
            onRefreshHealth={() => void refreshHealth()}
            refreshingHealth={refreshingHealth}
            navigate={navigate}
          />
        )}
        {path === '/analyst/provinces' && isAnalystAuthenticated && (
          <AnalystProvincesPage
            health={health}
            onRefreshHealth={() => void refreshHealth()}
            refreshingHealth={refreshingHealth}
          />
        )}
        {path === '/analyst/audit' && isAnalystAuthenticated && (
          <AnalystAuditPage
            health={health}
            onRefreshHealth={() => void refreshHealth()}
            refreshingHealth={refreshingHealth}
          />
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <VoterFlowProvider>
          <AppRouter />
        </VoterFlowProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
