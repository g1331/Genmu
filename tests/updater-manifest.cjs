#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  buildUpdaterManifest,
  validateMinisignSignature,
} = require('../tools/build-updater-manifest.cjs');

function fakeMinisignSig(label) {
  const raw = [
    `untrusted comment: signature from tauri secret key (${label})`,
    'RWQLO7D+9YJzgFG/QX/Qw49hNBMtestSignatureBytesAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    `trusted comment: timestamp:1798648000\tfile:${label}`,
    'GlobalSignatureBytesAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
  ].join('\n');
  return Buffer.from(raw, 'utf8').toString('base64');
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genmu_updater_manifest_'));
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

  console.log('tests/updater-manifest.cjs PASSED!');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
