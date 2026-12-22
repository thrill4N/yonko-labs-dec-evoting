import {
  createContext,
  useCallback,
  useContext,
  useReducer,
  useState,
  type ReactNode,
} from 'react';
import {
  initialVotingState,
  votingReducer,
  type VotingAction,
  type VotingState,
} from '../lib/votingStateMachine';

export interface VoteFailureContext {
  code: string;
  title: string;
  message: string;
  missingKeys?: string[];
  /** Determines which safe action buttons appear on /vote/failed */
  stage: 'checkin' | 'ballot' | 'terminal';
  canRetrySameToken?: boolean;
  canLogLostToken?: boolean;
}

interface VoterFlowContextValue {
  state: VotingState;
  dispatch: React.Dispatch<VotingAction>;
  failure: VoteFailureContext | null;
  setFailure: (failure: VoteFailureContext | null) => void;
  clearFailure: () => void;
  clearAllVoterMemory: () => void;
}

const VoterFlowContext = createContext<VoterFlowContextValue | null>(null);

export function VoterFlowProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(votingReducer, initialVotingState);
  const [failure, setFailureState] = useState<VoteFailureContext | null>(null);

  const setFailure = useCallback((next: VoteFailureContext | null) => {
    setFailureState(next);
  }, []);

  const clearFailure = useCallback(() => {
    setFailureState(null);
  }, []);

  const clearAllVoterMemory = useCallback(() => {
    setFailureState(null);
    dispatch({ type: 'CHANGE_PROVINCE' });
  }, []);

  return (
    <VoterFlowContext.Provider
      value={{ state, dispatch, failure, setFailure, clearFailure, clearAllVoterMemory }}
    >
      {children}
    </VoterFlowContext.Provider>
  );
}

export function useVoterFlow(): VoterFlowContextValue {
  const ctx = useContext(VoterFlowContext);
  if (!ctx) {
    throw new Error('useVoterFlow must be used inside VoterFlowProvider');
  }
  return ctx;
}
