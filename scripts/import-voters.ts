import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  bootstrapDualDatabases,
  importVotersIntoProjectA,
  MAX_VOTER_CSV_BYTES,
  prepareVoterCsv,
  VoterImportError,
} from './voterImport.js';
import { classifyDatabaseError, parsePostgresUrl } from './dbConfig.js';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..');

interface CliOptions {
  file: string;
  dryRun: boolean;
  bootstrap: boolean;
  confirmTarget: string;
  confirmProjectBTarget: string;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    file: '',
    dryRun: false,
    bootstrap: false,
    confirmTarget: '',
    confirmProjectBTarget: '',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--bootstrap') {
      opts.bootstrap = true;
    } else if (arg === '--file' && argv[i + 1]) {
      opts.file = argv[i + 1];
      i += 1;
    } else if (arg === '--confirm-target' && argv[i + 1]) {
      opts.confirmTarget = argv[i + 1];
      i += 1;
    } else if (arg === '--confirm-project-b-target' && argv[i + 1]) {
      opts.confirmProjectBTarget = argv[i + 1];
      i += 1;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  if (!opts.file && !opts.bootstrap) {
    throw new Error(
      'Usage: tsx scripts/import-voters.ts --file <path-to-csv> [--dry-run] [--bootstrap] [--confirm-target <project-a-label>] [--confirm-project-b-target <project-b-label>]'
    );
  }
  return opts;
}

function createPool(connectionString: string, envName: string): pg.Pool {
  const rejectUnauthorized =
    (process.env.SUPABASE_SSL_REJECT_UNAUTHORIZED || 'true').toLowerCase() !== 'false';
  const parsed = parsePostgresUrl(connectionString, envName, rejectUnauthorized);
  return new Pool({
    ...parsed.poolConfig,
    max: 3,
    connectionTimeoutMillis: 8_000,
    idleTimeoutMillis: 10_000,
  });
}

function resolveInputFile(rawPath: string): string {
  const resolved = path.isAbsolute(rawPath)
    ? path.resolve(rawPath)
    : path.resolve(WORKSPACE_ROOT, rawPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error(`CSV file not found: ${path.basename(resolved)}`);
  }
  if (fs.statSync(resolved).size > MAX_VOTER_CSV_BYTES) {
    throw new Error('CSV exceeds the 256 KB safety limit.');
  }
  return resolved;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const projectADbUrl = (process.env.PROJECT_A_DATABASE_URL || '').trim();
  const projectBDbUrl = (process.env.PROJECT_B_DATABASE_URL || '').trim();
  const voterHmacKey = (process.env.VOTER_HMAC_KEY || '').trim();
  const expectedTarget = (process.env.PROJECT_A_TARGET_LABEL || '').trim();
  const expectedProjectBTarget = (process.env.PROJECT_B_TARGET_LABEL || '').trim();

  if (projectADbUrl && projectBDbUrl) {
    const targetA = parsePostgresUrl(projectADbUrl, 'PROJECT_A_DATABASE_URL').canonicalKey;
    const targetB = parsePostgresUrl(projectBDbUrl, 'PROJECT_B_DATABASE_URL').canonicalKey;
    if (targetA === targetB) {
      throw new Error(
        'Isolation check failed: PROJECT_A_DATABASE_URL and PROJECT_B_DATABASE_URL must point to two separate PostgreSQL databases.'
      );
    }
  }

  // Always validate the CSV first when --file is supplied.
  let prepared: ReturnType<typeof prepareVoterCsv> | null = null;
  if (opts.file) {
    const inputPath = resolveInputFile(opts.file);
    const csvText = fs.readFileSync(inputPath, 'utf-8');
    prepared = prepareVoterCsv(csvText, voterHmacKey || null, opts.dryRun);
  }

  if (opts.dryRun && !projectADbUrl) {
    console.log(
      JSON.stringify(
        {
          mode: 'offline-dry-run',
          note: 'PROJECT_A_DATABASE_URL is not configured; validated CSV only (no database writes).',
          hmacKeyConfigured: Boolean(voterHmacKey),
          ...(prepared ? { report: prepared.report } : {}),
        },
        null,
        2
      )
    );
    return;
  }

  if (!opts.dryRun) {
    if (!projectADbUrl) {
      throw new Error('PROJECT_A_DATABASE_URL is missing. Set it in your server environment (.env).');
    }
    if (opts.bootstrap && !projectBDbUrl) {
      throw new Error('PROJECT_B_DATABASE_URL is missing. Set it in your server environment (.env) to bootstrap both databases.');
    }
    if (opts.bootstrap && !expectedProjectBTarget) {
      throw new Error('PROJECT_B_TARGET_LABEL is required before bootstrapping Project B.');
    }
    if (opts.file && !voterHmacKey) {
      throw new Error('VOTER_HMAC_KEY is missing. Set it in your server environment (.env) before importing voters.');
    }
    if (!expectedTarget) {
      throw new Error('PROJECT_A_TARGET_LABEL is required before writing to Project A.');
    }
    if (opts.confirmTarget !== expectedTarget) {
      throw new Error(
        'Refusing to write: pass --confirm-target matching PROJECT_A_TARGET_LABEL.'
      );
    }
    if (opts.bootstrap && opts.confirmProjectBTarget !== expectedProjectBTarget) {
      throw new Error(
        'Refusing to bootstrap Project B: pass --confirm-project-b-target matching PROJECT_B_TARGET_LABEL.'
      );
    }
  }

  const poolA = createPool(projectADbUrl, 'PROJECT_A_DATABASE_URL');
  const poolB =
    opts.bootstrap && projectBDbUrl ? createPool(projectBDbUrl, 'PROJECT_B_DATABASE_URL') : null;
  try {
    const output: Record<string, unknown> = {
      dryRun: opts.dryRun,
    };

    if (opts.bootstrap && !opts.dryRun && poolB) {
      output.bootstrap = await bootstrapDualDatabases(WORKSPACE_ROOT, poolA, poolB);
    }

    if (prepared) {
      if (!opts.dryRun && !voterHmacKey) {
        throw new Error('VOTER_HMAC_KEY is required to write voter HMACs.');
      }
      if (voterHmacKey) {
        output.voterImport = await importVotersIntoProjectA(poolA, prepared.records, prepared.report);
      } else {
        output.voterImport = {
          ...prepared.report,
          note: 'VOTER_HMAC_KEY not set; skipped database duplicate check.',
        };
      }
    }

    console.log(JSON.stringify(output, null, 2));
  } finally {
    await poolA.end();
    if (poolB) {
      await poolB.end();
    }
  }
}

main().catch((err) => {
  if (err instanceof VoterImportError) {
    console.error(
      JSON.stringify(
        {
          error: {
            code: err.code,
            message: err.message,
            ...(err.report ? { report: err.report } : {}),
          },
        },
        null,
        2
      )
    );
    process.exit(1);
  }
  if (err instanceof Error && !('code' in err)) {
    console.error(err.message);
    process.exit(1);
  }
  const classified = classifyDatabaseError(err);
  console.error(classified.message);
  process.exit(1);
});
