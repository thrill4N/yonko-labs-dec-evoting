import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import { argon2Verify } from 'hash-wasm';
import pg from 'pg';
import {
  bootstrapDualDatabases,
  importVotersIntoProjectA,
  prepareVoterCsv,
  VoterImportError,
} from './scripts/voterImport.js';
import {
  classifyDatabaseError,
  DatabaseConfigError,
  parsePostgresUrl,
} from './scripts/dbConfig.js';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ---------------------------------------------------------------------------
// Domain Constants & Types
// ---------------------------------------------------------------------------
type ProvinceCode = 'BAL' | 'LIB' | 'VOT' | 'FRA';
type PartyCode = 'red' | 'blue' | 'gold' | 'green';
type ElectionLifecycleStatus = 'not_open' | 'open' | 'closed';

interface ElectionLifecycleState {
  status: ElectionLifecycleStatus;
  openedAt: string | null;
  closedAt: string | null;
}

interface ElectionLifecycleRow {
  status: ElectionLifecycleStatus;
  opened_at: Date | string | null;
  closed_at: Date | string | null;
}

const PROVINCES: Record<ProvinceCode, string> = {
  BAL: 'Ballotia',
  LIB: 'Liberia',
  VOT: 'Votara',
  FRA: 'Franchisia',
};

const PARTIES: Array<{ code: PartyCode; name: string; colour: string }> = [
  { code: 'red', name: 'Red Party', colour: '#B3261E' },
  { code: 'blue', name: 'Blue Party', colour: '#1F5FAD' },
  { code: 'gold', name: 'Gold Party', colour: '#B8860B' },
  { code: 'green', name: 'Green Party', colour: '#2E7D4F' },
];

const PROVINCE_SET = new Set<string>(Object.keys(PROVINCES));
const PARTY_SET = new Set<string>(PARTIES.map((p) => p.code));
const AUDIT_ADVISORY_LOCK_KEY = 9417203;
const GENESIS_PREV_HASH = '0'.repeat(64);
const AUDIT_SCHEMA_VERSION = 1;

interface FirebaseConfigFile {
  projectId?: string;
}

interface VerifiedAnalystUser {
  uid: string;
  label: string;
  authMethod: 'srd' | 'firebase';
  email?: string;
  emailVerified?: boolean;
}

const ANALYST_SESSION_COOKIE = 'dec_analyst_session';
const CSRF_COOKIE = 'dec_csrf';
const ANALYST_LOCKOUT_THRESHOLD = 5;
const ANALYST_LOCKOUT_MINUTES = 15;
const ANALYST_SESSION_TTL_HOURS = 8;

interface TokenPayload {
  purpose: 'terminal' | 'ballot';
  province: ProvinceCode;
  nonce: string;
  iat: number;
  exp: number;
}

interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    missingKeys?: string[];
  };
}

class HttpError extends Error {
  status: number;
  code: string;
  missingKeys?: string[];

  constructor(status: number, code: string, message: string, missingKeys?: string[]) {
    super(message);
    this.status = status;
    this.code = code;
    this.missingKeys = missingKeys;
  }
}

// ---------------------------------------------------------------------------
// Configuration Loader (env-only, zero hardcoded secrets)
// ---------------------------------------------------------------------------
function loadFirebaseProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID) {
    return process.env.FIREBASE_PROJECT_ID.trim();
  }
  const configPath = path.join(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseConfigFile;
    if (parsed.projectId) {
      return parsed.projectId;
    }
  }
  return '';
}

const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  projectADbUrl: (process.env.PROJECT_A_DATABASE_URL || '').trim(),
  projectBDbUrl: (process.env.PROJECT_B_DATABASE_URL || '').trim(),
  projectATargetLabel: (process.env.PROJECT_A_TARGET_LABEL || '').trim(),
  projectBTargetLabel: (process.env.PROJECT_B_TARGET_LABEL || '').trim(),
  sslRejectUnauthorized: (process.env.SUPABASE_SSL_REJECT_UNAUTHORIZED || 'true').toLowerCase() !== 'false',
  voterHmacKey: (process.env.VOTER_HMAC_KEY || '').trim(),
  ballotSigningKey:
    (process.env.BALLOT_TOKEN_SIGNING_KEY || '').trim() || crypto.randomBytes(32).toString('hex'),
  terminalSigningKey:
    (process.env.TERMINAL_TOKEN_SIGNING_KEY || '').trim() || crypto.randomBytes(32).toString('hex'),
  officialPinHash: (process.env.OFFICIAL_PIN_HASH || '').trim(),
  officialPin: (process.env.OFFICIAL_PIN || '').trim(),
  firebaseProjectId: loadFirebaseProjectId(),
  allowedAnalystEmails: (process.env.ALLOWED_ANALYST_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
};

