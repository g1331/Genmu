'use strict';

// Pure-Node MusicXML 4.0 round-trip fidelity regression suite.
// Exercises real exportMusicXML() -> alphaTab ScoreLoader.loadScoreFromBytes()
// -> fromGPProject() -> timing() / performanceNotesAll() across:
//   1. Repeat section unfolded-bar protection (no 2->4->8->16 exponential explosion)
//   2. Non-onset mid-bar tempo changes (<offset sound="yes">) & timing() fidelity
//   3. Paired technical notations (H/P, chained H-P-H, cross-bar H/P, shift &
//      legato slides, ties, natural/artificial harmonics, bends, vibrato, dead
//      notes, palm mute, let ring, tap)
//   4. Independent per-string durations inside the same chord via multi-voice
//      MusicXML (<voice>, <backup>, <forward>, <tie>/<tied>)

const assert = require('node:assert/strict');
const alphaTab = require('@coderline/alphatab');
const { loadGenmuCore } = require('../packages/ai/runtime.js');

const core = loadGenmuCore();

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error('       ', err && err.stack ? err.stack : err);
  }
}

function roundTripMusicXML(project) {
  const xml = core.exportMusicXML(project);
  const bytes = Buffer.from(xml, 'utf8');
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings());
  const imported = core.fromGPProject(score, { name: project.title || 'MusicXML RT' });
  const tm = core.timing(imported);
  const perf = core.performanceNotesAll(imported, tm);
  return { xml, score, project: imported, timing: tm, perf };
}

function mkCol(notes, v = 80, mode = 'pick') {
  const c = { ...core.column(mode, v), fx: {} };
  for (const [s, f, fx] of notes) {
    c.f[s] = f;
    if (fx) c.fx[s] = { ...fx };
  }
  return c;
}

console.log('=== Genmu MusicXML 4.0 Round-Trip Fidelity Tests ===\n');

// ---------------------------------------------------------------------------
// 1. Repeat section exponential unfolding protection
// ---------------------------------------------------------------------------
console.log('[1] Repeat section unfolding & multi-round-trip stability');

test('2-bar repeat survives 3 consecutive round-trips without 2->4->8->16 explosion', () => {
  const p = core.blank();
  p.title = 'Repeat 2-Bar Test';
  p.bpm = p.base = 100;
  p.bars = [core.bar(4, 4), core.bar(4, 4)];
  p.bars[0].repeatStart = true;
  p.bars[0].cols[0] = mkCol([[5, 0, { len: 960 }]]);
  p.bars[1].repeatEnd = 2;
  p.bars[1].cols[0] = mkCol([[5, 3, { len: 960 }]]);
  core.syncActiveTrack(p);

  const rt1 = roundTripMusicXML(p);
  assert(rt1.xml.includes('<repeat direction="forward"/>'), 'RT0 XML must emit forward repeat');
  assert(rt1.xml.includes('<repeat direction="backward" times="2"/>'), 'RT0 XML must emit backward repeat');
  assert.strictEqual(rt1.project.bars.length, 4, 'RT1 alphaTab unfolds 2-bar x2 repeat to 4 linear bars');

  const rt2 = roundTripMusicXML(rt1.project);
  assert(!rt2.xml.includes('<repeat '), 'RT1->RT2 XML must NOT re-emit <repeat> on already-unfolded bars');
  assert.strictEqual(rt2.project.bars.length, 4, 'RT2 must stay 4 bars (not explode to 8)');

  const rt3 = roundTripMusicXML(rt2.project);
  assert(!rt3.xml.includes('<repeat '), 'RT2->RT3 XML must remain repeat-free');
  assert.strictEqual(rt3.project.bars.length, 4, 'RT3 must stay 4 bars (not explode to 16)');

  // Verify timing & sounded guitar note counts stay identical across RT1 -> RT2 -> RT3
  assert(Math.abs(rt1.timing.time - rt2.timing.time) < 0.001);
  assert(Math.abs(rt2.timing.time - rt3.timing.time) < 0.001);
  const guitarNotes = perf => perf.filter(e => e.s >= 0 && e.s <= 5 && e.f != null);
  assert.strictEqual(guitarNotes(rt1.perf).length, 4);
  assert.strictEqual(guitarNotes(rt2.perf).length, 4);
  assert.strictEqual(guitarNotes(rt3.perf).length, 4);
  assert.deepStrictEqual(rt3.project.bars.map(b => b.cols[0].f[5]), [0, 3, 0, 3]);
});

