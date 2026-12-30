# Changelog

All notable changes to **Genmu (弦木)** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [0.2.1] — Signed Desktop OTA Auto-Updater & CI Polish

### Added
- **Desktop OTA Auto-Updater (`tauri-plugin-updater`)**:
  - Ed25519/Minisign-signed in-app OTA updates via GitHub Releases (`latest.json`) across Windows (NSIS & MSI on any drive/custom directory), macOS, and Linux AppImage.
  - Bilingual Software Updates dialog (`Tools → Check for Updates…`, `Ctrl+K`, and non-intrusive status bar pill) with live download progress bar, release notes preview, unsaved-score confirmation guard, "Skip This Version", silent 24h startup check toggle, and optional HTTPS mirror endpoint (with strict SSRF host validation and mandatory hardcoded Ed25519 pubkey verification).
  - Automatic Portable / system-package detection with clean fallback to strictly allowlisted official GitHub Releases pages.
  - Reproducible updater manifest builder (`tools/build-updater-manifest.cjs`) + automated signed 3-OS release pipeline in `.github/workflows/release.yml`.
- **Switchable Bilingual READMEs**: Split into clean standalone English ([README.md](README.md)) and Simplified Chinese ([README.zh-CN.md](README.zh-CN.md)) documentation with top language switchers.

### Fixed
- Eliminated dropdown menu item hover transition lag (`transition: none`) and frozen Chromium `::details-content` animation flake in CI.
- Hardened `release.yml` to pass `GH_REPO` explicitly, collect Windows portable `.exe` and signed `.sig` / `.app.tar.gz` updater artifacts, and exclude `linuxdeploy*` build helpers.
- Allowed patch releases (`v0.2.x`) to reuse the pinned `v0.2.0` `wood228` soundbank archive cleanly in `tools/lint.cjs`.

---

## [0.2.0] — Initial Public Open-Source Release

Engine codename: **`wood228`**. First public open-source release of Genmu across Web/PWA, Portable Standalone HTML, Tauri v2 Desktop, and the AI MCP/CLI Transcription Kit.

### Added
- **Studio Home Workbench (`主页工作台`)**: Default launch hub with 1-click quick-start templates (Blank Standard, DADGAD Fingerstyle, Demo Solo, 3-Track Duo, Sound Showcase), searchable local score library cards, storage-path status, drag-and-drop import, and instant return to the open score.
- **Real-Time Pure Acoustic Engine (`wood228`)**:
  - Unified 6-string steel samples with round-robin selection and 192 quarantined takes stripped from the active distribution pack.
  - Native 7-layer extended acoustic bass (Drop C2 / C♯2 / D2 / E2).
  - Dedicated 48 kHz Ogg/Opus MMSE-LSA denoised 6-string real harmonics (`N.H.`, `A.H.`, `T.H.`, `T.A.H.`, `Ras.◇`).
  - 49 fingerstyle techniques (`TA`, `AM / AM↓`, `RHT`, Board Slap, 5×5 body percussion matrix, `PM` palm kick, palm muting, slides, legato, sympathetic resonance, 48 kHz wood-room convolution IR) and interactive **49-Technique Sound Showcase**.
- **White-Paper WYSIWYG Engraving & Pro Desktop IA**:
  - Single A4 **Page View**, facing **2-Page Spread**, and continuous **Flow View**, with direct click hit-testing, `0–24` fret typing, velocity lane, chord diagrams, and O(1) playback tracking.
  - Dual notation style toggle: **Standard GP** and **Japanese Fingerstyle** engraving, optional 5-line treble staff (8vb), multi-track Grand Score, and 4-lane acoustic body percussion staves.
  - Independent Dual-Axis Themes (**UI Shell** `Dark / Light / Auto` × **Score Paper** `White / Warm / Dark`), Focus Read mode, and clean zero-margin `@media print` / PDF vector engraving.
- **Smart Rhythm Validation, Red Missing-Bar Highlight & Cross-Bar Tie Sustain**:
  - Incomplete or overflowing bars highlight cleanly in red while completely empty bars remain valid whole-bar rests.
  - **`F8`** / **`Shift+F8`** jump navigation between problem bars plus a meter-issues overview popover.
  - Smart **`L`** sustain action toggles `Let Ring` on pitched beats and inserts true cross-beat / cross-bar **Tie (`tie: true`)** arcs when invoked on an empty beat or empty bar following a ringing note.
