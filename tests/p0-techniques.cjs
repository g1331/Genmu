'use strict';
const assert = require('node:assert/strict');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');
const { loadGenmuCore, createBlankScore } = require('../packages/ai/runtime.js');
const { patchBars, readBars, getScoreOverview } = require('../packages/ai/score-patch.js');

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
  for (let lag = minLag; lag <= maxLag; lag++) {
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n - lag; i += 2) {
      const a = mono[i0 + i];
      const b = mono[i0 + i + lag];
      num += a * b;
      da += a * a;
      db += b * b;
    }
    const c = num / Math.sqrt(da * db + 1e-16);
    if (c > bestCorr) {
      bestCorr = c;
      bestLag = lag;
    }
  }
  return sr / bestLag;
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

(async () => {
  const core = loadGenmuCore();
  const alphaTab = core.alphaTab;

  // =========================================================================
  // PART 1: Node Core — Validation, AI Patch, 3x GP Binary RT, MusicXML RT
  // =========================================================================
  console.log('[1/4] AI patchBars / readBars & validate() for all P0 techniques');
  {
    let p = createBlankScore({ title: 'P0 AI Suite', bars: 2, bpm: 100 });
    const ops = [
      // Bar 1: beat 0 chord with arpeggioDown, beat 960 note with bend + wideVib + heavyAccent
      { op: 'set_beat', bar: 1, tick: 0, len: 960, notes: [{ s: 5, f: 0 }, { s: 4, f: 2 }, { s: 3, f: 2 }, { s: 2, f: 0 }, { s: 1, f: 0 }, { s: 0, f: 0 }] },
      { op: 'set_technique', bar: 1, tick: 0, technique: 'arpeggioDown' },
      { op: 'set_note', bar: 1, tick: 960, s: 1, f: 7, len: 960 },
      { op: 'set_technique', bar: 1, tick: 960, s: 1, technique: 'bend', value: [[0, 0], [0.4, 200], [1, 200]] },
      { op: 'set_technique', bar: 1, tick: 960, s: 1, technique: 'wideVib' },
      { op: 'set_technique', bar: 1, tick: 960, s: 1, technique: 'heavyAccent' },
      { op: 'set_note', bar: 1, tick: 1920, s: 0, f: 5, len: 960 },
      { op: 'set_technique', bar: 1, tick: 1920, s: 0, technique: 'grace', value: { fret: 3, kind: 'slide', durTicks: 120 } },
      { op: 'set_technique', bar: 1, tick: 1920, s: 0, technique: 'staccato' },
      { op: 'set_note', bar: 1, tick: 2880, s: 2, f: 4, len: 960 },
      { op: 'set_technique', bar: 1, tick: 2880, s: 2, technique: 'ghost' },
      { op: 'set_technique', bar: 1, tick: 2880, s: 2, technique: 'lht' },
      // Bar 2: AM↑ + modifiers, R.H.T., neckVib on open string, catchBrush, clearTop, arpeggioUp
      { op: 'set_beat', bar: 2, tick: 0, len: 960, notes: [{ s: 4, f: 0 }, { s: 2, f: 2 }, { s: 1, f: 1 }] },
      { op: 'set_technique', bar: 2, tick: 0, technique: 'amUp', value: { glance: true, nearBridge: true, muteHigh: true } },
      { op: 'set_note', bar: 2, tick: 960, s: 0, f: 12, len: 960 },
      { op: 'set_technique', bar: 2, tick: 960, technique: 'rht' },
      { op: 'set_note', bar: 2, tick: 1920, s: 0, f: 0, len: 960 },
      { op: 'set_technique', bar: 2, tick: 1920, s: 0, technique: 'neckVib' },
      { op: 'set_beat', bar: 2, tick: 2880, len: 960, notes: [{ s: 5, f: 3 }, { s: 2, f: 0 }, { s: 1, f: 0 }, { s: 0, f: 3 }] },
      { op: 'set_technique', bar: 2, tick: 2880, technique: 'arpeggioUp' },
      { op: 'set_technique', bar: 2, tick: 2880, technique: 'catchBrush' },
      { op: 'set_technique', bar: 2, tick: 2880, technique: 'clearTop' },
    ];
    const res = patchBars(p, ops);
    assert.equal(res.ok, true, `patchBars failed: ${JSON.stringify(res.errors)}`);
    p = core.validate(res.project);

    const ov = getScoreOverview(p);
    assert(ov.barsSummary[0].techniques.includes('arpeggioDown'));
    assert(ov.barsSummary[0].techniques.includes('bend'));
    assert(ov.barsSummary[0].techniques.includes('wideVib'));
    assert(ov.barsSummary[0].techniques.includes('heavyAccent'));
    assert(ov.barsSummary[0].techniques.includes('grace'));
    assert(ov.barsSummary[0].techniques.includes('staccato'));
    assert(ov.barsSummary[0].techniques.includes('ghost'));
    assert(ov.barsSummary[0].techniques.includes('lht'));
    assert(ov.barsSummary[1].techniques.includes('amUp'));
    assert(ov.barsSummary[1].techniques.includes('rht'));
    assert(ov.barsSummary[1].techniques.includes('neckVib'));
    assert(ov.barsSummary[1].techniques.includes('arpeggioUp'));
    assert(ov.barsSummary[1].techniques.includes('catchBrush'));
    assert(ov.barsSummary[1].techniques.includes('clearTop'));

    const rb = readBars(p, { fromBar: 1, toBar: 2 });
    const b1Grace = rb.bars[0].beats.find(b => b.tick === 1920).notes[0].fx.grace;
    assert.deepEqual(b1Grace, { fret: 3, kind: 'slide', durTicks: 120 });
    const b2Am = rb.bars[1].beats.find(b => b.tick === 0).notes[0].fx;
    assert.equal(b2Am.am, true);
    assert.equal(b2Am.glance, true);
    assert.equal(b2Am.nearBridge, true);
    assert.equal(b2Am.muteHigh, true);
    console.log('  PASS  AI patchBars/readBars/validate round-trip all 15 P0 techniques');

    // 3x consecutive GP binary round-trip
    console.log('[2/4] 3x GP binary round-trip & MusicXML 4.0 export/import for P0 techniques');
    let curProj = p;
    for (let cycle = 1; cycle <= 3; cycle++) {
      const bytes = core.exportGPBytes(curProj);
      const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings());
      curProj = core.validate(core.fromGPProject(score, { name: `p0-rt${cycle}` }));
    }
    const b1 = curProj.bars[0], b2 = curProj.bars[1];
    assert.equal(b1.cols[0]?.arpeggio, 'down', 'arpeggioDown must survive 3x GP RT');
    assert.equal(b1.cols[960]?.fx?.[1]?.wideVib, true, 'wideVib must survive 3x GP RT');
    assert(b1.cols[960]?.fx?.[1]?.accent >= 20, 'heavyAccent must survive 3x GP RT');
    assert(Array.isArray(b1.cols[960]?.fx?.[1]?.bend) && b1.cols[960].fx[1].bend.length >= 2, 'bend must survive 3x GP RT');
    assert.equal(b1.cols[1920]?.fx?.[0]?.grace?.fret, 3, 'grace fret must survive 3x GP RT');
    assert.equal(b1.cols[1920]?.fx?.[0]?.grace?.kind, 'slide', 'grace slide kind must survive 3x GP RT');
    assert.equal(b1.cols[1920]?.fx?.[0]?.short, true, 'staccato must survive 3x GP RT');
    assert(b1.cols[2880]?.fx?.[2]?.accent < -5, 'ghost note must survive 3x GP RT');
    assert.equal(b1.cols[2880]?.fx?.[2]?.link, 'tap', 'L.H. tap must survive 3x GP RT');
    assert.equal(b2.cols[0]?.am, true, 'AM must survive 3x GP RT');
    assert.equal(b2.cols[0]?.mode, 'up', 'AM↑ mode must survive 3x GP RT');
    assert.equal(b2.cols[0]?.glance, true, 'AM glance must survive 3x GP RT');
    assert.equal(b2.cols[0]?.nearBridge, true, 'AM nearBridge must survive 3x GP RT');
    assert.equal(b2.cols[0]?.muteHigh, true, 'AM muteHigh must survive 3x GP RT');
    assert.equal(b2.cols[960]?.rightTap, true, 'R.H.T. must survive 3x GP RT');
    assert.equal(b2.cols[1920]?.neckVib, true, 'neckVib must survive 3x GP RT');
    assert.equal(b2.cols[2880]?.arpeggio, 'up', 'arpeggioUp must survive 3x GP RT');
    assert.equal(b2.cols[2880]?.catchBrush, true, 'catchBrush must survive 3x GP RT');
    assert.equal(b2.cols[2880]?.clearTop, true, 'clearTop must survive 3x GP RT');
    // Verify no annotation accumulation after 3 RTs
    assert(!b2.annotations?.[0], `Canonical AM markers must not leak into user annotations (got ${JSON.stringify(b2.annotations?.[0])})`);

    // MusicXML export + alphaTab re-import
    const xml = core.exportMusicXML(p);
    assert(xml.includes('<strong-accent/>'), 'MusicXML must emit <strong-accent/>');
    assert(xml.includes('<staccato/>'), 'MusicXML must emit <staccato/>');
    assert(xml.includes('<notehead parentheses="yes">normal</notehead>'), 'MusicXML must emit ghost parentheses');
    assert(xml.includes('<arpeggiate direction="down"/>'), 'MusicXML must emit arpeggiate down');
    assert(xml.includes('<arpeggiate direction="up"/>'), 'MusicXML must emit arpeggiate up');
    assert(xml.includes('<grace slash="yes"/>'), 'MusicXML must emit slashed grace note');
    const xmlScore = alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(xml, 'utf8'), new alphaTab.Settings());
    const fromXml = core.validate(core.fromGPProject(xmlScore, { name: 'p0-xml' }));
    assert.equal(fromXml.bars.length, 2, 'MusicXML re-import bar count must match');
    assert.equal(fromXml.bars[0].cols[1920]?.fx?.[0]?.grace?.fret, 3, 'MusicXML grace note must re-import cleanly');
    console.log('  PASS  3x GP binary RT + MusicXML 4.0 export/import verified');

    // =========================================================================
    // PART 1B: Adversarial Regression Suite (all Codex P1 + P2 edge cases)
    // =========================================================================
    console.log('[2b/4] Adversarial edge cases (MusicXML chord+grace, GP displayDuration, scroll-capo grace, fast ordering, conflict/AI validation)');

    // R1 (P1-1): MusicXML chord with grace on 2nd string & on multiple strings preserves ALL main notes + graces
    {
      const pm = createBlankScore({ title: 'XML Chord Grace', bars: 1, bpm: 100 });
      pm.bars[0].cols[0] = {
        mode: 'pick', v: 80, f: [5, 6, null, null, null, null],
        fx: { 0: { len: 960 }, 1: { len: 960, grace: { fret: 3, kind: 'hp', durTicks: 120 } } },
      };
      pm.bars[0].cols[960] = {
        mode: 'pick', v: 80, f: [7, 8, null, null, null, null],
        fx: {
          0: { len: 960, grace: { fret: 5, kind: 'hp', durTicks: 120 } },
          1: { len: 960, grace: { fret: 6, kind: 'slide', durTicks: 120 } },
        },
      };
      const xml2 = core.exportMusicXML(pm);
      const sc2 = alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(xml2, 'utf8'), new alphaTab.Settings());
      const rt = core.validate(core.fromGPProject(sc2, { name: 'xml-cg' }));
      assert.equal(rt.bars[0].cols[0]?.f?.[0], 5, 'Chord tone s0=5 must survive MusicXML RT');
      assert.equal(rt.bars[0].cols[0]?.f?.[1], 6, 'Chord tone s1=6 must NOT be swallowed by preceding grace');
      assert.equal(rt.bars[0].cols[0]?.fx?.[0]?.len, 960, 'Chord tone duration must remain 960');
      assert.equal(rt.bars[0].cols[0]?.fx?.[1]?.grace?.fret, 3, '2nd-string grace must survive');
      assert.equal(rt.bars[0].cols[960]?.f?.[0], 7);
      assert.equal(rt.bars[0].cols[960]?.f?.[1], 8);
      assert.equal(rt.bars[0].cols[960]?.fx?.[0]?.grace?.fret, 5);
      assert.equal(rt.bars[0].cols[960]?.fx?.[1]?.grace?.fret, 6);
    }

    // R2 (P1-2): GP BeforeBeat grace after 60/120/480/960 ticks & bar boundary preserves exact written durations & zero stray rests
    {
      const pr = createBlankScore({ title: 'GP BeforeBeat Rhythm', bars: 2, bpm: 100 });
      pr.bars[0].cols[0] = { mode: 'pick', v: 80, f: [1, null, null, null, null, null], fx: { 0: { len: 960 } } };
      pr.bars[0].cols[960] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 480, grace: { fret: 3, kind: 'hp', durTicks: 120 } } } };
      pr.bars[0].cols[1440] = { mode: 'pick', v: 80, f: [7, null, null, null, null, null], fx: { 0: { len: 120 } } };
      pr.bars[0].cols[1560] = { mode: 'pick', v: 80, f: [9, null, null, null, null, null], fx: { 0: { len: 2280, grace: { fret: 8, kind: 'hp', durTicks: 120 } } } };
      pr.bars[1].cols[0] = { mode: 'pick', v: 80, f: [12, null, null, null, null, null], fx: { 0: { len: 960, grace: { fret: 10, kind: 'slide', durTicks: 120 } } } };
      let cur = pr;
      for (let c = 0; c < 3; c++) {
        const bytes = core.exportGPBytes(cur);
        cur = core.validate(core.fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings()), { name: `r2-${c}` }));
      }
      assert.equal(cur.bars[0].cols[0]?.fx?.[0]?.len, 960, 'Preceding 960-tick note must NOT shrink to 840');
      assert.equal(cur.bars[0].cols[1440]?.fx?.[0]?.len, 120, 'Preceding 120-tick note must NOT shrink to 1');
      assert.equal(cur.bars[0].cols[1560]?.fx?.[0]?.len, 2280, 'Bar-end note before next-bar grace must keep exact written length');
      assert(!cur.bars[0].rhythm.some(r => r.rest && r.x < 1560), 'No stray rests may be inserted before BeforeBeat graces');
      assert.equal(cur.bars[1].cols[0]?.fx?.[0]?.grace?.fret, 10, 'Next-bar tick-0 grace must survive');
    }

    // R3 (P1-3): Scroll-capo continuation track with bar-start grace (tick=0) & mid-bar grace (tick=960)
    {
      const sc = new alphaTab.model.Score();
      for (let i = 0; i < 2; i++) {
        const mb = new alphaTab.model.MasterBar();
        mb.timeSignatureNumerator = 4; mb.timeSignatureDenominator = 4;
        sc.addMasterBar(mb);
      }
      const mkTrack = (capo, barIdx, startRest, withGrace) => {
        const tr = new alphaTab.model.Track(); tr.ensureStaveCount(1);
        tr.staves[0].stringTuning.tunings = [64, 59, 55, 50, 45, 40];
        tr.staves[0].capo = capo;
        for (let i = 0; i < 2; i++) {
          const bar = new alphaTab.model.Bar(); const v = new alphaTab.model.Voice();
          if (i !== barIdx) {
            const rb = new alphaTab.model.Beat(); rb.duration = alphaTab.model.Duration.Whole; rb.isEmpty = false; v.addBeat(rb);
          } else {
            if (startRest) {
              const rb = new alphaTab.model.Beat(); rb.duration = alphaTab.model.Duration.Quarter; rb.isEmpty = false; v.addBeat(rb);
            }
            if (withGrace) {
              const gb = new alphaTab.model.Beat(); gb.duration = alphaTab.model.Duration.Sixteenth; gb.graceType = alphaTab.model.GraceType.BeforeBeat; gb.isEmpty = false;
              const gn = new alphaTab.model.Note(); gn.string = 6; gn.fret = 3; gn.isHammerPullOrigin = true; gb.addNote(gn); v.addBeat(gb);
            }
            const nb = new alphaTab.model.Beat(); nb.duration = alphaTab.model.Duration.Quarter; nb.isEmpty = false;
            const nn = new alphaTab.model.Note(); nn.string = 6; nn.fret = 5; nb.addNote(nn); v.addBeat(nb);
          }
          bar.addVoice(v); tr.staves[0].addBar(bar);
        }
        return tr;
      };
      // Bar-start grace continuation (capo 3 at bar 2 tick 0)
      sc.addTrack(mkTrack(0, 0, false, false));
      sc.addTrack(mkTrack(3, 1, false, true));
      sc.finish(new alphaTab.Settings());
      const rtA = core.validate(core.fromGPProject(sc, { name: 'capo-start-grace' }));
      assert.equal(rtA.bars[1].capo, 3, 'Bar-start grace continuation must set b.capo=3 cleanly');
      assert.equal(rtA.bars[1].cols[0]?.fx?.[0]?.grace?.fret, 3);

      // Mid-bar grace continuation (capo 3 at bar 2 tick 960)
      const scB = new alphaTab.model.Score();
      for (let i = 0; i < 2; i++) {
        const mb = new alphaTab.model.MasterBar();
        mb.timeSignatureNumerator = 4; mb.timeSignatureDenominator = 4;
        scB.addMasterBar(mb);
      }
      scB.addTrack(mkTrack(0, 0, false, false));
      scB.addTrack(mkTrack(3, 1, true, true));
      scB.finish(new alphaTab.Settings());
      const rtB = core.validate(core.fromGPProject(scB, { name: 'capo-mid-grace' }));
      assert.deepEqual(JSON.parse(JSON.stringify(rtB.bars[1].capoChanges)), [[960, 3]], 'Mid-bar grace continuation must place capoChanges at written tick 960');
    }

    // R4 (P1-4): Fast grace (240 BPM, tick 0 -> 60) & imported GP arpeggio (180 BPM, tick 0 -> 240) keep all 3 attacks in strict score order
    {
      const pf = mkBase('FastGrace', { bars: 1, bpm: 240 });
      pf.bars[0].cols[0] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 60, grace: { fret: 3, kind: 'hp', durTicks: 120 } } } };
      pf.bars[0].cols[60] = { mode: 'pick', v: 80, f: [7, null, null, null, null, null], fx: { 0: { len: 480 } } };
      const evF = core.performanceNotesAll(pf, core.timing(pf)).filter(e => e.s === 0);
      assert.equal(evF.length, 3, `Fast 240 BPM grace must keep all 3 events (grace+main+next), got ${evF.length}`);
      assert.deepEqual(Array.from(evF, e => e.f), [3, 5, 7], 'Fast grace fret order must be [3, 5, 7]');
      assert.equal(evF[0].fx.graceNote, true, 'First event must be marked graceNote');
      assert(evF[0].at < evF[1].at && evF[1].at < evF[2].at, `Strict monotonic attack order required: ${evF.map(e => e.at)}`);

      const pa = mkBase('FastArp', { bars: 1, bpm: 180 });
      pa.bars[0].cols[0] = { mode: 'down', arpeggio: 'down', spread: 0.098, v: 80, f: [0, 0, 0, 2, 2, 0] };
      pa.bars[0].cols[240] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 480 } } };
      const evA = core.performanceNotesAll(pa, core.timing(pa)).filter(e => e.s === 0);
      assert(evA.length === 2 && evA[0].at < evA[1].at, `Imported arpeggio string 0 (${evA[0]?.at}) must finish before next onset (${evA[1]?.at})`);
    }

    // R5 (P1-5): Competing incoming slide + grace stays consistent across playback, GP, MusicXML & AI patch
    {
      const pc = createBlankScore({ title: 'SlideGrace', bars: 1, bpm: 100 });
      pc.bars[0].cols[0] = { mode: 'pick', v: 80, f: [1, null, null, null, null, null], fx: { 0: { len: 960, slide: 4, slideLegato: true } } };
      pc.bars[0].cols[960] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, glideIn: true, grace: { fret: 3, kind: 'slide', durTicks: 120 } } } };
      const gpRt = core.validate(core.fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(pc), new alphaTab.Settings()), { name: 'sg' }));
      assert.equal(gpRt.bars[0].cols[0]?.fx?.[0]?.slide, 4, 'Competing grace must NOT hijack incoming slide delta from +4 to +2');

      // Applying grace via patchBars drops competing incoming slide cleanly
      const patched = patchBars(pc, [{ op: 'set_technique', bar: 1, tick: 960, s: 0, technique: 'grace', value: { fret: 3, kind: 'slide', durTicks: 120 } }]);
      assert.equal(patched.ok, true);
      assert.equal(patched.project.bars[0].cols[0].fx[0].slide, undefined, 'Setting grace via patchBars must drop competing incoming slide');
      assert.equal(patched.project.bars[0].cols[960].fx[0].grace.fret, 3);
    }

    // R6 (P2-1, P2-2, P2-7, P2-8): OnBeat placement, consecutive graces, dead grace safety, tailWideVib after grace slide, polyphonic MusicXML arpeggio
    {
      // Consecutive OnBeat graces & dead grace skip
      const sc = new alphaTab.model.Score();
      const mb = new alphaTab.model.MasterBar(); mb.timeSignatureNumerator = 4; mb.timeSignatureDenominator = 4; sc.addMasterBar(mb);
      const tr = new alphaTab.model.Track(); tr.ensureStaveCount(1); tr.staves[0].stringTuning.tunings = [64, 59, 55, 50, 45, 40];
      const bar = new alphaTab.model.Bar(); const v = new alphaTab.model.Voice();
      const b0 = new alphaTab.model.Beat(); b0.duration = alphaTab.model.Duration.Quarter; b0.isEmpty = false;
      const n0 = new alphaTab.model.Note(); n0.string = 6; n0.fret = 1; b0.addNote(n0); v.addBeat(b0);
      const ga = new alphaTab.model.Beat(); ga.duration = alphaTab.model.Duration.Sixteenth; ga.graceType = alphaTab.model.GraceType.OnBeat; ga.isEmpty = false;
      const na = new alphaTab.model.Note(); na.string = 6; na.fret = 2; ga.addNote(na); v.addBeat(ga);
      const gb = new alphaTab.model.Beat(); gb.duration = alphaTab.model.Duration.Sixteenth; gb.graceType = alphaTab.model.GraceType.OnBeat; gb.isEmpty = false;
      const nb = new alphaTab.model.Note(); nb.string = 6; nb.fret = 3; gb.addNote(nb); v.addBeat(gb);
      const b1 = new alphaTab.model.Beat(); b1.duration = alphaTab.model.Duration.Quarter; b1.isEmpty = false;
      const n1 = new alphaTab.model.Note(); n1.string = 6; n1.fret = 5; b1.addNote(n1); v.addBeat(b1);
      // Dead grace before fret 7
      const gd = new alphaTab.model.Beat(); gd.duration = alphaTab.model.Duration.Sixteenth; gd.graceType = alphaTab.model.GraceType.BeforeBeat; gd.isEmpty = false;
      const nd = new alphaTab.model.Note(); nd.string = 6; nd.fret = 0; nd.isDead = true; gd.addNote(nd); v.addBeat(gd);
      const b2 = new alphaTab.model.Beat(); b2.duration = alphaTab.model.Duration.Quarter; b2.isEmpty = false;
      const n2 = new alphaTab.model.Note(); n2.string = 6; n2.fret = 7; b2.addNote(n2); v.addBeat(b2);
      bar.addVoice(v); tr.staves[0].addBar(bar); sc.addTrack(tr); sc.finish(new alphaTab.Settings());
      const rt = core.validate(core.fromGPProject(sc, { name: 'onbeat-dead' }));
      assert.equal(rt.bars[0].cols[960]?.f?.[0], 5, 'Consecutive OnBeat graces must resolve main note at written tick 960');
      assert.equal(rt.bars[0].cols[960]?.fx?.[0]?.len, 960, 'Consecutive OnBeat graces must preserve written duration 960');
      assert.equal(rt.bars[0].cols[960]?.fx?.[0]?.grace?.placement, 'onBeat', 'OnBeat placement must be preserved');
      assert.equal(rt.bars[0].cols[1920]?.fx?.[0]?.grace, undefined, 'Legacy dead grace must NOT become a pitched open-string grace');

      // Wide-only vibrato after grace slide (P2-7)
      const pw = mkBase('GraceSlideWideVib', { bars: 1, bpm: 80 });
      pw.bars[0].cols[0] = { mode: 'pick', v: 85, f: [5, null, null, null, null, null], fx: { 0: { len: 1920, wideVib: true, grace: { fret: 3, kind: 'slide', durTicks: 120 } } } };
      const arrW = core.arrangeAll(pw, core.timing(pw), 0).filter(e => e.s === 0);
      assert.equal(arrW.length, 1, 'Grace slide must merge into single voice');
      assert.equal(arrW[0].tailWideVib, true, 'collectSlides must preserve tailWideVib on merged voice');

      // Polyphonic MusicXML arpeggio across split voices (P2-8)
      const pp = createBlankScore({ title: 'PolyArp', bars: 1, bpm: 100 });
      pp.bars[0].cols[0] = { mode: 'pick', arpeggio: 'up', v: 80, f: [5, 7, null, null, null, null], fx: { 0: { len: 480 }, 1: { len: 960 } } };
      pp.bars[0].cols[480] = { mode: 'pick', v: 80, f: [8, null, null, null, null, null], fx: { 0: { len: 480 } } };
      const xmlP = core.exportMusicXML(pp);
      assert(xmlP.includes('<arpeggiate direction="up"/>'), 'Polyphonic split-voice arpeggio must still emit <arpeggiate direction="up"/>');
    }

    // R7 (P2-3, P2-4, P2-5, P2-6, P2-10): AI direction sync, strict validation, no TypeError on malformed inputs
    {
      const p7 = createBlankScore({ title: 'AI Strict', bars: 1, bpm: 100 });
      p7.bars[0].cols[0] = { mode: 'pick', v: 80, f: [5, 7, null, null, null, null], fx: { 0: { len: 960 }, 1: { len: 960 } } };
      // arpeggioDown then amUp must clear arpeggio so playback uses up
      const sw = patchBars(p7, [
        { op: 'set_technique', bar: 1, tick: 0, technique: 'arpeggioDown' },
        { op: 'set_technique', bar: 1, tick: 0, technique: 'amUp' },
      ]);
      assert.equal(sw.ok, true);
      assert.equal(sw.project.bars[0].cols[0].arpeggio, undefined, 'Enabling amUp must clear conflicting arpeggioDown');

      // Disabling wideVib clears vib; disabling accent preserves ghost; single-note arpeggio rejected
      const pSingle = createBlankScore({ title: 'SingleArp', bars: 1, bpm: 100 });
      pSingle.bars[0].cols[0] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960 } } };
      assert.equal(patchBars(pSingle, [{ op: 'set_technique', bar: 1, tick: 0, technique: 'arpeggioUp' }]).ok, false, 'Single-note arpeggio must be rejected');

      const pDis = patchBars(p7, [
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'wideVib' },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'wideVib', enabled: false },
        { op: 'set_technique', bar: 1, tick: 0, s: 1, technique: 'ghost' },
        { op: 'set_technique', bar: 1, tick: 0, s: 1, technique: 'accent', enabled: false },
      ]);
      assert.equal(pDis.ok, true);
      assert.equal(pDis.project.bars[0].cols[0].fx[0].vib, undefined, 'Disabling wideVib must clear vib');
      assert(pDis.project.bars[0].cols[0].fx[1].accent < -5, 'Disabling accent must preserve ghost note');

      // Malformed values (including unknown keys & 3-element bend points) must fail cleanly without throwing
      const badOps = [
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'bend', value: [] },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'bend', value: [[1, 0], [0, 100]] },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'bend', value: [[0, 0, 99], [1, 100]] },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'bend', value: [[{ toString: 1 }, 0], [1, 100]] },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'grace', value: { fret: 3, kind: 'typo', durTicks: -1 } },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'grace', value: { fret: 3, bogus: true } },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'grace', value: { fret: { toString: 1 } } },
        { op: 'set_technique', bar: 1, tick: 0, technique: 'amUp', value: { glance: 'false' } },
        { op: 'set_technique', bar: 1, tick: 0, technique: 'amUp', value: { glanc: true } },
      ];
      for (const badOp of badOps) {
        const br = patchBars(p7, [badOp]);
        assert.equal(br.ok, false, `Malformed op must fail cleanly: ${JSON.stringify(badOp)}`);
      }

      // Ras -> arpeggioUp clears '小轮扫2' annotation so GP RT never resurrects roll (R2 P2-1)
      const pRasArp = patchBars(p7, [
        { op: 'set_technique', bar: 1, tick: 0, technique: 'ras', value: 2 },
        { op: 'set_technique', bar: 1, tick: 0, technique: 'arpeggioUp' },
      ]);
      assert.equal(pRasArp.ok, true);
      assert.equal(pRasArp.project.bars[0].cols[0].roll, undefined);
      assert(!pRasArp.project.bars[0].annotations?.[0], 'Switching ras -> arpeggioUp must strip 小轮扫 annotation');
      const rtRasArp = core.validate(core.fromGPProject(alphaTab.importer.ScoreLoader.loadScoreFromBytes(core.exportGPBytes(pRasArp.project), new alphaTab.Settings()), { name: 'ras-arp' }));
      assert.equal(rtRasArp.bars[0].cols[0].roll, undefined, 'GP RT must not resurrect cleared roll');

      // Degraded single-active-note arpeggio (1 pitched + 1 dead) stays inactive across perf (including exact onset time!), overview, readBars, XML & GP (R3 P2-1)
      const pDeg = mkBase('DegradedArp', { bars: 1, bpm: 100 });
      pDeg.bars[0].cols[0] = { mode: 'up', arpeggio: 'up', spread: 0.098, brushTicks: 200, v: 80, f: [5, 7, null, null, null, null], fx: { 0: { len: 960, dead: true }, 1: { len: 960 } } };
      const degEvs = core.performanceNotesAll(pDeg, core.timing(pDeg)).filter(e => e.s < 6);
      assert(degEvs.every(e => !e.sweep), 'Degraded 1-pitched-note arpeggio must not emit sweep');
      assert(degEvs.every(e => Math.abs(e.at) < 1e-6), `Degraded arpeggio must NOT delay surviving note by inherited spread/brushTicks (got ${degEvs.map(e => e.at)})`);
      assert(!getScoreOverview(pDeg).barsSummary[0].techniques.includes('arpeggioUp'), 'Overview must not report degraded arpeggio');
      assert.equal(readBars(pDeg, { fromBar: 1, toBar: 1 }).bars[0].beats[0].notes[1].fx.arpeggio, undefined, 'readBars must not report degraded arpeggio');
      assert(!core.exportMusicXML(pDeg).includes('<arpeggiate'), 'MusicXML must not emit arpeggiate on degraded arpeggio');

      // Rasgueado + grace preserves grace -> main onset separation AND emits no duplicate fan passes (R3 P2-2)
      const pRasPlain = mkBase('RasPlain', { bars: 1, bpm: 120 });
      pRasPlain.bars[0].cols[0] = { mode: 'down', roll: 2, v: 84, f: [5, 7, null, null, null, null], fx: { 0: { len: 960 }, 1: { len: 960 } } };
      const pRasGrace = mkBase('RasGrace', { bars: 1, bpm: 120 });
      pRasGrace.bars[0].cols[0] = { mode: 'down', roll: 2, v: 84, f: [5, 7, null, null, null, null], fx: { 0: { len: 960, grace: { fret: 3, kind: 'hp', durTicks: 120 } }, 1: { len: 960 } } };
      const rpAll = core.performanceNotesAll(pRasPlain, core.timing(pRasPlain)).filter(e => e.s < 6);
      const rgAll = core.performanceNotesAll(pRasGrace, core.timing(pRasGrace)).filter(e => e.s < 6);
      assert.equal(rgAll.filter(e => e.s === 0).length, rpAll.filter(e => e.s === 0).length + 1, 'Ras + grace must add exactly 1 grace event on string 0 with zero duplicate fan passes');
      assert.equal(rgAll.filter(e => e.s === 1).length, rpAll.filter(e => e.s === 1).length, 'Ras + grace must not duplicate fan passes on other strings');
      const rgEvs = rgAll.filter(e => e.s === 0 && !e.fx?.graze);
      assert.equal(rgEvs.length, 2, 'Ras + grace must emit grace + main on string 0');
      assert.equal(rgEvs[0].fx.graceNote, true);
      assert(rgEvs[1].at - rgEvs[0].at >= 0.005, `Ras + grace must preserve onset separation (got ${(rgEvs[1].at - rgEvs[0].at) * 1000} ms)`);

      // Explicit numeric shift AND slide both clear competing landing grace (R3 P2-4)
      for (const slideTech of ['shift', 'slide']) {
        const pNumSlide = createBlankScore({ title: `Num_${slideTech}_Grace`, bars: 1, bpm: 100 });
        pNumSlide.bars[0].cols[0] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960 } } };
        pNumSlide.bars[0].cols[960] = { mode: 'pick', v: 80, f: [7, null, null, null, null, null], fx: { 0: { len: 960, grace: { fret: 6, kind: 'hp', durTicks: 80 } } } };
        const nsRes = patchBars(pNumSlide, [{ op: 'set_technique', bar: 1, tick: 0, s: 0, technique: slideTech, value: 2 }]);
        assert.equal(nsRes.ok, true);
        assert.equal(nsRes.project.bars[0].cols[960].fx[0].grace, undefined, `Explicit numeric ${slideTech} must clear competing landing grace`);
      }

      // AI vibrato / wideVib / neckVib transitions stay strictly consistent with web editor (R3 P2-5 + R4 P2-1)
      const pAiVib1 = patchBars(p7, [
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'vibrato', value: 'neck' },
      ]);
      assert.equal(pAiVib1.ok, true);
      assert.equal(pAiVib1.project.bars[0].cols[0].fx[0].vib, undefined, 'vibrato(value=neck) must NOT set finger fx.vib=true');
      assert.equal(pAiVib1.project.bars[0].cols[0].neckVib, true);
      const pAiVib2 = patchBars(pAiVib1.project, [
        { op: 'set_technique', bar: 1, tick: 0, s: 1, technique: 'wideVib' },
      ]);
      assert.equal(pAiVib2.ok, true);
      assert.equal(pAiVib2.project.bars[0].cols[0].neckVib, undefined, 'wideVib must clear c.neckVib');
      assert.equal(pAiVib2.project.bars[0].cols[0].fx[0].neckVib, undefined, 'wideVib must clear per-string neckVib');
      assert.equal(pAiVib2.project.bars[0].cols[0].fx[0].vib, undefined, 'switching vibrato(neck) -> wideVib on s1 must not leave residual finger vib on s0');
      assert.equal(pAiVib2.project.bars[0].cols[0].fx[1].wideVib, true);
      const pAiVib3 = patchBars(pAiVib2.project, [
        { op: 'set_technique', bar: 1, tick: 0, s: 1, technique: 'vibrato' },
      ]);
      assert.equal(pAiVib3.ok, true);
      assert.equal(pAiVib3.project.bars[0].cols[0].fx[1].vib, true);
      assert.equal(pAiVib3.project.bars[0].cols[0].fx[1].wideVib, undefined, 'generic vibrato must clear stale wideVib');
      const pAiVib4 = patchBars(pAiVib3.project, [
        { op: 'set_technique', bar: 1, tick: 0, s: 1, technique: 'neckVib' },
      ]);
      assert.equal(pAiVib4.ok, true);
      assert.equal(pAiVib4.project.bars[0].cols[0].fx[1].vib, undefined, 'dedicated neckVib must clear finger vib');
      assert.equal(pAiVib4.project.bars[0].cols[0].fx[1].neckVib, true);

      // Custom grace durTicks != 120 (including 119) emits GRACE_TIMING_NORMALIZED ONLY when grace actually exports (R3 + R4 P2-2)
      const pGwarn = createBlankScore({ title: 'GraceWarn', bars: 1, bpm: 100 });
      pGwarn.bars[0].cols[0] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, grace: { fret: 3, kind: 'hp', durTicks: 119 } } } };
      assert(core.inspectGpExportWarnings(pGwarn).items.some(w => w.code === 'GRACE_TIMING_NORMALIZED'), 'Custom grace durTicks!=120 (even 119) must emit GRACE_TIMING_NORMALIZED warning');

      const pGsuppSlide = createBlankScore({ title: 'GraceSuppSlide', bars: 1, bpm: 100 });
      pGsuppSlide.bars[0].cols[0] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, slide: 2 } } };
      pGsuppSlide.bars[0].cols[960] = { mode: 'pick', v: 80, f: [7, null, null, null, null, null], fx: { 0: { len: 960, grace: { fret: 6, kind: 'hp', durTicks: 119 } } } };
      pGsuppSlide.bars[0].cols['0960'] = { mode: 'pick', v: 80, f: [7, null, null, null, null, null], fx: { 0: { len: 960, grace: { fret: 6, kind: 'hp', durTicks: 119 } } } };
      assert(!core.inspectGpExportWarnings(pGsuppSlide).items.some(w => w.code === 'GRACE_TIMING_NORMALIZED'), 'Grace suppressed by incoming shift slide (even with duplicate non-canonical key) must NOT emit GRACE_TIMING_NORMALIZED warning');

      const pGsuppLocal = createBlankScore({ title: 'GraceSuppLocal', bars: 1, bpm: 100 });
      pGsuppLocal.bars[0].cols[0] = { mode: 'pick', v: 80, f: [5, 7, 9, null, null, null], fx: {
        0: { len: 960, dead: true, grace: { fret: 3, kind: 'hp', durTicks: 119 } },
        1: { len: 960, link: 'hammer', grace: { fret: 5, kind: 'hp', durTicks: 119 } },
        2: { len: 960, glideIn: true, grace: { fret: 7, kind: 'slide', durTicks: 119 } },
      } };
      assert(!core.inspectGpExportWarnings(pGsuppLocal).items.some(w => w.code === 'GRACE_TIMING_NORMALIZED'), 'Grace suppressed by dead/hammer/glideIn must NOT emit GRACE_TIMING_NORMALIZED warning');
    }
    console.log('  PASS  All adversarial edge cases verified');
  }

  // =========================================================================
  // PART 2: Real Browser UI, Modals, Layout Overflow, & OfflineAudioContext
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

    console.log('[3/4] Browser UI controls, Bend/Grace/AM modals, Clear FX, i18n, and zero overflow');
    const uiRes = await page.evaluate(() => {
      const deskOv = document.documentElement.scrollWidth - window.innerWidth;

      // Verify only 'bar' group is folded by default (LH/RH/Dynamics are unfolded)
      const defaultFolded = [...document.querySelectorAll('.gtp-pal-group.folded')].map(g => g.dataset.group);

      const expectedActs = [
        'bend', 'grace', 'lht', 'arpeggio', 'am', 'rht',
        'staccato', 'accent', 'ghost', 'vibrato', 'catchBrush', 'clearTop',
      ];
      const missingActs = expectedActs.filter(id => !document.querySelector(`[data-gtp-act="${id}"]`));

      // Place a chord on bar 0 tick 0 and test techniques
      const p = project;
      const b = p.bars[0];
      b.cols[0] = { mode: 'pick', v: 80, f: [5, 7, 5, null, null, null], fx: { 0: { len: 960 }, 1: { len: 960 }, 2: { len: 960 } } };
      pos.i = 0; pos.x = 0; pos.s = 0;
      redraw();

      // Test Bend modal
      document.querySelector('[data-gtp-act="bend"]').click();
      const bendModalOpen = !!document.getElementById('gtpBendModal');
      document.querySelector('[data-bend-preset="bendRel"]')?.click();
      document.getElementById('ok')?.click();
      const bendSaved = Array.isArray(b.cols[0].fx[0]?.bend) && b.cols[0].fx[0].bend.length >= 4;

      // Test Grace modal
      document.querySelector('[data-gtp-act="grace"]').click();
      const graceModalOpen = !!document.getElementById('gtpGraceModal');
      const gfIn = document.getElementById('gtpGraceFret');
      if (gfIn) gfIn.value = '3';
      const slideRadio = document.querySelector('input[name="gtpGraceKind"][value="slide"]');
      if (slideRadio) slideRadio.checked = true;
      document.getElementById('ok')?.click();
      const graceSaved = b.cols[0].fx[0]?.grace?.fret === 3 && b.cols[0].fx[0]?.grace?.kind === 'slide';

      // Test AM Modifiers modal via unified AM variant popover (Alt+Click -> AM⚙)
      document.querySelector('[data-gtp-act="am"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      document.querySelector('#gtpVariantMenu [data-var-idx="3"]')?.click();
      const amModalOpen = !!document.getElementById('gtpAmModModal');
      document.querySelector('[data-am-dir="up"]')?.click();
      const gl = document.getElementById('gtpAmGlance'); if (gl) gl.checked = true;
      const br = document.getElementById('gtpAmBridge'); if (br) br.checked = true;
      document.getElementById('ok')?.click();
      const amSaved = b.cols[0].am === true && b.cols[0].mode === 'up' && b.cols[0].glance === true && b.cols[0].nearBridge === true;

      // Test direct toggles: arpeggio (down -> Shift up), staccato, accent (> -> Shift ^), ghost, lht, rht, catchBrush, clearTop, neckVib
      document.querySelector('[data-gtp-act="arpeggio"]').click();
      const arpDown = b.cols[0].arpeggio;
      document.querySelector('[data-gtp-act="arpeggio"]').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
      const arpUp = b.cols[0].arpeggio;

      document.querySelector('[data-gtp-act="staccato"]').click();
      const stacOn = !!b.cols[0].fx[0]?.short;

      document.querySelector('[data-gtp-act="accent"]').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
      const acc1 = b.cols[0].fx[0]?.accent;
      document.querySelector('[data-gtp-act="accent"]').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
      const acc2 = b.cols[0].fx[0]?.accent;

      document.querySelector('[data-gtp-act="ghost"]').click();
      const ghostAcc = b.cols[0].fx[0]?.accent;

      document.querySelector('[data-gtp-act="lht"]').click();
      const lhtOn = b.cols[0].fx[0]?.link === 'tap';

      document.querySelector('[data-gtp-act="rht"]').click();
      const rhtOn = !!b.cols[0].fx?.[0]?.rightTap && !b.cols[0].fx?.[1]?.rightTap && !b.cols[0].rightTap;

      document.querySelector('[data-gtp-act="catchBrush"]').click();
      document.querySelector('[data-gtp-act="clearTop"]').click();
      const catchAndClear = !!b.cols[0].catchBrush && !!b.cols[0].clearTop;

      // Check SVG engraving contains ghost parentheses "(5)"
      const svgText = document.getElementById('scoreViewport')?.textContent || '';
      const hasGhostInSvg = svgText.includes('(5)');

      // Test unchanged modal Apply preserves valid high fret (31), fractional durTicks (92.5), and arbitrary bend (P1-6)
      b.cols[0].fx[0].bend = [[0, -50], [0.33, 137], [1, 650]];
      document.querySelector('[data-gtp-act="bend"]').click();
      document.getElementById('ok')?.click();
      const unchangedBendOk = JSON.stringify(b.cols[0].fx[0].bend) === JSON.stringify([[0, -50], [0.33, 137], [1, 650]]);

      b.cols[0].fx[0].grace = { fret: 31, kind: 'hp', durTicks: 92.5 };
      document.querySelector('[data-gtp-act="grace"]').click();
      document.getElementById('ok')?.click();
      const unchangedGraceOk = b.cols[0].fx[0].grace?.fret === 31 && b.cols[0].fx[0].grace?.durTicks === 92.5;

      // Test real notation.js changeTouch() path drops competing grace on landing note (R2 P1-2)
      b.cols[960] = { mode: 'pick', v: 80, f: [7, null, null, null, null, null], fx: { 0: { len: 960, grace: { fret: 6, kind: 'hp', durTicks: 120 } } } };
      pos.i = 0; pos.x = 0; pos.s = 0; redraw();
      document.querySelector('[data-gtp-act="hp"]').click();
      const linkClearedGraceOk = b.cols[960].fx[0].link === 'hammer' && b.cols[960].fx[0].grace === undefined;
      delete b.cols[960];

      // Test Shift+V cycling neckVib off from another string clears all per-string neckVib (R2 P2-4),
      // while programmatic applyTechnique('neckVib') remains backward-compatible
      pos.i = 0; pos.x = 0; pos.s = 0;
      window.GTPEditor.applyTechnique(null, 'neckVib');
      pos.s = 1;
      document.querySelector('[data-gtp-act="vibrato"]').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
      const neckVibClearedAllOk = !b.cols[0].neckVib && !b.cols[0].fx?.[0]?.neckVib && !b.cols[0].fx?.[1]?.neckVib;
      pos.s = 0;

      // Test web editor arpeggio -> ras clears active arpeggio/spread/brushTicks cleanly (R3 P2-3 + R4)
      b.cols[0].arpeggio = 'down';
      b.cols[0].spread = 0.098;
      b.cols[0].brushTicks = 120;
      delete b.cols[0].roll;
      document.querySelector('[data-gtp-act="ras"]').click();
      const rasClearedArpOk = b.cols[0].roll === 2 && b.cols[0].arpeggio === undefined && b.cols[0].spread === undefined && b.cols[0].brushTicks === undefined;
      document.querySelector('[data-gtp-act="ras"]').click();

      // Test Clear FX clears everything cleanly (including spread & brushTicks) while preserving fret (P2-3)
      b.cols[0].spread = 0.098;
      b.cols[0].brushTicks = 120;
      document.querySelector('[data-gtp-act="clearFx"]').click();
      const afterClear = {
        fret: b.cols[0].f[0],
        bend: b.cols[0].fx?.[0]?.bend,
        grace: b.cols[0].fx?.[0]?.grace,
        short: b.cols[0].fx?.[0]?.short,
        accent: b.cols[0].fx?.[0]?.accent,
        link: b.cols[0].fx?.[0]?.link,
        am: b.cols[0].am,
        arpeggio: b.cols[0].arpeggio,
        spread: b.cols[0].spread,
        brushTicks: b.cols[0].brushTicks,
        rightTap: b.cols[0].rightTap,
        fxRightTap: b.cols[0].fx?.[0]?.rightTap,
        catchBrush: b.cols[0].catchBrush,
        clearTop: b.cols[0].clearTop,
      };

      // Test per-string R.H.T. toggle, legacy column migration, clearFx isolation, inspector sync & SVG engraving
      b.cols[0] = {
        mode: 'pick', v: 82,
        f: [17, 12, null, 7, null, 5],
        fx: { 0: { len: 960 }, 1: { len: 960, tapH: true, harmonicType: 1, pitch: 71 }, 3: { len: 960, link: 'tap', legato: true }, 5: { len: 960 } },
      };
      b.cols[960] = {
        mode: 'pick', v: 82, rightTap: true,
        f: [12, 12, null, null, null, null],
        fx: { 0: { len: 960 }, 1: { len: 960 } },
      };
      pos.i = 0; pos.x = 0; pos.s = 0; redraw();
      document.querySelector('[data-gtp-act="rht"]').click();
      const perStrRhtS0 = !!b.cols[0].fx?.[0]?.rightTap && !b.cols[0].fx?.[5]?.rightTap && !b.cols[0].rightTap;
      const rhtBtnActiveS0 = document.querySelector('[data-gtp-act="rht"]')?.classList.contains('on');
      pos.s = 5; redraw();
      const rhtBtnActiveS5 = document.querySelector('[data-gtp-act="rht"]')?.classList.contains('on');
      // SVG engraving: mixed beat at tick 0 renders per-note .scRhtBadge on string 0 only + R.H.T.① + L.H.; whole-column at tick 960 renders plain R.H.T.
      const rhtBadges = Array.from(document.querySelectorAll('#scoreViewport .scRhtBadge')).map(el => ({
        s: el.getAttribute('data-rht-string'),
        box: el.getBoundingClientRect(),
      }));
      const svgTextMixed = document.getElementById('scoreViewport')?.textContent || '';
      const hasRhtMixedTag = svgTextMixed.includes('R.H.T.①');
      const hasLhCoexist = svgTextMixed.includes('L.H.');
      const hasWholeRhtTag = /R\.H\.T\.(?!①)/.test(svgTextMixed);

      // Legacy column c.rightTap cleanly splits when toggled off on string 1 at tick 960
      pos.i = 0; pos.x = 960; pos.s = 1; redraw();
      const legacyRhtActiveBefore = document.querySelector('[data-gtp-act="rht"]')?.classList.contains('on');
      document.querySelector('[data-gtp-act="rht"]').click();
      const legacySplitOk = !b.cols[960].rightTap && b.cols[960].fx?.[0]?.rightTap === true && !b.cols[960].fx?.[1]?.rightTap;

      // clearFx on string 5 at tick 0 must NOT wipe string 0's fx.rightTap
      pos.i = 0; pos.x = 0; pos.s = 5; redraw();
      document.querySelector('[data-gtp-act="clearFx"]').click();
      const clearFxIsolatedRht = b.cols[0].fx?.[0]?.rightTap === true && !b.cols[0].fx?.[5]?.rightTap;
      delete b.cols[960];

      // Test bilingual switch
      window.GenmuI18n?.setLang('en');
      const enBendTip = document.querySelector('[data-gtp-act="bend"]')?.title || '';
      window.GenmuI18n?.setLang('zh');

      return {
        deskOv, defaultFolded, missingActs,
        bendModalOpen, bendSaved,
        graceModalOpen, graceSaved,
        amModalOpen, amSaved,
        arpDown, arpUp, stacOn, acc1, acc2, ghostAcc, lhtOn, rhtOn, catchAndClear,
        hasGhostInSvg, unchangedBendOk, unchangedGraceOk, linkClearedGraceOk, neckVibClearedAllOk, rasClearedArpOk, afterClear, enBendTip,
        perStrRhtS0, rhtBtnActiveS0, rhtBtnActiveS5, rhtBadgesCount: rhtBadges.length, rhtBadgeStrs: rhtBadges.map(x => x.s),
        hasRhtMixedTag, hasLhCoexist, hasWholeRhtTag, legacyRhtActiveBefore, legacySplitOk, clearFxIsolatedRht,
      };
    });

    // Check mobile viewport zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    const mobOv = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.equal(mobOv, 0, `Mobile horizontal overflow must be 0, got ${mobOv}`);
    await page.setViewportSize({ width: 1360, height: 840 });

    assert.equal(uiRes.deskOv, 0, `Desktop overflow must be 0, got ${uiRes.deskOv}`);
    assert.deepEqual(uiRes.defaultFolded, ['bar'], `Only bar palette group must be folded by default, got ${JSON.stringify(uiRes.defaultFolded)}`);
    assert.deepEqual(uiRes.missingActs, [], `Missing palette buttons: ${uiRes.missingActs}`);
    assert.equal(uiRes.bendModalOpen, true);
    assert.equal(uiRes.bendSaved, true);
    assert.equal(uiRes.graceModalOpen, true);
    assert.equal(uiRes.graceSaved, true);
    assert.equal(uiRes.amModalOpen, true);
    assert.equal(uiRes.amSaved, true);
    assert.equal(uiRes.arpDown, 'down');
    assert.equal(uiRes.arpUp, 'up');
    assert.equal(uiRes.stacOn, true);
    assert.equal(uiRes.acc1, 14);
    assert.equal(uiRes.acc2, 24);
    assert.equal(uiRes.ghostAcc, -14);
    assert.equal(uiRes.lhtOn, true);
    assert.equal(uiRes.rhtOn, true);
    assert.equal(uiRes.catchAndClear, true);
    assert.equal(uiRes.hasGhostInSvg, true, 'TAB SVG must engrave ghost note in parentheses');
    assert.equal(uiRes.unchangedBendOk, true, 'Unchanged Bend modal Apply must preserve exact original curve');
    assert.equal(uiRes.unchangedGraceOk, true, 'Unchanged Grace modal Apply must preserve fret 31 & fractional durTicks 92.5');
    assert.equal(uiRes.linkClearedGraceOk, true, 'Real changeTouch() H/P must clear competing grace on landing note');
    assert.equal(uiRes.neckVibClearedAllOk, true, 'Cycling neckVib off from another string must clear all per-string neckVib');
    assert.equal(uiRes.rasClearedArpOk, true, 'Web editor enabling ras must clear conflicting arpeggio/spread/brushTicks');
    assert.equal(uiRes.afterClear.fret, 5, 'Clear FX must preserve note pitch');
    assert.equal(uiRes.afterClear.bend, undefined);
    assert.equal(uiRes.afterClear.grace, undefined);
    assert.equal(uiRes.afterClear.short, undefined);
    assert.equal(uiRes.afterClear.accent, undefined);
    assert.equal(uiRes.afterClear.link, undefined);
    assert.equal(uiRes.afterClear.am, false);
    assert.equal(uiRes.afterClear.arpeggio, undefined);
    assert.equal(uiRes.afterClear.spread, undefined);
    assert.equal(uiRes.afterClear.brushTicks, undefined);
    assert.equal(uiRes.afterClear.rightTap, undefined);
    assert.equal(uiRes.afterClear.fxRightTap, undefined);
    assert.equal(uiRes.perStrRhtS0, true, 'UI R.H.T. toggle must set per-string fx[0].rightTap only');
    assert.equal(uiRes.rhtBtnActiveS0, true, 'R.H.T. palette button must be active on string 0');
    assert.equal(uiRes.rhtBtnActiveS5, false, 'R.H.T. palette button must be inactive on non-R.H.T. string 5');
    assert.deepEqual(uiRes.rhtBadgeStrs, ['0'], 'Mixed beat SVG must engrave per-note R.H.T. badge on string 0 only (not whole-column beat)');
    assert.equal(uiRes.hasRhtMixedTag, true, 'Mixed beat SVG must engrave string-targeted R.H.T.① tag');
    assert.equal(uiRes.hasLhCoexist, true, 'Mixed beat SVG must preserve coexisting L.H. tag');
    assert.equal(uiRes.hasWholeRhtTag, true, 'Whole-column R.H.T. beat must preserve clean plain R.H.T. tag');
    assert.equal(uiRes.legacyRhtActiveBefore, true, 'Legacy column c.rightTap must light up R.H.T. button on string 1');
    assert.equal(uiRes.legacySplitOk, true, 'Toggling off R.H.T. on string 1 of legacy c.rightTap must split cleanly onto string 0');
    assert.equal(uiRes.clearFxIsolatedRht, true, 'clearFx on string 5 must preserve string 0 fx.rightTap');
    assert.equal(uiRes.afterClear.catchBrush, undefined);
    assert.equal(uiRes.afterClear.clearTop, undefined);
    assert(/Bend/i.test(uiRes.enBendTip), `English bend tooltip missing: ${uiRes.enBendTip}`);
    console.log('  PASS  All 14 P0 palette controls, 3 modals, SVG engraving, Clear FX, i18n, and zero overflow verified');

    // =========================================================================
    // PART 3: Real OfflineAudioContext wood228 Acoustic Verification
    // =========================================================================
    console.log('[4/4] Real OfflineAudioContext wood228 acoustic verification');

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
          stringEvs: evs.filter(e => e.s < 6).map(e => ({
            s: e.s, f: e.f, at: e.at, end: e.end, id: e.id,
            graceNote: !!e.fx?.graceNote, short: !!e.fx?.short,
            wideVib: !!e.fx?.wideVib, neckVib: !!e.fx?.neckVib,
            vibPts: typeof vibPoints === 'function' ? vibPoints(e, e.end - e.at) : null,
          })),
        };
      }, { rawProj: proj, tail: tailSec });
      const buf = Buffer.from(res.b64, 'base64');
      const M = new Float32Array(buf.buffer, buf.byteOffset, res.frames);
      return { M, sr: res.sr, quarantined: res.quarantined, stringEvs: res.stringEvs };
    }

    // 4a. Full-step Bend pitch shift (+200 cents)
    const pBend = mkBase('Bend', { bars: 1, bpm: 80 });
    // String 2 (G3 = 196 Hz), Fret 5 -> C4 (261.63 Hz) bent +200c -> D4 (293.66 Hz)
    pBend.bars[0].cols[0] = { mode: 'pick', v: 90, f: [null, null, 5, null, null, null], fx: { 2: { len: 1920, bend: [[0, 0], [0.25, 200], [1, 200]] } } };
    const rBend = await renderAndInspect(pBend, 0.3);
    assert.deepEqual(rBend.quarantined, [], 'Bend must not use quarantined samples');
    const hzStart = estimateHz(rBend.M, rBend.sr, 0.04, 0.14, 220, 340);
    const hzHold = estimateHz(rBend.M, rBend.sr, 0.55, 0.95, 220, 340);
    const bendCents = 1200 * Math.log2(hzHold / hzStart);
    console.log(`  Bend pitch: ${hzStart.toFixed(1)} Hz -> ${hzHold.toFixed(1)} Hz (+${bendCents.toFixed(1)} cents)`);
    assert(hzHold > 280 && hzHold < 308 && bendCents > 120, `Bend must rise cleanly toward D4 (~293.7 Hz), got ${hzHold.toFixed(1)} Hz (+${bendCents.toFixed(1)}c)`);

    // 4b. Wide Vibrato & Open-String Neck Vibrato modulation depth
    const pStdVib = mkBase('StdVib', { bars: 1, bpm: 80 });
    pStdVib.bars[0].cols[0] = { mode: 'pick', v: 85, f: [null, 5, null, null, null, null], fx: { 1: { len: 1920, vib: true } } };
    const pWideVib = mkBase('WideVib', { bars: 1, bpm: 80 });
    pWideVib.bars[0].cols[0] = { mode: 'pick', v: 85, f: [null, 5, null, null, null, null], fx: { 1: { len: 1920, wideVib: true } } };
    const pNeckVib = mkBase('NeckVib', { bars: 1, bpm: 80 });
    pNeckVib.bars[0].cols[0] = { mode: 'pick', v: 85, neckVib: true, f: [0, null, null, null, null, null], fx: { 0: { len: 1920 } } };
    const rStdV = await renderAndInspect(pStdVib, 0.2);
    const rWideV = await renderAndInspect(pWideVib, 0.2);
    const rNeckV = await renderAndInspect(pNeckVib, 0.2);
    const pGraceSlideWideV = mkBase('GraceSlideWideVib', { bars: 1, bpm: 80 });
    pGraceSlideWideV.bars[0].cols[0] = { mode: 'pick', v: 85, f: [5, null, null, null, null, null], fx: { 0: { len: 1920, wideVib: true, grace: { fret: 3, kind: 'slide', durTicks: 120 } } } };
    const rGraceSlideWideV = await renderAndInspect(pGraceSlideWideV, 0.2);
    const maxAmp = pts => pts ? Math.max(...pts.map(pt => Math.abs(pt[1]))) : 0;
    const stdDepth = maxAmp(rStdV.stringEvs[0]?.vibPts);
    const wideDepth = maxAmp(rWideV.stringEvs[0]?.vibPts);
    const neckDepth = maxAmp(rNeckV.stringEvs[0]?.vibPts);
    const gsWidePts = rGraceSlideWideV.stringEvs[0]?.vibPts || [];
    const gsWideDepth = maxAmp(gsWidePts);
    console.log(`  Vibrato depth (cents): std=${stdDepth.toFixed(1)}, wide=${wideDepth.toFixed(1)}, open-neck=${neckDepth.toFixed(1)}, graceSlide+wide=${gsWideDepth.toFixed(1)} (${gsWidePts.length} pts)`);
    assert(wideDepth > stdDepth * 1.4, `wideVib (${wideDepth}) must be significantly wider than std vib (${stdDepth})`);
    assert(neckDepth > 3, `neckVib on open string (fret 0) must produce real pitch modulation (got ${neckDepth})`);
    assert(gsWidePts.length > 20 && gsWideDepth > 10, `Grace slide + wide-only vibrato must produce real tail vibrato (pts=${gsWidePts.length}, depth=${gsWideDepth})`);

    // 4c. Staccato short decay vs normal sustain
    const pNorm = mkBase('Norm', { bars: 1, bpm: 80 });
    pNorm.bars[0].cols[0] = { mode: 'pick', v: 85, f: [null, null, 5, null, null, null], fx: { 2: { len: 960 } } };
    const pStac = mkBase('Stac', { bars: 1, bpm: 80 });
    pStac.bars[0].cols[0] = { mode: 'pick', v: 85, f: [null, null, 5, null, null, null], fx: { 2: { len: 960, short: true } } };
    const rNorm = await renderAndInspect(pNorm, 0.2);
    const rStac = await renderAndInspect(pStac, 0.2);
    const normTailRms = rms(rNorm.M, Math.floor(0.38 * 48000), Math.floor(0.62 * 48000));
    const stacTailRms = rms(rStac.M, Math.floor(0.38 * 48000), Math.floor(0.62 * 48000));
    console.log(`  Staccato tail RMS: normal=${normTailRms.toFixed(5)} vs staccato=${stacTailRms.toFixed(5)}`);
    assert(stacTailRms < normTailRms * 0.45, `Staccato tail must decay far faster than normal sustain`);

    // 4d. Accent hierarchy: Heavy Accent (^) > Accent (>) > Normal > Ghost ()
    const mkDyn = acc => {
      const pr = mkBase('Dyn', { bars: 1, bpm: 100 });
      pr.bars[0].cols[0] = { mode: 'pick', v: 80, f: [null, null, 5, null, null, null], fx: { 2: { len: 960, ...(acc ? { accent: acc } : {}) } } };
      return pr;
    };
    const rmsWin = r => rms(r.M, Math.floor(0.02 * 48000), Math.floor(0.30 * 48000));
    const rGhost = rmsWin(await renderAndInspect(mkDyn(-14), 0.1));
    const rBase = rmsWin(await renderAndInspect(mkDyn(0), 0.1));
    const rAcc = rmsWin(await renderAndInspect(mkDyn(14), 0.1));
    const rHeavy = rmsWin(await renderAndInspect(mkDyn(24), 0.1));
    console.log(`  Dynamic hierarchy RMS: ghost=${rGhost.toFixed(5)} < normal=${rBase.toFixed(5)} < accent=${rAcc.toFixed(5)} < heavy=${rHeavy.toFixed(5)}`);
    assert(rGhost < rBase && rBase < rAcc && rAcc < rHeavy, 'RMS must strictly increase: ghost < normal < accent < heavy');

    // 4e. Grace Note (quarantine-safe + real onset before main note)
    const pGrace = mkBase('Grace', { bars: 1, bpm: 90 });
    // String 5 fret 3 -> 5 (specifically exercises previously-quarantined 5_3_2 / 5_5_2 region!)
    pGrace.bars[0].cols[0] = { mode: 'pick', v: 85, f: [null, null, null, null, null, 5], fx: { 5: { len: 960, grace: { fret: 3, kind: 'hp', durTicks: 120 } } } };
    const rGrace = await renderAndInspect(pGrace, 0.2);
    assert.deepEqual(rGrace.quarantined, [], `Grace note must NEVER use WOOD228_QUARANTINED samples (got ${rGrace.quarantined})`);
    assert.equal(rGrace.stringEvs.length, 2, 'Grace + main note must produce 2 pitched string events');
    assert.equal(rGrace.stringEvs[0].graceNote, true);
    assert(rGrace.stringEvs[1].at - rGrace.stringEvs[0].at >= 0.02, 'Grace onset must precede main onset');
    const graceRms = rms(rGrace.M, Math.floor(0.02 * 48000), Math.floor(0.09 * 48000));
    assert(graceRms > 0.005, `Grace note must produce audible sound (RMS=${graceRms})`);
    console.log(`  Grace note: 0 quarantined, dt=${((rGrace.stringEvs[1].at - rGrace.stringEvs[0].at) * 1000).toFixed(1)} ms, RMS=${graceRms.toFixed(4)}`);

    // 4f. Arpeggio wave spread & ordering (down vs up) + clearTop
    const pArpDown = mkBase('ArpDown', { bars: 1, bpm: 90 });
    pArpDown.bars[0].cols[0] = { mode: 'pick', arpeggio: 'down', clearTop: true, v: 82, f: [0, 0, 0, 2, 2, 0] };
    const pArpUp = mkBase('ArpUp', { bars: 1, bpm: 90 });
    pArpUp.bars[0].cols[0] = { mode: 'pick', arpeggio: 'up', v: 82, f: [0, 0, 0, 2, 2, 0] };
    const rArpD = await renderAndInspect(pArpDown, 0.2);
    const rArpU = await renderAndInspect(pArpUp, 0.2);
    const dSpan = Math.max(...rArpD.stringEvs.map(e => e.at)) - Math.min(...rArpD.stringEvs.map(e => e.at));
    const uSpan = Math.max(...rArpU.stringEvs.map(e => e.at)) - Math.min(...rArpU.stringEvs.map(e => e.at));
    const dByS = new Map(rArpD.stringEvs.map(e => [e.s, e]));
    const uByS = new Map(rArpU.stringEvs.map(e => [e.s, e]));
    console.log(`  Arpeggio span: down=${(dSpan * 1000).toFixed(1)} ms, up=${(uSpan * 1000).toFixed(1)} ms`);
    assert(dSpan > 0.06 && uSpan > 0.06, `Arpeggio must have expressive spread > 60 ms`);
    assert(dByS.get(5).at < dByS.get(0).at, 'arpeggioDown must strike string 6 before string 1');
    assert(uByS.get(0).at < uByS.get(5).at, 'arpeggioUp must strike string 1 before string 6');
    assert.equal(dByS.get(0).short, true, 'clearTop must apply short lift to treble strings (s < 4)');
    assert.equal(dByS.get(5).short, false, 'clearTop must keep bass strings ringing');

    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
    console.log('ALL P0 TECHNIQUE TESTS PASSED.');
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
