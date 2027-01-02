// Shared constants, validation, sanitization, link, and bar-resolution helpers
// for transactional Genmu score patching (pure zero-DOM ESM).
import { resolveBarAnchor } from '../../edit/anchors.js';

const NH_OFFSETS = Object.freeze({
  3: 31,
  4: 28,
  5: 24,
  7: 19,
  9: 28,
  12: 12,
  16: 28,
  19: 19,
});
const PRIMARY_NH_FRETS = new Set([5, 7, 12, 19]);

const VALID_MODES = new Set(['pick', 'down', 'up', 'mute']);
const VALID_HIT_KINDS = new Set(['pm', 'body', 'tap', 'slap', 'none']);
const VALID_HIT_TONE_KEYS = new Set(['transient', 'low', 'resonance', 'decay']);
const VALID_PLUCK_ZONES = new Set(['tasto', 'bridge', 'capo', 'nut']);
const VALID_BAR_SFX_KINDS = new Set(['golpe', 'brush', 'scrape', 'choke']);
const VALID_READ_LAYERS = new Set(['all', 'score', 'performance']);
const PERFORMANCE_FX_KEYS = Object.freeze([
  'nail', 'pluckPos', 'releaseMs', 'force', 'travelMs', 'entryMs', 'motion', 'buzzMode', 'strict',
]);
const PERFORMANCE_SURFACE_KEYS = Object.freeze([
  'nail', 'pluckPos', 'releaseMs', 'hold', 'strict', 'force', 'accent', 'travelMs', 'entryMs', 'motion', 'buzzMode',
]);
const VALID_TECHNIQUES = new Set([
  'hp', 'hammer', 'pull', 'slide', 'shift', 'slideIn', 'slideOut',
  'vibrato', 'wideVib', 'neckVib', 'bend', 'grace', 'rht', 'lht',
  'staccato', 'accent', 'heavyAccent', 'ghost',
  'dead', 'palmMute', 'buzz', 'nh', 'ah', 'th', 'letRing',
  'ras', 'down', 'up', 'arpeggioDown', 'arpeggioUp', 'tambora', 'tremolo',
  'am', 'amDown', 'amUp', 'ta', 'boardSlap', 'lightMute', 'catchBrush', 'clearTop',
  'golpe', 'bodyBrush', 'scrape', 'choke', 'snap', 'nailClick', 'zone', 'autoPerc', 'rhFinger',
]);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_FX_KEYS = new Set([
  'accent', 'ai', 'beforeTH', 'bend', 'buzzMode', 'capoShift', 'dead',
  'entry', 'entryMs', 'exit', 'finger', 'force', 'glideIn', 'grace',
  'harmonicType', 'hold', 'legato', 'len', 'link', 'motion',
  'mute', 'nail', 'nailClick', 'naturalLength', 'neckVib', 'pitch', 'pluckPos', 'releaseMs', 'rhFinger', 'rightTap', 'short',
  'slide', 'slideLegato', 'snap', 'strict', 'tapH', 'thumbAdded', 'touch',
  'travelMs', 'tremolo', 'verifyNode', 'vib', 'wasNatural', 'wideVib', 'writtenRing', 'zone',
]);