test('volta 1st/2nd endings, 1-bar 3x repeat, and hybrid unfolded+new repeat stay stable', () => {
  // Volta 1st/2nd ending: 3 authored bars -> 4 unfolded bars -> 4 -> 4
  const pv = core.blank();
  pv.bpm = pv.base = 100;
  pv.bars = [core.bar(4, 4), core.bar(4, 4), core.bar(4, 4)];
  pv.bars[0].repeatStart = true;
  pv.bars[0].cols[0] = mkCol([[0, 0, { len: 960 }]]);
  pv.bars[1].ending = '1';
  pv.bars[1].repeatEnd = 2;
  pv.bars[1].cols[0] = mkCol([[0, 2, { len: 960 }]]);
  pv.bars[2].ending = '2';
  pv.bars[2].cols[0] = mkCol([[0, 4, { len: 960 }]]);
  core.syncActiveTrack(pv);

  const v1 = roundTripMusicXML(pv);
  const v2 = roundTripMusicXML(v1.project);
  const v3 = roundTripMusicXML(v2.project);
  assert.deepStrictEqual([v1.project.bars.length, v2.project.bars.length, v3.project.bars.length], [4, 4, 4]);
  assert(!v2.xml.includes('<ending '), 'Unfolded volta bars must not re-emit <ending>');
  assert.deepStrictEqual(v3.project.bars.map(b => b.cols[0].f[0]), [0, 2, 0, 4]);

  // 1-bar 3x repeat: 1 -> 3 -> 3 -> 3
  const p1 = core.blank();
  p1.bpm = p1.base = 100;
  p1.bars = [core.bar(4, 4)];
  p1.bars[0].repeatStart = true;
  p1.bars[0].repeatEnd = 3;
  p1.bars[0].cols[0] = mkCol([[0, 5, { len: 960 }]]);
  core.syncActiveTrack(p1);
  const s1 = roundTripMusicXML(p1);
  const s2 = roundTripMusicXML(s1.project);
  const s3 = roundTripMusicXML(s2.project);
  assert.deepStrictEqual([s1.project.bars.length, s2.project.bars.length, s3.project.bars.length], [3, 3, 3]);

  // Hybrid: 4 unfolded bars + 2 freshly authored bars with repeat -> 8 -> 8
  const nb1 = core.bar(4, 4);
  nb1.repeatStart = true;
  nb1.cols[0] = mkCol([[0, 7, { len: 960 }]]);
  const nb2 = core.bar(4, 4);
  nb2.repeatEnd = 2;
  nb2.cols[0] = mkCol([[0, 9, { len: 960 }]]);
  v1.project.bars.push(nb1, nb2);
  core.syncActiveTrack(v1.project);
  const h1 = roundTripMusicXML(v1.project);
  const h2 = roundTripMusicXML(h1.project);
  assert.strictEqual(h1.project.bars.length, 8, 'Hybrid keeps 4 unfolded + unfolds 2 new bars into 4 = 8');
  assert.strictEqual(h2.project.bars.length, 8, 'Hybrid stabilizes at 8 bars on next round-trip');
});

// ---------------------------------------------------------------------------
// 2. Non-onset mid-bar tempo changes
// ---------------------------------------------------------------------------
console.log('\n[2] Non-onset mid-bar tempo changes & timing accuracy');

test('non-onset tempo change at tick 480 (100 -> 150 BPM) preserves b.tempo and ~3.3 s duration', () => {
  const p = core.blank();
  p.title = 'Non-Onset Tempo Test';
  p.bpm = p.base = 100;
  p.bars = [core.bar(4, 4), core.bar(4, 4)];
  p.bars[0].tempo = [[480, 150]];
  // Whole notes starting at tick 0 -> NO note onset at tick 480!
  p.bars[0].cols[0] = mkCol([[0, 0, { len: 3840 }]]);
  p.bars[1].cols[0] = mkCol([[0, 3, { len: 3840 }]]);
  core.syncActiveTrack(p);

  const origTiming = core.timing(p);
  const origPerf = core.performanceNotesAll(p, origTiming);
  assert(Math.abs(origTiming.time - 3.3) < 0.001, `Expected original duration 3.300s, got ${origTiming.time}`);

  const rt1 = roundTripMusicXML(p);
  assert(
    rt1.xml.includes('<offset sound="yes">480</offset>') && rt1.xml.includes('<sound tempo="150"/>'),
    'XML must emit <offset sound="yes">480</offset> with <sound tempo="150"/>'
  );
  const has480 = rt1.project.bars[0].tempo.some(([tx, tv]) => tx === 480 && Math.abs(tv - 150) < 0.01);
  assert(has480, `Re-imported bar 0 must preserve [480, 150], got ${JSON.stringify(rt1.project.bars[0].tempo)}`);
  assert(
    Math.abs(rt1.timing.time - origTiming.time) < 0.005,
    `RT1 duration must match ~3.3s (NOT 4.8s); got ${rt1.timing.time.toFixed(4)}s`
  );
  // Bar 2 note onset should occur at 1.700s (0.3s @ 100 BPM + 1.4s @ 150 BPM), matching original
  assert(Math.abs(rt1.timing.bars[1].time - origTiming.bars[1].time) < 0.005);
  const gNotes = perf => perf.filter(e => e.s >= 0 && e.s <= 5 && e.f != null);
  const origN = gNotes(origPerf), rt1N = gNotes(rt1.perf);
  assert.strictEqual(rt1N.length, origN.length);
  assert(Math.abs(rt1N[1].beat - origN[1].beat) < 0.01, `Bar 2 performance onset ${rt1N[1].beat} !== ${origN[1].beat}`);

  // Second round-trip preserves non-onset tempo idempotently
  const rt2 = roundTripMusicXML(rt1.project);
  assert(Math.abs(rt2.timing.time - origTiming.time) < 0.005, `RT2 duration drift: ${rt2.timing.time}`);
  assert(rt2.project.bars[0].tempo.some(([tx, tv]) => tx === 480 && Math.abs(tv - 150) < 0.01));
});

