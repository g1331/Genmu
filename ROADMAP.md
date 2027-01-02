# Roadmap

This document outlines the core product vision and planned engineering, audio, and product direction for **Genmu (弦木)** following the `v0.2.0` public open-source release. Timelines are intentionally flexible; priorities are driven by acoustic fidelity, real-world fingerstyle playability, user feedback, and contributor ergonomics.

---

## Core Product Vision & Design Principles

Genmu exists to solve the expressive and acoustic realism limitations of traditional guitar tablature software for real steel-string acoustic fingerstyle guitar.

> **North Star:** Any performance achievable on a real acoustic guitar — regardless of altered tuning, complex or novel technique, guitar-body percussion, or compound playing motion — should be accurately describable in Genmu and faithfully reproduced in sound.

Every major product and engineering decision is evaluated against these principles:

- **Three-Axis Technique Standard**: A playing technique is truly supported only when all three hold:
  1. **Score & Notation**: The data model and engraving cleanly express the technique and its variations.
  2. **Physical Understanding**: The engine models real finger motions, string states, damping, and interactions across concurrent/adjacent techniques.
  3. **Acoustic Fidelity**: Rendered `wood228` playback faithfully reproduces the real acoustic result.
- **Composable Physical Primitives Over One-Off Tricks**: Gradually strengthen composable underlying playing mechanisms (touch, damping, striking, body/string coupling, continuous vibration) so future unnamed techniques can be composed from physical primitives instead of adding isolated buttons, ad-hoc branches, and canned SFX.
- **Simple Defaults, Deep Precision**: Everyday tabbing must stay fast and effortless with naturally musical playback out of the box, while exposing deeper physical/expressive control when high-fidelity transcription demands it — always respecting explicit user-written dynamics, durations, rhythms, and articulations.
- **Three-Layer Architecture (Score · Performance/Acoustic · Sample Profile)**: Keep human notation, per-song acoustic/performance expression, and underlying sample banks cleanly decoupled while staying 100% backward-compatible with `.genmu.json`:
  1. **Score Layer**: Pure human-readable tablature & staff notation (`f`, `finger`, `rhFinger`, `slide`, `bend`, `harmonicType`, `tapH`, `rightTap`, `zone: 'tasto' | 'bridge' | 'capo' | 'nut'`, `len`, `letRing`, etc.) optimized for engraving and lossless Guitar Pro / MusicXML interoperability.
  2. **Performance & Acoustic Layer**: Optional, sparsely stored per-track `acoustics` body profiles (`bodyPreset`, `bodyWarmth`, `topBrightness`, `airResonance`, `stringCoupling`) and per-note micro-articulation overrides (`nail`, `pluckPos`, `releaseMs`, `hold`, `force`, `travelMs`, `hit.tone`, `autoPerc`), inspectable and resettable independently via CLI/MCP (`--layer`, `--sustain`, `resetPerformance`) with zero bit-drift when neutral.
  3. **Sample & Instrument Profile Layer** *(planned for `v0.3.0` modularization)*: Pluggable instrument/sample bank descriptors and acoustic calibration profiles decoupled from the core score model so additional acoustic guitar bodies and recordings can load cleanly without changing score files.
- **Reference-Driven & Layer-Isolated Audio Development**: Evaluate `wood228` improvements with real performance references (`R`), baseline (`A`), and candidate (`B`) comparisons alongside isolated acoustic layer diagnostics (raw sample, processed string, body/string coupling, contact friction, body percussion, room response, and final mix) to preserve real timbral contrast rather than over-smoothing.
- **One Core Across Desktop, Tablet & Mobile Web/PWA**: Share a single Web stack, score format, editor core, and `wood228` engine across form factors instead of splitting into separate native Android/iOS codebases — full pro editing efficiency on **Desktop**, full touch tabbing/transcribing/reading/practice on **Tablet**, and reading/playback/speed-loop practice/quick editing on **Phone**.

---

## v0.2.x — Stabilization, Audio Compliance & Cross-Platform Audio Parity

Focus: close the highest-impact cross-platform, compliance, and code-hygiene gaps without breaking single-file offline simplicity.

- **✅ Unambiguous CC0 Wood-Room Impulse Response (`wood228-room`)**:
  - Replaced the legacy OpenAIR Spring Lane IR with a deterministic first-party **CC0 1.0** physical 3D wood-studio room impulse response (`tools/gen-wood228-room-ir.py` → `assets/ir/room_wood228.pcm`, 48 kHz stereo 16-bit PCM, `RT60 ≈ 0.66 s`, unit stereo L2 calibration), loaded directly by all standalone, PWA/Tauri, and soundbank-packing builds with zero legacy OpenAIR dependency.
