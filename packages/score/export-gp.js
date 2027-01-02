// Native Guitar Pro 7/8 (.gp) Multi-Track Exporter & Downgrade Inspector for Genmu.
// Reuses @coderline/alphatab's official alphaTab.exporter.Gp7Exporter so output
// ZIP/GPIF/BinaryStylesheet structure matches Guitar Pro 7/8 natively and
// round-trips cleanly through alphaTab.importer.ScoreLoader.

;(function () {
  'use strict';

  const STD_TUNING = [64, 59, 55, 50, 45, 40];
  const TONE_DEFAULTS = {
    melody: 55, tone: 62, human: 60, room: 37, rub: 43,
    amLevel: 52, tapForce: 76, buzz: 36, backMute: 50, flow: 72,
    leadAccent: 62, pmLevel: 33, phrase: 68, mutePressure: 46,
    thumbLead: 58, timeFeel: 64
  };

  function uClamp(n, lo, hi) {
    return Math.max(lo, Math.min(hi, n));
  }

  function getAlphaTab() {
    if (typeof alphaTab !== 'undefined' && alphaTab) return alphaTab;
    if (typeof window !== 'undefined' && window.alphaTab) return window.alphaTab;
    if (typeof globalThis !== 'undefined' && globalThis.alphaTab) return globalThis.alphaTab;
    if (typeof require === 'function') {
      try { return require('@coderline/alphatab'); } catch (_) {}
    }
    return null;
  }

  function collectTracks(p) {
    if (Array.isArray(p?.tracks) && p.tracks.length) return p.tracks;
    return [{
      id: 't1',
      name: p?.title || 'Steel Guitar',
      kind: 'guitar',
      tuning: Array.isArray(p?.tuning) && p.tuning.length === 6 ? [...p.tuning] : [...STD_TUNING],
      capo: p?.capo || 0,
      ...(Array.isArray(p?.capos) && p.capos.length === 6 ? { capos: [...p.capos] } : {}),
      volume: 85,
      pan: 0,
      mute: false,
      solo: false,
      withBody: !!p?.withBody,
      pmBass: !!p?.pmBass,
      bars: p?.bars || []
    }];
  }

  function normCaposLocal(val, fallback = 0) {
    if (typeof normalizeCapos === 'function') return normalizeCapos(val, fallback);
    if (Array.isArray(val) && val.length === 6) return val.map(v => uClamp(Math.round(+v || 0), 0, 14));
    if (typeof val === 'number' && Number.isFinite(val)) {
      const c = uClamp(Math.round(val), 0, 14);
      return [c, c, c, c, c, c];
    }
    if (fallback != null && fallback !== val) return normCaposLocal(fallback, 0);
    return [0, 0, 0, 0, 0, 0];
  }

  function isUniformLocal(arr) {
    if (typeof isUniformCapo === 'function') return isUniformCapo(arr);
    return !Array.isArray(arr) || arr.length !== 6 || arr.every(v => v === arr[0]);
  }

  function caposEqualLocal(a, b) {
    if (typeof caposEqual === 'function') return caposEqual(a, b);
    return Array.isArray(a) && Array.isArray(b) && a.length === 6 && b.length === 6 && a.every((v, i) => v === b[i]);
  }

  function baseCaposLocal(tr) {
    if (typeof baseCaposOf === 'function') return baseCaposOf(tr);
    if (Array.isArray(tr?.capos) && tr.capos.length === 6) return normCaposLocal(tr.capos, 0);
    return normCaposLocal(tr?.capo || 0, 0);
  }

  function effCapoAtLocal(tr, barIdx, tick = null) {
    if (typeof effectiveCapoAt === 'function') return effectiveCapoAt(tr, barIdx, tick);
    let cur = baseCaposLocal(tr);
    const bars = tr?.bars || [];
    const hi = Math.min(barIdx, bars.length - 1);
    for (let k = 0; k <= hi; k++) {
      const b = bars[k];
      if (b?.capo != null) cur = normCaposLocal(b.capo, cur);
      if (Array.isArray(b?.capoChanges)) {
        for (const [tx, cs] of b.capoChanges) {
          if (k < barIdx || (tick != null && tx <= tick)) cur = normCaposLocal(cs, cur);
        }
      }
    }
    return cur;
  }

  function fmtCapoLocal(arr, opts = {}) {
    if (typeof formatCapoLabel === 'function') return formatCapoLabel(arr, opts);
    const a = normCaposLocal(arr, 0);
    if (isUniformLocal(a)) {
      if (a[0] === 0) return opts.isMidChange ? (opts.en ? 'Capo Off' : '撤夹') : '';
      return 'Capo ' + a[0];
    }
    return opts.en ? 'Spider Capo' : '蜘蛛夹';
  }

  function uniqueSortedBars(set) {
    return [...set].sort((a, b) => a - b);
  }

  function formatBarPreview(bars, en) {
    if (!bars.length) return '';
    const sample = bars.slice(0, 6).join(en ? ', ' : '、');
    const tail = bars.length > 6 ? (en ? ` (+${bars.length - 6} more)` : ` 等 ${bars.length} 处`) : '';
    return en ? `Bars ${sample}${tail}` : `第 ${sample} 小节${tail}`;
  }

  // --------------------------------------------------------------------------
  // Complex Bend Curve Fitting for alphaTab GpifWriter (<= 4 pts, shared middle)
  // --------------------------------------------------------------------------
  function evalBendPts(pts, t) {
    if (!pts.length) return 0;
    if (t <= pts[0][0]) {
      let val = pts[0][1];
      for (let i = 1; i < pts.length && pts[i][0] <= pts[0][0] + 1e-9; i++) val = pts[i][1];
      return val;
    }
    const last = pts[pts.length - 1];
    if (t >= last[0]) return last[1];
    for (let i = 1; i < pts.length; i++) {
      const x0 = pts[i - 1][0], y0 = pts[i - 1][1];
      const x1 = pts[i][0], y1 = pts[i][1];
      if (t <= x1) {
        if (x1 <= x0 + 1e-9) {
          let val = y1;
          while (i + 1 < pts.length && pts[i + 1][0] <= x1 + 1e-9) val = pts[++i][1];
          return val;
        }
        return y0 + (y1 - y0) * ((t - x0) / (x1 - x0));
      }
    }
    return last[1];
  }

  function buildBendGrid(pts) {
    const ts = new Set();
    for (let i = 0; i <= 60; i++) ts.add(i / 60);
    for (let i = 0; i < pts.length; i++) ts.add(pts[i][0]);
    return [...ts].sort((a, b) => a - b);
  }

  function measureBendErr(pts, gpPts, grid) {
    const norm = gpPts.map(([o, v]) => [o / 60, v * 50]);
    let maxErr = 0;
    let sq = 0;
    for (let i = 0; i < grid.length; i++) {
      const t = grid[i];
      const d = Math.abs(evalBendPts(pts, t) - evalBendPts(norm, t));
      if (d > maxErr) maxErr = d;
      sq += d * d;
    }
    return { maxErr, rmsErr: Math.sqrt(sq / Math.max(1, grid.length)) };
  }

  function fitGpBend(rawBend) {
    if (!Array.isArray(rawBend) || rawBend.length < 2) {
      return { points: [], downgraded: false, maxErr: 0, rmsErr: 0 };
    }
    const pts = [];
    for (const pt of rawBend) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const x = Number(pt[0]), c = Number(pt[1]);
      if (!Number.isFinite(x) || !Number.isFinite(c)) continue;
      pts.push([uClamp(x, 0, 1), c]);
    }
    if (pts.length < 2) {
      return { points: [], downgraded: false, maxErr: 0, rmsErr: 0 };
    }
    pts.sort((a, b) => a[0] - b[0]);

    const rawStartC = evalBendPts(pts, pts[0][0]);
    const rawEndC = pts[pts.length - 1][1];
    let rawMinC = Infinity, rawMaxC = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const c = pts[i][1];
      if (c < rawMinC) rawMinC = c;
      if (c > rawMaxC) rawMaxC = c;
    }

    const toVal = c => uClamp(Math.round(c / 50), 0, 12);
    const v0 = toVal(rawStartC);
    const vEnd = toVal(rawEndC);
    const vPeak = toVal(rawMaxC);
    const outOfRange = rawMinC < -5 || rawMaxC > 605;

    if (vPeak === 0) {
      const mag = Math.max(Math.abs(rawMaxC), Math.abs(rawMinC));
      return { points: [], downgraded: outOfRange || rawMaxC > 5, maxErr: mag, rmsErr: mag };
    }

    const grid = buildBendGrid(pts);

    // Case A: Pre-bend flat hold (v0 === vEnd === vPeak > 0)
    if (v0 === vPeak && vEnd === vPeak) {
      const gpPts = [[0, v0], [60, v0]];
      const err = measureBendErr(pts, gpPts, grid);
      return { points: gpPts, downgraded: outOfRange || err.maxErr > 12, ...err };
    }

    // Case B: Bend & Release (peak strictly higher than both ends, vEnd >= v0).
    // alphaTab Note.finish() preserves 3/4 points (shared BendMiddleValue = vPeak)
    // and GpifParser requires BendMiddleOffset1 > 0 so m1 is kept in [1, 59].
    if (vPeak > v0 && vPeak > vEnd && vEnd >= v0) {
      const peakXs = pts.filter(([, c]) => c >= rawMaxC - 10).map(([x]) => x);
      const peakOffLo = uClamp(Math.round(Math.min(...peakXs) * 60), 1, 59);
      const peakOffHi = uClamp(Math.round(Math.max(...peakXs) * 60), peakOffLo, 59);

      let depOff = 0;
      for (let i = 0; i < pts.length; i++) {
        if (Math.abs(pts[i][1] - rawStartC) <= 5) depOff = uClamp(Math.round(pts[i][0] * 60), 0, peakOffLo);
        else break;
      }
      let arrOff = 60;
      for (let i = pts.length - 1; i >= 0; i--) {
        if (pts[i][0] * 60 >= peakOffHi && Math.abs(pts[i][1] - rawEndC) <= 5) {
          arrOff = uClamp(Math.round(pts[i][0] * 60), Math.min(60, peakOffHi + 1), 60);
        } else break;
      }

      let best = [depOff, Math.max(1, peakOffLo), Math.max(1, peakOffHi), Math.max(Math.min(60, Math.max(1, peakOffHi) + 1), arrOff)];
      const score = (cand) => {
        const gp = [[cand[0], v0], [cand[1], vPeak], [cand[2], vPeak], [cand[3], vEnd]];
        const { maxErr, rmsErr } = measureBendErr(pts, gp, grid);
        const peakBias = (Math.abs(cand[1] - peakOffLo) + Math.abs(cand[2] - peakOffHi)) * 0.08;
        return rmsErr + maxErr * 0.12 + peakBias;
      };
      let bestScore = score(best);
      for (let pass = 0; pass < 2; pass++) {
        for (let o0 = 0; o0 <= best[1]; o0++) {
          const c = [o0, best[1], best[2], best[3]];
          const s = score(c);
          if (s < bestScore - 1e-6) { best = c; bestScore = s; }
        }
        for (let m1 = Math.max(1, best[0]); m1 <= best[2]; m1++) {
          const c = [best[0], m1, best[2], best[3]];
          const s = score(c);
          if (s < bestScore - 1e-6) { best = c; bestScore = s; }
        }
        const maxM2 = Math.min(59, best[3] - 1);
        for (let m2 = best[1]; m2 <= maxM2; m2++) {
          const c = [best[0], best[1], m2, best[3]];
          const s = score(c);
          if (s < bestScore - 1e-6) { best = c; bestScore = s; }
        }
        for (let o3 = Math.min(60, best[2] + 1); o3 <= 60; o3++) {
          const c = [best[0], best[1], best[2], o3];
          const s = score(c);
          if (s < bestScore - 1e-6) { best = c; bestScore = s; }
        }
      }
      const gpPts = best[1] === best[2]
        ? [[best[0], v0], [best[1], vPeak], [best[3], vEnd]]
        : [[best[0], v0], [best[1], vPeak], [best[2], vPeak], [best[3], vEnd]];
      const err = measureBendErr(pts, gpPts, grid);
      return { points: gpPts, downgraded: outOfRange || err.maxErr > 12, ...err };
    }

    // Case C: 2-point monotone GPIF bend (Bend, PrebendBend, PrebendRelease).
    // Origin/destination offsets encode delayed start and plateau hold losslessly;
    // Note.finish() splices middle points whenever vEnd < v0 or vPeak <= vEnd.
    const valuePairs = [[v0, vEnd]];
    if (vPeak > v0 && vEnd < v0) valuePairs.push([vPeak, vEnd]);

    let bestPts = [[0, v0], [60, vEnd]];
    let bestScore = Infinity;
    let bestErr = null;
    for (const [va, vb] of valuePairs) {
      if (va === vb) continue;
      for (let o0 = 0; o0 <= 59; o0++) {
        for (let o3 = o0 + 1; o3 <= 60; o3++) {
          const gp = [[o0, va], [o3, vb]];
          const err = measureBendErr(pts, gp, grid);
          const sc = err.rmsErr + err.maxErr * 0.12;
          if (sc < bestScore - 1e-6) {
            bestScore = sc;
            bestPts = gp;
            bestErr = err;
          }
        }
      }
    }
    const err = bestErr || measureBendErr(pts, bestPts, grid);
    return {
      points: bestPts,
      downgraded: outOfRange || (vPeak > v0 && vEnd < v0) || err.maxErr > 12,
      ...err
    };
  }

  // --------------------------------------------------------------------------
  // Honest Feature-Downgrade Inspector for Guitar Pro (.gp) Export
  // --------------------------------------------------------------------------
  function inspectGpExportWarnings(project) {
    if (typeof syncActiveTrack === 'function' && project?.tracks) syncActiveTrack(project);
    const tracks = collectTracks(project);
    const items = [];

    const spiderBars = new Set();
    let hasTrackSpider = false;
    const midCapoBars = new Set();
    const midTuningBars = new Set();
    let hasTuningCarry = false;
    const bodyHitBars = new Set();
    let bodyHitCount = 0;
    let hasPercTrack = false;
    const fxBars = new Set();
    const fxKindsZh = new Set();
    const fxKindsEn = new Set();
    const complexBendBars = new Set();
    let complexBendCount = 0;
    const mixedTremBars = new Set();
    let mixedTremCount = 0;
    const graceSpeedBars = new Set();
    let graceSpeedCount = 0;
    const multiVoiceBars = new Set();
    const unrepCapoShiftBars = new Set();
    let customAcousticCount = 0;
    let customHitToneCount = 0;
    let customAutoPercCount = 0;

    for (const tr of tracks) {
      const bars = tr.bars || [];
      if (tr.kind === 'percussion') {
        hasPercTrack = true;
        for (let i = 0; i < bars.length; i++) {
          const hits = bars[i]?.hits || [];
          if (hits.length) {
            bodyHitBars.add(i + 1);
            bodyHitCount += hits.length;
            for (const h of hits) {
              if (h[5] && (typeof normalizeHitTone === 'function' ? normalizeHitTone(h[5]) : Object.keys(h[5]).length > 0)) {
                customAcousticCount++;
                customHitToneCount++;
              }
            }
          }
        }
        continue;
      }

      const baseC = baseCaposLocal(tr);
      if (!isUniformLocal(baseC)) hasTrackSpider = true;
      if (Array.isArray(tr.tuningCarry) && tr.tuningCarry.length) hasTuningCarry = true;

      let prevC = baseC;
      const prevSlideOutByString = new Array(6).fill(false);
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (!b) continue;
        if (b.capo != null) {
          const nextC = normCaposLocal(b.capo, prevC);
          if (!isUniformLocal(nextC)) spiderBars.add(i + 1);
          if (i > 0 && !caposEqualLocal(nextC, prevC)) midCapoBars.add(i + 1);
          prevC = nextC;
        }
        if (Array.isArray(b.capoChanges) && b.capoChanges.length) {
          for (const [, cs] of b.capoChanges) {
            const nextC = normCaposLocal(cs, prevC);
            if (!isUniformLocal(nextC)) spiderBars.add(i + 1);
            if (!caposEqualLocal(nextC, prevC)) midCapoBars.add(i + 1);
            prevC = nextC;
          }
        }
        if (Array.isArray(b.tuningChanges) && b.tuningChanges.length) {
          midTuningBars.add(i + 1);
        }
        if (Array.isArray(b.sfx) && b.sfx.length) {
          fxBars.add(i + 1);
          for (const se of b.sfx) {
            if (se[1] === 'golpe') { fxKindsZh.add('护板敲击 (Golpe)'); fxKindsEn.add('Golpe'); }
            else if (se[1] === 'brush') { fxKindsZh.add('擦琴箱 (Body Brush)'); fxKindsEn.add('Body Brush'); }
            else if (se[1] === 'scrape') { fxKindsZh.add('刮弦 (String Scrape)'); fxKindsEn.add('String Scrape'); }
            else if (se[1] === 'choke') { fxKindsZh.add('有声切音 (Audible Choke)'); fxKindsEn.add('Audible Choke'); }
          }
        }
        if (tr.withBody && Array.isArray(b.hits) && b.hits.length) {
          bodyHitBars.add(i + 1);
          bodyHitCount += b.hits.length;
          for (const h of b.hits) {
            if (h[5] && (typeof normalizeHitTone === 'function' ? normalizeHitTone(h[5]) : Object.keys(h[5]).length > 0)) {
              customAcousticCount++;
              customHitToneCount++;
            }
          }
        }
        const sortedTicks = [...new Set(Object.keys(b.cols || {}).map(Number))].filter(Number.isFinite).sort((a, z) => a - z);
        for (const x of sortedTicks) {
          const c = b.cols[x];
          if (!c) continue;
          if (c.autoPerc !== undefined && c.autoPerc !== true && c.autoPerc !== 100) {
            customAcousticCount++;
            customAutoPercCount++;
          }
          if (c.am) { fxBars.add(i + 1); fxKindsZh.add('AM 指甲击弦'); fxKindsEn.add('AM Nail Attack'); }
          if (c.tambora) { fxBars.add(i + 1); fxKindsZh.add('琴桥击弦 (Tamb.)'); fxKindsEn.add('Tambora'); }
          if (c.thumb) { fxBars.add(i + 1); fxKindsZh.add('TA 拇指击弦'); fxKindsEn.add('Thumb Attack (TA)'); }
          if (c.boardSlap) { fxBars.add(i + 1); fxKindsZh.add('指板拍'); fxKindsEn.add('Fretboard Slap'); }
          if (c.returnStyle === 'light') { fxBars.add(i + 1); fxKindsZh.add('轻闷扫'); fxKindsEn.add('Light Muted Brush'); }
          if (c.roll) { fxBars.add(i + 1); fxKindsZh.add('小轮扫 (Ras.)'); fxKindsEn.add('Rasgueado Roll'); }
          if (typeof hasAnyRightTap === 'function' ? hasAnyRightTap(c) : !!c.rightTap) { fxBars.add(i + 1); fxKindsZh.add('右手点弦 (R.H.T.)'); fxKindsEn.add('R.H.T.'); }
          if (c.catchBrush) { fxBars.add(i + 1); fxKindsZh.add('轻扫收弦'); fxKindsEn.add('Catch Brush'); }
          if (c.clearTop) { fxBars.add(i + 1); fxKindsZh.add('短扫留低音'); fxKindsEn.add('Clear Top Bass'); }
          if (c.neckVib) { fxBars.add(i + 1); fxKindsZh.add('琴颈揉弦'); fxKindsEn.add('Neck Vibrato'); }
          if (c.graceSlide) { fxBars.add(i + 1); fxKindsZh.add('倚滑'); fxKindsEn.add('Grace Slide'); }
          const finiteLens = [];
          const activeNonDeadTrem = [];
          const beatCaposHere = effCapoAtLocal(tr, i, x);
          const someExplicitTapHHere = Object.values(c.fx || {}).some(v => v?.tapH);
          for (let s = 0; s < 6; s++) {
            if (c.f?.[s] == null) continue;
            const fx = c.fx?.[s];
            const incomingSlideOut = prevSlideOutByString[s];
            if (!fx?.dead) activeNonDeadTrem.push(fx?.tremolo || 0);
            if (fx) {
              if (!fx.dead && fx.pitch != null) {
                const isTapS = typeof isStringTapH === 'function'
                  ? isStringTapH(c, s)
                  : !!(fx.tapH || (c.tapH && !someExplicitTapHHere && (fx.harmonicType || fx.pitch != null)));
                const isOpenProvS = !!(fx.beforeTH?.fret === 0 || fx.harmonicType === 1 || (fx.harmonicType === 4 && Number.isFinite(fx.touch) && Math.abs(fx.touch - c.f[s]) < 1));
                const isFrettedTapS = isTapS && !isOpenProvS && (fx.harmonicType === 2 || (typeof stoppedHarmonic === 'function' && stoppedHarmonic(fx, (tr.tuning?.[s] ?? STD_TUNING[s]) + beatCaposHere[s], c.f[s])));
                const isOpenHarmS = (isTapS && !isFrettedTapS) || (!isTapS && fx.harmonicType !== 2 && (fx.harmonicType === 1 || fx.pitch != null));
                if (isOpenHarmS) {
                  const combShift = Math.round((beatCaposHere[s] - baseC[s]) + (Number.isFinite(fx.capoShift) ? fx.capoShift : 0));
                  if (combShift < -14 || combShift > 14) unrepCapoShiftBars.add(i + 1);
                }
              }
              if (fx.neckVib) { fxBars.add(i + 1); fxKindsZh.add('琴颈揉弦'); fxKindsEn.add('Neck Vibrato'); }
              if (fx.snap) { fxBars.add(i + 1); fxKindsZh.add('巴托克击品 (Snap)'); fxKindsEn.add('Bartók Snap'); }
              if (fx.nailClick) { fxBars.add(i + 1); fxKindsZh.add('拨前甲触 (Nail Click)'); fxKindsEn.add('Pre-Pluck Nail Click'); }
              if (fx.zone) { fxBars.add(i + 1); fxKindsZh.add('特殊拨弦区/短弦风铃'); fxKindsEn.add('Pluck Zone / Chime'); }
              if (fx.slide && fx.slideLegato && fx.motion === 'pickup') {
                fxBars.add(i + 1); fxKindsZh.add('起音即滑'); fxKindsEn.add('Pickup Slide');
              }
              if (Array.isArray(fx.bend) && fx.bend.length >= 2) {
                const fittedBend = fitGpBend(fx.bend);
                if (fittedBend.downgraded) {
                  complexBendBars.add(i + 1);
                  complexBendCount++;
                }
              }
              if (fx.grace && Number.isInteger(fx.grace.fret) && !fx.dead && !fx.glideIn && fx.link !== 'hammer' && fx.link !== 'pull' && !incomingSlideOut && fx.grace.durTicks != null && Math.abs(Number(fx.grace.durTicks) - 120) > 1e-6) {
                graceSpeedBars.add(i + 1);
                graceSpeedCount++;
              }
              if (fx.len > 0 && !fx.writtenRing) finiteLens.push(fx.len);
              if ((fx.buzzMode && fx.buzzMode !== 'off') || (fx.motion && fx.motion !== 'auto' && fx.motion !== 'pickup') || fx.travelMs || fx.nail != null) {
                customAcousticCount++;
              }
            }
            prevSlideOutByString[s] = !!(!fx?.exit && fx?.slide);
          }
          if (finiteLens.length >= 2 && (Math.max(...finiteLens) - Math.min(...finiteLens)) >= 60) {
            multiVoiceBars.add(i + 1);
          }
          if (activeNonDeadTrem.length >= 2) {
            const maxT = Math.max(...activeNonDeadTrem);
            if (maxT > 0 && activeNonDeadTrem.some(v => v !== maxT)) {
              mixedTremBars.add(i + 1);
              mixedTremCount++;
            }
          }
        }
      }
    }

    if (unrepCapoShiftBars.size > 0) {
      const barsArr = uniqueSortedBars(unrepCapoShiftBars);
      items.push({
        code: 'UNREPRESENTABLE_CAPO_SHIFT',
        severity: 'error',
        bars: barsArr,
        titleZh: '空弦泛音累计变调夹偏移超出 GP7 表示范围',
        titleEn: 'Cumulative Open-Harmonic Capo Shift Exceeds GP7 Range',
        detailZh: `检测到空弦泛音相对轨头变调夹的累计偏移超出 ±14 品（${formatBarPreview(barsArr, false)}），无法在 Guitar Pro 7 中无损表示；请先调整轨头或小节变调夹再导出。`,
        detailEn: `Detected open-string harmonic(s) whose combined capo shift relative to the track header exceeds ±14 frets (${formatBarPreview(barsArr, true)}), which cannot be represented losslessly in Guitar Pro 7; adjust track or bar capo before exporting.`
      });
    }

    if (hasTrackSpider || spiderBars.size > 0) {
      const barsArr = uniqueSortedBars(spiderBars);
      items.push({
        code: 'SPIDER_OR_MULTI_CAPO',
        severity: 'warn',
        bars: barsArr,
        titleZh: '蜘蛛变调夹 / 叠加多夹降级',
        titleEn: 'Spider / Stacked Multi-Capo Downgrade',
        detailZh: 'Guitar Pro 不原生支持逐弦独立变调夹。导出时将把夹后空弦音高折算到轨道调弦中并附文本标注，相对品位视图会相应变化' + (barsArr.length ? `（${formatBarPreview(barsArr, false)}）` : '') + '。',
        detailEn: 'Guitar Pro does not natively support per-string spider capos. Clamped open pitches are folded into track tuning with text annotations, altering relative fret display' + (barsArr.length ? ` (${formatBarPreview(barsArr, true)})` : '') + '.'
      });
    }

    if (midCapoBars.size > 0) {
      const barsArr = uniqueSortedBars(midCapoBars);
      items.push({
        code: 'MID_SONG_CAPO',
        severity: 'warn',
        bars: barsArr,
        titleZh: '中途换夹将折算品位',
        titleEn: 'Mid-Song Capo Changes Flattened',
        detailZh: `Guitar Pro 单轨无法在曲中途移动变调夹（${formatBarPreview(barsArr, false)}）。导出时保留换夹文本标记，并将换夹后音符折算为相对轨头变调夹的品位以维持正确音高。`,
        detailEn: `Guitar Pro cannot move a capo mid-track (${formatBarPreview(barsArr, true)}). Text markers are preserved and frets after the change are offset relative to the track-header capo to keep accurate pitch.`
      });
    }

    if (midTuningBars.size > 0) {
      const barsArr = uniqueSortedBars(midTuningBars);
      items.push({
        code: 'MID_SONG_TUNING',
        severity: 'warn',
        bars: barsArr,
        titleZh: '曲中动态拧弦以文本标记保留',
        titleEn: 'Mid-Song Peg Detuning Preserved as Markers',
        detailZh: `Guitar Pro 单轨不支持曲中动态变调拧弦（${formatBarPreview(barsArr, false)}）。导出时保留实际指板品位与拧弦文本标记，在 Guitar Pro 中按轨头调弦发声，回读至弦木可完整还原动态拧弦。`,
        detailEn: `Guitar Pro does not natively support mid-track peg detuning (${formatBarPreview(barsArr, true)}). Actual TAB frets and peg-detune markers are preserved; Guitar Pro plays using track-header tuning, while re-importing into Genmu restores dynamic peg detuning losslessly.`
      });
    }

    if (hasPercTrack || bodyHitCount > 0) {
      const barsArr = uniqueSortedBars(bodyHitBars);
      const toneNoteZh = customHitToneCount > 0 ? `（含 ${customHitToneCount} 处逐击瞬态/低频/共鸣/衰减微调）` : '';
      const toneNoteEn = customHitToneCount > 0 ? ` (including ${customHitToneCount} per-hit timbre override(s))` : '';
      items.push({
        code: 'BODY_PERCUSSION_5X5',
        severity: 'warn',
        count: bodyHitCount,
        bars: barsArr,
        titleZh: '5×5 琴箱敲击 / PM 底鼓简化为通用打击音符',
        titleEn: '5×5 Guitar Body Percussion Mapped to Generic MIDI Kit',
        detailZh: `检测到 ${bodyHitCount} 处琴箱敲击或打击轨${toneNoteZh}${barsArr.length ? `（${formatBarPreview(barsArr, false)}）` : ''}。导出至 .gp 后会映射为标准 MIDI 打击音符（36/38/42/45），无法保留弦木 25 种琴体触点音色差异与逐击微调。`,
        detailEn: `Detected ${bodyHitCount} body hit(s) / percussion track${toneNoteEn}${barsArr.length ? ` (${formatBarPreview(barsArr, true)})` : ''}. Mapped to generic GM drum notes (36/38/42/45); Genmu's 25-position acoustic body timbres and per-hit tone shaping cannot be represented in .gp.`
      });
    }

    if (fxBars.size > 0) {
      const barsArr = uniqueSortedBars(fxBars);
      items.push({
        code: 'FINGERSTYLE_COMPOUND_FX',
        severity: 'warn',
        bars: barsArr,
        titleZh: '指弹复合技巧转为记谱与文字标注',
        titleEn: 'Compound Fingerstyle Techniques Exported as Text Annotations',
        detailZh: `曲谱包含 ${[...fxKindsZh].join('、')}（${formatBarPreview(barsArr, false)}）。.gp 中会保留音符、扫弦与制音 × 并附加文字标注，但在 Guitar Pro 中播放时不会还原弦木专属拟真音效。`,
        detailEn: `Contains ${[...fxKindsEn].join(', ')} (${formatBarPreview(barsArr, true)}). Notes, strums, dead ×, and beat text markers are preserved, but Guitar Pro will not synthesize Genmu's acoustic gesture physics.`
      });
    }

    if (complexBendCount > 0) {
      const barsArr = uniqueSortedBars(complexBendBars);
      items.push({
        code: 'COMPLEX_BEND_SIMPLIFIED',
        severity: 'warn',
        count: complexBendCount,
        bars: barsArr,
        titleZh: '复杂推弦曲线拟合为 GP 标准推弦',
        titleEn: 'Complex Bend Curves Fitted to Standard GP Bends',
        detailZh: `检测到 ${complexBendCount} 处超过 4 个控制点、中间点音高不等或含细微微分音变化的推弦曲线（${formatBarPreview(barsArr, false)}）。导出至 .gp 时已拟合为 Guitar Pro 可表达的标准推弦，保留起止音高、峰值与主要推放时机，原工程曲线保持不变。`,
        detailEn: `Detected ${complexBendCount} complex bend curve(s) with >4 control points, unequal middle pitches, or microtonal curvature (${formatBarPreview(barsArr, true)}). Exported .gp fits them into standard Guitar Pro bends preserving start/end pitch, peak, and main timing while leaving the original project untouched.`
      });
    }

    if (mixedTremCount > 0) {
      const barsArr = uniqueSortedBars(mixedTremBars);
      items.push({
        code: 'MIXED_STRING_TREMOLO',
        severity: 'warn',
        count: mixedTremCount,
        bars: barsArr,
        titleZh: '同拍分弦颤拨在 Guitar Pro 中会作用于整拍',
        titleEn: 'Per-String Tremolo Picking Becomes Beat-Wide in Guitar Pro',
        detailZh: `检测到 ${mixedTremCount} 处同拍仅对部分琴弦启用颤拨（${formatBarPreview(barsArr, false)}）。Guitar Pro 的颤拨是整拍级属性，在 GP 中播放会作用于该拍所有琴弦；导出时已附带「颤拨」文本标记，回读至弦木可精确还原分弦颤拨。`,
        detailEn: `Detected ${mixedTremCount} beat(s) with tremolo picking on only some strings (${formatBarPreview(barsArr, true)}). Guitar Pro tremolo picking is beat-wide so GP applies it to all strings on that beat; Genmu attaches a per-string marker so re-importing into Genmu restores per-string tremolo accurately.`
      });
    }

    if (graceSpeedCount > 0) {
      const barsArr = uniqueSortedBars(graceSpeedBars);
      items.push({
        code: 'GRACE_TIMING_NORMALIZED',
        severity: 'info',
        bars: barsArr,
        titleZh: '自定义倚音时值将归一化为标准速度',
        titleEn: 'Custom Grace Note Timing Normalized',
        detailZh: `Guitar Pro (.gp) 仅按标准倚音时值（120 tick）回读倚音，${graceSpeedCount} 处自定义倚音速度（${formatBarPreview(barsArr, false)}）在导出后将归一化为标准倚音时值，倚音品位与衔接方式保持不变。`,
        detailEn: `Guitar Pro (.gp) normalizes grace-note playback duration to 120 ticks; ${graceSpeedCount} custom grace-note speed preset(s) (${formatBarPreview(barsArr, true)}) will normalize on export while preserving grace fret and transition style.`
      });
    }

    if (hasTuningCarry) {
      items.push({
        code: 'TUNING_CARRY_FRACTIONAL',
        severity: 'warn',
        bars: [1],
        titleZh: '切片跨小节微调/进行中拧弦在 GP 中无法原生表达',
        titleEn: 'Fractional / Mid-Ramp Tuning Carry Is Not Native to Guitar Pro',
        detailZh: '当前切片工程在第 1 小节起点带有跨小节拧弦延续状态（tuningCarry，含小数音高或进行中滑变）。Guitar Pro 的轨头定弦仅支持整数半音，原生回放会四舍五入；导出时已在第 1 拍附带「续拧」标记，回读至弦木可精确还原。',
        detailEn: 'This sliced score carries an active mid-ramp or fractional tuning state (tuningCarry) into Bar 1. Guitar Pro track headers only support integer semitone tunings, so GP playback rounds it; Genmu attaches a carry marker on Beat 1 so re-importing into Genmu restores the exact carry.'
      });
    }

    if (multiVoiceBars.size > 0) {
      const barsArr = uniqueSortedBars(multiVoiceBars);
      items.push({
        code: 'MULTI_VOICE_SUSTAIN',
        severity: 'info',
        bars: barsArr,
        titleZh: '同拍异时值独立延音将合并为单声部拍长',
        titleEn: 'Per-String Independent Finite Sustain Flattened to Single Voice',
        detailZh: `检测到同一时刻不同琴弦具有独立有限时值（${formatBarPreview(barsArr, false)}）。单声部 .gp 导出按拍长记谱（标记 Let Ring 的音符仍保持自然延音）。`,
        detailEn: `Detected simultaneous strings with different finite durations (${formatBarPreview(barsArr, true)}). Single-voice .gp export quantizes to beat duration (Let Ring notes still sustain).`
      });
    }

    const toneDiff = Object.keys(TONE_DEFAULTS).some(k => project?.[k] != null && Math.round(project[k]) !== TONE_DEFAULTS[k]);
    if (customAcousticCount > 0 || toneDiff) {
      const percExtraZh = (customAutoPercCount > 0 || customHitToneCount > 0) ? '、自动打击层门控与逐击音色微调' : '';
      const percExtraEn = (customAutoPercCount > 0 || customHitToneCount > 0) ? ', auto-percussion layer gating, and per-hit timbre shaping' : '';
      items.push({
        code: 'WOOD228_ACOUSTIC_PARAMS',
        severity: 'info',
        count: customAcousticCount,
        titleZh: '原木 2.28 物理声学参数不随 .gp 保存',
        titleEn: 'Wood 2.28 Acoustic Parameters Are Not Stored in .gp',
        detailZh: `打品强度、滑音曲线/用时、单音指甲比例${percExtraZh}及木房声学参数仅存在于 .genmu.json 工程中；Guitar Pro 会按其自带音源默认回放。`,
        detailEn: `Per-note fret buzz, slide curves/travel time, flesh-to-nail ratio${percExtraEn}, and Wood 2.28 room acoustics only live in .genmu.json; Guitar Pro plays using its own soundbank.`
      });
    }

    const warnCount = items.filter(it => it.severity === 'warn').length;
    return {
      hasDowngrades: warnCount > 0,
      warnCount,
      infoCount: items.length - warnCount,
      items
    };
  }

  // --------------------------------------------------------------------------
  // Direct alphaTab.model.Score Builder -> alphaTab.exporter.Gp7Exporter
  // --------------------------------------------------------------------------
  function beatDurationToGP(len, DurationEnum, explicitTuplet = 0) {
    const dur = Math.max(15, Math.round(len || 480));
    const durMap = {
      1: DurationEnum.Whole,
      2: DurationEnum.Half,
      4: DurationEnum.Quarter,
      8: DurationEnum.Eighth,
      16: DurationEnum.Sixteenth,
      32: DurationEnum.ThirtySecond,
      64: DurationEnum.SixtyFourth
    };
    const quintMap = { 768: 4, 384: 8, 192: 16, 96: 32 };
    if (quintMap[dur]) {
      return {
        duration: durMap[quintMap[dur]] ?? DurationEnum.Sixteenth,
        dots: 0,
        tupletNumerator: 5,
        tupletDenominator: 4,
        ticks: dur,
        err: 0
      };
    }
    const sextMap = { 320: 8, 160: 16, 80: 32 };
    if (explicitTuplet === 6 && sextMap[dur]) {
      return {
        duration: durMap[sextMap[dur]] ?? DurationEnum.Sixteenth,
        dots: 0,
        tupletNumerator: 6,
        tupletDenominator: 4,
        ticks: dur,
        err: 0
      };
    }
    const triplet = [40, 80, 160, 320, 640, 1280].includes(dur);
    const base = triplet ? Math.round(dur * 1.5) : dur;
    const dens = [1, 2, 4, 8, 16, 32, 64];
    let best = { den: 8, dots: 0, ticks: 480, err: Infinity };
    for (const den of dens) {
      for (let dots = 0; dots < 3; dots++) {
        const target = (3840 / den) * (2 - Math.pow(2, -dots));
        const err = Math.abs(target - base);
        if (err < best.err) best = { den, dots, ticks: triplet ? dur : Math.round(target), err };
      }
    }
    return {
      duration: durMap[best.den] ?? DurationEnum.Eighth,
      dots: best.dots,
      tupletNumerator: triplet ? 3 : 1,
      tupletDenominator: triplet ? 2 : 1,
      ticks: best.ticks,
      err: best.err
    };
  }

  function splitDurationToGP(totalLen, DurationEnum, explicitTuplet = 0) {
    const dur = Math.max(15, Math.round(totalLen || 480));
    const single = beatDurationToGP(dur, DurationEnum, explicitTuplet);
    if (single.err <= 15) return [single];

    const durMap = {
      1: DurationEnum.Whole,
      2: DurationEnum.Half,
      4: DurationEnum.Quarter,
      8: DurationEnum.Eighth,
      16: DurationEnum.Sixteenth,
      32: DurationEnum.ThirtySecond,
      64: DurationEnum.SixtyFourth
    };
    const candidates = [];
    for (const den of [1, 2, 4, 8, 16, 32, 64]) {
      for (let dots = 0; dots < 3; dots++) {
        candidates.push({
          duration: durMap[den],
          dots,
          tupletNumerator: 1,
          tupletDenominator: 1,
          ticks: Math.round((3840 / den) * (2 - Math.pow(2, -dots))),
          err: 0
        });
      }
    }
    candidates.sort((a, b) => b.ticks - a.ticks);

    const out = [];
    let rem = dur;
    while (rem >= 30 && out.length < 4) {
      const exact = beatDurationToGP(rem, DurationEnum);
      if (exact.err <= 15) {
        out.push(exact);
        rem = 0;
        break;
      }
      const pick = candidates.find(c => c.ticks <= rem);
      if (!pick) break;
      out.push(pick);
      rem -= pick.ticks;
    }
    if (!out.length) return [single];
    if (rem >= 30 && out.length < 4) out.push(beatDurationToGP(rem, DurationEnum));
    return out;
  }

  function velToDynamic(v, DynamicEnum) {
    const vel = Number.isFinite(v) ? v : 76;
    if (vel < 36) return DynamicEnum.PPP;
    if (vel < 48) return DynamicEnum.PP;
    if (vel < 58) return DynamicEnum.P;
    if (vel < 70) return DynamicEnum.MP;
    if (vel < 82) return DynamicEnum.MF;
    if (vel < 95) return DynamicEnum.F;
    if (vel < 109) return DynamicEnum.FF;
    return DynamicEnum.FFF;
  }

  function percVelToDynamic(v, kind, DynamicEnum) {
    const vel = Number.isFinite(v) ? v : 76;
    const offset = { pm: 10, slap: -4, tap: -18, body: 0 }[kind] ?? 0;
    const idx = uClamp(Math.round((vel - 26 - offset) / 7), 0, 7);
    const scale = [
      DynamicEnum.PPP, DynamicEnum.PP, DynamicEnum.P, DynamicEnum.MP,
      DynamicEnum.MF, DynamicEnum.F, DynamicEnum.FF, DynamicEnum.FFF
    ];
    return scale[idx] ?? DynamicEnum.MF;
  }

  const OPEN_HARM_SEMI = { 12: 12, 7: 19, 19: 19, 5: 24, 24: 24, 4: 28, 9: 28, 16: 28 };
  function isOpenHarmonicPartial(semiDelta, fret) {
    const expected = OPEN_HARM_SEMI[Math.round(fret)];
    return expected != null && Math.abs(semiDelta - expected) < 0.6;
  }

  const NODE_OFFSET_SEMI = { 12: 12, 7: 19, 19: 19, 5: 24, 24: 24, 4: 28, 9: 28, 16: 28, 3: 31 };
  function harmonicOffsetForPitch(pitchMidi, baseMidi, touchFret, baseFret) {
    if (Number.isFinite(touchFret) && Number.isFinite(baseFret) && touchFret > baseFret) {
      const off = Math.round(touchFret - baseFret);
      if (NODE_OFFSET_SEMI[off] != null) {
        if (!Number.isFinite(pitchMidi) || !Number.isFinite(baseMidi) || Math.abs((pitchMidi - baseMidi) - NODE_OFFSET_SEMI[off]) <= 1.0) {
          return off;
        }
      }
    }
    if (Number.isFinite(pitchMidi) && Number.isFinite(baseMidi)) {
      const semi = Math.round(pitchMidi - baseMidi);
      if (semi === 12) return 12;
      if (semi === 19) return 7;
      if (semi === 24) return 5;
      if (semi === 28) return 4;
      if (semi === 31) return 3.2;
      if (semi === 34) return 2.7;
      if (semi === 36) return 2.4;
    }
    if (Number.isFinite(touchFret) && Number.isFinite(baseFret) && touchFret > baseFret) {
      return touchFret - baseFret;
    }
    return 12;
  }

  function barBeatTimeline(b, opts = {}) {
    const {
      includeCols = true,
      includeRhythm = true,
      includeHits = false,
      includeCapoChanges = false,
      includeTuningChanges = false,
      includeSfx = false,
      includeAnnotations = false,
      incomingHeldEnds = null
    } = opts;
    const colHasNotes = col => !!(col && Array.isArray(col.f) && col.f.some(v => v != null));
    const FAKE_DUR = { Whole: 1, Half: 2, Quarter: 4, Eighth: 8, Sixteenth: 16, ThirtySecond: 32, SixtyFourth: 64 };
    const exactGpSpan = span => {
      if (span < 60) return false;
      const parts = splitDurationToGP(span, FAKE_DUR);
      return parts.reduce((sum, pt) => sum + pt.ticks, 0) === span;
    };
    const effRhythm = [];
    if (includeRhythm && Array.isArray(b.rhythm)) {
      const rawR = [...b.rhythm]
        .filter(rk => rk && rk.len > 0 && rk.x >= 0 && rk.x < b.len)
        .sort((a, z) => a.x - z.x);
      for (const rk of rawR) {
        const prev = effRhythm.length ? effRhythm[effRhythm.length - 1] : null;
        const hasEventAtRk = !!(
          (includeCols && colHasNotes(b.cols?.[rk.x])) ||
          (includeHits && (b.hits || []).some(h => h[0] === rk.x)) ||
          (includeCapoChanges && (b.capoChanges || []).some(cc => cc[0] === rk.x)) ||
          (includeTuningChanges && (b.tuningChanges || []).some(tc => Math.round(tc[0]) === rk.x))
        );
        const adjacent = !!(prev && Math.abs((prev.x + prev.len) - rk.x) <= 2);
        const isStoppingRest = rr => Array.isArray(b.stops) ? b.stops.includes(rr.x) : true;
        const canMergeTie = !!(prev && !prev.rest && rk.tie && !rk.rest && !hasEventAtRk && adjacent);
        const canMergeRest = !!(prev && prev.rest && rk.rest && isStoppingRest(prev) === isStoppingRest(rk) && !hasEventAtRk && adjacent);
        const canMergeNonRestCont = !!(prev && !prev.rest && !rk.rest && !colHasNotes(b.cols?.[prev.x]) && !hasEventAtRk && !(includeSfx && (b.sfx || []).some(se => Math.round(se[0]) === rk.x)) && adjacent);
        if (canMergeTie || canMergeRest || canMergeNonRestCont) {
          prev.len = Math.min(b.len - prev.x, (rk.x + rk.len) - prev.x);
        } else {
          effRhythm.push({ ...rk });
        }
      }
    }
    const isSfxOnlyBeat = rk => !!(
      rk && includeSfx && !rk.rest && !rk.tie &&
      !(includeCols && colHasNotes(b.cols?.[rk.x])) &&
      !(includeHits && (b.hits || []).some(h => h[0] === rk.x)) &&
      (b.sfx || []).some(se => Math.round(se[0]) === rk.x)
    );
    const ticks = new Set([0]);
    if (includeCols) {
      for (const k of Object.keys(b.cols || {})) ticks.add(Number(k));
    }
    if (includeRhythm) {
      for (const r of effRhythm) {
        if (r.x >= 0 && r.x < b.len && !isSfxOnlyBeat(r)) ticks.add(r.x);
      }
      if (Array.isArray(b.stops)) {
        for (const sx of b.stops) {
          if (sx >= 0 && sx < b.len) ticks.add(sx);
        }
      }
    }
    if (includeHits) {
      for (const h of b.hits || []) if (h[0] >= 0 && h[0] < b.len) ticks.add(h[0]);
    }
    if (includeCapoChanges && Array.isArray(b.capoChanges)) {
      for (const [tx] of b.capoChanges) if (tx >= 0 && tx < b.len) ticks.add(tx);
    }
    const canEmitExactSpan = (x, nextX) => {
      const avail = nextX - x;
      if (avail < 60) return false;
      let r = includeRhythm ? effRhythm.find(k => k.x === x) : undefined;
      const colAt = includeCols ? (b.cols?.[x] || null) : null;
      if (r && !colAt && !r.tie && (isSfxOnlyBeat(r) || r.rest)) {
        const candLen = Math.max(15, Math.min(avail, r.len || avail));
        const candGap = Math.max(0, avail - candLen);
        if (!exactGpSpan(candLen) || (candGap > 0 && (candGap < 15 || !exactGpSpan(candGap)))) {
          r = undefined;
        }
      }
      if (!r && !colAt && includeRhythm && effRhythm.length) {
        const enc = effRhythm.find(k => !k.rest && k.x < x && k.x + k.len > x);
        if (enc) {
          r = { x, len: Math.min(avail, (enc.x + enc.len) - x), tie: true };
        }
      }
      const len = Math.max(15, Math.min(avail, r?.len || avail));
      const gap = Math.max(0, avail - len);
      if (!exactGpSpan(len)) return false;
      if (gap > 0 && (gap < 15 || !exactGpSpan(gap))) return false;
      return true;
    };
    const canSplitAtTick = (sortedArr, tx) => {
      if (!Number.isFinite(tx) || tx <= 0 || tx >= b.len) return false;
      if (sortedArr.includes(tx)) return true;
      let prevT = 0;
      let nextT = b.len;
      for (const t of sortedArr) {
        if (t < tx) prevT = t;
        else if (t > tx) { nextT = t; break; }
      }
      return canEmitExactSpan(prevT, tx) && canEmitExactSpan(tx, nextT);
    };
    const tryInjectTick = (sortedArr, tx) => {
      if (ticks.has(tx)) return true;
      if (!canSplitAtTick(sortedArr, tx)) return false;
      ticks.add(tx);
      sortedArr.push(tx);
      sortedArr.sort((a, c) => a - c);
      return true;
    };

    const baseSorted = [...ticks].filter(t => Number.isFinite(t) && t >= 0 && t < b.len).sort((a, c) => a - c);
    // Preserve every string's finite fx[s].len endpoint (both intra-bar and carried
    // across barlines, plus overlapping companion-beat end boundaries) so mixed
    // per-string durations, multi-voice sustains, and mid-bar marker splits round-trip cleanly.
    if (includeCols) {
      const colTicks = Object.keys(b.cols || {}).map(Number).filter(Number.isFinite).sort((a, z) => a - z);
      const activeFiniteSpans = [];
      if (Array.isArray(incomingHeldEnds) && incomingHeldEnds.length) {
        const incEnds = new Set();
        for (const endT of incomingHeldEnds) {
          if (!Number.isFinite(endT) || endT <= 0) continue;
          activeFiniteSpans.push({ start: -1, end: endT });
          if (endT < b.len) incEnds.add(endT);
        }
        for (const endT of [...incEnds].sort((a, z) => a - z)) {
          tryInjectTick(baseSorted, endT);
        }
      }
      for (const x0 of colTicks) {
        const c = b.cols[x0];
        if (!c?.fx) continue;
        const finEnds = new Set();
        for (let s = 0; s < 6; s++) {
          if (c.f?.[s] == null) continue;
          const fx = c.fx[s];
          if (fx && fx.len > 0 && !fx.writtenRing) {
            const endT = x0 + fx.len;
            if (endT > x0) {
              activeFiniteSpans.push({ start: x0, end: endT });
              if (endT < b.len) finEnds.add(endT);
            }
          }
        }
        for (const endT of [...finEnds].sort((a, z) => a - z)) {
          tryInjectTick(baseSorted, endT);
        }
      }
      if (includeRhythm && effRhythm.length && activeFiniteSpans.length) {
        const rEnds = new Set();
        for (const r of effRhythm) {
          if (!r || r.rest || !(r.len > 0)) continue;
          const rEnd = r.x + r.len;
          if (rEnd > 0 && rEnd < b.len && activeFiniteSpans.some(sp => sp.start < rEnd && sp.end > rEnd)) {
            rEnds.add(rEnd);
          }
        }
        for (const endT of [...rEnds].sort((a, z) => a - z)) {
          tryInjectTick(baseSorted, endT);
        }
      }
    }
    if (includeTuningChanges && Array.isArray(b.tuningChanges)) {
      const pegTicks = [...new Set(b.tuningChanges.map(e => Math.round(e[0])))].sort((a, z) => a - z);
      for (const tx of pegTicks) {
        tryInjectTick(baseSorted, tx);
      }
    }
    if (includeSfx && Array.isArray(b.sfx)) {
      const sfxTicks = [...new Set(b.sfx.map(e => Math.round(e[0])))].sort((a, z) => a - z);
      for (const tx of sfxTicks) {
        tryInjectTick(baseSorted, tx);
      }
    }
    if (includeAnnotations && b.annotations) {
      const annTicks = Object.keys(b.annotations).map(Number).filter(t => Number.isFinite(t) && t > 0 && t < b.len).sort((a, z) => a - z);
      for (const tx of annTicks) tryInjectTick(baseSorted, tx);
    }
    const sorted = [...ticks].filter(t => Number.isFinite(t) && t >= 0 && t < b.len).sort((a, c) => a - c);
    const out = [];
    for (let j = 0; j < sorted.length; j++) {
      const x = sorted[j];
      const next = j + 1 < sorted.length ? sorted[j + 1] : b.len;
      let r = includeRhythm ? effRhythm.find(k => k.x === x) : undefined;
      const colAt = includeCols ? (b.cols?.[x] || null) : null;
      if (r && !colAt && !r.tie && (isSfxOnlyBeat(r) || r.rest)) {
        const avail = next - x;
        const candLen = Math.max(15, Math.min(avail, r.len || avail));
        const candGap = Math.max(0, avail - candLen);
        if (!exactGpSpan(candLen) || (candGap > 0 && (candGap < 15 || !exactGpSpan(candGap)))) {
          r = undefined;
        }
      }
      if (!r && !colAt && includeRhythm && effRhythm.length) {
        const enc = effRhythm.find(k => !k.rest && k.x < x && k.x + k.len > x);
        if (enc) {
          r = { x, len: Math.min(next - x, (enc.x + enc.len) - x), tie: true };
        }
      }
      const len = Math.max(15, Math.min(next - x, r?.len || (next - x)));
      const hitsAt = (b.hits || []).filter(h => h[0] === x);
      out.push({ x, len, gap: Math.max(0, (next - x) - len), r, c: colAt, hits: hitsAt });
    }
    return out;
  }

  function parseAlternateEndingsBitmask(endingStr) {
    if (!endingStr) return 0;
    let mask = 0;
    const parts = String(endingStr).split(/[,\s]+/);
    for (const part of parts) {
      const m = part.match(/^(\d+)(?:-(\d+))?$/);
      if (!m) continue;
      const lo = Number(m[1]);
      const hi = m[2] ? Number(m[2]) : lo;
      for (let k = lo; k <= hi && k <= 8; k++) {
        if (k >= 1) mask |= (1 << (k - 1));
      }
    }
    return mask;
  }

  function makeBeatText(b, x, c, capoLabel, extra = {}) {
    const hasPickupSlide = !!(c && Object.values(c.fx || {}).some(fx => fx?.slide && fx?.slideLegato && fx?.motion === 'pickup'));
    if (typeof formatGpBeatText === 'function') {
      return formatGpBeatText({
        userText: b.annotations?.[x] || '',
        capoLabel: capoLabel || '',
        col: c || null,
        hasPickupSlide,
        singleString: !!extra.singleString,
        tremoloMap: extra.tremoloMap || null,
        harmCapoShiftMap: extra.harmCapoShiftMap || null,
        snapMap: extra.snapMap || null,
        nailClickStrings: extra.nailClickStrings || null,
        zoneMap: extra.zoneMap || null,
        sfxList: extra.sfxList || null,
        sfxRest: !!extra.sfxRest,
        sfxKeepRing: !!extra.sfxKeepRing,
        sfxKeepRingRest: !!extra.sfxKeepRingRest,
        onBeatGraceStrings: extra.onBeatGraceStrings || null,
        offsetAnnotations: extra.offsetAnnotations || null,
        tuningChanges: extra.tuningChanges || null,
        tuningCarry: extra.tuningCarry || null,
        prevTuning: extra.prevTuning || null
      });
    }
    const labels = [];
    if (capoLabel) labels.push(capoLabel);
    if (b.annotations?.[x]) labels.push(String(b.annotations[x]));
    if (c?.am) labels.push(c.mode === 'down' ? 'AM↓' : c.mode === 'up' ? 'AM↑' : 'AM');
    if (c?.am && c?.glance) labels.push('轻触');
    if (c?.am && c?.nearBridge) labels.push('琴桥');
    if (c?.am && c?.muteHigh) labels.push('闷住高音');
    if (c?.thumb) labels.push('T.A.');
    if (c?.boardSlap) labels.push('拍指板与面板');
    if (c?.roll) labels.push('小轮扫' + c.roll);
    const rhtStrsFb = c && typeof columnRightTapStrings === 'function' ? columnRightTapStrings(c) : (c?.rightTap ? [0] : []);
    if (rhtStrsFb.length) {
      const wholeRhtFb = typeof isWholeColumnRightTap === 'function' ? isWholeColumnRightTap(c) : !!c?.rightTap;
      labels.push(wholeRhtFb ? 'R.H.T.' : ('R.H.T.' + rhtStrsFb.map(si => si + 1).join(',')));
    }
    if (c?.catchBrush) labels.push('轻扫收弦');
    if (c?.clearTop) labels.push('短扫留低音');
    if (c?.returnStyle === 'light') labels.push('轻闷扫');
    if (c?.neckVib || (c?.fx && Object.values(c.fx).some(fx => fx?.neckVib))) labels.push('琴颈揉弦');
    if (c?.graceSlide) labels.push('倚滑');
    if (hasPickupSlide) labels.push('起音即滑');
    if (extra.harmCapoShiftMap && Object.keys(extra.harmCapoShiftMap).length) {
      const pairs = Object.keys(extra.harmCapoShiftMap)
        .map(Number)
        .sort((a, z) => a - z)
        .map(s => {
          const d = Math.round(Number(extra.harmCapoShiftMap[s]) || 0);
          return d !== 0 ? `${s + 1}:${d > 0 ? '+' + d : d}` : '';
        })
        .filter(Boolean);
      if (pairs.length) labels.push('泛音夹' + pairs.join(','));
    }
    return labels.join(' · ');
  }

  function buildPercussionTrack(at, m, name, bars, masterBars, pmBass, volume, pan, isMute, isInlineBody = false) {
    const tr = new m.Track();
    tr.name = name || 'Guitar Body Percussion';
    tr.shortName = 'Body';
    tr.playbackInfo.program = 0;
    tr.playbackInfo.primaryChannel = 9;
    tr.playbackInfo.secondaryChannel = 9;
    tr.playbackInfo.volume = uClamp(Math.round(((volume ?? 85) / 100) * 16), 0, 16);
    tr.playbackInfo.balance = uClamp(Math.round((((pan ?? 0) + 100) / 200) * 16), 0, 16);
    tr.playbackInfo.isMute = !!isMute;
    tr.ensureStaveCount(1);

    const st = tr.staves[0];
    st.isPercussion = true;
    st.showTablature = false;
    st.showStandardNotation = true;

    // 4 canonical acoustic guitar body-percussion articulations matching packages/score/percussion.js companionHit
    const artDefs = [
      { key: 'pm', elem: 'Kick', midi: 36, line: 5 },
      { key: 'slap', elem: 'Snare', midi: 38, line: 3 },
      { key: 'tap', elem: 'Hi-Hat', midi: 42, line: 1 },
      { key: 'body', elem: 'Tom', midi: 45, line: 4 }
    ];
    if (m.InstrumentArticulation) {
      for (const def of artDefs) {
        const art = new m.InstrumentArticulation();
        art.elementType = def.elem;
        art.outputMidiNumber = def.midi;
        art.staffLine = def.line;
        tr.percussionArticulations.push(art);
      }
    }

    const keyToArtIdx = { pm: 0, slap: 1, tap: 2, body: 3 };

    for (let i = 0; i < masterBars.length; i++) {
      const rawBar = bars[i] || masterBars[i];
      const masterLen = masterBars[i]?.len;
      const b = (i === 0 && Number.isFinite(masterLen) && masterLen > 0 && rawBar.len > masterLen &&
        !(rawBar.hits || []).some(h => h[0] >= masterLen) && !(rawBar.sfx || []).some(se => se[0] >= masterLen))
        ? { ...rawBar, len: masterLen }
        : rawBar;
      const bar = new m.Bar();
      const voice = new m.Voice();
      const timeline = barBeatTimeline(b, {
        includeCols: false,
        includeRhythm: !isInlineBody,
        includeHits: true,
        includeSfx: !isInlineBody,
        includeAnnotations: !isInlineBody
      });

      if (!timeline.length) {
        for (const rs of splitDurationToGP(b.len || 3840, m.Duration)) {
          const rest = new m.Beat();
          rest.duration = rs.duration;
          rest.dots = rs.dots;
          rest.tupletNumerator = rs.tupletNumerator;
          rest.tupletDenominator = rs.tupletDenominator;
          rest.isEmpty = false;
          voice.addBeat(rest);
        }
      } else {
        let gpTick = 0;
        for (let tj = 0; tj < timeline.length; tj++) {
          const item = timeline[tj];
          const nextItemX = tj + 1 < timeline.length ? timeline[tj + 1].x : b.len;
          const sfxAtBeat = !isInlineBody && Array.isArray(b.sfx)
            ? b.sfx.filter(se => se[0] >= item.x && se[0] < nextItemX).map(se => {
                const needAt = se[0] !== item.x || gpTick !== item.x;
                return [se[0], se[1], se[2] ?? 80, se[3] ?? 0, se[4] ?? 0, needAt];
              })
            : [];
          const pRhy = Array.isArray(b.rhythm) ? b.rhythm.find(rk => rk.x === item.x) : null;
          const useWrittenHitLen = !!(isInlineBody && pRhy && pRhy.tuplet > 1 && pRhy.len > 0 && pRhy.len < item.len);
          const effItemLen = useWrittenHitLen ? pRhy.len : item.len;
          const effItemGap = useWrittenHitLen ? (item.gap + (item.len - pRhy.len)) : item.gap;
          const specs = splitDurationToGP(effItemLen, m.Duration, pRhy?.tuplet || 0);
          const bt = new m.Beat();
          bt.duration = specs[0].duration;
          bt.dots = specs[0].dots;
          bt.tupletNumerator = specs[0].tupletNumerator;
          bt.tupletDenominator = specs[0].tupletDenominator;
          bt.isEmpty = false;
          if (!isInlineBody) {
            const golpeAtStart = sfxAtBeat.find(se => se[1] === 'golpe' && !se[5]);
            if (golpeAtStart && m.GolpeType) {
              bt.golpe = golpeAtStart[3] === 1 ? m.GolpeType.Thumb : m.GolpeType.Finger;
            }
            const percOffsetAnns = b.annotations
              ? Object.entries(b.annotations)
                  .map(([k, v]) => [Number(k), String(v || '').trim()])
                  .filter(([tx, v]) => Number.isFinite(tx) && tx > item.x && tx < nextItemX && v)
                  .sort((a, z) => a[0] - z[0])
              : [];
            const percText = makeBeatText(b, item.x, null, '', {
              sfxList: sfxAtBeat.length ? sfxAtBeat : null,
              offsetAnnotations: percOffsetAnns.length ? percOffsetAnns : null
            });
            if (percText) bt.text = percText;
          }

          if (item.hits && item.hits.length) {
            let primaryKind = item.hits[0][2] || 'body';
            if (primaryKind === 'body' && pmBass && item.hits[0][3] == null) primaryKind = 'pm';
            bt.dynamics = percVelToDynamic(item.hits[0][1] || 78, primaryKind, m.DynamicValue);
            const usedArts = new Set();
            for (const hit of item.hits) {
              let kind = hit[2] || 'body';
              if (kind === 'body' && pmBass && hit[3] == null) kind = 'pm';
              const aIdx = keyToArtIdx[kind] ?? 3;
              if (usedArts.has(aIdx)) continue;
              usedArts.add(aIdx);
              const note = new m.Note();
              note.percussionArticulation = aIdx;
              bt.addNote(note);
            }
          }
          voice.addBeat(bt);

          for (let si = 1; si < specs.length; si++) {
            const rb = new m.Beat();
            rb.duration = specs[si].duration;
            rb.dots = specs[si].dots;
            rb.tupletNumerator = specs[si].tupletNumerator;
            rb.tupletDenominator = specs[si].tupletDenominator;
            rb.isEmpty = false;
            voice.addBeat(rb);
          }

          if (effItemGap >= 15) {
            const gapSpecs = splitDurationToGP(effItemGap, m.Duration);
            for (const gs of gapSpecs) {
              const rb = new m.Beat();
              rb.duration = gs.duration;
              rb.dots = gs.dots;
              rb.tupletNumerator = gs.tupletNumerator;
              rb.tupletDenominator = gs.tupletDenominator;
              rb.isEmpty = false;
              voice.addBeat(rb);
              gpTick += gs.ticks;
            }
          }
          for (const sp of specs) gpTick += sp.ticks;
        }
      }
      bar.addVoice(voice);
      st.addBar(bar);
    }
    return tr;
  }

  function buildAlphaTabScore(project, at) {
    const m = at.model;
    const settings = new at.Settings();
    const tracks = collectTracks(project);
    const masterBars = tracks[0]?.bars || project?.bars || [];

    const score = new m.Score();
    score.title = String(project?.title || '未命名曲谱');
    score.instructions = 'Exported by 弦木 Genmu 2.28';

    const baseBpm = Math.round(uClamp(Number(project?.bpm || project?.base || 86), 20, 400));

    // Guard against exponential repeat unfolding (2 -> 4 -> 8 -> 16 bars) when
    // exporting bars already linearly unfolded by alphaTab MidiFileGenerator,
    // while still preserving repeat marks on newly authored non-unfolded sections.
    const suppressedRepeatBars = new Set();
    const sourceCounts = new Map();
    for (const mbSrc of masterBars) {
      if (Number.isInteger(mbSrc?.source) && mbSrc.source > 0) {
        sourceCounts.set(mbSrc.source, (sourceCounts.get(mbSrc.source) || 0) + 1);
      }
    }
    for (let i = 0; i < masterBars.length; i++) {
      const src = masterBars[i]?.source;
      if (Number.isInteger(src) && sourceCounts.get(src) > 1) suppressedRepeatBars.add(i);
    }
    for (let i = 0; i < masterBars.length - 1; i++) {
      const cur = masterBars[i]?.source, nxt = masterBars[i + 1]?.source;
      if (Number.isInteger(cur) && Number.isInteger(nxt) && nxt <= cur) {
        suppressedRepeatBars.add(i);
        suppressedRepeatBars.add(i + 1);
        for (let j = i; j >= 0; j--) {
          suppressedRepeatBars.add(j);
          if (masterBars[j]?.source === nxt) break;
        }
      }
    }
    let inUnfoldedGroup = false;
    for (let i = 0; i < masterBars.length; i++) {
      const mbSrc = masterBars[i];
      if (suppressedRepeatBars.has(i)) {
        inUnfoldedGroup = true;
      } else if (inUnfoldedGroup && mbSrc?.ending && Number.isInteger(mbSrc?.source)) {
        suppressedRepeatBars.add(i);
      } else {
        inUnfoldedGroup = false;
      }
    }

    // 1. Build MasterBars
    for (let i = 0; i < masterBars.length; i++) {
      const mbSrc = masterBars[i];
      const mb = new m.MasterBar();
      mb.timeSignatureNumerator = mbSrc?.n || 4;
      mb.timeSignatureDenominator = mbSrc?.d || 4;
      const nominalBarLen = Math.round((mb.timeSignatureNumerator * 3840) / mb.timeSignatureDenominator);
      if (i === 0 && Number.isFinite(mbSrc?.len) && mbSrc.len > 0 && mbSrc.len < nominalBarLen) {
        mb.isAnacrusis = true;
      }
      if (!suppressedRepeatBars.has(i)) {
        if (mbSrc?.repeatStart) mb.isRepeatStart = true;
        if (mbSrc?.repeatEnd && mbSrc.repeatEnd > 0) mb.repeatCount = Math.max(2, Math.round(mbSrc.repeatEnd));
        if (mbSrc?.ending) mb.alternateEndings = parseAlternateEndingsBitmask(mbSrc.ending);
      }
      if (mbSrc?.section) {
        const sec = new m.Section();
        sec.marker = String(mbSrc.section).slice(0, 8);
        sec.text = String(mbSrc.section);
        mb.section = sec;
      }

      if (i === 0) {
        const a0 = new m.Automation();
        a0.type = m.AutomationType.Tempo;
        a0.value = baseBpm;
        a0.ratioPosition = 0;
        a0.isLinear = false;
        mb.tempoAutomations.push(a0);
      }
      if (Array.isArray(mbSrc?.tempo)) {
        for (const [tx, tv] of mbSrc.tempo) {
          if (i === 0 && tx === 0) continue;
          if (!Number.isFinite(tv) || tv <= 0) continue;
          const auto = new m.Automation();
          auto.type = m.AutomationType.Tempo;
          auto.value = Math.round(uClamp(tv, 20, 400));
          // Guitar Pro / alphaTab compute automation tick against nominal meter duration
          // (calculateDuration(false)), including on anacrusis bars.
          auto.ratioPosition = uClamp(tx / Math.max(1, nominalBarLen || mbSrc.len || 3840), 0, 0.999);
          auto.isLinear = false;
          mb.tempoAutomations.push(auto);
        }
      }
      score.addMasterBar(mb);
    }

    // 2. Build Guitar & Percussion Tracks
    let midiChannel = 0;
    const dedicatedPercTracks = tracks.filter(t => t.kind === 'percussion');
    const hasDedicatedPerc = dedicatedPercTracks.length > 0;
    const inlineBodyTracksToAdd = [];

    // When a dedicated percussion track exists alongside guitar tracks that also carry
    // inline b.hits (withBody=true), merge non-duplicate guitar inline hits into the
    // first dedicated percussion track so they are never silently dropped.
    const extraHitsForFirstPerc = hasDedicatedPerc ? masterBars.map(() => []) : null;
    if (hasDedicatedPerc) {
      const normHitKind = (h, pmBass) => {
        let k = h[2] || 'body';
        if (k === 'body' && pmBass && h[3] == null) k = 'pm';
        return k;
      };
      for (const trSrc of tracks) {
        if (trSrc.kind === 'percussion' || !trSrc.withBody) continue;
        const gBars = trSrc.bars || [];
        for (let i = 0; i < masterBars.length; i++) {
          const hits = gBars[i]?.hits;
          if (!Array.isArray(hits) || !hits.length) continue;
          for (const h of hits) {
            const kind = normHitKind(h, !!trSrc.pmBass);
            const alreadyInDedicated = dedicatedPercTracks.some(pt =>
              (pt.bars?.[i]?.hits || []).some(ph => Math.abs(ph[0] - h[0]) <= 15 && normHitKind(ph, pt.pmBass !== false) === kind)
            );
            const alreadyQueued = extraHitsForFirstPerc[i].some(qh => Math.abs(qh[0] - h[0]) <= 15 && qh[2] === kind);
            if (!alreadyInDedicated && !alreadyQueued) {
              extraHitsForFirstPerc[i].push([h[0], h[1], kind, h[3] ?? 0, h[4] ?? 1]);
            }
          }
        }
      }
    }
    let mergedInlineIntoFirstPerc = false;

    for (let ti = 0; ti < tracks.length; ti++) {
      const trSrc = tracks[ti];
      const bars = trSrc.bars || masterBars;

      if (trSrc.kind === 'percussion') {
        let percBars = bars;
        if (!mergedInlineIntoFirstPerc && extraHitsForFirstPerc && extraHitsForFirstPerc.some(arr => arr.length)) {
          mergedInlineIntoFirstPerc = true;
          percBars = masterBars.map((mb, idx) => {
            const baseBar = bars[idx] || mb;
            const extras = extraHitsForFirstPerc[idx];
            if (!extras || !extras.length) return baseBar;
            return {
              ...baseBar,
              hits: [...(baseBar.hits || []), ...extras].sort((x, y) => x[0] - y[0])
            };
          });
        }
        score.addTrack(buildPercussionTrack(
          at, m, trSrc.name || '吉他琴箱打击', percBars, masterBars,
          trSrc.pmBass !== false, trSrc.volume, trSrc.pan, trSrc.mute
        ));
        continue;
      }

      const tr = new m.Track();
      tr.name = String(trSrc.name || (tracks.length > 1 ? `Steel Guitar ${ti + 1}` : 'Steel Guitar'));
      tr.shortName = tr.name.slice(0, 6) || 'Gtr';
      if (midiChannel === 9) midiChannel = 10;
      tr.playbackInfo.program = 25; // Acoustic Guitar (Steel)
      tr.playbackInfo.primaryChannel = midiChannel;
      tr.playbackInfo.secondaryChannel = midiChannel === 8 ? 10 : Math.min(15, midiChannel + 1);
      midiChannel = Math.min(15, midiChannel + 2);
      tr.playbackInfo.volume = uClamp(Math.round(((trSrc.volume ?? 85) / 100) * 16), 0, 16);
      tr.playbackInfo.balance = uClamp(Math.round((((trSrc.pan ?? 0) + 100) / 200) * 16), 0, 16);
      tr.playbackInfo.isMute = !!trSrc.mute;
      tr.playbackInfo.isSolo = !!trSrc.solo;
      tr.ensureStaveCount(1);

      const st = tr.staves[0];
      st.showTablature = true;
      st.showStandardNotation = true;

      const rawTuning = Array.isArray(trSrc.tuning) && trSrc.tuning.length === 6 ? [...trSrc.tuning] : [...STD_TUNING];
      const baseC = baseCaposLocal(trSrc);
      const uniformBase = isUniformLocal(baseC);

      // For uniform capo, store native staff.capo + raw tuning.
      // For spider/partial capo, fold per-string capo offsets into effective tuning so GP plays accurate pitches!
      const headerCapos = uniformBase ? baseC : baseC;
      if (uniformBase) {
        st.stringTuning.tunings = rawTuning;
        st.capo = baseC[0] || 0;
      } else {
        st.stringTuning.tunings = rawTuning.map((midi, s) => midi + baseC[s]);
        st.capo = 0;
      }

      // Track last note per string across bars for H/P origins and cross-beat/cross-bar ties
      const prevNoteByString = Array(6).fill(null);
      const heldByString = Array(6).fill(null);
      const trackTl = typeof buildTuningTimeline === 'function' ? buildTuningTimeline(trSrc) : null;
      let lastBeatTies = [];
      let absBarStart = 0;
      let curBpm = baseBpm;
      let prevEffCapos = baseC;
      let hasInlineHits = false;

      for (let i = 0; i < masterBars.length; i++) {
        const rawBar = bars[i] || masterBars[i];
        const masterLen = masterBars[i]?.len;
        const b = (i === 0 && Number.isFinite(masterLen) && masterLen > 0 && rawBar.len > masterLen &&
          !Object.keys(rawBar.cols || {}).some(k => Number(k) >= masterLen))
          ? { ...rawBar, len: masterLen }
          : rawBar;
        const bar = new m.Bar();
        const voice = new m.Voice();

        if (trSrc.withBody && Array.isArray(b.hits) && b.hits.length) hasInlineHits = true;

        // Register chord name on staff if present
        let barChordId = null;
        if (b.name && m.Chord) {
          barChordId = 'ch_' + b.name;
          if (!st.hasChord(barChordId)) {
            const ch = new m.Chord();
            ch.name = b.name;
            ch.strings = [-1, -1, -1, -1, -1, -1];
            st.addChord(barChordId, ch);
          }
        }

        const incomingHeldEnds = [];
        for (let hs = 0; hs < 6; hs++) {
          const h = heldByString[hs];
          if (h && Number.isFinite(h.endAbsTick) && h.endAbsTick > absBarStart) {
            incomingHeldEnds.push(h.endAbsTick - absBarStart);
          }
        }

        const timeline = barBeatTimeline(b, {
          includeCols: true,
          includeRhythm: true,
          includeHits: false,
          includeCapoChanges: true,
          includeTuningChanges: true,
          includeSfx: true,
          includeAnnotations: true,
          incomingHeldEnds
        });
        if (!timeline.length) {
          const restSpecs = splitDurationToGP(b.len || 3840, m.Duration);
          for (let ri = 0; ri < restSpecs.length; ri++) {
            const rs = restSpecs[ri];
            const rest = new m.Beat();
            rest.duration = rs.duration;
            rest.dots = rs.dots;
            rest.tupletNumerator = rs.tupletNumerator;
            rest.tupletDenominator = rs.tupletDenominator;
            rest.isEmpty = false;
            if (ri === 0 && barChordId) rest.chordId = barChordId;
            voice.addBeat(rest);
          }
          heldByString.fill(null);
          lastBeatTies = [];
        } else {
          let chordApplied = false;
          let gpTick = 0;
          let seenNonRestSfxInBar = false;
          for (let tlIdx = 0; tlIdx < timeline.length; tlIdx++) {
            const item = timeline[tlIdx];
            const { x, len, gap, r, c } = item;
            const nextTlTick = tlIdx + 1 < timeline.length ? timeline[tlIdx + 1].x : b.len;
            const absTick = absBarStart + x;
            if (Array.isArray(masterBars[i]?.tempo)) {
              for (const [tx, tv] of masterBars[i].tempo) {
                if (tx <= x && Number.isFinite(tv) && tv > 0) curBpm = tv;
              }
            }
            const curCapos = effCapoAtLocal(trSrc, i, x);
            let capoAnno = '';
            if (i === 0 && x === 0 && !uniformBase) {
              capoAnno = fmtCapoLocal(curCapos, { en: true });
            } else if (!caposEqualLocal(curCapos, prevEffCapos)) {
              capoAnno = fmtCapoLocal(curCapos, { en: true, isMidChange: true });
            }
            prevEffCapos = curCapos;

            const specs = splitDurationToGP(len, m.Duration, r?.tuplet || 0);
            const bt = new m.Beat();
            bt.duration = specs[0].duration;
            bt.dots = specs[0].dots;
            bt.tupletNumerator = specs[0].tupletNumerator;
            bt.tupletDenominator = specs[0].tupletDenominator;
            bt.isEmpty = false;
            if (barChordId && !chordApplied) {
              bt.chordId = barChordId;
              chordApplied = true;
            }

            const activeStrings = c && Array.isArray(c.f)
              ? c.f.map((f, s) => (f != null ? s : -1)).filter(s => s >= 0)
              : [];

            const curTuning = typeof effectiveTuningAt === 'function'
              ? effectiveTuningAt(trSrc, i, x, { settled: true, timeline: trackTl })
              : rawTuning;
            const prevTuningAtTick = typeof effectiveTuningAt === 'function'
              ? effectiveTuningAt(trSrc, i, x, { excludeAt: true, timeline: trackTl })
              : rawTuning;
            const tuningChangesAtBeat = [];
            if (Array.isArray(b.tuningChanges)) {
              for (const e of b.tuningChanges) {
                const tx = Math.round(e[0]);
                if (tx === x) {
                  tuningChangesAtBeat.push(e);
                } else if (tx > x && tx < nextTlTick) {
                  const prevAtTx = typeof effectiveTuningAt === 'function'
                    ? effectiveTuningAt(trSrc, i, tx, { excludeAt: true, timeline: trackTl })[e[1]]
                    : prevTuningAtTick[e[1]];
                  tuningChangesAtBeat.push([tx, e[1], e[2], e[3] || 0, true, prevAtTx]);
                }
              }
            }

            const nonDeadStrings = activeStrings.filter(s => !c?.fx?.[s]?.dead);
            const tremVals = nonDeadStrings.map(s => c?.fx?.[s]?.tremolo || 0);
            const maxTrem = tremVals.length ? Math.max(...tremVals) : 0;
            const uniformTrem = maxTrem > 0 && tremVals.every(v => v === maxTrem);
            let tremoloMap = null;
            if (maxTrem > 0 && !uniformTrem) {
              tremoloMap = {};
              for (const s of nonDeadStrings) {
                if (c?.fx?.[s]?.tremolo >= 1) tremoloMap[s] = c.fx[s].tremolo;
              }
            }

            const someExplicitTapH = activeStrings.some(str => c?.fx?.[str]?.tapH);
            let harmCapoShiftMap = null;
            for (const s of activeStrings) {
              const rawFretS = c.f[s];
              const fxS = c.fx?.[s] || {};
              if (fxS.dead) continue;
              const openMidiS = curTuning[s] + curCapos[s];
              const isTapHarmS = typeof isStringTapH === 'function'
                ? isStringTapH(c, s)
                : !!(fxS.tapH || (c.tapH && !someExplicitTapH && (fxS.harmonicType || fxS.pitch != null)));
              const isOpenTapProvS = !!(
                fxS.beforeTH?.fret === 0 ||
                fxS.harmonicType === 1 ||
                (fxS.harmonicType === 4 && Number.isFinite(fxS.touch) && Math.abs(fxS.touch - rawFretS) < 1)
              );
              const isFrettedTapAHS = isTapHarmS && !isOpenTapProvS && (
                fxS.harmonicType === 2 ||
                (typeof stoppedHarmonic === 'function'
                  ? stoppedHarmonic(fxS, openMidiS, rawFretS)
                  : (fxS.pitch != null && rawFretS > 0 && !isOpenHarmonicPartial(fxS.pitch - openMidiS, rawFretS)))
              );
              const isOpenNodeHarmS = (isTapHarmS && !isFrettedTapAHS) || (!isTapHarmS && fxS.harmonicType !== 2 && (fxS.harmonicType === 1 || fxS.pitch != null));
              if (isOpenNodeHarmS) {
                const effShift = Math.round((curCapos[s] - headerCapos[s]) + (Number.isFinite(fxS.capoShift) ? fxS.capoShift : 0));
                if (effShift < -14 || effShift > 14) {
                  throw new Error(`Cannot export open harmonic on track "${tr.name}" bar ${i + 1} string ${s + 1}: combined capo shift ${effShift > 0 ? '+' + effShift : effShift} exceeds Guitar Pro's representable -14..+14 range relative to track header capo ${headerCapos[s]}. Adjust track or bar capo before exporting.`);
                }
                if (effShift !== 0) {
                  harmCapoShiftMap ??= {};
                  harmCapoShiftMap[s] = effShift;
                }
              }
            }

            const sfxAtBeat = [];
            if (Array.isArray(b.sfx)) {
              for (const se of b.sfx) {
                const tx = Math.round(se[0]);
                if (tx === x) {
                  sfxAtBeat.push([tx, se[1], se[2] ?? 80, se[3] ?? 0, se[4] ?? 0, gpTick !== x]);
                } else if (tx > x && tx < nextTlTick) {
                  sfxAtBeat.push([tx, se[1], se[2] ?? 80, se[3] ?? 0, se[4] ?? 0, true]);
                }
              }
            }
            const golpeAtStart = sfxAtBeat.find(se => se[1] === 'golpe' && !se[5]);
            if (golpeAtStart && m.GolpeType) {
              bt.golpe = golpeAtStart[3] === 1 ? m.GolpeType.Thumb : m.GolpeType.Finger;
            }

            let snapMap = null;
            let nailClickStrings = null;
            let zoneMap = null;
            for (const s of activeStrings) {
              const fxS = c.fx?.[s];
              if (!fxS || fxS.dead) continue;
              if (fxS.snap) {
                snapMap ??= {};
                snapMap[s] = fxS.accent >= 20 ? 'heavy' : true;
              }
              if (fxS.nailClick) {
                nailClickStrings ??= [];
                nailClickStrings.push(s);
              }
              if (fxS.zone === 'tasto' || fxS.zone === 'bridge' || fxS.zone === 'capo' || fxS.zone === 'nut') {
                zoneMap ??= {};
                zoneMap[s] = fxS.zone;
              }
            }

            const isWrittenRestAt = (barObj, tickX) => {
              if (Array.isArray(barObj.stops) && barObj.stops.includes(tickX)) return true;
              if (!Array.isArray(barObj.rhythm)) return false;
              const sortedR = [...barObj.rhythm].filter(rk => rk && rk.rest && rk.len > 0).sort((a, z) => a.x - z.x);
              for (let ri = 0; ri < sortedR.length; ri++) {
                const rk = sortedR[ri];
                if (!(rk.x <= tickX && rk.x + rk.len > tickX)) continue;
                let spanStart = rk.x;
                let spanEnd = rk.x + rk.len;
                for (let j = ri - 1; j >= 0; j--) {
                  if (Math.abs((sortedR[j].x + sortedR[j].len) - spanStart) <= 2) spanStart = sortedR[j].x;
                  else break;
                }
                for (let j = ri + 1; j < sortedR.length; j++) {
                  if (Math.abs(sortedR[j].x - spanEnd) <= 2) spanEnd = sortedR[j].x + sortedR[j].len;
                  else break;
                }
                if ((spanEnd - spanStart) >= 240) return true;
              }
              return false;
            };
            const isKeepRingRestAt = (barObj, tickX) => !!(
              Array.isArray(barObj.stops) &&
              !barObj.stops.includes(tickX) &&
              Array.isArray(barObj.rhythm) &&
              barObj.rhythm.some(rk => rk && rk.rest && rk.len > 0 && rk.x <= tickX && rk.x + rk.len > tickX)
            );
            const hasActiveFiniteHeld = heldByString.some(h => h && Number.isFinite(h.endAbsTick) && h.endAbsTick > absTick);
            const hasNoteOrTie = activeStrings.length > 0 || !!r?.tie || hasActiveFiniteHeld;
            const isKeepRingRestBeat = !hasNoteOrTie && isKeepRingRestAt(b, x);
            const isWrittenRestBeat = !hasNoteOrTie && !isKeepRingRestBeat && isWrittenRestAt(b, x);
            if (hasNoteOrTie || isWrittenRestBeat) {
              seenNonRestSfxInBar = false;
            } else if (sfxAtBeat.length > 0) {
              seenNonRestSfxInBar = true;
            }
            const needKeepRingOnMainBeat = !hasNoteOrTie && !isKeepRingRestBeat && !sfxAtBeat.length && !isWrittenRestBeat && ((r && !r.rest) || seenNonRestSfxInBar);
            const offsetAnnotations = b.annotations
              ? Object.entries(b.annotations)
                  .map(([k, v]) => [Number(k), String(v || '').trim()])
                  .filter(([tx, v]) => Number.isFinite(tx) && tx > x && tx < nextTlTick && v)
                  .sort((a, z) => a[0] - z[0])
              : [];

            // Detect mixed grace placement (some strings onBeat, some beforeBeat) so per-string placement round-trips
            let mixedOnBeatGraceStrings = null;
            if (activeStrings.length > 1) {
              const gAll = activeStrings.filter(s => c.fx?.[s]?.grace && Number.isInteger(c.fx[s].grace.fret) && !c.fx[s].dead);
              const gOn = gAll.filter(s => c.fx[s].grace.placement === 'onBeat');
              if (gOn.length > 0 && gOn.length < gAll.length) {
                mixedOnBeatGraceStrings = gOn;
              }
            }

            const textStr = makeBeatText(b, x, c, capoAnno, {
              singleString: activeStrings.length === 1,
              tremoloMap,
              harmCapoShiftMap,
              snapMap,
              nailClickStrings,
              zoneMap,
              sfxList: sfxAtBeat.length ? sfxAtBeat : null,
              sfxRest: !!(sfxAtBeat.length && isWrittenRestBeat),
              sfxKeepRing: needKeepRingOnMainBeat,
              sfxKeepRingRest: isKeepRingRestBeat,
              onBeatGraceStrings: mixedOnBeatGraceStrings,
              offsetAnnotations: offsetAnnotations.length ? offsetAnnotations : null,
              tuningChanges: tuningChangesAtBeat,
              tuningCarry: (i === 0 && x === 0 && Array.isArray(trSrc.tuningCarry) && trSrc.tuningCarry.length) ? trSrc.tuningCarry : null,
              prevTuning: prevTuningAtTick
            });
            if (textStr) bt.text = textStr;

            if (activeStrings.length) {
              // Emit a native GP7 grace beat when any note in this beat carries fx.grace
              // (skip if competing with an incoming slide or H/P link on the same string).
              const graceStrings = activeStrings.filter(s => {
                const fx = c.fx?.[s];
                const gr = fx?.grace;
                if (!gr || !Number.isInteger(gr.fret) || fx?.dead) return false;
                if (fx.glideIn || fx.link === 'hammer' || fx.link === 'pull') return false;
                const prevN = prevNoteByString[s];
                if (prevN && (prevN.slideOutType === m.SlideOutType.Shift || prevN.slideOutType === m.SlideOutType.Legato)) return false;
                return true;
              });
              if (graceStrings.length && m.GraceType) {
                const gbt = new m.Beat();
                const minTicks = Math.min(...graceStrings.map(s => Number(c.fx[s].grace.durTicks) || 120));
                const anyOnBeat = graceStrings.some(s => c.fx[s].grace.placement === 'onBeat');
                gbt.duration = minTicks <= 90 ? m.Duration.ThirtySecond : minTicks <= 150 ? m.Duration.Sixteenth : m.Duration.Eighth;
                gbt.graceType = anyOnBeat ? m.GraceType.OnBeat : m.GraceType.BeforeBeat;
                gbt.isEmpty = false;
                gbt.dynamics = velToDynamic(Math.round((c.v || 76) * 0.85), m.DynamicValue);
                for (const s of graceStrings) {
                  const gr = c.fx[s].grace;
                  const capoDelta = curCapos[s] - headerCapos[s];
                  const gn = new m.Note();
                  gn.string = 6 - s;
                  gn.fret = uClamp(Math.round(gr.fret + capoDelta), 0, 36);
                  if (gr.kind === 'slide') gn.slideOutType = m.SlideOutType.Legato;
                  else if (gr.kind === 'hp' || !gr.kind) gn.isHammerPullOrigin = true;
                  gbt.addNote(gn);
                }
                voice.addBeat(gbt);
              }

              bt.dynamics = velToDynamic(c.v, m.DynamicValue);
              if (c.roll >= 2 && c.roll <= 5 && m.Rasgueado) {
                bt.rasgueado = c.roll === 2 ? m.Rasgueado.Mi
                  : c.roll === 3 ? m.Rasgueado.AmiTriplet
                  : c.roll === 4 ? m.Rasgueado.Eami
                  : m.Rasgueado.Eamii;
              }
              if (maxTrem >= 1 && m.TremoloPickingEffect) {
                const tp = new m.TremoloPickingEffect();
                tp.marks = uClamp(maxTrem, 1, 3);
                bt.tremoloPicking = tp;
              }
              const pitchedStrings = activeStrings.filter(s => !c.fx?.[s]?.dead);
              const arpDir = pitchedStrings.length > 1 && (c.arpeggio === 'down' || c.arpeggio === 'up') ? c.arpeggio : null;
              const brushMode = !c.arpeggio && (c.mode === 'down' || c.mode === 'up') ? c.mode : null;
              if (activeStrings.length > 1 && (arpDir || brushMode)) {
                if (arpDir) {
                  bt.brushType = arpDir === 'up' ? m.BrushType.ArpeggioUp : m.BrushType.ArpeggioDown;
                  if (c.brushTicks > 0) {
                    bt.brushDuration = Math.round(c.brushTicks);
                  } else if (c.spread > 0 && Math.abs(c.spread - 0.098) > 0.015) {
                    bt.brushDuration = uClamp(Math.round(c.spread * (curBpm / 60) * 960), 66, 960);
                  }
                } else if (c.brushTicks > 0) {
                  bt.brushType = brushMode === 'up' ? m.BrushType.BrushUp : m.BrushType.BrushDown;
                  bt.brushDuration = Math.round(c.brushTicks);
                } else if (c.spread > 0) {
                  bt.brushType = brushMode === 'up' ? m.BrushType.ArpeggioUp : m.BrushType.ArpeggioDown;
                  if (Math.abs(c.spread - 0.098) > 0.015) {
                    bt.brushDuration = uClamp(Math.round(c.spread * (curBpm / 60) * 960), 66, 960);
                  }
                } else {
                  bt.brushType = brushMode === 'up' ? m.BrushType.BrushUp : m.BrushType.BrushDown;
                }
              }
              if (c.slap || c.boardSlap) bt.slap = true;
              if (c.mode === 'mute') bt.isPalmMute = true;

              const colHasNeckVib = !!(c.neckVib || activeStrings.some(str => c.fx?.[str]?.neckVib));
              const curBeatTies = [];

              for (const s of activeStrings) {
                const rawFret = c.f[s];
                const fx = c.fx?.[s] || {};
                const openMidiAtBeat = curTuning[s] + curCapos[s];
                const isTapHarm = typeof isStringTapH === 'function'
                  ? isStringTapH(c, s)
                  : !!(fx.tapH || (c.tapH && !someExplicitTapH && (fx.harmonicType || fx.pitch != null)));
                const isOpenTapProvenance = !!(
                  fx.beforeTH?.fret === 0 ||
                  fx.harmonicType === 1 ||
                  (fx.harmonicType === 4 && Number.isFinite(fx.touch) && Math.abs(fx.touch - rawFret) < 1)
                );
                const isFrettedTapAH = isTapHarm && !isOpenTapProvenance && (
                  fx.harmonicType === 2 ||
                  (typeof stoppedHarmonic === 'function'
                    ? stoppedHarmonic(fx, openMidiAtBeat, rawFret)
                    : (fx.pitch != null && rawFret > 0 && !isOpenHarmonicPartial(fx.pitch - openMidiAtBeat, rawFret)))
                );
                // Offset fret by mid-song capo delta relative to track header; preserve physical harmonic nodes & TAB frets across mid-song peg detuning
                const capoDelta = curCapos[s] - headerCapos[s];
                const isOpenNodeHarm = (isTapHarm && !isFrettedTapAH) || (!isTapHarm && fx.harmonicType !== 2 && (fx.harmonicType === 1 || fx.pitch != null));
                const exportFret = isOpenNodeHarm ? rawFret : uClamp(Math.round(rawFret + capoDelta), 0, 36);

                const note = new m.Note();
                note.string = 6 - s;
                note.fret = exportFret;
                if (fx.dead) note.isDead = true;
                if (fx.mute || c.mode === 'mute') note.isPalmMute = true;
                if (fx.short) note.isStaccato = true;
                if (fx.writtenRing || fx.len === 0) note.isLetRing = true;
                if (fx.wideVib) note.vibrato = m.VibratoType.Wide;
                else if (fx.vib || fx.neckVib || colHasNeckVib) note.vibrato = m.VibratoType.Slight;
                if (fx.accent < -5) note.isGhost = true;
                else if (fx.accent >= 20) note.accentuated = m.AccentuationType.Heavy;
                else if (fx.accent > 5) note.accentuated = m.AccentuationType.Normal;
                else if (fx.snap) note.accentuated = m.AccentuationType.Heavy;
                if (Number.isInteger(fx.finger) && fx.finger >= 0 && fx.finger <= 4) note.leftHandFinger = fx.finger;
                if (Number.isInteger(fx.rhFinger) && fx.rhFinger >= 0 && fx.rhFinger <= 4) note.rightHandFinger = fx.rhFinger;

                // Harmonics (Natural, Artificial, Open-String Tap, Fretted Tap Artificial)
                if (isTapHarm) {
                  note.harmonicType = m.HarmonicType.Tap;
                  if (isFrettedTapAH) {
                    note.fret = exportFret;
                    note.harmonicValue = harmonicOffsetForPitch(fx.pitch, openMidiAtBeat + rawFret, fx.touch, rawFret);
                  } else {
                    note.fret = 0;
                    note.harmonicValue = fx.touch || rawFret || 12;
                  }
                } else if (fx.harmonicType === 2) {
                  note.harmonicType = m.HarmonicType.Artificial;
                  note.harmonicValue = harmonicOffsetForPitch(fx.pitch, openMidiAtBeat + rawFret, fx.touch, rawFret);
                } else if (fx.harmonicType === 1 || fx.pitch != null) {
                  note.harmonicType = m.HarmonicType.Natural;
                  note.harmonicValue = fx.verifyNode ? 12 : (fx.touch ?? exportFret);
                }

                // Bends (fit arbitrary Genmu curves to alphaTab <=4-point standard GPIF bends)
                if (Array.isArray(fx.bend) && fx.bend.length >= 2 && m.BendPoint) {
                  const fittedBend = fitGpBend(fx.bend);
                  for (const [off, val] of fittedBend.points) {
                    note.addBendPoint(new m.BendPoint(off, val));
                  }
                }

                // Slides
                if (fx.entry < 0) note.slideInType = m.SlideInType.IntoFromBelow;
                else if (fx.entry > 0) note.slideInType = m.SlideInType.IntoFromAbove;

                if (fx.exit) {
                  note.slideOutType = fx.slide < 0 ? m.SlideOutType.OutDown : m.SlideOutType.OutUp;
                } else if (fx.slide) {
                  note.slideOutType = fx.slideLegato ? m.SlideOutType.Legato : m.SlideOutType.Shift;
                }

                // Legato (H/P sets isHammerPullOrigin on previous note of same string)
                if (fx.link === 'tap') {
                  note.isLeftHandTapped = true;
                } else if ((fx.link === 'hammer' || fx.link === 'pull') && prevNoteByString[s]) {
                  prevNoteByString[s].isHammerPullOrigin = true;
                }

                bt.addNote(note);
                prevNoteByString[s] = note;
                const fullWrittenLen = fx.len != null ? fx.len : (r?.len || len);
                const tieInfo = {
                  s,
                  fret: note.fret,
                  endAbsTick: fullWrittenLen > 0 ? absTick + fullWrittenLen : Infinity
                };
                heldByString[s] = tieInfo;
                curBeatTies.push(tieInfo);
              }
              // Keep unexpired finite per-string sustains alive across companion-string attacks
              const activeSet = new Set(activeStrings);
              for (let hs = 0; hs < 6; hs++) {
                if (activeSet.has(hs)) continue;
                const h = heldByString[hs];
                if (!h || !Number.isFinite(h.endAbsTick) || h.endAbsTick <= absTick) continue;
                const tieNote = new m.Note();
                tieNote.string = 6 - hs;
                tieNote.fret = h.fret;
                tieNote.isTieDestination = true;
                const prevN = prevNoteByString[hs];
                if (prevN && prevN.slideOutType && prevN.slideOutType !== m.SlideOutType.None) {
                  tieNote.slideOutType = prevN.slideOutType;
                  prevN.slideOutType = m.SlideOutType.None;
                }
                bt.addNote(tieNote);
                prevNoteByString[hs] = tieNote;
              }
              lastBeatTies = curBeatTies;
            } else if (r?.tie || hasActiveFiniteHeld) {
              // Native GP tie continuation (intra-bar, cross-bar, multi-voice over rest, or mid-beat marker split)
              const finiteHeld = heldByString.filter(h => h && Number.isFinite(h.endAbsTick) && h.endAbsTick > absTick);
              const anyLastBeatExpired = lastBeatTies.some(h => Number.isFinite(h.endAbsTick) && h.endAbsTick <= absTick);
              const tieTargets = finiteHeld.length ? finiteHeld : ((r?.tie && !anyLastBeatExpired) ? lastBeatTies : []);
              for (const h of tieTargets) {
                const note = new m.Note();
                note.string = 6 - h.s;
                note.fret = h.fret;
                note.isTieDestination = true;
                const prevN = prevNoteByString[h.s];
                if (prevN && prevN.slideOutType && prevN.slideOutType !== m.SlideOutType.None) {
                  note.slideOutType = prevN.slideOutType;
                  prevN.slideOutType = m.SlideOutType.None;
                }
                bt.addNote(note);
                prevNoteByString[h.s] = note;
                if (r?.tie && heldByString[h.s] && Number.isFinite(heldByString[h.s].endAbsTick)) {
                  heldByString[h.s].endAbsTick = Math.max(heldByString[h.s].endAbsTick, absTick + len);
                }
              }
            } else {
              // Rest beat
              lastBeatTies = [];
              for (let s = 0; s < 6; s++) {
                if (heldByString[s] && heldByString[s].endAbsTick <= absTick) heldByString[s] = null;
              }
            }

            voice.addBeat(bt);

            if (specs.length > 1) {
              if (bt.notes.length) {
                const subBeatStarts = [absTick];
                for (let si = 0; si < specs.length - 1; si++) {
                  subBeatStarts.push(subBeatStarts[si] + specs[si].ticks);
                }
                const lastActiveSi = new Map();
                const deferredSlides = new Map();
                for (const origN of bt.notes) {
                  const hs = 6 - origN.string;
                  const h = heldByString[hs];
                  let lastSi = 0;
                  for (let si = 1; si < specs.length; si++) {
                    if (!h || !Number.isFinite(h.endAbsTick) || h.endAbsTick > subBeatStarts[si]) {
                      lastSi = si;
                    }
                  }
                  lastActiveSi.set(origN.string, lastSi);
                  if (lastSi > 0 && origN.slideOutType && origN.slideOutType !== m.SlideOutType.None) {
                    deferredSlides.set(origN.string, origN.slideOutType);
                    origN.slideOutType = m.SlideOutType.None;
                  }
                }
                for (let si = 1; si < specs.length; si++) {
                  const tb = new m.Beat();
                  tb.duration = specs[si].duration;
                  tb.dots = specs[si].dots;
                  tb.tupletNumerator = specs[si].tupletNumerator;
                  tb.tupletDenominator = specs[si].tupletDenominator;
                  tb.isEmpty = false;
                  for (const origN of bt.notes) {
                    if ((lastActiveSi.get(origN.string) || 0) < si) continue;
                    const tn = new m.Note();
                    tn.string = origN.string;
                    tn.fret = origN.fret;
                    tn.isTieDestination = true;
                    if (si === lastActiveSi.get(origN.string) && deferredSlides.has(origN.string)) {
                      tn.slideOutType = deferredSlides.get(origN.string);
                    }
                    tb.addNote(tn);
                    prevNoteByString[6 - origN.string] = tn;
                  }
                  voice.addBeat(tb);
                }
              } else {
                const keepRingCont = !!((sfxAtBeat.length && !isWrittenRestBeat) || needKeepRingOnMainBeat);
                for (let si = 1; si < specs.length; si++) {
                  const rb = new m.Beat();
                  rb.duration = specs[si].duration;
                  rb.dots = specs[si].dots;
                  rb.tupletNumerator = specs[si].tupletNumerator;
                  rb.tupletDenominator = specs[si].tupletDenominator;
                  rb.isEmpty = false;
                  if (isKeepRingRestBeat) rb.text = '[续休]';
                  else if (keepRingCont) rb.text = '[续响]';
                  voice.addBeat(rb);
                }
                lastBeatTies = [];
              }
            }

            if (gap >= 15) {
              const hasDisplacedStandaloneSfxInGap = sfxAtBeat.some(se =>
                se[5] && se[0] >= x + len && se[0] < nextTlTick && !isWrittenRestAt(b, se[0])
              );
              const keepRingGap = (!bt.notes.length && !!((sfxAtBeat.length && !isWrittenRestBeat) || needKeepRingOnMainBeat)) || hasDisplacedStandaloneSfxInGap;
              const gapSpecs = splitDurationToGP(gap, m.Duration);
              let gapCursor = x + len;
              let lastGapHadNotes = false;
              for (const gs of gapSpecs) {
                const rb = new m.Beat();
                rb.duration = gs.duration;
                rb.dots = gs.dots;
                rb.tupletNumerator = gs.tupletNumerator;
                rb.tupletDenominator = gs.tupletDenominator;
                rb.isEmpty = false;
                const gapAbsTick = absBarStart + gapCursor;
                const gapHeld = heldByString.filter(h => h && Number.isFinite(h.endAbsTick) && h.endAbsTick > gapAbsTick);
                if (gapHeld.length) {
                  for (const h of gapHeld) {
                    const tn = new m.Note();
                    tn.string = 6 - h.s;
                    tn.fret = h.fret;
                    tn.isTieDestination = true;
                    const prevN = prevNoteByString[h.s];
                    if (prevN && prevN.slideOutType && prevN.slideOutType !== m.SlideOutType.None) {
                      tn.slideOutType = prevN.slideOutType;
                      prevN.slideOutType = m.SlideOutType.None;
                    }
                    rb.addNote(tn);
                    prevNoteByString[h.s] = tn;
                  }
                  lastGapHadNotes = true;
                } else {
                  if (isKeepRingRestAt(b, gapCursor)) rb.text = '[续休]';
                  else if (keepRingGap && !isWrittenRestAt(b, gapCursor)) rb.text = '[续响]';
                  lastGapHadNotes = false;
                }
                voice.addBeat(rb);
                gpTick += gs.ticks;
                gapCursor += gs.ticks;
              }
              if (!lastGapHadNotes) lastBeatTies = [];
            }
            for (const sp of specs) gpTick += sp.ticks;
          }
        }

        bar.addVoice(voice);
        st.addBar(bar);
        absBarStart += (b.len || 3840);
      }

      score.addTrack(tr);

      // Preserve inline acoustic body-hits as a companion percussion track when no dedicated percussion track exists
      if (!hasDedicatedPerc && hasInlineHits) {
        inlineBodyTracksToAdd.push({
          name: 'Guitar Body Percussion',
          bars,
          pmBass: !!trSrc.pmBass,
          volume: trSrc.hitVolume ?? 74,
          pan: 0,
          mute: false
        });
      }
    }

    for (const extra of inlineBodyTracksToAdd) {
      score.addTrack(buildPercussionTrack(
        at, m, extra.name, extra.bars, masterBars,
        extra.pmBass, extra.volume, extra.pan, extra.mute, true
      ));
    }

    score.finish(settings);
    return { score, settings };
  }

  function exportGP(project) {
    const at = getAlphaTab();
    if (!at?.exporter?.Gp7Exporter) {
      throw new Error('alphaTab Gp7Exporter is unavailable in this environment.');
    }
    if (typeof syncActiveTrack === 'function' && project?.tracks) syncActiveTrack(project);
    const warnings = inspectGpExportWarnings(project);
    const { score, settings } = buildAlphaTabScore(project, at);
    const exporter = new at.exporter.Gp7Exporter();
    const bytes = exporter.export(score, settings);
    return { bytes, warnings };
  }

  function exportGPBytes(project) {
    return exportGP(project).bytes;
  }

  function exportGPBlob(project) {
    const { bytes, warnings } = exportGP(project);
    return {
      blob: new Blob([bytes], { type: 'application/octet-stream' }),
      bytes,
      warnings
    };
  }

  if (typeof window !== 'undefined') {
    window.fitGpBend = fitGpBend;
    window.inspectGpExportWarnings = inspectGpExportWarnings;
    window.exportGP = exportGP;
    window.exportGPBytes = exportGPBytes;
    window.exportGPBlob = exportGPBlob;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.fitGpBend = fitGpBend;
    globalThis.inspectGpExportWarnings = inspectGpExportWarnings;
    globalThis.exportGP = exportGP;
    globalThis.exportGPBytes = exportGPBytes;
    globalThis.exportGPBlob = exportGPBlob;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { fitGpBend, inspectGpExportWarnings, exportGP, exportGPBytes, exportGPBlob };
  }
})();
