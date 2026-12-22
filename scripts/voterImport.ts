import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type pg from 'pg';

export type ProvinceCode = 'BAL' | 'LIB' | 'VOT' | 'FRA';

const PROVINCE_LOOKUP: Record<string, ProvinceCode> = {
  bal: 'BAL',
  ballotia: 'BAL',
  lib: 'LIB',
  liberia: 'LIB',
  vot: 'VOT',
  votara: 'VOT',
  fra: 'FRA',
  franchisia: 'FRA',
};

export interface PreparedVoterRecord {
  idHmac: string;
  provinceCode: ProvinceCode;
}

export interface SanitizedImportReport {
  dryRun: boolean;
  inputRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  leadingZeroRows: number;
  insertedRows: number;
  alreadyPresentRows: number;
  conflictRows: number;
  provinceDistribution: Record<ProvinceCode, number>;
  issues: string[];
}

export interface BootstrapReport {
  projectAMigrations: string[];
  projectBMigrations: string[];
}

export class VoterImportError extends Error {
  readonly code: string;
  readonly status: number;
  readonly report?: SanitizedImportReport;

  constructor(code: string, message: string, status = 400, report?: SanitizedImportReport) {
    super(message);
    this.code = code;
    this.status = status;
    this.report = report;
  }
}

export const MAX_VOTER_CSV_BYTES = 256 * 1024;
const MAX_CSV_ROWS = 5_000;
const IMPORT_BATCH_SIZE = 500;

export function hmacVoterId(voterId: string, secretKey: string): string {
  return crypto.createHmac('sha256', secretKey).update(voterId, 'utf-8').digest('hex');
}

function emptyDistribution(): Record<ProvinceCode, number> {
  return { BAL: 0, LIB: 0, VOT: 0, FRA: 0 };
}

/**
 * Splits a single CSV line while honoring RFC 4180 double-quoted fields.
 */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === ',' && !inQuotes) {
      fields.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  fields.push(current);
  return fields;
}

function normalizeProvince(raw: string): ProvinceCode | null {
  return PROVINCE_LOOKUP[raw.trim().toLowerCase()] ?? null;
}

/**
 * Parses and validates voter CSV text strictly as strings (preserving leading zeros).
 * Immediately hashes valid IDs using HMAC-SHA256 when `hmacKey` is provided so raw
 * national IDs are never retained in DB-bound arrays, reports, or logs.
 * When `hmacKey` is omitted (schema-only offline dry-run), hashes with an ephemeral
 * in-memory key strictly for intra-file duplicate detection without returning hashes.
 */
