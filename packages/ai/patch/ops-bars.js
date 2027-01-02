// Transactional bar & percussion patch operations (set_hit, set_bar_meta, insert_bar, delete_bar).
import { resolveCapoSpec } from '../helpers.js';
import {
  VALID_HIT_KINDS,
  VALID_BAR_SFX_KINDS,
  parseNoteNameToMidi,
  parseHitToneInput,
  unlinkStringNote,
  trimBarEvents,
  resolveOpBar,
  resolveOpTick,
} from './shared.js';

export function applyOps(ctx) {
  const { op, idx, core, next, tr, bars, warnings, fail } = ctx;
  switch (op.op) {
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

        ctx.applied++;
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

        ctx.applied++;
        break;
      }

      case 'insert_bar': {
        let afterBar = op.afterBar;
        if (op.afterBarId !== undefined && op.afterBarId !== null) {
          const abRes = resolveOpBar(op, bars, 'afterBar', 'afterBarId');
          if (abRes.error) { fail(idx, abRes.error); break; }
          afterBar = abRes.bar;
        } else if (typeof afterBar === 'string') {
          const abRes = resolveOpBar(op, bars, 'afterBar', 'afterBarId');
          if (abRes.error) { fail(idx, abRes.error); break; }
          afterBar = abRes.bar;
        }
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
        if (op.copyFromBar !== undefined && op.copyFromBar !== null || (op.copyFromBarId !== undefined && op.copyFromBarId !== null)) {
          const cfRes = resolveOpBar(op, bars, 'copyFromBar', 'copyFromBarId');
          if (cfRes.error) { fail(idx, cfRes.error); break; }
          copyIdx = cfRes.barIdx;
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
          const freshBarId = typeof core.nextBarId === 'function'
            ? core.nextBarId(next, ctx.reservedBarIds)
            : null;
          if (freshBarId && ctx.reservedBarIds instanceof Set) {
            ctx.reservedBarIds.add(freshBarId);
          }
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
        ctx.applied++;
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
          if (typeof delBar?.id === 'string' && delBar.id.length >= 1 && delBar.id.length <= 64 && ctx.reservedBarIds instanceof Set) {
            ctx.reservedBarIds.add(delBar.id);
          }
          if (!delBar || !delBar.cols) continue;
          for (const tkKey of Object.keys(delBar.cols)) {
            const tx = Number(tkKey);
            for (let s = 0; s < 6; s++) unlinkStringNote(track.bars, br.barIdx, tx, s);
          }
        }
        core.deleteMasterBar(next, br.barIdx);
        ctx.applied++;
        break;
      }

    default:
      return false;
  }
  return true;
}
