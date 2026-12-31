#!/usr/bin/env node
'use strict';

/**
 * Pure-Node regression tests for Wave-2 Workstream G (Items 9, 10, 11):
 *   9.  optimizeFingering() stability on unassignable simultaneous notes & conflicts
 *   10. Mid-bar capoChanges & mid-bar Spider Capo consistency across readBars,
 *       score-patch harmonics (nh/ah/th), validateFingering, extractPitchEventsFromProject,
 *       optimizeFingering (per-tick capo), MCP server, and CLI
 *   11. set_note / delete_note / clear_beat / set_beat / delete_bar technique maintenance
 *       (harmonics, slides, H/P direction reversal & equalization, entry/exit bounds, property preservation)
 */

const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');

const {
  loadGenmuCore,
  createBlankScore,
} = require('../packages/ai/runtime.js');
const {
  getScoreOverview,
  readBars,
  patchBars,
} = require('../packages/ai/score-patch.js');
const {
  validateFingering,
  inferTuningAndCapo,
  optimizeFingering,
} = require('../packages/ai/fretboard-solver.js');
const { createMcpServer } = require('../packages/mcp/server.cjs');
const { runCli } = require('../tools/genmu-cli.cjs');

let passed = 0;
let failed = 0;

const asyncTests = [];

function test(name, fn) {
  try {
    const res = fn();
    if (res && typeof res.then === 'function') {
      asyncTests.push({ name, promise: res });
      return;
    }
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error('       ', err && err.stack ? err.stack : err);
  }
}

console.log('=== Genmu AI Capo / Fingering / Patch Regression Tests ===\n');

// ---------------------------------------------------------------------------
// Item 9: optimizeFingering() stability on unassignable simultaneous notes
// ---------------------------------------------------------------------------
console.log('[Item 9] optimizeFingering() unassignable notes & conflicts');

test('optimizeFingering handles same-string low conflict [40, 41] without TypeError', () => {
  const res = optimizeFingering([
    { tick: 0, notes: [{ midi: 40 }, { midi: 41 }] },
  ]);
  assert.equal(res.playable, false);
  assert.equal(res.beats.length, 1);
  assert.equal(res.beats[0].playable, false);
  assert.equal(res.beats[0].notes.length, 2);
  assert(Number.isFinite(res.totalCost), 'totalCost must be finite');

  const assigned = res.beats[0].notes.filter(n => !n.unplayable);
  const unplayable = res.beats[0].notes.filter(n => n.unplayable);
  assert.equal(assigned.length, 1, 'One of the two string-6 notes should still be assigned');
  assert.equal(assigned[0].s, 5);
  assert.equal(unplayable.length, 1, 'The conflicting note must be flagged unplayable');
  assert.equal(unplayable[0].s, null);
  assert.equal(unplayable[0].f, null);
  assert.equal(unplayable[0].conflictReason, 'STRING_CONFLICT');
  assert(typeof unplayable[0].reason === 'string' && unplayable[0].reason.length > 0);

  assert.equal(res.conflicts.length, 1);
  assert.equal(res.conflicts[0].code, 'STRING_CONFLICT');
  assert.equal(res.conflicts[0].tick, 0);
  assert.deepEqual(res.conflicts[0].strings, [5]);
  assert.deepEqual(res.conflicts[0].conflictingMidis, [40, 41]);
  assert.deepEqual(res.beats[0].conflicts, res.conflicts);
});

test('optimizeFingering handles same-string high conflict [87, 88] without TypeError', () => {
  const res = optimizeFingering([
    { tick: 0, notes: [{ midi: 87 }, { midi: 88 }] },
  ]);
  assert.equal(res.playable, false);
  assert.equal(res.beats.length, 1);
  assert.equal(res.beats[0].playable, false);
  assert.equal(res.conflicts.length, 1);
  assert.equal(res.conflicts[0].code, 'STRING_CONFLICT');
  assert.deepEqual(res.conflicts[0].strings, [0]);
  assert.deepEqual(res.conflicts[0].conflictingMidis, [87, 88]);

  const assigned = res.beats[0].notes.filter(n => !n.unplayable);
  const unplayable = res.beats[0].notes.filter(n => n.unplayable);
  assert.equal(assigned.length, 1);
  assert.equal(assigned[0].s, 0);
  assert.equal(unplayable.length, 1);
  assert.equal(unplayable[0].conflictReason, 'STRING_CONFLICT');
});

