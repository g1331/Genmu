# Contributing to Genmu (弦木)

Thank you for your interest in contributing to **Genmu** — an open-source acoustic steel-string fingerstyle guitar tablature studio and real-time audio engine (`v0.2.0` · `wood228`).

By participating in this project, you agree to abide by the **[Code of Conduct](CODE_OF_CONDUCT.md)**. To report a security issue privately, please see **[SECURITY.md](SECURITY.md)**.

---

## Architecture Overview

```text
genmu/
├── packages/
│   ├── score/       # genmu2 multi-track data model, validation, rhythm, GP/MusicXML import & GP7/MusicXML export
│   ├── core/        # Performance planner & multi-track event scheduler (performanceNotesAll / arrangeAll)
│   ├── gestures/    # Fingerstyle technique planners (plucking, melody, rolls, hands, contact, soundboard)
│   ├── engine/      # wood228 acoustic steel-string & 6-string real harmonic engine + string acoustics
│   ├── audio/       # Web Audio decoding, bus/mixing, voice rendering, stereo & stems WAV export
│   ├── ai/          # Headless score patcher, fretboard/tuning solver, offline wood228 renderer & pure-Node audio diff
│   ├── mcp/         # Zero-dependency stdio MCP Server (11 tools, workspace-confined) & AI integration docs
│   └── physics/     # Physical string model worker + stripped SHA-verified string.wasm + GuitarSet radiation data
├── apps/web/
│   ├── shell.html        # Application shell markup & Studio Home workbench
│   ├── themes.css        # Dual-axis themes (UI dark/light/auto × Paper white/warm/dark) + @media print
│   ├── studio.css        # Studio layout & control styling (+ tabs.css)
│   ├── score-canvas.js   # WYSIWYG SVG score engraver (Page / 2-Page Spread / Flow, GP & Fingerstyle styles)
│   ├── gtp-editor.js     # 49-action fingerstyle palette, GTP keyboard flow, Tie sustain, mid-song/Spider capo & modals
│   ├── workspace-v2.js   # Multi-track workspace controller, managed desktop library & IndexedDB save routing, toolbar state
│   ├── practice.js       # Acoustic wood metronome, speed trainer, managed/IndexedDB library, MIDI export
│   ├── tuner-sync.js     # Score-aware YIN mic tuner, Audio Sync reference track, Creator video mode, Stand lock
│   ├── command-kit.js    # Ctrl+K command palette, IndexedDB auto-draft recovery, FS Access save, Stems WAV
│   ├── showcase.js       # Full-workspace 49-technique + 5×5 body matrix + raw bank Sound Showcase
│   ├── i18n.js           # Live bilingual en/zh localization (auto-defaults to English for non-zh locales)
│   └── app.js / studio.js / tabs.js / columns.js / guitar.js / notation.js / percussion.js / reader.js
├── assets/
│   ├── banks-manifest.json  # SHA-256 manifest for the externalized GitHub Releases binary soundbank pack
│   ├── banks/LICENSE        # CC0 1.0 / CC BY 4.0 soundbank licensing boundary notice
│   └── banks-bin/           # (gitignored) Active wood228 binary soundbanks unpacked by `npm run fetch-banks`
├── tools/
│   ├── run-py.cjs        # Cross-platform Python 3.10+ launcher (Windows/macOS/Linux, always `-X utf8`)
│   ├── fetch-banks.cjs   # Downloads & SHA-256 verifies binary soundbanks into `assets/banks-bin/`
│   ├── pack-banks.py     # Packs pruned active wood228 binary soundbanks into release `.tar.gz` + manifest
│   ├── build.py          # Single-file offline builder (`dist/genmu-standalone.html`)
│   ├── build_app.py      # Fast-boot split-asset PWA / Tauri frontend builder (`dist/app/`)
│   ├── dev.py            # Local static dev server (`GENMU_PORT` configurable, `allow_reuse_address`)
│   ├── lint.cjs          # Syntax, CSS brace-balance, OSS hygiene, WASM sanitization & version consistency checks
│   └── genmu-cli.cjs     # Zero-dependency headless CLI for score ops, validation, rendering, diff & MCP launch
├── desktop/              # Tauri v2 native desktop wrapper (strict CSP, Rust AuthorizedPaths sandbox, file associations)
└── tests/                # Playwright browser UI, multi-track, theme, interop, audio, fast-boot PWA & AI MCP/CLI suites
```

---

## Cross-Platform Development Setup

### Prerequisites
- **Node.js** `>= 20` and `npm`
- **Python** `>= 3.10` (all `npm` scripts invoke Python via `tools/run-py.cjs`, which resolves `python` / `py -3` on Windows while skipping Microsoft Store stubs, and `python3` / `python` on macOS & Linux)
- **Chromium / Chrome** (for Playwright E2E tests and offline `wood228` audio rendering)
- **Rust / Cargo** `>= 1.82` *(optional, required for `desktop/` Tauri v2 builds and Rust sandbox unit tests; see [desktop/README.md](desktop/README.md))*

### First-Time Setup & Daily Commands

```bash
# 1. Install Node dependencies
npm ci --ignore-scripts

# 2. Fetch active wood228 binary soundbanks (~23 MB archive, SHA-256 verified)
#    Unpacks into gitignored `assets/banks-bin/`.
#    Offline/mirror options:
#      GENMU_BANKS_ARCHIVE=/path/to/genmu-banks-v0.2.0.tar.gz npm run fetch-banks
#      GENMU_BANKS_URL=https://mirror.example.com/genmu-banks-v0.2.0.tar.gz npm run fetch-banks
npm run fetch-banks

# 3. Run static lint, OSS hygiene, WASM binary check & version consistency
npm run lint

# 4. Build single-file offline bundle -> dist/genmu-standalone.html
npm run build

# 5. Build fast-boot split-asset PWA / Tauri frontend -> dist/app/
npm run build:app

# 6. Start local dev server (optional: GENMU_PORT=4173 npm run dev)
npm run dev
```

