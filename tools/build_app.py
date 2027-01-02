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
    text = read_source("packages/engine/wood228.js")
    m = re.search(r"WOOD228_QUARANTINED\s*=\s*new\s+Set\s*\(\s*\[(.*?)\]\s*\)", text, re.S)
    if not m:
        return set()
    return set(re.findall(r"'([^']+)'", m.group(1)))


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


def render_bank_loader_js() -> str:
    return r"""/* Genmu Fast-Boot Bank Loader, Progress HUD, Offline SW & Tauri v2 Desktop Bridge */
(function(){
 'use strict';
 var curScript=document.currentScript;
 var appSrc=(curScript&&curScript.dataset.app)||'./assets/app.js';
 var manifestUrl=(curScript&&curScript.dataset.manifest)||'./banks/manifest.json';
 var isTauri=Boolean(window.__TAURI_INTERNALS__||window.__TAURI__);
 var isFileProto=location.protocol==='file:';
 var t0=performance.now();

 window.bank=window.bank||{};
 window.__GENMU_SCORES__=window.__GENMU_SCORES__||[];

 function fillSteelAliases(b){
  var own=Object.prototype.hasOwnProperty,enm=Object.prototype.propertyIsEnumerable;
  for(var s=0;s<6;s++){
   for(var f=0;f<=20;f++){
    if(s===5&&f===7)continue;
    for(var l=1;l<=3;l++){
     var k=s+'_'+f+'_'+l;
     if(own.call(b,k))continue;
     var src=null,cf=f;
     for(var d=0;d<=20&&!src;d++){
      var offs=d?[d,-d]:[0];
      for(var oi=0;oi<offs.length&&!src;oi++){
       var nf=f+offs[oi];
       if(nf<0||nf>20||(s===5&&nf===7))continue;
       var ls=[l,2,3,1];
       for(var li=0;li<ls.length;li++){
        var nk=s+'_'+nf+'_'+ls[li];
        if(enm.call(b,nk)&&b[nk]){src=b[nk];cf=nf;break;}
       }
      }
     }
     if(src){
      var e=src.slice();
      e[3]=+(Number(src[3]||0)+(cf-f)*100).toFixed(2);
      Object.defineProperty(b,k,{value:e,enumerable:false,configurable:true});
     }
    }
   }
  }
 }

 function isEnUI(){
  var lang=document.documentElement.dataset.lang;
  if(lang)return lang==='en';
  return !/^zh\b/i.test(navigator.language||'en');
 }

 var resolveReady,rejectReady;
 var readyPromise=new Promise(function(res,rej){resolveReady=res;rejectReady=rej;});

 var state={
  ready:readyPromise,
  readyState:false,
  loadedBytes:0,
  totalBytes:0,
  loadedFiles:0,
  totalFiles:0,
  progress:0,
  manifest:null,
  error:null,
  isReady:function(){return state.readyState;},
  whenReady:function(){return readyPromise;}
 };
 window.GenmuBanks=state;

 /* ---- Sleek non-blocking progress HUD ---- */
 var hud=null,barFill=null,labelEl=null,metaEl=null,dotEl=null,hideTimer=null;
 function ensureHud(){
  if(hud)return hud;
  var style=document.createElement('style');
  style.id='genmu-loader-style';
  style.textContent=
   '#genmu-bank-hud{position:fixed;right:16px;bottom:16px;z-index:9999;min-width:252px;max-width:min(380px,calc(100vw - 32px));'+
   'padding:11px 14px;border-radius:11px;background:rgba(24,27,31,.94);color:#eef1f4;'+
   'border:1px solid rgba(255,190,109,.32);box-shadow:0 12px 34px rgba(0,0,0,.42);'+
   'backdrop-filter:blur(10px);font:12.5px/1.45 "Segoe UI","Microsoft YaHei UI",sans-serif;'+
   'transition:opacity .32s ease,transform .32s ease;pointer-events:auto}'+
   'html[data-ui-theme="light"] #genmu-bank-hud{background:rgba(255,255,255,.95);color:#1b2026;border-color:rgba(180,83,9,.28);box-shadow:0 10px 28px rgba(15,23,42,.16)}'+
   '#genmu-bank-hud.done{border-color:rgba(79,209,165,.45)}'+
   '#genmu-bank-hud.err{border-color:rgba(239,68,68,.55)}'+
   '#genmu-bank-hud.hide{opacity:0;transform:translateY(8px);pointer-events:none}'+
   '#genmu-bank-hud .gh-row{display:flex;align-items:center;gap:8px;justify-content:space-between}'+
   '#genmu-bank-hud .gh-left{display:flex;align-items:center;gap:7px;font-weight:600;white-space:normal}'+
   '#genmu-bank-hud .gh-dot{width:8px;height:8px;border-radius:50%;background:#ffbe6d;flex:none;box-shadow:0 0 8px rgba(255,190,109,.75)}'+
   '#genmu-bank-hud.done .gh-dot{background:#4fd1a5;box-shadow:0 0 8px rgba(79,209,165,.75)}'+
   '#genmu-bank-hud.err .gh-dot{background:#ef4444;box-shadow:none}'+
   '#genmu-bank-hud .gh-meta{font:11.5px Consolas,monospace;color:#a5aeb7;font-variant-numeric:tabular-nums;white-space:nowrap}'+
   'html[data-ui-theme="light"] #genmu-bank-hud .gh-meta{color:#5c6672}'+
   '#genmu-bank-hud .gh-track{margin-top:8px;height:4px;border-radius:99px;background:rgba(255,255,255,.11);overflow:hidden}'+
   'html[data-ui-theme="light"] #genmu-bank-hud .gh-track{background:rgba(15,23,42,.1)}'+
   '#genmu-bank-hud .gh-fill{height:100%;width:0%;border-radius:99px;background:linear-gradient(90deg,#e79c43,#ffd293);transition:width .14s linear}'+
   '#genmu-bank-hud.done .gh-fill{background:linear-gradient(90deg,#34b38a,#6ee7b7)}';
  document.head.appendChild(style);
  hud=document.createElement('div');
  hud.id='genmu-bank-hud';
  hud.setAttribute('role','status');
  hud.setAttribute('aria-live','polite');
  var initLbl=isEnUI()?'Loading acoustic sample banks…':'正在载入原声采样库…';
  hud.innerHTML=
   '<div class="gh-row"><span class="gh-left"><i class="gh-dot"></i><span class="gh-label">'+initLbl+'</span></span>'+
   '<span class="gh-meta">0%</span></div>'+
   '<div class="gh-track"><div class="gh-fill"></div></div>';
  (document.body||document.documentElement).appendChild(hud);
  dotEl=hud.querySelector('.gh-dot');
  labelEl=hud.querySelector('.gh-label');
  metaEl=hud.querySelector('.gh-meta');
  barFill=hud.querySelector('.gh-fill');
  return hud;
 }

 function fmtMB(bytes){return (bytes/(1024*1024)).toFixed(1);}

 function updateHud(customLabel){
  if(!hud)ensureHud();
  var pct=state.totalBytes>0?Math.min(100,Math.round(state.loadedBytes*100/state.totalBytes)):0;
  state.progress=pct/100;
  if(customLabel)labelEl.textContent=customLabel;
  else labelEl.textContent=(isEnUI()?'Loading acoustic banks (':'正在载入原声采样库 (')+state.loadedFiles+'/'+state.totalFiles+')';
  metaEl.textContent=pct+'% · '+fmtMB(state.loadedBytes)+'/'+fmtMB(state.totalBytes)+' MB';
  barFill.style.width=pct+'%';
 }

 function finishHud(){
  if(!hud)return;
  var sec=((performance.now()-t0)/1000).toFixed(2);
  hud.classList.add('done');
  labelEl.textContent=isEnUI()?'Acoustic banks ready':'原声采样库已就绪';
  metaEl.textContent='100% · '+sec+'s';
  barFill.style.width='100%';
  clearTimeout(hideTimer);
  hideTimer=setTimeout(function(){
   if(hud)hud.classList.add('hide');
   setTimeout(function(){if(hud&&hud.parentNode)hud.parentNode.removeChild(hud);},380);
  },1350);
 }

 function failHud(msg){
  ensureHud();
  hud.classList.add('err');
  labelEl.textContent=msg;
  metaEl.textContent='';
 }

 /* ---- Guard audio interactions during the brief initial bank stream ---- */
 var AUDIO_SELECTORS='#play,#audition,#export,#exportMore,#playPart,#playRange,#neck,#showcaseBtn,#showcaseTab,#testRoll,#plain,#soloSlide';
 var pendingReplay=null;

 function guardClick(ev){
  if(state.readyState)return;
  var target=ev.target&&ev.target.closest?ev.target.closest(AUDIO_SELECTORS):null;
  if(!target)return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  ensureHud();
  labelEl.textContent=isEnUI()?'Sample banks almost ready, resuming shortly…':'采样库即将就绪，完成后自动响应…';
  if(!pendingReplay){
   pendingReplay=target;
   readyPromise.then(function(){
    var el=pendingReplay;
    pendingReplay=null;
    if(el&&el.isConnected)el.click();
   }).catch(function(){pendingReplay=null;});
  }
 }

 function guardKeydown(ev){
  if(state.readyState)return;
  if(ev.target&&ev.target.matches&&ev.target.matches('input:not([type=range]),textarea,select'))return;
  if(ev.key===' '||ev.key==='Enter'){
   if(ev.key==='Enter'&&!(ev.target&&ev.target.closest&&ev.target.closest('#grid')))return;
   ev.preventDefault();
   ev.stopImmediatePropagation();
   ensureHud();
   labelEl.textContent=isEnUI()?'Sample banks loading, please wait…':'采样库即将就绪，请稍候…';
  }
 }

 document.addEventListener('click',guardClick,true);
 document.addEventListener('keydown',guardKeydown,true);

 function detachGuards(){
  document.removeEventListener('click',guardClick,true);
  document.removeEventListener('keydown',guardKeydown,true);
 }

 /* ---- Scoped Cache Storage helper (avoids double-downloading banks on visit #1) ---- */
 function openBankCache(cacheName){
  if(isTauri||!cacheName||!/^genmu-banks-[A-Za-z0-9._-]+$/.test(String(cacheName))||!('caches' in window))return Promise.resolve(null);
  return caches.open(cacheName).catch(function(){return null;});
 }

 async function fetchBankItem(item,cacheHandle,onBytes){
  var url='./'+item.file;
  var resp=null;
  if(cacheHandle){
   try{resp=await cacheHandle.match(url);}catch(_){}
  }
  var fromCache=Boolean(resp&&resp.ok);
  if(!fromCache){
   resp=await fetch(url,{cache:'default'});
   if(!resp.ok)throw new Error('Failed to load '+item.file+' ('+resp.status+')');
   if(cacheHandle){
    try{cacheHandle.put(url,resp.clone()).catch(function(){});}catch(_){}
   }
  }
  var text;
  if(!fromCache&&resp.body&&typeof resp.body.getReader==='function'){
   var reader=resp.body.getReader();
   var decoder=new TextDecoder('utf-8');
   var chunks=[];
   while(true){
    var part=await reader.read();
    if(part.done)break;
    onBytes(part.value.byteLength);
    chunks.push(decoder.decode(part.value,{stream:true}));
   }
   chunks.push(decoder.decode());
   text=chunks.join('');
  }else{
   text=await resp.text();
   onBytes(item.size||text.length);
  }
  var parsed=JSON.parse(text);
  Object.assign(window.bank,parsed);
  state.loadedFiles++;
  updateHud();
 }

 async function loadBanksFromManifest(manifest){
  var items=Array.isArray(manifest.banks)?manifest.banks.slice():[];
  state.totalFiles=items.length;
  state.totalBytes=manifest.totalBankBytes||items.reduce(function(acc,it){return acc+(it.size||0);},0);
  if(!items.length){
   state.readyState=true;
   document.documentElement.dataset.banksReady='true';
   detachGuards();
   resolveReady(window.bank);
   window.dispatchEvent(new CustomEvent('genmu:banks-ready',{detail:{count:0,bytes:0,elapsedMs:0}}));
   return;
  }
  ensureHud();
  updateHud();
  var cacheHandle=await openBankCache(manifest.banksCache);
  var queue=items.slice();
  var concurrency=Math.min(4,queue.length);
  var workers=[];
  for(var w=0;w<concurrency;w++){
   workers.push((async function(){
    while(queue.length){
     var item=queue.shift();
     if(!item)break;
     var itemReported=0;
     var itemCap=item.size||0;
     await fetchBankItem(item,cacheHandle,function(delta){
      var next=itemReported+delta;
      var effective=itemCap?Math.min(next,itemCap)-itemReported:delta;
      itemReported=itemCap?Math.min(next,itemCap):next;
      if(effective>0){
       state.loadedBytes+=effective;
       updateHud();
      }
     });
     if(itemCap&&itemReported<itemCap){
      state.loadedBytes+=(itemCap-itemReported);
      updateHud();
     }
    }
   })());
  }
  await Promise.all(workers);
  fillSteelAliases(window.bank);
  state.loadedBytes=state.totalBytes;
  state.progress=1;
  state.readyState=true;
  document.documentElement.dataset.banksReady='true';
  detachGuards();
  finishHud();
  var elapsed=Math.round(performance.now()-t0);
  resolveReady(window.bank);
  window.dispatchEvent(new CustomEvent('genmu:banks-ready',{
   detail:{count:Object.keys(window.bank).length,bytes:state.totalBytes,elapsedMs:elapsed}
  }));
 }

 async function loadBuiltinScores(manifest){
  var scores=Array.isArray(manifest.scores)?manifest.scores:[];
  if(!scores.length)return;
  var results=await Promise.all(scores.map(async function(s){
   var r=await fetch('./'+s.file,{cache:'default'});
   if(!r.ok)throw new Error('Failed to load '+s.file);
   return r.json();
  }));
  window.__GENMU_SCORES__=results;
 }

 function injectAppScript(){
  return new Promise(function(resolve,reject){
   var sc=document.createElement('script');
   sc.src=appSrc;
   sc.onload=function(){resolve();};
   sc.onerror=function(){reject(new Error('Failed to load '+appSrc));};
   document.body.appendChild(sc);
  });
 }

 /* ---- Offline PWA Service Worker registration (browser only; Tauri is already local) ---- */
 function registerServiceWorker(){
  if(isTauri||isFileProto||!('serviceWorker' in navigator))return;
  if(location.protocol!=='https:'&&location.hostname!=='localhost'&&location.hostname!=='127.0.0.1')return;
  window.addEventListener('load',function(){
   navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(function(){});
  });
 }

 /* ---- Tauri v2 Native Desktop Bridge ---- */
 function tauriInvoke(cmd,args){
  if(window.__TAURI__&&window.__TAURI__.core&&typeof window.__TAURI__.core.invoke==='function'){
   return window.__TAURI__.core.invoke(cmd,args||{});
  }
  if(window.__TAURI_INTERNALS__&&typeof window.__TAURI_INTERNALS__.invoke==='function'){
   return window.__TAURI_INTERNALS__.invoke(cmd,args||{});
  }
  return Promise.reject(new Error('Tauri runtime not available'));
 }

 function b64ToBytes(b64){
  var bin=atob(b64);
  var out=new Uint8Array(bin.length);
  for(var i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);
  return out;
 }

 async function blobToB64(blob){
  var buf=blob instanceof Uint8Array?blob:new Uint8Array(await blob.arrayBuffer());
  var chunk=0x8000,parts=[];
  for(var i=0;i<buf.length;i+=chunk){
   parts.push(String.fromCharCode.apply(null,buf.subarray(i,i+chunk)));
  }
  return btoa(parts.join(''));
 }

 function basenameOf(p){
  var parts=String(p||'').split(/[\\/]/);
  return parts[parts.length-1]||'score';
 }

 var projectPaths=new WeakMap();
 var desktopProjectQueues=new WeakMap();
 var desktopPathQueues=new Map();
 var launchFileConsumed=false;
 var framelessInitialized=false;

 function normalizeDesktopPathKey(rawPath){
  var s=String(rawPath||'').trim().replace(/\\/g,'/');
  if(!s)return '__default__';
  return /^[a-zA-Z]:\//.test(s)?s.toLowerCase():s;
 }

 function enqueueDesktopMap(map,key,task){
  var k=normalizeDesktopPathKey(key);
  var prev=map.get(k)||Promise.resolve();
  var next=prev.catch(function(){}).then(task);
  var tail=next.then(function(){},function(){});
  map.set(k,tail);
  tail.finally(function(){if(map.get(k)===tail)map.delete(k);});
  return next;
 }

 function enqueueDesktopWeak(weakMap,obj,task){
  if(!obj||(typeof obj!=='object'&&typeof obj!=='function')){
   return Promise.resolve().then(task);
  }
  var prev=weakMap.get(obj)||Promise.resolve();
  var next=prev.catch(function(){}).then(task);
  var tail=next.then(function(){},function(){});
  weakMap.set(obj,tail);
  tail.finally(function(){if(weakMap.get(obj)===tail)weakMap.delete(obj);});
  return next;
 }

 function libraryQueueKey(fileName,content){
  try{
   var parsed=JSON.parse(String(content||''));
   if(parsed&&typeof parsed.scoreId==='string'&&parsed.scoreId.trim()){
    return 'library_score:'+parsed.scoreId.trim();
   }
  }catch(_){}
  return 'library_file:'+String(fileName||'untitled.genmu.json').trim().toLowerCase();
 }

 var WIN_MAX_SVG='<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1"/></svg>';
 var WIN_RESTORE_SVG='<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><rect x="1.8" y="3.4" width="6.6" height="6.6" rx="0.9"/><path d="M3.8 3.4V2.5a.9.9 0 0 1 .9-.9h4.6a.9.9 0 0 1 .9.9v4.6a.9.9 0 0 1-.9.9h-.9"/></svg>';
 var INTERACTIVE_HEADER_SELECTOR='button, a, input, select, textarea, summary, details, [role="button"], .menu, .menuBar, .viewSwitch, #panelToggles, #winControls';

 function getTauriWindow(){
  try{
   if(window.__TAURI__&&window.__TAURI__.window&&typeof window.__TAURI__.window.getCurrentWindow==='function'){
    return window.__TAURI__.window.getCurrentWindow();
   }
   if(window.__TAURI__&&window.__TAURI__.webviewWindow&&typeof window.__TAURI__.webviewWindow.getCurrentWebviewWindow==='function'){
    return window.__TAURI__.webviewWindow.getCurrentWebviewWindow();
   }
  }catch(_){}
  return null;
 }

 function initFramelessWindow(){
  if(framelessInitialized)return;
  var winControls=document.getElementById('winControls');
  if(!winControls)return;
  framelessInitialized=true;

  document.documentElement.dataset.desktopApp='tauri';
  document.documentElement.dataset.desktopFrameless='1';
  winControls.hidden=false;

  var appWindow=getTauriWindow();
  var btnMin=document.getElementById('winMin');
  var btnMax=document.getElementById('winMax');
  var btnClose=document.getElementById('winClose');
  var lastMaximized=false;

  function applyWindowControlUI(isMax){
   lastMaximized=Boolean(isMax);
   var isEn=document.documentElement.dataset.lang==='en';
   document.documentElement.dataset.desktopMaximized=lastMaximized?'1':'0';
   winControls.setAttribute('aria-label',isEn?'Window controls':'窗口控制');
   if(btnMin){
    var minLbl=isEn?'Minimize':'最小化';
    btnMin.title=minLbl;
    btnMin.setAttribute('aria-label',minLbl);
   }
   if(btnMax){
    var maxLbl=lastMaximized?(isEn?'Restore':'还原'):(isEn?'Maximize':'最大化');
    btnMax.title=maxLbl;
    btnMax.setAttribute('aria-label',maxLbl);
    btnMax.innerHTML=lastMaximized?WIN_RESTORE_SVG:WIN_MAX_SVG;
   }
   if(btnClose){
    var closeLbl=isEn?'Close':'关闭';
    btnClose.title=closeLbl;
    btnClose.setAttribute('aria-label',closeLbl);
   }
  }

  function syncMaximizedState(){
   var win=appWindow||getTauriWindow();
   if(!win||typeof win.isMaximized!=='function'){
    applyWindowControlUI(lastMaximized);
    return Promise.resolve(lastMaximized);
   }
   return Promise.resolve(win.isMaximized()).then(function(isMax){
    applyWindowControlUI(Boolean(isMax));
    return Boolean(isMax);
   }).catch(function(){return lastMaximized;});
  }

  applyWindowControlUI(false);
  syncMaximizedState();

  if(typeof MutationObserver==='function'){
   try{
    new MutationObserver(function(){applyWindowControlUI(lastMaximized);}).observe(
     document.documentElement,
     {attributes:true,attributeFilter:['data-lang']}
    );
   }catch(_){}
  }

  if(btnMin){
   btnMin.addEventListener('click',function(){
    var win=appWindow||getTauriWindow();
    if(win&&typeof win.minimize==='function')Promise.resolve(win.minimize()).catch(function(){});
   });
  }

  if(btnMax){
   btnMax.addEventListener('click',function(){
    var win=appWindow||getTauriWindow();
    if(win&&typeof win.toggleMaximize==='function'){
     Promise.resolve(win.toggleMaximize()).then(syncMaximizedState).catch(function(){});
    }
   });
  }

  if(btnClose){
   btnClose.addEventListener('click',function(){
    var win=appWindow||getTauriWindow();
    if(win&&typeof win.close==='function')Promise.resolve(win.close()).catch(function(){});
   });
  }

  if(appWindow&&typeof appWindow.onResized==='function'){
   var resizeRaf=0;
   Promise.resolve(appWindow.onResized(function(){
    if(resizeRaf)return;
    resizeRaf=requestAnimationFrame(function(){
     resizeRaf=0;
     syncMaximizedState();
    });
   })).catch(function(){});
  }

  var header=document.querySelector('header');
  if(header){
   header.setAttribute('data-tauri-drag-region','deep');
   var nav=header.querySelector('nav');
   if(nav)nav.setAttribute('data-tauri-drag-region','deep');
   var dragTargets=header.querySelectorAll('.spacer, .brand, .headerCenter');
   for(var i=0;i<dragTargets.length;i++){
    dragTargets[i].setAttribute('data-tauri-drag-region','deep');
   }
   var noDragTargets=header.querySelectorAll('.menuBar, .viewSwitch, #panelToggles, #winControls, #title, details.menu');
   for(var m=0;m<noDragTargets.length;m++){
    noDragTargets[m].setAttribute('data-tauri-drag-region','false');
   }

   header.addEventListener('mousedown',function(ev){
    if(ev.button!==0)return;
    if(ev.target&&ev.target.closest&&ev.target.closest(INTERACTIVE_HEADER_SELECTOR))return;
    var hasNativeDrag=Boolean(window.__TAURI_INTERNALS__&&typeof window.__TAURI_INTERNALS__.invoke==='function');
    if(hasNativeDrag)return;
    var win=appWindow||getTauriWindow();
    if(!win)return;
    ev.preventDefault();
    if(ev.detail===2){
     if(typeof win.toggleMaximize==='function'){
      Promise.resolve(win.toggleMaximize()).then(syncMaximizedState).catch(function(){});
     }
    }else if(ev.detail===1){
     if(typeof win.startDragging==='function'){
      Promise.resolve(win.startDragging()).catch(function(){});
     }
    }
   });
  }
 }

 function resolveActiveProject(proj){
  if(proj&&typeof proj==='object')return proj;
  if(window.__gtpHost&&typeof window.__gtpHost.getProject==='function'){
   try{
    var hp=window.__gtpHost.getProject();
    if(hp&&typeof hp==='object')return hp;
   }catch(_){}
  }
  if(window.project&&typeof window.project==='object')return window.project;
  try{
   if(typeof project!=='undefined'&&project&&typeof project==='object')return project;
  }catch(_){}
  return null;
 }

 function serializeProjectText(proj,content){
  if(content!=null)return String(content);
  if(!proj)return '';
  if(typeof window.syncActiveTrack==='function'&&Array.isArray(proj.tracks)){
   try{window.syncActiveTrack(proj);}catch(_){}
  }
  return JSON.stringify(proj);
 }

 function defaultScoreFileName(defaultName,proj){
  var raw=String(defaultName||(proj&&proj.title)||'untitled').trim()||'untitled';
  return /\.genmu\.json$/i.test(raw)?raw:(raw.replace(/\.json$/i,'')+'.genmu.json');
 }

 async function waitForAlphaTab(timeoutMs){
  var deadline=Date.now()+(timeoutMs||8000);
  while(typeof window.alphaTab==='undefined'&&Date.now()<deadline){
   await new Promise(function(r){setTimeout(r,25);});
  }
 }

 function openValidatedProject(proj,path){
  var validProj=typeof window.validate==='function'?window.validate(proj):proj;
  if(path)projectPaths.set(validProj,path);
  if(window.__gtpHost&&typeof window.__gtpHost.openProject==='function'){
   window.__gtpHost.openProject(validProj);
   return validProj;
  }
  if(window.scoreTabs&&typeof window.scoreTabs.open==='function'){
   window.scoreTabs.open(validProj);
   return validProj;
  }
  try{
   if(typeof scoreTabs!=='undefined'&&scoreTabs&&typeof scoreTabs.open==='function'){
    scoreTabs.open(validProj);
    return validProj;
   }
  }catch(_){}
  return null;
 }

 var DesktopBridge={
  isDesktop:isTauri,
  isFrameless:isTauri,
  invoke:tauriInvoke,
  getCurrentWindow:getTauriWindow,
  initFramelessWindow:initFramelessWindow,
  minimize:function(){
   var win=getTauriWindow();
   return win&&typeof win.minimize==='function'?Promise.resolve(win.minimize()):Promise.resolve();
  },
  toggleMaximize:function(){
   var win=getTauriWindow();
   return win&&typeof win.toggleMaximize==='function'?Promise.resolve(win.toggleMaximize()):Promise.resolve();
  },
  isMaximized:function(){
   var win=getTauriWindow();
   return win&&typeof win.isMaximized==='function'?Promise.resolve(win.isMaximized()):Promise.resolve(false);
  },
  closeWindow:function(){
   var win=getTauriWindow();
   return win&&typeof win.close==='function'?Promise.resolve(win.close()):Promise.resolve();
  },
  startDragging:function(){
   var win=getTauriWindow();
   return win&&typeof win.startDragging==='function'?Promise.resolve(win.startDragging()):Promise.resolve();
  },
  getLaunchFile:function(){return isTauri?tauriInvoke('get_launch_file'):Promise.resolve(null);},
  readLocalFileB64:function(path){return tauriInvoke('read_local_file_b64',{path:path});},
  writeLocalFileText:function(path,content){
   var targetPath=String(path||'');
   var payload=String(content==null?'':content);
   return enqueueDesktopMap(desktopPathQueues,targetPath,function(){
    return tauriInvoke('write_local_file_text',{path:targetPath,content:payload});
   });
  },
  getLibraryDir:function(){return isTauri?tauriInvoke('get_library_dir'):Promise.resolve(null);},
  listLibraryScores:function(){return isTauri?tauriInvoke('list_library_scores'):Promise.resolve([]);},
  saveLibraryScore:function(fileName,content){
   var safeName=String(fileName||'untitled.genmu.json');
   var payload=String(content==null?'':content);
   var key=libraryQueueKey(safeName,payload);
   return enqueueDesktopMap(desktopPathQueues,key,function(){
    return tauriInvoke('save_library_score',{
     fileName:safeName,
     content:payload
    });
   });
  },
  deleteLibraryScore:function(path){return tauriInvoke('delete_library_score',{path:String(path||'')});},
  openLibraryDir:function(){
   if(!isTauri)return Promise.resolve(false);
   return tauriInvoke('open_library_dir').then(function(){return true;});
  },
  getProjectPath:function(proj){
   var target=arguments.length>0?proj:resolveActiveProject(null);
   return target&&typeof target==='object'?(projectPaths.get(target)||null):null;
  },
  setProjectPath:function(proj,path){
   if(!proj||typeof proj!=='object')return;
   if(path)projectPaths.set(proj,String(path));
   else projectPaths.delete(proj);
  },
  saveInPlace:function(defaultName,content,proj){
   if(!isTauri)return Promise.resolve({saved:false,unsupported:true,path:'',fileName:''});
   var targetProj=resolveActiveProject(proj);
   var payload=serializeProjectText(targetProj,content);
   var safeName=defaultScoreFileName(defaultName,targetProj);
   return enqueueDesktopWeak(desktopProjectQueues,targetProj,async function(){
    var localPath=targetProj?projectPaths.get(targetProj):null;
    if(localPath){
     await DesktopBridge.writeLocalFileText(localPath,payload);
     return {
      saved:true,
      path:localPath,
      fileName:basenameOf(localPath),
      location:'inplace'
     };
    }
    var res=await DesktopBridge.saveLibraryScore(safeName,payload);
    if(res&&res.saved&&res.path){
     if(targetProj)projectPaths.set(targetProj,res.path);
     return {
      saved:true,
      path:res.path,
      fileName:res.fileName||basenameOf(res.path),
      location:'library'
     };
    }
    return {saved:false,path:'',fileName:'',location:'library'};
   });
  },
  saveAs:function(defaultName,content,proj){
   if(!isTauri)return Promise.resolve({saved:false,cancelled:false,unsupported:true,path:'',fileName:''});
   var targetProj=resolveActiveProject(proj);
   var payload=serializeProjectText(targetProj,content);
   var suggested=defaultScoreFileName(defaultName,targetProj);
   return enqueueDesktopWeak(desktopProjectQueues,targetProj,async function(){
    var res=await tauriInvoke('save_score_as_dialog',{defaultName:suggested,content:payload});
    if(res&&res.saved&&res.path){
     if(targetProj)projectPaths.set(targetProj,res.path);
     return {
      saved:true,
      cancelled:false,
      path:res.path,
      fileName:res.fileName||basenameOf(res.path)
     };
    }
    return {
     saved:false,
     cancelled:res?Boolean(res.cancelled!==false):true,
     path:'',
     fileName:''
    };
   });
  },
  exportFileDialog:async function(blob,defaultName,opts){
   if(!isTauri)return {saved:false,cancelled:false,unsupported:true,path:'',fileName:''};
   var dataB64=await blobToB64(blob);
   var res=await tauriInvoke('export_file_as_dialog',{
    defaultName:String(defaultName||'export.wav'),
    dataB64:dataB64,
    filterName:(opts&&opts.filterName)||null,
    extensions:Array.isArray(opts&&opts.extensions)?opts.extensions:null
   });
   if(res&&res.saved&&res.path){
    return {
     saved:true,
     cancelled:false,
     path:res.path,
     fileName:res.fileName||basenameOf(res.path)
    };
   }
   return {
    saved:false,
    cancelled:res?Boolean(res.cancelled!==false):true,
    path:'',
    fileName:''
   };
  },
  pickExportDir:async function(defaultDir){
   if(!isTauri)return null;
   return tauriInvoke('pick_export_dir_dialog',{defaultDir:defaultDir||null});
  },
  writeExportFileInDir:async function(dirPath,fileName,blob){
   if(!isTauri)return {saved:false,unsupported:true,path:'',fileName:''};
   var dataB64=await blobToB64(blob);
   var res=await tauriInvoke('write_export_file_in_dir',{
    dirPath:String(dirPath||''),
    fileName:String(fileName||'export.wav'),
    dataB64:dataB64
   });
   return {
    saved:Boolean(res&&res.saved),
    path:(res&&res.path)||'',
    fileName:(res&&res.fileName)||basenameOf((res&&res.path)||fileName)
   };
  },
  openExportDir:async function(dirPath){
   if(!isTauri||!dirPath)return false;
   await tauriInvoke('open_export_dir',{dirPath:String(dirPath)});
   return true;
  },
  importToLibrary:function(proj,opts){
   if(!isTauri)return Promise.resolve({saved:false,unsupported:true,path:'',fileName:''});
   var targetProj=resolveActiveProject(proj);
   if(!targetProj)return Promise.resolve({saved:false,path:'',fileName:''});
   var payload=serializeProjectText(targetProj,opts&&opts.content!=null?opts.content:null);
   var fileName=defaultScoreFileName(opts&&opts.fileName,targetProj);
   return enqueueDesktopWeak(desktopProjectQueues,targetProj,async function(){
    var res=await DesktopBridge.saveLibraryScore(fileName,payload);
    if(res&&res.saved&&res.path){
     projectPaths.set(targetProj,res.path);
     return {
      saved:true,
      path:res.path,
      fileName:res.fileName||basenameOf(res.path),
      location:'library'
     };
    }
    return {saved:false,path:'',fileName:''};
   });
  },
  openLocalPath:async function(path){
   if(!isTauri||!path)return false;
   var name=basenameOf(path);
   var b64=await DesktopBridge.readLocalFileB64(path);
   var bytes=b64ToBytes(b64);
   if(/\.json$/i.test(name)){
    var text=new TextDecoder('utf-8').decode(bytes);
    var parsed=JSON.parse(text);
    if(openValidatedProject(parsed,path)){
     if(typeof window.notify==='function')window.notify(isEnUI()?'Opened local project: '+name:'已打开本地工程：'+name);
     return true;
    }
   }
   await waitForAlphaTab(8000);
   var fileObj=new File([bytes],name,{type:'application/octet-stream'});
   if(typeof window.importScoreFile==='function'){
    await window.importScoreFile(fileObj);
    return true;
   }
   var input=document.getElementById('file');
   if(input&&typeof DataTransfer!=='undefined'){
    var dt=new DataTransfer();
    dt.items.add(fileObj);
    input.files=dt.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
    return true;
   }
   return false;
  },
  consumeLaunchFile:async function(handler){
   if(!isTauri||launchFileConsumed)return false;
   launchFileConsumed=true;
   var path=await DesktopBridge.getLaunchFile();
   if(!path)return false;
   if(/\.json$/i.test(path)){
    return DesktopBridge.openLocalPath(path);
   }
   var name=basenameOf(path);
   var b64=await DesktopBridge.readLocalFileB64(path);
   var bytes=b64ToBytes(b64);
   await waitForAlphaTab(8000);
   if(typeof handler==='function'){
    await handler(new File([bytes],name,{type:'application/octet-stream'}),path);
    return true;
   }
   return DesktopBridge.openLocalPath(path);
  }
 };
 window.GenmuDesktop=DesktopBridge;

 function wireDesktopDragDrop(){
  if(!isTauri)return;
  var evApi=window.__TAURI__&&window.__TAURI__.event;
  if(!evApi||typeof evApi.listen!=='function')return;
  var SCORE_EXT=/\.(gp|gp3|gp4|gp5|gpx|gp7|gp8|musicxml|xml|mxl|json)$/i;
  function setDropVisual(show){
   var ov=document.getElementById('dropOverlay')||document.querySelector('.pk-drop-overlay');
   if(ov){
    ov.hidden=!show;
    ov.classList.toggle('show',!!show);
    ov.classList.toggle('visible',!!show);
   }
  }
  evApi.listen('tauri://drag-enter',function(ev){
   var paths=(ev&&ev.payload&&Array.isArray(ev.payload.paths))?ev.payload.paths:[];
   if(!paths.length||paths.some(function(p){return SCORE_EXT.test(p);})){
    setDropVisual(true);
   }
  }).catch(function(){});
  evApi.listen('tauri://drag-leave',function(){
   setDropVisual(false);
  }).catch(function(){});
  evApi.listen('tauri://drag-drop',function(ev){
   setDropVisual(false);
   var paths=(ev&&ev.payload&&Array.isArray(ev.payload.paths))?ev.payload.paths:[];
   if(!paths.length)return;
   var target=paths.find(function(p){return SCORE_EXT.test(p);});
   if(!target){
    if(typeof window.notify==='function'){
     window.notify(isEnUI()?'Unsupported format. Drop a .gp, .musicxml, or .genmu.json score file.':'不支持的文件格式，请拖入 .gp / .musicxml / .genmu.json 曲谱文件。');
    }
    return;
   }
   DesktopBridge.openLocalPath(target).catch(function(err){
    if(typeof window.notify==='function'){
     window.notify((isEnUI()?'Drag-drop import failed: ':'拖入导入失败：')+String(err&&err.message||err));
    }
   });
  }).catch(function(){});
 }

 function wireDesktopIntegration(){
  if(!isTauri)return;
  document.documentElement.dataset.desktopApp='tauri';
  initFramelessWindow();
  wireDesktopDragDrop();
  if(typeof window.__v2Save!=='function'){
   document.addEventListener('click',function(ev){
    var saveBtn=ev.target&&ev.target.closest?ev.target.closest('#save'):null;
    if(!saveBtn)return;
    var proj=resolveActiveProject(null);
    if(!proj)return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    DesktopBridge.saveInPlace(defaultScoreFileName(null,proj),null,proj).then(function(res){
     if(res&&res.saved){
      if(window.__gtpHost&&typeof window.__gtpHost.markSaved==='function')window.__gtpHost.markSaved();
      if(typeof window.notify==='function'){
       window.notify((isEnUI()?'Saved: ':'已保存：')+(res.fileName||basenameOf(res.path)));
      }
     }
    }).catch(function(err){
     if(typeof window.notify==='function'){
      window.notify((isEnUI()?'Save failed: ':'保存失败：')+String(err));
     }
    });
   },true);
  }

  if(!launchFileConsumed){
   DesktopBridge.consumeLaunchFile(window.importScoreFile).catch(function(){});
  }
 }

 /* ---- Main fast-boot sequence ---- */
 if(isTauri){
  if(document.readyState==='loading'){
   document.addEventListener('DOMContentLoaded',initFramelessWindow,{once:true});
  }else{
   initFramelessWindow();
  }
 }
 registerServiceWorker();

 (async function boot(){
  if(isFileProto){
   failHud(
    'Split-asset app requires HTTP / PWA / Desktop. For offline double-click, open dist/genmu-standalone.html ' +
    '(分包版需通过 HTTP / PWA / 桌面端打开；离线双击请打开 dist/genmu-standalone.html)'
   );
   rejectReady(new Error('file:// protocol blocks fetch() for split sample banks'));
   return;
  }
  try{
   var mResp=await fetch(manifestUrl,{cache:'no-cache'});
   if(!mResp.ok)throw new Error('Manifest HTTP '+mResp.status);
   var manifest=await mResp.json();
   state.manifest=manifest;

   /* Start loading sample banks in parallel immediately */
   var bankJob=loadBanksFromManifest(manifest);

   /* Load small builtin scores (if configured) before executing app.js */
   await loadBuiltinScores(manifest);

   var waitAll=new URLSearchParams(location.search).get('waitBanks')==='1';
   if(waitAll)await bankJob;

   /* Boot app.js so score/UI is interactive in < 0.3s while banks finish streaming */
   await injectAppScript();
   wireDesktopIntegration();

   if(!waitAll)await bankJob;
  }catch(err){
   state.error=err;
   detachGuards();
   failHud((isEnUI()?'Failed to load sample banks: ':'采样库载入失败：')+(err&&err.message?err.message:String(err)));
   rejectReady(err);
  }
 })();
})();
"""


