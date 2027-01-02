#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  buildUpdaterManifest,
  validateMinisignSignature,
} = require('../tools/build-updater-manifest.cjs');
const {
  computeNightlyVersion,
  stampNightlyVersion,
} = require('../tools/stamp-nightly-version.cjs');

const REPO_ROOT = path.resolve(__dirname, '..');

function fakeMinisignSig(label) {
  const raw = [
    `untrusted comment: signature from tauri secret key (${label})`,
    'RWQLO7D+9YJzgFG/QX/Qw49hNBMtestSignatureBytesAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    `trusted comment: timestamp:1798648000\tfile:${label}`,
    'GlobalSignatureBytesAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
  ].join('\n');
  return Buffer.from(raw, 'utf8').toString('base64');
}

function copyTreeForLint(srcDir, dstDir) {
  const SKIP = new Set(['.git', 'node_modules', 'dist', 'target', 'banks-bin', '__pycache__', '.cache']);
  fs.mkdirSync(dstDir, { recursive: true });
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (SKIP.has(ent.name)) continue;
    const srcPath = path.join(srcDir, ent.name);
    const dstPath = path.join(dstDir, ent.name);
    const rel = path.relative(REPO_ROOT, srcPath).replace(/\\/g, '/');
    if (rel === 'assets/banks') continue;
    if (ent.isDirectory()) {
      copyTreeForLint(srcPath, dstPath);
    } else if (ent.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genmu_updater_manifest_'));
const tmpNightlyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genmu_nightly_manifest_'));
const tmpRepoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genmu_nightly_stamp_'));
try {
  // 1. Valid multi-platform staging dir (Windows NSIS + MSI, macOS arm64, Linux AppImage + linuxdeploy ignored)
  const fixtures = [
    'Genmu_0.2.1_x64-setup.exe',
    'Genmu_0.2.1_x64_en-US.msi',
    'Genmu.app.tar.gz',
    'Genmu_0.2.1_amd64.AppImage',
  ];
  for (const name of fixtures) {
    fs.writeFileSync(path.join(tmpDir, name), Buffer.from('bin:' + name));
    fs.writeFileSync(path.join(tmpDir, name + '.sig'), fakeMinisignSig(name));
  }
  // Helper AppImage must be ignored
  fs.writeFileSync(path.join(tmpDir, 'linuxdeploy-07333c6-x86_64.AppImage'), Buffer.from('helper'));

  const { manifest, missingSigs } = buildUpdaterManifest({
    version: 'v0.2.1',
    repo: 'g1331/Genmu',
    dir: tmpDir,
    notes: 'OTA update test release',
    pubDate: '2026-12-31T00:00:00Z',
    strict: true,
  });

  assert.equal(manifest.version, '0.2.1');
  assert.equal(manifest.pub_date, '2026-12-31T00:00:00Z');
  assert.equal(manifest.notes, 'OTA update test release');
  assert.deepEqual(missingSigs, []);

  for (const key of [
    'windows-x86_64',
    'windows-x86_64-nsis',
    'windows-x86_64-msi',
    'darwin-aarch64',
    'linux-x86_64',
  ]) {
    assert.ok(manifest.platforms[key], `Missing platform key: ${key}`);
    assert.ok(manifest.platforms[key].url.startsWith('https://github.com/g1331/Genmu/releases/download/v0.2.1/'));
    assert.ok(validateMinisignSignature(manifest.platforms[key].signature, key));
  }
  assert.equal(
    manifest.platforms['windows-x86_64'].url,
    'https://github.com/g1331/Genmu/releases/download/v0.2.1/Genmu_0.2.1_x64-setup.exe'
  );
  assert.equal(
    manifest.platforms['darwin-aarch64'].url,
    'https://github.com/g1331/Genmu/releases/download/v0.2.1/Genmu.app.tar.gz'
  );
  assert.equal(
    manifest.platforms['linux-x86_64'].url,
    'https://github.com/g1331/Genmu/releases/download/v0.2.1/Genmu_0.2.1_amd64.AppImage'
  );

  // 2. Reject invalid / forged signature text
  assert.throws(() => validateMinisignSignature('', 'empty.sig'), /Empty updater signature/);
  assert.throws(() => validateMinisignSignature('not!valid@base64', 'bad.sig'), /not valid base64/);
  assert.throws(
    () => validateMinisignSignature(Buffer.from('hello world').toString('base64'), 'nohdr.sig'),
    /missing Minisign header/
  );

  // 3. Strict mode rejects missing .sig file
  fs.unlinkSync(path.join(tmpDir, 'Genmu.app.tar.gz.sig'));
  assert.throws(
    () => buildUpdaterManifest({ version: '0.2.1', dir: tmpDir, strict: true }),
    /Missing \.sig files/
  );

  // 4. Nightly manifest generation (--tag nightly, SemVer prerelease, NSIS + AppImage)
  const nightlyVer = '0.2.5-nightly.20270102.42';
  const nightlyFixtures = [
    `Genmu_${nightlyVer}_x64-setup.exe`,
    `Genmu_${nightlyVer}_amd64.AppImage`,
  ];
  for (const name of nightlyFixtures) {
    fs.writeFileSync(path.join(tmpNightlyDir, name), Buffer.from('bin:' + name));
    fs.writeFileSync(path.join(tmpNightlyDir, name + '.sig'), fakeMinisignSig(name));
  }
  const nightlyOutPath = path.join(tmpNightlyDir, 'nightly.json');
  execFileSync(
    process.execPath,
    [
      path.join(REPO_ROOT, 'tools', 'build-updater-manifest.cjs'),
      '--version', nightlyVer,
      '--tag', 'nightly',
      '--repo', 'g1331/Genmu',
      '--dir', tmpNightlyDir,
      '--out', nightlyOutPath,
      '--strict',
    ],
    { encoding: 'utf8' }
  );
  const nightlyManifest = JSON.parse(fs.readFileSync(nightlyOutPath, 'utf8'));
  assert.equal(nightlyManifest.version, nightlyVer);
  assert.equal(
    nightlyManifest.platforms['windows-x86_64'].url,
    `https://github.com/g1331/Genmu/releases/download/nightly/${encodeURIComponent(`Genmu_${nightlyVer}_x64-setup.exe`)}`
  );
  assert.equal(
    nightlyManifest.platforms['windows-x86_64-nsis'].url,
    nightlyManifest.platforms['windows-x86_64'].url
  );
  assert.equal(
    nightlyManifest.platforms['linux-x86_64'].url,
    `https://github.com/g1331/Genmu/releases/download/nightly/${encodeURIComponent(`Genmu_${nightlyVer}_amd64.AppImage`)}`
  );
  assert.ok(validateMinisignSignature(nightlyManifest.platforms['windows-x86_64'].signature, 'nightly-win'));
  assert.ok(validateMinisignSignature(nightlyManifest.platforms['linux-x86_64'].signature, 'nightly-linux'));

  // 5. Nightly version computation & validation
  assert.equal(
    computeNightlyVersion('0.2.4', { date: '20270102', run: '1' }),
    '0.2.5-nightly.20270102.1'
  );
  assert.equal(
    computeNightlyVersion('0.2.4-nightly.20270101.9', { date: '20270102', run: '07' }),
    '0.2.5-nightly.20270102.7'
  );
  assert.throws(() => computeNightlyVersion('bad', { date: '20270102', run: '1' }), /Invalid base SemVer/);
  assert.throws(() => computeNightlyVersion('0.2.4', { date: '2027-01-02', run: '1' }), /Invalid --date/);
  assert.throws(() => computeNightlyVersion('0.2.4', { date: '20270102', run: 'abc' }), /Invalid --run/);

  // 6. Isolated temp workspace stamping + full tools/lint.cjs verification
  const origRepoPkgVer = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).version;
  copyTreeForLint(REPO_ROOT, tmpRepoDir);

  // --print-only must compute version without mutating files
  const printed = execFileSync(
    process.execPath,
    [
      path.join(REPO_ROOT, 'tools', 'stamp-nightly-version.cjs'),
      '--root', tmpRepoDir,
      '--date', '20270102',
      '--run', '42',
      '--print-only',
    ],
    { encoding: 'utf8' }
  ).trim();
  assert.equal(printed, computeNightlyVersion(origRepoPkgVer, { date: '20270102', run: '42' }));
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(tmpRepoDir, 'package.json'), 'utf8')).version,
    origRepoPkgVer,
    '--print-only must not modify package.json'
  );

  // Stamp isolated copy
  const stampRes = stampNightlyVersion({ root: tmpRepoDir, version: nightlyVer });
  assert.equal(stampRes.version, nightlyVer);
  assert.ok(stampRes.stamped.length >= 13, `Expected >= 13 stamped files, got ${stampRes.stamped.length}`);

  // Verify every stamped file carries the exact nightly version
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmpRepoDir, 'package.json'), 'utf8')).version, nightlyVer);
  const tmpRootLock = JSON.parse(fs.readFileSync(path.join(tmpRepoDir, 'package-lock.json'), 'utf8'));
  assert.equal(tmpRootLock.version, nightlyVer);
  assert.equal(tmpRootLock.packages[''].version, nightlyVer);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmpRepoDir, 'instrument.json'), 'utf8')).version, nightlyVer);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmpRepoDir, 'desktop', 'package.json'), 'utf8')).version, nightlyVer);
  const tmpDeskLock = JSON.parse(fs.readFileSync(path.join(tmpRepoDir, 'desktop', 'package-lock.json'), 'utf8'));
  assert.equal(tmpDeskLock.version, nightlyVer);
  assert.equal(tmpDeskLock.packages[''].version, nightlyVer);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(tmpRepoDir, 'desktop', 'src-tauri', 'tauri.conf.json'), 'utf8')).version,
    nightlyVer
  );
  const tmpCargoToml = fs.readFileSync(path.join(tmpRepoDir, 'desktop', 'src-tauri', 'Cargo.toml'), 'utf8');
  assert.ok(tmpCargoToml.includes(`version = "${nightlyVer}"`), 'Cargo.toml must be stamped');
  const tmpCargoLock = fs.readFileSync(path.join(tmpRepoDir, 'desktop', 'src-tauri', 'Cargo.lock'), 'utf8');
  assert.ok(
    new RegExp(`\\[\\[package\\]\\]\\r?\\nname = "genmu-desktop"\\r?\\nversion = "${nightlyVer.replace(/\./g, '\\.')}"`).test(tmpCargoLock),
    'Cargo.lock genmu-desktop block must be stamped'
  );
  // Ensure Cargo.lock only stamped genmu-desktop and did not alter other crates
  assert.equal(
    (tmpCargoLock.match(new RegExp(nightlyVer.replace(/\./g, '\\.'), 'g')) || []).length,
    1,
    'Cargo.lock must only stamp the single genmu-desktop package block'
  );
  assert.ok(fs.readFileSync(path.join(tmpRepoDir, 'packages', 'mcp', 'server.cjs'), 'utf8').includes(`version: '${nightlyVer}'`));
  assert.ok(fs.readFileSync(path.join(tmpRepoDir, 'tools', 'genmu-cli.cjs'), 'utf8').includes(`CLI_VERSION = '${nightlyVer}'`));
  assert.ok(fs.readFileSync(path.join(tmpRepoDir, 'apps', 'web', 'workspace-v2.js'), 'utf8').includes(`UPD_APP_VERSION = '${nightlyVer}'`));
  const tmpAppJs = fs.readFileSync(path.join(tmpRepoDir, 'apps', 'web', 'app.js'), 'utf8');
  assert.ok(tmpAppJs.includes(`dialog('Using Genmu ${nightlyVer}',`));
  assert.ok(tmpAppJs.includes(`dialog('使用弦木 ${nightlyVer}',`));
  const tmpCmdKit = fs.readFileSync(path.join(tmpRepoDir, 'apps', 'web', 'command-kit.js'), 'utf8');
  assert.ok(tmpCmdKit.includes(`'Genmu ${nightlyVer}' : '弦木 ${nightlyVer}'`));

  // Run the real tools/lint.cjs inside the stamped isolated workspace copy
  const lintOut = execFileSync(process.execPath, [path.join(tmpRepoDir, 'tools', 'lint.cjs')], {
    cwd: tmpRepoDir,
    encoding: 'utf8',
  });
  assert.ok(lintOut.includes(`Lint PASSED (v${nightlyVer}`), `Expected lint pass for v${nightlyVer}, got: ${lintOut}`);

  // Confirm real repo working tree stayed untouched
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).version,
    origRepoPkgVer,
    'Real repo package.json must never be mutated by isolated stamping test'
  );

  console.log('tests/updater-manifest.cjs PASSED!');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.rmSync(tmpNightlyDir, { recursive: true, force: true });
  fs.rmSync(tmpRepoDir, { recursive: true, force: true });
}
