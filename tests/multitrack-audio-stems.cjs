#!/usr/bin/env node
'use strict';

/**
 * Multi-Track Audio Rendering & Stem WAV Export verification suite.
 *
 * Actually renders 48 kHz stereo WAV audio through Genmu's OfflineAudioContext
 * synthesis pipeline (wood228 & classic engines) and verifies pitch (Hz),
 * PCM peak/RMS, sample-level invariance across `activeTrack` switches,
 * per-track `hitVolume` isolation, Spider Capo vs uniform Capo stem export,
 * per-track `tuning`/`withBody`/`pmBass`/`firstString`/`volume`/`pan` stem
 * preservation, and live preview bus (`updateTone`/`syncPreviewBus`) stability.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');
const { readWav } = require(path.resolve(__dirname, '../packages/ai/render-offline.js'));

function detectPitchHz(samples, sr, startSec, durSec, minHz = 70, maxHz = 900) {
  const i0 = Math.max(0, Math.floor(startSec * sr));
  const len = Math.min(samples.length - i0, Math.floor(durSec * sr));
  assert(len >= 1024, `Pitch window too short: ${len} samples`);

  const win = new Float64Array(len);
  let energy = 0;
  for (let i = 0; i < len; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1));
    const v = samples[i0 + i] * w;
    win[i] = v;
    energy += v * v;
  }
  assert(energy > 1e-6, `Expected pitched signal in [${startSec}s, ${startSec + durSec}s], got silence (energy=${energy})`);

  function mag2(freq) {
    const w = (2 * Math.PI * freq) / sr;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    const coeff = 2 * cw;
    let s0 = 0, s1 = 0, s2 = 0;
    for (let i = 0; i < len; i++) {
      s0 = win[i] + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    const re = s1 - s2 * cw;
    const im = s2 * sw;
    return re * re + im * im;
  }

  // Harmonic-weighted coarse scan avoids octave-doubling mistakes on guitar plucks
  let bestHz = minHz;
  let bestScore = -1;
  const step = minHz < 120 ? 1 : 2;
  for (let f = minHz; f <= maxHz; f += step) {
    const p1 = mag2(f);
    const p2 = f * 2 < sr * 0.45 ? mag2(f * 2) : 0;
    const p3 = f * 3 < sr * 0.45 ? mag2(f * 3) : 0;
    const score = p1 + 0.5 * Math.sqrt(p1 * p2) + 0.25 * Math.sqrt(p1 * p3);
    if (score > bestScore) {
      bestScore = score;
      bestHz = f;
    }
  }

  // Fine peak refinement around the fundamental
  let fineHz = bestHz;
  let finePow = -1;
  for (let f = Math.max(minHz, bestHz - 3); f <= Math.min(maxHz, bestHz + 3); f += 0.2) {
    const p = mag2(f);
    if (p > finePow) {
      finePow = p;
      fineHz = f;
    }
  }
  return { hz: +fineHz.toFixed(2), energy: +energy.toFixed(6) };
}

function wavMetrics(wavBuf) {
  const decoded = readWav(wavBuf);
  const view = new DataView(wavBuf.buffer, wavBuf.byteOffset, wavBuf.byteLength);
  let peakInt16 = 0;
  for (let off = 44; off + 2 <= wavBuf.length; off += 2) {
    const v = Math.abs(view.getInt16(off, true));
    if (v > peakInt16) peakInt16 = v;
  }
  let peakFloat = 0;
  let sumSq = 0;
  const [L, R] = decoded.stereo;
  for (let i = 0; i < decoded.frames; i++) {
    const aL = Math.abs(L[i]);
    const aR = Math.abs(R[i]);
    if (aL > peakFloat) peakFloat = aL;
    if (aR > peakFloat) peakFloat = aR;
    sumSq += decoded.mono[i] * decoded.mono[i];
  }
  const rmsFloat = Math.sqrt(sumSq / Math.max(1, decoded.frames));
  return {
    sampleRate: decoded.sampleRate,
    frames: decoded.frames,
    peakInt16,
    peakFloat: +peakFloat.toFixed(6),
    rmsFloat: +rmsFloat.toFixed(6),
    mono: decoded.mono,
    stereo: decoded.stereo,
  };
}

function windowMetrics(samples, sr, startSec, durSec) {
  const i0 = Math.max(0, Math.floor(startSec * sr));
  const i1 = Math.min(samples.length, Math.floor((startSec + durSec) * sr));
  let peak = 0;
  let sumSq = 0;
  for (let i = i0; i < i1; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
    sumSq += samples[i] * samples[i];
  }
  const n = Math.max(1, i1 - i0);
  return { peak: +peak.toFixed(6), rms: +Math.sqrt(sumSq / n).toFixed(6) };
}

function compareWavs(a, b) {
  assert.equal(a.frames, b.frames, `Frame count mismatch: ${a.frames} vs ${b.frames}`);
  let maxAbsDiff = 0;
  let sumSqDiff = 0;
  const [aL, aR] = a.stereo;
  const [bL, bR] = b.stereo;
  for (let i = 0; i < a.frames; i++) {
    const dL = Math.abs(aL[i] - bL[i]);
    const dR = Math.abs(aR[i] - bR[i]);
    if (dL > maxAbsDiff) maxAbsDiff = dL;
    if (dR > maxAbsDiff) maxAbsDiff = dR;
    sumSqDiff += dL * dL + dR * dR;
  }
  const rmsDiff = Math.sqrt(sumSqDiff / Math.max(1, a.frames * 2));
  return { maxAbsDiff, rmsDiff };
}

function fromB64(b64) {
  return Buffer.from(b64, 'base64');
}

(async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ offline: true, locale: 'zh-CN', viewport: { width: 1280, height: 800 } });
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });

    const data = await page.evaluate(async () => {
      async function blobToB64(blob) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const CHUNK = 0x8000;
        const parts = [];
        for (let i = 0; i < bytes.length; i += CHUNK) {
          parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK)));
        }
        return btoa(parts.join(''));
      }

      async function exportStemsViaDialog(proj, mode = 'stems') {
        const captured = [];
        await new Promise((resolve, reject) => {
          let dlg;
          const timer = setTimeout(() => reject(new Error('Stems export dialog timed out')), 60000);
          const host = {
            getProject: () => proj,
            getRegion: () => null,
            ensureAudioContext: () => context(),
            saveFile: (blob, name) => captured.push({ blob, name }),
            notify: (msg) => {
              if (/已导出/.test(msg)) {
                clearTimeout(timer);
                dlg?.close();
                resolve();
              } else if (/导出失败|取消/.test(msg)) {
                clearTimeout(timer);
                dlg?.close();
                reject(new Error(msg));
              }
            },
          };
          dlg = CommandKit.exportStemsDialog(host, { defaultMode: mode });
          document.getElementById('ckStemsStart').click();
        });
        const out = [];
        for (const item of captured) {
          out.push({ name: item.name, b64: await blobToB64(item.blob) });
        }
        return out;
      }

      function serializeEvents(proj) {
        const copy = clone(proj);
        const clock = timing(copy);
        const evs = arrangeAll(copy, clock, 0);
        return JSON.stringify(evs.map((e) => ({
          id: typeof e.id === 'string' ? e.id : 'dyn',
          s: e.s, f: e.f, at: e.at, end: e.end, beat: e.beat,
          detune: e.detune, gain: e.gain, delay: e.delay,
          trackIndex: e.trackIndex,
          hitGain: e.fx?.hitGain ?? null,
          trackPan: e.fx?.trackPan ?? null,
          wood228: !!e.fx?.wood228,
        })));
      }

      async function renderWavB64(proj) {
        const copy = clone(proj);
        const blob = await renderWav(copy);
        return { b64: await blobToB64(blob), evSig: serializeEvents(copy) };
      }

      // ======================================================================
      // CASE 1: Spider Capo [3,0,0,0,0,0] vs uniform Capo 5 Stem WAV Export
      //         with activeTrack=0 AND activeTrack=1 + Solo original project
      // ======================================================================
      function makeCase1Project() {
        const p = blank();
        p.title = 'Case1Spider';
        p.bpm = p.base = 120;
        p.room = 0;
        p.human = 0;
        p.bars = [bar(4, 4)];
        // Beat 1: String 1 open (fret 0 -> G4=392Hz on Spider [3,0,0,0,0,0]);
        // Beat 3: String 2 open (fret 0 -> B3=246.94Hz on Spider [3,0,0,0,0,0])
        p.bars[0].cols[0] = { ...column('pick', 85), f: [0, null, null, null, null, null], fx: { 0: { len: 1440 } } };
        p.bars[0].cols[1920] = { ...column('pick', 85), f: [null, 0, null, null, null, null], fx: { 1: { len: 1440 } } };
        p.tracks[0].name = 'Lead';
        p.tracks[0].capos = [3, 0, 0, 0, 0, 0];
        p.tracks[0].capo = 0;
        p.tracks[0].withBody = false;
        p.capos = [3, 0, 0, 0, 0, 0];
        p.capo = 0;
        syncActiveTrack(p);

        const accBar = bar(4, 4);
        // Beat 1: String 1 open (fret 0 -> A4=440Hz on Capo 5);
        // Beat 3: String 2 open (fret 0 -> E4=329.63Hz on Capo 5)
        accBar.cols[0] = { ...column('pick', 85), f: [0, null, null, null, null, null], fx: { 0: { len: 1440 } } };
        accBar.cols[1920] = { ...column('pick', 85), f: [null, 0, null, null, null, null], fx: { 1: { len: 1440 } } };
        addTrack(p, 'guitar', {
          name: 'Accompaniment',
          capo: 5,
          withBody: false,
          bars: [accBar],
          select: false,
        });
        return p;
      }

      const c1_a0 = makeCase1Project();
      selectTrack(c1_a0, 0);
      const case1StemsA0 = await exportStemsViaDialog(c1_a0, 'stems');

      const c1_a1 = makeCase1Project();
      selectTrack(c1_a1, 1);
      const case1StemsA1 = await exportStemsViaDialog(c1_a1, 'stems');

      const c1_soloAcc = makeCase1Project();
      c1_soloAcc.tracks[1].solo = true;
      selectTrack(c1_soloAcc, 0);
      const case1SoloAcc = await renderWavB64(c1_soloAcc);

      // ======================================================================
      // CASE 2: Reverse — Track 0 uniform Capo 2, Track 1 Spider [5,0,0,0,0,0]
      // ======================================================================
      function makeCase2Project() {
        const p = blank();
        p.title = 'Case2Reverse';
        p.bpm = p.base = 120;
        p.room = 0;
        p.human = 0;
        p.bars = [bar(4, 4)];
        // Beat 1: Str 1 open -> F#4 (MIDI 66 = 369.99Hz)
        // Beat 3: Str 2 open -> C#4 (MIDI 61 = 277.18Hz)
        p.bars[0].cols[0] = { ...column('pick', 85), f: [0, null, null, null, null, null], fx: { 0: { len: 1440 } } };
        p.bars[0].cols[1920] = { ...column('pick', 85), f: [null, 0, null, null, null, null], fx: { 1: { len: 1440 } } };
        p.tracks[0].name = 'UniformCapo2';
        p.tracks[0].capo = 2;
        delete p.tracks[0].capos;
        p.tracks[0].withBody = false;
        p.capo = 2;
        delete p.capos;
        syncActiveTrack(p);

        const spBar = bar(4, 4);
        // Beat 1: Str 1 open -> A4 (MIDI 69 = 440.00Hz)
        // Beat 3: Str 2 open -> B3 (MIDI 59 = 246.94Hz, unclamped!)
        spBar.cols[0] = { ...column('pick', 85), f: [0, null, null, null, null, null], fx: { 0: { len: 1440 } } };
        spBar.cols[1920] = { ...column('pick', 85), f: [null, 0, null, null, null, null], fx: { 1: { len: 1440 } } };
        addTrack(p, 'guitar', {
          name: 'SpiderCapo5',
          capos: [5, 0, 0, 0, 0, 0],
          withBody: false,
          bars: [spBar],
          select: false,
        });
        return p;
      }

      const c2_a0 = makeCase2Project();
      selectTrack(c2_a0, 0);
      const case2StemsA0 = await exportStemsViaDialog(c2_a0, 'stems');

      const c2_a1 = makeCase2Project();
      selectTrack(c2_a1, 1);
      const case2StemsA1 = await exportStemsViaDialog(c2_a1, 'stems');

      // ======================================================================
      // CASE 3: Soloed Percussion with hitVolume=[0, 74, 74] across activeTrack
      //         0, 1, 2 + own hitVolume=0 silences Track 2 + Track 0 inline hits
      //         stay silent while Track 2 hits ring cleanly
      // ======================================================================
      function makeCase3Project() {
        const p = blank();
        p.title = 'Case3Perc';
        p.bpm = p.base = 120;
        p.room = 0;
        p.human = 0;
        p.bars = [bar(4, 4)];
        p.bars[0].cols[0] = { ...column('pick', 80), f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
        p.tracks[0].name = 'Guitar0';
        p.tracks[0].hitVolume = 0;
        p.tracks[0].withBody = false;
        p.hitVolume = 0;
        syncActiveTrack(p);

        const g2Bar = bar(4, 4);
        g2Bar.cols[0] = { ...column('pick', 80), f: [3, null, null, null, null, null], fx: { 0: { len: 960 } } };
        addTrack(p, 'guitar', { name: 'Guitar1', hitVolume: 74, withBody: false, bars: [g2Bar], select: false });

        const percBar = bar(4, 4);
        percBar.hits = [[0, 88, 'pm', 2, 0], [960, 80, 'slap', 3, 1], [1920, 84, 'body', 0, 1]];
        addTrack(p, 'percussion', {
          name: 'BodyPerc',
          hitVolume: 74,
          withBody: true,
          pmBass: true,
          solo: true,
          bars: [percBar],
          select: false,
        });
        return p;
      }

      const case3SoloByActive = [];
      for (const idx of [0, 1, 2]) {
        const p = makeCase3Project();
        selectTrack(p, idx);
        case3SoloByActive.push({ activeIdx: idx, topHitVolume: p.hitVolume, ...(await renderWavB64(p)) });
      }

      // Track 2's OWN hitVolume = 0 MUST silence Track 2
      const c3OwnZero = makeCase3Project();
      c3OwnZero.tracks[2].hitVolume = 0;
      selectTrack(c3OwnZero, 1); // active track has hitVolume=74, but Track 2's own hitVolume=0!
      const case3OwnZero = await renderWavB64(c3OwnZero);

      // Track 0 has inline body hits (beat 1, tick 0) with hitVolume=0,
      // Track 2 has body percussion (beat 3, tick 1920) with hitVolume=74; both audible!
      function makeCase3InlineSplit(tr0HitVol) {
        const p = blank();
        p.title = 'Case3InlineSplit';
        p.bpm = p.base = 120;
        p.room = 0;
        p.human = 0;
        p.resonate = false;
        p.bars = [bar(4, 4)];
        p.bars[0].hits = [[0, 92, 'body', 0, 1]]; // Beat 1 (t=0.0s)
        p.tracks[0].name = 'GuitarInlineHits';
        p.tracks[0].withBody = true;
        p.tracks[0].hitVolume = tr0HitVol;
        p.withBody = true;
        p.hitVolume = tr0HitVol;
        syncActiveTrack(p);

        const g1Bar = bar(4, 4);
        addTrack(p, 'guitar', { name: 'EmptyG1', hitVolume: 74, withBody: false, bars: [g1Bar], select: false });

        const pBar = bar(4, 4);
        pBar.hits = [[1920, 92, 'pm', 2, 0]]; // Beat 3 (t=1.0s)
        addTrack(p, 'percussion', {
          name: 'PercTrack2',
          hitVolume: 74,
          withBody: true,
          pmBass: true,
          bars: [pBar],
          select: false,
        });
        return p;
      }

      const case3InlineZero = [];
      for (const idx of [0, 1, 2]) {
        const p = makeCase3InlineSplit(0);
        selectTrack(p, idx);
        case3InlineZero.push({ activeIdx: idx, ...(await renderWavB64(p)) });
      }
      const c3Inline74 = makeCase3InlineSplit(74);
      selectTrack(c3Inline74, 2);
      const case3Inline74 = await renderWavB64(c3Inline74);

      // ======================================================================
      // CASE 4: Full Mix & Mute/Solo combinations across all activeTrack choices
      //         (including wood228 multi-track, mixed classic+wood228, and all-classic)
      // ======================================================================
      function makeCase4Project(engines = ['wood228', 'wood228', 'wood228']) {
        const p = blank();
        p.title = 'Case4Mix';
        p.bpm = p.base = 120;
        p.room = 25;
        p.human = 0;
        p.bars = [bar(4, 4), bar(4, 4)];
        p.bars[0].cols[0] = { ...column('pick', 55), f: [0, null, null, null, null, 0], fx: { 0: { len: 960 }, 5: { len: 1920 } } };
        p.bars[1].cols[0] = { ...column('pick', 90), f: [3, null, null, null, null, 0], fx: { 0: { len: 960 }, 5: { len: 1920 } } };
        p.bars[0].hits = [[960, 72, 'tap', 3, 2]];
        p.tracks[0].bars = p.bars;
        p.tracks[0].name = 'LeadG';
        p.tracks[0].capos = [2, 2, 0, 0, 0, 0];
        p.tracks[0].capo = 0;
        p.tracks[0].volume = 88;
        p.tracks[0].pan = -25;
        p.tracks[0].withBody = true;
        p.tracks[0].hitVolume = 30;
        p.tracks[0].firstString = engines[0];
        _mirrorTrackToTop(p, p.tracks[0]);
        syncActiveTrack(p);

        const b1a = bar(4, 4), b1b = bar(4, 4);
        b1a.cols[480] = { ...column('pick', 86), f: [null, 0, 0, null, null, null], fx: { 1: { len: 960 }, 2: { len: 960 } } };
        b1b.cols[480] = { ...column('pick', 86), f: [null, 1, 2, null, null, null], fx: { 1: { len: 960 }, 2: { len: 960 } } };
        addTrack(p, 'guitar', {
          name: 'CompG',
          tuning: [64, 59, 55, 50, 45, 38], // Drop D
          capo: 3,
          volume: 70,
          pan: 25,
          withBody: false,
          hitVolume: 74,
          firstString: engines[1],
          bars: [b1a, b1b],
          select: false,
        });

        const b2a = bar(4, 4), b2b = bar(4, 4);
        b2a.hits = [[0, 82, 'pm', 2, 0], [1920, 76, 'slap', 3, 1]];
        b2b.hits = [[0, 84, 'pm', 2, 0], [1920, 78, 'body', 0, 1]];
        addTrack(p, 'percussion', {
          name: 'Perc3',
          volume: 75,
          pan: 0,
          withBody: true,
          pmBass: true,
          hitVolume: 82,
          firstString: engines[2],
          bars: [b2a, b2b],
          select: false,
        });
        return p;
      }

      async function renderModesAcrossActive(engines, modes) {
        const results = {};
        for (const [modeName, mutator] of Object.entries(modes)) {
          results[modeName] = [];
          for (const idx of [0, 1, 2]) {
            const p = makeCase4Project(engines);
            mutator(p);
            selectTrack(p, idx);
            results[modeName].push({
              activeIdx: idx,
              isWoodBus: isWood228(p),
              ...(await renderWavB64(p)),
            });
          }
        }
        return results;
      }

      // Single-voice-per-beat multi-track project (zero simultaneous node fan-in -> exact 0.0 bit-identical PCM)
      function makeBitExactProject() {
        const p = blank();
        p.title = 'BitExactActiveTrack';
        p.bpm = p.base = 120;
        p.room = 0;
        p.human = 0;
        p.resonate = false;
        p.bars = [bar(4, 4)];
        p.bars[0].cols[0] = { ...column('pick', 84), f: [0, null, null, null, null, null], fx: { 0: { len: 960, strict: true } } };
        p.tracks[0].bars = p.bars;
        p.tracks[0].capos = [3, 0, 0, 0, 0, 0];
        p.tracks[0].capo = 0;
        p.tracks[0].hitVolume = 0;
        p.tracks[0].withBody = false;
        _mirrorTrackToTop(p, p.tracks[0]);
        syncActiveTrack(p);

        const b1 = bar(4, 4);
        b1.cols[1920] = { ...column('pick', 84), f: [0, null, null, null, null, null], fx: { 0: { len: 960, strict: true } } };
        addTrack(p, 'guitar', { name: 'T1', capo: 5, hitVolume: 74, withBody: false, bars: [b1], select: false });

        const b2 = bar(4, 4);
        b2.hits = [[2880, 82, 'body', 0, 1]];
        addTrack(p, 'percussion', { name: 'T2', hitVolume: 74, withBody: true, pmBass: false, bars: [b2], select: false });
        return p;
      }
      const case4BitExact = [];
      for (const idx of [0, 1, 2]) {
        const p = makeBitExactProject();
        selectTrack(p, idx);
        case4BitExact.push({ activeIdx: idx, ...(await renderWavB64(p)) });
      }

      const case4Wood = await renderModesAcrossActive(['wood228', 'wood228', 'wood228'], {
        fullMix: () => {},
        soloTrack0: (p) => { p.tracks[0].solo = true; },
        soloTrack1: (p) => { p.tracks[1].solo = true; },
        soloPerc: (p) => { p.tracks[2].solo = true; },
        muteTrack0: (p) => { p.tracks[0].mute = true; },
      });

      const case4MixedEngine = await renderModesAcrossActive(['classic', 'wood228', 'wood228'], {
        fullMix: () => {},
        soloClassic: (p) => { p.tracks[0].solo = true; },
        soloWood: (p) => { p.tracks[1].solo = true; },
      });

      const case4AllClassic = await renderModesAcrossActive(['classic', 'classic', 'classic'], {
        fullMix: () => {},
      });

      // ======================================================================
      // CASE 5: Stem export preserves target track's tuning, capo, capos,
      //         hitVolume, withBody, pmBass, firstString, volume, pan, dry
      // ======================================================================
      function makeCase5Project() {
        const p = blank();
        p.title = 'Case5StemParams';
        p.bpm = p.base = 120;
        p.room = 60;
        p.human = 0;
        p.bars = [bar(4, 4)];
        p.bars[0].cols[0] = { ...column('pick', 85), f: [0, null, null, null, null, null], fx: { 0: { len: 1920 } } };
        p.tracks[0].bars = p.bars;
        p.tracks[0].name = 'ActiveClassicSpider';
        p.tracks[0].tuning = [64, 59, 55, 50, 45, 40];
        p.tracks[0].capos = [3, 0, 0, 0, 0, 0];
        p.tracks[0].capo = 0;
        p.tracks[0].hitVolume = 0;
        p.tracks[0].withBody = false;
        p.tracks[0].pmBass = false;
        p.tracks[0].firstString = 'classic';
        _mirrorTrackToTop(p, p.tracks[0]);
        syncActiveTrack(p);

        // Track 1: Drop D + Capo 2 + wood228 + inline hit (hitVolume=74, withBody=true)
        const tr1Bar = bar(4, 4);
        // Beat 1: Str 1 open (MIDI 64 + 2 = 66 = F#4 = 369.99Hz), stopped strictly at 0.5s
        // Beat 2 (t=0.55..0.92s) is empty tail for measuring room=60 wet reverb vs dry room=0
        // Beat 3: body hit at tick 1920 (t=1.0s)
        tr1Bar.cols[0] = { ...column('pick', 85), f: [0, null, null, null, null, null], fx: { 0: { len: 960, strict: true, hold: 'damp' } } };
        tr1Bar.hits = [[1920, 92, 'body', 0, 1]];
        addTrack(p, 'guitar', {
          name: 'DropDCapo2WithBody',
          tuning: [64, 59, 55, 50, 45, 38],
          capo: 2,
          hitVolume: 74,
          withBody: true,
          pmBass: false,
          firstString: 'wood228',
          volume: 85,
          pan: 20,
          bars: [tr1Bar],
          select: false,
        });

        // Track 2: Percussion with pmBass=true (plain 'body' hit with null spot -> becomes PM kick!)
        const tr2Bar = bar(4, 4);
        tr2Bar.hits = [[0, 90, 'body']];
        addTrack(p, 'percussion', {
          name: 'PercPmBass',
          hitVolume: 74,
          withBody: true,
          pmBass: true,
          firstString: 'wood228',
          volume: 85,
          pan: 0,
          bars: [tr2Bar],
          select: false,
        });

        selectTrack(p, 0);
        return p;
      }

      const c5 = makeCase5Project();
      const stem1Meta = CommandKit.buildStemProject(c5, c5.tracks[1], false);
      const stem2Meta = CommandKit.buildStemProject(c5, c5.tracks[2], false);
      const stem1DryMeta = CommandKit.buildStemProject(c5, c5.tracks[1], true);

      // Compare Track 2 stem with pmBass=true vs pmBass=false
      const c5NoPm = makeCase5Project();
      c5NoPm.tracks[2].pmBass = false;
      const stem2NoPmMeta = CommandKit.buildStemProject(c5NoPm, c5NoPm.tracks[2], false);

      const c5StemsWet = await exportStemsViaDialog(c5, 'stems');
      const c5StemsDry = await exportStemsViaDialog(c5, 'dry-stems');
      const c5Stem2NoPmWav = await renderWavB64(stem2NoPmMeta);

      // ======================================================================
      // CASE 6: Live Preview Bus (`syncPreviewBus` + `updateTone`) Stability
      // ======================================================================
      const liveCheck = (() => {
        context();
        const p = makeCase3Project(); // hitVolume = [0, 74, 74]
        p.tracks[0].firstString = 'classic';
        p.tracks[1].firstString = 'wood228';
        p.tracks[2].firstString = 'wood228';
        p.tracks[2].solo = false;
        selectTrack(p, 2);
        syncPreviewBus(p);
        const busBefore = preview;
        preview.updateTone(p, audio.currentTime);

        // Switch activeTrack to 0 (classic, hitVolume=0) during playback
        selectTrack(p, 0);
        syncPreviewBus(p);
        const sameBusAfterSwitch0 = (preview === busBefore);
        preview.updateTone(p, audio.currentTime);

        // Inspect scheduled targets via a fresh OfflineAudioContext bus to verify exact gain values
        const off = new OfflineAudioContext(2, 4800, 48000);
        const bTest = bus(off, p);
        // Simulate tracks 0 and 2 hit inputs initialized
        const h0 = bTest.hitInput(0, 0);
        const h2 = bTest.hitInput(2, 1);
        // Switch activeTrack across 0 -> 1 -> 2 and call updateTone at t=0
        selectTrack(p, 0);
        bTest.updateTone(p, 0);
        // Simulate dragging #hitVolume slider on Track 2 to 37
        selectTrack(p, 2);
        p.hitVolume = 37;
        bTest.updateTone(p, 0.02);
        const tr2SyncedHitVol = p.tracks[2].hitVolume;
        const tr0UntouchedHitVol = p.tracks[0].hitVolume;

        return {
          sameBusAfterSwitch0,
          busIsWood228: !!busBefore.isWood228,
          tr2SyncedHitVol,
          tr0UntouchedHitVol,
          rootHitsGain: bTest.hits.gain.value,
          h0Init: h0.gain.value,
          h2Init: h2.gain.value,
        };
      })();

      return {
        case1StemsA0,
        case1StemsA1,
        case1SoloAcc,
        case2StemsA0,
        case2StemsA1,
        case3SoloByActive,
        case3OwnZero,
        case3InlineZero,
        case3Inline74,
        case4BitExact,
        case4Wood,
        case4MixedEngine,
        case4AllClassic,
        stem1Meta: {
          tuning: stem1Meta.tuning,
          capo: stem1Meta.capo,
          capos: stem1Meta.capos ?? null,
          hitVolume: stem1Meta.hitVolume,
          withBody: stem1Meta.withBody,
          pmBass: stem1Meta.pmBass,
          firstString: stem1Meta.firstString,
          room: stem1Meta.room,
        },
        stem2Meta: {
          hitVolume: stem2Meta.hitVolume,
          withBody: stem2Meta.withBody,
          pmBass: stem2Meta.pmBass,
          resonate: stem2Meta.resonate,
          capos: stem2Meta.capos ?? null,
        },
        stem1DryRoom: stem1DryMeta.room,
        c5StemsWet,
        c5StemsDry,
        c5Stem2NoPmWav,
        liveCheck,
      };
    });

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);

    // ---- Verify Case 1: Spider Capo [3,0,0,0,0,0] vs uniform Capo 5 ----
    console.log('[1/6] Spider Capo [3,0,0,0,0,0] vs uniform Capo 5 Stem WAV export:');
    for (const [label, stems] of [['activeTrack=0', data.case1StemsA0], ['activeTrack=1', data.case1StemsA1]]) {
      assert.equal(stems.length, 2, `${label}: expected 2 stems`);
      const leadM = wavMetrics(fromB64(stems[0].b64));
      const accM = wavMetrics(fromB64(stems[1].b64));
      const leadS1 = detectPitchHz(leadM.mono, leadM.sampleRate, 0.06, 0.45, 250, 600);
      const leadS2 = detectPitchHz(leadM.mono, leadM.sampleRate, 1.06, 0.45, 180, 450);
      const accS1 = detectPitchHz(accM.mono, accM.sampleRate, 0.06, 0.45, 250, 600);
      const accS2 = detectPitchHz(accM.mono, accM.sampleRate, 1.06, 0.45, 220, 500);
      console.log(`  ${label}: Lead S1=${leadS1.hz}Hz (exp 392.00) S2=${leadS2.hz}Hz (exp 246.94) | Acc S1=${accS1.hz}Hz (exp 440.00) S2=${accS2.hz}Hz (exp 329.63)`);
      assert(Math.abs(leadS1.hz - 392.0) <= 5, `${label} Lead S1 pitch ${leadS1.hz}Hz != 392Hz`);
      assert(Math.abs(leadS2.hz - 246.94) <= 5, `${label} Lead S2 pitch ${leadS2.hz}Hz != 246.94Hz`);
      assert(Math.abs(accS1.hz - 440.0) <= 5, `${label} Accompaniment S1 pitch ${accS1.hz}Hz != 440Hz`);
      assert(Math.abs(accS2.hz - 329.63) <= 5, `${label} Accompaniment S2 pitch ${accS2.hz}Hz != 329.63Hz`);
    }
    {
      const soloM = wavMetrics(fromB64(data.case1SoloAcc.b64));
      const soloS1 = detectPitchHz(soloM.mono, soloM.sampleRate, 0.06, 0.45, 250, 600);
      console.log(`  Solo Accompaniment (orig project): S1=${soloS1.hz}Hz (exp 440.00)`);
      assert(Math.abs(soloS1.hz - 440.0) <= 5, `Solo Accompaniment pitch ${soloS1.hz}Hz != 440Hz`);
    }

    // ---- Verify Case 2: Reverse — Track 0 uniform Capo 2, Track 1 Spider [5,0,0,0,0,0] ----
    console.log('[2/6] Reverse: Track 0 uniform Capo 2 vs Track 1 Spider [5,0,0,0,0,0]:');
    for (const [label, stems] of [['activeTrack=0', data.case2StemsA0], ['activeTrack=1', data.case2StemsA1]]) {
      assert.equal(stems.length, 2, `${label}: expected 2 stems`);
      const uM = wavMetrics(fromB64(stems[0].b64));
      const sM = wavMetrics(fromB64(stems[1].b64));
      const uS1 = detectPitchHz(uM.mono, uM.sampleRate, 0.06, 0.45, 250, 600);
      const uS2 = detectPitchHz(uM.mono, uM.sampleRate, 1.06, 0.45, 200, 450);
      const sS1 = detectPitchHz(sM.mono, sM.sampleRate, 0.06, 0.45, 250, 600);
      const sS2 = detectPitchHz(sM.mono, sM.sampleRate, 1.06, 0.45, 180, 450);
      console.log(`  ${label}: Capo2 S1=${uS1.hz}Hz (exp 369.99) S2=${uS2.hz}Hz (exp 277.18) | Spider5 S1=${sS1.hz}Hz (exp 440.00) S2=${sS2.hz}Hz (exp 246.94)`);
      assert(Math.abs(uS1.hz - 369.99) <= 5, `${label} Capo2 S1 pitch ${uS1.hz}Hz != 369.99Hz`);
      assert(Math.abs(uS2.hz - 277.18) <= 5, `${label} Capo2 S2 pitch ${uS2.hz}Hz != 277.18Hz`);
      assert(Math.abs(sS1.hz - 440.0) <= 5, `${label} Spider5 S1 pitch ${sS1.hz}Hz != 440.00Hz`);
      assert(Math.abs(sS2.hz - 246.94) <= 5, `${label} Spider5 S2 pitch ${sS2.hz}Hz != 246.94Hz`);
    }

    // ---- Verify Case 3: Soloed Percussion hitVolume=[0, 74, 74] across activeTrack 0, 1, 2 ----
    console.log('[3/6] Soloed percussion hitVolume=[0, 74, 74] across activeTrack 0, 1, 2:');
    const c3Metrics = data.case3SoloByActive.map((r) => ({ ...r, m: wavMetrics(fromB64(r.b64)) }));
    for (const r of c3Metrics) {
      console.log(`  activeTrack=${r.activeIdx} (top.hitVolume=${r.topHitVolume}): peakInt16=${r.m.peakInt16}, peakFloat=${r.m.peakFloat}, rms=${r.m.rmsFloat}`);
      assert(r.m.peakInt16 > 10000, `activeTrack=${r.activeIdx}: soloed percussion muted! peakInt16=${r.m.peakInt16}`);
      assert(r.m.rmsFloat > 0.02, `activeTrack=${r.activeIdx}: soloed percussion rms too low: ${r.m.rmsFloat}`);
    }
    assert.equal(c3Metrics[0].evSig, c3Metrics[1].evSig, 'Case 3 scheduled events differ between activeTrack 0 and 1');
    assert.equal(c3Metrics[0].evSig, c3Metrics[2].evSig, 'Case 3 scheduled events differ between activeTrack 0 and 2');
    for (const idx of [1, 2]) {
      const cmp = compareWavs(c3Metrics[0].m, c3Metrics[idx].m);
      assert(Math.abs(c3Metrics[0].m.peakInt16 - c3Metrics[idx].m.peakInt16) <= 4,
        `Case 3 peak mismatch activeTrack 0 vs ${idx}: ${c3Metrics[0].m.peakInt16} vs ${c3Metrics[idx].m.peakInt16}`);
      assert(Math.abs(c3Metrics[0].m.rmsFloat - c3Metrics[idx].m.rmsFloat) < 1e-4,
        `Case 3 RMS mismatch activeTrack 0 vs ${idx}: ${c3Metrics[0].m.rmsFloat} vs ${c3Metrics[idx].m.rmsFloat}`);
      // Align with Case 4 wood228 tolerances: Blink OfflineAudioContext multi-node float32 fan-in
      // + 24Hz highpass biquad + int16 peak rounding can show 3-5 LSBs (~4/32768 = 1.22e-4) jitter.
      assert(cmp.rmsDiff < 2e-5, `Case 3 waveform rmsDiff too high (activeTrack 0 vs ${idx}): ${cmp.rmsDiff}`);
      assert(cmp.maxAbsDiff < 5e-4, `Case 3 waveform maxAbsDiff too high (activeTrack 0 vs ${idx}): ${cmp.maxAbsDiff}`);
    }

    // Track 2's own hitVolume=0 MUST silence Track 2
    const ownZeroM = wavMetrics(fromB64(data.case3OwnZero.b64));
    console.log(`  Track 2 own hitVolume=0 (activeTrack=1, top.hitVolume=74): peakInt16=${ownZeroM.peakInt16}, rms=${ownZeroM.rmsFloat}`);
    assert.equal(ownZeroM.peakInt16, 0, `Expected Track 2 own hitVolume=0 to produce 0 peak, got ${ownZeroM.peakInt16}`);
    assert.equal(ownZeroM.rmsFloat, 0, `Expected Track 2 own hitVolume=0 to produce 0 rms, got ${ownZeroM.rmsFloat}`);

    // Track 0 inline body hits (hitVolume=0) silent on beat 1 while Track 2 (hitVolume=74) rings on beat 3
    for (const r of data.case3InlineZero) {
      const m = wavMetrics(fromB64(r.b64));
      const beat1 = windowMetrics(m.mono, m.sampleRate, 0.0, 0.45);
      const beat3 = windowMetrics(m.mono, m.sampleRate, 0.98, 0.45);
      console.log(`  Inline split (Tr0 hv=0, Tr2 hv=74) activeTrack=${r.activeIdx}: beat1(Tr0) peak=${beat1.peak} rms=${beat1.rms} | beat3(Tr2) peak=${beat3.peak} rms=${beat3.rms}`);
      assert(beat1.peak < 1e-5 && beat1.rms < 1e-5, `Track 0 inline hit (hitVolume=0) leaked audio on activeTrack=${r.activeIdx}: ${JSON.stringify(beat1)}`);
      assert(beat3.peak > 0.2 && beat3.rms > 0.03, `Track 2 percussion (hitVolume=74) failed to ring on activeTrack=${r.activeIdx}: ${JSON.stringify(beat3)}`);
    }
    {
      const m74 = wavMetrics(fromB64(data.case3Inline74.b64));
      const beat1 = windowMetrics(m74.mono, m74.sampleRate, 0.0, 0.45);
      const beat3 = windowMetrics(m74.mono, m74.sampleRate, 0.98, 0.45);
      console.log(`  Inline split (Tr0 hv=74, Tr2 hv=74) activeTrack=2: beat1(Tr0) peak=${beat1.peak} rms=${beat1.rms} | beat3(Tr2) peak=${beat3.peak} rms=${beat3.rms}`);
      assert(beat1.peak > 0.1 && beat1.rms > 0.01, `Track 0 inline hit (hitVolume=74) should ring loudly: ${JSON.stringify(beat1)}`);
      assert(beat3.peak > 0.2 && beat3.rms > 0.03, `Track 2 percussion (hitVolume=74) should ring loudly: ${JSON.stringify(beat3)}`);
    }

    // ---- Verify Case 4: Full Mix & Mute/Solo combinations across all activeTrack choices ----
    console.log('[4/6] Full Mix & Mute/Solo invariance across activeTrack=0, 1, 2 (bit-exact + wood228 + mixed + classic):');
    {
      const bm = data.case4BitExact.map((r) => ({ ...r, m: wavMetrics(fromB64(r.b64)) }));
      assert(bm[0].m.peakInt16 > 5000, 'bitExact rendered silence!');
      for (const idx of [1, 2]) {
        assert.equal(bm[0].evSig, bm[idx].evSig, `bitExact events differ activeTrack 0 vs ${idx}`);
        const cmp = compareWavs(bm[0].m, bm[idx].m);
        console.log(`  bitExact (active 0 vs ${idx}): events=IDENTICAL, maxAbsDiff=${cmp.maxAbsDiff.toExponential(2)}, rmsDiff=${cmp.rmsDiff.toExponential(2)}`);
        assert(cmp.maxAbsDiff < 1e-5, `bitExact activeTrack 0 vs ${idx} maxAbsDiff=${cmp.maxAbsDiff} (>= 1e-5)`);
      }
    }
    function assertSuiteInvariant(suiteName, suite, expectedBusByMode = {}) {
      for (const [modeName, runs] of Object.entries(suite)) {
        const ms = runs.map((r) => ({ ...r, m: wavMetrics(fromB64(r.b64)) }));
        assert(ms[0].m.peakInt16 > 2000, `${suiteName}.${modeName}: rendered silence!`);
        for (let i = 0; i < ms.length; i++) {
          if (expectedBusByMode[modeName] !== undefined) {
            assert.equal(ms[i].isWoodBus, expectedBusByMode[modeName],
              `${suiteName}.${modeName} activeTrack=${i}: expected isWood228=${expectedBusByMode[modeName]}, got ${ms[i].isWoodBus}`);
          }
          if (i > 0) {
            assert.equal(ms[0].evSig, ms[i].evSig,
              `${suiteName}.${modeName}: scheduled events differ between activeTrack=0 and activeTrack=${i}`);
            const cmp = compareWavs(ms[0].m, ms[i].m);
            assert(Math.abs(ms[0].m.peakInt16 - ms[i].m.peakInt16) <= 4,
              `${suiteName}.${modeName}: activeTrack=0 vs ${i} peakInt16 mismatch ${ms[0].m.peakInt16} vs ${ms[i].m.peakInt16}`);
            assert(cmp.rmsDiff < 2e-5,
              `${suiteName}.${modeName}: activeTrack=0 vs ${i} rmsDiff=${cmp.rmsDiff} (>= 2e-5)`);
            // Allow <= 5e-4 (~16 LSBs out of 32768) for Blink OfflineAudioContext multi-node float32 fan-in + 24Hz biquad floor
            assert(cmp.maxAbsDiff < 5e-4,
              `${suiteName}.${modeName}: activeTrack=0 vs ${i} maxAbsDiff=${cmp.maxAbsDiff} (>= 5e-4)`);
            console.log(`  ${suiteName}.${modeName} (active 0 vs ${i}): events=IDENTICAL, bus=${ms[i].isWoodBus ? 'wood228' : 'classic'}, rmsDiff=${cmp.rmsDiff.toExponential(2)}, maxAbsDiff=${cmp.maxAbsDiff.toExponential(2)}`);
          }
        }
      }
    }
    assertSuiteInvariant('wood228', data.case4Wood, {
      fullMix: true, soloTrack0: true, soloTrack1: true, soloPerc: true, muteTrack0: true,
    });
    assertSuiteInvariant('mixedEngine', data.case4MixedEngine, {
      fullMix: true, soloClassic: false, soloWood: true,
    });
    assertSuiteInvariant('allClassic', data.case4AllClassic, {
      fullMix: false,
    });

    // ---- Verify Case 5: Stem export preserves all target track-local parameters ----
    console.log('[5/6] Stem export parameter isolation (tuning, capo, capos, hitVolume, withBody, pmBass, firstString, dry room=0):');
    assert.deepEqual(data.stem1Meta.tuning, [64, 59, 55, 50, 45, 38], 'Stem 1 lost Drop D tuning');
    assert.equal(data.stem1Meta.capo, 2, 'Stem 1 lost uniform capo=2');
    assert.equal(data.stem1Meta.capos, null, 'Stem 1 inherited stale Spider capos from Track 0');
    assert.equal(data.stem1Meta.hitVolume, 74, 'Stem 1 inherited hitVolume=0 from Track 0');
    assert.equal(data.stem1Meta.withBody, true, 'Stem 1 lost withBody=true');
    assert.equal(data.stem1Meta.pmBass, false, 'Stem 1 wrong pmBass');
    assert.equal(data.stem1Meta.firstString, 'wood228', 'Stem 1 inherited classic firstString from Track 0');
    assert.equal(data.stem1Meta.room, 60, 'Wet stem 1 should preserve room=60');
    assert.equal(data.stem1DryRoom, 0, 'Dry stem 1 should set room=0');
    assert.equal(data.stem2Meta.hitVolume, 74, 'Stem 2 inherited hitVolume=0 from Track 0');
    assert.equal(data.stem2Meta.withBody, true, 'Stem 2 lost withBody=true');
    assert.equal(data.stem2Meta.pmBass, true, 'Stem 2 lost pmBass=true');
    assert.equal(data.stem2Meta.resonate, false, 'Percussion stem should set resonate=false');
    assert.equal(data.stem2Meta.capos, null, 'Stem 2 inherited stale Spider capos from Track 0');

    assert.equal(data.c5StemsWet.length, 3, 'Case 5 wet stems count');
    assert.equal(data.c5StemsDry.length, 3, 'Case 5 dry stems count');
    const c5Stem1WetM = wavMetrics(fromB64(data.c5StemsWet[1].b64));
    const c5Stem1DryM = wavMetrics(fromB64(data.c5StemsDry[1].b64));
    const c5Stem1Pitch = detectPitchHz(c5Stem1WetM.mono, c5Stem1WetM.sampleRate, 0.05, 0.40, 250, 600);
    const c5Stem1Hit = windowMetrics(c5Stem1WetM.mono, c5Stem1WetM.sampleRate, 0.98, 0.35);
    const c5WetTail = windowMetrics(c5Stem1WetM.mono, c5Stem1WetM.sampleRate, 0.58, 0.35);
    const c5DryTail = windowMetrics(c5Stem1DryM.mono, c5Stem1DryM.sampleRate, 0.58, 0.35);
    console.log(`  Stem 1 (DropD+Capo2+wood228+withBody): S1=${c5Stem1Pitch.hz}Hz (exp 369.99), inlineHit peak=${c5Stem1Hit.peak}, wetTailRms=${c5WetTail.rms} vs dryTailRms=${c5DryTail.rms}`);
    assert(Math.abs(c5Stem1Pitch.hz - 369.99) <= 5, `Stem 1 pitch ${c5Stem1Pitch.hz}Hz != 369.99Hz`);
    assert(c5Stem1Hit.peak > 0.15, `Stem 1 inline body hit muted (hitVolume bleed!): peak=${c5Stem1Hit.peak}`);
    assert(c5WetTail.rms > c5DryTail.rms * 1.5, `Dry stem tail should be much drier than wet room=60 tail (${c5WetTail.rms} vs ${c5DryTail.rms})`);

    const c5Stem2PmM = wavMetrics(fromB64(data.c5StemsWet[2].b64));
    const c5Stem2NoPmM = wavMetrics(fromB64(data.c5Stem2NoPmWav.b64));
    const pmVsNoPmDiff = compareWavs(c5Stem2PmM, c5Stem2NoPmM);
    console.log(`  Stem 2 (Perc pmBass=true vs pmBass=false): pmPeak=${c5Stem2PmM.peakInt16} rms=${c5Stem2PmM.rmsFloat} | noPmPeak=${c5Stem2NoPmM.peakInt16} rms=${c5Stem2NoPmM.rmsFloat} | diffRms=${pmVsNoPmDiff.rmsDiff.toFixed(4)}`);
    assert(c5Stem2PmM.peakInt16 > 10000, `Stem 2 percussion muted (hitVolume bleed!): peak=${c5Stem2PmM.peakInt16}`);
    assert(pmVsNoPmDiff.rmsDiff > 0.01, `Stem 2 pmBass=true vs false produced identical audio (pmBass ignored!)`);

    // ---- Verify Case 6: Live Preview Bus Stability ----
    console.log('[6/6] Live preview bus (syncPreviewBus + updateTone) stability:');
    console.log(' ', data.liveCheck);
    assert.equal(data.liveCheck.sameBusAfterSwitch0, true, 'Switching activeTrack tore down live preview bus!');
    assert.equal(data.liveCheck.busIsWood228, true, 'Mixed classic+wood228 live bus should stay wood228');
    assert.equal(data.liveCheck.rootHitsGain, 1, 'Root bus.hits gain should stay unity (1)');
    assert.equal(data.liveCheck.h0Init, 0, 'Track 0 hitInput should initialize to 0');
    assert.equal(data.liveCheck.h2Init, 1, 'Track 2 hitInput should initialize to 1');
    assert.equal(data.liveCheck.tr2SyncedHitVol, 37, 'Live updateTone should sync active Track 2 hitVolume');
    assert.equal(data.liveCheck.tr0UntouchedHitVol, 0, 'Live updateTone must not mutate Track 0 hitVolume');

    console.log('\nALL tests/multitrack-audio-stems.cjs CHECKS PASSED!');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
