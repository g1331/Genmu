'use strict';

const assert = require('node:assert/strict');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');

/**
 * Real Standard MIDI File (SMF Format 1) binary parser.
 * Parses MThd header + every MTrk chunk, VLQ delta ticks, Meta events (tempo,
 * time signature, track name, marker), and channel Note On / Note Off events.
 */
function parseSmfMidi(bytes) {
  const buf = Buffer.from(bytes);
  let p = 0;

  function readAscii(n) {
    const s = buf.toString('ascii', p, p + n);
    p += n;
    return s;
  }
  function readU16() {
    const v = buf.readUInt16BE(p);
    p += 2;
    return v;
  }
  function readU32() {
    const v = buf.readUInt32BE(p);
    p += 4;
    return v;
  }
  function readVLQ() {
    let v = 0;
    let b = 0;
    do {
      b = buf[p++];
      v = (v << 7) | (b & 0x7f);
    } while (b & 0x80);
    return v;
  }

  const hdr = readAscii(4);
  assert.equal(hdr, 'MThd', 'MIDI must begin with MThd header');
  const hdrLen = readU32();
  assert.equal(hdrLen, 6, 'SMF header length must be 6');
  const format = readU16();
  const ntrks = readU16();
  const division = readU16();
  p = 8 + hdrLen;

  const tracks = [];
  for (let ti = 0; ti < ntrks; ti++) {
    const id = readAscii(4);
    assert.equal(id, 'MTrk', `Track ${ti} must begin with MTrk`);
    const len = readU32();
    const end = p + len;
    let tick = 0;
    let runningStatus = 0;
    const events = [];
    let name = '';

    while (p < end) {
      tick += readVLQ();
      let status = buf[p];
      if (status < 0x80) {
        status = runningStatus;
      } else {
        p++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        const metaType = buf[p++];
        const mlen = readVLQ();
        const data = buf.subarray(p, p + mlen);
        p += mlen;
        if (metaType === 0x03) name = Buffer.from(data).toString('utf8');
        if (metaType === 0x51 && data.length === 3) {
          const usPerQuarter = (data[0] << 16) | (data[1] << 8) | data[2];
          events.push({ tick, type: 'tempo', usPerQuarter, bpm: 60000000 / usPerQuarter });
        } else {
          events.push({ tick, type: 'meta', metaType, data: Array.from(data) });
        }
      } else if (status === 0xf0 || status === 0xf7) {
        const slen = readVLQ();
        p += slen;
      } else {
        const hi = status & 0xf0;
        const ch = status & 0x0f;
        const d1 = buf[p++];
        const d2 = (hi === 0xc0 || hi === 0xd0) ? null : buf[p++];
        if (hi === 0x90 && d2 > 0) {
          events.push({ tick, type: 'noteOn', ch, note: d1, vel: d2 });
        } else if (hi === 0x80 || (hi === 0x90 && d2 === 0)) {
          events.push({ tick, type: 'noteOff', ch, note: d1, vel: d2 || 0 });
        } else {
          events.push({ tick, type: 'channel', status: hi, ch, d1, d2 });
        }
      }
    }
    assert.equal(p, end, `Track ${ti} ended cleanly at chunk boundary`);
    tracks.push({ index: ti, name, events });
  }
  return { format, ntrks, division, tracks };
}

/** Generate a valid PCM WAV buffer (16-bit mono, quiet low-level sine) for real HTMLAudioElement playback. */
function makeTestWavBytes(durationSec = 12, sampleRate = 8000) {
  const numSamples = Math.floor(durationSec * sampleRate);
  const dataBytes = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const dv = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  dv.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  writeStr(36, 'data');
  dv.setUint32(40, dataBytes, true);
  for (let i = 0; i < numSamples; i++) {
    dv.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 200), true);
  }
  return Array.from(new Uint8Array(buf));
}