// ---------------------------------------------------------------------------
// Audit Chain Canonicalizer (matches backend/app/application/audit_chain.py)
// ---------------------------------------------------------------------------
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`;
}

function computeAuditHash(
  prevHash: string,
  eventType: string,
  detail: Record<string, unknown>,
  version: number = AUDIT_SCHEMA_VERSION
): string {
  const payload = `${prevHash}|${eventType}|${canonicalJson(detail)}|${version}`;
  return crypto.createHash('sha256').update(payload, 'utf-8').digest('hex');
}

function coarsenUtcTimestamp(bucketMinutes = 5): string {
  const now = new Date();
  const floored = Math.floor(now.getUTCMinutes() / bucketMinutes) * bucketMinutes;
  now.setUTCMinutes(floored, 0, 0);
  return now.toISOString();
}

// ---------------------------------------------------------------------------
// Cryptography & Token Service (OOP encapsulation)
// ---------------------------------------------------------------------------
class CryptoService {
  private readonly ballotKey: Buffer;
  private readonly terminalKey: Buffer;

  constructor(ballotKey: string, terminalKey: string) {
    this.ballotKey = crypto.createHash('sha256').update(ballotKey).digest();
    this.terminalKey = crypto.createHash('sha256').update(terminalKey).digest();
  }

  hmacVoterId(voterId: string, secretKey: string): string {
    return crypto.createHmac('sha256', secretKey).update(voterId, 'utf-8').digest('hex');
  }

  verifyOfficialPin(submittedPin: string): boolean {
    if (config.officialPinHash) {
      const parts = config.officialPinHash.split('$');
      if (parts.length !== 3 || parts[0] !== 'scrypt') {
        return false;
      }
      const salt = Buffer.from(parts[1], 'hex');
      const expected = Buffer.from(parts[2], 'hex');
      const derived = crypto.scryptSync(submittedPin, salt, expected.length);
      return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
    }

    if (config.officialPin) {
      const expectedDigest = crypto.createHash('sha256').update(config.officialPin, 'utf-8').digest();
      const actualDigest = crypto.createHash('sha256').update(submittedPin, 'utf-8').digest();
      return crypto.timingSafeEqual(expectedDigest, actualDigest);
    }

    throw new HttpError(
      503,
      'OFFICIAL_PIN_NOT_CONFIGURED',
      'Set OFFICIAL_PIN_HASH (recommended) or OFFICIAL_PIN in your server environment (.env) before opening a polling terminal.',
      ['OFFICIAL_PIN_HASH']
    );
  }

  async verifyAnalystPassword(storedHash: string, plaintext: string): Promise<boolean> {
    if (!storedHash || !plaintext) {
      return false;
    }
    try {
      if (storedHash.startsWith('$argon2id$')) {
        return await argon2Verify({ password: plaintext, hash: storedHash });
      }
      if (storedHash.startsWith('scrypt$')) {
        const parts = storedHash.split('$');
        if (parts.length !== 3) return false;
        const salt = Buffer.from(parts[1], 'hex');
        const expected = Buffer.from(parts[2], 'hex');
        const derived = crypto.scryptSync(plaintext, salt, expected.length);
        return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
      }
      return false;
    } catch {
      return false;
    }
  }

  hashSessionToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken, 'utf-8').digest('hex');
  }

  signToken(purpose: 'terminal' | 'ballot', province: ProvinceCode, ttlSeconds: number): string {
    const now = Math.floor(Date.now() / 1000);
    const payload: TokenPayload = {
      purpose,
      province,
      nonce: crypto.randomBytes(18).toString('base64url'),
      iat: now,
      exp: now + ttlSeconds,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
    const key = purpose === 'ballot' ? this.ballotKey : this.terminalKey;
    const signature = crypto.createHmac('sha256', key).update(encoded).digest('base64url');
    return `${encoded}.${signature}`;
  }

  verifyToken(token: string, expectedPurpose: 'terminal' | 'ballot'): TokenPayload {
    const dotIndex = token.indexOf('.');
    if (dotIndex <= 0 || dotIndex !== token.lastIndexOf('.')) {
      throw new HttpError(401, 'INVALID_TOKEN', 'The supplied credential format is invalid.');
    }
    const encoded = token.slice(0, dotIndex);
    const providedSig = token.slice(dotIndex + 1);
    const key = expectedPurpose === 'ballot' ? this.ballotKey : this.terminalKey;
    const expectedSig = crypto.createHmac('sha256', key).update(encoded).digest('base64url');

    const a = Buffer.from(providedSig, 'utf-8');
    const b = Buffer.from(expectedSig, 'utf-8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new HttpError(401, 'INVALID_TOKEN', 'Token signature verification failed.');
    }

    let parsed: TokenPayload;
    try {
      parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as TokenPayload;
    } catch {
      throw new HttpError(401, 'INVALID_TOKEN', 'Token payload could not be parsed.');
    }

    if (
      parsed.purpose !== expectedPurpose ||
      !PROVINCE_SET.has(parsed.province) ||
      typeof parsed.nonce !== 'string' ||
      parsed.nonce.length < 16 ||
      typeof parsed.exp !== 'number'
    ) {
      throw new HttpError(401, 'INVALID_TOKEN', 'Token claims are invalid or have wrong purpose.');
    }

    const now = Math.floor(Date.now() / 1000);
    if (parsed.exp <= now) {
      throw new HttpError(401, 'TOKEN_EXPIRED', 'This session or ballot token has expired.');
    }

    return parsed;
  }
}

// ---------------------------------------------------------------------------
// Firebase ID Token Verifier (Zero IAM — uses Google's public JWKS)
// ---------------------------------------------------------------------------
interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  n?: string;
  e?: string;
}

class FirebaseTokenVerifier {
  private readonly projectId: string;
  private keys: Map<string, crypto.KeyObject> = new Map();
  private expiresAt = 0;

  constructor(projectId: string) {
    this.projectId = projectId;
  }

  private async refreshKeysIfNeeded(): Promise<void> {
    if (this.keys.size > 0 && Date.now() < this.expiresAt) {
      return;
    }
    const response = await fetch(
      'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
    );
    if (!response.ok) {
      throw new HttpError(503, 'AUTH_SERVICE_UNAVAILABLE', 'Unable to verify Firebase token keys.');
    }
    const cacheControl = response.headers.get('cache-control') || '';
    const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
    const maxAgeSeconds = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]), 3600) : 900;

    const body = (await response.json()) as { keys?: JwkKey[] };
    const nextMap = new Map<string, crypto.KeyObject>();
    for (const jwk of body.keys || []) {
      if (jwk.kid && jwk.kty === 'RSA' && jwk.n && jwk.e) {
        const keyObject = crypto.createPublicKey({
          key: { kty: 'RSA', n: jwk.n, e: jwk.e },
          format: 'jwk',
        });
        nextMap.set(jwk.kid, keyObject);
      }
    }
    this.keys = nextMap;
    this.expiresAt = Date.now() + maxAgeSeconds * 1000;
  }

  async verify(idToken: string): Promise<VerifiedAnalystUser> {
    if (!this.projectId) {
      throw new HttpError(503, 'AUTH_NOT_CONFIGURED', 'Firebase project ID is not configured.');
    }

    const parts = idToken.split('.');
    if (parts.length !== 3) {
      throw new HttpError(401, 'INVALID_AUTH_TOKEN', 'Invalid Firebase ID token format.');
    }

    let header: { alg?: string; kid?: string };
    let payload: {
      iss?: string;
      aud?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
      firebase?: {
        sign_in_provider?: string;
      };
    };
    try {
      header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf-8')) as {
        alg?: string;
        kid?: string;
      };
      payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')) as typeof payload;
    } catch {
      throw new HttpError(401, 'INVALID_AUTH_TOKEN', 'Could not decode Firebase ID token.');
    }

    if (header.alg !== 'RS256' || !header.kid) {
      throw new HttpError(401, 'INVALID_AUTH_TOKEN', 'Unsupported signing algorithm.');
    }

    await this.refreshKeysIfNeeded();
    let publicKey = this.keys.get(header.kid);
    if (!publicKey) {
      this.expiresAt = 0;
      await this.refreshKeysIfNeeded();
      publicKey = this.keys.get(header.kid);
    }
    if (!publicKey) {
      throw new HttpError(401, 'INVALID_AUTH_TOKEN', 'Signing key not recognized.');
    }

    const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf-8');
    const signature = Buffer.from(parts[2], 'base64url');
    const valid = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
    if (!valid) {
      throw new HttpError(401, 'INVALID_AUTH_TOKEN', 'Firebase token signature check failed.');
    }

    const now = Math.floor(Date.now() / 1000);
    const expectedIssuer = `https://securetoken.google.com/${this.projectId}`;
    if (
      payload.iss !== expectedIssuer ||
      payload.aud !== this.projectId ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      payload.exp <= now ||
      typeof payload.iat !== 'number' ||
      payload.iat > now + 300
    ) {
      throw new HttpError(401, 'INVALID_AUTH_TOKEN', 'Firebase token claims expired or invalid.');
    }

    if (!payload.email || payload.email_verified !== true) {
      throw new HttpError(403, 'EMAIL_NOT_VERIFIED', 'A verified email address is required.');
    }

    const normalizedEmail = payload.email.toLowerCase();
    const isBootstrapAdmin = normalizedEmail === 'nkululekofreed11@gmail.com';
    const isOrgAnalystDomain = /^[a-z0-9._%+-]+@analyst\.yonkolab\.com$/i.test(normalizedEmail);

    if (!isBootstrapAdmin && !isOrgAnalystDomain) {
      throw new HttpError(
        403,
        'INVALID_ANALYST_DOMAIN',
        'Invalid analyst credentials. Only organization accounts ending in @analyst.YonkoLab.com are authorized for the analyst role.'
      );
    }

    if (
      config.allowedAnalystEmails.length > 0 &&
      !isBootstrapAdmin &&
      !config.allowedAnalystEmails.includes(normalizedEmail)
    ) {
      throw new HttpError(
        403,
        'ANALYST_NOT_AUTHORIZED',
        'This @analyst.YonkoLab.com account is not on the authorized election analyst list.'
      );
    }

    return {
      uid: payload.sub,
      label: payload.email,
      authMethod: 'firebase',
      email: payload.email,
      emailVerified: true,
    };
  }
}

