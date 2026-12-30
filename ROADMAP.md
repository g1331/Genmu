# Roadmap

This document outlines the planned engineering, audio, and product direction for **Genmu (弦木)** following the `v0.2.0` public open-source release. Timelines are intentionally flexible; priorities are driven by user feedback, audio fidelity, and contributor ergonomics.

---

## v0.2.x — Stabilization, Audio Compliance & Cross-Platform Audio Parity

Focus: close the highest-impact cross-platform, compliance, and code-hygiene gaps without breaking single-file offline simplicity.

- **Unambiguous CC0 Wood-Room Impulse Response (`wood228-room`)**:
  - Verify upstream archival metadata for the OpenAIR Spring Lane IR and replace it with an unambiguously **CC0 1.0** acoustic wood-studio impulse response (~230 KB) to eliminate any historical CC BY / CC BY-SA licensing ambiguity while preserving `wood228`'s warm room response.
- **macOS Safari & WKWebView Ogg Vorbis Fallback Decoder**:
  - Ship a lightweight WASM/JS Ogg Vorbis fallback decoder (or alternative Opus/AAC bank path) triggered automatically when `AudioContext.decodeAudioData` rejects Ogg Vorbis, unlocking out-of-the-box acoustic playback on macOS Tauri Desktop and Safari.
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