function parseHarmonicNodeOffset(val, core) {
  const table = core?.HARMONIC_NODE_SEMITONES || { 12: 12, 7: 19, 19: 19, 5: 24, 24: 24, 4: 28, 9: 28, 16: 28, 3: 31 };
  if (val === undefined || val === true) return 12;
  if (typeof val === 'number' && Number.isInteger(val) && table[val] != null) return val;
  if (typeof val === 'string') {
    const m = val.trim().match(/^\+?(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (table[n] != null) return n;
    }
  }
  return null;
}

function parseNoteNameToMidi(val) {
  if (typeof val === 'number' && Number.isInteger(val)) return val;
  if (typeof val !== 'string') return null;
  const m = val.trim().match(/^([A-Ga-g])([#♯b♭]?)(-?\d)$/);
  if (!m) return null;
  const baseMap = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const base = baseMap[m[1].toUpperCase()];
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : (m[2] === 'b' || m[2] === '♭' ? -1 : 0);
  const oct = Number(m[3]);
  return (oct + 1) * 12 + base + acc;
}

function stripForbiddenKeys(value, depth = 0) {
  if (depth > 8 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(item => stripForbiddenKeys(item, depth + 1));
  }
  const clean = {};
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    clean[key] = stripForbiddenKeys(value[key], depth + 1);
  }
  return clean;
}

function sanitizeFxObject(rawFx) {
  if (!rawFx || typeof rawFx !== 'object' || Array.isArray(rawFx)) return {};
  const clean = {};
  for (const key of Object.keys(rawFx)) {
    if (FORBIDDEN_KEYS.has(key) || !ALLOWED_FX_KEYS.has(key)) continue;
    clean[key] = stripForbiddenKeys(rawFx[key], 1);
  }
  return clean;
}

function parseHitToneInput(src, core) {
  if (!src || typeof src !== 'object' || Array.isArray(src)) return { tone: null };
  const merged = {};
  if (src.tone !== undefined && src.tone !== null) {
    if (typeof src.tone !== 'object' || Array.isArray(src.tone)) {
      return { error: 'Invalid hit tone: expected a plain object with transient/low/resonance/decay (0..100).' };
    }
    for (const k of Object.getOwnPropertyNames(src.tone)) {
      if (FORBIDDEN_KEYS.has(k) || !VALID_HIT_TONE_KEYS.has(k)) {
        return { error: `Invalid hit tone key: "${k}". Allowed keys: transient, low, resonance, decay.` };
      }
      const val = src.tone[k];
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > 100) {
        return { error: `Invalid hit tone.${k}: ${JSON.stringify(val)}. Expected number in 0..100.` };
      }
      merged[k] = val;
    }
  }
  for (const k of VALID_HIT_TONE_KEYS) {
    if (src[k] !== undefined && src[k] !== null) {
      const val = src[k];
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > 100) {
        return { error: `Invalid hit ${k}: ${JSON.stringify(val)}. Expected number in 0..100.` };
      }
      merged[k] = val;
    }
  }
  const normalized = typeof core?.normalizeHitTone === 'function' ? core.normalizeHitTone(merged) : null;
  return { tone: normalized ? { ...normalized } : null };
}

function validateAutoPercInput(val) {
  if (val === undefined || val === null) return { ok: true, clear: true };
  if (typeof val === 'boolean') return { ok: true, clear: val === true, value: val };
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0 && val <= 100) {
    return { ok: true, clear: val === 100, value: val };
  }
  return { ok: false, error: `Invalid autoPerc: ${JSON.stringify(val)}. Expected boolean or number in 0..100.` };
}

function parseRhFingerInput(val, core) {
  if (val === null || val === '') return { ok: true, clear: true, value: null };
  const norm = typeof core?.normalizeRhFinger === 'function' ? core.normalizeRhFinger(val) : null;
  if (norm != null) return { ok: true, clear: false, value: norm };
  return {
    ok: false,
    error: `Invalid rhFinger: ${JSON.stringify(val)}. Expected integer 0..4 or "p"|"i"|"m"|"a"|"c" (or null/"" to clear).`,
  };
}