(async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ offline: true, locale: 'zh-CN', viewport: { width: 1280, height: 720 } });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));

    await page.goto(standaloneUrl());
    await page.click('#editView');
    await page.waitForSelector('#scoreViewport .scSvg');

    // =========================================================================
    // 1. Practice Loop Speed Ramp (Item 1)
    //    4/4 single bar, base 200 BPM, loop enabled, speed ramp 90% -> 100%, +5% per loop
    // =========================================================================
    const rampRes = await page.evaluate(async () => {
      const p = blank();
      p.title = 'SpeedRampTest';
      p.base = 200;
      p.bpm = 180; // 90% of 200 BPM -> 1.333 s/bar
      p.bars = [bar(4, 4)];
      p.bars[0].cols[0] = { ...column('pick', 80), f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
      p.bars[0].cols[960] = { ...column('pick', 80), f: [2, null, null, null, null, null], fx: { 0: { len: 960 } } };
      p.bars[0].cols[1920] = { ...column('pick', 80), f: [4, null, null, null, null, null], fx: { 0: { len: 960 } } };
      p.bars[0].cols[2880] = { ...column('pick', 80), f: [5, null, null, null, null, null], fx: { 0: { len: 960 } } };
      syncActiveTrack(p);
      replace(p);

      const undoBefore = undo.length;
      const dirtyBefore = dirty;
      loop = true;
      $('loop').classList.add('on');
      PracticeKit.speedTrainer.configure({ enabled: true, startPct: 90, endPct: 100, stepPct: 5, currentPct: 90 });

      const bpmTransitions = [];
      const loopTransitions = [];
      const bpmPosX = { 180: new Set(), 190: new Set(), 200: new Set() };
      let lastLoops = -1;
      let serialAtTarget = null;
      let serialAfterTargetWrap = null;

      start(0);
      const t0 = performance.now();
      // Run ~5.5 s: 1.33s (180) + 1.26s (190) + 1.20s (200) + 1.20s (200) + 0.5s
      while (performance.now() - t0 < 5500) {
        await new Promise(r => setTimeout(r, 40));
        const st = PracticeKit.speedTrainer.getState();
        const ms = Math.round(performance.now() - t0);
        const curT = Number.isFinite(zero) && audio ? Number((audio.currentTime - zero).toFixed(3)) : null;

        if (!bpmTransitions.length || bpmTransitions.at(-1).bpm !== project.bpm) {
          bpmTransitions.push({
            ms,
            bpm: project.bpm,
            pct: st.currentPct,
            loopsDone: st.loopsDone,
            playOrigin: Number(playOrigin.toFixed(3)),
            curT,
          });
        }
        if (st.loopsDone !== lastLoops) {
          lastLoops = st.loopsDone;
          loopTransitions.push({ ms, loopsDone: st.loopsDone, bpm: project.bpm, serial, playOrigin: Number(playOrigin.toFixed(3)) });
          if (st.loopsDone === 2) serialAtTarget = serial;
          if (st.loopsDone === 3) serialAfterTargetWrap = serial;
        }
        if (bpmPosX[project.bpm]) bpmPosX[project.bpm].add(pos.x);
      }

      const finalState = PracticeKit.speedTrainer.getState();
      const undoAfter = undo.length;
      const dirtyAfter = dirty;
      const finalBpm = project.bpm;
      const finalPlayOrigin = playOrigin;
      const finalCurT = Number.isFinite(zero) && audio ? (audio.currentTime - zero) : null;
      halt();
      PracticeKit.speedTrainer.setEnabled(false);

      return {
        undoBefore,
        undoAfter,
        dirtyBefore,
        dirtyAfter,
        finalState,
        finalBpm,
        finalPlayOrigin,
        finalCurT,
        serialAtTarget,
        serialAfterTargetWrap,
        bpmTransitions,
        loopTransitions,
        posXByBpm: {
          180: [...bpmPosX[180]].sort((a, b) => a - b),
          190: [...bpmPosX[190]].sort((a, b) => a - b),
          200: [...bpmPosX[200]].sort((a, b) => a - b),
        },
      };
    });

    console.log('TEST 1 (Speed Ramp):', JSON.stringify({
      undoBefore: rampRes.undoBefore,
      undoAfter: rampRes.undoAfter,
      dirtyAfter: rampRes.dirtyAfter,
      loopsDone: rampRes.finalState.loopsDone,
      bpmTransitions: rampRes.bpmTransitions,
      loopTransitions: rampRes.loopTransitions,
      posXByBpm: rampRes.posXByBpm,
    }));

    assert.deepEqual(
      rampRes.bpmTransitions.map(x => x.bpm),
      [180, 190, 200],
      'Speed ramp must step cleanly 180 -> 190 -> 200 BPM'
    );
    for (const tr of rampRes.bpmTransitions) {
      assert.equal(tr.playOrigin, 0, `Restart at ${tr.bpm} BPM must begin at loop start (0), got ${tr.playOrigin}`);
      assert.ok(tr.curT === null || tr.curT < 0.25, `Playback at ${tr.bpm} BPM must start near bar start, got curT=${tr.curT}`);
    }
    assert.ok(
      rampRes.finalState.loopsDone >= 3 && rampRes.finalState.loopsDone <= 5,
      `In 5.5 s, loopsDone must be 3..5 (1 per bar), got ${rampRes.finalState.loopsDone}`
    );
    assert.equal(rampRes.finalBpm, 200, 'Target speed 200 BPM must be preserved');
    assert.ok(rampRes.posXByBpm[190].includes(0) && rampRes.posXByBpm[190].some(x => x >= 1920), '190 BPM cycle must play from beat 0 through the bar');
    assert.ok(rampRes.posXByBpm[200].includes(0) && rampRes.posXByBpm[200].some(x => x >= 1920), '200 BPM cycles must loop cleanly from beat 0 through the bar');
    assert.ok(rampRes.finalCurT >= 0 && rampRes.finalCurT <= 1.25, `Playhead must remain within 1-bar period [0, 1.2], got ${rampRes.finalCurT}`);
    assert.equal(
      rampRes.serialAfterTargetWrap,
      rampRes.serialAtTarget,
      'Post-target wraps at 200 BPM must loop seamlessly without restarting audio serial'
    );
    assert.equal(rampRes.undoAfter, rampRes.undoBefore, 'Automatic speed ramp must NOT push entries onto undo stack');
    assert.equal(rampRes.dirtyAfter, rampRes.dirtyBefore, 'Automatic speed ramp must NOT dirty an unmodified score');

    // 1b. Region loop Speed Ramp (bar 2 of a 3-bar score, 80% -> 100%, +10%/loop)
    const regionRampRes = await page.evaluate(async () => {
      const p = blank();
      p.title = 'RegionRampTest';
      p.base = 240; // 1.0 s/bar at 100%
      p.bpm = 192;  // 80% -> 1.25 s/bar
      p.bars = [bar(4, 4), bar(4, 4), bar(4, 4)];
      for (const b of p.bars) {
        b.cols[0] = { ...column('pick', 80), f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
        b.cols[1920] = { ...column('pick', 80), f: [3, null, null, null, null, null], fx: { 0: { len: 960 } } };
      }
      syncActiveTrack(p);
      replace(p);

      const undoBefore = undo.length;
      loop = true;
      $('loop').classList.add('on');
      setRegion({ lo: 1, hi: 2 });
      PracticeKit.speedTrainer.configure({ enabled: true, startPct: 80, endPct: 100, stepPct: 10, currentPct: 80 });

      playRegion();
      const observedBars = new Set();
      const seenBpms = [];
      const t0 = performance.now();
      while (performance.now() - t0 < 2800) {
        await new Promise(r => setTimeout(r, 50));
        if (!seenBpms.length || seenBpms.at(-1) !== project.bpm) seenBpms.push(project.bpm);
        observedBars.add(pos.i);
      }
      const st = PracticeKit.speedTrainer.getState();
      const undoAfter = undo.length;
      const savedPartStart = partStart;
      const savedResumeLimit = resumeLimit;
      halt();
      PracticeKit.speedTrainer.setEnabled(false);
      setRegion(null);
      return { undoBefore, undoAfter, seenBpms, loopsDone: st.loopsDone, observedBars: [...observedBars], savedPartStart, savedResumeLimit };
    });
    console.log('TEST 1b (Region Speed Ramp):', JSON.stringify(regionRampRes));
    assert.equal(regionRampRes.undoAfter, regionRampRes.undoBefore, 'Region speed ramp must not pollute undo stack');
    assert.equal(regionRampRes.savedPartStart, 1, 'Region speed ramp must preserve partStart=1');
    assert.equal(regionRampRes.savedResumeLimit, 2, 'Region speed ramp must preserve resumeLimit=2');
    assert.deepEqual(regionRampRes.observedBars, [1], 'Region speed ramp must stay inside bar index 1');
    assert.ok(regionRampRes.seenBpms[0] === 192 && regionRampRes.seenBpms.includes(216), `Region speed ramp should step 192 -> 216 -> ..., got ${JSON.stringify(regionRampRes.seenBpms)}`);
    assert.ok(regionRampRes.loopsDone >= 1 && regionRampRes.loopsDone <= 3, `Region loopsDone must be 1..3 in 2.8s, got ${regionRampRes.loopsDone}`);

    // =========================================================================
    // 2. External Backing Audio Speed-Scaled Sync (Item 2)
    //    120 BPM score at 60 BPM (50% speed), starting at bar 2 (scaled=4.0 s, orig=2.0 s)
    // =========================================================================
    const wavBytes = makeTestWavBytes(14, 8000);
    const syncRes = await page.evaluate(async (bytes) => {
      const p = blank();
      p.title = 'AudioSyncTest';
      p.base = 120;
      p.bpm = 60; // 50% speed
      p.bars = [bar(4, 4), bar(4, 4), bar(4, 4), bar(4, 4)];
      for (const b of p.bars) {
        b.cols[0] = { ...column('pick', 80), f: [0, null, null, null, null, null], fx: { 0: { len: 1920 } } };
        b.cols[1920] = { ...column('pick', 80), f: [2, null, null, null, null, null], fx: { 0: { len: 1920 } } };
      }
      syncActiveTrack(p);
      replace(p);

      const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
      const seekLog = [];
      let audioElRef = null;
      Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) {
          audioElRef = this;
          seekLog.push({
            ms: Math.round(performance.now()),
            from: Number(desc.get.call(this).toFixed(4)),
            to: Number(Number(v).toFixed(4)),
            rate: this.playbackRate,
          });
          return desc.set.call(this, v);
        }
      });

      try {
        const blob = new Blob([new Uint8Array(bytes)], { type: 'audio/wav' });
        const file = new File([blob], 'backing-120bpm.wav', { type: 'audio/wav' });
        await StudioTools.audioSync.loadFile(file);
        StudioTools.audioSync.setOffsetMs(0);

        // Case 2a: 50% speed (60 BPM / 120 BPM) starting from Bar 2
        seekLog.length = 0;
        const bar2Scaled = tm.bars[1].time; // 4.0 s
        start(bar2Scaled);
        await new Promise(r => setTimeout(r, 1650));
        const halfRate = audioElRef ? audioElRef.playbackRate : null;
        const halfEndTime = audioElRef ? Number(audioElRef.currentTime.toFixed(3)) : null;
        const halfSeeks = seekLog.slice();
        halt();

        // Case 2b: Non-zero offset (+250 ms) while paused via syncSeek at 50% speed
        seekLog.length = 0;
        StudioTools.audioSync.setOffsetMs(250);
        StudioTools.audioSync.syncSeek(bar2Scaled, 0.5);
        const offsetSeekPos = audioElRef ? Number(audioElRef.currentTime.toFixed(3)) : null;
        StudioTools.audioSync.setOffsetMs(0);

        // Case 2c: Fast speed (150%, 180 BPM on 120 BPM base) from Bar 2 (scaled=1.333s -> orig=2.0s)
        tempo(180, { recordHistory: false });
        seekLog.length = 0;
        const bar2FastScaled = tm.bars[1].time; // 1.3333 s
        start(bar2FastScaled);
        await new Promise(r => setTimeout(r, 900));
        const fastRate = audioElRef ? audioElRef.playbackRate : null;
        const fastEndTime = audioElRef ? Number(audioElRef.currentTime.toFixed(3)) : null;
        const fastSeeks = seekLog.slice();

        // Case 2d: Deliberate large drift (+0.8 s) gets corrected cleanly (single corrective seek)
        const seeksBeforePerturb = seekLog.length;
        desc.set.call(audioElRef, audioElRef.currentTime + 0.8);
        await new Promise(r => setTimeout(r, 350));
        const seeksAfterPerturb = seekLog.length - seeksBeforePerturb;
        halt();
        StudioTools.audioSync.unload();

        return {
          bar2Scaled,
          halfRate,
          halfEndTime,
          halfSeeks,
          offsetSeekPos,
          bar2FastScaled: Number(bar2FastScaled.toFixed(4)),
          fastRate,
          fastEndTime,
          fastSeeks,
          seeksAfterPerturb,
        };
      } finally {
        Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', desc);
      }
    }, wavBytes);

    console.log('TEST 2 (Backing Audio Sync):', JSON.stringify(syncRes));
    assert.equal(syncRes.bar2Scaled, 4.0, 'Bar 2 scaled time at 60 BPM must be 4.0 s');
    assert.equal(syncRes.halfRate, 0.5, 'Backing audio playbackRate must be 0.5 at 60/120 BPM');
    assert.ok(syncRes.halfSeeks.length >= 1, 'Initial seek must occur on syncPlay');
    assert.ok(
      Math.abs(syncRes.halfSeeks[0].to - 2.0) <= 0.05,
      `Initial audio seek must be 2.0 s (±0.05 s, NOT 4.0 s), got ${syncRes.halfSeeks[0].to}`
    );
    assert.equal(
      syncRes.halfSeeks.length,
      1,
      `Steady 1.65 s playback at 0.5x must trigger 0 spurious force-seeks (only 1 initial seek), got ${syncRes.halfSeeks.length}: ${JSON.stringify(syncRes.halfSeeks)}`
    );
    assert.ok(
      syncRes.halfEndTime > 2.55 && syncRes.halfEndTime < 3.05,
      `Audio currentTime after ~1.65 s at 0.5x should be ~2.7-2.85 s, got ${syncRes.halfEndTime}`
    );
    assert.ok(
      Math.abs(syncRes.offsetSeekPos - 2.25) <= 0.02,
      `Offset +250 ms at Bar 2 (0.5x) must seek to 2.25 s, got ${syncRes.offsetSeekPos}`
    );
    assert.equal(syncRes.fastRate, 1.5, 'Backing audio playbackRate must be 1.5 at 180/120 BPM');
    assert.ok(
      Math.abs(syncRes.fastSeeks[0].to - 2.0) <= 0.05,
      `Initial seek at 1.5x Bar 2 must be 2.0 s, got ${syncRes.fastSeeks[0].to}`
    );
    assert.equal(
      syncRes.fastSeeks.length,
      1,
      `Steady playback at 1.5x must trigger 0 spurious force-seeks, got ${syncRes.fastSeeks.length}`
    );
    assert.ok(
      syncRes.seeksAfterPerturb >= 1 && syncRes.seeksAfterPerturb <= 2,
      `Manual +0.8 s drift perturbation must trigger corrective seek (1..2), got ${syncRes.seeksAfterPerturb}`
    );

    // =========================================================================
    // 3. MIDI Export Mid-Bar capoChanges + Spider Capo + Harmonics + Tempo (Item 7)
    // =========================================================================
    const midiCapoRaw = await page.evaluate(() => {
      // 3a: Mid-bar capoChanges: [[1440, 4]], String 1 open at tick 0 and tick 1920 + Bar 2 carry-over
      const p1 = blank();
      p1.title = 'MidBarCapoMIDI';
      p1.base = 120;
      p1.bpm = 120;
      p1.bars = [bar(4, 4), bar(4, 4)];
      p1.bars[0].capoChanges = [[1440, 4]];
      p1.bars[0].cols[0] = { ...column('pick', 82), f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
      p1.bars[0].cols[1920] = { ...column('pick', 84), f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
      p1.bars[1].cols[0] = { ...column('pick', 80), f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
      syncActiveTrack(p1);
      const perf1 = performanceNotes(p1, timing(p1))
        .filter(e => e.s === 0)
        .map(e => ({ beat: Number(e.beat.toFixed(3)), midi: e.midiOpen + e.f }));
      const bytes1 = Array.from(PracticeKit.encodeMidiBytes(p1, timing(p1)));

      // 3b: Spider capo + mid-bar spider capo change + harmonics + mid-bar tempo change
      const p2 = blank();
      p2.title = 'SpiderHarmTempoMIDI';
      p2.base = 120;
      p2.bpm = 120;
      p2.capos = [2, 2, 2, 0, 0, 0]; // Strings 1-3 @ Capo 2, Strings 4-6 open
      p2.bars = [bar(4, 4)];
      p2.bars[0].tempo = [[1920, 150]];
      p2.bars[0].capoChanges = [[1920, [0, 0, 0, 5, 5, 5]]];
      // Tick 0: Str 1 open (64+2=66), Str 6 open (40+0=40)
      p2.bars[0].cols[0] = { ...column('pick', 80), f: [0, null, null, null, null, 0], fx: { 0: { len: 960 }, 5: { len: 960 } } };
      // Tick 960: Str 1 fret 2 with A.H. (harmonicType: 2, no explicit fx.pitch -> 64+2+2+12=80)
      p2.bars[0].cols[960] = { ...column('pick', 76), f: [2, null, null, null, null, null], fx: { 0: { len: 960, harmonicType: 2 } } };
      // Tick 1920 (after spider capo change): Str 1 open (64+0=64), Str 6 open (40+5=45)
      p2.bars[0].cols[1920] = { ...column('pick', 80), f: [0, null, null, null, null, 0], fx: { 0: { len: 960 }, 5: { len: 960 } } };
      // Tick 2880: Explicit harmonic pitch (Str 1 12th fret NH -> pitch 76)
      p2.bars[0].cols[2880] = { ...column('pick', 74), f: [12, null, null, null, null, null], fx: { 0: { len: 960, pitch: 76, harmonicType: 1 } } };
      syncActiveTrack(p2);
      const bytes2 = Array.from(PracticeKit.encodeMidiBytes(p2, timing(p2)));

      return { perf1, bytes1, bytes2 };
    });

    const midi1 = parseSmfMidi(midiCapoRaw.bytes1);
    assert.equal(midi1.division, 480, 'SMF division must be 480 PPQ');
    const noteOns1 = midi1.tracks.flatMap(tr => tr.events.filter(e => e.type === 'noteOn' && e.ch !== 9));
    console.log('TEST 3a (Mid-Bar Capo MIDI):', JSON.stringify({ perf1: midiCapoRaw.perf1, noteOns1 }));

    assert.deepEqual(
      midiCapoRaw.perf1.map(x => x.midi),
      [64, 68, 68],
      'Audio engine performanceNotes must output 64, 68, 68'
    );
    assert.deepEqual(
      noteOns1.map(e => ({ tick: e.tick, note: e.note })),
      [
        { tick: 0, note: 64 },    // Genmu tick 0 (before capoChanges @ 1440)
        { tick: 960, note: 68 },  // Genmu tick 1920 (after capoChanges @ 1440 -> Capo 4)
        { tick: 1920, note: 68 }, // Bar 2 tick 0 (Genmu 3840, inherits Capo 4)
      ],
      'Exported MIDI must match player pitches: 64 at tick 0, 68 at tick 960, 68 at tick 1920'
    );

    const midi2 = parseSmfMidi(midiCapoRaw.bytes2);
    const noteOns2 = midi2.tracks
      .flatMap(tr => tr.events.filter(e => e.type === 'noteOn' && e.ch !== 9))
      .sort((a, b) => a.tick - b.tick || a.note - b.note);
    const tempos2 = midi2.tracks[0].events.filter(e => e.type === 'tempo');
    console.log('TEST 3b (Spider Capo + Harmonics + Tempo MIDI):', JSON.stringify({ noteOns2, tempos2 }));

    assert.deepEqual(
      noteOns2.map(e => ({ tick: e.tick, note: e.note })),
      [
        { tick: 0, note: 40 },    // Str 6 open (spider capo 0)
        { tick: 0, note: 66 },    // Str 1 open (spider capo 2)
        { tick: 480, note: 80 },  // Str 1 fret 2 + Capo 2 + A.H. (+12)
        { tick: 960, note: 45 },  // Str 6 open after mid-bar spider change (capo 5)
        { tick: 960, note: 64 },  // Str 1 open after mid-bar spider change (capo 0)
        { tick: 1440, note: 76 }, // Str 1 explicit harmonic pitch 76
      ],
      'Spider capo, mid-bar spider change, and harmonics must export exact sounding MIDI pitches'
    );
    assert.equal(tempos2.length, 2, 'Track 0 must contain initial tempo and mid-bar tempo change');
    assert.equal(tempos2[0].tick, 0);
    assert.ok(Math.abs(tempos2[0].bpm - 120) < 0.05);
    assert.equal(tempos2[1].tick, 960, 'Mid-bar tempo change at Genmu tick 1920 must land at MIDI tick 960');
    assert.ok(Math.abs(tempos2[1].bpm - 150) < 0.05, `Expected 150 BPM at tick 960, got ${tempos2[1].bpm}`);

    // =========================================================================
    // 4. MIDI Export Hybrid Guitar Inline Body Percussion + Dedicated Perc Track (Item 8)
    // =========================================================================
    const midiPercRaw = await page.evaluate(() => {
      // 4a: Guitar withBody:true + PM @ 960, Dedicated percussion + slap @ 2880
      const p1 = blank();
      p1.title = 'HybridPercMIDI';
      p1.base = 120;
      p1.bpm = 120;
      p1.withBody = true;
      p1.bars = [bar(4, 4)];
      p1.bars[0].cols[0] = { ...column('pick', 80), f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
      p1.bars[0].hits = [[960, 82, 'pm']];
      syncActiveTrack(p1);
      const percBar1 = bar(4, 4);
      percBar1.hits = [[2880, 78, 'slap']];
      addTrack(p1, 'percussion', { name: 'Body Percussion', bars: [percBar1], select: false });
      const bytes1 = Array.from(PracticeKit.encodeMidiBytes(p1, timing(p1)));

      // 4b: Same-tick same-note dedup vs same-tick different-note preservation
      // Guitar has PM @ 960, duplicate slap @ 2880, and simultaneous PM @ 2880
      const p2 = clone(p1);
      p2.tracks[0].bars[0].hits = [[960, 82, 'pm'], [2880, 70, 'slap'], [2880, 85, 'pm']];
      p2.bars = p2.tracks[0].bars;
      const bytes2 = Array.from(PracticeKit.encodeMidiBytes(p2, timing(p2)));

      // 4c: Guitar withBody:false must NOT export its inline hits, while dedicated perc still exports
      const p3 = clone(p1);
      p3.withBody = false;
      p3.tracks[0].withBody = false;
      const bytes3 = Array.from(PracticeKit.encodeMidiBytes(p3, timing(p3)));

      return { bytes1, bytes2, bytes3 };
    });

    const percCh10 = (bytes) => {
      const m = parseSmfMidi(bytes);
      return m.tracks
        .flatMap(tr => tr.events.filter(e => e.type === 'noteOn' && e.ch === 9))
        .sort((a, b) => a.tick - b.tick || a.note - b.note)
        .map(e => ({ tick: e.tick, note: e.note, vel: e.vel }));
    };

    const hits4a = percCh10(midiPercRaw.bytes1);
    const hits4b = percCh10(midiPercRaw.bytes2);
    const hits4c = percCh10(midiPercRaw.bytes3);
    console.log('TEST 4 (Hybrid Perc MIDI):', JSON.stringify({ hits4a, hits4b, hits4c }));

    assert.deepEqual(
      hits4a.map(({ tick, note }) => ({ tick, note })),
      [
        { tick: 480, note: 36 },  // Guitar inline PM @ Genmu 960 -> MIDI 480, GM Kick 36
        { tick: 1440, note: 38 }, // Dedicated perc slap @ Genmu 2880 -> MIDI 1440, GM Snare 38
      ],
      'Both guitar inline PM (36 @ 480) and dedicated perc slap (38 @ 1440) must be exported on Channel 10'
    );

    assert.deepEqual(
      hits4b.map(({ tick, note }) => ({ tick, note })),
      [
        { tick: 480, note: 36 },  // Guitar inline PM @ 960
        { tick: 1440, note: 36 }, // Guitar inline PM @ 2880 (same tick, different note -> preserved!)
        { tick: 1440, note: 38 }, // Slap @ 2880 (deduplicated -> appears ONCE!)
      ],
      'Exact same-tick same-note hit must be deduplicated, while simultaneous different-note hits are preserved'
    );

    assert.deepEqual(
      hits4c.map(({ tick, note }) => ({ tick, note })),
      [
        { tick: 1440, note: 38 }, // Only dedicated perc slap; guitar withBody:false hits excluded
      ],
      'Guitar track with withBody:false must not export inline hits'
    );

    assert.deepEqual(errors, [], `Zero uncaught page errors expected, got: ${JSON.stringify(errors)}`);
    console.log('ALL PRACTICE-SYNC-MIDI TESTS PASSED!');
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
