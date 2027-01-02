// Pure ESM fretboard solver (browser & Node compatible; zero fs/vm dependencies).
import { resolveTuning, resolveCapoSpec, midiToNoteName } from './helpers.js';

export function createFretboardSolver(getCore) {
  const loadGenmuCore = () => {
    const c = typeof getCore === 'function' ? getCore() : getCore;
    if (!c) throw new Error('Genmu core is not initialized.');
    return c;
  };

const MAX_PLAYABLE_FRET = 24;

function findAlternativePositions(midi, tuning, capos, excludeString = -1) {
  const alts = [];
  for (let s = 0; s < 6; s++) {
    if (s === excludeString) continue;
    const effOpen = tuning[s] + capos[s];
    const f = midi - effOpen;
    const phys = f + capos[s];
    if (f >= 0 && f <= MAX_PLAYABLE_FRET && phys <= MAX_PLAYABLE_FRET) {
      alts.push({ s, f, physicalFret: phys });
    }
  }
  return alts;
}

function formatPositionHint(s, f) {
  return `string ${s + 1} fret ${f}`;
}

function checkBarreFingersNeeded(fretted, col, effCapos) {
  // Returns minimum number of left-hand fingers required for the simultaneous fretted notes.
  if (fretted.length <= 4) return fretted.length;

  let minPhys = Infinity;
  for (const n of fretted) if (n.phys < minPhys) minPhys = n.phys;

  const barreNotes = fretted.filter(n => n.phys === minPhys);
  const aboveNotes = fretted.filter(n => n.phys > minPhys);
  if (barreNotes.length < 2) {
    // Index finger covers only 1 string, cannot reduce finger count via barre.
    return fretted.length;
  }

  const minS = Math.min(...barreNotes.map(n => n.s));
  const maxS = Math.max(...barreNotes.map(n => n.s));

  // Verify no open string with lower capo sits trapped under the index barre.
  for (let s = minS + 1; s < maxS; s++) {
    if (col && col.f && col.f[s] === 0 && !col.fx?.[s]?.dead && effCapos[s] < minPhys) {
      return fretted.length;
    }
  }

  // Index finger covers all barreNotes; remaining fingers cover aboveNotes.
  return 1 + aboveNotes.length;
}

function validateFingering(project, { fromBar = 1, toBar, trackIndex } = {}) {
  if (!project || typeof project !== 'object') {
    throw new Error('validateFingering requires a valid project object.');
  }
  const core = loadGenmuCore();
  const hasTracks = Array.isArray(project.tracks) && project.tracks.length > 0;
  const tracks = hasTracks
    ? project.tracks
    : [{
        kind: 'guitar',
        tuning: project.tuning || [...core.std],
        capo: project.capo || 0,
        ...(Array.isArray(project.capos) ? { capos: project.capos } : {}),
        bars: project.bars || [],
      }];

  const activeIdx = hasTracks && Number.isInteger(project.activeTrack)
    ? core.clamp(project.activeTrack, 0, tracks.length - 1)
    : 0;
  const trIdx = trackIndex != null
    ? core.clamp(Math.round(Number(trackIndex)), 0, tracks.length - 1)
    : activeIdx;
  const tr = tracks[trIdx];
  const bars = tr.bars || [];
  const barCount = bars.length;

  const clampedFrom = barCount === 0 ? 1 : core.clamp(Math.round(Number(fromBar) || 1), 1, barCount);
  const clampedTo = barCount === 0
    ? 0
    : core.clamp(Math.round(toBar != null ? Number(toBar) : barCount), clampedFrom, barCount);

  const tuning = Array.isArray(tr.tuning) && tr.tuning.length === 6 ? tr.tuning : [...core.std];
  const issues = [];

  if (tr.kind === 'percussion') {
    // Only check bar meter on percussion tracks
    for (let bNum = clampedFrom; bNum <= clampedTo; bNum++) {
      const summary = core.barSummary(bars[bNum - 1]);
      if (!summary.empty && summary.over > 1) {
        issues.push({
          severity: 'error',
          code: 'METER_OVERFLOW',
          bar: bNum,
          tick: 0,
          message: `Bar ${bNum} overflows meter by ${Math.round(summary.over)} ticks.`,
          suggestion: 'Shorten beat durations or split excess beats into the next bar.',
        });
      } else if (!summary.empty && summary.missing > 1) {
        issues.push({
          severity: 'warning',
          code: 'METER_UNDERFLOW',
          bar: bNum,
          tick: 0,
          message: `Bar ${bNum} is short by ${Math.round(summary.missing)} ticks.`,
          suggestion: 'Add a rest or extend beat duration to complete the bar.',
        });
      }
    }
    const errorCount = issues.filter(i => i.severity === 'error').length;
    const warningCount = issues.filter(i => i.severity === 'warning').length;
    const score = Math.max(0, Math.min(100, 100 - errorCount * 20 - warningCount * 6));
    return { ok: errorCount === 0, errorCount, warningCount, score, issues };
  }

  // Build flat per-string timeline across [clampedFrom..clampedTo] for neighbor & hold-conflict checks
  const stringNotes = Array.from({ length: 6 }, () => []);
  const restStopTicks = [];
  const hardStopTicks = [];
  const trackTl = typeof core.buildTuningTimeline === 'function' ? core.buildTuningTimeline(tr) : null;
  let absBarStart = 0;
  for (let i = 0; i < clampedFrom - 1; i++) absBarStart += bars[i].len;

  let curBarTick = absBarStart;
  for (let bNum = clampedFrom; bNum <= clampedTo; bNum++) {
    const bIdx = bNum - 1;
    const b = bars[bIdx];
    const hasSoundAt = x => !!b.cols?.[x]?.f?.some(v => v != null);
    for (const sx of b.stops || []) {
      if (!hasSoundAt(sx)) restStopTicks.push(curBarTick + sx);
    }
    for (const se of b.sfx || []) {
      if (se?.[1] === 'choke') hardStopTicks.push(curBarTick + se[0]);
    }
    if (!Array.isArray(b.stops)) {
      for (const r of b.rhythm || []) {
        if (r?.rest && !hasSoundAt(r.x)) restStopTicks.push(curBarTick + r.x);
      }
    }

    // 1. Bar meter validation via rhythm.js
    const summary = core.barSummary(b);
    if (!summary.empty && summary.over > 1) {
      issues.push({
        severity: 'error',
        code: 'METER_OVERFLOW',
        bar: bNum,
        tick: 0,
        message: `Bar ${bNum} (${b.n}/${b.d}) overflows by ${Math.round(summary.over)} ticks.`,
        suggestion: 'Reduce beat durations or move trailing beats into the next bar.',
      });
    } else if (!summary.empty && summary.missing > 1) {
      issues.push({
        severity: 'warning',
        code: 'METER_UNDERFLOW',
        bar: bNum,
        tick: 0,
        message: `Bar ${bNum} (${b.n}/${b.d}) is short by ${Math.round(summary.missing)} ticks.`,
        suggestion: 'Fill remaining ticks with notes or a rest beat.',
      });
    }

    const colTicks = Object.keys(b.cols || {}).map(Number).sort((a, z) => a - z);
    for (const tick of colTicks) {
      const c = b.cols[tick];
      if (!c || !Array.isArray(c.f)) continue;
      if (c.slap || c.boardSlap) hardStopTicks.push(curBarTick + tick);

      const beatCapos = core.effectiveCapoAt(tr, bIdx, tick);
      const beatTuning = core.effectiveTuningAt(tr, bIdx, tick, { settled: false, timeline: trackTl });
      const beatMeta = core.beatAt(b, tick);
      const fretted = [];
      const hasExplicitTapH = c.f.some((v, j) => v != null && c.fx?.[j]?.tapH);
      const hasAnyHarmonic = c.f.some((v, j) => v != null && (c.fx?.[j]?.pitch != null || c.fx?.[j]?.harmonicType != null));

      for (let s = 0; s < 6; s++) {
        const f = c.f[s];
        if (f == null) continue;
        const fx = c.fx?.[s] || {};
        const phys = f + beatCapos[s];
        const isRightHandTap = core.isStringRightTap(c, s);
        const isDead = Boolean(fx.dead);
        const isNoteTapH = core.isStringTapH(c, s) || Boolean(c.tapH && !hasExplicitTapH && !hasAnyHarmonic);
        const isNaturalHarmonic = fx.harmonicType === 1 || fx.harmonicType === 4 || (fx.pitch != null && fx.harmonicType !== 2);
        const isNaturalTapHarmonic = isNoteTapH && fx.harmonicType !== 2;
        const isLhFretted =
          Number.isInteger(f) &&
          f > 0 &&
          f <= MAX_PLAYABLE_FRET &&
          !isRightHandTap &&
          !isDead &&
          !isNaturalHarmonic &&
          !isNaturalTapHarmonic;

        stringNotes[s].push({
          bar: bNum,
          tick,
          absTick: curBarTick + tick,
          s,
          f,
          phys,
          fx,
          col: c,
          beatLen: beatMeta?.len || 0,
          beatCapos,
          isLhFretted,
          isOpenSounding: f === 0 && !isDead,
        });

        // 2. Fret out-of-range check
        if (!Number.isInteger(f) || f < 0 || f > MAX_PLAYABLE_FRET) {
          const midi = beatTuning[s] + beatCapos[s] + (Number.isFinite(f) ? f : 0);
          const alts = findAlternativePositions(midi, beatTuning, beatCapos, s);
          const altHint = alts.length
            ? `Try ${formatPositionHint(alts[0].s, alts[0].f)} for the same pitch (${midiToNoteName(midi)}).`
            : 'Adjust fret into 0..24 or use a different tuning/capo.';
          issues.push({
            severity: 'error',
            code: 'FRET_OUT_OF_RANGE',
            bar: bNum,
            tick,
            string: s,
            message: `String ${s + 1} fret ${f} is outside playable range 0..${MAX_PLAYABLE_FRET}.`,
            suggestion: altHint,
          });
        }

        // 3. Impossible technique combos (single-note level)
        const isHarmonic = fx.pitch != null || fx.harmonicType != null;
        if (fx.dead && isHarmonic) {
          issues.push({
            severity: 'error',
            code: 'INVALID_TECHNIQUE_COMBO',
            bar: bNum,
            tick,
            string: s,
            message: `Dead note (×) cannot be combined with a harmonic on string ${s + 1}.`,
            suggestion: 'Remove either dead-note mute or harmonic marker on this string.',
          });
        }

        if ((fx.vib || fx.wideVib) && f === 0) {
          issues.push({
            severity: 'error',
            code: 'INVALID_TECHNIQUE_COMBO',
            bar: bNum,
            tick,
            string: s,
            message: `Finger vibrato cannot be applied to open string ${s + 1} (fret 0).`,
            suggestion: 'Play the pitch fretted on an adjacent lower string or remove vibrato.',
          });
        }

        if (fx.slide === 0) {
          issues.push({
            severity: 'error',
            code: 'INVALID_TECHNIQUE_COMBO',
            bar: bNum,
            tick,
            string: s,
            message: `Slide on string ${s + 1} has 0-fret displacement.`,
            suggestion: 'Remove the slide or change the target fret.',
          });
        }

        // Collect left-hand fretted notes:
        // Exclude open strings (f === 0), dead/damped strings (fx.dead), right-hand taps
        // (c.rightTap / fx.rightTap), natural/open harmonics (harmonicType 1 or 4, or non-artificial
        // harmonic pitch), and natural tapped harmonics. Artificial/stopped harmonics (harmonicType === 2,
        // including tapAH) DO require the left hand on base fret `f` (never counting right-hand `fx.touch`).
        if (isLhFretted) {
          fretted.push({ s, f, phys, midi: beatTuning[s] + beatCapos[s] + f });
        }
      }

      // 4. Physical left-hand fret span check (accounts for uniform & spider capo, including mid-bar capoChanges!)
      if (fretted.length >= 2) {
        let minNote = fretted[0];
        let maxNote = fretted[0];
        for (const n of fretted) {
          if (n.phys < minNote.phys) minNote = n;
          if (n.phys > maxNote.phys) maxNote = n;
        }
        const span = maxNote.phys - minNote.phys;
        if (span >= 5) {
          const severity = span >= 6 ? 'error' : 'warning';
          const code = span >= 6 ? 'IMPOSSIBLE_SPAN' : 'WIDE_SPAN';

          // Build concrete re-fingering suggestion
          let suggestion = 'Re-voice one of the extreme notes onto an adjacent string to keep physical span <= 4 frets.';
          const highAlts = findAlternativePositions(maxNote.midi, beatTuning, beatCapos, maxNote.s)
            .filter(a => a.f === 0 || Math.abs(a.physicalFret - minNote.phys) <= 4);
          const lowAlts = findAlternativePositions(minNote.midi, beatTuning, beatCapos, minNote.s)
            .filter(a => a.f === 0 || Math.abs(maxNote.phys - a.physicalFret) <= 4);
          if (highAlts.length) {
            suggestion = `Move ${midiToNoteName(maxNote.midi)} from ${formatPositionHint(maxNote.s, maxNote.f)} to ${formatPositionHint(highAlts[0].s, highAlts[0].f)} (physical fret ${highAlts[0].physicalFret}).`;
          } else if (lowAlts.length) {
            suggestion = `Move ${midiToNoteName(minNote.midi)} from ${formatPositionHint(minNote.s, minNote.f)} to ${formatPositionHint(lowAlts[0].s, lowAlts[0].f)} (physical fret ${lowAlts[0].physicalFret}).`;
          }

          issues.push({
            severity,
            code,
            bar: bNum,
            tick,
            message: `Physical left-hand span is ${span} frets (physical frets ${minNote.phys}..${maxNote.phys} across strings ${minNote.s + 1} and ${maxNote.s + 1}).`,
            suggestion,
          });
        }
      }

      // 5. Finger count check (> 4 fretted strings without valid index barre)
      if (fretted.length > 4) {
        const fingersNeeded = checkBarreFingersNeeded(fretted, c, beatCapos);
        if (fingersNeeded > 4) {
          issues.push({
            severity: 'error',
            code: 'TOO_MANY_FINGERS',
            bar: bNum,
            tick,
            message: `Chord requires ${fingersNeeded} distinct left-hand fingers across ${fretted.length} fretted strings without a valid index barre.`,
            suggestion: 'Use an open string, align lowest fretted notes onto a single barre fret, or drop a doubled chord tone.',
          });
        }
      }
    }

    curBarTick += b.len;
  }

  // 6. Consecutive same-string checks: H/P & slide identical-fret + sustain clip
  for (let s = 0; s < 6; s++) {
    const list = stringNotes[s];
    for (let k = 0; k < list.length - 1; k++) {
      const a = list[k];
      const b = list[k + 1];

      // Identical-fret H/P or slide check
      if (a.fx.slide && !a.fx.exit && a.f === b.f) {
        issues.push({
          severity: 'error',
          code: 'INVALID_TECHNIQUE_COMBO',
          bar: a.bar,
          tick: a.tick,
          string: s,
          message: `Slide on string ${s + 1} targets identical fret ${a.f}.`,
          suggestion: 'Change destination fret or remove slide articulation.',
        });
      }
      if ((b.fx.link === 'hammer' || b.fx.link === 'pull') && a.f === b.f) {
        issues.push({
          severity: 'error',
          code: 'INVALID_TECHNIQUE_COMBO',
          bar: b.bar,
          tick: b.tick,
          string: s,
          message: `${b.fx.link === 'hammer' ? 'Hammer-on' : 'Pull-off'} on string ${s + 1} links identical fret ${b.f}.`,
          suggestion: 'Change target fret or remove H/P articulation.',
        });
      }

      // Same-string sustain collision check
      const isLinked = b.fx.link === 'hammer' || b.fx.link === 'pull' || b.fx.glideIn || (a.fx.slide && !a.fx.exit);
      const isDamped = a.fx.dead || a.fx.mute || a.fx.short || a.col.mode === 'mute';
      const isLetRing = !!(a.fx.writtenRing || a.fx.naturalLength || a.fx.hold === 'hold');
      const explicitLen = a.fx.len > 0 ? a.fx.len : 0;

      if (!isLinked && !isDamped && a.f !== b.f && (isLetRing || explicitLen > 0)) {
        const refDuration = explicitLen > 0 ? explicitLen : Math.max(a.beatLen || 960, 960);
        const elapsed = b.absTick - a.absTick;
        if (elapsed > 0 && elapsed < refDuration * 0.5) {
          issues.push({
            severity: 'warning',
            code: 'STRING_SUSTAIN_CLIP',
            bar: a.bar,
            tick: a.tick,
            string: s,
            message: `Note on string ${s + 1} fret ${a.f} (${isLetRing ? 'letRing' : `${refDuration} ticks`}) is clipped after ${elapsed} ticks (< 50%) by fret ${b.f}.`,
            suggestion: `Move either fret ${a.f} or fret ${b.f} onto an adjacent string so both voices can ring cleanly.`,
          });
        }
      }
    }
  }

  // 7. Cross-time left-hand finger hold conflict detection (across beats and barlines)
  const rangeEndTick = curBarTick;
  restStopTicks.sort((a, z) => a - z);
  hardStopTicks.sort((a, z) => a - z);
  const firstAfter = (arr, t) => {
    let lo = 0, hi = arr.length - 1, ans = Infinity;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] > t) { ans = arr[mid]; hi = mid - 1; }
      else lo = mid + 1;
    }
    return ans;
  };
  const allNotesTimeline = [];
  for (let s = 0; s < 6; s++) {
    const list = stringNotes[s];
    for (let k = 0; k < list.length; k++) {
      const n = list[k];
      const rawDur = n.fx.len > 0 ? n.fx.len : (n.beatLen || 480);
      const isShortOrMuted = Boolean(n.fx.short || n.fx.dead || n.fx.mute || n.col.mode === 'mute');
      const effDur = n.fx.dead ? 0 : (isShortOrMuted ? Math.min(rawDur, Math.max(60, Math.round(rawDur * 0.45))) : rawDur);
      const isRingHold = Boolean(n.fx.hold === 'hold' || n.fx.writtenRing || n.fx.naturalLength);
      const isLiftOrStrict = Boolean(n.fx.hold === 'lift' || n.fx.hold === 'damp' || n.fx.strict);
      const extendLhRing = n.isLhFretted && isRingHold && !isShortOrMuted && !isLiftOrStrict;
      const extendOpenRing = n.isOpenSounding && !isShortOrMuted && !isLiftOrStrict;
      let holdEndTick = (extendLhRing || extendOpenRing) ? rangeEndTick : (n.absTick + effDur);
      if (k + 1 < list.length) {
        holdEndTick = Math.min(holdEndTick, list[k + 1].absTick);
      }
      const nextHard = firstAfter(hardStopTicks, n.absTick);
      if (nextHard < holdEndTick) holdEndTick = nextHard;
      if (!isRingHold) {
        const nextRest = firstAfter(restStopTicks, n.absTick);
        if (nextRest < holdEndTick) holdEndTick = nextRest;
      }
      n.writtenDur = effDur;
      n.isRingHold = isRingHold;
      n.holdEndTick = holdEndTick;
      allNotesTimeline.push(n);
    }
  }
  allNotesTimeline.sort((a, z) => (a.absTick - z.absTick) || (a.s - z.s));

  const MAX_CONFLICTS_PER_ORIGIN = 4;
  const activeLhByString = new Array(6).fill(null);
  const activeOpenByString = new Array(6).fill(null);
  const seenBarreConflicts = new Set();
  const emitDiffFretConflict = (n1, n2) => {
    n1._conflictCount = (n1._conflictCount || 0) + 1;
    if (n1._conflictCount > MAX_CONFLICTS_PER_ORIGIN) return;
    const fLbl = n2.fx.finger === 0 ? 'T' : String(n2.fx.finger);
    const beat1 = Math.round((n1.tick / 960 + 1) * 100) / 100;
    const beat2 = Math.round((n2.tick / 960 + 1) * 100) / 100;
    issues.push({
      severity: 'warning',
      code: 'FINGER_HOLD_CONFLICT',
      bar: n2.bar,
      tick: n2.tick,
      string: n2.s,
      finger: n2.fx.finger,
      conflictWith: {
        bar: n1.bar,
        tick: n1.tick,
        beat: beat1,
        string: n1.s,
        fret: n1.f,
        physicalFret: n1.phys,
      },
      message: `Left-hand finger ${fLbl} hold conflict at Bar ${n2.bar} beat ${beat2} (tick ${n2.tick}) overlapping Bar ${n1.bar} beat ${beat1} (tick ${n1.tick}): string ${n2.s + 1} fret ${n2.f} (phys ${n2.phys}) conflicts with held string ${n1.s + 1} fret ${n1.f} (phys ${n1.phys}).`,
      suggestion: `Reassign left-hand finger ${fLbl} on one of the two notes, or shorten the held note at Bar ${n1.bar} beat ${beat1} / set hold: "lift" to release before Bar ${n2.bar} beat ${beat2}.`,
    });
  };

  let idxTimeline = 0;
  while (idxTimeline < allNotesTimeline.length) {
    const curTick = allNotesTimeline[idxTimeline].absTick;
    const batch = [];
    while (idxTimeline < allNotesTimeline.length && allNotesTimeline[idxTimeline].absTick === curTick) {
      batch.push(allNotesTimeline[idxTimeline++]);
    }

    // Expire prior active notes whose hold has ended by curTick
    for (let s = 0; s < 6; s++) {
      if (activeLhByString[s] && activeLhByString[s].holdEndTick - 15 <= curTick) activeLhByString[s] = null;
      if (activeOpenByString[s] && activeOpenByString[s].holdEndTick - 15 <= curTick) activeOpenByString[s] = null;
    }

    const prevLhByString = activeLhByString.slice();
    const batchLh = batch.filter(n => n.isLhFretted && Number.isInteger(n.fx.finger) && n.fx.finger >= 0 && n.fx.finger <= 4);

    // Cross-time different-fret conflicts against prior held LH notes (keeping n1 active, bounded per origin)
    for (const n2 of batchLh) {
      for (let s1 = 0; s1 < 6; s1++) {
        if (s1 === n2.s) continue;
        const n1 = prevLhByString[s1];
        if (!n1) continue;
        if (!(n1.absTick < n2.absTick && n2.absTick < n1.holdEndTick - 15)) continue;
        if (n1.fx.finger === n2.fx.finger && n2.phys !== n1.phys) {
          emitDiffFretConflict(n1, n2);
        }
      }
    }

    // Same-batch (simultaneous) different-fret same-finger conflicts (s1 < s2)
    for (let a = 0; a < batchLh.length; a++) {
      for (let b = a + 1; b < batchLh.length; b++) {
        const n1 = batchLh[a];
        const n2 = batchLh[b];
        if (n1.fx.finger === n2.fx.finger && n2.phys !== n1.phys) {
          emitDiffFretConflict(n1, n2);
        }
      }
    }

    // Apply current batch into the active snapshot at curTick
    for (const n of batch) {
      if (n.isLhFretted && Number.isInteger(n.fx.finger) && n.fx.finger >= 0 && n.fx.finger <= 4) {
        activeLhByString[n.s] = n;
      } else {
        activeLhByString[n.s] = null;
      }
      if (n.isOpenSounding) {
        activeOpenByString[n.s] = n;
      } else {
        activeOpenByString[n.s] = null;
      }
    }

    // Unified trapped-open-barre check over the current active snapshot at curTick
    const activeGroups = new Map();
    for (let s = 0; s < 6; s++) {
      const n = activeLhByString[s];
      if (!n || !(n.absTick <= curTick && curTick < n.holdEndTick - 15)) continue;
      const gKey = `${n.fx.finger}:${n.phys}`;
      if (!activeGroups.has(gKey)) activeGroups.set(gKey, []);
      activeGroups.get(gKey).push(n);
    }
    for (const group of activeGroups.values()) {
      if (group.length < 2) continue;
      const nA = group[0];
      const nB = group[group.length - 1];
      const finger = nA.fx.finger;
      const phys = nA.phys;
      const groupHasArrival = group.some(g => g.absTick === curTick);
      for (let sm = nA.s + 1; sm < nB.s; sm++) {
        const openNote = activeOpenByString[sm];
        if (!openNote) continue;
        if ((openNote.beatCapos?.[sm] ?? 0) >= phys) continue;
        const openArrivedNow = openNote.absTick === curTick;
        const openTrappedFromEarlier = !openArrivedNow &&
          curTick < openNote.holdEndTick - 15 &&
          (openNote.isRingHold || (openNote.absTick + openNote.writtenDur > curTick + 15));
        if (!openArrivedNow && !openTrappedFromEarlier) continue;
        if (!openArrivedNow && !groupHasArrival) continue;

        const dedupKey = `${nA.absTick}:${nB.absTick}:${openNote.absTick}:${finger}:${sm}`;
        if (seenBarreConflicts.has(dedupKey)) continue;
        seenBarreConflicts.add(dedupKey);

        const primary = (openArrivedNow && !groupHasArrival)
          ? openNote
          : (group.find(g => g.absTick === curTick) || nB);
        const anchor = (openArrivedNow && !groupHasArrival)
          ? nA
          : (group.find(g => g !== primary) || openNote);
        const fLbl = finger === 0 ? 'T' : String(finger);
        const beatAnchor = Math.round((anchor.tick / 960 + 1) * 100) / 100;
        const beatPrimary = Math.round((primary.tick / 960 + 1) * 100) / 100;
        issues.push({
          severity: 'warning',
          code: 'FINGER_HOLD_CONFLICT',
          bar: primary.bar,
          tick: primary.tick,
          string: primary.s,
          finger,
          conflictWith: {
            bar: anchor.bar,
            tick: anchor.tick,
            beat: beatAnchor,
            string: anchor.s,
            fret: anchor.f,
            physicalFret: anchor.phys,
          },
          message: `Left-hand finger ${fLbl} hold conflict at Bar ${primary.bar} beat ${beatPrimary} (tick ${primary.tick}) overlapping Bar ${anchor.bar} beat ${beatAnchor} (tick ${anchor.tick}): barre across strings ${nA.s + 1}..${nB.s + 1} at physical fret ${phys} traps open string ${sm + 1}.`,
          suggestion: `Reassign left-hand finger ${fLbl} on one of the barred strings, or shorten the barre / set hold: "lift" so open string ${sm + 1} can ring freely.`,
        });
      }
    }
  }

  // 8. Unbounded sustain check across >= 4 bars (non-letRing note ringing >= 6.0s AND >= 3 full bars)
  if (bars.length >= 4) {
    const baseCapos = core.baseCaposOf(tr);
    const uniformCapo = core.isUniformCapo(baseCapos);
    const tv = {
      ...core.clone(project),
      tracks: undefined,
      bars: core.clone(bars),
      tuning: [...tuning],
      capo: uniformCapo ? baseCapos[0] : 0,
      firstString: tr.firstString ?? project.firstString ?? 'wood228',
      withBody: !!tr.withBody,
      pmBass: !!tr.pmBass,
      hitVolume: tr.hitVolume ?? 74,
      human: 0,
      resonate: project.resonate,
    };
    if (!uniformCapo) tv.capos = [...baseCapos];
    else delete tv.capos;
    if (Array.isArray(tr.tuningCarry) && tr.tuningCarry.length) {
      tv.tuningCarry = tr.tuningCarry.map(e => [...e]);
    } else {
      delete tv.tuningCarry;
    }
    const tm = core.timing(tv);
    const perfEvs = core.performanceNotes(tv, tm, 0);
    const barCumTicks = new Array(bars.length + 1);
    barCumTicks[0] = 0;
    for (let bi = 0; bi < bars.length; bi++) {
      barCumTicks[bi + 1] = barCumTicks[bi] + (bars[bi]?.len || 3840);
    }
    const totalTicks = barCumTicks[bars.length];
    const secToTick = targetSec => {
      if (targetSec <= 0) return 0;
      if (targetSec >= tm.time) return totalTicks;
      let lo = 0, hi = totalTicks;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (tm.at(mid) < targetSec) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    const evByStrBeat = Array.from({ length: 6 }, () => new Map());
    for (const e of perfEvs) {
      if (!(e.s >= 0 && e.s < 6)) continue;
      if (e.fx?.graceNote) continue;
      if (e.fx?.tremoloStroke > 0) continue;
      const key = Math.round(e.beat * 10000);
      if (!evByStrBeat[e.s].has(key)) evByStrBeat[e.s].set(key, e);
    }
    for (let s = 0; s < 6; s++) {
      for (const n of stringNotes[s]) {
        const fx = n.fx || {};
        if (fx.dead || fx.mute || n.col?.mode === 'mute') continue;
        if (fx.writtenRing || fx.naturalLength || fx.hold === 'hold') continue;
        const beatSec = tm.at(n.absTick);
        const key = Math.round(beatSec * 10000);
        const ev = evByStrBeat[s].get(key) || evByStrBeat[s].get(key - 1) || evByStrBeat[s].get(key + 1);
        if (!ev) continue;
        const sustainSec = ev.end - ev.at;
        if (sustainSec < 6.0 - 1e-6) continue;
        const bIdx = n.bar - 1;
        let threeBarEndTick;
        if (bIdx + 3 < bars.length) {
          threeBarEndTick = barCumTicks[bIdx + 3] + Math.min(n.tick, bars[bIdx + 3]?.len || 3840);
        } else if (bIdx + 3 === bars.length && n.tick === 0) {
          threeBarEndTick = barCumTicks[bars.length];
        } else {
          threeBarEndTick = Infinity;
        }
        const actualEndTick = secToTick(ev.end);
        if (actualEndTick >= threeBarEndTick) {
          issues.push({
            severity: 'warning',
            code: 'UNBOUNDED_SUSTAIN',
            bar: n.bar,
            tick: n.tick,
            string: s,
            onsetSec: Math.round(ev.at * 10000) / 10000,
            actualEndSec: Math.round(ev.end * 10000) / 10000,
            sustainSec: Math.round(sustainSec * 10000) / 10000,
            message: `Note on string ${s + 1} fret ${n.f} sustains unchecked for ${sustainSec.toFixed(2)}s (>= 3 bars) without letRing.`,
            suggestion: 'Add hold: "damp" or "lift" with an explicit len to bound sustain, or mark letRing if long resonance is intentional.',
          });
        }
      }
    }
  }

  const errorCount = issues.filter(i => i.severity === 'error').length;
  const warningCount = issues.filter(i => i.severity === 'warning').length;
  const score = Math.max(0, Math.min(100, 100 - errorCount * 20 - warningCount * 6));

  return {
    ok: errorCount === 0,
    errorCount,
    warningCount,
    score,
    issues,
  };
}