### Running Tests & Headless Tools

```bash
# Install Playwright Chromium if your machine does not have a compatible browser
npx playwright-core install chromium

# Run public browser E2E, WYSIWYG, multi-track, theme, harmonic & PWA tests
npm test

# Run AI transcription core, MCP server, headless CLI & wood228 audio-diff tests
npm run test:ai

# Run headless CLI directly or launch the workspace-confined MCP server
node tools/genmu-cli.cjs --help
npm run mcp

# Run Desktop Rust unit & sandbox security tests (requires dist/app/ from `npm run build:app`)
cargo test --manifest-path desktop/src-tauri/Cargo.toml
```

### Environment Variables

| Variable | Purpose | Example |
| --- | --- | --- |
| `GENMU_BROWSER` | Select browser engine or explicit executable path for Playwright tests (`tests/_browser.cjs`) and offline rendering | `GENMU_BROWSER=chromium` |
| `GENMU_BANKS_ARCHIVE` | Local `.tar.gz` soundbank archive path for offline `npm run fetch-banks` | `GENMU_BANKS_ARCHIVE=./dist/releases/genmu-banks-v0.2.0.tar.gz` |
| `GENMU_BANKS_URL` | Custom mirror URL for `npm run fetch-banks` (still SHA-256 verified against `assets/banks-manifest.json`) | `GENMU_BANKS_URL=https://...` |
| `GENMU_PORT` | Override the default `tools/dev.py` HTTP server port | `GENMU_PORT=4173` |
| `GENMU_MCP_ROOT` | Workspace root directory confining `packages/mcp/server.cjs` file reads/writes | `GENMU_MCP_ROOT=/path/to/scores` |

---

## Code, Licensing & Asset Guidelines

1. **Zero Copyrighted Scores or Commercial Audio**: Never commit copyrighted `.gp` / `.genmu.json` transcriptions, commercial VST samples, or private reference recordings. Use original compositions or synthetic fixtures for tests and demos.
2. **Layered Licensing & Attribution**:
   - Original source code and documentation contributions are licensed under the **[MIT License](LICENSE)**.
   - Any new audio sample or acoustic dataset must be strictly **CC0 1.0** or **CC BY 4.0** (never relicensed as MIT) with full upstream provenance, modification notes, and non-endorsement disclaimers documented in **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)** and the corresponding subdirectory `LICENSE` file (`assets/banks/LICENSE` or `packages/physics/LICENSE`).
3. **Audio Stability Invariant**: Changes to UI, score editing, or import/export must never alter `wood228` acoustic rendering (`npm run test:public` — including `slides.cjs`, `harmonics.cjs`, `repluck.cjs`, and `velocity.cjs` — must remain green).
4. **Bilingual & Accessibility Parity**: User-facing strings, tooltips (`title`), screen-reader labels (`aria-label`), SVG score annotations, and print footers should support both **English (`en`)** and **Simplified Chinese (`zh`)** via `apps/web/i18n.js`.
5. **Security Hygiene**: Treat all imported score files as untrusted input — always escape user-supplied score metadata before DOM insertion, keep `packages/score/validate.js` bounds intact, and never widen Tauri CSP or `AuthorizedPaths` / MCP `--root` boundaries without security review.
6. **Formatting & Version Consistency**: Follow `.editorconfig` (UTF-8, LF, 2-space indent for JS/CSS/HTML/JSON/YAML/MD, 4-space for Python/Rust). Never commit personal filesystem paths, debug-unstripped WASM binaries, or secrets. Run `npm run lint` before opening a pull request.
7. **Pull Request Visual & Audio Evidence**:
   - **UI / Score Engraving Changes**: Every PR that modifies visible UI, layout, controls, modals, themes, or SVG score engraving must include **Before / After screenshots** captured under identical viewport/theme/score conditions, along with a clear explanation of what changed visually and interactively.
   - **Playback / Audio Engine Changes**: Every PR that modifies how playback or exported audio sounds must include **Before / After audio** rendered from the same shareable score at identical tempo, tuning, mix, and unnormalized gain, noting timestamps and what to listen for.
   - **Attachment Method**: Upload PR screenshots and video clips directly as PR attachments via the GitHub UI or `gh pr create/edit/comment --attach` (attach raw audio files via the GitHub web UI PR comment uploader if needed); never commit PR screenshots or demo recordings into git branches.
8. **Three-Axis Technique Completeness**: Any new or expanded playing technique should connect the complete path — score data model, validation, editing entry, SVG engraving, save/load/interop, undo/redo, physical finger/string state, and `wood228` audio rendering. Avoid adding visual-only notation symbols without genuine acoustic playback, and prefer composable physical mechanisms over isolated one-off switches.
9. **Cross-Platform Portability & Web-First Dev Hygiene**: Never hardcode personal or OS-specific absolute paths in code, tools, tests, or docs so soundbank recovery, builds, offline rendering, tests, and CLI review workflows run identically on Linux and Windows. Use the fast Web and pure-Node test suites (`npm run lint`, `npm run build`, `npm run build:app`, `npm test`, `npm run test:ai:unit`) for daily Web, score, and audio work; reserve local Tauri/Rust compilation (`cargo`) for changes touching `desktop/` native code.
