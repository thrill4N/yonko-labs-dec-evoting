# ADR-005: Server-Sent Events (SSE) for Live Analytics

- **Status:** Accepted
- **Decision:** Deliver live aggregate updates from FastAPI to the Analyst Dashboard over Server-Sent Events (`GET /api/results/stream`, event `totals`). Early proposal mentions of SignalR are superseded.
- **Privacy & Latency:** `SseEventBroker` coalesces rapid updates within a configurable window (default `0.5s`) to meet the `<= 2s` demo target while reducing timing correlation. Payloads carry aggregate counts only.