test('multiple non-onset tempos in one whole note, empty bar tempo, and 3/4 mid-bar tempo', () => {
  const p = core.blank();
  p.bpm = p.base = 100;
  p.bars = [core.bar(4, 4), core.bar(4, 4), core.bar(3, 4)];
  p.bars[0].tempo = [[480, 150], [1920, 80], [2880, 120]];
  p.bars[0].cols[0] = mkCol([[0, 0, { len: 3840 }]]);
  // Bar 1: completely empty measure with mid-bar tempo change at tick 960
  p.bars[1].tempo = [[960, 140]];
  // Bar 2: 3/4 measure (2880 ticks) with non-onset tempo change at tick 480
  p.bars[2].tempo = [[480, 90]];
  p.bars[2].cols[0] = mkCol([[0, 3, { len: 2880 }]]);
  core.syncActiveTrack(p);

  const origTime = core.timing(p).time;
  const rt1 = roundTripMusicXML(p);
  const rt2 = roundTripMusicXML(rt1.project);

  assert(Math.abs(rt1.timing.time - origTime) < 0.005, `RT1 time ${rt1.timing.time} !== ${origTime}`);
  assert(Math.abs(rt2.timing.time - origTime) < 0.005, `RT2 time ${rt2.timing.time} !== ${origTime}`);
  assert(rt1.project.bars[0].tempo.some(([x, v]) => x === 480 && v === 150));
  assert(rt1.project.bars[0].tempo.some(([x, v]) => x === 1920 && v === 80));
  assert(rt1.project.bars[0].tempo.some(([x, v]) => x === 2880 && v === 120));
  assert(rt1.project.bars[1].tempo.some(([x, v]) => x === 960 && v === 140));
  assert(rt1.project.bars[2].tempo.some(([x, v]) => x === 480 && v === 90));
});

// ---------------------------------------------------------------------------
// 3. Paired technical notations (H/P, slides, ties, harmonics, bends, etc.)
// ---------------------------------------------------------------------------
console.log('\n[3] Paired technical notations (H/P, slides, ties, harmonics, bends, vibrato, mute)');

