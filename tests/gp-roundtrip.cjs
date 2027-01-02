'use strict';

// Permanent pure-Node regression suite for Guitar Pro (.gp) round-trip fidelity.
// Exercises the full pipeline:
//   genmu2 -> exportGP() / exportGPBytes() -> alphaTab ScoreLoader
//   -> fromGPProject() / fromGP() -> performanceNotesAll() / arrangeAll()

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  loadGenmuCore,
  createBlankScore,
} = require('../packages/ai/runtime.js');

const core = loadGenmuCore();
const a = core.alphaTab;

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

function make1Bar(fn, opts = {}) {
  const p = createBlankScore({ bars: opts.bars || 1, bpm: opts.bpm || 100, ...opts });
  fn(p, p.bars[0]);
  core.syncActiveTrack(p);
  return core.validate(p);
}

function roundTrip(project, rounds = 1) {
  let cur = project;
  let lastScore = null;
  let lastBytes = null;
  const warningsByRound = [];
  const projects = [];
  const scores = [];
  for (let i = 0; i < rounds; i++) {
    const exp = core.exportGP(cur);
    assert(exp.bytes instanceof Uint8Array && exp.bytes.length > 200, `Round ${i + 1}: exportGP must return valid GP7 ZIP bytes`);
    assert.strictEqual(exp.bytes[0], 0x50, `Round ${i + 1}: GP7 bytes must start with PK ZIP header`);
    assert.strictEqual(exp.bytes[1], 0x4b, `Round ${i + 1}: GP7 bytes must start with PK ZIP header`);
    lastBytes = exp.bytes;
    warningsByRound.push(exp.warnings);
    lastScore = a.importer.ScoreLoader.loadScoreFromBytes(exp.bytes, new a.Settings());
    cur = core.fromGPProject(lastScore, { name: cur.title || 'rt' });
    projects.push(cur);
    scores.push(lastScore);
  }
  return {
    proj: cur,
    score: lastScore,
    bytes: lastBytes,
    warnings: warningsByRound[0],
    warningsByRound,
    projects,
    scores,
  };
}

function getBeatTexts(score, ti = 0, bi = 0) {
  const bar = score.tracks[ti]?.staves[0]?.bars[bi];
  if (!bar) return [];
  return bar.voices
    .flatMap(v => v.beats)
    .map(bt => [Math.round(bt.playbackStart), bt.text || '']);
}

function collectAudioStats(p) {
  const tm = core.timing(p);
  const perf = core.performanceNotesAll(p, tm);
  const arr = core.arrangeAll(p, tm);
  const stringNotes = perf.filter(e => e.s < 6);
  return {
    perf,
    arr,
    perfCount: perf.length,
    arrCount: arr.length,
    stringNoteCount: stringNotes.length,
    amContacts: perf.filter(e => e.fx?.amContact).length,
    amNotes: stringNotes.filter(e => e.fx?.am).length,
    amNailSweeps: stringNotes.filter(e => e.fx?.nailSweep).length,
    amNearBridge: perf.filter(e => e.fx?.nearBridge).length,
    amMuteHigh: stringNotes.filter(e => e.fx?.muteHigh).length,
    amGlance: stringNotes.filter(e => e.fx?.glance).length,
    thumbs: stringNotes.filter(e => e.fx?.thumb).length,
    pmKicks: perf.filter(e => e.fx?.pm).length,
    tapHarmNotes: stringNotes.filter(e => e.fx?.tapH).length,
    harmNodes: stringNotes.filter(e => e.fx?.node || e.fx?.wood228Harm).length,
    soundingMidis: stringNotes.map(e => ({
      t: e.trackIndex ?? 0,
      s: e.s,
      beat: +e.beat.toFixed(3),
      midi: e.fx?.pitch != null ? Math.round(e.fx.pitch) : (e.midiOpen + e.f),
    })),
  };
}

console.log('=== Genmu Guitar Pro (.gp) Round-Trip Fidelity Suite ===\n');

// ---------------------------------------------------------------------------
// 1. gp-markers.js parser/formatter & strict prose boundaries
// ---------------------------------------------------------------------------
console.log('[1] gp-markers.js protocol & prose false-positive guards');

test('ordinary prose containing AM/PM/TA/Slap never false-triggers techniques', () => {
  const proseCases = [
    'I am playing Am7 in the camera sample',
    '5 PM rehearsal target',
    'Rehearsal at 5 PM',
    '12:30 PM soundcheck',
    'by PM deadline',
    'Meeting at 2 AM',
    '大拇指慢慢往回扫',
    'Slap feel',
    '鼓谱的X表示Am或者大拇指打弦',
    'am',
    'AM7 chord',
    'P.M. bass line',
    'M',
    '拍号变化',
    '拍子',
    '拍速变化',
    '拍点',
    '拍号 3/4',
    '拍感柔和',
    '拍手',
  ];
  for (const txt of proseCases) {
    const res = core.parseGpBeatText(txt, { thumbKey: false, hasNotes: true, hasSlideLegato: true, thumbEligible: true });
    assert.strictEqual(res.am, false, `False AM on: ${txt}`);
    assert.strictEqual(res.pm, false, `False PM on: ${txt}`);
    assert.strictEqual(res.thumb, false, `False thumb on: ${txt}`);
    assert.strictEqual(res.boardSlap, false, `False boardSlap on: ${txt}`);
    assert.strictEqual(res.slapPrefix, false, `False slapPrefix on: ${txt}`);
    assert.strictEqual(res.hitBoard, false, `False hitBoard on: ${txt}`);
    assert.strictEqual(res.userText, txt, `User text altered on: ${txt}`);
  }
});

test('orphan AM modifiers, uneligible T.A., and unattached tokens stay in userText', () => {
  for (const mod of ['轻触', '琴桥', '靠近琴桥', '闷住高音']) {
    const r = core.parseGpBeatText(mod, { hasNotes: true });
    assert.strictEqual(r.am, false);
    assert.strictEqual(r.glance, false);
    assert.strictEqual(r.nearBridge, false);
    assert.strictEqual(r.muteHigh, false);
    assert.strictEqual(r.userText, mod);
  }
  const taNoDead = core.parseGpBeatText('T.A.', { hasNotes: true, thumbEligible: false });
  assert.strictEqual(taNoDead.thumb, true);
  assert.strictEqual(taNoDead.userText, 'T.A.', 'T.A. must stay in userText when thumb cannot materialize');

  const pickupNoSlide = core.parseGpBeatText('起音即滑', { hasNotes: true, hasSlideLegato: false });
  assert.strictEqual(pickupNoSlide.pickupSlide, true);
  assert.strictEqual(pickupNoSlide.userText, '起音即滑');

  const amOnRest = core.parseGpBeatText('AM↓', { hasNotes: false });
  assert.strictEqual(amOnRest.am, true);
  assert.strictEqual(amOnRest.userText, 'AM↓');
});

test('legacy 3rd-party Chinese/English fingerstyle markers parse accurately', () => {
  assert.strictEqual(core.parseGpBeatText('拇指击 - M', { thumbKey: false }).thumb, true);
  assert.strictEqual(core.parseGpBeatText('底+M', { thumbKey: false }).thumb, true);
  assert.strictEqual(core.parseGpBeatText('底 + M', { thumbKey: false }).thumb, true);
  assert.strictEqual(core.parseGpBeatText('M', { thumbKey: true }).thumb, true);
  assert.strictEqual(core.parseGpBeatText('M', { thumbKey: false }).thumb, false);

  const amLegacy = core.parseGpBeatText('此处AM↓');
  assert.strictEqual(amLegacy.am, true);
  assert.strictEqual(amLegacy.amDir, 'down');
  assert.strictEqual(amLegacy.userText, '此处AM↓');

  assert.strictEqual(core.parseGpBeatText('掌根敲音孔').pm, true);
  assert.strictEqual(core.parseGpBeatText('Hit 击板').hitBoard, true);
  for (const tok of ['拍泛音', '拍弦', '拍板', '拍打', '拍击', '拍', '拍+扫', '拍 轻', '拍(重)', '拍12品', 'Capo 2 · 拍泛音']) {
    assert.strictEqual(core.parseGpBeatText(tok).slapPrefix, true, `Expected slapPrefix=true for: ${tok}`);
  }
  assert.strictEqual(core.parseGpBeatText('Ras.×3').roll, 3);
  assert.strictEqual(core.parseGpBeatText('RHT').rightTap, true);
  assert.strictEqual(core.parseGpBeatText('指板拍').boardSlap, true);
  assert.strictEqual(core.parseGpBeatText('拍板止弦').boardSlap, true);
  const amGlance = core.parseGpBeatText('AM 轻触');
  assert.strictEqual(amGlance.am, true);
  assert.strictEqual(amGlance.glance, true);
  assert.strictEqual(amGlance.userText, '');
});

test('formatGpBeatText handles per-string fx.neckVib and combines cleanly with prose', () => {
  const txt = core.formatGpBeatText({
    userText: 'I am loud',
    col: {
      mode: 'down',
      am: true,
      glance: true,
      nearBridge: true,
      muteHigh: true,
      fx: { 1: { neckVib: true } },
    },
    singleString: true,
  });
  assert.strictEqual(txt, 'I am loud · AM↓ · 轻触 · 琴桥 · 闷住高音 · 琴颈揉弦');
  const parsed = core.parseGpBeatText(txt, { hasNotes: true });
  assert.strictEqual(parsed.userText, 'I am loud');
  assert.strictEqual(parsed.am, true);
  assert.strictEqual(parsed.amDir, 'down');
  assert.strictEqual(parsed.glance, true);
  assert.strictEqual(parsed.nearBridge, true);
  assert.strictEqual(parsed.muteHigh, true);
  assert.strictEqual(parsed.neckVib, true);
});

// ---------------------------------------------------------------------------
// 2. AM nail-sweep variants & modifiers (structured + audio events)
// ---------------------------------------------------------------------------
console.log('\n[2] AM variants (multi-string, 1-string, mute, modifiers)');

test('multi-string AM (pick, down, up) & single-string AM↓/AM↑ preserve structure and audio events', () => {
  const p = make1Bar((proj, b) => {
    b.cols[0] = { mode: 'pick', am: true, v: 88, f: [0, 1, 2, null, null, null], fx: {} };
    b.cols[960] = { mode: 'down', am: true, v: 88, f: [0, 1, 2, null, null, null], fx: {} };
    b.cols[1920] = { mode: 'up', am: true, v: 88, f: [0, 1, 2, null, null, null], fx: {} };
    b.cols[2400] = { mode: 'down', am: true, v: 88, f: [0, null, null, null, null, null], fx: {} };
    b.cols[2880] = { mode: 'up', am: true, v: 88, f: [0, null, null, null, null, null], fx: {} };
    b.cols[3360] = {
      mode: 'mute',
      am: true,
      v: 88,
      f: [0, 1, 2, null, null, null],
      fx: { 0: { mute: true }, 1: { mute: true }, 2: { mute: true } },
    };
  });

  const origAudio = collectAudioStats(p);
  const res = roundTrip(p, 3);
  const rt1 = res.projects[0];
  const rt3 = res.projects[2];
  const rt1Audio = collectAudioStats(rt1);
  const rt3Audio = collectAudioStats(rt3);

  assert.deepStrictEqual(getBeatTexts(res.scores[0]), [
    [0, 'AM'],
    [960, 'AM↓'],
    [1920, 'AM↑'],
    [2400, 'AM↓'],
    [2880, 'AM↑'],
    [3360, 'AM'],
  ]);
  assert.deepStrictEqual(getBeatTexts(res.scores[0]), getBeatTexts(res.scores[2]), 'GP beat texts must be stable across 3 RTs');

  const expectedModes = [[0, 'pick'], [960, 'down'], [1920, 'up'], [2400, 'down'], [2880, 'up'], [3360, 'mute']];
  for (const [x, mode] of expectedModes) {
    assert.strictEqual(rt3.bars[0].cols[x].am, true, `tick ${x} must preserve am=true`);
    assert.strictEqual(rt3.bars[0].cols[x].mode, mode, `tick ${x} must preserve mode=${mode}`);
    assert.strictEqual(rt3.bars[0].annotations?.[x], undefined, `tick ${x} must not leak canonical AM token into annotations`);
  }

  assert.strictEqual(rt3Audio.amContacts, origAudio.amContacts, 'amContact event count must match');
  assert.strictEqual(rt3Audio.amContacts, 6, 'all 6 AM beats must emit amContact');
  assert.strictEqual(rt3Audio.amNailSweeps, origAudio.amNailSweeps, 'nailSweep event count must match');
  assert.strictEqual(rt3Audio.amNailSweeps, 8, 'multi-string down/up (3+3) + single-string down/up (1+1) must emit 8 nailSweep notes');
  assert.strictEqual(rt1Audio.perfCount, rt3Audio.perfCount);
  assert.strictEqual(rt1Audio.arrCount, rt3Audio.arrCount);
});

test('AM modifiers (glance, nearBridge, muteHigh) round-trip into structured fields and audio events', () => {
  const p = make1Bar((proj, b) => {
    b.cols[0] = {
      mode: 'down',
      am: true,
      glance: true,
      nearBridge: true,
      muteHigh: true,
      v: 88,
      f: [0, 1, 2, 2, 0, null],
      fx: {},
    };
  });
  const origAudio = collectAudioStats(p);
  const res = roundTrip(p, 3);
  const c = res.proj.bars[0].cols[0];
  const rtAudio = collectAudioStats(res.proj);

  assert.strictEqual(c.mode, 'down');
  assert.strictEqual(c.am, true);
  assert.strictEqual(c.glance, true);
  assert.strictEqual(c.nearBridge, true);
  assert.strictEqual(c.muteHigh, true);
  assert.strictEqual(res.proj.bars[0].annotations, undefined);
  assert.strictEqual(rtAudio.amContacts, origAudio.amContacts);
  assert.strictEqual(rtAudio.amGlance, origAudio.amGlance);
  assert.strictEqual(rtAudio.amNearBridge, origAudio.amNearBridge);
  assert.strictEqual(rtAudio.amMuteHigh, origAudio.amMuteHigh);
  assert(rtAudio.amGlance === 5 && rtAudio.amNearBridge === 6 && rtAudio.amMuteHigh === 5);
});

// ---------------------------------------------------------------------------
// 3. TA / T.A. & legacy 3rd-party GP markers
// ---------------------------------------------------------------------------
console.log('\n[3] TA / T.A. & legacy 3rd-party GP markers');

test('TA solo and TA with melody preserve thumb, dead bass, and audio thumb events', () => {
  const p = make1Bar((proj, b) => {
    b.cols[0] = { mode: 'pick', thumb: true, v: 88, f: [null, null, null, null, null, 0], fx: { 5: { dead: true } } };
    b.cols[960] = { mode: 'pick', thumb: true, v: 88, f: [0, 2, 0, null, null, 0], fx: { 5: { dead: true } } };
  });
  const origAudio = collectAudioStats(p);
  const res = roundTrip(p, 3);
  const rtAudio = collectAudioStats(res.proj);

  assert.deepStrictEqual(getBeatTexts(res.scores[2]), [[0, 'T.A.'], [960, 'T.A.']]);
  assert.strictEqual(res.proj.bars[0].cols[0].thumb, true);
  assert.strictEqual(res.proj.bars[0].cols[0].fx[5].dead, true);
  assert.strictEqual(res.proj.bars[0].cols[960].thumb, true);
  assert.strictEqual(res.proj.bars[0].cols[960].fx[5].dead, true);
  assert.strictEqual(res.proj.bars[0].annotations, undefined);
  assert.strictEqual(origAudio.thumbs, 2);
  assert.strictEqual(rtAudio.thumbs, 2);
});

