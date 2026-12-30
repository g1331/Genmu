# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.2.x` | Yes |
| `< 0.2.0` | No |

---

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

Instead, please disclose vulnerabilities privately through **GitHub Private Vulnerability Reporting**:

- Open the repository **Security** tab → **Advisories** → **Report a vulnerability** (`https://github.com/g1331/Genmu/security/advisories/new`).

To help us reproduce and remediate the issue quickly, please include:

1. Affected target(s): **Portable Standalone HTML**, **Offline PWA (`dist/app/`)**, **Desktop App (Tauri v2)**, **MCP Server (`packages/mcp/server.cjs`)**, or **Headless CLI (`tools/genmu-cli.cjs`)**.
2. Genmu version, operating system, and browser/WebView runtime.
3. Clear reproduction steps or a minimal proof-of-concept score/input (synthetic data only; please do not attach copyrighted sheet music or commercial recordings).
4. Impact assessment (e.g., DOM XSS, sandbox escape, path traversal, ZIP/DoS exhaustion).

### Response Timeline

- **Initial acknowledgment**: within **72 hours**.
- **Triage & remediation plan**: within **7 days**.
- **Coordinated disclosure**: we will work with you to publish a fix and security advisory before public disclosure.

---

## Security Architecture & Trust Boundaries

Genmu is designed to process user-supplied and external score files offline while containing untrusted inputs across all three distribution targets and the AI MCP/CLI kit:

### 1. Untrusted Score & Archive Inputs (Web, PWA, Desktop, CLI, MCP)
- Imported `.gp` / `.gp3`–`.gp8` / `.gpx`, `.musicxml` / `.xml` / `.mxl`, and `.genmu.json` files are treated as **untrusted input**.
- `packages/score/validate.js` enforces strict schema validation: title length limits (`<= 200` chars), hex color regex validation (`/^#[0-9a-fA-F]{3,8}$/`), rejection of prototype-pollution keys (`__proto__`, `constructor`, `prototype`), valid string keys (`'0'..'5'`), and bounded bar/column/tempo/stop/annotation counts.
- Compressed `.gp` and `.mxl` containers undergo ZIP Central Directory bomb pre-checks (`<= 64` entries, `<= 32 MB` total uncompressed size) plus alphaTab decoding buffer caps (`16 MB`) before parsing.
- Score metadata (song titles, track names, annotations) is HTML-escaped before DOM insertion to prevent DOM XSS.

### 2. Desktop Sandbox (Tauri v2 — `desktop/src-tauri/`)
- **Strict Content Security Policy (CSP)**: `desktop/src-tauri/tauri.conf.json` enforces a strict CSP blocking inline scripts and unauthorized outbound network access.
- **Rust `AuthorizedPaths` Filesystem Sandbox**: `read_local_file_b64` and `write_local_file_text` reject arbitrary paths. Every path is canonicalized in Rust and permitted only when located inside the managed library (`Documents/Genmu/Scores`, fallback `<AppDataDir>/Scores`) or explicitly registered by Rust through verified native OS entrypoints (CLI launch argument, OS drag-and-drop `WindowEvent::DragDrop`, or native Save As dialog).
- **Extension Allowlists & Atomic Writes**: Read IPC commands permit only score extensions (`.gp`, `.gp3`–`.gp8`, `.gpx`, `.musicxml`, `.xml`, `.mxl`, `.json`, capped at 50 MB); write IPC commands permit only `.genmu.json` / `.json` (capped at 50 MB) via atomic sibling temp-file rename.
- **Minimal Plugin Capabilities**: `tauri-plugin-fs` is excluded; only `tauri-plugin-dialog` is enabled with scoped capabilities in `desktop/src-tauri/capabilities/default.json`.

### 3. Offline PWA Service Worker (`dist/app/sw.js`)
- Caches strictly by explicit allowlist (`SHELL_URLS` and `BANK_URLS`) with scoped cache buckets, using Network-First strategy for `banks/manifest.json` so soundbank updates are not pinned indefinitely.

### 4. MCP Server & Headless Offline Renderer (`packages/mcp/`, `packages/ai/`)
- **Workspace Root Confinement**: `packages/mcp/server.cjs` restricts all file reads and writes to the configured root directory (`--root <dir>` or `GENMU_MCP_ROOT`, defaulting to `process.cwd()`). Cross-directory access requires explicit opt-in via `--allow-any-path`.
- **Write Extension Allowlist**: Output writes are limited to `.genmu.json`, `.json`, `.musicxml`, `.xml`, `.gp`, and `.wav`.
- **Resource & Protocol Bounds**: JSON-RPC frames are capped at `16 MB`, batch requests at `32`, active sessions at `32` (LRU eviction), score files at `30 MB`, WAV inputs at `100 MB`, and render segments at `600 s` (`padTailSec <= 10`).
- **Offline Chromium Isolation**: Headless `wood228` rendering launches Playwright Chromium contexts with `offline: true` and standard browser sandboxing enabled.

### 5. Build & Supply-Chain Integrity
- Prebuilt `packages/physics/string.wasm` is stripped of debug/producer metadata and SHA-256 verified during builds.
- Externalized release soundbanks (`npm run fetch-banks`) are SHA-256 verified against `assets/banks-manifest.json` before extraction.
- CI workflows declare minimal `permissions: { contents: read }` and install Node dependencies with `npm ci --ignore-scripts`.
