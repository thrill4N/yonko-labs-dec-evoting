export type ProvinceCode = 'BAL' | 'LIB' | 'VOT' | 'FRA';
export type PartyCode = 'red' | 'blue' | 'gold' | 'green';
export type AppTab = 'vote' | 'results' | 'integrity';

export interface ProvinceInfo {
  code: ProvinceCode;
  name: string;
}

export interface PartyInfo {
  code: PartyCode;
  name: string;
  colour: string;
}

// Fixed domain facts from the System Requirements Document (Section 1 & 5)
export const PROVINCES: ProvinceInfo[] = [
  { code: 'BAL', name: 'Ballotia' },
  { code: 'LIB', name: 'Liberia' },
  { code: 'VOT', name: 'Votara' },
  { code: 'FRA', name: 'Franchisia' },
];

export const PARTIES: PartyInfo[] = [
  { code: 'red', name: 'Red Party', colour: '#B3261E' },
  { code: 'blue', name: 'Blue Party', colour: '#1F5FAD' },
  { code: 'gold', name: 'Gold Party', colour: '#B8860B' },
  { code: 'green', name: 'Green Party', colour: '#2E7D4F' },
];

export interface HealthStatus {
  status: string;
  firebaseAuthConfigured: boolean;
  registryConfigured: boolean;
  ballotBoxConfigured: boolean;
  hmacKeyConfigured: boolean;
  officialPinConfigured: boolean;
  isolationOk: boolean;
  registryConnected: boolean;
  ballotBoxConnected: boolean;
  missingKeys: string[];
}

export interface SrdAnalystSession {
  id: string;
  label: string;
  authMethod: 'srd';
}

export interface ElectionLifecycleState {
  status: 'not_open' | 'open' | 'closed';
  openedAt: string | null;
  closedAt: string | null;
}

export interface PartyResult {
  code: PartyCode;
  name: string;
  colour: string;
  votes: number;
  sharePct: number;
  rank: number;
}

export interface ProvinceResult {
  code: ProvinceCode;
  name: string;
  registered: number;
  votersMarked: number;
  votesCast: number;
  ballotsStored: number;
  tallySum: number;
  turnoutPct: number;
  consistent: boolean;
  parties: PartyResult[];
}

export interface ResultsSnapshot {
  generatedAt: string;
  national: {
    registered: number;
    votersMarked: number;
    votesCast: number;
    turnoutPct: number;
    provincesReporting: number;
    totalProvinces: number;
    parties: PartyResult[];
  };
  provinces: ProvinceResult[];
}

export interface ReconciliationRow {
  provinceCode: ProvinceCode;
  provinceName: string;
  registered: number;
  votersMarked: number;
  ballotsStored: number;
  tallySum: number;
  gapPending: number;
  tallyMatch: boolean;
  healthy: boolean;
}

export interface AuditEvent {
  seq: number;
  eventType: string;
  detail: Record<string, unknown>;
  hashPrefix: string;
  prevHashPrefix: string;
  createdAt: string;
}

export interface AuditResponse {
  events: AuditEvent[];
  reconciliation: ReconciliationRow[];
}

export interface ChainVerificationResult {
  valid: boolean;
  entriesChecked: number;
  brokenAtSeq: number | null;
  headHashPrefix: string | null;
  checkedAt: string;
}

export interface CheckpointResult {
  recorded: boolean;
  totalBallots: number;
  provinces: Record<string, { ballots: number; tallySum: number }>;
}

export class ApiClientError extends Error {
  status: number;
  code: string;
  missingKeys: string[];

  constructor(status: number, code: string, message: string, missingKeys: string[] = []) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.missingKeys = missingKeys;
  }
}
