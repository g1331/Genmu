#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  buildUpdaterManifest,
  extractEmbeddedSemver,
  validateMinisignSignature,
} = require('../tools/build-updater-manifest.cjs');
const {
  computeNightlyVersion,
  stampNightlyVersion,
} = require('../tools/stamp-nightly-version.cjs');
const {
  FEED_ASSET_NAME,
  FEED_TAG,
  FEED_TITLE,
  classifyDraftReleaseState,
  compareNightlyTuples,
  computeNightlyPlan,
  detectNewerNightlyFeedTarget,
  extractManifestReferencedTags,
  formatNightlyFeedBody,
  parseNightlyTag,
  selectNightliesToPrune,
  selectPreviousTag,
  snapshotExistingFeedManifest,
  validateNightlyManifest,
} = require('../tools/nightly-channel.cjs');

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
const tmpContaminatedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genmu_contaminated_manifest_'));
const tmpConflictDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genmu_conflict_manifest_'));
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

  // 4. Immutable Nightly manifest generation (--tag v<nightlyVer>, latest.json, NSIS + AppImage)
  const nightlyVer = '0.2.5-nightly.20270102.42';
  const nightlyTag = `v${nightlyVer}`;
  const nightlyFixtures = [
    `Genmu_${nightlyVer}_x64-setup.exe`,
    `Genmu_${nightlyVer}_amd64.AppImage`,
  ];
  for (const name of nightlyFixtures) {
    fs.writeFileSync(path.join(tmpNightlyDir, name), Buffer.from('bin:' + name));
    fs.writeFileSync(path.join(tmpNightlyDir, name + '.sig'), fakeMinisignSig(name));
  }
  const nightlyOutPath = path.join(tmpNightlyDir, 'latest.json');
  execFileSync(
    process.execPath,
    [
      path.join(REPO_ROOT, 'tools', 'build-updater-manifest.cjs'),
      '--version', nightlyVer,
      '--tag', nightlyTag,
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
    `https://github.com/g1331/Genmu/releases/download/${encodeURIComponent(nightlyTag)}/${encodeURIComponent(`Genmu_${nightlyVer}_x64-setup.exe`)}`
  );
  assert.equal(
    nightlyManifest.platforms['windows-x86_64-nsis'].url,
    nightlyManifest.platforms['windows-x86_64'].url
  );
  assert.equal(
    nightlyManifest.platforms['linux-x86_64'].url,
    `https://github.com/g1331/Genmu/releases/download/${encodeURIComponent(nightlyTag)}/${encodeURIComponent(`Genmu_${nightlyVer}_amd64.AppImage`)}`
  );
  assert.ok(validateMinisignSignature(nightlyManifest.platforms['windows-x86_64'].signature, 'nightly-win'));
  assert.ok(validateMinisignSignature(nightlyManifest.platforms['linux-x86_64'].signature, 'nightly-linux'));
  validateNightlyManifest(nightlyManifest, {
    expectedVersion: nightlyVer,
    expectedTag: nightlyTag,
    repo: 'g1331/Genmu',
  });
  assert.deepEqual(extractManifestReferencedTags(nightlyManifest), [nightlyTag]);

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
  if (fs.existsSync(path.join(REPO_ROOT, 'node_modules'))) {
    fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(tmpRepoDir, 'node_modules'), 'junction');
  }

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
  assert.ok(stampRes.stamped.length >= 14, `Expected >= 14 stamped files, got ${stampRes.stamped.length}`);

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
  assert.ok(fs.readFileSync(path.join(tmpRepoDir, 'apps', 'web', 'workspace', 'storage-updater.js'), 'utf8').includes(`UPD_APP_VERSION = '${nightlyVer}'`));
  const tmpAppJs = fs.readFileSync(path.join(tmpRepoDir, 'apps', 'web', 'app.js'), 'utf8');
  assert.ok(tmpAppJs.includes(`dialog('Using Genmu ${nightlyVer}',`));
  assert.ok(tmpAppJs.includes(`dialog('使用弦木 ${nightlyVer}',`));
  const tmpCmdKit = fs.readFileSync(path.join(tmpRepoDir, 'apps', 'web', 'command-kit.js'), 'utf8');
  assert.ok(tmpCmdKit.includes(`'Genmu ${nightlyVer}' : '弦木 ${nightlyVer}'`));
  const tmpSharedVer = fs.readFileSync(path.join(tmpRepoDir, 'packages', 'shared', 'version.js'), 'utf8');
  assert.ok(tmpSharedVer.includes(`GENMU_VERSION = '${nightlyVer}'`), 'packages/shared/version.js must be stamped');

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

  // 7. tools/nightly-channel.cjs unit tests (plan, previousTag, monotonic feed guard, feed-heal, retention)
  const makeNightlyManifestObj = (tag) => {
    const ver = tag.replace(/^v/, '');
    return {
      version: ver,
      notes: `Notes for ${tag}`,
      pub_date: '2027-01-02T18:00:00Z',
      platforms: {
        'windows-x86_64': {
          signature: fakeMinisignSig(`win-${tag}`),
          url: `https://github.com/g1331/Genmu/releases/download/${tag}/Genmu_${ver}_x64-setup.exe`,
        },
        'windows-x86_64-nsis': {
          signature: fakeMinisignSig(`win-${tag}`),
          url: `https://github.com/g1331/Genmu/releases/download/${tag}/Genmu_${ver}_x64-setup.exe`,
        },
        'linux-x86_64': {
          signature: fakeMinisignSig(`linux-${tag}`),
          url: `https://github.com/g1331/Genmu/releases/download/${tag}/Genmu_${ver}_amd64.AppImage`,
        },
      },
    };
  };

  // 7a. Tuple parsing & numeric ordering (.10 > .2)
  const tRun2 = parseNightlyTag('v0.2.5-nightly.20270102.2');
  const tRun10 = parseNightlyTag('v0.2.5-nightly.20270102.10');
  const tNextDay = parseNightlyTag('v0.2.5-nightly.20270103.1');
  assert.ok(tRun2 && tRun10 && tNextDay);
  assert.ok(compareNightlyTuples(tRun10, tRun2) > 0, 'numeric run 10 must be newer than run 2');
  assert.ok(compareNightlyTuples(tNextDay, tRun10) > 0, 'next date must be newer');
  assert.equal(parseNightlyTag('nightly'), null);
  assert.equal(parseNightlyTag('v0.2.4'), null);

  // 7b. selectPreviousTag: prefers newest published immutable nightly, skips drafts & `nightly`, falls back to stable
  const mixedReleases = [
    { id: 100, tag_name: FEED_TAG, draft: false, prerelease: true, published_at: '2027-01-03T00:00:00Z' },
    { id: 101, tag_name: 'v0.2.5-nightly.20270103.5', draft: true, prerelease: true, published_at: '2027-01-03T01:00:00Z' },
    { id: 102, tag_name: 'v0.2.5-nightly.20270102.2', draft: false, prerelease: true, published_at: '2027-01-02T02:00:00Z' },
    { id: 103, tag_name: 'v0.2.5-nightly.20270102.10', draft: false, prerelease: true, published_at: '2027-01-02T10:00:00Z' },
    { id: 104, tag_name: 'v0.2.4', draft: false, prerelease: false, published_at: '2027-01-01T00:00:00Z' },
    { id: 105, tag_name: 'v0.2.3', draft: false, prerelease: false, published_at: '2026-12-20T00:00:00Z' },
  ];
  assert.equal(selectPreviousTag(mixedReleases), 'v0.2.5-nightly.20270102.10');
  assert.equal(selectPreviousTag(mixedReleases, 'v0.2.5-nightly.20270102.10'), 'v0.2.5-nightly.20270102.2');
  assert.equal(
    selectPreviousTag([
      { id: 1, tag_name: FEED_TAG, draft: false, prerelease: true },
      { id: 2, tag_name: 'v0.2.3', draft: false, prerelease: false, published_at: '2026-12-20T00:00:00Z' },
      { id: 3, tag_name: 'v0.2.4', draft: false, prerelease: false, published_at: '2027-01-01T00:00:00Z' },
    ]),
    'v0.2.4',
    'must fall back to newest stable tag and never return nightly'
  );
  assert.equal(selectPreviousTag([{ id: 1, tag_name: FEED_TAG, draft: false, prerelease: true }]), '');

  // 7c. extractManifestReferencedTags & validateNightlyManifest strict checks
  const validM = makeNightlyManifestObj('v0.2.5-nightly.20270102.10');
  assert.deepEqual(extractManifestReferencedTags(validM), ['v0.2.5-nightly.20270102.10']);
  assert.throws(
    () =>
      validateNightlyManifest(validM, {
        expectedVersion: '0.2.5-nightly.20270102.10',
        expectedTag: 'v0.2.5-nightly.20270102.99',
        repo: 'g1331/Genmu',
      }),
    /does not target expected immutable tag/
  );
  const missingLinux = JSON.parse(JSON.stringify(validM));
  delete missingLinux.platforms['linux-x86_64'];
  assert.throws(
    () =>
      validateNightlyManifest(missingLinux, {
        expectedVersion: '0.2.5-nightly.20270102.10',
        expectedTag: 'v0.2.5-nightly.20270102.10',
        repo: 'g1331/Genmu',
      }),
    /Missing updater entry for required platform: linux-x86_64/
  );

  // 7d. detectNewerNightlyFeedTarget monotonic guard
  const newerFeed = makeNightlyManifestObj('v0.2.5-nightly.20270103.1');
  const olderFeed = makeNightlyManifestObj('v0.2.5-nightly.20270102.2');
  assert.equal(detectNewerNightlyFeedTarget(newerFeed, 'v0.2.5-nightly.20270102.10').isNewer, true);
  assert.equal(detectNewerNightlyFeedTarget(olderFeed, 'v0.2.5-nightly.20270102.10').isNewer, false);
  assert.equal(detectNewerNightlyFeedTarget(validM, 'v0.2.5-nightly.20270102.10').isNewer, false);
  assert.equal(detectNewerNightlyFeedTarget(null, 'v0.2.5-nightly.20270102.10').isNewer, false);

  // 7e. computeNightlyPlan: non-main rejection, pause, new commit build, skip, force, and feed-heal
  const shaA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const shaB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const latestRel = {
    id: 500,
    tag_name: 'v0.2.5-nightly.20270102.10',
    draft: false,
    prerelease: true,
    assets: [{ id: 9001, name: FEED_ASSET_NAME }],
  };
  const latestManifestRaw = JSON.stringify(validM, null, 2);
  const syncedFeedRel = {
    id: 501,
    tag_name: FEED_TAG,
    name: FEED_TITLE,
    body: formatNightlyFeedBody('g1331/Genmu', latestRel.tag_name, '0.2.5-nightly.20270102.10'),
    draft: false,
    prerelease: true,
    assets: [{ id: 9002, name: FEED_ASSET_NAME }],
  };

  // Non-main workflow_dispatch MUST fail hard (P1-5)
  assert.throws(
    () =>
      computeNightlyPlan({
        eventName: 'workflow_dispatch',
        githubRef: 'refs/heads/feat/issue-58-nightly-channel-switcher',
        pauseNightly: false,
        forceInput: true,
        targetSha: shaA,
        runNumber: '11',
        baseVersion: '0.2.4',
        date: '20270102',
        repo: 'g1331/Genmu',
        releases: [latestRel],
      }),
    /Nightly builds may only be dispatched from main/
  );

  // Paused schedule skips build and heal
  const pausedPlan = computeNightlyPlan({
    eventName: 'schedule',
    githubRef: 'refs/heads/main',
    pauseNightly: true,
    forceInput: false,
    targetSha: shaB,
    runNumber: '11',
    baseVersion: '0.2.4',
    date: '20270102',
    repo: 'g1331/Genmu',
    releases: [latestRel],
  });
  assert.equal(pausedPlan.shouldBuild, false);
  assert.equal(pausedPlan.healFeed, false);

  // Unchanged SHA + feed in sync -> skip with healFeed=false
  const skipPlan = computeNightlyPlan({
    eventName: 'schedule',
    githubRef: 'refs/heads/main',
    pauseNightly: false,
    forceInput: false,
    targetSha: shaA,
    runNumber: '11',
    baseVersion: '0.2.4',
    date: '20270102',
    repo: 'g1331/Genmu',
    releases: [latestRel, syncedFeedRel],
    latestNightlySha: shaA,
    latestNightlyManifestRaw: latestManifestRaw,
    feedRelease: syncedFeedRel,
    feedManifestRaw: latestManifestRaw,
  });
  assert.equal(skipPlan.shouldBuild, false);
  assert.equal(skipPlan.healFeed, false);

  // Unchanged SHA + force=true on workflow_dispatch (main) -> build!
  const forcedPlan = computeNightlyPlan({
    eventName: 'workflow_dispatch',
    githubRef: 'refs/heads/main',
    pauseNightly: false,
    forceInput: true,
    targetSha: shaA,
    runNumber: '11',
    baseVersion: '0.2.4',
    date: '20270102',
    repo: 'g1331/Genmu',
    releases: [latestRel, syncedFeedRel],
    latestNightlySha: shaA,
    latestNightlyManifestRaw: latestManifestRaw,
    feedRelease: syncedFeedRel,
    feedManifestRaw: latestManifestRaw,
  });
  assert.equal(forcedPlan.shouldBuild, true);
  assert.equal(forcedPlan.healFeed, false);
  assert.equal(forcedPlan.nightlyVersion, '0.2.5-nightly.20270102.11');
  assert.equal(forcedPlan.nightlyTag, 'v0.2.5-nightly.20270102.11');
  assert.equal(forcedPlan.previousTag, 'v0.2.5-nightly.20270102.10');

  // Unchanged SHA + missing feed / stale feed manifest / stray extra feed asset -> healFeed=true!
  for (const staleFeedCase of [
    { label: 'missing feed', feedRelease: null, feedManifestRaw: null },
    {
      label: 'extra asset on feed',
      feedRelease: { ...syncedFeedRel, assets: [{ name: FEED_ASSET_NAME }, { name: 'old.exe' }] },
      feedManifestRaw: latestManifestRaw,
    },
    {
      label: 'stale feed JSON',
      feedRelease: syncedFeedRel,
      feedManifestRaw: JSON.stringify(olderFeed),
    },
    {
      label: 'stale feed body',
      feedRelease: { ...syncedFeedRel, body: 'outdated body' },
      feedManifestRaw: latestManifestRaw,
    },
  ]) {
    const healPlan = computeNightlyPlan({
      eventName: 'schedule',
      githubRef: 'refs/heads/main',
      pauseNightly: false,
      forceInput: false,
      targetSha: shaA,
      runNumber: '12',
      baseVersion: '0.2.4',
      date: '20270102',
      repo: 'g1331/Genmu',
      releases: [latestRel, ...(staleFeedCase.feedRelease ? [staleFeedCase.feedRelease] : [])],
      latestNightlySha: shaA,
      latestNightlyManifestRaw: latestManifestRaw,
      feedRelease: staleFeedCase.feedRelease,
      feedManifestRaw: staleFeedCase.feedManifestRaw,
    });
    assert.equal(healPlan.shouldBuild, false, `Expected no full build for ${staleFeedCase.label}`);
    assert.equal(healPlan.healFeed, true, `Expected healFeed=true for ${staleFeedCase.label}`);
    assert.equal(healPlan.healReleaseId, '500');
    assert.equal(healPlan.healTag, 'v0.2.5-nightly.20270102.10');
    assert.equal(healPlan.healCommitSha, shaA);
  }

  // 7f. selectNightliesToPrune: keep-15 + protectTag + feedReferencedTags, never touch stable or `nightly`
  const twentyNightlies = [];
  for (let i = 1; i <= 20; i++) {
    twentyNightlies.push({
      id: 1000 + i,
      tag_name: `v0.2.5-nightly.20270102.${i}`,
      draft: false,
      prerelease: true,
    });
  }
  const allRelsForPrune = [
    ...twentyNightlies,
    { id: 2000, tag_name: FEED_TAG, draft: false, prerelease: true },
    { id: 2001, tag_name: 'v0.2.4', draft: false, prerelease: false },
    { id: 2002, tag_name: 'v0.2.5-nightly.20270102.99', draft: true, prerelease: true },
  ];
  const pruneRes = selectNightliesToPrune(allRelsForPrune, {
    keep: 15,
    protectTag: 'v0.2.5-nightly.20270102.2', // older than top 15, explicitly protected!
    feedReferencedTags: ['v0.2.5-nightly.20270102.1'], // older than top 15, live feed target!
  });
  const prunedTags = pruneRes.toPrune.map((r) => r.tag_name).sort();
  // Top 15 are runs 6..20; runs 1 & 2 are protected -> only runs 3, 4, 5 should be pruned!
  assert.deepEqual(prunedTags, [
    'v0.2.5-nightly.20270102.3',
    'v0.2.5-nightly.20270102.4',
    'v0.2.5-nightly.20270102.5',
  ]);
  assert.ok(!prunedTags.includes(FEED_TAG), 'must never prune nightly feed release');
  assert.ok(!prunedTags.includes('v0.2.4'), 'must never prune stable release');

  // 7g. classifyDraftReleaseState: draft vs already-published vs non-prerelease / wrong-tag rejection
  assert.deepEqual(
    classifyDraftReleaseState(
      { id: 701, tag_name: 'v0.2.5-nightly.20270102.10', draft: true, prerelease: true },
      { expectedTag: 'v0.2.5-nightly.20270102.10' }
    ),
    { alreadyPublished: false }
  );
  assert.deepEqual(
    classifyDraftReleaseState(
      { id: 702, tag_name: 'v0.2.5-nightly.20270102.10', draft: false, prerelease: true },
      { expectedTag: 'v0.2.5-nightly.20270102.10' }
    ),
    { alreadyPublished: true }
  );
  assert.deepEqual(
    classifyDraftReleaseState({ id: 703, tag_name: 'v0.2.5-nightly.20270102.10', draft: true, prerelease: true }),
    { alreadyPublished: false }
  );
  assert.throws(() => classifyDraftReleaseState(null), /not found/);
  assert.throws(
    () =>
      classifyDraftReleaseState(
        { id: 704, tag_name: 'v0.2.5-nightly.20270102.10', draft: true, prerelease: false },
        { expectedTag: 'v0.2.5-nightly.20270102.10' }
      ),
    /not a Nightly pre-release/
  );
  assert.throws(
    () =>
      classifyDraftReleaseState({ id: 705, tag_name: FEED_TAG, draft: false, prerelease: true }),
    /not a valid immutable Nightly tag/
  );
  assert.throws(
    () =>
      classifyDraftReleaseState({ id: 706, tag_name: 'v0.2.4', draft: false, prerelease: true }),
    /not a valid immutable Nightly tag/
  );
  assert.throws(
    () =>
      classifyDraftReleaseState(
        { id: 707, tag_name: 'v0.2.5-nightly.20270102.10', draft: true, prerelease: true },
        { expectedTag: 'v0.2.5-nightly.20270102.11' }
      ),
    /Release tag mismatch/
  );

  // 7h. snapshotExistingFeedManifest: missing asset, valid asset, corrupt JSON, empty response & transport error
  let downloadCalls = 0;
  assert.deepEqual(
    snapshotExistingFeedManifest(null, () => {
      downloadCalls++;
      return '{}';
    }),
    { raw: null, parsed: null }
  );
  assert.deepEqual(
    snapshotExistingFeedManifest({ id: 800, tag_name: FEED_TAG, assets: [{ name: 'other.txt' }] }, () => {
      downloadCalls++;
      return '{}';
    }),
    { raw: null, parsed: null }
  );
  assert.equal(downloadCalls, 0, 'must not call downloadFn when latest.json asset is absent');

  const validFeedSnap = snapshotExistingFeedManifest(
    { id: 801, tag_name: FEED_TAG, assets: [{ id: 1, name: FEED_ASSET_NAME }] },
    () => latestManifestRaw
  );
  assert.equal(validFeedSnap.raw, latestManifestRaw);
  assert.deepEqual(validFeedSnap.parsed, validM);

  const corruptFeedSnap = snapshotExistingFeedManifest(
    { id: 802, tag_name: FEED_TAG, assets: [{ id: 2, name: FEED_ASSET_NAME }] },
    () => '{corrupt json'
  );
  assert.equal(corruptFeedSnap.raw, '{corrupt json');
  assert.equal(corruptFeedSnap.parsed, null);

  assert.throws(
    () =>
      snapshotExistingFeedManifest(
        { id: 803, tag_name: FEED_TAG, assets: [{ id: 3, name: FEED_ASSET_NAME }] },
        () => ''
      ),
    /Failed to snapshot existing nightly feed latest\.json/
  );
  assert.throws(
    () =>
      snapshotExistingFeedManifest(
        { id: 804, tag_name: FEED_TAG, assets: [{ id: 4, name: FEED_ASSET_NAME }] },
        () => {
          throw new Error('HTTP 502 Bad Gateway');
        }
      ),
    /HTTP 502 Bad Gateway/
  );

  // 8. Cache-contaminated multi-version staging directory & embedded SemVer guards
  assert.equal(extractEmbeddedSemver('Genmu_0.2.5-nightly.20270102.1_x64-setup.exe'), '0.2.5-nightly.20270102.1');
  assert.equal(extractEmbeddedSemver('Genmu_0.2.5-nightly.20270102.2_amd64.AppImage'), '0.2.5-nightly.20270102.2');
  assert.equal(extractEmbeddedSemver('Genmu_0.2.1_x64_en-US.msi'), '0.2.1');
  assert.equal(extractEmbeddedSemver('Genmu.app.tar.gz'), null);

  const staleVer = '0.2.5-nightly.20270102.1';
  const freshVer = '0.2.5-nightly.20270102.2';
  const freshTag = `v${freshVer}`;
  const contaminatedFixtures = [
    `Genmu_${staleVer}_x64-setup.exe`,
    `Genmu_${staleVer}_amd64.AppImage`,
    `Genmu_${freshVer}_x64-setup.exe`,
    `Genmu_${freshVer}_amd64.AppImage`,
    'Genmu.app.tar.gz',
  ];
  for (const name of contaminatedFixtures) {
    fs.writeFileSync(path.join(tmpContaminatedDir, name), Buffer.from('bin:' + name));
    fs.writeFileSync(path.join(tmpContaminatedDir, name + '.sig'), fakeMinisignSig(name));
  }

  // 8a. Strict mode MUST reject contaminated staging dir with stale .1 alongside .2
  assert.throws(
    () =>
      buildUpdaterManifest({
        version: freshVer,
        tag: freshTag,
        repo: 'g1331/Genmu',
        dir: tmpContaminatedDir,
        strict: true,
      }),
    /Stale or conflicting updater artifacts/
  );

  // 8b. Non-strict mode filters out stale .1 and selects .2 (even though .1 sorts earlier) + keeps unversioned macOS archive
  const { manifest: filteredManifest } = buildUpdaterManifest({
    version: freshVer,
    tag: freshTag,
    repo: 'g1331/Genmu',
    dir: tmpContaminatedDir,
    strict: false,
  });
  assert.equal(filteredManifest.version, freshVer);
  assert.equal(
    filteredManifest.platforms['windows-x86_64'].url,
    `https://github.com/g1331/Genmu/releases/download/${encodeURIComponent(freshTag)}/${encodeURIComponent(`Genmu_${freshVer}_x64-setup.exe`)}`
  );
  assert.equal(
    filteredManifest.platforms['windows-x86_64-nsis'].url,
    filteredManifest.platforms['windows-x86_64'].url
  );
  assert.equal(
    filteredManifest.platforms['linux-x86_64'].url,
    `https://github.com/g1331/Genmu/releases/download/${encodeURIComponent(freshTag)}/${encodeURIComponent(`Genmu_${freshVer}_amd64.AppImage`)}`
  );
  assert.equal(
    filteredManifest.platforms['darwin-aarch64'].url,
    `https://github.com/g1331/Genmu/releases/download/${encodeURIComponent(freshTag)}/Genmu.app.tar.gz`
  );
  validateNightlyManifest(filteredManifest, {
    expectedVersion: freshVer,
    expectedTag: freshTag,
    repo: 'g1331/Genmu',
  });

  // 8c. Non-strict mode fails if no artifact matches the requested version
  assert.throws(
    () =>
      buildUpdaterManifest({
        version: '0.2.5-nightly.20270102.99',
        tag: 'v0.2.5-nightly.20270102.99',
        repo: 'g1331/Genmu',
        dir: tmpNightlyDir,
        strict: false,
      }),
    /No signed updater artifacts found/
  );

  // 8d. Strict mode rejects multiple distinct candidates mapping to the same platform key (same version)
  const sameVerConflictFixtures = [
    `Genmu_${freshVer}_amd64.AppImage`,
    `Genmu_${freshVer}_x86_64.AppImage`,
  ];
  for (const name of sameVerConflictFixtures) {
    fs.writeFileSync(path.join(tmpConflictDir, name), Buffer.from('bin:' + name));
    fs.writeFileSync(path.join(tmpConflictDir, name + '.sig'), fakeMinisignSig(name));
  }
  assert.throws(
    () =>
      buildUpdaterManifest({
        version: freshVer,
        tag: freshTag,
        repo: 'g1331/Genmu',
        dir: tmpConflictDir,
        strict: true,
      }),
    /Multiple conflicting updater artifacts map to the same platform key/
  );

  // 8e. Unversioned Genmu.app.tar.gz continues to pass in --strict mode alongside versioned nightly installers
  fs.unlinkSync(path.join(tmpContaminatedDir, `Genmu_${staleVer}_x64-setup.exe`));
  fs.unlinkSync(path.join(tmpContaminatedDir, `Genmu_${staleVer}_x64-setup.exe.sig`));
  fs.unlinkSync(path.join(tmpContaminatedDir, `Genmu_${staleVer}_amd64.AppImage`));
  fs.unlinkSync(path.join(tmpContaminatedDir, `Genmu_${staleVer}_amd64.AppImage.sig`));
  const { manifest: strictWithMacManifest } = buildUpdaterManifest({
    version: freshVer,
    tag: freshTag,
    repo: 'g1331/Genmu',
    dir: tmpContaminatedDir,
    strict: true,
  });
  assert.equal(
    strictWithMacManifest.platforms['darwin-aarch64'].url,
    `https://github.com/g1331/Genmu/releases/download/${encodeURIComponent(freshTag)}/Genmu.app.tar.gz`
  );
  validateNightlyManifest(strictWithMacManifest, {
    expectedVersion: freshVer,
    expectedTag: freshTag,
    repo: 'g1331/Genmu',
  });

  // 8f. validateNightlyManifest MUST reject a manifest whose platform asset filename embeds .1 while version is .2
  const mismatchedAssetManifest = makeNightlyManifestObj(freshTag);
  mismatchedAssetManifest.platforms['windows-x86_64'].url =
    `https://github.com/g1331/Genmu/releases/download/${freshTag}/Genmu_${staleVer}_x64-setup.exe`;
  assert.throws(
    () =>
      validateNightlyManifest(mismatchedAssetManifest, {
        expectedVersion: freshVer,
        expectedTag: freshTag,
        repo: 'g1331/Genmu',
      }),
    /embeds version 0\.2\.5-nightly\.20270102\.1, expected 0\.2\.5-nightly\.20270102\.2/
  );
  const mismatchedNsisManifest = makeNightlyManifestObj(freshTag);
  mismatchedNsisManifest.platforms['windows-x86_64-nsis'].url =
    `https://github.com/g1331/Genmu/releases/download/${freshTag}/Genmu_${staleVer}_x64-setup.exe`;
  assert.throws(
    () =>
      validateNightlyManifest(mismatchedNsisManifest, {
        expectedVersion: freshVer,
        expectedTag: freshTag,
        repo: 'g1331/Genmu',
      }),
    /embeds version 0\.2\.5-nightly\.20270102\.1, expected 0\.2\.5-nightly\.20270102\.2/
  );

  // 9. GitHub Pages workflow contract: CI-gated main deployments, no direct push/release triggers,
  //    strict fork-PR/manual-branch/staleness guards, bank cache, lint gate, and least-privilege permissions.
  const pagesYml = fs.readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
  const ciYml = fs.readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ciYml, /^name:\s*CI\s*$/m, 'ci.yml workflow name must remain "CI" for pages.yml workflow_run');

  const pagesOnMatch = pagesYml.match(/^on:\r?\n([\s\S]*?)^\S/m);
  assert.ok(pagesOnMatch, 'pages.yml must define an on: trigger block');
  const pagesOnBlock = pagesOnMatch[1];
  assert.match(pagesOnBlock, /^\s{2}workflow_run:\s*$/m, 'pages.yml must trigger on workflow_run');
  assert.match(pagesOnBlock, /^\s{4}workflows:\s*\["CI"\]\s*$/m, 'pages.yml workflow_run must target ["CI"]');
  assert.match(pagesOnBlock, /^\s{4}types:\s*\[completed\]\s*$/m, 'pages.yml workflow_run must use types: [completed]');
  assert.match(pagesOnBlock, /^\s{4}branches:\s*\[main\]\s*$/m, 'pages.yml workflow_run must target branches: [main]');
  assert.match(pagesOnBlock, /^\s{2}workflow_dispatch:\s*$/m, 'pages.yml must keep workflow_dispatch');
  assert.doesNotMatch(pagesOnBlock, /^\s{2}push:/m, 'pages.yml must not trigger directly on push');
  assert.doesNotMatch(pagesOnBlock, /^\s{2}release:/m, 'pages.yml must not trigger on release');

  const topPermMatch = pagesYml.match(/^permissions:\r?\n([\s\S]*?)^\S/m);
  assert.ok(topPermMatch, 'pages.yml must define top-level permissions');
  assert.match(topPermMatch[1], /^\s{2}contents:\s*read\s*$/m, 'top-level permissions must grant contents: read');
  assert.doesNotMatch(topPermMatch[1], /pages:\s*write/, 'top-level permissions must not grant pages: write');
  assert.doesNotMatch(topPermMatch[1], /id-token:\s*write/, 'top-level permissions must not grant id-token: write');

  for (const requiredSnippet of [
    "github.event.workflow_run.event == 'push'",
    "github.event.workflow_run.conclusion == 'success'",
    "github.event.workflow_run.head_branch == 'main'",
    'github.event.workflow_run.head_repository.full_name == github.repository',
    "github.ref == 'refs/heads/main'",
    'github.event.workflow_run.head_sha',
    'git ls-remote origin refs/heads/main',
    'should_deploy: ${{ steps.current.outputs.deploy }}',
    "needs.build.outputs.should_deploy == 'true'",
    "genmu-banks-${{ hashFiles('assets/banks-manifest.json') }}",
    'npm run lint',
  ]) {
    assert.ok(pagesYml.includes(requiredSnippet), `pages.yml missing required guard/step: ${requiredSnippet}`);
  }

  console.log('tests/updater-manifest.cjs PASSED!');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.rmSync(tmpNightlyDir, { recursive: true, force: true });
  fs.rmSync(tmpContaminatedDir, { recursive: true, force: true });
  fs.rmSync(tmpConflictDir, { recursive: true, force: true });
  fs.rmSync(tmpRepoDir, { recursive: true, force: true });
}
