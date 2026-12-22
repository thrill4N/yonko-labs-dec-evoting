from __future__ import annotations

import csv
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from app.domain.exceptions import ImportConflictError, ValidationDomainError
from app.domain.interfaces import HmacProvider, VoterRegistryRepository
from app.domain.models import ProvinceCode, VoterId

MAX_CSV_BYTES = 256 * 1024
MAX_CSV_ROWS = 5_000


@dataclass
class SanitizedImportReport:
    """Sanitized voter-import summary containing ZERO raw IDs or HMAC values."""

    dry_run: bool
    input_rows: int = 0
    valid_rows: int = 0
    invalid_rows: int = 0
    duplicate_rows: int = 0
    leading_zero_rows: int = 0
    inserted_rows: int = 0
    already_present_rows: int = 0
    conflict_rows: int = 0
    province_distribution: dict[str, int] = field(default_factory=dict)
    issues: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, object]:
        return {
            "dryRun": self.dry_run,
            "inputRows": self.input_rows,
            "validRows": self.valid_rows,
            "invalidRows": self.invalid_rows,
            "duplicateRows": self.duplicate_rows,
            "leadingZeroRows": self.leading_zero_rows,
            "insertedRows": self.inserted_rows,
            "alreadyPresentRows": self.already_present_rows,
            "conflictRows": self.conflict_rows,
            "provinceDistribution": self.province_distribution,
            "issues": self.issues,
        }


class VoterImportService:
    """Validates and idempotently imports voter_data.csv into Project A only.

    Treats IDs strictly as text, preserves leading zeroes, detects duplicates and
    province conflicts, and never emits raw IDs or HMAC values in reports.
    """

    REQUIRED_COLUMNS = ("Id", "Province")

    def __init__(self, voter_repo: VoterRegistryRepository, hmac_provider: HmacProvider) -> None:
        self._voter_repo = voter_repo
        self._hmac_provider = hmac_provider

    def import_csv(self, csv_path: Path, dry_run: bool = True) -> SanitizedImportReport:
        if not csv_path.exists():
            raise ValidationDomainError(f"CSV file not found: {csv_path.name}")
        if not csv_path.is_file():
            raise ValidationDomainError("CSV input must be a regular file.")
        if csv_path.stat().st_size > MAX_CSV_BYTES:
            raise ValidationDomainError("CSV exceeds the 256 KB safety limit.")

        report = SanitizedImportReport(dry_run=dry_run)
        seen_in_file: dict[str, ProvinceCode] = {}
        prepared: list[tuple[str, ProvinceCode]] = []
        province_counter: Counter[str] = Counter()

        with csv_path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            headers = tuple(h.strip() for h in (reader.fieldnames or ()))
            if len(set(headers)) != len(headers):
                raise ValidationDomainError("CSV header contains duplicate columns.")
            for col in self.REQUIRED_COLUMNS:
                if col not in headers:
                    raise ValidationDomainError(f"Missing required CSV column: {col}")
            reader.fieldnames = list(headers)

            for row_num, row in enumerate(reader, start=2):
                report.input_rows += 1
                if report.input_rows > MAX_CSV_ROWS:
                    raise ValidationDomainError(
                        f"CSV exceeds the {MAX_CSV_ROWS}-row safety limit."
                    )
                if None in row or any(row.get(header) is None for header in headers):
                    report.invalid_rows += 1
                    if len(report.issues) < 25:
                        report.issues.append(f"Row {row_num}: invalid CSV column count")
                    continue
                raw_id = (row.get("Id") or "").strip()
                raw_province = (row.get("Province") or "").strip()

                try:
                    voter_id = VoterId(raw_id)
                    province = ProvinceCode.from_input(raw_province)
                except ValueError:
                    report.invalid_rows += 1
                    if len(report.issues) < 25:
                        report.issues.append(f"Row {row_num}: invalid ID or province value")
                    continue

                if voter_id.value.startswith("0"):
                    report.leading_zero_rows += 1

                # Hash immediately in memory so raw IDs are never retained in staged lists.
                id_hmac = self._hmac_provider.compute_voter_hmac(voter_id.value)

                if id_hmac in seen_in_file:
                    report.duplicate_rows += 1
                    if seen_in_file[id_hmac] != province:
                        report.conflict_rows += 1
                        if len(report.issues) < 25:
                            report.issues.append(
                                f"Row {row_num}: conflicting duplicate province in CSV"
                            )
                    elif len(report.issues) < 25:
                        report.issues.append(f"Row {row_num}: duplicate voter row skipped")
                    continue

                seen_in_file[id_hmac] = province
                prepared.append((id_hmac, province))
                province_counter[province.value] += 1
                report.valid_rows += 1

        report.province_distribution = dict(sorted(province_counter.items()))

        if report.invalid_rows > 0:
            raise ValidationDomainError(
                f"Import halted: {report.invalid_rows} invalid row(s) detected."
            )

        existing = self._voter_repo.fetch_existing_provinces([item[0] for item in prepared])
        to_insert: list[tuple[str, ProvinceCode]] = []

        for id_hmac, province in prepared:
            if id_hmac in existing:
                if existing[id_hmac] != province:
                    report.conflict_rows += 1
                    if len(report.issues) < 25:
                        report.issues.append("Existing voter has a different province assignment")
                else:
                    report.already_present_rows += 1
            else:
                to_insert.append((id_hmac, province))

        if report.conflict_rows > 0:
            raise ImportConflictError(
                f"Import halted: {report.conflict_rows} conflicting province assignment(s)."
            )

        if dry_run:
            report.inserted_rows = len(to_insert)
            return report

        report.inserted_rows = self._voter_repo.insert_voters_if_absent(to_insert)
        report.already_present_rows += len(to_insert) - report.inserted_rows
        return report
