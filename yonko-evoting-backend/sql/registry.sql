-- Voters database (Project A). It never stores a ballot.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS province (
    code text PRIMARY KEY,
    name text NOT NULL
);

-- Only a hash of the ID is stored. No time column, so we never know when someone voted.
CREATE TABLE IF NOT EXISTS voter (
    id_hmac       text PRIMARY KEY CHECK (id_hmac ~ '^[0-9a-f]{64}$'),
    province_code text NOT NULL REFERENCES province (code),
    has_voted     boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS terminal (
    terminal_id     text PRIMARY KEY,
    province_code   text NOT NULL REFERENCES province (code),
    credential_hash text NOT NULL CHECK (credential_hash LIKE '$argon2id$%')
);

CREATE TABLE IF NOT EXISTS analyst (
    analyst_id      char(8) PRIMARY KEY CHECK (analyst_id ~ '^[A-Za-z0-9]{8}$'),
    name            text NOT NULL,
    surname         text NOT NULL,
    password_hash   text NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
    failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    locked_until    timestamptz
);

-- Each entry stores the hash of the one before it.
CREATE TABLE IF NOT EXISTS audit_log (
    seq        bigint PRIMARY KEY,
    created_at timestamptz NOT NULL,
    event_type text NOT NULL,
    detail     jsonb NOT NULL,
    prev_hash  text NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
    hash       text NOT NULL UNIQUE CHECK (hash ~ '^[0-9a-f]{64}$')
);

-- One row: is voting not_open, open or closed?
CREATE TABLE IF NOT EXISTS election_state (
    id        smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    status    text NOT NULL DEFAULT 'not_open' CHECK (status IN ('not_open', 'open', 'closed')),
    opened_at timestamptz,
    closed_at timestamptz
);

-- Rules the database enforces itself.

CREATE OR REPLACE FUNCTION reject_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;

-- Audit entries can't be changed or deleted.
DROP TRIGGER IF EXISTS audit_log_append_only ON audit_log;
CREATE TRIGGER audit_log_append_only
    BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION reject_change();

-- A voter who has voted can't be set back to "not voted".
CREATE OR REPLACE FUNCTION voter_no_unvote() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.has_voted AND NOT NEW.has_voted THEN
        RAISE EXCEPTION 'a voter cannot be un-marked';
    END IF;
    IF NEW.id_hmac <> OLD.id_hmac OR NEW.province_code <> OLD.province_code THEN
        RAISE EXCEPTION 'the voter register is fixed during voting';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS voter_no_unvote ON voter;
CREATE TRIGGER voter_no_unvote
    BEFORE UPDATE ON voter
    FOR EACH ROW EXECUTE FUNCTION voter_no_unvote();

-- Voting can only go forward: not_open -> open -> closed.
CREATE OR REPLACE FUNCTION election_forward_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NOT ((OLD.status = 'not_open' AND NEW.status = 'open')
         OR (OLD.status = 'open' AND NEW.status = 'closed')) THEN
        RAISE EXCEPTION 'election cannot move from % to %', OLD.status, NEW.status;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS election_forward_only ON election_state;
CREATE TRIGGER election_forward_only
    BEFORE UPDATE ON election_state
    FOR EACH ROW EXECUTE FUNCTION election_forward_only();

-- Row-level security on every table, so Supabase's public API can't read them.
-- The app is the table owner, so it is not affected.
ALTER TABLE province       ENABLE ROW LEVEL SECURITY;
ALTER TABLE voter          ENABLE ROW LEVEL SECURITY;
ALTER TABLE terminal       ENABLE ROW LEVEL SECURITY;
ALTER TABLE analyst        ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log      ENABLE ROW LEVEL SECURITY;
ALTER TABLE election_state ENABLE ROW LEVEL SECURITY;

-- Views for the read-only analyst role. They show totals only.
CREATE OR REPLACE VIEW v_province_turnout AS
SELECT p.code                                        AS province_code,
       count(v.id_hmac)                              AS registered,
       count(v.id_hmac) FILTER (WHERE v.has_voted)   AS voters_marked
FROM province p
LEFT JOIN voter v ON v.province_code = p.code
GROUP BY p.code;

CREATE OR REPLACE VIEW v_audit_log AS
SELECT seq, created_at, event_type, detail, prev_hash, hash FROM audit_log;

CREATE OR REPLACE VIEW v_election_state AS
SELECT status, opened_at, closed_at FROM election_state;

-- Starting data.
INSERT INTO province (code, name) VALUES
    ('Ballotia', 'Ballotia'),
    ('Liberia', 'Liberia'),
    ('Votara', 'Votara'),
    ('Franchisia', 'Franchisia')
ON CONFLICT (code) DO NOTHING;

INSERT INTO election_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