test('H/P, chained H-P-H, cross-bar H/P, shift slide, legato slide, and cross-bar tie round-trip with start/stop pairing', () => {
  const p = core.blank();
  p.title = 'Paired Notations Test';
  p.bpm = p.base = 100;
  p.bars = [core.bar(4, 4), core.bar(4, 4), core.bar(4, 4)];

  // Bar 0: Chained 1 H 3 P 1 H 5 + cross-bar H origin (f2 @ 3360)
  p.bars[0].cols[0] = mkCol([[0, 1, { len: 480 }]]);
  p.bars[0].cols[480] = mkCol([[0, 3, { len: 480, link: 'hammer', legato: true }]]);
  p.bars[0].cols[960] = mkCol([[0, 1, { len: 480, link: 'pull', legato: true }]]);
  p.bars[0].cols[1440] = mkCol([[0, 5, { len: 480, link: 'hammer', legato: true }]]);
  p.bars[0].cols[3360] = mkCol([[0, 2, { len: 480 }]]);

  // Bar 1: Cross-bar H dest (f4 @ 0) + cross-bar P origin (f5 @ 3360),
  //        Shift Slide (5 -> 7 @ 480->960), Legato Slide (7 -> 9 @ 1440->1920),
  //        Cross-bar Tie on string 5 (len 1920 @ 2880 -> 960 in bar 1 + 960 in bar 2)
  p.bars[1].cols[0] = mkCol([[0, 4, { len: 480, link: 'hammer', legato: true }]]);
  p.bars[1].cols[480] = mkCol([[0, 5, { len: 480, slide: 2, slideLegato: false }]]);
  p.bars[1].cols[960] = mkCol([[0, 7, { len: 480 }]]);
  p.bars[1].cols[1440] = mkCol([[0, 7, { len: 480, slide: 2, slideLegato: true }]]);
  p.bars[1].cols[1920] = mkCol([[0, 9, { len: 480, glideIn: true }]]);
  p.bars[1].cols[2880] = mkCol([[5, 0, { len: 1920 }]]);
  p.bars[1].cols[3360] = mkCol([[0, 5, { len: 480 }]]);

  // Bar 2: Cross-bar P dest (f2 @ 0) + intra-bar non-standard tied note (len 1200 @ 1920)
  p.bars[2].cols[0] = mkCol([[0, 2, { len: 480, link: 'pull', legato: true }]]);
  p.bars[2].cols[1920] = mkCol([[1, 3, { len: 1200 }]]);
  core.syncActiveTrack(p);

  const rt1 = roundTripMusicXML(p);

  // Verify balanced XML start/stop tags
  const count = re => (rt1.xml.match(re) || []).length;
  assert.strictEqual(count(/<hammer-on type="start"/g), 3, '3 hammer-on starts (2 chained + 1 cross-bar)');
  assert.strictEqual(count(/<hammer-on type="stop"/g), 3, '3 hammer-on stops');
  assert.strictEqual(count(/<pull-off type="start"/g), 2, '2 pull-off starts (1 chained + 1 cross-bar)');
  assert.strictEqual(count(/<pull-off type="stop"/g), 2, '2 pull-off stops');
  assert.strictEqual(count(/<slide type="start"/g), 2, '2 slide starts (1 shift + 1 legato)');
  assert.strictEqual(count(/<slide type="stop"/g), 2, '2 slide stops');
  assert.strictEqual(count(/<slur type="start"/g), 6, '6 slur starts (5 H/P + 1 legato slide; NOT shift slide)');
  assert.strictEqual(count(/<slur type="stop"/g), 6, '6 slur stops');
  assert.strictEqual(count(/<tie type="start"\/>/g), 2, '2 tie starts (1 cross-bar + 1 intra-bar 1200)');
  assert.strictEqual(count(/<tie type="stop"\/>/g), 2, '2 tie stops');
  assert.strictEqual(count(/<tied type="start"\/>/g), 2, '2 tied notation starts');
  assert.strictEqual(count(/<tied type="stop"\/>/g), 2, '2 tied notation stops');

  // Verify re-imported Genmu model fields (RT1 & RT2)
  for (const [label, res] of [['RT1', rt1], ['RT2', roundTripMusicXML(rt1.project)]]) {
    const [b0, b1, b2] = res.project.bars;
    assert.strictEqual(b0.cols[480].fx[0].link, 'hammer', `${label} bar0 480 H`);
    assert.strictEqual(b0.cols[960].fx[0].link, 'pull', `${label} bar0 960 P`);
    assert.strictEqual(b0.cols[1440].fx[0].link, 'hammer', `${label} bar0 1440 H`);
    assert.strictEqual(b1.cols[0].fx[0].link, 'hammer', `${label} cross-bar H`);
    assert.strictEqual(b2.cols[0].fx[0].link, 'pull', `${label} cross-bar P`);

    // Shift slide: slide=+2, slideLegato=false, destination has no glideIn
    assert.strictEqual(b1.cols[480].fx[0].slide, 2, `${label} shift slide delta`);
    assert.strictEqual(b1.cols[480].fx[0].slideLegato, false, `${label} shift slide is NOT legato`);
    assert.strictEqual(!!b1.cols[960].fx[0].glideIn, false, `${label} shift slide dest has no glideIn`);

    // Legato slide: slide=+2, slideLegato=true, destination has glideIn=true
    assert.strictEqual(b1.cols[1440].fx[0].slide, 2, `${label} legato slide delta`);
    assert.strictEqual(b1.cols[1440].fx[0].slideLegato, true, `${label} legato slide is legato`);
    assert.strictEqual(b1.cols[1920].fx[0].glideIn, true, `${label} legato slide dest has glideIn`);

    // Ties: cross-bar 1920 and intra-bar 1200
    assert.strictEqual(b1.cols[2880].fx[5].len, 1920, `${label} cross-bar tie preserves 1920`);
    assert.strictEqual(b2.cols[1920].fx[1].len, 1200, `${label} intra-bar tie preserves 1200`);
  }

  // Verify performanceNotesAll() recognizes legato slide path
  const slidePerf = rt1.perf.find(e => e.s === 0 && e.f === 7 && e.path && e.path.length > 0);
  assert(slidePerf, 'performanceNotesAll() must preserve legato slide trajectory after MusicXML round-trip');
});

