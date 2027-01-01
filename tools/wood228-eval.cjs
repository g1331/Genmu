#!/usr/bin/env node
'use strict';

/**
 * Portable Wood228 Acoustic Evaluation, 7-Layer Stem Diagnostic, Blind A/B,
 * and Real Performance Reference (R / A / B) CLI Harness.
 *
 * Zero hardcoded local paths; runs identically on Linux and Windows using pure
 * Node.js + headless Chromium via tests/_browser.cjs.
 *
 * Usage:
 *   1) Render all 8 benchmark passages at fixed 0.85x gain (+ optional 7-layer stems):
 *      node tools/wood228-eval.cjs --mode render --html dist/genmu-standalone.html \
 *        --out .cache/wood228-eval/candidate \
 *        [--layers 03_high_melody_sustain,04_open_chords_and_bass,06_shifts_legato_and_hits,07_complex_fingerstyle_piece]
 *
 *   2) Generate loudness-matched anonymous blind A/B WAV pairs + separate key file:
 *      node tools/wood228-eval.cjs --mode blind \
 *        --baseline <baseDir> --candidate <candDir> \
 *        --blind-dir .cache/wood228-eval/blind \
 *        --key-file .cache/wood228-eval/reference/blind-key.json
 *
 *   3) Render R (real recording) vs A (baseline) vs B (candidate) excerpt:
 *      node tools/wood228-eval.cjs --mode ref \
 *        --ref-audio <path.wav|mp3|ogg|flac|m4a> --ref-score <path.genmu.json> \
 *        --baseline-html <base.html> --candidate-html <cand.html> \
 *        --out .cache/wood228-eval/reference/ref-compare \
 *        [--start 0] [--duration 16] [--ref-offset 0]
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tests', '_browser.cjs'));
const { readWav } = require(path.join(ROOT, 'packages', 'ai', 'render-offline.js'));

const FIXED_GAIN = 0.85;
// Note: each isolated diagnostic layer passes through wood228Bus's shared safety guard
// for listening parity; stems are listening diagnostics rather than linear pre-master summands.
const DIAG_LAYERS = [
  'raw_sample',
  'processed_string',
  'body_coupling',
  'contact_friction',
  'body_hits',
  'room_ir',
  'full_mix',
];

const PASSAGES = [
  { id: '01_repeated_plucks', label: 'Repeated Plucks & Alternating Ostinato', desc: '16th/8th same-fret re-plucks, alternating 2-fret ostinato, and repeated cross-string arpeggio.' },
  { id: '02_touch_and_dynamics', label: 'Touch (Flesh vs Nail) & Dynamics (pp to ff)', desc: 'Dynamic ramp pp -> ff plus explicit 0% flesh vs 100% nail touch comparisons.' },
  { id: '03_high_melody_sustain', label: 'High-Register Steel Melody & Sustain', desc: 'Singing high-register melody on strings 1-3 (frets 0-14) over sustained bass notes.' },
  { id: '04_open_chords_and_bass', label: 'Open Chords, Arpeggios & Thumb Bass', desc: 'Ringing open chords (Em9 -> G -> Cadd9 -> Dsus4) with alternating thumb-pulsed bass and treble.' },
  { id: '05_special_tuning_c4_dadgad', label: 'Altered Tuning Open C (S1 E4->C4)', desc: 'Down-tuned high string (S1 E4->C4 Open C) picked melody and ringing open chord passage.' },
  { id: '06_shifts_legato_and_hits', label: 'Chord Shifts, Legato & Body Percussion Fusion', desc: 'Wound-string chord-grip shifts, left-hand lifts, H/P legato, and PM/bridge/soundhole hits with ringing chords.' },
  { id: '07_complex_fingerstyle_piece', label: 'Full Fingerstyle Piece (Built-in Example)', desc: 'First 8 bars of the built-in solo fingerstyle example score.' },
  { id: '08_unseen_holdout_duo', label: 'Holdout Multi-Voice DADGAD Etude', desc: 'Unseen holdout multi-voice DADGAD fingerstyle etude with body hits not tuned against.' },
];

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      out[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) {
      out[a.slice(2)] = 'true';
    }
  }
  return out;
}

function encodeWav16Stereo(L, R, sr) {
  const n = Math.min(L.length, R.length);
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const lv = Math.max(-1, Math.min(1, L[i]));
    const rv = Math.max(-1, Math.min(1, R[i]));
    buf.writeInt16LE(Math.round(lv * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(rv * 32767), 46 + i * 4);
  }
  return buf;
}

function readWav16Stereo(filePath) {
  const { sampleRate, frames, stereo } = readWav(filePath);
  if (!Number.isFinite(sampleRate) || sampleRate < 8000 || frames < 1) {
    throw new Error(`Invalid WAV sample rate or frame count: ${filePath}`);
  }
  return { L: stereo[0], R: stereo[1], sr: sampleRate, frames };
}

function gatedRms(L, R, sr) {
  const block = Math.round(sr * 0.05);
  const powers = [];
  for (let i = 0; i + block <= L.length; i += block) {
    let s = 0;
    for (let k = 0; k < block; k++) {
      const m = 0.5 * (L[i + k] + R[i + k]);
      s += m * m;
    }
    const p = s / block;
    if (p > 1e-7) powers.push(p);
  }
  if (!powers.length) return 1e-6;
  const meanP = powers.reduce((a, b) => a + b, 0) / powers.length;
  const gate = meanP * 0.1;
  const kept = powers.filter(p => p >= gate);
  const use = kept.length ? kept : powers;
  return Math.sqrt(use.reduce((a, b) => a + b, 0) / use.length);
}

function bandPowers(mono, sr, i0 = 0, i1 = mono.length) {
  const N = 2048;
  const hop = 1024;
  const start = Math.max(0, i0);
  const end = Math.min(mono.length, i1);
  const bands = { sub120: 0, lowMid: 0, wood: 0, pres: 0, glare: 0, air: 0 };
  const binHz = sr / N;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));

  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wlenR = Math.cos(ang);
      const wlenI = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let wR = 1;
        let wI = 0;
        for (let j = 0; j < (len >> 1); j++) {
          const uR = re[i + j];
          const uI = im[i + j];
          const vR = re[i + j + (len >> 1)] * wR - im[i + j + (len >> 1)] * wI;
          const vI = re[i + j + (len >> 1)] * wI + im[i + j + (len >> 1)] * wR;
          re[i + j] = uR + vR;
          im[i + j] = uI + vI;
          re[i + j + (len >> 1)] = uR - vR;
          im[i + j + (len >> 1)] = uI - vI;
          const nextR = wR * wlenR - wI * wlenI;
          wI = wR * wlenI + wI * wlenR;
          wR = nextR;
        }
      }
    }
  }

  let frames = 0;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let pos = start; pos + N <= end; pos += hop) {
    for (let i = 0; i < N; i++) {
      re[i] = mono[pos + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k < N / 2; k++) {
      const hz = k * binHz;
      const p = re[k] * re[k] + im[k] * im[k];
      if (hz < 120) bands.sub120 += p;
      else if (hz < 400) bands.lowMid += p;
      else if (hz < 1200) bands.wood += p;
      else if (hz < 2500) bands.pres += p;
      else if (hz < 4500) bands.glare += p;
      else if (hz < 10000) bands.air += p;
    }
    frames++;
  }
  if (frames > 0) for (const k of Object.keys(bands)) bands[k] /= frames;
  return bands;
}

function rmsWindow(mono, sr, t0, t1) {
  const a = Math.max(0, Math.floor(t0 * sr));
  const b = Math.min(mono.length, Math.floor(t1 * sr));
  let s = 0;
  for (let i = a; i < b; i++) s += mono[i] * mono[i];
  return Math.sqrt(s / Math.max(1, b - a));
}

function analyzeStereo(L, R, sr) {
  const n = L.length;
  const mono = new Float32Array(n);
  let sumSq = 0;
  let peak = 0;
  let clipCount = 0;
  for (let i = 0; i < n; i++) {
    const l = L[i];
    const r = R[i];
    mono[i] = 0.5 * (l + r);
    sumSq += 0.5 * (l * l + r * r);
    const a = Math.max(Math.abs(l), Math.abs(r));
    if (a > peak) peak = a;
    if (a >= 0.999) clipCount++;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, n));
  const gRms = gatedRms(L, R, sr);
  const toDb = v => +(20 * Math.log10(Math.max(1e-9, v))).toFixed(2);
  const b = bandPowers(mono, sr);
  const dbRatio = (a, c) => +(10 * Math.log10(Math.max(1e-12, a) / Math.max(1e-12, c))).toFixed(2);
  return {
    durationSec: +(n / sr).toFixed(3),
    rmsDb: toDb(rms),
    gatedRmsDb: toDb(gRms),
    peak: +peak.toFixed(5),
    peakDb: toDb(peak),
    crestDb: +(toDb(peak) - toDb(gRms)).toFixed(2),
    clipCount,
    presToWoodDb: dbRatio(b.pres, b.wood),
    glareToWoodDb: dbRatio(b.glare, b.wood),
    airToGlareDb: dbRatio(b.air, b.glare),
    lowMidToWoodDb: dbRatio(b.lowMid, b.wood),
    subToWoodDb: dbRatio(b.sub120, b.wood),
    hfToAllDb: dbRatio(b.glare + b.air, b.sub120 + b.lowMid + b.wood + b.pres + b.glare + b.air),
    mono,
  };
}

function decodeB64Stereo(f32B64, frames, gain = FIXED_GAIN) {
  const rawBuf = Buffer.from(f32B64, 'base64');
  const f32 = new Float32Array(rawBuf.buffer, rawBuf.byteOffset, frames * 2);
  const L = new Float32Array(frames);
  const R = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    L[i] = f32[i * 2] * gain;
    R[i] = f32[i * 2 + 1] * gain;
  }
  return { L, R };
}

function loudnessMatchGroup(items, targetDb = -20.0) {
  const targetLin = Math.pow(10, targetDb / 20);
  const gains = items.map(({ L, R, sr }) => targetLin / Math.max(1e-6, gatedRms(L, R, sr)));
  let maxPk = 0;
  for (let idx = 0; idx < items.length; idx++) {
    const { L, R } = items[idx];
    const g = gains[idx];
    for (let i = 0; i < L.length; i++) maxPk = Math.max(maxPk, Math.abs(L[i] * g), Math.abs(R[i] * g));
  }
  const sharedTrim = maxPk > 0.94 ? 0.94 / maxPk : 1.0;
  return items.map(({ L, R }, idx) => {
    const g = gains[idx] * sharedTrim;
    const oL = new Float32Array(L.length);
    const oR = new Float32Array(R.length);
    for (let i = 0; i < L.length; i++) {
      oL[i] = L[i] * g;
      oR[i] = R[i] * g;
    }
    return { L: oL, R: oR, gainDb: +(20 * Math.log10(g)).toFixed(2) };
  });
}

async function runRender(htmlPath, outDir, layerPassages = []) {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 720 } });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load', timeout: 120000 });

    const rendered = await page.evaluate(async ({ requestedLayers, layerNames }) => {
      context();
      const col = (mode, v, notes, extra = {}) => {
        const c = { ...column(mode, v), ...extra };
        for (const [s, f, fx] of notes) {
          c.f[s] = f;
          if (fx) { c.fx ??= {}; c.fx[s] = { ...fx }; }
        }
        return c;
      };
      const mk = (title, opts, barsArr) => {
        const p = blank();
        Object.assign(p, {
          title,
          bpm: opts.bpm ?? 108,
          base: opts.bpm ?? 108,
          tuning: opts.tuning ? [...opts.tuning] : [...std],
          capo: opts.capo ?? 0,
          room: opts.room ?? 32,
          tone: opts.tone ?? 62,
          human: opts.human ?? 52,
          buzz: opts.buzz ?? 0,
          rub: opts.rub ?? 48,
          resonate: opts.resonate ?? true,
          withBody: opts.withBody ?? true,
          hitVolume: opts.hitVolume ?? 74,
          firstString: 'wood228',
          bars: barsArr,
        });
        p.tracks[0].tuning = [...p.tuning];
        p.tracks[0].capo = p.capo;
        p.tracks[0].withBody = p.withBody;
        p.tracks[0].hitVolume = p.hitVolume;
        p.tracks[0].firstString = 'wood228';
        p.tracks[0].bars = barsArr;
        return validate(clone(p));
      };

      const b01_1 = bar(4, 4), b01_2 = bar(4, 4), b01_3 = bar(4, 4);
      for (let k = 0; k < 8; k++) b01_1.cols[k * 480] = col('pick', 80, [[0, 3, { len: 480 }]]);
      b01_2.cols = {};
      for (let k = 0; k < 8; k++) {
        const ns = [[0, k % 2 === 0 ? 0 : 2, { len: 480 }]];
        if (k % 4 === 0) ns.push([4, 0, { len: 1920 }]);
        b01_2.cols[k * 480] = col('pick', 82, ns);
      }
      const arpSeq = [[5, 0], [3, 2], [2, 0], [1, 0], [0, 0], [1, 0], [2, 0], [3, 2]];
      for (let k = 0; k < 8; k++) b01_3.cols[k * 480] = col('pick', 78, [[arpSeq[k][0], arpSeq[k][1], { len: 480 }]]);
      const p01 = mk('Repeated Plucks', { bpm: 112 }, [b01_1, b01_2, b01_3]);

      const b02_1 = bar(4, 4), b02_2 = bar(4, 4), b02_3 = bar(4, 4);
      const vels = [36, 48, 60, 72, 84, 96, 106, 116];
      for (let k = 0; k < 8; k++) b02_1.cols[k * 480] = col('pick', vels[k], [[0, 5, { len: 480 }], [4, 0, { len: 480 }]]);
      const phraseFrets = [[0, 0], [1, 3], [0, 2], [0, 5]];
      for (let k = 0; k < 4; k++) {
        b02_2.cols[k * 960] = col('pick', 84, [[phraseFrets[k][0], phraseFrets[k][1], { len: 960, nail: 0 }], [5, 0, { len: 960, nail: 0 }]]);
        b02_3.cols[k * 960] = col('pick', 84, [[phraseFrets[k][0], phraseFrets[k][1], { len: 960, nail: 100 }], [5, 0, { len: 960, nail: 100 }]]);
      }
      const p02 = mk('Touch & Dynamics', { bpm: 96 }, [b02_1, b02_2, b02_3]);

      const b03_1 = bar(4, 4), b03_2 = bar(4, 4), b03_3 = bar(4, 4);
      b03_1.cols[0] = col('pick', 74, [[0, 7, { len: 960 }], [5, 0, { len: 3840 }]]);
      b03_1.cols[960] = col('pick', 80, [[0, 10, { len: 960 }]]);
      b03_1.cols[1920] = col('pick', 86, [[0, 12, { len: 1920, vib: true }], [4, 2, { len: 1920 }]]);
      b03_2.cols[0] = col('pick', 78, [[0, 14, { len: 960 }], [4, 3, { len: 3840 }]]);
      b03_2.cols[960] = col('pick', 72, [[1, 12, { len: 960 }]]);
      b03_2.cols[1920] = col('pick', 70, [[0, 7, { len: 960 }]]);
      b03_2.cols[2880] = col('pick', 64, [[1, 8, { len: 960 }]]);
      b03_3.cols[0] = col('pick', 76, [[0, 0, { len: 1920 }], [1, 0, { len: 1920 }], [2, 0, { len: 1920 }], [5, 0, { len: 3840 }]]);
      b03_3.cols[1920] = col('pick', 68, [[0, 5, { len: 1920 }], [2, 4, { len: 1920 }]]);
      const p03 = mk('High Melody Sustain', { bpm: 84 }, [b03_1, b03_2, b03_3]);

      const b04_1 = bar(4, 4), b04_2 = bar(4, 4), b04_3 = bar(4, 4);
      b04_1.cols[0] = col('down', 86, [[5, 0, { len: 1920 }], [4, 2, { len: 1920 }], [3, 2, { len: 1920 }], [2, 0, { len: 1920 }], [1, 0, { len: 1920 }], [0, 2, { len: 1920 }]]);
      b04_1.cols[1920] = col('down', 82, [[5, 3, { len: 1920 }], [4, 2, { len: 1920 }], [3, 0, { len: 1920 }], [2, 0, { len: 1920 }], [1, 3, { len: 1920 }], [0, 3, { len: 1920 }]]);
      b04_2.cols[0] = col('down', 84, [[4, 3, { len: 1920 }], [3, 2, { len: 1920 }], [2, 0, { len: 1920 }], [1, 3, { len: 1920 }], [0, 0, { len: 1920 }]]);
      b04_2.cols[1920] = col('down', 80, [[3, 0, { len: 1920 }], [2, 2, { len: 1920 }], [1, 3, { len: 1920 }], [0, 3, { len: 1920 }]]);
      for (let k = 0; k < 8; k++) {
        const ns = [];
        if (k % 2 === 0) ns.push([k % 4 === 0 ? 5 : 4, k % 4 === 0 ? 0 : 2, { len: 960 }]);
        if (k % 2 === 1 || k === 0 || k === 4) ns.push([k % 3 === 0 ? 0 : 1, k % 2 === 0 ? 0 : 3, { len: 480 }]);
        b04_3.cols[k * 480] = col('pick', 80, ns);
      }
      const p04 = mk('Open Chords & Bass', { bpm: 98 }, [b04_1, b04_2, b04_3]);

      const OPEN_C = [60, 55, 50, 45, 43, 36];
      const b05_1 = bar(4, 4), b05_2 = bar(4, 4), b05_3 = bar(4, 4);
      b05_1.cols[0] = col('pick', 84, [[0, 0, { len: 960 }], [5, 0, { len: 3840 }]]);
      b05_1.cols[960] = col('pick', 80, [[1, 0, { len: 960 }]]);
      b05_1.cols[1920] = col('pick', 86, [[0, 2, { len: 960 }], [4, 0, { len: 1920 }]]);
      b05_1.cols[2880] = col('pick', 78, [[0, 0, { len: 960 }], [2, 0, { len: 960 }]]);
      b05_2.cols[0] = col('down', 88, [[5, 0, { len: 1920 }], [4, 0, { len: 1920 }], [3, 0, { len: 1920 }], [2, 0, { len: 1920 }], [1, 0, { len: 1920 }], [0, 0, { len: 1920 }]]);
      b05_2.cols[1920] = col('pick', 84, [[0, 4, { len: 960 }], [4, 2, { len: 1920 }]]);
      b05_2.cols[2880] = col('pick', 82, [[0, 0, { len: 960 }], [1, 2, { len: 960 }]]);
      b05_3.cols[0] = col('pick', 80, [[0, 0, { len: 1920 }], [1, 0, { len: 1920 }], [3, 2, { len: 1920 }], [5, 0, { len: 3840 }]]);
      b05_3.cols[1920] = col('pick', 76, [[0, 1, { len: 960 }], [2, 2, { len: 960 }]]);
      b05_3.cols[2880] = col('pick', 74, [[0, 0, { len: 960 }], [4, 0, { len: 960 }]]);
      const p05 = mk('Special Tuning Open C (S1 C4)', { bpm: 92, tuning: OPEN_C }, [b05_1, b05_2, b05_3]);

      const b06_1 = bar(4, 4), b06_2 = bar(4, 4), b06_3 = bar(4, 4);
      b06_1.cols[0] = col('pick', 84, [[5, 3, { len: 960 }], [4, 5, { len: 960 }], [3, 5, { len: 960 }], [2, 4, { len: 960 }]]);
      b06_1.cols[960] = col('pick', 86, [[5, 7, { len: 960 }], [4, 9, { len: 960 }], [3, 9, { len: 960 }], [2, 8, { len: 960 }]]);
      b06_1.cols[1920] = col('pick', 82, [[5, 5, { len: 960, hold: 'lift' }], [4, 7, { len: 960, hold: 'lift' }], [2, 6, { len: 960 }]]);
      b06_1.cols[2880] = col('pick', 80, [[5, 2, { len: 960 }], [4, 4, { len: 960 }], [2, 2, { len: 960 }]]);
      b06_2.cols[0] = col('down', 88, [[5, 0, { len: 3840 }], [4, 2, { len: 3840 }], [3, 2, { len: 3840 }], [2, 0, { len: 3840 }], [1, 0, { len: 3840 }], [0, 0, { len: 3840 }]]);
      b06_2.hits = [[960, 90, 'pm', 2, 0], [1920, 86, 'body', 1, 1], [2880, 84, 'tap', 2, 2]];
      b06_3.cols[0] = col('pick', 86, [[5, 0, { len: 960 }], [1, 0, { len: 480 }]]);
      b06_3.cols[480] = col('pick', 82, [[1, 3, { len: 480, link: 'hammer' }]]);
      b06_3.cols[960] = col('pick', 84, [[0, 2, { len: 480 }]]);
      b06_3.cols[1440] = col('pick', 80, [[0, 0, { len: 480, link: 'pull' }]]);
      b06_3.cols[1920] = col('down', 86, [[4, 2, { len: 1920 }], [3, 2, { len: 1920 }], [2, 0, { len: 1920 }], [1, 0, { len: 1920 }]]);
      b06_3.hits = [[0, 88, 'pm', 2, 0], [1920, 90, 'pm', 2, 0], [2880, 82, 'body', 1, 4]];
      const p06 = mk('Shifts, Legato & Body Hits', { bpm: 100, withBody: true }, [b06_1, b06_2, b06_3]);

      const ex = validate(clone(example()));
      ex.bars = ex.bars.slice(0, 8);
      ex.tracks.forEach(tr => { tr.bars = tr.bars.slice(0, 8); });
      const p07 = validate(clone(ex));

      const DADGAD = [62, 57, 55, 50, 45, 38];
      const b08_1 = bar(4, 4), b08_2 = bar(4, 4), b08_3 = bar(4, 4), b08_4 = bar(4, 4);
      b08_1.cols[0] = col('pick', 84, [[5, 0, { len: 1920 }], [2, 2, { len: 960 }], [0, 0, { len: 960 }]]);
      b08_1.cols[960] = col('pick', 76, [[1, 0, { len: 480 }]]);
      b08_1.cols[1440] = col('pick', 74, [[0, 4, { len: 480 }]]);
      b08_1.cols[1920] = col('pick', 82, [[4, 0, { len: 1920 }], [0, 5, { len: 960 }]]);
      b08_1.cols[2880] = col('pick', 72, [[1, 0, { len: 480 }], [2, 4, { len: 960 }]]);
      b08_1.cols[3360] = col('pick', 78, [[0, 2, { len: 480 }]]);
      b08_2.cols[0] = col('down', 88, [[5, 5, { len: 1920 }], [4, 5, { len: 1920 }], [3, 0, { len: 1920 }], [2, 0, { len: 1920 }], [1, 0, { len: 1920 }], [0, 0, { len: 1920 }]]);
      b08_2.cols[1920] = col('pick', 82, [[5, 7, { len: 1920 }], [2, 6, { len: 960 }], [0, 7, { len: 960 }]]);
      b08_2.cols[2880] = col('pick', 78, [[1, 5, { len: 960 }]]);
      b08_2.hits = [[1920, 84, 'pm', 2, 0]];
      b08_3.cols[0] = col('pick', 84, [[5, 9, { len: 960 }], [4, 9, { len: 960 }], [2, 7, { len: 960 }], [0, 9, { len: 960 }]]);
      b08_3.cols[960] = col('pick', 80, [[5, 5, { len: 960 }], [4, 5, { len: 960 }], [2, 4, { len: 960 }], [0, 5, { len: 960 }]]);
      b08_3.cols[1920] = col('pick', 86, [[5, 0, { len: 1920 }], [3, 0, { len: 1920 }], [2, 2, { len: 960 }], [0, 0, { len: 1920 }]]);
      b08_3.cols[2880] = col('pick', 76, [[2, 4, { len: 480, link: 'hammer' }]]);
      b08_3.cols[3360] = col('pick', 74, [[2, 2, { len: 480, link: 'pull' }]]);
      b08_4.cols[0] = col('down', 90, [[5, 0, { len: 3840 }], [4, 0, { len: 3840 }], [3, 0, { len: 3840 }], [2, 2, { len: 3840 }], [1, 0, { len: 3840 }], [0, 0, { len: 3840 }]]);
      b08_4.hits = [[0, 86, 'pm', 2, 0], [1920, 78, 'body', 1, 1]];
      const p08 = mk('Holdout DADGAD Etude', { bpm: 94, tuning: DADGAD, withBody: true }, [b08_1, b08_2, b08_3, b08_4]);

      const suite = [
        ['01_repeated_plucks', p01],
        ['02_touch_and_dynamics', p02],
        ['03_high_melody_sustain', p03],
        ['04_open_chords_and_bass', p04],
        ['05_special_tuning_c4_dadgad', p05],
        ['06_shifts_legato_and_hits', p06],
        ['07_complex_fingerstyle_piece', p07],
        ['08_unseen_holdout_duo', p08],
      ];

      async function renderOne(p, diagLayer = null) {
        const sr = 48000;
        const proj = validate(clone(p));
        if (diagLayer) proj._wood228Diag = { layer: diagLayer };
        const clock = timing(proj);
        const evs = arrangeAll(proj, clock, 0);
        const quarantined = evs
          .filter(e => e.s < 6 && !e.fx.model && !e.fx.dead && e.fx.pitch == null && typeof e.id === 'string' && WOOD228_QUARANTINED.has(e.id))
          .map(e => e.id);
        const frames = Math.ceil((clock.time + 1.15) * sr);
        const octx = new OfflineAudioContext(2, frames, sr);
        const b = bus(octx, proj);
        if (typeof phraseGain === 'function') phraseGain(proj, clock, b, 0.02, 0);
        const bufs = await Promise.all(evs.map(eventAudio));
        evs.forEach((e, i) => voice(octx, b, e, bufs[i], 0.02));
        const res = await octx.startRendering();
        const L = res.getChannelData(0);
        const R = res.getChannelData(1);
        const out = new Float32Array(frames * 2);
        for (let i = 0; i < frames; i++) {
          out[i * 2] = L[i];
          out[i * 2 + 1] = R[i];
        }
        const bytes = new Uint8Array(out.buffer);
        const parts = [];
        for (let i = 0; i < bytes.length; i += 0x8000) {
          parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
        }
        const strEvs = evs.filter(e => e.s < 6 && !e.fx.model);
        const bar7Takes = strEvs
          .filter(e => e.at >= 17.2 && e.at <= 18.8)
          .map(e => ({ at: +e.at.toFixed(3), s: e.s, f: e.f, v: Math.round(e.velocity || 0), id: e.id, sweep: !!e.sweep, up: !!e.fx?.up, edge: e.fx?.edge != null ? +e.fx.edge.toFixed(3) : null }));
        return {
          f32B64: btoa(parts.join('')),
          frames,
          sr,
          quarantined,
          uniqueTakes: new Set(strEvs.map(e => e.id)).size,
          totalNotes: strEvs.length,
          bar7Takes,
        };
      }

      const results = { passages: {}, layers: {} };
      for (const [id, proj] of suite) {
        results.passages[id] = await renderOne(proj, null);
        if (requestedLayers.includes(id)) {
          results.layers[id] = {};
          for (const layer of layerNames) {
            results.layers[id][layer] = await renderOne(proj, layer);
          }
        }
      }
      const r1 = results.passages['01_repeated_plucks'];
      const r2 = await renderOne(p01, null);
      results._detSameB64 = r1.f32B64 === r2.f32B64;
      results._detR2B64 = r2.f32B64;
      return results;
    }, { requestedLayers: layerPassages, layerNames: DIAG_LAYERS });

    if (errors.length) throw new Error('Page errors: ' + errors.join('; '));

    let detMaxAbsDiff = 0;
    {
      const b1 = Buffer.from(rendered.passages['01_repeated_plucks'].f32B64, 'base64');
      const b2 = Buffer.from(rendered._detR2B64, 'base64');
      const f1 = new Float32Array(b1.buffer, b1.byteOffset, Math.floor(b1.byteLength / 4));
      const f2 = new Float32Array(b2.buffer, b2.byteOffset, Math.floor(b2.byteLength / 4));
      const n = Math.min(f1.length, f2.length);
      for (let i = 0; i < n; i++) detMaxAbsDiff = Math.max(detMaxAbsDiff, Math.abs(f1[i] - f2[i]));
    }

    const summary = {
      fixedGain: FIXED_GAIN,
      deterministicBitIdentical: rendered._detSameB64,
      detMaxAbsDiff: +detMaxAbsDiff.toExponential(3),
      passages: {},
    };

    for (const meta of PASSAGES) {
      const r = rendered.passages[meta.id];
      const { L, R } = decodeB64Stereo(r.f32B64, r.frames, FIXED_GAIN);
      fs.writeFileSync(path.join(outDir, `${meta.id}.wav`), encodeWav16Stereo(L, R, r.sr));
      const stats = analyzeStereo(L, R, r.sr);
      const entry = {
        durationSec: stats.durationSec,
        rmsDb: stats.rmsDb,
        gatedRmsDb: stats.gatedRmsDb,
        peak: stats.peak,
        peakDb: stats.peakDb,
        crestDb: stats.crestDb,
        clipCount: stats.clipCount,
        presToWoodDb: stats.presToWoodDb,
        glareToWoodDb: stats.glareToWoodDb,
        airToGlareDb: stats.airToGlareDb,
        lowMidToWoodDb: stats.lowMidToWoodDb,
        subToWoodDb: stats.subToWoodDb,
        hfToAllDb: stats.hfToAllDb,
        quarantinedCount: r.quarantined.length,
        uniqueTakes: r.uniqueTakes,
        totalNotes: r.totalNotes,
      };
      if (meta.id === '02_touch_and_dynamics') {
        const ppRms = rmsWindow(stats.mono, r.sr, 0.02, 0.32);
        const ffRms = rmsWindow(stats.mono, r.sr, 2.21, 2.50);
        entry.ppToFfRangeDb = +(20 * Math.log10(Math.max(1e-9, ffRms) / Math.max(1e-9, ppRms))).toFixed(2);
        const bFlesh = bandPowers(stats.mono, r.sr, Math.floor(2.52 * r.sr), Math.floor(4.95 * r.sr));
        const bNail = bandPowers(stats.mono, r.sr, Math.floor(5.02 * r.sr), Math.floor(7.45 * r.sr));
        const fHf = (bFlesh.glare + bFlesh.air) / Math.max(1e-12, bFlesh.wood);
        const nHf = (bNail.glare + bNail.air) / Math.max(1e-12, bNail.wood);
        entry.fleshVsNailHfDeltaDb = +(10 * Math.log10(Math.max(1e-12, nHf) / Math.max(1e-12, fHf))).toFixed(2);
      }
      if (meta.id === '03_high_melody_sustain') {
        const bEarly = bandPowers(stats.mono, r.sr, Math.floor(1.45 * r.sr), Math.floor(1.56 * r.sr));
        const bMid = bandPowers(stats.mono, r.sr, Math.floor(1.68 * r.sr), Math.floor(1.98 * r.sr));
        const bLate = bandPowers(stats.mono, r.sr, Math.floor(2.00 * r.sr), Math.floor(2.55 * r.sr));
        const rEarly = (bEarly.glare + bEarly.air) / Math.max(1e-12, bEarly.wood + bEarly.lowMid);
        const rMid = (bMid.glare + bMid.air) / Math.max(1e-12, bMid.wood + bMid.lowMid);
        const rLate = (bLate.glare + bLate.air) / Math.max(1e-12, bLate.wood + bLate.lowMid);
        entry.highNoteEarlyToMidDropDb = +(10 * Math.log10(Math.max(1e-12, rEarly) / Math.max(1e-12, rMid))).toFixed(2);
        entry.highNoteMidToLateDropDb = +(10 * Math.log10(Math.max(1e-12, rMid) / Math.max(1e-12, rLate))).toFixed(2);
        entry.highNoteTotalHfDropDb = +(10 * Math.log10(Math.max(1e-12, rEarly) / Math.max(1e-12, rLate))).toFixed(2);
      }
      if (meta.id === '07_complex_fingerstyle_piece') {
        // Bar 7 (88 BPM): j=5 soft upstroke (~18.09s) vs j=6 accented v=98 downstrum (~18.43s)
        const softUpRms = rmsWindow(stats.mono, r.sr, 18.07, 18.40);
        const accentDownRms = rmsWindow(stats.mono, r.sr, 18.42, 18.74);
        const bUp = bandPowers(stats.mono, r.sr, Math.floor(18.07 * r.sr), Math.floor(18.40 * r.sr));
        const bDown = bandPowers(stats.mono, r.sr, Math.floor(18.42 * r.sr), Math.floor(18.74 * r.sr));
        const hfUp = bUp.glare + bUp.air;
        const hfDown = bDown.glare + bDown.air;
        entry.bar7UpToDownRmsJumpDb = +(20 * Math.log10(Math.max(1e-9, accentDownRms) / Math.max(1e-9, softUpRms))).toFixed(2);
        entry.bar7UpToDownHfJumpDb = +(10 * Math.log10(Math.max(1e-12, hfDown) / Math.max(1e-12, hfUp))).toFixed(2);
        entry.bar7WindowGlareToWoodDb = +(10 * Math.log10(Math.max(1e-12, bDown.glare) / Math.max(1e-12, bDown.wood))).toFixed(2);
        entry.bar7Takes = r.bar7Takes;
      }
      summary.passages[meta.id] = entry;
      console.log(`  ${meta.id}: gatedRMS=${entry.gatedRmsDb}dB peak=${entry.peakDb}dB glare/wood=${entry.glareToWoodDb}dB pres/wood=${entry.presToWoodDb}dB takes=${entry.uniqueTakes}/${entry.totalNotes} Q=${entry.quarantinedCount}`);
    }

    fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify(summary, null, 2) + '\n');

    if (layerPassages.length) {
      const layerRoot = path.join(outDir, 'layers');
      fs.mkdirSync(layerRoot, { recursive: true });
      const layerMetrics = {};
      for (const pid of layerPassages) {
        if (!rendered.layers[pid]) continue;
        const pDir = path.join(layerRoot, pid);
        fs.mkdirSync(pDir, { recursive: true });
        layerMetrics[pid] = {};
        for (const layer of DIAG_LAYERS) {
          const lr = rendered.layers[pid][layer];
          const { L, R } = decodeB64Stereo(lr.f32B64, lr.frames, FIXED_GAIN);
          fs.writeFileSync(path.join(pDir, `${layer}.wav`), encodeWav16Stereo(L, R, lr.sr));
          const st = analyzeStereo(L, R, lr.sr);
          layerMetrics[pid][layer] = {
            rmsDb: st.rmsDb,
            gatedRmsDb: st.gatedRmsDb,
            peakDb: st.peakDb,
            crestDb: st.crestDb,
            presToWoodDb: st.presToWoodDb,
            glareToWoodDb: st.glareToWoodDb,
            lowMidToWoodDb: st.lowMidToWoodDb,
            subToWoodDb: st.subToWoodDb,
          };
        }
      }
      fs.writeFileSync(path.join(layerRoot, 'layer-metrics.json'), JSON.stringify(layerMetrics, null, 2) + '\n');
      console.log(`Saved 7-layer diagnostics for ${layerPassages.join(', ')} -> ${layerRoot}`);
    }
    console.log(`Saved ${PASSAGES.length} WAVs + metrics.json -> ${outDir}`);
  } finally {
    await browser.close();
  }
}

function runBlind(baseDir, candDir, blindDir, keyFile) {
  fs.mkdirSync(blindDir, { recursive: true });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  const key = { generatedAt: new Date().toISOString(), targetGatedRmsDb: -20.0, pairs: {} };
  const readmeLines = [
    '# Wood228 Blind A/B Listening Suite',
    '',
    'Each pair (`pair01` - `pair08`) compares two loudness-matched 48 kHz stereo renders (`_A.wav` and `_B.wav`) of the same score, seed, and sample bank.',
    'The identity of `A` and `B` is randomized independently per pair and stored separately outside this directory.',
    '',
    '| Pair | Passage | Description |',
    '|---|---|---|',
  ];

  const fixedMtime = new Date('2026-01-01T00:00:00Z');
  for (let i = 0; i < PASSAGES.length; i++) {
    const meta = PASSAGES[i];
    const pairTag = `pair${String(i + 1).padStart(2, '0')}`;
    const bWav = readWav16Stereo(path.join(baseDir, `${meta.id}.wav`));
    const cWav = readWav16Stereo(path.join(candDir, `${meta.id}.wav`));
    const sr = bWav.sr;
    const frames = Math.max(bWav.frames, cWav.frames);
    const pad = arr => {
      if (arr.length === frames) return arr;
      const o = new Float32Array(frames);
      o.set(arr);
      return o;
    };
    const bL = pad(bWav.L);
    const bR = pad(bWav.R);
    const cL = pad(cWav.L);
    const cR = pad(cWav.R);
    const targetLin = Math.pow(10, -20 / 20);
    const bRms = gatedRms(bL, bR, sr);
    const cRms = gatedRms(cL, cR, sr);
    let bGain = targetLin / Math.max(1e-6, bRms);
    let cGain = targetLin / Math.max(1e-6, cRms);
    const peakOf = (L, R, g) => {
      let pk = 0;
      for (let k = 0; k < L.length; k++) pk = Math.max(pk, Math.abs(L[k] * g), Math.abs(R[k] * g));
      return pk;
    };
    const maxPk = Math.max(peakOf(bL, bR, bGain), peakOf(cL, cR, cGain));
    if (maxPk > 0.94) {
      const trim = 0.94 / maxPk;
      bGain *= trim;
      cGain *= trim;
    }
    const scaleCopy = (L, R, g) => {
      const oL = new Float32Array(frames);
      const oR = new Float32Array(frames);
      for (let k = 0; k < frames; k++) {
        oL[k] = L[k] * g;
        oR[k] = R[k] * g;
      }
      return [oL, oR];
    };
    const [bSL, bSR] = scaleCopy(bL, bR, bGain);
    const [cSL, cSR] = scaleCopy(cL, cR, cGain);

    const candIsA = crypto.randomInt(0, 2) === 1;
    const aPath = path.join(blindDir, `${pairTag}_A.wav`);
    const bPath = path.join(blindDir, `${pairTag}_B.wav`);
    fs.writeFileSync(aPath, encodeWav16Stereo(candIsA ? cSL : bSL, candIsA ? cSR : bSR, sr));
    fs.writeFileSync(bPath, encodeWav16Stereo(candIsA ? bSL : cSL, candIsA ? bSR : cSR, sr));
    fs.utimesSync(aPath, fixedMtime, fixedMtime);
    fs.utimesSync(bPath, fixedMtime, fixedMtime);

    key.pairs[pairTag] = {
      passageId: meta.id,
      label: meta.label,
      A: candIsA ? 'candidate' : 'baseline',
      B: candIsA ? 'baseline' : 'candidate',
      baselineGainDb: +(20 * Math.log10(bGain)).toFixed(2),
      candidateGainDb: +(20 * Math.log10(cGain)).toFixed(2),
    };
    readmeLines.push(`| \`${pairTag}\` | ${meta.label} | ${meta.desc} |`);
  }

  fs.writeFileSync(path.join(blindDir, 'README.md'), readmeLines.join('\n') + '\n');
  fs.writeFileSync(keyFile, JSON.stringify(key, null, 2) + '\n');
  console.log(`Generated 8 blind A/B pairs -> ${blindDir}; key -> ${keyFile}`);
}

async function renderScoreWindow(browser, htmlPath, scoreObj, startSec, durationSec) {
  const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 720 } });
  try {
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load', timeout: 120000 });
    return await page.evaluate(async ({ rawScore, fromSec, durSec }) => {
      context();
      const sr = 48000;
      const lead = 0.02;
      const proj = validate(clone(rawScore));
      const clock = timing(proj);
      if (fromSec >= clock.time) {
        throw new Error(`Requested --start (${fromSec}s) exceeds score duration (${clock.time.toFixed(2)}s)`);
      }
      const span = Math.max(0.5, Math.min(durSec, clock.time - fromSec + 0.8));
      const renderEnd = fromSec + span + 0.35;
      // Render from score time 0 so sustaining notes, re-pluck memory, modal coupling,
      // and room reverberation crossing `fromSec` remain acoustically intact.
      const evs = arrangeAll(proj, clock, 0).filter(e => e.at < renderEnd);
      const totalFrames = Math.ceil((lead + renderEnd) * sr);
      const octx = new OfflineAudioContext(2, totalFrames, sr);
      const b = bus(octx, proj);
      if (typeof phraseGain === 'function') phraseGain(proj, clock, b, lead, 0);
      const bufs = await Promise.all(evs.map(eventAudio));
      evs.forEach((e, i) => voice(octx, b, e, bufs[i], lead));
      const res = await octx.startRendering();
      const i0 = Math.max(0, Math.round((lead + fromSec) * sr));
      const frames = Math.max(1, Math.min(totalFrames - i0, Math.round(span * sr)));
      const L = res.getChannelData(0);
      const R = res.getChannelData(1);
      const out = new Float32Array(frames * 2);
      for (let i = 0; i < frames; i++) {
        out[i * 2] = L[i0 + i];
        out[i * 2 + 1] = R[i0 + i];
      }
      const bytes = new Uint8Array(out.buffer);
      const parts = [];
      for (let i = 0; i < bytes.length; i += 0x8000) {
        parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
      }
      return { f32B64: btoa(parts.join('')), frames, sr };
    }, { rawScore: scoreObj, fromSec: startSec, durSec: durationSec });
  } finally {
    await page.close();
  }
}

async function decodeAnyAudio(browser, htmlPath, audioPath, offsetSec, durationSec) {
  if (path.extname(audioPath).toLowerCase() === '.wav') {
    const w = readWav16Stereo(audioPath);
    const i0 = Math.max(0, Math.floor(offsetSec * w.sr));
    if (i0 >= w.frames) throw new Error(`--ref-offset (${offsetSec}s) exceeds WAV duration (${(w.frames / w.sr).toFixed(2)}s)`);
    const n = Math.min(w.frames - i0, Math.floor(durationSec * w.sr));
    return { L: w.L.subarray(i0, i0 + n), R: w.R.subarray(i0, i0 + n), sr: w.sr, frames: n };
  }
  const b64 = fs.readFileSync(audioPath).toString('base64');
  const page = await browser.newPage({ offline: true, viewport: { width: 800, height: 600 } });
  try {
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load', timeout: 120000 });
    const dec = await page.evaluate(async ({ audioB64, offSec, durSec }) => {
      const bin = atob(audioB64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const AC = window.AudioContext || window.webkitAudioContext;
      const ac = new AC({ sampleRate: 48000 });
      const buf = await ac.decodeAudioData(bytes.buffer.slice(0));
      const sr = buf.sampleRate;
      const i0 = Math.max(0, Math.floor(offSec * sr));
      if (i0 >= buf.length) {
        await ac.close().catch(() => {});
        throw new Error(`--ref-offset (${offSec}s) exceeds reference audio duration (${(buf.length / sr).toFixed(2)}s)`);
      }
      const n = Math.max(1, Math.min(buf.length - i0, Math.floor(durSec * sr)));
      const L = buf.getChannelData(0);
      const R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
      const out = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        out[i * 2] = L[i0 + i];
        out[i * 2 + 1] = R[i0 + i];
      }
      await ac.close().catch(() => {});
      const u8 = new Uint8Array(out.buffer);
      const parts = [];
      for (let i = 0; i < u8.length; i += 0x8000) {
        parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)));
      }
      return { f32B64: btoa(parts.join('')), frames: n, sr };
    }, { audioB64: b64, offSec: offsetSec, durSec: durationSec });
    const { L, R } = decodeB64Stereo(dec.f32B64, dec.frames, 1.0);
    return { L, R, sr: dec.sr, frames: dec.frames };
  } finally {
    await page.close();
  }
}

async function runRef(args) {
  const refAudio = path.resolve(args['ref-audio']);
  const refScore = path.resolve(args['ref-score']);
  const baseHtml = path.resolve(args['baseline-html']);
  const candHtml = path.resolve(args['candidate-html']);
  const outDir = path.resolve(args.out);
  const startSec = Number(args.start ?? 0);
  const durationSec = Number(args.duration ?? 16);
  const refOffset = Number(args['ref-offset'] ?? startSec);
  if (!Number.isFinite(startSec) || startSec < 0 || !Number.isFinite(durationSec) || durationSec <= 0 || !Number.isFinite(refOffset) || refOffset < 0) {
    throw new Error(`Invalid window params: start=${args.start} duration=${args.duration} ref-offset=${args['ref-offset']}`);
  }

  fs.mkdirSync(outDir, { recursive: true });
  const scoreObj = JSON.parse(fs.readFileSync(refScore, 'utf8'));
  const browser = await launchBrowser();
  try {
    const refDec = await decodeAnyAudio(browser, candHtml, refAudio, refOffset, durationSec);
    const baseRaw = await renderScoreWindow(browser, baseHtml, scoreObj, startSec, durationSec);
    const candRaw = await renderScoreWindow(browser, candHtml, scoreObj, startSec, durationSec);

    const baseDec = decodeB64Stereo(baseRaw.f32B64, baseRaw.frames, FIXED_GAIN);
    const candDec = decodeB64Stereo(candRaw.f32B64, candRaw.frames, FIXED_GAIN);

    const [R, A, B] = loudnessMatchGroup([
      { L: refDec.L, R: refDec.R, sr: refDec.sr },
      { L: baseDec.L, R: baseDec.R, sr: baseRaw.sr },
      { L: candDec.L, R: candDec.R, sr: candRaw.sr },
    ], -20.0);

    fs.writeFileSync(path.join(outDir, 'R_reference.wav'), encodeWav16Stereo(R.L, R.R, refDec.sr));
    fs.writeFileSync(path.join(outDir, 'A_baseline.wav'), encodeWav16Stereo(A.L, A.R, baseRaw.sr));
    fs.writeFileSync(path.join(outDir, 'B_candidate.wav'), encodeWav16Stereo(B.L, B.R, candRaw.sr));

    const stR = analyzeStereo(R.L, R.R, refDec.sr);
    const stA = analyzeStereo(A.L, A.R, baseRaw.sr);
    const stB = analyzeStereo(B.L, B.R, candRaw.sr);
    const pick = st => ({
      durationSec: st.durationSec,
      gatedRmsDb: st.gatedRmsDb,
      peakDb: st.peakDb,
      crestDb: st.crestDb,
      subToWoodDb: st.subToWoodDb,
      lowMidToWoodDb: st.lowMidToWoodDb,
      presToWoodDb: st.presToWoodDb,
      glareToWoodDb: st.glareToWoodDb,
      airToGlareDb: st.airToGlareDb,
      hfToAllDb: st.hfToAllDb,
    });
    const report = {
      generatedAt: new Date().toISOString(),
      window: { startSec, durationSec, refOffset },
      scoreTitle: scoreObj.title || path.basename(refScore),
      notes: 'Interpret broadband spectral tilt alongside microphone/mastering color of R; prioritize crest factor, dynamic contrast, and sustain balance rather than overfitting EQ to one recording.',
      R_reference: pick(stR),
      A_baseline: pick(stA),
      B_candidate: pick(stB),
      deltaVsR: {
        crestA: +(stA.crestDb - stR.crestDb).toFixed(2),
        crestB: +(stB.crestDb - stR.crestDb).toFixed(2),
        glareToWoodA: +(stA.glareToWoodDb - stR.glareToWoodDb).toFixed(2),
        glareToWoodB: +(stB.glareToWoodDb - stR.glareToWoodDb).toFixed(2),
        presToWoodA: +(stA.presToWoodDb - stR.presToWoodDb).toFixed(2),
        presToWoodB: +(stB.presToWoodDb - stR.presToWoodDb).toFixed(2),
      },
    };
    fs.writeFileSync(path.join(outDir, 'ref-report.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(`Saved R/A/B reference comparison -> ${outDir}`);
  } finally {
    await browser.close();
  }
}

(async () => {
  const args = parseArgs(process.argv);
  if (args.mode === 'render') {
    const layers = args.layers ? args.layers.split(',').map(s => s.trim()).filter(Boolean) : [];
    await runRender(path.resolve(args.html), path.resolve(args.out), layers);
  } else if (args.mode === 'blind') {
    runBlind(path.resolve(args.baseline), path.resolve(args.candidate), path.resolve(args['blind-dir']), path.resolve(args['key-file']));
  } else if (args.mode === 'ref') {
    await runRef(args);
  } else {
    console.error('Usage: node tools/wood228-eval.cjs --mode render|blind|ref ...');
    process.exit(1);
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
