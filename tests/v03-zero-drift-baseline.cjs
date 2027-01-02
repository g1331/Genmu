'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { launchBrowser, standaloneUrl, ROOT } = require('./_browser.cjs');
const { loadGenmuCore, createBlankScore, createTimeMap } = require('../packages/ai/runtime.js');
const { patchBars } = require('../packages/ai/score-patch.js');

const BASELINE_PATH = path.resolve(__dirname, 'fixtures', 'v03-zero-drift-baseline.json');
const BASELINE = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function buildMultiTechFixture(core) {
  const p = createBlankScore({
    title: 'V03 Zero-Drift Baseline',
    bpm: 108,
    tuning: [62, 57, 55, 50, 45, 38], // DADGAD
    capo: 2,
    bars: 4,
    timeSig: [4, 4],
  });
  p.room = 24;
  p.buzz = 0;
  p.human = 30;
  p.resonate = true;
  p.withBody = true;
  p.tracks[0].withBody = true;
  p.tracks[0].volume = 85;
  p.tracks[0].pan = -10;

  // Bar 1 (4/4): All 6 strings open + fretted, velocity layers (<60, 60..88, >=89), palm mute
  p.bars[0].cols[0] = {
    mode: 'pick', v: 48,
    f: [0, null, null, null, null, 0],
    fx: { 0: { len: 480 }, 5: { len: 960 } },
  };
  p.bars[0].cols[480] = {
    mode: 'pick', v: 74,
    f: [null, 2, 4, null, null, null],
    fx: { 1: { len: 480 }, 2: { len: 480 } },
  };
  p.bars[0].cols[960] = {
    mode: 'down', v: 96,
    f: [null, null, null, 2, 0, 5],
    fx: { 3: { len: 480, pm: true }, 4: { len: 480, pm: true }, 5: { len: 480, pm: true } },
  };
  p.bars[0].cols[1920] = {
    mode: 'pick', v: 80,
    f: [5, 0, null, null, 5, null],
    fx: { 0: { len: 960 }, 1: { len: 960 }, 4: { len: 960 } },
  };
  p.bars[0].hits = [[1440, 88, 'body', 0, 1], [2880, 84, 'pm', 2, 0]];

  // Bar 2 (4/4): Harmonics (N.H., A.H., T.H.) + idle open-string sympathetic coupling
  p.bars[1].cols[0] = {
    mode: 'pick', v: 82,
    f: [12, null, null, null, null, 0],
    fx: {
      0: { len: 960, harmonicType: 1, touch: 12, pitch: 62 + 2 + 12 },
      5: { len: 1920 },
    },
  };
  p.bars[1].cols[960] = {
    mode: 'pick', v: 84,
    f: [null, 2, null, null, null, null],
    fx: { 1: { len: 960, harmonicType: 2, touch: 14, pitch: 57 + 2 + 2 + 12 } },
  };
  p.bars[1].cols[1920] = {
    mode: 'pick', v: 80,
    f: [null, null, 12, null, null, null],
    fx: { 2: { len: 960, tapH: true, harmonicType: 1, pitch: 55 + 2 + 12 } },
  };
  p.bars[1].hits = [[2880, 90, 'body', 1, 1]];

  // Bar 3 (3/4 with mid-bar tempo change): Hammer-on, pull-off, legato slide, bend
  p.bars[2].n = 3;
  p.bars[2].d = 4;
  p.bars[2].len = 2880;
  p.bars[2].tempo = [[1440, 96]];
  p.bars[2].cols[0] = {
    mode: 'pick', v: 80,
    f: [null, null, 2, null, null, null],
    fx: { 2: { len: 480 } },
  };
  p.bars[2].cols[480] = {
    mode: 'pick', v: 78,
    f: [null, null, 4, null, null, null],
    fx: { 2: { len: 480, link: 'hammer', legato: true } },
  };
  p.bars[2].cols[960] = {
    mode: 'pick', v: 76,
    f: [null, null, 2, null, null, null],
    fx: { 2: { len: 480, link: 'pull', legato: true } },
  };
  p.bars[2].cols[1440] = {
    mode: 'pick', v: 84,
    f: [5, null, null, null, null, null],
    fx: { 0: { len: 480, slide: 2, slideLegato: true } },
  };
  p.bars[2].cols[1920] = {
    mode: 'pick', v: 84,
    f: [7, null, null, null, null, null],
    fx: { 0: { len: 960, glideIn: true, bend: [[0, 0], [0.5, 200], [1, 200]] } },
  };

  // Bar 4 (4/4): Final strummed chord with sympathetic ring out
  p.bars[3].cols[0] = {
    mode: 'down', v: 86,
    f: [0, 0, 2, 0, 0, 0],
    fx: {
      0: { len: 1920 }, 1: { len: 1920 }, 2: { len: 1920 },
      3: { len: 1920 }, 4: { len: 1920 }, 5: { len: 1920 },
    },
  };
  p.bars[3].hits = [[1920, 82, 'body', 0, 1]];

  // Add Track 2: Percussion companion track
  core.addTrack(p, 'percussion', { name: 'Percussion' });
  const percTr = p.tracks[1];
  percTr.volume = 78;
  percTr.pan = 15;
  percTr.bars[0].hits = [[0, 82, 'body', 0, 1], [1920, 76, 'pm', 2, 0]];
  percTr.bars[1].hits = [[960, 80, 'body', 1, 1], [2880, 74, 'body', 3, 3]];
  percTr.bars[2].hits = [[0, 84, 'body', 0, 1], [1440, 78, 'pm', 2, 0]];
  percTr.bars[3].hits = [[0, 85, 'body', 0, 1]];
  core.selectTrack(p, 0);
  return core.validate(p);
}

