'use strict';

/**
 * Wood228 Acoustic Realism Regression Suite.
 *
 * Verifies via real 48 kHz OfflineAudioContext rendering:
 *  1. Calibrated dynamic pluck touch (nail:0 flesh vs nail:100 nail brightness delta >= 2.0 dB).
 *  2. Partial-dependent upper-harmonic decay on sustained fretted high steel notes.
 *  3. Monotonic pp < mp < mf < f < ff dynamic range on stopped treble notes (no soft-note trebleRatio inflation).
 *  4. Altered tuning (S1 E4 -> C4 Open C & DADGAD): 0 quarantined takes & fundamental pitch within +-10 cents.
 *  5. Cross-fret anti-repetition on alternating 2-fret ostinato (0-2-0-2 uses >= 3 distinct takes).
 *  6. Body-hit sympathetic open-string coupling (unmuted > muted/choked) & wound-string chord-grip shifts.
 *  7. Repeat-render determinism (maxAbsDiff < 1e-4) & zero clipping (peak < 0.98).
 *  8. Adversarial continuity & state guards (16x same-note HF stability, 5s history reset,
 *     down-tuned repluck lead parity, pre-bend modal resonance pitch, damped-string hit isolation,
 *     unified single-rub chord-grip shift & DADGAD pitch accuracy).
 */

const assert = require('node:assert/strict');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');

