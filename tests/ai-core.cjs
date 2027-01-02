'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  loadGenmuCore,
  loadScoreFile,
  saveScoreFile,
  createBlankScore,
  inspectZipArchive,
  midiToNoteName,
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
const {
  readWav,
  createRenderer,
  MAX_WAV_BYTES,
  MAX_RENDER_DURATION_SEC,
  MAX_PAD_TAIL_SEC,
} = require('../packages/ai/render-offline.js');

const REPO_ROOT = path.resolve(__dirname, '..');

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

console.log('=== Genmu AI Core Tests ===\n');

// ---------------------------------------------------------------------------
// 1. packages/ai/runtime.js
// ---------------------------------------------------------------------------
console.log('[1] runtime.js');

test('loadGenmuCore returns cached singleton with all required core exports', () => {
  const core1 = loadGenmuCore();
  const core2 = loadGenmuCore();
  assert.strictEqual(core1, core2, 'loadGenmuCore must cache singleton');

  const requiredFns = [
    'blank', 'bar', 'column', 'validate', 'ensureMultiTrack', 'activeTrackOf',
    'selectTrack', 'syncActiveTrack', 'effectiveCapoAt', 'normalizeCapos',
    'formatCapoLabel', 'capoSpecFromArray', 'timing', 'barSummary',
    'writeBeat', 'beatAt', 'hasPitch', 'pitch', 'fromGPProject',
    'exportMusicXML', 'arrangeAll', 'performanceNotes',
  ];
  for (const fn of requiredFns) {
    assert.strictEqual(typeof core1[fn], 'function', `Missing function export: ${fn}`);
  }
  assert(Array.isArray(core1.CAPO_PRESETS) && core1.CAPO_PRESETS.length >= 6);
  assert(core1.TUNINGS && Array.isArray(core1.TUNINGS.DADGAD));
  assert.deepStrictEqual(core1.std, [64, 59, 55, 50, 45, 40]);
});

test('createBlankScore produces valid genmu2 projects with tuning/capo/spider-capo/timeSig', () => {
  const p1 = createBlankScore();
  assert.strictEqual(p1.format, 'genmu2');
  assert.strictEqual(p1.title, 'Untitled');
  assert.strictEqual(p1.bpm, 100);
  assert.strictEqual(p1.bars.length, 4);
  assert.strictEqual(p1.bars[0].len, 3840);
  assert.deepStrictEqual(p1.tuning, [64, 59, 55, 50, 45, 40]);

  const p2 = createBlankScore({
    title: 'Spider Etude',
    bpm: 112,
    tuning: 'DADGAD',
    capos: [0, 0, 2, 2, 2, 0],
    bars: 8,
    timeSig: [3, 4],
  });
  assert.strictEqual(p2.format, 'genmu2');
  assert.strictEqual(p2.title, 'Spider Etude');
  assert.strictEqual(p2.bpm, 112);
  assert.deepStrictEqual(p2.tuning, [62, 57, 55, 50, 45, 38]);
  assert.strictEqual(p2.capo, 0);
  assert.deepStrictEqual(p2.capos, [0, 0, 2, 2, 2, 0]);
  assert.strictEqual(p2.bars.length, 8);
  assert.strictEqual(p2.bars[0].n, 3);
  assert.strictEqual(p2.bars[0].d, 4);
  assert.strictEqual(p2.bars[0].len, 2880);
});

