#!/usr/bin/env node
'use strict';

/**
 * Genmu Nightly Channel Orchestrator (immutable nightly releases + lightweight
 * `nightly/latest.json` OTA feed pointer + feed-heal + keep-15 retention).
 *
 * Subcommands:
 *   plan               Decide build / skip / feed-heal and compute version/tag
 *   create-draft       Generate release notes & create immutable Draft Pre-release
 *   upload-draft       Upload all staged assets directly to a draft release by ID
 *   publish-draft      Verify required uploaded assets + latest.json, then publish
 *   sync-nightly-feed  Monotonically mirror latest.json onto the fixed `nightly` feed
 *   prune-nightlies    Keep newest N published v*-nightly.* releases & protect feed target
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { extractEmbeddedSemver, validateMinisignSignature } = require('./build-updater-manifest.cjs');
const { computeNightlyVersion, formatUtcDate } = require('./stamp-nightly-version.cjs');

const NIGHTLY_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)-nightly\.(\d{8})\.(\d+)$/;
const STABLE_SEMVER_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;
const HEX_SHA_RE = /^[0-9a-f]{40}$/i;
const FEED_TAG = 'nightly';
const FEED_ASSET_NAME = 'latest.json';
const FEED_TITLE = 'Genmu Nightly Update Feed';
const REQUIRED_MANIFEST_PLATFORMS = Object.freeze(['windows-x86_64', 'linux-x86_64']);

function parseNightlyTag(tag) {
  const s = String(tag || '').trim();
  const m = s.match(NIGHTLY_TAG_RE);
  if (!m) return null;
  return {
    tag: s,
    version: s.slice(1),
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    date: Number(m[4]),
    run: Number(m[5]),
  };
}

function compareNightlyTuples(a, b) {
  const fields = ['major', 'minor', 'patch', 'date', 'run'];
  for (const key of fields) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  return 0;
}

function parseStableTagTuple(tag) {
  const s = String(tag || '').trim();
  if (!s || s === FEED_TAG || NIGHTLY_TAG_RE.test(s)) return null;
  const m = s.match(STABLE_SEMVER_TAG_RE);
  if (!m) return null;
  return {
    tag: s,
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
  };
}

function timestampMs(rel) {
  const raw = rel && (rel.published_at || rel.created_at);
  const ms = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(ms) ? ms : 0;
}

function listPublishedNightlies(releases) {
  const items = [];
  for (const rel of releases || []) {
    if (!rel || rel.draft || !rel.prerelease) continue;
    const tuple = parseNightlyTag(rel.tag_name);
    if (!tuple) continue;
    items.push({ release: rel, tuple });
  }
  items.sort((a, b) => {
    const cmp = compareNightlyTuples(b.tuple, a.tuple);
    if (cmp !== 0) return cmp;
    return timestampMs(b.release) - timestampMs(a.release);
  });
  return items.map((x) => x.release);
}

function selectPreviousTag(releases, currentTag = '') {
  const exclude = String(currentTag || '').trim();

  const nightlies = listPublishedNightlies(releases).filter(
    (rel) => rel.tag_name !== exclude && rel.tag_name !== FEED_TAG
  );
  if (nightlies.length > 0) {
    return nightlies[0].tag_name;
  }

  const stables = [];
  for (const rel of releases || []) {
    if (!rel || rel.draft || rel.prerelease) continue;
    if (!rel.tag_name || rel.tag_name === FEED_TAG || rel.tag_name === exclude) continue;
    const tuple = parseStableTagTuple(rel.tag_name);
    if (!tuple) continue;
    stables.push({ release: rel, tuple });
  }
  stables.sort((a, b) => {
    if (a.tuple.major !== b.tuple.major) return b.tuple.major - a.tuple.major;
    if (a.tuple.minor !== b.tuple.minor) return b.tuple.minor - a.tuple.minor;
    if (a.tuple.patch !== b.tuple.patch) return b.tuple.patch - a.tuple.patch;
    return timestampMs(b.release) - timestampMs(a.release);
  });
  return stables.length > 0 ? stables[0].release.tag_name : '';
}

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return (
      '{' +
      keys
        .filter((k) => value[k] !== undefined)
        .map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}

function extractManifestReferencedTags(manifest) {
  const tags = new Set();
  const platforms = manifest && typeof manifest.platforms === 'object' ? manifest.platforms : null;
  if (!platforms) return [];
  for (const entry of Object.values(platforms)) {
    const url = entry && typeof entry.url === 'string' ? entry.url : '';
    const m = url.match(/\/releases\/download\/([^/]+)\//);
    if (m && m[1]) {
      try {
        tags.add(decodeURIComponent(m[1]));
      } catch (_) {
        tags.add(m[1]);
      }
    }
  }
  return Array.from(tags).sort();
}

function validateNightlyManifest(manifest, opts = {}) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Nightly updater manifest must be a JSON object');
  }
  const version = String(manifest.version || '').trim();
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Invalid manifest version: "${manifest.version}"`);
  }
  if (opts.expectedVersion && version !== opts.expectedVersion) {
    throw new Error(`Manifest version mismatch: expected ${opts.expectedVersion}, got ${version}`);
  }

  const required = opts.requiredPlatforms || REQUIRED_MANIFEST_PLATFORMS;
  const platforms = manifest.platforms && typeof manifest.platforms === 'object' ? manifest.platforms : null;
  if (!platforms) {
    throw new Error('Nightly updater manifest is missing "platforms" object');
  }

  const expectedTagEnc = opts.expectedTag ? encodeURIComponent(opts.expectedTag) : null;
  const expectedPrefix =
    opts.repo && expectedTagEnc
      ? `https://github.com/${opts.repo}/releases/download/${expectedTagEnc}/`
      : expectedTagEnc
        ? `/releases/download/${expectedTagEnc}/`
        : null;

  for (const key of required) {
    const entry = platforms[key];
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Missing updater entry for required platform: ${key}`);
    }
    if (typeof entry.signature !== 'string' || !entry.signature.trim()) {
      throw new Error(`Missing signature for required platform: ${key}`);
    }
    validateMinisignSignature(entry.signature, `${key}.signature`);
    if (typeof entry.url !== 'string' || !entry.url.startsWith('https://')) {
      throw new Error(`Invalid HTTPS URL for required platform ${key}: ${entry.url}`);
    }
    if (expectedPrefix && !entry.url.includes(expectedPrefix)) {
      throw new Error(
        `Platform ${key} URL does not target expected immutable tag ${opts.expectedTag}: ${entry.url}`
      );
    }
  }

  for (const [key, entry] of Object.entries(platforms)) {
    if (!entry || typeof entry !== 'object' || typeof entry.url !== 'string') continue;
    let assetName = '';
    try {
      const parsedUrl = new URL(entry.url);
      const rawName = parsedUrl.pathname.split('/').pop() || '';
      try {
        assetName = decodeURIComponent(rawName);
      } catch (_) {
        assetName = rawName;
      }
    } catch (_) {
      continue;
    }
    const embeddedVer = extractEmbeddedSemver(assetName);
    if (embeddedVer && embeddedVer !== version) {
      throw new Error(
        `Platform ${key} URL asset filename embeds version ${embeddedVer}, expected ${version}: ${assetName}`
      );
    }
  }

  return manifest;
}

function detectNewerNightlyFeedTarget(existingManifest, sourceTag) {
  const sourceTuple = parseNightlyTag(sourceTag);
  if (!sourceTuple) {
    throw new Error(`Invalid immutable nightly source tag: "${sourceTag}"`);
  }
  if (!existingManifest || typeof existingManifest !== 'object') {
    return { isNewer: false, existingTag: null, sourceTag };
  }

  const candidates = [];
  const verStr = typeof existingManifest.version === 'string' ? existingManifest.version.trim() : '';
  if (verStr) {
    const verTag = verStr.startsWith('v') ? verStr : `v${verStr}`;
    const verTuple = parseNightlyTag(verTag);
    if (verTuple) candidates.push(verTuple);
  }
  for (const refTag of extractManifestReferencedTags(existingManifest)) {
    const refTuple = parseNightlyTag(refTag);
    if (refTuple) candidates.push(refTuple);
  }
  if (candidates.length === 0) {
    return { isNewer: false, existingTag: null, sourceTag };
  }

  candidates.sort((a, b) => compareNightlyTuples(b, a));
  const newestExisting = candidates[0];
  return {
    isNewer: compareNightlyTuples(newestExisting, sourceTuple) > 0,
    existingTag: newestExisting.tag,
    sourceTag,
  };
}

function formatNightlyFeedBody(repo, sourceTag, sourceVersion) {
  const cleanVer = String(sourceVersion || sourceTag || '').trim().replace(/^v/i, '');
  return [
    'Automated Tauri v2 Nightly OTA update feed (`latest.json` pointer only).',
    '',
    `- Latest nightly installers: [\`${sourceTag}\`](https://github.com/${repo}/releases/tag/${sourceTag})`,
    `- Version: \`${cleanVer}\``,
    '',
    '> This pre-release hosts only the `latest.json` pointer consumed by Genmu\'s in-app Nightly updater. Download standalone installers, portable builds, and checksums from the linked immutable nightly release above.',
  ].join('\n');
}

function isNightlyFeedInSync({ feedRelease, feedManifestRaw, sourceRelease, sourceManifestRaw, repo }) {
  if (!feedRelease) {
    return { inSync: false, reason: 'missing nightly feed release' };
  }
  if (feedRelease.draft || !feedRelease.prerelease) {
    return { inSync: false, reason: 'nightly feed release is not a published prerelease' };
  }
  const assetNames = (feedRelease.assets || []).map((a) => a.name).sort();
  if (assetNames.length !== 1 || assetNames[0] !== FEED_ASSET_NAME) {
    return { inSync: false, reason: `unexpected feed assets: [${assetNames.join(', ')}]` };
  }
  if (feedRelease.name !== FEED_TITLE) {
    return { inSync: false, reason: `feed title mismatch: "${feedRelease.name}"` };
  }
  const expectedBody = formatNightlyFeedBody(
    repo,
    sourceRelease.tag_name,
    sourceRelease.tag_name.replace(/^v/i, '')
  ).trim();
  if (String(feedRelease.body || '').trim() !== expectedBody) {
    return { inSync: false, reason: 'feed body does not match latest immutable nightly' };
  }
  if (!feedManifestRaw || !sourceManifestRaw) {
    return { inSync: false, reason: 'missing latest.json manifest content' };
  }
  try {
    const feedJson = JSON.parse(feedManifestRaw);
    const sourceJson = JSON.parse(sourceManifestRaw);
    if (canonicalJson(feedJson) !== canonicalJson(sourceJson)) {
      return { inSync: false, reason: 'feed latest.json content differs from latest immutable nightly' };
    }
  } catch (err) {
    return { inSync: false, reason: `invalid latest.json JSON: ${err.message}` };
  }
  return { inSync: true, reason: 'in sync' };
}

function computeNightlyPlan(ctx) {
  const eventName = String(ctx.eventName || '').trim();
  const githubRef = String(ctx.githubRef || '').trim();
  const pauseNightly = Boolean(ctx.pauseNightly);
  const forceInput = Boolean(ctx.forceInput);
  const targetSha = String(ctx.targetSha || '').trim().toLowerCase();
  const repo = String(ctx.repo || 'g1331/Genmu').trim();

  if (eventName === 'workflow_dispatch' && githubRef !== 'refs/heads/main') {
    throw new Error(`Nightly builds may only be dispatched from main (ref was '${githubRef}').`);
  }

  if (!HEX_SHA_RE.test(targetSha)) {
    throw new Error(`Invalid target SHA: "${ctx.targetSha}"`);
  }

  if (eventName === 'schedule' && pauseNightly) {
    return {
      shouldBuild: false,
      healFeed: false,
      reason: 'paused',
      targetSha,
      nightlyVersion: '',
      nightlyTag: '',
      previousTag: '',
      latestNightlyTag: '',
      latestNightlySha: '',
      healReleaseId: '',
      healTag: '',
      healCommitSha: '',
    };
  }

  const releases = Array.isArray(ctx.releases) ? ctx.releases : [];
  const publishedNightlies = listPublishedNightlies(releases);
  const latestNightly = publishedNightlies[0] || null;
  const latestNightlySha = String(ctx.latestNightlySha || '').trim().toLowerCase();
  const previousTag = selectPreviousTag(releases);

  const nightlyVersion = computeNightlyVersion(ctx.baseVersion, {
    date: ctx.date !== undefined ? ctx.date : formatUtcDate(),
    run: ctx.runNumber,
  });
  const nightlyTag = `v${nightlyVersion}`;
  const isForced = eventName === 'workflow_dispatch' && forceInput;

  if (latestNightly && latestNightlySha && latestNightlySha === targetSha && !isForced) {
    let healFeed = false;
    let healReason = 'up to date';
    if (ctx.latestNightlyManifestRaw) {
      try {
        const parsedLatest = JSON.parse(ctx.latestNightlyManifestRaw);
        validateNightlyManifest(parsedLatest, {
          expectedVersion: latestNightly.tag_name.replace(/^v/i, ''),
          expectedTag: latestNightly.tag_name,
          repo,
        });
        const syncCheck = isNightlyFeedInSync({
          feedRelease: ctx.feedRelease || null,
          feedManifestRaw: ctx.feedManifestRaw || null,
          sourceRelease: latestNightly,
          sourceManifestRaw: ctx.latestNightlyManifestRaw,
          repo,
        });
        if (!syncCheck.inSync) {
          healFeed = true;
          healReason = syncCheck.reason;
        }
      } catch (err) {
        healFeed = false;
        healReason = `latest nightly manifest invalid; skipping auto-heal (${err.message})`;
      }
    }

    return {
      shouldBuild: false,
      healFeed,
      reason: healFeed ? `unchanged sha, healing feed (${healReason})` : 'unchanged sha',
      targetSha,
      nightlyVersion: '',
      nightlyTag: '',
      previousTag,
      latestNightlyTag: latestNightly.tag_name,
      latestNightlySha,
      healReleaseId: healFeed ? String(latestNightly.id) : '',
      healTag: healFeed ? latestNightly.tag_name : '',
      healCommitSha: healFeed ? latestNightlySha : '',
    };
  }

  return {
    shouldBuild: true,
    healFeed: false,
    reason: isForced ? 'forced workflow_dispatch' : 'new commit on main',
    targetSha,
    nightlyVersion,
    nightlyTag,
    previousTag,
    latestNightlyTag: latestNightly ? latestNightly.tag_name : '',
    latestNightlySha,
    healReleaseId: '',
    healTag: '',
    healCommitSha: '',
  };
}

function selectNightliesToPrune(releases, opts = {}) {
  const keep = Number.isInteger(opts.keep) && opts.keep >= 1 ? opts.keep : 15;
  const protectTag = String(opts.protectTag || '').trim();
  const feedReferencedTags = Array.isArray(opts.feedReferencedTags) ? opts.feedReferencedTags : [];

  const publishedNightlies = listPublishedNightlies(releases);
  const protectedSet = new Set();
  if (protectTag) protectedSet.add(protectTag);
  for (const tag of feedReferencedTags) {
    if (tag) protectedSet.add(String(tag).trim());
  }
  for (const rel of publishedNightlies.slice(0, keep)) {
    protectedSet.add(rel.tag_name);
  }

  const kept = [];
  const toPrune = [];
  for (const rel of publishedNightlies) {
    if (rel.tag_name === FEED_TAG || protectedSet.has(rel.tag_name)) {
      kept.push(rel);
    } else {
      toPrune.push(rel);
    }
  }
  return { kept, toPrune, protectedTags: Array.from(protectedSet).sort() };
}

function classifyDraftReleaseState(rel, { expectedTag } = {}) {
  if (!rel) {
    throw new Error('Nightly release not found');
  }
  if (!rel.prerelease) {
    throw new Error(`Release "${rel.tag_name || rel.id}" is not a Nightly pre-release`);
  }
  if (!parseNightlyTag(rel.tag_name)) {
    throw new Error(`Release tag "${rel.tag_name}" is not a valid immutable Nightly tag`);
  }
  const expected = String(expectedTag || '').trim();
  if (expected && rel.tag_name !== expected) {
    throw new Error(`Release tag mismatch: expected ${expected}, got ${rel.tag_name}`);
  }
  return { alreadyPublished: !rel.draft };
}

function snapshotExistingFeedManifest(existingFeed, downloadFn) {
  const hasAsset = Boolean(
    existingFeed &&
      Array.isArray(existingFeed.assets) &&
      existingFeed.assets.some((a) => a && a.name === FEED_ASSET_NAME)
  );
  if (!hasAsset) {
    return { raw: null, parsed: null };
  }
  const raw = downloadFn(existingFeed, FEED_ASSET_NAME);
  if (!raw) {
    throw new Error(
      'Failed to snapshot existing nightly feed latest.json before sync; aborting to preserve monotonic feed safety.'
    );
  }
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch (_) {
    parsed = null;
  }
  return { raw, parsed };
}

// ---- GitHub API helpers (CLI subcommands only) ----

function ghExec(args, opts = {}) {
  return execFileSync('gh', args, {
    encoding: opts.binary ? undefined : 'utf8',
    input: opts.input,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function ghJson(args, inputObj) {
  const execArgs = [...args];
  let input;
  if (inputObj !== undefined) {
    execArgs.push('--input', '-');
    input = JSON.stringify(inputObj);
  }
  const raw = ghExec(execArgs, { input });
  return raw.trim() ? JSON.parse(raw) : null;
}

function getGithubToken() {
  const envToken = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (envToken && envToken.trim()) return envToken.trim();
  return ghExec(['auth', 'token']).trim();
}

function listAllReleases(repo) {
  const pages = ghJson(['api', '--paginate', '--slurp', `repos/${repo}/releases?per_page=100`]);
  if (!Array.isArray(pages)) return [];
  const out = [];
  for (const page of pages) {
    if (Array.isArray(page)) out.push(...page);
  }
  return out;
}

function getReleaseById(repo, releaseId) {
  return ghJson(['api', `repos/${repo}/releases/${releaseId}`]);
}

function getReleaseByTagOrNull(repo, tag) {
  try {
    return ghJson(['api', `repos/${repo}/releases/tags/${encodeURIComponent(tag)}`]);
  } catch (_) {
    return null;
  }
}

function resolveReleaseCommitSha(repo, release) {
  if (!release) return '';
  try {
    const sha = ghExec([
      'api',
      `repos/${repo}/commits/${encodeURIComponent(release.tag_name)}`,
      '--jq',
      '.sha',
    ]).trim();
    if (HEX_SHA_RE.test(sha)) return sha.toLowerCase();
  } catch (_) {
    // Fall back to target_commitish below.
  }
  const target = String(release.target_commitish || '').trim();
  return HEX_SHA_RE.test(target) ? target.toLowerCase() : '';
}

function downloadReleaseAssetText(repo, release, assetName) {
  if (!release || !Array.isArray(release.assets)) return null;
  const asset = release.assets.find((a) => a && a.name === assetName);
  if (!asset) return null;
  return ghExec([
    'api',
    '-H',
    'Accept: application/octet-stream',
    `repos/${repo}/releases/assets/${asset.id}`,
  ]);
}

async function uploadReleaseAsset(repo, releaseId, fileName, buffer) {
  const token = getGithubToken();
  const rel = getReleaseById(repo, releaseId);
  const existing = (rel.assets || []).find((a) => a && a.name === fileName);
  if (existing) {
    ghExec(['api', '-X', 'DELETE', `repos/${repo}/releases/assets/${existing.id}`]);
  }
  const uploadUrl = `https://uploads.github.com/repos/${repo}/releases/${releaseId}/assets?name=${encodeURIComponent(fileName)}`;
  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(buffer.length),
    },
    body: buffer,
  });
  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(
      `Failed to upload asset "${fileName}" to release ${releaseId}: HTTP ${res.status} ${errBody}`
    );
  }
  return res.json();
}

function writeGithubOutputs(outputPath, map) {
  if (!outputPath) return;
  const lines = [];
  for (const [k, v] of Object.entries(map)) {
    const str = v === undefined || v === null ? '' : String(v);
    if (str.includes('\n')) {
      throw new Error(`Multiline GITHUB_OUTPUT value not supported for key "${k}"`);
    }
    lines.push(`${k}=${str}`);
  }
  fs.appendFileSync(outputPath, lines.join('\n') + '\n', 'utf8');
}

function parseBoolFlag(val) {
  return String(val || '').trim().toLowerCase() === 'true';
}

function parseCliArgs(argv) {
  const subcommand = argv[0] || '';
  const opts = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        opts[key] = 'true';
      } else {
        opts[key] = next;
        i++;
      }
    } else {
      throw new Error(`Unexpected positional argument: ${a}`);
    }
  }
  return { subcommand, opts };
}

function requireOpt(opts, key) {
  const val = opts[key];
  if (val === undefined || String(val).trim() === '') {
    throw new Error(`Missing required argument --${key}`);
  }
  return String(val).trim();
}

async function runPlan(opts) {
  const repo = requireOpt(opts, 'repo');
  const targetSha = requireOpt(opts, 'target-sha');
  const runNumber = requireOpt(opts, 'run-number');
  const eventName = requireOpt(opts, 'event-name');
  const githubRef = requireOpt(opts, 'github-ref');
  const forceInput = parseBoolFlag(opts.force);
  const pauseNightly = parseBoolFlag(opts['pause-nightly']);
  const root = path.resolve(opts.root || path.resolve(__dirname, '..'));
  const outputPath = opts['github-output'] || process.env.GITHUB_OUTPUT || '';

  // Enforce main-only dispatch before making network calls.
  if (eventName === 'workflow_dispatch' && githubRef !== 'refs/heads/main') {
    throw new Error(`Nightly builds may only be dispatched from main (ref was '${githubRef}').`);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const releases = eventName === 'schedule' && pauseNightly ? [] : listAllReleases(repo);
  const publishedNightlies = listPublishedNightlies(releases);
  const latestNightly = publishedNightlies[0] || null;
  const latestNightlySha = latestNightly ? resolveReleaseCommitSha(repo, latestNightly) : '';

  let latestNightlyManifestRaw = null;
  let feedRelease = null;
  let feedManifestRaw = null;
  const isForced = eventName === 'workflow_dispatch' && forceInput;
  if (
    latestNightly &&
    latestNightlySha &&
    latestNightlySha.toLowerCase() === targetSha.toLowerCase() &&
    !isForced
  ) {
    try {
      latestNightlyManifestRaw = downloadReleaseAssetText(repo, latestNightly, FEED_ASSET_NAME);
    } catch (_) {
      latestNightlyManifestRaw = null;
    }
    feedRelease = releases.find((r) => r && r.tag_name === FEED_TAG) || null;
    if (feedRelease) {
      try {
        feedManifestRaw = downloadReleaseAssetText(repo, feedRelease, FEED_ASSET_NAME);
      } catch (_) {
        feedManifestRaw = null;
      }
    }
  }

  const plan = computeNightlyPlan({
    eventName,
    githubRef,
    pauseNightly,
    forceInput,
    targetSha,
    runNumber,
    baseVersion: pkg.version,
    date: opts.date,
    repo,
    releases,
    latestNightlySha,
    latestNightlyManifestRaw,
    feedRelease,
    feedManifestRaw,
  });

  writeGithubOutputs(outputPath, {
    should_build: String(plan.shouldBuild),
    nightly_version: plan.nightlyVersion,
    nightly_tag: plan.nightlyTag,
    previous_tag: plan.previousTag,
    target_sha: plan.targetSha,
    heal_feed: String(plan.healFeed),
    heal_release_id: plan.healReleaseId,
    heal_tag: plan.healTag,
    heal_commit_sha: plan.healCommitSha,
  });

  console.log(
    `Nightly plan: should_build=${plan.shouldBuild} heal_feed=${plan.healFeed} (${plan.reason})`
  );
  console.log(
    `  target_sha=${plan.targetSha} latest_nightly=${plan.latestNightlyTag || '<none>'} (${plan.latestNightlySha || '<none>'})`
  );
  if (plan.shouldBuild) {
    console.log(
      `  next_tag=${plan.nightlyTag} previous_tag=${plan.previousTag || '<none>'}`
    );
  } else if (plan.healFeed) {
    console.log(`  heal_tag=${plan.healTag} heal_release_id=${plan.healReleaseId}`);
  }
}

async function runCreateDraft(opts) {
  const repo = requireOpt(opts, 'repo');
  const tag = requireOpt(opts, 'tag');
  const version = requireOpt(opts, 'version');
  const targetSha = requireOpt(opts, 'target-sha');
  const previousTag = String(opts['previous-tag'] || '').trim();
  const outputPath = opts['github-output'] || process.env.GITHUB_OUTPUT || '';

  if (!parseNightlyTag(tag)) {
    throw new Error(`Invalid immutable nightly tag: "${tag}"`);
  }
  if (!HEX_SHA_RE.test(targetSha)) {
    throw new Error(`Invalid target SHA: "${targetSha}"`);
  }

  const notesPayload = {
    tag_name: tag,
    target_commitish: targetSha,
  };
  if (previousTag && previousTag !== FEED_TAG && previousTag !== tag) {
    notesPayload.previous_tag_name = previousTag;
  }

  let generatedBody = '';
  try {
    const notesRes = ghJson(
      ['api', '-X', 'POST', `repos/${repo}/releases/generate-notes`],
      notesPayload
    );
    generatedBody = String((notesRes && notesRes.body) || '').trim();
  } catch (err) {
    console.warn(`Warning: generate-notes failed (${err.message}); using fallback summary.`);
  }

  const shortSha = targetSha.slice(0, 7);
  const compareClause =
    previousTag && previousTag !== FEED_TAG ? `, compared against \`${previousTag}\`` : '';
  const header = [
    `Automated nightly build from \`${shortSha}\` (\`${version}\`)${compareClause}.`,
    '',
    '> This is an immutable Nightly pre-release for testing upcoming improvements. Stable users on `/releases/latest` are unaffected. You can switch between **Stable** and **Nightly** anytime inside **Software Updates**.',
  ].join('\n');

  const body = generatedBody ? `${header}\n\n${generatedBody}` : header;

  const created = ghJson(['api', '-X', 'POST', `repos/${repo}/releases`], {
    tag_name: tag,
    target_commitish: targetSha,
    name: `Genmu Nightly (${version})`,
    body,
    draft: true,
    prerelease: true,
  });

  if (!created || !created.id) {
    throw new Error('GitHub API did not return a release ID when creating draft nightly release');
  }

  writeGithubOutputs(outputPath, {
    release_id: String(created.id),
  });
  console.log(`Created draft immutable Nightly release id=${created.id} tag=${tag} sha=${shortSha}`);
}

async function runUploadDraft(opts) {
  const repo = requireOpt(opts, 'repo');
  const releaseId = requireOpt(opts, 'release-id');
  const dir = requireOpt(opts, 'dir');

  const rel = getReleaseById(repo, releaseId);
  const { alreadyPublished } = classifyDraftReleaseState(rel, { expectedTag: opts.tag });
  if (alreadyPublished) {
    console.log(
      `Immutable Nightly release ${rel.tag_name} (id=${releaseId}) is already published; skipping asset upload to preserve immutability.`
    );
    return;
  }

  if (!fs.existsSync(dir)) {
    throw new Error(`Staging directory does not exist: ${dir}`);
  }
  const files = fs
    .readdirSync(dir)
    .filter((f) => fs.statSync(path.join(dir, f)).isFile())
    .sort();
  if (files.length === 0) {
    throw new Error(`No files found to upload in ${dir}`);
  }

  for (const fileName of files) {
    const fullPath = path.join(dir, fileName);
    const buf = fs.readFileSync(fullPath);
    await uploadReleaseAsset(repo, releaseId, fileName, buf);
    console.log(`Uploaded ${fileName} (${buf.length} bytes) to draft release ${releaseId}`);
  }
}

async function runPublishDraft(opts) {
  const repo = requireOpt(opts, 'repo');
  const releaseId = requireOpt(opts, 'release-id');
  const tag = requireOpt(opts, 'tag');
  const version = requireOpt(opts, 'version');

  const rel = getReleaseById(repo, releaseId);
  const { alreadyPublished } = classifyDraftReleaseState(rel, { expectedTag: tag });
  const assetNames = new Set((rel.assets || []).map((a) => a.name));
  const requiredAssets = [
    FEED_ASSET_NAME,
    'SHA256SUMS.txt',
    `genmu-standalone-${version}.html`,
    `genmu-pwa-${version}.tar.gz`,
  ];
  for (const reqName of requiredAssets) {
    if (!assetNames.has(reqName)) {
      throw new Error(
        `Draft release ${releaseId} (${tag}) is missing required asset "${reqName}"; refusing to publish.`
      );
    }
  }

  const manifestRaw = downloadReleaseAssetText(repo, rel, FEED_ASSET_NAME);
  if (!manifestRaw) {
    throw new Error(`Failed to download ${FEED_ASSET_NAME} from draft release ${releaseId}`);
  }
  const manifest = JSON.parse(manifestRaw);
  validateNightlyManifest(manifest, {
    expectedVersion: version,
    expectedTag: tag,
    repo,
  });

  if (alreadyPublished) {
    console.log(
      `Immutable Nightly release ${tag} (id=${releaseId}) is already published and verified; skipping PATCH.`
    );
    return;
  }

  ghJson(['api', '-X', 'PATCH', `repos/${repo}/releases/${releaseId}`], {
    draft: false,
    prerelease: true,
    make_latest: 'false',
  });
  console.log(`Published immutable Nightly pre-release ${tag} (id=${releaseId})`);
}

async function runSyncNightlyFeed(opts) {
  const repo = requireOpt(opts, 'repo');
  const sourceTag = requireOpt(opts, 'source-tag');
  const sourceReleaseId = String(opts['source-release-id'] || '').trim();
  const commitSha = String(opts['commit-sha'] || '').trim();

  if (!parseNightlyTag(sourceTag)) {
    throw new Error(`Invalid immutable nightly source tag: "${sourceTag}"`);
  }

  const sourceRel = sourceReleaseId
    ? getReleaseById(repo, sourceReleaseId)
    : getReleaseByTagOrNull(repo, sourceTag);
  if (!sourceRel || sourceRel.draft || !sourceRel.prerelease) {
    throw new Error(`Source nightly release "${sourceTag}" is not a published pre-release`);
  }
  if (sourceRel.tag_name !== sourceTag) {
    throw new Error(
      `Source release tag mismatch: expected ${sourceTag}, got ${sourceRel.tag_name}`
    );
  }

  const sourceVersion = sourceTag.replace(/^v/i, '');
  const sourceManifestRaw = downloadReleaseAssetText(repo, sourceRel, FEED_ASSET_NAME);
  if (!sourceManifestRaw) {
    throw new Error(`Source nightly release ${sourceTag} is missing ${FEED_ASSET_NAME}`);
  }
  const sourceManifest = validateNightlyManifest(JSON.parse(sourceManifestRaw), {
    expectedVersion: sourceVersion,
    expectedTag: sourceTag,
    repo,
  });

  const existingFeed = getReleaseByTagOrNull(repo, FEED_TAG);
  let prevFeedManifestRaw = null;
  let prevFeedManifest = null;
  const prevFeedBody = existingFeed ? String(existingFeed.body || '') : '';
  const prevFeedName = existingFeed ? String(existingFeed.name || FEED_TITLE) : FEED_TITLE;

  if (existingFeed) {
    const snap = snapshotExistingFeedManifest(existingFeed, (rel, name) =>
      downloadReleaseAssetText(repo, rel, name)
    );
    prevFeedManifestRaw = snap.raw;
    prevFeedManifest = snap.parsed;

    const mono = detectNewerNightlyFeedTarget(prevFeedManifest, sourceTag);
    if (mono.isNewer) {
      console.log(
        `Skipping nightly feed update: existing feed already points to newer ${mono.existingTag} > ${sourceTag}.`
      );
      return;
    }
  }

  const feedBody = formatNightlyFeedBody(repo, sourceTag, sourceVersion);
  let feedRelease = existingFeed;
  if (!feedRelease) {
    const createPayload = {
      tag_name: FEED_TAG,
      name: FEED_TITLE,
      body: feedBody,
      draft: false,
      prerelease: true,
      make_latest: 'false',
    };
    if (HEX_SHA_RE.test(commitSha)) {
      createPayload.target_commitish = commitSha;
    }
    feedRelease = ghJson(['api', '-X', 'POST', `repos/${repo}/releases`], createPayload);
  }

  const feedId = feedRelease.id;
  const manifestBuf = Buffer.from(JSON.stringify(sourceManifest, null, 2) + '\n', 'utf8');

  try {
    await uploadReleaseAsset(repo, feedId, FEED_ASSET_NAME, manifestBuf);

    const refreshed = getReleaseById(repo, feedId);
    const verifiedRaw = downloadReleaseAssetText(repo, refreshed, FEED_ASSET_NAME);
    if (!verifiedRaw) {
      throw new Error('Failed to re-download latest.json from nightly feed after upload');
    }
    const verifiedJson = JSON.parse(verifiedRaw);
    if (canonicalJson(verifiedJson) !== canonicalJson(sourceManifest)) {
      throw new Error('Re-downloaded nightly feed latest.json does not match source manifest');
    }

    // Delete any non-latest.json assets so the nightly feed remains pointer-only.
    for (const asset of refreshed.assets || []) {
      if (asset && asset.name !== FEED_ASSET_NAME) {
        console.log(`Pruning non-feed asset from nightly release: ${asset.name}`);
        ghExec(['api', '-X', 'DELETE', `repos/${repo}/releases/assets/${asset.id}`]);
      }
    }

    ghJson(['api', '-X', 'PATCH', `repos/${repo}/releases/${feedId}`], {
      name: FEED_TITLE,
      body: feedBody,
      draft: false,
      prerelease: true,
      make_latest: 'false',
    });
    console.log(`Synced nightly OTA feed (${FEED_TAG}/${FEED_ASSET_NAME}) -> ${sourceTag}`);
  } catch (err) {
    if (existingFeed && prevFeedManifestRaw) {
      console.error(`Feed sync failed (${err.message}); attempting rollback of nightly/latest.json...`);
      try {
        await uploadReleaseAsset(
          repo,
          feedId,
          FEED_ASSET_NAME,
          Buffer.from(prevFeedManifestRaw, 'utf8')
        );
        ghJson(['api', '-X', 'PATCH', `repos/${repo}/releases/${feedId}`], {
          name: prevFeedName,
          body: prevFeedBody,
          draft: false,
          prerelease: true,
          make_latest: 'false',
        });
        console.error('Rollback of nightly feed succeeded.');
      } catch (rbErr) {
        console.error(`Rollback also failed: ${rbErr.message}`);
      }
    }
    throw err;
  }
}

async function runPruneNightlies(opts) {
  const repo = requireOpt(opts, 'repo');
  const keep = opts.keep !== undefined ? parseInt(opts.keep, 10) : 15;
  const protectTag = String(opts['protect-tag'] || '').trim();
  if (!Number.isInteger(keep) || keep < 1) {
    throw new Error(`Invalid --keep value: "${opts.keep}"`);
  }

  const feedRel = getReleaseByTagOrNull(repo, FEED_TAG);
  if (!feedRel) {
    console.warn('Warning: nightly feed release not found; skipping pruning conservatively.');
    return;
  }

  let feedReferencedTags = [];
  try {
    const raw = downloadReleaseAssetText(repo, feedRel, FEED_ASSET_NAME);
    if (!raw) {
      console.warn('Warning: nightly feed latest.json missing; skipping pruning conservatively.');
      return;
    }
    const parsed = JSON.parse(raw);
    feedReferencedTags = extractManifestReferencedTags(parsed);
    if (feedReferencedTags.length === 0) {
      console.warn(
        'Warning: nightly feed latest.json references no release tags; skipping pruning conservatively.'
      );
      return;
    }
  } catch (err) {
    console.warn(
      `Warning: failed to read/parse nightly feed latest.json (${err.message}); skipping pruning conservatively.`
    );
    return;
  }

  const releases = listAllReleases(repo);
  const { kept, toPrune } = selectNightliesToPrune(releases, {
    keep,
    protectTag,
    feedReferencedTags,
  });

  console.log(
    `Nightly retention check: keeping ${kept.length} release(s), pruning ${toPrune.length} release(s) (keep=${keep}, feed_refs=[${feedReferencedTags.join(', ')}]).`
  );

  for (const rel of toPrune) {
    if (rel.tag_name === FEED_TAG || !parseNightlyTag(rel.tag_name)) {
      continue;
    }
    console.log(`Pruning old nightly release ${rel.tag_name} (id=${rel.id})...`);
    ghExec(['api', '-X', 'DELETE', `repos/${repo}/releases/${rel.id}`]);
    try {
      ghExec([
        'api',
        '-X',
        'DELETE',
        `repos/${repo}/git/refs/tags/${encodeURIComponent(rel.tag_name)}`,
      ]);
    } catch (err) {
      console.warn(`Note: tag delete for ${rel.tag_name} returned non-zero (${err.message}).`);
    }
  }
}

async function main() {
  const { subcommand, opts } = parseCliArgs(process.argv.slice(2));
  switch (subcommand) {
    case 'plan':
      await runPlan(opts);
      break;
    case 'create-draft':
      await runCreateDraft(opts);
      break;
    case 'upload-draft':
      await runUploadDraft(opts);
      break;
    case 'publish-draft':
      await runPublishDraft(opts);
      break;
    case 'sync-nightly-feed':
      await runSyncNightlyFeed(opts);
      break;
    case 'prune-nightlies':
      await runPruneNightlies(opts);
      break;
    default:
      throw new Error(
        `Unknown subcommand "${subcommand}". Expected one of: plan, create-draft, upload-draft, publish-draft, sync-nightly-feed, prune-nightlies`
      );
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`nightly-channel FAILED: ${err.message}`);
    process.exit(1);
  });
}

module.exports = {
  FEED_ASSET_NAME,
  FEED_TAG,
  FEED_TITLE,
  NIGHTLY_TAG_RE,
  REQUIRED_MANIFEST_PLATFORMS,
  canonicalJson,
  classifyDraftReleaseState,
  compareNightlyTuples,
  computeNightlyPlan,
  detectNewerNightlyFeedTarget,
  extractManifestReferencedTags,
  formatNightlyFeedBody,
  isNightlyFeedInSync,
  listPublishedNightlies,
  parseNightlyTag,
  selectNightliesToPrune,
  selectPreviousTag,
  snapshotExistingFeedManifest,
  validateNightlyManifest,
};
