/* ==========================================================================
   Genmu 2.28 Phase 2 — Publication-Grade Vector Score Engraving Engine
   Global export: window.ScoreCanvas
   Features:
     - Dual-axis theme persistence (UI dark/light × Paper white/warm/dark)
     - A4 Page View & Continuous Flow View + Vector Print (@media print)
     - Optional 5-line Treble Clef (8vb) Standard Staff aligned with 6-line TAB
     - Native fingerstyle notation: haloed frets, N.H./A.H./T.H. with sounding
       pitch labels (e.g. 12◇ B4), P.M. brackets, H/P Bezier slurs, S/S· slides,
       vibrato waves, boardSlap ☒, strum arrows, Ras. rolls, AM/TA/RHT, hits
     - Pure Acoustic Guitar 4-line Percussion Track Staff (面板/拍弦/琴箱/PM)
     - Multi-Track Grand Score Mode with shared vertical beat alignment & brace
     - Direct WYSIWYG clicking (including empty bars), Shift/drag range select,
       collapsible per-system Velocity Bar Lane, O(1) 25ms playback follow
   ========================================================================== */
(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const THEME_STORAGE_KEY = 'genmu_theme_v1';
  const VIEW_STORAGE_KEY = 'genmu_view_v1';

  const DEFAULT_THEME = { ui: 'dark', paper: 'white' };
  const DEFAULT_VIEW = {
    layout: 'page',
    showStaff: false,
    grandScore: false,
    zoom: 1.0,
    showVelocity: false,
    absoluteFrets: false,
    notationStyle: 'standard'
  };

  const VALID_UI = new Set(['dark', 'light']);
  const VALID_PAPER = new Set(['white', 'warm', 'dark']);
  const VALID_LAYOUT = new Set(['page', 'spread', 'flow']);
  const VALID_NOTATION_STYLE = new Set(['standard', 'fingerstyle']);

  const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const NOTE_VALUES = [1, 2, 4, 8, 16, 32, 64, 128, 256];
  const DIATONIC_MAP = [
    [0, ''], [0, '♯'], [1, ''], [1, '♯'], [2, ''],
    [3, ''], [3, '♯'], [4, ''], [4, '♯'], [5, ''], [5, '♯'], [6, '']
  ];

  const KNOWN_TUNINGS = [
    ['Standard', [64, 59, 55, 50, 45, 40]],
    ['Drop D', [64, 59, 55, 50, 45, 38]],
    ['Drop C♯', [64, 59, 54, 49, 44, 37]],
    ['Drop C', [64, 59, 55, 50, 45, 36]],
    ['DADGAD', [62, 57, 55, 50, 45, 38]],
    ['Open D', [62, 57, 54, 49, 45, 38]],
    ['Open G', [62, 59, 55, 50, 43, 38]],
    ['C G D G A D', [62, 57, 55, 50, 43, 36]],
    ['Half-Step Down', [63, 58, 54, 49, 44, 39]]
  ];

  const PERC_LANES = [
    { key: 'tap', label: '面板', enLabel: 'Top', desc: '敲面板 (Tap)', enDesc: 'Top Tap', symbol: '○' },
    { key: 'slap', label: '拍弦', enLabel: 'Slap', desc: '拍弦 (Slap)', enDesc: 'String Slap', symbol: '×' },
    { key: 'body', label: '琴箱', enLabel: 'Body', desc: '拍琴箱 (Body)', enDesc: 'Body Hit', symbol: '◆' },
    { key: 'pm', label: 'PM', enLabel: 'PM', desc: '掌根底鼓 (PM)', enDesc: 'Palm Kick (PM)', symbol: '◈' }
  ];

  // ------------------------------------------------------------------------
  // Safe bridges to Genmu global functions (graceful standalone fallbacks)
  // ------------------------------------------------------------------------
  function _clamp(n, lo, hi) {
    if (typeof clamp === 'function') return clamp(n, lo, hi);
    return Math.max(lo, Math.min(hi, n));
  }

  function _std() {
    return typeof std !== 'undefined' && Array.isArray(std) ? std : [64, 59, 55, 50, 45, 40];
  }

  function _pitch(n) {
    if (typeof pitch === 'function') return pitch(n);
    return NOTE_NAMES[((n % 12) + 12) % 12];
  }

  function _pitchOctave(midi) {
    return _pitch(midi) + (Math.floor(midi / 12) - 1);
  }

  function _shapes() {
    return typeof shapes !== 'undefined' && shapes ? shapes : {};
  }

  function _hasPitch(c) {
    return !!(c && Array.isArray(c.f) && c.f.some(n => n != null));
  }

  function _pitchedMute(c, s) {
    if (typeof pitchedMute === 'function') return pitchedMute(c, s);
    if (!c || c.f?.[s] == null || c.fx?.[s]?.dead) return false;
    return c.mode === 'mute' || !!c.fx?.[s]?.mute;
  }

  function _hasMute(c) {
    if (typeof hasMute === 'function') return hasMute(c);
    return !!(c && Array.isArray(c.f) && c.f.some((f, s) => _pitchedMute(c, s)));
  }

  function _isDeadStroke(c) {
    if (typeof isDeadStroke === 'function') return isDeadStroke(c);
    return !!(c && !c.am && !c.tapH && !c.thumb && c.f?.some(f => f != null) &&
      c.f.every((f, s) => f == null || c.fx?.[s]?.dead || c.mode === 'mute'));
  }

  function _boardStroke(c) {
    if (typeof boardStroke === 'function') return boardStroke(c);
    return !!(c && c.boardSlap && c.slap && _isDeadStroke(c));
  }

  function _octaveHarmonic(fx, open, f) {
    if (typeof stoppedHarmonic === 'function') return stoppedHarmonic(fx, open, f);
    if (typeof octaveHarmonic === 'function') return octaveHarmonic(fx, open, f);
    return !!(fx && fx.harmonicType === 2 && fx.pitch != null);
  }

  function _isStringRightTap(c, s) {
    if (typeof isStringRightTap === 'function') return isStringRightTap(c, s);
    if (!c || !Array.isArray(c.f) || c.f[s] == null) return false;
    const fx = c.fx?.[s];
    if (fx?.dead || fx?.pitch != null || fx?.harmonicType != null || fx?.tapH || fx?.rightTap === false) return false;
    const hasExp = c.f.some((v, j) => v != null && c.fx?.[j]?.rightTap === true && !c.fx?.[j]?.dead && c.fx?.[j]?.pitch == null && c.fx?.[j]?.harmonicType == null && !c.fx?.[j]?.tapH);
    return hasExp ? fx?.rightTap === true : c.rightTap === true;
  }

  function _columnRightTapStrings(c) {
    if (typeof columnRightTapStrings === 'function') return columnRightTapStrings(c);
    const out = [];
    if (c && Array.isArray(c.f)) for (let s = 0; s < 6; s++) if (_isStringRightTap(c, s)) out.push(s);
    return out;
  }

  function _isWholeColumnRightTap(c) {
    if (typeof isWholeColumnRightTap === 'function') return isWholeColumnRightTap(c);
    const rht = _columnRightTapStrings(c);
    if (!rht.length) return false;
    let activePitched = 0;
    for (let s = 0; s < 6; s++) if (c.f[s] != null && !c.fx?.[s]?.dead) activePitched++;
    return activePitched > 0 && rht.length === activePitched;
  }

  function _isStringTapH(c, s) {
    if (typeof isStringTapH === 'function') return isStringTapH(c, s);
    if (!c || !Array.isArray(c.f) || c.f[s] == null) return false;
    const fx = c.fx?.[s];
    if (fx?.dead || fx?.tapH === false) return false;
    const hasExp = c.f.some((v, j) => v != null && !c.fx?.[j]?.dead && c.fx?.[j]?.tapH === true);
    if (hasExp) return fx?.tapH === true;
    return c.tapH === true && (fx?.pitch != null || fx?.harmonicType != null);
  }

  function _effectiveTuningAt(source, barIdx = 0, tick = null, opts = {}) {
    if (typeof effectiveTuningAt === 'function') return effectiveTuningAt(source, barIdx, tick, opts);
    return Array.isArray(source?.tuning) && source.tuning.length === 6 ? [...source.tuning] : [..._std()];
  }

  function _formatTuningChangeLabel(entry, prevMidi = null) {
    if (typeof formatTuningChangeLabel === 'function') return formatTuningChangeLabel(entry, prevMidi);
    const s = _clamp(Math.round(Number(entry?.[1]) || 0), 0, 5);
    const tm = _clamp(Math.round(Number(entry?.[2]) || _std()[s]), 15, 95);
    const ramp = Math.max(0, Math.round(Number(entry?.[3]) || 0));
    const strSym = ['①', '②', '③', '④', '⑤', '⑥'][s];
    const arrow = ramp > 0 ? (prevMidi != null && tm > prevMidi ? '↗' : prevMidi != null && tm < prevMidi ? '↘' : '↝') : '→';
    return strSym + arrow + _pitchOctave(tm);
  }

  function _isEn() {
    return typeof GenmuI18n !== 'undefined' && GenmuI18n?.getLang?.() === 'en';
  }

  function _normCapos(val, fallback = 0) {
    if (Array.isArray(val) && val.length === 6) {
      return val.map(v => _clamp(Math.round(+v || 0), 0, 14));
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return Array(6).fill(_clamp(Math.round(val), 0, 14));
    }
    if (Array.isArray(fallback) && fallback.length === 6) {
      return fallback.map(v => _clamp(Math.round(+v || 0), 0, 14));
    }
    return Array(6).fill(_clamp(Math.round(+fallback || 0), 0, 14));
  }

  function _baseCaposOf(source) {
    if (typeof baseCaposOf === 'function') return baseCaposOf(source);
    if (Array.isArray(source?.capos) && source.capos.length === 6) return _normCapos(source.capos);
    return _normCapos(source?.capo || 0);
  }

  function _effectiveCapoAt(source, barIdx = 0, tick = null) {
    if (typeof effectiveCapoAt === 'function') return effectiveCapoAt(source, barIdx, tick);
    let cur = _baseCaposOf(source);
    const bars = source?.bars || [];
    const lim = Math.min(Math.max(0, barIdx | 0), bars.length - 1);
    for (let k = 0; k <= lim; k++) {
      const b = bars[k];
      if (b?.capo != null) cur = _normCapos(b.capo, cur);
      if (Array.isArray(b?.capoChanges) && b.capoChanges.length) {
        for (const [tx, cs] of b.capoChanges) {
          if (k < lim || (tick != null && tx <= tick) || (tick == null && tx <= 0)) {
            cur = _normCapos(cs, cur);
          }
        }
      }
    }
    return cur;
  }

  function _isUniformCapo(capos) {
    if (typeof isUniformCapo === 'function') return isUniformCapo(capos);
    return !Array.isArray(capos) || capos.length !== 6 || capos.every(v => v === capos[0]);
  }

  function _caposEqual(a, b) {
    if (typeof caposEqual === 'function') return caposEqual(a, b);
    return Array.isArray(a) && Array.isArray(b) && a.length === 6 && b.length === 6 && a.every((v, i) => v === b[i]);
  }

  function _formatCapoLabel(capos, opts = {}) {
    if (typeof formatCapoLabel === 'function') return formatCapoLabel(capos, opts);
    const arr = _normCapos(capos);
    const en = !!opts.en;
    if (_isUniformCapo(arr)) {
      if (arr[0] === 0) {
        if (opts.isMidChange) return en ? 'Capo Off' : '撤夹';
        return opts.showNone ? (en ? 'No Capo' : '无') : '';
      }
      return `Capo ${arr[0]}`;
    }
    const maxF = Math.max(...arr);
    return en ? `Spider C${maxF}` : `蜘蛛 C${maxF}`;
  }

  function estimateTextWidth(str, fontSize = 10) {
    let w = 0;
    const scale = fontSize / 10;
    for (const ch of String(str || '')) {
      w += (ch.charCodeAt(0) > 255 ? 10.6 : 6.4) * scale;
    }
    return w;
  }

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

  function _inferredValue(len) {
    if (typeof inferredValue === 'function') return inferredValue(len);
    let best = { den: 4, dots: 0, err: Infinity };
    for (const den of NOTE_VALUES) {
      for (let dots = 0; dots < 3; dots++) {
        const err = Math.abs((3840 / den) * (2 - Math.pow(2, -dots)) - len);
        if (err < best.err) best = { den, dots, err };
      }
    }
    return best;
  }

  function _cleanUserBeatText(bar, tx, raw) {
    if (raw == null) return '';
    let s = String(raw).trim();
    if (!s) return '';
    // Strip legacy internal-only roll tags (app.js pre-PR44)
    s = s.replace(/(?:^|\s*·?\s*)小轮扫[2345](?=\s|$|·)/g, '').trim();
    return s;
  }

  function _inferFallbackBeat(x, len) {
    const isQuint = [768, 384, 192, 96].includes(len);
    const isTrip = !isQuint && [80, 160, 320, 640, 1280].includes(len);
    const inf = _inferredValue(isQuint ? Math.round(len * 5 / 4) : isTrip ? Math.round(len * 1.5) : len);
    return { x, len, den: inf.den, dots: inf.dots, tuplet: isQuint ? 5 : isTrip ? 3 : 0, rest: false, tie: false };
  }

  function _inspectRhythm(b) {
    if (typeof inspectRhythm === 'function') return inspectRhythm(b);
    const beats = [];
    const seen = new Set();
    for (const r of b.rhythm || []) {
      if (r.len > 0 && r.x < b.len && (r.rest || r.tie || _hasPitch(b.cols?.[r.x]))) {
        beats.push(r);
        seen.add(r.x);
      }
    }
    for (const [k, c] of Object.entries(b.cols || {})) {
      const x = Number(k);
      if (!_hasPitch(c) || seen.has(x)) continue;
      const lens = Object.values(c.fx || {}).map(f => f.len).filter(v => v > 0);
      const len = lens.length ? Math.min(...lens) : Math.min(480, b.len - x);
      beats.push(_inferFallbackBeat(x, len));
      seen.add(x);
    }
    beats.sort((a, z) => a.x - z.x);
    if (!beats.length && !(b.hits && b.hits.length)) {
      return { beats, gaps: [], collisions: [], missing: 0, over: 0, message: '', isEmptyWholeRest: true };
    }
    const gaps = [];
    let end = 0;
    for (const r of beats) {
      if (r.secondary) continue;
      if (r.x > end + 1) gaps.push([end, r.x]);
      end = Math.max(end, r.x + r.len);
    }
    if (end < b.len - 1) gaps.push([end, b.len]);
    return { beats, gaps, collisions: [], missing: 0, over: 0, message: '' };
  }

  function _scoreBeats(b) {
    if (typeof scoreBeats === 'function') return scoreBeats(b);
    const { beats, gaps } = _inspectRhythm(b);
    const byTime = beats.map(r => ({
      ...r,
      rest: !!r.rest && !_hasPitch(b.cols?.[r.x]),
      tie: !!r.tie && !_hasPitch(b.cols?.[r.x]),
      flags: Math.max(0, Math.log2(r.den || 4) - 2)
    }));
    for (const [x, end] of gaps) {
      byTime.push({ x, len: end - x, den: 4, dots: 0, flags: 0, missing: true });
    }
    return byTime.sort((a, z) => a.x - z.x);
  }

  function _linkType(n, r) {
    if (typeof linkType === 'function') return linkType(n, r);
    if (!n || n.fx?.dead) return '';
    if (n.fx?.exit) return n.fx.slide < 0 ? 'outDown' : 'outUp';
    if (n.fx?.slide) return n.fx.slideLegato ? 'slide' : 'shift';
    if (r && !r.fx?.dead && (r.fx?.link === 'hammer' || r.fx?.link === 'pull')) return r.fx.link;
    return '';
  }

  function isValidLegatoSlur(n, r) {
    if (!n || !r || n.fx?.dead || r.fx?.dead) return false;
    if (_boardStroke(n.c) || _boardStroke(r.c)) return false;
    const gap = r.t - n.t;
    const maxSpan = Math.max(n.fx?.len || 960, 1920);
    if (gap <= 0 || gap > maxSpan) return false;
    if (n.fx?.pitch != null && r.fx?.pitch == null && gap > 960) return false;
    return true;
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

  function create2DPacker(minYGap = 12.5, xPad = 3.2) {
    const placed = [];
    return {
      reserve(x1, x2, y, halfH = 6.2) {
        placed.push({ x1, x2, y, halfH });
      },
      place(x1, x2, startY, stepY, halfH = 6.2, maxSteps = 6) {
        for (let k = 0; k < maxSteps; k++) {
          const y = startY + k * stepY;
          const busy = placed.some(iv =>
            !(x2 + xPad <= iv.x1 || x1 - xPad >= iv.x2) &&
            Math.abs(y - iv.y) < Math.max(minYGap, halfH + iv.halfH)
          );
          if (!busy) {
            placed.push({ x1, x2, y, halfH });
            return y;
          }
        }
        const y = startY + maxSteps * stepY;
        placed.push({ x1, x2, y, halfH });
        return y;
      }
    };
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

  function noteDurationMeta(len, fallback) {
    if (!(len > 0)) return fallback;
    const inf = _inferredValue(len);
    return {
      len,
      den: inf.den,
      dots: inf.dots,
      flags: Math.max(0, Math.log2(inf.den) - 2)
    };
  }

  function analyzePolyphonicBar(items) {
    const pitched = items.filter(e => !e.emptySlot && !e.missing && !e.rest && _hasPitch(e.c));
    let hasDual = false;
    for (const e of pitched) {
      const c = e.c;
      if (!c || c.mode !== 'pick' || _boardStroke(c) || c.roll || c.am || c.tapH) continue;
      const strIdx = [];
      const lens = new Set();
      for (let s = 0; s < 6; s++) {
        if (c.f[s] == null) continue;
        strIdx.push(s);
        lens.add(c.fx?.[s]?.len || e.len || 480);
      }
      if (lens.size >= 2 || (strIdx.some(s => s <= 1) && strIdx.some(s => s >= 4))) {
        hasDual = true;
        break;
      }
    }
    if (!hasDual) return { isDual: false, upperItems: [], lowerItems: items, beatVoices: new Map() };

    const upperItems = [];
    const lowerItems = [];
    const beatVoices = new Map();

    for (const e of items) {
      if (e.emptySlot || e.missing) continue;
      if (e.rest || !_hasPitch(e.c)) {
        lowerItems.push(e);
        continue;
      }
      const c = e.c;
      const isStrumOrPerc = c.mode !== 'pick' || _boardStroke(c) || c.roll || c.am || c.tapH;
      const notes = [];
      for (let s = 0; s < 6; s++) {
        if (c.f[s] == null) continue;
        notes.push({ s, len: c.fx?.[s]?.len || e.len || 480 });
      }
      if (isStrumOrPerc || !notes.length) {
        lowerItems.push(e);
        beatVoices.set(e.x, { upper: [], lower: notes.map(n => n.s) });
        continue;
      }

      const minLen = Math.min(...notes.map(n => n.len));
      const maxLen = Math.max(...notes.map(n => n.len));
      let upper = [];
      let lower = [];

      if (maxLen > minLen) {
        const longNotes = notes.filter(n => n.len > minLen);
        const shortNotes = notes.filter(n => n.len <= minLen);
        const avgLongS = longNotes.reduce((sum, n) => sum + n.s, 0) / longNotes.length;
        const avgShortS = shortNotes.reduce((sum, n) => sum + n.s, 0) / shortNotes.length;
        // Lower string index (0 = high e) is melody (upper voice); higher index (5 = low E) is bass (lower voice)
        if (avgLongS > avgShortS) {
          lower = longNotes;
          upper = shortNotes;
        } else {
          upper = longNotes;
          lower = shortNotes;
        }
      } else if (notes.length >= 2 && notes.some(n => n.s <= 1) && notes.some(n => n.s >= 3)) {
        for (const n of notes) {
          if (n.s <= 1) upper.push(n);
          else lower.push(n);
        }
      } else if (notes.length === 1) {
        if (notes[0].s <= 1) upper.push(notes[0]);
        else lower.push(notes[0]);
      } else {
        if (notes.every(n => n.s <= 2)) upper = notes;
        else lower = notes;
      }

      beatVoices.set(e.x, { upper: upper.map(n => n.s), lower: lower.map(n => n.s) });
      if (upper.length) {
        const uLen = Math.min(...upper.map(n => n.len));
        const dm = noteDurationMeta(uLen, e);
        upperItems.push({ ...e, ...dm, voice: 'upper', voiceStrings: upper.map(n => n.s) });
      }
      if (lower.length) {
        const lLen = Math.min(...lower.map(n => n.len));
        const dm = noteDurationMeta(lLen, e);
        lowerItems.push({ ...e, ...dm, voice: 'lower', voiceStrings: lower.map(n => n.s) });
      }
    }
    return { isDual: upperItems.length > 0 && lowerItems.length > 0, upperItems, lowerItems, beatVoices };
  }

  function _fallbackTiming(p, bars) {
    let time = 0, tick = 0;
    const bpm = p?.bpm || 86;
    const base = p?.base || bpm;
    let rate = 60 / (bpm * 960);
    const out = [];
    for (const b of bars || []) {
      out.push({ time, tick });
      let last = 0;
      for (const [x, v] of b.tempo || []) {
        time += (x - last) * rate;
        last = x;
        rate = (60 * base) / (v * bpm * 960);
      }
      time += ((b.len || 3840) - last) * rate;
      tick += b.len || 3840;
    }
    return { time, bars: out, at: t => t * rate };
  }

  // Track-scoped note lookups (safe for multi-track Grand Score!)
  function trackStringNote(bars, tm, i, x, s) {
    const c = bars[i]?.cols?.[x];
    if (!c || c.f?.[s] == null) return null;
    const barTick = tm?.bars?.[i]?.tick ?? (i * 3840);
    return { i, x: +x, s, c, f: c.f[s], fx: c.fx?.[s] || {}, t: barTick + (+x) };
  }

  function trackNearby(bars, tm, n, d) {
    if (!n) return null;
    for (let i = n.i; i >= 0 && i < bars.length; i += d) {
      const cols = bars[i]?.cols;
      if (!cols) continue;
      const ticks = Object.keys(cols).map(Number).sort((a, b) => a - b);
      if (d < 0) ticks.reverse();
      for (const x of ticks) {
        if (i === n.i && d * (x - n.x) <= 0) continue;
        const q = trackStringNote(bars, tm, i, x, n.s);
        if (q) return q;
      }
    }
    return null;
  }

  function getProjectTracks(p) {
    const baseTuning = Array.isArray(p?.tuning) && p.tuning.length === 6 ? p.tuning : _std();
    if (Array.isArray(p?.tracks) && p.tracks.length) {
      const en = _isEn();
      const activeIdx = _clamp(p.activeTrack || 0, 0, p.tracks.length - 1);
      const tracks = p.tracks.map((tr, idx) => {
        const isActive = idx === activeIdx;
        return {
          ...tr,
          index: idx,
          kind: tr.kind === 'percussion' ? 'percussion' : 'guitar',
          name: tr.name || (tr.kind === 'percussion' ? (en ? 'Body Percussion' : '琴箱打击') : ((en ? 'Steel Guitar ' : '钢弦吉他 ') + (idx + 1))),
          color: tr.color || '#d97706',
          tuning: isActive && Array.isArray(p.tuning) ? p.tuning : (tr.tuning || baseTuning),
          capo: isActive && p.capo != null ? p.capo : (tr.capo || 0),
          capos: isActive ? (Array.isArray(p.capos) ? p.capos : (p.capo ? undefined : tr.capos)) : tr.capos,
          pmBass: isActive && p.pmBass != null ? p.pmBass : !!tr.pmBass,
          withBody: isActive && p.withBody != null ? p.withBody : (tr.kind === 'percussion' ? true : tr.withBody !== false),
          bars: isActive && Array.isArray(p.bars) ? p.bars : (tr.bars || [])
        };
      });
      return { tracks, activeIdx };
    }
    const en = _isEn();
    const tr = typeof activeTrackOf === 'function' ? activeTrackOf(p) : null;
    const single = {
      id: tr?.id || 't0',
      index: 0,
      kind: tr?.kind === 'percussion' ? 'percussion' : 'guitar',
      name: tr?.name || (en ? 'Steel-String Guitar' : '钢弦木吉他'),
      color: tr?.color || '#d97706',
      tuning: tr?.tuning || baseTuning,
      capo: tr?.capo ?? p?.capo ?? 0,
      capos: Array.isArray(p?.capos) ? p.capos : tr?.capos,
      mute: !!tr?.mute,
      solo: !!tr?.solo,
      pmBass: !!p?.pmBass,
      withBody: p?.withBody !== false,
      bars: p?.bars || tr?.bars || []
    };
    return { tracks: [single], activeIdx: 0 };
  }

  function formatTuning(tuning) {
    const t = Array.isArray(tuning) && tuning.length === 6 ? tuning : _std();
    let preset = '';
    const extra = typeof window !== 'undefined' && window.TUNINGS ? window.TUNINGS : null;
    if (extra && typeof extra === 'object') {
      for (const [k, v] of Object.entries(extra)) {
        if (Array.isArray(v) && v.length === 6 && v.every((m, idx) => m === t[idx])) {
          preset = k;
          break;
        }
      }
    }
    if (!preset) {
      for (const [name, arr] of KNOWN_TUNINGS) {
        if (arr.every((m, idx) => m === t[idx])) {
          preset = name;
          break;
        }
      }
    }
    // Display low-to-high (6th string to 1st string), high E4 as lowercase 'e'
    const lowToHigh = [];
    for (let s = 5; s >= 0; s--) {
      const m = t[s];
      lowToHigh.push(s === 0 && m === 64 ? 'e' : _pitch(m));
    }
    return { preset, notes: lowToHigh.join(' ') };
  }

  function normSelection(sel) {
    if (!sel) return null;
    let aBar, aX, bBar, bX;
    if (sel.anchor && sel.focus) {
      aBar = sel.anchor.i;
      aX = sel.anchor.x;
      bBar = sel.focus.i;
      bX = sel.focus.x;
    } else if (sel.fromBar != null && sel.toBar != null) {
      aBar = sel.fromBar;
      aX = sel.fromX ?? 0;
      bBar = sel.toBar;
      bX = sel.toX ?? 0;
    } else {
      return null;
    }
    if (!Number.isFinite(aBar) || !Number.isFinite(bBar)) return null;
    if (aBar > bBar || (aBar === bBar && aX > bX)) {
      return { fromBar: bBar, fromX: bX, toBar: aBar, toX: aX };
    }
    return { fromBar: aBar, fromX: aX, toBar: bBar, toX: bX };
  }

  function isInSelection(norm, barIdx, x) {
    if (!norm) return false;
    if (barIdx < norm.fromBar || barIdx > norm.toBar) return false;
    if (barIdx === norm.fromBar && x < norm.fromX) return false;
    if (barIdx === norm.toBar && x > norm.toX) return false;
    return true;
  }

  // ------------------------------------------------------------------------
  // SVG Element Builder & Theme Palette Reader
  // ------------------------------------------------------------------------
  function svgEl(parent, tag, attrs, text) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v != null) el.setAttribute(k, String(v));
      }
    }
    if (text != null) el.textContent = String(text);
    if (parent) parent.appendChild(el);
    return el;
  }

  function svgPath(parent, d, stroke, width = 1.2, extra) {
    return svgEl(parent, 'path', Object.assign({
      d,
      fill: 'none',
      stroke,
      'stroke-width': width,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    }, extra));
  }

  function svgText(parent, x, y, text, fill, size = 12, anchor = 'middle', weight = 600, extra) {
    return svgEl(parent, 'text', Object.assign({
      x,
      y,
      fill,
      'text-anchor': anchor,
      'font-size': size,
      'font-weight': weight
    }, extra), text);
  }

  function readPaperPalette() {
    // Live CSS custom-property tokens so theme switches and @media print (even from Dark paper!)
    // dynamically recolor every SVG fill, stroke, halo, diamond, and badge with crisp ink!
    return {
      bg: 'var(--paper-bg, #ffffff)',
      ink: 'var(--paper-ink, #16181c)',
      muted: 'var(--paper-muted, #5f6770)',
      staff: 'var(--paper-staff, #6d757e)',
      staffLight: 'var(--paper-staff-light, #a2aab3)',
      barline: 'var(--paper-barline, #2c3138)',
      accent: 'var(--paper-accent, #b45309)',
      teal: 'var(--paper-teal, #0f766e)',
      blue: 'var(--paper-blue, #1d4ed8)',
      danger: 'var(--paper-danger, #dc2626)',
      cursor: 'var(--paper-cursor, #2563eb)',
      cursorBg: 'var(--paper-cursor-bg, rgba(37,99,235,0.14))',
      selBg: 'var(--paper-sel-bg, rgba(37,99,235,0.11))',
      playhead: 'var(--paper-playhead, #d97706)',
      playheadBg: 'var(--paper-playhead-bg, rgba(217,119,6,0.13))',
      halo: 'var(--paper-halo, #ffffff)',
      badgeBg: 'var(--paper-badge-bg, #f3f5f8)',
      badgeBorder: 'var(--paper-badge-border, #cbd3dc)',
      hover: 'var(--paper-hover, rgba(37,99,235,0.065))',
      velBg: 'var(--paper-vel-bg, #f4f6f9)',
      velBar: 'var(--paper-vel-bar, #0f766e)',
      velActive: 'var(--paper-vel-active, #2563eb)'
    };
  }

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
  // Beat Timeline Builder (Written Beats + Clickable Empty/Gap Slots)
  // ------------------------------------------------------------------------
  function buildTrackBarItems(bar, kind, step, activePosX) {
    const barLen = bar?.len || 3840;
    const safeStep = Math.max(120, step || 480);
    const isPerc = kind === 'percussion';
    const rawBeats = _scoreBeats(bar);
    const byX = new Map();

    for (const ev of rawBeats) {
      if (ev.missing) continue;
      byX.set(ev.x, {
        ...ev,
        c: bar.cols?.[ev.x] || null,
        hits: (bar.hits || []).filter(h => h[0] === ev.x),
        sfx: (bar.sfx || []).filter(se => se[0] === ev.x),
        emptySlot: false
      });
    }

    // Include hits on percussion tracks or guitar tracks
    for (const hit of bar.hits || []) {
      const x = hit[0];
      if (!byX.has(x)) {
        const inf = _inferredValue(Math.min(safeStep, Math.max(120, barLen - x)));
        byX.set(x, {
          x,
          len: Math.min(safeStep, barLen - x),
          den: inf.den,
          dots: inf.dots,
          flags: Math.max(0, Math.log2(inf.den) - 2),
          tuplet: 0,
          rest: false,
          tie: false,
          c: bar.cols?.[x] || null,
          hits: (bar.hits || []).filter(h => h[0] === x),
          sfx: (bar.sfx || []).filter(se => se[0] === x),
          emptySlot: false
        });
      }
    }

    // Include bar-level guitar acoustic SFX (golpe/brush/scrape/choke)
    for (const se of bar.sfx || []) {
      const x = se[0];
      if (!byX.has(x)) {
        const dur = (se[1] === 'brush' || se[1] === 'scrape') && se[4] > 0 ? Math.min(se[4], barLen - x) : Math.min(safeStep, Math.max(120, barLen - x));
        const inf = _inferredValue(dur);
        byX.set(x, {
          x,
          len: dur,
          den: inf.den,
          dots: inf.dots,
          flags: Math.max(0, Math.log2(inf.den) - 2),
          tuplet: 0,
          rest: false,
          tie: false,
          c: bar.cols?.[x] || null,
          hits: (bar.hits || []).filter(h => h[0] === x),
          sfx: (bar.sfx || []).filter(s2 => s2[0] === x),
          emptySlot: false
        });
      }
    }

    const { gaps, message } = _inspectRhythm(bar);
    const isBlankBar = byX.size === 0;

    // Populate clickable empty slots in blank bars or rhythm gaps FIRST so standalone
    // annotations/stops never suppress remaining clickable beat positions in an empty bar!
    if (isBlankBar) {
      for (let gx = 0; gx < barLen; gx += safeStep) {
        if (!byX.has(gx)) {
          byX.set(gx, {
            x: gx,
            len: Math.min(safeStep, barLen - gx),
            den: 4,
            dots: 0,
            flags: 0,
            tuplet: 0,
            rest: false,
            tie: false,
            c: null,
            hits: [],
            emptySlot: true,
            missing: false
          });
        }
      }
    } else if (gaps && gaps.length) {
      for (const [start, end] of gaps) {
        // Subdivide gap cleanly by step
        let gx = start;
        let first = true;
        while (gx < end - 1) {
          if (!byX.has(gx)) {
            const slotLen = Math.min(safeStep, end - gx);
            byX.set(gx, {
              x: gx,
              len: slotLen,
              den: 4,
              dots: 0,
              flags: 0,
              tuplet: 0,
              rest: false,
              tie: false,
              c: null,
              hits: [],
              emptySlot: true,
              missing: first && !isPerc
            });
            first = false;
          }
          gx += safeStep;
        }
      }
    }

    // Merge standalone user beat annotations & explicit non-rest stops so off-grid ticks also get exact tickToCx slots
    if (bar.annotations && typeof bar.annotations === 'object') {
      for (const [ak, av] of Object.entries(bar.annotations)) {
        const x = Math.round(Number(ak));
        if (!Number.isFinite(x) || x < 0 || x >= barLen || byX.has(x)) continue;
        if (!_cleanUserBeatText(bar, x, av)) continue;
        byX.set(x, {
          x,
          len: Math.min(safeStep, barLen - x),
          den: 4,
          dots: 0,
          flags: 0,
          tuplet: 0,
          rest: false,
          tie: false,
          c: bar.cols?.[x] || null,
          hits: (bar.hits || []).filter(h => h[0] === x),
          sfx: (bar.sfx || []).filter(s2 => s2[0] === x),
          emptySlot: !bar.cols?.[x] && !(bar.hits || []).some(h => h[0] === x) && !(bar.sfx || []).some(s2 => s2[0] === x),
          missing: false
        });
      }
    }
    if (Array.isArray(bar.stops)) {
      for (const sx of bar.stops) {
        const x = Math.round(Number(sx));
        if (!Number.isFinite(x) || x < 0 || x >= barLen) continue;
        const existing = byX.get(x);
        if (existing) {
          existing.hasExplicitStop = true;
          continue;
        }
        byX.set(x, {
          x,
          len: Math.min(safeStep, barLen - x),
          den: 4,
          dots: 0,
          flags: 0,
          tuplet: 0,
          rest: false,
          tie: false,
          c: bar.cols?.[x] || null,
          hits: (bar.hits || []).filter(h => h[0] === x),
          sfx: (bar.sfx || []).filter(s2 => s2[0] === x),
          emptySlot: true,
          hasExplicitStop: true,
          missing: false
        });
      }
    }

    // Ensure active cursor x is always representable as a clickable slot
    if (activePosX != null && activePosX >= 0 && activePosX < barLen && !byX.has(activePosX)) {
      byX.set(activePosX, {
        x: activePosX,
        len: Math.min(safeStep, barLen - activePosX),
        den: 4,
        dots: 0,
        flags: 0,
        tuplet: 0,
        rest: false,
        tie: false,
        c: bar.cols?.[activePosX] || null,
        hits: (bar.hits || []).filter(h => h[0] === activePosX),
        sfx: (bar.sfx || []).filter(se => se[0] === activePosX),
        emptySlot: !bar.cols?.[activePosX] && !(bar.hits || []).some(h => h[0] === activePosX) && !(bar.sfx || []).some(se => se[0] === activePosX),
        missing: false
      });
    }

    const items = [...byX.values()].sort((a, z) => a.x - z.x);
    return { items, isBlankBar, issue: message || '' };
  }

  function computeBarLayoutData(visibleTracks, barIdx, step, activeTrackIdx, activePos, isFS = false, absoluteFrets = false) {
    // Gather per-track items and merge into a shared master tick timeline
    // so multi-track Grand Score beats align pixel-for-pixel vertically!
    const perTrack = visibleTracks.map(tr => {
      const bar = tr.bars[barIdx] || { n: 4, d: 4, len: 3840, cols: {}, tempo: [] };
      const cursorX = activePos && activePos.i === barIdx && tr.index === activeTrackIdx ? activePos.x : null;
      return { tr, bar, ...buildTrackBarItems(bar, tr.kind, step, cursorX) };
    });

    const tickSet = new Set();
    for (const pt of perTrack) {
      for (const it of pt.items) tickSet.add(it.x);
    }
    const ticks = [...tickSet].sort((a, b) => a - b);
    const barLen = perTrack[0]?.bar?.len || 3840;

    // Weight each tick slot by duration + notation density
    const weights = ticks.map((x, idx) => {
      const nextX = idx + 1 < ticks.length ? ticks[idx + 1] : barLen;
      const span = Math.max(120, nextX - x);
      let w = Math.max(0.88, Math.min(2.2, Math.sqrt(span / 320)));
      for (const pt of perTrack) {
        const it = pt.items.find(e => e.x === x);
        if (!it || it.emptySlot) continue;
        const c = it.c;
        if (c) {
          const fxList = Object.values(c.fx || {});
          const barCapos = pt.tr.kind === 'percussion' ? [0, 0, 0, 0, 0, 0] : _effectiveCapoAt(pt.tr, barIdx);
          const hasMultiDigit = !!(c.f?.some((f, s) => f != null && (f >= 10 || (absoluteFrets && f > 0 && f + (barCapos[s] || 0) >= 10))));
          const hasTapOrAH = !!(c.tapH || fxList.some(f => f.tapH || f.harmonicType === 2));
          const playedCnt = c.f ? c.f.filter(v => v != null).length : 0;
          const hasStdStrum = !isFS && !_boardStroke(c) && (c.mode === 'down' || c.mode === 'up') && playedCnt >= 2;
          if (fxList.some(f => f.slide || f.link || f.glideIn)) w = Math.max(w, 1.38);
          if (c.roll || c.am) w = Math.max(w, 1.28);
          if (hasStdStrum) w = Math.max(w, hasMultiDigit ? 1.50 : 1.30);
          if (hasTapOrAH) {
            w = Math.max(w, hasMultiDigit ? 1.80 : (isFS ? 1.60 : 1.42));
          } else if (fxList.some(f => f.pitch != null)) {
            w = Math.max(w, hasMultiDigit ? 1.22 : 1.08);
          } else if (hasMultiDigit) {
            w = Math.max(w, 1.05);
          }
        }
      }
      return w;
    });

    const masterBar = perTrack[0]?.bar || { n: 4, d: 4, len: 3840 };
    const unitPx = 28;
    const rawDemand = 34 + weights.reduce((s, w) => s + w * unitPx, 0);
    const minW = masterBar.n <= 2 ? 128 : 178;
    const demand = _clamp(rawDemand, minW, 470);

    return { barIdx, masterBar, perTrack, ticks, weights, demand };
  }

  function _findPrevSoundingForTie(bars, barIdx, x) {
    if (!Array.isArray(bars)) return null;
    for (let bi = barIdx; bi >= 0; bi--) {
      const b = bars[bi];
      if (!b) continue;
      const limit = bi === barIdx ? x : (b.len || 3840);
      const ticks = new Set();
      for (const k of Object.keys(b.cols || {})) {
        const tx = Number(k);
        if (tx < limit && _hasPitch(b.cols[tx])) ticks.add(tx);
      }
      for (const r of b.rhythm || []) {
        if (r.x < limit && (r.rest || r.tie)) ticks.add(r.x);
      }
      const sorted = [...ticks].sort((a, z) => z - a);
      if (!sorted.length) {
        if (bi < barIdx) return null;
        continue;
      }
      for (const tx of sorted) {
        const col = b.cols?.[tx];
        if (col && _hasPitch(col)) return { barIdx: bi, x: tx, bar: b, col };
        const rb = (b.rhythm || []).find(r => r.x === tx);
        if (rb?.rest) return null;
      }
    }
    return null;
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

  // ------------------------------------------------------------------------
  // Page 1 Header (Title, Tempo, Tuning with Shift Arrows in FS mode, Capo)
  // ------------------------------------------------------------------------
  function drawPageHeader(svg, project, tracks, activeIdx, grandScore, pageW, padX, pal, isFS = false) {
    const g = svgEl(svg, 'g', { class: 'scPageHeader' });
    const isEn = _isEn();
    const title = project?.title || (isEn ? 'Untitled' : '未命名曲谱');
    svgText(g, pageW / 2, 42, title, pal.ink, 23, 'middle', 700, {
      'font-family': 'Georgia, "Songti SC", "Microsoft YaHei UI", serif',
      'letter-spacing': '0.03em'
    });

    const activeTrack = tracks[activeIdx] || tracks[0];
    const subtitle = grandScore && tracks.length > 1
      ? (isEn
        ? `Grand Score · ${tracks.length} Tracks (${tracks.map(t => t.name).join(' + ')})`
        : `总谱 · ${tracks.length} 轨（${tracks.map(t => t.name).join(' + ')}）`)
      : activeTrack.kind === 'percussion'
        ? (isEn
          ? `${activeTrack.name} · Acoustic Guitar Body Percussion`
          : `${activeTrack.name} · 原声吉他琴箱打击乐`)
        : (isEn
          ? `${activeTrack.name} · ${isFS ? 'Japanese Fingerstyle Notation' : 'Acoustic Steel-String Fingerstyle'}`
          : `${activeTrack.name} · ${isFS ? '日系指弹记号' : '钢弦指弹'}`);
    svgText(g, pageW / 2, 62, subtitle, pal.muted, 11.5, 'middle', 500);

    // Left: Crisp vector quarter note = BPM
    const metaY = 83;
    const tx = padX + 4;
    svgEl(g, 'ellipse', {
      cx: tx + 4, cy: metaY - 1, rx: 4.1, ry: 2.9,
      transform: `rotate(-20 ${tx + 4} ${metaY - 1})`,
      fill: pal.ink
    });
    svgPath(g, `M ${tx + 7.6} ${metaY - 1.5} V ${metaY - 15}`, pal.ink, 1.35);
    svgText(g, tx + 15, metaY + 1, `= ${project?.bpm || 86}`, pal.ink, 12.5, 'start', 700, {
      'font-family': 'Consolas, monospace'
    });

    // Right: Tuning badge (or Japanese Fingerstyle arrow tuning in FS mode) + Capo / Spider Capo badge
    const tuningTrack = activeTrack.kind !== 'percussion'
      ? activeTrack
      : (grandScore ? tracks.find(t => t.kind !== 'percussion') : null);
    const tInfo = formatTuning(tuningTrack ? tuningTrack.tuning : activeTrack.tuning);
    const normT = s => String(s || '').replace(/\s+/g, '').toLowerCase();
    const tuningLabel = (tInfo.preset && normT(tInfo.preset) !== normT(tInfo.notes))
      ? `${tInfo.preset} · ${tInfo.notes}`
      : tInfo.notes;
    let rightEdge = pageW - padX;

    const initCapos = tuningTrack ? _baseCaposOf(tuningTrack) : [0, 0, 0, 0, 0, 0];
    const hasInitCapo = !!tuningTrack && initCapos.some(c => c > 0);
    if (hasInitCapo) {
      const capoText = _formatCapoLabel(initCapos, { en: isEn, compact: pageW < 640 });
      const isSpider = !_isUniformCapo(initCapos);
      const textW = estimateTextWidth(capoText, 10.5);
      const dotsW = isSpider ? 40 : 0;
      const bw = Math.max(62, Math.ceil(textW) + 16 + dotsW);
      const bx = rightEdge - bw;
      svgEl(g, 'rect', {
        x: bx, y: metaY - 13, width: bw, height: 19, rx: 4,
        fill: pal.badgeBg, stroke: isFS ? pal.ink : pal.accent, 'stroke-width': 1
      });
      if (isSpider) {
        svgText(g, bx + 8, metaY, capoText, isFS ? pal.ink : pal.accent, 10.5, 'start', 700);
        drawCapoStringDots(g, bx + bw - 38, metaY - 3.5, initCapos, pal, isFS ? pal.ink : pal.accent);
      } else {
        svgText(g, bx + bw / 2, metaY, capoText, isFS ? pal.ink : pal.accent, 10.5, 'middle', 700);
      }
      rightEdge = bx - 10;
    }

    let bottomY = 96;
    if (tuningTrack) {
      if (isFS) {
        // Japanese Fingerstyle publication-style Tuning = D↓ A D F#↓ A↓ D↓ with per-note pitch-shift spacing!
        const stdT = _std();
        const t = Array.isArray(tuningTrack.tuning) && tuningTrack.tuning.length === 6 ? tuningTrack.tuning : stdT;
        const anyShift = t.some((m, s) => m !== stdT[s]);
        const notesSpec = [];
        for (let idx = 0; idx < 6; idx++) {
          const s = 5 - idx; // 6th string -> 1st string left to right
          const m = t[s];
          const ch = s === 0 && m === 64 ? 'e' : _pitch(m);
          notesSpec.push({ ch, diff: m - stdT[s], adv: ch.length > 1 ? 24.5 : 18.5 });
        }
        const labelPrefix = 'Tuning =';
        const prefixW = 64;
        const totalW = prefixW + notesSpec.reduce((sum, n) => sum + n.adv, 0) + 4;
        const startX = rightEdge - totalW;
        svgText(g, startX, metaY + 1, labelPrefix, pal.ink, 12.5, 'start', 700, {
          'font-family': 'Georgia, "Times New Roman", serif'
        });
        let walkX = startX + prefixW;
        for (const ns of notesSpec) {
          const nx = walkX + ns.adv * 0.45;
          svgText(g, nx, metaY + 1, ns.ch, pal.ink, 13.5, 'middle', 700, {
            'font-family': 'Georgia, "Times New Roman", serif'
          });
          if (ns.diff !== 0) {
            const ay1 = metaY + 4.5;
            const ay2 = metaY + 13.5;
            svgPath(g, `M ${nx} ${ay1} V ${ay2}`, pal.ink, 1.15);
            if (ns.diff < 0) {
              svgPath(g, `M ${nx - 2.6} ${ay2 - 3.2} L ${nx} ${ay2 + 0.6} L ${nx + 2.6} ${ay2 - 3.2}`, pal.ink, 1.15);
            } else {
              svgPath(g, `M ${nx - 2.6} ${ay1 + 3.2} L ${nx} ${ay1 - 0.6} L ${nx + 2.6} ${ay1 + 3.2}`, pal.ink, 1.15);
            }
          }
          walkX += ns.adv;
        }
        if (anyShift) bottomY = 104;
      } else {
        const estW = Math.max(106, Math.ceil(estimateTextWidth(tuningLabel, 10.5)) + 18);
        const bx = rightEdge - estW;
        svgEl(g, 'rect', {
          x: bx, y: metaY - 13, width: estW, height: 19, rx: 4,
          fill: pal.badgeBg, stroke: pal.badgeBorder, 'stroke-width': 0.9
        });
        svgText(g, bx + estW / 2, metaY, tuningLabel, pal.muted, 10.5, 'middle', 600, {
          'font-family': 'Consolas, "Segoe UI", monospace'
        });
      }
    }

    svgPath(g, `M ${padX} ${bottomY} H ${pageW - padX}`, pal.badgeBorder, 0.85);
    return bottomY + 12;
  }

  // ------------------------------------------------------------------------
  // Main ScoreCanvas Controller (Stateful Singleton)
  // ------------------------------------------------------------------------
  const ScoreCanvas = (function () {
    let containerEl = null;
    let viewportEl = null;
    let callbacks = {};
    let theme = { ...DEFAULT_THEME };
    let view = { ...DEFAULT_VIEW };

    let lastProject = null;
    let lastTm = null;
    let lastState = null;
    let lastViewportW = 0;
    let resizeObs = null;
    let listenerAbort = null;

    // Fast lookup tables populated on every render()
    let beatMetaMap = new Map();     // `${trackIdx}:${barIdx}:${x}` -> meta
    let barBeatsMap = new Map();     // `${trackIdx}:${barIdx}` -> [meta...]
    let systemsMeta = [];            // per-system SVG overlay handles
    let currentPlaySysIdx = -1;
    let currentCursorSysIdx = -1;
    let lastScrollSysIdx = -1;
    let lastLayoutInfo = { pages: 0, systems: 0, bars: 0 };

    // Playback auto-follow vs free-scroll state
    let followMode = 'auto';         // 'auto' | 'free'
    let followDetached = false;      // true after user manually scrolls during playback
    let lastPlayTarget = null;       // { i, x } of active playhead
    let programmaticScrollUntil = 0; // timestamp guard so smooth scrollTo never self-detaches
    let lastVpScrollTop = 0;

    function emitFollowChange() {
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('genmu:followchange', { detail: getFollowState() }));
      }
    }

    function getFollowState() {
      return {
        mode: followMode,
        detached: followDetached,
        active: followMode === 'auto' && !followDetached,
        playing: currentPlaySysIdx >= 0 || !!lastPlayTarget
      };
    }

    function detachFollowOnUserScroll() {
      if (!viewportEl) return;
      if (viewportEl.scrollHeight <= viewportEl.clientHeight + 2) return;
      if (followMode === 'auto' && !followDetached && (currentPlaySysIdx >= 0 || lastPlayTarget)) {
        followDetached = true;
        emitFollowChange();
      }
    }

    function scrollToSystem(sysIdx, smooth = true, always = false) {
      if (!viewportEl || sysIdx < 0 || !systemsMeta[sysIdx]) return;
      const sys = systemsMeta[sysIdx];
      const vpRect = viewportEl.getBoundingClientRect();
      const svgRect = sys.svg.getBoundingClientRect();
      const vb = sys.svg.viewBox.baseVal;
      if (!(vb.height > 0 && svgRect.height > 0)) return;
      const scale = svgRect.height / vb.height;
      const sysTopPx = svgRect.top + sys.sysTopY * scale;
      const sysBotPx = svgRect.top + sys.sysBotY * scale;
      const margin = 36;
      if (always || sysTopPx < vpRect.top + margin || sysBotPx > vpRect.bottom - margin) {
        const targetTop = Math.max(0, viewportEl.scrollTop + (sysTopPx - vpRect.top) - Math.max(24, vpRect.height * 0.28));
        const dist = Math.abs(targetTop - viewportEl.scrollTop);
        const useSmooth = smooth && dist < vpRect.height * 1.6;
        programmaticScrollUntil = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + (useSmooth ? 700 : 140);
        lastVpScrollTop = targetTop;
        viewportEl.scrollTo({
          top: targetTop,
          behavior: useSmooth ? 'smooth' : 'auto'
        });
      }
    }

    function findBeatMetaFor(barIdx, x = 0) {
      if (!lastProject || !systemsMeta.length) return null;
      const { activeIdx } = getProjectTracks(lastProject);
      const list = barBeatsMap.get(`${activeIdx}:${barIdx}`);
      if (!list || !list.length) return null;
      let meta = list[0];
      for (let k = list.length - 1; k >= 0; k--) {
        if (list[k].x <= x) {
          meta = list[k];
          break;
        }
      }
      return meta;
    }

    function scrollToBeat(barIdx, x = 0, smooth = true) {
      const meta = findBeatMetaFor(barIdx, x);
      if (!meta) return false;
      scrollToSystem(meta.sysIdx, smooth, true);
      return true;
    }

    function recenter(smooth = true) {
      const changed = followMode !== 'auto' || followDetached;
      followMode = 'auto';
      followDetached = false;
      lastScrollSysIdx = -1;
      if (changed) emitFollowChange();
      const target = lastPlayTarget || lastState?.pos;
      if (!target) return getFollowState();
      const meta = findBeatMetaFor(target.i, target.x);
      if (meta) {
        lastScrollSysIdx = meta.sysIdx;
        scrollToSystem(meta.sysIdx, smooth, true);
      }
      return getFollowState();
    }

    function setFollowMode(mode, opts = {}) {
      const next = mode === 'free' ? 'free' : 'auto';
      const changed = followMode !== next || followDetached;
      followMode = next;
      followDetached = false;
      if (changed) emitFollowChange();
      if (next === 'auto' && opts.scroll !== false) {
        recenter(opts.smooth !== false);
      }
      return getFollowState();
    }

    // Drag selection & velocity drag state
    let dragSelAnchor = null;
    let dragSelActive = false;
    let dragSelLast = null;
    let dragVel = null;

    function loadPrefs() {
      try {
        const rawT = localStorage.getItem(THEME_STORAGE_KEY);
        if (rawT) {
          const parsed = JSON.parse(rawT);
          if (VALID_UI.has(parsed.ui)) theme.ui = parsed.ui;
          if (VALID_PAPER.has(parsed.paper)) theme.paper = parsed.paper;
        }
      } catch (_) {}
      try {
        const rawV = localStorage.getItem(VIEW_STORAGE_KEY);
        if (rawV) {
          const parsed = JSON.parse(rawV);
          if (VALID_LAYOUT.has(parsed.layout)) view.layout = parsed.layout;
          if (typeof parsed.showStaff === 'boolean') view.showStaff = parsed.showStaff;
          if (typeof parsed.grandScore === 'boolean') view.grandScore = parsed.grandScore;
          if (typeof parsed.zoom === 'number' && Number.isFinite(parsed.zoom)) {
            view.zoom = _clamp(parsed.zoom, 0.6, 1.8);
          }
          if (typeof parsed.showVelocity === 'boolean') view.showVelocity = parsed.showVelocity;
          if (typeof parsed.absoluteFrets === 'boolean') view.absoluteFrets = parsed.absoluteFrets;
          if (parsed.notationStyle && VALID_NOTATION_STYLE.has(parsed.notationStyle)) {
            view.notationStyle = parsed.notationStyle;
          }
        }
      } catch (_) {}
    }

    function applyThemeToDOM() {
      if (typeof document === 'undefined' || !document.documentElement) return;
      document.documentElement.dataset.uiTheme = theme.ui;
      document.documentElement.dataset.paperTheme = theme.paper;
    }

    function savePrefs() {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(theme));
        localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(view));
      } catch (_) {}
    }

    function getStateDefaults(project, state) {
      const fallbackPos = (typeof pos !== 'undefined' && pos) ? pos : { i: 0, x: 0, s: 0 };
      const fallbackStep = (typeof step !== 'undefined' && step) ? step : 480;
      const p = state?.pos || fallbackPos;
      return {
        pos: {
          i: _clamp(p.i || 0, 0, Math.max(0, (project?.bars?.length || 1) - 1)),
          x: p.x || 0,
          s: _clamp(p.s ?? 0, 0, 5)
        },
        selection: normSelection(state?.selection),
        step: state?.step || fallbackStep,
        running: !!state?.running,
        playPos: state?.playPos || null
      };
    }

    function clientToSvgPoint(svg, clientX, clientY) {
      const rect = svg.getBoundingClientRect();
      const vb = svg.viewBox.baseVal;
      if (!rect.width || !rect.height || !vb.width || !vb.height) return { x: 0, y: 0 };
      return {
        x: ((clientX - rect.left) / rect.width) * vb.width,
        y: ((clientY - rect.top) / rect.height) * vb.height
      };
    }

    function hitTestBeat(targetEl, clientX, clientY) {
      let meta = null;
      let pt = null;
      const hit = targetEl?.closest?.('[data-sc-beat]');
      if (hit) {
        meta = beatMetaMap.get(hit.getAttribute('data-sc-beat')) || null;
        if (meta) pt = clientToSvgPoint(meta.svg, clientX, clientY);
      }
      if (!meta) {
        const svg = targetEl?.closest?.('svg.scSvg') || targetEl?.closest?.('svg');
        if (!svg) return null;
        pt = clientToSvgPoint(svg, clientX, clientY);
        let best = null;
        let bestDist = Infinity;
        for (const m of beatMetaMap.values()) {
          if (m.svg !== svg) continue;
          const topY = (m.sysTopY || 0) + m.fullTop;
          const botY = (m.sysTopY || 0) + m.fullBottom;
          if (pt.y < topY - 4 || pt.y > botY + 4) continue;
          if (pt.x < m.colLeft - 4 || pt.x > m.colRight + 4) continue;
          const dx = Math.abs(pt.x - m.cx);
          const dy = pt.y < topY ? (topY - pt.y) : (pt.y > botY ? (pt.y - botY) : 0);
          const dist = dx + dy * 4;
          if (dist < bestDist) {
            bestDist = dist;
            best = m;
          }
        }
        meta = best;
      }
      if (!meta || !pt) return null;
      const localY = pt.y - (meta.sysTopY || 0);
      let s = _clamp(Math.round((localY - meta.tabTop) / meta.rowGap), 0, meta.rows - 1);
      // If user clicked in the 5-line standard staff above TAB, snap to first played string or 0
      if (localY < meta.tabTop - meta.rowGap * 0.6 && meta.firstPlayedString != null) {
        s = meta.firstPlayedString;
      }
      return { meta, s, pt: { x: pt.x, y: localY } };
    }

    function bindEvents() {
      if (!viewportEl) return;
      if (listenerAbort) listenerAbort.abort();
      listenerAbort = typeof AbortController === 'function' ? new AbortController() : null;
      const sig = listenerAbort ? { signal: listenerAbort.signal } : undefined;

      const activeTouches = new Map();
      let touchPending = null;
      let touchLongTimer = null;
      let lastTouchLongAt = 0;
      let lastTouchActivityAt = 0;
      let pinchState = null;

      function clearTouchPending() {
        if (touchLongTimer) {
          clearTimeout(touchLongTimer);
          touchLongTimer = null;
        }
        touchPending = null;
      }

      function cancelVelDrag() {
        if (!dragVel) return;
        if (dragVel.barEl) {
          if (dragVel.origY != null) dragVel.barEl.setAttribute('y', dragVel.origY);
          if (dragVel.origH != null) dragVel.barEl.setAttribute('height', dragVel.origH);
        }
        if (dragVel.lblEl && dragVel.origText != null) {
          dragVel.lblEl.textContent = dragVel.origText;
        }
        dragVel = null;
      }

      function touchDistance() {
        if (activeTouches.size < 2) return 0;
        const pts = [...activeTouches.values()];
        return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      }

      function clearAllPointers() {
        clearTouchPending();
        activeTouches.clear();
        pinchState = null;
        cancelVelDrag();
        dragSelAnchor = null;
        dragSelActive = false;
        dragSelLast = null;
      }

      viewportEl.addEventListener('pointerdown', (ev) => {
        if (ev.pointerType === 'touch') {
          lastTouchActivityAt = Date.now();
          activeTouches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
          if (activeTouches.size >= 2) {
            clearTouchPending();
            if (dragVel && dragVel.pointerType === 'touch') cancelVelDrag();
            if (dragSelAnchor && dragSelAnchor.pointerType === 'touch') {
              dragSelAnchor = null;
              dragSelActive = false;
              dragSelLast = null;
            }
            const d0 = touchDistance();
            if (d0 > 12) {
              pinchState = { startDist: d0, startZoom: view.zoom, lastZoom: view.zoom };
            }
            return;
          }

          // Velocity bar drag handling on single touch (skip if mouse/pen drag already owns dragVel)
          const velHit = ev.target.closest?.('[data-sc-vel]');
          if (velHit && !dragVel) {
            ev.preventDefault();
            const barIdx = Number(velHit.getAttribute('data-bar'));
            const x = Number(velHit.getAttribute('data-x'));
            const svg = velHit.closest('svg');
            const velTop = Number(velHit.getAttribute('data-vtop'));
            const velH = Number(velHit.getAttribute('data-vh'));
            const barEl = velHit.parentElement?.querySelector?.('.scVelBar');
            const lblEl = velHit.parentElement?.querySelector?.('.scVelVal');
            dragVel = {
              barIdx, x, svg, hitEl: velHit, velTop, velH, barEl, lblEl, lastV: -1,
              pointerId: ev.pointerId, pointerType: 'touch',
              origY: barEl?.getAttribute?.('y') ?? null,
              origH: barEl?.getAttribute?.('height') ?? null,
              origText: lblEl?.textContent ?? null,
            };
            updateVelDrag(ev.clientY, false);
            return;
          }

          // Defer touch bar/beat selection until pointerup so 1-finger drag scrolls smoothly
          const barHead = ev.target.closest?.('[data-sc-barhead]');
          const barHeadIdx = barHead ? Number(barHead.getAttribute('data-sc-barhead')) : null;
          const found = barHeadIdx == null ? hitTestBeat(ev.target, ev.clientX, ev.clientY) : null;
          if (barHeadIdx == null && !found) return;

          clearTouchPending();
          touchPending = {
            pointerId: ev.pointerId,
            startX: ev.clientX,
            startY: ev.clientY,
            found,
            barHeadIdx,
            longFired: false,
          };
          if (found && typeof callbacks.onTouchContext === 'function') {
            const pendingRef = touchPending;
            touchLongTimer = setTimeout(() => {
              touchLongTimer = null;
              if (touchPending !== pendingRef || activeTouches.size !== 1) return;
              pendingRef.longFired = true;
              lastTouchLongAt = Date.now();
              try { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(10); } catch (_) {}
              callbacks.onTouchContext(
                pendingRef.found.meta.trackIdx,
                pendingRef.found.meta.barIdx,
                pendingRef.found.meta.x,
                pendingRef.found.s,
                pendingRef.startX,
                pendingRef.startY
              );
            }, 420);
          }
          return;
        }

        // Velocity bar drag handling (mouse / pen)
        const velHit = ev.target.closest?.('[data-sc-vel]');
        if (velHit && ev.button === 0) {
          ev.preventDefault();
          const barIdx = Number(velHit.getAttribute('data-bar'));
          const x = Number(velHit.getAttribute('data-x'));
          const svg = velHit.closest('svg');
          const velTop = Number(velHit.getAttribute('data-vtop'));
          const velH = Number(velHit.getAttribute('data-vh'));
          const barEl = velHit.parentElement?.querySelector?.('.scVelBar');
          const lblEl = velHit.parentElement?.querySelector?.('.scVelVal');
          dragVel = {
            barIdx, x, svg, hitEl: velHit, velTop, velH, barEl, lblEl, lastV: -1,
            pointerId: ev.pointerId, pointerType: ev.pointerType || 'mouse',
            origY: barEl?.getAttribute?.('y') ?? null,
            origH: barEl?.getAttribute?.('height') ?? null,
            origText: lblEl?.textContent ?? null,
          };
          updateVelDrag(ev.clientY, false);
          return;
        }

        // Bar header click
        const barHead = ev.target.closest?.('[data-sc-barhead]');
        if (barHead && ev.button === 0) {
          const barIdx = Number(barHead.getAttribute('data-sc-barhead'));
          if (typeof callbacks.onBarClick === 'function') callbacks.onBarClick(barIdx);
          else if (typeof callbacks.onSelect === 'function') {
            const { activeIdx } = getProjectTracks(lastProject);
            callbacks.onSelect(activeIdx, barIdx, 0, lastState?.pos?.s ?? 0, ev);
          }
          return;
        }

        if (ev.button !== 0) return;
        const found = hitTestBeat(ev.target, ev.clientX, ev.clientY);
        if (!found) return;
        const { meta, s } = found;

        if (ev.shiftKey && lastState?.pos) {
          const anchor = { i: lastState.pos.i, x: lastState.pos.x };
          const focus = { i: meta.barIdx, x: meta.x };
          const norm = normSelection({ anchor, focus });
          updateCursor({ i: meta.barIdx, x: meta.x, s }, norm);
          if (typeof callbacks.onRangeSelect === 'function') {
            callbacks.onRangeSelect({ ...norm, anchor, focus });
          }
          return;
        }

        // Begin potential drag selection (mouse / pen)
        dragSelAnchor = { i: meta.barIdx, x: meta.x, s, trackIdx: meta.trackIdx, pointerId: ev.pointerId, pointerType: ev.pointerType || 'mouse' };
        dragSelActive = false;
        dragSelLast = null;
        if (typeof callbacks.onSelect === 'function') {
          callbacks.onSelect(meta.trackIdx, meta.barIdx, meta.x, s, ev);
        }
      }, sig);

      window.addEventListener('pointermove', (ev) => {
        if (ev.pointerType === 'touch') {
          if (activeTouches.has(ev.pointerId)) {
            activeTouches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
          }
          if (pinchState && activeTouches.size >= 2) {
            const dist = touchDistance();
            if (dist > 12 && pinchState.startDist > 12) {
              const nextZ = Math.round(_clamp(pinchState.startZoom * (dist / pinchState.startDist), 0.6, 1.8) * 20) / 20;
              if (Math.abs(nextZ - pinchState.lastZoom) >= 0.05) {
                pinchState.lastZoom = nextZ;
                setView({ zoom: nextZ });
                if (typeof callbacks.onZoomChange === 'function') callbacks.onZoomChange(view.zoom);
              }
            }
            return;
          }
          if (dragVel && dragVel.pointerType === 'touch' && dragVel.pointerId === ev.pointerId) {
            updateVelDrag(ev.clientY, false);
            return;
          }
          if (touchPending && ev.pointerId === touchPending.pointerId) {
            const dist = Math.hypot(ev.clientX - touchPending.startX, ev.clientY - touchPending.startY);
            if (dist > 9) {
              clearTouchPending();
              detachFollowOnUserScroll();
            }
          }
          return;
        }
        if (dragVel && dragVel.pointerType === (ev.pointerType || 'mouse') && dragVel.pointerId === ev.pointerId) {
          updateVelDrag(ev.clientY, false);
          return;
        }
        if (!dragSelAnchor || dragSelAnchor.pointerType !== (ev.pointerType || 'mouse') || dragSelAnchor.pointerId !== ev.pointerId) return;
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const found = hitTestBeat(el, ev.clientX, ev.clientY);
        if (!found) return;
        const { meta } = found;
        if (meta.barIdx !== dragSelAnchor.i || meta.x !== dragSelAnchor.x) {
          dragSelActive = true;
          const anchor = { i: dragSelAnchor.i, x: dragSelAnchor.x };
          const focus = { i: meta.barIdx, x: meta.x };
          const norm = normSelection({ anchor, focus });
          dragSelLast = { ...norm, anchor, focus };
          renderSelectionOverlay(norm);
        }
      }, sig);

      window.addEventListener('pointerup', (ev) => {
        if (ev.pointerType === 'touch') {
          lastTouchActivityAt = Date.now();
          activeTouches.delete(ev.pointerId);
          if (activeTouches.size < 2) pinchState = null;
          if (dragVel && dragVel.pointerType === 'touch' && dragVel.pointerId === ev.pointerId) {
            updateVelDrag(ev.clientY, true);
            dragVel = null;
            return;
          }
          if (touchPending && ev.pointerId === touchPending.pointerId) {
            const pending = touchPending;
            clearTouchPending();
            if (!pending.longFired) {
              if (pending.barHeadIdx != null) {
                if (typeof callbacks.onBarClick === 'function') callbacks.onBarClick(pending.barHeadIdx);
                else if (typeof callbacks.onSelect === 'function') {
                  const { activeIdx } = getProjectTracks(lastProject);
                  callbacks.onSelect(activeIdx, pending.barHeadIdx, 0, lastState?.pos?.s ?? 0, ev);
                }
              } else if (pending.found) {
                const { meta, s } = pending.found;
                const rangeLatch = typeof callbacks.isTouchRangeMode === 'function' ? callbacks.isTouchRangeMode() : !!global.__genmuTouchRangeLatch;
                if (rangeLatch && lastState?.pos) {
                  const anchor = { i: lastState.pos.i, x: lastState.pos.x };
                  const focus = { i: meta.barIdx, x: meta.x };
                  const norm = normSelection({ anchor, focus });
                  updateCursor({ i: meta.barIdx, x: meta.x, s }, norm);
                  if (typeof callbacks.onRangeSelect === 'function') {
                    callbacks.onRangeSelect({ ...norm, anchor, focus });
                  }
                } else if (typeof callbacks.onSelect === 'function') {
                  callbacks.onSelect(meta.trackIdx, meta.barIdx, meta.x, s, ev);
                }
              }
            }
          }
          return;
        }
        if (dragVel && dragVel.pointerType === (ev.pointerType || 'mouse') && dragVel.pointerId === ev.pointerId) {
          updateVelDrag(ev.clientY, true);
          dragVel = null;
          return;
        }
        if (!dragSelAnchor || dragSelAnchor.pointerType !== (ev.pointerType || 'mouse') || dragSelAnchor.pointerId !== ev.pointerId) return;
        if (dragSelActive) {
          const el = document.elementFromPoint(ev.clientX, ev.clientY);
          const found = hitTestBeat(el, ev.clientX, ev.clientY);
          let finalSel = dragSelLast;
          if (found) {
            const anchor = { i: dragSelAnchor.i, x: dragSelAnchor.x };
            const focus = { i: found.meta.barIdx, x: found.meta.x };
            const norm = normSelection({ anchor, focus });
            finalSel = { ...norm, anchor, focus };
          }
          if (finalSel) {
            renderSelectionOverlay(finalSel);
            if (typeof callbacks.onRangeSelect === 'function') {
              callbacks.onRangeSelect(finalSel);
            }
          }
        }
        dragSelAnchor = null;
        dragSelActive = false;
        dragSelLast = null;
      }, sig);

      window.addEventListener('pointercancel', (ev) => {
        if (ev.pointerType === 'touch') {
          lastTouchActivityAt = Date.now();
          activeTouches.delete(ev.pointerId);
          if (activeTouches.size < 2) pinchState = null;
          if (touchPending && ev.pointerId === touchPending.pointerId) clearTouchPending();
          if (dragVel && dragVel.pointerType === 'touch' && dragVel.pointerId === ev.pointerId) cancelVelDrag();
          return;
        }
        if (dragVel && dragVel.pointerType === (ev.pointerType || 'mouse') && dragVel.pointerId === ev.pointerId) cancelVelDrag();
        if (dragSelAnchor && dragSelAnchor.pointerType === (ev.pointerType || 'mouse') && dragSelAnchor.pointerId === ev.pointerId) {
          dragSelAnchor = null;
          dragSelActive = false;
          dragSelLast = null;
        }
      }, sig);

      window.addEventListener('blur', clearAllPointers, sig);

      viewportEl.addEventListener('contextmenu', (ev) => {
        if (ev.pointerType !== 'mouse' && (activeTouches.size > 0 || ev.pointerType === 'touch' || Date.now() - lastTouchActivityAt < 900 || Date.now() - lastTouchLongAt < 1200)) {
          ev.preventDefault();
          return;
        }
        const found = hitTestBeat(ev.target, ev.clientX, ev.clientY);
        if (!found) return;
        ev.preventDefault();
        if (typeof callbacks.onRightClick === 'function') {
          callbacks.onRightClick(found.meta.trackIdx, found.meta.barIdx, found.meta.x, found.s);
        }
      }, sig);

      // Ctrl+Wheel zoom; normal wheel during playback detaches auto-follow into Free Scroll
      viewportEl.addEventListener('wheel', (ev) => {
        if (ev.ctrlKey) {
          ev.preventDefault();
          const delta = ev.deltaY < 0 ? 0.1 : -0.1;
          setView({ zoom: Math.round(_clamp(view.zoom + delta, 0.6, 1.8) * 10) / 10 });
          return;
        }
        if (Math.abs(ev.deltaY) > 0 || Math.abs(ev.deltaX) > 0) {
          detachFollowOnUserScroll();
        }
      }, sig ? { passive: false, signal: listenerAbort.signal } : { passive: false });

      // Touch drag or scrollbar drag during playback detaches auto-follow cleanly
      viewportEl.addEventListener('touchmove', () => {
        detachFollowOnUserScroll();
      }, sig ? { passive: true, signal: listenerAbort.signal } : { passive: true });

      viewportEl.addEventListener('scroll', () => {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const curTop = viewportEl.scrollTop;
        const moved = Math.abs(curTop - lastVpScrollTop) > 4;
        lastVpScrollTop = curTop;
        if (now > programmaticScrollUntil && moved) {
          detachFollowOnUserScroll();
        }
      }, sig ? { passive: true, signal: listenerAbort.signal } : { passive: true });

      if (typeof document !== 'undefined') {
        document.addEventListener('genmu:langchange', () => {
          if (lastProject && viewportEl) render(lastProject, lastTm, lastState);
        }, sig);
      }
      if (typeof window !== 'undefined') {
        window.addEventListener('beforeprint', enterPrintMode, sig);
        window.addEventListener('afterprint', exitPrintMode, sig);
      }
    }

    function updateVelDrag(clientY, commit) {
      if (!dragVel) return;
      const r = dragVel.hitEl?.getBoundingClientRect?.();
      const frac = r && r.height > 0
        ? _clamp(1 - (clientY - r.top) / r.height, 0.02, 1)
        : _clamp(1 - (clientToSvgPoint(dragVel.svg, 0, clientY).y - dragVel.velTop) / dragVel.velH, 0.02, 1);
      const v = _clamp(Math.round(frac * 127), 1, 127);
      const h = Math.max(2, (v / 127) * (dragVel.velH - 6));
      if (dragVel.barEl) {
        dragVel.barEl.setAttribute('y', (dragVel.velTop + dragVel.velH - 2 - h).toFixed(1));
        dragVel.barEl.setAttribute('height', h.toFixed(1));
      }
      if (dragVel.lblEl) dragVel.lblEl.textContent = String(v);
      if (commit && v !== dragVel.lastV && typeof callbacks.onVelocityChange === 'function') {
        dragVel.lastV = v;
        callbacks.onVelocityChange(dragVel.barIdx, dragVel.x, v);
      }
    }

    // ----------------------------------------------------------------------
    // Fast Overlay Updaters (Zero Full SVG Rebuild!)
    // ----------------------------------------------------------------------
    function renderSelectionOverlay(norm) {
      for (const sys of systemsMeta) {
        if (sys.selGroup) sys.selGroup.replaceChildren();
      }
      if (!norm) return;
      // Group highlighted beats per (sysIdx, trackIdx) into contiguous bands
      const activeIdx = getProjectTracks(lastProject).activeIdx;
      for (let b = norm.fromBar; b <= norm.toBar; b++) {
        const list = barBeatsMap.get(`${activeIdx}:${b}`);
        if (!list || !list.length) continue;
        const matched = list.filter(m => isInSelection(norm, b, m.x));
        if (!matched.length) continue;
        const first = matched[0];
        const last = matched[matched.length - 1];
        const sys = systemsMeta[first.sysIdx];
        if (!sys?.selGroup) continue;
        svgEl(sys.selGroup, 'rect', {
          x: first.colLeft,
          y: first.fullTop,
          width: Math.max(12, last.colRight - first.colLeft),
          height: first.fullBottom - first.fullTop,
          rx: 3,
          class: 'scSelBand'
        });
      }
    }

    function updateCursor(newPos, newSelection) {
      if (!lastProject || !systemsMeta.length) return;
      const { activeIdx } = getProjectTracks(lastProject);
      const p = newPos || lastState?.pos || { i: 0, x: 0, s: 0 };
      if (lastState) {
        lastState.pos = { ...p };
        if (newSelection !== undefined) lastState.selection = normSelection(newSelection);
      }

      // Hide previous cursor
      if (currentCursorSysIdx >= 0 && systemsMeta[currentCursorSysIdx]?.cursorGroup) {
        systemsMeta[currentCursorSysIdx].cursorGroup.setAttribute('display', 'none');
      }

      let meta = beatMetaMap.get(`${activeIdx}:${p.i}:${p.x}`);
      if (!meta) {
        // Nearest beat in bar if exact x isn't in DOM yet
        const list = barBeatsMap.get(`${activeIdx}:${p.i}`);
        if (list && list.length) {
          for (let k = list.length - 1; k >= 0; k--) {
            if (list[k].x <= p.x) { meta = list[k]; break; }
          }
          if (!meta) meta = list[0];
        }
      }

      if (meta) {
        const sys = systemsMeta[meta.sysIdx];
        if (sys?.cursorGroup && sys?.cursorRect) {
          const s = _clamp(p.s ?? 0, 0, meta.rows - 1);
          const cy = meta.tabTop + s * meta.rowGap;
          const rh = meta.rowGap * 0.94;
          const rw = 24;
          sys.cursorRect.setAttribute('x', (meta.cx - rw / 2).toFixed(1));
          sys.cursorRect.setAttribute('y', (cy - rh / 2).toFixed(1));
          sys.cursorRect.setAttribute('width', rw.toFixed(1));
          sys.cursorRect.setAttribute('height', rh.toFixed(1));
          sys.cursorGroup.removeAttribute('display');
          currentCursorSysIdx = meta.sysIdx;
        }
      }

      if (newSelection !== undefined) {
        renderSelectionOverlay(normSelection(newSelection));
      }
    }

    function clearPlayhead() {
      if (currentPlaySysIdx >= 0 && systemsMeta[currentPlaySysIdx]?.playheadGroup) {
        systemsMeta[currentPlaySysIdx].playheadGroup.setAttribute('display', 'none');
      }
      const hadPlay = currentPlaySysIdx >= 0 || !!lastPlayTarget || followDetached;
      currentPlaySysIdx = -1;
      lastPlayTarget = null;
      lastScrollSysIdx = -1;
      if (followDetached) followDetached = false;
      if (hadPlay) emitFollowChange();
    }

    function followPlayback(barIdx, x, force = false) {
      if (!lastProject || !systemsMeta.length) return;
      const meta = findBeatMetaFor(barIdx, x);
      if (!meta) return;

      const sys = systemsMeta[meta.sysIdx];
      if (!sys?.playheadGroup) return;

      const wasPlaying = currentPlaySysIdx >= 0 || !!lastPlayTarget;
      lastPlayTarget = { i: barIdx, x };

      if (currentPlaySysIdx !== meta.sysIdx && currentPlaySysIdx >= 0) {
        systemsMeta[currentPlaySysIdx]?.playheadGroup?.setAttribute('display', 'none');
      }
      currentPlaySysIdx = meta.sysIdx;
      sys.playheadGroup.removeAttribute('display');

      const bandW = Math.max(16, Math.min(34, meta.colRight - meta.colLeft));
      sys.playheadBand.setAttribute('x', (meta.cx - bandW / 2).toFixed(1));
      sys.playheadBand.setAttribute('y', sys.playTop.toFixed(1));
      sys.playheadBand.setAttribute('width', bandW.toFixed(1));
      sys.playheadBand.setAttribute('height', (sys.playBot - sys.playTop).toFixed(1));

      sys.playheadLine.setAttribute('x1', meta.cx.toFixed(1));
      sys.playheadLine.setAttribute('x2', meta.cx.toFixed(1));
      sys.playheadLine.setAttribute('y1', sys.playTop.toFixed(1));
      sys.playheadLine.setAttribute('y2', sys.playBot.toFixed(1));

      if (!wasPlaying) emitFollowChange();

      // Smooth auto-scroll only when follow is active (never fight user's free scroll!)
      if (followMode === 'auto' && !followDetached && viewportEl && (force || lastScrollSysIdx !== meta.sysIdx)) {
        lastScrollSysIdx = meta.sysIdx;
        scrollToSystem(meta.sysIdx, !force, false);
      }
    }

    // ----------------------------------------------------------------------
    // Complete Publication-Grade Vector Renderer
    // ----------------------------------------------------------------------
    function render(project, tm, state) {
      if (!viewportEl) return;
      lastProject = project;
      lastTm = tm;
      const st = getStateDefaults(project, state);
      lastState = st;

      beatMetaMap.clear();
      barBeatsMap.clear();
      systemsMeta = [];
      currentPlaySysIdx = -1;
      currentCursorSysIdx = -1;

      if (!project || !Array.isArray(project.bars) || !project.bars.length) {
        viewportEl.innerHTML = `<div class="scEmptyBanner">${_isEn()
          ? 'No bars yet. Click "+ Bar" to start composing or import a score.'
          : '暂无小节，请点击「加小节」开始创作或导入曲谱。'}</div>`;
        lastLayoutInfo = { pages: 0, systems: 0, bars: 0 };
        return;
      }

      const pal = readPaperPalette();
      const { tracks, activeIdx } = getProjectTracks(project);
      const isGrand = view.grandScore && tracks.length > 1;
      const visibleTracks = isGrand ? tracks : [tracks[activeIdx]];
      const visibleTrackTls = visibleTracks.map(tr => tr.kind !== 'percussion' && typeof buildTuningTimeline === 'function' ? buildTuningTimeline(tr) : null);
      const totalBars = Math.max(1, ...visibleTracks.map(t => t.bars.length));
      const safeTm = tm && tm.bars?.length >= totalBars ? tm : _fallbackTiming(project, visibleTracks[0].bars);

      // Responsive logical page width so mobile screens stay readable with 1-2 bars/system
      const vpW = viewportEl.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 960);
      lastViewportW = vpW;
      const narrow = vpW < 620;
      const PAGE_W = narrow ? 560 : 920;
      const PAD_X = narrow ? 18 : 42;
      const CLEF_W = isGrand ? 50 : 42;
      const CONTENT_W = PAGE_W - PAD_X * 2;
      const BARS_AREA_W = CONTENT_W - CLEF_W;
      const PAGE_MAX_H = narrow ? 920 : 1240;

      // Apply zoom width cleanly without causing horizontal overflow at <= 1.0x (including 2-page book spread!)
      const isSpread = view.layout === 'spread';
      const isPaged = view.layout === 'page' || isSpread;
      const zoomCssW = Math.round(PAGE_W * view.zoom);
      viewportEl.style.setProperty('--page-css-width', view.zoom <= 1.0 ? `min(100%, ${zoomCssW}px)` : `${zoomCssW}px`);
      viewportEl.style.setProperty('--page-max-width', view.zoom <= 1.0 ? '100%' : 'none');
      viewportEl.style.setProperty('--spread-page-width', `${zoomCssW}px`);
      viewportEl.style.setProperty('--spread-zoom', String(view.zoom));
      viewportEl.style.setProperty('--flow-css-width', view.zoom <= 1.0 ? '100%' : `${zoomCssW}px`);
      viewportEl.style.setProperty('--flow-max-width', view.zoom <= 1.0 ? '100%' : 'none');

      // 1. Pre-compute bar layout metrics + deduplicated tempo & mid-song capo changes
      const isEn = _isEn();
      const isFS = view.notationStyle === 'fingerstyle';
      const barDatas = [];
      let effTempo = project.base || project.bpm || 86;
      for (let i = 0; i < totalBars; i++) {
        const bd = computeBarLayoutData(visibleTracks, i, st.step, activeIdx, st.pos, isFS, !!view.absoluteFrets);
        const tList = Array.isArray(bd.masterBar.tempo)
          ? [...bd.masterBar.tempo].filter(e => Array.isArray(e) && Number.isFinite(Number(e[1])) && Number(e[1]) > 0).sort((a, z) => (Number(a[0]) || 0) - (Number(z[0]) || 0))
          : [];
        let tempoMark = null;
        const midTempoChanges = [];
        for (const [rawTx, rawVal] of tList) {
          const tx = Math.max(0, Math.round(Number(rawTx) || 0));
          const tv = Number(rawVal);
          if (tx === 0) {
            if (Math.round(tv) !== Math.round(effTempo) && i > 0) tempoMark = Math.round(tv);
            effTempo = tv;
          } else {
            if (Math.round(tv) !== Math.round(effTempo)) {
              midTempoChanges.push({ tick: tx, bpm: Math.round(tv) });
            }
            effTempo = tv;
          }
        }
        bd.tempoMark = tempoMark;
        bd.midTempoChanges = midTempoChanges;

        // Per-track effective capo, mid-bar capo changes & rhythm diagnostics
        let activeCapoChange = null;
        let fallbackCapoChange = null;
        let activeMidCapos = [];
        let fallbackMidCapos = [];
        let activeBarIssue = null;
        for (const pt of bd.perTrack) {
          if (pt.tr.kind === 'percussion') {
            pt.barCapos = [0, 0, 0, 0, 0, 0];
            pt.capoChange = null;
            pt.midCapoChanges = [];
            pt.rhythmIssue = null;
            continue;
          }
          const curCapos = _effectiveCapoAt(pt.tr, i, 0);
          const prevCapos = i > 0 ? _effectiveCapoAt(pt.tr, i - 1, (pt.tr.bars[i - 1]?.len || 3840)) : _baseCaposOf(pt.tr);
          pt.barCapos = curCapos;
          const changed = pt.bar?.capo != null && !_caposEqual(curCapos, prevCapos);
          pt.capoChange = changed ? curCapos : null;
          if (changed) {
            if (pt.tr.index === activeIdx) activeCapoChange = curCapos;
            else if (!fallbackCapoChange) fallbackCapoChange = curCapos;
          }
          pt.midCapoChanges = [];
          if (Array.isArray(pt.bar?.capoChanges) && pt.bar.capoChanges.length) {
            let runC = curCapos;
            for (const [tx, cs] of pt.bar.capoChanges) {
              const nextC = _normCapos(cs, runC);
              if (!_caposEqual(nextC, runC)) {
                pt.midCapoChanges.push({ tick: tx, capos: nextC });
                runC = nextC;
              }
            }
            if (pt.midCapoChanges.length) {
              if (pt.tr.index === activeIdx) activeMidCapos = pt.midCapoChanges;
              else if (!fallbackMidCapos.length) fallbackMidCapos = pt.midCapoChanges;
            }
          }
          let issue = null;
          if (typeof inspectRhythm === 'function') {
            const ri = inspectRhythm(pt.bar);
            if (ri && (ri.missing > 1 || ri.over > 1 || (ri.collisions && ri.collisions.length > 0))) {
              issue = ri;
            }
          }
          pt.rhythmIssue = issue;
          if (issue && pt.tr.index === activeIdx) activeBarIssue = issue;
        }
        bd.capoChange = activeCapoChange || fallbackCapoChange;
        bd.midCapoChanges = activeMidCapos.length ? activeMidCapos : fallbackMidCapos;
        bd.barIssue = activeBarIssue;
        if (bd.capoChange) {
          const cLbl = _formatCapoLabel(bd.capoChange, { compact: true, isMidChange: true, en: isEn });
          const isSp = !_isUniformCapo(bd.capoChange);
          const badgeW = Math.max(44, Math.ceil(estimateTextWidth(cLbl, 9.5)) + 12 + (isSp ? 40 : 0));
          bd.demand = Math.max(bd.demand, badgeW + 52);
        }
        barDatas.push(bd);
      }

      // 2. Pack bars into systems (1..4 bars per system, section-aware)
      const systems = [];
      let cursor = 0;
      const maxPerSys = narrow ? 2 : 4;
      while (cursor < totalBars) {
        const list = [];
        let sum = 0;
        while (cursor < totalBars && list.length < maxPerSys) {
          const bd = barDatas[cursor];
          const prevBar = cursor > 0 ? barDatas[cursor - 1].masterBar : null;
          const isNewSection = !!(bd.masterBar.section && bd.masterBar.section !== prevBar?.section);
          if (list.length > 0 && isNewSection) break;
          const extraTS = ((cursor === 0 && list.length === 0) || (prevBar && (bd.masterBar.n !== prevBar.n || bd.masterBar.d !== prevBar.d))) ? 30 : 0;
          const need = bd.demand + extraTS;
          if (list.length > 0 && sum + need > BARS_AREA_W * 1.06) break;
          list.push(bd);
          sum += need;
          cursor++;
        }
        const isLast = cursor >= totalBars;
        const fillRatio = sum / BARS_AREA_W;
        const justify = !isLast || fillRatio >= 0.56 || list.length >= 3;
        const availW = justify ? BARS_AREA_W : Math.min(BARS_AREA_W, Math.max(sum, BARS_AREA_W * 0.45));
        systems.push({ bars: list, sum, availW });
      }

      // 3. Pre-compute system horizontal bar geometry & measure exact vertical height (including multi-lane above/below TAB badges!)
      const STAFF_GAP = 8.5;
      const TAB_GAP = 14.5;
      const PERC_GAP = 13.5;
      const VEL_H = 44;
      const staffStartXConst = PAD_X + CLEF_W;
      const clampMinX = PAD_X + 2;
      const clampMaxX = PAGE_W - PAD_X - 2;

      const measuredSystems = systems.map((sys, sysIdx) => {
        // Pre-compute horizontal geometry for every bar in this system once (shared by planner + cross-bar slurs + renderer)
        let curX = staffStartXConst;
        const sysBarSet = new Set();
        const sysBeatCx = new Map();
        const barGeoms = sys.bars.map((bd, bPos) => {
          const barIdx = bd.barIdx;
          const mb = bd.masterBar;
          const prevMb = barIdx > 0 ? barDatas[barIdx - 1].masterBar : null;
          const showTS = (barIdx === 0 && bPos === 0) || (prevMb && (mb.n !== prevMb.n || mb.d !== prevMb.d));
          const extraTS = showTS ? 30 : 0;
          const span = ((bd.demand + extraTS) / sys.sum) * sys.availW;
          const barLeft = curX;
          const barRight = curX + span;
          curX = barRight;
          let firstBeatLeftPad = 16;
          for (const pt of bd.perTrack) {
            if (pt.tr.kind === 'percussion') continue;
            const b0 = pt.items[0];
            if (!b0 || b0.emptySlot) continue;
            if (b0.tie && !_hasPitch(b0.c)) { firstBeatLeftPad = Math.max(firstBeatLeftPad, 23); continue; }
            if (!b0.c || !_hasPitch(b0.c)) continue;
            const c0 = b0.c;
            const pitched0 = c0.f.filter((v, s) => v != null && !c0.fx?.[s]?.dead).length;
            const hasGrace0 = Object.values(c0.fx || {}).some(f => f?.grace && Number.isInteger(f.grace.fret));
            const hasArp0 = pitched0 >= 2 && (c0.arpeggio === 'down' || c0.arpeggio === 'up');
            const has2Dig0 = c0.f.some(v => v != null && v >= 10);
            if (hasGrace0 && hasArp0) firstBeatLeftPad = Math.max(firstBeatLeftPad, has2Dig0 ? 35 : 32);
            else if (hasGrace0) firstBeatLeftPad = Math.max(firstBeatLeftPad, has2Dig0 ? 27 : 24);
            else if (hasArp0) firstBeatLeftPad = Math.max(firstBeatLeftPad, 23);
            if (!isFS && !_boardStroke(c0) && (c0.mode === 'down' || c0.mode === 'up') && c0.f.filter(v => v != null).length >= 2) {
              firstBeatLeftPad = Math.max(firstBeatLeftPad, 23);
            }
            if (view.showStaff) {
              const capos0 = pt.barCapos || _effectiveCapoAt(pt.tr, barIdx);
              for (let s = 0; s < 6; s++) {
                if (c0.f[s] == null || c0.fx?.[s]?.dead) continue;
                const fx = c0.fx?.[s] || {};
                const snd = fx.pitch != null ? fx.pitch : (pt.tr.tuning[s] + (capos0[s] || 0) + c0.f[s]);
                if (midiToTreble(snd).acc) firstBeatLeftPad = Math.max(firstBeatLeftPad, 23);
              }
            }
          }
          const padLeft = (showTS ? 34 : 0) + (mb.repeatStart ? 14 : 0) + firstBeatLeftPad;
          const padRight = (mb.repeatEnd ? 14 : 0) + 12;
          const usableW = Math.max(24, span - padLeft - padRight);
          const totalWeight = bd.weights.reduce((a, b) => a + b, 0) || 1;
          const tickToCx = new Map();
          let walk = barLeft + padLeft;
          bd.ticks.forEach((tk, idx) => {
            tickToCx.set(tk, walk);
            sysBeatCx.set(`${barIdx}:${tk}`, walk);
            walk += (usableW * bd.weights[idx]) / totalWeight;
          });
          sysBarSet.add(barIdx);
          return { bd, barIdx, mb, prevMb, showTS, span, barLeft, barRight, padLeft, tickToCx };
        });
        const sysCtx = { barSet: sysBarSet, beatCx: sysBeatCx };

        const hasChordDiagram = sys.bars.some(bd => {
          const nm = bd.masterBar.name;
          return nm && _shapes()[nm];
        });
        const hasChordName = sys.bars.some(bd => !!bd.masterBar.name);
        const hasVolta = sys.bars.some(bd => !!bd.masterBar.ending);
        const hasMetaRow = sys.bars.some(bd => {
          const prev = bd.barIdx > 0 ? barDatas[bd.barIdx - 1].masterBar : null;
          return (bd.masterBar.section && bd.masterBar.section !== prev?.section) ||
            bd.tempoMark != null || (bd.midTempoChanges && bd.midTempoChanges.length > 0) || !!bd.capoChange || (bd.midCapoChanges && bd.midCapoChanges.length > 0);
        });
        const hasSectionOrVolta = hasVolta || hasMetaRow;
        const metaRowY = (hasVolta && hasMetaRow) ? 23 : 4;

        let topHead = 24;
        if (hasVolta && hasMetaRow) topHead += 41;
        else if (hasSectionOrVolta) topHead += 22;
        if (hasChordDiagram) topHead += 54;
        else if (hasChordName) topHead += 18;

        let yCursor = topHead;
        const trackLayouts = visibleTracks.map((tr, ti) => {
          const startY = yCursor;
          if (isGrand) yCursor += 16; // track name strip
          const isPerc = tr.kind === 'percussion';
          const showStd = view.showStaff && !isPerc;
          const trackTl = visibleTrackTls[ti] || null;

          // Pre-plan system above-TAB & below-TAB annotations using exact pixel X coordinates
          const annotPlan = !isPerc
            ? planTrackSystemAnnotations(tr, ti, barGeoms, sysCtx, safeTm, !!view.absoluteFrets, isFS, pal, clampMinX, clampMaxX, trackTl)
            : null;
          const hasDualInSys = !!annotPlan?.hasDualInSys;

          // Pre-scan system's note pitch range & high-note FS strum arrows so 5-line ledger lines & arrows NEVER collide!
          let minDiat = 30;
          let maxDiat = 38;
          let maxStaffStrumExt = 0;
          if (showStd) {
            for (const bd of sys.bars) {
              const pt = bd.perTrack[ti];
              if (!pt) continue;
              const capos = pt.barCapos || _effectiveCapoAt(tr, bd.barIdx);
              for (const it of pt.items) {
                const c = it.c;
                if (!c || !_hasPitch(c)) continue;
                let beatMaxDiat = 30;
                let noteCnt = 0;
                for (let s = 0; s < 6; s++) {
                  if (c.f[s] == null) continue;
                  noteCnt++;
                  const fx = c.fx?.[s] || {};
                  const sounding = fx.pitch != null ? fx.pitch : (tr.tuning[s] + (capos[s] || 0) + c.f[s]);
                  const { diat } = midiToTreble(sounding);
                  if (diat < minDiat) minDiat = diat;
                  if (diat > maxDiat) maxDiat = diat;
                  if (diat > beatMaxDiat) beatMaxDiat = diat;
                }
                if (isFS && !_boardStroke(c) && !c.roll && (c.mode === 'down' || c.mode === 'up') && noteCnt >= 2) {
                  const aboveTop = beatMaxDiat > 38 ? (beatMaxDiat - 38) * (STAFF_GAP / 2) : 0;
                  maxStaffStrumExt = Math.max(maxStaffStrumExt, aboveTop + 25);
                }
              }
            }
          }

          let staffTop = null;
          if (showStd) {
            const highExt = Math.max(maxDiat > 38 ? (maxDiat - 38) * (STAFF_GAP / 2) + 16 : 20, maxStaffStrumExt);
            const lowStemExtra = (isFS && hasDualInSys) ? 26 : 12;
            const lowExt = (minDiat < 30 ? (30 - minDiat) * (STAFF_GAP / 2) + 14 : 18) + lowStemExtra;
            staffTop = yCursor + Math.max(22, highExt);
            yCursor = staffTop + 4 * STAFF_GAP + Math.max(30, lowExt);
          }
          const baseAboveGap = isPerc ? 16 : (isFS ? (hasDualInSys ? 42 : 24) : 22);
          const tabAboveGap = isPerc ? 16 : Math.max(baseAboveGap, annotPlan?.maxAboveExtent || 0);
          const tabTop = yCursor + tabAboveGap;
          const rows = isPerc ? 4 : 6;
          const rowGap = isPerc ? PERC_GAP : TAB_GAP;
          const tabBot = tabTop + (rows - 1) * rowGap;
          // Stems + beams + stacked bottom articulation rows (guaranteed clear of next system & footer!)
          const bottomPad = isPerc ? 42 : Math.max(62, annotPlan?.maxBelowExtent || 0);
          yCursor = tabBot + bottomPad;
          return {
            tr,
            ti,
            isPerc,
            showStd,
            trackTl,
            startY,
            staffTop,
            tabTop,
            tabBot,
            rows,
            rowGap,
            annotPlan,
            endY: yCursor
          };
        });

        let velTop = null;
        if (view.showVelocity) {
          velTop = yCursor + 4;
          yCursor = velTop + VEL_H + 8;
        }
        const totalH = yCursor + 12;
        return { ...sys, sysIdx, topHead, hasVolta, hasMetaRow, metaRowY, hasSectionOrVolta, hasChordDiagram, barGeoms, sysCtx, trackLayouts, velTop, totalH };
      });

      // 4. Paginate systems into pages ('page' / 'spread') or single flow ('flow')
      const pages = [];
      if (isPaged) {
        let curPage = { pageNo: 1, hasHeader: true, systems: [], height: 118 };
        for (const ms of measuredSystems) {
          if (curPage.systems.length > 0 && curPage.height + ms.totalH + 34 > PAGE_MAX_H) {
            pages.push(curPage);
            curPage = { pageNo: pages.length + 1, hasHeader: false, systems: [], height: 28 };
          }
          curPage.systems.push(ms);
          curPage.height += ms.totalH;
        }
        pages.push(curPage);
      } else {
        pages.push({
          pageNo: 1,
          hasHeader: true,
          systems: measuredSystems,
          height: 118 + measuredSystems.reduce((s, m) => s + m.totalH, 0) + 16
        });
      }

      lastLayoutInfo = { pages: pages.length, systems: measuredSystems.length, bars: totalBars };

      // 5. Render DOM wrapper (.scorePages, .scoreSpread, or .scoreFlow)
      const rootWrap = document.createElement('div');
      rootWrap.className = isSpread ? 'scoreSpread' : (view.layout === 'page' ? 'scorePages' : 'scoreFlow');

      const renderSystemIntoSvg = (svg, ms, yOffset) => {
        const sysG = svgEl(svg, 'g', {
          class: 'scSystem',
          transform: `translate(0 ${yOffset.toFixed(1)})`,
          'data-sys': ms.sysIdx
        });

        const firstTrackL = ms.trackLayouts[0];
        const lastTrackL = ms.trackLayouts[ms.trackLayouts.length - 1];
        const playTop = (firstTrackL.staffTop ?? firstTrackL.tabTop) - 10;
        const playBot = lastTrackL.tabBot + 36;

        // Underlay groups: selection bands & playhead band
        const selGroup = svgEl(sysG, 'g', { class: 'scSelGroup' });
        const playheadGroup = svgEl(sysG, 'g', { class: 'scPlayheadGroup', display: 'none' });
        const playheadBand = svgEl(playheadGroup, 'rect', { class: 'scPlayheadBand', rx: 3 });
        const playheadLine = svgEl(playheadGroup, 'line', { class: 'scPlayheadLine' });

        // Left Grand Brace or System Barline
        const leftX = PAD_X;
        const staffStartX = PAD_X + CLEF_W;
        if (isGrand) {
          drawGrandBrace(sysG, leftX - 4, firstTrackL.staffTop ?? firstTrackL.tabTop, lastTrackL.tabBot, pal);
        } else if (firstTrackL.showStd) {
          svgPath(sysG, `M ${leftX} ${firstTrackL.staffTop} V ${firstTrackL.tabBot}`, pal.barline, 1.5);
        }

        // Draw Clef & String Hints per track at system start
        for (const tl of ms.trackLayouts) {
          if (isGrand) {
            const swatchY = tl.startY + 2;
            svgEl(sysG, 'rect', { x: leftX, y: swatchY, width: 4, height: 11, rx: 2, fill: tl.tr.color });
            const statusFlags = [tl.tr.mute ? 'M' : '', tl.tr.solo ? 'S' : ''].filter(Boolean).join('/');
            const trCapoLbl = tl.tr.kind !== 'percussion' ? _formatCapoLabel(_baseCaposOf(tl.tr), { en: isEn, compact: true }) : '';
            const capoTag = trCapoLbl && !/capo/i.test(tl.tr.name) ? ` · ${trCapoLbl}` : '';
            const lbl = `${tl.tr.index + 1}. ${tl.tr.name}${capoTag}` + (statusFlags ? ` [${statusFlags}]` : '');
            svgText(sysG, leftX + 8, swatchY + 9.5, lbl, tl.tr.index === activeIdx ? pal.ink : pal.muted, 10.5, 'start', tl.tr.index === activeIdx ? 700 : 600);
          }

          if (tl.showStd) {
            for (let l = 0; l < 5; l++) {
              svgPath(sysG, `M ${leftX} ${tl.staffTop + l * STAFF_GAP} H ${staffStartX}`, pal.staff, 0.85);
            }
            drawTrebleClef(sysG, leftX + 4, tl.staffTop, STAFF_GAP, pal.barline);
          }

          if (tl.isPerc) {
            const percLblX = leftX + (isGrand ? 29 : 26);
            for (let r = 0; r < 4; r++) {
              const ry = tl.tabTop + r * tl.rowGap;
              svgPath(sysG, `M ${leftX} ${ry} H ${staffStartX}`, pal.staff, 0.9);
              svgText(sysG, percLblX, ry + 3.2, isEn ? PERC_LANES[r].enLabel : PERC_LANES[r].label, pal.muted, 8.5, 'middle', 600, { class: 'scArcLabel' });
            }
            // Crisp percussion clef bars ||
            svgEl(sysG, 'rect', { x: leftX + 2.5, y: tl.tabTop + 6, width: 2.5, height: tl.tabBot - tl.tabTop - 12, fill: pal.barline });
            svgEl(sysG, 'rect', { x: leftX + 7, y: tl.tabTop + 6, width: 2.5, height: tl.tabBot - tl.tabTop - 12, fill: pal.barline });
          } else {
            for (let s = 0; s < 6; s++) {
              const sy = tl.tabTop + s * tl.rowGap;
              svgPath(sysG, `M ${leftX} ${sy} H ${staffStartX}`, pal.staff, 0.9);
            }
            // Crisp T A B vertical clef
            const tabMid = (tl.tabTop + tl.tabBot) / 2;
            const cxClef = leftX + 19;
            svgText(sysG, cxClef, tabMid - 17, 'T', pal.barline, 14, 'middle', 800, { 'font-family': 'Georgia, serif' });
            svgText(sysG, cxClef, tabMid + 5, 'A', pal.barline, 14, 'middle', 800, { 'font-family': 'Georgia, serif' });
            svgText(sysG, cxClef, tabMid + 27, 'B', pal.barline, 14, 'middle', 800, { 'font-family': 'Georgia, serif' });

            // Subtle open-string tuning hints on system 0 (shifted left of Grand Brace when in Grand Score)
            if (ms.sysIdx === 0 && !narrow) {
              const hintX = leftX - (isGrand ? 17 : 6);
              for (let s = 0; s < 6; s++) {
                const m = tl.tr.tuning[s];
                const nm = s === 0 && m === 64 ? 'e' : _pitch(m);
                svgText(sysG, hintX, tl.tabTop + s * tl.rowGap + 3.2, nm, pal.muted, 8.5, 'end', 600, {
                  'font-family': 'Consolas, monospace'
                });
              }
            }
          }
          svgPath(sysG, `M ${leftX} ${tl.showStd ? tl.staffTop : tl.tabTop} V ${tl.tabBot}`, pal.barline, 1.3);
        }

        // Reuse pre-computed horizontal bar geometry & cross-bar coordinate context from measuredSystems
        const barGeoms = ms.barGeoms;
        const sysCtx = ms.sysCtx;
        const velBeatPoints = [];

        for (let bPos = 0; bPos < barGeoms.length; bPos++) {
          const { bd, barIdx, mb, prevMb, showTS, span, barLeft, barRight, padLeft, tickToCx } = barGeoms[bPos];

          // Measure number + header hit target (+ red diagnostic badge when bar has missing/overfull beats)
          const headerY = ms.topHead - 8;
          svgEl(sysG, 'rect', {
            x: barLeft, y: 2, width: span, height: Math.max(18, headerY),
            class: 'scBarHeaderHit',
            'data-sc-barhead': barIdx
          });
          const barNumCol = bd.barIssue ? pal.danger : pal.muted;
          svgText(sysG, barLeft + 3, headerY, String(barIdx + 1), barNumCol, 10, 'start', 700, {
            'font-family': 'Consolas, monospace'
          });
          if (bd.barIssue && bd.barIssue.message) {
            const numW = String(barIdx + 1).length * 6.5 + 8;
            const rawMsg = isEn
              ? bd.barIssue.message
                .replace(/Short\s+([\d.]+)\s+beats?/gi, '-$1b')
                .replace(/Over\s+([\d.]+)\s+beats?/gi, '+$1b')
                .replace(/Duration overlap/gi, 'Overlap')
                .replace(/缺\s*([\d.]+)\s*拍/g, '-$1b')
                .replace(/超\s*([\d.]+)\s*拍/g, '+$1b')
                .replace(/时值重叠/g, 'Overlap')
              : bd.barIssue.message;
            const maxBadgeW = Math.max(0, span - numW - 6);
            if (maxBadgeW >= 28) {
              const bx = barLeft + numW;
              const bw = Math.min(maxBadgeW, Math.ceil(estimateTextWidth(rawMsg, 8.5)) + 10);
              const badgeG = svgEl(sysG, 'g', { class: 'scBarIssueGroup' });
              svgEl(badgeG, 'rect', {
                x: bx.toFixed(1),
                y: (headerY - 10).toFixed(1),
                width: bw.toFixed(1),
                height: 12.5,
                rx: 2.5,
                fill: pal.danger,
                'fill-opacity': 0.14,
                stroke: pal.danger,
                'stroke-opacity': 0.55,
                'stroke-width': 0.8
              });
              svgText(badgeG, bx + bw / 2, headerY - 0.8, rawMsg, pal.danger, 8.5, 'middle', 700);
            }
          }

          // Volta 1st / 2nd ending bracket (sits cleanly on its own top row above section/capo/tempo when co-occurring!)
          if (mb.ending) {
            const vy = (ms.hasVolta && ms.hasMetaRow) ? 5 : 8;
            svgPath(sysG, `M ${barLeft + 1} ${vy + 11} V ${vy} H ${barRight - 3}`, pal.teal, 1.15);
            svgText(sysG, barLeft + 6, vy + 10, mb.ending + '.', pal.teal, 9.5, 'start', 700);
          }

          // Section Rehearsal Box ([Intro], [A])
          const syMeta = ms.metaRowY;
          let sectionRightX = barLeft + 22;
          const hasSectionBox = !!(mb.section && mb.section !== prevMb?.section);
          if (hasSectionBox) {
            const secText = String(mb.section);
            const sw = Math.max(30, Math.ceil(estimateTextWidth(secText, 10)) + 14);
            const sx = barLeft + 22;
            svgEl(sysG, 'rect', {
              x: sx, y: syMeta, width: sw, height: 17, rx: 3,
              fill: pal.badgeBg, stroke: pal.barline, 'stroke-width': 1.1
            });
            svgText(sysG, sx + sw / 2, syMeta + 12, secText, pal.ink, 10, 'middle', 700);
            sectionRightX = sx + sw;
          }

          // Mid-Song Capo / Spider Capo Badge (placed cleanly after Section box, before Tempo mark)
          if (bd.capoChange) {
            const capoLbl = _formatCapoLabel(bd.capoChange, { compact: true, isMidChange: true, en: isEn });
            const isSpider = !_isUniformCapo(bd.capoChange);
            const textW = estimateTextWidth(capoLbl, 9.5);
            const dotsW = isSpider ? 40 : 0;
            const cw = Math.max(44, Math.ceil(textW) + 12 + dotsW);
            const cxBox = hasSectionBox ? (sectionRightX + 6) : (barLeft + 22);
            const capoCol = isFS ? pal.ink : pal.accent;
            const capoG = svgEl(sysG, 'g', { class: 'scCapoBadge' });
            svgEl(capoG, 'rect', {
              x: cxBox, y: syMeta, width: cw, height: 17, rx: 3,
              fill: pal.badgeBg, stroke: capoCol, 'stroke-width': 1
            });
            if (isSpider) {
              svgText(capoG, cxBox + 6, syMeta + 12, capoLbl, capoCol, 9.5, 'start', 700);
              drawCapoStringDots(capoG, cxBox + cw - 37, syMeta + 8.5, bd.capoChange, pal, capoCol);
            } else {
              svgText(capoG, cxBox + cw / 2, syMeta + 12, capoLbl, capoCol, 9.5, 'middle', 700);
            }
            sectionRightX = cxBox + cw;
          }

          // Bar-start tempo change marker (placed after section & bar-start capo badges)
          if (bd.tempoMark != null) {
            const tx = (hasSectionBox || bd.capoChange) ? (sectionRightX + 8) : (barLeft + 24);
            const tLbl = `♩=${bd.tempoMark}`;
            svgText(sysG, tx, syMeta + 12, tLbl, pal.accent, 10, 'start', 700, {
              class: 'scTempoMark',
              'font-family': 'Consolas, monospace'
            });
            sectionRightX = Math.max(sectionRightX, tx + estimateTextWidth(tLbl, 10) + 4);
          }

          // Chronological layout pass for mid-bar capo badges + mid-bar tempo markers (tick > 0)
          const midMetaEvents = [];
          if (bd.midCapoChanges && bd.midCapoChanges.length) {
            for (const mc of bd.midCapoChanges) midMetaEvents.push({ kind: 'capo', tick: mc.tick, data: mc });
          }
          if (bd.midTempoChanges && bd.midTempoChanges.length) {
            for (const mt of bd.midTempoChanges) midMetaEvents.push({ kind: 'tempo', tick: mt.tick, data: mt });
          }
          midMetaEvents.sort((a, z) => (a.tick - z.tick) || (a.kind === 'capo' ? -1 : 1));
          for (const ev of midMetaEvents) {
            const targetCx = tickToCx.get(ev.tick) ?? (barLeft + padLeft + (ev.tick / Math.max(1, mb.len || 3840)) * Math.max(16, span - padLeft - 12));
            if (ev.kind === 'capo') {
              const mc = ev.data;
              const mcLbl = _formatCapoLabel(mc.capos, { compact: true, isMidChange: true, en: isEn });
              const isSpider = !_isUniformCapo(mc.capos);
              const textW = estimateTextWidth(mcLbl, 9.5);
              const dotsW = isSpider ? 40 : 0;
              const cw = Math.max(44, Math.ceil(textW) + 12 + dotsW);
              const minX = Math.max(barLeft + 18, sectionRightX + 6);
              const maxX = Math.max(minX, barRight - cw - 3);
              const cxBox = _clamp(targetCx - cw / 2, minX, maxX);
              const capoCol = isFS ? pal.ink : pal.accent;
              const capoG = svgEl(sysG, 'g', { class: 'scCapoBadge' });
              svgEl(capoG, 'rect', {
                x: cxBox.toFixed(1), y: syMeta, width: cw, height: 17, rx: 3,
                fill: pal.badgeBg, stroke: capoCol, 'stroke-width': 1
              });
              if (isSpider) {
                svgText(capoG, cxBox + 6, syMeta + 12, mcLbl, capoCol, 9.5, 'start', 700);
                drawCapoStringDots(capoG, cxBox + cw - 37, syMeta + 8.5, mc.capos, pal, capoCol);
              } else {
                svgText(capoG, cxBox + cw / 2, syMeta + 12, mcLbl, capoCol, 9.5, 'middle', 700);
              }
              sectionRightX = Math.max(sectionRightX, cxBox + cw);
            } else {
              const mt = ev.data;
              const tLbl = `♩=${mt.bpm}`;
              const tw = estimateTextWidth(tLbl, 9.6) + 4;
              const minX = Math.max(barLeft + 20, sectionRightX + 6);
              const maxX = Math.max(minX, barRight - tw - 2);
              const tx = _clamp(targetCx - tw / 2, minX, maxX);
              svgText(sysG, tx, syMeta + 12, tLbl, pal.accent, 9.6, 'start', 700, {
                class: 'scMidTempoMark',
                'font-family': 'Consolas, monospace'
              });
              sectionRightX = Math.max(sectionRightX, tx + tw);
            }
          }

          // Chord Name & Mini Chord-Box Diagram
          if (mb.name) {
            const chordTopY = (ms.hasVolta && ms.hasMetaRow) ? 45 : (ms.hasSectionOrVolta ? 26 : 6);
            const chordCx = Math.max(barLeft + 34, barLeft + Math.min(44, span * 0.28));
            drawChordDiagram(sysG, chordCx, chordTopY, mb.name, pal);
          }

          // Draw Time Signature on bar if needed
          if (showTS) {
            const tsX = barLeft + (mb.repeatStart ? 24 : 16);
            for (const tl of ms.trackLayouts) {
              if (tl.showStd) drawTimeSig(sysG, tsX, tl.staffTop, 4 * STAFF_GAP, mb.n || 4, mb.d || 4, pal);
              drawTimeSig(sysG, tsX, tl.tabTop, (tl.rows - 1) * tl.rowGap, mb.n || 4, mb.d || 4, pal);
            }
          }

          // Draw per-track staff contents + interactive hit targets
          for (let tPos = 0; tPos < ms.trackLayouts.length; tPos++) {
            const tl = ms.trackLayouts[tPos];
            const pt = bd.perTrack[tPos];
            const trackItems = pt.items.map(it => ({ ...it, cx: tickToCx.get(it.x) ?? (barLeft + padLeft) }));

            // Interactive beat hit rectangles (underneath glyphs)
            const listForBar = [];
            for (let j = 0; j < trackItems.length; j++) {
              const it = trackItems[j];
              const colLeft = j === 0 ? barLeft + 2 : (trackItems[j - 1].cx + it.cx) / 2;
              const colRight = j + 1 < trackItems.length ? (it.cx + trackItems[j + 1].cx) / 2 : barRight - 2;
              const fullTop = (tl.staffTop ?? tl.tabTop) - 10;
              const fullBottom = tl.tabBot + 10;
              const key = `${tl.tr.index}:${barIdx}:${it.x}`;

              const firstStr = it.c?.f ? it.c.f.findIndex(v => v != null) : -1;
              const meta = {
                sysIdx: ms.sysIdx,
                sysTopY: yOffset,
                svg,
                trackIdx: tl.tr.index,
                barIdx,
                x: it.x,
                cx: it.cx,
                colLeft,
                colRight,
                tabTop: tl.tabTop,
                tabBot: tl.tabBot,
                fullTop,
                fullBottom,
                rowGap: tl.rowGap,
                rows: tl.rows,
                firstPlayedString: firstStr >= 0 ? firstStr : null
              };
              beatMetaMap.set(key, meta);
              listForBar.push(meta);

              const targetRect = svgEl(sysG, 'rect', {
                x: colLeft.toFixed(1),
                y: fullTop.toFixed(1),
                width: Math.max(8, colRight - colLeft).toFixed(1),
                height: (fullBottom - fullTop).toFixed(1),
                rx: 3,
                class: 'scBeatTarget',
                'data-sc-beat': key
              });

              // Informative tooltip (first-principle physical descriptions)
              const beatUnit = 3840 / (pt.bar.d || 4);
              const beatNo = Math.floor(it.x / beatUnit) + 1;
              let tip = isEn ? `Bar ${barIdx + 1} · Beat ${beatNo}` : `第 ${barIdx + 1} 小节 · 第 ${beatNo} 拍`;
              if (it.hits?.length && (tl.isPerc || (!it.rest && !it.tie && !_hasPitch(it.c)))) {
                for (const hit of it.hits) {
                  let kind = hit[2] || 'body';
                  if (kind === 'body' && tl.tr.pmBass && hit[3] == null) kind = 'pm';
                  const lane = PERC_LANES.find(l => l.key === kind) || PERC_LANES[2];
                  tip += isEn
                    ? ` · ${lane.enDesc} (Vel ${hit[1] || 68})`
                    : ` · ${lane.desc} (力度 ${hit[1] || 68})`;
                }
              } else if (it.tie && !_hasPitch(it.c)) {
                tip += isEn ? ' · Tied Sustain (press L to remove)' : ' · 连音延音 Tie（再按 L 移除）';
              } else if (it.rest && !_hasPitch(it.c)) {
                tip += isEn ? ' · Rest (press R to remove)' : ' · 休止符（按 R 移除）';
              } else if (it.c && _hasPitch(it.c)) {
                const notesDesc = [];
                const barCapos = pt.barCapos || _effectiveCapoAt(tl.tr, barIdx);
                for (let s = 0; s < 6; s++) {
                  if (it.c.f[s] == null) continue;
                  const fx = it.c.fx?.[s];
                  const sc = barCapos[s] || 0;
                  const m = fx?.pitch ?? (tl.tr.tuning[s] + sc + it.c.f[s]);
                  let fretText;
                  if (fx?.dead) {
                    fretText = '×';
                  } else if (view.absoluteFrets && sc > 0 && fx?.touch != null) {
                    fretText = isEn ? `Board ${fx.touch + sc}` : `实际指板 ${fx.touch + sc} 品`;
                  } else if (view.absoluteFrets && sc > 0 && it.c.f[s] > 0) {
                    fretText = isEn ? `Board ${it.c.f[s] + sc}` : `实际指板 ${it.c.f[s] + sc} 品`;
                  } else if (sc > 0 && it.c.f[s] > 0) {
                    fretText = isEn ? `Fret ${it.c.f[s]} (Board ${it.c.f[s] + sc})` : `${it.c.f[s]}品(实际指板 ${it.c.f[s] + sc} 品)`;
                  } else {
                    fretText = isEn ? `Fret ${it.c.f[s]}` : `${it.c.f[s]}品`;
                  }
                  notesDesc.push(isEn
                    ? `Str ${s + 1} ${fretText}${fx?.pitch != null ? '◇' : ''} (${_pitchOctave(m)})`
                    : `${s + 1}弦${fretText}${fx?.pitch != null ? '◇' : ''}(${_pitchOctave(m)})`);
                }
                tip += ' · ' + notesDesc.join(' ');
              } else {
                tip += isEn ? ' · Click to enter note' : ' · 点击录入音符';
              }
              svgEl(targetRect, 'title', null, tip);
            }
            barBeatsMap.set(`${tl.tr.index}:${barIdx}`, listForBar);

            const barCapos = pt.barCapos || _effectiveCapoAt(tl.tr, barIdx, 0);
            const poly = tl.annotPlan?.barPolys?.get(barIdx) ?? ((!tl.isPerc && isFS) ? analyzePolyphonicBar(trackItems) : null);

            // Screen-only red highlight for missing / overfull / colliding beat segments (hidden in @media print)
            if (pt.rhythmIssue && !tl.isPerc) {
              const ri = pt.rhythmIssue;
              const barLen = Math.max(1, pt.bar?.len || mb.len || 3840);
              const issueTop = (tl.staffTop ?? tl.tabTop) - 4;
              const issueBot = tl.tabBot + 4;
              const issueH = Math.max(12, issueBot - issueTop);
              const issueG = svgEl(sysG, 'g', { class: 'scBarIssueGroup', 'pointer-events': 'none' });
              const mapTickToX = (t) => {
                if (t <= 1) return barLeft + 1.5;
                if (t >= barLen - 1) return barRight - 1.5;
                if (tickToCx.has(t)) return _clamp(tickToCx.get(t) - 6, barLeft + 1.5, barRight - 4);
                // Interpolate between neighboring tick positions when gap boundary isn't an exact column
                const contentL = barLeft + padLeft;
                const contentR = Math.max(contentL + 8, barRight - 8);
                return _clamp(contentL + (t / barLen) * (contentR - contentL), barLeft + 1.5, barRight - 4);
              };
              for (const [gStart, gEnd] of ri.gaps || []) {
                const wholeEmpty = gStart <= 1 && gEnd >= barLen - 1;
                const gx1 = wholeEmpty ? (barLeft + 1.5) : mapTickToX(gStart);
                const gx2 = wholeEmpty ? (barRight - 1.5) : (gEnd >= barLen - 1 ? barRight - 1.5 : Math.max(gx1 + 10, mapTickToX(gEnd)));
                const gw = Math.max(8, gx2 - gx1);
                svgEl(issueG, 'rect', {
                  x: gx1.toFixed(1),
                  y: issueTop.toFixed(1),
                  width: gw.toFixed(1),
                  height: issueH.toFixed(1),
                  rx: 2,
                  fill: pal.danger,
                  'fill-opacity': 0.11,
                  stroke: pal.danger,
                  'stroke-opacity': 0.48,
                  'stroke-width': 1,
                  'stroke-dasharray': '4 2.5'
                });
                svgEl(issueG, 'rect', {
                  x: gx1.toFixed(1),
                  y: issueTop.toFixed(1),
                  width: gw.toFixed(1),
                  height: 2.5,
                  fill: pal.danger,
                  'fill-opacity': 0.82
                });
              }
              for (const [cStart, cEnd] of ri.collisions || []) {
                const cx1 = mapTickToX(cStart);
                const cx2 = Math.max(cx1 + 12, mapTickToX(cEnd));
                svgEl(issueG, 'rect', {
                  x: cx1.toFixed(1),
                  y: issueTop.toFixed(1),
                  width: Math.max(10, cx2 - cx1).toFixed(1),
                  height: issueH.toFixed(1),
                  rx: 2,
                  fill: pal.danger,
                  'fill-opacity': 0.15,
                  stroke: pal.danger,
                  'stroke-opacity': 0.65,
                  'stroke-width': 1
                });
              }
              if (ri.over > 1) {
                svgEl(issueG, 'rect', {
                  x: (barRight - 14).toFixed(1),
                  y: issueTop.toFixed(1),
                  width: 12.5,
                  height: issueH.toFixed(1),
                  fill: pal.danger,
                  'fill-opacity': 0.18
                });
                svgPath(issueG, `M ${(barRight - 1).toFixed(1)} ${issueTop.toFixed(1)} V ${issueBot.toFixed(1)}`, pal.danger, 2.2);
              }
            }

            // Engrave standard staff (if enabled)
            if (tl.showStd) {
              drawStandardStaff(sysG, pt.bar, trackItems, tl.tr.tuning, barCapos, tl.staffTop, STAFF_GAP, barLeft, barRight, pal, isFS, poly, tl.tr.bars, barIdx, tl.tr, tl.trackTl);
            }

            // Engrave TAB or Percussion staff
            if (tl.isPerc) {
              drawPercussionStaff(sysG, tl.tr, pt.bar, trackItems, tl.tabTop, tl.rowGap, barLeft, barRight, pal);
            } else {
              const hasStr0Slur = !!tl.annotPlan?.barStr0Slur?.get(barIdx);
              drawTabStaff(sysG, tl.tr, barIdx, pt.bar, trackItems, tl.tr.bars, safeTm, tl.tabTop, tl.rowGap, barLeft, barRight, pal, barCapos, !!view.absoluteFrets, isFS, poly, sysCtx, !!tl.annotPlan, padLeft, hasStr0Slur, tl.trackTl);
            }

            // Collect active-track beats for velocity lane
            if (view.showVelocity && tl.tr.index === activeIdx) {
              for (const it of trackItems) {
                const hasNote = _hasPitch(it.c) || (it.hits && it.hits.length > 0);
                const vel = it.c?.v ?? it.hits?.[0]?.[1] ?? 0;
                velBeatPoints.push({ barIdx, x: it.x, cx: it.cx, v: hasNote ? _clamp(vel || 76, 1, 127) : 0, hasNote });
              }
            }
          }

          // Measure barlines spanning all visible tracks cleanly
          const blTop = firstTrackL.staffTop ?? firstTrackL.tabTop;
          const blBot = lastTrackL.tabBot;
          if (mb.repeatStart) {
            drawBarlines(sysG, barLeft, blTop, blBot, { repeatStart: true }, pal);
          } else if (bPos > 0) {
            drawBarlines(sysG, barLeft, blTop, blBot, {}, pal);
          }
          const isVeryLast = barIdx === totalBars - 1;
          drawBarlines(sysG, barRight, blTop, blBot, {
            repeatEnd: !!mb.repeatEnd,
            repeatCount: mb.repeatEnd,
            isFinal: isVeryLast && !mb.repeatEnd
          }, pal);
        }

        // Render pre-packed, zero-collision above-TAB & below-TAB system annotations cleanly above barlines
        for (const tl of ms.trackLayouts) {
          if (!tl.isPerc && tl.annotPlan) {
            renderTrackSystemAnnotations(sysG, tl.tabTop, tl.tabBot, tl.annotPlan, pal, isFS);
          }
        }

        // Optional collapsible Velocity Bar Lane directly under system
        if (view.showVelocity && ms.velTop != null) {
          const velG = svgEl(sysG, 'g', { class: 'scVelGroup' });
          svgEl(velG, 'rect', {
            x: staffStartX, y: ms.velTop, width: ms.availW, height: VEL_H,
            rx: 4, fill: pal.velBg, stroke: pal.badgeBorder, 'stroke-width': 0.8
          });
          svgText(velG, leftX + 18, ms.velTop + VEL_H / 2 + 3.5, isEn ? 'Vel' : '力度', pal.muted, 9.5, 'middle', 600);
          // 50% dashed reference line
          svgPath(velG, `M ${staffStartX} ${ms.velTop + VEL_H * 0.5} H ${staffStartX + ms.availW}`, pal.badgeBorder, 0.7, { 'stroke-dasharray': '3 3' });

          for (const vb of velBeatPoints) {
            if (!vb.hasNote) continue;
            const colG = svgEl(velG, 'g', { class: 'scVelCol' });
            const bh = Math.max(3, (vb.v / 127) * (VEL_H - 8));
            const by = ms.velTop + VEL_H - 2 - bh;
            const isCur = vb.barIdx === st.pos.i && vb.x === st.pos.x;
            svgEl(colG, 'rect', {
              x: (vb.cx - 5).toFixed(1),
              y: by.toFixed(1),
              width: 10,
              height: bh.toFixed(1),
              rx: 2,
              fill: isCur ? pal.velActive : pal.velBar,
              class: 'scVelBar'
            });
            svgText(colG, vb.cx, ms.velTop + 9, vb.v, pal.muted, 8, 'middle', 600, { class: 'scVelVal' });
            svgEl(colG, 'rect', {
              x: (vb.cx - 9).toFixed(1),
              y: ms.velTop,
              width: 18,
              height: VEL_H,
              class: 'scVelHit',
              'data-sc-vel': '1',
              'data-bar': vb.barIdx,
              'data-x': vb.x,
              'data-vtop': ms.velTop,
              'data-vh': VEL_H
            });
          }
        }

        // Foreground focus cursor rectangle
        const cursorGroup = svgEl(sysG, 'g', { class: 'scCursorGroup', display: 'none' });
        const cursorRect = svgEl(cursorGroup, 'rect', { class: 'scCursorRect', rx: 3.5 });

        systemsMeta.push({
          sysIdx: ms.sysIdx,
          svg,
          sysTopY: yOffset,
          sysBotY: yOffset + ms.totalH,
          playTop,
          playBot,
          selGroup,
          playheadGroup,
          playheadBand,
          playheadLine,
          cursorGroup,
          cursorRect
        });
      };

      // Build page cards ('page' / 'spread') or seamless flow SVG stack ('flow')
      for (const pg of pages) {
        const pageDiv = document.createElement('div');
        pageDiv.className = isPaged ? 'scorePage' : 'scFlowInner';

        const footH = isPaged ? 30 : 12;
        const svgH = Math.max(220, pg.height + footH);
        const svg = svgEl(pageDiv, 'svg', {
          class: 'scSvg',
          viewBox: `0 0 ${PAGE_W} ${svgH}`,
          role: 'region',
          'aria-label': isEn ? `Score Page ${pg.pageNo}` : `乐谱第 ${pg.pageNo} 页`
        });

        let yOff = isPaged ? 14 : 8;
        if (pg.hasHeader) {
          yOff = drawPageHeader(svg, project, tracks, activeIdx, isGrand, PAGE_W, PAD_X, pal, isFS) + 8;
        }

        for (const ms of pg.systems) {
          renderSystemIntoSvg(svg, ms, yOff);
          yOff += ms.totalH;
        }

        // Page number footer in Page / Spread View
        if (isPaged) {
          const fy = svgH - 12;
          svgText(svg, PAD_X, fy, isEn ? 'Genmu · Acoustic Steel-String Fingerstyle' : '弦木 · 钢弦指弹', pal.muted, 9.5, 'start', 500);
          svgText(svg, PAGE_W - PAD_X, fy, isEn ? `Page ${pg.pageNo} / ${pages.length}` : `第 ${pg.pageNo} / ${pages.length} 页`, pal.muted, 9.5, 'end', 600, {
            'font-family': 'Consolas, monospace'
          });
        }

        rootWrap.appendChild(pageDiv);
      }

      viewportEl.replaceChildren(rootWrap);

      // Position focus cursor, range selection & playhead immediately
      updateCursor(st.pos, st.selection);
      if (st.running && st.playPos) {
        followPlayback(st.playPos.i, st.playPos.x, false);
      }
    }

    // ----------------------------------------------------------------------
    // Public API
    // ----------------------------------------------------------------------
    function init(el, cbs = {}) {
      if (resizeObs) {
        resizeObs.disconnect();
        resizeObs = null;
      }
      containerEl = el;
      callbacks = cbs || {};
      loadPrefs();
      applyThemeToDOM();

      if (containerEl) {
        // Use containerEl directly if it already has .scoreViewport, else mount one
        if (containerEl.classList.contains('scoreViewport')) {
          viewportEl = containerEl;
        } else {
          viewportEl = containerEl.querySelector(':scope > .scoreViewport');
          if (!viewportEl) {
            viewportEl = document.createElement('div');
            viewportEl.className = 'scoreViewport';
            viewportEl.tabIndex = 0;
            viewportEl.setAttribute('aria-label', _isEn() ? 'Interactive Vector Score' : '交互式矢量乐谱');
            containerEl.appendChild(viewportEl);
          }
        }
        bindEvents();

        if (typeof ResizeObserver === 'function') {
          resizeObs = new ResizeObserver(() => {
            if (!viewportEl || !lastProject) return;
            const w = viewportEl.clientWidth;
            // Re-render only when crossing desktop/mobile responsive threshold cleanly
            if (w > 40 && ((w < 620) !== (lastViewportW < 620))) {
              render(lastProject, lastTm, lastState);
            }
          });
          resizeObs.observe(viewportEl);
        }
      }
      return api;
    }

    function setTheme(opts = {}) {
      let changed = false;
      if (opts.ui && VALID_UI.has(opts.ui) && opts.ui !== theme.ui) {
        theme.ui = opts.ui;
        changed = true;
      }
      if (opts.paper && VALID_PAPER.has(opts.paper) && opts.paper !== theme.paper) {
        theme.paper = opts.paper;
        changed = true;
      }
      applyThemeToDOM();
      savePrefs();
      if (changed && typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('genmu:themechange', { detail: { ...theme } }));
      }
      if (lastProject && viewportEl) {
        render(lastProject, lastTm, lastState);
      }
      return { ...theme };
    }

    function getTheme() {
      return { ...theme };
    }

    function setView(opts = {}) {
      let changed = false;
      if (opts.layout && VALID_LAYOUT.has(opts.layout) && opts.layout !== view.layout) {
        view.layout = opts.layout;
        changed = true;
      }
      if (typeof opts.showStaff === 'boolean' && opts.showStaff !== view.showStaff) {
        view.showStaff = opts.showStaff;
        changed = true;
      }
      if (typeof opts.grandScore === 'boolean' && opts.grandScore !== view.grandScore) {
        view.grandScore = opts.grandScore;
        changed = true;
      }
      if (typeof opts.zoom === 'number' && Number.isFinite(opts.zoom)) {
        const z = _clamp(opts.zoom, 0.6, 1.8);
        if (Math.abs(z - view.zoom) > 0.001) {
          view.zoom = z;
          changed = true;
        }
      }
      if (typeof opts.showVelocity === 'boolean' && opts.showVelocity !== view.showVelocity) {
        view.showVelocity = opts.showVelocity;
        changed = true;
      }
      if (typeof opts.absoluteFrets === 'boolean' && opts.absoluteFrets !== view.absoluteFrets) {
        view.absoluteFrets = opts.absoluteFrets;
        changed = true;
      }
      if (opts.notationStyle && VALID_NOTATION_STYLE.has(opts.notationStyle) && opts.notationStyle !== view.notationStyle) {
        view.notationStyle = opts.notationStyle;
        changed = true;
      }
      savePrefs();
      if (changed && typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('genmu:viewchange', { detail: { ...view } }));
      }
      if (lastProject && viewportEl) {
        render(lastProject, lastTm, lastState);
      }
      return { ...view };
    }

    function getView() {
      return { ...view };
    }

    let _printRestoreLayout = null;
    function enterPrintMode() {
      if (_printRestoreLayout != null) return;
      if (view.layout !== 'page') {
        _printRestoreLayout = view.layout;
        view.layout = 'page';
        if (lastProject && viewportEl) render(lastProject, lastTm, lastState);
      }
    }
    function exitPrintMode() {
      if (_printRestoreLayout == null) return;
      view.layout = _printRestoreLayout;
      _printRestoreLayout = null;
      if (lastProject && viewportEl) render(lastProject, lastTm, lastState);
    }

    function print() {
      enterPrintMode();
      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print();
      }
    }

    function getLayoutInfo() {
      return { ...lastLayoutInfo };
    }

    function renderPreviewSVG(rawProject, opts = {}) {
      if (typeof document === 'undefined' || !rawProject || typeof rawProject !== 'object') return '';
      try {
        const reqBars = Math.max(1, Math.min(Number(opts.maxBars) || 2, 8));
        if (Array.isArray(rawProject.tracks) && rawProject.tracks.length > 32) return '';
        const slim = {
          ...rawProject,
          bars: Array.isArray(rawProject.bars) ? rawProject.bars.slice(0, reqBars + 1) : rawProject.bars,
          tracks: Array.isArray(rawProject.tracks)
            ? rawProject.tracks.map(t => (t && typeof t === 'object'
              ? { ...t, bars: Array.isArray(t.bars) ? t.bars.slice(0, reqBars + 1) : t.bars }
              : t))
            : rawProject.tracks
        };
        const cloned = JSON.parse(JSON.stringify(slim));
        const project = typeof validate === 'function' ? validate(cloned) : cloned;
        const { tracks, activeIdx } = getProjectTracks(project);
        if (!tracks.length) return '';
        const tr = tracks.find(t => t.kind !== 'percussion' && Array.isArray(t.bars) && t.bars.length) || tracks[activeIdx] || tracks[0];
        if (!tr || !Array.isArray(tr.bars) || !tr.bars.length) return '';
        const maxBars = Math.max(1, Math.min(reqBars, tr.bars.length));
        for (let i = 0; i < maxBars; i++) {
          const b = tr.bars[i];
          if (!b || !Number.isFinite(b.len) || b.len < 1 || b.len > 245760 ||
              !Number.isFinite(b.n) || b.n < 1 || b.n > 64 ||
              !Number.isFinite(b.d) || b.d < 1 || b.d > 128) return '';
        }
        const isPerc = tr.kind === 'percussion';
        const isFS = view.notationStyle === 'fingerstyle';
        const W = 540, H = 126;
        const leftX = 8, clefW = 30, staffStartX = leftX + clefW, rightPad = 8;
        const availW = W - staffStartX - rightPad;
        const rowGap = isPerc ? 14 : 11;
        const rows = isPerc ? 4 : 6;
        const tabTop = 18;
        const tabBot = tabTop + (rows - 1) * rowGap;
        const pal = {
          ink: 'var(--ui-text, #eef1f4)',
          muted: 'var(--ui-text-secondary, #98a3ad)',
          staff: 'var(--ui-border-strong, #46505d)',
          staffLight: 'var(--ui-border, #2b313a)',
          barline: 'var(--ui-text-secondary, #98a3ad)',
          accent: 'var(--ui-accent, #f5a642)',
          teal: 'var(--ui-signal, #4fd1a5)',
          blue: 'var(--ui-accent, #f5a642)',
          danger: 'var(--ui-danger, #f87171)',
          halo: 'var(--ui-panel-alt, #171a1f)',
          badgeBg: 'var(--ui-elevated, #242930)',
          badgeBorder: 'var(--ui-border, #2b313a)',
          velBg: 'var(--ui-elevated, #242930)',
          velBar: 'var(--ui-text-secondary, #98a3ad)',
          velActive: 'var(--ui-accent, #f5a642)'
        };
        const safeTm = _fallbackTiming(project, tr.bars);
        const trackTl = !isPerc && typeof buildTuningTimeline === 'function' ? buildTuningTimeline(tr) : null;
        const noPos = { i: -1, x: -1, s: -1 };
        const barDatas = [];
        for (let i = 0; i < maxBars; i++) {
          barDatas.push(computeBarLayoutData([tr], i, 480, tr.index, noPos, isFS, false));
        }
        const totalDemand = barDatas.reduce((s, d) => s + Math.max(1, d.demand || 1), 0);
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('xmlns', SVG_NS);
        svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        svg.setAttribute('class', 'hmMiniScoreSvg');
        svg.setAttribute('aria-hidden', 'true');
        const g = svgEl(svg, 'g', { class: 'scMiniSys' });

        // Clef lines + T A B / percussion clef
        for (let r = 0; r < rows; r++) {
          const ry = tabTop + r * rowGap;
          svgPath(g, `M ${leftX} ${ry} H ${staffStartX}`, pal.staff, 0.9);
        }
        svgPath(g, `M ${leftX} ${tabTop} V ${tabBot}`, pal.barline, 1.3);
        if (isPerc) {
          svgEl(g, 'rect', { x: leftX + 7, y: tabTop + 4, width: 2.4, height: tabBot - tabTop - 8, fill: pal.barline });
          svgEl(g, 'rect', { x: leftX + 12, y: tabTop + 4, width: 2.4, height: tabBot - tabTop - 8, fill: pal.barline });
        } else {
          const tabMid = (tabTop + tabBot) / 2;
          svgText(g, leftX + 15, tabMid - 13, 'T', pal.barline, 11, 'middle', 800, { 'font-family': 'Georgia, serif' });
          svgText(g, leftX + 15, tabMid + 4, 'A', pal.barline, 11, 'middle', 800, { 'font-family': 'Georgia, serif' });
          svgText(g, leftX + 15, tabMid + 21, 'B', pal.barline, 11, 'middle', 800, { 'font-family': 'Georgia, serif' });
        }

        let curX = staffStartX;
        const barGeoms = [];
        const sysBarSet = new Set();
        const sysBeatCx = new Map();
        for (let i = 0; i < maxBars; i++) {
          const bd = barDatas[i];
          const mb = bd.masterBar;
          const prevMb = i > 0 ? barDatas[i - 1].masterBar : null;
          const showTS = i === 0 || (prevMb && (mb.n !== prevMb.n || mb.d !== prevMb.d));
          const span = maxBars === 1 ? availW : (availW * Math.max(1, bd.demand || 1) / totalDemand);
          const barLeft = curX;
          const barRight = i === maxBars - 1 ? (staffStartX + availW) : (curX + span);
          curX = barRight;
          const padLeft = (showTS ? 26 : 12) + (mb.repeatStart ? 10 : 0);
          const padRight = 12 + (mb.repeatEnd ? 8 : 0);
          const usable = Math.max(20, (barRight - barLeft) - padLeft - padRight);
          const tickToCx = new Map();
          const ticks = bd.ticks || [];
          const weights = bd.weights || [];
          const sumW = weights.reduce((a, b) => a + b, 0) || 1;
          let accW = 0;
          for (let ti = 0; ti < ticks.length; ti++) {
            const frac = ticks.length <= 1 ? 0.14 : (accW / sumW);
            const cx = barLeft + padLeft + frac * usable;
            tickToCx.set(ticks[ti], cx);
            sysBeatCx.set(`${i}:${ticks[ti]}`, cx);
            accW += weights[ti] || 1;
          }
          sysBarSet.add(i);
          barGeoms.push({ bd, barIdx: i, mb, showTS, barLeft, barRight, padLeft, tickToCx });
        }

        const sysCtx = {
          barSet: sysBarSet,
          beatCx: sysBeatCx,
          barGeoms,
          barMap: new Map(barGeoms.map(bg => [bg.barIdx, bg]))
        };

        for (let i = 0; i < barGeoms.length; i++) {
          const { bd, barIdx, mb, showTS, barLeft, barRight, padLeft, tickToCx } = barGeoms[i];
          const pt = bd.perTrack[0];
          const trackItems = pt.items.map(it => ({ ...it, cx: tickToCx.get(it.x) ?? (barLeft + padLeft) }));
          if (showTS) {
            drawTimeSig(g, barLeft + (mb.repeatStart ? 20 : 12), tabTop, (rows - 1) * rowGap, mb.n || 4, mb.d || 4, pal);
          }
          if (isPerc) {
            drawPercussionStaff(g, tr, pt.bar, trackItems, tabTop, rowGap, barLeft, barRight, pal);
          } else {
            const barCapos = _effectiveCapoAt(tr, barIdx, 0);
            const poly = isFS ? analyzePolyphonicBar(trackItems) : null;
            drawTabStaff(g, tr, barIdx, pt.bar, trackItems, tr.bars, safeTm, tabTop, rowGap, barLeft, barRight, pal, barCapos, false, isFS, poly, sysCtx, false, padLeft, false, trackTl);
          }
          if (mb.repeatStart) drawBarlines(g, barLeft, tabTop, tabBot, { repeatStart: true }, pal);
          else if (i > 0) drawBarlines(g, barLeft, tabTop, tabBot, {}, pal);
          drawBarlines(g, barRight, tabTop, tabBot, {
            repeatEnd: !!mb.repeatEnd,
            repeatCount: mb.repeatEnd,
            isFinal: (barIdx === tr.bars.length - 1) && !mb.repeatEnd
          }, pal);
        }
        return svg.outerHTML;
      } catch (_) {
        return '';
      }
    }

    function destroy() {
      if (resizeObs) {
        resizeObs.disconnect();
        resizeObs = null;
      }
      if (listenerAbort) {
        listenerAbort.abort();
        listenerAbort = null;
      }
      beatMetaMap.clear();
      barBeatsMap.clear();
      systemsMeta = [];
    }

    // Apply default attributes immediately on script load so FOUC never occurs
    loadPrefs();
    applyThemeToDOM();

    const api = {
      init,
      setTheme,
      getTheme,
      setView,
      getView,
      render,
      renderPreviewSVG,
      updateCursor,
      followPlayback,
      clearPlayhead,
      getFollowState,
      setFollowMode,
      recenter,
      scrollToBeat,
      print,
      getLayoutInfo,
      destroy
    };

    return api;
  })();

  if (typeof window !== 'undefined') {
    window.ScoreCanvas = ScoreCanvas;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ScoreCanvas;
  }
})();
