#!/usr/bin/env node
'use strict';

// Automated E2E verification for Apple WebKit Ogg Vorbis & Ogg/Opus WASM fallback decoding:
//   1. Split-asset app (`dist/app/` over HTTP with CSP):
//      - 0 page HTTP requests for `ogg-*-decoder.min.js` on normal Chromium boot & native decoding
//      - `dist/app/index.html` contains no `<script>` tags for `ogg-*-decoder.min.js`
//      - `dist/app/sw.js` precaches both decoder bundles for offline iOS/iPadOS PWAs
//      - Forced fallback (`window.__GENMU_FORCE_OGG_FALLBACK__ = true`) lazy-loads each codec
//        script once on demand under strict CSP and decodes concurrent `Promise.all(...)` across
//        `steel` (Vorbis), `bass` (Vorbis), `hammer` (Vorbis), `microphone-and-mutes` (Vorbis),
//        and `wood228-harmonics` (Opus) matching native `decodeAudioData` (< 0.1 dB RMS delta,
//        > 0.995 waveform correlation, matching sampleRate & sample length)
//      - Simulated WebKit destructive `decodeAudioData` rejection (detaching the passed ArrayBuffer
//        before rejecting) still falls back cleanly for both Ogg Vorbis and Ogg/Opus
//   2. Standalone single-file HTML (`dist/genmu-standalone.html` over `file://`):
//      - 100% offline forced WASM fallback across all 5 sample banks with 0 network requests
//      - Waveform parity (< 0.1 dB RMS delta, > 0.995 correlation) against native `decodeAudioData`

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');

const APP_DIR = path.resolve(__dirname, '../dist/app');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const TEST_SAMPLES = [
  { id: '0_0_1', bank: 'steel', codec: 'vorbis' },
  { id: 'bo_36_0', bank: 'bass', codec: 'vorbis' },
  { id: 'mh_1', bank: 'hammer', codec: 'vorbis' },
  { id: 'mu_0_0_1', bank: 'microphone-and-mutes', codec: 'vorbis' },
  { id: 'rh_0_2_1', bank: 'wood228-harmonics', codec: 'opus' },
];
const CONCURRENT_IDS = [
  '0_0_1', '1_0_1', '2_0_1', 'bo_36_0', 'bo_38_0',
  'mh_1', 'mh_2', 'mu_0_0_1', 'mu_1_0_1', 'rh_0_2_1', 'rh_1_2_1',
];

function startAppServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const clean = (req.url || '/').split('?')[0];
      const rel = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
      const full = path.join(APP_DIR, rel);
      if (!full.startsWith(APP_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(full);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

async function runParityCheckInPage(page, label) {
  return page.evaluate(async ({ samples, concurrentIds }) => {
    function compareBuffers(aBuf, bBuf) {
      const a = aBuf.getChannelData(0);
      const b = bBuf.getChannelData(0);
      const len = Math.min(a.length, b.length);
      let sa = 0, sb = 0;
      for (let i = 0; i < len; i++) {
        sa += a[i] * a[i];
        sb += b[i] * b[i];
      }
      const rmsA = Math.sqrt(sa / Math.max(1, len));
      const rmsB = Math.sqrt(sb / Math.max(1, len));
      const rmsDbDiff = Math.abs(20 * Math.log10((rmsB + 1e-12) / (rmsA + 1e-12)));

      // Check direct correlation and small lag window (+/- 8 samples) in case of resampler group delay
      let bestCorr = -2;
      let bestLag = 0;
      for (let lag = -8; lag <= 8; lag++) {
        let xy = 0, xx = 0, yy = 0;
        const start = Math.max(0, -lag);
        const end = Math.min(a.length, b.length - lag);
        for (let i = start; i < end; i++) {
          const av = a[i];
          const bv = b[i + lag];
          xy += av * bv;
          xx += av * av;
          yy += bv * bv;
        }
        const corr = xy / Math.sqrt(xx * yy + 1e-18);
        if (corr > bestCorr) {
          bestCorr = corr;
          bestLag = lag;
        }
      }
      return {
        nativeLen: a.length,
        wasmLen: b.length,
        lenDiff: Math.abs(a.length - b.length),
        nativeRate: aBuf.sampleRate,
        wasmRate: bBuf.sampleRate,
        rmsA: +rmsA.toFixed(6),
        rmsB: +rmsB.toFixed(6),
        rmsDbDiff: +rmsDbDiff.toFixed(4),
        corr: +bestCorr.toFixed(6),
        bestLag,
      };
    }

    // 1. Native decodeAudioData baseline
    window.__GENMU_FORCE_OGG_FALLBACK__ = false;
    cache.clear();
    const nativeBuffers = {};
    for (const s of samples) {
      nativeBuffers[s.id] = await decode(s.id);
    }

    // 2. Forced WASM fallback under concurrent Promise.all across all banks
    window.__GENMU_FORCE_OGG_FALLBACK__ = true;
    cache.clear();
    const wasmResults = await Promise.all(concurrentIds.map((id) => decode(id)));
    const wasmById = {};
    concurrentIds.forEach((id, idx) => { wasmById[id] = wasmResults[idx]; });

    const metrics = {};
    for (const s of samples) {
      metrics[s.id] = compareBuffers(nativeBuffers[s.id], wasmById[s.id]);
    }
    const extraLengths = {};
    for (const id of concurrentIds) {
      extraLengths[id] = { len: wasmById[id].length, sr: wasmById[id].sampleRate };
    }

    window.__GENMU_FORCE_OGG_FALLBACK__ = false;
    return { metrics, extraLengths, ctxRate: context().sampleRate };
  }, { samples: TEST_SAMPLES, concurrentIds: CONCURRENT_IDS, label });
}

function assertParityMetrics(label, result) {
  for (const s of TEST_SAMPLES) {
    const m = result.metrics[s.id];
    assert.ok(m, `${label}: missing metrics for ${s.id}`);
    assert.equal(m.wasmRate, m.nativeRate, `${label} ${s.id}: sampleRate mismatch (${m.wasmRate} vs ${m.nativeRate})`);
    const maxLenDiff = s.id === '0_0_1' || s.id === 'bo_36_0' || s.id === 'rh_0_2_1' ? 4 : 256;
    assert.ok(
      m.lenDiff <= maxLenDiff,
      `${label} ${s.id}: sample length mismatch (native=${m.nativeLen}, wasm=${m.wasmLen}, diff=${m.lenDiff})`
    );
    assert.ok(
      m.rmsDbDiff < 0.1,
      `${label} ${s.id}: RMS delta too large (${m.rmsDbDiff} dB >= 0.1 dB)`
    );
    assert.ok(
      m.corr > 0.995,
      `${label} ${s.id}: waveform correlation too low (${m.corr} <= 0.995, lag=${m.bestLag})`
    );
  }
  for (const id of CONCURRENT_IDS) {
    const info = result.extraLengths[id];
    assert.ok(info && info.len > 1000 && info.sr === result.ctxRate, `${label}: concurrent decode ${id} invalid`);
  }
}

(async () => {
  // Static verification of dist/app/ packaging
  assert.ok(fs.existsSync(path.join(APP_DIR, 'index.html')), 'dist/app/index.html missing — run npm run build:app first');
  assert.ok(fs.existsSync(path.join(APP_DIR, 'assets', 'ogg-vorbis-decoder.min.js')), 'ogg-vorbis-decoder.min.js missing');
  assert.ok(fs.existsSync(path.join(APP_DIR, 'assets', 'ogg-opus-decoder.min.js')), 'ogg-opus-decoder.min.js missing');
  const indexHtml = fs.readFileSync(path.join(APP_DIR, 'index.html'), 'utf8');
  assert.ok(!/ogg-(vorbis|opus)-decoder/i.test(indexHtml), 'dist/app/index.html must NOT load Ogg fallback decoders eagerly');
  const swJs = fs.readFileSync(path.join(APP_DIR, 'sw.js'), 'utf8');
  assert.ok(swJs.includes('./assets/ogg-vorbis-decoder.min.js'), 'dist/app/sw.js must precache ogg-vorbis-decoder.min.js');
  assert.ok(swJs.includes('./assets/ogg-opus-decoder.min.js'), 'dist/app/sw.js must precache ogg-opus-decoder.min.js');

  const { srv, port } = await startAppServer();
  const browser = await launchBrowser();
  try {
    // ---- Part 1: Split-asset app (`dist/app/`) ----
    const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errors = [];
    const oggRequests = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()}: ${r.url()}`); });
    page.on('request', (req) => {
      if (/ogg-(vorbis|opus)-decoder\.min\.js/i.test(req.url())) {
        oggRequests.push(req.url());
      }
    });

    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForFunction(() => window.GenmuBanks?.isReady?.() && Object.keys(window.bank || {}).length >= 800, null, { timeout: 20000 });

    // Normal native decoding of all 5 banks must trigger 0 fallback script fetches
    const nativeOnlyCheck = await page.evaluate(async (ids) => {
      window.__GENMU_FORCE_OGG_FALLBACK__ = false;
      const bufs = await Promise.all(ids.map((id) => decode(id)));
      return {
        decodedCount: bufs.filter((b) => b && b.length > 0).length,
        vorbisGlobalLoaded: Boolean(window['ogg-vorbis-decoder']),
        opusGlobalLoaded: Boolean(window['ogg-opus-decoder']),
      };
    }, TEST_SAMPLES.map((s) => s.id));
    assert.equal(nativeOnlyCheck.decodedCount, TEST_SAMPLES.length, 'Native decode must succeed for all 5 banks');
    assert.equal(nativeOnlyCheck.vorbisGlobalLoaded, false, 'Ogg Vorbis WASM global must NOT load on native-Ogg browsers');
    assert.equal(nativeOnlyCheck.opusGlobalLoaded, false, 'Ogg/Opus WASM global must NOT load on native-Ogg browsers');
    assert.deepEqual(oggRequests, [], `Expected 0 fallback script requests during native playback, got: ${oggRequests.join(', ')}`);

    // Now force WASM fallback and verify lazy load + parity across all 5 banks + concurrency
    const appParity = await runParityCheckInPage(page, 'dist/app');
    console.log('dist/app WASM PARITY:', appParity.metrics);
    assertParityMetrics('dist/app', appParity);

    assert.equal(
      oggRequests.filter((u) => u.includes('ogg-vorbis-decoder.min.js')).length,
      1,
      'ogg-vorbis-decoder.min.js must be lazy-loaded exactly once'
    );
    assert.equal(
      oggRequests.filter((u) => u.includes('ogg-opus-decoder.min.js')).length,
      1,
      'ogg-opus-decoder.min.js must be lazy-loaded exactly once'
    );

    // Simulate Apple WebKit rejecting decodeAudioData AND detaching the passed ArrayBuffer
    const detachedFallbackCheck = await page.evaluate(async () => {
      window.__GENMU_FORCE_OGG_FALLBACK__ = false;
      delete oggNativeUnsupported.vorbis;
      delete oggNativeUnsupported.opus;
      cache.clear();
      const orig = AudioContext.prototype.decodeAudioData;
      let detachAttempts = 0;
      AudioContext.prototype.decodeAudioData = function (ab) {
        detachAttempts++;
        // Detach the passed ArrayBuffer just like WebKit can before rejecting
        try { structuredClone(ab, { transfer: [ab] }); } catch {}
        return Promise.reject(new DOMException('Unable to decode audio data', 'EncodingError'));
      };
      try {
        const [v1, o1] = await Promise.all([decode('0_0_1'), decode('rh_0_2_1')]);
        // Second round should hit oggNativeUnsupported memoization without calling decodeAudioData again
        cache.clear();
        const beforeSecond = detachAttempts;
        const [v2, o2] = await Promise.all([decode('bo_36_0'), decode('rh_1_2_1')]);
        return {
          detachAttempts,
          secondRoundNativeCalls: detachAttempts - beforeSecond,
          v1Len: v1.length,
          o1Len: o1.length,
          v2Len: v2.length,
          o2Len: o2.length,
          memoVorbis: Boolean(oggNativeUnsupported.vorbis),
          memoOpus: Boolean(oggNativeUnsupported.opus),
        };
      } finally {
        AudioContext.prototype.decodeAudioData = orig;
        delete oggNativeUnsupported.vorbis;
        delete oggNativeUnsupported.opus;
      }
    });
    assert.ok(detachedFallbackCheck.v1Len > 100000 && detachedFallbackCheck.o1Len > 50000, 'Detached-buffer fallback decode failed');
    assert.ok(detachedFallbackCheck.v2Len > 100000 && detachedFallbackCheck.o2Len > 50000, 'Second-round memoized fallback decode failed');
    assert.equal(detachedFallbackCheck.memoVorbis, true, 'Vorbis native-unsupported memoization should activate');
    assert.equal(detachedFallbackCheck.memoOpus, true, 'Opus native-unsupported memoization should activate');
    assert.equal(detachedFallbackCheck.secondRoundNativeCalls, 0, 'Memoized unsupported codecs should skip wasted native decodeAudioData calls');
    assert.deepEqual(errors, [], 'Unexpected errors in dist/app/: ' + errors.join('; '));
    await ctx.close();

    // ---- Part 2: Standalone single-file HTML (`dist/genmu-standalone.html` over `file://`) ----
    const sPage = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 800 } });
    const sErrors = [];
    const sNetReqs = [];
    sPage.on('pageerror', (e) => sErrors.push('pageerror: ' + e.message));
    sPage.on('console', (m) => { if (m.type() === 'error') sErrors.push('console: ' + m.text()); });
    sPage.on('request', (req) => {
      if (/^https?:/i.test(req.url())) sNetReqs.push(req.url());
    });

    await sPage.goto(standaloneUrl(), { waitUntil: 'load', timeout: 30000 });
    await sPage.waitForFunction(() => typeof decode === 'function' && Object.keys(bank || {}).length >= 800, null, { timeout: 15000 });

    const standaloneParity = await runParityCheckInPage(sPage, 'dist/genmu-standalone.html');
    console.log('dist/genmu-standalone.html WASM PARITY:', standaloneParity.metrics);
    assertParityMetrics('dist/genmu-standalone.html', standaloneParity);
    assert.deepEqual(sNetReqs, [], 'Standalone file:// HTML must make 0 HTTP requests: ' + sNetReqs.join(', '));
    assert.deepEqual(sErrors, [], 'Unexpected errors in standalone HTML: ' + sErrors.join('; '));
    await sPage.close();

    console.log('tests/ogg-wasm-fallback.cjs PASSED!');
  } finally {
    await browser.close();
    srv.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
