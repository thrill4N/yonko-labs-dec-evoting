from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

from app.application.audit_chain import GENESIS_PREV_HASH, coarsen_utc_timestamp, compute_audit_hash
from app.domain.interfaces import AuditRepository, BallotBoxRepository, VoterRegistryRepository
from app.domain.models import (
    AuditLogEntry,
    ChainVerificationResult,
    ProvinceCode,
    ReconciliationRow,
)


@dataclass(frozen=True, slots=True)
class AuditReportSnapshot:
    chain: ChainVerificationResult
    reconciliation: list[ReconciliationRow]
    events: list[AuditLogEntry]


class AuditService:
    """Verifies the Project A hash chain and runs aggregate-only reconciliation."""

    def __init__(
        self,
        audit_repo: AuditRepository,
        voter_repo: VoterRegistryRepository,
        ballot_repo: BallotBoxRepository,
    ) -> None:
        self._audit_repo = audit_repo
        self._voter_repo = voter_repo
        self._ballot_repo = ballot_repo

    def verify_chain(self, record_event: bool = False) -> ChainVerificationResult:
        entries = self._audit_repo.list_all()
        expected_prev = GENESIS_PREV_HASH

        for entry in entries:
            if entry.prev_hash != expected_prev:
                return ChainVerificationResult(
                    intact=False,
                    entries_checked=len(entries),
                    checked_at=datetime.now(timezone.utc),
                    broken_at=entry.seq,
                )
            recomputed = compute_audit_hash(entry.prev_hash, entry.event_type, entry.detail)
            if entry.entry_hash != recomputed:
                return ChainVerificationResult(
                    intact=False,
                    entries_checked=len(entries),
                    checked_at=datetime.now(timezone.utc),
                    broken_at=entry.seq,
                )
            expected_prev = entry.entry_hash

        checked_at = datetime.now(timezone.utc)
        if record_event:
            self._audit_repo.append_event(
                "chain_verified",
                {
                    "message": "Audit chain verified by analyst",
                    "entriesChecked": len(entries),
                    "time": coarsen_utc_timestamp(checked_at),
                },
            )
        return ChainVerificationResult(
            intact=True,
            entries_checked=len(entries),
            checked_at=checked_at,
        )

    def reconcile(self) -> list[ReconciliationRow]:
        """Compare aggregate counts between Project A and Project B (no row linkage)."""
        voter_counts = {row.province: row for row in self._voter_repo.get_province_counts()}
        ballot_counts = {row.province: row for row in self._ballot_repo.get_reconciliation_counts()}

        rows: list[ReconciliationRow] = []
        for code in ProvinceCode:
            vc = voter_counts.get(code)
            bc = ballot_counts.get(code)
            rows.append(
                ReconciliationRow(
                    province=code,
                    registered=vc.registered if vc else 0,
                    voters_marked=vc.voters_marked if vc else 0,
                    ballots=bc.ballots if bc else 0,
                    tally_sum=bc.tally_sum if bc else 0,
                )
            )
        return rows

    def build_report(self, verify_and_log: bool = False) -> AuditReportSnapshot:
        chain = self.verify_chain(record_event=verify_and_log)
        reconciliation = self.reconcile()
        events = self._audit_repo.list_recent(limit=40)
        return AuditReportSnapshot(chain=chain, reconciliation=reconciliation, events=events)
