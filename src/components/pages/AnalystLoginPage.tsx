import { useEffect } from 'react';
import type { AppPath } from '../../lib/router';
import { AnalystSignInCard } from '../AnalystSignInCard';
import { useAuth } from '../AuthContext';

interface AnalystLoginPageProps {
  navigate: (next: AppPath, options?: { replace?: boolean }) => void;
}

export function AnalystLoginPage({ navigate }: AnalystLoginPageProps) {
  const { isAuthenticated, loading } = useAuth();

  useEffect(() => {
    if (!loading && isAuthenticated) {
      navigate('/analyst/dashboard', { replace: true });
    }
  }, [loading, isAuthenticated, navigate]);

  if (loading) {
    return (
      <div className="max-w-md mx-auto py-16 text-center text-sm text-[#475569]">
        Checking session…
      </div>
    );
  }

  return (
    <div className="py-4 sm:py-10">
      <AnalystSignInCard
        eyebrow="Election Analyst Portal"
        heading="Sign in to view election analytics"
        description="Use your 8-character analyst identifier and password (or Google). Once signed in, you will have read-only access to national totals, provincial results, and audit verification."
      />
    </div>
  );
}
