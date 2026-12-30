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

function detectUpdaterPlatforms(dir, baseUrl) {
  if (!fs.existsSync(dir)) {
    throw new Error(`Staging directory does not exist: ${dir}`);
  }
  const files = fs
    .readdirSync(dir)
    .filter((f) => fs.statSync(path.join(dir, f)).isFile())
    .sort();

  const platforms = {};
  const missingSigs = [];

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

  // 1. Windows NSIS (*-setup.exe) & MSI (*.msi)
  const nsisExe = files.find((f) => /-setup\.exe$/i.test(f));
  const msiFile = files.find((f) => /\.msi$/i.test(f));
  if (nsisExe) {
    if (attach('windows-x86_64-nsis', nsisExe)) {
      platforms['windows-x86_64'] = { ...platforms['windows-x86_64-nsis'] };
    }
  }
  if (msiFile) {
    const ok = attach('windows-x86_64-msi', msiFile);
    if (ok && !platforms['windows-x86_64']) {
      platforms['windows-x86_64'] = { ...platforms['windows-x86_64-msi'] };
    }
  }

  // 2. macOS updater bundles (*.app.tar.gz)
  const macArchives = files.filter((f) => /\.app\.tar\.gz$/i.test(f));
  for (const macFile of macArchives) {
    if (/(?:x86_64|x64)/i.test(macFile)) {
      attach('darwin-x86_64', macFile);
    } else if (/universal/i.test(macFile)) {
      attach('darwin-aarch64', macFile);
      attach('darwin-x86_64', macFile);
    } else {
      // Default Tauri macOS runner in release.yml is macos-latest (aarch64)
      attach('darwin-aarch64', macFile);
    }
  }

  // 3. Linux AppImage (*.AppImage, excluding linuxdeploy build helpers)
  const appImages = files.filter((f) => /\.AppImage$/i.test(f) && !/^linuxdeploy/i.test(f));
  for (const img of appImages) {
    if (/(?:aarch64|arm64)/i.test(img)) {
      attach('linux-aarch64', img);
    } else {
      attach('linux-x86_64', img);
    }
  }

  return { platforms, missingSigs };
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

  const { platforms, missingSigs } = detectUpdaterPlatforms(opts.dir, baseUrl);
  if (opts.strict && missingSigs.length > 0) {
    throw new Error(`Missing .sig files for updater artifacts:\n  - ${missingSigs.join('\n  - ')}`);
  }
  if (Object.keys(platforms).length === 0) {
    throw new Error(`No signed updater artifacts found in ${opts.dir}`);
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
  validateMinisignSignature,
};
