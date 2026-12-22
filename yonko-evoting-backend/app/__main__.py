"""Start the API: python -m app [--host 0.0.0.0] [--port 8000] [--reload]"""

import argparse
import asyncio
import sys

import uvicorn


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--reload", action="store_true")
    args = ap.parse_args()

    if args.reload or sys.platform != "win32":
        uvicorn.run("app.main:app", host=args.host, port=args.port, reload=args.reload, proxy_headers=True)
        return
    # On Windows the database driver needs this event loop type.
    server = uvicorn.Server(uvicorn.Config("app.main:app", host=args.host, port=args.port, proxy_headers=True))
    asyncio.run(server.serve(), loop_factory=asyncio.SelectorEventLoop)


if __name__ == "__main__":
    main()