export function prepareVoterCsv(
  csvText: string,
  hmacKey: string | null,
  dryRun: boolean
): { records: PreparedVoterRecord[]; report: SanitizedImportReport } {
  const byteLength = Buffer.byteLength(csvText, 'utf-8');
  if (byteLength === 0) {
    throw new VoterImportError('EMPTY_CSV', 'CSV file is empty.');
  }
  if (byteLength > MAX_VOTER_CSV_BYTES) {
    throw new VoterImportError('CSV_TOO_LARGE', 'CSV exceeds the 256 KB safety limit.');
  }

  // Strip UTF-8 BOM and normalize CRLF / CR line endings.
  const cleanedText = csvText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = cleanedText.split('\n').filter((line) => line.trim().length > 0);
  if (lines.length < 2) {
    throw new VoterImportError('EMPTY_CSV', 'CSV must include a header row and at least one voter row.');
  }
  if (lines.length - 1 > MAX_CSV_ROWS) {
    throw new VoterImportError('CSV_TOO_MANY_ROWS', `CSV exceeds the ${MAX_CSV_ROWS}-row limit.`);
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  if (new Set(headers).size !== headers.length) {
    throw new VoterImportError('DUPLICATE_COLUMNS', 'CSV header contains duplicate columns.');
  }
  const idIndex = headers.indexOf('Id');
  const provinceIndex = headers.indexOf('Province');
  if (idIndex === -1 || provinceIndex === -1) {
    throw new VoterImportError(
      'MISSING_COLUMNS',
      'CSV header must include exact columns: Id,Province'
    );
  }

  // Use an ephemeral CSPRNG key only for offline validation when VOTER_HMAC_KEY is absent.
  const effectiveKey =
    hmacKey && hmacKey.trim().length > 0 ? hmacKey.trim() : crypto.randomBytes(32).toString('hex');

  const report: SanitizedImportReport = {
    dryRun,
    inputRows: 0,
    validRows: 0,
    invalidRows: 0,
    duplicateRows: 0,
    leadingZeroRows: 0,
    insertedRows: 0,
    alreadyPresentRows: 0,
    conflictRows: 0,
    provinceDistribution: emptyDistribution(),
    issues: [],
  };

  const seenInFile = new Map<string, ProvinceCode>();
  const records: PreparedVoterRecord[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const rowNumber = i + 1;
    const cols = parseCsvLine(lines[i]);
    report.inputRows += 1;

    const rawId = (cols[idIndex] ?? '').trim();
    const rawProvince = (cols[provinceIndex] ?? '').trim();
    const provinceCode = normalizeProvince(rawProvince);

    // Strictly validate 13-digit numeric string (preserves leading zeroes).
    if (cols.length !== headers.length || !/^\d{13}$/.test(rawId) || !provinceCode) {
      report.invalidRows += 1;
      if (report.issues.length < 25) {
        report.issues.push(`Row ${rowNumber}: invalid 13-digit Id or Province value`);
      }
      continue;
    }

    if (rawId.startsWith('0')) {
      report.leadingZeroRows += 1;
    }

    const idHmac = hmacVoterId(rawId, effectiveKey);
    const prevProvince = seenInFile.get(idHmac);
    if (prevProvince) {
      report.duplicateRows += 1;
      if (prevProvince !== provinceCode) {
        report.conflictRows += 1;
        if (report.issues.length < 25) {
          report.issues.push(`Row ${rowNumber}: conflicting duplicate province in CSV`);
        }
      } else if (report.issues.length < 25) {
        report.issues.push(`Row ${rowNumber}: duplicate voter row skipped`);
      }
      continue;
    }

    seenInFile.set(idHmac, provinceCode);
    records.push({ idHmac, provinceCode });
    report.provinceDistribution[provinceCode] += 1;
    report.validRows += 1;
  }

  if (report.invalidRows > 0) {
    throw new VoterImportError(
      'INVALID_ROWS',
      `Import halted: ${report.invalidRows} invalid row(s) detected.`,
      400,
      report
    );
  }

  if (report.conflictRows > 0) {
    throw new VoterImportError(
      'CONFLICTING_DUPLICATES',
      `Import halted: ${report.conflictRows} conflicting duplicate row(s) found inside the CSV.`,
      409,
      report
    );
  }

  return { records, report };
}

/**
 * Idempotently imports HMAC-hashed voter records into Project A ONLY.
 * Never overwrites an existing voter's province_code or resets has_voted.
 * Never writes voter records to Project B (Ballot Box).
 */
export async function importVotersIntoProjectA(
  registryPool: pg.Pool,
  records: PreparedVoterRecord[],
  baseReport: SanitizedImportReport
): Promise<SanitizedImportReport> {
  const report: SanitizedImportReport = {
    ...baseReport,
    provinceDistribution: { ...baseReport.provinceDistribution },
    issues: [...baseReport.issues],
  };

  if (records.length === 0) {
    return report;
  }

  const client = await registryPool.connect();
  try {
    await client.query('BEGIN');

    const allHmacs = records.map((r) => r.idHmac);
    const existingRes = await client.query<{ id_hmac: string; province_code: ProvinceCode }>(
      'SELECT id_hmac, province_code FROM voter WHERE id_hmac = ANY($1::text[])',
      [allHmacs]
    );
    const existingMap = new Map(existingRes.rows.map((r) => [r.id_hmac, r.province_code]));

    const toInsert: PreparedVoterRecord[] = [];
    for (const record of records) {
      const existingProvince = existingMap.get(record.idHmac);
      if (existingProvince) {
        if (existingProvince !== record.provinceCode) {
          report.conflictRows += 1;
          if (report.issues.length < 25) {
            report.issues.push('Existing voter in Project A has a different province assignment');
          }
        } else {
          report.alreadyPresentRows += 1;
        }
      } else {
        toInsert.push(record);
      }
    }

    if (report.conflictRows > 0) {
      await client.query('ROLLBACK');
      throw new VoterImportError(
        'PROVINCE_CONFLICT',
        `Import halted: ${report.conflictRows} voter(s) already exist with a different province.`,
        409,
        report
      );
    }

    if (report.dryRun) {
      report.insertedRows = toInsert.length;
      await client.query('ROLLBACK');
      return report;
    }

    let inserted = 0;
    let concurrentlyPresent = 0;
    for (let offset = 0; offset < toInsert.length; offset += IMPORT_BATCH_SIZE) {
      const batch = toInsert.slice(offset, offset + IMPORT_BATCH_SIZE);
      const insertedRes = await client.query<{ id_hmac: string }>(
        `INSERT INTO voter (id_hmac, province_code, has_voted)
         SELECT input.id_hmac, input.province_code, FALSE
           FROM UNNEST($1::text[], $2::text[]) AS input(id_hmac, province_code)
         ON CONFLICT (id_hmac) DO NOTHING
         RETURNING id_hmac`,
        [batch.map((record) => record.idHmac), batch.map((record) => record.provinceCode)]
      );
      const insertedHmacs = new Set(insertedRes.rows.map((row) => row.id_hmac));
      inserted += insertedRes.rowCount ?? insertedRes.rows.length;

      const currentRes = await client.query<{ id_hmac: string; province_code: ProvinceCode }>(
        'SELECT id_hmac, province_code FROM voter WHERE id_hmac = ANY($1::text[])',
        [batch.map((record) => record.idHmac)]
      );
      const currentProvinces = new Map(
        currentRes.rows.map((row) => [row.id_hmac, row.province_code])
      );
      for (const record of batch) {
        const currentProvince = currentProvinces.get(record.idHmac);
        if (currentProvince !== record.provinceCode) {
          report.conflictRows += 1;
          if (report.issues.length < 25) {
            report.issues.push(
              'A concurrent import assigned an existing voter to a different province'
            );
          }
        } else if (!insertedHmacs.has(record.idHmac)) {
          concurrentlyPresent += 1;
        }
      }
    }

    if (report.conflictRows > 0) {
      throw new VoterImportError(
        'PROVINCE_CONFLICT',
        'Import halted: a concurrent import assigned a voter to a different province.',
        409,
        report
      );
    }

    await client.query('COMMIT');
    report.insertedRows = inserted;
    report.alreadyPresentRows += concurrentlyPresent;
    return report;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback failure if connection dropped
    }
    throw err;
  } finally {
    client.release();
  }
}

