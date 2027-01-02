'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');
const { createBlankScore } = require('../packages/ai/runtime.js');
const { createRenderer } = require('../packages/ai/render-offline.js');

function rms(arr, i0 = 0, i1 = arr.length) {
  let s = 0;
  const n = Math.max(1, i1 - i0);
  for (let i = i0; i < i1; i++) s += arr[i] * arr[i];
  return Math.sqrt(s / n);
}

function hpRms(arr, sr, i0, i1, cutHz) {
  const w0 = (2 * Math.PI * cutHz) / sr;
  const c = Math.cos(w0), s = Math.sin(w0), alpha = s / Math.SQRT2;
  const a0 = 1 + alpha;
  const b0 = ((1 + c) / 2) / a0, b1 = (-(1 + c)) / a0, b2 = ((1 + c) / 2) / a0;
  const a1 = (-2 * c) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, sum = 0;
  for (let i = i0; i < i1; i++) {
    const x = arr[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    sum += y * y;
  }
  return Math.sqrt(sum / Math.max(1, i1 - i0));
}

function toDbfs(v) {
  return 20 * Math.log10(Math.max(1e-9, v));
}

function estimateHz(mono, sr, t0, t1, minHz, maxHz) {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(mono.length, Math.floor(t1 * sr));
  const n = i1 - i0;
  if (n < 64) return 0;
  const minLag = Math.max(2, Math.floor(sr / maxHz));
  const maxLag = Math.min(n - 2, Math.ceil(sr / minHz));
  let bestLag = minLag;
  let bestCorr = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n - lag; i += 2) {
      const a = mono[i0 + i];
      const b = mono[i0 + i + lag];
      num += a * b;
      da += a * a;
      db += b * b;
    }
    const c = num / Math.sqrt(da * db + 1e-16);
    if (c > bestCorr) {
      bestCorr = c;
      bestLag = lag;
    }
  }
  return sr / bestLag;
}

function dftMagAt(mono, sr, t0, t1, targetHz) {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(mono.length, Math.floor(t1 * sr));
  const n = Math.max(1, i1 - i0);
  const w = (2 * Math.PI * targetHz) / sr;
  let re = 0, im = 0;
  for (let i = 0; i < n; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, n - 1));
    const x = mono[i0 + i] * win;
    re += x * Math.cos(w * i);
    im -= x * Math.sin(w * i);
  }
  return Math.sqrt(re * re + im * im) / n;
}

function mkBase(title, opts = {}) {
  const p = createBlankScore({ title, ...opts });
  p.room = 0;
  p.buzz = 0;
  p.human = 0;
  p.resonate = true;
  p.withBody = !!opts.withBody;
  p.tracks[0].withBody = !!opts.withBody;
  return p;
}