(async () => {
  console.log('=== Wood228 Acoustic Realism Regression Suite ===');
  const browser = await launchBrowser();
  const pageErrors = [];
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 720 } });
    page.on('pageerror', e => pageErrors.push(String(e)));
    await page.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });

    const res = await page.evaluate(async () => {
      context();
      const sr = 48000;
      const col = (mode, v, notes, extra = {}) => {
        const c = { ...column(mode, v), ...extra };
        for (const [s, f, fx] of notes) {
          c.f[s] = f;
          if (fx) { c.fx ??= {}; c.fx[s] = { ...fx }; }
        }
        return c;
      };
      const mk = (opts, barsArr) => {
        const p = blank();
        Object.assign(p, {
          title: 'RealismTest',
          bpm: opts.bpm ?? 100,
          base: opts.bpm ?? 100,
          tuning: opts.tuning ? [...opts.tuning] : [...std],
          capo: opts.capo ?? 0,
          room: opts.room ?? 0,
          tone: opts.tone ?? 62,
          human: opts.human ?? 40,
          buzz: 0,
          rub: opts.rub ?? 48,
          resonate: opts.resonate ?? true,
          withBody: opts.withBody ?? false,
          hitVolume: opts.hitVolume ?? 74,
          firstString: 'wood228',
          bars: barsArr,
        });
        p.tracks[0].tuning = [...p.tuning];
        p.tracks[0].capo = p.capo;
        p.tracks[0].withBody = p.withBody;
        p.tracks[0].hitVolume = p.hitVolume;
        p.tracks[0].firstString = 'wood228';
        p.tracks[0].bars = barsArr;
        return validate(clone(p));
      };

      async function render(p, tail = 0.5, filterFn = null, fromSec = 0) {
        const proj = validate(clone(p));
        const clock = timing(proj);
        let evs = arrangeAll(proj, clock, fromSec);
        const allEvs = evs;
        if (filterFn) evs = evs.filter(filterFn);
        const frames = Math.ceil((Math.max(0.1, clock.time - fromSec) + tail) * sr);
        const octx = new OfflineAudioContext(2, frames, sr);
        const b = bus(octx, proj);
        if (typeof phraseGain === 'function') phraseGain(proj, clock, b, 0.02, fromSec);
        const bufs = await Promise.all(evs.map(eventAudio));
        evs.forEach((e, i) => voice(octx, b, e, bufs[i], 0.02 - fromSec));
        const buf = await octx.startRendering();
        const L = buf.getChannelData(0), R = buf.getChannelData(1);
        const M = new Float32Array(frames);
        let peak = 0;
        for (let i = 0; i < frames; i++) {
          M[i] = 0.5 * (L[i] + R[i]);
          peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
        }
        return { L, R, M, evs: allEvs, peak };
      }

      const rms = (arr, t0, t1) => {
        const a = Math.max(0, Math.floor(t0 * sr)), b = Math.min(arr.length, Math.floor(t1 * sr));
        let s = 0;
        for (let i = a; i < b; i++) s += arr[i] * arr[i];
        return Math.sqrt(s / Math.max(1, b - a));
      };
      const goertzel = (arr, t0, t1, hz) => {
        const a = Math.max(0, Math.floor(t0 * sr)), b = Math.min(arr.length, Math.floor(t1 * sr));
        const n = Math.max(1, b - a);
        const w = (2 * Math.PI * hz) / sr, cw = Math.cos(w), sw = Math.sin(w), c = 2 * cw;
        let s0 = 0, s1 = 0, s2 = 0;
        for (let i = 0; i < n; i++) {
          const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, n - 1));
          s0 = arr[a + i] * win + c * s1 - s2;
          s2 = s1; s1 = s0;
        }
        const re = s1 - s2 * cw, im = s2 * sw;
        return Math.sqrt(re * re + im * im) / n;
      };
      const hpRms = (arr, t0, t1, cutHz) => {
        const a = Math.max(0, Math.floor(t0 * sr)), b = Math.min(arr.length, Math.floor(t1 * sr));
        const alpha = Math.exp((-2 * Math.PI * cutHz) / sr);
        let y = 0, prev = 0, s = 0;
        for (let i = a; i < b; i++) {
          y = alpha * (y + arr[i] - prev);
          prev = arr[i];
          s += y * y;
        }
        return Math.sqrt(s / Math.max(1, b - a));
      };
      const bandEnergy = (arr, t0, t1, loHz, hiHz) => {
        const step = Math.max(40, (hiHz - loHz) / 24);
        let sum = 0;
        for (let f = loHz; f <= hiHz; f += step) {
          const m = goertzel(arr, t0, t1, f);
          sum += m * m;
        }
        return sum;
      };
      const detectHz = (mono, t0, dur, targetHz) => {
        const lo = targetHz * 0.88, hi = targetHz * 1.12;
        let bestHz = targetHz, bestSc = -1;
        for (let f = lo; f <= hi; f += Math.max(0.25, targetHz * 0.004)) {
          const p1 = goertzel(mono, t0, t0 + dur, f);
          const p2 = f * 2 < sr * 0.45 ? goertzel(mono, t0, t0 + dur, f * 2) : 0;
          const sc = p1 + 0.5 * p2;
          if (sc > bestSc) { bestSc = sc; bestHz = f; }
        }
        let fineHz = bestHz, fineSc = -1;
        for (let f = Math.max(lo, bestHz - 2); f <= Math.min(hi, bestHz + 2); f += 0.05) {
          const p1 = goertzel(mono, t0, t0 + dur, f);
          const p2 = f * 2 < sr * 0.45 ? goertzel(mono, t0, t0 + dur, f * 2) : 0;
          const sc = p1 + 0.5 * p2;
          if (sc > fineSc) { fineSc = sc; fineHz = f; }
        }
        return fineHz;
      };

      // 1. Dynamic Flesh (nail:0) vs Nail (nail:100) spectral tilt in wood228
      const bFlesh = bar(4, 4), bNail = bar(4, 4);
      bFlesh.cols[0] = col('pick', 84, [[0, 5, { len: 1920, nail: 0 }]]);
      bNail.cols[0] = col('pick', 84, [[0, 5, { len: 1920, nail: 100 }]]);
      const rFlesh = await render(mk({ bpm: 120, human: 0, resonate: false }, [bFlesh]), 0.3);
      const rNail = await render(mk({ bpm: 120, human: 0, resonate: false }, [bNail]), 0.3);
      const fleshTilt = bandEnergy(rFlesh.M, 0.02, 0.22, 2300, 7500) / Math.max(1e-14, bandEnergy(rFlesh.M, 0.02, 0.22, 350, 1400));
      const nailTilt = bandEnergy(rNail.M, 0.02, 0.22, 2300, 7500) / Math.max(1e-14, bandEnergy(rNail.M, 0.02, 0.22, 350, 1400));
      const fleshVsNailDb = +(10 * Math.log10(nailTilt / Math.max(1e-14, fleshTilt))).toFixed(2);

      // 2. Partial-dependent upper-harmonic decay on sustained fretted high note (S1 fret 12 = E5 659.25 Hz)
      const bHigh = bar(4, 4);
      bHigh.cols[0] = col('pick', 80, [[0, 12, { len: 3840 }]]);
      const rHigh = await render(mk({ bpm: 90, human: 0, resonate: false }, [bHigh]), 0.3);
      const harmRatio = (t0, t1) => {
        const f0 = 659.255;
        let lo = 0, hi = 0;
        for (const k of [1, 2]) { const m = goertzel(rHigh.M, t0, t1, f0 * k); lo += m * m; }
        for (const k of [4, 5, 6, 7, 8]) { const m = goertzel(rHigh.M, t0, t1, f0 * k); hi += m * m; }
        return hi / Math.max(1e-14, lo);
      };
      const earlyRatio = harmRatio(0.02, 0.08);
      const lateRatio = harmRatio(0.24, 0.56);
      const hfDecayDropDb = +(10 * Math.log10(earlyRatio / Math.max(1e-14, lateRatio))).toFixed(2);

      // 3. Monotonic velocity hierarchy pp -> ff on stopped high note (no legacy trebleRatio soft inflation)
      const velRms = [];
      for (const v of [36, 56, 76, 96, 114]) {
        const bv = bar(4, 4);
        bv.cols[0] = col('pick', v, [[0, 7, { len: 960 }]]);
        const rv = await render(mk({ bpm: 120, human: 0, resonate: false }, [bv]), 0.2);
        velRms.push(rms(rv.M, 0.02, 0.32));
      }
      const velRangeDb = +(20 * Math.log10(velRms[4] / Math.max(1e-9, velRms[0]))).toFixed(2);

      // 4. Altered tuning (Open C: S1 E4 -> C4 [60,55,50,45,43,36]) pitch accuracy & 0 quarantined takes
      const OPEN_C = [60, 55, 50, 45, 43, 36];
      const bOC = bar(4, 4);
      bOC.cols[0] = col('pick', 84, [[0, 0, { len: 1920 }]]);
      bOC.cols[1920] = col('pick', 84, [[0, 2, { len: 1920 }]]);
      const rOC = await render(mk({ bpm: 120, tuning: OPEN_C, human: 0, resonate: false }, [bOC]), 0.3);
      const ocQ = rOC.evs.filter(e => e.s < 6 && !e.fx.model && WOOD228_QUARANTINED.has(e.id)).map(e => e.id);
      const c4Hz = detectHz(rOC.M, 0.08, 0.35, 261.63);
      const d4Hz = detectHz(rOC.M, 1.08, 0.35, 293.66);
      const c4Err = +(1200 * Math.log2(c4Hz / 261.63)).toFixed(1);
      const d4Err = +(1200 * Math.log2(d4Hz / 293.66)).toFixed(1);

      // 4b. DADGAD pitch check (open D4=293.66 Hz on S1, open D2=73.42 Hz on S6)
      const DADGAD = [62, 57, 55, 50, 45, 38];
      const bDad = bar(4, 4);
      bDad.cols[0] = col('pick', 84, [[0, 0, { len: 1920 }]]);
      bDad.cols[1920] = col('pick', 84, [[5, 0, { len: 1920 }]]);
      const rDad = await render(mk({ bpm: 120, tuning: DADGAD, human: 0, resonate: false }, [bDad]), 0.3);
      const dadD4Hz = detectHz(rDad.M, 0.08, 0.35, 293.66);
      const dadD2Hz = detectHz(rDad.M, 1.08, 0.35, 73.42);
      const dadD4Err = +(1200 * Math.log2(dadD4Hz / 293.66)).toFixed(1);
      const dadD2Err = +(1200 * Math.log2(dadD2Hz / 73.42)).toFixed(1);

      // 5. Cross-fret anti-repetition + 16x same-note timbre continuity + 5s history expiration
      const bOst1 = bar(4, 4), bOst2 = bar(4, 4);
      for (let k = 0; k < 8; k++) {
        bOst1.cols[k * 480] = col('pick', 82, [[0, k % 2 === 0 ? 0 : 2, { len: 480 }]]);
        bOst2.cols[k * 480] = col('pick', 82, [[0, k % 2 === 0 ? 0 : 2, { len: 480 }]]);
      }
      const pOst = mk({ bpm: 112, human: 50, resonate: false }, [bOst1, bOst2]);
      const ostEvs = arrangeAll(pOst, timing(pOst), 0).filter(e => e.s === 0 && !e.fx.model);
      const ostUniqueIds = [...new Set(ostEvs.map(e => e.id))];

      // 5b. 16 consecutive same-string, same-fret (S1 fret 3), same-velocity plucks: true 2nd-order 3 kHz Butterworth HPF ratio continuity
      const hpf2RatioDb = (arr, t0, t1, fc) => {
        const i0 = Math.max(0, Math.floor(t0 * sr)), i1 = Math.min(arr.length, Math.floor(t1 * sr));
        const w0 = (2 * Math.PI * fc) / sr, c = Math.cos(w0), s = Math.sin(w0), alpha = s / Math.SQRT2;
        const a0 = 1 + alpha;
        const b0 = ((1 + c) / 2) / a0, b1 = (-(1 + c)) / a0, b2 = ((1 + c) / 2) / a0;
        const a1 = (-2 * c) / a0, a2 = (1 - alpha) / a0;
        let x1 = 0, x2 = 0, y1 = 0, y2 = 0, sum = 0, tot = 0;
        for (let i = i0; i < i1; i++) {
          const x = arr[i];
          const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
          x2 = x1; x1 = x; y2 = y1; y1 = y;
          sum += y * y; tot += x * x;
        }
        const n = Math.max(1, i1 - i0);
        return 20 * Math.log10((Math.sqrt(sum / n) + 1e-12) / (Math.sqrt(tot / n) + 1e-12));
      };
      const bRep1 = bar(4, 4), bRep2 = bar(4, 4);
      for (let k = 0; k < 8; k++) {
        bRep1.cols[k * 480] = col('pick', 80, [[0, 3, { len: 480 }]]);
        bRep2.cols[k * 480] = col('pick', 80, [[0, 3, { len: 480 }]]);
      }
      const rRep = await render(mk({ bpm: 112, human: 40, resonate: false }, [bRep1, bRep2]), 0.3);
      const repEvs = rRep.evs.filter(e => e.s === 0 && !e.fx.model);
      const repUniqueIds = [...new Set(repEvs.map(e => e.id))];
      const repHf = repEvs.map(e => hpf2RatioDb(rRep.M, e.at + 0.025, e.at + 0.165, 3000));
      let maxAdjHfJumpDb = 0;
      for (let k = 1; k < repHf.length; k++) maxAdjHfJumpDb = Math.max(maxAdjHfJumpDb, Math.abs(repHf[k] - repHf[k - 1]));

      // 5c. Same note spaced 5 seconds apart must stay on identical optimal take at both human=0 and human=50
      const bSp1 = bar(4, 4), bSp2 = bar(4, 4), bSp3 = bar(4, 4);
      bSp1.cols[0] = col('pick', 80, [[0, 7, { len: 960 }]]);
      bSp3.cols[0] = col('pick', 80, [[0, 7, { len: 960 }]]);
      const pSp0 = mk({ bpm: 96, human: 0, resonate: false }, [bSp1, bSp2, bSp3]); // 2 bars @ 96 BPM = 5.0 s
      const spIds0 = arrangeAll(pSp0, timing(pSp0), 0).filter(e => e.s === 0 && !e.fx.model).map(e => e.id);
      const pSp50 = mk({ bpm: 96, human: 50, resonate: false }, [bSp1, bSp2, bSp3]);
      const spIds50 = arrangeAll(pSp50, timing(pSp50), 0).filter(e => e.s === 0 && !e.fx.model).map(e => e.id);

      // 5d. Down-tuned S1 E4->C4 rapid re-pluck: f.repluck.lead matches effectivePluckLead(prev, true)
      const bRpC = bar(4, 4);
      bRpC.cols[0] = col('pick', 82, [[0, 0, { len: 480 }]]);
      bRpC.cols[480] = col('pick', 82, [[0, 0, { len: 480 }]]);
      const pRpC = mk({ bpm: 120, tuning: OPEN_C, human: 0, resonate: false }, [bRpC]);
      const rpCEvs = arrangeAll(pRpC, timing(pRpC), 0).filter(e => e.s === 0 && !e.fx.model);
      const repluckLeadErr = rpCEvs[1]?.fx?.repluck
        ? Math.abs(rpCEvs[1].fx.repluck.lead - effectivePluckLead(rpCEvs[0], true))
        : 999;

      // 5e. Codex R2 P1-01 regression: S2 fret 3, v=50, human=0, 16x repeated plucks must NOT cross > 4.2 dB brightness layer!
      const bS2a = bar(4, 4), bS2b = bar(4, 4);
      for (let k = 0; k < 8; k++) {
        bS2a.cols[k * 480] = col('pick', 50, [[1, 3, { len: 480 }]]);
        bS2b.cols[k * 480] = col('pick', 50, [[1, 3, { len: 480 }]]);
      }
      const rS2Soft = await render(mk({ bpm: 120, human: 0, resonate: false }, [bS2a, bS2b]), 0.3);
      const s2Evs = rS2Soft.evs.filter(e => e.s === 1 && !e.fx.model);
      let s2SoftCalJumpDb = 0, s2SoftPcmJumpDb = 0;
      const s2PcmHf = s2Evs.map(e => hpf2RatioDb(rS2Soft.M, e.at + 0.025, e.at + 0.165, 3000));
      for (let k = 1; k < s2Evs.length; k++) {
        if (s2Evs[k].fx.hfDb != null && s2Evs[k - 1].fx.hfDb != null) {
          s2SoftCalJumpDb = Math.max(s2SoftCalJumpDb, Math.abs(s2Evs[k].fx.hfDb - s2Evs[k - 1].fx.hfDb));
        }
        s2SoftPcmJumpDb = Math.max(s2SoftPcmJumpDb, Math.abs(s2PcmHf[k] - s2PcmHf[k - 1]));
      }

      // 5f. Codex R2 P2-01 regression: 5s-spaced boundary notes (S1 open v=70 & S1 fret 2 v=80, human=50) stay within 4.2 dB HF
      const gapJump = (fret, vel) => {
        const g1 = bar(4, 4), g2 = bar(4, 4), g3 = bar(4, 4);
        g1.cols[0] = col('pick', vel, [[0, fret, { len: 960 }]]);
        g3.cols[0] = col('pick', vel, [[0, fret, { len: 960 }]]);
        const pg = mk({ bpm: 96, human: 50, resonate: false }, [g1, g2, g3]);
        const ge = arrangeAll(pg, timing(pg), 0).filter(e => e.s === 0 && !e.fx.model);
        return Math.abs((ge[1]?.fx?.hfDb ?? 0) - (ge[0]?.fx?.hfDb ?? 0));
      };
      const gapOpenJumpDb = +gapJump(0, 70).toFixed(2);
      const gapFret2JumpDb = +gapJump(2, 80).toFixed(2);

      // 6a. Body-hit sympathetic coupling into unmuted strings vs damped chord & post-damp body hit
      const bHitOpen = bar(4, 4);
      bHitOpen.hits = [[0, 95, 'body', 1, 1]]; // near-bridge strike
      const rHitOpenRes = await render(mk({ bpm: 120, human: 0, resonate: true, withBody: true }, [bHitOpen]), 0.6, e => e.fx && e.fx.model);
      const openE2 = goertzel(rHitOpenRes.M, 0.06, 0.55, 82.41);
      const openA2 = goertzel(rHitOpenRes.M, 0.06, 0.55, 110.0);

      const bHitMuted = bar(4, 4);
      bHitMuted.cols[0] = col('mute', 80, [[5, 0, { len: 960, dead: true }], [4, 0, { len: 960, dead: true }]]);
      bHitMuted.hits = [[0, 95, 'body', 1, 1]];
      const rHitMutedRes = await render(mk({ bpm: 120, human: 0, resonate: true, withBody: true }, [bHitMuted]), 0.6, e => e.fx && e.fx.model);
      const mutedE2 = goertzel(rHitMutedRes.M, 0.06, 0.55, 82.41);

      // Post-damp isolation: S6 fret 3 (G2 98.00 Hz, distinct from open A2 110 Hz on S5!) damped at 0.25s,
      // then near-bridge hit at 0.75s -> S6 must NOT ring at G2 (98 Hz) or E2 (82.41 Hz), while untouched S5 (A2 110 Hz) still rings!
      const bDampHit = bar(4, 4);
      bDampHit.cols[0] = col('pick', 88, [[5, 3, { len: 480, hold: 'damp' }]]);
      bDampHit.hits = [[1440, 95, 'body', 1, 1]];
      const pDampHit = mk({ bpm: 120, human: 0, resonate: true, withBody: true }, [bDampHit]);
      const rDampHitRes = await render(pDampHit, 0.5, e => e.fx && e.fx.model, 0);
      const dampedS6G2 = goertzel(rDampHitRes.M, 0.80, 1.25, 98.00);
      const dampedS6E2 = goertzel(rDampHitRes.M, 0.80, 1.25, 82.41);
      const freeS5A2 = goertzel(rDampHitRes.M, 0.80, 1.25, 110.0);

      // 6c. Codex R2 P1-02 regression: Mid-song seek from=0.50s (after 0.25s damp) must preserve S6 damped state!
      const rSeekDampRes = await render(pDampHit, 0.5, e => e.fx && e.fx.model, 0.50);
      const seekDampedS6E2 = goertzel(rSeekDampRes.M, 0.30, 0.75, 82.41);
      const seekFreeS5A2 = goertzel(rSeekDampRes.M, 0.30, 0.75, 110.0);

      // 6d. Codex R2 P2-02 regression: Single dead string (S6 dead, mode:'pick') + near-bridge hit must NOT silence untouched open S5!
      const bPartialDead = bar(4, 4);
      bPartialDead.cols[0] = col('pick', 80, [[5, 0, { len: 960, dead: true }]]);
      bPartialDead.hits = [[0, 95, 'body', 1, 1]];
      const rPartialDeadRes = await render(mk({ bpm: 120, human: 0, resonate: true, withBody: true }, [bPartialDead]), 0.6, e => e.fx && e.fx.model);
      const partialDeadS6E2 = goertzel(rPartialDeadRes.M, 0.06, 0.55, 82.41);
      const partialDeadS5A2 = goertzel(rPartialDeadRes.M, 0.06, 0.55, 110.0);

      // Pre-bend modal pitch: S1 open with [[0, 200], [1, 200]] -> resonance layer must ring at F#4 (369.99 Hz), NOT E4 (329.63 Hz)!
      const bPreBend = bar(4, 4);
      bPreBend.cols[0] = col('pick', 90, [[0, 0, { len: 1920, bend: [[0, 200], [1, 200]] }]]);
      const rPreBendRes = await render(mk({ bpm: 120, human: 0, resonate: true, withBody: false }, [bPreBend]), 0.3, e => e.fx && e.fx.model);
      const preBendFs4 = goertzel(rPreBendRes.M, 0.08, 0.75, 369.99);
      const preBendE4 = goertzel(rPreBendRes.M, 0.08, 0.75, 329.63);

      // 6b. Multi-finger wound-string chord-grip shift generates exactly 1 unified grip shift (no triple rub stack!)
      const bShift = bar(4, 4);
      bShift.cols[0] = col('pick', 84, [[5, 3, { len: 960 }], [4, 5, { len: 960 }], [3, 5, { len: 960 }]]);
      bShift.cols[960] = col('pick', 84, [[5, 7, { len: 960 }], [4, 9, { len: 960 }], [3, 9, { len: 960 }]]);
      const pShiftOn = mk({ bpm: 110, human: 0, rub: 70, resonate: true }, [bShift]);
      const pShiftOff = mk({ bpm: 110, human: 0, rub: 0, resonate: true }, [bShift]);
      const shiftEvs = arrangeAll(pShiftOn, timing(pShiftOn), 0);
      const shiftList = shiftEvs.filter(e => e.shift);
      const hasGripShift = shiftList.some(e => e.shift.grip);
      const shiftCount = shiftList.length;
      const rShiftOn = await render(pShiftOn, 0.3, e => e.fx && e.fx.model);
      const rShiftOff = await render(pShiftOff, 0.3, e => e.fx && e.fx.model);
      const shiftHfOn = hpRms(rShiftOn.M, 0.45, 0.58, 1200);
      const shiftHfOff = hpRms(rShiftOff.M, 0.45, 0.58, 1200);

      // 7. Determinism & zero clipping on full example excerpt
      const ex = validate(clone(example()));
      ex.bars = ex.bars.slice(0, 4);
      ex.tracks.forEach(tr => { tr.bars = tr.bars.slice(0, 4); });
      const rDet1 = await render(ex, 0.4);
      const rDet2 = await render(ex, 0.4);
      let maxAbsDiff = 0;
      const nDet = Math.min(rDet1.M.length, rDet2.M.length);
      for (let i = 0; i < nDet; i++) maxAbsDiff = Math.max(maxAbsDiff, Math.abs(rDet1.M[i] - rDet2.M[i]));

      // 8. Intentional strum/accent timbral contrast (soft upstrokes v=61,65 -> accented v=98 downstrum)
      const bStrum = bar(4, 4);
      bStrum.cols[0] = col('down', 90, [[4, 0, { len: 960 }], [3, 2, { len: 960 }], [2, 0, { len: 960 }], [1, 1, { len: 960 }], [0, 0, { len: 960 }]]);
      bStrum.cols[1440] = col('up', 61, [[2, 0, { len: 480 }], [1, 1, { len: 480 }], [0, 0, { len: 480 }]]);
      bStrum.cols[2400] = col('up', 65, [[3, 2, { len: 480 }], [2, 0, { len: 480 }], [1, 1, { len: 480 }], [0, 0, { len: 480 }]]);
      bStrum.cols[2880] = col('down', 98, [[4, 0, { len: 480 }], [3, 2, { len: 480 }], [2, 0, { len: 480 }], [1, 1, { len: 480 }], [0, 0, { len: 480 }]]);
      const pStrum = mk({ bpm: 88, human: 48, room: 20 }, [bStrum]);
      const rStrum = await render(pStrum, 0.4);
      const downAt = 2880 / 960 * (60 / 88) + 0.02;
      const upAt = 2400 / 960 * (60 / 88) + 0.02;
      const strumUpRms = rms(rStrum.M, upAt, upAt + 0.30);
      const strumDownRms = rms(rStrum.M, downAt, downAt + 0.30);
      const strumUpHf = hpRms(rStrum.M, upAt, upAt + 0.30, 2500);
      const strumDownHf = hpRms(rStrum.M, downAt, downAt + 0.30, 2500);
      const strumRmsJumpDb = +(20 * Math.log10(Math.max(1e-9, strumDownRms) / Math.max(1e-9, strumUpRms))).toFixed(2);
      const strumHfJumpDb = +(20 * Math.log10(Math.max(1e-9, strumDownHf) / Math.max(1e-9, strumUpHf))).toFixed(2);
      const downS0Ev = rStrum.evs.find(e => e.s === 0 && !e.fx.model && Math.abs(e.at - (downAt - 0.02)) < 0.08);
      const downS1Ev = rStrum.evs.find(e => e.s === 1 && !e.fx.model && Math.abs(e.at - (downAt - 0.02)) < 0.08);

      // 9. 7-layer diagnostic isolation + negative-control & Codex P1-01/P2-01/P2-02/P2-03 regressions
      const bDiag = bar(4, 4);
      bDiag.cols[0] = col('down', 88, [[5, 0, { len: 1920 }], [4, 2, { len: 1920 }], [3, 2, { len: 1920 }], [2, 0, { len: 1920 }], [1, 0, { len: 1920 }], [0, 0, { len: 1920 }]]);
      bDiag.hits = [[960, 88, 'pm', 2, 0]];
      const pDiagHit = mk({ bpm: 100, room: 32, withBody: true }, [bDiag]);
      const pDiagNoHit = mk({ bpm: 100, room: 32, withBody: false }, [(() => { const b = bar(4, 4); b.cols[0] = col('pick', 84, [[0, 5, { len: 960 }]]); return b; })()]);
      const pDiagDryRoom = mk({ bpm: 100, room: 0, withBody: true }, [bDiag]);
      const pDiagWetRoom = mk({ bpm: 100, room: 100, withBody: true }, [bDiag]);
      const renderLayerFull = async (proj, layer) => {
        const copy = validate(clone(proj));
        if (layer) copy._wood228Diag = { layer };
        return await render(copy, 0.3);
      };
      const renderLayerRms = async (proj, layer) => {
        const rr = await renderLayerFull(proj, layer);
        return rms(rr.M, 0, rr.M.length / sr);
      };
      const rDiagNone = await renderLayerFull(pDiagHit, null);
      const rDiagFullMix = await renderLayerFull(pDiagHit, 'full_mix');
      let diagFullDiff = 0;
      for (let i = 0; i < Math.min(rDiagNone.M.length, rDiagFullMix.M.length); i++) {
        diagFullDiff = Math.max(diagFullDiff, Math.abs(rDiagNone.M[i] - rDiagFullMix.M[i]));
      }
      const rProcRoom0 = await renderLayerFull(pDiagDryRoom, 'processed_string');
      const rProcRoom100 = await renderLayerFull(pDiagWetRoom, 'processed_string');
      let procRoomDiff = 0;
      for (let i = 0; i < Math.min(rProcRoom0.M.length, rProcRoom100.M.length); i++) {
        procRoomDiff = Math.max(procRoomDiff, Math.abs(rProcRoom0.M[i] - rProcRoom100.M[i]));
      }
      const roomZeroSilent = await renderLayerRms(pDiagDryRoom, 'room_ir');
      const diagRms = {
        raw: await renderLayerRms(pDiagHit, 'raw_sample'),
        str: await renderLayerRms(pDiagHit, 'processed_string'),
        coup: await renderLayerRms(pDiagHit, 'body_coupling'),
        contact: await renderLayerRms(pDiagHit, 'contact_friction'),
        hits: await renderLayerRms(pDiagHit, 'body_hits'),
        room: await renderLayerRms(pDiagHit, 'room_ir'),
        full: rms(rDiagFullMix.M, 0, rDiagFullMix.M.length / sr),
        noHitSilent: await renderLayerRms(pDiagNoHit, 'body_hits'),
        diagFullDiff,
        procRoomDiff,
        roomZeroSilent,
      };

      // Codex P1-01 regression: S0 fret 4 written v=56 human=50 x8 repeats must NOT jump >4.2 dB calibrated HF
      const bSteady = bar(4, 4);
      for (let k = 0; k < 8; k++) bSteady.cols[k * 480] = col('pick', 56, [[0, 4, { len: 480 }]]);
      const pSteady = mk({ bpm: 120, human: 50, resonate: false }, [bSteady]);
      const steadyIds = arrangeAll(pSteady, timing(pSteady), 0).filter(e => e.s === 0 && !e.fx.model).map(e => e.id);
      let steadyMaxCalJumpDb = 0;
      for (let i = 1; i < steadyIds.length; i++) {
        const aC = WOOD228_STEEL_CAL[steadyIds[i - 1]], bC = WOOD228_STEEL_CAL[steadyIds[i]];
        if (aC && bC) steadyMaxCalJumpDb = Math.max(steadyMaxCalJumpDb, Math.abs(bC[1] - aC[1]));
      }

      // Codex P2-01 regression: mid-song seek after ordinary dead note releases S6 (matches continuous); seek after stop keeps S6 damped
      const bDeadRel = bar(4, 4);
      bDeadRel.cols[0] = col('pick', 80, [[5, 0, { len: 480, dead: true }]]);
      bDeadRel.hits = [[1440, 95, 'body', 1, 1]];
      const pDeadRel = mk({ bpm: 120, human: 0, resonate: true, withBody: true }, [bDeadRel]);
      const seekDeadRelE2 = goertzel((await render(pDeadRel, 0.5, e => e.fx && e.fx.model, 0.50)).M, 0.30, 0.75, 82.41);

      const bStopHit = bar(4, 4);
      bStopHit.cols[0] = col('pick', 88, [[5, 0, { len: 480 }]]);
      bStopHit.stops = [480];
      bStopHit.hits = [[1440, 95, 'body', 1, 1]];
      const pStopHit = mk({ bpm: 120, human: 0, resonate: true, withBody: true }, [bStopHit]);
      const seekStopE2 = goertzel((await render(pStopHit, 0.5, e => e.fx && e.fx.model, 0.50)).M, 0.30, 0.75, 82.41);

      // 11. Right-hand fingering (p/i/m/a/c) physical voicing prior on String 2 (s=1, fret 3, D4)
      const spectralCentroid = (arr, t0, t1) => {
        let num = 0, den = 0;
        for (let f = 200; f <= 8000; f += 100) {
          const m = goertzel(arr, t0, t1, f);
          const p = m * m;
          num += f * p;
          den += p;
        }
        return den > 0 ? num / den : 0;
      };
      const rhCentroids = [];
      const rhHfTilts = [];
      const rhPluckPoints = [];
      const rhEdges = [];
      let rhThumbHasFilter = false;
      for (const rf of [0, 1, 2, 3, 4]) {
        const bRh = bar(4, 4);
        bRh.cols[0] = col('pick', 84, [[1, 3, { len: 1920, rhFinger: rf }]]);
        const rRh = await render(mk({ bpm: 120, human: 0, resonate: false }, [bRh]), 0.3);
        const ev = rRh.evs.find(e => e.s === 1 && e.f === 3);
        if (rf === 0) rhThumbHasFilter = Boolean(ev?.fx?.thumbFilter);
        rhPluckPoints.push(+(ev?.fx?.pluckPoint ?? 0).toFixed(4));
        rhEdges.push(+(ev?.fx?.edge ?? 0).toFixed(4));
        rhCentroids.push(+spectralCentroid(rRh.M, 0.02, 0.25).toFixed(1));
        const tilt = bandEnergy(rRh.M, 0.02, 0.22, 1800, 7500) / Math.max(1e-14, bandEnergy(rRh.M, 0.02, 0.22, 250, 1200));
        rhHfTilts.push(+(10 * Math.log10(Math.max(1e-14, tilt))).toFixed(2));
      }
      // Explicit fx.nail combines with bounded rhFinger anatomical differential while keeping pluckPoint prior
      const bRhNailP = bar(4, 4), bRhNailA = bar(4, 4), bRhNailPHi = bar(4, 4);
      bRhNailP.cols[0] = col('pick', 84, [[1, 3, { len: 1920, rhFinger: 0, nail: 75 }]]);
      bRhNailA.cols[0] = col('pick', 84, [[1, 3, { len: 1920, rhFinger: 3, nail: 75 }]]);
      bRhNailPHi.cols[0] = col('pick', 84, [[1, 3, { len: 1920, rhFinger: 0, nail: 85 }]]);
      const rRhNailP = await render(mk({ bpm: 120, human: 0, resonate: false }, [bRhNailP]), 0.2);
      const rRhNailA = await render(mk({ bpm: 120, human: 0, resonate: false }, [bRhNailA]), 0.2);
      const rRhNailPHi = await render(mk({ bpm: 120, human: 0, resonate: false }, [bRhNailPHi]), 0.2);
      const evNailP = rRhNailP.evs.find(e => e.s === 1 && e.f === 3);
      const evNailA = rRhNailA.evs.find(e => e.s === 1 && e.f === 3);
      const evNailPHi = rRhNailPHi.evs.find(e => e.s === 1 && e.f === 3);
      const rhNailOverride = {
        pEdge: +(evNailP?.fx?.edge ?? 0).toFixed(4),
        aEdge: +(evNailA?.fx?.edge ?? 0).toFixed(4),
        pPluck: evNailP?.fx?.pluckPoint,
        aPluck: evNailA?.fx?.pluckPoint,
        pThumbFilter: Boolean(evNailP?.fx?.thumbFilter),
        pThumbFilterHighNail: Boolean(evNailPHi?.fx?.thumbFilter),
      };

      // 12. Issue #65: Zero bit-drift neutral acoustics, body presets spectral contrast,
      //     monotonic zone (tasto < normal < bridge), pluckPos (90 < 50 < 10), releaseMs (20 vs 280),
      //     and multi-track activeTrack invariance with acoustics.
      // Single-source bit-exact check (avoids Blink multi-node fan-in ordering jitter)
      const bAcSingle = bar(4, 4);
      bAcSingle.cols[0] = col('pick', 84, [[1, 3, { len: 1920 }]]);
      const pAcS0 = mk({ bpm: 100, human: 0, resonate: false }, [bAcSingle]);
      const pAcSN = mk({ bpm: 100, human: 0, resonate: false }, [bAcSingle]);
      pAcSN.acoustics = { bodyPreset: 'neutral', bodyWarmth: 50, topBrightness: 50, airResonance: 50, stringCoupling: 50 };
      const rAcS0 = await render(pAcS0, 0.25);
      const rAcSN = await render(pAcSN, 0.25);
      let neutralSingleBitDiff = 0;
      for (let i = 0; i < Math.min(rAcS0.L.length, rAcSN.L.length); i++) {
        neutralSingleBitDiff = Math.max(
          neutralSingleBitDiff,
          Math.abs(rAcS0.L[i] - rAcSN.L[i]),
          Math.abs(rAcS0.R[i] - rAcSN.R[i])
        );
      }

      const bAc = bar(4, 4);
      bAc.cols[0] = col('pick', 84, [[5, 0, { len: 1920 }], [4, 2, { len: 1920 }], [2, 0, { len: 1920 }], [0, 3, { len: 1920 }]]);
      const pAcOmit = mk({ bpm: 100, human: 0, resonate: true }, [bAc]);
      const pAcNeutral = mk({ bpm: 100, human: 0, resonate: true }, [bAc]);
      pAcNeutral.acoustics = { bodyPreset: 'neutral', bodyWarmth: 50, topBrightness: 50, airResonance: 50, stringCoupling: 50 };
      const rAcOmit = await render(pAcOmit, 0.35);
      const rAcNeutral = await render(pAcNeutral, 0.35);
      let neutralAcMaxDiff = 0;
      for (let i = 0; i < Math.min(rAcOmit.L.length, rAcNeutral.L.length); i++) {
        neutralAcMaxDiff = Math.max(
          neutralAcMaxDiff,
          Math.abs(rAcOmit.L[i] - rAcNeutral.L[i]),
          Math.abs(rAcOmit.R[i] - rAcNeutral.R[i])
        );
      }

      const presetStats = {};
      for (const preset of ['om-fingerstyle', 'dreadnought', 'warm-studio']) {
        const pPre = mk({ bpm: 100, human: 0, resonate: true }, [bAc]);
        pPre.acoustics = { bodyPreset: preset };
        const rPre = await render(pPre, 0.35);
        const lowE = bandEnergy(rPre.M, 0.02, 0.32, 85, 165);
        const hiE = bandEnergy(rPre.M, 0.02, 0.32, 2300, 7500);
        const midE = bandEnergy(rPre.M, 0.02, 0.32, 320, 1200);
        presetStats[preset] = {
          lowDb: +(10 * Math.log10(lowE / Math.max(1e-14, midE))).toFixed(2),
          hiDb: +(10 * Math.log10(hiE / Math.max(1e-14, midE))).toFixed(2),
        };
      }

      // Multi-track activeTrack invariance with acoustics
      const pMt = exampleDuo();
      pMt.human = 0;
      pMt.room = 0;
      pMt.tracks[0].bars = pMt.tracks[0].bars.slice(0, 1);
      pMt.tracks[1].bars = pMt.tracks[1].bars.slice(0, 1);
      pMt.tracks[2].bars = pMt.tracks[2].bars.slice(0, 1);
      pMt.tracks[1].acoustics = { bodyPreset: 'dreadnought', bodyWarmth: 70 };
      selectTrack(pMt, 0);
      const rMt0 = await render(pMt, 0.25);
      selectTrack(pMt, 1);
      const rMt1 = await render(pMt, 0.25);
      selectTrack(pMt, 2);
      const rMt2 = await render(pMt, 0.25);
      let mtAcMaxDiff = 0;
      for (let i = 0; i < Math.min(rMt0.L.length, rMt1.L.length, rMt2.L.length); i++) {
        mtAcMaxDiff = Math.max(
          mtAcMaxDiff,
          Math.abs(rMt0.L[i] - rMt1.L[i]),
          Math.abs(rMt0.R[i] - rMt1.R[i]),
          Math.abs(rMt0.L[i] - rMt2.L[i]),
          Math.abs(rMt0.R[i] - rMt2.R[i])
        );
      }

      // Zone brightness monotonicity: tasto < normal < bridge
      const zoneTilts = {};
      for (const [label, zFx] of [['tasto', { zone: 'tasto' }], ['normal', {}], ['bridge', { zone: 'bridge' }]]) {
        const bz = bar(4, 4);
        bz.cols[0] = col('pick', 84, [[1, 3, { len: 1920, ...zFx }]]);
        const rz = await render(mk({ bpm: 120, human: 0, resonate: false }, [bz]), 0.25);
        const t = bandEnergy(rz.M, 0.02, 0.24, 2200, 7500) / Math.max(1e-14, bandEnergy(rz.M, 0.02, 0.24, 250, 1100));
        zoneTilts[label] = +(10 * Math.log10(Math.max(1e-14, t))).toFixed(2);
      }

      // pluckPos brightness monotonicity: 90 < 50 < 10
      const pluckPosTilts = {};
      for (const posVal of [90, 50, 10]) {
        const bp = bar(4, 4);
        bp.cols[0] = col('pick', 84, [[1, 3, { len: 1920, pluckPos: posVal }]]);
        const rp = await render(mk({ bpm: 120, human: 0, resonate: false }, [bp]), 0.25);
        const t = bandEnergy(rp.M, 0.02, 0.24, 2200, 7500) / Math.max(1e-14, bandEnergy(rp.M, 0.02, 0.24, 250, 1100));
        pluckPosTilts[posVal] = +(10 * Math.log10(Math.max(1e-14, t))).toFixed(2);
      }

      // releaseMs decay duration: 20 ms vs 280 ms (beat len=960 @ 120 BPM = 0.50s, hold:'damp')
      const bRel20 = bar(4, 4), bRel280 = bar(4, 4);
      bRel20.cols[0] = col('pick', 86, [[1, 3, { len: 960, hold: 'damp', releaseMs: 20 }]]);
      bRel280.cols[0] = col('pick', 86, [[1, 3, { len: 960, hold: 'damp', releaseMs: 280 }]]);
      const rRel20 = await render(mk({ bpm: 120, human: 0, resonate: false }, [bRel20]), 0.4);
      const rRel280 = await render(mk({ bpm: 120, human: 0, resonate: false }, [bRel280]), 0.4);
      const rel20TailRms = rms(rRel20.M, 0.58, 0.72);
      const rel280TailRms = rms(rRel280.M, 0.58, 0.72);

      // 13. Issue #66: Idle unmuted open-string sympathetic coupling after natural note expiration,
      //     fx.slap modal coupling, sync-vs-Worker bit-exactness, and multi-track Guitar + Percussion coupling
      const mkIdlePm = (extraHitTone = null, muteBar2 = false) => {
        const b1 = bar(4, 4), b2 = bar(4, 4);
        // Short fretted notes on S1 (fret 5) & S2 (fret 3) expire naturally at 0.25s (cursor > stop[s], dampedStr === 0)
        b1.cols[0] = col('pick', 84, [[0, 5, { len: 480, strict: true }], [1, 3, { len: 480, strict: true }]]);
        if (muteBar2) {
          b2.cols[0] = col('mute', 80, [[0, 0, { len: 960, dead: true }], [1, 0, { len: 960, dead: true }], [5, 0, { len: 960, dead: true }]]);
        }
        b2.hits = [extraHitTone ? [0, 96, 'pm', 2, 0, extraHitTone] : [0, 96, 'pm', 2, 0]];
        return mk({ bpm: 120, tuning: DADGAD, human: 0, resonate: true, withBody: true }, [b1, b2]);
      };
      const pIdleOpen = mkIdlePm(null, false);
      const pIdleChoke = mkIdlePm(null, true);
      const pIdleResZero = mkIdlePm({ resonance: 0 }, false);
      const rIdleOpen = await render(pIdleOpen, 0.7, e => e.fx && e.fx.model);
      const rIdleChoke = await render(pIdleChoke, 0.7, e => e.fx && e.fx.model);
      const rIdleResZero = await render(pIdleResZero, 0.7, e => e.fx && e.fx.model);
      // Bar 2 beat 1 is at t = 2.02s (0.02s render offset + 2.0s bar 1 @ 120 BPM)
      const idleOpenD4 = goertzel(rIdleOpen.M, 2.06, 2.75, 293.66); // DADGAD open S1 D4 (after expired S1 fret 5!)
      const idleOpenA3 = goertzel(rIdleOpen.M, 2.06, 2.75, 220.00); // DADGAD open S2 A3 (after expired S2 fret 3!)
      const idleOpenD2 = goertzel(rIdleOpen.M, 2.06, 2.75, 73.42);  // DADGAD open S6 D2
      const idleChokeD4 = goertzel(rIdleChoke.M, 2.06, 2.75, 293.66);
      const idleChokeA3 = goertzel(rIdleChoke.M, 2.06, 2.75, 220.00);
      const idleResZeroD4 = goertzel(rIdleResZero.M, 2.06, 2.75, 293.66);
      const idleResZeroD2 = goertzel(rIdleResZero.M, 2.06, 2.75, 73.42);

      // fx.slap sympathetic open-string coupling in woodModal mode (unmuted vs chordDamped)
      const bSlapOpen = bar(4, 4), bSlapMuted = bar(4, 4);
      bSlapOpen.cols[0] = col('pick', 86, [[5, 0, { len: 480, strict: true }]]);
      bSlapOpen.cols[1920] = col('pick', 90, [], { slap: true });
      bSlapMuted.cols[0] = col('pick', 86, [[5, 0, { len: 480, strict: true }]]);
      bSlapMuted.cols[1920] = col('mute', 90, [[5, 0, { len: 960, dead: true }]], { slap: true });
      const rSlapOpen = await render(mk({ bpm: 120, tuning: DADGAD, human: 0, resonate: true, withBody: false }, [bSlapOpen]), 0.6, e => e.fx && e.fx.model);
      const rSlapMuted = await render(mk({ bpm: 120, tuning: DADGAD, human: 0, resonate: true, withBody: false }, [bSlapMuted]), 0.6, e => e.fx && e.fx.model);
      const slapOpenD2 = goertzel(rSlapOpen.M, 1.06, 1.65, 73.42);
      const slapMutedD2 = goertzel(rSlapMuted.M, 1.06, 1.65, 73.42);

      // Sync vs Worker bit-exact parity (maxAbsDiff === 0) on idle open-string PM + slap timeline
      const tmIdle = timing(pIdleOpen);
      const evsIdle = arrangeAll(pIdleOpen, tmIdle, 0).filter(e => !e.fx?.model);
      const idleSyncBlocks = resonanceTrack(pIdleOpen, evsIdle, 0, tmIdle.time + 0.5, null, tmIdle);
      const idleAsyncBlocks = resonanceTrack(pIdleOpen, evsIdle, 0, tmIdle.time + 0.5, null, tmIdle);
      const idleAsyncBufs = await Promise.all(idleAsyncBlocks.map(b => b.id.createAsync()));
      const idleSyncBufs = idleSyncBlocks.map(b => b.id.create());
      let idleWorkerMaxDiff = 0;
      for (let k = 0; k < idleSyncBufs.length; k++) {
        const a = idleSyncBufs[k].getChannelData(0), b = idleAsyncBufs[k].getChannelData(0);
        for (let i = 0; i < Math.min(a.length, b.length); i++) {
          idleWorkerMaxDiff = Math.max(idleWorkerMaxDiff, Math.abs(a[i] - b[i]));
        }
      }
      disposeResonanceSessions();

      // Multi-track Guitar + Percussion joint coupling + Solo/hitVolume=0/resonate=false/activeTrack invariance
      const mkMtCoupling = ({ soloPerc = false, percHitVol = 74, resonate = true } = {}) => {
        const p = blank();
        p.title = 'MtCouplingTest';
        p.bpm = p.base = 120;
        p.room = 0;
        p.human = 0;
        p.resonate = resonate;
        p.tuning = [...DADGAD];
        p.bars = [bar(4, 4), bar(4, 4)];
        p.bars[0].cols[0] = col('pick', 84, [[0, 5, { len: 480, strict: true }]]);
        p.tracks[0].name = 'Guitar';
        p.tracks[0].tuning = [...DADGAD];
        p.tracks[0].withBody = false;
        p.tracks[0].hitVolume = 0;
        p.tracks[0].bars = p.bars;
        _mirrorTrackToTop(p, p.tracks[0]);
        syncActiveTrack(p);

        const pb1 = bar(4, 4), pb2 = bar(4, 4);
        pb2.hits = [[0, 96, 'pm', 2, 0]];
        addTrack(p, 'percussion', {
          name: 'Perc',
          withBody: true,
          pmBass: true,
          hitVolume: percHitVol,
          solo: soloPerc,
          bars: [pb1, pb2],
          select: false,
        });
        return p;
      };
      const pMtBoth = mkMtCoupling();
      selectTrack(pMtBoth, 0);
      const rMtBothResA0 = await render(pMtBoth, 0.7, e => e.fx && e.fx.model);
      const rMtBothFullA0 = await render(pMtBoth, 0.4);
      selectTrack(pMtBoth, 1);
      const rMtBothFullA1 = await render(pMtBoth, 0.4);
      let mtCoupActiveDiff = 0;
      for (let i = 0; i < Math.min(rMtBothFullA0.M.length, rMtBothFullA1.M.length); i++) {
        mtCoupActiveDiff = Math.max(mtCoupActiveDiff, Math.abs(rMtBothFullA0.M[i] - rMtBothFullA1.M[i]));
      }
      const mtBothD4 = goertzel(rMtBothResA0.M, 2.06, 2.75, 293.66);
      const mtBothD2 = goertzel(rMtBothResA0.M, 2.06, 2.75, 73.42);
      const pMtSoloPerc = mkMtCoupling({ soloPerc: true });
      const mtSoloPercModels = arrangeAll(pMtSoloPerc, timing(pMtSoloPerc), 0).filter(e => e.fx && e.fx.model).length;
      const pMtResOff = mkMtCoupling({ resonate: false });
      const mtResOffModels = arrangeAll(pMtResOff, timing(pMtResOff), 0).filter(e => e.fx && e.fx.model).length;
      const pMtHvZero = mkMtCoupling({ percHitVol: 0 });
      const rMtHvZero = await render(pMtHvZero, 0.7, e => e.fx && e.fx.model);
      const mtHvZeroD4 = goertzel(rMtHvZero.M, 2.06, 2.75, 293.66);
      const mtHvZeroD2 = goertzel(rMtHvZero.M, 2.06, 2.75, 73.42);

      // P1-1 regression: lift-released fretted note, initially unplucked open string, and naturally expired open note
      // must all use idle 0.72 scaling and bounded 1.25s sympWindow (decay cleanly after 1.25s, not stop===Infinity)
      const bLift1 = bar(4, 4), bLift2 = bar(4, 4), bLift3 = bar(4, 4);
      bLift1.cols[0] = col('pick', 84, [[0, 5, { len: 480, hold: 'lift' }], [1, 0, { len: 480, strict: true }]]);
      bLift2.hits = [[0, 96, 'pm', 2, 0]];
      const pLiftHit = mk({ bpm: 120, tuning: DADGAD, human: 0, resonate: true, withBody: true }, [bLift1, bLift2, bLift3]);
      const rLiftHit = await render(pLiftHit, 0.4, e => e.fx && e.fx.model);
      const liftEarlyD4 = goertzel(rLiftHit.M, 2.06, 2.75, 293.66); // S1 lift-released
      const liftLateD4 = goertzel(rLiftHit.M, 3.55, 4.25, 293.66);  // >280ms past 2.02+1.25=3.27s
      const expOpenEarlyA3 = goertzel(rLiftHit.M, 2.06, 2.75, 220.00); // S2 naturally expired open
      const expOpenLateA3 = goertzel(rLiftHit.M, 3.55, 4.25, 220.00);
      const unpluckedEarlyD2 = goertzel(rLiftHit.M, 2.06, 2.75, 73.42); // S6 initially unplucked open
      const unpluckedLateD2 = goertzel(rLiftHit.M, 3.55, 4.25, 73.42);

      // Reference score where S1 & S6 are naturally expired open notes (exact idle 0.72 scaling benchmark)
      const bExpRef1 = bar(4, 4), bExpRef2 = bar(4, 4), bExpRef3 = bar(4, 4);
      bExpRef1.cols[0] = col('pick', 84, [[0, 0, { len: 480, strict: true }], [5, 0, { len: 480, strict: true }]]);
      bExpRef2.hits = [[0, 96, 'pm', 2, 0]];
      const pExpRef = mk({ bpm: 120, tuning: DADGAD, human: 0, resonate: true, withBody: true }, [bExpRef1, bExpRef2, bExpRef3]);
      const rExpRef = await render(pExpRef, 0.4, e => e.fx && e.fx.model);
      const expRefEarlyD4 = goertzel(rExpRef.M, 2.06, 2.75, 293.66);
      const expRefEarlyD2 = goertzel(rExpRef.M, 2.06, 2.75, 73.42);

      // Sync vs Worker bit-exact parity (maxAbsDiff === 0) on lift-released + unplucked idle timeline
      const tmLift = timing(pLiftHit);
      const evsLift = arrangeAll(pLiftHit, tmLift, 0).filter(e => !e.fx?.model);
      const liftSyncBlocks = resonanceTrack(pLiftHit, evsLift, 0, tmLift.time + 0.4, null, tmLift);
      const liftAsyncBlocks = resonanceTrack(pLiftHit, evsLift, 0, tmLift.time + 0.4, null, tmLift);
      const liftAsyncBufs = await Promise.all(liftAsyncBlocks.map(b => b.id.createAsync()));
      const liftSyncBufs = liftSyncBlocks.map(b => b.id.create());
      let liftWorkerMaxDiff = 0;
      for (let k = 0; k < liftSyncBufs.length; k++) {
        const a = liftSyncBufs[k].getChannelData(0), b = liftAsyncBufs[k].getChannelData(0);
        for (let i = 0; i < Math.min(a.length, b.length); i++) {
          liftWorkerMaxDiff = Math.max(liftWorkerMaxDiff, Math.abs(a[i] - b[i]));
        }
      }
      disposeResonanceSessions();

      // 14. Issue #75 P1: tapForce monotonicity (100 -> 76 -> 24 -> 1 -> 0) on S1 fret 5 tapAH & chordal tapH
      const tapLevels = [100, 76, 24, 1, 0];
      const tapAhOnsetRms = [], tapAhBellRms = [], tapAhF0 = [];
      const tapHOnsetRms = [], tapHBellRms = [], tapHF0 = [];
      for (const tf of tapLevels) {
        const bTah = bar(4, 4);
        bTah.cols[0] = col('pick', 84, [[0, 5, { len: 1920, tapH: true, harmonicType: 2, pitch: 81, touch: 17 }]], { tapH: true });
        const pTah = mk({ bpm: 100, human: 0, resonate: false }, [bTah]);
        pTah.tapForce = tf;
        const rTah = await render(pTah, 0.35);
        tapAhOnsetRms.push(rms(rTah.M, 0.02, 0.12));
        tapAhBellRms.push(rms(rTah.M, 0.28, 0.52));
        tapAhF0.push(goertzel(rTah.M, 0.16, 0.40, 880.0));

        const bTh = bar(4, 4);
        bTh.cols[0] = col('pick', 86, [
          [0, 12, { len: 1920, tapH: true, harmonicType: 1, pitch: 76, touch: 12 }],
          [1, 12, { len: 1920, tapH: true, harmonicType: 1, pitch: 71, touch: 12 }],
          [2, 12, { len: 1920, tapH: true, harmonicType: 1, pitch: 67, touch: 12 }],
        ], { tapH: true });
        const pTh = mk({ bpm: 100, human: 0, resonate: false }, [bTh]);
        pTh.tapForce = tf;
        const rTh = await render(pTh, 0.35);
        tapHOnsetRms.push(rms(rTh.M, 0.02, 0.12));
        tapHBellRms.push(rms(rTh.M, 0.28, 0.52));
        tapHF0.push(goertzel(rTh.M, 0.16, 0.40, 659.25));
      }
      const tapAhBellSpreadDb = +(20 * Math.log10(Math.max(...tapAhBellRms) / Math.max(1e-9, Math.min(...tapAhBellRms)))).toFixed(2);
      const tapHBellSpreadDb = +(20 * Math.log10(Math.max(...tapHBellRms) / Math.max(1e-9, Math.min(...tapHBellRms)))).toFixed(2);
      const tapAhF0SpreadDb = +(20 * Math.log10(Math.max(...tapAhF0) / Math.max(1e-9, Math.min(...tapAhF0)))).toFixed(2);
      const tapHF0SpreadDb = +(20 * Math.log10(Math.max(...tapHF0) / Math.max(1e-9, Math.min(...tapHF0)))).toFixed(2);

      // 15. Issue #75 P2-1: Rapid tremolo & p/i/m/a + nail continuity & vibrating-string re-pluck crest softening
      const corrSlice = (arr, tA, tB, durSec) => {
        const iA = Math.max(0, Math.floor(tA * sr)), iB = Math.max(0, Math.floor(tB * sr));
        const n = Math.min(Math.floor(durSec * sr), arr.length - Math.max(iA, iB));
        let num = 0, da = 0, db = 0;
        for (let i = 0; i < n; i++) {
          const x = arr[iA + i], y = arr[iB + i];
          num += x * y; da += x * x; db += y * y;
        }
        return num / Math.sqrt(da * db + 1e-16);
      };
      const peakWindow = (arr, t0, t1) => {
        const a = Math.max(0, Math.floor(t0 * sr)), b = Math.min(arr.length, Math.floor(t1 * sr));
        let pk = 0;
        for (let i = a; i < b; i++) pk = Math.max(pk, Math.abs(arr[i]));
        return pk;
      };
      const runTremTest = async (nailVal) => {
        const bt = bar(4, 4);
        const seq = [0, 3, 2, 1];
        for (let k = 0; k < 16; k++) {
          const fxNote = { len: 240, rhFinger: seq[k % 4] };
          if (nailVal != null) fxNote.nail = nailVal;
          bt.cols[k * 240] = col('pick', 82, [[0, 5, fxNote]]);
        }
        const pt = mk({ bpm: 120, human: 0, resonate: false }, [bt]);
        const rt = await render(pt, 0.25);
        const evs = rt.evs.filter(e => e.s === 0 && !e.fx.model);
        const uniqueIds = [...new Set(evs.map(e => e.id))];
        const maxTimingErr = Math.max(...evs.map(e => Math.abs(e.at - e.beat)));
        let maxAdjCorr = -1;
        for (let k = 1; k < evs.length; k++) {
          maxAdjCorr = Math.max(maxAdjCorr, corrSlice(rt.M, evs[k - 1].at + 0.02, evs[k].at + 0.02, 0.09));
        }
        const vibCarries = evs.slice(1).map(e => e.fx.vibCarry || 0);
        return { uniqueIds, maxTimingErr, maxAdjCorr: +maxAdjCorr.toFixed(4), minVibCarry: +Math.min(...vibCarries).toFixed(3) };
      };
      const tremNoNail = await runTremTest(null);
      const tremWithNail = await runTremTest(65);
      // Explicit fx.tremolo = 3 sub-stroke expansion at human=0
      const bTremMark = bar(4, 4);
      bTremMark.cols[0] = col('pick', 82, [[0, 5, { len: 1920, tremolo: 3 }]]);
      const pTremMark = mk({ bpm: 110, human: 0, resonate: false }, [bTremMark]);
      const rTremMark = await render(pTremMark, 0.25);
      const tremMarkEvs = rTremMark.evs.filter(e => e.s === 0 && !e.fx.model);
      const tremMarkUniqueIds = [...new Set(tremMarkEvs.map(e => e.id))];
      const tremMarkFingers = tremMarkEvs.slice(0, 6).map(e => e.fx.rhFinger);
      // Distinct spectral centroids across p/i/m/a even with explicit nail=65
      const rhNail65Centroids = [];
      for (const rf of [0, 1, 2, 3]) {
        const bn = bar(4, 4);
        bn.cols[0] = col('pick', 82, [[1, 3, { len: 1920, rhFinger: rf, nail: 65 }]]);
        const rn = await render(mk({ bpm: 120, human: 0, resonate: false }, [bn]), 0.25);
        rhNail65Centroids.push(+spectralCentroid(rn.M, 0.02, 0.24).toFixed(1));
      }
      // Vibrating-string re-pluck 0-10 ms crest factor vs isolated cold pluck
      const bCold = bar(4, 4), bWarm = bar(4, 4);
      bCold.cols[0] = col('pick', 84, [[0, 5, { len: 240, nail: 65, rhFinger: 2 }]]);
      bWarm.cols[0] = col('pick', 84, [[0, 5, { len: 240, nail: 65, rhFinger: 2 }]]);
      bWarm.cols[240] = col('pick', 84, [[0, 5, { len: 240, nail: 65, rhFinger: 2 }]]);
      bWarm.cols[480] = col('pick', 84, [[0, 5, { len: 240, nail: 65, rhFinger: 2 }]]);
      const rCold = await render(mk({ bpm: 120, human: 0, resonate: false }, [bCold]), 0.2);
      const rWarm = await render(mk({ bpm: 120, human: 0, resonate: false }, [bWarm]), 0.2);
      const coldCrest = +(peakWindow(rCold.M, 0.02, 0.032) / Math.max(1e-9, rms(rCold.M, 0.04, 0.12))).toFixed(3);
      const warmCrest = +(peakWindow(rWarm.M, 0.27, 0.282) / Math.max(1e-9, rms(rWarm.M, 0.29, 0.37))).toFixed(3);

      // 16. Issue #75 P2-2: Consecutive 16th-note PM kicks & Body hits diversity, exact timing, plateCarry & hitTone monotonicity
      const testRepeatedHits = async (hitType, spot, hand) => {
        const bh = bar(4, 4);
        bh.hits = [];
        for (let k = 0; k < 8; k++) bh.hits.push([k * 240, 88, hitType, spot, hand]);
        const ph = mk({ bpm: 120, human: 0, resonate: false, withBody: true }, [bh]);
        const rh = await render(ph, 0.35);
        const bodyEvs = rh.evs.filter(e => e.fx && e.fx.body);
        const maxTimingErr = Math.max(...bodyEvs.map(e => Math.abs(e.at - e.beat)));
        let minAdjDiffRms = Infinity, maxAdjCorr = -1;
        const winDiff = (tA, tB) => {
          const iA = Math.floor(tA * sr), iB = Math.floor(tB * sr), n = Math.floor(0.10 * sr);
          let sq = 0;
          for (let i = 0; i < n; i++) { const d = rh.M[iA + i] - rh.M[iB + i]; sq += d * d; }
          return Math.sqrt(sq / n);
        };
        for (let k = 1; k < bodyEvs.length; k++) {
          minAdjDiffRms = Math.min(minAdjDiffRms, winDiff(bodyEvs[k - 1].at + 0.02, bodyEvs[k].at + 0.02));
          maxAdjCorr = Math.max(maxAdjCorr, corrSlice(rh.M, bodyEvs[k - 1].at + 0.02, bodyEvs[k].at + 0.02, 0.10));
        }
        const period4Diff = winDiff(bodyEvs[0].at + 0.02, bodyEvs[4].at + 0.02);
        const period4Corr = +corrSlice(rh.M, bodyEvs[0].at + 0.02, bodyEvs[4].at + 0.02, 0.10).toFixed(4);
        const overlayIds = [...new Set(rh.evs.filter(e => e.fx && e.fx.texture && e.fx.hit).map(e => e.id))];
        return {
          count: bodyEvs.length,
          maxTimingErr,
          minAdjDiffRms: +minAdjDiffRms.toFixed(6),
          maxAdjCorr: +maxAdjCorr.toFixed(4),
          period4Diff: +period4Diff.toFixed(6),
          period4Corr,
          firstPlateCarry: bodyEvs[0]?.fx?.plateCarry ?? 0,
          laterPlateCarry: +(bodyEvs[3]?.fx?.plateCarry ?? 0).toFixed(3),
          overlayUniqueCount: overlayIds.length,
        };
      };
      const pmRepStats = await testRepeatedHits('pm', 2, 0);
      const bodyRepStats = await testRepeatedHits('body', 0, 0);
      // Verify hitTone slider monotonicity preserved (including on consecutive rapid hits with plateCarry > 0)
      const hitToneMono = { trans: [], low: [], decay: [] };
      for (const val of [0, 50, 100]) {
        const bT = bar(4, 4); bT.hits = [[0, 88, 'pm', 2, 0], [240, 88, 'pm', 2, 0, { transient: val }]];
        const rT = await render(mk({ bpm: 120, human: 0, resonate: false, withBody: true }, [bT]), 0.35);
        hitToneMono.trans.push(bandEnergy(rT.M, 0.145, 0.195, 2800, 7500));

        const bL = bar(4, 4); bL.hits = [[0, 88, 'body', 0, 0], [240, 88, 'body', 0, 0, { low: val }]];
        const rL = await render(mk({ bpm: 120, human: 0, resonate: false, withBody: true }, [bL]), 0.35);
        hitToneMono.low.push(bandEnergy(rL.M, 0.145, 0.28, 60, 140));

        const bD = bar(4, 4); bD.hits = [[0, 88, 'body', 0, 0], [240, 88, 'body', 0, 0, { decay: val }]];
        const rD = await render(mk({ bpm: 120, human: 0, resonate: false, withBody: true }, [bD]), 0.45);
        hitToneMono.decay.push(rms(rD.M, 0.28, 0.46));
      }

      // 17. Issue #79: First-party CC0 1.0 wood228-room IR invariants (label, 45600 stereo frames, unit L2, rLR)
      const roomRec = bank.room_wood228;
      const roomIrBuf = wood228RoomBuffer(context());
      let roomIrStats = null;
      if (roomRec && roomIrBuf) {
        const iL = roomIrBuf.getChannelData(0), iR = roomIrBuf.getChannelData(1);
        let l2L = 0, l2R = 0, dot = 0;
        for (let i = 0; i < roomIrBuf.length; i++) {
          l2L += iL[i] * iL[i];
          l2R += iR[i] * iR[i];
          dot += iL[i] * iR[i];
        }
        roomIrStats = {
          label: String(roomRec[5] || ''),
          channels: roomIrBuf.numberOfChannels,
          length: roomIrBuf.length,
          l2L: +l2L.toFixed(5),
          l2R: +l2R.toFixed(5),
          meanL2: +(0.5 * (l2L + l2R)).toFixed(5),
          rLR: +(dot / Math.sqrt(Math.max(1e-18, l2L * l2R))).toFixed(4),
          tailEndAbs: Math.max(Math.abs(iL[roomIrBuf.length - 1]), Math.abs(iR[roomIrBuf.length - 1])),
        };
      }

      return {
        fleshVsNailDb, hfDecayDropDb, velRms, velRangeDb,
        ocQ, c4Hz: +c4Hz.toFixed(2), d4Hz: +d4Hz.toFixed(2), c4Err, d4Err,
        dadD4Hz: +dadD4Hz.toFixed(2), dadD2Hz: +dadD2Hz.toFixed(2), dadD4Err, dadD2Err,
        ostUniqueCount: ostUniqueIds.length, ostUniqueIds,
        repUniqueCount: repUniqueIds.length, repUniqueIds,
        maxAdjHfJumpDb: +maxAdjHfJumpDb.toFixed(2), spIds0, spIds50, repluckLeadErr,
        s2SoftCalJumpDb: +s2SoftCalJumpDb.toFixed(2), s2SoftPcmJumpDb: +s2SoftPcmJumpDb.toFixed(2),
        gapOpenJumpDb, gapFret2JumpDb,
        openE2, openA2, mutedE2, dampedS6G2, dampedS6E2, freeS5A2,
        seekDampedS6E2, seekFreeS5A2, partialDeadS6E2, partialDeadS5A2, preBendFs4, preBendE4,
        hasGripShift, shiftCount, shiftHfOn, shiftHfOff,
        detMaxAbsDiff: maxAbsDiff, exPeak: rDet1.peak,
        strumRmsJumpDb, strumHfJumpDb, downS0Id: downS0Ev?.id || null, downS1Id: downS1Ev?.id || null,
        diagRms, steadyIds, steadyMaxCalJumpDb: +steadyMaxCalJumpDb.toFixed(2), seekDeadRelE2, seekStopE2,
        rhCentroids, rhHfTilts, rhPluckPoints, rhEdges, rhThumbHasFilter, rhNailOverride,
        neutralSingleBitDiff, neutralAcMaxDiff, presetStats, mtAcMaxDiff, zoneTilts, pluckPosTilts, rel20TailRms, rel280TailRms,
        idleOpenD4, idleOpenA3, idleOpenD2, idleChokeD4, idleChokeA3, idleResZeroD4, idleResZeroD2,
        slapOpenD2, slapMutedD2, idleWorkerMaxDiff,
        mtBothD4, mtBothD2, mtSoloPercModels, mtResOffModels, mtHvZeroD4, mtHvZeroD2, mtCoupActiveDiff,
        liftEarlyD4, liftLateD4, expOpenEarlyA3, expOpenLateA3, unpluckedEarlyD2, unpluckedLateD2,
        expRefEarlyD4, expRefEarlyD2, liftWorkerMaxDiff,
        tapAhOnsetRms, tapAhBellRms, tapAhBellSpreadDb, tapAhF0SpreadDb, tapHOnsetRms, tapHBellRms, tapHBellSpreadDb, tapHF0SpreadDb,
        tremNoNail, tremWithNail, tremMarkUniqueIds, tremMarkFingers, rhNail65Centroids, coldCrest, warmCrest,
        pmRepStats, bodyRepStats, hitToneMono, roomIrStats,
      };
    });

    console.log('  [1] Flesh vs Nail HF tilt delta:', res.fleshVsNailDb, 'dB');
    assert(res.fleshVsNailDb >= 2.0, `Expected flesh vs nail HF tilt delta >= 2.0 dB, got ${res.fleshVsNailDb} dB`);

    console.log('  [2] Sustained high-fret upper-harmonic decay drop:', res.hfDecayDropDb, 'dB');
    assert(res.hfDecayDropDb >= 1.5, `Expected upper-harmonic decay drop >= 1.5 dB, got ${res.hfDecayDropDb} dB`);

    console.log('  [3] Velocity RMS pp->ff:', res.velRms.map(v => v.toFixed(5)).join(' < '), `(${res.velRangeDb} dB)`);
    for (let i = 1; i < res.velRms.length; i++) {
      assert(res.velRms[i] > res.velRms[i - 1] * 1.05, `Velocity step ${i} must increase monotonically: ${JSON.stringify(res.velRms)}`);
    }
    assert(res.velRangeDb >= 10.0, `Expected pp->ff range >= 10 dB, got ${res.velRangeDb} dB`);

    console.log(`  [4] Open C (C4=${res.c4Hz}Hz ${res.c4Err}c, D4=${res.d4Hz}Hz ${res.d4Err}c) & DADGAD (D4=${res.dadD4Hz}Hz ${res.dadD4Err}c, D2=${res.dadD2Hz}Hz ${res.dadD2Err}c), Q=${res.ocQ.length}`);
    assert.equal(res.ocQ.length, 0, `Quarantined takes used in Open C: ${res.ocQ}`);
    assert(Math.abs(res.c4Err) <= 10, `Open C4 pitch error ${res.c4Err}c exceeds +-10c`);
    assert(Math.abs(res.d4Err) <= 10, `Fret-2 D4 pitch error ${res.d4Err}c exceeds +-10c`);
    assert(Math.abs(res.dadD4Err) <= 10, `DADGAD D4 pitch error ${res.dadD4Err}c exceeds +-10c`);
    assert(Math.abs(res.dadD2Err) <= 10, `DADGAD D2 pitch error ${res.dadD2Err}c exceeds +-10c`);

    console.log(`  [5] Ostinato takes=${res.ostUniqueCount} (${res.ostUniqueIds.join(',')}) | 16x takes=${res.repUniqueCount} (${res.repUniqueIds.join(',')}) maxAdjHfJump=${res.maxAdjHfJumpDb} dB | S2v50 calJump=${res.s2SoftCalJumpDb}dB pcmJump=${res.s2SoftPcmJumpDb}dB | 5s h0=${res.spIds0.join('==')} h50=${res.spIds50.join('==')} openGap=${res.gapOpenJumpDb}dB f2Gap=${res.gapFret2JumpDb}dB | repluckLeadErr=${res.repluckLeadErr}`);
    assert(res.ostUniqueCount >= 3, `Expected >= 3 distinct takes across 0-2-0-2 ostinato, got ${res.ostUniqueCount}`);
    assert(res.repUniqueCount >= 2, `Expected >= 2 distinct takes across 16x repeat, got ${res.repUniqueCount}`);
    assert(res.maxAdjHfJumpDb <= 4.2, `16x repeated pluck 3kHz Butterworth HF cliff too large: ${res.maxAdjHfJumpDb} dB`);
    assert(res.s2SoftCalJumpDb <= 4.2 && res.s2SoftPcmJumpDb <= 4.2, `S2 fret 3 v=50 16x soft repeat jumped layers: cal=${res.s2SoftCalJumpDb}dB, pcm=${res.s2SoftPcmJumpDb}dB`);
    assert(res.gapOpenJumpDb <= 4.2 && res.gapFret2JumpDb <= 4.2, `5s boundary gap jumped >4.2 dB: open=${res.gapOpenJumpDb}dB, f2=${res.gapFret2JumpDb}dB`);
    assert.equal(res.spIds0.length, 2);
    assert.equal(res.spIds0[0], res.spIds0[1], `Notes 5s apart (human=0) must stay on identical take: ${res.spIds0}`);
    assert.equal(res.spIds50[0], res.spIds50[1], `Notes 5s apart (human=50) must stay on identical take: ${res.spIds50}`);
    assert(res.repluckLeadErr < 1e-9, `Down-tuned repluck lead mismatch: ${res.repluckLeadErr}`);

    console.log(`  [6] Body-hit E2 open=${res.openE2.toFixed(6)} A2=${res.openA2.toFixed(6)} muted=${res.mutedE2.toFixed(6)} postDamp(S6 G2=${res.dampedS6G2.toFixed(6)} E2=${res.dampedS6E2.toFixed(6)}, free S5 A2=${res.freeS5A2.toFixed(6)}) seekDamp(E2=${res.seekDampedS6E2.toFixed(6)}, A2=${res.seekFreeS5A2.toFixed(6)}) partialDead(E2=${res.partialDeadS6E2.toFixed(6)}, A2=${res.partialDeadS5A2.toFixed(6)}) | preBend F#4=${res.preBendFs4.toFixed(6)} vs E4=${res.preBendE4.toFixed(6)} | gripShift=${res.hasGripShift} count=${res.shiftCount}`);
    assert(res.openE2 > 0.0001 && res.openA2 > 0.00008, 'Near-bridge body hit must excite sympathetic open strings');
    assert(res.openE2 > res.mutedE2 * 2.5, 'Muted chord must suppress sympathetic open-string ringing on body hit');
    assert(res.dampedS6G2 < 0.00025 && res.dampedS6E2 < 0.00025, `Damped S6 must not be re-excited by later body hit (got G2=${res.dampedS6G2}, E2=${res.dampedS6E2})`);
    assert(res.freeS5A2 > 0.0005, `Untouched open S5 should still ring sympathetically (got A2=${res.freeS5A2})`);
    assert(res.seekDampedS6E2 < 0.00025 && res.seekFreeS5A2 > 0.0005, `Mid-song seek from=0.50s must preserve S6 damp and S5 open ring (got E2=${res.seekDampedS6E2}, A2=${res.seekFreeS5A2})`);
    assert(res.partialDeadS5A2 > res.openA2 * 0.75 && res.partialDeadS6E2 < res.openE2 * 0.45, `Single dead S6 must not silence untouched S5 on body hit (got E2=${res.partialDeadS6E2} vs ${res.openE2}, A2=${res.partialDeadS5A2} vs ${res.openA2})`);
    assert(res.preBendFs4 > res.preBendE4 * 4 && res.preBendFs4 > 0.0002, `Pre-bend modal resonance must track F#4 (got F#4=${res.preBendFs4}, E4=${res.preBendE4})`);
    assert.equal(res.hasGripShift, true, 'wood228 must detect multi-finger wound-string chord-grip shifts');
    assert.equal(res.shiftCount, 1, `3-string chord-grip shift must emit 1 unified shift, got ${res.shiftCount}`);
    assert(res.shiftHfOn > res.shiftHfOff * 1.4, 'Chord-grip shift with rub>0 must produce measurable wrap-friction energy');

    console.log(`  [7] Determinism maxAbsDiff=${res.detMaxAbsDiff.toExponential(2)}, peak=${res.exPeak.toFixed(4)}`);
    assert(res.detMaxAbsDiff < 1e-4, `Repeat render non-deterministic: maxAbsDiff=${res.detMaxAbsDiff}`);
    assert(res.exPeak < 0.98, `Clipping detected on example(): peak=${res.exPeak}`);

    console.log(`  [8] Strum contrast up(v65)->down(v98): rmsJump=${res.strumRmsJumpDb} dB, hf2.5kJump=${res.strumHfJumpDb} dB, takes=(S0:${res.downS0Id}, S1:${res.downS1Id})`);
    assert(res.strumRmsJumpDb >= 3.5, `Expected accented downstrum RMS jump >= 3.5 dB over soft upstroke, got ${res.strumRmsJumpDb} dB`);
    assert(res.strumHfJumpDb >= 4.0, `Expected accented downstrum 2.5 kHz HF jump >= 4.0 dB over soft upstroke, got ${res.strumHfJumpDb} dB`);
    assert.equal(res.downS0Id, '0_0_2', `Accented open E4 downstrum must select native bright 0_0_2 (got ${res.downS0Id})`);
    assert.equal(res.downS1Id, '1_1_3', `Accented fret-1 B-string downstrum must select native bright 1_1_3 (got ${res.downS1Id})`);

    const dR = res.diagRms;
    console.log(`  [9] 7-layer diag RMS: raw=${dR.raw.toFixed(4)} str=${dR.str.toFixed(4)} coup=${dR.coup.toFixed(4)} contact=${dR.contact.toFixed(4)} hits=${dR.hits.toFixed(4)} room=${dR.room.toFixed(4)} full=${dR.full.toFixed(4)} | neg: noHit=${dR.noHitSilent.toExponential(1)} fullDiff=${dR.diagFullDiff.toExponential(1)} procRoomDiff=${dR.procRoomDiff.toExponential(1)} room0=${dR.roomZeroSilent.toExponential(1)}`);
    assert(dR.raw > 0.01 && dR.str > 0.01 && dR.coup > 0.0005 && dR.contact > 0.0001 && dR.hits > 0.005 && dR.room > 0.003 && dR.full > 0.01, `All 7 diagnostic layers must have measurable energy: ${JSON.stringify(dR)}`);
    assert(dR.noHitSilent < 1e-4, `body_hits layer must be silent when no hits exist (got ${dR.noHitSilent})`);
    assert(dR.diagFullDiff < 1e-4, `full_mix diag must match normal playback (diff=${dR.diagFullDiff})`);
    assert(dR.procRoomDiff < 1e-4, `processed_string must be independent of room setting (diff=${dR.procRoomDiff})`);
    assert(dR.roomZeroSilent < 1e-5, `room_ir with room=0 must be silent (got ${dR.roomZeroSilent})`);

    console.log(`  [10] Codex regressions: S0f4v56 maxCalJump=${res.steadyMaxCalJumpDb} dB (${res.steadyIds.join(',')}) | seekDeadRelE2=${res.seekDeadRelE2.toFixed(6)} seekStopE2=${res.seekStopE2.toFixed(6)}`);
    assert(res.steadyMaxCalJumpDb <= 4.2, `Steady S0 fret 4 v=56 human=50 jumped >4.2 dB calibrated HF: ${res.steadyMaxCalJumpDb} dB (${res.steadyIds.join(',')})`);
    assert(res.seekDeadRelE2 > 0.0005, `Seek after ordinary dead note must restore S6 open sympathetic ring (got ${res.seekDeadRelE2})`);
    assert(res.seekStopE2 < 0.00025, `Seek after written bar stop must preserve S6 damped isolation (got ${res.seekStopE2})`);

    console.log(`  [11] RH fingering (p/i/m/a/c) S2f3: centroids=${res.rhCentroids.join(' < ')} Hz | hfTilt=${res.rhHfTilts.join(' < ')} dB | pluck=${res.rhPluckPoints.join(' > ')} | thumbFilterOnS2=${res.rhThumbHasFilter}`);
    assert.equal(res.rhThumbHasFilter, true, 'Thumb (rhFinger=0) on String 2 must activate thumbFilter');
    for (let k = 1; k < res.rhCentroids.length; k++) {
      assert(res.rhCentroids[k] > res.rhCentroids[k - 1], `Expected monotonic spectral centroid p<i<m<a<c, got ${JSON.stringify(res.rhCentroids)}`);
      assert(res.rhHfTilts[k] > res.rhHfTilts[k - 1], `Expected monotonic HF brightness p<i<m<a<c, got ${JSON.stringify(res.rhHfTilts)}`);
      assert(res.rhPluckPoints[k] < res.rhPluckPoints[k - 1], `Expected monotonic pluckPoint p>i>m>a>c, got ${JSON.stringify(res.rhPluckPoints)}`);
    }
    assert(res.rhHfTilts[3] - res.rhHfTilts[0] >= 1.5, `Expected a-vs-p HF brightness contrast >= 1.5 dB, got ${(res.rhHfTilts[3] - res.rhHfTilts[0]).toFixed(2)} dB`);
    assert(Math.abs(res.rhNailOverride.pEdge - 0.68) < 1e-3, `Explicit fx.nail=75 with rhFinger=p must apply -0.07 differential (got ${res.rhNailOverride.pEdge})`);
    assert(Math.abs(res.rhNailOverride.aEdge - 0.785) < 1e-3, `Explicit fx.nail=75 with rhFinger=a must apply +0.035 differential (got ${res.rhNailOverride.aEdge})`);
    assert(res.rhNailOverride.pPluck > res.rhNailOverride.aPluck + 0.05, `Explicit fx.nail must still honor rhFinger pluckPoint prior (p=${res.rhNailOverride.pPluck} vs a=${res.rhNailOverride.aPluck})`);
    assert.equal(res.rhNailOverride.pThumbFilter, true, 'Thumb (rhFinger=0) with nail=75 (<78) must retain gentle thumbFilter warmth');
    assert.equal(res.rhNailOverride.pThumbFilterHighNail, false, 'Thumb (rhFinger=0) with nail=85 (>=78) must disable thumbFilter');

    console.log(`  [12] Issue #65: neutralSingleBitDiff=${res.neutralSingleBitDiff} | neutralAcDiff=${res.neutralAcMaxDiff.toExponential(2)} | mtAcDiff=${res.mtAcMaxDiff.toExponential(2)} | presets=${JSON.stringify(res.presetStats)} | zones=${JSON.stringify(res.zoneTilts)} | pluckPos=${JSON.stringify(res.pluckPosTilts)} | releaseMs(20=${res.rel20TailRms.toExponential(2)} vs 280=${res.rel280TailRms.toExponential(2)})`);
    assert.strictEqual(res.neutralSingleBitDiff, 0, `Neutral acoustics single-source must be bit-identical to omitted acoustics (maxAbsDiff=${res.neutralSingleBitDiff})`);
    assert(res.neutralAcMaxDiff < 1e-4, `Neutral acoustics chord+resonate must match omitted acoustics (maxAbsDiff=${res.neutralAcMaxDiff})`);
    assert(res.mtAcMaxDiff < 5e-4, `Multi-track acoustics must be invariant to activeTrack (maxAbsDiff=${res.mtAcMaxDiff})`);
    assert(res.presetStats.dreadnought.lowDb > res.presetStats['om-fingerstyle'].lowDb + 1.0, `Expected dreadnought lowDb > om-fingerstyle + 1 dB: ${JSON.stringify(res.presetStats)}`);
    assert(res.presetStats['om-fingerstyle'].hiDb > res.presetStats['warm-studio'].hiDb + 1.5, `Expected om-fingerstyle hiDb > warm-studio + 1.5 dB: ${JSON.stringify(res.presetStats)}`);
    assert(res.zoneTilts.tasto < res.zoneTilts.normal - 2.0, `Expected zone:tasto warmer than normal: ${JSON.stringify(res.zoneTilts)}`);
    assert(res.zoneTilts.normal < res.zoneTilts.bridge - 3.0, `Expected zone:bridge brighter than normal: ${JSON.stringify(res.zoneTilts)}`);
    assert(res.pluckPosTilts[90] < res.pluckPosTilts[50] - 0.8, `Expected pluckPos:90 < 50: ${JSON.stringify(res.pluckPosTilts)}`);
    assert(res.pluckPosTilts[50] < res.pluckPosTilts[10] - 0.8, `Expected pluckPos:50 < 10: ${JSON.stringify(res.pluckPosTilts)}`);
    assert(res.fleshVsNailDb >= 4.0, `Expected explicit nail=0 vs nail=100 HF contrast >= 4.0 dB, got ${res.fleshVsNailDb} dB`);
    assert(res.rel280TailRms > res.rel20TailRms * 5 && res.rel280TailRms > 0.002, `Expected releaseMs:280 tail >> releaseMs:20 (280=${res.rel280TailRms}, 20=${res.rel20TailRms})`);

    console.log(`  [13] Issue #66: idlePM(D4=${res.idleOpenD4.toFixed(6)} A3=${res.idleOpenA3.toFixed(6)} D2=${res.idleOpenD2.toFixed(6)} vs choke D4=${res.idleChokeD4.toFixed(6)} A3=${res.idleChokeA3.toFixed(6)} vs res0 D4=${res.idleResZeroD4.toFixed(6)}) | slap(open=${res.slapOpenD2.toFixed(6)} vs muted=${res.slapMutedD2.toFixed(6)}) | workerMaxDiff=${res.idleWorkerMaxDiff} | mtCoup(D4=${res.mtBothD4.toFixed(6)} D2=${res.mtBothD2.toFixed(6)} soloPerc=${res.mtSoloPercModels} resOff=${res.mtResOffModels} hv0D4=${res.mtHvZeroD4.toFixed(6)} activeDiff=${res.mtCoupActiveDiff.toExponential(2)})`);
    assert(res.idleOpenD4 > 0.00012 && res.idleOpenA3 > 0.00012 && res.idleOpenD2 > 0.00015, `Expired S1/S2 idle open strings in DADGAD must ring sympathetically on PM hit (D4=${res.idleOpenD4}, A3=${res.idleOpenA3}, D2=${res.idleOpenD2})`);
    assert(res.idleOpenD4 > res.idleChokeD4 * 3 && res.idleOpenA3 > res.idleChokeA3 * 3, `Chord-damped PM hit must suppress idle open-string sympathetic ring (open D4=${res.idleOpenD4} vs choke=${res.idleChokeD4}, A3=${res.idleOpenA3} vs ${res.idleChokeA3})`);
    assert(res.idleOpenD4 > res.idleResZeroD4 * 10 && res.idleOpenD2 > res.idleResZeroD2 * 10, `hitTone.resonance=0 must silence sympathetic string coupling (open D4=${res.idleOpenD4} vs res0=${res.idleResZeroD4})`);
    assert(res.slapOpenD2 > 0.00004 && res.slapOpenD2 > res.slapMutedD2 * 2.5, `Unmuted fx.slap must excite sympathetic open-string resonance over muted slap (open=${res.slapOpenD2}, muted=${res.slapMutedD2})`);
    assert.strictEqual(res.idleWorkerMaxDiff, 0, `Idle-string coupling sync vs Worker must be bit-identical (maxAbsDiff=${res.idleWorkerMaxDiff})`);
    assert(res.mtBothD4 > 0.00012 && res.mtBothD2 > 0.00015, `Multi-track Percussion PM must sympathetically excite audible Guitar open strings (D4=${res.mtBothD4}, D2=${res.mtBothD2})`);
    assert.strictEqual(res.mtSoloPercModels, 0, `Soloed Percussion track must emit 0 guitar sympathetic resonance blocks (got ${res.mtSoloPercModels})`);
    assert.strictEqual(res.mtResOffModels, 0, `resonate=false must emit 0 sympathetic resonance blocks (got ${res.mtResOffModels})`);
    assert(res.mtHvZeroD4 < res.mtBothD4 * 0.1 && res.mtHvZeroD2 < res.mtBothD2 * 0.1, `Percussion hitVolume=0 must produce zero sympathetic bleed (hv0 D4=${res.mtHvZeroD4}, D2=${res.mtHvZeroD2})`);
    assert(res.mtCoupActiveDiff < 5e-4, `Multi-track Guitar+Percussion coupling must remain activeTrack-invariant (maxAbsDiff=${res.mtCoupActiveDiff})`);
    console.log(`  [13b] Idle sympWindow/scaling: liftD4(early=${res.liftEarlyD4.toFixed(6)} late=${res.liftLateD4.toFixed(6)} ref=${res.expRefEarlyD4.toFixed(6)}) | expOpenA3(early=${res.expOpenEarlyA3.toFixed(6)} late=${res.expOpenLateA3.toFixed(6)}) | unpluckedD2(early=${res.unpluckedEarlyD2.toFixed(6)} late=${res.unpluckedLateD2.toFixed(6)} ref=${res.expRefEarlyD2.toFixed(6)}) | liftWorkerMaxDiff=${res.liftWorkerMaxDiff}`);
    assert(res.liftEarlyD4 > 0.00012 && res.expOpenEarlyA3 > 0.00012 && res.unpluckedEarlyD2 > 0.00015, `Lift-released, expired-open, and unplucked strings must excite sympathetically on body hit`);
    assert(res.liftLateD4 < res.liftEarlyD4 * 0.05 && res.expOpenLateA3 < res.expOpenEarlyA3 * 0.05 && res.unpluckedLateD2 < res.unpluckedEarlyD2 * 0.05, `Sympathetic excitation on lift/expired/unplucked strings must decay cleanly after 1.25s window (lift=${res.liftLateD4}/${res.liftEarlyD4}, expA3=${res.expOpenLateA3}/${res.expOpenEarlyA3}, unpluckedD2=${res.unpluckedLateD2}/${res.unpluckedEarlyD2})`);
    assert(Math.abs(res.liftEarlyD4 - res.expRefEarlyD4) / Math.max(1e-9, res.expRefEarlyD4) < 0.08, `Lift-released string must match idle 0.72 scaling of expired open string (lift=${res.liftEarlyD4} vs ref=${res.expRefEarlyD4})`);
    assert(Math.abs(res.unpluckedEarlyD2 - res.expRefEarlyD2) / Math.max(1e-9, res.expRefEarlyD2) < 0.08, `Initially unplucked open string must match idle 0.72 scaling of expired open string (unplucked=${res.unpluckedEarlyD2} vs ref=${res.expRefEarlyD2})`);
    assert.strictEqual(res.liftWorkerMaxDiff, 0, `Lift/unplucked idle-string coupling sync vs Worker must be bit-identical (maxAbsDiff=${res.liftWorkerMaxDiff})`);

    console.log(`  [14] Issue #75 P1 tapForce(100,76,24,1,0): tapAH onset=${res.tapAhOnsetRms.map(v => v.toFixed(5)).join(' > ')} bellSpread=${res.tapAhBellSpreadDb}dB f0Spread=${res.tapAhF0SpreadDb}dB | tapH onset=${res.tapHOnsetRms.map(v => v.toFixed(5)).join(' > ')} bellSpread=${res.tapHBellSpreadDb}dB f0Spread=${res.tapHF0SpreadDb}dB`);
    for (const [label, arr] of [['tapAH', res.tapAhOnsetRms], ['tapH', res.tapHOnsetRms]]) {
      const jump1To0Db = 20 * Math.log10(arr[4] / Math.max(1e-9, arr[3]));
      assert(arr[0] > arr[1] && arr[1] > arr[2] && arr[2] > arr[3] && jump1To0Db <= 0.15, `${label} onset RMS must decrease monotonically 100>76>24>1->0 without upward jump (got ${arr.map(v => v.toFixed(5)).join(', ')}, 1->0=${jump1To0Db.toFixed(2)} dB)`);
    }
    assert(res.tapAhBellSpreadDb <= 1.2, `tapAH late bell sustain must stay within +-1.2 dB across tapForce=100..0 (bell=${res.tapAhBellSpreadDb} dB)`);
    assert(res.tapHBellSpreadDb <= 1.2, `tapH late bell sustain must stay within +-1.2 dB across tapForce=100..0 (bell=${res.tapHBellSpreadDb} dB)`);

    console.log(`  [15] Issue #75 P2-1 tremolo: noNail(takes=${res.tremNoNail.uniqueIds.length} corr=${res.tremNoNail.maxAdjCorr} dtErr=${res.tremNoNail.maxTimingErr}) nail65(takes=${res.tremWithNail.uniqueIds.length} corr=${res.tremWithNail.maxAdjCorr}) tremMark(takes=${res.tremMarkUniqueIds.length} fingers=${res.tremMarkFingers.join(',')}) | nail65 centroids(p<i<m<a)=${res.rhNail65Centroids.join(' < ')} Hz | crest cold=${res.coldCrest} vs warm=${res.warmCrest}`);
    assert(res.tremNoNail.uniqueIds.length >= 3, `Rapid 16th repeat (human=0, no nail) must rotate >=3 takes (got ${res.tremNoNail.uniqueIds})`);
    assert(res.tremWithNail.uniqueIds.length >= 3, `Rapid 16th repeat (human=0, nail=65) must rotate >=3 takes (got ${res.tremWithNail.uniqueIds})`);
    assert(res.tremMarkUniqueIds.length >= 3, `fx.tremolo=3 must rotate >=3 takes (got ${res.tremMarkUniqueIds})`);
    assert.deepEqual(res.tremMarkFingers, [3, 2, 1, 3, 2, 1], `fx.tremolo must cycle a-m-i fingers [3,2,1] (got ${res.tremMarkFingers})`);
    assert(res.tremNoNail.maxTimingErr < 1e-9 && res.tremWithNail.maxTimingErr < 1e-9, 'human=0 must keep exact 0 ms rhythm timing');
    assert(res.tremNoNail.maxAdjCorr < 0.985 && res.tremWithNail.maxAdjCorr < 0.985, `Consecutive rapid tremolos must not be identical waveforms (corr=${res.tremNoNail.maxAdjCorr}/${res.tremWithNail.maxAdjCorr})`);
    for (let k = 1; k < res.rhNail65Centroids.length; k++) {
      assert(res.rhNail65Centroids[k] > res.rhNail65Centroids[k - 1], `Expected distinct monotonic centroids p<i<m<a even with nail=65 (got ${res.rhNail65Centroids.join(', ')})`);
    }
    assert(res.warmCrest < res.coldCrest, `Vibrating-string re-pluck (vibCarry) must soften 0-10ms peak-to-body crest vs cold pluck (warm=${res.warmCrest} vs cold=${res.coldCrest})`);

    console.log(`  [16] Issue #75 P2-2 hits(human=0): PM(dtErr=${res.pmRepStats.maxTimingErr} minDiff=${res.pmRepStats.minAdjDiffRms} maxCorr=${res.pmRepStats.maxAdjCorr} p4Diff=${res.pmRepStats.period4Diff} p4Corr=${res.pmRepStats.period4Corr} overlays=${res.pmRepStats.overlayUniqueCount} plate0=${res.pmRepStats.firstPlateCarry}->${res.pmRepStats.laterPlateCarry}) | Body(dtErr=${res.bodyRepStats.maxTimingErr} minDiff=${res.bodyRepStats.minAdjDiffRms} maxCorr=${res.bodyRepStats.maxAdjCorr} p4Diff=${res.bodyRepStats.period4Diff} plate0=${res.bodyRepStats.firstPlateCarry}->${res.bodyRepStats.laterPlateCarry})`);
    for (const [label, st] of [['PM', res.pmRepStats], ['Body', res.bodyRepStats]]) {
      assert(st.maxTimingErr < 1e-9, `${label} hits at human=0 must keep exact 0 ms timing (err=${st.maxTimingErr})`);
      assert(st.minAdjDiffRms > 0.0005, `${label} consecutive hits must have non-zero pairwise waveform difference (minDiff=${st.minAdjDiffRms})`);
      assert(st.maxAdjCorr < 0.992, `${label} consecutive hits must not sound identical (maxAdjCorr=${st.maxAdjCorr})`);
      assert(st.period4Diff > 0.0005 && st.period4Corr < 0.992, `${label} must break 4-hit periodicity (p4Diff=${st.period4Diff}, p4Corr=${st.period4Corr})`);
      assert.strictEqual(st.firstPlateCarry, 0, `${label} isolated/first hit must have plateCarry=0`);
      assert(st.laterPlateCarry > 0.1, `${label} consecutive rapid hits must build plateCarry (got ${st.laterPlateCarry})`);
    }
    assert(res.pmRepStats.overlayUniqueCount >= 6, `8 consecutive PM hits must step across >=6 distinct contact overlays (got ${res.pmRepStats.overlayUniqueCount})`);
    assert(res.hitToneMono.trans[0] < res.hitToneMono.trans[1] && res.hitToneMono.trans[1] < res.hitToneMono.trans[2], `hitTone.transient monotonicity broken: ${res.hitToneMono.trans}`);
    assert(res.hitToneMono.low[0] < res.hitToneMono.low[1] && res.hitToneMono.low[1] < res.hitToneMono.low[2], `hitTone.low monotonicity broken: ${res.hitToneMono.low}`);
    assert(res.hitToneMono.decay[0] < res.hitToneMono.decay[1] && res.hitToneMono.decay[1] < res.hitToneMono.decay[2], `hitTone.decay monotonicity broken: ${res.hitToneMono.decay}`);

    const rIr = res.roomIrStats;
    console.log(`  [17] Issue #79 CC0 room IR: label="${rIr?.label}" frames=${rIr?.length}x${rIr?.channels} L2=(${rIr?.l2L},${rIr?.l2R} mean=${rIr?.meanL2}) rLR=${rIr?.rLR} endAbs=${rIr?.tailEndAbs}`);
    assert.ok(rIr && rIr.label.includes('CC0 1.0') && !/openair/i.test(rIr.label), `bank.room_wood228[5] must carry CC0 1.0 without OpenAIR (got ${rIr?.label})`);
    assert.equal(rIr.channels, 2, 'wood228RoomBuffer must be stereo');
    assert.equal(rIr.length, 45600, `wood228RoomBuffer must decode to 45600 frames (got ${rIr.length})`);
    assert(Math.abs(rIr.meanL2 - 1.0) <= 0.01, `wood228RoomBuffer mean L2 must be 1.00 +- 0.01 (got ${rIr.meanL2})`);
    assert(rIr.l2L >= 0.85 && rIr.l2L <= 1.15 && rIr.l2R >= 0.85 && rIr.l2R <= 1.15, `wood228RoomBuffer per-channel L2 out of 0.85..1.15 (L=${rIr.l2L}, R=${rIr.l2R})`);
    assert(rIr.rLR >= 0.76 && rIr.rLR <= 0.86, `wood228RoomBuffer stereo rLR must be in [0.76, 0.86] (got ${rIr.rLR})`);
    assert.equal(rIr.tailEndAbs, 0, `wood228RoomBuffer must fade cleanly to 0 at end (got ${rIr.tailEndAbs})`);

    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
    await page.close();
  } finally {
    await browser.close();
  }
  console.log('\nALL WOOD228 ACOUSTIC REALISM TESTS PASSED!');
})().catch(err => {
  console.error('WOOD228 REALISM TEST FAILED:', err);
  process.exit(1);
});
