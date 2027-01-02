#!/usr/bin/env python3
"""Build one offline standalone HTML (`dist/genmu-standalone.html`).

Reads active `wood228` audio banks preferentially from native binary files in
`assets/banks-bin/` (Base64-encoding on the fly), falling back to pruned
`assets/banks/*.json` when developing locally with raw JSON banks.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

root = Path(__file__).resolve().parents[1]

# Non-enumerable alias helper so pruned quarantined steel IDs safely resolve to
# the nearest clean same-string take in legacy fallback paths with zero extra
# audio bytes in the bundle.
STEEL_ALIAS_IIFE_HEAD = (
    "(function(b){"
    "var own=Object.prototype.hasOwnProperty,enm=Object.prototype.propertyIsEnumerable;"
    "for(var s=0;s<6;s++)for(var f=0;f<=20;f++){"
    "if(s===5&&f===7)continue;"
    "for(var l=1;l<=3;l++){"
    "var k=s+'_'+f+'_'+l;"
    "if(own.call(b,k))continue;"
    "var src=null,srcKey=null,cf=f;"
    "for(var d=0;d<=20&&!src;d++){"
    "var offs=d?[d,-d]:[0];"
    "for(var oi=0;oi<offs.length&&!src;oi++){"
    "var nf=f+offs[oi];"
    "if(nf<0||nf>20||(s===5&&nf===7))continue;"
    "var ls=[l,2,3,1];"
    "for(var li=0;li<ls.length;li++){"
    "var nk=s+'_'+nf+'_'+ls[li];"
    "if(enm.call(b,nk)&&b[nk]){src=b[nk];srcKey=nk;cf=nf;break}"
    "}"
    "}"
    "}"
    "if(src){"
    "var e=src.slice();"
    "e[3]=+(Number(src[3]||0)+(cf-f)*100).toFixed(2);"
    "Object.defineProperty(e,'_aliasTarget',{value:srcKey,enumerable:false,configurable:true});"
    "Object.defineProperty(b,k,{value:e,enumerable:false,configurable:true});"
    "}"
    "}"
    "}"
    "return b})("
)


def source(path: str) -> str:
    return (root / path).read_text(encoding="utf-8-sig")


def load_quarantined_ids() -> set[str]:
    data = json.loads(source("packages/instrument/official-wood228.json"))
    raw_ids = data.get("quarantined")
    if not isinstance(raw_ids, list) or not all(isinstance(x, str) for x in raw_ids):
        raise ValueError("Invalid quarantined[] list in packages/instrument/official-wood228.json")
    return set(raw_ids)


def compile_standalone_js(loader: str, dev: bool = False) -> str:
    """Compile ESM packages/* + standalone Workers + classic apps/web/*.js via tools/build.mjs."""
    cache_dir = root / "dist" / ".build-cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    loader_file = cache_dir / f"standalone-loader-{os.getpid()}.js"
    out_js = cache_dir / f"standalone-app-{os.getpid()}.js"
    try:
        loader_file.write_text(loader, encoding="utf-8")
        cmd = [
            "node",
            str(root / "tools" / "build.mjs"),
            "--target=browser-standalone",
            "--out-file",
            str(out_js),
            "--scores-loader-file",
            str(loader_file),
        ]
        if dev:
            cmd.append("--dev")
        subprocess.run(cmd, cwd=root, check=True, stdout=subprocess.PIPE)
        return out_js.read_text(encoding="utf-8")
    finally:
        for tmp_path in (loader_file, out_js):
            try:
                if tmp_path.exists():
                    tmp_path.unlink()
            except OSError:
                pass


RETIRED_OPENAIR_ROOM_SHA256 = "467344445e9d3f8003f2e7e9adaf1dcaf495407d09560cf8b25d296b2f3de0d9"


def load_first_party_wood228_room() -> dict[str, list]:
    """Load the Git-tracked first-party CC0 1.0 wood-studio room IR directly from assets/ir/."""
    ir_dir = root / "assets" / "ir"
    pcm_path = ir_dir / "room_wood228.pcm"
    meta_path = ir_dir / "room_wood228.json"
    if not pcm_path.is_file() or not meta_path.is_file():
        raise FileNotFoundError(
            "Missing first-party CC0 1.0 room IR in assets/ir/ "
            '(run "python3 tools/gen-wood228-room-ir.py").'
        )
    meta = json.loads(meta_path.read_text(encoding="utf-8-sig"))
    pcm_bytes = pcm_path.read_bytes()
    actual_sha = hashlib.sha256(pcm_bytes).hexdigest()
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


def load_pruned_banks(spec: dict) -> dict[str, dict]:
    """Return {bank_name: {sample_id: [meta..., base64_audio, ...]}} for active banks.

    Always loads `wood228-room` directly from Git-tracked CC0 1.0 `assets/ir/room_wood228.pcm`
    (never from legacy `assets/banks-bin/wood228-room/`). Prefers native binary banks in
    `assets/banks-bin/` for the remaining banks, falling back to pruned `assets/banks/*.json`.
    """
    bank_names = [Path(rel).stem for rel in spec.get("banks", [])]
    banks_bin = root / "assets" / "banks-bin"
    meta_path = banks_bin / "banks-meta.json"
    external_names = [name for name in bank_names if name != "wood228-room"]

    if meta_path.exists():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        banks_map = meta.get("banks") or {}
        if all(name in banks_map for name in external_names):
            result: dict[str, dict] = {}
            for name in bank_names:
                if name == "wood228-room":
                    result[name] = load_first_party_wood228_room()
                    continue
                entries = banks_map[name].get("entries") or {}
                out_bank: dict[str, list] = {}
                for k, rec in entries.items():
                    audio_path = banks_bin / rec[4]
                    if not audio_path.is_file():
                        raise FileNotFoundError(
                            f"Missing audio file {audio_path} in assets/banks-bin/. "
                            'Run "npm run fetch-banks" to restore.'
                        )
                    built = list(rec)
                    built[4] = base64.b64encode(audio_path.read_bytes()).decode("ascii")
                    out_bank[k] = built
                result[name] = out_bank
            return result

    # Fallback: read local assets/banks/*.json and apply identical wood228 pruning
    quarantined = load_quarantined_ids()
    result = {}
    missing: list[str] = []
    for rel in spec.get("banks", []):
        p = root / rel
        name = p.stem
        if name == "wood228-room":
            result[name] = load_first_party_wood228_room()
            continue
        if not p.exists():
            missing.append(rel)
            continue
        raw = json.loads(p.read_text(encoding="utf-8-sig"))
        if name == "steel":
            raw = {k: raw[k] for k in sorted(raw) if k not in quarantined}
        elif name == "microphone-and-mutes":
            raw = {k: raw[k] for k in sorted(raw) if k.startswith("mu_")}
        else:
            raw = {k: raw[k] for k in sorted(raw)}
        result[name] = raw

    if missing:
        raise FileNotFoundError(
            "Audio banks not found (assets/banks-bin/ absent and missing JSON banks: "
            + ", ".join(missing)
            + '). Run "npm run fetch-banks" first.'
        )
    return result


def build(dev: bool = False) -> None:
    spec = json.loads(source("instrument.json"))
    v = spec["version"]

    embedded = [base64.b64encode((root / song).read_bytes()).decode("ascii") for song in spec.get("scores", [])]
    if embedded:
        loader = (
            "const builtinData="
            + json.dumps(embedded)
            + ";function builtinSong(i){const song=validate(JSON.parse(new TextDecoder().decode("
            "Uint8Array.from(atob(builtinData[i]),c=>c.charCodeAt(0)))));"
            "song.pmLevel=toneDefaults.pmLevel;return song} let project=builtinSong(0),tm="
        )
    else:
        loader = (
            "const builtinData=[];function builtinSong(i){if(window.__fixtures&&window.__fixtures[i]){"
            "const song=validate(clone(window.__fixtures[i]));song.pmLevel=toneDefaults.pmLevel;return song}"
            "return i===1&&typeof exampleDuo==='function'?exampleDuo():example()} let project=example(),tm="
        )

    code = compile_standalone_js(loader, dev=dev)

    banks_dict = load_pruned_banks(spec)
    merged_bank: dict = {}
    for b in banks_dict.values():
        merged_bank.update(b)
    bank_json = json.dumps(merged_bank, ensure_ascii=False, separators=(",", ":"))
    bank_expr = STEEL_ALIAS_IIFE_HEAD + bank_json + ")"

    app = source("apps/web/shell.html")
    if spec.get("styles"):
        if app.count("/*STUDIO*/") != 1:
            raise ValueError("Invalid stylesheet marker")
        app = app.replace("/*STUDIO*/", "\n".join(source(f) for f in spec["styles"]))
    parser = source("node_modules/@coderline/alphatab/dist/alphaTab.min.js")
    ogg_vorbis = re.sub(
        r"\n?//# sourceMappingURL=[^\n]*\s*$",
        "",
        source("node_modules/@wasm-audio-decoders/ogg-vorbis/dist/ogg-vorbis-decoder.min.js"),
    )
    ogg_opus = re.sub(
        r"\n?//# sourceMappingURL=[^\n]*\s*$",
        "",
        source("node_modules/ogg-opus-decoder/dist/ogg-opus-decoder.min.js"),
    )
    # Encode as Base64 so HTML5 inline <script> tokenization cannot replace U+0000 bytes
    # inside the decoders' embedded yEnc WASM strings with U+FFFD, while keeping parsing lazy.
    ogg_fallback = (
        "window.__GENMU_INLINE_OGG_DECODERS__="
        + json.dumps(
            {
                "vorbis": base64.b64encode(ogg_vorbis.encode("utf-8")).decode("ascii"),
                "opus": base64.b64encode(ogg_opus.encode("utf-8")).decode("ascii"),
            },
            separators=(",", ":"),
        )
        + ";"
    )
    for marker, value in [
        ("/*APP*/", code),
        ("/*ALPHATAB*/", re.sub(r"</script", r"<\\/script", parser, flags=re.IGNORECASE)),
        ("/*OGG_FALLBACK*/", ogg_fallback),
        ("/*BANK*/", bank_expr),
    ]:
        if app.count(marker) != 1:
            raise ValueError("Invalid app marker " + marker)
        app = app.replace(marker, value)

    if dev:
        app = re.sub(r"(<title\b[^>]*>)", r"\1[DEV] ", app, count=1, flags=re.IGNORECASE)
        head, close, tail = app.rpartition("</body>")
        if not close:
            raise ValueError("Missing document body")
        app = head + source("tools/dev-client.html") + close + tail

    out = root / "dist" / ("genmu-dev.html" if dev else "genmu-standalone.html")
    out.parent.mkdir(exist_ok=True)
    data = app.replace("\n", "\r\n").encode("utf-8")
    digest = hashlib.sha256(data).hexdigest()

    if "--verify" in sys.argv:
        expected = spec.get("sha256")
        if not expected or expected != digest:
            raise ValueError("Unexpected release checksum " + digest)

    if dev:
        # Never publish an incomplete edit. A browser may still be reading
        # the previous HTML on Windows when a new bundle is ready.
        subprocess.run(["node", "--check"], input=code.encode("utf-8"), check=True)
        tmp = out.with_suffix("." + str(os.getpid()) + ".tmp")
        tmp.write_bytes(data)
        for attempt in range(31):
            try:
                tmp.replace(out)
                break
            except PermissionError:
                if attempt == 30:
                    raise
                time.sleep(0.1)
    else:
        out.write_bytes(data)

    print(v, out.relative_to(root).as_posix(), len(data), digest)


if __name__ == "__main__":
    build("--dev" in sys.argv)