// ---- Tuning & Capo Inference ----

function extractPitchEventsFromProject(project, core) {
  const hasTracks = Array.isArray(project.tracks) && project.tracks.length > 0;
  let tr = hasTracks
    ? project.tracks[core.clamp(project.activeTrack || 0, 0, project.tracks.length - 1)]
    : project;
  if (hasTracks && tr?.kind === 'percussion') {
    tr = project.tracks.find(t => t.kind !== 'percussion') || tr;
  }
  const bars = tr.bars || [];
  const tuning = Array.isArray(tr.tuning) && tr.tuning.length === 6 ? tr.tuning : [...core.std];
  const tl = core.buildTuningTimeline(tr);
  const tm = core.timing({ ...project, bars });
  const events = [];

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const barTick = tm.bars[i]?.tick || 0;
    for (const [xStr, c] of Object.entries(b.cols || {})) {
      if (!c || !Array.isArray(c.f)) continue;
      const tick = Number(xStr);
      const beatCapos = core.effectiveCapoAt(tr, i, tick);
      const onsetTuning = core.effectiveTuningAt(tr, i, tick, { settled: false, exact: true, timeline: tl });
      const settledTuning = core.effectiveTuningAt(tr, i, tick, { settled: true, exact: true, timeline: tl });
      const timeSec = tm.at(barTick + tick);
      const beatLen = core.beatAt(b, tick)?.len || 480;
      for (let s = 0; s < 6; s++) {
        const f = c.f[s];
        if (f == null) continue;
        const fx = c.fx?.[s] || {};
        if (fx.dead) continue;
        const midi = Math.round(core.noteSoundingMidiAt(fx, f, onsetTuning[s] + beatCapos[s], settledTuning[s] + beatCapos[s]));
        const lenTicks = fx.len > 0 ? fx.len : beatLen;
        const durationSec = Math.max(0.05, tm.at(barTick + tick + lenTicks) - timeSec);
        events.push({
          midi,
          timeSec,
          durationSec,
          velocity: fx.force ?? c.v ?? 76,
        });
      }
    }
  }
  return events;
}