// ---------------------------------------------------------------------------
// Isolated Dual-Pool Supabase Database Manager
// ---------------------------------------------------------------------------
class DualDatabaseManager {
  private readonly registryPool: pg.Pool | null;
  private readonly ballotBoxPool: pg.Pool | null;
  private readonly registryConfigError: { code: string; message: string } | null = null;
  private readonly ballotBoxConfigError: { code: string; message: string } | null = null;
  readonly isolatedConflict: boolean;

  constructor(registryUrl: string, ballotBoxUrl: string, rejectUnauthorized: boolean) {
    let parsedA: ReturnType<typeof parsePostgresUrl> | null = null;
    let parsedB: ReturnType<typeof parsePostgresUrl> | null = null;

    if (registryUrl) {
      try {
        parsedA = parsePostgresUrl(registryUrl, 'PROJECT_A_DATABASE_URL', rejectUnauthorized);
      } catch (err) {
        this.registryConfigError = classifyDatabaseError(err);
      }
    }

    if (ballotBoxUrl) {
      try {
        parsedB = parsePostgresUrl(ballotBoxUrl, 'PROJECT_B_DATABASE_URL', rejectUnauthorized);
      } catch (err) {
        this.ballotBoxConfigError = classifyDatabaseError(err);
      }
    }

    this.isolatedConflict = Boolean(
      parsedA && parsedB && parsedA.canonicalKey === parsedB.canonicalKey
    );

    this.registryPool =
      parsedA && !this.isolatedConflict
        ? new Pool({
            ...parsedA.poolConfig,
            max: 6,
            idleTimeoutMillis: 20_000,
            connectionTimeoutMillis: 6_000,
          })
        : null;

    this.ballotBoxPool =
      parsedB && !this.isolatedConflict
        ? new Pool({
            ...parsedB.poolConfig,
            max: 6,
            idleTimeoutMillis: 20_000,
            connectionTimeoutMillis: 6_000,
          })
        : null;
  }

  getRegistryPool(): pg.Pool {
    if (this.isolatedConflict) {
      throw new HttpError(
        503,
        'DATABASE_ISOLATION_VIOLATION',
        'PROJECT_A_DATABASE_URL and PROJECT_B_DATABASE_URL must point to two separate Supabase PostgreSQL databases.'
      );
    }
    if (this.registryConfigError) {
      throw new HttpError(
        503,
        this.registryConfigError.code,
        this.registryConfigError.message,
        ['PROJECT_A_DATABASE_URL']
      );
    }
    if (!this.registryPool) {
      throw new HttpError(
        503,
        'DATABASE_NOT_CONFIGURED',
        'Project A (Voter Registry) database URL is missing. Set PROJECT_A_DATABASE_URL in your server environment (.env).',
        ['PROJECT_A_DATABASE_URL']
      );
    }
    return this.registryPool;
  }

  getBallotBoxPool(): pg.Pool {
    if (this.isolatedConflict) {
      throw new HttpError(
        503,
        'DATABASE_ISOLATION_VIOLATION',
        'PROJECT_A_DATABASE_URL and PROJECT_B_DATABASE_URL must point to two separate Supabase PostgreSQL databases.'
      );
    }
    if (this.ballotBoxConfigError) {
      throw new HttpError(
        503,
        this.ballotBoxConfigError.code,
        this.ballotBoxConfigError.message,
        ['PROJECT_B_DATABASE_URL']
      );
    }
    if (!this.ballotBoxPool) {
      throw new HttpError(
        503,
        'DATABASE_NOT_CONFIGURED',
        'Project B (Ballot Box) database URL is missing. Set PROJECT_B_DATABASE_URL in your server environment (.env).',
        ['PROJECT_B_DATABASE_URL']
      );
    }
    return this.ballotBoxPool;
  }

  async checkHealth(): Promise<{
    registryConfigured: boolean;
    ballotBoxConfigured: boolean;
    hmacKeyConfigured: boolean;
    officialPinConfigured: boolean;
    isolationOk: boolean;
    registryConnected: boolean;
    ballotBoxConnected: boolean;
    registryErrorCode?: string;
    registryError?: string;
    ballotBoxErrorCode?: string;
    ballotBoxError?: string;
  }> {
    let registryConnected = false;
    let ballotBoxConnected = false;
    let registryErrorCode: string | undefined = this.registryConfigError?.code;
    let registryError: string | undefined = this.registryConfigError?.message;
    let ballotBoxErrorCode: string | undefined = this.ballotBoxConfigError?.code;
    let ballotBoxError: string | undefined = this.ballotBoxConfigError?.message;

    if (this.registryPool) {
      try {
        await this.registryPool.query('SELECT 1');
        registryConnected = true;
      } catch (err) {
        registryConnected = false;
        const classified = classifyDatabaseError(err);
        registryErrorCode = classified.code;
        registryError = classified.message;
      }
    }

    if (this.ballotBoxPool) {
      try {
        await this.ballotBoxPool.query('SELECT 1');
        ballotBoxConnected = true;
      } catch (err) {
        ballotBoxConnected = false;
        const classified = classifyDatabaseError(err);
        ballotBoxErrorCode = classified.code;
        ballotBoxError = classified.message;
      }
    }

    return {
      registryConfigured: Boolean(config.projectADbUrl),
      ballotBoxConfigured: Boolean(config.projectBDbUrl),
      hmacKeyConfigured: Boolean(config.voterHmacKey),
      officialPinConfigured: Boolean(config.officialPinHash || config.officialPin),
      isolationOk: !this.isolatedConflict,
      registryConnected,
      ballotBoxConnected,
      ...(registryErrorCode ? { registryErrorCode, registryError } : {}),
      ...(ballotBoxErrorCode ? { ballotBoxErrorCode, ballotBoxError } : {}),
    };
  }

  async appendAuditEvent(
    eventType:
      | 'terminal_setup'
      | 'checkin_rejected'
      | 'analyst_login'
      | 'analyst_login_failed'
      | 'analyst_locked'
      | 'election_opened'
      | 'election_closed'
      | 'lost_token'
      | 'ballot_checkpoint'
      | 'chain_verified',
    detail: Record<string, unknown>
  ): Promise<void> {
    const pool = this.getRegistryPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [AUDIT_ADVISORY_LOCK_KEY]);
      const prevResult = await client.query<{ hash: string }>(
        'SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1'
      );
      const prevHash = prevResult.rows[0]?.hash || GENESIS_PREV_HASH;
      const hash = computeAuditHash(prevHash, eventType, detail);
      await client.query(
        'INSERT INTO audit_log (event_type, detail, prev_hash, hash) VALUES ($1, $2::jsonb, $3, $4)',
        [eventType, JSON.stringify(detail), prevHash, hash]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}

// ---------------------------------------------------------------------------
// Sliding-Window In-Memory Rate Limiter
// ---------------------------------------------------------------------------
class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  assertAllowed(key: string, maxAttempts: number, windowMs: number): void {
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= maxAttempts) {
      throw new HttpError(
        429,
        'RATE_LIMITED',
        'Too many attempts in a short period. Please wait a moment and try again.'
      );
    }
    recent.push(now);
    this.buckets.set(key, recent);
  }
}

