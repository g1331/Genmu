/* Genmu Score Engraver — Articulations, Harmonics & System Annotation Planner */
;(function (global) {
  'use strict';
  const E = (global.__genmuEngraver = global.__genmuEngraver || {});
  const {
    _clamp, _std, _pitch, _pitchOctave, _hasPitch, _pitchedMute, _hasMute,
    _isDeadStroke, _boardStroke, _octaveHarmonic, _isStringRightTap,
    _columnRightTapStrings, _isWholeColumnRightTap, _isStringTapH,
    _effectiveTuningAt, _formatTuningChangeLabel, _isEn, _baseCaposOf,
    _effectiveCapoAt, _isUniformCapo, _caposEqual, _formatCapoLabel,
    estimateTextWidth, _cleanUserBeatText, _linkType, isValidLegatoSlur,
    create2DPacker, analyzePolyphonicBar, trackStringNote, trackNearby,
    svgEl, svgPath, svgText,
  } = E;

  function drawCapoStringDots(parent, startX, centerY, capos, pal, color) {
    // 6 crisp micro circles left-to-right representing 6th (low E) -> 1st (high e) string
    const col = color || pal.accent;
    const minC = Math.min(...capos);
    const g = svgEl(parent, 'g', { class: 'scCapoDots', 'aria-hidden': 'true' });
    for (let idx = 0; idx < 6; idx++) {
      const s = 5 - idx;
      const cx = startX + idx * 6.0;
      const clamped = minC === 0 ? capos[s] > 0 : capos[s] > minC;
      svgEl(g, 'circle', {
        cx: cx.toFixed(1),
        cy: centerY.toFixed(1),
        r: 2.0,
        fill: clamped ? col : 'none',
        stroke: col,
        'stroke-width': clamped ? 0.9 : 1.05
      });
    }
  }


  function computeHarmonicTapInfo(f, fx, open) {
    const isFretted = !!(fx && (fx.harmonicType === 2 || (fx.tapH && f > 0 && fx.harmonicType !== 1)));
    if (fx?.touch != null) {
      const off = Math.max(0, fx.touch - (f || 0));
      return { fret: fx.touch, offset: isFretted ? (off || 12) : fx.touch, fretted: isFretted };
    }
    if (isFretted) {
      const delta = fx.pitch != null ? Math.round(fx.pitch - (open + f)) : 12;
      const offset = delta === 19 ? 7 : delta === 24 ? 5 : delta === 28 ? 9 : delta === 31 ? 3 : 12;
      return { fret: f + offset, offset, fretted: true };
    }
    return { fret: f, offset: f, fretted: false };
  }

  function drawDiamondFret(parent, cx, cy, label, pal, strokeColor) {
    const s = String(label);
    const rx = s.length > 1 ? 8.8 : 6.9;
    const ry = 6.7;
    svgEl(parent, 'polygon', {
      points: `${cx.toFixed(1)},${(cy - ry).toFixed(1)} ${(cx + rx).toFixed(1)},${cy.toFixed(1)} ${cx.toFixed(1)},${(cy + ry).toFixed(1)} ${(cx - rx).toFixed(1)},${cy.toFixed(1)}`,
      fill: pal.halo,
      stroke: strokeColor || pal.ink,
      'stroke-width': 1.05
    });
    svgText(parent, cx, cy + (s.length > 1 ? 3.2 : 3.5), s, strokeColor || pal.ink, s.length > 1 ? 9.2 : 10.5, 'middle', 700, {
      'font-family': 'Consolas, "Segoe UI", sans-serif'
    });
  }

  function drawSmallHarmDiamond(parent, cx, cy, pal, strokeColor) {
    const rx = 3.2;
    const ry = 3.6;
    svgEl(parent, 'polygon', {
      points: `${cx.toFixed(1)},${(cy - ry).toFixed(1)} ${(cx + rx).toFixed(1)},${cy.toFixed(1)} ${cx.toFixed(1)},${(cy + ry).toFixed(1)} ${(cx - rx).toFixed(1)},${cy.toFixed(1)}`,
      fill: pal.halo,
      stroke: strokeColor || pal.accent,
      'stroke-width': 1.1
    });
  }


  function drawMiniStrumArrow(parent, cx, y, dir, color) {
    // Crisp compact publication-style down/up stroke arrow outside the staff
    svgPath(parent, `M ${cx.toFixed(1)} ${(y - 5.5).toFixed(1)} V ${(y + 5.5).toFixed(1)}`, color, 1.15);
    if (dir === 'down') {
      svgPath(parent, `M ${(cx - 2.6).toFixed(1)} ${(y + 2.2).toFixed(1)} L ${cx.toFixed(1)} ${(y + 6.2).toFixed(1)} L ${(cx + 2.6).toFixed(1)} ${(y + 2.2).toFixed(1)}`, color, 1.15);
    } else {
      svgPath(parent, `M ${(cx - 2.6).toFixed(1)} ${(y - 2.2).toFixed(1)} L ${cx.toFixed(1)} ${(y - 6.2).toFixed(1)} L ${(cx + 2.6).toFixed(1)} ${(y - 2.2).toFixed(1)}`, color, 1.15);
    }
  }


  function drawVibratoWave(parent, x1, x2, y, color) {
    const w = Math.max(14, x2 - x1);
    const seg = 5.5;
    const count = Math.max(3, Math.floor(w / seg));
    let d = `M ${x1.toFixed(1)} ${y.toFixed(1)}`;
    for (let k = 0; k < count; k++) {
      const mx = x1 + (k + 0.5) * seg;
      const ex = x1 + (k + 1) * seg;
      const dy = k % 2 === 0 ? -2.6 : 2.6;
      d += ` Q ${mx.toFixed(1)} ${(y + dy).toFixed(1)} ${ex.toFixed(1)} ${y.toFixed(1)}`;
    }
    svgPath(parent, d, color, 1.25);
  }


  // ------------------------------------------------------------------------
  // System-Level Above-TAB & Below-TAB Annotation Planner (0-Collision Packing)
  // ------------------------------------------------------------------------
  function computeBeatHarmonicBadge(c, tuning, capos, absoluteFrets, isFS) {
    if (!c || !_hasPitch(c) || _boardStroke(c)) return '';
    const badges = [];
    for (let s = 0; s < 6; s++) {
      if (c.f[s] == null) continue;
      const fx = c.fx?.[s] || {};
      if (fx.pitch == null) continue;
      const openPitch = tuning[s] + (capos[s] || 0);
      const isTapHarm = _isStringTapH(c, s);
      const isAH = _octaveHarmonic(fx, openPitch, c.f[s]);
      const strCapo = capos[s] || 0;
      const useAbs = !!absoluteFrets && strCapo > 0;
      const rawF = c.f[s];
      const dispF = useAbs && rawF > 0 ? rawF + strCapo : rawF;
      const tapInfo = computeHarmonicTapInfo(rawF, fx, openPitch);

      let lbl = '';
      if (isFS) {
        if (isTapHarm || isAH || fx.harmonicType === 2) {
          lbl = isTapHarm ? `T.Harm.${tapInfo.offset}` : (tapInfo.offset !== 12 ? `A.H.+${tapInfo.offset}` : 'A.H.');
        } else {
          const nhText = fx.touch != null ? String(useAbs ? fx.touch + strCapo : fx.touch) : String(dispF);
          lbl = `Harm.${nhText}`;
        }
      } else if (isTapHarm && (fx.harmonicType === 2 || isAH)) {
        lbl = `T.H. +${tapInfo.offset} (${_pitchOctave(fx.pitch)})`;
      } else {
        const pitchStr = _pitchOctave(fx.pitch);
        if (!isTapHarm && (isAH || fx.harmonicType === 2) && tapInfo.offset !== 12) {
          lbl = `A.H. +${tapInfo.offset} (${pitchStr})`;
        } else {
          const hKind = isTapHarm ? 'T.H.' : (isAH || fx.harmonicType === 2 ? 'A.H.' : 'N.H.');
          lbl = `${hKind} ${pitchStr}`;
        }
      }
      if (lbl && !badges.includes(lbl)) badges.push(lbl);
    }
    return badges.join(' · ');
  }

  function planTrackSystemAnnotations(track, ti, barGeoms, sysCtx, safeTm, absoluteFrets, isFS, pal, clampMinX, clampMaxX, trackTl = null) {
    const abovePacker = create2DPacker(12.5, 3.5);
    const belowPacker = create2DPacker(14.0, 3.5);
    const tl = trackTl || (typeof buildTuningTimeline === 'function' ? buildTuningTimeline(track) : null);
    const strumArrows = [];
    const pmSpans = [];
    const harmItems = [];
    const neckVibs = [];
    const pegItems = [];
    const snapItems = [];
    const zoneItems = [];
    const annotItems = [];
    const belowRaw = [];
    const barPolys = new Map();
    const barStr0Slur = new Map();
    let hasDualInSys = false;

    const bars = track.bars;
    const tuning = track.tuning;

    for (const bg of barGeoms) {
      const { bd, barIdx, barLeft, barRight, padLeft, tickToCx } = bg;
      const pt = bd.perTrack[ti];
      if (!pt) continue;
      const bar = pt.bar;
      const capos = pt.barCapos || _effectiveCapoAt(track, barIdx);
      const items = pt.items.map(it => ({ ...it, cx: tickToCx.get(it.x) ?? (barLeft + padLeft) }));
      const poly = isFS ? analyzePolyphonicBar(items) : null;
      const isDual = !!poly?.isDual;
      if (isDual) hasDualInSys = true;
      barPolys.set(barIdx, poly);

      // 1. Reserve string-0 (s === 0) slur/slide/buzz/vib/bend obstacles in abovePacker & detect string-0 slurs for dual-voice beam clearance
      let hasStr0Slur = false;
      for (let j = 0; j < items.length; j++) {
        const e = items[j];
        if (e.emptySlot || !e.c || !_hasPitch(e.c) || _boardStroke(e.c)) continue;
        const c = e.c;
        const cx = e.cx;
        if (c.f[0] != null) {
          const fx = c.fx?.[0] || {};
          const isHarm = fx.pitch != null;
          if (['auto', 'light', 'grit'].includes(fx.buzzMode) && !fx.dead && !fx.glideIn && !isHarm) {
            abovePacker.reserve(cx - 14, cx - 5, -3.5, 5.5);
          }
          if (Number.isInteger(fx.finger) && fx.finger >= 0 && fx.finger <= 4 && !fx.dead) {
            abovePacker.reserve(cx - 13, cx + 13, -5.5, 4.5);
          }
          if (Number.isInteger(fx.rhFinger) && fx.rhFinger >= 0 && fx.rhFinger <= 4 && !fx.dead) {
            abovePacker.reserve(cx - 13, cx + 13, -5.5, 4.5);
          }
          if (_isStringRightTap(c, 0) && !_isWholeColumnRightTap(c)) {
            abovePacker.reserve(cx - 15, cx + 16, -5.5, 4.5);
          }
          if (fx.vib && !c.neckVib) {
            abovePacker.reserve(cx - 9, cx + 9, -8, 4.5);
          }
          if (fx.bend) {
            abovePacker.reserve(cx + 6, cx + 16, -8, 4.5);
          }
          const noteObj = trackStringNote(bars, safeTm, barIdx, e.x, 0);
          const nextNote = trackNearby(bars, safeTm, noteObj, 1);
          const ltype = _linkType(noteObj, nextNote);
          if (ltype && !((ltype === 'hammer' || ltype === 'pull') && !isValidLegatoSlur(noteObj, nextNote))) {
            const destItem = nextNote && nextNote.i === barIdx ? items.find(it => it.x === nextNote.x) : null;
            const sysDestCx = (!destItem && nextNote && sysCtx?.beatCx)
              ? sysCtx.beatCx.get(`${nextNote.i}:${nextNote.x}`)
              : null;
            const wrapsLine = !destItem && sysDestCx == null && !fx.exit;
            const x2 = destItem ? destItem.cx : (sysDestCx != null ? sysDestCx : barRight - 1);
            if (fx.slide && !fx.exit) {
              const mx = (cx + x2) / 2;
              const ly = fx.slideLegato ? -11.5 : -6.5;
              abovePacker.reserve(mx - 10, mx + 10, ly, 6.2);
              if (fx.slideLegato) hasStr0Slur = true;
            } else if (!fx.slide) {
              const sx1 = cx + 5;
              const sx2 = Math.max(sx1 + 8, wrapsLine ? barRight - 1 : x2 - 5);
              const mx = (sx1 + sx2) / 2;
              abovePacker.reserve(mx - 10, mx + 10, -10, 6.2);
              hasStr0Slur = true;
            }
          }
        }
      }
      barStr0Slur.set(barIdx, hasStr0Slur);

      // Layer cleanly: string-0 slurs (-10..-19) < dual upper beams (-29..-13 or -37..-22) < P.M. / Harm / strum arrows
      const startAboveY = isDual ? (hasStr0Slur ? -48 : -40) : -16;

      // 2. Collect P.M. spans in this bar
      let pmRunStart = null;
      for (let j = 0; j < items.length; j++) {
        const e = items[j];
        const muted = !e.emptySlot && _hasMute(e.c);
        if (muted) {
          if (pmRunStart == null) pmRunStart = Math.max(barLeft + 3, e.cx - 8);
          const nextMuted = items[j + 1] && !items[j + 1].emptySlot && _hasMute(items[j + 1].c);
          if (!nextMuted) {
            const endX = Math.min(barRight - 3, e.cx + 9);
            const lineStart = pmRunStart + 25;
            pmSpans.push({
              kind: 'pm',
              x: pmRunStart,
              lineStart,
              endX,
              x1: pmRunStart - 2,
              x2: Math.max(lineStart, endX) + 2,
              startY: startAboveY
            });
            pmRunStart = null;
          }
        } else {
          pmRunStart = null;
        }
      }

      // 3. Collect consecutive identical harmonic labels (collapsed into dashed bracket spans!) + strum arrows + neckVib
      let harmRun = null;
      const barSpanW = barRight - barLeft;
      const clampHarmCenter = (rawCx, textW) => {
        if (barSpanW > textW + 8) {
          return _clamp(rawCx, Math.max(clampMinX + textW / 2, barLeft + 3 + textW / 2), Math.min(clampMaxX - textW / 2, barRight - 3 - textW / 2));
        }
        return _clamp(rawCx, clampMinX + textW / 2, clampMaxX - textW / 2);
      };
      const flushHarmRun = () => {
        if (!harmRun) return;
        const { label, beats, startY } = harmRun;
        const textW = estimateTextWidth(label, 9.5) + 5;
        if (beats.length >= 2) {
          const firstCx = beats[0].cx;
          const lastCx = beats[beats.length - 1].cx;
          const anchorX = Math.max(barLeft + 3, firstCx - 8);
          const endX = Math.min(barRight - 3, lastCx + 9);
          const lineStart = anchorX + Math.round(estimateTextWidth(label, 9.5) * 0.92) + 4;
          if (endX > lineStart + 6) {
            harmItems.push({
              kind: 'harmSpan',
              label,
              x: anchorX,
              lineStart,
              endX,
              x1: anchorX - 2,
              x2: endX + 2,
              startY
            });
          } else {
            const midX = clampHarmCenter((firstCx + lastCx) / 2, textW);
            harmItems.push({
              kind: 'harmSingle',
              label,
              x: midX,
              x1: midX - textW / 2,
              x2: midX + textW / 2,
              startY
            });
          }
        } else {
          const cx = clampHarmCenter(beats[0].cx, textW);
          harmItems.push({
            kind: 'harmSingle',
            label,
            x: cx,
            x1: cx - textW / 2,
            x2: cx + textW / 2,
            startY
          });
        }
        harmRun = null;
      };

      // Reserve below-TAB tuplet brackets/numbers in row 0 (consuming full contiguous tuplet group!)
      const beamItems = items.filter(e => !e.emptySlot && !e.missing);
      let tupletSkipUntil = -1;
      for (let j = 0; j < beamItems.length; j++) {
        const e = beamItems[j];
        if (e.tuplet > 1 && j > tupletSkipUntil) {
          let endIdx = j;
          while (endIdx + 1 < beamItems.length && (endIdx - j + 1) < e.tuplet && beamItems[endIdx + 1].tuplet === e.tuplet) {
            endIdx++;
          }
          tupletSkipUntil = endIdx;
          const last = beamItems[endIdx];
          const lx = e.cx - 4;
          const rx = (last ? last.cx : e.cx) + 4;
          const mid = (lx + rx) / 2;
          belowPacker.reserve(Math.min(lx, mid - 8), Math.max(rx, mid + 8), 45, 7.5);
        }
      }

      // 3b. Collect mid-song peg detuning badges (`bar.tuningChanges`) grouped by tick
      if (Array.isArray(bar?.tuningChanges) && bar.tuningChanges.length) {
        const byPegTick = new Map();
        for (const entry of bar.tuningChanges) {
          const tx = Math.round(Number(entry?.[0]) || 0);
          if (!byPegTick.has(tx)) byPegTick.set(tx, []);
          byPegTick.get(tx).push(entry);
        }
        for (const [tx, list] of byPegTick.entries()) {
          const prevT = _effectiveTuningAt(track, barIdx, tx, { excludeAt: true, timeline: tl });
          const lbl = list.map(en => _formatTuningChangeLabel(en, prevT[en[1]])).filter(Boolean).join(' ');
          if (!lbl) continue;
          const rawCx = tickToCx.get(tx) ?? (barLeft + padLeft + (tx / Math.max(1, bar.len || 3840)) * Math.max(16, (barRight - barLeft) - padLeft - 8));
          const tw = estimateTextWidth(lbl, 9.5) + 8;
          const cx = _clamp(rawCx, clampMinX + tw / 2, clampMaxX - tw / 2);
          pegItems.push({ kind: 'pegDetune', label: lbl, x: cx, x1: cx - tw / 2, x2: cx + tw / 2, startY: startAboveY });
        }
      }

      // 3c. Collect user beat text annotations (`bar.annotations`)
      if (bar?.annotations && typeof bar.annotations === 'object') {
        const annKeys = Object.keys(bar.annotations).map(Number).filter(Number.isFinite).sort((a, z) => a - z);
        for (const tx of annKeys) {
          const txt = _cleanUserBeatText(bar, tx, bar.annotations[tx]);
          if (!txt) continue;
          const shown = txt.length > 28 ? (txt.slice(0, 27) + '…') : txt;
          const rawCx = tickToCx.get(tx) ?? (barLeft + padLeft + (tx / Math.max(1, bar.len || 3840)) * Math.max(16, (barRight - barLeft) - padLeft - 8));
          const tw = estimateTextWidth(shown, 9.2) + 8;
          const loX = (barSpanW > tw + 10) ? Math.max(clampMinX + tw / 2, barLeft + 4 + tw / 2) : (clampMinX + tw / 2);
          const hiX = (barSpanW > tw + 10) ? Math.min(clampMaxX - tw / 2, barRight - 4 - tw / 2) : (clampMaxX - tw / 2);
          const cx = _clamp(rawCx, loX, Math.max(loX, hiX));
          annotItems.push({ kind: 'userAnnot', label: shown, fullText: txt, x: cx, x1: cx - tw / 2, x2: cx + tw / 2, startY: startAboveY });
        }
      }

      for (let j = 0; j < items.length; j++) {
        const e = items[j];
        const hasStandaloneStop = !!(Array.isArray(bar?.stops) && bar.stops.includes(e.x));
        if (e.emptySlot && !hasStandaloneStop) continue;
        const c = e.c;
        const cx = e.cx;

        const beatTuning = _effectiveTuningAt(track, barIdx, e.x, { settled: true, timeline: tl });
        const badge = (!e.rest && c) ? computeBeatHarmonicBadge(c, beatTuning, capos, absoluteFrets, isFS) : '';
        if (badge) {
          if (harmRun && harmRun.label === badge) {
            harmRun.beats.push(e);
          } else {
            flushHarmRun();
            harmRun = { label: badge, beats: [e], startY: startAboveY };
          }
        } else {
          flushHarmRun();
        }

        let hasStandaloneLH = false;
        if (c && _hasPitch(c)) {
          const isBoard = _boardStroke(c);
          const playedStrings = [];
          if (!isBoard) {
            for (let s = 0; s < 6; s++) {
              if (c.f[s] == null) continue;
              playedStrings.push(s);
              const fx = c.fx?.[s] || {};
              if (fx.link === 'hammer') {
                const noteObj = trackStringNote(bars, safeTm, barIdx, e.x, s);
                const prevNote = trackNearby(bars, safeTm, noteObj, -1);
                if (!prevNote || !isValidLegatoSlur(prevNote, noteObj)) {
                  hasStandaloneLH = true;
                }
              }
            }
          }
          if (c.neckVib) {
            neckVibs.push({ kind: 'neckVib', x1: cx - 10, x2: cx + 10, startY: startAboveY });
          }
          if (!isBoard && playedStrings.some(ps => c.fx?.[ps]?.snap && !c.fx?.[ps]?.dead)) {
            snapItems.push({ kind: 'bartokSnap', x: cx, x1: cx - 6, x2: cx + 6, startY: startAboveY });
          }
          if (!isBoard) {
            const zSet = [];
            for (const ps of playedStrings) {
              const z = c.fx?.[ps]?.zone;
              if (z && !c.fx?.[ps]?.dead) {
                const zLbl = z === 'tasto' ? 'S.T.' : z === 'bridge' ? 'Pont.' : z === 'capo' ? (_isEn() ? 'B.Capo' : '夹后') : (_isEn() ? 'B.Nut' : '枕后');
                if (!zSet.includes(zLbl)) zSet.push(zLbl);
              }
            }
            if (zSet.length) {
              const lbl = zSet.join('/');
              const tw = estimateTextWidth(lbl, 9.0) + 6;
              const zx = _clamp(cx, clampMinX + tw / 2, clampMaxX - tw / 2);
              zoneItems.push({ kind: 'pluckZone', label: lbl, x: zx, x1: zx - tw / 2, x2: zx + tw / 2, startY: startAboveY });
            }
          }
          if (isFS && !isBoard && !c.roll && c.arpeggio !== 'down' && c.arpeggio !== 'up' && (c.mode === 'down' || c.mode === 'up') && playedStrings.length >= 2) {
            strumArrows.push({
              kind: 'strumArrow',
              x: cx,
              dir: c.mode,
              x1: cx - 4.8,
              x2: cx + 4.8,
              startY: startAboveY
            });
          }
        }

        // Collect below-TAB articulation & percussion tags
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
        if (e.sfx && e.sfx.length) {
          for (const se of e.sfx) {
            const kind = se[1], arg = se[3] || 0;
            if (kind === 'golpe') {
              const lbl = arg === 1
                ? (isFS ? 'Π↑' : (_isEn() ? 'Golpe↑' : 'Π↑'))
                : (isFS ? 'Π' : (_isEn() ? 'Golpe' : 'Π护板'));
              tags.push({ t: lbl, col: isFS ? pal.ink : pal.accent, size: 9.2, cls: 'scSfxTag scSfxGolpe' });
            } else if (kind === 'brush') {
              tags.push({ t: _isEn() ? 'Swish' : '擦箱', col: isFS ? pal.ink : pal.teal, size: 9.0, cls: 'scSfxTag scSfxBrush' });
            } else if (kind === 'scrape') {
              tags.push({ t: arg === 1 ? (_isEn() ? 'Scr↑' : '刮↑') : (_isEn() ? 'Scr↓' : '刮↓'), col: isFS ? pal.ink : pal.blue, size: 9.0, cls: 'scSfxTag scSfxScrape' });
            } else if (kind === 'choke') {
              tags.push({ t: _isEn() ? 'Choke' : '切', col: isFS ? pal.ink : pal.danger, size: 9.2, cls: 'scSfxTag scSfxChoke' });
            }
          }
        }
        const hasChokeHere = !!(e.sfx && e.sfx.some(se => se[1] === 'choke'));
        const hasStopHere = Array.isArray(bar?.stops) && bar.stops.includes(e.x);
        if (!_hasPitch(c) && !hasChokeHere) {
          if (!e.rest && hasStopHere) {
            tags.push({ t: _isEn() ? 'Stop' : '止', col: isFS ? pal.ink : pal.muted, size: 8.8, cls: 'scStopTag' });
          } else if (e.rest && Array.isArray(bar?.stops) && !hasStopHere) {
            tags.push({ t: _isEn() ? 'Ring' : '续', col: isFS ? pal.ink : pal.teal, size: 8.6, cls: 'scKeepRingTag' });
          }
        }
        if (tags.length) belowRaw.push({ cx, tags });
      }
      flushHarmRun();
    }

    // Pack all above-TAB items into non-overlapping lanes (priority: strum arrows -> P.M. -> harmonics -> neckVib)
    const abovePlaced = [];
    let maxAboveExtent = 0;
    const placeAboveList = (list, halfH = 6.2) => {
      for (const it of list) {
        const yOff = abovePacker.place(it.x1, it.x2, it.startY, -14.0, halfH);
        abovePlaced.push({ ...it, yOff });
        maxAboveExtent = Math.max(maxAboveExtent, -yOff + 13);
      }
    };
    placeAboveList(strumArrows, 6.6);
    placeAboveList(snapItems, 6.5);
    placeAboveList(pmSpans, 6.2);
    placeAboveList(harmItems, 6.2);
    placeAboveList(zoneItems, 6.2);
    placeAboveList(neckVibs, 4.8);
    placeAboveList(pegItems, 6.6);
    placeAboveList(annotItems, 6.2);
    if (hasDualInSys) {
      const anyStr0 = [...barStr0Slur.values()].some(Boolean);
      maxAboveExtent = Math.max(maxAboveExtent, anyStr0 ? 48 : 40);
    }

    // Pack all below-TAB tags into clean non-overlapping vertical & horizontal rows (clear of beams at +33 and tuplets at +45!)
    const belowPlaced = [];
    let maxBelowExtent = 0;
    const TAG_BASE_Y = 51;
    const TAG_STEP_Y = 17.5;
    for (const beat of belowRaw) {
      let curStartY = TAG_BASE_Y;
      for (const tg of beat.tags) {
        const fs = tg.size || 9.5;
        const w = estimateTextWidth(tg.t, fs) + 6;
        const halfH = fs >= 12 ? 9.0 : 6.5;
        const tx = _clamp(beat.cx, clampMinX + w / 2, clampMaxX - w / 2);
        const yOff = belowPacker.place(tx - w / 2, tx + w / 2, curStartY, TAG_STEP_Y, halfH);
        belowPlaced.push({ x: tx, yOff, tg });
        maxBelowExtent = Math.max(maxBelowExtent, yOff + 12);
        curStartY = yOff + TAG_STEP_Y;
      }
    }

    return { abovePlaced, belowPlaced, maxAboveExtent, maxBelowExtent, hasDualInSys, barPolys, barStr0Slur };
  }

  function renderTrackSystemAnnotations(parent, tabTop, tabBot, plan, pal, isFS) {
    if (!plan) return;
    const harmFont = isFS ? { class: 'scArcLabel', 'font-family': 'Georgia, "Times New Roman", serif' } : { class: 'scArcLabel' };
    for (const it of plan.abovePlaced) {
      const y = tabTop + it.yOff;
      if (it.kind === 'strumArrow') {
        drawMiniStrumArrow(parent, it.x, y - 3, it.dir, pal.ink);
      } else if (it.kind === 'pm') {
        const col = isFS ? pal.ink : pal.teal;
        svgText(parent, it.x, y, 'P.M.', col, 9.5, 'start', 700, { class: 'scArcLabel', 'font-style': 'italic' });
        if (it.endX > it.lineStart + 4) {
          svgPath(parent, `M ${it.lineStart} ${y - 3} H ${it.endX} V ${y + 2}`, col, 1.0, { 'stroke-dasharray': '3 2.5' });
        }
      } else if (it.kind === 'harmSpan') {
        const col = isFS ? pal.ink : pal.accent;
        svgText(parent, it.x, y, it.label, col, 9.5, 'start', 700, harmFont);
        svgPath(parent, `M ${it.lineStart} ${y - 3} H ${it.endX} V ${y + 2}`, col, 1.0, { 'stroke-dasharray': '3 2.5' });
      } else if (it.kind === 'harmSingle') {
        const col = isFS ? pal.ink : pal.accent;
        svgText(parent, it.x, y, it.label, col, 9.5, 'middle', 700, harmFont);
      } else if (it.kind === 'bartokSnap') {
        const col = isFS ? pal.ink : pal.accent;
        const cy = y - 2.5;
        const g = svgEl(parent, 'g', { class: 'scBartokSnap', 'aria-hidden': 'true' });
        svgEl(g, 'circle', { cx: it.x.toFixed(1), cy: cy.toFixed(1), r: 3.9, fill: 'none', stroke: col, 'stroke-width': 1.25 });
        svgPath(g, `M ${it.x.toFixed(1)} ${(cy - 0.8).toFixed(1)} V ${(cy - 6.6).toFixed(1)}`, col, 1.35);
      } else if (it.kind === 'pluckZone') {
        const col = isFS ? pal.ink : pal.teal;
        svgText(parent, it.x, y, it.label, col, 9.0, 'middle', 700, { class: 'scArcLabel scPluckZone', 'font-style': 'italic' });
      } else if (it.kind === 'neckVib') {
        drawVibratoWave(parent, it.x1, it.x2, y - 3.5, isFS ? pal.ink : pal.accent);
      } else if (it.kind === 'pegDetune') {
        const col = isFS ? pal.ink : pal.blue;
        const w = it.x2 - it.x1;
        svgEl(parent, 'rect', {
          x: it.x1.toFixed(1), y: (y - 9.5).toFixed(1), width: w.toFixed(1), height: 13.5, rx: 3,
          fill: pal.badgeBg, stroke: col, 'stroke-width': 0.9, class: 'scPegBadge'
        });
        svgText(parent, it.x, y + 0.4, it.label, col, 9.2, 'middle', 700, { class: 'scArcLabel', 'font-family': 'Consolas, monospace' });
      } else if (it.kind === 'userAnnot') {
        const col = isFS ? pal.ink : pal.muted;
        const txtEl = svgText(parent, it.x, y, it.label, col, 9.2, 'middle', 600, {
          class: 'scArcLabel scBeatAnnot',
          'font-style': 'italic'
        });
        if (it.fullText && it.fullText !== it.label) {
          const ttl = svgEl(txtEl, 'title', {});
          ttl.textContent = it.fullText;
        }
      }
    }

    for (const it of plan.belowPlaced) {
      const tg = it.tg;
      const attrs = {};
      if (tg.serif) attrs['font-family'] = 'Georgia, "Times New Roman", serif';
      if (tg.cls) attrs.class = tg.cls;
      svgText(parent, it.x, tabBot + it.yOff, tg.t, tg.col, tg.size || 9.5, 'middle', 700, attrs);
    }
  }


  Object.assign(E, {
    drawCapoStringDots,
    computeHarmonicTapInfo,
    drawDiamondFret,
    drawSmallHarmDiamond,
    drawMiniStrumArrow,
    drawVibratoWave,
    computeBeatHarmonicBadge,
    planTrackSystemAnnotations,
    renderTrackSystemAnnotations,
  });
})(typeof window !== 'undefined' ? window : globalThis);
