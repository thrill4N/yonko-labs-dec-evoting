-- Project A (Voter Registry) — Schema Migration 001
-- Physically separate PostgreSQL database from Project B (Ballot Box).
-- Stores NO ballot choices, NO token nonces, and NO raw voter IDs.

CREATE TABLE IF NOT EXISTS province (
    code        TEXT PRIMARY KEY CHECK (code IN ('BAL', 'LIB', 'VOT', 'FRA')),
    name        TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS voter (
    id_hmac        TEXT PRIMARY KEY CHECK (id_hmac ~ '^[0-9a-f]{64}$'),
    province_code  TEXT NOT NULL REFERENCES province(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
    has_voted      BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_voter_province_voted
    ON voter (province_code, has_voted);

CREATE TABLE IF NOT EXISTS terminal (
    terminal_id      TEXT PRIMARY KEY,
    province_code    TEXT NOT NULL REFERENCES province(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
    credential_hash  TEXT NOT NULL,
    active           BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_terminal_active
    ON terminal (active) WHERE active = TRUE;

CREATE TABLE IF NOT EXISTS analyst (
    analyst_id       CHAR(8) PRIMARY KEY CHECK (analyst_id ~ '^[A-Za-z0-9]{8}$'),
    name             TEXT NOT NULL,
    surname          TEXT NOT NULL,
    password_hash    TEXT NOT NULL,
    failed_attempts  INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    locked_until     TIMESTAMPTZ NULL,
    active           BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_analyst_locked_until
    ON analyst (locked_until) WHERE locked_until IS NOT NULL;

CREATE TABLE IF NOT EXISTS analyst_session (
    session_id_hash  TEXT PRIMARY KEY CHECK (session_id_hash ~ '^[0-9a-f]{64}$'),
    analyst_id       CHAR(8) NOT NULL REFERENCES analyst(analyst_id) ON DELETE CASCADE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at       TIMESTAMPTZ NOT NULL,
    revoked_at       TIMESTAMPTZ NULL,
    CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_analyst_session_active
    ON analyst_session (analyst_id, expires_at) WHERE revoked_at IS NULL;

-- Single election-wide lifecycle switch: not_open -> open -> closed (final).
CREATE TABLE IF NOT EXISTS election_state (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    status     TEXT NOT NULL DEFAULT 'not_open'
                   CHECK (status IN ('not_open', 'open', 'closed')),
    opened_at  TIMESTAMPTZ NULL,
    closed_at  TIMESTAMPTZ NULL,
    CHECK (
        (status = 'not_open' AND opened_at IS NULL AND closed_at IS NULL) OR
        (status = 'open' AND opened_at IS NOT NULL AND closed_at IS NULL) OR
        (status = 'closed' AND opened_at IS NOT NULL AND closed_at IS NOT NULL AND closed_at >= opened_at)
    )
);

-- Append-only hash-chained audit log. No raw IDs, HMACs, nonces, or ballot choices.
CREATE TABLE IF NOT EXISTS audit_log (
    seq         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_type  TEXT NOT NULL CHECK (event_type IN (
                    'genesis',
                    'terminal_setup',
                    'checkin_rejected',
                    'analyst_login',
                    'analyst_login_failed',
                    'analyst_locked',
                    'lost_token',
                    'ballot_checkpoint',
                    'chain_verified',
                    'election_opened',
                    'election_closed'
                )),
    detail      JSONB NOT NULL DEFAULT '{}'::jsonb,
    prev_hash   TEXT NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
    hash        TEXT NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Upgrade existing audit_log CHECK constraint idempotently if created before election lifecycle.
DO $$
BEGIN
    ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS audit_log_event_type_check;
    ALTER TABLE audit_log ADD CONSTRAINT audit_log_event_type_check
        CHECK (event_type IN (
            'genesis',
            'terminal_setup',
            'checkin_rejected',
            'analyst_login',
            'analyst_login_failed',
            'analyst_locked',
            'lost_token',
            'ballot_checkpoint',
            'chain_verified',
            'election_opened',
            'election_closed'
        ));
END;
$$;

-- Enable Row-Level Security on every table so Supabase public/anon roles have zero access.
ALTER TABLE province         ENABLE ROW LEVEL SECURITY;
ALTER TABLE voter            ENABLE ROW LEVEL SECURITY;
ALTER TABLE terminal         ENABLE ROW LEVEL SECURITY;
ALTER TABLE analyst          ENABLE ROW LEVEL SECURITY;
ALTER TABLE analyst_session  ENABLE ROW LEVEL SECURITY;
ALTER TABLE election_state   ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log        ENABLE ROW LEVEL SECURITY;

-- Enforce append-only semantics on audit_log even for table-writing roles.
CREATE OR REPLACE FUNCTION prevent_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'audit_log is append-only; % is not permitted', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_no_update ON audit_log;
CREATE TRIGGER trg_audit_no_update
    BEFORE UPDATE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

DROP TRIGGER IF EXISTS trg_audit_no_delete ON audit_log;
CREATE TRIGGER trg_audit_no_delete
    BEFORE DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

-- Least-privilege role definitions (idempotent).
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dec_anon_blocked') THEN
        CREATE ROLE dec_anon_blocked NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dec_registry_analyst_ro') THEN
        CREATE ROLE dec_registry_analyst_ro NOLOGIN;
    END IF;
END;
$$;

REVOKE ALL ON province, voter, terminal, analyst, analyst_session, election_state, audit_log FROM PUBLIC;
