#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const {
  readWav,
  writeWav,
  resampleLinear,
  createRenderer,
  resolveDefaultHtmlPath,
} = require('../packages/ai/render-offline.js');
const {
  fftReal,
  analyzeReferenceAudio,
  diffAudio,
} = require('../packages/ai/audio-diff.js');

function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

function makeBar(cols = {}, hits = []) {
  return {
    n: 4,
    d: 4,
    len: 3840,
    cols,
    hits,
    name: '',
    tempo: [],
  };
}

function makeCol(notes, { mode = 'pick', v = 86 } = {}) {
  const f = [null, null, null, null, null, null];
  const fx = {};
  for (const n of notes) {
    f[n.s] = n.f;
    if (n.fx) fx[n.s] = { ...n.fx };
  }
  return Object.keys(fx).length ? { mode, v, f, fx } : { mode, v, f };
}

/**
 * Build a 2-bar fingerstyle score with:
 * - Bass (E2=40, A2=45, D3=50)
 * - Melody (G4=67, B4=71, E4=64, F#4=66, G4=67)
 * - 12th-fret natural harmonic (E5=76 on string 0, bar 2 beat 2)
 * - PM palm kicks (bar 1 beat 1 & bar 2 beat 1)
 */
function buildFingerstyleScore() {
  const bar1 = makeBar(
    {
      0: makeCol([{ s: 5, f: 0, fx: { len: 1920 } }], { v: 88 }), // E2 (MIDI 40)
      960: makeCol([{ s: 0, f: 3, fx: { len: 960 } }], { v: 92 }), // G4 (MIDI 67)
      1920: makeCol(
        [
          { s: 4, f: 0, fx: { len: 1920 } }, // A2 (MIDI 45)
          { s: 0, f: 7, fx: { len: 960 } },  // B4 (MIDI 71)
        ],
        { v: 90 }
      ),
      2880: makeCol([{ s: 0, f: 0, fx: { len: 960 } }], { v: 86 }), // E4 (MIDI 64)
    },
    [
      [0, 112, 'pm', 2, 0], // PM palm kick on bar 1 beat 1
    ]
  );

  const bar2 = makeBar(
    {
      0: makeCol([{ s: 5, f: 0, fx: { len: 1920 } }], { v: 88 }), // E2 (MIDI 40)
      960: makeCol(
        [
          {
            s: 0,
            f: 12,
            fx: { len: 1440, pitch: 76, touch: 12, harmonicType: 1 }, // 12th-fret N.H. -> E5 (MIDI 76)
          },
        ],
        { v: 94 }
      ),
      1920: makeCol(
        [
          { s: 3, f: 0, fx: { len: 1920 } }, // D3 (MIDI 50)
          { s: 0, f: 2, fx: { len: 960 } },  // F#4 (MIDI 66)
        ],
        { v: 88 }
      ),
      2880: makeCol([{ s: 0, f: 3, fx: { len: 960 } }], { v: 86 }), // G4 (MIDI 67)
    },
    [
      [0, 112, 'pm', 2, 0], // PM palm kick on bar 2 beat 1
    ]
  );

  return {
    format: 'genmu2',
    title: 'AI Audio Diff Verification Etude',
    bpm: 120,
    base: 120,
    tuning: [64, 59, 55, 50, 45, 40],
    capo: 0,
    tone: 62,
    room: 37,
    human: 20, // Low humanization for deterministic score timing while keeping realistic wood228 tone
    withBody: true,
    pmBass: false,
    pmLevel: 68, // Unity palm-kick level
    hitVolume: 82,
    firstString: 'wood228',
    bars: [bar1, bar2],
  };
}

/**
 * Helper to construct a custom WAV Buffer with extra JUNK/LIST/fact chunks and arbitrary format.
 */
function buildCustomWavBuffer({ sampleRate, channels, bitsPerSample, audioFormat, samplesPerChannel, extraChunks = true }) {
  const frames = samplesPerChannel[0].length;
  const bytesPerSample = bitsPerSample >> 3;
  const blockAlign = channels * bytesPerSample;
  const dataSize = frames * blockAlign;

  const chunks = [];
  if (extraChunks) {
    // JUNK chunk with odd size (tests word-alignment padding!)
    const junkBody = Buffer.from('ABCDE', 'ascii');
    const junkHeader = Buffer.alloc(8);
    junkHeader.write('JUNK', 0, 4, 'ascii');
    junkHeader.writeUInt32LE(junkBody.length, 4);
    chunks.push(junkHeader, junkBody, Buffer.alloc(1)); // 1 pad byte

    // LIST chunk
    const listBody = Buffer.from('INFOINAM\x06\x00\x00\x00Genmu\x00', 'binary');
    const listHeader = Buffer.alloc(8);
    listHeader.write('LIST', 0, 4, 'ascii');
    listHeader.writeUInt32LE(listBody.length, 4);
    chunks.push(listHeader, listBody);
  }

  // fmt chunk
  const fmtBody = Buffer.alloc(16);
  fmtBody.writeUInt16LE(audioFormat, 0);
  fmtBody.writeUInt16LE(channels, 2);
  fmtBody.writeUInt32LE(sampleRate, 4);
  fmtBody.writeUInt32LE(sampleRate * blockAlign, 8);
  fmtBody.writeUInt16LE(blockAlign, 12);
  fmtBody.writeUInt16LE(bitsPerSample, 14);
  const fmtHeader = Buffer.alloc(8);
  fmtHeader.write('fmt ', 0, 4, 'ascii');
  fmtHeader.writeUInt32LE(fmtBody.length, 4);
  chunks.push(fmtHeader, fmtBody);

  if (extraChunks) {
    // fact chunk
    const factHeader = Buffer.alloc(12);
    factHeader.write('fact', 0, 4, 'ascii');
    factHeader.writeUInt32LE(4, 4);
    factHeader.writeUInt32LE(frames, 8);
    chunks.push(factHeader);
  }

  // data chunk
  const dataHeader = Buffer.alloc(8);
  dataHeader.write('data', 0, 4, 'ascii');
  dataHeader.writeUInt32LE(dataSize, 4);
  const dataBody = Buffer.alloc(dataSize);
  let pos = 0;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const v = Math.max(-1, Math.min(1, samplesPerChannel[ch][i]));
      if (audioFormat === 3 && bitsPerSample === 32) {
        dataBody.writeFloatLE(v, pos);
      } else if (audioFormat === 1 && bitsPerSample === 16) {
        dataBody.writeInt16LE(Math.round(v * 32767), pos);
      } else if (audioFormat === 1 && bitsPerSample === 24) {
        let q = Math.round(v * 8388607);
        if (q < 0) q += 0x1000000;
        dataBody[pos] = q & 0xff;
        dataBody[pos + 1] = (q >> 8) & 0xff;
        dataBody[pos + 2] = (q >> 16) & 0xff;
      } else if (audioFormat === 1 && bitsPerSample === 32) {
        dataBody.writeInt32LE(Math.round(v * 2147483647), pos);
      }
      pos += bytesPerSample;
    }
  }
  chunks.push(dataHeader, dataBody);

  const body = Buffer.concat(chunks);
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 4, 'ascii');
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write('WAVE', 8, 4, 'ascii');
  return Buffer.concat([riff, body]);
}