test('optimizeFingering solves mixed playable + unassignable + out-of-range timestamps cleanly', () => {
  const stdTuning = [64, 59, 55, 50, 45, 40];
  const beats = [
    { tick: 0, notes: [{ midi: 48, voice: 'bass' }, { midi: 52 }, { midi: 55 }, { midi: 60 }] }, // playable C
    { tick: 480, notes: [{ midi: 40 }, { midi: 41 }, { midi: 64 }] }, // 40 & 41 conflict on s5, 64 is playable!
    { tick: 960, notes: [{ midi: 20 }] }, // out-of-range single note
    { tick: 1440, notes: [{ midi: 43, voice: 'bass' }, { midi: 47 }, { midi: 50 }, { midi: 55 }] }, // playable G
  ];
  const res = optimizeFingering(beats, { tuning: stdTuning });
  assert.equal(res.playable, false);
  assert.equal(res.beats.length, 4);
  assert(Number.isFinite(res.totalCost));

  // Beat 0: clean C chord
  assert.equal(res.beats[0].playable, true);
  assert.equal(res.beats[0].conflicts.length, 0);
  assert.equal(res.beats[0].notes.length, 4);
  for (const n of res.beats[0].notes) {
    assert.equal(Boolean(n.unplayable), false);
    assert.equal(stdTuning[n.s] + n.f, n.midi);
  }

  // Beat 1: [40, 41, 64] -> assigns 2 notes (including 64!) and marks 1 conflict
  assert.equal(res.beats[1].playable, false);
  assert.equal(res.beats[1].conflicts.length, 1);
  assert.equal(res.beats[1].conflicts[0].code, 'STRING_CONFLICT');
  assert.equal(res.beats[1].notes.filter(n => !n.unplayable).length, 2);
  const note64 = res.beats[1].notes.find(n => n.midi === 64);
  assert(note64 && !note64.unplayable && stdTuning[note64.s] + note64.f === 64);

  // Beat 2: out-of-range [20]
  assert.equal(res.beats[2].playable, false);
  assert.equal(res.beats[2].conflicts.length, 1);
  assert.equal(res.beats[2].conflicts[0].code, 'OUT_OF_RANGE');
  assert.equal(res.beats[2].notes[0].unplayable, true);
  assert.equal(res.beats[2].notes[0].conflictReason, 'OUT_OF_RANGE');

  // Beat 3: clean G chord
  assert.equal(res.beats[3].playable, true);
  assert.equal(res.beats[3].conflicts.length, 0);
  assert.equal(res.beats[3].notes.length, 4);
  for (const n of res.beats[3].notes) {
    assert.equal(Boolean(n.unplayable), false);
    assert.equal(stdTuning[n.s] + n.f, n.midi);
  }

  assert.equal(res.conflicts.length, 2);
});

test('optimizeFingering handles > 6 simultaneous notes & normal chords with playable: true', () => {
  // 7 simultaneous playable notes -> assigns 6 distinct strings and reports MAX_STRINGS_EXCEEDED
  const seven = optimizeFingering([
    { tick: 0, notes: [{ midi: 40 }, { midi: 45 }, { midi: 50 }, { midi: 55 }, { midi: 59 }, { midi: 64 }, { midi: 67 }] },
  ]);
  assert.equal(seven.playable, false);
  assert.equal(seven.beats[0].notes.filter(n => !n.unplayable).length, 6);
  const unp = seven.beats[0].notes.filter(n => n.unplayable);
  assert.equal(unp.length, 1);
  assert.equal(unp[0].conflictReason, 'MAX_STRINGS_EXCEEDED');

  // Normal playable chord progression -> playable: true, conflicts: []
  const normal = optimizeFingering([
    { tick: 0, notes: [{ midi: 40, voice: 'bass' }, { midi: 47 }, { midi: 52 }, { midi: 55 }, { midi: 59 }, { midi: 64 }] },
    { tick: 960, notes: [{ midi: 45, voice: 'bass' }, { midi: 52 }, { midi: 57 }, { midi: 60 }, { midi: 64 }] },
  ]);
  assert.equal(normal.playable, true);
  assert.deepEqual(normal.conflicts, []);
  assert(normal.beats.every(b => b.playable === true && b.conflicts.length === 0));
});

