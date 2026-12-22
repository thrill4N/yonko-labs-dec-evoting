import type { PartyCode, ProvinceCode } from '../types';

export type VotingPhase = 'setup' | 'checkin' | 'verified' | 'ballot' | 'confirm' | 'done';

export interface ActiveProvince {
  code: ProvinceCode;
  name: string;
}

export interface VotingAlert {
  tone: 'error' | 'warning' | 'info';
  title: string;
  message: string;
  missingKeys?: string[];
}

export interface VotingFieldErrors {
  province?: string;
  pin?: string;
  voterId?: string;
  party?: string;
  confirm?: string;
}

export interface VotingState {
  phase: VotingPhase;
  selectedProvince: ProvinceCode | '';
  pin: string;
  activeProvince: ActiveProvince | null;
  terminalToken: string | null;
  voterId: string;
  ballotToken: string | null;
  selectedParty: PartyCode | '';
  confirmedFinal: boolean;
  fieldErrors: VotingFieldErrors;
  alert: VotingAlert | null;
  retryCount: number;
  lostTokenLogged: boolean;
  submitting: boolean;
}

export type VotingAction =
  | { type: 'SELECT_PROVINCE'; province: ProvinceCode }
  | { type: 'SET_PIN'; pin: string; error?: string }
  | { type: 'SET_VOTER_ID'; voterId: string; error?: string }
  | { type: 'SELECT_PARTY'; party: PartyCode }
  | { type: 'SET_CONFIRMED_FINAL'; confirmed: boolean }
  | { type: 'SET_FIELD_ERRORS'; errors: VotingFieldErrors }
  | { type: 'SET_ALERT'; alert: VotingAlert | null }
  | { type: 'SET_SUBMITTING'; submitting: boolean }
  | { type: 'TERMINAL_OPENED'; terminalToken: string; province: ActiveProvince }
  | { type: 'CHECKIN_SUCCEEDED'; ballotToken: string }
  | { type: 'PROCEED_TO_BALLOT' }
  | { type: 'GO_TO_CONFIRM' }
  | { type: 'BACK_TO_BALLOT' }
  | { type: 'INCREMENT_RETRY'; alert: VotingAlert }
  | { type: 'LOST_TOKEN_LOGGED' }
  | { type: 'BALLOT_RECORDED' }
  | { type: 'RESET_VOTER' }
  | { type: 'CHANGE_PROVINCE' };

export const initialVotingState: VotingState = {
  phase: 'setup',
  selectedProvince: '',
  pin: '',
  activeProvince: null,
  terminalToken: null,
  voterId: '',
  ballotToken: null,
  selectedParty: '',
  confirmedFinal: false,
  fieldErrors: {},
  alert: null,
  retryCount: 0,
  lostTokenLogged: false,
  submitting: false,
};

/**
 * Explicit voting terminal state machine.
 * Enforces valid transitions so stale UI state cannot bypass check-in,
 * selection, or confirmation, and ensures voter/ballot data is wiped on reset.
 */
export function votingReducer(state: VotingState, action: VotingAction): VotingState {
  switch (action.type) {
    case 'SELECT_PROVINCE':
      return {
        ...state,
        selectedProvince: action.province,
        fieldErrors: { ...state.fieldErrors, province: undefined },
        alert: null,
      };

    case 'SET_PIN':
      return {
        ...state,
        pin: action.pin,
        fieldErrors: { ...state.fieldErrors, pin: action.error },
        alert: null,
      };

    case 'SET_VOTER_ID':
      return {
        ...state,
        voterId: action.voterId,
        fieldErrors: { ...state.fieldErrors, voterId: action.error },
        alert: null,
      };

    case 'SELECT_PARTY':
      if (state.phase !== 'ballot') return state;
      return {
        ...state,
        selectedParty: action.party,
        fieldErrors: { ...state.fieldErrors, party: undefined },
        alert: null,
      };

    case 'SET_CONFIRMED_FINAL':
      if (state.phase !== 'confirm') return state;
      return {
        ...state,
        confirmedFinal: action.confirmed,
        fieldErrors: action.confirmed
          ? { ...state.fieldErrors, confirm: undefined }
          : state.fieldErrors,
      };

    case 'SET_FIELD_ERRORS':
      return { ...state, fieldErrors: action.errors };

    case 'SET_ALERT':
      return { ...state, alert: action.alert };

    case 'SET_SUBMITTING':
      return { ...state, submitting: action.submitting };

    case 'TERMINAL_OPENED':
      return {
        ...state,
        phase: 'checkin',
        terminalToken: action.terminalToken,
        activeProvince: action.province,
        pin: '',
        voterId: '',
        ballotToken: null,
        selectedParty: '',
        confirmedFinal: false,
        fieldErrors: {},
        alert: null,
        retryCount: 0,
        lostTokenLogged: false,
        submitting: false,
      };

    case 'CHECKIN_SUCCEEDED':
      if (!state.terminalToken) return state;
      return {
        ...state,
        phase: 'verified',
        ballotToken: action.ballotToken,
        voterId: '', // Immediately drop raw voter ID from memory once verified
        selectedParty: '',
        confirmedFinal: false,
        fieldErrors: {},
        alert: null,
        retryCount: 0,
        lostTokenLogged: false,
        submitting: false,
      };

    case 'PROCEED_TO_BALLOT':
      if (state.phase !== 'verified' || !state.ballotToken) return state;
      return {
        ...state,
        phase: 'ballot',
        selectedParty: '',
        confirmedFinal: false,
        fieldErrors: {},
        alert: null,
      };

    case 'GO_TO_CONFIRM':
      if (state.phase !== 'ballot' || !state.ballotToken || !state.selectedParty) return state;
      return {
        ...state,
        phase: 'confirm',
        confirmedFinal: false,
        fieldErrors: {},
        alert: null,
      };

    case 'BACK_TO_BALLOT':
      if (state.phase !== 'confirm' || !state.ballotToken || state.submitting) return state;
      return {
        ...state,
        phase: 'ballot',
        confirmedFinal: false,
        alert: null,
        fieldErrors: {},
      };

    case 'INCREMENT_RETRY':
      return {
        ...state,
        retryCount: state.retryCount + 1,
        alert: action.alert,
        submitting: false,
      };

    case 'LOST_TOKEN_LOGGED':
      return {
        ...state,
        lostTokenLogged: true,
        alert: null,
        submitting: false,
      };

    case 'BALLOT_RECORDED':
      return {
        ...state,
        phase: 'done',
        voterId: '',
        ballotToken: null,
        selectedParty: '',
        confirmedFinal: false,
        fieldErrors: {},
        alert: null,
        retryCount: 0,
        lostTokenLogged: false,
        submitting: false,
      };

    case 'RESET_VOTER':
      if (!state.terminalToken) {
        return { ...initialVotingState };
      }
      return {
        ...state,
        phase: 'checkin',
        voterId: '',
        ballotToken: null,
        selectedParty: '',
        confirmedFinal: false,
        fieldErrors: {},
        alert: null,
        retryCount: 0,
        lostTokenLogged: false,
        submitting: false,
      };

    case 'CHANGE_PROVINCE':
      return { ...initialVotingState };
  }
}