function inferTuningAndCapo(input, { allowSpiderCapo = true, topK = 5 } = {}) {
  const core = loadGenmuCore();
  let rawEvents;
  if (Array.isArray(input)) {
    rawEvents = input;
  } else if (input && typeof input === 'object' && (Array.isArray(input.bars) || Array.isArray(input.tracks))) {
    rawEvents = extractPitchEventsFromProject(input, core);
  } else {
    throw new Error('inferTuningAndCapo expects a Genmu project or an array of pitch events.');
  }

  const events = rawEvents
    .filter(e => e && Number.isFinite(e.midi))
    .map(e => ({
      midi: Math.round(e.midi),
      timeSec: Number.isFinite(e.timeSec) ? e.timeSec : null,
      durationSec: Number.isFinite(e.durationSec) && e.durationSec > 0 ? e.durationSec : 0.4,
      velocity: Number.isFinite(e.velocity) ? core.clamp(e.velocity, 1, 127) : 80,
    }));

  // Build candidate tuning × capo space
  const candidateConfigs = [];
  const seenKey = new Set();

  const pushConfig = (tuningName, tuning, capos) => {
    const key = tuningName + '|' + capos.join(',');
    if (seenKey.has(key)) return;
    seenKey.add(key);
    const uniform = core.isUniformCapo(capos);
    candidateConfigs.push({
      tuningName,
      tuning: [...tuning],
      capo: uniform ? capos[0] : 0,
      capos: [...capos],
      capoLabel: core.formatCapoLabel(capos, { en: true, showNone: true }),
      uniform,
    });
  };

  for (const [tuningName, tuning] of Object.entries(core.TUNINGS)) {
    for (let c = 0; c <= 7; c++) {
      pushConfig(tuningName, tuning, [c, c, c, c, c, c]);
    }
    if (allowSpiderCapo) {
      for (const preset of core.CAPO_PRESETS || []) {
        if (preset.id === 'none') continue;
        pushConfig(tuningName, tuning, preset.capos);
      }
    }
  }

  if (events.length === 0) {
    return {
      candidates: candidateConfigs.slice(0, topK).map(cfg => ({
        tuningName: cfg.tuningName,
        tuning: cfg.tuning,
        capo: cfg.capo,
        capos: cfg.capos,
        capoLabel: cfg.capoLabel,
        score: cfg.tuningName === 'Standard' && cfg.capo === 0 ? 100 : 50,
        bassCoverage: 1,
        openStringRatio: 0,
        avgFret: 0,
        unplayableCount: 0,
      })),
    };
  }

  const minMidi = Math.min(...events.map(e => e.midi));
  const hasTimestamps = events.some(e => e.timeSec != null);

  // Identify bass events: lowest pitch per time bucket (within 40 ms) AND pitches near minMidi
  const bassFlags = new Array(events.length).fill(false);
  if (hasTimestamps) {
    const sortedIdxs = events.map((_, i) => i).sort((a, b) => (events[a].timeSec ?? 0) - (events[b].timeSec ?? 0));
    let bucket = [];
    const flushBucket = () => {
      if (!bucket.length) return;
      let loMidi = Infinity;
      for (const idx of bucket) if (events[idx].midi < loMidi) loMidi = events[idx].midi;
      if (loMidi <= 55) {
        for (const idx of bucket) {
          if (events[idx].midi <= loMidi + 1) bassFlags[idx] = true;
        }
      }
      bucket = [];
    };
    let bucketTime = null;
    for (const idx of sortedIdxs) {
      const t = events[idx].timeSec ?? 0;
      if (bucketTime != null && t - bucketTime > 0.04) flushBucket();
      if (!bucket.length) bucketTime = t;
      bucket.push(idx);
    }
    flushBucket();
  }
  for (let i = 0; i < events.length; i++) {
    if (events[i].midi <= minMidi + 5 && events[i].midi <= 55) bassFlags[i] = true;
  }

  const eventWeights = events.map(e =>
    Math.sqrt(Math.max(0.1, e.durationSec)) * (0.5 + 0.5 * (e.velocity / 100))
  );
  const totalWeight = eventWeights.reduce((a, b) => a + b, 0) || 1;
  let totalBassWeight = 0;
  for (let i = 0; i < events.length; i++) if (bassFlags[i]) totalBassWeight += eventWeights[i];

  const uniquePitches = new Set(events.map(e => e.midi));

  const scored = candidateConfigs.map(cfg => {
    const effOpen = cfg.tuning.map((openMidi, s) => openMidi + cfg.capos[s]);
    const effOpenSet = new Set(effOpen);
    const bassOpenSet = new Set([effOpen[3], effOpen[4], effOpen[5]]);
    const lowestOpen = Math.min(...effOpen);

    let playableWeight = 0;
    let openHitWeight = 0;
    let bassCoveredWeight = 0;
    let bassOpenWeight = 0;
    let fretWeightedSum = 0;
    let unplayableCount = 0;

    for (let i = 0; i < events.length; i++) {
      const m = events[i].midi;
      const w = eventWeights[i];
      const isBass = bassFlags[i];

      let bestFret = Infinity;
      for (let s = 0; s < 6; s++) {
        const f = m - effOpen[s];
        const phys = f + cfg.capos[s];
        if (f >= 0 && f <= MAX_PLAYABLE_FRET && phys <= MAX_PLAYABLE_FRET) {
          // Prefer lower frets & bass strings for bass notes
          if (f < bestFret) bestFret = f;
        }
      }

      if (bestFret === Infinity) {
        unplayableCount++;
      } else {
        playableWeight += w;
        fretWeightedSum += bestFret * w;
        if (isBass) bassCoveredWeight += w;
        if (effOpenSet.has(m)) openHitWeight += w;
        if (isBass && bassOpenSet.has(m)) bassOpenWeight += w;
      }
    }

    const playableRatio = playableWeight / totalWeight;
    const bassCoverage = totalBassWeight > 0 ? bassCoveredWeight / totalBassWeight : playableRatio;
    const openStringRatio = openHitWeight / totalWeight;
    const bassOpenRatio = totalBassWeight > 0 ? bassOpenWeight / totalBassWeight : 0;
    const avgFret = playableWeight > 0 ? fretWeightedSum / playableWeight : 24;
    const playability = Math.max(0, 1 - avgFret / 10);

    let distinctOpenHits = 0;
    for (const openMidi of effOpenSet) {
      if (uniquePitches.has(openMidi)) distinctOpenHits++;
    }
    const distinctOpenCovered = distinctOpenHits / effOpenSet.size;

    const avgCapo = cfg.capos.reduce((a, b) => a + b, 0) / 6;
    const capoCost = 0.55 * avgCapo + 0.08 * avgCapo * avgCapo;
    const spiderPenalty = cfg.uniform ? 0 : 1.5;
    const bassFloorPenalty = minMidi <= 48 && lowestOpen < minMidi - 1
      ? 0.45 * Math.min(6, minMidi - lowestOpen)
      : 0;
    const exactLowestBonus = minMidi <= 48 && lowestOpen === minMidi ? 2.5 : 0;
    const tuningPrior = cfg.uniform
      ? (cfg.tuningName === 'Standard' ? 1.1 : (cfg.tuningName === 'Drop D' || cfg.tuningName === 'DADGAD') ? 0.5 : 0)
      : (cfg.tuningName === 'Standard' ? 0.3 : 0);

    const rawScore =
      35 * playableRatio +
      15 * bassCoverage +
      25 * openStringRatio +
      10 * bassOpenRatio +
      6 * distinctOpenCovered +
      8 * playability +
      exactLowestBonus -
      38 * (1 - playableRatio) -
      22 * (1 - bassCoverage) -
      capoCost -
      spiderPenalty -
      bassFloorPenalty +
      tuningPrior;

    const score = Math.round(Math.max(0, Math.min(100, rawScore)) * 100) / 100;

    return {
      tuningName: cfg.tuningName,
      tuning: cfg.tuning,
      capo: cfg.capo,
      capos: cfg.capos,
      capoLabel: cfg.capoLabel,
      score,
      bassCoverage: Math.round(bassCoverage * 1000) / 1000,
      openStringRatio: Math.round(openStringRatio * 1000) / 1000,
      avgFret: Math.round(avgFret * 100) / 100,
      unplayableCount,
      _rawScore: rawScore,
    };
  });

  scored.sort((a, b) => b._rawScore - a._rawScore || a.unplayableCount - b.unplayableCount || a.avgFret - b.avgFret);

  const limit = Math.max(1, Math.round(Number(topK) || 5));
  return {
    candidates: scored.slice(0, limit).map(({ _rawScore, ...rest }) => rest),
  };
}