// ---------------------------------------------------------------------------
// Item 10: Mid-bar capoChanges & mid-bar Spider Capo consistency
// ---------------------------------------------------------------------------
console.log('\n[Item 10] Mid-bar capoChanges & mid-bar Spider Capo consistency');

test('readBars reflects mid-bar uniform capoChanges and mid-bar Spider Capo at exact beat tick', () => {
  let p = createBlankScore({ bars: 2 });
  const r = patchBars(p, [
    { op: 'set_bar_meta', bar: 1, capoChanges: [[1440, 4]] },
    { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 0, len: 960 },
    { op: 'set_note', bar: 1, tick: 1920, string: 0, fret: 0, len: 960 },
    { op: 'set_bar_meta', bar: 2, capoChanges: [[960, [0, 0, 4, 4, 4, 0]]] },
    { op: 'set_beat', bar: 2, tick: 0, len: 960, notes: [{ s: 0, f: 0 }, { s: 2, f: 0 }] },
    { op: 'set_beat', bar: 2, tick: 1920, len: 960, notes: [{ s: 0, f: 0 }, { s: 2, f: 0 }] },
  ]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  p = r.project;

  const rb = readBars(p, { fromBar: 1, toBar: 2 });
  // Bar 1: tick 0 -> capo 0 (E4=64); tick 1920 -> capo 4 (G#4=68)
  const b1t0 = rb.bars[0].beats.find(bt => bt.tick === 0);
  const b1t1920 = rb.bars[0].beats.find(bt => bt.tick === 1920);
  assert.equal(b1t0.notes[0].midi, 64);
  assert.equal(b1t0.notes[0].note, 'E4');
  assert.equal(b1t0.capo, 0);
  assert.equal(b1t1920.notes[0].midi, 68, 'String 1 open at tick 1920 after capoChanges [[1440, 4]] must be MIDI 68');
  assert.equal(b1t1920.notes[0].note, 'G#4');
  assert.equal(b1t1920.capo, 4);
  assert.deepEqual(rb.bars[0].capoChanges, [[1440, 4]]);

  // Bar 2: tick 0 inherits Capo 4 from Bar 1 -> s0=68, s2=59; tick 1920 uses Spider [0,0,4,4,4,0] -> s0=64, s2=59
  const b2t0 = rb.bars[1].beats.find(bt => bt.tick === 0);
  const b2t1920 = rb.bars[1].beats.find(bt => bt.tick === 1920);
  assert.equal(b2t0.notes.find(n => n.s === 0).midi, 68);
  assert.equal(b2t0.notes.find(n => n.s === 2).midi, 59);
  assert.equal(b2t1920.notes.find(n => n.s === 0).midi, 64);
  assert.equal(b2t1920.notes.find(n => n.s === 2).midi, 59);
  assert.deepEqual(b2t1920.capo, [0, 0, 4, 4, 4, 0]);

  // Overview exposes mid-bar capoChanges
  const ov = getScoreOverview(p);
  assert.deepEqual(ov.barsSummary[0].capoChanges, [[1440, 4]]);
});

test('natural, artificial, and tap harmonics respect mid-bar capoChanges and Spider Capo', () => {
  let p = createBlankScore({ bars: 1 });
  const r = patchBars(p, [
    { op: 'set_bar_meta', bar: 1, capoChanges: [[1440, 4], [2400, [0, 0, 4, 4, 4, 0]]] },
    // Before mid-bar capo (tick 0, capo 0): 12th-fret NH on string 1 -> 64 + 12 = 76
    { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 12, len: 480 },
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'nh' },
    // After mid-bar capo 4 (tick 1920): 12th-fret NH on string 1 -> 64 + 4 + 12 = 80!
    { op: 'set_note', bar: 1, tick: 1920, string: 0, fret: 12, len: 480 },
    { op: 'set_technique', bar: 1, tick: 1920, string: 0, technique: 'nh' },
    // Artificial harmonic at tick 1920 on string 2 fret 2 @ capo 4 -> 59 + 4 + 2 + 12 = 77!
    { op: 'set_note', bar: 1, tick: 1920, string: 1, fret: 2, len: 480 },
    { op: 'set_technique', bar: 1, tick: 1920, string: 1, technique: 'ah' },
    // After mid-bar Spider Capo [0,0,4,4,4,0] (tick 2880):
    // String 1 (capo 0) 12th-fret NH -> 64 + 0 + 12 = 76; String 3 (capo 4) 12th-fret TH -> 55 + 4 + 12 = 71!
    { op: 'set_beat', bar: 1, tick: 2880, len: 480, notes: [{ s: 0, f: 12 }, { s: 2, f: 12 }] },
    { op: 'set_technique', bar: 1, tick: 2880, technique: 'th' },
  ]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const cols = r.project.bars[0].cols;
  assert.equal(cols[0].fx[0].pitch, 76);
  assert.equal(cols[1920].fx[0].pitch, 80, '12th-fret NH at Capo 4 mid-bar must target MIDI 80');
  assert.equal(cols[1920].fx[0].harmonicType, 1);
  assert.equal(cols[1920].fx[1].pitch, 77, 'AH at Capo 4 mid-bar must target MIDI 77');
  assert.equal(cols[1920].fx[1].harmonicType, 2);
  assert.equal(cols[2880].fx[0].pitch, 76, 'String 1 (spider capo 0) TH must target MIDI 76');
  assert.equal(cols[2880].fx[2].pitch, 71, 'String 3 (spider capo 4) TH must target MIDI 71');
});

test('validateFingering detects 7-fret IMPOSSIBLE_SPAN after mid-bar Spider Capo', () => {
  let p = createBlankScore({ bars: 1 });
  const r = patchBars(p, [
    { op: 'set_bar_meta', bar: 1, capoChanges: [[1440, [0, 0, 4, 4, 4, 0]]] },
    // Before mid-bar spider capo (tick 0, capo 0): s0 f1 (phys 1) + s2 f4 (phys 4) -> span 3 => OK
    { op: 'set_beat', bar: 1, tick: 0, len: 1440, notes: [{ s: 0, f: 1 }, { s: 2, f: 4 }] },
    // After mid-bar spider capo (tick 1920): s0 f1 (phys 1) + s2 f4 (phys 4+4=8) -> span 7 => IMPOSSIBLE_SPAN!
    { op: 'set_beat', bar: 1, tick: 1920, len: 1920, notes: [{ s: 0, f: 1 }, { s: 2, f: 4 }] },
  ]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const v = validateFingering(r.project);
  assert.equal(v.ok, false);
  const beforeIssues = v.issues.filter(i => i.tick === 0 && (i.code === 'IMPOSSIBLE_SPAN' || i.code === 'WIDE_SPAN'));
  assert.equal(beforeIssues.length, 0, 'Pre-capo span 3 must be valid');
  const afterIssue = v.issues.find(i => i.tick === 1920 && i.code === 'IMPOSSIBLE_SPAN');
  assert(afterIssue && afterIssue.severity === 'error', 'Must detect 7-fret IMPOSSIBLE_SPAN after mid-bar Spider Capo');
  assert(afterIssue.message.includes('7 frets'), `Expected 7 frets in message, got: ${afterIssue.message}`);
});

test('optimizeFingering supports per-tick capoChanges, per-beat capos, and project effectiveCapoAt', () => {
  // 1) capoChanges: [[1440, 4]] — MIDI 64 at tick 0 is open s0 f0; MIDI 68 at tick 1920 is open s0 f0 (phys 4)!
  const sol = optimizeFingering(
    [
      { tick: 0, notes: [{ midi: 64 }] },
      { tick: 1920, notes: [{ midi: 68 }] },
      { tick: 2880, notes: [{ midi: 64 }, { midi: 54 }] }, // after spider [0,0,4,4,4,0], s0 open=64, s3 open=54 (unique!)
    ],
    {
      tuning: 'Standard',
      capo: 0,
      capoChanges: [[1440, 4], [2400, [0, 0, 4, 4, 4, 0]]],
      preferOpenStrings: true,
    }
  );
  assert.equal(sol.playable, true);
  assert.deepEqual(sol.beats[0].capos, [0, 0, 0, 0, 0, 0]);
  assert.equal(sol.beats[0].notes[0].s, 0);
  assert.equal(sol.beats[0].notes[0].f, 0);
  assert.equal(sol.beats[0].notes[0].physicalFret, 0);

  assert.deepEqual(sol.beats[1].capos, [4, 4, 4, 4, 4, 4]);
  assert.equal(sol.beats[1].notes[0].s, 0);
  assert.equal(sol.beats[1].notes[0].f, 0);
  assert.equal(sol.beats[1].notes[0].physicalFret, 4);

  assert.deepEqual(sol.beats[2].capos, [0, 0, 4, 4, 4, 0]);
  assert.equal(sol.beats[2].notes.find(n => n.midi === 64).s, 0);
  assert.equal(sol.beats[2].notes.find(n => n.midi === 64).f, 0);
  assert.equal(sol.beats[2].notes.find(n => n.midi === 54).s, 3);
  assert.equal(sol.beats[2].notes.find(n => n.midi === 54).f, 0);
  assert.equal(sol.beats[2].notes.find(n => n.midi === 54).physicalFret, 4);

  // 2) Per-beat capo property override + project effectiveCapoAt lookup
  let p = createBlankScore({ bars: 1 });
  p = patchBars(p, [{ op: 'set_bar_meta', bar: 1, capoChanges: [[1440, 4]] }]).project;
  const solProj = optimizeFingering(
    [
      { bar: 1, tick: 0, notes: [{ midi: 64 }] },
      { bar: 1, tick: 1920, notes: [{ midi: 68 }] },
    ],
    { project: p }
  );
  assert.equal(solProj.beats[0].notes[0].f, 0);
  assert.equal(solProj.beats[1].notes[0].f, 0);
  assert.equal(solProj.beats[1].notes[0].physicalFret, 4);

  // 3) inferTuningAndCapo extracts accurate mid-bar capo pitches from project (capo change at tick 960!)
  let pInf = createBlankScore({ bars: 1 });
  pInf = patchBars(pInf, [
    { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 2]] },
    { op: 'set_beat', bar: 1, tick: 960, len: 960, notes: [{ s: 5, f: 0 }, { s: 4, f: 0 }, { s: 3, f: 0 }, { s: 2, f: 0 }, { s: 1, f: 0 }, { s: 0, f: 0 }] },
    { op: 'set_beat', bar: 1, tick: 1920, len: 960, notes: [{ s: 5, f: 0 }, { s: 0, f: 0 }] },
  ]).project;
  const infRes = inferTuningAndCapo(pInf, { topK: 3 });
  assert.equal(infRes.candidates[0].tuningName, 'Standard');
  assert.equal(infRes.candidates[0].capo, 2);
});