// ---------------------------------------------------------------------------
// Debounced Server-Sent Events Broker
// ---------------------------------------------------------------------------
class ResultsStreamBroker {
  private readonly clients = new Set<Response>();
  private pendingBroadcast: NodeJS.Timeout | null = null;

  subscribe(res: Response): () => void {
    this.clients.add(res);
    return () => {
      this.clients.delete(res);
    };
  }

  scheduleBroadcast(loader: () => Promise<unknown>): void {
    if (this.clients.size === 0 || this.pendingBroadcast) {
      return;
    }
    this.pendingBroadcast = setTimeout(async () => {
      this.pendingBroadcast = null;
      try {
        const snapshot = await loader();
        const message = `event: totals\ndata: ${JSON.stringify(snapshot)}\n\n`;
        for (const client of this.clients) {
          client.write(message);
        }
      } catch {
        // Skip failed broadcast; next vote or manual refresh will update connected analysts.
      }
    }, 350);
  }
}

// ---------------------------------------------------------------------------
// Shared Services & Results Aggregator
// ---------------------------------------------------------------------------
const cryptoService = new CryptoService(config.ballotSigningKey, config.terminalSigningKey);
const firebaseVerifier = new FirebaseTokenVerifier(config.firebaseProjectId);
const dbManager = new DualDatabaseManager(
  config.projectADbUrl,
  config.projectBDbUrl,
  config.sslRejectUnauthorized
);
const rateLimiter = new SlidingWindowRateLimiter();
const streamBroker = new ResultsStreamBroker();

async function fetchResultsSnapshot() {
  const registryPool = dbManager.getRegistryPool();
  const ballotPool = dbManager.getBallotBoxPool();

  const [regRes, tallyRes, reconRes] = await Promise.all([
    registryPool.query<{
      province_code: ProvinceCode;
      province_name: string;
      registered_count: number;
      voters_marked: number;
    }>('SELECT province_code, province_name, registered_count, voters_marked FROM v_registry_province_counts'),
    ballotPool.query<{
      province_code: ProvinceCode;
      province_name: string;
      party_code: PartyCode;
      party_name: string;
      party_colour: string;
      votes: number;
      published_votes: number;
    }>('SELECT province_code, province_name, party_code, party_name, party_colour, votes, published_votes FROM v_ballot_box_party_tallies'),
    ballotPool.query<{
      province_code: ProvinceCode;
      province_name: string;
      ballot_count: number;
      tally_sum: number;
    }>('SELECT province_code, province_name, ballot_count, tally_sum FROM v_ballot_box_reconciliation'),
  ]);

  const regByProvince = new Map(regRes.rows.map((r) => [r.province_code, r]));
  const reconByProvince = new Map(reconRes.rows.map((r) => [r.province_code, r]));

  const provinceSummaries = (Object.keys(PROVINCES) as ProvinceCode[]).map((code) => {
    const reg = regByProvince.get(code);
    const recon = reconByProvince.get(code);
    const partyRows = tallyRes.rows
      .filter((r) => r.province_code === code)
      .map((r) => ({
        code: r.party_code,
        name: r.party_name,
        colour: r.party_colour,
        votes: Number(r.votes),
      }))
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));

    const totalVotes = partyRows.reduce((sum, p) => sum + p.votes, 0);
    const registered = Number(reg?.registered_count ?? 0);
    const votersMarked = Number(reg?.voters_marked ?? 0);
    const ballotsStored = Number(recon?.ballot_count ?? 0);
    const tallySum = Number(recon?.tally_sum ?? 0);
    const consistent = ballotsStored === tallySum && ballotsStored <= votersMarked;

    return {
      code,
      name: PROVINCES[code],
      registered,
      votersMarked,
      votesCast: totalVotes,
      ballotsStored,
      tallySum,
      turnoutPct: registered > 0 ? Math.round((totalVotes / registered) * 1000) / 10 : 0,
      consistent,
      parties: partyRows.map((p, idx) => ({
        ...p,
        sharePct: totalVotes > 0 ? Math.round((p.votes / totalVotes) * 1000) / 10 : 0,
        rank: idx + 1,
      })),
    };
  });

  const nationalParties = PARTIES.map((party) => {
    const votes = provinceSummaries.reduce(
      (sum, prov) => sum + (prov.parties.find((p) => p.code === party.code)?.votes ?? 0),
      0
    );
    return { ...party, votes };
  }).sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));

  const totalRegistered = provinceSummaries.reduce((sum, p) => sum + p.registered, 0);
  const totalVotesCast = provinceSummaries.reduce((sum, p) => sum + p.votesCast, 0);
  const totalVotersMarked = provinceSummaries.reduce((sum, p) => sum + p.votersMarked, 0);

  return {
    generatedAt: new Date().toISOString(),
    national: {
      registered: totalRegistered,
      votersMarked: totalVotersMarked,
      votesCast: totalVotesCast,
      turnoutPct: totalRegistered > 0 ? Math.round((totalVotesCast / totalRegistered) * 1000) / 10 : 0,
      provincesReporting: provinceSummaries.filter((p) => p.votesCast > 0).length,
      totalProvinces: provinceSummaries.length,
      parties: nationalParties.map((p, idx) => ({
        ...p,
        sharePct: totalVotesCast > 0 ? Math.round((p.votes / totalVotesCast) * 1000) / 10 : 0,
        rank: idx + 1,
      })),
    },
    provinces: provinceSummaries,
  };
}

// ---------------------------------------------------------------------------
// Express App & Middleware
// ---------------------------------------------------------------------------
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Never expose raw voter CSV files over HTTP (in dev Vite middleware or production static).
app.use((req, res, next) => {
  let decodedPath = req.path || '';
  try {
    decodedPath = decodeURIComponent(decodedPath);
  } catch {
    res.status(400).json({ error: { code: 'INVALID_PATH', message: 'Invalid request path.' } });
    return;
  }
  const normalizedPath = path.posix.normalize(decodedPath).toLowerCase();
  if (normalizedPath.endsWith('.csv')) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } });
    return;
  }
  next();
});

function extractBearer(req: Request): string {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new HttpError(401, 'MISSING_AUTH_TOKEN', 'Authorization bearer token is required.');
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    throw new HttpError(401, 'MISSING_AUTH_TOKEN', 'Authorization bearer token is empty.');
  }
  return token;
}

function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie || '';
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

function isSecureRequest(req: Request): boolean {
  return (
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    config.nodeEnv === 'production'
  );
}