function validateRawP2Fx(rawFx) {
  if (!rawFx || typeof rawFx !== 'object') return null;
  if (rawFx.snap != null && typeof rawFx.snap !== 'boolean') {
    return `Invalid fx.snap: ${JSON.stringify(rawFx.snap)}. Expected boolean.`;
  }
  if (rawFx.nailClick != null && typeof rawFx.nailClick !== 'boolean') {
    return `Invalid fx.nailClick: ${JSON.stringify(rawFx.nailClick)}. Expected boolean.`;
  }
  if (rawFx.pluckPos != null && (typeof rawFx.pluckPos !== 'number' || !Number.isFinite(rawFx.pluckPos) || rawFx.pluckPos < 0 || rawFx.pluckPos > 100)) {
    return `Invalid fx.pluckPos: ${JSON.stringify(rawFx.pluckPos)}. Expected number in 0..100.`;
  }
  if (rawFx.releaseMs != null && (typeof rawFx.releaseMs !== 'number' || !Number.isFinite(rawFx.releaseMs) || rawFx.releaseMs < 8 || rawFx.releaseMs > 350)) {
    return `Invalid fx.releaseMs: ${JSON.stringify(rawFx.releaseMs)}. Expected number in 8..350.`;
  }
  if (rawFx.zone != null && rawFx.zone !== '' && rawFx.zone !== 'normal' && !VALID_PLUCK_ZONES.has(rawFx.zone)) {
    return `Invalid fx.zone: ${JSON.stringify(rawFx.zone)}. Expected "tasto", "bridge", "capo", or "nut".`;
  }
  if (rawFx.dead === true && (rawFx.snap === true || rawFx.nailClick === true || (rawFx.zone != null && rawFx.zone !== '' && rawFx.zone !== 'normal'))) {
    return 'Contradictory fx: dead note cannot be combined with snap, nailClick, or zone.';
  }
  if (rawFx.snap === true && (rawFx.tremolo != null || rawFx.harmonicType != null || rawFx.tapH === true || rawFx.zone === 'capo' || rawFx.zone === 'nut')) {
    return 'Contradictory fx: snap cannot be combined with harmonic, tremolo, or short-string chime zone.';
  }
  if ((rawFx.zone === 'capo' || rawFx.zone === 'nut') &&
    (rawFx.mute === true || rawFx.tremolo != null || rawFx.harmonicType != null || rawFx.tapH === true || rawFx.bend != null ||
     rawFx.link != null || rawFx.slide != null || rawFx.glideIn === true || rawFx.entry != null)) {
    return `Contradictory fx: zone="${rawFx.zone}" cannot be combined with mute, bend, tremolo, harmonic, or legato/slide link.`;
  }
  return null;
}

function parseAcousticsInput(raw, core) {
  if (raw === null) return { ok: true, acoustics: null };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid acoustics: expected a plain object or null.' };
  }
  const validPresets = new Set(core?.VALID_BODY_PRESETS || ['neutral', 'om-fingerstyle', 'dreadnought', 'parlor', 'warm-studio']);
  const validKeys = new Set(core?.ACOUSTICS_KEYS || ['bodyWarmth', 'topBrightness', 'airResonance', 'stringCoupling']);
  for (const k of Object.getOwnPropertyNames(raw)) {
    if (FORBIDDEN_KEYS.has(k) || (k !== 'bodyPreset' && !validKeys.has(k))) {
      return { ok: false, error: `Invalid acoustics key: "${k}". Allowed keys: bodyPreset, bodyWarmth, topBrightness, airResonance, stringCoupling.` };
    }
    const v = raw[k];
    if (k === 'bodyPreset') {
      if (v != null && (typeof v !== 'string' || !validPresets.has(v))) {
        return { ok: false, error: `Invalid acoustics.bodyPreset: ${JSON.stringify(v)}. Expected one of: ${[...validPresets].join(', ')}.` };
      }
    } else if (v != null && (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100)) {
      return { ok: false, error: `Invalid acoustics.${k}: ${JSON.stringify(v)}. Expected number in 0..100.` };
    }
  }
  const norm = typeof core?.normalizeAcoustics === 'function' ? core.normalizeAcoustics(raw) : null;
  return { ok: true, acoustics: norm ? { ...norm } : null };
}