def render_sw_js(
    shell_cache: str,
    banks_cache: str,
    shell_urls: list[str],
    bank_urls: list[str],
) -> str:
    return (
        "/* Genmu Hardened Offline Service Worker (auto-generated by tools/build_app.py) */\n"
        f"const SHELL_CACHE = {json.dumps(shell_cache)};\n"
        f"const BANKS_CACHE = {json.dumps(banks_cache)};\n"
        f"const SHELL_URLS = {json.dumps(shell_urls, ensure_ascii=False, indent=2)};\n"
        f"const BANK_URLS = {json.dumps(bank_urls, ensure_ascii=False, indent=2)};\n"
        """
const ALLOWED_SHELL_PATHS = new Set(SHELL_URLS.map((u) => new URL(u, self.location.href).pathname));
const ALLOWED_BANK_PATHS = new Set(BANK_URLS.map((u) => new URL(u, self.location.href).pathname));
const MANIFEST_PATH = new URL('./banks/manifest.json', self.location.href).pathname;
const INDEX_URL = new URL('./index.html', self.location.href).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, BANKS_CACHE]);
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith('genmu-') && !keep.has(k))
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'WARM_BANKS') {
    event.waitUntil((async () => {
      const cache = await caches.open(BANKS_CACHE);
      for (const url of BANK_URLS) {
        const hit = await cache.match(url);
        if (!hit) {
          try {
            const resp = await fetch(url);
            if (resp && resp.ok && resp.type === 'basic') await cache.put(url, resp);
          } catch (_) {}
        }
      }
    })());
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 1. banks/manifest.json: Network-First so bank updates propagate immediately
  if (url.pathname === MANIFEST_PATH) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const fresh = await fetch(req, { cache: 'no-cache' });
        if (fresh && fresh.ok && fresh.type === 'basic') {
          cache.put(req, fresh.clone()).catch(() => {});
        }
        return fresh;
      } catch (err) {
        const fallback = await cache.match(req);
        if (fallback) return fallback;
        throw err;
      }
    })());
    return;
  }

  // 2. Allowlisted sample banks: Cache-First strictly scoped to BANKS_CACHE
  if (ALLOWED_BANK_PATHS.has(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(BANKS_CACHE);
      const cached = await cache.match(req);
      if (cached) return cached;
      const resp = await fetch(req);
      if (resp && resp.ok && resp.type === 'basic') {
        cache.put(req, resp.clone()).catch(() => {});
      }
      return resp;
    })());
    return;
  }

  // 3. Allowlisted shell assets: Cache-First strictly scoped to SHELL_CACHE
  if (ALLOWED_SHELL_PATHS.has(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      const ignoreSearch = url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
      const cached = await cache.match(req, { ignoreSearch });
      if (cached) return cached;
      const resp = await fetch(req);
      if (resp && resp.ok && resp.type === 'basic') {
        cache.put(req, resp.clone()).catch(() => {});
      }
      return resp;
    })());
    return;
  }

  // 4. Offline navigation fallback only (never cache arbitrary non-allowlisted URLs)
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        return await fetch(req);
      } catch (err) {
        const cache = await caches.open(SHELL_CACHE);
        const fallback = await cache.match(INDEX_URL);
        if (fallback) return fallback;
        throw err;
      }
    })());
  }
});
"""
    )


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
                "sha256": digest[:16],
            }
        )

    # Clean stale bank files if instrument.json removed any
    for existing in banks_dir.iterdir():
        if existing.is_file() and existing.name not in expected_bank_files:
            existing.unlink()

    # 8. Write bank-loader.js
    bank_loader_path = assets_dir / "bank-loader.js"
    write_text_if_changed(bank_loader_path, render_bank_loader_js())

    # 9. Compute content-addressed cache names
    shell_hasher = hashlib.sha256()
    for p in (
        index_path,
        app_css_path,
        app_js_path,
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
        "./assets/alphatab.min.js",
        "./assets/ogg-vorbis-decoder.min.js",
        "./assets/ogg-opus-decoder.min.js",
        "./assets/bank-loader.js",
        "./banks/manifest.json",
        "./icons/icon.svg",
        "./icons/icon-192.png",
        "./icons/icon-512.png",
    ] + [f"./{s['file']}" for s in score_entries]
    bank_urls = [f"./{b['file']}" for b in bank_entries]

    sw_path = out_dir / "sw.js"
    write_text_if_changed(sw_path, render_sw_js(shell_cache, banks_cache, shell_urls, bank_urls))

    # 11. Optional Node syntax validation for generated JS artifacts
    if check_js:
        for js_file in (app_js_path, bank_loader_path, sw_path):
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
