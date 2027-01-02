// Pure ESM transactional score reader & patcher (browser & Node compatible; zero fs/vm dependencies).
import { resolveTuning, resolveCapoSpec, midiToNoteName } from './helpers.js';

export function createScorePatch(getCore) {
  const loadGenmuCore = () => {
    const c = typeof getCore === 'function' ? getCore() : getCore;
    if (!c) throw new Error('Genmu core is not initialized.');
    return c;
  };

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

function getScoreOverview(project) {
  if (!project || typeof project !== 'object') {
    throw new Error('getScoreOverview requires a valid project object.');
  }
  const core = loadGenmuCore();
  const { tracks, activeTrack } = getEffectiveTracks(project, core);
  const active = tracks[activeTrack] || tracks[0];
  const bars = active?.bars || project.bars || [];
  const barTempos = computeBarTempos(project, bars);

  const trackSummaries = tracks.map((tr, index) => {
    const capos = core.baseCaposOf(tr);
    const uniform = core.isUniformCapo(capos);
    const normAc = typeof core.normalizeAcoustics === 'function' ? core.normalizeAcoustics(tr.acoustics) : null;
    return {
      index,
      id: tr.id || `tr_${index + 1}`,
      name: tr.name || (tr.kind === 'percussion' ? '琴体打击乐' : '原声吉他'),
      kind: tr.kind || 'guitar',
      tuning: Array.isArray(tr.tuning) ? [...tr.tuning] : [...core.std],
      tuningName: core.tuningLabel(tr.tuning || core.std),
      capo: uniform ? capos[0] : 0,
      capos: [...capos],
      capoLabel: core.formatCapoLabel(capos, { en: true, showNone: true }),
      volume: tr.volume ?? 85,
      pan: tr.pan ?? 0,
      mute: !!tr.mute,
      solo: !!tr.solo,
      ...(normAc ? { acoustics: { ...normAc } } : {}),
    };
  });

  const sections = [];
  const meterIssues = [];
  const barsSummary = [];

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.section) {
      sections.push({ bar: i + 1, name: b.section });
    }
    const summary = core.barSummary(b);
    if (!summary.empty && !summary.ok) {
      meterIssues.push({
        bar: i + 1,
        deltaTicks: summary.deltaTicks,
        status: summary.status,
      });
    }
    let noteCount = 0;
    for (const c of Object.values(b.cols || {})) {
      if (Array.isArray(c?.f)) {
        for (let s = 0; s < 6; s++) if (c.f[s] != null) noteCount++;
      }
    }
    const effCapos = core.effectiveCapoAt(active, i, 0);
    const hasMidCapo = Array.isArray(b.capoChanges) && b.capoChanges.length > 0;
    const effTuning = core.effectiveTuningAt(active, i, 0, { settled: true });
    const baseTuning = core.baseTuningOf(active);
    const tuningDiff = effTuning.some((v, s) => v !== baseTuning[s]);
    const hasMidTuning = Array.isArray(b.tuningChanges) && b.tuningChanges.length > 0;
    barsSummary.push({
      bar: i + 1,
      timeSig: [b.n, b.d],
      tempo: barTempos[i],
      section: b.section || null,
      capo: core.capoSpecFromArray(effCapos),
      ...(hasMidCapo ? { capoChanges: b.capoChanges.map(([tx, cs]) => [tx, Array.isArray(cs) ? [...cs] : cs]) } : {}),
      ...(tuningDiff || hasMidTuning ? { tuning: [...effTuning] } : {}),
      ...(hasMidTuning ? { tuningChanges: b.tuningChanges.map(e => [...e]) } : {}),
      noteCount,
      hitCount: (b.hits || []).length,
      chordName: b.name || null,
      techniques: collectBarTechniques(b, core),
    });
  }

  return {
    title: project.title || '',
    format: project.format || 'genmu2',
    bpm: project.bpm ?? project.base ?? 100,
    trackCount: tracks.length,
    activeTrack,
    tracks: trackSummaries,
    barCount: bars.length,
    sections,
    meterIssues,
    barsSummary,
  };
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