test('legacy 3rd-party GP markers (拇指击 - M, 底+M, 此处AM, 掌根敲音孔, Hit 击板, 拍泛音, Ras., RHT, Golpe) survive 3 RTs', () => {
  const m = a.model;
  function mkBeat(dur, text, notesSpec, extra = {}) {
    const bt = new m.Beat();
    bt.duration = dur;
    bt.isEmpty = false;
    if (text) bt.text = text;
    if (extra.brush) bt.brushType = extra.brush;
    if (extra.golpe) bt.golpe = extra.golpe;
    for (const ns of notesSpec) {
      const n = new m.Note();
      n.string = 6 - ns.s;
      n.fret = ns.f;
      if (ns.dead) n.isDead = true;
      if (ns.hType) { n.harmonicType = ns.hType; n.harmonicValue = ns.hVal ?? ns.f; }
      bt.addNote(n);
    }
    return bt;
  }

  // First verify standalone 底+M works even WITHOUT 拇指击 - M anywhere in score
  {
    const scSolo = new m.Score();
    scSolo.title = 'Solo Di+M';
    const mb = new m.MasterBar();
    scSolo.addMasterBar(mb);
    const tr = new m.Track();
    tr.ensureStaveCount(1);
    tr.staves[0].stringTuning.tunings = [64, 59, 55, 50, 45, 40];
    const bar = new m.Bar();
    const v = new m.Voice();
    v.addBeat(mkBeat(m.Duration.Whole, '底+M', [{ s: 5, f: 0, dead: true }, { s: 0, f: 3 }]));
    bar.addVoice(v);
    tr.staves[0].addBar(bar);
    scSolo.addTrack(tr);
    scSolo.finish(new a.Settings());
    const bytes = new a.exporter.Gp7Exporter().export(scSolo, new a.Settings());
    const pSolo = core.fromGPProject(a.importer.ScoreLoader.loadScoreFromBytes(bytes, new a.Settings()));
    assert.strictEqual(pSolo.bars[0].cols[0].thumb, true, '底+M must activate thumb even without thumbKey');
    assert.strictEqual(pSolo.bars[0].annotations[0], '底+M');
    const rtSolo = roundTrip(pSolo, 3);
    assert.strictEqual(rtSolo.proj.bars[0].cols[0].thumb, true);
    assert.strictEqual(rtSolo.proj.bars[0].annotations[0], '底+M');
    assert.deepStrictEqual(getBeatTexts(rtSolo.scores[2]), [[0, '底+M']]);
  }

  // Full 3-bar 3rd-party legacy GP7 score
  const sc = new m.Score();
  sc.title = 'Legacy Markers';
  for (let i = 0; i < 3; i++) {
    const mb = new m.MasterBar();
    if (i === 0) {
      const auto = new m.Automation();
      auto.type = m.AutomationType.Tempo;
      auto.value = 100;
      mb.tempoAutomations.push(auto);
    }
    sc.addMasterBar(mb);
  }
  const tr = new m.Track();
  tr.name = 'Steel Guitar';
  tr.ensureStaveCount(1);
  tr.staves[0].stringTuning.tunings = [64, 59, 55, 50, 45, 40];

  const b0 = new m.Bar(); const v0 = new m.Voice();
  v0.addBeat(mkBeat(m.Duration.Quarter, '拇指击 - M', [{ s: 5, f: 0, dead: true }, { s: 0, f: 3 }]));
  v0.addBeat(mkBeat(m.Duration.Quarter, '底+M', [{ s: 5, f: 0, dead: true }, { s: 1, f: 1 }]));
  v0.addBeat(mkBeat(m.Duration.Quarter, '此处AM', [{ s: 0, f: 0 }, { s: 1, f: 1 }, { s: 2, f: 2 }], { brush: m.BrushType.BrushDown }));
  v0.addBeat(mkBeat(m.Duration.Quarter, '掌根敲音孔', [{ s: 5, f: 0 }, { s: 0, f: 0 }]));
  b0.addVoice(v0); tr.staves[0].addBar(b0);

  const b1 = new m.Bar(); const v1 = new m.Voice();
  v1.addBeat(mkBeat(m.Duration.Quarter, 'Hit 击板', [{ s: 5, f: 0 }]));
  v1.addBeat(mkBeat(m.Duration.Quarter, '拍泛音', [{ s: 0, f: 12, hType: m.HarmonicType.Natural, hVal: 12 }, { s: 5, f: 3 }]));
  v1.addBeat(mkBeat(m.Duration.Quarter, 'Ras.×3', [{ s: 0, f: 0 }, { s: 1, f: 1 }, { s: 2, f: 2 }], { brush: m.BrushType.BrushDown }));
  v1.addBeat(mkBeat(m.Duration.Quarter, 'RHT', [{ s: 0, f: 5 }]));
  b1.addVoice(v1); tr.staves[0].addBar(b1);

  const b2 = new m.Bar(); const v2 = new m.Voice();
  v2.addBeat(mkBeat(m.Duration.Quarter, '', [{ s: 5, f: 0 }], { golpe: m.GolpeType.Thumb }));
  v2.addBeat(mkBeat(m.Duration.Quarter, '指板拍', [{ s: 3, f: 0, dead: true }, { s: 4, f: 0, dead: true }, { s: 5, f: 0, dead: true }]));
  v2.addBeat(mkBeat(m.Duration.Quarter, 'AM↓ · 靠近琴桥', [{ s: 0, f: 0 }]));
  v2.addBeat(mkBeat(m.Duration.Quarter, 'AM 轻触', [{ s: 0, f: 0 }, { s: 1, f: 1 }]));
  b2.addVoice(v2); tr.staves[0].addBar(b2);

  sc.addTrack(tr);
  sc.finish(new a.Settings());
  const rawBytes = new a.exporter.Gp7Exporter().export(sc, new a.Settings());
  const p0 = core.fromGPProject(a.importer.ScoreLoader.loadScoreFromBytes(rawBytes, new a.Settings()));

  assert.strictEqual(p0.bars[0].cols[0].thumb, true);
  assert.strictEqual(p0.bars[0].cols[960].thumb, true);
  assert.strictEqual(p0.bars[0].cols[1920].am, true);
  assert.strictEqual(p0.bars[0].cols[1920].mode, 'down');
  assert.strictEqual(p0.bars[0].hits[0][2], 'pm');
  assert.strictEqual(p0.bars[1].hits[0][2], 'body');
  assert.strictEqual(p0.bars[1].cols[960].tapH, true);
  assert.strictEqual(p0.bars[1].cols[960].fx[0].tapH, true);
  assert.strictEqual(p0.bars[1].cols[960].fx[5].tapH, undefined, '拍泛音 must not pollute non-harmonic bass note');
  assert.strictEqual(p0.bars[1].cols[1920].roll, 3);
  assert.strictEqual(p0.bars[1].cols[2880].rightTap, true);
  assert.strictEqual(p0.bars[2].hits[0][2], 'tap');
  assert.strictEqual(p0.bars[2].cols[960].boardSlap, true);
  assert.strictEqual(p0.bars[2].cols[1920].am, true);
  assert.strictEqual(p0.bars[2].cols[1920].mode, 'down');
  assert.strictEqual(p0.bars[2].cols[1920].nearBridge, true);
  assert.strictEqual(p0.bars[2].cols[2880].am, true);
  assert.strictEqual(p0.bars[2].cols[2880].glance, true);

  const res = roundTrip(p0, 3);
  const rt1 = res.projects[0];
  const rt3 = res.projects[2];
  assert.deepStrictEqual(rt1.tracks[0].bars.map(b => b.annotations), rt3.tracks[0].bars.map(b => b.annotations), 'Legacy annotations must not accumulate across 3 RTs');
  assert.strictEqual(rt3.tracks[0].bars[0].hits, undefined, 'Guitar track must not duplicate hits covered by percussion track');
  assert.strictEqual(rt3.tracks[0].bars[1].hits, undefined);
  assert.strictEqual(rt3.tracks[1].bars[0].hits[0][2], 'pm');
  assert.strictEqual(rt3.tracks[1].bars[1].hits[0][2], 'body');
  assert.strictEqual(rt3.tracks[1].bars[2].hits[0][2], 'tap');

  const a1 = collectAudioStats(rt1);
  const a3 = collectAudioStats(rt3);
  assert.strictEqual(a1.perfCount, a3.perfCount);
  assert.strictEqual(a1.arrCount, a3.arrCount);
  assert.strictEqual(a3.pmKicks, 1, 'Exact 1 PM kick (zero duplicate)');
  assert.strictEqual(a3.amContacts, 3);
  assert.strictEqual(a3.thumbs, 2);
  assert.strictEqual(a3.tapHarmNotes, 1);
});

// ---------------------------------------------------------------------------
// 4. PM body percussion vs GP Palm Mute isolation & zero duplication
// ---------------------------------------------------------------------------
console.log('\n[4] PM body percussion vs GP Palm Mute & percussion fidelity');

test('inline body hits do not chop guitar whole notes and preserve pm/body/slap/tap without flattening', () => {
  const p = make1Bar((proj, b) => {
    proj.withBody = true;
    proj.tracks[0].withBody = true;
    b.cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, 0], fx: { 0: { len: 3840 }, 5: { len: 3840 } } };
    b.hits = [
      [0, 85, 'pm', 2, 0],
      [960, 75, 'body', 1, 1],
      [1920, 71, 'slap', 3, 1],
      [2880, 57, 'tap', 4, 3],
    ];
  });

  const origAudio = collectAudioStats(p);
  const res = roundTrip(p, 3);
  const rt1 = res.projects[0];
  const rt3 = res.projects[2];
  const rt3Audio = collectAudioStats(rt3);

  assert.strictEqual(rt3.tracks.length, 2);
  assert.strictEqual(rt3.tracks[0].kind, 'guitar');
  assert.strictEqual(rt3.tracks[0].bars[0].cols[0].fx[0].len, 3840, 'Inline hits must not chop guitar whole note');
  assert.strictEqual(rt3.tracks[0].bars[0].stops, undefined, 'Inline hits must not inject bogus guitar rests/stops');
  assert.strictEqual(rt3.tracks[1].kind, 'percussion');
  assert.deepStrictEqual(
    rt3.tracks[1].bars[0].hits.map(h => [h[0], h[1], h[2]]),
    [[0, 85, 'pm'], [960, 75, 'body'], [1920, 71, 'slap'], [2880, 57, 'tap']],
    'All 4 percussion kinds and velocities must preserve cleanly without isBody flattening'
  );
  assert.deepStrictEqual(rt1.tracks[1].bars[0].hits, rt3.tracks[1].bars[0].hits);
  assert.strictEqual(rt3Audio.pmKicks, origAudio.pmKicks);
  assert.strictEqual(rt3Audio.pmKicks, 1);
});

test('inline PM hit + PM annotation produces zero duplicate percussion events across 3 RTs', () => {
  const p = make1Bar((proj, b) => {
    proj.withBody = true;
    proj.tracks[0].withBody = true;
    b.annotations = { 0: 'PM' };
    b.cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, 0], fx: { 0: { len: 3840 }, 5: { len: 3840 } } };
    b.hits = [[0, 85, 'pm', 2, 0], [960, 75, 'body', 1, 1]];
  });

  const res = roundTrip(p, 3);
  const rt1 = res.projects[0];
  const rt3 = res.projects[2];
  const a1 = collectAudioStats(rt1);
  const a3 = collectAudioStats(rt3);

  assert.strictEqual(rt3.tracks[0].bars[0].hits, undefined, 'Guitar track must not re-synthesize inline hit covered by percussion track');
  assert.strictEqual(rt3.tracks[0].bars[0].annotations[0], 'PM');
  assert.strictEqual(rt3.tracks[1].bars[0].hits.length, 2);
  assert.strictEqual(a3.pmKicks, 1, 'Exact 1 PM kick in performanceNotesAll');
  assert.strictEqual(a3.arr.filter(e => e.fx?.pm).length, 1, 'Exact 1 PM kick in arrangeAll');
  assert.strictEqual(a1.perfCount, a3.perfCount);
  assert.strictEqual(a1.arrCount, a3.arrCount);
});

test('GP Palm Mute never triggers PM body percussion, and simultaneous PM + Palm Mute stay strictly isolated', () => {
  // Case A: Palm Mute only (whole column + single-string partial mute)
  const pMuteOnly = make1Bar((proj, b) => {
    b.cols[0] = { mode: 'mute', v: 76, f: [null, null, null, null, 2, 0], fx: { 4: { mute: true }, 5: { mute: true } } };
    b.cols[480] = { mode: 'pick', v: 76, f: [null, null, null, null, 2, 0], fx: { 5: { mute: true } } };
  });
  const rtMute = roundTrip(pMuteOnly, 3);
  assert.strictEqual(rtMute.proj.tracks.length, 1, 'Palm Mute alone must never create a percussion track');
  assert.strictEqual(rtMute.proj.bars[0].hits, undefined);
  assert.strictEqual(rtMute.proj.bars[0].cols[0].mode, 'mute');
  assert.strictEqual(rtMute.proj.bars[0].cols[0].fx[4].mute, true);
  assert.strictEqual(rtMute.proj.bars[0].cols[0].fx[5].mute, true);
  assert.strictEqual(rtMute.proj.bars[0].cols[480].mode, 'pick');
  assert.strictEqual(rtMute.proj.bars[0].cols[480].fx[4].mute, false);
  assert.strictEqual(rtMute.proj.bars[0].cols[480].fx[5].mute, true);
  assert.strictEqual(collectAudioStats(rtMute.proj).pmKicks, 0);

  // Case B: PM body kick + GP Palm Mute on the EXACT same beat
  const pBoth = make1Bar((proj, b) => {
    proj.withBody = true;
    proj.tracks[0].withBody = true;
    b.cols[0] = { mode: 'mute', v: 76, f: [null, null, null, null, 2, 0], fx: { 4: { mute: true }, 5: { mute: true } } };
    b.hits = [[0, 85, 'pm', 2, 0]];
  });
  const origBoth = collectAudioStats(pBoth);
  const rtBoth = roundTrip(pBoth, 3);
  const rtBothAudio = collectAudioStats(rtBoth.proj);

  assert.strictEqual(rtBoth.proj.tracks.length, 2);
  assert.strictEqual(rtBoth.proj.tracks[0].bars[0].cols[0].mode, 'mute');
  assert.strictEqual(rtBoth.proj.tracks[0].bars[0].cols[0].fx[5].mute, true);
  assert.strictEqual(rtBoth.proj.tracks[0].bars[0].hits, undefined);
  assert.strictEqual(rtBoth.proj.tracks[1].bars[0].hits.length, 1);
  assert.strictEqual(rtBoth.proj.tracks[1].bars[0].hits[0][2], 'pm');
  assert.strictEqual(origBoth.pmKicks, 1);
  assert.strictEqual(rtBothAudio.pmKicks, 1);
  assert.strictEqual(rtBothAudio.arr.filter(e => e.fx?.pm).length, 1);
  assert(rtBothAudio.perf.some(e => e.s === 5 && e.mute === true), 'Palm-muted guitar note must remain muted in audio events');
});

test('guitar inline body hits alongside a dedicated percussion track merge cleanly without dropping or duplicating hits', () => {
  const p = make1Bar((proj, b) => {
    proj.withBody = true;
    proj.tracks[0].withBody = true;
    b.cols[0] = { mode: 'pick', v: 76, f: [0, null, null, null, null, 0], fx: { 0: { len: 3840 }, 5: { len: 3840 } } };
    // Guitar has inline PM at tick 960 AND duplicate slap at tick 2880
    b.hits = [[960, 85, 'pm', 2, 0], [2880, 71, 'slap', 3, 1]];
    core.addTrack(proj, 'percussion', { name: 'Body Percussion', select: false });
    // Dedicated percussion track has slap at tick 2880 only
    proj.tracks[1].bars[0].hits = [[2880, 71, 'slap', 3, 1]];
  });

  const res = roundTrip(p, 3);
  const rt3 = res.proj;
  assert.strictEqual(rt3.tracks.length, 2, 'Must not proliferate extra percussion tracks');
  assert.strictEqual(rt3.tracks[0].bars[0].hits, undefined);
  assert.deepStrictEqual(
    rt3.tracks[1].bars[0].hits.map(h => [h[0], h[1], h[2]]),
    [[960, 85, 'pm'], [2880, 71, 'slap']],
    'Guitar inline PM must be preserved while same-tick slap is deduplicated'
  );
  assert.strictEqual(collectAudioStats(rt3).pmKicks, 1);
});