// ---- Viterbi Dynamic Programming Fretboard Optimizer ----

function generateBeatVoicings(notes, noteCandidates, tuning, capos, maxSpan, preferOpenStrings, topLimit = 24) {
  const k = notes.length;
  if (k === 0) {
    return [{
      assignments: [],
      minPhys: null,
      maxPhys: null,
      anchorFret: null,
      span: 0,
      emissionCost: 0,
    }];
  }

  // Order notes by fewest candidates first for fast backtracking pruning
  const order = notes.map((_, i) => i).sort((a, b) => noteCandidates[a].length - noteCandidates[b].length);
  const minMidiInBeat = Math.min(...notes.map(n => n.midi));
  const maxMidiInBeat = Math.max(...notes.map(n => n.midi));

  function searchWithSpan(spanLimit, strictBarre) {
    const results = [];
    const chosen = new Array(k);

    function dfs(depth, usedMask, minPhys, maxPhys) {
      if (results.length >= 600) return;
      if (depth === k) {
        // Compute emission cost
        const fretted = [];
        let openCount = 0;
        let cost = 0;

        for (let i = 0; i < k; i++) {
          const item = chosen[i];
          const srcNote = notes[i];
          if (item.f === 0) {
            openCount++;
            if (preferOpenStrings) cost -= 1.6;
          } else {
            fretted.push(item);
            cost += 0.35 * item.phys;
            if (item.phys > 12) cost += 0.45 * (item.phys - 12);
          }

          // Bass voice prefers wound strings (s >= 3) — only for actual bass register or explicit voice
          const isBass = srcNote.voice === 'bass' || (k >= 2 && srcNote.midi === minMidiInBeat && srcNote.midi <= 55);
          if (isBass) {
            if (item.s >= 4) cost -= 1.2;
            else if (item.s === 3) cost -= 0.7;
            else if (item.s <= 1) cost += 2.5;
          }
          // Melody voice prefers treble strings (s <= 2)
          const isMelody = srcNote.voice === 'melody' || (k >= 2 && srcNote.midi === maxMidiInBeat && srcNote.midi >= 55);
          if (isMelody && item.s <= 2) {
            cost -= 0.5;
          }
        }

        // Check finger count when > 4 fretted strings
        if (fretted.length > 4) {
          const pseudoCol = { f: Array(6).fill(null) };
          for (let i = 0; i < k; i++) pseudoCol.f[chosen[i].s] = chosen[i].f;
          const fingers = checkBarreFingersNeeded(fretted, pseudoCol, capos);
          if (fingers > 4 && strictBarre) return;
          if (fingers > 4) cost += 25 * (fingers - 4);
          else cost += 1.5; // barre slight cost
        }

        // Penalize inverted string order (lower pitch placed on higher-pitched string)
        for (let a = 0; a < k; a++) {
          for (let b = a + 1; b < k; b++) {
            const ma = notes[a].midi, mb = notes[b].midi;
            const sa = chosen[a].s, sb = chosen[b].s;
            if ((ma < mb && sa < sb) || (ma > mb && sa > sb)) {
              cost += 3.0;
            }
          }
        }

        const hasFretted = fretted.length > 0;
        const span = hasFretted ? (maxPhys - minPhys) : 0;
        if (span <= 3) cost += 0.25 * span;
        else if (span === 4) cost += 1.2;
        else if (span === 5) cost += 3.8;
        else cost += 18 + 4 * (span - 5);

        const anchorFret = hasFretted ? (minPhys + maxPhys) / 2 : null;
        results.push({
          assignments: chosen.map(c => ({ ...c })),
          minPhys: hasFretted ? minPhys : null,
          maxPhys: hasFretted ? maxPhys : null,
          anchorFret,
          span,
          emissionCost: cost,
        });
        return;
      }

      const noteIdx = order[depth];
      const cands = noteCandidates[noteIdx];
      for (let ci = 0; ci < cands.length; ci++) {
        const cand = cands[ci];
        const bit = 1 << cand.s;
        if (usedMask & bit) continue;

        let nextMin = minPhys;
        let nextMax = maxPhys;
        if (cand.f > 0) {
          if (cand.phys < nextMin) nextMin = cand.phys;
          if (cand.phys > nextMax) nextMax = cand.phys;
          if (nextMax - nextMin > spanLimit) continue;
        }

        chosen[noteIdx] = cand;
        dfs(depth + 1, usedMask | bit, nextMin, nextMax);
      }
    }

    dfs(0, 0, Infinity, -Infinity);
    results.sort((a, b) => a.emissionCost - b.emissionCost);
    return results.slice(0, topLimit);
  }

  let voicings = searchWithSpan(maxSpan, true);
  if (!voicings.length) voicings = searchWithSpan(maxSpan + 2, false);
  if (!voicings.length) voicings = searchWithSpan(24, false);
  return voicings;
}

