#!/usr/bin/env node
'use strict';

/**
 * Genmu Nightly Version Stamper (CI-only; never commit stamped versions to main).
 *
 * Computes the next patch SemVer prerelease from `<root>/package.json`:
 *   X.Y.Z -> X.Y.(Z+1)-nightly.<YYYYMMDD>.<run>
 * and stamps all version-bearing files checked by `tools/lint.cjs` and shown
 * in the Web UI / Desktop binaries.
 *
 * Usage:
 *   node tools/stamp-nightly-version.cjs --run 42 --print-only
 *   node tools/stamp-nightly-version.cjs --date 20270102 --run 1
 *   node tools/stamp-nightly-version.cjs --version 0.2.5-nightly.20270102.1 [--root <dir>]
 */

const fs = require('node:fs');
const path = require('node:path');

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const BASE_SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;
const DATE_RE = /^\d{8}$/;
const RUN_RE = /^\d+$/;

function formatUtcDate(dateObj = new Date()) {
  const yyyy = String(dateObj.getUTCFullYear()).padStart(4, '0');
  const mm = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dateObj.getUTCDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}`;
}

function computeNightlyVersion(baseVersion, opts = {}) {
  const rawBase = String(baseVersion || '').trim().replace(/^v/i, '');
  const m = rawBase.match(BASE_SEMVER_RE);
  if (!m) {
    throw new Error(`Invalid base SemVer in package.json: "${baseVersion}"`);
  }
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const nextPatch = Number(m[3]) + 1;

  const dateStr = opts.date !== undefined ? String(opts.date).trim() : formatUtcDate();
  if (!DATE_RE.test(dateStr)) {
    throw new Error(`Invalid --date value (expected YYYYMMDD): "${dateStr}"`);
  }

  const runRaw = opts.run !== undefined ? String(opts.run).trim() : '1';
  if (!RUN_RE.test(runRaw)) {
    throw new Error(`Invalid --run value (expected non-negative integer): "${runRaw}"`);
  }
  // SemVer 2.0.0 forbids leading zeros on numeric prerelease identifiers.
  const runNum = String(parseInt(runRaw, 10));

  const computed = `${major}.${minor}.${nextPatch}-nightly.${dateStr}.${runNum}`;
  if (!SEMVER_RE.test(computed)) {
    throw new Error(`Computed nightly version is not valid SemVer: "${computed}"`);
  }
  return computed;
}

function normalizeExplicitVersion(rawVersion) {
  const clean = String(rawVersion || '').trim().replace(/^v/i, '');
  if (!SEMVER_RE.test(clean)) {
    throw new Error(`Invalid explicit SemVer --version: "${rawVersion}"`);
  }
  return clean;
}

function readUtf8NoBom(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
}

function detectEol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function stampJsonFile(filePath, mutate, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing target file: ${label}`);
  }
  const raw = readUtf8NoBom(filePath);
  const eol = detectEol(raw);
  const parsed = JSON.parse(raw);
  mutate(parsed);
  let out = JSON.stringify(parsed, null, 2) + '\n';
  if (eol === '\r\n') out = out.replace(/\n/g, '\r\n');
  fs.writeFileSync(filePath, out, 'utf8');
}