function buildTrackPlaybackView(project, tr, core) {
  const isPerc = tr.kind === 'percussion';
  const baseCapos = core.baseCaposOf(tr);
  const uniform = core.isUniformCapo(baseCapos);
  const normAc = typeof core.normalizeAcoustics === 'function' ? core.normalizeAcoustics(tr.acoustics) : null;
  const tv = {
    ...core.clone(project),
    tracks: undefined,
    bars: core.clone(tr.bars || []),
    tuning: Array.isArray(tr.tuning) && tr.tuning.length === 6 ? [...tr.tuning] : [...core.std],
    capo: uniform ? baseCapos[0] : 0,
    firstString: tr.firstString ?? project.firstString ?? 'wood228',
    withBody: isPerc ? true : !!tr.withBody,
    pmBass: !!tr.pmBass,
    hitVolume: tr.hitVolume ?? 74,
    resonate: isPerc ? false : project.resonate,
  };
  if (!uniform) tv.capos = [...baseCapos];
  else delete tv.capos;
  if (normAc) tv.acoustics = { ...normAc };
  else delete tv.acoustics;
  if (Array.isArray(tr.tuningCarry) && tr.tuningCarry.length) {
    tv.tuningCarry = tr.tuningCarry.map(e => [...e]);
  } else {
    delete tv.tuningCarry;
  }
  return tv;
}

function roundSec4(val) {
  return Math.round(Number(val) * 10000) / 10000;
}

function computeTrackSustainMap(project, tr, core) {
  if (!tr || tr.kind === 'percussion' || !Array.isArray(tr.bars) || !tr.bars.length) return null;
  const tv = buildTrackPlaybackView(project, tr, core);
  const tm = core.timing(tv);
  const events = core.performanceNotes(tv, tm, 0);
  const byStrBeat = Array.from({ length: 6 }, () => new Map());
  for (const e of events) {
    if (!(e.s >= 0 && e.s < 6)) continue;
    if (e.fx?.graceNote) continue;
    if (e.fx?.tremoloStroke > 0) continue;
    const key = Math.round(e.beat * 10000);
    if (!byStrBeat[e.s].has(key)) {
      byStrBeat[e.s].set(key, e);
    }
  }
  return {
    tm,
    lookup(barIdx, tick, s) {
      const barStart = tm.bars[barIdx]?.tick ?? 0;
      const beatSec = tm.at(barStart + tick);
      const key = Math.round(beatSec * 10000);
      const ev = byStrBeat[s].get(key) || byStrBeat[s].get(key - 1) || byStrBeat[s].get(key + 1);
      if (!ev) return null;
      const onsetSec = roundSec4(ev.at);
      const notatedEndSec = roundSec4(ev.notatedEnd);
      const actualEndSec = roundSec4(ev.end);
      const sustainSec = roundSec4(Math.max(0, ev.end - ev.at));
      const dampReason = ev.damp || (ev.end >= tm.time - 0.05 ? 'songEnd' : 'natural');
      return { onsetSec, notatedEndSec, actualEndSec, sustainSec, dampReason };
    },
  };
}

function roundBeat(tick) {
  return Math.round((tick / 960 + 1) * 10000) / 10000;
}

function getEffectiveTracks(project, core) {
  if (Array.isArray(project.tracks) && project.tracks.length) {
    const activeIdx = Number.isInteger(project.activeTrack)
      ? core.clamp(project.activeTrack, 0, project.tracks.length - 1)
      : 0;
    return { tracks: project.tracks, activeTrack: activeIdx };
  }
  const fallback = {
    id: 'tr_1',
    name: '原声吉他',
    kind: 'guitar',
    tuning: Array.isArray(project.tuning) ? project.tuning : [...core.std],
    capo: project.capo ?? 0,
    ...(Array.isArray(project.capos) ? { capos: project.capos } : {}),
    volume: 85,
    pan: 0,
    mute: false,
    solo: false,
    bars: Array.isArray(project.bars) ? project.bars : [],
  };
  return { tracks: [fallback], activeTrack: 0 };
}

function computeBarTempos(project, bars) {
  let cur = Number.isFinite(project.bpm) ? project.bpm : (project.base || 100);
  const out = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const atZero = (b.tempo || []).find(([x]) => x === 0);
    if (atZero) cur = atZero[1];
    out.push(cur);
    for (const [x, v] of b.tempo || []) {
      if (x > 0) cur = v;
    }
  }
  return out;
}

