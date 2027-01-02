/* Genmu GTP Editor — Selection, Multi-Bar Clipboard, Transpose & String Shift */
;(function(global){
'use strict';

const G = (global.__genmuEditor = global.__genmuEditor || {});
const S = G.state;
const {
 STD_TUNING, NH_OFFSETS, AH_NODE_SEMITONES,
 uClamp, uClone, uNoteOct, isEn,
 getEffectiveCapoAt, getEffectiveTuningAt,
 makeColumn, makeBar, colHasPitch,
 getBeatAt, setWrittenBeat, reconcileRemovedTie,
 clearOrphanWrittenBeat, barStartTick,
 getActiveTrack, syncProjectTracks,
 clearBarContentLocal, replaceBarContentLocal, unlinkWholeBar, growMasterBarEnd, spliceMasterBarsLocal,
 getBarColumns, getNoteAt, getNearby, doDropLink, doUnlinkAt,
 doRemoveBeatContents, clipBeat, stepColPos, normalizeHost,
} = G;

function normSelection(sel){
 if(!sel) return null;
 if(sel.fromBar != null && sel.toBar != null){
  const a = { i: sel.fromBar, x: sel.fromX ?? 0 };
  const z = { i: sel.toBar, x: sel.toX ?? 0 };
  if(a.i < z.i || (a.i === z.i && a.x <= z.x)) return { fromBar: a.i, fromX: a.x, toBar: z.i, toX: z.x };
  return { fromBar: z.i, fromX: z.x, toBar: a.i, toX: a.x };
 }
 if(!sel.anchor || !sel.focus) return null;
 const a = sel.anchor, f = sel.focus;
 if(a.i < f.i || (a.i === f.i && a.x <= f.x)){
  return { fromBar: a.i, fromX: a.x, toBar: f.i, toX: f.x };
 }
 return { fromBar: f.i, fromX: f.x, toBar: a.i, toX: a.x };
}

function forEachInSelection(p, normSel, fn){
 for(let bi = normSel.fromBar; bi <= normSel.toBar && bi < p.bars.length; bi++){
  const b = p.bars[bi];
  const minX = bi === normSel.fromBar ? normSel.fromX : 0;
  const maxX = bi === normSel.toBar ? normSel.toX : b.len - 1;
  const ticks = new Set(Object.keys(b.cols || {}).map(Number));
  for(const r of b.rhythm || []) ticks.add(r.x);
  for(const h of b.hits || []) ticks.add(h[0]);
  for(const se of b.sfx || []) ticks.add(se[0]);
  for(const x of [...ticks].sort((a, z) => a - z)){
   if(x >= minX && x <= maxX) fn(bi, x, b.cols?.[x] || null, b);
  }
 }
}

function extendSelection(rawHost, dx){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return null;
 const existing = host.getSelection();
 const anchor = existing?.anchor ? { ...existing.anchor } : { i: cur.i, x: cur.x };
 const next = stepColPos(p, cur, host.getStep(), dx);
 const nextSel = { anchor, focus: { i: next.i, x: next.x } };
 host.selectCell(next.i, next.x, cur.s);
 host.setSelection(nextSel);
 return nextSel;
}

function copyRhythmAt(b, x){
 const explicit = (b.rhythm || []).filter(r => r.x === x).map(uClone);
 if(explicit.length) return explicit;
 // Keep a standalone legacy hit's inferred time when its neighbours change.
 const r = getBeatAt(b, x);
 return r && !r.secondary ? [writtenBeat(x, r.len)] : [];
}

function copySelection(rawHost, cut = false){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return null;

 const sel = normSelection(host.getSelection());
 const region = host.getRegion();

 // Case 1: Granular beat/range selection across bars
 if(sel){
  const startAbs = barStartTick(p, sel.fromBar) + sel.fromX;
  const items = [];
  const toClear = [];

  for(let bi = sel.fromBar; bi <= sel.toBar && bi < p.bars.length; bi++){
   const b = p.bars[bi];
   const bTick = barStartTick(p, bi);
   const minX = bi === sel.fromBar ? sel.fromX : 0;
   const maxX = bi === sel.toBar ? sel.toX : b.len - 1;

   const ticks = new Set();
   for(const k of Object.keys(b.cols || {})) ticks.add(+k);
   for(const r of b.rhythm || []) ticks.add(r.x);
   for(const h of b.hits || []) ticks.add(h[0]);
   for(const se of b.sfx || []) ticks.add(se[0]);
   for(const k of Object.keys(b.annotations || {})) ticks.add(+k);
   for(const t of b.stops || []) ticks.add(t);

   for(const x of [...ticks].sort((a, z) => a - z)){
    if(x < minX || x > maxX) continue;
    const col = b.cols?.[x] ? uClone(b.cols[x]) : null;
    const rhythm = copyRhythmAt(b, x);
    const hits = b.hits ? b.hits.filter(h => h[0] === x).map(uClone) : [];
    const sfx = b.sfx ? b.sfx.filter(se => se[0] === x).map(uClone) : [];
    const annotation = b.annotations?.[x] ?? null;
    const stop = !!(b.stops?.includes(x));
    const keepRingRest = !!(rhythm.some(rk => rk.rest) && Array.isArray(b.stops) && !b.stops.includes(x));
    items.push({ relTick: bTick + x - startAbs, col, rhythm, hits, sfx, annotation, stop, keepRingRest });
    toClear.push([bi, x]);
   }
  }

  S._clipboard = {
   kind: 'beats',
   items,
   tuning: p.tuning.join(','),
   capo: p.capo || 0,
   count: items.length,
  };

  if(cut && toClear.length){
   host.change(() => {
    for(const [bi, x] of toClear) doRemoveBeatContents(p, bi, x);
   }, false);
   host.setSelection(null);
  }
  host.notify(`${cut ? '已剪切' : '已复制'} ${items.length} 拍内容 (Ctrl+V 粘贴至光标处)`);
  return S._clipboard;
 }

 // Case 2: Whole-bar region selected (single-track content edit; never deletes master bars of other tracks)
 if(region && region.hi > region.lo){
  const bars = uClone(p.bars.slice(region.lo, region.hi));
  S._clipboard = {
   kind: 'bars',
   bars,
   fromCut: !!cut,
   tuning: p.tuning.join(','),
   capo: p.capo || 0,
   count: bars.length,
  };
  if(cut){
   host.change(() => {
    for(let bi = region.lo; bi < region.hi && bi < p.bars.length; bi++){
     unlinkWholeBar(p, bi);
     clearBarContentLocal(p.bars[bi]);
    }
    cur.i = uClamp(region.lo, 0, p.bars.length - 1);
    cur.x = 0;
    syncProjectTracks(p);
   }, false);
   host.setRegion(null);
  }
  host.notify(cut
   ? (isEn() ? `Cut content of ${bars.length} bar(s)` : `已剪切 ${bars.length} 小节内容`)
   : (isEn() ? `Copied ${bars.length} bar(s)` : `已复制 ${bars.length} 小节`));
  return S._clipboard;
 }

 // Case 3: Single current beat at cursor
 const b = p.bars[cur.i];
 if(!b) return null;
 const x = cur.x;
 const item = {
  relTick: 0,
  col: b.cols?.[x] ? uClone(b.cols[x]) : null,
  rhythm: copyRhythmAt(b, x),
  hits: b.hits ? b.hits.filter(h => h[0] === x).map(uClone) : [],
  sfx: b.sfx ? b.sfx.filter(se => se[0] === x).map(uClone) : [],
  annotation: b.annotations?.[x] ?? null,
  stop: !!(b.stops?.includes(x)),
  keepRingRest: !!(copyRhythmAt(b, x).some(rk => rk.rest) && Array.isArray(b.stops) && !b.stops.includes(x)),
 };
 S._clipboard = {
  kind: 'beats',
  items: [item],
  tuning: p.tuning.join(','),
  capo: p.capo || 0,
  count: 1,
 };
 if(cut){
  host.change(() => { doRemoveBeatContents(p, cur.i, x); }, false);
 }
 host.notify(cut ? '已剪切当前拍' : '已复制当前拍');
 return S._clipboard;
}

function pasteSelection(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return false;
 if(!S._clipboard){
  host.notify('剪贴板为空，请先按 Ctrl+C 复制');
  return false;
 }

 if(S._clipboard.kind === 'bars'){
  const count = S._clipboard.bars.length;
  const multiTrack = Array.isArray(p.tracks) && p.tracks.length > 1;
  if(multiTrack || S._clipboard.fromCut){
   // Single-track content paste onto active track starting at cur.i;
   // grows master timeline across ALL tracks only if pasting past end.
   if(cur.i + count > 5000){
    host.notify(isEn() ? 'Exceeds 5000 bar limit' : '超出 5000 小节上限');
    return false;
   }
   const at = cur.i;
   host.change(() => {
    for(let k = 0; k < count; k++){
     if(at + k >= p.bars.length){
      growMasterBarEnd(p, S._clipboard.bars[k]);
     }
     unlinkWholeBar(p, at + k);
     replaceBarContentLocal(p.bars[at + k], S._clipboard.bars[k]);
    }
    cur.i = at; cur.x = 0;
    syncProjectTracks(p);
   }, false);
   host.setRegion({ lo: at, hi: at + count });
   host.notify(isEn() ? `Pasted ${count} bar(s)` : `已粘贴 ${count} 小节`);
   return true;
  }
  // Single-track copy-paste: insert copied bars after current bar
  if(p.bars.length + count > 5000){
   host.notify(isEn() ? 'Exceeds 5000 bar limit' : '超出 5000 小节上限');
   return false;
  }
  const at = cur.i + 1;
  host.change(() => {
   spliceMasterBarsLocal(p, at, 0, uClone(S._clipboard.bars));
   cur.i = at; cur.x = 0;
   syncProjectTracks(p);
  }, false);
  host.setRegion({ lo: at, hi: at + count });
  host.notify(isEn() ? `Pasted ${count} bar(s)` : `已粘贴 ${count} 小节`);
  return true;
 }

 // Beat-level paste starting at cursor (cur.i, cur.x)
 if(!S._clipboard.items.length){
  host.notify('剪贴板内无可粘贴音符');
  return false;
 }

 const originAbs = barStartTick(p, cur.i) + cur.x;
 let endPos = { i: cur.i, x: cur.x };

 host.change(() => {
  for(const item of S._clipboard.items){
   const abs = originAbs + item.relTick;
   // Locate destination bar & local tick, growing bars if needed
   let bi = 0, acc = 0;
   while(bi < p.bars.length && acc + p.bars[bi].len <= abs){
    acc += p.bars[bi].len;
    bi++;
   }
   while(bi >= p.bars.length){
    if(p.bars.length >= 5000) break;
    const ref = p.bars.at(-1) || makeBar();
    growMasterBarEnd(p, ref);
    if(acc + p.bars[bi].len <= abs){
     acc += p.bars[bi].len;
     bi++;
    }
   }
   if(bi >= p.bars.length) continue;
   const b = p.bars[bi];
   const lx = Math.round(abs - acc);
   if(lx < 0 || lx >= b.len) continue;

   // Clear existing slot cleanly before pasting
   doRemoveBeatContents(p, bi, lx);

   if(item.col) b.cols[lx] = uClone(item.col);
   if(item.rhythm?.length){
    b.rhythm = (b.rhythm || []).filter(r => r.x !== lx);
    for(const r of item.rhythm){
     const nr = uClone(r);
     nr.x = lx;
     if(nr.len > 0) b.rhythm.push(clipBeat(nr, b.len - lx));
    }
    b.rhythm.sort((a, z) => a.x - z.x);
   }
   if(item.hits?.length){
    b.hits = (b.hits || []).filter(h => h[0] !== lx);
    for(const h of item.hits){
     const nh = uClone(h); nh[0] = lx;
     b.hits.push(nh);
    }
    b.hits.sort((a, z) => a[0] - z[0]);
   }
   if(item.sfx?.length){
    b.sfx = (b.sfx || []).filter(se => se[0] !== lx);
    for(const se of item.sfx){
     const nse = uClone(se); nse[0] = lx;
     b.sfx.push(nse);
    }
    if(typeof normalizeBarSfx === 'function') b.sfx = normalizeBarSfx(b.sfx, b.len);
    else b.sfx.sort((a, z) => a[0] - z[0]);
   }
   if(item.annotation != null){
    b.annotations ??= {};
    b.annotations[lx] = item.annotation;
   }
   if(item.stop){
    b.stops = [...new Set([...(b.stops || []), lx])].sort((a, z) => a - z);
   }else if(item.keepRingRest){
    b.stops = (b.stops || []).filter(t => t !== lx);
   }
   endPos = { i: bi, x: lx };
  }
  syncProjectTracks(p);
 }, false);

 host.setSelection(S._clipboard.items.length > 1 ? { anchor: { i: cur.i, x: cur.x }, focus: endPos } : null);
 host.notify(`已粘贴 ${S._clipboard.items.length} 拍`);
 return true;
}

function transposeSelection(rawHost, semis){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur || !semis) return false;

 const sel = normSelection(host.getSelection());
 const targets = [];

 if(sel){
  forEachInSelection(p, sel, (bi, x, c) => {
   if(!c) return;
   for(let s = 0; s < 6; s++){
    if(c.f[s] != null && !c.fx?.[s]?.dead) targets.push({ bi, x, s, c });
   }
  });
 }else{
  const c = p.bars[cur.i]?.cols?.[cur.x];
  if(c){
   if(c.f[cur.s] != null && !c.fx?.[cur.s]?.dead){
    targets.push({ bi: cur.i, x: cur.x, s: cur.s, c });
   }else{
    for(let s = 0; s < 6; s++){
     if(c.f[s] != null && !c.fx?.[s]?.dead) targets.push({ bi: cur.i, x: cur.x, s, c });
    }
   }
  }
 }

 if(!targets.length){
  host.notify('没有可移调的音符');
  return false;
 }

 // Validate 0..24 fret bounds (allow bringing >24 notes back inward), harmonic touch <= 36, and natural/open-tap harmonic physical nodes
 const NH_PREF_NODES = [12, 7, 5, 19, 9, 4, 16, 3];
 const resolvedNhTarget = new Map();
 const isStoppedHarmAt = (fx, open, f) => {
  if(!fx || fx.pitch == null) return false;
  if(typeof stoppedHarmonic === 'function') return stoppedHarmonic(fx, open, f);
  if(fx.harmonicType === 2) return true;
  if(fx.harmonicType === 4 && (fx.beforeTH?.fret === 0 || (Number.isFinite(fx.touch) && Math.abs(fx.touch - f) < 1))) return false;
  return !!(fx.tapH && f > 0 && fx.harmonicType !== 1);
 };
 for(const t of targets){
  const curF = t.c.f[t.s];
  const fx = t.c.fx?.[t.s];
  const barTuning = getEffectiveTuningAt(p, t.bi, t.x, { settled: true });
  const open = (barTuning[t.s] ?? STD_TUNING[t.s]) + getEffectiveCapoAt(p, t.bi, t.x)[t.s];
  const isStoppedHarm = isStoppedHarmAt(fx, open, curF);
  const isNaturalHarm = !!(fx?.pitch != null && !isStoppedHarm);
  if(isNaturalHarm){
   const curSounding = typeof noteSoundingMidiAt === 'function'
    ? noteSoundingMidiAt(fx, curF, open, open)
    : (fx.pitch != null ? fx.pitch : (open + (NH_OFFSETS[curF] ?? curF)));
   const wantPitch = Math.round(curSounding + semis);
   const matchNode = NH_PREF_NODES.find(nf => Math.round(open + NH_OFFSETS[nf]) === wantPitch);
   if(matchNode == null){
    host.notify(isEn() ? 'No physical natural harmonic node matches transposed pitch' : '该弦无对应移调音高的自然泛音节点，无法移调');
    return false;
   }
   resolvedNhTarget.set(t, { nf: matchNode, pitch: open + NH_OFFSETS[matchNode], keepHt: fx.harmonicType === 4 ? 4 : 1 });
   continue;
  }
  const nf = curF + semis;
  if(nf < 0 || (nf > 24 && nf > curF)){
   host.notify('已达 0–24 品界限，无法继续移调');
   return false;
  }
  if(isStoppedHarm){
   const off = (fx.touch != null && fx.touch > curF) ? (fx.touch - curF) : 12;
   if(nf + off > 36){
    host.notify('泛音触点超出 36 品界限，无法继续移调');
    return false;
   }
  }
 }

 const targetKeys = new Set(targets.map(t => `${t.bi}:${t.x}:${t.s}`));

 host.change(() => {
  for(const t of targets){
   const oldF = t.c.f[t.s];
   const nhPlan = resolvedNhTarget.get(t);
   const newF = nhPlan ? nhPlan.nf : (oldF + semis);
   const barTuning = getEffectiveTuningAt(p, t.bi, t.x, { settled: true });
   const open = (barTuning[t.s] ?? STD_TUNING[t.s]) + getEffectiveCapoAt(p, t.bi, t.x)[t.s];
   t.c.f[t.s] = newF;
   const fx = t.c.fx?.[t.s];
   if(fx){
    if(nhPlan){
     fx.harmonicType = nhPlan.keepHt;
     fx.touch = newF;
     fx.pitch = nhPlan.pitch;
     delete fx.verifyNode;
     delete fx.capoShift;
    }else if(fx.pitch != null && isStoppedHarmAt(fx, open, oldF)){
     const rawOff = (fx.touch != null && fx.touch > oldF) ? Math.round(fx.touch - oldF) : null;
     const nodeOff = rawOff != null && AH_NODE_SEMITONES[rawOff] != null ? rawOff : 12;
     const semi = rawOff != null && AH_NODE_SEMITONES[rawOff] != null
      ? AH_NODE_SEMITONES[rawOff]
      : (Number.isFinite(fx.pitch) ? Math.round(fx.pitch - (open + oldF)) : 12);
     fx.pitch = open + newF + (semi > 0 && semi <= 36 ? semi : 12);
     if(rawOff != null && rawOff !== 12) fx.touch = newF + rawOff;
     else if(nodeOff === 12) delete fx.touch;
     if(fx.beforeTH?.kind === 'nh') fx.beforeTH = { kind: 'nh' };
     if(fx.beforeAH?.kind === 'nh') fx.beforeAH = { kind: 'nh' };
    }
    // Keep slide delta consistent if destination wasn't also transposed
    if(fx.slide && !fx.exit){
     const next = getNearby(p, { i: t.bi, x: t.x, s: t.s }, 1);
     if(next && !targetKeys.has(`${next.i}:${next.x}:${next.s}`)){
      fx.slide = next.f - newF;
      if(fx.slide === 0) doDropLink(getNoteAt(p, t.bi, t.x, t.s), next);
     }
    }
   }
   // Also update incoming slide from an untransposed previous note
   const prev = getNearby(p, { i: t.bi, x: t.x, s: t.s }, -1);
   if(prev && prev.fx.slide && !prev.fx.exit && !targetKeys.has(`${prev.i}:${prev.x}:${prev.s}`)){
    prev.fx.slide = newF - prev.f;
    if(prev.fx.slide === 0) doDropLink(prev, getNoteAt(p, t.bi, t.x, t.s));
   }
  }
 }, false);

 const c = p.bars[cur.i]?.cols?.[cur.x];
 if(c && colHasPitch(c)){
  if(targets.length === 1) host.previewNote(targets[0].s, c.f[targets[0].s], c);
  else host.audition(c, false);
 }
 host.notify(`已${semis > 0 ? '升高' : '降低'} ${Math.abs(semis)} 个半音 (${targets.length} 音)`);
 return true;
}

function shiftString(rawHost, deltaS){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur || !deltaS) return false;

 const targetS = cur.s + deltaS;
 if(targetS < 0 || targetS > 5){
  host.notify('已到最外侧琴弦');
  return false;
 }
 const b = p.bars[cur.i];
 const c = b?.cols?.[cur.x];
 if(!c || c.f[cur.s] == null) return false;

 const curFret = c.f[cur.s];
 const barCapos = getEffectiveCapoAt(p, cur.i, cur.x);
 const onsetTuning = getEffectiveTuningAt(p, cur.i, cur.x, { settled: false, exact: true });
 const settledTuning = getEffectiveTuningAt(p, cur.i, cur.x, { settled: true });
 const openSrc = (onsetTuning[cur.s] ?? STD_TUNING[cur.s]) + barCapos[cur.s];
 const openDst = (onsetTuning[targetS] ?? STD_TUNING[targetS]) + barCapos[targetS];
 const settledSrc = (settledTuning[cur.s] ?? STD_TUNING[cur.s]) + barCapos[cur.s];
 const settledDst = (settledTuning[targetS] ?? STD_TUNING[targetS]) + barCapos[targetS];
 const srcFxCheck = c.fx?.[cur.s];
 const isStoppedHarmSrc = !!(srcFxCheck?.pitch != null && (typeof stoppedHarmonic === 'function'
  ? stoppedHarmonic(srcFxCheck, settledSrc, curFret)
  : (srcFxCheck.harmonicType === 2 || (!(srcFxCheck.harmonicType === 4 && (srcFxCheck.beforeTH?.fret === 0 || (Number.isFinite(srcFxCheck.touch) && Math.abs(srcFxCheck.touch - curFret) < 1))) && srcFxCheck.tapH && curFret > 0 && srcFxCheck.harmonicType !== 1))));
 const isNaturalHarmSrc = !!(srcFxCheck?.pitch != null && !isStoppedHarmSrc);
 const NH_PREF_NODES = [12, 7, 5, 19, 9, 4, 16, 3];
 let midi = openSrc + curFret;
 let newFret = midi - openDst;
 if(isNaturalHarmSrc){
  midi = typeof noteSoundingMidiAt === 'function'
   ? noteSoundingMidiAt(srcFxCheck, curFret, openSrc, settledSrc)
   : (srcFxCheck.pitch != null ? srcFxCheck.pitch : (openSrc + (NH_OFFSETS[curFret] ?? curFret)));
  const matchNode = NH_PREF_NODES.find(nf => Math.abs((openDst + NH_OFFSETS[nf]) - midi) < 1e-4);
  if(matchNode == null){
   host.notify(isEn() ? `No matching natural harmonic node on string ${targetS + 1}` : `${targetS + 1} 弦无同音自然泛音节点`);
   return false;
  }
  newFret = matchNode;
 }else{
  if(Math.abs(newFret - Math.round(newFret)) >= 1e-4){
   host.notify(isEn() ? `No exact fret match on string ${targetS + 1} during fractional peg glide` : `${targetS + 1} 弦在拧弦滑变中途无精确同音品位`);
   return false;
  }
  newFret = Math.round(newFret);
  if(newFret < 0 || newFret > 24){
   host.notify(`${targetS + 1} 弦无同音品位 (0–24 品)`);
   return false;
  }
  if(isStoppedHarmSrc){
   const checkOff = (srcFxCheck.touch != null && srcFxCheck.touch > curFret) ? Math.round(srcFxCheck.touch - curFret) : 12;
   if(newFret + checkOff > 36){
    host.notify(`${targetS + 1} 弦泛音触点超出 36 品`);
    return false;
   }
  }
 }
 if(c.f[targetS] != null){
  host.notify(`${targetS + 1} 弦当前拍已有音符`);
  return false;
 }

 const srcS = cur.s;
 host.change(() => {
  doUnlinkAt(p, cur.i, cur.x, srcS);
  const srcFx = c.fx?.[srcS] ? uClone(c.fx[srcS]) : null;
  c.f[srcS] = null;
  c.f[targetS] = newFret;
  if(c.fx) delete c.fx[srcS];
  if(srcFx){
   // Clear stale links, preserve pitch/harmonics/expression
   for(const k of ['slide', 'slideLegato', 'exit', 'glideIn', 'link', 'legato', 'beforeSlide']) delete srcFx[k];
   if(isNaturalHarmSrc){
    srcFx.harmonicType = srcFx.harmonicType === 4 ? 4 : 1;
    srcFx.touch = newFret;
    srcFx.pitch = settledDst + NH_OFFSETS[newFret];
    delete srcFx.verifyNode;
    delete srcFx.capoShift;
   }else if(isStoppedHarmSrc){
    const rawOff = (srcFx.touch != null && srcFx.touch > curFret) ? Math.round(srcFx.touch - curFret) : null;
    const semi = rawOff != null && AH_NODE_SEMITONES[rawOff] != null
     ? AH_NODE_SEMITONES[rawOff]
     : (Number.isFinite(srcFx.pitch) ? Math.round(srcFx.pitch - (settledSrc + curFret)) : 12);
    srcFx.pitch = settledDst + newFret + (semi > 0 && semi <= 36 ? semi : 12);
    if(rawOff != null && rawOff !== 12) srcFx.touch = newFret + rawOff;
    else delete srcFx.touch;
    if(srcFx.beforeTH?.kind === 'nh') srcFx.beforeTH = { kind: 'nh' };
    if(srcFx.beforeAH?.kind === 'nh') srcFx.beforeAH = { kind: 'nh' };
   }
   c.fx ??= {};
   c.fx[targetS] = srcFx;
  }
  cur.s = targetS;
 }, false);

 host.previewNote(targetS, newFret, c);
 host.notify(`换弦至 ${targetS + 1} 弦 ${newFret} 品 · ${uNoteOct(Math.round(midi))}`);
 return true;
}


Object.assign(G, {
 normSelection,
 forEachInSelection,
 extendSelection,
 copyRhythmAt,
 copySelection,
 pasteSelection,
 transposeSelection,
 shiftString,
});
})(typeof window !== 'undefined' ? window : globalThis);
