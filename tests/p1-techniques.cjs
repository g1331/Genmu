'use strict';
const assert = require('node:assert/strict');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');
const { loadGenmuCore, createBlankScore } = require('../packages/ai/runtime.js');
const { patchBars, readBars, getScoreOverview } = require('../packages/ai/score-patch.js');
const { validateFingering, optimizeFingering } = require('../packages/ai/fretboard-solver.js');

function rms(arr, i0 = 0, i1 = arr.length) {
  let s = 0;
  const n = Math.max(1, i1 - i0);
  for (let i = i0; i < i1; i++) s += arr[i] * arr[i];
  return Math.sqrt(s / n);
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
  const corrAt = lag => {
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n - lag; i++) {
      const a = mono[i0 + i];
      const b = mono[i0 + i + lag];
      num += a * b;
      da += a * a;
      db += b * b;
    }
    return num / Math.sqrt(da * db + 1e-16);
  };
  for (let lag = minLag; lag <= maxLag; lag++) {
    const c = corrAt(lag);
    if (c > bestCorr) {
      bestCorr = c;
      bestLag = lag;
    }
  }
  // Parabolic interpolation around bestLag for sub-sample accuracy
  if (bestLag > minLag && bestLag < maxLag) {
    const y0 = corrAt(bestLag - 1);
    const y1 = bestCorr;
    const y2 = corrAt(bestLag + 1);
    const denom = (y0 - 2 * y1 + y2);
    if (Math.abs(denom) > 1e-9) {
      const delta = 0.5 * (y0 - y2) / denom;
      if (Math.abs(delta) < 1) return sr / (bestLag + delta);
    }
  }
  return sr / bestLag;
}

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function centsErr(actualHz, targetHz) {
  return 1200 * Math.log2(actualHz / targetHz);
}

function mkBase(title, opts = {}) {
  const p = createBlankScore({ title, ...opts });
  p.room = 0;
  p.buzz = 0;
  p.human = 0;
  p.resonate = false;
  p.withBody = false;
  p.tracks[0].withBody = false;
  return p;
}

function parseMidiEvents(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let pos = 14;
  const tracks = [];
  while (pos + 8 <= u8.length) {
    const tag = String.fromCharCode(u8[pos], u8[pos + 1], u8[pos + 2], u8[pos + 3]);
    const len = dv.getUint32(pos + 4);
    pos += 8;
    const end = Math.min(u8.length, pos + len);
    if (tag === 'MTrk') {
      const evs = [];
      let p = pos, tick = 0, run = 0;
      while (p < end) {
        let delta = 0, b;
        do { b = u8[p++]; delta = (delta << 7) | (b & 0x7f); } while (b & 0x80);
        tick += delta;
        let st = u8[p];
        if (st & 0x80) { run = st; p++; } else { st = run; }
        if (st === 0xff) {
          p++; // meta type
          let ml = 0;
          do { b = u8[p++]; ml = (ml << 7) | (b & 0x7f); } while (b & 0x80);
          p += ml;
        } else if (st === 0xf0 || st === 0xf7) {
          let sl = 0;
          do { b = u8[p++]; sl = (sl << 7) | (b & 0x7f); } while (b & 0x80);
          p += sl;
        } else {
          const type = st & 0xf0;
          const ch = st & 0x0f;
          const d1 = u8[p++];
          const d2 = (type === 0xc0 || type === 0xd0) ? 0 : u8[p++];
          evs.push({ tick, type, ch, d1, d2 });
        }
      }
      tracks.push(evs);
    }
    pos = end;
  }
  return tracks;
}