test('loadScoreFile upgrades legacy genmu1 .genmu.json -> genmu2 and schedules events headlessly', () => {
  const core = loadGenmuCore();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genmu-ai-legacy-'));
  try {
    // Build a synthetic legacy genmu1 JSON file (no tracks[] array)
    const legacy = core.example();
    delete legacy.tracks;
    delete legacy.activeTrack;
    legacy.format = 'genmu1';
    const legacyPath = path.join(tmpDir, 'legacy.genmu.json');
    fs.writeFileSync(legacyPath, JSON.stringify(legacy), 'utf8');

    const proj = loadScoreFile(legacyPath);
    assert.strictEqual(proj.format, 'genmu2');
    assert(Array.isArray(proj.tracks) && proj.tracks.length === 1);
    assert.strictEqual(proj.bars.length, legacy.bars.length);

    // Verify performanceNotes & arrangeAll execute headlessly on upgraded score and multi-track exampleDuo
    const tm = core.timing(proj);
    const events = core.arrangeAll(proj, tm, 0);
    assert(Array.isArray(events) && events.length > 20, 'arrangeAll should schedule events headlessly');

    const duo = core.exampleDuo();
    const duoEvents = core.arrangeAll(duo, core.timing(duo), 0);
    assert(Array.isArray(duoEvents) && duoEvents.length > 20, 'arrangeAll should schedule multi-track events');

    // If local workspace has sample .genmu.json scores, also verify real-file loading
    const scoresDir = path.join(REPO_ROOT, 'assets', 'scores');
    if (fs.existsSync(scoresDir)) {
      const sampleFile = fs.readdirSync(scoresDir).find(f => f.endsWith('.genmu.json'));
      if (sampleFile) {
        const realProj = loadScoreFile(path.join(scoresDir, sampleFile));
        assert.strictEqual(realProj.format, 'genmu2');
        assert(realProj.bars.length > 0);
        const realEvs = core.arrangeAll(realProj, core.timing(realProj), 0);
        assert(realEvs.length > 0);
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('saveScoreFile atomic write + loadScoreFile JSON & MusicXML synthetic round-trip', () => {
  const core = loadGenmuCore();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genmu-ai-core-'));
  try {
    const score = createBlankScore({ title: 'Round Trip Test', bpm: 108, tuning: 'Drop D', capo: 2, bars: 2 });
    const patched = patchBars(score, [
      { op: 'set_bar_meta', bar: 1, section: 'Intro', chordName: 'D' },
      { op: 'set_beat', bar: 1, beat: 1, len: 960, notes: [{ s: 5, f: 0 }, { s: 0, f: 2 }] },
      { op: 'set_beat', bar: 1, beat: 2, len: 960, notes: [{ s: 3, f: 0 }, { s: 1, f: 3 }] },
      { op: 'set_beat', bar: 1, beat: 3, len: 960, notes: [{ s: 2, f: 2 }] },
      { op: 'set_beat', bar: 1, beat: 4, len: 960, rest: true },
      { op: 'set_beat', bar: 2, beat: 1, len: 1920, notes: [{ s: 5, f: 0 }, { s: 0, f: 12 }] },
      { op: 'set_technique', bar: 2, beat: 1, string: 0, technique: 'nh' },
      { op: 'set_beat', bar: 2, beat: 3, len: 1920, notes: [{ s: 4, f: 0 }] },
    ]);
    assert.strictEqual(patched.ok, true, JSON.stringify(patched.errors));

    // 1) Atomic .genmu.json round-trip
    const jsonPath = path.join(tmpDir, 'roundtrip.genmu.json');
    saveScoreFile(patched.project, jsonPath);
    const dirEntries = fs.readdirSync(tmpDir);
    assert.strictEqual(dirEntries.filter(f => f.endsWith('.tmp')).length, 0, 'No leftover .tmp files');
    const reloadedJson = loadScoreFile(jsonPath);
    assert.strictEqual(reloadedJson.title, 'Round Trip Test');
    assert.deepStrictEqual(reloadedJson.tuning, [64, 59, 55, 50, 45, 38]);
    assert.strictEqual(reloadedJson.capo, 2);
    assert.strictEqual(reloadedJson.bars[0].cols[0].f[5], 0);
    assert.strictEqual(reloadedJson.bars[0].cols[0].f[0], 2);

    // 2) MusicXML export -> loadScoreFile('.musicxml') via alphaTab + fromGPProject
    const xml = core.exportMusicXML(patched.project);
    assert(xml.includes('<score-partwise'), 'exportMusicXML should produce MusicXML');
    const xmlPath = path.join(tmpDir, 'roundtrip.musicxml');
    fs.writeFileSync(xmlPath, xml, 'utf8');
    const reloadedXml = loadScoreFile(xmlPath);
    assert.strictEqual(reloadedXml.format, 'genmu2');
    assert.strictEqual(reloadedXml.bars.length, 2);
    assert.deepStrictEqual(reloadedXml.tuning, [64, 59, 55, 50, 45, 38]);
    assert.strictEqual(reloadedXml.capo, 2);
    assert.strictEqual(reloadedXml.bars[0].cols[0].f[5], 0);
    assert.strictEqual(reloadedXml.bars[0].cols[0].f[0], 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P1-1: pure Node arrangeAll emits full resonanceTrack fx.model events (example=264/31, exampleDuo=275/46, resonate=false=0)', () => {
  const core = loadGenmuCore();

  const ex = core.example();
  const exEvents = core.arrangeAll(ex, core.timing(ex));
  const exModels = exEvents.filter(e => e.fx && e.fx.model);
  assert.strictEqual(exEvents.length, 264, `Expected example() to emit 264 total events in Node, got ${exEvents.length}`);
  assert.strictEqual(exModels.length, 31, `Expected example() to emit 31 fx.model resonance events in Node, got ${exModels.length}`);

  const exNoRes = core.example();
  exNoRes.resonate = false;
  const exNoResEvents = core.arrangeAll(exNoRes, core.timing(exNoRes));
  const exNoResModels = exNoResEvents.filter(e => e.fx && e.fx.model);
  assert.strictEqual(exNoResModels.length, 0, `Expected 0 fx.model events when resonate=false, got ${exNoResModels.length}`);

  const duo = core.exampleDuo();
  const duoEvents = core.arrangeAll(duo, core.timing(duo));
  const duoModels = duoEvents.filter(e => e.fx && e.fx.model);
  assert.strictEqual(duoEvents.length, 275, `Expected exampleDuo() to emit 275 total events in Node, got ${duoEvents.length}`);
  assert.strictEqual(duoModels.length, 46, `Expected exampleDuo() to emit 46 fx.model resonance events in Node, got ${duoModels.length}`);

  const duoNoRes = core.exampleDuo();
  duoNoRes.resonate = false;
  const duoNoResEvents = core.arrangeAll(duoNoRes, core.timing(duoNoRes));
  const duoNoResModels = duoNoResEvents.filter(e => e.fx && e.fx.model);
  assert.strictEqual(duoNoResModels.length, 0, `Expected 0 fx.model events on exampleDuo when resonate=false, got ${duoNoResModels.length}`);
});

test('P1-3: multiple loadGenmuCore({ bank }) instances stay strictly isolated across resolvers and calls', () => {
  const rec = [0, 0.25, 0.05, 0, '', 5.0];
  const defaultCore = loadGenmuCore();
  const coreA = loadGenmuCore({ bank: { '0_0_1': rec } });
  const coreB = loadGenmuCore({ bank: { '0_0_2': rec } });

  // Interleaved checks on coreA, coreB, and defaultCore must never leak banks
  assert.strictEqual(coreA.getSampleResolver().isSelectable('0_0_1'), true, 'coreA must select 0_0_1');
  assert.strictEqual(coreA.getSampleResolver().isSelectable('0_0_2'), false, 'coreA must NOT see coreB 0_0_2');
  assert.strictEqual(coreB.getSampleResolver().isSelectable('0_0_2'), true, 'coreB must select 0_0_2');
  assert.strictEqual(coreB.getSampleResolver().isSelectable('0_0_1'), false, 'coreB must NOT see coreA 0_0_1');

  assert.strictEqual(coreA.DEFAULT_SAMPLE_RESOLVER.isSelectable('0_0_1'), true, 'coreA DEFAULT_SAMPLE_RESOLVER must stay bound to bankA');
  assert.strictEqual(coreA.DEFAULT_SAMPLE_RESOLVER.isSelectable('0_0_2'), false, 'coreA DEFAULT_SAMPLE_RESOLVER must NOT read bankB');
  assert.strictEqual(coreB.DEFAULT_SAMPLE_RESOLVER.isSelectable('0_0_2'), true, 'coreB DEFAULT_SAMPLE_RESOLVER must stay bound to bankB');
  assert.strictEqual(coreB.DEFAULT_SAMPLE_RESOLVER.isSelectable('0_0_1'), false, 'coreB DEFAULT_SAMPLE_RESOLVER must NOT read bankA');

  const customProf = coreA.compileInstrumentProfile({ id: 'iso-prof', hash: 'v1' }, coreA.OFFICIAL_WOOD228_PROFILE);
  assert.strictEqual(coreA.createSampleResolver(customProf).isSelectable('0_0_1'), true);
  assert.strictEqual(coreA.createSampleResolver(customProf).isSelectable('0_0_2'), false);
  assert.strictEqual(coreB.createSampleResolver(customProf).isSelectable('0_0_2'), true);
  assert.strictEqual(coreB.createSampleResolver(customProf).isSelectable('0_0_1'), false);

  // Default singleton must remain intact after constructing custom instances
  assert.strictEqual(defaultCore.getSampleResolver().isSelectable('0_0_1'), true);
  assert.strictEqual(defaultCore.getSampleResolver().isSelectable('0_0_2'), true);
  assert.strictEqual(coreA.getSampleResolver().isSelectable('0_0_2'), false);
});

test('P1-4: loading Node core adds 0 host globalThis properties and never overwrites existing globals', () => {
  const { execFileSync } = require('node:child_process');
  const script = [
    'const sentinel = function hostNormalizeAcousticsSentinel() { return "sentinel"; };',
    'globalThis.normalizeAcoustics = sentinel;',
    'const before = new Set(Object.keys(globalThis));',
    'const { loadGenmuCore } = require("./packages/ai/runtime.js");',
    'const core = loadGenmuCore();',
    'core.arrangeAll(core.example(), core.timing(core.example()));',
    'const added = Object.keys(globalThis).filter(k => !before.has(k));',
    'console.log(JSON.stringify({ added, sentinelIntact: globalThis.normalizeAcoustics === sentinel }));',
  ].join('\n');
  const stdout = execFileSync(process.execPath, ['-e', script], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const result = JSON.parse(stdout.trim().split(/\r?\n/).pop());
  assert.deepStrictEqual(result.added, [], `Loading Node core leaked host globalThis keys: ${JSON.stringify(result.added)}`);
  assert.strictEqual(result.sentinelIntact, true, 'Loading Node core overwrote pre-existing globalThis.normalizeAcoustics');
});

// ---------------------------------------------------------------------------
// 2. packages/ai/score-patch.js
// ---------------------------------------------------------------------------
console.log('\n[2] score-patch.js');

test('getScoreOverview & readBars return accurate compact views on multi-track exampleDuo', () => {
  const core = loadGenmuCore();
  const duo = core.exampleDuo();
  const ov = getScoreOverview(duo);

  assert.strictEqual(ov.format, 'genmu2');
  assert.strictEqual(ov.trackCount, 3);
  assert.strictEqual(ov.barCount, 8);
  assert.strictEqual(ov.tracks[1].capo, 5);
  assert.strictEqual(ov.tracks[2].kind, 'percussion');
  assert.deepStrictEqual(ov.sections, [{ bar: 1, name: 'A' }, { bar: 5, name: 'B' }]);
  assert.strictEqual(ov.barsSummary.length, 8);
  assert.strictEqual(ov.barsSummary[0].bar, 1);
  assert.strictEqual(ov.barsSummary[0].chordName, 'Cadd9');
  assert(ov.barsSummary[7].techniques.includes('nh'), 'Bar 8 should report nh harmonic');

  // readBars clamping & sounding pitch accuracy
  const rb = readBars(duo, { fromBar: -10, toBar: 99, trackIndex: 1 });
  assert.strictEqual(rb.trackIndex, 1);
  assert.strictEqual(rb.capo, 5);
  assert.deepStrictEqual(rb.capos, [5, 5, 5, 5, 5, 5]);
  assert.strictEqual(rb.fromBar, 1);
  assert.strictEqual(rb.toBar, 8);
  const firstNote = rb.bars[0].beats[0].notes[0];
  assert.strictEqual(firstNote.midi, rb.tuning[firstNote.s] + 5 + firstNote.f);
  assert.strictEqual(firstNote.note, midiToNoteName(firstNote.midi));

  // Verify natural harmonic pitch in bar 8 of track 0
  const rb0 = readBars(duo, { fromBar: 8, toBar: 8, trackIndex: 0 });
  const nhBeat = rb0.bars[0].beats.find(bt => bt.tick === 1920);
  assert(nhBeat && nhBeat.notes.length === 3);
  assert.strictEqual(nhBeat.notes[0].midi, 64 + 12); // E5
  assert.strictEqual(nhBeat.notes[0].note, 'E5');
});

test('patchBars atomic rollback leaves original project completely untouched on invalid op', () => {
  const base = createBlankScore({ title: 'Rollback Test', bars: 2 });
  const beforeJson = JSON.stringify(base);

  const res = patchBars(base, [
    { op: 'set_note', bar: 1, beat: 1, string: 0, fret: 3, len: 960 },
    { op: 'set_bar_meta', bar: 1, section: 'Verse' },
    { op: 'set_note', bar: 1, beat: 2, string: 0, fret: 29 }, // INVALID fret > 24
  ]);
  assert.strictEqual(res.ok, false);
  assert(Array.isArray(res.errors) && res.errors.length >= 1);
  assert.strictEqual(JSON.stringify(base), beforeJson, 'Original project MUST remain untouched');
});

test('patchBars supports all 11 op types and all 23 techniques cleanly', () => {
  let proj = createBlankScore({ title: 'Full Patch Test', bpm: 100, bars: 2 });

  // 1) set_note (beat + tick + fx.ai), delete_note, set_beat, clear_beat, set_hit
  let r = patchBars(proj, [
    { op: 'set_note', bar: 1, beat: 1, string: 5, fret: 0, len: 480, velocity: 88, ai: { conf: 0.94, alts: [{ s: 4, f: 5 }] } },
    { op: 'set_note', bar: 1, beat: 1.5, string: 0, fret: 2, len: 480 },
    { op: 'set_note', bar: 1, beat: 2, string: 0, fret: 4, len: 480 },
    { op: 'set_note', bar: 1, beat: 2.5, string: 0, fret: 2, len: 480 },
    { op: 'set_note', bar: 1, beat: 3, string: 1, fret: 3, len: 480 },
    { op: 'set_note', bar: 1, beat: 3.5, string: 1, fret: 5, len: 480 },
    { op: 'set_note', bar: 1, beat: 4, string: 2, fret: 5, len: 480 },
    { op: 'set_note', bar: 1, beat: 4.5, string: 2, fret: 7, len: 480 },
    { op: 'set_hit', bar: 1, beat: 1, kind: 'pm', velocity: 82 },
    { op: 'set_hit', bar: 1, beat: 2, kind: 'slap', velocity: 70 },
    { op: 'set_hit', bar: 1, beat: 3, kind: 'tap', velocity: 60, spot: 4, hand: 2 },
    { op: 'set_hit', bar: 1, beat: 4, kind: 'body', velocity: 74, spot: 0, hand: 1 },
    { op: 'set_hit', bar: 1, beat: 4, kind: 'none' },
  ]);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  proj = r.project;
  assert.deepStrictEqual(proj.bars[0].cols[0].fx[5].ai, { conf: 0.94, alts: [{ s: 4, f: 5 }] });
  assert.strictEqual(proj.bars[0].hits.length, 3);
  assert.strictEqual(proj.bars[0].hits[0][2], 'pm');

  // Test delete_note and clear_beat
  r = patchBars(proj, [
    { op: 'set_beat', bar: 2, beat: 1, len: 960, mode: 'down', velocity: 90, notes: [{ s: 0, f: 0 }, { s: 1, f: 1 }, { s: 2, f: 0 }], annotation: 'Strum', hits: [{ kind: 'pm', velocity: 78 }] },
    { op: 'set_beat', bar: 2, beat: 2, len: 960, rest: true },
    { op: 'set_note', bar: 2, beat: 3, string: 0, fret: 5, len: 960 },
    { op: 'delete_note', bar: 2, beat: 3, string: 0 },
    { op: 'set_note', bar: 2, beat: 4, string: 0, fret: 7, len: 960 },
    { op: 'clear_beat', bar: 2, beat: 4 },
  ]);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  proj = r.project;
  assert.strictEqual(proj.bars[1].cols[1920], undefined);
  assert.strictEqual(proj.bars[1].cols[2880], undefined);
  assert.strictEqual(proj.bars[1].annotations[0], 'Strum');

  // Test all 23 techniques
  let tp = createBlankScore({ bars: 2 });
  const techSetup = [
    { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 2, len: 480 },
    { op: 'set_note', bar: 1, tick: 480, string: 0, fret: 4, len: 480 },
    { op: 'set_note', bar: 1, tick: 960, string: 0, fret: 2, len: 480 },
    { op: 'set_note', bar: 1, tick: 1440, string: 1, fret: 3, len: 480 },
    { op: 'set_note', bar: 1, tick: 1920, string: 1, fret: 5, len: 480 },
    { op: 'set_note', bar: 1, tick: 2400, string: 1, fret: 7, len: 480 },
    { op: 'set_note', bar: 1, tick: 2880, string: 2, fret: 12, len: 480 },
    { op: 'set_note', bar: 1, tick: 3360, string: 3, fret: 5, len: 480 },
    { op: 'set_beat', bar: 2, tick: 0, len: 480, notes: [{ s: 0, f: 12 }, { s: 1, f: 12 }] },
    { op: 'set_beat', bar: 2, tick: 480, len: 480, notes: [{ s: 0, f: 0 }, { s: 1, f: 1 }, { s: 2, f: 0 }] },
    { op: 'set_beat', bar: 2, tick: 960, len: 480, notes: [{ s: 0, f: 0 }, { s: 1, f: 1 }] },
    { op: 'set_beat', bar: 2, tick: 1440, len: 480, notes: [{ s: 0, f: 0 }, { s: 1, f: 1 }] },
  ];
  const techOps = [
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'hp' }, // hammer to 480
    { op: 'set_technique', bar: 1, tick: 480, string: 0, technique: 'pull' }, // pull to 960
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'hammer', enabled: false },
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'hammer', enabled: true },
    { op: 'set_technique', bar: 1, tick: 1440, string: 1, technique: 'slide' },
    { op: 'set_technique', bar: 1, tick: 1920, string: 1, technique: 'shift' },
    { op: 'set_technique', bar: 1, tick: 1440, string: 1, technique: 'slideIn' },
    { op: 'set_technique', bar: 1, tick: 2400, string: 1, technique: 'slideOut' },
    { op: 'set_technique', bar: 1, tick: 960, string: 0, technique: 'vibrato' },
    { op: 'set_technique', bar: 1, tick: 3360, string: 3, technique: 'dead' },
    { op: 'set_technique', bar: 1, tick: 3360, string: 3, technique: 'dead', enabled: false },
    { op: 'set_technique', bar: 1, tick: 3360, string: 3, technique: 'palmMute' },
    { op: 'set_technique', bar: 1, tick: 3360, string: 3, technique: 'buzz', value: 'light' },
    { op: 'set_technique', bar: 1, tick: 2880, string: 2, technique: 'nh' },
    { op: 'set_technique', bar: 1, tick: 960, string: 0, technique: 'ah' },
    { op: 'set_technique', bar: 2, tick: 0, technique: 'th' },
    { op: 'set_technique', bar: 1, tick: 2880, string: 2, technique: 'letRing' },
    { op: 'set_technique', bar: 2, tick: 480, technique: 'ras', value: 3 },
    { op: 'set_technique', bar: 2, tick: 960, technique: 'down' },
    { op: 'set_technique', bar: 2, tick: 960, technique: 'up' },
    { op: 'set_technique', bar: 2, tick: 1440, technique: 'am' },
    { op: 'set_technique', bar: 2, tick: 1440, technique: 'amDown' },
    { op: 'set_technique', bar: 2, tick: 1920, technique: 'ta' },
    { op: 'set_technique', bar: 2, tick: 2400, technique: 'boardSlap' },
    { op: 'set_technique', bar: 2, tick: 2880, technique: 'lightMute' },
  ];
  const tr = patchBars(tp, [...techSetup, ...techOps]);
  assert.strictEqual(tr.ok, true, JSON.stringify(tr.errors));
  assert.strictEqual(tr.project.bars[0].cols[480].fx[0].link, 'hammer');
  assert.strictEqual(tr.project.bars[0].cols[960].fx[0].link, 'pull');
  assert.strictEqual(tr.project.bars[0].cols[1440].fx[1].slideLegato, true);
  assert.strictEqual(tr.project.bars[0].cols[1920].fx[1].slideLegato, false);
  assert.strictEqual(tr.project.bars[0].cols[2880].fx[2].harmonicType, 1);
  assert.strictEqual(tr.project.bars[0].cols[2880].fx[2].pitch, 55 + 12);
  assert.strictEqual(tr.project.bars[0].cols[960].fx[0].harmonicType, 2);
  assert.strictEqual(tr.project.bars[1].cols[0].tapH, true);
  assert.strictEqual(tr.project.bars[1].cols[480].roll, 3);
  assert.strictEqual(tr.project.bars[1].cols[1440].am, true);
  assert.strictEqual(tr.project.bars[1].cols[1440].mode, 'down');
  assert.strictEqual(tr.project.bars[1].cols[1920].thumb, true);
  assert.strictEqual(tr.project.bars[1].cols[2400].boardSlap, true);
  assert.strictEqual(tr.project.bars[1].cols[2880].returnStyle, 'light');

  // Test set_bar_meta, insert_bar, delete_bar, set_tuning, set_track + non-active trackIndex edit
  const sr = patchBars(proj, [
    { op: 'set_bar_meta', bar: 1, timeSig: [6, 8], tempo: 118, section: 'A', capo: [0, 0, 2, 2, 2, 0], repeatStart: true, repeatEnd: 2, ending: '1', chordName: 'Esus4' },
    { op: 'set_tuning', tuning: 'DADGAD', capo: 2 },
    { op: 'set_track', action: 'add', kind: 'percussion', name: 'Body Kit', volume: 80, pan: 10 },
    { op: 'set_track', action: 'update', trackIndex: 0, name: 'Lead Guitar', pan: -15 },
    { op: 'set_track', action: 'select', trackIndex: 0 },
    { op: 'insert_bar', afterBar: 1, count: 2, copyFromBar: 1 },
    { op: 'delete_bar', bar: 4 },
  ]);
  assert.strictEqual(sr.ok, true, JSON.stringify(sr.errors));
  assert.strictEqual(sr.project.bars.length, 3);
  assert.strictEqual(sr.project.tracks[1].bars.length, 3, 'All tracks must stay synchronized on insert/delete bar');
  assert.strictEqual(sr.project.tracks[0].name, 'Lead Guitar');
  assert.strictEqual(sr.project.tracks[1].name, 'Body Kit');
  assert.strictEqual(sr.project.activeTrack, 0);
  assert.strictEqual(sr.project.bars[0].n, 6);
  assert.strictEqual(sr.project.bars[0].d, 8);
  assert.deepStrictEqual(sr.project.bars[0].capo, [0, 0, 2, 2, 2, 0]);
  assert.deepStrictEqual(sr.project.tuning, [62, 57, 55, 50, 45, 38]);

  // Edit track 1 without switching activeTrack (0)
  const trEdit = patchBars(sr.project, [
    { op: 'set_hit', bar: 1, tick: 0, kind: 'pm', velocity: 90 },
  ], { trackIndex: 1 });
  assert.strictEqual(trEdit.ok, true, JSON.stringify(trEdit.errors));
  assert.strictEqual(trEdit.project.activeTrack, 0, 'Editing trackIndex=1 should preserve activeTrack=0');
  assert.strictEqual(trEdit.project.tracks[1].bars[0].hits[0][2], 'pm');
});

test('barId allocator bounds sequence numbers and handles >= 2**53 opaque IDs without hanging', () => {
  const core = loadGenmuCore();
  const p = createBlankScore({ bars: 5 });
  p.bars[0].id = 'b9007199254740992'; // 2**53 (would hang ++maxNum without bound)
  p.bars[1].id = 'b9007199254740991'; // Number.MAX_SAFE_INTEGER
  p.bars[2].id = 'b99999999999999999999'; // > Number.MAX_SAFE_INTEGER
  p.bars[3].id = 'b9007199254740992'; // duplicate of 2**53 ID
  delete p.bars[4].id; // missing ID
  core.validate(p);

  assert.strictEqual(p.bars[0].id, 'b9007199254740992', 'Valid opaque 2**53 bar ID must be preserved');
  assert.strictEqual(p.bars[1].id, 'b9007199254740991', 'Valid opaque MAX_SAFE_INTEGER bar ID must be preserved');
  assert.strictEqual(p.bars[2].id, 'b99999999999999999999', 'Valid opaque oversized numeric bar ID must be preserved');
  assert.strictEqual(p.bars[3].id, 'b1', 'Duplicate oversized ID must allocate bounded b1');
  assert.strictEqual(p.bars[4].id, 'b2', 'Missing ID must allocate bounded b2');
  assert.strictEqual(core.nextBarId(p), 'b3', 'nextBarId must continue bounded sequence after opaque IDs');

  // insertMasterBar on a project containing >= 2**53 IDs must mint unique bounded IDs across tracks
  core.addTrack(p, 'guitar', { name: 'Accomp', select: false });
  core.insertMasterBar(p, 0, true);
  assert.strictEqual(p.bars[0].id, 'b3', 'insertMasterBar(at=0) must mint fresh bounded b3');
  assert.strictEqual(p.bars[1].id, 'b9007199254740992', 'Existing 2**53 ID must remain intact after insertMasterBar');
  assert.deepStrictEqual(p.tracks[0].bars.map(b => b.id), p.tracks[1].bars.map(b => b.id));

  // Ceiling boundary near 1e12: b999999999999 + opaque b1000000000000 must skip collision cleanly
  const pCeil = createBlankScore({ bars: 3 });
  pCeil.bars[0].id = 'b999999999999';
  pCeil.bars[1].id = 'b1000000000000';
  delete pCeil.bars[2].id;
  core.ensureBarIds(pCeil);
  assert.deepStrictEqual(
    pCeil.bars.map(b => b.id),
    ['b999999999999', 'b1000000000000', 'b1000000000001'],
    'Allocator must skip existing opaque b1000000000000 without collision'
  );
  assert.strictEqual(core.nextBarId(pCeil), 'b1000000000002');

  // Malformed bar IDs must be rejected by validate()
  for (const badId of ['', 123, 'x'.repeat(65)]) {
    const pBad = createBlankScore({ bars: 1 });
    pBad.bars[0].id = badId;
    assert.throws(() => core.validate(pBad), `validate() must reject invalid b.id=${JSON.stringify(badId)}`);
  }
});

test('spliceMasterBars preserves surviving bar IDs when splicing clones before or after originals', () => {
  const core = loadGenmuCore();
  const p = createBlankScore({ bars: 4 });
  core.addTrack(p, 'guitar', { name: 'Track 2', select: false });
  assert.deepStrictEqual(p.tracks[0].bars.map(b => b.id), ['b1', 'b2', 'b3', 'b4']);
  assert.deepStrictEqual(p.tracks[1].bars.map(b => b.id), ['b1', 'b2', 'b3', 'b4']);

  // Single clone spliced BEFORE its original (index 1 < original index 2)
  const orig = p.bars[2];
  const origT1 = p.tracks[1].bars[2];
  assert.strictEqual(orig.id, 'b3');
  assert.strictEqual(core.spliceMasterBars(p, 1, 0, [core.clone(orig)]), true);
  assert.strictEqual(orig.id, 'b3', 'Original bar must retain its b3 ID when clone is spliced before it');
  assert.strictEqual(origT1.id, 'b3', 'Track 2 original bar must retain b3');
  assert.strictEqual(p.bars[3], orig, 'Original bar must now reside at index 3');
  assert.deepStrictEqual(p.tracks[0].bars.map(b => b.id), ['b1', 'b5', 'b2', 'b3', 'b4']);
  assert.deepStrictEqual(p.tracks[1].bars.map(b => b.id), ['b1', 'b5', 'b2', 'b3', 'b4']);

  // Batch paste multiple cloned bars BEFORE index 0 (including duplicate within batch)
  const batch = [core.clone(p.bars[2]), core.clone(p.bars[3]), core.clone(p.bars[2])];
  assert.strictEqual(core.spliceMasterBars(p, 0, 0, batch), true);
  assert.strictEqual(orig.id, 'b3', 'Original bar must retain b3 after batch splice before index 0');
  assert.deepStrictEqual(p.tracks[0].bars.map(b => b.id), ['b6', 'b7', 'b8', 'b1', 'b5', 'b2', 'b3', 'b4']);
  assert.deepStrictEqual(p.tracks[1].bars.map(b => b.id), ['b6', 'b7', 'b8', 'b1', 'b5', 'b2', 'b3', 'b4']);

  // Batch paste AFTER originals at end
  assert.strictEqual(core.spliceMasterBars(p, p.bars.length, 0, [core.clone(p.bars[3]), core.clone(orig)]), true);
  assert.strictEqual(orig.id, 'b3');
  assert.deepStrictEqual(p.tracks[0].bars.map(b => b.id), ['b6', 'b7', 'b8', 'b1', 'b5', 'b2', 'b3', 'b4', 'b9', 'b10']);
  assert.deepStrictEqual(p.tracks[1].bars.map(b => b.id), ['b6', 'b7', 'b8', 'b1', 'b5', 'b2', 'b3', 'b4', 'b9', 'b10']);

  // Replacing a deleted slot: default mints fresh ID; explicit preserveDeletedIds preserves deleted slot ID
  assert.strictEqual(core.spliceMasterBars(p, 1, 1, [core.clone(p.bars[1])]), true);
  assert.strictEqual(p.bars[1].id, 'b11', 'Replacing deleted slot without preserveDeletedIds must mint fresh ID');
  assert.strictEqual(p.tracks[1].bars[1].id, 'b11');

  const movedClone = core.clone(p.bars[1]);
  assert.strictEqual(core.spliceMasterBars(p, 1, 1, [movedClone], { preserveDeletedIds: true }), true);
  assert.strictEqual(p.bars[1].id, 'b11', 'preserveDeletedIds: true must allow preserving deleted-slot identity');
  assert.strictEqual(p.tracks[1].bars[1].id, 'b11');

  // patchBars insert_bar before original also preserves original bar IDs across tracks
  const patched = patchBars(p, [{ op: 'insert_bar', afterBar: 0, copyFromBar: 7 }]);
  assert.strictEqual(patched.ok, true, JSON.stringify(patched.errors));
  assert.strictEqual(patched.project.bars[0].id, 'b12');
  assert.strictEqual(patched.project.bars[7].id, 'b3', 'Original b3 must keep its ID after patchBars insert_bar before it');
  assert.deepStrictEqual(patched.project.tracks[0].bars.map(b => b.id), patched.project.tracks[1].bars.map(b => b.id));
});

// ---------------------------------------------------------------------------
// 3. packages/ai/fretboard-solver.js
// ---------------------------------------------------------------------------
console.log('\n[3] fretboard-solver.js');

test('validateFingering catches wide/impossible spans, spider capo physical frets, finger count, bounds, combos, sustain clip, and meter', () => {
  // Clean open C chord + valid F barre chord -> ok === true, 0 errors
  let clean = createBlankScore({ bars: 1 });
  clean = patchBars(clean, [
    { op: 'set_beat', bar: 1, tick: 0, len: 1920, notes: [{ s: 4, f: 3 }, { s: 3, f: 2 }, { s: 2, f: 0 }, { s: 1, f: 1 }, { s: 0, f: 0 }] },
    { op: 'set_beat', bar: 1, tick: 1920, len: 1920, notes: [{ s: 5, f: 1 }, { s: 4, f: 3 }, { s: 3, f: 3 }, { s: 2, f: 2 }, { s: 1, f: 1 }, { s: 0, f: 1 }] },
  ]).project;
  const vClean = validateFingering(clean);
  assert.strictEqual(vClean.ok, true, JSON.stringify(vClean.issues));
  assert.strictEqual(vClean.errorCount, 0);
  assert.strictEqual(vClean.warningCount, 0);
  assert.strictEqual(vClean.score, 100);

  // Spider capo physical fret test: capos [0,0,2,2,2,0]
  // Relative frets: s=0 f=1 (phys 1) + s=2 f=5 (phys 7) -> rel span=4, phys span=6 => IMPOSSIBLE_SPAN!
  // Also s=0 f=5 (phys 5) + s=2 f=1 (phys 3) -> phys span=2 => OK!
  let spider = createBlankScore({ capos: [0, 0, 2, 2, 2, 0], bars: 1 });
  spider = patchBars(spider, [
    { op: 'set_beat', bar: 1, tick: 0, len: 1920, notes: [{ s: 0, f: 1 }, { s: 2, f: 5 }] },
    { op: 'set_beat', bar: 1, tick: 1920, len: 1920, notes: [{ s: 0, f: 5 }, { s: 2, f: 1 }, { s: 5, f: 0 }] },
  ]).project;
  const vSpider = validateFingering(spider);
  assert.strictEqual(vSpider.ok, false);
  const impSpan = vSpider.issues.find(i => i.code === 'IMPOSSIBLE_SPAN' && i.tick === 0);
  assert(impSpan && impSpan.severity === 'error', 'Must catch spider capo physical span 7-1=6 as IMPOSSIBLE_SPAN');
  assert(impSpan.suggestion && impSpan.suggestion.length > 10);
  assert(!vSpider.issues.some(i => i.tick === 1920 && (i.code === 'IMPOSSIBLE_SPAN' || i.code === 'WIDE_SPAN')),
    'Physical span 5-3=2 on spider capo must be playable');

  // Open string + natural harmonic ignored in span check; span == 5 triggers WIDE_SPAN warning
  let wide = createBlankScore({ bars: 1 });
  wide = patchBars(wide, [
    { op: 'set_beat', bar: 1, tick: 0, len: 1920, notes: [{ s: 5, f: 2 }, { s: 0, f: 12, fx: { harmonicType: 1, pitch: 76 } }, { s: 3, f: 0 }] },
    { op: 'set_beat', bar: 1, tick: 1920, len: 1920, notes: [{ s: 5, f: 2 }, { s: 0, f: 7 }] },
  ]).project;
  const vWide = validateFingering(wide);
  assert.strictEqual(vWide.errorCount, 0);
  assert(vWide.issues.some(i => i.code === 'WIDE_SPAN' && i.severity === 'warning' && i.tick === 1920));
  assert(!vWide.issues.some(i => i.tick === 0), 'Open strings and natural harmonics must be ignored in span');

  // TOO_MANY_FINGERS: 5 distinct fretted notes without valid barre
  let tooMany = createBlankScore({ bars: 1 });
  tooMany = patchBars(tooMany, [
    { op: 'set_beat', bar: 1, tick: 0, len: 3840, notes: [{ s: 4, f: 1 }, { s: 3, f: 2 }, { s: 2, f: 3 }, { s: 1, f: 4 }, { s: 0, f: 5 }] },
  ]).project;
  const vFingers = validateFingering(tooMany);
  assert(vFingers.issues.some(i => i.code === 'TOO_MANY_FINGERS' && i.severity === 'error'));

  // FRET_OUT_OF_RANGE, dead+harmonic, open-string vibrato, identical-fret H/P, STRING_SUSTAIN_CLIP, METER_OVERFLOW
  const bad = createBlankScore({ bars: 2 });
  bad.bars[0].cols[0] = {
    mode: 'pick', v: 80, f: [26, 0, 5, 3, null, null],
    fx: {
      0: { len: 960 },
      1: { len: 960, vib: true },
      2: { len: 960, dead: true, harmonicType: 1, pitch: 79 },
      3: { len: 1920, writtenRing: true },
    },
  };
  bad.bars[0].cols[480] = {
    mode: 'pick', v: 80, f: [null, null, null, 5, null, null],
    fx: { 3: { len: 480 } },
  };
  bad.bars[0].cols[960] = {
    mode: 'pick', v: 80, f: [null, null, null, 5, null, null],
    fx: { 3: { len: 960, link: 'hammer', legato: true } },
  };
  bad.bars[0].cols[1920] = {
    mode: 'pick', v: 80, f: [0, null, null, null, null, null],
    fx: { 0: { len: 2880 } },
  };
  bad.bars[0].rhythm = [
    { x: 0, len: 1920, den: 2, dots: 0, tuplet: 0, rest: false, tie: false },
    { x: 1920, len: 2880, den: 2, dots: 1, tuplet: 0, rest: false, tie: false }, // overflows 3840!
  ];
  bad.bars[1].cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
  bad.bars[1].rhythm = [{ x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false }]; // underflows 3840!

  const vBad = validateFingering(bad);
  const codes = new Set(vBad.issues.map(i => i.code));
  assert(codes.has('FRET_OUT_OF_RANGE'), 'Should detect FRET_OUT_OF_RANGE');
  assert(codes.has('INVALID_TECHNIQUE_COMBO'), 'Should detect INVALID_TECHNIQUE_COMBO');
  assert(codes.has('STRING_SUSTAIN_CLIP'), 'Should detect STRING_SUSTAIN_CLIP');
  assert(codes.has('METER_OVERFLOW'), 'Should detect METER_OVERFLOW');
  assert(codes.has('METER_UNDERFLOW'), 'Should detect METER_UNDERFLOW');
  assert.strictEqual(vBad.ok, false);
});

test('inferTuningAndCapo identifies DADGAD, CGDGAD+Capo2, Standard, and Spider Capo from pitch sets', () => {
  // 1) DADGAD: open strings D2(38), A2(45), D3(50), G3(55), A3(57), D4(62) + D-modal melody
  const dadgadEvents = [
    { midi: 38, timeSec: 0.0, durationSec: 1.0 },
    { midi: 45, timeSec: 0.25, durationSec: 0.5 },
    { midi: 50, timeSec: 0.5, durationSec: 0.5 },
    { midi: 55, timeSec: 0.75, durationSec: 0.5 },
    { midi: 57, timeSec: 1.0, durationSec: 0.5 },
    { midi: 62, timeSec: 1.25, durationSec: 0.75 },
    { midi: 64, timeSec: 1.5, durationSec: 0.5 },
    { midi: 66, timeSec: 1.75, durationSec: 0.5 },
    { midi: 38, timeSec: 2.0, durationSec: 1.0 },
    { midi: 57, timeSec: 2.0, durationSec: 0.5 },
    { midi: 62, timeSec: 2.25, durationSec: 0.75 },
    { midi: 50, timeSec: 2.5, durationSec: 0.5 },
  ];
  const rDadgad = inferTuningAndCapo(dadgadEvents, { topK: 5 });
  assert.strictEqual(rDadgad.candidates[0].tuningName, 'DADGAD', `Expected DADGAD #1, got ${JSON.stringify(rDadgad.candidates.slice(0, 3))}`);
  assert.strictEqual(rDadgad.candidates[0].capo, 0);
  assert.strictEqual(rDadgad.candidates[0].bassCoverage, 1);

  // 2) CGDGAD + Capo 2 -> effective open strings: D2(38), A2(45), E3(52), A3(57), B3(59), E4(64)
  const cgdgadCapo2Events = [
    { midi: 38, timeSec: 0.0, durationSec: 1.0 },
    { midi: 45, timeSec: 0.25, durationSec: 0.5 },
    { midi: 52, timeSec: 0.5, durationSec: 0.5 },
    { midi: 57, timeSec: 0.75, durationSec: 0.5 },
    { midi: 59, timeSec: 1.0, durationSec: 0.5 },
    { midi: 64, timeSec: 1.25, durationSec: 0.75 },
    { midi: 66, timeSec: 1.5, durationSec: 0.5 },
    { midi: 69, timeSec: 1.75, durationSec: 0.5 },
    { midi: 38, timeSec: 2.0, durationSec: 1.0 },
    { midi: 52, timeSec: 2.0, durationSec: 0.5 },
    { midi: 57, timeSec: 2.25, durationSec: 0.5 },
    { midi: 59, timeSec: 2.5, durationSec: 0.5 },
    { midi: 64, timeSec: 2.75, durationSec: 0.75 },
  ];
  const rCgdgad = inferTuningAndCapo(cgdgadCapo2Events, { topK: 5 });
  assert.strictEqual(rCgdgad.candidates[0].tuningName, 'C G D G A D', `Expected CGDGAD+Capo2 #1, got ${JSON.stringify(rCgdgad.candidates.slice(0, 3))}`);
  assert.strictEqual(rCgdgad.candidates[0].capo, 2);

  // 3) Standard tuning: open E2(40), A2(45), D3(50), G3(55), B3(59), E4(64) + Em/G/C arpeggios
  const stdEvents = [
    { midi: 40, timeSec: 0.0, durationSec: 1.0 },
    { midi: 47, timeSec: 0.25, durationSec: 0.5 },
    { midi: 52, timeSec: 0.5, durationSec: 0.5 },
    { midi: 55, timeSec: 0.75, durationSec: 0.5 },
    { midi: 59, timeSec: 1.0, durationSec: 0.5 },
    { midi: 64, timeSec: 1.25, durationSec: 0.75 },
    { midi: 45, timeSec: 2.0, durationSec: 1.0 },
    { midi: 50, timeSec: 2.25, durationSec: 0.5 },
    { midi: 55, timeSec: 2.5, durationSec: 0.5 },
    { midi: 59, timeSec: 2.75, durationSec: 0.5 },
    { midi: 64, timeSec: 3.0, durationSec: 0.75 },
    { midi: 40, timeSec: 3.5, durationSec: 1.0 },
  ];
  const rStd = inferTuningAndCapo(stdEvents, { topK: 5 });
  assert.strictEqual(rStd.candidates[0].tuningName, 'Standard', `Expected Standard #1, got ${JSON.stringify(rStd.candidates.slice(0, 3))}`);
  assert.strictEqual(rStd.candidates[0].capo, 0);

  // 4) Unique Treble Spider Capo (Standard + [2,2,2,0,0,0] -> E2=40, A2=45, D3=50, A3=57, C#4=61, F#4=66)
  const spiderTrebleEvents = [
    { midi: 40, timeSec: 0.0, durationSec: 1.0 },
    { midi: 45, timeSec: 0.25, durationSec: 0.5 },
    { midi: 50, timeSec: 0.5, durationSec: 0.5 },
    { midi: 57, timeSec: 0.75, durationSec: 0.5 },
    { midi: 61, timeSec: 1.0, durationSec: 0.5 },
    { midi: 66, timeSec: 1.25, durationSec: 0.75 },
    { midi: 40, timeSec: 2.0, durationSec: 1.0 },
    { midi: 57, timeSec: 2.25, durationSec: 0.5 },
    { midi: 61, timeSec: 2.5, durationSec: 0.5 },
    { midi: 66, timeSec: 2.75, durationSec: 0.75 },
  ];
  const rSpiderOn = inferTuningAndCapo(spiderTrebleEvents, { allowSpiderCapo: true, topK: 5 });
  assert.strictEqual(rSpiderOn.candidates[0].tuningName, 'Standard', `Expected Standard + Treble Spider #1, got ${JSON.stringify(rSpiderOn.candidates.slice(0, 3))}`);
  assert.deepStrictEqual(rSpiderOn.candidates[0].capos, [2, 2, 2, 0, 0, 0]);

  const rSpiderOff = inferTuningAndCapo(spiderTrebleEvents, { allowSpiderCapo: false, topK: 5 });
  assert(rSpiderOff.candidates.every(c => c.capos.every(v => v === c.capos[0])), 'allowSpiderCapo:false must return uniform capos only');

  // 5) Accepts Genmu project directly (Drop D + Capo 2 fingerstyle project)
  let dropDProj = createBlankScore({ title: 'Drop D Study', tuning: 'Drop D', capo: 2, bars: 2 });
  dropDProj = patchBars(dropDProj, [
    { op: 'set_beat', bar: 1, beat: 1, len: 960, notes: [{ s: 5, f: 0 }, { s: 3, f: 0 }, { s: 0, f: 0 }] },
    { op: 'set_beat', bar: 1, beat: 2, len: 960, notes: [{ s: 4, f: 0 }, { s: 2, f: 0 }, { s: 1, f: 0 }] },
    { op: 'set_beat', bar: 1, beat: 3, len: 960, notes: [{ s: 5, f: 0 }, { s: 1, f: 3 }, { s: 0, f: 2 }] },
    { op: 'set_beat', bar: 1, beat: 4, len: 960, notes: [{ s: 3, f: 0 }, { s: 2, f: 2 }, { s: 0, f: 0 }] },
    { op: 'set_beat', bar: 2, beat: 1, len: 1920, notes: [{ s: 5, f: 0 }, { s: 4, f: 0 }, { s: 3, f: 0 }, { s: 2, f: 0 }, { s: 1, f: 0 }, { s: 0, f: 0 }] },
    { op: 'set_beat', bar: 2, beat: 3, len: 1920, notes: [{ s: 5, f: 0 }, { s: 0, f: 5 }] },
  ]).project;
  const rDropDProj = inferTuningAndCapo(dropDProj, { topK: 5 });
  assert.strictEqual(rDropDProj.candidates[0].tuningName, 'Drop D', `Expected Drop D + Capo 2, got ${JSON.stringify(rDropDProj.candidates.slice(0, 3))}`);
  assert.strictEqual(rDropDProj.candidates[0].capo, 2);
});

test('optimizeFingering finds clean playable fingerings with low shift cost, open strings, bass strings, and altPositions', () => {
  // 1) Fingerstyle C -> G -> Am -> Em passage in Standard tuning
  const beats = [
    { tick: 0, notes: [{ midi: 48, voice: 'bass', len: 960 }, { midi: 52 }, { midi: 55 }, { midi: 60 }, { midi: 64, voice: 'melody' }] }, // C major
    { tick: 480, notes: [{ midi: 55 }, { midi: 64 }] },
    { tick: 960, notes: [{ midi: 43, voice: 'bass', len: 960 }, { midi: 47 }, { midi: 50 }, { midi: 55 }, { midi: 59 }, { midi: 67, voice: 'melody' }] }, // 6-note G major!
    { tick: 1920, notes: [{ midi: 45, voice: 'bass', len: 960 }, { midi: 52 }, { midi: 57 }, { midi: 60 }, { midi: 64, voice: 'melody' }] }, // Am
    { tick: 2880, notes: [{ midi: 40, voice: 'bass', len: 960 }, { midi: 47 }, { midi: 52 }, { midi: 55 }, { midi: 59 }, { midi: 64, voice: 'melody' }] }, // 6-note Em
  ];
  const stdTuning = [64, 59, 55, 50, 45, 40];
  const sol = optimizeFingering(beats, { tuning: stdTuning, capos: [0, 0, 0, 0, 0, 0], maxSpan: 5, preferOpenStrings: true });

  assert.strictEqual(sol.beats.length, beats.length);
  assert(sol.maxSpanObserved <= 4, `Expected comfortable open-chord spans <= 4, got ${sol.maxSpanObserved}`);

  for (let i = 0; i < beats.length; i++) {
    const sb = sol.beats[i];
    const usedStrings = new Set();
    assert.strictEqual(sb.notes.length, beats[i].notes.length);
    for (const n of sb.notes) {
      assert(!usedStrings.has(n.s), 'Duplicate string assigned in same beat');
      usedStrings.add(n.s);
      assert.strictEqual(stdTuning[n.s] + n.f, n.midi, 'Assigned (s,f) must match target MIDI');
      assert(Array.isArray(n.altPositions), 'Every note must include altPositions');
      for (const alt of n.altPositions) {
        assert.strictEqual(stdTuning[alt.s] + alt.f, n.midi, 'Every altPosition must match target MIDI');
      }
    }
  }

  // Bass voice should land on wound bass strings (s >= 3)
  assert(sol.beats[0].notes.find(n => n.midi === 48).s === 4, 'C3 bass should be string 5 (s=4) fret 3');
  assert(sol.beats[2].notes.find(n => n.midi === 43).s === 5, 'G2 bass should be string 6 (s=5) fret 3');
  assert(sol.beats[4].notes.find(n => n.midi === 40).s === 5 && sol.beats[4].notes.find(n => n.midi === 40).f === 0, 'E2 bass should be open string 6');

  // High-position melody continuity test: frets around 7..9 should stay in position instead of jumping wildly
  const highPhrase = [
    { tick: 0, notes: [{ midi: 71 }, { midi: 66 }] }, // B4 + F#4 -> pos 7 (s0 f7, s1 f7)
    { tick: 480, notes: [{ midi: 73 }] },            // C#5 -> s0 f9
    { tick: 960, notes: [{ midi: 71 }] },            // B4 -> s0 f7
    { tick: 1440, notes: [{ midi: 69 }] },           // A4 -> s1 f10 or s0 f5 (stay near 7!)
    { tick: 1920, notes: [{ midi: 71 }, { midi: 66 }] },
  ];
  const highSol = optimizeFingering(highPhrase, { tuning: stdTuning, maxSpan: 5, preferOpenStrings: false });
  assert(highSol.positionShifts <= 1, `High-position phrase should keep minimal shifts, got ${highSol.positionShifts}`);
  const midA4 = highSol.beats[3].notes[0];
  assert(midA4.f >= 5 && midA4.f <= 10, `A4 in 7th-position phrase should stay nearby, got fret ${midA4.f}`);

  // Verify optimized output validates cleanly through validateFingering!
  let checkProj = createBlankScore({ bars: 1 });
  const ops = sol.beats.map((bt, idx) => ({
    op: 'set_beat',
    bar: 1,
    tick: bt.tick,
    len: idx < sol.beats.length - 1 ? sol.beats[idx + 1].tick - bt.tick : 960,
    notes: bt.notes.map(n => ({ s: n.s, f: n.f })),
  }));
  const patched = patchBars(checkProj, ops);
  assert.strictEqual(patched.ok, true, JSON.stringify(patched.errors));
  const checkVal = validateFingering(patched.project);
  assert.strictEqual(checkVal.errorCount, 0, JSON.stringify(checkVal.issues));
});

test('edge cases: empty beats, unison campanella, unplayable pitch, DADGAD/spider optimization, cross-bar sustain clip & mid-song capo harmonics', () => {
  // 1) optimizeFingering with string tuning + scalar capo, empty beat, unison, and unplayable pitch
  const edgeBeats = [
    { tick: 0, notes: [] },
    { tick: 480, notes: [{ midi: 64 }, { midi: 64 }] }, // unison E4 on 2 different strings
    { tick: 960, notes: [{ midi: 24 }, { midi: 62 }] }, // 24 is unplayable, 62 is open D4 in DADGAD
  ];
  const edgeSol = optimizeFingering(edgeBeats, { tuning: 'DADGAD', capo: 0, maxSpan: 5 });
  assert.strictEqual(edgeSol.beats.length, 3);
  assert.strictEqual(edgeSol.beats[0].notes.length, 0);
  const unison = edgeSol.beats[1].notes;
  assert.strictEqual(unison.length, 2);
  assert.notStrictEqual(unison[0].s, unison[1].s, 'Unison must use two distinct strings');
  const mixed = edgeSol.beats[2].notes;
  assert.strictEqual(mixed.find(n => n.midi === 24).unplayable, true);
  assert.strictEqual(mixed.find(n => n.midi === 62).f, 0);

  // 2) optimizeFingering with Spider Capo [0,0,2,2,2,0]
  const spiderBeats = [
    { tick: 0, notes: [{ midi: 40, voice: 'bass' }, { midi: 47 }, { midi: 52 }, { midi: 57 }, { midi: 59 }, { midi: 64 }] },
  ];
  const spSol = optimizeFingering(spiderBeats, { tuning: 'Standard', capos: [0, 0, 2, 2, 2, 0] });
  assert(spSol.beats[0].notes.every(n => n.f === 0), 'All 6 Esus4 Spider open pitches should map to fret 0');

  // 3) Mid-song capo harmonic sounding pitch + cross-bar STRING_SUSTAIN_CLIP
  let midCapo = createBlankScore({ bars: 2 });
  const mr = patchBars(midCapo, [
    { op: 'set_bar_meta', bar: 2, capo: 3 },
    { op: 'set_note', bar: 1, tick: 3360, string: 0, fret: 2, len: 1920 },
    { op: 'set_note', bar: 2, tick: 0, string: 0, fret: 12, len: 960 },
    { op: 'set_technique', bar: 2, tick: 0, string: 0, technique: 'nh' },
  ]);
  assert.strictEqual(mr.ok, true, JSON.stringify(mr.errors));
  const rb = readBars(mr.project, { fromBar: 2, toBar: 2 });
  assert.strictEqual(rb.bars[0].capo, 3);
  assert.strictEqual(rb.bars[0].beats[0].notes[0].midi, 64 + 3 + 12, '12th-fret NH after mid-song Capo 3 must sound at E4+3+12=G5');
  const valCross = validateFingering(mr.project);
  assert(valCross.issues.some(i => i.code === 'STRING_SUSTAIN_CLIP' && i.bar === 1 && i.tick === 3360),
    'Must detect cross-bar same-string sustain collision');
});

// ---------------------------------------------------------------------------
// 4. Security & DoS boundary regression tests
// ---------------------------------------------------------------------------
console.log('\n[4] Security & DoS Hardening');

function buildSyntheticZip(entries) {
  // Build minimal uncompressed PK-ZIP bytes with custom entry counts / declared uncompressed sizes
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const ent of entries) {
    const nameBuf = Buffer.from(ent.name, 'utf8');
    const dataBuf = Buffer.from(ent.data || '');
    const declaredUncomp = ent.uncompressedSize !== undefined ? ent.uncompressedSize : dataBuf.length;
    const declaredComp = ent.compressedSize !== undefined ? ent.compressedSize : dataBuf.length;

    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(0, 8);
    lfh.writeUInt32LE(0, 14);
    lfh.writeUInt32LE(declaredComp >>> 0, 18);
    lfh.writeUInt32LE(declaredUncomp >>> 0, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    nameBuf.copy(lfh, 30);

    localParts.push(lfh, dataBuf);

    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(0, 10);
    cdh.writeUInt32LE(0, 16);
    cdh.writeUInt32LE(declaredComp >>> 0, 20);
    cdh.writeUInt32LE(declaredUncomp >>> 0, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt32LE(offset >>> 0, 42);
    nameBuf.copy(cdh, 46);

    cdParts.push(cdh);
    offset += lfh.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('validate.js enforces title cap, hex tr.color, safe c.fx keys, DoS limits, and b.annotations', () => {
  const core = loadGenmuCore();
  const mk = () => createBlankScore({ title: 'Valid Score', bars: 1 });

  // 1. Title length <= 200
  const okTitle = mk();
  okTitle.title = 'a'.repeat(200);
  assert.doesNotThrow(() => core.validate(okTitle));
  const longTitle = mk();
  longTitle.title = 'a'.repeat(201);
  assert.throws(() => core.validate(longTitle), 'title > 200 chars must fail validation');

  // 2. tr.color strict hex regex /^#[0-9a-fA-F]{3,8}$/
  for (const okHex of ['#fff', '#d97706', '#11223344']) {
    const p = mk();
    p.tracks[0].color = okHex;
    assert.doesNotThrow(() => core.validate(p), `hex ${okHex} should pass`);
  }
  for (const badColor of ['url(https://evil.example)', 'red;background:url(x)', '#12', '#123456789', '#gggggg', 'rgb(0,0,0)']) {
    const p = mk();
    p.tracks[0].color = badColor;
    assert.throws(() => core.validate(p), `malicious color "${badColor}" must fail validation`);
  }

  // 3. c.fx key whitelist ('0'..'5') and forbidden prototype keys
  const badFxKey = mk();
  badFxKey.tracks[0].bars[0].cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { '6': { len: 480 } } };
  assert.throws(() => core.validate(badFxKey), 'c.fx key "6" must fail validation');

  const protoFx = mk();
  protoFx.tracks[0].bars[0].cols[0] = {
    mode: 'pick',
    v: 80,
    f: [0, null, null, null, null, null],
    fx: JSON.parse('{"__proto__":{"polluted":true}}'),
  };
  assert.throws(() => core.validate(protoFx), 'c.fx with __proto__ key must fail validation');

  const nestedProtoFx = mk();
  nestedProtoFx.tracks[0].bars[0].cols[0] = {
    mode: 'pick',
    v: 80,
    f: [0, null, null, null, null, null],
    fx: { '0': JSON.parse('{"__proto__":{"polluted":true},"len":480}') },
  };
  assert.throws(() => core.validate(nestedProtoFx), 'nested __proto__ inside c.fx[0] must fail validation');

  const ctorFx = mk();
  ctorFx.tracks[0].bars[0].cols[0] = {
    mode: 'pick',
    v: 80,
    f: [0, null, null, null, null, null],
    fx: { '0': { constructor: {} } },
  };
  assert.throws(() => core.validate(ctorFx), 'constructor key inside c.fx[0] must fail validation');

  // 4. b.len bounds (non-negative, <= 245760)
  for (const badLen of [-1, 0, 245761]) {
    const p = mk();
    p.tracks[0].bars[0].len = badLen;
    assert.throws(() => core.validate(p), `b.len=${badLen} must fail validation`);
  }

  // 5. b.cols <= 2048, b.tempo <= 128, b.stops <= 2048
  const manyCols = mk();
  manyCols.tracks[0].bars[0].len = 3840;
  for (let i = 0; i < 2049; i++) {
    manyCols.tracks[0].bars[0].cols[i] = { mode: 'pick', v: 70, f: [0, null, null, null, null, null] };
  }
  assert.throws(() => core.validate(manyCols), 'b.cols > 2048 keys must fail validation');

  const manyTempo = mk();
  manyTempo.tracks[0].bars[0].tempo = Array.from({ length: 129 }, (_, i) => [i, 100]);
  assert.throws(() => core.validate(manyTempo), 'b.tempo > 128 entries must fail validation');

  const manyStops = mk();
  manyStops.tracks[0].bars[0].stops = Array.from({ length: 2049 }, () => 0);
  assert.throws(() => core.validate(manyStops), 'b.stops > 2048 entries must fail validation');

  // 6. b.annotations validation (object, int keys 0..b.len, string <= 200, <= 512 items)
  const okAnn = mk();
  okAnn.tracks[0].bars[0].annotations = { 0: 'Intro', 960: 'Let ring' };
  assert.doesNotThrow(() => core.validate(okAnn));

  const badAnnKey = mk();
  badAnnKey.tracks[0].bars[0].annotations = { 99999: 'Out of bar' };
  assert.throws(() => core.validate(badAnnKey), 'annotation key > b.len must fail');

  const badAnnVal = mk();
  badAnnVal.tracks[0].bars[0].annotations = { 0: 'x'.repeat(201) };
  assert.throws(() => core.validate(badAnnVal), 'annotation string > 200 chars must fail');

  const tooManyAnn = mk();
  tooManyAnn.tracks[0].bars[0].annotations = {};
  for (let i = 0; i < 513; i++) tooManyAnn.tracks[0].bars[0].annotations[i] = 'a';
  assert.throws(() => core.validate(tooManyAnn), 'annotations > 512 entries must fail');

  const protoAnn = mk();
  protoAnn.tracks[0].bars[0].annotations = JSON.parse('{"__proto__":"evil"}');
  assert.throws(() => core.validate(protoAnn), 'annotations with __proto__ must fail');
});

test('score-patch.js filters __proto__/constructor/prototype and non-whitelisted fields from op.fx', () => {
  const base = createBlankScore({ title: 'FX Sanitize Test', bars: 1 });
  const maliciousFx = JSON.parse(
    '{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2},"vib":true,"evilInject":"<script>"}'
  );
  const res = patchBars(base, [
    { op: 'set_note', bar: 1, beat: 1, string: 0, fret: 5, len: 960, fx: maliciousFx },
    { op: 'set_beat', bar: 1, beat: 2, len: 960, notes: [{ s: 1, f: 3, fx: maliciousFx }] },
  ]);
  assert.strictEqual(res.ok, true, JSON.stringify(res.errors));
  const fx0 = res.project.bars[0].cols[0].fx[0];
  const fx1 = res.project.bars[0].cols[960].fx[1];
  assert.strictEqual(fx0.vib, true);
  assert.strictEqual(fx1.vib, true);
  assert.strictEqual(fx0.evilInject, undefined);
  assert.strictEqual(fx1.evilInject, undefined);
  assert.strictEqual(Object.getPrototypeOf(fx0), Object.prototype);
  assert.strictEqual(Object.getPrototypeOf(fx1), Object.prototype);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(fx0, '__proto__'), false);
  assert.strictEqual(({}).polluted, undefined);
});

test('runtime.js ZIP Central Directory pre-check blocks entry-count bombs, size bombs, and ZIP64', () => {
  const core = loadGenmuCore();
  const validGp = core.exportGP(createBlankScore({ title: 'Valid GP', bars: 1 }));
  const info = inspectZipArchive(validGp.bytes);
  assert(info.entryCount >= 1 && info.entryCount <= 64);
  assert(info.totalUncompressedBytes > 0 && info.totalUncompressedBytes <= 32 * 1024 * 1024);

  // Too many entries (> 64)
  const tooManyZip = buildSyntheticZip(
    Array.from({ length: 65 }, (_, i) => ({ name: `f${i}.txt`, data: 'x' }))
  );
  assert.throws(() => inspectZipArchive(tooManyZip), /maximum entry limit/);

  // Declared uncompressed size bomb (> 32 MB)
  const sizeBombZip = buildSyntheticZip([
    { name: 'score.gpif', data: 'a', uncompressedSize: 40 * 1024 * 1024 },
  ]);
  assert.throws(() => inspectZipArchive(sizeBombZip), /maximum uncompressed size/);

  // End-to-end loadScoreFile blocks the .gp bomb file before alphaTab
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genmu-zip-bomb-'));
  try {
    const bombPath = path.join(tmpDir, 'bomb.gp');
    fs.writeFileSync(bombPath, sizeBombZip);
    assert.throws(() => loadScoreFile(bombPath), /maximum uncompressed size/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('render-offline.js enforces MAX_WAV_BYTES and padTailSec bounds', () => {
  assert.strictEqual(MAX_WAV_BYTES, 100 * 1024 * 1024);
  assert.strictEqual(MAX_RENDER_DURATION_SEC, 600);
  assert.strictEqual(MAX_PAD_TAIL_SEC, 10);

  // Reject invalid WAV data cleanly
  assert.throws(() => readWav(Buffer.from('NOTWAV')), /Invalid WAV/);
});

test('validateFingering excludes R.H.T., natural tapH, and dead notes while validating LH base frets (including tapAH)', () => {
  // 1) Column-level & string-level rightTap + natural tapH + open GP tapH (harmonicType=4) + dead notes
  let p = createBlankScore({ title: 'Issue 46 Fingering Regressions', bars: 3 });
  p = patchBars(p, [
    // Bar 1 beat 1: column-level R.H.T. at fret 8 + fret 19 -> right-hand played, zero LH span error
    { op: 'set_beat', bar: 1, tick: 0, len: 960, notes: [{ s: 5, f: 8 }, { s: 0, f: 19 }] },
    { op: 'set_technique', bar: 1, tick: 0, technique: 'rht' },
    // Bar 1 beat 2: string-level fx.rightTap on high fret 19 + normal LH bass at fret 8 -> zero LH span error
    { op: 'set_beat', bar: 1, tick: 960, len: 960, notes: [{ s: 5, f: 8 }, { s: 0, f: 19, fx: { rightTap: true } }] },
    // Bar 1 beat 3: LH bass at fret 8 + natural tapped harmonic at fret 19 -> zero LH span error
    {
      op: 'set_beat',
      bar: 1,
      tick: 1920,
      len: 960,
      notes: [
        { s: 5, f: 8 },
        { s: 0, f: 19, fx: { harmonicType: 1, pitch: 83, tapH: true, touch: 19 } },
      ],
    },
    // Bar 1 beat 4: LH bass at fret 8 + tapAH (base fret 5, RH tap touch=17) -> LH span 8-5=3 => OK!
    {
      op: 'set_beat',
      bar: 1,
      tick: 2880,
      len: 960,
      notes: [
        { s: 5, f: 8 },
        { s: 0, f: 5, fx: { harmonicType: 2, pitch: 81, tapH: true, touch: 17 } },
      ],
    },
    // Bar 2 beat 1: 4 LH fretted notes + 2 dead notes (6 strings total) -> zero TOO_MANY_FINGERS & zero span error
    {
      op: 'set_beat',
      bar: 2,
      tick: 0,
      len: 1920,
      notes: [
        { s: 5, f: 2 },
        { s: 4, f: 4 },
        { s: 3, f: 4 },
        { s: 2, f: 3 },
        { s: 1, f: 12, fx: { dead: true } },
        { s: 0, f: 14, fx: { dead: true } },
      ],
    },
    // Bar 2 beat 3: 5-string index barre at fret 1 with a muted dead string (f=0, dead=true) in the middle -> valid barre!
    {
      op: 'set_beat',
      bar: 2,
      tick: 1920,
      len: 1920,
      notes: [
        { s: 5, f: 1 },
        { s: 4, f: 3 },
        { s: 3, f: 3 },
        { s: 2, f: 0, fx: { dead: true } },
        { s: 1, f: 2 },
        { s: 0, f: 1 },
      ],
    },
    // Bar 3 beat 1: GP-style open tapped harmonic (harmonicType=4) at fret 19 + LH bass at fret 8 -> OK!
    {
      op: 'set_beat',
      bar: 3,
      tick: 0,
      len: 3840,
      notes: [
        { s: 5, f: 8 },
        { s: 0, f: 19, fx: { harmonicType: 4, pitch: 83, tapH: true, touch: 19, beforeTH: { kind: 'open', fret: 0 } } },
      ],
    },
  ]).project;

  const vOk = validateFingering(p);
  assert.strictEqual(vOk.ok, true, `Expected zero fingering errors, got: ${JSON.stringify(vOk.issues)}`);
  assert.strictEqual(vOk.errorCount, 0);
  assert.strictEqual(vOk.warningCount, 0);

  // 2) Negative controls: real LH span errors MUST still be caught on co-occurring LH notes and tapAH base frets!
  let pBad = createBlankScore({ title: 'Issue 46 Negative Controls', bars: 1 });
  pBad = patchBars(pBad, [
    // Beat 1: tapAH base fret 2 (touch=14) + LH bass fret 8 -> real LH span 8-2=6 => IMPOSSIBLE_SPAN
    {
      op: 'set_beat',
      bar: 1,
      tick: 0,
      len: 1920,
      notes: [
        { s: 5, f: 8 },
        { s: 0, f: 2, fx: { harmonicType: 2, pitch: 78, tapH: true, touch: 14 } },
      ],
    },
    // Beat 3: co-occurring LH bass fret 8 + fret 14 alongside a natural tapped harmonic at fret 19 -> real LH span 6 => IMPOSSIBLE_SPAN
    {
      op: 'set_beat',
      bar: 1,
      tick: 1920,
      len: 1920,
      notes: [
        { s: 5, f: 8 },
        { s: 4, f: 14 },
        { s: 0, f: 19, fx: { harmonicType: 1, pitch: 83, tapH: true } },
      ],
    },
  ]).project;
  const vBad = validateFingering(pBad);
  assert.strictEqual(vBad.ok, false);
  assert(vBad.issues.some(i => i.tick === 0 && i.code === 'IMPOSSIBLE_SPAN'), 'tapAH base fret span 8-2=6 must trigger IMPOSSIBLE_SPAN');
  assert(vBad.issues.some(i => i.tick === 1920 && i.code === 'IMPOSSIBLE_SPAN'), 'Plain LH pair 8..14 sharing beat with tapH must still trigger IMPOSSIBLE_SPAN');
});

test('readBars and getScoreOverview preserve rightTap and never leak column tapH onto plain co-occurring notes', () => {
  let p = createBlankScore({ title: 'Issue 46 Technique Fidelity', bars: 1 });
  p = patchBars(p, [
    // Beat 1: column-level R.H.T.
    { op: 'set_beat', bar: 1, tick: 0, len: 960, notes: [{ s: 5, f: 8 }, { s: 0, f: 12 }] },
    { op: 'set_technique', bar: 1, tick: 0, technique: 'rht' },
    // Beat 2: string-level fx.rightTap on string 0 only
    { op: 'set_beat', bar: 1, tick: 960, len: 960, notes: [{ s: 5, f: 8 }, { s: 0, f: 19, fx: { rightTap: true } }] },
    // Beat 3: explicit fx.tapH on string 0 + plain bass on string 5
    {
      op: 'set_beat',
      bar: 1,
      tick: 1920,
      len: 960,
      notes: [
        { s: 5, f: 8 },
        { s: 0, f: 19, fx: { harmonicType: 1, pitch: 83, tapH: true } },
      ],
    },
    // Beat 4: column-level c.tapH WITHOUT string-level fx.tapH, plus harmonicType on string 0 and plain bass on string 5
    {
      op: 'set_beat',
      bar: 1,
      tick: 2880,
      len: 960,
      notes: [
        { s: 5, f: 8 },
        { s: 0, f: 19, fx: { harmonicType: 1, pitch: 83 } },
      ],
    },
  ]).project;
  // Simulate legacy score with column-level c.tapH=true and no string-level fx.tapH on beat 4
  p.bars[0].cols[2880].tapH = true;

  const rb = readBars(p, { fromBar: 1, toBar: 1 });
  const beats = rb.bars[0].beats;

  // Beat 1: column-level rightTap propagates to notes
  assert.strictEqual(beats[0].notes.find(n => n.s === 0).fx.rightTap, true);
  assert.strictEqual(beats[0].notes.find(n => n.s === 5).fx.rightTap, true);

  // Beat 2: string-level rightTap preserved only on string 0
  assert.strictEqual(beats[1].notes.find(n => n.s === 0).fx.rightTap, true);
  assert.strictEqual(beats[1].notes.find(n => n.s === 5).fx.rightTap, undefined);

  // Beat 3: explicit fx.tapH stays on string 0 and NEVER leaks to plain bass string 5
  assert.strictEqual(beats[2].notes.find(n => n.s === 0).fx.tapH, true);
  assert.strictEqual(beats[2].notes.find(n => n.s === 5).fx.tapH, undefined);

  // Beat 4: column-level c.tapH attaches to harmonic string 0 and NEVER leaks to plain bass string 5
  assert.strictEqual(beats[3].notes.find(n => n.s === 0).fx.tapH, true);
  assert.strictEqual(beats[3].notes.find(n => n.s === 5).fx.tapH, undefined);

  // Overview collects 'rht' even when only string-level fx.rightTap exists
  const pStrOnly = createBlankScore({ title: 'String RHT Overview', bars: 1 });
  const rStr = patchBars(pStrOnly, [
    { op: 'set_beat', bar: 1, tick: 0, len: 3840, notes: [{ s: 0, f: 12, fx: { rightTap: true } }] },
  ]).project;
  const ovStr = getScoreOverview(rStr);
  assert(ovStr.barsSummary[0].techniques.includes('rht'), 'collectBarTechniques must detect string-level fx.rightTap');
});

test('rhythmEvents / inspectRhythm / barSummary / validateFingering accurately validate percussion hit-only bars', () => {
  const core = loadGenmuCore();

  // 1) Built-in exampleDuo() percussion track (Track 2, 8 bars with sparse/quarter/half/whole hits and no b.rhythm)
  const duo = core.exampleDuo();
  const vDuoPerc = validateFingering(duo, { trackIndex: 2 });
  assert.strictEqual(vDuoPerc.ok, true, JSON.stringify(vDuoPerc.issues));
  assert.strictEqual(vDuoPerc.warningCount, 0, `exampleDuo percussion track must have 0 meter warnings: ${JSON.stringify(vDuoPerc.issues)}`);
  const rbDuoPerc = readBars(duo, { fromBar: 1, toBar: 8, trackIndex: 2 });
  assert(rbDuoPerc.bars.every(b => b.meterOk), 'All 8 percussion bars in exampleDuo must report meterOk=true');
  assert.strictEqual(rbDuoPerc.bars[0].beats[0].len, 1920, 'Bar 1 half-note hit span must be 1920 ticks');
  assert.strictEqual(rbDuoPerc.bars[2].beats[0].len, 960, 'Bar 3 quarter-note hit span must be 960 ticks');

  // 2) Synthetic percussion track with:
  //    bar 1: quarter-note hits without b.rhythm (and b.cols undefined!)
  //    bar 2: explicit b.rhythm with 1-tick offset hit alignment
  //    bar 3: explicit leading rest + hit-only quarter notes without b.rhythm
  //    bar 4: explicit short b.rhythm (genuine underflow must STILL be detected!)
  const percProj = createBlankScore({ title: 'Issue 46 Percussion Meter', bars: 4 });
  const percBars = [core.bar(4, 4), core.bar(4, 4), core.bar(4, 4), core.bar(4, 4)];
  delete percBars[0].cols; // verify undefined b.cols safety
  percBars[0].hits = [[0, 80, 'pm', 2, 0], [960, 74, 'slap', 3, 1], [1920, 80, 'pm', 2, 0], [2880, 74, 'slap', 3, 1]];

  percBars[1].hits = [[1, 80, 'pm', 2, 0], [961, 74, 'slap', 3, 1], [1921, 80, 'pm', 2, 0], [2881, 74, 'slap', 3, 1]];
  percBars[1].rhythm = [
    { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
    { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
    { x: 1920, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
    { x: 2880, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
  ];

  percBars[2].rhythm = [{ x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: true, tie: false }];
  percBars[2].hits = [[960, 74, 'slap', 3, 1], [1920, 80, 'pm', 2, 0], [2880, 74, 'slap', 3, 1]];

  percBars[3].rhythm = [{ x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false }];
  percBars[3].hits = [[0, 80, 'pm', 2, 0]];

  percProj.tracks.push(core.makeTrack('percussion', {
    id: 'tr_perc_46',
    name: 'Body Percussion',
    bars: percBars,
    withBody: true,
    pmBass: true,
  }));

  assert.strictEqual(core.barSummary(percBars[0]).status, 'ok');
  assert.strictEqual(core.barSummary(percBars[1]).status, 'ok');
  assert.strictEqual(core.barSummary(percBars[2]).status, 'ok');
  assert.strictEqual(core.barSummary(percBars[3]).status, 'underflow');
  assert.strictEqual(core.barSummary(percBars[3]).missing, 2880);

  const vPerc = validateFingering(percProj, { trackIndex: 1 });
  assert.strictEqual(vPerc.issues.length, 1, `Expected only bar 4 genuine underflow, got: ${JSON.stringify(vPerc.issues)}`);
  assert.strictEqual(vPerc.issues[0].bar, 4);
  assert.strictEqual(vPerc.issues[0].code, 'METER_UNDERFLOW');

  // 3) Guitar bar with pitched note + standalone hit (no b.rhythm on hit) still detects genuine missing beats
  const gBar = core.bar(4, 4);
  gBar.cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
  core.writeBeat(gBar, 0, 960);
  gBar.hits = [[960, 78, 'pm', 2, 0]];
  const gSum = core.barSummary(gBar);
  assert.strictEqual(gSum.status, 'underflow', 'Guitar bar with pitched note + lone hit must still detect missing beats');
  assert.strictEqual(gSum.missing, 2400);
});

test('per-string two-hand techniques (fx.rightTap, fx.tapH, L.H. tap, plain pluck, ringing tie) coexist cleanly with legacy column compatibility', () => {
  const core = loadGenmuCore();

  // 1) Validation rejects non-boolean fx.rightTap / fx.tapH / c.tapH
  for (const mutate of [
    p => { p.bars[0].cols[0].fx[0].rightTap = 'yes'; },
    p => { p.bars[0].cols[0].fx[0].tapH = 1; },
    p => { p.bars[0].cols[0].tapH = 'true'; },
  ]) {
    const bad = createBlankScore({ bars: 1 });
    bad.bars[0].cols[0] = { mode: 'pick', v: 80, f: [12, null, null, null, null, null], fx: { 0: { len: 960 } } };
    mutate(bad);
    assert.throws(() => core.validate(bad));
  }

  // 2) Mixed same-beat two-hand playing via patchBars:
  //    Beat 0: ringing tie bass on S5 f3 (len 1920)
  //    Beat 960: S6 f5 fretted + S4 f7 L.H. tap + S1 f17 fx.rightTap + S2 f12 fx.tapH
  let p = createBlankScore({ title: 'Per-String Two-Hand Test', bars: 1 });
  const rMix = patchBars(p, [
    { op: 'set_note', bar: 1, tick: 0, string: 4, fret: 3, len: 1920 },
    {
      op: 'set_beat',
      bar: 1,
      tick: 960,
      len: 960,
      notes: [
        { s: 5, f: 5 },
        { s: 3, f: 7 },
        { s: 1, f: 12 },
        { s: 0, f: 17 },
      ],
    },
    { op: 'set_technique', bar: 1, tick: 960, string: 3, technique: 'lht' },
    { op: 'set_technique', bar: 1, tick: 960, string: 0, technique: 'rht' },
    { op: 'set_technique', bar: 1, tick: 960, string: 1, technique: 'th' },
  ]);
  assert.strictEqual(rMix.ok, true, JSON.stringify(rMix.errors));
  p = core.validate(rMix.project);

  const col = p.bars[0].cols[960];
  assert.strictEqual(col.rightTap, undefined, 'Per-string rht must NOT set legacy column c.rightTap');
  assert.strictEqual(col.tapH, undefined, 'Per-string th on mixed beat must NOT set legacy column c.tapH');
  assert.strictEqual(core.isStringRightTap(col, 0), true);
  assert.strictEqual(core.isStringRightTap(col, 1), false);
  assert.strictEqual(core.isStringRightTap(col, 3), false);
  assert.strictEqual(core.isStringRightTap(col, 5), false);
  assert.strictEqual(core.isWholeColumnRightTap(col), false);
  assert.strictEqual(core.isStringTapH(col, 1), true);
  assert.strictEqual(core.isStringTapH(col, 5), false);

  // readBars() reports exact per-string techniques with zero leakage
  const rb = readBars(p, { fromBar: 1, toBar: 1 });
  const bt960 = rb.bars[0].beats.find(b => b.tick === 960);
  const byS = new Map(bt960.notes.map(n => [n.s, n.fx]));
  assert.strictEqual(byS.get(0).rightTap, true);
  assert.strictEqual(byS.get(0).tapH, undefined);
  assert.strictEqual(byS.get(1).tapH, true);
  assert.strictEqual(byS.get(1).rightTap, undefined);
  assert.strictEqual(byS.get(3).link, 'tap');
  assert.strictEqual(byS.get(3).rightTap, undefined);
  assert.strictEqual(byS.get(5).rightTap, undefined);
  assert.strictEqual(byS.get(5).tapH, undefined);
  assert.strictEqual(byS.get(5).link, undefined);

  // Fingering validator: LH notes are only S6 f5 + S4 f7 -> span 2 => valid!
  const vMix = validateFingering(p);
  assert.strictEqual(vMix.ok, true, `Mixed two-hand beat must pass fingering validation: ${JSON.stringify(vMix.issues)}`);
  assert.strictEqual(vMix.errorCount, 0);

  // Negative control: S6 f5 + S4 f11 L.H. tap + S1 f17 fx.rightTap + S2 f12 fx.tapH -> LH span 6 => IMPOSSIBLE_SPAN
  const pSpanBad = patchBars(p, [{ op: 'set_note', bar: 1, tick: 960, string: 3, fret: 11, len: 960, fx: { link: 'tap', legato: true } }]).project;
  const vBad = validateFingering(pSpanBad);
  assert.strictEqual(vBad.ok, false);
  assert(vBad.issues.some(i => i.code === 'IMPOSSIBLE_SPAN'), 'Real LH span 6 on mixed beat must still fail');

  // 3) Legacy column c.rightTap migration when clearing a single string via set_technique
  let pLeg = createBlankScore({ bars: 1 });
  pLeg = patchBars(pLeg, [
    { op: 'set_beat', bar: 1, tick: 0, len: 960, notes: [{ s: 0, f: 12 }, { s: 5, f: 5 }] },
    { op: 'set_technique', bar: 1, tick: 0, technique: 'rht' },
  ]).project;
  assert.strictEqual(pLeg.bars[0].cols[0].rightTap, true, 'Omitted string preserves legacy column c.rightTap');
  assert.strictEqual(core.isWholeColumnRightTap(pLeg.bars[0].cols[0]), true);

  // Clear R.H.T. on string 5 only -> migrates string 0 to fx[0].rightTap=true and removes c.rightTap
  pLeg = patchBars(pLeg, [
    { op: 'set_technique', bar: 1, tick: 0, string: 5, technique: 'rht', enabled: false },
  ]).project;
  assert.strictEqual(pLeg.bars[0].cols[0].rightTap, undefined);
  assert.strictEqual(pLeg.bars[0].cols[0].fx[0].rightTap, true);
  assert.strictEqual(pLeg.bars[0].cols[0].fx[5]?.rightTap, undefined);
  const rbLeg = readBars(pLeg, { fromBar: 1, toBar: 1 });
  assert.strictEqual(rbLeg.bars[0].beats[0].notes.find(n => n.s === 0).fx.rightTap, true);
  assert.strictEqual(rbLeg.bars[0].beats[0].notes.find(n => n.s === 5).fx.rightTap, undefined);

  // 4) Per-string set_technique th enabled:false clears only the specified string
  let pTh = createBlankScore({ bars: 1 });
  pTh = patchBars(pTh, [
    { op: 'set_beat', bar: 1, tick: 0, len: 960, notes: [{ s: 0, f: 12 }, { s: 1, f: 12 }] },
    { op: 'set_technique', bar: 1, tick: 0, technique: 'th' },
    { op: 'set_technique', bar: 1, tick: 0, string: 1, technique: 'th', enabled: false },
  ]).project;
  assert.strictEqual(core.isStringTapH(pTh.bars[0].cols[0], 0), true);
  assert.strictEqual(core.isStringTapH(pTh.bars[0].cols[0], 1), false);
});

test('Issue #52: autoPerc & per-event hit tone validation, security bounds, patch/read, CLI & GP export', () => {
  const core = loadGenmuCore();
  const { runCli } = require('../tools/genmu-cli.cjs');

  // 1) validate.js accepts valid autoPerc (boolean and 0..100) and rejects invalid values
  for (const okVal of [false, true, 0, 35, 100]) {
    const p = createBlankScore({ bars: 1 });
    p.bars[0].cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { 0: { dead: true, len: 480 } }, autoPerc: okVal };
    assert.doesNotThrow(() => core.validate(core.clone(p)), `Expected autoPerc=${JSON.stringify(okVal)} to pass`);
  }
  for (const badVal of [null, '50', -1, 101, NaN, Infinity, {}, []]) {
    const p = createBlankScore({ bars: 1 });
    p.bars[0].cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { 0: { dead: true, len: 480 } }, autoPerc: badVal };
    assert.throws(() => core.validate(p), `Expected invalid autoPerc=${JSON.stringify(badVal)} to throw`);
  }

  // 2) validate.js accepts legacy 2-5 element tuples untouched and strictly validates h[5]
  const pLegacy = createBlankScore({ bars: 1 });
  pLegacy.withBody = true;
  pLegacy.bars[0].hits = [
    [0, 72],
    [480, 78, 'pm'],
    [960, 70, 'body', 1],
    [1440, 82, 'tap', 3, 2],
    [1920, 80, 'body', 0, 1, { transient: 50, low: 50, resonance: 50, decay: 50 }],
    [2400, 84, 'pm', 2, 0, { transient: 85, low: 25, resonance: 90, decay: 15 }],
  ];
  const validated = core.validate(core.clone(pLegacy));
  assert.strictEqual(validated.bars[0].hits[0].length, 2, 'Legacy 2-element hit preserved');
  assert.strictEqual(validated.bars[0].hits[3].length, 5, 'Legacy 5-element hit preserved');
  assert.strictEqual(validated.bars[0].hits[4].length, 5, 'Neutral h[5] omitted cleanly');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(validated.bars[0].hits[5][5])), { transient: 85, low: 25, resonance: 90, decay: 15 });

  // Reject unknown keys, out-of-range values, wrong types, and prototype pollution in h[5]
  const badTones = [
    { unknownKey: 50 },
    { low: -1 },
    { transient: 101 },
    { decay: NaN },
    { resonance: '80' },
    [50, 50, 50, 50],
    42,
    JSON.parse('{"__proto__":{"polluted":true}}'),
    JSON.parse('{"constructor":50}'),
    JSON.parse('{"prototype":50}'),
  ];
  for (const bt of badTones) {
    const pBad = createBlankScore({ bars: 1 });
    pBad.withBody = true;
    pBad.bars[0].hits = [[0, 80, 'body', 0, 1, bt]];
    assert.throws(() => core.validate(pBad), `Expected bad h[5] ${JSON.stringify(bt)} to throw`);
  }

  // 3) AI patchBars: set_hit, set_technique('autoPerc'), set_beat, and readBars round-trip
  let p = createBlankScore({ bars: 1 });
  const r1 = patchBars(p, [
    {
      op: 'set_beat',
      bar: 1,
      tick: 0,
      len: 480,
      mode: 'down',
      autoPerc: 25,
      notes: [
        { s: 3, f: 0, fx: { dead: true } },
        { s: 4, f: 0, fx: { dead: true } },
      ],
    },
    {
      op: 'set_hit',
      bar: 1,
      tick: 0,
      kind: 'pm',
      velocity: 88,
      spot: 2,
      hand: 0,
      transient: 80,
      low: 90,
      resonance: 30,
      decay: 20,
    },
    {
      op: 'set_hit',
      bar: 1,
      tick: 480,
      kind: 'body',
      velocity: 75,
      spot: 0,
      hand: 1,
      transient: 50,
      low: 50,
      resonance: 50,
      decay: 50,
    },
  ]);
  assert.strictEqual(r1.ok, true, `Patch failed: ${(r1.errors || []).join('; ')}`);
  p = r1.project;
  assert.strictEqual(p.bars[0].cols[0].autoPerc, 25);
  assert.deepStrictEqual(p.bars[0].hits[0][5], { transient: 80, low: 90, resonance: 30, decay: 20 });
  assert.strictEqual(p.bars[0].hits[1].length, 5, 'Neutral set_hit omits h[5]');

  const rb1 = readBars(p, { fromBar: 1, toBar: 1 });
  const beat0 = rb1.bars[0].beats.find(bt => bt.tick === 0);
  const beat480 = rb1.bars[0].beats.find(bt => bt.tick === 480);
  assert.strictEqual(beat0.autoPerc, 25);
  assert.deepStrictEqual(beat0.hits[0].tone, { transient: 80, low: 90, resonance: 30, decay: 20 });
  assert.strictEqual(beat480.hits[0].tone, undefined, 'Neutral hit omits tone in readBars');

  // set_technique('autoPerc') set & clear
  const r2 = patchBars(p, [{ op: 'set_technique', bar: 1, tick: 0, technique: 'autoPerc', value: false }]);
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(r2.project.bars[0].cols[0].autoPerc, false);
  assert.strictEqual(readBars(r2.project, { fromBar: 1, toBar: 1 }).bars[0].beats[0].autoPerc, false);

  const r3 = patchBars(r2.project, [{ op: 'set_technique', bar: 1, tick: 0, technique: 'autoPerc', enabled: false }]);
  assert.strictEqual(r3.ok, true);
  assert.strictEqual(r3.project.bars[0].cols[0].autoPerc, undefined);
  assert.strictEqual(readBars(r3.project, { fromBar: 1, toBar: 1 }).bars[0].beats[0].autoPerc, undefined);

  // PR #57 P1-2 regression: preserve fractional autoPerc values (0.4, 37.5, 99.6) without rounding to 0 or 100
  for (const frac of [0.4, 37.5, 99.6]) {
    const pBeatFrac = patchBars(createBlankScore({ bars: 1 }), [{
      op: 'set_beat',
      bar: 1,
      tick: 0,
      len: 480,
      mode: 'down',
      autoPerc: frac,
      notes: [{ s: 4, f: 0, fx: { dead: true } }, { s: 5, f: 0, fx: { dead: true } }],
    }]);
    assert.strictEqual(pBeatFrac.ok, true, `set_beat fractional autoPerc=${frac} should succeed`);
    assert.strictEqual(pBeatFrac.project.bars[0].cols[0].autoPerc, frac);
    assert.strictEqual(readBars(pBeatFrac.project, { fromBar: 1, toBar: 1 }).bars[0].beats[0].autoPerc, frac);

    const pTechFrac = patchBars(pBeatFrac.project, [{
      op: 'set_technique',
      bar: 1,
      tick: 0,
      technique: 'autoPerc',
      value: frac,
    }]);
    assert.strictEqual(pTechFrac.ok, true, `set_technique fractional autoPerc=${frac} should succeed`);
    assert.strictEqual(pTechFrac.project.bars[0].cols[0].autoPerc, frac);
    assert.strictEqual(readBars(pTechFrac.project, { fromBar: 1, toBar: 1 }).bars[0].beats[0].autoPerc, frac);

    // Event gains must match a directly constructed validated score (and 0.4 must NOT be suppressed to 0)
    const direct = createBlankScore({ bars: 1 });
    direct.bars[0].cols[0] = {
      mode: 'down',
      v: 76,
      f: [null, null, null, null, 0, 0],
      fx: { 4: { dead: true, len: 480 }, 5: { dead: true, len: 480 } },
      autoPerc: frac,
    };
    const vDirect = core.validate(core.clone(direct));
    const vPatched = core.validate(core.clone(pTechFrac.project));
    const evDirect = core.arrangeAll(vDirect, core.timing(vDirect), 0).filter(e => e.s === 6 && e.fx?.autoPercScaled);
    const evPatched = core.arrangeAll(vPatched, core.timing(vPatched), 0).filter(e => e.s === 6 && e.fx?.autoPercScaled);
    assert(evDirect.length > 0 && evPatched.length === evDirect.length, `Expected non-zero autoPerc events for frac=${frac}`);
    for (let k = 0; k < evDirect.length; k++) {
      assert.strictEqual(evPatched[k].gain, evDirect[k].gain, `Gain mismatch for fractional autoPerc=${frac}`);
    }
  }

  // Reject invalid patch inputs atomically
  const rBadTone = patchBars(p, [{ op: 'set_hit', bar: 1, tick: 0, kind: 'body', transient: 120 }]);
  assert.strictEqual(rBadTone.ok, false);
  const rBadAuto = patchBars(p, [{ op: 'set_technique', bar: 1, tick: 0, technique: 'autoPerc', value: 150 }]);
  assert.strictEqual(rBadAuto.ok, false);

  // 4) GP7 export downgrade warnings include WOOD228_ACOUSTIC_PARAMS & BODY_PERCUSSION_5X5 details
  const gpRes = core.exportGP(p);
  const codes = gpRes.warnings.items.map(w => w.code);
  assert(codes.includes('BODY_PERCUSSION_5X5'), 'Expected BODY_PERCUSSION_5X5 downgrade warning');
  assert(codes.includes('WOOD228_ACOUSTIC_PARAMS'), 'Expected WOOD228_ACOUSTIC_PARAMS downgrade warning');
  const woodWarn = gpRes.warnings.items.find(w => w.code === 'WOOD228_ACOUSTIC_PARAMS');
  assert(/auto-percussion|timbre/i.test(woodWarn.detailEn), 'WOOD228_ACOUSTIC_PARAMS should mention autoPerc/timbre');

  // AutoPerc alone (without hits) still emits WOOD228_ACOUSTIC_PARAMS
  const pAutoOnly = createBlankScore({ bars: 1 });
  pAutoOnly.bars[0].cols[0] = { mode: 'pick', v: 78, f: [0, null, null, null, null, null], fx: { 0: { dead: true, len: 480 } }, autoPerc: 0 };
  const gpAutoOnly = core.exportGP(pAutoOnly);
  assert(gpAutoOnly.warnings.items.some(w => w.code === 'WOOD228_ACOUSTIC_PARAMS'), 'autoPerc alone triggers WOOD228_ACOUSTIC_PARAMS');
});

test('Issue #64: rhFinger normalization, validate.js bounds, CLI/patch round-trip, FINGER_HOLD_CONFLICT, and fretted sustain cap', () => {
  const core = loadGenmuCore();
  // 1) RH_FINGER_LABELS, normalizeRhFinger, formatRhFinger
  assert.deepStrictEqual(core.RH_FINGER_LABELS, ['p', 'i', 'm', 'a', 'c']);
  for (let i = 0; i < 5; i++) {
    const ch = core.RH_FINGER_LABELS[i];
    assert.strictEqual(core.normalizeRhFinger(i), i);
    assert.strictEqual(core.normalizeRhFinger(ch), i);
    assert.strictEqual(core.normalizeRhFinger(ch.toUpperCase()), i);
    assert.strictEqual(core.formatRhFinger(i), ch);
    assert.strictEqual(core.formatRhFinger(ch.toUpperCase()), ch);
  }
  for (const bad of [null, undefined, '', -1, 5, 1.5, 'x', '0', 'T', true, {}]) {
    assert.strictEqual(core.normalizeRhFinger(bad), null, `normalizeRhFinger(${JSON.stringify(bad)}) must be null`);
  }
  assert.strictEqual(core.formatRhFinger(null), null);
  assert.strictEqual(core.formatRhFinger(5), null);

  // 2) validate.js accepts 0..4 and rejects invalid values
  const pVal = createBlankScore({ bars: 1 });
  pVal.bars[0].cols[0] = { mode: 'pick', v: 80, f: [3, 2, 0, 0, 0, 3], fx: { 0: { rhFinger: 3 }, 1: { rhFinger: 2 }, 5: { rhFinger: 0 } } };
  core.syncActiveTrack(pVal);
  const validated = core.validate(core.clone(pVal));
  assert.strictEqual(validated.bars[0].cols[0].fx[0].rhFinger, 3);
  assert.strictEqual(validated.bars[0].cols[0].fx[5].rhFinger, 0);
  for (const badRh of [-1, 5, 1.5, 'p', true]) {
    const pBad = core.clone(pVal);
    pBad.bars[0].cols[0].fx[0].rhFinger = badRh;
    core.syncActiveTrack(pBad);
    assert.throws(() => core.validate(pBad), /格式或数值有误/);
  }

  // 3) score-patch.js readBars & patchBars (set_note, set_beat, set_technique, clear, invalid rollback)
  let pPatch = createBlankScore({ bars: 1 });
  const r1 = patchBars(pPatch, [
    {
      op: 'set_beat',
      bar: 1,
      tick: 0,
      len: 960,
      notes: [
        { s: 5, f: 3, rhFinger: 'p' },
        { s: 2, f: 0, fx: { rhFinger: 'I' } },
        { s: 1, f: 1, fx: { rhFinger: 2 } },
        { s: 0, f: 3, rhFinger: 3 },
      ],
    },
    { op: 'set_note', bar: 1, tick: 960, string: 0, fret: 5, len: 960, rhFinger: 'C' },
    { op: 'set_note', bar: 1, tick: 1920, string: 1, fret: 3, len: 960 },
    { op: 'set_technique', bar: 1, tick: 1920, string: 1, technique: 'rhFinger', value: 'a' },
  ]);
  assert.strictEqual(r1.ok, true, JSON.stringify(r1.errors));
  const rb1 = readBars(r1.project, { fromBar: 1, toBar: 1 });
  const b0Notes = rb1.bars[0].beats[0].notes;
  assert.strictEqual(b0Notes.find(n => n.s === 5).rhFinger, 'p');
  assert.strictEqual(b0Notes.find(n => n.s === 5).fx.rhFinger, 0);
  assert.strictEqual(b0Notes.find(n => n.s === 2).rhFinger, 'i');
  assert.strictEqual(b0Notes.find(n => n.s === 2).fx.rhFinger, 1);
  assert.strictEqual(b0Notes.find(n => n.s === 1).rhFinger, 'm');
  assert.strictEqual(b0Notes.find(n => n.s === 1).fx.rhFinger, 2);
  assert.strictEqual(b0Notes.find(n => n.s === 0).rhFinger, 'a');
  assert.strictEqual(b0Notes.find(n => n.s === 0).fx.rhFinger, 3);
  assert.strictEqual(rb1.bars[0].beats[1].notes[0].rhFinger, 'c');
  assert.strictEqual(rb1.bars[0].beats[1].notes[0].fx.rhFinger, 4);
  assert.strictEqual(rb1.bars[0].beats[2].notes[0].rhFinger, 'a');
  assert.strictEqual(rb1.bars[0].beats[2].notes[0].fx.rhFinger, 3);

  // Clear rhFinger via null / '' / enabled:false
  const rClear = patchBars(r1.project, [
    { op: 'set_note', bar: 1, tick: 0, string: 5, fret: 3, rhFinger: null },
    { op: 'set_note', bar: 1, tick: 960, string: 0, fret: 5, fx: { rhFinger: '' } },
    { op: 'set_technique', bar: 1, tick: 1920, string: 1, technique: 'rhFinger', enabled: false },
  ]);
  assert.strictEqual(rClear.ok, true, JSON.stringify(rClear.errors));
  const rbClear = readBars(rClear.project, { fromBar: 1, toBar: 1 });
  assert.strictEqual(rbClear.bars[0].beats[0].notes.find(n => n.s === 5).rhFinger, undefined);
  assert.strictEqual(rbClear.bars[0].beats[0].notes.find(n => n.s === 5).fx.rhFinger, undefined);
  assert.strictEqual(rbClear.bars[0].beats[1].notes[0].rhFinger, undefined);
  assert.strictEqual(rbClear.bars[0].beats[2].notes[0].rhFinger, undefined);

  // Invalid rhFinger fails cleanly with rollback
  const snapBefore = JSON.stringify(r1.project);
  for (const badOp of [
    { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 3, rhFinger: 'z' },
    { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 3, fx: { rhFinger: 5 } },
    { op: 'set_beat', bar: 1, tick: 0, notes: [{ s: 0, f: 3, rhFinger: -1 }] },
    { op: 'set_technique', bar: 1, tick: 0, string: 0, technique: 'rhFinger', value: 'x' },
  ]) {
    const rBad = patchBars(r1.project, [badOp]);
    assert.strictEqual(rBad.ok, false, `Expected invalid rhFinger to fail: ${JSON.stringify(badOp)}`);
    assert(rBad.errors.some(e => /Invalid rhFinger/i.test(e)), `Expected clear error message, got: ${JSON.stringify(rBad.errors)}`);
  }
  assert.strictEqual(JSON.stringify(r1.project), snapBefore);

  // 4) Cross-time left-hand finger hold conflict detection (FINGER_HOLD_CONFLICT)
  // (a) Cross-beat same-finger different-fret overlap -> warning
  let pConflict = createBlankScore({ bars: 2 });
  pConflict = patchBars(pConflict, [
    { op: 'set_note', bar: 1, tick: 0, string: 4, fret: 2, len: 1920, fx: { finger: 1 } },
    { op: 'set_note', bar: 1, tick: 960, string: 2, fret: 4, len: 960, fx: { finger: 1 } },
    // Cross-bar overlap: Bar 1 tick 2880 (len 1920 -> ends at Bar 2 tick 960) vs Bar 2 tick 0
    { op: 'set_note', bar: 1, tick: 2880, string: 5, fret: 3, len: 1920, fx: { finger: 0 } },
    { op: 'set_note', bar: 2, tick: 0, string: 3, fret: 5, len: 960, fx: { finger: 0 } },
  ]).project;
  const vConf = validateFingering(pConflict);
  const holdConflicts = vConf.issues.filter(i => i.code === 'FINGER_HOLD_CONFLICT');
  assert.strictEqual(holdConflicts.length, 2, `Expected 2 cross-time hold conflicts, got: ${JSON.stringify(holdConflicts)}`);
  assert(holdConflicts.every(i => i.severity === 'warning'));
  assert(holdConflicts.some(i => i.bar === 1 && i.tick === 960 && i.conflictWith.bar === 1 && i.conflictWith.tick === 0));
  assert(holdConflicts.some(i => i.bar === 2 && i.tick === 0 && i.conflictWith.bar === 1 && i.conflictWith.tick === 2880 && i.finger === 0));

  // (b) Valid single-finger barre (same physical fret), same-string transition, staccato/choke truncation, and non-LH exclusion -> 0 conflicts
  let pValidHold = createBlankScore({ bars: 2 });
  pValidHold = patchBars(pValidHold, [
    // Valid index barre at fret 2 across strings 5 -> 2
    { op: 'set_note', bar: 1, tick: 0, string: 5, fret: 2, len: 1920, fx: { finger: 1 } },
    { op: 'set_note', bar: 1, tick: 960, string: 2, fret: 2, len: 960, fx: { finger: 1 } },
    // Same-string finger transition (truncates prior note on same string)
    { op: 'set_note', bar: 1, tick: 1920, string: 0, fret: 3, len: 1920, fx: { finger: 2 } },
    { op: 'set_note', bar: 1, tick: 2400, string: 0, fret: 5, len: 960, fx: { finger: 2 } },
    // Staccato (fx.short) cuts Bar 2 tick 0 short so tick 480 does not conflict
    { op: 'set_note', bar: 2, tick: 0, string: 3, fret: 2, len: 960, fx: { finger: 3, short: true } },
    { op: 'set_note', bar: 2, tick: 480, string: 1, fret: 4, len: 480, fx: { finger: 3 } },
    // Non-LH note (rightTap) must not conflict with held LH finger
    { op: 'set_note', bar: 2, tick: 960, string: 4, fret: 3, len: 1920, fx: { finger: 4 } },
    { op: 'set_note', bar: 2, tick: 1440, string: 0, fret: 12, len: 480, fx: { finger: 4, rightTap: true } },
  ]).project;
  const vValidHold = validateFingering(pValidHold);
  const falseHoldConflicts = vValidHold.issues.filter(i => i.code === 'FINGER_HOLD_CONFLICT');
  assert.strictEqual(falseHoldConflicts.length, 0, `Expected 0 false hold conflicts, got: ${JSON.stringify(falseHoldConflicts)}`);

  // (c) Trapped open string inside same-fret barre -> emits FINGER_HOLD_CONFLICT
  let pTrapped = createBlankScore({ bars: 1 });
  pTrapped = patchBars(pTrapped, [
    { op: 'set_beat', bar: 1, tick: 0, len: 1920, notes: [{ s: 4, f: 2, fx: { finger: 1, len: 1920 } }, { s: 2, f: 0, fx: { len: 1920 } }] },
    { op: 'set_note', bar: 1, tick: 960, string: 0, fret: 2, len: 960, fx: { finger: 1 } },
  ]).project;
  const vTrapped = validateFingering(pTrapped);
  assert(vTrapped.issues.some(i => i.code === 'FINGER_HOLD_CONFLICT'), 'Same-fret barre trapping an intermediate open string must warn');

  // (d) Explicit ring-hold (hold:'hold') reports distinct subsequent conflicts while capping runaway spam at 4 per origin
  let pRingHold = createBlankScore({ bars: 6 });
  pRingHold = patchBars(pRingHold, [
    { op: 'set_note', bar: 1, tick: 0, string: 4, fret: 3, len: 480, fx: { finger: 1, hold: 'hold' } },
    { op: 'set_note', bar: 1, tick: 960, string: 2, fret: 5, len: 480, fx: { finger: 1 } },
    { op: 'set_note', bar: 1, tick: 1920, string: 1, fret: 7, len: 480, fx: { finger: 1 } },
    { op: 'set_note', bar: 2, tick: 0, string: 0, fret: 8, len: 480, fx: { finger: 1 } },
    { op: 'set_note', bar: 3, tick: 0, string: 3, fret: 6, len: 480, fx: { finger: 1 } },
    { op: 'set_note', bar: 4, tick: 0, string: 2, fret: 9, len: 480, fx: { finger: 1 } },
    { op: 'set_note', bar: 5, tick: 0, string: 1, fret: 10, len: 480, fx: { finger: 1 } },
  ]).project;
  const vRingHold = validateFingering(pRingHold);
  const ringConflicts = vRingHold.issues.filter(i => i.code === 'FINGER_HOLD_CONFLICT');
  assert.strictEqual(ringConflicts.length, 4, `Expected origin cap of 4 conflicts for hold:'hold', got: ${ringConflicts.length}`);
  assert(ringConflicts.some(i => i.bar === 1 && i.tick === 960 && i.conflictWith.bar === 1 && i.conflictWith.tick === 0), 'Must report conflict at Bar 1 tick 960 fret 5');
  assert(ringConflicts.some(i => i.bar === 1 && i.tick === 1920 && i.conflictWith.bar === 1 && i.conflictWith.tick === 0), 'Must also report conflict at Bar 1 tick 1920 fret 7');

  // Ring-hold open string (writtenRing) past its len triggers trapped-open-barre; finite expired open string does not false-positive
  let pOpenRingTrap = createBlankScore({ bars: 1 });
  pOpenRingTrap = patchBars(pOpenRingTrap, [
    { op: 'set_beat', bar: 1, tick: 0, len: 480, notes: [{ s: 4, f: 3, fx: { finger: 1, len: 1920 } }, { s: 2, f: 0, fx: { len: 480, writtenRing: true } }] },
    { op: 'set_note', bar: 1, tick: 960, string: 0, fret: 3, len: 960, fx: { finger: 1 } },
  ]).project;
  const vOpenRingTrap = validateFingering(pOpenRingTrap);
  assert.strictEqual(
    vOpenRingTrap.issues.filter(i => i.code === 'FINGER_HOLD_CONFLICT').length,
    1,
    'Explicit writtenRing open string (past beatLen 480) must be detected as trapped by barre at tick 960'
  );

  // (e) Intermediate open string plucked AFTER a same-fret barre is already formed triggers trapped_open_barre
  let pOpenAfterBarre = createBlankScore({ bars: 1 });
  pOpenAfterBarre = patchBars(pOpenAfterBarre, [
    { op: 'set_note', bar: 1, tick: 0, string: 1, fret: 5, len: 1920, fx: { finger: 1 } },
    { op: 'set_note', bar: 1, tick: 240, string: 3, fret: 5, len: 1920, fx: { finger: 1 } },
    { op: 'set_note', bar: 1, tick: 480, string: 2, fret: 0, len: 480 },
  ]).project;
  const vOpenAfterBarre = validateFingering(pOpenAfterBarre);
  const openAfterConflicts = vOpenAfterBarre.issues.filter(i => i.code === 'FINGER_HOLD_CONFLICT');
  assert.strictEqual(openAfterConflicts.length, 1, `Expected 1 trapped_open_barre conflict on arriving open string, got: ${JSON.stringify(openAfterConflicts)}`);
  assert.strictEqual(openAfterConflicts[0].bar, 1);
  assert.strictEqual(openAfterConflicts[0].tick, 480);
  assert.strictEqual(openAfterConflicts[0].string, 2);
  assert.strictEqual(openAfterConflicts[0].finger, 1);

  // (f) Simultaneously formed barre at tick 480 over an already-ringing open string from tick 0 (len: 1920)
  let pSimulBarreOverOpen = createBlankScore({ bars: 1 });
  pSimulBarreOverOpen = patchBars(pSimulBarreOverOpen, [
    { op: 'set_note', bar: 1, tick: 0, string: 2, fret: 0, len: 1920 },
    {
      op: 'set_beat',
      bar: 1,
      tick: 480,
      len: 960,
      notes: [
        { s: 1, f: 5, fx: { finger: 1, len: 960 } },
        { s: 3, f: 5, fx: { finger: 1, len: 960 } },
      ],
    },
  ]).project;
  const vSimulBarreOverOpen = validateFingering(pSimulBarreOverOpen);
  const simulOverOpenConflicts = vSimulBarreOverOpen.issues.filter(i => i.code === 'FINGER_HOLD_CONFLICT');
  assert.strictEqual(simulOverOpenConflicts.length, 1, `Expected 1 conflict for simultaneous barre over ringing open string, got: ${JSON.stringify(simulOverOpenConflicts)}`);
  assert.strictEqual(simulOverOpenConflicts[0].bar, 1);
  assert.strictEqual(simulOverOpenConflicts[0].tick, 480);
  assert.strictEqual(simulOverOpenConflicts[0].finger, 1);

  // Simultaneous onset of barre completion + intermediate open string must not double-emit
  let pSimulOpenBarre = createBlankScore({ bars: 1 });
  pSimulOpenBarre = patchBars(pSimulOpenBarre, [
    { op: 'set_note', bar: 1, tick: 0, string: 1, fret: 5, len: 1920, fx: { finger: 1 } },
    { op: 'set_beat', bar: 1, tick: 480, len: 960, notes: [{ s: 3, f: 5, fx: { finger: 1, len: 960 } }, { s: 2, f: 0, fx: { len: 960 } }] },
  ]).project;
  const vSimulOpenBarre = validateFingering(pSimulOpenBarre);
  assert.strictEqual(
    vSimulOpenBarre.issues.filter(i => i.code === 'FINGER_HOLD_CONFLICT').length,
    1,
    'Simultaneous barre completion + open string must emit exactly 1 conflict (no duplicate)'
  );

  // 5) Multi-bar fretted sustain cap in fretting.js (without fx.len)
  const pCap = core.blank();
  pCap.bpm = pCap.base = 120;
  pCap.resonate = true;
  pCap.bars = Array.from({ length: 10 }, () => core.bar(4, 4));
  // Bar 1 beat 0: fretted note WITHOUT fx.len, open string WITHOUT fx.len, NH WITHOUT fx.len, and explicit writtenRing fretted note
  pCap.bars[0].cols[0] = {
    mode: 'pick',
    v: 82,
    f: [5, 0, 12, 3, null, null],
    fx: {
      0: {}, // fretted note without fx.len -> must cap cleanly (~1.7s), NOT ring 20s!
      1: {}, // open string -> rings to final
      2: { harmonicType: 1, pitch: 55 + 12, touch: 12 }, // NH -> rings to final
      3: { writtenRing: true }, // explicit letRing -> rings to final
    },
  };
  core.syncActiveTrack(pCap);
  const tmCap = core.timing(pCap);
  const evsCap = core.performanceNotes(pCap, tmCap, 0);
  const evFretted = evsCap.find(e => e.s === 0 && e.f === 5);
  const evOpen = evsCap.find(e => e.s === 1 && e.f === 0);
  const evNh = evsCap.find(e => e.s === 2 && e.f === 12);
  const evRing = evsCap.find(e => e.s === 3 && e.f === 3);
  assert(evFretted, 'Missing fretted event');
  assert(evFretted.end < 3.5, `Fretted note without fx.len must cap cleanly instead of ringing to song end (got end=${evFretted.end}s vs total=${tmCap.time}s)`);
  assert(evFretted.end >= 1.5, `Fretted note without fx.len should retain natural sustain room (got ${evFretted.end}s)`);
  assert(evOpen.end >= tmCap.time, `Open string must still ring to final (got ${evOpen.end}s vs ${tmCap.time}s)`);
  assert(evNh.end >= tmCap.time, `Natural harmonic must still ring to final (got ${evNh.end}s vs ${tmCap.time}s)`);
  assert(evRing.end >= tmCap.time, `Explicit writtenRing fretted note must still ring to final (got ${evRing.end}s vs ${tmCap.time}s)`);
});

test('Issue #65: acoustics profile, zone:tasto, pluckPos/releaseMs, layered readBars, sustain inspector, resetPerformance, and UNBOUNDED_SUSTAIN', () => {
  const core = loadGenmuCore();

  // 1) Model acoustics helpers & sparse normalization
  assert.deepStrictEqual(core.VALID_BODY_PRESETS, ['neutral', 'om-fingerstyle', 'dreadnought', 'parlor', 'warm-studio']);
  assert.deepStrictEqual(core.ACOUSTICS_KEYS, ['bodyWarmth', 'topBrightness', 'airResonance', 'stringCoupling']);
  assert(core.VALID_PLUCK_ZONES.includes('tasto'), 'VALID_PLUCK_ZONES must include tasto');
  assert.strictEqual(core.normalizeAcoustics(null), null);
  assert.strictEqual(core.normalizeAcoustics({ bodyPreset: 'neutral', bodyWarmth: 50, topBrightness: 50, airResonance: 50, stringCoupling: 50 }), null);
  assert.deepStrictEqual(
    core.normalizeAcoustics({ bodyPreset: 'dreadnought', bodyWarmth: 62.4, topBrightness: 50, airResonance: 70 }),
    { bodyPreset: 'dreadnought', bodyWarmth: 62, airResonance: 70 }
  );
  assert.deepStrictEqual(core.acousticsValues(null), {
    bodyPreset: 'neutral',
    bodyWarmth: 50,
    topBrightness: 50,
    airResonance: 50,
    stringCoupling: 50,
  });
  const effNeutral = core.resolveEffectiveAcoustics(null);
  assert.strictEqual(effNeutral.isNeutral, true);
  assert.strictEqual(effNeutral.cavDb, 0);
  assert.strictEqual(effNeutral.airScale, 1);
  assert.strictEqual(effNeutral.couplingScale, 1);
  const effDread = core.resolveEffectiveAcoustics({ bodyPreset: 'dreadnought', bodyWarmth: 75 });
  assert.strictEqual(effDread.isNeutral, false);
  assert(effDread.cavDb > 2.0 && effDread.cavDb <= 4.5, `Expected positive bounded cavDb for dreadnought, got ${effDread.cavDb}`);
  assert(effDread.boxDb < -1.0, `Expected scooped boxDb for dreadnought, got ${effDread.boxDb}`);

  // 2) validate.js accepts valid acoustics / pluckPos / releaseMs / zone:tasto, normalizes neutral, rejects bad values
  const pVal = core.blank();
  pVal.acoustics = { bodyPreset: 'neutral', bodyWarmth: 50 };
  core.validate(pVal);
  assert.strictEqual(pVal.acoustics, undefined, 'Neutral acoustics must be stripped to undefined');
  assert.strictEqual(pVal.tracks[0].acoustics, undefined);

  const pAc = core.blank();
  pAc.acoustics = { bodyPreset: 'om-fingerstyle', topBrightness: 64 };
  core.validate(pAc);
  assert.deepStrictEqual(core.toHostPlain(pAc.acoustics), { bodyPreset: 'om-fingerstyle', topBrightness: 64 });
  assert.deepStrictEqual(core.toHostPlain(pAc.tracks[0].acoustics), { bodyPreset: 'om-fingerstyle', topBrightness: 64 });

  for (const badAc of [
    { bodyPreset: 'jumbo' },
    { bodyWarmth: 101 },
    { topBrightness: -1 },
    { unknownSlider: 50 },
    ['dreadnought'],
  ]) {
    const pBad = core.blank();
    pBad.acoustics = badAc;
    assert.throws(() => core.validate(pBad), `Expected validate() to reject acoustics=${JSON.stringify(badAc)}`);
  }

  for (const badFx of [
    { pluckPos: -1 },
    { pluckPos: 101 },
    { releaseMs: 7 },
    { releaseMs: 351 },
    { dead: true, zone: 'tasto' },
  ]) {
    const pBadFx = core.blank();
    pBadFx.bars[0].cols[0] = { mode: 'pick', v: 80, f: [3, null, null, null, null, null], fx: { 0: { len: 960, ...badFx } } };
    core.syncActiveTrack(pBadFx);
    assert.throws(() => core.validate(pBadFx), `Expected validate() to reject fx=${JSON.stringify(badFx)}`);
  }

  // 3) patchBars: setAcoustics, zone:tasto, pluckPos, releaseMs, nail, hit.tone, autoPerc
  let p = createBlankScore({ title: 'Layer Test', bpm: 80, bars: 4 });
  const rSetup = patchBars(p, [
    { op: 'setAcoustics', acoustics: { bodyPreset: 'warm-studio', bodyWarmth: 68, stringCoupling: 72 } },
    {
      op: 'set_note',
      bar: 1,
      tick: 0,
      string: 0,
      fret: 5,
      len: 960,
      rhFinger: 'a',
      fx: {
        finger: 1,
        zone: 'tasto',
        nail: 25,
        pluckPos: 80,
        releaseMs: 140,
        hold: 'damp',
        force: 88,
        buzzMode: 'light',
      },
    },
    {
      op: 'set_note',
      bar: 1,
      tick: 960,
      string: 1,
      fret: 3,
      len: 960,
      fx: { finger: 2, writtenRing: true, hold: 'hold', nail: 90, strict: true },
    },
    {
      op: 'set_note',
      bar: 1,
      tick: 1920,
      string: 2,
      fret: 5,
      len: 960,
      fx: { slide: -3, exit: true, hold: 'lift', travelMs: 110, motion: 'early' },
    },
    { op: 'set_note', bar: 2, tick: 0, string: 0, fret: 7, len: 960 },
    { op: 'set_technique', bar: 2, tick: 0, string: 0, technique: 'zone', value: 'tasto' },
    { op: 'set_beat', bar: 1, tick: 2880, len: 960, autoPerc: 40, notes: [{ s: 4, f: 0, fx: { len: 960, pluckPos: 20, releaseMs: 25 } }] },
    { op: 'set_hit', bar: 1, tick: 0, kind: 'pm', velocity: 82, transient: 75, low: 65 },
  ]);
  assert.strictEqual(rSetup.ok, true, JSON.stringify(rSetup.errors));
  p = rSetup.project;
  assert.deepStrictEqual(p.tracks[0].acoustics, { bodyPreset: 'warm-studio', bodyWarmth: 68, stringCoupling: 72 });
  assert.strictEqual(p.bars[1].cols[0].fx[0].zone, 'tasto');

  // 4) readBars layer='all' vs 'score' vs 'performance' & sustain:true
  const rbAll = readBars(p, { fromBar: 1, toBar: 2 });
  assert.deepStrictEqual(rbAll.acoustics, { bodyPreset: 'warm-studio', bodyWarmth: 68, stringCoupling: 72 });
  const n0All = rbAll.bars[0].beats[0].notes.find(n => n.s === 0);
  assert.strictEqual(n0All.fx.zone, 'tasto');
  assert.strictEqual(n0All.fx.nail, 25);
  assert.strictEqual(n0All.fx.pluckPos, 80);
  assert.strictEqual(n0All.fx.releaseMs, 140);
  assert.strictEqual(rbAll.bars[0].beats[0].hits[0].tone.transient, 75);
  assert.strictEqual(rbAll.bars[0].beats[3].autoPerc, 40);

  const rbScore = readBars(p, { fromBar: 1, toBar: 2, layer: 'score' });
  assert.strictEqual(rbScore.layer, 'score');
  assert.strictEqual(rbScore.acoustics, undefined, 'score layer must omit acoustics');
  const n0Score = rbScore.bars[0].beats[0].notes.find(n => n.s === 0);
  assert.strictEqual(n0Score.fx.zone, 'tasto', 'score layer must keep zone');
  assert.strictEqual(n0Score.fx.finger, 1, 'score layer must keep finger');
  assert.strictEqual(n0Score.rhFinger, 'a', 'score layer must keep rhFinger');
  for (const stripped of ['nail', 'pluckPos', 'releaseMs', 'force', 'travelMs', 'entryMs', 'motion', 'buzzMode', 'strict']) {
    assert.strictEqual(n0Score.fx[stripped], undefined, `score layer must strip ${stripped}`);
  }
  assert.strictEqual(rbScore.bars[0].beats[0].hits[0].tone, undefined, 'score layer must omit hit.tone');
  assert.strictEqual(rbScore.bars[0].beats[3].autoPerc, undefined, 'score layer must omit autoPerc');

  const rbPerf = readBars(p, { fromBar: 1, toBar: 2, layer: 'performance', sustain: true });
  assert.strictEqual(rbPerf.layer, 'performance');
  assert.deepStrictEqual(rbPerf.acoustics.overrides, { bodyPreset: 'warm-studio', bodyWarmth: 68, stringCoupling: 72 });
  assert.strictEqual(rbPerf.acoustics.resolved.bodyPreset, 'warm-studio');
  assert.strictEqual(rbPerf.acoustics.resolved.bodyWarmth, 68);
  assert.strictEqual(rbPerf.acoustics.effective.isNeutral, false);
  const n0Perf = rbPerf.bars[0].beats[0].notes.find(n => n.s === 0);
  assert.strictEqual(n0Perf.performance.nail, 25);
  assert.strictEqual(n0Perf.performance.pluckPos, 80);
  assert.strictEqual(n0Perf.performance.releaseMs, 140);
  assert.strictEqual(n0Perf.performance.hold, 'damp');
  assert(n0Perf.sustain && typeof n0Perf.sustain.sustainSec === 'number', 'sustain:true must attach sustain info');
  assert.strictEqual(n0Perf.sustain.dampReason, 'damp');
  assert(Math.abs(n0Perf.sustain.notatedEndSec - 0.75) < 0.02, `Expected 1 beat @ 80 BPM = 0.75s, got ${n0Perf.sustain.notatedEndSec}`);
  const n4Perf = rbPerf.bars[0].beats[3].notes.find(n => n.s === 4);
  assert.strictEqual(n4Perf.sustain.dampReason, 'songEnd');

  // 5) resetPerformance: partial bar range preserves track acoustics; whole-track clears acoustics & preserves Score-Layer fields
  const rPartialReset = patchBars(p, [{ op: 'resetPerformance', fromBar: 1, toBar: 1 }]);
  assert.strictEqual(rPartialReset.ok, true, JSON.stringify(rPartialReset.errors));
  assert.deepStrictEqual(rPartialReset.project.tracks[0].acoustics, { bodyPreset: 'warm-studio', bodyWarmth: 68, stringCoupling: 72 }, 'Partial range resetPerformance keeps acoustics by default');
  const pReset0 = rPartialReset.project.bars[0].cols[0].fx[0];
  assert.strictEqual(pReset0.zone, 'tasto');
  assert.strictEqual(pReset0.finger, 1);
  assert.strictEqual(pReset0.rhFinger, 3);
  assert.strictEqual(pReset0.nail, undefined);
  assert.strictEqual(pReset0.pluckPos, undefined);
  assert.strictEqual(pReset0.releaseMs, undefined);
  assert.strictEqual(pReset0.hold, undefined, 'resetPerformance strips hold:damp');
  assert.strictEqual(pReset0.force, undefined);
  assert.strictEqual(pReset0.buzzMode, undefined);
  const pResetRing = rPartialReset.project.bars[0].cols[960].fx[1];
  assert.strictEqual(pResetRing.hold, 'hold', 'resetPerformance preserves Score-Layer hold:hold');
  assert.strictEqual(pResetRing.writtenRing, true);
  assert.strictEqual(pResetRing.strict, undefined);
  const pResetExit = rPartialReset.project.bars[0].cols[1920].fx[2];
  assert.strictEqual(pResetExit.exit, true);
  assert.strictEqual(pResetExit.hold, 'lift', 'resetPerformance preserves exit slide hold:lift');
  assert.strictEqual(pResetExit.travelMs, undefined);
  assert.strictEqual(pResetExit.motion, undefined);
  assert.strictEqual(rPartialReset.project.bars[0].cols[2880].autoPerc, undefined);
  assert.strictEqual(rPartialReset.project.bars[0].hits[0].length, 5, 'resetPerformance strips hit tone h[5]');

  const rFullReset = patchBars(p, [{ op: 'resetPerformance' }]);
  assert.strictEqual(rFullReset.ok, true, JSON.stringify(rFullReset.errors));
  assert.strictEqual(rFullReset.project.tracks[0].acoustics, undefined, 'Whole-track resetPerformance clears acoustics');
  assert.strictEqual(rFullReset.project.acoustics, undefined);

  // setAcoustics null resets to neutral
  const rClearAc = patchBars(p, [{ op: 'setAcoustics', acoustics: null }]);
  assert.strictEqual(rClearAc.ok, true);
  assert.strictEqual(rClearAc.project.tracks[0].acoustics, undefined);

  // 6) UNBOUNDED_SUSTAIN warning in validateFingering
  let pUnb = createBlankScore({ title: 'Unbounded Sustain', bpm: 80, bars: 4 });
  pUnb = patchBars(pUnb, [
    { op: 'set_note', bar: 1, tick: 0, string: 5, fret: 0, len: 960 }, // open E2 rings unchecked across all 4 bars (12s!)
    { op: 'set_note', bar: 1, tick: 0, string: 4, fret: 0, len: 960, fx: { writtenRing: true } }, // explicit letRing -> exempt
    { op: 'set_note', bar: 1, tick: 0, string: 3, fret: 0, len: 960, fx: { hold: 'damp' } }, // explicitly damped -> exempt
  ]).project;
  const vUnb = validateFingering(pUnb);
  const unbIssues = vUnb.issues.filter(i => i.code === 'UNBOUNDED_SUSTAIN');
  assert.strictEqual(unbIssues.length, 1, `Expected exactly 1 UNBOUNDED_SUSTAIN warning, got: ${JSON.stringify(unbIssues)}`);
  assert.strictEqual(unbIssues[0].severity, 'warning');
  assert.strictEqual(unbIssues[0].string, 5);
  assert(unbIssues[0].sustainSec >= 6.0, `Expected sustainSec >= 6.0, got ${unbIssues[0].sustainSec}`);
  assert.strictEqual(typeof unbIssues[0].onsetSec, 'number');
  assert.strictEqual(typeof unbIssues[0].actualEndSec, 'number');

  // < 4 bars must not emit UNBOUNDED_SUSTAIN
  let pShort = createBlankScore({ title: 'Short 3 Bars', bpm: 60, bars: 3 });
  pShort = patchBars(pShort, [{ op: 'set_note', bar: 1, tick: 0, string: 5, fret: 0, len: 960 }]).project;
  assert.strictEqual(validateFingering(pShort).issues.filter(i => i.code === 'UNBOUNDED_SUSTAIN').length, 0);

  // 7) Multi-track non-active trackIndex isolation for setAcoustics & resetPerformance (both opt & op.trackIndex)
  let pMt = createBlankScore({ title: 'MultiTrack Acoustics', bpm: 100, bars: 2 });
  pMt = patchBars(pMt, [
    { op: 'setAcoustics', acoustics: { bodyPreset: 'parlor', bodyWarmth: 62 } },
    { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 5, len: 960, fx: { nail: 20, pluckPos: 80 } },
    { op: 'set_track', action: 'add', kind: 'guitar', name: 'Companion', select: false },
  ]).project;
  assert.strictEqual(pMt.activeTrack, 0);
  // Patch trackIndex: 1 via patchBars option — Track 0 acoustics & top-level mirror must remain untouched
  const rMtSetOpt = patchBars(
    pMt,
    [
      { op: 'setAcoustics', acoustics: { bodyPreset: 'dreadnought', topBrightness: 42 } },
      { op: 'set_note', bar: 1, tick: 0, string: 1, fret: 3, len: 960, fx: { nail: 85, pluckPos: 15 } },
    ],
    { trackIndex: 1 }
  );
  assert.strictEqual(rMtSetOpt.ok, true, JSON.stringify(rMtSetOpt.errors));
  assert.strictEqual(rMtSetOpt.project.activeTrack, 0);
  assert.deepStrictEqual(rMtSetOpt.project.tracks[0].acoustics, { bodyPreset: 'parlor', bodyWarmth: 62 });
  assert.deepStrictEqual(rMtSetOpt.project.acoustics, { bodyPreset: 'parlor', bodyWarmth: 62 });
  assert.deepStrictEqual(rMtSetOpt.project.tracks[1].acoustics, { bodyPreset: 'dreadnought', topBrightness: 42 });

  // Reset performance on trackIndex: 1 via patchBars option — Track 0 acoustics & fx untouched
  const rMtResetOpt = patchBars(rMtSetOpt.project, [{ op: 'resetPerformance' }], { trackIndex: 1 });
  assert.strictEqual(rMtResetOpt.ok, true, JSON.stringify(rMtResetOpt.errors));
  assert.strictEqual(rMtResetOpt.project.activeTrack, 0);
  assert.deepStrictEqual(rMtResetOpt.project.tracks[0].acoustics, { bodyPreset: 'parlor', bodyWarmth: 62 });
  assert.deepStrictEqual(rMtResetOpt.project.acoustics, { bodyPreset: 'parlor', bodyWarmth: 62 });
  assert.strictEqual(rMtResetOpt.project.tracks[0].bars[0].cols[0].fx[0].nail, 20);
  assert.strictEqual(rMtResetOpt.project.tracks[1].acoustics, undefined);
  assert.strictEqual(rMtResetOpt.project.tracks[1].bars[0].cols[0].fx[1].nail, undefined);

  // Also test per-op trackIndex on non-active track directly without top-level trackIndex option
  const rMtSetOp = patchBars(rMtResetOpt.project, [
    { op: 'setAcoustics', trackIndex: 1, acoustics: { bodyPreset: 'warm-studio' } },
  ]);
  assert.strictEqual(rMtSetOp.ok, true, JSON.stringify(rMtSetOp.errors));
  assert.deepStrictEqual(rMtSetOp.project.tracks[0].acoustics, { bodyPreset: 'parlor', bodyWarmth: 62 });
  assert.deepStrictEqual(rMtSetOp.project.acoustics, { bodyPreset: 'parlor', bodyWarmth: 62 });
  assert.deepStrictEqual(rMtSetOp.project.tracks[1].acoustics, { bodyPreset: 'warm-studio' });

  const rMtResetOp = patchBars(rMtSetOp.project, [{ op: 'resetPerformance', trackIndex: 1 }]);
  assert.strictEqual(rMtResetOp.ok, true, JSON.stringify(rMtResetOp.errors));
  assert.deepStrictEqual(rMtResetOp.project.tracks[0].acoustics, { bodyPreset: 'parlor', bodyWarmth: 62 });
  assert.deepStrictEqual(rMtResetOp.project.acoustics, { bodyPreset: 'parlor', bodyWarmth: 62 });
  assert.strictEqual(rMtResetOp.project.tracks[1].acoustics, undefined);

  // 8) Mixed-meter UNBOUNDED_SUSTAIN counterexamples
  // 8a) False-negative guard: [4/4, 2/4, 2/4, 4/4] @ 80 BPM: Bar 1 tick 0 -> Bar 4 tick 0 = 7680 ticks = 6.0s (3 full bars) -> MUST warn
  let pMixedFn = createBlankScore({ title: 'MixedMeter FN', bpm: 80, bars: 4 });
  pMixedFn = patchBars(pMixedFn, [
    { op: 'set_bar_meta', bar: 2, timeSig: [2, 4] },
    { op: 'set_bar_meta', bar: 3, timeSig: [2, 4] },
    { op: 'set_note', bar: 1, tick: 0, string: 5, fret: 0, len: 960 },
    { op: 'set_note', bar: 4, tick: 0, string: 5, fret: 0, len: 960, fx: { hold: 'damp' } },
  ]).project;
  const vMixedFn = validateFingering(pMixedFn);
  const mixedFnUnb = vMixedFn.issues.filter(i => i.code === 'UNBOUNDED_SUSTAIN');
  assert.strictEqual(mixedFnUnb.length, 1, `Expected UNBOUNDED_SUSTAIN on [4/4,2/4,2/4,4/4] 6.0s 3-bar sustain, got: ${JSON.stringify(mixedFnUnb)}`);
  assert.strictEqual(mixedFnUnb[0].bar, 1);
  assert.strictEqual(mixedFnUnb[0].string, 5);

  // 8b) False-positive guard: [2/4, 4/4, 4/4, 4/4] @ 60 BPM: Bar 1 tick 0 -> Bar 3 tick 960 = 6720 ticks = 7.0s (< 3 full bars, ends before Bar 4) -> MUST NOT warn
  let pMixedFp = createBlankScore({ title: 'MixedMeter FP', bpm: 60, bars: 4 });
  pMixedFp = patchBars(pMixedFp, [
    { op: 'set_bar_meta', bar: 1, timeSig: [2, 4] },
    { op: 'set_note', bar: 1, tick: 0, string: 5, fret: 0, len: 960 },
    { op: 'set_note', bar: 3, tick: 960, string: 5, fret: 0, len: 960, fx: { hold: 'damp' } },
  ]).project;
  const vMixedFp = validateFingering(pMixedFp);
  const mixedFpUnb = vMixedFp.issues.filter(i => i.code === 'UNBOUNDED_SUSTAIN');
  assert.strictEqual(mixedFpUnb.length, 0, `Must NOT emit UNBOUNDED_SUSTAIN before 3 actual bars on [2/4,4/4,4/4,4/4], got: ${JSON.stringify(mixedFpUnb)}`);
});

(async () => {
  try {
    const renderer = createRenderer();
    await assert.rejects(
      () => renderer.renderSegment(createBlankScore({ bars: 1 }), { padTailSec: 15 }),
      /padTailSec/
    );
    await assert.rejects(
      () => renderer.renderSegment(createBlankScore({ bars: 1 }), { padTailSec: -1 }),
      /padTailSec/
    );
    passed++;
    console.log('  PASS  render-offline.js rejects out-of-range padTailSec before browser launch');
  } catch (err) {
    failed++;
    console.error('  FAIL  render-offline.js padTailSec bounds');
    console.error('       ', err && err.stack ? err.stack : err);
  }
  try {
    const { runCli } = require('../tools/genmu-cli.cjs');
    let pCli = createBlankScore({ bars: 1 });
    pCli = patchBars(pCli, [
      { op: 'set_beat', bar: 1, tick: 0, len: 480, autoPerc: 0, notes: [{ s: 4, f: 0, fx: { dead: true } }] },
      { op: 'set_hit', bar: 1, tick: 0, kind: 'pm', velocity: 84, transient: 85, low: 70 },
    ]).project;
    let outStr = '';
    const code = await runCli(['read', 'dummy.genmu.json'], {
      deps: { loadScoreFile: async () => pCli },
      stdout: { write(s) { outStr += s; } },
      stderr: { write() {} },
    });
    assert.strictEqual(code, 0);
    assert(outStr.includes('autoPerc=0%'), `Expected autoPerc=0% in CLI read output:\n${outStr}`);
    assert(outStr.includes('"transient":85'), `Expected hit tone in CLI read output:\n${outStr}`);
    passed++;
    console.log('  PASS  genmu-cli read human output includes autoPerc and hit tone');

    // Issue #65 CLI --layer & --sustain tests
    let pCli65 = createBlankScore({ bpm: 100, bars: 2 });
    pCli65 = patchBars(pCli65, [
      { op: 'setAcoustics', acoustics: { bodyPreset: 'parlor', topBrightness: 62 } },
      { op: 'set_note', bar: 1, tick: 0, string: 0, fret: 5, len: 960, fx: { zone: 'tasto', nail: 20, pluckPos: 85, releaseMs: 120, hold: 'damp' } },
    ]).project;
    let outPerf = '';
    const cPerf = await runCli(['read', 'dummy.genmu.json', '--layer', 'performance', '--sustain', '--json'], {
      deps: { loadScoreFile: async () => pCli65 },
      stdout: { write(s) { outPerf += s; } },
      stderr: { write() {} },
    });
    assert.strictEqual(cPerf, 0);
    const jPerf = JSON.parse(outPerf);
    assert.strictEqual(jPerf.layer, 'performance');
    assert.strictEqual(jPerf.acoustics.resolved.bodyPreset, 'parlor');
    assert.strictEqual(jPerf.bars[0].beats[0].notes[0].sustain.dampReason, 'damp');
    assert.strictEqual(jPerf.bars[0].beats[0].notes[0].performance.pluckPos, 85);

    let outScore = '';
    const cScore = await runCli(['read', 'dummy.genmu.json', '--layer', 'score', '--json'], {
      deps: { loadScoreFile: async () => pCli65 },
      stdout: { write(s) { outScore += s; } },
      stderr: { write() {} },
    });
    assert.strictEqual(cScore, 0);
    const jScore = JSON.parse(outScore);
    assert.strictEqual(jScore.layer, 'score');
    assert.strictEqual(jScore.acoustics, undefined);
    assert.strictEqual(jScore.bars[0].beats[0].notes[0].fx.zone, 'tasto');
    assert.strictEqual(jScore.bars[0].beats[0].notes[0].fx.nail, undefined);
    assert.strictEqual(jScore.bars[0].beats[0].notes[0].fx.pluckPos, undefined);
    assert.strictEqual(jScore.bars[0].beats[0].notes[0].fx.releaseMs, undefined);
    passed++;
    console.log('  PASS  genmu-cli read --layer score|performance and --sustain');
  } catch (err) {
    failed++;
    console.error('  FAIL  genmu-cli read human output for Issue #52');
    console.error('       ', err && err.stack ? err.stack : err);
  }

  // Issue #66: Spectral balance/brightness tilt, transient sharpness, sustain ring-over & CLI diff summary
  try {
    const { diffAudio } = require('../packages/ai/audio-diff.js');
    const { runCli } = require('../tools/genmu-cli.cjs');
    const sr = 24000;

    function applyHighShelf(input, sampleRate, freqHz, gainDb) {
      const A = Math.pow(10, gainDb / 40);
      const w0 = (2 * Math.PI * freqHz) / sampleRate;
      const cosW = Math.cos(w0);
      const sinW = Math.sin(w0);
      const alpha = (sinW / 2) * Math.sqrt(2);
      const sqrtA2 = 2 * Math.sqrt(A) * alpha;
      const b0 = A * ((A + 1) + (A - 1) * cosW + sqrtA2);
      const b1 = -2 * A * ((A - 1) + (A + 1) * cosW);
      const b2 = A * ((A + 1) + (A - 1) * cosW - sqrtA2);
      const a0 = (A + 1) - (A - 1) * cosW + sqrtA2;
      const a1 = 2 * ((A - 1) - (A + 1) * cosW);
      const a2 = (A + 1) - (A - 1) * cosW - sqrtA2;
      const out = new Float32Array(input.length);
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < input.length; i++) {
        const x0 = input[i];
        const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
        out[i] = y0;
        x2 = x1; x1 = x0; y2 = y1; y1 = y0;
      }
      return out;
    }

    function synthPluckSequence(notes, durSec, opts = {}) {
      const n = Math.round(durSec * sr);
      const buf = new Float32Array(n);
      const attackMs = opts.attackMs ?? 2;
      const spikeGain = opts.spikeGain ?? 0;
      const spikeTauSec = opts.spikeTauSec ?? 0.006;
      for (const note of notes) {
        const f0 = 440 * Math.pow(2, (note.midi - 69) / 12);
        const startI = Math.round(note.at * sr);
        const endI = Math.min(n, Math.round((note.at + note.dur) * sr));
        const atkSamples = Math.max(1, Math.round((attackMs / 1000) * sr));
        const relSamples = Math.max(1, Math.round(((note.releaseMs ?? 20) / 1000) * sr));
        for (let i = startI; i < endI; i++) {
          const t = (i - startI) / sr;
          const atk = Math.min(1, (i - startI) / atkSamples);
          const rel = Math.min(1, (endI - i) / relSamples);
          const decay = Math.exp(-t * (note.decayRate ?? 1.4));
          const spike = spikeGain > 0 ? 1 + spikeGain * Math.exp(-t / spikeTauSec) : 1;
          const mod = note.modDepth ? 1 + note.modDepth * Math.sin(2 * Math.PI * (note.modHz ?? 6) * t) : 1;
          const amp = note.amp ?? 1;
          let s = 0;
          for (let h = 1; h <= 14; h++) {
            const hz = f0 * h;
            if (hz > 9500) break;
            s += (0.22 / Math.pow(h, 0.65)) * Math.sin(2 * Math.PI * hz * t);
          }
          buf[i] += s * atk * rel * decay * spike * mod * amp;
        }
      }
      return buf;
    }

    // (A) 4-Band Spectral Balance & Brightness Tilt (+6 dB / -6 dB high-shelf at 2 kHz)
    const brightNotes = [
      { at: 0.05, dur: 0.90, midi: 64 },
      { at: 1.05, dur: 0.90, midi: 67 },
      { at: 2.05, dur: 0.90, midi: 69 },
      { at: 3.05, dur: 0.90, midi: 71 },
    ];
    const refBase = synthPluckSequence(brightNotes, 4.1, { attackMs: 2 });
    const synthBright = applyHighShelf(refBase, sr, 2000, +8.0);
    const synthDark = applyHighShelf(refBase, sr, 2000, -8.0);

    const selfD = diffAudio({ mono: refBase, sampleRate: sr }, { mono: refBase, sampleRate: sr }, { bpm: 120, autoAlign: false });
    assert.strictEqual(selfD.metrics.brightnessDeltaDb, 0, `Self-diff brightnessDeltaDb should be 0 (got ${selfD.metrics.brightnessDeltaDb})`);
    assert.strictEqual(selfD.metrics.transientSharpnessDeltaDb, 0, `Self-diff transientSharpnessDeltaDb should be 0`);
    assert.strictEqual(selfD.metrics.ringoverCount, 0, `Self-diff ringoverCount should be 0`);
    assert.strictEqual(selfD.metrics.sustainTailDeltaDb, 0, `Self-diff sustainTailDeltaDb should be 0`);
    assert.deepStrictEqual(selfD.metrics.spectralBalance, {
      lowBodyDeltaDb: 0,
      woodMidDeltaDb: 0,
      presenceDeltaDb: 0,
      brillianceDeltaDb: 0,
    });

    const brightD = diffAudio({ mono: refBase, sampleRate: sr }, { mono: synthBright, sampleRate: sr }, { bpm: 120, autoAlign: false });
    const darkD = diffAudio({ mono: refBase, sampleRate: sr }, { mono: synthDark, sampleRate: sr }, { bpm: 120, autoAlign: false });
    assert(brightD.metrics.brightnessDeltaDb >= 4.0, `Expected +6dB shelf brightnessDeltaDb >= 4.0, got ${brightD.metrics.brightnessDeltaDb}`);
    assert(
      brightD.metrics.spectralBalance.brillianceDeltaDb >= 3.0 &&
        brightD.metrics.spectralBalance.brillianceDeltaDb - brightD.metrics.spectralBalance.woodMidDeltaDb >= 5.0,
      `Expected +6dB shelf brilliance lift over woodMid, got ${JSON.stringify(brightD.metrics.spectralBalance)}`
    );
    assert(brightD.perBar.length >= 2 && brightD.perBar[0].brightnessDeltaDb >= 4.0, `Expected perBar[0].brightnessDeltaDb >= 4.0, got ${JSON.stringify(brightD.perBar)}`);
    assert(brightD.techniqueHints.some(h => h.kind === 'timbre_too_bright'), `Expected timbre_too_bright hint, got ${JSON.stringify(brightD.techniqueHints)}`);

    assert(darkD.metrics.brightnessDeltaDb <= -4.0, `Expected -6dB shelf brightnessDeltaDb <= -4.0, got ${darkD.metrics.brightnessDeltaDb}`);
    assert(
      darkD.metrics.spectralBalance.brillianceDeltaDb <= -3.0 &&
        darkD.metrics.spectralBalance.brillianceDeltaDb - darkD.metrics.spectralBalance.woodMidDeltaDb <= -5.0,
      `Expected -6dB shelf brilliance cut below woodMid, got ${JSON.stringify(darkD.metrics.spectralBalance)}`
    );
    assert(darkD.perBar.length >= 2 && darkD.perBar[0].brightnessDeltaDb <= -4.0, `Expected perBar[0].brightnessDeltaDb <= -4.0, got ${JSON.stringify(darkD.perBar)}`);
    assert(darkD.techniqueHints.some(h => h.kind === 'timbre_too_dark'), `Expected timbre_too_dark hint, got ${JSON.stringify(darkD.techniqueHints)}`);
    passed++;
    console.log(`  PASS  diffAudio 4-band spectral balance & brightness tilt (+${brightD.metrics.brightnessDeltaDb} dB / ${darkD.metrics.brightnessDeltaDb} dB)`);

    // (B) Attack Transient Sharpness Delta (sharp spike vs rounded 25 ms fade-in)
    const transNotes = [
      { at: 0.10, dur: 0.42, midi: 57, decayRate: 0.5 },
      { at: 0.60, dur: 0.42, midi: 64, decayRate: 0.5 },
      { at: 1.10, dur: 0.42, midi: 60, decayRate: 0.5 },
      { at: 1.60, dur: 0.42, midi: 67, decayRate: 0.5 },
    ];
    const wavSharp = synthPluckSequence(transNotes, 2.2, { attackMs: 1, spikeGain: 1.8, spikeTauSec: 0.007 });
    const wavSoft = synthPluckSequence(transNotes, 2.2, { attackMs: 25, spikeGain: 0 });
    const sharpVsSoft = diffAudio({ mono: wavSoft, sampleRate: sr }, { mono: wavSharp, sampleRate: sr }, { bpm: 120, autoAlign: false });
    const softVsSharp = diffAudio({ mono: wavSharp, sampleRate: sr }, { mono: wavSoft, sampleRate: sr }, { bpm: 120, autoAlign: false });
    assert(sharpVsSoft.metrics.transientSharpnessDeltaDb >= 3.0, `Expected sharp synth transientSharpnessDeltaDb >= +3.0 dB, got ${sharpVsSoft.metrics.transientSharpnessDeltaDb}`);
    assert(sharpVsSoft.perBar[0].transientSharpnessDeltaDb >= 3.0, `Expected perBar[0].transientSharpnessDeltaDb >= +3.0 dB, got ${sharpVsSoft.perBar[0].transientSharpnessDeltaDb}`);
    assert(softVsSharp.metrics.transientSharpnessDeltaDb <= -3.0, `Expected soft synth transientSharpnessDeltaDb <= -3.0 dB, got ${softVsSharp.metrics.transientSharpnessDeltaDb}`);
    assert(softVsSharp.perBar[0].transientSharpnessDeltaDb <= -3.0, `Expected perBar[0].transientSharpnessDeltaDb <= -3.0 dB, got ${softVsSharp.perBar[0].transientSharpnessDeltaDb}`);
    passed++;
    console.log(`  PASS  diffAudio transient sharpness delta (+${sharpVsSoft.metrics.transientSharpnessDeltaDb} dB / ${softVsSharp.metrics.transientSharpnessDeltaDb} dB)`);

    // (C) Sustain Ring-Over Mismatch (ref damps at 0.45s while synth rings until 2.0s)
    const wavRefDamp = synthPluckSequence([{ at: 0.05, dur: 0.40, midi: 57, decayRate: 0.4, releaseMs: 25 }], 2.2, { attackMs: 2 });
    const wavSynRing = synthPluckSequence([{ at: 0.05, dur: 1.95, midi: 57, decayRate: 0.4, releaseMs: 30 }], 2.2, { attackMs: 2 });
    const ringD = diffAudio({ mono: wavRefDamp, sampleRate: sr }, { mono: wavSynRing, sampleRate: sr }, { bpm: 120, autoAlign: false });
    const ringHint = ringD.techniqueHints.find(h => h.kind === 'ringover_mismatch');
    assert(ringD.metrics.ringoverCount >= 1, `Expected ringoverCount >= 1, got ${ringD.metrics.ringoverCount}`);
    assert(ringD.metrics.sustainTailDeltaDb >= 9.0, `Expected sustainTailDeltaDb >= 9.0, got ${ringD.metrics.sustainTailDeltaDb}`);
    assert(ringD.perBar[0].ringoverCount >= 1, `Expected perBar[0].ringoverCount >= 1, got ${JSON.stringify(ringD.perBar)}`);
    assert(ringHint, `Expected ringover_mismatch hint, got ${JSON.stringify(ringD.techniqueHints)}`);
    assert.strictEqual(ringHint.bar, 1, `Expected ringover bar=1, got ${ringHint.bar}`);
    assert.strictEqual(ringHint.midi, 57, `Expected ringover dominant pitch MIDI 57 (A3), got ${ringHint.midi}`);
    assert(ringHint.durationSec >= 1.0, `Expected ringover duration >= 1.0s, got ${ringHint.durationSec}`);
    assert(/hold:\s*"damp"/.test(ringHint.detail) && /--sustain/.test(ringHint.detail), `Expected actionable sustain advice in detail: ${ringHint.detail}`);
    passed++;
    console.log(`  PASS  diffAudio sustain ring-over mismatch (count=${ringD.metrics.ringoverCount}, tail=+${ringD.metrics.sustainTailDeltaDb} dB, pitch=${ringHint.note}/${ringHint.midi})`);

    // (C2) P1-2 regression: Matching note + ~65 ms silence in both ref & synth + fresh synth-only note -> must NOT emit ringover_mismatch
    const wavRefGap = synthPluckSequence([{ at: 0.05, dur: 0.35, midi: 57, decayRate: 0.4, releaseMs: 12 }], 1.4, { attackMs: 2 });
    const wavSynGapExtra = synthPluckSequence(
      [
        { at: 0.05, dur: 0.35, midi: 57, decayRate: 0.4, releaseMs: 12 },
        { at: 0.465, dur: 0.65, midi: 57, decayRate: 0.5, releaseMs: 20, amp: 0.45 },
      ],
      1.4,
      { attackMs: 2 }
    );
    const gapExtraD = diffAudio({ mono: wavRefGap, sampleRate: sr }, { mono: wavSynGapExtra, sampleRate: sr }, { bpm: 120, autoAlign: false });
    assert.strictEqual(gapExtraD.metrics.ringoverCount, 0, `Fresh synth-only note after ~65ms silence must NOT emit ringover_mismatch (got ${JSON.stringify(gapExtraD.techniqueHints)})`);
    assert(!gapExtraD.techniqueHints.some(h => h.kind === 'ringover_mismatch'), 'Expected zero ringover_mismatch hints for fresh extra note after silence gap');
    assert(gapExtraD.extraPitches.length >= 1, `Fresh synth-only note after silence should still be captured in extraPitches (got ${JSON.stringify(gapExtraD.extraPitches)})`);
    passed++;
    console.log(`  PASS  diffAudio rejects fresh synth-only note after ~65 ms silence gap (ringoverCount=${gapExtraD.metrics.ringoverCount}, extraPitches=${gapExtraD.extraPitches.length})`);

    // (C3) P1-2 regression: Genuine ringing tail with mild envelope beating/ripple -> still emits ringover_mismatch
    const wavRefBeat = synthPluckSequence([{ at: 0.05, dur: 0.40, midi: 57, decayRate: 0.4, releaseMs: 25, modDepth: 0.18, modHz: 6 }], 2.2, { attackMs: 2 });
    const wavSynBeat = synthPluckSequence([{ at: 0.05, dur: 1.95, midi: 57, decayRate: 0.4, releaseMs: 30, modDepth: 0.18, modHz: 6 }], 2.2, { attackMs: 2 });
    const beatRingD = diffAudio({ mono: wavRefBeat, sampleRate: sr }, { mono: wavSynBeat, sampleRate: sr }, { bpm: 120, autoAlign: false });
    assert(beatRingD.metrics.ringoverCount >= 1, `Genuine ringing tail with mild beating must still emit ringover_mismatch (got ${JSON.stringify(beatRingD.techniqueHints)})`);
    assert(beatRingD.techniqueHints.some(h => h.kind === 'ringover_mismatch'), 'Expected ringover_mismatch hint on genuine beating sustain tail');
    passed++;
    console.log(`  PASS  diffAudio retains genuine ringing tail with mild beating/ripple (ringoverCount=${beatRingD.metrics.ringoverCount})`);

    // (D) CLI diff human-readable output surfaces diagnostics summary line
    let diffOut = '';
    const diffCode = await runCli(['diff', 'ref.wav', 'synth.wav'], {
      deps: { diffAudio: async () => brightD },
      stdout: { write(s) { diffOut += s; } },
      stderr: { write() {} },
    });
    assert.strictEqual(diffCode, 0);
    assert(/Diagnostics:\s+brightness=\+/.test(diffOut) && /transient=/.test(diffOut) && /ringover=0/.test(diffOut), `Expected Diagnostics line in genmu-cli diff output:\n${diffOut}`);
    passed++;
    console.log('  PASS  genmu-cli diff human output surfaces brightness/transient/ringover summary');

    // (E) Phase 4: Shared packages/edit anchors & diagnostics + barId patch addressing
    const editCore = loadGenmuCore();
    const editProj = createBlankScore({ title: 'Edit Seam Test', bpm: 112, bars: 3 });
    const bar2Id = editProj.bars[1].id;
    assert(typeof bar2Id === 'string' && bar2Id.length > 0, 'Expected stable barId on bar 2');

    const ancByNum = editCore.resolveBarAnchor(editProj, 2);
    const ancById = editCore.resolveBarAnchor(editProj, bar2Id);
    assert.strictEqual(ancByNum.barIndex, 1);
    assert.strictEqual(ancById.barIndex, 1);
    assert.strictEqual(ancById.barId, bar2Id);
    assert(editCore.resolveBarAnchor(editProj, { bar: 1, barId: bar2Id }).error, 'Conflicting bar and barId must error');

    const canonAnc = editCore.createAnchor({ trackIndex: 0, bar: 2, barId: bar2Id, tick: 480, string: 0 });
    assert.deepStrictEqual(canonAnc, { trackIndex: 0, bar: 2, barId: bar2Id, tick: 480, string: 0 });

    const barIdOps = [
      { op: 'set_note', barId: bar2Id, tick: 0, string: 0, fret: 5, duration: 960 },
      { op: 'set_technique', barId: bar2Id, tick: 0, string: 0, technique: 'vibrato', value: true },
      { op: 'set_bar_meta', barId: bar2Id, section: 'BridgeById' },
      { op: 'set_acoustics', acoustics: { bodyPreset: 'om-fingerstyle', bodyWarmth: 62 } },
    ];
    const barIdRes = patchBars(editProj, barIdOps);
    assert.strictEqual(barIdRes.ok, true, `barId patchBars failed: ${JSON.stringify(barIdRes.errors)}`);
    assert.strictEqual(barIdRes.project.bars[1].section, 'BridgeById');
    assert.strictEqual(barIdRes.project.bars[1].cols[0].f[0], 5);
    assert.strictEqual(barIdRes.project.bars[1].cols[0].fx[0].vib, true);
    assert.strictEqual(barIdRes.project.tracks[0].acoustics.bodyPreset, 'om-fingerstyle');

    const proposal = editCore.summarizePatchProposal(editProj, barIdRes, barIdOps);
    assert.strictEqual(proposal.ok, true);
    assert.strictEqual(proposal.applied, 4);
    assert.deepStrictEqual(proposal.touchedBars.bars, [2]);
    assert.deepStrictEqual(proposal.touchedBars.barIds, [bar2Id]);
    const comfortDiag = editCore.createDiagnostic({
      severity: 'comfort',
      code: 'WIDE_STRETCH',
      message: 'Stretch exceeds 4 frets',
      anchor: { barId: bar2Id, tick: 0, string: 0 },
    }, barIdRes.project);
    assert.strictEqual(comfortDiag.severity, 'comfort');
    assert.strictEqual(comfortDiag.anchor.bar, 2);
    assert.strictEqual(comfortDiag.anchor.barId, bar2Id);
    passed++;
    console.log('  PASS  Phase 4 packages/edit anchors/diagnostics & barId-addressed patchBars');

    // (F) Round-1 P1-2: Transaction-scoped reserved barId set across patchBars batches
    const duoP12 = editCore.exampleDuo();
    const duoBeforeJson = JSON.stringify(duoP12);
    assert.strictEqual(duoP12.bars.length, 8, 'exampleDuo must have 8 bars (b1..b8)');
    assert.strictEqual(duoP12.bars[7].id, 'b8');

    const badDeleteReuseOps = [
      { op: 'delete_bar', barId: 'b8' },
      { op: 'insert_bar', afterBarId: 'b1' },
      { op: 'set_bar_meta', barId: 'b8', section: 'wrong' },
    ];
    const badDeleteReuseRes = patchBars(duoP12, badDeleteReuseOps);
    assert.strictEqual(badDeleteReuseRes.ok, false, 'Referencing deleted b8 after insert_bar must fail');
    assert(
      badDeleteReuseRes.errors.some((e) => e.includes('b8')),
      `Expected error mentioning deleted barId b8, got: ${JSON.stringify(badDeleteReuseRes.errors)}`
    );
    assert.strictEqual(JSON.stringify(duoP12), duoBeforeJson, 'Failed patchBars batch must leave original project untouched');
    const badProposal = editCore.summarizePatchProposal(duoP12, badDeleteReuseRes, badDeleteReuseOps);
    assert.strictEqual(badProposal.ok, false);
    assert.deepStrictEqual(badProposal.addedBars, []);
    assert.deepStrictEqual(badProposal.removedBars, []);

    const validDeleteInsertOps = [
      { op: 'delete_bar', barId: 'b8' },
      { op: 'insert_bar', afterBarId: 'b1' },
    ];
    const validDeleteInsertRes = patchBars(duoP12, validDeleteInsertOps);
    assert.strictEqual(validDeleteInsertRes.ok, true, `delete_bar+insert_bar failed: ${JSON.stringify(validDeleteInsertRes.errors)}`);
    assert.strictEqual(validDeleteInsertRes.project.bars[1].id, 'b9', 'Newly inserted bar must mint b9 (never reuse deleted b8)');
    for (let ti = 0; ti < validDeleteInsertRes.project.tracks.length; ti++) {
      assert.strictEqual(
        validDeleteInsertRes.project.tracks[ti].bars[1].id,
        'b9',
        `Track ${ti} inserted bar 2 must share minted barId b9`
      );
    }
    const delInsProposal = editCore.summarizePatchProposal(duoP12, validDeleteInsertRes, validDeleteInsertOps);
    assert.deepStrictEqual(
      delInsProposal.removedBars.map((entry) => entry.barId),
      ['b8'],
      'summarizePatchProposal must report removedBars: ["b8"]'
    );
    assert.deepStrictEqual(
      delInsProposal.addedBars.map((entry) => entry.barId),
      ['b9'],
      'summarizePatchProposal must report addedBars: ["b9"]'
    );
    passed++;
    console.log('  PASS  Round-1 P1-2 transaction-scoped reserved barId set across patchBars batches');

    // (G) Round-1 P1-3: Exact opaque barId matching (no .trim() collisions) & ambiguous duplicate rejection
    const opaqueProj = createBlankScore({ title: 'Opaque BarId Test', bpm: 108, bars: 2 });
    editCore.addTrack(opaqueProj, 'guitar', { name: 'Second Guitar', select: false });
    for (const tr of opaqueProj.tracks) {
      tr.bars[0].id = 'b1';
      tr.bars[1].id = ' b1 ';
      tr.bars[0].section = 'KeepExactB1';
      tr.bars[1].section = 'DeletePaddedB1';
    }
    opaqueProj.bars = opaqueProj.tracks[opaqueProj.activeTrack].bars;
    editCore.validate(opaqueProj);

    assert.strictEqual(editCore.createAnchor({ barId: ' b1 ' }).barId, ' b1 ', 'createAnchor must preserve exact opaque barId without trimming');
    const exactHit1 = editCore.resolveBarAnchor(opaqueProj, 'b1');
    const exactHit2 = editCore.resolveBarAnchor(opaqueProj, ' b1 ');
    assert.strictEqual(exactHit1.barIndex, 0);
    assert.strictEqual(exactHit1.barId, 'b1');
    assert.strictEqual(exactHit2.barIndex, 1);
    assert.strictEqual(exactHit2.barId, ' b1 ');

    const delPaddedRes = patchBars(opaqueProj, [{ op: 'delete_bar', barId: ' b1 ' }]);
    assert.strictEqual(delPaddedRes.ok, true, `delete_bar(" b1 ") failed: ${JSON.stringify(delPaddedRes.errors)}`);
    assert.strictEqual(delPaddedRes.project.bars.length, 1);
    for (let ti = 0; ti < delPaddedRes.project.tracks.length; ti++) {
      assert.strictEqual(delPaddedRes.project.tracks[ti].bars.length, 1, `Track ${ti} must have 1 surviving bar`);
      assert.strictEqual(delPaddedRes.project.tracks[ti].bars[0].id, 'b1', `Track ${ti} must preserve exact "b1" and delete " b1 "`);
      assert.strictEqual(delPaddedRes.project.tracks[ti].bars[0].section, 'KeepExactB1');
    }

    const dupBars = [
      { id: 'dup', n: 4, d: 4, len: 3840, cols: {} },
      { id: 'dup', n: 4, d: 4, len: 3840, cols: {} },
    ];
    const ambigDirect = editCore.resolveBarAnchor(dupBars, 'dup');
    const ambigField = editCore.resolveBarAnchor(dupBars, { barId: 'dup' });
    const ambigBarStr = editCore.resolveBarAnchor(dupBars, { bar: 'dup' });
    assert(ambigDirect.error && /Ambiguous/i.test(ambigDirect.error), `Expected ambiguous error, got: ${JSON.stringify(ambigDirect)}`);
    assert(ambigField.error && /Ambiguous/i.test(ambigField.error), `Expected ambiguous error, got: ${JSON.stringify(ambigField)}`);
    assert(ambigBarStr.error && /Ambiguous/i.test(ambigBarStr.error), `Expected ambiguous error, got: ${JSON.stringify(ambigBarStr)}`);
    passed++;
    console.log('  PASS  Round-1 P1-3 exact opaque barId matching & duplicate barId rejection');
  } catch (err) {
    failed++;
    console.error('  FAIL  Issue #66 diffAudio diagnostics & CLI summary');
    console.error('       ', err && err.stack ? err.stack : err);
  }
  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
})();
