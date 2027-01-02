#!/usr/bin/env node
'use strict';

/**
 * Genmu Tauri v2 Updater Manifest (`latest.json`) Builder & Validator.
 *
 * Scans a release staging directory containing Tauri v2 updater artifacts and
 * their cryptographic Ed25519/Minisign `.sig` files, validates every signature
 * payload, and emits a Tauri v2 `tauri-plugin-updater` static `latest.json`.
 *
 * Usage:
 *   node tools/build-updater-manifest.cjs --version 0.2.1 --repo g1331/Genmu --dir release-staging --out release-staging/latest.json
 */

const fs = require('node:fs');
const path = require('node:path');

function validateMinisignSignature(sigText, label) {
  const trimmed = String(sigText || '').trim();
  if (!trimmed) {
    throw new Error(`Empty updater signature file: ${label}`);
  }
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(trimmed)) {
    throw new Error(`Updater signature is not valid base64: ${label}`);
  }
  const decoded = Buffer.from(trimmed.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (!decoded.startsWith('untrusted comment:')) {
    throw new Error(`Updater signature missing Minisign header ("untrusted comment:"): ${label}`);
  }
  const lines = decoded.trim().split(/\r?\n/);
  if (lines.length < 4) {
    throw new Error(`Updater signature appears truncated (${lines.length} lines): ${label}`);
  }
  return trimmed.replace(/\s+/g, '');
}

function readMatchingSignature(dir, assetFile) {
  const sigFile = assetFile + '.sig';
  const sigPath = path.join(dir, sigFile);
  if (!fs.existsSync(sigPath)) return null;
  const raw = fs.readFileSync(sigPath, 'utf8');
  return validateMinisignSignature(raw, sigFile);
}

function isUpdaterCandidate(fileName) {
  if (/-setup\.exe$/i.test(fileName)) return true;
  if (/\.msi$/i.test(fileName)) return true;
  if (/\.app\.tar\.gz$/i.test(fileName)) return true;
  if (/\.AppImage$/i.test(fileName) && !/^linuxdeploy/i.test(fileName)) return true;
  return false;
}

function extractEmbeddedSemver(fileName) {
  const base = String(fileName || '')
    .trim()
    .replace(/\.sig$/i, '')
    .replace(/(?:-setup\.exe|\.msi|\.AppImage|\.app\.tar\.gz)$/i, '');
  const m = base.match(/(?:^|[^0-9A-Za-z.])v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?=$|[^0-9A-Za-z.-])/);
  return m ? m[1] : null;
}

function detectUpdaterPlatforms(dir, baseUrl, opts = {}) {
  if (!fs.existsSync(dir)) {
    throw new Error(`Staging directory does not exist: ${dir}`);
  }
  const cleanVersion =
    opts && opts.cleanVersion ? String(opts.cleanVersion).trim().replace(/^v/i, '') : '';
  const strict = Boolean(opts && opts.strict);

  const files = fs
    .readdirSync(dir)
    .filter((f) => fs.statSync(path.join(dir, f)).isFile())
    .sort();

  const eligibleFiles = [];
  const versionMismatches = [];

  for (const f of files) {
    if (!isUpdaterCandidate(f)) continue;
    const embeddedVer = extractEmbeddedSemver(f);
    if (cleanVersion && embeddedVer && embeddedVer !== cleanVersion) {
      versionMismatches.push(`${f} (embedded ${embeddedVer}, expected ${cleanVersion})`);
      continue;
    }
    eligibleFiles.push(f);
  }

  if (strict && versionMismatches.length > 0) {
    throw new Error(
      `Stale or conflicting updater artifacts in ${dir} do not match version ${cleanVersion}:\n  - ${versionMismatches.join('\n  - ')}`
    );
  }

  const candidatesByKey = new Map();
  const registerCandidate = (key, fileName) => {
    if (!candidatesByKey.has(key)) candidatesByKey.set(key, []);
    candidatesByKey.get(key).push(fileName);
  };

  // 1. Windows NSIS (*-setup.exe) & MSI (*.msi)
  for (const nsisExe of eligibleFiles.filter((f) => /-setup\.exe$/i.test(f))) {
    registerCandidate('windows-x86_64-nsis', nsisExe);
  }
  for (const msiFile of eligibleFiles.filter((f) => /\.msi$/i.test(f))) {
    registerCandidate('windows-x86_64-msi', msiFile);
  }

  // 2. macOS updater bundles (*.app.tar.gz)
  for (const macFile of eligibleFiles.filter((f) => /\.app\.tar\.gz$/i.test(f))) {
    if (/(?:x86_64|x64)/i.test(macFile)) {
      registerCandidate('darwin-x86_64', macFile);
    } else if (/universal/i.test(macFile)) {
      registerCandidate('darwin-aarch64', macFile);
      registerCandidate('darwin-x86_64', macFile);
    } else {
      // Default Tauri macOS runner in release.yml is macos-latest (aarch64)
      registerCandidate('darwin-aarch64', macFile);
    }
  }

  // 3. Linux AppImage (*.AppImage, excluding linuxdeploy build helpers)
  for (const img of eligibleFiles.filter((f) => /\.AppImage$/i.test(f) && !/^linuxdeploy/i.test(f))) {
    if (/(?:aarch64|arm64)/i.test(img)) {
      registerCandidate('linux-aarch64', img);
    } else {
      registerCandidate('linux-x86_64', img);
    }
  }

  const conflicts = [];
  for (const [key, list] of candidatesByKey.entries()) {
    if (list.length > 1) {
      conflicts.push(`${key}: ${list.join(', ')}`);
    }
  }
  if (strict && conflicts.length > 0) {
    throw new Error(
      `Multiple conflicting updater artifacts map to the same platform key in ${dir}:\n  - ${conflicts.join('\n  - ')}`
    );
  }

  const platforms = {};
  const missingSigs = [];

  const pickCandidate = (key) => {
    const list = candidatesByKey.get(key);
    if (!list || list.length === 0) return null;
    if (cleanVersion && list.length > 1) {
      const exact = list.find((f) => extractEmbeddedSemver(f) === cleanVersion);
      if (exact) return exact;
    }
    return list[0];
  };

  const attach = (key, fileName) => {
    const sig = readMatchingSignature(dir, fileName);
    if (!sig) {
      missingSigs.push(`${key} -> ${fileName}.sig`);
      return false;
    }
    platforms[key] = {
      signature: sig,
      url: `${baseUrl}/${encodeURIComponent(fileName)}`,
    };
    return true;
  };

  const nsisExe = pickCandidate('windows-x86_64-nsis');
  if (nsisExe) {
    if (attach('windows-x86_64-nsis', nsisExe)) {
      platforms['windows-x86_64'] = { ...platforms['windows-x86_64-nsis'] };
    }
  }
  const msiFile = pickCandidate('windows-x86_64-msi');
  if (msiFile) {
    const ok = attach('windows-x86_64-msi', msiFile);
    if (ok && !platforms['windows-x86_64']) {
      platforms['windows-x86_64'] = { ...platforms['windows-x86_64-msi'] };
    }
  }
  for (const key of ['darwin-aarch64', 'darwin-x86_64', 'linux-aarch64', 'linux-x86_64']) {
    const fileName = pickCandidate(key);
    if (fileName) {
      attach(key, fileName);
    }
  }

  return { platforms, missingSigs, skippedVersionMismatches: versionMismatches };
}

