'use strict';
const assert = require('node:assert/strict');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');
const { loadGenmuCore, createBlankScore } = require('../packages/ai/runtime.js');
const { patchBars, readBars, getScoreOverview } = require('../packages/ai/score-patch.js');

function rms(arr, i0 = 0, i1 = arr.length) {
  let s = 0;
  const a = Math.max(0, i0);
  const b = Math.min(arr.length, i1);
  const n = Math.max(1, b - a);
  for (let i = a; i < b; i++) s += arr[i] * arr[i];
  return Math.sqrt(s / n);
}

function peakAbs(arr, i0 = 0, i1 = arr.length) {
  let m = 0;
  const a = Math.max(0, i0);
  const b = Math.min(arr.length, i1);
  for (let i = a; i < b; i++) {
    const v = Math.abs(arr[i]);
    if (v > m) m = v;
  }
  return m;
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

// Lightweight DFT spectral centroid (Hz) over [t0, t1]
function spectralCentroidHz(mono, sr, t0, t1, loHz = 120, hiHz = 10000) {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(mono.length, Math.floor(t1 * sr));
  const N = Math.min(2048, i1 - i0);
  if (N < 64) return 0;
  let num = 0, den = 0;
  const stepHz = 80;
  for (let hz = loHz; hz <= hiHz; hz += stepHz) {
    const w = 2 * Math.PI * hz / sr;
    let re = 0, im = 0;
    for (let n = 0; n < N; n++) {
      const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (N - 1));
      const x = mono[i0 + n] * win;
      re += x * Math.cos(w * n);
      im -= x * Math.sin(w * n);
    }
    const mag = Math.hypot(re, im);
    num += hz * mag;
    den += mag;
  }
  return den > 1e-9 ? num / den : 0;
}