// ---------------------------------------------------------------------------
// Item 11: set_note / delete_note technique maintenance
// ---------------------------------------------------------------------------
console.log('\n[Item 11] set_note & delete_note technique maintenance');

test('set_note changing 12th-fret N.H. -> fret 2 clears stale harmonic metadata while keeping unrelated fx', () => {
  let p = createBlankScore({ bars: 1 });
  p = patchBars(p, [
    { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 12, len: 960, fx: { accent: 10, nail: 70, writtenRing: true } },
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'nh' },
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'vibrato' },
  ]).project;
  assert.equal(p.bars[0].cols[0].fx[0].pitch, 76);
  assert.equal(p.bars[0].cols[0].fx[0].harmonicType, 1);
  assert.equal(p.bars[0].cols[0].fx[0].touch, 12);

  const r2 = patchBars(p, [
    { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 2 },
  ]);
  assert.equal(r2.ok, true, JSON.stringify(r2.errors));
  const fx = r2.project.bars[0].cols[0].fx[0];
  assert.equal(fx.pitch, undefined, 'Stale harmonic pitch must be cleared');
  assert.equal(fx.harmonicType, undefined, 'Stale harmonicType must be cleared');
  assert.equal(fx.touch, undefined, 'Stale harmonic touch must be cleared');
  assert.equal(fx.tapH, undefined);
  assert.equal(fx.verifyNode, undefined);
  assert.equal(fx.wasNatural, undefined);

  // Unrelated properties MUST be preserved!
  assert.equal(fx.len, 960);
  assert.equal(fx.vib, true);
  assert.equal(fx.accent, 10);
  assert.equal(fx.nail, 70);
  assert.equal(fx.writtenRing, true);

  // readBars should now report MIDI 64 + 2 = 66 (F#4), not 76!
  const rb = readBars(r2.project, { fromBar: 1, toBar: 1 });
  assert.equal(rb.bars[0].beats[0].notes[0].midi, 66);
});