/**
 * Exact maximum-cardinality bipartite matching between beat notes and the 6 guitar strings.
 * Used when simultaneous notes cannot all be placed on distinct strings (e.g. [40, 41],
 * [87, 88], or > 6 simultaneous notes). Returns the largest assignable subset plus exact
 * Hall-certificate conflict diagnostics for every unassignable note.
 */
function selectMaxAssignableSubset(notes, noteCandidates, tick) {
  const n = notes.length;
  // Prioritize explicit bass/melody voices, then original order
  const priorityOrder = notes
    .map((_, idx) => idx)
    .sort((a, b) => {
      const pa = (notes[a].voice === 'bass' || notes[a].voice === 'melody') ? 0 : 1;
      const pb = (notes[b].voice === 'bass' || notes[b].voice === 'melody') ? 0 : 1;
      return pa - pb || a - b;
    });

  const stringOwner = new Array(6).fill(-1);
  const matchedSet = new Set();
  const unmatchedInfo = [];

  for (const noteIdx of priorityOrder) {
    const visitedStrings = new Set();
    const augment = (ni) => {
      for (const cand of noteCandidates[ni]) {
        if (visitedStrings.has(cand.s)) continue;
        visitedStrings.add(cand.s);
        if (stringOwner[cand.s] === -1 || augment(stringOwner[cand.s])) {
          stringOwner[cand.s] = ni;
          return true;
        }
      }
      return false;
    };

    if (augment(noteIdx)) {
      matchedSet.add(noteIdx);
    } else {
      // Hall certificate: visitedStrings are all strings reachable from noteIdx,
      // and every one of them is occupied by notes that also cannot vacate them.
      const strings = [...visitedStrings].sort((a, b) => a - b);
      const conflictNoteIdxs = new Set([noteIdx]);
      for (const s of strings) {
        if (stringOwner[s] !== -1) conflictNoteIdxs.add(stringOwner[s]);
      }
      const conflictingMidis = [...conflictNoteIdxs]
        .sort((a, b) => a - b)
        .map(idx => notes[idx].midi);
      const code = strings.length >= 6 ? 'MAX_STRINGS_EXCEEDED' : 'STRING_CONFLICT';
      const noteName = midiToNoteName(notes[noteIdx].midi);
      const stringLabels = strings.map(s => `string ${s + 1}`).join(', ');
      const midiLabels = conflictingMidis.map(m => `${midiToNoteName(m)}(${m})`).join(', ');
      const message = code === 'MAX_STRINGS_EXCEEDED'
        ? `Cannot assign ${noteName} (MIDI ${notes[noteIdx].midi}): more than 6 simultaneous playable notes compete for 6 strings.`
        : `Cannot simultaneously assign ${midiLabels}: ${conflictingMidis.length} notes compete for ${strings.length} available ${strings.length === 1 ? 'string' : 'strings'} (${stringLabels}).`;

      unmatchedInfo.push({
        noteIdx,
        code,
        strings,
        conflictingMidis,
        message,
      });
    }
  }

  const matched = [];
  const matchedCandidates = [];
  const unplayable = [];
  const conflicts = [];

  for (let i = 0; i < n; i++) {
    if (matchedSet.has(i)) {
      matched.push(notes[i]);
      matchedCandidates.push(noteCandidates[i]);
    }
  }

  for (const info of unmatchedInfo) {
    const rn = notes[info.noteIdx];
    const cands = noteCandidates[info.noteIdx];
    unplayable.push({
      midi: rn.midi,
      note: midiToNoteName(rn.midi),
      s: null,
      f: null,
      physicalFret: null,
      ...(rn.len !== undefined ? { len: rn.len } : {}),
      ...(rn.voice !== undefined ? { voice: rn.voice } : {}),
      unplayable: true,
      conflictReason: info.code,
      reason: info.message,
      altPositions: cands.map(({ s, f }) => ({ s, f })),
    });
    conflicts.push({
      code: info.code,
      tick,
      midi: rn.midi,
      note: midiToNoteName(rn.midi),
      conflictingMidis: info.conflictingMidis,
      strings: info.strings,
      message: info.message,
    });
  }

  return { matched, matchedCandidates, unplayable, conflicts };
}