test('same-tick cross-kind guitar text/golpe percussion & dedicated percussion both survive while same-kind deduplicates', () => {
  // Case 1: Guitar beat text PM + dedicated percussion slap at tick 0 -> BOTH survive across GP binary RT
  {
    const p = make1Bar((proj, b) => {
      b.annotations = { 0: 'PM' };
      b.cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, 0], fx: { 0: { len: 3840 }, 5: { len: 3840 } } };
      core.syncActiveTrack(proj);
      core.addTrack(proj, 'percussion', { name: 'Body Percussion', select: false });
      proj.tracks[1].bars[0].hits = [[0, 71, 'slap', 3, 1]];
    });
    const bytes = core.exportGPBytes(p);
    const sc = a.importer.ScoreLoader.loadScoreFromBytes(bytes, new a.Settings());
    const rt1 = core.fromGPProject(sc, { name: 'pm-plus-slap' });
    const perf1 = core.performanceNotesAll(rt1, core.timing(rt1));
    assert.strictEqual(rt1.tracks[0].bars[0].hits?.length, 1, 'Guitar PM must survive when perc track has slap at tick 0');
    assert.strictEqual(rt1.tracks[0].bars[0].hits[0][2], 'pm');
    assert.strictEqual(perf1.filter(e => e.fx?.pm).length, 1, 'performanceNotesAll must emit 1 fx.pm event');
    assert(perf1.some(e => e.s === 6 && /^slap\d+$/.test(e.id) && e.fx?.body), 'performanceNotesAll must also emit dedicated slap event');

    // Verify 3x round-trip keeps exact 1 pm + 1 slap with zero duplication
    const res3 = roundTrip(p, 3);
    const perf3 = core.performanceNotesAll(res3.proj, core.timing(res3.proj));
    assert.strictEqual(perf3.filter(e => e.fx?.pm).length, 1, 'Exact 1 fx.pm after 3 RTs');
    assert.strictEqual(perf3.filter(e => e.s === 6 && /^slap\d+$/.test(e.id) && e.fx?.body).length, 1, 'Exact 1 slap after 3 RTs');
    assert.deepStrictEqual(res3.projects[1].tracks, res3.projects[2].tracks, 'RT2 === RT3 stability');

    // Legacy single-track fromGP(usePercussion=true) must also keep BOTH slap and PM in b.hits without overwriting
    const single = core.fromGP(sc, sc.tracks[0].staves[0], 'single-pm-slap', true);
    const kinds = (single.bars[0].hits || []).filter(h => h[0] === 0).map(h => h[2]).sort();
    assert.deepStrictEqual(kinds, ['pm', 'slap'], 'fromGP inline companions must not overwrite slap with PM at same tick');
  }

  // Case 2: Guitar beat text PM + dedicated percussion tap at tick 0 -> BOTH survive across GP binary RT
  {
    const p = make1Bar((proj, b) => {
      b.annotations = { 0: 'PM' };
      b.cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, 0], fx: { 0: { len: 3840 }, 5: { len: 3840 } } };
      core.syncActiveTrack(proj);
      core.addTrack(proj, 'percussion', { name: 'Body Percussion', select: false });
      proj.tracks[1].bars[0].hits = [[0, 57, 'tap', 4, 3]];
    });
    const bytes = core.exportGPBytes(p);
    const sc = a.importer.ScoreLoader.loadScoreFromBytes(bytes, new a.Settings());
    const rt1 = core.fromGPProject(sc, { name: 'pm-plus-tap' });
    const perf1 = core.performanceNotesAll(rt1, core.timing(rt1));
    assert.strictEqual(rt1.tracks[0].bars[0].hits?.length, 1);
    assert.strictEqual(rt1.tracks[0].bars[0].hits[0][2], 'pm');
    assert.strictEqual(perf1.filter(e => e.fx?.pm).length, 1, 'performanceNotesAll must emit 1 fx.pm alongside tap');
    assert(perf1.some(e => e.s === 6 && e.fx?.body && !e.fx?.pm && e.trackIndex === 1), 'performanceNotesAll must also emit dedicated tap event');

    const res3 = roundTrip(p, 3);
    const perf3 = core.performanceNotesAll(res3.proj, core.timing(res3.proj));
    assert.strictEqual(perf3.filter(e => e.fx?.pm).length, 1);
    assert.strictEqual(perf3.filter(e => e.s === 6 && e.fx?.body && !e.fx?.pm).length, 1);
    assert.deepStrictEqual(res3.projects[1].tracks, res3.projects[2].tracks);
  }

  // Case 3: Guitar beat text PM + dedicated percussion PM at tick 0 -> deduplicated to EXACTLY 1 fx.pm
  {
    const p = make1Bar((proj, b) => {
      b.annotations = { 0: 'PM' };
      b.cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, 0], fx: { 0: { len: 3840 }, 5: { len: 3840 } } };
      core.syncActiveTrack(proj);
      core.addTrack(proj, 'percussion', { name: 'Body Percussion', select: false });
      proj.tracks[1].bars[0].hits = [[0, 85, 'pm', 2, 0]];
    });
    const bytes = core.exportGPBytes(p);
    const sc = a.importer.ScoreLoader.loadScoreFromBytes(bytes, new a.Settings());
    const rt1 = core.fromGPProject(sc, { name: 'pm-plus-pm' });
    const perf1 = core.performanceNotesAll(rt1, core.timing(rt1));
    assert.strictEqual(rt1.tracks[0].bars[0].hits, undefined, 'Same-kind PM on guitar must deduplicate against dedicated PM');
    assert.strictEqual(perf1.filter(e => e.fx?.pm).length, 1, 'Same-tick PM must ring ONLY ONCE');
  }

  // Case 4: Guitar Hit 击板 + dedicated percussion slap (both survive) vs dedicated body (deduplicates)
  {
    const p = make1Bar((proj, b) => {
      b.annotations = { 0: 'Hit 击板', 1920: 'Hit 击板' };
      b.cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, 0], fx: { 0: { len: 1920 }, 5: { len: 1920 } } };
      b.cols[1920] = { mode: 'pick', v: 80, f: [0, null, null, null, null, 0], fx: { 0: { len: 1920 }, 5: { len: 1920 } } };
      core.syncActiveTrack(proj);
      core.addTrack(proj, 'percussion', { name: 'Body Percussion', select: false });
      proj.tracks[1].bars[0].hits = [[0, 71, 'slap', 3, 1], [1920, 75, 'body', 1, 1]];
    });
    const bytes = core.exportGPBytes(p);
    const sc = a.importer.ScoreLoader.loadScoreFromBytes(bytes, new a.Settings());
    const rt1 = core.fromGPProject(sc, { name: 'hitboard-combo' });
    const perf1 = core.performanceNotesAll(rt1, core.timing(rt1));
    assert.deepStrictEqual(
      (rt1.tracks[0].bars[0].hits || []).map(h => [h[0], h[2]]),
      [[0, 'body']],
      'Hit 击板 must survive alongside slap at tick 0, and deduplicate against body at tick 1920'
    );
    assert.strictEqual(perf1.filter(e => e.s === 6 && e.fx?.body && e.beat === 0).length, 2, 'Tick 0 must emit both Hit 击板 body and slap');
    assert.strictEqual(perf1.filter(e => e.s === 6 && e.fx?.body && e.beat > 0.1).length, 1, 'Tick 1920 must deduplicate Hit 击板 against body');
  }

  // Case 5: Guitar GP golpe + dedicated percussion PM (both survive) vs dedicated tap (deduplicates)
  {
    const m = a.model;
    const sc = new m.Score();
    sc.title = 'Golpe + Perc';
    const mb = new m.MasterBar();
    const auto = new m.Automation();
    auto.type = m.AutomationType.Tempo;
    auto.value = 100;
    mb.tempoAutomations.push(auto);
    sc.addMasterBar(mb);

    const gTr = new m.Track();
    gTr.name = 'Steel Guitar';
    gTr.ensureStaveCount(1);
    gTr.staves[0].stringTuning.tunings = [64, 59, 55, 50, 45, 40];
    const gBar = new m.Bar();
    const gVoice = new m.Voice();
    for (let bi = 0; bi < 2; bi++) {
      const bt = new m.Beat();
      bt.duration = m.Duration.Half;
      bt.isEmpty = false;
      bt.golpe = m.GolpeType.Thumb;
      const n = new m.Note();
      n.string = 6;
      n.fret = 0;
      bt.addNote(n);
      gVoice.addBeat(bt);
    }
    gBar.addVoice(gVoice);
    gTr.staves[0].addBar(gBar);
    sc.addTrack(gTr);

    const pTr = new m.Track();
    pTr.name = 'Body Percussion';
    pTr.playbackInfo.primaryChannel = 9;
    pTr.playbackInfo.secondaryChannel = 9;
    pTr.ensureStaveCount(1);
    pTr.staves[0].isPercussion = true;
    for (const [elem, midi, line] of [['Kick', 36, 5], ['Hi-Hat', 42, 1]]) {
      const art = new m.InstrumentArticulation();
      art.elementType = elem;
      art.outputMidiNumber = midi;
      art.staffLine = line;
      pTr.percussionArticulations.push(art);
    }
    const pBar = new m.Bar();
    const pVoice = new m.Voice();
    for (let artIdx = 0; artIdx < 2; artIdx++) {
      const bt = new m.Beat();
      bt.duration = m.Duration.Half;
      bt.isEmpty = false;
      const n = new m.Note();
      n.percussionArticulation = artIdx;
      bt.addNote(n);
      pVoice.addBeat(bt);
    }
    pBar.addVoice(pVoice);
    pTr.staves[0].addBar(pBar);
    sc.addTrack(pTr);
    sc.finish(new a.Settings());

    const rawBytes = new a.exporter.Gp7Exporter().export(sc, new a.Settings());
    const rt1 = core.fromGPProject(a.importer.ScoreLoader.loadScoreFromBytes(rawBytes, new a.Settings()), { name: 'golpe-combo' });
    const perf1 = core.performanceNotesAll(rt1, core.timing(rt1));
    assert.deepStrictEqual(
      (rt1.tracks[0].bars[0].hits || []).map(h => [h[0], h[2]]),
      [[0, 'tap']],
      'golpe tap must survive alongside dedicated PM at tick 0 and deduplicate against dedicated tap at tick 1920'
    );
    assert.strictEqual(perf1.filter(e => e.fx?.pm).length, 1, 'Tick 0 must keep dedicated PM');
    assert.strictEqual(perf1.filter(e => e.s === 6 && e.fx?.body && !e.fx?.pm && e.beat === 0).length, 1, 'Tick 0 must keep golpe tap');
    assert.strictEqual(perf1.filter(e => e.s === 6 && e.fx?.body && !e.fx?.pm && e.beat > 0.1).length, 1, 'Tick 1920 must deduplicate golpe against dedicated tap');
  }
});

// ---------------------------------------------------------------------------
// 5. Ordinary prose preservation & combined prose + techniques
// ---------------------------------------------------------------------------
console.log('\n[5] Ordinary prose preservation & combined prose + techniques');

test('ordinary prose survives GP round-trip with zero false triggers and preserves text when combined with real techniques', () => {
  const p = make1Bar((proj, b) => {
    b.annotations = {
      0: 'I am playing Am7 in the camera sample',
      480: '5 PM rehearsal target',
      960: 'Meeting at 2 AM',
      1440: '大拇指慢慢往回扫',
      1920: 'Slap feel',
      2400: 'I am playing Am7 in the camera sample',
      2880: '5 PM rehearsal target',
      3360: 'Slap feel',
    };
    // First 5 beats: plain notes with NO special techniques
    b.cols[0] = { mode: 'down', v: 76, f: [0, 1, 2, 2, 0, null], fx: {} };
    b.cols[480] = { mode: 'pick', v: 76, f: [0, null, null, null, null, 0], fx: {} };
    b.cols[960] = { mode: 'pick', v: 76, f: [0, 1, null, null, null, null], fx: {} };
    b.cols[1440] = { mode: 'up', v: 76, f: [0, 1, 2, null, null, null], fx: {} };
    b.cols[1920] = { mode: 'pick', v: 76, f: [null, null, null, 0, 0, 0], fx: {} };
    // Last 3 beats: prose COMBINED with real techniques!
    b.cols[2400] = { mode: 'down', am: true, glance: true, v: 88, f: [0, null, null, null, null, null], fx: {} };
    b.cols[2880] = { mode: 'pick', thumb: true, v: 88, f: [0, null, null, null, null, 0], fx: { 5: { dead: true } } };
    b.cols[3360] = { mode: 'pick', slap: true, boardSlap: true, v: 88, f: [null, null, null, 0, 0, 0], fx: { 3: { dead: true }, 4: { dead: true }, 5: { dead: true } } };
  });

  const res = roundTrip(p, 3);
  const b = res.proj.bars[0];
  const rtAudio = collectAudioStats(res.proj);

  // Zero false triggers on first 5 beats
  for (const x of [0, 480, 960, 1440, 1920]) {
    assert.strictEqual(b.cols[x].am, undefined, `No false AM at ${x}`);
    assert.strictEqual(b.cols[x].thumb, undefined, `No false thumb at ${x}`);
    assert.strictEqual(b.cols[x].slap, undefined, `No false slap at ${x}`);
    assert.strictEqual(b.cols[x].boardSlap, undefined, `No false boardSlap at ${x}`);
  }
  assert.strictEqual(res.proj.tracks.length, 1, 'No false percussion track from "5 PM" prose');
  assert.strictEqual(b.hits, undefined);
  assert.strictEqual(rtAudio.pmKicks, 0);

  // Real techniques on last 3 beats + user prose preserved verbatim across 3 RTs
  assert.strictEqual(b.cols[2400].am, true);
  assert.strictEqual(b.cols[2400].mode, 'down');
  assert.strictEqual(b.cols[2400].glance, true);
  assert.strictEqual(b.cols[2880].thumb, true);
  assert.strictEqual(b.cols[3360].boardSlap, true);
  assert.strictEqual(b.cols[3360].slap, true);
  assert.strictEqual(rtAudio.amContacts, 1);
  assert.strictEqual(rtAudio.thumbs, 1);

  assert.deepStrictEqual(b.annotations, {
    0: 'I am playing Am7 in the camera sample',
    480: '5 PM rehearsal target',
    960: 'Meeting at 2 AM',
    1440: '大拇指慢慢往回扫',
    1920: 'Slap feel',
    2400: 'I am playing Am7 in the camera sample',
    2880: '5 PM rehearsal target',
    3360: 'Slap feel',
  });
  assert.deepStrictEqual(getBeatTexts(res.scores[0]), getBeatTexts(res.scores[2]));
});

test('Chinese beat prose starting with 拍 stays untouched while explicit 拍 fingerstyle markers still trigger', () => {
  const m = a.model;
  // Part A: Ordinary Chinese beat text starting with 拍 (on both normal & natural harmonic beats)
  {
    const p = make1Bar((proj, b) => {
      b.annotations = {
        0: '拍号变化',
        960: '拍速变化',
        1920: '拍子',
        2880: '拍点',
      };
      b.cols[0] = { mode: 'pick', v: 76, f: [0, null, null, null, null, 0], fx: {} };
      b.cols[960] = { mode: 'pick', v: 76, f: [12, null, null, null, null, 0], fx: { 0: { harmonicType: 1, pitch: 76, touch: 12 } } };
      b.cols[1920] = { mode: 'pick', v: 76, f: [0, 1, 2, null, null, null], fx: {} };
      b.cols[2880] = { mode: 'pick', v: 76, f: [3, null, null, null, null, 3], fx: {} };
    });
    const res = roundTrip(p, 3);
    const b = res.proj.bars[0];
    assert.deepStrictEqual(b.annotations, {
      0: '拍号变化',
      960: '拍速变化',
      1920: '拍子',
      2880: '拍点',
    });
    for (const x of [0, 960, 1920, 2880]) {
      assert(!b.cols[x].slap, `Beat text "${b.annotations[x]}" must NOT set c.slap=true`);
      assert(!b.cols[x].tapH, `Beat text "${b.annotations[x]}" must NOT set c.tapH=true`);
    }
    assert.strictEqual(b.cols[960].fx[0].harmonicType, 1, 'Natural harmonic with 拍速变化 must stay N.H.');
    assert.strictEqual(b.cols[960].fx[0].tapH, undefined, 'Natural harmonic with 拍速变化 must NOT become tapH');
  }

  // Part B: Explicit fingerstyle markers starting with 拍 via real GP7 binary import + 3 RTs
  {
    const sc = new m.Score();
    sc.title = 'Chinese Slap Markers';
    for (let i = 0; i < 2; i++) {
      const mb = new m.MasterBar();
      if (i === 0) {
        const auto = new m.Automation();
        auto.type = m.AutomationType.Tempo;
        auto.value = 100;
        mb.tempoAutomations.push(auto);
      }
      sc.addMasterBar(mb);
    }
    const tr = new m.Track();
    tr.name = 'Steel Guitar';
    tr.ensureStaveCount(1);
    tr.staves[0].stringTuning.tunings = [64, 59, 55, 50, 45, 40];

    const addBeat = (voice, text, notesSpec) => {
      const bt = new m.Beat();
      bt.duration = m.Duration.Quarter;
      bt.isEmpty = false;
      bt.text = text;
      for (const ns of notesSpec) {
        const n = new m.Note();
        n.string = 6 - ns.s;
        n.fret = ns.f;
        if (ns.hType) { n.harmonicType = ns.hType; n.harmonicValue = ns.hVal ?? ns.f; }
        bt.addNote(n);
      }
      voice.addBeat(bt);
    };

    const b0 = new m.Bar(); const v0 = new m.Voice();
    addBeat(v0, '拍泛音', [{ s: 0, f: 12, hType: m.HarmonicType.Natural, hVal: 12 }, { s: 5, f: 3 }]);
    addBeat(v0, '拍弦', [{ s: 5, f: 0 }]);
    addBeat(v0, '拍板', [{ s: 5, f: 0 }]);
    addBeat(v0, '拍打', [{ s: 5, f: 0 }]);
    b0.addVoice(v0); tr.staves[0].addBar(b0);

    const b1 = new m.Bar(); const v1 = new m.Voice();
    addBeat(v1, '拍击', [{ s: 5, f: 0 }]);
    addBeat(v1, '拍', [{ s: 5, f: 0 }]);
    addBeat(v1, '拍+底', [{ s: 5, f: 0 }]);
    addBeat(v1, '拍号变化', [{ s: 5, f: 0 }]);
    b1.addVoice(v1); tr.staves[0].addBar(b1);

    sc.addTrack(tr);
    sc.finish(new a.Settings());
    const rawBytes = new a.exporter.Gp7Exporter().export(sc, new a.Settings());
    const p0 = core.fromGPProject(a.importer.ScoreLoader.loadScoreFromBytes(rawBytes, new a.Settings()), { name: 'slap-markers' });

    assert.strictEqual(p0.bars[0].cols[0].tapH, true, '拍泛音 with harmonic must set tapH=true');
    assert.strictEqual(p0.bars[0].cols[0].fx[0].tapH, true);
    assert.strictEqual(p0.bars[0].cols[0].fx[5].tapH, undefined);
    assert(!p0.bars[0].cols[0].slap, '拍泛音 with harmonic must set tapH, not c.slap');
    assert.strictEqual(p0.bars[0].cols[960].slap, true, '拍弦 must set c.slap=true');
    assert.strictEqual(p0.bars[0].cols[1920].slap, true, '拍板 must set c.slap=true');
    assert.strictEqual(p0.bars[0].cols[2880].slap, true, '拍打 must set c.slap=true');
    assert.strictEqual(p0.bars[1].cols[0].slap, true, '拍击 must set c.slap=true');
    assert.strictEqual(p0.bars[1].cols[960].slap, true, 'Standalone 拍 must set c.slap=true');
    assert.strictEqual(p0.bars[1].cols[1920].slap, true, '拍+底 must set c.slap=true');
    assert(!p0.bars[1].cols[2880].slap, '拍号变化 must NOT set c.slap=true');
    assert.strictEqual(p0.bars[1].annotations[2880], '拍号变化');

    const res3 = roundTrip(p0, 3);
    assert.deepStrictEqual(res3.projects[0].bars, res3.projects[2].bars, 'Chinese 拍 markers + prose must stay 100% stable across 3 RTs');
  }
});

