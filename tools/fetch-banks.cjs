#!/usr/bin/env node
'use strict';

/**
 * Genmu Audio Bank Fetcher & Verifier (Option A external binary banks).
 *
 * Zero external dependencies — pure Node.js >= 20.
 * Resolution order:
 *   1. Local `assets/banks-bin/` already present and verified -> exit 0.
 *   2. `GENMU_BANKS_ARCHIVE` env var (or `--archive <path>`) -> verify SHA-256 & extract.
 *   3. `GENMU_BANKS_URL` env var (or `--url <url>`) or `assets/banks-manifest.json` default URL
 *      -> download (following redirects), verify SHA-256, and extract into `assets/banks-bin/`.
 *
 * Flags:
 *   --verify-only        Only verify whether `assets/banks-bin/` is already complete & valid.
 *   --force              Re-extract / re-download even if `assets/banks-bin/` is already valid.
 *   --archive <path>     Use a local `.tar.gz` bank archive.
 *   --url <url>          Override the download URL.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT, 'assets', 'banks-manifest.json');
const BANKS_BIN_DIR = path.join(ROOT, 'assets', 'banks-bin');

const MAX_REDIRECTS = 10;
const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;
const MAX_TAR_ENTRIES = 2048;
const MAX_EXTRACTED_BYTES = 128 * 1024 * 1024;

function parseArgs(argv) {
  const opts = {
    verifyOnly: false,
    force: false,
    archive: process.env.GENMU_BANKS_ARCHIVE || '',
    url: process.env.GENMU_BANKS_URL || '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--verify-only') opts.verifyOnly = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--archive' && argv[i + 1]) opts.archive = argv[++i];
    else if (a === '--url' && argv[i + 1]) opts.url = argv[++i];
    else if (a === '-h' || a === '--help') {
      console.log(
        'Usage: node tools/fetch-banks.cjs [--verify-only] [--force] [--archive <tar.gz>] [--url <url>]\n' +
          'Env:   GENMU_BANKS_ARCHIVE, GENMU_BANKS_URL'
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return opts;
}

function readManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`Missing ${path.relative(ROOT, MANIFEST_PATH)}.`);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.banks)) {
    throw new Error('Invalid assets/banks-manifest.json schema.');
  }
  return manifest;
}

function ensureSafeRelPath(rel, baseDir) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) {
    throw new Error(`Unsafe relative path: ${String(rel)}`);
  }
  const normalized = rel.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`Absolute path forbidden in archive: ${rel}`);
  }
  const parts = normalized.split('/');
  if (parts.some((p) => p === '..' || p === '')) {
    throw new Error(`Path traversal forbidden in archive: ${rel}`);
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, normalized);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Path escapes target directory: ${rel}`);
  }
  return resolvedTarget;
}

function verifyBanksDir(dir, manifest) {
  const metaPath = path.join(dir, 'banks-meta.json');
  if (!fs.existsSync(metaPath)) {
    return { ok: false, reason: 'banks-meta.json missing' };
  }
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch (e) {
    return { ok: false, reason: `banks-meta.json unreadable: ${e.message}` };
  }
  if (manifest.version && meta.version !== manifest.version) {
    return { ok: false, reason: `version mismatch (found ${meta.version}, want ${manifest.version})` };
  }
  if (!meta.banks || typeof meta.banks !== 'object') {
    return { ok: false, reason: 'banks-meta.json missing banks map' };
  }

  let count = 0;
  let totalBytes = 0;
  for (const bankInfo of manifest.banks) {
    const b = meta.banks[bankInfo.name];
    if (!b || !b.entries || typeof b.entries !== 'object') {
      return { ok: false, reason: `missing bank "${bankInfo.name}" in banks-meta.json` };
    }
    const keys = Object.keys(b.entries);
    if (keys.length !== bankInfo.entries) {
      return {
        ok: false,
        reason: `bank "${bankInfo.name}" entry count mismatch (${keys.length} vs ${bankInfo.entries})`,
      };
    }
    for (const k of keys) {
      const rec = b.entries[k];
      if (!Array.isArray(rec) || rec.length < 5 || typeof rec[4] !== 'string') {
        return { ok: false, reason: `malformed entry ${bankInfo.name}/${k}` };
      }
      let filePath;
      try {
        filePath = ensureSafeRelPath(rec[4], dir);
      } catch (e) {
        return { ok: false, reason: e.message };
      }
      if (!fs.existsSync(filePath)) {
        return { ok: false, reason: `missing sample file ${rec[4]}` };
      }
      const st = fs.statSync(filePath);
      if (!st.isFile() || st.size <= 0) {
        return { ok: false, reason: `invalid sample file ${rec[4]}` };
      }
      totalBytes += st.size;
      count++;
    }
  }

  if (count !== manifest.entryCount) {
    return { ok: false, reason: `entry count mismatch (${count} vs ${manifest.entryCount})` };
  }
  if (totalBytes !== manifest.totalAudioBytes) {
    return { ok: false, reason: `audio byte size mismatch (${totalBytes} vs ${manifest.totalAudioBytes})` };
  }
  return { ok: true, count, totalBytes };
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath);
    rs.on('error', reject);
    rs.on('data', (chunk) => h.update(chunk));
    rs.on('end', () => resolve(h.digest('hex')));
  });
}

function parseOctal(buf, start, len) {
  const raw = buf
    .subarray(start, start + len)
    .toString('ascii')
    .replace(/\0.*$/, '')
    .trim();
  if (!raw) return 0;
  const val = parseInt(raw, 8);
  if (!Number.isFinite(val) || val < 0) {
    throw new Error(`Invalid tar octal field: ${raw}`);
  }
  return val;
}

function readTarString(buf, start, len) {
  const sub = buf.subarray(start, start + len);
  const zero = sub.indexOf(0);
  return (zero >= 0 ? sub.subarray(0, zero) : sub).toString('utf8');
}

function parsePaxPath(payload) {
  const text = payload.toString('utf8');
  let pos = 0;
  while (pos < text.length) {
    const sp = text.indexOf(' ', pos);
    if (sp < 0) break;
    const recLen = parseInt(text.slice(pos, sp), 10);
    if (!Number.isFinite(recLen) || recLen <= 0) break;
    const rec = text.slice(sp + 1, pos + recLen);
    const eq = rec.indexOf('=');
    if (eq > 0 && rec.slice(0, eq) === 'path') {
      return rec.slice(eq + 1).replace(/\n$/, '');
    }
    pos += recLen;
  }
  return null;
}

function extractTarGz(archivePath, destDir) {
  const gzBytes = fs.readFileSync(archivePath);
  if (gzBytes.length > MAX_ARCHIVE_BYTES) {
    throw new Error(`Archive exceeds ${MAX_ARCHIVE_BYTES} bytes safety limit.`);
  }
  const tarBuf = zlib.gunzipSync(gzBytes, { maxOutputLength: MAX_EXTRACTED_BYTES });
  fs.mkdirSync(destDir, { recursive: true });

  let offset = 0;
  let entries = 0;
  let extractedBytes = 0;
  let nextPaxPath = null;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    offset += 512;

    // Two consecutive 512-byte zero blocks terminate a tar stream.
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const namePart = readTarString(header, 0, 100);
    const prefixPart = readTarString(header, 345, 155);
    const size = parseOctal(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] || 48);

    const dataEnd = offset + size;
    if (dataEnd > tarBuf.length) {
      throw new Error('Truncated tar archive entry.');
    }
    const payload = tarBuf.subarray(offset, dataEnd);
    offset = dataEnd + ((512 - (size % 512)) % 512);

    if (typeFlag === 'x') {
      nextPaxPath = parsePaxPath(payload);
      continue;
    }
    if (typeFlag === 'g') {
      continue;
    }

    let rawName = nextPaxPath || (prefixPart ? `${prefixPart}/${namePart}` : namePart);
    nextPaxPath = null;
    rawName = rawName.replace(/^\.\//, '').replace(/\/+$/, '');
    if (!rawName || rawName === '.') continue;

    entries++;
    if (entries > MAX_TAR_ENTRIES) {
      throw new Error(`Tar archive exceeds ${MAX_TAR_ENTRIES} entries safety limit.`);
    }

    if (typeFlag === '5') {
      const targetDir = ensureSafeRelPath(rawName, destDir);
      fs.mkdirSync(targetDir, { recursive: true });
    } else if (typeFlag === '0' || typeFlag === '\0') {
      extractedBytes += size;
      if (extractedBytes > MAX_EXTRACTED_BYTES) {
        throw new Error(`Extracted payload exceeds ${MAX_EXTRACTED_BYTES} bytes safety limit.`);
      }
      const targetFile = ensureSafeRelPath(rawName, destDir);
      fs.mkdirSync(path.dirname(targetFile), { recursive: true });
      fs.writeFileSync(targetFile, payload);
    } else {
      throw new Error(`Unsupported or unsafe tar entry type "${typeFlag}" for ${rawName}`);
    }
  }
}

function downloadFile(targetUrl, destPath, version, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (e) {
      reject(new Error(`Invalid download URL: ${targetUrl}`));
      return;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      reject(new Error(`Unsupported URL protocol: ${parsed.protocol}`));
      return;
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(
      parsed,
      {
        headers: {
          'User-Agent': `genmu-fetch-banks/${version}`,
          Accept: 'application/octet-stream, application/gzip, */*',
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error(`Too many HTTP redirects fetching ${targetUrl}`));
            return;
          }
          const nextUrl = new URL(res.headers.location, parsed).href;
          downloadFile(nextUrl, destPath, version, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error(`HTTP ${status} fetching ${targetUrl}`));
          return;
        }

        const expectedLen = Number(res.headers['content-length'] || 0);
        const h = crypto.createHash('sha256');
        const ws = fs.createWriteStream(destPath);
        let downloaded = 0;
        let lastLog = Date.now();

        res.on('data', (chunk) => {
          downloaded += chunk.length;
          if (downloaded > MAX_ARCHIVE_BYTES) {
            req.destroy();
            ws.destroy();
            reject(new Error(`Download exceeds ${MAX_ARCHIVE_BYTES} bytes safety limit.`));
            return;
          }
          h.update(chunk);
          const now = Date.now();
          if (now - lastLog > 1500) {
            lastLog = now;
            const mb = (downloaded / (1024 * 1024)).toFixed(1);
            const pct = expectedLen > 0 ? ` (${Math.round((downloaded * 100) / expectedLen)}%)` : '';
            process.stderr.write(`Downloading audio banks: ${mb} MiB${pct}...\n`);
          }
        });

        res.on('error', (err) => {
          ws.destroy();
          reject(err);
        });
        ws.on('error', reject);
        ws.on('finish', () => {
          resolve({ bytes: downloaded, sha256: h.digest('hex') });
        });
        res.pipe(ws);
      }
    );

    req.setTimeout(60000, () => {
      req.destroy(new Error(`Download timed out for ${targetUrl}`));
    });
    req.on('error', reject);
  });
}

