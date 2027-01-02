#!/usr/bin/env python3
"""Serve only the generated dev editor (`dist/genmu-dev.html`), never the workspace or private files."""
from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib
import os
import threading
import time
import traceback

import build
from build import root

page = root / "dist" / "genmu-dev.html"


def stamp():
    files = [
        root / "instrument.json",
        root / "tools" / "dev-client.html",
        root / "tools" / "build.py",
        root / "tools" / "build.mjs",
        root / "assets" / "banks-manifest.json",
        root / "assets" / "banks-bin" / "banks-meta.json",
    ]
    files = [p for p in files if p.exists()]
    for directory in ("apps/web", "packages"):
        base = root / directory
        if base.exists():
            files.extend(p for p in base.rglob("*.*") if "__pycache__" not in p.parts)
    return sorted((str(p), p.stat().st_mtime_ns) for p in files if p.is_file())


def watch(last):
    while True:
        time.sleep(0.8)
        try:
            now = stamp()
            if last != now:
                importlib.reload(build).build(True)
                last = now
        except Exception:
            traceback.print_exc()


class Editor(BaseHTTPRequestHandler):
    def do_GET(self):
        route = self.path.split("?")[0]
        if route not in ("/", "/revision"):
            return self.send_error(404)
        rev = route == "/revision"
        payload = page.read_bytes() if not rev else None
        info = page.stat()
        body = str(info.st_mtime_ns).encode()
        self.send_response(200)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "text/plain" if rev else "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body) if rev else len(payload)))
        self.end_headers()
        try:
            if rev:
                self.wfile.write(body)
            else:
                self.wfile.write(payload)
        except ConnectionError:
            pass

    def log_message(self, *args):
        pass


def resolve_port() -> int:
    raw = os.environ.get("GENMU_PORT", "4327").strip()
    try:
        port = int(raw)
    except ValueError as exc:
        raise SystemExit(f"Invalid GENMU_PORT={raw!r}: expected integer 1..65535") from exc
    if not (1 <= port <= 65535):
        raise SystemExit(f"Invalid GENMU_PORT={port}: must be between 1 and 65535")
    return port


if __name__ == "__main__":
    port = resolve_port()
    ThreadingHTTPServer.allow_reuse_address = True
    server = ThreadingHTTPServer(("127.0.0.1", port), Editor)
    last = stamp()
    build.build(True)
    threading.Thread(target=watch, args=(last,), daemon=True).start()
    print(f"http://127.0.0.1:{port}/", flush=True)
    server.serve_forever()