(async () => {
  const core = loadGenmuCore();
  const alphaTab = core.alphaTab;

  // =========================================================================
  // PART 1: Node Core — Model, Validation, Multi-Track, AI Patch & Solver
  // =========================================================================
  console.log('[1/4] Model (effectiveTuningAt/sliceProject/multi-track), AI patchBars/readBars & Solver');
  {
    // 1a. effectiveTuningAt instantaneous vs settled vs exact across cross-bar ramp
    const pt = createBlankScore({ title: 'PegModel', bars: 3, bpm: 100 });
    pt.bars[0].tuningChanges = [[2880, 5, 38, 1920]]; // 2-beat ramp spanning bar 1 [2880..3840] into bar 2 [0..960]
    pt.bars[2].tuningChanges = [[0, 5, 40, 0]];       // instant jump back to E2 at bar 3 tick 0
    assert.equal(core.effectiveTuningAt(pt, 0, 0)[5], 40);
    assert.equal(core.effectiveTuningAt(pt, 0, 2880)[5], 40, 'Instantaneous at ramp start must remain origin E2 (40)');
    assert.equal(core.effectiveTuningAt(pt, 0, 2880, { settled: true })[5], 38, 'Settled at ramp start must be target D2 (38)');
    const midBar2 = core.effectiveTuningAt(pt, 1, 0, { exact: true })[5];
    assert(Math.abs(midBar2 - 39.0) < 0.01, `Exact midpoint at bar 2 tick 0 must be 39.0, got ${midBar2}`);
    assert.equal(core.effectiveTuningAt(pt, 1, 960)[5], 38, 'At ramp end (bar 2 tick 960) tuning settles to D2 (38)');
    assert.equal(core.effectiveTuningAt(pt, 2, 0)[5], 40, 'Instant jump (ramp=0) at bar 3 tick 0 takes effect immediately');

    // 1b. sliceProject folding mid-flight cross-bar ramp into bar 2 slice
    const sliced = core.sliceProject(pt, 1, 2);
    assert.equal(sliced.tuning[5], 39, `sliceProject starting mid-ramp should inherit starting pitch ~39, got ${sliced.tuning[5]}`);
    assert.deepEqual(
      JSON.parse(JSON.stringify(sliced.bars[0].tuningChanges)),
      [[0, 5, 38, 960]],
      'sliceProject must carry remaining cross-bar ramp [0, 5, 38, 960] into sliced bar 0'
    );

    // 1c. Multi-track master bar insert/delete & track bar clear/replace preserve independent b.tuningChanges
    const pmt = createBlankScore({ title: 'MultiTrackPeg', bars: 3, bpm: 100 });
    core.ensureMultiTrack(pmt);
    core.addTrack(pmt, 'guitar', { name: 'Track 2', select: false });
    pmt.tracks[0].bars[1].tuningChanges = [[960, 5, 38, 480]];
    pmt.tracks[1].bars[1].tuningChanges = [[0, 0, 62, 0]];
    core.insertMasterBar(pmt, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(pmt.tracks[0].bars[2].tuningChanges)), [[960, 5, 38, 480]]);
    assert.deepEqual(JSON.parse(JSON.stringify(pmt.tracks[1].bars[2].tuningChanges)), [[0, 0, 62, 0]]);
    core.deleteMasterBar(pmt, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(pmt.tracks[0].bars[1].tuningChanges)), [[960, 5, 38, 480]]);
    assert.deepEqual(JSON.parse(JSON.stringify(pmt.tracks[1].bars[1].tuningChanges)), [[0, 0, 62, 0]]);
    core.clearTrackBarContent(pmt.tracks[0].bars[1]);
    assert.equal(pmt.tracks[0].bars[1].tuningChanges, undefined, 'clearTrackBarContent must clear tuningChanges on target track');
    assert.deepEqual(JSON.parse(JSON.stringify(pmt.tracks[1].bars[1].tuningChanges)), [[0, 0, 62, 0]], 'Other track tuningChanges must remain intact');

    // 1d. AI patchBars, readBars, getScoreOverview for all P1 techniques
    let p = createBlankScore({ title: 'P1 AI Suite', bars: 2, bpm: 100 });
    const res = patchBars(p, [
      // Bar 1: multi-node A.H. (+7, +5), fretted T.H. (+7), Tambora, Rasgueado x5
      { op: 'set_note', bar: 1, tick: 0, s: 0, f: 2, len: 960 },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'ah', value: '+7' },
      { op: 'set_note', bar: 1, tick: 960, s: 1, f: 3, len: 960 },
      { op: 'set_technique', bar: 1, tick: 960, s: 1, technique: 'th', value: 7 },
      { op: 'set_beat', bar: 1, tick: 1920, len: 960, notes: [{ s: 5, f: 0 }, { s: 4, f: 2 }, { s: 3, f: 2 }, { s: 2, f: 0 }] },
      { op: 'set_technique', bar: 1, tick: 1920, technique: 'tambora' },
      { op: 'set_beat', bar: 1, tick: 2880, len: 960, notes: [{ s: 5, f: 0 }, { s: 4, f: 2 }, { s: 3, f: 2 }, { s: 2, f: 0 }, { s: 1, f: 0 }, { s: 0, f: 0 }] },
      { op: 'set_technique', bar: 1, tick: 2880, technique: 'ras', value: 5 },
      // Bar 2: Peg detune Drop D (E2 -> D2) + Tremolo 32nd on treble with sustained Drop-D bass
      { op: 'set_tuning', bar: 2, tick: 0, s: 5, note: 'D2', rampTicks: 0 },
      { op: 'set_beat', bar: 2, tick: 0, len: 1920, notes: [{ s: 5, f: 0 }, { s: 0, f: 5 }] },
      { op: 'set_technique', bar: 2, tick: 0, s: 0, technique: 'tremolo', value: '32nd' },
      { op: 'set_note', bar: 2, tick: 1920, s: 5, f: 2, len: 960 },
      { op: 'set_note', bar: 2, tick: 2880, s: 5, f: 12, len: 960 },
      { op: 'set_technique', bar: 2, tick: 2880, s: 5, technique: 'nh' },
    ]);
    assert.equal(res.ok, true, `patchBars P1 failed: ${JSON.stringify(res.errors)}`);
    p = core.validate(res.project);

    const ov = getScoreOverview(p);
    assert(ov.barsSummary[0].techniques.includes('ah'));
    assert(ov.barsSummary[0].techniques.includes('th'));
    assert(ov.barsSummary[0].techniques.includes('tambora'));
    assert(ov.barsSummary[0].techniques.includes('ras'));
    assert(ov.barsSummary[1].techniques.includes('tremolo'));
    assert.deepEqual(JSON.parse(JSON.stringify(ov.barsSummary[1].tuningChanges)), [[0, 5, 38, 0]]);

    const rb = readBars(p, { fromBar: 1, toBar: 2 });
    const ahNote = rb.bars[0].beats[0].notes[0];
    assert.equal(ahNote.fx.harmonicType, 2);
    assert.equal(ahNote.fx.touch, 9, 'Fret 2 +7 A.H. must store touch=9');
    assert.equal(ahNote.midi, 64 + 2 + 19, 'Fret 2 +7 A.H. on 1st string must sound MIDI 85 (C#6)');
    const thNote = rb.bars[0].beats[1].notes[0];
    assert.equal(thNote.fx.tapH, true);
    assert.equal(thNote.fx.harmonicType, 2);
    assert.equal(thNote.fx.touch, 10, 'Fret 3 +7 T.H. must store touch=10');
    assert.equal(thNote.midi, 59 + 3 + 19, 'Fret 3 +7 T.H. on 2nd string must sound MIDI 81 (A5)');

    // Moving fret on non-12 A.H. via set_note preserves +7 offset
    const movedAh = patchBars(p, [{ op: 'set_note', bar: 1, tick: 0, s: 0, f: 4 }]);
    assert.equal(movedAh.ok, true);
    assert.equal(movedAh.project.bars[0].cols[0].fx[0].touch, 11, 'Moving +7 A.H. from fret 2 to 4 must update touch to 11');
    assert.equal(movedAh.project.bars[0].cols[0].fx[0].pitch, 64 + 4 + 19, 'Moving +7 A.H. must recompute exact pitch');

    // Bar 2 Drop-D dynamic pitches in readBars
    const b2b0 = rb.bars[1].beats.find(b => b.tick === 0);
    const b2Bass = b2b0.notes.find(n => n.s === 5);
    const b2Treb = b2b0.notes.find(n => n.s === 0);
    assert.equal(b2Bass.midi, 38, 'Bar 2 open 6th string after peg detune to D2 must read MIDI 38');
    assert.equal(b2Treb.fx.tremolo, 3, 'Bar 2 treble tremolo must be 3 (32nd)');
    assert.equal(b2Bass.fx.tremolo, undefined, 'Bar 2 bass must remain non-tremolo');
    assert.equal(rb.bars[1].beats.find(b => b.tick === 1920).notes[0].midi, 40, 'Bar 2 fret 2 on D2 must read MIDI 40 (E2)');
    assert.equal(rb.bars[1].beats.find(b => b.tick === 2880).notes[0].midi, 50, 'Bar 2 12th-fret NH on D2 must read MIDI 50 (D3)');

    // 1e. validateFingering & optimizeFingering under mid-song Drop-D peg detuning
    const vf = validateFingering(p, { fromBar: 1, toBar: 2 });
    assert.equal(vf.ok, true, `validateFingering failed: ${JSON.stringify(vf.issues)}`);
    const opt = optimizeFingering(
      [
        { bar: 1, tick: 0, notes: [{ midi: 40, voice: 'bass' }] },
        { bar: 2, tick: 0, notes: [{ midi: 38, voice: 'bass' }] },
      ],
      { project: p }
    );
    assert.equal(opt.playable, true, 'MIDI 38 (D2) in Bar 2 must be playable under Bar 2 tuningChanges');
    assert.equal(opt.beats[1].notes[0].s, 5);
    assert.equal(opt.beats[1].notes[0].f, 0, 'MIDI 38 (D2) in Bar 2 must map to open 6th string fret 0');

    // 1f. Invalid ops rollback cleanly
    const badOps = [
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'ah', value: 6 },
      { op: 'set_technique', bar: 1, tick: 2880, technique: 'ras', value: 6 },
      { op: 'set_technique', bar: 2, tick: 0, s: 0, technique: 'tremolo', value: 4 },
      { op: 'set_bar_meta', bar: 1, tuningChanges: [[0, 6, 38, 0]] },
      { op: 'set_bar_meta', bar: 1, tuningChanges: [[0, 5, 10, 0]] },
      { op: 'set_tuning', bar: 1, tick: 0, s: 5, targetMidi: 999 },
    ];
    for (const badOp of badOps) {
      assert.equal(patchBars(p, [badOp]).ok, false, `Invalid P1 op must fail cleanly: ${JSON.stringify(badOp)}`);
    }
    console.log('  PASS  Model, multi-track ops, AI patchBars/readBars, fretboard-solver & rollback verified');
  }

  // =========================================================================
  // PART 2: 3x GP7 Binary Round-Trip (RT1 == RT3), MusicXML 4.0 & MIDI Export
  // =========================================================================
  console.log('[2/4] 3x GP7 binary round-trip, MusicXML 4.0 & MIDI export (P1 techniques)');
  {
    const p = createBlankScore({ title: 'P1 Interop Suite', bars: 4, bpm: 100 });
    // Bar 1: multi-node A.H. (+12, +7, +5, +9) & (+19) on beat 4
    p.bars[0].cols[0] = { mode: 'pick', v: 82, f: [2, 2, null, null, null, null], fx: {
      0: { len: 960, harmonicType: 2, pitch: 64 + 2 + 12 },
      1: { len: 960, harmonicType: 2, touch: 2 + 7, pitch: 59 + 2 + 19 },
    } };
    p.bars[0].cols[960] = { mode: 'pick', v: 82, f: [3, 3, null, null, null, null], fx: {
      0: { len: 960, harmonicType: 2, touch: 3 + 5, pitch: 64 + 3 + 24 },
      1: { len: 960, harmonicType: 2, touch: 3 + 9, pitch: 59 + 3 + 28 },
    } };
    p.bars[0].cols[1920] = { mode: 'pick', v: 82, f: [4, null, null, null, null, null], fx: {
      0: { len: 960, harmonicType: 2, touch: 4 + 19, pitch: 64 + 4 + 19, vib: true },
    } };
    // Fretted T.H. (+7) + harmonic bend (+200c)
    p.bars[0].cols[2880] = { mode: 'pick', v: 82, tapH: true, f: [null, 3, null, null, null, null], fx: {
      1: { len: 960, tapH: true, harmonicType: 2, touch: 10, pitch: 59 + 3 + 19, bend: [[0, 0], [0.5, 200], [1, 200]] },
    } };
    const mkR = (x, len, rest = false) => ({ x, len, den: Math.max(1, Math.round(3840 / len)), dots: 0, rest });
    p.bars[0].rhythm = [mkR(0, 960), mkR(960, 960), mkR(1920, 960), mkR(2880, 960)];

    // Bar 2: Harmonic legato slide (3 -> 5 A.H.+12), Tambora, Rasgueado x4, Rasgueado x5
    p.bars[1].cols[0] = { mode: 'pick', v: 82, f: [null, null, 3, null, null, null], fx: {
      2: { len: 480, harmonicType: 2, pitch: 55 + 3 + 12, slide: 2, slideLegato: true },
    } };
    p.bars[1].cols[480] = { mode: 'pick', v: 82, f: [null, null, 5, null, null, null], fx: {
      2: { len: 480, harmonicType: 2, pitch: 55 + 5 + 12, glideIn: true },
    } };
    p.bars[1].cols[960] = { mode: 'pick', v: 84, tambora: true, f: [0, 0, 0, 2, 2, 0], fx: {
      0: { len: 960 }, 1: { len: 960 }, 2: { len: 960 }, 3: { len: 960 }, 4: { len: 960 }, 5: { len: 960 },
    } };
    p.bars[1].cols[1920] = { mode: 'down', v: 84, roll: 4, f: [0, 0, 0, 2, 2, 0], fx: {
      0: { len: 960 }, 1: { len: 960 }, 2: { len: 960 }, 3: { len: 960 }, 4: { len: 960 }, 5: { len: 960 },
    } };
    p.bars[1].cols[2880] = { mode: 'down', v: 84, roll: 5, f: [0, 0, 0, 2, 2, 0], fx: {
      0: { len: 960 }, 1: { len: 960 }, 2: { len: 960 }, 3: { len: 960 }, 4: { len: 960 }, 5: { len: 960 },
    } };
    p.bars[1].rhythm = [mkR(0, 480), mkR(480, 480), mkR(960, 960), mkR(1920, 960), mkR(2880, 960)];

    // Bar 3: Tremolo 8th/16th/32nd + Polyphonic sustained bass + treble 32nd tremolo
    p.bars[2].cols[0] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, tremolo: 1 } } };
    p.bars[2].cols[960] = { mode: 'pick', v: 80, f: [7, null, null, null, null, null], fx: { 0: { len: 960, tremolo: 2 } } };
    p.bars[2].cols[1920] = { mode: 'pick', v: 80, f: [8, null, null, null, null, 0], fx: {
      0: { len: 1920, tremolo: 3 },
      5: { len: 1920 },
    } };
    p.bars[2].rhythm = [mkR(0, 960), mkR(960, 960), mkR(1920, 1920)];

    // Bar 4: Whole note ringing across mid-bar peg detune (E2 -> D2 over 960 ticks) + Bar 5 Drop-D fret 0, fret 2 & NH12
    p.bars[3].cols[0] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 3840 } } };
    p.bars[3].rhythm = [mkR(0, 3840)];
    p.bars[3].tuningChanges = [[960, 5, 38, 960]];
    p.bars.push(core.bar(4, 4));
    p.bars[4].cols[0] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } };
    p.bars[4].cols[960] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 2], fx: { 5: { len: 960 } } };
    p.bars[4].cols[1920] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 12], fx: { 5: { len: 960, harmonicType: 1, touch: 12, pitch: 50 } } };
    p.bars[4].cols[2880] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 2], fx: { 5: { len: 960, harmonicType: 2, touch: 9, pitch: 59 } } };
    p.bars[4].rhythm = [mkR(0, 960), mkR(960, 960), mkR(1920, 960), mkR(2880, 960)];

    // Inspect GP export downgrade warnings
    const warnRes = core.inspectGpExportWarnings(p);
    assert(warnRes.items.some(w => w.code === 'MID_SONG_TUNING'), 'inspectGpExportWarnings must report MID_SONG_TUNING');
    assert(warnRes.items.some(w => w.code === 'FINGERSTYLE_COMPOUND_FX' && /Tambora/.test(w.detailEn)), 'inspectGpExportWarnings must mention Tambora');

    // 3x consecutive GP7 binary round-trips
    let cur = core.validate(p);
    let rt1Snap = null;
    for (let cycle = 1; cycle <= 3; cycle++) {
      const bytes = core.exportGPBytes(cur);
      const sc = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings());
      if (cycle === 1) {
        // Verify native GP7 Rasgueado enum on Bar 2 beats 3 & 4
        const b2Beats = sc.tracks[0].staves[0].bars[1].voices[0].beats;
        assert.equal(b2Beats.find(bt => bt.playbackStart === 1920)?.rasgueado, alphaTab.model.Rasgueado.Eami, 'GP7 must emit native Rasgueado.Eami for roll=4');
        assert.equal(b2Beats.find(bt => bt.playbackStart === 2880)?.rasgueado, alphaTab.model.Rasgueado.Eamii, 'GP7 must emit native Rasgueado.Eamii for roll=5');
        const b3Beats = sc.tracks[0].staves[0].bars[2].voices[0].beats;
        assert.equal(b3Beats.find(bt => bt.playbackStart === 0)?.tremoloPicking?.marks, 1);
        assert.equal(b3Beats.find(bt => bt.playbackStart === 960)?.tremoloPicking?.marks, 2);
        assert.equal(b3Beats.find(bt => bt.playbackStart === 1920)?.tremoloPicking?.marks, 3);
      }
      cur = core.validate(core.fromGPProject(sc, { name: `p1-rt${cycle}` }));
      const snap = JSON.stringify({
        b1: cur.bars[0].cols,
        b2: cur.bars[1].cols,
        b2Ann: cur.bars[1].annotations,
        b3: cur.bars[2].cols,
        b3Ann: cur.bars[2].annotations,
        b4: cur.bars[3].cols,
        b4Tc: cur.bars[3].tuningChanges,
        b4Ann: cur.bars[3].annotations,
        b5: cur.bars[4].cols,
      });
      if (cycle === 1) rt1Snap = snap;
      if (cycle === 3) assert.equal(snap, rt1Snap, '3x GP7 round-trip must be completely idempotent (RT1 == RT3)');
    }

    // Verify all P1 fields survived 3x GP7 RT
    assert.equal(cur.bars[0].cols[0].fx[0].pitch, 64 + 2 + 12);
    assert.equal(cur.bars[0].cols[0].fx[1].touch, 9);
    assert.equal(cur.bars[0].cols[0].fx[1].pitch, 59 + 2 + 19);
    assert.equal(cur.bars[0].cols[960].fx[0].touch, 8);
    assert.equal(cur.bars[0].cols[960].fx[0].pitch, 64 + 3 + 24);
    assert.equal(cur.bars[0].cols[960].fx[1].touch, 12);
    assert.equal(cur.bars[0].cols[960].fx[1].pitch, 59 + 3 + 28);
    assert.equal(cur.bars[0].cols[1920].fx[0].touch, 23);
    assert.equal(cur.bars[0].cols[1920].fx[0].pitch, 64 + 4 + 19);
    assert.equal(cur.bars[0].cols[1920].fx[0].vib, true);
    assert.equal(cur.bars[0].cols[2880].fx[1].tapH, true);
    assert.equal(cur.bars[0].cols[2880].fx[1].harmonicType, 2);
    assert.equal(cur.bars[0].cols[2880].fx[1].touch, 10);
    assert(Array.isArray(cur.bars[0].cols[2880].fx[1].bend) && cur.bars[0].cols[2880].fx[1].bend.length >= 2);
    assert.equal(cur.bars[1].cols[0].fx[2].slide, 2);
    assert.equal(cur.bars[1].cols[0].fx[2].slideLegato, true);
    assert.equal(cur.bars[1].cols[960].tambora, true);
    assert.equal(cur.bars[1].cols[1920].roll, 4);
    assert.equal(cur.bars[1].cols[2880].roll, 5);
    assert.equal(cur.bars[2].cols[0].fx[0].tremolo, 1);
    assert.equal(cur.bars[2].cols[960].fx[0].tremolo, 2);
    assert.equal(cur.bars[2].cols[1920].fx[0].tremolo, 3, 'Polyphonic treble tremolo must survive 3x GP7 RT');
    assert.equal(cur.bars[2].cols[1920].fx[5].tremolo, undefined, 'Polyphonic bass must remain non-tremolo after 3x GP7 RT');
    assert.equal(cur.bars[3].cols[0].fx[5].len, 3840, 'Whole note ringing across mid-bar peg detune must keep full 3840 len');
    assert.deepEqual(JSON.parse(JSON.stringify(cur.bars[3].tuningChanges)), [[960, 5, 38, 960]]);
    assert.equal(cur.bars[4].cols[0].f[5], 0, 'Drop-D open 6th string fret 0 must NOT clamp/shift across GP7 RT');
    assert.equal(cur.bars[4].cols[960].f[5], 2, 'Drop-D fret 2 must stay fret 2 across GP7 RT');
    assert.equal(cur.bars[4].cols[1920].fx[5].pitch, 50, 'Drop-D 12th-fret NH pitch must remain D3 (50) across GP7 RT');
    assert.equal(cur.bars[4].cols[2880].fx[5].pitch, 59, 'Drop-D fret 2 AH+7 pitch must remain B3 (59) across GP7 RT');
    assert(!cur.bars[1].annotations?.[960], 'Tamb. token must not leak into user annotations');
    assert(!cur.bars[3].annotations?.[960], 'Peg token must not leak into user annotations');

    // MusicXML 4.0 round-trip
    const xml = core.exportMusicXML(p);
    assert(xml.includes('<tremolo type="single">1</tremolo>'), 'MusicXML must emit <tremolo type="single">1</tremolo>');
    assert(xml.includes('<tremolo type="single">3</tremolo>'), 'MusicXML must emit <tremolo type="single">3</tremolo>');
    assert(xml.includes('Tamb.'), 'MusicXML must emit Tamb.');
    assert(xml.includes('拧弦6↘D2(960)'), 'MusicXML must emit mid-note peg detune direction');
    const xmlSc = alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(xml, 'utf8'), new alphaTab.Settings());
    const rtXml = core.validate(core.fromGPProject(xmlSc, { name: 'p1-xml' }));
    assert.equal(rtXml.bars[1].cols[960]?.tambora, true, 'MusicXML Tambora must round-trip');
    assert.equal(rtXml.bars[1].cols[1920]?.roll, 4, 'MusicXML Ras x4 must round-trip');
    assert.equal(rtXml.bars[1].cols[2880]?.roll, 5, 'MusicXML Ras x5 must round-trip');
    assert.equal(rtXml.bars[2].cols[0]?.fx?.[0]?.tremolo, 1, 'MusicXML tremolo 8th must round-trip');
    assert.equal(rtXml.bars[2].cols[1920]?.fx?.[0]?.tremolo, 3, 'MusicXML tremolo 32nd must round-trip');
    assert.equal(rtXml.bars[3].cols[0]?.fx?.[5]?.len, 3840, 'MusicXML whole note across mid-bar peg detune must keep full 3840 len');
    assert.deepEqual(JSON.parse(JSON.stringify(rtXml.bars[3].tuningChanges)), [[960, 5, 38, 960]], 'MusicXML mid-note tuningChanges must round-trip');
    assert.equal(rtXml.bars[4].cols[0]?.f?.[5], 0, 'MusicXML Drop-D fret 0 must stay 0');
    assert.equal(rtXml.bars[4].cols[960]?.f?.[5], 2, 'MusicXML Drop-D fret 2 must stay 2');
    assert.equal(rtXml.bars[4].cols[1920]?.fx?.[5]?.pitch, 50, 'MusicXML Drop-D NH12 pitch must remain 50');

    console.log('  PASS  3x GP7 binary RT (RT1 == RT3) & MusicXML 4.0 round-trip verified');
  }

  // =========================================================================
  // PART 3 & 4: Browser UI, Engraving, MIDI Export & OfflineAudioContext
  // =========================================================================
  const browser = await launchBrowser();
  const pageErrors = [];
  try {
    const page = await browser.newPage({ offline: true, locale: 'zh-CN', viewport: { width: 1360, height: 840 } });
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });
    await page.waitForSelector('#homeView:not([hidden])');
    await page.click('#editView');
    await page.waitForSelector('#scoreViewport .scSvg');

    // 2b. MIDI export check (encodeMidiBytes lives in practice.js loaded in browser)
    const midiCheck = await page.evaluate(() => {
      const p = blank('P1 MIDI', 100);
      p.bars = [
        {
          n: 4, d: 4, len: 3840, name: '', tempo: [],
          tuningChanges: [[960, 5, 36, 960]], // -4 semitones (E2 -> C2) requires RPN 0,0 >= 4!
          cols: {
            0: { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 3840 } } },
            1920: { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, tremolo: 3 } } },
          },
          rhythm: [{ x: 0, len: 1920, den: 2, dots: 0 }, { x: 1920, len: 960, den: 4, dots: 0 }, { x: 2880, len: 960, den: 4, dots: 0, rest: true }],
        },
        {
          n: 4, d: 4, len: 3840, name: '', tempo: [],
          cols: { 0: { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } } },
          rhythm: [{ x: 0, len: 960, den: 4, dots: 0 }, { x: 960, len: 2880, den: 2, dots: 1, rest: true }],
        },
      ];
      ensureMultiTrack(p);
      p.tracks[0].bars = p.bars;
      const vp = validate(p);
      return Array.from(PracticeKit.encodeMidiBytes(vp, timing(vp)));
    });
    const midiTracks = parseMidiEvents(new Uint8Array(midiCheck));
    const allMidiEvs = midiTracks.flat();
    const noteOns = allMidiEvs.filter(e => e.type === 0x90 && e.d2 > 0);
    const pitchBends = allMidiEvs.filter(e => e.type === 0xe0);
    const ccEvs = allMidiEvs.filter(e => e.type === 0xb0);
    const hasRpnRange = ccEvs.some(e => e.d1 === 101 && e.d2 === 0) && ccEvs.some(e => e.d1 === 6 && e.d2 >= 4);
    const tremNotes = noteOns.filter(e => e.d1 === 69); // 1st string fret 5 = A4 (69)
    const bar2BassNote = noteOns.find(e => e.d1 === 36); // C2 (36) after detune
    assert(pitchBends.length >= 6, `MIDI peg ramp must emit Pitch Bend curve events (got ${pitchBends.length})`);
    assert.equal(hasRpnRange, true, 'MIDI peg ramp > 2 semitones must emit RPN 0,0 pitch-bend sensitivity >= 4');
    assert(tremNotes.length >= 7, `32nd tremolo over quarter note must emit >= 7 MIDI note-ons (got ${tremNotes.length})`);
    assert(bar2BassNote, 'Bar 2 open 6th string after E2->C2 detune must emit MIDI note 36 (C2)');
    console.log(`  PASS  MIDI export verified (${pitchBends.length} pitch-bend events, RPN>=4, ${tremNotes.length} tremolo hits, C2=36)`);

    // 3. Real Browser UI, Modals, Virtual Fretboard, Dual-Voice Tremolo Engraving, Overflow & i18n
    console.log('[3/4] Browser UI (Shift-cycle A.H./T.H./Ras., Tamb, Trem, Peg Detune modal, Fretboard & SVG)');
    const uiRes = await page.evaluate(() => {
      const deskOv1360 = document.documentElement.scrollWidth - window.innerWidth;
      window.GTPEditor.setGroupFolded('articulation', false);

      const missingActs = ['tambora', 'tremolo', 'bar:detune'].filter(id => !document.querySelector(`[data-gtp-act="${id}"]`));

      const p = project;
      while (p.bars.length < 2) p.bars.push(bar(4, 4));
      const b0 = p.bars[0], b1 = p.bars[1];
      b0.cols = {
        0: { mode: 'pick', v: 82, f: [2, null, null, null, null, null], fx: { 0: { len: 960 } } },
        960: { mode: 'pick', v: 82, f: [null, 3, null, null, null, null], fx: { 1: { len: 960 } } },
        1920: { mode: 'pick', v: 82, f: [0, 0, 0, 2, 2, 0], fx: { 0: { len: 960 }, 1: { len: 960 }, 2: { len: 960 }, 3: { len: 960 }, 4: { len: 960 }, 5: { len: 960 } } },
        2880: { mode: 'pick', v: 82, f: [0, 0, 0, 2, 2, 0], fx: { 0: { len: 960 }, 1: { len: 960 }, 2: { len: 960 }, 3: { len: 960 }, 4: { len: 960 }, 5: { len: 960 } } },
      };
      b0.rhythm = [{ x: 0, len: 960, den: 4, dots: 0 }, { x: 960, len: 960, den: 4, dots: 0 }, { x: 1920, len: 960, den: 4, dots: 0 }, { x: 2880, len: 960, den: 4, dots: 0 }];
      delete b0.tuningChanges;
      // Dual-voice Bar 2: sustained bass (len 1920, no tremolo) + treble (len 960, tremolo 32nd)
      b1.cols = {
        0: { mode: 'pick', v: 82, f: [5, null, null, null, null, 0], fx: { 0: { len: 960 }, 5: { len: 1920 } } },
        960: { mode: 'pick', v: 82, f: [7, null, null, null, null, null], fx: { 0: { len: 960 } } },
      };
      b1.rhythm = [{ x: 0, len: 960, den: 4, dots: 0 }, { x: 960, len: 960, den: 4, dots: 0 }, { x: 1920, len: 1920, den: 2, dots: 0, rest: true }];
      delete b1.tuningChanges;

      // 3a. A.H. Shift-cycle (+12 -> +7 -> +5 -> +9 -> +19 -> +7)
      pos.i = 0; pos.x = 0; pos.s = 0; redraw();
      const ahBtn = document.querySelector('[data-gtp-act="ah"]');
      ahBtn.click(); // +12
      const ah12 = { ht: b0.cols[0].fx[0].harmonicType, touch: b0.cols[0].fx[0].touch, pitch: b0.cols[0].fx[0].pitch };
      ahBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // +7
      const ah7 = { touch: b0.cols[0].fx[0].touch, pitch: b0.cols[0].fx[0].pitch };
      ahBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // +5
      const ah5 = { touch: b0.cols[0].fx[0].touch, pitch: b0.cols[0].fx[0].pitch };
      ahBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // +9
      const ah9 = { touch: b0.cols[0].fx[0].touch, pitch: b0.cols[0].fx[0].pitch };
      ahBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // +19
      const ah19 = { touch: b0.cols[0].fx[0].touch, pitch: b0.cols[0].fx[0].pitch };
      // Cycle from +19 -> off -> +12 -> +7 so SVG badge A.H. +7 is visible
      ahBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // off
      ahBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // +12
      ahBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // +7

      // 3b. Fretted T.H. on fret 3
      pos.i = 0; pos.x = 960; pos.s = 1; redraw();
      document.querySelector('[data-gtp-act="th"]').click();
      const frettedTh = {
        tapH: !!b0.cols[960].fx[1]?.tapH,
        ht: b0.cols[960].fx[1]?.harmonicType,
        pitch: b0.cols[960].fx[1]?.pitch,
      };

      // 3c. Tambora on beat 3
      pos.i = 0; pos.x = 1920; pos.s = 0; redraw();
      document.querySelector('[data-gtp-act="tambora"]').click();
      const tambOn = !!b0.cols[1920].tambora;

      // 3d. Ras. Shift-cycle (x2 -> x3 -> x4 -> x5) on beat 4
      pos.i = 0; pos.x = 2880; pos.s = 0; redraw();
      const rasBtn = document.querySelector('[data-gtp-act="ras"]');
      rasBtn.click(); // x2
      const r2 = b0.cols[2880].roll;
      rasBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // x3
      const r3 = b0.cols[2880].roll;
      rasBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // x4
      const r4 = b0.cols[2880].roll;
      rasBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // x5
      const r5 = b0.cols[2880].roll;

      // 3e. Tremolo on Bar 2 treble (string 0) only (bass string 5 stays non-tremolo)
      pos.i = 1; pos.x = 0; pos.s = 0; redraw();
      document.querySelector('[data-gtp-act="tremolo"]').click();
      const trem32 = b1.cols[0].fx[0]?.tremolo;
      const bassTrem = b1.cols[0].fx[5]?.tremolo;

      // 3f. Peg Detune modal on Bar 2 tick 0 (Drop D: 6th string -> D2)
      document.querySelector('[data-gtp-act="bar:detune"]').click();
      const pegModalOpen = !!document.getElementById('gtpPegDetuneModal');
      document.querySelector('[data-peg-preset="s6_d"]')?.click();
      document.getElementById('ok')?.click();
      const pegSaved = JSON.parse(JSON.stringify(b1.tuningChanges || []));

      // 3g. Verify live virtual fretboard updates across Bar 1 -> Bar 2 tuningChanges
      pos.i = 0; pos.x = 0; pos.s = 5; redraw();
      const bar1ActiveTuning = typeof activeBarTuning === 'function' ? [...activeBarTuning()] : null;
      pos.i = 1; pos.x = 0; pos.s = 5; redraw();
      const bar2ActiveTuning = typeof activeBarTuning === 'function' ? [...activeBarTuning()] : null;

      // 3h. SVG engraving inspection
      const vp = document.getElementById('scoreViewport');
      const svgText = vp?.textContent || '';
      const tremSlashCount = vp ? vp.querySelectorAll('.scTremoloSlash').length : 0;
      const pegBadgeCount = vp ? vp.querySelectorAll('.scPegBadge').length : 0;
      const hasPegText = svgText.includes('⑥') && svgText.includes('D2');
      const hasAh7Badge = /A\.H\.\s*\+7/.test(svgText);
      const hasTambLabel = svgText.includes('Tamb.');
      const hasRas5Label = svgText.includes('Ras.×5') || svgText.includes('Ras.5');

      // 3i. Clear FX clears tremolo cleanly
      pos.i = 1; pos.x = 0; pos.s = 0; redraw();
      document.querySelector('[data-gtp-act="clearFx"]').click();
      const tremAfterClear = b1.cols[0].fx?.[0]?.tremolo;
      pos.i = 0; pos.x = 1920; pos.s = 0; redraw();
      document.querySelector('[data-gtp-act="clearFx"]').click();
      const tambAfterClear = b0.cols[1920].tambora;

      // 3j. i18n check
      window.GenmuI18n?.setLang('en');
      const enPegLabel = document.querySelector('[data-gtp-act="bar:detune"]')?.textContent || '';
      const enTambLabel = document.querySelector('[data-gtp-act="tambora"]')?.textContent || '';
      window.GenmuI18n?.setLang('zh');

      return {
        deskOv1360, missingActs,
        ah12, ah7, ah5, ah9, ah19,
        frettedTh, tambOn, r2, r3, r4, r5,
        trem32, bassTrem, pegModalOpen, pegSaved,
        bar1ActiveTuning, bar2ActiveTuning,
        tremSlashCount, pegBadgeCount, hasPegText, hasAh7Badge, hasTambLabel, hasRas5Label,
        tremAfterClear, tambAfterClear, enPegLabel, enTambLabel,
      };
    });

    await page.setViewportSize({ width: 1024, height: 768 });
    const deskOv1024 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await page.setViewportSize({ width: 1360, height: 840 });

    assert.equal(uiRes.deskOv1360, 0, `1360x840 overflow must be 0, got ${uiRes.deskOv1360}`);
    assert.equal(deskOv1024, 0, `1024x768 overflow must be 0, got ${deskOv1024}`);
    assert.deepEqual(uiRes.missingActs, [], `Missing P1 palette buttons: ${uiRes.missingActs}`);
    assert.equal(uiRes.ah12.ht, 2);
    assert.equal(uiRes.ah12.pitch, 64 + 2 + 12);
    assert.equal(uiRes.ah7.touch, 9);
    assert.equal(uiRes.ah7.pitch, 64 + 2 + 19);
    assert.equal(uiRes.ah5.touch, 7);
    assert.equal(uiRes.ah5.pitch, 64 + 2 + 24);
    assert.equal(uiRes.ah9.touch, 11);
    assert.equal(uiRes.ah9.pitch, 64 + 2 + 28);
    assert.equal(uiRes.ah19.touch, 21);
    assert.equal(uiRes.ah19.pitch, 64 + 2 + 19);
    assert.equal(uiRes.frettedTh.tapH, true);
    assert.equal(uiRes.frettedTh.ht, 2);
    assert.equal(uiRes.frettedTh.pitch, 59 + 3 + 12);
    assert.equal(uiRes.tambOn, true);
    assert.deepEqual([uiRes.r2, uiRes.r3, uiRes.r4, uiRes.r5], [2, 3, 4, 5]);
    assert.equal(uiRes.trem32, 3);
    assert.equal(uiRes.bassTrem, undefined);
    assert.equal(uiRes.pegModalOpen, true);
    assert.equal(uiRes.pegSaved.length, 1);
    assert.equal(uiRes.pegSaved[0][1], 5);
    assert.equal(uiRes.pegSaved[0][2], 38);
    assert.equal(uiRes.bar1ActiveTuning[5], 40, 'Bar 1 virtual fretboard tuning[5] must be E2 (40)');
    assert.equal(uiRes.bar2ActiveTuning[5], 38, 'Bar 2 virtual fretboard tuning[5] must update to D2 (38)');
    // Dual-voice bar has 3 slashes ONLY on the treble voice (NOT 6 across both voices!)
    assert.equal(uiRes.tremSlashCount, 3, `Voice-scoped 32nd tremolo in dual-voice bar must draw 3 slashes on treble stem only (got ${uiRes.tremSlashCount})`);
    assert(uiRes.pegBadgeCount >= 1 && uiRes.hasPegText, `SVG scPegBadge missing (count=${uiRes.pegBadgeCount}, hasPegText=${uiRes.hasPegText})`);
    assert.equal(uiRes.hasAh7Badge, true, 'SVG must display A.H.+7 badge');
    assert.equal(uiRes.hasTambLabel, true, 'SVG must display Tamb. tag');
    assert.equal(uiRes.hasRas5Label, true, 'SVG must display Ras.x5 tag');
    assert.equal(uiRes.tremAfterClear, undefined, 'Clear FX must clear fx.tremolo');
    assert.equal(uiRes.tambAfterClear, undefined, 'Clear FX must clear c.tambora');
    assert(/Detune/i.test(uiRes.enPegLabel), `English peg label missing: ${uiRes.enPegLabel}`);
    assert(/Tamb/i.test(uiRes.enTambLabel), `English tambora label missing: ${uiRes.enTambLabel}`);
    console.log('  PASS  All P1 UI controls, Shift-cycles, #gtpPegDetuneModal, live fretboard, SVG engraving, i18n & zero overflow verified');

    // =========================================================================
    // PART 4: Real OfflineAudioContext wood228 Acoustic Measurements
    // =========================================================================
    console.log('[4/4] Real OfflineAudioContext wood228 acoustic measurements & 0 quarantined samples');

    async function renderAndInspect(proj, tailSec = 0.4) {
      const res = await page.evaluate(async ({ rawProj, tail }) => {
        const p = validate(clone(rawProj));
        const clock = timing(p);
        const evs = arrangeAll(p, clock, 0);
        const quarantined = evs
          .filter(e => e.s < 6 && !e.fx?.dead && e.fx?.pitch == null && typeof WOOD228_QUARANTINED !== 'undefined' && WOOD228_QUARANTINED.has(e.id))
          .map(e => e.id);
        const sr = 48000;
        const frames = Math.ceil((clock.time + tail) * sr);
        const octx = new OfflineAudioContext(2, frames, sr);
        const b = bus(octx, p);
        if (typeof phraseGain === 'function') phraseGain(p, clock, b, 0.02, 0);
        const bufs = await Promise.all(evs.map(eventAudio));
        for (let i = 0; i < evs.length; i++) voice(octx, b, evs[i], bufs[i], 0.02);
        const rendered = await octx.startRendering();
        const L = rendered.getChannelData(0), R = rendered.getChannelData(1);
        const mono = new Float32Array(frames);
        for (let i = 0; i < frames; i++) mono[i] = 0.5 * (L[i] + R[i]);
        const bytes = new Uint8Array(mono.buffer);
        const parts = [];
        for (let i = 0; i < bytes.length; i += 0x8000) {
          parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
        }
        return {
          b64: btoa(parts.join('')),
          frames,
          sr,
          quarantined,
          evs: evs.map(e => ({
            s: e.s, f: e.f, at: e.at, end: e.end, id: e.id,
            spot: e.fx?.spot, hand: e.fx?.hand, body: !!e.fx?.body,
            tambora: !!e.fx?.tambora, tamboraHit: !!e.fx?.tamboraHit, wood228Harm: e.fx?.wood228Harm || null,
            pitch: e.fx?.pitch ?? null, tremolo: !!e.fx?.tremoloSub,
            harmSlides: e.harmSlides ? e.harmSlides.length : 0,
            vibPts: e.s < 6 && typeof vibPoints === 'function' ? vibPoints(e, e.end - e.at)?.length || 0 : 0,
          })),
        };
      }, { rawProj: proj, tail: tailSec });
      const buf = Buffer.from(res.b64, 'base64');
      const M = new Float32Array(buf.buffer, buf.byteOffset, res.frames);
      return { M, sr: res.sr, quarantined: res.quarantined, evs: res.evs };
    }

    // 4a. Multi-node A.H. (+12, +7, +5, +9, +19) & Fretted T.H. (+12, +7) rendered Hz within +-10 cents
    const harmCases = [
      { name: 'AH+12 (s3 f2)', s: 3, f: 2, node: 12, semi: 12, tapH: false },
      { name: 'AH+7  (s3 f2)', s: 3, f: 2, node: 7,  semi: 19, tapH: false },
      { name: 'AH+5  (s4 f2)', s: 4, f: 2, node: 5,  semi: 24, tapH: false },
      { name: 'AH+9  (s5 f2)', s: 5, f: 2, node: 9,  semi: 28, tapH: false },
      { name: 'AH+19 (s3 f2)', s: 3, f: 2, node: 19, semi: 19, tapH: false },
      { name: 'TH+12 (s3 f3)', s: 3, f: 3, node: 12, semi: 12, tapH: true  },
      { name: 'TH+7  (s4 f3)', s: 4, f: 3, node: 7,  semi: 19, tapH: true  },
    ];
    const stdTuning = [64, 59, 55, 50, 45, 40];
    for (const hc of harmCases) {
      const ph = mkBase(hc.name, { bars: 1, bpm: 80 });
      const targetMidi = stdTuning[hc.s] + hc.f + hc.semi;
      const targetHz = midiToHz(targetMidi);
      const col = { mode: 'pick', v: 86, f: Array(6).fill(null), fx: {} };
      if (hc.tapH) col.tapH = true;
      col.f[hc.s] = hc.f;
      col.fx[hc.s] = {
        len: 1920,
        harmonicType: 2,
        pitch: targetMidi,
        ...(hc.node !== 12 ? { touch: hc.f + hc.node } : {}),
        ...(hc.tapH ? { tapH: true } : {}),
      };
      ph.bars[0].cols[0] = col;
      const rh = await renderAndInspect(ph, 0.25);
      assert.deepEqual(rh.quarantined, [], `${hc.name} must not use quarantined samples`);
      const hEv = rh.evs.find(e => e.s === hc.s && e.pitch != null);
      assert(hEv && hEv.id.startsWith('rh_'), `${hc.name} must use real wood228 rh_* harmonic take (got ${hEv?.id})`);
      const actualHz = estimateHz(rh.M, rh.sr, 0.08, 0.45, targetHz * 0.75, targetHz * 1.35);
      const errC = centsErr(actualHz, targetHz);
      console.log(`  ${hc.name}: target=${targetHz.toFixed(1)} Hz, actual=${actualHz.toFixed(1)} Hz (${errC >= 0 ? '+' : ''}${errC.toFixed(1)}c, take=${hEv.id})`);
      assert(Math.abs(errC) <= 10, `${hc.name} pitch error ${errC.toFixed(1)}c exceeds +-10c`);
    }

    // 4b. Harmonic Bend (+200c), Harmonic Legato Slide (3 -> 5 single attack +200c) & Harmonic Vibrato
    {
      const phb = mkBase('HarmBend', { bars: 1, bpm: 80 });
      phb.bars[0].cols[0] = { mode: 'pick', v: 88, f: [null, null, 3, null, null, null], fx: {
        2: { len: 1920, harmonicType: 2, pitch: 55 + 3 + 12, bend: [[0, 0], [0.25, 200], [1, 200]] },
      } };
      const rhb = await renderAndInspect(phb, 0.25);
      const targetStart = midiToHz(70);
      const targetEnd = midiToHz(72);
      const hz0 = estimateHz(rhb.M, rhb.sr, 0.05, 0.14, targetStart * 0.8, targetEnd * 1.2);
      const hz1 = estimateHz(rhb.M, rhb.sr, 0.60, 1.00, targetStart * 0.8, targetEnd * 1.2);
      console.log(`  Harmonic Bend: ${hz0.toFixed(1)} Hz -> ${hz1.toFixed(1)} Hz (target ${targetStart.toFixed(1)} -> ${targetEnd.toFixed(1)} Hz)`);
      assert(Math.abs(centsErr(hz1, targetEnd)) <= 15, `Harmonic bend hold must reach ${targetEnd.toFixed(1)} Hz (got ${hz1.toFixed(1)} Hz)`);

      const phs = mkBase('HarmSlide', { bars: 1, bpm: 80 });
      phs.bars[0].cols[0] = { mode: 'pick', v: 88, f: [null, null, 3, null, null, null], fx: {
        2: { len: 960, harmonicType: 2, pitch: 70, slide: 2, slideLegato: true },
      } };
      phs.bars[0].cols[960] = { mode: 'pick', v: 88, f: [null, null, 5, null, null, null], fx: {
        2: { len: 960, harmonicType: 2, pitch: 72, glideIn: true, vib: true },
      } };
      const rhs = await renderAndInspect(phs, 0.25);
      const harmStringEvs = rhs.evs.filter(e => e.s === 2 && e.pitch != null);
      assert.equal(harmStringEvs.length, 1, `Harmonic legato slide must merge into single harmonic voice (got ${harmStringEvs.length})`);
      assert(harmStringEvs[0].harmSlides >= 1, 'Merged harmonic slide must carry harmSlides segment');
      assert(harmStringEvs[0].vibPts > 10, 'Harmonic vibrato on fretted stopped harmonic must generate vibPoints');
      const hsStart = estimateHz(rhs.M, rhs.sr, 0.08, 0.35, targetStart * 0.8, targetEnd * 1.2);
      const hsEnd = estimateHz(rhs.M, rhs.sr, 0.90, 1.30, targetStart * 0.8, targetEnd * 1.2);
      console.log(`  Harmonic Slide: ${hsStart.toFixed(1)} Hz -> ${hsEnd.toFixed(1)} Hz (1 attack, vibPts=${harmStringEvs[0].vibPts})`);
      assert(Math.abs(centsErr(hsStart, targetStart)) <= 12, `Harmonic slide start must be ~${targetStart.toFixed(1)} Hz`);
      assert(Math.abs(centsErr(hsEnd, targetEnd)) <= 18, `Harmonic slide end must glide up to ~${targetEnd.toFixed(1)} Hz (got ${hsEnd.toFixed(1)} Hz)`);
    }

    // 4c. Tambora: bridge thump (spot=1, hand=0) + faster percussive decay vs plain chord
    {
      const pPlain = mkBase('PlainChord', { bars: 1, bpm: 80 });
      pPlain.bars[0].cols[0] = { mode: 'pick', v: 84, f: [0, 0, 0, 2, 2, 0], fx: { 0: { len: 1920 }, 1: { len: 1920 }, 2: { len: 1920 }, 3: { len: 1920 }, 4: { len: 1920 }, 5: { len: 1920 } } };
      const pTamb = mkBase('TamboraChord', { bars: 1, bpm: 80 });
      pTamb.bars[0].cols[0] = { mode: 'pick', v: 84, tambora: true, f: [0, 0, 0, 2, 2, 0], fx: { 0: { len: 1920 }, 1: { len: 1920 }, 2: { len: 1920 }, 3: { len: 1920 }, 4: { len: 1920 }, 5: { len: 1920 } } };
      const rPlain = await renderAndInspect(pPlain, 0.2);
      const rTamb = await renderAndInspect(pTamb, 0.2);
      assert.deepEqual(rTamb.quarantined, [], 'Tambora must not use quarantined samples');
      assert(rTamb.evs.some(e => e.s === 6 && e.body && e.tamboraHit && /^hit_1_0_/.test(e.id)), 'Tambora must emit bridge-side body thump (hit_1_0_*, tamboraHit=true)');
      const plainAttack = rms(rPlain.M, Math.floor(0.02 * 48000), Math.floor(0.14 * 48000));
      const plainTail = rms(rPlain.M, Math.floor(0.65 * 48000), Math.floor(1.10 * 48000));
      const tambAttack = rms(rTamb.M, Math.floor(0.02 * 48000), Math.floor(0.14 * 48000));
      const tambTail = rms(rTamb.M, Math.floor(0.65 * 48000), Math.floor(1.10 * 48000));
      const plainDecay = plainTail / Math.max(1e-6, plainAttack);
      const tambDecay = tambTail / Math.max(1e-6, tambAttack);
      console.log(`  Tambora decay ratio: tambora=${tambDecay.toFixed(3)} vs plain=${plainDecay.toFixed(3)} (attack=${tambAttack.toFixed(4)})`);
      assert(tambAttack > 0.02, `Tambora must have strong audible attack (got ${tambAttack})`);
      assert(tambDecay < plainDecay * 0.65, `Tambora must decay noticeably faster than plain chord (${tambDecay.toFixed(3)} vs ${plainDecay.toFixed(3)})`);
    }

    // 4d. Rasgueado x4 & x5: escalating pass & string counts, 0 quarantined
    {
      const pR3 = mkBase('Ras3', { bars: 1, bpm: 90 });
      pR3.bars[0].cols[0] = { mode: 'down', v: 84, roll: 3, f: [0, 0, 0, 2, 2, 0] };
      const pR4 = mkBase('Ras4', { bars: 1, bpm: 90 });
      pR4.bars[0].cols[0] = { mode: 'down', v: 84, roll: 4, f: [0, 0, 0, 2, 2, 0] };
      const pR5 = mkBase('Ras5', { bars: 1, bpm: 90 });
      pR5.bars[0].cols[0] = { mode: 'down', v: 84, roll: 5, f: [0, 0, 0, 2, 2, 0] };
      const r3 = await renderAndInspect(pR3, 0.2);
      const r4 = await renderAndInspect(pR4, 0.2);
      const r5 = await renderAndInspect(pR5, 0.2);
      assert.deepEqual(r4.quarantined, [], 'Rasgueado x4 must have 0 quarantined samples');
      assert.deepEqual(r5.quarantined, [], 'Rasgueado x5 must have 0 quarantined samples');
      const n3 = r3.evs.filter(e => e.s < 6).length;
      const n4 = r4.evs.filter(e => e.s < 6).length;
      const n5 = r5.evs.filter(e => e.s < 6).length;
      console.log(`  Rasgueado string events: x3=${n3}, x4=${n4}, x5=${n5}`);
      assert(n4 > n3 && n5 > n4, `Rasgueado event count must strictly increase x3(${n3}) < x4(${n4}) < x5(${n5})`);
    }

    // 4e. Tremolo 32nd: distinct re-pluck envelope peaks & 0 quarantined samples
    {
      const pTrem = mkBase('Trem32', { bars: 1, bpm: 80 });
      // Half note (1920 ticks = 1.5s at 80 BPM) with 32nd tremolo (120 ticks = 93.75ms -> 16 attacks!)
      pTrem.bars[0].cols[0] = { mode: 'pick', v: 84, f: [5, null, null, null, null, null], fx: { 0: { len: 1920, tremolo: 3 } } };
      const rTrem = await renderAndInspect(pTrem, 0.2);
      assert.deepEqual(rTrem.quarantined, [], 'Tremolo 32nd must have 0 quarantined samples');
      const tEvs = rTrem.evs.filter(e => e.s === 0);
      assert.equal(tEvs.length, 16, `Half-note 32nd tremolo must expand into 16 sub-strokes (got ${tEvs.length})`);
      // Measure short-window envelope modulation across the first 1.2s to verify audible re-plucks
      const winSamples = Math.floor(0.015 * 48000);
      const stepSamples = Math.floor(0.010 * 48000);
      const env = [];
      for (let i = Math.floor(0.02 * 48000); i < Math.floor(1.30 * 48000); i += stepSamples) {
        env.push(rms(rTrem.M, i, i + winSamples));
      }
      let peaks = 0;
      for (let i = 1; i < env.length - 1; i++) {
        if (env[i] > env[i - 1] && env[i] >= env[i + 1] && env[i] > 0.015) peaks++;
      }
      console.log(`  Tremolo 32nd: ${tEvs.length} sub-strokes, ${peaks} audible envelope peaks, 0 quarantined`);
      assert(peaks >= 8, `Tremolo 32nd must produce >= 8 distinct audible re-pluck peaks (got ${peaks})`);
    }

    // 4f. Continuous Peg Detune (6th string E2 -> D2 & 12th-fret NH E3 -> D3 over 960 ticks)
    {
      // At 60 BPM: 960 ticks = 1.000 s!
      // Onset at 0.02s (+0.02s render pad), ramp [1.02s .. 2.02s], settled [2.02s .. 4.02s]
      const pPegStr = mkBase('PegStr', { bars: 1, bpm: 60 });
      pPegStr.bars[0].cols[0] = { mode: 'pick', v: 80, f: [null, null, null, null, null, 0], fx: { 5: { len: 3840 } } };
      pPegStr.bars[0].tuningChanges = [[960, 5, 38, 960]];
      const rPegStr = await renderAndInspect(pPegStr, 0.2);
      assert.deepEqual(rPegStr.quarantined, [], 'Peg detune must not use quarantined samples');
      const sOnsetHz = estimateHz(rPegStr.M, rPegStr.sr, 0.45, 0.95, 62, 100);
      const sMidHz = estimateHz(rPegStr.M, rPegStr.sr, 1.44, 1.60, 62, 100);
      const sTailHz = estimateHz(rPegStr.M, rPegStr.sr, 2.20, 2.85, 62, 100);
      const errOnset = centsErr(sOnsetHz, midiToHz(40));
      const errMid = centsErr(sMidHz, midiToHz(39));
      const errTail = centsErr(sTailHz, midiToHz(38));
      console.log(`  Peg Detune (Open E2->D2): onset=${sOnsetHz.toFixed(2)} Hz (${errOnset.toFixed(1)}c), mid=${sMidHz.toFixed(2)} Hz (${errMid.toFixed(1)}c), tail=${sTailHz.toFixed(2)} Hz (${errTail.toFixed(1)}c)`);
      assert(Math.abs(errOnset) <= 10, `Peg onset E2 pitch error ${errOnset.toFixed(1)}c exceeds +-10c`);
      assert(Math.abs(errMid) <= 15, `Peg mid-ramp Eb2 pitch error ${errMid.toFixed(1)}c exceeds +-15c`);
      assert(Math.abs(errTail) <= 10, `Peg settled tail D2 pitch error ${errTail.toFixed(1)}c exceeds +-10c`);

      // 12th-fret NH E3 (164.81 Hz) -> D3 (146.83 Hz) over 960 ticks
      const pPegNh = mkBase('PegNH', { bars: 1, bpm: 60 });
      pPegNh.bars[0].cols[0] = { mode: 'pick', v: 90, f: [null, null, null, null, null, 12], fx: { 5: { len: 3840, harmonicType: 1, touch: 12, pitch: 52 } } };
      pPegNh.bars[0].tuningChanges = [[960, 5, 38, 960]];
      const rPegNh = await renderAndInspect(pPegNh, 0.2);
      const hOnsetHz = estimateHz(rPegNh.M, rPegNh.sr, 0.15, 0.70, 125, 195);
      const hMidHz = estimateHz(rPegNh.M, rPegNh.sr, 1.44, 1.60, 125, 195);
      const hTailHz = estimateHz(rPegNh.M, rPegNh.sr, 2.20, 2.85, 125, 195);
      const hErrOn = centsErr(hOnsetHz, midiToHz(52));
      const hErrMid = centsErr(hMidHz, midiToHz(51));
      const hErrTail = centsErr(hTailHz, midiToHz(50));
      console.log(`  Peg Detune (NH12 E3->D3): onset=${hOnsetHz.toFixed(2)} Hz (${hErrOn.toFixed(1)}c), mid=${hMidHz.toFixed(2)} Hz (${hErrMid.toFixed(1)}c), tail=${hTailHz.toFixed(2)} Hz (${hErrTail.toFixed(1)}c)`);
      assert(Math.abs(hErrOn) <= 10, `NH peg onset E3 pitch error ${hErrOn.toFixed(1)}c exceeds +-10c`);
      assert(Math.abs(hErrMid) <= 15, `NH peg mid-ramp Eb3 pitch error ${hErrMid.toFixed(1)}c exceeds +-15c`);
      assert(Math.abs(hErrTail) <= 10, `NH peg settled tail D3 pitch error ${hErrTail.toFixed(1)}c exceeds +-10c`);
    }

    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
    console.log('ALL P1 TECHNIQUE TESTS PASSED.');
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
