import type pg from 'pg';

export interface ParsedDatabaseTarget {
  poolConfig: pg.PoolConfig;
  canonicalKey: string;
  host: string;
  port: number;
  database: string;
}

export class DatabaseConfigError extends Error {
  readonly code: string;
  readonly envName: string;

  constructor(code: string, envName: string, message: string) {
    super(message);
    this.code = code;
    this.envName = envName;
  }
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function stripWrapper(raw: string, envName: string): string {
  let cleaned = unquote(raw);
  // Strip accidental "PROJECT_A_DATABASE_URL=..." paste prefix
  const prefixMatch = /^[A-Z0-9_]+_URL\s*=\s*(.+)$/i.exec(cleaned);
  if (prefixMatch) {
    cleaned = unquote(prefixMatch[1]);
  }
  if (!cleaned) {
    throw new DatabaseConfigError(
      'INVALID_DATABASE_URL',
      envName,
      `${envName} is empty after trimming.`
    );
  }
  return cleaned;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Safely parses a PostgreSQL URI into explicit pg.PoolConfig fields so that
 * un-encoded special characters inside passwords (for example `@`, `#`, or `:`)
 * never cause pg-connection-string to misparse part of the password as the hostname.
 */
export function parsePostgresUrl(
  rawUrl: string,
  envName: string,
  rejectUnauthorized = true
): ParsedDatabaseTarget {
  const cleaned = stripWrapper(rawUrl, envName);

  const schemeMatch = /^postgres(?:ql)?:\/\/(.+)$/i.exec(cleaned);
  if (!schemeMatch) {
    throw new DatabaseConfigError(
      'INVALID_DATABASE_URL',
      envName,
      `${envName} must start with postgresql:// or postgres://.`
    );
  }

  const remainder = schemeMatch[1];
  // Separate authority (user:pass@host:port) from path/query.
  // Use the LAST '@' within the authority segment so passwords containing '@'
  // (e.g. "Supa@base@aws-0-eu-west-1.pooler.supabase.com:6543/postgres") work cleanly.
  // First find the earliest '?' (query start). Paths start at the first '/' before '?'.
  const queryStart = remainder.indexOf('?');
  const beforeQuery = queryStart === -1 ? remainder : remainder.slice(0, queryStart);
  const queryString = queryStart === -1 ? '' : remainder.slice(queryStart + 1);

  // Locate the LAST '@' in beforeQuery; if a password contained '/', search before
  // any host/db slash when no '@' appears after it.
  const lastAt = beforeQuery.lastIndexOf('@');
  let userInfo = '';
  let hostAndPath = beforeQuery;
  if (lastAt !== -1) {
    userInfo = beforeQuery.slice(0, lastAt);
    hostAndPath = beforeQuery.slice(lastAt + 1);
  }

  const slashIdx = hostAndPath.indexOf('/');
  const hostPortRaw = slashIdx === -1 ? hostAndPath : hostAndPath.slice(0, slashIdx);
  const dbRaw = slashIdx === -1 ? 'postgres' : hostAndPath.slice(slashIdx + 1) || 'postgres';

  // Parse host and port (supports IPv6 bracket notation [::1]:5432)
  let host = '';
  let port = 5432;
  if (hostPortRaw.startsWith('[')) {
    const closeBracket = hostPortRaw.indexOf(']');
    if (closeBracket === -1) {
      throw new DatabaseConfigError(
        'INVALID_DATABASE_URL',
        envName,
        `${envName} contains an invalid IPv6 host.`
      );
    }
    host = hostPortRaw.slice(1, closeBracket);
    const portPart = hostPortRaw.slice(closeBracket + 1);
    if (portPart.startsWith(':')) {
      const parsedPort = Number(portPart.slice(1));
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        throw new DatabaseConfigError('INVALID_DATABASE_URL', envName, `${envName} has an invalid port.`);
      }
      port = parsedPort;
    }
  } else {
    const colonIdx = hostPortRaw.lastIndexOf(':');
    if (colonIdx !== -1) {
      host = hostPortRaw.slice(0, colonIdx).trim();
      const parsedPort = Number(hostPortRaw.slice(colonIdx + 1).trim());
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        throw new DatabaseConfigError('INVALID_DATABASE_URL', envName, `${envName} has an invalid port.`);
      }
      port = parsedPort;
    } else {
      host = hostPortRaw.trim();
    }
  }