function computeWaveformStats(a, b, startFrame = 0, endFrame = Math.min(a.length, b.length)) {
  const from = Math.max(0, startFrame);
  const to = Math.min(a.length, b.length, endFrame);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  let sqErr = 0;
  let maxDiff = 0;
  const count = Math.max(1, to - from);
  for (let i = from; i < to; i++) {
    const x = a[i];
    const y = b[i];
    const d = Math.abs(x - y);
    if (d > maxDiff) maxDiff = d;
    dot += x * y;
    normA += x * x;
    normB += y * y;
    sqErr += d * d;
  }
  const corr = normA > 0 && normB > 0 ? dot / Math.sqrt(normA * normB) : 0;
  const rmsDiff = Math.sqrt(sqErr / count);
  return { corr, rmsDiff, maxDiff };
}

function computeRmsWindow(samples, sampleRate, startSec, endSec) {
  const from = Math.max(0, Math.floor(startSec * sampleRate));
  const to = Math.min(samples.length, Math.floor(endSec * sampleRate));
  let sumSq = 0;
  const count = Math.max(1, to - from);
  for (let i = from; i < to; i++) {
    const v = samples[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / count);
}

/**
 * Build a 6-bar fingerstyle score (12s @ 120 BPM) with sustained bass/melody notes,
 * sympathetic resonance, room IR, and PM kicks spanning across 4s and 8s batch boundaries.
 */
function buildSixBarContinuityScore() {
  const base = buildFingerstyleScore();
  const bars = [];
  const bassFrets = [0, 3, 2, 0, 3, 0];
  const melFrets = [3, 7, 5, 2, 0, 3];
  for (let i = 0; i < 6; i++) {
    const bf = bassFrets[i];
    const mf = melFrets[i];
    // Include a long-sustaining bass+mid pair starting at beat 3 (tick 1920)
    // so string sustain rings directly across the 4.0s (bar 2->3) and 8.0s (bar 4->5) boundaries.
    bars.push(
      makeBar(
        {
          0: makeCol(
            [
              { s: 5, f: bf, fx: { len: 3840 } },
              { s: 2, f: 0, fx: { len: 1920 } },
              { s: 0, f: mf, fx: { len: 960 } },
            ],
            { v: 88 }
          ),
          960: makeCol(
            [
              { s: 3, f: 2, fx: { len: 1440 } },
              { s: 1, f: 1, fx: { len: 960 } },
            ],
            { v: 84 }
          ),
          1920: makeCol(
            [
              { s: 4, f: bf > 0 ? 2 : 0, fx: { len: 3840 } },
              { s: 1, f: 3, fx: { len: 2880 } },
              { s: 0, f: (mf + 2) % 10, fx: { len: 1920 } },
            ],
            { v: 90 }
          ),
          2880: makeCol(
            [
              { s: 2, f: 2, fx: { len: 1440 } },
              { s: 0, f: mf, fx: { len: 1920 } },
            ],
            { v: 85 }
          ),
        },
        [
          [0, 110, 'pm', 2, 0],
          [1920, 96, 'pm', 2, 0],
        ]
      )
    );
  }
  return {
    ...base,
    title: 'Batched Continuity Verification Score',
    room: 48,
    bars,
  };
}

/**
 * Build a synthetic 104-bar dense fingerstyle score (>200s @ 120 BPM, ~4,500+ events)
 * to benchmark batched OfflineAudioContext scheduling and chunked WAV transfer.
 */
function buildLongFingerstyleScore(barCount = 104) {
  const base = buildFingerstyleScore();
  const bars = [];
  const chords = [
    { bassS: 5, bassF: 0, mid: [2, 2, 0], high: [0, 3, 2, 0] },
    { bassS: 4, bassF: 3, mid: [2, 0, 1], high: [0, 3, 1, 0] },
    { bassS: 5, bassF: 3, mid: [0, 0, 0], high: [3, 2, 0, 3] },
    { bassS: 3, bassF: 0, mid: [2, 3, 2], high: [2, 0, 3, 2] },
  ];
  for (let bi = 0; bi < barCount; bi++) {
    const ch = chords[bi % chords.length];
    const cols = {};
    // 8 eighth-note columns per bar with polyphonic fingerstyle voicings (~45 events/bar)
    for (let step = 0; step < 8; step++) {
      const tick = step * 480;
      const notes = [];
      if (step === 0 || step === 4) {
        notes.push({ s: ch.bassS, f: ch.bassF, fx: { len: 1920 } });
        notes.push({ s: 3, f: ch.mid[0], fx: { len: 960 } });
        notes.push({ s: 2, f: ch.mid[1], fx: { len: 960 } });
        notes.push({ s: 1, f: ch.mid[2], fx: { len: 960 } });
        notes.push({ s: 0, f: ch.high[step === 0 ? 0 : 2], fx: { len: 960 } });
      } else if (step % 2 === 1) {
        notes.push({ s: 4, f: (bi + step) % 4, fx: { len: 960 } });
        notes.push({ s: 2, f: ch.mid[1], fx: { len: 480 } });
        notes.push({ s: 1, f: ch.mid[2], fx: { len: 480 } });
        notes.push({ s: 0, f: ch.high[step % 4], fx: { len: 480 } });
      } else {
        notes.push({ s: ch.bassS, f: ch.bassF, fx: { len: 960 } });
        notes.push({ s: 3, f: ch.mid[0], fx: { len: 960 } });
        notes.push({ s: 1, f: ch.mid[2], fx: { len: 960 } });
        notes.push({ s: 0, f: ch.high[step % 4], fx: { len: 960 } });
      }
      cols[tick] = makeCol(notes, { v: 82 + ((bi + step) % 14) });
    }
    bars.push(
      makeBar(cols, [
        [0, 108, 'pm', 2, 0],
        [1920, 100, 'pm', 2, 0],
      ])
    );
  }
  return {
    ...base,
    title: 'Synthetic 104-Bar Fingerstyle Stress Etude',
    room: 40,
    bars,
  };
}

function testWavCodecAndDsp(tmpDir) {
  console.log('[1/11] Testing pure-Node WAV codec (16/24/32 PCM + 32f + JUNK/LIST/fact) & FFT/resampler...');
  const sr = 48000;
  const n = 2400; // 50 ms
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    left[i] = 0.6 * Math.sin((2 * Math.PI * 440 * i) / sr);
    right[i] = 0.4 * Math.sin((2 * Math.PI * 880 * i) / sr);
  }

  for (const spec of [
    { audioFormat: 1, bitsPerSample: 16, channels: 1, samplesPerChannel: [left] },
    { audioFormat: 1, bitsPerSample: 24, channels: 2, samplesPerChannel: [left, right] },
    { audioFormat: 1, bitsPerSample: 32, channels: 2, samplesPerChannel: [left, right] },
    { audioFormat: 3, bitsPerSample: 32, channels: 2, samplesPerChannel: [left, right] },
  ]) {
    const buf = buildCustomWavBuffer({ sampleRate: sr, ...spec, extraChunks: true });
    const parsed = readWav(buf);
    assert.equal(parsed.sampleRate, sr);
    assert.equal(parsed.channels, spec.channels);
    assert.equal(parsed.frames, n);
    assert.ok(Math.abs(parsed.durationSec - n / sr) < 1e-6);
    let maxErr = 0;
    for (let i = 0; i < n; i++) {
      const expectL = spec.samplesPerChannel[0][i];
      const expectR = spec.channels === 2 ? spec.samplesPerChannel[1][i] : expectL;
      maxErr = Math.max(maxErr, Math.abs(parsed.stereo[0][i] - expectL), Math.abs(parsed.stereo[1][i] - expectR));
    }
    assert.ok(maxErr < 2e-4, `WAV ${spec.bitsPerSample}-bit fmt=${spec.audioFormat} maxErr=${maxErr}`);
  }

  // Test writeWav clipping + nested directory creation
  const outPath = path.join(tmpDir, 'nested', 'clip-test.wav');
  const hot = Float32Array.from([0, 0.5, 1.8, -2.5, -0.5, 0]);
  writeWav(outPath, hot, 48000);
  const back = readWav(outPath);
  assert.equal(back.frames, 6);
  assert.ok(back.mono[2] <= 1.0 && back.mono[2] > 0.99);
  assert.ok(back.mono[3] >= -1.0 && back.mono[3] < -0.99);

  // Test resampleLinear (48k -> 24k) + fftReal frequency accuracy (440 Hz sine)
  const down = resampleLinear(left, 48000, 24000);
  assert.equal(down.length, 1200);
  const spec = fftReal(down, 4096);
  let peakK = 0;
  for (let k = 1; k < spec.mag.length; k++) {
    if (spec.mag[k] > spec.mag[peakK]) peakK = k;
  }
  const peakHz = (peakK * 24000) / 4096;
  assert.ok(Math.abs(peakHz - 440) < 6, `Expected ~440 Hz peak, got ${peakHz} Hz`);
  console.log(`  WAV codec & FFT OK (440 Hz sine -> ${peakHz.toFixed(1)} Hz peak)`);
}

