-- Ballots database (Project B). Nothing here can be linked to a voter:
-- no voter hash, no time column, and random IDs.
-- Safe to run more than once.

CREATE EXTENSION IF NOT EXISTS pgcrypto;  -- for gen_random_uuid() on older PostgreSQL

CREATE TABLE IF NOT EXISTS province (
    code text PRIMARY KEY,
    name text NOT NULL
);

CREATE TABLE IF NOT EXISTS party (
    code   text PRIMARY KEY,
    name   text NOT NULL,
    colour text NOT NULL
);

CREATE TABLE IF NOT EXISTS ballot (
    ballot_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    province_code text NOT NULL REFERENCES province (code),
    party_code    text NOT NULL REFERENCES party (code),
    -- The token's random number. UNIQUE means each token can be used once.
    token_nonce   text NOT NULL UNIQUE CHECK (token_nonce ~ '^[0-9a-f]{32}$')
);

-- votes: the real count. published_votes: what analysts see, updated in batches.
CREATE TABLE IF NOT EXISTS tally (
    province_code   text NOT NULL REFERENCES province (code),
    party_code      text NOT NULL REFERENCES party (code),
    votes           integer NOT NULL DEFAULT 0 CHECK (votes >= 0),
    published_votes integer NOT NULL DEFAULT 0 CHECK (published_votes >= 0 AND published_votes <= votes),
    PRIMARY KEY (province_code, party_code)
);

-- Rules the database enforces itself.

CREATE OR REPLACE FUNCTION reject_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;

-- Ballots can't be changed or deleted.
DROP TRIGGER IF EXISTS ballot_append_only ON ballot;
CREATE TRIGGER ballot_append_only
    BEFORE UPDATE OR DELETE ON ballot
    FOR EACH ROW EXECUTE FUNCTION reject_change();

-- Vote counts can only go up.
CREATE OR REPLACE FUNCTION tally_never_decreases() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.votes < OLD.votes OR NEW.published_votes < OLD.published_votes THEN
        RAISE EXCEPTION 'a tally can only go up';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS tally_never_decreases ON tally;
CREATE TRIGGER tally_never_decreases
    BEFORE UPDATE ON tally
    FOR EACH ROW EXECUTE FUNCTION tally_never_decreases();

-- Row-level security on every table (see registry.sql).
ALTER TABLE province ENABLE ROW LEVEL SECURITY;
ALTER TABLE party    ENABLE ROW LEVEL SECURITY;
ALTER TABLE ballot   ENABLE ROW LEVEL SECURITY;
ALTER TABLE tally    ENABLE ROW LEVEL SECURITY;

-- Views for the read-only analyst role. They show totals only.
CREATE OR REPLACE VIEW v_tally AS
SELECT province_code, party_code, votes, published_votes FROM tally;

CREATE OR REPLACE VIEW v_ballot_counts AS
SELECT p.code AS province_code, count(b.ballot_id) AS ballots
FROM province p
LEFT JOIN ballot b ON b.province_code = p.code
GROUP BY p.code;

-- Starting data.
INSERT INTO province (code, name) VALUES
    ('Ballotia', 'Ballotia'),
    ('Liberia', 'Liberia'),
    ('Votara', 'Votara'),
    ('Franchisia', 'Franchisia')
ON CONFLICT (code) DO NOTHING;

INSERT INTO party (code, name, colour) VALUES
    ('red',   'The Red Party',   '#B3261E'),
    ('blue',  'The Blue Party',  '#1F5FAD'),
    ('gold',  'The Gold Party',  '#B8860B'),
    ('green', 'The Green Party', '#2E7D4F')
ON CONFLICT (code) DO NOTHING;

INSERT INTO tally (province_code, party_code)
SELECT p.code, pa.code FROM province p CROSS JOIN party pa
ON CONFLICT (province_code, party_code) DO NOTHING;
