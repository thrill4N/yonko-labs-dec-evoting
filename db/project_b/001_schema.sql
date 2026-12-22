-- Project B (Ballot Box) — Schema Migration 001
-- Physically separate PostgreSQL database from Project A (Voter Registry).
-- Contains NO voter IDs, NO voter HMACs, NO terminal IDs, and NO analyst IDs.

CREATE TABLE IF NOT EXISTS province (
    code  TEXT PRIMARY KEY CHECK (code IN ('BAL', 'LIB', 'VOT', 'FRA')),
    name  TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS party (
    code    TEXT PRIMARY KEY CHECK (code IN ('red', 'blue', 'gold', 'green')),
    name    TEXT NOT NULL UNIQUE,
    colour  TEXT NOT NULL CHECK (colour ~ '^#[0-9A-Fa-f]{6}$')
);

CREATE TABLE IF NOT EXISTS ballot (
    ballot_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    province_code  TEXT NOT NULL REFERENCES province(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
    party_code     TEXT NOT NULL REFERENCES party(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
    token_nonce    TEXT NOT NULL UNIQUE CHECK (char_length(token_nonce) >= 16)
);

CREATE TABLE IF NOT EXISTS tally (
    province_code    TEXT NOT NULL REFERENCES province(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
    party_code       TEXT NOT NULL REFERENCES party(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
    votes            INTEGER NOT NULL DEFAULT 0 CHECK (votes >= 0),
    published_votes  INTEGER NOT NULL DEFAULT 0 CHECK (published_votes >= 0 AND published_votes <= votes),
    PRIMARY KEY (province_code, party_code)
);

CREATE INDEX IF NOT EXISTS idx_ballot_province
    ON ballot (province_code);

-- Enable Row-Level Security on every table so Supabase public/anon roles have zero access.
ALTER TABLE province  ENABLE ROW LEVEL SECURITY;
ALTER TABLE party     ENABLE ROW LEVEL SECURITY;
ALTER TABLE ballot    ENABLE ROW LEVEL SECURITY;
ALTER TABLE tally     ENABLE ROW LEVEL SECURITY;

-- Least-privilege read-only analytics role: NO SELECT on individual ballot rows.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dec_ballot_analyst_ro') THEN
        CREATE ROLE dec_ballot_analyst_ro NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dec_ballot_writer') THEN
        CREATE ROLE dec_ballot_writer NOLOGIN;
    END IF;
END;
$$;

REVOKE ALL ON province, party, ballot, tally FROM PUBLIC;
REVOKE SELECT ON ballot FROM dec_ballot_analyst_ro;