function buildUpdaterManifest(opts) {
  const rawVersion = String(opts.version || '').trim();
  const cleanVersion = rawVersion.replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(cleanVersion)) {
    throw new Error(`Invalid SemVer version: "${rawVersion}"`);
  }
  const tag = String(opts.tag || `v${cleanVersion}`).trim();
  const repo = String(opts.repo || 'g1331/Genmu').trim();
  const baseUrl = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}`;
  const pubDate = opts.pubDate || new Date().toISOString();

  let notes = typeof opts.notes === 'string' ? opts.notes.trim() : '';
  if (!notes && opts.notesFile && fs.existsSync(opts.notesFile)) {
    notes = fs.readFileSync(opts.notesFile, 'utf8').trim();
  }
  if (!notes) {
    notes = `Genmu ${tag} — see https://github.com/${repo}/releases/tag/${tag} for full release notes.`;
  }

  const { platforms, missingSigs, skippedVersionMismatches } = detectUpdaterPlatforms(
    opts.dir,
    baseUrl,
    { cleanVersion, strict: Boolean(opts.strict) }
  );
  if (opts.strict && missingSigs.length > 0) {
    throw new Error(`Missing .sig files for updater artifacts:\n  - ${missingSigs.join('\n  - ')}`);
  }
  if (Object.keys(platforms).length === 0) {
    const detail =
      skippedVersionMismatches.length > 0
        ? ` (skipped version-mismatched artifacts for v${cleanVersion}: ${skippedVersionMismatches.join(', ')})`
        : '';
    throw new Error(`No signed updater artifacts found in ${opts.dir}${detail}`);
  }

  return {
    manifest: {
      version: cleanVersion,
      notes,
      pub_date: pubDate,
      platforms,
    },
    missingSigs,
  };
}

function parseArgs(argv) {
  const args = { strict: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--version') args.version = argv[++i];
    else if (a === '--tag') args.tag = argv[++i];
    else if (a === '--repo') args.repo = argv[++i];
    else if (a === '--dir') args.dir = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--notes') args.notes = argv[++i];
    else if (a === '--notes-file') args.notesFile = argv[++i];
    else if (a === '--pub-date') args.pubDate = argv[++i];
    else if (a === '--strict') args.strict = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

if (require.main === module) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help || !args.version || !args.dir) {
      console.log(
        'Usage: node tools/build-updater-manifest.cjs --version <0.2.1> --dir <staging-dir> [--tag v0.2.1] [--repo g1331/Genmu] [--notes-file <md>] [--out <latest.json>] [--strict]'
      );
      process.exit(args.help ? 0 : 1);
    }
    const { manifest, missingSigs } = buildUpdaterManifest(args);
    const outPath = args.out || path.join(args.dir, 'latest.json');
    fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    const keys = Object.keys(manifest.platforms);
    console.log(
      `Generated Tauri updater manifest -> ${outPath} (v${manifest.version}, ${keys.length} platform entries: ${keys.join(', ')})`
    );
    if (missingSigs.length > 0) {
      console.warn(`Warning: skipped unsigned artifacts: ${missingSigs.join(', ')}`);
    }
  } catch (err) {
    console.error(`build-updater-manifest FAILED: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  buildUpdaterManifest,
  detectUpdaterPlatforms,
  extractEmbeddedSemver,
  validateMinisignSignature,
};
