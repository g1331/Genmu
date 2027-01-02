// Transactional technique patch operation (set_technique: links, slides, harmonics, bends, fingerings, SFX).
import {
  NH_OFFSETS,
  VALID_PLUCK_ZONES,
  VALID_TECHNIQUES,
  parseHarmonicNodeOffset,
  validateAutoPercInput,
  parseRhFingerInput,
  getNoteNode,
  findNearbyNote,
  dropLinkBetween,
  unlinkStringNote,
  clearHarmonicFx,
  resolveOpBar,
  resolveOpTick,
} from './shared.js';

export function applyOps(ctx) {
  const { op, idx, core, next, tr, bars, warnings, fail } = ctx;
  switch (op.op) {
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
            techErr = `Technique "${tech}" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
                warnings.push(`bar ${br.barIdx + 1} tick ${tick} string ${ts}: marked ${tech} without matching neighbor note.`);
              }
            }
          }
        } else if (tech === 'slide' || tech === 'shift') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "${tech}" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "slideIn" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "slideOut" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "vibrato" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "dead" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "palmMute" requires at least one note at bar ${br.barIdx + 1} tick ${tick}.`;
          } else {
            const targets = s != null ? [s] : c.f.map((v, j) => (v != null ? j : -1)).filter(j => j >= 0);
            if (s != null && c.f[s] == null) {
              techErr = `No note on string ${s} at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "buzz" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "nh" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "ah" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "th" requires at least one note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "letRing" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
          } else {
            const targets = s != null ? [s] : c.f.map((v, j) => (v != null ? j : -1)).filter(j => j >= 0);
            if (s != null && c.f[s] == null) {
              techErr = `No note on string ${s} at bar ${br.barIdx + 1} tick ${tick}.`;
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
              techErr = `Technique "tambora" requires at least 1 pitched note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "tremolo" requires at least one note at bar ${br.barIdx + 1} tick ${tick}.`;
          } else {
            const targets = s != null
              ? [s]
              : c.f.map((v, j) => (v != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
            if (!targets.length || (s != null && (c.f[s] == null || c.fx?.[s]?.dead))) {
              techErr = `No non-dead note on target string at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "${tech}" requires at least one note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "bend" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "grace" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "lht" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
              techErr = `Technique "rht" requires a non-dead note on string ${s} at bar ${br.barIdx + 1} tick ${tick}.`;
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
              techErr = `Technique "rht" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
            } else {
              c.rightTap = true;
              if (c.fx) for (let j = 0; j < 6; j++) if (c.fx[j]?.rightTap != null) delete c.fx[j].rightTap;
            }
          }
        } else if (tech === 'wideVib' || tech === 'neckVib') {
          const c = b.cols[tick];
          const ts = pickTargetString(c);
          if (ts == null || c?.f?.[ts] == null) {
            techErr = `Technique "${tech}" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "${tech}" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
          } else {
            const targets = s != null ? [s] : c.f.map((v, j) => (v != null ? j : -1)).filter(j => j >= 0);
            if (s != null && c.f[s] == null) {
              techErr = `No note on string ${s} at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "${tech}" requires a note at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "snap" requires at least one note at bar ${br.barIdx + 1} tick ${tick}.`;
          } else {
            const targets = s != null
              ? [s]
              : c.f.map((v, j) => (v != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
            if (!targets.length || (s != null && (c.f[s] == null || c.fx?.[s]?.dead))) {
              techErr = `No non-dead note on target string for "snap" at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "nailClick" requires at least one note at bar ${br.barIdx + 1} tick ${tick}.`;
          } else {
            const targets = s != null
              ? [s]
              : c.f.map((v, j) => (v != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
            if (!targets.length || (s != null && (c.f[s] == null || c.fx?.[s]?.dead))) {
              techErr = `No non-dead note on target string for "nailClick" at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "zone" requires at least one note at bar ${br.barIdx + 1} tick ${tick}.`;
          } else {
            const targets = s != null
              ? [s]
              : c.f.map((v, j) => (v != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
            if (!targets.length || (s != null && (c.f[s] == null || c.fx?.[s]?.dead))) {
              techErr = `No non-dead note on target string for "zone" at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "rhFinger" requires at least one note at bar ${br.barIdx + 1} tick ${tick}.`;
          } else {
            const targets = s != null
              ? [s]
              : c.f.map((v, j) => (v != null && !c.fx?.[j]?.dead ? j : -1)).filter(j => j >= 0);
            if (!targets.length || (s != null && (c.f[s] == null || c.fx?.[s]?.dead))) {
              techErr = `No non-dead note on target string for "rhFinger" at bar ${br.barIdx + 1} tick ${tick}.`;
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
            techErr = `Technique "autoPerc" requires at least one note at bar ${br.barIdx + 1} tick ${tick}.`;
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
        ctx.applied++;
        break;
      }

    default:
      return false;
  }
  return true;
}
