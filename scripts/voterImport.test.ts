import assert from 'node:assert/strict';
import test from 'node:test';
import type pg from 'pg';
import {
  importVotersIntoProjectA,
  prepareVoterCsv,
  VoterImportError,
  type PreparedVoterRecord,
  type SanitizedImportReport,
} from './voterImport.js';
import type { ProvinceCode } from './voterImport.js';

const otherProvince: Record<ProvinceCode, ProvinceCode> = {
  BAL: 'LIB',
  LIB: 'BAL',
  VOT: 'FRA',
  FRA: 'VOT',
};

function makeReport(): SanitizedImportReport {
  return {
    dryRun: false,
    inputRows: 0,
    validRows: 0,
    invalidRows: 0,
    duplicateRows: 0,
    leadingZeroRows: 0,
    insertedRows: 0,
    alreadyPresentRows: 0,
    conflictRows: 0,
    provinceDistribution: { BAL: 0, LIB: 0, VOT: 0, FRA: 0 },
    issues: [],
  };
}

function makePool(concurrentConflictId?: string): { pool: pg.Pool; queries: string[] } {
  const rows = new Map<string, ProvinceCode>();
  const queries: string[] = [];
  let conflictInjected = false;
  const client = {
    async query(queryText: string, values?: unknown[]) {
      queries.push(queryText.trim().replace(/\s+/g, ' '));
      const statement = queryText.trim().toUpperCase();
      if (statement.startsWith('INSERT INTO VOTER')) {
        const ids = values?.[0] as string[];
        const provinces = values?.[1] as ProvinceCode[];
        const inserted: string[] = [];
        ids.forEach((id, index) => {
          if (!conflictInjected && id === concurrentConflictId) {
            rows.set(id, otherProvince[provinces[index]]);
            conflictInjected = true;
          } else if (!rows.has(id)) {
            rows.set(id, provinces[index]);
            inserted.push(id);
          }
        });
        return { rows: inserted.map((id_hmac) => ({ id_hmac })), rowCount: inserted.length };
      }

      if (statement.startsWith('SELECT ID_HMAC, PROVINCE_CODE FROM VOTER')) {
        const ids = values?.[0] as string[];
        const found = ids.flatMap((id) => {
          const province_code = rows.get(id);
          return province_code ? [{ id_hmac: id, province_code }] : [];
        });
        return { rows: found, rowCount: found.length };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  const pool = { connect: async () => client } as unknown as pg.Pool;
  return { pool, queries };
}

test('CSV validation keeps IDs as text and reports only aggregate counts', () => {
  const result = prepareVoterCsv(
    'Id,Province\r\n0123456789012,Ballotia\r\n1234567890123,Liberia\r\n',
    'h'.repeat(32),
    true
  );

  assert.equal(result.report.inputRows, 2);
  assert.equal(result.report.validRows, 2);
  assert.equal(result.report.leadingZeroRows, 1);
  assert.equal(result.records.length, 2);
  assert.equal(JSON.stringify(result.report).includes('0123456789012'), false);
});

test('CSV validation rejects duplicate headers and malformed row widths', () => {
  assert.throws(
    () => prepareVoterCsv('Id, Id ,Province\n0123456789012,0123456789012,Ballotia\n', 'k'.repeat(32), true),
    VoterImportError
  );
  assert.throws(
    () => prepareVoterCsv('Id,Province\n0123456789012,Ballotia,unexpected\n', 'k'.repeat(32), true),
    VoterImportError
  );
});

test('voter inserts are batched in one Project A transaction', async () => {
  const { pool, queries } = makePool();
  const records: PreparedVoterRecord[] = Array.from({ length: 1_001 }, (_, index) => ({
    idHmac: index.toString(16).padStart(64, '0'),
    provinceCode: 'BAL',
  }));

  const result = await importVotersIntoProjectA(pool, records, makeReport());

  assert.equal(result.insertedRows, 1_001);
  assert.equal(queries.filter((query) => query.startsWith('INSERT INTO voter')).length, 3);
  assert.equal(queries[0], 'BEGIN');
  assert.equal(queries[queries.length - 1], 'COMMIT');
  assert.equal(queries.some((query) => query.includes('Project B')), false);
});

test('a concurrent conflicting province assignment rolls back the full import', async () => {
  const conflictId = 'c'.repeat(64);
  const { pool, queries } = makePool(conflictId);

  await assert.rejects(
    importVotersIntoProjectA(
      pool,
      [{ idHmac: conflictId, provinceCode: 'BAL' }],
      makeReport()
    ),
    VoterImportError
  );

  assert.equal(queries.includes('ROLLBACK'), true);
  assert.equal(queries.includes('COMMIT'), false);
});
