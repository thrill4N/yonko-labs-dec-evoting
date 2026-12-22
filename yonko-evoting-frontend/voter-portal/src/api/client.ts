export { api } from '../../../analyst-dashboard/src/api/client';
import type { UnifiedApi } from '../../../analyst-dashboard/src/api/client';

export type VoterApi = Pick<
  UnifiedApi,
  'setupTerminal' | 'checkIn' | 'castBallot' | 'reportLostToken' | 'electionStatus' | 'finalResults'
>;

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}
