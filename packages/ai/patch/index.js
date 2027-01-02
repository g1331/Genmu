// Pure ESM transactional score reader & patcher facade (browser & Node compatible; zero fs/vm dependencies).
import { midiToNoteName } from '../helpers.js';
import {
  VALID_READ_LAYERS,
  PERFORMANCE_FX_KEYS,
  PERFORMANCE_SURFACE_KEYS,
  computeTrackSustainMap,
  roundBeat,
  getEffectiveTracks,
  computeBarTempos,
  collectBarTechniques,
  computeMeterIssues,
  compactFx,
} from './shared.js';
import { applyOps as applyNoteOps } from './ops-notes.js';
import { applyOps as applyTechniqueOps } from './ops-techniques.js';
import { applyOps as applyBarOps } from './ops-bars.js';
import { applyOps as applyTrackOps } from './ops-track.js';

const OP_HANDLERS = [
  applyNoteOps,
  applyTechniqueOps,
  applyBarOps,
  applyTrackOps,
];

export function createScorePatch(getCore) {
  const loadGenmuCore = () => {
    const c = typeof getCore === 'function' ? getCore() : getCore;
    if (!c) throw new Error('Genmu core is not initialized.');
    return c;
  };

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

    const reservedBarIds = new Set();
    const recordBarIds = (list) => {
      if (!Array.isArray(list)) return;
      for (const b of list) {
        if (typeof b?.id === 'string' && b.id.length >= 1 && b.id.length <= 64) {
          reservedBarIds.add(b.id);
        }
      }
    };
    recordBarIds(next.bars);
    if (Array.isArray(next.tracks)) {
      for (const track of next.tracks) recordBarIds(track?.bars);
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
    const state = {
      applied: 0,
      trackSelectionChanged: false,
    };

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
      const ctx = {
        op,
        idx,
        core,
        next,
        tr,
        bars,
        reservedBarIds,
        warnings,
        fail,
        get applied() { return state.applied; },
        set applied(v) { state.applied = v; },
        get trackSelectionChanged() { return state.trackSelectionChanged; },
        set trackSelectionChanged(v) { state.trackSelectionChanged = v; },
      };

      let handled = false;
      for (let h = 0; h < OP_HANDLERS.length; h++) {
        if (OP_HANDLERS[h](ctx)) {
          handled = true;
          break;
        }
      }
      if (!handled) {
        fail(idx, `Unknown operation type: "${op.op}".`);
      }
    }

    if (errors.length > 0) {
      return { ok: false, errors };
    }

    if (!state.trackSelectionChanged && targetTrackIdx !== origActive && origActive < next.tracks.length) {
      core.selectTrack(next, origActive);
    }

    try {
      core.syncActiveTrack(next);
      core.validate(next);
    } catch (err) {
      return { ok: false, errors: [`Validation failed after patching: ${err.message}`] };
    }

    const checkTrack = state.trackSelectionChanged
      ? next.tracks[next.activeTrack]
      : next.tracks[Math.min(targetTrackIdx, next.tracks.length - 1)];
    const meterIssues = computeMeterIssues(checkTrack.bars, core);

    return {
      ok: true,
      applied: state.applied,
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

export function createScorePatchApi(core) {
  return createScorePatch(() => core);
}