function normalizeCapoChangesInput(capoChanges, core) {
  if (!Array.isArray(capoChanges) || !capoChanges.length) return null;
  const parsed = [];
  for (const entry of capoChanges) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    if (typeof entry[0] !== 'number' || !Number.isFinite(entry[0])) continue;
    const tx = entry[0];
    const spec = resolveCapoSpec(entry[1], undefined, core);
    const arr = core.normalizeCapos(spec.capos !== undefined ? spec.capos : spec.capo, 0);
    parsed.push([Math.round(tx), arr]);
  }
  parsed.sort((a, b) => a[0] - b[0]);
  return parsed.length ? parsed : null;
}

function resolveBeatCapos(baseCapos, sortedCapoChanges, beat, tick, opts, core) {
  let cur = baseCapos;
  if (opts && opts.track) {
    const barIdx = beat.bar != null
      ? Math.max(0, Math.round(Number(beat.bar)) - 1)
      : (opts.bar != null ? Math.max(0, Math.round(Number(opts.bar)) - 1) : 0);
    cur = core.effectiveCapoAt(opts.track, barIdx, tick);
  } else if (opts && opts.project) {
    const hasTracks = Array.isArray(opts.project.tracks) && opts.project.tracks.length > 0;
    const trIdx = opts.trackIndex != null
      ? core.clamp(Math.round(Number(opts.trackIndex)), 0, Math.max(0, (opts.project.tracks?.length || 1) - 1))
      : (hasTracks && Number.isInteger(opts.project.activeTrack)
        ? core.clamp(opts.project.activeTrack, 0, opts.project.tracks.length - 1)
        : 0);
    const tr = hasTracks ? opts.project.tracks[trIdx] : opts.project;
    const barIdx = beat.bar != null
      ? Math.max(0, Math.round(Number(beat.bar)) - 1)
      : (opts.bar != null ? Math.max(0, Math.round(Number(opts.bar)) - 1) : 0);
    cur = core.effectiveCapoAt(tr, barIdx, tick);
  }
  if (sortedCapoChanges) {
    for (const [tx, arr] of sortedCapoChanges) {
      if (tx <= tick) cur = arr;
    }
  }
  if (beat && (beat.capos !== undefined || beat.capo !== undefined)) {
    const spec = resolveCapoSpec(beat.capo, beat.capos, core);
    cur = core.normalizeCapos(spec.capos !== undefined ? spec.capos : spec.capo, cur);
  }
  if (opts && typeof opts.capoAt === 'function') {
    const res = opts.capoAt(tick, beat);
    if (res != null) {
      const spec = resolveCapoSpec(res, undefined, core);
      cur = core.normalizeCapos(spec.capos !== undefined ? spec.capos : spec.capo, cur);
    }
  }
  return [...cur];
}

