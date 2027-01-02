// Transactional note & beat patch operations (set_note, delete_note, set_beat, clear_beat).
import {
  NH_OFFSETS,
  VALID_MODES,
  VALID_HIT_KINDS,
  VALID_PLUCK_ZONES,
  VALID_BAR_SFX_KINDS,
  parseHarmonicNodeOffset,
  parseNoteNameToMidi,
  stripForbiddenKeys,
  sanitizeFxObject,
  parseHitToneInput,
  validateAutoPercInput,
  parseRhFingerInput,
  validateRawP2Fx,
  getNoteNode,
  findNearbyNote,
  dropLinkBetween,
  unlinkStringNote,
  breakSplitNeighborLink,
  clearHarmonicFx,
  resolveOpBar,
  resolveOpTick,
} from './shared.js';

export function applyOps(ctx) {
  const { op, idx, core, next, tr, bars, warnings, fail } = ctx;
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
        ctx.applied++;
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
        ctx.applied++;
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
                  beatSlideErr = `Incompatible legato slide on string ${ns} at bar ${br.barIdx + 1} tick ${tick}.`;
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

        ctx.applied++;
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
        ctx.applied++;
        break;
      }

    default:
      return false;
  }
  return true;
}