test('simultaneous 2-string H/P, polyphonic gap-reserved H/P, harmonics (NH & AH), bends, vibrato, dead, palm mute, let ring, tap', () => {
  const p = core.blank();
  p.bpm = p.base = 100;
  p.bars = [core.bar(4, 4), core.bar(4, 4)];

  // Bar 0: Simultaneous 2-string H under sustained bass 1920 + H across rest gap overlapped by string 2
  p.bars[0].cols[0] = mkCol([[0, 1, { len: 480 }], [1, 2, { len: 480 }], [5, 0, { len: 1920 }]]);
  p.bars[0].cols[480] = mkCol([
    [0, 3, { len: 480, link: 'hammer', legato: true }],
    [1, 4, { len: 480, link: 'hammer', legato: true }]
  ]);
  p.bars[0].cols[960] = mkCol([[0, 1, { len: 480, link: 'pull', legato: true }]]);
  p.bars[0].cols[1440] = mkCol([[2, 5, { len: 960 }]]);
  p.bars[0].cols[1920] = mkCol([[0, 3, { len: 480, link: 'hammer', legato: true }]]);

  // Bar 1: NH, 2 simultaneous AH, bend+release, vibrato (followed by non-vib note), dead + palm mute, let ring, tap
  p.bars[1].cols[0] = mkCol([[0, 12, { len: 480, harmonicType: 1, pitch: 76, touch: 12 }]]);
  p.bars[1].cols[480] = mkCol([
    [0, 2, { len: 480, harmonicType: 2, pitch: 78, touch: 14 }],
    [1, 3, { len: 480, harmonicType: 2, pitch: 74, touch: 15 }]
  ]);
  p.bars[1].cols[960] = mkCol([[0, 7, { len: 480, bend: [[0, 0], [0.5, 200], [1, 0]], vib: true }]]);
  p.bars[1].cols[1440] = mkCol([[0, 5, { len: 480, vib: false }]]); // must NOT inherit vibrato!
  p.bars[1].cols[1920] = mkCol([[0, 3, { len: 480, dead: true }], [5, 0, { len: 480, mute: true }]]);
  p.bars[1].cols[2400] = mkCol([[4, 0, { len: 0, writtenRing: true }]]);
  p.bars[1].cols[2880] = mkCol([[0, 12, { len: 480, link: 'tap', legato: true }]]);
  core.syncActiveTrack(p);

  const rt1 = roundTripMusicXML(p);

  // Verify paired wavy-line start/stop and per-note palm mute & artificial harmonic tags
  assert(rt1.xml.includes('<wavy-line type="start" number="1"/><wavy-line type="stop" number="1"/>'));
  assert(rt1.xml.includes('<play><mute>palm</mute></play>'));
  assert(rt1.xml.includes('<harmonic><artificial/><base-pitch/></harmonic>'));
  assert(rt1.xml.includes('<harmonic><artificial/><touching-pitch/></harmonic>'));
  assert(rt1.xml.includes('<tied type="let-ring"/>'));

  const [b0, b1] = rt1.project.bars;
  assert.strictEqual(b0.cols[480].fx[0].link, 'hammer');
  assert.strictEqual(b0.cols[480].fx[1].link, 'hammer');
  assert.strictEqual(b0.cols[960].fx[0].link, 'pull');
  assert.strictEqual(b0.cols[1920].fx[0].link, 'hammer', 'H/P across rest gap with overlapping voice preserved');
  assert.strictEqual(b0.cols[0].fx[5].len, 1920, 'Sustained bass duration preserved alongside H/P');

  // NH & simultaneous AH
  assert.strictEqual(b1.cols[0].fx[0].harmonicType, 1);
  assert.strictEqual(b1.cols[0].fx[0].pitch, 76);
  assert.strictEqual(b1.cols[480].fx[0].harmonicType, 2);
  assert.strictEqual(b1.cols[480].fx[0].pitch, 78);
  assert.strictEqual(b1.cols[480].fx[1].harmonicType, 2);
  assert.strictEqual(b1.cols[480].fx[1].pitch, 74);

  // Bend + Vibrato isolation
  assert(Array.isArray(b1.cols[960].fx[0].bend) && b1.cols[960].fx[0].bend.length >= 2);
  assert.strictEqual(Math.max(...b1.cols[960].fx[0].bend.map(pt => pt[1])), 200);
  assert.strictEqual(b1.cols[960].fx[0].vib, true);
  assert.strictEqual(b1.cols[1440].fx[0].vib, false, 'Vibrato must NOT leak onto following note');

  // Dead note, Palm Mute, Let Ring, Tap
  assert.strictEqual(b1.cols[1920].fx[0].dead, true);
  assert.strictEqual(b1.cols[1920].fx[0].mute, false);
  assert.strictEqual(b1.cols[1920].fx[5].mute, true);
  assert.strictEqual(b1.cols[1920].fx[5].dead, false);
  assert.strictEqual(b1.cols[2400].fx[4].len, 0);
  assert.strictEqual(b1.cols[2400].fx[4].writtenRing, true);
  assert.strictEqual(b1.cols[2880].fx[0].link, 'tap');
});

// ---------------------------------------------------------------------------
// 4. Independent per-string durations inside the same chord (multi-voice)
// ---------------------------------------------------------------------------
console.log('\n[4] Independent per-string chord durations (multi-voice MusicXML)');

