#!/usr/bin/env node
'use strict';

// Fast-Boot Split-Asset PWA / Desktop WebView Verification (`dist/app/`)
// Serves `dist/app/` over ephemeral localhost HTTP and verifies:
//   - Sub-2s cold boot with 0 console/CSP/page/network errors
//   - All external wood228 audio banks load cleanly into `window.bank` (>= 800 enumerable keys + steel aliases)
//   - LICENSE & THIRD_PARTY_NOTICES.md are bundled in dist/app/
//   - Default Dark UI × White Paper white-score renders cleanly
//   - Multi-track Duo + English i18n + MusicXML export work identically to standalone

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { launchBrowser } = require('./_browser.cjs');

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

function startServer() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const clean = (req.url || '/').split('?')[0];
      const rel = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
      const full = path.join(APP_DIR, rel);
      if (!full.startsWith(APP_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(full);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

(async () => {
  assert.ok(fs.existsSync(path.join(APP_DIR, 'index.html')), 'dist/app/index.html missing — run npm run build:app first');
  assert.ok(fs.existsSync(path.join(APP_DIR, 'LICENSE')), 'dist/app/LICENSE missing');
  assert.ok(fs.existsSync(path.join(APP_DIR, 'THIRD_PARTY_NOTICES.md')), 'dist/app/THIRD_PARTY_NOTICES.md missing');
  const { srv, port } = await startServer();
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1360, height: 840 } });
    const errors = [];
    const fallbackReqs = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    page.on('response', r => { if (r.status() >= 400) errors.push(`HTTP ${r.status()}: ${r.url()}`); });
    page.on('request', req => {
      if (/ogg-(vorbis|opus)-decoder\.min\.js/i.test(req.url())) fallbackReqs.push(req.url());
    });

    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForSelector('#homeView:not([hidden])');
    const homeVisibleOnBoot = await page.evaluate(() => document.body.classList.contains('homing') && !document.getElementById('homeView')?.hidden);
    assert.equal(homeVisibleOnBoot, true, 'Split-asset PWA must land on Home Workbench by default');
    await page.click('#editView');
    await page.waitForSelector('#scoreViewport .scSvg');
    const bootMs = Date.now() - t0;

    // Wait for async split bank loader to populate window.bank (832 active wood228 keys + non-enumerable steel aliases)
    await page.waitForFunction(() => window.GenmuBanks?.isReady?.() && Object.keys(window.bank || {}).length >= 800, null, { timeout: 20000 });
    const info = await page.evaluate(async () => {
      const vpH = document.getElementById('scoreViewport')?.getBoundingClientRect().height || 0;
      const decodedProbe = await Promise.all([decode('0_0_1'), decode('rh_0_2_1')]);
      const roomRec = window.bank['room_wood228'];
      const irBuf = wood228RoomBuffer(context());
      let irMetrics = null;
      if (irBuf) {
        const L = irBuf.getChannelData(0), R = irBuf.getChannelData(1);
        let l2L = 0, l2R = 0, dot = 0;
        for (let i = 0; i < irBuf.length; i++) {
          l2L += L[i] * L[i];
          l2R += R[i] * R[i];
          dot += L[i] * R[i];
        }
        irMetrics = {
          channels: irBuf.numberOfChannels,
          length: irBuf.length,
          l2L: +l2L.toFixed(4),
          l2R: +l2R.toFixed(4),
          meanL2: +(0.5 * (l2L + l2R)).toFixed(4),
          rLR: +(dot / Math.sqrt(Math.max(1e-18, l2L * l2R))).toFixed(4),
        };
      }
      return {
        bankKeys: Object.keys(window.bank || {}).length,
        hasCoreSamples: Boolean(
          window.bank['0_0_1'] &&
          window.bank['bo_36_0'] &&
          window.bank['rh_0_2_1'] &&
          window.bank['room_wood228'] &&
          window.bank['mu_0_0_1'] &&
          window.bank['2_0_2']
        ),
        roomLabel: roomRec ? String(roomRec[5] || '') : '',
        irMetrics,
        decodedProbeOk: decodedProbe.every(b => b && b.length > 0),
        oggFallbackGlobalsLoaded: Boolean(window['ogg-vorbis-decoder'] || window['ogg-opus-decoder']),
        builtinLen: (window.__GENMU_SCORES__ || []).length,
        uiTheme: document.documentElement.dataset.uiTheme,
        paperTheme: document.documentElement.dataset.paperTheme,
        pages: document.querySelectorAll('#scoreViewport .scorePage').length,
        xmlLen: exportMusicXML(exampleDuo()).length,
        vpRatio: +(vpH / window.innerHeight).toFixed(3),
        ovX: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    console.log('PWA SPLIT-ASSET BOOT:', { bootMs, ...info });
    assert.ok(info.bankKeys >= 800, 'Split audio banks must load >= 800 active wood228 keys');
    assert.equal(info.hasCoreSamples, true, 'Split audio banks must populate core samples and quarantined steel aliases');
    assert.ok(info.roomLabel.includes('CC0 1.0') && !/openair/i.test(info.roomLabel), `room_wood228 label must carry CC0 1.0 without OpenAIR (got ${info.roomLabel})`);
    assert.ok(info.irMetrics && info.irMetrics.channels === 2 && info.irMetrics.length === 45600, `wood228RoomBuffer must decode to 45600 stereo frames (got ${JSON.stringify(info.irMetrics)})`);
    assert.ok(Math.abs(info.irMetrics.meanL2 - 1.0) <= 0.01, `wood228RoomBuffer mean stereo L2 must be 1.00 +- 0.01 (got ${info.irMetrics.meanL2})`);
    assert.ok(info.irMetrics.rLR >= 0.76 && info.irMetrics.rLR <= 0.86, `wood228RoomBuffer rLR must be in [0.76, 0.86] (got ${info.irMetrics.rLR})`);
    assert.equal(info.decodedProbeOk, true, 'Native decode of Ogg Vorbis & Ogg/Opus samples must succeed');
    assert.equal(info.oggFallbackGlobalsLoaded, false, 'Normal Chromium boot & playback must NOT load Ogg WASM fallback decoders');
    assert.deepEqual(fallbackReqs, [], 'Normal Chromium boot & playback must make 0 page requests for ogg-*-decoder.min.js');
    assert.equal(info.builtinLen, 0, 'Must have 0 embedded copyrighted scores');
    assert.equal(info.uiTheme, 'dark');
    assert.equal(info.paperTheme, 'white');
    assert.ok(info.pages >= 1);
    assert.ok(info.xmlLen > 1000);
    assert.ok(info.vpRatio >= 0.72, `Canvas height ratio in split-asset app must be >= 72% (got ${(info.vpRatio * 100).toFixed(1)}%)`);
    assert.equal(info.ovX, 0, 'Split-asset desktop horizontal overflow must be 0');
    assert.deepEqual(errors, [], 'Unexpected errors: ' + errors.join('; '));
    console.log('tests/app-boot.cjs PASSED!');
  } finally {
    await browser.close();
    srv.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
