-- Project B (Ballot Box) — Functions & Aggregate Views Migration 002

-- Atomic ballot cast + tally increment inside a single Project B transaction.
-- Idempotency: re-sending an already-committed token_nonce returns 'already_recorded'
-- without inserting a second ballot or incrementing the tally again, and without
-- disclosing which party was previously selected.
CREATE OR REPLACE FUNCTION cast_ballot_atomic(
    p_province_code  TEXT,
    p_party_code     TEXT,
    p_token_nonce    TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_inserted_id  UUID;
    v_rows_updated INTEGER;
BEGIN
    IF p_token_nonce IS NULL OR char_length(p_token_nonce) < 16 THEN
        RAISE EXCEPTION 'INVALID_TOKEN_NONCE';
    END IF;

    -- Insert ballot under the UNIQUE (token_nonce) constraint.
    INSERT INTO ballot (province_code, party_code, token_nonce)
    VALUES (p_province_code, p_party_code, p_token_nonce)
    ON CONFLICT (token_nonce) DO NOTHING
    RETURNING ballot_id INTO v_inserted_id;

    IF v_inserted_id IS NULL THEN
        -- Safe idempotent outcome for network retry after a committed request.
        RETURN 'already_recorded';
    END IF;

    -- Increment the matching tally row atomically; roll back ballot if row is missing.
    UPDATE tally
       SET votes = votes + 1,
           published_votes = published_votes + 1
     WHERE province_code = p_province_code
       AND party_code = p_party_code;

    GET DIAGNOSTICS v_rows_updated = ROW_COUNT;
    IF v_rows_updated <> 1 THEN
        RAISE EXCEPTION 'MISSING_TALLY_ROW';
    END IF;

    RETURN 'recorded';
END;
$$;

-- Aggregate-only views for the analyst dashboard and reconciliation.
-- Analysts NEVER have SELECT permission on the individual `ballot` table.
CREATE OR REPLACE VIEW v_ballot_box_party_tallies AS
SELECT
    p.code AS province_code,
    p.name AS province_name,
    pt.code AS party_code,
    pt.name AS party_name,
    pt.colour AS party_colour,
    t.votes AS votes,
    t.published_votes AS published_votes
FROM province p
CROSS JOIN party pt
JOIN tally t
  ON t.province_code = p.code
 AND t.party_code = pt.code
ORDER BY p.code, pt.code;

CREATE OR REPLACE VIEW v_ballot_box_reconciliation AS
SELECT
    p.code AS province_code,
    p.name AS province_name,
    COALESCE(b.ballot_count, 0)::INTEGER AS ballot_count,
    COALESCE(t.tally_sum, 0)::INTEGER AS tally_sum
FROM province p
LEFT JOIN (
    SELECT province_code, COUNT(*)::INTEGER AS ballot_count
      FROM ballot
     GROUP BY province_code
) b ON b.province_code = p.code
LEFT JOIN (
    SELECT province_code, SUM(votes)::INTEGER AS tally_sum
      FROM tally
     GROUP BY province_code
) t ON t.province_code = p.code
ORDER BY p.code;

REVOKE ALL ON FUNCTION cast_ballot_atomic(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cast_ballot_atomic(TEXT, TEXT, TEXT) TO dec_ballot_writer;
GRANT SELECT ON v_ballot_box_party_tallies, v_ballot_box_reconciliation TO dec_ballot_analyst_ro;