async function main() {
  const htmlPath = resolveDefaultHtmlPath();
  assert.ok(fs.existsSync(htmlPath), `Expected built HTML at ${htmlPath}`);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genmu-ai-audio-'));
  const renderer = createRenderer({ htmlPath });

  try {
    testWavCodecAndDsp(tmpDir);

    const score = buildFingerstyleScore();

    // 1. Render reference 2-bar fingerstyle score
    console.log('[2/11] Rendering 2-bar fingerstyle reference via warm wood228 OfflineAudioContext...');
    const refWavPath = path.join(tmpDir, 'ref.wav');
    const t0 = performance.now();
    const refRender = await renderer.renderSegment(score, {
      fromBar: 1,
      toBar: 2,
      outWavPath: refWavPath,
      padTailSec: 0.55,
    });
    const coldMs = performance.now() - t0;
    assert.ok(fs.existsSync(refWavPath), 'ref.wav should be saved');
    assert.equal(refRender.sampleRate, 48000);
    assert.ok(refRender.durationSec >= 4.4 && refRender.durationSec <= 4.8, `Unexpected durationSec=${refRender.durationSec}`);
    assert.ok(refRender.eventCount >= 8, `Expected >= 8 scheduled events, got ${refRender.eventCount}`);
    console.log(
      `  Cold launch+render: ${coldMs.toFixed(0)} ms | dur=${refRender.durationSec.toFixed(2)}s | events=${refRender.eventCount}`
    );

    // 2. Self-diff verification
    console.log('[3/11] Verifying identical self-diff (refWav vs refWav)...');
    const selfDiff = diffAudio(refWavPath, refWavPath, { project: score, fromBar: 1, toBar: 2 });
    console.log('  Self-diff metrics:', selfDiff.metrics, 'offsetMs:', selfDiff.detectedOffsetMs);
    assert.ok(selfDiff.metrics.overallScore >= 95, `Expected overallScore >= 95, got ${selfDiff.metrics.overallScore}`);
    assert.ok(selfDiff.metrics.pitchF1 >= 0.95, `Expected pitchF1 >= 0.95, got ${selfDiff.metrics.pitchF1}`);
    assert.equal(selfDiff.missingPitches.length, 0, `Expected 0 missingPitches, got ${JSON.stringify(selfDiff.missingPitches)}`);
    assert.equal(selfDiff.extraPitches.length, 0, `Expected 0 extraPitches, got ${JSON.stringify(selfDiff.extraPitches)}`);
    assert.equal(selfDiff.perBar.length, 2, 'Expected 2 perBar entries');

    // 3. Missing-note detection (delete melody G4 = MIDI 67 from bar 1 beat 2)
    console.log('[4/11] Verifying missing-note detection (delete Bar 1 Beat 2 G4 / MIDI 67)...');
    const scoreMissing = clone(score);
    delete scoreMissing.bars[0].cols[960];
    const synthMissingPath = path.join(tmpDir, 'synth-missing.wav');
    const tWarm1 = performance.now();
    await renderer.renderSegment(scoreMissing, { fromBar: 1, toBar: 2, outWavPath: synthMissingPath });
    const warmMs1 = performance.now() - tWarm1;
    const missingDiff = diffAudio(refWavPath, synthMissingPath, { project: score, fromBar: 1, toBar: 2 });
    console.log(
      `  Warm render #1: ${warmMs1.toFixed(0)} ms | score=${missingDiff.metrics.overallScore} | missing=`,
      missingDiff.missingPitches.map((p) => `${p.note}(${p.midi})@b${p.bar}:${p.beat} +${p.diffDb}dB`)
    );
    assert.ok(
      missingDiff.missingPitches.some((p) => p.midi === 67),
      `Expected deleted MIDI 67 (G4) in missingPitches, got: ${JSON.stringify(missingDiff.missingPitches)}`
    );
    const hit67 = missingDiff.missingPitches.find((p) => p.midi === 67);
    assert.equal(hit67.bar, 1, `Expected missing G4 in bar 1, got bar ${hit67.bar}`);

    // 4. Wrong-note detection (+2 semitones on bar 1 beat 3: fret 7 B4=71 -> fret 9 C#5=73)
    console.log('[5/11] Verifying wrong-note detection (+2 semitones: B4/71 -> C#5/73)...');
    const scoreWrong = clone(score);
    scoreWrong.bars[0].cols[1920].f[0] = 9; // B4 (71) -> C#5 (73)
    const synthWrongPath = path.join(tmpDir, 'synth-wrong.wav');
    const tWarm2 = performance.now();
    await renderer.renderSegment(scoreWrong, { fromBar: 1, toBar: 2, outWavPath: synthWrongPath });
    const warmMs2 = performance.now() - tWarm2;
    const wrongDiff = diffAudio(refWavPath, synthWrongPath, { project: score, fromBar: 1, toBar: 2 });
    console.log(
      `  Warm render #2: ${warmMs2.toFixed(0)} ms | score=${wrongDiff.metrics.overallScore} | missing=`,
      wrongDiff.missingPitches.map((p) => `${p.note}(${p.midi})`),
      '| extra=',
      wrongDiff.extraPitches.map((p) => `${p.note}(${p.midi})`)
    );
    assert.ok(
      wrongDiff.missingPitches.some((p) => p.midi === 71),
      `Expected missing true MIDI 71 (B4), got: ${JSON.stringify(wrongDiff.missingPitches)}`
    );
    assert.ok(
      wrongDiff.extraPitches.some((p) => p.midi === 73),
      `Expected extra wrong MIDI 73 (C#5), got: ${JSON.stringify(wrongDiff.extraPitches)}`
    );
    assert.ok(wrongDiff.nextActions.length > 0, 'Expected actionable nextActions');

    // 5. Missing PM kick detection (strip PM hits)
    console.log('[6/11] Verifying missing PM palm-kick detection...');
    const scoreNoPm = clone(score);
    scoreNoPm.bars[0].hits = [];
    scoreNoPm.bars[1].hits = [];
    const synthNoPmPath = path.join(tmpDir, 'synth-nopm.wav');
    const tWarm3 = performance.now();
    await renderer.renderSegment(scoreNoPm, { fromBar: 1, toBar: 2, outWavPath: synthNoPmPath });
    const warmMs3 = performance.now() - tWarm3;
    const noPmDiff = diffAudio(refWavPath, synthNoPmPath, { project: score, fromBar: 1, toBar: 2 });
    console.log(
      `  Warm render #3: ${warmMs3.toFixed(0)} ms | score=${noPmDiff.metrics.overallScore} | hints=`,
      noPmDiff.techniqueHints.map((h) => `${h.kind}@b${h.bar}:${h.beat}(conf=${h.confidence})`)
    );
    assert.ok(
      noPmDiff.techniqueHints.some((h) => h.kind === 'missing_pm'),
      `Expected missing_pm in techniqueHints, got: ${JSON.stringify(noPmDiff.techniqueHints)}`
    );

    // 6. Auto-alignment verification (prepend 120 ms silence to refWav)
    console.log('[7/11] Verifying auto-alignment with +120 ms prepended silence...');
    const refDecoded = readWav(refWavPath);
    const padSamples = Math.round(0.12 * refDecoded.sampleRate);
    const paddedL = new Float32Array(padSamples + refDecoded.frames);
    const paddedR = new Float32Array(padSamples + refDecoded.frames);
    paddedL.set(refDecoded.stereo[0], padSamples);
    paddedR.set(refDecoded.stereo[1], padSamples);
    const refPaddedPath = path.join(tmpDir, 'ref-padded-120ms.wav');
    writeWav(refPaddedPath, [paddedL, paddedR], refDecoded.sampleRate);

    const alignDiff = diffAudio(refPaddedPath, refWavPath, { project: score, fromBar: 1, toBar: 2, autoAlign: true });
    console.log(
      `  Aligned offset=${alignDiff.detectedOffsetMs} ms (corr=${alignDiff.alignmentCorrelation}) | metrics=`,
      alignDiff.metrics
    );
    assert.ok(
      Math.abs(alignDiff.detectedOffsetMs - 120) <= 25,
      `Expected detectedOffsetMs within 120 +- 25 ms, got ${alignDiff.detectedOffsetMs} ms`
    );
    assert.ok(
      alignDiff.metrics.overallScore >= 90,
      `Expected high similarity after alignment (overallScore >= 90), got ${alignDiff.metrics.overallScore}`
    );
    assert.ok(
      alignDiff.metrics.pitchF1 >= 0.92,
      `Expected pitchF1 >= 0.92 after alignment, got ${alignDiff.metrics.pitchF1}`
    );

    // 7. analyzeReferenceAudio(refWav)
    console.log('[8/11] Verifying analyzeReferenceAudio(refWav) & N.H. vs fretted harmonic_mismatch...');
    const refAnalysis = analyzeReferenceAudio(refWavPath, { bpmHint: 120 });
    const detectedMidis = new Set(refAnalysis.pitchEvents.map((e) => e.midi));
    const pmCandidates = refAnalysis.percussionCandidates.filter((c) => c.kind === 'pm');
    console.log(
      `  Reference analysis: bpm=${refAnalysis.estimatedBpm} | onsets=${refAnalysis.onsets.length} | pitches=[${[...detectedMidis].sort((a, b) => a - b).join(',')}] | pm=${pmCandidates.length}`
    );
    assert.ok(refAnalysis.onsets.length >= 4, `Expected >= 4 onsets, got ${refAnalysis.onsets.length}`);
    for (const expectedMidi of [40, 67, 71, 76]) {
      assert.ok(
        detectedMidis.has(expectedMidi),
        `Expected MIDI ${expectedMidi} in analyzeReferenceAudio pitchEvents, got [${[...detectedMidis].join(',')}]`
      );
    }
    assert.ok(
      pmCandidates.length >= 1,
      `Expected >= 1 PM percussion candidate, got ${JSON.stringify(refAnalysis.percussionCandidates)}`
    );
    const harm76 = refAnalysis.pitchEvents.find((e) => e.midi === 76);
    console.log(`  12th-fret N.H. E5(76) harmonicScore=${harm76.harmonicScore}`);

    // 8. Harmonic mismatch check (replace 12th-fret N.H. E5 with regular fretted E5)
    const scoreFretted = clone(score);
    scoreFretted.bars[1].cols[960] = makeCol([{ s: 0, f: 12, fx: { len: 1440 } }], { v: 94 });
    const synthFrettedPath = path.join(tmpDir, 'synth-fretted.wav');
    await renderer.renderSegment(scoreFretted, { fromBar: 1, toBar: 2, outWavPath: synthFrettedPath });
    const harmDiff = diffAudio(refWavPath, synthFrettedPath, { project: score, fromBar: 1, toBar: 2 });
    const frettedAnalysis = analyzeReferenceAudio(synthFrettedPath, { bpmHint: 120 });
    const refHarmScore = refAnalysis.pitchEvents.find((e) => e.midi === 76)?.harmonicScore ?? 0;
    const fretHarmScore = frettedAnalysis.pitchEvents.find((e) => e.midi === 76)?.harmonicScore ?? 0;
    console.log(
      `  E5(76) harmonicScore: N.H.=${refHarmScore} vs Fretted=${fretHarmScore} | hints=`,
      harmDiff.techniqueHints.map((h) => `${h.kind}@b${h.bar}:${h.beat}(conf=${h.confidence})`)
    );
    assert.ok(
      refHarmScore > fretHarmScore + 0.15,
      `Expected N.H. harmonicScore (${refHarmScore}) significantly higher than fretted (${fretHarmScore})`
    );
    assert.ok(
      harmDiff.techniqueHints.some((h) => h.kind === 'harmonic_mismatch'),
      `Expected harmonic_mismatch hint, got ${JSON.stringify(harmDiff.techniqueHints)}`
    );

    // 9. Verify fromBar > 1 slicing (resonanceTrack sequential ordering) & trackIndex isolation
    console.log('[9/11] Verifying fromBar>1 slicing & multi-track trackIndex isolation...');
    const bar2Render = await renderer.renderSegment(score, { fromBar: 2, toBar: 2, padTailSec: 0.4 });
    assert.ok(bar2Render.startSec > 1.9 && bar2Render.endSec > 3.9);
    assert.ok(bar2Render.eventCount >= 4);

    // Multi-track project: track 0 = guitar, track 1 = extra guitar with high A5 (MIDI 81)
    const multiTrack = clone(score);
    multiTrack.tracks = [
      {
        id: 'tr_1',
        name: 'Lead',
        kind: 'guitar',
        tuning: [64, 59, 55, 50, 45, 40],
        capo: 0,
        volume: 85,
        pan: 0,
        mute: false,
        solo: false,
        firstString: 'wood228',
        withBody: true,
        pmBass: false,
        hitVolume: 82,
        bars: clone(score.bars),
      },
      {
        id: 'tr_2',
        name: 'Harmony',
        kind: 'guitar',
        tuning: [64, 59, 55, 50, 45, 40],
        capo: 0,
        volume: 85,
        pan: 0,
        mute: false,
        solo: false,
        firstString: 'wood228',
        withBody: false,
        pmBass: false,
        hitVolume: 74,
        bars: [
          makeBar({ 0: makeCol([{ s: 0, f: 17, fx: { len: 1920 } }], { v: 95 }) }), // A5 (81)
          makeBar(),
        ],
      },
    ];
    multiTrack.activeTrack = 0;
    const t0Only = await renderer.renderSegment(multiTrack, { fromBar: 1, toBar: 2, trackIndex: 0 });
    const t1Only = await renderer.renderSegment(multiTrack, { fromBar: 1, toBar: 2, trackIndex: 1 });
    const t1Analysis = analyzeReferenceAudio({ mono: t1Only.mono, sampleRate: t1Only.sampleRate });
    const t0VsRef = diffAudio(refWavPath, t0Only, { project: score, fromBar: 1, toBar: 2 });
    assert.ok(t0VsRef.metrics.overallScore >= 95, `Track 0 solo render should match ref (got ${t0VsRef.metrics.overallScore})`);
    assert.ok(
      t1Analysis.pitchEvents.some((e) => e.midi === 81),
      `Track 1 solo render should contain A5 (MIDI 81), got ${JSON.stringify(t1Analysis.pitchEvents)}`
    );

    // 10. Verify batched OfflineAudioContext scheduling matches single-pass across batch boundaries
    console.log('[10/11] Verifying batched (default + 4s) vs single-pass equivalence & cross-boundary continuity...');
    const sixBarScore = buildSixBarContinuityScore();
    const singlePassFull = await renderer.renderSegment(sixBarScore, {
      fromBar: 1,
      toBar: 6,
      padTailSec: 0.65,
      batchSec: 0,
    });
    const batchedFull = await renderer.renderSegment(sixBarScore, {
      fromBar: 1,
      toBar: 6,
      padTailSec: 0.65,
    });
    const batched4s = await renderer.renderSegment(sixBarScore, {
      fromBar: 1,
      toBar: 6,
      padTailSec: 0.65,
      batchSec: 4,
    });
    assert.equal(batchedFull.sampleRate, singlePassFull.sampleRate);
    assert.equal(batchedFull.mono.length, singlePassFull.mono.length);
    assert.equal(batchedFull.eventCount, singlePassFull.eventCount);
    assert.equal(batched4s.mono.length, singlePassFull.mono.length);
    assert.equal(batched4s.eventCount, singlePassFull.eventCount);

    const fullStatsL = computeWaveformStats(singlePassFull.stereo[0], batchedFull.stereo[0]);
    const fullStatsR = computeWaveformStats(singlePassFull.stereo[1], batchedFull.stereo[1]);
    const stats4s = computeWaveformStats(singlePassFull.mono, batched4s.mono);
    // Check narrow windows directly across the 4.0s and 8.0s boundaries
    const b4Stats = computeWaveformStats(
      singlePassFull.mono,
      batchedFull.mono,
      Math.floor(3.95 * 48000),
      Math.floor(4.10 * 48000)
    );
    const b8Stats = computeWaveformStats(
      singlePassFull.mono,
      batchedFull.mono,
      Math.floor(7.95 * 48000),
      Math.floor(8.10 * 48000)
    );
    console.log(
      `  6-bar batched vs single-pass: corrL=${fullStatsL.corr.toFixed(6)} corrR=${fullStatsR.corr.toFixed(6)} maxDiffL=${fullStatsL.maxDiff.toExponential(2)} | batch4s corr=${stats4s.corr.toFixed(6)} maxDiff=${stats4s.maxDiff.toExponential(2)} | @4s corr=${b4Stats.corr.toFixed(6)} | @8s corr=${b8Stats.corr.toFixed(6)}`
    );
    assert.ok(fullStatsL.corr >= 0.9999, `Expected left channel corr >= 0.9999, got ${fullStatsL.corr}`);
    assert.ok(fullStatsR.corr >= 0.9999, `Expected right channel corr >= 0.9999, got ${fullStatsR.corr}`);
    assert.ok(fullStatsL.maxDiff <= 0.002, `Expected left maxDiff <= 0.002, got ${fullStatsL.maxDiff}`);
    assert.ok(fullStatsR.maxDiff <= 0.002, `Expected right maxDiff <= 0.002, got ${fullStatsR.maxDiff}`);
    assert.ok(stats4s.corr >= 0.9999 && stats4s.maxDiff <= 0.002, `4s batch mismatch: ${JSON.stringify(stats4s)}`);
    assert.ok(b4Stats.corr >= 0.9999 && b4Stats.maxDiff <= 0.002, `Boundary @4s mismatch: ${JSON.stringify(b4Stats)}`);
    assert.ok(b8Stats.corr >= 0.9999 && b8Stats.maxDiff <= 0.002, `Boundary @8s mismatch: ${JSON.stringify(b8Stats)}`);

    const batchedDiff = diffAudio(singlePassFull, batchedFull, { project: sixBarScore, fromBar: 1, toBar: 6 });
    assert.ok(batchedDiff.metrics.overallScore >= 99, `Expected overallScore >= 99, got ${batchedDiff.metrics.overallScore}`);
    assert.equal(batchedDiff.missingPitches.length, 0);
    assert.equal(batchedDiff.extraPitches.length, 0);

    // Verify fromBar > 1 slicing across multiple batch boundaries (score time != ctx local time)
    // and multi-track dual-resonanceTrack sequential cursor ordering
    const singlePassSliced = await renderer.renderSegment(sixBarScore, {
      fromBar: 2,
      toBar: 6,
      padTailSec: 0.65,
      batchSec: 0,
    });
    const batchedSliced = await renderer.renderSegment(sixBarScore, {
      fromBar: 2,
      toBar: 6,
      padTailSec: 0.65,
    });
    assert.equal(batchedSliced.mono.length, singlePassSliced.mono.length);
    assert.equal(batchedSliced.eventCount, singlePassSliced.eventCount);
    const slicedStats = computeWaveformStats(singlePassSliced.mono, batchedSliced.mono);
    const slicedB4 = computeWaveformStats(
      singlePassSliced.mono,
      batchedSliced.mono,
      Math.floor(3.95 * 48000),
      Math.floor(4.10 * 48000)
    );
    console.log(
      `  fromBar=2..6 sliced batched vs single-pass: corr=${slicedStats.corr.toFixed(6)} maxDiff=${slicedStats.maxDiff.toExponential(2)} | @4s corr=${slicedB4.corr.toFixed(6)}`
    );
    assert.ok(slicedStats.corr >= 0.9999, `Expected sliced corr >= 0.9999, got ${slicedStats.corr}`);
    assert.ok(slicedStats.maxDiff <= 0.002, `Expected sliced maxDiff <= 0.002, got ${slicedStats.maxDiff}`);
    assert.ok(slicedB4.corr >= 0.9999 && slicedB4.maxDiff <= 0.002, `Sliced @4s mismatch: ${JSON.stringify(slicedB4)}`);

    // Multi-track batched render across 4s+ boundaries (verifies per-track resonanceTrack cursor invariant)
    const multiSix = clone(sixBarScore);
    multiSix.tracks = [
      {
        id: 'tr_lead',
        name: 'Lead',
        kind: 'guitar',
        tuning: [64, 59, 55, 50, 45, 40],
        capo: 0,
        volume: 85,
        pan: -20,
        mute: false,
        solo: false,
        firstString: 'wood228',
        withBody: true,
        pmBass: false,
        hitVolume: 82,
        bars: clone(sixBarScore.bars),
      },
      {
        id: 'tr_comp',
        name: 'Companion',
        kind: 'guitar',
        tuning: [64, 59, 55, 50, 45, 40],
        capo: 0,
        volume: 75,
        pan: 20,
        mute: false,
        solo: false,
        firstString: 'wood228',
        withBody: false,
        pmBass: false,
        hitVolume: 74,
        bars: clone(sixBarScore.bars),
      },
    ];
    multiSix.activeTrack = 0;
    const multiBatched = await renderer.renderSegment(multiSix, { fromBar: 2, toBar: 6, padTailSec: 0.55 });
    assert.ok(multiBatched.eventCount > batchedSliced.eventCount, 'Multi-track batched render should include both tracks');
    assert.ok(computeRmsWindow(multiBatched.mono, multiBatched.sampleRate, 1, 9) > 0.01);

    // 11. Synthetic long-score stress test (104 bars, >200s, dense polyphonic fingerstyle)
    console.log('[11/11] Benchmarking synthetic 104-bar dense fingerstyle render (>200s, chunked WAV transfer)...');
    const longScore = buildLongFingerstyleScore(104);
    const longWavPath = path.join(tmpDir, 'long-104bar.wav');
    const tLong0 = performance.now();
    const longRender = await renderer.renderSegment(longScore, {
      fromBar: 1,
      toBar: 104,
      outWavPath: longWavPath,
      padTailSec: 0.55,
    });
    const longMs = performance.now() - tLong0;
    assert.ok(fs.existsSync(longWavPath), 'long-104bar.wav should be written');
    const longStat = fs.statSync(longWavPath);
    const longParsed = readWav(longWavPath);
    assert.equal(longParsed.channels, 2, 'Long render WAV must be stereo');
    assert.equal(longParsed.sampleRate, 48000, 'Long render WAV must be 48 kHz');
    assert.ok(
      longRender.durationSec >= 208 && longRender.durationSec <= 210,
      `Expected ~208.6s duration, got ${longRender.durationSec.toFixed(2)}s`
    );
    assert.ok(longRender.eventCount >= 3500, `Expected >= 3500 musical events, got ${longRender.eventCount}`);
    assert.ok(longMs < 90000, `Expected 104-bar render to finish well under 120s timeout (took ${longMs.toFixed(0)}ms)`);

    const earlyRmsL = computeRmsWindow(longRender.stereo[0], longRender.sampleRate, 1, 10);
    const earlyRmsR = computeRmsWindow(longRender.stereo[1], longRender.sampleRate, 1, 10);
    const midRmsL = computeRmsWindow(longRender.stereo[0], longRender.sampleRate, 100, 110);
    const midRmsR = computeRmsWindow(longRender.stereo[1], longRender.sampleRate, 100, 110);
    const lateRmsL = computeRmsWindow(longRender.stereo[0], longRender.sampleRate, 198, 207);
    const lateRmsR = computeRmsWindow(longRender.stereo[1], longRender.sampleRate, 198, 207);
    console.log(
      `  104-bar render: ${longMs.toFixed(0)} ms (${(longRender.durationSec / (longMs / 1000)).toFixed(1)}x realtime) | dur=${longRender.durationSec.toFixed(2)}s | events=${longRender.eventCount} | wav=${(longStat.size / (1024 * 1024)).toFixed(1)} MiB`
    );
    console.log(
      `  RMS L/R: early=${earlyRmsL.toFixed(4)}/${earlyRmsR.toFixed(4)} | mid=${midRmsL.toFixed(4)}/${midRmsR.toFixed(4)} | late=${lateRmsL.toFixed(4)}/${lateRmsR.toFixed(4)}`
    );
    for (const [label, rms] of [
      ['earlyL', earlyRmsL],
      ['earlyR', earlyRmsR],
      ['midL', midRmsL],
      ['midR', midRmsR],
      ['lateL', lateRmsL],
      ['lateR', lateRmsR],
    ]) {
      assert.ok(Number.isFinite(rms) && rms > 0.01, `Expected non-zero finite RMS for ${label}, got ${rms}`);
    }

    // Verify warm render speed average
    const avgWarmMs = (warmMs1 + warmMs2 + warmMs3) / 3;
    console.log(`  Warm render timings: [${warmMs1.toFixed(0)}, ${warmMs2.toFixed(0)}, ${warmMs3.toFixed(0)}] ms (avg ${avgWarmMs.toFixed(0)} ms)`);

    // 12. Real wood228 acoustic diagnostics check: tasto/flesh vs bridge/nail brightness + damped vs letRing ring-over
    console.log('[12/12] Verifying Issue #66 diagnostics on real wood228 renders (timbre + ring-over)...');
    const mkSingleBar = (fx) => ({
      format: 'genmu2',
      title: 'DiagRealWood228',
      bpm: 120,
      base: 120,
      tuning: [64, 59, 55, 50, 45, 40],
      capo: 0,
      tone: 62,
      room: 0,
      human: 0,
      resonate: false,
      withBody: false,
      firstString: 'wood228',
      bars: [
        makeBar({
          0: makeCol([{ s: 1, f: 3, fx: { len: 960, ...fx } }], { v: 86 }), // D4 (MIDI 62)
        }),
      ],
    });
    const realWarm = await renderer.renderSegment(mkSingleBar({ nail: 0, pluckPos: 90, hold: 'hold' }), { fromBar: 1, toBar: 1, padTailSec: 0.4 });
    const realBright = await renderer.renderSegment(mkSingleBar({ nail: 100, pluckPos: 10, hold: 'hold' }), { fromBar: 1, toBar: 1, padTailSec: 0.4 });
    const realTimbreDiff = diffAudio(realWarm, realBright, { project: mkSingleBar({}), fromBar: 1, toBar: 1, autoAlign: false });
    console.log(`  Real wood228 nail100/pos10 vs nail0/pos90: pitchF1=${realTimbreDiff.metrics.pitchF1}, brightnessDeltaDb=+${realTimbreDiff.metrics.brightnessDeltaDb} dB, balance=${JSON.stringify(realTimbreDiff.metrics.spectralBalance)}`);
    assert.ok(realTimbreDiff.metrics.pitchF1 >= 0.85, `Expected pitchF1 >= 0.85, got ${realTimbreDiff.metrics.pitchF1}`);
    assert.ok(realTimbreDiff.metrics.brightnessDeltaDb >= 4.0, `Expected real wood228 nail100/pos10 brightnessDeltaDb >= 4.0 dB, got ${realTimbreDiff.metrics.brightnessDeltaDb}`);
    assert.ok(
      realTimbreDiff.techniqueHints.some((h) => h.kind === 'timbre_too_bright'),
      `Expected timbre_too_bright hint on real wood228 bright vs warm, got ${JSON.stringify(realTimbreDiff.techniqueHints)}`
    );

    const realDamp = await renderer.renderSegment(mkSingleBar({ hold: 'damp', releaseMs: 20 }), { fromBar: 1, toBar: 1, padTailSec: 0.5 });
    const realRing = await renderer.renderSegment(mkSingleBar({ hold: 'hold' }), { fromBar: 1, toBar: 1, padTailSec: 0.5 });
    const realRingDiff = diffAudio(realDamp, realRing, { project: mkSingleBar({}), fromBar: 1, toBar: 1, autoAlign: false });
    const realRingHint = realRingDiff.techniqueHints.find((h) => h.kind === 'ringover_mismatch');
    console.log(`  Real wood228 hold vs damp: ringoverCount=${realRingDiff.metrics.ringoverCount}, sustainTailDeltaDb=+${realRingDiff.metrics.sustainTailDeltaDb} dB, hint=${realRingHint ? `${realRingHint.note}@b${realRingHint.bar}` : 'none'}`);
    assert.ok(realRingDiff.metrics.ringoverCount >= 1, `Expected ringoverCount >= 1 on real wood228 hold vs damp`);
    assert.ok(realRingHint && realRingHint.midi === 62, `Expected ringover_mismatch on D4 (MIDI 62), got ${JSON.stringify(realRingHint)}`);
    console.log('\nALL tests/ai-audio.cjs CHECKS PASSED!');
  } finally {
    await renderer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