test('simultaneous chord notes (240 vs 960) and bass 1920 + moving treble 480s preserve independent fx[s].len', () => {
  const p = core.blank();
  p.title = 'Polyphonic Fingerstyle Test';
  p.bpm = p.base = 100;
  p.bars = [core.bar(4, 4), core.bar(4, 4), core.bar(4, 4)];

  // Bar 0: Same beat has string 0 (240 = 16th) and string 5 (960 = quarter)
  p.bars[0].cols[0] = mkCol([[0, 0, { len: 240 }], [5, 0, { len: 960 }]]);

  // Bar 1: Bass 1920 (half) under moving treble 480s (eighths)
  p.bars[1].cols[0] = mkCol([[0, 0, { len: 480 }], [5, 3, { len: 1920 }]]);
  p.bars[1].cols[480] = mkCol([[0, 1, { len: 480 }]]);
  p.bars[1].cols[960] = mkCol([[0, 3, { len: 480 }]]);
  p.bars[1].cols[1440] = mkCol([[0, 1, { len: 480 }]]);
  p.bars[1].cols[1920] = mkCol([[0, 0, { len: 960 }], [5, 0, { len: 1920 }]]);
  p.bars[1].cols[2880] = mkCol([[0, 3, { len: 960 }]]);

  // Bar 2: Single-voice homophonic bar (must NOT emit <backup> or <voice>2</voice>)
  p.bars[2].cols[0] = mkCol([[0, 0, { len: 960 }], [5, 0, { len: 960 }]]);
  p.bars[2].cols[960] = mkCol([[0, 2, { len: 960 }], [5, 2, { len: 960 }]]);
  core.syncActiveTrack(p);

  const rt1 = roundTripMusicXML(p);
  assert(rt1.xml.includes('<backup><duration>3840</duration></backup>'), 'Polyphonic bars must emit <backup>');
  assert(rt1.xml.includes('<voice>2</voice>'), 'Polyphonic bars must emit <voice>2</voice>');

  // Verify Bar 2 measure XML stays single-voice
  const m3 = rt1.xml.match(/<measure number="3">[\s\S]*?<\/measure>/)[0];
  assert(!m3.includes('<backup>'), 'Homophonic measure 3 must not emit unnecessary <backup>');
  assert(!m3.includes('<voice>2</voice>'), 'Homophonic measure 3 must stay single-voice');

  for (const [label, res] of [['RT1', rt1], ['RT2', roundTripMusicXML(rt1.project)]]) {
    const [b0, b1, b2] = res.project.bars;
    assert.strictEqual(b0.cols[0].fx[0].len, 240, `${label} bar0 s0 must preserve 240`);
    assert.strictEqual(b0.cols[0].fx[5].len, 960, `${label} bar0 s5 must preserve 960`);
    assert(!(b0.stops || []).includes(240), `${label} bar0 must not insert premature stop at 240 over ringing bass`);

    assert.strictEqual(b1.cols[0].fx[0].len, 480, `${label} bar1 [0] treble 480`);
    assert.strictEqual(b1.cols[0].fx[5].len, 1920, `${label} bar1 [0] bass 1920`);
    assert.strictEqual(b1.cols[480].fx[0].len, 480, `${label} bar1 [480] treble 480`);
    assert.strictEqual(b1.cols[960].fx[0].len, 480, `${label} bar1 [960] treble 480`);
    assert.strictEqual(b1.cols[1440].fx[0].len, 480, `${label} bar1 [1440] treble 480`);
    assert.strictEqual(b1.cols[1920].fx[0].len, 960, `${label} bar1 [1920] treble 960`);
    assert.strictEqual(b1.cols[1920].fx[5].len, 1920, `${label} bar1 [1920] bass 1920`);
    assert.strictEqual(b1.cols[2880].fx[0].len, 960, `${label} bar1 [2880] treble 960`);
    assert.strictEqual(core.barSummary(b1).status, 'ok', `${label} bar1 rhythm summary must be ok`);

    assert.strictEqual(b2.cols[0].fx[0].len, 960, `${label} bar2 homophonic s0 960`);
    assert.strictEqual(b2.cols[0].fx[5].len, 960, `${label} bar2 homophonic s5 960`);
  }
});

