#!/usr/bin/env node
'use strict';

/**
 * Wood228 Quarantine-Bypass & Spectral Pitch Accuracy Regression Suite.
 *
 * Verifies via real 48 kHz OfflineAudioContext rendering that:
 *  1. ZERO WOOD228_QUARANTINED sample IDs are selected or decoded (including
 *     inside slideRecording() landing targets and renderLink() a.old) across
 *     ALL pitched guitar techniques: L.H. tap, Linked & Unlinked H/P, Bends
 *     & Bend-Release, Slides (legato, shift, entry, exit, bend+slide), AM
 *     (pick/down/muted), 2-/3-finger Rasgueado, R.H.T. + Slide, pitched
 *     fullStop slap, and Palm Mute — across Standard, Drop C#, Drop D, and
 *     DADGAD tunings and varied velocities.
 *  2. Fundamental pitch of every audited path measures within ±10 cents of
 *     equal-tempered target Hz.
 *  3. L.H. tap retains its softer legato attack (lower HF pick transient and
 *     balanced loudness vs plain right-hand pluck).
 *  4. Tapped harmonics (tapH / tapAH) and NH / AH harmonics stay intact on
 *     real `rh_*` takes and accurate in pitch.
 */

const assert = require('node:assert/strict');
const { launchBrowser, standaloneUrl } = require('./_browser.cjs');