- **Pure-Guitar Multi-Track (`genmu2`) & Capo System**:
  - Unlimited acoustic steel-string tracks + guitar-body percussion tracks with docked Multi-Track Mixer (`Mute`, `Solo`, Volume, Pan).
  - Per-bar and mid-bar capo changes synced automatically to the virtual fretboard, Spider Capo presets & per-string configuration, and Relative/Absolute fret view toggle.
- **Open Format Interoperability**:
  - Import: Guitar Pro (`.gp3`–`.gp8`, `.gpx`, `.gp`), MusicXML (`.musicxml`, `.xml`, `.mxl`), and `.genmu.json`.
  - **Native Guitar Pro 7/8 (`.gp`) Export** via `alphaTab.exporter.Gp7Exporter` with upfront structured lossy feature-downgrade warnings for spider capos, mid-song capo shifts, 5×5 body percussion, compound fingerstyle gestures, and `wood228` acoustic parameters.
  - Multi-track **MusicXML 4.0**, **MIDI (SMF Format 1)**, and **48 kHz Stereo / Selection / Per-Track Stems / Dry Stems WAV** export.
- **Practice & Creator Suite**: Rosewood Web Audio metronome & count-in, automatic loop speed trainer, score-aware YIN guitar tuner, tempo-synced Audio Sync reference track (`MP3 / WAV / M4A / OGG / FLAC`), Creator Video Strip (`.webm`), Music Stand Lock, and `Ctrl+K` Command Palette.
- **AI Transcription Kit (`packages/mcp/`, `packages/ai/`, `tools/genmu-cli.cjs`)**:
  - Zero-dependency stdio MCP Server (11 tools) and headless CLI supporting Analysis-by-Synthesis closed-loop transcription, Viterbi DP fingering optimization, tuning/capo inference, pure-Node DSP reference audio analysis & diffing, warm headless Chromium `wood228` segment rendering, and `.gp` / `.musicxml` / `.genmu.json` export.
- **Three Distribution Targets & Lightweight Soundbank Pipeline**:
  - Desktop App (Tauri v2), Fast-Boot Offline PWA (`dist/app/`), and Portable Standalone HTML (`dist/genmu-standalone.html`, pure ASCII artifact name).
  - Pruned active binary soundbank archive hosted on GitHub Releases and fetched with SHA-256 verification via `npm run fetch-banks`, keeping the main Git repository lightweight (~2.5 MB).
  - Cross-platform Python launcher (`tools/run-py.cjs`) and GitHub Actions CI + Release workflows.
- **Full Bilingual Localization (English & Simplified Chinese)**:
  - Defaults automatically to English for non-Chinese locales and Simplified Chinese for `zh*` locales, with live switching via `View → Language` or `Ctrl+K` across UI, SVG score engraving, print footers, dialogs, tooltips, and accessibility labels.

### Security & Compliance
- **Desktop Sandbox Hardening**: Enabled strict CSP in `desktop/src-tauri/tauri.conf.json`, introduced Rust-side `AuthorizedPaths` allowlist enforcement for local file reads/writes (confined to the managed library or native launch/drop/save-as paths with extension allowlists and 50 MB caps), and removed unused `tauri-plugin-fs`.
- **Web, Score & MCP Hardening**: Patched DOM XSS vectors on score/track deletion dialogs, added strict `packages/score/validate.js` bounds and prototype-pollution guards, added ZIP Central Directory bomb pre-checks before `.gp`/`.mxl` parsing, restricted Service Worker caching to an explicit URL allowlist, and added workspace root confinement (`--root` / `GENMU_MCP_ROOT`) and DoS frame/session caps to the MCP server.
- **Layered Licensing & WASM Sanitization**: Established explicit layered licensing across [LICENSE](LICENSE) (MIT for original code & docs), [assets/banks/LICENSE](assets/banks/LICENSE) (CC0 1.0 / CC BY 4.0), [packages/physics/LICENSE](packages/physics/LICENSE) (MIT code + GuitarSet CC BY 4.0 radiation/profile datasets), and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) (`@coderline/alphatab` MPL-2.0 + embedded `TinySoundFont`/`SFZero`/`Bravura` SIL OFL-1.1 + 5 transitive MPL-2.0 desktop Rust crates); stripped debug/path metadata from `packages/physics/string.wasm`.
