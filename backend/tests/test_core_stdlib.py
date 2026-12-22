from __future__ import annotations

import base64
import concurrent.futures
import csv
import hashlib
import json
import logging
import tempfile
import unittest
from pathlib import Path

from app.application.analyst_auth_service import AnalystAuthService
from app.application.analytics_service import AnalyticsService
from app.application.audit_chain import GENESIS_PREV_HASH, compute_audit_hash
from app.application.audit_service import AuditService
from app.application.ballot_service import BallotService
from app.application.election_service import ElectionService
from app.application.terminal_service import TerminalService
from app.application.voter_checkin_service import VoterCheckInService
from app.application.voter_import_service import VoterImportService
from app.config.logging_config import SanitizedJsonFormatter
from app.domain.exceptions import (
    BallotProvinceMismatchError,
    ExpiredBallotTokenError,
    ImportConflictError,
    InvalidBallotTokenError,
    InvalidElectionTransitionError,
    InvalidPinError,
    TerminalUnauthorizedError,
    ValidationDomainError,
)
from app.domain.models import (
    AnalystId,
    AuditLogEntry,
    BallotCastStatus,
    CheckInStatus,
    ElectionStatus,
    PartyCode,
    ProvinceCode,
    VoterId,
)
from app.infrastructure.cryptography.ballot_token_service import (
    SignedBallotTokenProvider,
    SignedTerminalTokenProvider,
)
from app.infrastructure.cryptography.hmac_service import HmacSha256Provider
from tests.fakes import (
    FakeEventPublisher,
    FakePasswordHasher,
    FakeRateLimiter,
    InMemoryAnalystRepo,
    InMemoryAuditRepo,
    InMemoryBallotBoxRepo,
    InMemoryElectionStateRepo,
    InMemorySessionRepo,
    InMemoryTerminalRepo,
    InMemoryVoterRegistryRepo,
)

HMAC_KEY = "a" * 64
BALLOT_KEY = "b" * 64
TERMINAL_KEY = "c" * 64


class DomainAndCryptoTests(unittest.TestCase):
    def test_voter_id_preserves_leading_zero_and_redacts_repr(self) -> None:
        vid = VoterId("0012345678901")
        self.assertEqual(vid.value, "0012345678901")
        self.assertNotIn("0012345678901", repr(vid))
        self.assertNotIn("0012345678901", str(vid))

    def test_voter_id_rejects_short_or_alpha_values(self) -> None:
        for bad in ("12345", "123456789012a", "12345678901234", ""):
            with self.assertRaises(ValueError):
                VoterId(bad)

    def test_province_alias_mapping(self) -> None:
        self.assertEqual(ProvinceCode.from_input("  ballotia "), ProvinceCode.BAL)
        self.assertEqual(ProvinceCode.from_input("LIB"), ProvinceCode.LIB)
        with self.assertRaises(ValueError):
            ProvinceCode.from_input("Atlantis")

    def test_analyst_id_accepts_alphanumeric_and_uppercases(self) -> None:
        self.assertEqual(AnalystId("an4829k1").value, "AN4829K1")
        with self.assertRaises(ValueError):
            AnalystId("SHORT")

    def test_hmac_provider_is_deterministic_and_keyed(self) -> None:
        p1 = HmacSha256Provider(HMAC_KEY)
        p2 = HmacSha256Provider("z" * 64)
        digest_a = p1.compute_voter_hmac("0123456789012")
        digest_b = p1.compute_voter_hmac("0123456789012")
        digest_other_key = p2.compute_voter_hmac("0123456789012")
        self.assertEqual(digest_a, digest_b)
        self.assertEqual(len(digest_a), 64)
        self.assertNotEqual(digest_a, digest_other_key)

    def test_ballot_token_contains_no_identity_and_rejects_tampering(self) -> None:
        provider = SignedBallotTokenProvider(BALLOT_KEY, ttl_seconds=60)
        issued = provider.issue(ProvinceCode.BAL)
        raw_payload = issued.token.split(".")[0]
        padded = raw_payload + "=" * (-len(raw_payload) % 4)
        decoded = json.loads(base64.urlsafe_b64decode(padded))
        self.assertEqual(set(decoded.keys()), {"typ", "nonce", "province", "iat", "exp"})

        claims = provider.verify(issued.token)
        self.assertEqual(claims.province, ProvinceCode.BAL)

        # Tampering fails signature verification.
        tampered = issued.token[:-2] + ("AA" if not issued.token.endswith("AA") else "BB")
        with self.assertRaises(InvalidBallotTokenError):
            provider.verify(tampered)

        # Wrong-purpose token (terminal token passed as ballot token) is rejected.
        terminal_token = SignedTerminalTokenProvider(BALLOT_KEY).issue("T-1", ProvinceCode.BAL)
        with self.assertRaises(InvalidBallotTokenError):
            provider.verify(terminal_token.token)

    def test_expired_ballot_token_is_rejected(self) -> None:
        from unittest.mock import patch

        provider = SignedBallotTokenProvider(BALLOT_KEY, ttl_seconds=60)
        issued = provider.issue(ProvinceCode.VOT)
        with patch("app.infrastructure.cryptography.ballot_token_service.time.time") as mock_time:
            mock_time.return_value = issued.expires_at.timestamp() + 10
            with self.assertRaises(ExpiredBallotTokenError):
                provider.verify(issued.token)

    def test_audit_genesis_hash_matches_sql_seed_formula(self) -> None:
        expected = hashlib.sha256(
            (
                f"{GENESIS_PREV_HASH}|genesis|"
                '{"message":"Audit chain initialized","version":1}|1'
            ).encode()
        ).hexdigest()
        actual = compute_audit_hash(
            GENESIS_PREV_HASH,
            "genesis",
            {"version": 1, "message": "Audit chain initialized"},
        )
        self.assertEqual(actual, expected)

    def test_log_formatter_redacts_sensitive_fields(self) -> None:
        record = logging.LogRecord(
            name="dec.test",
            level=logging.INFO,
            pathname=__file__,
            lineno=1,
            msg="request",
            args=(),
            exc_info=None,
        )
        record.fields = {  # type: ignore[attr-defined]
            "idNumber": "0123456789012",
            "ballotToken": "secret-token",
            "party": "gold",
            "province": "BAL",
        }
        rendered = SanitizedJsonFormatter().format(record)
        self.assertNotIn("0123456789012", rendered)
        self.assertNotIn("secret-token", rendered)
        self.assertNotIn("gold", rendered)
        self.assertIn("BAL", rendered)