test('set_note preserves and recomputes A.H. pitch on new fret (including mid-bar capo)', () => {
  let p = createBlankScore({ bars: 1 });
  p = patchBars(p, [
    { op: 'set_bar_meta', bar: 1, capoChanges: [[1440, 4]] },
    { op: 'set_note', bar: 1, tick: 1920, string: 0, fret: 2, len: 480 },
    { op: 'set_technique', bar: 1, tick: 1920, string: 0, technique: 'ah' },
  ]).project;
  assert.equal(p.bars[0].cols[1920].fx[0].pitch, 64 + 4 + 2 + 12); // 82

  // Move A.H. from fret 2 to fret 5 -> pitch must recompute to 64 + 4 + 5 + 12 = 85!
  const r2 = patchBars(p, [
    { op: 'set_note', bar: 1, tick: 1920, string: 0, fret: 5 },
  ]);
  assert.equal(r2.ok, true, JSON.stringify(r2.errors));
  const fx = r2.project.bars[0].cols[1920].fx[0];
  assert.equal(fx.harmonicType, 2);
  assert.equal(fx.pitch, 85);

  // Explicitly specifying harmonicType: 2 on a plain note via set_note also computes pitch accurately
  const r3 = patchBars(r2.project, [
    { op: 'set_note', bar: 1, tick: 2400, string: 0, fret: 3, len: 480, fx: { harmonicType: 2 } },
  ]);
  assert.equal(r3.ok, true, JSON.stringify(r3.errors));
  assert.equal(r3.project.bars[0].cols[2400].fx[0].pitch, 64 + 4 + 3 + 12); // 83
});

