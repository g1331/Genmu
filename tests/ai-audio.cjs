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

function testWavCodecAndDsp(tmpDir) {
  console.log('[1/9] Testing pure-Node WAV codec (16/24/32 PCM + 32f + JUNK/LIST/fact) & FFT/resampler...');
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
    console.log('[2/9] Rendering 2-bar fingerstyle reference via warm wood228 OfflineAudioContext...');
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
    console.log('[3/9] Verifying identical self-diff (refWav vs refWav)...');
    const selfDiff = diffAudio(refWavPath, refWavPath, { project: score, fromBar: 1, toBar: 2 });
    console.log('  Self-diff metrics:', selfDiff.metrics, 'offsetMs:', selfDiff.detectedOffsetMs);
    assert.ok(selfDiff.metrics.overallScore >= 95, `Expected overallScore >= 95, got ${selfDiff.metrics.overallScore}`);
    assert.ok(selfDiff.metrics.pitchF1 >= 0.95, `Expected pitchF1 >= 0.95, got ${selfDiff.metrics.pitchF1}`);
    assert.equal(selfDiff.missingPitches.length, 0, `Expected 0 missingPitches, got ${JSON.stringify(selfDiff.missingPitches)}`);
    assert.equal(selfDiff.extraPitches.length, 0, `Expected 0 extraPitches, got ${JSON.stringify(selfDiff.extraPitches)}`);
    assert.equal(selfDiff.perBar.length, 2, 'Expected 2 perBar entries');

    // 3. Missing-note detection (delete melody G4 = MIDI 67 from bar 1 beat 2)
    console.log('[4/9] Verifying missing-note detection (delete Bar 1 Beat 2 G4 / MIDI 67)...');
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
    console.log('[5/9] Verifying wrong-note detection (+2 semitones: B4/71 -> C#5/73)...');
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
    console.log('[6/9] Verifying missing PM palm-kick detection...');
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
    console.log('[7/9] Verifying auto-alignment with +120 ms prepended silence...');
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
    console.log('[8/9] Verifying analyzeReferenceAudio(refWav) & N.H. vs fretted harmonic_mismatch...');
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
    console.log('[9/9] Verifying fromBar>1 slicing & multi-track trackIndex isolation...');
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

    // Verify warm render speed average
    const avgWarmMs = (warmMs1 + warmMs2 + warmMs3) / 3;
    console.log(`  Warm render timings: [${warmMs1.toFixed(0)}, ${warmMs2.toFixed(0)}, ${warmMs3.toFixed(0)}] ms (avg ${avgWarmMs.toFixed(0)} ms)`);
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