function collectBarTechniques(b, core) {
  const tags = new Set();
  for (const h of b.hits || []) {
    const kind = h[2] || 'body';
    tags.add(kind);
  }
  for (const se of b.sfx || []) {
    const k = se?.[1];
    if (k === 'golpe') tags.add('golpe');
    else if (k === 'brush') tags.add('bodyBrush');
    else if (k === 'scrape') tags.add('scrape');
    else if (k === 'choke') tags.add('choke');
  }
  for (const c of Object.values(b.cols || {})) {
    if (!c) continue;
    const colPitchedCount = Array.isArray(c.f) ? c.f.filter((v, j) => v != null && !c.fx?.[j]?.dead).length : 0;
    if (c.am) tags.add(c.mode === 'down' ? 'amDown' : c.mode === 'up' ? 'amUp' : 'am');
    else if (colPitchedCount >= 2 && c.arpeggio === 'down') tags.add('arpeggioDown');
    else if (colPitchedCount >= 2 && c.arpeggio === 'up') tags.add('arpeggioUp');
    else if (!c.arpeggio && c.mode === 'down') tags.add('down');
    else if (!c.arpeggio && c.mode === 'up') tags.add('up');
    else if (c.mode === 'mute') tags.add('palmMute');
    if (c.roll) tags.add('ras');
    if (c.tambora) tags.add('tambora');
    if (c.thumb) tags.add('ta');
    if (core.hasAnyRightTap(c)) tags.add('rht');
    if (c.neckVib) tags.add('neckVib');
    if (c.catchBrush) tags.add('catchBrush');
    if (c.clearTop) tags.add('clearTop');
    if (core.boardStroke(c)) tags.add('boardSlap');
    if (c.returnStyle === 'light' && core.isDeadStroke(c)) tags.add('lightMute');
    if (core.hasAnyTapH(c)) tags.add('th');

    for (let s = 0; s < 6; s++) {
      if (c.f?.[s] == null) continue;
      const fx = c.fx?.[s];
      if (!fx) continue;
      if (fx.link === 'hammer') tags.add('hammer');
      if (fx.link === 'pull') tags.add('pull');
      if (fx.link === 'tap') tags.add('lht');
      if (fx.rightTap) tags.add('rht');
      if (fx.slide) {
        if (fx.exit) tags.add('slideOut');
        else tags.add(fx.slideLegato ? 'slide' : 'shift');
      }
      if (fx.entry) tags.add('slideIn');
      if (fx.wideVib) tags.add('wideVib');
      if (fx.neckVib) tags.add('neckVib');
      if (fx.vib || fx.neckVib || fx.wideVib) tags.add('vibrato');
      if (Array.isArray(fx.bend) && fx.bend.length >= 2) tags.add('bend');
      if (fx.grace && Number.isInteger(fx.grace.fret)) tags.add('grace');
      if (fx.short) tags.add('staccato');
      if (fx.accent >= 20) tags.add('heavyAccent');
      else if (fx.accent > 5) tags.add('accent');
      else if (fx.accent < -5) tags.add('ghost');
      if (fx.dead) tags.add('dead');
      if (fx.mute) tags.add('palmMute');
      if (fx.buzzMode && fx.buzzMode !== 'off') tags.add('buzz');
      if (fx.tremolo >= 1) tags.add('tremolo');
      if (fx.snap) tags.add('snap');
      if (fx.nailClick) tags.add('nailClick');
      if (fx.zone) tags.add('zone');
      if (fx.tapH) tags.add('th');
      else if (fx.harmonicType === 2) tags.add('ah');
      else if (fx.pitch != null || fx.harmonicType === 1) tags.add('nh');
      if (fx.writtenRing || fx.naturalLength || fx.hold === 'hold') tags.add('letRing');
    }
  }
  return [...tags].sort();
}

