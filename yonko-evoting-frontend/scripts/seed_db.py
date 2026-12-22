"""
Writes the SQL that loads the registry (Supabase Project A), the same way as
yonko-evoting-backend/app/seed.py: ID numbers are HMAC-SHA256 hashed with
ID_HMAC_KEY, analyst passwords and the official PIN are Argon2id hashed, and
one terminal is created per province. Plain values never reach the database
or the repository.

    ID_HMAC_KEY=... python scripts/seed_db.py hackathon_Data.xlsx --terminal-pin <PIN> > seed.sql

Run seed.sql in Project A's SQL editor, then delete it.
Needs: pip install openpyxl argon2-cffi
"""
import argparse
import hashlib
import hmac
import os
import sys

import openpyxl
from argon2 import PasswordHasher

CODES = {"Ballotia": "BAL", "Liberia": "LIB", "Votara": "VOT", "Franchisia": "FRA"}

parser = argparse.ArgumentParser()
parser.add_argument("workbook")
parser.add_argument("--terminal-pin", required=True)
args = parser.parse_args()
key = os.environ.get("ID_HMAC_KEY", "")
if len(key) < 32:
    sys.exit("Set ID_HMAC_KEY (at least 32 characters) to the same value the backend uses.")

wb = openpyxl.load_workbook(args.workbook, read_only=True)
ph = PasswordHasher()
q = lambda s: "'" + str(s).replace("'", "''") + "'"
voters, analysts = [], []
for row in list(wb["Voter Data"].iter_rows(values_only=True))[1:]:
    if row and row[0]:
        id_number = str(row[0]).strip()  # text, so leading zeros stay
        digest = hmac.new(key.encode("utf-8"), id_number.encode("ascii"), hashlib.sha256).hexdigest()
        voters.append(f"({q(digest)},{q(CODES[str(row[1]).strip()])})")
for row in list(wb["Analyst Data"].iter_rows(values_only=True))[1:]:
    if row and row[2]:
        name, surname, analyst_id, password = (str(v).strip() for v in row[:4])
        analysts.append(f"({q(analyst_id.upper())},{q(name)},{q(surname)},{q(ph.hash(password))})")
terminals = [f"({q('T-' + code + '-1')},{q(code)},{q(ph.hash(args.terminal_pin))})" for code in CODES.values()]

print("begin;")
print("insert into voter (id_hmac, province_code) values\n" + ",\n".join(voters) + "\non conflict (id_hmac) do nothing;")
print("insert into analyst (analyst_id, name, surname, password_hash) values\n" + ",\n".join(analysts) + "\non conflict (analyst_id) do nothing;")
print("insert into terminal (terminal_id, province_code, credential_hash) values\n" + ",\n".join(terminals)
      + "\non conflict (terminal_id) do update set credential_hash = excluded.credential_hash;")
print("commit;")
