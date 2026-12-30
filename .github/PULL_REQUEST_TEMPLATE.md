## Summary
Briefly describe the problem solved and the changes made in this PR.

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

## Compliance, Security & Quality Checklist
- [ ] Zero copyrighted third-party tablatures, commercial VST samples, or private recordings added.
- [ ] Zero personal filesystem paths, credentials, secrets, or unstripped debug binaries added.
- [ ] Any new audio sample or acoustic dataset is strictly **CC0 1.0** or **CC BY 4.0** and documented in `THIRD_PARTY_NOTICES.md` and the corresponding subdirectory `LICENSE` file.
- [ ] Untrusted score metadata is validated (`packages/score/validate.js`) and HTML-escaped before DOM insertion; desktop CSP / `AuthorizedPaths` and MCP `--root` boundaries remain intact.
- [ ] User-facing UI, tooltips (`title`), `aria-label`, and score engraving strings support both **English (`en`)** and **Simplified Chinese (`zh`)**.
- [ ] Changes follow `.editorconfig` formatting (UTF-8, LF).