function computeMeterIssues(bars, core) {
  const issues = [];
  for (let i = 0; i < bars.length; i++) {
    const summary = core.barSummary(bars[i]);
    if (!summary.empty && !summary.ok) {
      issues.push({
        bar: i + 1,
        deltaTicks: summary.deltaTicks,
        status: summary.status,
      });
    }
  }
  return issues;
}


function compactFx(rawFx) {
  if (!rawFx || typeof rawFx !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(rawFx)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'accent' && v === 0) continue;
    out[k] = typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
  }
  return out;
}


// ---- Transactional Patch Helpers ----

function barStartTick(bars, barIdx) {
  let t = 0;
  for (let i = 0; i < barIdx && i < bars.length; i++) t += bars[i].len;
  return t;
}

function getNoteNode(bars, barIdx, tick, s) {
  const b = bars[barIdx];
  const c = b?.cols?.[tick];
  if (!c || c.f[s] == null) return null;
  return { i: barIdx, x: +tick, s, c, f: c.f[s], fx: c.fx?.[s] || {}, t: barStartTick(bars, barIdx) + (+tick) };
}

function findNearbyNote(bars, node, dir) {
  if (!node) return null;
  for (let i = node.i; i >= 0 && i < bars.length; i += dir) {
    const ticks = Object.keys(bars[i].cols || {}).map(Number).sort((a, z) => a - z);
    if (dir < 0) ticks.reverse();
    for (const x of ticks) {
      if (i === node.i && dir * (x - node.x) <= 0) continue;
      const q = getNoteNode(bars, i, x, node.s);
      if (q) return q;
    }
  }
  return null;
}

function dropLinkBetween(n, r) {
  if (!n) return;
  if (n.fx.slide) {
    if (!n.fx.exit && r && r.c.fx?.[r.s]) delete r.c.fx[r.s].glideIn;
    if (n.fx.exit && n.fx.hold === 'lift') delete n.fx.hold;
    for (const k of ['slide', 'slideLegato', 'motion', 'travelMs', 'exit']) {
      if (n.c.fx?.[n.s]) delete n.c.fx[n.s][k];
    }
  } else if (r && r.fx.glideIn && r.c.fx?.[r.s]) {
    delete r.c.fx[r.s].glideIn;
  }
  if (r && (r.fx.link === 'hammer' || r.fx.link === 'pull')) {
    if (r.c.fx?.[r.s]) {
      delete r.c.fx[r.s].link;
      delete r.c.fx[r.s].legato;
    }
  }
}

function unlinkStringNote(bars, barIdx, tick, s) {
  const n = getNoteNode(bars, barIdx, tick, s);
  if (!n) return;
  const prev = findNearbyNote(bars, n, -1);
  if (prev && !prev.fx.exit) dropLinkBetween(prev, n);
  dropLinkBetween(n, findNearbyNote(bars, n, 1));
}

function breakSplitNeighborLink(bars, barIdx, tick, s) {
  const cur = getNoteNode(bars, barIdx, tick, s);
  if (!cur) return;
  const prev = findNearbyNote(bars, cur, -1);
  const next = findNearbyNote(bars, cur, 1);
  if (!prev || !next || prev.fx.exit) return;
  const hadSlide = !!prev.fx.slide && (!!next.fx.glideIn || prev.f + prev.fx.slide === next.f);
  const hadHp = next.fx.link === 'hammer' || next.fx.link === 'pull';
  if (hadSlide || hadHp) dropLinkBetween(prev, next);
}

function clearHarmonicFx(fx) {
  if (!fx) return;
  delete fx.pitch;
  delete fx.harmonicType;
  delete fx.touch;
  delete fx.verifyNode;
  delete fx.tapH;
  delete fx.wasNatural;
  delete fx.wasFrettedTH;
  delete fx.beforeTH;
  delete fx.beforeAH;
  delete fx.capoShift;
}

