# Third-Party Notices & Audio Asset Attributions

Genmu (弦木) uses **layered licensing**:

- **Original source code and documentation**: [MIT License](LICENSE) (`Copyright (c) 2026 Tenko`).
- **Third-party software libraries**: governed by their respective open-source licenses (`MPL-2.0`, `MIT`, `Apache-2.0`, `BSD-3-Clause`, `SIL OFL-1.1`, `Unicode-3.0`, `ISC`, `Zlib`).
- **Third-party acoustic audio samples and physics datasets**: strictly **CC0 1.0** or **CC BY 4.0** — **NOT** relicensed under MIT. See also [assets/banks/LICENSE](assets/banks/LICENSE), [assets/ir/LICENSE](assets/ir/LICENSE), and [packages/physics/LICENSE](packages/physics/LICENSE).
- No commercial VST sample libraries or third-party copyrighted sheet music are bundled in Genmu.

---

## 1. Web & Node.js Software Dependencies

### `@coderline/alphatab` v1.9.0
- **Copyright**: © Daniel Kuschny and Contributors
- **License**: Mozilla Public License 2.0 (`MPL-2.0`) — https://www.mozilla.org/en-US/MPL/2.0/
- **Corresponding Source Code**: https://github.com/CoderLine/alphaTab (release tag `v1.9.0`: https://github.com/CoderLine/alphaTab/tree/v1.9.0)
- **Website**: https://alphatab.net
- **Usage & MPL-2.0 Notice**: Included unmodified as a dependency in a Larger Work (MPL-2.0 §3.3) for offline Guitar Pro (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`, `.gp7`, `.gp8`) and MusicXML score import, MIDI conversion utilities, and **native Guitar Pro 7/8 (`.gp`) multi-track export via `alphaTab.exporter.Gp7Exporter`**. Genmu uses its own SVG engraver and does not invoke alphaTab's visual renderer. Pursuant to MPL-2.0 §3.2(a), complete corresponding source code for `@coderline/alphatab` v1.9.0 is publicly available at https://github.com/CoderLine/alphaTab/tree/v1.9.0.
- **Third-Party Components Embedded Inside `@coderline/alphatab`** (per upstream `LICENSE.header`):
  1. **TinySoundFont** — License: **MIT** — © Bernhard Schelling — https://github.com/schellingb/TinySoundFont
  2. **SFZero** — License: **MIT** — © Steve Folta — https://github.com/stevefolta/SFZero
  3. **Bravura** (SMuFL music font) — Copyright: © Steinberg Media Technologies GmbH — License: **SIL Open Font License 1.1 (`SIL OFL-1.1`)** — https://scripts.sil.org/OFL / https://github.com/steinbergmedia/bravura

### `@wasm-audio-decoders/ogg-vorbis` v0.1.20
- **Copyright**: © 2021–2025 Ethan Halsall (`wasm-audio-decoders`) & © Xiph.Org Foundation (`libogg` / `libvorbis`)
- **License**: **MIT** (`@wasm-audio-decoders/ogg-vorbis`, `@wasm-audio-decoders/common`, `codec-parser`, `simple-yenc`, `@eshaz/web-worker`) + **BSD-3-Clause** (Xiph.Org `libogg` and `libvorbis` compiled to WebAssembly)
- **Source**: https://github.com/eshaz/wasm-audio-decoders (upstream codecs: https://github.com/xiph/ogg, https://github.com/xiph/vorbis)
- **Usage**: Lazy-loaded WebAssembly Ogg Vorbis fallback decoder activated only when `AudioContext.decodeAudioData` rejects `OggS` Vorbis sample banks (such as Apple WebKit on iOS, iPadOS, and macOS Safari / WKWebView).

### `ogg-opus-decoder` v1.6.16
- **Copyright**: © 2021–2025 Ethan Halsall (`wasm-audio-decoders`) & © Xiph.Org Foundation / IETF (`libopus`)
- **License**: **MIT** (`ogg-opus-decoder`, `opus-decoder`, `@wasm-audio-decoders/common`, `codec-parser`, `simple-yenc`, `@eshaz/web-worker`) + **BSD-3-Clause** (Xiph.Org `libopus` compiled to WebAssembly)
- **Source**: https://github.com/eshaz/wasm-audio-decoders (upstream codec: https://github.com/xiph/opus)
- **Usage**: Lazy-loaded WebAssembly Ogg/Opus fallback decoder activated only when `AudioContext.decodeAudioData` rejects `OggS` Opus sample banks (`wood228-harmonics` on Apple WebKit).

### Development & Test Tooling (Not Bundled in Browser/Desktop UI Artifacts)
- **`playwright-core` 1.66.0** — License: Apache-2.0 — https://github.com/microsoft/playwright (used for automated E2E tests and optional headless Chromium `wood228` offline rendering via the MCP/CLI kit).

---

## 2. Desktop Wrapper Rust Dependencies (`desktop/src-tauri/`)

The optional native desktop application in `desktop/` is built with **Tauri v2** and links the crates recorded in [desktop/src-tauri/Cargo.lock](desktop/src-tauri/Cargo.lock). There are **zero** mandatory GPL or AGPL dependencies (`r-efi` 5.3.0 / 7.2.0 is multi-licensed `MIT OR Apache-2.0 OR LGPL-2.1-or-later` and elected under `MIT` / `Apache-2.0`).

### Tauri Framework
- **Tauri v2** (`tauri 2.13.1`, `tauri-build 2`, `tauri-plugin-dialog 2`, `tauri-plugin-updater 2.14.1`, `wry 0.58.3`)
- **License**: `MIT OR Apache-2.0`
- **Source**: https://github.com/tauri-apps/tauri

### MPL-2.0 Transitive Rust Crates (Source Availability Notice — MPL-2.0 §3.2(a))

The following five Rust crates are linked unmodified as transitive dependencies of the Tauri v2 desktop binary (pulled in via `tauri` / `tauri-utils` / `dom_query` / `dirs`). Complete corresponding source code for each exact crate version is publicly available from crates.io:

| Crate | Version | License | Corresponding Source (crates.io) |
| --- | --- | --- | --- |
| `cssparser` | `0.38.0` | `MPL-2.0` | https://crates.io/crates/cssparser/0.38.0 |
| `cssparser-macros` | `0.7.1` | `MPL-2.0` | https://crates.io/crates/cssparser-macros/0.7.1 |
| `dtoa-short` | `0.3.5` | `MPL-2.0` | https://crates.io/crates/dtoa-short/0.3.5 |
| `option-ext` | `0.2.0` | `MPL-2.0` | https://crates.io/crates/option-ext/0.2.0 |
| `selectors` | `0.41.0` | `MPL-2.0` | https://crates.io/crates/selectors/0.41.0 |

Mozilla Public License 2.0 full text: https://www.mozilla.org/en-US/MPL/2.0/

### Other Permissive Desktop Rust Crate Licenses

In addition to `MIT` and dual `MIT OR Apache-2.0` crates (such as `serde`, `serde_json`, `tokio`, `tauri`, and `wry`), the desktop binary incorporates transitive crates under the following permissive licenses:

- **Apache-2.0** (https://www.apache.org/licenses/LICENSE-2.0): including `tao 0.38.1` (https://crates.io/crates/tao) and `sync_wrapper 1.0.3` (https://crates.io/crates/sync_wrapper), plus crates dual-licensed under `MIT OR Apache-2.0`.
- **BSD-3-Clause**: including `brotli 9.1.6`, `brotli-decompressor 6.4.2`, `alloc-no-stdlib 3.0.0`, and `alloc-stdlib 0.3.0` (copyright their respective authors; redistributed under BSD-3-Clause conditions without endorsement).
- **Unicode-3.0** (https://www.unicode.org/license.txt): ICU4X and Unicode data crates (including `icu_collections 2.4.0`, `icu_locale_core 2.4.0`, `icu_normalizer 2.4.0`, `icu_properties 2.4.0`, and companion `icu_*` / `litemap` / `tinystr` / `writeable` / `zerovec` crates), © Unicode, Inc. and ICU4X Contributors.
- **ISC / Zlib / BSL-1.0 / CC0-1.0 / CDLA-Permissive-2.0**: remaining permissive transitive utility & TLS/verification crates recorded in `desktop/src-tauri/Cargo.lock` (including `minisign-verify`, `ring`, `rustls-webpki`, and `webpki-root-certs 1.0.12` under `CDLA-Permissive-2.0`).

---

## 3. Acoustic Audio Assets & Physics Data (`assets/banks/`, Release Soundbanks & `packages/physics/`)

All audio samples and GuitarSet-derived acoustic datasets below are **excluded from the root MIT License** and remain governed by **CC0 1.0** or **CC BY 4.0**. Downstream users must not relicense CC BY 4.0 materials under MIT.

> **Active Soundbank Pack (`genmu-banks-v0.2.0.tar.gz`) & First-Party Room IR (`assets/ir/`)**: To keep the main Git repository lightweight, active third-party `wood228` binary samples (`steel`, `bass`, `body`, `contact`, `hammer`, `microphone-and-mutes` `mu_*` subset, `wood228-harmonics`) are distributed as a SHA-256 verified GitHub Release archive fetched via `npm run fetch-banks`. The `wood228-room` impulse response (`room_wood228`) is always built directly from the Git-tracked first-party **CC0 1.0** `assets/ir/room_wood228.pcm` (ignoring any legacy `wood228-room` file inside v0.2.0 archive caches). Legacy archived banks (`natural`, `artificial`, `treble`, `contact227`) remain documented below for provenance completeness.

### Meta Open Sound — Steel Guitar (`steel`, `bass`; legacy: `natural`, `artificial`)
- **License**: CC0 1.0 Universal (Public Domain Dedication) — https://creativecommons.org/publicdomain/zero/1.0/
- **Source**: https://github.com/facebookincubator/Meta-open-sound
- **Modifications**:
  - Sliced, pitch-calibrated, loudness-normalized, quality-audited (192 quarantined takes removed from the active `wood228` soundbank pack), and encoded to Ogg Vorbis.
  - **`bass` derived processing**: Includes low-register Drop C2 / C♯2 / D2 (`bo_36`–`bo_38`) bass-extension takes derived and calibrated beyond upstream Meta Steel's standard E2 floor to support 7-layer extended acoustic bass playback.

### Freesound Acoustic Body Percussion & String Contact (`body`, `contact`)
- **License**: CC0 1.0 Universal (Public Domain Dedication) — https://creativecommons.org/publicdomain/zero/1.0/
- **Sources** (each verified CC0 1.0):
  - `leaving.february` — https://freesound.org/people/leaving.february/sounds/674811/
  - `CVLTIV8R` — https://freesound.org/people/CVLTIV8R/sounds/800563/
  - `deadrobotmusic` (muted guitar strums) — https://freesound.org/people/deadrobotmusic/sounds/570837/
  - `shatterstars` (instrument contact transients) — https://freesound.org/people/shatterstars/sounds/572480/
- **Modifications**: Sliced, denoised, pitch/level calibrated, filtered, and packed as compact 16-bit PCM banks.

### GuitarSet 1.1.0 (`packages/physics/radiation.json`, `packages/physics/profile.json`; legacy banks: `treble`, `contact227`)
- **License**: Creative Commons Attribution 4.0 International (`CC BY 4.0`) — https://creativecommons.org/licenses/by/4.0/
- **Authors**: Qingyang Xi, Rachel M. Bittner, Johan Pauwels, Xuzhou Ye, Juan P. Bello (2019)
- **Source**: https://zenodo.org/records/3371780
- **Files Covered**:
  - `packages/physics/radiation.json` — 20 isolated single-note attack transient clips (`gs60_142`, `gs60_153`, `gs61_2`, `gs61_60`, `gs61_66`, `gs62_0`, etc.) encoded as 16-bit PCM alongside measured spectral decay envelopes extracted from `GuitarSet/audio_mono-mic`.
  - `packages/physics/profile.json` — acoustic radiation and harmonic decay profile coefficients fitted from `GuitarSet/audio_mono-mic` (`"source": "GuitarSet/audio_mono-mic"`).
  - Legacy banks `treble` (Ogg Vorbis) and `contact227` (16-bit PCM), excluded from the active v0.2.0 `wood228` archive.
- **Modifications**: Isolated single-note attacks and string-contact transients extracted from mono microphone recordings, pitch-stabilized, windowed, level-calibrated, filtered, parameterized into radiation profiles, and encoded.
- **No Endorsement**: The GuitarSet authors do not endorse this software.

### AG-PT-set (`wood228-harmonics`, `microphone-and-mutes`, `hammer`; legacy: `treble`)
- **License**: Creative Commons Attribution 4.0 International (`CC BY 4.0`) — https://creativecommons.org/licenses/by/4.0/
- **Authors**: Domenico Stefani, Luca Turchet, University of Trento CIMIL (2023)
- **Source**: https://zenodo.org/records/10159492
- **Subsets Used**:
  - DavRos (Maton EBG-808, 2020-08-20 `soundholepick`, `naturalharmonics`, `hammeron`; 2020-08-22 `palmmute`)
  - GiaFer (Taylor 114 CE, LR Baggs Anthem, 2020-08-16 `p`/`mf`/`f` 1–6 string `naturalharmonics` in `wood228-harmonics`)
- **Modifications**:
  - `hammer`, `microphone-and-mutes` (active `mu_*` palm-mute subset in v0.2.0; legacy `air_*` takes omitted), and legacy `treble`: Note-segmented, hum-cleaned, pitch-calibrated, enveloped, and transcoded to 48 kHz Ogg Vorbis.
  - `wood228-harmonics`: Note-segmented, pitch-calibrated, onset/bell-RMS audited, MMSE-LSA denoised, and encoded to 48 kHz Ogg/Opus.
- **No Endorsement**: The AG-PT-set authors and University of Trento CIMIL do not endorse this software.

### Genmu 3D Wood Studio Room Impulse Response (`wood228-room`, `assets/ir/room_wood228.pcm`)
- **License**: **CC0 1.0 Universal (Public Domain Dedication)** — https://creativecommons.org/publicdomain/zero/1.0/ (see [assets/ir/LICENSE](assets/ir/LICENSE))
- **Provenance**: First-party reproducible physical 3D asymmetric hardwood-studio room impulse response deterministically synthesized by `tools/gen-wood228-room-ir.py` (3D image-source early reflections + 16-channel prime-delay Hadamard FDN with wood/air damping + 240 Hz HPF / 6.2 kHz LPF voicing, 48 kHz stereo 16-bit PCM, 45,600 frames = 0.95 s, `RT60 ≈ 0.66 s`, unit stereo L2 calibration).
- **Retirement of Legacy OpenAIR Room IR**: The earlier `v0.2.0`–`v0.2.4` OpenAIR Spring Lane-derived `room_wood228.pcm` has been completely retired and replaced in all active standalone HTML, PWA/Tauri split-asset, and repacked soundbank builds; zero bytes of OpenAIR data enter active distributions.

---

## 4. Trademarks & Non-Affiliation Disclaimer

- **Guitar Pro** (and `.gp` / `.gp3`–`.gp8` / `.gpx` file-format references) is a registered trademark of **Arobas Music**.
- **MuseScore**, **Dorico** (Steinberg Media Technologies GmbH), **Sibelius** (Avid Technology), **Tauri**, **Claude** (Anthropic), **Cursor**, **OpenAI Codex**, **Antigravity** (Google), **Windows**, **macOS**, **Linux**, and guitar instrument/pickup brand names cited strictly in upstream academic dataset provenance (e.g., Maton, Taylor, LR Baggs) are trademarks or registered trademarks of their respective owners.
- All third-party product names and trademarks are used strictly for nominative interoperability description or academic dataset provenance. **Genmu (弦木) is an independent open-source project and is not affiliated with, sponsored by, or endorsed by Arobas Music or any other trademark holder.**
