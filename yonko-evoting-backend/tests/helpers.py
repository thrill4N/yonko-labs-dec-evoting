from __future__ import annotations

import httpx

ANALYST_ID = "AN4829K1"
ANALYST_PASSWORD = "demo-pass"
PIN = "1234"

# Demo voters from app/seed.py.
BALLOTIA_ZERO = "0000000000001"  # Ballotia, leading zero
LIBERIA_ZERO = "0000000000002"  # Liberia, leading zero
BALLOTIA = "9000000000021"  # Ballotia
UNREGISTERED = "1234567890123"


async def terminal(client: httpx.AsyncClient, province: str = "Ballotia") -> dict[str, str]:
    r = await client.post("/terminal/setup", json={"province": province, "pin": PIN})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['terminalToken']}"}


async def login(client: httpx.AsyncClient) -> None:
    r = await client.post("/analyst/login", json={"analystId": ANALYST_ID, "password": ANALYST_PASSWORD})
    assert r.status_code == 200, r.text


async def open_voting(client: httpx.AsyncClient) -> None:
    await login(client)
    r = await client.post("/election/open")
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "open"


async def checkin(client: httpx.AsyncClient, headers: dict[str, str], id_number: str) -> httpx.Response:
    return await client.post("/checkin", json={"idNumber": id_number}, headers=headers)


async def vote(client: httpx.AsyncClient, headers: dict[str, str], id_number: str, party: str) -> str:
    r = await checkin(client, headers, id_number)
    assert r.status_code == 200, r.text
    token = r.json()["ballotToken"]
    r = await client.post("/ballots", json={"ballotToken": token, "party": party}, headers=headers)
    assert r.status_code == 201, r.text
    return token