function setAnalystCookies(req: Request, res: Response, rawSessionToken: string, csrfToken: string) {
  const secure = isSecureRequest(req);
  const maxAgeSec = ANALYST_SESSION_TTL_HOURS * 60 * 60;
  const sessionAttrs = [
    `${ANALYST_SESSION_COOKIE}=${encodeURIComponent(rawSessionToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
    ...(secure ? ['Secure'] : []),
  ];
  const csrfAttrs = [
    `${CSRF_COOKIE}=${encodeURIComponent(csrfToken)}`,
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
    ...(secure ? ['Secure'] : []),
  ];
  res.setHeader('Set-Cookie', [sessionAttrs.join('; '), csrfAttrs.join('; ')]);
}

function clearAnalystCookies(req: Request, res: Response) {
  const secure = isSecureRequest(req);
  const base = ['Path=/', 'SameSite=Lax', 'Max-Age=0', ...(secure ? ['Secure'] : [])];
  res.setHeader('Set-Cookie', [
    [`${ANALYST_SESSION_COOKIE}=`, 'HttpOnly', ...base].join('; '),
    [`${CSRF_COOKIE}=`, ...base].join('; '),
  ]);
}

function assertValidCsrf(req: Request): void {
  const cookies = parseCookies(req);
  const cookieToken = cookies[CSRF_COOKIE] || '';
  const headerToken = String(req.headers['x-csrf-token'] || '');
  if (!cookieToken || !headerToken) {
    throw new HttpError(403, 'CSRF_INVALID', 'Missing CSRF verification token.');
  }
  const a = Buffer.from(cookieToken, 'utf-8');
  const b = Buffer.from(headerToken, 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new HttpError(403, 'CSRF_INVALID', 'CSRF verification token mismatch.');
  }
}

async function getSrdSessionFromCookie(req: Request): Promise<VerifiedAnalystUser | null> {
  const cookies = parseCookies(req);
  const rawToken = cookies[ANALYST_SESSION_COOKIE];
  if (!rawToken || !config.projectADbUrl) return null;

  const sessionHash = cryptoService.hashSessionToken(rawToken);
  const pool = dbManager.getRegistryPool();
  const res = await pool.query<{
    analyst_id: string;
    name: string;
    surname: string;
  }>(
    `SELECT a.analyst_id, a.name, a.surname
       FROM analyst_session s
       JOIN analyst a ON a.analyst_id = s.analyst_id
      WHERE s.session_id_hash = $1
        AND s.revoked_at IS NULL
        AND s.expires_at > NOW()
        AND a.active = TRUE`,
    [sessionHash]
  );

  const row = res.rows[0];
  if (!row) return null;
  const fullName = `${row.name} ${row.surname}`.trim();
  return {
    uid: row.analyst_id,
    label: fullName ? `${fullName} (${row.analyst_id})` : row.analyst_id,
    authMethod: 'srd',
  };
}

async function requireAnalyst(req: Request, requireCsrfOnCookie = false): Promise<VerifiedAnalystUser> {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new HttpError(401, 'MISSING_AUTH_TOKEN', 'Authorization bearer token is empty.');
    }
    return firebaseVerifier.verify(token);
  }

  const srdSession = await getSrdSessionFromCookie(req);
  if (srdSession) {
    if (requireCsrfOnCookie) {
      assertValidCsrf(req);
    }
    return srdSession;
  }

  throw new HttpError(
    401,
    'AUTH_REQUIRED',
    'Sign in with your 8-character analyst ID and password (or Google) to view election analytics.'
  );
}

// ---------------------------------------------------------------------------
// API Routes
// ---------------------------------------------------------------------------
app.get(
  '/api/health',
  asyncHandler(async (_req, res) => {
    const status = await dbManager.checkHealth();
    res.json({
      status: 'ok',
      firebaseAuthConfigured: Boolean(config.firebaseProjectId),
      ...status,
      missingKeys: [
        ...(status.registryConfigured ? [] : ['PROJECT_A_DATABASE_URL']),
        ...(status.ballotBoxConfigured ? [] : ['PROJECT_B_DATABASE_URL']),
        ...(status.hmacKeyConfigured ? [] : ['VOTER_HMAC_KEY']),
        ...(status.officialPinConfigured ? [] : ['OFFICIAL_PIN_HASH']),
      ],
    });
  })
);

app.post(
  '/api/terminal/setup',
  asyncHandler(async (req, res) => {
    rateLimiter.assertAllowed(`terminal:${req.ip || 'unknown'}`, 10, 60_000);
    const { province, pin } = (req.body || {}) as { province?: unknown; pin?: unknown };

    if (typeof province !== 'string' || !PROVINCE_SET.has(province)) {
      throw new HttpError(400, 'INVALID_PROVINCE', 'Please select a valid province.');
    }
    if (typeof pin !== 'string' || !/^\d{4,12}$/.test(pin.trim())) {
      throw new HttpError(400, 'INVALID_PIN_FORMAT', 'Official PIN must be 4 to 12 digits.');
    }

    if (!cryptoService.verifyOfficialPin(pin.trim())) {
      throw new HttpError(403, 'INVALID_OFFICIAL_PIN', 'The polling official PIN is incorrect.');
    }

    const provinceCode = province as ProvinceCode;
    // Verify Project A is configured and reachable before issuing a terminal token.
    await dbManager.getRegistryPool().query('SELECT 1');
    await dbManager.appendAuditEvent('terminal_setup', {
      province: provinceCode,
      timestamp: coarsenUtcTimestamp(),
    });

    const terminalToken = cryptoService.signToken('terminal', provinceCode, 8 * 60 * 60);
    res.json({
      terminalToken,
      province: {
        code: provinceCode,
        name: PROVINCES[provinceCode],
      },
      expiresInSeconds: 8 * 60 * 60,
    });
  })
);

app.post(
  '/api/checkin',
  asyncHandler(async (req, res) => {
    rateLimiter.assertAllowed(`checkin:${req.ip || 'unknown'}`, 25, 60_000);
    const terminalClaims = cryptoService.verifyToken(extractBearer(req), 'terminal');

    const { idNumber } = (req.body || {}) as { idNumber?: unknown };
    if (typeof idNumber !== 'string') {
      throw new HttpError(400, 'INVALID_ID_TYPE', 'Identification number must be submitted as text.');
    }
    const cleaned = idNumber.trim();
    if (!/^\d{13}$/.test(cleaned)) {
      throw new HttpError(
        400,
        'INVALID_ID_FORMAT',
        'Please enter an exact 13-digit identification number (digits only, preserving leading zeros).'
      );
    }

    if (!config.voterHmacKey) {
      throw new HttpError(
        503,
        'DATABASE_NOT_CONFIGURED',
        'VOTER_HMAC_KEY is not configured. Set it in your server environment (.env) to match your Supabase voter registry import.',
        ['VOTER_HMAC_KEY']
      );
    }

    const idHmac = cryptoService.hmacVoterId(cleaned, config.voterHmacKey);
    const registryPool = dbManager.getRegistryPool();
    const result = await registryPool.query<{ status: string }>(
      'SELECT checkin_voter_atomic($1, $2) AS status',
      [idHmac, terminalClaims.province]
    );

    const status = result.rows[0]?.status;
    if (status === 'success') {
      const ballotToken = cryptoService.signToken('ballot', terminalClaims.province, 5 * 60);
      res.json({
        eligible: true,
        ballotToken,
        province: {
          code: terminalClaims.province,
          name: PROVINCES[terminalClaims.province],
        },
        expiresInSeconds: 5 * 60,
      });
      return;
    }

    const rejectionReason =
      status === 'not_registered'
        ? 'not_registered'
        : status === 'wrong_province'
          ? 'wrong_province'
          : status === 'voting_not_open'
            ? 'voting_not_open'
            : status === 'voting_closed'
              ? 'voting_closed'
              : 'already_voted';

    await dbManager.appendAuditEvent('checkin_rejected', {
      province: terminalClaims.province,
      reason: rejectionReason,
      timestamp: coarsenUtcTimestamp(),
    });

    const messages: Record<string, { http: number; text: string }> = {
      not_registered: {
        http: 404,
        text: 'This identification number is not on the voter register. Please ask a polling official for assistance.',
      },
      wrong_province: {
        http: 409,
        text: `This voter is registered in a different province than ${PROVINCES[terminalClaims.province]}.`,
      },
      already_voted: {
        http: 409,
        text: 'A ballot check-in has already been recorded for this identification number.',
      },
      voting_not_open: {
        http: 409,
        text: 'Voting has not opened yet. Please wait for an election analyst to open voting.',
      },
      voting_closed: {
        http: 409,
        text: 'Voting is closed. No new voter check-ins can be issued.',
      },
    };

    const meta = messages[rejectionReason];
    throw new HttpError(meta.http, rejectionReason.toUpperCase(), meta.text);
  })
);

app.post(
  '/api/ballots',
  asyncHandler(async (req, res) => {
    rateLimiter.assertAllowed(`ballot:${req.ip || 'unknown'}`, 30, 60_000);
    const terminalClaims = cryptoService.verifyToken(extractBearer(req), 'terminal');

    const { ballotToken, party } = (req.body || {}) as { ballotToken?: unknown; party?: unknown };
    if (typeof ballotToken !== 'string' || !ballotToken.trim()) {
      throw new HttpError(400, 'MISSING_BALLOT_TOKEN', 'A valid ballot token is required.');
    }
    if (typeof party !== 'string' || !PARTY_SET.has(party)) {
      throw new HttpError(400, 'INVALID_PARTY', 'Please choose one of the four registered parties.');
    }

    const ballotClaims = cryptoService.verifyToken(ballotToken.trim(), 'ballot');
    if (ballotClaims.province !== terminalClaims.province) {
      throw new HttpError(
        403,
        'PROVINCE_MISMATCH',
        'This ballot token does not match the active polling terminal province.'
      );
    }

    const ballotPool = dbManager.getBallotBoxPool();
    const result = await ballotPool.query<{ status: string }>(
      'SELECT cast_ballot_atomic($1, $2, $3) AS status',
      [ballotClaims.province, party, ballotClaims.nonce]
    );

    const status = result.rows[0]?.status === 'already_recorded' ? 'already_recorded' : 'recorded';
    if (status === 'recorded') {
      streamBroker.scheduleBroadcast(fetchResultsSnapshot);
    }

    res.json({
      status,
      recorded: true,
    });
  })
);

app.post(
  '/api/audit/lost-token',
  asyncHandler(async (req, res) => {
    const terminalClaims = cryptoService.verifyToken(extractBearer(req), 'terminal');
    await dbManager.appendAuditEvent('lost_token', {
      province: terminalClaims.province,
      timestamp: coarsenUtcTimestamp(),
    });
    res.json({ logged: true });
  })
);

app.post(
  '/api/analyst/login',
  asyncHandler(async (req, res) => {
    const { analystId, password } = (req.body || {}) as {
      analystId?: unknown;
      password?: unknown;
    };
    const cleanedId = typeof analystId === 'string' ? analystId.trim() : '';
    const rawPassword = typeof password === 'string' ? password : '';

    rateLimiter.assertAllowed(`analyst-login:${req.ip || 'unknown'}`, 15, 60_000);
    if (!/^[A-Za-z0-9]{8}$/.test(cleanedId)) {
      throw new HttpError(
        400,
        'INVALID_ANALYST_ID',
        'Analyst ID must be exactly 8 letters or digits.'
      );
    }
    if (!rawPassword) {
      throw new HttpError(400, 'MISSING_PASSWORD', 'Enter your analyst password.');
    }

    const pool = dbManager.getRegistryPool();
    const analystRes = await pool.query<{
      analyst_id: string;
      name: string;
      surname: string;
      password_hash: string;
      failed_attempts: number;
      locked_until: string | null;
      active: boolean;
      is_locked: boolean;
    }>(
      `SELECT analyst_id, name, surname, password_hash, failed_attempts, locked_until, active,
              (locked_until IS NOT NULL AND locked_until > NOW()) AS is_locked
         FROM analyst
        WHERE analyst_id = $1`,
      [cleanedId]
    );

    const account = analystRes.rows[0];
    if (!account || !account.active) {
      await dbManager.appendAuditEvent('analyst_login_failed', {
        reason: 'unknown_or_inactive',
        timestamp: coarsenUtcTimestamp(),
      });
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid analyst ID or password.');
    }

    if (account.is_locked) {
      throw new HttpError(
        423,
        'ACCOUNT_LOCKED',
        'This analyst account is temporarily locked after 5 failed sign-in attempts. Wait 15 minutes and try again.'
      );
    }

    const passwordValid = await cryptoService.verifyAnalystPassword(
      account.password_hash,
      rawPassword
    );

    if (!passwordValid) {
      const upd = await pool.query<{ failed_attempts: number; locked: boolean }>(
        `UPDATE analyst
            SET failed_attempts = failed_attempts + 1,
                locked_until = CASE
                  WHEN failed_attempts + 1 >= $2 THEN NOW() + make_interval(mins => $3)
                  ELSE NULL
                END
          WHERE analyst_id = $1
        RETURNING failed_attempts, (locked_until IS NOT NULL AND locked_until > NOW()) AS locked`,
        [account.analyst_id, ANALYST_LOCKOUT_THRESHOLD, ANALYST_LOCKOUT_MINUTES]
      );
      const justLocked = Boolean(upd.rows[0]?.locked);
      await dbManager.appendAuditEvent(
        justLocked ? 'analyst_locked' : 'analyst_login_failed',
        {
          analystId: account.analyst_id,
          attempts: Number(upd.rows[0]?.failed_attempts ?? 1),
          timestamp: coarsenUtcTimestamp(),
        }
      );

      if (justLocked) {
        throw new HttpError(
          423,
          'ACCOUNT_LOCKED',
          'Account locked for 15 minutes after 5 consecutive failed sign-in attempts.'
        );
      }

      const remaining = Math.max(
        0,
        ANALYST_LOCKOUT_THRESHOLD - Number(upd.rows[0]?.failed_attempts ?? 0)
      );
      throw new HttpError(
        401,
        'INVALID_CREDENTIALS',
        `Invalid analyst ID or password. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining before lockout.`
      );
    }

    // Success: reset failure counter and issue HttpOnly session cookie + CSRF token
    await pool.query(
      'UPDATE analyst SET failed_attempts = 0, locked_until = NULL WHERE analyst_id = $1',
      [account.analyst_id]
    );
    const rawSessionToken = crypto.randomBytes(32).toString('base64url');
    const csrfToken = crypto.randomBytes(24).toString('base64url');
    const sessionHash = cryptoService.hashSessionToken(rawSessionToken);

    await pool.query(
      `INSERT INTO analyst_session (session_id_hash, analyst_id, expires_at)
       VALUES ($1, $2, NOW() + make_interval(hours => $3))`,
      [sessionHash, account.analyst_id, ANALYST_SESSION_TTL_HOURS]
    );
    await dbManager.appendAuditEvent('analyst_login', {
      analystId: account.analyst_id,
      timestamp: coarsenUtcTimestamp(),
    });

    setAnalystCookies(req, res, rawSessionToken, csrfToken);
    res.json({
      analyst: {
        id: account.analyst_id,
        name: account.name,
        surname: account.surname,
        authMethod: 'srd',
      },
    });
  })
);

app.get(
  '/api/analyst/me',
  asyncHandler(async (req, res) => {
    const session = await getSrdSessionFromCookie(req);
    if (!session) {
      res.status(401).json({
        error: { code: 'NOT_SIGNED_IN', message: 'No active analyst session.' },
      });
      return;
    }
    res.json({
      analyst: {
        id: session.uid,
        label: session.label,
        authMethod: 'srd',
      },
    });
  })
);

app.post(
  '/api/analyst/logout',
  asyncHandler(async (req, res) => {
    const cookies = parseCookies(req);
    const rawToken = cookies[ANALYST_SESSION_COOKIE];
    if (rawToken) {
      assertValidCsrf(req);
      if (config.projectADbUrl) {
        const sessionHash = cryptoService.hashSessionToken(rawToken);
        await dbManager.getRegistryPool().query(
          'UPDATE analyst_session SET revoked_at = NOW() WHERE session_id_hash = $1 AND revoked_at IS NULL',
          [sessionHash]
        );
      }
    }
    clearAnalystCookies(req, res);
    res.json({ signedOut: true });
  })
);

function serializeElectionState(row: ElectionLifecycleRow): ElectionLifecycleState {
  const toIso = (value: Date | string | null) =>
    value instanceof Date ? value.toISOString() : value ? new Date(value).toISOString() : null;
  return {
    status: row.status,
    openedAt: toIso(row.opened_at),
    closedAt: toIso(row.closed_at),
  };
}

async function transitionElection(
  action: 'open' | 'close',
  analyst: VerifiedAnalystUser
): Promise<ElectionLifecycleState> {
  const client = await dbManager.getRegistryPool().connect();
  try {
    await client.query('BEGIN');
    const update =
      action === 'open'
        ? await client.query<ElectionLifecycleRow>(
            `UPDATE election_state
                SET status = 'open', opened_at = NOW(), closed_at = NULL
              WHERE id = 1 AND status = 'not_open'
              RETURNING status, opened_at, closed_at`
          )
        : await client.query<ElectionLifecycleRow>(
            `UPDATE election_state
                SET status = 'closed', closed_at = NOW()
              WHERE id = 1 AND status = 'open'
              RETURNING status, opened_at, closed_at`
          );
    const row = update.rows[0];
    if (!row) {
      throw new HttpError(
        409,
        'INVALID_ELECTION_TRANSITION',
        action === 'open'
          ? 'Voting can only be opened once from the not-open state.'
          : 'Voting can only be closed while it is open.'
      );
    }

    await client.query('SELECT pg_advisory_xact_lock($1)', [AUDIT_ADVISORY_LOCK_KEY]);
    const previous = await client.query<{ hash: string }>(
      'SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1'
    );
    const eventType = action === 'open' ? 'election_opened' : 'election_closed';
    const detail = {
      analystId: analyst.uid.slice(0, 8),
      timestamp: coarsenUtcTimestamp(),
    };
    const hash = computeAuditHash(
      previous.rows[0]?.hash || GENESIS_PREV_HASH,
      eventType,
      detail
    );
    await client.query(
      'INSERT INTO audit_log (event_type, detail, prev_hash, hash) VALUES ($1, $2::jsonb, $3, $4)',
      [eventType, JSON.stringify(detail), previous.rows[0]?.hash || GENESIS_PREV_HASH, hash]
    );
    await client.query('COMMIT');
    return serializeElectionState(row);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

app.get(
  '/api/election/status',
  asyncHandler(async (_req, res) => {
    const result = await dbManager
      .getRegistryPool()
      .query<ElectionLifecycleRow>(
        'SELECT status, opened_at, closed_at FROM election_state WHERE id = 1'
      );
    const row = result.rows[0];
    if (!row) {
      throw new HttpError(503, 'ELECTION_STATE_UNAVAILABLE', 'Election status is unavailable.');
    }
    res.json(serializeElectionState(row));
  })
);

app.post(
  '/api/election/open',
  asyncHandler(async (req, res) => {
    const analyst = await requireAnalyst(req, true);
    res.json(await transitionElection('open', analyst));
  })
);

app.post(
  '/api/election/close',
  asyncHandler(async (req, res) => {
    const analyst = await requireAnalyst(req, true);
    res.json(await transitionElection('close', analyst));
  })
);

app.get(
  '/api/results',
  asyncHandler(async (req, res) => {
    await requireAnalyst(req);
    const snapshot = await fetchResultsSnapshot();
    res.json(snapshot);
  })
);

app.get(
  '/api/results/stream',
  asyncHandler(async (req, res) => {
    await requireAnalyst(req);
    const initial = await fetchResultsSnapshot();

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`event: totals\ndata: ${JSON.stringify(initial)}\n\n`);
    const unsubscribe = streamBroker.subscribe(res);
    const heartbeat = setInterval(() => {
      res.write(': keep-alive\n\n');
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  })
);

app.get(
  '/api/audit',
  asyncHandler(async (req, res) => {
    await requireAnalyst(req);
    const registryPool = dbManager.getRegistryPool();
    const ballotPool = dbManager.getBallotBoxPool();

    const [auditRows, regRes, reconRes] = await Promise.all([
      registryPool.query<{
        seq: string;
        event_type: string;
        detail: Record<string, unknown>;
        prev_hash: string;
        hash: string;
        created_at: string;
      }>('SELECT seq, event_type, detail, prev_hash, hash, created_at FROM audit_log ORDER BY seq DESC LIMIT 50'),
      registryPool.query<{
        province_code: ProvinceCode;
        province_name: string;
        registered_count: number;
        voters_marked: number;
      }>('SELECT province_code, province_name, registered_count, voters_marked FROM v_registry_province_counts'),
      ballotPool.query<{
        province_code: ProvinceCode;
        province_name: string;
        ballot_count: number;
        tally_sum: number;
      }>('SELECT province_code, province_name, ballot_count, tally_sum FROM v_ballot_box_reconciliation'),
    ]);

    const regMap = new Map(regRes.rows.map((r) => [r.province_code, r]));
    const reconMap = new Map(reconRes.rows.map((r) => [r.province_code, r]));
    const reconciliation = (Object.keys(PROVINCES) as ProvinceCode[]).map((code) => {
      const reg = regMap.get(code);
      const recon = reconMap.get(code);
      const votersMarked = Number(reg?.voters_marked ?? 0);
      const ballotsStored = Number(recon?.ballot_count ?? 0);
      const tallySum = Number(recon?.tally_sum ?? 0);
      return {
        provinceCode: code,
        provinceName: PROVINCES[code],
        registered: Number(reg?.registered_count ?? 0),
        votersMarked,
        ballotsStored,
        tallySum,
        gapPending: Math.max(0, votersMarked - ballotsStored),
        tallyMatch: ballotsStored === tallySum,
        healthy: ballotsStored === tallySum && ballotsStored <= votersMarked,
      };
    });

    res.json({
      events: auditRows.rows.map((row) => ({
        seq: Number(row.seq),
        eventType: row.event_type,
        detail: row.detail,
        hashPrefix: row.hash.slice(0, 12),
        prevHashPrefix: row.prev_hash.slice(0, 12),
        createdAt: row.created_at,
      })),
      reconciliation,
    });
  })
);

app.post(
  '/api/audit/verify',
  asyncHandler(async (req, res) => {
    const analyst = await requireAnalyst(req, true);
    const registryPool = dbManager.getRegistryPool();
    const allRows = await registryPool.query<{
      seq: string;
      event_type: string;
      detail: Record<string, unknown>;
      prev_hash: string;
      hash: string;
    }>('SELECT seq, event_type, detail, prev_hash, hash FROM audit_log ORDER BY seq ASC');

    let expectedPrev = GENESIS_PREV_HASH;
    let valid = true;
    let brokenAtSeq: number | null = null;
    for (const row of allRows.rows) {
      const expectedHash = computeAuditHash(expectedPrev, row.event_type, row.detail);
      if (row.prev_hash !== expectedPrev || row.hash !== expectedHash) {
        valid = false;
        brokenAtSeq = Number(row.seq);
        break;
      }
      expectedPrev = row.hash;
    }

    if (valid) {
      await dbManager.appendAuditEvent('chain_verified', {
        entriesChecked: allRows.rows.length,
        verifiedBy: analyst.uid.slice(0, 8),
        timestamp: coarsenUtcTimestamp(),
      });
    }

    res.json({
      valid,
      entriesChecked: allRows.rows.length,
      brokenAtSeq,
      headHashPrefix: allRows.rows.length > 0 ? allRows.rows[allRows.rows.length - 1].hash.slice(0, 12) : null,
      checkedAt: new Date().toISOString(),
    });
  })
);

app.post(
  '/api/audit/checkpoint',
  asyncHandler(async (req, res) => {
    const analyst = await requireAnalyst(req, true);
    const ballotPool = dbManager.getBallotBoxPool();
    const reconRes = await ballotPool.query<{
      province_code: ProvinceCode;
      ballot_count: number;
      tally_sum: number;
    }>('SELECT province_code, ballot_count, tally_sum FROM v_ballot_box_reconciliation ORDER BY province_code');

    const totals: Record<string, { ballots: number; tallySum: number }> = {};
    let totalBallots = 0;
    for (const row of reconRes.rows) {
      const ballots = Number(row.ballot_count ?? 0);
      totals[row.province_code] = {
        ballots,
        tallySum: Number(row.tally_sum ?? 0),
      };
      totalBallots += ballots;
    }

    await dbManager.appendAuditEvent('ballot_checkpoint', {
      recordedBy: analyst.uid.slice(0, 8),
      totalBallots,
      provinces: totals,
      timestamp: coarsenUtcTimestamp(),
    });

    res.json({ recorded: true, totalBallots, provinces: totals });
  })
);

app.post(
  '/api/admin/bootstrap-databases',
  asyncHandler(async (req, res) => {
    await requireAnalyst(req, true);
    rateLimiter.assertAllowed(`admin-bootstrap:${req.ip || 'unknown'}`, 5, 60_000);
    const body = (req.body || {}) as {
      confirmProjectATarget?: unknown;
      confirmProjectBTarget?: unknown;
    };
    if (!config.projectATargetLabel || !config.projectBTargetLabel) {
      throw new HttpError(
        503,
        'DATABASE_TARGET_LABELS_REQUIRED',
        'Configure both database target labels before bootstrapping schemas.'
      );
    }
    if (
      body.confirmProjectATarget !== config.projectATargetLabel ||
      body.confirmProjectBTarget !== config.projectBTargetLabel
    ) {
      throw new HttpError(
        409,
        'DATABASE_TARGET_CONFIRMATION_REQUIRED',
        'Confirm both configured database target labels before bootstrapping schemas.'
      );
    }

    const registryPool = dbManager.getRegistryPool();
    const ballotPool = dbManager.getBallotBoxPool();
    const report = await bootstrapDualDatabases(__dirname, registryPool, ballotPool);
    res.json({
      bootstrapped: true,
      ...report,
    });
  })
);

app.post(
  '/api/admin/import-voters',
  asyncHandler(async (req, res) => {
    await requireAnalyst(req, true);
    rateLimiter.assertAllowed(`admin-import:${req.ip || 'unknown'}`, 10, 60_000);

    const { csvContent, dryRun, confirmTarget } = (req.body || {}) as {
      csvContent?: unknown;
      dryRun?: unknown;
      confirmTarget?: unknown;
    };
    const isDryRun = dryRun !== false;

    if (typeof csvContent !== 'string' || csvContent.trim().length === 0) {
      throw new HttpError(
        400,
        'MISSING_CSV',
        'Provide csvContent containing Id,Province rows.'
      );
    }
    const rawCsv = csvContent;

    if (!isDryRun && !config.voterHmacKey) {
      throw new HttpError(
        503,
        'DATABASE_NOT_CONFIGURED',
        'VOTER_HMAC_KEY is not configured. Set it in your server environment (.env) before importing voters.',
        ['VOTER_HMAC_KEY']
      );
    }
    if (!isDryRun) {
      if (!config.projectATargetLabel) {
        throw new HttpError(
          503,
          'DATABASE_TARGET_LABEL_REQUIRED',
          'Configure PROJECT_A_TARGET_LABEL before importing voters.'
        );
      }
      if (confirmTarget !== config.projectATargetLabel) {
        throw new HttpError(
          409,
          'DATABASE_TARGET_CONFIRMATION_REQUIRED',
          'Confirm PROJECT_A_TARGET_LABEL before importing voters.'
        );
      }
    }

    const prepared = prepareVoterCsv(rawCsv, config.voterHmacKey || null, isDryRun);

    if (isDryRun && (!config.projectADbUrl || !config.voterHmacKey)) {
      res.json({
        mode: 'offline-dry-run',
        report: prepared.report,
      });
      return;
    }

    const registryPool = dbManager.getRegistryPool();
    const report = await importVotersIntoProjectA(registryPool, prepared.records, prepared.report);
    res.json({
      mode: isDryRun ? 'database-dry-run' : 'committed',
      report,
    });
  })
);

// Centralized Error Handler (never leaks DB URLs, keys, or stack traces)
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    const payload: ApiErrorBody = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.missingKeys ? { missingKeys: err.missingKeys } : {}),
      },
    };
    res.status(err.status).json(payload);
    return;
  }

  if (err instanceof VoterImportError) {
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.report ? { report: err.report } : {}),
      },
    });
    return;
  }

  // Postgres config, DNS, TLS, auth, or missing schema errors — return clean 503 guidance.
  if (err instanceof DatabaseConfigError) {
    res.status(503).json({
      error: {
        code: err.code,
        message: err.message,
        missingKeys: [err.envName],
      },
    });
    return;
  }

  const pgCode = String((err as { code?: unknown })?.code || '');
  const pgMsg = err instanceof Error ? err.message : '';
  if (
    pgCode === '42P01' ||
    pgCode === '42883' ||
    pgCode === 'ENOTFOUND' ||
    pgCode === 'EAI_AGAIN' ||
    pgCode === 'ECONNREFUSED' ||
    pgCode === 'ENETUNREACH' ||
    pgCode === 'EHOSTUNREACH' ||
    pgCode === 'ETIMEDOUT' ||
    pgCode === '28P01' ||
    pgCode === '3D000' ||
    pgCode === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    pgCode === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    pgCode === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    pgCode === 'ERR_TLS_CERT_ALTNAME_INVALID' ||
    /password authentication failed|timeout/i.test(pgMsg)
  ) {
    const classified = classifyDatabaseError(err);
    res.status(503).json({
      error: {
        code: classified.code,
        message: classified.message,
      },
    });
    return;
  }

  console.error('Unhandled API error:', err instanceof Error ? err.message : err);
  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred. Please try again.',
    },
  });
});

// ---------------------------------------------------------------------------
// Frontend Mounting (Vite middleware in dev, static dist/ in production)
// ---------------------------------------------------------------------------
async function startServer() {
  if (config.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use('/api', (_req, res) => {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found.' } });
    });
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(config.port, '0.0.0.0', () => {
    console.log(`DEC E-Voting server listening on http://localhost:${config.port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