test('set_note recomputes incoming & outgoing slide deltas and clears slide on equalized frets', () => {
  let p = createBlankScore({ bars: 1 });
  p = patchBars(p, [
    { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 1, len: 480 },
    { op: 'set_note', bar: 1, tick: 480, string: 0, fret: 3, len: 480 },
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'slide' },
  ]).project;
  assert.equal(p.bars[0].cols[0].fx[0].slide, 2);
  assert.equal(p.bars[0].cols[0].fx[0].slideLegato, true);
  assert.equal(p.bars[0].cols[480].fx[0].glideIn, true);

  // 1) Change slide target 1->3 to 1->6 => origin slide updates 2 -> 5!
  let r = patchBars(p, [{ op: 'set_note', bar: 1, tick: 480, string: 0, fret: 6 }]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  p = r.project;
  assert.equal(p.bars[0].cols[0].fx[0].slide, 5);
  assert.equal(p.bars[0].cols[0].fx[0].slideLegato, true);
  assert.equal(p.bars[0].cols[480].fx[0].glideIn, true);

  // 2) Change slide origin 1->6 to 4->6 => origin slide updates 5 -> 2!
  r = patchBars(p, [{ op: 'set_note', bar: 1, tick: 0, string: 0, fret: 4 }]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  p = r.project;
  assert.equal(p.bars[0].cols[0].fx[0].slide, 2);
  assert.equal(p.bars[0].cols[480].fx[0].glideIn, true);

  // 3) Flip direction 4->6 to 7->6 => origin slide becomes -1!
  r = patchBars(p, [{ op: 'set_note', bar: 1, tick: 0, string: 0, fret: 7 }]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  p = r.project;
  assert.equal(p.bars[0].cols[0].fx[0].slide, -1);

  // 4) Equalize 7->6 to 6->6 => clears slide, slideLegato, AND target glideIn!
  r = patchBars(p, [{ op: 'set_note', bar: 1, tick: 0, string: 0, fret: 6 }]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  p = r.project;
  assert.equal(p.bars[0].cols[0].fx[0].slide, undefined);
  assert.equal(p.bars[0].cols[0].fx[0].slideLegato, undefined);
  assert.equal(p.bars[0].cols[480].fx[0].glideIn, undefined);
  const v = validateFingering(p);
  assert.equal(v.errorCount, 0, JSON.stringify(v.issues));
});

test('set_note updates incoming & outgoing H/P direction on reversal and clears on equalized frets', () => {
  let p = createBlankScore({ bars: 1 });
  p = patchBars(p, [
    { op: 'set_note', bar: 1, tick: 0, string: 1, fret: 1, len: 480 },
    { op: 'set_note', bar: 1, tick: 480, string: 1, fret: 3, len: 480 },
    { op: 'set_technique', bar: 1, tick: 0, string: 1, technique: 'hp' },
  ]).project;
  assert.equal(p.bars[0].cols[480].fx[1].link, 'hammer');
  assert.equal(p.bars[0].cols[480].fx[1].legato, true);

  // 1) Reverse order via origin edit: 1 H 3 -> 5 ? 3 => target link becomes 'pull'!
  let r = patchBars(p, [{ op: 'set_note', bar: 1, tick: 0, string: 1, fret: 5 }]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  p = r.project;
  assert.equal(p.bars[0].cols[480].fx[1].link, 'pull');
  assert.equal(p.bars[0].cols[480].fx[1].legato, true);

  // 2) Reverse order back via destination edit: 5 P 3 -> 5 ? 7 => target link becomes 'hammer'!
  r = patchBars(p, [{ op: 'set_note', bar: 1, tick: 480, string: 1, fret: 7 }]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  p = r.project;
  assert.equal(p.bars[0].cols[480].fx[1].link, 'hammer');
  assert.equal(p.bars[0].cols[480].fx[1].legato, true);

  // 3) Equalize via origin edit: 5 H 7 -> 7 ? 7 => clears link & legato!
  r = patchBars(p, [{ op: 'set_note', bar: 1, tick: 0, string: 1, fret: 7 }]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  p = r.project;
  assert.equal(p.bars[0].cols[480].fx[1].link, undefined);
  assert.equal(p.bars[0].cols[480].fx[1].legato, undefined);
  const v = validateFingering(p);
  assert.equal(v.errorCount, 0, JSON.stringify(v.issues));
});

test('set_note clamps/clears entry slide, exit slide, and open-string vibrato bounds', () => {
  let p = createBlankScore({ bars: 1 });
  p = patchBars(p, [
    { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 5, len: 480 },
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'slideIn', value: -3 },
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'slideOut', value: -3 },
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'vibrato' },
  ]).project;
  assert.equal(p.bars[0].cols[0].fx[0].entry, -3);
  assert.equal(p.bars[0].cols[0].fx[0].slide, -3);
  assert.equal(p.bars[0].cols[0].fx[0].exit, true);

  // Move fret 5 -> 1: entry -3 clamps to -1, exit slide -3 clamps to -1, vib stays true
  let r = patchBars(p, [{ op: 'set_note', bar: 1, tick: 0, string: 0, fret: 1 }]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  p = r.project;
  assert.equal(p.bars[0].cols[0].fx[0].entry, -1);
  assert.equal(p.bars[0].cols[0].fx[0].slide, -1);
  assert.equal(p.bars[0].cols[0].fx[0].vib, true);

  // Move fret 1 -> 0: negative entry, negative exit slide, and finger vibrato are all cleared!
  r = patchBars(p, [{ op: 'set_note', bar: 1, tick: 0, string: 0, fret: 0 }]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  p = r.project;
  assert.equal(p.bars[0].cols[0].fx[0].entry, undefined);
  assert.equal(p.bars[0].cols[0].fx[0].slide, undefined);
  assert.equal(p.bars[0].cols[0].fx[0].exit, undefined);
  assert.equal(p.bars[0].cols[0].fx[0].vib, undefined);
  const v = validateFingering(p);
  assert.equal(v.errorCount, 0, JSON.stringify(v.issues));
});

test('delete_note cleans up dangling slide/glideIn/H-P links and tapH/roll column flags', () => {
  // 1) Deleting slide destination cleans origin's slide & slideLegato
  let p = createBlankScore({ bars: 1 });
  p = patchBars(p, [
    { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 1, len: 480 },
    { op: 'set_note', bar: 1, tick: 480, string: 0, fret: 5, len: 480 },
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'slide' },
    { op: 'delete_note', bar: 1, tick: 480, string: 0 },
  ]).project;
  assert.equal(p.bars[0].cols[0].fx[0].slide, undefined, 'Deleting slide target must clear origin slide');
  assert.equal(p.bars[0].cols[0].fx[0].slideLegato, undefined);

  // 2) Deleting slide origin cleans destination's glideIn; deleting H/P origin cleans destination's link/legato
  let p2 = createBlankScore({ bars: 1 });
  p2 = patchBars(p2, [
    { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 1, len: 480 },
    { op: 'set_note', bar: 1, tick: 480, string: 0, fret: 5, len: 480 },
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'slide' },
    { op: 'set_note', bar: 1, tick: 960, string: 1, fret: 2, len: 480 },
    { op: 'set_note', bar: 1, tick: 1440, string: 1, fret: 4, len: 480 },
    { op: 'set_technique', bar: 1, tick: 960, string: 1, technique: 'hp' },
    { op: 'delete_note', bar: 1, tick: 0, string: 0 },
    { op: 'delete_note', bar: 1, tick: 960, string: 1 },
  ]).project;
  assert.equal(p2.bars[0].cols[480].fx[0].glideIn, undefined, 'Deleting slide origin must clear target glideIn');
  assert.equal(p2.bars[0].cols[1440].fx[1].link, undefined, 'Deleting H/P origin must clear target link');
  assert.equal(p2.bars[0].cols[1440].fx[1].legato, undefined);

  // 3) Deleting the only tapH string clears col.tapH while preserving other notes in the beat
  let p3 = createBlankScore({ bars: 1 });
  p3 = patchBars(p3, [
    { op: 'set_beat', bar: 1, tick: 0, len: 480, notes: [{ s: 0, f: 12 }, { s: 5, f: 0 }] },
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'th' },
    { op: 'delete_note', bar: 1, tick: 0, string: 0 },
  ]).project;
  assert.equal(p3.bars[0].cols[0].tapH, undefined);
  assert.equal(p3.bars[0].cols[0].f[5], 0);
});

// ---------------------------------------------------------------------------
// MCP & CLI end-to-end verification for Items 9, 10, 11
// ---------------------------------------------------------------------------
console.log('\n[MCP & CLI] End-to-end passthrough verification');

test('MCP genmu_optimize_fingering returns structured conflicts and supports capoChanges', async () => {
  const srv = createMcpServer({ allowAnyPath: true, logger: () => {} });
  try {
    const conflictRes = await srv.callTool('genmu_optimize_fingering', {
      beats: [{ tick: 0, notes: [{ midi: 40 }, { midi: 41 }] }],
    });
    assert.equal(Boolean(conflictRes.isError), false, conflictRes.content[0].text);
    const conflictData = JSON.parse(conflictRes.content[0].text);
    assert.equal(conflictData.playable, false);
    assert.equal(conflictData.conflicts.length, 1);
    assert.equal(conflictData.conflicts[0].code, 'STRING_CONFLICT');

    const capoRes = await srv.callTool('genmu_optimize_fingering', {
      beats: [
        { tick: 0, notes: [{ midi: 64 }] },
        { tick: 1920, notes: [{ midi: 68 }] },
      ],
      capoChanges: [[1440, 4]],
    });
    assert.equal(Boolean(capoRes.isError), false, capoRes.content[0].text);
    const capoData = JSON.parse(capoRes.content[0].text);
    assert.equal(capoData.playable, true);
    assert.equal(capoData.beats[1].notes[0].f, 0);
    assert.equal(capoData.beats[1].notes[0].physicalFret, 4);
  } finally {
    await srv.close();
  }
});

test('CLI optimize handles unassignable conflicts and --capo-changes cleanly', async () => {
  const execCli = async (args) => {
    let out = '';
    let err = '';
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    stdout.on('data', c => (out += c.toString('utf8')));
    stderr.on('data', c => (err += c.toString('utf8')));
    const code = await runCli(args, { stdout, stderr });
    return { code, stdout: out, stderr: err };
  };

  const rHuman = await execCli([
    'optimize',
    '--beats',
    '[{"tick":0,"notes":[{"midi":40},{"midi":41}]}]',
  ]);
  assert.equal(rHuman.code, 0, rHuman.stderr);
  assert(rHuman.stdout.includes('PLAYABLE=false'));
  assert(rHuman.stdout.includes('UNPLAYABLE(STRING_CONFLICT)'));

  const rCapo = await execCli([
    'optimize',
    '--beats',
    '[{"tick":0,"notes":[{"midi":64}]},{"tick":1920,"notes":[{"midi":68}]}]',
    '--capo-changes',
    '[[1440,4]]',
    '--json',
  ]);
  assert.equal(rCapo.code, 0, rCapo.stderr);
  const parsed = JSON.parse(rCapo.stdout);
  assert.equal(parsed.playable, true);
  assert.equal(parsed.beats[1].notes[0].f, 0);
  assert.equal(parsed.beats[1].notes[0].physicalFret, 4);
});

(async () => {
  for (const t of asyncTests) {
    try {
      await t.promise;
      passed++;
      console.log(`  PASS  ${t.name}`);
    } catch (err) {
      failed++;
      console.error(`  FAIL  ${t.name}`);
      console.error('       ', err && err.stack ? err.stack : err);
    }
  }
  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
})();
