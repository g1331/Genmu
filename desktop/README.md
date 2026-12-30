# 弦木 Genmu Desktop (Tauri v2)

Native desktop wrapper for **Genmu · 弦木 (Acoustic Fingerstyle Guitar Studio)** built with [Tauri v2](https://v2.tauri.app/) and the fast-boot split-asset frontend (`dist/app/`).

> **Important — macOS Audio Codec Limitation**: macOS `WKWebView` (like Safari) does **not** natively decode **Ogg Vorbis** audio via `AudioContext.decodeAudioData`. Until the WASM/JS Ogg fallback decoder lands (tracked in [ROADMAP.md](../ROADMAP.md)), macOS desktop builds will open, edit, print, and export scores normally, but **Ogg Vorbis acoustic guitar banks will not produce audio output on macOS**. Windows (WebView2) and Linux (WebKitGTK 4.1 with GStreamer Vorbis & Opus plugins) support full acoustic playback out of the box.

---

## Prerequisites

- **Node.js 20+** & `npm` (runs `@tauri-apps/cli` and the cross-platform Python launcher)
- **Python 3.10+** (invoked automatically via `node ../tools/run-py.cjs`)
- **Rust toolchain (`rustc` + `cargo`) — MSRV `1.82+`** (matches `rust-version = "1.82"` in `src-tauri/Cargo.toml`)
- Platform WebView runtime:
  - **Windows**: Microsoft Edge WebView2 (pre-installed on Windows 10/11)
  - **Linux**: WebKitGTK 4.1 + GStreamer audio plugins (`libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libsoup-3.0-dev`, plus `gstreamer1.0-plugins-base` / `gstreamer1.0-plugins-good` for Vorbis & Opus decoding)
  - **macOS**: WKWebView (built-in; see the Ogg Vorbis audio limitation notice above)

---

## Quick Start

1. **Fetch the active `wood228` soundbanks** from the repository root (if not already present in `assets/banks-bin/`):

   ```bash
   npm ci --ignore-scripts
   npm run fetch-banks
   ```

2. **Install the Tauri v2 CLI inside `desktop/`**:

   ```bash
   cd desktop
   npm ci --ignore-scripts
   ```

3. **Build the split-asset frontend (`dist/app/`)** using the cross-platform npm script (invokes `node ../tools/run-py.cjs ../tools/build_app.py` on Windows, macOS, and Linux):

   ```bash
   npm run build:web
   ```

4. **Run in desktop development mode**:

   ```bash
   npm run dev
   ```

5. **Run Rust unit & sandbox security tests** (requires `dist/app/` to exist first):

   ```bash
   cargo test --manifest-path src-tauri/Cargo.toml
   ```

6. **Build native release installer** (NSIS / MSI on Windows, DMG on macOS, AppImage / deb on Linux — bundles `LICENSE` and `THIRD_PARTY_NOTICES.md` automatically):

   ```bash
   npm run build
   ```

---

## Security Model (CSP & Local Path Allowlist Sandbox)

Genmu Desktop treats imported `.gp*`, `.musicxml`, and `.genmu.json` files as **untrusted input** and enforces defense-in-depth at both the WebView and Rust IPC layers (see also [SECURITY.md](../SECURITY.md)):

- **Strict Content Security Policy (CSP)**: Configured in `src-tauri/tauri.conf.json` (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' ipc: ...; object-src 'none'; base-uri 'none'`), preventing inline script execution and unauthorized outbound network connections.
- **Rust-Enforced Path Authorization (`AuthorizedPaths`)**: `read_local_file_b64` and `write_local_file_text` **never** permit arbitrary filesystem access. Every path is canonicalized on the Rust side and allowed only if it resolves to either:
  1. A file inside the managed library directory (`Documents/Genmu/Scores`, fallback `<AppDataDir>/Scores`), **or**
  2. A path explicitly authorized by the user through Rust-verified native OS entrypoints (the CLI launch argument, native OS drag-and-drop `WindowEvent::DragDrop`, or the native Save As dialog).
- **Extension Allowlists & Size Caps**:
  - Reads (`read_local_file_b64`): restricted to score extensions (`.gp`, `.gp3`–`.gp8`, `.gpx`, `.musicxml`, `.xml`, `.mxl`, `.json`) and capped at **50 MB**.
  - Writes (`write_local_file_text`): restricted to `.genmu.json` / `.json`, capped at **50 MB**, and written atomically via sibling temp-file rename.
- **Minimal Tauri Capabilities**: Uses only `tauri-plugin-dialog` and `tauri-plugin-updater` (no `tauri-plugin-fs` plugin or broad filesystem scope) with tightly scoped window/dialog capabilities in `src-tauri/capabilities/default.json`; all OTA update downloads and Ed25519 signature verifications run strictly inside Rust rather than relaxing WebView CSP.

---

## Native Desktop Capabilities

- **Frameless Integrated Titlebar**: Borderless native window (`decorations: false`, `shadow: true`) with custom header drag region, double-click maximize/restore, native Windows 11 rounded corners & Aero Snap, and theme-aware Minimize / Maximize / Close controls (invisible on Web/PWA).
- **File Associations**: Registers `.gp`, `.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp7`, `.gp8`, `.musicxml`, and `.genmu.json` so users can double-click tabs/projects directly from the OS file manager or drag-and-drop them onto the window.
- **Managed Local Library (`Documents/Genmu/Scores`)**: Scores save as plain `.genmu.json` files inside the user's Documents folder (falling back to `<AppDataDir>/Scores` if Documents is unavailable), supporting strict in-place `Ctrl+S`, native Save As, and OS folder reveal.
- **Tauri Commands** (exposed in `src-tauri/src/lib.rs` and wired automatically via `window.GenmuDesktop` in `dist/app/assets/bank-loader.js`):
  1. `get_launch_file()` — returns the CLI file path passed at app launch (skipping binary name and `--flags`) and registers it in `AuthorizedPaths`.
  2. `read_local_file_b64(path)` — reads an authorized or managed-library score file (allowlisted extensions, ≤ 50 MB) as Base64 for alphaTab / Genmu import.
  3. `write_local_file_text(path, content)` — atomically saves UTF-8 `.genmu.json` / `.json` updates (≤ 50 MB) strictly inside the managed library or `AuthorizedPaths` via sibling temp-file rename.
  4. `get_library_dir()` — resolves and ensures the managed local library directory (`<DocumentDir>/Genmu/Scores`, fallback `<AppDataDir>/Scores`).
  5. `list_library_scores()` — scans `.genmu.json` / `.json` files in the managed library (ignoring hidden/temp files) and returns `LibraryScoreMeta` (`id`, `path`, `fileName`, `title`, `barsCount`, `tracksCount`, `updatedAt`, `sizeBytes`) sorted newest-first.
  6. `save_library_score(file_name, content)` — strictly sanitizes filenames (strips path separators, `..` traversal, control/illegal characters, and Windows reserved device names; enforces `.genmu.json`) and writes atomically into the managed library.
  7. `delete_library_score(path)` — canonicalizes both library root and target path to strictly enforce the library sandbox boundary before removing the file.
  8. `open_library_dir()` — opens the managed library directory in the OS file manager (`explorer` on Windows, `open` on macOS, `xdg-open` on Linux) without shell interpolation.
  9. `save_score_as_dialog(default_name, content)` — opens a native OS Save As dialog pre-filtered for `.genmu.json` / `.json` (defaulting to the managed library directory), registers the chosen path in `AuthorizedPaths`, and writes atomically.
  10. `get_updater_info()` — reports current app version, OS/arch, detected install kind (`nsis` / `installed` / `portable` / `app` / `appimage` / `package`), and whether in-place OTA auto-update is supported.
  11. `check_for_update(custom_endpoint?)` — fetches `latest.json` (defaulting to GitHub Releases or a strictly validated public HTTPS `.json` mirror URL, 15s timeout) via `tauri-plugin-updater` and caches the verified pending update in Rust state.
  12. `download_and_install_update()` — downloads the signed updater artifact with live `genmu://update-progress` events, verifies the Ed25519/Minisign signature against the embedded `pubkey`, runs the installer, and restarts the app cleanly.
  13. `open_release_page(url?)` — opens strictly allowlisted `https://github.com/g1331/Genmu/releases*` URLs in the system browser (used for portable/package builds or manual release notes).
- **Plugins**: `tauri-plugin-dialog` + `tauri-plugin-updater` (Ed25519 signed OTA updates via GitHub Releases `latest.json`; set `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` in CI release builds).

---

## License & Third-Party Notices

- Desktop wrapper code is licensed under the **[MIT License](../LICENSE)**.
- Desktop installers bundle **[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)**, which documents `@coderline/alphatab` (`MPL-2.0`), the five transitive `MPL-2.0` Rust crates linked via Tauri (`cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext`, `selectors`), `Apache-2.0` / `BSD-3-Clause` / `Unicode-3.0` crates, and CC0 / CC BY 4.0 audio asset attributions.