(async () => {
  const browser = await launchBrowser();
  const pageErrors = [];
  try {
    const page = await browser.newPage({ offline: true, locale: 'zh-CN', viewport: { width: 1280, height: 800 } });
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(standaloneUrl(), { waitUntil: 'load', timeout: 120000 });

    const report = await page.evaluate(async () => {
      context();
      const origDecode = decode;
      let decodedIds = [];
      decode = function (id) {
        if (typeof id === 'string') decodedIds.push(id);
        return origDecode.apply(this, arguments);
      };

      const DROP_CS = [64, 59, 54, 49, 44, 37];
      const DROP_D = [64, 59, 55, 50, 45, 38];
      const DADGAD = [62, 57, 55, 50, 45, 38];
      const cents = (hz, tgt) => +(1200 * Math.log2(hz / tgt)).toFixed(1);
      const midiHz = (m) => +(440 * 2 ** ((m - 69) / 12)).toFixed(2);

      function mkProj(tuning = std, bpm = 120) {
        const p = blank();
        p.bpm = p.base = bpm;
        p.room = 0;
        p.human = 0;
        p.resonate = false;
        p.withBody = false;
        p.firstString = 'wood228';
        p.tuning = [...tuning];
        p.bars = [bar(4, 4)];
        return p;
      }

      async function renderMono(p, customEvs = null) {
        decodedIds = [];
        const clock = timing(p);
        const evs = customEvs || performanceNotes(p, clock);
        const sr = 48000;
        const maxEnd = Math.max(clock.time, ...evs.map((e) => e.end || 0));
        const ctx = new OfflineAudioContext(2, Math.ceil((maxEnd + 0.5) * sr), sr);
        const b = bus(ctx, p);
        const bufs = await Promise.all(evs.map(eventAudio));
        evs.forEach((e, i) => voice(ctx, b, e, bufs[i], 0.02));
        const rendered = await ctx.startRendering();
        const L = rendered.getChannelData(0), R = rendered.getChannelData(1);
        const mono = new Float32Array(L.length);
        for (let i = 0; i < L.length; i++) mono[i] = 0.5 * (L[i] + R[i]);
        const pitched = evs.filter((e) => e.s < 6 && !e.fx.model && !e.fx.dead && e.fx.pitch == null);
        const qEventIds = pitched.filter((e) => typeof e.id === 'string' && WOOD228_QUARANTINED.has(e.id)).map((e) => e.id);
        const qLeftOld = pitched.filter((e) => e.fx.leftVoice && WOOD228_QUARANTINED.has(e.fx.leftVoice.old)).map((e) => e.fx.leftVoice.old);
        const qDecoded = decodedIds.filter((id) => WOOD228_QUARANTINED.has(id));
        return { mono, sr, evs, pitched, decoded: [...new Set(decodedIds)], qEventIds, qLeftOld, qDecoded };
      }

      function detectHz(mono, sr, t0, dur, targetHz) {
        const i0 = Math.max(0, Math.floor((t0 + 0.02) * sr));
        const len = Math.min(mono.length - i0, Math.floor(dur * sr));
        const win = new Float64Array(len);
        let energy = 0;
        for (let i = 0; i < len; i++) {
          const v = mono[i0 + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1)));
          win[i] = v;
          energy += v * v;
        }
        if (!(energy > 1e-7)) return { hz: 0, energy };
        const mag2 = (freq) => {
          const w = (2 * Math.PI * freq) / sr, cw = Math.cos(w), sw = Math.sin(w), c = 2 * cw;
          let s0 = 0, s1 = 0, s2 = 0;
          for (let i = 0; i < len; i++) { s0 = win[i] + c * s1 - s2; s2 = s1; s1 = s0; }
          const re = s1 - s2 * cw, im = s2 * sw;
          return re * re + im * im;
        };
        const lo = targetHz * 0.84, hi = targetHz * 1.16;
        const step = Math.max(0.25, targetHz * 0.003);
        let bestHz = targetHz, bestScore = -1;
        for (let f = lo; f <= hi; f += step) {
          const p1 = mag2(f);
          const p2 = f * 2 < sr * 0.45 ? mag2(f * 2) : 0;
          const p3 = f * 3 < sr * 0.45 ? mag2(f * 3) : 0;
          const sc = p1 + 0.5 * Math.sqrt(p1 * p2) + 0.25 * Math.sqrt(p1 * p3);
          if (sc > bestScore) { bestScore = sc; bestHz = f; }
        }
        let fineHz = bestHz, fineSc = -1;
        for (let f = Math.max(lo, bestHz - 2); f <= Math.min(hi, bestHz + 2); f += 0.05) {
          const p1 = mag2(f), p2 = f * 2 < sr * 0.45 ? mag2(f * 2) : 0;
          const sc = p1 + 0.5 * Math.sqrt(p1 * p2);
          if (sc > fineSc) { fineSc = sc; fineHz = f; }
        }
        return { hz: +fineHz.toFixed(2), energy: +energy.toFixed(6) };
      }

      function envStats(mono, sr, t0) {
        const i0 = Math.floor((t0 + 0.02) * sr);
        const rms = (a, b) => {
          const s0 = i0 + Math.floor(a * sr), s1 = Math.min(mono.length, i0 + Math.floor(b * sr));
          let sum = 0;
          for (let i = s0; i < s1; i++) sum += mono[i] * mono[i];
          return +Math.sqrt(sum / Math.max(1, s1 - s0)).toFixed(5);
        };
        const hfRms = (a, b, cutHz) => {
          const s0 = i0 + Math.floor(a * sr), s1 = Math.min(mono.length, i0 + Math.floor(b * sr));
          const alpha = Math.exp((-2 * Math.PI * cutHz) / sr);
          let y = 0, prev = 0, sum = 0;
          for (let i = s0; i < s1; i++) {
            y = alpha * (y + mono[i] - prev);
            prev = mono[i];
            sum += y * y;
          }
          return +Math.sqrt(sum / Math.max(1, s1 - s0)).toFixed(5);
        };
        const bodyRms = rms(0.05, 0.28);
        const hfAtk2k = hfRms(0, 0.015, 2000);
        return { bodyRms, hfAtk2k, hfToBody: +(hfAtk2k / Math.max(1e-6, bodyRms)).toFixed(3) };
      }

      // ====================================================================
      // 1. Exhaustive Quarantine-Free Event Audit across ALL 6 strings,
      //    ALL quarantined fret clusters, ALL techniques & velocities
      // ====================================================================
      const qFrets = { 0: [11, 14, 16], 1: [9, 10, 12, 13, 15, 20], 2: [0, 15, 19], 3: [4, 15, 16], 4: [0, 10, 15], 5: [2, 3, 5, 12, 14, 15] };
      const auditViolations = [];
      for (const [tName, tun] of [['std', std], ['dropCS', DROP_CS], ['dropD', DROP_D], ['dadgad', DADGAD]]) {
        for (const vel of [42, 82, 108]) {
          for (let s = 0; s < 6; s++) {
            for (const fret of qFrets[s]) {
              const specs = [
                ['lh', (c) => { c.f[s] = fret; c.fx = { [s]: { len: 480, link: 'tap', legato: true } }; }],
                ['unlinked_h', (c) => { c.f[s] = fret; c.fx = { [s]: { len: 480, link: 'hammer', legato: true } }; }],
                ['unlinked_p', (c) => { c.f[s] = fret; c.fx = { [s]: { len: 480, link: 'pull', legato: true } }; }],
                ['bend', (c) => { c.f[s] = fret; c.fx = { [s]: { len: 480, bend: [[0, 0], [0.5, 200], [1, 0]] } }; }],
                ['am_pick', (c) => { c.am = true; c.f[s] = fret; c.fx = { [s]: { len: 480 } }; }],
                ['am_down', (c) => { c.mode = 'down'; c.am = true; c.f[s] = fret; c.fx = { [s]: { len: 480 } }; }],
                ['am_mute', (c) => { c.mode = 'mute'; c.am = true; c.f[s] = fret; c.fx = { [s]: { len: 480 } }; }],
                ['fan3', (c) => { c.mode = 'down'; c.roll = 3; c.f[s] = fret; c.f[(s + 1) % 6] = 0; c.fx = { [s]: { len: 960 }, [(s + 1) % 6]: { len: 960 } }; }],
                ['slap_pitched', (c) => { c.slap = true; c.f[s] = fret; c.fx = { [s]: { len: 480 } }; }],
                ['rht_slide', (c) => { c.rightTap = true; c.f[s] = fret; c.fx = { [s]: { len: 480, slide: fret > 2 ? -2 : 2, exit: true } }; }],
                ['bend_slide', (c) => { c.f[s] = fret; c.fx = { [s]: { len: 480, slide: fret > 2 ? -2 : 2, slideLegato: false, bend: [[0, 0], [1, 100]] } }; }],
                ['palm_mute', (c) => { c.mode = 'mute'; c.f[s] = fret; c.fx = { [s]: { len: 480 } }; }],
                ['entry', (c) => { c.f[s] = fret; c.fx = { [s]: { len: 480, entry: fret > 1 ? -2 : 2 } }; }],
              ];
              for (const [tech, mut] of specs) {
                const p = mkProj(tun);
                const c = column('pick', vel);
                mut(c);
                p.bars[0].cols[480] = c;
                const evs = performanceNotes(p, timing(p));
                for (const e of evs) {
                  if (e.s < 6 && !e.fx.model && !e.fx.dead && e.fx.pitch == null) {
                    if (typeof e.id === 'string' && WOOD228_QUARANTINED.has(e.id)) {
                      auditViolations.push({ tName, vel, s, fret, tech, id: e.id });
                    }
                    if (e.path && !e.fx.wood228Slide) {
                      auditViolations.push({ tName, vel, s, fret, tech, missingWoodSlide: true, id: e.id });
                    }
                  }
                }
              }
            }
          }
        }
      }

      const checks = [];
      const rec = (name, r, targetHz, meas, extra = {}) => {
        checks.push({
          name, targetHz, hz: meas.hz, errCents: meas.hz ? cents(meas.hz, targetHz) : 9999,
          qEventIds: r.qEventIds, qLeftOld: r.qLeftOld, qDecoded: r.qDecoded,
          ids: r.pitched.map((e) => e.id), ...extra,
        });
      };

      // ====================================================================
      // 2. Drop C# S6 L.H. tap fret 3 (82.41 Hz) & fret 5 (92.50 Hz) +
      //    soft attack feel vs plain pluck + S4/S2 open L.H. + Drop D/DADGAD
      // ====================================================================
      const pLH6 = mkProj(DROP_CS);
      pLH6.bars[0].cols[0] = { ...column('pick', 84), f: [null,null,null,null,null,3], fx: { 5: { len: 960, link: 'tap', legato: true } } };
      pLH6.bars[0].cols[1920] = { ...column('pick', 84), f: [null,null,null,null,null,5], fx: { 5: { len: 960, link: 'tap', legato: true } } };
      const rLH6 = await renderMono(pLH6);
      rec('lh_dropCS_s6_f3', rLH6, 82.41, detectHz(rLH6.mono, rLH6.sr, 0.08, 0.35, 82.41));
      rec('lh_dropCS_s6_f5', rLH6, 92.50, detectHz(rLH6.mono, rLH6.sr, 1.08, 0.35, 92.50));

      const pPl6 = mkProj(DROP_CS);
      pPl6.bars[0].cols[0] = { ...column('pick', 84), f: [null,null,null,null,null,3], fx: { 5: { len: 960 } } };
      pPl6.bars[0].cols[1920] = { ...column('pick', 84), f: [null,null,null,null,null,5], fx: { 5: { len: 960 } } };
      const rPl6 = await renderMono(pPl6);
      const lhFeel = {
        f3_lh: envStats(rLH6.mono, rLH6.sr, 0),
        f3_plain: envStats(rPl6.mono, rPl6.sr, 0),
        f5_lh: envStats(rLH6.mono, rLH6.sr, 1),
        f5_plain: envStats(rPl6.mono, rPl6.sr, 1),
      };

      const pLHOpen = mkProj(std);
      pLHOpen.bars[0].cols[0] = { ...column('pick', 84), f: [null,null,null,null,0,null], fx: { 4: { len: 960, link: 'tap', legato: true } } };
      pLHOpen.bars[0].cols[1920] = { ...column('pick', 84), f: [null,null,0,null,null,null], fx: { 2: { len: 960, link: 'tap', legato: true } } };
      const rLHOpen = await renderMono(pLHOpen);
      rec('lh_std_s5_open', rLHOpen, 110.00, detectHz(rLHOpen.mono, rLHOpen.sr, 0.08, 0.35, 110.00));
      rec('lh_std_s3_open', rLHOpen, 196.00, detectHz(rLHOpen.mono, rLHOpen.sr, 1.08, 0.35, 196.00));

      const pLHDadgad = mkProj(DADGAD);
      pLHDadgad.bars[0].cols[0] = { ...column('pick', 80), f: [null,null,null,null,null,5], fx: { 5: { len: 960, link: 'tap', legato: true } } };
      pLHDadgad.bars[0].cols[1920] = { ...column('pick', 80), f: [11,null,null,null,null,null], fx: { 0: { len: 960, link: 'tap', legato: true } } };
      const rLHDadgad = await renderMono(pLHDadgad);
      rec('lh_dadgad_s6_f5', rLHDadgad, midiHz(43), detectHz(rLHDadgad.mono, rLHDadgad.sr, 0.08, 0.35, midiHz(43)));
      rec('lh_dadgad_s1_f11', rLHDadgad, midiHz(73), detectHz(rLHDadgad.mono, rLHDadgad.sr, 1.08, 0.35, midiHz(73)));

      // ====================================================================
      // 3. AM 同击 / AM 下扫 on quarantined strings & frets
      // ====================================================================
      const pAM = mkProj(std);
      pAM.bars[0].cols[0] = { ...column('pick', 84), am: true, f: [null,null,0,null,null,null], fx: { 2: { len: 960 } } };
      pAM.bars[0].cols[960] = { ...column('down', 84), am: true, f: [null,9,null,null,null,null], fx: { 1: { len: 960 } } };
      pAM.bars[0].cols[1920] = { ...column('down', 84), am: true, f: [14,null,null,null,null,null], fx: { 0: { len: 960 } } };
      const rAM = await renderMono(pAM);
      rec('am_pick_s3_open', rAM, 196.00, detectHz(rAM.mono, rAM.sr, 0.08, 0.35, 196.00));
      rec('am_down_s2_f9', rAM, 415.30, detectHz(rAM.mono, rAM.sr, 0.58, 0.35, 415.30));
      rec('am_down_s1_f14', rAM, 739.99, detectHz(rAM.mono, rAM.sr, 1.08, 0.35, 739.99));

      const pAM6 = mkProj(DROP_CS);
      pAM6.bars[0].cols[0] = { ...column('pick', 86), am: true, f: [null,null,null,null,null,3], fx: { 5: { len: 960 } } };
      pAM6.bars[0].cols[1920] = { ...column('down', 86), am: true, f: [null,null,null,null,null,5], fx: { 5: { len: 960 } } };
      const rAM6 = await renderMono(pAM6);
      rec('am_dropCS_s6_f3', rAM6, 82.41, detectHz(rAM6.mono, rAM6.sr, 0.08, 0.35, 82.41));
      rec('am_dropCS_s6_f5', rAM6, 92.50, detectHz(rAM6.mono, rAM6.sr, 1.08, 0.35, 92.50));

      // ====================================================================
      // 4. 2-finger & 3-finger Rasgueado (Em 022000 3rd open string = 196 Hz,
      //    plus S5 open = 110 Hz and S1 fret 11 = 622.25 Hz)
      // ====================================================================
      for (const fingers of [2, 3]) {
        const pEm = mkProj(std);
        pEm.bars[0].cols[480] = {
          ...column('down', 86), roll: fingers,
          f: [0, 0, 0, 2, 2, 0],
          fx: { 0:{len:1440}, 1:{len:1440}, 2:{len:1440}, 3:{len:1440}, 4:{len:1440}, 5:{len:1440} },
        };
        const allEvs = performanceNotes(pEm, timing(pEm));
        const rFull = await renderMono(pEm, allEvs);
        const rS3 = await renderMono(pEm, allEvs.filter((e) => e.s === 2));
        rec(`ras${fingers}_em_s3_open`, rFull, 196.00, detectHz(rS3.mono, rS3.sr, 0.32, 0.40, 196.00));
      }
      const pRasAE = mkProj(std);
      pRasAE.bars[0].cols[480] = { ...column('down', 86), roll: 3, f: [11,null,null,null,0,null], fx: { 0:{len:1440}, 4:{len:1440} } };
      const evsAE = performanceNotes(pRasAE, timing(pRasAE));
      const rRasS5 = await renderMono(pRasAE, evsAE.filter((e) => e.s === 4));
      const rRasS1 = await renderMono(pRasAE, evsAE.filter((e) => e.s === 0));
      rec('ras3_s5_open', rRasS5, 110.00, detectHz(rRasS5.mono, rRasS5.sr, 0.32, 0.40, 110.00));
      rec('ras3_s1_f11', rRasS1, 622.25, detectHz(rRasS1.mono, rRasS1.sr, 0.32, 0.40, 622.25));

      // ====================================================================
      // 5. Bend & Bend-Release on quarantined frets
      // ====================================================================
      const pBend6 = mkProj(DROP_CS);
      pBend6.bars[0].cols[0] = { ...column('pick', 84), f: [null,null,null,null,null,3], fx: { 5: { len: 3840, bend: [[0,0],[0.20,0],[0.35,200],[0.60,200],[0.75,0],[1,0]] } } };
      const rBend6 = await renderMono(pBend6);
      rec('bend_dropCS_s6_f3_base', rBend6, 82.41, detectHz(rBend6.mono, rBend6.sr, 0.06, 0.25, 82.41));
      rec('bend_dropCS_s6_f3_peak', rBend6, 92.50, detectHz(rBend6.mono, rBend6.sr, 0.78, 0.35, 92.50));
      rec('bend_dropCS_s6_f3_release', rBend6, 82.41, detectHz(rBend6.mono, rBend6.sr, 1.56, 0.35, 82.41));

      const pBend1 = mkProj(std);
      pBend1.bars[0].cols[0] = { ...column('pick', 84), f: [null,12,null,null,null,null], fx: { 1: { len: 3840, bend: [[0,0],[0.20,0],[0.35,200],[0.60,200],[0.75,0],[1,0]] } } };
      const rBend1 = await renderMono(pBend1);
      rec('bend_std_s2_f12_base', rBend1, 493.88, detectHz(rBend1.mono, rBend1.sr, 0.06, 0.25, 493.88));
      rec('bend_std_s2_f12_peak', rBend1, 554.37, detectHz(rBend1.mono, rBend1.sr, 0.78, 0.35, 554.37));
      rec('bend_std_s2_f12_release', rBend1, 493.88, detectHz(rBend1.mono, rBend1.sr, 1.56, 0.35, 493.88));

      // ====================================================================
      // 6. Linked H/P, L.H.->H chain, & Unlinked H/P (after lift / harmonic)
      // ====================================================================
      const pHP = mkProj(DROP_CS);
      pHP.bars[0].cols[0] = { ...column('pick', 84), f: [null,null,null,null,null,0], fx: { 5: { len: 960 } } };
      pHP.bars[0].cols[960] = { ...column('pick', 84), f: [null,null,null,null,null,3], fx: { 5: { len: 960, link: 'hammer', legato: true } } };
      pHP.bars[0].cols[1920] = { ...column('pick', 84), f: [null,null,null,null,null,5], fx: { 5: { len: 960, link: 'hammer', legato: true } } };
      pHP.bars[0].cols[2880] = { ...column('pick', 84), f: [null,null,null,null,null,3], fx: { 5: { len: 960, link: 'pull', legato: true } } };
      const rHP = await renderMono(pHP);
      rec('linked_hp_s6_H3', rHP, 82.41, detectHz(rHP.mono, rHP.sr, 0.58, 0.35, 82.41));
      rec('linked_hp_s6_H5', rHP, 92.50, detectHz(rHP.mono, rHP.sr, 1.08, 0.35, 92.50));
      rec('linked_hp_s6_P3', rHP, 82.41, detectHz(rHP.mono, rHP.sr, 1.58, 0.35, 82.41));

      const pLHH = mkProj(DROP_CS);
      pLHH.bars[0].cols[0] = { ...column('pick', 84), f: [null,null,null,null,null,3], fx: { 5: { len: 960, link: 'tap', legato: true } } };
      pLHH.bars[0].cols[960] = { ...column('pick', 84), f: [null,null,null,null,null,5], fx: { 5: { len: 1440, link: 'hammer', legato: true } } };
      const rLHH = await renderMono(pLHH);
      rec('lh_to_hammer_s6_H5', rLHH, 92.50, detectHz(rLHH.mono, rLHH.sr, 0.58, 0.35, 92.50));

      const pUnlLift = mkProj(DROP_CS);
      pUnlLift.bars[0].cols[0] = { ...column('pick', 84), f: [null,null,null,null,null,3], fx: { 5: { len: 480, hold: 'lift' } } };
      pUnlLift.bars[0].cols[960] = { ...column('pick', 84), f: [null,null,null,null,null,5], fx: { 5: { len: 1440, link: 'hammer', legato: true } } };
      const rUnlLift = await renderMono(pUnlLift);
      rec('unlinked_h_after_lift_s6_f5', rUnlLift, 92.50, detectHz(rUnlLift.mono, rUnlLift.sr, 0.58, 0.35, 92.50), { leftVoice: !!rUnlLift.pitched[1]?.fx.leftVoice });

      const pUnlHarm = mkProj(std);
      pUnlHarm.bars[0].cols[0] = { ...column('pick', 84), f: [null,null,null,12,null,null], fx: { 3: { len: 960, harmonicType: 1, pitch: 62 } } };
      pUnlHarm.bars[0].cols[960] = { ...column('pick', 84), f: [null,null,null,4,null,null], fx: { 3: { len: 1440, link: 'pull', legato: true } } };
      const rUnlHarm = await renderMono(pUnlHarm);
      rec('unlinked_p_after_harm_s4_f4', rUnlHarm, 185.00, detectHz(rUnlHarm.mono, rUnlHarm.sr, 0.58, 0.35, 185.00), { leftVoice: !!rUnlHarm.pitched[0]?.fx.leftVoice });

      // ====================================================================
      // 7. R.H.T. + Slide, Legato Slide onto quarantined frets, Slide-in
      // ====================================================================
      const pRHTSl = mkProj(DROP_CS);
      pRHTSl.bars[0].cols[0] = { ...column('pick', 90), rightTap: true, f: [null,null,null,null,null,12], fx: { 5: { len: 960, slide: -7, exit: true } } };
      const rRHTSl = await renderMono(pRHTSl);
      rec('rht_slide_dropCS_s6_f12', rRHTSl, 138.59, detectHz(rRHTSl.mono, rRHTSl.sr, 0.04, 0.25, 138.59));

      const pSl6 = mkProj(DROP_CS);
      pSl6.bars[0].cols[0] = { ...column('pick', 84), f: [null,null,null,null,null,3], fx: { 5: { len: 960, slide: 2, slideLegato: true } } };
      pSl6.bars[0].cols[960] = { ...column('pick', 84), f: [null,null,null,null,null,5], fx: { 5: { len: 1920, glideIn: true } } };
      const rSl6 = await renderMono(pSl6);
      rec('slide_dropCS_s6_3_to_5_pre', rSl6, 82.41, detectHz(rSl6.mono, rSl6.sr, 0.06, 0.24, 82.41));
      rec('slide_dropCS_s6_3_to_5_land', rSl6, 92.50, detectHz(rSl6.mono, rSl6.sr, 0.62, 0.45, 92.50));

      const pSl3 = mkProj(std);
      pSl3.bars[0].cols[0] = { ...column('pick', 84), f: [null,null,null,2,null,null], fx: { 3: { len: 960, slide: 2, slideLegato: true } } };
      pSl3.bars[0].cols[960] = { ...column('pick', 84), f: [null,null,null,4,null,null], fx: { 3: { len: 1920, glideIn: true } } };
      const rSl3 = await renderMono(pSl3);
      rec('slide_std_s4_2_to_4_land', rSl3, 185.00, detectHz(rSl3.mono, rSl3.sr, 0.62, 0.45, 185.00));

      const pSl2 = mkProj(std);
      pSl2.bars[0].cols[0] = { ...column('pick', 84), f: [null,null,2,null,null,null], fx: { 2: { len: 960, slide: -2, slideLegato: true } } };
      pSl2.bars[0].cols[960] = { ...column('pick', 84), f: [null,null,0,null,null,null], fx: { 2: { len: 1920, glideIn: true } } };
      const rSl2 = await renderMono(pSl2);
      rec('slide_std_s3_2_to_0_land', rSl2, 196.00, detectHz(rSl2.mono, rSl2.sr, 0.62, 0.45, 196.00));

      const pEntry = mkProj(DROP_CS);
      pEntry.bars[0].cols[0] = { ...column('pick', 84), f: [null,null,null,null,null,5], fx: { 5: { len: 1920, entry: -2 } } };
      const rEntry = await renderMono(pEntry);
      rec('entry_slide_dropCS_s6_to_5', rEntry, 92.50, detectHz(rEntry.mono, rEntry.sr, 0.25, 0.45, 92.50));

      // ====================================================================
      // 8. Palm Mute on quarantined frets (Drop C# S6 fret 3 & 5)
      // ====================================================================
      const pPM = mkProj(DROP_CS);
      pPM.bars[0].cols[0] = { ...column('mute', 84), f: [null,null,null,null,null,3], fx: { 5: { len: 960 } } };
      pPM.bars[0].cols[1920] = { ...column('mute', 84), f: [null,null,null,null,null,5], fx: { 5: { len: 960 } } };
      const rPM = await renderMono(pPM);
      rec('pm_dropCS_s6_f3', rPM, 82.41, detectHz(rPM.mono, rPM.sr, 0.03, 0.16, 82.41));
      rec('pm_dropCS_s6_f5', rPM, 92.50, detectHz(rPM.mono, rPM.sr, 1.03, 0.16, 92.50));

      // ====================================================================
      // 9. Tapped Harmonics (tapH & tapAH) and NH/AH Preservation
      // ====================================================================
      const pTapH = mkProj(DROP_CS);
      pTapH.bars[0].cols[0] = {
        ...column('pick', 90), tapH: true,
        f: [12, null, null, null, null, 12],
        fx: { 5: { len: 1920, tapH: true, harmonicType: 1, pitch: 49 }, 0: { len: 1920, tapH: true, harmonicType: 1, pitch: 76 } },
      };
      const rTapH = await renderMono(pTapH);
      const tapHHarms = rTapH.evs.filter((e) => e.fx.wood228Harm === 'tapH');
      const tapHBodies = rTapH.evs.filter((e) => e.fx.wood228TapBody);
      const tapHHz0 = detectHz(rTapH.mono, rTapH.sr, 0.08, 0.40, midiHz(76));

      const pTapAH = mkProj(DROP_D);
      pTapAH.capo = 2;
      pTapAH.bars[0].cols[0] = {
        ...column('pick', 86), tapH: true,
        f: [null, 2, null, null, 0, null],
        fx: { 4: { len: 1440 }, 1: { len: 1440, tapH: true, harmonicType: 2, pitch: 75 } },
      };
      const rTapAH = await renderMono(pTapAH);
      const tapAHHarms = rTapAH.evs.filter((e) => e.fx.wood228Harm === 'tapAH');
      const tapAHHz = detectHz(rTapAH.mono, rTapAH.sr, 0.08, 0.40, midiHz(75));

      const harmPreservation = {
        tapHCount: tapHHarms.length,
        tapHBodyCount: tapHBodies.length,
        tapHIds: tapHHarms.map((e) => e.id),
        tapHHz0: tapHHz0.hz,
        tapHErr0: cents(tapHHz0.hz, midiHz(76)),
        tapHQDecoded: rTapH.qDecoded,
        tapAHCount: tapAHHarms.length,
        tapAHIds: tapAHHarms.map((e) => e.id),
        tapAHHz: tapAHHz.hz,
        tapAHErr: cents(tapAHHz.hz, midiHz(75)),
        tapAHQDecoded: rTapAH.qDecoded,
      };

      // ====================================================================
      // 10. P1-2: End-to-End Profile Quarantine Enforcement in arrangeAll()
      //     (native bass bo_40_2/bf_43_4, exhausted all 0_* steel takes,
      //      alias-target quarantine, and 100% degenerate bank quarantine)
      // ====================================================================
      const pQBass = mkProj(std);
      pQBass.tracks[0].instrument = { id: 'q-bass-test', quarantined: ['bf_43_4', 'bo_40_2'] };
      pQBass.bars[0].cols[0] = { ...column('pick', 76), f: [null, null, null, null, null, 0], fx: { 5: { len: 480 } } };
      pQBass.bars[0].cols[480] = { ...column('pick', 94), f: [null, null, null, null, null, 3], fx: { 5: { len: 480 } } };
      pQBass.bars[0].cols[960] = { ...column('pick', 96), f: [null, null, null, null, null, 3], fx: { 5: { len: 480, link: 'tap', legato: true } } };
      pQBass.bars[0].cols[1440] = { ...column('pick', 72), f: [null, null, null, null, null, 0], fx: { 5: { len: 480, link: 'tap', legato: true } } };
      pQBass.bars[0].cols[1920] = { ...column('pick', 94), f: [null, null, null, null, null, 3], fx: { 5: { len: 480, slide: 2, slideLegato: true } } };
      pQBass.bars[0].cols[2400] = { ...column('pick', 94), f: [null, null, null, null, null, 5], fx: { 5: { len: 480, glideIn: true } } };
      validate(pQBass);
      const resQBass = getSampleResolver(pQBass);
      const evsQBass = arrangeAll(pQBass, timing(pQBass));
      const rQBass = await renderMono(pQBass, evsQBass);
      const qBassViolations = evsQBass.filter((e) => typeof e.id === 'string' && !e.fx?.model && resQBass.isQuarantined(e.id)).map((e) => e.id);
      const qBassDecodedViolations = rQBass.decoded.filter((id) => resQBass.isQuarantined(id));

      // Exhaust ALL 0_* steel takes (0_0_1..0_20_3) -> must widen to adjacent strings without emitting any 0_*!
      const allStr0Ids = [];
      for (let k = 0; k <= 20; k++) for (let l = 1; l <= 3; l++) allStr0Ids.push('0_' + k + '_' + l);
      const pQStr0 = mkProj(std);
      pQStr0.tracks[0].instrument = { id: 'q-str0-all', quarantined: allStr0Ids };
      pQStr0.bars[0].cols[0] = { ...column('pick', 84), f: [0, null, null, null, null, null], fx: { 0: { len: 960 } } };
      pQStr0.bars[0].cols[960] = { ...column('pick', 84), f: [3, null, null, null, null, null], fx: { 0: { len: 960 } } };
      pQStr0.bars[0].cols[1920] = { ...column('pick', 84), f: [5, null, null, null, null, null], fx: { 0: { len: 960, slide: 2, slideLegato: true } } };
      pQStr0.bars[0].cols[2880] = { ...column('pick', 84), f: [7, null, null, null, null, null], fx: { 0: { len: 960, glideIn: true } } };
      validate(pQStr0);
      const resQStr0 = getSampleResolver(pQStr0);
      const evsQStr0 = arrangeAll(pQStr0, timing(pQStr0));
      const rQStr0 = await renderMono(pQStr0, evsQStr0);
      const qStr0Violations = evsQStr0.filter((e) => typeof e.id === 'string' && !e.fx?.model && resQStr0.isQuarantined(e.id)).map((e) => e.id);
      const qStr0DecodedViolations = rQStr0.decoded.filter((id) => resQStr0.isQuarantined(id));
      const qStr0PitchOpen = detectHz(rQStr0.mono, rQStr0.sr, 0.08, 0.30, midiHz(64));

      // Alias underlying target quarantine: 2_0_2 is a non-enumerable alias of 2_1_2; quarantining 2_1_2 must also block 2_0_2
      const pQAlias = mkProj(std);
      pQAlias.tracks[0].instrument = { id: 'q-alias-target', quarantined: ['2_1_2'] };
      validate(pQAlias);
      const resQAlias = getSampleResolver(pQAlias);
      const aliasTargetOf202 = resQAlias.getAliasTarget(bank, '2_0_2');
      const alias202Selectable = resQAlias.isSelectable(bank, '2_0_2');

      // Degenerate 100% quarantined bank: must suppress unplayable voices cleanly with 0 quarantined emissions
      const everyBankKey = [...Object.keys(bank), ...allStr0Ids];
      const pQAll = mkProj(std);
      pQAll.tracks[0].instrument = { id: 'q-all-bank', quarantined: everyBankKey };
      pQAll.bars[0].cols[0] = { ...column('pick', 84), f: [0, null, null, null, null, 0], fx: { 0: { len: 480 }, 5: { len: 480 } } };
      validate(pQAll);
      const resQAll = getSampleResolver(pQAll);
      const evsQAll = arrangeAll(pQAll, timing(pQAll));
      const qAllViolations = evsQAll.filter((e) => typeof e.id === 'string' && !e.fx?.model && resQAll.isQuarantined(e.id)).map((e) => e.id);

      const p12ProfileQuarantine = {
        qBassEventCount: evsQBass.length,
        qBassViolations,
        qBassDecodedViolations,
        qStr0EventCount: evsQStr0.length,
        qStr0Ids: evsQStr0.filter((e) => e.s < 6).map((e) => e.id),
        qStr0Violations,
        qStr0DecodedViolations,
        qStr0OpenHz: qStr0PitchOpen.hz,
        qStr0OpenErrCents: qStr0PitchOpen.hz ? cents(qStr0PitchOpen.hz, midiHz(64)) : 9999,
        aliasTargetOf202,
        alias202Selectable,
        qAllEventCount: evsQAll.length,
        qAllViolations,
      };

      return { auditViolations, checks, lhFeel, harmPreservation, p12ProfileQuarantine };
    });

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.deepEqual(report.auditViolations, [], `Quarantined sample bypasses found: ${JSON.stringify(report.auditViolations.slice(0, 10))}`);
    console.log('[1/4] Exhaustive matrix audit across 4 tunings x 3 velocities x 6 strings x 13 techniques: 0 quarantined IDs');

    console.log('[2/4] 48 kHz OfflineAudioContext spectral pitch checks (tolerance <= +-10 cents):');
    for (const c of report.checks) {
      assert.deepEqual(c.qEventIds, [], `${c.name}: quarantined event IDs ${c.qEventIds}`);
      assert.deepEqual(c.qLeftOld, [], `${c.name}: quarantined leftVoice.old ${c.qLeftOld}`);
      assert.deepEqual(c.qDecoded, [], `${c.name}: quarantined decoded IDs ${c.qDecoded}`);
      assert.ok(Math.abs(c.errCents) <= 10, `${c.name}: pitch ${c.hz} Hz vs target ${c.targetHz} Hz (${c.errCents} cents > +-10c) [ids=${c.ids.join(',')}]`);
      console.log(`  OK ${c.name.padEnd(32)} ${String(c.hz).padStart(7)} Hz (exp ${String(c.targetHz).padStart(6)} Hz, ${(c.errCents >= 0 ? '+' : '') + c.errCents}c) [${c.ids.join(',')}]`);
    }

    // Verify unlinked H/P cases actually tested the non-leftVoice path
    const unlLift = report.checks.find((c) => c.name === 'unlinked_h_after_lift_s6_f5');
    const unlHarm = report.checks.find((c) => c.name === 'unlinked_p_after_harm_s4_f4');
    assert.equal(unlLift.leftVoice, false, 'Expected unlinked_h_after_lift_s6_f5 to bypass leftVoice');
    assert.equal(unlHarm.leftVoice, false, 'Expected unlinked_p_after_harm_s4_f4 to bypass leftVoice');

    // Verify L.H. tap preserves softer legato attack (lower 2 kHz pick transient) & balanced loudness
    console.log('[3/4] L.H. tap soft legato attack & loudness balance vs plain pluck:');
    console.log(' ', JSON.stringify(report.lhFeel));
    const { f3_lh, f3_plain, f5_lh, f5_plain } = report.lhFeel;
    assert.ok(f3_lh.hfAtk2k < f3_plain.hfAtk2k, `Fret 3 L.H. HF attack (${f3_lh.hfAtk2k}) should be softer than plain pluck (${f3_plain.hfAtk2k})`);
    assert.ok(f5_lh.hfAtk2k < f5_plain.hfAtk2k, `Fret 5 L.H. HF attack (${f5_lh.hfAtk2k}) should be softer than plain pluck (${f5_plain.hfAtk2k})`);
    assert.ok(f3_lh.hfToBody < f3_plain.hfToBody, `Fret 3 L.H. HF/body ratio (${f3_lh.hfToBody}) should be softer than plain (${f3_plain.hfToBody})`);
    assert.ok(f3_lh.bodyRms > f3_plain.bodyRms * 0.6 && f3_lh.bodyRms < f3_plain.bodyRms * 1.15, `Fret 3 L.H. loudness (${f3_lh.bodyRms}) out of balanced range vs plain (${f3_plain.bodyRms})`);
    assert.ok(f5_lh.bodyRms > f5_plain.bodyRms * 0.6 && f5_lh.bodyRms < f5_plain.bodyRms * 1.15, `Fret 5 L.H. loudness (${f5_lh.bodyRms}) out of balanced range vs plain (${f5_plain.bodyRms})`);

    // Verify tapH / tapAH preservation
    console.log('[4/4] Tapped harmonics (tapH / tapAH) preservation:');
    console.log(' ', JSON.stringify(report.harmPreservation));
    const hp = report.harmPreservation;
    assert.equal(hp.tapHCount, 2, 'Expected 2 tapH wood228Harm events');
    assert.equal(hp.tapHBodyCount, 2, 'Expected 2 wood228TapBody underlying string events');
    assert.ok(hp.tapHIds.every((id) => id.startsWith('rh_')), `tapH must stay on rh_* takes: ${hp.tapHIds}`);
    assert.deepEqual(hp.tapHQDecoded, [], `tapH decoded quarantined IDs: ${hp.tapHQDecoded}`);
    assert.ok(Math.abs(hp.tapHErr0) <= 10, `tapH E5 pitch err ${hp.tapHErr0}c > +-10c`);
    assert.equal(hp.tapAHCount, 1, 'Expected 1 tapAH wood228Harm event');
    assert.ok(hp.tapAHIds.every((id) => id.startsWith('rh_')), `tapAH must stay on rh_* takes: ${hp.tapAHIds}`);
    assert.deepEqual(hp.tapAHQDecoded, [], `tapAH decoded quarantined IDs: ${hp.tapAHQDecoded}`);
    assert.ok(Math.abs(hp.tapAHErr) <= 10, `tapAH D#5 pitch err ${hp.tapAHErr}c > +-10c`);

    // Verify P1-2 end-to-end profile quarantine enforcement
    console.log('[5/5] P1-2 Profile-level SampleResolver quarantine across arrangeAll():');
    const p12 = report.p12ProfileQuarantine;
    console.log(' ', JSON.stringify(p12));
    assert.ok(p12.qBassEventCount > 0, 'P1-2: bass-quarantined score must still emit events');
    assert.deepEqual(p12.qBassViolations, [], `P1-2: quarantined native bass IDs leaked in arrangeAll(): ${p12.qBassViolations}`);
    assert.deepEqual(p12.qBassDecodedViolations, [], `P1-2: quarantined native bass IDs decoded: ${p12.qBassDecodedViolations}`);
    assert.ok(p12.qStr0EventCount > 0, 'P1-2: all-0_* quarantined score must widen to adjacent strings and emit events');
    assert.deepEqual(p12.qStr0Violations, [], `P1-2: quarantined 0_* IDs leaked in arrangeAll(): ${p12.qStr0Violations}`);
    assert.deepEqual(p12.qStr0DecodedViolations, [], `P1-2: quarantined 0_* IDs decoded: ${p12.qStr0DecodedViolations}`);
    assert.ok(Math.abs(p12.qStr0OpenErrCents) <= 12, `P1-2: adjacent-string fallback pitch err ${p12.qStr0OpenErrCents}c > +-12c`);
    assert.equal(p12.alias202Selectable, false, `P1-2: alias 2_0_2 (target=${p12.aliasTargetOf202}) must not be selectable when target is quarantined`);
    assert.deepEqual(p12.qAllViolations, [], `P1-2: 100% quarantined bank must emit 0 quarantined IDs (got ${p12.qAllViolations})`);

    console.log('ALL tests/wood228-quarantine.cjs CHECKS PASSED!');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.stack || e);
  process.exitCode = 1;
});
