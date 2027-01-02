/* Genmu Score Engraver — Layout, Constants, Bridges, SVG Primitives & Page Header */
;(function (global) {
  'use strict';
  const E = (global.__genmuEngraver = global.__genmuEngraver || {});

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
        E.drawCapoStringDots(g, bx + bw - 38, metaY - 3.5, initCapos, pal, isFS ? pal.ink : pal.accent);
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


  Object.assign(E, {
    SVG_NS, THEME_STORAGE_KEY, VIEW_STORAGE_KEY, DEFAULT_THEME, DEFAULT_VIEW,
    VALID_UI, VALID_PAPER, VALID_LAYOUT, VALID_NOTATION_STYLE,
    NOTE_NAMES, NOTE_VALUES, DIATONIC_MAP, KNOWN_TUNINGS, PERC_LANES,
    _clamp, _std, _pitch, _pitchOctave, _shapes, _hasPitch, _pitchedMute,
    _hasMute, _isDeadStroke, _boardStroke, _octaveHarmonic, _isStringRightTap,
    _columnRightTapStrings, _isWholeColumnRightTap, _isStringTapH,
    _effectiveTuningAt, _formatTuningChangeLabel, _isEn, _normCapos,
    _baseCaposOf, _effectiveCapoAt, _isUniformCapo, _caposEqual, _formatCapoLabel,
    estimateTextWidth, _inferredValue, _cleanUserBeatText, _inferFallbackBeat,
    _inspectRhythm, _scoreBeats, _linkType, isValidLegatoSlur,
    create2DPacker, noteDurationMeta, analyzePolyphonicBar,
    _fallbackTiming, trackStringNote, trackNearby, getProjectTracks,
    formatTuning, normSelection, isInSelection,
    svgEl, svgPath, svgText, readPaperPalette,
    buildTrackBarItems, computeBarLayoutData, _findPrevSoundingForTie,
    drawPageHeader,
  });
})(typeof window !== 'undefined' ? window : globalThis);