class WorkflowAndConcurrencyTests(unittest.TestCase):
    def setUp(self) -> None:
        self.voter_repo = InMemoryVoterRegistryRepo()
        self.terminal_repo = InMemoryTerminalRepo()
        self.election_repo = InMemoryElectionStateRepo()
        self.analyst_repo = InMemoryAnalystRepo()
        self.session_repo = InMemorySessionRepo()
        self.audit_repo = InMemoryAuditRepo()
        self.ballot_repo = InMemoryBallotBoxRepo()
        self.hmac = HmacSha256Provider(HMAC_KEY)
        self.ballot_tokens = SignedBallotTokenProvider(BALLOT_KEY, ttl_seconds=300)
        self.terminal_tokens = SignedTerminalTokenProvider(TERMINAL_KEY, ttl_seconds=3600)
        self.hasher = FakePasswordHasher()
        self.publisher = FakeEventPublisher()
        self.rate_limiter = FakeRateLimiter()

        self.terminal_service = TerminalService(
            self.terminal_repo,
            self.audit_repo,
            self.hasher,
            self.terminal_tokens,
            self.rate_limiter,
            official_pin_hash=self.hasher.hash("1234"),
        )
        self.checkin_service = VoterCheckInService(
            self.voter_repo,
            self.terminal_repo,
            self.election_repo,
            self.audit_repo,
            self.hmac,
            self.ballot_tokens,
            self.rate_limiter,
        )
        self.ballot_service = BallotService(
            self.ballot_repo,
            self.audit_repo,
            self.ballot_tokens,
            self.publisher,
        )
        self.election_service = ElectionService(self.election_repo, self.audit_repo)
        self.auth_service = AnalystAuthService(
            self.analyst_repo,
            self.session_repo,
            self.audit_repo,
            self.hasher,
            self.rate_limiter,
        )
        self.analytics_service = AnalyticsService(self.voter_repo, self.ballot_repo)
        self.audit_service = AuditService(self.audit_repo, self.voter_repo, self.ballot_repo)

    def _setup_terminal(self, province: ProvinceCode) -> object:
        issued = self.terminal_service.setup_terminal(province, "1234", "127.0.0.1")
        return self.terminal_tokens.verify(issued.token)

    def test_terminal_rejects_wrong_pin_and_audits_valid_setup(self) -> None:
        with self.assertRaises(InvalidPinError):
            self.terminal_service.setup_terminal(ProvinceCode.BAL, "9999", "127.0.0.1")
        self.assertEqual(len(self.audit_repo.entries), 0)

        self._setup_terminal(ProvinceCode.BAL)
        self.assertEqual(len(self.audit_repo.entries), 1)
        self.assertEqual(self.audit_repo.entries[0].event_type, "terminal_setup")
        self.assertNotIn("1234", json.dumps(self.audit_repo.entries[0].detail))

    def test_20_concurrent_checkins_allow_exactly_one_success(self) -> None:
        self.election_service.open_election()
        voter_id = "0123456789012"
        self.voter_repo.insert_voters_if_absent(
            [(self.hmac.compute_voter_hmac(voter_id), ProvinceCode.BAL)]
        )
        terminal = self._setup_terminal(ProvinceCode.BAL)

        def attempt(_idx: int) -> CheckInStatus:
            return self.checkin_service.check_in(terminal, voter_id, "127.0.0.1").status  # type: ignore[arg-type]

        with concurrent.futures.ThreadPoolExecutor(max_workers=20) as executor:
            outcomes = list(executor.map(attempt, range(20)))

        self.assertEqual(outcomes.count(CheckInStatus.SUCCESS), 1)
        self.assertEqual(outcomes.count(CheckInStatus.ALREADY_VOTED), 19)

    def test_wrong_province_and_unregistered_are_rejected_without_marking(self) -> None:
        self.election_service.open_election()
        voter_id = "0987654321098"
        self.voter_repo.insert_voters_if_absent(
            [(self.hmac.compute_voter_hmac(voter_id), ProvinceCode.LIB)]
        )
        terminal = self._setup_terminal(ProvinceCode.BAL)

        wrong = self.checkin_service.check_in(terminal, voter_id, "127.0.0.1")  # type: ignore[arg-type]
        self.assertEqual(wrong.status, CheckInStatus.WRONG_PROVINCE)

        missing = self.checkin_service.check_in(terminal, "0000000000000", "127.0.0.1")  # type: ignore[arg-type]
        self.assertEqual(missing.status, CheckInStatus.NOT_REGISTERED)

        # Ensure audit log contains zero raw IDs or HMACs.
        serialized = json.dumps([e.detail for e in self.audit_repo.entries])
        self.assertNotIn(voter_id, serialized)
        self.assertNotIn(self.hmac.compute_voter_hmac(voter_id), serialized)

    def test_ballot_replay_is_idempotent_and_tally_increments_once(self) -> None:
        self.election_service.open_election()
        voter_id = "0111222333444"
        self.voter_repo.insert_voters_if_absent(
            [(self.hmac.compute_voter_hmac(voter_id), ProvinceCode.FRA)]
        )
        terminal = self._setup_terminal(ProvinceCode.FRA)
        checked = self.checkin_service.check_in(terminal, voter_id, "127.0.0.1")  # type: ignore[arg-type]
        assert checked.issued_token is not None

        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
            statuses = list(
                executor.map(
                    lambda _: self.ballot_service.cast_ballot(
                        checked.issued_token.token,  # type: ignore[union-attr]
                        PartyCode.GREEN,
                        terminal,  # type: ignore[arg-type]
                    ),
                    range(8),
                )
            )

        self.assertEqual(statuses.count(BallotCastStatus.RECORDED), 1)
        self.assertEqual(statuses.count(BallotCastStatus.ALREADY_RECORDED), 7)
        self.assertEqual(self.publisher.notifications, 1)

        snap = self.analytics_service.get_results()
        fra = next(p for p in snap.provinces if p.province == ProvinceCode.FRA)
        self.assertEqual(fra.votes_cast, 1)
        green = next(x for x in fra.parties if x.party == PartyCode.GREEN)
        self.assertEqual(green.votes, 1)

    def test_ballot_token_cannot_be_cast_at_another_province_terminal(self) -> None:
        issued = self.ballot_tokens.issue(ProvinceCode.LIB)
        terminal = self._setup_terminal(ProvinceCode.BAL)

        with self.assertRaises(BallotProvinceMismatchError):
            self.ballot_service.cast_ballot(issued.token, PartyCode.RED, terminal)  # type: ignore[arg-type]

        self.assertEqual(self.ballot_repo._ballots, [])
        self.assertEqual(self.publisher.notifications, 0)

    def test_analyst_five_failed_logins_lock_account(self) -> None:
        self.analyst_repo.upsert_analyst(
            "AN4829K1", "Demo", "Analyst", self.hasher.hash("demo-pass")
        )
        for attempt in range(4):
            res = self.auth_service.login("AN4829K1", "wrong", "127.0.0.1")
            self.assertFalse(res.ok)
            self.assertFalse(res.locked)
            self.assertEqual(res.attempts_left, 4 - attempt)

        locked = self.auth_service.login("AN4829K1", "wrong", "127.0.0.1")
        self.assertTrue(locked.locked)

        # Even with the right password, a locked account must be refused.
        blocked = self.auth_service.login("AN4829K1", "demo-pass", "127.0.0.1")
        self.assertFalse(blocked.ok)
        self.assertTrue(blocked.locked)

    def test_audit_chain_detects_tampering_and_reconciliation_catches_drift(self) -> None:
        self.election_service.open_election()
        voter_id = "0222333444555"
        self.voter_repo.insert_voters_if_absent(
            [(self.hmac.compute_voter_hmac(voter_id), ProvinceCode.VOT)]
        )
        terminal = self._setup_terminal(ProvinceCode.VOT)
        checked = self.checkin_service.check_in(terminal, voter_id, "127.0.0.1")  # type: ignore[arg-type]
        assert checked.issued_token is not None
        self.ballot_service.cast_ballot(
            checked.issued_token.token, PartyCode.BLUE, terminal  # type: ignore[arg-type]
        )
        self.ballot_service.report_lost_token(terminal)  # type: ignore[arg-type]

        ok_check = self.audit_service.verify_chain(record_event=True)
        self.assertTrue(ok_check.intact)
        self.assertTrue(all(r.is_consistent for r in self.audit_service.reconcile()))

        # Inject tally drift and verify reconciliation flags it.
        self.ballot_repo.inject_discrepancy(ProvinceCode.VOT, PartyCode.BLUE, 1)
        vot_row = next(r for r in self.audit_service.reconcile() if r.province == ProvinceCode.VOT)
        self.assertFalse(vot_row.is_consistent)
        self.assertEqual(vot_row.discrepancy_category, "ballot_tally_mismatch")

        # Tamper with an audit entry and verify chain detection fails immediately.
        first = self.audit_repo.entries[0]
        self.audit_repo.entries[0] = AuditLogEntry(
            seq=first.seq,
            event_type=first.event_type,
            detail={"message": "TAMPERED"},
            prev_hash=first.prev_hash,
            entry_hash=first.entry_hash,
            created_at=first.created_at,
        )
        tampered = self.audit_service.verify_chain()
        self.assertFalse(tampered.intact)
        self.assertEqual(tampered.broken_at, 1)

    def test_election_lifecycle_enforces_checkin_but_honors_issued_ballot_tokens(self) -> None:
        voter_id = "0333444555666"
        self.voter_repo.insert_voters_if_absent(
            [(self.hmac.compute_voter_hmac(voter_id), ProvinceCode.BAL)]
        )
        terminal = self._setup_terminal(ProvinceCode.BAL)

        # Cannot close before opening, and check-in fails cleanly while not_open.
        with self.assertRaises(InvalidElectionTransitionError):
            self.election_service.close_election()
        early = self.checkin_service.check_in(terminal, voter_id, "127.0.0.1")  # type: ignore[arg-type]
        self.assertEqual(early.status, CheckInStatus.VOTING_NOT_OPEN)

        # Open voting -> check-in issues a valid ballot token.
        opened = self.election_service.open_election()
        self.assertEqual(opened.status, ElectionStatus.OPEN)
        with self.assertRaises(InvalidElectionTransitionError):
            self.election_service.open_election()

        checked = self.checkin_service.check_in(terminal, voter_id, "127.0.0.1")  # type: ignore[arg-type]
        assert checked.issued_token is not None

        # Close voting -> cannot reopen, new check-ins refused, but pre-close token still casts.
        closed = self.election_service.close_election()
        self.assertEqual(closed.status, ElectionStatus.CLOSED)
        with self.assertRaises(InvalidElectionTransitionError):
            self.election_service.open_election()
        with self.assertRaises(InvalidElectionTransitionError):
            self.election_service.close_election()

        late = self.checkin_service.check_in(terminal, "0444555666777", "127.0.0.1")  # type: ignore[arg-type]
        self.assertEqual(late.status, CheckInStatus.VOTING_CLOSED)

        cast_status = self.ballot_service.cast_ballot(
            checked.issued_token.token, PartyCode.GOLD, terminal  # type: ignore[arg-type]
        )
        self.assertEqual(cast_status, BallotCastStatus.RECORDED)

        event_types = [e.event_type for e in self.audit_repo.entries]
        self.assertIn("election_opened", event_types)
        self.assertIn("election_closed", event_types)

    def test_unknown_terminal_cannot_check_in(self) -> None:
        token = self.terminal_tokens.issue("UNKNOWN-T", ProvinceCode.BAL)
        claims = self.terminal_tokens.verify(token.token)
        with self.assertRaises(TerminalUnauthorizedError):
            self.checkin_service.check_in(claims, "0123456789012", "127.0.0.1")

    def test_csv_importer_dry_run_idempotency_and_conflict_refusal(self) -> None:
        importer = VoterImportService(self.voter_repo, self.hmac)
        provinces = ["Ballotia", "Liberia", "Votara", "Franchisia"]

        with tempfile.TemporaryDirectory() as tmp:
            csv_path = Path(tmp) / "synthetic_voters.csv"
            with csv_path.open("w", encoding="utf-8", newline="") as f:
                writer = csv.writer(f)
                writer.writerow(["Id", "Province"])
                for i in range(100):
                    vid = f"090000000{i:04d}" if i < 20 else f"990000000{i:04d}"
                    writer.writerow([vid, provinces[i // 25]])

            dry = importer.import_csv(csv_path, dry_run=True)
            self.assertEqual(dry.input_rows, 100)
            self.assertEqual(dry.valid_rows, 100)
            self.assertEqual(dry.leading_zero_rows, 20)
            self.assertEqual(dry.inserted_rows, 100)
            self.assertEqual(
                dry.province_distribution,
                {"BAL": 25, "FRA": 25, "LIB": 25, "VOT": 25},
            )
            self.assertNotIn("0900000000000", json.dumps(dry.to_dict()))

            # Dry run must leave Project A untouched.
            self.assertEqual(sum(c.registered for c in self.voter_repo.get_province_counts()), 0)

            real = importer.import_csv(csv_path, dry_run=False)
            self.assertEqual(real.inserted_rows, 100)

            # Second run must be idempotent (0 inserted, 100 already present).
            rerun = importer.import_csv(csv_path, dry_run=False)
            self.assertEqual(rerun.inserted_rows, 0)
            self.assertEqual(rerun.already_present_rows, 100)

            # Changing an existing voter's province must fail loudly.
            conflict_path = Path(tmp) / "conflict.csv"
            with conflict_path.open("w", encoding="utf-8", newline="") as f:
                writer = csv.writer(f)
                writer.writerow(["Id", "Province"])
                writer.writerow(["0900000000000", "Liberia"])
            with self.assertRaises(ImportConflictError):
                importer.import_csv(conflict_path, dry_run=False)

            # Invalid ID length must fail closed.
            bad_path = Path(tmp) / "invalid.csv"
            with bad_path.open("w", encoding="utf-8", newline="") as f:
                writer = csv.writer(f)
                writer.writerow(["Id", "Province"])
                writer.writerow(["12345", "Ballotia"])
            with self.assertRaises(ValidationDomainError):
                importer.import_csv(bad_path, dry_run=True)

            normalized_path = Path(tmp) / "normalized_headers.csv"
            normalized_path.write_text(
                " Id , Province \n0123456789012, Ballotia\n",
                encoding="utf-8",
            )
            normalized = importer.import_csv(normalized_path, dry_run=True)
            self.assertEqual(normalized.valid_rows, 1)

            malformed_path = Path(tmp) / "malformed_width.csv"
            malformed_path.write_text(
                "Id,Province\n0123456789012,Ballotia,unexpected\n",
                encoding="utf-8",
            )
            with self.assertRaises(ValidationDomainError):
                importer.import_csv(malformed_path, dry_run=True)

            duplicate_header_path = Path(tmp) / "duplicate_headers.csv"
            duplicate_header_path.write_text(
                "Id, Id ,Province\n0123456789012,0123456789012,Ballotia\n",
                encoding="utf-8",
            )
            with self.assertRaises(ValidationDomainError):
                importer.import_csv(duplicate_header_path, dry_run=True)


if __name__ == "__main__":
    unittest.main()