function installFromArchive(archivePath, actualSha256, manifest) {
  if (manifest.sha256 && actualSha256.toLowerCase() !== String(manifest.sha256).toLowerCase()) {
    throw new Error(
      `SHA-256 mismatch for ${archivePath}!\n` +
        `  expected: ${manifest.sha256}\n` +
        `  actual  : ${actualSha256}`
    );
  }

  const staging = path.join(ROOT, 'assets', `.banks-bin-tmp-${process.pid}`);
  fs.rmSync(staging, { recursive: true, force: true });
  try {
    extractTarGz(archivePath, staging);
    const check = verifyBanksDir(staging, manifest);
    if (!check.ok) {
      throw new Error(`Extracted archive failed integrity verification: ${check.reason}`);
    }
    fs.rmSync(BANKS_BIN_DIR, { recursive: true, force: true });
    fs.renameSync(staging, BANKS_BIN_DIR);
    return check;
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifest = readManifest();

  // 1. Check local assets/banks-bin/
  if (!opts.force) {
    const existing = verifyBanksDir(BANKS_BIN_DIR, manifest);
    if (existing.ok) {
      console.log(
        `Audio banks ready in assets/banks-bin/ (v${manifest.version}, ` +
          `${existing.count} samples, ${(existing.totalBytes / (1024 * 1024)).toFixed(2)} MiB).`
      );
      return;
    }
    if (opts.verifyOnly) {
      console.error(`Audio banks not ready in assets/banks-bin/: ${existing.reason}`);
      process.exit(1);
    }
  } else if (opts.verifyOnly) {
    const existing = verifyBanksDir(BANKS_BIN_DIR, manifest);
    if (!existing.ok) {
      console.error(`Audio banks not ready: ${existing.reason}`);
      process.exit(1);
    }
    return;
  }

  // 2. Local archive override via GENMU_BANKS_ARCHIVE or --archive
  if (opts.archive) {
    const archivePath = path.resolve(opts.archive);
    if (!fs.existsSync(archivePath)) {
      throw new Error(`GENMU_BANKS_ARCHIVE not found: ${archivePath}`);
    }
    console.log(`Verifying local archive: ${archivePath}`);
    const digest = await sha256File(archivePath);
    const installed = installFromArchive(archivePath, digest, manifest);
    console.log(
      `Extracted & verified audio banks from local archive -> assets/banks-bin/ ` +
        `(${installed.count} samples, ${(installed.totalBytes / (1024 * 1024)).toFixed(2)} MiB, sha256 OK).`
    );
    return;
  }

  // 3. Download from GENMU_BANKS_URL / --url / manifest default URL
  const targetUrl = opts.url || manifest.url;
  if (!targetUrl) {
    throw new Error('No download URL configured in GENMU_BANKS_URL or assets/banks-manifest.json.');
  }

  const tmpArchive = path.join(os.tmpdir(), `genmu-banks-${manifest.version}-${process.pid}.tar.gz`);
  try {
    console.log(`Fetching Genmu v${manifest.version} audio banks from ${targetUrl}`);
    const dl = await downloadFile(targetUrl, tmpArchive, manifest.version || '0.2.0');
    const installed = installFromArchive(tmpArchive, dl.sha256, manifest);
    console.log(
      `Downloaded & verified audio banks -> assets/banks-bin/ ` +
        `(${installed.count} samples, ${(installed.totalBytes / (1024 * 1024)).toFixed(2)} MiB, sha256 OK).`
    );
  } catch (err) {
    const hasRawJson = fs.existsSync(path.join(ROOT, 'assets', 'banks', 'steel.json'));
    const hints = [
      `Failed to fetch audio banks: ${err.message}`,
      'Options:',
      '  - Provide a local archive: GENMU_BANKS_ARCHIVE=/path/to/genmu-banks-v0.2.0.tar.gz npm run fetch-banks',
      '  - Override download URL : GENMU_BANKS_URL=https://.../genmu-banks-v0.2.0.tar.gz npm run fetch-banks',
    ];
    if (hasRawJson) {
      hints.push('  - Pack local JSON banks : npm run pack-banks');
    }
    throw new Error(hints.join('\n'));
  } finally {
    fs.rmSync(tmpArchive, { force: true });
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