// ---------------------------------------------------------------------------
// 6. All other fingerstyle techniques
// ---------------------------------------------------------------------------
console.log('\n[6] Fingerstyle techniques (boardSlap, slap, R.H.T., roll, catchBrush, clearTop, returnStyle, neckVib, graceSlide, pickup)');

test('all fingerstyle techniques preserve structured fields, audio events, and RT1==RT3 stability', () => {
  const p = make1Bar((proj, b) => {
    b.cols[0] = { mode: 'pick', slap: true, boardSlap: true, v: 88, f: [null, null, null, 0, 0, 0], fx: { 3: { dead: true }, 4: { dead: true }, 5: { dead: true } } };
    b.cols[480] = { mode: 'pick', slap: true, v: 88, f: [null, null, null, 0, 0, 0], fx: { 3: { dead: true }, 4: { dead: true }, 5: { dead: true } } };
    b.cols[960] = { mode: 'pick', rightTap: true, v: 88, f: [null, null, null, 0, 0, 0], fx: {} };
    b.cols[1440] = { mode: 'down', roll: 2, v: 88, f: [0, 0, 0, 2, 2, 0], fx: {} };
    b.cols[1920] = { mode: 'down', roll: 3, v: 88, f: [0, 0, 0, 2, 2, 0], fx: {} };
    b.cols[2400] = { mode: 'down', catchBrush: true, v: 88, f: [0, 0, 0, 2, 2, 0], fx: {} };
    b.cols[2880] = { mode: 'down', clearTop: true, v: 88, f: [0, 0, 0, 2, 2, 0], fx: {} };
    b.cols[3360] = { mode: 'up', returnStyle: 'light', v: 76, f: [null, null, null, 0, 0, 0], fx: { 3: { dead: true }, 4: { dead: true }, 5: { dead: true } } };

    const b2 = proj.bars[1];
    b2.cols[0] = { mode: 'pick', neckVib: true, v: 76, f: [0, 2, null, null, null, null], fx: {} };
    b2.cols[960] = { mode: 'pick', v: 76, f: [0, 2, null, null, null, null], fx: { 1: { neckVib: true } } };
    b2.cols[1920] = { mode: 'pick', graceSlide: true, v: 76, f: [null, 2, null, null, null, null], fx: { 1: { slide: 3, slideLegato: true, len: 480 } } };
    b2.cols[2400] = { mode: 'pick', v: 76, f: [null, 5, null, null, null, null], fx: { 1: { glideIn: true, len: 480 } } };
    b2.cols[2880] = { mode: 'pick', v: 76, f: [null, 2, null, null, null, null], fx: { 1: { slide: 3, slideLegato: true, motion: 'pickup', len: 480 } } };
    b2.cols[3360] = { mode: 'pick', v: 76, f: [null, 5, null, null, null, null], fx: { 1: { glideIn: true, len: 480 } } };
  }, { bars: 2 });

  const res = roundTrip(p, 3);
  const rt1 = res.projects[0];
  const rt3 = res.projects[2];
  const b0 = rt3.bars[0];
  const b1 = rt3.bars[1];

  assert.strictEqual(b0.cols[0].boardSlap, true);
  assert.strictEqual(b0.cols[0].slap, true);
  assert.strictEqual(b0.cols[480].slap, true);
  assert.strictEqual(b0.cols[480].boardSlap, undefined);
  assert.strictEqual(b0.cols[960].rightTap, true);
  assert.strictEqual(b0.cols[1440].roll, 2);
  assert.strictEqual(b0.cols[1920].roll, 3);
  assert.strictEqual(b0.cols[2400].catchBrush, true);
  assert.strictEqual(b0.cols[2880].clearTop, true);
  assert.strictEqual(b0.cols[3360].returnStyle, 'light');

  assert.strictEqual(b1.cols[0].neckVib, true);
  assert.strictEqual(b1.cols[0].fx[0].neckVib, true);
  assert.strictEqual(b1.cols[960].neckVib, true, 'per-string fx.neckVib must round-trip via 琴颈揉弦');
  assert.strictEqual(b1.cols[960].fx[1].neckVib, true);
  assert.deepStrictEqual(rt1.bars[1].cols[0], rt3.bars[1].cols[0], 'col.neckVib must be identical RT1==RT3');
  assert.deepStrictEqual(rt1.bars[1].cols[960], rt3.bars[1].cols[960], 'fx.neckVib must be identical RT1==RT3');

  assert.strictEqual(b1.cols[1920].graceSlide, true);
  assert.strictEqual(b1.cols[1920].fx[1].slide, 3);
  assert.strictEqual(b1.cols[1920].fx[1].slideLegato, true);
  assert.strictEqual(b1.cols[2880].fx[1].slide, 3);
  assert.strictEqual(b1.cols[2880].fx[1].slideLegato, true);
  assert.strictEqual(b1.cols[2880].fx[1].motion, 'pickup');
  assert.strictEqual(b0.annotations, undefined);
  assert.strictEqual(b1.annotations, undefined);

  // Verify real audio event flags
  const a1 = collectAudioStats(rt1);
  const a3 = collectAudioStats(rt3);
  assert.strictEqual(a1.perfCount, a3.perfCount);
  assert.strictEqual(a1.arrCount, a3.arrCount);
  assert(a3.perf.some(e => e.s < 6 && e.fx?.handTap), 'rightTap must emit fx.handTap');
  assert(a3.perf.some(e => e.s < 6 && e.fx?.fullStop), 'slap/boardSlap must emit fx.fullStop');
  assert(a3.perf.some(e => e.s < 6 && e.fx?.neckVib), 'neckVib must emit fx.neckVib');
  assert(a3.perf.some(e => e.s < 6 && e.fx?.motion === 'grace'), 'graceSlide must emit fx.motion=grace');
  assert(a3.perf.some(e => e.s < 6 && e.fx?.motion === 'pickup'), 'pickup slide must emit fx.motion=pickup');
});

// ---------------------------------------------------------------------------
// 7. GP native techniques, mixed harmonics, ties, compound durations & dynamics
// ---------------------------------------------------------------------------
console.log('\n[7] GP native techniques, harmonics, ties, compound durations & metadata');

test('strums, brushTicks, spread (default 0.098 & custom 0.14) round-trip cleanly across 3 RTs', () => {
  const p = make1Bar((proj, b) => {
    b.cols[0] = { mode: 'down', v: 76, f: [0, 1, 2, 2, 0, null], fx: {} };
    b.cols[960] = { mode: 'up', brushTicks: 90, v: 76, f: [0, 1, 2, 2, 0, null], fx: {} };
    b.cols[1920] = { mode: 'down', spread: 0.098, v: 76, f: [0, 1, 2, 2, 0, null], fx: {} };
    b.cols[2880] = { mode: 'down', spread: 0.14, v: 76, f: [0, 1, 2, 2, 0, null], fx: {} };
  });
  const res = roundTrip(p, 3);
  const b = res.proj.bars[0];
  assert.strictEqual(b.cols[0].mode, 'down');
  assert.strictEqual(b.cols[960].mode, 'up');
  assert.strictEqual(b.cols[960].brushTicks, 90);
  assert.strictEqual(b.cols[1920].mode, 'down');
  assert.strictEqual(b.cols[1920].spread, 0.098);
  assert.strictEqual(b.cols[2880].mode, 'down');
  assert.strictEqual(b.cols[2880].brushTicks, 224);
  assert.deepStrictEqual(res.projects[0].bars[0].cols, res.projects[2].bars[0].cols);
});

test('dead note, H/P (intra-bar & cross-bar), LH tap, slides, bends, vib/wideVib, ring, staccato, accent/ghost, finger', () => {
  const p = make1Bar((proj, b) => {
    b.cols[0] = {
      mode: 'pick',
      v: 76,
      f: [2, 5, 0, 2, 3, 0],
      fx: {
        0: { slide: 3, slideLegato: true, len: 480 },
        1: { entry: -2, vib: true, accent: 12, finger: 2, len: 480 },
        2: { dead: true, len: 480 },
        3: { len: 480 },
        4: { bend: [[0, 0], [0.5, 100], [1, 100]], len: 480 },
        5: { writtenRing: true, len: 0, accent: -20 },
      },
    };
    b.cols[480] = {
      mode: 'pick',
      v: 76,
      f: [5, 7, 3, 4, 5, 2],
      fx: {
        0: { glideIn: true, slide: -2, exit: true, len: 480 },
        1: { entry: 2, wideVib: true, short: true, finger: 4, len: 480 },
        2: { link: 'tap', len: 480 },
        3: { link: 'hammer', len: 480 },
        4: { bend: [[0, 0], [0.5, 100], [1, 0]], len: 480 }, // bend & release
        5: { slide: 2, slideLegato: false, len: 480 }, // shift slide
      },
    };
    b.cols[960] = {
      mode: 'pick',
      v: 76,
      f: [null, null, null, 2, 5, 4],
      fx: {
        3: { link: 'pull', len: 2880 },
        4: { bend: [[0, 100], [1, 100]], len: 2880 }, // pre-bend
        5: { len: 2880 },
      },
    };
    // Cross-bar hammer-on on string 3
    proj.bars[1].cols[0] = {
      mode: 'pick',
      v: 76,
      f: [null, null, null, 4, null, null],
      fx: { 3: { link: 'hammer', len: 960 } },
    };
  }, { bars: 2 });

  const res = roundTrip(p, 3);
  const c0 = res.proj.bars[0].cols[0].fx;
  const c480 = res.proj.bars[0].cols[480].fx;
  const c960 = res.proj.bars[0].cols[960].fx;
  const b1c0 = res.proj.bars[1].cols[0].fx;

  assert.strictEqual(c0[0].slide, 3);
  assert.strictEqual(c0[0].slideLegato, true);
  assert.strictEqual(c0[1].entry, -2);
  assert.strictEqual(c0[1].vib, true);
  assert.strictEqual(c0[1].accent, 12);
  assert.strictEqual(c0[1].finger, 2);
  assert.strictEqual(c0[2].dead, true);
  assert.deepStrictEqual(c0[4].bend, [[0, 0], [0.5, 100]]);
  assert.strictEqual(c0[5].writtenRing, true);
  assert.strictEqual(c0[5].len, 0);
  assert.strictEqual(c0[5].accent, -20);

  assert.strictEqual(c480[0].glideIn, true);
  assert.strictEqual(c480[0].exit, true);
  assert(c480[0].slide < 0);
  assert.strictEqual(c480[1].entry, 2);
  assert.strictEqual(c480[1].wideVib, true);
  assert.strictEqual(c480[1].short, true);
  assert.strictEqual(c480[1].finger, 4);
  assert.strictEqual(c480[2].link, 'tap');
  assert.strictEqual(c480[2].legato, true);
  assert.strictEqual(c480[3].link, 'hammer');
  assert.strictEqual(c480[3].legato, true);
  assert(c480[4].bend.length >= 3 && c480[4].bend.some(pt => pt[1] === 100) && c480[4].bend.at(-1)[1] === 0, 'Bend-and-release peak and release preserved');
  assert.strictEqual(c480[5].slide, 2);
  assert.strictEqual(c480[5].slideLegato, false);

  assert.strictEqual(c960[3].link, 'pull');
  assert.deepStrictEqual(c960[4].bend, [[0, 100], [1, 100]]);
  assert.strictEqual(b1c0[3].link, 'hammer', 'Cross-bar H/P preserved');
  assert.deepStrictEqual(res.projects[0].bars, res.projects[2].bars);
});

test('mixed harmonics (N.H. + A.H. + Open T.H. + Fretted T.H. + fretted bass) preserve exact frets, pitches, and nodes over 3 RTs', () => {
  const p = make1Bar((proj, b) => {
    // Beat 0: all 5 types simultaneously on one beat!
    b.cols[0] = {
      mode: 'pick',
      tapH: true,
      v: 88,
      f: [12, 5, 3, 7, 3, 3],
      fx: {
        0: { harmonicType: 1, pitch: 64 + 12, touch: 12, len: 960 },      // N.H. 12th
        1: { harmonicType: 1, pitch: 59 + 24, touch: 5, len: 960 },       // N.H. 5th
        2: { harmonicType: 2, pitch: 55 + 3 + 19, touch: 10, len: 960 },  // A.H. fret 3 + fifth
        3: { tapH: true, harmonicType: 1, pitch: 50 + 19, len: 960 },     // Open T.H. 7th
        4: { tapH: true, harmonicType: 2, pitch: 45 + 3 + 12, len: 960 }, // Fretted T.H. fret 3 + oct
        5: { len: 960 },                                                  // Normal fretted bass (NOT harmonic!)
      },
    };
    // Beat 960: Legacy column-level c.tapH=true without fx.tapH + normal fretted bass
    b.cols[960] = {
      mode: 'pick',
      tapH: true,
      v: 88,
      f: [12, null, null, null, null, 3],
      fx: {
        0: { harmonicType: 1, pitch: 76, len: 960 },
        5: { len: 960 },
      },
    };
    // Beat 1920: Fretted T.H. with +19 fifth offset (touch = fret + 7 = 9)
    b.cols[1920] = {
      mode: 'pick',
      tapH: true,
      v: 88,
      f: [null, null, 2, null, null, null],
      fx: { 2: { tapH: true, harmonicType: 2, pitch: 55 + 2 + 19, touch: 9, len: 1920 } },
    };
  });

  const origAudio = collectAudioStats(p);
  const res = roundTrip(p, 3);
  const rt1 = res.projects[0];
  const rt3 = res.projects[2];
  const rt3Audio = collectAudioStats(rt3);

  const c0 = rt3.bars[0].cols[0];
  assert.deepStrictEqual(c0.f, [12, 5, 3, 7, 3, 3], 'Zero fret drift across 3 RTs for mixed harmonics');
  assert.strictEqual(c0.fx[0].harmonicType, 1);
  assert.strictEqual(c0.fx[0].pitch, 76);
  assert.strictEqual(c0.fx[0].tapH, undefined, 'N.H. must not be polluted by c.tapH');
  assert.strictEqual(c0.fx[1].harmonicType, 1);
  assert.strictEqual(c0.fx[1].pitch, 83);
  assert.strictEqual(c0.fx[1].tapH, undefined);
  assert.strictEqual(c0.fx[2].harmonicType, 2);
  assert.strictEqual(c0.fx[2].pitch, 77);
  assert.strictEqual(c0.fx[2].tapH, undefined, 'A.H. must not be polluted by c.tapH');
  assert.strictEqual(c0.fx[3].tapH, true);
  assert.strictEqual(c0.fx[3].harmonicType, 4);
  assert.strictEqual(c0.fx[3].pitch, 69);
  assert.strictEqual(c0.fx[4].tapH, true);
  assert.strictEqual(c0.fx[4].harmonicType, 2);
  assert.strictEqual(c0.fx[4].pitch, 60);
  assert.strictEqual(c0.fx[5].harmonicType, undefined, 'Normal fretted bass must stay non-harmonic');
  assert.strictEqual(c0.fx[5].tapH, undefined);
  assert.strictEqual(c0.fx[5].pitch, undefined);

  // Beat 960 legacy column-level tapH
  assert.deepStrictEqual(rt3.bars[0].cols[960].f, [12, null, null, null, null, 3]);
  assert.strictEqual(rt3.bars[0].cols[960].fx[0].tapH, true);
  assert.strictEqual(rt3.bars[0].cols[960].fx[0].pitch, 76);
  assert.strictEqual(rt3.bars[0].cols[960].fx[5].tapH, undefined);
  assert.strictEqual(rt3.bars[0].cols[960].fx[5].harmonicType, undefined);

  // Beat 1920 fretted tap harmonic fifth
  assert.strictEqual(rt3.bars[0].cols[1920].f[2], 2);
  assert.strictEqual(rt3.bars[0].cols[1920].fx[2].tapH, true);
  assert.strictEqual(rt3.bars[0].cols[1920].fx[2].pitch, 76);
  assert.strictEqual(rt3.bars[0].cols[1920].fx[2].touch, 9);

  assert.deepStrictEqual(rt1.bars[0].cols, rt3.bars[0].cols);
  assert.strictEqual(rt3Audio.harmNodes, origAudio.harmNodes, 'Audio harmonic node count must match');
  assert.strictEqual(rt3Audio.tapHarmNotes, 4, 'Exact 4 tapped-harmonic string notes in performanceNotesAll');
});

