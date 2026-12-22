import type { HealthStatus } from '../../types';
import { IntegrityPanel } from '../IntegrityPanel';

interface AnalystAuditPageProps {
  health: HealthStatus | null;
  onRefreshHealth: () => void;
  refreshingHealth: boolean;
}

export function AnalystAuditPage({
  health,
  onRefreshHealth,
  refreshingHealth,
}: AnalystAuditPageProps) {
  return (
    <IntegrityPanel
      health={health}
      onRefreshHealth={onRefreshHealth}
      refreshingHealth={refreshingHealth}
    />
  );
}
