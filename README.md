<div align="center">

# Genmu · 弦木

**Open-source acoustic steel-string fingerstyle guitar tablature studio & real-time Web Audio engine (`v0.2.5` · `wood228`).**

**English** | [简体中文](README.zh-CN.md) | [**Open Web / PWA Studio →**](https://g1331.github.io/Genmu/)

[![Web App](https://img.shields.io/badge/Web%20%2F%20PWA-Try%20Online-orange.svg)](https://g1331.github.io/Genmu/)
[![CI](https://github.com/g1331/Genmu/actions/workflows/ci.yml/badge.svg)](.github/workflows/ci.yml)
[![License: MIT + CC0/CC-BY](https://img.shields.io/badge/License-MIT%20(Code)%20%2B%20CC0%2FCC--BY%20(Audio)-amber.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/g1331/Genmu?label=version&color=teal)](https://github.com/g1331/Genmu/releases/latest)

</div>

Genmu pairs a Guitar Pro–class **white-paper WYSIWYG tablature & standard-notation engraver** with **`wood228`** — a real-time acoustic steel-string fingerstyle audio engine built strictly around real steel strings, real harmonics, and 25-position acoustic guitar body percussion (zero synthetic drums, bass, or keyboards). Built around one long-term mission — **accurately describing and faithfully reproducing any performance achievable on a real acoustic guitar** — Genmu shares one offline-first core across desktop, tablet, and mobile Web/PWA.

---

## Screenshots

| Studio Home Workbench | White-Paper WYSIWYG Editor |
| :---: | :---: |
| ![Genmu Home Workbench](docs/screenshots/home.png) | ![Genmu WYSIWYG Tablature Editor](docs/screenshots/editor.png) |

![Genmu Japanese Fingerstyle Notation & Dual-Axis Themes](docs/screenshots/fingerstyle.png)

*Japanese Fingerstyle notation style, multi-track acoustic percussion, spider/mid-song capo, and print-ready white-paper engraving.*

---

## Key Features

### 1. Real-Time Pure Acoustic Engine (`wood228`)
- **Unified Single-Guitar Tone**: Same-guitar 6-string steel samples with round-robin anti-machine-gun selection and quarantined-take filtering.
- **Native 7-Layer Extended Bass**: True Drop C2 / C♯2 / D2 / E2 bass recordings without pitch-shift artifacts.
- **Denoised Real Multi-String Harmonics**: Dedicated 48 kHz Ogg/Opus MMSE-LSA denoised 6-string harmonics with pitch-tracked HPF/LPF filtering for natural (`N.H.`), artificial (`A.H.`), tapped (`T.H.`), tapped artificial (`T.A.H.`), and rasgueado (`Ras.◇`) harmonics.
- **Fingerstyle Articulations**: Thumb Attack (`TA`), Attack Mute (`AM / AM↓`), Right-Hand Vertical Tap (`RHT`), Board Slap, 25-point guitar body percussion (`5 spots × 5 hand surfaces`), Palm Kick (`PM`), palm muting, slides, legato hammer-on/pull-off, sympathetic resonance, and synchronous 48 kHz wood-room convolution IR.
- **49-Technique Sound Showcase**: Full-page interactive encyclopedia with 1-click live audition, loop playback, 25-cell body hit matrix (`+ PM & slap`), and raw sample bank explorer.

### 2. Studio Home Workbench & White-Paper WYSIWYG Engraving
- **Default Home Workbench**: Opens to a clean project hub with 1-click quick-start templates (Blank Standard, DADGAD Fingerstyle, Solo Demo, 3-Track Duo, Sound Showcase), searchable local score library cards, storage-path status, drag-and-drop import, and instant return to your active score.
- **Three Score Layouts**: Switch cleanly between single A4 **Page View**, facing **2-Page Spread**, and continuous **Flow View**, with direct note click hit-testing, fret typing (`0–24`), drag range selection, velocity lane editing, chord diagrams, free-scroll detach with 1-click playback re-follow, and O(1) playback tracking.
- **Rhythm Guard, Red Missing-Bar Highlight & `F8` / `Shift+F8` Jump**: Incomplete or overflowing bars highlight in red right on the score while completely empty bars stay valid whole-bar rests. Press **`F8`** / **`Shift+F8`** to jump straight to the next or previous problem bar, or open the meter-issues popover to audit every bar at once.
- **Cross-Beat & Cross-Bar Tie Sustain (`L`)**: Press **`L`** on a pitched beat to toggle `Let Ring`, or press **`L`** on an empty beat / empty bar following a sounding note to insert a true cross-beat / cross-bar **Tie (`tie: true`)** with engraved tie arcs and exact bar rhythm preservation.
- **Dual Notation Style Toggle**: Toggle live between **Standard GP** engraving and **Japanese Fingerstyle** engraving (arrow-annotated alternate tunings, diamond-enclosed harmonics, dual-voice stems, circled half/whole notes, and compact Palm `+` marks).
- **Optional 5-Line Treble Staff (8vb) + 6-Line TAB**: Toggleable per project alongside full multi-track Grand Score view and 4-lane acoustic body percussion staves.
- **Independent Dual-Axis Themes**: Mix **UI Shell** (`Dark / Light / Auto`) independently from **Score Paper** (`White / Warm / Dark`), plus **Focus Read** mode and clean `@media print` / PDF engraving (including dark-paper print preservation).
- **Smart Bilingual Interface (`en` / `zh`)**: Automatically launches in **English** for non-Chinese locales and **Simplified Chinese** for `zh*` locales, with full UI, SVG score, print/PDF, and tooltip localization; switch live anytime via **`View → Language`** or **`Ctrl+K`**.
- **Pro Desktop Information Architecture (~84% Score Canvas)**: Standard 2-level desktop menu bar (`File / Edit / Score / View / Tools / Help`), single calm transport bar, collapsible accordion **49-action** fingerstyle palette (`Ctrl+B`, including 1-click **Clear FX** and toggle-off), context-aware right inspector (`Ctrl+I`), unified collapsible bottom drawer (`Ctrl+J` for Song Overview `G` / Multi-Track Mixer `M` / Fretboard `F` / Audio Sync), and frameless native titlebar on Desktop.

### 3. Pure-Guitar Multi-Track (`genmu2`) & Capo System
- **Acoustic Guitar Ensembles**: Unlimited steel-string guitar tracks (independent tunings & capos) + dedicated acoustic guitar body-percussion tracks, with seamless track switching during live playback.
- **Native Mid-Song & Spider Capo**: Per-bar and mid-bar capo changes synced automatically to the virtual fretboard, partial/Spider Capo presets (Drop-D Cut, Esus4, Bass, Treble, DADGAD, Open Spider) and per-string fret configuration, plus Relative/Absolute fret display toggle.
- **100% Guitar-Body Percussion Translation**: Imported Guitar Pro percussion/drum tracks map to real guitar body hits (`PM` palm kick, slap, wood tap, body strike) — never synthetic drum kits.
- **Docked Multi-Track Mixer**: Live per-track Mute (`M`), Solo (`S`), Volume, Stereo Pan, and Grand Score overview.

### 4. Open Ecosystem Interoperability & Local Library Storage
- **Transparent Local Library + Explicit Export**:
  - **Desktop (Tauri v2)**: Managed local library stored directly as plain `.genmu.json` files in `Documents/Genmu/Scores` (with 1-click folder reveal, strict atomic in-place `Ctrl+S`, native OS **Save As** dialog, strict CSP, and Rust-enforced path authorization sandbox).
  - **Web / Standalone HTML**: Uncapped local IndexedDB library (`genmu_recent_v1`) with silent `Ctrl+S` save (zero repeated browser download spam), silent IndexedDB crash-recovery auto-draft (`genmu_draft_v1`), File System Access API in-place save when supported, and explicit **Export / Save As** for `.genmu.json`.
- **Import**: Guitar Pro (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp7`, `.gp8`, `.gp`) via `alphaTab`, MusicXML (`.musicxml` / `.xml` / `.mxl`), and `.genmu.json` — with ZIP-bomb pre-checks, automatic rolling-capo continuation track merging, and drag-and-drop import.
- **Export**:
  - **Native Guitar Pro 7/8 (`.gp`)**: Multi-track export via `alphaTab.exporter.Gp7Exporter`, paired with an upfront **lossy feature-downgrade warning modal** whenever a score uses Genmu-exclusive capabilities (spider capos, mid-song capo shifts, 5×5 body percussion, compound fingerstyle gestures, or `wood228` acoustic parameters).
  - **MusicXML 4.0 (`.musicxml`)**: Multi-track TAB + standard notation (compatible with Guitar Pro 8, MuseScore 4, Dorico).
  - **Standard Multi-Track MIDI (`.mid`, SMF Format 1)**: With pitch bends and body percussion channel.
  - **48 kHz Stereo WAV**: Full Mix, Selection WAV, Per-Track **Stems WAV**, and Dry No-Reverb DAW Stems with progress & cancellation.
  - **Print / PDF**: Clean zero-margin `@page` vector engraving stylesheet (no browser/Tauri URL headers) with automatic A4 pagination from Flow/Spread views.

### 5. Practice, Performance & Creator Power Tools
- **Metronome & Loop Speed Trainer**: Acoustic rosewood Web Audio metronome, 1-bar count-in, `%` speed presets, and automatic loop speed progression (`start% → target%`).
- **Score-Aware Guitar Tuner**: Real-time YIN pitch detection (`55–1100 Hz`, `< 0.5¢` accuracy), automatic target matching to the active track's tuning & capo, plus `wood228` reference pegs.
- **Audio Sync Reference Track**: Load local `MP3 / WAV / M4A / OGG / FLAC` reference audio with native `preservesPitch` tempo-synced playback, millisecond offset alignment, and A/B mix balance.
- **Creator Video Strip**: Broadcast-ready horizontal scrolling TAB overlay (White / Chroma-Green `#00b140` / Dark) with native `MediaRecorder` `.webm` capture.
- **Music Stand Lock**: Touch-safe read-only mode with Bluetooth page-turner pedal support (`PageUp` / `PageDown`).
- **Command Palette**: `Ctrl+K` fuzzy command palette across editing, layout, language, export, and practice workflows.

### 6. AI Transcription Kit — MCP Server & Headless CLI (`packages/mcp/`, `packages/ai/`)
- **Analysis-by-Synthesis Closed Loop**: Connect Claude Desktop, Cursor, Codex, Antigravity, or any MCP client directly to Genmu via zero-dependency stdio MCP (`npm run mcp`, 11 standard tools) or headless CLI (`npm run cli` / `node tools/genmu-cli.cjs`), with workspace root confinement (`--root` / `GENMU_MCP_ROOT`) and native `.gp` / `.musicxml` / `.genmu.json` export.
- **Transactional Score Patching & Fretboard Physics**: Atomic bar/beat patching with automatic validation, physical fret-span & spider-capo playability checks, tuning/capo inference, and Viterbi dynamic-programming fingering optimization.
- **Pure-Node DSP & Headless `wood228` Rendering**: WAV decoding/encoding, reference audio DSP analysis, fretboard solving, and acoustic diffing run in **pure Node.js** (zero Python/FFmpeg dependency). Offline `wood228` segment rendering reuses the built offline Genmu bundle (`dist/genmu-standalone.html`) inside a warm headless Chromium instance via Playwright (`~175 ms` warm) to diagnose missing/wrong pitches, missing `PM` palm kicks, and harmonic mismatches. See **[packages/mcp/README.md](packages/mcp/README.md)**.

---

## Distribution Targets ("1 Core, 3 Targets")

| Target | Build Command | Output | Best For |
| --- | --- | --- | --- |
| **Desktop App (Tauri v2)** | `npm run fetch-banks && npm run build:app && cd desktop && npm ci --ignore-scripts && npm run build` | Native Windows / macOS / Linux installer | Daily studio use, `Documents/Genmu/Scores` library, OS `.gp`/`.musicxml` file associations, native atomic `Ctrl+S` |
| **Fast-Boot Offline PWA** | `npm run fetch-banks && npm run build:app` | `dist/app/` (`~43 KB` shell HTML + split JS/CSS assets & cached soundbanks) | Sub-400 ms cold boot, allowlist offline Service Worker, web hosting & tablets |
| **Portable Standalone HTML** | `npm run fetch-banks && npm run build` | `dist/genmu-standalone.html` | Zero-install single-file offline sharing |

> **Platform Note (Audio Codecs)**: Active `wood228` soundbanks use **Ogg Vorbis** (`steel`, `bass`, `hammer`, `microphone-and-mutes`), **48 kHz Ogg/Opus** (`wood228-harmonics`, MMSE-LSA denoised), and uncompressed **16-bit PCM** (`body`, `contact`, `wood228-room` IR). Chromium / Edge / Firefox / Windows WebView2 / Linux WebKitGTK (with GStreamer Vorbis & Opus plugins) decode both Ogg Vorbis and Ogg/Opus natively with zero fallback overhead. On **iOS, iPadOS, and macOS Safari / WKWebView**, where `AudioContext.decodeAudioData` rejects `OggS` containers, Genmu automatically activates lazy-loaded WebAssembly Ogg Vorbis & Ogg/Opus fallback decoders (`@wasm-audio-decoders/ogg-vorbis` and `ogg-opus-decoder`, precached in the offline PWA Service Worker and embedded inline in `dist/genmu-standalone.html`).

---

## Quick Start

### Prerequisites
- **Node.js 20+** and `npm`
- **Python 3.10+** (invoked cross-platform via `tools/run-py.cjs` — no manual `python` vs `python3` setup)
- **Chromium / Chrome** (for Playwright E2E tests and offline `wood228` rendering; override via `GENMU_BROWSER`)
- *(Optional, for Desktop build & Rust tests)* **Rust toolchain 1.82+** (`rustc` + `cargo`) — see [desktop/README.md](desktop/README.md)

### Soundbanks & Lightweight Git Clone
To keep the main Git repository fast to clone (**~2.1 MiB**, with zero Git LFS bandwidth lock-in), the pruned active `wood228` binary soundbanks (`genmu-banks-v0.2.0.tar.gz`) are hosted on **GitHub Releases** and downloaded on demand into the gitignored `assets/banks-bin/` directory with SHA-256 verification via `npm run fetch-banks`.

### Install, Fetch Banks, Build & Test
```bash
# 1. Install dependencies
npm ci --ignore-scripts

# 2. Fetch and SHA-256 verify the active wood228 soundbank pack from GitHub Releases
#    (Offline/mirror overrides: GENMU_BANKS_ARCHIVE=/path/to/archive.tar.gz or GENMU_BANKS_URL=...)
npm run fetch-banks

# 3. Lint source, OSS hygiene, WASM sanitization & version consistency
npm run lint

# 4. Build portable single-file HTML (`dist/genmu-standalone.html`)
npm run build

# 5. Build fast-boot split-asset PWA / Desktop frontend (`dist/app/`)
npm run build:app

# 6. Start local dev server (set GENMU_PORT to override default port)
npm run dev

# 7. Run copyright-free public E2E & audio regression suite
npm test

# 8. Run AI transcription MCP, CLI & wood228 audio-diff test suite
npm run test:ai

# 9. Start stdio MCP Server or run headless CLI (see packages/mcp/README.md)
npm run mcp
node tools/genmu-cli.cjs --help

# 10. (Optional) Run Desktop Rust unit tests (requires dist/app/ from step 5)
cargo test --manifest-path desktop/src-tauri/Cargo.toml
```

---

## Project Structure

```text
apps/web/           White-paper SVG engraver, Home workbench, themes, i18n, 49-action palette, mixer, studio tools
packages/score/     genmu2 multi-track data model, strict validation, GP/MusicXML importers, MusicXML 4.0 & GP7/8 exporters
packages/core/      Fingerstyle performance planner (hand assignment, legato, groove, multi-track merge)
packages/gestures/  Fingerstyle articulation planners (plucking, melody, rolls, hands, contact, soundboard)
packages/engine/    wood228 acoustic steel-string & 6-string real harmonic engine + string acoustics
packages/audio/     Web Audio decoding, bus/IR room mixing, voice synthesis, stereo & stems WAV exporter
packages/ai/        Headless score patcher, fretboard/tuning solver, offline wood228 renderer & pure-Node audio diff
packages/mcp/       Zero-dependency stdio MCP Server (11 tools, workspace-confined) & AI client integration guide
packages/physics/   Physical string model worker + stripped SHA-verified string.wasm + GuitarSet radiation data
assets/             Soundbank manifest (banks-manifest.json), CC0/CC BY 4.0 asset LICENSE & fetched binary banks
desktop/            Tauri v2 frameless cross-platform desktop wrapper (strict CSP, Rust path sandbox, file associations)
tools/              Single-file & PWA builders, cross-platform run-py, bank packer/fetcher, linter, dev server, genmu-cli
tests/              Playwright browser E2E, audio regression, fast-boot PWA & AI MCP/CLI suites
```

---

## Layered Licensing & Trademark Notice

Genmu uses **layered licensing** to respect upstream audio and library rights:

- **Original source code & documentation**: **[MIT License](LICENSE)** (`Copyright (c) 2026 Tenko`).
- **Acoustic audio samples (`assets/banks/` & Release soundbanks)**: **CC0 1.0** or **CC BY 4.0** — **not** relicensed under MIT. See **[assets/banks/LICENSE](assets/banks/LICENSE)**.
- **GuitarSet-derived physics datasets (`packages/physics/radiation.json`, `profile.json`)**: **CC BY 4.0** — **not** relicensed under MIT. See **[packages/physics/LICENSE](packages/physics/LICENSE)**.
- **Third-party libraries**: Includes `@coderline/alphatab` v1.9.0 (`MPL-2.0`, embedding `TinySoundFont`, `SFZero`, and `Bravura` `SIL OFL-1.1`) and 5 transitive `MPL-2.0` desktop Rust crates alongside `MIT` / `Apache-2.0` / `BSD-3-Clause` / `Unicode-3.0` crates. See **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)** for full attribution and corresponding source links.
- No copyrighted third-party tablatures or commercial recordings are bundled in this repository.

> **Trademark Disclaimer**: *Guitar Pro* is a registered trademark of Arobas Music. *MuseScore*, *Dorico*, *Sibelius*, *Tauri*, *Claude*, *Cursor*, *Codex*, and *Antigravity* are trademarks of their respective owners. Genmu (弦木) is an independent open-source project and is not affiliated with, sponsored by, or endorsed by Arobas Music or any other trademark holder.

---

## Community & Project Governance

- **[CONTRIBUTING.md](CONTRIBUTING.md)** — Development workflow, architecture map, and PR guidelines
- **[CHANGELOG.md](CHANGELOG.md)** — Release history (`v0.2.0` initial open-source release)
- **[ROADMAP.md](ROADMAP.md)** — Planned `v0.2.x` & `v0.3` milestones (CC0 IR, macOS Ogg fallback, ESM/`esbuild`, modular refactor)
- **[SECURITY.md](SECURITY.md)** — Private vulnerability disclosure process & desktop/MCP security model
- **[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)** — Contributor Covenant 2.1