test('intra-bar & cross-bar ties and compound 2400-tick durations preserve exact timing & tied pickup slides', () => {
  const p = make1Bar((proj, b0) => {
    const b1 = proj.bars[1];
    // Bar 0: explicit intra-bar tie (0 -> 960) + cross-bar tie (1920 -> bar 1 tick 0)
    b0.cols[0] = { mode: 'pick', v: 76, f: [0, null, null, null, null, 0], fx: { 0: { len: 1920 }, 5: { len: 1920 } } };
    b0.cols[1920] = { mode: 'pick', v: 76, f: [2, null, null, null, null, 2], fx: { 0: { len: 2880 }, 5: { len: 2880 } } };
    b0.rhythm = [
      { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
      { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: true },
      { x: 1920, len: 1920, den: 2, dots: 0, tuplet: 0, rest: false, tie: false },
    ];
    b1.rhythm = [
      { x: 0, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: true },
      { x: 960, len: 2880, den: 2, dots: 1, tuplet: 0, rest: true, tie: false },
    ];
    // Bar 2: compound 2400-tick beat (half + eighth) with legato pickup slide to tick 2400!
    const b2 = proj.bars[2];
    b2.cols[0] = { mode: 'pick', v: 76, f: [3, null, null, null, null, 0], fx: { 0: { len: 2400, slide: 2, slideLegato: true, motion: 'pickup' }, 5: { len: 2400 } } };
    b2.cols[2400] = { mode: 'pick', v: 76, f: [5, null, null, null, null, 2], fx: { 0: { len: 1440, glideIn: true }, 5: { len: 1440 } } };
    core.addTrack(proj, 'percussion', { name: 'Body Perc', select: false });
    proj.tracks[1].bars[2].hits = [[0, 85, 'pm', 2, 0], [2400, 71, 'slap', 3, 1]];
    proj.tracks[1].bars[2].annotations = { 0: 'Syncopated kick' };
  }, { bars: 3 });

  const res = roundTrip(p, 3);
  const rt1 = res.projects[0];
  const rt3 = res.projects[2];

  assert.strictEqual(rt3.bars[0].cols[0].fx[0].len, 1920, 'Intra-bar tie must preserve 1920-tick len');
  assert.strictEqual(rt3.bars[0].cols[1920].fx[0].len, 2880, 'Cross-bar tie must preserve 2880-tick len');
  assert.strictEqual(rt3.bars[1].rhythm[0].tie, true);

  // Compound 2400-tick beat must NOT shift tick 2400 to 1920, and must preserve tied pickup slide!
  assert.deepStrictEqual(Object.keys(rt3.bars[2].cols), ['0', '2400']);
  assert.strictEqual(rt3.bars[2].cols[0].fx[0].len, 2400);
  assert.strictEqual(rt3.bars[2].cols[0].fx[0].slide, 2);
  assert.strictEqual(rt3.bars[2].cols[0].fx[0].slideLegato, true);
  assert.strictEqual(rt3.bars[2].cols[0].fx[0].motion, 'pickup');
  assert.strictEqual(rt3.bars[2].cols[2400].fx[0].glideIn, true);
  assert.strictEqual(rt3.bars[2].annotations, undefined);
  assert.deepStrictEqual(rt3.tracks[1].bars[2].hits.map(h => [h[0], h[1], h[2]]), [[0, 85, 'pm'], [2400, 71, 'slap']]);
  assert.strictEqual(rt3.tracks[1].bars[2].annotations[0], 'Syncopated kick');
  assert.deepStrictEqual(rt1.bars[2], rt3.bars[2]);
});

test('all 8 guitar dynamic levels and all 4 percussion kinds have zero velocity drift over 3 RTs', () => {
  const guitarVels = [30, 42, 53, 63, 76, 88, 102, 115];
  const percSpec = [
    [0, 36, 'pm', 2, 0],
    [480, 64, 'pm', 2, 0],
    [960, 85, 'pm', 2, 0],
    [1440, 50, 'slap', 3, 1],
    [1920, 71, 'slap', 3, 1],
    [2400, 36, 'tap', 4, 3],
    [2880, 57, 'tap', 4, 3],
    [3360, 75, 'body', 1, 1],
  ];
  const p = make1Bar((proj, b) => {
    guitarVels.forEach((v, i) => {
      b.cols[i * 480] = { mode: 'pick', v, f: [0, null, null, null, null, null], fx: {} };
    });
    core.addTrack(proj, 'percussion', { name: 'Perc', select: false });
    proj.tracks[1].bars[0].hits = percSpec;
  });

  const res = roundTrip(p, 3);
  for (let round = 0; round < 3; round++) {
    const gOut = guitarVels.map((_, i) => res.projects[round].bars[0].cols[i * 480].v);
    assert.deepStrictEqual(gOut, guitarVels, `Guitar velocity drift on round ${round + 1}`);
    const pOut = res.projects[round].tracks[1].bars[0].hits.map(h => [h[0], h[1], h[2]]);
    assert.deepStrictEqual(pOut, percSpec.map(h => [h[0], h[1], h[2]]), `Percussion velocity/kind drift on round ${round + 1}`);
  }
});

test('score structure metadata (time signatures, chords, sections, tempos, tuplets, double-dots, repeats/endings) & fromGP()', () => {
  const p = make1Bar((proj, b0) => {
    proj.title = 'Structure Check';
    b0.name = 'Am7';
    b0.section = 'Intro';
    b0.repeatStart = true;
    b0.cols[0] = { mode: 'pick', v: 76, f: [0, 1, 2, null, null, null], fx: { 0: { len: 320 } } };
    b0.cols[320] = { mode: 'pick', v: 76, f: [2, null, null, null, null, null], fx: { 0: { len: 320 } } };
    b0.cols[640] = { mode: 'pick', v: 76, f: [3, null, null, null, null, null], fx: { 0: { len: 320 } } };
    b0.cols[960] = { mode: 'pick', v: 76, f: [5, null, null, null, null, null], fx: { 0: { len: 1440 } } };
    b0.cols[2400] = { mode: 'pick', v: 76, f: [0, null, null, null, null, null], fx: { 0: { len: 1440 } } };

    const b1 = proj.bars[1];
    b1.n = 3; b1.d = 4; b1.len = 2880;
    b1.name = 'G';
    b1.ending = '1';
    b1.repeatEnd = 2;
    b1.tempo = [[0, 112]];
    b1.cols[0] = { mode: 'down', v: 88, f: [3, 0, 0, 0, 2, 3], fx: {} };

    const b2 = proj.bars[2];
    b2.n = 6; b2.d = 8; b2.len = 2880;
    b2.name = 'C';
    b2.section = 'Outro';
    b2.ending = '2';
    b2.cols[0] = { mode: 'pick', v: 76, f: [0, 1, 0, 2, 3, null], fx: {} };
  }, { bars: 3, bpm: 92 });

  const res = roundTrip(p, 3);
  const rt1 = res.projects[0];
  const rt3 = res.projects[2];
  assert.strictEqual(rt1.title, 'Structure Check');
  assert.strictEqual(rt1.bpm, 92);
  // Repeats unroll once on RT1: bar 1 -> bar 2 (1st ending) -> bar 1 -> bar 3 (2nd ending) = 4 bars
  // Subsequent RT2 & RT3 MUST stay at 4 bars (no 4 -> 8 -> 16 exponential explosion!).
  assert.strictEqual(rt1.bars.length, 4);
  assert.strictEqual(res.projects[1].bars.length, 4, 'Repeat score must not exponentially unfold on RT2');
  assert.strictEqual(rt3.bars.length, 4, 'Repeat score must not exponentially unfold on RT3');
  assert.strictEqual(rt1.bars[0].name, 'Am7');
  assert.strictEqual(rt1.bars[0].section, 'Intro');
  assert.strictEqual(rt1.bars[0].repeatStart, true);
  assert.strictEqual(rt1.bars[0].rhythm[0].tuplet, 3);
  assert.strictEqual(rt1.bars[0].rhythm[3].dots, 1);
  assert.strictEqual(rt1.bars[1].n, 3);
  assert.strictEqual(rt1.bars[1].d, 4);
  assert.strictEqual(rt1.bars[1].ending, '1');
  assert.strictEqual(rt1.bars[1].repeatEnd, 2);
  assert.strictEqual(rt1.bars[1].tempo[0][1], 112);
  assert.strictEqual(rt1.bars[3].n, 6);
  assert.strictEqual(rt1.bars[3].d, 8);
  assert.strictEqual(rt1.bars[3].section, 'Outro');
  assert.strictEqual(rt1.bars[3].ending, '2');

  // Legacy single-track fromGP() sanity check
  const single = core.fromGP(res.scores[0], res.scores[0].tracks[0].staves[0], 'single', false);
  assert.strictEqual(single.bars.length, 4);
  assert.strictEqual(single.bars[0].name, 'Am7');
});

// ---------------------------------------------------------------------------
// 8. Multi-track, Spider Capo, Mid-song Capo, Multi-voice & Warnings
// ---------------------------------------------------------------------------
console.log('\n[8] Multi-track, Spider/Mid-song Capo, Multi-voice & Warning Inspector');

test('multi-track (2 guitars with distinct tuning & capo + dedicated percussion) round-trips losslessly across 3 RTs', () => {
  const p = make1Bar((proj, b) => {
    proj.capo = 2;
    proj.tracks[0].name = 'Lead Std C2';
    b.cols[0] = { mode: 'down', am: true, v: 88, f: [0, 0, 2, 2, 0, null], fx: {} };
    core.syncActiveTrack(proj);

    core.addTrack(proj, 'guitar', {
      name: 'DADGAD C3',
      tuning: [62, 57, 55, 50, 45, 38],
      capo: 3,
      select: false,
    });
    proj.tracks[1].bars[0].cols[0] = { mode: 'pick', v: 76, f: [0, 0, null, null, null, 0], fx: {} };

    core.addTrack(proj, 'percussion', { name: 'Body Percussion', select: false });
    proj.tracks[2].bars[0].hits = [
      [0, 85, 'pm', 2, 0],
      [960, 71, 'slap', 3, 1],
      [1920, 57, 'tap', 4, 3],
      [2880, 75, 'body', 1, 1],
    ];
  }, { bpm: 92 });

  const origAudio = collectAudioStats(p);
  const res = roundTrip(p, 3);
  const rt3 = res.proj;
  const rt3Audio = collectAudioStats(rt3);

  assert.strictEqual(rt3.tracks.length, 3);
  assert.strictEqual(rt3.tracks[0].name, 'Lead Std C2');
  assert.deepStrictEqual(rt3.tracks[0].tuning, [64, 59, 55, 50, 45, 40]);
  assert.strictEqual(rt3.tracks[0].capo, 2);
  assert.strictEqual(rt3.tracks[0].bars[0].cols[0].am, true);

  assert.strictEqual(rt3.tracks[1].name, 'DADGAD C3');
  assert.deepStrictEqual(rt3.tracks[1].tuning, [62, 57, 55, 50, 45, 38]);
  assert.strictEqual(rt3.tracks[1].capo, 3);

  assert.strictEqual(rt3.tracks[2].kind, 'percussion');
  assert.deepStrictEqual(
    rt3.tracks[2].bars[0].hits.map(h => [h[0], h[1], h[2]]),
    [[0, 85, 'pm'], [960, 71, 'slap'], [1920, 57, 'tap'], [2880, 75, 'body']]
  );
  assert.strictEqual(rt3Audio.pmKicks, origAudio.pmKicks);
  assert.strictEqual(rt3Audio.amContacts, origAudio.amContacts);
  assert.deepStrictEqual(rt3Audio.soundingMidis, origAudio.soundingMidis, 'Sounding MIDI pitches must match across distinct tunings & capos');
});

test('Spider Capo, Mid-song/Mid-bar Capo, Multi-voice sustain & Wood 2.28 params emit honest warnings and preserve pitch', () => {
  // Clean guitar-only score should produce ZERO downgrade warnings
  const clean = make1Bar((proj, b) => {
    b.cols[0] = { mode: 'pick', v: 76, f: [0, 1, 2, null, null, null], fx: { 0: { len: 3840 }, 1: { len: 3840 }, 2: { len: 3840 } } };
  });
  const cleanWarn = core.inspectGpExportWarnings(clean);
  assert.strictEqual(cleanWarn.hasDowngrades, false);
  assert.strictEqual(cleanWarn.warnCount, 0);

  // Complex downgrade scenario
  const p = createBlankScore({ bars: 2, bpm: 96, capos: [0, 0, 2, 2, 2, 0] });
  p.bars[0].cols[0] = {
    mode: 'down',
    am: true,
    v: 88,
    f: [0, 0, 0, 0, 0, 0],
    fx: { 0: { len: 480, buzzMode: 'light' }, 5: { len: 1920 } },
  };
  p.bars[0].cols[480] = { mode: 'pick', v: 76, f: [2, null, null, null, null, null], fx: { 0: { len: 480 } } };
  p.bars[1].capo = 4;
  p.bars[1].cols[0] = { mode: 'pick', v: 76, f: [0, null, null, null, null, 0], fx: { 0: { len: 1920 }, 5: { len: 1920 } } };
  p.bars[1].capoChanges = [[1920, 5]];
  p.bars[1].cols[1920] = { mode: 'pick', v: 76, f: [0, null, null, null, null, 0], fx: { 0: { len: 1920 }, 5: { len: 1920 } } };
  core.syncActiveTrack(p);
  core.validate(p);

  const origAudio = collectAudioStats(p);
  const res = roundTrip(p, 3);
  const warnCodes0 = res.warningsByRound[0].items.map(i => i.code);
  assert(warnCodes0.includes('SPIDER_OR_MULTI_CAPO'), `Missing SPIDER_OR_MULTI_CAPO in ${warnCodes0}`);
  assert(warnCodes0.includes('MID_SONG_CAPO'), `Missing MID_SONG_CAPO in ${warnCodes0}`);
  assert(warnCodes0.includes('FINGERSTYLE_COMPOUND_FX'), `Missing FINGERSTYLE_COMPOUND_FX in ${warnCodes0}`);
  assert(warnCodes0.includes('MULTI_VOICE_SUSTAIN'), `Missing MULTI_VOICE_SUSTAIN in ${warnCodes0}`);
  assert(warnCodes0.includes('WOOD228_ACOUSTIC_PARAMS'), `Missing WOOD228_ACOUSTIC_PARAMS in ${warnCodes0}`);
  assert.strictEqual(res.warningsByRound[0].hasDowngrades, true);

  // Verify folded tuning + capo annotations + preserved sounding MIDI pitches!
  const rt3 = res.proj;
  assert.deepStrictEqual(rt3.tuning, [64, 59, 57, 52, 47, 40], 'Spider Capo open pitches folded into tuning');
  assert.strictEqual(rt3.capo, 0);
  assert.strictEqual(rt3.bars[0].annotations[0], 'Spider Capo 2 (str 3-5)');
  assert.strictEqual(rt3.bars[1].annotations[0], 'Capo 4');
  assert.strictEqual(rt3.bars[1].annotations[1920], 'Capo 5');
  assert.deepStrictEqual(rt3.bars[1].cols[0].f, [4, null, null, null, null, 4]);
  assert.deepStrictEqual(rt3.bars[1].cols[1920].f, [5, null, null, null, null, 5]);
  assert.deepStrictEqual(collectAudioStats(rt3).soundingMidis, origAudio.soundingMidis, 'Sounding MIDI pitches must remain identical after spider & mid-song capo flattening');
  assert.deepStrictEqual(res.projects[0].bars, res.projects[2].bars, 'Flattened capo score must be 100% idempotent RT1..RT3');
});

test('built-in showcase projects example() and exampleDuo() survive 3 consecutive GP round-trips cleanly', () => {
  const ex0 = core.example();
  const ex0Audio = collectAudioStats(ex0);
  const exRt = roundTrip(ex0, 3);
  assert.strictEqual(exRt.projects[0].tracks.length, 2);
  assert.strictEqual(exRt.projects[2].tracks[0].bars.reduce((s, b) => s + (b.stops?.length || 0), 0), 0, 'example() must have zero bogus stops');
  assert.strictEqual(exRt.projects[2].tracks[1].bars.reduce((s, b) => s + (b.hits?.length || 0), 0), 15);
  assert.strictEqual(collectAudioStats(exRt.projects[2]).perfCount, ex0Audio.perfCount);
  assert.strictEqual(collectAudioStats(exRt.projects[0]).perfCount, collectAudioStats(exRt.projects[2]).perfCount);

  const duo0 = core.exampleDuo();
  const duoRt = roundTrip(duo0, 3);
  assert.strictEqual(duoRt.projects[2].tracks.length, 3);
  assert.strictEqual(duoRt.projects[2].tracks[1].capo, 5);
  assert.strictEqual(duoRt.projects[2].tracks[2].bars.reduce((s, b) => s + (b.hits?.length || 0), 0), 25);
  assert.strictEqual(collectAudioStats(duoRt.projects[2]).pmKicks, 15);
  assert.strictEqual(collectAudioStats(duoRt.projects[0]).perfCount, collectAudioStats(duoRt.projects[2]).perfCount);
  assert.strictEqual(collectAudioStats(duoRt.projects[0]).arrCount, collectAudioStats(duoRt.projects[2]).arrCount);
});

// ---------------------------------------------------------------------------
// 9. Full 3x idempotency stress test (complex multi-track combo)
// ---------------------------------------------------------------------------
console.log('\n[9] 3x consecutive GP binary round-trip idempotency');

test('complex multi-bar combo has zero label/fret/velocity/event drift across 3 consecutive GP round-trips', () => {
  const p = make1Bar((proj, b0) => {
    proj.title = 'Idempotency Stress';
    b0.annotations = {
      0: 'Chorus Groove · 5 PM take',
      960: 'I am playing Am7',
    };
    b0.cols[0] = {
      mode: 'down',
      am: true,
      glance: true,
      nearBridge: true,
      muteHigh: true,
      neckVib: true,
      v: 88,
      f: [0, 1, 2, 2, 0, null],
      fx: {},
    };
    b0.cols[960] = {
      mode: 'pick',
      thumb: true,
      rightTap: true,
      v: 88,
      f: [0, 2, 0, null, null, 0],
      fx: { 5: { dead: true } },
    };
    b0.cols[1920] = {
      mode: 'pick',
      tapH: true,
      v: 76,
      f: [12, 2, 7, 2, null, 3],
      fx: {
        0: { harmonicType: 1, pitch: 76, touch: 12, len: 1920 },
        1: { harmonicType: 2, pitch: 73, len: 1920 },
        2: { tapH: true, harmonicType: 1, pitch: 74, len: 1920 },
        3: { tapH: true, harmonicType: 2, pitch: 64, len: 1920 },
        5: { len: 1920 },
      },
    };

    const b1 = proj.bars[1];
    b1.cols[0] = {
      mode: 'down',
      roll: 3,
      catchBrush: true,
      v: 102,
      f: [0, 0, 0, 2, 2, 0],
      fx: { 0: { bend: [[0, 0], [0.5, 100], [1, 0]], len: 960 } },
    };
    b1.cols[960] = {
      mode: 'pick',
      graceSlide: true,
      v: 63,
      f: [null, 2, null, null, null, null],
      fx: { 1: { slide: 3, slideLegato: true, motion: 'pickup', len: 1440 } },
    };
    b1.cols[2400] = {
      mode: 'pick',
      v: 63,
      f: [null, 5, null, null, null, null],
      fx: { 1: { glideIn: true, len: 1440 } },
    };

    core.addTrack(proj, 'percussion', { name: 'Body Perc', select: false });
    proj.tracks[1].bars[0].hits = [[0, 85, 'pm', 2, 0], [960, 71, 'slap', 3, 1], [1920, 57, 'tap', 4, 3], [2880, 75, 'body', 1, 1]];
    proj.tracks[1].bars[1].hits = [[0, 85, 'pm', 2, 0], [2400, 71, 'slap', 3, 1]];
  }, { bars: 2, bpm: 96 });

  const res = roundTrip(p, 3);
  const [rt1, rt2, rt3] = res.projects;
  const [a1, a2, a3] = res.projects.map(collectAudioStats);

  assert.deepStrictEqual(getBeatTexts(res.scores[0], 0, 0), getBeatTexts(res.scores[2], 0, 0));
  assert.deepStrictEqual(getBeatTexts(res.scores[0], 0, 1), getBeatTexts(res.scores[2], 0, 1));
  assert.deepStrictEqual(rt1.tracks[0].bars, rt2.tracks[0].bars, 'Guitar track RT1 === RT2');
  assert.deepStrictEqual(rt2.tracks[0].bars, rt3.tracks[0].bars, 'Guitar track RT2 === RT3');
  assert.deepStrictEqual(rt1.tracks[1].bars, rt2.tracks[1].bars, 'Percussion track RT1 === RT2');
  assert.deepStrictEqual(rt2.tracks[1].bars, rt3.tracks[1].bars, 'Percussion track RT2 === RT3');

  assert.strictEqual(a1.perfCount, a2.perfCount);
  assert.strictEqual(a2.perfCount, a3.perfCount);
  assert.strictEqual(a1.arrCount, a2.arrCount);
  assert.strictEqual(a2.arrCount, a3.arrCount);
  assert.deepStrictEqual(a1.soundingMidis, a3.soundingMidis);
  assert.strictEqual(rt3.bars[0].annotations[0], 'Chorus Groove · 5 PM take');
  assert.strictEqual(rt3.bars[0].annotations[960], 'I am playing Am7');
});

// ---------------------------------------------------------------------------
// 9b. Left-hand thumb fingering (Fingers.Thumb = 0) round-trip & fretting
// ---------------------------------------------------------------------------
console.log('\n[9b] Left-hand thumb fingering (Fingers.Thumb = 0) & fretting');

test('left-hand thumb finger=0 round-trips through GP while unknown stays unset and right-hand TA is unaffected', () => {
  const p = make1Bar((proj, b) => {
    // Beat 0: LH thumb=0 on 6th string fret 2 + LH index=1 on 3rd string fret 2 + unknown finger on 1st string fret 2
    b.cols[0] = {
      mode: 'pick',
      v: 80,
      f: [2, null, 2, null, null, 2],
      fx: {
        0: { len: 960 },
        2: { len: 960, finger: 1 },
        5: { len: 960, finger: 0 },
      },
    };
    // Beat 1: LH little=4 on 1st string fret 5 + LH thumb=0 on 5th string fret 2 alongside right-hand TA (6th string dead)
    b.cols[960] = {
      mode: 'pick',
      thumb: true,
      v: 84,
      f: [5, null, null, null, 2, 0],
      fx: {
        0: { len: 960, finger: 4 },
        4: { len: 960, finger: 0 },
        5: { len: 960, dead: true, finger: 0 },
      },
    };
  });

  const res = roundTrip(p, 3);
  const scNotes0 = res.score.tracks[0].staves[0].bars[0].voices[0].beats[0].notes;
  const byStr0 = new Map(scNotes0.map(n => [6 - n.string, n.leftHandFinger]));
  assert.strictEqual(byStr0.get(5), a.model.Fingers.Thumb, 'alphaTab note on string 6 must have Fingers.Thumb (0)');
  assert.strictEqual(byStr0.get(2), a.model.Fingers.IndexFinger, 'alphaTab note on string 3 must have IndexFinger (1)');
  assert.strictEqual(byStr0.get(0), a.model.Fingers.Unknown, 'Unset finger must remain Fingers.Unknown (-2)');

  const c0 = res.proj.bars[0].cols[0];
  const c1 = res.proj.bars[0].cols[960];
  assert.strictEqual(c0.fx[5].finger, 0, 'Thumb finger=0 must survive 3 GP round-trips');
  assert.strictEqual(c0.fx[2].finger, 1, 'Index finger=1 must survive 3 GP round-trips');
  assert.strictEqual(c0.fx[0].finger, undefined, 'Unknown finger must stay undefined (not 0 or -2)');
  assert.strictEqual(c0.thumb, undefined, 'LH finger=0 alone must never trigger right-hand TA');
  assert.strictEqual(c1.fx[0].finger, 4, 'Little finger=4 must survive 3 GP round-trips');
  assert.strictEqual(c1.fx[4].finger, 0, 'Thumb finger=0 on 5th string alongside right-hand TA must survive');
  assert.strictEqual(c1.fx[5].finger, 0, 'Thumb finger=0 on dead 6th string alongside right-hand TA must survive');
  assert.strictEqual(c1.thumb, true, 'Right-hand TA must remain intact alongside LH finger=0');

  // Verify alphaTab Fingers.NoOrDead (-1) also stays undefined on import
  const scMut = a.importer.ScoreLoader.loadScoreFromBytes(res.bytes, new a.Settings());
  scMut.tracks[0].staves[0].bars[0].voices[0].beats[0].notes.find(n => 6 - n.string === 0).leftHandFinger = a.model.Fingers.NoOrDead;
  const qNoOrDead = core.fromGPProject(scMut, { name: 'no-or-dead' });
  assert.strictEqual(qNoOrDead.bars[0].cols[0].fx[0].finger, undefined, 'Fingers.NoOrDead (-1) must remain undefined');
});

test('resolveFingers treats LH finger=0 as a real finger for lift reassignment and shift suppression without affecting TA', () => {
  // (a) Thumb reassignment across frets forces 'lift' (5th/6th string fret 2 -> 4th string fret 3 with finger=0)
  const makeReassignProj = (withFinger) => make1Bar((proj, b) => {
    proj.bpm = 120;
    proj.resonate = true;
    b.cols[0] = {
      mode: 'pick',
      v: 80,
      f: [null, null, null, null, null, 2],
      fx: { 5: withFinger ? { len: 480, finger: 0 } : { len: 480 } },
    };
    b.cols[480] = {
      mode: 'pick',
      v: 80,
      f: [null, null, null, 3, null, null],
      fx: { 3: withFinger ? { len: 480, finger: 0 } : { len: 480 } },
    };
  });
  const evThumbReassign = core.performanceNotes(makeReassignProj(true), core.timing(makeReassignProj(true))).filter(e => e.s === 5 && !e.fx.body && !e.fx.wire);
  const evUnknownReassign = core.performanceNotes(makeReassignProj(false), core.timing(makeReassignProj(false))).filter(e => e.s === 5 && !e.fx.body && !e.fx.wire);
  assert.strictEqual(evThumbReassign[0].damp, 'lift', 'Reassigning LH thumb=0 to another fret must trigger damp=lift');
  assert.notStrictEqual(evUnknownReassign[0].damp, 'lift', 'Unknown finger within reachable span must preserve unknown behavior');

  // (b) Same-string >=3-fret move: finger 0 -> finger 1 suppresses false slide squeak (a.shift), while 0 -> 0 keeps it
  const makeShiftProj = (fA, fB) => make1Bar((proj, b) => {
    proj.bpm = 120;
    proj.resonate = true;
    b.cols[0] = { mode: 'pick', v: 80, f: [null, null, null, null, null, 2], fx: { 5: fA != null ? { len: 480, finger: fA } : { len: 480 } } };
    b.cols[480] = { mode: 'pick', v: 80, f: [null, null, null, null, null, 6], fx: { 5: fB != null ? { len: 480, finger: fB } : { len: 480 } } };
  });
  const evThumbToIndex = core.performanceNotes(makeShiftProj(0, 1), core.timing(makeShiftProj(0, 1))).filter(e => e.s === 5 && e.f === 2 && !e.fx.body && !e.fx.wire);
  const evThumbToThumb = core.performanceNotes(makeShiftProj(0, 0), core.timing(makeShiftProj(0, 0))).filter(e => e.s === 5 && e.f === 2 && !e.fx.body && !e.fx.wire);
  const evUnknownToUnknown = core.performanceNotes(makeShiftProj(undefined, undefined), core.timing(makeShiftProj(undefined, undefined))).filter(e => e.s === 5 && e.f === 2 && !e.fx.body && !e.fx.wire);
  assert.strictEqual(evThumbToIndex[0].shift, undefined, 'Switching finger 0 -> 1 must suppress same-string shift squeak');
  assert.ok(evThumbToThumb[0].shift, 'Sliding same thumb finger 0 -> 0 across 4 frets must keep shift squeak');
  assert.ok(evUnknownToUnknown[0].shift, 'Unknown finger -> unknown finger must preserve existing shift heuristic');

  // (c) Grip-shift suppression across 2 strings in hybrid/six mode: (0,0) -> (1,2) suppresses grip drag while (0,0) -> (0,0) keeps it
  const makeGripProj = (fB0, fB1) => make1Bar((proj, b) => {
    proj.bpm = 120;
    proj.firstString = 'hybrid';
    proj.resonate = true;
    b.cols[0] = {
      mode: 'pick', v: 80,
      f: [null, null, null, null, 2, 2],
      fx: { 4: { len: 480, finger: 0 }, 5: { len: 480, finger: 0 } },
    };
    b.cols[480] = {
      mode: 'pick', v: 80,
      f: [null, null, null, null, 4, 4],
      fx: { 4: { len: 480, finger: fB0 }, 5: { len: 480, finger: fB1 } },
    };
  });
  const evGripDiff = core.performanceNotes(makeGripProj(1, 2), core.timing(makeGripProj(1, 2))).filter(e => e.s === 5 && e.f === 2 && !e.fx.body && !e.fx.wire);
  const evGripSame = core.performanceNotes(makeGripProj(0, 0), core.timing(makeGripProj(0, 0))).filter(e => e.s === 5 && e.f === 2 && !e.fx.body && !e.fx.wire);
  assert.strictEqual(evGripDiff[0].shift, undefined, 'Grip move switching away from thumb=0 must suppress grip drag');
  assert.strictEqual(evGripSame[0].shift?.grip, true, 'Grip move keeping thumb=0 must preserve grip drag');

  // (d) Right-hand TA still produces thumb-slap audio events even with LH finger=0, while LH finger=0 alone does not
  const pTa = make1Bar((proj, b) => {
    b.cols[0] = { mode: 'pick', thumb: true, v: 86, f: [0, null, null, null, 2, 0], fx: { 4: { len: 480, finger: 0 }, 5: { len: 480, dead: true, finger: 0 } } };
  });
  const taPerf = core.performanceNotes(pTa, core.timing(pTa));
  assert(taPerf.some(e => e.fx?.thumb), 'Right-hand TA fx.thumb must remain unaffected by LH finger=0');
  const pLhOnly = make1Bar((proj, b) => {
    b.cols[0] = { mode: 'pick', v: 86, f: [0, null, null, null, null, 2], fx: { 5: { len: 480, finger: 0 } } };
  });
  const lhOnlyPerf = core.performanceNotes(pLhOnly, core.timing(pLhOnly));
  assert(!lhOnlyPerf.some(e => e.fx?.thumb), 'LH finger=0 alone must never emit right-hand TA fx.thumb');
});

// ---------------------------------------------------------------------------
// 9c. Complex Bend Curve Fitting (3/4/5/6-pt, Bend+Release, Slide+Bend)
// ---------------------------------------------------------------------------
console.log('\n[9c] Complex bend curve fitting (3/4/5/6-pt, release, slide+bend)');

test('3-pt & 4-pt standard/delayed bends preserve pitch and timing without false downgrade warnings', () => {
  const p = make1Bar((proj, b) => {
    // 3-pt bend & hold: reaches +200c at 0.5, holds to 1.0
    b.cols[0] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, bend: [[0, 0], [0.5, 200], [1, 200]] } } };
    // 3-pt bend & release: peaks +150c at 0.4, releases to 0 at 1.0
    b.cols[960] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, bend: [[0, 0], [0.4, 150], [1, 0]] } } };
    // 4-pt bend-hold-release plateau
    b.cols[1920] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, bend: [[0, 0], [0.25, 200], [0.75, 200], [1, 0]] } } };
    // 4-pt delayed bend-and-hold (start 0.25 -> peak 0.55 -> hold 1.0)
    b.cols[2880] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, bend: [[0, 0], [0.25, 0], [0.55, 200], [1, 200]] } } };
    // Bar 2: 4-pt delayed pre-bend-release + 6-pt lossless flat-lead/plateau/flat-tail
    const b1 = proj.bars[1];
    b1.cols[0] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 1920, bend: [[0, 200], [0.25, 200], [0.75, 0], [1, 0]] } } };
    b1.cols[1920] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 1920, bend: [[0, 0], [0.15, 0], [0.3, 200], [0.6, 200], [0.85, 0], [1, 0]] } } };
  }, { bars: 2 });

  const warns = core.inspectGpExportWarnings(p);
  assert(!warns.items.some(w => w.code === 'COMPLEX_BEND_SIMPLIFIED'), 'Losslessly expressible bends must not emit COMPLEX_BEND_SIMPLIFIED');

  const res = roundTrip(p, 3);
  const rb0 = res.proj.bars[0];
  const rb1 = res.proj.bars[1];

  assert.deepStrictEqual(rb0.cols[0].fx[0].bend, [[0, 0], [0.5, 200]], '3-pt bend-hold preserves 0.5 arrival timing');
  assert.deepStrictEqual(rb0.cols[960].fx[0].bend, [[0, 0], [0.4, 150], [1, 0]], '3-pt bend-release round-trips cleanly to 3 pts');
  assert.deepStrictEqual(rb0.cols[1920].fx[0].bend, [[0, 0], [0.25, 200], [0.75, 200], [1, 0]], '4-pt bend-hold-release preserves exact plateau');
  assert.deepStrictEqual(rb0.cols[2880].fx[0].bend, [[0.25, 0], [0.55, 200]], '4-pt delayed bend-hold preserves both delay and hold timing');
  assert.deepStrictEqual(rb1.cols[0].fx[0].bend, [[0, 200], [0.25, 200], [0.75, 0]], '4-pt delayed pre-bend-release preserves pre-bend anchor and release timing');
  assert.deepStrictEqual(rb1.cols[1920].fx[0].bend, [[0.15, 0], [0.3, 200], [0.6, 200], [0.85, 0]], '6-pt flat-lead/plateau/tail fits losslessly to 4 GPIF pts');
  assert.deepStrictEqual(res.projects[0].bars, res.projects[2].bars, 'All fitted bends must stabilize RT1 === RT3');
});