test('non-standard tied polyphony (240 vs 1200), triplet polyphony (320 vs 960), cross-bar polyphony, and exampleDuo() 3-voice round-trip', () => {
  const p = core.blank();
  p.bpm = p.base = 100;
  p.bars = [core.bar(4, 4), core.bar(4, 4)];
  p.bars[0].cols[0] = mkCol([[0, 0, { len: 240 }], [5, 0, { len: 1200 }]]);
  p.bars[0].cols[1920] = mkCol([[0, 2, { len: 320 }], [5, 3, { len: 960 }]]);
  p.bars[0].cols[2880] = mkCol([[0, 0, { len: 480 }], [4, 0, { len: 1920 }]]);
  p.bars[1].cols[1920] = mkCol([[0, 0, { len: 240 }], [5, 0, { len: 0, writtenRing: true }]]);
  core.syncActiveTrack(p);

  const rt1 = roundTripMusicXML(p);
  const rt2 = roundTripMusicXML(rt1.project);
  for (const [label, res] of [['RT1', rt1], ['RT2', rt2]]) {
    const [b0, b1] = res.project.bars;
    assert.strictEqual(b0.cols[0].fx[0].len, 240, `${label} 240 vs 1200 (s0)`);
    assert.strictEqual(b0.cols[0].fx[5].len, 1200, `${label} 240 vs 1200 (s5)`);
    assert.strictEqual(b0.cols[1920].fx[0].len, 320, `${label} 320 vs 960 (s0)`);
    assert.strictEqual(b0.cols[1920].fx[5].len, 960, `${label} 320 vs 960 (s5)`);
    assert.strictEqual(b0.cols[2880].fx[0].len, 480, `${label} cross-bar 480 vs 1920 (s0)`);
    assert.strictEqual(b0.cols[2880].fx[4].len, 1920, `${label} cross-bar 480 vs 1920 (s4)`);
    assert.strictEqual(b1.cols[1920].fx[0].len, 240, `${label} 240 vs let-ring (s0)`);
    assert.strictEqual(b1.cols[1920].fx[5].len, 0, `${label} 240 vs let-ring (s5 len=0)`);
    assert.strictEqual(b1.cols[1920].fx[5].writtenRing, true, `${label} 240 vs let-ring (s5 writtenRing)`);
  }

  // Real built-in multi-track fingerstyle showcase: exampleDuo()
  const duo = core.exampleDuo();
  const d1 = roundTripMusicXML(duo);
  const d2 = roundTripMusicXML(d1.project);
  for (const [label, res] of [['Duo RT1', d1], ['Duo RT2', d2]]) {
    assert.strictEqual(res.project.bars.length, 8, `${label} bar count`);
    assert.strictEqual(res.project.bars[0].cols[0].fx[4].len, 1920, `${label} bar0 bass 1920`);
    assert.strictEqual(res.project.bars[0].cols[0].fx[2].len, 960, `${label} bar0 mid 960`);
    assert.strictEqual(res.project.bars[0].cols[0].fx[0].len, 1440, `${label} bar0 treble 1440`);
    assert.strictEqual(res.project.bars[0].cols[3360].fx[1].link, 'hammer', `${label} bar0 hammer-on`);
    assert.strictEqual(res.project.bars[4].cols[0].fx[0].slide, 2, `${label} bar4 legato slide`);
    assert.strictEqual(res.project.bars[4].cols[0].fx[0].slideLegato, true, `${label} bar4 slideLegato`);
    assert.strictEqual(res.project.bars[4].cols[960].fx[0].glideIn, true, `${label} bar4 glideIn`);
    assert.deepStrictEqual([0, 1, 2].map(s => res.project.bars[7].cols[1920].fx[s].harmonicType), [1, 1, 1], `${label} bar7 NH chord`);
  }
});

test('per-string fx.rightTap, tapH, L.H. tap, plain pluck, and whole-column R.H.T. round-trip 3x cleanly in MusicXML 4.0', () => {
  const p = core.blank();
  p.bpm = p.base = 100;
  p.bars = [core.bar(4, 4)];
  p.bars[0].cols[0] = mkCol([[4, 3, { len: 1920 }]]);
  p.bars[0].cols[960] = mkCol([
    [0, 17, { len: 960, rightTap: true }],
    [1, 12, { len: 960, tapH: true, harmonicType: 1, pitch: 59 + 12 }],
    [3, 7, { len: 960, link: 'tap', legato: true }],
    [5, 5, { len: 960 }],
  ]);
  p.bars[0].cols[1920] = {
    ...mkCol([[0, 12, { len: 1920 }], [1, 12, { len: 1920 }]]),
    rightTap: true,
  };
  core.syncActiveTrack(p);

  const rt1 = roundTripMusicXML(p);
  const rt2 = roundTripMusicXML(rt1.project);
  const rt3 = roundTripMusicXML(rt2.project);

  assert(rt1.xml.includes('R.H.T.1'), 'MusicXML must emit string-qualified R.H.T.1 for partial R.H.T. beat');
  assert(rt1.xml.includes('>R.H.T.<'), 'MusicXML must emit plain R.H.T. for whole-column R.H.T. beat');

  for (const [label, res] of [['RT1', rt1], ['RT2', rt2], ['RT3', rt3]]) {
    const cMix = res.project.bars[0].cols[960];
    assert.strictEqual(cMix.rightTap, undefined, `${label} partial R.H.T. must not set c.rightTap`);
    assert.strictEqual(core.isStringRightTap(cMix, 0), true, `${label} S1 must be rightTap`);
    assert.strictEqual(core.isStringRightTap(cMix, 1), false, `${label} S2 must not be rightTap`);
    assert.strictEqual(core.isStringRightTap(cMix, 3), false, `${label} S4 must not be rightTap`);
    assert.strictEqual(core.isStringRightTap(cMix, 5), false, `${label} S6 must not be rightTap`);
    assert.strictEqual(core.isStringTapH(cMix, 1), true, `${label} S2 must remain tapH`);
    assert.strictEqual(core.isStringTapH(cMix, 5), false, `${label} S6 must not inherit tapH`);
    assert.strictEqual(cMix.fx[3].link, 'tap', `${label} S4 must remain L.H. tap`);
    assert.strictEqual(cMix.fx[5].link, undefined, `${label} S6 must not inherit <tap/> from S4`);
    assert.strictEqual(cMix.fx[0].link, undefined, `${label} S1 must not inherit <tap/> from S4`);

    const cWhole = res.project.bars[0].cols[1920];
    assert.strictEqual(cWhole.rightTap, true, `${label} whole-column R.H.T. must survive`);
    assert.strictEqual(core.isWholeColumnRightTap(cWhole), true);
  }
  assert.deepStrictEqual(rt1.project.bars, rt2.project.bars, 'MusicXML RT1 === RT2');
  assert.deepStrictEqual(rt2.project.bars, rt3.project.bars, 'MusicXML RT2 === RT3');
});