function bandEnergy(mono, sr, t0, t1, loHz, hiHz) {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(mono.length, Math.floor(t1 * sr));
  const N = Math.min(2048, i1 - i0);
  if (N < 32) return 0;
  let sum = 0, cnt = 0;
  const stepHz = Math.max(80, Math.floor((hiHz - loHz) / 24));
  for (let hz = loHz; hz <= hiHz; hz += stepHz) {
    const w = 2 * Math.PI * hz / sr;
    let re = 0, im = 0;
    for (let n = 0; n < N; n++) {
      const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (N - 1));
      const x = mono[i0 + n] * win;
      re += x * Math.cos(w * n);
      im -= x * Math.sin(w * n);
    }
    sum += Math.hypot(re, im) / N;
    cnt++;
  }
  return cnt ? sum / cnt : 0;
}

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function centsErr(actualHz, targetHz) {
  return 1200 * Math.log2(actualHz / targetHz);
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
          p++;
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
  const gpRtOnce = proj => {
    const bytes = core.exportGPBytes(proj);
    const sc = core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new core.alphaTab.Settings());
    return core.fromGPProject(sc, { name: proj.title || 'rt' });
  };

  console.log('=== PR #38: Muted AM Fix + Batch 3 (P2) Fingerstyle Techniques & SFX ===\n');

  // -------------------------------------------------------------------------
  // PART 1: Exhaustive State-Machine & Fuzz Matrix (Self-Fuzz BEFORE Codex)
  // -------------------------------------------------------------------------
  console.log('[Part 1] State-machine, Muted AM invariants, short-string physics & fuzz matrix');

  // 1a. Muted AM variants via score-patch
  {
    let p = createBlankScore({ title: 'MutedAM', bars: 2, bpm: 100 });
    const res = patchBars(p, [
      // Beat 0: all dead X -> AM↓
      { op: 'set_beat', bar: 1, tick: 0, len: 960, notes: [
        { s: 0, f: 0, fx: { dead: true } },
        { s: 1, f: 0, fx: { dead: true } },
        { s: 2, f: 0, fx: { dead: true } },
      ] },
      { op: 'set_technique', bar: 1, tick: 0, technique: 'amDown' },
      // Beat 1: half-muted (bass open + treble dead X) -> AM
      { op: 'set_beat', bar: 1, tick: 960, len: 960, notes: [
        { s: 0, f: 0, fx: { dead: true } },
        { s: 1, f: 0, fx: { dead: true } },
        { s: 5, f: 0 },
      ] },
      { op: 'set_technique', bar: 1, tick: 960, technique: 'am' },
      // Beat 2: column mode='mute' -> AM↓ (must migrate mode=mute into per-string fx.mute)
      { op: 'set_beat', bar: 1, tick: 1920, len: 960, mode: 'mute', notes: [
        { s: 2, f: 2 }, { s: 3, f: 2 }, { s: 4, f: 0 },
      ] },
      { op: 'set_technique', bar: 1, tick: 1920, technique: 'amDown' },
      // Beat 3: AM↑ first -> then dead on s=0 and palmMute on s=4
      { op: 'set_beat', bar: 1, tick: 2880, len: 960, notes: [
        { s: 0, f: 0 }, { s: 4, f: 0 },
      ] },
      { op: 'set_technique', bar: 1, tick: 2880, technique: 'amUp' },
      { op: 'set_technique', bar: 1, tick: 2880, s: 0, technique: 'dead' },
      { op: 'set_technique', bar: 1, tick: 2880, s: 4, technique: 'palmMute' },
    ]);
    assert.equal(res.ok, true, `Muted AM patch failed: ${JSON.stringify(res.errors)}`);
    p = core.validate(res.project);
    const b0 = p.bars[0];
    assert.equal(b0.cols[0].am, true);
    assert.equal(b0.cols[0].mode, 'down');
    assert.equal(b0.cols[0].fx[0].dead, true, 'dead X must survive AM↓');
    assert.equal(b0.cols[0].fx[1].dead, true);
    assert.equal(b0.cols[0].fx[2].dead, true);

    assert.equal(b0.cols[960].am, true);
    assert.equal(b0.cols[960].fx[0].dead, true, 'half-muted treble X must survive AM');
    assert.equal(b0.cols[960].fx[5]?.dead, undefined, 'half-muted bass stays pitched');

    assert.equal(b0.cols[1920].am, true);
    assert.equal(b0.cols[1920].mode, 'down');
    assert.equal(b0.cols[1920].fx[2].mute, true, 'column mode=mute must migrate to fx.mute on AM↓');
    assert.equal(b0.cols[1920].fx[3].mute, true);
    assert.equal(b0.cols[1920].fx[4].mute, true);

    assert.equal(b0.cols[2880].am, true);
    assert.equal(b0.cols[2880].mode, 'up');
    assert.equal(b0.cols[2880].fx[0].dead, true);
    assert.equal(b0.cols[2880].fx[4].mute, true);

    // Performance event verification: dead AM gets wood228AmDead, palm AM gets wood228AmPalm
    const evs = core.arrangeAll(p, core.timing(p), 0);
    const deadAmEvs = evs.filter(e => e.s < 6 && e.beat < 0.1 && e.fx?.wood228AmDead);
    assert.equal(deadAmEvs.length, 3, 'all 3 dead AM strings must route through wood228AmDead (mu_*)');
    assert(deadAmEvs.every(e => /^mu_/.test(e.id)), 'dead AM must use damped mu_* recordings, not open strings');
    const palmAmEvs = evs.filter(e => e.s < 6 && Math.abs(e.beat - 1.2) < 0.1 && e.fx?.wood228AmPalm);
    assert.equal(palmAmEvs.length, 3, 'palm-muted AM↓ must route through wood228AmPalm');
  }

  // 1b. Short-string chime physics across Capo 0, 5, 7, 12, Spider Capo & mid-bar capoChanges
  {
    assert.equal(core.shortStringChimeMidi(0, 64, 0, 'nut'), 86, 'behind-nut S1 = 86 (D6)');
    assert.equal(core.shortStringChimeMidi(0, 64, 1, 'capo'), 86, 'capo 1 falls back to behind-nut');
    assert(Math.abs(core.shortStringChimeMidi(0, 64, 5, 'capo') - 87.94) < 0.05, 'Capo 5 S1 behind-capo = +23.94st (87.94 E6)');
    assert(Math.abs(core.shortStringChimeMidi(0, 64, 7, 'capo') - 83.06) < 0.1, 'Capo 7 S1 behind-capo = +19.06st');
    assert(Math.abs(core.shortStringChimeMidi(0, 64, 12, 'capo') - 76.0) < 0.05, 'Capo 12 S1 behind-capo = +12.0st');

    let pCap = createBlankScore({ title: 'ChimeCapo', bars: 1, bpm: 100, capos: [0, 5, 5, 0, 5, 0] });
    pCap = patchBars(pCap, [
      { op: 'set_note', bar: 1, tick: 0, s: 1, f: 0, len: 960 },
      { op: 'set_technique', bar: 1, tick: 0, s: 1, technique: 'zone', value: 'capo' },
      { op: 'set_bar_meta', bar: 1, capoChanges: [[960, 7]] },
      { op: 'set_note', bar: 1, tick: 960, s: 0, f: 0, len: 960 },
      { op: 'set_technique', bar: 1, tick: 960, s: 0, technique: 'zone', value: 'capo' },
    ]).project;
    const rb = readBars(pCap);
    const n0 = rb.bars[0].beats[0].notes[0];
    const n1 = rb.bars[0].beats[1].notes[0];
    assert.equal(n0.midi, 83, 'Spider Capo [0,5,...] S2 behind-capo = B5 (83)');
    assert.equal(n1.midi, 83, 'Mid-bar Capo 7 S1 behind-capo = B5 (83)');
    assert(Math.abs(n1.fx.chimeMidi - 83.06) < 0.1, 'readBars exposes exact chimeMidi');
  }

  // 1c. Pairwise transition fuzz matrix across ALL P2 + P1 + P0 techniques & validate() at every step
  {
    const transitions = [
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'snap' },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'nailClick' },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'zone', value: 'bridge' },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'zone', value: 'capo' },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'zone', value: 'nut' },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'nh' },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'ah', value: 7 },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'th', value: 12 },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'tremolo', value: 3 },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'bend', value: 2 },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'dead' },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'palmMute' },
      { op: 'set_technique', bar: 1, tick: 0, technique: 'amDown' },
      { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'snap' },
      { op: 'set_technique', bar: 1, tick: 0, technique: 'golpe', value: 'finger' },
      { op: 'set_technique', bar: 1, tick: 0, technique: 'golpe', value: 'thumb' },
      { op: 'set_technique', bar: 1, tick: 0, technique: 'bodyBrush', value: { durTicks: 960, velocity: 82 } },
      { op: 'set_technique', bar: 1, tick: 0, technique: 'scrape', value: { direction: 'down', durTicks: 480 } },
      { op: 'set_technique', bar: 1, tick: 0, technique: 'scrape', value: { direction: 'up', durTicks: 480 } },
      { op: 'set_technique', bar: 1, tick: 0, technique: 'choke' },
      { op: 'set_technique', bar: 1, tick: 0, technique: 'choke', enabled: false },
    ];
    let p = createBlankScore({ title: 'FuzzMatrix', bars: 1, bpm: 100 });
    p = patchBars(p, [
      { op: 'set_note', bar: 1, tick: 0, s: 0, f: 12, len: 960 },
      { op: 'set_note', bar: 1, tick: 960, s: 0, f: 14, len: 960 },
    ]).project;
    let checked = 0;
    for (let a = 0; a < transitions.length; a++) {
      for (let b = 0; b < transitions.length; b++) {
        let cur = JSON.parse(JSON.stringify(p));
        const r1 = patchBars(cur, [transitions[a]]);
        if (!r1.ok) continue;
        cur = r1.project;
        core.validate(JSON.parse(JSON.stringify(cur)));
        const r2 = patchBars(cur, [transitions[b]]);
        if (!r2.ok) continue;
        cur = r2.project;
        const v = core.validate(JSON.parse(JSON.stringify(cur)));
        const fx0 = v.bars[0].cols[0]?.fx?.[0];
        if (fx0?.dead) {
          assert.equal(fx0.snap, undefined, 'validate must not leave snap on dead');
          assert.equal(fx0.nailClick, undefined, 'validate must not leave nailClick on dead');
          assert.equal(fx0.zone, undefined, 'validate must not leave zone on dead');
        }
        if (fx0?.zone === 'capo' || fx0?.zone === 'nut') {
          assert.equal(fx0.snap, undefined);
          assert.equal(fx0.tremolo, undefined);
          assert.equal(fx0.pitch, undefined);
          assert.equal(fx0.bend, undefined);
        }
        checked++;
      }
    }
    assert(checked >= 350, `Expected >=350 pairwise fuzz checks, got ${checked}`);

    // Contradictory raw set_note fx must be rejected atomically
    const badCombos = [
      { dead: true, snap: true },
      { dead: true, nailClick: true },
      { dead: true, zone: 'bridge' },
      { snap: true, harmonicType: 1 },
      { snap: true, tremolo: 3 },
      { zone: 'capo', bend: [[0, 0], [1, 200]] },
      { zone: 'nut', mute: true },
      { zone: 'capo', link: 'tap' },
      { zone: 'nut', slide: 2 },
      { zone: 'invalidZone' },
    ];
    for (const badFx of badCombos) {
      const rBad = patchBars(p, [{ op: 'set_note', bar: 1, tick: 0, s: 0, f: 12, len: 960, fx: badFx }]);
      assert.equal(rBad.ok, false, `Contradictory raw fx must fail: ${JSON.stringify(badFx)}`);
    }

    // R1-P2-10: Headless runtime bank proxy must generate events for ALL 4 SFX kinds including scrape
    const pHeadlessSfx = patchBars(createBlankScore({ title: 'HeadlessSfx', bars: 1, bpm: 100 }), [
      { op: 'set_technique', bar: 1, tick: 0, technique: 'golpe', value: 'finger' },
      { op: 'set_technique', bar: 1, tick: 960, technique: 'bodyBrush', value: { durTicks: 960 } },
      { op: 'set_technique', bar: 1, tick: 1920, technique: 'scrape', value: { direction: 'up', durTicks: 480 } },
      { op: 'set_technique', bar: 1, tick: 2880, technique: 'choke' },
    ]).project;
    const hEvs = core.arrangeAll(pHeadlessSfx, core.timing(pHeadlessSfx), 0);
    assert(hEvs.some(e => e.fx?.golpeHit), 'headless arrangeAll must emit golpeHit');
    assert(hEvs.some(e => e.fx?.bodyBrush), 'headless arrangeAll must emit bodyBrush');
    assert(hEvs.some(e => e.fx?.woundScrape), 'headless arrangeAll must emit woundScrape (scrape0..3 in proxy)');
    assert(hEvs.some(e => e.fx?.chokeHit), 'headless arrangeAll must emit chokeHit');

    // R1-P2-7 & R1-P2-8: Final planned events with resonate=true preserve nailClick pre-onset damping AND chime maxEnd
    {
      let pRes = createBlankScore({ title: 'ResNailChime', bars: 1, bpm: 100 });
      pRes.resonate = true;
      pRes.capo = 5; pRes.tracks[0].capo = 5;
      pRes = patchBars(pRes, [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 0, len: 960 },
        { op: 'set_note', bar: 1, tick: 960, s: 0, f: 0, len: 960, fx: { nailClick: true } },
        { op: 'set_note', bar: 1, tick: 1920, s: 1, f: 0, len: 960, fx: { zone: 'capo' } },
        { op: 'set_note', bar: 1, tick: 2880, s: 2, f: 0, len: 960, fx: { zone: 'nut' } },
      ]).project;
      const evs = core.arrangeAll(pRes, core.timing(pRes), 0);
      const str0Notes = evs.filter(e => e.s === 0 && !e.fx?.model).sort((a, z) => a.at - z.at);
      assert.equal(str0Notes.length, 2);
      const plantClick = evs.find(e => e.fx?.nailPlant);
      assert(plantClick, 'nailPlant event must be emitted');
      assert(str0Notes[0].end <= plantClick.at + 0.006 && str0Notes[0].end < str0Notes[1].at - 0.008,
        `R1-P2-7: nailClick must damp prior ringing note at plant (${plantClick.at.toFixed(4)}s), got prior.end=${str0Notes[0].end.toFixed(4)}s vs next.at=${str0Notes[1].at.toFixed(4)}s`);
      assert.equal(str0Notes[0].damp, 'damp', 'R1-P2-7: prior note damp reason must be damp');
      const capoChime = evs.find(e => e.s === 1 && e.fx?.wood228ChimeZone === 'capo');
      const nutChime = evs.find(e => e.s === 2 && e.fx?.wood228ChimeZone === 'nut');
      assert(capoChime && (capoChime.end - capoChime.at) <= 0.69, `R1-P2-8: behind-capo chime duration must stay <=0.68s with resonate=true, got ${(capoChime.end - capoChime.at).toFixed(3)}s`);
      assert(nutChime && (nutChime.end - nutChime.at) <= 0.43, `R1-P2-8: behind-nut chime duration must stay <=0.42s with resonate=true, got ${(nutChime.end - nutChime.at).toFixed(3)}s`);
    }
  }
  console.log('  PASS  Part 1 (Muted AM, chime physics, 400+ pairwise fuzz matrix & negative validation)');

  // -------------------------------------------------------------------------
  // PART 2: 3x GP7 Binary, MusicXML 4.0 & MIDI Round-Trips
  // -------------------------------------------------------------------------
  console.log('[Part 2] 3x GP7 binary, MusicXML 4.0 & MIDI round-trip fidelity');
  {
    let p = createBlankScore({ title: 'P2RoundTrip', bars: 3, bpm: 100 });
    p.withBody = true; p.tracks[0].withBody = true;
    const patchRes = patchBars(p, [
      // Bar 1: Muted AM (all dead AM↓, half-muted AM, palm-muted AM↓, palm-muted AM)
      { op: 'set_beat', bar: 1, tick: 0, len: 960, notes: [
        { s: 0, f: 0, fx: { dead: true } }, { s: 1, f: 0, fx: { dead: true } }, { s: 2, f: 0, fx: { dead: true } },
      ] },
      { op: 'set_technique', bar: 1, tick: 0, technique: 'amDown' },
      { op: 'set_beat', bar: 1, tick: 960, len: 960, notes: [
        { s: 0, f: 0, fx: { dead: true } }, { s: 5, f: 0 },
      ] },
      { op: 'set_technique', bar: 1, tick: 960, technique: 'am' },
      { op: 'set_beat', bar: 1, tick: 1920, len: 960, notes: [
        { s: 2, f: 2, fx: { mute: true } }, { s: 3, f: 2, fx: { mute: true } },
      ] },
      { op: 'set_technique', bar: 1, tick: 1920, technique: 'amDown' },
      { op: 'set_beat', bar: 1, tick: 2880, len: 960, notes: [
        { s: 0, f: 5, fx: { snap: true, nailClick: true, zone: 'bridge' } },
      ] },

      // Bar 2 (Capo 5): Behind-Capo chime, Behind-Nut chime, Bartok snap + explicit heavy accent
      { op: 'set_bar_meta', bar: 2, capo: 5 },
      { op: 'set_note', bar: 2, tick: 0, s: 0, f: 0, len: 960 },
      { op: 'set_technique', bar: 2, tick: 0, s: 0, technique: 'zone', value: 'capo' },
      { op: 'set_note', bar: 2, tick: 960, s: 1, f: 0, len: 960 },
      { op: 'set_technique', bar: 2, tick: 960, s: 1, technique: 'zone', value: 'nut' },
      { op: 'set_note', bar: 2, tick: 1920, s: 5, f: 3, len: 960 },
      { op: 'set_technique', bar: 2, tick: 1920, s: 5, technique: 'snap' },
      { op: 'set_technique', bar: 2, tick: 1920, s: 5, technique: 'heavyAccent' },

      // Bar 3 (Capo 0): Let Ring chord + Golpe finger/thumb + Choke + Brush (960) + Scrape ↓ & ↑
      { op: 'set_bar_meta', bar: 3, capo: 0 },
      { op: 'set_beat', bar: 3, tick: 0, len: 960, notes: [
        { s: 0, f: 0, fx: { writtenRing: true, hold: 'hold' } },
        { s: 5, f: 0, fx: { writtenRing: true, hold: 'hold' } },
      ] },
      { op: 'set_technique', bar: 3, tick: 0, technique: 'golpe', value: { stroke: 'finger', velocity: 88 } },
      { op: 'set_technique', bar: 3, tick: 480, technique: 'golpe', value: { stroke: 'thumb', velocity: 82 } },
      { op: 'set_technique', bar: 3, tick: 960, technique: 'choke', value: { velocity: 80 } },
      { op: 'set_technique', bar: 3, tick: 1920, technique: 'bodyBrush', value: { durTicks: 960, velocity: 76 } },
      { op: 'set_technique', bar: 3, tick: 2880, technique: 'scrape', value: { direction: 'down', durTicks: 480, velocity: 78 } },
      { op: 'set_technique', bar: 3, tick: 3360, technique: 'scrape', value: { direction: 'up', durTicks: 480, velocity: 74 } },
    ]);
    assert.equal(patchRes.ok, true, `P2 RT setup failed: ${JSON.stringify(patchRes.errors)}`);
    p = patchRes.project;

    // 2a. 3x GP7 binary round-trip
    const rt1 = gpRtOnce(p);
    const rt2 = gpRtOnce(rt1);
    const rt3 = gpRtOnce(rt2);
    assert.equal(rt1.tracks.length, 1, 'b.sfx on guitar track must NOT spawn a 2nd percussion track');
    assert.equal(rt3.tracks.length, 1, 'tracks.length must stay 1 across 3x GP7 RT');
    // Muted AM survived 3x RT
    assert.equal(rt3.bars[0].cols[0].am, true);
    assert.equal(rt3.bars[0].cols[0].mode, 'down');
    assert.equal(rt3.bars[0].cols[0].fx[0].dead, true);
    assert.equal(rt3.bars[0].cols[960].am, true);
    assert.equal(rt3.bars[0].cols[960].fx[0].dead, true);
    assert.equal(!!rt3.bars[0].cols[960].fx[5]?.dead, false);
    assert.equal(rt3.bars[0].cols[1920].am, true);
    assert.equal(rt3.bars[0].cols[1920].mode, 'down');
    assert.equal(rt3.bars[0].cols[1920].fx[2].mute, true);
    // P2 string-level fx survived 3x RT
    assert.equal(rt3.bars[0].cols[2880].fx[0].snap, true);
    assert.equal(rt3.bars[0].cols[2880].fx[0].nailClick, true);
    assert.equal(rt3.bars[0].cols[2880].fx[0].zone, 'bridge');
    assert.equal(rt3.bars[0].cols[2880].fx[0].accent || 0, 0, 'synthetic GP Heavy accent for snap must not leak as accent');
    assert.equal(rt3.bars[1].cols[0].fx[0].zone, 'capo');
    assert.equal(rt3.bars[1].cols[960].fx[1].zone, 'nut');
    assert.equal(rt3.bars[1].cols[1920].fx[5].snap, true);
    assert(rt3.bars[1].cols[1920].fx[5].accent >= 20, 'explicit snap + heavy accent must survive 3x GP7 RT');
    // P2 bar-level b.sfx survived 3x RT with zero token inflation
    assert.deepStrictEqual(rt1.bars[2].sfx, rt3.bars[2].sfx, 'b.sfx must be identical RT1 == RT3');
    assert.equal(rt3.bars[2].sfx.length, 6);
    assert.deepStrictEqual(rt3.bars[2].sfx.map(e => [e[0], e[1], e[3]]), [
      [0, 'golpe', 0],
      [480, 'golpe', 1],
      [960, 'choke', 0],
      [1920, 'brush', 0],
      [2880, 'scrape', 0],
      [3360, 'scrape', 1],
    ]);
    assert.equal(rt3.bars[2].sfx.find(e => e[1] === 'brush')[4], 960, 'brush durTicks preserved');
    assert(Object.values(rt3.bars[2].annotations || {}).every(t => !/(护板|擦箱|刮弦|切音|巴托克|甲触|弦区)/.test(t)), 'no canonical P2 tokens leaked to user annotations');
    // Overview & GP export warnings check
    const ov = getScoreOverview(rt3);
    assert(ov.barsSummary[0].techniques.includes('snap'));
    assert(ov.barsSummary[0].techniques.includes('nailClick'));
    assert(ov.barsSummary[0].techniques.includes('zone'));
    assert(ov.barsSummary[2].techniques.includes('golpe'));
    assert(ov.barsSummary[2].techniques.includes('bodyBrush'));
    assert(ov.barsSummary[2].techniques.includes('scrape'));
    assert(ov.barsSummary[2].techniques.includes('choke'));
    const warns = core.inspectGpExportWarnings(p);
    const warnList = Array.isArray(warns) ? warns : (warns?.items || warns?.warnings || []);
    assert(warnList.some(w => /Golpe|Body Brush|String Scrape|Audible Choke/.test(w.detailEn || w.detailZh || '')), `inspectGpExportWarnings must include P2 SFX notice: ${JSON.stringify(warnList)}`);

    // 2b. Verify 3rd-party GP native bt.golpe (without Genmu marker) STILL imports to b.hits 'tap'
    {
      const a = core.alphaTab, m = a.model;
      const sc3 = new m.Score();
      const mb = new m.MasterBar();
      mb.timeSignatureNumerator = 4; mb.timeSignatureDenominator = 4;
      sc3.addMasterBar(mb);
      const tr = new m.Track(); tr.ensureStaveCount(1);
      tr.staves[0].stringTuning.tunings = [64, 59, 55, 50, 45, 40];
      const barM = new m.Bar(); const v = new m.Voice(); const bt = new m.Beat();
      bt.duration = m.Duration.Quarter; bt.golpe = 1;
      const n = new m.Note(); n.string = 1; n.fret = 0; bt.addNote(n);
      v.addBeat(bt); barM.addVoice(v); tr.staves[0].addBar(barM); sc3.addTrack(tr);
      sc3.finish(new a.Settings());
      const imp3 = core.fromGPProject(sc3, { name: 'ThirdPartyGolpe' });
      assert((imp3.bars[0].hits || []).some(h => h[2] === 'tap'), '3rd-party bt.golpe must remain b.hits tap');
      assert.equal(imp3.bars[0].sfx, undefined, '3rd-party bt.golpe without Genmu marker must not enter b.sfx');
    }

    // 2c. MusicXML 4.0 round-trip
    {
      const xml = core.exportMusicXML(p);
      assert(xml.includes('<snap-pizzicato/>'), 'MusicXML must emit native <snap-pizzicato/>');
      assert(xml.includes('<golpe/>'), 'MusicXML must emit native <golpe/>');
      const mxmlRt = core.fromGPProject(
        core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(xml, 'utf8'), new core.alphaTab.Settings()),
        { name: 'P2Mxml' }
      );
      assert.equal(mxmlRt.bars[0].cols[0].am, true, 'MusicXML RT preserves Muted AM');
      assert.equal(mxmlRt.bars[0].cols[0].fx[0].dead, true, 'MusicXML RT preserves dead X on AM');
      assert.equal(mxmlRt.bars[0].cols[2880].fx[0].snap, true, 'MusicXML RT preserves snap');
      assert.equal(mxmlRt.bars[0].cols[2880].fx[0].nailClick, true, 'MusicXML RT preserves nailClick');
      assert.equal(mxmlRt.bars[0].cols[2880].fx[0].zone, 'bridge', 'MusicXML RT preserves zone=bridge');
      assert.equal(mxmlRt.bars[1].cols[0].fx[0].zone, 'capo', 'MusicXML RT preserves zone=capo');
      assert.equal(mxmlRt.bars[1].cols[960].fx[1].zone, 'nut', 'MusicXML RT preserves zone=nut');
      assert((mxmlRt.bars[2].sfx || []).some(e => e[1] === 'golpe'), 'MusicXML RT preserves golpe');
      assert((mxmlRt.bars[2].sfx || []).some(e => e[1] === 'brush'), 'MusicXML RT preserves brush');
      assert((mxmlRt.bars[2].sfx || []).some(e => e[1] === 'scrape'), 'MusicXML RT preserves scrape');
      assert((mxmlRt.bars[2].sfx || []).some(e => e[1] === 'choke'), 'MusicXML RT preserves choke');
    }

    // 2c-extra. Codex Round 1 regressions:
    //   R1-P1-1: SFX-only guitar track (single-track & multi-track) survives 3x GP7 & MusicXML RT
    //   R1-P1-2: Overlay SFX inside a whole note creates zero collision and preserves 3840-tick duration in GP7 & MusicXML
    //   R1-P2-5: All 4 accent levels on snap (ghost, none, normal=12, heavy=24) survive GP7 & MusicXML RT
    //   R1-P2-6: 5760-tick brush duration (> barLen) preserved through validate, GP7 & MusicXML RT
    //   R1-P2-11: Dedicated percussion track SFX survives GP7 & MusicXML RT
    {
      // R1-P1-1 single-track SFX-only
      for (const [tech, val] of [['golpe', 'finger'], ['bodyBrush', { durTicks: 960 }], ['scrape', 'up'], ['choke', true]]) {
        const pOnly = patchBars(createBlankScore({ title: 'SfxOnly', bars: 1, bpm: 100 }), [
          { op: 'set_technique', bar: 1, tick: 480, technique: tech, value: val },
        ]).project;
        const g1 = gpRtOnce(pOnly), g3 = gpRtOnce(gpRtOnce(g1));
        assert.equal(g3.tracks.length, 1, `R1-P1-1 single SFX-only (${tech}) must survive 3x GP7`);
        assert.equal(g3.bars[0].sfx.length, 1);
        assert.equal(g3.bars[0].sfx[0][0], 480);
        const xmlOnly = core.exportMusicXML(pOnly);
        const mxOnly = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(xmlOnly, 'utf8'), new core.alphaTab.Settings()), { name: 'MxOnly' });
        assert.equal(mxOnly.bars[0].sfx.length, 1, `R1-P1-1 single SFX-only (${tech}) must survive MusicXML`);
      }

      // R1-P1-1 multi-track (guitar + SFX-only guitar + dedicated percussion with SFX)
      let pMulti = createBlankScore({ title: 'MultiSfx', bars: 1, bpm: 100 });
      pMulti = patchBars(pMulti, [{ op: 'set_note', bar: 1, tick: 0, s: 0, f: 0, len: 3840 }]).project;
      const sfxGuitar = core.makeTrack('guitar', { id: 'tr_2', name: 'SFX Guitar', bars: [core.bar(4, 4)] });
      sfxGuitar.bars[0].sfx = [[480, 'golpe', 84, 0, 0]];
      const percTr = core.makeTrack('percussion', { id: 'tr_3', name: 'Body Perc', bars: [core.bar(4, 4)] });
      percTr.bars[0].hits = [[0, 76, 'tap', 3, 2]];
      percTr.bars[0].sfx = [[960, 'golpe', 88, 1, 0], [1920, 'brush', 78, 0, 960]];
      pMulti.tracks.push(sfxGuitar, percTr);
      core.syncActiveTrack(pMulti);
      const gm1 = gpRtOnce(pMulti), gm3 = gpRtOnce(gpRtOnce(gm1));
      assert.equal(gm3.tracks.length, 3, 'R1-P1-1 & R1-P2-11: multi-track guitar + SFX-only guitar + perc+SFX must keep all 3 tracks across 3x GP7');
      assert.equal(gm3.tracks[1].bars[0].sfx?.[0]?.[1], 'golpe', 'R1-P1-1: 2nd SFX-only guitar track kept');
      assert((gm3.tracks[2].bars[0].sfx || []).some(e => e[1] === 'golpe' && e[3] === 1), 'R1-P2-11: perc track golpe survived GP7');
      assert((gm3.tracks[2].bars[0].sfx || []).some(e => e[1] === 'brush' && e[4] === 960), 'R1-P2-11: perc track brush survived GP7');
      const mxMulti = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pMulti), 'utf8'), new core.alphaTab.Settings()), { name: 'MxMulti' });
      assert.equal(mxMulti.tracks.length, 3, 'R1-P1-1 & R1-P2-11: all 3 tracks must survive MusicXML');
      assert((mxMulti.tracks[2].bars[0].sfx || []).some(e => e[1] === 'golpe' && e[3] === 1), 'R1-P2-11: perc track golpe survived MusicXML');

      // R1-P1-2: Overlay SFX inside a whole note (tick 0 len 3840 + golpe at tick 480)
      const pOv = patchBars(createBlankScore({ title: 'OverlayWhole', bars: 1, bpm: 100 }), [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 0, len: 3840 },
        { op: 'set_technique', bar: 1, tick: 480, technique: 'golpe', value: 'finger' },
      ]).project;
      const inspOv = core.inspectRhythm(pOv.bars[0]);
      assert.equal((inspOv.collisions || []).length, 0, `R1-P1-2: overlay SFX inside whole note must not collide: ${JSON.stringify(inspOv)}`);
      const gOv1 = gpRtOnce(pOv);
      assert.equal(gOv1.bars[0].cols[0].fx[0].len, 3840, 'R1-P1-2: GP7 RT must preserve full 3840-tick whole note under overlay golpe');
      assert.equal(gOv1.bars[0].sfx?.[0]?.[0], 480, 'R1-P1-2: GP7 RT must preserve overlay golpe at tick 480');

      // R1-P2-5: All 4 accent states on snap (ghost=-20, none=0, normal=12, heavy=24)
      const pAcc = patchBars(createBlankScore({ title: 'SnapAccents', bars: 1, bpm: 100 }), [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960, fx: { snap: true, accent: -14 } },
        { op: 'set_note', bar: 1, tick: 960, s: 0, f: 3, len: 960, fx: { snap: true } },
        { op: 'set_note', bar: 1, tick: 1920, s: 0, f: 3, len: 960, fx: { snap: true, accent: 12 } },
        { op: 'set_note', bar: 1, tick: 2880, s: 0, f: 3, len: 960, fx: { snap: true, accent: 24 } },
      ]).project;
      const gAcc = gpRtOnce(pAcc);
      assert(gAcc.bars[0].cols[0].fx[0].snap && gAcc.bars[0].cols[0].fx[0].accent < -5, 'R1-P2-5: snap+ghost preserved');
      assert(gAcc.bars[0].cols[960].fx[0].snap && (gAcc.bars[0].cols[960].fx[0].accent || 0) === 0, 'R1-P2-5: snap+none preserved');
      assert(gAcc.bars[0].cols[1920].fx[0].snap && gAcc.bars[0].cols[1920].fx[0].accent === 12, `R1-P2-5: snap+normal accent=12 preserved, got ${gAcc.bars[0].cols[1920].fx[0].accent}`);
      assert(gAcc.bars[0].cols[2880].fx[0].snap && gAcc.bars[0].cols[2880].fx[0].accent >= 20, 'R1-P2-5: snap+heavy preserved');

      // R1-P2-6: 5760-tick brush duration (> barLen 3840) preserved across validate, GP7 & MusicXML
      const pLongBr = patchBars(createBlankScore({ title: 'LongBrush', bars: 1, bpm: 100 }), [
        { op: 'set_technique', bar: 1, tick: 0, technique: 'bodyBrush', value: { durTicks: 5760 } },
      ]).project;
      assert.equal(core.validate(JSON.parse(JSON.stringify(pLongBr))).bars[0].sfx[0][4], 5760);
      assert.equal(gpRtOnce(pLongBr).bars[0].sfx[0][4], 5760, 'R1-P2-6: 5760-tick brush preserved through GP7 RT');
      const mxLongBr = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pLongBr), 'utf8'), new core.alphaTab.Settings()), { name: 'MxLongBr' });
      assert.equal(mxLongBr.bars[0].sfx[0][4], 5760, 'R1-P2-6: 5760-tick brush preserved through MusicXML RT');

      // --- Codex Round 2 Regressions (R2-P1-1, R2-P1-2, R2-P2-1, R2-P2-2, R2-P2-3) ---
      // R2-P1-1: set_beat with explicit len + sfx overlay inside a whole note must not collide or shorten GP7 note
      const pR2Ov = patchBars(createBlankScore({ title: 'R2SetBeatOv', bars: 1, bpm: 100 }), [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 3840 },
        { op: 'set_beat', bar: 1, tick: 480, len: 480, sfx: ['golpe'] },
      ]).project;
      assert.equal((core.inspectRhythm(pR2Ov.bars[0]).collisions || []).length, 0, 'R2-P1-1: set_beat len+sfx overlay must have 0 collisions');
      const gR2Ov = gpRtOnce(pR2Ov);
      assert.equal(gR2Ov.bars[0].cols[0].fx[0].len, 3840, 'R2-P1-1: GP7 RT must keep 3840-tick whole note under set_beat len+sfx');
      assert.equal(gR2Ov.bars[0].sfx?.[0]?.[0], 480, 'R2-P1-1: GP7 RT must keep golpe at tick 480');
      const mxR2Ov = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pR2Ov), 'utf8'), new core.alphaTab.Settings()), { name: 'MxR2Ov' });
      assert.equal(mxR2Ov.bars[0].cols[0].fx[0].len, 3840, 'R2-P1-1: MusicXML RT must keep 3840-tick whole note');
      assert.equal(mxR2Ov.bars[0].sfx?.[0]?.[0], 480, 'R2-P1-1: MusicXML RT must keep golpe at tick 480');
      // Combined set_beat with hits + sfx + len on uncovered tick still writes explicit beat len
      const pR2Combo = patchBars(createBlankScore({ title: 'R2HitSfxCombo', bars: 1, bpm: 100 }), [
        { op: 'set_beat', bar: 1, tick: 480, len: 960, hits: ['pm'], sfx: ['golpe'] },
      ]).project;
      assert.equal(core.beatAt(pR2Combo.bars[0], 480)?.len, 960, 'R2-P1-1: set_beat with hits+sfx+len must still write explicit beat len');

      // R2-P1-2: Column-level mode='mute' <-> behind-capo/nut chime mutual exclusion + migration + validation
      const pR2Cm = patchBars(createBlankScore({ title: 'R2ColMuteChime', bars: 1, bpm: 100 }), [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 1920, mode: 'mute' },
        { op: 'set_note', bar: 1, tick: 0, s: 1, f: 5, len: 1920 },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'zone', value: 'nut' },
      ]).project;
      const cmCol = pR2Cm.bars[0].cols[0];
      assert.equal(cmCol.mode, 'pick', 'R2-P1-2: setting chime on mode=mute column must migrate column mode to pick');
      assert.equal(cmCol.fx[0].zone, 'nut', 'R2-P1-2: target string must receive nut chime');
      assert(!cmCol.fx[0].mute, 'R2-P1-2: chime string must not be muted');
      assert.equal(cmCol.fx[1].mute, true, 'R2-P1-2: sibling string in chord must preserve palm mute');
      core.validate(JSON.parse(JSON.stringify(pR2Cm)));
      const cmEvs = core.arrangeAll(pR2Cm, core.timing(pR2Cm), 0);
      const cmS0 = cmEvs.find(e => e.s === 0);
      const cmS1 = cmEvs.find(e => e.s === 1);
      assert(cmS0 && /^rh_0_/.test(cmS0.id), `R2-P1-2: s0 chime must plan harmonic sample, got ${cmS0?.id}`);
      assert(cmS1 && /^mu_/.test(cmS1.id), `R2-P1-2: s1 sibling must keep muted sample, got ${cmS1?.id}`);
      const gR2Cm = gpRtOnce(pR2Cm);
      assert.equal(gR2Cm.bars[0].cols[0].fx[0].zone, 'nut', 'R2-P1-2: GP7 RT must preserve nut chime after column mute migration');
      assert.equal(gR2Cm.bars[0].cols[0].fx[1].mute, true, 'R2-P1-2: GP7 RT must preserve sibling palm mute');
      const mxR2Cm = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pR2Cm), 'utf8'), new core.alphaTab.Settings()), { name: 'MxR2Cm' });
      assert.equal(mxR2Cm.bars[0].cols[0].fx[0].zone, 'nut', 'R2-P1-2: MusicXML RT must preserve nut chime');
      assert.equal(mxR2Cm.bars[0].cols[0].fx[1].mute, true, 'R2-P1-2: MusicXML RT must preserve sibling palm mute');
      // Reverse transition: switching column mode to mute clears chime zone
      const pR2Rev = patchBars(pR2Cm, [{ op: 'set_beat', bar: 1, tick: 0, mode: 'mute' }]).project;
      assert.equal(pR2Rev.bars[0].cols[0].mode, 'mute');
      assert.equal(pR2Rev.bars[0].cols[0].fx[0].zone, undefined, 'R2-P1-2: switching column mode to mute must clear nut chime');
      // validate() must reject raw contradictory mode='mute' + zone='nut'
      const badMuteChime = createBlankScore({ title: 'BadMuteChime', bars: 1, bpm: 100 });
      badMuteChime.bars[0].cols[0] = { mode: 'mute', v: 80, f: [3, null, null, null, null, null], fx: { 0: { len: 960, zone: 'nut' } } };
      let badMuteRejected = false;
      try { core.validate(badMuteChime); } catch { badMuteRejected = true; }
      assert(badMuteRejected, 'R2-P1-2: validate() must reject contradictory mode=mute + zone=nut');

      // R2-P2-1: H/P clears incompatible chime zone on source note & resolveFingers never exceeds maxEnd
      const pR2Hp = patchBars(createBlankScore({ title: 'R2HpChime', bars: 1, bpm: 100 }), [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960, fx: { zone: 'nut' } },
        { op: 'set_note', bar: 1, tick: 960, s: 0, f: 5, len: 960 },
        { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'hp' },
      ]).project;
      assert.equal(pR2Hp.bars[0].cols[0].fx[0].zone, undefined, 'R2-P2-1: hp must clear nut chime on source note');
      assert.equal(pR2Hp.bars[0].cols[960].fx[0].link, 'hammer', 'R2-P2-1: hp must establish hammer link');
      // Defense-in-depth: resolveFingers clamps even if a chime somehow precedes a linked note
      const pR2Cap = createBlankScore({ title: 'R2ChimeCap', bars: 1, bpm: 100 });
      pR2Cap.resonate = true;
      pR2Cap.bars[0].cols[0] = { mode: 'pick', v: 80, f: [3, null, null, null, null, null], fx: { 0: { len: 960, zone: 'nut' } } };
      pR2Cap.bars[0].cols[960] = { mode: 'pick', v: 80, f: [5, null, null, null, null, null], fx: { 0: { len: 960, link: 'hammer', legato: true } } };
      const capEv0 = core.arrangeAll(pR2Cap, core.timing(pR2Cap), 0).find(e => e.s === 0 && e.at < 0.2);
      assert(capEv0 && (capEv0.end - capEv0.at) <= 0.425, `R2-P2-1: resolveFingers must enforce chime maxEnd <=0.425s, got ${capEv0 ? (capEv0.end - capEv0.at).toFixed(4) : 'none'}`);

      // R2-P2-2: Adding SFX inside a written rest must not create rhythm collisions
      const pR2Rest = patchBars(createBlankScore({ title: 'R2RestSfx', bars: 1, bpm: 100 }), [
        { op: 'set_beat', bar: 1, tick: 0, rest: true, len: 3840 },
        { op: 'set_technique', bar: 1, tick: 480, technique: 'golpe' },
      ]).project;
      assert.equal((core.inspectRhythm(pR2Rest.bars[0]).collisions || []).length, 0, 'R2-P2-2: SFX inside written rest must have 0 collisions');
      const gR2Rest = gpRtOnce(pR2Rest);
      assert.equal(gR2Rest.bars[0].sfx?.[0]?.[0], 480, 'R2-P2-2: GP7 RT must preserve golpe at tick 480 inside rest');
      assert.equal((core.inspectRhythm(gR2Rest.bars[0]).collisions || []).length, 0, 'R2-P2-2: GP7 RT rest+SFX bar must have 0 collisions');

      // R2-P2-3: Standalone SFX at non-representable ticks (1, 137, 479) on guitar & percussion tracks
      for (const oddTick of [1, 137, 479]) {
        const pOddG = createBlankScore({ title: `OddG_${oddTick}`, bars: 1, bpm: 100 });
        pOddG.bars[0].sfx = [[oddTick, 'golpe', 84, 0, 0]];
        pOddG.bars[0].rhythm = [{ x: oddTick, len: 480, den: 8, dots: 0, tuplet: 0, rest: false, tie: false }];
        const gOddG = gpRtOnce(pOddG);
        assert.equal(gOddG.bars[0].sfx?.[0]?.[0], oddTick, `R2-P2-3: guitar standalone golpe at tick ${oddTick} drifted to ${gOddG.bars[0].sfx?.[0]?.[0]}`);
        assert.equal((gOddG.bars[0].hits || []).length, 0, `R2-P2-3: shifted guitar golpe at tick ${oddTick} must not spawn phantom tap hit`);
      }
      const pOddMulti = createBlankScore({ title: 'OddMultiTrack', bars: 1, bpm: 100 });
      pOddMulti.bars[0].sfx = [[137, 'choke', 82, 0, 0], [479, 'scrape', 78, 1, 480]];
      const oddPerc = core.makeTrack('percussion', { id: 'tr_odd_perc', name: 'Odd Perc', bars: [core.bar(4, 4)] });
      oddPerc.bars[0].sfx = [[137, 'golpe', 86, 1, 0], [479, 'brush', 76, 0, 480]];
      oddPerc.bars[0].rhythm = [{ x: 137, len: 480, den: 8, dots: 0, tuplet: 0, rest: false, tie: false }];
      pOddMulti.tracks.push(oddPerc);
      core.syncActiveTrack(pOddMulti);
      const gOddMulti = gpRtOnce(pOddMulti);
      assert(gOddMulti.tracks[0].bars[0].sfx?.some(e => e[0] === 137 && e[1] === 'choke'), 'R2-P2-3: guitar choke at tick 137 preserved');
      assert(gOddMulti.tracks[0].bars[0].sfx?.some(e => e[0] === 479 && e[1] === 'scrape'), 'R2-P2-3: guitar scrape at tick 479 preserved');
      assert(gOddMulti.tracks[1].bars[0].sfx?.some(e => e[0] === 137 && e[1] === 'golpe' && e[3] === 1), 'R2-P2-3: perc golpe at tick 137 preserved');
      assert(gOddMulti.tracks[1].bars[0].sfx?.some(e => e[0] === 479 && e[1] === 'brush'), 'R2-P2-3: perc brush at tick 479 preserved');

      // --- Codex Round 3 Regressions (R3-P1-1, R3-P1-2, R3-P2-1, R3-P2-2, R3-P2-3, R3-P2-4) ---
      // R3-P1-1: Parameterized whole-note & whole-rest overlays across omitted notes, notes:[], and hits+sfx
      const r3Variants = [
        { name: 'omitted-notes', op: { op: 'set_beat', bar: 1, tick: 480, len: 480, sfx: ['golpe'] } },
        { name: 'empty-notes', op: { op: 'set_beat', bar: 1, tick: 480, len: 480, notes: [], sfx: ['golpe'] } },
        { name: 'hits+sfx', op: { op: 'set_beat', bar: 1, tick: 480, len: 480, hits: ['pm'], sfx: ['golpe'] } },
      ];
      for (const v of r3Variants) {
        const pWN = patchBars(createBlankScore({ title: `R3WN_${v.name}`, bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 3840 },
          v.op,
        ]).project;
        assert.equal((core.inspectRhythm(pWN.bars[0]).collisions || []).length, 0, `R3-P1-1 (${v.name} on whole note): 0 collisions`);
        const gWN = gpRtOnce(pWN);
        assert.equal(gWN.bars[0].cols[0].fx[0].len, 3840, `R3-P1-1 (${v.name} on whole note): GP7 RT keeps 3840-tick note`);
        assert.equal(gWN.bars[0].sfx?.[0]?.[0], 480, `R3-P1-1 (${v.name} on whole note): GP7 RT keeps golpe at 480`);
        const mxWN = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pWN), 'utf8'), new core.alphaTab.Settings()), { name: 'MxR3WN' });
        assert.equal(mxWN.bars[0].cols[0].fx[0].len, 3840, `R3-P1-1 (${v.name} on whole note): MusicXML RT keeps 3840-tick note`);

        const pWR = patchBars(createBlankScore({ title: `R3WR_${v.name}`, bars: 1, bpm: 100 }), [
          { op: 'set_beat', bar: 1, tick: 0, rest: true, len: 3840 },
          v.op,
        ]).project;
        assert.equal((core.inspectRhythm(pWR.bars[0]).collisions || []).length, 0, `R3-P1-1 (${v.name} on whole rest): 0 collisions`);
        const gWR = gpRtOnce(pWR);
        assert.equal((core.inspectRhythm(gWR.bars[0]).collisions || []).length, 0, `R3-P1-1 (${v.name} on whole rest): GP7 RT 0 collisions`);
        assert.equal(gWR.bars[0].sfx?.[0]?.[0], 480, `R3-P1-1 (${v.name} on whole rest): GP7 RT keeps golpe at 480`);
      }

      // R3-P1-2: Off-grid standalone SFX ticks & off-grid len must NEVER shift subsequent pitched notes across 3x GP7 RT
      for (const oddT of [1, 17, 77, 137, 319, 479]) {
        const pDrift = patchBars(createBlankScore({ title: `R3Drift_${oddT}`, bars: 1, bpm: 100 }), [
          { op: 'set_beat', bar: 1, tick: oddT, len: 480, sfx: ['golpe'] },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 3, len: 960 },
        ]).project;
        const g1 = gpRtOnce(pDrift), g2 = gpRtOnce(g1), g3 = gpRtOnce(g2);
        assert.equal(g3.bars[0].sfx?.[0]?.[0], oddT, `R3-P1-2 (tick ${oddT}): 3x GP7 RT preserves SFX tick`);
        assert(g3.bars[0].cols[960] && g3.bars[0].cols[960].f[0] === 3, `R3-P1-2 (tick ${oddT}): pitched note at tick 960 drifted! cols=${Object.keys(g3.bars[0].cols)}`);
        assert.equal(g3.bars[0].cols[960].fx[0].len, 960, `R3-P1-2 (tick ${oddT}): pitched note length 960 preserved`);
      }
      const pOddLen = patchBars(createBlankScore({ title: 'R3OddLen', bars: 1, bpm: 100 }), [
        { op: 'set_beat', bar: 1, tick: 0, len: 137, sfx: ['golpe'] },
        { op: 'set_note', bar: 1, tick: 960, s: 0, f: 5, len: 960 },
      ]).project;
      const gOddLen = gpRtOnce(gpRtOnce(pOddLen));
      assert.equal(gOddLen.bars[0].sfx?.[0]?.[0], 0, 'R3-P1-2 (len 137): golpe at 0 preserved');
      assert(gOddLen.bars[0].cols[960] && gOddLen.bars[0].cols[960].f[0] === 5, 'R3-P1-2 (len 137): note at tick 960 did not drift');

      // R3-P2-1: Standalone non-choke SFX must NOT become string-stopping rests; explicit rest+SFX MUST keep stop
      const pRingSfx = patchBars(createBlankScore({ title: 'R3RingSfx', bars: 1, bpm: 100 }), [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
        { op: 'set_beat', bar: 1, tick: 960, len: 2880, sfx: ['brush'] },
      ]).project;
      const evNat = core.arrangeAll(pRingSfx, core.timing(pRingSfx), 0).find(e => e.s === 0);
      const gRing = gpRtOnce(gpRtOnce(pRingSfx));
      const mxRing = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pRingSfx), 'utf8'), new core.alphaTab.Settings()), { name: 'MxR3Ring' });
      const evGp = core.arrangeAll(gRing, core.timing(gRing), 0).find(e => e.s === 0);
      const evMx = core.arrangeAll(mxRing, core.timing(mxRing), 0).find(e => e.s === 0);
      assert.equal(gRing.bars[0].rhythm.find(r => r.x === 960)?.rest, false, 'R3-P2-1: GP7 standalone brush must stay rest=false');
      assert.equal(mxRing.bars[0].rhythm.find(r => r.x === 960)?.rest, false, 'R3-P2-1: MusicXML standalone brush must stay rest=false');
      assert(!(gRing.bars[0].stops || []).includes(960), 'R3-P2-1: GP7 standalone brush must not add stop at 960');
      assert(!(mxRing.bars[0].stops || []).includes(960), 'R3-P2-1: MusicXML standalone brush must not add stop at 960');
      assert(evGp && Math.abs(evGp.end - evNat.end) < 0.05 && !evGp.damp, `R3-P2-1: GP7 string sustain must match native (${evGp?.end?.toFixed(3)} vs ${evNat?.end?.toFixed(3)}, damp=${evGp?.damp})`);
      assert(evMx && Math.abs(evMx.end - evNat.end) < 0.05 && !evMx.damp, `R3-P2-1: MusicXML string sustain must match native (${evMx?.end?.toFixed(3)} vs ${evNat?.end?.toFixed(3)}, damp=${evMx?.damp})`);

      // Compound 2400-tick standalone brush (splits 1920+480) must also preserve sustain across 3x GP7 & MusicXML
      const pCompBrush = patchBars(createBlankScore({ title: 'R3CompBrush', bars: 1, bpm: 100 }), [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 1440 },
        { op: 'set_beat', bar: 1, tick: 1440, len: 2400, sfx: ['brush'] },
      ]).project;
      const gComp3 = gpRtOnce(gpRtOnce(gpRtOnce(pCompBrush)));
      const mxComp = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pCompBrush), 'utf8'), new core.alphaTab.Settings()), { name: 'MxCompBrush' });
      assert(!(gComp3.bars[0].stops || []).length, `R3-P2-1: 2400-tick compound brush GP7 3x must have no stops, got ${JSON.stringify(gComp3.bars[0].stops)}`);
      assert(!(mxComp.bars[0].stops || []).length, `R3-P2-1: 2400-tick compound brush MusicXML must have no stops, got ${JSON.stringify(mxComp.bars[0].stops)}`);
      assert(!gComp3.bars[0].annotations || !Object.values(gComp3.bars[0].annotations).includes('[续响]'), 'R3-P2-1: internal keep-ring marker must not leak into annotations');

      // Explicit written rest + SFX MUST preserve rest=true, b.stops, and string cutoff (~0.60s)
      const pRestStop = patchBars(createBlankScore({ title: 'R3RestStop', bars: 1, bpm: 100 }), [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
        { op: 'set_beat', bar: 1, tick: 960, rest: true, len: 2880 },
        { op: 'set_technique', bar: 1, tick: 960, technique: 'golpe' },
      ]).project;
      const gRestStop = gpRtOnce(pRestStop);
      const mxRestStop = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pRestStop), 'utf8'), new core.alphaTab.Settings()), { name: 'MxRestStop' });
      const evGpStop = core.arrangeAll(gRestStop, core.timing(gRestStop), 0).find(e => e.s === 0);
      const evMxStop = core.arrangeAll(mxRestStop, core.timing(mxRestStop), 0).find(e => e.s === 0);
      assert.equal(gRestStop.bars[0].rhythm.find(r => r.x === 960)?.rest, true, 'R3-P2-1: explicit rest+golpe must stay rest=true in GP7');
      assert((gRestStop.bars[0].stops || []).includes(960), 'R3-P2-1: explicit rest+golpe must keep b.stops=[960] in GP7');
      assert(evGpStop && evGpStop.damp === 'rest' && evGpStop.end < 0.65, `R3-P2-1: GP7 explicit rest+golpe must cut string at ~0.60s, got end=${evGpStop?.end} damp=${evGpStop?.damp}`);
      assert(evMxStop && evMxStop.damp === 'rest' && evMxStop.end < 0.65, `R3-P2-1: MusicXML explicit rest+golpe must cut string at ~0.60s, got end=${evMxStop?.end} damp=${evMxStop?.damp}`);
      // Ordinary user annotation '休止' on a non-SFX beat must be preserved untouched
      const pUserRestTxt = patchBars(createBlankScore({ title: 'R3UserRestTxt', bars: 1, bpm: 100 }), [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
        { op: 'set_beat', bar: 1, tick: 0, annotation: '休止' },
      ]).project;
      assert.equal(gpRtOnce(pUserRestTxt).bars[0].annotations?.[0], '休止', 'R3-P2-1: user prose "休止" without SFX must stay intact');

      // R3-P2-2: Direct fx.link via set_note and set_beat (same-bar & cross-bar) clears source chime
      const pDirNoteHp = patchBars(createBlankScore({ title: 'R3DirNoteHp', bars: 2, bpm: 100 }), [
        { op: 'set_note', bar: 1, tick: 2880, s: 0, f: 3, len: 960, fx: { zone: 'nut' } },
        { op: 'set_note', bar: 2, tick: 0, s: 0, f: 5, len: 960, fx: { link: 'hammer', legato: true } },
      ]).project;
      assert.equal(pDirNoteHp.bars[0].cols[2880].fx[0].zone, undefined, 'R3-P2-2: cross-bar direct set_note fx.link=hammer must clear source chime');
      const pDirBeatHp = patchBars(createBlankScore({ title: 'R3DirBeatHp', bars: 1, bpm: 100 }), [
        { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960, fx: { zone: 'nut' } },
        { op: 'set_beat', bar: 1, tick: 960, len: 960, notes: [{ s: 0, f: 5, fx: { link: 'hammer', legato: true } }] },
      ]).project;
      assert.equal(pDirBeatHp.bars[0].cols[0].fx[0].zone, undefined, 'R3-P2-2: direct set_beat fx.link=hammer must clear source chime');

      // R3-P2-3: Explicit incoming FX on set_note clears old incompatible chime instead of silently dropping
      for (const fxPatch of [{ mute: true }, { snap: true }, { tremolo: 1 }, { vib: true }]) {
        const pUpd = patchBars(createBlankScore({ title: 'R3ChimeOverride', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 3840, fx: { zone: 'nut' } },
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 3840, fx: fxPatch },
        ]).project;
        const stored = pUpd.bars[0].cols[0].fx[0];
        const key = Object.keys(fxPatch)[0];
        assert.equal(stored.zone, undefined, `R3-P2-3: incoming ${key} must clear prior nut chime`);
        assert.equal(stored[key], fxPatch[key], `R3-P2-3: incoming ${key} must be stored, got ${JSON.stringify(stored)}`);
      }

      // R3-P2-4: set_beat accepts zone:'normal' cleanly and passes final validation
      const pNormZone = patchBars(createBlankScore({ title: 'R3ZoneNormal', bars: 1, bpm: 100 }), [
        { op: 'set_beat', bar: 1, tick: 0, notes: [{ s: 0, f: 3, fx: { zone: 'normal' } }] },
      ]).project;
      assert.equal(pNormZone.bars[0].cols[0].fx[0].zone, undefined, 'R3-P2-4: set_beat zone="normal" must normalize to unset zone');

      // --- Codex Round 4 Regressions (R4-P1-1, R4-P1-2, R4-P2-1, R4-P2-2, R4-P2-3, R4-P2-4) ---
      // R4-P1-1: Combined off-grid hits + SFX (both off-grid tick 137 & off-grid len 137) must NOT drift pitched note at 960
      for (const [label, beatOp, expectedTick] of [
        ['tick137+hits', { op: 'set_beat', bar: 1, tick: 137, len: 480, hits: ['pm'], sfx: ['golpe'] }, 137],
        ['len137+hits', { op: 'set_beat', bar: 1, tick: 0, len: 137, hits: ['pm'], sfx: ['golpe'] }, 0],
      ]) {
        const pComb = patchBars(createBlankScore({ title: `R4Comb_${label}`, bars: 1, bpm: 100 }), [
          beatOp,
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 3, len: 960 },
        ]).project;
        const gComb3 = gpRtOnce(gpRtOnce(gpRtOnce(pComb)));
        assert.equal(gComb3.bars[0].sfx?.[0]?.[0], expectedTick, `R4-P1-1 (${label}): golpe tick preserved across 3x GP7 RT`);
        assert(gComb3.bars[0].cols[960] && gComb3.bars[0].cols[960].f[0] === 3, `R4-P1-1 (${label}): pitched note at 960 drifted! cols=${Object.keys(gComb3.bars[0].cols)}`);
        assert.equal(gComb3.bars[0].cols[960].fx[0].len, 960, `R4-P1-1 (${label}): pitched note len 960 preserved`);
      }

      // R4-P1-2: Native -> MusicXML -> GP7 x3 with off-grid SFX overlays (137, 479) must preserve subsequent pitched note at 960
      for (const ovTick of [137, 479]) {
        const pMxGp = patchBars(createBlankScore({ title: `R4MxGp_${ovTick}`, bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: ovTick, sfx: ['golpe'] },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 3, len: 960 },
        ]).project;
        const fromMx = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pMxGp), 'utf8'), new core.alphaTab.Settings()), { name: 'R4FromMx' });
        assert(fromMx.bars[0].cols[960], `R4-P1-2 (${ovTick}): MusicXML RT keeps second note at 960`);
        const toGp3 = gpRtOnce(gpRtOnce(gpRtOnce(fromMx)));
        assert(toGp3.bars[0].cols[960] && toGp3.bars[0].cols[960].f[0] === 3, `R4-P1-2 (${ovTick}): MusicXML->GP7 x3 drifted second note! cols=${Object.keys(toGp3.bars[0].cols)}`);
        assert.equal(toGp3.bars[0].cols[0].fx[0].len, 960, `R4-P1-2 (${ovTick}): MusicXML->GP7 x3 keeps first note len 960`);
        assert.equal(toGp3.bars[0].sfx?.[0]?.[0], ovTick, `R4-P1-2 (${ovTick}): MusicXML->GP7 x3 keeps golpe tick ${ovTick}`);
      }

      // R4-P2-1: Choke between slide/shift endpoints must cut source cleanly at ~0.30s and never join across choke
      for (const slideTech of ['slide', 'shift']) {
        const pChSlide = patchBars(createBlankScore({ title: `R4Choke_${slideTech}`, bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 5, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: slideTech, value: 2 },
          { op: 'set_technique', bar: 1, tick: 480, technique: 'choke' },
        ]).project;
        const evsCh = core.arrangeAll(pChSlide, core.timing(pChSlide), 0).filter(e => e.s === 0);
        assert.equal(evsCh.length, 2, `R4-P2-1 (${slideTech}): destination note after choke must remain an independent event (got ${evsCh.length})`);
        assert(evsCh[0].end <= 0.305 && evsCh[0].damp === 'damp', `R4-P2-1 (${slideTech}): source must end at choke <=0.305s with damp='damp', got end=${evsCh[0].end.toFixed(3)} damp=${evsCh[0].damp}`);
        assert(evsCh[1].at >= 0.59, `R4-P2-1 (${slideTech}): destination note starts at ~0.60s, got ${evsCh[1].at.toFixed(3)}`);
      }

      // R4-P2-2: Ordinary user annotations '休止' and '留音' must never collide with internal SFX rest/keepRing markers
      {
        // Case A: Standalone SFX + user annotation '休止' -> annotation preserved, no stop, sustain preserved
        const pAnnA = patchBars(createBlankScore({ title: 'R4AnnRestOnSfx', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: 960, len: 2880, sfx: ['golpe'], annotation: '休止' },
        ]).project;
        for (const [fmt, rt] of [
          ['GP7', gpRtOnce(gpRtOnce(pAnnA))],
          ['MusicXML', core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pAnnA), 'utf8'), new core.alphaTab.Settings()), { name: 'MxAnnA' })],
        ]) {
          assert.equal(rt.bars[0].annotations?.[960], '休止', `R4-P2-2 Case A (${fmt}): user annotation '休止' must survive on standalone SFX`);
          assert(!(rt.bars[0].stops || []).includes(960), `R4-P2-2 Case A (${fmt}): must not turn standalone SFX into stop`);
          const ev = core.arrangeAll(rt, core.timing(rt), 0).find(e => e.s === 0);
          assert(ev && ev.end > 1.45 && !ev.damp, `R4-P2-2 Case A (${fmt}): sustain must stay ~1.52s, got ${ev?.end}`);
        }
        // Case B: Genuine written rest + user annotation '留音' -> annotation preserved, stop preserved
        const pAnnB = patchBars(createBlankScore({ title: 'R4AnnKeepOnRest', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: 960, len: 2880, rest: true, annotation: '留音' },
        ]).project;
        for (const [fmt, rt] of [
          ['GP7', gpRtOnce(gpRtOnce(pAnnB))],
          ['MusicXML', core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pAnnB), 'utf8'), new core.alphaTab.Settings()), { name: 'MxAnnB' })],
        ]) {
          assert.equal(rt.bars[0].annotations?.[960], '留音', `R4-P2-2 Case B (${fmt}): user annotation '留音' must survive on written rest`);
          assert((rt.bars[0].stops || []).includes(960), `R4-P2-2 Case B (${fmt}): genuine written rest stop must survive`);
          const ev = core.arrangeAll(rt, core.timing(rt), 0).find(e => e.s === 0);
          assert(ev && ev.end < 0.65 && ev.damp === 'rest', `R4-P2-2 Case B (${fmt}): prior note must damp at ~0.60s, got ${ev?.end} damp=${ev?.damp}`);
        }
        // Case C: Explicit written rest + SFX + user annotation '休止' -> both annotation AND stop preserved
        const pAnnC = patchBars(createBlankScore({ title: 'R4AnnRestBoth', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: 960, len: 2880, rest: true, sfx: ['golpe'], annotation: '休止' },
        ]).project;
        const gAnnC = gpRtOnce(pAnnC);
        assert.equal(gAnnC.bars[0].annotations?.[960], '休止', 'R4-P2-2 Case C (GP7): user annotation preserved on rest+SFX');
        assert((gAnnC.bars[0].stops || []).includes(960), 'R4-P2-2 Case C (GP7): stop preserved on rest+SFX');
      }

      // R4-P2-3: Annotation inside sustained standalone SFX must NOT introduce phantom stops in MusicXML or GP7
      {
        const pMidAnn = patchBars(createBlankScore({ title: 'R4MidSfxAnn', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: 960, len: 2880, sfx: ['brush'] },
          { op: 'set_beat', bar: 1, tick: 1440, annotation: 'hello' },
        ]).project;
        const mxMid = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pMidAnn), 'utf8'), new core.alphaTab.Settings()), { name: 'MxMidAnn' });
        assert.equal(mxMid.bars[0].annotations?.[1440], 'hello', 'R4-P2-3 (MusicXML): mid-SFX annotation preserved');
        assert(!(mxMid.bars[0].stops || []).length, `R4-P2-3 (MusicXML): mid-SFX annotation must not add stops, got ${JSON.stringify(mxMid.bars[0].stops)}`);
        const evMidMx = core.arrangeAll(mxMid, core.timing(mxMid), 0).find(e => e.s === 0);
        assert(evMidMx && evMidMx.end > 1.45 && !evMidMx.damp, `R4-P2-3 (MusicXML): sustain preserved, got ${evMidMx?.end}`);
      }

      // R4-P2-4: Partial-bar standalone SFX (960 len 480) must NOT turn trailing unwritten gap (1440..3840) into damping stops in GP7
      {
        const pPartSfx = patchBars(createBlankScore({ title: 'R4PartialSfx', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: 960, len: 480, sfx: ['golpe'] },
        ]).project;
        const gPart3 = gpRtOnce(gpRtOnce(gpRtOnce(pPartSfx)));
        assert.equal(gPart3.bars[0].sfx?.[0]?.[0], 960, 'R4-P2-4: golpe preserved at 960 across 3x GP7 RT');
        assert(!(gPart3.bars[0].stops || []).length, `R4-P2-4: partial-bar SFX must not create trailing stops in GP7, got ${JSON.stringify(gPart3.bars[0].stops)}`);
        const evPart = core.arrangeAll(gPart3, core.timing(gPart3), 0).find(e => e.s === 0);
        assert(evPart && evPart.end > 1.45 && !evPart.damp, `R4-P2-4: GP7 3x sustain must match native ~1.52s, got ${evPart?.end} damp=${evPart?.damp}`);
      }

      // --- Codex Round 5 Regressions (R5-P1-1, R5-P1-2, R5-P2-1, R5-P2-2) ---
      // R5-P1-1: MusicXML -> GP7 leading & mid-bar off-grid rest gaps before standalone SFX must not drift pitched notes
      {
        const pLead = patchBars(createBlankScore({ title: 'R5LeadOffGrid', bars: 1, bpm: 100 }), [
          { op: 'set_beat', bar: 1, tick: 137, len: 480, sfx: ['golpe'] },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 3, len: 960 },
        ]).project;
        const mxLead = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pLead), 'utf8'), new core.alphaTab.Settings()), { name: 'R5MxLead' });
        const gpLead = gpRtOnce(gpRtOnce(mxLead));
        assert.equal(gpLead.bars[0].sfx?.[0]?.[0], 137, 'R5-P1-1 (leading): golpe stays at 137');
        assert(gpLead.bars[0].cols[960] && gpLead.bars[0].cols[960].f[0] === 3, `R5-P1-1 (leading): pitched note drifted from 960! cols=${Object.keys(gpLead.bars[0].cols)}`);

        const pMid = patchBars(createBlankScore({ title: 'R5MidOffGrid', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: 1097, len: 480, sfx: ['golpe'] },
          { op: 'set_note', bar: 1, tick: 1920, s: 0, f: 5, len: 960 },
        ]).project;
        const mxMid2 = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pMid), 'utf8'), new core.alphaTab.Settings()), { name: 'R5MxMid' });
        const gpMid2 = gpRtOnce(gpRtOnce(mxMid2));
        assert.equal(gpMid2.bars[0].sfx?.[0]?.[0], 1097, 'R5-P1-1 (mid-bar): golpe stays at 1097');
        assert(gpMid2.bars[0].cols[1920] && gpMid2.bars[0].cols[1920].f[0] === 5, `R5-P1-1 (mid-bar): second note drifted from 1920! cols=${Object.keys(gpMid2.bars[0].cols)}`);
      }

      // R5-P1-2: Finite 960-tick note with on-grid (480) & off-grid (137) SFX overlay as last pitched note must NOT extend to 3840 across MusicXML -> GP7
      for (const sfxT of [480, 137]) {
        const pFinOv = patchBars(createBlankScore({ title: `R5FinOv_${sfxT}`, bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: sfxT, sfx: ['golpe'] },
        ]).project;
        const mxFin = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pFinOv), 'utf8'), new core.alphaTab.Settings()), { name: 'R5MxFin' });
        const evMxFin = core.arrangeAll(mxFin, core.timing(mxFin), 0).find(e => e.s === 0);
        const gpFin = gpRtOnce(mxFin);
        assert.equal(gpFin.bars[0].cols[0].fx[0].len, 960, `R5-P1-2 (tick ${sfxT}): MusicXML->GP7 must keep finite 960-tick len, got ${gpFin.bars[0].cols[0].fx[0].len}`);
        const evGpFin = core.arrangeAll(gpFin, core.timing(gpFin), 0).find(e => e.s === 0);
        assert(evGpFin && evGpFin.end <= 0.65 && Math.abs(evGpFin.end - evMxFin.end) < 0.05, `R5-P1-2 (tick ${sfxT}): MusicXML->GP7 sustain must match finite MusicXML rest cutoff (${evGpFin?.end?.toFixed(3)} vs ${evMxFin?.end?.toFixed(3)})`);
      }

      // R5-P2-1: Near-boundary (950, 959) and coincident (960) chokes must cut both slide & shift cleanly and keep destination independent
      for (const slideTech of ['slide', 'shift']) {
        for (const chTick of [950, 959, 960]) {
          const pChEdge = patchBars(createBlankScore({ title: `R5Ch_${slideTech}_${chTick}`, bars: 1, bpm: 100 }), [
            { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
            { op: 'set_note', bar: 1, tick: 960, s: 0, f: 5, len: 960 },
            { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: slideTech, value: 2 },
            { op: 'set_technique', bar: 1, tick: chTick, technique: 'choke' },
          ]).project;
          const evsEdge = core.arrangeAll(pChEdge, core.timing(pChEdge), 0).filter(e => e.s === 0);
          const expectedMax = (chTick / 960) * 0.6 + 0.002;
          assert.equal(evsEdge.length, 2, `R5-P2-1 (${slideTech}@${chTick}): destination note must remain independent (got ${evsEdge.length})`);
          assert(evsEdge[0].end <= expectedMax && evsEdge[0].damp === 'damp', `R5-P2-1 (${slideTech}@${chTick}): source end=${evsEdge[0].end.toFixed(4)} damp=${evsEdge[0].damp} expected <=${expectedMax.toFixed(4)} & damp`);
        }
      }

      // R5-P2-2: Ordinary annotation on a tied beat (tick 480) must survive MusicXML -> GP7
      {
        const pTieAnn = patchBars(createBlankScore({ title: 'R5TieAnn', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: 480, annotation: 'hello' },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 3, len: 960 },
        ]).project;
        const mxTieAnn = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pTieAnn), 'utf8'), new core.alphaTab.Settings()), { name: 'R5MxTieAnn' });
        const gpTieAnn = gpRtOnce(mxTieAnn);
        assert.equal(gpTieAnn.bars[0].annotations?.[480], 'hello', 'R5-P2-2: annotation on tied beat 480 must survive MusicXML -> GP7');
      }

      // --- Codex Round 6 Regressions (R6-P1-1, R6-P1-2, R6-P2-1, R6-P2-2, R6-P2-3) ---
      // R6-P1-1: Off-grid SFX inside an explicit written rest (137, 959) across MusicXML -> GP7 must NOT drift pitched note at 960
      for (const restSfxT of [137, 480, 959]) {
        const pRestOff = patchBars(createBlankScore({ title: `R6RestOff_${restSfxT}`, bars: 1, bpm: 100 }), [
          { op: 'set_beat', bar: 1, tick: 0, rest: true, len: 960 },
          { op: 'set_beat', bar: 1, tick: restSfxT, sfx: ['golpe'] },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 3, len: 960 },
        ]).project;
        const mxRestOff = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pRestOff), 'utf8'), new core.alphaTab.Settings()), { name: 'R6MxRestOff' });
        const gpRestOff = gpRtOnce(gpRtOnce(mxRestOff));
        assert.equal(gpRestOff.bars[0].sfx?.[0]?.[0], restSfxT, `R6-P1-1 (${restSfxT}): golpe tick preserved`);
        assert(gpRestOff.bars[0].cols[960] && gpRestOff.bars[0].cols[960].f[0] === 3, `R6-P1-1 (${restSfxT}): note at 960 drifted! cols=${Object.keys(gpRestOff.bars[0].cols)}`);
        assert((gpRestOff.bars[0].stops || []).includes(0), `R6-P1-1 (${restSfxT}): explicit written rest stop at 0 preserved`);
      }

      // R6-P1-2 & R6-P2-2: Non-representable / one-sided annotations on tied beats (90, 137, 930, 959, with & without golpe) must preserve BOTH text AND exact timing (0 drift)
      for (const [annT, withGolpe] of [[90, false], [137, false], [137, true], [930, false], [959, false]]) {
        const ops = [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          withGolpe
            ? { op: 'set_beat', bar: 1, tick: annT, sfx: ['golpe'], annotation: 'hello' }
            : { op: 'set_beat', bar: 1, tick: annT, annotation: 'hello' },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 3, len: 960 },
        ];
        const pOffAnn = patchBars(createBlankScore({ title: `R6OffAnn_${annT}_${withGolpe}`, bars: 1, bpm: 100 }), ops).project;
        const mxOffAnn = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pOffAnn), 'utf8'), new core.alphaTab.Settings()), { name: 'R6MxOffAnn' });
        const gpOffAnn = gpRtOnce(gpRtOnce(mxOffAnn));
        assert.equal(gpOffAnn.bars[0].cols[0].fx[0].len, 960, `R6-P1-2 (${annT}): first note len stays 960`);
        assert(gpOffAnn.bars[0].cols[960] && gpOffAnn.bars[0].cols[960].f[0] === 3, `R6-P1-2 (${annT}): second note stays at 960 (cols=${Object.keys(gpOffAnn.bars[0].cols)})`);
        assert.equal(gpOffAnn.bars[0].annotations?.[annT], 'hello', `R6-P2-2 (${annT}): annotation preserved at exact tick ${annT}`);
        if (withGolpe) assert.equal(gpOffAnn.bars[0].sfx?.[0]?.[0], annT, `R6-P2-2 (${annT}+golpe): golpe also preserved`);
      }

      // R6-P2-1: Choked legato slide destination must clear fx.glideIn and keep full non-glideIn attack gain
      for (const chTick of [480, 950, 959, 960]) {
        const pChGlide = patchBars(createBlankScore({ title: `R6ChGlide_${chTick}`, bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 5, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'slide', value: 2 },
          { op: 'set_technique', bar: 1, tick: chTick, technique: 'choke' },
        ]).project;
        const pChShift = patchBars(createBlankScore({ title: `R6ChShift_${chTick}`, bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 5, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'shift', value: 2 },
          { op: 'set_technique', bar: 1, tick: chTick, technique: 'choke' },
        ]).project;
        const evSlide = core.arrangeAll(pChGlide, core.timing(pChGlide), 0).filter(e => e.s === 0);
        const evShift = core.arrangeAll(pChShift, core.timing(pChShift), 0).filter(e => e.s === 0);
        assert.equal(evSlide.length, 2, `R6-P2-1 (tick ${chTick}): slide destination must stay independent`);
        assert(!evSlide[1].fx?.glideIn, `R6-P2-1 (tick ${chTick}): choked slide destination must have fx.glideIn=false`);
        assert(Math.abs(evSlide[1].gain - evShift[1].gain) < 0.05, `R6-P2-1 (tick ${chTick}): choked slide destination gain (${evSlide[1].gain.toFixed(4)}) must match independent shift gain (${evShift[1].gain.toFixed(4)})`);
      }

      // R6-P2-3: Mid-bar off-grid SFX after short <240-tick gap (960..1097) must NOT add damping stop at 960 across MusicXML -> GP7
      {
        const pMidSustain = patchBars(createBlankScore({ title: 'R6MidSustain', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: 1097, len: 480, sfx: ['golpe'] },
          { op: 'set_note', bar: 1, tick: 1920, s: 0, f: 5, len: 960 },
        ]).project;
        const evOrig = core.arrangeAll(pMidSustain, core.timing(pMidSustain), 0).find(e => e.s === 0);
        const mxMidS = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pMidSustain), 'utf8'), new core.alphaTab.Settings()), { name: 'R6MxMidS' });
        const gpMidS = gpRtOnce(gpRtOnce(mxMidS));
        const evGpMidS = core.arrangeAll(gpMidS, core.timing(gpMidS), 0).find(e => e.s === 0);
        assert(!(gpMidS.bars[0].stops || []).includes(960), `R6-P2-3: short <240-tick gap before off-grid golpe must not add stop at 960, stops=${JSON.stringify(gpMidS.bars[0].stops)}`);
        assert(evGpMidS && Math.abs(evGpMidS.end - evOrig.end) < 0.05 && evGpMidS.damp === 'replace', `R6-P2-3: first note sustain must match native (${evGpMidS?.end?.toFixed(3)} ${evGpMidS?.damp} vs ${evOrig?.end?.toFixed(3)} ${evOrig?.damp})`);
      }

      // --- Codex Round 7 Regressions (R7-P1-1, R7-P2-1, R7-P2-2, R7-P2-3) ---
      // R7-P1-1: Standalone annotated off-grid SFX (90, 137, 930, 959) across MusicXML -> GP7 must preserve SFX, annotation & pitched note at 960 (0 drift)
      for (const oddSfxAnnT of [90, 137, 930, 959]) {
        const pSa = patchBars(createBlankScore({ title: `R7Sa_${oddSfxAnnT}`, bars: 1, bpm: 100 }), [
          { op: 'set_beat', bar: 1, tick: oddSfxAnnT, sfx: ['golpe'], annotation: 'hello' },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 3, len: 960 },
        ]).project;
        const mxSa = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pSa), 'utf8'), new core.alphaTab.Settings()), { name: 'R7MxSa' });
        const gpSa = gpRtOnce(gpRtOnce(mxSa));
        assert.equal(gpSa.bars[0].sfx?.[0]?.[0], oddSfxAnnT, `R7-P1-1 (${oddSfxAnnT}): golpe tick preserved`);
        assert.equal(gpSa.bars[0].annotations?.[oddSfxAnnT], 'hello', `R7-P1-1 (${oddSfxAnnT}): annotation tick preserved`);
        assert(gpSa.bars[0].cols[960] && gpSa.bars[0].cols[960].f[0] === 3, `R7-P1-1 (${oddSfxAnnT}): pitched note at 960 drifted! cols=${Object.keys(gpSa.bars[0].cols)}`);
      }

      // R7-P2-1: Direct GP7 export (without MusicXML) of mid-bar short gap + off-grid SFX (1050, 1097, 1150, 1199) must NOT add damping stop at 960
      for (const sfxMidT of [1050, 1097, 1150, 1199]) {
        const pDirGp = patchBars(createBlankScore({ title: `R7DirGp_${sfxMidT}`, bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: sfxMidT, len: 480, sfx: ['golpe'] },
          { op: 'set_note', bar: 1, tick: 1920, s: 0, f: 5, len: 960 },
        ]).project;
        const evNatDir = core.arrangeAll(pDirGp, core.timing(pDirGp), 0).find(e => e.s === 0);
        const gpDir = gpRtOnce(gpRtOnce(pDirGp));
        const evGpDir = core.arrangeAll(gpDir, core.timing(gpDir), 0).find(e => e.s === 0);
        assert(!(gpDir.bars[0].stops || []).includes(960), `R7-P2-1 (${sfxMidT}): direct GP7 must not add stop at 960, stops=${JSON.stringify(gpDir.bars[0].stops)}`);
        assert(evGpDir && Math.abs(evGpDir.end - evNatDir.end) < 0.05 && evGpDir.damp === 'replace', `R7-P2-1 (${sfxMidT}): direct GP7 sustain (${evGpDir?.end?.toFixed(3)} ${evGpDir?.damp}) must match native (${evNatDir?.end?.toFixed(3)} ${evNatDir?.damp})`);
      }

      // R7-P2-2: Representable SFX shortly after written rest start (rest 960..1920, golpe at 1080) must preserve damping stop at 960 across GP7, MusicXML & MusicXML->GP7
      {
        const pRestSplit = patchBars(createBlankScore({ title: 'R7RestSplit', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: 960, rest: true, len: 960 },
          { op: 'set_beat', bar: 1, tick: 1080, sfx: ['golpe'] },
          { op: 'set_note', bar: 1, tick: 1920, s: 0, f: 5, len: 960 },
        ]).project;
        const gpRs = gpRtOnce(pRestSplit);
        const mxRs = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pRestSplit), 'utf8'), new core.alphaTab.Settings()), { name: 'R7MxRs' });
        const mxGpRs = gpRtOnce(mxRs);
        for (const [label, rt] of [['GP7', gpRs], ['MusicXML', mxRs], ['MusicXML->GP7', mxGpRs]]) {
          assert((rt.bars[0].stops || []).includes(960), `R7-P2-2 (${label}): written rest stop must stay at 960, got ${JSON.stringify(rt.bars[0].stops)}`);
          const ev = core.arrangeAll(rt, core.timing(rt), 0).find(e => e.s === 0);
          assert(ev && ev.end <= 0.605 && ev.damp === 'rest', `R7-P2-2 (${label}): first note must damp at 0.600s, got ${ev?.end?.toFixed(3)} ${ev?.damp}`);
        }
      }

      // R7-P2-3: Choke shortly after spread 6-string strum (tick 60) or humanized legato slide destination (tick 965) must silence ALL earlier-beat strings
      {
        const pStrumCh = patchBars(createBlankScore({ title: 'R7StrumChoke', bars: 1, bpm: 100 }), [
          { op: 'set_beat', bar: 1, tick: 0, len: 960, mode: 'down', notes: [0, 1, 2, 3, 4, 5].map(s => ({ s, f: 3 })) },
          { op: 'set_technique', bar: 1, tick: 60, technique: 'choke' },
        ]).project;
        const strumEvs = core.arrangeAll(pStrumCh, core.timing(pStrumCh), 0).filter(e => e.s < 6);
        assert.equal(strumEvs.length, 6);
        for (const se of strumEvs) {
          assert(se.gain === 0 || se.end <= 0.042, `R7-P2-3 (strum s=${se.s}): delayed strum string leaked past choke! at=${se.at.toFixed(4)} end=${se.end.toFixed(4)} gain=${se.gain}`);
        }

        const pSlide965 = patchBars(createBlankScore({ title: 'R7SlideChoke965', bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 5, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'slide', value: 2 },
          { op: 'set_technique', bar: 1, tick: 965, technique: 'choke' },
        ]).project;
        const s965Evs = core.arrangeAll(pSlide965, core.timing(pSlide965), 0).filter(e => e.s === 0);
        for (const se of s965Evs) {
          assert(se.gain === 0 || se.end <= 0.610, `R7-P2-3 (slide@965): note leaked past choke at 0.603s! at=${se.at.toFixed(4)} end=${se.end.toFixed(4)} gain=${se.gain}`);
        }
      }

      // --- Codex Round 8 Regressions (R8-P2-1, R8-P2-2, R8-P2-3) ---
      // R8-P2-1: Delayed muted strokes (dead, palmMute, Muted AM) after choke at tick 60 must remain chokeSuppressed with gain===0 and no palmTarget
      for (const [mLabel, noteFx, extraOps] of [
        ['dead', { dead: true }, []],
        ['palmMute', { mute: true }, []],
        ['mutedAM', { dead: true }, [{ op: 'set_technique', bar: 1, tick: 0, technique: 'amDown' }]],
      ]) {
        const pMCh = patchBars(createBlankScore({ title: `R8MuteChoke_${mLabel}`, bars: 1, bpm: 100 }), [
          { op: 'set_beat', bar: 1, tick: 0, len: 960, mode: 'down', notes: [0, 1, 2, 3, 4, 5].map(s => ({ s, f: 3, fx: noteFx })) },
          ...extraOps,
          { op: 'set_technique', bar: 1, tick: 60, technique: 'choke' },
        ]).project;
        const mEvs = core.arrangeAll(pMCh, core.timing(pMCh), 0).filter(e => e.s < 6);
        assert.equal(mEvs.length, 6, `R8-P2-1 (${mLabel}): 6 string events expected`);
        for (const me of mEvs) {
          if (me.at >= 0.0365) {
            assert.equal(me.chokeSuppressed, true, `R8-P2-1 (${mLabel} s=${me.s}): delayed string must stay chokeSuppressed`);
            assert.equal(me.gain, 0, `R8-P2-1 (${mLabel} s=${me.s}): delayed string gain must stay 0, got ${me.gain}`);
            assert.equal(me.fx?.palmTarget, undefined, `R8-P2-1 (${mLabel} s=${me.s}): delayed string must not keep palmTarget`);
          } else {
            assert(me.end <= 0.042, `R8-P2-1 (${mLabel} s=${me.s}): pre-choke string must stop at choke, got end=${me.end.toFixed(4)}`);
          }
        }
      }

      // R8-P2-2: Choke AFTER a valid legato slide destination (ticks 1440, 1800, 2400) must keep 1 continuous slide voice ending at choke
      for (const postChT of [1440, 1800, 2400]) {
        const pPostSlide = patchBars(createBlankScore({ title: `R8PostSlide_${postChT}`, bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 5, len: 960 },
          { op: 'set_technique', bar: 1, tick: 0, s: 0, technique: 'slide', value: 2 },
          { op: 'set_technique', bar: 1, tick: postChT, technique: 'choke' },
        ]).project;
        const psEvs = core.arrangeAll(pPostSlide, core.timing(pPostSlide), 0).filter(e => e.s === 0);
        const expectedCut = (postChT / 960) * 0.6;
        assert.equal(psEvs.length, 1, `R8-P2-2 (choke@${postChT}): must remain 1 continuous slide voice, got ${psEvs.length}`);
        assert(Math.abs(psEvs[0].end - expectedCut) < 0.01 && psEvs[0].damp === 'damp', `R8-P2-2 (choke@${postChT}): continuous slide must cut at ${expectedCut.toFixed(3)}s, got end=${psEvs[0].end.toFixed(3)} damp=${psEvs[0].damp}`);
      }

      // R8-P2-3: Literal user annotations matching SFX marker names ('护板', '擦箱', '刮弦↑', '切音止弦') must NOT turn into executable SFX
      for (const litTok of ['护板', '擦箱', '刮弦↑', '切音止弦']) {
        const pLit = patchBars(createBlankScore({ title: `R8Lit_${litTok}`, bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
          { op: 'set_beat', bar: 1, tick: 0, annotation: litTok },
        ]).project;
        const gpLit = gpRtOnce(gpRtOnce(pLit));
        const mxLit = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pLit), 'utf8'), new core.alphaTab.Settings()), { name: 'R8MxLit' });
        assert.equal(gpLit.bars[0].annotations?.[0], litTok, `R8-P2-3 GP7 (${litTok}): literal annotation preserved`);
        assert(!(gpLit.bars[0].sfx || []).length, `R8-P2-3 GP7 (${litTok}): must not synthesize SFX, got ${JSON.stringify(gpLit.bars[0].sfx)}`);
        assert.equal(mxLit.bars[0].annotations?.[0], litTok, `R8-P2-3 MusicXML (${litTok}): literal annotation preserved`);
        assert(!(mxLit.bars[0].sfx || []).length, `R8-P2-3 MusicXML (${litTok}): must not synthesize SFX, got ${JSON.stringify(mxLit.bars[0].sfx)}`);
      }
      // Also literal '切音止弦' annotation combined with real off-grid golpe at tick 137 across MusicXML -> GP7
      {
        const pLitCombo = patchBars(createBlankScore({ title: 'R8LitCombo', bars: 1, bpm: 100 }), [
          { op: 'set_beat', bar: 1, tick: 137, sfx: ['golpe'], annotation: '切音止弦' },
          { op: 'set_note', bar: 1, tick: 960, s: 0, f: 3, len: 960 },
        ]).project;
        const mxLC = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pLitCombo), 'utf8'), new core.alphaTab.Settings()), { name: 'R8MxLC' });
        const gpLC = gpRtOnce(mxLC);
        for (const [lbl, rt] of [['MusicXML', mxLC], ['MusicXML->GP7', gpLC]]) {
          assert.equal(rt.bars[0].annotations?.[137], '切音止弦', `R8-P2-3 combo (${lbl}): literal annotation preserved at 137`);
          assert.equal((rt.bars[0].sfx || []).length, 1, `R8-P2-3 combo (${lbl}): only real golpe, no phantom choke! sfx=${JSON.stringify(rt.bars[0].sfx)}`);
          assert.equal(rt.bars[0].sfx[0][1], 'golpe');
        }
      }

      // --- Codex Round 9 Regressions (R9-P2-2, R9-P2-3; R9-P2-1 resonanceTrack PCM diff runs in Part 4 browser) ---
      // R9-P2-2: String-attack-derived s:6 transients (snapCrack, chime pick texture, nailPlant) must inherit chokeSuppressed,
      // while independent bar-level SFX (golpeHit, chokeHit) remain intact and audible
      {
        const pAuxCh = patchBars(createBlankScore({ title: 'R9AuxChoke', bars: 1, bpm: 100 }), [
          {
            op: 'set_beat',
            bar: 1,
            tick: 0,
            len: 960,
            mode: 'down',
            notes: [
              { s: 0, f: 3, fx: { snap: true } },
              { s: 1, f: 0, fx: { zone: 'nut' } },
              { s: 2, f: 3, fx: { nailClick: true } },
              { s: 3, f: 3 },
              { s: 4, f: 3 },
              { s: 5, f: 3 },
            ],
          },
          { op: 'set_technique', bar: 1, tick: 0, technique: 'golpe' },
          { op: 'set_technique', bar: 1, tick: 60, technique: 'choke' },
        ]).project;
        const auxEvs = core.arrangeAll(pAuxCh, core.timing(pAuxCh), 0);
        const s0Main = auxEvs.find(e => e.s === 0);
        const snapEv = auxEvs.find(e => e.s === 6 && e.fx?.snapCrack);
        const s1Main = auxEvs.find(e => e.s === 1);
        const chimeTex = auxEvs.find(e => e.s === 6 && e.sourceEvent === s1Main);
        const s2Main = auxEvs.find(e => e.s === 2);
        const nailEv = auxEvs.find(e => e.s === 6 && e.fx?.nailPlant);
        const golpeEv = auxEvs.find(e => e.s === 6 && e.fx?.golpeHit);
        const chokeEv = auxEvs.find(e => e.s === 6 && e.fx?.chokeHit);
        assert(s0Main?.chokeSuppressed && s0Main.gain === 0, 'R9-P2-2: s=0 main note must be chokeSuppressed');
        assert(snapEv && snapEv.chokeSuppressed === true && snapEv.gain === 0, `R9-P2-2: snapCrack must be chokeSuppressed with gain=0, got suppressed=${snapEv?.chokeSuppressed} gain=${snapEv?.gain}`);
        assert(s1Main?.chokeSuppressed && chimeTex?.chokeSuppressed === true && chimeTex.gain === 0, `R9-P2-2: chime texture must be chokeSuppressed, got suppressed=${chimeTex?.chokeSuppressed} gain=${chimeTex?.gain}`);
        assert(s2Main?.chokeSuppressed && nailEv?.chokeSuppressed === true && nailEv.gain === 0, `R9-P2-2: nailPlant for suppressed s=2 must be chokeSuppressed, got suppressed=${nailEv?.chokeSuppressed} gain=${nailEv?.gain}`);
        assert(golpeEv && !golpeEv.chokeSuppressed && golpeEv.gain > 0, 'R9-P2-2: independent bar-level golpeHit must stay audible');
        assert(chokeEv && !chokeEv.chokeSuppressed && chokeEv.gain > 0, 'R9-P2-2: independent bar-level chokeHit must stay audible');
      }

      // R9-P2-3: MusicXML bar.name matching literal SFX markers ('护板', '擦箱', '刮弦↑', '切音止弦') must NOT synthesize SFX
      for (const barName of ['护板', '擦箱', '刮弦↑', '切音止弦', 'intro', 'Am7']) {
        const pName = patchBars(createBlankScore({ title: `R9BarName_${barName}`, bars: 1, bpm: 100 }), [
          { op: 'set_note', bar: 1, tick: 0, s: 0, f: 3, len: 960 },
        ]).project;
        pName.bars[0].name = barName;
        pName.tracks[0].bars[0].name = barName;
        const mxName = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pName), 'utf8'), new core.alphaTab.Settings()), { name: 'R9MxName' });
        const gpName = gpRtOnce(mxName);
        for (const [lbl, rt] of [['MusicXML', mxName], ['MusicXML->GP7', gpName]]) {
          assert(!(rt.bars[0].sfx || []).length, `R9-P2-3 (${lbl}, bar.name="${barName}"): must not synthesize SFX, got ${JSON.stringify(rt.bars[0].sfx)}`);
          const keptText = rt.bars[0].name || rt.bars[0].annotations?.[0] || '';
          assert.equal(keptText, barName, `R9-P2-3 (${lbl}, bar.name="${barName}"): literal text corrupted to "${keptText}"`);
        }
      }

      // --- Codex Round 10 Regressions (R10-P2-1, R10-P2-2) ---
      // R10-P2-1: Multi-voice MusicXML chord (tremolo on s:0 forces voice split) must preserve s:1 P2 techniques (nut, bridge, snap, nailClick)
      for (const [label, fx1, check] of [
        ['zone:nut', { zone: 'nut' }, fx => fx?.zone === 'nut'],
        ['zone:bridge', { zone: 'bridge' }, fx => fx?.zone === 'bridge'],
        ['snap', { snap: true }, fx => fx?.snap === true && (!fx.accent || fx.accent === 0)],
        ['nailClick', { nailClick: true }, fx => fx?.nailClick === true],
      ]) {
        const pMv = patchBars(createBlankScore({ title: `R10Mv_${label}`, bars: 1, bpm: 100 }), [{
          op: 'set_beat',
          bar: 1,
          tick: 0,
          len: 960,
          notes: [
            { s: 0, f: 2, fx: { tremolo: 2 } },
            { s: 1, f: 0, fx: fx1 },
          ],
        }]).project;
        const mxMv = core.fromGPProject(core.alphaTab.importer.ScoreLoader.loadScoreFromBytes(Buffer.from(core.exportMusicXML(pMv), 'utf8'), new core.alphaTab.Settings()), { name: 'R10MxMv' });
        const cMv = mxMv.bars[0].cols[0];
        assert(cMv && cMv.fx?.[0]?.tremolo === 2, `R10-P2-1 (${label}): voice-1 tremolo lost`);
        assert(check(cMv.fx?.[1]), `R10-P2-1 (${label}): voice-2 companion P2 technique lost on MusicXML RT! fx[1]=${JSON.stringify(cMv.fx?.[1])}`);
      }
    }

    // 2d. MIDI export binary checks (short-string chime MIDI pitch, choke truncation, Ch 10 SFX)
    {
      const browserMidi = await launchBrowser();
      try {
        const pg = await browserMidi.newPage({ offline: true });
        await pg.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });
        const midiArr = await pg.evaluate(projObj => {
          const bytes = PracticeKit.encodeMidiBytes(validate(clone(projObj)));
          return Array.from(bytes);
        }, p);
        const tracks = parseMidiEvents(new Uint8Array(midiArr));
        const allEvs = tracks.flat();
        const noteOns = allEvs.filter(e => e.type === 0x90 && e.d2 > 0);
        const noteOffs = allEvs.filter(e => e.type === 0x80 || (e.type === 0x90 && e.d2 === 0));
        // Bar 2 tick 0 = Genmu 3840 -> MIDI 1920 (480 PPQ): Behind-Capo Capo 5 S1 -> MIDI 88 (E6)
        assert(noteOns.some(e => e.ch !== 9 && Math.abs(e.tick - 1920) <= 4 && e.d1 === 88), 'MIDI Behind-Capo Capo 5 S1 must emit MIDI 88');
        // Bar 2 tick 960 = Genmu 4800 -> MIDI 2400: Behind-Nut S2 -> MIDI 83 (B5)
        assert(noteOns.some(e => e.ch !== 9 && Math.abs(e.tick - 2400) <= 4 && e.d1 === 83), 'MIDI Behind-Nut S2 must emit MIDI 83');
        // Bar 3 tick 0 = Genmu 7680 -> MIDI 3840: Let Ring S1/S6 must be truncated by Choke at Bar 3 tick 960 (MIDI 4320)
        const b3Offs = noteOffs.filter(e => e.ch !== 9 && e.tick >= 3840 && e.tick <= 4800 && (e.d1 === 64 || e.d1 === 40));
        assert(b3Offs.length >= 2 && b3Offs.every(e => e.tick <= 4330), `MIDI Choke must truncate Let Ring chord at tick 4320, got ${JSON.stringify(b3Offs)}`);
        // Ch 10 (ch===9) GM cues for golpe (37/76), choke (42), brush (82), scrape (73/74)
        const ch10Notes = new Set(noteOns.filter(e => e.ch === 9).map(e => e.d1));
        assert(ch10Notes.has(37) && ch10Notes.has(76), 'MIDI Ch 10 must emit Golpe finger (37) & thumb (76)');
        assert(ch10Notes.has(42), 'MIDI Ch 10 must emit Choke (42)');
        assert(ch10Notes.has(82), 'MIDI Ch 10 must emit Body Brush (82)');
        assert(ch10Notes.has(73) && ch10Notes.has(74), 'MIDI Ch 10 must emit Scrape down (73) & up (74)');
      } finally {
        await browserMidi.close();
      }
    }
  }
  console.log('  PASS  Part 2 (3x GP7 binary RT, 3rd-party bt.golpe preserved, MusicXML 4.0 & MIDI)');

  // -------------------------------------------------------------------------
  // PART 3 & PART 4: Headless Browser UI / Engraving / Overflow + OfflineAudioContext DSP
  // -------------------------------------------------------------------------
  console.log('[Part 3 & 4] Real browser UI/engraving/overflow + wood228 OfflineAudioContext DSP');
  const browser = await launchBrowser();
  try {
    // Part 3: UI, Shift-cycles, Muted AM inspector, engraving & 0px overflow (1360x840 & 1024x768)
    for (const [w, h] of [[1360, 840], [1024, 768]]) {
      const page = await browser.newPage({ offline: true, locale: 'zh-CN', viewport: { width: w, height: h } });
      const pageErrors = [];
      page.on('pageerror', err => pageErrors.push(String(err)));
      await page.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });
      await page.waitForSelector('#homeView:not([hidden])');
      await page.click('#editView');
      await page.waitForSelector('#scoreViewport .scSvg');

      const uiRes = await page.evaluate(() => {
        const p = blank();
        p.title = 'P2 UI Test';
        p.bpm = p.base = 100;
        p.bars = [bar(4, 4), bar(4, 4)];
        p.tracks[0].bars = p.bars;
        syncActiveTrack(p);
        p.bars[0].cols[0] = { mode: 'pick', v: 90, f: [0, 0, 0, null, null, null], fx: { 0: { len: 960, dead: true }, 1: { len: 960, dead: true }, 2: { len: 960, dead: true } } };
        p.bars[0].cols[960] = { mode: 'mute', v: 90, f: [null, null, 2, 2, 0, null], fx: { 2: { len: 960 }, 3: { len: 960 }, 4: { len: 960 } } };
        p.bars[0].cols[1920] = { mode: 'pick', v: 92, f: [0, null, null, null, null, 3], fx: { 0: { len: 960 }, 5: { len: 960 } } };
        p.bars[0].cols[2880] = { mode: 'pick', v: 88, f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
        p.bars[1].capo = 5;
        p.bars[1].cols[0] = { mode: 'pick', v: 86, f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
        project = validate(clone(p));
        pos.i = 0; pos.x = 0; pos.s = 0; redraw();

        // Expand articulation group if folded
        document.querySelectorAll('.gtp-pal-group.folded .gtp-pal-ghead').forEach(btn => btn.click());

        // Muted AM via unified AM palette button (1-click enables AM↓)
        document.querySelector('[data-gtp-act="am"]').click();
        const deadAmPreserved = !!project.bars[0].cols[0].fx[0]?.dead && !!project.bars[0].cols[0].am && project.bars[0].cols[0].mode === 'down';

        // Column mode='mute' -> AM↓ -> right-panel #modes [data-m="mute"] toggle keeps c.am!
        pos.i = 0; pos.x = 960; pos.s = 2; redraw();
        document.querySelector('[data-gtp-act="am"]').click();
        const migratedMute = !!project.bars[0].cols[960].fx[2]?.mute && !!project.bars[0].cols[960].am;
        document.querySelector('#modes [data-m="mute"]')?.click(); // toggles off per-string mute
        const afterModeToggleOff = !project.bars[0].cols[960].fx[2]?.mute && !!project.bars[0].cols[960].am;
        document.querySelector('#modes [data-m="mute"]')?.click(); // toggles back on per-string mute
        const afterModeToggleOn = !!project.bars[0].cols[960].fx[2]?.mute && !!project.bars[0].cols[960].am;

        // Snap + NailClick + Zone Shift-cycle
        pos.i = 0; pos.x = 1920; pos.s = 5; redraw();
        document.querySelector('[data-gtp-act="snap"]').click();
        pos.s = 0; redraw();
        document.querySelector('[data-gtp-act="nailClick"]').click();
        const zoneBtn = document.querySelector('[data-gtp-act="zone"]');
        zoneBtn.click(); // bridge
        const z1 = project.bars[0].cols[1920].fx[0]?.zone;

        pos.i = 1; pos.x = 0; pos.s = 0; redraw();
        zoneBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // bridge
        zoneBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // capo
        const z2 = project.bars[1].cols[0].fx[0]?.zone;
        zoneBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // nut
        const z3 = project.bars[1].cols[0].fx[0]?.zone;
        zoneBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // off
        const z4 = project.bars[1].cols[0].fx[0]?.zone;
        zoneBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // bridge
        zoneBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // capo

        // Bar SFX: Golpe Shift-cycle, BodyBrush, Scrape Shift-cycle, Choke
        pos.i = 1; pos.x = 960; pos.s = 0; redraw();
        const golpeBtn = document.querySelector('[data-gtp-act="golpe"]');
        golpeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // finger
        const gArg0 = project.bars[1].sfx.find(e => e[0] === 960 && e[1] === 'golpe')?.[3];
        golpeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // thumb
        const gArg1 = project.bars[1].sfx.find(e => e[0] === 960 && e[1] === 'golpe')?.[3];

        pos.x = 1920; redraw();
        document.querySelector('[data-gtp-act="bodyBrush"]').click();
        pos.x = 2400; redraw();
        const scrapeBtn = document.querySelector('[data-gtp-act="scrape"]');
        scrapeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // down
        const sArg0 = project.bars[1].sfx.find(e => e[0] === 2400 && e[1] === 'scrape')?.[3];
        scrapeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // up
        const sArg1 = project.bars[1].sfx.find(e => e[0] === 2400 && e[1] === 'scrape')?.[3];

        pos.x = 2880; redraw();
        document.querySelector('[data-gtp-act="choke"]').click();
        const hasChoke = project.bars[1].sfx.some(e => e[0] === 2880 && e[1] === 'choke');

        // R1-P1-3, R1-P2-4, R1-P2-9: Real browser editor transitions + validate() + imported mode='mute' AM unmute + SFX audition
        pos.i = 0; pos.x = 2880; pos.s = 0; redraw();
        // Zone behind-capo -> L.H. tap -> validate() AND L.H. tap -> Zone behind-capo -> validate()
        GTPEditor.applyTechnique(null, 'zone', { shiftKey: true });
        GTPEditor.applyTechnique(null, 'zone', { shiftKey: true }); // capo
        GTPEditor.applyTechnique(null, 'lht');
        validate(clone(project));
        GTPEditor.applyTechnique(null, 'zone', { shiftKey: true });
        GTPEditor.applyTechnique(null, 'zone', { shiftKey: true }); // capo over lht
        validate(clone(project));
        // Inspector #deadNote on chime -> validate()
        document.getElementById('deadNote')?.click();
        validate(clone(project));
        document.getElementById('deadNote')?.click();
        validate(clone(project));
        // R1-P2-4: imported non-directional palm-muted AM (mode='mute', am=true) unmuted via #modes [data-m="mute"]
        project.bars[0].cols[960] = { mode: 'mute', am: true, v: 90, f: [null, null, 2, 2, 0, null], fx: { 2: { len: 960, mute: true }, 3: { len: 960, mute: true }, 4: { len: 960, mute: true } } };
        pos.i = 0; pos.x = 960; pos.s = 2; redraw();
        document.querySelector('#modes [data-m="mute"]')?.click();
        const impAmUnmutedMode = project.bars[0].cols[960].mode;
        const impAmUnmutedFx = !!project.bars[0].cols[960].fx?.[2]?.mute;
        const impAmStillAm = !!project.bars[0].cols[960].am;
        validate(clone(project));
        // Toggle mute back ON with a chime string present -> must clear chime & pass validate()
        project.bars[0].cols[960].fx[2].zone = 'capo';
        document.querySelector('#modes [data-m="mute"]')?.click();
        validate(clone(project));
        // R1-P2-9: Standalone bar-SFX audition does NOT warn "当前列没有音符"
        pos.i = 1; pos.x = 960; pos.s = 0; redraw();
        const statusEl = document.getElementById('toast') || document.getElementById('status');
        if (statusEl) statusEl.textContent = '';
        audition(getCol(), true);
        const sfxAuditionRejected = (statusEl?.textContent || '').includes('没有音符');

        // Enable Staff+TAB to verify treble staff chime pitch + standalone SFX crosshead
        if (typeof toggleStaff === 'function') toggleStaff(true);
        redraw();

        const vp = document.getElementById('scoreViewport');
        const snapEls = vp.querySelectorAll('.scBartokSnap').length;
        const nailEls = vp.querySelectorAll('.scNailClick').length;
        const zoneEls = vp.querySelectorAll('.scPluckZone').length;
        const chimeEls = vp.querySelectorAll('.scChimeZone').length;
        const sfxEls = vp.querySelectorAll('.scSfxTag').length;
        const overflowX = document.documentElement.scrollWidth - document.documentElement.clientWidth;

        // Switch to EN and verify translations & 0px overflow
        if (window.GenmuI18n?.setLang) window.GenmuI18n.setLang('en');
        redraw();
        const enText = vp.textContent || '';
        const enOverflowX = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        if (window.GenmuI18n?.setLang) window.GenmuI18n.setLang('zh');

        return {
          deadAmPreserved, migratedMute, afterModeToggleOff, afterModeToggleOn,
          impAmUnmutedMode, impAmUnmutedFx, impAmStillAm, sfxAuditionRejected,
          z1, z2, z3, z4, gArg0, gArg1, sArg0, sArg1, hasChoke,
          snapEls, nailEls, zoneEls, chimeEls, sfxEls,
          overflowX, enOverflowX,
          hasEnSfx: enText.includes('Swish') && enText.includes('Choke') && enText.includes('B.Capo'),
        };
      });

      assert.equal(pageErrors.length, 0, `Page errors at ${w}x${h}: ${pageErrors.join('; ')}`);
      assert.equal(uiRes.deadAmPreserved, true, 'UI dead AM preserved');
      assert.equal(uiRes.migratedMute, true, 'UI mode=mute migrated to fx.mute on AM');
      assert.equal(uiRes.afterModeToggleOff, true, 'UI #modes mute toggle off preserves AM');
      assert.equal(uiRes.afterModeToggleOn, true, 'UI #modes mute toggle on preserves AM');
      assert.equal(uiRes.impAmUnmutedMode, 'pick', 'R1-P2-4: imported mode=mute AM must migrate to pick on unmute');
      assert.equal(uiRes.impAmUnmutedFx, false, 'R1-P2-4: imported mode=mute AM must clear fx.mute on unmute');
      assert.equal(uiRes.impAmStillAm, true, 'R1-P2-4: imported mode=mute AM must retain am=true on unmute');
      assert.equal(uiRes.sfxAuditionRejected, false, 'R1-P2-9: standalone bar SFX must audition cleanly');
      assert.equal(uiRes.z1, 'bridge');
      assert.equal(uiRes.z2, 'capo');
      assert.equal(uiRes.z3, 'nut');
      assert.equal(uiRes.z4, undefined);
      assert.equal(uiRes.gArg0, 0);
      assert.equal(uiRes.gArg1, 1);
      assert.equal(uiRes.sArg0, 0);
      assert.equal(uiRes.sArg1, 1);
      assert.equal(uiRes.hasChoke, true);
      assert(uiRes.snapEls >= 1, 'Bartok snap SVG must render');
      assert(uiRes.nailEls >= 1, 'Nail click chevron SVG must render');
      assert(uiRes.zoneEls >= 2, 'Pluck zone badges must render');
      assert(uiRes.chimeEls >= 1, 'Short-string chime badge must render');
      assert(uiRes.sfxEls >= 4, 'All 4 bar SFX tags must render');
      assert.equal(uiRes.hasEnSfx, true, 'EN translations for P2 SVG labels must render');
      assert(uiRes.overflowX <= 0 && uiRes.enOverflowX <= 0, `Horizontal overflow at ${w}x${h}: zh=${uiRes.overflowX} en=${uiRes.enOverflowX}`);
      await page.close();
    }
    console.log('  PASS  Part 3 (Browser UI, Shift-cycles, Muted AM inspector, SVG engraving, EN/ZH 0px overflow)');

    // Part 4: Real OfflineAudioContext wood228 DSP Verification + 0 quarantined samples
    const apage = await browser.newPage({ offline: true });
    await apage.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });

    const renderMono = async (projObj, extraTail = 0.4) => {
      const res = await apage.evaluate(async ({ po, tail }) => {
        const proj = validate(clone(po));
        const clock = timing(proj);
        const evs = arrangeAll(proj, clock, 0);
        const quarantined = evs
          .filter(e => e.s < 6 && !e.fx?.dead && !e.fx?.model && typeof WOOD228_QUARANTINED !== 'undefined' && WOOD228_QUARANTINED.has(e.id))
          .map(e => ({ beat: e.beat, s: e.s, id: e.id }));
        const sr = 48000;
        const frames = Math.ceil((clock.time + tail) * sr);
        const octx = new OfflineAudioContext(2, frames, sr);
        const b = bus(octx, proj);
        if (typeof phraseGain === 'function') phraseGain(proj, clock, b, 0.05, 0);
        const bufs = await Promise.all(evs.map(eventAudio));
        for (let i = 0; i < evs.length; i++) voice(octx, b, evs[i], bufs[i], 0.05);
        const rendered = await octx.startRendering();
        const L = rendered.getChannelData(0), R = rendered.getChannelData(1);
        const mono = new Float32Array(L.length);
        for (let i = 0; i < L.length; i++) mono[i] = 0.5 * (L[i] + R[i]);
        // Pack as Int16 base64
        const i16 = new Int16Array(mono.length);
        for (let i = 0; i < mono.length; i++) i16[i] = Math.round(Math.max(-1, Math.min(1, mono[i])) * 32767);
        const u8 = new Uint8Array(i16.buffer);
        let bin = '';
        for (let i = 0; i < u8.length; i += 8192) bin += String.fromCharCode(...u8.subarray(i, i + 8192));
        return { sr, frames: mono.length, b64: btoa(bin), quarantined, evCount: evs.length };
      }, { po: projObj, tail: extraTail });
      assert.equal(res.quarantined.length, 0, `Quarantined wood228 takes found: ${JSON.stringify(res.quarantined)}`);
      const raw = Buffer.from(res.b64, 'base64');
      const i16 = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
      const mono = new Float32Array(res.frames);
      for (let i = 0; i < res.frames; i++) mono[i] = i16[i] / 32767;
      return { sr: res.sr, mono, evCount: res.evCount };
    };

    const mkAudioScore = (bars = 1, bpm = 100) => {
      const p = createBlankScore({ title: 'AudioProbe', bars, bpm });
      p.room = 0; p.buzz = 0; p.human = 0; p.resonate = false;
      p.withBody = true; p.tracks[0].withBody = true; p.tracks[0].hitVolume = 78;
      return p;
    };

    // 4a. Dead AM↓ vs Open AM↓ & Plain Dead Strum
    {
      const pDeadAm = mkAudioScore(1, 100);
      pDeadAm.bars[0].cols[0] = { mode: 'down', am: true, v: 92, f: [0, 0, 0, 0, null, null], fx: { 0: { len: 1920, dead: true }, 1: { len: 1920, dead: true }, 2: { len: 1920, dead: true }, 3: { len: 1920, dead: true } } };
      const pOpenAm = mkAudioScore(1, 100);
      pOpenAm.bars[0].cols[0] = { mode: 'down', am: true, v: 92, f: [0, 0, 0, 0, null, null], fx: { 0: { len: 1920 }, 1: { len: 1920 }, 2: { len: 1920 }, 3: { len: 1920 } } };
      const aDead = await renderMono(pDeadAm);
      const aOpen = await renderMono(pOpenAm);
      const deadHead = rms(aDead.mono, Math.floor(0.05 * aDead.sr), Math.floor(0.11 * aDead.sr));
      const deadTail = rms(aDead.mono, Math.floor(0.22 * aDead.sr), Math.floor(0.45 * aDead.sr));
      const openTail = rms(aOpen.mono, Math.floor(0.22 * aOpen.sr), Math.floor(0.45 * aOpen.sr));
      assert(deadHead > 0.015, `Dead AM↓ must be clearly audible, head RMS=${deadHead.toFixed(4)}`);
      assert(deadTail / deadHead < 0.18, `Dead AM↓ must decay quickly, ratio=${(deadTail / deadHead).toFixed(3)}`);
      assert(deadTail < openTail * 0.25, `Dead AM↓ tail (${deadTail.toFixed(4)}) must be far quieter than Open AM↓ (${openTail.toFixed(4)})`);
    }

    // 4b. Palm-Muted AM↓ vs Unmuted AM↓ vs Plain Palm Mute
    {
      const pPmAm = mkAudioScore(1, 100);
      pPmAm.bars[0].cols[0] = { mode: 'down', am: true, v: 92, f: [null, null, 2, 2, 0, null], fx: { 2: { len: 1920, mute: true }, 3: { len: 1920, mute: true }, 4: { len: 1920, mute: true } } };
      const pOpenAm = mkAudioScore(1, 100);
      pOpenAm.bars[0].cols[0] = { mode: 'down', am: true, v: 92, f: [null, null, 2, 2, 0, null], fx: { 2: { len: 1920 }, 3: { len: 1920 }, 4: { len: 1920 } } };
      const pPlainPm = mkAudioScore(1, 100);
      pPlainPm.bars[0].cols[0] = { mode: 'down', v: 92, f: [null, null, 2, 2, 0, null], fx: { 2: { len: 1920, mute: true }, 3: { len: 1920, mute: true }, 4: { len: 1920, mute: true } } };
      const aPmAm = await renderMono(pPmAm);
      const aOpenAm = await renderMono(pOpenAm);
      const aPlainPm = await renderMono(pPlainPm);
      const pmAmTail = rms(aPmAm.mono, Math.floor(0.28 * aPmAm.sr), Math.floor(0.60 * aPmAm.sr));
      const openAmTail = rms(aOpenAm.mono, Math.floor(0.28 * aOpenAm.sr), Math.floor(0.60 * aOpenAm.sr));
      assert(pmAmTail < openAmTail * 0.55, `Palm-muted AM↓ tail (${pmAmTail.toFixed(4)}) must decay faster than unmuted AM↓ (${openAmTail.toFixed(4)})`);
      const pmAmHi = bandEnergy(aPmAm.mono, aPmAm.sr, 0.05, 0.085, 2200, 6800);
      const plainPmHi = bandEnergy(aPlainPm.mono, aPlainPm.sr, 0.05, 0.085, 2200, 6800);
      assert(pmAmHi > plainPmHi * 1.15, `Palm-muted AM↓ 2.2-6.8kHz attack (${pmAmHi.toFixed(5)}) must be brighter than plain P.M. (${plainPmHi.toFixed(5)})`);
    }

    // 4c. Bartok Snap vs Normal Pluck (higher fret-rebound high-band snap + crest)
    {
      const pSnap = mkAudioScore(1, 100);
      pSnap.bars[0].cols[0] = { mode: 'pick', v: 94, f: [null, null, null, null, null, 3], fx: { 5: { len: 1920, snap: true } } };
      const pNorm = mkAudioScore(1, 100);
      pNorm.bars[0].cols[0] = { mode: 'pick', v: 94, f: [null, null, null, null, null, 3], fx: { 5: { len: 1920 } } };
      const aSnap = await renderMono(pSnap);
      const aNorm = await renderMono(pNorm);
      const snapHi = bandEnergy(aSnap.mono, aSnap.sr, 0.05, 0.095, 2200, 6500);
      const normHi = bandEnergy(aNorm.mono, aNorm.sr, 0.05, 0.095, 2200, 6500);
      assert(snapHi > normHi * 1.4, `Bartok Snap 2.2-6.5kHz energy (${snapHi.toFixed(5)}) must clearly exceed normal pluck (${normHi.toFixed(5)})`);
      // Verify steady pitch matches normal pluck (zero pitch drift from Bartok Snap voice)
      const hzSnap = estimateHz(aSnap.mono, aSnap.sr, 0.25, 0.55, 75, 130);
      const hzNorm = estimateHz(aNorm.mono, aNorm.sr, 0.25, 0.55, 75, 130);
      assert(Math.abs(centsErr(hzSnap, hzNorm)) < 10, `Bartok Snap pitch drift vs normal too large: snap=${hzSnap.toFixed(2)} Hz norm=${hzNorm.toFixed(2)} Hz`);
    }

    // 4d. Pre-Pluck Nail Click (pre-onset click energy 12-28ms before main onset + damps prior ringing note)
    {
      const pClick = mkAudioScore(1, 100);
      pClick.bars[0].cols[0] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
      pClick.bars[0].cols[960] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: { 0: { len: 960, nailClick: true } } };
      const pNoClick = mkAudioScore(1, 100);
      pNoClick.bars[0].cols[0] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
      pNoClick.bars[0].cols[960] = { mode: 'pick', v: 84, f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
      const aClick = await renderMono(pClick);
      const aNoClick = await renderMono(pNoClick);
      // Beat 2 onset at 0.05 + 0.60 = 0.65 s; nail click lands around 0.628..0.646 s
      const preClickHi = bandEnergy(aClick.mono, aClick.sr, 0.622, 0.648, 2000, 8500);
      const preNoClickHi = bandEnergy(aNoClick.mono, aNoClick.sr, 0.622, 0.648, 2000, 8500);
      assert(preClickHi > preNoClickHi * 1.4, `Pre-pluck nail click must produce clear pre-onset click (${preClickHi.toFixed(5)} vs ${preNoClickHi.toFixed(5)})`);
    }

    // 4e. Special Pluck Zones: Sul Ponticello centroid > normal; Behind-Capo (Capo 5 S1 -> E6) & Behind-Nut (S1 -> D6) pitch accuracy
    {
      const pBridge = mkAudioScore(1, 100);
      pBridge.bars[0].cols[0] = { mode: 'pick', v: 88, f: [2, null, null, null, null, null], fx: { 0: { len: 1920, zone: 'bridge' } } };
      const pNorm = mkAudioScore(1, 100);
      pNorm.bars[0].cols[0] = { mode: 'pick', v: 88, f: [2, null, null, null, null, null], fx: { 0: { len: 1920 } } };
      const aBridge = await renderMono(pBridge);
      const aNorm = await renderMono(pNorm);
      const cBridge = spectralCentroidHz(aBridge.mono, aBridge.sr, 0.06, 0.30, 150, 9500);
      const cNorm = spectralCentroidHz(aNorm.mono, aNorm.sr, 0.06, 0.30, 150, 9500);
      assert(cBridge > cNorm * 1.25, `Sul Ponticello centroid (${cBridge.toFixed(0)} Hz) must exceed normal (${cNorm.toFixed(0)} Hz) by >25%`);

      const pCapo = mkAudioScore(1, 100);
      pCapo.capo = 5; pCapo.tracks[0].capo = 5;
      pCapo.bars[0].cols[0] = { mode: 'pick', v: 88, f: [0, null, null, null, null, null], fx: { 0: { len: 1920, zone: 'capo' } } };
      const aCapo = await renderMono(pCapo);
      const hzCapo = estimateHz(aCapo.mono, aCapo.sr, 0.08, 0.32, 1100, 1600);
      assert(Math.abs(centsErr(hzCapo, midiToHz(88))) < 20, `Behind-Capo Capo 5 S1 pitch expected ~1318.5 Hz, got ${hzCapo.toFixed(1)} Hz`);

      const pNut = mkAudioScore(1, 100);
      pNut.bars[0].cols[0] = { mode: 'pick', v: 88, f: [0, null, null, null, null, null], fx: { 0: { len: 1920, zone: 'nut' } } };
      const aNut = await renderMono(pNut);
      const hzNut = estimateHz(aNut.mono, aNut.sr, 0.08, 0.28, 950, 1450);
      assert(Math.abs(centsErr(hzNut, midiToHz(86))) < 20, `Behind-Nut S1 pitch expected ~1174.7 Hz, got ${hzNut.toFixed(1)} Hz`);
    }

    // 4f. Bar SFX: Golpe (finger brighter than thumb), Sustained Body Brush, Wound Scrape (↓ vs ↑), Audible Choke (>95% RMS cut on Let Ring)
    {
      const pGolpeF = mkAudioScore(1, 100);
      pGolpeF.bars[0].sfx = [[0, 'golpe', 90, 0, 0]];
      const pGolpeT = mkAudioScore(1, 100);
      pGolpeT.bars[0].sfx = [[0, 'golpe', 90, 1, 0]];
      const aGF = await renderMono(pGolpeF);
      const aGT = await renderMono(pGolpeT);
      assert(peakAbs(aGF.mono, 0, Math.floor(0.15 * aGF.sr)) > 0.04, 'Golpe finger must be audible');
      assert(peakAbs(aGT.mono, 0, Math.floor(0.15 * aGT.sr)) > 0.04, 'Golpe thumb must be audible');
      const cf = spectralCentroidHz(aGF.mono, aGF.sr, 0.05, 0.095, 150, 10000);
      const ct = spectralCentroidHz(aGT.mono, aGT.sr, 0.05, 0.095, 150, 10000);
      assert(cf > ct, `Golpe finger centroid (${cf.toFixed(0)} Hz) should exceed thumb (${ct.toFixed(0)} Hz)`);

      const pBrushLong = mkAudioScore(1, 100);
      pBrushLong.bars[0].sfx = [[0, 'brush', 86, 0, 960]];
      const pBrushShort = mkAudioScore(1, 100);
      pBrushShort.bars[0].sfx = [[0, 'brush', 86, 0, 240]];
      const aBL = await renderMono(pBrushLong);
      const aBS = await renderMono(pBrushShort);
      const blMid = rms(aBL.mono, Math.floor(0.28 * aBL.sr), Math.floor(0.54 * aBL.sr));
      const bsMid = rms(aBS.mono, Math.floor(0.28 * aBS.sr), Math.floor(0.54 * aBS.sr));
      assert(blMid > 0.005 && blMid > bsMid * 3.0, `Sustained Body Brush (960 ticks) must sustain longer than 240 ticks (${blMid.toFixed(5)} vs ${bsMid.toFixed(5)})`);
      // R2-P2-4: Verify gradual 22ms bodyBrush onset is not crushed by generic 0.4ms body onset
      const blEarly = rms(aBL.mono, Math.floor(0.050 * aBL.sr), Math.floor(0.053 * aBL.sr));
      const blBody = rms(aBL.mono, Math.floor(0.072 * aBL.sr), Math.floor(0.115 * aBL.sr));
      assert(blBody > blEarly * 1.8, `R2-P2-4: Body Brush must ramp smoothly over ~22ms (early 0-3ms=${blEarly.toFixed(5)}, body 22-65ms=${blBody.toFixed(5)})`);

      const pScrDn = mkAudioScore(1, 100);
      pScrDn.bars[0].sfx = [[0, 'scrape', 88, 0, 960]];
      const pScrUp = mkAudioScore(1, 100);
      pScrUp.bars[0].sfx = [[0, 'scrape', 88, 1, 960]];
      const aSD = await renderMono(pScrDn);
      const aSU = await renderMono(pScrUp);
      const sdEarly = rms(aSD.mono, Math.floor(0.050 * aSD.sr), Math.floor(0.053 * aSD.sr));
      const sdBody = rms(aSD.mono, Math.floor(0.068 * aSD.sr), Math.floor(0.110 * aSD.sr));
      assert(sdBody > sdEarly * 1.8, `R2-P2-4: Wound Scrape must ramp smoothly over ~16ms (early 0-3ms=${sdEarly.toFixed(5)}, body 18-60ms=${sdBody.toFixed(5)})`);
      const sdFirst = spectralCentroidHz(aSD.mono, aSD.sr, 0.07, 0.24, 300, 9000);
      const sdSecond = spectralCentroidHz(aSD.mono, aSD.sr, 0.36, 0.56, 300, 9000);
      const suFirst = spectralCentroidHz(aSU.mono, aSU.sr, 0.07, 0.24, 300, 9000);
      const suSecond = spectralCentroidHz(aSU.mono, aSU.sr, 0.36, 0.56, 300, 9000);
      assert(sdSecond < sdFirst && suSecond > suFirst, `Scrape ↓ must sweep down (${sdFirst.toFixed(0)}->${sdSecond.toFixed(0)} Hz) and Scrape ↑ up (${suFirst.toFixed(0)}->${suSecond.toFixed(0)} Hz)`);

      // Audible Choke on Let Ring Em chord (including sympathetic resonance!)
      const pChoke = mkAudioScore(1, 100);
      pChoke.resonate = true;
      pChoke.bars[0].cols[0] = {
        mode: 'down', v: 90, f: [0, 0, 0, 2, 2, 0],
        fx: { 0: { writtenRing: true, hold: 'hold' }, 1: { writtenRing: true, hold: 'hold' }, 2: { writtenRing: true, hold: 'hold' }, 3: { writtenRing: true, hold: 'hold' }, 4: { writtenRing: true, hold: 'hold' }, 5: { writtenRing: true, hold: 'hold' } },
      };
      pChoke.bars[0].sfx = [[960, 'choke', 84, 0, 0]];
      const pNoChoke = JSON.parse(JSON.stringify(pChoke));
      delete pNoChoke.bars[0].sfx;
      const aChoke = await renderMono(pChoke);
      const aNoChoke = await renderMono(pNoChoke);
      // Beat 2 choke at 0.05 + 0.60 = 0.65 s; inspect tail 0.78..1.15 s (+130..+500ms after choke)
      const chokeTail = rms(aChoke.mono, Math.floor(0.78 * aChoke.sr), Math.floor(1.15 * aChoke.sr));
      const freeTail = rms(aNoChoke.mono, Math.floor(0.78 * aNoChoke.sr), Math.floor(1.15 * aNoChoke.sr));
      const chokeOnset = peakAbs(aChoke.mono, Math.floor(0.645 * aChoke.sr), Math.floor(0.695 * aChoke.sr));
      assert(chokeOnset > 0.02, `Choke must produce audible palm damping transient, peak=${chokeOnset.toFixed(4)}`);
      assert(chokeTail < freeTail * 0.05, `Choke must cut >95% of Let Ring tail RMS (choke=${chokeTail.toFixed(5)} vs free=${freeTail.toFixed(5)}, ratio=${(chokeTail / freeTail).toFixed(4)})`);

      // R8-P2-1 audio: Palm-muted 6-string downstroke at tick 0 with choke at tick 60 (0.05 + 0.0375 = 0.0875s):
      // delayed strings (s=2,1,0 at 0.0887..0.112s) must NOT re-trigger via voice.js fx.palmTarget after choke!
      const pPmCh = mkAudioScore(1, 100);
      pPmCh.bars[0].cols[0] = {
        mode: 'down', v: 90, f: [3, 3, 3, 3, 3, 3],
        fx: { 0: { len: 960, mute: true }, 1: { len: 960, mute: true }, 2: { len: 960, mute: true }, 3: { len: 960, mute: true }, 4: { len: 960, mute: true }, 5: { len: 960, mute: true } },
      };
      pPmCh.bars[0].sfx = [[60, 'choke', 84, 0, 0]];
      const pPmFree = JSON.parse(JSON.stringify(pPmCh));
      delete pPmFree.bars[0].sfx;
      const aPmCh = await renderMono(pPmCh);
      const aPmFree = await renderMono(pPmFree);
      // Compare 0.145..0.280 s (well after choke transient at 0.0875s settles, while unchoked delayed s=2,1,0 still ring)
      const pmChTail = rms(aPmCh.mono, Math.floor(0.145 * aPmCh.sr), Math.floor(0.280 * aPmCh.sr));
      const pmFreeTail = rms(aPmFree.mono, Math.floor(0.145 * aPmFree.sr), Math.floor(0.280 * aPmFree.sr));
      assert(pmChTail < pmFreeTail * 0.18, `R8-P2-1 audio: choked palm-muted strum must suppress delayed post-choke strings (choked=${pmChTail.toFixed(5)} vs free=${pmFreeTail.toFixed(5)})`);

      // R9-P2-1: Direct resonanceTrack() 16 kHz PCM diff (raw vs pre-filtered !chokeSuppressed) across dead, palmMute, normal
      for (const [rLabel, noteFx] of [['dead', { dead: true }], ['palmMute', { mute: true }], ['normal', {}]]) {
        const pResCh = mkAudioScore(1, 100);
        pResCh.resonate = true;
        pResCh.bars[0].cols[0] = {
          mode: 'down', v: 90, f: [3, 3, 3, 3, 3, 3],
          fx: { 0: { len: 960, ...noteFx }, 1: { len: 960, ...noteFx }, 2: { len: 960, ...noteFx }, 3: { len: 960, ...noteFx }, 4: { len: 960, ...noteFx }, 5: { len: 960, ...noteFx } },
        };
        pResCh.bars[0].sfx = [[60, 'choke', 84, 0, 0]];
        const resDiff = await apage.evaluate(po => {
          const proj = validate(clone(po));
          const tmR = timing(proj);
          const evsAll = arrangeAll(proj, tmR, 0).filter(e => !e.fx?.model);
          const suppressedCount = evsAll.filter(e => e.s < 6 && e.chokeSuppressed).length;
          const resRaw = resonanceTrack(proj, evsAll, 0, tmR.time + 0.42, null, tmR);
          const resFilt = resonanceTrack(proj, evsAll.filter(e => !e.chokeSuppressed), 0, tmR.time + 0.42, null, tmR);
          let maxDiff = 0;
          if (resRaw.length !== resFilt.length) return { suppressedCount, maxDiff: 999, lenMismatch: true };
          for (let ri = 0; ri < resRaw.length; ri++) {
            const a = resRaw[ri].id.create().getChannelData(0), b = resFilt[ri].id.create().getChannelData(0);
            if (!a || !b || a.length !== b.length) return { suppressedCount, maxDiff: 999, lenMismatch: true };
            for (let k = 0; k < a.length; k++) {
              const d = Math.abs(a[k] - b[k]);
              if (d > maxDiff) maxDiff = d;
            }
          }
          return { suppressedCount, maxDiff, lenMismatch: false };
        }, pResCh);
        assert(resDiff.suppressedCount >= 1, `R9-P2-1 (${rLabel}): expected >=1 delayed chokeSuppressed strings`);
        assert(!resDiff.lenMismatch && resDiff.maxDiff === 0, `R9-P2-1 (${rLabel}): resonanceTrack leaked suppressed strings! maxAbsDiff=${resDiff.maxDiff}`);
      }

      // R9-P2-1 & R9-P2-2 audio: With resonate=true, delayed s=0 Bartok snap + choke at tick 60 must produce
      // bit-identical post-choke output (0.105..0.220s) to the same choked strum without snap on s=0
      const pSnapCh = mkAudioScore(1, 100);
      pSnapCh.resonate = true;
      pSnapCh.bars[0].cols[0] = {
        mode: 'down', v: 90, f: [3, 3, 3, 3, 3, 3],
        fx: { 0: { len: 960, snap: true }, 1: { len: 960 }, 2: { len: 960 }, 3: { len: 960 }, 4: { len: 960 }, 5: { len: 960 } },
      };
      pSnapCh.bars[0].sfx = [[60, 'choke', 84, 0, 0]];
      const pBaseCh = JSON.parse(JSON.stringify(pSnapCh));
      delete pBaseCh.bars[0].cols[0].fx[0].snap;
      const aSnapCh = await renderMono(pSnapCh);
      const aBaseCh = await renderMono(pBaseCh);
      let snapPostDiff = 0;
      const sStart = Math.floor(0.105 * aSnapCh.sr), sEnd = Math.floor(0.220 * aSnapCh.sr);
      for (let i = sStart; i < sEnd; i++) {
        const d = Math.abs(aSnapCh.mono[i] - aBaseCh.mono[i]);
        if (d > snapPostDiff) snapPostDiff = d;
      }
      assert(snapPostDiff < 1e-4, `R9-P2-1/2 audio: choked delayed snap s=0 leaked into post-choke audio! maxDiff=${snapPostDiff}`);

      // R10-P2-2: Short-string chimes in resonanceTrack() must resonate at fx.chimeMidi (independent of written fret for behind-nut,
      // and following capo for behind-capo), NOT at the ordinary fretted pitch (82/111/165 Hz)
      {
        const chimeResCheck = await apage.evaluate(() => {
          const probeDominant = (s, fret, zone, capoVal) => {
            const po = blank();
            po.bpm = po.base = 100; po.room = 0; po.buzz = 0; po.human = 0; po.resonate = true;
            po.capo = capoVal; po.tracks[0].capo = capoVal;
            po.bars = [bar(4, 4)]; po.tracks[0].bars = po.bars;
            po.bars[0].cols[0] = { mode: 'pick', v: 88, f: Array.from({ length: 6 }, (_, i) => i === s ? fret : null), fx: { [s]: { len: 960, zone } } };
            const proj = validate(clone(po));
            const tmC = timing(proj);
            const evsC = arrangeAll(proj, tmC, 0).filter(e => !e.fx?.model);
            const noteEv = evsC.find(e => e.s === s);
            const blocks = resonanceTrack(proj, evsC, 0, 0.5, null, tmC);
            const pcm = blocks[0].id.create().getChannelData(0);
            const sr = 16000;
            const dftMag = hz => {
              let re = 0, im = 0;
              const start = Math.floor(0.05 * sr), end = Math.min(pcm.length, Math.floor(0.35 * sr));
              for (let i = start; i < end; i++) {
                const ph = 2 * Math.PI * hz * i / sr;
                re += pcm[i] * Math.cos(ph);
                im -= pcm[i] * Math.sin(ph);
              }
              return Math.hypot(re, im) * 2 / (end - start);
            };
            const targetHz = 440 * 2 ** ((noteEv.fx.chimeMidi - 69) / 12);
            const fretHz = 440 * 2 ** (((noteEv.midiOpen + fret) - 69) / 12);
            return { chimeMidi: noteEv.fx.chimeMidi, targetHz, fretHz, ampTarget: dftMag(targetHz), ampFret: dftMag(fretHz) };
          };
          return {
            nutF0: probeDominant(5, 0, 'nut', 0),
            nutF5: probeDominant(5, 5, 'nut', 0),
            nutF12: probeDominant(5, 12, 'nut', 0),
            capo5S0: probeDominant(0, 0, 'capo', 5),
          };
        });
        for (const [tag, r] of [['nut f=0', chimeResCheck.nutF0], ['nut f=5', chimeResCheck.nutF5], ['nut f=12', chimeResCheck.nutF12]]) {
          assert.equal(r.chimeMidi, 81, `R10-P2-2 (${tag}): expected chimeMidi=81`);
          assert(r.ampTarget > r.ampFret * 20, `R10-P2-2 (${tag}): resonance must concentrate at chime ${r.targetHz.toFixed(0)} Hz (${r.ampTarget.toFixed(6)}) not fret ${r.fretHz.toFixed(0)} Hz (${r.ampFret.toFixed(6)})`);
        }
        assert(Math.abs(chimeResCheck.capo5S0.chimeMidi - 88) < 0.1, `R10-P2-2 (capo5 s=0): expected chimeMidi ~88, got ${chimeResCheck.capo5S0.chimeMidi}`);
        assert(chimeResCheck.capo5S0.ampTarget > chimeResCheck.capo5S0.ampFret * 15, `R10-P2-2 (capo5 s=0): behind-capo resonance must concentrate at ${chimeResCheck.capo5S0.targetHz.toFixed(0)} Hz (${chimeResCheck.capo5S0.ampTarget.toFixed(6)}) not ${chimeResCheck.capo5S0.fretHz.toFixed(0)} Hz (${chimeResCheck.capo5S0.ampFret.toFixed(6)})`);
      }
    }

    await apage.close();
    console.log('  PASS  Part 4 (OfflineAudioContext wood228 DSP verified across all P2 techniques + Muted AM, 0 quarantined takes)');
  } finally {
    await browser.close();
  }

  console.log('\nALL P2 TECHNIQUE & MUTED AM TESTS PASSED!');
})().catch(err => {
  console.error('P2 TEST FAILED:', err);
  process.exit(1);
});