test('5-pt, 6-pt, and unequal-middle 4-pt complex bends survive GP round-trip with downgrade warning and leave source untouched', () => {
  const b4Unequal = [[0, 0], [0.25, 100], [0.75, 200], [1, 200]];
  const b5Release = [[0, 0], [0.25, 50], [0.5, 200], [0.75, 100], [1, 0]];
  // Real-world 6-pt microtonal bend-release & late exponential bend shapes (e.g. bars 82, 86, 122)
  const b6ReleaseA = [[0, 0], [0.17, 28], [0.31, 86], [0.54, 40], [0.86, 20], [1, 0]];
  const b6ReleaseB = [[0, 0], [0.17, 28], [0.31, 77], [0.54, 40], [0.86, 20], [1, 0]];
  const b6LateRise = [[0, 0], [0.57, 0], [0.72, 19], [0.85, 57], [0.94, 132], [1, 185]];

  const p = make1Bar((proj, b0) => {
    b0.cols[0] = { mode: 'pick', v: 82, f: [5, null, null, null, null, null], fx: { 0: { len: 1920, bend: JSON.parse(JSON.stringify(b4Unequal)) } } };
    b0.cols[1920] = { mode: 'pick', v: 82, f: [5, null, null, null, null, null], fx: { 0: { len: 1920, bend: JSON.parse(JSON.stringify(b5Release)) } } };
    proj.bars[1].cols[0] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 5], fx: { 5: { len: 480, bend: JSON.parse(JSON.stringify(b6ReleaseA)) } } };
    proj.bars[1].cols[960] = { mode: 'pick', v: 82, f: [null, null, null, null, null, 5], fx: { 5: { len: 480, bend: JSON.parse(JSON.stringify(b6ReleaseB)) } } };
    proj.bars[2].cols[1920] = { mode: 'pick', v: 84, f: [null, null, null, null, null, 10], fx: { 5: { len: 1920, bend: JSON.parse(JSON.stringify(b6LateRise)) } } };
  }, { bars: 3 });

  const { bytes, warnings } = core.exportGP(p);
  const bw = warnings.items.find(w => w.code === 'COMPLEX_BEND_SIMPLIFIED');
  assert(bw, 'Complex >4-pt and unequal-middle bends must emit COMPLEX_BEND_SIMPLIFIED warning');
  assert.strictEqual(bw.severity, 'warn');
  assert.strictEqual(bw.count, 5);
  assert.deepStrictEqual([...bw.bars], [1, 2, 3]);

  // Original project data must remain 100% unmutated!
  assert.deepStrictEqual(p.bars[0].cols[0].fx[0].bend, b4Unequal);
  assert.deepStrictEqual(p.bars[0].cols[1920].fx[0].bend, b5Release);
  assert.deepStrictEqual(p.bars[1].cols[0].fx[5].bend, b6ReleaseA);
  assert.deepStrictEqual(p.bars[1].cols[960].fx[5].bend, b6ReleaseB);
  assert.deepStrictEqual(p.bars[2].cols[1920].fx[5].bend, b6LateRise);

  const sc = a.importer.ScoreLoader.loadScoreFromBytes(bytes, new a.Settings());
  const rt1 = core.fromGPProject(sc, { name: 'complex-bends-rt1' });
  const rt3 = roundTrip(rt1, 2).proj;

  // Verify every single bend survived GP binary export & stays RT1 === RT3
  const r4 = rt3.bars[0].cols[0].fx[0].bend;
  const r5 = rt3.bars[0].cols[1920].fx[0].bend;
  const r6a = rt3.bars[1].cols[0].fx[5].bend;
  const r6b = rt3.bars[1].cols[960].fx[5].bend;
  const r6c = rt3.bars[2].cols[1920].fx[5].bend;

  assert(Array.isArray(r4) && r4.length >= 2 && r4[0][1] === 0 && r4.at(-1)[1] === 200, '4-pt unequal-middle bend preserves 0 -> 200');
  assert(Array.isArray(r5) && r5.length >= 3 && r5[0][1] === 0 && Math.max(...r5.map(pt => pt[1])) === 200 && r5.at(-1)[1] === 0, '5-pt bend-release preserves 0 -> 200 -> 0');
  assert(Math.abs(r5[1][0] - 0.5) <= 0.05, '5-pt bend-release preserves ~0.5 peak timing');

  for (const [label, curve] of [['6pt release A', r6a], ['6pt release B', r6b]]) {
    assert(Array.isArray(curve) && curve.length >= 3, `${label} must not vanish on GP export`);
    assert.strictEqual(curve[0][1], 0, `${label} starts at 0`);
    assert.strictEqual(Math.max(...curve.map(pt => pt[1])), 100, `${label} preserves closest quarter-tone peak (+100c)`);
    assert.strictEqual(curve.at(-1)[1], 0, `${label} returns to 0`);
    assert(Math.abs(curve[1][0] - 0.31) <= 0.04, `${label} preserves peak timing near 0.31 (got ${curve[1][0]})`);
    assert(curve.at(-1)[0] >= 0.75, `${label} preserves gradual release timing`);
  }

  assert(Array.isArray(r6c) && r6c.length === 2, '6-pt late exponential bend must fit to 2-pt delayed GPIF bend');
  assert.strictEqual(r6c[0][1], 0);
  assert.strictEqual(r6c[1][1], 200, '6-pt late rise preserves ~185 -> 200c target pitch');
  assert(r6c[0][0] >= 0.55 && r6c[0][0] <= 0.80, `6-pt late rise preserves delayed onset (got ${r6c[0][0]})`);
  assert.strictEqual(r6c[1][0], 1);
  assert.deepStrictEqual(rt1.bars, rt3.bars, 'Fitted complex bends must be 100% idempotent across repeated GP RTs');
});