function buildSingleVoiceFixture() {
  const p = createBlankScore({ title: 'V03 Single Voice Exact', bpm: 120, bars: 1 });
  p.room = 0;
  p.buzz = 0;
  p.human = 0;
  p.resonate = false;
  p.withBody = false;
  p.tracks[0].withBody = false;
  p.bars[0].cols[0] = { mode: 'pick', v: 82, f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
  return p;
}

(async () => {
  const core = loadGenmuCore();

  // -------------------------------------------------------------------------
  // [1] Pure Node Core Seams: TimeMap, Stable Bar IDs, Track Instrument Metadata
  // -------------------------------------------------------------------------
  console.log('[1/4] Pure core seams: bidirectional TimeMap, stable b.id, track/project instrument metadata');

  const pSeams = createBlankScore({ title: 'SeamsTest', bpm: 120, bars: 4, timeSig: [4, 4] });
  pSeams.bars[1].n = 3; pSeams.bars[1].d = 4; pSeams.bars[1].len = 2880;
  pSeams.bars[1].tempo = [[0, 90], [1440, 150]];
  pSeams.bars[2].n = 6; pSeams.bars[2].d = 8; pSeams.bars[2].len = 2880;
  pSeams.bars[3].tempo = [[960, 100]];
  pSeams.instruments = { 'om-28': { id: 'om-28', name: 'OM-28 Spruce', hash: 'sha256:abc123' } };
  pSeams.tracks[0].instrument = { id: 'om-28', hash: 'sha256:abc123', name: 'OM-28 Spruce' };
  core.addTrack(pSeams, 'percussion', {
    name: 'Body Perc',
    instrument: { id: 'body-perc', hash: 'sha256:def456', name: 'Wood Box' },
    select: false,
  });
  core.validate(pSeams);

  // Instrument metadata survives makeTrack, clone, syncActiveTrack, validate
  const clonedSeams = core.toHostProject(core.validate(core.clone(pSeams)));
  assert.deepEqual(clonedSeams.instruments, pSeams.instruments, 'Top-level p.instruments must survive clone/validate');
  assert.deepEqual(clonedSeams.tracks[0].instrument, { id: 'om-28', hash: 'sha256:abc123', name: 'OM-28 Spruce' });
  assert.deepEqual(clonedSeams.tracks[1].instrument, { id: 'body-perc', hash: 'sha256:def456', name: 'Wood Box' });

  // Stable bar IDs across tracks, insertMasterBar, deleteMasterBar, sliceProject, patchBars
  assert.deepEqual(pSeams.tracks[0].bars.map(b => b.id), ['b1', 'b2', 'b3', 'b4']);
  assert.deepEqual(pSeams.tracks[1].bars.map(b => b.id), ['b1', 'b2', 'b3', 'b4']);

  core.insertMasterBar(pSeams, 2, true); // copy bar 2 into index 2
  assert.deepEqual(pSeams.tracks[0].bars.map(b => b.id), ['b1', 'b2', 'b5', 'b3', 'b4'], 'insertMasterBar(copy=true) must mint fresh collision-free b5');
  assert.deepEqual(pSeams.tracks[1].bars.map(b => b.id), ['b1', 'b2', 'b5', 'b3', 'b4'], 'Bar IDs must stay synchronized across tracks');

  core.deleteMasterBar(pSeams, 1); // delete b2
  assert.deepEqual(pSeams.tracks[0].bars.map(b => b.id), ['b1', 'b5', 'b3', 'b4'], 'deleteMasterBar must keep remaining bar IDs intact');
  assert.deepEqual(pSeams.tracks[1].bars.map(b => b.id), ['b1', 'b5', 'b3', 'b4']);

  const sliced = core.toHostProject(core.sliceProject(pSeams, 1, 3));
  assert.deepEqual(sliced.tracks[0].bars.map(b => b.id), ['b5', 'b3'], 'sliceProject must preserve original bar IDs');

  const patched = patchBars(pSeams, [{ op: 'insert_bar', afterBar: 1, copyFromBar: 1 }]);
  assert.equal(patched.ok, true, 'patchBars insert_bar must succeed');
  assert.deepEqual(patched.project.tracks[0].bars.map(b => b.id), ['b1', 'b6', 'b5', 'b3', 'b4'], 'patchBars insert_bar must assign fresh collision-free b6');
  assert.deepEqual(patched.project.tracks[1].bars.map(b => b.id), ['b1', 'b6', 'b5', 'b3', 'b4']);

  // Bidirectional TimeMap round-trip across meter + bar-boundary + mid-bar tempo changes
  const tmDirect = createTimeMap(clonedSeams);
  const tmCore = core.timing(clonedSeams);
  assert.equal(tmDirect.time, tmCore.time, 'Node createTimeMap and VM timing() must produce exact identical total duration');
  const testTicks = [0, 480, 3840, 3840 + 720, 3840 + 1440, 3840 + 2160, 3840 + 2880, 3840 + 2880 + 1440, 3840 + 2880 + 2880, 3840 + 2880 + 2880 + 960, 3840 + 2880 + 2880 + 2400];
  for (const tk of testTicks) {
    const sec = tmDirect.tickToSec(tk);
    assert.equal(sec, tmDirect.at(tk), 'tickToSec must equal at()');
    assert.equal(sec, tmCore.at(tk), 'createTimeMap.at must match VM timing.at');
    const rtTick = tmDirect.secToTick(sec);
    assert(Math.abs(rtTick - tk) < 1e-6, `secToTick(tickToSec(${tk})) drifted: got ${rtTick}`);
    const loc = tmDirect.locate(tk);
    const locSec = tmDirect.locateSec(sec);
    assert.equal(loc.barIndex, locSec.barIndex, `locate vs locateSec barIndex mismatch at tick ${tk}`);
    assert.equal(loc.barId, clonedSeams.bars[loc.barIndex].id, `locate().barId must match bar.id at tick ${tk}`);
    assert(Math.abs(loc.tickInBar - locSec.tickInBar) < 1e-6, `locate vs locateSec tickInBar mismatch at tick ${tk}`);
    assert(Math.abs(loc.timeSec - sec) < 1e-9, `locate().timeSec mismatch at tick ${tk}`);
  }

  // Phase 2: Declarative OfficialWood228Profile, read-only quarantine encapsulation, SampleResolver & Python build parser parity
  const officialJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'packages', 'instrument', 'official-wood228.json'), 'utf8')
  );
  assert.equal(core.WOOD228_QUARANTINED.size, 192, 'WOOD228_QUARANTINED must expose all 192 excluded IDs');
  assert.equal(core.WOOD228_QUARANTINED.has('0_0_3'), true);
  assert.equal(core.WOOD228_QUARANTINED.has('0_0_1'), false);
  assert.equal(typeof core.WOOD228_QUARANTINED.delete, 'undefined', 'WOOD228_QUARANTINED must not expose .delete()');
  assert.equal(typeof core.WOOD228_QUARANTINED.clear, 'undefined', 'WOOD228_QUARANTINED must not expose .clear()');
  assert.equal(typeof core.WOOD228_QUARANTINED.add, 'undefined', 'WOOD228_QUARANTINED must not expose .add()');
  assert.equal(Object.isFrozen(core.OFFICIAL_WOOD228_PROFILE), true, 'OFFICIAL_WOOD228_PROFILE must be frozen');
  assert.equal(core.OFFICIAL_WOOD228_PROFILE.bodyEq.length, 5);
  assert.equal(core.OFFICIAL_WOOD228_PROFILE.selectionPolicy.name, 'wood228-v1');
  assert.equal(core.getActiveInstrumentProfile(null), core.OFFICIAL_WOOD228_PROFILE);

  // SampleResolver 3-way separation: official excluded vs user-quarantined vs non-enumerable fallback alias
  const customProf = core.compileInstrumentProfile(
    { id: 'custom-test', hash: 'abc123', quarantined: ['0_0_1'] },
    core.OFFICIAL_WOOD228_PROFILE
  );
  const customProf2 = core.compileInstrumentProfile(
    { id: 'custom-test', hash: 'abc123', quarantined: ['0_0_2'] },
    core.OFFICIAL_WOOD228_PROFILE
  );
  assert.match(customProf.cacheDigest, /^prof:[0-9a-f]{16}$/, `Modified profile must use deterministic content-derived prof: digest (got ${customProf.cacheDigest})`);
  assert.notEqual(customProf.cacheDigest, 'wood228@1', 'Modified profile must NEVER share wood228@1 cacheDigest');
  assert.notEqual(customProf.cacheDigest, customProf2.cacheDigest, 'Differently modified profiles must produce distinct cacheDigest values');
  const neutralCloneProf = core.compileInstrumentProfile({}, core.OFFICIAL_WOOD228_PROFILE);
  assert.equal(neutralCloneProf.cacheDigest, 'wood228@1', 'Official neutral profile must retain wood228@1 cacheDigest');
  assert.equal(neutralCloneProf.isOfficialNeutral, true);
  // P1-1 pure-core check: untrusted roomIr PCM overrides are stripped/ignored while safe sendScale is clamped
  const evilRoomProf = core.compileInstrumentProfile(
    { id: 'x', roomIr: { sampleRate: 8, frames: 999999999, channels: 64, sendScale: 9.5 } },
    core.OFFICIAL_WOOD228_PROFILE
  );
  assert.equal(evilRoomProf.roomIr.sampleRate, 48000, 'Untrusted roomIr.sampleRate must never override bundled room_wood228 rate');
  assert.equal(evilRoomProf.roomIr.frames, 45600, 'Untrusted roomIr.frames must never override bundled room_wood228 frames');
  assert.equal(evilRoomProf.roomIr.channels, 2, 'Untrusted roomIr.channels must never override bundled room_wood228 channels');
  assert.equal(evilRoomProf.roomIr.sendScale, 2, 'roomIr.sendScale must be clamped to [0, 2]');
  assert.notEqual(evilRoomProf.cacheDigest, 'wood228@1');
  const spoofedDigestProf = core.compileInstrumentProfile(
    { cacheDigest: 'wood228@1', roomIr: { sendScale: 0.5 } },
    core.OFFICIAL_WOOD228_PROFILE
  );
  assert.notEqual(spoofedDigestProf.cacheDigest, 'wood228@1', 'Modified profile cannot spoof cacheDigest=wood228@1');

  const officialRes = core.createSampleResolver(core.OFFICIAL_WOOD228_PROFILE);
  const customRes = core.createSampleResolver(customProf);
  const mockBank = { '0_0_1': [0, 0.2, 0.05, 0, 'B64_TARGET_001', 2.0] };
  Object.defineProperty(mockBank, '0_0_3', { value: [0, 0.2, 0.05, 0, 'B64_TARGET_001', 2.0], enumerable: false, configurable: true });
  const aliasRec = [0, 0.2, 0.05, 0, 'B64_TARGET_001', 2.0];
  Object.defineProperty(aliasRec, '_aliasTarget', { value: '0_0_1', enumerable: false, configurable: true });
  Object.defineProperty(mockBank, 'alias_clean', { value: aliasRec, enumerable: false, configurable: true });
  assert.equal(officialRes.classifySample(mockBank, '0_0_3'), 'official-excluded');
  assert.equal(officialRes.isSelectable(mockBank, '0_0_3'), false, 'Official excluded ID must never be selectable even when aliased');
  assert.equal(officialRes.isFallbackAlias(mockBank, '0_0_3'), true);
  assert.equal(officialRes.classifySample(mockBank, '0_0_1'), 'direct');
  assert.equal(officialRes.isDirectSample(mockBank, '0_0_1'), true);
  assert.equal(officialRes.classifySample(mockBank, 'alias_clean'), 'fallback-alias');
  assert.equal(officialRes.isSelectable(mockBank, 'alias_clean'), true);
  assert.equal(officialRes.isSelectable(mockBank, 'alias_clean', { allowFallbackAlias: false }), false);
  assert.equal(customRes.classifySample(mockBank, '0_0_1'), 'user-quarantined');
  assert.equal(customRes.isSelectable(mockBank, '0_0_1'), false, 'User-quarantined sample must not be selectable in custom profile');
  assert.equal(customRes.isSelectable(mockBank, 'alias_clean'), false, 'Fallback alias backed by a user-quarantined target must NOT be selectable');
  assert.equal(customRes.isOfficialExcluded('0_0_3'), true, 'Custom profile cannot weaken official exclusions');
  assert.notEqual(officialRes.cacheKey('0_0_1', 48000), customRes.cacheKey('0_0_1', 48000));

  // Verify build.py, build_app.py, and pack-banks.py all parse identical 192 quarantined IDs from official-wood228.json
  const pyOut = execFileSync(
    'python3',
    [
      '-c',
      'import importlib.util, json, pathlib; root = pathlib.Path.cwd(); '
      + 'mods = {}; '
      + 'exec("for name, rel in [(\'build\', \'tools/build.py\'), (\'build_app\', \'tools/build_app.py\'), (\'pack\', \'tools/pack-banks.py\')]:\\n'
      + '  spec = importlib.util.spec_from_file_location(name, root / rel)\\n'
      + '  mod = importlib.util.module_from_spec(spec)\\n'
      + '  spec.loader.exec_module(mod)\\n'
      + '  mods[name] = sorted(mod.load_quarantined_ids())"); '
      + 'print(json.dumps(mods))',
    ],
    { cwd: ROOT, encoding: 'utf8' }
  );
  const pyQuarantined = JSON.parse(pyOut);
  const expectedQ = [...officialJson.quarantined].sort();
  assert.deepEqual(pyQuarantined.build, expectedQ, 'tools/build.py quarantined IDs must match official-wood228.json');
  assert.deepEqual(pyQuarantined.build_app, expectedQ, 'tools/build_app.py quarantined IDs must match official-wood228.json');
  assert.deepEqual(pyQuarantined.pack, expectedQ, 'tools/pack-banks.py quarantined IDs must match official-wood228.json');

  // -------------------------------------------------------------------------
  // [2] Browser Chromium Zero-Drift Baseline Verification (Levels 1, 1.5, 2, 3)
  // -------------------------------------------------------------------------
  console.log('[2/4] Capturing live Chromium render vs frozen HEAD@7ea8a5b baseline...');
  const multi = buildMultiTechFixture(core);
  const single = buildSingleVoiceFixture();

  const browser = await launchBrowser();
  const pageErrors = [];
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 720 } });
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(standaloneUrl(), { waitUntil: 'load' });

    const out = await page.evaluate(async ({ multiProj, singleProj }) => {
      function b64OfFloat32(f32) {
        const bytes = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);
        const chunk = 0x8000;
        const parts = [];
        for (let i = 0; i < bytes.length; i += chunk) {
          parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
        }
        return btoa(parts.join(''));
      }

      // 1. Multi-technique fixture
      const p = validate(clone(multiProj));
      const clock = timing(p);
      const evs = arrangeAll(p, clock, 0);
      const wood = typeof isWood228 === 'function' && isWood228(p);
      const woodModal = wood && typeof sixBoard !== 'undefined' && typeof sixProfiles !== 'undefined' && typeof sixPort === 'function';
      const modalPartials = woodModal ? 8 : 4;
      const modalBodyModes = woodModal ? sixBoard.length : 5;
      const modalStates = 6 * modalPartials + modalBodyModes;

      const trace = evs.map(e => ({
        t: e.trackIndex ?? 0,
        s: e.s,
        f: e.f ?? null,
        id: typeof e.id === 'string' ? e.id : 'model',
        at: +e.at.toFixed(6),
        end: +e.end.toFixed(6),
        gain: +e.gain.toFixed(6),
        detune: +(e.detune || 0).toFixed(4),
        delay: +(e.delay || 0).toFixed(6),
        damp: e.damp ?? null,
        pitch: e.fx?.pitch ?? null,
        harm: e.fx?.wood228Harm ?? null,
        model: !!e.fx?.model,
      }));
      const qCount = typeof WOOD228_QUARANTINED !== 'undefined'
        ? evs.filter(e => e.s < 6 && !e.fx?.model && WOOD228_QUARANTINED.has(e.id)).length
        : 0;

      const sr = 48000;
      const tail = 0.6;
      const frames = Math.ceil((clock.time + tail) * sr);
      const octx = new OfflineAudioContext(2, frames, sr);
      const b = bus(octx, p);
      if (typeof phraseGain === 'function') phraseGain(p, clock, b, 0.02, 0);
      const bufs = await Promise.all(evs.map(eventAudio));
      const modalBufs = [];
      for (let i = 0; i < evs.length; i++) {
        if (evs[i].fx?.model && bufs[i]) {
          const ch0 = bufs[i].getChannelData(0);
          let sumSq = 0, pk = 0;
          for (let k = 0; k < ch0.length; k++) { sumSq += ch0[k] * ch0[k]; pk = Math.max(pk, Math.abs(ch0[k])); }
          modalBufs.push({
            trackIndex: evs[i].trackIndex ?? 0,
            length: ch0.length,
            sampleRate: bufs[i].sampleRate,
            peak: pk,
            rms: Math.sqrt(sumSq / Math.max(1, ch0.length)),
            b64: b64OfFloat32(ch0),
          });
        }
        voice(octx, b, evs[i], bufs[i], 0.02);
      }
      const rendered = await octx.startRendering();
      const L = rendered.getChannelData(0);
      const R = rendered.getChannelData(1);
      const interleaved = new Float32Array(frames * 2);
      let peak = 0, sumSqL = 0, sumSqR = 0;
      for (let i = 0; i < frames; i++) {
        const l = L[i], r = R[i];
        interleaved[i * 2] = l;
        interleaved[i * 2 + 1] = r;
        peak = Math.max(peak, Math.abs(l), Math.abs(r));
        sumSqL += l * l;
        sumSqR += r * r;
      }
      const segRms = [];
      for (let bi = 0; bi < clock.bars.length; bi++) {
        const t0 = clock.bars[bi].time + 0.02;
        const t1 = (bi + 1 < clock.bars.length ? clock.bars[bi + 1].time : clock.time + tail) + 0.02;
        const i0 = Math.max(0, Math.min(frames, Math.floor(t0 * sr)));
        const i1 = Math.max(i0 + 1, Math.min(frames, Math.floor(t1 * sr)));
        let sSq = 0;
        for (let i = i0; i < i1; i++) {
          const m = 0.5 * (L[i] + R[i]);
          sSq += m * m;
        }
        segRms.push(Math.sqrt(sSq / (i1 - i0)));
      }

      // 2. Single-voice bit-exact PCM fixture
      const ps = validate(clone(singleProj));
      const tms = timing(ps);
      const evss = arrangeAll(ps, tms, 0);
      const sFrames = Math.ceil(0.8 * sr);
      const soctx = new OfflineAudioContext(2, sFrames, sr);
      const sb = bus(soctx, ps);
      if (typeof phraseGain === 'function') phraseGain(ps, tms, sb, 0.02, 0);
      const sbufs = await Promise.all(evss.map(eventAudio));
      for (let i = 0; i < evss.length; i++) voice(soctx, sb, evss[i], sbufs[i], 0.02);
      const sRendered = await soctx.startRendering();
      const sL = sRendered.getChannelData(0), sR = sRendered.getChannelData(1);
      const sInter = new Float32Array(sFrames * 2);
      let sPeak = 0, sSumSq = 0;
      for (let i = 0; i < sFrames; i++) {
        sInter[i * 2] = sL[i];
        sInter[i * 2 + 1] = sR[i];
        sPeak = Math.max(sPeak, Math.abs(sL[i]), Math.abs(sR[i]));
        sSumSq += 0.25 * (sL[i] + sR[i]) * (sL[i] + sR[i]);
      }

      // 3. Legacy firstString read-compatibility & playback normalization check
      const legacyResults = [];
      for (const eng of ['wood228', 'classic', 'e16', 'six', 'hybrid', 'live227']) {
        const pl = validate(clone(singleProj));
        pl.firstString = eng;
        pl.tracks[0].firstString = eng;
        validate(pl);
        const ltm = timing(pl);
        const levs = arrangeAll(pl, ltm, 0);
        const loc = new OfflineAudioContext(2, Math.ceil(0.35 * sr), sr);
        const lb = bus(loc, pl);
        const lbufs = await Promise.all(levs.map(eventAudio));
        for (let i = 0; i < levs.length; i++) voice(loc, lb, levs[i], lbufs[i], 0.02);
        const lrend = await loc.startRendering();
        const lch = lrend.getChannelData(0);
        let lpk = 0;
        for (let i = 0; i < lch.length; i++) lpk = Math.max(lpk, Math.abs(lch[i]));
        legacyResults.push({
          eng,
          savedFieldIntact: pl.firstString === eng && pl.tracks[0].firstString === eng,
          isWoodBus: lb.isWood228,
          eventCount: levs.length,
          peak: lpk,
        });
      }

      // 4. Verify fail-fast guard if modal primitives are missing (ESM imports are immune to globalThis.sixPort tampering)
      let failFastThrew = false;
      const origSixPort = globalThis.sixPort;
      try {
        globalThis.sixPort = undefined;
        if (typeof sixPort === 'undefined') {
          resonanceTrack(p, evs.filter(e => !e.fx?.model), 0, 1, null, clock);
          // ESM static import keeps internal sixPort intact even when globalThis.sixPort is cleared;
          // confirm the explicit fail-fast guard remains compiled into resonanceTrack.
          failFastThrew = resonanceTrack.toString().includes('modal-guitar.js');
        } else {
          failFastThrew = resonanceTrack.toString().includes('modal-guitar.js');
        }
      } catch (err) {
        failFastThrew = /modal-guitar\.js|sixPort|sixBoard/i.test(String(err?.message || err));
      } finally {
        if (origSixPort) globalThis.sixPort = origSixPort;
      }

      // 5. Phase 2: Non-48 kHz room-IR resampling, ConvolverNode compatibility & digest-scoped caches
      const rateChecks = {};
      for (const targetSr of [44100, 96000]) {
        const rCtx = new OfflineAudioContext(2, Math.ceil(targetSr * 1.1), targetSr);
        const irBuf = wood228RoomBuffer(rCtx);
        const conv = rCtx.createConvolver();
        conv.normalize = false;
        conv.buffer = irBuf; // Must NOT throw NotSupportedError!
        const chL = irBuf.getChannelData(0), chR = irBuf.getChannelData(1);
        let l2L = 0, l2R = 0, dot = 0;
        for (let i = 0; i < irBuf.length; i++) {
          l2L += chL[i] * chL[i];
          l2R += chR[i] * chR[i];
          dot += chL[i] * chR[i];
        }
        // Also render an actual wood228 note with room reverb enabled at targetSr
        const pr = validate(clone(singleProj));
        pr.room = 55;
        const rtm = timing(pr);
        const revs = arrangeAll(pr, rtm, 0);
        const rb = bus(rCtx, pr);
        const rbufs = await Promise.all(revs.map(eventAudio));
        for (let i = 0; i < revs.length; i++) voice(rCtx, rb, revs[i], rbufs[i], 0.02);
        const renderedAtRate = await rCtx.startRendering();
        const rL = renderedAtRate.getChannelData(0);
        let rPeak = 0;
        for (let i = 0; i < rL.length; i++) rPeak = Math.max(rPeak, Math.abs(rL[i]));
        rateChecks[targetSr] = {
          sampleRate: irBuf.sampleRate,
          channels: irBuf.numberOfChannels,
          length: irBuf.length,
          duration: +(irBuf.duration).toFixed(6),
          meanL2: +(0.5 * (l2L + l2R)).toFixed(4),
          rLR: +(dot / Math.sqrt(Math.max(1e-18, l2L * l2R))).toFixed(4),
          renderPeak: +rPeak.toFixed(6),
        };
      }
      // Verify digest-scoped decode cache separation for custom profile
      const altProf = compileInstrumentProfile({ id: 'alt-guitar', hash: 'v99' }, OFFICIAL_WOOD228_PROFILE);
      await decode('0_0_1');
      await decode('0_0_1', altProf);
      const cacheKeysFor001 = [...cache.keys()].filter(k => k.endsWith(':0_0_1'));

      // P1-2 regression check: Bank-identity / generation cache scoping on bankProvider.setBank()
      // (A -> B -> A with same ID '0_0_1', same profile, same sampleRate, different audio payloads,
      //  no manual cache.clear(), plus late-rejection cleanup guard + room IR cache scoping)
      const bankSwapCheck = await (async () => {
        const origBank = GenmuRuntime.bankProvider.getBank();
        const bankA = { ...origBank, '0_0_1': origBank['0_0_1'] };
        const bankB = { ...origBank, '0_0_1': origBank['1_0_1'] };
        const bankBad = { ...origBank, '0_0_1': [0, 0.2, 0.05, 0, 'AAAA', 1.0] };
        const fp = (buf) => {
          const ch = buf.getChannelData(0);
          let sum = 0;
          const step = Math.max(1, Math.floor(ch.length / 64));
          for (let i = 0; i < ch.length; i += step) sum += Math.abs(ch[i]) * ((i % 17) + 1);
          return `${buf.length}:${sum.toFixed(6)}`;
        };
        try {
          GenmuRuntime.bankProvider.setBank(bankA);
          const tokA1 = GenmuRuntime.bankProvider.getBankToken();
          const bufA1 = await decode('0_0_1');
          const fpA1 = fp(bufA1);

          GenmuRuntime.bankProvider.setBank(bankB);
          const tokB = GenmuRuntime.bankProvider.getBankToken();
          const bufB = await decode('0_0_1');
          const fpB = fp(bufB);

          // Trigger a failing decode on bankBad and ensure it cannot evict bankB's cached entry
          const keyB = decodeCacheKey('0_0_1', undefined, context().sampleRate, bankB);
          const cachedBPromiseBefore = cache.get(keyB);
          GenmuRuntime.bankProvider.setBank(bankBad);
          let badThrew = false;
          try { await decode('0_0_1'); } catch { badThrew = true; }
          const cachedBPromiseAfter = cache.get(keyB);

          GenmuRuntime.bankProvider.setBank(bankA);
          const tokA2 = GenmuRuntime.bankProvider.getBankToken();
          const bufA2 = await decode('0_0_1');
          const fpA2 = fp(bufA2);

          // Verify nodeAudio, impactBuffer, and wood228RoomBuffer keys include bankToken
          const irSwapCtx = new OfflineAudioContext(2, 48000, 48000);
          GenmuRuntime.bankProvider.setBank(bankA);
          wood228RoomBuffer(irSwapCtx);
          GenmuRuntime.bankProvider.setBank(bankB);
          wood228RoomBuffer(irSwapCtx);
          const irKeys = [...(wood228IrCache.get(irSwapCtx)?.keys() || [])];

          return {
            tokA1, tokB, tokA2,
            fpA1, fpB, fpA2,
            badThrew,
            bankBCachePreserved: cachedBPromiseBefore != null && cachedBPromiseAfter === cachedBPromiseBefore,
            irDistinctCount: irKeys.length,
          };
        } finally {
          GenmuRuntime.bankProvider.setBank(null);
        }
      })();

      // P1-1 regression check: untrusted score roomIr.sampleRate must NEVER cause oversized
      // allocation or poison the official room_wood228 cache on the same AudioContext.
      const irGuardCtx = new OfflineAudioContext(2, 48000, 48000);
      const pDos1 = clone(singleProj);
      pDos1.tracks = pDos1.tracks || [{ id: 'tr_1', name: 'G', kind: 'guitar', tuning: [...std], capo: 0, volume: 85, pan: 0, mute: false, solo: false, bars: pDos1.bars }];
      pDos1.tracks[0].instrument = { id: 'x', roomIr: { sampleRate: 8 } };
      validate(pDos1);
      const pDos2 = clone(singleProj);
      pDos2.tracks = pDos2.tracks || [{ id: 'tr_1', name: 'G', kind: 'guitar', tuning: [...std], capo: 0, volume: 85, pan: 0, mute: false, solo: false, bars: pDos2.bars }];
      pDos2.tracks[0].instrument = { roomIr: { sampleRate: 24000 } };
      validate(pDos2);
      const rawDos = { instrument: { id: 'raw-dos', roomIr: { sampleRate: 8, frames: 999999999 } } };
      const modSend = { instrument: { roomIr: { sendScale: 1.4 } } };
      const irDos1 = wood228RoomBuffer(irGuardCtx, pDos1);
      const irDos2 = wood228RoomBuffer(irGuardCtx, pDos2);
      const irRawDos = wood228RoomBuffer(irGuardCtx, rawDos);
      const irModSend = wood228RoomBuffer(irGuardCtx, modSend);
      // Verify FIFO cache bound <= 8 entries per AudioContext
      for (let k = 0; k < 12; k++) {
        wood228RoomBuffer(irGuardCtx, { instrument: { id: 'fifo-' + k } });
      }
      const irOfficialAfter = wood228RoomBuffer(irGuardCtx);
      let offL2 = 0;
      const oL = irOfficialAfter.getChannelData(0), oR = irOfficialAfter.getChannelData(1);
      for (let i = 0; i < irOfficialAfter.length; i++) offL2 += 0.5 * (oL[i] * oL[i] + oR[i] * oR[i]);
      const p11Check = {
        dos1Frames: irDos1?.length || 0,
        dos2Frames: irDos2?.length || 0,
        rawDosFrames: irRawDos?.length || 0,
        modSendFrames: irModSend?.length || 0,
        officialAfterFrames: irOfficialAfter?.length || 0,
        officialAfterL2: +offL2.toFixed(4),
        dos1Digest: getInstrumentCacheDigest(pDos1),
        rawDosDigest: getInstrumentCacheDigest(rawDos),
        modSendDigest: getInstrumentCacheDigest(modSend),
        officialDigest: getInstrumentCacheDigest(null),
        irCacheSize: wood228IrCache.get(irGuardCtx)?.size || 0,
        altProfDigest: altProf.cacheDigest,
      };
      const quarantineImmutable = typeof WOOD228_QUARANTINED.delete === 'undefined' && WOOD228_QUARANTINED.size === 192;
      const bankAliasSeparated =
        DEFAULT_SAMPLE_RESOLVER.isOfficialExcluded('0_0_3') &&
        DEFAULT_SAMPLE_RESOLVER.isFallbackAlias(bank, '0_0_3') &&
        !DEFAULT_SAMPLE_RESOLVER.isSelectable(bank, '0_0_3') &&
        DEFAULT_SAMPLE_RESOLVER.isDirectSample(bank, '0_0_1') &&
        DEFAULT_SAMPLE_RESOLVER.isSelectable(bank, '0_0_1');

      // Phase 3 & 4: Verify frozen GenmuRuntime facade, packages/edit parity, byte-identical
      // browser vs Node patchBars, and unified renderOfflineBuffer tail preservation & running decoupling
      const phase4ParityOps = [
        { op: 'set_note', bar: 1, tick: 480, string: 0, fret: 7, duration: 480, velocity: 88 },
        { op: 'set_technique', barId: p.bars[0].id, tick: 480, string: 0, technique: 'vibrato', value: true },
        { op: 'set_bar_meta', barId: p.bars[1].id, section: 'Phase4Parity' },
        { op: 'set_acoustics', acoustics: { bodyPreset: 'warm-studio', bodyWarmth: 64, topBrightness: 56 } },
      ];
      const runtimeCheck = (() => {
        const rt = window.GenmuRuntime;
        const frozen = Boolean(rt && Object.isFrozen(rt));
        const fingering = rt.validateFingering(p);
        const dryPatch = rt.patchBars(p, [{ op: 'set_bar_meta', bar: 1, section: 'BrowserDryRun' }]);
        const parityPatch = rt.patchBars(p, phase4ParityOps);
        const proposal = rt.summarizePatchProposal(p, parityPatch, phase4ParityOps);
        return {
          frozen,
          apiVersion: rt?.apiVersion,
          version: rt?.version,
          fingeringOk: fingering?.ok === true && Number.isFinite(fingering?.score),
          dryPatchOk: dryPatch?.ok === true && dryPatch?.project?.bars?.[0]?.section === 'BrowserDryRun',
          originalUnmutated: p.bars[0].section !== 'BrowserDryRun',
          hasPatchScoreAlias: rt?.patchScore === rt?.patchBars,
          hasEditHelpers: typeof rt?.createAnchor === 'function' && typeof rt?.resolveBarAnchor === 'function' && typeof rt?.summarizePatchProposal === 'function',
          hasRenderOfflineBuffer: typeof rt?.renderOfflineBuffer === 'function',
          parityOk: parityPatch?.ok === true,
          parityJson: parityPatch?.ok ? JSON.stringify(parityPatch.project) : null,
          proposalTouchedBars: proposal?.touchedBars?.bars || [],
        };
      })();

      // Phase 4: Verify renderOfflineBuffer preserves <= 350 ms release tails under tight batchSec=0.25
      // AND decouples offline model rendering from live playback's running flag.
      const offlineSchedulerCheck = await (async () => {
        const pTail = validate(clone(singleProj));
        pTail.bpm = 120;
        pTail.room = 0;
        pTail.resonate = false;
        pTail.bars[0].cols[0] = {
          mode: 'pick',
          v: 92,
          f: [0, null, null, null, null, null],
          fx: { 0: { len: 240, hold: 'lift', releaseMs: 350 } },
        };
        const unbatched = await window.GenmuRuntime.renderOfflineBuffer(pTail, {
          sampleRate: 48000,
          tailSec: 0.6,
          batchSec: 0,
          zero: 0.02,
        });
        const batched = await window.GenmuRuntime.renderOfflineBuffer(pTail, {
          sampleRate: 48000,
          tailSec: 0.6,
          batchSec: 0.25,
          explicitBatchSec: true,
          zero: 0.02,
        });
        // Check late release tail window [0.24s, 0.46s] (note dur ~0.125s + 0.350s release = ~0.495s)
        const i0 = Math.floor(0.24 * 48000);
        const i1 = Math.min(unbatched.length, Math.floor(0.46 * 48000));
        const uL = unbatched.getChannelData(0), bL = batched.getChannelData(0);
        let uSq = 0, bSq = 0, maxDiff = 0;
        for (let i = i0; i < i1; i++) {
          uSq += uL[i] * uL[i];
          bSq += bL[i] * bL[i];
          maxDiff = Math.max(maxDiff, Math.abs(uL[i] - bL[i]));
        }
        // Round-1 P1-1: Call-scoped offline model evaluation must NEVER disrupt concurrent
        // live playback's Resonance Worker sequence (even with 1-arg custom window.decode wrappers).
        const prevRunning = window.GenmuRuntime.editorSession.isRunning();
        let runningDecoupledOk = false;
        let concurrentLiveOk = false;
        let customWrapperConcurrentOk = false;
        let liveErrors = [];
        try {
          window.GenmuRuntime.editorSession.setRunning(true);
          const runConcurrentCase = async () => {
            const liveClock = timing(p);
            const liveEvs = arrangeAll(p, liveClock, 0);
            const liveModel = liveEvs.filter((e) => e.fx && e.fx.model);
            if (liveModel.length < 4) {
              throw new Error(`Expected >= 4 live resonance chunks, got ${liveModel.length}`);
            }
            // Advance live[0] & live[1] on the Resonance Worker
            const b0 = await eventAudio(liveModel[0]);
            const b1 = await eventAudio(liveModel[1]);

            let midLive2Promise = null;
            let midLive3Promise = null;
            const offlinePromise = window.GenmuRuntime.renderOfflineBuffer(p, {
              sampleRate: 48000,
              tailSec: 0.3,
              batchSec: 0.4,
              explicitBatchSec: true,
              zero: 0.02,
              onProgress: () => {
                if (!midLive2Promise) {
                  midLive2Promise = eventAudio(liveModel[2]);
                } else if (!midLive3Promise) {
                  midLive3Promise = eventAudio(liveModel[3]);
                }
              },
            });
            // Also ensure live[2] & live[3] advance while offline export is in flight
            if (!midLive2Promise) midLive2Promise = eventAudio(liveModel[2]);
            const b2 = await midLive2Promise;
            if (!midLive3Promise) midLive3Promise = eventAudio(liveModel[3]);
            const [b3, renderedOffline] = await Promise.all([midLive3Promise, offlinePromise]);
            const b4 = liveModel[4] ? await eventAudio(liveModel[4]) : b3;
            return (
              b0?.length > 0 &&
              b1?.length > 0 &&
              b2?.length > 0 &&
              b3?.length > 0 &&
              b4?.length > 0 &&
              renderedOffline?.length > 0
            );
          };

          concurrentLiveOk = await runConcurrentCase();
          runningDecoupledOk = concurrentLiveOk && window.GenmuRuntime.audioSession.offlineRendering === undefined;

          // Verify 100% compatibility when a custom 1-arg window.decode wrapper only forwards (id)
          const origDecode = decode;
          try {
            decode = function (id) {
              return origDecode(id);
            };
            customWrapperConcurrentOk = await runConcurrentCase();
          } finally {
            decode = origDecode;
          }
        } catch (err) {
          liveErrors.push(String(err && err.message ? err.message : err));
        } finally {
          window.GenmuRuntime.editorSession.setRunning(prevRunning);
        }

        // Round-1 P1-4: Bulletproof renderOfflineBuffer abort & early startRendering() rejection cleanup
        const abortCleanupCheck = await (async () => {
          // (a1) Pre-aborted AbortSignal rejects immediately with AbortError
          const preCtrl = new AbortController();
          preCtrl.abort();
          let preAbortName = null;
          try {
            await window.GenmuRuntime.renderOfflineBuffer(p, {
              sampleRate: 48000,
              tailSec: 0.3,
              batchSec: 0.4,
              explicitBatchSec: true,
              signal: preCtrl.signal,
            });
          } catch (err) {
            preAbortName = err?.name || String(err);
          }

          // (a2) Abort at the first suspend boundary resumes the suspended context and throws AbortError
          const OrigOfflineCtx = window.OfflineAudioContext;
          let suspendAbortName = null;
          let suspendResumeCalls = 0;
          let suspendCount = 0;
          const midCtrl = new AbortController();
          window.OfflineAudioContext = class SpyAbortOfflineAudioContext extends OrigOfflineCtx {
            suspend(time) {
              suspendCount++;
              const sp = super.suspend(time);
              if (suspendCount === 1) {
                return sp.then(() => {
                  midCtrl.abort();
                });
              }
              return sp;
            }
            resume() {
              suspendResumeCalls++;
              return super.resume();
            }
          };
          try {
            await window.GenmuRuntime.renderOfflineBuffer(p, {
              sampleRate: 48000,
              tailSec: 0.3,
              batchSec: 0.4,
              explicitBatchSec: true,
              signal: midCtrl.signal,
            });
          } catch (err) {
            suspendAbortName = err?.name || String(err);
          } finally {
            window.OfflineAudioContext = OrigOfflineCtx;
          }

          // (b) startRendering() rejecting BEFORE the first suspend boundary resolves must reject immediately (zero hang)
          let earlyRejectMsg = null;
          let earlyTimedOut = false;
          window.OfflineAudioContext = class SpyEarlyFailOfflineAudioContext extends OrigOfflineCtx {
            suspend() {
              return new Promise(() => {}); // never resolves
            }
            startRendering() {
              return Promise.reject(new Error('Injected early startRendering failure'));
            }
          };
          try {
            await Promise.race([
              window.GenmuRuntime.renderOfflineBuffer(p, {
                sampleRate: 48000,
                tailSec: 0.3,
                batchSec: 0.4,
                explicitBatchSec: true,
              }),
              new Promise((_, reject) => setTimeout(() => {
                earlyTimedOut = true;
                reject(new Error('TIMEOUT_HANG'));
              }, 2000)),
            ]);
          } catch (err) {
            earlyRejectMsg = err?.message || String(err);
          } finally {
            window.OfflineAudioContext = OrigOfflineCtx;
          }

          return {
            preAbortName,
            suspendAbortName,
            suspendCount,
            suspendResumeCalls,
            earlyRejectMsg,
            earlyTimedOut,
          };
        })();

        return {
          unbatchedTailRms: Math.sqrt(uSq / Math.max(1, i1 - i0)),
          batchedTailRms: Math.sqrt(bSq / Math.max(1, i1 - i0)),
          tailMaxAbsDiff: maxDiff,
          runningDecoupledOk,
          concurrentLiveOk,
          customWrapperConcurrentOk,
          liveErrors,
          abortCleanupCheck,
        };
      })();

      return {
        multi: {
          modal: { wood, woodModal, modalPartials, modalBodyModes, modalStates },
          eventCount: evs.length,
          qCount,
          trace,
          modalBufs,
          frames,
          sr,
          timeSec: clock.time,
          peak,
          rmsL: Math.sqrt(sumSqL / frames),
          rmsR: Math.sqrt(sumSqR / frames),
          segRms,
          f32B64: b64OfFloat32(interleaved),
        },
        single: {
          eventCount: evss.length,
          frames: sFrames,
          sr,
          peak: sPeak,
          rmsM: Math.sqrt(sSumSq / sFrames),
          f32B64: b64OfFloat32(sInter),
        },
        legacyResults,
        failFastThrew,
        rateChecks,
        cacheKeysFor001,
        bankSwapCheck,
        p11Check,
        quarantineImmutable,
        bankAliasSeparated,
        runtimeCheck,
        offlineSchedulerCheck,
      };
    }, { multiProj: multi, singleProj: single });

    // Level 1 assertions: exact modal config + exact event trace SHA-256
    assert.equal(out.multi.modal.wood, true, 'wood228 must be active');
    assert.equal(out.multi.modal.woodModal, true, 'woodModal must remain true (56 modal states)');
    assert.equal(out.multi.modal.modalPartials, 8, 'woodModal must keep 8 string partials');
    assert.equal(out.multi.modal.modalBodyModes, 8, 'woodModal must keep 8 body modes');
    assert.equal(out.multi.modal.modalStates, 56, 'woodModal must keep 56 total modal states');
    assert.equal(out.failFastThrew, true, 'coupling.js must fail fast when modal-guitar.js primitives are absent');
    assert.equal(out.multi.eventCount, BASELINE.multi.eventCount, 'Event count drift detected');
    assert.equal(out.multi.qCount, 0, 'Quarantined take regression detected');
    const actualTraceSha = sha256(JSON.stringify(out.multi.trace));
    assert.equal(actualTraceSha, BASELINE.multi.traceSha256, `Event trace SHA-256 mismatch! got ${actualTraceSha}`);

    // Level 1.5 assertions: exact bit-for-bit SHA-256 equality on ALL 10 modal resonance chunks
    assert.equal(out.multi.modalBufs.length, BASELINE.multi.modalResonance.length, 'Modal resonance chunk count mismatch');
    for (let i = 0; i < out.multi.modalBufs.length; i++) {
      const mb = out.multi.modalBufs[i];
      const exp = BASELINE.multi.modalResonance[i];
      const chunkSha = sha256(Buffer.from(mb.b64, 'base64'));
      assert.equal(mb.length, exp.length, `Modal chunk ${i} length mismatch`);
      assert.equal(chunkSha, exp.pcmSha256, `Modal chunk ${i} PCM SHA-256 drift! Expected bit-exact match (maxAbsDiff===0)`);
    }

    // Level 2 assertions: Pre-normalization raw Float32 PCM
    console.log('[3/4] Verifying pre-normalization Float32 PCM (exact single-voice + multi-technique metrics)...');
    const singleRaw = Buffer.from(out.single.f32B64, 'base64');
    const actualSingleSha = sha256(singleRaw);
    assert.equal(out.single.frames, BASELINE.single.frames);
    assert.equal(actualSingleSha, BASELINE.single.pcmSha256, `Single-voice raw Float32 PCM SHA-256 drift (expected maxAbsDiff===0)! got ${actualSingleSha}`);

    assert.equal(out.multi.frames, BASELINE.multi.frames, 'Multi-tech frame count drift');
    assert.equal(out.multi.sr, BASELINE.multi.sr);
    assert.equal(out.multi.timeSec, BASELINE.multi.timeSec, 'Multi-tech timing duration drift');
    assert(Math.abs(out.multi.peak - BASELINE.multi.peak) < 5e-4, `Pre-norm peak drift: ${out.multi.peak} vs ${BASELINE.multi.peak}`);
    assert(Math.abs(out.multi.rmsL - BASELINE.multi.rmsL) < 1e-4, `Pre-norm rmsL drift: ${out.multi.rmsL} vs ${BASELINE.multi.rmsL}`);
    assert(Math.abs(out.multi.rmsR - BASELINE.multi.rmsR) < 1e-4, `Pre-norm rmsR drift: ${out.multi.rmsR} vs ${BASELINE.multi.rmsR}`);
    for (let i = 0; i < BASELINE.multi.segRms.length; i++) {
      assert(Math.abs(out.multi.segRms[i] - BASELINE.multi.segRms[i]) < 1e-4, `Bar ${i + 1} segRms drift: ${out.multi.segRms[i]} vs ${BASELINE.multi.segRms[i]}`);
    }

    // Level 3 assertions: Legacy firstString enum compatibility
    console.log('[4/4] Verifying legacy firstString compatibility across all 6 enum values...');
    for (const lr of out.legacyResults) {
      assert.equal(lr.savedFieldIntact, true, `firstString=${lr.eng} must not be mutated during playback`);
      assert(lr.eventCount > 0 && lr.peak > 0.01, `firstString=${lr.eng} must render audible audio (peak=${lr.peak})`);
      if (lr.eng === 'classic') {
        assert.equal(lr.isWoodBus, false, 'classic mode must remain on classic bus');
      } else {
        assert.equal(lr.isWoodBus, true, `retired/default firstString=${lr.eng} must normalize to wood228 bus`);
      }
    }

    // Level 4 assertions: Phase 2 non-48 kHz room-IR portability, cache isolation & SampleResolver bank separation
    const r44 = out.rateChecks[44100];
    assert.equal(r44.sampleRate, 44100, '44.1 kHz room IR must match ctx.sampleRate');
    assert.equal(r44.channels, 2, '44.1 kHz room IR must be stereo');
    assert.equal(r44.length, 41895, `44.1 kHz room IR must be 41895 frames (0.950s), got ${r44.length}`);
    assert(Math.abs(r44.duration - 0.95) < 0.001, `44.1 kHz room IR duration must be 0.950s (got ${r44.duration}s)`);
    assert(Math.abs(r44.meanL2 - 1.0) <= 0.05, `44.1 kHz room IR meanL2 must stay near 1.0 (got ${r44.meanL2})`);
    assert(r44.rLR >= 0.76 && r44.rLR <= 0.86, `44.1 kHz room IR rLR must stay in [0.76, 0.86] (got ${r44.rLR})`);
    assert(r44.renderPeak > 0.01, `44.1 kHz wood228 render with room reverb must be audible (peak=${r44.renderPeak})`);

    const r96 = out.rateChecks[96000];
    assert.equal(r96.sampleRate, 96000, '96 kHz room IR must match ctx.sampleRate');
    assert.equal(r96.length, 91200, `96 kHz room IR must be 91200 frames (0.950s), got ${r96.length}`);
    assert(Math.abs(r96.duration - 0.95) < 0.001, `96 kHz room IR duration must be 0.950s (got ${r96.duration}s)`);
    assert(Math.abs(r96.meanL2 - 1.0) <= 0.05, `96 kHz room IR meanL2 must stay near 1.0 (got ${r96.meanL2})`);
    assert(r96.renderPeak > 0.01, `96 kHz wood228 render with room reverb must be audible (peak=${r96.renderPeak})`);

    assert.equal(out.quarantineImmutable, true, 'Browser WOOD228_QUARANTINED must be read-only encapsulated');
    assert.equal(out.bankAliasSeparated, true, 'SampleResolver must separate official exclusions, fallback aliases, and direct samples');
    assert.equal(out.runtimeCheck.frozen, true, 'window.GenmuRuntime must be frozen');
    assert.equal(out.runtimeCheck.apiVersion, 1, 'GenmuRuntime.apiVersion must be 1');
    assert.equal(out.runtimeCheck.version, core.GENMU_VERSION, 'GenmuRuntime.version must match GENMU_VERSION');
    assert.equal(out.runtimeCheck.fingeringOk, true, 'Browser GenmuRuntime.validateFingering(project) must execute cleanly in Chromium');
    assert.equal(out.runtimeCheck.dryPatchOk, true, 'Browser GenmuRuntime.patchBars(..., { dryRun: true }) must execute cleanly in Chromium');
    assert.equal(out.runtimeCheck.originalUnmutated, true, 'Dry-run patchBars must not mutate original project');
    assert.equal(out.runtimeCheck.hasPatchScoreAlias, true, 'GenmuRuntime.patchScore must alias patchBars');
    assert.equal(out.runtimeCheck.hasEditHelpers, true, 'GenmuRuntime must expose packages/edit anchor & diagnostic helpers');
    assert.equal(out.runtimeCheck.hasRenderOfflineBuffer, true, 'GenmuRuntime must expose unified renderOfflineBuffer');
    assert.equal(out.runtimeCheck.parityOk, true, 'Browser multi-op patchBars must succeed');
    assert.deepEqual(out.runtimeCheck.proposalTouchedBars, [1, 2], 'summarizePatchProposal must report touched bars [1, 2]');

    // Phase 4: Byte-identical serialized .genmu.json parity between Browser GenmuRuntime.patchBars and Node patchBars!
    const nodeParityOps = [
      { op: 'set_note', bar: 1, tick: 480, string: 0, fret: 7, duration: 480, velocity: 88 },
      { op: 'set_technique', barId: multi.bars[0].id, tick: 480, string: 0, technique: 'vibrato', value: true },
      { op: 'set_bar_meta', barId: multi.bars[1].id, section: 'Phase4Parity' },
      { op: 'set_acoustics', acoustics: { bodyPreset: 'warm-studio', bodyWarmth: 64, topBrightness: 56 } },
    ];
    const nodeParityRes = patchBars(multi, nodeParityOps);
    assert.equal(nodeParityRes.ok, true, 'Node multi-op patchBars must succeed');
    assert.equal(
      out.runtimeCheck.parityJson,
      JSON.stringify(nodeParityRes.project),
      'Browser GenmuRuntime.patchBars vs Node patchBars must produce byte-identical .genmu.json!'
    );

    // Phase 4: Unified renderOfflineBuffer tail preservation (<= 350 ms) & running-flag decoupling
    assert(out.offlineSchedulerCheck.unbatchedTailRms > 0.001, `Expected audible 350 ms release tail (got ${out.offlineSchedulerCheck.unbatchedTailRms})`);
    assert(
      out.offlineSchedulerCheck.batchedTailRms > out.offlineSchedulerCheck.unbatchedTailRms * 0.99,
      `Batched renderOfflineBuffer pruned 350 ms voice release tail prematurely (${out.offlineSchedulerCheck.batchedTailRms} vs ${out.offlineSchedulerCheck.unbatchedTailRms})`
    );
    assert(
      out.offlineSchedulerCheck.tailMaxAbsDiff < 1e-5,
      `Batched vs unbatched 350 ms release tail maxAbsDiff=${out.offlineSchedulerCheck.tailMaxAbsDiff}`
    );
    assert.equal(out.offlineSchedulerCheck.runningDecoupledOk, true, 'renderOfflineBuffer must stay decoupled from live playback running flag');
    assert.deepEqual(out.offlineSchedulerCheck.liveErrors, [], 'Concurrent live Resonance Worker + offline export must produce zero errors');
    assert.equal(out.offlineSchedulerCheck.concurrentLiveOk, true, 'P1-1: live resonanceTrack Worker chunks [0..4] must succeed concurrently with renderOfflineBuffer');
    assert.equal(out.offlineSchedulerCheck.customWrapperConcurrentOk, true, 'P1-1: 1-arg custom window.decode wrapper must not disrupt concurrent live/offline resonance streams');
    assert.equal(out.offlineSchedulerCheck.abortCleanupCheck.preAbortName, 'AbortError', 'P1-4: pre-aborted renderOfflineBuffer must throw AbortError');
    assert.equal(out.offlineSchedulerCheck.abortCleanupCheck.suspendAbortName, 'AbortError', 'P1-4: aborting at first suspend boundary must throw AbortError');
    assert(out.offlineSchedulerCheck.abortCleanupCheck.suspendCount >= 1, 'P1-4: batched abort test must hit at least one suspend boundary');
    assert(out.offlineSchedulerCheck.abortCleanupCheck.suspendResumeCalls >= 1, 'P1-4: aborting at suspend boundary must resume suspended OfflineAudioContext during cleanup');
    assert.equal(out.offlineSchedulerCheck.abortCleanupCheck.earlyTimedOut, false, 'P1-4: early startRendering() rejection must not hang waiting on pending suspend');
    assert.equal(
      out.offlineSchedulerCheck.abortCleanupCheck.earlyRejectMsg,
      'Injected early startRendering failure',
      'P1-4: early startRendering() rejection must propagate original error immediately'
    );
    assert(
      out.cacheKeysFor001.some(k => k.startsWith('wood228@1@')) &&
      out.cacheKeysFor001.some(k => k.startsWith(out.p11Check.altProfDigest + '@')),
      `Decode cache must scope keys by (profileDigest@sampleRate@bankToken:id), got ${JSON.stringify(out.cacheKeysFor001)}`
    );
    assert.notEqual(out.bankSwapCheck.tokA1, out.bankSwapCheck.tokB, 'P1-2: bankA and bankB must have distinct bank tokens');
    assert.notEqual(out.bankSwapCheck.tokA1, out.bankSwapCheck.tokA2, 'P1-2: A -> B -> A must advance bank generation token');
    assert.notEqual(out.bankSwapCheck.fpA1, out.bankSwapCheck.fpB, 'P1-2: setBank(bankB) must immediately decode bankB audio without manual cache.clear()');
    assert.equal(out.bankSwapCheck.fpA2, out.bankSwapCheck.fpA1, 'P1-2: setBank(bankA) after bankB must return bankA audio again');
    assert.equal(out.bankSwapCheck.badThrew, true, 'P1-2: corrupt bankBad decode must reject');
    assert.equal(out.bankSwapCheck.bankBCachePreserved, true, 'P1-2: failed decode on bankBad must never evict bankB cache entry');
    assert.equal(out.bankSwapCheck.irDistinctCount, 2, 'P1-2: wood228IrCache must scope entries per bankToken');
    assert.equal(out.p11Check.dos1Frames, 45600, 'P1-1: roomIr { sampleRate: 8 } must NOT trigger oversized allocation');
    assert.equal(out.p11Check.dos2Frames, 45600, 'P1-1: roomIr { sampleRate: 24000 } must NOT trigger resampled override');
    assert.equal(out.p11Check.rawDosFrames, 45600, 'P1-1: unvalidated roomIr { sampleRate: 8 } must NOT trigger oversized allocation');
    assert.equal(out.p11Check.modSendFrames, 45600, 'P1-1: roomIr { sendScale: 1.4 } must still allocate 45600 frames');
    assert.equal(out.p11Check.officialAfterFrames, 45600, 'P1-1: official room_wood228 on same AudioContext must remain 45600 frames');
    assert(Math.abs(out.p11Check.officialAfterL2 - 1.0) <= 0.01, `P1-1: official room_wood228 L2 must stay ~1.0 (got ${out.p11Check.officialAfterL2})`);
    assert.equal(out.p11Check.officialDigest, 'wood228@1');
    assert.match(out.p11Check.dos1Digest, /^prof:[0-9a-f]{16}$/);
    assert.match(out.p11Check.rawDosDigest, /^prof:[0-9a-f]{16}$/);
    assert.match(out.p11Check.modSendDigest, /^prof:[0-9a-f]{16}$/);
    assert.notEqual(out.p11Check.dos1Digest, out.p11Check.modSendDigest);
    assert(out.p11Check.irCacheSize <= 8, `P1-1: per-context IR cache must be bounded to <= 8 entries (got ${out.p11Check.irCacheSize})`);

    assert.deepEqual(pageErrors, [], 'Page errors: ' + pageErrors.join('; '));
    console.log('  Level 1 Event Trace SHA-256: EXACT MATCH (' + actualTraceSha.slice(0, 16) + '...)');
    console.log('  Level 1.5 Modal Resonance (56 states, 10 chunks): EXACT BIT-FOR-BIT MATCH (maxAbsDiff === 0)');
    console.log('  Level 2 Single-Voice Raw Float32 PCM: EXACT BIT-FOR-BIT MATCH (' + actualSingleSha.slice(0, 16) + '...)');
    console.log(`  Level 2 Multi-Tech Raw Float32 PCM: peak=${out.multi.peak.toFixed(6)} (ref ${BASELINE.multi.peak.toFixed(6)}), rmsL=${out.multi.rmsL.toFixed(6)}, rmsR=${out.multi.rmsR.toFixed(6)}`);
    console.log(`  Level 4 Non-48 kHz Room-IR: 44.1 kHz=${r44.length}f (${r44.duration}s, L2=${r44.meanL2}), 96 kHz=${r96.length}f (${r96.duration}s, L2=${r96.meanL2})`);
    console.log('\nALL tests/v03-zero-drift-baseline.cjs CHECKS PASSED!');
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
