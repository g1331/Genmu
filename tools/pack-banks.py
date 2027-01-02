#!/usr/bin/env python3
"""Pack & slim Genmu wood228 audio banks into native binaries + release tarball.

Reads local `assets/banks/*.json`, retains only the 8 active `wood228` banks:
  - `steel`: drops all 192 officially quarantined entries from `packages/instrument/official-wood228.json`
  - `bass`: full (140 samples)
  - `body`: full (34 samples)
  - `contact`: full (24 samples)
  - `hammer`: full (18 samples)
  - `microphone-and-mutes`: keeps only `mu_*` (378 samples), drops `air_*`
  - `wood228-harmonics`: full (54 samples)
  - `wood228-room`: first-party CC0 1.0 3D wood-studio IR from `assets/ir/room_wood228.pcm` (1 impulse response)

Decodes Base64 payloads to native `.ogg` / `.opus` / `.wav` / `.pcm` files under
gitignored `assets/banks-bin/` alongside lightweight `banks-meta.json`, produces
a deterministic `dist/releases/genmu-banks-v<version>.tar.gz` archive, and writes
Git-tracked `assets/banks-manifest.json`.
"""
from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import io
import json
import re
import shutil
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

ACTIVE_BANKS = [
    "steel",
    "bass",
    "body",
    "contact",
    "hammer",
    "microphone-and-mutes",
    "wood228-harmonics",
    "wood228-room",
]

DEAD_BANKS = [
    "artificial",
    "contact227",
    "natural",
    "treble",
]

DEFAULT_RELEASE_BASE = "https://github.com/g1331/Genmu/releases/download"
RETIRED_OPENAIR_ROOM_SHA256 = "467344445e9d3f8003f2e7e9adaf1dcaf495407d09560cf8b25d296b2f3de0d9"


def load_first_party_wood228_room(root: Path = ROOT) -> tuple[bytes, dict]:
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
        raise ValueError("Refusing to pack retired OpenAIR room_wood228.pcm")
    return pcm_bytes, meta


def load_quarantined_ids(root: Path = ROOT) -> set[str]:
    profile_path = root / "packages" / "instrument" / "official-wood228.json"
    data = json.loads(profile_path.read_text(encoding="utf-8-sig"))
    raw_ids = data.get("quarantined")
    if not isinstance(raw_ids, list) or not all(isinstance(x, str) for x in raw_ids):
        raise ValueError("Could not locate valid quarantined[] list in packages/instrument/official-wood228.json")
    ids = set(raw_ids)
    if len(ids) != 192:
        raise ValueError(f"Expected 192 quarantined entries in official-wood228.json, found {len(ids)}")
    return ids


def detect_audio_ext(raw: bytes) -> str:
    if raw[:4] == b"OggS":
        if b"OpusHead" in raw[:64]:
            return ".opus"
        return ".ogg"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WAVE":
        return ".wav"
    if raw[:4] == b"RIFF":
        return ".wav"
    return ".pcm"


def sanitize_filename(key: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9._-]+", key):
        raise ValueError(f"Unsafe sample key for filename: {key!r}")
    return key


def write_deterministic_targz(src_dir: Path, out_tar_gz: Path) -> tuple[int, str]:
    """Create a reproducible gzipped tar archive from `src_dir` with normalized metadata."""
    out_tar_gz.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_tar_gz.with_suffix(out_tar_gz.suffix + ".tmp")

    all_paths = sorted(
        (p for p in src_dir.rglob("*") if p.is_file()),
        key=lambda p: p.relative_to(src_dir).as_posix(),
    )

    with tmp_path.open("wb") as raw_f:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw_f, compresslevel=6, mtime=0) as gz:
            with tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as tf:
                seen_dirs: set[str] = set()
                for file_path in all_paths:
                    rel = file_path.relative_to(src_dir).as_posix()
                    parent = Path(rel).parent.as_posix()
                    if parent not in ("", ".") and parent not in seen_dirs:
                        seen_dirs.add(parent)
                        dinfo = tarfile.TarInfo(name=parent)
                        dinfo.type = tarfile.DIRTYPE
                        dinfo.mode = 0o755
                        dinfo.uid = 0
                        dinfo.gid = 0
                        dinfo.uname = ""
                        dinfo.gname = ""
                        dinfo.mtime = 0
                        tf.addfile(dinfo)

                    payload = file_path.read_bytes()
                    tinfo = tarfile.TarInfo(name=rel)
                    tinfo.size = len(payload)
                    tinfo.mode = 0o644
                    tinfo.uid = 0
                    tinfo.gid = 0
                    tinfo.uname = ""
                    tinfo.gname = ""
                    tinfo.mtime = 0
                    tf.addfile(tinfo, io.BytesIO(payload))

    tmp_path.replace(out_tar_gz)

    h = hashlib.sha256()
    total = 0
    with out_tar_gz.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            total += len(chunk)
            h.update(chunk)
    return total, h.hexdigest()


