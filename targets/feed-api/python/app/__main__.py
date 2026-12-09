"""Entrypoint: ``python -m app``. One process, one event loop (SPEC.md)."""

import os

import uvicorn

if __name__ == "__main__":
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=int(os.environ.get("PORT", "8080")),
        workers=1,
        # No per-request logging, like the other three implementations.
        access_log=False,
        log_level="warning",
    )