  if (!host || /\s/.test(host) || (host !== 'localhost' && !host.includes('.') && !host.includes(':'))) {
    throw new DatabaseConfigError(
      'INVALID_DATABASE_URL',
      envName,
      `${envName} has an invalid database hostname. Paste the full Supabase PostgreSQL pooler URI (e.g. postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres).`
    );
  }

  // Parse user & password from userInfo (split on FIRST ':')
  let user = '';
  let password = '';
  if (userInfo) {
    const firstColon = userInfo.indexOf(':');
    if (firstColon === -1) {
      user = safeDecode(userInfo);
    } else {
      user = safeDecode(userInfo.slice(0, firstColon));
      password = safeDecode(userInfo.slice(firstColon + 1));
    }
  }

  const database = safeDecode(dbRaw.split('#')[0] || 'postgres') || 'postgres';
  const queryParams = new URLSearchParams(queryString);
  const sslMode = (queryParams.get('sslmode') || '').toLowerCase();

  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const ssl: pg.PoolConfig['ssl'] =
    isLocal || sslMode === 'disable' ? false : { rejectUnauthorized };

  return {
    poolConfig: {
      host,
      port,
      user: user || undefined,
      password: password || undefined,
      database,
      ssl,
    },
    canonicalKey: `${host.toLowerCase()}:${port}/${database.toLowerCase()}`,
    host,
    port,
    database,
  };
}

/**
 * Maps raw Node/PostgreSQL errors into safe, non-secret diagnostic codes
 * and plain-language operator guidance.
 */
export function classifyDatabaseError(err: unknown): {
  code: string;
  message: string;
} {
  const rawCode = String((err as { code?: unknown })?.code || '');
  const rawMsg = err instanceof Error ? err.message : '';

  if (err instanceof DatabaseConfigError) {
    return { code: err.code, message: err.message };
  }
  if (rawCode === 'ENOTFOUND' || rawCode === 'EAI_AGAIN') {
    return {
      code: 'DB_HOST_NOT_FOUND',
      message:
        'Database host could not be resolved. Check your Supabase pooler URI (if your password contains @, #, :, or /, URL-encode it) and prefer the Session/Transaction pooler host.',
    };
  }
  if (rawCode === 'ECONNREFUSED' || rawCode === 'ENETUNREACH' || rawCode === 'EHOSTUNREACH') {
    return {
      code: 'DB_UNREACHABLE',
      message:
        'Database host is unreachable. Supabase direct hosts (db.*.supabase.co) are IPv6-only; use the Session pooler or Transaction pooler URI from Supabase Connect instead.',
    };
  }
  if (rawCode === 'ETIMEDOUT' || /timeout/i.test(rawMsg)) {
    return {
      code: 'DB_TIMEOUT',
      message: 'Connection to the database timed out. Confirm your Supabase project is active (not paused) and use the pooler URI.',
    };
  }
  if (rawCode === '28P01' || /password authentication failed/i.test(rawMsg)) {
    return {
      code: 'DB_AUTH_FAILED',
      message: 'Database authentication failed. Double-check the database password in your Supabase connection URI.',
    };
  }
  if (
    rawCode === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    rawCode === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    rawCode === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    rawCode === 'ERR_TLS_CERT_ALTNAME_INVALID'
  ) {
    return {
      code: 'DB_TLS_ERROR',
      message: 'TLS certificate verification failed for the database connection. Set SUPABASE_SSL_REJECT_UNAUTHORIZED=false if using a pooler chain requiring relaxed TLS checks.',
    };
  }
  if (rawCode === '3D000') {
    return {
      code: 'DB_NAME_NOT_FOUND',
      message: 'Target database name was not found on the PostgreSQL server.',
    };
  }
  if (rawCode === '42P01' || rawCode === '42883') {
    return {
      code: 'SCHEMA_MISSING',
      message:
        'One or more database tables or functions are missing. Run the migrations in db/project_a and db/project_b against your Supabase projects.',
    };
  }
  return {
    code: rawCode ? `DB_${rawCode}` : 'DB_CONNECTION_ERROR',
    message: 'Database connection failed. Verify your Supabase PostgreSQL URI and project status.',
  };
}