- **✅ Apple WebKit (iOS / iPadOS / macOS Safari & WKWebView) Ogg Vorbis & Ogg/Opus WASM Fallback Decoder**:
  - Shipped lazy-loaded WebAssembly Ogg Vorbis (`@wasm-audio-decoders/ogg-vorbis`) and Ogg/Opus (`ogg-opus-decoder`) fallback decoders triggered automatically when `AudioContext.decodeAudioData` rejects `OggS` containers, with zero startup overhead on native-Ogg browsers and full offline support across both PWA/Tauri (`dist/app/`) and single-file standalone HTML (`dist/genmu-standalone.html`).
- **Dead-Code Removal & Pure-Node Unit Test Coverage**:
  - Remove unreachable legacy UI/engine modules (`apps/web/reader.js`, `apps/web/notation.js`, legacy `#sheet`/`#grid`/`#legacyControls` scaffolding, and inactive `e16`/`live227`/`six` paths).
  - Deduplicate repeated UI utility helpers (`isEn`, `uClamp`, `uEsc`, `normalizeHost`, `STD_TUNING`).
  - Expand fast, headless Node.js unit tests for `packages/score`, `packages/core`, and `packages/engine` alongside IndexedDB, Stems WAV, and real `.gp` round-trip integration tests.
- **Desktop Release Signing & Distribution Polish**:
  - Document reproducible code-signing / macOS notarization hooks for automated GitHub Releases builds (`NSIS/MSI`, `DMG`, `AppImage/deb`).

---

## v0.3.0 — Modular Architecture & Built-In AI Studio Workflows

Focus: dramatically improve contributor ergonomics and long-term maintainability while **preserving zero-framework Vanilla JS and single-file offline HTML delivery**.

- **ES Modules + `esbuild` Build Pipeline**:
  - Migrate from `instrument.json` global script concatenation (340 top-level globals and implicit cross-file forward references) to explicit ES Modules bundled with `esbuild` (plus optional JSDoc/TypeScript `checkJs` type checking).
  - Keep single-file offline HTML (`dist/genmu-standalone.html`) and fast-boot split PWA/Desktop (`dist/app/` with minified bundles and sourcemaps) as first-class build targets.
  - Replace `vm.runInContext` shims in `packages/ai/runtime.js` with direct module imports.
- **Modularize Monolithic UI, CSS & Build Scripts**:
  - Split `apps/web/themes.css` (~4,800 lines) into focused layers (`tokens.css`, `layout.css`, `score.css`, `dialogs.css`, `print.css`) and eliminate JS-injected CSS / `!important` overrides.
  - Break up large UI controllers and engraver functions (`score-canvas.js`, `gtp-editor.js`, `tuner-sync.js`, `command-kit.js`, `workspace-v2.js`) into small, testable modules.
  - Extract embedded JavaScript (`bank-loader.js` and `sw.js`) out of `tools/build_app.py` into standalone linted JS source files.
- **Built-In AI-Assisted Transcription & Arranging**:
  - Build an optional, offline-first in-app AI Studio panel on top of the existing `packages/ai` and MCP Analysis-by-Synthesis engine (supporting local models and BYOK providers) for guided bar-by-bar transcription, alternate-tuning exploration, and fingering suggestions directly inside the score editor.
- **Engraving & Interoperability Expansion**:
  - Richer repeat/volta endings, tempo ramps, and extended MusicXML 4.0 / Guitar Pro 8 articulation round-trip coverage.
  - Continued tablet and narrow-screen touch editing ergonomics.

---

## Non-Goals (Product Identity Guardrails)

To keep Genmu focused and fast:

- **Acoustic Steel-String Fidelity First**: Genmu will remain dedicated to real steel-string acoustic guitar and acoustic guitar-body percussion — not synthetic drum kits, EDM synths, or a general-purpose multi-genre DAW.
- **Offline-First & Zero Account Lock-In**: Core editing, playback, printing, and `.genmu.json` / `.gp` / `.musicxml` / `.wav` workflows will always work 100% locally with plain files and zero cloud accounts.
- **Clean Open-Source Provenance**: Genmu will never bundle copyrighted third-party tablatures or commercial sample libraries.
