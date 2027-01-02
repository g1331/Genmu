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

    // 1b. sliceProject folding mid-flight cross-bar ramp into tuningCarry (P0-2 & P2-1)
    const sliced = core.sliceProject(pt, 1, 2);
    assert.equal(sliced.tuning[5], 39, `sliceProject starting mid-ramp should inherit starting pitch ~39, got ${sliced.tuning[5]}`);
    assert.deepEqual(
      JSON.parse(JSON.stringify(sliced.tuningCarry)),
      [[5, 39, 38, 960]],
      'sliceProject must carry remaining cross-bar ramp [5, 39, 38, 960] in tuningCarry'
    );
    assert.equal(core.effectiveTuningAt(sliced, 0, 0, { exact: true })[5], 39);
    assert(Math.abs(core.effectiveTuningAt(sliced, 0, 480, { exact: true })[5] - 38.5) < 1e-6);
    assert.equal(core.effectiveTuningAt(sliced, 0, 960)[5], 38);

    // P2-1 fractional carry (39.5 exact) + P0-2 64-entry bar cap on sliceProject
    const ptFrac = createBlankScore({ title: 'PegFrac64', bars: 2, bpm: 100 });
    ptFrac.bars[0].tuningChanges = [[3360, 5, 38, 1920]]; // 480/1920 = 0.25 of -2st => 39.5 at bar 2 tick 0
    ptFrac.bars[1].tuningChanges = Array.from({ length: 64 }, (_, k) => [60 + k * 50, 4, 45 - (k % 2), 0]);
    const slicedFrac = core.validate(core.sliceProject(ptFrac, 1, 2));
    assert(Math.abs(slicedFrac.tuningCarry[0][1] - 39.5) < 1e-6, `Fractional carry must preserve 39.5, got ${slicedFrac.tuningCarry?.[0]?.[1]}`);
    assert(Math.abs(core.effectiveTuningAt(slicedFrac, 0, 0, { exact: true })[5] - 39.5) < 1e-6, 'Fractional carry onset must evaluate to 39.5');
    assert.equal(slicedFrac.bars[0].tuningChanges.length, 64, '64-entry bar must survive sliceProject + validate without overflow');

    // R2-P0-01: Interrupted cross-bar ramp with fractional toMidi (39.5 -> 39.25), double-slice idempotency, & tick-0 override carry
    {
      const pR2P0 = createBlankScore({ title: 'R2P0FracEnd', bars: 2, bpm: 100 });
      pR2P0.bars[0].tuningChanges = [[3360, 5, 38, 1920]];
      pR2P0.bars[1].tuningChanges = [[240, 5, 40, 960]];
      const sl1 = core.validate(core.sliceProject(pR2P0, 1, 2));
      assert(Math.abs(core.effectiveTuningAt(sl1, 0, 0, { exact: true })[5] - 39.5) < 1e-6);
      assert(Math.abs(core.effectiveTuningAt(sl1, 0, 120, { exact: true })[5] - 39.375) < 1e-6);
      assert(Math.abs(core.effectiveTuningAt(sl1, 0, 240, { exact: true })[5] - 39.25) < 1e-6);
      assert(Math.abs(core.effectiveTuningAt(sl1, 0, 720, { exact: true })[5] - 39.625) < 1e-6);
      assert(Math.abs(core.effectiveTuningAt(sl1, 0, 1200, { exact: true })[5] - 40.0) < 1e-6);
      // Double-slice idempotency
      const sl2 = core.validate(core.sliceProject(sl1, 0, 1));
      assert(Math.abs(core.effectiveTuningAt(sl2, 0, 0, { exact: true })[5] - 39.5) < 1e-6, 'Double-slice must preserve 39.5 carry');
      assert(Math.abs(core.effectiveTuningAt(sl2, 0, 240, { exact: true })[5] - 39.25) < 1e-6, 'Double-slice must preserve 39.25 end');
      // Tick-0 override from fractional 39.5 back to 40
      const pTick0 = createBlankScore({ title: 'R2P0Tick0', bars: 2, bpm: 100 });
      pTick0.bars[0].tuningChanges = [[3360, 5, 38, 1920]];
      pTick0.bars[1].tuningChanges = [[0, 5, 40, 960]];
      const slT0 = core.validate(core.sliceProject(pTick0, 1, 2));
      assert(Math.abs(core.effectiveTuningAt(slT0, 0, 0, { exact: true })[5] - 39.5) < 1e-6, 'Tick-0 override slice must attack at 39.5');
      assert(Math.abs(core.effectiveTuningAt(slT0, 0, 480, { exact: true })[5] - 39.75) < 1e-6, 'Tick-0 override slice must pass 39.75 at midpoint');
      assert(Math.abs(core.effectiveTuningAt(slT0, 0, 960, { exact: true })[5] - 40.0) < 1e-6);
    }

    // R2-P1-01: Multi-track sliceProject playback isolates per-track tuningCarry regardless of activeTrack
    {
      const pMtCarry = createBlankScore({ title: 'MtCarry', bars: 2, bpm: 100 });
      core.ensureMultiTrack(pMtCarry);
      core.addTrack(pMtCarry, 'guitar', { name: 'Track B', select: false });
      pMtCarry.tracks[0].bars[0].tuningChanges = [[3360, 5, 38, 1920]];
      pMtCarry.tracks[0].bars[1].cols[0] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } };
      pMtCarry.tracks[1].bars[1].cols[0] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } };
      const slMt = core.validate(core.sliceProject(pMtCarry, 1, 2));
      for (const activeIdx of [0, 1]) {
        core.selectTrack(slMt, activeIdx);
        const evs = core.arrangeAll(slMt, core.timing(slMt), 0);
        const evA = evs.find(e => e.trackIndex === 0 && e.s === 5);
        const evB = evs.find(e => e.trackIndex === 1 && e.s === 5);
        assert(evA && Math.abs(evA.onsetBaseMidi - 39.5) < 1e-4, `activeTrack=${activeIdx}: Track A must start at 39.5, got ${evA?.onsetBaseMidi}`);
        assert(evB && Math.abs(evB.onsetBaseMidi - 40.0) < 1e-4, `activeTrack=${activeIdx}: Track B must stay at 40.0, got ${evB?.onsetBaseMidi}`);
      }
    }

    // P0-2 AI 65th tuningChanges entry rejected cleanly
    const full64 = createBlankScore({ title: 'PegCap64', bars: 1, bpm: 100 });
    full64.bars[0].tuningChanges = Array.from({ length: 64 }, (_, k) => [k * 50, 4, 45 - (k % 2), 0]);
    assert.equal(patchBars(full64, [{ op: 'set_tuning', bar: 1, tick: 3500, s: 5, note: 'D2', rampTicks: 0 }]).ok, false, '65th tuningChanges entry in one bar must fail');

    // P0-1 & R2-P2-07 Rolled +7 A.H. & legacy engines with real firstString + tracks[0].firstString switching
    {
      const pRollAh = createBlankScore({ title: 'RollAH', bars: 1, bpm: 100 });
      pRollAh.bars[0].cols[0] = {
        mode: 'down', roll: 3, v: 84,
        f: [2, 3, 2, null, null, null],
        fx: { 0: { len: 960, harmonicType: 2, touch: 9, pitch: 85 }, 1: { len: 960 }, 2: { len: 960 } },
      };
      for (const eng of ['wood228', 'classic', 'e16', 'six', 'hybrid', 'live227']) {
        const pe = core.clone(pRollAh);
        pe.firstString = eng;
        pe.tracks[0].firstString = eng;
        core.validate(pe);
        const evs = core.arrangeAll(pe, core.timing(pe), 0);
        assert(evs.length > 0, `firstString=${eng} must schedule rolled +7 A.H. without throwing`);
        if (eng === 'wood228' || eng === 'e16' || eng === 'six' || eng === 'hybrid' || eng === 'live227') {
          assert(evs.some(e => e.s === 0 && e.id.startsWith('rh_')), `firstString=${eng} must normalize to wood228 and select rh_* for rolled +7 A.H.`);
          assert.equal(pe.firstString, eng, `Playback normalization must not mutate saved firstString=${eng}`);
        }
      }
      const pLegH = createBlankScore({ title: 'LegH', bars: 1, bpm: 100 });
      pLegH.firstString = 'classic'; pLegH.tracks[0].firstString = 'classic';
      pLegH.bars[0].cols[0] = { mode: 'pick', v: 82, f: [12, 2, null, null, null, null], fx: { 0: { len: 960, harmonicType: 1, touch: 12, pitch: 76 }, 1: { len: 960, harmonicType: 2, touch: 9, pitch: 80 } } };
      assert(core.arrangeAll(core.validate(pLegH), core.timing(pLegH), 0).length >= 2, 'classic engine must render NH & AH without throwing');

      // R2-P1-04: e16 firstString must keep pegDetune on 1st-string note (not strip it via physical string worker)
      const pE16Peg = createBlankScore({ title: 'E16Peg', bars: 1, bpm: 60 });
      pE16Peg.firstString = 'e16'; pE16Peg.tracks[0].firstString = 'e16';
      pE16Peg.bars[0].tuningChanges = [[480, 0, 62, 960]];
      pE16Peg.bars[0].cols[0] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: { 0: { len: 1920 } } };
      const evE16 = core.arrangeAll(core.validate(pE16Peg), core.timing(pE16Peg), 0).find(e => e.s === 0);
      assert(evE16 && Array.isArray(evE16.pegDetune) && evE16.pegDetune.length >= 2, 'e16 1st-string note with pegDetune must retain pegDetune');
    }

    // R2-P1-02, R2-P1-05, R2-P1-06, R2-P1-07, R2-P1-08, R2-P1-09, R2-P1-11, R2-P1-18, R2-P1-19, R2-P2-05, R2-P2-06
    {
      // R2-P1-02 & R2-P1-09: Interrupted fractional ramp harmonic onset (exact 52 & 61) + readBars consistency
      const pR202 = createBlankScore({ title: 'R2FracHarm', bars: 1, bpm: 60 });
      pR202.bars[0].tuningChanges = [[0, 5, 38, 960], [360, 5, 40, 960]];
      const r02 = patchBars(pR202, [
        { op: 'set_note', bar: 1, tick: 0, s: 5, f: 12, len: 960 },
        { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'nh' },
      ]);
      assert.equal(r02.ok, true);
      const ev02 = core.arrangeAll(core.validate(r02.project), core.timing(r02.project), 0).find(e => e.s === 5);
      assert(Math.abs(ev02.fx.pitch - 52) < 1e-4, `Interrupted fractional ramp N.H. 12 must attack at exact 52, got ${ev02.fx.pitch}`);
      const rb02 = readBars(r02.project, { fromBar: 1, toBar: 1 });
      assert.equal(rb02.bars[0].beats[0].notes[0].midi, 52, 'readBars must report exact onset midi 52 for N.H. 12 at ramp start (R2-P1-09)');

      // R2-P1-05: Explicit numeric slide value rejected across A.H.->plain & +7 vs +19 node offsets rejected
      assert.equal(
        core.harmonicsCanSlide({ harmonicType: 2, pitch: 61, touch: 9 }, 2, 40, { harmonicType: 2, pitch: 63, touch: 23 }, 4, 40),
        false,
        '+7 and +19 A.H. have distinct physical node offsets and must NOT be slide-compatible'
      );
      const pExpSl = patchBars(createBlankScore({ title: 'ExpSl', bars: 1, bpm: 100 }), [
        { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 480 },
        { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'ah', value: '+7' },
        { op: 'set_note', bar: 1, tick: 480, s: 5, f: 4, len: 480 },
      ]).project;
      assert.equal(
        patchBars(pExpSl, [{ op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'slide', value: 2 }]).ok,
        false,
        'AI explicit slide value:2 from +7 A.H. to plain note must be rejected'
      );

      // R2-P1-06: Harmonic slide landing mid-peg-ramp merges into 1 attack + chained 2->4->6 slide has pure fret fromSemis=2
      for (const pegStart of [0, 480]) {
        const pSlPeg = createBlankScore({ title: 'HarmSlPeg', bars: 1, bpm: 60 });
        pSlPeg.bars[0].tuningChanges = [[pegStart, 5, 38, 960]];
        pSlPeg.bars[0].cols[0] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 2], fx: { 5: { len: 480, harmonicType: 2, pitch: 52, slide: 2, slideLegato: true } } };
        pSlPeg.bars[0].cols[480] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 4], fx: { 5: { len: 480, harmonicType: 2, pitch: 54, glideIn: true, slide: 2, slideLegato: true } } };
        pSlPeg.bars[0].cols[960] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 6], fx: { 5: { len: 960, harmonicType: 2, pitch: 56, glideIn: true } } };
        const evSl = core.arrangeAll(core.validate(pSlPeg), core.timing(pSlPeg), 0).filter(e => e.s === 5);
        assert.equal(evSl.length, 1, `Harmonic slide across pegStart=${pegStart} must merge into 1 attack (got ${evSl.length})`);
        assert.equal(evSl[0].harmSlides.length, 2);
        assert.equal(evSl[0].harmSlides[1].fromSemis, 2, `Chained 2->4->6 harmonic slide segment 2 must have pure fret fromSemis=2 (got ${evSl[0].harmSlides[1].fromSemis})`);
      }

      // R2-P1-07: Relative beforeTH survives Drop-D and fret move
      const pBth = createBlankScore({ title: 'RelBeforeTH', bars: 1, bpm: 100 });
      const bthA = patchBars(pBth, [
        { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 960 },
        { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'ah', value: '+7' },
        { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th' },
        { op: 'set_tuning', bar: 1, tick: 0, s: 5, note: 'D2', rampTicks: 0 },
        { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', enabled: false },
      ]);
      assert.equal(bthA.project.bars[0].cols[0].fx[5].pitch, 59, 'beforeTH restore after Drop-D must yield 59 (not stale 61)');
      const bthMove = patchBars(pBth, [
        { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 960 },
        { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'ah', value: '+7' },
        { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th' },
        { op: 'set_note', bar: 1, tick: 0, s: 5, f: 5 },
        { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', enabled: false },
      ]);
      assert.equal(bthMove.project.bars[0].cols[0].fx[5].touch, 12, 'beforeTH restore after fret 2->5 must yield touch=12');
      assert.equal(bthMove.project.bars[0].cols[0].fx[5].pitch, 64, 'beforeTH restore after fret 2->5 must yield pitch=64');

      // R2-P1-08: delete_bar on Bar 1 containing Drop-D reconciles Bar 2 N.H. 12 from 50 -> 52
      const pDelBar = createBlankScore({ title: 'DelBarPeg', bars: 2, bpm: 100 });
      pDelBar.bars[0].tuningChanges = [[0, 5, 38, 0]];
      pDelBar.bars[1].cols[0] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 12], fx: { 5: { len: 960, harmonicType: 1, touch: 12, pitch: 50 } } };
      const afterDel = patchBars(pDelBar, [{ op: 'delete_bar', bar: 1 }]);
      assert.equal(afterDel.ok, true);
      assert.equal(afterDel.project.bars[0].cols[0].fx[5].pitch, 52, 'Deleting Bar 1 with Drop-D must reconcile surviving N.H. 12 back to 52');

      // R2-P1-11: AI explicit touch=37 rejected + validator rejects fret 32 harmonicType=2
      assert.equal(
        patchBars(createBlankScore({ title: 'BadTouch', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, fx: { harmonicType: 2, touch: 37 } },
        ]).ok,
        false,
        'Explicit fx.touch=37 must be rejected by patchBars'
      );
      const pHighAh = createBlankScore({ title: 'HighAh', bars: 1, bpm: 100 });
      pHighAh.bars[0].cols[0] = { mode: 'pick', v: 80, f: [32, null, null, null, null, null], fx: { 0: { len: 480, harmonicType: 2, pitch: 108 } } };
      assert.throws(() => core.validate(pHighAh), 'validate() must reject implicit +12 A.H. on fret 32 (touch=44 > 36)');

      // R2-P1-18, R2-P1-19 & R2-P2-05: AI ras->th strips annotation & survives GP7 RT; ras<->tremolo mutual exclusion; readBars tapH isolation
      const pCombo = patchBars(createBlankScore({ title: 'ComboMutEx', bars: 1, bpm: 100 }), [
        { op: 'set_beat', bar: 1, tick: 0, len: 960, notes: [{ s: 0, f: 3 }, { s: 5, f: 2 }] },
        { op: 'set_technique', bar: 1, tick: 0, technique: 'ras', value: 5 },
        { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: '+7' },
      ]);
      assert.equal(pCombo.ok, true);
      assert.equal(pCombo.project.bars[0].cols[0].roll, undefined);
      assert(!pCombo.project.bars[0].annotations?.[0], 'Switching ras->th must strip 小轮扫5 annotation (R2-P1-18)');
      const rtComboGp = core.validate(core.fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pCombo.project)), new alphaTab.Settings()), { name: 'combo-rt' }));
      assert.equal(rtComboGp.bars[0].cols[0].roll, undefined, 'GP7 RT must not resurrect deleted roll=5');
      const rbCombo = readBars(pCombo.project, { fromBar: 1, toBar: 1 });
      const rbCompS0 = rbCombo.bars[0].beats[0].notes.find(n => n.s === 0);
      const rbTapS5 = rbCombo.bars[0].beats[0].notes.find(n => n.s === 5);
      assert.equal(rbTapS5.fx.tapH, true);
      assert.equal(rbCompS0.fx.tapH, undefined, 'readBars must NOT propagate single-string tapH to plain companion string (R2-P2-05)');
      const pTremRas = patchBars(pCombo.project, [
        { op: 'set_technique', bar: 1, tick: 0, technique: 'ras', value: 4 },
        { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'tremolo', value: 3 },
      ]);
      assert.equal(pTremRas.project.bars[0].cols[0].roll, undefined, 'Enabling tremolo must clear conflicting rasgueado (R2-P1-19)');
      assert.equal(pTremRas.project.bars[0].cols[0].fx[5].tremolo, 3);

      // R2-P2-06: 200-bar 800-harmonic peg edit performance (< 120 ms)
      const pPerf = createBlankScore({ title: 'PegPerf200', bars: 200, bpm: 100 });
      for (let bi = 0; bi < 200; bi++) {
        pPerf.bars[bi].tuningChanges = [[0, 5, 38 + (bi % 2), 0]];
        for (let k = 0; k < 4; k++) {
          pPerf.bars[bi].cols[k * 960] = { mode: 'pick', v: 80, f: [null, null, null, null, null, 12], fx: { 5: { len: 480, harmonicType: 1, touch: 12, pitch: 50 + (bi % 2) } } };
        }
      }
      const t0 = Date.now();
      const snap200 = core.snapshotSettledHarmonics(pPerf.tracks[0], [5]);
      pPerf.bars[0].tuningChanges = [[0, 5, 36, 0]];
      core.reconcileSettledHarmonics(pPerf.tracks[0], snap200);
      const elapsedMs = Date.now() - t0;
      assert(elapsedMs < 150, `200-bar 800-harmonic reconcile took ${elapsedMs}ms (expected < 150ms, R2-P2-06)`);
    }

    // P1-3 harmonicsCanSlide rejection for plain<->harm & unequal node offsets (+12 vs +7)
    {
      const pHs = createBlankScore({ title: 'HarmSlideRule', bars: 1, bpm: 100 });
      const rInit = patchBars(pHs, [
        { op: 'set_note', bar: 1, tick: 0, s: 2, f: 3, len: 480 },
        { op: 'set_technique', bar: 1, tick: 0, s: 2, technique: 'ah', value: '+12' },
        { op: 'set_note', bar: 1, tick: 480, s: 2, f: 5, len: 480 },
      ]);
      assert.equal(rInit.ok, true);
      assert.equal(patchBars(rInit.project, [{ op: 'set_technique', bar: 1, tick: 0, s: 2, technique: 'slide' }]).ok, false, 'Harmonic->plain slide must be rejected');
      const rDiffNode = patchBars(rInit.project, [{ op: 'set_technique', bar: 1, tick: 480, s: 2, technique: 'ah', value: '+7' }]);
      assert.equal(patchBars(rDiffNode.project, [{ op: 'set_technique', bar: 1, tick: 0, s: 2, technique: 'slide' }]).ok, false, '+12 A.H. -> +7 A.H. slide must be rejected');
      const rSameNode = patchBars(rDiffNode.project, [{ op: 'set_technique', bar: 1, tick: 0, s: 2, technique: 'ah', value: '+7' }]);
      assert.equal(patchBars(rSameNode.project, [{ op: 'set_technique', bar: 1, tick: 0, s: 2, technique: 'slide' }]).ok, true, '+7 A.H. -> +7 A.H. slide must succeed');
    }

    // P1-4 resonate:true Tambora must not auto-sustain past percussive decay
    {
      const pTr = createBlankScore({ title: 'TambRes', bars: 1, bpm: 80 });
      pTr.resonate = true;
      pTr.bars[0].cols[0] = { mode: 'pick', v: 84, tambora: true, f: [0, 0, 0, 2, 2, 0], fx: { 0: { len: 480 }, 1: { len: 480 }, 2: { len: 480 }, 3: { len: 480 }, 4: { len: 480 }, 5: { len: 480 } } };
      pTr.bars[0].cols[2880] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
      const evsTr = core.arrangeAll(core.validate(pTr), core.timing(pTr), 0).filter(e => e.s < 6 && e.at < 0.2);
      assert(evsTr.length === 6 && evsTr.every(e => (e.end - e.at) < 0.9), `resonate:true Tambora notes must stay short, got max dur=${Math.max(...evsTr.map(e => e.end - e.at))}`);
    }

    // P1-2, P1-5, P2-6 AI th/beforeTH/tambora/tremolo conflict & canonical open-string T.H.
    {
      const pC = createBlankScore({ title: 'ConflictAI', bars: 1, bpm: 100 });
      let r1 = patchBars(pC, [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 2, len: 960 },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'ah', value: '+7' },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'th' }, // bare th preserves +7!
      ]);
      assert.equal(r1.ok, true);
      assert.equal(r1.project.bars[0].cols[0].fx[0].touch, 9, 'Bare AI th on existing +7 A.H. must preserve touch=9');
      assert.equal(r1.project.bars[0].cols[0].fx[0].tapH, true);
      // Open-string +7 T.H. canonicalization + beforeTH restore on off / tambora
      let rOpen = patchBars(pC, [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 0, len: 960 },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'th', value: 7 },
      ]);
      assert.equal(rOpen.ok, true);
      assert.equal(rOpen.project.bars[0].cols[0].f[0], 7, 'Open-string +7 T.H. must canonicalize f=7');
      assert.equal(rOpen.project.bars[0].cols[0].fx[0].harmonicType, 1, 'Open-string +7 T.H. must use harmonicType=1');
      assert.equal(rOpen.project.bars[0].cols[0].fx[0].beforeTH?.fret, 0);
      let rTamb = patchBars(rOpen.project, [{ op: 'set_technique', bar: 1, tick: 0, technique: 'tambora' }]);
      assert.equal(rTamb.ok, true);
      assert.equal(rTamb.project.bars[0].cols[0].f[0], 0, 'Tambora clearing open-string T.H. must restore beforeTH fret 0');
      assert.equal(rTamb.project.bars[0].cols[0].fx[0].tapH, undefined);
      let rTrem = patchBars(rTamb.project, [{ op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'tremolo', value: 2 }]);
      assert.equal(rTrem.ok, true);
      assert.equal(rTrem.project.bars[0].cols[0].tambora, undefined, 'Tremolo must clear conflicting c.tambora');
    }

    // P1-6 Tremolo bounded by next same-string onset
    {
      const pTb = createBlankScore({ title: 'TremBound', bars: 1, bpm: 80 });
      pTb.bars[0].cols[0] = { mode: 'pick', v: 84, f: [5, null, null, null, null, null], fx: { 0: { len: 1920, tremolo: 3 } } };
      pTb.bars[0].cols[480] = { mode: 'pick', v: 84, f: [7, null, null, null, null, null], fx: { 0: { len: 480 } } };
      const tmTb = core.timing(pTb);
      const evsTb = core.arrangeAll(core.validate(pTb), tmTb, 0).filter(e => e.s === 0);
      const nextAt = tmTb.at(480);
      const tremSubs = evsTb.filter(e => e.f === 5);
      assert.equal(tremSubs.length, 4, `Tremolo must stop at next same-string onset (expected 4 sub-strokes, got ${tremSubs.length})`);
      assert(tremSubs.every(e => e.at < nextAt - 1e-4 && e.end <= nextAt + 0.02), 'Tremolo sub-strokes must not bleed past next note');
    }

    // P1-8, P1-9, P1-10, P1-11 Peg detune runtime invariants (ramp-start harmonic, auto-sustain/merged slide, overlapping ramps, mid-ramp tempo)
    {
      // P1-8: Harmonic at ramp start attacks at instantaneous E3 (52), uses rh_*, glides -200c once
      const pP8 = createBlankScore({ title: 'PegHarmStart', bars: 1, bpm: 60 });
      pP8.bars[0].tuningChanges = [[0, 5, 38, 1920]];
      pP8.bars[0].cols[0] = { mode: 'pick', v: 86, f: [null, null, null, null, null, 12], fx: { 5: { len: 1920, harmonicType: 1, touch: 12, pitch: 50 } } };
      const evP8 = core.arrangeAll(core.validate(pP8), core.timing(pP8), 0).find(e => e.s === 5);
      assert(evP8 && evP8.id.startsWith('rh_'), `Ramp-start harmonic must use rh_* sample, got ${evP8?.id}`);
      assert.equal(evP8.fx.pitch, 52, `Ramp-start harmonic must attack at instantaneous E3 (52), got ${evP8.fx.pitch}`);
      assert(Array.isArray(evP8.pegDetune) && Math.abs(evP8.pegDetune.at(-1)[1] - (-200)) < 1, 'Ramp-start harmonic must glide -200c once');

      // P1-9: Auto-sustained note (resonate:true) AND merged harmonic slide receive pegDetune
      const pP9a = createBlankScore({ title: 'PegAutoSus', bars: 1, bpm: 60 });
      pP9a.resonate = true;
      pP9a.bars[0].tuningChanges = [[960, 5, 38, 960]];
      pP9a.bars[0].cols[0] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 480 } } };
      const evP9a = core.arrangeAll(core.validate(pP9a), core.timing(pP9a), 0).find(e => e.s === 5);
      assert(evP9a.end > 2.0 && Array.isArray(evP9a.pegDetune) && Math.abs(evP9a.pegDetune.at(-1)[1] - (-200)) < 1, 'Auto-sustained note must receive pegDetune across ramp');

      const pP9b = createBlankScore({ title: 'PegHarmSlide', bars: 1, bpm: 60 });
      pP9b.bars[0].tuningChanges = [[1440, 5, 38, 960]];
      pP9b.bars[0].cols[0] = { mode: 'pick', v: 86, f: [null, null, null, null, null, 3], fx: { 5: { len: 960, harmonicType: 2, pitch: 55, slide: 2, slideLegato: true } } };
      pP9b.bars[0].cols[960] = { mode: 'pick', v: 86, f: [null, null, null, null, null, 5], fx: { 5: { len: 1920, harmonicType: 2, pitch: 57, glideIn: true } } };
      const evP9b = core.arrangeAll(core.validate(pP9b), core.timing(pP9b), 0).filter(e => e.s === 5);
      assert.equal(evP9b.length, 1, 'Harmonic slide must merge into 1 event');
      assert(Array.isArray(evP9b[0].pegDetune) && Math.abs(evP9b[0].pegDetune.at(-1)[1] - (-200)) < 1, 'Merged harmonic slide must receive pegDetune on sustained target');

      // P1-10: Overlapping interrupted peg ramps (40->36 over 1920, interrupted at 960 by 38->40 over 960)
      const pP10 = createBlankScore({ title: 'PegOverlap', bars: 1, bpm: 60 });
      pP10.bars[0].tuningChanges = [[0, 5, 36, 1920], [960, 5, 40, 960]];
      pP10.bars[0].cols[0] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 2880 } } };
      assert(Math.abs(core.effectiveTuningAt(pP10, 0, 960, { exact: true })[5] - 38) < 1e-6, 'Interrupted ramp midpoint must be 38.0');
      const evP10 = core.arrangeAll(core.validate(pP10), core.timing(pP10), 0).find(e => e.s === 5);
      const minCents = Math.min(...evP10.pegDetune.map(pt => pt[1]));
      assert(Math.abs(minCents - (-200)) < 2, `Interrupted ramp peak drop must be -200c (not -400c), got ${minCents}`);
      assert(Math.abs(evP10.pegDetune.at(-1)[1] - 0) < 2, `Interrupted ramp return must end at 0c, got ${evP10.pegDetune.at(-1)[1]}`);

      // P1-11: Mid-ramp tempo change (60 BPM -> 120 BPM at tick 960 during 1920-tick ramp)
      const pP11 = createBlankScore({ title: 'PegTempo', bars: 1, bpm: 60 });
      pP11.bars[0].tempo = [[0, 60], [960, 120]];
      pP11.bars[0].tuningChanges = [[0, 5, 38, 1920]];
      pP11.bars[0].cols[0] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 2880 } } };
      const tmP11 = core.timing(pP11);
      assert(Math.abs(tmP11.at(960) - 1.0) < 1e-4 && Math.abs(tmP11.at(1920) - 1.5) < 1e-4);
      const evP11 = core.arrangeAll(core.validate(pP11), tmP11, 0).find(e => e.s === 5);
      const ptMid = evP11.pegDetune.find(pt => Math.abs(pt[0] - 1.0) < 0.02);
      const ptEnd = evP11.pegDetune.find(pt => Math.abs(pt[0] - 1.5) < 0.02);
      assert(ptMid && Math.abs(ptMid[1] - (-100)) < 2, `Mid-ramp tempo knot at 1.0s must be -100c, got ${JSON.stringify(evP11.pegDetune)}`);
      assert(ptEnd && Math.abs(ptEnd[1] - (-200)) < 2, `End-ramp tempo knot at 1.5s must be -200c, got ${JSON.stringify(evP11.pegDetune)}`);
    }

    // P1-12 Same-tick harmonic sync + removal revert + AI order independence
    {
      const p12 = createBlankScore({ title: 'HarmSync', bars: 1, bpm: 100 });
      const ordA = patchBars(p12, [
        { op: 'set_note', bar: 1, tick: 0, s: 5, f: 12, len: 960 },
        { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'nh' },
        { op: 'set_tuning', bar: 1, tick: 0, s: 5, note: 'D2', rampTicks: 0 },
      ]);
      const ordB = patchBars(p12, [
        { op: 'set_tuning', bar: 1, tick: 0, s: 5, note: 'D2', rampTicks: 0 },
        { op: 'set_note', bar: 1, tick: 0, s: 5, f: 12, len: 960 },
        { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'nh' },
      ]);
      assert.equal(ordA.project.bars[0].cols[0].fx[5].pitch, 50, 'Note->NH->Detune order must reconcile pitch to 50');
      assert.equal(ordB.project.bars[0].cols[0].fx[5].pitch, 50, 'Detune->Note->NH order must produce pitch 50');
      const reverted = patchBars(ordA.project, [{ op: 'set_bar_meta', bar: 1, tuningChanges: [] }]);
      assert.equal(reverted.project.bars[0].cols[0].fx[5].pitch, 52, 'Removing tuningChanges must revert NH pitch back to 52');
    }

    // P1-13 barSplice & carryColumn shifting tuningChanges
    {
      const bS = core.bar(4, 4);
      bS.cols[0] = { mode: 'pick', v: 80, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } };
      bS.tuningChanges = [[1920, 5, 38, 480]];
      core.barSplice(bS, 960, 480, false);
      assert.deepEqual(JSON.parse(JSON.stringify(bS.tuningChanges)), [[2400, 5, 38, 480]], 'barSplice insert must shift tuningChanges');
      const carried = core.carryColumn(bS, 1920, 1920);
      assert.equal(bS.tuningChanges, undefined, 'carryColumn must move overflowed tuningChanges out of source bar');
      assert.deepEqual(JSON.parse(JSON.stringify(carried.tuningChanges)), [[480, 5, 38, 480]], 'carryColumn must move tuningChanges into carried bar');
    }

    // P1-15 readBars & optimizeFingering onset pitch and rampTicks
    {
      const p15 = createBlankScore({ title: 'RampSolver', bars: 1, bpm: 100 });
      p15.bars[0].tuningChanges = [[0, 5, 38, 1920]];
      p15.bars[0].cols[0] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } };
      p15.bars[0].cols[1920] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } };
      const rb15 = readBars(p15, { fromBar: 1, toBar: 1 });
      assert.equal(rb15.bars[0].beats[0].notes[0].midi, 40, 'readBars at ramp onset must report instantaneous E2 (40)');
      assert.equal(rb15.bars[0].beats[1].notes[0].midi, 38, 'readBars after ramp settles must report D2 (38)');
      const opt15 = optimizeFingering(
        [
          { bar: 1, tick: 0, notes: [{ midi: 40, voice: 'bass' }] },
          { bar: 1, tick: 1920, notes: [{ midi: 38, voice: 'bass' }] },
        ],
        { tuningChanges: [[0, 5, 38, 1920]] }
      );
      assert.equal(opt15.playable, true);
      assert.equal(opt15.beats[0].notes[0].f, 0, 'At ramp onset tick=0, MIDI 40 must map to open string fret 0');
      assert.equal(opt15.beats[1].notes[0].f, 0, 'After 1920-tick ramp settles, MIDI 38 must map to open string fret 0');
    }

    // P1-21 f + nodeOff > 36 rejected cleanly
    {
      const p21 = createBlankScore({ title: 'TouchCap', bars: 1, bpm: 100 });
      const rSet = patchBars(p21, [{ op: 'set_note', bar: 1, tick: 0, s: 0, f: 20, len: 960 }]);
      assert.equal(patchBars(rSet.project, [{ op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'ah', value: '+19' }]).ok, false, 'f=20 +19 (touch=39 > 36) must be rejected');
    }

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
    assert(warnRes.items.some(w => w.code === 'MIXED_STRING_TREMOLO'), 'inspectGpExportWarnings must report MIXED_STRING_TREMOLO (P1-19)');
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
    assert.equal(rtXml.bars[2].cols[1920]?.fx?.[5]?.tremolo, undefined, 'MusicXML unmarked companion bass string must remain non-tremolo (P1-18/P2-7)');
    assert.equal(rtXml.bars[3].cols[0]?.fx?.[5]?.len, 3840, 'MusicXML whole note across mid-bar peg detune must keep full 3840 len');
    assert.deepEqual(JSON.parse(JSON.stringify(rtXml.bars[3].tuningChanges)), [[960, 5, 38, 960]], 'MusicXML mid-note tuningChanges must round-trip');
    assert.equal(rtXml.bars[4].cols[0]?.f?.[5], 0, 'MusicXML Drop-D fret 0 must stay 0');
    assert.equal(rtXml.bars[4].cols[960]?.f?.[5], 2, 'MusicXML Drop-D fret 2 must stay 2');
    assert.equal(rtXml.bars[4].cols[1920]?.fx?.[5]?.pitch, 50, 'MusicXML Drop-D NH12 pitch must remain 50');

    // P1-18, P1-20, P2-3, P2-6 targeted GP7 & MusicXML interop edge cases
    {
      // P1-18 simultaneous fretted T.H. + plain A.H. in same beat (no bt.tap bleed)
      const pMixH = createBlankScore({ title: 'MixHarmTap', bars: 1, bpm: 100 });
      pMixH.bars[0].cols[0] = {
        mode: 'pick', v: 82, tapH: true,
        f: [2, 3, null, null, null, null],
        fx: {
          0: { len: 1920, tapH: true, harmonicType: 2, pitch: 64 + 2 + 12 },
          1: { len: 1920, harmonicType: 2, pitch: 59 + 3 + 12 },
        },
      };
      const gpMixSc = alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pMixH)), new alphaTab.Settings());
      const rtGpMix = core.validate(core.fromGPProject(gpMixSc, { name: 'mix-gp' }));
      assert.equal(rtGpMix.bars[0].cols[0].fx[0].tapH, true, 'GP7 RT must keep fx[0].tapH=true');
      assert.equal(rtGpMix.bars[0].cols[0].fx[1].tapH, undefined, 'GP7 RT must NOT leak tapH onto sibling plain A.H.');
      const xmlMix = core.exportMusicXML(core.validate(pMixH));
      const rtXmlMix = core.validate(core.fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(xmlMix, 'utf8'), new alphaTab.Settings()), { name: 'mix-xml' }));
      assert.equal(rtXmlMix.bars[0].cols[0].fx[0].tapH, true, 'MusicXML RT must keep fx[0].tapH=true');
      assert.equal(rtXmlMix.bars[0].cols[0].fx[1].tapH, undefined, 'MusicXML RT must NOT leak tapH onto sibling plain A.H.');

      // P1-20: finite fx.len=1920 without b.rhythm across mid-beat peg change + off-grid peg ticks (15, 951)
      const pNoR = createBlankScore({ title: 'NoRhythmPeg', bars: 2, bpm: 100 });
      pNoR.bars[0].cols[0] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 1920 } } };
      pNoR.bars[0].tuningChanges = [[960, 5, 38, 480]];
      pNoR.bars[1].cols[0] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } };
      pNoR.bars[1].cols[960] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } };
      pNoR.bars[1].tuningChanges = [[15, 5, 39, 240], [951, 5, 40, 480]];
      const gpNoRSc = alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pNoR)), new alphaTab.Settings());
      const rtNoR = core.validate(core.fromGPProject(gpNoRSc, { name: 'nor-gp' }));
      assert.equal(rtNoR.bars[0].cols[0].fx[5].len, 1920, 'Finite fx.len=1920 without b.rhythm must NOT stretch to 3840 across peg split');
      assert.deepEqual(JSON.parse(JSON.stringify(rtNoR.bars[1].tuningChanges)), [[15, 5, 39, 240], [951, 5, 40, 480]], 'Off-grid peg ticks 15 & 951 must round-trip cleanly');
      assert.equal(rtNoR.bars[1].len, 3840, 'Off-grid peg ticks must not inflate bar length');

      // P2-3: Bar 2 tick 0 upward ramp from Bar 1 Drop-D uses upward arrow ↗ (not ↝)
      const pUp = createBlankScore({ title: 'Tick0Arrow', bars: 2, bpm: 100 });
      pUp.bars[0].tuningChanges = [[0, 5, 38, 0]];
      pUp.bars[1].tuningChanges = [[0, 5, 40, 960]];
      pUp.bars[1].cols[0] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 0], fx: { 5: { len: 1920 } } };
      const xmlUp = core.exportMusicXML(core.validate(pUp));
      assert(xmlUp.includes('拧弦6↗E2(960)'), 'MusicXML bar 2 tick 0 upward ramp from Drop-D must emit ↗');
      const gpUpSc = alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pUp)), new alphaTab.Settings());
      assert(gpUpSc.tracks[0].staves[0].bars[1].voices[0].beats[0].text.includes('拧弦6↗E2(960)'), 'GP7 bar 2 tick 0 upward ramp from Drop-D must emit ↗');

      // P2-6: Open-string +7 T.H. via AI patchBars round-trips through GP7 with exact pitch 64+19=83
      let pOpenTh = createBlankScore({ title: 'OpenTH7', bars: 1, bpm: 100 });
      pOpenTh = patchBars(pOpenTh, [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 0, len: 960 },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'th', value: 7 },
      ]).project;
      const rtOpenTh = core.validate(core.fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pOpenTh)), new alphaTab.Settings()), { name: 'oth7' }));
      assert.equal(rtOpenTh.bars[0].cols[0].fx[0].tapH, true);
      assert.equal(rtOpenTh.bars[0].cols[0].fx[0].pitch, 64 + 19, 'Open-string +7 T.H. must preserve pitch 83 across GP7 RT');

      // R2-P1-16: Multiple off-grid peg markers in one beat apply in ascending order (tick 960 NH12 must see 38 -> 50, not 37 -> 49)
      const pMultiOff = createBlankScore({ title: 'MultiOffGrid', bars: 1, bpm: 100 });
      pMultiOff.bars[0].tuningChanges = [[15, 5, 37, 0], [951, 5, 38, 0]];
      pMultiOff.bars[0].cols[0] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } };
      pMultiOff.bars[0].cols[960] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 12], fx: { 5: { len: 960, harmonicType: 1, touch: 12, pitch: 50 } } };
      const rtMultiOff = core.validate(core.fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pMultiOff)), new alphaTab.Settings()), { name: 'moff' }));
      assert.equal(rtMultiOff.bars[0].cols[960].fx[5].pitch, 50, 'Ascending off-grid peg flush must yield pitch=50 at tick 960 (R2-P1-16)');

      // R2-P1-17: Mixed binary (60) + triplet (160) peg ticks must NOT shift subsequent note from 1920 -> 1925
      const pMixGrid = createBlankScore({ title: 'MixGridPeg', bars: 1, bpm: 100 });
      pMixGrid.bars[0].tuningChanges = [[60, 5, 39, 0], [160, 5, 38, 0]];
      pMixGrid.bars[0].cols[0] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 0], fx: { 5: { len: 1920 } } };
      pMixGrid.bars[0].cols[1920] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 2], fx: { 5: { len: 1920 } } };
      const rtMixGrid = core.validate(core.fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pMixGrid)), new alphaTab.Settings()), { name: 'mgrid' }));
      assert(rtMixGrid.bars[0].cols[1920], 'Mixed binary/triplet peg ticks must keep 2nd note at exact tick 1920 (R2-P1-17)');
      assert.deepEqual(JSON.parse(JSON.stringify(rtMixGrid.bars[0].tuningChanges)), [[60, 5, 39, 0], [160, 5, 38, 0]]);
      assert.equal(rtMixGrid.bars[0].cols[0].fx[5].len, 1920);

      // R2-P2-04: Dual finite voice lengths (960 & 1920) without b.rhythm across peg split preserve both endpoints
      const pDualFin = createBlankScore({ title: 'DualFinNoR', bars: 1, bpm: 100 });
      pDualFin.bars[0].tuningChanges = [[480, 5, 38, 0]];
      pDualFin.bars[0].cols[0] = { mode: 'pick', v: 82, f: [0, null, null, null, null, 0], fx: { 0: { len: 960 }, 5: { len: 1920 } } };
      const rtDualFin = core.validate(core.fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pDualFin)), new alphaTab.Settings()), { name: 'dualfin' }));
      assert.equal(rtDualFin.bars[0].cols[0].fx[0].len, 960, 'Shorter finite string len=960 must NOT stretch to 1920 across peg split (R2-P2-04)');
      assert.equal(rtDualFin.bars[0].cols[0].fx[5].len, 1920);

      // R3-P1-01: GP7 open-string T.H. (+5/+7/+12/+19) with & without peg detune preserve exact scheduled pitch
      for (const [nodeVal, expectedSemi] of [[5, 24], [7, 19], [12, 12], [19, 19]]) {
        for (const withDropD of [false, true]) {
          let pOth = createBlankScore({ title: `OpenTH_${nodeVal}_${withDropD}`, bars: 1, bpm: 100 });
          const ops = [
            { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
            { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: nodeVal },
          ];
          if (withDropD) ops.unshift({ op: 'set_bar_meta', bar: 1, tuningChanges: [[0, 5, 38, 0]] });
          pOth = patchBars(pOth, ops).project;
          const rtOth = core.validate(core.fromGPProject(
            alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pOth)), new alphaTab.Settings()),
            { name: 'r3p101' }
          ));
          const expectedMidi = (withDropD ? 38 : 40) + expectedSemi;
          assert.equal(rtOth.bars[0].cols[0].fx[5].harmonicType, 4, `Open T.H. +${nodeVal} must retain GP Tap harmonicType=4 (R3-P1-01)`);
          assert.equal(rtOth.bars[0].cols[0].fx[5].touch, nodeVal, `Open T.H. +${nodeVal} must record open node touch=${nodeVal} (R3-P1-01)`);
          assert.equal(rtOth.bars[0].cols[0].fx[5].beforeTH?.fret, 0, `Open T.H. +${nodeVal} must retain open provenance (R3-P1-01)`);
          const readOth = readBars(rtOth, { fromBar: 1, toBar: 1 });
          assert.equal(readOth.bars[0].beats[0].notes[0].midi, expectedMidi, `Open T.H. +${nodeVal} (dropD=${withDropD}) readBars MIDI must be ${expectedMidi}`);
          const evOth = core.arrangeAll(rtOth, core.timing(rtOth), 0).find(e => e.s === 5 && e.fx?.pitch != null);
          assert(evOth && Math.abs(evOth.fx.pitch - expectedMidi) < 1e-4, `Open T.H. +${nodeVal} (dropD=${withDropD}) scheduled pitch must be ${expectedMidi}, got ${evOth?.fx?.pitch}`);
        }
      }

      // R3-P1-03: GP7 splitability check must validate exact written rhythm endpoints & rest gaps (zero drift)
      for (const [firstDur, pegTick, nextTick] of [[480, 920, 1920], [320, 420, 1920]]) {
        const pDrift = createBlankScore({ title: `Drift_${firstDur}_${pegTick}`, bars: 1, bpm: 100 });
        pDrift.bars[0].tuningChanges = [[pegTick, 5, 38, 0]];
        pDrift.bars[0].cols[0] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 0], fx: { 5: { len: firstDur } } };
        pDrift.bars[0].cols[nextTick] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 2], fx: { 5: { len: 960 } } };
        pDrift.bars[0].rhythm = [
          { x: 0, len: firstDur, den: 8, dots: 0, tuplet: firstDur === 320 ? 3 : 0 },
          { x: nextTick, len: 960, den: 4, dots: 0 },
        ];
        const rtDrift = core.validate(core.fromGPProject(
          alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pDrift)), new alphaTab.Settings()),
          { name: 'r3p103' }
        ));
        assert.equal(rtDrift.bars[0].tuningChanges?.[0]?.[0], pegTick, `Peg marker must stay at exact tick ${pegTick} (R3-P1-03)`);
        assert(rtDrift.bars[0].cols[nextTick], `Subsequent attack must stay at exact tick ${nextTick} (R3-P1-03)`);
      }

      // R3-P2-01: Companion-string attack at tick 960 must NOT truncate held finite bass len=1920
      {
        const pComp = createBlankScore({ title: 'CompFin', bars: 1, bpm: 100 });
        pComp.bars[0].tuningChanges = [[480, 5, 38, 0]];
        pComp.bars[0].cols[0] = { mode: 'pick', v: 82, f: [0, null, null, null, null, 0], fx: { 0: { len: 960 }, 5: { len: 1920 } } };
        pComp.bars[0].cols[960] = { mode: 'pick', v: 82, f: [2, null, null, null, null, null], fx: { 0: { len: 960 } } };
        const rtComp = core.validate(core.fromGPProject(
          alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pComp)), new alphaTab.Settings()),
          { name: 'r3p201' }
        ));
        assert.equal(rtComp.bars[0].cols[0].fx[0].len, 960);
        assert.equal(rtComp.bars[0].cols[0].fx[5].len, 1920, 'Held bass string len=1920 must survive companion treble attack at tick 960 (R3-P2-01)');
      }

      // R3-P1-06: Incompatible legato slides dropped across TH/NH mutations & numeric legato slide rejected
      {
        let pSl = createBlankScore({ title: 'HarmSlideCleanup', bars: 1, bpm: 100 });
        pSl = patchBars(pSl, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 960 },
          { op: 'set_note', bar: 1, tick: 960, s: 5, f: 4, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'slide', value: 2 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: '+7' },
        ]).project;
        assert.equal(pSl.bars[0].cols[0].fx[5].slide, undefined, 'Converting slide origin to T.H. +7 must clear incompatible legato slide (R3-P1-06)');
        assert.equal(pSl.bars[0].cols[960].fx[5].glideIn, undefined, 'Destination glideIn must be cleared when T.H. breaks legato slide');

        // Numeric slide value=1 from A.H. fret 2 before plain fret 4 must be rejected
        let pNum = createBlankScore({ title: 'NumSlideCompat', bars: 1, bpm: 100 });
        pNum = patchBars(pNum, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'ah', value: '+7' },
          { op: 'set_note', bar: 1, tick: 960, s: 5, f: 4, len: 960 },
        ]).project;
        const badNumSl = patchBars(pNum, [{ op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'slide', value: 1 }]);
        assert.equal(badNumSl.ok, false, 'Numeric legato slide value=1 from A.H. before plain note must be rejected (R3-P1-06)');
      }

      // R3-P1-08: Reapplying AI T.H. (+5) to canonical open harmonic (+7) stays open-node harmonic
      {
        let pReTh = createBlankScore({ title: 'ReapplyOpenTH', bars: 1, bpm: 100 });
        pReTh = patchBars(pReTh, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: '+7' },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: '+5' },
        ]).project;
        assert.equal(pReTh.bars[0].cols[0].f[5], 5, 'Reapplying T.H. +5 to open T.H. must move canonical fret to 5 (R3-P1-08)');
        assert.equal(pReTh.bars[0].cols[0].fx[5].harmonicType, 1);
        assert.equal(pReTh.bars[0].cols[0].fx[5].touch, 5);
        assert.equal(pReTh.bars[0].cols[0].fx[5].pitch, 64);
      }

      // R3-P1-09: Touch-only AI set_note validates node and atomically recomputes fx.pitch
      {
        let pTouch = createBlankScore({ title: 'TouchOnlyAI', bars: 1, bpm: 100 });
        pTouch = patchBars(pTouch, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'ah', value: '+7' },
        ]).project;
        const badTouch = patchBars(pTouch, [{ op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, fx: { touch: 8 } }]);
        assert.equal(badTouch.ok, false, 'Touch-only patch with unsupported +6 node (touch=8) must fail (R3-P1-09)');
        const okTouch = patchBars(pTouch, [{ op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, fx: { touch: 7 } }]);
        assert.equal(okTouch.ok, true, 'Touch-only patch to valid +5 node (touch=7) must succeed');
        assert.equal(okTouch.project.bars[0].cols[0].fx[5].pitch, 66, 'Touch-only patch must atomically recompute fx.pitch=66');
        const rtTouch = core.validate(core.fromGPProject(
          alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(okTouch.project)), new alphaTab.Settings()),
          { name: 'r3p109' }
        ));
        assert.equal(rtTouch.bars[0].cols[0].fx[5].pitch, 66, 'Touch-only update must survive GP7 round-trip');
        assert.equal(rtTouch.bars[0].cols[0].fx[5].touch, 7);
      }

      // R3-P1-10: Direct T.H. -> A.H. / N.H. transitions clear column tapH and stale beforeTH
      {
        let pTr = createBlankScore({ title: 'THtoAH', bars: 1, bpm: 100 });
        pTr = patchBars(pTr, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'ah', value: '+7' },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: '+5' },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'ah', value: '+12' },
        ]).project;
        assert.equal(pTr.bars[0].cols[0].tapH, undefined, 'Direct T.H.->A.H. must clear column tapH (R3-P1-10)');
        assert.equal(pTr.bars[0].cols[0].fx[5].beforeTH, undefined, 'Direct T.H.->A.H. must clear stale beforeTH');
        const rbTr = readBars(pTr, { fromBar: 1, toBar: 1 });
        assert(!rbTr.bars[0].beats[0].notes[0].tapH, 'readBars() must not report tapH after T.H.->A.H.');
        pTr = patchBars(pTr, [
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: '+5' },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', enabled: false },
        ]).project;
        assert.equal(pTr.bars[0].cols[0].fx[5].pitch, 40 + 2 + 12, 'Enabling & disabling T.H. after A.H.+12 must restore +12, not stale +7');
      }

      // R3-P1-11: Multi-track time-sig trim & insert_bar copyFromBar reconcile harmonics across all tracks
      {
        let pMt = createBlankScore({ title: 'MultiTrackTimeTrim', bars: 2, bpm: 100 });
        core.ensureMultiTrack(pMt);
        core.addTrack(pMt, 'guitar', { name: 'Track 2', select: false });
        pMt.tracks[1].bars[0].tuningChanges = [[2880, 5, 38, 0]];
        pMt.tracks[1].bars[1].cols[0] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 12], fx: { 5: { len: 960, harmonicType: 1, touch: 12, pitch: 50 } } };
        core.selectTrack(pMt, 0);
        pMt = patchBars(pMt, [{ op: 'set_bar_meta', bar: 1, timeSig: [2, 4] }]).project;
        assert.equal(pMt.tracks[1].bars[1].cols[0].fx[5].pitch, 52, 'Trimming bar 1 on Track 1 must reconcile Track 2 bar 2 NH12 pitch 50->52 (R3-P1-11)');

        // insert_bar with copyFromBar into a differently-tuned location reconciles copied harmonic
        let pCopy = createBlankScore({ title: 'CopyFromBarHarm', bars: 2, bpm: 100 });
        pCopy = patchBars(pCopy, [
          { op: 'set_bar_meta', bar: 1, tuningChanges: [[0, 5, 38, 0]] },
          { op: 'set_note', bar: 2, tick: 0, s: 5, f: 12, len: 960 },
          { op: 'set_technique', bar: 2, tick: 0, s: 5, technique: 'nh' },
          { op: 'insert_bar', afterBar: 0, copyFromBar: 2 },
        ]).project;
        assert.equal(pCopy.bars[0].cols[0].fx[5].pitch, 52, 'Copied NH12 inserted before Drop-D bar must reconcile pitch 50->52 (R3-P1-11)');
        assert.equal(pCopy.bars[2].cols[0].fx[5].pitch, 50);
      }

      // R3-P1-13 & R3-P2-03: Raw AI set_note tremolo vs rasgueado exclusion + rollAutoDown restoration
      {
        let pRaw = createBlankScore({ title: 'RawFxExclusion', bars: 1, bpm: 100 });
        pRaw = patchBars(pRaw, [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 0, len: 960 },
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, technique: 'ras', value: 5 },
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, fx: { tremolo: 3 } },
        ]).project;
        assert.equal(pRaw.bars[0].cols[0].roll, undefined, 'Raw set_note fx.tremolo must clear c.roll (R3-P1-13)');
        assert.equal(pRaw.bars[0].cols[0].mode, 'pick', 'Clearing auto-downstroke roll must restore mode=pick (R3-P2-03)');
        assert.equal(pRaw.bars[0].cols[0].rollAutoDown, undefined);
        assert.equal(pRaw.bars[0].cols[0].fx[5].tremolo, 3);

        // AI pick -> ras:5 -> ras:false restores pick
        let pRasOff = createBlankScore({ title: 'RasAutoDownOff', bars: 1, bpm: 100 });
        pRasOff = patchBars(pRasOff, [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 0, len: 960 },
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, technique: 'ras', value: 5 },
          { op: 'set_technique', bar: 1, tick: 0, technique: 'ras', enabled: false },
        ]).project;
        assert.equal(pRasOff.bars[0].cols[0].mode, 'pick', 'AI ras disable must restore auto-downstroke to pick (R3-P2-03)');
        assert.equal(pRasOff.bars[0].cols[0].rollAutoDown, undefined);
      }

      // R3-P1-07 (audio): 960-tick 8th-note tremolo with silent rhythm rest at 480 (incl. empty column) cuts off at 480
      {
        const pTrCut = createBlankScore({ title: 'TremSingleCut', bars: 1, bpm: 60 });
        pTrCut.bars[0].cols[0] = { mode: 'pick', v: 82, f: [5, null, null, null, null, null], fx: { 0: { len: 960, tremolo: 1 } } };
        pTrCut.bars[0].cols[480] = { mode: 'pick', v: 76, f: [null, null, null, null, null, null] }; // empty column at rest!
        pTrCut.bars[0].rhythm = [{ x: 0, len: 480, den: 8, dots: 0 }, { x: 480, len: 480, den: 8, dots: 0, rest: true }];
        const tmCut = core.timing(pTrCut);
        const evsCut = core.performanceNotesAll(pTrCut, tmCut, 0).filter(e => e.s === 0);
        assert.equal(evsCut.length, 1, '8th-note tremolo cut by rest at 480 must emit 1 stroke (R3-P1-07)');
        assert(evsCut[0].notatedEnd <= tmCut.at(480) + 1e-4, `Single-stroke tremolo must cut off at tick 480 (0.5s), got ${evsCut[0].notatedEnd}`);
      }

      // R3-P2-06: Fractional tuningCarry triggers GP downgrade warning AND round-trips via GP7 & MusicXML
      {
        const pCarrySrc = createBlankScore({ title: 'CarryRT', bars: 2, bpm: 100 });
        pCarrySrc.bars[0].tuningChanges = [[2880, 5, 38, 1920]];
        pCarrySrc.bars[0].cols[0] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 0], fx: { 5: { len: 3840 } } };
        pCarrySrc.bars[1].cols[0] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 0], fx: { 5: { len: 1920 } } };
        const pSliced = core.validate(core.sliceProject(pCarrySrc, 1, 2));
        pSliced.tracks[0].tuningCarry = [[5, 39.5, 38, 1440]];
        pSliced.tuningCarry = [[5, 39.5, 38, 1440]];
        const warnCarry = core.inspectGpExportWarnings(pSliced);
        assert.equal(warnCarry.hasDowngrades, true, 'Fractional tuningCarry must set hasDowngrades=true (R3-P2-06)');
        assert(warnCarry.items.some(it => it.code === 'TUNING_CARRY_FRACTIONAL'), 'Must emit TUNING_CARRY_FRACTIONAL warning');
        const rtCarryGp = core.validate(core.fromGPProject(
          alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(pSliced), new alphaTab.Settings()),
          { name: 'carrygp' }
        ));
        assert(Math.abs(core.effectiveTuningAt(rtCarryGp.tracks[0], 0, 0, { settled: false, exact: true })[5] - 39.5) < 1e-4, 'GP7 carry RT at tick 0 must preserve 39.5 (R3-P2-06)');
        assert(Math.abs(core.effectiveTuningAt(rtCarryGp.tracks[0], 0, 1440, { settled: false, exact: true })[5] - 38) < 1e-4, 'GP7 carry RT at tick 1440 must reach 38');
        const xmlCarry = core.exportMusicXML(pSliced);
        const rtCarryXml = core.validate(core.fromGPProject(
          alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(xmlCarry, 'utf8'), new alphaTab.Settings()),
          { name: 'carryxml' }
        ));
        assert(Math.abs(core.effectiveTuningAt(rtCarryXml.tracks[0], 0, 0, { settled: false, exact: true })[5] - 39.5) < 1e-4, 'MusicXML carry RT at tick 0 must preserve 39.5 (R3-P2-06)');
        assert(Math.abs(core.effectiveTuningAt(rtCarryXml.tracks[0], 0, 1440, { settled: false, exact: true })[5] - 38) < 1e-4, 'MusicXML carry RT at tick 1440 must reach 38');
      }

      // R3-P2-07: Cached buildTuningTimeline in GP7 export, MusicXML export & validateFingering (200-bar / 800-harmonic)
      {
        const p200c = createBlankScore({ title: 'Perf200Cache', bars: 200, bpm: 120 });
        p200c.bars[0].tuningChanges = [[0, 5, 38, 0]];
        for (let i = 0; i < 200; i++) {
          for (let q = 0; q < 4; q++) {
            p200c.bars[i].cols[q * 960] = { mode: 'pick', v: 80, f: [null, null, null, null, null, 12], fx: { 5: { len: 960, harmonicType: 1, touch: 12, pitch: 50 } } };
          }
        }
        const origBuild = core.buildTuningTimeline;
        let buildCount = 0;
        const wrappedBuild = (...args) => { buildCount++; return origBuild(...args); };
        core.buildTuningTimeline = wrappedBuild;
        globalThis.buildTuningTimeline = wrappedBuild;
        try {
          buildCount = 0;
          core.exportGPBytes(p200c);
          assert(buildCount <= 2, `200-bar GP7 export must build tuning timeline once per track, got ${buildCount} (R3-P2-07)`);
          buildCount = 0;
          core.exportMusicXML(p200c);
          assert(buildCount <= 2, `200-bar MusicXML export must build tuning timeline once per track, got ${buildCount} (R3-P2-07)`);
          buildCount = 0;
          validateFingering(p200c, { fromBar: 1, toBar: 200 });
          assert(buildCount <= 2, `200-bar validateFingering must build tuning timeline once per track, got ${buildCount} (R3-P2-07)`);

          // R4-P2-05: optimizeFingering({ track }) and optimizeFingering({ project }) build tuning timeline once (not 800x!)
          const beats800 = [];
          for (let bi = 1; bi <= 200; bi++) {
            for (let q = 0; q < 4; q++) {
              beats800.push({ bar: bi, tick: q * 960, notes: [{ midi: 50 }] });
            }
          }
          buildCount = 0;
          optimizeFingering(beats800, { track: p200c.tracks[0] });
          assert(buildCount <= 1, `optimizeFingering({track}) must build timeline <=1x, got ${buildCount} (R4-P2-05)`);
          buildCount = 0;
          optimizeFingering(beats800, { project: p200c });
          assert(buildCount <= 1, `optimizeFingering({project}) must build timeline <=1x, got ${buildCount} (R4-P2-05)`);
        } finally {
          core.buildTuningTimeline = origBuild;
          globalThis.buildTuningTimeline = origBuild;
        }
      }

      // ---- Round 4 Node Regressions (R4-P1-01,04,05,06,07 & R4-P2-01,03,04,06,07) ----
      // R4-P1-01: Global set_tuning & delete_bar removing capoChanges preserve exact open-string T.H. across GP7 RT
      for (const [nodeVal, semi] of [[5, 24], [7, 19], [12, 12], [19, 19]]) {
        let pGt = createBlankScore({ title: `GlobalTuneTH_${nodeVal}`, bars: 1, bpm: 100 });
        pGt = patchBars(pGt, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: nodeVal },
          { op: 'set_tuning', tuning: [64, 59, 55, 50, 45, 38] },
        ]).project;
        const rtGt = core.validate(core.fromGPProject(
          alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pGt)), new alphaTab.Settings()),
          { name: 'r4p101' }
        ));
        assert.equal(rtGt.bars[0].cols[0].fx[5].pitch, 38 + semi, `Global Drop-D + open T.H. +${nodeVal} GP7 RT must yield ${38 + semi} (R4-P1-01)`);
        assert.equal(rtGt.bars[0].cols[0].fx[5].harmonicType, 4);
      }
      {
        let pCapDel = createBlankScore({ title: 'CapoDelTH', bars: 2, bpm: 100 });
        pCapDel = patchBars(pCapDel, [
          { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 2]] },
          { op: 'set_note', bar: 2, tick: 0, s: 5, f: 0, len: 960 },
          { op: 'set_technique', bar: 2, tick: 0, s: 5, technique: 'th', value: 12 },
          { op: 'delete_bar', bar: 1 },
        ]).project;
        assert.equal(pCapDel.bars[0].cols[0].fx[5].pitch, 52, 'Deleting bar 1 with capoChanges must reconcile bar 2 open T.H. 54->52 (R4-P1-01)');
        const rtCapDel = core.validate(core.fromGPProject(
          alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pCapDel)), new alphaTab.Settings()),
          { name: 'r4capdel' }
        ));
        assert.equal(rtCapDel.bars[0].cols[0].fx[5].pitch, 52, 'GP7 RT after capo bar delete must stay 52, not 64 (R4-P1-01)');
      }

      // R4-P1-04: set_note touch-only edit on GP7-imported harmonicType=4 validates & updates node/fret/pitch atomically
      {
        let pHt4 = createBlankScore({ title: 'HT4Touch', bars: 1, bpm: 100 });
        pHt4 = patchBars(pHt4, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: 7 },
        ]).project;
        const rtHt4 = core.validate(core.fromGPProject(
          alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pHt4)), new alphaTab.Settings()),
          { name: 'ht4' }
        ));
        assert.equal(patchBars(rtHt4, [{ op: 'set_note', bar: 1, tick: 0, s: 5, f: 7, fx: { touch: 6 } }]).ok, false, 'Unsupported touch=6 on harmonicType=4 must fail (R4-P1-04)');
        const okHt4 = patchBars(rtHt4, [{ op: 'set_note', bar: 1, tick: 0, s: 5, f: 7, fx: { touch: 5 } }]);
        assert.equal(okHt4.ok, true);
        assert.equal(okHt4.project.bars[0].cols[0].f[5], 5);
        assert.equal(okHt4.project.bars[0].cols[0].fx[5].touch, 5);
        assert.equal(okHt4.project.bars[0].cols[0].fx[5].pitch, 64);
      }

      // R4-P1-05: set_beat normalizes harmonic fx.pitch identically to set_note
      {
        let pSb = createBlankScore({ title: 'SetBeatHarm', bars: 1, bpm: 100 });
        pSb = patchBars(pSb, [{
          op: 'set_beat', bar: 1, tick: 0, len: 960,
          notes: [{ s: 5, f: 2, fx: { harmonicType: 2, touch: 9, tapH: true } }],
        }]).project;
        assert.equal(pSb.bars[0].cols[0].fx[5].pitch, 61, 'set_beat A.H.+7 must compute pitch=61 identically to set_note (R4-P1-05)');
        assert.equal(readBars(pSb, { fromBar: 1, toBar: 1 }).bars[0].beats[0].notes[0].midi, 61);
      }

      // R4-P1-06: Ordinary fret change clears beforeTH so later T.H. disable restores the new fret (2), not old open (0)
      {
        let pBth = createBlankScore({ title: 'ClearBeforeTH', bars: 1, bpm: 100 });
        pBth = patchBars(pBth, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: '+7' },
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: '+5' },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', enabled: false },
        ]).project;
        assert.equal(pBth.bars[0].cols[0].f[5], 2, 'Disabling T.H. after ordinary fret change to 2 must restore fret 2, not 0 (R4-P1-06)');
      }

      // R4-P1-07: Order-independent legato slide check (sequential build + raw set_note/set_beat slideLegato)
      {
        let pSeq = createBlankScore({ title: 'SeqSlideOrder', bars: 1, bpm: 100 });
        pSeq = patchBars(pSeq, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'ah', value: 7 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'slide', value: 2 },
          { op: 'set_note', bar: 1, tick: 960, s: 5, f: 4, len: 960 },
        ]).project;
        assert.equal(pSeq.bars[0].cols[0].fx[5].slide, undefined, 'Adding plain destination after A.H. legato slide must drop incompatible slide (R4-P1-07)');

        let pRawSl = createBlankScore({ title: 'RawSlideCheck', bars: 1, bpm: 100 });
        pRawSl = patchBars(pRawSl, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'ah', value: 7 },
          { op: 'set_note', bar: 1, tick: 960, s: 5, f: 4, len: 960 },
        ]).project;
        assert.equal(patchBars(pRawSl, [{ op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, fx: { slide: 2, slideLegato: true } }]).ok, false, 'Raw set_note incompatible legato slide must fail (R4-P1-07)');
        assert.equal(patchBars(pRawSl, [{ op: 'set_beat', bar: 1, tick: 0, len: 960, notes: [{ s: 5, f: 2, fx: { harmonicType: 2, touch: 9, slide: 2, slideLegato: true } }] }]).ok, false, 'Raw set_beat incompatible legato slide must fail (R4-P1-07)');
      }

      // R4-P2-01: All 5 explicit-rhythm companion-string finite duration combinations round-trip exactly in GP7
      for (const [bassLen, trebStart, trebLen] of [[1920, 960, 960], [1440, 960, 960], [2400, 960, 960], [1920, 960, 480], [2400, 960, 480]]) {
        let pFin = createBlankScore({ title: `Fin_${bassLen}_${trebLen}`, bars: 1, bpm: 100 });
        pFin = patchBars(pFin, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 3, len: bassLen },
          { op: 'set_note', bar: 1, tick: trebStart, s: 0, f: 4, len: trebLen },
        ]).project;
        const rtFin = core.validate(core.fromGPProject(
          alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(core.validate(pFin)), new alphaTab.Settings()),
          { name: 'r4p201' }
        ));
        assert.equal(rtFin.bars[0].cols[0].fx[5].len, bassLen, `Bass len=${bassLen} with treble ${trebStart}+${trebLen} must round-trip exact (got ${rtFin.bars[0].cols[0].fx[5].len}, R4-P2-01)`);
        assert.equal(rtFin.bars[0].cols[trebStart].fx[0].len, trebLen);
      }

      // R4-P2-03: MusicXML round-trip preserves open-string T.H. provenance (reapplying +5 -> 64, disabling -> fret 0)
      {
        let pXmlTh = createBlankScore({ title: 'XmlOpenTH', bars: 1, bpm: 100 });
        pXmlTh = patchBars(pXmlTh, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: 7 },
        ]).project;
        const rtXmlTh = core.validate(core.fromGPProject(
          alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pXmlTh), 'utf8'), new alphaTab.Settings()),
          { name: 'r4p203' }
        ));
        assert.equal(rtXmlTh.bars[0].cols[0].fx[5].beforeTH?.fret, 0, 'MusicXML RT must preserve open-string T.H. provenance (R4-P2-03)');
        const re5 = patchBars(rtXmlTh, [{ op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: 5 }]).project;
        assert.equal(re5.bars[0].cols[0].fx[5].pitch, 64, 'Reapplying T.H.+5 after MusicXML RT must stay open harmonic 64 (R4-P2-03)');
        const offXml = patchBars(rtXmlTh, [{ op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', enabled: false }]).project;
        assert.equal(offXml.bars[0].cols[0].f[5], 0, 'Disabling T.H. after MusicXML RT must restore open fret 0 (R4-P2-03)');
      }

      // R4-P2-04: delete_note & set_beat clear rollAutoDown and restore mode=pick
      {
        let pRd = createBlankScore({ title: 'RollAutoDownClean', bars: 1, bpm: 100 });
        pRd = patchBars(pRd, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 3, len: 960 },
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 2, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, technique: 'ras', value: 5 },
        ]).project;
        const afterDel = patchBars(pRd, [{ op: 'delete_note', bar: 1, tick: 0, s: 0 }]).project;
        assert.equal(afterDel.bars[0].cols[0].mode, 'pick', 'delete_note dropping ras must restore mode=pick (R4-P2-04)');
        assert.equal(afterDel.bars[0].cols[0].rollAutoDown, undefined);
        const afterSetBeat = patchBars(pRd, [{ op: 'set_beat', bar: 1, tick: 0, notes: [{ s: 5, f: 3, fx: { tremolo: 2 } }, { s: 0, f: 2 }] }]).project;
        assert.equal(afterSetBeat.bars[0].cols[0].mode, 'pick', 'set_beat replacing auto-downstroke ras must restore mode=pick (R4-P2-04)');
      }

      // R4-P2-06: readBars() exposes exact fractional onset midiExact alongside integer midi
      {
        let pFracRb = createBlankScore({ title: 'ReadBarsFrac', bars: 1, bpm: 100 });
        pFracRb = patchBars(pFracRb, [
          { op: 'set_bar_meta', bar: 1, tuningChanges: [[0, 5, 38, 1920]] },
          { op: 'set_note', bar: 1, tick: 480, s: 5, f: 0, len: 960 },
          { op: 'set_technique', bar: 1, tick: 480, s: 5, technique: 'th', value: 7 },
        ]).project;
        const nRb = readBars(pFracRb, { fromBar: 1, toBar: 1 }).bars[0].beats.find(bt => bt.tick === 480).notes[0];
        assert.equal(nRb.midi, 59);
        assert.equal(nRb.midiExact, 58.5, `readBars() must expose exact mid-ramp pitch midiExact=58.5 (got ${nRb.midiExact}, R4-P2-06)`);
      }

      // R4-P2-07 (audio): 15-tick silent rest cuts tremolo notatedEnd at exact 15 ticks (9.375 ms at 100 BPM)
      {
        const p15 = createBlankScore({ title: 'Rest15Audio', bars: 1, bpm: 100 });
        p15.bars[0].cols[0] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, tremolo: 1 } } };
        p15.bars[0].rhythm = [{ x: 0, len: 15, den: 256, dots: 0 }, { x: 15, len: 465, den: 8, dots: 0, rest: true }];
        const tm15 = core.timing(p15);
        const ev15 = core.performanceNotesAll(p15, tm15, 0).find(e => e.s === 0);
        assert(Math.abs(ev15.notatedEnd - tm15.at(15)) < 1e-6, `15-tick rest must set notatedEnd to 9.375ms, got ${ev15.notatedEnd} (R4-P2-07)`);
      }

      // ---- Round 5 Node Regressions (R5-P1-01..03 & R5-P2-01..02) ----
      // R5-P1-01: Surviving mid-bar capo changes preserve open-string T.H. & N.H. physical node AND sounding pitch across 3x GP7 RT
      {
        const gpRtOnce = (proj) => {
          const bts = core.exportGPBytes(proj);
          const sc = core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(bts, new core.alphaTab.Settings());
          return core.fromGPProject(sc, { name: proj.title || 'rt' });
        };
        let pCap12 = createBlankScore({ title: 'MidCapo12TH', bars: 1, bpm: 100 });
        pCap12 = patchBars(pCap12, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
          { op: 'set_note', bar: 1, tick: 960, s: 5, f: 0, len: 960 },
          { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', value: 7 },
          { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 12]] },
        ]).project;
        let rtC12 = pCap12;
        for (let r = 0; r < 3; r++) rtC12 = gpRtOnce(rtC12);
        const c960 = rtC12.bars[0].cols[960];
        assert.equal(c960.f[5], 7, `Mid-bar Capo 12 open T.H.+7 must keep physical node 7 (got ${c960.f[5]}, R5-P1-01)`);
        assert.equal(c960.fx[5].beforeTH?.fret, 0, 'Mid-bar Capo 12 open T.H. must preserve beforeTH.fret=0 (R5-P1-01)');
        assert.equal(c960.fx[5].pitch, 71, `Mid-bar Capo 12 open T.H.+7 must preserve fx.pitch=71 (got ${c960.fx[5].pitch}, R5-P1-01)`);
        assert.equal(rtC12.bars[0].annotations?.[960], 'Capo 12', `Annotations must stay clean 'Capo 12' across 3x RT (got ${rtC12.bars[0].annotations?.[960]}, R5-P1-01)`);
        const rbC12 = readBars(rtC12, { fromBar: 1, toBar: 1 }).bars[0].beats.find(bt => bt.tick === 960).notes[0];
        assert.equal(rbC12.midi, 71, `readBars().midi must be 71 after GP7 RT (got ${rbC12.midi}, R5-P1-01)`);
        const perfC12 = core.performanceNotesAll(rtC12, core.timing(rtC12), 0).find(e => e.s === 5 && e.at > 0.1);
        assert.equal(perfC12?.fx?.pitch, 71, `Audio event pitch must stay 71 after GP7 RT (got ${perfC12?.fx?.pitch}, R5-P1-01)`);

        // Two-fret capo change across all 4 open T.H. nodes (+5, +7, +12, +19)
        for (const [nodeVal, expectedMidi] of [[5, 66], [7, 61], [12, 54], [19, 61]]) {
          let pCap2 = createBlankScore({ title: `MidCapo2_${nodeVal}`, bars: 1, bpm: 100 });
          pCap2 = patchBars(pCap2, [
            { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
            { op: 'set_note', bar: 1, tick: 960, s: 5, f: 0, len: 960 },
            { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', value: nodeVal },
            { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 2]] },
          ]).project;
          const rtC2 = gpRtOnce(gpRtOnce(pCap2));
          assert.equal(rtC2.bars[0].cols[960].f[5], nodeVal, `Capo 2 open T.H.+${nodeVal} must keep node ${nodeVal} (R5-P1-01)`);
          assert.equal(rtC2.bars[0].cols[960].fx[5].pitch, expectedMidi, `Capo 2 open T.H.+${nodeVal} must keep pitch ${expectedMidi} (got ${rtC2.bars[0].cols[960].fx[5].pitch}, R5-P1-01)`);
          const rbC2 = readBars(rtC2, { fromBar: 1, toBar: 1 }).bars[0].beats.find(bt => bt.tick === 960).notes[0];
          assert.equal(rbC2.midi, expectedMidi, `Capo 2 open T.H.+${nodeVal} readBars().midi must be ${expectedMidi} (R5-P1-01)`);
        }

        // Negative capo delta (track header Capo 4 -> mid-bar Capo Off) on open N.H. +7 (59)
        let pCapNeg = createBlankScore({ title: 'MidCapoNeg', bars: 1, bpm: 100 });
        pCapNeg.capo = 4;
        core.syncActiveTrack(pCapNeg);
        pCapNeg = patchBars(pCapNeg, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
          { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
          { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
          { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 0]] },
        ]).project;
        const rtNeg = gpRtOnce(gpRtOnce(pCapNeg));
        assert.equal(rtNeg.bars[0].cols[960].f[5], 7, 'Negative capo delta open N.H. must keep node 7 (R5-P1-01)');
        assert.equal(rtNeg.bars[0].cols[960].fx[5].pitch, 59, `Negative capo delta open N.H. must keep pitch 59 (got ${rtNeg.bars[0].cols[960].fx[5].pitch}, R5-P1-01)`);
      }

      // R5-P1-02: Ordinary fret edit on GP7-imported open T.H. (harmonicType=4) clears harmonic & beforeTH cleanly
      {
        let pImp = createBlankScore({ title: 'ImpType4Edit', bars: 1, bpm: 100 });
        pImp = patchBars(pImp, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: 7 },
        ]).project;
        const rt1 = core.fromGPProject(
          core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(pImp), new core.alphaTab.Settings()),
          { name: 'imp_t4' }
        );
        assert.equal(rt1.bars[0].cols[0].fx[5].harmonicType, 4);
        const edited = patchBars(rt1, [{ op: 'set_note', bar: 1, tick: 0, s: 5, f: 2, len: 960 }]).project;
        assert.equal(edited.bars[0].cols[0].f[5], 2);
        assert.equal(edited.bars[0].cols[0].fx[5].harmonicType, undefined, 'Ordinary fret edit on GP7-imported open T.H. must clear harmonicType (R5-P1-02)');
        assert.equal(edited.bars[0].cols[0].fx[5].pitch, undefined, 'Ordinary fret edit on GP7-imported open T.H. must clear fx.pitch (R5-P1-02)');
        assert.equal(edited.bars[0].cols[0].fx[5].beforeTH, undefined, 'Ordinary fret edit on GP7-imported open T.H. must clear beforeTH (R5-P1-02)');
        assert.equal(edited.bars[0].cols[0].fx[5].tapH, undefined, 'Ordinary fret edit on GP7-imported open T.H. must clear tapH (R5-P1-02)');
        const afterDis = patchBars(edited, [{ op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', enabled: false }]).project;
        assert.equal(afterDis.bars[0].cols[0].f[5], 2, 'Disabling T.H. after ordinary edit on GP7-imported T.H. must stay fret 2, not 0 (R5-P1-02)');
        const rt2 = core.fromGPProject(
          core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(edited), new core.alphaTab.Settings()),
          { name: 'imp_t4_rt2' }
        );
        assert.equal(rt2.bars[0].cols[0].f[5], 2);
        assert.equal(rt2.bars[0].cols[0].fx[5].pitch, undefined);
        assert.equal(readBars(rt2, { fromBar: 1, toBar: 1 }).bars[0].beats[0].notes[0].midi, 42);
      }

      // R5-P1-03: set_beat rejects unsupported harmonicType=4 with omitted touch & rolls back transactionally
      {
        const pSb4 = createBlankScore({ title: 'SetBeatType4Bad', bars: 1, bpm: 100 });
        const badRes = patchBars(pSb4, [
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: 0, len: 960, notes: [{ s: 5, f: 6, fx: { harmonicType: 4 } }] },
        ]);
        assert.equal(badRes.ok, false, 'set_beat with unsupported harmonicType=4 (fret 6, omitted touch) must fail (R5-P1-03)');
        assert.equal(pSb4.bars[0].cols[960], undefined, 'Failed set_beat batch must roll back preceding ops (R5-P1-03)');
      }

      // R5-P2-01: Direct syncActiveTrack() reconciles active-track harmonic pitch after global capo or tuning replacement
      {
        const mkOpenTh7 = () => patchBars(createBlankScore({ title: 'SyncActiveHarm', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: 7 },
        ]).project;
        const pSyncCapo = mkOpenTh7();
        pSyncCapo.capo = 2;
        core.syncActiveTrack(pSyncCapo);
        assert.equal(pSyncCapo.bars[0].cols[0].fx[5].pitch, 61, 'syncActiveTrack() after project.capo=2 must update fx.pitch 59->61 (R5-P2-01)');

        const pSyncTune = mkOpenTh7();
        pSyncTune.tuning = [64, 59, 55, 50, 45, 38];
        core.syncActiveTrack(pSyncTune);
        assert.equal(pSyncTune.bars[0].cols[0].fx[5].pitch, 57, 'syncActiveTrack() after project.tuning replacement must update fx.pitch 59->57 (R5-P2-01)');

        const pSyncInPlace = mkOpenTh7();
        pSyncInPlace.tuning[5] = 38;
        core.syncActiveTrack(pSyncInPlace);
        assert.equal(pSyncInPlace.bars[0].cols[0].fx[5].pitch, 57, 'syncActiveTrack() after in-place project.tuning[5]=38 must update fx.pitch 59->57 (R5-P2-01)');
      }

      // R5-P2-02: readBars().midiExact preserves full IEEE-754 precision for non-terminating ramp fractions
      {
        let pThird = createBlankScore({ title: 'ReadBarsThird', bars: 1, bpm: 100 });
        pThird = patchBars(pThird, [
          { op: 'set_bar_meta', bar: 1, tuningChanges: [[0, 5, 38, 1440]] },
          { op: 'set_note', bar: 1, tick: 480, s: 5, f: 0, len: 960 },
        ]).project;
        const nThird = readBars(pThird, { fromBar: 1, toBar: 1 }).bars[0].beats.find(bt => bt.tick === 480).notes[0];
        const expectedExact = 40 - (2 * 480) / 1440;
        assert(Math.abs(nThird.midiExact - expectedExact) < 1e-12, `readBars().midiExact must return exact ${expectedExact}, got ${nThird.midiExact} (R5-P2-02)`);
        assert.equal(nThird.midi, 39);
      }

      // ---- Round 6 Node Regressions (R6-P1-01..03 & R6-P2-01..02) ----
      {
        const gpRtOnce = (proj) => {
          const bts = core.exportGPBytes(proj);
          const sc = core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(bts, new core.alphaTab.Settings());
          return core.fromGPProject(sc, { name: proj.title || 'rt' });
        };

        // R6-P1-01: Switching an imported open harmonic with capoShift:+2 to A.H., tremolo, tambora, or ras preserves exact pitch across RT1 and RT3
        let pCap2Base = createBlankScore({ title: 'R6P1_01', bars: 1, bpm: 100 });
        pCap2Base = patchBars(pCap2Base, [
          { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
          { op: 'set_note', bar: 1, tick: 960, s: 5, f: 0, len: 960 },
          { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', value: 7 },
          { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 2]] },
        ]).project;
        const impCap2 = gpRtOnce(pCap2Base);
        assert.equal(impCap2.bars[0].cols[960].fx[5].capoShift, 2);

        const transitions = [
          { name: 'th->12', ops: [{ op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', value: 12 }], expectedMidi: 54, keepShift: true },
          { name: 'th->off', ops: [{ op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', enabled: false }], expectedMidi: 42, keepShift: false },
          { name: 'ah->12', ops: [{ op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'ah', value: 12 }], expectedMidi: 61, keepShift: false },
          { name: 'ah->7', ops: [{ op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'ah', value: 7 }], expectedMidi: 68, keepShift: false },
          { name: 'tremolo->3', ops: [{ op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'tremolo', value: 3 }], expectedMidi: 42, keepShift: false },
          { name: 'tambora', ops: [{ op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'tambora' }], expectedMidi: 42, keepShift: false },
        ];
        for (const trCase of transitions) {
          const resT = patchBars(impCap2, trCase.ops);
          assert.equal(resT.ok, true, `${trCase.name} must succeed (got ${resT.errors})`);
          const edited = resT.project;
          if (!trCase.keepShift) {
            assert.equal(edited.bars[0].cols[960].fx[5].capoShift, undefined, `${trCase.name} must fold & clear capoShift (R6-P1-01)`);
          }
          const midiBefore = readBars(edited, { fromBar: 1, toBar: 1 }).bars[0].beats.find(bt => bt.tick === 960).notes.find(n => n.s === 5).midi;
          assert.equal(midiBefore, trCase.expectedMidi, `${trCase.name} pre-export MIDI must be ${trCase.expectedMidi} (got ${midiBefore}, R6-P1-01)`);
          const rt1 = gpRtOnce(edited);
          const rt3 = gpRtOnce(gpRtOnce(rt1));
          for (const [tag, rtp] of [['RT1', rt1], ['RT3', rt3]]) {
            const midiAfter = readBars(rtp, { fromBar: 1, toBar: 1 }).bars[0].beats.find(bt => bt.tick === 960).notes.find(n => n.s === 5).midi;
            assert.equal(midiAfter, trCase.expectedMidi, `${trCase.name} ${tag} MIDI must stay ${trCase.expectedMidi} (got ${midiAfter}, R6-P1-01)`);
          }
        }
        // Also test ras on 2-string beat where string 5 is imported open T.H. with capoShift:+2
        {
          let pRas = patchBars(impCap2, [
            { op: 'set_note', bar: 1, tick: 960, s: 4, f: 2, len: 960 },
            { op: 'set_technique', bar: 1, tick: 960, technique: 'ras', value: 2 },
          ]).project;
          assert.equal(pRas.bars[0].cols[960].fx[5].capoShift, undefined, 'ras transition must clear capoShift (R6-P1-01)');
          assert.equal(pRas.bars[0].cols[960].f[5], 2, 'ras transition must fold capoShift:+2 to fret 2 (R6-P1-01)');
          const rtRas = gpRtOnce(gpRtOnce(gpRtOnce(pRas)));
          const mRas = readBars(rtRas, { fromBar: 1, toBar: 1 }).bars[0].beats.find(bt => bt.tick === 960).notes.find(n => n.s === 5).midi;
          assert.equal(mRas, 42, `ras RT3 MIDI must stay 42 (got ${mRas}, R6-P1-01)`);
        }

        // R6-P1-02: Cancelling capo delta (+2/-2 and -2/+2) must preserve N.H. physical node 7 and pitch across RT1..RT3
        {
          // Positive shift (+2) cancelled by Capo 2 -> Capo Off (capoDelta = -2)
          let pCanPos = createBlankScore({ title: 'CancelPos', bars: 1, bpm: 100 });
          pCanPos = patchBars(pCanPos, [
            { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
            { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
            { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
            { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 2]] },
          ]).project;
          let p1 = gpRtOnce(pCanPos);
          p1.capo = 2;
          core.syncActiveTrack(p1);
          p1 = patchBars(p1, [{ op: 'set_bar_meta', bar: 1, capoChanges: [[960, 0]] }]).project;
          assert.equal(p1.bars[0].cols[960].fx[5].pitch, 61);
          const rtCan1 = gpRtOnce(p1);
          const rtCan3 = gpRtOnce(gpRtOnce(rtCan1));
          for (const [tag, rtp] of [['RT1', rtCan1], ['RT3', rtCan3]]) {
            assert.equal(rtp.bars[0].cols[960].f[5], 7, `CancelPos ${tag} must preserve physical node 7, not 5 (got ${rtp.bars[0].cols[960].f[5]}, R6-P1-02)`);
            assert.equal(rtp.bars[0].cols[960].fx[5].capoShift, undefined, `CancelPos ${tag} must clear cancelled capoShift (R6-P1-02)`);
            assert.equal(rtp.bars[0].cols[960].fx[5].pitch, 61, `CancelPos ${tag} must preserve pitch 61 (got ${rtp.bars[0].cols[960].fx[5].pitch}, R6-P1-02)`);
          }

          // Negative shift (-2) cancelled by Capo 0 -> Capo 2 (capoDelta = +2)
          let pCanNeg = createBlankScore({ title: 'CancelNeg', bars: 1, bpm: 100 });
          pCanNeg.capo = 2;
          core.syncActiveTrack(pCanNeg);
          pCanNeg = patchBars(pCanNeg, [
            { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
            { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
            { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
            { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 0]] },
          ]).project;
          let p2 = gpRtOnce(pCanNeg);
          p2.capo = 0;
          core.syncActiveTrack(p2);
          p2 = patchBars(p2, [{ op: 'set_bar_meta', bar: 1, capoChanges: [[960, 2]] }]).project;
          assert.equal(p2.bars[0].cols[960].fx[5].pitch, 59);
          const rtNeg1 = gpRtOnce(p2);
          const rtNeg3 = gpRtOnce(gpRtOnce(rtNeg1));
          for (const [tag, rtp] of [['RT1', rtNeg1], ['RT3', rtNeg3]]) {
            assert.equal(rtp.bars[0].cols[960].f[5], 7, `CancelNeg ${tag} must preserve physical node 7 (got ${rtp.bars[0].cols[960].f[5]}, R6-P1-02)`);
            assert.equal(rtp.bars[0].cols[960].fx[5].capoShift, undefined);
            assert.equal(rtp.bars[0].cols[960].fx[5].pitch, 59, `CancelNeg ${tag} must preserve pitch 59 (got ${rtp.bars[0].cols[960].fx[5].pitch}, R6-P1-02)`);
          }
        }

        // R6-P1-03: Disabling imported open T.H. with negative capoShift (-4 under Capo 4 header) rejects transactionally without silent +4 corruption
        {
          let pNegTh = createBlankScore({ title: 'NegCapoTH', bars: 1, bpm: 100 });
          pNegTh.capo = 4;
          core.syncActiveTrack(pNegTh);
          pNegTh = patchBars(pNegTh, [
            { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
            { op: 'set_note', bar: 1, tick: 960, s: 5, f: 0, len: 960 },
            { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', value: 7 },
            { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 0]] },
          ]).project;
          const impNeg = gpRtOnce(pNegTh);
          assert.equal(impNeg.bars[0].cols[960].fx[5].capoShift, -4);
          for (const badOp of [
            { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', enabled: false },
            { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'tremolo', value: 3 },
            { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'tambora' },
          ]) {
            const rej = patchBars(impNeg, [badOp]);
            assert.equal(rej.ok, false, `Unrepresentable negative capoShift=-4 transition (${badOp.technique}) must fail transactionally (R6-P1-03)`);
          }
          assert.equal(impNeg.bars[0].cols[960].f[5], 7);
          assert.equal(impNeg.bars[0].cols[960].fx[5].pitch, 59);
          assert.equal(impNeg.bars[0].cols[960].fx[5].capoShift, -4);
        }

        // R6-P2-01: syncActiveTrack() reconciles replaced bar objects on the FIRST call when bars & capo change together
        {
          const pRep = patchBars(createBlankScore({ title: 'SyncReplaceBars', bars: 1, bpm: 100 }), [
            { op: 'set_note', bar: 1, tick: 960, s: 5, f: 0, len: 960 },
            { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', value: 7 },
          ]).project;
          pRep.bars = structuredClone(pRep.bars);
          pRep.capo = 2;
          core.syncActiveTrack(pRep);
          assert.equal(pRep.bars[0].cols[960].fx[5].pitch, 61, 'First syncActiveTrack() after bars replacement + capo=2 must update pitch to 61 (R6-P2-01)');
          core.syncActiveTrack(pRep);
          assert.equal(pRep.bars[0].cols[960].fx[5].pitch, 61, 'Second syncActiveTrack() must leave pitch at 61 (R6-P2-01)');
        }

        // R6-P2-02: Unbounded 泛音夹 markers & invalid fx.capoShift are rejected; 3rd-party ambiguous GP5 N.H. keeps realValue=52
        {
          const pMal = createBlankScore({ title: 'MalShift', bars: 1, bpm: 100 });
          pMal.bars[0].cols[0] = { mode: 'pick', v: 80, f: [null, null, null, null, null, 7], fx: { 5: { len: 960, harmonicType: 1, touch: 7, pitch: 59 } } };
          for (const badTok of ['泛音夹6:+42', '泛音夹6:+999', '泛音夹6:-20', '泛音夹6:0']) {
            const pCopy = structuredClone(pMal);
            pCopy.bars[0].annotations = { 0: badTok };
            const rtMal = gpRtOnce(pCopy);
            assert.equal(rtMal.bars[0].cols[0].fx[5].pitch, 59, `Malformed ${badTok} must NOT override source pitch 59 (got ${rtMal.bars[0].cols[0].fx[5].pitch}, R6-P2-02)`);
            assert.equal(rtMal.bars[0].cols[0].fx[5].capoShift, undefined, `Malformed ${badTok} must NOT set fx.capoShift (R6-P2-02)`);
            assert.equal(rtMal.bars[0].annotations?.[0], badTok, `Malformed ${badTok} must be preserved as user text (R6-P2-02)`);
          }
          assert.equal(patchBars(createBlankScore({ bars: 1 }), [
            { op: 'set_note', bar: 1, tick: 960, s: 5, f: 2, len: 960, fx: { capoShift: 999 } },
          ]).ok, false, 'set_note must reject fx.capoShift=999 (R6-P2-02)');
          assert.equal(patchBars(createBlankScore({ bars: 1 }), [
            { op: 'set_note', bar: 1, tick: 960, s: 5, f: 2, len: 960, fx: { capoShift: 2 } },
          ]).ok, false, 'set_note must reject fx.capoShift on ordinary non-harmonic note (R6-P2-02)');
          assert.equal(patchBars(createBlankScore({ bars: 1 }), [
            { op: 'set_beat', bar: 1, tick: 960, len: 960, notes: [{ s: 5, f: 2, fx: { capoShift: 2 } }] },
          ]).ok, false, 'set_beat must reject fx.capoShift on ordinary non-harmonic note (R6-P2-02)');
          assert.throws(() => {
            const pBadVal = createBlankScore({ bars: 1 });
            pBadVal.bars[0].cols[0] = { mode: 'pick', v: 80, f: [null, null, null, null, null, 2], fx: { 5: { len: 960, capoShift: 999 } } };
            core.validate(pBadVal);
          }, 'validate() must reject unbounded/non-open-harmonic fx.capoShift (R6-P2-02)');
          // R7-P1-05: Ambiguous 3rd-party GP5 N.H. (fret=7, harmonicValue=12, realValue=52) retains 52 & verifyNode across import, readBars, performanceNotesAll, RT1, RT3; explicit nh resolves to 59
          {
            const a = core.alphaTab, m = a.model;
            const sc = new m.Score();
            const mb = new m.MasterBar(); mb.timeSignatureNumerator = 4; mb.timeSignatureDenominator = 4; sc.addMasterBar(mb);
            const trk = new m.Track(); trk.ensureStaveCount(1);
            trk.staves[0].stringTuning.tunings = [64, 59, 55, 50, 45, 40];
            const b = new m.Bar(); const v = new m.Voice(); const bt = new m.Beat(); bt.duration = m.Duration.Quarter;
            const nt = new m.Note(); nt.string = 1; nt.fret = 7; nt.harmonicType = m.HarmonicType.Natural; nt.harmonicValue = 12;
            bt.addNote(nt); v.addBeat(bt); b.addVoice(v); trk.staves[0].addBar(b); sc.addTrack(trk);
            sc.finish(new a.Settings());
            const bytes = new a.exporter.Gp7Exporter().export(sc, new a.Settings());
            const reloaded = a.importer.ScoreLoader.loadScoreFromBytes(bytes, new a.Settings());
            const impAmb = core.fromGPProject(reloaded, { name: 'amb_nh' });
            const ambRt1 = gpRtOnce(impAmb);
            const ambRt3 = gpRtOnce(gpRtOnce(ambRt1));
            for (const [tag, ap] of [['initial', impAmb], ['RT1', ambRt1], ['RT3', ambRt3]]) {
              assert.equal(ap.bars[0].cols[0].f[5], 7, `Ambiguous GP5 N.H. ${tag} must keep fret 7 (R7-P1-05)`);
              assert.equal(ap.bars[0].cols[0].fx[5].verifyNode, true, `Ambiguous GP5 N.H. ${tag} must keep verifyNode=true (R7-P1-05)`);
              assert.equal(ap.bars[0].cols[0].fx[5].pitch, 52, `Ambiguous GP5 N.H. ${tag} must keep stored pitch 52 (R7-P1-05)`);
              const rbAmb = readBars(ap, { fromBar: 1, toBar: 1 }).bars[0].beats[0].notes[0];
              assert.equal(rbAmb.midi, 52, `Ambiguous GP5 N.H. ${tag} readBars().midi must be 52 (got ${rbAmb.midi}, R7-P1-05)`);
              const perfAmb = core.performanceNotesAll(ap, core.timing(ap), 0).find(e => e.s === 5);
              assert.equal(perfAmb?.fx?.pitch, 52, `Ambiguous GP5 N.H. ${tag} performanceNotesAll pitch must be 52 (got ${perfAmb?.fx?.pitch}, R7-P1-05)`);
            }
            const resolvedNh = patchBars(impAmb, [{ op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'nh' }]).project;
            assert.equal(resolvedNh.bars[0].cols[0].fx[5].verifyNode, undefined, 'Explicit nh must clear verifyNode (R7-P1-05)');
            assert.equal(resolvedNh.bars[0].cols[0].fx[5].pitch, 59, 'Explicit nh on fret 7 must resolve to 59 (R7-P1-05)');
          }

          // ---- Round 7 Node Regressions (R7-P1-02, R7-P1-03, R7-P1-04) ----
          // R7-P1-02: Explicit set_note harmonic metadata (with/without explicit pitch & explicit harmonic removal) matches set_technique on shifted N.H.
          {
            let pShNh2 = createBlankScore({ title: 'ShiftedNH2', bars: 1, bpm: 100 });
            pShNh2 = patchBars(pShNh2, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
              { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 2]] },
            ]).project;
            const impNh2 = gpRtOnce(pShNh2);
            assert.equal(impNh2.bars[0].cols[960].fx[5].capoShift, 2);
            // A.H. with explicit pitch=61 must fold fret 7+2=9 and survive RT1..RT3 as 61
            const snAhExp = patchBars(impNh2, [{
              op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960,
              fx: { harmonicType: 2, touch: null, pitch: 61 },
            }]);
            assert.equal(snAhExp.ok, true, `set_note A.H. with consistent explicit pitch=61 must succeed (got ${snAhExp.errors}, R7-P1-02)`);
            assert.equal(snAhExp.project.bars[0].cols[960].f[5], 9);
            assert.equal(snAhExp.project.bars[0].cols[960].fx[5].capoShift, undefined);
            for (const [tag, rtp] of [['RT1', gpRtOnce(snAhExp.project)], ['RT3', gpRtOnce(gpRtOnce(gpRtOnce(snAhExp.project)))]]) {
              const m = readBars(rtp, { fromBar: 1, toBar: 1 }).bars[0].beats.find(bt => bt.tick === 960).notes[0].midi;
              assert.equal(m, 61, `set_note A.H. explicit pitch=61 ${tag} must stay 61 (got ${m}, R7-P1-02)`);
            }
            // Inconsistent explicit pitch=65 must fail
            assert.equal(patchBars(impNh2, [{
              op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960,
              fx: { harmonicType: 2, touch: null, pitch: 65 },
            }]).ok, false, 'Inconsistent explicit A.H. pitch=65 must fail (R7-P1-02)');
            // Explicit harmonic removal on shifted N.H. must fold fret 7+2=9 (MIDI 49) across RT1..RT3
            const snRem = patchBars(impNh2, [{
              op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960,
              fx: { harmonicType: null, tapH: false, touch: null, pitch: null },
            }]);
            assert.equal(snRem.ok, true);
            assert.equal(snRem.project.bars[0].cols[960].f[5], 9);
            assert.equal(snRem.project.bars[0].cols[960].fx[5].capoShift, undefined);
            for (const [tag, rtp] of [['RT1', gpRtOnce(snRem.project)], ['RT3', gpRtOnce(gpRtOnce(gpRtOnce(snRem.project)))]]) {
              const m = readBars(rtp, { fromBar: 1, toBar: 1 }).bars[0].beats.find(bt => bt.tick === 960).notes[0].midi;
              assert.equal(m, 49, `set_note explicit N.H. removal ${tag} must stay 49 (got ${m}, R7-P1-02)`);
            }
            // Unrepresentable negative capoShift=-10 under Capo 10 header must reject both explicit pitch A.H. and explicit removal
            let pShNhNeg = createBlankScore({ title: 'ShiftedNHNeg10', bars: 1, bpm: 100 });
            pShNhNeg.capo = 10;
            core.syncActiveTrack(pShNhNeg);
            pShNhNeg = patchBars(pShNhNeg, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
              { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 0]] },
            ]).project;
            const impNhNeg = gpRtOnce(pShNhNeg);
            assert.equal(impNhNeg.bars[0].cols[960].fx[5].capoShift, -10);
            assert.equal(patchBars(impNhNeg, [{
              op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960,
              fx: { harmonicType: 2, touch: null, pitch: 59 },
            }]).ok, false, 'set_note A.H. with explicit pitch on capoShift=-10 (dest=-3) must fail (R7-P1-02)');
            assert.equal(patchBars(impNhNeg, [{
              op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960,
              fx: { harmonicType: null, tapH: false, touch: null, pitch: null },
            }]).ok, false, 'set_note explicit N.H. removal on capoShift=-10 (dest=-3) must fail (R7-P1-02)');
          }

          // R7-P1-03: Shifted N.H. (+2 & +1) -> stopped T.H. (+12) -> T.H. off restores original physical node 7, capoShift, harmonicType=1, and MIDI pitch
          for (const [shiftVal, expMidi] of [[2, 61], [1, 60]]) {
            let pRev = createBlankScore({ title: `RevNH_${shiftVal}`, bars: 1, bpm: 100 });
            pRev = patchBars(pRev, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
              { op: 'set_bar_meta', bar: 1, capoChanges: [[960, shiftVal]] },
            ]).project;
            const impRev = gpRtOnce(pRev);
            const toggled = patchBars(impRev, [
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', value: 12 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', enabled: false },
            ]);
            assert.equal(toggled.ok, true);
            const rCol = toggled.project.bars[0].cols[960];
            assert.equal(rCol.f[5], 7, `Shift +${shiftVal} N.H.->stopped T.H.->off must restore node 7 (got ${rCol.f[5]}, R7-P1-03)`);
            assert.equal(rCol.fx[5].harmonicType, 1);
            assert.equal(rCol.fx[5].capoShift, shiftVal);
            assert.equal(rCol.fx[5].pitch, expMidi);
            for (const [tag, rtp] of [['RT1', gpRtOnce(toggled.project)], ['RT3', gpRtOnce(gpRtOnce(gpRtOnce(toggled.project)))]]) {
              assert.equal(rtp.bars[0].cols[960].f[5], 7, `Shift +${shiftVal} ${tag} must stay node 7 (R7-P1-03)`);
              assert.equal(rtp.bars[0].cols[960].fx[5].pitch, expMidi, `Shift +${shiftVal} ${tag} must stay ${expMidi} (R7-P1-03)`);
            }
          }

          // R7-P1-04: Combined export shifts at +-14 succeed (including multi-string), while +-15/+-16 (and multi-string with one >14) throw explicit representability error & warn
          {
            let pCombBase = createBlankScore({ title: 'CombShift', bars: 1, bpm: 100 });
            pCombBase = patchBars(pCombBase, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
              { op: 'set_note', bar: 1, tick: 960, s: 4, f: 7, len: 960 },
              { op: 'set_technique', bar: 1, tick: 960, s: 4, technique: 'nh' },
              { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 2]] },
            ]).project;
            const impComb = gpRtOnce(pCombBase);
            // Exact +14 on both strings -> succeeds and survives RT1..RT3 at MIDI 73 & 78
            const p14 = patchBars(impComb, [{ op: 'set_bar_meta', bar: 1, capoChanges: [[960, 12]] }]).project;
            const rt14_1 = gpRtOnce(p14);
            const rt14_3 = gpRtOnce(gpRtOnce(rt14_1));
            for (const [tag, rtp] of [['RT1', rt14_1], ['RT3', rt14_3]]) {
              assert.equal(rtp.bars[0].cols[960].fx[5].pitch, 73, `Combined +14 str 6 ${tag} must be 73 (R7-P1-04)`);
              assert.equal(rtp.bars[0].cols[960].fx[4].pitch, 78, `Combined +14 str 5 ${tag} must be 78 (R7-P1-04)`);
            }
            // +15 and +16 (including multi-string where string 5 is +2 and string 6 is +15) must report & throw
            const p15 = patchBars(impComb, [{ op: 'set_bar_meta', bar: 1, capoChanges: [[960, [0, 0, 0, 0, 0, 13]]] }]).project;
            const w15 = core.inspectGpExportWarnings(p15);
            assert(w15.items.some(it => it.code === 'UNREPRESENTABLE_CAPO_SHIFT'), 'inspectGpExportWarnings must report UNREPRESENTABLE_CAPO_SHIFT for +15 (R7-P1-04)');
            assert.throws(() => core.exportGPBytes(p15), /representable -14\.\.\+14/i, 'exportGPBytes must throw on combined shift +15 (R7-P1-04)');
            const p16 = patchBars(impComb, [{ op: 'set_bar_meta', bar: 1, capoChanges: [[960, 14]] }]).project;
            assert.throws(() => core.exportGPBytes(p16), /representable -14\.\.\+14/i, 'exportGPBytes must throw on combined shift +16 (R7-P1-04)');
            // Negative boundary: -14 succeeds, -15 throws
            let pNegComb = createBlankScore({ title: 'CombNeg', bars: 1, bpm: 100 });
            pNegComb.capo = 2; core.syncActiveTrack(pNegComb);
            pNegComb = patchBars(pNegComb, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
              { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 0]] },
            ]).project;
            let impNeg2 = gpRtOnce(pNegComb); // capo: 2, capoShift: -2
            impNeg2.capo = 12; core.syncActiveTrack(impNeg2);
            const pNeg14 = patchBars(impNeg2, [{ op: 'set_bar_meta', bar: 1, capoChanges: [[960, 0]] }]).project; // delta=-12 + -2 = -14
            const rtNeg14 = gpRtOnce(gpRtOnce(gpRtOnce(pNeg14)));
            assert.equal(rtNeg14.bars[0].cols[960].fx[5].pitch, 57, `Combined -14 RT3 must stay 57 (R7-P1-04)`);
            impNeg2.capo = 13; core.syncActiveTrack(impNeg2);
            const pNeg15 = patchBars(impNeg2, [{ op: 'set_bar_meta', bar: 1, capoChanges: [[960, 0]] }]).project; // delta=-13 + -2 = -15
            assert.throws(() => core.exportGPBytes(pNeg15), /representable -14\.\.\+14/i, 'exportGPBytes must throw on combined shift -15 (R7-P1-04)');
          }

          // R8-P1-01a/b/c: set_note explicit harmonic removal with numeric pitch on shifted N.H.
          {
            let pR8Base = createBlankScore({ title: 'R8RemovePitch', bars: 1, bpm: 100 });
            pR8Base = patchBars(pR8Base, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
              { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 2]] },
            ]).project;
            const impPos2 = gpRtOnce(pR8Base); // f: 7, harmonicType: 1, touch: 7, capoShift: +2, pitch: 61
            assert.equal(impPos2.bars[0].cols[960].fx[5].capoShift, 2);

            // R8-P1-01a: matching ordinary pitch 49 (40 + 7 + 2 = 49) folds to fret 9, clears harmonic metadata, survives RT1..RT3
            const rRemOk = patchBars(impPos2, [
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960, fx: { harmonicType: null, tapH: false, touch: null, pitch: 49 } },
            ]);
            assert.equal(rRemOk.ok, true, `R8-P1-01a explicit removal with matching pitch 49 must succeed: ${JSON.stringify(rRemOk.errors)}`);
            const pRem = rRemOk.project;
            assert.equal(pRem.bars[0].cols[960].f[5], 9, 'R8-P1-01a must fold fret 7 + capoShift 2 -> 9');
            assert.equal(pRem.bars[0].cols[960].fx[5].harmonicType, undefined);
            assert.equal(pRem.bars[0].cols[960].fx[5].capoShift, undefined);
            assert.equal(pRem.bars[0].cols[960].fx[5].pitch, undefined);
            assert.equal(readBars(pRem, { fromBar: 1, toBar: 1 }).bars[0].beats.find(bt => bt.tick === 960).notes[0].midi, 49);
            const remRt1 = gpRtOnce(pRem);
            const remRt3 = gpRtOnce(gpRtOnce(remRt1));
            for (const [tag, rtp] of [['RT1', remRt1], ['RT3', remRt3]]) {
              assert.equal(rtp.bars[0].cols[960].f[5], 9, `R8-P1-01a ${tag} fret must stay 9`);
              assert.equal(rtp.bars[0].cols[960].fx[5]?.harmonicType, undefined, `R8-P1-01a ${tag} must have no harmonicType`);
              assert.equal(rtp.bars[0].cols[960].fx[5]?.capoShift, undefined, `R8-P1-01a ${tag} must have no capoShift`);
              assert.equal(readBars(rtp, { fromBar: 1, toBar: 1 }).bars[0].beats.find(bt => bt.tick === 960).notes[0].midi, 49, `R8-P1-01a ${tag} MIDI must stay 49`);
            }

            // R8-P1-01b: inconsistent numeric pitch 61 when removing harmonic -> ok: false
            const rRemBadPitch = patchBars(impPos2, [
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960, fx: { harmonicType: null, tapH: false, touch: null, pitch: 61 } },
            ]);
            assert.equal(rRemBadPitch.ok, false, 'R8-P1-01b explicit removal with inconsistent pitch 61 must fail');

            // R8-P1-01c: negative destination (capo: 10, capoShift: -10, f: 7 -> dest -3) with numeric pitch 47 -> ok: false
            let pNeg10Base = createBlankScore({ title: 'R8NegRem', bars: 1, bpm: 100 });
            pNeg10Base.capo = 10; core.syncActiveTrack(pNeg10Base);
            pNeg10Base = patchBars(pNeg10Base, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
              { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 0]] },
            ]).project;
            const impNeg10 = gpRtOnce(pNeg10Base); // capo: 10, f: 7, capoShift: -10
            assert.equal(impNeg10.bars[0].cols[960].fx[5].capoShift, -10);
            const rRemNeg = patchBars(impNeg10, [
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960, fx: { harmonicType: null, tapH: false, touch: null, pitch: 47 } },
            ]);
            assert.equal(rRemNeg.ok, false, 'R8-P1-01c explicit removal to negative folded fret with numeric pitch must fail');

            // R8-P2-01: explicit resolved N.H. with inconsistent pitch 65 -> ok: false
            const rBadNhPitch = patchBars(impPos2, [
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960, fx: { harmonicType: 1, touch: 7, pitch: 65 } },
            ]);
            assert.equal(rBadNhPitch.ok, false, 'R8-P2-01 explicit resolved N.H. with inconsistent pitch 65 must fail');

            // R8-P2-02: N.H. 7 (capoShift: +2) -> A.H. via set_note with omitted touch ({ harmonicType: 2, pitch: 61 }) -> folds to fret 9, MIDI 61 through RT1..RT3
            const rNhToAh = patchBars(impPos2, [
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960, fx: { harmonicType: 2, pitch: 61 } },
            ]);
            assert.equal(rNhToAh.ok, true, `R8-P2-02 N.H.->A.H. omitting touch must succeed: ${JSON.stringify(rNhToAh.errors)}`);
            const pNhToAh = rNhToAh.project;
            assert.equal(pNhToAh.bars[0].cols[960].f[5], 9, 'R8-P2-02 must fold fret to 9');
            assert.equal(pNhToAh.bars[0].cols[960].fx[5].harmonicType, 2);
            assert.equal(pNhToAh.bars[0].cols[960].fx[5].touch, undefined);
            assert.equal(pNhToAh.bars[0].cols[960].fx[5].pitch, 61);
            assert.equal(pNhToAh.bars[0].cols[960].fx[5].capoShift, undefined);
            const ahRt1 = gpRtOnce(pNhToAh);
            const ahRt3 = gpRtOnce(gpRtOnce(ahRt1));
            for (const [tag, rtp] of [['RT1', ahRt1], ['RT3', ahRt3]]) {
              assert.equal(rtp.bars[0].cols[960].f[5], 9, `R8-P2-02 ${tag} fret must stay 9`);
              assert.equal(rtp.bars[0].cols[960].fx[5].harmonicType, 2, `R8-P2-02 ${tag} ht must stay 2`);
              assert.equal(rtp.bars[0].cols[960].fx[5].pitch, 61, `R8-P2-02 ${tag} pitch must stay 61`);
              assert.equal(rtp.bars[0].cols[960].fx[5].capoShift, undefined, `R8-P2-02 ${tag} must have no capoShift`);
            }
          }

          // R8-P1-02: intervening fret edit while T.H. is active must NOT revert to stale prev.nodeFret on th:off
          {
            // Unshifted N.H. 7 -> th:12 -> set_note fret 12 -> th:off => fret 12, N.H. 12, MIDI 52 through RT1..RT3
            let pUn = createBlankScore({ title: 'R8InterveneUnshifted', bars: 1, bpm: 100 });
            const rUn = patchBars(pUn, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 7, len: 960 },
              { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'nh' },
              { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', value: 12 },
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 12, len: 960 },
              { op: 'set_technique', bar: 1, tick: 0, s: 5, technique: 'th', enabled: false },
            ]);
            assert.equal(rUn.ok, true, `R8-P1-02 unshifted sequence must succeed: ${JSON.stringify(rUn.errors)}`);
            pUn = rUn.project;
            assert.equal(pUn.bars[0].cols[0].f[5], 12, 'R8-P1-02 unshifted must preserve fret 12');
            assert.equal(pUn.bars[0].cols[0].fx[5].harmonicType, 1, 'R8-P1-02 unshifted must restore N.H. at fret 12');
            assert.equal(pUn.bars[0].cols[0].fx[5].pitch, 52, 'R8-P1-02 unshifted MIDI must be 52');
            const unRt1 = gpRtOnce(pUn);
            const unRt3 = gpRtOnce(gpRtOnce(unRt1));
            for (const [tag, rtp] of [['RT1', unRt1], ['RT3', unRt3]]) {
              assert.equal(rtp.bars[0].cols[0].f[5], 12, `R8-P1-02 unshifted ${tag} fret must stay 12`);
              assert.equal(rtp.bars[0].cols[0].fx[5].harmonicType, 1, `R8-P1-02 unshifted ${tag} ht must stay 1`);
              assert.equal(rtp.bars[0].cols[0].fx[5].pitch, 52, `R8-P1-02 unshifted ${tag} pitch must stay 52`);
            }

            // Shifted (+2) N.H. 7 -> th:12 (folds to fret 9) -> set_note fret 12 -> th:off => fret 12, N.H. 12, MIDI 52, no stale capoShift
            let pSh = createBlankScore({ title: 'R8InterveneShifted', bars: 1, bpm: 100 });
            pSh = patchBars(pSh, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
              { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 2]] },
            ]).project;
            const impSh = gpRtOnce(pSh);
            const rShDone = patchBars(impSh, [
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', value: 12 },
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 12, len: 960 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', enabled: false },
            ]);
            assert.equal(rShDone.ok, true, `R8-P1-02 shifted sequence must succeed: ${JSON.stringify(rShDone.errors)}`);
            const pShDone = rShDone.project;
            assert.equal(pShDone.bars[0].cols[960].f[5], 12, 'R8-P1-02 shifted must preserve fret 12');
            assert.equal(pShDone.bars[0].cols[960].fx[5].harmonicType, 1, 'R8-P1-02 shifted must restore N.H. at fret 12');
            assert.equal(pShDone.bars[0].cols[960].fx[5].pitch, 52, 'R8-P1-02 shifted MIDI must be 52');
            assert.equal(pShDone.bars[0].cols[960].fx[5].capoShift, undefined, 'R8-P1-02 shifted must have no stale capoShift');
            const shRt1 = gpRtOnce(pShDone);
            const shRt3 = gpRtOnce(gpRtOnce(shRt1));
            for (const [tag, rtp] of [['RT1', shRt1], ['RT3', shRt3]]) {
              assert.equal(rtp.bars[0].cols[960].f[5], 12, `R8-P1-02 shifted ${tag} fret must stay 12`);
              assert.equal(rtp.bars[0].cols[960].fx[5].pitch, 52, `R8-P1-02 shifted ${tag} pitch must stay 52`);
              assert.equal(rtp.bars[0].cols[960].fx[5].capoShift, undefined, `R8-P1-02 shifted ${tag} must have no capoShift`);
            }
          }

          // R8-P1-04: ambiguous GP5 N.H. (f:7, pitch:52, verifyNode:true) + redundant set_note { f:7, len:960, fx:{ tapH:false } } preserves MIDI 52 & verifyNode through RT1..RT3
          {
            const a = core.alphaTab, m = a.model;
            const scAmb = new m.Score();
            const mbAmb = new m.MasterBar();
            mbAmb.timeSignatureNumerator = 4; mbAmb.timeSignatureDenominator = 4;
            scAmb.addMasterBar(mbAmb);
            const trAmb = new m.Track();
            trAmb.ensureStaveCount(1);
            trAmb.staves[0].stringTuning.tunings = [64, 59, 55, 50, 45, 40];
            const bAmb = new m.Bar();
            const vAmb = new m.Voice();
            const btAmb = new m.Beat();
            btAmb.duration = m.Duration.Quarter;
            const nAmb = new m.Note();
            nAmb.string = 1; nAmb.fret = 7; nAmb.harmonicType = m.HarmonicType.Natural; nAmb.harmonicValue = 12;
            btAmb.addNote(nAmb);
            vAmb.addBeat(btAmb);
            bAmb.addVoice(vAmb);
            trAmb.staves[0].addBar(bAmb);
            scAmb.addTrack(trAmb);
            scAmb.finish(new a.Settings());
            const pAmb0 = core.fromGPProject(scAmb, { name: 'R8AmbGp5' });
            assert.equal(pAmb0.bars[0].cols[0].fx[5].verifyNode, true);
            assert.equal(pAmb0.bars[0].cols[0].fx[5].pitch, 52);
            const rAmb = patchBars(pAmb0, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 7, len: 960, fx: { tapH: false } },
            ]);
            assert.equal(rAmb.ok, true, `R8-P1-04 redundant tapH:false must succeed: ${rAmb.error}`);
            const pAmb1 = rAmb.project;
            assert.equal(pAmb1.bars[0].cols[0].fx[5].verifyNode, true, 'R8-P1-04 must retain verifyNode:true');
            assert.equal(pAmb1.bars[0].cols[0].fx[5].pitch, 52, 'R8-P1-04 must retain MIDI 52');
            const ambRt1 = gpRtOnce(pAmb1);
            const ambRt3 = gpRtOnce(gpRtOnce(ambRt1));
            for (const [tag, rtp] of [['RT1', ambRt1], ['RT3', ambRt3]]) {
              assert.equal(rtp.bars[0].cols[0].fx[5].verifyNode, true, `R8-P1-04 ${tag} must retain verifyNode:true`);
              assert.equal(rtp.bars[0].cols[0].fx[5].pitch, 52, `R8-P1-04 ${tag} must retain MIDI 52`);
            }
          }

          // R9-P1-01: default th -> stopped th:12 -> th:off on shifted N.H. (+2) must preserve original node 7, capoShift +2, MIDI 61
          {
            let pR9Th = createBlankScore({ title: 'R9DefaultToStoppedTH', bars: 1, bpm: 100 });
            pR9Th = patchBars(pR9Th, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
              { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 2]] },
            ]).project;
            const impR9Th = gpRtOnce(pR9Th); // f: 7, harmonicType: 1, capoShift: +2, pitch: 61
            const rR9Th = patchBars(impR9Th, [
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th' },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', value: 12 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', enabled: false },
            ]);
            assert.equal(rR9Th.ok, true, `R9-P1-01 th -> th:12 -> th:off must succeed: ${JSON.stringify(rR9Th.errors)}`);
            const pR9Out = rR9Th.project;
            assert.equal(pR9Out.bars[0].cols[960].f[5], 7, 'R9-P1-01 must restore node fret 7');
            assert.equal(pR9Out.bars[0].cols[960].fx[5].harmonicType, 1, 'R9-P1-01 must restore harmonicType=1');
            assert.equal(pR9Out.bars[0].cols[960].fx[5].capoShift, 2, 'R9-P1-01 must restore capoShift=+2');
            assert.equal(pR9Out.bars[0].cols[960].fx[5].pitch, 61, 'R9-P1-01 must restore MIDI 61');
            const r9Rt1 = gpRtOnce(pR9Out);
            const r9Rt3 = gpRtOnce(gpRtOnce(r9Rt1));
            for (const [tag, rtp] of [['RT1', r9Rt1], ['RT3', r9Rt3]]) {
              assert.equal(rtp.bars[0].cols[960].f[5], 7, `R9-P1-01 ${tag} fret must stay 7`);
              assert.equal(rtp.bars[0].cols[960].fx[5].capoShift, 2, `R9-P1-01 ${tag} capoShift must stay 2`);
              assert.equal(rtp.bars[0].cols[960].fx[5].pitch, 61, `R9-P1-01 ${tag} pitch must stay 61`);
            }
            // Zero-folded stopped T.H. in patchBars (capo: 7, N.H. 7, capoShift: -7 -> folded fret 0): th:12 -> th:7 -> th:off
            let pR9Zero = createBlankScore({ title: 'R9ZeroFoldAI', bars: 1, bpm: 100 });
            pR9Zero.capo = 7; core.syncActiveTrack(pR9Zero);
            pR9Zero = patchBars(pR9Zero, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 0, len: 960 },
              { op: 'set_note', bar: 1, tick: 960, s: 5, f: 7, len: 960 },
              { op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'nh' },
              { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 0]] },
            ]).project;
            const impR9Zero = gpRtOnce(pR9Zero); // capo: 7, f: 7, capoShift: -7, pitch: 59
            const rZ1 = patchBars(impR9Zero, [{ op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', value: 12 }]);
            assert.equal(rZ1.ok, true);
            assert.equal(rZ1.project.bars[0].cols[960].f[5], 0);
            assert.equal(rZ1.project.bars[0].cols[960].fx[5].pitch, 59);
            const rZ2 = patchBars(rZ1.project, [{ op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', value: 7 }]);
            assert.equal(rZ2.ok, true);
            assert.equal(rZ2.project.bars[0].cols[960].f[5], 0, 'Zero-folded stopped T.H. th:7 must stay at fret 0');
            assert.equal(rZ2.project.bars[0].cols[960].fx[5].harmonicType, 2);
            assert.equal(rZ2.project.bars[0].cols[960].fx[5].pitch, 66);
            const rZ3 = patchBars(rZ2.project, [{ op: 'set_technique', bar: 1, tick: 960, s: 5, technique: 'th', enabled: false }]);
            assert.equal(rZ3.ok, true);
            assert.equal(rZ3.project.bars[0].cols[960].f[5], 7);
            assert.equal(rZ3.project.bars[0].cols[960].fx[5].harmonicType, 1);
            assert.equal(rZ3.project.bars[0].cols[960].fx[5].capoShift, -7);
            assert.equal(rZ3.project.bars[0].cols[960].fx[5].pitch, 59);
          }

          // R9-P1-02: set_note & set_beat with verifyNode:true without valid pitch must reject; verifyNode:false resolves ambiguous N.H.
          {
            const pBlank = createBlankScore({ title: 'R9VerifyNoPitch', bars: 1, bpm: 100 });
            const rNoPitch = patchBars(pBlank, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 7, len: 960, fx: { harmonicType: 1, touch: 7, verifyNode: true } },
            ]);
            assert.equal(rNoPitch.ok, false, 'R9-P1-02 verifyNode:true without explicit/existing pitch must reject');
            const rOrdVerify = patchBars(pBlank, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 7, len: 960, fx: { verifyNode: true } },
            ]);
            assert.equal(rOrdVerify.ok, false, 'R9-P1-02 verifyNode:true on ordinary note must reject');
            const rBeatVerify = patchBars(pBlank, [
              { op: 'set_beat', bar: 1, tick: 0, len: 960, notes: [{ s: 5, f: 7, fx: { harmonicType: 1, touch: 7, verifyNode: true } }] },
            ]);
            assert.equal(rBeatVerify.ok, false, 'R9-P1-02 set_beat verifyNode:true without pitch must reject');
            const rWithPitch = patchBars(pBlank, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 7, len: 960, fx: { harmonicType: 1, touch: 7, verifyNode: true, pitch: 52 } },
            ]);
            assert.equal(rWithPitch.ok, true, `R9-P1-02 verifyNode:true with explicit valid pitch 52 must succeed: ${JSON.stringify(rWithPitch.errors)}`);
            assert.equal(rWithPitch.project.bars[0].cols[0].fx[5].pitch, 52);
            assert.equal(rWithPitch.project.bars[0].cols[0].fx[5].verifyNode, true);
            assert.equal(gpRtOnce(rWithPitch.project).bars[0].cols[0].fx[5].pitch, 52, 'R9-P1-02 explicit verifyNode pitch 52 must survive GP7 RT');
            const rResolve = patchBars(rWithPitch.project, [
              { op: 'set_note', bar: 1, tick: 0, s: 5, f: 7, len: 960, fx: { verifyNode: false } },
            ]);
            assert.equal(rResolve.ok, true, `R9-P1-02 verifyNode:false must resolve ambiguous N.H.: ${JSON.stringify(rResolve.errors)}`);
            assert.equal(rResolve.project.bars[0].cols[0].fx[5].verifyNode, undefined);
            assert.equal(rResolve.project.bars[0].cols[0].fx[5].pitch, 59);
            // Direct validate() counterexamples (R10-P1-01): pitch<15 or missing harmonicType=1 with verifyNode=true must throw
            for (const badFx of [
              { len: 960, harmonicType: 1, touch: 7, verifyNode: true, pitch: 14 },
              { len: 960, verifyNode: true, pitch: 52 },
              { len: 960, harmonicType: 2, verifyNode: true, pitch: 52 },
              { len: 960, harmonicType: 1, verifyNode: true, pitch: 52, dead: true },
            ]) {
              assert.throws(() => {
                const pBadV = createBlankScore({ bars: 1 });
                pBadV.bars[0].cols[0] = { mode: 'pick', v: 80, f: [null, null, null, null, null, 7], fx: { 5: badFx } };
                core.validate(pBadV);
              }, `validate() must reject invalid verifyNode fx ${JSON.stringify(badFx)} (R10-P1-01)`);
            }
          }
        }
      }
    }

    console.log('  PASS  3x GP7 binary RT (RT1 == RT3), MusicXML 4.0 & all Node R3/R4/R5/R6/R7/R8/R9 regressions verified');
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

    // 2b. MIDI export check with full ordered per-channel pitch decoder (P1-16, P1-17, P2-7)
    const midiCheck = await page.evaluate(() => {
      const p = blank('P1 MIDI', 100);
      p.bars = [
        {
          n: 4, d: 4, len: 3840, name: '', tempo: [],
          // Consecutive ramps on string 5: E2(40)->C2(36) over [960..1920], then C2(36)->D2(38) over [2400..3360]
          tuningChanges: [[960, 5, 36, 960], [2400, 5, 38, 960]],
          cols: {
            0: {
              mode: 'pick', v: 84,
              f: [0, null, null, null, null, 0], // String 0 (E4=64 non-bending) + String 5 (E2=40 bending)
              fx: { 0: { len: 3840 }, 5: { len: 3840 } },
            },
            1920: { mode: 'pick', v: 80, f: [null, 3, null, null, null, null], fx: { 1: { len: 960, tremolo: 3 } } },
            2400: { mode: 'pick', v: 80, f: [null, 7, null, null, null, null], fx: { 1: { len: 480 } } }, // truncates string-1 tremolo at 480 ticks (4 sub-strokes)
          },
          rhythm: [{ x: 0, len: 1920, den: 2, dots: 0 }, { x: 1920, len: 480, den: 8, dots: 0 }, { x: 2400, len: 480, den: 8, dots: 0 }, { x: 2880, len: 960, den: 4, dots: 0, rest: true }],
        },
        {
          n: 4, d: 4, len: 3840, name: '', tempo: [],
          // Ramp D2(38)->C2(36) over [0..960]; note attacks midway at tick 480 (37.0 -> 36.0)
          tuningChanges: [[0, 5, 36, 960]],
          cols: {
            480: { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } },
            1920: { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } },
          },
          rhythm: [{ x: 0, len: 480, den: 8, dots: 0, rest: true }, { x: 480, len: 960, den: 4, dots: 0 }, { x: 1440, len: 480, den: 8, dots: 0, rest: true }, { x: 1920, len: 960, den: 4, dots: 0 }, { x: 2880, len: 960, den: 4, dots: 0, rest: true }],
        },
      ];
      ensureMultiTrack(p);
      p.tracks[0].bars = p.bars;
      const vp = validate(p);
      return Array.from(PracticeKit.encodeMidiBytes(vp, timing(vp)));
    });
    const midiTracks = parseMidiEvents(new Uint8Array(midiCheck));
    const guitarTrackEvs = midiTracks[1] || [];
    // Decode ordered per-channel RPN 0,0 sensitivity, Pitch Bend state & active note trajectories
    const rpnMsb = new Map(), rpnLsb = new Map(), pbRange = new Map(), chPbSemis = new Map();
    const activeNotes = new Map(); // `${ch}:${note}` -> { ch, note, startTick, samples: [[tick, effPitch]] }
    const finishedNotes = [];
    for (const ev of guitarTrackEvs) {
      if (ev.type === 0xb0) {
        if (ev.d1 === 101) rpnMsb.set(ev.ch, ev.d2);
        else if (ev.d1 === 100) rpnLsb.set(ev.ch, ev.d2);
        else if (ev.d1 === 6 && rpnMsb.get(ev.ch) === 0 && rpnLsb.get(ev.ch) === 0) pbRange.set(ev.ch, ev.d2);
      } else if (ev.type === 0xe0) {
        const v14 = ev.d1 | (ev.d2 << 7);
        const rng = pbRange.get(ev.ch) || 2;
        const semis = ((v14 - 8192) / 8191) * rng;
        chPbSemis.set(ev.ch, semis);
        for (const st of activeNotes.values()) {
          if (st.ch === ev.ch) st.samples.push([ev.tick, st.note + semis]);
        }
      } else if (ev.type === 0x90 && ev.d2 > 0) {
        const semis = chPbSemis.get(ev.ch) || 0;
        const rec = { ch: ev.ch, note: ev.d1, startTick: ev.tick, samples: [[ev.tick, ev.d1 + semis]] };
        activeNotes.set(`${ev.ch}:${ev.d1}`, rec);
      } else if (ev.type === 0x80 || (ev.type === 0x90 && ev.d2 === 0)) {
        const key = `${ev.ch}:${ev.d1}`;
        const rec = activeNotes.get(key);
        if (rec) {
          rec.endTick = ev.tick;
          finishedNotes.push(rec);
          activeNotes.delete(key);
        }
      }
    }
    const nonBendTreble = finishedNotes.find(n => n.note === 64 && n.startTick === 0);
    const bendBassBar1 = finishedNotes.find(n => n.note === 40 && n.startTick === 0);
    const midRampBass = finishedNotes.find(n => n.startTick === (3840 + 480) / 2);
    const settledBassBar2 = finishedNotes.find(n => n.startTick === (3840 + 1920) / 2);
    const tremNotes = finishedNotes.filter(n => n.note === 62 && n.startTick >= 1920 / 2 && n.startTick < 2400 / 2);
    assert(nonBendTreble && bendBassBar1, 'Bar 1 treble E4 (64) and bass E2 (40) must both exist');
    assert.notEqual(nonBendTreble.ch, bendBassBar1.ch, 'Bending string 5 must be isolated on a separate MIDI channel from non-bending string 0 (P1-16)');
    assert(nonBendTreble.samples.every(([, p]) => Math.abs(p - 64) < 0.01), 'Non-bending string 0 must stay flat at 64.00 with zero pitch-bend bleed');
    assert((pbRange.get(bendBassBar1.ch) || 2) >= 4, 'Bending channel must configure RPN 0,0 sensitivity >= 4');
    const b1Min = Math.min(...bendBassBar1.samples.map(([, p]) => p));
    const b1End = bendBassBar1.samples.at(-1)[1];
    assert(Math.abs(bendBassBar1.samples[0][1] - 40) < 0.05, 'Bar 1 bass must attack at E2 (40.0)');
    assert(Math.abs(b1Min - 36) < 0.08, `Bar 1 bass must descend to C2 (36.0), got ${b1Min}`);
    assert(Math.abs(b1End - 38) < 0.08, `Bar 1 consecutive ramp must return to D2 (38.0), got ${b1End}`);
    assert(midRampBass && Math.abs(midRampBass.samples[0][1] - 37) < 0.08 && Math.abs(midRampBass.samples.at(-1)[1] - 36) < 0.08, `Bar 2 mid-ramp attack must glide 37.0 -> 36.0, got ${JSON.stringify(midRampBass?.samples)}`);
    assert(settledBassBar2 && Math.abs(settledBassBar2.samples[0][1] - 36) < 0.05, 'Bar 2 settled note must sound C2 (36.0)');
    assert.equal(tremNotes.length, 4, `Tremolo truncated by next note at 480 ticks must emit exactly 4 MIDI sub-strokes (got ${tremNotes.length})`);
    console.log(`  PASS  MIDI per-channel pitch decoder verified (ch ${bendBassBar1.ch} isolated from ch ${nonBendTreble.ch}, RPN>=4, consecutive ramps 40->36->38, mid-ramp 37->36, 4 bounded tremolo hits)`);

    // 2c. R2-P1-12, R2-P1-13, R2-P1-14, R2-P1-15 MIDI edge cases (rest/dead tremolo cutoff, harmonic tremolo across peg, 14-st bend + <=2-st explicit RPN, 3-track 18-bender no ch-0 corruption)
    const midiR2 = await page.evaluate(() => {
      const decodeTrack = (bytes, trIdx = 1) => {
        const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        let pos = 14, idx = 0;
        while (pos + 8 <= u8.length) {
          const tag = String.fromCharCode(u8[pos], u8[pos + 1], u8[pos + 2], u8[pos + 3]);
          const len = dv.getUint32(pos + 4);
          pos += 8;
          const end = Math.min(u8.length, pos + len);
          if (tag === 'MTrk') {
            if (idx === trIdx) {
              const evs = []; let p = pos, tick = 0, run = 0;
              while (p < end) {
                let d = 0, b; do { b = u8[p++]; d = (d << 7) | (b & 0x7f); } while (b & 0x80);
                tick += d; let st = u8[p]; if (st & 0x80) { run = st; p++; } else st = run;
                if (st === 0xff) { p++; let ml = 0; do { b = u8[p++]; ml = (ml << 7) | (b & 0x7f); } while (b & 0x80); p += ml; }
                else if (st === 0xf0 || st === 0xf7) { let sl = 0; do { b = u8[p++]; sl = (sl << 7) | (b & 0x7f); } while (b & 0x80); p += sl; }
                else { const type = st & 0xf0, ch = st & 0x0f, d1 = u8[p++], d2 = (type === 0xc0 || type === 0xd0) ? 0 : u8[p++]; evs.push({ tick, type, ch, d1, d2 }); }
              }
              return evs;
            }
            idx++;
          }
          pos = end;
        }
        return [];
      };

      // R2-P1-12a: rhythm rest at 480 cuts 1920-tick 32nd tremolo to 4 strokes
      const pRest = blank('MRest', 100);
      pRest.bars[0].cols = { 0: { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 1920, tremolo: 3 } } } };
      pRest.bars[0].rhythm = [{ x: 0, len: 480, den: 8, dots: 0 }, { x: 480, len: 480, den: 8, dots: 0, rest: true }, { x: 960, len: 2880, den: 2, dots: 1, rest: true }];
      ensureMultiTrack(pRest); pRest.tracks[0].bars = pRest.bars;
      const restOns = decodeTrack(PracticeKit.encodeMidiBytes(validate(pRest), timing(pRest))).filter(e => e.type === 0x90 && e.d2 > 0).length;

      // R2-P1-12b: same-string dead note at 480 cuts 1920-tick 32nd tremolo to 4 strokes
      const pDead = blank('MDead', 100);
      pDead.bars[0].cols = {
        0: { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 1920, tremolo: 3 } } },
        480: { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 480, dead: true } } },
      };
      ensureMultiTrack(pDead); pDead.tracks[0].bars = pDead.bars;
      const deadOns = decodeTrack(PracticeKit.encodeMidiBytes(validate(pDead), timing(pDead))).filter(e => e.type === 0x90 && e.d2 > 0).length;

      // R2-P1-13: harmonic tremolo crossing peg start at 480 stays <= 52 (never jumps to 54)
      const pHT = blank('MHTrem', 100);
      pHT.bars[0].tuningChanges = [[480, 5, 38, 480]];
      pHT.bars[0].cols = { 0: { mode: 'pick', v: 80, f: [null, null, null, null, null, 12], fx: { 5: { len: 960, harmonicType: 1, touch: 12, pitch: 52, tremolo: 3 } } } };
      ensureMultiTrack(pHT); pHT.tracks[0].bars = pHT.bars;
      const htEvs = decodeTrack(PracticeKit.encodeMidiBytes(validate(pHT), timing(pHT)));
      const htMaxPitch = Math.max(...htEvs.filter(e => e.type === 0x90 && e.d2 > 0).map(e => e.d1));
      const htHasRpn2 = htEvs.some(e => e.type === 0xb0 && e.d1 === 6 && e.d2 === 2);

      // R2-P1-15: 14-semitone drop (40 -> 26) sets RPN 0,0 = 14 and reaches ~26.0
      const pWide = blank('MWide', 100);
      pWide.bars[0].tuningChanges = [[480, 5, 26, 960]];
      pWide.bars[0].cols = { 0: { mode: 'pick', v: 84, f: [null, null, null, null, null, 0], fx: { 5: { len: 1920 } } } };
      ensureMultiTrack(pWide); pWide.tracks[0].bars = pWide.bars;
      const wideEvs = decodeTrack(PracticeKit.encodeMidiBytes(validate(pWide), timing(pWide)));
      const wideRpn = wideEvs.find(e => e.type === 0xb0 && e.d1 === 6)?.d2 || 0;
      const wideMinPb = Math.min(...wideEvs.filter(e => e.type === 0xe0).map(e => ((e.d1 | (e.d2 << 7)) - 8192) / 8191 * wideRpn));

      // R2-P1-14: 3 tracks x 6 simultaneous bending strings emits MIDI_CHANNEL_LIMIT warning & does NOT silently wrap to ch 0
      const p18 = blank('M18', 100);
      ensureMultiTrack(p18);
      addTrack(p18, 'guitar', { name: 'G2', select: false });
      addTrack(p18, 'guitar', { name: 'G3', select: false });
      for (let ti = 0; ti < 3; ti++) {
        p18.tracks[ti].bars[0].cols = { 0: { mode: 'pick', v: 80, f: [0, 0, 0, 0, 0, 0], fx: { 0: { len: 1920 }, 1: { len: 1920 }, 2: { len: 1920 }, 3: { len: 1920 }, 4: { len: 1920 }, 5: { len: 1920 } } } };
        p18.tracks[ti].bars[0].tuningChanges = [0, 1, 2, 3, 4, 5].map(s => [480, s, std[s] - 2, 960]);
      }
      selectTrack(p18, 0);
      const b18 = PracticeKit.encodeMidiBytes(validate(p18), timing(p18));
      const tr3Chs = [...new Set(decodeTrack(b18, 3).filter(e => e.type === 0x90 && e.d2 > 0).map(e => e.ch))];
      const warnings18 = (PracticeKit.encodeMidiBytes.lastWarnings || []).map(w => w.code);

      // R3-P1-02: Non-overlapping multi-track channel reuse with differing bend ranges (2 vs 12) & vol/pan
      const pReuse = blank('MidiReuseR3', 100);
      pReuse.bars = [bar(4, 4)];
      ensureMultiTrack(pReuse);
      addTrack(pReuse, 'guitar', { name: 'G2', select: false });
      addTrack(pReuse, 'guitar', { name: 'G3', select: false });
      pReuse.tracks[0].volume = 90; pReuse.tracks[0].pan = -50;
      pReuse.tracks[1].volume = 85; pReuse.tracks[1].pan = 0;
      pReuse.tracks[2].volume = 50; pReuse.tracks[2].pan = 50;
      for (const ti of [0, 1]) {
        pReuse.tracks[ti].bars[0].cols = { 0: { mode: 'pick', v: 80, f: [0, 0, 0, 0, 0, 0], fx: { 0: { len: 1440 }, 1: { len: 1440 }, 2: { len: 1440 }, 3: { len: 1440 }, 4: { len: 1440 }, 5: { len: 1440 } } } };
        pReuse.tracks[ti].bars[0].tuningChanges = [0, 1, 2, 3, 4, 5].map(s => [480, s, std[s] - 2, 960]);
      }
      pReuse.tracks[2].bars[0].cols = { 1920: { mode: 'pick', v: 80, f: [0, 0, 0, 0, 0, 0], fx: { 0: { len: 1440 }, 1: { len: 1440 }, 2: { len: 1440 }, 3: { len: 1440 }, 4: { len: 1440 }, 5: { len: 1440 } } } };
      pReuse.tracks[2].bars[0].tuningChanges = [0, 1, 2, 3, 4, 5].map(s => [2400, s, std[s] - 12, 960]);
      selectTrack(pReuse, 0);
      const bReuse = PracticeKit.encodeMidiBytes(validate(pReuse), timing(pReuse));
      const reuseWarnings = (PracticeKit.encodeMidiBytes.lastWarnings || []).map(w => w.code);
      const mergedReuse = [...decodeTrack(bReuse, 1), ...decodeTrack(bReuse, 2), ...decodeTrack(bReuse, 3)]
        .sort((a, z) => a.tick - z.tick);
      const ch0Rpn = [];
      let rM0 = -1, rL0 = -1;
      for (const ev of mergedReuse) {
        if (ev.ch !== 0 || ev.type !== 0xb0) continue;
        if (ev.d1 === 101) rM0 = ev.d2;
        else if (ev.d1 === 100) rL0 = ev.d2;
        else if (ev.d1 === 6 && rM0 === 0 && rL0 === 0) ch0Rpn.push({ tick: ev.tick, val: ev.d2 });
      }
      const ch0VolAt960 = mergedReuse.some(e => e.ch === 0 && e.type === 0xb0 && e.d1 === 7 && e.tick === 960 && e.d2 === Math.round(50 / 100 * 127));
      const ch0Range = ch0Rpn[0]?.val || 2;
      const ch0PbsTr1 = mergedReuse.filter(e => e.ch === 0 && e.type === 0xe0 && e.tick <= 720).map(e => (((e.d1 | (e.d2 << 7)) - 8192) / 8191) * ch0Range);
      const ch0PbsTr3 = mergedReuse.filter(e => e.ch === 0 && e.type === 0xe0 && e.tick >= 960).map(e => (((e.d1 | (e.d2 << 7)) - 8192) / 8191) * ch0Range);

      // R3-P1-07 (MIDI): 960-tick 8th-note tremolo with rest at 480 must end at MIDI tick 240
      const pMidiCut = blank('MidiTremCut', 100);
      pMidiCut.bars = [{
        n: 4, d: 4, len: 3840, name: '', tempo: [],
        cols: { 0: { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, tremolo: 1 } } } },
        rhythm: [{ x: 0, len: 480, den: 8, dots: 0 }, { x: 480, len: 480, den: 8, dots: 0, rest: true }],
      }];
      ensureMultiTrack(pMidiCut); pMidiCut.tracks[0].bars = pMidiCut.bars;
      const evsMidiCut = decodeTrack(PracticeKit.encodeMidiBytes(validate(pMidiCut), timing(pMidiCut)), 1);
      const tremCutOffTick = evsMidiCut.find(e => e.type === 0x80 || (e.type === 0x90 && e.d2 === 0))?.tick;

      // R3-P1-12: 16 simultaneous non-bending guitar tracks must report MIDI_CHANNEL_LIMIT
      const p16 = blank('Midi16NonBend', 100);
      p16.bars = [bar(4, 4)];
      ensureMultiTrack(p16);
      for (let ti = 1; ti < 16; ti++) addTrack(p16, 'guitar', { name: `G${ti + 1}`, select: false });
      for (let ti = 0; ti < 16; ti++) {
        p16.tracks[ti].bars[0].cols = { 0: { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } } };
      }
      selectTrack(p16, 0);
      PracticeKit.encodeMidiBytes(validate(p16), timing(p16));
      const warnings16 = (PracticeKit.encodeMidiBytes.lastWarnings || []).map(w => w.code);

      // R4-P1-08: Back-to-back reverse-order track handoff on reused channel 0 must NOT clobber onset PB at tick 720
      const pRev = blank('MidiReverseHandoff', 100);
      pRev.bars = [bar(4, 4)];
      ensureMultiTrack(pRev);
      addTrack(pRev, 'guitar', { name: 'G2', select: false });
      addTrack(pRev, 'guitar', { name: 'G3', select: false });
      // Track 3 plays FIRST (0..1440, -12 st); Tracks 1 & 2 play SECOND (1440..2880, ramp already at -0.5 st!)
      pRev.tracks[2].bars[0].cols = { 0: { mode: 'pick', v: 80, f: [0, 0, 0, 0, 0, 0], fx: { 0: { len: 1440 }, 1: { len: 1440 }, 2: { len: 1440 }, 3: { len: 1440 }, 4: { len: 1440 }, 5: { len: 1440 } } } };
      pRev.tracks[2].bars[0].tuningChanges = [0, 1, 2, 3, 4, 5].map(s => [480, s, std[s] - 12, 960]);
      for (const ti of [0, 1]) {
        pRev.tracks[ti].bars[0].cols = { 1440: { mode: 'pick', v: 80, f: [0, 0, 0, 0, 0, 0], fx: { 0: { len: 1440 }, 1: { len: 1440 }, 2: { len: 1440 }, 3: { len: 1440 }, 4: { len: 1440 }, 5: { len: 1440 } } } };
        pRev.tracks[ti].bars[0].tuningChanges = [0, 1, 2, 3, 4, 5].map(s => [960, s, std[s] - 2, 1920]);
      }
      selectTrack(pRev, 0);
      const bRev = PracticeKit.encodeMidiBytes(validate(pRev), timing(pRev));
      const mergedRev = [...decodeTrack(bRev, 1), ...decodeTrack(bRev, 2), ...decodeTrack(bRev, 3)]
        .sort((a, z) => a.tick - z.tick);
      const revCh0At720 = mergedRev.filter(e => e.ch === 0 && e.tick === 720);
      const revLastPbAt720 = revCh0At720.filter(e => e.type === 0xe0).at(-1);
      const revPbSemiAt720 = revLastPbAt720 ? (((revLastPbAt720.d1 | (revLastPbAt720.d2 << 7)) - 8192) / 8191) * 12 : 0;

      // R4-P1-09: Idle previously-bending ch0 (0..960) MUST be reused by Track 16 (1920..2400) with 0 conflicts
      const pIdleBend = blank('MidiIdleBendReuse', 100);
      pIdleBend.bars = [bar(4, 4)];
      ensureMultiTrack(pIdleBend);
      for (let ti = 1; ti < 16; ti++) addTrack(pIdleBend, 'guitar', { name: `G${ti + 1}`, select: false });
      pIdleBend.tracks[0].bars[0].cols = { 0: { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } } };
      pIdleBend.tracks[0].bars[0].tuningChanges = [[0, 0, std[0] - 2, 960]];
      for (let ti = 1; ti < 15; ti++) {
        pIdleBend.tracks[ti].bars[0].cols = { 0: { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { 0: { len: 3840 } } } };
      }
      pIdleBend.tracks[15].bars[0].cols = { 1920: { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { 0: { len: 480 } } } };
      selectTrack(pIdleBend, 0);
      const bIdleBend = PracticeKit.encodeMidiBytes(validate(pIdleBend), timing(pIdleBend));
      const idleBendWarns = (PracticeKit.encodeMidiBytes.lastWarnings || []).map(w => w.code);
      const idleBendTr16Ch = decodeTrack(bIdleBend, 16).find(e => e.type === 0x90 && e.d2 > 0)?.ch;

      // R4-P2-07 (MIDI): 15-tick silent rest cuts tremolo MIDI note-off to tick 8 (not 15)
      const pMidi15 = blank('MidiRest15', 100);
      pMidi15.bars = [{
        n: 4, d: 4, len: 3840, name: '', tempo: [],
        cols: { 0: { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, tremolo: 1 } } } },
        rhythm: [{ x: 0, len: 15, den: 256, dots: 0 }, { x: 15, len: 465, den: 8, dots: 0, rest: true }],
      }];
      ensureMultiTrack(pMidi15); pMidi15.tracks[0].bars = pMidi15.bars;
      const midi15OffTick = decodeTrack(PracticeKit.encodeMidiBytes(validate(pMidi15), timing(pMidi15)), 1)
        .find(e => e.type === 0x80 || (e.type === 0x90 && e.d2 === 0))?.tick;

      // R4-P2-02: exportMidi exposes lastWarnings cleanly
      PracticeKit.exportMidi(validate(p16), timing(p16));
      const exportMidiWarns16 = (PracticeKit.exportMidi.lastWarnings || []).map(w => w.code);

      return {
        restOns, deadOns, htMaxPitch, htHasRpn2, wideRpn, wideMinPb, tr3Chs, warnings18,
        reuseWarnings, ch0Rpn, ch0VolAt960, ch0MinTr1: Math.min(...ch0PbsTr1), ch0MinTr3: Math.min(...ch0PbsTr3),
        tremCutOffTick, warnings16,
        revPbSemiAt720, idleBendWarns, idleBendTr16Ch, midi15OffTick, exportMidiWarns16,
      };
    });
    assert.equal(midiR2.restOns, 4, `MIDI rhythm rest must cut tremolo to 4 strokes (got ${midiR2.restOns})`);
    assert.equal(midiR2.deadOns, 4, `MIDI same-string dead note must cut tremolo to 4 strokes (got ${midiR2.deadOns})`);
    assert(midiR2.htMaxPitch <= 52, `MIDI harmonic tremolo across peg ramp must not jump above 52 (got ${midiR2.htMaxPitch})`);
    assert.equal(midiR2.htHasRpn2, true, 'MIDI <=2-semitone bending channel must explicitly initialize RPN 0,0 = 2 (R2-P1-15)');
    assert.equal(midiR2.wideRpn, 14, `MIDI 14-semitone drop must emit RPN 0,0 = 14 (got ${midiR2.wideRpn})`);
    assert(Math.abs(40 + midiR2.wideMinPb - 26) < 0.1, `MIDI 40->26 drop must decode to ~26.0, got ${40 + midiR2.wideMinPb}`);
    assert(!midiR2.tr3Chs.includes(0), `Track 3 exceeding 15 channels must NOT silently wrap to Track 1 channel 0 (got ${midiR2.tr3Chs})`);
    assert(midiR2.warnings18.includes('MIDI_CHANNEL_LIMIT'), 'Exceeding 15 melodic channels must report MIDI_CHANNEL_LIMIT warning');
    assert.equal(midiR2.reuseWarnings.length, 0, `Non-overlapping 3-track reuse must emit 0 warnings (got ${midiR2.reuseWarnings})`);
    assert.equal(midiR2.ch0Rpn.length, 1, `Reused channel 0 must emit exactly ONE RPN sensitivity (got ${JSON.stringify(midiR2.ch0Rpn)}, R3-P1-02)`);
    assert.equal(midiR2.ch0Rpn[0].val, 12, 'Reused channel 0 global RPN sensitivity must be max(2, 12) = 12 (R3-P1-02)');
    assert(Math.abs(midiR2.ch0MinTr1 - (-2)) < 0.1, `Track 1 bend on reused ch0 must decode to -2.0 st, got ${midiR2.ch0MinTr1}`);
    assert(Math.abs(midiR2.ch0MinTr3 - (-12)) < 0.1, `Track 3 bend on reused ch0 must decode to -12.0 st, got ${midiR2.ch0MinTr3}`);
    assert.equal(midiR2.ch0VolAt960, true, 'Reused channel 0 must update CC7 volume at Track 3 ownership boundary tick 960 (R3-P1-02)');
    assert.equal(midiR2.tremCutOffTick, 240, `Single-stroke tremolo cut by rest at 480 must emit MIDI note-off at 240 (got ${midiR2.tremCutOffTick}, R3-P1-07)`);
    assert(midiR2.warnings16.includes('MIDI_CHANNEL_LIMIT'), '16 simultaneous non-bending tracks must report MIDI_CHANNEL_LIMIT (R3-P1-12)');
    assert(Math.abs(midiR2.revPbSemiAt720 - (-0.5)) < 0.05, `Reverse-order back-to-back handoff at tick 720 must keep onset PB=-0.5 st, got ${midiR2.revPbSemiAt720} (R4-P1-08)`);
    assert.equal(midiR2.idleBendWarns.length, 0, `Idle bending ch0 must be reused by Track 16 with 0 warnings (got ${midiR2.idleBendWarns}, R4-P1-09)`);
    assert.equal(midiR2.idleBendTr16Ch, 0, `Track 16 must reuse idle bending ch0 (got ${midiR2.idleBendTr16Ch}, R4-P1-09)`);
    assert.equal(midiR2.midi15OffTick, 8, `15-tick silent rest must emit MIDI note-off at tick 8 (got ${midiR2.midi15OffTick}, R4-P2-07)`);
    assert(midiR2.exportMidiWarns16.includes('MIDI_CHANNEL_LIMIT'), 'exportMidi.lastWarnings must expose MIDI_CHANNEL_LIMIT (R4-P2-02)');
    console.log('  PASS  R2/R3/R4 MIDI edge cases verified (reverse handoff, idle bend reuse, 15-tick rest, warning exposure)');

    // 3. Real Browser UI, Modals, Virtual Fretboard, Dual-Voice Tremolo Engraving, Overflow & i18n
    console.log('[3/4] Browser UI (Shift-cycle A.H./T.H./Ras., Tamb, Trem, Peg Detune modal, Fretboard & SVG)');
    const uiRes = await page.evaluate(() => {
      const deskOv1360 = document.documentElement.scrollWidth - window.innerWidth;
      window.GTPEditor.setGroupFolded('righthand', false);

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
      const pegEl = document.querySelector('[data-gtp-act="bar:detune"]');
      const tambEl = document.querySelector('[data-gtp-act="tambora"]');
      const enPegLabel = pegEl?.getAttribute('aria-label') || pegEl?.title || pegEl?.textContent || '';
      const enTambLabel = tambEl?.getAttribute('aria-label') || tambEl?.title || tambEl?.textContent || '';
      window.GenmuI18n?.setLang('zh');

      // 3k. UI regressions: P1-1 (transpose +7 A.H. & shiftString under Drop-D), P1-2/P1-5 (Shift-click T.H. beforeTH restore & Tambora/Tremolo conflict),
      // P1-7 (clearRoll stripping 小轮扫5), P1-13 (spliceColumn shifting tuningChanges), P1-14 (#detail Drop-D readout), P2-2 (peg modal ramp reload + NH revert on delete)
      // P1-14: #detail readout on Bar 2 Drop-D open 6th string
      pos.i = 1; pos.x = 0; pos.s = 5; redraw();
      const detailDropD = document.getElementById('detail')?.textContent || '';

      // P1-1a: transposeSelection(+2) on +7 A.H. preserves +7 node offset
      pos.i = 0; pos.x = 0; pos.s = 0;
      GTPEditor.setSelection(null, null);
      GTPEditor.transposeSelection(null, 2);
      const transAh = { f: b0.cols[0].f[0], touch: b0.cols[0].fx[0]?.touch, pitch: b0.cols[0].fx[0]?.pitch };

      // P1-1b: shiftString(-1) (from string 5 fret 7 [A2=45 under D2] -> string 4 fret 0 [A2=45])
      b1.cols[1920] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 7], fx: { 5: { len: 960 } } };
      pos.i = 1; pos.x = 1920; pos.s = 5; redraw();
      GTPEditor.shiftString(null, -1);
      const shiftedToStr4Fret = b1.cols[1920].f[4];

      // P1-2 & P1-5: Shift-click T.H. on existing +7 A.H. -> normal-click off restores +7 A.H.; T.H. -> Tambora clears tapH & restores; Tambora -> Tremolo clears tambora
      b1.cols[2880] = { mode: 'pick', v: 82, f: [3, null, null, null, null, null], fx: { 0: { len: 960, harmonicType: 2, touch: 10, pitch: 64 + 3 + 19 } } };
      pos.i = 1; pos.x = 2880; pos.s = 0; redraw();
      const thBtn = document.querySelector('[data-gtp-act="th"]');
      thBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // Shift-click T.H. on +7 A.H. -> starts +12 T.H. (pitch=79, saves beforeTH)
      const thShiftPitch = b1.cols[2880].fx[0]?.pitch;
      thBtn.click(); // normal click off -> restores original +7 A.H. (touch=10, !tapH)
      const thNormalOffTouch = b1.cols[2880].fx[0]?.touch;
      const thNormalOffTapH = !b1.cols[2880].fx[0]?.tapH;
      thBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // back on T.H. (+12)
      document.querySelector('[data-gtp-act="tambora"]').click(); // clears tapH & restores original +7 A.H. (touch=10)
      const tambRestoreTouch = b1.cols[2880].fx[0]?.touch;
      const tambClearedTapH = !b1.cols[2880].fx[0]?.tapH;
      document.querySelector('[data-gtp-act="tremolo"]').click(); // clears tambora
      const tremClearedTamb = !b1.cols[2880].tambora;

      // P1-7: clearRoll strips 小轮扫5
      pos.i = 0; pos.x = 2880;
      b0.annotations = { ...(b0.annotations || {}), 2880: '小轮扫5' };
      clearRoll(b0.cols[2880]);
      const rollClearedText = b0.annotations?.[2880] || '';

      // P1-13: spliceColumn shifts tuningChanges
      const bSpliceTest = bar(4, 4);
      bSpliceTest.tuningChanges = [[960, 5, 38, 480]];
      bSpliceTest.cols[960] = { mode: 'pick', v: 80, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } };
      p.bars.push(bSpliceTest);
      const spIdx = p.bars.length - 1;
      pos.i = spIdx; pos.x = 0; pos.s = 5;
      spliceColumn(0, 480, null);
      const splicedPegTick = p.bars[spIdx].tuningChanges?.[0]?.[0];
      p.bars.pop();

      // P2-2: Peg modal string-switch reloads rampTicks & delete reconciles NH pitch
      b1.cols[960] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 12], fx: { 5: { len: 960, harmonicType: 1, touch: 12, pitch: 50 } } };
      b1.tuningChanges = [[0, 5, 38, 960], [0, 4, 43, 0]];
      pos.i = 1; pos.x = 0; pos.s = 5; redraw();
      document.querySelector('[data-gtp-act="bar:detune"]').click();
      document.querySelector('#gtpPegDetuneModal [data-peg-s="4"]')?.click(); // switch to string 5 (ramp 0)
      const rampStr5 = document.getElementById('gtpPegRampInput')?.value;
      document.querySelector('#gtpPegDetuneModal [data-peg-s="5"]')?.click(); // switch back to string 6 (ramp 960)
      const rampStr6 = document.getElementById('gtpPegRampInput')?.value;
      // Delete string 6 Drop-D entry via delete button inside modal
      document.querySelector('#gtpPegDetuneModal [data-peg-del="1:0:5"]')?.click();
      document.querySelector('.dlgClose, #cancel')?.click();
      document.getElementById('gtpPegDetuneModal')?.remove();
      const nhPitchAfterPegDel = b1.cols[960].fx[5]?.pitch;

      // P2-4 & R2-P2-03 & R2-P2-08: Real ScoreCanvas.setView({ showStaff: true }) proof on ramp-start cross-bar tie
      let staffTieHeadCount = 0;
      let staffTieYMatch = false;
      {
        const bTie1 = bar(4, 4), bTie2 = bar(4, 4);
        bTie1.tuningChanges = [[2880, 5, 38, 1920]]; // ramp starting RIGHT at tie onset -> both initial & tie continuation must use onset E2!
        bTie1.cols[2880] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 0], fx: { 5: { len: 1920 } } };
        bTie1.rhythm = [{ x: 0, len: 2880, den: 2, dots: 1, rest: true }, { x: 2880, len: 960, den: 4, dots: 0 }];
        bTie2.rhythm = [{ x: 0, len: 960, den: 4, dots: 0, tie: true }, { x: 960, len: 2880, den: 2, dots: 1, rest: true }];
        const savedBars = p.bars;
        p.bars = [bTie1, bTie2];
        p.tracks[p.activeTrack].bars = p.bars;
        const prevStaff = ScoreCanvas.getView().showStaff;
        ScoreCanvas.setView({ showStaff: true });
        redraw();
        const heads = Array.from(document.querySelectorAll('#scoreViewport .scStaffNoteHead'));
        staffTieHeadCount = heads.length;
        if (heads.length >= 2) {
          const y1 = parseFloat(heads[0].getAttribute('cy') || heads[0].getAttribute('y') || '0');
          const y2 = parseFloat(heads[1].getAttribute('cy') || heads[1].getAttribute('y') || '0');
          staffTieYMatch = Number.isFinite(y1) && Number.isFinite(y2) && Math.abs(y1 - y2) < 0.5;
        }
        ScoreCanvas.setView({ showStaff: prevStaff });
        p.bars = savedBars;
        p.tracks[p.activeTrack].bars = savedBars;
        redraw();
      }

      // R2-P1-10 (AI open-string T.H. turned off via editor restores fret 0), R2-P1-11 (fret 32 A.H./T.H. refused), R2-P2-01 (shiftString at ramp start)
      delete b1.tuningChanges;
      const bR2Ui = bar(4, 4);
      bR2Ui.tuningChanges = [[0, 5, 38, 960]];
      bR2Ui.cols[0] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 7], fx: { 5: { len: 960 } } };
      bR2Ui.cols[960] = { mode: 'pick', v: 82, tapH: true, f: [null, null, null, null, null, 7], fx: { 5: { len: 960, tapH: true, harmonicType: 1, touch: 7, pitch: 57, beforeTH: { kind: 'open', fret: 0 } } } };
      bR2Ui.cols[1920] = { mode: 'pick', v: 82, f: [32, null, null, null, null, null], fx: { 0: { len: 960 } } };
      p.bars.push(bR2Ui);
      syncActiveTrack(p);
      const r2Idx = p.bars.length - 1;
      pos.i = r2Idx; pos.x = 0; pos.s = 5; redraw();
      GTPEditor.shiftString(null, -1); // At ramp start (onset=40, fret 7 => 47), must land on string 4 fret 2 (45+2=47), NOT fret 0!
      const rampShiftFret = p.bars[r2Idx].cols[0].f[4];
      pos.i = r2Idx; pos.x = 960; pos.s = 5; redraw();
      document.querySelector('[data-gtp-act="th"]').click(); // turn off AI open-string T.H. -> must restore fret 0!
      const openThRestoredFret = p.bars[r2Idx].cols[960].f[5];
      pos.i = r2Idx; pos.x = 1920; pos.s = 0; redraw();
      document.querySelector('[data-gtp-act="ah"]').click(); // fret 32 -> must be refused (no harmonicType=2)
      const highFretAhBlocked = p.bars[r2Idx].cols[1920].fx[0]?.harmonicType == null;
      p.bars.pop();
      syncActiveTrack(p);

      // R3-P1-04: NH shiftString & transposeSelection preserve sounding pitch or reject atomically
      const bNhMv = bar(4, 4);
      bNhMv.cols[0] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 12], fx: { 5: { len: 960, harmonicType: 1, touch: 12, pitch: 52 } } };
      bNhMv.cols[960] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 5], fx: { 5: { len: 960, harmonicType: 1, touch: 5, pitch: 64 } } };
      p.bars.push(bNhMv);
      const nhMvIdx = p.bars.length - 1;
      pos.i = nhMvIdx; pos.x = 0; pos.s = 5; GTPEditor.setSelection(null, null); redraw();
      const nhShiftBadOk = GTPEditor.shiftString(null, -1); // E3(52) has no NH on string 5 -> must reject
      const nhShiftBadState = { f5: bNhMv.cols[0].f[5], f4: bNhMv.cols[0].f[4], pitch: bNhMv.cols[0].fx[5]?.pitch };
      const nhTransBadOk = GTPEditor.transposeSelection(null, -5); // 47 has no NH on string 6 -> must reject
      const nhTransGoodOk = GTPEditor.transposeSelection(null, 7); // 52+7=59 -> NH 7 on string 6!
      const nhTransGoodState = { f5: bNhMv.cols[0].f[5], touch: bNhMv.cols[0].fx[5]?.touch, pitch: bNhMv.cols[0].fx[5]?.pitch };
      pos.i = nhMvIdx; pos.x = 960; pos.s = 5; redraw();
      const nhShiftGoodOk = GTPEditor.shiftString(null, -1); // E4(64) NH5 on str 6 -> NH7 on str 5!
      const nhShiftGoodState = { f4: bNhMv.cols[960].f[4], touch: bNhMv.cols[960].fx[4]?.touch, pitch: bNhMv.cols[960].fx[4]?.pitch };
      // R4-P1-02: GP7-imported open-string T.H. (harmonicType=4, beforeTH.fret=0) treated as open-node harmonic in shiftString & transposeSelection
      bNhMv.cols[1920] = { mode: 'pick', v: 82, tapH: true, f: [null, null, null, null, null, 12], fx: { 5: { len: 960, tapH: true, harmonicType: 4, touch: 12, pitch: 52, beforeTH: { kind: 'open', fret: 0 } } } };
      bNhMv.cols[2880] = { mode: 'pick', v: 82, tapH: true, f: [null, null, null, null, null, 5], fx: { 5: { len: 960, tapH: true, harmonicType: 4, touch: 5, pitch: 64, beforeTH: { kind: 'open', fret: 0 } } } };
      pos.i = nhMvIdx; pos.x = 1920; pos.s = 5; redraw();
      const ht4ShiftBadOk = GTPEditor.shiftString(null, -1); // E3(52) has no NH on str 5 -> reject!
      pos.i = nhMvIdx; pos.x = 2880; pos.s = 5; redraw();
      const ht4TransBadOk = GTPEditor.transposeSelection(null, 1); // 64+1=65 has no NH on str 6 -> reject!
      const ht4Trans7Ok = GTPEditor.transposeSelection(null, 7); // 64+7=71 -> physical node fret 3 (6th partial, NOT 52!)
      const ht4Trans7State = { f5: bNhMv.cols[2880].f[5], ht: bNhMv.cols[2880].fx[5]?.harmonicType, touch: bNhMv.cols[2880].fx[5]?.touch, pitch: bNhMv.cols[2880].fx[5]?.pitch };
      GTPEditor.transposeSelection(null, -7); // back to fret 5 (64)
      const ht4ShiftGoodOk = GTPEditor.shiftString(null, -1); // E4(64) -> str 5 NH7 (64) keeping harmonicType=4 & beforeTH!
      const ht4ShiftGoodState = {
        f4: bNhMv.cols[2880].f[4],
        ht: bNhMv.cols[2880].fx[4]?.harmonicType,
        touch: bNhMv.cols[2880].fx[4]?.touch,
        pitch: bNhMv.cols[2880].fx[4]?.pitch,
        bth: bNhMv.cols[2880].fx[4]?.beforeTH?.fret,
      };
      // R4-P1-03: Mid-ramp fractional tuning (39.5 at tick 480) rejects 50-cent shiftString atomically
      bNhMv.tuningChanges = [[0, 5, 38, 1920]];
      bNhMv.cols[480] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 5], fx: { 5: { len: 960, harmonicType: 1, touch: 5, pitch: 64 } } };
      pos.i = nhMvIdx; pos.x = 480; pos.s = 5; redraw();
      const fracShiftRejected = GTPEditor.shiftString(null, -1) === false && bNhMv.cols[480].f[5] === 5 && bNhMv.cols[480].f[4] == null;
      p.bars.pop();

      // R3-P2-02: Normal-click T.H. on fret-32 chord with roll:5 returns false and preserves roll & annotation
      const bHighTh = bar(4, 4);
      bHighTh.cols[0] = { mode: 'down', v: 82, roll: 5, rollAutoDown: true, f: [32, 32, null, null, null, null], fx: { 0: { len: 960 }, 1: { len: 960 } } };
      bHighTh.annotations = { 0: '小轮扫5' };
      p.bars.push(bHighTh);
      const hiThIdx = p.bars.length - 1;
      pos.i = hiThIdx; pos.x = 0; pos.s = 0; redraw();
      const highThNormalOk = GTPEditor.applyTechnique(null, 'th', { shiftKey: false });
      const highThRollKept = bHighTh.cols[0].roll === 5 && bHighTh.annotations[0] === '小轮扫5';

      // R3-P2-03 (editor): pick -> ras:5 -> tremolo restores mode=pick via doClearRoll
      GTPEditor.applyTechnique(null, 'tremolo', { shiftKey: false });
      const clearRollRestoredPick = bHighTh.cols[0].mode === 'pick' && !bHighTh.cols[0].rollAutoDown;
      p.bars.pop();

      // R3-P2-04: Peg modal opened mid-ramp passes exact fractional incoming (39.5) in _pegPreview
      const bPegFrac = bar(4, 4);
      bPegFrac.tuningChanges = [[0, 5, 38, 1920]]; // at tick 480 incoming = 39.5!
      bPegFrac.cols[480] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 0], fx: { 5: { len: 960 } } };
      p.bars.push(bPegFrac);
      const pfIdx = p.bars.length - 1;
      pos.i = pfIdx; pos.x = 480; pos.s = 5; redraw();
      let capturedPreviewTuning = null;
      const tmpDlgHost = document.createElement('div');
      document.body.appendChild(tmpDlgHost);
      GTPEditor.openPegDetuneDialog({
        getProject: () => p,
        getPos: () => pos,
        dialog: (title, html) => { tmpDlgHost.innerHTML = html; },
        audition: (col) => { capturedPreviewTuning = col?._pegPreview?.tuning ? [...col._pegPreview.tuning] : null; },
        change: (fn) => fn(),
        redraw: () => {},
        notify: () => {},
        selectCell: () => {},
      });
      document.getElementById('gtpPegAudition')?.click();
      tmpDlgHost.remove();
      p.bars.pop();

      // R3-P2-05 & R3-P2-07: Mixed A.H. +7 (s=0) & T.H. +5 (s=5) displays A.H. +7 (not T.H. +7) & reuses cached trackTl
      const bMixHarm = bar(4, 4);
      bMixHarm.cols[0] = {
        mode: 'pick', v: 82, tapH: true,
        f: [2, null, null, null, null, 2],
        fx: {
          0: { len: 960, harmonicType: 2, touch: 9, pitch: 64 + 2 + 19 },
          5: { len: 960, harmonicType: 2, touch: 7, pitch: 40 + 2 + 24, tapH: true },
        },
      };
      p.bars.push(bMixHarm);
      const mhIdx = p.bars.length - 1;
      pos.i = mhIdx; pos.x = 0; pos.s = 0;
      const origBuildCanvas = window.buildTuningTimeline;
      let canvasTlBuilds = 0;
      window.buildTuningTimeline = (...args) => { canvasTlBuilds++; return origBuildCanvas(...args); };
      ScoreCanvas.render(p, timing(p), { pos });
      window.buildTuningTimeline = origBuildCanvas;
      const mixHarmSvgText = document.getElementById('scoreViewport')?.textContent || '';
      const mixHarmHasAH7 = /A\.H\.\s*\+7/.test(mixHarmSvgText);
      const mixHarmHasWrongTH7 = /T\.H\.\s*\+7/.test(mixHarmSvgText);
      p.bars.pop();

      // R7-P1-01 & R7-P1-03 (editor): Shift+T.H. on shifted N.H. (+2 -> fret 9, valid, cycle off restores node 7 + shift +2; -10 under Capo 10 -> rejected & untouched)
      const bEdSh = bar(4, 4);
      bEdSh.cols[960] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 7], fx: { 5: { len: 960, harmonicType: 1, touch: 7, capoShift: 2, pitch: 61 } } };
      p.bars.push(bEdSh);
      const edShIdx = p.bars.length - 1;
      const savedCapoEd = p.capo;
      p.capo = 0; syncActiveTrack(p);
      pos.i = edShIdx; pos.x = 960; pos.s = 5; redraw();
      const edShiftPosOk = GTPEditor.applyTechnique(null, 'th', { shiftKey: true });
      const edShiftPosState = {
        f: bEdSh.cols[960].f[5],
        ht: bEdSh.cols[960].fx[5]?.harmonicType,
        pitch: bEdSh.cols[960].fx[5]?.pitch,
        capoShift: bEdSh.cols[960].fx[5]?.capoShift,
      };
      let edShiftPosValid = false;
      try { validate(clone(p)); edShiftPosValid = true; } catch (_) {}
      // Cycle Shift+T.H. through remaining nodes back to OFF -> must restore N.H. 7 with capoShift:+2 & pitch 61
      for (let step = 0; step < 6 && bEdSh.cols[960].fx[5]?.tapH; step++) {
        GTPEditor.applyTechnique(null, 'th', { shiftKey: true });
      }
      const edShiftRestored = {
        f: bEdSh.cols[960].f[5],
        ht: bEdSh.cols[960].fx[5]?.harmonicType,
        pitch: bEdSh.cols[960].fx[5]?.pitch,
        capoShift: bEdSh.cols[960].fx[5]?.capoShift,
      };
      // Negative unrepresentable shift -10 under Capo 10 header -> must return false & leave note untouched & valid
      p.capo = 10; syncActiveTrack(p);
      bEdSh.cols[960] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 7], fx: { 5: { len: 960, harmonicType: 1, touch: 7, capoShift: -10, pitch: 59 } } };
      pos.i = edShIdx; pos.x = 960; pos.s = 5; redraw();
      const edShiftNegOk = GTPEditor.applyTechnique(null, 'th', { shiftKey: true });
      const edShiftNegState = {
        f: bEdSh.cols[960].f[5],
        ht: bEdSh.cols[960].fx[5]?.harmonicType,
        pitch: bEdSh.cols[960].fx[5]?.pitch,
        capoShift: bEdSh.cols[960].fx[5]?.capoShift,
      };
      let edShiftNegValid = false;
      try { validate(clone(p)); edShiftNegValid = true; } catch (_) {}

      // R8-P1-03 (editor): Capo 7 + N.H. 7 + capoShift:-7 (folded fret === 0, baseOpen === 47):
      // 5 Shift+T.H. clicks must produce exact MIDI sequence [59, 66, 71, 66, 59], tapH true on 1..4 & false on 5,
      // restoring { f:7, ht:1, capoShift:-7, pitch:59 } and passing validate() at every step.
      p.capo = 7; syncActiveTrack(p);
      bEdSh.cols[960] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 7], fx: { 5: { len: 960, harmonicType: 1, touch: 7, capoShift: -7, pitch: 59 } } };
      pos.i = edShIdx; pos.x = 960; pos.s = 5; redraw();
      const edZeroFoldSteps = [];
      for (let step = 0; step < 5; step++) {
        const ok = GTPEditor.applyTechnique(null, 'th', { shiftKey: true });
        let valid = false;
        try { validate(clone(p)); valid = true; } catch (_) {}
        const fx = bEdSh.cols[960].fx[5];
        edZeroFoldSteps.push({
          ok,
          valid,
          f: bEdSh.cols[960].f[5],
          ht: fx?.harmonicType,
          tapH: !!fx?.tapH,
          capoShift: fx?.capoShift,
          pitch: fx?.pitch,
        });
      }

      // R9-P1-01 (editor): normal T.H. -> Shift+T.H. -> normal T.H. off on shifted N.H. (+2) restores f:7, ht:1, capoShift:2, pitch:61
      p.capo = 0; syncActiveTrack(p);
      bEdSh.cols[960] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 7], fx: { 5: { len: 960, harmonicType: 1, touch: 7, capoShift: 2, pitch: 61 } } };
      pos.i = edShIdx; pos.x = 960; pos.s = 5; redraw();
      const edR9Ok1 = GTPEditor.applyTechnique(null, 'th');
      const edR9Ok2 = GTPEditor.applyTechnique(null, 'th', { shiftKey: true });
      const edR9Ok3 = GTPEditor.applyTechnique(null, 'th');
      const edR9State = {
        ok: [edR9Ok1, edR9Ok2, edR9Ok3],
        f: bEdSh.cols[960].f[5],
        ht: bEdSh.cols[960].fx[5]?.harmonicType,
        tapH: !!bEdSh.cols[960].fx[5]?.tapH,
        capoShift: bEdSh.cols[960].fx[5]?.capoShift,
        pitch: bEdSh.cols[960].fx[5]?.pitch,
      };
      let edR9Valid = false;
      try { validate(clone(p)); edR9Valid = true; } catch (_) {}

      p.bars.pop();
      p.capo = savedCapoEd;
      syncActiveTrack(p);
      pos.i = 0; pos.x = 0; pos.s = 0; redraw();

      return {
        deskOv1360, missingActs,
        ah12, ah7, ah5, ah9, ah19,
        frettedTh, tambOn, r2, r3, r4, r5,
        trem32, bassTrem, pegModalOpen, pegSaved,
        bar1ActiveTuning, bar2ActiveTuning,
        tremSlashCount, pegBadgeCount, hasPegText, hasAh7Badge, hasTambLabel, hasRas5Label,
        tremAfterClear, tambAfterClear, enPegLabel, enTambLabel,
        detailDropD, transAh, shiftedToStr4Fret,
        thShiftPitch, thNormalOffTouch, thNormalOffTapH, tambRestoreTouch, tambClearedTapH, tremClearedTamb,
        rollClearedText, splicedPegTick, rampStr5, rampStr6, nhPitchAfterPegDel,
        staffTieHeadCount, staffTieYMatch, rampShiftFret, openThRestoredFret, highFretAhBlocked,
        nhShiftBadOk, nhShiftBadState, nhTransBadOk, nhTransGoodOk, nhTransGoodState, nhShiftGoodOk, nhShiftGoodState,
        ht4ShiftBadOk, ht4TransBadOk, ht4Trans7Ok, ht4Trans7State, ht4ShiftGoodOk, ht4ShiftGoodState, fracShiftRejected,
        highThNormalOk, highThRollKept, clearRollRestoredPick, capturedPreviewTuning,
        mixHarmHasAH7, mixHarmHasWrongTH7, canvasTlBuilds,
        edShiftPosOk, edShiftPosState, edShiftPosValid, edShiftRestored, edShiftNegOk, edShiftNegState, edShiftNegValid,
        edZeroFoldSteps, edR9State, edR9Valid,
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
    assert(/Detun/i.test(uiRes.enPegLabel), `English peg label missing: ${uiRes.enPegLabel}`);
    assert(/Tamb/i.test(uiRes.enTambLabel), `English tambora label missing: ${uiRes.enTambLabel}`);
    assert(uiRes.detailDropD.includes('D2'), `Drop-D #detail readout must show D2, got: ${uiRes.detailDropD}`);
    assert.equal(uiRes.transAh.f, 4);
    assert.equal(uiRes.transAh.touch, 11, 'transposeSelection(+2) on +7 A.H. must preserve +7 offset (touch=11)');
    assert.equal(uiRes.transAh.pitch, 64 + 4 + 19);
    assert.equal(uiRes.shiftedToStr4Fret, 0, 'shiftString(-1) on Drop-D fret 7 (A2) must map to string 4 fret 0 (A2)');
    assert.equal(uiRes.thShiftPitch, 64 + 3 + 12, 'Shift-click T.H. on +7 A.H. (fret 3) must enter +12 T.H. (pitch=79)');
    assert.equal(uiRes.thNormalOffTouch, 10, 'Normal-click T.H. off must restore original +7 A.H. (touch=10)');
    assert.equal(uiRes.thNormalOffTapH, true);
    assert.equal(uiRes.tambRestoreTouch, 10, 'Tambora over T.H. must restore original +7 A.H. (touch=10)');
    assert.equal(uiRes.tambClearedTapH, true);
    assert.equal(uiRes.tremClearedTamb, true);
    assert.equal(uiRes.rollClearedText, '', 'clearRoll must strip 小轮扫5 annotation');
    assert.equal(uiRes.splicedPegTick, 1440, 'spliceColumn insert(480) must shift tuningChanges 960->1440');
    assert.equal(uiRes.rampStr5, '0');
    assert.equal(uiRes.rampStr6, '960', 'Peg modal string switch must reload rampTicks=960');
    assert.equal(uiRes.nhPitchAfterPegDel, 52, 'Deleting Drop-D peg entry must reconcile NH12 pitch 50->52');
    assert(uiRes.staffTieHeadCount >= 2, `Standard staff tie proof must actually render >= 2 .scStaffNoteHead elements (got ${uiRes.staffTieHeadCount}, R2-P2-08)`);
    assert.equal(uiRes.staffTieYMatch, true, 'Standard staff ramp-start cross-bar tie continuation must keep identical notehead Y (R2-P2-03)');
    assert.equal(uiRes.rampShiftFret, 2, 'shiftString(-1) at ramp start (onset E2 fret 7 = 47) must map to string 4 fret 2 (R2-P2-01)');
    assert.equal(uiRes.openThRestoredFret, 0, 'Turning off AI open-string T.H. in editor must restore open fret 0 (R2-P1-10)');
    assert.equal(uiRes.highFretAhBlocked, true, 'Editor A.H. on fret 32 must be refused when no touch <= 36 exists (R2-P1-11)');
    assert.equal(uiRes.nhShiftBadOk, false, 'shiftString on E3 NH12 -> string 5 (no physical NH node) must reject atomically (R3-P1-04)');
    assert.equal(uiRes.nhShiftBadState.f5, 12);
    assert.equal(uiRes.nhShiftBadState.f4, null);
    assert.equal(uiRes.nhShiftBadState.pitch, 52);
    assert.equal(uiRes.nhTransBadOk, false, 'transposeSelection(-5) on E3 NH12 must reject atomically (R3-P1-04)');
    assert.equal(uiRes.nhTransGoodOk, true, 'transposeSelection(+7) on E3 NH12 must map to NH7 (B3=59)');
    assert.equal(uiRes.nhTransGoodState.f5, 7);
    assert.equal(uiRes.nhTransGoodState.touch, 7);
    assert.equal(uiRes.nhTransGoodState.pitch, 59);
    assert.equal(uiRes.nhShiftGoodOk, true, 'shiftString(-1) on E4 NH5 (str 6) must map to NH7 (str 5, E4=64)');
    assert.equal(uiRes.nhShiftGoodState.f4, 7);
    assert.equal(uiRes.nhShiftGoodState.touch, 7);
    assert.equal(uiRes.nhShiftGoodState.pitch, 64);
    assert.equal(uiRes.ht4ShiftBadOk, false, 'GP7 open T.H. +12 (ht=4) must reject impossible shiftString to str 5 (R4-P1-02)');
    assert.equal(uiRes.ht4TransBadOk, false, 'GP7 open T.H. +5 (ht=4) must reject impossible transposeSelection(+1) (R4-P1-02)');
    assert.equal(uiRes.ht4Trans7Ok, true, 'GP7 open T.H. +5 (64) transposeSelection(+7) must map to 6th partial node fret 3 (71, NOT 52) (R4-P1-02)');
    assert.deepEqual(uiRes.ht4Trans7State, { f5: 3, ht: 4, touch: 3, pitch: 71 });
    assert.equal(uiRes.ht4ShiftGoodOk, true, 'GP7 open T.H. +5 (E4) must shift to str 5 NH7 preserving ht=4 & beforeTH (R4-P1-02)');
    assert.deepEqual(uiRes.ht4ShiftGoodState, { f4: 7, ht: 4, touch: 7, pitch: 64, bth: 0 });
    assert.equal(uiRes.fracShiftRejected, true, 'Mid-ramp fractional tuning (39.5) must reject 50-cent shiftString atomically (R4-P1-03)');
    assert.equal(uiRes.highThNormalOk, false, 'Normal-click high-fret T.H. (fret 32) must return false (R3-P2-02)');
    assert.equal(uiRes.highThRollKept, true, 'Refused high-fret T.H. must preserve existing roll:5 and annotation (R3-P2-02)');
    assert.equal(uiRes.clearRollRestoredPick, true, 'Clearing auto-downstroke roll via tremolo must restore mode=pick (R3-P2-03)');
    assert(uiRes.capturedPreviewTuning && Math.abs(uiRes.capturedPreviewTuning[5] - 39.5) < 1e-4, `Peg modal audition mid-ramp must preserve exact 39.5 incoming tuning, got ${uiRes.capturedPreviewTuning?.[5]} (R3-P2-04)`);
    assert.equal(uiRes.mixHarmHasAH7, true, 'Mixed A.H.+7 / T.H.+5 chord must display A.H. +7 badge (R3-P2-05)');
    assert.equal(uiRes.mixHarmHasWrongTH7, false, 'Mixed A.H.+7 / T.H.+5 chord must NOT mislabel A.H.+7 as T.H.+7 (R3-P2-05)');
    assert(uiRes.canvasTlBuilds <= 3, `ScoreCanvas redraw must reuse cached trackTl instead of rebuilding per fret (got ${uiRes.canvasTlBuilds}, R3-P2-07)`);
    assert.equal(uiRes.edShiftPosOk, true, 'Editor Shift+T.H. on shifted N.H.+2 must succeed (R7-P1-01)');
    assert.deepEqual(uiRes.edShiftPosState, { f: 9, ht: 2, pitch: 61, capoShift: undefined }, 'Editor Shift+T.H. on shifted N.H.+2 must fold to fret 9, ht=2, pitch=61, no capoShift (R7-P1-01)');
    assert.equal(uiRes.edShiftPosValid, true, 'Editor Shift+T.H. result must pass validate() (R7-P1-01)');
    assert.deepEqual(uiRes.edShiftRestored, { f: 7, ht: 1, pitch: 61, capoShift: 2 }, 'Editor Shift+T.H. cycle off must restore N.H. 7 + capoShift=2 + pitch=61 (R7-P1-03)');
    assert.equal(uiRes.edShiftNegOk, false, 'Editor Shift+T.H. on unrepresentable shift -10 (dest=-3) must return false (R7-P1-01)');
    assert.deepEqual(uiRes.edShiftNegState, { f: 7, ht: 1, pitch: 59, capoShift: -10 }, 'Rejected editor Shift+T.H. must leave shifted N.H. untouched (R7-P1-01)');
    assert.equal(uiRes.edShiftNegValid, true, 'Rejected editor Shift+T.H. project must remain valid (R7-P1-01)');
    assert.deepEqual(uiRes.edZeroFoldSteps.map(s => s.ok), [true, true, true, true, true], 'R8-P1-03 all 5 Shift+T.H. clicks must succeed');
    assert.deepEqual(uiRes.edZeroFoldSteps.map(s => s.valid), [true, true, true, true, true], 'R8-P1-03 every step must pass validate()');
    assert.deepEqual(uiRes.edZeroFoldSteps.map(s => s.pitch), [59, 66, 71, 66, 59], 'R8-P1-03 5-click MIDI cycle must be [59, 66, 71, 66, 59]');
    assert.deepEqual(uiRes.edZeroFoldSteps.map(s => s.tapH), [true, true, true, true, false], 'R8-P1-03 tapH must be active on clicks 1-4 and off on click 5');
    assert.deepEqual(
      { f: uiRes.edZeroFoldSteps[4].f, ht: uiRes.edZeroFoldSteps[4].ht, capoShift: uiRes.edZeroFoldSteps[4].capoShift, pitch: uiRes.edZeroFoldSteps[4].pitch },
      { f: 7, ht: 1, capoShift: -7, pitch: 59 },
      'R8-P1-03 click 5 must restore f:7, harmonicType:1, capoShift:-7, pitch:59'
    );
    assert.deepEqual(
      uiRes.edR9State,
      { ok: [true, true, true], f: 7, ht: 1, tapH: false, capoShift: 2, pitch: 61 },
      'R9-P1-01 editor normal T.H. -> Shift+T.H. -> off must restore f:7, ht:1, capoShift:2, pitch:61'
    );
    assert.equal(uiRes.edR9Valid, true, 'R9-P1-01 editor result must pass validate()');
    console.log('  PASS  All P1 UI controls, Shift-cycles, #gtpPegDetuneModal, live fretboard, SVG engraving, R2/R3/R7/R8/R9 regressions & zero overflow verified');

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
          .filter(e => e.s < 6 && !e.fx?.dead && typeof WOOD228_QUARANTINED !== 'undefined' && WOOD228_QUARANTINED.has(e.id))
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
            pitch: e.fx?.pitch ?? null, tremolo: e.fx?.tremoloStroke != null, up: !!e.fx?.up,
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

      // P1-4: Verify Tambora stays percussive even with resonate: true!
      const pTambRes = mkBase('TamboraRes', { bars: 1, bpm: 80 });
      pTambRes.resonate = true;
      pTambRes.bars[0].cols[0] = { mode: 'pick', v: 84, tambora: true, f: [0, 0, 0, 2, 2, 0], fx: { 0: { len: 480 }, 1: { len: 480 }, 2: { len: 480 }, 3: { len: 480 }, 4: { len: 480 }, 5: { len: 480 } } };
      pTambRes.bars[0].cols[2880] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
      const rTambRes = await renderAndInspect(pTambRes, 0.2);
      const resAttack = rms(rTambRes.M, Math.floor(0.02 * 48000), Math.floor(0.14 * 48000));
      const resTail = rms(rTambRes.M, Math.floor(0.65 * 48000), Math.floor(1.10 * 48000));
      assert((resTail / Math.max(1e-6, resAttack)) < plainDecay * 0.65, 'resonate:true Tambora must still decay percussively');
    }

    // 4d. Rasgueado x4 & x5: escalating pass & string counts, 5th-pass reversed upstroke (P2-5), 0 quarantined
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
      const s5 = r5.evs.filter(e => e.s < 6).sort((a, b) => a.at - b.at);
      const n5 = s5.length;
      console.log(`  Rasgueado string events: x3=${n3}, x4=${n4}, x5=${n5}`);
      assert(n4 > n3 && n5 > n4, `Rasgueado event count must strictly increase x3(${n3}) < x4(${n4}) < x5(${n5})`);
      const finalPass = s5.slice(-6);
      assert(finalPass.every(e => e.up === true), '5th Rasgueado pass on mode=down must set fx.up=true (P2-5)');
      assert(finalPass[0].s < finalPass[finalPass.length - 1].s, `5th Rasgueado upstroke pass must sweep treble->bass (got s=${finalPass.map(e => e.s).join(',')})`);
    }

    // 4e. Tremolo 32nd: distinct re-pluck envelope peaks, tremoloStroke tag (P2-7) & 0 quarantined samples
    {
      const pTrem = mkBase('Trem32', { bars: 1, bpm: 80 });
      // Half note (1920 ticks = 1.5s at 80 BPM) with 32nd tremolo (120 ticks = 93.75ms -> 16 attacks!)
      pTrem.bars[0].cols[0] = { mode: 'pick', v: 84, f: [5, null, null, null, null, null], fx: { 0: { len: 1920, tremolo: 3 } } };
      const rTrem = await renderAndInspect(pTrem, 0.2);
      assert.deepEqual(rTrem.quarantined, [], 'Tremolo 32nd must have 0 quarantined samples');
      const tEvs = rTrem.evs.filter(e => e.s === 0);
      assert.equal(tEvs.length, 16, `Half-note 32nd tremolo must expand into 16 sub-strokes (got ${tEvs.length})`);
      assert(tEvs.every(e => e.tremolo === true), 'Every tremolo sub-stroke must carry fx.tremoloStroke');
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

      // R2-P1-03: Fretted 5th-fret note (A2=110 Hz -> G2=98 Hz) with resonate:true & firstString='six' must NOT drop to open 38 (73.4 Hz)
      const pPegRes = mkBase('PegResFret5', { bars: 1, bpm: 60 });
      pPegRes.resonate = true;
      pPegRes.firstString = 'six';
      pPegRes.tracks[0].firstString = 'six';
      pPegRes.bars[0].cols[0] = { mode: 'pick', v: 86, f: [null, null, null, null, null, 5], fx: { 5: { len: 3840 } } };
      pPegRes.bars[0].tuningChanges = [[960, 5, 38, 960]];
      const rPegRes = await renderAndInspect(pPegRes, 0.2);
      const resTailHz = estimateHz(rPegRes.M, rPegRes.sr, 2.20, 2.85, 65, 130);
      const resErrTail = centsErr(resTailHz, midiToHz(43)); // G2 = 98.0 Hz (NOT open D2 = 73.4 Hz!)
      console.log(`  Peg Resonance (six, Fret 5 A2->G2): tail=${resTailHz.toFixed(2)} Hz (${resErrTail.toFixed(1)}c vs 98.0 Hz)`);
      assert(Math.abs(resErrTail) <= 25, `Resonance peg detune on fretted note must settle near G2 (98 Hz), got ${resTailHz.toFixed(2)} Hz (R2-P1-03)`);

      // R3-P1-05: Resonance friction during +7 A.H. slide (fret 2 -> 4) under E2->D2 peg ramp preserves harmonic interval + live peg displacement
      const pResHarmSl = mkBase('PegResHarmSlide', { bars: 1, bpm: 60 });
      pResHarmSl.resonate = true;
      pResHarmSl.firstString = 'six';
      pResHarmSl.tracks[0].firstString = 'six';
      pResHarmSl.bars[0].tuningChanges = [[0, 5, 38, 1920]];
      pResHarmSl.bars[0].cols[0] = { mode: 'pick', v: 88, f: [null, null, null, null, null, 2], fx: { 5: { len: 960, harmonicType: 2, touch: 9, pitch: 40 + 2 + 19, slide: 2, slideLegato: true } } };
      pResHarmSl.bars[0].cols[960] = { mode: 'pick', v: 88, f: [null, null, null, null, null, 4], fx: { 5: { len: 1920, harmonicType: 2, touch: 11, pitch: 40 + 4 + 19, glideIn: true } } };
      const rResHarmSl = await renderAndInspect(pResHarmSl, 0.25);
      // After ramp completes at t=2.02s, fret 4 +7 A.H. on D2(38) = MIDI 61 (C#4 = 277.18 Hz; NOT fret 4 plain ~98-104 Hz!)
      const resHarmTailHz = estimateHz(rResHarmSl.M, rResHarmSl.sr, 2.15, 2.75, 220, 340);
      const resHarmErr = centsErr(resHarmTailHz, midiToHz(61));
      console.log(`  Peg Resonance (+7 AH Slide 2->4 during E2->D2): tail=${resHarmTailHz.toFixed(2)} Hz (${resHarmErr.toFixed(1)}c vs 277.18 Hz)`);
      assert(Math.abs(resHarmErr) <= 20, `Resonance harmonic slide under peg ramp must settle near C#4 (277.2 Hz), got ${resHarmTailHz.toFixed(2)} Hz (R3-P1-05)`);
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
