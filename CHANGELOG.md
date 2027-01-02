# Changelog

All notable changes to **Genmu (弦木)** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [0.2.5] — Layered Performance/Acoustic Architecture, Palette & Inspector Redesign, Apple WebKit Ogg WASM & CC0 Room IR

### Added
- **Three-Layer Score vs. Performance/Acoustic Architecture (#64, #65, #67, #68)**:
  - Added per-string right-hand fingering (`rhFinger` `p/i/m/a/c`) with score engraving, Guitar Pro / MusicXML round-trip support, and fingertip/nail tone shading, alongside cross-time left-hand finger-hold conflict validation and a physical fretted sustain cap (#64, #67).
  - Added per-track `acoustics` body profiles (`bodyPreset` + 4 resonance sliders), per-string `pluckPos` & `releaseMs` performance controls, and layered CLI `--layer` / `inspect --sustain` commands (#65, #68).
- **Per-String Two-Hand Techniques & Composite Percussion Shaping (#51, #52, #56, #57)**:
  - Added per-string two-hand techniques (`fx.rightTap`, `fx.tapH`) across score validation, engraving, playback, and interop (#51, #56).
  - Added composite percussion 4-axis timbre shaping (`hitTone`) and `autoPerc` layer gating (#52, #57).
- **Idle Open-String Sympathetic Coupling & Audio-Diff Diagnostics (#66, #69)**:
  - Enabled idle open-string body-hit sympathetic coupling (`1.25 s` window) and added `audio-diff` spectral-band, transient-hardness, and ring-over diagnostic metrics (#66, #69).
- **Apple WebKit On-Demand WebAssembly Ogg Fallback Decoders (#78, #82)**:
  - Added lazy WebAssembly Ogg Vorbis & Ogg/Opus fallback decoders for Apple WebKit environments (iOS, iPadOS, and macOS Safari / WKWebView) with automatic `AudioContext.sampleRate` resampling (#78, #82).
- **Automated Nightly Channel & CI-Gated Pages Deployment (#58, #59, #71, #72)**:
  - Added an automated immutable Nightly release channel (`nightly/latest.json` OTA feed) with an in-app Stable / Nightly channel switcher (#58, #59).
  - Gated GitHub Pages Web/PWA deployment on passing `main` CI runs (#71, #72).

### Changed
- **Left Technique Palette & Layered Right Inspector Redesign (#70, #73, #74, #76, #80, #81)**:
  - Reorganized the Left Technique Palette into a clear Left-Hand / Right-Hand hierarchy with sub-categories (#70, #74).
  - Consolidated Attack Mute buttons into a unified `AM` button within a `3 × 3` Body & Perc grid (`AM↓` default + direction/modifier popover) (#80, #81).
  - Refactored the Right Inspector into 4 layered tabs (`Score / Perform / Track / Space`) exposing `pluckPos`, `releaseMs`, `acoustics`, and beat/track performance resets (#73, #76).
- **First-Party CC0 1.0 Wood-Studio Room Impulse Response (#79, #83)**:
  - Replaced the legacy OpenAIR `wood228-room` IR with a first-party, reproducible **CC0 1.0** physical 3D wood-studio room impulse response (`assets/ir/room_wood228.pcm`) (#79, #83).

### Fixed
- **Background Tab & Mobile Audio Playback Stability (#60, #61)**:
  - Stabilized background-tab and mobile playback via Web Worker sympathetic resonance generation, thorough live voice lifecycle cleanup, and adaptive mobile `playback` latency buffering (#60, #61).
- **Acoustic Continuity for Tapping, Rapid Tremolo & Repeated Body Hits (#75, #77)**:
  - Fixed the `tapForce = 0` +6 dB loudness discontinuity, added rapid same-string tremolo / `p-i-m-a` take rotation with `vibCarry` re-pluck softening, and added golden-ratio pool rotation plus `plateCarry` soundboard compliance for repeated `PM` / `Body` hits (#75, #77).
- **Tap Calibration, Offline CLI Rendering, Interop & CI Hygiene (#47, #49, #50, #53, #54, #55, #62, #63)**:
  - Calibrated right-hand tap (`R.H.T.`) loudness and transient balance (#55).
  - Added batched `OfflineAudioContext` scheduling and chunked WAV transfer for long-score CLI rendering (#49, #54).
  - Preserved Guitar Pro anacrusis bar length and per-string note durations (#47, #53), fixed fingering validation, CLI read techniques, and percussion meter underflow (#50), and hardened CI LSB tolerance and Cargo bundle cache hygiene (#62, #63).

---

## [0.2.4] — Fingerstyle Technique Completeness, Wood228 Acoustic Upgrade, Touch Ergonomics & Full-Range Fretboard

### Added
- **P0 Fingerstyle Articulations, Modals & Interop (#36)**:
  - Exposed P0 fingerstyle articulations in the notation palette and shortcuts (`staccato`, `accent`/`^`, `ghost`, `wideVib`, `neckVib`, `catchBrush`, `clearTop`, `L.H.`/`R.H.T.` tapping, `AM↑`, `arpeggio` `↓`/`↑`, `Shift+V` vibrato cycling).
  - Added interactive Bend Curve (`Shift+B`), Grace Note (`Shift+G`), and AM Acoustic Modifiers modals with live auditioning, plus full Guitar Pro 7 (`.gp`), MusicXML 4.0, and AI/MCP round-trip support.
- **P1 Advanced Fingerstyle Techniques (#37)**:
  - Added end-to-end score, `wood228` engine, SVG engraving, UI, virtual fretboard, GP7/MusicXML/MIDI interop, and AI/MCP support for multi-node harp harmonics (`+5/+7/+9/+12/+19` with harmonic slides/bends/vibrato), tambora (`Tamb.`), 4- and 5-finger rasgueado (`Ras.×4/×5`), fingerstyle tremolo, and dynamic peg detuning.
- **P2 Fingerstyle Techniques & Bar-Level Acoustic SFX (#38)**:
  - Added string-level Bartók snap pizzicato (`⊕`), pre-pluck fingernail plant click (`‹`), and special pluck zones & short-string chimes (`bridge` / `capo` / `nut` — `Pont.` / `夹后` / `枕后`).
  - Added bar-level acoustic guitar SFX (`b.sfx`): Golpe pickguard tap (`Π`/`Π↑`), sustained body brush / wood swish (`擦箱`), wound-string longitudinal scrape (`刮↓`/`刮↑`), and audible right-hand choke (`切`/`Choke`), reusing existing CC0 soundbanks.
- **Bravura Palette, 2D Bend Editor, Mixer Meters & Home SVG Previews (#39, #43)**:
  - Replaced text-heavy palette buttons with locally embedded Bravura SMuFL glyphs and custom fingerstyle SVGs in recessed segmented wells, introducing a hybrid icon + short-label default layout with a persisted compact icon-only (`Text / Icon`) toggle (#43).
  - Differentiated transport, volume fader, and pan slider morphologies with live per-track level meters in the mixer, added cached 2-bar SVG score previews on Home library cards, and upgraded the Bend modal with direct 2D pointer-capture curve editing.
- **Tablet & Mobile Touch Ergonomics (#42)**:
  - Added OS safe-area inset handling, a zero-IME touch fret keypad (`#gtpTouchPad`), single-finger scroll / tap / long-press / range-selection gesture disambiguation, and a guitar-in-lap Reading Practice HUD with large touch transport and speed controls.
- **Complete Technique Editing Pipelines & Capo-Aware Full-Range Fretboard (#44)**:
  - Wired all 11 remaining technique and score-editing pipelines end-to-end: touch-accessible multi-variant picker (`#gtpVariantMenu` via long-press / `Alt+Click` with active badges), left-hand fingering (`T/1–4`), beat text annotations (`Shift+T`), custom strum speed (`c.spread`), mid-bar capo/Spider Capo and mid-bar tempo editing, grace note placement (`beforeBeat`/`onBeat`), slide pickup & grace-slide controls, `muteStop` / keep-ring rest, double-dot & 5-/6-tuplets, and `amUp`/`amMod` controls.
  - Upgraded the virtual fretboard to a Capo-aware full-range input surface supporting `15`/`20`/`24+` fret ranges, Capo Focus view, click-to-toggle note entry, right-click erase, and auto-advance.
- **Acoustic Diagnostics & Automated Web/PWA Deployment (#34, #41)**:
  - Added zero-overhead 7-layer `wood228` diagnostic isolation and portable `tools/wood228-eval.cjs` (`render` / `blind` / `ref` R-A-B evaluation harness), along with core acoustic fingerstyle vision documentation (#41).
  - Added `.github/workflows/pages.yml` to automatically build and deploy the split-asset Web/PWA (`dist/app/`) to GitHub Pages (#34).

### Changed
- **`wood228` Acoustic Engine Physics & Continuity Upgrade (#40, #41)**:
  - Enabled calibrated dynamic pluck-touch shaping, pre-audited 183-take timbre-continuous round-robin rotation, altered-tuning formant/air compensation with down-tuned `repluck` lead parity, 8-harmonic + 8-plate modal body coupling with pre-bend tracking and mid-song damp recovery, unified wound-string grip shifts, and spot-aware body-hit sympathetic coupling (#40).
  - Restored expressive accented strum and open-chord timbral contrast with two-stage upper-partial sustain evolution, and tightened body-hit soundbox fusion and seek-damping physics (#41).

### Fixed
- **Auto-Shift Barline Clamping, Tie Sustain & Percussion Palette Polish (#35)**:
  - Clamped newly inserted beats to available room before the next onset or barline (`fitNewBeatLen`), blocked auto-shift overflow past barlines with bilingual feedback, fixed 1-tick tie chain and legacy `tieOrigLen` edge cases, and aligned `boardSlap` / `lightMute` / `TA` / palette `PM` written rhythm state.
- **Muted AM Rendering & Interop (#38)**:
  - Preserved dead-note (`×`) and palm-mute (`P.M.`) states when applying `AM`/`AM↓`/`AM↑` across UI editing, SVG engraving, GP7/MusicXML/AI round-trips, and `wood228` playback instead of clearing mute flags to ringing open strings.
- **TAB Strum & Arpeggio Arrow Alignment (#39)**:
  - Aligned internal cross-string TAB strum and arpeggio arrowhead orientation with standard Guitar Pro / alphaTab conventions.

---

## [0.2.3] — Percussion Beat Durations & Auto-Shift Rhythm Editing

### Added
- **Auto-Shift Beat Duration Editing (`自动顺延`) (#31)**:
  - Changing written durations (duration palette buttons, keyboard shortcuts, dots, triplets, and inspector) now shifts subsequent beats in the active track's bar automatically by default, keeping chords, hits, rests, stops, annotations, and capo changes aligned together.
  - Added a locally persisted **Auto shift / 自动顺延** toggle under Duration to switch between auto-shifting and fixed-position editing, with upfront confirmation before adding an overflow bar across tracks and full single-step undo support.
- **Delete Auto-Shift Integration (#32)**:
  - `Delete`, `Backspace`, and the erase action now close the remaining gap within the current bar when removing the last note or percussion hit on a beat (respecting the Auto shift toggle), while leaving multi-note beats, neighboring bars, explicit stops, tie continuations, and overlapping secondary voices intact.

### Fixed
- **Standalone Percussion Beat Durations & Natural String Sustain (#30)**:
  - Percussion-only beats now carry explicit written durations with TAB stems/flags/beams and staff cross noteheads so standalone kicks/hits no longer trigger false missing-beat warnings or damp previously ringing guitar strings (add an explicit rest when silence is desired).
  - Preserved inferred beat lengths in legacy chords/hits up to the next onset without damping remaining ringing strings, aligned percussion lane selection with on-screen display (including legacy PM kicks), and corrected 32nd-note triplet spelling.

---

## [0.2.2] — Wood228 Pitch & Physics Fidelity, GP/MusicXML/AI Interop, Video Strip, Save Safety & Native Export Pickers

### Added
- **Native Export Save-As & Folder Pickers**:
  - Added native Tauri Save-As dialogs (`export_file_as_dialog`), authorized export folder sandbox (`pick_export_dir_dialog`, `write_export_file_in_dir`, `open_export_dir`), and Web File System Access API pickers (`showSaveFilePicker` / `showDirectoryPicker`) across `.wav`, multi-track stems, `.gp`, `.musicxml`, `.mid`, `.genmu.json`, and `.webm` exports.
- **Complex Guitar Pro Bend Fitting (`fitGpBend`)**:
  - Automatically fits 5+ point and non-uniform-middle bend curves into alphaTab's ≤4-point GPIF representation while emitting explicit `COMPLEX_BEND_SIMPLIFIED` downgrade warnings when lossy and leaving source projects untouched.
- **PR Audio Evidence Template**:
  - Updated `.github/PULL_REQUEST_TEMPLATE.md` with ELI5 summary and Before/After audio evidence guidance.

### Fixed
- **Wood228 Audio Engine Pitch, Resonance, Strumming & Bend/Vibrato Physics (#24, #29)**:
  - Enforced `WOOD228_QUARANTINED` sample isolation across all pitched string paths (`L.H.` tap, `AM`, 2-/3-finger `Ras.`, bends, unlinked/linked `H/P`, `R.H.T.+slide`, slide landings, and pitched `fullStop`) with exact `steelPitchComp()` semitone-alias compensation, eliminating ~70–95 cent sharp intonation errors while keeping technique attack/timbre intact.
  - Kept muted upstrokes audible between short Wood228 `AM` nail sweeps without losing natural accent contrast (`#29`), balancing early sample attack energy across velocity layers.
  - Wired per-track volume and stereo pan into the sympathetic resonance layer (`coupling.js`, `voice.js`) and synced bar-level, mid-bar (`capoChanges`), and Spider Capo changes into sympathetic resonance tuning.
  - Isolated `renderSegment()` from future-bar resonance bleed while preserving legitimate decay tails inside the requested range.
  - Preserved destination `fx.bend` on merged legato slides, properly reset root/intermediate bends across plain middle notes in multi-hop legato slide chains (`5(bend)→7(plain)→9(bend)`), anchored bend action speed to notated duration rather than auto-sustain, and enabled Bend + Vibrato coexistence via additive Web Audio `ConstantSourceNode` modulation.
  - Isolated percussion bus gains per track (`hitInput(trackIndex, hitGain)`) so switching active-track focus never mutes or alters a soloed percussion track.
- **Video Strip Recording, Dismissal & Fretboard Preview (#28, closes #7–#11)**:
  - Tapped score audio before speaker mute so Video Strip records the guitar cleanly even in Ref Only monitoring mode while keeping reference audio out of the recording.
  - Unified discard confirmation across `Esc`, `×`, and backdrop clicks, ensured Stop & Save waits for the final chunk and downloads once, tracked mid-bar full/partial capo changes and high frets (up to fret 24) accurately in Full view, and injected `GENMU_BUILD_VERSION` into the Video Strip footer.
- **Guitar Pro, MusicXML & AI Transcription Fidelity (#25)**:
  - Hardened Guitar Pro `.gp` round-trip (`gp-markers.js`, `import-gp.js`, `export-gp.js`) for `AM↓`/`AM↑`, `TA`, `PM` vs Palm Mute separation, left-hand thumb `Fingers.Thumb = 0`, 3x idempotency, percussion deduplication by both time and normalized hit kind (`PM + slap` / `PM + tap` both survive; `PM + PM` rings once), and tightened Chinese slap-prefix detection so ordinary annotations such as `拍号变化` are never misparsed as slaps.
  - Fixed MusicXML 4.0 round-trip repeat unfolding stability, non-onset mid-bar tempo changes, paired hammer-on/pull-off `start`/`stop` markers, and independent per-string chord durations.
  - Fixed AI `optimizeFingering()` crashes on same-string pitch conflicts (`[40,41]`, `[87,88]`), unified `effectiveCapoAt()` for mid-bar / Spider Capo across `readBars()`, harmonics, and validation, and cleaned stale technique metadata on `set_note` / `delete_note`.
- **Save Safety, Multi-Track Editing, Practice Sync, MIDI & Update Dialog UI (#26)**:
  - Isolated persistent `scoreId`, per-tab session handles and recovery drafts, honest IndexedDB failure reporting, save-token versioning, and strict per-target write serialization across same-tab saves, IndexedDB, Tauri Desktop, and cross-tab distinct `FileSystemFileHandle` instances pointing to the same underlying file (`isSameEntry()` coordination).
  - Separated full-track bar structure edits (`spliceMasterBars`) from single-track content edits so `Ctrl+X`/`Ctrl+V` on one track never deletes notes/percussion from other tracks.
  - Fixed Spider Capo stem export pitch bleed (`buildStemProject`), loop speed trainer wrap/undo pollution, backing-audio scaled-time sync, MIDI mid-bar capo & hybrid percussion export, and centered zero-overflow `dialog.updDialog` update modal layout.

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
