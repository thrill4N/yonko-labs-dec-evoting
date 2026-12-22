-- Project A (Voter Registry) — Functions & Aggregate Views Migration 002

-- Atomic voter eligibility check and single-transition check-in.
-- The lifecycle-row lock serializes check-in with election closure; the guarded
-- voter UPDATE ensures exactly one concurrent check-in marks a voter as voted.
CREATE OR REPLACE FUNCTION checkin_voter_atomic(
    p_id_hmac        TEXT,
    p_province_code  TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_updated_hmac TEXT;
    v_province     TEXT;
    v_election_status TEXT;
BEGIN
    -- Lock the singleton lifecycle row so closing voting cannot race this check-in.
    SELECT status
      INTO v_election_status
      FROM election_state
     WHERE id = 1
       FOR SHARE;

    IF v_election_status IS DISTINCT FROM 'open' THEN
        IF v_election_status = 'closed' THEN
            RETURN 'voting_closed';
        END IF;
        RETURN 'voting_not_open';
    END IF;

    -- Fast path: guarded atomic update when voter exists, matches province, and hasn't voted.
    UPDATE voter
       SET has_voted = TRUE
     WHERE id_hmac = p_id_hmac
       AND province_code = p_province_code
       AND has_voted = FALSE
    RETURNING id_hmac INTO v_updated_hmac;

    IF v_updated_hmac IS NOT NULL THEN
        RETURN 'success';
    END IF;

    -- Read-only classification on rejection; modifies no voter state.
    SELECT province_code
      INTO v_province
      FROM voter
     WHERE id_hmac = p_id_hmac;

    IF v_province IS NULL THEN
        RETURN 'not_registered';
    END IF;

    IF v_province <> p_province_code THEN
        RETURN 'wrong_province';
    END IF;

    RETURN 'already_voted';
END;
$$;

-- Read-only aggregate view for analytics and reconciliation.
-- Exposes NO voter HMACs or individual rows.
CREATE OR REPLACE VIEW v_registry_province_counts AS
SELECT
    p.code AS province_code,
    p.name AS province_name,
    COUNT(v.id_hmac)::INTEGER AS registered_count,
    COUNT(v.id_hmac) FILTER (WHERE v.has_voted)::INTEGER AS voters_marked
FROM province p
LEFT JOIN voter v ON v.province_code = p.code
GROUP BY p.code, p.name
ORDER BY p.code;

REVOKE ALL ON FUNCTION checkin_voter_atomic(TEXT, TEXT) FROM PUBLIC;
GRANT SELECT ON v_registry_province_counts TO dec_registry_analyst_ro;
