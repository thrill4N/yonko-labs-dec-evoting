"""Load voters, analysts and terminals.

    python -m app.seed --demo                                   # demo data
    python -m app.seed --voters voters.csv --analysts analysts.csv
    python -m app.seed --demo --reset --yes                     # delete all votes and start again

Voter IDs and passwords are hashed before they are saved. Never commit the real data.

CSV columns:
  voters:   id number, province
  analysts: analyst id, name, surname, password
"""

from __future__ import annotations

import argparse
import csv
import os
import sys
from pathlib import Path

import psycopg

from .config import get_settings
from .crypto import hash_secret, hash_voter_id
from .schemas import PROVINCES

DEMO_ANALYST_PASSWORD = "demo-pass"
DEMO_TERMINAL_PIN = "1234"


def demo_voters() -> list[tuple[str, str]]:
    """100 voters, 25 per province. The first 20 IDs start with 0."""
    voters = []
    for n in range(1, 101):
        id_number = f"{n:013d}" if n <= 20 else f"{9_000_000_000_000 + n}"
        voters.append((id_number, PROVINCES[(n - 1) % 4]))
    return voters


def demo_analysts() -> list[tuple[str, str, str, str]]:
    analysts = [("AN4829K1", "Demo", "Analyst", DEMO_ANALYST_PASSWORD)]
    analysts += [(f"AN{n:06d}", "Demo", f"Analyst {n}", DEMO_ANALYST_PASSWORD) for n in range(2, 11)]
    return analysts


def _column(header: list[str], *keywords: str) -> int:
    norm = [h.strip().lower().replace("_", " ") for h in header]
    for kw in keywords:
        for i, h in enumerate(norm):
            if kw in h:
                return i
    raise SystemExit(f"CSV header {header} has no column like {keywords}")


def _read_csv(path: Path) -> tuple[list[str], list[list[str]]]:
    with path.open(newline="", encoding="utf-8-sig") as f:
        rows = [r for r in csv.reader(f) if any(c.strip() for c in r)]
    return rows[0], rows[1:]


def csv_voters(path: Path, pad: bool) -> list[tuple[str, str]]:
    header, rows = _read_csv(path)
    id_col = _column(header, "id number", "identification", "id")
    prov_col = _column(header, "province")
    voters = []
    for r in rows:
        id_number, province = r[id_col].strip(), r[prov_col].strip().title()
        if pad and id_number.isdigit():
            id_number = id_number.zfill(13)
        if not (len(id_number) == 13 and id_number.isdigit()):
            raise SystemExit(
                f"Bad ID number {id_number!r} (row {rows.index(r) + 2}). IDs must be 13 digits as text; "
                "if a spreadsheet dropped leading zeros, re-run with --pad-ids."
            )
        if province not in PROVINCES:
            raise SystemExit(f"Unknown province {province!r}; expected one of {PROVINCES}")
        voters.append((id_number, province))
    return voters


def csv_analysts(path: Path) -> list[tuple[str, str, str, str]]:
    header, rows = _read_csv(path)
    cols = (_column(header, "analyst id", "id"), _column(header, "surname", "last"),
            _column(header, "password"))
    name_col = next(i for i, h in enumerate(header) if "name" in h.lower() and i != cols[1])
    analysts = []
    for r in rows:
        analyst_id = r[cols[0]].strip().upper()
        if not (len(analyst_id) == 8 and analyst_id.isalnum()):
            raise SystemExit(f"Bad analyst ID {analyst_id!r}: expected 8 letters or digits")
        analysts.append((analyst_id, r[name_col].strip(), r[cols[1]].strip(), r[cols[2]]))
    return analysts