const PROJECT_A_MIGRATIONS = [
  '001_schema.sql',
  '002_functions.sql',
  '003_seed_reference.sql',
];

const PROJECT_B_MIGRATIONS = [
  '001_schema.sql',
  '002_functions.sql',
  '003_seed_reference.sql',
];

async function runSqlDirectory(
  pool: pg.Pool,
  baseDir: string,
  filenames: string[]
): Promise<string[]> {
  const executed: string[] = [];
  const client = await pool.connect();
  try {
    for (const filename of filenames) {
      const fullPath = path.resolve(baseDir, filename);
      if (!fullPath.startsWith(path.resolve(baseDir) + path.sep)) {
        throw new VoterImportError('INVALID_MIGRATION_PATH', 'Migration path rejected.', 400);
      }
      const sql = fs.readFileSync(fullPath, 'utf-8');
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('COMMIT');
      executed.push(filename);
    }
    return executed;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Applies schema, SQL functions, aggregate views, and reference data idempotently
 * to Project A (provinces + genesis audit entry) and Project B (provinces, parties,
 * and 16 zeroed tally rows). Never inserts voter rows into Project B.
 */
export async function bootstrapDualDatabases(
  workspaceRoot: string,
  registryPool: pg.Pool,
  ballotBoxPool: pg.Pool
): Promise<BootstrapReport> {
  const projectADir = path.resolve(workspaceRoot, 'db', 'project_a');
  const projectBDir = path.resolve(workspaceRoot, 'db', 'project_b');

  const projectAMigrations = await runSqlDirectory(registryPool, projectADir, PROJECT_A_MIGRATIONS);
  const projectBMigrations = await runSqlDirectory(ballotBoxPool, projectBDir, PROJECT_B_MIGRATIONS);

  return {
    projectAMigrations,
    projectBMigrations,
  };
}
