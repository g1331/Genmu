## ELI5
In one or two plain sentences, what was happening before and what changes for the person using Genmu? For internal changes, explain who benefits and how.

Closes #

## Type of Change
- [ ] Bug fix (non-breaking change fixing an issue)
- [ ] New feature (non-breaking change adding functionality)
- [ ] Breaking change (fix or feature changing existing behavior or file format)
- [ ] Audio engine (`wood228`) / physics adjustment
- [ ] Security hardening or licensing/compliance update
- [ ] Documentation / CI / tooling

## Verification
Check all checks you ran locally (replace with notes if any were skipped):

- [ ] `npm run lint`
- [ ] `npm run build` (`dist/genmu-standalone.html`)
- [ ] `npm run build:app` (`dist/app/`)
- [ ] `npm test` (public browser E2E & `wood228` audio regression suite)
- [ ] `npm run test:ai` (AI core, MCP server, CLI & audio-diff suite)
- [ ] `cargo test --manifest-path desktop/src-tauri/Cargo.toml` *(if `desktop/` changed)*

## Before / After UI
Required whenever this PR changes visible UI, layout, controls, modals, themes, or SVG score engraving. Otherwise, delete this section.

Capture the same view, viewport size, theme, locale, and score state on the base and PR revisions, plus screenshots of any newly added panels or modals.

- **Before** — screenshot of the base revision
- **After** — screenshot(s) of the PR revision
- **What changed** — concise comparison of the visual, engraving, and interaction changes

Attach screenshots directly to the PR via the GitHub web UI or `gh pr create/edit/comment --attach` (never commit screenshots or demo recordings into git branches).

## Before / After audio
Required only when this PR changes how playback or exported audio sounds. Otherwise, delete this section.

Render the same short, shareable example on the base and PR revisions. Keep the score, tempo, tuning, mix and output level identical except for the change under review. Avoid normalizing the two clips separately.

- **Before** — link to the base revision's audio
- **After** — link to the PR revision's audio
- **What to listen for** — name the technique, timestamp and expected difference

You can attach WAV or MP3 files to a PR comment and link it here, or embed one labeled A/B video with timestamps. Use only material you can share publicly.

## Compliance, Security & Quality Checklist
- [ ] Zero copyrighted third-party tablatures, commercial VST samples, or private recordings added.
- [ ] Zero personal filesystem paths, credentials, secrets, or unstripped debug binaries added.
- [ ] Any new audio sample or acoustic dataset is strictly **CC0 1.0** or **CC BY 4.0** and documented in `THIRD_PARTY_NOTICES.md` and the corresponding subdirectory `LICENSE` file.
- [ ] Untrusted score metadata is validated (`packages/score/validate.js`) and HTML-escaped before DOM insertion; desktop CSP / `AuthorizedPaths` and MCP `--root` boundaries remain intact.
- [ ] User-facing UI, tooltips (`title`), `aria-label`, and score engraving strings support both **English (`en`)** and **Simplified Chinese (`zh`)**.
- [ ] Changes follow `.editorconfig` formatting (UTF-8, LF).