function normalizeTuningChangesInput(tuningChanges) {
  if (!Array.isArray(tuningChanges) || !tuningChanges.length) return null;
  const parsed = [];
  for (const entry of tuningChanges) {
    if (!Array.isArray(entry) || entry.length < 3) continue;
    const tx = Number(entry[0]);
    const s = Math.round(Number(entry[1]));
    const midi = Math.round(Number(entry[2]));
    const ramp = entry.length >= 4 && entry[3] != null ? Number(entry[3]) : 0;
    if (!Number.isFinite(tx) || s < 0 || s > 5 || !Number.isFinite(midi) || midi < 15 || midi > 95) continue;
    parsed.push([Math.round(tx), s, midi, Number.isFinite(ramp) && ramp > 0 ? Math.min(15360, Math.round(ramp)) : 0]);
  }
  parsed.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  return parsed.length ? parsed : null;
}

function resolveBeatTuning(baseTuning, sortedTuningChanges, beat, tick, opts, core, cachedTrack = null, cachedTl = null, cachedSynth = null, cachedSynthTl = null) {
  let cur = [...baseTuning];
  if (cachedTrack) {
    const barIdx = beat.bar != null
      ? Math.max(0, Math.round(Number(beat.bar)) - 1)
      : (opts?.bar != null ? Math.max(0, Math.round(Number(opts.bar)) - 1) : 0);
    cur = core.effectiveTuningAt(cachedTrack, barIdx, tick, { settled: false, timeline: cachedTl });
  } else if (opts && opts.track) {
    const barIdx = beat.bar != null
      ? Math.max(0, Math.round(Number(beat.bar)) - 1)
      : (opts.bar != null ? Math.max(0, Math.round(Number(opts.bar)) - 1) : 0);
    cur = core.effectiveTuningAt(opts.track, barIdx, tick, { settled: false });
  } else if (opts && opts.project) {
    const hasTracks = Array.isArray(opts.project.tracks) && opts.project.tracks.length > 0;
    const trIdx = opts.trackIndex != null
      ? core.clamp(Math.round(Number(opts.trackIndex)), 0, Math.max(0, (opts.project.tracks?.length || 1) - 1))
      : (hasTracks && Number.isInteger(opts.project.activeTrack)
        ? core.clamp(opts.project.activeTrack, 0, opts.project.tracks.length - 1)
        : 0);
    const tr = hasTracks ? opts.project.tracks[trIdx] : opts.project;
    const barIdx = beat.bar != null
      ? Math.max(0, Math.round(Number(beat.bar)) - 1)
      : (opts.bar != null ? Math.max(0, Math.round(Number(opts.bar)) - 1) : 0);
    cur = core.effectiveTuningAt(tr, barIdx, tick, { settled: false });
  }
  if (sortedTuningChanges) {
    if (cachedSynth && cachedSynthTl && !cachedTrack) {
      cur = core.effectiveTuningAt(cachedSynth, 0, tick, { settled: false, timeline: cachedSynthTl });
    } else {
      const synth = { tuning: cur, bars: [{ len: Math.max(245760, tick + 3840), tuningChanges: sortedTuningChanges }] };
      cur = core.effectiveTuningAt(synth, 0, tick, { settled: false });
    }
  }
  if (beat && beat.tuning !== undefined) {
    cur = resolveTuning(beat.tuning, core);
  }
  if (opts && typeof opts.tuningAt === 'function') {
    const res = opts.tuningAt(tick, beat);
    if (res != null) cur = resolveTuning(res, core);
  }
  return [...cur];
}