(async () => {
  const browser = await launchBrowser();
  const pageErrors = [];
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 720 } });
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(standaloneUrl(), { waitUntil: 'load' });

    async function renderRaw(proj, tailSec = 0.5, resonanceOnly = false) {
      const res = await page.evaluate(async ({ rawProj, tail, resOnly }) => {
        const p = validate(clone(rawProj));
        const clock = timing(p);
        let evs = arrangeAll(p, clock, 0);
        if (resOnly) evs = evs.filter(e => e.fx && e.fx.model);
        const sr = 48000;
        const frames = Math.ceil((clock.time + tail) * sr);
        const octx = new OfflineAudioContext(2, frames, sr);
        const b = bus(octx, p);
        if (typeof phraseGain === 'function') phraseGain(p, clock, b, 0.02, 0);
        const bufs = await Promise.all(evs.map(eventAudio));
        for (let i = 0; i < evs.length; i++) voice(octx, b, evs[i], bufs[i], 0.02);
        const rendered = await octx.startRendering();
        const L = rendered.getChannelData(0);
        const R = rendered.getChannelData(1);
        const out = new Float32Array(frames * 2);
        for (let i = 0; i < frames; i++) {
          out[i * 2] = L[i];
          out[i * 2 + 1] = R[i];
        }
        const bytes = new Uint8Array(out.buffer);
        const chunk = 0x8000;
        const parts = [];
        for (let i = 0; i < bytes.length; i += chunk) {
          parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
        }
        const qCount = typeof WOOD228_QUARANTINED !== 'undefined'
          ? evs.filter(e => e.s < 6 && !e.fx?.model && WOOD228_QUARANTINED.has(e.id)).length
          : 0;
        return { f32B64: btoa(parts.join('')), frames, sr, evCount: evs.filter(e => e.s < 6).length, qCount };
      }, { rawProj: proj, tail: tailSec, resOnly: resonanceOnly });

      const buf = Buffer.from(res.f32B64, 'base64');
      const f32 = new Float32Array(buf.buffer, buf.byteOffset, res.frames * 2);
      const L = new Float32Array(res.frames);
      const R = new Float32Array(res.frames);
      const M = new Float32Array(res.frames);
      let peak = 0;
      for (let i = 0; i < res.frames; i++) {
        L[i] = f32[i * 2];
        R[i] = f32[i * 2 + 1];
        M[i] = 0.5 * (L[i] + R[i]);
        peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
      }
      return { L, R, M, sr: res.sr, frames: res.frames, evCount: res.evCount, peak, qCount: res.qCount };
    }

    // -----------------------------------------------------------------------
    // [1] Resonance track volume & stereo pan isolation
    // -----------------------------------------------------------------------
    console.log('[1/7] Resonance track volume & stereo pan isolation');
    const pVol85 = mkBase('Vol85', { bars: 1, bpm: 120 });
    pVol85.bars[0].cols[0] = { mode: 'down', v: 90, f: [0, 0, 0, 2, 2, 0], fx: { 0:{len:1920}, 1:{len:1920}, 2:{len:1920}, 3:{len:1920}, 4:{len:1920}, 5:{len:1920} } };
    const pVol1 = JSON.parse(JSON.stringify(pVol85));
    pVol1.tracks[0].volume = 1;
    pVol1.bars = pVol1.tracks[0].bars;

    const r85Res = await renderRaw(pVol85, 0.4, true);
    const r1Res = await renderRaw(pVol1, 0.4, true);
    const ratio = rms(r1Res.M) / Math.max(1e-9, rms(r85Res.M));
    const expectedRatio = 1 / 85;
    console.log(`  Resonance vol 85->1 RMS: ${rms(r85Res.M).toFixed(6)} -> ${rms(r1Res.M).toFixed(6)} (ratio=${ratio.toFixed(5)}, exp=${expectedRatio.toFixed(5)})`);
    assert(Math.abs(ratio - expectedRatio) < 0.002, `Resonance must scale by 1/85 (got ratio ${ratio})`);

    const pPanR = JSON.parse(JSON.stringify(pVol85));
    pPanR.tracks[0].pan = 100;
    pPanR.bars = pPanR.tracks[0].bars;
    const rPanRFull = await renderRaw(pPanR, 0.4, false);
    const rPanRRes = await renderRaw(pPanR, 0.4, true);
    console.log(`  Hard-right pan (+100): full L=${rms(rPanRFull.L).toFixed(7)} R=${rms(rPanRFull.R).toFixed(5)} | res L=${rms(rPanRRes.L).toFixed(7)} R=${rms(rPanRRes.R).toFixed(5)}`);
    assert(rms(rPanRFull.L) < 1e-6, 'Hard-right pan must have zero left-channel bleed');
    assert(rms(rPanRRes.L) < 1e-6, 'Hard-right resonance layer must have zero left-channel bleed');
    assert(rms(rPanRRes.R) > 0.005, 'Hard-right resonance layer must remain audible in right channel');

    const pPanL = JSON.parse(JSON.stringify(pVol85));
    pPanL.tracks[0].pan = -100;
    pPanL.bars = pPanL.tracks[0].bars;
    const rPanLFull = await renderRaw(pPanL, 0.4, false);
    assert(rms(rPanLFull.R) < 1e-6, 'Hard-left pan must have zero right-channel bleed');
    assert(rms(rPanLFull.L) > 0.05, 'Hard-left audio must remain audible in left channel');

    // -----------------------------------------------------------------------
    // [2] Dynamic capo sync in resonance layer (bar capo, mid-bar capo, Spider Capo)
    // -----------------------------------------------------------------------
    console.log('[2/7] Dynamic capo sync in resonanceTrack (bar capo, mid-bar capo, Spider Capo)');
    const pBarCapo = mkBase('BarCapo5', { bars: 2, bpm: 100, withBody: true });
    pBarCapo.bars[0].cols[0] = { mode: 'pick', v: 86, f: [0, null, null, null, null, 0], fx: { 0:{len:960}, 5:{len:960} } };
    pBarCapo.bars[0].hits = [[1920, 86, 'pm', 2, 0]];
    pBarCapo.bars[1].capo = 5;
    pBarCapo.bars[1].cols[0] = { mode: 'down', v: 90, f: [0, 0, 0, 2, 2, 0], fx: { 0:{len:480,hold:'lift'}, 1:{len:480,hold:'lift'}, 2:{len:480,hold:'lift'}, 3:{len:480,hold:'lift'}, 4:{len:480,hold:'lift'}, 5:{len:480,hold:'lift'} } };
    pBarCapo.bars[1].hits = [[960, 92, 'pm', 2, 0]];

    const rCapoRes = await renderRaw(pBarCapo, 0.6, true);
    const e2Old = dftMagAt(rCapoRes.M, 48000, 3.08, 4.10, 82.41);
    const b3Old = dftMagAt(rCapoRes.M, 48000, 3.08, 4.10, 246.94);
    const a2New = dftMagAt(rCapoRes.M, 48000, 3.08, 4.10, 110.0);
    const c4New = dftMagAt(rCapoRes.M, 48000, 3.08, 4.10, 261.63);
    const a4New = dftMagAt(rCapoRes.M, 48000, 3.08, 4.10, 440.0);
    console.log(`  Bar 2 Capo 5 res: old E2=${e2Old.toFixed(6)} B3=${b3Old.toFixed(6)} | new A2=${a2New.toFixed(6)} C4=${c4New.toFixed(6)} A4=${a4New.toFixed(6)}`);
    assert(a2New > 10 * e2Old && a2New > 0.0001, 'Bar 2 Capo 5 resonance must shift E2 -> A2');
    assert(c4New > 10 * b3Old && c4New > 0.00005, 'Bar 2 Capo 5 resonance must shift B3 -> C4');
    assert(a4New > 0.00003, 'Bar 2 Capo 5 resonance must excite open A4 (440 Hz)');

    // Mid-bar Spider Capo change: tick 1920 clamps string 0 to fret 5 while string 5 stays open (0)
    const pMidSpider = mkBase('MidSpider', { bars: 1, bpm: 60, withBody: true });
    pMidSpider.bars[0].capoChanges = [[1920, [5, 0, 0, 0, 0, 0]]];
    pMidSpider.bars[0].cols[0] = { mode: 'pick', v: 86, f: [0, null, null, null, null, 0], fx: { 0:{len:480,hold:'lift'}, 5:{len:480,hold:'lift'} } };
    pMidSpider.bars[0].hits = [[480, 92, 'pm', 2, 0], [2400, 92, 'pm', 2, 0]];
    const rSpiderRes = await renderRaw(pMidSpider, 0.5, true);
    const firstE4 = dftMagAt(rSpiderRes.M, 48000, 0.58, 1.80, 329.63);
    const firstA4 = dftMagAt(rSpiderRes.M, 48000, 0.58, 1.80, 440.0);
    const secondE4 = dftMagAt(rSpiderRes.M, 48000, 2.58, 3.80, 329.63);
    const secondA4 = dftMagAt(rSpiderRes.M, 48000, 2.58, 3.80, 440.0);
    const secondE2 = dftMagAt(rSpiderRes.M, 48000, 2.58, 3.80, 82.41);
    console.log(`  Mid-bar Spider [5,0,0,0,0,0]: 1st half E4=${firstE4.toFixed(6)} A4=${firstA4.toFixed(6)} | 2nd half E4=${secondE4.toFixed(6)} A4=${secondA4.toFixed(6)} E2=${secondE2.toFixed(6)}`);
    assert(firstE4 > firstA4 * 3, 'Before mid-bar Spider Capo, string 0 resonance must be E4');
    assert(secondA4 > secondE4 * 3 && secondA4 > 0.00003, 'After mid-bar Spider Capo, string 0 resonance must shift to A4');
    assert(secondE2 > 0.0001, 'Uncapoed string 5 must still resonate at E2');

    // -----------------------------------------------------------------------
    // [3] CLI renderSegment bleed elimination + legitimate tail preservation
    // -----------------------------------------------------------------------
    console.log('[3/7] CLI renderSegment bleed elimination & legitimate tail preservation');
    const renderer = createRenderer({ htmlPath: path.resolve(__dirname, '..', 'dist', 'genmu-standalone.html') });
    try {
      // 3a. Bar 1 = pure rest, Bar 2 = fortissimo chord + PM -> Bar 1 segment must be pure silence
      const pRestBar1 = mkBase('SegBleed', { bars: 2, bpm: 120, withBody: true });
      pRestBar1.bars[1].cols[0] = { mode: 'down', v: 100, f: [0, 0, 0, 2, 2, 0], fx: { 0:{len:1920}, 1:{len:1920}, 2:{len:1920}, 3:{len:1920}, 4:{len:1920}, 5:{len:1920} } };
      pRestBar1.bars[1].hits = [[0, 100, 'pm', 2, 0]];
      const seg1 = await renderer.renderSegment(pRestBar1, { fromBar: 1, toBar: 1, padTailSec: 0.55 });
      console.log(`  Empty Bar 1 renderSegment: events=${seg1.eventCount} totalRms=${rms(seg1.mono).toFixed(7)}`);
      assert.equal(seg1.eventCount, 0);
      assert(rms(seg1.mono) < 1e-6, 'Empty Bar 1 must not bleed Bar 2 resonance');

      // 3b. Bar 1 has beat-4 chord, Bar 2 has loud chord + PM -> Bar 1 keeps legitimate tail AND matches standalone 1-bar render!
      const pTail2 = mkBase('SegTail2', { bars: 2, bpm: 120, withBody: true });
      pTail2.bars[0].cols[2880] = { mode: 'down', v: 88, f: [0, 0, 0, 2, 2, 0], fx: { 0:{len:960}, 1:{len:960}, 2:{len:960}, 3:{len:960}, 4:{len:960}, 5:{len:960} } };
      pTail2.bars[1].cols[0] = { mode: 'down', v: 100, f: [5, 5, 5, 7, 7, 5], fx: { 0:{len:1920}, 1:{len:1920}, 2:{len:1920}, 3:{len:1920}, 4:{len:1920}, 5:{len:1920} } };
      pTail2.bars[1].hits = [[0, 100, 'pm', 2, 0]];

      const pTail1Only = JSON.parse(JSON.stringify(pTail2));
      pTail1Only.bars = pTail1Only.bars.slice(0, 1);
      pTail1Only.tracks[0].bars = pTail1Only.bars;

      const segWithBar2 = await renderer.renderSegment(pTail2, { fromBar: 1, toBar: 1, padTailSec: 0.55 });
      const segRef1Bar = await renderer.renderSegment(pTail1Only, { fromBar: 1, toBar: 1, padTailSec: 0.55 });
      const tailStart = Math.floor((2.0 + segWithBar2.leadInSec) * segWithBar2.sampleRate);
      const tailRms = rms(segWithBar2.mono, tailStart, segWithBar2.mono.length);
      let diffSq = 0;
      const cmpN = Math.min(segWithBar2.mono.length, segRef1Bar.mono.length);
      for (let i = 0; i < cmpN; i++) {
        const d = segWithBar2.mono[i] - segRef1Bar.mono[i];
        diffSq += d * d;
      }
      const diffRms = Math.sqrt(diffSq / cmpN);
      console.log(`  Bar 1 beat-4 tail preservation: tailRms=${tailRms.toFixed(5)} | diffVs1BarRef=${diffRms.toFixed(7)}`);
      assert(tailRms > 0.01, 'Bar 1 legitimate decay tail must be preserved');
      assert(diffRms < 1e-4, `Bar 1 render must be unaffected by Bar 2 (diffRms=${diffRms})`);
    } finally {
      await renderer.close();
    }

    // -----------------------------------------------------------------------
    // [4] Bend action speed follows original notated duration (not auto-sustain)
    // -----------------------------------------------------------------------
    console.log('[4/7] Bend action timing follows notated duration (not extended auto-sustain)');
    const pBendAuto = mkBase('BendAuto', { bars: 1, bpm: 120 });
    pBendAuto.bars[0].cols[0] = { mode: 'pick', v: 88, f: [5, null, null, null, null, null], fx: { 0: { len: 960, bend: [[0, 0], [0.5, 200], [1, 200]] } } };
    const rBendAuto = await renderRaw(pBendAuto, 0.4);
    const hzAuto030 = estimateHz(rBendAuto.M, 48000, 0.28, 0.38, 380, 560);
    const hzAuto085 = estimateHz(rBendAuto.M, 48000, 0.80, 0.95, 380, 560);
    console.log(`  Quarter-note bend (resonate=true): t=0.30s -> ${hzAuto030.toFixed(1)} Hz, t=0.85s -> ${hzAuto085.toFixed(1)} Hz (exp ~494 Hz)`);
    assert(Math.abs(hzAuto030 - 493.9) < 12, `Bend must finish by 0.25s (got ${hzAuto030.toFixed(1)} Hz at 0.30s)`);
    assert(Math.abs(hzAuto085 - 493.9) < 12, `Bend must hold ~494 Hz through auto-sustain tail (got ${hzAuto085.toFixed(1)} Hz)`);

    // Let Ring (writtenRing=true, len=0) must ALSO bend at grid timing (~0.25s), NOT stretched to 1.17s!
    const pBendRing = mkBase('BendRing', { bars: 1, bpm: 120 });
    pBendRing.bars[0].cols[0] = { mode: 'pick', v: 88, f: [5, null, null, null, null, null], fx: { 0: { len: 0, writtenRing: true, grid: 960, bend: [[0, 0], [0.5, 200], [1, 200]] } } };
    const rBendRing = await renderRaw(pBendRing, 0.4);
    const hzRing030 = estimateHz(rBendRing.M, 48000, 0.28, 0.38, 380, 560);
    console.log(`  Let-Ring quarter bend: t=0.30s -> ${hzRing030.toFixed(1)} Hz (exp ~494 Hz)`);
    assert(Math.abs(hzRing030 - 493.9) < 12, `Let-Ring bend must finish by 0.25s (got ${hzRing030.toFixed(1)} Hz)`);

    // -----------------------------------------------------------------------
    // [5] Bend + Vibrato coexistence (standalone, bend-release, slide+bend+vib)
    // -----------------------------------------------------------------------
    console.log('[5/7] Bend + Vibrato coexistence (hold, release, slide+bend)');
    function measureVibSpread(mono, sr, tStart, tEnd, minHz, maxHz) {
      const trace = [];
      for (let t = tStart; t <= tEnd; t += 0.025) {
        trace.push(estimateHz(mono, sr, t, t + 0.055, minHz, maxHz));
      }
      const lo = Math.min(...trace), hi = Math.max(...trace);
      const mean = trace.reduce((a, b) => a + b, 0) / trace.length;
      return { mean, lo, hi, p2pCents: 1200 * Math.log2(hi / Math.max(1, lo)) };
    }

    // 5a. Legato slide 5->7 + Bend +200c + Wide Vibrato (vs same without vibrato)
    const pSlideBendVib = mkBase('SlideBendVib', { bars: 1, bpm: 100 });
    pSlideBendVib.bars[0].cols[0] = { mode: 'pick', v: 88, f: [5, null, null, null, null, null], fx: { 0: { len: 960, slide: 2, slideLegato: true } } };
    pSlideBendVib.bars[0].cols[960] = { mode: 'pick', v: 88, f: [7, null, null, null, null, null], fx: { 0: { len: 2880, glideIn: true, bend: [[0, 0], [0.2, 200], [1, 200]], vib: true, wideVib: true } } };
    const pSlideBendNoVib = JSON.parse(JSON.stringify(pSlideBendVib));
    delete pSlideBendNoVib.bars[0].cols[960].fx[0].vib;
    delete pSlideBendNoVib.bars[0].cols[960].fx[0].wideVib;
    pSlideBendNoVib.tracks[0].bars = pSlideBendNoVib.bars;

    const rSBV = await renderRaw(pSlideBendVib, 0.5);
    const rSBNV = await renderRaw(pSlideBendNoVib, 0.5);
    const vibSlide = measureVibSpread(rSBV.M, 48000, 1.15, 2.15, 480, 620);
    const noVibSlide = measureVibSpread(rSBNV.M, 48000, 1.15, 2.15, 480, 620);
    console.log(`  Slide+Bend+Vib: events=${rSBV.evCount} mean=${vibSlide.mean.toFixed(1)}Hz p2p=${vibSlide.p2pCents.toFixed(1)}c | NoVib p2p=${noVibSlide.p2pCents.toFixed(1)}c`);
    assert.equal(rSBV.evCount, 1, 'Slide+Bend+Vib must remain single attack');
    assert(Math.abs(vibSlide.mean - 554.4) < 15, `Slide+Bend+Vib mean pitch must stay near C#5 (~554 Hz, got ${vibSlide.mean.toFixed(1)})`);
    assert(vibSlide.p2pCents >= 14, `Slide+Bend+Vib must produce audible vibrato modulation (got ${vibSlide.p2pCents.toFixed(1)}c)`);
    assert(noVibSlide.p2pCents < 8, `Slide+Bend without vib should stay steady (got ${noVibSlide.p2pCents.toFixed(1)}c)`);

    // 5b. Standalone Bend-and-Release + Wide Vibrato
    const pBendRelVib = mkBase('BendRelVib', { bars: 1, bpm: 80 });
    pBendRelVib.bars[0].cols[0] = { mode: 'pick', v: 88, f: [5, null, null, null, null, null], fx: { 0: { len: 1920, bend: [[0, 0], [0.25, 200], [0.55, 200], [0.85, 0], [1, 0]], vib: true, wideVib: true } } };
    const rBRV = await renderRaw(pBendRelVib, 0.5);
    const hzPeak = estimateHz(rBRV.M, 48000, 0.55, 0.72, 380, 560);
    const vibTail = measureVibSpread(rBRV.M, 48000, 1.55, 2.25, 380, 510);
    console.log(`  Bend+Release+Vib: peak=${hzPeak.toFixed(1)}Hz (exp ~494), tail mean=${vibTail.mean.toFixed(1)}Hz (exp ~440), tail p2p=${vibTail.p2pCents.toFixed(1)}c`);
    assert(Math.abs(hzPeak - 493.9) < 18, `Bend-Release+Vib peak must hit ~494 Hz (got ${hzPeak.toFixed(1)})`);
    assert(Math.abs(vibTail.mean - 440.0) < 15, `Bend-Release+Vib must return to ~440 Hz (got ${vibTail.mean.toFixed(1)})`);
    assert(vibTail.p2pCents >= 14, `Bend-Release+Vib must retain vibrato after release (got ${vibTail.p2pCents.toFixed(1)}c)`);

    console.log('[6/7] Muted upstrokes between short nail sweeps');
    const strums = mkBase('Alternating strokes', { bars: 1, bpm: 120 });
    strums.human = 69;
    const cols = strums.bars[0].cols;
    for (let i = 0; i < 8; i++) {
      const dead = i % 2 === 1, glance = i % 4 === 0;
      const c = cols[i * 240] = {
        mode: dead ? 'up' : 'down', v: dead ? 64 : i === 6 ? 88 : 76,
        f: Array(6).fill(null), fx: {},
      };
      if (!dead) { c.am = true; c.glance = glance; }
      for (const s of dead ? [1, 2] : [2, 3]) {
        c.f[s] = dead ? 0 : 5;
        c.fx[s] = { len: 240, dead, accent: glance ? -20 : 0 };
      }
    }
    async function strokeLevels() {
      const { M, sr } = await renderRaw(strums);
      const start = i => Math.round((0.02 + i * 0.125) * sr);
      return Array.from({ length: 8 }, (_, i) => 20 * Math.log10(rms(M, start(i), start(i + 1))));
    }
    const levels = await strokeLevels();
    console.log('  Sixteenth RMS (dBFS)', levels.map(v => v.toFixed(1)));
    for (const i of [1, 5]) {
      const jump = levels[i + 1] - levels[i];
      assert(jump > 2 && jump < 13, `X must remain lighter than the next sweep without dropping out (${jump} dB)`);
    }
    cols[240].v = 93;
    const below = await strokeLevels();
    cols[240].v = 94;
    const above = await strokeLevels();
    assert(Math.abs(above[1] - below[1]) < 2, 'Crossing velocity 94 must not add a second impact');

    strums.backMute = 0;
    const off = await strokeLevels();
    assert(above[1] > off[1] + 3 && levels[5] > off[5] + 3, 'Return control must work at both velocities');

    // -----------------------------------------------------------------------
    // [7] wood228 right-hand tap (R.H.T.) loudness parity, velocity scaling & vertical-strike character
    // -----------------------------------------------------------------------
    console.log('[7/7] wood228 right-hand tap (R.H.T.) loudness parity & vertical-strike character');
    const rhtCases = [
      { label: 'S1 f12', s: 0, f: 12, minHfDeltaDb: 2.0 },
      { label: 'S3 f12', s: 2, f: 12, minHfDeltaDb: 6.0 },
      { label: 'S6 f5', s: 5, f: 5, minHfDeltaDb: 6.0 },
    ];
    const rhtVels = [60, 76, 92];
    for (const cs of rhtCases) {
      const rhtByVel = [];
      for (const v of rhtVels) {
        const mkSingle = (noteFx, colExtra = {}) => {
          const p = mkBase(`RHT_${cs.label}_${v}`, { bars: 1, bpm: 120 });
          p.resonate = false;
          const fArr = Array(6).fill(null);
          fArr[cs.s] = cs.f;
          p.bars[0].cols[0] = { mode: 'pick', v, f: fArr, fx: { [cs.s]: { len: 960, ...noteFx } }, ...colExtra };
          return p;
        };
        const rPick = await renderRaw(mkSingle({}), 0.15);
        const rLHTap = await renderRaw(mkSingle({ link: 'tap' }), 0.15);
        const rRHT = await renderRaw(mkSingle({}, { rightTap: true }), 0.15);

        const sr = rRHT.sr;
        const i0 = Math.floor(0.02 * sr), i1 = Math.floor(0.42 * sr);
        const b0 = Math.floor(0.05 * sr), b1 = Math.floor(0.35 * sr);
        const a1 = Math.floor(0.06 * sr);
        const pickFull = toDbfs(rms(rPick.M, i0, i1));
        const pickBody = toDbfs(rms(rPick.M, b0, b1));
        const lhTapFull = toDbfs(rms(rLHTap.M, i0, i1));
        const rhtFull = toDbfs(rms(rRHT.M, i0, i1));
        const rhtBody = toDbfs(rms(rRHT.M, b0, b1));
        const dPick = rhtFull - pickFull;
        const dBody = rhtBody - pickBody;
        const dLHTap = rhtFull - lhTapFull;
        const hfDelta = toDbfs(hpRms(rRHT.M, sr, i0, a1, 2500)) - toDbfs(hpRms(rLHTap.M, sr, i0, a1, 2500));

        rhtByVel.push(rhtFull);
        console.log(`  ${cs.label} v=${v}: Pick=${pickFull.toFixed(2)} LHTap=${lhTapFull.toFixed(2)} RHT=${rhtFull.toFixed(2)} dBFS (ΔPick=${dPick >= 0 ? '+' : ''}${dPick.toFixed(2)}, ΔBody=${dBody >= 0 ? '+' : ''}${dBody.toFixed(2)}, ΔHFvsLH=${hfDelta >= 0 ? '+' : ''}${hfDelta.toFixed(2)} dB)`);
        assert(Math.abs(dPick) <= 2.0, `${cs.label} v=${v} R.H.T. full RMS must stay within ±2.0 dB of plain pluck (got ${dPick.toFixed(2)} dB)`);
        assert(Math.abs(dBody) <= 2.0, `${cs.label} v=${v} R.H.T. body RMS must stay within ±2.0 dB of plain pluck (got ${dBody.toFixed(2)} dB)`);
        assert(Math.abs(dLHTap) <= 2.5, `${cs.label} v=${v} R.H.T. must stay within ±2.5 dB of L.H. tap (got ${dLHTap.toFixed(2)} dB)`);
        assert(hfDelta >= cs.minHfDeltaDb, `${cs.label} v=${v} R.H.T. must retain crisp >2.5 kHz vertical fret-strike attack over L.H. tap (got ${hfDelta.toFixed(2)} dB)`);
        assert.equal(rRHT.qCount, 0, `${cs.label} v=${v} R.H.T. must use 0 quarantined takes`);
      }
      assert(rhtByVel[0] < rhtByVel[1] - 1.5 && rhtByVel[1] < rhtByVel[2] - 1.5,
        `${cs.label} R.H.T. velocity scaling must be monotonic p < mf < f (got ${rhtByVel.map(x => x.toFixed(2)).join(', ')})`);
    }

    // Multi-note R.H.T. parity (2-note treble + 3-note open bass at v=76)
    for (const mc of [
      { label: '2-note treble', notes: [[0, 12], [1, 12]] },
      { label: '3-note open bass', notes: [[3, 0], [4, 0], [5, 0]] },
    ]) {
      const mkMulti = (rightTap) => {
        const p = mkBase(`RHT_Multi_${mc.label}`, { bars: 1, bpm: 120 });
        p.resonate = false;
        const fArr = Array(6).fill(null);
        const fxObj = {};
        for (const [s, f] of mc.notes) { fArr[s] = f; fxObj[s] = { len: 960 }; }
        p.bars[0].cols[0] = { mode: 'pick', v: 76, f: fArr, fx: fxObj, ...(rightTap ? { rightTap: true } : {}) };
        return p;
      };
      const rPickM = await renderRaw(mkMulti(false), 0.15);
      const rRHTM = await renderRaw(mkMulti(true), 0.15);
      const i0 = Math.floor(0.02 * rRHTM.sr), i1 = Math.floor(0.42 * rRHTM.sr);
      const dMulti = toDbfs(rms(rRHTM.M, i0, i1)) - toDbfs(rms(rPickM.M, i0, i1));
      console.log(`  Multi ${mc.label} v=76: ΔPick=${dMulti >= 0 ? '+' : ''}${dMulti.toFixed(2)} dB, peak=${rRHTM.peak.toFixed(3)}`);
      assert(Math.abs(dMulti) <= 2.0, `Multi-note ${mc.label} R.H.T. must stay within ±2.0 dB of plain pluck (got ${dMulti.toFixed(2)} dB)`);
      assert(rRHTM.peak < 0.85, `Multi-note ${mc.label} R.H.T. must not clip (peak=${rRHTM.peak.toFixed(3)})`);
    }

    // Rapid alternating two-hand tapping passage (L.H. tap <-> R.H.T. 16ths @ 120 BPM)
    const altSeq = [
      { s: 0, f: 5, rht: false }, { s: 0, f: 12, rht: true },
      { s: 0, f: 7, rht: false }, { s: 0, f: 14, rht: true },
      { s: 1, f: 5, rht: false }, { s: 1, f: 12, rht: true },
      { s: 1, f: 7, rht: false }, { s: 1, f: 14, rht: true },
    ];
    for (const v of rhtVels) {
      const pAlt = mkBase(`TwoHandTap_${v}`, { bars: 1, bpm: 120 });
      altSeq.forEach((st, idx) => {
        const fArr = Array(6).fill(null);
        fArr[st.s] = st.f;
        pAlt.bars[0].cols[idx * 240] = st.rht
          ? { mode: 'pick', v, rightTap: true, f: fArr, fx: { [st.s]: { len: 240 } } }
          : { mode: 'pick', v, f: fArr, fx: { [st.s]: { len: 240, link: 'tap' } } };
      });
      const rAlt = await renderRaw(pAlt, 0.25);
      const noteDb = altSeq.map((_, idx) => {
        const t0 = 0.02 + idx * 0.125;
        return toDbfs(rms(rAlt.M, Math.floor(t0 * rAlt.sr), Math.floor((t0 + 0.120) * rAlt.sr)));
      });
      const lhAvg = (noteDb[0] + noteDb[2] + noteDb[4] + noteDb[6]) / 4;
      const rhtAvg = (noteDb[1] + noteDb[3] + noteDb[5] + noteDb[7]) / 4;
      const jump = rhtAvg - lhAvg;
      console.log(`  Two-hand tap v=${v}: LH=${lhAvg.toFixed(2)} RHT=${rhtAvg.toFixed(2)} dBFS (jump=${jump >= 0 ? '+' : ''}${jump.toFixed(2)} dB), peak=${rAlt.peak.toFixed(3)}, Q=${rAlt.qCount}`);
      assert(Math.abs(jump) <= 2.0, `Two-hand tapping v=${v} must stay cohesive within ±2.0 dB (got ${jump.toFixed(2)} dB)`);
      assert(rAlt.peak < 0.85, `Two-hand tapping v=${v} must not clip (peak=${rAlt.peak.toFixed(3)})`);
      assert.equal(rAlt.qCount, 0, `Two-hand tapping v=${v} must have 0 quarantined takes`);
    }

    // -----------------------------------------------------------------------
    // [8] Per-string same-beat acoustic separation (plain pluck + fx.rightTap + L.H. tap + tapH)
    // -----------------------------------------------------------------------
    console.log('[8/8] Per-string same-beat acoustic separation (plain pluck + fx.rightTap + L.H. tap + tapH)');
    const pMixedPlainRht = mkBase('PerStr_Plain_RHT', { bars: 1, bpm: 120 });
    pMixedPlainRht.resonate = false;
    pMixedPlainRht.bars[0].cols[0] = {
      mode: 'pick',
      v: 80,
      f: [17, null, null, null, null, 5],
      fx: { 0: { len: 960, rightTap: true }, 5: { len: 960 } },
    };
    const pPlainBassOnly = mkBase('PerStr_PlainBass', { bars: 1, bpm: 120 });
    pPlainBassOnly.resonate = false;
    pPlainBassOnly.bars[0].cols[0] = {
      mode: 'pick',
      v: 80,
      f: [null, null, null, null, null, 5],
      fx: { 5: { len: 960 } },
    };
    const pMixedAllFour = mkBase('PerStr_AllFour', { bars: 1, bpm: 120 });
    pMixedAllFour.resonate = false;
    pMixedAllFour.bars[0].cols[0] = {
      mode: 'pick',
      v: 80,
      f: [17, 12, null, 7, null, 5],
      fx: {
        0: { len: 960, rightTap: true },
        1: { len: 960, tapH: true, harmonicType: 1, pitch: 59 + 12 },
        3: { len: 960, link: 'tap', legato: true },
        5: { len: 960 },
      },
    };

    const routeAudit = await page.evaluate(({ mPlainRht, mAllFour }) => {
      const inspect = raw => {
        const p = validate(clone(raw));
        const evs = arrangeAll(p, timing(p), 0);
        const byS = {};
        for (const e of evs) {
          if (e.s < 6 && !e.fx?.model) {
            byS[e.s] = {
              handTap: !!e.fx.handTap,
              tapHComp: !!e.fx.tapHComp,
              wood228RightTap: e.fx.wood228RightTap ?? null,
              wood228Harm: e.fx.wood228Harm ?? null,
              tapH: !!e.fx.tapH,
              link: e.fx.link ?? null,
              pinch: !!e.fx.pinch,
            };
          }
        }
        return {
          byS,
          rhtContacts: evs.filter(e => e.s >= 6 && e.fx?.rhtContact).length,
          tapBodies: evs.filter(e => e.s >= 6 && e.fx?.wood228TapBody).length,
        };
      };
      return { plainRht: inspect(mPlainRht), allFour: inspect(mAllFour) };
    }, { mPlainRht: pMixedPlainRht, mAllFour: pMixedAllFour });

    // Beat A: S1 f17 fx.rightTap + S6 f5 plain pluck
    assert.equal(routeAudit.plainRht.byS[0].handTap, true, 'S1 fx.rightTap must set fx.handTap');
    assert.equal(routeAudit.plainRht.byS[0].wood228RightTap, true, 'S1 fx.rightTap must route via wood228RightTapVoice');
    assert.equal(routeAudit.plainRht.byS[0].pinch, false, 'S1 fx.rightTap must not be hijacked by pinchedChord');
    assert.equal(routeAudit.plainRht.byS[5].handTap, false, 'S6 plain bass must NOT inherit fx.handTap');
    assert.equal(routeAudit.plainRht.byS[5].wood228RightTap, null, 'S6 plain bass must NOT enter wood228RightTapVoice');
    assert.equal(routeAudit.plainRht.byS[5].tapHComp, false, 'S6 plain bass must NOT become tapHComp');
    assert(routeAudit.plainRht.rhtContacts > 0, 'R.H.T. fretboard contacts must be emitted for S1 fx.rightTap');

    // Beat B: S1 fx.rightTap + S2 tapH + S4 L.H. tap + S6 plain pluck
    assert.equal(routeAudit.allFour.byS[0].wood228RightTap, true, 'S1 fx.rightTap must route through calibrated wood228RightTapVoice even alongside tapH!');
    assert.equal(routeAudit.allFour.byS[0].tapHComp, false, 'S1 fx.rightTap must NOT be confused with tapHComp');
    assert.equal(routeAudit.allFour.byS[1].wood228Harm, 'tapH', 'S2 tapH must route through wood228 tapH harmonic voice');
    assert(routeAudit.allFour.tapBodies >= 1, 'S2 tapH must couple wood228TapBody');
    assert.equal(routeAudit.allFour.byS[3].link, 'tap', 'S4 L.H. tap must keep legato tap link');
    assert.equal(routeAudit.allFour.byS[3].handTap, false, 'S4 L.H. tap must NOT be hijacked into R.H.T.');
    assert.equal(routeAudit.allFour.byS[3].wood228RightTap, null, 'S4 L.H. tap must NOT enter wood228RightTapVoice');
    assert.equal(routeAudit.allFour.byS[5].handTap, false, 'S6 plain bass must stay plain pluck');
    assert.equal(routeAudit.allFour.byS[5].wood228RightTap, null, 'S6 plain bass must NOT enter wood228RightTapVoice');
    assert.equal(routeAudit.allFour.byS[5].tapHComp, false, 'S6 plain bass must NOT become tapHComp');

    // Render audio and verify bass fundamental (S6 f5 = A2 = 110 Hz) AND treble R.H.T. (S1 f17 = A5 = 880 Hz)
    // are both preserved with zero clipping/quarantine
    const pRhtTrebleOnly = mkBase('PerStr_RhtTreble', { bars: 1, bpm: 120 });
    pRhtTrebleOnly.resonate = false;
    pRhtTrebleOnly.bars[0].cols[0] = {
      mode: 'pick',
      v: 80,
      f: [17, null, null, null, null, null],
      fx: { 0: { len: 960, rightTap: true } },
    };
    const rMix = await renderRaw(pMixedPlainRht, 0.2);
    const rBassOnly = await renderRaw(pPlainBassOnly, 0.2);
    const rRhtOnly = await renderRaw(pRhtTrebleOnly, 0.2);
    const rAllFour = await renderRaw(pMixedAllFour, 0.2);
    const bassA2InMix = dftMagAt(rMix.M, rMix.sr, 0.05, 0.35, 110.0);
    const bassA2Solo = dftMagAt(rBassOnly.M, rBassOnly.sr, 0.05, 0.35, 110.0);
    const bassDeltaDb = toDbfs(bassA2InMix) - toDbfs(bassA2Solo);
    const rhtA5InMix = dftMagAt(rMix.M, rMix.sr, 0.05, 0.35, 880.0);
    const rhtA5Solo = dftMagAt(rRhtOnly.M, rRhtOnly.sr, 0.05, 0.35, 880.0);
    const rhtDeltaDb = toDbfs(rhtA5InMix) - toDbfs(rhtA5Solo);
    console.log(`  Mixed S6(A2)+S1(RHT A5): ΔA2=${bassDeltaDb >= 0 ? '+' : ''}${bassDeltaDb.toFixed(2)} dB, ΔA5=${rhtDeltaDb >= 0 ? '+' : ''}${rhtDeltaDb.toFixed(2)} dB (A5=${rhtA5InMix.toFixed(5)}), peak=${rMix.peak.toFixed(3)}, Q=${rMix.qCount} | All4 peak=${rAllFour.peak.toFixed(3)}, Q=${rAllFour.qCount}`);
    assert(Math.abs(bassDeltaDb) <= 2.5, `Co-occurring plain bass S6 A2 must preserve normal pluck level (got Δ=${bassDeltaDb.toFixed(2)} dB)`);
    assert(Math.abs(rhtDeltaDb) <= 2.5 && rhtA5InMix > 0.001, `Co-occurring S1 f17 R.H.T. A5 must preserve calibrated R.H.T. level (got Δ=${rhtDeltaDb.toFixed(2)} dB, mag=${rhtA5InMix.toFixed(5)})`);
    assert(rMix.peak < 0.90 && rAllFour.peak < 0.95, 'Mixed two-hand beats must not clip');
    assert.equal(rMix.qCount, 0, 'Mixed S6+S1 R.H.T. must use 0 quarantined takes');
    assert.equal(rAllFour.qCount, 0, '4-technique mixed beat must use 0 quarantined takes');

    // -----------------------------------------------------------------------
    // [9] Issue #52: Composite Percussion Timbre (h[5]) & Auto-Percussion Gating (c.autoPerc)
    // -----------------------------------------------------------------------
    console.log('[9/9] Issue #52: c.autoPerc gating, h[5] hitTone DSP (low/transient/decay/resonance), & zero regression');

    function bandEnergy(mono, sr, t0, t1, fLo, fHi, stepHz = 25) {
      let sumSq = 0, cnt = 0;
      for (let f = fLo; f <= fHi; f += stepHz) {
        const m = dftMagAt(mono, sr, t0, t1, f);
        sumSq += m * m;
        cnt++;
      }
      return Math.sqrt(sumSq / Math.max(1, cnt));
    }

    // 9a. Auto-percussion gating on dead+slap+PM beat & AM+dead beat
    const mkCompositeDeadPm = autoPercVal => {
      const p = mkBase('AutoPerc_DeadPM', { bars: 1, bpm: 120 });
      p.withBody = true;
      p.resonate = false;
      p.bars[0].cols[0] = {
        mode: 'down',
        v: 92,
        slap: true,
        f: [null, null, null, 0, 0, 0],
        fx: { 3: { len: 480, dead: true }, 4: { len: 480, dead: true }, 5: { len: 480, dead: true } },
        ...(autoPercVal !== undefined ? { autoPerc: autoPercVal } : {}),
      };
      p.bars[0].hits = [[0, 86, 'pm', 2, 0]];
      p.tracks[0].withBody = true;
      return p;
    };
    const pAuto100 = mkCompositeDeadPm(undefined);
    const pAuto50 = mkCompositeDeadPm(50);
    const pAuto0 = mkCompositeDeadPm(0);
    const pAutoFalse = mkCompositeDeadPm(false);

    const autoAudit = await page.evaluate(({ p100, p50, p0, pFalse }) => {
      const sig = proj => {
        const tm = timing(proj);
        return JSON.stringify(
          performanceNotes(proj, tm).map(e => [e.id, e.s, e.f ?? null, e.at, e.end, e.gain, e.detune])
        );
      };
      const inspect = proj => {
        const tm = timing(proj);
        const evs = arrangeAll(proj, tm);
        return {
          deadStr: evs.filter(e => e.s < 6 && e.fx?.dead).length,
          pmHits: evs.filter(e => e.s === 6 && e.fx?.pm).length,
          autoSlapBody: evs.filter(e => e.s === 6 && e.stringDerived && (e.fx?.slap || e.fx?.hand || (e.fx?.texture && !e.fx?.hit))).length,
        };
      };
      return {
        a100: inspect(p100),
        a50: inspect(p50),
        a0: inspect(p0),
        falseVsZeroEventsIdentical: sig(p0) === sig(pFalse),
      };
    }, { p100: pAuto100, p50: pAuto50, p0: pAuto0, pFalse: pAutoFalse });
    assert(autoAudit.a100.autoSlapBody >= 3, `Default dead+slap must emit auto percussion layers (got ${autoAudit.a100.autoSlapBody})`);
    assert.equal(autoAudit.a0.autoSlapBody, 0, 'autoPerc:0 must suppress all auto-generated slap/body layers');
    assert.equal(autoAudit.a0.deadStr, autoAudit.a100.deadStr, 'autoPerc:0 must preserve dead string voices');
    assert.equal(autoAudit.a0.pmHits, autoAudit.a100.pmHits, 'autoPerc:0 must preserve explicit PM hit');
    assert.equal(autoAudit.falseVsZeroEventsIdentical, true, 'autoPerc:false and autoPerc:0 must schedule identical performanceNotes events');

    const rAuto100 = await renderRaw(pAuto100, 0.2);
    const rAuto50 = await renderRaw(pAuto50, 0.2);
    const rAuto0 = await renderRaw(pAuto0, 0.2);
    const rAutoFalse = await renderRaw(pAutoFalse, 0.2);
    const hfAuto100 = bandEnergy(rAuto100.M, rAuto100.sr, 0.0, 0.08, 1800, 6500, 150);
    const hfAuto50 = bandEnergy(rAuto50.M, rAuto50.sr, 0.0, 0.08, 1800, 6500, 150);
    const hfAuto0 = bandEnergy(rAuto0.M, rAuto0.sr, 0.0, 0.08, 1800, 6500, 150);
    const autoDeltaDb = toDbfs(hfAuto0) - toDbfs(hfAuto100);
    console.log(`  autoPerc (dead+slap+PM): HF(1.8-6.5k) 100%=${toDbfs(hfAuto100).toFixed(2)} dB | 50%=${toDbfs(hfAuto50).toFixed(2)} dB | 0%=${toDbfs(hfAuto0).toFixed(2)} dB (Δ=${autoDeltaDb.toFixed(2)} dB)`);
    assert(hfAuto100 > hfAuto50 && hfAuto50 > hfAuto0, 'autoPerc 100 -> 50 -> 0 must monotonically reduce auto slap/body energy');
    assert(autoDeltaDb <= -2.0, `autoPerc:0 must measurably remove auto-slap energy (got Δ=${autoDeltaDb.toFixed(2)} dB)`);
    const nCmp = Math.min(rAuto0.M.length, rAutoFalse.M.length);
    let falseVsZeroMax = 0, falseVsZeroSq = 0;
    for (let i = 0; i < nCmp; i++) {
      const d = Math.abs(rAuto0.M[i] - rAutoFalse.M[i]);
      if (d > falseVsZeroMax) falseVsZeroMax = d;
      falseVsZeroSq += d * d;
    }
    const falseVsZeroRms = Math.sqrt(falseVsZeroSq / Math.max(1, nCmp));
    // Allow minor multi-core Blink OfflineAudioContext float32 fan-in jitter across 10 concurrent voices + ConvolverNode.
    assert(falseVsZeroRms < 2e-5 && falseVsZeroMax < 1e-3, `autoPerc:false and autoPerc:0 must render identically (rmsDiff=${falseVsZeroRms}, maxDiff=${falseVsZeroMax})`);

    // 9b. Per-event hit timbre shaping (low, transient, decay, resonance)
    const mkHitToneScore = (toneObj, { resonate = false, kind = 'body', spot = 0, hand = 1 } = {}) => {
      const p = mkBase('HitTone', { bars: 1, bpm: 120 });
      p.withBody = true;
      p.resonate = resonate;
      p.bars[0].hits = [toneObj ? [0, 92, kind, spot, hand, toneObj] : [0, 92, kind, spot, hand]];
      p.tracks[0].withBody = true;
      return p;
    };

    // Low (0 vs 50 vs 100) -> sub-180 Hz energy
    const rLow0 = await renderRaw(mkHitToneScore({ low: 0 }), 0.2);
    const rLow50 = await renderRaw(mkHitToneScore(null), 0.2);
    const rLow100 = await renderRaw(mkHitToneScore({ low: 100 }), 0.2);
    const eLow0 = bandEnergy(rLow0.M, rLow0.sr, 0.0, 0.14, 55, 175, 15);
    const eLow50 = bandEnergy(rLow50.M, rLow50.sr, 0.0, 0.14, 55, 175, 15);
    const eLow100 = bandEnergy(rLow100.M, rLow100.sr, 0.0, 0.14, 55, 175, 15);
    const lowDeltaDb = toDbfs(eLow100) - toDbfs(eLow0);
    console.log(`  hitTone.low (<180Hz): 0=${toDbfs(eLow0).toFixed(2)} dB | 50=${toDbfs(eLow50).toFixed(2)} dB | 100=${toDbfs(eLow100).toFixed(2)} dB (Δ=${lowDeltaDb >= 0 ? '+' : ''}${lowDeltaDb.toFixed(2)} dB)`);
    assert(eLow0 < eLow50 && eLow50 < eLow100 && lowDeltaDb >= 6.0, `hitTone.low must monotonically shift <180 Hz energy by >=6 dB (got ${lowDeltaDb.toFixed(2)} dB)`);

    // Transient (0 vs 50 vs 100) -> >2.5 kHz attack energy
    const rTr0 = await renderRaw(mkHitToneScore({ transient: 0 }, { spot: 3, hand: 3 }), 0.2);
    const rTr50 = await renderRaw(mkHitToneScore(null, { spot: 3, hand: 3 }), 0.2);
    const rTr100 = await renderRaw(mkHitToneScore({ transient: 100 }, { spot: 3, hand: 3 }), 0.2);
    const eTr0 = bandEnergy(rTr0.M, rTr0.sr, 0.0, 0.035, 2600, 9000, 250);
    const eTr50 = bandEnergy(rTr50.M, rTr50.sr, 0.0, 0.035, 2600, 9000, 250);
    const eTr100 = bandEnergy(rTr100.M, rTr100.sr, 0.0, 0.035, 2600, 9000, 250);
    const trDeltaDb = toDbfs(eTr100) - toDbfs(eTr0);
    console.log(`  hitTone.transient (>2.5kHz): 0=${toDbfs(eTr0).toFixed(2)} dB | 50=${toDbfs(eTr50).toFixed(2)} dB | 100=${toDbfs(eTr100).toFixed(2)} dB (Δ=${trDeltaDb >= 0 ? '+' : ''}${trDeltaDb.toFixed(2)} dB)`);
    assert(eTr0 < eTr50 && eTr50 < eTr100 && trDeltaDb >= 6.0, `hitTone.transient must monotonically shift >2.5 kHz energy by >=6 dB (got ${trDeltaDb.toFixed(2)} dB)`);

    // Decay (0 vs 50 vs 100) -> tail RMS ratio ([90ms..260ms] / [0..35ms])
    const rDec0 = await renderRaw(mkHitToneScore({ decay: 0 }), 0.2);
    const rDec50 = rLow50;
    const rDec100 = await renderRaw(mkHitToneScore({ decay: 100 }), 0.2);
    const tailRatioDb = r => {
      const atk = rms(r.M, 0, Math.round(0.035 * r.sr));
      const tail = rms(r.M, Math.round(0.090 * r.sr), Math.round(0.260 * r.sr));
      return toDbfs(tail) - toDbfs(atk);
    };
    const trDec0 = tailRatioDb(rDec0), trDec50 = tailRatioDb(rDec50), trDec100 = tailRatioDb(rDec100);
    const decDeltaDb = trDec100 - trDec0;
    console.log(`  hitTone.decay (tail/atk): 0=${trDec0.toFixed(2)} dB | 50=${trDec50.toFixed(2)} dB | 100=${trDec100.toFixed(2)} dB (Δ=${decDeltaDb >= 0 ? '+' : ''}${decDeltaDb.toFixed(2)} dB, peak100=${rDec100.peak.toFixed(3)})`);
    assert(trDec0 < trDec50 && trDec50 < trDec100 && decDeltaDb >= 10.0, `hitTone.decay must monotonically shift tail/attack ratio by >=10 dB (got ${decDeltaDb.toFixed(2)} dB)`);
    assert(rDec100.peak < 0.98 && rLow100.peak < 0.98 && rTr100.peak < 0.98, 'Extreme hitTone boosts must not clip');

    // Resonance (0 vs 50 vs 100) -> sympathetic body/string modal coupling (coupling.js)
    const rRes0 = await renderRaw(mkHitToneScore({ resonance: 0 }, { resonate: true, spot: 1, hand: 1 }), 0.2, true);
    const rRes50 = await renderRaw(mkHitToneScore(null, { resonate: true, spot: 1, hand: 1 }), 0.2, true);
    const rRes100 = await renderRaw(mkHitToneScore({ resonance: 100 }, { resonate: true, spot: 1, hand: 1 }), 0.2, true);
    const cRms0 = rms(rRes0.M, Math.round(0.04 * rRes0.sr), Math.round(0.50 * rRes0.sr));
    const cRms50 = rms(rRes50.M, Math.round(0.04 * rRes50.sr), Math.round(0.50 * rRes50.sr));
    const cRms100 = rms(rRes100.M, Math.round(0.04 * rRes100.sr), Math.round(0.50 * rRes100.sr));
    const resDeltaDb = toDbfs(cRms100) - toDbfs(cRms0);
    console.log(`  hitTone.resonance (coupling RMS): 0=${toDbfs(cRms0).toFixed(2)} dB | 50=${toDbfs(cRms50).toFixed(2)} dB | 100=${toDbfs(cRms100).toFixed(2)} dB (Δ=${resDeltaDb >= 0 ? '+' : ''}${resDeltaDb.toFixed(2)} dB)`);
    assert(cRms0 < cRms50 && cRms50 < cRms100 && resDeltaDb >= 8.0, `hitTone.resonance must monotonically scale sympathetic coupling by >=8 dB (got ${resDeltaDb.toFixed(2)} dB)`);

    // 9c. Zero regression when new fields are neutral/omitted (exact event identity + bit-near PCM identity)
    const pBaseLeg = mkCompositeDeadPm(undefined);
    const pNeutralExplicit = mkCompositeDeadPm(100);
    pNeutralExplicit.bars[0].hits = [[0, 86, 'pm', 2, 0, { transient: 50, low: 50, resonance: 50, decay: 50 }]];
    const eventIdentity = await page.evaluate(({ a, b }) => {
      const ser = p => {
        const vp = validate(clone(p));
        const evs = arrangeAll(vp, timing(vp), 0);
        return JSON.stringify(evs.map(e => ({
          id: typeof e.id === 'string' ? e.id : 'model',
          s: e.s, at: e.at, end: e.end, gain: e.gain, detune: e.detune, delay: e.delay, fx: e.fx,
        })));
      };
      return ser(a) === ser(b);
    }, { a: pBaseLeg, b: pNeutralExplicit });
    assert.equal(eventIdentity, true, 'Omitted vs neutral 50/100 must schedule bit-for-bit identical events');
    const rBaseLeg = await renderRaw(pBaseLeg, 0.2);
    const rNeutExp = await renderRaw(pNeutralExplicit, 0.2);
    let maxBitDiff = 0, diffSq = 0;
    const cmpLen = Math.min(rBaseLeg.M.length, rNeutExp.M.length);
    for (let i = 0; i < cmpLen; i++) {
      const d = rBaseLeg.M[i] - rNeutExp.M[i];
      maxBitDiff = Math.max(maxBitDiff, Math.abs(d));
      diffSq += d * d;
    }
    const zeroRegRms = Math.sqrt(diffSq / Math.max(1, cmpLen));
    console.log(`  Zero-regression check (omitted vs neutral 50/100): eventsIdentical=${eventIdentity}, diffRms=${zeroRegRms.toExponential(2)}, maxAbsDiff=${maxBitDiff.toExponential(2)}`);
    assert(zeroRegRms < 1e-4, `Neutral/default parameters must produce unchanged audio (diffRms=${zeroRegRms})`);

    // 9d. Defensive check: hitVolume=0 and e.gain=0 with custom decay (<50 and >50) must not throw WebAudio RangeError
    for (const decVal of [10, 90]) {
      const pZeroVol = mkHitToneScore({ decay: decVal });
      pZeroVol.hitVolume = 0;
      pZeroVol.tracks[0].hitVolume = 0;
      const rZeroVol = await renderRaw(pZeroVol, 0.2);
      assert(rms(rZeroVol.M) < 1e-6, `hitVolume=0 with decay=${decVal} must render silently without error`);
    }
    const zeroGainRes = await page.evaluate(async () => {
      const out = [];
      for (const decVal of [10, 90]) {
        const sr = 48000, frames = Math.ceil(0.5 * sr);
        const oc = new OfflineAudioContext(2, frames, sr);
        const p = blank(); p.withBody = true; p.room = 0; p.resonate = false;
        const b = bus(oc, p);
        const e = hitEvent([0, 80, 'body', 0, 1, { decay: decVal }], 0, 0, 0, 0);
        e.gain = 0;
        const buf = await decode(e.id);
        voice(oc, b, e, buf, 0.01);
        const rendered = await oc.startRendering();
        const ch = rendered.getChannelData(0);
        let peak = 0;
        for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i]));
        out.push(peak);
      }
      return out;
    });
    assert.deepEqual(zeroGainRes, [0, 0], `e.gain=0 with custom decay must not throw and must stay silent (got ${zeroGainRes})`);

    assert.deepEqual(pageErrors, [], 'Page errors: ' + pageErrors.join('; '));
    console.log('\nALL tests/wood228-engine-fixes.cjs CHECKS PASSED!');
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
