from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator

from app.domain.interfaces import EventPublisher


class SseEventBroker(EventPublisher):
    """In-memory one-way pub/sub broker for Server-Sent Events (SSE).

    Coalesces rapid updates within `batch_interval_seconds` so the dashboard
    reflects votes within the 2-second target while reducing timing correlation.
    """

    def __init__(self, batch_interval_seconds: float = 0.5) -> None:
        self._batch_interval_seconds = batch_interval_seconds
        self._subscribers: set[asyncio.Queue[int]] = set()
        self._version = 0
        self._pending = False
        self._loop: asyncio.AbstractEventLoop | None = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def notify_totals_changed(self) -> None:
        if self._loop is None:
            return
        self._loop.call_soon_threadsafe(self._schedule_flush)

    def _schedule_flush(self) -> None:
        if self._pending:
            return
        self._pending = True
        assert self._loop is not None
        self._loop.call_later(self._batch_interval_seconds, self._flush)

    def _flush(self) -> None:
        self._pending = False
        self._version += 1
        for queue in tuple(self._subscribers):
            if queue.full():
                # Keep only the latest refresh version for slow dashboard tabs.
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            queue.put_nowait(self._version)

    async def subscribe(self) -> AsyncIterator[int]:
        queue: asyncio.Queue[int] = asyncio.Queue(maxsize=4)
        self._subscribers.add(queue)
        try:
            while True:
                yield await queue.get()
        finally:
            self._subscribers.discard(queue)