function readBars(project, { fromBar = 1, toBar, trackIndex, layer = 'all', sustain = false } = {}) {
  if (!project || typeof project !== 'object') {
    throw new Error('readBars requires a valid project object.');
  }
  const resolvedLayer = layer == null ? 'all' : String(layer);
  if (!VALID_READ_LAYERS.has(resolvedLayer)) {
    throw new Error(`Invalid layer: ${JSON.stringify(layer)}. Expected "all", "score", or "performance".`);
  }
  const core = loadGenmuCore();
  const { tracks, activeTrack } = getEffectiveTracks(project, core);
  const trIdx = trackIndex != null
    ? core.clamp(Math.round(Number(trackIndex)), 0, tracks.length - 1)
    : activeTrack;
  const tr = tracks[trIdx];
  const bars = tr.bars || [];
  const barCount = bars.length;

  const clampedFrom = barCount === 0 ? 1 : core.clamp(Math.round(Number(fromBar) || 1), 1, barCount);
  const clampedTo = barCount === 0
    ? 0
    : core.clamp(Math.round(toBar != null ? Number(toBar) : barCount), clampedFrom, barCount);

  const tuning = Array.isArray(tr.tuning) && tr.tuning.length === 6 ? [...tr.tuning] : [...core.std];
  const baseCapos = core.baseCaposOf(tr);
  const tl = core.buildTuningTimeline(tr);
  const barTempos = computeBarTempos(project, bars);
  const sustainCtx = sustain ? computeTrackSustainMap(project, tr, core) : null;

  const outBars = [];
  for (let bNum = clampedFrom; bNum <= clampedTo; bNum++) {
    const i = bNum - 1;
    const b = bars[i];
    const effCapos = core.effectiveCapoAt(tr, i, 0);
    const hasMidCapo = Array.isArray(b.capoChanges) && b.capoChanges.length > 0;
    const barTuning = core.effectiveTuningAt(tr, i, 0, { settled: true, timeline: tl });
    const barTuningDiff = barTuning.some((v, s) => v !== tuning[s]);
    const hasMidTuning = Array.isArray(b.tuningChanges) && b.tuningChanges.length > 0;
    const summary = core.barSummary(b);
    const eventLenByTick = new Map((summary.beats || []).map(ev => [ev.x, ev.len]));

    const tickSet = new Set();
    for (const k of Object.keys(b.cols || {})) tickSet.add(Number(k));
    for (const r of b.rhythm || []) if (r.x >= 0 && r.x < b.len) tickSet.add(r.x);
    for (const h of b.hits || []) if (h[0] >= 0 && h[0] < b.len) tickSet.add(h[0]);
    for (const se of b.sfx || []) if (se[0] >= 0 && se[0] < b.len) tickSet.add(se[0]);
    for (const k of Object.keys(b.annotations || {})) {
      const tk = Number(k);
      if (tk >= 0 && tk < b.len) tickSet.add(tk);
    }

    const sortedTicks = [...tickSet].filter(t => Number.isFinite(t) && t >= 0 && t < b.len).sort((a, z) => a - z);
    const beats = [];

    for (let j = 0; j < sortedTicks.length; j++) {
      const tick = sortedTicks[j];
      const nextTick = j + 1 < sortedTicks.length ? sortedTicks[j + 1] : b.len;
      const c = b.cols?.[tick] || null;
      const r = core.beatAt(b, tick);
      const hasNotes = core.hasPitch(c);
      const isRest = !hasNotes && !!(r?.rest || b.stops?.includes(tick));
      const beatCapos = core.effectiveCapoAt(tr, i, tick);
      const onsetTuning = core.effectiveTuningAt(tr, i, tick, { settled: false, exact: true, timeline: tl });
      const settledTuning = core.effectiveTuningAt(tr, i, tick, { settled: true, exact: true, timeline: tl });

      let len = r?.len;
      if (!len) {
        const evLen = eventLenByTick.get(tick);
        if (evLen > 0) {
          len = evLen;
        } else {
          const fxLens = c?.fx ? Object.values(c.fx).map(f => f?.len).filter(v => v > 0) : [];
          len = fxLens.length ? Math.min(...fxLens) : Math.min(480, Math.max(15, nextTick - tick));
        }
      }

      const notes = [];
      if (c && Array.isArray(c.f)) {
        const colPitchedCount = c.f.filter((v, j) => v != null && !c.fx?.[j]?.dead).length;
        for (let s = 0; s < 6; s++) {
          const f = c.f[s];
          if (f == null) continue;
          const fx = compactFx(c.fx?.[s]);
          if (c.am) fx.am = true;
          if (c.am && c.glance) fx.glance = true;
          if (c.am && c.nearBridge) fx.nearBridge = true;
          if (c.am && c.muteHigh) fx.muteHigh = true;
          if (c.arpeggio && colPitchedCount >= 2) fx.arpeggio = c.arpeggio;
          if (core.isStringRightTap(c, s)) fx.rightTap = true;
          else delete fx.rightTap;
          if (c.neckVib) fx.neckVib = true;
          if (c.catchBrush) fx.catchBrush = true;
          if (c.clearTop) fx.clearTop = true;
          if (c.roll) fx.roll = c.roll;
          if (c.tambora) fx.tambora = true;
          if (core.isStringTapH(c, s)) fx.tapH = true;
          else delete fx.tapH;
          if (c.thumb && s === 5) fx.thumb = true;
          if (c.boardSlap) fx.boardSlap = true;
          if (c.returnStyle === 'light') fx.lightMute = true;
          let midiExact;
          if ((c.fx?.[s]?.zone === 'capo' || c.fx?.[s]?.zone === 'nut') && !c.fx?.[s]?.dead && typeof core.shortStringChimeMidi === 'function') {
            midiExact = core.shortStringChimeMidi(s, onsetTuning[s], beatCapos[s], c.fx[s].zone);
            fx.chimeMidi = Math.round(midiExact * 100) / 100;
          } else {
            midiExact = core.noteSoundingMidiAt(c.fx?.[s], f, onsetTuning[s] + beatCapos[s], settledTuning[s] + beatCapos[s]);
          }
          const midi = Math.round(midiExact);
          const rhFingerVal = Number.isInteger(c.fx?.[s]?.rhFinger) && c.fx[s].rhFinger >= 0 && c.fx[s].rhFinger <= 4
            ? c.fx[s].rhFinger
            : null;
          const rhFingerLbl = rhFingerVal != null && typeof core.formatRhFinger === 'function'
            ? core.formatRhFinger(rhFingerVal)
            : null;
          let perfView;
          if (resolvedLayer === 'score') {
            for (const pk of PERFORMANCE_FX_KEYS) delete fx[pk];
          } else if (resolvedLayer === 'performance') {
            perfView = {};
            for (const pk of PERFORMANCE_SURFACE_KEYS) {
              if (fx[pk] !== undefined) perfView[pk] = fx[pk];
            }
          }
          const sustainInfo = sustainCtx ? sustainCtx.lookup(i, tick, s) : null;
          notes.push({
            s,
            f,
            midi,
            midiExact,
            note: midiToNoteName(midi),
            ...(rhFingerLbl != null ? { rhFinger: rhFingerLbl } : {}),
            fx,
            ...(perfView ? { performance: perfView } : {}),
            ...(sustainInfo ? { sustain: sustainInfo } : {}),
          });
        }
      }

      const hits = (b.hits || [])
        .filter(h => h[0] === tick)
        .map(h => {
          const normTone = resolvedLayer !== 'score' && typeof core.normalizeHitTone === 'function'
            ? core.normalizeHitTone(h[5])
            : null;
          return {
            kind: h[2] || 'body',
            velocity: h[1],
            spot: h[3] ?? (h[2] === 'pm' ? 2 : h[2] === 'tap' ? 3 : 0),
            hand: h[4] ?? (h[2] === 'pm' ? 0 : h[2] === 'tap' ? 2 : 1),
            ...(normTone ? { tone: { ...core.hitToneValues(normTone) } } : {}),
          };
        });

      const sfx = (b.sfx || [])
        .filter(se => se[0] === tick)
        .map(se => ({
          kind: se[1],
          velocity: se[2] ?? 80,
          ...(se[1] === 'golpe' ? { stroke: se[3] === 1 ? 'thumb' : 'finger', arg: se[3] || 0 } : {}),
          ...(se[1] === 'scrape' ? { direction: se[3] === 1 ? 'up' : 'down', arg: se[3] || 0 } : {}),
          ...((se[1] === 'brush' || se[1] === 'scrape') ? { durTicks: se[4] || len || 480 } : {}),
        }));

      const hasCustomAutoPerc = resolvedLayer !== 'score' && !!(c && c.autoPerc !== undefined && c.autoPerc !== true && c.autoPerc !== 100);
      beats.push({
        tick,
        beat: roundBeat(tick),
        len,
        rest: isRest,
        mode: c?.mode || 'pick',
        velocity: c?.v ?? 76,
        ...(hasCustomAutoPerc ? { autoPerc: c.autoPerc } : {}),
        ...(hasMidCapo ? { capo: core.capoSpecFromArray(beatCapos) } : {}),
        ...(hasMidTuning ? { tuning: onsetTuning.map(v => Math.round(v)) } : {}),
        notes,
        hits,
        ...(sfx.length ? { sfx } : {}),
        annotation: b.annotations?.[tick] || null,
      });
    }

    outBars.push({
      bar: bNum,
      timeSig: [b.n, b.d],
      len: b.len,
      tempo: barTempos[i],
      section: b.section || null,
      capo: core.capoSpecFromArray(effCapos),
      ...(hasMidCapo ? { capoChanges: b.capoChanges.map(([tx, cs]) => [tx, Array.isArray(cs) ? [...cs] : cs]) } : {}),
      ...(barTuningDiff || hasMidTuning ? { tuning: [...barTuning] } : {}),
      ...(hasMidTuning ? { tuningChanges: b.tuningChanges.map(e => [...e]) } : {}),
      repeatStart: !!b.repeatStart,
      repeatEnd: b.repeatEnd || 0,
      ending: b.ending || null,
      chordName: b.name || null,
      meterOk: summary.ok || summary.empty,
      beats,
    });
  }

  const normAc = typeof core.normalizeAcoustics === 'function' ? core.normalizeAcoustics(tr.acoustics) : null;
  let acousticsField;
  if (resolvedLayer === 'performance') {
    acousticsField = {
      overrides: normAc ? { ...normAc } : null,
      resolved: typeof core.acousticsValues === 'function' ? core.acousticsValues(tr.acoustics) : null,
      effective: typeof core.resolveEffectiveAcoustics === 'function' ? core.resolveEffectiveAcoustics(tr.acoustics) : null,
    };
  } else if (resolvedLayer === 'all' && normAc) {
    acousticsField = { ...normAc };
  }

  return {
    trackIndex: trIdx,
    trackName: tr.name || (tr.kind === 'percussion' ? '琴体打击乐' : '原声吉他'),
    kind: tr.kind || 'guitar',
    layer: resolvedLayer,
    tuning,
    capo: core.isUniformCapo(baseCapos) ? baseCapos[0] : 0,
    capos: [...baseCapos],
    ...(acousticsField !== undefined ? { acoustics: acousticsField } : {}),
    fromBar: clampedFrom,
    toBar: clampedTo,
    bars: outBars,
  };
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

function resolveOpBar(op, bars, field = 'bar') {
  const val = op[field];
  if (!Number.isInteger(val) || val < 1 || val > bars.length) {
    return { error: `Invalid ${field}: ${val}. Expected integer in 1..${bars.length}.` };
  }
  return { barIdx: val - 1, barObj: bars[val - 1] };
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

function patchBars(project, ops, { trackIndex } = {}) {
  const core = loadGenmuCore();
  if (!project || typeof project !== 'object') {
    return { ok: false, errors: ['project must be a valid Genmu project object.'] };
  }
  if (!Array.isArray(ops)) {
    return { ok: false, errors: ['ops must be an array of patch operations.'] };
  }

  let next;
  try {
    next = core.clone(project);
    core.ensureMultiTrack(next);
  } catch (err) {
    return { ok: false, errors: [`Invalid base project: ${err.message}`] };
  }

  const origActive = next.activeTrack;
  let targetTrackIdx = origActive;
  if (trackIndex !== undefined && trackIndex !== null) {
    if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= next.tracks.length) {
      return {
        ok: false,
        errors: [`Invalid trackIndex: ${trackIndex}. Expected integer in 0..${next.tracks.length - 1}.`],
      };
    }
    targetTrackIdx = trackIndex;
  }

  if (targetTrackIdx !== origActive) {
    core.selectTrack(next, targetTrackIdx);
  }

  const errors = [];
  const warnings = [];
  let applied = 0;
  let trackSelectionChanged = false;

  const fail = (idx, msg) => {
    errors.push(`op[${idx}] (${ops[idx]?.op || 'unknown'}): ${msg}`);
  };

  for (let idx = 0; idx < ops.length; idx++) {
    const op = ops[idx];
    if (!op || typeof op !== 'object' || typeof op.op !== 'string') {
      fail(idx, 'Operation must be an object with a string "op" field.');
      continue;
    }

    const tr = core.activeTrackOf(next);
    const bars = next.bars;

    switch (op.op) {
      case 'set_note': {
        const br = resolveOpBar(op, bars);
        if (br.error) { fail(idx, br.error); break; }
        const tk = resolveOpTick(op, br.barObj);
        if (tk.error) { fail(idx, tk.error); break; }

        const s = op.string !== undefined ? op.string : op.s;
        const f = op.fret !== undefined ? op.fret : op.f;
        if (!Number.isInteger(s) || s < 0 || s > 5) {
          fail(idx, `Invalid string: ${s}. Expected integer 0..5.`);
          break;
        }
        if (!Number.isInteger(f) || f < 0 || f > 24) {
          fail(idx, `Invalid fret: ${f}. Expected integer 0..24.`);
          break;
        }
        if (op.mode !== undefined && !VALID_MODES.has(op.mode)) {
          fail(idx, `Invalid mode: "${op.mode}". Expected pick|down|up|mute.`);
          break;
        }
        if (op.velocity !== undefined && (!Number.isFinite(op.velocity) || op.velocity < 1 || op.velocity > 127)) {
          fail(idx, `Invalid velocity: ${op.velocity}. Expected 1..127.`);
          break;
        }
        if (op.len !== undefined && (!Number.isFinite(op.len) || op.len < 15 || op.len > Math.max(3840, br.barObj.len))) {
          fail(idx, `Invalid len: ${op.len}.`);
          break;
        }
        const autoPercCheck = op.autoPerc !== undefined ? validateAutoPercInput(op.autoPerc) : null;
        if (autoPercCheck && !autoPercCheck.ok) {
          fail(idx, autoPercCheck.error);
          break;
        }

        const b = br.barObj;
        const tick = tk.tick;
        const existedCol = b.cols[tick];
        const hadNote = !!(existedCol && existedCol.f?.[s] != null);
        const prevFret = hadNote ? existedCol.f[s] : null;
        const fretChanged = hadNote && prevFret !== f;

        const c = (b.cols[tick] ??= core.column(op.mode || 'pick', op.velocity != null ? Math.round(op.velocity) : 76));
        if (op.mode !== undefined) c.mode = op.mode;
        if (op.velocity !== undefined) c.v = Math.round(op.velocity);
        c.f[s] = f;
        c.fx ??= {};
        c.fx[s] ??= {};

        const curFx = c.fx[s];
        const prevHarmonicType = curFx.harmonicType;
        const prevHadPitch = curFx.pitch != null;
        const prevPitch = curFx.pitch;
        const prevTouch = curFx.touch;
        const prevTapH = !!curFx.tapH;
        const prevBeforeTH = curFx.beforeTH;
        const prevVerifyNode = !!curFx.verifyNode;
        const prevCapoShift = Number.isFinite(curFx.capoShift) ? Math.round(curFx.capoShift) : 0;

        const incomingFx = op.fx && typeof op.fx === 'object' ? sanitizeFxObject(op.fx) : null;
        const hasOwn = (obj, k) => !!(obj && Object.prototype.hasOwnProperty.call(obj, k));
        const hasExplicitHarmonic = !!(incomingFx && (
          hasOwn(incomingFx, 'harmonicType') ||
          hasOwn(incomingFx, 'pitch') ||
          hasOwn(incomingFx, 'tapH') ||
          hasOwn(incomingFx, 'touch') ||
          hasOwn(incomingFx, 'verifyNode')
        ));
        const hasExplicitSlide = !!(incomingFx && (
          hasOwn(incomingFx, 'slide') ||
          hasOwn(incomingFx, 'exit')
        ));
        const hasExplicitLink = hasOwn(incomingFx, 'link');
        const hasExplicitEntry = hasOwn(incomingFx, 'entry');

        // Validate raw incoming fx before mutating curFx
        if (incomingFx && hasOwn(incomingFx, 'capoShift')) {
          if (incomingFx.capoShift == null || incomingFx.capoShift === 0) {
            delete incomingFx.capoShift;
            delete curFx.capoShift;
          } else if (!Number.isInteger(incomingFx.capoShift) || incomingFx.capoShift < -14 || incomingFx.capoShift > 14) {
            fail(idx, `Invalid fx.capoShift: ${incomingFx.capoShift}. Expected non-zero integer in -14..14.`);
            break;
          }
        }
        if (incomingFx && hasOwn(incomingFx, 'rhFinger')) {
          const rhChk = parseRhFingerInput(incomingFx.rhFinger, core);
          if (!rhChk.ok) { fail(idx, rhChk.error); break; }
          if (rhChk.clear) {
            delete incomingFx.rhFinger;
            delete curFx.rhFinger;
          } else {
            incomingFx.rhFinger = rhChk.value;
          }
        }
        if (op.rhFinger !== undefined) {
          const rhTopChk = parseRhFingerInput(op.rhFinger, core);
          if (!rhTopChk.ok) { fail(idx, rhTopChk.error); break; }
          if (rhTopChk.clear) {
            if (incomingFx) delete incomingFx.rhFinger;
            delete curFx.rhFinger;
          } else if (incomingFx) {
            incomingFx.rhFinger = rhTopChk.value;
          } else {
            curFx.rhFinger = rhTopChk.value;
          }
        }
        if (incomingFx && hasOwn(incomingFx, 'rightTap')) {
          if (incomingFx.rightTap != null && typeof incomingFx.rightTap !== 'boolean') {
            fail(idx, `Invalid fx.rightTap: ${JSON.stringify(incomingFx.rightTap)}. Expected boolean.`);
            break;
          }
          if (incomingFx.rightTap === false || incomingFx.rightTap == null) {
            if (c.rightTap) core.migrateColumnRightTap(c, s);
            delete incomingFx.rightTap;
            delete curFx.rightTap;
          } else if (incomingFx.rightTap === true) {
            if (c.rightTap) core.migrateColumnRightTap(c);
          }
        }
        if (incomingFx) {
          const p2Err = validateRawP2Fx(incomingFx);
          if (p2Err) { fail(idx, p2Err); break; }
          if (hasOwn(incomingFx, 'zone') && (incomingFx.zone === null || incomingFx.zone === '' || incomingFx.zone === 'normal')) {
            delete incomingFx.zone;
            delete curFx.zone;
          }
          for (const clearKey of ['pluckPos', 'releaseMs', 'nail']) {
            if (hasOwn(incomingFx, clearKey) && incomingFx[clearKey] == null) {
              delete incomingFx[clearKey];
              delete curFx[clearKey];
            }
          }
        }
        if (incomingFx && hasOwn(incomingFx, 'tremolo') && incomingFx.tremolo != null) {
          if (incomingFx.tremolo !== 1 && incomingFx.tremolo !== 2 && incomingFx.tremolo !== 3) {
            fail(idx, `Invalid fx.tremolo: ${incomingFx.tremolo}. Expected 1, 2, or 3.`);
            break;
          }
          if (incomingFx.tapH === true || incomingFx.dead === true) {
            fail(idx, 'Contradictory fx: tremolo cannot be combined with tapH or dead note.');
            break;
          }
        }
        if (incomingFx && incomingFx.touch !== undefined && incomingFx.touch !== null) {
          if (!Number.isInteger(incomingFx.touch) || incomingFx.touch < 0 || incomingFx.touch > 36) {
            fail(idx, `Invalid fx.touch: ${incomingFx.touch}. Expected integer in 0..36.`);
            break;
          }
          const effHarmType = hasOwn(incomingFx, 'harmonicType') ? incomingFx.harmonicType : prevHarmonicType;
          if (effHarmType === 2) {
            const explicitOff = incomingFx.touch - f;
            if (explicitOff <= 0 || core.HARMONIC_NODE_SEMITONES[explicitOff] == null) {
              fail(idx, `Invalid artificial harmonic fx.touch=${incomingFx.touch} for fret ${f} (offset ${explicitOff}).`);
              break;
            }
          } else if (effHarmType === 1) {
            if (NH_OFFSETS[incomingFx.touch] == null || incomingFx.touch !== f) {
              fail(idx, `Invalid natural harmonic fx.touch=${incomingFx.touch} for fret ${f}.`);
              break;
            }
          } else if (effHarmType === 4) {
            if (NH_OFFSETS[incomingFx.touch] == null) {
              fail(idx, `Invalid open tapped harmonic fx.touch=${incomingFx.touch}. Expected a valid natural harmonic node.`);
              break;
            }
            if (fretChanged && incomingFx.touch !== f) {
              fail(idx, `Contradictory open tapped harmonic fret=${f} and fx.touch=${incomingFx.touch}.`);
              break;
            }
          } else if (!hasOwn(incomingFx, 'pitch') && !prevHadPitch) {
            fail(idx, `fx.touch=${incomingFx.touch} requires an active harmonic (harmonicType 1, 2, or 4).`);
            break;
          }
        }

        if (incomingFx) {
          const incomingBreaksChime = !!(
            incomingFx.mute === true ||
            incomingFx.snap === true ||
            (incomingFx.tremolo != null && incomingFx.tremolo !== false && incomingFx.tremolo !== 0) ||
            incomingFx.vib === true ||
            incomingFx.wideVib === true ||
            (Array.isArray(incomingFx.bend) && incomingFx.bend.length > 0) ||
            (incomingFx.slide != null && incomingFx.slide !== 0 && incomingFx.slide !== false) ||
            incomingFx.glideIn === true ||
            (incomingFx.link != null && incomingFx.link !== false && incomingFx.link !== '') ||
            (incomingFx.entry != null && incomingFx.entry !== 0) ||
            incomingFx.harmonicType != null ||
            incomingFx.pitch != null ||
            incomingFx.tapH === true
          );
          if (incomingBreaksChime && (curFx.zone === 'capo' || curFx.zone === 'nut') && !hasOwn(incomingFx, 'zone')) {
            delete curFx.zone;
          }
          if (incomingFx.snap === true) {
            if (!hasOwn(incomingFx, 'tremolo') && curFx.tremolo != null) delete curFx.tremolo;
            if (!hasExplicitHarmonic && (curFx.pitch != null || curFx.harmonicType != null || curFx.tapH)) {
              clearHarmonicFx(curFx);
              delete curFx.tapH;
              delete curFx.beforeTH;
              delete curFx.wasFrettedTH;
            }
          }
          Object.assign(curFx, incomingFx);
        }
        if (op.ai && typeof op.ai === 'object' && !Array.isArray(op.ai)) {
          curFx.ai = stripForbiddenKeys(op.ai);
        }

        const effCapos = core.effectiveCapoAt(tr, br.barIdx, tick);
        const beatTuning = core.effectiveTuningAt(tr, br.barIdx, tick, { settled: true });
        const openMidi = beatTuning[s] + effCapos[s];

        // Raw effect mutual exclusion for tremolo / tapH vs rasgueado / tambora
        if (incomingFx && hasOwn(incomingFx, 'tremolo') && incomingFx.tremolo != null) {
          delete c.tambora;
          if (c.roll) {
            delete c.roll;
            if (c.rollAutoDown) { c.mode = 'pick'; delete c.rollAutoDown; }
            if (b.annotations?.[tick]) {
              b.annotations[tick] = b.annotations[tick].replace(/小轮扫[2345]/g, '').trim();
              if (!b.annotations[tick]) delete b.annotations[tick];
            }
          }
          if (curFx.tapH) {
            delete curFx.tapH;
            delete curFx.beforeTH;
            delete curFx.wasNatural;
            delete curFx.wasFrettedTH;
          }
          delete curFx.dead;
        }
        if (incomingFx && incomingFx.tapH === true) {
          delete curFx.tremolo;
          delete c.tambora;
          if (c.rightTap) core.migrateColumnRightTap(c, s);
          delete curFx.rightTap;
          if (c.roll) {
            delete c.roll;
            if (c.rollAutoDown) { c.mode = 'pick'; delete c.rollAutoDown; }
            if (b.annotations?.[tick]) {
              b.annotations[tick] = b.annotations[tick].replace(/小轮扫[2345]/g, '').trim();
              if (!b.annotations[tick]) delete b.annotations[tick];
            }
          }
          const nonDeadStrs = c.f.map((fv, j) => (fv != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
          if (nonDeadStrs.length && nonDeadStrs.every(j => j === s || c.fx?.[j]?.tapH)) c.tapH = true;
          else delete c.tapH;
        }

        // 1. Reconcile fret-dependent harmonic metadata
        if (hasExplicitHarmonic) {
          if (hasOwn(incomingFx, 'harmonicType') && incomingFx.harmonicType == null) delete curFx.harmonicType;
          if (hasOwn(incomingFx, 'pitch') && incomingFx.pitch == null) delete curFx.pitch;
          if (hasOwn(incomingFx, 'touch') && incomingFx.touch == null) delete curFx.touch;
          if (hasOwn(incomingFx, 'tapH') && !incomingFx.tapH) delete curFx.tapH;
          const effHarmType = curFx.harmonicType;
          const explicitPitch = (hasOwn(incomingFx, 'pitch') && incomingFx.pitch != null) ? incomingFx.pitch : null;
          const explicitHarmonicRemoval = (hasOwn(incomingFx, 'harmonicType') && incomingFx.harmonicType == null && !curFx.tapH) ||
            (effHarmType == null && explicitPitch == null && !curFx.tapH);
          const prevWasStopped = core.stoppedHarmonic(
            { harmonicType: prevHarmonicType, pitch: prevPitch, touch: prevTouch, tapH: prevTapH, beforeTH: prevBeforeTH },
            openMidi + prevCapoShift,
            prevFret ?? f
          );
          if (incomingFx.verifyNode === true && effHarmType !== 1) {
            fail(idx, 'fx.verifyNode=true is only valid on natural harmonics (harmonicType=1) with a valid fx.pitch in 15..127.');
            break;
          }
          if (explicitHarmonicRemoval) {
            let destF = f;
            if (!fretChanged) {
              const hasOpenBefore = !!(prevTapH && prevBeforeTH && typeof prevBeforeTH === 'object' && prevBeforeTH.fret !== undefined);
              if (hasOpenBefore || prevCapoShift !== 0) {
                const baseF = hasOpenBefore ? prevBeforeTH.fret : f;
                destF = Math.round(baseF + prevCapoShift);
                if (destF < 0 || destF > 36) {
                  fail(idx, `Cannot restore note with capoShift=${prevCapoShift} to fret ${destF} (outside 0..36); update bar/track capo first.`);
                  break;
                }
                c.f[s] = destF;
              }
            }
            if (explicitPitch != null) {
              const expectedOrdinaryPitch = Math.round(openMidi + destF);
              if (Math.round(explicitPitch) !== expectedOrdinaryPitch) {
                fail(idx, `Inconsistent ordinary note fx.pitch=${explicitPitch} for fret ${destF} (expected ${expectedOrdinaryPitch}).`);
                break;
              }
            }
            clearHarmonicFx(curFx);
            delete curFx.beforeTH;
            delete curFx.wasFrettedTH;
          } else if (effHarmType === 2) {
            if (hasOwn(incomingFx, 'capoShift') && incomingFx.capoShift != null) {
              fail(idx, 'fx.capoShift is only valid on open-node harmonics.');
              break;
            }
            if (!hasOwn(incomingFx, 'touch') && !prevWasStopped) {
              delete curFx.touch;
            }
            const rawTouchOff = curFx.touch != null ? Math.round(curFx.touch - f) : 12;
            let effF = f;
            if (!fretChanged && prevCapoShift !== 0) {
              effF = Math.round(f + prevCapoShift);
              if (effF < 0 || effF > 36) {
                fail(idx, `Cannot convert harmonic with capoShift=${prevCapoShift} to fret ${effF}; update bar/track capo first.`);
                break;
              }
              c.f[s] = effF;
              if (curFx.touch != null) curFx.touch = effF + rawTouchOff;
            }
            delete curFx.capoShift;
            const nodeOff = curFx.touch != null ? Math.round(curFx.touch - effF) : 12;
            if (nodeOff <= 0 || core.HARMONIC_NODE_SEMITONES[nodeOff] == null) {
              fail(idx, `Invalid artificial harmonic node offset ${nodeOff} for fret ${effF}.`);
              break;
            }
            if (effF + nodeOff > 36) {
              fail(idx, `Harmonic touch fret ${effF + nodeOff} exceeds maximum 36.`);
              break;
            }
            const semi = core.HARMONIC_NODE_SEMITONES[nodeOff] ?? 12;
            const expectedPitch = openMidi + effF + semi;
            if (explicitPitch != null && Math.round(explicitPitch) !== expectedPitch) {
              fail(idx, `Inconsistent artificial harmonic fx.pitch=${explicitPitch} for fret ${effF} (expected ${expectedPitch}).`);
              break;
            }
            curFx.pitch = expectedPitch;
            if (nodeOff !== 12) curFx.touch = effF + nodeOff;
            else delete curFx.touch;
            delete curFx.verifyNode;
            if (fretChanged) {
              if (curFx.beforeTH && typeof curFx.beforeTH === 'object' && curFx.beforeTH.kind === 'nh') curFx.beforeTH = { kind: 'nh' };
              if (curFx.beforeAH && typeof curFx.beforeAH === 'object' && curFx.beforeAH.kind === 'nh') curFx.beforeAH = { kind: 'nh' };
            }
            if (!curFx.tapH) {
              delete curFx.tapH;
              delete curFx.beforeTH;
              delete curFx.wasFrettedTH;
            }
            delete curFx.wasNatural;
            delete curFx.dead;
          } else if (effHarmType === 1) {
            const keepUnresolvedVerify = (incomingFx.verifyNode === true) ||
              (prevVerifyNode && incomingFx.verifyNode !== false && !fretChanged && !hasOwn(incomingFx, 'harmonicType') && !hasOwn(incomingFx, 'touch') && explicitPitch == null);
            if (keepUnresolvedVerify) {
              const verifyPitch = explicitPitch != null
                ? explicitPitch
                : (!fretChanged && prevVerifyNode && prevPitch != null ? prevPitch : null);
              if (verifyPitch == null || !Number.isFinite(verifyPitch) || verifyPitch < 15 || verifyPitch > 127) {
                fail(idx, `Unresolved natural harmonic (verifyNode=true) requires a valid fx.pitch in 15..127.`);
                break;
              }
              curFx.pitch = Math.round(verifyPitch);
              curFx.verifyNode = true;
              if (!curFx.tapH) {
                delete curFx.tapH;
                delete curFx.beforeTH;
                delete curFx.wasFrettedTH;
              }
              delete curFx.wasNatural;
              delete curFx.dead;
            } else {
              const off = NH_OFFSETS[f];
              if (off != null) {
                const activeShift = Number.isFinite(curFx.capoShift) ? Math.round(curFx.capoShift) : 0;
                const candP = openMidi + activeShift + off;
                if (candP < 15 || candP > 127) {
                  fail(idx, `Harmonic pitch ${candP} out of valid MIDI range 15..127.`);
                  break;
                }
                if (explicitPitch != null && Math.round(explicitPitch) !== candP) {
                  fail(idx, `Inconsistent natural harmonic fx.pitch=${explicitPitch} for node ${f} (expected ${candP}).`);
                  break;
                }
                curFx.pitch = candP;
                curFx.touch = f;
                delete curFx.verifyNode;
                if (!curFx.tapH) {
                  delete curFx.tapH;
                  delete curFx.beforeTH;
                  delete curFx.wasFrettedTH;
                }
                delete curFx.wasNatural;
                delete curFx.dead;
              } else if (explicitPitch != null) {
                fail(idx, `Invalid natural harmonic fret ${f} for explicit pitch ${explicitPitch}.`);
                break;
              } else {
                clearHarmonicFx(curFx);
                delete curFx.beforeTH;
                delete curFx.wasFrettedTH;
              }
            }
          } else if (effHarmType === 4) {
            if (!hasOwn(incomingFx, 'touch') && prevWasStopped) delete curFx.touch;
            const nodeFret = curFx.touch != null ? curFx.touch : f;
            const off = NH_OFFSETS[nodeFret];
            if (off != null) {
              const activeShift = Number.isFinite(curFx.capoShift) ? Math.round(curFx.capoShift) : 0;
              const candP = openMidi + activeShift + off;
              if (candP < 15 || candP > 127) {
                fail(idx, `Harmonic pitch ${candP} out of valid MIDI range 15..127.`);
                break;
              }
              if (explicitPitch != null && Math.round(explicitPitch) !== candP) {
                fail(idx, `Inconsistent open tapped harmonic fx.pitch=${explicitPitch} for node ${nodeFret} (expected ${candP}).`);
                break;
              }
              c.f[s] = nodeFret;
              curFx.pitch = candP;
              curFx.touch = nodeFret;
              curFx.tapH = true;
              if (c.rightTap) core.migrateColumnRightTap(c, s);
              delete curFx.rightTap;
              const nonDead4 = c.f.map((fv, j) => (fv != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
              if (nonDead4.length && nonDead4.every(j => j === s || c.fx?.[j]?.tapH)) c.tapH = true;
              else delete c.tapH;
              curFx.beforeTH ??= { kind: 'open', fret: 0 };
              delete curFx.verifyNode;
              delete curFx.wasNatural;
              delete curFx.dead;
            } else {
              fail(idx, `Invalid open tapped harmonic node ${nodeFret}.`);
              break;
            }
          } else if (!curFx.tapH) {
            delete curFx.beforeTH;
            delete curFx.wasFrettedTH;
          }
        } else if (fretChanged) {
          const prevFxSnap = { harmonicType: prevHarmonicType, pitch: prevPitch, touch: prevTouch, tapH: prevTapH, beforeTH: prevBeforeTH };
          if (core.stoppedHarmonic(prevFxSnap, openMidi + prevCapoShift, prevFret)) {
            // Keep artificial or fretted tapped harmonic on new fret with preserved node offset
            const rawPrevOff = Number.isFinite(prevTouch) && prevTouch > prevFret
              ? Math.round(prevTouch - prevFret)
              : null;
            const nodeOff = rawPrevOff != null && core.HARMONIC_NODE_SEMITONES[rawPrevOff] != null ? rawPrevOff : null;
            const effNodeOff = nodeOff ?? 12;
            if (f + effNodeOff > 36) {
              fail(idx, `Moving harmonic to fret ${f} places touch fret at ${f + effNodeOff} (> 36).`);
              break;
            }
            const prevOffset = nodeOff != null
              ? core.HARMONIC_NODE_SEMITONES[nodeOff]
              : (prevHadPitch && Number.isFinite(prevPitch)
                ? Math.round(prevPitch - (openMidi + prevFret))
                : 12);
            const ahOffset = prevOffset > 0 && prevOffset <= 36 ? prevOffset : 12;
            curFx.pitch = openMidi + f + ahOffset;
            curFx.harmonicType = 2;
            if (nodeOff != null && nodeOff !== 12) curFx.touch = f + nodeOff;
            else delete curFx.touch;
            delete curFx.verifyNode;
            delete curFx.wasNatural;
            if (curFx.beforeTH && typeof curFx.beforeTH === 'object' && curFx.beforeTH.kind === 'nh') curFx.beforeTH = { kind: 'nh' };
            if (curFx.beforeAH && typeof curFx.beforeAH === 'object' && curFx.beforeAH.kind === 'nh') curFx.beforeAH = { kind: 'nh' };
          } else if (
            prevHadPitch ||
            prevHarmonicType != null ||
            curFx.touch != null ||
            prevTapH ||
            curFx.verifyNode != null ||
            curFx.wasNatural != null
          ) {
            clearHarmonicFx(curFx);
          }
        } else if (incomingFx?.dead && !hasExplicitHarmonic) {
          clearHarmonicFx(curFx);
        }

        if (curFx.capoShift != null) {
          const isOpenHarmFinal = curFx.pitch != null && !curFx.dead && curFx.harmonicType !== 2 &&
            !core.stoppedHarmonic(curFx, openMidi + curFx.capoShift, c.f[s]);
          if (!isOpenHarmFinal || curFx.pitch < 15 || curFx.pitch > 127) {
            if (incomingFx && hasOwn(incomingFx, 'capoShift')) {
              fail(idx, 'fx.capoShift is only valid on open-node harmonics within MIDI 15..127.');
              break;
            }
            delete curFx.capoShift;
          }
        }
        if (curFx.verifyNode != null) {
          if (!curFx.verifyNode) {
            delete curFx.verifyNode;
          } else if (curFx.harmonicType !== 1 || curFx.pitch == null || curFx.dead) {
            if (incomingFx && incomingFx.verifyNode === true) {
              fail(idx, 'fx.verifyNode=true is only valid on natural harmonics (harmonicType=1) with a valid fx.pitch in 15..127.');
              break;
            }
            delete curFx.verifyNode;
          }
        }

        if (c.tapH && !Object.values(c.fx || {}).some(v => v?.tapH)) {
          delete c.tapH;
        }
        // Reject raw incompatible legato slide in incomingFx; otherwise reconcile neighbor links unconditionally
        const curNodeH = getNoteNode(bars, br.barIdx, tick, s);
        if (curNodeH) {
          const openH = beatTuning[s] + effCapos[s];
          const nxtH = findNearbyNote(bars, curNodeH, 1);
          const prvH = findNearbyNote(bars, curNodeH, -1);
          if (incomingFx && incomingFx.slide && !incomingFx.exit && incomingFx.slideLegato) {
            const nhBad = curNodeH.fx.pitch != null && !core.stoppedHarmonic(curNodeH.fx, openH, curNodeH.f);
            const pairBad = nxtH && !core.harmonicsCanSlide(
              curNodeH.fx, curNodeH.f, openH,
              nxtH.fx, nxtH.f, core.effectiveTuningAt(tr, nxtH.i, nxtH.x, { settled: true })[s] + core.effectiveCapoAt(tr, nxtH.i, nxtH.x)[s]
            );
            if (nhBad || pairBad) {
              fail(idx, 'Incompatible legato slide on harmonic note.');
              break;
            }
          }
          if (curNodeH.fx?.slide && !curNodeH.fx.exit && curNodeH.fx.slideLegato) {
            const nhBad = curNodeH.fx.pitch != null && !core.stoppedHarmonic(curNodeH.fx, openH, curNodeH.f);
            const pairBad = nxtH && !core.harmonicsCanSlide(
              curNodeH.fx, curNodeH.f, openH,
              nxtH.fx, nxtH.f, core.effectiveTuningAt(tr, nxtH.i, nxtH.x, { settled: true })[s] + core.effectiveCapoAt(tr, nxtH.i, nxtH.x)[s]
            );
            if (nhBad || pairBad) {
              if (nxtH) dropLinkBetween(curNodeH, nxtH);
              delete curNodeH.fx.slide; delete curNodeH.fx.slideLegato; delete curNodeH.fx.motion; delete curNodeH.fx.travelMs;
            }
          }
          if (prvH && prvH.fx?.slide && !prvH.fx.exit && prvH.fx.slideLegato) {
            const pOpenH = core.effectiveTuningAt(tr, prvH.i, prvH.x, { settled: true })[s] + core.effectiveCapoAt(tr, prvH.i, prvH.x)[s];
            if (!core.harmonicsCanSlide(prvH.fx, prvH.f, pOpenH, curNodeH.fx, curNodeH.f, openH)) {
              dropLinkBetween(prvH, curNodeH);
            }
          }
        }

        // 2. Reconcile neighbor-dependent slides, H/P links, and entry/exit bounds
        if (op.mode === 'mute' && !(incomingFx && (incomingFx.zone === 'capo' || incomingFx.zone === 'nut'))) {
          if (typeof core.clearColumnChimesForMute === 'function') core.clearColumnChimesForMute(c);
        }
        if (curFx.zone === 'capo' || curFx.zone === 'nut') {
          if (c.mode === 'mute' && typeof core.migrateColumnMuteForChimes === 'function') {
            core.migrateColumnMuteForChimes(c, [s]);
          }
          unlinkStringNote(bars, br.barIdx, tick, s);
        }
        if (typeof core.reconcileP2NoteFx === 'function') {
          core.reconcileP2NoteFx(curFx);
        }
        if (!curFx.dead && (curFx.link === 'hammer' || curFx.link === 'pull' || curFx.glideIn)) {
          const curNodeLink = getNoteNode(bars, br.barIdx, tick, s);
          const prevNodeLink = curNodeLink ? findNearbyNote(bars, curNodeLink, -1) : null;
          if (prevNodeLink && (prevNodeLink.fx?.zone === 'capo' || prevNodeLink.fx?.zone === 'nut')) {
            delete prevNodeLink.c.fx[s].zone;
          }
        }
        if (curFx.snap === false) delete curFx.snap;
        if (curFx.nailClick === false) delete curFx.nailClick;
        if (incomingFx?.dead) {
          unlinkStringNote(bars, br.barIdx, tick, s);
          if (!hasExplicitEntry) {
            delete curFx.entry;
            delete curFx.entryMs;
          }
        } else if (!hadNote) {
          breakSplitNeighborLink(bars, br.barIdx, tick, s);
        } else if (fretChanged) {
          const curNode = getNoteNode(bars, br.barIdx, tick, s);
          const prevNode = findNearbyNote(bars, curNode, -1);
          const nextNode = findNearbyNote(bars, curNode, 1);

          // 2a. Incoming slide from prevNode -> curNode
          if (prevNode && prevNode.fx.slide && !prevNode.fx.exit) {
            const inDelta = f - prevNode.f;
            if (inDelta === 0) {
              dropLinkBetween(prevNode, curNode);
            } else {
              prevNode.c.fx ??= {};
              prevNode.c.fx[s] ??= {};
              prevNode.c.fx[s].slide = inDelta;
            }
          }

          // 2b. Outgoing slide from curNode -> nextNode (or exit slide bounds)
          if (!hasExplicitSlide && curFx.slide) {
            if (curFx.exit) {
              if (curFx.slide < 0) {
                if (f <= 0) {
                  for (const k of ['slide', 'exit', 'slideLegato', 'motion', 'travelMs']) delete curFx[k];
                  if (curFx.hold === 'lift') delete curFx.hold;
                } else {
                  curFx.slide = Math.max(-f, curFx.slide);
                }
              } else if (curFx.slide > 0) {
                if (f >= 24) {
                  for (const k of ['slide', 'exit', 'slideLegato', 'motion', 'travelMs']) delete curFx[k];
                  if (curFx.hold === 'lift') delete curFx.hold;
                } else {
                  curFx.slide = Math.min(24 - f, curFx.slide);
                }
              }
            } else if (nextNode) {
              const outDelta = nextNode.f - f;
              if (outDelta === 0) {
                if (nextNode.c.fx?.[s]) delete nextNode.c.fx[s].glideIn;
                for (const k of ['slide', 'slideLegato', 'motion', 'travelMs', 'exit']) delete curFx[k];
              } else {
                curFx.slide = outDelta;
              }
            } else {
              const clamped = curFx.slide < 0 ? Math.max(-f, curFx.slide) : Math.min(36 - f, curFx.slide);
              if (clamped === 0) {
                for (const k of ['slide', 'slideLegato', 'motion', 'travelMs', 'exit']) delete curFx[k];
              } else {
                curFx.slide = clamped;
              }
            }
          }

          // 2c. Incoming hammer/pull on curNode (prevNode -> curNode)
          if (!hasExplicitLink && (curFx.link === 'hammer' || curFx.link === 'pull') && prevNode) {
            if (f > prevNode.f) {
              curFx.link = 'hammer';
              curFx.legato = true;
            } else if (f < prevNode.f) {
              curFx.link = 'pull';
              curFx.legato = true;
            } else {
              delete curFx.link;
              delete curFx.legato;
            }
          }

          // 2d. Outgoing hammer/pull on nextNode (curNode -> nextNode)
          if (nextNode && (nextNode.fx.link === 'hammer' || nextNode.fx.link === 'pull')) {
            nextNode.c.fx ??= {};
            nextNode.c.fx[s] ??= {};
            if (nextNode.f > f) {
              nextNode.c.fx[s].link = 'hammer';
              nextNode.c.fx[s].legato = true;
            } else if (nextNode.f < f) {
              nextNode.c.fx[s].link = 'pull';
              nextNode.c.fx[s].legato = true;
            } else {
              delete nextNode.c.fx[s].link;
              delete nextNode.c.fx[s].legato;
            }
          }

          // 2e. Entry slide bounds (fx.entry)
          if (!hasExplicitEntry && curFx.entry != null) {
            if (curFx.entry < 0) {
              if (f <= 0) {
                delete curFx.entry;
                delete curFx.entryMs;
              } else {
                curFx.entry = Math.max(-f, curFx.entry);
              }
            } else if (curFx.entry > 0) {
              if (f >= 24) {
                delete curFx.entry;
                delete curFx.entryMs;
              } else {
                curFx.entry = Math.min(24 - f, curFx.entry);
              }
            } else {
              delete curFx.entry;
              delete curFx.entryMs;
            }
          }

          // 2f. Open string (fret 0) cannot carry finger vibrato
          if (f === 0) {
            if (!hasOwn(incomingFx, 'vib')) delete curFx.vib;
            if (!hasOwn(incomingFx, 'wideVib')) delete curFx.wideVib;
          }
        }

        if (op.len !== undefined) {
          const roundedLen = Math.round(op.len);
          curFx.len = roundedLen;
          core.writeBeat(b, tick, roundedLen, false);
        } else {
          const existingBeat = core.beatAt(b, tick);
          if (!existingBeat || existingBeat.rest) {
            const fallbackLen = curFx.len > 0 ? curFx.len : Math.min(480, b.len - tick);
            core.writeBeat(b, tick, fallbackLen, false);
          }
        }
        applied++;
        break;
      }

      case 'delete_note': {
        const br = resolveOpBar(op, bars);
        if (br.error) { fail(idx, br.error); break; }
        const tk = resolveOpTick(op, br.barObj);
        if (tk.error) { fail(idx, tk.error); break; }
        const s = op.string !== undefined ? op.string : op.s;
        if (!Number.isInteger(s) || s < 0 || s > 5) {
          fail(idx, `Invalid string: ${s}. Expected integer 0..5.`);
          break;
        }
        const b = br.barObj;
        const tick = tk.tick;
        const c = b.cols[tick];
        if (c && c.f[s] != null) {
          unlinkStringNote(bars, br.barIdx, tick, s);
          c.f[s] = null;
          if (c.fx) delete c.fx[s];
          if (c.tapH && !Object.values(c.fx || {}).some(v => v?.tapH)) delete c.tapH;
          if (c.thumb && s === 5) delete c.thumb;
          if (c.roll && c.f.filter((v, j) => v != null && !c.fx?.[j]?.dead).length < 2) {
            delete c.roll;
            if (c.rollAutoDown) { c.mode = 'pick'; delete c.rollAutoDown; }
            if (b.annotations?.[tick]) {
              b.annotations[tick] = b.annotations[tick].replace(/小轮扫[2345]/g, '').trim();
              if (!b.annotations[tick]) delete b.annotations[tick];
            }
          }
          if (!core.hasPitch(c)) {
            delete b.cols[tick];
            const existingBeat = core.beatAt(b, tick);
            if (existingBeat && !existingBeat.rest && !(b.hits || []).some(h => h[0] === tick) && !(b.sfx || []).some(se => se[0] === tick)) {
              core.writeBeat(b, tick, 0, false);
            }
          }
        }
        applied++;
        break;
      }

      case 'set_beat': {
        const br = resolveOpBar(op, bars);
        if (br.error) { fail(idx, br.error); break; }
        const tk = resolveOpTick(op, br.barObj);
        if (tk.error) { fail(idx, tk.error); break; }

        if (op.mode !== undefined && !VALID_MODES.has(op.mode)) {
          fail(idx, `Invalid mode: "${op.mode}". Expected pick|down|up|mute.`);
          break;
        }
        if (op.velocity !== undefined && (!Number.isFinite(op.velocity) || op.velocity < 1 || op.velocity > 127)) {
          fail(idx, `Invalid velocity: ${op.velocity}. Expected 1..127.`);
          break;
        }
        if (op.len !== undefined && (!Number.isFinite(op.len) || op.len < 15 || op.len > Math.max(3840, br.barObj.len))) {
          fail(idx, `Invalid len: ${op.len}.`);
          break;
        }
        const autoPercCheck = op.autoPerc !== undefined ? validateAutoPercInput(op.autoPerc) : null;
        if (autoPercCheck && !autoPercCheck.ok) {
          fail(idx, autoPercCheck.error);
          break;
        }

        const b = br.barObj;
        const tick = tk.tick;

        // Validate notes array up front before mutating
        if (op.notes !== undefined) {
          if (!Array.isArray(op.notes)) {
            fail(idx, 'set_beat "notes" must be an array.');
            break;
          }
          let badNote = null;
          for (const n of op.notes) {
            const ns = n?.s !== undefined ? n.s : n?.string;
            const nf = n?.f !== undefined ? n.f : n?.fret;
            if (!Number.isInteger(ns) || ns < 0 || ns > 5) {
              badNote = `Invalid note string: ${ns}. Expected 0..5.`;
              break;
            }
            if (!Number.isInteger(nf) || nf < 0 || nf > 24) {
              badNote = `Invalid note fret: ${nf}. Expected 0..24.`;
              break;
            }
            if (n?.rhFinger !== undefined) {
              const rhTopChk = parseRhFingerInput(n.rhFinger, core);
              if (!rhTopChk.ok) { badNote = rhTopChk.error; break; }
            }
            if (n?.fx && typeof n.fx === 'object') {
              if (Object.prototype.hasOwnProperty.call(n.fx, 'rhFinger')) {
                const rhFxChk = parseRhFingerInput(n.fx.rhFinger, core);
                if (!rhFxChk.ok) { badNote = rhFxChk.error; break; }
              }
              const p2Err = validateRawP2Fx(n.fx);
              if (p2Err) { badNote = p2Err; break; }
              if (n.fx.tremolo != null && n.fx.tremolo !== 1 && n.fx.tremolo !== 2 && n.fx.tremolo !== 3) {
                badNote = `Invalid fx.tremolo: ${n.fx.tremolo}. Expected 1, 2, or 3.`;
                break;
              }
              if (n.fx.tremolo != null && (n.fx.tapH === true || n.fx.dead === true)) {
                badNote = 'Contradictory fx: tremolo cannot be combined with tapH or dead note.';
                break;
              }
              if (n.fx.touch != null) {
                if (!Number.isInteger(n.fx.touch) || n.fx.touch < 0 || n.fx.touch > 36) {
                  badNote = `Invalid fx.touch: ${n.fx.touch}. Expected integer in 0..36.`;
                  break;
                }
                if (n.fx.harmonicType === 2) {
                  const off = n.fx.touch - nf;
                  if (off <= 0 || core.HARMONIC_NODE_SEMITONES[off] == null) {
                    badNote = `Invalid artificial harmonic fx.touch=${n.fx.touch} for fret ${nf}.`;
                    break;
                  }
                } else if (n.fx.harmonicType === 1) {
                  if (NH_OFFSETS[n.fx.touch] == null || n.fx.touch !== nf) {
                    badNote = `Invalid natural harmonic fx.touch=${n.fx.touch} for fret ${nf}.`;
                    break;
                  }
                } else if (n.fx.harmonicType === 4) {
                  if (NH_OFFSETS[n.fx.touch] == null || n.fx.touch !== nf) {
                    badNote = `Invalid open tapped harmonic fx.touch=${n.fx.touch} for fret ${nf}.`;
                    break;
                  }
                } else if (n.fx.pitch == null) {
                  badNote = `fx.touch=${n.fx.touch} requires harmonicType 1, 2, or 4.`;
                  break;
                }
              }
              if (n.fx.harmonicType === 2) {
                const effOff = n.fx.touch != null ? (n.fx.touch - nf) : 12;
                if (effOff <= 0 || core.HARMONIC_NODE_SEMITONES[effOff] == null || nf + effOff > 36) {
                  badNote = `Invalid artificial harmonic touch fret ${nf + effOff} for fret ${nf}.`;
                  break;
                }
              }
              if (n.fx.harmonicType === 4) {
                const effNode = n.fx.touch != null ? n.fx.touch : nf;
                if (NH_OFFSETS[effNode] == null || effNode !== nf) {
                  badNote = `Invalid open tapped harmonic node ${effNode} for fret ${nf}.`;
                  break;
                }
              }
              if (n.fx.capoShift !== undefined && n.fx.capoShift !== null && n.fx.capoShift !== 0) {
                const isOpenBeatHarm = !n.fx.dead && n.fx.harmonicType !== 2 &&
                  (n.fx.harmonicType === 1 || n.fx.harmonicType === 4 || (n.fx.pitch != null && !n.fx.tapH));
                if (!Number.isInteger(n.fx.capoShift) || n.fx.capoShift < -14 || n.fx.capoShift > 14 || !isOpenBeatHarm) {
                  badNote = `Invalid fx.capoShift=${n.fx.capoShift}: expected non-zero integer in -14..14 on an open-node harmonic.`;
                  break;
                }
              }
              if (n.fx.verifyNode != null && n.fx.verifyNode !== false) {
                if (n.fx.verifyNode !== true || n.fx.harmonicType !== 1 || !Number.isFinite(n.fx.pitch) || n.fx.pitch < 15 || n.fx.pitch > 127 || n.fx.dead) {
                  badNote = 'fx.verifyNode=true requires harmonicType=1 and an explicit fx.pitch in 15..127.';
                  break;
                }
              }
            }
          }
          if (badNote) { fail(idx, badNote); break; }
        }

        // Validate hits up front if provided
        if (op.hits !== undefined && !Array.isArray(op.hits)) {
          fail(idx, 'set_beat "hits" must be an array.');
          break;
        }
        if (op.sfx !== undefined && op.sfx !== null && !Array.isArray(op.sfx)) {
          fail(idx, 'set_beat "sfx" must be an array or null.');
          break;
        }
        const hasIncomingHits = Array.isArray(op.hits) && op.hits.some(h => {
          const k = typeof h === 'string' ? h : (Array.isArray(h) ? (h[1] || 'body') : (h?.kind || 'body'));
          return k !== 'none';
        });

        if (op.rest === true) {
          for (let s = 0; s < 6; s++) unlinkStringNote(bars, br.barIdx, tick, s);
          delete b.cols[tick];
          const beatLen = Math.round(op.len ?? core.beatAt(b, tick)?.len ?? Math.min(480, b.len - tick));
          core.writeBeat(b, tick, beatLen, true);
        } else if (Array.isArray(op.notes)) {
          if (op.notes.length > 0) {
            const effCaposB = core.effectiveCapoAt(tr, br.barIdx, tick);
            const beatTuningB = core.effectiveTuningAt(tr, br.barIdx, tick, { settled: true });
            const prevCol = b.cols[tick];
            const vel = op.velocity != null ? Math.round(op.velocity) : (prevCol?.v ?? 76);
            const mode = op.mode || (prevCol?.rollAutoDown ? 'pick' : prevCol?.mode) || 'pick';
            const c = { ...core.column(mode, vel), fx: {} };
            if (autoPercCheck) {
              if (!autoPercCheck.clear) c.autoPerc = autoPercCheck.value;
            } else if (prevCol && prevCol.autoPerc !== undefined) {
              c.autoPerc = prevCol.autoPerc;
            }
            let beatSlideErr = null;
            for (const n of op.notes) {
              const ns = n.s !== undefined ? n.s : n.string;
              const nf = n.f !== undefined ? n.f : n.fret;
              c.f[ns] = nf;
              const fx = n.fx && typeof n.fx === 'object' ? sanitizeFxObject(n.fx) : {};
              if (n.ai && typeof n.ai === 'object' && !Array.isArray(n.ai)) fx.ai = stripForbiddenKeys(n.ai);
              if (op.len != null && fx.len == null && !fx.writtenRing && !fx.naturalLength) {
                fx.len = Math.round(op.len);
              }
              const openMidiB = beatTuningB[ns] + effCaposB[ns];
              if (fx.capoShift === 0 || fx.capoShift === null) delete fx.capoShift;
              if (!fx.verifyNode) delete fx.verifyNode;
              else if (fx.pitch != null) fx.pitch = Math.round(fx.pitch);
              // Normalize harmonics identically to set_note
              if (fx.pitch == null) {
                if (fx.harmonicType === 2) {
                  const nodeOff = fx.touch != null ? Math.round(fx.touch - nf) : 12;
                  const semi = core.HARMONIC_NODE_SEMITONES[nodeOff] ?? 12;
                  fx.pitch = openMidiB + nf + semi;
                  if (nodeOff !== 12) fx.touch = nf + nodeOff;
                  else delete fx.touch;
                  delete fx.verifyNode;
                  delete fx.dead;
                } else if (fx.harmonicType === 1 || fx.harmonicType === 4) {
                  const off = NH_OFFSETS[nf];
                  if (off != null) {
                    const shiftB = Number.isFinite(fx.capoShift) ? Math.round(fx.capoShift) : 0;
                    const candP = openMidiB + shiftB + off;
                    if (candP < 15 || candP > 127) {
                      beatSlideErr = `Harmonic pitch ${candP} out of valid MIDI range 15..127 on string ${ns}.`;
                      break;
                    }
                    fx.pitch = candP;
                    fx.touch = nf;
                    if (fx.harmonicType === 4) { fx.tapH = true; fx.beforeTH ??= { kind: 'open', fret: 0 }; }
                    delete fx.dead;
                  } else {
                    clearHarmonicFx(fx);
                  }
                }
              } else if (fx.pitch < 0 || fx.pitch > 127) {
                beatSlideErr = `Harmonic pitch ${fx.pitch} out of valid MIDI range 0..127 on string ${ns}.`;
                break;
              }
              if (fx.slide && !fx.exit && fx.slideLegato) {
                const probe = { i: br.barIdx, x: tick, t: 0, s: ns, f: nf, c, fx };
                const nxtB = findNearbyNote(bars, probe, 1);
                const nhBad = fx.pitch != null && !core.stoppedHarmonic(fx, openMidiB, nf);
                const pairBad = nxtB && !core.harmonicsCanSlide(
                  fx, nf, openMidiB,
                  nxtB.fx, nxtB.f, core.effectiveTuningAt(tr, nxtB.i, nxtB.x, { settled: true })[ns] + core.effectiveCapoAt(tr, nxtB.i, nxtB.x)[ns]
                );
                if (nhBad || pairBad) {
                  beatSlideErr = `Incompatible legato slide on string ${ns} at bar ${op.bar} tick ${tick}.`;
                  break;
                }
              }
              if (Object.prototype.hasOwnProperty.call(fx, 'rhFinger')) {
                const rhFxChk = parseRhFingerInput(fx.rhFinger, core);
                if (rhFxChk.clear) delete fx.rhFinger;
                else fx.rhFinger = rhFxChk.value;
              }
              if (n.rhFinger !== undefined) {
                const rhTopChk = parseRhFingerInput(n.rhFinger, core);
                if (rhTopChk.clear) delete fx.rhFinger;
                else fx.rhFinger = rhTopChk.value;
              }
              if (fx.rightTap != null && typeof fx.rightTap !== 'boolean') {
                beatSlideErr = `Invalid fx.rightTap: ${JSON.stringify(fx.rightTap)}. Expected boolean.`;
                break;
              }
              if (fx.rightTap === false) delete fx.rightTap;
              if (typeof core.reconcileP2NoteFx === 'function') core.reconcileP2NoteFx(fx);
              if (fx.rightTap && (fx.dead || fx.pitch != null || fx.harmonicType != null || fx.tapH)) delete fx.rightTap;
              if (fx.snap === false) delete fx.snap;
              if (fx.nailClick === false) delete fx.nailClick;
              c.fx[ns] = fx;
            }
            if (beatSlideErr) { fail(idx, beatSlideErr); break; }
            if (c.mode === 'mute' && Object.values(c.fx || {}).some(v => v?.zone === 'capo' || v?.zone === 'nut')) {
              if (typeof core.migrateColumnMuteForChimes === 'function') core.migrateColumnMuteForChimes(c);
            }
            for (let s = 0; s < 6; s++) unlinkStringNote(bars, br.barIdx, tick, s);
            b.cols[tick] = c;
            const beatPitchedStrs = c.f.map((v, j) => (v != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
            if (beatPitchedStrs.length && beatPitchedStrs.every(j => c.fx?.[j]?.tapH)) c.tapH = true;
            if (b.annotations?.[tick] && Object.values(c.fx || {}).some(v => v?.tremolo || v?.tapH)) {
              b.annotations[tick] = b.annotations[tick].replace(/小轮扫[2345]/g, '').trim();
              if (!b.annotations[tick]) delete b.annotations[tick];
            }
            for (const n of op.notes) {
              const ns = n.s !== undefined ? n.s : n.string;
              breakSplitNeighborLink(bars, br.barIdx, tick, ns);
              const nodeB = getNoteNode(bars, br.barIdx, tick, ns);
              if (nodeB) {
                const openB = beatTuningB[ns] + effCaposB[ns];
                const prvB = findNearbyNote(bars, nodeB, -1);
                if (nodeB.fx?.zone === 'capo' || nodeB.fx?.zone === 'nut') {
                  unlinkStringNote(bars, br.barIdx, tick, ns);
                } else if (!nodeB.fx?.dead && (nodeB.fx?.link === 'hammer' || nodeB.fx?.link === 'pull' || nodeB.fx?.glideIn)) {
                  if (prvB && (prvB.fx?.zone === 'capo' || prvB.fx?.zone === 'nut')) {
                    delete prvB.c.fx[ns].zone;
                  }
                }
                if (prvB && prvB.fx?.slide && !prvB.fx.exit && prvB.fx.slideLegato) {
                  const pOpenB = core.effectiveTuningAt(tr, prvB.i, prvB.x, { settled: true })[ns] + core.effectiveCapoAt(tr, prvB.i, prvB.x)[ns];
                  if (!core.harmonicsCanSlide(prvB.fx, prvB.f, pOpenB, nodeB.fx, nodeB.f, openB)) {
                    dropLinkBetween(prvB, nodeB);
                  }
                }
              }
            }
            const beatLen = Math.round(op.len ?? core.beatAt(b, tick)?.len ?? Math.min(480, b.len - tick));
            core.writeBeat(b, tick, beatLen, false);
          } else {
            for (let s = 0; s < 6; s++) unlinkStringNote(bars, br.barIdx, tick, s);
            delete b.cols[tick];
            const coveredByPrimary = core.rhythmEvents(b).some(e => !e.secondary && e.x < tick && e.x + e.len > tick);
            if (coveredByPrimary) {
              core.writeBeat(b, tick, 0, false);
            } else if (op.len != null && (hasIncomingHits || op.sfx === undefined)) {
              core.writeBeat(b, tick, Math.round(op.len), false);
            } else {
              core.writeBeat(b, tick, 0, false);
            }
          }
        } else {
          const c = b.cols[tick];
          if (c) {
            if (op.mode !== undefined) {
              c.mode = op.mode;
              if (op.mode === 'mute' && typeof core.clearColumnChimesForMute === 'function') {
                core.clearColumnChimesForMute(c);
              }
            }
            if (op.velocity !== undefined) c.v = Math.round(op.velocity);
            if (autoPercCheck) {
              if (autoPercCheck.clear) delete c.autoPerc;
              else c.autoPerc = autoPercCheck.value;
            }
          }
          if (op.len !== undefined) {
            const roundedLen = Math.round(op.len);
            const existingR = core.beatAt(b, tick);
            const coveredByPrimary = !core.hasPitch(c) && !existingR &&
              core.rhythmEvents(b).some(e => !e.secondary && e.x < tick && e.x + e.len > tick);
            const skipPrimaryWrite = !core.hasPitch(c) && !existingR && (
              (coveredByPrimary && (op.sfx !== undefined || hasIncomingHits)) ||
              (!coveredByPrimary && !hasIncomingHits && op.sfx !== undefined)
            );
            if (!skipPrimaryWrite) {
              const isRest = !core.hasPitch(c) && !!existingR?.rest;
              core.writeBeat(b, tick, roundedLen, isRest);
              if (c && core.hasPitch(c)) {
                c.fx ??= {};
                for (let s = 0; s < 6; s++) {
                  if (c.f[s] != null) {
                    c.fx[s] ??= {};
                    if (!c.fx[s].writtenRing && !c.fx[s].naturalLength) c.fx[s].len = roundedLen;
                  }
                }
              }
            }
          }
        }

        if (Array.isArray(op.hits)) {
          b.hits = (b.hits || []).filter(h => h[0] !== tick);
          let hitErr = null;
          for (const h of op.hits) {
            const kind = typeof h === 'string' ? h : (Array.isArray(h) ? (h[1] || 'body') : (h?.kind || 'body'));
            if (!VALID_HIT_KINDS.has(kind) || kind === 'none') {
              if (kind === 'none') continue;
              hitErr = `Invalid hit kind: "${kind}".`;
              break;
            }
            const vel = Array.isArray(h)
              ? Number(h[0] ?? 76)
              : Number(h?.velocity ?? (kind === 'pm' ? 78 : kind === 'slap' ? 68 : 64));
            const spot = Array.isArray(h)
              ? Number(h[2] ?? (kind === 'pm' ? 2 : kind === 'tap' ? 3 : 0))
              : Number(h?.spot ?? (kind === 'pm' ? 2 : kind === 'slap' || kind === 'tap' ? 3 : 0));
            const hand = Array.isArray(h)
              ? Number(h[3] ?? (kind === 'pm' ? 0 : kind === 'tap' ? 2 : 1))
              : Number(h?.hand ?? (kind === 'pm' ? 0 : kind === 'tap' ? 2 : 1));
            if (!Number.isFinite(vel) || vel < 1 || vel > 127 ||
                !Number.isInteger(spot) || spot < 0 || spot > 4 ||
                !Number.isInteger(hand) || hand < 0 || hand > 4) {
              hitErr = 'Invalid hit velocity/spot/hand values.';
              break;
            }
            const toneSrc = Array.isArray(h) ? (h.length >= 5 ? { tone: h[4] } : null) : h;
            const parsedTone = parseHitToneInput(toneSrc, core);
            if (parsedTone.error) {
              hitErr = parsedTone.error;
              break;
            }
            b.hits.push(parsedTone.tone
              ? [tick, Math.round(vel), kind, spot, hand, parsedTone.tone]
              : [tick, Math.round(vel), kind, spot, hand]);
            next.withBody = true;
            tr.withBody = true;
          }
          if (hitErr) { fail(idx, hitErr); break; }
          b.hits.sort((a, z) => a[0] - z[0]);
        }

        if (op.sfx !== undefined) {
          const nextAtTick = [];
          let sfxErr = null;
          if (Array.isArray(op.sfx)) {
            for (const rawSe of op.sfx) {
              const rawKind = typeof rawSe === 'string' ? rawSe : (Array.isArray(rawSe) ? rawSe[0] : rawSe?.kind);
              const kind = rawKind === 'bodyBrush' ? 'brush' : rawKind;
              if (!VALID_BAR_SFX_KINDS.has(kind)) {
                sfxErr = `Invalid sfx kind: "${rawKind}". Expected golpe|brush|bodyBrush|scrape|choke.`;
                break;
              }
              const vel = Array.isArray(rawSe) ? Number(rawSe[1] ?? 80) : Number(rawSe?.velocity ?? 80);
              const arg = Array.isArray(rawSe)
                ? Number(rawSe[2] ?? 0)
                : (kind === 'golpe'
                  ? (rawSe?.stroke === 'thumb' || rawSe?.arg === 1 ? 1 : 0)
                  : kind === 'scrape'
                    ? (rawSe?.direction === 'up' || rawSe?.arg === 1 ? 1 : 0)
                    : 0);
              const dur = Array.isArray(rawSe)
                ? Number(rawSe[3] ?? ((kind === 'brush' || kind === 'scrape') ? (op.len ?? 480) : 0))
                : Number(rawSe?.durTicks ?? ((kind === 'brush' || kind === 'scrape') ? (op.len ?? 480) : 0));
              if (!Number.isFinite(vel) || vel < 1 || vel > 127) {
                sfxErr = `Invalid sfx velocity: ${vel}. Expected 1..127.`;
                break;
              }
              if ((kind === 'brush' || kind === 'scrape') && (!Number.isFinite(dur) || dur < 60 || dur > 15360)) {
                sfxErr = `Invalid sfx durTicks: ${dur}. Expected 60..15360.`;
                break;
              }
              nextAtTick.push([tick, kind, Math.round(vel), arg ? 1 : 0, (kind === 'brush' || kind === 'scrape') ? Math.round(dur) : 0]);
            }
          }
          if (sfxErr) { fail(idx, sfxErr); break; }
          core.replaceSfxAt(b, tick, nextAtTick, Math.min(op.len ?? 480, b.len - tick));
        }

        if (op.annotation !== undefined) {
          if (op.annotation && String(op.annotation).trim()) {
            b.annotations ??= {};
            b.annotations[tick] = String(op.annotation).trim();
          } else if (b.annotations) {
            delete b.annotations[tick];
          }
        }

        applied++;
        break;
      }

      case 'clear_beat': {
        const br = resolveOpBar(op, bars);
        if (br.error) { fail(idx, br.error); break; }
        const tk = resolveOpTick(op, br.barObj);
        if (tk.error) { fail(idx, tk.error); break; }
        const b = br.barObj;
        const tick = tk.tick;
        for (let s = 0; s < 6; s++) unlinkStringNote(bars, br.barIdx, tick, s);
        delete b.cols[tick];
        if (b.hits) b.hits = b.hits.filter(h => h[0] !== tick);
        if (b.sfx) {
          b.sfx = b.sfx.filter(se => se[0] !== tick);
          if (!b.sfx.length) delete b.sfx;
        }
        if (b.annotations) delete b.annotations[tick];
        if (b.stops) b.stops = b.stops.filter(t => t !== tick);
        core.writeBeat(b, tick, 0, false);
        applied++;
        break;
      }

      case 'set_technique': {
        const br = resolveOpBar(op, bars);
        if (br.error) { fail(idx, br.error); break; }
        const tk = resolveOpTick(op, br.barObj);
        if (tk.error) { fail(idx, tk.error); break; }

        const tech = op.technique;
        if (!VALID_TECHNIQUES.has(tech)) {
          fail(idx, `Unsupported technique: "${tech}".`);
          break;
        }
        const enabled = op.enabled !== undefined ? Boolean(op.enabled) : true;
        const b = br.barObj;
        const tick = tk.tick;
        const effCapos = core.effectiveCapoAt(tr, br.barIdx, tick);
        const tuning = core.effectiveTuningAt(tr, br.barIdx, tick, { settled: true });

        let s = op.string !== undefined ? op.string : op.s;
        if (s !== undefined && s !== null && (!Number.isInteger(s) || s < 0 || s > 5)) {
          fail(idx, `Invalid string: ${s}. Expected integer 0..5.`);
          break;
        }

        const pickTargetString = col => {
          if (s !== undefined && s !== null) return s;
          if (!col || !Array.isArray(col.f)) return null;
          const found = col.f.findIndex(v => v != null);
          return found >= 0 ? found : null;
        };

        const canRestoreAiTapFx = (col, j) => {
          const fx = col?.fx?.[j];
          if (!fx || !fx.tapH) return { ok: true };
          const shift = Number.isFinite(fx.capoShift) ? Math.round(fx.capoShift) : 0;
          if (shift === 0) return { ok: true };
          if (Object.prototype.hasOwnProperty.call(fx, 'beforeTH')) {
            const prev = fx.beforeTH;
            if (prev && typeof prev === 'object') {
              if (prev.fret !== undefined) {
                const dest = Math.round(prev.fret + shift);
                if (dest < 0 || dest > 36) {
                  return { ok: false, error: `Cannot restore open note with capoShift=${shift} to fret ${dest} (outside 0..36); update bar/track capo first.` };
                }
              } else if (prev.kind === 'ah') {
                const dest = Math.round((col.f[j] ?? 0) + shift);
                const off = prev.nodeOff || 12;
                if (dest < 0 || dest + off > 36) {
                  return { ok: false, error: `Cannot restore A.H. with capoShift=${shift} to fret ${dest} (+${off} outside 0..36); update bar/track capo first.` };
                }
              }
            }
          } else if (fx.harmonicType !== 2 && !fx.wasNatural) {
            const dest = Math.round((col.f[j] ?? 0) + shift);
            if (dest < 0 || dest > 36) {
              return { ok: false, error: `Cannot restore note with capoShift=${shift} to fret ${dest} (outside 0..36); update bar/track capo first.` };
            }
          }
          return { ok: true };
        };

        const restoreAiTapFx = (col, j) => {
          const fx = col?.fx?.[j];
          if (!fx || !fx.tapH) return;
          delete fx.tapH;
          const openJ = tuning[j] + effCapos[j];
          const shift = Number.isFinite(fx.capoShift) ? Math.round(fx.capoShift) : 0;
          if (Object.prototype.hasOwnProperty.call(fx, 'beforeTH')) {
            const prev = fx.beforeTH;
            delete fx.beforeTH;
            if (prev && typeof prev === 'object') {
              if (prev.fret !== undefined) {
                col.f[j] = Math.round(prev.fret + shift);
                delete fx.harmonicType; delete fx.pitch; delete fx.touch; delete fx.capoShift;
              } else if (prev.kind === 'ah') {
                const fv = Math.round((col.f[j] ?? 0) + shift);
                const off = prev.nodeOff || 12;
                if (fv >= 0 && fv + off <= 36) {
                  col.f[j] = fv;
                  fx.harmonicType = 2;
                  fx.pitch = openJ + fv + (core.HARMONIC_NODE_SEMITONES[off] ?? 12);
                  if (off === 12) delete fx.touch; else fx.touch = fv + off;
                } else {
                  delete fx.harmonicType; delete fx.pitch; delete fx.touch;
                }
                delete fx.capoShift;
              } else if (prev.kind === 'nh') {
                const useFoldedOrigin = prev.nodeFret !== undefined && prev.foldedFret !== undefined && col.f[j] === prev.foldedFret;
                const fv = useFoldedOrigin ? prev.nodeFret : col.f[j];
                const nhShift = useFoldedOrigin && prev.capoShift !== undefined ? Math.round(prev.capoShift) : shift;
                if (fv != null && NH_OFFSETS[fv] != null) {
                  col.f[j] = fv;
                  fx.harmonicType = 1; fx.touch = fv;
                  if (nhShift !== 0) fx.capoShift = nhShift; else delete fx.capoShift;
                  fx.pitch = openJ + nhShift + NH_OFFSETS[fv];
                } else {
                  delete fx.harmonicType; delete fx.pitch; delete fx.touch; delete fx.capoShift;
                }
              } else if (prev.kind === 'raw') {
                fx.pitch = Math.round(openJ + shift + prev.semiAbove);
                if (prev.harmonicType !== undefined) fx.harmonicType = prev.harmonicType; else delete fx.harmonicType;
                if (prev.touch !== undefined) fx.touch = prev.touch; else delete fx.touch;
              } else {
                if (prev.pitch !== undefined) fx.pitch = prev.pitch; else delete fx.pitch;
                if (prev.harmonicType !== undefined) fx.harmonicType = prev.harmonicType; else delete fx.harmonicType;
                if (prev.touch !== undefined) fx.touch = prev.touch; else delete fx.touch;
                if (fx.pitch == null || fx.harmonicType === 2) delete fx.capoShift;
              }
            } else {
              delete fx.harmonicType; delete fx.pitch; delete fx.touch; delete fx.capoShift;
            }
          } else if (fx.harmonicType !== 2 && !fx.wasNatural) {
            if (shift !== 0 && col.f[j] != null) col.f[j] = Math.round(col.f[j] + shift);
            delete fx.pitch; delete fx.harmonicType; delete fx.touch; delete fx.capoShift;
          }
          delete fx.wasNatural;
          delete fx.wasFrettedTH;
        };

        const reconcileTechHarmSlideAt = (strIdx) => {
          const curNode = getNoteNode(bars, br.barIdx, tick, strIdx);
          if (!curNode) return;
          const openHere = tuning[strIdx] + effCapos[strIdx];
          const nxt = findNearbyNote(bars, curNode, 1);
          const prv = findNearbyNote(bars, curNode, -1);
          if (curNode.fx?.slide && !curNode.fx.exit && curNode.fx.slideLegato) {
            const nhBad = curNode.fx.pitch != null && !core.stoppedHarmonic(curNode.fx, openHere, curNode.f);
            const pairBad = nxt && !core.harmonicsCanSlide(
              curNode.fx, curNode.f, openHere,
              nxt.fx, nxt.f, core.effectiveTuningAt(tr, nxt.i, nxt.x, { settled: true })[strIdx] + core.effectiveCapoAt(tr, nxt.i, nxt.x)[strIdx]
            );
            if (nhBad || pairBad) {
              if (nxt) dropLinkBetween(curNode, nxt);
              delete curNode.fx.slide; delete curNode.fx.slideLegato; delete curNode.fx.motion; delete curNode.fx.travelMs;
            }
          }
          if (prv && prv.fx?.slide && !prv.fx.exit && prv.fx.slideLegato) {
            const pOpen = core.effectiveTuningAt(tr, prv.i, prv.x, { settled: true })[strIdx] + core.effectiveCapoAt(tr, prv.i, prv.x)[strIdx];
            if (!core.harmonicsCanSlide(prv.fx, prv.f, pOpen, curNode.fx, curNode.f, openHere)) dropLinkBetween(prv, curNode);
          }
        };

        let techErr = null;

        if (tech === 'hp' || tech === 'hammer' || tech === 'pull') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "${tech}" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            const node = getNoteNode(bars, br.barIdx, tick, ts);
            const nextN = findNearbyNote(bars, node, 1);
            const prevN = findNearbyNote(bars, node, -1);
            if (!enabled) {
              if (prevN && (node.fx.link === 'hammer' || node.fx.link === 'pull')) dropLinkBetween(prevN, node);
              if (nextN && (nextN.fx.link === 'hammer' || nextN.fx.link === 'pull')) dropLinkBetween(node, nextN);
              if (c.fx?.[ts]) { delete c.fx[ts].link; delete c.fx[ts].legato; }
            } else if (tech === 'hp') {
              let src = null, dst = null;
              if (nextN && !nextN.fx.dead && nextN.f !== node.f) { src = node; dst = nextN; }
              else if (prevN && !prevN.fx.dead && prevN.f !== node.f) { src = prevN; dst = node; }
              if (!src || !dst) {
                techErr = 'Technique "hp" requires an adjacent note on the same string with a different fret.';
              } else {
                dropLinkBetween(src, dst);
                const kind = dst.f > src.f ? 'hammer' : 'pull';
                src.c.fx ??= {}; src.c.fx[ts] ??= {};
                src.c.fx[ts].len = dst.t - src.t;
                if (src.c.fx[ts].zone === 'capo' || src.c.fx[ts].zone === 'nut') delete src.c.fx[ts].zone;
                dst.c.fx ??= {}; dst.c.fx[ts] ??= {};
                delete dst.c.fx[ts].grace;
                dst.c.fx[ts].link = kind;
                dst.c.fx[ts].legato = true;
                if (dst.c.fx[ts].zone === 'capo' || dst.c.fx[ts].zone === 'nut') delete dst.c.fx[ts].zone;
              }
            } else {
              const wantHigher = tech === 'hammer';
              let src = null, dst = null;
              if (nextN && !nextN.fx.dead && (wantHigher ? nextN.f > node.f : nextN.f < node.f)) {
                src = node; dst = nextN;
              } else if (prevN && !prevN.fx.dead && (wantHigher ? node.f > prevN.f : node.f < prevN.f)) {
                src = prevN; dst = node;
              }
              if (src && dst) {
                dropLinkBetween(src, dst);
                src.c.fx ??= {}; src.c.fx[ts] ??= {};
                src.c.fx[ts].len = dst.t - src.t;
                if (src.c.fx[ts].zone === 'capo' || src.c.fx[ts].zone === 'nut') delete src.c.fx[ts].zone;
                dst.c.fx ??= {}; dst.c.fx[ts] ??= {};
                delete dst.c.fx[ts].grace;
                dst.c.fx[ts].link = tech;
                dst.c.fx[ts].legato = true;
                if (dst.c.fx[ts].zone === 'capo' || dst.c.fx[ts].zone === 'nut') delete dst.c.fx[ts].zone;
              } else {
                // Allow marking landing note directly when building sequentially
                c.fx ??= {}; c.fx[ts] ??= {};
                c.fx[ts].link = tech;
                c.fx[ts].legato = true;
                if (c.fx[ts].zone === 'capo' || c.fx[ts].zone === 'nut') delete c.fx[ts].zone;
                warnings.push(`bar ${op.bar} tick ${tick} string ${ts}: marked ${tech} without matching neighbor note.`);
              }
            }
          }
        } else if (tech === 'slide' || tech === 'shift') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "${tech}" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            const node = getNoteNode(bars, br.barIdx, tick, ts);
            const nextN = findNearbyNote(bars, node, 1);
            const prevN = findNearbyNote(bars, node, -1);
            const isLegato = tech === 'slide';
            if (!enabled) {
              dropLinkBetween(node, nextN);
              if (prevN && prevN.fx.slide && !prevN.fx.exit) dropLinkBetween(prevN, node);
            } else if (typeof op.value === 'number' && Number.isInteger(op.value) && op.value !== 0) {
              const slideDelta = core.clamp(op.value, -24, 24);
              const targetMatchesNext = !!(nextN && nextN.f === node.f + slideDelta);
              const srcOpen = core.effectiveTuningAt(tr, node.i, node.x, { settled: true })[ts] + core.effectiveCapoAt(tr, node.i, node.x)[ts];
              if (isLegato && node.fx?.pitch != null && !core.stoppedHarmonic(node.fx, srcOpen, node.f)) {
                techErr = `Technique "${tech}" cannot start a legato slide from a natural/open harmonic.`;
              } else if (nextN && (targetMatchesNext || isLegato)) {
                const dstOpen = core.effectiveTuningAt(tr, nextN.i, nextN.x, { settled: true })[ts] + core.effectiveCapoAt(tr, nextN.i, nextN.x)[ts];
                if (!core.harmonicsCanSlide(node.fx, node.f, srcOpen, nextN.fx, nextN.f, dstOpen)) {
                  techErr = `Technique "${tech}" requires compatible notes (harmonic slides require matching harmonic node offsets).`;
                }
              }
              if (!techErr) {
                c.fx ??= {}; c.fx[ts] ??= {};
                c.fx[ts].slide = slideDelta;
                c.fx[ts].slideLegato = isLegato;
                delete c.fx[ts].exit;
                if (c.fx[ts].zone === 'capo' || c.fx[ts].zone === 'nut') delete c.fx[ts].zone;
                if (targetMatchesNext) {
                  nextN.c.fx ??= {}; nextN.c.fx[ts] ??= {};
                  delete nextN.c.fx[ts].grace;
                  if (isLegato) {
                    nextN.c.fx[ts].glideIn = true;
                    if (nextN.c.fx[ts].zone === 'capo' || nextN.c.fx[ts].zone === 'nut') delete nextN.c.fx[ts].zone;
                  } else delete nextN.c.fx[ts].glideIn;
                }
              }
            } else {
              let src = null, dst = null;
              if (nextN && !nextN.fx.dead && nextN.f !== node.f) { src = node; dst = nextN; }
              else if (prevN && !prevN.fx.dead && prevN.f !== node.f) { src = prevN; dst = node; }
              if (!src || !dst) {
                techErr = `Technique "${tech}" requires an adjacent note on the same string with a different fret (or non-zero delta "value").`;
              } else {
                const srcOpen = core.effectiveTuningAt(tr, src.i, src.x, { settled: true })[ts] + core.effectiveCapoAt(tr, src.i, src.x)[ts];
                const dstOpen = core.effectiveTuningAt(tr, dst.i, dst.x, { settled: true })[ts] + core.effectiveCapoAt(tr, dst.i, dst.x)[ts];
                if (!core.harmonicsCanSlide(src.fx, src.f, srcOpen, dst.fx, dst.f, dstOpen)) {
                  techErr = `Technique "${tech}" requires compatible notes (harmonic slides require matching harmonic intervals).`;
                } else {
                  dropLinkBetween(src, dst);
                  src.c.fx ??= {}; src.c.fx[ts] ??= {};
                  src.c.fx[ts].len = dst.t - src.t;
                  src.c.fx[ts].slide = dst.f - src.f;
                  src.c.fx[ts].slideLegato = isLegato;
                  delete src.c.fx[ts].exit;
                  if (src.c.fx[ts].zone === 'capo' || src.c.fx[ts].zone === 'nut') delete src.c.fx[ts].zone;
                  dst.c.fx ??= {}; dst.c.fx[ts] ??= {};
                  delete dst.c.fx[ts].entry;
                  delete dst.c.fx[ts].entryMs;
                  delete dst.c.fx[ts].grace;
                  if (isLegato) {
                    dst.c.fx[ts].glideIn = true;
                    if (dst.c.fx[ts].zone === 'capo' || dst.c.fx[ts].zone === 'nut') delete dst.c.fx[ts].zone;
                  } else delete dst.c.fx[ts].glideIn;
                }
              }
            }
          }
        } else if (tech === 'slideIn') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "slideIn" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            const f = c.f[ts];
            c.fx ??= {}; c.fx[ts] ??= {};
            if (!enabled) {
              delete c.fx[ts].entry;
              delete c.fx[ts].entryMs;
            } else if (f === 0) {
              techErr = 'Technique "slideIn" requires fret > 0.';
            } else {
              const delta = typeof op.value === 'number' && op.value !== 0
                ? core.clamp(Math.round(op.value), -3, 3)
                : (f >= 2 ? -2 : -1);
              c.fx[ts].entry = delta;
              if (c.fx[ts].zone === 'capo' || c.fx[ts].zone === 'nut') delete c.fx[ts].zone;
            }
          }
        } else if (tech === 'slideOut') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "slideOut" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            const f = c.f[ts];
            c.fx ??= {}; c.fx[ts] ??= {};
            if (!enabled) {
              delete c.fx[ts].exit;
              delete c.fx[ts].slide;
              delete c.fx[ts].slideLegato;
              if (c.fx[ts].hold === 'lift') delete c.fx[ts].hold;
            } else {
              const delta = typeof op.value === 'number' && op.value !== 0
                ? core.clamp(Math.round(op.value), -3, 3)
                : (f > 0 ? -Math.min(f, 3) : Math.min(24 - f, 3));
              c.fx[ts].slide = delta;
              c.fx[ts].exit = true;
              c.fx[ts].hold = 'lift';
              c.fx[ts].slideLegato = false;
              if (c.fx[ts].zone === 'capo' || c.fx[ts].zone === 'nut') delete c.fx[ts].zone;
            }
          }
        } else if (tech === 'vibrato') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "vibrato" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            c.fx ??= {}; c.fx[ts] ??= {};
            if (!enabled) {
              delete c.fx[ts].vib;
              delete c.fx[ts].wideVib;
              delete c.neckVib;
              for (const fxObj of Object.values(c.fx || {})) delete fxObj.neckVib;
            } else {
              delete c.fx[ts].vib;
              delete c.fx[ts].wideVib;
              if (op.value === 'neck') {
                c.neckVib = true;
                c.fx[ts].neckVib = true;
              } else {
                delete c.neckVib;
                for (const fxObj of Object.values(c.fx || {})) delete fxObj.neckVib;
                c.fx[ts].vib = true;
                if (op.value === 'wide') c.fx[ts].wideVib = true;
                if (c.fx[ts].zone === 'capo' || c.fx[ts].zone === 'nut') delete c.fx[ts].zone;
              }
            }
          }
        } else if (tech === 'dead') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "dead" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            c.fx ??= {}; c.fx[ts] ??= {};
            if (!enabled) {
              delete c.fx[ts].dead;
            } else {
              unlinkStringNote(bars, br.barIdx, tick, ts);
              c.fx[ts].dead = true;
              delete c.fx[ts].mute;
              delete c.fx[ts].entry;
              delete c.fx[ts].entryMs;
              clearHarmonicFx(c.fx[ts]);
              if (typeof core.reconcileP2NoteFx === 'function') core.reconcileP2NoteFx(c.fx[ts]);
              if (c.tapH && !Object.values(c.fx || {}).some(v => v?.tapH)) delete c.tapH;
            }
          }
        } else if (tech === 'palmMute') {
          const c = b.cols[tick];
          if (!c || !core.hasPitch(c)) {
            techErr = `Technique "palmMute" requires at least one note at bar ${op.bar} tick ${tick}.`;
          } else {
            const targets = s != null ? [s] : c.f.map((v, j) => (v != null ? j : -1)).filter(j => j >= 0);
            if (s != null && c.f[s] == null) {
              techErr = `No note on string ${s} at bar ${op.bar} tick ${tick}.`;
            } else {
              c.fx ??= {};
              for (const j of targets) {
                c.fx[j] ??= {};
                if (enabled) {
                  c.fx[j].mute = true;
                  delete c.fx[j].dead;
                  if (c.fx[j].zone === 'capo' || c.fx[j].zone === 'nut') delete c.fx[j].zone;
                } else {
                  delete c.fx[j].mute;
                }
              }
              if (!enabled && c.mode === 'mute') c.mode = 'pick';
            }
          }
        } else if (tech === 'buzz') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "buzz" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            c.fx ??= {}; c.fx[ts] ??= {};
            if (!enabled) {
              delete c.fx[ts].buzzMode;
            } else {
              const mode = ['auto', 'light', 'grit'].includes(op.value) ? op.value : 'auto';
              c.fx[ts].buzzMode = mode;
            }
          }
        } else if (tech === 'nh') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "nh" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            c.fx ??= {}; c.fx[ts] ??= {};
            const shift = Number.isFinite(c.fx[ts].capoShift) ? Math.round(c.fx[ts].capoShift) : 0;
            if (!enabled) {
              if (shift !== 0) {
                const destF = Math.round(c.f[ts] + shift);
                if (destF < 0 || destF > 36) {
                  techErr = `Cannot restore open harmonic with capoShift=${shift} to fret ${destF} (outside 0..36); update bar/track capo first.`;
                } else {
                  c.f[ts] = destF;
                  clearHarmonicFx(c.fx[ts]);
                }
              } else {
                clearHarmonicFx(c.fx[ts]);
              }
              if (!techErr && c.tapH && !Object.values(c.fx || {}).some(v => v?.tapH)) delete c.tapH;
            } else {
              const f = c.f[ts];
              const off = NH_OFFSETS[f];
              if (off == null) {
                techErr = `Natural harmonic requires a node fret (3/4/5/7/9/12/16/19), got fret ${f}.`;
              } else {
                const open = tuning[ts] + effCapos[ts] + shift;
                const candP = open + off;
                if (candP < 15 || candP > 127) {
                  techErr = `Natural harmonic pitch ${candP} out of valid MIDI range 15..127.`;
                } else {
                  c.fx[ts].pitch = candP;
                  c.fx[ts].harmonicType = 1;
                  c.fx[ts].touch = f;
                  delete c.fx[ts].verifyNode;
                  delete c.fx[ts].tapH;
                  delete c.fx[ts].beforeTH;
                  delete c.fx[ts].beforeAH;
                  delete c.fx[ts].wasNatural;
                  delete c.fx[ts].wasFrettedTH;
                  delete c.fx[ts].dead;
                  if (c.fx[ts].zone === 'capo' || c.fx[ts].zone === 'nut') delete c.fx[ts].zone;
                  if (typeof core.reconcileP2NoteFx === 'function') core.reconcileP2NoteFx(c.fx[ts]);
                  if (c.tapH && !Object.values(c.fx || {}).some(v => v?.tapH)) delete c.tapH;
                }
              }
            }
            if (!techErr) reconcileTechHarmSlideAt(ts);
          }
        } else if (tech === 'ah') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "ah" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            c.fx ??= {}; c.fx[ts] ??= {};
            const shift = Number.isFinite(c.fx[ts].capoShift) ? Math.round(c.fx[ts].capoShift) : 0;
            if (!enabled) {
              if (shift !== 0) {
                const destF = Math.round(c.f[ts] + shift);
                if (destF < 0 || destF > 36) {
                  techErr = `Cannot restore harmonic with capoShift=${shift} to fret ${destF} (outside 0..36); update bar/track capo first.`;
                } else {
                  c.f[ts] = destF;
                  clearHarmonicFx(c.fx[ts]);
                }
              } else {
                clearHarmonicFx(c.fx[ts]);
              }
              if (!techErr && c.tapH && !Object.values(c.fx || {}).some(v => v?.tapH)) delete c.tapH;
            } else {
              const nodeOff = parseHarmonicNodeOffset(op.value, core);
              const f = c.f[ts];
              const destFret = Math.round(f + shift);
              if (nodeOff == null) {
                techErr = `Invalid "ah" harmonic node offset: ${JSON.stringify(op.value)}. Expected 5, 7, 9, 12, or 19 (or "+5"/"+7"/"+9"/"+12"/"+19").`;
              } else if (destFret < 0 || destFret > 36) {
                techErr = `Cannot convert harmonic with capoShift=${shift} to A.H. at fret ${destFret} (outside 0..36); update bar/track capo first.`;
              } else if (destFret + nodeOff > 36) {
                techErr = `Artificial harmonic touch fret ${destFret + nodeOff} exceeds maximum 36 (fret ${destFret} + ${nodeOff}).`;
              } else {
                const semi = core.HARMONIC_NODE_SEMITONES[nodeOff] ?? 12;
                const open = tuning[ts] + effCapos[ts];
                c.f[ts] = destFret;
                c.fx[ts].pitch = open + destFret + semi;
                c.fx[ts].harmonicType = 2;
                if (nodeOff !== 12) c.fx[ts].touch = destFret + nodeOff;
                else delete c.fx[ts].touch;
                delete c.fx[ts].capoShift;
                delete c.fx[ts].verifyNode;
                delete c.fx[ts].tapH;
                delete c.fx[ts].beforeTH;
                delete c.fx[ts].wasNatural;
                delete c.fx[ts].wasFrettedTH;
                delete c.fx[ts].dead;
                if (c.fx[ts].zone === 'capo' || c.fx[ts].zone === 'nut') delete c.fx[ts].zone;
                if (typeof core.reconcileP2NoteFx === 'function') core.reconcileP2NoteFx(c.fx[ts]);
                if (c.tapH && !Object.values(c.fx || {}).some(v => v?.tapH)) delete c.tapH;
              }
            }
            if (!techErr) reconcileTechHarmSlideAt(ts);
          }
        } else if (tech === 'th') {
          const c = b.cols[tick];
          if (!c || !core.hasPitch(c)) {
            techErr = `Technique "th" requires at least one note at bar ${op.bar} tick ${tick}.`;
          } else {
            c.fx ??= {};
            const clearBeatRollAi = () => {
              delete c.roll;
              if (c.rollAutoDown) { c.mode = 'pick'; delete c.rollAutoDown; }
              if (b.annotations?.[tick]) {
                b.annotations[tick] = b.annotations[tick].replace(/小轮扫[2345]/g, '').trim();
                if (!b.annotations[tick]) delete b.annotations[tick];
              }
            };
            if (!enabled) {
              const offTargets = s != null ? [s] : [0, 1, 2, 3, 4, 5];
              if (s != null && c.tapH && !core.hasExplicitPerStringTapH(c)) {
                for (let j = 0; j < 6; j++) {
                  if (j === s || c.f[j] == null || c.fx?.[j]?.dead) continue;
                  if (c.fx?.[j]?.pitch != null || c.fx?.[j]?.harmonicType != null) {
                    c.fx[j] ??= {};
                    c.fx[j].tapH = true;
                  }
                }
                delete c.tapH;
              }
              for (const j of offTargets) {
                if (c.fx?.[j]?.tapH) {
                  const chk = canRestoreAiTapFx(c, j);
                  if (!chk.ok) { techErr = chk.error; break; }
                }
              }
              if (!techErr) {
                for (const j of offTargets) {
                  if (c.fx?.[j]?.tapH) {
                    restoreAiTapFx(c, j);
                    reconcileTechHarmSlideAt(j);
                  }
                }
                if (!Object.values(c.fx || {}).some(v => v?.tapH)) delete c.tapH;
                else if (s != null) delete c.tapH;
              }
            } else {
              const nodeOff = op.value !== undefined ? parseHarmonicNodeOffset(op.value, core) : null;
              if (op.value !== undefined && nodeOff == null) {
                techErr = `Invalid "th" harmonic node offset: ${JSON.stringify(op.value)}. Expected 5, 7, 9, 12, or 19 (or "+5"/"+7"/"+9"/"+12"/"+19").`;
              } else {
                const targets = s != null
                  ? [s]
                  : c.f.map((fv, j) => (fv != null && !c.fx[j]?.dead ? j : -1)).filter(j => j >= 0);
                if (!targets.length || (s != null && (c.f[s] == null || c.fx[s]?.dead))) {
                  techErr = 'Technique "th" requires a non-dead note on the target string.';
                } else {
                  for (const j of targets) {
                    const isOpenCanon = !!(c.fx[j]?.tapH && c.fx[j]?.beforeTH?.fret === 0);
                    const isActiveStoppedTH = !!(c.fx[j]?.tapH && c.fx[j]?.harmonicType === 2 && !isOpenCanon);
                    const fv = isOpenCanon ? 0 : c.f[j];
                    const willBeOpenTH = !isActiveStoppedTH && fv === 0;
                    const off = nodeOff ?? 12;
                    if (!willBeOpenTH && (op.value !== undefined || NH_OFFSETS[fv] == null || isActiveStoppedTH) && !(op.value === undefined && c.fx[j]?.harmonicType === 2)) {
                      const shiftJ = Number.isFinite(c.fx[j]?.capoShift) ? Math.round(c.fx[j].capoShift) : 0;
                      const destFv = Math.round(fv + shiftJ);
                      if (destFv < 0 || destFv > 36) {
                        techErr = `Cannot convert harmonic with capoShift=${shiftJ} to fretted T.H. at fret ${destFv} (outside 0..36); update bar/track capo first.`;
                        break;
                      }
                      if (destFv + off > 36) {
                        techErr = `Tapped harmonic touch fret ${destFv + off} exceeds maximum 36 (fret ${destFv} + ${off}).`;
                        break;
                      }
                    }
                  }
                  if (!techErr) {
                    const allNonDeadStrs = c.f.map((fv, j) => (fv != null && !c.fx[j]?.dead ? j : -1)).filter(j => j >= 0);
                    if (s == null || allNonDeadStrs.every(j => targets.includes(j) || c.fx[j]?.tapH)) c.tapH = true;
                    else delete c.tapH;
                    clearBeatRollAi();
                    delete c.tambora;
                    for (const j of targets) {
                      if (c.rightTap) core.migrateColumnRightTap(c, j);
                      if (c.fx[j]?.rightTap) delete c.fx[j].rightTap;
                      const isOpenCanon = !!(c.fx[j]?.tapH && c.fx[j]?.beforeTH?.fret === 0);
                      const isActiveStoppedTH = !!(c.fx[j]?.tapH && c.fx[j]?.harmonicType === 2 && !isOpenCanon);
                      const fv = isOpenCanon ? 0 : c.f[j];
                      const willBeOpenTH = !isActiveStoppedTH && fv === 0;
                      const capoShift = Number.isFinite(c.fx[j]?.capoShift) ? Math.round(c.fx[j].capoShift) : 0;
                      const open = tuning[j] + effCapos[j] + capoShift;
                      c.fx[j] ??= {};
                      delete c.fx[j].tremolo;
                      if (!c.fx[j].tapH && !Object.prototype.hasOwnProperty.call(c.fx[j], 'beforeTH')) {
                        if (c.fx[j].pitch != null) {
                          if (c.fx[j].harmonicType === 2) {
                            const prevOff = core.harmonicNodeOffset(c.fx[j], fv, open) || 12;
                            c.fx[j].beforeTH = { kind: 'ah', nodeOff: prevOff };
                          } else if (c.fx[j].harmonicType === 1) {
                            const willFoldToStopped = !willBeOpenTH && !(op.value === undefined && NH_OFFSETS[fv] != null);
                            c.fx[j].beforeTH = (capoShift !== 0 && willFoldToStopped)
                              ? { kind: 'nh', nodeFret: fv, capoShift, foldedFret: Math.round(fv + capoShift) }
                              : { kind: 'nh' };
                          } else {
                            c.fx[j].beforeTH = { kind: 'raw', semiAbove: c.fx[j].pitch - open, harmonicType: c.fx[j].harmonicType, touch: c.fx[j].touch };
                          }
                        } else if (fv === 0) {
                          c.fx[j].beforeTH = { kind: 'open', fret: 0 };
                        } else {
                          c.fx[j].beforeTH = null;
                        }
                      }
                      c.fx[j].wasNatural = c.fx[j].pitch != null;
                      c.fx[j].tapH = true;
                      delete c.fx[j].dead;
                      if (c.fx[j].zone === 'capo' || c.fx[j].zone === 'nut') delete c.fx[j].zone;
                      delete c.fx[j].snap;
                      if (willBeOpenTH) {
                        const off = nodeOff ?? 12;
                        const semi = core.HARMONIC_NODE_SEMITONES[off] ?? 12;
                        c.f[j] = off;
                        c.fx[j].pitch = open + semi;
                        c.fx[j].harmonicType = 1;
                        c.fx[j].touch = off;
                        delete c.fx[j].verifyNode;
                      } else if (op.value === undefined && c.fx[j].harmonicType === 2 && c.fx[j].pitch != null) {
                        // Preserve existing artificial harmonic pitch and node offset!
                      } else if (op.value === undefined && NH_OFFSETS[fv] != null && c.fx[j].harmonicType !== 2) {
                        c.fx[j].pitch = open + NH_OFFSETS[fv];
                        c.fx[j].harmonicType = 1;
                        c.fx[j].touch = fv;
                        delete c.fx[j].verifyNode;
                      } else {
                        const off = nodeOff ?? 12;
                        const semi = core.HARMONIC_NODE_SEMITONES[off] ?? 12;
                        const destFv = Math.round(fv + capoShift);
                        if (capoShift !== 0 && c.fx[j].beforeTH && typeof c.fx[j].beforeTH === 'object' && c.fx[j].beforeTH.kind === 'nh' && c.fx[j].beforeTH.nodeFret === undefined) {
                          c.fx[j].beforeTH = { kind: 'nh', nodeFret: fv, capoShift, foldedFret: destFv };
                        }
                        c.f[j] = destFv;
                        c.fx[j].pitch = (tuning[j] + effCapos[j]) + destFv + semi;
                        c.fx[j].harmonicType = 2;
                        delete c.fx[j].capoShift;
                        delete c.fx[j].verifyNode;
                        if (off !== 12) c.fx[j].touch = destFv + off;
                        else delete c.fx[j].touch;
                      }
                      reconcileTechHarmSlideAt(j);
                    }
                  }
                }
              }
            }
          }
        } else if (tech === 'letRing') {
          const c = b.cols[tick];
          if (!c || !core.hasPitch(c)) {
            techErr = `Technique "letRing" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            const targets = s != null ? [s] : c.f.map((v, j) => (v != null ? j : -1)).filter(j => j >= 0);
            if (s != null && c.f[s] == null) {
              techErr = `No note on string ${s} at bar ${op.bar} tick ${tick}.`;
            } else {
              c.fx ??= {};
              for (const j of targets) {
                c.fx[j] ??= {};
                if (enabled) {
                  delete c.fx[j].len;
                  c.fx[j].writtenRing = true;
                  c.fx[j].naturalLength = true;
                  c.fx[j].hold = 'hold';
                } else {
                  delete c.fx[j].writtenRing;
                  delete c.fx[j].naturalLength;
                  if (c.fx[j].hold === 'hold') delete c.fx[j].hold;
                }
              }
            }
          }
        } else if (tech === 'ras') {
          const c = b.cols[tick];
          if (!enabled) {
            if (c) {
              delete c.roll;
              if (c.rollAutoDown) { c.mode = 'pick'; delete c.rollAutoDown; }
              if (b.annotations?.[tick]) {
                b.annotations[tick] = b.annotations[tick].replace(/小轮扫[2345]/g, '').trim();
                if (!b.annotations[tick]) delete b.annotations[tick];
              }
            }
          } else {
            const pitched = c ? c.f.filter((v, j) => v != null && !c.fx?.[j]?.dead).length : 0;
            if (!c || pitched < 2) {
              techErr = 'Technique "ras" requires at least 2 pitched strings in the beat.';
            } else {
              const rawRolls = op.value === undefined || op.value === true ? 2 : op.value;
              if (!Number.isInteger(rawRolls) || rawRolls < 2 || rawRolls > 5) {
                techErr = `Invalid "ras" pass count: ${JSON.stringify(op.value)}. Expected integer 2, 3, 4, or 5.`;
              } else {
                for (let j = 0; j < 6; j++) {
                  if (c.fx?.[j]?.tapH) {
                    const chk = canRestoreAiTapFx(c, j);
                    if (!chk.ok) { techErr = chk.error; break; }
                  }
                }
                if (!techErr) {
                  const rolls = rawRolls;
                  c.roll = rolls;
                  if (c.mode === 'pick') { c.mode = 'down'; c.rollAutoDown = true; }
                  c.am = false;
                  delete c.tapH;
                  c.slap = false;
                  delete c.tambora;
                  delete c.arpeggio;
                  delete c.spread;
                  delete c.brushTicks;
                  for (let j = 0; j < 6; j++) {
                    const fxObj = c.fx?.[j];
                    if (!fxObj) continue;
                    delete fxObj.tremolo;
                    if (fxObj.tapH) {
                      restoreAiTapFx(c, j);
                      reconcileTechHarmSlideAt(j);
                    }
                  }
                  b.annotations ??= {};
                  const cleaned = (b.annotations[tick] || '').replace(/小轮扫[2345]/g, '').trim();
                  b.annotations[tick] = (cleaned + ' 小轮扫' + rolls).trim();
                }
              }
            }
          }
        } else if (tech === 'tambora') {
          const c = b.cols[tick];
          if (!enabled) {
            if (c) delete c.tambora;
          } else {
            const pitched = c ? c.f.filter((v, j) => v != null && !c.fx?.[j]?.dead).length : 0;
            if (!c || pitched < 1) {
              techErr = `Technique "tambora" requires at least 1 pitched note at bar ${op.bar} tick ${tick}.`;
            } else {
              for (let j = 0; j < 6; j++) {
                if (c.fx?.[j]?.tapH) {
                  const chk = canRestoreAiTapFx(c, j);
                  if (!chk.ok) { techErr = chk.error; break; }
                }
              }
              if (!techErr) {
                c.tambora = true;
                c.mode = 'pick';
                c.am = false;
                delete c.tapH;
                c.slap = false;
                delete c.boardSlap;
                delete c.returnStyle;
                delete c.glance;
                delete c.nearBridge;
                delete c.muteHigh;
                delete c.roll;
                delete c.arpeggio;
                delete c.spread;
                delete c.brushTicks;
                for (let j = 0; j < 6; j++) {
                  const fxObj = c.fx?.[j];
                  if (!fxObj) continue;
                  delete fxObj.tremolo;
                  if (fxObj.tapH) {
                    restoreAiTapFx(c, j);
                    reconcileTechHarmSlideAt(j);
                  }
                }
                if (b.annotations?.[tick]) {
                  b.annotations[tick] = b.annotations[tick].replace(/小轮扫[2345]/g, '').trim();
                  if (!b.annotations[tick]) delete b.annotations[tick];
                }
              }
            }
          }
        } else if (tech === 'tremolo') {
          const c = b.cols[tick];
          if (!c || !core.hasPitch(c)) {
            techErr = `Technique "tremolo" requires at least one note at bar ${op.bar} tick ${tick}.`;
          } else {
            const targets = s != null
              ? [s]
              : c.f.map((v, j) => (v != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
            if (!targets.length || (s != null && (c.f[s] == null || c.fx?.[s]?.dead))) {
              techErr = `No non-dead note on target string at bar ${op.bar} tick ${tick}.`;
            } else if (!enabled) {
              c.fx ??= {};
              for (const j of targets) {
                if (c.fx[j]) delete c.fx[j].tremolo;
              }
            } else {
              const v = op.value;
              const marks = (v === undefined || v === true) ? 3
                : (v === 1 || v === '8th' || v === '8') ? 1
                : (v === 2 || v === '16th' || v === '16') ? 2
                : (v === 3 || v === '32nd' || v === '32') ? 3
                : null;
              if (marks == null) {
                techErr = `Invalid "tremolo" value: ${JSON.stringify(op.value)}. Expected 1|2|3 or "8th"|"16th"|"32nd".`;
              } else {
                for (const j of targets) {
                  if (c.fx?.[j]?.tapH) {
                    const chk = canRestoreAiTapFx(c, j);
                    if (!chk.ok) { techErr = chk.error; break; }
                  }
                }
                if (!techErr) {
                  delete c.tambora;
                  delete c.roll;
                  if (c.rollAutoDown) { c.mode = 'pick'; delete c.rollAutoDown; }
                  if (b.annotations?.[tick]) {
                    b.annotations[tick] = b.annotations[tick].replace(/小轮扫[2345]/g, '').trim();
                    if (!b.annotations[tick]) delete b.annotations[tick];
                  }
                  c.fx ??= {};
                  for (const j of targets) {
                    c.fx[j] ??= {};
                    if (c.fx[j].tapH) {
                      restoreAiTapFx(c, j);
                      reconcileTechHarmSlideAt(j);
                    }
                    c.fx[j].tremolo = marks;
                    delete c.fx[j].dead;
                    if (c.fx[j].zone === 'capo' || c.fx[j].zone === 'nut') delete c.fx[j].zone;
                    delete c.fx[j].snap;
                  }
                  if (c.tapH && !Object.values(c.fx).some(v => v?.tapH)) delete c.tapH;
                }
              }
            }
          }
        } else if (tech === 'down' || tech === 'up') {
          const c = b.cols[tick];
          if (!enabled) {
            if (c && c.mode === tech) {
              c.mode = 'pick';
              delete c.roll;
              delete c.rollAutoDown;
              if (b.annotations?.[tick]) {
                b.annotations[tick] = b.annotations[tick].replace(/小轮扫[2345]/g, '').trim();
                if (!b.annotations[tick]) delete b.annotations[tick];
              }
            }
          } else {
            const col = (b.cols[tick] ??= core.column(tech, 76));
            col.mode = tech;
            delete col.rollAutoDown;
            col.am = false;
            col.slap = false;
            delete col.tambora;
            delete col.boardSlap;
            delete col.returnStyle;
            delete col.arpeggio;
            delete col.spread;
            delete col.brushTicks;
          }
        } else if (tech === 'am' || tech === 'amDown' || tech === 'amUp') {
          const c = b.cols[tick];
          if (!enabled) {
            if (c) {
              c.am = false;
              if ((tech === 'amDown' && c.mode === 'down') || (tech === 'amUp' && c.mode === 'up')) c.mode = 'pick';
              delete c.glance; delete c.nearBridge; delete c.muteHigh;
            }
          } else if (!c || !core.hasPitch(c)) {
            techErr = `Technique "${tech}" requires at least one note at bar ${op.bar} tick ${tick}.`;
          } else if (op.value !== undefined && (typeof op.value !== 'object' || op.value === null || Array.isArray(op.value))) {
            techErr = `Technique "${tech}" value must be an object of boolean modifiers (glance/nearBridge/muteHigh).`;
          } else {
            if (op.value) {
              const allowedAmKeys = new Set(['glance', 'nearBridge', 'muteHigh']);
              for (const mk of Object.keys(op.value)) {
                if (!allowedAmKeys.has(mk)) {
                  techErr = `Technique "${tech}" has unknown modifier "${mk}".`;
                  break;
                }
                if (op.value[mk] !== undefined && typeof op.value[mk] !== 'boolean') {
                  techErr = `Technique "${tech}" modifier "${mk}" must be a boolean.`;
                  break;
                }
              }
            }
            if (!techErr) {
              if (c.mode === 'mute') {
                c.fx ??= {};
                for (let j = 0; j < 6; j++) {
                  if (c.f[j] != null && !c.fx[j]?.dead) {
                    c.fx[j] ??= {};
                    c.fx[j].mute = true;
                  }
                }
              }
              c.am = true;
              c.mode = tech === 'amDown' ? 'down' : tech === 'amUp' ? 'up' : 'pick';
              c.slap = false;
              c.thumb = false;
              delete c.tambora;
              delete c.boardSlap;
              delete c.returnStyle;
              delete c.roll;
              if (b.annotations?.[tick]) {
                b.annotations[tick] = b.annotations[tick].replace(/小轮扫[2345]/g, '').trim();
                if (!b.annotations[tick]) delete b.annotations[tick];
              }
              delete c.arpeggio;
              delete c.spread;
              delete c.brushTicks;
              if (op.value) {
                if (op.value.glance !== undefined) c.glance = op.value.glance;
                if (op.value.nearBridge !== undefined) c.nearBridge = op.value.nearBridge;
                if (op.value.muteHigh !== undefined) c.muteHigh = op.value.muteHigh;
              }
            }
          }
        } else if (tech === 'bend') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "bend" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            c.fx ??= {}; c.fx[ts] ??= {};
            if (!enabled) {
              delete c.fx[ts].bend;
            } else if (op.value === undefined) {
              c.fx[ts].bend = [[0, 0], [0.45, 200], [1, 200]];
              if (c.fx[ts].zone === 'capo' || c.fx[ts].zone === 'nut') delete c.fx[ts].zone;
            } else if (typeof op.value === 'number') {
              if (!Number.isFinite(op.value) || op.value < -12 || op.value > 12 || op.value === 0) {
                techErr = 'Technique "bend" numeric value must be non-zero semitones in [-12, 12].';
              } else {
                const cents = Math.round(op.value * 100);
                c.fx[ts].bend = [[0, 0], [0.45, cents], [1, cents]];
                if (c.fx[ts].zone === 'capo' || c.fx[ts].zone === 'nut') delete c.fx[ts].zone;
              }
            } else if (Array.isArray(op.value)) {
              if (op.value.length < 2 || op.value.length > 200) {
                techErr = 'Technique "bend" curve must contain between 2 and 200 [x, cents] points.';
              } else {
                const pts = [];
                let prevT = -1;
                for (const pt of op.value) {
                  if (!Array.isArray(pt) || pt.length !== 2 || typeof pt[0] !== 'number' || typeof pt[1] !== 'number' ||
                      !Number.isFinite(pt[0]) || !Number.isFinite(pt[1]) ||
                      pt[0] < 0 || pt[0] > 1 || pt[0] < prevT || pt[1] < -4800 || pt[1] > 4800) {
                    techErr = 'Technique "bend" points must be ordered 2-element [t in 0..1, cents in -4800..4800].';
                    break;
                  }
                  prevT = pt[0];
                  pts.push([pt[0], pt[1]]);
                }
                if (!techErr) {
                  c.fx[ts].bend = pts;
                  if (c.fx[ts].zone === 'capo' || c.fx[ts].zone === 'nut') delete c.fx[ts].zone;
                }
              }
            } else {
              techErr = 'Technique "bend" value must be a semitone number or an array of [t, cents] points.';
            }
          }
        } else if (tech === 'grace') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "grace" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            c.fx ??= {}; c.fx[ts] ??= {};
            if (!enabled) {
              delete c.fx[ts].grace;
            } else {
              const v = op.value;
              let rawFret, kind = 'hp', durTicks = 120, placement;
              if (v === undefined) {
                rawFret = Math.max(0, c.f[ts] - 2);
              } else if (typeof v === 'number') {
                rawFret = v;
              } else if (v && typeof v === 'object' && !Array.isArray(v)) {
                const allowedGraceKeys = new Set(['fret', 'kind', 'durTicks', 'placement']);
                for (const gk of Object.keys(v)) {
                  if (!allowedGraceKeys.has(gk)) {
                    techErr = `Technique "grace" has unknown field "${gk}".`;
                    break;
                  }
                }
                rawFret = v.fret;
                if (!techErr && v.kind !== undefined) {
                  if (typeof v.kind !== 'string' || !['hp', 'slide', 'pluck'].includes(v.kind)) {
                    techErr = `Technique "grace" kind must be "hp", "slide", or "pluck".`;
                  } else {
                    kind = v.kind;
                  }
                }
                if (!techErr && v.durTicks !== undefined) {
                  if (typeof v.durTicks !== 'number' || !Number.isFinite(v.durTicks) || v.durTicks < 30 || v.durTicks > 480) {
                    techErr = 'Technique "grace" durTicks must be a finite number in 30..480.';
                  } else {
                    durTicks = Math.round(v.durTicks);
                  }
                }
                if (!techErr && v.placement !== undefined) {
                  if (typeof v.placement !== 'string' || !['beforeBeat', 'onBeat'].includes(v.placement)) {
                    techErr = 'Technique "grace" placement must be "beforeBeat" or "onBeat".';
                  } else {
                    placement = v.placement;
                  }
                }
              } else {
                techErr = 'Technique "grace" value must be an integer fret or { fret, kind, durTicks }.';
              }
              if (!techErr && (!Number.isInteger(rawFret) || rawFret < 0 || rawFret > 36)) {
                techErr = `Technique "grace" requires integer fret 0..36.`;
              }
              if (!techErr) {
                const curNode = getNoteNode(bars, br.barIdx, tick, ts);
                if (curNode) {
                  const prevNode = findNearbyNote(bars, curNode, -1);
                  if (prevNode && !prevNode.fx.exit) dropLinkBetween(prevNode, curNode);
                }
                delete c.fx[ts].glideIn;
                if (c.fx[ts].link === 'hammer' || c.fx[ts].link === 'pull') {
                  delete c.fx[ts].link;
                  delete c.fx[ts].legato;
                }
                c.fx[ts].grace = { fret: rawFret, kind, durTicks, ...(placement ? { placement } : {}) };
              }
            }
          }
        } else if (tech === 'lht') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "lht" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            c.fx ??= {}; c.fx[ts] ??= {};
            if (!enabled) {
              if (c.fx[ts].link === 'tap') { delete c.fx[ts].link; delete c.fx[ts].legato; }
            } else {
              if (c.rightTap) core.migrateColumnRightTap(c, ts);
              delete c.fx[ts].rightTap;
              c.fx[ts].link = 'tap';
              c.fx[ts].legato = true;
              delete c.fx[ts].dead;
              if (c.fx[ts].zone === 'capo' || c.fx[ts].zone === 'nut') delete c.fx[ts].zone;
            }
          }
        } else if (tech === 'rht') {
          const c = b.cols[tick];
          if (s != null) {
            if (!enabled) {
              if (c) {
                if (c.rightTap) core.migrateColumnRightTap(c, s);
                if (c.fx?.[s]) delete c.fx[s].rightTap;
              }
            } else if (!c || c.f?.[s] == null || c.fx?.[s]?.dead) {
              techErr = `Technique "rht" requires a non-dead note on string ${s} at bar ${op.bar} tick ${tick}.`;
            } else if (c.fx?.[s]?.pitch != null || c.fx?.[s]?.harmonicType != null || c.fx?.[s]?.tapH) {
              techErr = `Technique "rht" cannot be applied to a harmonic note on string ${s}; use "th" instead.`;
            } else {
              if (c.rightTap) core.migrateColumnRightTap(c);
              c.fx ??= {}; c.fx[s] ??= {};
              c.fx[s].rightTap = true;
              if (c.fx[s].link === 'tap') { delete c.fx[s].link; delete c.fx[s].legato; }
              if (c.fx[s].zone === 'capo' || c.fx[s].zone === 'nut') delete c.fx[s].zone;
            }
          } else {
            if (!enabled) {
              if (c) {
                delete c.rightTap;
                if (c.fx) for (let j = 0; j < 6; j++) if (c.fx[j]?.rightTap != null) delete c.fx[j].rightTap;
              }
            } else if (!c || !core.hasPitch(c)) {
              techErr = `Technique "rht" requires a note at bar ${op.bar} tick ${tick}.`;
            } else {
              c.rightTap = true;
              if (c.fx) for (let j = 0; j < 6; j++) if (c.fx[j]?.rightTap != null) delete c.fx[j].rightTap;
            }
          }
        } else if (tech === 'wideVib' || tech === 'neckVib') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "${tech}" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            c.fx ??= {}; c.fx[ts] ??= {};
            if (!enabled) {
              if (tech === 'wideVib') {
                delete c.fx[ts].wideVib;
                delete c.fx[ts].vib;
              } else {
                delete c.neckVib;
                for (const fxObj of Object.values(c.fx || {})) delete fxObj.neckVib;
              }
            } else if (tech === 'wideVib') {
              c.fx[ts].wideVib = true;
              c.fx[ts].vib = true;
              if (c.fx[ts].zone === 'capo' || c.fx[ts].zone === 'nut') delete c.fx[ts].zone;
              delete c.neckVib;
              for (const fxObj of Object.values(c.fx || {})) delete fxObj.neckVib;
            } else {
              delete c.fx[ts].vib;
              delete c.fx[ts].wideVib;
              c.neckVib = true;
              c.fx[ts].neckVib = true;
            }
          }
        } else if (tech === 'staccato' || tech === 'accent' || tech === 'heavyAccent' || tech === 'ghost') {
          const c = b.cols[tick];
          if (!c || !core.hasPitch(c)) {
            techErr = `Technique "${tech}" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            const targets = s != null ? [s] : c.f.map((v, j) => (v != null ? j : -1)).filter(j => j >= 0);
            if (s != null && c.f[s] == null) {
              techErr = `No note on string ${s} at bar ${op.bar} tick ${tick}.`;
            } else {
              c.fx ??= {};
              for (const j of targets) {
                c.fx[j] ??= {};
                if (tech === 'staccato') {
                  if (enabled) c.fx[j].short = true; else delete c.fx[j].short;
                } else if (!enabled) {
                  const curA = c.fx[j].accent || 0;
                  if (tech === 'ghost') {
                    if (curA < -5) delete c.fx[j].accent;
                  } else if (tech === 'heavyAccent') {
                    if (curA >= 20) delete c.fx[j].accent;
                  } else {
                    if (curA > 5) delete c.fx[j].accent;
                  }
                } else if (tech === 'heavyAccent') {
                  c.fx[j].accent = 24;
                } else if (tech === 'accent') {
                  c.fx[j].accent = 14;
                } else {
                  c.fx[j].accent = -14;
                }
              }
            }
          }
        } else if (tech === 'catchBrush' || tech === 'clearTop') {
          const c = b.cols[tick];
          if (!enabled) {
            if (c) delete c[tech];
          } else if (!c || !core.hasPitch(c)) {
            techErr = `Technique "${tech}" requires a note at bar ${op.bar} tick ${tick}.`;
          } else {
            c[tech] = true;
          }
        } else if (tech === 'arpeggioDown' || tech === 'arpeggioUp') {
          const c = b.cols[tick];
          const dir = tech === 'arpeggioUp' ? 'up' : 'down';
          if (!enabled) {
            if (c && c.arpeggio === dir) {
              delete c.arpeggio;
              delete c.spread;
              delete c.brushTicks;
              if (c.mode === dir) c.mode = 'pick';
            }
          } else {
            const pitched = c ? c.f.filter((v, j) => v != null && !c.fx?.[j]?.dead).length : 0;
            if (!c || pitched < 2) {
              techErr = `Technique "${tech}" requires at least 2 pitched strings in the beat.`;
            } else {
              c.arpeggio = dir;
              c.mode = 'pick';
              c.am = false;
              delete c.tambora;
              delete c.glance;
              delete c.nearBridge;
              delete c.muteHigh;
              delete c.roll;
              if (b.annotations?.[tick]) {
                b.annotations[tick] = b.annotations[tick].replace(/小轮扫[2345]/g, '').trim();
                if (!b.annotations[tick]) delete b.annotations[tick];
              }
              delete c.spread;
              delete c.brushTicks;
            }
          }
        } else if (tech === 'ta') {
          if (!enabled) {
            const c = b.cols[tick];
            if (c) {
              delete c.thumb;
              if (c.fx?.[5]?.thumbAdded) {
                delete c.fx[5];
                c.f[5] = null;
                if (!core.hasPitch(c)) delete b.cols[tick];
              }
            }
          } else {
            const c = (b.cols[tick] ??= core.column('pick', 76));
            c.fx ??= {};
            if (c.f[5] == null) {
              c.f[5] = 0;
              c.fx[5] = { len: Math.min(480, b.len - tick), dead: true, thumbAdded: true };
            }
            c.thumb = true;
            if (!core.beatAt(b, tick)) core.writeBeat(b, tick, Math.min(480, b.len - tick), false);
          }
        } else if (tech === 'boardSlap' || tech === 'lightMute') {
          const isBoard = tech === 'boardSlap';
          const old = b.cols[tick];
          if (!enabled) {
            if (old) {
              if (isBoard) { delete old.boardSlap; old.slap = false; }
              else { delete old.returnStyle; }
              if (old.autoDeadStroke && core.isDeadStroke(old)) delete b.cols[tick];
            }
          } else {
            const c = (b.cols[tick] ??= core.column(isBoard ? 'pick' : 'up', isBoard ? 82 : 63));
            if (!core.hasPitch(c)) {
              c.f = [null, null, null, 0, 0, 0];
              c.autoDeadStroke = true;
            }
            c.fx ??= {};
            delete c.roll;
            delete c.tambora;
            for (let j = 0; j < 6; j++) {
              if (c.f[j] != null) {
                c.fx[j] ??= { len: Math.min(480, b.len - tick) };
                c.fx[j].dead = true;
                delete c.fx[j].mute;
                if (typeof core.reconcileP2NoteFx === 'function') core.reconcileP2NoteFx(c.fx[j]);
              }
            }
            c.slap = isBoard;
            c.boardSlap = isBoard;
            c.mode = isBoard ? 'pick' : (c.mode === 'down' ? 'down' : 'up');
            if (isBoard) delete c.returnStyle;
            else c.returnStyle = 'light';
            if (!core.beatAt(b, tick)) core.writeBeat(b, tick, Math.min(480, b.len - tick), false);
          }
        } else if (tech === 'snap') {
          const c = b.cols[tick];
          if (!c || !core.hasPitch(c)) {
            techErr = `Technique "snap" requires at least one note at bar ${op.bar} tick ${tick}.`;
          } else {
            const targets = s != null
              ? [s]
              : c.f.map((v, j) => (v != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
            if (!targets.length || (s != null && (c.f[s] == null || c.fx?.[s]?.dead))) {
              techErr = `No non-dead note on target string for "snap" at bar ${op.bar} tick ${tick}.`;
            } else if (!enabled) {
              c.fx ??= {};
              for (const j of targets) {
                if (c.fx[j]) delete c.fx[j].snap;
              }
            } else {
              for (const j of targets) {
                if (c.fx?.[j]?.tapH) {
                  const chk = canRestoreAiTapFx(c, j);
                  if (!chk.ok) { techErr = chk.error; break; }
                }
              }
              if (!techErr) {
                c.fx ??= {};
                for (const j of targets) {
                  c.fx[j] ??= {};
                  if (c.fx[j].tapH) {
                    restoreAiTapFx(c, j);
                    reconcileTechHarmSlideAt(j);
                  }
                  clearHarmonicFx(c.fx[j]);
                  delete c.fx[j].tremolo;
                  if (c.fx[j].zone === 'capo' || c.fx[j].zone === 'nut') delete c.fx[j].zone;
                  c.fx[j].snap = true;
                  reconcileTechHarmSlideAt(j);
                }
                if (c.tapH && !Object.values(c.fx).some(v => v?.tapH)) delete c.tapH;
              }
            }
          }
        } else if (tech === 'nailClick') {
          const c = b.cols[tick];
          if (!c || !core.hasPitch(c)) {
            techErr = `Technique "nailClick" requires at least one note at bar ${op.bar} tick ${tick}.`;
          } else {
            const targets = s != null
              ? [s]
              : c.f.map((v, j) => (v != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
            if (!targets.length || (s != null && (c.f[s] == null || c.fx?.[s]?.dead))) {
              techErr = `No non-dead note on target string for "nailClick" at bar ${op.bar} tick ${tick}.`;
            } else {
              c.fx ??= {};
              for (const j of targets) {
                c.fx[j] ??= {};
                if (enabled) c.fx[j].nailClick = true;
                else delete c.fx[j].nailClick;
              }
            }
          }
        } else if (tech === 'zone') {
          const c = b.cols[tick];
          if (!c || !core.hasPitch(c)) {
            techErr = `Technique "zone" requires at least one note at bar ${op.bar} tick ${tick}.`;
          } else {
            const targets = s != null
              ? [s]
              : c.f.map((v, j) => (v != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
            if (!targets.length || (s != null && (c.f[s] == null || c.fx?.[s]?.dead))) {
              techErr = `No non-dead note on target string for "zone" at bar ${op.bar} tick ${tick}.`;
            } else if (!enabled || op.value === null || op.value === 'normal') {
              c.fx ??= {};
              for (const j of targets) {
                if (c.fx[j]) delete c.fx[j].zone;
              }
            } else {
              const z = (op.value === undefined || op.value === true) ? 'bridge' : op.value;
              if (!VALID_PLUCK_ZONES.has(z)) {
                techErr = `Invalid "zone" value: ${JSON.stringify(op.value)}. Expected "tasto", "bridge", "capo", or "nut".`;
              } else {
                const isChime = z === 'capo' || z === 'nut';
                if (isChime) {
                  for (const j of targets) {
                    if (c.fx?.[j]?.tapH) {
                      const chk = canRestoreAiTapFx(c, j);
                      if (!chk.ok) { techErr = chk.error; break; }
                    }
                  }
                }
                if (!techErr) {
                  if (isChime && c.mode === 'mute' && typeof core.migrateColumnMuteForChimes === 'function') {
                    core.migrateColumnMuteForChimes(c, targets);
                  }
                  c.fx ??= {};
                  for (const j of targets) {
                    c.fx[j] ??= {};
                    if (isChime) {
                      if (c.fx[j].tapH) restoreAiTapFx(c, j);
                      unlinkStringNote(bars, br.barIdx, tick, j);
                    }
                    c.fx[j].zone = z;
                    if (typeof core.reconcileP2NoteFx === 'function') core.reconcileP2NoteFx(c.fx[j]);
                  }
                  if (c.tapH && !Object.values(c.fx).some(v => v?.tapH)) delete c.tapH;
                }
              }
            }
          }
        } else if (tech === 'golpe' || tech === 'bodyBrush' || tech === 'scrape' || tech === 'choke') {
          const canonKind = tech === 'bodyBrush' ? 'brush' : tech;
          if (!enabled) {
            const others = (b.sfx || []).filter(se => se[0] === tick && se[1] !== canonKind);
            core.replaceSfxAt(b, tick, others, Math.min(480, b.len - tick));
          } else {
            let vel = canonKind === 'golpe' ? 84 : canonKind === 'choke' ? 78 : 74;
            let arg = 0;
            let durTicks = (canonKind === 'brush' || canonKind === 'scrape')
              ? Math.min(core.beatAt(b, tick)?.len || 480, b.len - tick)
              : 0;
            const v = op.value;
            if (v !== undefined && v !== true) {
              if (typeof v === 'string') {
                if (canonKind === 'golpe') {
                  if (v === 'thumb' || v === 'up') arg = 1;
                  else if (v === 'finger' || v === 'down') arg = 0;
                  else techErr = `Invalid "golpe" value: "${v}". Expected "finger" or "thumb".`;
                } else if (canonKind === 'scrape') {
                  if (v === 'up') arg = 1;
                  else if (v === 'down') arg = 0;
                  else techErr = `Invalid "scrape" value: "${v}". Expected "down" or "up".`;
                } else {
                  techErr = `Invalid "${tech}" string value: "${v}".`;
                }
              } else if (typeof v === 'number' && Number.isFinite(v)) {
                if (canonKind === 'brush' || canonKind === 'scrape') {
                  if (v < 60 || v > 15360) techErr = `Invalid "${tech}" durTicks: ${v}. Expected 60..15360.`;
                  else durTicks = Math.round(v);
                } else {
                  if (v < 1 || v > 127) techErr = `Invalid "${tech}" velocity: ${v}. Expected 1..127.`;
                  else vel = Math.round(v);
                }
              } else if (v && typeof v === 'object' && !Array.isArray(v)) {
                if (v.velocity !== undefined) {
                  if (!Number.isFinite(v.velocity) || v.velocity < 1 || v.velocity > 127) {
                    techErr = `Invalid "${tech}" velocity: ${v.velocity}. Expected 1..127.`;
                  } else vel = Math.round(v.velocity);
                }
                if (!techErr && canonKind === 'golpe') {
                  if (v.stroke !== undefined) {
                    if (v.stroke === 'thumb') arg = 1;
                    else if (v.stroke === 'finger') arg = 0;
                    else techErr = `Invalid "golpe" stroke: ${JSON.stringify(v.stroke)}. Expected "finger" or "thumb".`;
                  } else if (v.arg !== undefined) {
                    if (v.arg !== 0 && v.arg !== 1) techErr = `Invalid "golpe" arg: ${v.arg}. Expected 0 or 1.`;
                    else arg = v.arg;
                  }
                }
                if (!techErr && canonKind === 'scrape') {
                  if (v.direction !== undefined) {
                    if (v.direction === 'up') arg = 1;
                    else if (v.direction === 'down') arg = 0;
                    else techErr = `Invalid "scrape" direction: ${JSON.stringify(v.direction)}. Expected "down" or "up".`;
                  } else if (v.arg !== undefined) {
                    if (v.arg !== 0 && v.arg !== 1) techErr = `Invalid "scrape" arg: ${v.arg}. Expected 0 or 1.`;
                    else arg = v.arg;
                  }
                }
                if (!techErr && (canonKind === 'brush' || canonKind === 'scrape') && v.durTicks !== undefined) {
                  if (!Number.isFinite(v.durTicks) || v.durTicks < 60 || v.durTicks > 15360) {
                    techErr = `Invalid "${tech}" durTicks: ${v.durTicks}. Expected 60..15360.`;
                  } else durTicks = Math.round(v.durTicks);
                }
              } else {
                techErr = `Invalid "${tech}" value: ${JSON.stringify(v)}.`;
              }
            }
            if (!techErr) {
              const othersAtTick = (b.sfx || []).filter(se => se[0] === tick && se[1] !== canonKind);
              othersAtTick.push([tick, canonKind, vel, arg, durTicks]);
              core.replaceSfxAt(b, tick, othersAtTick, Math.min(480, b.len - tick));
            }
          }
        } else if (tech === 'rhFinger') {
          const c = b.cols[tick];
          if (!c || !core.hasPitch(c)) {
            techErr = `Technique "rhFinger" requires at least one note at bar ${op.bar} tick ${tick}.`;
          } else {
            const targets = s != null
              ? [s]
              : c.f.map((v, j) => (v != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
            if (!targets.length || (s != null && (c.f[s] == null || c.fx?.[s]?.dead))) {
              techErr = `No non-dead note on target string for "rhFinger" at bar ${op.bar} tick ${tick}.`;
            } else if (!enabled || op.value === null || op.value === '') {
              c.fx ??= {};
              for (const j of targets) {
                if (c.fx[j]) delete c.fx[j].rhFinger;
              }
            } else {
              const rhChk = parseRhFingerInput(op.value, core);
              if (!rhChk.ok) {
                techErr = rhChk.error;
              } else {
                c.fx ??= {};
                for (const j of targets) {
                  c.fx[j] ??= {};
                  c.fx[j].rhFinger = rhChk.value;
                }
              }
            }
          }
        } else if (tech === 'autoPerc') {
          const c = b.cols[tick];
          if (!c || !core.hasPitch(c)) {
            techErr = `Technique "autoPerc" requires at least one note at bar ${op.bar} tick ${tick}.`;
          } else if (!enabled || op.value === null) {
            delete c.autoPerc;
          } else {
            const rawVal = op.value === undefined ? 0 : op.value;
            const chk = validateAutoPercInput(rawVal);
            if (!chk.ok) {
              techErr = chk.error;
            } else if (chk.clear) {
              delete c.autoPerc;
            } else {
              c.autoPerc = chk.value;
            }
          }
        }

        if (techErr) { fail(idx, techErr); break; }
        applied++;
        break;
      }

      case 'set_hit': {
        const br = resolveOpBar(op, bars);
        if (br.error) { fail(idx, br.error); break; }
        const tk = resolveOpTick(op, br.barObj);
        if (tk.error) { fail(idx, tk.error); break; }

        const kind = op.kind;
        if (!VALID_HIT_KINDS.has(kind)) {
          fail(idx, `Invalid hit kind: "${kind}". Expected pm|body|tap|slap|none.`);
          break;
        }
        const b = br.barObj;
        const tick = tk.tick;
        b.hits = (b.hits || []).filter(h => h[0] !== tick);

        if (kind !== 'none') {
          const vel = op.velocity !== undefined
            ? Number(op.velocity)
            : (kind === 'pm' ? 78 : kind === 'slap' ? 68 : kind === 'tap' ? 58 : 72);
          const spot = op.spot !== undefined
            ? Number(op.spot)
            : (kind === 'pm' ? 2 : kind === 'slap' || kind === 'tap' ? 3 : 0);
          const hand = op.hand !== undefined
            ? Number(op.hand)
            : (kind === 'pm' ? 0 : kind === 'tap' ? 2 : 1);

          if (!Number.isFinite(vel) || vel < 1 || vel > 127) {
            fail(idx, `Invalid hit velocity: ${op.velocity}. Expected 1..127.`);
            break;
          }
          if (!Number.isInteger(spot) || spot < 0 || spot > 4) {
            fail(idx, `Invalid hit spot: ${op.spot}. Expected integer 0..4.`);
            break;
          }
          if (!Number.isInteger(hand) || hand < 0 || hand > 4) {
            fail(idx, `Invalid hit hand: ${op.hand}. Expected integer 0..4.`);
            break;
          }
          const parsedTone = parseHitToneInput(op, core);
          if (parsedTone.error) {
            fail(idx, parsedTone.error);
            break;
          }

          b.hits.push(parsedTone.tone
            ? [tick, Math.round(vel), kind, spot, hand, parsedTone.tone]
            : [tick, Math.round(vel), kind, spot, hand]);
          b.hits.sort((a, z) => a[0] - z[0]);
          next.withBody = true;
          tr.withBody = true;
        }

        applied++;
        break;
      }

      case 'set_bar_meta': {
        const br = resolveOpBar(op, bars);
        if (br.error) { fail(idx, br.error); break; }
        const b = br.barObj;

        if (op.timeSig !== undefined) {
          if (!Array.isArray(op.timeSig) || op.timeSig.length !== 2) {
            fail(idx, 'Invalid timeSig: expected [numerator, denominator].');
            break;
          }
          const [n, d] = op.timeSig.map(Number);
          if (!Number.isInteger(n) || n < 1 || n > 64 || !Number.isInteger(d) || d < 1 || d > 128) {
            fail(idx, `Invalid timeSig values: [${n}, ${d}].`);
            break;
          }
          const newLen = Math.round(n * 3840 / d);
          const allSnaps = next.tracks.map(t => core.snapshotSettledHarmonics(t));
          b.n = n;
          b.d = d;
          b.len = newLen;
          trimBarEvents(b, newLen);
          core.syncActiveTrack(next);
          for (let ti = 0; ti < next.tracks.length; ti++) {
            core.reconcileSettledHarmonics(next.tracks[ti], allSnaps[ti]);
          }
        }

        if (op.tempo !== undefined) {
          if (op.tempo === null) {
            b.tempo = (b.tempo || []).filter(([x]) => x !== 0);
          } else {
            const tv = Number(op.tempo);
            if (!Number.isFinite(tv) || tv < 20 || tv > 400) {
              fail(idx, `Invalid tempo: ${op.tempo}. Expected 20..400.`);
              break;
            }
            if (br.barIdx === 0) {
              next.bpm = tv;
              next.base = tv;
            }
            b.tempo = (b.tempo || []).filter(([x]) => x !== 0);
            b.tempo.unshift([0, tv]);
          }
        }

        if (op.section !== undefined) {
          if (op.section === null || op.section === '') {
            delete b.section;
          } else if (typeof op.section !== 'string' || op.section.length > 80) {
            fail(idx, 'Invalid section: expected string with length <= 80.');
            break;
          } else {
            b.section = op.section;
          }
        }

        if (op.capo !== undefined) {
          const harmSnapCapo = core.snapshotSettledHarmonics(tr);
          if (op.capo === null) {
            delete b.capo;
            core.reconcileTrackHarmonics(tr, harmSnapCapo);
          } else {
            try {
              const spec = resolveCapoSpec(op.capo, undefined, core);
              b.capo = spec.capos ? spec.capos : spec.capo;
              core.reconcileTrackHarmonics(tr, harmSnapCapo);
            } catch (err) {
              fail(idx, err.message);
              break;
            }
          }
        }

        if (op.capoChanges !== undefined) {
          const harmSnapCC = core.snapshotSettledHarmonics(tr);
          if (op.capoChanges === null || (Array.isArray(op.capoChanges) && op.capoChanges.length === 0)) {
            delete b.capoChanges;
            core.reconcileTrackHarmonics(tr, harmSnapCC);
          } else if (!Array.isArray(op.capoChanges) || op.capoChanges.length > 32) {
            fail(idx, 'Invalid capoChanges: expected array of [tick, capoSpec] pairs (max 32).');
            break;
          } else {
            let ccErr = null;
            const nextChanges = [];
            for (const entry of op.capoChanges) {
              if (
                !Array.isArray(entry) ||
                entry.length !== 2 ||
                !Number.isFinite(entry[0]) ||
                entry[0] < 0 ||
                entry[0] >= b.len
              ) {
                ccErr = `Invalid capoChanges entry: ${JSON.stringify(entry)}. Expected [tick (0..${b.len - 1}), capoSpec].`;
                break;
              }
              try {
                const spec = resolveCapoSpec(entry[1], undefined, core);
                nextChanges.push([Math.round(entry[0]), spec.capos ? spec.capos : spec.capo]);
              } catch (err) {
                ccErr = err.message;
                break;
              }
            }
            if (ccErr) { fail(idx, ccErr); break; }
            nextChanges.sort((a, z) => a[0] - z[0]);
            b.capoChanges = nextChanges;
            core.reconcileTrackHarmonics(tr, harmSnapCC);
          }
        }

        if (op.tuningChanges !== undefined) {
          const harmSnap = core.snapshotSettledHarmonics(tr);
          if (op.tuningChanges === null || (Array.isArray(op.tuningChanges) && op.tuningChanges.length === 0)) {
            delete b.tuningChanges;
            core.reconcileSettledHarmonics(tr, harmSnap);
          } else if (!Array.isArray(op.tuningChanges) || op.tuningChanges.length > 64) {
            fail(idx, 'Invalid tuningChanges: expected array of [tick, string, targetMidi, rampTicks?] tuples (max 64).');
            break;
          } else {
            let tcErr = null;
            const dedup = new Map();
            for (const entry of op.tuningChanges) {
              if (!Array.isArray(entry) || entry.length < 3 || entry.length > 4) {
                tcErr = `Invalid tuningChanges entry: ${JSON.stringify(entry)}. Expected [tick, string, targetMidi, rampTicks?].`;
                break;
              }
              const tx = Number(entry[0]);
              const strIdx = entry[1];
              const tMidi = parseNoteNameToMidi(entry[2]);
              const ramp = entry.length >= 4 && entry[3] != null ? Number(entry[3]) : 0;
              if (!Number.isFinite(tx) || tx < 0 || tx >= b.len) {
                tcErr = `Invalid tuningChanges tick: ${entry[0]}. Expected 0..${b.len - 1}.`;
                break;
              }
              if (!Number.isInteger(strIdx) || strIdx < 0 || strIdx > 5) {
                tcErr = `Invalid tuningChanges string: ${entry[1]}. Expected integer 0..5.`;
                break;
              }
              if (!Number.isInteger(tMidi) || tMidi < 15 || tMidi > 95) {
                tcErr = `Invalid tuningChanges targetMidi: ${entry[2]}. Expected MIDI 15..95 or note name (e.g. "D2").`;
                break;
              }
              if (!Number.isFinite(ramp) || ramp < 0 || ramp > 15360) {
                tcErr = `Invalid tuningChanges rampTicks: ${entry[3]}. Expected 0..15360.`;
                break;
              }
              const rTx = Math.round(tx);
              dedup.set(`${rTx}:${strIdx}`, [rTx, strIdx, tMidi, Math.round(ramp)]);
            }
            if (tcErr) { fail(idx, tcErr); break; }
            b.tuningChanges = [...dedup.values()].sort((a, z) => (a[0] - z[0]) || (a[1] - z[1]));
            core.reconcileSettledHarmonics(tr, harmSnap);
          }
        }

        if (op.repeatStart !== undefined) {
          if (typeof op.repeatStart !== 'boolean') {
            fail(idx, 'repeatStart must be a boolean.');
            break;
          }
          if (op.repeatStart) b.repeatStart = true;
          else delete b.repeatStart;
        }

        if (op.repeatEnd !== undefined) {
          if (op.repeatEnd === null || op.repeatEnd === 0) {
            delete b.repeatEnd;
          } else if (!Number.isInteger(op.repeatEnd) || op.repeatEnd < 1 || op.repeatEnd > 64) {
            fail(idx, `Invalid repeatEnd: ${op.repeatEnd}. Expected integer 0..64.`);
            break;
          } else {
            b.repeatEnd = op.repeatEnd;
          }
        }

        if (op.ending !== undefined) {
          if (op.ending === null || op.ending === '') {
            delete b.ending;
          } else if (typeof op.ending !== 'string' || op.ending.length > 40) {
            fail(idx, 'Invalid ending: expected string <= 40 chars.');
            break;
          } else {
            b.ending = op.ending;
          }
        }

        if (op.chordName !== undefined) {
          b.name = op.chordName == null ? '' : String(op.chordName);
        }

        applied++;
        break;
      }

      case 'insert_bar': {
        const afterBar = op.afterBar;
        if (!Number.isInteger(afterBar) || afterBar < 0 || afterBar > bars.length) {
          fail(idx, `Invalid afterBar: ${afterBar}. Expected integer in 0..${bars.length}.`);
          break;
        }
        const count = op.count !== undefined ? op.count : 1;
        if (!Number.isInteger(count) || count < 1 || bars.length + count > 5000) {
          fail(idx, `Invalid count: ${count}.`);
          break;
        }
        let copyIdx = null;
        if (op.copyFromBar !== undefined && op.copyFromBar !== null) {
          if (!Number.isInteger(op.copyFromBar) || op.copyFromBar < 1 || op.copyFromBar > bars.length) {
            fail(idx, `Invalid copyFromBar: ${op.copyFromBar}. Expected integer in 1..${bars.length}.`);
            break;
          }
          copyIdx = op.copyFromBar - 1;
        }
        let customSig = null;
        if (op.timeSig !== undefined) {
          if (!Array.isArray(op.timeSig) || op.timeSig.length !== 2) {
            fail(idx, 'Invalid timeSig: expected [numerator, denominator].');
            break;
          }
          const [n, d] = op.timeSig.map(Number);
          if (!Number.isInteger(n) || n < 1 || n > 64 || !Number.isInteger(d) || d < 1 || d > 128) {
            fail(idx, `Invalid timeSig values: [${n}, ${d}].`);
            break;
          }
          customSig = [n, d];
        }

        core.syncActiveTrack(next);
        const refIdx = copyIdx != null ? copyIdx : Math.max(0, afterBar - 1);
        const masterRef = next.tracks[next.activeTrack].bars[refIdx];
        const trackSnaps = next.tracks.map(track => core.snapshotSettledHarmonics(track));
        const trackSrcTls = next.tracks.map(track => (copyIdx != null ? core.buildTuningTimeline(track) : null));
        const templates = next.tracks.map(track => {
          if (copyIdx != null && track.bars[copyIdx]) {
            return core.clone(track.bars[copyIdx]);
          }
          const n = customSig ? customSig[0] : (masterRef?.n || 4);
          const d = customSig ? customSig[1] : (masterRef?.d || 4);
          return core.bar(n, d);
        });

        for (let k = 0; k < count; k++) {
          const insertPos = afterBar + k;
          const freshBarId = typeof core.nextBarId === 'function' ? core.nextBarId(next) : null;
          for (let ti = 0; ti < next.tracks.length; ti++) {
            const nb = core.clone(templates[ti]);
            if (freshBarId) nb.id = freshBarId;
            else delete nb.id;
            if (customSig) {
              nb.n = customSig[0];
              nb.d = customSig[1];
              nb.len = Math.round(customSig[0] * 3840 / customSig[1]);
              trimBarEvents(nb, nb.len);
            }
            if (copyIdx != null && trackSrcTls[ti] && nb?.cols) {
              const srcStart = trackSrcTls[ti].barStarts[copyIdx] || 0;
              for (const [xk, col] of Object.entries(nb.cols)) {
                if (!col?.fx) continue;
                const cx = Number(xk);
                const absT = srcStart + cx;
                const srcCapos = core.effectiveCapoAt(next.tracks[ti], copyIdx, cx);
                for (let s = 0; s < 6; s++) {
                  const fx = col.fx[s];
                  if (fx && fx.pitch != null) {
                    trackSnaps[ti].set(fx, { s, oldSettled: Math.round(trackSrcTls[ti].openMidiAtTick(s, absT, { settled: true })) + (srcCapos[s] || 0) });
                  }
                }
              }
            }
            next.tracks[ti].bars.splice(insertPos, 0, nb);
          }
        }
        for (let ti = 0; ti < next.tracks.length; ti++) {
          const t = next.tracks[ti];
          if (t.bars.some(barObj => barObj?.tuningChanges?.length || barObj?.capo != null || barObj?.capoChanges?.length) || (Array.isArray(t.tuningCarry) && t.tuningCarry.length)) {
            core.reconcileTrackHarmonics(t, trackSnaps[ti], null, { includeNewStructured: true });
          }
        }
        next.bars = next.tracks[next.activeTrack].bars;
        applied++;
        break;
      }

      case 'delete_bar': {
        const br = resolveOpBar(op, bars);
        if (br.error) { fail(idx, br.error); break; }
        if (bars.length <= 1) {
          fail(idx, 'Cannot delete the only remaining bar in the score.');
          break;
        }
        for (const track of next.tracks) {
          const delBar = track.bars?.[br.barIdx];
          if (!delBar || !delBar.cols) continue;
          for (const tkKey of Object.keys(delBar.cols)) {
            const tx = Number(tkKey);
            for (let s = 0; s < 6; s++) unlinkStringNote(track.bars, br.barIdx, tx, s);
          }
        }
        core.deleteMasterBar(next, br.barIdx);
        applied++;
        break;
      }

      case 'set_tuning': {
        if (op.bar !== undefined) {
          const br = resolveOpBar(op, bars);
          if (br.error) { fail(idx, br.error); break; }
          const tk = (op.tick !== undefined || op.beat !== undefined)
            ? resolveOpTick(op, br.barObj)
            : { tick: 0 };
          if (tk.error) { fail(idx, tk.error); break; }
          const strIdx = op.string !== undefined ? op.string : op.s;
          if (!Number.isInteger(strIdx) || strIdx < 0 || strIdx > 5) {
            fail(idx, `Invalid string: ${strIdx}. Expected integer 0..5.`);
            break;
          }
          const rawTarget = op.targetMidi !== undefined ? op.targetMidi : (op.midi !== undefined ? op.midi : op.note);
          const tMidi = parseNoteNameToMidi(rawTarget);
          if (!Number.isInteger(tMidi) || tMidi < 15 || tMidi > 95) {
            fail(idx, `Invalid targetMidi/note: ${rawTarget}. Expected integer 15..95 or note name (e.g. "D2").`);
            break;
          }
          const ramp = op.rampTicks !== undefined ? Number(op.rampTicks) : 0;
          if (!Number.isFinite(ramp) || ramp < 0 || ramp > 15360) {
            fail(idx, `Invalid rampTicks: ${op.rampTicks}. Expected 0..15360.`);
            break;
          }
          const b = br.barObj;
          const curList = Array.isArray(b.tuningChanges) ? b.tuningChanges : [];
          const isReplace = curList.some(e => e[0] === tk.tick && e[1] === strIdx);
          if (!isReplace && curList.length >= 64) {
            fail(idx, `Bar ${op.bar} already has maximum 64 tuningChanges entries.`);
            break;
          }
          const harmSnap = core.snapshotSettledHarmonics(tr, [strIdx]);
          b.tuningChanges = curList.filter(e => !(e[0] === tk.tick && e[1] === strIdx));
          b.tuningChanges.push([tk.tick, strIdx, tMidi, Math.round(ramp)]);
          b.tuningChanges.sort((a, z) => (a[0] - z[0]) || (a[1] - z[1]));
          core.reconcileSettledHarmonics(tr, harmSnap);
          applied++;
          break;
        }
        let newTuning;
        try {
          newTuning = resolveTuning(op.tuning, core);
        } catch (err) {
          fail(idx, err.message);
          break;
        }
        let capoSpec = null;
        if (op.capo !== undefined || op.capos !== undefined) {
          try {
            capoSpec = resolveCapoSpec(op.capo, op.capos, core);
          } catch (err) {
            fail(idx, err.message);
            break;
          }
        }
        const harmSnapGlobal = core.snapshotSettledHarmonics(tr);
        tr.tuning = [...newTuning];
        next.tuning = tr.tuning;
        if (capoSpec) {
          tr.capo = capoSpec.capo;
          next.capo = capoSpec.capo;
          if (capoSpec.capos) {
            tr.capos = [...capoSpec.capos];
            next.capos = [...capoSpec.capos];
          } else {
            delete tr.capos;
            delete next.capos;
          }
        }
        core.reconcileTrackHarmonics(tr, harmSnapGlobal);
        applied++;
        break;
      }

      case 'set_track': {
        const action = op.action;
        if (!['add', 'update', 'select'].includes(action)) {
          fail(idx, `Invalid set_track action: "${action}". Expected add|update|select.`);
          break;
        }
        if (action === 'select') {
          if (!Number.isInteger(op.trackIndex) || op.trackIndex < 0 || op.trackIndex >= next.tracks.length) {
            fail(idx, `Invalid trackIndex: ${op.trackIndex}. Expected integer in 0..${next.tracks.length - 1}.`);
            break;
          }
          core.selectTrack(next, op.trackIndex);
          trackSelectionChanged = true;
          applied++;
          break;
        }

        if (op.kind !== undefined && op.kind !== 'guitar' && op.kind !== 'percussion') {
          fail(idx, `Invalid track kind: "${op.kind}". Expected guitar|percussion.`);
          break;
        }
        if (op.volume !== undefined && (!Number.isFinite(op.volume) || op.volume < 0 || op.volume > 100)) {
          fail(idx, `Invalid track volume: ${op.volume}. Expected 0..100.`);
          break;
        }
        if (op.pan !== undefined && (!Number.isFinite(op.pan) || op.pan < -100 || op.pan > 100)) {
          fail(idx, `Invalid track pan: ${op.pan}. Expected -100..100.`);
          break;
        }

        let resolvedTuning = null;
        if (op.tuning !== undefined) {
          try { resolvedTuning = resolveTuning(op.tuning, core); }
          catch (err) { fail(idx, err.message); break; }
        }
        let capoSpec = null;
        if (op.capo !== undefined || op.capos !== undefined) {
          try { capoSpec = resolveCapoSpec(op.capo, op.capos, core); }
          catch (err) { fail(idx, err.message); break; }
        }

        if (action === 'add') {
          if (next.tracks.length >= 32) {
            fail(idx, 'Maximum track limit (32) reached.');
            break;
          }
          const addOpts = {
            select: op.select !== false,
          };
          if (op.name !== undefined) addOpts.name = String(op.name).slice(0, 80);
          if (resolvedTuning) addOpts.tuning = resolvedTuning;
          if (capoSpec) {
            addOpts.capo = capoSpec.capo;
            if (capoSpec.capos) addOpts.capos = capoSpec.capos;
          }
          if (op.volume !== undefined) addOpts.volume = op.volume;
          if (op.pan !== undefined) addOpts.pan = op.pan;
        if (op.mute !== undefined) addOpts.mute = Boolean(op.mute);
        if (op.solo !== undefined) addOpts.solo = Boolean(op.solo);
        if (op.acoustics !== undefined) {
          const acChk = parseAcousticsInput(op.acoustics, core);
          if (!acChk.ok) { fail(idx, acChk.error); break; }
          if (acChk.acoustics) addOpts.acoustics = acChk.acoustics;
        }

        core.addTrack(next, op.kind || 'guitar', addOpts);
        if (addOpts.select) trackSelectionChanged = true;
        applied++;
        break;
      }

      // action === 'update'
      const updIdx = op.trackIndex !== undefined ? op.trackIndex : next.activeTrack;
      if (!Number.isInteger(updIdx) || updIdx < 0 || updIdx >= next.tracks.length) {
        fail(idx, `Invalid trackIndex: ${updIdx}. Expected integer in 0..${next.tracks.length - 1}.`);
        break;
      }
      const target = next.tracks[updIdx];
      let updAcoustics = undefined;
      if (op.acoustics !== undefined) {
        const acChk = parseAcousticsInput(op.acoustics, core);
        if (!acChk.ok) { fail(idx, acChk.error); break; }
        updAcoustics = acChk.acoustics;
      }
      if (op.kind !== undefined) {
        target.kind = op.kind;
        if (op.kind === 'percussion') target.withBody = true;
      }
      if (op.name !== undefined) target.name = String(op.name).slice(0, 80);
      const harmSnapTrUpd = (resolvedTuning || capoSpec) ? core.snapshotSettledHarmonics(target) : null;
      if (resolvedTuning) target.tuning = [...resolvedTuning];
      if (capoSpec) {
        target.capo = capoSpec.capo;
        if (capoSpec.capos) target.capos = [...capoSpec.capos];
        else delete target.capos;
      }
      if (harmSnapTrUpd) core.reconcileTrackHarmonics(target, harmSnapTrUpd);
      if (op.volume !== undefined) target.volume = op.volume;
      if (op.pan !== undefined) target.pan = op.pan;
      if (op.mute !== undefined) target.mute = Boolean(op.mute);
      if (op.solo !== undefined) target.solo = Boolean(op.solo);
      if (updAcoustics !== undefined) {
        if (updAcoustics) target.acoustics = updAcoustics;
        else delete target.acoustics;
      }

      if (updIdx === next.activeTrack) {
        next.tuning = target.tuning;
        next.capo = target.capo;
        if (target.capos) next.capos = [...target.capos];
        else delete next.capos;
        next.withBody = target.kind === 'percussion' ? true : !!target.withBody;
        if (updAcoustics !== undefined) {
          if (updAcoustics) next.acoustics = { ...updAcoustics };
          else delete next.acoustics;
        }
      }
      applied++;
      break;
    }

    case 'setAcoustics':
    case 'set_acoustics': {
      if (op.acoustics === undefined) {
        fail(idx, 'setAcoustics requires an "acoustics" object or null.');
        break;
      }
      const targetIdx = op.trackIndex !== undefined ? op.trackIndex : next.activeTrack;
      if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= next.tracks.length) {
        fail(idx, `Invalid trackIndex: ${targetIdx}. Expected integer in 0..${next.tracks.length - 1}.`);
        break;
      }
      const acChk = parseAcousticsInput(op.acoustics, core);
      if (!acChk.ok) {
        fail(idx, acChk.error);
        break;
      }
      const targetTr = next.tracks[targetIdx];
      if (acChk.acoustics) {
        targetTr.acoustics = { ...acChk.acoustics };
        if (targetIdx === next.activeTrack) next.acoustics = { ...acChk.acoustics };
      } else {
        delete targetTr.acoustics;
        if (targetIdx === next.activeTrack) delete next.acoustics;
      }
      applied++;
      break;
    }

    case 'resetPerformance':
    case 'reset_performance': {
      const targetIdx = op.trackIndex !== undefined ? op.trackIndex : next.activeTrack;
      if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= next.tracks.length) {
        fail(idx, `Invalid trackIndex: ${targetIdx}. Expected integer in 0..${next.tracks.length - 1}.`);
        break;
      }
      const targetTr = next.tracks[targetIdx];
      const targetBars = targetTr.bars || [];
      const fromB = op.fromBar !== undefined && op.fromBar !== null ? op.fromBar : 1;
      const toB = op.toBar !== undefined && op.toBar !== null ? op.toBar : targetBars.length;
      if (!Number.isInteger(fromB) || fromB < 1 || fromB > targetBars.length) {
        fail(idx, `Invalid fromBar: ${fromB}. Expected integer in 1..${targetBars.length}.`);
        break;
      }
      if (!Number.isInteger(toB) || toB < fromB || toB > targetBars.length) {
        fail(idx, `Invalid toBar: ${toB}. Expected integer in ${fromB}..${targetBars.length}.`);
        break;
      }
      if (op.includeAcoustics !== undefined && typeof op.includeAcoustics !== 'boolean') {
        fail(idx, `Invalid includeAcoustics: ${JSON.stringify(op.includeAcoustics)}. Expected boolean.`);
        break;
      }
      const isWholeTrack = fromB === 1 && toB === targetBars.length;
      for (let bi = fromB - 1; bi < toB; bi++) {
        const b = targetBars[bi];
        if (!b) continue;
        if (b.cols && typeof b.cols === 'object') {
          for (const c of Object.values(b.cols)) {
            if (!c || typeof c !== 'object') continue;
            delete c.autoPerc;
            if (c.fx && typeof c.fx === 'object') {
              for (let s = 0; s < 6; s++) {
                const fx = c.fx[s];
                if (!fx || typeof fx !== 'object') continue;
                for (const pk of PERFORMANCE_FX_KEYS) delete fx[pk];
                if ((fx.hold === 'lift' || fx.hold === 'damp') && !fx.exit) {
                  delete fx.hold;
                }
              }
            }
          }
        }
        if (Array.isArray(b.hits)) {
          for (const h of b.hits) {
            if (Array.isArray(h) && h.length >= 6) h.length = 5;
          }
        }
      }
      if (op.includeAcoustics === true || (op.includeAcoustics !== false && isWholeTrack)) {
        delete targetTr.acoustics;
        if (targetIdx === next.activeTrack) delete next.acoustics;
      }
      applied++;
      break;
    }

      default:
        fail(idx, `Unknown operation type: "${op.op}".`);
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  if (!trackSelectionChanged && targetTrackIdx !== origActive && origActive < next.tracks.length) {
    core.selectTrack(next, origActive);
  }

  try {
    core.syncActiveTrack(next);
    core.validate(next);
  } catch (err) {
    return { ok: false, errors: [`Validation failed after patching: ${err.message}`] };
  }

  const checkTrack = trackSelectionChanged
    ? next.tracks[next.activeTrack]
    : next.tracks[Math.min(targetTrackIdx, next.tracks.length - 1)];
  const meterIssues = computeMeterIssues(checkTrack.bars, core);

  return {
    ok: true,
    applied,
    project: core.toHostProject(next),
    meterIssues,
    warnings,
  };
}


  return {
    getScoreOverview,
    readBars,
    patchBars,
  };
}
