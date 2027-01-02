#!/usr/bin/env python3
"""Build the split-asset fast-boot Web / PWA / Tauri frontend in dist/app/.

Unlike tools/build.py (which produces the monolithic offline HTML), this bundler
keeps index.html lightweight (< 30 KB), extracts app.css, app.js, alphatab.min.js,
and individual cacheable sample banks under dist/app/banks/ (sourced from native
binaries in assets/banks-bin/ or pruned assets/banks/*.json), copies LICENSE &
THIRD_PARTY_NOTICES.md, and generates a hardened PWA manifest + Service Worker.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import math
import os
import re
import shutil
import struct
import subprocess
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

ESSENTIAL_BANKS = [
    "wood228-room.json",
    "hammer.json",
    "contact.json",
    "body.json",
    "wood228-harmonics.json",
    "bass.json",
]

PICK_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none">\n'
    '  <defs>\n'
    '    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">\n'
    '      <stop offset="0%" stop-color="#1e2228"/>\n'
    '      <stop offset="100%" stop-color="#111316"/>\n'
    '    </linearGradient>\n'
    '    <linearGradient id="pick" x1="0.2" y1="0" x2="0.8" y2="1">\n'
    '      <stop offset="0%" stop-color="#ffd08a"/>\n'
    '      <stop offset="55%" stop-color="#ffbe6d"/>\n'
    '      <stop offset="100%" stop-color="#e59740"/>\n'
    '    </linearGradient>\n'
    '  </defs>\n'
    '  <rect x="24" y="24" width="464" height="464" rx="108" fill="url(#bg)" stroke="#30363e" stroke-width="10"/>\n'
    '  <g transform="translate(88, 66) scale(8.4)">\n'
    '    <path d="M20 2C9 2 2 6 2 14c0 9 11 28 18 28s18-19 18-28C38 6 31 2 20 2Z" fill="url(#pick)"/>\n'
    '    <path d="M10 16v8m5-12v15m5-19v24m5-19v14m5-11v7" stroke="#1b1c1c" stroke-linecap="round" stroke-width="2.45"/>\n'
    '  </g>\n'
    '</svg>\n'
)

APP_CSP = (
    "default-src 'self'; "
    "script-src 'self' 'wasm-unsafe-eval' blob:; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; "
    "media-src 'self' blob: data:; "
    "worker-src 'self' blob:; "
    "connect-src 'self' blob: ipc: http://ipc.localhost https://ipc.localhost "
    "http://tauri.localhost https://tauri.localhost tauri:; "
    "object-src 'none'; "
    "base-uri 'none'"
)


def read_source(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8-sig")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def copy_if_changed(src: Path, dst: Path) -> bool:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists():
        st_s = src.stat()
        st_d = dst.stat()
        if st_s.st_size == st_d.st_size and int(st_s.st_mtime) == int(st_d.st_mtime):
            return False
    shutil.copy2(src, dst)
    return True


def write_bytes_if_changed(dst: Path, data: bytes) -> bool:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() and dst.read_bytes() == data:
        return False
    dst.write_bytes(data)
    return True


def write_text_if_changed(dst: Path, text: str) -> bool:
    return write_bytes_if_changed(dst, text.encode("utf-8"))


def parse_wasm_hashes(text: str) -> tuple[str | None, str | None]:
    cpp_sha = None
    wasm_sha = None
    lines = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.strip().startswith("#")]
    if len(lines) == 1 and "=" not in lines[0]:
        return lines[0].lower(), None
    for ln in lines:
        if "=" not in ln:
            continue
        k, v = ln.split("=", 1)
        k = k.strip().lower()
        v = v.strip().lower()
        if k in ("string.cpp", "cpp", "src"):
            cpp_sha = v
        elif k in ("string.wasm", "wasm", "bin"):
            wasm_sha = v
    return cpp_sha, wasm_sha


def string_worker() -> str:
    """Build or reuse cached physical-string WASM worker payload (mirrors tools/build.py)."""
    path = "packages/physics/"
    cpp = path + "string.cpp"
    cpp_sha = hashlib.sha256(read_source(cpp).encode("utf-8")).hexdigest()
    target = ROOT / ".cache" / f"first-string-{cpp_sha}.wasm"
    prebuilt = ROOT / path / "string.wasm"
    prebuilt_sha = ROOT / path / "string.wasm.sha256"

    wasm_bytes: bytes | None = None
    if target.exists():
        wasm_bytes = target.read_bytes()
    elif prebuilt.exists() and prebuilt_sha.exists():
        exp_cpp, exp_wasm = parse_wasm_hashes(prebuilt_sha.read_text(encoding="utf-8"))
        if exp_cpp == cpp_sha:
            cand = prebuilt.read_bytes()
            actual_wasm = sha256_bytes(cand)
            if exp_wasm is None or exp_wasm == actual_wasm:
                wasm_bytes = cand
            else:
                raise ValueError(
                    f"Prebuilt {path}string.wasm SHA-256 mismatch "
                    f"(expected {exp_wasm}, actual {actual_wasm})"
                )

    if wasm_bytes is None:
        target.parent.mkdir(exist_ok=True)
        zig = os.getenv("ZIG") or (".cache/zig/ziglang/zig.exe" if os.name == "nt" else "zig")
        subprocess.run(
            [
                zig,
                "build-exe",
                cpp,
                "-target",
                "wasm32-freestanding",
                "-O",
                "ReleaseFast",
                "-fno-entry",
                "-rdynamic",
                "-fstrip",
                "-femit-bin=" + str(target),
                "--global-cache-dir",
                ".cache/global",
                "--cache-dir",
                ".cache/local",
            ],
            cwd=ROOT,
            check=True,
        )
        wasm_bytes = target.read_bytes()

    script = [
        "const module={exports:{}};",
        'const binary="' + base64.b64encode(wasm_bytes).decode("ascii") + '";',
    ]
    for name, fname in [("micResponse", "radiation"), ("bodyModes", "body"), ("profile", "profile")]:
        script.append(f"const {name}={read_source(path + fname + '.json').strip()};")
    script.extend(read_source(path + fname + ".js") for fname in ["player", "continuous", "note-body", "smooth", "worker"])
    return json.dumps("\n".join(script), ensure_ascii=False).replace("</script", "<\\/script")


def load_quarantined_ids() -> set[str]:
    data = json.loads(read_source("packages/instrument/official-wood228.json"))
    raw_ids = data.get("quarantined")
    if not isinstance(raw_ids, list) or not all(isinstance(x, str) for x in raw_ids):
        raise ValueError("Invalid quarantined[] list in packages/instrument/official-wood228.json")
    return set(raw_ids)


def assemble_resonance_worker_js() -> str:
    return (
        "'use strict';\n"
        + read_source("packages/engine/resonance-core.js").rstrip()
        + "\n"
        + read_source("packages/workers/resonance.worker.js").lstrip()
    )


def assemble_playback_clock_worker_js() -> str:
    return read_source("packages/workers/playback-clock.worker.js")


RETIRED_OPENAIR_ROOM_SHA256 = "467344445e9d3f8003f2e7e9adaf1dcaf495407d09560cf8b25d296b2f3de0d9"


def load_first_party_wood228_room() -> dict[str, list]:
    """Load the Git-tracked first-party CC0 1.0 wood-studio room IR directly from assets/ir/."""
    ir_dir = ROOT / "assets" / "ir"
    pcm_path = ir_dir / "room_wood228.pcm"
    meta_path = ir_dir / "room_wood228.json"
    if not pcm_path.is_file() or not meta_path.is_file():
        raise FileNotFoundError(
            "Missing first-party CC0 1.0 room IR in assets/ir/ "
            '(run "python3 tools/gen-wood228-room-ir.py").'
        )
    meta = json.loads(meta_path.read_text(encoding="utf-8-sig"))
    pcm_bytes = pcm_path.read_bytes()
    actual_sha = sha256_bytes(pcm_bytes)
    expected_sha = str(meta.get("sha256") or "").lower()
    if len(pcm_bytes) != 182400 or meta.get("frames") != 45600 or meta.get("sampleRate") != 48000:
        raise ValueError(
            f"Invalid assets/ir/room_wood228.pcm dimensions (bytes={len(pcm_bytes)}, "
            f"frames={meta.get('frames')}, sampleRate={meta.get('sampleRate')})"
        )
    if meta.get("license") != "CC0-1.0":
        raise ValueError(f"assets/ir/room_wood228.json license must be CC0-1.0 (got {meta.get('license')!r})")
    if actual_sha != expected_sha:
        raise ValueError(
            f"assets/ir/room_wood228.pcm SHA-256 mismatch (expected {expected_sha}, actual {actual_sha})"
        )
    if actual_sha == RETIRED_OPENAIR_ROOM_SHA256:
        raise ValueError("Refusing to bundle retired OpenAIR room_wood228.pcm")
    b64 = base64.b64encode(pcm_bytes).decode("ascii")
    return {
        "room_wood228": [
            int(meta["sampleRate"]),
            float(meta["peak"]),
            int(meta["frames"]),
            int(meta.get("cents", 0)),
            b64,
            str(meta["label"]),
        ]
    }


def materialize_pruned_bank_bytes(spec: dict) -> dict[str, bytes]:
    """Return {bank_filename.json: utf8_json_bytes} from assets/banks-bin/ or pruned assets/banks/.

    Always materializes `wood228-room.json` directly from Git-tracked CC0 1.0 `assets/ir/room_wood228.pcm`.
    """
    bank_rels = spec.get("banks") or []
    bank_names = [Path(rel).stem for rel in bank_rels]
    banks_bin = ROOT / "assets" / "banks-bin"
    meta_path = banks_bin / "banks-meta.json"
    external_names = [name for name in bank_names if name != "wood228-room"]

    if meta_path.exists():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        banks_map = meta.get("banks") or {}
        if all(name in banks_map for name in external_names):
            out: dict[str, bytes] = {}
            for name in bank_names:
                if name == "wood228-room":
                    rebuilt = load_first_party_wood228_room()
                    out[f"{name}.json"] = json.dumps(
                        rebuilt, ensure_ascii=False, separators=(",", ":")
                    ).encode("utf-8")
                    continue
                entries = banks_map[name].get("entries") or {}
                rebuilt = {}
                for k, rec in entries.items():
                    audio_path = banks_bin / rec[4]
                    if not audio_path.is_file():
                        raise FileNotFoundError(
                            f"Missing audio file {audio_path} in assets/banks-bin/. "
                            'Run "npm run fetch-banks" to restore.'
                        )
                    item = list(rec)
                    item[4] = base64.b64encode(audio_path.read_bytes()).decode("ascii")
                    rebuilt[k] = item
                out[f"{name}.json"] = json.dumps(
                    rebuilt, ensure_ascii=False, separators=(",", ":")
                ).encode("utf-8")
            return out

    quarantined = load_quarantined_ids()
    out = {}
    missing: list[str] = []
    for rel in bank_rels:
        src = ROOT / rel
        name = src.stem
        if name == "wood228-room":
            raw = load_first_party_wood228_room()
            out[src.name] = json.dumps(raw, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            continue
        if not src.exists():
            missing.append(rel)
            continue
        raw = json.loads(src.read_text(encoding="utf-8-sig"))
        if name == "steel":
            raw = {k: raw[k] for k in sorted(raw) if k not in quarantined}
        elif name == "microphone-and-mutes":
            raw = {k: raw[k] for k in sorted(raw) if k.startswith("mu_")}
        else:
            raw = {k: raw[k] for k in sorted(raw)}
        out[src.name] = json.dumps(raw, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

    if missing:
        raise FileNotFoundError(
            "Audio banks not found (assets/banks-bin/ absent and missing JSON banks: "
            + ", ".join(missing)
            + '). Run "npm run fetch-banks" first.'
        )
    return out


def _cubic_bezier(p0, p1, p2, p3, steps=40):
    pts = []
    for i in range(steps + 1):
        t = i / steps
        mt = 1.0 - t
        x = mt**3 * p0[0] + 3 * mt**2 * t * p1[0] + 3 * mt * t**2 * p2[0] + t**3 * p3[0]
        y = mt**3 * p0[1] + 3 * mt**2 * t * p1[1] + 3 * mt * t**2 * p2[1] + t**3 * p3[1]
        pts.append((x, y))
    return pts


def _render_pick_icon_pil(size: int):
    """Render anti-aliased Genmu guitar-pick app icon at `size x size` via Pillow."""
    from PIL import Image, ImageDraw

    ss = max(4, 1024 // max(size, 1))
    canvas_n = min(2048, size * ss)
    img = Image.new("RGBA", (canvas_n, canvas_n), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    s = canvas_n / 512.0

    pad = round(24 * s)
    radius = round(108 * s)
    draw.rounded_rectangle(
        [pad, pad, canvas_n - pad, canvas_n - pad],
        radius=radius,
        fill=(22, 25, 30, 255),
        outline=(52, 58, 66, 255),
        width=max(2, round(10 * s)),
    )

    ox, oy, k = 88.0 * s, 66.0 * s, 8.4 * s

    def tx(pt):
        return (ox + pt[0] * k, oy + pt[1] * k)

    poly = []
    segs = [
        ((20, 2), (9, 2), (2, 6), (2, 14)),
        ((2, 14), (2, 23), (13, 42), (20, 42)),
        ((20, 42), (27, 42), (38, 23), (38, 14)),
        ((38, 14), (38, 6), (31, 2), (20, 2)),
    ]
    for p0, p1, p2, p3 in segs:
        poly.extend(tx(p) for p in _cubic_bezier(p0, p1, p2, p3, 48))

    draw.polygon(poly, fill=(255, 190, 109, 255))

    bars = [
        (10, 16, 24),
        (15, 12, 27),
        (20, 8, 32),
        (25, 13, 27),
        (30, 16, 23),
    ]
    r = 1.28 * k
    bar_color = (26, 28, 28, 255)
    for bx, y0, y1 in bars:
        x0, top = tx((bx, y0))
        _, bot = tx((bx, y1))
        draw.rounded_rectangle([x0 - r, top - r, x0 + r, bot + r], radius=r, fill=bar_color)

    return img.resize((size, size), Image.Resampling.LANCZOS)


def _minimal_png_bytes(size: int) -> bytes:
    """Pure-Python fallback RGBA PNG generator if Pillow is unavailable."""
    raw = bytearray()
    cx, cy = size * 0.5, size * 0.5
    rad = size * 0.38
    for y in range(size):
        raw.append(0)
        for x in range(size):
            dx, dy = x - cx, y - cy
            d = math.hypot(dx, dy)
            if d <= rad:
                raw.extend((255, 190, 109, 255))
            else:
                raw.extend((20, 23, 26, 255))

    def chunk(tag: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def generate_pwa_icons(icons_dir: Path) -> None:
    icons_dir.mkdir(parents=True, exist_ok=True)
    write_text_if_changed(icons_dir / "icon.svg", PICK_SVG)
    for size in (192, 512):
        target = icons_dir / f"icon-{size}.png"
        try:
            img = _render_pick_icon_pil(size)
            img.save(target, format="PNG", optimize=True)
        except ImportError:
            target.write_bytes(_minimal_png_bytes(size))


def render_bank_loader_js(boot_config: dict | None = None) -> str:
    src = read_source("apps/web/boot/bank-loader.js")
    marker = "/*GENMU_BOOT_CONFIG*/null"
    if src.count(marker) != 1:
        raise ValueError(f"Expected exactly 1 {marker} marker in apps/web/boot/bank-loader.js")
    cfg_json = json.dumps(boot_config or {}, ensure_ascii=False, separators=(",", ":"))
    return src.replace(marker, cfg_json, 1)


def render_sw_js(
    shell_cache: str,
    banks_cache: str,
    shell_urls: list[str],
    bank_urls: list[str],
) -> str:
    src = read_source("apps/web/boot/sw.js")
    marker = "/*GENMU_SW_CONFIG*/null"
    if src.count(marker) != 1:
        raise ValueError(f"Expected exactly 1 {marker} marker in apps/web/boot/sw.js")
    cfg = {
        "shellCache": shell_cache,
        "banksCache": banks_cache,
        "shellUrls": shell_urls,
        "bankUrls": bank_urls,
    }
    cfg_json = json.dumps(cfg, ensure_ascii=False, indent=2)
    return src.replace(marker, cfg_json, 1)

def render_pwa_manifest(version: str) -> dict:
    return {
        "id": "./",
        "name": "Genmu — Acoustic Fingerstyle Guitar Studio",
        "short_name": "Genmu",
        "description": f"Open-source acoustic steel-string fingerstyle guitar notation, playback & studio (弦木 · {version})",
        "lang": "en",
        "start_url": "./index.html",
        "scope": "./",
        "display": "standalone",
        "orientation": "any",
        "background_color": "#14171a",
        "theme_color": "#14171a",
        "categories": ["music", "productivity", "utilities"],
        "icons": [
            {"src": "./icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any maskable"},
            {"src": "./icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"},
            {"src": "./icons/icon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any"},
        ],
        "file_handlers": [
            {
                "action": "./index.html",
                "accept": {
                    "application/x-guitar-pro": [".gp", ".gp3", ".gp4", ".gp5", ".gpx", ".gp7", ".gp8"],
                    "application/vnd.recordare.musicxml+xml": [".musicxml"],
                    "application/json": [".genmu.json"],
                },
            }
        ],
    }


def transform_shell_html(shell_html: str, extra_styles_css: str) -> tuple[str, str]:
    """Extract head <style> blocks into app.css and wire split external assets into index.html."""
    head_match = re.search(r"(<head\b[^>]*>)([\s\S]*?)(</head>)", shell_html, re.IGNORECASE)
    if not head_match:
        raise ValueError("Missing <head>...</head> in apps/web/shell.html")

    head_open, head_inner, head_close = head_match.groups()
    css_parts: list[str] = []
    studio_replaced = False

    def collect_style(m: re.Match[str]) -> str:
        nonlocal studio_replaced
        body = m.group(1)
        if body.strip() == "/*STUDIO*/":
            studio_replaced = True
            if extra_styles_css:
                css_parts.append(extra_styles_css)
        else:
            css_parts.append(body.strip())
        return ""

    stripped_head = re.sub(r"<style\b[^>]*>([\s\S]*?)</style>", collect_style, head_inner, flags=re.IGNORECASE)
    if not studio_replaced and extra_styles_css:
        css_parts.append(extra_styles_css)

    head_inject = (
        f'\n<meta http-equiv="Content-Security-Policy" content="{APP_CSP}">'
        '\n<meta name="theme-color" content="#14171a">'
        '\n<meta name="mobile-web-app-capable" content="yes">'
        '\n<meta name="apple-mobile-web-app-capable" content="yes">'
        '\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">'
        '\n<meta name="description" content="Genmu · 弦木 — Open-Source Acoustic Steel-String Fingerstyle Guitar Studio">'
        '\n<link rel="manifest" href="./manifest.webmanifest">'
        '\n<link rel="icon" type="image/svg+xml" href="./icons/icon.svg">'
        '\n<link rel="icon" type="image/png" sizes="192x192" href="./icons/icon-192.png">'
        '\n<link rel="apple-touch-icon" href="./icons/icon-192.png">'
        '\n<link rel="stylesheet" href="./assets/app.css">'
        '\n<link rel="preload" href="./assets/app.js" as="script">'
        "\n"
    )
    new_head = head_open + stripped_head.rstrip() + head_inject + head_close
    html = shell_html[: head_match.start()] + new_head + shell_html[head_match.end() :]

    # Remove inline bank <script> entirely (bank-loader.js initializes window.bank before app.js),
    # keeping zero inline <script> blocks for strict script-src 'self' CSP compliance.
    replacements = [
        (
            "ALPHATAB",
            r"<script\b[^>]*>\s*/\*ALPHATAB\*/\s*</script>",
            '<script src="./assets/alphatab.min.js" defer></script>',
        ),
        (
            "OGG_FALLBACK",
            r"<script\b[^>]*>\s*/\*OGG_FALLBACK\*/\s*</script>",
            "",
        ),
        (
            "BANK",
            r"<script\b[^>]*>\s*(?:const|let|var)\s+bank\s*=\s*/\*BANK\*/\s*;?\s*</script>",
            "",
        ),
        (
            "APP",
            r"<script\b[^>]*>\s*/\*APP\*/\s*</script>",
            '<script src="./assets/bank-loader.js" data-app="./assets/app.js" data-manifest="./banks/manifest.json"></script>',
        ),
    ]
    for label, pattern, repl in replacements:
        html, count = re.subn(pattern, repl, html, flags=re.IGNORECASE)
        if count != 1:
            raise ValueError(f"Expected exactly 1 {label} marker in apps/web/shell.html, found {count}")

    app_css = "\n\n".join(part for part in css_parts if part) + "\n"
    return html, app_css


def order_banks(bank_paths: list[str]) -> list[tuple[str, str]]:
    """Put essential small banks first while preserving manifest order within each tier."""
    priority = {name: idx for idx, name in enumerate(ESSENTIAL_BANKS)}
    essentials: list[tuple[int, str]] = []
    rest: list[str] = []
    for rel in bank_paths:
        fname = Path(rel).name
        if fname in priority:
            essentials.append((priority[fname], rel))
        else:
            rest.append(rel)
    essentials.sort(key=lambda item: item[0])
    return [(rel, "essential") for _, rel in essentials] + [(rel, "full") for rel in rest]


def build_app(out_dir: Path, check_js: bool = True, clean: bool = False) -> dict:
    spec = json.loads(read_source("instrument.json"))
    version = spec["version"]

    if clean and out_dir.exists():
        shutil.rmtree(out_dir)

    assets_dir = out_dir / "assets"
    banks_dir = out_dir / "banks"
    icons_dir = out_dir / "icons"
    assets_dir.mkdir(parents=True, exist_ok=True)
    banks_dir.mkdir(parents=True, exist_ok=True)

    # 1. Assemble app.js from instrument.json['scripts'] + WASM string worker
    code = "\n".join(read_source(rel) for rel in spec["scripts"])
    if code.count("/*STRING_WORKER*/") != 1:
        raise ValueError("Invalid /*STRING_WORKER*/ marker in scripts")
    code = code.replace("/*STRING_WORKER*/", string_worker())
    if code.count("/*RESONANCE_WORKER_B64*/''") != 1:
        raise ValueError("Invalid /*RESONANCE_WORKER_B64*/ marker in scripts")
    code = code.replace("/*RESONANCE_WORKER_B64*/''", "''")
    if code.count("/*PLAYBACK_CLOCK_WORKER_B64*/''") != 1:
        raise ValueError("Invalid /*PLAYBACK_CLOCK_WORKER_B64*/ marker in scripts")
    code = code.replace("/*PLAYBACK_CLOCK_WORKER_B64*/''", "''")
    code += f"\nconst GENMU_BUILD_VERSION = {json.dumps(version)};"

    # 2. Copy optional builtin scores (works seamlessly whether scores[] is populated or empty)
    score_entries: list[dict] = []
    scores_spec = spec.get("scores") or []
    scores_dir = out_dir / "scores"
    if scores_spec:
        scores_dir.mkdir(parents=True, exist_ok=True)
        for idx, rel in enumerate(scores_spec):
            src = ROOT / rel
            dst = scores_dir / src.name
            copy_if_changed(src, dst)
            score_entries.append(
                {
                    "index": idx,
                    "name": src.name.replace(".genmu.json", ""),
                    "file": f"scores/{src.name}",
                    "size": src.stat().st_size,
                }
            )
        if "let project=example(),tm=" in code:
            builtin_loader = (
                "function builtinSong(i){"
                "const raw=window.__GENMU_SCORES__&&window.__GENMU_SCORES__[i];"
                "if(!raw)return example();"
                "const song=validate(JSON.parse(JSON.stringify(raw)));"
                "song.pmLevel=toneDefaults.pmLevel;return song}"
                " let project=builtinSong(0),tm="
            )
            code = code.replace("let project=example(),tm=", builtin_loader, 1)
    else:
        if scores_dir.exists():
            shutil.rmtree(scores_dir)

    app_js_path = assets_dir / "app.js"
    write_text_if_changed(app_js_path, code)

    # 2b. Emit standalone Worker scripts under dist/app/assets/ (CSP worker-src 'self')
    resonance_worker_dst = assets_dir / "resonance-worker.js"
    write_text_if_changed(resonance_worker_dst, assemble_resonance_worker_js())
    playback_clock_worker_dst = assets_dir / "playback-clock-worker.js"
    write_text_if_changed(playback_clock_worker_dst, assemble_playback_clock_worker_js())

    # 3. Copy alphaTab parser bundle + lazy WASM Ogg Vorbis & Ogg/Opus fallback decoders
    alphatab_src = ROOT / "node_modules/@coderline/alphatab/dist/alphaTab.min.js"
    if not alphatab_src.exists():
        raise FileNotFoundError(f"Missing alphaTab bundle: {alphatab_src}")
    alphatab_dst = assets_dir / "alphatab.min.js"
    copy_if_changed(alphatab_src, alphatab_dst)

    ogg_vorbis_src = ROOT / "node_modules/@wasm-audio-decoders/ogg-vorbis/dist/ogg-vorbis-decoder.min.js"
    if not ogg_vorbis_src.exists():
        raise FileNotFoundError(f"Missing Ogg Vorbis WASM decoder bundle: {ogg_vorbis_src}")
    ogg_vorbis_dst = assets_dir / "ogg-vorbis-decoder.min.js"
    write_text_if_changed(
        ogg_vorbis_dst,
        re.sub(r"\n?//# sourceMappingURL=[^\n]*\s*$", "\n", ogg_vorbis_src.read_text(encoding="utf-8")),
    )

    ogg_opus_src = ROOT / "node_modules/ogg-opus-decoder/dist/ogg-opus-decoder.min.js"
    if not ogg_opus_src.exists():
        raise FileNotFoundError(f"Missing Ogg/Opus WASM decoder bundle: {ogg_opus_src}")
    ogg_opus_dst = assets_dir / "ogg-opus-decoder.min.js"
    write_text_if_changed(
        ogg_opus_dst,
        re.sub(r"\n?//# sourceMappingURL=[^\n]*\s*$", "\n", ogg_opus_src.read_text(encoding="utf-8")),
    )

    # 4. Extract app.css + transform index.html without modifying apps/web/shell.html
    extra_css = "\n".join(read_source(rel) for rel in spec.get("styles", []))
    shell_html = read_source("apps/web/shell.html")
    index_html, app_css = transform_shell_html(shell_html, extra_css)
    index_path = out_dir / "index.html"
    app_css_path = assets_dir / "app.css"
    write_text_if_changed(index_path, index_html)
    write_text_if_changed(app_css_path, app_css)

    # 5. Copy license & third-party notices into dist/app/
    for legal_name in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
        legal_src = ROOT / legal_name
        if legal_src.exists():
            copy_if_changed(legal_src, out_dir / legal_name)

    # 6. Generate PWA icons & manifest.webmanifest
    generate_pwa_icons(icons_dir)
    pwa_manifest = render_pwa_manifest(version)
    manifest_web_path = out_dir / "manifest.webmanifest"
    write_text_if_changed(manifest_web_path, json.dumps(pwa_manifest, ensure_ascii=False, indent=2) + "\n")

    # 7. Materialize pruned sample banks separately into dist/app/banks/
    pruned_banks = materialize_pruned_bank_bytes(spec)
    bank_entries: list[dict] = []
    expected_bank_files: set[str] = {"manifest.json"}
    banks_hasher = hashlib.sha256()
    total_bank_bytes = 0
    for rel, tier in order_banks(spec["banks"]):
        fname = Path(rel).name
        if fname not in pruned_banks:
            raise FileNotFoundError(f"Missing materialized sample bank: {fname}")
        payload = pruned_banks[fname]
        dst = banks_dir / fname
        write_bytes_if_changed(dst, payload)
        size = len(payload)
        digest = sha256_bytes(payload)
        total_bank_bytes += size
        expected_bank_files.add(fname)
        banks_hasher.update(f"{fname}:{size}:{digest}\n".encode("utf-8"))
        bank_entries.append(
            {
                "name": Path(fname).stem,
                "file": f"banks/{fname}",
                "size": size,
                "tier": tier,
                "sha256": digest,
            }
        )

    # Clean stale bank files if instrument.json removed any
    for existing in banks_dir.iterdir():
        if existing.is_file() and existing.name not in expected_bank_files:
            existing.unlink()

    # 8. Write bank-loader.js (from apps/web/boot/bank-loader.js)
    bank_loader_path = assets_dir / "bank-loader.js"
    boot_config = {
        "appSrc": "./assets/app.js",
        "manifestUrl": "./banks/manifest.json",
        "workers": {
            "resonance": "./assets/resonance-worker.js",
            "playbackClock": "./assets/playback-clock-worker.js",
        },
    }
    write_text_if_changed(bank_loader_path, render_bank_loader_js(boot_config))

    # 9. Compute content-addressed cache names
    shell_hasher = hashlib.sha256()
    for p in (
        index_path,
        app_css_path,
        app_js_path,
        resonance_worker_dst,
        playback_clock_worker_dst,
        bank_loader_path,
        alphatab_dst,
        ogg_vorbis_dst,
        ogg_opus_dst,
        manifest_web_path,
    ):
        shell_hasher.update(sha256_file(p).encode("ascii"))
    shell_hash = shell_hasher.hexdigest()[:12]
    banks_hash = banks_hasher.hexdigest()[:12]
    shell_cache = f"genmu-shell-v{version}-{shell_hash}"
    banks_cache = f"genmu-banks-v{version}-{banks_hash}"

    banks_manifest = {
        "version": version,
        "engine": spec.get("engine", "wood228"),
        "shellHash": shell_hash,
        "banksHash": banks_hash,
        "shellCache": shell_cache,
        "banksCache": banks_cache,
        "totalBankBytes": total_bank_bytes,
        "banks": bank_entries,
        "scores": score_entries,
    }
    banks_manifest_path = banks_dir / "manifest.json"
    write_text_if_changed(banks_manifest_path, json.dumps(banks_manifest, ensure_ascii=False, indent=2) + "\n")

    # 10. Generate versioned hardened offline Service Worker
    shell_urls = [
        "./",
        "./index.html",
        "./manifest.webmanifest",
        "./assets/app.css",
        "./assets/app.js",
        "./assets/resonance-worker.js",
        "./assets/playback-clock-worker.js",
        "./assets/alphatab.min.js",
        "./assets/ogg-vorbis-decoder.min.js",
        "./assets/ogg-opus-decoder.min.js",
        "./assets/bank-loader.js",
        "./banks/manifest.json",
        "./icons/icon.svg",
        "./icons/icon-192.png",
        "./icons/icon-512.png",
    ] + [f"./{s['file']}" for s in score_entries]
    bank_urls = [f"./{b['file']}?v={b['sha256'][:16]}" for b in bank_entries]

    sw_path = out_dir / "sw.js"
    write_text_if_changed(sw_path, render_sw_js(shell_cache, banks_cache, shell_urls, bank_urls))

    # 11. Optional Node syntax validation for generated JS artifacts
    if check_js:
        for js_file in (app_js_path, resonance_worker_dst, playback_clock_worker_dst, bank_loader_path, sw_path):
            subprocess.run(["node", "--check", str(js_file)], check=True)

    return {
        "version": version,
        "outDir": str(out_dir),
        "indexBytes": index_path.stat().st_size,
        "appCssBytes": app_css_path.stat().st_size,
        "appJsBytes": app_js_path.stat().st_size,
        "bankLoaderBytes": bank_loader_path.stat().st_size,
        "alphatabBytes": alphatab_dst.stat().st_size,
        "oggVorbisBytes": ogg_vorbis_dst.stat().st_size,
        "oggOpusBytes": ogg_opus_dst.stat().st_size,
        "bankCount": len(bank_entries),
        "totalBankBytes": total_bank_bytes,
        "scoreCount": len(score_entries),
        "shellCache": shell_cache,
        "banksCache": banks_cache,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build split-asset fast-boot Web/PWA/Tauri bundle into dist/app/")
    parser.add_argument("--out", default=str(ROOT / "dist" / "app"), help="Output directory (default: dist/app)")
    parser.add_argument("--clean", action="store_true", help="Remove output directory before building")
    parser.add_argument("--no-check", action="store_true", help="Skip node --check validation")
    args = parser.parse_args()

    summary = build_app(Path(args.out), check_js=not args.no_check, clean=args.clean)
    print(
        f"Built Genmu {summary['version']} split-asset app -> {summary['outDir']}\n"
        f"  index.html      : {summary['indexBytes']:,} B ({summary['indexBytes'] / 1024:.1f} KB)\n"
        f"  assets/app.css  : {summary['appCssBytes']:,} B ({summary['appCssBytes'] / 1024:.1f} KB)\n"
        f"  assets/app.js   : {summary['appJsBytes']:,} B ({summary['appJsBytes'] / 1024:.1f} KB)\n"
        f"  bank-loader.js  : {summary['bankLoaderBytes']:,} B ({summary['bankLoaderBytes'] / 1024:.1f} KB)\n"
        f"  alphatab.min.js : {summary['alphatabBytes']:,} B ({summary['alphatabBytes'] / 1024:.1f} KB)\n"
        f"  ogg-vorbis.js   : {summary['oggVorbisBytes']:,} B ({summary['oggVorbisBytes'] / 1024:.1f} KB)\n"
        f"  ogg-opus.js     : {summary['oggOpusBytes']:,} B ({summary['oggOpusBytes'] / 1024:.1f} KB)\n"
        f"  banks/          : {summary['bankCount']} files ({summary['totalBankBytes'] / (1024 * 1024):.2f} MB)\n"
        f"  scores/         : {summary['scoreCount']} files\n"
        f"  caches          : {summary['shellCache']} | {summary['banksCache']}"
    )


if __name__ == "__main__":
    main()