test('per-string right-hand fingering <pluck>p/i/m/a/c</pluck> round-trips 3x cleanly alongside <fingering> and supports uppercase import', () => {
  const p = core.blank();
  p.bpm = p.base = 100;
  p.bars = [core.bar(4, 4)];
  p.bars[0].cols[0] = mkCol([
    [5, 0, { len: 960, rhFinger: 0 }],
    [3, 2, { len: 960, finger: 2, rhFinger: 1 }],
    [2, 0, { len: 960, rhFinger: 2 }],
    [1, 1, { len: 960, finger: 1, rhFinger: 3 }],
    [0, 3, { len: 960, finger: 4, rhFinger: 4 }],
  ]);
  p.bars[0].cols[960] = mkCol([[0, 0, { len: 960 }]]);
  core.syncActiveTrack(p);

  const rt1 = roundTripMusicXML(p);
  const rt2 = roundTripMusicXML(rt1.project);
  const rt3 = roundTripMusicXML(rt2.project);

  for (const ch of ['p', 'i', 'm', 'a', 'c']) {
    assert(rt1.xml.includes(`<pluck>${ch}</pluck>`), `MusicXML must emit <pluck>${ch}</pluck>`);
  }
  for (const [label, res] of [['RT1', rt1], ['RT2', rt2], ['RT3', rt3]]) {
    const c0 = res.project.bars[0].cols[0];
    assert.strictEqual(c0.fx[5].rhFinger, 0, `${label} p`);
    assert.strictEqual(c0.fx[3].rhFinger, 1, `${label} i`);
    assert.strictEqual(c0.fx[3].finger, 2, `${label} LH 2`);
    assert.strictEqual(c0.fx[2].rhFinger, 2, `${label} m`);
    assert.strictEqual(c0.fx[1].rhFinger, 3, `${label} a`);
    assert.strictEqual(c0.fx[1].finger, 1, `${label} LH 1`);
    assert.strictEqual(c0.fx[0].rhFinger, 4, `${label} c`);
    assert.strictEqual(c0.fx[0].finger, 4, `${label} LH 4`);
    assert.strictEqual(res.project.bars[0].cols[960].fx[0].rhFinger, undefined, `${label} unset stays undefined`);
  }

  // Case-insensitive uppercase <pluck>P/I/M/A/C</pluck> import
  const upperXml = rt1.xml.replace(/<pluck>([pimac])<\/pluck>/g, (_, c) => `<pluck>${c.toUpperCase()}</pluck>`);
  const upperScore = alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(upperXml, 'utf8'), new alphaTab.Settings());
  const upperProj = core.fromGPProject(upperScore, { name: 'UpperPluck' });
  assert.strictEqual(upperProj.bars[0].cols[0].fx[5].rhFinger, 0);
  assert.strictEqual(upperProj.bars[0].cols[0].fx[3].rhFinger, 1);
  assert.strictEqual(upperProj.bars[0].cols[0].fx[2].rhFinger, 2);
  assert.strictEqual(upperProj.bars[0].cols[0].fx[1].rhFinger, 3);
  assert.strictEqual(upperProj.bars[0].cols[0].fx[0].rhFinger, 4);
});

test('per-string Sul Tasto (fx.zone="tasto") round-trips 3x cleanly alongside Sul Ponticello in MusicXML 4.0', () => {
  const p = core.blank();
  p.bpm = p.base = 100;
  p.bars = [core.bar(4, 4)];
  p.bars[0].cols[0] = mkCol([
    [0, 5, { len: 960, zone: 'tasto' }],
    [1, 3, { len: 960, zone: 'bridge' }],
    [5, 0, { len: 960 }],
  ]);
  p.bars[0].cols[960] = mkCol([[0, 7, { len: 960, zone: 'tasto', vib: true }]]);
  core.syncActiveTrack(p);

  const rt1 = roundTripMusicXML(p);
  const rt2 = roundTripMusicXML(rt1.project);
  const rt3 = roundTripMusicXML(rt2.project);
  assert(rt1.xml.includes('弦区1:指,2:桥'), 'MusicXML must emit canonical 弦区1:指,2:桥 marker');
  for (const [label, res] of [['RT1', rt1], ['RT2', rt2], ['RT3', rt3]]) {
    assert.strictEqual(res.project.bars[0].cols[0].fx[0].zone, 'tasto', `${label} s0 tasto`);
    assert.strictEqual(res.project.bars[0].cols[0].fx[1].zone, 'bridge', `${label} s1 bridge`);
    assert.strictEqual(res.project.bars[0].cols[0].fx[5].zone, undefined, `${label} s5 normal`);
    assert.strictEqual(res.project.bars[0].cols[960].fx[0].zone, 'tasto', `${label} beat2 tasto`);
    assert.strictEqual(res.project.bars[0].cols[960].fx[0].vib, true, `${label} beat2 vib`);
  }
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
