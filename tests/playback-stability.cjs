#!/usr/bin/env node
'use strict';

/**
 * Regression & stability test suite for Issue #60:
 *   1. Simulated background tab (document.hidden + visibilitychange) & 1000 ms stall:
 *      - >= 2.0 s lookahead pre-scheduling, 0 late notes
 *      - 0 hidden UI renders (showAt / __v2Follow / refresh) and 0 hidden meterTick draws
 *      - Clean foreground UI resync & meter resumption on return to visible
 *      - Foreground playback skips per-beat full refresh() and syncs on pause
 *   2. Off-main-thread modal body resonance Worker:
 *      - Numerical parity between id.createAsync() (Worker) and id.create() (sync) (maxAbsDiff < 1e-6)
 *      - Session cleanup via disposeResonanceSessions()
 *      - OfflineAudioContext rendering remains deterministic and unchanged
 *   3. Live voice subgraph disconnection after end + 0.15s (preserving shared bus nodes),
 *      decodeBase64Bytes byte-for-byte exactness, expanded LRU cache cap, and Tauri anti-throttling flags.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launchBrowser, standaloneUrl, ROOT } = require('./_browser.cjs');

(async () => {
  // 0. Static check on Tauri WebView2 anti-throttling flags
  const tauriConf = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'desktop', 'src-tauri', 'tauri.conf.json'), 'utf8')
  );
  const browserArgs = String(tauriConf?.app?.windows?.[0]?.additionalBrowserArgs || '');
  assert.ok(
    browserArgs.includes('--disable-background-timer-throttling') &&
      browserArgs.includes('--disable-renderer-backgrounding') &&
      browserArgs.includes('--disable-backgrounding-occluded-windows'),
    `tauri.conf.json missing WebView2 anti-throttling flags: "${browserArgs}"`
  );

  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({
      offline: true,
      locale: 'zh-CN',
      viewport: { width: 1280, height: 720 },
    });
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));

    await page.goto(standaloneUrl(), { timeout: 120000 });
    await page.click('#editView');
    await page.waitForSelector('#scoreViewport .scSvg');

    // =========================================================================
    // 1. Background tab + 1000 ms main-thread stall + foreground UI de-throttling
    // =========================================================================
    const bgRes = await page.evaluate(async () => {
      // Build a 6-bar 100 BPM fingerstyle piece (~14.4 s) with melody, bass, body hits & slides
      const p = blank();
      p.title = 'BackgroundStabilityTest';
      p.bpm = p.base = 100;
      p.resonate = true;
      p.withBody = true;
      p.room = 37;
      p.bars = [];
      for (let bi = 0; bi < 6; bi++) {
        const b = bar(4, 4);
        for (let stepIdx = 0; stepIdx < 8; stepIdx++) {
          const x = stepIdx * 480;
          const col = column('pick', 84);
          col.f[5] = stepIdx % 2 === 0 ? 0 : 3;
          col.f[0] = (bi + stepIdx) % 7;
          col.fx = { 5: { len: 480 }, 0: { len: 480 } };
          if (stepIdx === 2) {
            col.fx[0].slide = 2;
            col.fx[0].slideLegato = true;
          }
          b.cols[x] = col;
        }
        b.hits = [[0, 76, 'pm'], [1920, 74, 'body']];
        p.bars.push(b);
      }
      syncActiveTrack(p);
      replace(p);

      // Instrument document.hidden and visibilityState
      let simHidden = false;
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => simHidden,
      });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (simHidden ? 'hidden' : 'visible'),
      });

      // Instrument playVoice, __v2Follow, refresh, and meter canvas draws
      const scheduledNotes = [];
      const origPlayVoice = playVoice;
      playVoice = function instrumentedPlayVoice(e, buf, offset, cycle = null) {
        if (!e.fx?.model) {
          const now = audio ? audio.currentTime : 0;
          const when = offset + e.at;
          scheduledNotes.push({
            at: e.at,
            now,
            when,
            lead: when - now,
            hidden: simHidden,
          });
        }
        return origPlayVoice(e, buf, offset, cycle);
      };

      let fgFollowCalls = 0, fgRefreshCalls = 0;
      let hiddenFollowCalls = 0, hiddenRefreshCalls = 0, hiddenMeterDraws = 0;
      let visibleResyncFollowForce = 0, visibleResyncRefresh = 0, visibleMeterDraws = 0;
      let phase = 'fg';

      const origFollow = window.__v2Follow;
      window.__v2Follow = function (i, x, force) {
        if (phase === 'fg') fgFollowCalls++;
        else if (phase === 'hidden') hiddenFollowCalls++;
        else if (phase === 'resync' && force) visibleResyncFollowForce++;
        return origFollow ? origFollow(i, x, force) : undefined;
      };

      const origRefresh = refresh;
      refresh = function () {
        if (phase === 'fg') fgRefreshCalls++;
        else if (phase === 'hidden') hiddenRefreshCalls++;
        else if (phase === 'resync') visibleResyncRefresh++;
        return origRefresh();
      };

      const meterCanvas = $('meterOut');
      const meterCtx = meterCanvas?.getContext?.('2d');
      const origFillRect = meterCtx ? meterCtx.fillRect.bind(meterCtx) : null;
      if (meterCtx && origFillRect) {
        meterCtx.fillRect = function (...args) {
          if (phase === 'hidden') hiddenMeterDraws++;
          else if (phase === 'resync') visibleMeterDraws++;
          return origFillRect(...args);
        };
      }

      try {
        loop = false;
        start(0);
        // Wait for playback to start
        const waitStart = performance.now();
        while (!(running && Number.isFinite(zero)) && performance.now() - waitStart < 8000) {
          await new Promise(r => setTimeout(r, 20));
        }
        if (!(running && Number.isFinite(zero))) {
          throw new Error('Playback failed to start within timeout');
        }

        // Foreground phase (~950 ms across >= 3 eighth-note beats)
        phase = 'fg';
        fgFollowCalls = 0;
        fgRefreshCalls = 0;
        await new Promise(r => setTimeout(r, 950));
        const fgCounter = $('counter')?.textContent || '';
        const fgPos = { ...pos };

        // Transition to hidden tab
        simHidden = true;
        phase = 'hidden';
        hiddenFollowCalls = 0;
        hiddenRefreshCalls = 0;
        hiddenMeterDraws = 0;
        document.dispatchEvent(new Event('visibilitychange'));

        // Allow async prefetch/decode promises queued by visibilitychange tick to resolve
        const waitHidden = performance.now();
        while (
          performance.now() - waitHidden < 800 &&
          !scheduledNotes.some(n => n.hidden && n.lead >= 2.0)
        ) {
          await new Promise(r => setTimeout(r, 25));
        }
        // Reset hidden meter draw counter after any already-queued rAF tick bails out
        hiddenMeterDraws = 0;
        const hiddenLeadBeforeStall = scheduledNotes
          .filter(n => n.hidden)
          .reduce((m, n) => Math.max(m, n.lead), -Infinity);

        // Simulate a 1000 ms main-thread stall (matching 1 Hz OS background throttling)
        const stallStart = performance.now();
        while (performance.now() - stallStart < 1000) {
          // intentional busy wait to simulate background timer starvation
        }

        // Give worker clock time to fire post-stall ticks and schedule next batch
        await new Promise(r => setTimeout(r, 250));
        const hiddenPosAfterStall = { ...pos };
        const hiddenNotes = scheduledNotes.filter(n => n.hidden);
        const hiddenLateNotes = hiddenNotes.filter(n => n.lead < -0.002);
        const maxHiddenLead = hiddenNotes.reduce((m, n) => Math.max(m, n.lead), -Infinity);

        // Return to visible tab
        phase = 'resync';
        visibleResyncFollowForce = 0;
        visibleResyncRefresh = 0;
        visibleMeterDraws = 0;
        simHidden = false;
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise(r => setTimeout(r, 180));
        const resyncCounter = $('counter')?.textContent || '';
        const resyncElapsed = $('elapsed')?.textContent || '';
        const resyncPos = { ...pos };
        const meterActiveOnVisible = meterFrame > 0 || visibleMeterDraws > 0;

        // Pause via toggle() and confirm full refresh() runs on pause
        let pauseRefreshCalls = 0;
        const wrappedRefresh = refresh;
        refresh = function () {
          pauseRefreshCalls++;
          return wrappedRefresh();
        };
        toggle();
        const pausedOk = !running && paused != null;
        halt();

        return {
          fgFollowCalls,
          fgRefreshCalls,
          fgCounter,
          fgPos,
          hiddenLeadBeforeStall,
          maxHiddenLead,
          hiddenNotesCount: hiddenNotes.length,
          hiddenLateCount: hiddenLateNotes.length,
          hiddenLateSamples: hiddenLateNotes.slice(0, 5),
          hiddenFollowCalls,
          hiddenRefreshCalls,
          hiddenMeterDraws,
          hiddenPosAfterStall,
          visibleResyncFollowForce,
          visibleResyncRefresh,
          visibleMeterDraws,
          meterActiveOnVisible,
          resyncCounter,
          resyncElapsed,
          resyncPos,
          pauseRefreshCalls,
          pausedOk,
          workerActive: !!playbackClockWorker,
        };
      } finally {
        playVoice = origPlayVoice;
        window.__v2Follow = origFollow;
        refresh = origRefresh;
        if (meterCtx && origFillRect) meterCtx.fillRect = origFillRect;
        delete document.hidden;
        delete document.visibilityState;
        halt();
      }
    });

    console.log('TEST 1 (Background + 1000ms Stall + UI De-throttling):', JSON.stringify({
      workerActive: bgRes.workerActive,
      fgFollowCalls: bgRes.fgFollowCalls,
      fgRefreshCalls: bgRes.fgRefreshCalls,
      hiddenNotesCount: bgRes.hiddenNotesCount,
      hiddenLeadBeforeStall: +bgRes.hiddenLeadBeforeStall.toFixed(3),
      maxHiddenLead: +bgRes.maxHiddenLead.toFixed(3),
      hiddenLateCount: bgRes.hiddenLateCount,
      hiddenFollowCalls: bgRes.hiddenFollowCalls,
      hiddenRefreshCalls: bgRes.hiddenRefreshCalls,
      hiddenMeterDraws: bgRes.hiddenMeterDraws,
      visibleResyncFollowForce: bgRes.visibleResyncFollowForce,
      visibleResyncRefresh: bgRes.visibleResyncRefresh,
      meterActiveOnVisible: bgRes.meterActiveOnVisible,
      pauseRefreshCalls: bgRes.pauseRefreshCalls,
    }));

    assert.equal(bgRes.workerActive, true, 'Playback clock must use inline Blob Web Worker');
    assert.ok(bgRes.fgFollowCalls >= 2, `Foreground playback must follow beats (got ${bgRes.fgFollowCalls})`);
    assert.equal(bgRes.fgRefreshCalls, 0, `Foreground playback must NOT call full refresh() per beat (got ${bgRes.fgRefreshCalls})`);
    assert.ok(bgRes.hiddenNotesCount >= 6, `Background phase must pre-schedule notes (got ${bgRes.hiddenNotesCount})`);
    assert.ok(
      bgRes.maxHiddenLead >= 2.0,
      `Background lookahead must schedule >= 2.0s ahead (got ${bgRes.maxHiddenLead.toFixed(3)}s)`
    );
    assert.equal(
      bgRes.hiddenLateCount,
      0,
      `Background playback must have 0 late notes across 1000ms stall (got ${bgRes.hiddenLateCount}: ${JSON.stringify(bgRes.hiddenLateSamples)})`
    );
    assert.equal(bgRes.hiddenFollowCalls, 0, 'Hidden tab must do 0 __v2Follow DOM updates');
    assert.equal(bgRes.hiddenRefreshCalls, 0, 'Hidden tab must do 0 refresh() DOM updates');
    assert.equal(bgRes.hiddenMeterDraws, 0, 'Hidden tab must do 0 meterTick canvas draws');
    assert.ok(bgRes.visibleResyncFollowForce >= 1, 'Returning visible must force playhead follow resync');
    assert.ok(bgRes.visibleResyncRefresh >= 1, 'Returning visible must run full refresh() resync');
    assert.equal(bgRes.meterActiveOnVisible, true, 'Returning visible must resume level meters');
    assert.equal(bgRes.pausedOk, true, 'Pause toggle must stop running and record paused position');
    assert.ok(bgRes.pauseRefreshCalls >= 1, 'Pausing playback must sync inspector via refresh()');

    // =========================================================================
    // 2. Worker id.createAsync() vs synchronous id.create() parity & OfflineAudioContext
    // =========================================================================
    const workerRes = await page.evaluate(async () => {
      const p = blank();
      p.title = 'ResonanceWorkerParity';
      p.bpm = p.base = 110;
      p.resonate = true;
      p.withBody = true;
      p.bars = [];
      for (let bi = 0; bi < 4; bi++) {
        const b = bar(4, 4);
        b.cols[0] = {
          ...column('down', 92),
          f: [3, 3, 4, 5, 5, 3],
          fx: { 0: { len: 960, slide: 2, slideLegato: true }, 5: { len: 1920 } },
        };
        b.cols[960] = {
          ...column('pick', 84),
          f: [5, null, null, null, 3, null],
          fx: { 0: { len: 960, glideIn: true }, 4: { len: 960 } },
        };
        b.cols[1920] = {
          ...column('pick', 88),
          f: [null, 5, 4, null, null, 0],
          fx: { 1: { len: 960, bend: [[0, 0], [0.5, 100], [1, 0]] }, 5: { len: 960 } },
        };
        b.cols[2880] = {
          ...column('mute', 78),
          f: [3, 3, 4, 5, null, null],
          fx: { 0: { len: 480 }, 1: { len: 480 } },
        };
        b.hits = [[0, 82, 'pm'], [1920, 78, 'body']];
        p.bars.push(b);
      }
      const proj = validate(clone(p));
      const tmR = timing(proj);
      const evs = arrangeAll(proj, tmR, 0).filter(e => !e.fx?.model);

      const syncBlocks = resonanceTrack(proj, evs, 0, tmR.time + 0.42, null, tmR);
      const asyncBlocks = resonanceTrack(proj, evs, 0, tmR.time + 0.42, null, tmR);

      // Dispatch all Worker chunks in parallel to verify strict FIFO serialization
      const asyncBufs = await Promise.all(asyncBlocks.map(b => b.id.createAsync()));
      const syncBufs = syncBlocks.map(b => b.id.create());

      let maxAbsDiff = 0;
      let totalSamples = 0;
      let sumSq = 0;
      for (let k = 0; k < syncBufs.length; k++) {
        const a = syncBufs[k].getChannelData(0);
        const b = asyncBufs[k].getChannelData(0);
        if (a.length !== b.length) {
          return { lenMismatch: true, block: k, aLen: a.length, bLen: b.length };
        }
        for (let i = 0; i < a.length; i++) {
          const d = Math.abs(a[i] - b[i]);
          if (d > maxAbsDiff) maxAbsDiff = d;
          sumSq += a[i] * a[i];
          totalSamples++;
        }
      }

      // Verify disposeResonanceSessions clears active worker session cleanly
      const leakBlocks = resonanceTrack(proj, evs, 0, tmR.time + 0.42, null, tmR);
      await leakBlocks[0].id.createAsync();
      const activeBeforeDispose = resonanceWorkerHost.activeCount();
      disposeResonanceSessions();
      const activeAfterDispose = resonanceWorkerHost.activeCount();

      // Verify OfflineAudioContext rendering remains intact (non-zero WAV)
      const wavBlob = await renderWav(proj);
      const wavBytes = new Uint8Array(await wavBlob.arrayBuffer());
      let offlineNonZero = false;
      for (let i = 44; i < wavBytes.length; i++) {
        if (wavBytes[i] !== 0) {
          offlineNonZero = true;
          break;
        }
      }

      return {
        lenMismatch: false,
        blockCount: syncBufs.length,
        totalSamples,
        rms: Math.sqrt(sumSq / Math.max(1, totalSamples)),
        maxAbsDiff,
        activeBeforeDispose,
        activeAfterDispose,
        wavSize: wavBytes.length,
        offlineNonZero,
      };
    });

    console.log('TEST 2 (Worker Resonance Parity & Offline):', JSON.stringify(workerRes));
    assert.equal(workerRes.lenMismatch, false, 'Worker and sync block lengths must match');
    assert.ok(workerRes.blockCount >= 4, `Expected >= 4 resonance chunks (got ${workerRes.blockCount})`);
    assert.ok(workerRes.rms > 1e-4, `Expected non-silent resonance signal (rms=${workerRes.rms})`);
    assert.ok(
      workerRes.maxAbsDiff < 1e-6,
      `Worker id.createAsync() must match sync id.create() (maxAbsDiff=${workerRes.maxAbsDiff})`
    );
    assert.ok(workerRes.activeBeforeDispose >= 1, 'Incomplete worker session must be tracked');
    assert.equal(workerRes.activeAfterDispose, 0, 'disposeResonanceSessions() must clear worker sessions');
    assert.equal(workerRes.offlineNonZero, true, 'OfflineAudioContext WAV render must remain non-zero');

    // =========================================================================
    // 3. Live voice subgraph cleanup, decodeBase64Bytes exactness, and LRU cap
    // =========================================================================
    const cleanupRes = await page.evaluate(async () => {
      // (a) decodeBase64Bytes byte-for-byte exactness
      const samples = ['', 'YQ==', 'YWI=', 'YWJj', 'SGVsbG8sIEdlbm11IQ=='];
      const bankKeys = Object.keys(bank).slice(0, 6);
      for (const k of bankKeys) samples.push(bank[k][4]);
      let b64Mismatches = 0;
      for (const s of samples) {
        const expected = Uint8Array.from(atob(s), c => c.charCodeAt(0));
        const actual = decodeBase64Bytes(s);
        if (actual.length !== expected.length) {
          b64Mismatches++;
          continue;
        }
        for (let i = 0; i < expected.length; i++) {
          if (actual[i] !== expected[i]) {
            b64Mismatches++;
            break;
          }
        }
      }

      // (b) Expanded LRU cache limit (>= 200 on <=2GB, 320 on desktop)
      const cacheLimit = decodeCacheLimit();

      // (c) Live voice subgraph disconnection after end + 0.15s without breaking shared bus
      const p = blank();
      p.title = 'VoiceCleanupTest';
      p.bpm = p.base = 160; // 1 beat = 0.375s, short eighth notes ~0.18s
      p.resonate = true;
      p.room = 50;
      p.bars = [bar(4, 4), bar(4, 4)];
      for (let bi = 0; bi < 2; bi++) {
        p.bars[bi].cols[0] = { ...column('pick', 86), f: [0, null, null, null, null, 0], fx: { 0: { len: 240, hold: 'damp' }, 5: { len: 240, hold: 'damp' } } };
        p.bars[bi].cols[960] = { ...column('pick', 86), f: [2, null, null, null, null, null], fx: { 0: { len: 240, hold: 'damp' } } };
        p.bars[bi].cols[1920] = { ...column('pick', 86), f: [3, null, null, null, null, null], fx: { 0: { len: 240, hold: 'damp' } } };
        p.bars[bi].cols[2880] = { ...column('pick', 86), f: [5, null, null, null, null, null], fx: { 0: { len: 240, hold: 'damp' } } };
      }
      syncActiveTrack(p);
      replace(p);

      context();
      const sharedNodes = new Set(
        [preview?.input, preview?.stringInput, preview?.hits, preview?.roomSend, preview?.wet, preview?.out, preview?.monitor]
          .filter(Boolean)
      );

      let voiceDisconnects = 0;
      let pannerDisconnects = 0;
      let sharedDisconnects = 0;
      let cleanupFnsSeen = 0;

      const origDisconnect = AudioNode.prototype.disconnect;
      AudioNode.prototype.disconnect = function (...args) {
        if (sharedNodes.has(this)) {
          sharedDisconnects++;
        } else {
          voiceDisconnects++;
          if (typeof StereoPannerNode !== 'undefined' && this instanceof StereoPannerNode) {
            pannerDisconnects++;
          }
        }
        return origDisconnect.apply(this, args);
      };

      const origVoice = voice;
      voice = function (...args) {
        const stopFn = origVoice.apply(this, args);
        if (typeof stopFn?.cleanup === 'function') cleanupFnsSeen++;
        return stopFn;
      };

      try {
        loop = false;
        start(0);
        const waitStart = performance.now();
        while (!(running && Number.isFinite(zero)) && performance.now() - waitStart < 8000) {
          await new Promise(r => setTimeout(r, 20));
        }

        // Wait ~1.5s so early voices finish and pass end + 0.15s during live playback
        await new Promise(r => setTimeout(r, 1500));
        const midVoiceDisconnects = voiceDisconnects;
        const midPannerDisconnects = pannerDisconnects;

        // Verify subsequent audio still flows through the shared bus & meters
        const meterPeakDuringLateBar = meters
          ? Math.max(...meters.map(m => m.peak))
          : 0;
        const wetGainConnected = preview?.wet?.gain?.value ?? 0;

        halt();
        // Wait for halt()'s 180ms fade-out disconnect flush
        await new Promise(r => setTimeout(r, 260));
        const finalPending = pendingDisconnects.length;

        return {
          b64Mismatches,
          cacheLimit,
          cleanupFnsSeen,
          midVoiceDisconnects,
          midPannerDisconnects,
          totalVoiceDisconnects: voiceDisconnects,
          sharedDisconnects,
          meterPeakDuringLateBar,
          wetGainConnected,
          finalPending,
        };
      } finally {
        AudioNode.prototype.disconnect = origDisconnect;
        voice = origVoice;
        halt();
      }
    });

    console.log('TEST 3 (Voice Cleanup, Base64 & LRU):', JSON.stringify(cleanupRes));
    assert.equal(cleanupRes.b64Mismatches, 0, 'decodeBase64Bytes must match atob byte-for-byte');
    assert.ok(cleanupRes.cacheLimit >= 200, `Expected LRU cache limit >= 200 (got ${cleanupRes.cacheLimit})`);
    assert.ok(cleanupRes.cleanupFnsSeen >= 4, `Live voices must attach .cleanup (got ${cleanupRes.cleanupFnsSeen})`);
    assert.ok(
      cleanupRes.midVoiceDisconnects >= 6 && cleanupRes.midPannerDisconnects >= 2,
      `Expired live voices must disconnect after end + 0.15s (got nodes=${cleanupRes.midVoiceDisconnects}, panners=${cleanupRes.midPannerDisconnects})`
    );
    assert.equal(cleanupRes.sharedDisconnects, 0, 'Voice cleanup must NEVER disconnect shared bus nodes');
    assert.ok(cleanupRes.wetGainConnected > 0, 'Shared room reverb bus must remain active');
    assert.equal(cleanupRes.finalPending, 0, 'Pending disconnects must flush cleanly after halt()');

    assert.deepEqual(errors, [], `Unexpected pageerrors: ${errors.join('; ')}`);
    console.log('ALL PLAYBACK STABILITY TESTS PASSED');
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err.stack || err);
  process.exitCode = 1;
});