test('legato slide into complex 5/6-pt bend round-trips through GP and preserves single-attack tailBends', () => {
  const p = make1Bar((proj, b) => {
    proj.bpm = 120;
    proj.resonate = false;
    // Beat 0 (0.00..0.50s): fret 5 legato slide +2 -> fret 7
    b.cols[0] = { mode: 'pick', v: 86, f: [5, null, null, null, null, null], fx: { 0: { len: 960, slide: 2, slideLegato: true } } };
    // Beat 1 (0.50..1.50s): fret 7 with 6-pt bend-and-release
    b.cols[960] = {
      mode: 'pick',
      v: 86,
      f: [7, null, null, null, null, null],
      fx: { 0: { len: 1920, glideIn: true, bend: [[0, 0], [0.2, 0], [0.4, 110], [0.55, 200], [0.8, 120], [1, 0]] } },
    };
    // Beat 3 (1.50..2.00s): explicit rest beat bounding beat 1 to exact 1920 ticks (1.00s)
    b.cols[2880] = { mode: 'pick', v: 80, f: [null, null, null, null, null, null], fx: {} };
    b.stops = [2880];
  });

  const res = roundTrip(p, 3);
  const rb = res.proj.bars[0];
  assert.strictEqual(rb.cols[0].fx[0].slide, 2);
  assert.strictEqual(rb.cols[0].fx[0].slideLegato, true);
  assert.strictEqual(rb.cols[960].fx[0].glideIn, true);
  assert(Array.isArray(rb.cols[960].fx[0].bend) && rb.cols[960].fx[0].bend.length >= 3, 'Destination 6-pt bend must survive GP round-trip');
  assert.strictEqual(Math.max(...rb.cols[960].fx[0].bend.map(pt => pt[1])), 200);
  assert.strictEqual(rb.cols[960].fx[0].bend.at(-1)[1], 0);

  // Verify performanceNotes merges legato slide + fitted destination bend into ONE voice event
  const perf = core.performanceNotes(res.proj, core.timing(res.proj)).filter(e => e.s === 0 && !e.fx.body && !e.fx.wire && !e.fx.hand);
  assert.strictEqual(perf.length, 1, 'GP round-tripped legato slide + bend must produce 1 single-attack event');
  assert.strictEqual(perf[0].f, 5);
  assert.strictEqual(perf[0].lastFret, 7);
  assert.strictEqual(perf[0].path?.length, 1);
  if (perf[0].tailBends) {
    assert.strictEqual(perf[0].tailBends.length, 1, 'collectSlides must preserve round-tripped destination bend in tailBends');
    assert(Math.abs(perf[0].tailBends[0].start - 0.5) < 0.02, 'tailBend must start at landing time (~0.50s)');
    assert(Math.abs(perf[0].tailBends[0].dur - 1.0) < 0.02, `tailBend must keep destination duration (~1.00s), got ${perf[0].tailBends[0].dur}`);
    assert.strictEqual(Math.max(...perf[0].tailBends[0].points.map(pt => pt[1])), 200);
  }
});

// ---------------------------------------------------------------------------
// 9d. Anacrusis (pickup measure) & per-string note duration fidelity
// ---------------------------------------------------------------------------
console.log('\n[9d] Anacrusis bar length & per-string note duration fidelity');

test('4/4 Bar 1 anacrusis (1440 ticks) preserves bar length, 0-tick Bar 2 onset, mid-pickup tempo, cross-bar tie & 3x idempotency', () => {
  const p = createBlankScore({ bars: 3, bpm: 120 });
  p.title = 'Anacrusis Fidelity';
  // Bar 1: 4/4 pickup measure of 1440 ticks (3 eighth notes) with mid-bar tempo change and cross-bar bass tie
  p.bars[0].len = 1440;
  p.bars[0].tempo = [[480, 100]];
  p.bars[0].cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { 0: { len: 480 } } };
  p.bars[0].cols[480] = { mode: 'pick', v: 80, f: [2, null, null, null, null, null], fx: { 0: { len: 480 } } };
  p.bars[0].cols[960] = { mode: 'pick', v: 80, f: [3, null, null, null, null, 0], fx: { 0: { len: 480 }, 5: { len: 1440 } } };
  // Bar 2: full 4/4 (3840 ticks), bass from Bar 1@960 finishes at Bar 2@960
  p.bars[1].cols[0] = { mode: 'pick', v: 80, f: [5, 1, null, null, null, null], fx: { 0: { len: 1920 }, 1: { len: 480 } } };
  p.bars[1].cols[1920] = { mode: 'pick', v: 80, f: [7, null, null, null, null, 3], fx: { 0: { len: 1920 }, 5: { len: 1920 } } };
  // Bar 3: full 4/4 (3840 ticks)
  p.bars[2].cols[0] = { mode: 'pick', v: 80, f: [5, null, null, null, null, 0], fx: { 0: { len: 3840 }, 5: { len: 3840 } } };
  core.syncActiveTrack(p);

  // Add secondary guitar & percussion tracks that are silent in Bar 1 (must not inflate anacrusis bar)
  core.addTrack(p, 'guitar', { name: 'Companion Guitar', select: false });
  p.tracks[1].bars[1].cols[0] = { mode: 'pick', v: 76, f: [0, null, null, null, null, null], fx: { 0: { len: 3840 } } };
  core.addTrack(p, 'percussion', { name: 'Body Percussion', select: false });
  p.tracks[2].bars[1].hits = [[0, 85, 'pm', 2, 0]];
  core.syncActiveTrack(p);
  core.validate(p);

  const origTm = core.timing(p);
  const res = roundTrip(p, 3);
  const [rt1, rt2, rt3] = res.projects;
  const rt1Tm = core.timing(rt1);
  const rt3Tm = core.timing(rt3);

  assert.strictEqual(res.scores[0].masterBars[0].isAnacrusis, true, 'Bar 1 must serialize as GP7 Anacrusis');
  assert.strictEqual(res.scores[0].masterBars[1].isAnacrusis, false, 'Full Bar 2 must not be marked anacrusis');
  assert.strictEqual(res.scores[0].masterBars[2].isAnacrusis, false, 'Full Bar 3 must not be marked anacrusis');

  assert.deepStrictEqual(rt3.bars.map(b => b.len), [1440, 3840, 3840], 'Anacrusis and full bar lengths must match');
  assert.strictEqual(rt1Tm.bars[1].tick, 1440, 'Bar 2 must start at exact tick 1440 (0 tick drift)');
  assert.strictEqual(rt3Tm.bars[1].tick, 1440);
  assert(Math.abs(rt1Tm.bars[1].time - origTm.bars[1].time) < 1e-6, `Bar 2 start time drifted: orig=${origTm.bars[1].time}, rt1=${rt1Tm.bars[1].time}`);
  assert(Math.abs(rt3Tm.bars[2].time - origTm.bars[2].time) < 1e-6, `Bar 3 start time drifted: orig=${origTm.bars[2].time}, rt3=${rt3Tm.bars[2].time}`);
  assert.deepStrictEqual(rt3.bars[0].tempo, [[0, 120], [480, 100]], 'Mid-anacrusis tempo must stay at tick 480');

  // Cross-bar tie from anacrusis Bar 1 into Bar 2 and Bar 2 mixed chord durations
  assert.strictEqual(rt3.bars[0].cols[960].fx[0].len, 480);
  assert.strictEqual(rt3.bars[0].cols[960].fx[5].len, 1440, 'Cross-bar tie from anacrusis must preserve 1440 ticks');
  assert.strictEqual(rt3.bars[1].cols[0].fx[0].len, 1920);
  assert.strictEqual(rt3.bars[1].cols[0].fx[1].len, 480);

  // Legacy single-track fromGP() must also preserve Bar 1 len and Bar 2 timing
  const single = core.fromGP(res.scores[0], res.scores[0].tracks[0].staves[0], 'anacrusis-single', false);
  assert.deepStrictEqual(single.bars.map(b => b.len), [1440, 3840, 3840]);
  assert(Math.abs(core.timing(single).bars[1].time - origTm.bars[1].time) < 1e-6);

  // 3x idempotency across all tracks
  const snap = proj => JSON.parse(JSON.stringify(proj.tracks));
  assert.deepStrictEqual(snap(rt1), snap(rt2), 'Anacrusis RT1 === RT2');
  assert.deepStrictEqual(snap(rt2), snap(rt3), 'Anacrusis RT2 === RT3');

  // Also verify non-4/4 pickups (3/4 quarter pickup, 6/8 eighth pickup) and full-bar non-anacrusis
  for (const [n, d, pickupLen, fullLen] of [[3, 4, 960, 2880], [6, 8, 480, 2880]]) {
    const pm = createBlankScore({ bars: 2, bpm: 100, timeSig: [n, d] });
    pm.bars[0].n = n; pm.bars[0].d = d; pm.bars[0].len = pickupLen;
    pm.bars[1].n = n; pm.bars[1].d = d; pm.bars[1].len = fullLen;
    pm.bars[0].cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { 0: { len: pickupLen } } };
    pm.bars[1].cols[0] = { mode: 'pick', v: 80, f: [2, null, null, null, null, 0], fx: { 0: { len: fullLen }, 5: { len: fullLen } } };
    core.syncActiveTrack(pm);
    core.validate(pm);
    const rtm = roundTrip(pm, 3);
    assert.strictEqual(rtm.scores[0].masterBars[0].isAnacrusis, true);
    assert.strictEqual(rtm.scores[0].masterBars[1].isAnacrusis, false);
    assert.deepStrictEqual(rtm.proj.bars.map(b => b.len), [pickupLen, fullLen]);
    assert.strictEqual(core.timing(rtm.proj).bars[1].tick, pickupLen);
    assert.deepStrictEqual(rtm.projects[0].bars, rtm.projects[2].bars);
  }
});