function stampTextPattern(filePath, pattern, replacer, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing target file: ${label}`);
  }
  const raw = readUtf8NoBom(filePath);
  let count = 0;
  const updated = raw.replace(pattern, (...args) => {
    count++;
    return replacer(...args);
  });
  if (count === 0) {
    throw new Error(`Version pattern not found in ${label}`);
  }
  fs.writeFileSync(filePath, updated, 'utf8');
  return count;
}

function resolveNightlyVersion(opts = {}) {
  const root = path.resolve(opts.root || path.resolve(__dirname, '..'));
  if (opts.version) {
    return normalizeExplicitVersion(opts.version);
  }
  const pkgPath = path.join(root, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    throw new Error(`Missing package.json at ${pkgPath}`);
  }
  const pkg = JSON.parse(readUtf8NoBom(pkgPath));
  return computeNightlyVersion(pkg.version, {
    date: opts.date,
    run: opts.run,
  });
}

function stampNightlyVersion(opts = {}) {
  const root = path.resolve(opts.root || path.resolve(__dirname, '..'));
  const version = resolveNightlyVersion({ ...opts, root });
  const stamped = [];

  if (opts.printOnly) {
    return { version, stamped };
  }

  // 1. package.json
  stampJsonFile(
    path.join(root, 'package.json'),
    (obj) => { obj.version = version; },
    'package.json'
  );
  stamped.push('package.json');

  // 2. package-lock.json (root + packages[""])
  const rootLockPath = path.join(root, 'package-lock.json');
  if (fs.existsSync(rootLockPath)) {
    stampJsonFile(
      rootLockPath,
      (obj) => {
        obj.version = version;
        if (obj.packages && obj.packages['']) {
          obj.packages[''].version = version;
        }
      },
      'package-lock.json'
    );
    stamped.push('package-lock.json');
  }

  // 3. instrument.json
  stampJsonFile(
    path.join(root, 'instrument.json'),
    (obj) => { obj.version = version; },
    'instrument.json'
  );
  stamped.push('instrument.json');

  // 4. desktop/package.json
  stampJsonFile(
    path.join(root, 'desktop', 'package.json'),
    (obj) => { obj.version = version; },
    'desktop/package.json'
  );
  stamped.push('desktop/package.json');

  // 5. desktop/package-lock.json (root + packages[""])
  const desktopLockPath = path.join(root, 'desktop', 'package-lock.json');
  if (fs.existsSync(desktopLockPath)) {
    stampJsonFile(
      desktopLockPath,
      (obj) => {
        obj.version = version;
        if (obj.packages && obj.packages['']) {
          obj.packages[''].version = version;
        }
      },
      'desktop/package-lock.json'
    );
    stamped.push('desktop/package-lock.json');
  }

  // 6. desktop/src-tauri/tauri.conf.json
  stampJsonFile(
    path.join(root, 'desktop', 'src-tauri', 'tauri.conf.json'),
    (obj) => { obj.version = version; },
    'desktop/src-tauri/tauri.conf.json'
  );
  stamped.push('desktop/src-tauri/tauri.conf.json');

  // 7. desktop/src-tauri/Cargo.toml ([package] version only)
  stampTextPattern(
    path.join(root, 'desktop', 'src-tauri', 'Cargo.toml'),
    /(\[package\][\s\S]*?^\s*version\s*=\s*")([^"]+)(")/m,
    (_m, prefix, _oldVer, suffix) => `${prefix}${version}${suffix}`,
    'desktop/src-tauri/Cargo.toml'
  );
  stamped.push('desktop/src-tauri/Cargo.toml');

  // 8. desktop/src-tauri/Cargo.lock (only the name = "genmu-desktop" package block)
  const cargoLockPath = path.join(root, 'desktop', 'src-tauri', 'Cargo.lock');
  if (fs.existsSync(cargoLockPath)) {
    stampTextPattern(
      cargoLockPath,
      /(\[\[package\]\]\r?\nname\s*=\s*"genmu-desktop"\r?\nversion\s*=\s*")([^"]+)(")/,
      (_m, prefix, _oldVer, suffix) => `${prefix}${version}${suffix}`,
      'desktop/src-tauri/Cargo.lock'
    );
    stamped.push('desktop/src-tauri/Cargo.lock');
  }

  // 9. packages/mcp/server.cjs
  stampTextPattern(
    path.join(root, 'packages', 'mcp', 'server.cjs'),
    /(SERVER_INFO\s*=\s*Object\.freeze\(\{[\s\S]*?version\s*:\s*['"])([^'"]+)(['"])/,
    (_m, prefix, _oldVer, suffix) => `${prefix}${version}${suffix}`,
    'packages/mcp/server.cjs'
  );
  stamped.push('packages/mcp/server.cjs');

  // 10. tools/genmu-cli.cjs
  stampTextPattern(
    path.join(root, 'tools', 'genmu-cli.cjs'),
    /(CLI_VERSION\s*=\s*['"])([^'"]+)(['"])/,
    (_m, prefix, _oldVer, suffix) => `${prefix}${version}${suffix}`,
    'tools/genmu-cli.cjs'
  );
  stamped.push('tools/genmu-cli.cjs');

  // 11. apps/web/workspace/storage-updater.js
  stampTextPattern(
    path.join(root, 'apps', 'web', 'workspace', 'storage-updater.js'),
    /(UPD_APP_VERSION\s*=\s*['"])([^'"]+)(['"])/,
    (_m, prefix, _oldVer, suffix) => `${prefix}${version}${suffix}`,
    'apps/web/workspace/storage-updater.js'
  );
  stamped.push('apps/web/workspace/storage-updater.js');

  // 12. apps/web/app.js (EN + ZH help dialog titles)
  const appJsPath = path.join(root, 'apps', 'web', 'app.js');
  stampTextPattern(
    appJsPath,
    /(dialog\('Using Genmu )([^']+)(',)/,
    (_m, prefix, _oldVer, suffix) => `${prefix}${version}${suffix}`,
    'apps/web/app.js (EN help title)'
  );
  stampTextPattern(
    appJsPath,
    /(dialog\('使用弦木 )([^']+)(',)/,
    (_m, prefix, _oldVer, suffix) => `${prefix}${version}${suffix}`,
    'apps/web/app.js (ZH help title)'
  );
  stamped.push('apps/web/app.js');

  // 13. apps/web/command-kit.js (Welcome modal heading)
  stampTextPattern(
    path.join(root, 'apps', 'web', 'command-kit.js'),
    /(<h2>\$\{en\s*\?\s*'Genmu )([^']+)('\s*:\s*'弦木 )([^']+)('\}<\/h2>)/,
    (_m, p1, _v1, p2, _v2, p3) => `${p1}${version}${p2}${version}${p3}`,
    'apps/web/command-kit.js'
  );
  stamped.push('apps/web/command-kit.js');

  // 14. packages/shared/version.js (Centralized ESM version module)
  stampTextPattern(
    path.join(root, 'packages', 'shared', 'version.js'),
    /(export\s+const\s+GENMU_VERSION\s*=\s*['"])([^'"]+)(['"])/,
    (_m, prefix, _oldVer, suffix) => `${prefix}${version}${suffix}`,
    'packages/shared/version.js'
  );
  stamped.push('packages/shared/version.js');

  return { version, stamped };
}

function parseArgs(argv) {
  const args = { printOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--date') args.date = argv[++i];
    else if (a === '--run') args.run = argv[++i];
    else if (a === '--version') args.version = argv[++i];
    else if (a === '--root') args.root = argv[++i];
    else if (a === '--print-only') args.printOnly = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

if (require.main === module) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log(
        'Usage: node tools/stamp-nightly-version.cjs [--date YYYYMMDD] [--run N] [--version X.Y.Z-nightly.D.N] [--root <dir>] [--print-only]'
      );
      process.exit(0);
    }
    const res = stampNightlyVersion(args);
    if (args.printOnly) {
      process.stdout.write(res.version + '\n');
    } else {
      console.log(`Stamped nightly version ${res.version} across ${res.stamped.length} files.`);
    }
  } catch (err) {
    console.error(`stamp-nightly-version FAILED: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  computeNightlyVersion,
  formatUtcDate,
  normalizeExplicitVersion,
  parseArgs,
  resolveNightlyVersion,
  stampNightlyVersion,
};
