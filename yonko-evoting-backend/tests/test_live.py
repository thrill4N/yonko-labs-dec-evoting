"""Tests for live dashboard updates (the events behind /results/stream)."""

from __future__ import annotations

import asyncio

from app.main import app

from .helpers import BALLOTIA, open_voting, terminal, vote


async def next_event(queue: asyncio.Queue, name: str, timeout: float = 3.0):
    """Wait for the next event with this name, skipping others."""
    async def wait():
        while True:
            event, data = await queue.get()
            if event == name:
                return data
    return await asyncio.wait_for(wait(), timeout)


async def test_dashboard_gets_audit_election_and_totals_events(client):
    queue = app.state.broadcaster.subscribe()
    try:
        await asyncio.sleep(0.3)  # let the first round of events pass
        while not queue.empty():
            queue.get_nowait()

        # Anything written to the audit log sends an "audit" event.
        await terminal(client)
        assert (await next_event(queue, "audit"))["seq"] >= 1

        # Opening voting sends an "election" event straight away.
        await open_voting(client)
        assert (await next_event(queue, "election"))["status"] == "open"

        # A vote sends new "totals".
        await vote(client, await terminal(client), BALLOTIA, "red")
        totals = await next_event(queue, "totals")
        assert sum(p["votesCast"] for p in totals["provinces"]) == 1

        # Closing voting also sends an "election" event.
        await client.post("/election/close")
        assert (await next_event(queue, "election"))["status"] == "closed"
    finally:
        app.state.broadcaster.unsubscribe(queue)


async def test_new_dashboards_get_the_latest_of_each_event(client):
    await open_voting(client)
    await asyncio.sleep(0.3)
    latest = app.state.broadcaster.latest
    assert latest["election"]["status"] == "open"
    assert "totals" in latest and "audit" in latest
