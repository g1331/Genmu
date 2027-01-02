// Transactional track & performance patch operations (set_tuning, set_track, set_acoustics, reset_performance).
import { resolveTuning, resolveCapoSpec } from '../helpers.js';
import {
  PERFORMANCE_FX_KEYS,
  parseNoteNameToMidi,
  parseAcousticsInput,
  resolveOpBar,
  resolveOpTick,
} from './shared.js';

export function applyOps(ctx) {
  const { op, idx, core, next, tr, bars, warnings, fail } = ctx;
  switch (op.op) {
      case 'set_tuning': {
        if (op.bar !== undefined || op.barId !== undefined) {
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
            fail(idx, `Bar ${br.barIdx + 1} already has maximum 64 tuningChanges entries.`);
            break;
          }
          const harmSnap = core.snapshotSettledHarmonics(tr, [strIdx]);
          b.tuningChanges = curList.filter(e => !(e[0] === tk.tick && e[1] === strIdx));
          b.tuningChanges.push([tk.tick, strIdx, tMidi, Math.round(ramp)]);
          b.tuningChanges.sort((a, z) => (a[0] - z[0]) || (a[1] - z[1]));
          core.reconcileSettledHarmonics(tr, harmSnap);
          ctx.applied++;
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
        ctx.applied++;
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
          ctx.trackSelectionChanged = true;
          ctx.applied++;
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
        if (addOpts.select) ctx.trackSelectionChanged = true;
        ctx.applied++;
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
      ctx.applied++;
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
      ctx.applied++;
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
      ctx.applied++;
      break;
    }
    default:
      return false;
  }
  return true;
}
