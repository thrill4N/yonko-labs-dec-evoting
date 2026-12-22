from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from app.application.audit_service import AuditService
from app.application.voter_import_service import VoterImportService
from app.config.settings import Settings
from app.domain.models import ProvinceCode
from app.infrastructure.cryptography.hmac_service import HmacSha256Provider
from app.infrastructure.cryptography.password_hasher import Argon2PasswordHasher
from app.infrastructure.database.pools import DatabasePool
from app.infrastructure.repositories.project_a_repos import (
    PgAnalystRepository,
    PgAuditRepository,
    PgVoterRegistryRepository,
)
from app.infrastructure.repositories.project_b_repos import PgBallotBoxRepository


def _build_project_a_pool(settings: Settings) -> DatabasePool:
    pool = DatabasePool(
        name="project_a",
        conninfo=settings.project_a_database_url,
        min_size=1,
        max_size=2,
        statement_timeout_ms=settings.db_statement_timeout_ms,
    )
    pool.open()
    return pool


def _cmd_import_voters(args: argparse.Namespace) -> int:
    settings = Settings()  # type: ignore[call-arg]
    target_label = settings.project_a_target_label.strip()
    if not args.dry_run and (
        not target_label or args.confirm_target.strip() != target_label
    ):
        print(
            "Refusing to write: pass --confirm-target matching PROJECT_A_TARGET_LABEL.",
            file=sys.stderr,
        )
        return 2

    pool_a = _build_project_a_pool(settings)
    try:
        service = VoterImportService(
            voter_repo=PgVoterRegistryRepository(pool_a),
            hmac_provider=HmacSha256Provider(settings.voter_hmac_key),
        )
        report = service.import_csv(Path(args.file), dry_run=bool(args.dry_run))
        print(json.dumps(report.to_dict(), indent=2, sort_keys=True))
        return 0
    finally:
        pool_a.close()


def _cmd_seed_demo(args: argparse.Namespace) -> int:
    """Seeds synthetic 100 voters (20 starting with 0) and 10 analysts for local Docker demos."""
    settings = Settings()  # type: ignore[call-arg]
    if settings.app_env != "local" and not args.allow_non_local:
        print("seed-demo is restricted to APP_ENV=local.", file=sys.stderr)
        return 2

    pool_a = _build_project_a_pool(settings)
    try:
        voter_repo = PgVoterRegistryRepository(pool_a)
        analyst_repo = PgAnalystRepository(pool_a)
        hmac_provider = HmacSha256Provider(settings.voter_hmac_key)
        hasher = Argon2PasswordHasher()

        # Generate 100 clearly synthetic voters (25 per province, 20 starting with '0').
        records: list[tuple[str, ProvinceCode]] = []
        provinces = list(ProvinceCode)
        for i in range(100):
            province = provinces[i // 25]
            voter_id = f"090000000{i:04d}" if i < 20 else f"990000000{i:04d}"
            records.append((hmac_provider.compute_voter_hmac(voter_id), province))

        inserted = voter_repo.insert_voters_if_absent(records)

        demo_hash = hasher.hash(args.demo_analyst_password)
        for i in range(10):
            analyst_id = f"AN4829K{i}"
            analyst_repo.upsert_analyst(
                analyst_id=analyst_id,
                name="Demo",
                surname=f"Analyst {i}",
                password_hash=demo_hash,
            )

        print(
            json.dumps(
                {
                    "syntheticVotersInserted": inserted,
                    "syntheticAnalystsProvisioned": 10,
                    "targetLabel": settings.project_a_target_label,
                },
                indent=2,
            )
        )
        return 0
    finally:
        pool_a.close()


def _cmd_verify_audit(_args: argparse.Namespace) -> int:
    settings = Settings()  # type: ignore[call-arg]
    pool_a = _build_project_a_pool(settings)
    pool_b = DatabasePool(
        name="project_b",
        conninfo=settings.project_b_database_url,
        min_size=1,
        max_size=2,
        statement_timeout_ms=settings.db_statement_timeout_ms,
    )
    pool_b.open()
    try:
        audit_service = AuditService(
            audit_repo=PgAuditRepository(pool_a),
            voter_repo=PgVoterRegistryRepository(pool_a),
            ballot_repo=PgBallotBoxRepository(pool_b),
        )
        chain = audit_service.verify_chain(record_event=False)
        reconciliation = audit_service.reconcile()
        payload = {
            "chainIntact": chain.intact,
            "entriesChecked": chain.entries_checked,
            "brokenAt": chain.broken_at,
            "reconciliation": [
                {
                    "province": r.province.value,
                    "registered": r.registered,
                    "votersMarked": r.voters_marked,
                    "ballots": r.ballots,
                    "tallySum": r.tally_sum,
                    "consistent": r.is_consistent,
                }
                for r in reconciliation
            ],
        }
        print(json.dumps(payload, indent=2))
        all_ok = chain.intact and all(r.is_consistent for r in reconciliation)
        return 0 if all_ok else 1
    finally:
        pool_a.close()
        pool_b.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="command", required=True)

    imp = sub.add_parser("import-voters", help="Validate/import voter_data.csv into Project A")
    imp.add_argument("--file", required=True, help="Path to voter_data.csv")
    imp.add_argument("--dry-run", action="store_true", help="Validate without modifying Project A")
    imp.add_argument("--confirm-target", default="", help="Must match PROJECT_A_TARGET_LABEL")
    imp.set_defaults(func=_cmd_import_voters)

    seed = sub.add_parser("seed-demo", help="Seed synthetic local demo voters and analysts")
    seed.add_argument("--demo-analyst-password", default="demo-pass")
    seed.add_argument("--allow-non-local", action="store_true")
    seed.set_defaults(func=_cmd_seed_demo)

    ver = sub.add_parser("verify-audit", help="Verify audit chain and cross-DB reconciliation")
    ver.set_defaults(func=_cmd_verify_audit)

    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
