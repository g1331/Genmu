/* Genmu Score Engraver — Standard Staff, Rhythm Beams, TAB & Percussion Staff */
;(function (global) {
  'use strict';
  const E = (global.__genmuEngraver = global.__genmuEngraver || {});
  const {
    DIATONIC_MAP, PERC_LANES,
    _clamp, _std, _pitch, _pitchOctave, _shapes, _hasPitch, _pitchedMute,
    _hasMute, _isDeadStroke, _boardStroke, _octaveHarmonic, _isStringRightTap,
    _columnRightTapStrings, _isWholeColumnRightTap, _isStringTapH,
    _effectiveTuningAt, _formatTuningChangeLabel, _isEn, _effectiveCapoAt,
    _isUniformCapo, _caposEqual, _formatCapoLabel, estimateTextWidth,
    _inferredValue, _cleanUserBeatText, _inspectRhythm, _scoreBeats,
    _linkType, isValidLegatoSlur, create2DPacker, noteDurationMeta,
    analyzePolyphonicBar, trackStringNote, trackNearby,
    _findPrevSoundingForTie,
    svgEl, svgPath, svgText,
    drawCapoStringDots, computeHarmonicTapInfo, drawDiamondFret,
    drawSmallHarmDiamond, drawMiniStrumArrow, drawVibratoWave,
    computeBeatHarmonicBadge,
  } = E;

  // ------------------------------------------------------------------------
  // Musical Primitives: Treble Clef, Standard Staff Math, Chord Boxes, Rests
  // ------------------------------------------------------------------------
  function midiToTreble(soundingMidi) {
    // Guitar is written 1 octave higher than sounding pitch (treble 8vb)
    const written = soundingMidi + 12;
    const pc = ((written % 12) + 12) % 12;
    const oct = Math.floor(written / 12) - 1;
    const [step, acc] = DIATONIC_MAP[pc];
    // E4 (bottom line of treble staff) = 4*7 + 2 = 30; F5 (top line) = 38
    return { diat: oct * 7 + step, acc };
  }

  function drawTrebleClef(parent, x, staffTop, gap, color) {
    // Clean geometric vector G-clef scaled to 5-line staff height (4 * gap)
    const h = gap * 4;
    const s = h / 34;
    const g = svgEl(parent, 'g', {
      transform: `translate(${x.toFixed(1)} ${(staffTop - 9 * s).toFixed(1)}) scale(${s.toFixed(3)})`,
      'aria-hidden': 'true'
    });
    // Graceful treble clef loop & tail
    svgPath(g,
      'M 10 47 C 5 49 2 45 4 41 C 6 38 11 39 11 43 C 11 46 8 47 7 46 ' +
      'M 11 43 C 14 35 12 10 12 3 C 12 -2 17 -4 18 2 C 19 9 11 16 6 22 ' +
      'C 1 28 1 35 7 37 C 14 39 19 33 17 27 C 15 22 9 21 6 25 C 4 28 6 33 10 33',
      color, 1.9
    );
    // 8vb indicator below clef (guitar sounds one octave lower)
    svgText(g, 9.5, 56, '8', color, 9.5, 'middle', 700, { 'font-style': 'italic' });
  }

  function drawTimeSig(parent, x, topY, spanH, n, d, pal) {
    const midY = topY + spanH / 2;
    const fontSize = Math.min(18, Math.max(13, spanH * 0.48));
    svgText(parent, x, midY - fontSize * 0.26, n, pal.barline, fontSize, 'middle', 800, {
      'font-family': 'Georgia, "Times New Roman", serif'
    });
    svgText(parent, x, midY + fontSize * 1.0, d, pal.barline, fontSize, 'middle', 800, {
      'font-family': 'Georgia, "Times New Roman", serif'
    });
  }

  function drawChordDiagram(parent, cx, topY, name, pal) {
    const map = _shapes();
    const spec = map[name];
    // Always draw chord name cleanly with generous air above nut/mute markers
    svgText(parent, cx, topY + 9.5, name, pal.ink, 11.5, 'middle', 700);
    if (!spec || spec.length !== 6) return;
    // spec is low-to-high string order (e.g. C = 'x32010')
    const frets = [...spec].map(ch => (ch === 'x' || ch === 'X' ? null : Number(ch)));
    const played = frets.filter(v => v != null && v > 0);
    const maxF = played.length ? Math.max(...played) : 0;
    const minF = played.length ? Math.min(...played) : 0;
    const baseFret = maxF > 4 ? minF : 1;

    const w = 26, h = 22;
    const x0 = cx - w / 2;
    const y0 = topY + 26;
    const sGap = w / 5;
    const fGap = h / 4;

    const g = svgEl(parent, 'g', { class: 'scChordBox' });
    // Nut or fret indicator
    if (baseFret === 1) {
      svgEl(g, 'rect', { x: x0 - 0.5, y: y0 - 1.2, width: w + 1, height: 2.4, fill: pal.ink });
    } else {
      svgText(g, x0 - 4, y0 + fGap * 0.8, baseFret + 'fr', pal.muted, 7.5, 'end', 600);
      svgPath(g, `M ${x0} ${y0} H ${x0 + w}`, pal.staff, 0.9);
    }
    // Fret horizontal lines
    for (let f = 1; f <= 4; f++) {
      svgPath(g, `M ${x0} ${y0 + f * fGap} H ${x0 + w}`, pal.staff, 0.7);
    }
    // 6 string vertical lines + open/mute/finger dots
    for (let s = 0; s < 6; s++) {
      const sx = x0 + s * sGap;
      svgPath(g, `M ${sx} ${y0} V ${y0 + h}`, pal.staff, 0.7);
      const val = frets[s];
      if (val == null) {
        svgText(g, sx, y0 - 3.5, '×', pal.muted, 8, 'middle', 700);
      } else if (val === 0) {
        svgEl(g, 'circle', { cx: sx, cy: y0 - 5.2, r: 2.1, fill: 'none', stroke: pal.ink, 'stroke-width': 0.95 });
      } else {
        const rel = val - baseFret + 1;
        if (rel >= 1 && rel <= 4) {
          svgEl(g, 'circle', { cx: sx, cy: y0 + (rel - 0.5) * fGap, r: 2.5, fill: pal.ink });
        }
      }
    }
  }

  function drawRestSymbol(parent, x, y, den, color) {
    const g = svgEl(parent, 'g', { transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` });
    if (den <= 2) {
      svgPath(g, 'M -7 0 H 7', color, 1.0);
      svgEl(g, 'rect', { x: -4.5, y: den === 1 ? 0 : -4.2, width: 9, height: 4.2, fill: color });
    } else if (den === 4) {
      svgEl(g, 'path', {
        d: 'M -3.5 -10 L 3.5 -3 Q -1.8 0.5 2.8 4.8 Q -3.2 3 -0.8 10 Q -8.2 3.2 0 1.8 L -3.5 -2.6 L 0 -6 Z',
        fill: color
      });
    } else {
      const n = Math.min(4, Math.max(1, Math.round(Math.log2(den)) - 2));
      const top = -2.8 * (n - 1);
      svgPath(g, `M ${3.5 + n} ${top - 4.5} L -1 ${top + n * 5.2 + 2}`, color, 1.45);
      for (let l = 0; l < n; l++) {
        const dx = -l * 1.4;
        const dy = top + l * 5.2 - 2.5;
        svgPath(g, `M ${dx - 2.5} ${dy} q 3.5 2.6 7 -1.8`, color, 1.2);
        svgEl(g, 'circle', { cx: dx - 2.5, cy: dy - 0.8, r: 1.85, fill: color });
      }
    }
  }

  function drawBarlines(parent, x, topY, botY, opts, pal) {
    const h = botY - topY;
    const mid = topY + h / 2;
    const dotOff = Math.max(7, Math.min(13, h * 0.16));
    if (opts.repeatStart) {
      svgEl(parent, 'rect', { x: x - 0.5, y: topY, width: 3.2, height: h, fill: pal.barline });
      svgPath(parent, `M ${x + 5.2} ${topY} V ${botY}`, pal.barline, 1.1);
      svgEl(parent, 'circle', { cx: x + 9.2, cy: mid - dotOff, r: 1.8, fill: pal.barline });
      svgEl(parent, 'circle', { cx: x + 9.2, cy: mid + dotOff, r: 1.8, fill: pal.barline });
    } else if (opts.repeatEnd) {
      svgEl(parent, 'rect', { x: x - 2.7, y: topY, width: 3.2, height: h, fill: pal.barline });
      svgPath(parent, `M ${x - 5.2} ${topY} V ${botY}`, pal.barline, 1.1);
      svgEl(parent, 'circle', { cx: x - 9.2, cy: mid - dotOff, r: 1.8, fill: pal.barline });
      svgEl(parent, 'circle', { cx: x - 9.2, cy: mid + dotOff, r: 1.8, fill: pal.barline });
      if (opts.repeatCount && opts.repeatCount > 2) {
        svgText(parent, x - 3, topY - 5, '×' + opts.repeatCount, pal.teal, 10, 'end', 700);
      }
    } else if (opts.isFinal) {
      svgPath(parent, `M ${x - 4.8} ${topY} V ${botY}`, pal.barline, 1.1);
      svgEl(parent, 'rect', { x: x - 2.2, y: topY, width: 2.8, height: h, fill: pal.barline });
    } else {
      svgPath(parent, `M ${x} ${topY} V ${botY}`, pal.barline, opts.heavy ? 1.5 : 1.05);
    }
  }

  function drawGrandBrace(parent, x, topY, botY, pal) {
    const midY = (topY + botY) / 2;
    const d = `M ${x} ${topY} C ${x - 10} ${topY + 12}, ${x - 2} ${midY - 12}, ${x - 11} ${midY} ` +
      `C ${x - 2} ${midY + 12}, ${x - 10} ${botY - 12}, ${x} ${botY}`;
    svgPath(parent, d, pal.barline, 2.0);
    svgPath(parent, `M ${x + 3} ${topY} V ${botY}`, pal.barline, 1.6);
  }


  // ------------------------------------------------------------------------
  // Rhythm Stems & Beams Below (or Above for Dual-Voice) TAB / Percussion Staff
  // ------------------------------------------------------------------------
  function drawRhythmStemsAndBeams(parent, bar, items, stemTop, stemBot, pal, dir = 'down', barLeft = null, drawStemTie = false) {
    const isUp = dir === 'up';
    const isEn = _isEn();
    const written = items.filter(e => !e.emptySlot || e.missing);
    const groupUnit = (3840 / (bar.d || 4)) * (bar.n > 3 && bar.n % 3 === 0 && bar.d === 8 ? 3 : 1);
    const beamItems = written.filter(e => !e.missing);

    const canConnect = (p, q, level) =>
      p && q && !p.rest && !q.rest && !p.emptySlot && !q.emptySlot &&
      Math.min(p.flags || 0, q.flags || 0) >= level &&
      Math.floor(p.x / groupUnit) === Math.floor(q.x / groupUnit);

    let tupletSkipUntil = -1;
    for (let j = 0; j < beamItems.length; j++) {
      const e = beamItems[j];
      const cx = e.cx;
      const pre = beamItems[j - 1];
      const post = beamItems[j + 1];
      const col = e.tie ? pal.teal : pal.ink;

      if (e.rest) {
        drawRestSymbol(parent, cx, (stemTop + stemBot) / 2, e.den || 4, pal.accent);
        for (let d = 0; d < (e.dots || 0); d++) {
          svgEl(parent, 'circle', { cx: cx + 7.5 + d * 3.5, cy: (stemTop + stemBot) / 2, r: 1.5, fill: pal.accent });
        }
        continue;
      }

      const den = e.den || 4;
      const beamY = isUp ? stemTop : stemBot;
      const rootY = isUp ? stemBot : stemTop;
      const beamStep = isUp ? 4.2 : -4.5;

      // Stem heights: whole = no stem (draw subtle hollow oval on whole-note ties); half = short stem; <= quarter = full stem
      if (den === 1 && e.tie) {
        svgEl(parent, 'ellipse', {
          cx, cy: (stemTop + stemBot) / 2, rx: 4.8, ry: 3.1,
          fill: pal.bg, stroke: pal.teal, 'stroke-width': 1.45, class: 'scTieOval'
        });
      } else if (den === 2) {
        const shortRoot = isUp ? stemBot - 6 : stemTop + 7;
        svgPath(parent, `M ${cx} ${shortRoot} V ${beamY}`, col, 1.2);
      } else if (den >= 4) {
        svgPath(parent, `M ${cx} ${rootY} V ${beamY}`, col, 1.25);
      }

      // Tremolo picking slashes (1 = 8th, 2 = 16th, 3 = 32nd) on TAB stem (voice-scoped in dual-voice bars)
      const tremCol = e.c;
      if (tremCol && !e.rest && !e.tie) {
        let tremMarks = 0;
        const strs = Array.isArray(e.voiceStrings) && e.voiceStrings.length ? e.voiceStrings : [0, 1, 2, 3, 4, 5];
        for (const s of strs) {
          if (tremCol.f?.[s] == null || tremCol.fx?.[s]?.dead) continue;
          const tmVal = tremCol.fx?.[s]?.tremolo || 0;
          if (tmVal > tremMarks) tremMarks = tmVal;
        }
        if (tremMarks >= 1) {
          const flCount = e.flags || 0;
          const midY = den === 1
            ? (stemTop + stemBot) / 2
            : isUp
              ? Math.min(stemBot - 5, stemTop + 8 + flCount * 3.5)
              : Math.max(stemTop + 6, (stemTop + stemBot) / 2 - flCount * 2.2);
          const stepY = 3.6;
          const startY = midY - ((tremMarks - 1) * stepY) / 2;
          for (let ti = 0; ti < tremMarks; ti++) {
            const sy = startY + ti * stepY;
            svgPath(parent, `M ${(cx - 4.8).toFixed(1)} ${(sy + 2.2).toFixed(1)} L ${(cx + 4.8).toFixed(1)} ${(sy - 2.2).toFixed(1)}`, col, 1.75, { class: 'scTremoloSlash' });
          }
        }
      }

      // Stem-level tie arc only when TAB staff does not already engrave per-string ties (e.g. percussion)
      if (e.tie && drawStemTie) {
        const my = isUp ? stemBot + 2 : stemTop - 2;
        if (pre) {
          const x1 = pre.cx + 3;
          const x2 = cx - 3;
          svgPath(parent, `M ${x1} ${my} Q ${(x1 + x2) / 2} ${my + (isUp ? 7.5 : -7.5)} ${x2} ${my}`, pal.teal, 1.55, { class: 'scTieArc' });
        } else {
          const x1 = barLeft != null ? Math.max(barLeft + 1, cx - 20) : (cx - 16);
          const x2 = cx - 3.5;
          svgPath(parent, `M ${x1} ${my + (isUp ? 4 : -4)} Q ${(x1 + x2) / 2} ${my + (isUp ? 8 : -8)} ${x2} ${my}`, pal.teal, 1.55, { class: 'scTieArc' });
        }
      }

      // Beams / flags at outer tip of stem
      const flags = e.flags || 0;
      for (let layer = 1; layer <= flags; layer++) {
        const by = beamY + (layer - 1) * beamStep;
        if (canConnect(e, post, layer)) {
          svgPath(parent, `M ${cx} ${by} H ${post.cx}`, col, 2.5, { 'stroke-linecap': 'butt' });
        } else if (!canConnect(pre, e, layer)) {
          if (canConnect(pre, e, 1) || canConnect(e, post, 1)) {
            const stub = canConnect(e, post, 1) ? 7.5 : -7.5;
            svgPath(parent, `M ${cx} ${by} h ${stub}`, col, 2.5, { 'stroke-linecap': 'butt' });
          } else {
            const fDir = isUp ? 1 : -1;
            svgPath(parent, `M ${cx} ${by} c 2 ${4 * fDir} 8 ${5 * fDir} 6.5 ${11 * fDir}`, col, 1.65);
          }
        }
      }

      // Augmentation dots (guard against orphan dots on stemless whole notes!)
      if (den >= 2) {
        for (let d = 0; d < (e.dots || 0); d++) {
          svgEl(parent, 'circle', { cx: cx + 5.5 + d * 3.8, cy: isUp ? stemBot - 2 : stemBot - 3, r: 1.5, fill: col });
        }
      }

      // Tuplet bracket & number (consume full contiguous tuplet group so quarter-triplets never emit an orphan 2nd '3'!)
      if (!isUp && e.tuplet > 1 && j > tupletSkipUntil) {
        let endIdx = j;
        while (endIdx + 1 < beamItems.length && (endIdx - j + 1) < e.tuplet && beamItems[endIdx + 1].tuplet === e.tuplet) {
          endIdx++;
        }
        tupletSkipUntil = endIdx;
        const last = beamItems[endIdx];
        const lx = cx - 4;
        const rx = (last ? last.cx : cx) + 4;
        const ty = stemBot + 9;
        if (rx - lx > 10) {
          const mid = (lx + rx) / 2;
          svgPath(parent, `M ${lx} ${ty - 3} V ${ty} H ${mid - 6} M ${mid + 6} ${ty} H ${rx} V ${ty - 3}`, pal.teal, 0.9);
          svgText(parent, mid, ty + 3, e.tuplet, pal.teal, 9.5, 'middle', 700);
        } else {
          svgText(parent, cx, ty + 3, e.tuplet, pal.teal, 9.5, 'middle', 700);
        }
      }
    }

    // Missing beat warning markers
    if (!isUp) {
      for (const e of written) {
        if (!e.missing) continue;
        const bw = isEn ? 26 : 18;
        svgEl(parent, 'rect', {
          x: e.cx - bw / 2,
          y: stemTop + 2,
          width: bw,
          height: 18,
          rx: 3,
          fill: 'none',
          stroke: pal.danger,
          'stroke-width': 1.1,
          'stroke-dasharray': '2.5 2'
        });
        svgText(parent, e.cx, stemTop + 14.5, isEn ? 'Miss' : '缺', pal.danger, isEn ? 8.5 : 10, 'middle', 700);
      }
    }
  }

  // ------------------------------------------------------------------------
  // 5-Line Treble Clef Standard Staff Engraver (showStaff: true)
  // ------------------------------------------------------------------------
  function drawStandardStaff(parent, bar, items, tuning, barCapos, staffTop, staffGap, barLeft, barRight, pal, isFS = false, poly = null, bars = null, barIdx = 0, track = null, trackTl = null) {
    const capos = Array.isArray(barCapos) && barCapos.length === 6 ? barCapos : Array(6).fill(barCapos || 0);
    const tl = trackTl || (track && typeof buildTuningTimeline === 'function' ? buildTuningTimeline(track) : null);
    const resolveStaffNoteMidi = (bi, tx, col, s, fallbackCapos) => {
      const fx = col.fx?.[s] || {};
      const cCapos = track ? _effectiveCapoAt(track, bi, tx) : fallbackCapos;
      const onsetT = track ? _effectiveTuningAt(track, bi, tx, { settled: false, exact: true, timeline: tl }) : tuning;
      const settledT = track ? _effectiveTuningAt(track, bi, tx, { settled: true, exact: true, timeline: tl }) : tuning;
      if ((fx.zone === 'capo' || fx.zone === 'nut') && !fx.dead && typeof shortStringChimeMidi === 'function') {
        return Math.round(shortStringChimeMidi(s, onsetT[s], cCapos[s] || 0, fx.zone));
      }
      if (typeof noteSoundingMidiAt === 'function') {
        return Math.round(noteSoundingMidiAt(fx, col.f[s], onsetT[s] + (cCapos[s] || 0), settledT[s] + (cCapos[s] || 0)));
      }
      return fx.pitch != null ? Math.round(fx.pitch) : Math.round(onsetT[s] + (cCapos[s] || 0) + col.f[s]);
    };
    const staffBot = staffTop + 4 * staffGap;
    // 5 crisp horizontal staff lines
    for (let l = 0; l < 5; l++) {
      const y = staffTop + l * staffGap;
      svgPath(parent, `M ${barLeft} ${y} H ${barRight}`, pal.staff, 0.85);
    }

    const groupUnit = (3840 / (bar.d || 4)) * (bar.n > 3 && bar.n % 3 === 0 && bar.d === 8 ? 3 : 1);
    const pitched = items.filter(e => !e.emptySlot && !e.missing);
    const isDual = !!(isFS && poly?.isDual);
    const stemMetaMain = [];
    const stemMetaUpper = [];
    const stemMetaLower = [];
    const staffStrumArrows = [];
    const beatMinTopY = new Map();
    const recordBeatTop = (x, topY) => {
      const cur = beatMinTopY.get(x);
      if (cur == null || topY < cur) beatMinTopY.set(x, topY);
    };
    // Per-bar accidental state by diatonic step (standard engraving: no redundant sharps on repeated notes,
    // cancel with ♮ when returning to natural, never emit sharps on dead × notes, dedupe across dual voices!)
    const barAcc = new Map();

    const drawNoteGroup = (cx, notes, den, forceDir, beatAccPlaced) => {
      if (!notes.length) return null;
      notes.sort((a, b) => a.diat - b.diat);
      const avgDiat = notes.reduce((sum, n) => sum + n.diat, 0) / notes.length;
      const stemUp = forceDir != null ? forceDir : (avgDiat <= 34);

      let lastXShift = 0;
      const accPlaced = beatAccPlaced || [];
      const fingerPlaced = [];
      const rhFingerPlaced = [];
      for (let k = 0; k < notes.length; k++) {
        const n = notes[k];
        const prev = notes[k - 1];
        if (prev && n.diat - prev.diat === 1 && lastXShift === 0) {
          n.nx = cx + (stemUp ? 7.2 : -7.2);
          lastXShift = 1;
        } else {
          n.nx = cx;
          lastXShift = 0;
        }

        // Ledger lines
        if (n.diat <= 28) {
          for (let d = 28; d >= n.diat; d -= 2) {
            const ly = staffBot - (d - 30) * (staffGap / 2);
            svgPath(parent, `M ${n.nx - 7.5} ${ly} H ${n.nx + 7.5}`, pal.staff, 0.9);
          }
        } else if (n.diat >= 40) {
          for (let d = 40; d <= n.diat; d += 2) {
            const ly = staffBot - (d - 30) * (staffGap / 2);
            svgPath(parent, `M ${n.nx - 7.5} ${ly} H ${n.nx + 7.5}`, pal.staff, 0.9);
          }
        }

        // Stateful per-bar accidental placement (never on dead × notes; staggered cleanly if chord has close intervals)
        let accXForNote = null;
        if (!n.dead) {
          const prevAcc = barAcc.get(n.diat) || '';
          const wantAcc = n.acc || '';
          if (wantAcc !== prevAcc) {
            const sym = wantAcc || '♮';
            barAcc.set(n.diat, wantAcc);
            let colIdx = 0;
            while (accPlaced.some(p => p.col === colIdx && Math.abs(p.y - n.y) < 11)) colIdx++;
            accPlaced.push({ col: colIdx, y: n.y });
            const ax = Math.max(barLeft + 5.5, cx - 9.5 - colIdx * 6.8);
            accXForNote = ax;
            svgText(parent, ax, n.y + 3.5, sym, pal.ink, 10.5, 'middle', 600);
          }
          // Left-hand fingering numeral (T, 1..4) with vertical collision lane staggering past accidentals
          if (Number.isInteger(n.fx?.finger) && n.fx.finger >= 0 && n.fx.finger <= 4) {
            const fLbl = n.fx.finger === 0 ? 'T' : String(n.fx.finger);
            let fColIdx = 0;
            while (fingerPlaced.some(p => p.col === fColIdx && Math.abs(p.y - n.y) < 9.5)) fColIdx++;
            fingerPlaced.push({ col: fColIdx, y: n.y });
            const baseFxX = accXForNote != null ? (accXForNote - 7.0) : (Math.min(cx, n.nx) - 8.8);
            const fxX = Math.max(barLeft + 4.0, baseFxX - fColIdx * 6.4);
            svgText(parent, fxX, n.y + 2.8, fLbl, isFS ? pal.ink : pal.blue, 8.2, 'middle', 700, {
              class: 'scStaffFinger',
              'font-family': 'Consolas, "Segoe UI", sans-serif'
            });
          }
          // Right-hand fingering italic label (p, i, m, a, c) on right side of notehead (never collides with LH)
          if (Number.isInteger(n.fx?.rhFinger) && n.fx.rhFinger >= 0 && n.fx.rhFinger <= 4) {
            const rhLbl = typeof formatRhFinger === 'function' ? formatRhFinger(n.fx.rhFinger) : ['p', 'i', 'm', 'a', 'c'][n.fx.rhFinger];
            if (rhLbl) {
              let rColIdx = 0;
              while (rhFingerPlaced.some(p => p.col === rColIdx && Math.abs(p.y - n.y) < 9.5)) rColIdx++;
              rhFingerPlaced.push({ col: rColIdx, y: n.y });
              const baseRhX = Math.max(cx, n.nx) + 8.6;
              const rhX = Math.min(barRight - 3.5, baseRhX + rColIdx * 6.0);
              svgText(parent, rhX, n.y + 2.6, rhLbl, isFS ? pal.ink : pal.teal, 8.8, 'middle', 700, {
                class: 'scStaffRhFinger',
                'font-family': 'Georgia, "Times New Roman", serif',
                'font-style': 'italic'
              });
            }
          }
        }

        if (n.dead) {
          svgPath(parent, `M ${n.nx - 3.4} ${n.y - 3.2} L ${n.nx + 3.4} ${n.y + 3.2} M ${n.nx + 3.4} ${n.y - 3.2} L ${n.nx - 3.4} ${n.y + 3.2}`, pal.muted, 1.35);
        } else if (n.harmonic) {
          svgEl(parent, 'polygon', {
            class: 'scStaffNoteHead',
            points: `${n.nx},${n.y - 3.8} ${n.nx + 4.4},${n.y} ${n.nx},${n.y + 3.8} ${n.nx - 4.4},${n.y}`,
            fill: pal.bg,
            stroke: isFS ? pal.ink : pal.accent,
            'stroke-width': 1.25
          });
        } else {
          const openHead = den <= 2;
          svgEl(parent, 'ellipse', {
            class: 'scStaffNoteHead',
            cx: n.nx,
            cy: n.y,
            rx: den === 1 ? 5.2 : 4.4,
            ry: 3.1,
            transform: `rotate(-18 ${n.nx.toFixed(1)} ${n.y.toFixed(1)})`,
            fill: openHead ? pal.bg : pal.ink,
            stroke: pal.ink,
            'stroke-width': openHead ? 1.45 : 0.8
          });
        }
      }

      const lowY = notes[0].y;
      const highY = notes[notes.length - 1].y;
      const tremMarks = notes.reduce((mx, n) => Math.max(mx, n.fx?.tremolo || 0), 0);
      if (den === 1 && tremMarks >= 1) {
        const ty = highY - 11;
        const stepY = 3.5;
        for (let ti = 0; ti < tremMarks; ti++) {
          const sy = ty - ti * stepY;
          svgPath(parent, `M ${(cx - 4.8).toFixed(1)} ${(sy + 2.1).toFixed(1)} L ${(cx + 4.8).toFixed(1)} ${(sy - 2.1).toFixed(1)}`, pal.ink, 1.7, { class: 'scTremoloSlash' });
        }
      }
      if (den >= 2) {
        const stemX = stemUp ? cx + 4.0 : cx - 4.0;
        const tipY = stemUp ? Math.min(highY - 20, staffTop + 10) : Math.max(lowY + 20, staffBot - 10);
        return { stemX, startY: stemUp ? lowY : highY, tipY, stemUp, lowY, highY, tremMarks };
      }
      return null;
    };

    const drawStemTremolo = (sx, sy, tipY, up, flags, marks) => {
      if (!(marks >= 1)) return;
      const clearTip = up ? (tipY + 5 + flags * 4) : (tipY - 5 - flags * 4);
      const midY = (sy + clearTip) / 2;
      const stepY = 3.4;
      const startY = midY - ((marks - 1) * stepY) / 2;
      for (let ti = 0; ti < marks; ti++) {
        const y = startY + ti * stepY;
        svgPath(parent, `M ${(sx - 4.4).toFixed(1)} ${(y + 2.0).toFixed(1)} L ${(sx + 4.4).toFixed(1)} ${(y - 2.0).toFixed(1)}`, pal.ink, 1.65, { class: 'scTremoloSlash' });
      }
    };

    const drawStemList = (list, fixedDir = null) => {
      const canBeam = (a, b, lvl) =>
        a && b && Math.min(a.flags, b.flags) >= lvl &&
        Math.floor(a.e.x / groupUnit) === Math.floor(b.e.x / groupUnit);

      let j = 0;
      while (j < list.length) {
        const m = list[j];
        if (!m) { j++; continue; }
        if (m.flags >= 1 && canBeam(m, list[j + 1], 1)) {
          let end = j + 1;
          while (end + 1 < list.length && canBeam(list[end], list[end + 1], 1)) end++;
          const grp = list.slice(j, end + 1);
          const groupUp = fixedDir != null ? fixedDir : (grp.filter(g => g.stemUp).length >= grp.length / 2);
          const maxFlags = Math.max(...grp.map(g => g.flags || 1));
          const minStemClear = 18 + Math.max(0, maxFlags - 1) * 4.5;
          // Recompute tipY & per-note startY using groupUp so beams NEVER slice through noteheads!
          const tipY = groupUp
            ? Math.min(...grp.map(g => Math.min(g.highY - minStemClear, staffTop + 10)))
            : Math.max(...grp.map(g => Math.max(g.lowY + minStemClear, staffBot - 10)));
          for (let k = 0; k < grp.length; k++) {
            const item = grp[k];
            const sx = groupUp ? item.e.cx + 4.0 : item.e.cx - 4.0;
            const sy = groupUp ? item.lowY : item.highY;
            if (groupUp) recordBeatTop(item.e.x, tipY);
            svgPath(parent, `M ${sx} ${sy} V ${tipY}`, pal.ink, 1.12);
            drawStemTremolo(sx, sy, tipY, groupUp, item.flags || 0, item.tremMarks || 0);
            for (let lvl = 1; lvl <= item.flags; lvl++) {
              const by = tipY + (groupUp ? 1 : -1) * (lvl - 1) * 4.2;
              const next = grp[k + 1];
              const prev = grp[k - 1];
              if (next && Math.min(item.flags, next.flags) >= lvl) {
                const nx = groupUp ? next.e.cx + 4.0 : next.e.cx - 4.0;
                svgPath(parent, `M ${sx} ${by} H ${nx}`, pal.ink, 2.5, { 'stroke-linecap': 'butt' });
              } else if (!prev || Math.min(prev.flags, item.flags) < lvl) {
                const stub = next ? 7 : -7;
                svgPath(parent, `M ${sx} ${by} h ${stub}`, pal.ink, 2.5, { 'stroke-linecap': 'butt' });
              }
            }
          }
          j = end + 1;
        } else {
          const soloUp = fixedDir != null ? fixedDir : m.stemUp;
          const sx = soloUp ? m.e.cx + 4.0 : m.e.cx - 4.0;
          const sy = soloUp ? m.lowY : m.highY;
          const minClear = 18 + Math.max(0, (m.flags || 0) - 1) * 4.5;
          const ty = soloUp ? Math.min(m.highY - minClear, staffTop + 10) : Math.max(m.lowY + minClear, staffBot - 10);
          if (soloUp) recordBeatTop(m.e.x, ty);
          svgPath(parent, `M ${sx} ${sy} V ${ty}`, pal.ink, 1.12);
          drawStemTremolo(sx, sy, ty, soloUp, m.flags || 0, m.tremMarks || 0);
          for (let lvl = 1; lvl <= m.flags; lvl++) {
            const by = ty + (soloUp ? 1 : -1) * (lvl - 1) * 4.6;
            const dir = soloUp ? 1 : -1;
            svgPath(parent, `M ${sx} ${by} c 2 ${4 * dir} 8 ${5 * dir} 6.5 ${11 * dir}`, pal.ink, 1.5);
          }
          j++;
        }
      }
    };

    for (const e of pitched) {
      const cx = e.cx;
      const c = e.c;
      if (e.tie && !_hasPitch(c)) {
        const prev = _findPrevSoundingForTie(bars, barIdx, e.x);
        if (prev) {
          const tieNotes = [];
          for (let s = 0; s < 6; s++) {
            if (prev.col.f[s] == null || prev.col.fx?.[s]?.dead) continue;
            const fx = prev.col.fx?.[s] || {};
            const sounding = resolveStaffNoteMidi(prev.barIdx, prev.x, prev.col, s, capos);
            const { diat } = midiToTreble(sounding);
            const y = staffBot - (diat - 30) * (staffGap / 2);
            tieNotes.push({ s, diat, acc: '', y, dead: false, harmonic: fx.pitch != null, fx, len: e.len || 480 });
          }
          if (tieNotes.length) {
            const den = e.den || 4;
            const sm = drawNoteGroup(cx, tieNotes, den, null, []);
            const x1 = Math.max(barLeft + 1, cx - 22);
            const x2 = cx - 5;
            for (const tn of tieNotes) {
              svgPath(parent, `M ${x1} ${(tn.y - 3).toFixed(1)} Q ${((x1 + x2) / 2).toFixed(1)} ${(tn.y - 9).toFixed(1)} ${x2} ${(tn.y - 3).toFixed(1)}`, pal.teal, 1.35, { class: 'scTieArc' });
            }
            stemMetaMain.push(sm ? { ...sm, e, flags: e.flags || 0 } : null);
            continue;
          }
        }
        stemMetaMain.push(null);
        continue;
      }
      if (!e.rest && !_hasPitch(c) && (e.hits?.length || e.sfx?.length)) {
        // Unpitched cross on the middle line. No synthetic string in the score.
        const head = { diat: 34, y: staffTop + 2 * staffGap, dead: true };
        const sm = drawNoteGroup(cx, [head], e.den, !isDual, []);
        const stems = isDual ? stemMetaLower : stemMetaMain;
        stems.push(sm ? { ...sm, e, flags: e.flags || 0 } : null);
        continue;
      }
      if (e.rest || !_hasPitch(c)) {
        if (e.rest) drawRestSymbol(parent, cx, staffTop + 2 * staffGap, e.den || 4, pal.accent);
        stemMetaMain.push(null);
        continue;
      }

      // In fingerstyle mode, mirror crisp fine monochrome vertical Slam box ☒ on 5-line staff!
      if (isFS && _boardStroke(c)) {
        const topS = c.f.findIndex(v => v != null);
        const botS = c.f.findLastIndex(v => v != null);
        const ay = staffTop + (topS <= 1 ? 3 : 10);
        const by = staffBot - (botS >= 4 ? 0 : 12);
        const bx1 = cx - 4.4;
        const bw = 8.8;
        const bh = Math.max(12, by - ay);
        svgEl(parent, 'rect', {
          x: bx1, y: ay, width: bw, height: bh,
          fill: pal.bg, stroke: pal.ink, 'stroke-width': 1.0
        });
        svgPath(parent, `M ${bx1} ${ay} L ${bx1 + bw} ${ay + bh} M ${bx1 + bw} ${ay} L ${bx1} ${ay + bh}`, pal.ink, 0.95);
        const den = e.den || 4;
        if (isDual) {
          const m = den >= 2 ? { e, stemX: cx - 4.4, startY: ay + bh, tipY: Math.max(ay + bh + 18, staffBot + 14), stemUp: false, lowY: ay + bh, highY: ay, flags: e.flags || 0 } : null;
          stemMetaLower.push(m);
        } else {
          const m = den >= 2 ? { e, stemX: cx + 4.4, startY: ay, tipY: Math.min(ay - 18, staffTop - 6), stemUp: true, lowY: ay + bh, highY: ay, flags: e.flags || 0 } : null;
          stemMetaMain.push(m);
        }
        continue;
      }

      const allNotes = [];
      for (let s = 0; s < 6; s++) {
        if (c.f[s] == null) continue;
        const fx = c.fx?.[s] || {};
        const sounding = resolveStaffNoteMidi(barIdx, e.x, c, s, capos);
        const { diat, acc } = midiToTreble(sounding);
        const y = staffBot - (diat - 30) * (staffGap / 2);
        allNotes.push({ s, diat, acc, y, dead: !!fx.dead, harmonic: fx.pitch != null, fx, len: fx.len || e.len || 480 });
      }
      if (!allNotes.length) {
        stemMetaMain.push(null);
        continue;
      }

      // Defer compact outer strum arrow until stems/beams are placed so arrows clear BOTH high ledger noteheads AND upward beams!
      const hasArpHere = c.arpeggio === 'down' || c.arpeggio === 'up';
      if (isFS && !hasArpHere && (c.mode === 'down' || c.mode === 'up') && allNotes.length >= 2 && !c.roll) {
        const beatTopY = Math.min(staffTop, ...allNotes.map(n => n.y));
        staffStrumArrows.push({ x: e.x, cx, mode: c.mode, beatTopY });
      }

      const beatAccPlaced = [];
      if (isDual) {
        const bv = poly.beatVoices.get(e.x) || { upper: [], lower: allNotes.map(n => n.s) };
        const uSet = new Set(bv.upper);
        const lSet = new Set(bv.lower);
        const uNotes = allNotes.filter(n => uSet.has(n.s));
        const lNotes = allNotes.filter(n => lSet.has(n.s));
        if (uNotes.length) {
          const uLen = Math.min(...uNotes.map(n => n.len));
          const dm = noteDurationMeta(uLen, e);
          const sm = drawNoteGroup(cx, uNotes, dm.den, true, beatAccPlaced);
          if (sm) stemMetaUpper.push({ ...sm, e, flags: dm.flags });
        }
        if (lNotes.length) {
          const lLen = Math.min(...lNotes.map(n => n.len));
          const dm = noteDurationMeta(lLen, e);
          const sm = drawNoteGroup(cx, lNotes, dm.den, false, beatAccPlaced);
          if (sm) stemMetaLower.push({ ...sm, e, flags: dm.flags });
        }
      } else {
        const den = e.den || 4;
        const sm = drawNoteGroup(cx, allNotes, den, null, beatAccPlaced);
        stemMetaMain.push(sm ? { ...sm, e, flags: e.flags || 0 } : null);
      }
    }

    if (isDual) {
      drawStemList(stemMetaUpper, true);
      drawStemList(stemMetaLower, false);
    } else {
      drawStemList(stemMetaMain, null);
    }

    for (const sa of staffStrumArrows) {
      const upTip = beatMinTopY.get(sa.x);
      const clearTip = upTip != null ? (upTip - 11) : Infinity;
      const arrowY = Math.min(staffTop - 16, sa.beatTopY - 14, clearTip);
      drawMiniStrumArrow(parent, sa.cx, arrowY, sa.mode, pal.ink);
    }
  }


  // ------------------------------------------------------------------------
  // 6-Line Fingerstyle TAB Staff Engraver
  // ------------------------------------------------------------------------
  function drawTabStaff(parent, track, barIdx, bar, items, bars, tm, tabTop, tabGap, barLeft, barRight, pal, barCapos, absoluteFrets = false, isFS = false, poly = null, sysCtx = null, hasSysPlan = false, padLeft = 16, hasStr0Slur = false, trackTl = null) {
    const tabBot = tabTop + 5 * tabGap;
    const isDual = !!(isFS && poly?.isDual);
    const serifFont = { 'font-family': 'Georgia, "Times New Roman", serif', 'font-style': 'italic' };

    // 6 crisp TAB string lines
    for (let s = 0; s < 6; s++) {
      const y = tabTop + s * tabGap;
      svgPath(parent, `M ${barLeft} ${y} H ${barRight}`, pal.staff, 0.9);
    }

    // Whole-bar centered rest cue if completely blank
    if (items.every(e => e.emptySlot)) {
      const midX = (barLeft + barRight) / 2;
      const midY = tabTop + 2.5 * tabGap;
      svgPath(parent, `M ${midX - 10} ${midY - 2} H ${midX + 10}`, pal.staffLight, 1.0);
      svgEl(parent, 'rect', { x: midX - 6, y: midY - 2, width: 12, height: 4.5, fill: pal.staffLight });
    }

    // Consecutive Palm Mute (P.M. - - - - ┐) fallback when called without system-level plan
    if (!hasSysPlan) {
      const pmY = isDual ? tabTop - 35 : tabTop - 16;
      let pmRunStart = null;
      const flushPM = (endX) => {
        if (pmRunStart == null) return;
        svgText(parent, pmRunStart, pmY, 'P.M.', isFS ? pal.ink : pal.teal, 9.5, 'start', 700, { class: 'scArcLabel', 'font-style': 'italic' });
        const lineStart = pmRunStart + 25;
        if (endX > lineStart + 4) {
          svgPath(parent, `M ${lineStart} ${pmY - 3} H ${endX} V ${pmY + 2}`, isFS ? pal.ink : pal.teal, 1.0, { 'stroke-dasharray': '3 2.5' });
        }
        pmRunStart = null;
      };
      for (let j = 0; j < items.length; j++) {
        const e = items[j];
        const muted = !e.emptySlot && _hasMute(e.c);
        if (muted) {
          if (pmRunStart == null) pmRunStart = e.cx - 8;
          const nextMuted = items[j + 1] && !items[j + 1].emptySlot && _hasMute(items[j + 1].c);
          if (!nextMuted) flushPM(e.cx + 9);
        } else {
          pmRunStart = null;
        }
      }
    }

    // Draw notes, slurs, slides, harmonics, strum arrows & gestures
    const tuning = track.tuning;
    const baseBarCapos = Array.isArray(barCapos) && barCapos.length === 6 ? barCapos : _effectiveCapoAt(track, barIdx, 0);
    const hasMidBarCapo = Array.isArray(bar?.capoChanges) && bar.capoChanges.length > 0;

    for (let j = 0; j < items.length; j++) {
      const e = items[j];
      const cx = e.cx;
      const c = e.c;
      if (e.emptySlot) continue;
      const capos = hasMidBarCapo ? _effectiveCapoAt(track, barIdx, e.x) : baseBarCapos;

      if (e.rest) {
        if (_isEn()) {
          svgEl(parent, 'rect', {
            x: cx - 8, y: tabTop + 2.5 * tabGap - 11, width: 16, height: 22, rx: 3, fill: pal.halo
          });
          drawRestSymbol(parent, cx, tabTop + 2.5 * tabGap, e.den || 4, pal.accent);
        } else {
          svgText(parent, cx, tabTop + 2.5 * tabGap + 4, '休', pal.accent, 11, 'middle', 600, { class: 'scFretText' });
        }
      }

      // Cross-beat / Cross-bar Tie sustain engraving (crisp green/teal curved tie arcs + parenthesized frets across barlines)
      if (e.tie && !_hasPitch(c)) {
        const prevSound = _findPrevSoundingForTie(bars, barIdx, e.x);
        // Find immediate tie source anchor (same-bar previous beat OR previous bar's last non-rest beat)
        let prevBarIdx = barIdx;
        let prevCx = null;
        let sameSys = false;
        if (j > 0 && !items[j - 1].emptySlot && !items[j - 1].rest) {
          prevBarIdx = barIdx;
          prevCx = items[j - 1].cx;
          sameSys = true;
        } else if (barIdx > 0 && bars[barIdx - 1]) {
          prevBarIdx = barIdx - 1;
          const prevWritten = _scoreBeats(bars[barIdx - 1]).filter(r => !r.missing && !r.rest);
          const lastPrev = prevWritten[prevWritten.length - 1];
          if (lastPrev && sysCtx?.beatCx?.has(`${barIdx - 1}:${lastPrev.x}`)) {
            prevCx = sysCtx.beatCx.get(`${barIdx - 1}:${lastPrev.x}`);
            sameSys = true;
          }
        }
        const isCrossBar = prevBarIdx !== barIdx;
        if (prevSound) {
          const prevCapos = _effectiveCapoAt(track, prevSound.barIdx, prevSound.x);
          for (let s = 0; s < 6; s++) {
            if (prevSound.col.f[s] == null || prevSound.col.fx?.[s]?.dead) continue;
            const y = tabTop + s * tabGap;
            const sc = prevCapos[s] || 0;
            const rawF = prevSound.col.f[s];
            const dispF = (absoluteFrets && sc > 0 && rawF > 0) ? (rawF + sc) : rawF;
            if (isCrossBar) {
              svgText(parent, cx, y + 3.8, `(${dispF})`, pal.teal, 10.5, 'middle', 700, {
                class: 'scFretText scTieFret',
                'fill-opacity': 0.88
              });
            }
            const endPad = isCrossBar ? 10 : 4;
            if (sameSys && prevCx != null) {
              const x1 = prevCx + 6.5;
              const x2 = Math.max(x1 + 10, cx - endPad);
              const dx = Math.min(20, (x2 - x1) * 0.28);
              svgPath(
                parent,
                `M ${x1.toFixed(1)} ${(y - 4.5).toFixed(1)} C ${(x1 + dx).toFixed(1)} ${(y - 14.5).toFixed(1)}, ${(x2 - dx).toFixed(1)} ${(y - 14.5).toFixed(1)}, ${x2.toFixed(1)} ${(y - 4.5).toFixed(1)}`,
                pal.teal, 1.6, { class: 'scTieArc' }
              );
            } else {
              const x2 = cx - endPad;
              const x1 = Math.max(barLeft + 2, x2 - 18);
              const mx = (x1 + x2) / 2;
              svgPath(
                parent,
                `M ${x1.toFixed(1)} ${(y - 8).toFixed(1)} Q ${mx.toFixed(1)} ${(y - 11.5).toFixed(1)} ${x2.toFixed(1)} ${(y - 4.5).toFixed(1)}`,
                pal.teal, 1.6, { class: 'scTieArc' }
              );
            }
          }
        } else {
          const midY = tabTop + 2.5 * tabGap;
          svgPath(parent, `M ${(cx - 12).toFixed(1)} ${(midY - 3).toFixed(1)} Q ${cx.toFixed(1)} ${(midY - 12).toFixed(1)} ${(cx + 12).toFixed(1)} ${(midY - 3).toFixed(1)}`, pal.teal, 1.6, { class: 'scTieArc' });
        }
      }

      let hasStandaloneLH = false;

      if (c && _hasPitch(c)) {
        const isBoard = _boardStroke(c);
        const playedStrings = [];
        let harmonicBadge = '';
        let hasNeckVib = !!c.neckVib;

        if (isBoard) {
          const topS = c.f.findIndex(v => v != null);
          const botS = c.f.findLastIndex(v => v != null);
          const ay = tabTop + topS * tabGap - 6;
          const by = tabTop + botS * tabGap + 6;
          const hw = isFS ? 4.8 : 6;
          const col = isFS ? pal.ink : pal.accent;
          const sw = isFS ? 1.05 : 1.5;
          svgEl(parent, 'rect', {
            x: cx - hw, y: ay, width: hw * 2, height: by - ay,
            rx: isFS ? 0.5 : 1.5, fill: pal.halo, stroke: col, 'stroke-width': sw
          });
          svgPath(parent, `M ${cx - hw + 0.4} ${ay + 0.4} L ${cx + hw - 0.4} ${by - 0.4} M ${cx + hw - 0.4} ${ay + 0.4} L ${cx - hw + 0.4} ${by - 0.4}`, col, isFS ? 1.0 : 1.4);
        } else {
          const beatTuning = _effectiveTuningAt(track, barIdx, e.x, { settled: true, timeline: trackTl });
          const wholeRhtBeat = _isWholeColumnRightTap(c);
          const harmonicBadges = [];
          for (let s = 0; s < 6; s++) {
            if (c.f[s] == null) continue;
            playedStrings.push(s);
            const fx = c.fx?.[s] || {};
            const y = tabTop + s * tabGap;
            const openPitch = beatTuning[s] + (capos[s] || 0);
            const isHarm = fx.pitch != null;
            const isTapHarm = _isStringTapH(c, s);
            const isAH = _octaveHarmonic(fx, openPitch, c.f[s]);
            const strCapo = capos[s] || 0;
            const useAbs = !!absoluteFrets && strCapo > 0;
            const rawF = c.f[s];
            const dispF = useAbs && rawF > 0 ? rawF + strCapo : rawF;

            // Compute exact right-hand harmonic tap fret when T.H. or A.H.
            const tapInfo = isHarm ? computeHarmonicTapInfo(rawF, fx, openPitch) : null;
            const dispTapFret = tapInfo ? (useAbs && tapInfo.fret > 0 ? tapInfo.fret + strCapo : tapInfo.fret) : null;

            const fretColor = c.returnStyle === 'light'
              ? pal.muted
              : isHarm
                ? (isFS ? pal.ink : pal.accent)
                : fx.accent < 0
                  ? pal.muted
                  : pal.ink;

            if (isHarm && isFS) {
              // Japanese Fingerstyle diamond-enclosed harmonic engraving!
              if (isTapHarm || isAH || fx.harmonicType === 2) {
                const lhText = tapInfo.fretted ? String(dispF) : '0';
                const twoDigitLH = lhText.length > 1;
                const lhX = twoDigitLH ? cx - 10.8 : cx - 8.2;
                const diaX = twoDigitLH ? cx + 7.2 : cx + 6.6;
                svgText(parent, lhX, y + 4.2, lhText, pal.ink, 11.5, 'middle', 700, { class: 'scFretText' });
                drawDiamondFret(parent, diaX, y, String(dispTapFret), pal, pal.ink);
                const bLbl = isTapHarm ? `T.Harm.${tapInfo.offset}` : (tapInfo.offset !== 12 ? `A.H.+${tapInfo.offset}` : 'A.H.');
                if (!harmonicBadges.includes(bLbl)) harmonicBadges.push(bLbl);
              } else {
                const nhText = fx.touch != null ? String(useAbs ? fx.touch + strCapo : fx.touch) : String(dispF);
                drawDiamondFret(parent, cx, y, nhText, pal, pal.ink);
                const bLbl = `Harm.${nhText}`;
                if (!harmonicBadges.includes(bLbl)) harmonicBadges.push(bLbl);
              }
            } else if (isHarm && ((isTapHarm && (fx.harmonicType === 2 || isAH)) || (!isTapHarm && (fx.harmonicType === 2 || isAH) && tapInfo.offset !== 12))) {
              // Standard mode: show both left-hand fret AND right-hand touch diamond cleanly spaced by digit count!
              const lhText = String(dispF);
              const twoDigitLH = lhText.length > 1;
              const lhX = twoDigitLH ? cx - 10.8 : cx - 8.2;
              const diaX = twoDigitLH ? cx + 7.2 : cx + 6.6;
              svgText(parent, lhX, y + 4.2, lhText, pal.ink, 11.5, 'middle', 700, { class: 'scFretText' });
              drawDiamondFret(parent, diaX, y, String(dispTapFret), pal, pal.accent);
              const bLbl = `${isTapHarm ? 'T.H.' : 'A.H.'} +${tapInfo.offset} (${_pitchOctave(fx.pitch)})`;
              if (!harmonicBadges.includes(bLbl)) harmonicBadges.push(bLbl);
            } else {
              // Regular / dead / ghost / standard natural harmonic fret text
              let fretLabel;
              if (fx.dead) {
                fretLabel = '×';
              } else if (fx.touch != null) {
                fretLabel = String(useAbs ? fx.touch + strCapo : fx.touch);
              } else {
                fretLabel = String(dispF);
              }
              if (!isHarm && fx.accent < -5) {
                fretLabel = `(${fretLabel})`;
              }

              // Japanese Fingerstyle circled half & whole notes in TAB (⓪, ②) — crisp unbroken ring!
              const noteLen = fx.len || e.len || 480;
              const isCircled = isFS && !fx.dead && !isHarm && noteLen >= 1920;
              if (isCircled) {
                svgEl(parent, 'ellipse', {
                  cx, cy: y,
                  rx: fretLabel.length > 1 ? 8.4 : 6.7,
                  ry: 6.5,
                  fill: pal.halo, stroke: pal.ink, 'stroke-width': 1.15
                });
              }

              const fretX = isHarm ? (fretLabel.length > 1 ? cx - 2.5 : cx - 1.5) : cx;
              if (isCircled) {
                // Center cleanly inside the halo-filled ring without .scFretText's 4.5px stroke halo (which clipped top/bottom arcs)
                svgText(parent, fretX, y + (fretLabel.length > 1 ? 3.5 : 3.8), fretLabel, fretColor, fretLabel.length > 1 ? 10.5 : 11.4, 'middle', 700, {
                  'font-family': 'Consolas, "Segoe UI", sans-serif'
                });
              } else {
                svgText(parent, fretX, y + 4.5, fretLabel, fretColor, 13, 'middle', 700, { class: 'scFretText' });
              }

              if (isHarm) {
                // Crisp geometric SVG diamond (zero white-halo bite on adjacent digits across all OSes!)
                const diaX = fretLabel.length > 1 ? cx + 10.5 : cx + 7.4;
                drawSmallHarmDiamond(parent, diaX, y - 0.3, pal, pal.accent);
                const pitchStr = _pitchOctave(fx.pitch);
                const hKind = isTapHarm ? 'T.H.' : (isAH || fx.harmonicType === 2 ? 'A.H.' : 'N.H.');
                const bLbl = `${hKind} ${pitchStr}`;
                if (!harmonicBadges.includes(bLbl)) harmonicBadges.push(bLbl);
              }
            }

            // Per-note Right-Hand Tap (R.H.T.) compact badge when mixed with non-R.H.T. notes on the same beat
            if (!wholeRhtBeat && _isStringRightTap(c, s)) {
              const twoDigR = String(dispF).length > 1;
              const rightBusyR = !!(fx.bend || fx.slide);
              const leftBusyR = !!(fx.entry || (fx.grace && Number.isInteger(fx.grace.fret)) || fx.nailClick || ['auto', 'light', 'grit'].includes(fx.buzzMode));
              const dxR = twoDigR ? 11.2 : 8.8;
              const bxR = (rightBusyR && !leftBusyR) ? (cx - dxR) : (cx + dxR);
              const byR = (rightBusyR && leftBusyR) ? (y - 6.8) : (y - 1.2);
              const rCol = isFS ? pal.ink : pal.accent;
              const rg = svgEl(parent, 'g', { class: 'scRhtBadge', 'data-rht-string': String(s) });
              svgEl(rg, 'rect', {
                x: (bxR - 4.2).toFixed(1), y: (byR - 4.2).toFixed(1), width: 8.4, height: 8.4, rx: 2.1,
                fill: pal.halo, stroke: rCol, 'stroke-width': 0.9
              });
              svgText(rg, bxR, byR + 2.5, 'T', rCol, 7.2, 'middle', 700, { 'font-family': 'Consolas, "Segoe UI", sans-serif' });
            }

            // Manual Buzz marker
            if (['auto', 'light', 'grit'].includes(fx.buzzMode) && !fx.dead && !fx.glideIn && !isHarm) {
              svgText(parent, cx - 9.5, y - 3.5, 'B', pal.accent, 8.5, 'middle', 700, { class: 'scArcLabel' });
            }

            // Left-hand fingering micro-badge (T, 1..4) on TAB with composite-technique collision avoidance
            let lhFingerPos = null;
            const lhLeftBusy = !!((['auto', 'light', 'grit'].includes(fx.buzzMode) && !fx.glideIn && !isHarm) || fx.nailClick || fx.entry || (fx.grace && Number.isInteger(fx.grace.fret)) || (isHarm && (isAH || fx.harmonicType === 2)));
            const lhRightBusy = !!(isHarm || fx.bend || fx.slide);
            if (Number.isInteger(fx.finger) && fx.finger >= 0 && fx.finger <= 4 && !fx.dead) {
              const fLbl = fx.finger === 0 ? 'T' : String(fx.finger);
              const dispW = String(dispF).length > 1 ? 10.2 : 8.0;
              let bx, by = y - 5.3;
              if (lhLeftBusy && lhRightBusy) {
                bx = cx - (isHarm ? 12.6 : dispW);
                by = y - 6.8;
              } else if (lhLeftBusy) {
                bx = cx + dispW + (isHarm ? 3.5 : 0);
              } else {
                bx = cx - dispW;
              }
              lhFingerPos = { x: bx, y: by };
              const fCol = isFS ? pal.ink : pal.blue;
              const fg = svgEl(parent, 'g', { class: 'scTabFinger' });
              svgEl(fg, 'circle', { cx: bx.toFixed(1), cy: by.toFixed(1), r: 4.1, fill: pal.halo, stroke: fCol, 'stroke-width': 0.85 });
              svgText(fg, bx, by + 2.4, fLbl, fCol, 7.2, 'middle', 700, { 'font-family': 'Consolas, "Segoe UI", sans-serif' });
            }

            // Right-hand fingering italic badge (p, i, m, a, c) on TAB — positioned opposite LH finger to prevent collision
            if (Number.isInteger(fx.rhFinger) && fx.rhFinger >= 0 && fx.rhFinger <= 4 && !fx.dead) {
              const rhLbl = typeof formatRhFinger === 'function' ? formatRhFinger(fx.rhFinger) : ['p', 'i', 'm', 'a', 'c'][fx.rhFinger];
              if (rhLbl) {
                const dispW = String(dispF).length > 1 ? 10.6 : 8.4;
                const rhRightBusy = !!(lhRightBusy || (!wholeRhtBeat && _isStringRightTap(c, s)));
                const lhOnRight = !!(lhFingerPos && lhFingerPos.x > cx);
                let rx, ry;
                if (!rhRightBusy && !lhOnRight) {
                  rx = cx + dispW;
                  ry = y - 5.0;
                } else if (!lhFingerPos && !lhLeftBusy) {
                  rx = cx - dispW;
                  ry = y - 5.0;
                } else {
                  rx = cx + dispW + (isHarm ? 2.5 : 0);
                  ry = y + 5.6;
                }
                const rhCol = isFS ? pal.ink : pal.teal;
                const rhg = svgEl(parent, 'g', { class: 'scTabRhFinger' });
                svgText(rhg, rx, ry + 2.6, rhLbl, rhCol, 8.6, 'middle', 700, {
                  'font-family': 'Georgia, "Times New Roman", serif',
                  'font-style': 'italic',
                  stroke: pal.halo,
                  'stroke-width': 2.4,
                  'paint-order': 'stroke'
                });
              }
            }

            // Pre-pluck fingernail plant click marker (‹)
            if (fx.nailClick && !fx.dead) {
              const ncCol = isFS ? pal.ink : pal.accent;
              const nx = cx - (String(dispF).length > 1 ? 10.6 : 8.2);
              svgPath(parent, `M ${nx + 2.4} ${y - 2.6} L ${nx} ${y} L ${nx + 2.4} ${y + 2.6}`, ncCol, 1.35, { class: 'scNailClick' });
            }

            // Short-string chime zone subtle halo ring
            if ((fx.zone === 'capo' || fx.zone === 'nut') && !fx.dead) {
              svgEl(parent, 'rect', {
                x: (cx - 6.8).toFixed(1), y: (y - 5.8).toFixed(1), width: 13.6, height: 11.6, rx: 3,
                fill: 'none', stroke: isFS ? pal.ink : pal.teal, 'stroke-width': 0.95, 'stroke-dasharray': '2 1.5',
                class: 'scChimeZone'
              });
            }

            // Entry slide (↗ / ↘)
            if (fx.entry) {
              const dir = fx.entry < 0 ? 1 : -1;
              svgPath(parent, `M ${cx - 14} ${y + dir * 4.5} L ${cx - 7} ${y - dir * 3.5}`, isFS ? pal.ink : pal.blue, 1.35);
            }

            // Grace note (slashed acciaccatura for beforeBeat; unslashed appoggiatura for onBeat)
            if (fx.grace && Number.isInteger(fx.grace.fret)) {
              const gDisp = useAbs && fx.grace.fret > 0 ? fx.grace.fret + strCapo : fx.grace.fret;
              const gx = cx - (String(dispF).length > 1 ? 14.5 : 12.5);
              svgText(parent, gx, y + 2.8, String(gDisp), isFS ? pal.ink : pal.blue, 8.2, 'middle', 700, {
                class: 'scFretText scGraceFret',
                'data-placement': fx.grace.placement === 'onBeat' ? 'onBeat' : 'beforeBeat'
              });
              if (fx.grace.placement !== 'onBeat') {
                svgPath(parent, `M ${gx - 3.5} ${y + 3.8} L ${gx + 3.5} ${y - 4.2}`, isFS ? pal.ink : pal.blue, 0.9, { class: 'scGraceSlash' });
              }
              if (fx.grace.kind === 'slide') {
                svgPath(parent, `M ${gx + 3.5} ${y + 1.5} L ${cx - 5.5} ${y - 1.5}`, isFS ? pal.ink : pal.blue, 1.0);
              } else if (!fx.grace.kind || fx.grace.kind === 'hp') {
                svgPath(parent, `M ${gx + 1} ${y - 5.2} Q ${(gx + cx) / 2} ${y - 8.5} ${cx - 3.5} ${y - 4.5}`, isFS ? pal.ink : pal.teal, 0.95);
              }
            }

            // Vibrato wave above note (standard or wide)
            if ((fx.vib || fx.wideVib) && !hasNeckVib) {
              if (fx.wideVib) {
                drawVibratoWave(parent, cx - 9, cx + 9, y - 9.2, isFS ? pal.ink : pal.accent);
                drawVibratoWave(parent, cx - 9, cx + 9, y - 6.8, isFS ? pal.ink : pal.accent);
              } else {
                drawVibratoWave(parent, cx - 8, cx + 8, y - 8, isFS ? pal.ink : pal.accent);
              }
            }

            // Bend cue with pitch-amount label
            if (Array.isArray(fx.bend) && fx.bend.length >= 2) {
              const bCol = isFS ? pal.ink : pal.accent;
              const v0 = Number(fx.bend[0]?.[1]) || 0;
              const vEnd = Number(fx.bend[fx.bend.length - 1]?.[1]) || 0;
              const vPeak = Math.max(...fx.bend.map(pt => Number(pt?.[1]) || 0));
              const isPre = (Number(fx.bend[0]?.[0]) || 0) === 0 && v0 > 0;
              const isRel = vPeak > vEnd + 15;
              svgPath(parent, `M ${cx + 7} ${y + 1} Q ${cx + 12} ${y} ${cx + 12} ${y - 8}`, bCol, 1.3);
              svgPath(parent, `M ${cx + 9.5} ${y - 5.5} L ${cx + 12} ${y - 9} L ${cx + 14.5} ${y - 5.5}`, bCol, 1.2);
              if (isRel) {
                svgPath(parent, `M ${cx + 13} ${y - 8} Q ${cx + 16.5} ${y - 7} ${cx + 16.5} ${y + 1}`, bCol, 1.1);
                svgPath(parent, `M ${cx + 14.5} ${y - 1.5} L ${cx + 16.5} ${y + 1.5} L ${cx + 18.5} ${y - 1.5}`, bCol, 1.05);
              }
              const steps = Math.round(vPeak / 50) / 4;
              const amtLbl = isPre ? 'pre' : steps === 0.25 ? '¼' : steps === 0.5 ? '½' : steps === 1 ? 'full' : steps === 1.5 ? '1½' : steps >= 2 ? String(steps) : '';
              if (amtLbl) {
                svgText(parent, cx + 13, y - 10.5, amtLbl, bCol, 7.6, 'middle', 700, { class: 'scArcLabel' });
              }
            }

            // Cross-bar incoming H/P or legato slide slur (only needed across a real system line-break; same-system cross-bar slurs are drawn unbroken from the previous bar!)
            const noteObj = trackStringNote(bars, tm, barIdx, e.x, s);
            if (fx.glideIn || fx.link === 'hammer' || fx.link === 'pull') {
              const prevNote = trackNearby(bars, tm, noteObj, -1);
              if (prevNote && isValidLegatoSlur(prevNote, noteObj)) {
                const prevSameSys = prevNote.i === barIdx || !!sysCtx?.barSet?.has(prevNote.i);
                if (!prevSameSys) {
                  // Smooth monotonic open-ended half-slur entering AFTER time sig & repeat dots (never cuts 3/4 or repeat dots!)
                  const xStart = Math.max(barLeft + 1, barLeft + padLeft - 14);
                  const xEnd = Math.max(xStart + 6, cx - 5);
                  const mx = (xStart + xEnd) / 2;
                  svgPath(
                    parent,
                    `M ${xStart} ${y - 10} Q ${mx} ${y - 11.5} ${xEnd} ${y - 4.5}`,
                    isFS ? pal.ink : (fx.glideIn ? pal.blue : pal.teal),
                    1.2
                  );
                }
              } else if (fx.link === 'hammer') {
                // Standalone left-hand hammer-on with no immediately preceding note on this string -> L.H.!
                hasStandaloneLH = true;
              }
            }

            // Outgoing H/P slur or Slide line
            const nextNote = trackNearby(bars, tm, noteObj, 1);
            const ltype = _linkType(noteObj, nextNote);
            if (!ltype) continue;
            if ((ltype === 'hammer' || ltype === 'pull') && !isValidLegatoSlur(noteObj, nextNote)) continue;

            const destItem = nextNote && nextNote.i === barIdx ? items.find(it => it.x === nextNote.x) : null;
            const sysDestCx = (!destItem && nextNote && sysCtx?.beatCx)
              ? sysCtx.beatCx.get(`${nextNote.i}:${nextNote.x}`)
              : null;
            const wrapsLine = !destItem && sysDestCx == null && !fx.exit;
            let x2 = destItem ? destItem.cx : (sysDestCx != null ? sysDestCx : barRight - 1);

            if (fx.slide) {
              const dir = fx.slide > 0 ? 1 : -1;
              if (fx.exit) x2 = Math.min(cx + 24, barRight - 2);
              const sx1 = cx + 7;
              const sx2 = Math.max(sx1 + 6, x2 - (fx.exit || wrapsLine ? 2 : 7));
              const sCol = isFS ? pal.ink : pal.blue;
              svgPath(parent, `M ${sx1} ${y + dir * 4} L ${sx2} ${y - dir * 4}`, sCol, 1.45);
              if (fx.exit) {
                svgPath(parent, `M ${sx2 - 4} ${y - dir * 4 + dir * 1} L ${sx2} ${y - dir * 4} L ${sx2 - 1.5} ${y - dir * 4 + dir * 4.5}`, sCol, 1.25);
              }
              const hasUpperSlide = Object.keys(c.fx || {}).some(k => +k < s && c.fx[k]?.slide);
              if (!hasUpperSlide) {
                if (fx.slideLegato && !fx.exit) {
                  const mx = (cx + x2) / 2;
                  if (wrapsLine) {
                    svgPath(parent, `M ${cx + 5} ${y - 4.5} Q ${mx} ${y - 11.5} ${barRight - 1} ${y - 10}`, sCol, 1.15);
                  } else {
                    svgPath(parent, `M ${cx + 2} ${y - 6} C ${cx + 8} ${y - 14}, ${x2 - 8} ${y - 14}, ${x2 - 2} ${y - 6}`, sCol, 1.15);
                  }
                  svgText(parent, mx, y - 11.5, isFS ? 's.' : 'S', sCol, isFS ? 10 : 9, 'middle', 700, isFS ? { class: 'scArcLabel', ...serifFont } : { class: 'scArcLabel' });
                } else if (!fx.exit) {
                  svgEl(parent, 'circle', { cx: sx2, cy: y - dir * 4, r: 1.8, fill: sCol });
                  svgText(parent, (cx + x2) / 2, y - 6.5, isFS ? 's.' : 'S·', sCol, 9, 'middle', 700, isFS ? { class: 'scArcLabel', ...serifFont } : { class: 'scArcLabel' });
                }
              }
            } else {
              // Hammer-on / Pull-off smooth slur (spans cleanly across barline on same system; clears diamond corners; deduplicates stacked chord labels!)
              const hpCol = isFS ? pal.ink : pal.teal;
              const hpLbl = isFS ? (ltype === 'hammer' ? 'h.' : 'p.') : (ltype === 'hammer' ? 'H' : 'P');
              const hasUpperHP = playedStrings.some(ps => {
                if (ps >= s) return false;
                const pNote = trackStringNote(bars, tm, barIdx, e.x, ps);
                const pNext = trackNearby(bars, tm, pNote, 1);
                const pType = _linkType(pNote, pNext);
                return (pType === 'hammer' || pType === 'pull') && isValidLegatoSlur(pNote, pNext) && pNext?.i === nextNote?.i && pNext?.x === nextNote?.x;
              });
              const srcIsDia = isHarm && isFS;
              const dstFx = nextNote?.fx || {};
              const dstIsHarm = dstFx.pitch != null;
              const dstIsDual = dstIsHarm && (dstFx.tapH || nextNote?.c?.tapH || dstFx.harmonicType === 2);
              const slurEndY = (srcIsDia || dstIsHarm) ? (y - 7.0) : (y - 5.0);
              const slurApexY = (srcIsDia || dstIsHarm) ? (y - 16.0) : (y - 14.5);
              if (wrapsLine) {
                const sx1 = cx + (srcIsDia ? 7 : 5);
                const sx2 = Math.max(sx1 + 8, barRight - 1);
                const mx = (sx1 + sx2) / 2;
                svgPath(parent, `M ${sx1} ${slurEndY} Q ${mx} ${slurApexY + 2} ${sx2} ${y - 10}`, hpCol, 1.2);
                if (!hasUpperHP) {
                  svgText(parent, mx, y - 10, hpLbl, hpCol, isFS ? 10 : 9.5, 'middle', 700, isFS ? { class: 'scArcLabel', ...serifFont } : { class: 'scArcLabel' });
                }
              } else {
                const sx1 = cx + (srcIsDia ? 7 : 5);
                const sx2 = Math.max(sx1 + 8, x2 - (dstIsDual ? 10 : (dstIsHarm && isFS ? 7 : 5)));
                const mx = (sx1 + sx2) / 2;
                const dx = Math.min(18, (sx2 - sx1) * 0.28);
                svgPath(parent, `M ${sx1} ${slurEndY} C ${sx1 + dx} ${slurApexY}, ${sx2 - dx} ${slurApexY}, ${sx2} ${slurEndY}`, hpCol, 1.2);
                if (!hasUpperHP) {
                  svgText(parent, mx, (srcIsDia || dstIsHarm) ? (y - 11) : (y - 10), hpLbl, hpCol, isFS ? 10 : 9.5, 'middle', 700, isFS ? { class: 'scArcLabel', ...serifFont } : { class: 'scArcLabel' });
                }
              }
            }
          }
          harmonicBadge = harmonicBadges.join(' · ');
        }

        // Above-TAB harmonic / neckVib / FS strum arrow fallback when called without system-level plan
        if (!hasSysPlan) {
          if (harmonicBadge) {
            const hy = isDual ? tabTop - 35 : tabTop - 16;
            svgText(parent, cx, hy, harmonicBadge, isFS ? pal.ink : pal.accent, 9.5, 'middle', 700,
              isFS ? { class: 'scArcLabel', 'font-family': 'Georgia, "Times New Roman", serif' } : { class: 'scArcLabel' });
          }
          if (hasNeckVib) {
            drawVibratoWave(parent, cx - 10, cx + 10, isDual ? tabTop - 38 : tabTop - 19, isFS ? pal.ink : pal.accent);
          }
        }

        // Strum / Arpeggio arrows: vertical wavy line for Arpeggio (both modes!), straight arrow for Brush
        const pitchedCount = playedStrings.filter(ps => !c.fx?.[ps]?.dead).length;
        const arpDir = pitchedCount >= 2 && (c.arpeggio === 'down' || c.arpeggio === 'up') ? c.arpeggio : null;
        if (!isBoard && (arpDir || (!c.arpeggio && (c.mode === 'down' || c.mode === 'up'))) && playedStrings.length >= 2) {
          if (arpDir) {
            const topY = tabTop + playedStrings[0] * tabGap - 3;
            const botY = tabTop + playedStrings[playedStrings.length - 1] * tabGap + 3;
            const has2DigHere = playedStrings.some(ps => c.f[ps] >= 10);
            const hasGraceHere = playedStrings.some(ps => c.fx?.[ps]?.grace && Number.isInteger(c.fx[ps].grace.fret));
            const prevIt = j > 0 ? items[j - 1] : null;
            const prev2Dig = !!(prevIt?.c?.f?.some(v => v != null && v >= 10));
            const minLeft = prevIt ? (prevIt.cx + (prev2Dig ? 10.5 : 7.5)) : (barLeft + 4.5);
            const baseShift = hasGraceHere ? (has2DigHere ? 23.5 : 21.5) : (has2DigHere ? 12.6 : 10.6);
            const ax = Math.min(cx - 7.5, Math.max(minLeft, cx - baseShift));
            const col = isFS ? pal.ink : pal.accent;
            let d = `M ${ax} ${topY}`;
            const segs = Math.max(3, Math.round((botY - topY) / 5.5));
            const dy = (botY - topY) / segs;
            for (let wi = 0; wi < segs; wi++) {
              const y1 = topY + wi * dy + dy * 0.5;
              const y2 = topY + (wi + 1) * dy;
              const dx = wi % 2 === 0 ? -2.2 : 2.2;
              d += ` Q ${ax + dx} ${y1} ${ax} ${y2}`;
            }
            svgPath(parent, d, col, 1.15);
            if (arpDir === 'down') {
              svgPath(parent, `M ${ax - 3} ${topY + 3.5} L ${ax} ${topY - 1.5} L ${ax + 3} ${topY + 3.5}`, col, 1.2, { class: 'scTabArpHead', 'data-dir': 'down' });
            } else {
              svgPath(parent, `M ${ax - 3} ${botY - 3.5} L ${ax} ${botY + 1.5} L ${ax + 3} ${botY - 3.5}`, col, 1.2, { class: 'scTabArpHead', 'data-dir': 'up' });
            }
          } else if (isFS) {
            if (!hasSysPlan && !c.roll) {
              const ay = isDual ? tabTop - 38 : tabTop - 19;
              drawMiniStrumArrow(parent, cx, ay, c.mode, pal.ink);
            }
          } else {
            const topY = tabTop + playedStrings[0] * tabGap - 3;
            const botY = tabTop + playedStrings[playedStrings.length - 1] * tabGap + 3;
            const has2DigHere = playedStrings.some(ps => c.f[ps] >= 10);
            const prevIt = j > 0 ? items[j - 1] : null;
            const prev2Dig = !!(prevIt?.c?.f?.some(v => v != null && v >= 10));
            const minLeft = prevIt ? (prevIt.cx + (prev2Dig ? 10.5 : 7.5)) : (barLeft + 5.5);
            const wantAx = cx - (has2DigHere ? 12.2 : 10.2);
            const ax = Math.min(cx - 7.5, Math.max(minLeft, wantAx));
            const col = c.roll ? pal.accent : pal.muted;
            svgPath(parent, `M ${ax} ${topY} V ${botY}`, col, 1.15);
            if (c.mode === 'down') {
              svgPath(parent, `M ${ax - 3} ${topY + 4} L ${ax} ${topY - 1} L ${ax + 3} ${topY + 4}`, col, 1.2, { class: 'scTabStrumHead', 'data-dir': 'down' });
            } else {
              svgPath(parent, `M ${ax - 3} ${botY - 4} L ${ax} ${botY + 1} L ${ax + 3} ${botY - 4}`, col, 1.2, { class: 'scTabStrumHead', 'data-dir': 'up' });
            }
          }
        }
      }

      // Bottom articulation & percussion badges fallback when called without system-level plan
      if (!hasSysPlan) {
        const tags = [];
        let hasPMHit = false;
        if (track.withBody && e.hits && e.hits.length) {
          for (const hit of e.hits) {
            let kind = hit[2] || 'body';
            if (kind === 'body' && track.pmBass && hit[3] == null) kind = 'pm';
            if (kind === 'pm') hasPMHit = true;
          }
        }

        if (c) {
          const rhtStrsCol = _columnRightTapStrings(c);
          const wholeRhtCol = _isWholeColumnRightTap(c);
          if (c.roll) tags.push({ t: isFS ? (c.roll >= 4 ? 'Ras.' + c.roll : 'Ras.') : ('Ras.×' + c.roll), col: isFS ? pal.ink : pal.accent, serif: isFS });
          else if (c.tambora) tags.push({ t: 'Tamb.', col: isFS ? pal.ink : pal.accent, serif: isFS });
          else if (c.thumb) tags.push({ t: 'TA', col: isFS ? pal.ink : pal.accent });
          else if (c.am) {
            const amMods = [];
            if (c.glance) amMods.push(_isEn() ? 'Gl' : '轻');
            if (c.nearBridge) amMods.push(_isEn() ? 'Br' : '桥');
            if (c.muteHigh) amMods.push(_isEn() ? 'MH' : '闷高');
            const modSuf = amMods.length ? ('·' + amMods.join('/')) : '';
            if (isFS) tags.push({ t: (hasPMHit ? '+ N.A.' : 'N.A.') + modSuf, col: pal.ink, serif: false });
            else tags.push({ t: (c.mode === 'down' ? 'AM↓' : c.mode === 'up' ? 'AM↑' : 'AM') + modSuf, col: pal.accent });
          }
          else if (wholeRhtCol) tags.push({ t: 'R.H.T.', col: isFS ? pal.ink : pal.accent });
          else if (_boardStroke(c)) {
            if (!isFS) tags.push({ t: _isEn() ? 'Slap' : '板拍', col: pal.accent });
          }
          else if (c.returnStyle === 'light' && _isDeadStroke(c)) tags.push({ t: isFS ? '×' : (_isEn() ? (c.mode === 'down' ? 'Lt↓' : 'Lt↑') : (c.mode === 'down' ? '轻↓' : '轻↑')), col: pal.muted });
          else if (c.slap) tags.push({ t: (isFS || _isEn()) ? 'Slap' : '拍', col: isFS ? pal.ink : pal.accent });
          else if (hasStandaloneLH || Object.values(c.fx || {}).some(f => f.link === 'tap')) tags.push({ t: 'L.H.', col: isFS ? pal.ink : pal.teal });
          else if ((c.mode === 'down' || c.mode === 'up') && c.f.filter(v => v != null).length < 2) {
            tags.push({ t: c.mode === 'down' ? '↓' : '↑', col: pal.muted });
          }
          if (rhtStrsCol.length && !wholeRhtCol) {
            const symStr = rhtStrsCol.map(si => ['①', '②', '③', '④', '⑤', '⑥'][si]).join('');
            tags.push({ t: 'R.H.T.' + symStr, col: isFS ? pal.ink : pal.accent, size: 8.8, cls: 'scRhtColTag' });
          }
          if (c.catchBrush) tags.push({ t: _isEn() ? 'Catch' : '扫收', col: isFS ? pal.ink : pal.muted, size: 8.5 });
          if (c.clearTop) tags.push({ t: _isEn() ? 'BassRing' : '留低', col: isFS ? pal.ink : pal.muted, size: 8.5 });
          const colFxVals = Object.values(c.fx || {});
          const maxAcc = colFxVals.reduce((m, f) => Math.max(m, f?.accent || 0), 0);
          if (maxAcc >= 20) tags.push({ t: '^', col: isFS ? pal.ink : pal.accent, size: 11 });
          else if (maxAcc > 5) tags.push({ t: '>', col: isFS ? pal.ink : pal.accent, size: 11 });
          if (!c.glance && !c.clearTop && colFxVals.some(f => f?.short)) {
            tags.push({ t: '•', col: isFS ? pal.ink : pal.accent, size: 11 });
          }
        }
        if (track.withBody && e.hits && e.hits.length) {
          const seenSyms = new Set();
          for (const hit of e.hits) {
            let kind = hit[2] || 'body';
            if (kind === 'body' && track.pmBass && hit[3] == null) kind = 'pm';
            if (isFS && kind === 'pm' && c?.am) continue;
            const sym = kind === 'pm' ? (isFS ? '+' : 'PM') : kind === 'tap' ? '○' : kind === 'slap' ? '×' : '●';
            if (seenSyms.has(sym)) continue;
            seenSyms.add(sym);
            tags.push({ t: sym, col: isFS ? pal.ink : (kind === 'pm' ? pal.teal : pal.accent), size: isFS && sym === '+' ? 13 : 9.5 });
          }
        }
        const tagBaseY = tabBot + 51;
        tags.forEach((tg, k) => {
          svgText(parent, cx, tagBaseY + k * 17.5, tg.t, tg.col, tg.size || 9.5, 'middle', 700,
            tg.serif ? { 'font-family': 'Georgia, "Times New Roman", serif' } : {});
        });
      }
    }

    // Outgoing cross-system tie half-arcs when next bar starts on a NEW system with a tie beat
    if (barIdx + 1 < bars.length && sysCtx?.barSet && !sysCtx.barSet.has(barIdx + 1)) {
      const nextWritten = _scoreBeats(bars[barIdx + 1]).filter(r => !r.missing);
      const firstNext = nextWritten[0];
      if (firstNext?.tie && !_hasPitch(bars[barIdx + 1].cols?.[firstNext.x])) {
        const lastHere = items.filter(it => !it.emptySlot && !it.rest).at(-1);
        const prevSound = _findPrevSoundingForTie(bars, barIdx + 1, firstNext.x);
        if (lastHere && prevSound) {
          for (let s = 0; s < 6; s++) {
            if (prevSound.col.f[s] == null || prevSound.col.fx?.[s]?.dead) continue;
            const y = tabTop + s * tabGap;
            const sx1 = lastHere.cx + 6.5;
            const sx2 = Math.max(sx1 + 8, barRight - 1);
            const mx = (sx1 + sx2) / 2;
            svgPath(
              parent,
              `M ${sx1.toFixed(1)} ${(y - 4.5).toFixed(1)} Q ${mx.toFixed(1)} ${(y - 11.5).toFixed(1)} ${sx2.toFixed(1)} ${(y - 8).toFixed(1)}`,
              pal.teal, 1.6, { class: 'scTieArc' }
            );
          }
        }
      }
    }

    // Rhythm stems & beams: clear string-6 circled half notes/diamonds (+10) & clear string-1 slurs in dual-voice bars!
    if (isDual) {
      const upTop = hasStr0Slur ? tabTop - 37 : tabTop - 29;
      const upBot = hasStr0Slur ? tabTop - 22 : tabTop - 13;
      drawRhythmStemsAndBeams(parent, bar, poly.upperItems, upTop, upBot, pal, 'up', barLeft);
      drawRhythmStemsAndBeams(parent, bar, poly.lowerItems, tabBot + 10, tabBot + 33, pal, 'down', barLeft);
    } else {
      drawRhythmStemsAndBeams(parent, bar, items, tabBot + 10, tabBot + 33, pal, 'down', barLeft);
    }
  }

  // ------------------------------------------------------------------------
  // 4-Line Acoustic Guitar Body Percussion Staff Engraver
  // ------------------------------------------------------------------------
  function drawPercussionStaff(parent, track, bar, items, percTop, percGap, barLeft, barRight, pal) {
    const percBot = percTop + 3 * percGap;
    for (let r = 0; r < 4; r++) {
      const y = percTop + r * percGap;
      svgPath(parent, `M ${barLeft} ${y} H ${barRight}`, pal.staff, 0.9);
    }

    for (const e of items) {
      if (e.emptySlot) continue;
      const cx = e.cx;
      for (const hit of e.hits || []) {
        let kind = hit[2] || 'body';
        if (kind === 'body' && track.pmBass && hit[3] == null) kind = 'pm';
        const laneIdx = kind === 'tap' ? 0 : kind === 'slap' ? 1 : kind === 'pm' ? 3 : 2;
        const y = percTop + laneIdx * percGap;

        if (laneIdx === 0) {
          // Tap (面板): crisp open circle
          svgEl(parent, 'circle', { cx, cy: y, r: 4.3, fill: pal.halo, stroke: pal.ink, 'stroke-width': 1.6 });
        } else if (laneIdx === 1) {
          // Slap (拍弦): bold X
          svgPath(parent, `M ${cx - 4.2} ${y - 4.2} L ${cx + 4.2} ${y + 4.2} M ${cx + 4.2} ${y - 4.2} L ${cx - 4.2} ${y + 4.2}`, pal.accent, 1.85);
        } else if (laneIdx === 2) {
          // Body (琴箱): filled diamond
          svgEl(parent, 'polygon', {
            points: `${cx},${y - 5} ${cx + 5.2},${y} ${cx},${y + 5} ${cx - 5.2},${y}`,
            fill: pal.ink, stroke: pal.halo, 'stroke-width': 1.2
          });
        } else {
          // PM (掌根底鼓): teal accented bold framed diamond/circle
          svgEl(parent, 'polygon', {
            points: `${cx},${y - 5.6} ${cx + 6},${y} ${cx},${y + 5.6} ${cx - 6},${y}`,
            fill: pal.teal, stroke: pal.halo, 'stroke-width': 1.4
          });
          svgEl(parent, 'circle', { cx, cy: y, r: 2, fill: pal.halo });
        }
      }
      const pAnnot = _cleanUserBeatText(bar, e.x, bar?.annotations?.[e.x]);
      if (pAnnot) {
        const shown = pAnnot.length > 24 ? (pAnnot.slice(0, 23) + '…') : pAnnot;
        svgText(parent, cx, percTop - 8, shown, pal.muted, 9.0, 'middle', 600, { class: 'scArcLabel scBeatAnnot', 'font-style': 'italic' });
      }
    }

    // Rhythm stems below percussion staff
    drawRhythmStemsAndBeams(parent, bar, items, percBot + 6, percBot + 28, pal);
  }


  Object.assign(E, {
    midiToTreble,
    drawTrebleClef,
    drawTimeSig,
    drawChordDiagram,
    drawRestSymbol,
    drawBarlines,
    drawGrandBrace,
    drawRhythmStemsAndBeams,
    drawStandardStaff,
    drawTabStaff,
    drawPercussionStaff,
  });
})(typeof window !== 'undefined' ? window : globalThis);