function trimBarEvents(b, newLen) {
  for (const k of Object.keys(b.cols || {})) {
    if (+k >= newLen) delete b.cols[k];
  }
  if (b.annotations) {
    for (const k of Object.keys(b.annotations)) {
      if (+k >= newLen) delete b.annotations[k];
    }
  }
  if (b.hits) b.hits = b.hits.filter(h => h[0] < newLen);
  if (Array.isArray(b.sfx)) {
    b.sfx = b.sfx.filter(se => Array.isArray(se) && se[0] >= 0 && se[0] < newLen);
    if (!b.sfx.length) delete b.sfx;
  }
  if (b.stops) b.stops = b.stops.filter(t => t <= newLen);
  if (b.tempo) b.tempo = b.tempo.filter(([t]) => t < newLen);
  if (b.capoChanges) {
    b.capoChanges = b.capoChanges.filter(([t]) => t < newLen);
    if (!b.capoChanges.length) delete b.capoChanges;
  }
  if (b.tuningChanges) {
    b.tuningChanges = b.tuningChanges.filter(([t]) => t < newLen);
    if (!b.tuningChanges.length) delete b.tuningChanges;
  }
  if (b.rhythm) {
    b.rhythm = b.rhythm
      .filter(r => r.x < newLen)
      .map(r => (r.x + r.len > newLen ? { ...r, len: newLen - r.x } : r));
  }
}

function resolveOpBar(op, bars, field = 'bar', idField = field === 'bar' ? 'barId' : `${field}Id`) {
  const resolved = resolveBarAnchor(bars, op, { field, idField });
  if (resolved.error) return { error: resolved.error };
  return { barIdx: resolved.barIndex, bar: resolved.bar, barId: resolved.barId, barObj: resolved.barObj };
}

function resolveOpTick(op, barObj) {
  let tick;
  if (op.tick !== undefined && op.tick !== null) {
    if (!Number.isInteger(op.tick)) {
      return { error: `Invalid tick: ${op.tick}. Expected integer.` };
    }
    tick = op.tick;
  } else if (op.beat !== undefined && op.beat !== null) {
    const beatNum = Number(op.beat);
    if (!Number.isFinite(beatNum) || beatNum < 1) {
      return { error: `Invalid beat: ${op.beat}. Expected number >= 1.` };
    }
    tick = Math.round((beatNum - 1) * 960);
  } else {
    return { error: 'Operation requires either "tick" or "beat".' };
  }
  if (tick < 0 || tick >= barObj.len) {
    return { error: `Tick ${tick} out of range for bar length ${barObj.len} (0..${barObj.len - 1}).` };
  }
  return { tick };
}

export {
  NH_OFFSETS,
  PRIMARY_NH_FRETS,
  VALID_MODES,
  VALID_HIT_KINDS,
  VALID_HIT_TONE_KEYS,
  VALID_PLUCK_ZONES,
  VALID_BAR_SFX_KINDS,
  VALID_READ_LAYERS,
  PERFORMANCE_FX_KEYS,
  PERFORMANCE_SURFACE_KEYS,
  VALID_TECHNIQUES,
  FORBIDDEN_KEYS,
  ALLOWED_FX_KEYS,
  parseHarmonicNodeOffset,
  parseNoteNameToMidi,
  stripForbiddenKeys,
  sanitizeFxObject,
  parseHitToneInput,
  validateAutoPercInput,
  parseRhFingerInput,
  validateRawP2Fx,
  parseAcousticsInput,
  buildTrackPlaybackView,
  roundSec4,
  computeTrackSustainMap,
  roundBeat,
  getEffectiveTracks,
  computeBarTempos,
  collectBarTechniques,
  computeMeterIssues,
  compactFx,
  barStartTick,
  getNoteNode,
  findNearbyNote,
  dropLinkBetween,
  unlinkStringNote,
  breakSplitNeighborLink,
  clearHarmonicFx,
  trimBarEvents,
  resolveOpBar,
  resolveOpTick,
};