test('per-string note durations preserve mixed finite/ringing chords, multi-voice GP rests, cross-bar sustains & post-anacrusis chords', () => {
  // Part A: 2-voice GP7 import where Voice 0 has rests while Voice 1 bass sustains (and vice versa)
  {
    const m = a.model;
    const sc = new m.Score();
    sc.title = 'Two Voice Rests Over Sustain';
    for (let i = 0; i < 2; i++) {
      const mb = new m.MasterBar();
      if (i === 0) {
        const auto = new m.Automation();
        auto.type = m.AutomationType.Tempo;
        auto.value = 100;
        mb.tempoAutomations.push(auto);
      }
      sc.addMasterBar(mb);
    }
    const tr = new m.Track();
    tr.name = 'Steel Guitar';
    tr.ensureStaveCount(1);
    tr.staves[0].stringTuning.tunings = [64, 59, 55, 50, 45, 40];
    const mkBeat = (dur, notes) => {
      const bt = new m.Beat();
      bt.duration = dur;
      bt.isEmpty = false;
      for (const [s, f] of notes) {
        const n = new m.Note();
        n.string = 6 - s;
        n.fret = f;
        bt.addNote(n);
      }
      return bt;
    };

    // Bar 1: V0 = 8th, rest 8th, 8th, rest 8th, half; V1 = half bass (0..1920), half bass (1920..3840)
    const b0 = new m.Bar();
    const v00 = new m.Voice();
    v00.addBeat(mkBeat(m.Duration.Eighth, [[0, 3]]));
    v00.addBeat(mkBeat(m.Duration.Eighth, []));
    v00.addBeat(mkBeat(m.Duration.Eighth, [[0, 5]]));
    v00.addBeat(mkBeat(m.Duration.Eighth, []));
    v00.addBeat(mkBeat(m.Duration.Half, [[0, 7]]));
    const v01 = new m.Voice();
    v01.addBeat(mkBeat(m.Duration.Half, [[5, 0]]));
    v01.addBeat(mkBeat(m.Duration.Half, [[5, 3]]));
    b0.addVoice(v00);
    b0.addVoice(v01);
    tr.staves[0].addBar(b0);

    // Bar 2: V0 = half (0..1920), half (1920..3840); V1 = 8th rest, 8th note (480..960), quarter rest, half note
    const b1 = new m.Bar();
    const v10 = new m.Voice();
    v10.addBeat(mkBeat(m.Duration.Half, [[0, 7]]));
    v10.addBeat(mkBeat(m.Duration.Half, [[0, 5]]));
    const v11 = new m.Voice();
    v11.addBeat(mkBeat(m.Duration.Eighth, []));
    v11.addBeat(mkBeat(m.Duration.Eighth, [[5, 0]]));
    v11.addBeat(mkBeat(m.Duration.Quarter, []));
    v11.addBeat(mkBeat(m.Duration.Half, [[5, 3]]));
    b1.addVoice(v10);
    b1.addVoice(v11);
    tr.staves[0].addBar(b1);

    sc.addTrack(tr);
    sc.finish(new a.Settings());
    const rawBytes = new a.exporter.Gp7Exporter().export(sc, new a.Settings());
    const p0 = core.fromGPProject(a.importer.ScoreLoader.loadScoreFromBytes(rawBytes, new a.Settings()), { name: 'two-voice' });

    assert.strictEqual(p0.bars[0].stops, undefined, 'Voice 0 rests covered by sustaining Voice 1 bass must not emit instrument-wide stops');
    const res = roundTrip(p0, 3);
    const rt3 = res.proj;
    assert.strictEqual(rt3.bars[0].cols[0].fx[0].len, 480);
    assert.strictEqual(rt3.bars[0].cols[0].fx[5].len, 1920, 'Voice 1 half-note bass must survive Voice 0 rests');
    assert.strictEqual(rt3.bars[0].cols[960].fx[0].len, 480);
    assert.strictEqual(rt3.bars[0].cols[1920].fx[0].len, 1920);
    assert.strictEqual(rt3.bars[0].cols[1920].fx[5].len, 1920);
    assert.strictEqual(rt3.bars[1].cols[0].fx[0].len, 1920);
    assert.strictEqual(rt3.bars[1].cols[480].fx[5].len, 480, 'Voice 1 8th note inside Voice 0 half note must not stretch to 1440');
    assert.strictEqual(rt3.bars[1].cols[1920].fx[0].len, 1920);
    assert.strictEqual(rt3.bars[1].cols[1920].fx[5].len, 1920);
    assert.deepStrictEqual(res.projects[0].bars, res.projects[2].bars, 'Two-voice duration RT1 === RT3');
  }

  // Part B: Sustained bass under moving melody + triplets, staccato/short + ringing notes, gap sustain, and multi-bar cross-bar sustain after anacrusis
  {
    const p = createBlankScore({ bars: 4, bpm: 108 });
    p.title = 'Mixed Per-String Durations';
    // Bar 1: 4/4 dotted-quarter anacrusis (1440 ticks)
    p.bars[0].len = 1440;
    p.bars[0].cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { 0: { len: 1440 } } };

    // Bar 2: sustained bass (1920) under staccato 8th + rest + triplets, followed by Let Ring bass + finite melody
    p.bars[1].cols[0] = {
      mode: 'pick', v: 82,
      f: [3, null, null, null, null, 0],
      fx: { 0: { len: 480, short: true }, 5: { len: 1920 } },
    };
    p.bars[1].cols[960] = { mode: 'pick', v: 82, f: [5, null, null, null, null, null], fx: { 0: { len: 320 } } };
    p.bars[1].cols[1280] = { mode: 'pick', v: 82, f: [7, null, null, null, null, null], fx: { 0: { len: 320 } } };
    p.bars[1].cols[1600] = { mode: 'pick', v: 82, f: [8, null, null, null, null, null], fx: { 0: { len: 320 } } };
    p.bars[1].cols[1920] = {
      mode: 'pick', v: 82,
      f: [5, null, null, null, null, 3],
      fx: { 0: { len: 480 }, 5: { len: 0, writtenRing: true } },
    };
    p.bars[1].cols[2880] = {
      mode: 'pick', v: 82,
      f: [3, null, null, null, null, 2],
      fx: { 0: { len: 960 }, 5: { len: 6720 } }, // 960 (bar 2 tail) + 3840 (all of bar 3) + 1920 (half of bar 4) = 6720!
    };

    // Bar 3: empty guitar bar while Bar 2@2880 bass rings all the way through
    // Bar 4: melody at 0 (len 3840) while incoming bass from Bar 2 ends cleanly at tick 1920; plus rhythm gap sustain at Bar 4?
    p.bars[3].cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, null], fx: { 0: { len: 3840 } } };
    core.syncActiveTrack(p);
    core.validate(p);

    const origTm = core.timing(p);
    const res = roundTrip(p, 3);
    const rt3 = res.proj;
    const rt3Tm = core.timing(rt3);

    assert.deepStrictEqual(rt3.bars.map(b => b.len), [1440, 3840, 3840, 3840]);
    assert(Math.abs(rt3Tm.bars[1].time - origTm.bars[1].time) < 1e-6);

    assert.strictEqual(rt3.bars[1].cols[0].fx[0].len, 480);
    assert.strictEqual(rt3.bars[1].cols[0].fx[0].short, true);
    assert.strictEqual(rt3.bars[1].cols[0].fx[5].len, 1920);
    assert.strictEqual(rt3.bars[1].cols[960].fx[0].len, 320);
    assert.strictEqual(rt3.bars[1].cols[1280].fx[0].len, 320);
    assert.strictEqual(rt3.bars[1].cols[1600].fx[0].len, 320);
    assert.strictEqual(rt3.bars[1].cols[1920].fx[0].len, 480, 'Short finite note alongside Let Ring bass must stay 480 ticks');
    assert.strictEqual(rt3.bars[1].cols[1920].fx[5].len, 0);
    assert.strictEqual(rt3.bars[1].cols[1920].fx[5].writtenRing, true);
    assert.strictEqual(rt3.bars[1].cols[2880].fx[0].len, 960);
    assert.strictEqual(rt3.bars[1].cols[2880].fx[5].len, 6720, 'Multi-bar cross-bar sustain ending mid-bar 4 must keep exact 6720 ticks');
    assert.strictEqual(rt3.bars[3].cols[0].fx[0].len, 3840);
    assert.deepStrictEqual(res.projects[0].bars, res.projects[2].bars, 'Mixed duration RT1 === RT3');
  }

  // Part C: Bass sustaining into an explicit rhythm gap (ending mid-gap at tick 720)
  {
    const p = make1Bar((proj, b) => {
      b.rhythm = [
        { x: 0, len: 480, den: 8, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 960, len: 960, den: 4, dots: 0, tuplet: 0, rest: false, tie: false },
        { x: 1920, len: 1920, den: 2, dots: 0, tuplet: 0, rest: false, tie: false },
      ];
      b.cols[0] = { mode: 'pick', v: 80, f: [0, null, null, null, null, 0], fx: { 0: { len: 480 }, 5: { len: 720 } } };
      b.cols[960] = { mode: 'pick', v: 80, f: [2, null, null, null, null, null], fx: { 0: { len: 960 } } };
      b.cols[1920] = { mode: 'pick', v: 80, f: [3, null, null, null, null, 3], fx: { 0: { len: 1920 }, 5: { len: 1920 } } };
    });
    const res = roundTrip(p, 3);
    assert.strictEqual(res.proj.bars[0].cols[0].fx[0].len, 480);
    assert.strictEqual(res.proj.bars[0].cols[0].fx[5].len, 720, 'Bass ending mid-gap at 720 must preserve exact 720 ticks');
    assert.strictEqual(res.proj.bars[0].cols[960].fx[0].len, 960);
    assert.deepStrictEqual(res.projects[0].bars, res.projects[2].bars);
  }
});

test('per-string fx.rightTap coexists with plain pluck, L.H. tap, tapH, and ringing tie across 3x GP round-trips', () => {
  const p = make1Bar((proj, b) => {
    // Beat 0: ringing bass on S5 f3 (len 1920)
    b.cols[0] = {
      mode: 'pick',
      v: 82,
      f: [null, null, null, null, 3, null],
      fx: { 4: { len: 1920 } },
    };
    // Beat 960: mixed two-hand beat (S6 f5 plain + S4 f7 L.H. tap + S2 f12 tapH + S1 f17 fx.rightTap)
    b.cols[960] = {
      mode: 'pick',
      v: 84,
      f: [17, 12, null, 7, null, 5],
      fx: {
        0: { len: 960, rightTap: true },
        1: { len: 960, tapH: true, harmonicType: 1, pitch: 59 + 12 },
        3: { len: 960, link: 'tap', legato: true },
        5: { len: 960 },
      },
    };
    // Beat 1920: whole-column R.H.T. (backward compatibility -> emits plain R.H.T.)
    b.cols[1920] = {
      mode: 'pick',
      rightTap: true,
      v: 84,
      f: [12, 12, null, null, null, null],
      fx: { 0: { len: 1920 }, 1: { len: 1920 } },
    };
  });

  const res = roundTrip(p, 3);
  const [rt1, rt2, rt3] = res.projects;
  const btTexts1 = getBeatTexts(res.scores[0], 0, 0);
  const btTexts3 = getBeatTexts(res.scores[2], 0, 0);
  assert.deepStrictEqual(btTexts1, btTexts3, 'GP beat texts must stabilize across 3 round-trips');
  assert(btTexts1.some(([tx, t]) => tx === 960 && /R\.H\.T\.1\b/.test(t)), `Partial R.H.T. beat must emit R.H.T.1, got: ${JSON.stringify(btTexts1)}`);
  assert(btTexts1.some(([tx, t]) => tx === 1920 && t === 'R.H.T.'), `Whole-column R.H.T. beat must emit plain R.H.T., got: ${JSON.stringify(btTexts1)}`);

  for (const [lbl, rp] of [['RT1', rt1], ['RT2', rt2], ['RT3', rt3]]) {
    const cMix = rp.bars[0].cols[960];
    assert.strictEqual(cMix.rightTap, undefined, `${lbl} mixed beat must not promote to c.rightTap`);
    assert.strictEqual(core.isStringRightTap(cMix, 0), true, `${lbl} S1 must remain rightTap`);
    assert.strictEqual(core.isStringRightTap(cMix, 1), false, `${lbl} S2 tapH must not become rightTap`);
    assert.strictEqual(core.isStringRightTap(cMix, 3), false, `${lbl} S4 L.H. tap must not become rightTap`);
    assert.strictEqual(core.isStringRightTap(cMix, 5), false, `${lbl} S6 plain bass must not become rightTap`);
    assert.strictEqual(core.isStringTapH(cMix, 1), true, `${lbl} S2 must remain tapH`);
    assert.strictEqual(core.isStringTapH(cMix, 5), false, `${lbl} S6 must not become tapH`);
    assert.strictEqual(cMix.fx[3].link, 'tap', `${lbl} S4 must remain L.H. tap`);
    assert.strictEqual(cMix.fx[5].link, undefined, `${lbl} S6 must remain plain pluck`);

    const cWhole = rp.bars[0].cols[1920];
    assert.strictEqual(cWhole.rightTap, true, `${lbl} whole-column R.H.T. must preserve legacy c.rightTap=true`);
    assert.strictEqual(core.isWholeColumnRightTap(cWhole), true);
  }
  assert.deepStrictEqual(rt1.bars, rt2.bars, 'RT1 === RT2');
  assert.deepStrictEqual(rt2.bars, rt3.bars, 'RT2 === RT3');
});

test('per-string right-hand fingering (fx.rhFinger 0..4: p/i/m/a/c) round-trips losslessly alongside left-hand finger across 3 GP RTs', () => {
  const p = make1Bar((proj, b) => {
    // Beat 0: all 5 RH fingers (p=0, i=1, m=2, a=3, c=4) + unset string 4, combined with LH fingers
    b.cols[0] = {
      mode: 'pick',
      v: 82,
      f: [3, 1, 0, 2, 3, 0],
      fx: {
        5: { len: 960, rhFinger: 0 },
        4: { len: 960, finger: 3 }, // rhFinger intentionally omitted
        3: { len: 960, finger: 2, rhFinger: 1 },
        2: { len: 960, rhFinger: 2 },
        1: { len: 960, finger: 1, rhFinger: 3 },
        0: { len: 960, finger: 4, rhFinger: 4 },
      },
    };
    b.cols[960] = {
      mode: 'pick',
      v: 80,
      f: [null, 3, null, null, null, null],
      fx: {
        1: { len: 960, finger: 0, rhFinger: 0 }, // thumb over treble (LH T + RH p)
      },
    };
  });

  const res = roundTrip(p, 3);
  const scNotes0 = res.score.tracks[0].staves[0].bars[0].voices[0].beats[0].notes;
  const rhByStr0 = new Map(scNotes0.map(n => [6 - n.string, n.rightHandFinger]));
  assert.strictEqual(rhByStr0.get(5), a.model.Fingers.Thumb);
  assert.strictEqual(rhByStr0.get(4), a.model.Fingers.Unknown);
  assert.strictEqual(rhByStr0.get(3), a.model.Fingers.IndexFinger);
  assert.strictEqual(rhByStr0.get(2), a.model.Fingers.MiddleFinger);
  assert.strictEqual(rhByStr0.get(1), a.model.Fingers.AnnularFinger);
  assert.strictEqual(rhByStr0.get(0), a.model.Fingers.LittleFinger);

  for (const rp of res.projects) {
    const c0 = rp.bars[0].cols[0];
    const c1 = rp.bars[0].cols[960];
    assert.strictEqual(c0.fx[5].rhFinger, 0);
    assert.strictEqual(c0.fx[4].rhFinger, undefined);
    assert.strictEqual(c0.fx[4].finger, 3);
    assert.strictEqual(c0.fx[3].rhFinger, 1);
    assert.strictEqual(c0.fx[3].finger, 2);
    assert.strictEqual(c0.fx[2].rhFinger, 2);
    assert.strictEqual(c0.fx[1].rhFinger, 3);
    assert.strictEqual(c0.fx[1].finger, 1);
    assert.strictEqual(c0.fx[0].rhFinger, 4);
    assert.strictEqual(c0.fx[0].finger, 4);
    assert.strictEqual(c1.fx[1].finger, 0);
    assert.strictEqual(c1.fx[1].rhFinger, 0);
  }

  // Verify Fingers.NoOrDead (-1) stays undefined on import
  const scMut = a.importer.ScoreLoader.loadScoreFromBytes(res.bytes, new a.Settings());
  scMut.tracks[0].staves[0].bars[0].voices[0].beats[0].notes.find(n => 6 - n.string === 4).rightHandFinger = a.model.Fingers.NoOrDead;
  const qNoOrDead = core.fromGPProject(scMut, { name: 'rh-no-or-dead' });
  assert.strictEqual(qNoOrDead.bars[0].cols[0].fx[4].rhFinger, undefined);
});

test('per-string Sul Tasto (fx.zone="tasto") round-trips losslessly alongside Sul Ponticello across 3 GP RTs', () => {
  const p = make1Bar((proj, b) => {
    b.cols[0] = {
      mode: 'pick',
      v: 82,
      f: [5, 3, null, null, null, 0],
      fx: {
        0: { len: 960, zone: 'tasto' },
        1: { len: 960, zone: 'bridge' },
        5: { len: 960 },
      },
    };
    b.cols[960] = {
      mode: 'pick',
      v: 80,
      f: [7, null, null, null, null, null],
      fx: { 0: { len: 960, zone: 'tasto', vib: true } },
    };
  });
  const res = roundTrip(p, 3);
  for (const rp of res.projects) {
    assert.strictEqual(rp.bars[0].cols[0].fx[0].zone, 'tasto');
    assert.strictEqual(rp.bars[0].cols[0].fx[1].zone, 'bridge');
    assert.strictEqual(rp.bars[0].cols[0].fx[5].zone, undefined);
    assert.strictEqual(rp.bars[0].cols[960].fx[0].zone, 'tasto');
    assert.strictEqual(rp.bars[0].cols[960].fx[0].vib, true);
  }
});

// ---------------------------------------------------------------------------
// 10. Optional external 3rd-party GP fixture sanity check (opt-in via env var)
// ---------------------------------------------------------------------------
if (process.env.GENMU_GP_FIXTURE) {
  console.log('\n[10] External 3rd-party GP fixture sanity check');
  test('external 3rd-party .gp fixture imports cleanly and stabilizes after GP round-trip', () => {
    const absPath = path.resolve(process.env.GENMU_GP_FIXTURE);
    assert(fs.existsSync(absPath), `Fixture not found: ${absPath}`);
    const buf = fs.readFileSync(absPath);
    const sc = a.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), new a.Settings());
    const p0 = core.fromGPProject(sc, { name: path.basename(absPath, path.extname(absPath)) });
    assert(p0.bars.length > 0);

    const res = roundTrip(p0, 2);
    const [rt1, rt2] = res.projects;
    const count = proj => ({
      bars: proj.bars.length,
      cols: proj.tracks.reduce((s, t) => s + t.bars.reduce((x, b) => x + Object.keys(b.cols || {}).length, 0), 0),
      amCols: proj.tracks.reduce((s, t) => s + t.bars.reduce((x, b) => x + Object.values(b.cols || {}).filter(c => c.am).length, 0), 0),
      hits: proj.tracks.reduce((s, t) => s + t.bars.reduce((x, b) => x + (b.hits?.length || 0), 0), 0),
      annos: proj.tracks.reduce((s, t) => s + t.bars.reduce((x, b) => x + Object.keys(b.annotations || {}).length, 0), 0),
      perf: collectAudioStats(proj).perfCount,
      arr: collectAudioStats(proj).arrCount,
    });
    const s1 = count(rt1);
    const s2 = count(rt2);
    assert.deepStrictEqual(s1, s2, 'External GP fixture must be 100% idempotent RT1 === RT2');
  });
}

console.log(`\n=== GP Round-Trip Suite Summary: ${passed} passed, ${failed} failed ===`);
if (failed > 0) process.exit(1);
