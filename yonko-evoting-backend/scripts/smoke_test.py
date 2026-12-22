"""Checks a running stack from start to finish: python scripts/smoke_test.py [API URL]

Signs in, opens voting, casts one vote, and checks it shows up in the live
results and the audit report. Use it on a fresh stack with demo data.
"""

import json
import sys
import threading
import time

import httpx

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000/api").rstrip("/")


def wait_for_api() -> None:
    for _ in range(60):
        try:
            if httpx.get(f"{BASE}/health", timeout=2).status_code == 200:
                return
        except httpx.HTTPError:
            pass
        time.sleep(1)
    sys.exit("API did not become healthy")


def main() -> None:
    wait_for_api()
    api = httpx.Client(base_url=BASE, timeout=10)

    r = api.post("/analyst/login", json={"analystId": "AN4829K1", "password": "demo-pass"})
    assert r.status_code == 200, r.text
    # The cookie is Secure, so over plain http we send it ourselves.
    cookie = {"Cookie": f"dec_analyst={r.cookies['dec_analyst']}"}

    totals: list[int] = []

    def listen() -> None:
        with httpx.stream("GET", f"{BASE}/results/stream", headers=cookie, timeout=30) as s:
            assert s.status_code == 200
            for line in s.iter_lines():
                if line.startswith("data:"):
                    data = json.loads(line[5:])
                    totals.append(sum(p["votesCast"] for p in data["provinces"]))
                    if totals[-1] >= 1:
                        return

    listener = threading.Thread(target=listen, daemon=True)
    listener.start()
    time.sleep(1)

    r = api.post("/election/open", headers=cookie)
    assert r.status_code == 200, r.text

    r = api.post("/terminal/setup", json={"province": "Votara", "pin": "1234"})
    assert r.status_code == 200, r.text
    terminal = {"Authorization": f"Bearer {r.json()['terminalToken']}"}

    r = api.post("/checkin", json={"idNumber": "0000000000003"}, headers=terminal)
    assert r.status_code == 200, r.text
    r = api.post("/ballots", json={"ballotToken": r.json()["ballotToken"], "party": "gold"}, headers=terminal)
    assert r.status_code == 201, r.text

    r = api.post("/checkin", json={"idNumber": "0000000000003"}, headers=terminal)
    assert r.json() == {"reason": "already_voted"}, r.text

    listener.join(10)
    assert totals and totals[-1] == 1, f"live results did not show the vote: {totals}"

    audit = api.get("/audit", headers=cookie).json()
    assert audit["chain"]["intact"], audit["chain"]
    votara = next(x for x in audit["reconciliation"] if x["province"] == "Votara")
    assert votara == {"province": "Votara", "votersMarked": 1, "ballots": 1, "tallySum": 1}, votara

    print("Smoke test passed: login, open voting, check-in, vote, live results, audit.")


if __name__ == "__main__":
    main()
