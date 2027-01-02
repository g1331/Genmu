/* Genmu GTP Editor — Rhythm Durations, Dynamics, Links & Technique Actions */
;(function(global){
'use strict';

const G = (global.__genmuEditor = global.__genmuEditor || {});
const S = G.state;
const {
 NOTE_NAMES, STD_TUNING, DURATIONS, DOTTED_LENS, DOUBLE_DOTTED_LENS,
 TRIPLET_MAP, TRIPLET_REV, QUINT_MAP, QUINT_REV, SEXT_MAP, DYNAMICS,
 NH_OFFSETS, PRIMARY_NH_FRETS, AH_NODE_CYCLE, TH_NODE_CYCLE, AH_NODE_SEMITONES,
 uClamp, uClone, uPitch, uNoteOct, uEsc, isEn,
 getEffectiveCapoAt, getEffectiveTuningAt,
 makeColumn, makeBar, colHasPitch, colIsDeadStroke, colIsBoardStroke, colIsOctaveHarmonic,
 getBeatAt, inferDenDots, setWrittenBeat, hasTieBetween, tieChainEndAbs, reconcileRemovedTie,
 resolveSlotForTechnique, clearOrphanWrittenBeat, removeAutoDeadStrings, barStartTick,
 findPrevSoundingBeat, getActiveTrack, syncProjectTracks, spliceMasterBarsLocal,
 getNoteAt, getNearby, getLinkKind, doDropLink, doUnlinkAt, doClearRoll,
 doRemoveBeatContents, clipBeat, nearestDynamic, normalizeHost,
} = G;

function getEffectiveDuration(host){
 const p = host.getProject(), cur = host.getPos();
 const b = p?.bars?.[cur.i];
 const c = b?.cols?.[cur.x];
 const r = getBeatAt(b, cur.x);
 const fx = c?.fx?.[cur.s];
 const isRest = !!(r?.rest && !colHasPitch(c));
 const isTie = !!(r?.tie && !colHasPitch(c));
 if(isRest || isTie) return { len: r.len || host.getStep(), isRest, isTie, hasNote: false, r };
 if(fx?.len && !(S.autoShift && r?.len)) return { len: fx.len, isRest: false, hasNote: c?.f?.[cur.s] != null, r };
 if(r?.len) return { len: r.len, isRest: false, hasNote: colHasPitch(c), r };
 return { len: host.getStep(), isRest: false, hasNote: colHasPitch(c), r: null };
}

// A tie has its own written duration, but the whole chain sounds from
// the preceding chord. Follow the written continuation across bar lines.
function updateTieLength(p, cur, isTie, len){
 let end = cur.x + len;
 let bi = cur.i;
 let total = len;
 while(bi < p.bars.length){
  const b = p.bars[bi];
  if(end === b.len){ bi++; end = 0; continue; }
  const r = getBeatAt(b, end);
  if(!r?.tie || !(end + r.len > end) || colHasPitch(b.cols[end])) break;
  total += r.len;
  end += r.len;
 }
 if(!isTie && total === len) return;
 const prev = isTie ? findPrevSoundingBeat(p, cur.i, cur.x) : null;
 if(isTie && !prev) return;
 const col = prev ? prev.col : p.bars[cur.i].cols[cur.x];
 if(prev) total += barStartTick(p, cur.i) + cur.x - prev.absTick;
 col.fx ??= {};
 for(let j = 0; j < 6; j++){
  if(col.f[j] == null || col.fx[j]?.dead) continue;
  const fx = col.fx[j] ??= {};
  if(fx.len !== 0 && !fx.naturalLength) fx.len = total;
 }
}

function setDuration(host, newLen, {updateGrid = true, tuplet = 0, preserveStop = false} = {}){
 const p = host.getProject(), cur = { ...host.getPos() };
 const b = p?.bars?.[cur.i];
 if(!b) return;
 const c = b.cols?.[cur.x];
 const r = getBeatAt(b, cur.x);
 const isRest = !!(r?.rest && !colHasPitch(c));
 const isTie = !!(r?.tie && !colHasPitch(c));
 const clampedLen = uClamp(Math.round(newLen), 60, Math.max(3840, b.len));
 const keepRestRing = preserveStop || (isRest && Array.isArray(b.stops) && !b.stops.includes(cur.x));

 const setGrid = () => {
  if(!updateGrid) return;
  const isValidGrid = DURATIONS.includes(clampedLen) || DOTTED_LENS.includes(clampedLen) || DOUBLE_DOTTED_LENS.includes(clampedLen) || !!TRIPLET_REV[clampedLen] || !!QUINT_REV[clampedLen] || (tuplet === 6 && [320, 160, 80].includes(clampedLen));
  if(isValidGrid){
   const nextDots = DOUBLE_DOTTED_LENS.includes(clampedLen) ? 2 : DOTTED_LENS.includes(clampedLen) ? 1 : 0;
   const nextTup = tuplet || (QUINT_REV[clampedLen] ? 5 : TRIPLET_REV[clampedLen] ? 3 : 0);
   S._pendingGridSpec = { len: clampedLen, dots: nextDots, tuplet: nextTup };
   host.setStep(clampedLen);
  }
 };
 if(!isRest && !isTie && !colHasPitch(c) && !b.hits?.some(h => h[0] === cur.x) && !b.sfx?.some(se => se[0] === cur.x)){
  setGrid();
  G.syncPalette(host);
  return true;
 }
 const shift = S.autoShift && typeof durationShift === 'function' ? durationShift(b, cur.x, clampedLen) : null;
 const commit = () => {
  if(host.getProject() !== p || p.bars[cur.i] !== b) return;
  setGrid();
  host.change(() => {
   if(shift){
    const carried = shiftDurationTail(b, shift);
    if(carried) spliceMasterBarsLocal(p, cur.i + 1, 0, [carried]);
   }
   setWrittenBeat(b, cur.x, clampedLen, isRest, isTie, { tuplet, preserveStop: keepRestRing });
   if(c && colHasPitch(c)){
    c.fx ??= {};
    // Apply duration to current note (or all pitched notes if cursor string is empty)
    const targets = c.f[cur.s] != null ? [cur.s] : c.f.map((v, s) => v != null ? s : -1).filter(s => s >= 0);
    for(const s of targets){
     c.fx[s] ??= {};
     if(S.autoShift && updateGrid && c.fx[s].naturalLength) continue;
     delete c.fx[s].naturalLength;
     delete c.fx[s].tieOrigLen;
     c.fx[s].len = clampedLen;
     c.fx[s].strict = true;
    }
   }
   if(isTie || colHasPitch(c)) updateTieLength(p, cur, isTie, clampedLen);
  }, false);
 };
 if(shift?.blocked || shift?.overflow){
  // Restore the inspector before the dialog so Escape also leaves it unchanged.
  host.redraw();
  const en = isEn();
  if(shift.blocked || p.bars.length >= 5000){
   host.notify(shift.exceedsBar
    ? (en ? 'Not enough room left in this bar for that duration. Move the beat or turn off Auto shift.' : '当前位置到小节末剩余拍数不足，无法超出小节线；请调整位置或关闭自动顺延。')
    : (en ? 'Cannot shift without affecting other events. Choose another duration or turn off Auto shift.' : '顺延会影响其他记号，请换一个时值或关闭自动顺延。'));
  }else{
   host.dialog(en ? 'This bar is full' : '当前小节放不下',
    en ? '<p>Move overflowing beats to a new bar? Other tracks get an empty bar at the same position. Later bars move together.</p>'
       : '<p>将放不下的拍子移到新增小节？其他轨道会在同一位置插入空小节，后续小节一起后移。</p>',
    en ? 'Shift and add bar' : '顺延并新增小节', commit);
  }
  return false;
 }
 commit();
 return true;
}

function stepDuration(host, direction){
 // direction = +1 -> halve duration (GP8 '+' / '=': 3840 -> 1920 -> 960 -> 480 -> 240 -> 120)
 // direction = -1 -> double duration (GP8 '-': 120 -> 240 -> 480 -> 960 -> 1920 -> 3840)
 const { len, r } = getEffectiveDuration(host);
 const curLen = r?.len || len;
 let base = curLen;
 if(TRIPLET_REV[base]) base = TRIPLET_REV[base];
 else if(DOTTED_LENS.includes(base)) base = Math.round(base * 2 / 3);
 let idx = DURATIONS.findIndex(d => d === base);
 if(idx < 0){
  idx = DURATIONS.reduce((bestI, d, i) => Math.abs(d - base) < Math.abs(DURATIONS[bestI] - base) ? i : bestI, 3);
 }
 let nextLen = DURATIONS[uClamp(idx + direction, 0, DURATIONS.length - 1)];
 if(direction > 0 && nextLen >= curLen){
  nextLen = DURATIONS.find(d => d < curLen);
  if(!nextLen){
   host.notify(isEn() ? 'Already at shortest duration' : '已是最短时值');
   return;
  }
 }else if(direction < 0 && nextLen <= curLen){
  nextLen = [...DURATIONS].reverse().find(d => d > curLen);
  if(!nextLen){
   host.notify(isEn() ? 'Already at longest duration' : '已是最长时值');
   return;
  }
 }
 if(!setDuration(host, nextLen)) return;
 const labels = { 3840: '全音符', 1920: '二分音符', 960: '四分音符', 480: '八分音符', 240: '十六分音符', 120: '三十二分音符' };
 host.notify('时值：' + (labels[nextLen] || nextLen));
}

function toggleDot(host, opts = {}){
 const { len, r } = getEffectiveDuration(host);
 const curDots = r?.dots > 0 ? r.dots : (DOUBLE_DOTTED_LENS.includes(len) ? 2 : DOTTED_LENS.includes(len) ? 1 : 0);
 let base = len;
 if(QUINT_REV[base]) base = QUINT_REV[base];
 else if(TRIPLET_REV[base]) base = TRIPLET_REV[base];
 else if(curDots === 2) base = Math.round(len * 4 / 7);
 else if(curDots === 1) base = Math.round(len * 2 / 3);
 let nextDots;
 if(opts.forceOff) nextDots = 0;
 else if(opts.variant != null) nextDots = Number(opts.variant) === 2 ? 2 : Number(opts.variant) === 1 ? 1 : 0;
 else if(opts.shiftKey) nextDots = curDots === 0 ? 1 : curDots === 1 ? 2 : 0;
 else nextDots = curDots > 0 ? 0 : 1;
 const en = isEn();
 if(nextDots === 2 && base >= 3840){
  host.notify(en ? 'Double-dot is not available on a whole note' : '全音符不支持双附点（会超出 4/4 小节容量）');
  return;
 }
 if(nextDots === 1 && base >= 3840){
  host.notify(en ? 'Dotted whole note exceeds a 4/4 bar' : '附点全音符超出 4/4 小节长度');
  return;
 }
 const nextLen = nextDots === 2 ? Math.round(base * 1.75) : nextDots === 1 ? Math.round(base * 1.5) : base;
 if(!setDuration(host, nextLen)) return;
 host.notify(nextDots === 2 ? (en ? 'Double-dotted duration (..)' : '已设为双附点时值 (..)') : nextDots === 1 ? (en ? 'Dotted duration (.)' : '已设为附点时值 (.)') : (en ? 'Dots removed' : '已取消附点'));
}

function toggleTriplet(host, opts = {}){
 const { len, r } = getEffectiveDuration(host);
 const curTuplet = (r?.tuplet && r.tuplet > 1) ? r.tuplet : ((S._pendingGridSpec.len === len && S._pendingGridSpec.tuplet) ? S._pendingGridSpec.tuplet : (QUINT_REV[len] ? 5 : TRIPLET_REV[len] ? 3 : 0));
 let base = len;
 if(QUINT_REV[base]) base = QUINT_REV[base];
 else if(TRIPLET_REV[base]) base = TRIPLET_REV[base];
 else if(DOUBLE_DOTTED_LENS.includes(base)) base = Math.round(base * 4 / 7);
 else if(DOTTED_LENS.includes(base)) base = Math.round(base * 2 / 3);
 let nextTuplet;
 if(opts.forceOff) nextTuplet = 0;
 else if(opts.variant != null) nextTuplet = [3, 5, 6].includes(Number(opts.variant)) ? Number(opts.variant) : 0;
 else if(opts.shiftKey) nextTuplet = curTuplet === 0 ? 3 : curTuplet === 3 ? 5 : curTuplet === 5 ? 6 : 0;
 else nextTuplet = curTuplet > 1 ? 0 : 3;
 const en = isEn();
 if(!nextTuplet){
  if(!setDuration(host, base, { tuplet: 0 })) return;
  host.notify(en ? 'Tuplet removed' : '已取消连音');
  return;
 }
 let nextLen;
 if(nextTuplet === 5){
  if(!QUINT_MAP[base]){
   host.notify(en ? 'Quintuplet (5:4) applies to quarter, 8th, 16th, or 32nd notes' : '五连音 (5:4) 适用于四分、八分、十六分或三十二分音符');
   return;
  }
  nextLen = QUINT_MAP[base];
 }else if(nextTuplet === 6){
  if(!SEXT_MAP[base]){
   host.notify(en ? 'Sextuplet (6:4) applies to 8th, 16th, or 32nd notes' : '六连音 (6:4) 适用于八分、十六分或三十二分音符');
   return;
  }
  nextLen = SEXT_MAP[base];
 }else{
  nextLen = TRIPLET_MAP[base] || 320;
 }
 if(!setDuration(host, nextLen, { tuplet: nextTuplet })) return;
 host.notify(nextTuplet === 5 ? (en ? 'Quintuplet (5:4) applied' : '已设为五连音 (5:4)') : nextTuplet === 6 ? (en ? 'Sextuplet (6:4) applied' : '已设为六连音 (6:4)') : (en ? 'Triplet (3:2) applied' : '已设为三连音 (3:2)'));
}

function setDynamic(host, vel){
 const p = host.getProject(), cur = host.getPos();
 if(!p) return;
 const v = uClamp(Math.round(vel), 1, 127);
 const dyn = nearestDynamic(v);
 const sel = G.normSelection(host.getSelection());

 host.change(() => {
  if(sel){
   let touched = 0;
   G.forEachInSelection(p, sel, (bi, x, c) => {
    if(c && colHasPitch(c)){ c.v = v; touched++; }
   });
   if(!touched){
    const b = p.bars[cur.i];
    const c = b.cols[cur.x] ??= makeColumn('pick', v);
    c.v = v;
   }
  }else{
   const b = p.bars[cur.i];
   const c = b.cols[cur.x] ??= makeColumn('pick', v);
   c.v = v;
  }
 }, false);

 const c = p.bars[cur.i]?.cols?.[cur.x];
 if(c && colHasPitch(c)) host.audition(c, false);
 host.notify(`力度：${dyn.label} (${v})`);
}

function applyLinkTechnique(host, mode, opts = {}){
 const p = host.getProject(), cur = host.getPos();
 let n = getNoteAt(p, cur.i, cur.x, cur.s);
 if(!n) return host.notify('请先选中一个音符再设置同弦连接');
 if(n.fx.dead) return host.notify('制音 × 无法添加连奏或滑音');

 if(mode === 'slideOut'){
  const curKind = getLinkKind(n, null);
  let nextKind;
  if(opts.forceOff){
   if(!n.fx.exit) return;
   nextKind = 'clear';
  }else if(opts.variant === 'outDown' || opts.variant === 'outUp'){
   if(opts.variant === 'outDown' && n.f <= 0){
    host.notify(isEn() ? 'Cannot slide out down from open string (fret 0)' : '空弦 0 品无法继续向低音滑出');
    return;
   }
   if(opts.variant === 'outUp' && n.f >= 36){
    host.notify(isEn() ? 'Cannot slide out up from fret 36' : '已达最高品位，无法继续向高音滑出');
    return;
   }
   nextKind = opts.variant;
  }else if(opts.shiftKey){
   if(curKind === 'outDown') nextKind = n.f < 36 ? 'outUp' : 'clear';
   else if(curKind === 'outUp') nextKind = 'clear';
   else nextKind = n.f > 0 ? 'outDown' : (n.f < 36 ? 'outUp' : 'clear');
  }else{
   nextKind = (curKind === 'outDown' || curKind === 'outUp') ? 'clear' : (n.f > 0 ? 'outDown' : (n.f < 36 ? 'outUp' : 'clear'));
  }
  if(typeof changeTouch === 'function'){
   changeTouch(nextKind, n, null);
   G.syncPalette(host);
   host.notify(nextKind === 'clear' ? '已取消滑出收音' : (nextKind === 'outDown' ? '已设为低音滑出 ↘' : '已设为高音滑出 ↗'));
   return;
  }
  host.change(() => {
   doDropLink(n, null);
   if(nextKind === 'clear') return;
   n.c.fx ??= {};
   const fx = n.c.fx[n.s] ??= {};
   fx.slide = nextKind === 'outDown' ? -Math.min(n.f, 3) : Math.min(36 - n.f, 3);
   fx.exit = true; fx.hold = 'lift'; fx.len = fx.len || host.getStep(); fx.slideLegato = false;
   if(fx.zone === 'capo' || fx.zone === 'nut') delete fx.zone;
  });
  host.previewNote(n.s, n.f, n.c);
  host.notify(nextKind === 'clear' ? '已取消滑出收音' : (nextKind === 'outDown' ? '已设为低音滑出 ↘' : '已设为高音滑出 ↗'));
  return;
 }

 const isMatch = kind =>
  (mode === 'hp' && (kind === 'hammer' || kind === 'pull')) ||
  (mode === 'slideLegato' && kind === 'slide') ||
  (mode === 'slideShift' && kind === 'shift');

 const next = getNearby(p, n, 1);
 const prev = getNearby(p, n, -1);
 const outKind = getLinkKind(n, next);
 const inKind = prev && !prev.fx.exit ? getLinkKind(prev, n) : '';

 // If the requested link is already active on EITHER outgoing (n -> next) OR incoming (prev -> n), clear it first!
 let r = null;
 let targetKind = '';
 if(isMatch(outKind)){
  r = next;
  targetKind = 'clear';
 }else if(isMatch(inKind)){
  r = n; n = prev;
  targetKind = 'clear';
 }else if(mode === 'hp' && (n.fx.link === 'hammer' || n.fx.link === 'pull')){
  // Orphan hammer/pull marker whose previous note was removed
  host.change(() => {
   if(n.c.fx?.[n.s]){ delete n.c.fx[n.s].link; delete n.c.fx[n.s].legato; }
  }, false);
  host.notify('已取消击勾弦');
  return;
 }else{
  if(opts.forceOff) return;
  // Adding a new link: prefer forward (n -> next), fall back to (prev -> n)
  if(next && !next.fx.dead && next.f !== n.f && next.t - n.t <= 7680){
   r = next;
  }else if(prev && !prev.fx.dead && prev.f !== n.f && n.t - prev.t <= 7680){
   r = n; n = prev;
  }else{
   return host.notify('同弦相邻位置需要一个不同品位的音符');
  }
  if(mode === 'hp') targetKind = r.f > n.f ? 'hammer' : 'pull';
  else if(mode === 'slideLegato') targetKind = 'slide';
  else if(mode === 'slideShift') targetKind = 'shift';
  if((targetKind === 'slide' || targetKind === 'shift' || targetKind === 'hammer' || targetKind === 'pull') && typeof harmonicsCanSlide === 'function'){
   const nOpen = (getEffectiveTuningAt(p, n.i, n.x, { settled: true })[n.s] ?? STD_TUNING[n.s]) + getEffectiveCapoAt(p, n.i, n.x)[n.s];
   const rOpen = (getEffectiveTuningAt(p, r.i, r.x, { settled: true })[r.s] ?? STD_TUNING[r.s]) + getEffectiveCapoAt(p, r.i, r.x)[r.s];
   if(!harmonicsCanSlide(n.fx, n.f, nOpen, r.fx, r.f, rOpen)){
    return host.notify(isEn() ? 'Harmonic slide requires matching harmonic intervals' : '泛音连滑要求起止音的泛音音程一致');
   }
  }
 }

 const clearMsg = mode === 'hp' ? '已取消击勾弦' : mode === 'slideLegato' ? '已取消连滑' : '已取消滑拨';
 const addMsg = targetKind === 'hammer' ? '已添加击弦 H' : targetKind === 'pull' ? '已添加勾弦 P' : targetKind === 'slide' ? '已添加连滑 S' : '已添加滑拨 S·';

 if(typeof changeTouch === 'function'){
  changeTouch(targetKind, n, r);
  G.syncPalette(host);
  host.notify(targetKind === 'clear' ? clearMsg : addMsg);
  return;
 }

 host.change(() => {
  doDropLink(n, r);
  if(!targetKind || targetKind === 'clear') return;
  n.c.fx ??= {}; const f = n.c.fx[n.s] ??= {};
  f.len = r.t - n.t; delete f.short; delete f.writtenRing;
  r.c.fx ??= {}; const landing = r.c.fx[n.s] ??= {};
  delete landing.grace;
  if(targetKind === 'hammer' || targetKind === 'pull'){
   if(f.zone === 'capo' || f.zone === 'nut') delete f.zone;
   landing.link = targetKind; landing.legato = true;
   if(landing.zone === 'capo' || landing.zone === 'nut') delete landing.zone;
  }else{
   f.slide = r.f - n.f; f.slideLegato = targetKind === 'slide';
   if(f.zone === 'capo' || f.zone === 'nut') delete f.zone;
   delete landing.entry; delete landing.entryMs;
   if(f.slideLegato){
    landing.glideIn = true;
    if(landing.zone === 'capo' || landing.zone === 'nut') delete landing.zone;
   }else delete landing.glideIn;
  }
 });
 if(typeof hearConnection === 'function' && targetKind !== 'clear') hearConnection(n, r);
 else host.previewNote(n.s, n.f, n.c);
 host.notify(targetKind === 'clear' ? clearMsg : addMsg);
}

function clearNoteAndBeatFx(host){
 const p = host.getProject(), cur = host.getPos();
 const b = p?.bars?.[cur.i];
 if(!b) return false;
 const x = cur.x, s = cur.s;
 const c = b.cols?.[x];
 const curBeat = getBeatAt(b, x);
 const isTieBeat = !!(curBeat?.tie && !colHasPitch(c));
 const hasHits = !!(b.hits?.some(h => h[0] === x));
 const hasSfx = !!(b.sfx?.some(se => se[0] === x));
 if(!c && !hasHits && !hasSfx && !isTieBeat){
  host.notify(isEn() ? 'No techniques to clear here' : '当前位置没有可清除的技巧');
  return true;
 }
 let changed = false;
 host.change(() => {
  if(isTieBeat){
   const oldTieLen = curBeat?.len || 0;
   setWrittenBeat(b, x, 0);
   reconcileRemovedTie(p, cur.i, x, oldTieLen);
   changed = true;
  }
  if(b.hits?.some(h => h[0] === x)){
   replaceHitsAt(b, x, [], host.getStep());
   changed = true;
  }
  if(b.sfx?.some(se => se[0] === x)){
   if(typeof replaceSfxAt === 'function') replaceSfxAt(b, x, [], host.getStep());
   else{
    b.sfx = b.sfx.filter(se => se[0] !== x);
    if(!b.sfx.length) delete b.sfx;
    clearOrphanWrittenBeat(b, x);
   }
   changed = true;
  }
  if(!c) return;
  if(removeAutoDeadStrings(b, x, c)){
   changed = true;
   if(!b.cols[x]) return;
  }
  const targets = c.f[s] != null ? [s] : c.f.map((v, j) => v != null ? j : -1).filter(j => j >= 0);
  const fxKeys = [
   'entry', 'entryMs', 'exit', 'slide', 'slideLegato', 'motion', 'travelMs', 'beforeSlide',
   'vib', 'wideVib', 'neckVib', 'dead', 'mute', 'buzzMode', 'pitch', 'harmonicType', 'touch', 'verifyNode',
   'beforeAH', 'beforeTH', 'tapH', 'rightTap', 'wasNatural', 'wasFrettedTH', 'capoShift', 'naturalLength', 'hold', 'link', 'legato', 'glideIn', 'bend',
   'short', 'accent', 'grace', 'tremolo', 'snap', 'nailClick', 'zone', 'finger', 'rhFinger',
  ];
  const singleStrClear = c.f[s] != null;
  if(singleStrClear && c.rightTap){
   if(typeof migrateColumnRightTap === 'function') migrateColumnRightTap(c, s);
   else delete c.rightTap;
   changed = true;
  }
  for(const j of targets){
   const n = getNoteAt(p, cur.i, x, j);
   if(n){
    const left = getNearby(p, n, -1);
    if(left && !left.fx.exit && getLinkKind(left, n)){ doDropLink(left, n); changed = true; }
    const right = getNearby(p, n, 1);
    if(getLinkKind(n, right)){ doDropLink(n, right); changed = true; }
   }
   const fx = c.fx?.[j];
   if(fx){
    if(fx.thumbAdded){
     delete c.fx[j]; c.f[j] = null; changed = true; continue;
    }
    for(const k of fxKeys){
     if(fx[k] != null){ delete fx[k]; changed = true; }
    }
   }
  }
  if(c.mode && c.mode !== 'pick'){ c.mode = 'pick'; changed = true; }
  if(c.am){ c.am = false; changed = true; }
  if(c.tambora){ delete c.tambora; changed = true; }
  if(c.glance){ delete c.glance; changed = true; }
  if(c.nearBridge){ delete c.nearBridge; changed = true; }
  if(c.muteHigh){ delete c.muteHigh; changed = true; }
  if(c.arpeggio){ delete c.arpeggio; changed = true; }
  if(c.spread != null){ delete c.spread; changed = true; }
  if(c.brushTicks != null){ delete c.brushTicks; changed = true; }
  if(!singleStrClear && c.rightTap){ delete c.rightTap; changed = true; }
  if(c.neckVib){
   delete c.neckVib;
   for(const fxObj of Object.values(c.fx || {})) if(fxObj?.neckVib) delete fxObj.neckVib;
   changed = true;
  }
  if(c.catchBrush){ delete c.catchBrush; changed = true; }
  if(c.clearTop){ delete c.clearTop; changed = true; }
  if(c.graceSlide){ delete c.graceSlide; changed = true; }
  if(c.slap){ c.slap = false; changed = true; }
  if(c.boardSlap){ delete c.boardSlap; changed = true; }
  if(c.returnStyle){ delete c.returnStyle; changed = true; }
  if(c.autoPerc !== undefined){ delete c.autoPerc; changed = true; }
  if(c.thumb){ delete c.thumb; changed = true; }
  if(c.tapH && !Object.values(c.fx || {}).some(v => v?.tapH)){ delete c.tapH; changed = true; }
  if(c.roll){ doClearRoll(b, x, c); changed = true; }
  if(c.rollAutoDown){ delete c.rollAutoDown; }
  if(c.autoDeadStroke){ delete c.autoDeadStroke; }
  if(!colHasPitch(c)){
   delete b.cols[x];
   clearOrphanWrittenBeat(b, x);
  }
 }, false);
 host.notify(changed ? '已清除当前音符与本列技巧' : '当前位置没有可清除的技巧');
 return true;
}

function applyTechniqueInternal(host, id, opts = {}){
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return false;
 const b = p.bars[cur.i];
 if(!b) return false;
 const s = cur.s, x = cur.x;
 const forceOff = !!opts?.forceOff;
 const shiftKey = !!opts?.shiftKey;
 const variant = opts?.variant;

 if(id === 'clearFx') return clearNoteAndBeatFx(host);
 if(id === 'dot'){ const eff = getEffectiveDuration(host); if(forceOff && !eff.r?.dots && !DOTTED_LENS.includes(eff.len) && !DOUBLE_DOTTED_LENS.includes(eff.len)) return true; toggleDot(host, opts); return true; }
 if(id === 'triplet'){ const eff = getEffectiveDuration(host); if(forceOff && !(eff.r?.tuplet > 1 || TRIPLET_REV[eff.len] || QUINT_REV[eff.len])) return true; toggleTriplet(host, opts); return true; }
 if(id === 'rest'){ const r = getBeatAt(b, x); if(forceOff && !(r?.rest && !colHasPitch(b.cols?.[x]))) return true; host.toggleRest(); return true; }
 if(id === 'halveDur'){ stepDuration(host, +1); return true; }
 if(id === 'doubleDur'){ stepDuration(host, -1); return true; }
 if(id === 'hitDialog'){
  if(forceOff){
   const had = !!b.hits?.some(h => h[0] === x && h[2] !== 'pm');
   if(!had) return true;
   host.change(() => replaceHitsAt(b, x, b.hits.filter(h => h[0] === x && h[2] === 'pm'), host.getStep()), false);
   host.notify('已移除当前列琴箱敲击');
   return true;
  }
  host.openHitDialog();
  return true;
 }

 // Let Ring (L) on pitched notes; Cross-Beat / Cross-Bar Tie sustain on empty beats/bars (GP8-style!)
 if(id === 'letRing'){
  const en = isEn();
  const c = b.cols?.[x];
  const curBeat = getBeatAt(b, x);
  if(c && colHasPitch(c)){
   const targets = c.f[s] != null ? [s] : c.f.map((v, j) => v != null ? j : -1).filter(j => j >= 0);
   const already = targets.every(j => c.fx?.[j]?.naturalLength || c.fx?.[j]?.hold === 'hold');
   if(forceOff && !already) return true;
   host.change(() => {
    c.fx ??= {};
    for(const j of targets){
     const fx = c.fx[j] ??= {};
     if(already || forceOff){
      delete fx.naturalLength;
      if(fx.hold === 'hold') delete fx.hold;
     }else{
      delete fx.len; delete fx.strict; delete fx.tieOrigLen;
      fx.naturalLength = true; fx.hold = 'hold';
     }
    }
   }, false);
   host.notify((already || forceOff) ? (en ? 'Let Ring disabled' : '已关闭自然延音') : (en ? 'Let Ring enabled' : '已开启自然延音'));
   return true;
  }
  // Existing Tie beat at cursor -> toggle OFF & restore preceding note's fx.len
  if(curBeat?.tie){
   const oldTieLen = curBeat.len || 0;
   host.change(() => {
    setWrittenBeat(b, x, (b.hits?.some(h => h[0] === x) || b.sfx?.some(se => se[0] === x)) ? curBeat.len : 0);
    reconcileRemovedTie(p, cur.i, x, oldTieLen);
   }, false);
   host.notify(en ? 'Tie sustain removed' : '已移除连音延音 Tie');
   return true;
  }
  if(forceOff) return true;
  // Empty beat or empty bar -> write a real cross-beat / cross-bar Tie beat from the preceding sounding note!
  const prev = findPrevSoundingBeat(p, cur.i, x);
  if(!prev){
   host.notify(en ? 'No preceding sounding note to tie from' : '前拍或上一小节没有可延音的发声音符');
   return true;
  }
  const barEmpty = !(b.rhythm?.length) && !Object.values(b.cols || {}).some(colHasPitch) && !(b.hits?.length) && !(b.sfx?.length);
  let tieLen;
  if(curBeat && (b.hits?.some(h => h[0] === x) || b.sfx?.some(se => se[0] === x))){
   tieLen = curBeat.len;
  }else if(barEmpty){
   tieLen = Math.max(1, b.len - x);
  }else{
   tieLen = typeof fitNewBeatLen === 'function'
    ? fitNewBeatLen(b, x, host.getStep())
    : Math.max(60, Math.min(host.getStep(), b.len - x));
  }
  const tieEndAbs = barStartTick(p, cur.i) + x + tieLen;
  const neededLen = Math.max(1, tieEndAbs - prev.absTick);
  host.change(() => {
   const prevBar = p.bars[prev.barIdx];
   if(prevBar && !(typeof beatAt === 'function' ? beatAt(prevBar, prev.x) : prevBar.rhythm?.find(r => r.x === prev.x))){
    const prevEv = typeof rhythmEvents === 'function' ? rhythmEvents(prevBar).find(r => r.x === prev.x) : null;
    if(prevEv && !prevEv.secondary && typeof pinBeat === 'function') pinBeat(prevBar, prevEv);
   }
   setWrittenBeat(b, x, tieLen, false, true);
   prev.col.fx ??= {};
   const hasPriorUntrackedTie = hasTieBetween(p, prev, cur.i, x)
    && !Object.values(prev.col.fx || {}).some(f => f?.tieOrigLen != null);
   for(let j = 0; j < 6; j++){
    if(prev.col.f[j] == null || prev.col.fx?.[j]?.dead) continue;
    const fxj = prev.col.fx[j] ??= {};
    if(fxj.len !== 0 && !fxj.naturalLength){
     if(!hasPriorUntrackedTie && fxj.tieOrigLen == null){
      fxj.tieOrigLen = fxj.len > 0 ? fxj.len : 0;
     }
     if(neededLen > (fxj.len || 0)) fxj.len = neededLen;
    }
   }
  }, false);
  const crossBar = prev.barIdx < cur.i;
  host.notify(en
   ? (crossBar ? 'Added cross-bar Tie sustain (press L again to remove)' : 'Added Tie sustain (press L again to remove)')
   : (crossBar ? '已添加跨小节连音延音 Tie（再次按 L 移除）' : '已添加连音延音 Tie（再次按 L 移除）'));
  return true;
 }

 // Links & Slides
 if(id === 'hp' || id === 'slideLegato' || id === 'slideShift' || id === 'slideOut'){
  applyLinkTechnique(host, id, opts);
  return true;
 }

 // Entry slide (↗ 滑入): 1-click toggle ON/OFF; Shift+Click cycles low <-> high
 if(id === 'slideIn'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(f == null || f === 0) return forceOff ? true : host.notify('起音滑入需要选中 1 品以上的音符');
  const curEntry = c.fx?.[s]?.entry || 0;
  let nextEntry = 0;
  if(forceOff){
   if(!curEntry) return true;
   nextEntry = 0;
  }else if(variant != null && Number.isInteger(Number(variant))){
   const v = uClamp(Number(variant), -3, 3);
   if(f + v < 0 || f + v > 36){
    return host.notify(isEn() ? 'Slide-in start fret out of 0–36 range' : '滑入起点品位超出 0–36 品范围');
   }
   nextEntry = v;
  }else if(shiftKey){
   if(curEntry === 0) nextEntry = f >= 2 ? -2 : -1;
   else if(curEntry < 0) nextEntry = f <= 22 ? 2 : 0;
   else nextEntry = 0;
  }else{
   nextEntry = curEntry ? 0 : (f >= 2 ? -2 : -1);
  }
  host.change(() => {
   c.fx ??= {}; c.fx[s] ??= {};
   delete c.fx[s].entryMs;
   if(nextEntry){
    c.fx[s].entry = nextEntry;
    if(c.fx[s].zone === 'capo' || c.fx[s].zone === 'nut') delete c.fx[s].zone;
   }else delete c.fx[s].entry;
  }, false);
  host.audition(c, false);
  host.notify(nextEntry < 0 ? `低 ${-nextEntry} 品滑入 ↗` : nextEntry > 0 ? `高 ${nextEntry} 品滑入 ↘` : '已取消起音滑入');
  return true;
 }

 // Vibrato (V): 1-click toggles standard (or neck on open string/natural harmonic); Shift+Click / Shift+V cycles vib -> wideVib -> neckVib -> off
 if(id === 'vibrato'){
  const c = b.cols?.[x], f = c?.f?.[s];
  const hasAnyCol = !!(c && colHasPitch(c));
  const fx = c?.fx?.[s] || {};
  const curKind = (c?.neckVib || fx.neckVib) ? 'neck' : fx.wideVib ? 'wide' : fx.vib ? 'std' : 'off';
  if(f == null){
   if(forceOff || (curKind === 'neck' && hasAnyCol && (!variant || variant === 'off'))){
    if(curKind === 'off') return true;
    host.change(() => {
     if(c.fx?.[s]){ delete c.fx[s].vib; delete c.fx[s].wideVib; }
     delete c.neckVib;
     for(const fxObj of Object.values(c.fx || {})) delete fxObj.neckVib;
    }, false);
    host.notify(isEn() ? 'Vibrato removed' : '已取消揉弦');
    return true;
   }
   if(variant === 'neck' && hasAnyCol){
    host.change(() => { c.neckVib = true; }, false);
    host.audition(c, false);
    host.notify(isEn() ? 'Neck Vibrato ⤿ enabled' : '已切换为琴颈揉弦 ⤿');
    return true;
   }
   return host.notify(isEn() ? 'Select a note first' : '请先选中一个音符再设置揉弦');
  }
  const isOpenOrNatHarm = f === 0 || (fx.pitch != null && fx.harmonicType !== 2);
  if(forceOff){
   if(curKind === 'off') return true;
   host.change(() => {
    if(c.fx?.[s]){ delete c.fx[s].vib; delete c.fx[s].wideVib; }
    delete c.neckVib;
    for(const fxObj of Object.values(c.fx || {})) delete fxObj.neckVib;
   }, false);
   host.notify(isEn() ? 'Vibrato removed' : '已取消揉弦');
   return true;
  }
  let nextKind;
  if(variant === 'std' || variant === 'wide' || variant === 'neck'){
   if((variant === 'std' || variant === 'wide') && isOpenOrNatHarm){
    return host.notify(isEn() ? 'Open strings and natural harmonics use Neck Vibrato' : '空弦与自然泛音请使用琴颈揉弦 ⤿');
   }
   nextKind = variant;
  }else if(shiftKey){
   nextKind = curKind === 'off' ? (!isOpenOrNatHarm ? 'std' : 'neck')
    : curKind === 'std' ? 'wide'
    : curKind === 'wide' ? 'neck'
    : 'off';
  }else{
   if(curKind !== 'off') nextKind = 'off';
   else if(isOpenOrNatHarm) nextKind = 'neck';
   else nextKind = 'std';
  }
  host.change(() => {
   c.fx ??= {}; c.fx[s] ??= {};
   delete c.fx[s].vib; delete c.fx[s].wideVib;
   if(nextKind !== 'neck'){
    delete c.neckVib;
    for(const fxObj of Object.values(c.fx || {})) delete fxObj.neckVib;
   }
   if(nextKind === 'std'){ c.fx[s].vib = true; if(c.fx[s].zone === 'capo' || c.fx[s].zone === 'nut') delete c.fx[s].zone; }
   else if(nextKind === 'wide'){ c.fx[s].vib = true; c.fx[s].wideVib = true; if(c.fx[s].zone === 'capo' || c.fx[s].zone === 'nut') delete c.fx[s].zone; }
   else if(nextKind === 'neck'){ c.neckVib = true; c.fx[s].neckVib = true; }
  }, false);
  host.audition(c, false);
  const en = isEn();
  host.notify(
   nextKind === 'std' ? (en ? 'Vibrato ∿ enabled' : '已添加揉弦 ∿')
   : nextKind === 'wide' ? (en ? 'Wide Vibrato ≈ enabled' : '已切换为宽幅揉弦 ≈')
   : nextKind === 'neck' ? (en ? 'Neck Vibrato ⤿ enabled' : '已切换为琴颈揉弦 ⤿')
   : (en ? 'Vibrato removed' : '已取消揉弦')
  );
  return true;
 }

 // Bend editor modal (Shift+B)
 if(id === 'bend'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(forceOff){
   if(!c?.fx?.[s]?.bend) return true;
   host.change(() => { delete c.fx[s].bend; }, false);
   host.notify(isEn() ? 'Bend removed' : '已移除推弦');
   return true;
  }
  if(f == null) return host.notify(isEn() ? 'Select a note first to edit bend' : '请先选中一个音符再编辑推弦');
  G.openBendDialog(host);
  return true;
 }

 // Grace note editor modal (Shift+G)
 if(id === 'grace'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(forceOff){
   if(!c?.fx?.[s]?.grace) return true;
   host.change(() => { delete c.fx[s].grace; }, false);
   host.notify(isEn() ? 'Grace note removed' : '已移除倚音');
   return true;
  }
  if(f == null) return host.notify(isEn() ? 'Select a note first to edit grace note' : '请先选中一个音符再设置倚音');
  G.openGraceDialog(host);
  return true;
 }

 // Left-hand tapping (L.H.)
 if(id === 'lht'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(f == null) return forceOff ? true : host.notify(isEn() ? 'Select a note first for L.H. tap' : '请先选中一个音符再设置左手点弦');
  const wasOn = c.fx?.[s]?.link === 'tap';
  if(forceOff && !wasOn) return true;
  const on = !forceOff && !wasOn;
  host.change(() => {
   c.fx ??= {}; c.fx[s] ??= {};
   if(on){
    if(c.rightTap && typeof migrateColumnRightTap === 'function') migrateColumnRightTap(c, s);
    delete c.fx[s].rightTap;
    c.fx[s].link = 'tap'; c.fx[s].legato = true;
    delete c.fx[s].dead;
    if(c.fx[s].zone === 'capo' || c.fx[s].zone === 'nut') delete c.fx[s].zone;
   }else{
    if(c.fx[s].link === 'tap'){ delete c.fx[s].link; delete c.fx[s].legato; }
   }
  }, false);
  host.audition(c, false);
  host.notify(on ? (isEn() ? 'Left-Hand Tap (L.H.) enabled' : '已开启左手点弦 L.H.') : (isEn() ? 'Left-Hand Tap removed' : '已取消左手点弦'));
  return true;
 }

 // Right-hand tapping (R.H.T.) — operates per-string on focused pos.s, cleanly splitting legacy column c.rightTap
 if(id === 'rht'){
  const c = b.cols?.[x];
  if(!c || !colHasPitch(c)) return forceOff ? true : host.notify(isEn() ? 'Write a note first for R.H.T.' : '请先在当前列写入音符再设置右手点弦');
  if(c.f?.[s] != null){
   const curFx = c.fx?.[s];
   if(!forceOff && curFx?.dead) return host.notify(isEn() ? 'R.H.T. cannot be applied to a dead note' : '闷音死音（×）不可设置右手点弦');
   if(!forceOff && (curFx?.pitch != null || curFx?.harmonicType != null || curFx?.tapH)) return host.notify(isEn() ? 'Use T.H. for tapped harmonics on this string' : '泛音音符请使用拍泛音 T.H.');
   const wasOn = typeof isStringRightTap === 'function' ? isStringRightTap(c, s) : !!(curFx?.rightTap || c.rightTap);
   if(forceOff && !wasOn) return true;
   const on = !forceOff && !wasOn;
   host.change(() => {
    c.fx ??= {};
    if(c.rightTap){
     if(typeof migrateColumnRightTap === 'function') migrateColumnRightTap(c, on ? -1 : s);
     else delete c.rightTap;
    }
    c.fx[s] ??= {};
    if(on){
     c.fx[s].rightTap = true;
     if(c.fx[s].link === 'tap'){ delete c.fx[s].link; delete c.fx[s].legato; }
     if(c.fx[s].zone === 'capo' || c.fx[s].zone === 'nut') delete c.fx[s].zone;
    }else{
     delete c.fx[s].rightTap;
    }
   }, false);
   host.audition(c, false);
   host.notify(on
    ? (isEn() ? `Right-Hand Tap (R.H.T.) enabled on string ${s + 1}` : `已为 ${s + 1} 弦开启右手点弦 R.H.T.`)
    : (isEn() ? `Right-Hand Tap removed on string ${s + 1}` : `已取消 ${s + 1} 弦右手点弦`));
   return true;
  }
  const wasAny = typeof hasAnyRightTap === 'function' ? hasAnyRightTap(c) : !!c.rightTap;
  if(forceOff && !wasAny) return true;
  const on = !forceOff && !wasAny;
  host.change(() => {
   if(on){
    delete c.rightTap;
    c.fx ??= {};
    let anySet = false;
    for(let j = 0; j < 6; j++){
     if(c.f[j] == null) continue;
     const jFx = c.fx[j];
     if(jFx?.dead || jFx?.pitch != null || jFx?.harmonicType != null || jFx?.tapH) continue;
     c.fx[j] ??= {};
     c.fx[j].rightTap = true;
     anySet = true;
    }
    if(!anySet) c.rightTap = true;
   }else{
    delete c.rightTap;
    if(c.fx) for(let j = 0; j < 6; j++) if(c.fx[j]?.rightTap != null) delete c.fx[j].rightTap;
   }
  }, false);
  host.audition(c, false);
  host.notify(on ? (isEn() ? 'Right-Hand Tap (R.H.T.) enabled' : '已开启右手点弦 R.H.T.') : (isEn() ? 'Right-Hand Tap removed' : '已取消右手点弦'));
  return true;
 }

 // Wide Vibrato (≈) & Neck Vibrato (⤿)
 if(id === 'wideVib'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(!(f > 0)) return forceOff ? true : host.notify(isEn() ? 'Wide vibrato requires a fretted note (> 0)' : '宽幅揉弦需要选中 1 品以上的按弦音符');
  const wasOn = !!c.fx?.[s]?.wideVib;
  if(forceOff && !wasOn) return true;
  const on = !forceOff && !wasOn;
  host.change(() => {
   c.fx ??= {}; c.fx[s] ??= {};
   if(on){
    c.fx[s].wideVib = true; c.fx[s].vib = true;
    if(c.fx[s].zone === 'capo' || c.fx[s].zone === 'nut') delete c.fx[s].zone;
    delete c.neckVib;
    for(const fxObj of Object.values(c.fx || {})) delete fxObj.neckVib;
   }
   else{ delete c.fx[s].wideVib; delete c.fx[s].vib; }
  }, false);
  host.audition(c, false);
  host.notify(on ? (isEn() ? 'Wide Vibrato ≈ enabled' : '已开启宽幅揉弦 ≈') : (isEn() ? 'Wide Vibrato removed' : '已取消宽幅揉弦'));
  return true;
 }
 if(id === 'neckVib'){
  const c = b.cols?.[x];
  if(!c || !colHasPitch(c)) return forceOff ? true : host.notify(isEn() ? 'Write a note first for neck vibrato' : '请先在当前列写入音符再设置琴颈揉弦');
  const wasOn = !!(c.neckVib || c.fx?.[s]?.neckVib);
  if(forceOff && !wasOn) return true;
  const on = !forceOff && !wasOn;
  host.change(() => {
   if(on){
    c.neckVib = true;
    c.fx ??= {};
    if(c.f[s] != null){ c.fx[s] ??= {}; c.fx[s].neckVib = true; }
   }else{
    delete c.neckVib;
    for(const fxObj of Object.values(c.fx || {})) delete fxObj.neckVib;
   }
  }, false);
  host.audition(c, false);
  host.notify(on ? (isEn() ? 'Neck Vibrato ⤿ enabled' : '已开启琴颈揉弦 ⤿') : (isEn() ? 'Neck Vibrato removed' : '已取消琴颈揉弦'));
  return true;
 }

 // Staccato (•), Accent (> / ^), Ghost Note (())
 if(id === 'staccato'){
  const c = b.cols?.[x];
  if(!c || !colHasPitch(c)) return forceOff ? true : host.notify(isEn() ? 'Select a note first' : '请先选中一个音符');
  const targets = c.f[s] != null ? [s] : c.f.map((v, j) => v != null ? j : -1).filter(j => j >= 0);
  const wasOn = targets.every(j => !!c.fx?.[j]?.short);
  if(forceOff && !wasOn) return true;
  const on = !forceOff && !wasOn;
  host.change(() => {
   c.fx ??= {};
   for(const j of targets){
    c.fx[j] ??= {};
    if(on) c.fx[j].short = true;
    else delete c.fx[j].short;
   }
  }, false);
  host.audition(c, false);
  host.notify(on ? (isEn() ? 'Staccato • enabled' : '已开启跳音 •') : (isEn() ? 'Staccato removed' : '已取消跳音'));
  return true;
 }
 if(id === 'accent'){
  const c = b.cols?.[x];
  if(!c || !colHasPitch(c)) return forceOff ? true : host.notify(isEn() ? 'Select a note first' : '请先选中一个音符');
  const targets = c.f[s] != null ? [s] : c.f.map((v, j) => v != null ? j : -1).filter(j => j >= 0);
  const curAcc = c.fx?.[targets[0]]?.accent || 0;
  let nextAcc;
  if(forceOff){
   if(curAcc <= 5) return true;
   nextAcc = 0;
  }else if(variant === 'normal' || variant === 'heavy'){
   nextAcc = variant === 'heavy' ? 24 : 14;
  }else if(shiftKey){
   nextAcc = curAcc < 10 ? 14 : curAcc < 20 ? 24 : 0;
  }else{
   nextAcc = curAcc > 5 ? 0 : 14;
  }
  host.change(() => {
   c.fx ??= {};
   for(const j of targets){
    c.fx[j] ??= {};
    if(nextAcc) c.fx[j].accent = nextAcc;
    else if((c.fx[j].accent || 0) > 5) delete c.fx[j].accent;
   }
  }, false);
  host.audition(c, false);
  const en = isEn();
  host.notify(nextAcc >= 20 ? (en ? 'Heavy Accent ^ enabled' : '已设为强重音 ^') : nextAcc > 5 ? (en ? 'Accent > enabled' : '已设为重音 >') : (en ? 'Accent removed' : '已取消重音'));
  return true;
 }
 if(id === 'ghost'){
  const c = b.cols?.[x];
  if(!c || !colHasPitch(c)) return forceOff ? true : host.notify(isEn() ? 'Select a note first' : '请先选中一个音符');
  const targets = c.f[s] != null ? [s] : c.f.map((v, j) => v != null ? j : -1).filter(j => j >= 0);
  const wasOn = targets.every(j => (c.fx?.[j]?.accent || 0) < -5);
  if(forceOff && !wasOn) return true;
  const on = !forceOff && !wasOn;
  host.change(() => {
   c.fx ??= {};
   for(const j of targets){
    c.fx[j] ??= {};
    if(on) c.fx[j].accent = -14;
    else if((c.fx[j].accent || 0) < -5) delete c.fx[j].accent;
   }
  }, false);
  host.audition(c, false);
  host.notify(on ? (isEn() ? 'Ghost Note () enabled' : '已设为幽灵音 ()') : (isEn() ? 'Ghost Note removed' : '已取消幽灵音'));
  return true;
 }

 // Arpeggio Wave (〰): 1-click toggles down <-> off; Shift+Click cycles down -> up -> off
 if(id === 'arpeggio'){
  const c = b.cols?.[x];
  const curDir = c?.arpeggio || '';
  if(forceOff){
   if(!curDir) return true;
   host.change(() => {
    delete c.arpeggio; delete c.spread; delete c.brushTicks;
    if(c.mode === curDir) c.mode = 'pick';
   }, false);
   host.notify(isEn() ? 'Arpeggio removed' : '已取消琶音');
   return true;
  }
  const pitchedCount = c ? c.f.filter((v, j) => v != null && !c.fx?.[j]?.dead).length : 0;
  if(!curDir && (!c || pitchedCount < 2)){
   return host.notify(isEn() ? 'Arpeggio requires at least 2 pitched strings in the beat' : '波浪琶音需要当前列至少有 2 根弦音符');
  }
  let nextDir = '';
  if(variant === 'down' || variant === 'up'){
   nextDir = variant;
  }else if(shiftKey){
   nextDir = curDir === '' ? 'down' : curDir === 'down' ? 'up' : '';
  }else{
   nextDir = curDir ? '' : 'down';
  }
  host.change(() => {
   if(nextDir){
    c.arpeggio = nextDir;
    c.mode = 'pick';
    c.am = false; delete c.tambora; delete c.glance; delete c.nearBridge; delete c.muteHigh;
    doClearRoll(b, x, c);
   }else{
    delete c.arpeggio; delete c.spread; delete c.brushTicks;
    if(c.mode === curDir) c.mode = 'pick';
   }
  }, false);
  host.audition(c, false);
  const en = isEn();
  host.notify(nextDir === 'down' ? (en ? 'Arpeggio ↓ enabled' : '已开启下扫波浪琶音 ↓') : nextDir === 'up' ? (en ? 'Arpeggio ↑ enabled' : '已切换为上扫波浪琶音 ↑') : (en ? 'Arpeggio removed' : '已取消琶音'));
  return true;
 }

 // Catch Brush & Clear Top
 if(id === 'catchBrush' || id === 'clearTop'){
  const c = b.cols?.[x];
  if(!c || !colHasPitch(c)) return forceOff ? true : host.notify(isEn() ? 'Write notes first' : '请先在当前列写入音符');
  const wasOn = !!c[id];
  if(forceOff && !wasOn) return true;
  const on = !forceOff && !wasOn;
  host.change(() => {
   if(on) c[id] = true;
   else delete c[id];
  }, false);
  host.audition(c, false);
  const en = isEn();
  if(id === 'catchBrush') host.notify(on ? (en ? 'Catch Brush enabled' : '已开启轻扫收弦') : (en ? 'Catch Brush removed' : '已取消轻扫收弦'));
  else host.notify(on ? (en ? 'Clear Top (Bass Ring) enabled' : '已开启短扫留低音') : (en ? 'Clear Top removed' : '已取消短扫留低音'));
  return true;
 }

 // AM Acoustic Modifiers modal
 if(id === 'amMod'){
  const c = b.cols?.[x];
  if(forceOff){
   if(!c) return true;
   host.change(() => { delete c.glance; delete c.nearBridge; delete c.muteHigh; }, false);
   host.notify(isEn() ? 'AM modifiers cleared' : '已清除 AM 修饰');
   return true;
  }
  if(!c || !colHasPitch(c)) return host.notify(isEn() ? 'Write notes first for AM modifiers' : '请先在当前列写入音符再设置 AM 修饰');
  G.openAmModDialog(host);
  return true;
 }

 // Dead note (X)
 if(id === 'dead'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(f == null) return forceOff ? true : host.notify('请先选中一个音符再切换制音 ×');
  const wasOn = !!c.fx?.[s]?.dead;
  if(forceOff && !wasOn) return true;
  const on = !forceOff && !wasOn;
  host.change(() => {
   c.fx ??= {}; c.fx[s] ??= {};
   if(on){
    doUnlinkAt(p, cur.i, x, s);
    c.fx[s].dead = true;
    delete c.fx[s].mute;
    delete c.fx[s].pitch; delete c.fx[s].harmonicType; delete c.fx[s].touch; delete c.fx[s].verifyNode;
    delete c.fx[s].tapH; delete c.fx[s].beforeTH; delete c.fx[s].beforeAH;
    delete c.fx[s].wasNatural; delete c.fx[s].wasFrettedTH; delete c.fx[s].capoShift;
    if(typeof reconcileP2NoteFx === 'function') reconcileP2NoteFx(c.fx[s]);
    if(c.tapH && !Object.values(c.fx || {}).some(v => v?.tapH)) delete c.tapH;
   }else{
    delete c.fx[s].dead;
    delete c.fx[s].autoDead;
   }
  }, false);
  host.audition(c, false);
  host.notify(on ? '已设为制音 ×' : '已恢复实音');
  return true;
 }

 // Palm mute (P)
 if(id === 'palmMute'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(f == null) return forceOff ? true : host.notify('请先选中一个音符再切换闷音 P.M.');
  const wasOn = !!(c.mode === 'mute' || c.fx?.[s]?.mute);
  if(forceOff && !wasOn) return true;
  let on = false;
  host.change(() => {
   c.fx ??= {}; c.fx[s] ??= {};
   if(c.mode === 'mute'){
    // Convert column-level mute cleanly to off on this string (keep others muted if multi-note)
    c.mode = 'pick';
    for(let j = 0; j < 6; j++){
     if(j !== s && c.f[j] != null && !c.fx?.[j]?.dead){ c.fx[j] ??= {}; c.fx[j].mute = true; }
    }
    delete c.fx[s].mute;
    on = false;
   }else if(forceOff || c.fx[s].mute){
    delete c.fx[s].mute;
    on = false;
   }else{
    c.fx[s].mute = true;
    delete c.fx[s].dead;
    if(c.fx[s].zone === 'capo' || c.fx[s].zone === 'nut') delete c.fx[s].zone;
    on = true;
   }
  }, false);
  host.audition(c, false);
  host.notify(on ? '已开启掌侧闷音 P.M.' : '已取消掌侧闷音');
  return true;
 }

 // Buzz mode (B): 1-click toggle ON/OFF; Shift+Click cycles auto/light/grit/off
 if(id === 'buzz'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(f == null) return forceOff ? true : host.notify('请先选中一个音符再设置打品');
  const order = ['off', 'auto', 'light', 'grit'];
  const labels = { off: '干净', auto: '随力度', light: '轻碰', grit: '突出' };
  const prev = c.fx?.[s]?.buzzMode || 'off';
  let next;
  if(forceOff){
   if(prev === 'off') return true;
   next = 'off';
  }else if(['auto', 'light', 'grit'].includes(variant)){
   next = variant;
  }else if(shiftKey){
   next = order[(order.indexOf(prev) + 1) % order.length];
  }else{
   next = prev !== 'off' ? 'off' : 'auto';
  }
  host.change(() => {
   c.fx ??= {}; c.fx[s] ??= {};
   if(next === 'off') delete c.fx[s].buzzMode;
   else c.fx[s].buzzMode = next;
  }, false);
  host.audition(c, false);
  host.notify(next === 'off' ? '已取消打品' : `打品模式：${labels[next]}`);
  return true;
 }

 // Shared harmonic-slide reconciliation helper for nh, ah, th, ras, tambora & tremolo
 const reconcileEdHarmSlidesAt = (strIdx) => {
  if(typeof harmonicsCanSlide !== 'function') return;
  const me = getNoteAt(p, cur.i, x, strIdx);
  if(!me) return;
  const openHere = (getEffectiveTuningAt(p, cur.i, x, { settled: true })[strIdx] ?? STD_TUNING[strIdx]) + getEffectiveCapoAt(p, cur.i, x)[strIdx];
  const nxt = getNearby(p, me, 1);
  const prv = getNearby(p, me, -1);
  if(me.fx?.slide && !me.fx.exit && me.fx.slideLegato){
   const nhBad = me.fx.pitch != null && typeof stoppedHarmonic === 'function' && !stoppedHarmonic(me.fx, openHere, me.f);
   const pairBad = nxt && !harmonicsCanSlide(
    me.fx, me.f, openHere,
    nxt.fx, nxt.f, (getEffectiveTuningAt(p, nxt.i, nxt.x, { settled: true })[strIdx] ?? STD_TUNING[strIdx]) + getEffectiveCapoAt(p, nxt.i, nxt.x)[strIdx]
   );
   if(nhBad || pairBad){
    delete me.fx.slide; delete me.fx.slideLegato; delete me.fx.motion; delete me.fx.travelMs;
    if(nxt?.fx) delete nxt.fx.glideIn;
   }
  }
  if(prv && prv.fx?.slide && !prv.fx.exit && prv.fx.slideLegato){
   const pOpen = (getEffectiveTuningAt(p, prv.i, prv.x, { settled: true })[strIdx] ?? STD_TUNING[strIdx]) + getEffectiveCapoAt(p, prv.i, prv.x)[strIdx];
   if(!harmonicsCanSlide(prv.fx, prv.f, pOpen, me.fx, me.f, openHere)){
    delete prv.fx.slide; delete prv.fx.slideLegato; delete prv.fx.motion; delete prv.fx.travelMs;
    delete me.fx.glideIn;
   }
  }
 };

 // Natural Harmonic (N)
 if(id === 'nh'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(f == null) return forceOff ? true : host.notify('自然泛音请先在 5 / 7 / 12 / 19 品输入音符');
  const barCapos = getEffectiveCapoAt(p, cur.i, x);
  const barTuning = getEffectiveTuningAt(p, cur.i, x, { settled: true });
  const shift = Number.isFinite(c.fx?.[s]?.capoShift) ? Math.round(c.fx[s].capoShift) : 0;
  const open = (barTuning[s] ?? STD_TUNING[s]) + barCapos[s];
  const isNH = !!(c.fx?.[s]?.pitch != null && !c.fx?.[s]?.tapH && c.fx?.[s]?.harmonicType !== 2);
  if(forceOff && !isNH) return true;
  if((isNH || forceOff) && shift !== 0){
   const destF = Math.round(f + shift);
   if(destF < 0 || destF > 36){
    host.notify(isEn() ? `Cannot restore fret ${destF} under current track capo; update capo first` : `当前轨头变调夹下无法还原至 ${destF} 品，请先调整变调夹`);
    return false;
   }
  }
  if(!isNH && NH_OFFSETS[f] == null){
   return host.notify('自然泛音支持 5 / 7 / 12 / 19（及 3/4/9/16）品');
  }
  let sounding = null;
  let finalF = f;
  host.change(() => {
   c.fx ??= {}; const fx = c.fx[s] ??= {};
   if(isNH || forceOff){
    if(shift !== 0){ finalF = Math.round(f + shift); c.f[s] = finalF; }
    delete fx.pitch; delete fx.harmonicType; delete fx.touch; delete fx.verifyNode;
    delete fx.tapH; delete fx.beforeTH; delete fx.beforeAH; delete fx.wasNatural; delete fx.wasFrettedTH; delete fx.capoShift;
   }else{
    sounding = open + shift + NH_OFFSETS[f];
    fx.pitch = sounding;
    fx.harmonicType = 1;
    fx.touch = f;
    delete fx.verifyNode; delete fx.tapH; delete fx.beforeTH; delete fx.beforeAH; delete fx.wasNatural; delete fx.wasFrettedTH; delete fx.dead;
    delete fx.snap; if(fx.zone === 'capo' || fx.zone === 'nut') delete fx.zone;
   }
   if(c.tapH && !Object.values(c.fx || {}).some(v => v?.tapH)) delete c.tapH;
   reconcileEdHarmSlidesAt(s);
  }, false);
  host.previewNote(s, finalF, c);
  host.notify((isNH || forceOff) ? '已取消自然泛音' : `自然泛音 ${f}◇ ${uNoteOct(sounding)}`);
  return true;
 }

 // Artificial Harmonic (A): 1-click toggles +12; Shift+Click cycles +12 -> +7 -> +5 -> +9 -> +19 -> off
 if(id === 'ah'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(f == null) return forceOff ? true : host.notify('请先选中一个音符再切换人工泛音 A.H.');
  const barCapos = getEffectiveCapoAt(p, cur.i, x);
  const barTuning = getEffectiveTuningAt(p, cur.i, x, { settled: true });
  const open = (barTuning[s] ?? STD_TUNING[s]) + barCapos[s];
  const curFx = c.fx?.[s];
  const shift = Number.isFinite(curFx?.capoShift) ? Math.round(curFx.capoShift) : 0;
  const effF = Math.round(f + shift);
  const isAH = !!(curFx && !curFx.tapH && (curFx.harmonicType === 2 || colIsOctaveHarmonic(curFx, open, f)));
  if(forceOff && !isAH) return true;
  if(shift !== 0 && (effF < 0 || effF > 36)){
   host.notify(isEn() ? `Cannot convert harmonic to fret ${effF} under current track capo; update capo first` : `当前轨头变调夹下无法转换至 ${effF} 品，请先调整变调夹`);
   return false;
  }
  const availNodes = AH_NODE_CYCLE.filter(off => effF + off <= 36);
  const curOff = isAH
   ? (typeof harmonicNodeOffset === 'function' ? harmonicNodeOffset(curFx, f, open)
      : (curFx.touch != null && curFx.touch > f ? (curFx.touch - f)
         : (() => { const d = Math.round((curFx.pitch ?? open + f + 12) - (open + f)); return d === 19 ? 7 : d === 24 ? 5 : d === 28 ? 9 : 12; })()))
   : 0;
  let nextOff = 0;
  if(forceOff){
   nextOff = 0;
  }else if(variant != null && AH_NODE_CYCLE.includes(Number(variant))){
   const wantOff = Number(variant);
   if(effF + wantOff > 36){
    host.notify(isEn() ? `A.H. +${wantOff} exceeds fret 36` : `当前品位无法使用 +${wantOff} 触点（超出 36 品）`);
    return false;
   }
   nextOff = wantOff;
  }else if(shiftKey){
   if(!isAH){
    if(!availNodes.length){
     host.notify(isEn() ? 'Fret too high for Artificial Harmonic (touch > 36)' : '当前品位过高，无可用人工泛音触点（需 ≤36 品）');
     return false;
    }
    nextOff = availNodes[0];
   }else{
    const idx = availNodes.indexOf(curOff);
    nextOff = (idx >= 0 && idx + 1 < availNodes.length) ? availNodes[idx + 1] : 0;
   }
  }else{
   if(!isAH){
    if(!availNodes.length){
     host.notify(isEn() ? 'Fret too high for Artificial Harmonic (touch > 36)' : '当前品位过高，无可用人工泛音触点（需 ≤36 品）');
     return false;
    }
    nextOff = availNodes[0];
   }else{
    nextOff = 0;
   }
  }
  const semi = AH_NODE_SEMITONES[nextOff] || 12;
  const sounding = open + effF + semi;
  host.change(() => {
   c.fx ??= {}; const fx = c.fx[s] ??= {};
   if(!nextOff){
    if(shift !== 0) c.f[s] = effF;
    delete fx.pitch; delete fx.harmonicType; delete fx.tapH; delete fx.touch; delete fx.verifyNode; delete fx.capoShift;
    if(fx.beforeAH && typeof fx.beforeAH === 'object'){
     const prev = fx.beforeAH;
     delete fx.beforeAH;
     if(prev.kind === 'nh'){
      const useFoldedOrigin = prev.nodeFret !== undefined && prev.foldedFret !== undefined && effF === prev.foldedFret;
      const nf = useFoldedOrigin ? prev.nodeFret : effF;
      const nhShift = useFoldedOrigin && prev.capoShift !== undefined ? Math.round(prev.capoShift) : 0;
      if(NH_OFFSETS[nf] != null){
       c.f[s] = nf;
       fx.harmonicType = 1; fx.touch = nf;
       if(nhShift !== 0) fx.capoShift = nhShift; else delete fx.capoShift;
       fx.pitch = open + nhShift + NH_OFFSETS[nf];
      }
     }else if(prev.kind === 'ah'){
      const off = prev.nodeOff || 12;
      if(effF + off <= 36){
       fx.harmonicType = 2; fx.pitch = open + effF + (AH_NODE_SEMITONES[off] || 12);
       if(off !== 12) fx.touch = effF + off;
      }
     }else if(prev.kind === 'raw'){
      fx.pitch = Math.round(open + prev.semiAbove);
      if(prev.harmonicType !== undefined) fx.harmonicType = prev.harmonicType;
      if(prev.touch !== undefined) fx.touch = prev.touch;
      if(prev.verifyNode !== undefined) fx.verifyNode = prev.verifyNode;
     }else{
      for(const k of ['pitch', 'harmonicType', 'touch', 'verifyNode']){
       if(Object.prototype.hasOwnProperty.call(prev, k) && prev[k] !== undefined) fx[k] = prev[k];
      }
     }
    }
   }else{
    if(!isAH && !fx.tapH && fx.pitch != null){
     if(fx.harmonicType === 1) fx.beforeAH = shift !== 0 ? { kind: 'nh', nodeFret: f, capoShift: shift, foldedFret: effF } : { kind: 'nh' };
     else if(fx.harmonicType === 2 && shift === 0) fx.beforeAH = { kind: 'ah', nodeOff: typeof harmonicNodeOffset === 'function' ? harmonicNodeOffset(fx, f, open) : 12 };
     else if(shift === 0) fx.beforeAH = { kind: 'raw', semiAbove: fx.pitch - open, harmonicType: fx.harmonicType, touch: fx.touch, verifyNode: fx.verifyNode };
    }
    if(shift !== 0) c.f[s] = effF;
    delete fx.verifyNode; delete fx.dead; delete fx.tapH; delete fx.beforeTH; delete fx.wasNatural; delete fx.wasFrettedTH; delete fx.capoShift;
    delete fx.snap; if(fx.zone === 'capo' || fx.zone === 'nut') delete fx.zone;
    fx.pitch = sounding; fx.harmonicType = 2;
    if(nextOff === 12) delete fx.touch;
    else fx.touch = uClamp(effF + nextOff, 0, 36);
   }
   if(c.tapH && !Object.values(c.fx || {}).some(v => v?.tapH)) delete c.tapH;
   reconcileEdHarmSlidesAt(s);
  }, false);
  host.previewNote(s, effF, c);
  const en = isEn();
  host.notify(!nextOff
   ? (en ? 'Artificial Harmonic removed' : '已取消人工泛音')
   : (en ? `A.H. +${nextOff} · Fret ${effF} ◇${effF + nextOff} ${uNoteOct(sounding)}` : `人工泛音 A.H. +${nextOff} · 按 ${effF} 触 ${effF + nextOff}◇ ${uNoteOct(sounding)}`));
  return true;
 }

 // Shared relative T.H. state save/restore helper used by th, ras, tambora & tremolo
 const canRestoreTapFxAt = (col, j) => {
  const fx = col?.fx?.[j];
  if(!fx || !fx.tapH) return { ok: true };
  const shift = Number.isFinite(fx.capoShift) ? Math.round(fx.capoShift) : 0;
  if(shift === 0) return { ok: true };
  if(Object.prototype.hasOwnProperty.call(fx, 'beforeTH') && fx.beforeTH && typeof fx.beforeTH === 'object'){
   if(fx.beforeTH.fret !== undefined){
    const dest = Math.round(fx.beforeTH.fret + shift);
    if(dest < 0 || dest > 36) return { ok: false, dest, shift };
   }else if(fx.beforeTH.kind === 'ah'){
    const dest = Math.round((col.f[j] ?? 0) + shift);
    const off = fx.beforeTH.nodeOff || 12;
    if(dest < 0 || dest + off > 36) return { ok: false, dest, shift };
   }
  }else if(!fx.wasFrettedTH && fx.harmonicType !== 2 && !fx.wasNatural){
   const dest = Math.round((col.f[j] ?? 0) + shift);
   if(dest < 0 || dest > 36) return { ok: false, dest, shift };
  }
  return { ok: true };
 };
 const restoreTapFxAt = (col, j, openJ) => {
  const fx = col?.fx?.[j];
  if(!fx || !fx.tapH) return;
  delete fx.tapH;
  const shift = Number.isFinite(fx.capoShift) ? Math.round(fx.capoShift) : 0;
  if(Object.prototype.hasOwnProperty.call(fx, 'beforeTH')){
   const prev = fx.beforeTH;
   delete fx.beforeTH;
   if(prev && typeof prev === 'object'){
    if(prev.fret !== undefined){
     col.f[j] = Math.round(prev.fret + shift);
     delete fx.harmonicType; delete fx.pitch; delete fx.touch; delete fx.verifyNode; delete fx.capoShift;
    }else if(prev.kind === 'ah'){
     const fv = Math.round((col.f[j] ?? 0) + shift);
     const off = prev.nodeOff || 12;
     if(fv >= 0 && fv + off <= 36){
      col.f[j] = fv;
      fx.harmonicType = 2;
      fx.pitch = openJ + fv + (AH_NODE_SEMITONES[off] || 12);
      if(off === 12) delete fx.touch; else fx.touch = fv + off;
     }else{
      delete fx.harmonicType; delete fx.pitch; delete fx.touch;
     }
     delete fx.capoShift;
    }else if(prev.kind === 'nh'){
     const useFoldedOrigin = prev.nodeFret !== undefined && prev.foldedFret !== undefined && col.f[j] === prev.foldedFret;
     const fv = useFoldedOrigin ? prev.nodeFret : col.f[j];
     const nhShift = useFoldedOrigin && prev.capoShift !== undefined ? Math.round(prev.capoShift) : shift;
     if(fv != null && NH_OFFSETS[fv] != null){
      col.f[j] = fv;
      fx.harmonicType = 1; fx.touch = fv;
      if(nhShift !== 0) fx.capoShift = nhShift; else delete fx.capoShift;
      fx.pitch = openJ + nhShift + NH_OFFSETS[fv];
     }else{
      delete fx.harmonicType; delete fx.pitch; delete fx.touch; delete fx.capoShift;
     }
    }else if(prev.kind === 'raw'){
     fx.pitch = Math.round(openJ + shift + prev.semiAbove);
     if(prev.harmonicType !== undefined) fx.harmonicType = prev.harmonicType; else delete fx.harmonicType;
     if(prev.touch !== undefined) fx.touch = prev.touch; else delete fx.touch;
    }else{
     if(prev.pitch !== undefined) fx.pitch = prev.pitch; else delete fx.pitch;
     if(prev.harmonicType !== undefined) fx.harmonicType = prev.harmonicType; else delete fx.harmonicType;
     if(prev.touch !== undefined) fx.touch = prev.touch; else delete fx.touch;
     if(fx.pitch == null || fx.harmonicType === 2) delete fx.capoShift;
    }
   }else{
    delete fx.harmonicType; delete fx.pitch; delete fx.touch; delete fx.capoShift;
   }
  }else if(fx.wasFrettedTH){
   delete fx.harmonicType; delete fx.pitch; delete fx.touch; delete fx.capoShift;
  }else if(fx.harmonicType !== 2 && !fx.wasNatural){
   if(shift !== 0 && col.f[j] != null) col.f[j] = Math.round(col.f[j] + shift);
   delete fx.pitch; delete fx.harmonicType; delete fx.touch; delete fx.capoShift;
  }
  delete fx.wasFrettedTH;
  delete fx.wasNatural;
 };
 const saveBeforeTHAt = (fx, fv, openJ, foldedFret = null) => {
  if(!fx.tapH && !Object.prototype.hasOwnProperty.call(fx, 'beforeTH')){
   if(fx.pitch != null){
    if(fx.harmonicType === 2){
     const off = typeof harmonicNodeOffset === 'function' ? harmonicNodeOffset(fx, fv, openJ) : 12;
     fx.beforeTH = { kind: 'ah', nodeOff: off || 12 };
    }else if(fx.harmonicType === 1){
     const nhShift = Number.isFinite(fx.capoShift) ? Math.round(fx.capoShift) : 0;
     fx.beforeTH = (nhShift !== 0 && foldedFret != null) ? { kind: 'nh', nodeFret: fv, capoShift: nhShift, foldedFret } : { kind: 'nh' };
    }else{
     fx.beforeTH = { kind: 'raw', semiAbove: fx.pitch - openJ, harmonicType: fx.harmonicType, touch: fx.touch };
    }
   }else if(fv === 0){
    fx.beforeTH = { kind: 'open', fret: 0 };
   }else{
    fx.beforeTH = null;
   }
  }else if(foldedFret != null && fx.beforeTH && typeof fx.beforeTH === 'object' && fx.beforeTH.kind === 'nh' && fx.beforeTH.nodeFret === undefined){
   const nhShift = Number.isFinite(fx.capoShift) ? Math.round(fx.capoShift) : 0;
   if(nhShift !== 0) fx.beforeTH = { kind: 'nh', nodeFret: fv, capoShift: nhShift, foldedFret };
  }
 };

 // Tapped Harmonic (T): supports open node frets AND fretted slap/tap harmonics; Shift+Click cycles +12/+7/+5/+19
 if(id === 'th'){
  const c = b.cols?.[x];
  if(!c || !colHasPitch(c)) return forceOff ? true : host.notify('拍泛音请先输入音符');
  const isTH = !!(c.tapH || Object.values(c.fx || {}).some(v => v?.tapH));
  if(forceOff && !isTH) return true;
  const barCapos = getEffectiveCapoAt(p, cur.i, x);
  const barTuning = getEffectiveTuningAt(p, cur.i, x, { settled: true });

  // Shift+Click or explicit variant on a single note sets/cycles T.H. nodes (+12 / +7 / +5 / +19)
  if((shiftKey || (variant != null && TH_NODE_CYCLE.includes(Number(variant)))) && !forceOff && c.f[s] != null && !c.fx?.[s]?.dead){
   const curFx = c.fx?.[s] || {};
   const isOpenCanonical = !!(curFx.tapH && curFx.beforeTH?.fret === 0);
   const isActiveStoppedTH = !!(curFx.tapH && curFx.harmonicType === 2 && !isOpenCanonical);
   const rawBaseFret = isOpenCanonical ? 0 : c.f[s];
   const shift = Number.isFinite(curFx.capoShift) ? Math.round(curFx.capoShift) : 0;
   const baseOpen = (barTuning[s] ?? STD_TUNING[s]) + barCapos[s];
   const willBeOpenTH = !isActiveStoppedTH && rawBaseFret === 0;
   const effBaseFret = willBeOpenTH ? 0 : Math.round(rawBaseFret + shift);
   if(!willBeOpenTH && (effBaseFret < 0 || effBaseFret > 36)){
    host.notify(isEn() ? `Cannot convert harmonic to fret ${effBaseFret} under current track capo; update capo first` : `当前轨头变调夹下无法转换至 ${effBaseFret} 品，请先调整变调夹`);
    return false;
   }
   const avail = TH_NODE_CYCLE.filter(off => effBaseFret + off <= 36);
   const isCurShiftTH = !!(curFx.tapH && (isOpenCanonical || curFx.harmonicType === 2));
   const curOff = isCurShiftTH
    ? (isOpenCanonical ? c.f[s]
       : (typeof harmonicNodeOffset === 'function' ? harmonicNodeOffset(curFx, effBaseFret, baseOpen)
          : (curFx.touch != null && curFx.touch > effBaseFret ? (curFx.touch - effBaseFret) : 12)))
    : 0;
   let nextOff;
   if(variant != null && TH_NODE_CYCLE.includes(Number(variant))){
    const want = Number(variant);
    if(effBaseFret + want > 36){
     host.notify(isEn() ? `T.H. +${want} exceeds fret 36` : `当前品位无法使用 +${want} 拍泛音触点（超出 36 品）`);
     return false;
    }
    nextOff = want;
   }else{
    if(!isCurShiftTH && !avail.length){
     host.notify(isEn() ? 'Fret too high for Tapped Harmonic (touch > 36)' : '当前品位过高，无可用拍泛音触点（需 ≤36 品）');
     return false;
    }
    const idx = avail.indexOf(curOff);
    nextOff = !isCurShiftTH ? avail[0] : (idx >= 0 && idx + 1 < avail.length ? avail[idx + 1] : 0);
   }
   if(!nextOff){
    const chk = canRestoreTapFxAt(c, s);
    if(!chk.ok){
     host.notify(isEn() ? `Cannot restore fret ${chk.dest} under current track capo; update capo first` : `当前轨头变调夹下无法还原至 ${chk.dest} 品，请先调整变调夹`);
     return false;
    }
   }
   host.change(() => {
    c.fx ??= {}; const fx = c.fx[s] ??= {};
    if(!nextOff){
     restoreTapFxAt(c, s, baseOpen);
     if(!Object.values(c.fx).some(v => v?.tapH)) delete c.tapH;
    }else{
     c.tapH = true; delete c.tambora; doClearRoll(b, x, c);
     if(c.rightTap && typeof migrateColumnRightTap === 'function') migrateColumnRightTap(c, s);
     delete fx.rightTap;
     saveBeforeTHAt(fx, rawBaseFret, baseOpen, willBeOpenTH ? null : effBaseFret);
     delete fx.tremolo;
     delete fx.snap; if(fx.zone === 'capo' || fx.zone === 'nut') delete fx.zone;
     fx.tapH = true;
     if(willBeOpenTH){
      c.f[s] = nextOff;
      fx.harmonicType = 1;
      fx.touch = nextOff;
      delete fx.verifyNode;
      fx.pitch = baseOpen + shift + (AH_NODE_SEMITONES[nextOff] || 12);
     }else{
      c.f[s] = effBaseFret;
      delete fx.capoShift;
      delete fx.verifyNode;
      fx.harmonicType = 2;
      fx.pitch = baseOpen + effBaseFret + (AH_NODE_SEMITONES[nextOff] || 12);
      if(nextOff === 12) delete fx.touch; else fx.touch = uClamp(effBaseFret + nextOff, 0, 36);
     }
    }
    reconcileEdHarmSlidesAt(s);
   }, false);
   host.audition(c, true);
   const en = isEn();
   host.notify(!nextOff
    ? (en ? 'Tapped Harmonic removed' : '已取消拍泛音')
    : (willBeOpenTH
      ? (en ? `Open T.H. ◇${nextOff}` : `空弦拍泛音 T.H. ◇${nextOff}`)
      : (en ? `Fretted T.H. +${nextOff} · Fret ${effBaseFret} ◇${effBaseFret + nextOff}` : `按弦拍泛音 T.H. +${nextOff} · 按 ${effBaseFret} 拍 ${effBaseFret + nextOff}◇`)));
   return true;
  }

  const on = !forceOff && !isTH;
  const hasNaturalOrAH = c.f.some((fv, j) => (PRIMARY_NH_FRETS.includes(fv) || c.fx?.[j]?.harmonicType === 2) && !c.fx?.[j]?.dead);
  if(on){
   const stoppedPre = Object.values(c.fx || {}).some(v => v?.harmonicType === 2);
   for(let j = 0; j < 6; j++){
    const fv = c.f[j];
    if(fv == null || c.fx?.[j]?.dead || c.fx?.[j]?.harmonicType === 2 || hasNaturalOrAH) continue;
    if((j === s || c.f[s] == null) && fv > 0){
     const shiftJ = Number.isFinite(c.fx?.[j]?.capoShift) ? Math.round(c.fx[j].capoShift) : 0;
     const destFv = Math.round(fv + shiftJ);
     if(destFv < 0 || destFv > 36){
      host.notify(isEn() ? `Cannot convert harmonic to fret ${destFv} under current track capo; update capo first` : `当前轨头变调夹下无法转换至 ${destFv} 品，请先调整变调夹`);
      return false;
     }
    }
   }
   const hasAnyValidTarget = c.f.some((fv, j) => {
    if(fv == null || c.fx?.[j]?.dead) return false;
    if(c.fx?.[j]?.harmonicType === 2) return true;
    if(hasNaturalOrAH) return (!stoppedPre || !!c.fx?.[j]?.tapH) && PRIMARY_NH_FRETS.includes(fv);
    if(j === s || c.f[s] == null){
     if(fv === 0) return true;
     const shiftJ = Number.isFinite(c.fx?.[j]?.capoShift) ? Math.round(c.fx[j].capoShift) : 0;
     const destFv = Math.round(fv + shiftJ);
     return destFv >= 0 && destFv + 12 <= 36;
    }
    return false;
   });
   if(!hasAnyValidTarget){
    host.notify(isEn() ? 'Fret too high for Tapped Harmonic (touch > 36)' : '当前品位过高，无可用拍泛音触点（需 ≤36 品）');
    return false;
   }
  }else{
   for(let j = 0; j < 6; j++){
    if(c.f[j] == null || c.fx?.[j]?.dead || !c.fx?.[j]?.tapH) continue;
    const chk = canRestoreTapFxAt(c, j);
    if(!chk.ok){
     host.notify(isEn() ? `Cannot restore fret ${chk.dest} under current track capo; update capo first` : `当前轨头变调夹下无法还原至 ${chk.dest} 品，请先调整变调夹`);
     return false;
    }
   }
  }
  host.change(() => {
   c.tapH = on;
   if(!on) delete c.tapH;
   if(on){ doClearRoll(b, x, c); delete c.tambora; }
   c.fx ??= {};
   const stopped = Object.values(c.fx).some(v => v.harmonicType === 2);
   c.f.forEach((fv, j) => {
    if(fv == null || c.fx[j]?.dead) return;
    const openJ = (barTuning[j] ?? STD_TUNING[j]) + barCapos[j];
    if(!on){
     if(c.fx[j]?.tapH){
      restoreTapFxAt(c, j, openJ);
      reconcileEdHarmSlidesAt(j);
     }
     return;
    }
    if(c.fx[j]?.harmonicType === 2){
     saveBeforeTHAt(c.fx[j], fv, openJ);
     delete c.fx[j].tremolo;
     delete c.fx[j].snap; if(c.fx[j].zone === 'capo' || c.fx[j].zone === 'nut') delete c.fx[j].zone;
     c.fx[j].tapH = true;
     reconcileEdHarmSlidesAt(j);
     return;
    }
    if(hasNaturalOrAH){
     if((stopped && !c.fx[j]?.tapH) || !PRIMARY_NH_FRETS.includes(fv)) return;
     const fx = c.fx[j] ??= {};
     const shiftJ = Number.isFinite(fx.capoShift) ? Math.round(fx.capoShift) : 0;
     saveBeforeTHAt(fx, fv, openJ);
     delete fx.tremolo;
     delete fx.verifyNode;
     delete fx.snap; if(fx.zone === 'capo' || fx.zone === 'nut') delete fx.zone;
     fx.wasNatural = fx.pitch != null;
     fx.tapH = true;
     fx.harmonicType = 1;
     fx.touch = fv;
     fx.pitch = openJ + shiftJ + NH_OFFSETS[fv];
     reconcileEdHarmSlidesAt(j);
    }else if(j === s || c.f[s] == null){
     if(fv === 0){
      const fx = c.fx[j] ??= {};
      saveBeforeTHAt(fx, 0, openJ);
      delete fx.tremolo;
      delete fx.verifyNode;
      delete fx.snap; if(fx.zone === 'capo' || fx.zone === 'nut') delete fx.zone;
      c.f[j] = 12;
      fx.tapH = true;
      fx.harmonicType = 1;
      fx.touch = 12;
      fx.pitch = openJ + 12;
      reconcileEdHarmSlidesAt(j);
     }else{
      const shiftJ = Number.isFinite(c.fx[j]?.capoShift) ? Math.round(c.fx[j].capoShift) : 0;
      const destFv = Math.round(fv + shiftJ);
      if(destFv >= 0 && destFv + 12 <= 36){
       const fx = c.fx[j] ??= {};
       saveBeforeTHAt(fx, fv, openJ, destFv);
       delete fx.tremolo;
       delete fx.capoShift;
       delete fx.verifyNode;
       delete fx.snap; if(fx.zone === 'capo' || fx.zone === 'nut') delete fx.zone;
       c.f[j] = destFv;
       fx.wasFrettedTH = true;
       fx.tapH = true;
       fx.harmonicType = 2;
       delete fx.touch;
       fx.pitch = openJ + destFv + 12;
       reconcileEdHarmSlidesAt(j);
      }
     }
    }
   });
   if(on && !Object.values(c.fx).some(v => v?.tapH)) delete c.tapH;
  }, false);
  host.audition(c, true);
  host.notify(on ? '已开启拍泛音 T.H.' : '已取消拍泛音');
  return true;
 }

 // Rasgueado (Ras.): 1-click toggle ON/OFF; Shift+Click cycles x2 -> x3 -> x4 -> x5 -> off
 if(id === 'ras'){
  const c = b.cols?.[x];
  if(!c) return forceOff ? true : host.notify('轮扫需要当前列至少有 2 根弦音符');
  const pitchedCount = c.f.filter((fv, j) => fv != null && !c.fx?.[j]?.dead).length;
  if(!c.roll && pitchedCount < 2) return forceOff ? true : host.notify('轮扫需要当前列至少有 2 根弦音符');
  let nextRoll;
  if(forceOff){
   if(!c.roll) return true;
   nextRoll = 0;
  }else if(variant != null && [2, 3, 4, 5].includes(Number(variant))){
   nextRoll = Number(variant);
  }else if(shiftKey){
   nextRoll = c.roll === 2 ? 3 : c.roll === 3 ? 4 : c.roll === 4 ? 5 : c.roll === 5 ? 0 : 2;
  }else{
   nextRoll = c.roll ? 0 : 2;
  }
  const barCapos = getEffectiveCapoAt(p, cur.i, x);
  const barTuning = getEffectiveTuningAt(p, cur.i, x, { settled: true });
  if(nextRoll){
   for(let j = 0; j < 6; j++){
    if(!c.fx?.[j]?.tapH) continue;
    const chk = canRestoreTapFxAt(c, j);
    if(!chk.ok){
     host.notify(isEn() ? `Cannot restore fret ${chk.dest} under current track capo; update capo first` : `当前轨头变调夹下无法还原至 ${chk.dest} 品，请先调整变调夹`);
     return false;
    }
   }
  }
  host.change(() => {
   if(nextRoll){
    c.roll = nextRoll;
    if(c.mode === 'pick'){ c.mode = 'down'; c.rollAutoDown = true; }
    c.am = false; delete c.tapH; c.slap = false; delete c.tambora;
    delete c.arpeggio; delete c.spread; delete c.brushTicks;
    for(let j = 0; j < 6; j++){
     if(!c.fx?.[j]) continue;
     delete c.fx[j].tremolo;
     if(c.fx[j].tapH){
      restoreTapFxAt(c, j, (barTuning[j] ?? STD_TUNING[j]) + barCapos[j]);
      reconcileEdHarmSlidesAt(j);
     }
    }
   }else{
    delete c.roll;
    if(c.rollAutoDown){ c.mode = 'pick'; delete c.rollAutoDown; }
   }
   if(b.annotations?.[x]){
    const cleaned = String(b.annotations[x]).replace(/(?:^|\s*·?\s*)小轮扫[2345](?=\s|$|·)/g, '').trim();
    if(cleaned) b.annotations[x] = cleaned; else delete b.annotations[x];
    if(!Object.keys(b.annotations).length) delete b.annotations;
   }
  }, false);
  host.audition(c, true);
  host.notify(nextRoll ? (isEn() ? `Rasgueado ×${nextRoll}` : `已设为轮扫 ×${nextRoll}`) : (isEn() ? 'Rasgueado removed' : '已取消轮扫'));
  return true;
 }

 // Tambora (bridge strike percussive chord resonance)
 if(id === 'tambora'){
  const c = b.cols?.[x];
  if(!c || !colHasPitch(c)) return forceOff ? true : host.notify(isEn() ? 'Write notes first for Tambora' : '琴桥击弦请先在当前列写入音符');
  const wasOn = !!c.tambora;
  if(forceOff && !wasOn) return true;
  const on = !forceOff && !wasOn;
  const barCapos = getEffectiveCapoAt(p, cur.i, x);
  const barTuning = getEffectiveTuningAt(p, cur.i, x, { settled: true });
  if(on){
   for(let j = 0; j < 6; j++){
    if(!c.fx?.[j]?.tapH) continue;
    const chk = canRestoreTapFxAt(c, j);
    if(!chk.ok){
     host.notify(isEn() ? `Cannot restore fret ${chk.dest} under current track capo; update capo first` : `当前轨头变调夹下无法还原至 ${chk.dest} 品，请先调整变调夹`);
     return false;
    }
   }
  }
  host.change(() => {
   if(on){
    c.tambora = true;
    c.mode = 'pick';
    c.am = false; delete c.tapH; c.slap = false;
    delete c.boardSlap; delete c.returnStyle; delete c.glance; delete c.nearBridge; delete c.muteHigh;
    delete c.arpeggio; delete c.spread; delete c.brushTicks;
    doClearRoll(b, x, c);
    for(let j = 0; j < 6; j++){
     const fx = c.fx?.[j];
     if(!fx) continue;
     delete fx.tremolo;
     if(fx.tapH){
      restoreTapFxAt(c, j, (barTuning[j] ?? STD_TUNING[j]) + barCapos[j]);
      reconcileEdHarmSlidesAt(j);
     }
    }
   }else{
    delete c.tambora;
   }
  }, false);
  host.audition(c, true);
  host.notify(on ? (isEn() ? 'Tambora enabled' : '已开启琴桥击弦 Tamb.') : (isEn() ? 'Tambora removed' : '已取消琴桥击弦'));
  return true;
 }

 // Tremolo Picking (///): 1-click toggles 32nd (3); Shift+Click cycles 16th (2) -> 32nd (3) -> 8th (1) -> off
 if(id === 'tremolo'){
  const c = b.cols?.[x];
  if(!c || !colHasPitch(c)) return forceOff ? true : host.notify(isEn() ? 'Select a note first for Tremolo' : '请先选中一个音符再设置轮指');
  const targets = c.f[s] != null ? [s] : c.f.map((v, j) => (v != null && !c.fx?.[j]?.dead) ? j : -1).filter(j => j >= 0);
  if(!targets.length) return true;
  const curMarks = c.fx?.[targets[0]]?.tremolo || 0;
  let nextMarks = 0;
  if(forceOff){
   if(!curMarks) return true;
   nextMarks = 0;
  }else if(variant != null && [1, 2, 3].includes(Number(variant))){
   nextMarks = Number(variant);
  }else if(shiftKey){
   nextMarks = curMarks === 0 ? 2 : curMarks === 2 ? 3 : curMarks === 3 ? 1 : 0;
  }else{
   nextMarks = curMarks ? 0 : 3;
  }
  const barCapos = getEffectiveCapoAt(p, cur.i, x);
  const barTuning = getEffectiveTuningAt(p, cur.i, x, { settled: true });
  if(nextMarks){
   for(const j of targets){
    if(!c.fx?.[j]?.tapH) continue;
    const chk = canRestoreTapFxAt(c, j);
    if(!chk.ok){
     host.notify(isEn() ? `Cannot restore fret ${chk.dest} under current track capo; update capo first` : `当前轨头变调夹下无法还原至 ${chk.dest} 品，请先调整变调夹`);
     return false;
    }
   }
  }
  host.change(() => {
   c.fx ??= {};
   if(nextMarks){
    delete c.tambora;
    doClearRoll(b, x, c);
   }
   for(const j of targets){
    c.fx[j] ??= {};
    if(nextMarks){
     if(c.fx[j].tapH){
      restoreTapFxAt(c, j, (barTuning[j] ?? STD_TUNING[j]) + barCapos[j]);
      reconcileEdHarmSlidesAt(j);
     }
     c.fx[j].tremolo = nextMarks;
     delete c.fx[j].dead;
     if(c.fx[j].zone === 'capo' || c.fx[j].zone === 'nut') delete c.fx[j].zone;
     delete c.fx[j].snap;
    }else{
     delete c.fx[j].tremolo;
    }
   }
   if(c.tapH && !Object.values(c.fx).some(v => v?.tapH)) delete c.tapH;
  }, false);
  host.audition(c, false);
  const en = isEn();
  const lbl = nextMarks === 1 ? (en ? '8th' : '八分') : nextMarks === 2 ? (en ? '16th' : '十六分') : (en ? '32nd' : '三十二分');
  host.notify(nextMarks ? (en ? `Tremolo /// (${lbl}) enabled` : `已开启轮指 ///（${lbl}）`) : (en ? 'Tremolo removed' : '已取消轮指'));
  return true;
 }

 // Down / Up strum (D / U)
 if(id === 'down' || id === 'up'){
  const curCol = b.cols?.[x];
  const isAlready = !!(curCol && !curCol.am && !curCol.arpeggio && curCol.mode === id);
  if(forceOff && !isAlready) return true;
  const nextMode = (forceOff || isAlready) ? 'pick' : id;
  host.change(() => {
   const c = b.cols[x] ??= makeColumn(id, 76);
   c.am = false; c.slap = false; delete c.tambora; delete c.boardSlap; delete c.returnStyle; delete c.rollAutoDown; delete c.arpeggio;
   c.mode = nextMode;
   if(nextMode === 'pick'){ doClearRoll(b, x, c); delete c.spread; delete c.brushTicks; }
   for(const fx of Object.values(c.fx || {})) delete fx.mute;
   if(nextMode === 'pick' && !colHasPitch(c)) delete b.cols[x];
  }, false);
  const c = b.cols[x];
  if(c && colHasPitch(c)) host.audition(c, false);
  host.notify(nextMode === 'down' ? '已设为下扫 ↓' : nextMode === 'up' ? '已设为上扫 ↑' : (id === 'down' ? '已取消下扫' : '已取消上扫'));
  return true;
 }

 // AM / AM↓ / AM↑ (unified 'am' defaults to classic fingerstyle AM↓; Shift+Click cycles down->pick->up->off; 'amDown'/'amUp' kept as programmatic aliases)
 if(id === 'am' || id === 'amDown' || id === 'amUp'){
  const en = isEn();
  const c = b.cols?.[x];
  const applyAmState = (on, mode) => {
   host.change(() => {
    if(on && c.mode === 'mute'){
     c.fx ??= {};
     for(let j = 0; j < 6; j++){
      if(c.f[j] != null && !c.fx[j]?.dead){ c.fx[j] ??= {}; c.fx[j].mute = true; }
     }
    }
    c.am = on;
    c.mode = on ? mode : 'pick';
    if(on){
     c.slap = false; c.thumb = false; delete c.tambora; delete c.boardSlap; delete c.returnStyle; delete c.arpeggio; delete c.spread; delete c.brushTicks;
     doClearRoll(b, x, c);
    }else{
     delete c.glance; delete c.nearBridge; delete c.muteHigh;
    }
   }, false);
  };
  if(id === 'am' && variant === 'mod'){
   if(!c || !colHasPitch(c)) return host.notify(en ? 'Write notes first for AM modifiers' : '请先在当前列写入音符再设置 AM 修饰');
   if(!c.am) applyAmState(true, 'down');
   G.openAmModDialog(host);
   return true;
  }
  if(!c || !colHasPitch(c)) return forceOff ? true : host.notify(en ? 'Write notes first for Attack Mute (AM)' : 'AM 技巧请先在当前列写入音符');
  let on = false, targetMode = 'down';
  if(id === 'amDown' || id === 'amUp'){
   targetMode = id === 'amDown' ? 'down' : 'up';
   const wasOn = !!(c.am && c.mode === targetMode);
   if(forceOff && !wasOn) return true;
   on = !forceOff && !wasOn;
  }else if(forceOff){
   if(!c.am) return true;
   on = false;
  }else if(variant === 'down' || variant === 'pick' || variant === 'up'){
   on = true;
   targetMode = variant;
  }else if(shiftKey){
   const curMode = !c.am ? 'off' : (c.mode === 'up' ? 'up' : c.mode === 'pick' ? 'pick' : 'down');
   const nextMode = curMode === 'off' ? 'down' : curMode === 'down' ? 'pick' : curMode === 'pick' ? 'up' : 'off';
   on = nextMode !== 'off';
   targetMode = on ? nextMode : 'pick';
  }else{
   on = !c.am;
   targetMode = 'down';
  }
  applyAmState(on, targetMode);
  host.audition(c, true);
  host.notify(on
   ? (targetMode === 'down' ? (en ? 'Attack Mute Down (AM↓)' : 'AM 下扫 ↓')
    : targetMode === 'up' ? (en ? 'Attack Mute Up (AM↑)' : 'AM 上扫 ↑')
    : (en ? 'Attack Mute Pick (AM)' : 'AM 同击'))
   : (en ? 'Attack Mute (AM) removed' : '已取消 AM'));
  return true;
 }

 // TA (Thumb Attack)
 if(id === 'ta'){
  const old = b.cols?.[x];
  const isOn = !!old?.thumb;
  if(forceOff && !isOn) return true;
  if(!isOn && old && ((old.f[5] != null && !old.fx?.[5]?.dead) || old.am || old.tapH || old.roll || old.slap)){
   return host.notify(isEn() ? 'Thumb Attack needs string 6 open or dead, without AM/Roll/Slap.' : 'TA 拇指击弦需要 6 弦为空或制音，且不能与 AM/轮扫/拍弦同时使用');
  }
  let on = false;
  host.change(() => {
   const curCol = b.cols[x];
   if(curCol?.thumb || forceOff){
    if(!curCol) return;
    delete curCol.thumb;
    if(curCol.fx?.[5]?.thumbAdded){
     delete curCol.fx[5]; curCol.f[5] = null;
     if(!colHasPitch(curCol)){
      delete b.cols[x];
      clearOrphanWrittenBeat(b, x);
     }
    }
    on = false;
    return;
   }
   const { explicit, isReplaceable, beatLen, legacySecondaryCover } = resolveSlotForTechnique(b, x, host.getStep());
   if(legacySecondaryCover) setWrittenBeat(b, legacySecondaryCover.x, legacySecondaryCover.len);
   const c = b.cols[x] ??= makeColumn('pick', 76);
   if(c.f[5] == null){
    c.f[5] = 0; c.fx ??= {}; c.fx[5] = { len: beatLen, dead: true, thumbAdded: true };
   }
   c.thumb = true;
   if(isReplaceable){
    if(explicit?.tie) reconcileRemovedTie(p, cur.i, x, explicit.len);
    const pendingTup = (!explicit && S._pendingGridSpec.len === beatLen && S._pendingGridSpec.tuplet) ? S._pendingGridSpec.tuplet : 0;
    setWrittenBeat(b, x, beatLen, false, false, pendingTup ? { tuplet: pendingTup } : null);
   }
   on = true;
  }, false);
  if(colHasPitch(b.cols[x])) host.audition(b.cols[x], true);
  host.notify(on ? '已开启 TA 拇指击弦' : '已取消 TA 拇指击弦');
  return true;
 }

 // Board Slap / Light Mute
 if(id === 'boardSlap' || id === 'lightMute'){
  const board = id === 'boardSlap';
  const old = b.cols?.[x];
  const isAlready = board ? colIsBoardStroke(old) : !!(old && old.returnStyle === 'light' && colIsDeadStroke(old));
  if(forceOff && !isAlready) return true;
  if(!isAlready && old && !colIsDeadStroke(old) && colHasPitch(old)){
   return host.notify('请选择空白列或制音 × 列，以免覆盖当前旋律');
  }
  let added = false;
  host.change(() => {
   if(isAlready || forceOff){
    if(!old) return;
    if(board){ delete old.boardSlap; old.slap = false; }
    else{ delete old.returnStyle; }
    removeAutoDeadStrings(b, x, old);
    added = false;
    return;
   }
   const { explicit, isReplaceable, beatLen, legacySecondaryCover } = resolveSlotForTechnique(b, x, host.getStep());
   if(legacySecondaryCover) setWrittenBeat(b, legacySecondaryCover.x, legacySecondaryCover.len);
   const c = b.cols[x] ??= makeColumn(board ? 'pick' : 'up', board ? 82 : 63);
   let generated = false;
   if(!colHasPitch(c)){
    c.f = [null, null, null, 0, 0, 0];
    generated = true;
   }
   c.fx ??= {}; doClearRoll(b, x, c);
   c.f.forEach((fv, j) => {
    if(fv != null){
     const fx = c.fx[j] ??= { len: beatLen };
     fx.dead = true; fx.mute = false;
     if(typeof reconcileP2NoteFx === 'function') reconcileP2NoteFx(fx);
     if(generated) fx.autoDead = true;
    }
   });
   c.slap = board; c.boardSlap = board;
   c.mode = board ? 'pick' : (c.mode === 'down' ? 'down' : 'up');
   if(board) delete c.returnStyle; else c.returnStyle = 'light';
   if(isReplaceable){
    if(explicit?.tie) reconcileRemovedTie(p, cur.i, x, explicit.len);
    const pendingTup = (!explicit && S._pendingGridSpec.len === beatLen && S._pendingGridSpec.tuplet) ? S._pendingGridSpec.tuplet : 0;
    setWrittenBeat(b, x, beatLen, false, false, pendingTup ? { tuplet: pendingTup } : null);
   }
   added = true;
  }, false);
  if(added && b.cols[x]) host.audition(b.cols[x], true);
  host.notify(added ? (board ? '已添加指板拍' : '已添加轻闷扫') : (board ? '已取消指板拍' : '已取消轻闷扫'));
  return true;
 }

 // PM Bass Kick (掌根底鼓)
 if(id === 'pm'){
  const hits = (b.hits || []).filter(h => h[0] === x);
  const idx = hits.findIndex(h => typeof _normGpHitKind === 'function'
   ? _normGpHitKind(h, p.pmBass) === 'pm'
   : (h[2] === 'pm' || (p.pmBass && !h[2] && h[3] == null)));
  const added = idx < 0;
  if(forceOff && added) return true;
  host.change(() => {
   if(added) p.withBody = true;
   else hits.splice(idx, 1);
   replaceHitsAt(b, x, added ? [...hits, [x, 78, 'pm']] : hits, host.getStep());
  }, false);
  if(added) host.audition(b.cols[x] || makeColumn(), true);
  host.notify(added ? '已添加 PM 掌根底鼓' : '已移除 PM 底鼓');
  return true;
 }

 // Bartok Snap Pizzicato (⊕)
 if(id === 'snap'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(f == null || c.fx?.[s]?.dead) return forceOff ? true : host.notify(isEn() ? 'Select a non-dead note for Bartók Snap' : '请先选中实音再切换巴托克提弦');
  const wasOn = !!c.fx?.[s]?.snap;
  if(forceOff && !wasOn) return true;
  const on = !forceOff && !wasOn;
  if(on && c.fx?.[s]?.tapH){
   const chk = canRestoreTapFxAt(c, s);
   if(!chk.ok){
    host.notify(isEn() ? `Cannot restore fret ${chk.dest} under current track capo; update capo first` : `当前轨头变调夹下无法还原至 ${chk.dest} 品，请先调整变调夹`);
    return false;
   }
  }
  const barCapos = getEffectiveCapoAt(p, cur.i, x);
  const barTuning = getEffectiveTuningAt(p, cur.i, x, { settled: true });
  host.change(() => {
   c.fx ??= {}; c.fx[s] ??= {};
   if(on){
    if(c.fx[s].tapH) restoreTapFxAt(c, s, (barTuning[s] ?? STD_TUNING[s]) + barCapos[s]);
    delete c.fx[s].pitch; delete c.fx[s].harmonicType; delete c.fx[s].touch; delete c.fx[s].verifyNode; delete c.fx[s].capoShift;
    delete c.fx[s].tremolo;
    if(c.fx[s].zone === 'capo' || c.fx[s].zone === 'nut') delete c.fx[s].zone;
    c.fx[s].snap = true;
    if(c.tapH && !Object.values(c.fx).some(v => v?.tapH)) delete c.tapH;
    reconcileEdHarmSlidesAt(s);
   }else{
    delete c.fx[s].snap;
   }
  }, false);
  host.audition(c, false);
  host.notify(on ? (isEn() ? 'Bartók Snap Pizzicato (⊕) enabled' : '已开启巴托克提弦 ⊕') : (isEn() ? 'Bartók Snap removed' : '已取消巴托克提弦'));
  return true;
 }

 // Pre-Pluck Fingernail Plant Click (‹)
 if(id === 'nailClick'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(f == null || c.fx?.[s]?.dead) return forceOff ? true : host.notify(isEn() ? 'Select a non-dead note for Nail Click' : '请先选中实音再切换甲触音');
  const wasOn = !!c.fx?.[s]?.nailClick;
  if(forceOff && !wasOn) return true;
  const on = !forceOff && !wasOn;
  host.change(() => {
   c.fx ??= {}; c.fx[s] ??= {};
   if(on) c.fx[s].nailClick = true;
   else delete c.fx[s].nailClick;
  }, false);
  host.audition(c, false);
  host.notify(on ? (isEn() ? 'Pre-pluck Nail Click (‹) enabled' : '已开启拨前甲触 ‹') : (isEn() ? 'Nail Click removed' : '已取消拨前甲触'));
  return true;
 }

 // Special Pluck Zone (⌖): Click toggles bridge <-> off; Shift+Click cycles bridge -> capo -> nut -> off
 if(id === 'zone'){
  const c = b.cols?.[x], f = c?.f?.[s];
  if(f == null || c.fx?.[s]?.dead) return forceOff ? true : host.notify(isEn() ? 'Select a non-dead note for Pluck Zone' : '请先选中实音再切换拨弦区');
  const order = ['bridge', 'capo', 'nut'];
  const validZones = ['tasto', 'bridge', 'capo', 'nut'];
  const curZ = c.fx?.[s]?.zone || null;
  let nextZ;
  if(forceOff){
   if(!curZ) return true;
   nextZ = null;
  }else if(validZones.includes(variant)){
   nextZ = variant;
  }else if(shiftKey){
   const idx = curZ ? order.indexOf(curZ) : -1;
   nextZ = idx < 0 ? order[0] : (idx + 1 < order.length ? order[idx + 1] : null);
  }else{
   nextZ = curZ ? null : 'bridge';
  }
  const isChime = nextZ === 'capo' || nextZ === 'nut';
  if(isChime && c.fx?.[s]?.tapH){
   const chk = canRestoreTapFxAt(c, s);
   if(!chk.ok){
    host.notify(isEn() ? `Cannot restore fret ${chk.dest} under current track capo; update capo first` : `当前轨头变调夹下无法还原至 ${chk.dest} 品，请先调整变调夹`);
    return false;
   }
  }
  const barCapos = getEffectiveCapoAt(p, cur.i, x);
  const barTuning = getEffectiveTuningAt(p, cur.i, x, { settled: true });
  host.change(() => {
   c.fx ??= {}; c.fx[s] ??= {};
   if(!nextZ){
    delete c.fx[s].zone;
   }else{
    if(isChime){
     if(c.mode === 'mute' && typeof migrateColumnMuteForChimes === 'function') migrateColumnMuteForChimes(c, [s]);
     if(c.fx[s].tapH) restoreTapFxAt(c, s, (barTuning[s] ?? STD_TUNING[s]) + barCapos[s]);
     doUnlinkAt(p, cur.i, x, s);
    }
    c.fx[s].zone = nextZ;
    if(typeof reconcileP2NoteFx === 'function') reconcileP2NoteFx(c.fx[s]);
    if(c.tapH && !Object.values(c.fx).some(v => v?.tapH)) delete c.tapH;
   }
  }, false);
  host.audition(c, false);
  const en = isEn();
  const zMsg = !nextZ
   ? (en ? 'Pluck zone reset to normal' : '已恢复常规拨弦区')
   : nextZ === 'tasto' ? (en ? 'Sul Tasto (over fingerboard)' : '已设为近指板拨弦 (S.T.)')
   : nextZ === 'bridge' ? (en ? 'Sul Ponticello (near bridge)' : '已设为桥边拨弦 (Pont.)')
   : nextZ === 'capo' ? (en ? 'Behind-Capo short-string chime' : '已设为夹后短弦钟音')
   : (en ? 'Behind-Nut headstock chime' : '已设为枕后短弦钟音');
  host.notify(zMsg);
  return true;
 }

 // Bar-level Guitar Acoustic SFX: golpe (finger/thumb), bodyBrush, scrape (down/up), choke
 if(id === 'golpe' || id === 'bodyBrush' || id === 'scrape' || id === 'choke'){
  const canonKind = id === 'bodyBrush' ? 'brush' : id;
  const list = (b.sfx || []).filter(se => se[0] === x);
  const idx = list.findIndex(se => se[1] === canonKind);
  const existing = idx >= 0 ? list[idx] : null;
  if(forceOff && !existing) return true;
  let nextEntry = null;
  if(!forceOff){
   const beatLen = Math.min(getBeatAt(b, x)?.len || host.getStep() || 480, b.len - x);
   if(variant != null && (canonKind === 'golpe' || canonKind === 'scrape')){
    const argVal = Number(variant) === 1 ? 1 : 0;
    nextEntry = [x, canonKind, existing?.[2] ?? (canonKind === 'golpe' ? 84 : 74), argVal, canonKind === 'scrape' ? (existing?.[4] || beatLen) : 0];
   }else if(shiftKey && (canonKind === 'golpe' || canonKind === 'scrape')){
    if(!existing) nextEntry = [x, canonKind, canonKind === 'golpe' ? 84 : 74, 0, canonKind === 'scrape' ? beatLen : 0];
    else if((existing[3] || 0) === 0) nextEntry = [x, canonKind, existing[2] ?? (canonKind === 'golpe' ? 84 : 74), 1, canonKind === 'scrape' ? (existing[4] || beatLen) : 0];
    else nextEntry = null;
   }else if(!existing){
    const vel = canonKind === 'golpe' ? 84 : canonKind === 'choke' ? 78 : 74;
    const dur = (canonKind === 'brush' || canonKind === 'scrape') ? beatLen : 0;
    nextEntry = [x, canonKind, vel, 0, dur];
   }
  }
  host.change(() => {
   const others = list.filter(se => se[1] !== canonKind);
   const nextAtX = nextEntry ? [...others, nextEntry] : others;
   if(typeof replaceSfxAt === 'function'){
    replaceSfxAt(b, x, nextAtX, host.getStep());
   }else{
    const kept = (b.sfx || []).filter(se => se[0] !== x);
    kept.push(...nextAtX);
    if(kept.length){ b.sfx = kept.sort((a, z) => a[0] - z[0]); if(!getBeatAt(b, x)) setWrittenBeat(b, x, Math.min(host.getStep() || 480, b.len - x)); }
    else{ delete b.sfx; clearOrphanWrittenBeat(b, x); }
   }
  }, false);
  if(nextEntry) host.audition(b.cols[x] || makeColumn(), true);
  const en = isEn();
  const msg = !nextEntry
   ? (canonKind === 'golpe' ? (en ? 'Golpe removed' : '已移除护板敲击')
    : canonKind === 'brush' ? (en ? 'Body Brush removed' : '已移除琴箱擦刷')
    : canonKind === 'scrape' ? (en ? 'String Scrape removed' : '已移除缠弦刮奏')
    : (en ? 'Choke removed' : '已移除有声切音'))
   : (canonKind === 'golpe' ? (nextEntry[3] === 1 ? (en ? 'Golpe (Thumb Up) added' : '已添加上护板敲击 Π↑') : (en ? 'Golpe (Finger) added' : '已添加护板敲击 Π'))
    : canonKind === 'brush' ? (en ? 'Sustained Body Brush added' : '已添加琴箱擦刷音效')
    : canonKind === 'scrape' ? (nextEntry[3] === 1 ? (en ? 'Wound Scrape ↑ added' : '已添加缠弦上刮 ↑') : (en ? 'Wound Scrape ↓ added' : '已添加缠弦下刮 ↓'))
    : (en ? 'Audible Choke added' : '已添加右手有声切音'));
  host.notify(msg);
  return true;
 }

 // Silent String Stop (b.stops) on rest / hit / SFX / empty beats (and keep-ring toggle on rest beats)
 if(id === 'muteStop'){
  const c = b.cols?.[x];
  const en = isEn();
  if(colHasPitch(c)){
   if(forceOff) return true;
   host.notify(en
    ? 'Silent Stop cuts prior ringing on rest, hit, or empty beats; on note beats use Staccato (•), Choke (✕), or Hand Action: Lift'
    : '静音止弦用于休止、敲击或空白拍切断前音延音；有音符的拍请用「跳音 •」「切音 ✕」或右侧「按弦动作：拍末松手」');
   return true;
  }
  const hasStopNow = Array.isArray(b.stops) ? b.stops.includes(x) : !!getBeatAt(b, x)?.rest;
  if(forceOff && !hasStopNow) return true;
  const wantStop = !forceOff && !hasStopNow;
  const isRestHere = !!getBeatAt(b, x)?.rest;
  host.change(() => {
   if(!Array.isArray(b.stops)){
    b.stops = (b.rhythm || []).filter(r => r.rest && !colHasPitch(b.cols?.[r.x])).map(r => r.x);
   }
   b.stops = b.stops.filter(t => t !== x);
   if(wantStop) b.stops.push(x);
   b.stops = [...new Set(b.stops)].sort((a, z) => a - z);
  }, false);
  host.notify(wantStop
   ? (en ? 'Silent string stop enabled at this beat' : '已开启本拍静音止弦（切断前音延音）')
   : (isRestHere
     ? (en ? 'Rest stop disabled — prior strings keep ringing' : '已取消休止止弦（保留前音续响）')
     : (en ? 'Silent string stop removed' : '已取消本拍静音止弦')));
  return true;
 }

 return false;
}


Object.assign(G, {
 getEffectiveDuration,
 updateTieLength,
 setDuration,
 stepDuration,
 toggleDot,
 toggleTriplet,
 setDynamic,
 applyLinkTechnique,
 clearNoteAndBeatFx,
 applyTechniqueInternal,
});
})(typeof window !== 'undefined' ? window : globalThis);
