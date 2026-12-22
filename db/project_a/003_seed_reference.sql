-- Project A (Voter Registry) — Reference Provinces Seed 003
-- Contains NO raw voter IDs and NO plaintext passwords.
-- Synthetic voters and analysts for local Docker Compose demos are provisioned
-- via `python -m app.cli seed-demo`.

INSERT INTO province (code, name) VALUES
    ('BAL', 'Ballotia'),
    ('LIB', 'Liberia'),
    ('VOT', 'Votara'),
    ('FRA', 'Franchisia')
ON CONFLICT (code) DO NOTHING;

-- Singleton election-wide status row (starts closed/unopened until an analyst opens voting).
INSERT INTO election_state (id, status)
VALUES (1, 'not_open')
ON CONFLICT (id) DO NOTHING;

-- Genesis audit record (prev_hash = 64 zeroes, canonical genesis payload).
INSERT INTO audit_log (event_type, detail, prev_hash, hash)
SELECT
    'genesis',
    '{"message":"Audit chain initialized","version":1}'::jsonb,
    repeat('0', 64),
    encode(sha256((repeat('0', 64) || '|genesis|{"message":"Audit chain initialized","version":1}|1')::bytea), 'hex')
WHERE NOT EXISTS (SELECT 1 FROM audit_log);