function optimizeFingering(beats, opts = {}) {
  const {
    tuning = [64, 59, 55, 50, 45, 40],
    capos,
    capo = 0,
    capoChanges,
    tuningChanges,
    maxSpan = 5,
    preferOpenStrings = true,
  } = opts || {};

  if (!Array.isArray(beats)) {
    throw new Error('optimizeFingering requires a beats array.');
  }
  const core = loadGenmuCore();
  const resolvedTuning = resolveTuning(tuning, core);
  const resolvedCapos = core.normalizeCapos(capos !== undefined ? capos : capo, 0);
  const sortedCapoChanges = normalizeCapoChangesInput(capoChanges, core);
  const sortedTuningChanges = normalizeTuningChangesInput(tuningChanges);
  const hasPerTickCapo = Boolean(
    sortedCapoChanges ||
    opts?.track ||
    opts?.project ||
    typeof opts?.capoAt === 'function' ||
    beats.some(b => b && (b.capo !== undefined || b.capos !== undefined))
  );
  const hasPerTickTuning = Boolean(
    sortedTuningChanges ||
    opts?.track ||
    opts?.project ||
    typeof opts?.tuningAt === 'function' ||
    beats.some(b => b && b.tuning !== undefined)
  );

  let cachedTuningTrack = null;
  if (opts?.track) {
    cachedTuningTrack = opts.track;
  } else if (opts?.project) {
    const hasTracks = Array.isArray(opts.project.tracks) && opts.project.tracks.length > 0;
    const trIdx = opts.trackIndex != null
      ? core.clamp(Math.round(Number(opts.trackIndex)), 0, Math.max(0, (opts.project.tracks?.length || 1) - 1))
      : (hasTracks && Number.isInteger(opts.project.activeTrack)
        ? core.clamp(opts.project.activeTrack, 0, opts.project.tracks.length - 1)
        : 0);
    cachedTuningTrack = hasTracks ? opts.project.tracks[trIdx] : opts.project;
  }
  const cachedTrackTl = cachedTuningTrack && typeof core.buildTuningTimeline === 'function'
    ? core.buildTuningTimeline(cachedTuningTrack)
    : null;
  let cachedSynth = null;
  let cachedSynthTl = null;
  if (sortedTuningChanges && !cachedTuningTrack) {
    const maxTick = beats.reduce((mx, b, idx) => {
      const tk = b?.tick != null ? b.tick : (b?.beat != null ? Math.round((Number(b.beat) - 1) * 960) : idx * 480);
      return Math.max(mx, Number.isFinite(tk) ? tk : 0);
    }, 0);
    cachedSynth = { tuning: resolvedTuning, bars: [{ len: Math.max(245760, maxTick + 3840), tuningChanges: sortedTuningChanges }] };
    cachedSynthTl = typeof core.buildTuningTimeline === 'function' ? core.buildTuningTimeline(cachedSynth) : null;
  }

  // Preprocess each beat: separate playable vs unplayable notes and build candidate voicings
  const prepared = beats.map((beat, bi) => {
    const tick = beat.tick != null
      ? beat.tick
      : (beat.beat != null ? Math.round((Number(beat.beat) - 1) * 960) : bi * 480);
    const rawNotes = Array.isArray(beat.notes) ? beat.notes : [];
    const beatCapos = hasPerTickCapo
      ? resolveBeatCapos(resolvedCapos, sortedCapoChanges, beat, tick, opts, core)
      : resolvedCapos;
    const beatTuning = hasPerTickTuning
      ? resolveBeatTuning(resolvedTuning, sortedTuningChanges, beat, tick, opts, core, cachedTuningTrack, cachedTrackTl, cachedSynth, cachedSynthTl)
      : resolvedTuning;
    const effOpen = beatTuning.map((m, s) => m + beatCapos[s]);

    const individuallyPlayable = [];
    const allNoteCandidates = [];
    const unplayable = [];
    const conflicts = [];

    for (const rn of rawNotes) {
      if (!rn || !Number.isFinite(rn.midi)) continue;
      const midi = Math.round(rn.midi);
      const cands = [];
      for (let s = 0; s < 6; s++) {
        const f = midi - effOpen[s];
        const phys = f + beatCapos[s];
        if (f >= 0 && f <= MAX_PLAYABLE_FRET && phys <= MAX_PLAYABLE_FRET) {
          cands.push({ s, f, phys, midi });
        }
      }
      if (!cands.length) {
        const noteName = midiToNoteName(midi);
        const msg = `${noteName} (MIDI ${midi}) is outside playable fretboard range (frets 0..${MAX_PLAYABLE_FRET}) for this tuning/capo.`;
        unplayable.push({
          midi,
          note: noteName,
          s: null,
          f: null,
          physicalFret: null,
          ...(rn.len !== undefined ? { len: rn.len } : {}),
          ...(rn.voice !== undefined ? { voice: rn.voice } : {}),
          unplayable: true,
          conflictReason: 'OUT_OF_RANGE',
          reason: msg,
          altPositions: [],
        });
        conflicts.push({
          code: 'OUT_OF_RANGE',
          tick,
          midi,
          note: noteName,
          message: msg,
        });
      } else {
        individuallyPlayable.push({ midi, len: rn.len, voice: rn.voice });
        allNoteCandidates.push(cands);
      }
    }

    let playable = individuallyPlayable;
    let noteCandidates = allNoteCandidates;
    let voicings = [];

    if (playable.length <= 6) {
      voicings = generateBeatVoicings(
        playable,
        noteCandidates,
        beatTuning,
        beatCapos,
        maxSpan,
        preferOpenStrings
      );
    }

    // If simultaneous notes cannot all map to distinct strings (or > 6 notes),
    // solve maximum assignable subset and emit explicit conflict diagnostics without crashing.
    if (!voicings.length && individuallyPlayable.length > 0) {
      const sub = selectMaxAssignableSubset(individuallyPlayable, allNoteCandidates, tick);
      playable = sub.matched;
      noteCandidates = sub.matchedCandidates;
      for (const u of sub.unplayable) unplayable.push(u);
      for (const cf of sub.conflicts) conflicts.push(cf);
      voicings = generateBeatVoicings(
        playable,
        noteCandidates,
        beatTuning,
        beatCapos,
        maxSpan,
        preferOpenStrings
      );
    }

    // Ultimate defensive guarantee: every DP layer must have >= 1 state
    if (!voicings.length) {
      voicings = [{
        assignments: [],
        minPhys: null,
        maxPhys: null,
        anchorFret: null,
        span: 0,
        emissionCost: 0,
      }];
    }

    return { tick, capos: beatCapos, tuning: beatTuning, playable, unplayable, conflicts, noteCandidates, voicings };
  });

  if (prepared.length === 0) {
    return {
      playable: true,
      tuning: resolvedTuning,
      capos: resolvedCapos,
      totalCost: 0,
      avgSpan: 0,
      maxSpanObserved: 0,
      positionShifts: 0,
      conflicts: [],
      beats: [],
    };
  }

  // Viterbi DP across beats
  // Each DP layer stores states: { voicing, carriedAnchor, cost, prevIdx }
  const layers = [];

  for (let t = 0; t < prepared.length; t++) {
    const cur = prepared[t];
    if (t === 0) {
      layers.push(cur.voicings.map(v => ({
        voicing: v,
        carriedAnchor: v.anchorFret,
        cost: v.emissionCost,
        prevIdx: -1,
      })));
      continue;
    }

    const prevLayer = layers[t - 1];
    const prevPrepared = prepared[t - 1];
    const nextStates = [];

    // If current beat is all-open (single voicing with anchorFret === null),
    // preserve distinct carried anchors from prevLayer so open strings don't erase hand position.
    if (cur.voicings.length === 1 && cur.voicings[0].anchorFret === null) {
      const v = cur.voicings[0];
      const byAnchor = new Map();
      for (let pi = 0; pi < prevLayer.length; pi++) {
        const ps = prevLayer[pi];
        let trans = 0;
        // Sustain collision penalty if open string interrupts a ringing note on same string
        for (let a = 0; a < ps.voicing.assignments.length; a++) {
          const pn = ps.voicing.assignments[a];
          const pMeta = prevPrepared.playable[a];
          const ringing = pMeta?.len > 0 && prevPrepared.tick + pMeta.len > cur.tick;
          if (ringing) {
            for (const cn of v.assignments) {
              if (cn.s === pn.s && cn.midi !== pn.midi) trans += 3.5;
            }
          }
        }
        const total = ps.cost + v.emissionCost + trans;
        const aKey = ps.carriedAnchor == null ? 'none' : Math.round(ps.carriedAnchor * 2);
        const existing = byAnchor.get(aKey);
        if (!existing || total < existing.cost) {
          byAnchor.set(aKey, {
            voicing: v,
            carriedAnchor: ps.carriedAnchor,
            cost: total,
            prevIdx: pi,
          });
        }
      }
      layers.push([...byAnchor.values()].sort((a, b) => a.cost - b.cost).slice(0, 24));
      continue;
    }

    for (let vi = 0; vi < cur.voicings.length; vi++) {
      const v = cur.voicings[vi];
      let bestCost = Infinity;
      let bestPrev = 0;
      let bestAnchor = v.anchorFret;

      for (let pi = 0; pi < prevLayer.length; pi++) {
        const ps = prevLayer[pi];
        let trans = 0;

        // Position jump cost
        if (v.anchorFret != null && ps.carriedAnchor != null) {
          const delta = Math.abs(v.anchorFret - ps.carriedAnchor);
          if (delta <= 2) trans += 0.6 * delta;
          else if (delta <= 4) trans += 1.2 + 1.4 * (delta - 2);
          else trans += 4.0 + 2.4 * (delta - 4);
        }

        // Same-pitch finger hold bonus & same-string sustain collision penalty
        const prevAssign = ps.voicing.assignments;
        const curAssign = v.assignments;
        for (let a = 0; a < prevAssign.length; a++) {
          const pn = prevAssign[a];
          const pMeta = prevPrepared.playable[a];
          const ringing = pMeta?.len > 0 && prevPrepared.tick + pMeta.len > cur.tick;
          for (let b = 0; b < curAssign.length; b++) {
            const cn = curAssign[b];
            if (cn.s === pn.s) {
              if (cn.midi === pn.midi) trans -= 0.5;
              else if (ringing) trans += 3.5;
            }
          }
        }

        const total = ps.cost + v.emissionCost + trans;
        if (total < bestCost) {
          bestCost = total;
          bestPrev = pi;
          bestAnchor = v.anchorFret != null ? v.anchorFret : ps.carriedAnchor;
        }
      }

      nextStates.push({
        voicing: v,
        carriedAnchor: bestAnchor,
        cost: Number.isFinite(bestCost) ? bestCost : v.emissionCost,
        prevIdx: prevLayer.length > 0 ? bestPrev : -1,
      });
    }

    layers.push(nextStates);
  }

  // Backtrace optimal path
  const lastLayer = layers[layers.length - 1];
  let bestIdx = 0;
  for (let i = 1; i < lastLayer.length; i++) {
    if (lastLayer[i].cost < lastLayer[bestIdx].cost) bestIdx = i;
  }
  const totalCost = lastLayer[bestIdx] ? Math.round(lastLayer[bestIdx].cost * 100) / 100 : 0;

  const chosenPath = new Array(prepared.length);
  let curIdx = bestIdx;
  for (let t = prepared.length - 1; t >= 0; t--) {
    const state = layers[t][curIdx] || layers[t][0];
    chosenPath[t] = state;
    curIdx = state && state.prevIdx >= 0 ? state.prevIdx : 0;
  }

  let spanSum = 0;
  let spanCount = 0;
  let maxSpanObserved = 0;
  let positionShifts = 0;
  let lastAnchor = null;
  const allConflicts = [];

  const outBeats = prepared.map((prep, t) => {
    const state = chosenPath[t];
    const v = state.voicing;

    if (v.anchorFret != null) {
      if (lastAnchor != null && Math.abs(v.anchorFret - lastAnchor) >= 3) {
        positionShifts++;
      }
      lastAnchor = v.anchorFret;
      spanSum += v.span;
      spanCount++;
      if (v.span > maxSpanObserved) maxSpanObserved = v.span;
    }

    const outNotes = v.assignments.map((assign, ni) => {
      const meta = prep.playable[ni];
      const altPositions = prep.noteCandidates[ni]
        .filter(c => !(c.s === assign.s && c.f === assign.f))
        .sort((a, b) => a.f - b.f || a.s - b.s)
        .map(({ s, f }) => ({ s, f }));
      return {
        midi: assign.midi,
        note: midiToNoteName(assign.midi),
        s: assign.s,
        f: assign.f,
        physicalFret: assign.phys,
        ...(meta.len !== undefined ? { len: meta.len } : {}),
        ...(meta.voice !== undefined ? { voice: meta.voice } : {}),
        altPositions,
      };
    });

    for (const u of prep.unplayable) outNotes.push(u);
    for (const cf of prep.conflicts) allConflicts.push(cf);

    return {
      tick: prep.tick,
      playable: prep.conflicts.length === 0,
      ...(hasPerTickCapo ? { capos: [...prep.capos] } : {}),
      ...(hasPerTickTuning ? { tuning: [...prep.tuning] } : {}),
      anchorFret: v.anchorFret != null ? Math.round(v.anchorFret * 100) / 100 : null,
      span: v.span,
      notes: outNotes,
      conflicts: prep.conflicts,
    };
  });

  return {
    playable: allConflicts.length === 0,
    tuning: resolvedTuning,
    capos: resolvedCapos,
    totalCost,
    avgSpan: spanCount > 0 ? Math.round((spanSum / spanCount) * 100) / 100 : 0,
    maxSpanObserved,
    positionShifts,
    conflicts: allConflicts,
    beats: outBeats,
  };
}


  return {
    MAX_PLAYABLE_FRET,
    validateFingering,
    inferTuningAndCapo,
    optimizeFingering,
  };
}
