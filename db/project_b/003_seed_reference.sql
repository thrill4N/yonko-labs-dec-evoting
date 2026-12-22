-- Project B (Ballot Box) — Reference Data Seed 003
-- Official province codes and party metadata matching the cloned frontends.

INSERT INTO province (code, name) VALUES
    ('BAL', 'Ballotia'),
    ('LIB', 'Liberia'),
    ('VOT', 'Votara'),
    ('FRA', 'Franchisia')
ON CONFLICT (code) DO NOTHING;

INSERT INTO party (code, name, colour) VALUES
    ('red',   'The Red Party',   '#B3261E'),
    ('blue',  'The Blue Party',  '#1F5FAD'),
    ('gold',  'The Gold Party',  '#B8860B'),
    ('green', 'The Green Party', '#2E7D4F')
ON CONFLICT (code) DO UPDATE
    SET name = EXCLUDED.name,
        colour = EXCLUDED.colour;

-- Initialize all 16 (4 provinces x 4 parties) tally rows to 0.
INSERT INTO tally (province_code, party_code, votes, published_votes)
SELECT p.code, pt.code, 0, 0
FROM province p
CROSS JOIN party pt
ON CONFLICT (province_code, party_code) DO NOTHING;