def reset(registry_url: str, ballot_url: str) -> None:
    """Delete all votes, ballots and audit entries, and set voting back to not open."""
    with psycopg.connect(registry_url) as conn:
        # TRUNCATE gets past the "no delete" rules. Only used for demos, never by the API.
        conn.execute("TRUNCATE voter, audit_log")
        conn.execute("DELETE FROM election_state")
        conn.execute("INSERT INTO election_state (id) VALUES (1)")
        conn.execute("UPDATE analyst SET failed_attempts = 0, locked_until = NULL")
    with psycopg.connect(ballot_url) as conn:
        conn.execute("TRUNCATE ballot")
        conn.execute("DELETE FROM tally")
        conn.execute(
            "INSERT INTO tally (province_code, party_code) "
            "SELECT p.code, pa.code FROM province p CROSS JOIN party pa"
        )


def load(
    registry_url: str,
    voters: list[tuple[str, str]],
    analysts: list[tuple[str, str, str, str]],
    terminal_pin: str | None,
) -> None:
    with psycopg.connect(registry_url) as conn:
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO voter (id_hmac, province_code) VALUES (%s, %s) ON CONFLICT (id_hmac) DO NOTHING",
                [(hash_voter_id(i), p) for i, p in voters],
            )
            print(f"voters: {len(voters)} loaded (hashed)")

            for analyst_id, name, surname, password in analysts:
                cur.execute(
                    """
                    INSERT INTO analyst (analyst_id, name, surname, password_hash)
                    VALUES (%s, %s, %s, %s)
                    ON CONFLICT (analyst_id) DO UPDATE
                      SET name = EXCLUDED.name, surname = EXCLUDED.surname,
                          password_hash = EXCLUDED.password_hash,
                          failed_attempts = 0, locked_until = NULL
                    """,
                    (analyst_id, name, surname, hash_secret(password)),
                )
            print(f"analysts: {len(analysts)} loaded (Argon2id)")

            if terminal_pin:
                for province in PROVINCES:
                    cur.execute(
                        """
                        INSERT INTO terminal (terminal_id, province_code, credential_hash)
                        VALUES (%s, %s, %s)
                        ON CONFLICT (terminal_id) DO UPDATE SET credential_hash = EXCLUDED.credential_hash
                        """,
                        (f"T-{province.upper()}-01", province, hash_secret(terminal_pin)),
                    )
                print("terminals: one per province (PIN Argon2id-hashed)")


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--demo", action="store_true", help="load demo voters, analysts and terminals")
    ap.add_argument("--voters", type=Path, help="voters CSV")
    ap.add_argument("--analysts", type=Path, help="analysts CSV")
    ap.add_argument("--pad-ids", action="store_true", help="add missing leading zeros to IDs")
    ap.add_argument("--terminal-pin", default=os.environ.get("TERMINAL_PIN"),
                    help="PIN for all terminals (default: $TERMINAL_PIN; demo: 1234)")
    ap.add_argument("--reset", action="store_true", help="delete votes, ballots and audit log first")
    ap.add_argument("--yes", action="store_true", help="confirm --reset")
    ap.add_argument("--only-if-empty", action="store_true", help="do nothing if voters are already loaded")
    args = ap.parse_args(argv)

    if not (args.demo or args.voters or args.analysts):
        ap.error("give --demo, or --voters and/or --analysts")
    if args.reset and not args.yes:
        ap.error("--reset deletes every vote; add --yes to confirm")

    settings = get_settings()
    if args.only_if_empty and not args.reset:
        with psycopg.connect(settings.registry_database_url) as conn:
            if conn.execute("SELECT EXISTS (SELECT 1 FROM voter)").fetchone()[0]:
                print("seed: voters already loaded, nothing to do")
                return
    voters = demo_voters() if args.demo else []
    analysts = demo_analysts() if args.demo else []
    if args.voters:
        voters = csv_voters(args.voters, args.pad_ids)
    if args.analysts:
        analysts = csv_analysts(args.analysts)
    pin = args.terminal_pin or (DEMO_TERMINAL_PIN if args.demo else None)

    if args.reset:
        reset(settings.registry_database_url, settings.ballot_database_url)
        print("reset: votes, ballots, tallies, audit log and election switch cleared")
    load(settings.registry_database_url, voters, analysts, pin)


if __name__ == "__main__":
    sys.exit(main())