def pack_banks(
    banks_src: Path,
    banks_bin: Path,
    releases_dir: Path,
    manifest_out: Path,
    release_url: str | None = None,
) -> dict:
    spec = json.loads((ROOT / "instrument.json").read_text(encoding="utf-8-sig"))
    version = str(spec["version"]).strip()
    engine = str(spec.get("engine") or "wood228").strip()
    quarantined = load_quarantined_ids(ROOT)

    # Measure original 12 bank JSON footprint for reporting
    orig_json_bytes = 0
    for name in ACTIVE_BANKS + DEAD_BANKS:
        p = banks_src / f"{name}.json"
        if p.exists():
            orig_json_bytes += p.stat().st_size

    # Rebuild banks-bin cleanly via staging swap so partial failures never corrupt existing data
    staging = banks_bin.parent / f".{banks_bin.name}.staging"
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(parents=True, exist_ok=True)

    meta_banks: dict[str, dict] = {}
    manifest_banks: list[dict] = []
    total_entries = 0
    total_audio_bytes = 0
    steel_quarantined_removed = 0
    mutes_air_removed = 0

    for bank_name in ACTIVE_BANKS:
        bank_dir = staging / bank_name
        bank_dir.mkdir(parents=True, exist_ok=True)

        entries_meta: dict[str, list] = {}
        bank_bytes = 0
        formats: set[str] = set()

        if bank_name == "wood228-room":
            pcm_bytes, ir_meta = load_first_party_wood228_room(ROOT)
            rel_file = "wood228-room/room_wood228.pcm"
            (bank_dir / "room_wood228.pcm").write_bytes(pcm_bytes)
            entries_meta["room_wood228"] = [
                int(ir_meta["sampleRate"]),
                float(ir_meta["peak"]),
                int(ir_meta["frames"]),
                int(ir_meta.get("cents", 0)),
                rel_file,
                str(ir_meta["label"]),
            ]
            formats.add("pcm")
            bank_bytes = len(pcm_bytes)
            total_audio_bytes += bank_bytes
            total_entries += 1
        else:
            src_path = banks_src / f"{bank_name}.json"
            if not src_path.exists():
                raise FileNotFoundError(f"Missing source audio bank JSON: {src_path}")
            raw_bank = json.loads(src_path.read_text(encoding="utf-8-sig"))
            if not isinstance(raw_bank, dict) or not raw_bank:
                raise ValueError(f"Invalid or empty audio bank JSON: {src_path}")

            for key in sorted(raw_bank.keys()):
                if bank_name == "steel" and key in quarantined:
                    steel_quarantined_removed += 1
                    continue
                if bank_name == "microphone-and-mutes" and not key.startswith("mu_"):
                    mutes_air_removed += 1
                    continue

                rec = raw_bank[key]
                if not isinstance(rec, list) or len(rec) < 5 or not isinstance(rec[4], str):
                    raise ValueError(f"Unexpected entry format in {bank_name}.json for key {key!r}")

                audio_bytes = base64.b64decode(rec[4])
                ext = detect_audio_ext(audio_bytes)
                formats.add(ext.lstrip("."))
                fname = sanitize_filename(key) + ext
                rel_file = f"{bank_name}/{fname}"
                (bank_dir / fname).write_bytes(audio_bytes)

                meta_rec = list(rec)
                meta_rec[4] = rel_file
                entries_meta[key] = meta_rec

                bank_bytes += len(audio_bytes)
                total_audio_bytes += len(audio_bytes)
                total_entries += 1

        meta_banks[bank_name] = {
            "count": len(entries_meta),
            "audioBytes": bank_bytes,
            "formats": sorted(formats),
            "entries": entries_meta,
        }
        manifest_banks.append(
            {
                "name": bank_name,
                "entries": len(entries_meta),
                "audioBytes": bank_bytes,
                "formats": sorted(formats),
            }
        )

    banks_meta = {
        "schemaVersion": 1,
        "version": version,
        "engine": engine,
        "banksOrder": ACTIVE_BANKS,
        "entryCount": total_entries,
        "totalAudioBytes": total_audio_bytes,
        "banks": meta_banks,
    }
    meta_json_bytes = (
        json.dumps(banks_meta, ensure_ascii=False, separators=(",", ":")) + "\n"
    ).encode("utf-8")
    (staging / "banks-meta.json").write_bytes(meta_json_bytes)

    if banks_bin.exists():
        shutil.rmtree(banks_bin)
    staging.rename(banks_bin)

    archive_name = f"genmu-banks-v{version}.tar.gz"
    archive_path = releases_dir / archive_name
    archive_bytes, archive_sha256 = write_deterministic_targz(banks_bin, archive_path)

    download_url = release_url or f"{DEFAULT_RELEASE_BASE}/v{version}/{archive_name}"
    manifest = {
        "schemaVersion": 1,
        "version": version,
        "engine": engine,
        "archiveName": archive_name,
        "url": download_url,
        "sha256": archive_sha256,
        "archiveBytes": archive_bytes,
        "entryCount": total_entries,
        "totalAudioBytes": total_audio_bytes,
        "metaBytes": len(meta_json_bytes),
        "pruned": {
            "deadBanksRemoved": DEAD_BANKS,
            "steelQuarantinedRemoved": steel_quarantined_removed,
            "mutesAirRemoved": mutes_air_removed,
        },
        "banks": manifest_banks,
    }
    manifest_out.parent.mkdir(parents=True, exist_ok=True)
    manifest_out.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")

    return {
        "version": version,
        "engine": engine,
        "origJsonBytes": orig_json_bytes,
        "entryCount": total_entries,
        "totalAudioBytes": total_audio_bytes,
        "metaBytes": len(meta_json_bytes),
        "archivePath": str(archive_path),
        "archiveBytes": archive_bytes,
        "archiveSha256": archive_sha256,
        "manifestPath": str(manifest_out),
        "steelQuarantinedRemoved": steel_quarantined_removed,
        "mutesAirRemoved": mutes_air_removed,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Pack Genmu wood228 audio banks to native binaries + release tar.gz.")
    parser.add_argument("--src", type=Path, default=ROOT / "assets" / "banks", help="Source JSON banks directory")
    parser.add_argument("--out-bin", type=Path, default=ROOT / "assets" / "banks-bin", help="Output native binary banks dir")
    parser.add_argument("--releases-dir", type=Path, default=ROOT / "dist" / "releases", help="Output release tarball dir")
    parser.add_argument(
        "--manifest",
        type=Path,
        default=ROOT / "assets" / "banks-manifest.json",
        help="Output Git-tracked manifest path",
    )
    parser.add_argument("--url", default=None, help="Optional override download URL in manifest")
    args = parser.parse_args()

    res = pack_banks(args.src, args.out_bin, args.releases_dir, args.manifest, release_url=args.url)
    orig_mb = res["origJsonBytes"] / (1024 * 1024)
    raw_mb = res["totalAudioBytes"] / (1024 * 1024)
    arc_mb = res["archiveBytes"] / (1024 * 1024)
    print(
        f"Packed Genmu v{res['version']} ({res['engine']}) audio banks:\n"
        f"  Entries kept    : {res['entryCount']} across {len(ACTIVE_BANKS)} banks "
        f"(removed {len(DEAD_BANKS)} dead banks, {res['steelQuarantinedRemoved']} quarantined steel, "
        f"{res['mutesAirRemoved']} air_*)\n"
        f"  Original JSON   : {res['origJsonBytes']:,} B ({orig_mb:.2f} MiB)\n"
        f"  Native binaries : {res['totalAudioBytes']:,} B ({raw_mb:.2f} MiB) + meta {res['metaBytes']:,} B\n"
        f"  Release archive : {res['archivePath']} ({res['archiveBytes']:,} B / {arc_mb:.2f} MiB)\n"
        f"  Archive SHA-256 : {res['archiveSha256']}\n"
        f"  Manifest written: {res['manifestPath']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
