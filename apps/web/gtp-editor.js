;(function(global){
'use strict';

// ============================================================================
// Genmu 2.28 — Guitar Pro 8–Class Editor UX Engine (`window.GTPEditor`)
// Exclusive file: apps/web/gtp-editor.js
//
// First-principles fingerstyle editor:
//   1. Left collapsible symbol & technique palette (compact, high-signal,
//      clear Chinese labels + standard marks + keyboard hints).
//   2. Beat/range selection, multi-bar beat clipboard, chromatic transpose
//      (0–24 frets + harmonic sync), and same-pitch string shift.
//   3. Full muscle-memory GP8 keyboard engine (0–24 rapid entry, durations,
//      dotted/triplet, techniques, clipboard, navigation).
//   4. Modal editors: Time Signature, Tuning/Capo/Track, Section/Repeats/Tempo,
//      and Visual SVG Fretboard Chord Picker (all 28 chords + audition).
// ============================================================================

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const STD_TUNING = global.STD_TUNING || [64, 59, 55, 50, 45, 40];

const FALLBACK_TUNINGS = [
 { name: '标准调弦', tuning: [64, 59, 55, 50, 45, 40] },
 { name: 'Drop D', tuning: [64, 59, 55, 50, 45, 38] },
 { name: 'Drop C♯', tuning: [64, 59, 54, 49, 44, 37] },
 { name: 'Drop C', tuning: [64, 59, 55, 50, 45, 36] },
 { name: 'DADGAD', tuning: [62, 57, 55, 50, 45, 38] },
 { name: 'Open D', tuning: [62, 57, 54, 50, 45, 38] },
 { name: 'Open G', tuning: [62, 59, 55, 50, 43, 38] },
 { name: 'C G D G A D', tuning: [62, 57, 55, 50, 43, 36] },
 { name: '降半音', tuning: [63, 58, 54, 49, 44, 39] },
];

const FALLBACK_CAPO_PRESETS = [
 { id: 'none', name: '无变调夹', enName: 'No Capo', capos: [0, 0, 0, 0, 0, 0] },
 { id: 'cut_dropd', name: 'Drop D 部分夹 (1–5弦 2品)', enName: 'Drop-D Cut Capo (1-5 @2)', capos: [2, 2, 2, 2, 2, 0] },
 { id: 'spider_esus4', name: 'Esus4 蜘蛛夹 (3–5弦 2品)', enName: 'Esus4 Spider (3-5 @2)', capos: [0, 0, 2, 2, 2, 0] },
 { id: 'spider_bass', name: '低音蜘蛛夹 (4–6弦 2品)', enName: 'Bass Spider (4-6 @2)', capos: [0, 0, 0, 2, 2, 2] },
 { id: 'spider_treble', name: '高音蜘蛛夹 (1–3弦 2品)', enName: 'Treble Spider (1-3 @2)', capos: [2, 2, 2, 0, 0, 0] },
 { id: 'spider_dadgad', name: 'DADGAD 蜘蛛夹 (2–4弦 2品)', enName: 'DADGAD Spider (2-4 @2)', capos: [0, 2, 2, 2, 0, 0] },
 { id: 'spider_open_a', name: '开放和声蜘蛛夹 (2–5弦 2品)', enName: 'Open Spider (2-5 @2)', capos: [0, 2, 2, 2, 2, 0] },
];

const FALLBACK_TRACK_COLORS = ['#d97706', '#0d9488', '#2563eb', '#9333ea', '#e11d48', '#4f46e5'];

const FALLBACK_SHAPES = {
 C: 'x32010', Cmaj7: 'x32000', Cadd9: 'x32033', 'G/B': 'x20033',
 G: '320033', G7: '320001', Am: 'x02210', Am7: 'x02010',
 Fmaj7: 'xx3210', F: '133211', Dm: 'xx0231', Dm7: 'xx0211',
 D: 'xx0232', Dsus4: 'xx0233', Dsus2: 'xx0230', 'D/F♯': '200232',
 Em: '022000', Em7: '022033', E: '022100', E7: '020100',
 A: 'x02220', A7: 'x02020', Asus2: 'x02200', B7: 'x21202',
 Bm: 'x24432', Bm7: 'x24232', 'B♭': 'x13331', 'F♯m': '244222',
};

const DURATIONS = [3840, 1920, 960, 480, 240, 120];
const DOTTED_LENS = [5760, 2880, 1440, 720, 360, 180];
const DOUBLE_DOTTED_LENS = [3360, 1680, 840, 420, 210];
const TRIPLET_MAP = { 1920: 1280, 960: 640, 480: 320, 240: 160, 120: 80 };
const TRIPLET_REV = { 1280: 1920, 640: 960, 320: 480, 160: 240, 80: 120 };
const QUINT_MAP = { 960: 768, 480: 384, 240: 192, 120: 96 };
const QUINT_REV = { 768: 960, 384: 480, 192: 240, 96: 120 };
const SEXT_MAP = { 480: 320, 240: 160, 120: 80 };

const DYNAMICS = [
 { label: 'ppp', v: 24 },
 { label: 'pp',  v: 38 },
 { label: 'p',   v: 52 },
 { label: 'mp',  v: 66 },
 { label: 'mf',  v: 80 },
 { label: 'f',   v: 96 },
 { label: 'ff',  v: 110 },
 { label: 'fff', v: 122 },
];

// Natural harmonic sounding pitch offset above open+capo
const NH_OFFSETS = { 5: 24, 7: 19, 12: 12, 19: 19, 4: 28, 9: 28, 16: 28, 3: 31 };
const PRIMARY_NH_FRETS = [5, 7, 12, 19];
const AH_NODE_CYCLE = [12, 7, 5, 9, 19];
const TH_NODE_CYCLE = [12, 7, 5, 19];
const AH_NODE_SEMITONES = { 12: 12, 7: 19, 19: 19, 5: 24, 24: 24, 4: 28, 9: 28, 16: 28 };

const DIGIT_TIMEOUT_MS = 700;

// ---- Pure Utility Helpers ----
const uClamp = global.uClamp || ((n, lo, hi) => Math.max(lo, Math.min(hi, n)));
const uClone = global.uClone || (x => JSON.parse(JSON.stringify(x)));
function uPitch(midi){ return NOTE_NAMES[((midi % 12) + 12) % 12]; }
function uNoteOct(midi){ return uPitch(midi) + (Math.floor(midi / 12) - 1); }
const uEsc = global.uEsc || (s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
function isEn(){ return global.GenmuI18n?.getLang?.() === 'en'; }

// ---- Defensive Capo Helpers (defer to packages/score/model.js when present) ----
function getCapoPresetsList(){
 const src = typeof CAPO_PRESETS !== 'undefined' ? CAPO_PRESETS : global.CAPO_PRESETS;
 return Array.isArray(src) && src.length ? src : FALLBACK_CAPO_PRESETS;
}

function normCapos(val, fallback = 0){
 if(typeof normalizeCapos === 'function') return normalizeCapos(val, fallback);
 if(Array.isArray(val) && val.length === 6){
  return val.map(v => uClamp(Math.round(+v || 0), 0, 14));
 }
 if(typeof val === 'number' && Number.isFinite(val)){
  return Array(6).fill(uClamp(Math.round(val), 0, 14));
 }
 if(fallback !== val) return normCapos(fallback, 0);
 return [0, 0, 0, 0, 0, 0];
}

function checkUniformCapo(capos){
 if(typeof isUniformCapo === 'function') return isUniformCapo(capos);
 const a = normCapos(capos);
 return a.every(v => v === a[0]);
}

function checkCaposEqual(a, b){
 if(typeof caposEqual === 'function') return caposEqual(a, b);
 const x = normCapos(a), y = normCapos(b);
 return x.every((v, i) => v === y[i]);
}

function getBaseCapos(source){
 if(typeof baseCaposOf === 'function') return baseCaposOf(source);
 if(Array.isArray(source?.capos) && source.capos.length === 6) return normCapos(source.capos);
 return normCapos(source?.capo || 0);
}

function getEffectiveCapoAt(source, barIdx = 0, tick = null){
 if(typeof effectiveCapoAt === 'function') return effectiveCapoAt(source, barIdx, tick);
 let cur = getBaseCapos(source);
 const bars = source?.bars || [];
 const hi = Math.min(barIdx, bars.length - 1);
 for(let k = 0; k <= hi; k++){
  if(bars[k]?.capo != null) cur = normCapos(bars[k].capo, cur);
 }
 return cur;
}

function getEffectiveTuningAt(source, barIdx = 0, tick = null, opts = {}){
 if(typeof effectiveTuningAt === 'function') return effectiveTuningAt(source, barIdx, tick, opts);
 return Array.isArray(source?.tuning) && source.tuning.length === 6 ? [...source.tuning] : [...STD_TUNING];
}

function getCapoSpec(capos){
 if(typeof capoSpecFromArray === 'function') return capoSpecFromArray(capos);
 const a = normCapos(capos);
 return checkUniformCapo(a) ? a[0] : [...a];
}

function _formatStrRanges(indices){
 if(!indices.length) return '';
 const sorted = [...indices].sort((a, b) => a - b);
 const out = [];
 let start = sorted[0], prev = sorted[0];
 for(let i = 1; i <= sorted.length; i++){
  const cur = sorted[i];
  if(cur === prev + 1){ prev = cur; continue; }
  out.push(start === prev ? String(start) : `${start}–${prev}`);
  start = prev = cur;
 }
 return out.join(',');
}

function fmtCapoLabel(capos, opts = {}){
 if(typeof formatCapoLabel === 'function') return formatCapoLabel(capos, opts);
 const a = normCapos(capos);
 const en = !!opts.en;
 const compact = !!opts.compact;
 if(checkUniformCapo(a)){
  const c = a[0];
  if(c === 0) return opts.isMidChange ? (en ? 'Capo Off' : '撤夹') : (opts.showNone ? (en ? 'No Capo' : '无') : '');
  return `Capo ${c}`;
 }
 const groups = new Map();
 a.forEach((f, s) => {
  if(f > 0){
   if(!groups.has(f)) groups.set(f, []);
   groups.get(f).push(s + 1);
  }
 });
 const frets = [...groups.keys()].sort((x, y) => x - y);
 if(frets.length === 1){
  const f = frets[0];
  const r = _formatStrRanges(groups.get(f));
  if(compact) return en ? `Spider C${f} (${r.replace(/–/g, '-')})` : `蜘蛛 C${f} (${r})`;
  return en ? `Spider Capo ${f} (str ${r.replace(/–/g, '-')})` : `蜘蛛夹 ${f}品 (${r}弦)`;
 }
 const minF = Math.min(...a);
 if(minF > 0 && frets.length === 2){
  const hiF = frets[1];
  const r = _formatStrRanges(groups.get(hiF));
  return en ? `C${minF} + Spider C${hiF} (${r.replace(/–/g, '-')})` : `C${minF} + 蜘蛛 C${hiF} (${r})`;
 }
 return frets.map(f => `C${f}(${_formatStrRanges(groups.get(f))})`).join(' + ');
}

function getShapesMap(){
 if(typeof shapes !== 'undefined' && shapes) return shapes;
 if(global.shapes) return global.shapes;
 return FALLBACK_SHAPES;
}

function shapeToFrets(name){
 const map = getShapesMap();
 const pat = map[name];
 if(!pat) return Array(6).fill(null);
 return [...pat].reverse().map(ch => ch === 'x' || ch === 'X' ? null : Number(ch));
}

function getTuningPresets(){
 const src = typeof TUNINGS !== 'undefined' ? TUNINGS : global.TUNINGS;
 if(!src) return FALLBACK_TUNINGS;
 if(Array.isArray(src)){
  return src.map(item => ({
   name: item.name || item.label || item.tuning.map(uPitch).reverse().join(' '),
   tuning: [...(item.tuning || item.notes || STD_TUNING)],
  }));
 }
 if(typeof src === 'object'){
  return Object.entries(src).map(([name, val]) => ({
   name,
   tuning: Array.isArray(val) ? [...val] : [...(val.tuning || STD_TUNING)],
  }));
 }
 return FALLBACK_TUNINGS;
}

function getTrackColors(){
 const src = typeof TRACK_COLORS !== 'undefined' ? TRACK_COLORS : global.TRACK_COLORS;
 return Array.isArray(src) && src.length ? src : FALLBACK_TRACK_COLORS;
}

function makeColumn(mode = 'pick', v = 76){
 if(typeof column === 'function') return column(mode, v);
 return { mode, v, f: Array(6).fill(null) };
}

function makeBar(n = 4, d = 4){
 if(typeof bar === 'function') return bar(n, d);
 return { n, d, len: Math.round(n * 3840 / d), cols: {}, name: '', tempo: [] };
}

function colHasPitch(c){
 if(typeof hasPitch === 'function') return !!hasPitch(c);
 return !!(c && Array.isArray(c.f) && c.f.some(n => n != null));
}

function colIsDeadStroke(c){
 if(typeof isDeadStroke === 'function') return !!isDeadStroke(c);
 return !!(c && !c.am && !c.tapH && !c.thumb && c.f.some(f => f != null) &&
  c.f.every((f, s) => f == null || c.fx?.[s]?.dead || c.mode === 'mute'));
}

function colIsBoardStroke(c){
 if(typeof boardStroke === 'function') return !!boardStroke(c);
 return !!(c?.boardSlap && c.slap && colIsDeadStroke(c));
}

function colIsOctaveHarmonic(fx, open, f){
 if(typeof stoppedHarmonic === 'function') return !!stoppedHarmonic(fx, open, f);
 if(typeof octaveHarmonic === 'function') return !!octaveHarmonic(fx, open, f);
 return !!(fx?.harmonicType === 2 && f != null && fx.pitch != null);
}

function getBeatAt(b, x){
 if(!b) return null;
 if(typeof editableBeatAt === 'function') return editableBeatAt(b, x);
 if(typeof beatAt === 'function') return beatAt(b, x);
 return b.rhythm?.find(r => r.x === x) || null;
}

function inferDenDots(len){
 if(typeof inferredValue === 'function') return inferredValue(len);
 const vals = [1, 2, 4, 8, 16, 32, 64, 128];
 let best = { den: 4, dots: 0, err: Infinity };
 for(const den of vals){
  for(let dots = 0; dots < 3; dots++){
   const err = Math.abs(3840 / den * (2 - 2 ** (-dots)) - len);
   if(err < best.err) best = { den, dots, err };
  }
 }
 return best;
}

function setWrittenBeat(b, x, len, rest = false, tie = false, opts = null){
 if(typeof writeBeat === 'function'){ writeBeat(b, x, len, rest, tie, opts); return; }
 const prevHasStop = Array.isArray(b.stops) && b.stops.includes(x);
 b.rhythm = (b.rhythm || []).filter(r => r.x !== x);
 if(len > 0){
  const explicitTuplet = opts?.tuplet || 0;
  const isQuint = !!QUINT_REV[len] && (explicitTuplet === 0 || explicitTuplet === 5);
  const isSext = explicitTuplet === 6 && [320, 160, 80].includes(len);
  const triplet = !isQuint && !isSext && [80, 160, 320, 640, 1280].includes(len);
  const scaled = isQuint ? Math.round(len * 5 / 4) : isSext ? Math.round(len * 1.5) : triplet ? Math.round(len * 1.5) : len;
  const { den, dots } = inferDenDots(scaled);
  b.rhythm.push({ x, len, den, dots, tuplet: isQuint ? 5 : isSext ? 6 : triplet ? 3 : 0, rest: !!rest, tie: !!tie });
 }
 b.rhythm.sort((a, z) => a.x - z.x);
 if(opts?.preserveStop){
  if(b.stops) b.stops = [...new Set([...b.stops.filter(t => t !== x), ...(prevHasStop ? [x] : [])])].sort((a, z) => a - z);
 }else if(b.stops || rest){
  b.stops = [...new Set([...(b.stops || []).filter(t => t !== x), ...(rest ? [x] : [])])].sort((a, z) => a - z);
 }
}

function hasTieBetween(p, prev, barIdx, x){
 const bars = p?.bars || [];
 for(let bi = prev.barIdx; bi <= barIdx && bi < bars.length; bi++){
  const b = bars[bi];
  if(!b?.rhythm) continue;
  const lo = bi === prev.barIdx ? prev.x : -1;
  const hi = bi === barIdx ? x : b.len;
  if(b.rhythm.some(r => r.tie && r.x > lo && r.x < hi)) return true;
 }
 return false;
}

function tieChainEndAbs(p, barIdx, x, tieLen){
 let curEnd = barStartTick(p, barIdx) + x + tieLen;
 const bars = p?.bars || [];
 for(let bi = barIdx; bi < bars.length; bi++){
  const b = bars[bi];
  const barStart = barStartTick(p, bi);
  const barEnd = barStart + (b?.len || 3840);
  if(curEnd < barStart - 1) break;
  if(curEnd >= barEnd - 1) continue;
  const rel = curEnd - barStart;
  const nextTie = (b.rhythm || []).find(r =>
   r.tie && r.len > 0 && !(bi === barIdx && r.x === x)
   && Math.abs(r.x - rel) <= 1 && barStart + r.x + r.len > curEnd
  );
  if(!nextTie) break;
  const nextEnd = barStart + nextTie.x + nextTie.len;
  if(nextEnd <= curEnd) break;
  curEnd = nextEnd;
  bi--; // check same bar again for another consecutive tie
 }
 return curEnd;
}

function reconcileRemovedTie(p, barIdx, x, tieLen = 0){
 const prev = findPrevSoundingBeat(p, barIdx, x);
 if(!prev) return;
 const tieStartAbs = barStartTick(p, barIdx) + x;
 const chainEndAbs = tieLen > 0 ? tieChainEndAbs(p, barIdx, x, tieLen) : 0;
 const stillTied = hasTieBetween(p, prev, barIdx, x);
 const hasTrackedTie = Object.values(prev.col.fx || {}).some(f => f?.tieOrigLen != null);
 for(let j = 0; j < 6; j++){
  const fxj = prev.col.fx?.[j];
  if(!fxj) continue;
  if(fxj.tieOrigLen != null){
   if(!stillTied){
    if(fxj.tieOrigLen === 0) delete fxj.len;
    else fxj.len = fxj.tieOrigLen;
    delete fxj.tieOrigLen;
   }else{
    const baseTarget = Math.max(1, tieStartAbs - prev.absTick);
    const target = fxj.tieOrigLen > 0 ? Math.max(fxj.tieOrigLen, baseTarget) : baseTarget;
    if(fxj.len > target) fxj.len = target;
   }
  }else if(!hasTrackedTie && fxj.len > 0 && prev.absTick + fxj.len > tieStartAbs){
   // Legacy/imported tie without tieOrigLen tracking: only trim strings whose sustain
   // ended within this tie chain (do not truncate independent longer voices).
   if(!chainEndAbs || prev.absTick + fxj.len <= chainEndAbs + 1){
    fxj.len = Math.max(1, tieStartAbs - prev.absTick);
   }
  }
 }
}

function resolveSlotForTechnique(b, x, desired){
 const explicit = (typeof beatAt === 'function' ? beatAt(b, x) : b.rhythm?.find(r => r.x === x)) || null;
 const events = typeof rhythmEvents === 'function' ? rhythmEvents(b) : [];
 const priorEvent = events.find(r => r.x === x) || explicit;
 const isReplaceable = !priorEvent || !!explicit?.rest || !!explicit?.tie;
 const beatLen = priorEvent?.len
  || (typeof fitNewBeatLen === 'function' ? fitNewBeatLen(b, x, desired) : desired);
 const legacySecondaryCover = (priorEvent?.secondary && !(b.rhythm?.some(r => r.x < x && r.x + r.len > x)))
  ? (events.find(r => !r.secondary && r.x < x && r.x + r.len > x) || null)
  : null;
 return { explicit, priorEvent, isReplaceable, beatLen, legacySecondaryCover };
}

function clearOrphanWrittenBeat(b, x){
 const r = (typeof beatAt === 'function' ? beatAt(b, x) : b.rhythm?.find(e => e.x === x)) || null;
 if(!r || r.rest || r.tie) return;
 if(!colHasPitch(b.cols?.[x]) && !b.hits?.some(h => h[0] === x) && !b.sfx?.some(se => se[0] === x)){
  setWrittenBeat(b, x, 0);
 }
}

function removeAutoDeadStrings(b, x, col){
 if(!col) return false;
 const hasMarked = Object.values(col.fx || {}).some(f => f?.autoDead);
 if(hasMarked){
  let removed = false;
  for(let j = 0; j < 6; j++){
   if(col.fx?.[j]?.autoDead){
    if(col.fx[j].dead){
     delete col.fx[j];
     col.f[j] = null;
     removed = true;
    }else{
     delete col.fx[j].autoDead;
    }
   }
  }
  delete col.autoDeadStroke;
  if(!colHasPitch(col)){
   delete b.cols[x];
   clearOrphanWrittenBeat(b, x);
  }
  return removed;
 }
 if(col.autoDeadStroke && colIsDeadStroke(col)){
  delete b.cols[x];
  clearOrphanWrittenBeat(b, x);
  return true;
 }
 return false;
}

function barStartTick(p, barIdx){
 let acc = 0;
 const bars = p?.bars || [];
 for(let i = 0; i < barIdx && i < bars.length; i++){
  acc += bars[i]?.len || 3840;
 }
 return acc;
}

function findPrevSoundingBeat(p, barIdx, x){
 const bars = p?.bars || [];
 for(let bi = barIdx; bi >= 0; bi--){
  const b = bars[bi];
  if(!b) continue;
  const limit = bi === barIdx ? x : b.len;
  const secTicks = typeof rhythmEvents === 'function'
   ? new Set(rhythmEvents(b).filter(r => r.secondary).map(r => r.x))
   : null;
  const ticks = new Set();
  for(const k of Object.keys(b.cols || {})){
   const tx = Number(k);
   if(tx < limit && colHasPitch(b.cols[tx]) && !secTicks?.has(tx)) ticks.add(tx);
  }
  for(const r of b.rhythm || []){
   if(r.x < limit && (r.rest || r.tie)) ticks.add(r.x);
  }
  const sorted = [...ticks].sort((a, z) => z - a);
  if(!sorted.length){
   // An earlier completely empty bar acts as a whole-bar rest and stops a tie chain
   if(bi < barIdx) return null;
   continue;
  }
  for(const tx of sorted){
   const col = b.cols?.[tx];
   if(col && colHasPitch(col)){
    return { barIdx: bi, x: tx, bar: b, col, absTick: barStartTick(p, bi) + tx };
   }
   const rb = getBeatAt(b, tx);
   if(rb?.rest) return null;
  }
 }
 return null;
}

function getActiveTrack(p){
 if(!p) return null;
 if(typeof activeTrackOf === 'function') return activeTrackOf(p);
 if(Array.isArray(p.tracks) && p.tracks.length){
  return p.tracks[uClamp(p.activeTrack || 0, 0, p.tracks.length - 1)] || p;
 }
 return p;
}

function syncProjectTracks(p){
 if(!p) return;
 if(typeof syncActiveTrack === 'function'){ syncActiveTrack(p); return; }
 if(Array.isArray(p.tracks) && p.tracks.length){
  const tr = p.tracks[uClamp(p.activeTrack || 0, 0, p.tracks.length - 1)];
  if(tr){
   tr.bars = p.bars;
   tr.tuning = [...p.tuning];
   tr.capo = p.capo;
   if(Array.isArray(p.capos) && p.capos.length === 6) tr.capos = [...p.capos];
   else delete tr.capos;
   tr.withBody = p.withBody;
   tr.pmBass = p.pmBass;
   tr.hitVolume = p.hitVolume;
  }
  for(const other of p.tracks){
   if(other === tr) continue;
   while(other.bars.length < p.bars.length){
    const ref = p.bars[other.bars.length];
    other.bars.push(makeBar(ref.n, ref.d));
   }
   if(other.bars.length > p.bars.length) other.bars.length = p.bars.length;
   for(let i = 0; i < p.bars.length; i++){
    const src = p.bars[i], dst = other.bars[i];
    dst.n = src.n; dst.d = src.d; dst.len = src.len;
    dst.tempo = uClone(src.tempo || []);
    if(src.section != null) dst.section = src.section; else delete dst.section;
    if(src.repeatStart != null) dst.repeatStart = src.repeatStart; else delete dst.repeatStart;
    if(src.repeatEnd != null) dst.repeatEnd = src.repeatEnd; else delete dst.repeatEnd;
    if(src.ending != null) dst.ending = src.ending; else delete dst.ending;
    trimBarToLen(dst, dst.len);
   }
  }
 }
}

function clearBarContentLocal(b){
 if(typeof clearTrackBarContent === 'function') return clearTrackBarContent(b);
 if(!b || typeof b !== 'object') return b;
 b.cols = {};
 b.name = '';
 delete b.hits;
 delete b.sfx;
 delete b.rhythm;
 delete b.stops;
 delete b.annotations;
 delete b.capoChanges;
 return b;
}

function replaceBarContentLocal(dst, src){
 if(typeof replaceTrackBarContent === 'function') return replaceTrackBarContent(dst, src);
 if(!dst || typeof dst !== 'object') return dst;
 clearBarContentLocal(dst);
 if(!src || typeof src !== 'object') return dst;
 const c = uClone(src);
 dst.cols = c.cols && typeof c.cols === 'object' ? c.cols : {};
 dst.name = typeof c.name === 'string' ? c.name : '';
 if(Array.isArray(c.hits) && c.hits.length) dst.hits = c.hits;
 if(Array.isArray(c.sfx) && c.sfx.length) dst.sfx = c.sfx;
 if(Array.isArray(c.rhythm) && c.rhythm.length) dst.rhythm = c.rhythm;
 if(Array.isArray(c.stops)) dst.stops = c.stops;
 if(c.annotations && typeof c.annotations === 'object' && Object.keys(c.annotations).length) dst.annotations = c.annotations;
 if(Array.isArray(c.capoChanges) && c.capoChanges.length) dst.capoChanges = c.capoChanges;
 if(dst.len > 0) trimBarToLen(dst, dst.len);
 return dst;
}

function unlinkWholeBar(p, bi){
 const b = p?.bars?.[bi];
 if(!b?.cols) return;
 for(const k of Object.keys(b.cols)){
  const x = +k;
  const c = b.cols[x];
  if(!c?.f) continue;
  for(let s = 0; s < 6; s++){
   if(c.f[s] != null) doUnlinkAt(p, bi, x, s);
  }
 }
}

function growMasterBarEnd(p, refBar){
 if(typeof ensureBarCount === 'function'){
  ensureBarCount(p, p.bars.length + 1, refBar);
  return;
 }
 const ref = refBar || p.bars.at(-1) || makeBar();
 if(Array.isArray(p.tracks) && p.tracks.length){
  const activeIdx = uClamp(p.activeTrack || 0, 0, p.tracks.length - 1);
  for(const tr of p.tracks){
   tr.bars.push(makeBar(ref.n || 4, ref.d || 4));
  }
  p.bars = p.tracks[activeIdx].bars;
 }else{
  p.bars.push(makeBar(ref.n || 4, ref.d || 4));
 }
}

function spliceMasterBarsLocal(p, at, deleteCount = 0, insertBars = []){
 if(typeof spliceMasterBars === 'function'){
  return spliceMasterBars(p, at, deleteCount, insertBars);
 }
 const pos = uClamp(Math.round(at), 0, p.bars.length);
 const del = uClamp(Math.round(deleteCount || 0), 0, p.bars.length - pos);
 const ins = Array.isArray(insertBars) ? insertBars : [];
 for(const b of ins) if(b && typeof b === 'object') delete b.id;
 if(Array.isArray(p.tracks) && p.tracks.length){
  const activeIdx = uClamp(p.activeTrack || 0, 0, p.tracks.length - 1);
  for(let ti = 0; ti < p.tracks.length; ti++){
   const tr = p.tracks[ti];
   const toIns = ti === activeIdx ? ins : ins.map(sb => {
    const nb = makeBar(sb?.n || 4, sb?.d || 4);
    nb.tempo = uClone(sb?.tempo || []);
    if(sb?.section != null && sb.section !== '') nb.section = sb.section;
    if(sb?.repeatStart) nb.repeatStart = true;
    if(sb?.repeatEnd != null) nb.repeatEnd = sb.repeatEnd;
    if(sb?.ending != null && sb.ending !== '') nb.ending = sb.ending;
    return nb;
   });
   tr.bars.splice(pos, del, ...toIns);
   if(!tr.bars.length) tr.bars.push(makeBar());
  }
  p.bars = p.tracks[activeIdx].bars;
 }else{
  p.bars.splice(pos, del, ...ins);
  if(!p.bars.length) p.bars.push(makeBar());
 }
 return true;
}

function barStartTick(p, barIdx){
 let t = 0;
 for(let i = 0; i < barIdx && i < p.bars.length; i++) t += p.bars[i].len;
 return t;
}

function getBarColumns(p, i, curPos, step){
 const b = p.bars[i];
 if(!b) return [0];
 const set = new Set(Object.keys(b.cols || {}).map(Number));
 for(const r of b.rhythm || []) if(r.x < b.len) set.add(r.x);
 for(const hit of b.hits || []) if(hit[0] < b.len) set.add(hit[0]);
 for(const se of b.sfx || []) if(se[0] < b.len) set.add(se[0]);
 const st = Math.max(60, step || 480);
 for(let x = 0; x < b.len; x += st) set.add(x);
 if(curPos && i === curPos.i) set.add(curPos.x);
 return [...set].filter(x => Number.isFinite(x) && x >= 0 && x < b.len).sort((a, z) => a - z);
}

function getNoteAt(p, i, x, s){
 const b = p.bars[i];
 const c = b?.cols?.[x];
 if(!c || c.f[s] == null) return null;
 return { i, x: +x, s, c, f: c.f[s], fx: c.fx?.[s] || {}, t: barStartTick(p, i) + (+x) };
}

function getNearby(p, n, dir){
 if(!n) return null;
 for(let i = n.i; i >= 0 && i < p.bars.length; i += dir){
  const ticks = Object.keys(p.bars[i].cols || {}).map(Number).sort((a, z) => a - z);
  if(dir < 0) ticks.reverse();
  for(const x of ticks){
   if(i === n.i && dir * (x - n.x) <= 0) continue;
   const q = getNoteAt(p, i, x, n.s);
   if(q) return q;
  }
 }
 return null;
}

function getLinkKind(n, r){
 if(!n || n.fx.dead) return '';
 if(n.fx.exit) return n.fx.slide < 0 ? 'outDown' : 'outUp';
 if(n.fx.slide) return n.fx.slideLegato ? 'slide' : 'shift';
 if(r && !r.fx.dead && ['hammer', 'pull'].includes(r.fx.link)) return r.fx.link;
 return '';
}

function doDropLink(n, r){
 if(!n) return;
 if(n.fx.slide){
  if(!n.fx.exit && r && r.c.fx?.[r.s]) delete r.c.fx[r.s].glideIn;
  if(n.fx.exit && n.fx.hold === 'lift') delete n.fx.hold;
  for(const k of ['slide', 'slideLegato', 'motion', 'travelMs', 'exit']) delete n.fx[k];
  const old = n.fx.beforeSlide;
  if(old){
   for(const k of ['len', 'short', 'hold', 'writtenRing']){
    if(old[k] == null) delete n.fx[k]; else n.fx[k] = old[k];
   }
   delete n.fx.beforeSlide;
  }
 }
 if(r && ['hammer', 'pull'].includes(r.fx.link)){
  if(r.c.fx?.[r.s]){
   delete r.c.fx[r.s].link;
   delete r.c.fx[r.s].legato;
  }
 }
}

function doUnlinkAt(p, i, x, s){
 const n = getNoteAt(p, i, x, s);
 if(!n) return;
 const left = getNearby(p, n, -1);
 if(left && !left.fx.exit) doDropLink(left, n);
 doDropLink(n, getNearby(p, n, 1));
}

function doClearRoll(b, x, c){
 if(!c?.roll) return;
 delete c.roll;
 if(c.rollAutoDown){ c.mode = 'pick'; delete c.rollAutoDown; }
 if(b?.annotations?.[x]){
  b.annotations[x] = b.annotations[x].replace(/小轮扫[2345]/g, '').trim();
  if(!b.annotations[x]) delete b.annotations[x];
 }
}

function doRemoveBeatContents(p, i, x){
 const b = p.bars[i];
 if(!b) return;
 for(let s = 0; s < 6; s++) doUnlinkAt(p, i, x, s);
 delete b.cols[x];
 if(b.annotations) delete b.annotations[x];
 if(b.hits) b.hits = b.hits.filter(h => h[0] !== x);
 if(b.sfx){
  b.sfx = b.sfx.filter(se => se[0] !== x);
  if(!b.sfx.length) delete b.sfx;
 }
 setWrittenBeat(b, x, 0, false);
 if(x === 0) b.name = '';
}

function clipBeat(r, available){
 if(r.len <= available) return r;
 return { ...r, ...writtenBeat(r.x, available, r.rest, r.tie) };
}

function trimBarToLen(b, newLen){
 for(const k of Object.keys(b.cols || {})){
  if(+k >= newLen) delete b.cols[k];
 }
 if(b.annotations){
  for(const k of Object.keys(b.annotations)) if(+k >= newLen) delete b.annotations[k];
 }
 if(b.hits) b.hits = b.hits.filter(h => h[0] < newLen);
 if(b.sfx){
  b.sfx = b.sfx.filter(se => se[0] < newLen);
  if(!b.sfx.length) delete b.sfx;
 }
 if(b.stops) b.stops = b.stops.filter(t => t < newLen);
 if(b.tempo) b.tempo = b.tempo.filter(([t]) => t < newLen);
 if(b.capoChanges){
  b.capoChanges = b.capoChanges.filter(([t]) => t < newLen);
  if(!b.capoChanges.length) delete b.capoChanges;
 }
 if(b.tuningChanges){
  b.tuningChanges = b.tuningChanges.filter(([t]) => t < newLen);
  if(!b.tuningChanges.length) delete b.tuningChanges;
 }
 if(b.rhythm){
  b.rhythm = b.rhythm.filter(r => r.x < newLen).map(r => clipBeat(r, newLen - r.x));
 }
}

function nearestDynamic(v){
 const vel = Number.isFinite(v) ? v : 76;
 let best = DYNAMICS[0], bestDist = Infinity;
 for(const d of DYNAMICS){
  const dist = Math.abs(d.v - vel);
  if(dist < bestDist){ bestDist = dist; best = d; }
 }
 return best;
}

// ---- Module State ----
let _defaultHost = null;
let _selection = null;
let _clipboard = null;
let _paletteEl = null;
let _paletteCollapsed = false;
let _paletteButtons = new Map();
let _digits = '';
let _digitAt = 0;
let _digitCell = '';
let _lastStep = 480;
let _styleInjected = false;

// ---- Host Adapter ----
function normalizeHost(raw){
 const h = raw || _defaultHost || {};
 const dom = typeof document !== 'undefined' ? document : null;
 const byId = id => dom ? dom.getElementById(id) : null;

 const adapter = {
  _raw: h,
  getProject(){
   if(h.getProject) return h.getProject();
   if(typeof project !== 'undefined') return project;
   return global.project || null;
  },
  getPos(){
   if(h.getPos) return h.getPos();
   if(typeof pos !== 'undefined') return pos;
   return global.pos || { i: 0, x: 0, s: 0 };
  },
  getStep(){
   if(h.getStep) return h.getStep();
   if(typeof step !== 'undefined') return step;
   if(global.step != null) return global.step;
   const el = byId('step');
   return el ? (+el.value || _lastStep) : _lastStep;
  },
  setStep(val){
   const v = uClamp(Math.round(val || 480), 60, 3840);
   _lastStep = v;
   if(h.setStep){ h.setStep(v); return; }
   const el = byId('step');
   if(el){
    let opt = [...el.options].find(o => +o.value === v);
    if(!opt){
     const names = { 3840: '全音符', 1920: '二分音符', 960: '四分音符', 480: '八分音符', 240: '十六分音符', 120: '三十二分音符', 640: '四分三连音', 320: '八分三连音', 160: '十六分三连音' };
     opt = new Option(names[v] || (v + ' tick'), String(v));
     el.add(opt);
    }
    el.value = String(v);
    el.dispatchEvent(new Event('change'));
   }
  },
  getSelection(){
   if(h.getSelection) return h.getSelection();
   return _selection;
  },
  setSelection(sel){
   _selection = sel ? uClone(sel) : null;
   if(h.setSelection){ h.setSelection(_selection); }
   else if(typeof ScoreCanvas !== 'undefined' && ScoreCanvas?.updateCursor){
    ScoreCanvas.updateCursor(adapter.getPos(), normSelection(_selection));
   }
  },
  getRegion(){
   if(h.getRegion) return h.getRegion();
   if(typeof region !== 'undefined') return region;
   return global.region || null;
  },
  setRegion(r){
   if(h.setRegion){ h.setRegion(r); return; }
   if(typeof setRegion === 'function') setRegion(r);
  },
  getTiming(){
   if(h.getTiming) return h.getTiming();
   if(typeof tm !== 'undefined') return tm;
   const p = adapter.getProject();
   if(typeof timing === 'function' && p) return timing(p);
   return null;
  },
  change(fn, editBeat = true){
   if(h.change){
    h.change(fn, editBeat);
    syncPalette(adapter);
    return;
   }
   if(typeof change === 'function'){
    change(fn, editBeat);
    syncPalette(adapter);
    return;
   }
   fn();
   adapter.redraw();
   syncPalette(adapter);
  },
  put(fret){
   if(h.put){ h.put(fret); syncPalette(adapter); return; }
   if(typeof put === 'function'){ put(fret); syncPalette(adapter); return; }
   const p = adapter.getProject(), cur = adapter.getPos();
   const b = p?.bars?.[cur.i];
   if(!b) return;
   adapter.change(() => {
    if(fret == null){
     if(b.cols[cur.x]?.f[cur.s] == null) return;
     doUnlinkAt(p, cur.i, cur.x, cur.s);
     b.cols[cur.x].f[cur.s] = null;
     if(b.cols[cur.x].fx) delete b.cols[cur.x].fx[cur.s];
     if(!colHasPitch(b.cols[cur.x])) delete b.cols[cur.x];
    }else{
     const c = b.cols[cur.x] ??= makeColumn('pick', 76);
     if(c.f[cur.s] != null) doUnlinkAt(p, cur.i, cur.x, cur.s);
     c.f[cur.s] = fret;
     if(c.fx) delete c.fx[cur.s];
    }
   });
   if(fret != null) adapter.previewNote(cur.s, fret, b.cols[cur.x]);
  },
  selectCell(i, x, s){
   if(h.selectCell){ h.selectCell(i, x, s); syncPalette(adapter); return; }
   if(typeof selectCell === 'function'){ selectCell(i, x, s); syncPalette(adapter); return; }
   const cur = adapter.getPos();
   cur.i = i; cur.x = x; cur.s = s;
   adapter.redraw();
   syncPalette(adapter);
  },
  move(dx, ds){
   if(h.move){ h.move(dx, ds); syncPalette(adapter); return; }
   if(typeof move === 'function'){ move(dx, ds); syncPalette(adapter); return; }
   const p = adapter.getProject(), cur = adapter.getPos();
   if(!p) return;
   const next = stepColPos(p, cur, adapter.getStep(), dx);
   adapter.selectCell(next.i, next.x, uClamp(cur.s + ds, 0, 5));
  },
  audition(col, includeHit = false){
   if(h.audition){ h.audition(col, includeHit); return; }
   if(typeof audition === 'function') audition(col, includeHit);
  },
  previewNote(s, f, source){
   if(h.previewNote){ h.previewNote(s, f, source); return; }
   if(typeof previewNote === 'function') previewNote(s, f, source);
  },
  notify(msg){
   if(h.notify){ h.notify(msg); return; }
   if(typeof notify === 'function') notify(msg);
  },
  dialog(title, html, ok, action){
   if(h.dialog){ h.dialog(title, html, ok, action); return; }
   if(typeof dialog === 'function') dialog(title, html, ok, action);
  },
  redraw(){
   if(h.redraw){ h.redraw(); return; }
   if(typeof redraw === 'function') redraw();
  },
  togglePlay(){
   if(h.togglePlay){ h.togglePlay(); return; }
   if(typeof toggle === 'function') toggle();
   else byId('play')?.click();
  },
  playSelection(){
   if(h.playSelection){ h.playSelection(); return; }
   const sel = normSelection(adapter.getSelection());
   if(sel && typeof setRegion === 'function' && typeof playRegion === 'function'){
    setRegion({ lo: sel.fromBar, hi: sel.toBar + 1 });
    playRegion();
    return;
   }
   if(typeof playRegion === 'function') playRegion();
  },
  undo(){
   if(h.undo){ h.undo(); syncPalette(adapter); return; }
   byId('undo')?.click();
   syncPalette(adapter);
  },
  redo(){
   if(h.redo){ h.redo(); syncPalette(adapter); return; }
   byId('redo')?.click();
   syncPalette(adapter);
  },
  addBar(){
   if(h.addBar){ h.addBar(); syncPalette(adapter); return; }
   const p = adapter.getProject(), cur = adapter.getPos();
   if(!p) return;
   if(p.bars.length >= 5000) return adapter.notify('最多可编辑 5000 小节。');
   if(typeof insertMasterBar === 'function'){
    adapter.change(() => {
     insertMasterBar(p, cur.i + 1, false);
     cur.i++; cur.x = 0;
    }, false);
    return;
   }
   if(typeof add === 'function'){ add(false); syncPalette(adapter); return; }
   adapter.change(() => {
    const b = p.bars[cur.i];
    spliceMasterBarsLocal(p, cur.i + 1, 0, [makeBar(b?.n || 4, b?.d || 4)]);
    cur.i++; cur.x = 0;
    syncProjectTracks(p);
   }, false);
  },
  copyBar(){
   if(h.copyBar){ h.copyBar(); syncPalette(adapter); return; }
   const p = adapter.getProject(), cur = adapter.getPos();
   if(!p) return;
   if(p.bars.length >= 5000) return adapter.notify('最多可编辑 5000 小节。');
   if(typeof insertMasterBar === 'function'){
    adapter.change(() => {
     insertMasterBar(p, cur.i + 1, true);
     cur.i++; cur.x = 0;
    }, false);
    return;
   }
   if(typeof add === 'function'){ add(true); syncPalette(adapter); return; }
   adapter.change(() => {
    if(Array.isArray(p.tracks) && p.tracks.length){
     const activeIdx = uClamp(p.activeTrack || 0, 0, p.tracks.length - 1);
     for(const tr of p.tracks){
      const src = tr.bars[cur.i];
      tr.bars.splice(cur.i + 1, 0, src ? uClone(src) : makeBar());
     }
     p.bars = p.tracks[activeIdx].bars;
    }else{
     const b = p.bars[cur.i];
     p.bars.splice(cur.i + 1, 0, uClone(b));
    }
    cur.i++; cur.x = 0;
    syncProjectTracks(p);
   }, false);
  },
  deleteBar(){
   if(h.deleteBar){ h.deleteBar(); syncPalette(adapter); return; }
   const p = adapter.getProject(), cur = adapter.getPos();
   if(!p) return;
   if(typeof deleteMasterBar === 'function'){
    adapter.change(() => {
     deleteMasterBar(p, cur.i);
     cur.i = Math.min(cur.i, p.bars.length - 1);
     cur.x = 0;
    }, false);
    return;
   }
   adapter.change(() => {
    spliceMasterBarsLocal(p, cur.i, 1, []);
    cur.i = Math.min(cur.i, p.bars.length - 1);
    cur.x = 0;
    syncProjectTracks(p);
   }, false);
  },
  toggleRest(){
   if(h.toggleRest){ h.toggleRest(); syncPalette(adapter); return; }
   if(typeof toggleRest === 'function'){ toggleRest(); syncPalette(adapter); return; }
   const p = adapter.getProject(), cur = adapter.getPos(), st = adapter.getStep();
   const b = p?.bars?.[cur.i];
   if(!b) return;
   const r = getBeatAt(b, cur.x);
   const removing = !!(r?.rest && !colHasPitch(b.cols[cur.x]));
   adapter.change(() => {
    const restLen = r?.len || (typeof fitNewBeatLen === 'function' ? fitNewBeatLen(b, cur.x, st) : st);
    if(r?.tie) reconcileRemovedTie(p, cur.i, cur.x, r.len);
    doRemoveBeatContents(p, cur.i, cur.x);
    if(!removing) setWrittenBeat(b, cur.x, restLen, true);
   }, false);
  },
  spliceColumn(remove){
   if(h.spliceColumn){ h.spliceColumn(remove); syncPalette(adapter); return; }
   if(typeof spliceColumn === 'function'){ spliceColumn(remove); syncPalette(adapter); return; }
   adapter.notify(remove ? '无法删除当前列' : '无法插入列');
  },
  applyTechnique(id, opts){
   if(h.applyTechnique){
    const res = h.applyTechnique(id, opts);
    if(res !== false){ syncPalette(adapter); return res; }
   }
   return applyTechniqueInternal(adapter, id, opts);
  },
  openHitDialog(){
   if(h.openHitDialog){ h.openHitDialog(); return; }
   if(typeof strikeDialog === 'function'){ strikeDialog(); return; }
   byId('configureHit')?.click();
  },
  getView(){
   if(typeof h.getView === 'function') return h.getView();
   if(global.ScoreCanvas?.getView) return global.ScoreCanvas.getView();
   return { absoluteFrets: false };
  },
  setView(patch){
   if(typeof h.setView === 'function'){ h.setView(patch); return; }
   if(global.ScoreCanvas?.setView){
    global.ScoreCanvas.setView(patch);
    if(typeof paintNeck === 'function') paintNeck();
    adapter.redraw();
   }
  },
 };
 return adapter;
}

function stepColPos(p, cur, step, dx){
 let i = cur.i, x = cur.x;
 const cols = getBarColumns(p, i, cur, step);
 let idx = cols.indexOf(x);
 if(idx < 0){
  idx = cols.findIndex(v => v >= x);
  if(idx < 0) idx = cols.length - 1;
 }
 idx += dx;
 if(idx < 0 && i > 0){
  i--;
  x = getBarColumns(p, i, null, step).at(-1) ?? 0;
 }else if(idx >= cols.length && i + 1 < p.bars.length){
  i++;
  x = 0;
 }else{
  x = cols[uClamp(idx, 0, cols.length - 1)] ?? x;
 }
 return { i, x };
}

// ============================================================================
// 1. Scoped Styles (Low-specificity fallbacks compatible with themes.css)
// ============================================================================
function ensureStyles(){
 if(_styleInjected || typeof document === 'undefined') return;
 if(document.getElementById('gtp-editor-style')){ _styleInjected = true; return; }
 _styleInjected = true;
 const st = document.createElement('style');
 st.id = 'gtp-editor-style';
 st.textContent = `
:where(.gtp-palette){display:flex;flex-direction:column;height:100%;min-height:0;background:var(--ui-panel,var(--paper,#1c2024));color:var(--ui-ink,var(--ink,#eef1f4));border-right:1px solid var(--ui-border,var(--line,#323840));font-size:12px;user-select:none}
:where(.gtp-pal-head){display:flex;align-items:center;justify-content:space-between;padding:7px 9px;border-bottom:1px solid var(--ui-border,var(--line,#323840));gap:6px;flex:none}
:where(.gtp-pal-title){font-weight:600;font-size:12px;letter-spacing:.3px;color:var(--ui-ink,var(--ink,#eef1f4));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
:where(.gtp-pal-head-actions){display:inline-flex;align-items:center;gap:4px;flex:none}
:where(.gtp-pal-mode){height:22px;padding:0 6px;border-radius:4px;border:1px solid var(--ui-border,var(--line,#323840));background:var(--ui-elev,#252a30);color:var(--ui-dim,var(--dim,#98a3ad));display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:none;font-size:10.5px;font-weight:600;line-height:1}
:where(.gtp-pal-mode:hover){color:var(--ui-accent,var(--gold,#ffbe6d));border-color:var(--ui-accent,var(--gold,#ffbe6d))}
:where(.gtp-pal-mode[aria-pressed="true"]){background:var(--ui-accent-soft,rgba(245,166,66,.14));border-color:var(--ui-accent-border,rgba(245,166,66,.38));color:var(--ui-accent,var(--gold,#ffbe6d))}
:where(.gtp-pal-toggle){width:24px;height:24px;padding:0;border-radius:5px;border:1px solid var(--ui-border,var(--line,#323840));background:var(--ui-elev,#252a30);color:var(--ui-dim,var(--dim,#98a3ad));display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:none;font-size:12px}
:where(.gtp-pal-toggle:hover){color:var(--ui-accent,var(--gold,#ffbe6d));border-color:var(--ui-accent,var(--gold,#ffbe6d))}
:where(.gtp-pal-body){flex:1;overflow-y:auto;overflow-x:hidden;padding:6px 7px 14px;scrollbar-width:thin}
:where(.gtp-pal-group){margin-bottom:8px}
:where(.gtp-pal-group:last-child){margin-bottom:0}
:where(.gtp-pal-ghead){font-size:10px;font-weight:600;color:var(--ui-dim,var(--dim,#98a3ad));padding:3px 2px 4px;letter-spacing:.5px;display:flex;align-items:center;justify-content:space-between}
button.gtp-pal-ghead{width:100%;height:auto;min-height:22px;padding:3px 4px;margin:0;border:0;border-radius:4px;background:transparent;color:var(--ui-text-muted,var(--ui-dim,var(--dim,#98a3ad)));font-size:11px;font-weight:600;letter-spacing:.04em;display:flex;align-items:center;justify-content:space-between;gap:4px;text-align:left;cursor:pointer;transition:background-color .12s ease,color .12s ease}
button.gtp-pal-ghead:hover{background:var(--ui-hover,rgba(255,255,255,.065));color:var(--ui-text,var(--ui-ink,var(--ink,#eef1f4)))}
.gtp-palette button.gtp-pal-ghead:active{transform:none}
.gtp-pal-ghead .gtp-pal-gtitle{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gtp-pal-ghead .gtp-pal-chev{font-size:10px;line-height:1;opacity:.7;flex:none;transition:opacity .12s ease,color .12s ease}
button.gtp-pal-ghead:hover .gtp-pal-chev{opacity:1;color:var(--ui-accent,var(--gold,#ffbe6d))}
.gtp-pal-group.folded{gap:0}
.gtp-pal-group.folded button.gtp-pal-ghead{color:var(--ui-text-secondary,var(--ui-dim,var(--dim,#98a3ad)));opacity:.88}
.gtp-pal-group.folded button.gtp-pal-ghead:hover{opacity:1;color:var(--ui-text,var(--ui-ink,var(--ink,#eef1f4)))}
.gtp-pal-group.folded .gtp-pal-grid{display:none}
.gtp-palette.collapsed button.gtp-pal-ghead{display:none}
.gtp-palette.collapsed .gtp-pal-group.folded .gtp-pal-grid{display:grid}
:where(.gtp-pal-grid){display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;padding:2px;border-radius:7px;background:var(--ui-input,#101317);border:1px solid var(--ui-border,var(--line,#2b313a));box-shadow:inset 0 1px 2px rgba(0,0,0,.38)}
:where(.gtp-pal-grid.cols-3){grid-template-columns:repeat(3,minmax(0,1fr))}
:where(.gtp-pal-grid.cols-4){grid-template-columns:repeat(4,minmax(0,1fr))}
:where(.gtp-pal-subhead){grid-column:1/-1;display:flex;align-items:center;padding:5px 5px 2px;margin-top:2px;font-size:9.5px;font-weight:600;letter-spacing:.04em;line-height:1.25;color:var(--ui-text-muted,var(--ui-dim,#8d97a3));text-transform:uppercase;pointer-events:none;user-select:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
:where(.gtp-pal-subhead:first-child){margin-top:0;padding-top:3px}
:where(.gtp-pal-subhead:not(:first-child)){margin-top:4px;padding-top:6px;border-top:1px solid var(--ui-border,rgba(255,255,255,.07))}
:where(.gtp-palette.lang-en .gtp-pal-subhead){font-size:9px;letter-spacing:.03em}
:where(.gtp-palette.icon-only .gtp-pal-subhead,:where(.gtp-palette.collapsed) .gtp-pal-subhead){display:none}
@media (max-width:900px){:where(.gtp-pal-subhead){display:none}}
:where(.gtp-pal-btn){display:flex;align-items:center;justify-content:center;height:28px;padding:0;border-radius:5px;border:1px solid transparent;background:transparent;color:var(--ui-ink,var(--ink,#eef1f4));font-size:11px;line-height:1;cursor:pointer;min-width:0;transition:background .12s,border-color .12s,color .12s,box-shadow .12s;position:relative;overflow:hidden}
:where(.gtp-pal-btn:hover){background:var(--ui-hover,rgba(255,255,255,.07));color:var(--ui-accent,var(--gold,#ffbe6d))}
:where(.gtp-pal-btn.on){background:var(--ui-accent-soft,rgba(245,166,66,.16));border-color:var(--ui-accent-border,rgba(245,166,66,.44));color:var(--ui-accent,var(--gold,#ffbe6d));box-shadow:0 1px 2px rgba(0,0,0,.18)}
:where(.gtp-pal-btn.dimmed){opacity:.40}
:where(.gtp-pal-btn.has-lbl){flex-direction:column;height:40px;padding:3px 1px 2px;gap:2px}
:where(.gtp-pal-ico){display:block;width:18px;height:18px;flex:none;pointer-events:none}
:where(.gtp-pal-btn.has-lbl .gtp-pal-ico){width:16px;height:16px}
:where(.gtp-pal-btn.has-variants)::after{content:'';position:absolute;right:2px;bottom:2px;width:0;height:0;border-left:5px solid transparent;border-bottom:5px solid currentColor;opacity:.58;pointer-events:none;transition:opacity .12s}
:where(.gtp-pal-btn.has-variants:hover,:where(.gtp-pal-btn.has-variants).on)::after{opacity:.95}
:where(.gtp-var-badge){position:absolute;top:1px;right:2px;padding:0 3px;border-radius:3px;background:var(--ui-accent,var(--gold,#f5a642));color:#1a1308;font:800 8px/1.25 var(--mono,Consolas,monospace);pointer-events:none;max-width:26px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.3)}
:where(.gtp-var-menu){position:fixed;z-index:9600;min-width:178px;max-width:min(324px,calc(100vw - 16px));max-height:min(340px,calc(100vh - 20px));overflow-y:auto;padding:6px;border-radius:10px;border:1px solid var(--ui-border-strong,var(--ui-border,#3a414b));background:var(--ui-elev,#22272e);color:var(--ui-text,var(--ui-ink,#eef1f4));box-shadow:0 12px 32px rgba(0,0,0,.44);display:flex;flex-direction:column;gap:4px;user-select:none}
:where(.gtp-var-head){display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 4px 4px;border-bottom:1px solid var(--ui-border,#323840);font-size:11px;font-weight:700;color:var(--ui-text-secondary,#9ba5b0)}
:where(.gtp-var-head small){font-weight:500;opacity:.75;font-size:10px}
:where(.gtp-var-list){display:flex;flex-direction:column;gap:3px}
:where(.gtp-var-opt){display:flex;align-items:center;gap:8px;width:100%;min-height:34px;padding:4px 9px;border-radius:7px;border:1px solid transparent;background:transparent;color:inherit;font:500 12.5px/1.2 inherit;text-align:left;cursor:pointer;transition:background .1s,border-color .1s,color .1s}
.gtp-var-menu .gtp-var-opt{justify-content:flex-start}
:where(.gtp-var-opt:disabled){opacity:.38;cursor:not-allowed}
:where(.gtp-var-opt:hover){background:var(--ui-hover,rgba(255,255,255,.08));color:var(--ui-accent,var(--gold,#ffbe6d))}
:where(.gtp-var-opt.on){background:var(--ui-accent-soft,rgba(245,166,66,.16));border-color:var(--ui-accent-border,rgba(245,166,66,.46));color:var(--ui-accent,var(--gold,#ffbe6d));font-weight:700}
:where(.gtp-var-opt .sym){display:inline-flex;align-items:center;justify-content:center;flex:none;min-width:28px;font:700 12px var(--mono,Consolas,monospace);opacity:.92}
:where(.gtp-var-opt > span:not(.sym):not(.gtp-var-sub)){flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
:where(.gtp-var-opt .gtp-var-sub){margin-left:auto;flex:none;padding:1px 5px;border-radius:4px;font:700 10px/1.3 var(--mono,Consolas,monospace);background:var(--ui-accent-soft,rgba(245,166,66,.2));color:var(--ui-accent,var(--gold,#ffbe6d))}
:where(.gtp-var-opt.off-opt){margin-top:2px;border-top:1px solid var(--ui-border,#323840);border-radius:0 0 6px 6px;color:var(--ui-text-secondary,#9ba5b0)}
:where(.gtp-var-opt.off-opt:hover){color:var(--ui-danger,#f87171);background:rgba(248,113,113,.1)}
[data-ui-theme="light"] :where(.gtp-var-menu){background:#fff;color:#1b2026;border-color:#cbd3df;box-shadow:0 12px 30px rgba(15,23,42,.18)}
[data-ui-theme="light"] :where(.gtp-var-opt:hover){background:rgba(15,23,42,.06);color:#9e4c00}
[data-ui-theme="light"] :where(.gtp-var-opt .gtp-var-sub){background:rgba(158,76,0,.14);color:#9e4c00}
[data-ui-theme="light"] :where(.gtp-var-badge){background:#b85a00;color:#fff}
:where(.gtpTouchPad .tpKey.has-variants){position:relative}
:where(.gtpTouchPad .tpKey.has-variants)::after{content:'';position:absolute;right:2px;bottom:2px;width:0;height:0;border-left:4px solid transparent;border-bottom:4px solid currentColor;opacity:.45;pointer-events:none}
:where(.gtp-pal-btn .lbl){display:block;max-width:100%;font-size:10px;line-height:1.08;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:clip;opacity:.92;pointer-events:none}
:where(.gtp-pal-grid.cols-4 .gtp-pal-btn.has-lbl){padding:3px 0 2px}
:where(.gtp-pal-grid.cols-4 .gtp-pal-btn .lbl){font-size:9px;letter-spacing:-.02em}
:where(.gtp-palette.lang-en .gtp-pal-btn .lbl){font-size:9.5px;letter-spacing:-.01em}
:where(.gtp-palette.lang-en .gtp-pal-grid.cols-4 .gtp-pal-btn .lbl){font-size:9px;letter-spacing:-.02em}
:where(.gtp-palette.icon-only .gtp-pal-btn .lbl){display:none}
:where(.gtp-palette.icon-only .gtp-pal-btn.has-lbl){height:28px;padding:0;gap:0}
:where(.gtp-palette.icon-only .gtp-pal-btn.has-lbl .gtp-pal-ico){width:18px;height:18px}
:where(.gtp-pal-btn.dyn .gtp-pal-ico){width:24px;height:14px}
:where(.gtp-pal-btn.dyn){height:26px}
:where(.gtp-palette.collapsed){width:44px!important;min-width:44px!important}
:where(.gtp-palette.collapsed .gtp-pal-title,:where(.gtp-palette.collapsed) .gtp-pal-ghead,:where(.gtp-palette.collapsed) .gtp-pal-mode,:where(.gtp-palette.collapsed) .gtp-pal-btn .lbl){display:none}
:where(.gtp-palette.collapsed .gtp-pal-head){justify-content:center;padding:7px 4px}
:where(.gtp-palette.collapsed .gtp-pal-body){padding:4px 3px}
:where(.gtp-palette.collapsed .gtp-pal-grid,:where(.gtp-palette.collapsed) .gtp-pal-grid.cols-3,:where(.gtp-palette.collapsed) .gtp-pal-grid.cols-4){grid-template-columns:1fr;padding:2px}
:where(.gtp-palette.collapsed .gtp-pal-btn,:where(.gtp-palette.collapsed) .gtp-pal-btn.has-lbl){padding:0;height:26px;gap:0}
:where(.gtp-modal){display:flex;flex-direction:column;gap:12px;margin-top:8px;font-size:13px}
:where(.gtp-modal-sec){display:flex;flex-direction:column;gap:6px}
:where(.gtp-modal-label){font-size:12px;font-weight:600;color:var(--ui-dim,var(--dim,#a1a6ab))}
:where(.gtp-pills){display:flex;flex-wrap:wrap;gap:6px}
:where(.gtp-pill){height:29px;padding:0 10px;border-radius:6px;border:1px solid var(--ui-border,var(--line,#3a4048));background:var(--ui-elev,#262b30);color:var(--ui-ink,var(--ink,#eef1f4));font:600 12px var(--mono,Consolas,monospace);cursor:pointer}
:where(.gtp-pill.on,:where(.gtp-pill):hover){border-color:var(--ui-accent,var(--gold,#ffbe6d));color:var(--ui-accent,var(--gold,#ffbe6d));background:rgba(245,166,66,.15)}
:where(.gtp-row){display:flex;align-items:center;gap:8px;flex-wrap:wrap}
:where(.gtp-input){height:31px;padding:0 9px;border-radius:6px;border:1px solid var(--ui-border,var(--line,#3a4048));background:var(--ui-bg,#14171a);color:var(--ui-ink,var(--ink,#eef1f4));font:inherit}
:where(.gtp-tune-row){display:grid;grid-template-columns:56px 1fr auto auto auto;align-items:center;gap:6px;padding:4px 8px;border-radius:6px;background:var(--ui-elev,#252a30);border:1px solid var(--ui-border,var(--line,#323840))}
:where(.gtp-tune-note){font:700 13px var(--mono,Consolas,monospace);color:var(--ui-accent,var(--gold,#ffbe6d));text-align:center}
:where(.gtp-swatches){display:flex;gap:7px;align-items:center}
:where(.gtp-swatch){width:22px;height:22px;border-radius:50%;border:2px solid transparent;cursor:pointer;padding:0}
:where(.gtp-swatch.on){border-color:#fff;box-shadow:0 0 0 2px var(--ui-accent,var(--gold,#ffbe6d))}
:where(.gtp-chord-grid){display:grid;grid-template-columns:repeat(auto-fill,minmax(98px,1fr));gap:8px;max-height:340px;overflow-y:auto;padding:2px}
:where(.gtp-chord-card){display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:104px;padding:8px 6px 6px;border-radius:6px;border:1px solid var(--ui-border,var(--line,#363c44));background:var(--ui-elev,#24292e);cursor:pointer;transition:border-color .1s ease,background-color .1s ease}
:where(.gtp-chord-card) svg{width:68px;height:68px;flex:none}
:where(.gtp-chord-card:hover,:where(.gtp-chord-card).on){border-color:var(--ui-accent,var(--gold,#ffbe6d));background:var(--ui-accent-soft,rgba(245,166,66,.13))}
:where(.gtp-chord-card strong){font:700 12px var(--mono,Consolas,monospace);color:var(--ui-ink,var(--ink,#eef1f4))}
:where(.gtp-chord-card.on strong){color:var(--ui-accent,var(--gold,#ffbe6d))}
:where(.gtp-bend-svg){width:100%;max-width:396px;height:auto;display:block;border-radius:7px;background:var(--ui-bg,#111418);border:1px solid var(--ui-border,#323840);touch-action:none;user-select:none;cursor:crosshair}
:where(.gtp-bend-pt){cursor:grab;outline:none}
:where(.gtp-bend-pt.dragging){cursor:grabbing}
:where(.gtp-bend-pt .gtp-bend-ring){fill:transparent;stroke:transparent;stroke-width:2;transition:stroke .12s,fill .12s}
:where(.gtp-bend-pt:hover .gtp-bend-ring,:where(.gtp-bend-pt.active) .gtp-bend-ring,:where(.gtp-bend-pt:focus-visible) .gtp-bend-ring){fill:rgba(245,166,66,.22);stroke:var(--ui-accent,#ffbe6d)}
:where(.gtp-bend-head){display:flex;align-items:center;justify-content:space-between;gap:8px}
:where(.gtp-bend-readout){font:600 11px var(--mono,Consolas,monospace);color:var(--ui-accent,#ffbe6d);background:var(--ui-accent-soft,rgba(245,166,66,.12));border:1px solid var(--ui-accent-border,rgba(245,166,66,.35));padding:2px 7px;border-radius:4px;white-space:nowrap}
:where(.gtp-bend-hint){font-size:11px;color:var(--ui-dim,#8e98a3);line-height:1.35}
[data-ui-theme="light"] :where(.gtp-bend-svg){background:#f4f7fb;border-color:#cbd3df}
[data-ui-theme="light"] :where(.gtp-input){background:#fff;color:#1b2026;border-color:#cbd2db}
[data-ui-theme="light"] :where(.gtp-pal-grid){background:#e2e7ef;border-color:#ccd4df;box-shadow:inset 0 1px 2px rgba(15,23,42,.08)}
[data-ui-theme="light"] :where(.gtp-pal-subhead){color:#526071}
[data-ui-theme="light"] :where(.gtp-pal-subhead:not(:first-child)){border-top-color:rgba(15,23,42,.11)}
[data-ui-theme="light"] :where(.gtp-pal-btn){background:transparent;color:#1b2026;border-color:transparent}
[data-ui-theme="light"] :where(.gtp-pal-btn:hover){background:rgba(15,23,42,.07);color:#9e4c00}
[data-ui-theme="light"] :where(.gtp-pill,:where(.gtp-tune-row),:where(.gtp-chord-card)){background:#f5f7fa;color:#1b2026;border-color:#d2d8e0}
[data-ui-theme="light"] :where(.gtp-pal-btn.on,:where(.gtp-pill).on,:where(.gtp-chord-card).on){background:var(--ui-accent-soft,rgba(158,76,0,.12));border-color:var(--ui-accent-border,rgba(158,76,0,.42));color:var(--ui-accent,#9e4c00)}
[data-ui-theme="light"] button.gtp-pal-ghead{color:var(--ui-text-muted,#5e6976)}
[data-ui-theme="light"] button.gtp-pal-ghead:hover{background:var(--ui-hover,rgba(15,23,42,.06));color:var(--ui-text,#1b2026)}
[data-ui-theme="light"] .gtp-pal-group.folded button.gtp-pal-ghead{color:var(--ui-text-secondary,#5c6672)}
[data-ui-theme="light"] .gtp-pal-group.folded button.gtp-pal-ghead:hover{color:var(--ui-text,#1b2026)}
`;
 document.head.append(st);
}

// ============================================================================
// 2. Left Vertical GTP-Style Pure-Symbol Compact Palette (Bravura SMuFL + Fingerstyle SVG)
// ============================================================================
/* Bravura SMuFL glyphs — Copyright (c) Steinberg Media Technologies GmbH (SIL Open Font License 1.1) */
const BRAVURA_GLYPHS = {
 noteWhole:     ['-64 -200 588 402', 'M0 1c0 74 90 135 235 135c101 0 224 -58 224 -135c0 -76 -57 -138 -235 -138c-162 0 -224 65 -224 138zM117 41c0 -70 69 -153 141 -153c49 0 83 22 83 77c0 66 -60 146 -134 146c-51 0 -90 -14 -90 -70z'],
 noteHalfUp:    ['-143 -1018 627 1306', 'M112 -145c-63 0 -112 35 -112 96c0 60 54 194 227 194c35 0 64 -10 84 -27v757h30v-827c0 -39 -39 -193 -229 -193zM34 -51c0 -28 26 -49 53 -49c25 0 61 12 113 47c81 53 105 81 105 104c0 26 -24 46 -49 46c-55 0 -222 -91 -222 -148z'],
 noteQuarterUp: ['-142 -1017 616 1300', 'M109 -141c-61 0 -109 35 -109 94c0 97 99 188 222 188c33 0 61 -9 80 -26v760h30v-828c0 -95 -123 -188 -223 -188z'],
 note8thUp:     ['-142 -1015 849 1294', 'M0 -44c0 97 99 188 222 188c33 0 61 -9 80 -26v746c1 7 5 9 10 9c19 0 27 -6 30 -22c16 -96 58 -178 109 -257c63 -100 115 -218 115 -343c0 -78 -26 -173 -26 -173c-5 -17 -17 -21 -26 -20l-2 1c-6 4 -16 13 -16 29c0 4 1 9 3 15c17 45 24 92 24 137 c0 59 -9 116 -24 150c-31 73 -105 183 -167 221v-561c0 -95 -123 -188 -223 -188c-61 0 -109 35 -109 94z'],
 note16thUp:    ['-142 -1015 864 1294', 'M109 -138c-61 0 -109 35 -109 94c0 97 99 188 222 188c33 0 61 -9 80 -26v754s11 1 17 1s18 -2 20 -13c17 -106 73 -122 127 -180c72 -78 98 -106 108 -174c2 -12 3 -23 3 -36c0 -61 -22 -121 -25 -127c-1 -3 -1 -5 -1 -7c0 -4 1 -6 1 -9c18 -37 29 -78 29 -120v-22 c0 -48 -3 -105 -7 -110c-6 -13 -13 -17 -20 -17c-14 0 -22 13 -22 26c0 3 0 5 1 9c5 30 8 60 8 89c0 52 -9 101 -32 149c-60 122 -122 139 -177 143v-424c0 -95 -123 -188 -223 -188zM342 644c0 -1 0 -2 1 -3c21 -82 67 -106 114 -160c21 -24 38 -44 54 -69c2 -3 4 -4 7 -4 c5 0 12 3 13 6c5 8 5 18 7 26c1 7 1 13 1 20c0 32 -9 63 -27 89c-33 49 -87 105 -148 105h-8c-8 0 -14 -6 -14 -10z'],
 note32ndUp:    ['-163 -1186 888 1486', 'M109 -138c-61 0 -109 35 -109 94c0 97 99 188 222 188c32 0 60 -9 80 -26v893s6 12 12 12s19 -10 20 -19c17 -100 71 -116 121 -170c67 -73 90 -100 101 -161c2 -9 2 -18 2 -28c0 -39 -11 -80 -20 -106c14 -29 21 -61 21 -93c0 -57 -21 -112 -23 -119c-1 -2 -1 -4 -1 -6 c0 -3 0 -5 1 -7c19 -45 27 -93 27 -141c0 -43 -4 -89 -7 -95c-7 -11 -14 -16 -20 -16c-2 0 -4 1 -6 2c-7 3 -13 12 -13 24c0 2 1 4 1 7c5 29 8 57 8 85c0 48 -9 93 -31 137c-55 112 -112 129 -164 133v-400c0 -95 -123 -188 -222 -188zM510 693c-55 93 -114 117 -169 117 c16 -97 65 -114 114 -168c23 -25 41 -44 55 -62c5 17 10 34 12 44c1 7 3 13 3 21c0 13 -4 28 -15 48zM340 606c20 -77 64 -98 107 -149l5 -5c17 -20 31 -37 46 -59c1 -3 4 -4 7 -4c5 0 10 3 11 6c3 7 3 15 5 23c1 8 2 16 2 24c0 81 -90 177 -170 177c-6 -1 -13 -12 -13 -13z'],
 restQuarter:   ['-104 -478 478 957', 'M117 -366c-73 56 -116 105 -116 155c0 53 39 96 82 96c5 0 11 -3 16 -3c4 -1 12 -3 16 -3c5 0 9 1 11 5c1 1 1 3 1 4c0 2 -4 10 -6 14c-13 21 -27 40 -43 60l-49 60s-10 10 -10 24c0 8 4 19 14 29c45 47 60 90 60 127c0 72 -57 123 -61 134c-3 6 -4 11 -4 16 c0 14 10 21 20 21c6 0 13 -3 18 -8c17 -17 165 -193 165 -193s4 -9 4 -19c0 -5 -1 -10 -4 -15c-26 -41 -62 -89 -66 -147c0 -4 -1 -9 -1 -13c0 -56 31 -93 69 -139c11 -12 37 -45 37 -57c0 -3 -2 -4 -5 -4c-2 0 -4 0 -7 1c-1 0 -2 1 -3 1c-16 6 -49 17 -78 17 c-42 0 -63 -32 -63 -73c0 -9 1 -18 4 -26c2 -9 13 -36 26 -36c8 -7 16 -15 16 -24c0 -2 -1 -4 -2 -7c-1 -4 -8 -6 -15 -6c-8 0 -18 3 -26 9z'],
 dynPPP:        ['-255 -437 1491 742', 'M-92 -130c0 9 4 13 13 13h31c10 0 12 2 15 10l123 305c3 7 6 17 6 25c0 7 -3 12 -11 12c-18 0 -38 -26 -67 -76c-5 -9 -9 -15 -16 -15c-6 0 -11 4 -11 11c0 5 2 10 7 19c31 57 63 99 122 99c26 0 41 -9 48 -21c9 -17 6 -24 11 -24c4 0 7 8 21 20c18 16 40 26 71 26 c56 0 92 -31 92 -89c0 -95 -78 -195 -174 -195c-17 0 -30 2 -44 9c-16 8 -19 18 -24 18s-7 -7 -9 -12l-45 -112c-1 -3 -2 -6 -2 -7c0 -3 3 -3 9 -3h40c8 0 12 -4 12 -12c0 -9 -4 -13 -13 -13h-193c-8 0 -12 4 -12 12zM618 -130c0 9 4 13 13 13h31c10 0 12 2 15 10l123 305 c3 7 6 17 6 25c0 7 -3 12 -11 12c-15 0 -28 -17 -38 -30c-2 -2 -4 -6 -4 -6c-5 -7 -9 -12 -16 -12c-6 0 -11 3 -11 10c0 5 2 10 8 19c22 31 48 57 96 57c26 0 41 -9 48 -21c9 -17 6 -24 11 -24c4 0 7 8 21 20c18 16 40 26 71 26c56 0 92 -31 92 -89 c0 -95 -78 -195 -174 -195c-17 0 -30 2 -44 9c-16 8 -19 18 -24 18s-7 -7 -9 -12l-45 -112c-1 -3 -2 -6 -2 -7c0 -3 3 -3 9 -3h40c8 0 12 -4 12 -12c0 -9 -4 -13 -13 -13h-193c-8 0 -12 4 -12 12zM263 -130c0 9 4 13 13 13h31c10 0 12 2 15 10l123 305c3 7 6 17 6 25 c0 7 -3 12 -11 12c-15 0 -28 -17 -38 -30c-2 -2 -4 -6 -4 -6c-5 -7 -9 -12 -16 -12c-6 0 -11 3 -11 10c0 5 2 10 8 19c22 31 48 57 96 57c26 0 41 -9 48 -21c9 -17 6 -24 11 -24c4 0 7 8 21 20c18 16 40 26 71 26c56 0 92 -31 92 -89c0 -95 -78 -195 -174 -195 c-17 0 -30 2 -44 9c-16 8 -19 18 -24 18s-7 -7 -9 -12l-45 -112c-1 -3 -2 -6 -2 -7c0 -3 3 -3 9 -3h40c8 0 12 -4 12 -12c0 -9 -4 -13 -13 -13h-193c-8 0 -12 4 -12 12zM515 125c-11 -28 -19 -48 -19 -69s8 -32 25 -32c48 0 101 127 101 176c0 22 -6 37 -23 37 c-24 0 -50 -29 -64 -63zM851 56c0 -21 8 -32 25 -32c48 0 101 127 101 176c0 22 -6 37 -23 37c-24 0 -50 -29 -64 -63l-20 -49c-11 -28 -19 -48 -19 -69zM160 125c-11 -28 -19 -48 -19 -69s8 -32 25 -32c48 0 101 127 101 176c0 22 -6 37 -23 37c-24 0 -50 -29 -64 -63z'],
 dynPP:         ['-195 -387 1037 643', 'M-70 -142c-8 0 -12 4 -12 12c0 9 4 13 13 13h31c10 0 12 2 15 10l123 305c3 7 6 17 6 25c0 7 -3 12 -11 12c-18 0 -38 -26 -67 -76c-5 -9 -9 -15 -16 -15c-6 0 -11 4 -11 11c0 5 2 10 7 19c31 57 63 99 122 99c26 0 41 -9 48 -21c9 -17 6 -24 11 -24c4 0 7 8 21 20 c18 16 40 26 71 26c56 0 92 -31 92 -89c0 -95 -78 -195 -174 -195c-17 0 -30 2 -44 9c-16 8 -19 18 -24 18s-7 -7 -9 -12l-45 -112c-1 -3 -2 -6 -2 -7c0 -3 3 -3 9 -3h40c8 0 12 -4 12 -12c0 -9 -4 -13 -13 -13h-193zM285 -142c-8 0 -12 4 -12 12c0 9 4 13 13 13h31 c10 0 12 2 15 10l123 305c3 7 6 17 6 25c0 7 -3 12 -11 12c-15 0 -28 -17 -38 -30c-2 -2 -4 -6 -4 -6c-5 -7 -9 -12 -16 -12c-6 0 -11 3 -11 10c0 5 2 10 8 19c22 31 48 57 96 57c26 0 41 -9 48 -21c9 -17 6 -24 11 -24c4 0 7 8 21 20c18 16 40 26 71 26c56 0 92 -31 92 -89 c0 -95 -78 -195 -174 -195c-17 0 -30 2 -44 9c-16 8 -19 18 -24 18s-7 -7 -9 -12l-45 -112c-1 -3 -2 -6 -2 -7c0 -3 3 -3 9 -3h40c8 0 12 -4 12 -12c0 -9 -4 -13 -13 -13h-193zM506 56c0 -21 8 -32 25 -32c48 0 101 127 101 176c0 22 -6 37 -23 37c-24 0 -50 -29 -64 -63 l-20 -49c-11 -28 -19 -48 -19 -69zM151 56c0 -21 8 -32 25 -32c48 0 101 127 101 176c0 22 -6 37 -23 37c-24 0 -50 -29 -64 -63l-20 -49c-11 -28 -19 -48 -19 -69z'],
 dynP:          ['-153 -338 582 543', 'M-89 -130c0 9 4 13 13 13h31c10 0 12 2 15 10l123 305c3 7 6 17 6 25c0 7 -3 12 -11 12c-18 0 -38 -26 -67 -76c-5 -9 -9 -15 -16 -15c-6 0 -11 4 -11 11c0 5 2 10 7 19c31 57 63 99 122 99c26 0 41 -9 48 -21c9 -17 6 -24 11 -24c4 0 7 8 21 20c18 16 40 26 71 26 c56 0 92 -31 92 -89c0 -95 -78 -195 -174 -195c-17 0 -30 2 -44 9c-16 8 -19 18 -24 18s-7 -7 -9 -12l-45 -112c-1 -3 -2 -6 -2 -7c0 -3 3 -3 9 -3h40c8 0 12 -4 12 -12c0 -9 -4 -13 -13 -13h-193c-8 0 -12 4 -12 12zM144 56c0 -21 8 -32 25 -32c48 0 101 127 101 176 c0 22 -6 37 -23 37c-24 0 -50 -29 -64 -63l-20 -49c-11 -28 -19 -48 -19 -69z'],
 dynMP:         ['-138 -392 1082 653', 'M-9 144c-6 0 -11 4 -11 11c0 5 2 10 7 19c31 56 62 99 115 99c19 0 33 -10 39 -23c6 -14 3 -21 8 -21c4 0 5 4 15 14c16 17 39 31 68 31c25 0 38 -11 44 -24s3 -21 8 -21c4 0 5 4 15 14c16 17 39 31 68 31c41 0 54 -29 54 -54c0 -55 -58 -142 -58 -177c0 -6 2 -9 8 -9 c20 0 45 37 73 98l7 16c24 54 56 125 131 125c26 0 41 -9 48 -21c9 -17 6 -24 11 -24c4 0 7 8 21 20c18 16 40 26 71 26c56 0 92 -31 92 -89c0 -95 -78 -195 -174 -195c-17 0 -30 2 -44 9c-16 8 -19 18 -24 18s-7 -7 -9 -12l-45 -112c-1 -3 -2 -6 -2 -7c0 -3 3 -3 9 -3h40 c8 0 12 -4 12 -12c0 -9 -4 -13 -13 -13h-193c-8 0 -12 4 -12 12c0 9 4 13 13 13h31c10 0 12 2 15 10l123 305c3 7 6 17 6 25c0 7 -2 12 -10 12c-26 0 -52 -51 -82 -119c-31 -71 -71 -126 -134 -126c-29 0 -45 14 -45 40c0 42 62 145 62 180c0 8 -3 14 -15 14 c-22 0 -43 -21 -55 -50l-65 -162c-4 -10 -7 -12 -16 -12h-49c-8 0 -11 2 -11 6c0 3 1 6 3 11c62 155 63 155 63 156c6 14 10 25 10 37c0 8 -3 14 -15 14c-22 0 -43 -21 -55 -50l-65 -162c-4 -10 -7 -12 -16 -12h-49c-8 0 -11 2 -11 6c0 3 1 6 3 11l73 181c3 7 6 17 6 25 c0 7 -3 12 -11 12c-18 0 -38 -27 -68 -78c-5 -8 -8 -13 -15 -13zM603 56c0 -21 8 -32 25 -32c48 0 101 127 101 176c0 22 -6 37 -23 37c-24 0 -50 -29 -64 -63l-20 -49c-11 -28 -19 -48 -19 -69z'],
 dynMF:         ['-137 -548 1073 831', 'M388 -165c-42 0 -75 23 -75 67c0 31 22 55 52 55c27 0 45 -15 45 -41c0 -16 -8 -29 -20 -37c-15 -10 -24 -5 -24 -13c0 -5 5 -9 18 -9c40 0 58 32 86 130l63 219c1 5 2 8 2 10c0 4 -2 4 -8 4h-58c-10 0 -15 5 -15 15c0 11 5 16 16 16h58c14 0 15 0 20 15 c33 96 87 165 184 165c63 0 86 -30 86 -67s-23 -54 -49 -54c-25 0 -45 14 -45 42c0 18 8 32 21 38c11 5 16 4 16 10s-8 8 -16 8c-50 0 -72 -53 -92 -140c-1 -6 -2 -9 -2 -12c0 -5 3 -5 10 -5h60c10 0 15 -5 15 -15c0 -11 -5 -16 -16 -16h-65c-4 0 -14 -9 -14 -14 c-24 -84 -46 -146 -75 -207c-55 -113 -102 -164 -178 -164zM-20 155c0 5 2 10 7 19c31 56 62 99 115 99c19 0 33 -10 39 -23c6 -14 3 -21 8 -21c4 0 5 4 15 14c16 17 39 31 68 31c25 0 38 -11 44 -24s3 -21 8 -21c4 0 5 4 15 14c16 17 39 31 68 31c41 0 54 -29 54 -54 c0 -55 -58 -142 -58 -177c0 -6 2 -9 8 -9c13 0 32 24 51 54c5 8 8 13 15 13c5 0 9 -3 9 -9c0 -5 -3 -11 -9 -21c-32 -53 -67 -81 -105 -81c-29 0 -45 14 -45 40c0 42 62 145 62 180c0 8 -3 14 -15 14c-22 0 -43 -21 -55 -50l-65 -162c-4 -10 -7 -12 -16 -12h-49 c-8 0 -11 2 -11 6c0 3 1 6 3 11c62 155 63 155 63 156c6 14 10 25 10 37c0 8 -3 14 -15 14c-22 0 -43 -21 -55 -50l-65 -162c-4 -10 -7 -12 -16 -12h-49c-8 0 -11 2 -11 6c0 3 1 6 3 11l73 181c3 7 6 17 6 25c0 7 -3 12 -11 12c-18 0 -38 -27 -68 -78c-5 -8 -8 -13 -15 -13 c-6 0 -11 4 -11 11z'],
 dynF:          ['-224 -527 672 763', 'M-141 -85c0 31 22 55 52 55c27 0 45 -15 45 -41c0 -16 -8 -29 -20 -37c-15 -10 -24 -5 -24 -13c0 -5 5 -9 18 -9c40 0 58 32 86 130l63 219c1 5 2 8 2 10c0 4 -2 4 -8 4h-58c-10 0 -15 5 -15 15c0 11 5 16 16 16h58c14 0 15 0 20 15c33 96 87 165 184 165 c63 0 86 -30 86 -67s-23 -54 -49 -54c-25 0 -45 14 -45 42c0 18 8 32 21 38c11 5 16 4 16 10s-8 8 -16 8c-50 0 -72 -53 -92 -140c-1 -6 -2 -9 -2 -12c0 -5 3 -5 10 -5h60c10 0 15 -5 15 -15c0 -11 -5 -16 -16 -16h-65c-4 0 -14 -9 -14 -14c-24 -84 -46 -146 -75 -207 c-55 -113 -102 -164 -178 -164c-42 0 -75 23 -75 67z'],
 dynFF:         ['-239 -548 954 805', 'M-135 -85c0 31 22 55 52 55c27 0 45 -15 45 -41c0 -16 -8 -29 -20 -37c-15 -10 -24 -5 -24 -13c0 -5 5 -9 18 -9c40 0 58 32 86 130l63 219c1 5 2 8 2 10c0 4 -2 4 -8 4h-58c-10 0 -15 5 -15 15c0 11 5 16 16 16h58c14 0 15 0 20 15c33 97 80 165 178 165 c57 0 77 -29 77 -55c0 -33 -17 -51 -44 -51c-24 0 -42 12 -42 41c0 27 18 31 18 38c0 3 -3 4 -8 4c-39 0 -54 -53 -74 -140c-1 -6 -2 -9 -2 -12c0 -5 3 -5 10 -5h107c14 0 15 0 20 15c33 96 87 165 184 165c63 0 86 -30 86 -67s-23 -54 -49 -54c-25 0 -45 14 -45 42 c0 18 8 32 21 38c11 5 16 4 16 10s-8 8 -16 8c-50 0 -72 -53 -92 -140c-1 -6 -2 -9 -2 -12c0 -5 3 -5 10 -5h60c10 0 15 -5 15 -15c0 -11 -5 -16 -16 -16h-65c-4 0 -14 -9 -14 -14c-24 -84 -46 -146 -75 -207c-55 -113 -102 -164 -178 -164c-42 0 -72 23 -72 62 c0 31 18 52 49 52c24 0 41 -15 41 -39c0 -16 -5 -27 -17 -35c-11 -7 -15 -9 -15 -13c0 -3 2 -5 10 -5c40 0 58 32 86 130l63 219c1 5 2 8 2 10c0 4 -2 4 -8 4h-112c-4 0 -14 -9 -14 -14c-24 -84 -46 -146 -75 -207c-55 -113 -102 -164 -178 -164c-42 0 -75 23 -75 67z'],
 dynFFF:        ['-293 -582 1261 872', 'M-80 -152c-42 0 -75 23 -75 67c0 31 22 55 52 55c27 0 45 -15 45 -41c0 -16 -8 -29 -20 -37c-15 -10 -24 -5 -24 -13c0 -5 5 -9 18 -9c40 0 58 32 86 130l63 219c1 5 2 8 2 10c0 4 -2 4 -8 4h-58c-10 0 -15 5 -15 15c0 11 5 16 16 16h58c14 0 15 0 20 15 c33 97 80 165 178 165c57 0 77 -29 77 -55c0 -33 -17 -51 -44 -51c-24 0 -42 12 -42 41c0 27 18 31 18 38c0 3 -3 4 -8 4c-39 0 -54 -53 -74 -140c-1 -6 -2 -9 -2 -12c0 -5 3 -5 10 -5h107c14 0 15 0 20 15c33 97 80 165 178 165c57 0 77 -29 77 -55c0 -33 -17 -51 -44 -51 c-24 0 -42 12 -42 41c0 27 18 31 18 38c0 3 -3 4 -8 4c-39 0 -54 -53 -74 -140c-1 -6 -2 -9 -2 -12c0 -5 3 -5 10 -5h107c14 0 15 0 20 15c33 96 87 165 184 165c63 0 86 -30 86 -67s-23 -54 -49 -54c-25 0 -45 14 -45 42c0 18 8 32 21 38c11 5 16 4 16 10s-8 8 -16 8 c-50 0 -72 -53 -92 -140c-1 -6 -2 -9 -2 -12c0 -5 3 -5 10 -5h60c10 0 15 -5 15 -15c0 -11 -5 -16 -16 -16h-65c-4 0 -14 -9 -14 -14c-24 -84 -46 -146 -75 -207c-55 -113 -102 -164 -178 -164c-42 0 -72 23 -72 62c0 31 18 52 49 52c24 0 41 -15 41 -39 c0 -16 -5 -27 -17 -35c-11 -7 -15 -9 -15 -13c0 -3 2 -5 10 -5c40 0 58 32 86 130l63 219c1 5 2 8 2 10c0 4 -2 4 -8 4h-112c-4 0 -14 -9 -14 -14c-24 -84 -46 -146 -75 -207c-55 -113 -102 -164 -178 -164c-42 0 -72 23 -72 62c0 31 18 52 49 52c24 0 41 -15 41 -39 c0 -16 -5 -27 -17 -35c-11 -7 -15 -9 -15 -13c0 -3 2 -5 10 -5c40 0 58 32 86 130l63 219c1 5 2 8 2 10c0 4 -2 4 -8 4h-112c-4 0 -14 -9 -14 -14c-24 -84 -46 -146 -75 -207c-55 -113 -102 -164 -178 -164z'],
 accent:        ['-47 -292 434 339', 'M0 221c0 3 1 6 2 10c3 8 6 14 15 14c1 0 5 -1 9 -2l300 -102c13 -4 13 -10 13 -18s0 -15 -13 -18l-306 -103c-1 -1 -3 -1 -4 -1c-7 0 -11 8 -14 15c-1 3 -2 6 -2 9c0 5 3 10 14 15c0 0 214 73 225 76c6 2 8 4 8 7s-2 6 -7 7c-10 4 -226 77 -226 77c-11 4 -14 9 -14 14z'],
 staccato:      ['-40 -124 164 164', 'M42 0c-23 0 -42 19 -42 42s19 42 42 42s42 -19 42 -42s-19 -42 -42 -42z'],
 tremolo3:      ['-228 -356 456 714', 'M-150 -155l300 62v-125l-300 -62v125zM-150 -96v125l300 62v-125zM150 153l-300 -63v125l300 63v-125z'],
 vib:           ['-50 -240 610 175', 'M-34 127c0 2 0 4 2 7c14 28 61 78 92 78c38 0 46 -51 58 -51c6 0 14 10 20 14c5 2 16 4 18 4l5 -3c1 -1 2 -2 2 -4s-1 -5 -2 -8c-15 -26 -62 -68 -91 -68c-34 0 -45 47 -53 47c-6 0 -16 -13 -24 -17c-7 -5 -13 -6 -19 -6l-6 3c-2 1 -2 2 -2 4z'],
 wideVib:       ['-60 -255 720 200', 'M-40 124c-1 1 -2 2 -2 4c0 3 2 7 5 12l21 25c25 25 60 47 78 47c52 0 59 -54 85 -54c11 0 21 16 30 20c4 1 7 2 9 2s3 -1 3 -1l5 -4c1 -1 2 -1 2 -3c0 -24 -72 -77 -102 -77c-49 0 -61 53 -80 53c-11 0 -25 -22 -35 -26c-4 -2 -8 -3 -11 -3c-1 0 -2 1 -3 1z'],
 arpUp:         ['-78 -164 416 210', 'M-20 29c-7 0 -13 3 -13 8c0 3 2 6 6 10c17 16 38 72 117 72c27 0 55 -13 77 -23c17 -7 34 -18 54 -21c4 -1 8 -1 11 -1c13 0 23 7 36 16c4 3 12 7 18 7c3 0 6 -2 6 -5c0 -1 0 -2 -1 -4c-6 -16 -40 -88 -119 -88c-78 0 -88 44 -133 44c-19 0 -31 -5 -46 -12 c-4 -2 -9 -3 -13 -3z'],
 snap:          ['-42 -342 284 384', 'M100 0c-55 0 -100 44 -100 100c0 49 36 91 84 98v102h32v-102c47 -7 84 -49 84 -98c0 -56 -45 -100 -100 -100zM27 100c0 -41 32 -73 73 -73c40 0 73 32 73 73c0 34 -25 64 -57 71v-71h-32v71c-33 -7 -57 -37 -57 -71z'],
 golpe:         ['-38 -321 348 361', 'M1 209c0 9 5 16 15 16c3 0 6 0 8 -2l95 -54v97c0 9 7 16 16 16s16 -7 16 -16v-97l95 54c3 2 5 2 8 2c5 0 11 -2 14 -7c1 -3 2 -5 2 -8c0 -6 -3 -11 -8 -14l-95 -55l95 -55c5 -3 8 -9 8 -14c0 -3 -1 -5 -2 -8c-3 -5 -9 -8 -14 -8c-3 0 -6 1 -8 2l-95 55v-97 c0 -9 -7 -16 -16 -16s-16 7 -16 16v97l-95 -55c-2 -1 -5 -2 -8 -2c-9 0 -15 8 -15 16c0 5 2 11 7 14l95 55l-95 55c-5 3 -7 7 -7 13z'],
 deadX:         ['-41 -166 371 331', 'M0 -110c0 4 1 8 5 11l119 99l-119 100c-3 3 -5 8 -5 12c0 6 5 13 12 13c3 0 6 -1 8 -2l124 -105l126 105c2 1 5 2 7 2c6 0 13 -6 13 -14c0 -4 -2 -9 -5 -11l-119 -100l119 -99c3 -3 5 -7 5 -12c0 -6 -5 -14 -13 -14c-2 0 -5 1 -7 3l-126 105l-124 -105c-2 -2 -4 -3 -7 -3 c-8 0 -13 7 -13 15z'],
 diamond:       ['-35 -160 320 320', 'M3 -5c-2 2 -3 4 -3 6s0 3 2 5l117 117c1 1 4 2 6 2c3 0 5 -1 6 -2l117 -117c1 -1 2 -3 2 -5s-1 -4 -2 -5l-118 -119c-2 -2 -4 -2 -5 -2c-2 0 -3 0 -5 2z'],
 sharp:         ['-98 -448 444 893', 'M8 26c-5 0 -8 3 -8 9v71c0 6 5 14 12 16c0 0 20 8 26 11s12 13 12 27v135c0 6 6 11 16 11c7 0 14 -5 14 -11v-120c0 -8 3 -20 12 -20c17 4 51 18 63 25c9 6 12 19 13 29v130c0 6 6 11 16 11c8 0 14 -5 14 -11v-122c0 -8 7 -13 14 -13c5 1 25 9 25 9c2 1 3 1 5 1 c4 0 7 -3 7 -8v-71c0 -6 -5 -14 -12 -17l-26 -10c-8 -3 -13 -22 -13 -29v-93c0 -12 7 -18 13 -18l26 10c2 1 3 1 5 1c4 0 7 -3 7 -8v-71c0 -6 -5 -14 -12 -17c0 0 -21 -8 -28 -11s-11 -15 -11 -23v-142c0 -6 -6 -11 -17 -11c-7 0 -13 5 -13 11v125c0 6 -5 18 -13 18 c-1 0 -3 -1 -4 -1l-61 -25c-5 -2 -10 -9 -10 -22v-139c0 -6 -7 -11 -17 -11c-7 0 -13 5 -13 11v123c0 5 -5 16 -12 16c-1 0 -2 0 -3 -1c-9 -3 -23 -9 -23 -9c-1 0 -3 -1 -4 -1c-5 0 -8 3 -8 9v71c0 6 5 14 12 16c0 0 21 9 27 11c6 3 11 12 11 23v99c0 8 -6 18 -13 18 c-1 0 -2 -1 -3 -1c-3 -2 -22 -11 -26 -11zM77 -30c0 -24 1 -46 3 -50c1 -3 6 -5 12 -5c23 0 70 20 76 40c2 9 4 37 4 64s-2 52 -4 57c-2 4 -8 6 -15 6c-25 0 -71 -21 -73 -38c-2 -8 -3 -43 -3 -74z'],
};

function bravuraSvg(key, extra = ''){
 const g = BRAVURA_GLYPHS[key];
 if(!g) return '';
 return `<svg class="gtp-pal-ico" viewBox="${g[0]}" fill="currentColor" aria-hidden="true"><g transform="scale(1,-1)"><path d="${g[1]}"/>${extra}</g></svg>`;
}

function customPalSvg(body, vb = '0 0 24 24'){
 return `<svg class="gtp-pal-ico" viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

const DYN_GLYPH_MAP = { 'dyn:24': 'dynPPP', 'dyn:38': 'dynPP', 'dyn:52': 'dynP', 'dyn:66': 'dynMP', 'dyn:80': 'dynMF', 'dyn:96': 'dynF', 'dyn:110': 'dynFF', 'dyn:122': 'dynFFF' };
const DIRECT_BRAVURA_MAP = {
 'dur:3840': 'noteWhole', 'dur:1920': 'noteHalfUp', 'dur:960': 'noteQuarterUp', 'dur:480': 'note8thUp', 'dur:240': 'note16thUp', 'dur:120': 'note32ndUp',
 rest: 'restQuarter', dead: 'deadX', accent: 'accent', staccato: 'staccato', tremolo: 'tremolo3', snap: 'snap', golpe: 'golpe', 'bar:tuning': 'sharp',
};

function renderPaletteIcon(id){
 if(DYN_GLYPH_MAP[id]) return bravuraSvg(DYN_GLYPH_MAP[id]);
 if(DIRECT_BRAVURA_MAP[id]) return bravuraSvg(DIRECT_BRAVURA_MAP[id]);
 switch(id){
  case 'dot':        return customPalSvg('<ellipse cx="9" cy="14.5" rx="3.4" ry="2.4" fill="currentColor" stroke="none" transform="rotate(-18 9 14.5)"/><path d="M12 14V5.5"/><circle cx="17.2" cy="14.5" r="2.1" fill="currentColor" stroke="none"/>');
  case 'triplet':    return customPalSvg('<path d="M3.5 9V6.5h4.2M20.5 9V6.5h-4.2" stroke-width="1.5"/><text x="12" y="10.2" text-anchor="middle" fill="currentColor" stroke="none" font-size="9.5" font-weight="700" font-family="Georgia,serif">3</text><circle cx="6.2" cy="17.5" r="1.9" fill="currentColor" stroke="none"/><circle cx="12" cy="17.5" r="1.9" fill="currentColor" stroke="none"/><circle cx="17.8" cy="17.5" r="1.9" fill="currentColor" stroke="none"/><path d="M7.8 17v-4.2h11.6v4.2M13.6 12.8V17" stroke-width="1.35"/>');
  case 'letRing':    return customPalSvg('<path d="M3.5 14.5C7 8.5 17 8.5 20.5 14.5" stroke-width="2.1"/><circle cx="5.2" cy="16.5" r="1.6" fill="currentColor" stroke="none"/><circle cx="18.8" cy="16.5" r="1.6" fill="currentColor" stroke="none"/>');
  case 'autoShift':  return customPalSvg('<path d="M5 7v10M9 12h10.5M16 8.5L19.8 12L16 15.5" stroke-width="1.85"/>');
  case 'vibrato':    return bravuraSvg('vib', `<path transform="translate(182,0)" d="${BRAVURA_GLYPHS.vib[1]}"/><path transform="translate(364,0)" d="${BRAVURA_GLYPHS.vib[1]}"/>`);
  case 'wideVib':    return bravuraSvg('wideVib', `<path transform="translate(215,0)" d="${BRAVURA_GLYPHS.wideVib[1]}"/><path transform="translate(430,0)" d="${BRAVURA_GLYPHS.wideVib[1]}"/>`);
  case 'arpeggio':   return customPalSvg('<path d="M12 4.5c2.2 1.4 2.2 2.9 0 4.3s-2.2 2.9 0 4.3s2.2 2.9 0 4.3"/><path d="M8.8 15.8L12 19.6L15.2 15.8"/>');
  case 'nh':         return customPalSvg('<polygon points="12,5 18.2,12 12,19 5.8,12" stroke-width="2"/>');
  case 'ah':         return customPalSvg('<polygon points="8.5,6 13.5,12 8.5,18 3.5,12" stroke-width="1.8"/><text x="17.8" y="15.5" text-anchor="middle" fill="currentColor" stroke="none" font-size="8.2" font-weight="700" font-family="Consolas,monospace">A</text>');
  case 'th':         return customPalSvg('<polygon points="12,9.5 17.4,14.8 12,20.1 6.6,14.8" stroke-width="1.8"/><path d="M12 3.2v5.4M9.5 6.4L12 8.9L14.5 6.4" stroke-width="1.6"/>');
  case 'ras':        return customPalSvg('<path d="M5 17.5L9 5.5M9.5 18L13 5.5M14 18.2L17 6.5M18.2 18.5L20.5 9" stroke-width="1.7"/>');
  case 'hp':         return customPalSvg('<path d="M5.5 11C8 5.2 16 5.2 18.5 11" stroke-width="1.7"/><text x="6" y="19.5" text-anchor="middle" fill="currentColor" stroke="none" font-size="8.8" font-weight="700" font-family="Consolas,monospace">H</text><text x="18" y="19.5" text-anchor="middle" fill="currentColor" stroke="none" font-size="8.8" font-weight="700" font-family="Consolas,monospace">P</text>');
  case 'slideLegato':return customPalSvg('<path d="M5 9.5C8.5 5 15.5 5 19 9.5" stroke-width="1.6"/><path d="M5 18.5L19 11.5" stroke-width="2.1"/>');
  case 'slideShift': return customPalSvg('<path d="M4.5 17.5L17 9.5" stroke-width="2.1"/><circle cx="19" cy="8.5" r="2" fill="currentColor" stroke="none"/>');
  case 'slideIn':    return customPalSvg('<path d="M5 18.5Q12 16 18.5 7.5" stroke-width="2"/><path d="M14.2 7.4L18.8 7.2L18.2 11.8" stroke-width="1.7"/>');
  case 'slideOut':   return customPalSvg('<path d="M5.5 7.5Q12 10 18.5 17.5" stroke-width="2"/><path d="M14 17.6L18.8 17.8L18.4 13.2" stroke-width="1.7"/>');
  case 'bend':       return customPalSvg('<path d="M5.5 19.5C12.5 19.5 15 14.5 15 6" stroke-width="2.1"/><path d="M11.6 9.2L15 5.4L18.4 9.2" stroke-width="1.9"/>');
  case 'grace':      return customPalSvg('<ellipse cx="9.2" cy="17.2" rx="3" ry="2.1" fill="currentColor" stroke="none" transform="rotate(-20 9.2 17.2)"/><path d="M11.6 16.5V6.2c2.8 1.4 4.2 3.4 3.4 6.1" stroke-width="1.65"/><path d="M7.5 11.8L16.5 7.5" stroke-width="1.65"/>');
  case 'lht':        return customPalSvg('<circle cx="12" cy="16.5" r="2.6" stroke-width="1.8"/><text x="12" y="10.8" text-anchor="middle" fill="currentColor" stroke="none" font-size="8.6" font-weight="700" font-family="Consolas,monospace">LH</text>');
  case 'palmMute':   return customPalSvg('<text x="12" y="13.5" text-anchor="middle" fill="currentColor" stroke="none" font-size="9.2" font-weight="700" font-family="Consolas,monospace">PM</text><path d="M4 17.8h16" stroke-dasharray="2.5 2" stroke-width="1.8"/>');
  case 'buzz':       return customPalSvg('<path d="M4 12l2.6-3.8 2.8 7.6 2.8-7.6 2.8 7.6 2.6-3.8H20" stroke-width="1.85"/>');
  case 'clearFx':    return customPalSvg('<circle cx="12" cy="12" r="7.5" stroke-width="1.75"/><path d="M7 17L17 7" stroke-width="1.9"/>');
  case 'down':       return customPalSvg('<path d="M12 4.5v14.2M7.6 14.5L12 19.2L16.4 14.5" stroke-width="2.05"/>');
  case 'up':         return customPalSvg('<path d="M12 19.5V5.3M7.6 9.5L12 4.8L16.4 9.5" stroke-width="2.05"/>');
  case 'am':         return customPalSvg('<text x="12" y="15.2" text-anchor="middle" fill="currentColor" stroke="none" font-size="10.5" font-weight="800" font-family="Consolas,monospace">AM</text><path d="M5 18.8h14" stroke-width="1.5"/>');
  case 'amDown':     return customPalSvg('<text x="9.5" y="14.8" text-anchor="middle" fill="currentColor" stroke="none" font-size="9.4" font-weight="800" font-family="Consolas,monospace">AM</text><path d="M18.4 6.5v10.5M15.8 14.3L18.4 17.4L21 14.3" stroke-width="1.8"/>');
  case 'amUp':       return customPalSvg('<text x="9.5" y="14.8" text-anchor="middle" fill="currentColor" stroke="none" font-size="9.4" font-weight="800" font-family="Consolas,monospace">AM</text><path d="M18.4 17.5V7M15.8 9.7L18.4 6.6L21 9.7" stroke-width="1.8"/>');
  case 'amMod':      return customPalSvg('<text x="9.2" y="14.2" text-anchor="middle" fill="currentColor" stroke="none" font-size="8.6" font-weight="800" font-family="Consolas,monospace">AM</text><circle cx="17.8" cy="8.2" r="1.4" fill="currentColor" stroke="none"/><circle cx="17.8" cy="12.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="17.8" cy="16.8" r="1.4" fill="currentColor" stroke="none"/>');
  case 'tambora':    return customPalSvg('<rect x="4.5" y="15.5" width="15" height="3.2" rx="1" stroke-width="1.6"/><path d="M12 4.5v8.5M9.2 10.2L12 13.2L14.8 10.2" stroke-width="1.8"/>');
  case 'rht':        return customPalSvg('<circle cx="12" cy="16.5" r="2.6" fill="currentColor" stroke="none"/><text x="12" y="10.8" text-anchor="middle" fill="currentColor" stroke="none" font-size="8.6" font-weight="700" font-family="Consolas,monospace">RH</text>');
  case 'ta':         return customPalSvg('<text x="12" y="13.8" text-anchor="middle" fill="currentColor" stroke="none" font-size="10.2" font-weight="800" font-family="Consolas,monospace">TA</text><path d="M4.5 18h15" stroke-width="2.2"/>');
  case 'boardSlap':  return customPalSvg('<rect x="5" y="5" width="14" height="14" rx="2" stroke-width="1.75"/><path d="M5.6 5.6L18.4 18.4M18.4 5.6L5.6 18.4" stroke-width="1.6"/>');
  case 'pm':         return customPalSvg('<circle cx="12" cy="12" r="6.8" stroke-width="1.8"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/>');
  case 'hitDialog':  return customPalSvg('<rect x="4.5" y="4.5" width="15" height="15" rx="3" stroke-width="1.5"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="8.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="8.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="15.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="8.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="15.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"/>');
  case 'lightMute':  return customPalSvg('<path d="M6.5 8.5l5 5M11.5 8.5l-5 5" stroke-width="1.7"/><path d="M16.8 18V7.5M14.2 10.2L16.8 7.2L19.4 10.2" stroke-width="1.6" stroke-dasharray="2 1.6"/>');
  case 'bodyBrush':  return customPalSvg('<path d="M4 9.2c2.5-2.2 5.5-2.2 8 0s5.5 2.2 8 0M4 14.8c2.5-2.2 5.5-2.2 8 0s5.5 2.2 8 0" stroke-width="1.85"/>');
  case 'scrape':     return customPalSvg('<path d="M5 7h8M5 12h8M5 17h8" stroke-width="1.6"/><path d="M17.5 5.5v13M15.2 8L17.5 5.3L19.8 8M15.2 16L17.5 18.7L19.8 16" stroke-width="1.6"/>');
  case 'choke':      return customPalSvg('<path d="M6.2 5.5v13" stroke-width="2.2"/><path d="M10.5 8l7.5 8M18 8l-7.5 8" stroke-width="1.9"/>');
  case 'muteStop':   return customPalSvg('<path d="M9 5.5l-2.6 13M16.5 5.5l-2.6 13" stroke-width="2.1"/><path d="M4.5 18.5h15" stroke-width="1.35" opacity=".5"/>');
  case 'bar:text':   return customPalSvg('<path d="M5 6.5h11M10.5 6.5v11.5M7.8 18h5.4" stroke-width="1.9"/><path d="M15.5 16.5l4-4 1.6 1.6-4 4-2.1.5z" stroke-width="1.45"/>');
  case 'ghost':      return customPalSvg('<path d="M7.5 6.5c-2.6 2.8-2.6 8.2 0 11M16.5 6.5c2.6 2.8 2.6 8.2 0 11" stroke-width="1.7"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/>');
  case 'neckVib':    return customPalSvg('<path d="M5 15.5c2-4 5.5-6.5 10.5-6.5H19" stroke-width="1.8"/><path d="M16.2 6.2L19.4 9L16.2 11.8" stroke-width="1.7"/><path d="M5 19c2-1.8 4 1.8 6 0s4 1.8 6 0" stroke-width="1.5"/>');
  case 'catchBrush': return customPalSvg('<path d="M5 16.5L15 7.5M11.5 7.2h4v4" stroke-width="1.75"/><path d="M18.5 6.5v11" stroke-width="2.1"/>');
  case 'clearTop':   return customPalSvg('<path d="M5.5 6v6M3.5 9.8L5.5 12.2L7.5 9.8" stroke-width="1.6"/><path d="M10.5 16.5c2-2 4 2 6 0s3.5 1.5 4.5 0" stroke-width="1.9"/>');
  case 'nailClick':  return customPalSvg('<path d="M11.5 7L6.5 12L11.5 17" stroke-width="2"/><circle cx="16.2" cy="12" r="2.4" fill="currentColor" stroke="none"/>');
  case 'zone':       return customPalSvg('<circle cx="12" cy="12" r="6.2" stroke-width="1.65"/><path d="M12 3.5v3.5M12 17v3.5M3.5 12H7M17 12h3.5" stroke-width="1.65"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>');
  case 'bar:add':    return customPalSvg('<path d="M5.5 5v14M14 7.5v9M9.5 12h9" stroke-width="1.95"/>');
  case 'bar:copy':   return customPalSvg('<rect x="8" y="4.5" width="10.5" height="11.5" rx="1.6" stroke-width="1.65"/><path d="M5.5 8.5v9.2c0 1 .8 1.8 1.8 1.8H15" stroke-width="1.65"/>');
  case 'bar:delete': return customPalSvg('<path d="M5.5 5v14M10 12h9" stroke-width="1.95"/>');
  case 'bar:timeSig':return customPalSvg('<text x="12" y="11" text-anchor="middle" fill="currentColor" stroke="none" font-size="9.5" font-weight="800" font-family="Georgia,serif">4</text><path d="M7.5 12.4h9" stroke-width="1.2"/><text x="12" y="20.2" text-anchor="middle" fill="currentColor" stroke="none" font-size="9.5" font-weight="800" font-family="Georgia,serif">4</text>');
  case 'bar:section':return customPalSvg('<path d="M5.5 5.5v13M8.5 5.5v13M18.5 5.5v13M15.5 5.5v13" stroke-width="1.65"/><circle cx="12" cy="9.5" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="14.5" r="1.3" fill="currentColor" stroke="none"/>');
  case 'bar:capo':   return customPalSvg('<rect x="4.5" y="7.5" width="15" height="4.2" rx="1.5" stroke-width="1.75"/><path d="M9 11.7v6.8M15 11.7v6.8" stroke-width="1.65"/>');
  case 'bar:detune': return customPalSvg('<rect x="5" y="6.5" width="6.5" height="5" rx="1.5" stroke-width="1.65"/><path d="M11.5 9h3.5v8.5M12.5 14.5c2 2.2 4.5-2.2 6.5 0" stroke-width="1.65"/>');
  case 'bar:chord':  return customPalSvg('<rect x="5" y="5" width="14" height="14" rx="1.5" stroke-width="1.6"/><path d="M5 8.5h14M9.7 5v14M14.3 5v14M5 13.8h14" stroke-width="1.2"/><circle cx="9.7" cy="11.2" r="1.5" fill="currentColor" stroke="none"/><circle cx="14.3" cy="16.3" r="1.5" fill="currentColor" stroke="none"/>');
  default:           return customPalSvg('<circle cx="12" cy="12" r="4"/>');
 }
}

const PALETTE_GROUPS = [
 {
  id: 'duration', title: '时值', enTitle: 'Duration', pureSymbol: true, cols: 4, iconCols: 4, items: [
   { id: 'dur:3840', sym: '𝅝', lbl: '全', tip: '全音符 (1) · -/+ 增减时值', enTip: 'Whole Note (1) · -/+ change duration' },
   { id: 'dur:1920', sym: '𝅗𝅥', lbl: '二', tip: '二分音符 (2)', enTip: 'Half Note (2)' },
   { id: 'dur:960',  sym: '♩', lbl: '四', tip: '四分音符 (4)', enTip: 'Quarter Note (4)' },
   { id: 'dur:480',  sym: '♪', lbl: '八', tip: '八分音符 (8)', enTip: '8th Note (8)' },
   { id: 'dur:240',  sym: '♬', lbl: '十六', tip: '十六分音符 (16)', enTip: '16th Note (16)' },
   { id: 'dur:120',  sym: '𝅘𝅥𝅰', lbl: '三十二', tip: '三十二分音符 (32)', enTip: '32nd Note (32)' },
   { id: 'dot',      sym: '·', lbl: '附点', tip: '附点时值 (.) · 长按或 Alt+点击/Shift+点击切换双附点 ..', enTip: 'Dotted Duration (.) · Hold / Alt+Click / Shift+Click for double dot ..' },
   { id: 'triplet',  sym: '3', lbl: '三连音', tip: '连音时值 (/) · 长按或 Alt+点击/Shift+点击切换 3/5/6 连音', enTip: 'Tuplet (/) · Hold / Alt+Click / Shift+Click for 3/5/6-tuplet' },
   { id: 'rest',     sym: '𝄽', lbl: '休止', tip: '休止符 (R)', enTip: 'Rest (R)' },
   { id: 'letRing',  sym: '⌒', lbl: '延音', tip: '自然延音 / 跨拍跨小节连音 Tie (L)', enTip: 'Let Ring / Cross-Bar Tie (L)' },
   { id: 'autoShift', sym: '↔', lbl: '自动顺延', tip: '自动顺延 · 改时值或擦除一拍的最后一个音符或敲击时，移动本轨本小节的后续内容', enTip: 'Auto shift · Move later beats in this bar and track when resizing a beat or erasing its last note or hit' },
  ],
 },
 {
  id: 'dynamics', title: '力度与表情', enTitle: 'Dynamics & Marks', cols: 4, iconCols: 4,
  sections: [
   {
    id: 'velocity', pureSymbol: true, isDyn: true,
    items: DYNAMICS.map(d => ({
     id: 'dyn:' + d.v, sym: d.label, lbl: '', tip: `${d.label} · 力度 ${d.v}/127`, enTip: `${d.label} · Velocity ${d.v}/127`,
    })),
   },
   {
    id: 'expression', title: '记谱表情', enTitle: 'Expression',
    items: [
     { id: 'accent',   sym: '>',  lbl: '重音',   enLbl: 'Accent', tip: '重音 >（Shift+点击切换强重音 ^）', enTip: 'Accent > (Shift+Click toggles Heavy ^)' },
     { id: 'staccato', sym: '•',  lbl: '跳音',   enLbl: 'Stacc',  tip: '跳音短促收音 Staccato', enTip: 'Staccato (Short Release)' },
     { id: 'ghost',    sym: '()', lbl: '幽灵',   enLbl: 'Ghost',  tip: '幽灵音 Ghost Note', enTip: 'Ghost Note (Parenthesized)' },
     { id: 'clearFx',  sym: '✕',  lbl: '清技巧', enLbl: 'Clear',  tip: '清除当前音符与本列的全部技巧记号（保留音高）', enTip: 'Clear all techniques on current beat (keep pitch)' },
    ],
   },
  ],
 },
 {
  id: 'lefthand', title: '左手技巧', enTitle: 'Left Hand', cols: 3, iconCols: 4,
  sections: [
   {
    id: 'lh-legato', title: '连音与滑音', enTitle: 'Legato & Slides',
    items: [
     { id: 'hp',          sym: 'H/P', lbl: '击勾', enLbl: 'H/P',    tip: '击弦/勾弦自动判定 (H)', enTip: 'Hammer-On / Pull-Off (H)' },
     { id: 'slideLegato', sym: 'S',   lbl: '连滑', enLbl: 'Slide',  tip: '连滑 · 落点不重拨 (S)', enTip: 'Legato Slide · no re-pick (S)' },
     { id: 'slideShift',  sym: 'S·',  lbl: '滑拨', enLbl: 'Shift',  tip: '滑拨 · 落点重拨 (Shift+S)', enTip: 'Shift Slide · re-pick target (Shift+S)' },
     { id: 'slideIn',     sym: '↗',   lbl: '滑入', enLbl: 'Sl.In',  tip: '起音滑入', enTip: 'Slide In (Shift+Click toggles below/above)' },
     { id: 'slideOut',    sym: '↘',   lbl: '滑出', enLbl: 'Sl.Out', tip: '滑出收音', enTip: 'Slide Out (Shift+Click toggles down/up)' },
     { id: 'grace',       sym: '♪̸',   lbl: '倚音', enLbl: 'Grace',  tip: '倚音编辑弹窗 (Shift+G) · 右键移除', enTip: 'Grace Note Editor (Shift+G) · Right-click to remove' },
    ],
   },
   {
    id: 'lh-vib-bend', title: '揉推与点弦', enTitle: 'Vib, Bend & Tap',
    items: [
     { id: 'vibrato',     sym: '∿',   lbl: '揉弦', enLbl: 'Vib',    tip: '揉弦 (V) · Shift+点击/Shift+V 切换标准/宽揉/琴颈揉；长按或 Alt+点击选变体', enTip: 'Vibrato (V) · Shift+Click/Shift+V cycles std/wide/neck; Hold or Alt+Click for variants' },
     { id: 'bend',        sym: '⌒↑',  lbl: '推弦', enLbl: 'Bend',   tip: '交互式推弦编辑弹窗 (Shift+B) · 右键移除', enTip: 'Bend Curve Editor (Shift+B) · Right-click to remove' },
     { id: 'lht',         sym: 'L.H.',lbl: '左点', enLbl: 'L.Tap',  tip: '左手实音点弦 (L.H.)', enTip: 'Left-Hand Tapping (L.H.)' },
    ],
   },
   {
    id: 'lh-fret', title: '虚按与品丝', enTitle: 'Fret & Dead',
    items: [
     { id: 'dead',        sym: '×',   lbl: '制音', enLbl: 'Dead',   tip: '单弦制音 × (X)', enTip: 'Dead Note × (X)' },
     { id: 'buzz',        sym: 'B',   lbl: '打品', enLbl: 'Buzz',   tip: '单音打品（点击开关，Shift+点击切换档位）', enTip: 'Per-Note Fret Buzz (Click toggle, Shift+Click cycle)' },
    ],
   },
  ],
 },
 {
  id: 'righthand', title: '右手技巧', enTitle: 'Right Hand', cols: 3, iconCols: 4,
  sections: [
   {
    id: 'rh-strums', title: '拨扫与轮指', enTitle: 'Strums & Rolls',
    items: [
     { id: 'down',       sym: '↓',    lbl: '下扫', enLbl: 'Down',   tip: '下扫弦 (D)', enTip: 'Down Strum (D)' },
     { id: 'up',         sym: '↑',    lbl: '上扫', enLbl: 'Up',     tip: '上扫弦 (U)', enTip: 'Up Strum (U)' },
     { id: 'arpeggio',   sym: '〰',   lbl: '琶音', enLbl: 'Arp',    tip: '波浪琶音 ↓（Shift+点击切换 ↑）', enTip: 'Arpeggio Wave ↓ (Shift+Click toggles ↑)' },
     { id: 'ras',        sym: 'Ras.', lbl: '轮扫', enLbl: 'Rasg',   tip: '指弹/弗拉门戈轮扫（Shift+点击切换 ×2/×3/×4/×5）', enTip: 'Fingerstyle / Flamenco Rasgueado (Shift+Click cycles ×2/×3/×4/×5)' },
     { id: 'tremolo',    sym: '///',  lbl: '轮指', enLbl: 'Trem',   tip: '轮指快速拨弦 Tremolo（点击切换 32 分，Shift+点击切换 16/32/8 分）', enTip: 'Tremolo Picking /// (Click 32nd, Shift+Click cycles 16th/32nd/8th)' },
     { id: 'catchBrush', sym: '扫收', lbl: '轻收', enLbl: 'Catch',  tip: '轻扫收弦 Catch Brush', enTip: 'Catch Brush' },
     { id: 'clearTop',   sym: '留低', lbl: '短扫', enLbl: 'ClrTop', tip: '短扫留低音 Clear Top', enTip: 'Clear Top (Bass Ring)' },
     { id: 'lightMute',  sym: '轻×',  lbl: '轻闷', enLbl: 'Mute',   tip: '轻闷回程扫弦', enTip: 'Light Muted Return Brush' },
    ],
   },
   {
    id: 'rh-pluck', title: '触弦与止音', enTitle: 'Pluck & Stops',
    items: [
     { id: 'palmMute',  sym: 'P.M.', lbl: '闷音',   enLbl: 'P.Mute', tip: '掌侧有音高闷音 (P)', enTip: 'Palm Mute (P)' },
     { id: 'choke',     sym: '✕',    lbl: '切音',   enLbl: 'Choke',  tip: '右手有声切音止弦（切断全部延音并带掌腹闷响）', enTip: 'Audible Right-Hand Choke (cuts all ringing strings)' },
     { id: 'muteStop',  sym: '⫽',    lbl: '止音',   enLbl: 'Stop',   tip: '静音止弦（在休止、敲击或空白拍静音切断前音；在休止拍再次点击改为续响）', enTip: 'Silent String Stop (damps ringing on rest/hit/empty beats; click on rest to keep ringing)' },
     { id: 'zone',      sym: '⌖',    lbl: '弦区',   enLbl: 'Zone',   tip: '特殊拨弦区与短弦钟音（右键/长按可选近指板 S.T. / 桥边 Pont. / 夹后 / 枕后）', enTip: 'Special Pluck Zone (Right-click / long-press for Sul Tasto / Pont. / Behind Capo / Behind Nut)' },
     { id: 'nailClick', sym: '‹',    lbl: '甲触',   enLbl: 'Nail',   tip: '拨弦前指甲预触弦咔哒声 (Pre-Pluck Nail Click)', enTip: 'Pre-Pluck Fingernail Plant Click (‹)' },
     { id: 'snap',      sym: '⊕',    lbl: '巴托克', enLbl: 'Snap',   tip: '巴托克提弦回打品丝 (Bartók Snap Pizzicato)', enTip: 'Bartók Snap Pizzicato (⊕)' },
     { id: 'rht',       sym: 'RHT',  lbl: '右点',   enLbl: 'R.Tap',  tip: '右手实音点弦 (R.H.T.)', enTip: 'Right-Hand Tapping (R.H.T.)' },
    ],
   },
   {
    id: 'rh-harmonics', title: '泛音触点', enTitle: 'Harmonics',
    items: [
     { id: 'nh', sym: 'N.H.', lbl: '自然', enLbl: 'N.H.', tip: '自然泛音 5/7/12/19 品 (N)', enTip: 'Natural Harmonic 5/7/12/19 (N)' },
     { id: 'ah', sym: 'A.H.', lbl: '人工', enLbl: 'A.H.', tip: '人工泛音 +12 品（Shift+点击切换 +12/+7/+5/+9/+19 节点）(A)', enTip: 'Artificial Harmonic +12 (Shift+Click cycles +12/+7/+5/+9/+19) (A)' },
     { id: 'th', sym: 'T.H.', lbl: '拍泛', enLbl: 'T.H.', tip: '右手拍泛音（支持任意按弦品位，Shift+点击切换 +12/+7/+5/+19）(T)', enTip: 'Tapped Harmonic (open & fretted; Shift+Click cycles +12/+7/+5/+19) (T)' },
    ],
   },
   {
    id: 'rh-body', title: '打板与琴箱', enTitle: 'Body & Perc',
    items: [
     { id: 'am',        sym: 'AM↓',  lbl: '击弦', enLbl: 'AM',     tip: 'AM 指甲击弦（默认下扫 AM↓；Shift+点击切换 ↓/同击/↑；长按、右键或 Alt+点击选方向与声学修饰）', enTip: 'Attack Mute (AM↓ default; Shift+Click cycles ↓/Pick/↑; Hold, Right-Click or Alt+Click for variants & modifiers)' },
     { id: 'ta',        sym: 'TA',   lbl: '拇指', enLbl: 'Thumb',  tip: '拇指侧面击六弦', enTip: 'Thumb Attack (6th-string slap)' },
     { id: 'boardSlap', sym: '☒',    lbl: '板拍', enLbl: 'Slap',   tip: '指板末端与面板同拍', enTip: 'Fretboard & Top Slap' },
     { id: 'pm',        sym: 'PM',   lbl: '底鼓', enLbl: 'Kick',   tip: '掌根敲击音孔上方底鼓', enTip: 'Palm-Heel Kick above soundhole (PM)' },
     { id: 'hitDialog', sym: '5×5',  lbl: '敲箱', enLbl: '5×5',    tip: '打开 5 位置 × 5 部位琴箱敲击设置', enTip: 'Open 5×5 Acoustic Body Hit Setup' },
     { id: 'golpe',     sym: 'Π',    lbl: '护板', enLbl: 'Golpe',  tip: 'Golpe 护板敲击（Shift+点击切换手指/拇指上挑）', enTip: 'Golpe Pickguard Tap (Shift+Click toggles finger/thumb)' },
     { id: 'tambora',   sym: 'Tamb', lbl: '敲桥', enLbl: 'Tamb',   tip: '琴桥击弦共鸣 Tambora（掌侧/拇指击琴桥上方激发和弦与面板）', enTip: 'Tambora Bridge Strike (percussive bridge thump + warm chord resonance)' },
     { id: 'bodyBrush', sym: '≈',    lbl: '擦箱', enLbl: 'Swish',  tip: '琴箱持续擦刷音效 (Body Brush / Swish)', enTip: 'Sustained Body Brush / Wood Swish' },
     { id: 'scrape',    sym: '⇅',    lbl: '刮弦', enLbl: 'Scrape', tip: '缠弦纵向刮奏（Shift+点击切换 ↓下刮 / ↑上刮）', enTip: 'Wound-String Scrape (Shift+Click toggles ↓/↑)' },
    ],
   },
  ],
 },
 {
  id: 'bar', title: '小节与结构', enTitle: 'Bar & Structure', cols: 3, iconCols: 3, items: [
   { id: 'bar:add',     sym: '+',    lbl: '小节', enLbl: '+Bar',  tip: '在当前小节后新增小节', enTip: 'Insert new bar after current' },
   { id: 'bar:copy',    sym: '⧉',    lbl: '复制', enLbl: 'Dup',   tip: '复制当前小节并插入后方', enTip: 'Duplicate current bar' },
   { id: 'bar:delete',  sym: '−',    lbl: '删节', enLbl: 'Del',   tip: '删除当前小节', enTip: 'Delete current bar' },
   { id: 'bar:timeSig', sym: '4/4',  lbl: '拍号', enLbl: 'Meter', tip: '修改当前或后续小节拍号', enTip: 'Edit time signature' },
   { id: 'bar:section', sym: '|:|',  lbl: '反复', enLbl: 'Sect',  tip: '编辑段落标记、反复记号、反复跳房子与速度', enTip: 'Edit rehearsal sections, repeats, endings & tempo' },
   { id: 'bar:tuning',  sym: '♯',    lbl: '调弦', enLbl: 'Tune',  tip: '切换特殊调弦、单弦微调、变调夹与轨色', enTip: 'Configure tuning, capo & track color' },
   { id: 'bar:capo',    sym: 'C⇅',   lbl: '换夹', enLbl: 'Capo',  tip: '在当前小节中途换变调夹 / 蜘蛛变调夹', enTip: 'Mid-song capo / Spider Capo settings' },
   { id: 'bar:detune',  sym: 'Peg⇅', lbl: '拧弦', enLbl: 'Peg',   tip: '曲中动态调音弦钮（Keith Banjo Tuners 滑音变调 / 中途改调弦）', enTip: 'Mid-Song Peg Detuning / Keith Tuners (continuous glide or instant retune)' },
   { id: 'bar:chord',   sym: '⊞',    lbl: '和弦', enLbl: 'Chord', tip: '打开和弦指法库（28 种常用指法）', enTip: 'Open Chord Diagram Library (28 shapes)' },
   { id: 'bar:text',    sym: 'T✎',   lbl: '拍注', enLbl: 'Text',  tip: '拍点文字标注 (Shift+T) · 右键清除当前拍标注', enTip: 'Beat Text Annotation (Shift+T) · Right-click to clear' },
  ],
 },
];
for(const grp of PALETTE_GROUPS){
 if(Array.isArray(grp.sections) && !grp.items){
  grp.items = grp.sections.flatMap(sub => sub.items);
 }
}

const VARIANT_SPECS = {
 dot: {
  zh: '附点时值', en: 'Augmentation Dots',
  options: [
   { v: 1, sym: '·', zh: '单附点 (×1.5)', en: 'Single Dot (×1.5)', badge: '' },
   { v: 2, sym: '··', zh: '双附点 (×1.75)', en: 'Double Dot (×1.75)', badge: '··' },
  ],
 },
 triplet: {
  zh: '连音划分', en: 'Tuplet Division',
  options: [
   { v: 3, sym: '3', zh: '三连音 (3:2)', en: 'Triplet (3:2)', badge: '' },
   { v: 5, sym: '5', zh: '五连音 (5:4)', en: 'Quintuplet (5:4)', badge: '5' },
   { v: 6, sym: '6', zh: '六连音 (6:4)', en: 'Sextuplet (6:4)', badge: '6' },
  ],
 },
 slideIn: {
  zh: '起音滑入', en: 'Slide In',
  options: [
   { v: -2, sym: '↗2', zh: '低 2 品滑入', en: 'From 2 Frets Below', badge: '' },
   { v: -1, sym: '↗1', zh: '低 1 品滑入', en: 'From 1 Fret Below', badge: '↗1' },
   { v: -3, sym: '↗3', zh: '低 3 品滑入', en: 'From 3 Frets Below', badge: '↗3' },
   { v: 2,  sym: '↘2', zh: '高 2 品滑入', en: 'From 2 Frets Above', badge: '↘' },
   { v: 1,  sym: '↘1', zh: '高 1 品滑入', en: 'From 1 Fret Above', badge: '↘1' },
   { v: 3,  sym: '↘3', zh: '高 3 品滑入', en: 'From 3 Frets Above', badge: '↘3' },
  ],
 },
 slideOut: {
  zh: '滑出收音', en: 'Slide Out',
  options: [
   { v: 'outDown', sym: '↘', zh: '向低音滑出', en: 'Slide Out Down', badge: '' },
   { v: 'outUp',   sym: '↗', zh: '向高音滑出', en: 'Slide Out Up', badge: '↗' },
  ],
 },
 vibrato: {
  zh: '揉弦类型', en: 'Vibrato Style',
  options: [
   { v: 'std',  sym: '∿', zh: '标准揉弦', en: 'Standard Vibrato', badge: '', enBadge: '' },
   { v: 'wide', sym: '≈', zh: '宽幅揉弦', en: 'Wide Vibrato', badge: '宽', enBadge: 'W' },
   { v: 'neck', sym: '⤿', zh: '琴颈揉弦', en: 'Neck Vibrato', badge: '颈', enBadge: 'Nk' },
  ],
 },
 buzz: {
  zh: '单音打品档位', en: 'Fret Buzz Level',
  options: [
   { v: 'auto',  sym: 'B',  zh: '随力度打品', en: 'Dynamic Buzz', badge: '', enBadge: '' },
   { v: 'light', sym: 'B-', zh: '轻碰品丝', en: 'Light Buzz', badge: '轻', enBadge: 'Lt' },
   { v: 'grit',  sym: 'B+', zh: '突出打品', en: 'Heavy Grit Buzz', badge: '重', enBadge: 'Hv' },
  ],
 },
 ah: {
  zh: '人工泛音节点', en: 'Artificial Harmonic Node',
  options: [
   { v: 12, sym: '+12', zh: '+12 品 · 八度', en: '+12 · Octave', badge: '' },
   { v: 7,  sym: '+7',  zh: '+7 品 · 八度+五度', en: '+7 · Oct + 5th', badge: '+7' },
   { v: 5,  sym: '+5',  zh: '+5 品 · 双八度', en: '+5 · 2 Octaves', badge: '+5' },
   { v: 9,  sym: '+9',  zh: '+9 品 · 双八度+三度', en: '+9 · 2 Oct + Maj3', badge: '+9' },
   { v: 19, sym: '+19', zh: '+19 品 · 高触点', en: '+19 · Upper Node', badge: '+19' },
  ],
 },
 th: {
  zh: '拍泛音节点', en: 'Tapped Harmonic Node',
  options: [
   { v: 12, sym: '+12', zh: '+12 品 · 八度', en: '+12 · Octave', badge: '' },
   { v: 7,  sym: '+7',  zh: '+7 品 · 八度+五度', en: '+7 · Oct + 5th', badge: '+7' },
   { v: 5,  sym: '+5',  zh: '+5 品 · 双八度', en: '+5 · 2 Octaves', badge: '+5' },
   { v: 19, sym: '+19', zh: '+19 品 · 高触点', en: '+19 · Upper Node', badge: '+19' },
  ],
 },
 ras: {
  zh: '轮扫连击数', en: 'Rasgueado Strokes',
  options: [
   { v: 2, sym: '×2', zh: '小轮扫 × 2', en: 'Rasgueado ×2', badge: '' },
   { v: 3, sym: '×3', zh: '小轮扫 × 3', en: 'Rasgueado ×3', badge: '×3' },
   { v: 4, sym: '×4', zh: '弗拉门戈 × 4', en: 'Rasgueado ×4', badge: '×4' },
   { v: 5, sym: '×5', zh: '五连轮扫 × 5', en: 'Rasgueado ×5', badge: '×5' },
  ],
 },
 arpeggio: {
  zh: '波浪琶音方向', en: 'Arpeggio Direction',
  options: [
   { v: 'down', sym: '↓', zh: '下扫波浪琶音', en: 'Arpeggio Down', badge: '' },
   { v: 'up',   sym: '↑', zh: '上扫波浪琶音', en: 'Arpeggio Up', badge: '↑' },
  ],
 },
 golpe: {
  zh: '护板敲击方式', en: 'Golpe Strike',
  options: [
   { v: 0, sym: 'Π',  zh: '手指敲击护板', en: 'Finger Golpe', badge: '' },
   { v: 1, sym: 'Π↑', zh: '拇指上挑护板', en: 'Thumb Up Golpe', badge: '↑' },
  ],
 },
 scrape: {
  zh: '缠弦刮奏方向', en: 'Wound Scrape Direction',
  options: [
   { v: 0, sym: '↓', zh: '缠弦向下刮奏', en: 'Scrape Down', badge: '' },
   { v: 1, sym: '↑', zh: '缠弦向上刮奏', en: 'Scrape Up', badge: '↑' },
  ],
 },
 accent: {
  zh: '重音强度', en: 'Accent Weight',
  options: [
   { v: 'normal', sym: '>', zh: '普通重音 >', en: 'Accent >', badge: '' },
   { v: 'heavy',  sym: '^', zh: '强重音 Marcato ^', en: 'Heavy Accent ^', badge: '^' },
  ],
 },
 tremolo: {
  zh: '轮指音值速度', en: 'Tremolo Subdivision',
  options: [
   { v: 3, sym: '///', zh: '三十二分轮指', en: '32nd Tremolo ///', badge: '' },
   { v: 2, sym: '//',  zh: '十六分轮指', en: '16th Tremolo //', badge: '16' },
   { v: 1, sym: '/',   zh: '八分轮指', en: '8th Tremolo /', badge: '8' },
  ],
 },
 zone: {
  zh: '拨弦区 / 短弦钟音', en: 'Pluck Zone / Chime',
  options: [
   { v: 'bridge', sym: 'Pont.', zh: '靠琴桥拨弦 (金属亮音)', en: 'Sul Ponticello (Near Bridge)', badge: '', enBadge: '' },
   { v: 'tasto',  sym: 'S.T.',  zh: '近指板拨弦 (温润圆厚)', en: 'Sul Tasto (Over Fingerboard)', badge: '指', enBadge: 'ST' },
   { v: 'capo',   sym: '夹后',  zh: '变调夹后短弦钟音', en: 'Behind-Capo Chime', badge: '夹', enBadge: 'Cp' },
   { v: 'nut',    sym: '枕后',  zh: '琴枕后短弦钟音', en: 'Behind-Nut Chime', badge: '枕', enBadge: 'Nt' },
  ],
 },
 am: {
  zh: 'AM 指甲击弦与修饰', en: 'Attack Mute (AM)',
  options: [
   { v: 'down', sym: 'AM↓', zh: 'AM 下扫击弦（经典指弹）',         en: 'Downward Nail Brush (AM↓)',   badge: '↓', enBadge: '↓' },
   { v: 'pick', sym: 'AM',  zh: 'AM 同击点弦（垂直不扫）',         en: 'Simultaneous Nail Pick (AM)', badge: '·', enBadge: 'Pk' },
   { v: 'up',   sym: 'AM↑', zh: 'AM 上挑击弦',                     en: 'Upward Nail Brush (AM↑)',     badge: '↑', enBadge: '↑' },
   { v: 'mod',  sym: 'AM⚙', zh: 'AM 声学修饰（轻触/桥边/闷高音）…', en: 'AM Acoustic Modifiers…',      badge: '',  enBadge: '' },
  ],
 },
};

let _variantMenuEl = null;
let _variantMenuAC = null;
let _variantMenuStateKey = '';
let _variantMenuAnchor = null;
let _lpConsumedBtn = null;
let _pendingGridSpec = { len: 0, dots: 0, tuplet: 0 };

function getPendingGridSpec(){
 return { ..._pendingGridSpec };
}

function getCursorStateKey(host){
 const p = host?.getProject?.();
 const cur = host?.getPos?.();
 if(!p || !cur) return '';
 return `${p.activeTrack || 0}:${cur.i}:${cur.x}:${cur.s}:${p.bars?.length || 0}`;
}

function closeVariantMenu(restoreFocus = false){
 if(_variantMenuAC){ _variantMenuAC.abort(); _variantMenuAC = null; }
 if(_variantMenuEl){ _variantMenuEl.remove(); _variantMenuEl = null; }
 const prevAnchor = _variantMenuAnchor;
 _variantMenuAnchor = null;
 _variantMenuStateKey = '';
 if(restoreFocus && prevAnchor && prevAnchor.isConnected && typeof prevAnchor.focus === 'function'){
  prevAnchor.focus();
 }
}

function getActiveVariantValue(host, act){
 const p = host.getProject(), cur = host.getPos();
 const b = p?.bars?.[cur?.i];
 if(!b) return null;
 const c = b.cols?.[cur.x] || null;
 const r = getBeatAt(b, cur.x);
 const f = c?.f?.[cur.s] ?? null;
 const fx = c?.fx?.[cur.s] || {};
 const rawLen = (r?.rest || r?.tie || (autoShift && r?.len)) ? r.len : (fx.len ?? (r?.len || host.getStep()));
 if(act === 'dot'){
  if(r?.dots === 2 || DOUBLE_DOTTED_LENS.includes(rawLen)) return 2;
  if(r?.dots === 1 || DOTTED_LENS.includes(rawLen)) return 1;
  return null;
 }
 if(act === 'triplet'){
  if(r?.tuplet === 6 || (!r && _pendingGridSpec.len === rawLen && _pendingGridSpec.tuplet === 6)) return 6;
  if(r?.tuplet === 5 || QUINT_REV[rawLen]) return 5;
  if(r?.tuplet === 3 || TRIPLET_REV[rawLen]) return 3;
  return null;
 }
 if(act === 'slideIn') return fx.entry || null;
 if(act === 'slideOut'){
  if(!fx.exit) return null;
  return (fx.slide || 0) > 0 ? 'outUp' : 'outDown';
 }
 if(act === 'vibrato'){
  if(c?.neckVib || fx.neckVib) return 'neck';
  if(fx.wideVib) return 'wide';
  if(fx.vib) return 'std';
  return null;
 }
 if(act === 'buzz') return (fx.buzzMode && fx.buzzMode !== 'off') ? fx.buzzMode : null;
 if(act === 'ah'){
  if(f == null || fx.tapH) return null;
  const open = (getEffectiveTuningAt(p, cur.i, cur.x, { settled: true })[cur.s] ?? STD_TUNING[cur.s]) + getEffectiveCapoAt(p, cur.i, cur.x)[cur.s];
  if(!(fx.harmonicType === 2 || colIsOctaveHarmonic(fx, open, f))) return null;
  if(typeof harmonicNodeOffset === 'function') return harmonicNodeOffset(fx, f, open);
  return fx.touch != null && fx.touch > f ? (fx.touch - f) : 12;
 }
 if(act === 'th'){
  if(!fx.tapH) return null;
  if(fx.beforeTH?.fret === 0) return f;
  if(fx.harmonicType === 2){
   const open = (getEffectiveTuningAt(p, cur.i, cur.x, { settled: true })[cur.s] ?? STD_TUNING[cur.s]) + getEffectiveCapoAt(p, cur.i, cur.x)[cur.s];
   return typeof harmonicNodeOffset === 'function' ? harmonicNodeOffset(fx, f, open) : (fx.touch != null && fx.touch > f ? (fx.touch - f) : 12);
  }
  return PRIMARY_NH_FRETS.includes(f) ? f : 12;
 }
 if(act === 'ras') return c?.roll || null;
 if(act === 'arpeggio') return (c?.arpeggio === 'down' || c?.arpeggio === 'up') ? c.arpeggio : null;
 if(act === 'golpe'){
  const hit = (b.sfx || []).find(se => se[0] === cur.x && se[1] === 'golpe');
  return hit ? (hit[3] === 1 ? 1 : 0) : null;
 }
 if(act === 'scrape'){
  const hit = (b.sfx || []).find(se => se[0] === cur.x && se[1] === 'scrape');
  return hit ? (hit[3] === 1 ? 1 : 0) : null;
 }
 if(act === 'accent'){
  const acc = fx.accent || 0;
  return acc >= 20 ? 'heavy' : acc > 5 ? 'normal' : null;
 }
 if(act === 'tremolo') return fx.tremolo || null;
 if(act === 'zone') return fx.zone || null;
 if(act === 'am'){
  if(!c?.am) return null;
  return c.mode === 'up' ? 'up' : c.mode === 'pick' ? 'pick' : 'down';
 }
 return null;
}

function openVariantMenu(anchorEl, rawHost, act){
 const spec = VARIANT_SPECS[act];
 if(!spec || typeof document === 'undefined') return false;
 closeVariantMenu();
 ensureStyles();
 const host = normalizeHost(rawHost);
 const en = isEn();
 const curVal = getActiveVariantValue(host, act);
 const p = host.getProject(), cur = host.getPos();
 const curCol = p?.bars?.[cur?.i]?.cols?.[cur?.x] || null;
 const curFret = curCol?.f?.[cur?.s] ?? null;
 const curFx = curCol?.fx?.[cur?.s] || {};
 const isNatHarm = !!(curFx.pitch != null && curFx.harmonicType !== 2);

 const menu = document.createElement('div');
 menu.id = 'gtpVariantMenu';
 menu.className = 'gtp-var-menu';
 menu.setAttribute('role', 'menu');
 menu.setAttribute('aria-label', en ? spec.en : spec.zh);

 const head = document.createElement('div');
 head.className = 'gtp-var-head';
 head.innerHTML = `<span>${uEsc(en ? spec.en : spec.zh)}</span><small>${en ? 'Choose variant' : '选择变体'}</small>`;
 menu.append(head);

 const list = document.createElement('div');
 list.className = 'gtp-var-list';
 const amModTags = [];
 if(act === 'am' && curCol?.am){
  if(curCol.glance) amModTags.push(en ? 'Gl' : '轻');
  if(curCol.nearBridge) amModTags.push(en ? 'Br' : '桥');
  if(curCol.muteHigh) amModTags.push(en ? 'MH' : '闷高');
 }
 const optBtns = [];
 for(const opt of spec.options){
  const btn = document.createElement('button');
  btn.type = 'button';
  const isAmModOpt = act === 'am' && opt.v === 'mod';
  const isOptOn = isAmModOpt ? amModTags.length > 0 : (curVal === opt.v);
  btn.className = 'gtp-var-opt' + (isOptOn ? ' on' : '');
  if(isAmModOpt){
   btn.setAttribute('role', 'menuitem');
   if(amModTags.length) btn.dataset.amModActive = 'true';
  }else{
   btn.setAttribute('role', 'menuitemradio');
   btn.setAttribute('aria-checked', String(curVal === opt.v));
  }
  btn.dataset.varIdx = String(spec.options.indexOf(opt));
  let isDisabled = false;
  if(act === 'slideOut' && curFret != null){
   if(opt.v === 'outDown' && curFret <= 0) isDisabled = true;
   if(opt.v === 'outUp' && curFret >= 36) isDisabled = true;
  }else if(act === 'vibrato'){
   if((opt.v === 'std' || opt.v === 'wide') && (curFret == null || curFret <= 0 || isNatHarm)) isDisabled = true;
   if(opt.v === 'neck' && !(curCol && colHasPitch(curCol))) isDisabled = true;
  }
  btn.disabled = isDisabled;
  const subTagHtml = isAmModOpt && amModTags.length ? `<span class="gtp-var-sub">${uEsc(amModTags.join('/'))}</span>` : '';
  btn.innerHTML = `<span class="sym">${uEsc(opt.sym)}</span><span>${uEsc(en ? opt.en : opt.zh)}</span>${subTagHtml}`;
  btn.addEventListener('click', ev => {
   ev.stopPropagation();
   if(btn.disabled) return;
   _lpConsumedBtn = null;
   closeVariantMenu();
   dispatchPaletteAction(host, act, { variant: opt.v });
   syncPalette(host);
  });
  list.append(btn);
  if(!isDisabled) optBtns.push(btn);
 }
 if(curVal != null){
  const offBtn = document.createElement('button');
  offBtn.type = 'button';
  offBtn.className = 'gtp-var-opt off-opt';
  offBtn.setAttribute('role', 'menuitem');
  offBtn.innerHTML = `<span class="sym">✕</span><span>${en ? 'Turn Off / Remove' : '关闭 / 取消'}</span>`;
  offBtn.addEventListener('click', ev => {
   ev.stopPropagation();
   _lpConsumedBtn = null;
   closeVariantMenu();
   dispatchPaletteAction(host, act, { forceOff: true });
   syncPalette(host);
  });
  list.append(offBtn);
  optBtns.push(offBtn);
 }
 menu.append(list);
 document.body.append(menu);
 _variantMenuEl = menu;
 _variantMenuAnchor = anchorEl;
 _variantMenuStateKey = getCursorStateKey(host);

 const rect = anchorEl.getBoundingClientRect();
 const mw = menu.offsetWidth || 190;
 const mh = menu.offsetHeight || 160;
 const vw = window.innerWidth || 1024;
 const vh = window.innerHeight || 768;
 const inBottomPad = !!(anchorEl.closest?.('#gtpTouchPad') || (!anchorEl.closest?.('#gtpPalette') && rect.bottom > vh * 0.72));
 let left, top;
 if(inBottomPad){
  left = uClamp(rect.left + rect.width / 2 - mw / 2, 8, Math.max(8, vw - mw - 8));
  top = rect.top - mh - 8;
  if(top < 8) top = Math.min(vh - mh - 8, rect.bottom + 8);
 }else{
  const palRect = anchorEl.closest?.('#gtpPalette')?.getBoundingClientRect();
  left = (palRect ? palRect.right : rect.right) + 6;
  if(left + mw > vw - 8) left = (palRect ? palRect.left : rect.left) - mw - 6;
  if(left < 8) left = uClamp(rect.left, 8, Math.max(8, vw - mw - 8));
  top = rect.top - 4;
  if(top + mh > vh - 10) top = Math.max(8, vh - mh - 10);
 }
 if(top < 8) top = 8;
 menu.style.left = `${Math.round(left)}px`;
 menu.style.top = `${Math.round(top)}px`;

 const openedAt = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
 const ac = new AbortController();
 _variantMenuAC = ac;
 const sig = { signal: ac.signal };

 document.addEventListener('pointerdown', ev => {
  const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  if((now - openedAt) < 24 && anchorEl.contains(ev.target)) return;
  if(!menu.contains(ev.target)) closeVariantMenu();
 }, { capture: true, signal: ac.signal });

 document.addEventListener('keydown', ev => {
  if(!_variantMenuEl || _variantMenuEl !== menu) return;
  if(ev.key === 'Escape'){
   ev.preventDefault();
   ev.stopPropagation();
   closeVariantMenu(true);
   return;
  }
  if(!optBtns.length) return;
  const curIdx = optBtns.indexOf(document.activeElement);
  if(ev.key === 'ArrowDown'){
   ev.preventDefault();
   ev.stopPropagation();
   optBtns[(curIdx + 1) % optBtns.length].focus();
  }else if(ev.key === 'ArrowUp'){
   ev.preventDefault();
   ev.stopPropagation();
   optBtns[(curIdx <= 0 ? optBtns.length : curIdx) - 1].focus();
  }else if(ev.key === 'Home'){
   ev.preventDefault();
   ev.stopPropagation();
   optBtns[0].focus();
  }else if(ev.key === 'End'){
   ev.preventDefault();
   ev.stopPropagation();
   optBtns[optBtns.length - 1].focus();
  }
 }, { capture: true, signal: ac.signal });

 window.addEventListener('resize', () => closeVariantMenu(), sig);
 window.addEventListener('blur', () => closeVariantMenu(), sig);

 const initFocus = optBtns.find(b => b.getAttribute('aria-checked') === 'true') || optBtns.find(b => b.classList.contains('on')) || optBtns[0];
 if(initFocus && typeof initFocus.focus === 'function') initFocus.focus({ preventScroll: true });
 return true;
}

const AUTO_SHIFT_KEY = 'genmu_auto_shift';
let autoShift = true;
try{ autoShift = localStorage.getItem(AUTO_SHIFT_KEY) !== 'off'; }catch{}

const PAL_LABEL_KEY = 'genmu_pal_labels_v1';
let _paletteLabeled = true;
let _lastPaletteLang = null;
try{ _paletteLabeled = localStorage.getItem(PAL_LABEL_KEY) !== 'icons'; }catch{}

const PAL_FOLDED_KEY = 'genmu_pal_folded_v1';
const DEFAULT_FOLDED_GROUPS = ['bar'];
const PALETTE_GROUP_IDS = new Set(PALETTE_GROUPS.map(g => g.id));
let _foldedGroups = null;

function loadFoldedGroups(){
 if(typeof localStorage !== 'undefined'){
  try{
   const raw = localStorage.getItem(PAL_FOLDED_KEY);
   if(raw != null){
    const parsed = JSON.parse(raw);
    if(Array.isArray(parsed)){
     return new Set(parsed.filter(id => typeof id === 'string' && PALETTE_GROUP_IDS.has(id)));
    }
   }
  }catch{}
 }
 return new Set(DEFAULT_FOLDED_GROUPS);
}

function saveFoldedGroups(set){
 if(typeof localStorage === 'undefined') return;
 try{
  localStorage.setItem(PAL_FOLDED_KEY, JSON.stringify([...set]));
 }catch{}
}

function getFoldedGroupSet(){
 if(!_foldedGroups) _foldedGroups = loadFoldedGroups();
 return _foldedGroups;
}

function applyGroupFoldDOM(sec, folded){
 if(!sec) return;
 sec.classList.toggle('folded', folded);
 const gh = sec.querySelector('.gtp-pal-ghead');
 if(gh){
  gh.setAttribute('aria-expanded', String(!folded));
  const en = isEn();
  gh.title = folded ? (en ? 'Expand category' : '展开此分类') : (en ? 'Collapse category' : '折叠此分类');
  const chev = gh.querySelector('.gtp-pal-chev');
  if(chev) chev.textContent = folded ? '▸' : '▾';
 }
}

function setGroupFolded(groupId, folded){
 if(!PALETTE_GROUP_IDS.has(groupId)) return false;
 const set = getFoldedGroupSet();
 const next = !!folded;
 if(next) set.add(groupId);
 else set.delete(groupId);
 saveFoldedGroups(set);
 if(_paletteEl){
  const sec = _paletteEl.querySelector(`.gtp-pal-group[data-group="${groupId}"]`);
  applyGroupFoldDOM(sec, next);
 }
 return next;
}

function toggleGroupFolded(groupId){
 if(!PALETTE_GROUP_IDS.has(groupId)) return false;
 return setGroupFolded(groupId, !getFoldedGroupSet().has(groupId));
}

function getFoldedGroups(){
 return [...getFoldedGroupSet()];
}

function syncPaletteLabelModeDOM(){
 if(!_paletteEl) return;
 const en = isEn();
 _paletteEl.classList.toggle('icon-only', !_paletteLabeled);
 _paletteEl.classList.toggle('lang-en', en);
 const modeBtn = _paletteEl.querySelector('[data-gtp-label-mode]');
 if(modeBtn){
  modeBtn.textContent = en ? (_paletteLabeled ? 'Text' : 'Icon') : (_paletteLabeled ? '图文' : '图标');
  modeBtn.setAttribute('aria-pressed', String(_paletteLabeled));
  const tip = en
   ? (_paletteLabeled ? 'Showing icon + label (click for compact icons only)' : 'Showing icons only (click to show technique labels)')
   : (_paletteLabeled ? '当前：图标+文字（点击切换纯图标紧凑模式）' : '当前：纯图标（点击显示技巧短签）');
  modeBtn.title = tip;
  modeBtn.setAttribute('aria-label', tip);
 }
 _paletteEl.querySelectorAll('.gtp-pal-grid').forEach(grid => {
  const cols = Number(_paletteLabeled ? grid.dataset.labeledCols : grid.dataset.iconCols) || 4;
  grid.classList.toggle('cols-3', cols === 3);
  grid.classList.toggle('cols-4', cols !== 3);
 });
}

function setPaletteLabeled(labeled, persist = true){
 _paletteLabeled = !!labeled;
 if(persist && typeof localStorage !== 'undefined'){
  try{ localStorage.setItem(PAL_LABEL_KEY, _paletteLabeled ? 'labeled' : 'icons'); }catch{}
 }
 syncPaletteLabelModeDOM();
 return _paletteLabeled;
}

function isPaletteLabeled(){
 return _paletteLabeled;
}

function mountPalette(el, rawHost){
 if(!el) return null;
 ensureStyles();
 _defaultHost = rawHost || _defaultHost;
 _paletteEl = el;
 _paletteButtons.clear();
 _lastPaletteLang = null;
 _foldedGroups = loadFoldedGroups();
 try{ _paletteLabeled = localStorage.getItem(PAL_LABEL_KEY) !== 'icons'; }catch{}
 const en = isEn();

 el.classList.add('gtp-palette');
 el.classList.toggle('collapsed', _paletteCollapsed);
 el.classList.toggle('icon-only', !_paletteLabeled);
 el.classList.toggle('lang-en', en);

 const frag = document.createDocumentFragment();
 const head = document.createElement('div');
 head.className = 'gtp-pal-head';
 const collapseTip = _paletteCollapsed
  ? (en ? 'Expand palette' : '展开技巧面板')
  : (en ? 'Collapse palette to icon rail' : '收起技巧面板，给乐谱留白');
 const modeTip = en
  ? (_paletteLabeled ? 'Showing icon + label (click for compact icons only)' : 'Showing icons only (click to show technique labels)')
  : (_paletteLabeled ? '当前：图标+文字（点击切换纯图标紧凑模式）' : '当前：纯图标（点击显示技巧短签）');
 const modeTxt = en ? (_paletteLabeled ? 'Text' : 'Icon') : (_paletteLabeled ? '图文' : '图标');
 head.innerHTML = `<span class="gtp-pal-title">${en ? 'Notation' : '记号面板'}</span><span class="gtp-pal-head-actions"><button type="button" class="gtp-pal-mode" data-gtp-label-mode aria-pressed="${_paletteLabeled}" title="${uEsc(modeTip)}" aria-label="${uEsc(modeTip)}">${modeTxt}</button><button type="button" class="gtp-pal-toggle" data-gtp-collapse aria-expanded="${!_paletteCollapsed}" title="${uEsc(collapseTip)}">${_paletteCollapsed ? '»' : '«'}</button></span>`;
 frag.append(head);

 const body = document.createElement('div');
 body.className = 'gtp-pal-body';

 for(const grp of PALETTE_GROUPS){
  const folded = _foldedGroups.has(grp.id);
  const sec = document.createElement('section');
  sec.className = 'gtp-pal-group' + (folded ? ' folded' : '');
  sec.dataset.group = grp.id;

  const gh = document.createElement('button');
  gh.type = 'button';
  gh.className = 'gtp-pal-ghead';
  gh.dataset.gtpGroupToggle = grp.id;
  gh.setAttribute('aria-expanded', String(!folded));
  gh.setAttribute('aria-controls', `gtp-pal-grid-${grp.id}`);
  gh.title = folded ? (en ? 'Expand category' : '展开此分类') : (en ? 'Collapse category' : '折叠此分类');
  gh.innerHTML = `<span class="gtp-pal-gtitle">${uEsc(en ? (grp.enTitle || grp.title) : grp.title)}</span><span class="gtp-pal-chev" aria-hidden="true">${folded ? '▸' : '▾'}</span>`;
  sec.append(gh);

  const grid = document.createElement('div');
  grid.id = `gtp-pal-grid-${grp.id}`;
  const labeledCols = grp.cols || 4;
  const iconCols = grp.iconCols || labeledCols;
  const effCols = _paletteLabeled ? labeledCols : iconCols;
  grid.dataset.labeledCols = String(labeledCols);
  grid.dataset.iconCols = String(iconCols);
  grid.className = 'gtp-pal-grid' + (effCols === 3 ? ' cols-3' : ' cols-4');

  const sections = Array.isArray(grp.sections) && grp.sections.length
   ? grp.sections
   : [{ id: grp.id, title: '', enTitle: '', pureSymbol: !!grp.pureSymbol, isDyn: !!grp.isDyn, items: grp.items }];

  for(const sub of sections){
   if(sub.title){
    const sh = document.createElement('div');
    sh.className = 'gtp-pal-subhead';
    sh.dataset.subhead = sub.id;
    sh.dataset.zh = sub.title;
    sh.dataset.en = sub.enTitle || sub.title;
    sh.textContent = en ? (sub.enTitle || sub.title) : sub.title;
    grid.append(sh);
   }
   const isPure = sub.pureSymbol != null ? !!sub.pureSymbol : !!grp.pureSymbol;
   const isDyn = sub.isDyn != null ? !!sub.isDyn : !!grp.isDyn;
   for(const item of sub.items){
    const btn = document.createElement('button');
    btn.type = 'button';
    const showLbl = !isPure && !!item.lbl;
    const hasVar = !!VARIANT_SPECS[item.id];
    btn.className = 'gtp-pal-btn' + (isDyn ? ' dyn' : '') + (showLbl ? ' has-lbl' : '') + (hasVar ? ' has-variants' : '');
    btn.dataset.gtpAct = item.id;
    btn.dataset.gtpTip = item.tip;
    btn.dataset.gtpTipEn = item.enTip || item.tip;
    if(sub.id) btn.dataset.gtpSub = sub.id;
    const initTip = en ? (item.enTip || item.tip) : item.tip;
    btn.title = initTip;
    btn.setAttribute('aria-label', initTip);
    const badgeHtml = hasVar ? '<span class="gtp-var-badge" hidden></span>' : '';
    if(showLbl){
     btn.dataset.gtpLbl = item.lbl;
     btn.dataset.gtpLblEn = item.enLbl || item.lbl;
     btn.innerHTML = `${renderPaletteIcon(item.id)}<span class="lbl">${uEsc(en ? (item.enLbl || item.lbl) : item.lbl)}</span>${badgeHtml}`;
    }else{
     btn.innerHTML = `${renderPaletteIcon(item.id)}${badgeHtml}`;
    }
    _paletteButtons.set(item.id, btn);
    grid.append(btn);
   }
  }
  sec.append(grid);
  body.append(sec);
 }
 frag.append(body);
 el.replaceChildren(frag);

 // Long-press (360ms, touch or mouse) on any multi-variant button opens #gtpVariantMenu
 if(el._gtpLongPressDown) el.removeEventListener('pointerdown', el._gtpLongPressDown);
 if(el._gtpLongPressMove) el.removeEventListener('pointermove', el._gtpLongPressMove);
 if(el._gtpLongPressUp) el.removeEventListener('pointerup', el._gtpLongPressUp);
 if(el._gtpLongPressCancel) el.removeEventListener('pointercancel', el._gtpLongPressCancel);
 let _lpTimer = null, _lpBtn = null, _lpX = 0, _lpY = 0;
 const cancelPalLp = () => { if(_lpTimer){ clearTimeout(_lpTimer); _lpTimer = null; } _lpBtn = null; };
 el._gtpLongPressDown = ev => {
  cancelPalLp();
  _lpConsumedBtn = null;
  if(ev.button && ev.button !== 0) return;
  const btn = ev.target.closest('[data-gtp-act]');
  if(!btn || !VARIANT_SPECS[btn.dataset.gtpAct]) return;
  _lpBtn = btn; _lpX = ev.clientX; _lpY = ev.clientY;
  _lpTimer = setTimeout(() => {
   const target = _lpBtn;
   _lpTimer = null; _lpBtn = null;
   if(!target) return;
   _lpConsumedBtn = target;
   openVariantMenu(target, rawHost, target.dataset.gtpAct);
  }, 360);
 };
 el._gtpLongPressMove = ev => {
  if(!_lpTimer) return;
  if(Math.hypot(ev.clientX - _lpX, ev.clientY - _lpY) > 8) cancelPalLp();
 };
 el._gtpLongPressUp = cancelPalLp;
 el._gtpLongPressCancel = cancelPalLp;
 el.addEventListener('pointerdown', el._gtpLongPressDown);
 el.addEventListener('pointermove', el._gtpLongPressMove);
 el.addEventListener('pointerup', el._gtpLongPressUp);
 el.addEventListener('pointercancel', el._gtpLongPressCancel);

 // Single delegated click handler (replace previous if remounted)
 if(el._gtpClickHandler) el.removeEventListener('click', el._gtpClickHandler);
 el._gtpClickHandler = ev => {
  if(_lpConsumedBtn && _lpConsumedBtn.contains(ev.target)){
   _lpConsumedBtn = null;
   return;
  }
  _lpConsumedBtn = null;
  const modeBtn = ev.target.closest('[data-gtp-label-mode]');
  if(modeBtn){
   if(ev.detail > 0) modeBtn.blur();
   setPaletteLabeled(!_paletteLabeled, true);
   return;
  }
  const collapseBtn = ev.target.closest('[data-gtp-collapse]');
  if(collapseBtn){
   if(ev.detail > 0) collapseBtn.blur();
   setPaletteCollapsed(!_paletteCollapsed);
   return;
  }
  const groupBtn = ev.target.closest('[data-gtp-group-toggle]');
  if(groupBtn){
   groupBtn.blur();
   toggleGroupFolded(groupBtn.dataset.gtpGroupToggle);
   return;
  }
  const btn = ev.target.closest('[data-gtp-act]');
  if(!btn) return;
  btn.blur(); // Return keyboard flow immediately to the score
  const act = btn.dataset.gtpAct;
  if(ev.altKey && VARIANT_SPECS[act]){
   openVariantMenu(btn, rawHost, act);
   return;
  }
  const host = normalizeHost(rawHost);
  dispatchPaletteAction(host, act, { shiftKey: !!ev.shiftKey });
 };
 el.addEventListener('click', el._gtpClickHandler);

 // Right-click opens variant menu for multi-variant buttons, or removes non-variant techniques
 if(el._gtpContextHandler) el.removeEventListener('contextmenu', el._gtpContextHandler);
 el._gtpContextHandler = ev => {
  if(_lpConsumedBtn && _lpConsumedBtn.contains(ev.target)){ ev.preventDefault(); return; }
  const btn = ev.target.closest('[data-gtp-act]');
  if(!btn) return;
  const act = btn.dataset.gtpAct;
  if(VARIANT_SPECS[act]){
   ev.preventDefault();
   btn.blur();
   openVariantMenu(btn, rawHost, act);
   return;
  }
  if(act === 'bar:text'){
   ev.preventDefault();
   btn.blur();
   dispatchPaletteAction(normalizeHost(rawHost), 'bar:text', { forceOff: true });
   return;
  }
  if(act.startsWith('dur:') || act.startsWith('dyn:') || act.startsWith('bar:') || act === 'clearFx') return;
  ev.preventDefault();
  btn.blur();
  const host = normalizeHost(rawHost);
  dispatchPaletteAction(host, act, { forceOff: true });
 };
 el.addEventListener('contextmenu', el._gtpContextHandler);

 syncPalette(rawHost);
 return el;
}

function setPaletteCollapsed(collapsed){
 _paletteCollapsed = !!collapsed;
 if(!_paletteEl) return;
 _paletteEl.classList.toggle('collapsed', _paletteCollapsed);
 const btn = _paletteEl.querySelector('[data-gtp-collapse]');
 if(btn){
  const en = isEn();
  btn.textContent = _paletteCollapsed ? '»' : '«';
  btn.setAttribute('aria-expanded', String(!_paletteCollapsed));
  btn.title = _paletteCollapsed
   ? (en ? 'Expand palette' : '展开技巧面板')
   : (en ? 'Collapse palette to icon rail' : '收起技巧面板，给乐谱留白');
 }
}

function dispatchPaletteAction(host, act, opts){
 if(act === 'autoShift'){
  autoShift = !opts.forceOff && !autoShift;
  try{ localStorage.setItem(AUTO_SHIFT_KEY, autoShift ? 'on' : 'off'); }catch{}
  host.redraw();
  syncPalette(host);
  host.notify(isEn() ? (autoShift ? 'Auto shift on' : 'Auto shift off') : (autoShift ? '自动顺延已开启' : '自动顺延已关闭'));
 }else if(act.startsWith('dur:')){
  setDuration(host, Number(act.slice(4)));
 }else if(act.startsWith('dyn:')){
  setDynamic(host, Number(act.slice(4)));
 }else if(act === 'bar:add'){
  host.addBar();
 }else if(act === 'bar:copy'){
  host.copyBar();
 }else if(act === 'bar:delete'){
  host.deleteBar();
 }else if(act === 'bar:timeSig'){
  openTimeSigDialog(host);
 }else if(act === 'bar:section'){
  openSectionDialog(host);
 }else if(act === 'bar:tuning'){
  openTuningDialog(host);
 }else if(act === 'bar:capo'){
  openBarCapoDialog(host);
 }else if(act === 'bar:detune'){
  openPegDetuneDialog(host);
 }else if(act === 'bar:chord'){
  openChordDialog(host);
 }else if(act === 'bar:text'){
  if(opts?.forceOff){
   const p = host.getProject(), cur = host.getPos();
   const b = p?.bars?.[cur?.i];
   if(b?.annotations?.[cur.x]){
    host.change(() => {
     delete b.annotations[cur.x];
     if(!Object.keys(b.annotations).length) delete b.annotations;
    }, false);
    host.notify(isEn() ? 'Beat annotation cleared' : '已清除当前拍标注');
   }
  }else{
   openBeatTextDialog(host);
  }
 }else{
  host.applyTechnique(act, opts);
 }
}

function syncPalette(rawHost){
 if(!_paletteEl || !_paletteButtons.size) return;
 const host = normalizeHost(rawHost);
 if(_variantMenuEl && _variantMenuStateKey && getCursorStateKey(host) !== _variantMenuStateKey){
  closeVariantMenu();
 }
 const p = host.getProject();
 const cur = host.getPos();
 if(!p || !cur) return;
 const b = p.bars[cur.i];
 if(!b) return;
 const c = b.cols?.[cur.x] || null;
 const r = getBeatAt(b, cur.x);
 const f = c?.f?.[cur.s] ?? null;
 const fx = c?.fx?.[cur.s] || {};
 const barCapos = getEffectiveCapoAt(p, cur.i, cur.x);
 const barTuning = getEffectiveTuningAt(p, cur.i, cur.x, { settled: true });
 const open = (barTuning[cur.s] ?? STD_TUNING[cur.s]) + barCapos[cur.s];
 const isRest = !!(r?.rest && !colHasPitch(c));
 const isTie = !!(r?.tie && !colHasPitch(c));

 // Effective duration
 const rawLen = (isRest || isTie || (autoShift && r?.len)) ? r.len : (fx.len ?? (r?.len || host.getStep()));
 const activeTuplet = (r?.tuplet && r.tuplet > 1) ? r.tuplet : ((!r && _pendingGridSpec.len === rawLen && _pendingGridSpec.tuplet) ? _pendingGridSpec.tuplet : (QUINT_REV[rawLen] ? 5 : TRIPLET_REV[rawLen] ? 3 : 0));
 const isTriplet = activeTuplet > 1;
 const activeDots = r?.dots > 0 ? r.dots : (DOUBLE_DOTTED_LENS.includes(rawLen) ? 2 : DOTTED_LENS.includes(rawLen) ? 1 : 0);
 const isDot = activeDots > 0;
 let baseLen = rawLen;
 if(QUINT_REV[baseLen]) baseLen = QUINT_REV[baseLen];
 else if(TRIPLET_REV[baseLen]) baseLen = TRIPLET_REV[baseLen];
 else if(activeDots === 2) baseLen = Math.round(baseLen * 4 / 7);
 else if(activeDots === 1) baseLen = Math.round(baseLen * 2 / 3);
 // Snap baseLen to nearest canonical duration
 let activeDur = DURATIONS.reduce((best, d) => Math.abs(d - baseLen) < Math.abs(best - baseLen) ? d : best, 480);

 const n = getNoteAt(p, cur.i, cur.x, cur.s);
 const next = getNearby(p, n, 1);
 const prev = getNearby(p, n, -1);
 const lKind = getLinkKind(n, next);
 const prevKind = prev && !prev.fx.exit ? getLinkKind(prev, n) : '';
 const dyn = nearestDynamic(c?.v ?? (typeof defaultV !== 'undefined' ? defaultV : 76));
 const hasColTapH = !!(c?.tapH || Object.values(c?.fx || {}).some(v => v?.tapH));
 const isPmHit = h => typeof _normGpHitKind === 'function'
  ? _normGpHitKind(h, p.pmBass) === 'pm'
  : (h[2] === 'pm' || (p.pmBass && (!h[2] || h[2] === 'body') && h[3] == null));
 const hasPmHit = !!b.hits?.some(h => h[0] === cur.x && isPmHit(h));
 const hasBodyHit = !!b.hits?.some(h => h[0] === cur.x && !isPmHit(h));
 const curSfx = (b.sfx || []).filter(se => se[0] === cur.x);
 const chordCount = c ? c.f.filter((v, j) => v != null && !c.fx?.[j]?.dead).length : 0;

 const activeMap = {
  autoShift,
  ['dur:' + activeDur]: true,
  dot: isDot,
  triplet: isTriplet,
  rest: isRest,
  letRing: !!(isTie || fx.naturalLength || fx.hold === 'hold'),
  ['dyn:' + dyn.v]: true,
  hp: lKind === 'hammer' || lKind === 'pull' || prevKind === 'hammer' || prevKind === 'pull' || fx.link === 'hammer' || fx.link === 'pull',
  slideLegato: lKind === 'slide' || prevKind === 'slide',
  slideShift: lKind === 'shift' || prevKind === 'shift',
  slideIn: !!fx.entry,
  slideOut: !!fx.exit,
  vibrato: !!(fx.vib || fx.wideVib || fx.neckVib || c?.neckVib),
  bend: !!(Array.isArray(fx.bend) && fx.bend.length >= 2),
  grace: !!(fx.grace && Number.isInteger(fx.grace.fret)),
  lht: fx.link === 'tap',
  dead: !!fx.dead,
  palmMute: !!(c && f != null && !fx.dead && (fx.mute || c.mode === 'mute')),
  buzz: !!(fx.buzzMode && fx.buzzMode !== 'off'),
  nh: !!(fx.pitch != null && !fx.tapH && fx.harmonicType !== 2),
  ah: !!(f != null && !fx.tapH && (fx.harmonicType === 2 || colIsOctaveHarmonic(fx, open, f))),
  th: f != null ? (typeof isStringTapH === 'function' ? isStringTapH(c, cur.s) : !!fx.tapH) : hasColTapH,
  ras: !!c?.roll,
  down: !!(c && !c.am && !c.arpeggio && c.mode === 'down'),
  up: !!(c && !c.am && !c.arpeggio && c.mode === 'up'),
  arpeggio: !!(c && chordCount >= 2 && (c.arpeggio === 'down' || c.arpeggio === 'up')),
  am: !!c?.am,
  amDown: !!(c?.am && c.mode === 'down'),
  amUp: !!(c?.am && c.mode === 'up'),
  amMod: !!(c?.am && (c.glance || c.nearBridge || c.muteHigh)),
  tambora: !!c?.tambora,
  rht: f != null
   ? (typeof isStringRightTap === 'function' ? isStringRightTap(c, cur.s) : !!(fx.rightTap || c?.rightTap))
   : (typeof hasAnyRightTap === 'function' ? hasAnyRightTap(c) : !!c?.rightTap),
  ta: !!c?.thumb,
  boardSlap: colIsBoardStroke(c),
  pm: hasPmHit,
  hitDialog: hasBodyHit,
  lightMute: !!(c && c.returnStyle === 'light' && colIsDeadStroke(c)),
  golpe: curSfx.some(se => se[1] === 'golpe'),
  bodyBrush: curSfx.some(se => se[1] === 'brush'),
  scrape: curSfx.some(se => se[1] === 'scrape'),
  choke: curSfx.some(se => se[1] === 'choke'),
  muteStop: !colHasPitch(c) && !!(Array.isArray(b.stops) && b.stops.includes(cur.x)),
  staccato: !!fx.short,
  accent: !!(fx.accent > 5),
  ghost: !!(fx.accent < -5),
  tremolo: !!(fx.tremolo >= 1 || (f == null && c && Object.values(c.fx || {}).some(v => v?.tremolo >= 1))),
  wideVib: !!fx.wideVib,
  neckVib: !!(c?.neckVib || fx.neckVib),
  catchBrush: !!c?.catchBrush,
  clearTop: !!c?.clearTop,
  snap: !!fx.snap,
  nailClick: !!fx.nailClick,
  zone: !!fx.zone,
  'bar:capo': b.capo != null || !!(Array.isArray(b.capoChanges) && b.capoChanges.length),
  'bar:detune': !!(Array.isArray(b.tuningChanges) && b.tuningChanges.length),
  'bar:text': !!(b.annotations?.[cur.x] && String(b.annotations[cur.x]).replace(/(?:^|\s*·?\s*)小轮扫[2345](?=\s|$|·)/g, '').trim()),
 };

 const toggleClearable = new Set([
  'dot', 'triplet', 'rest', 'letRing',
  'hp', 'slideLegato', 'slideShift', 'slideIn', 'slideOut', 'vibrato', 'lht', 'dead', 'palmMute', 'buzz',
  'nh', 'ah', 'th', 'ras', 'down', 'up', 'arpeggio', 'am', 'amDown', 'amUp', 'tambora', 'rht', 'ta', 'boardSlap', 'pm', 'lightMute',
  'golpe', 'bodyBrush', 'scrape', 'choke', 'muteStop',
  'staccato', 'accent', 'ghost', 'tremolo', 'wideVib', 'neckVib', 'catchBrush', 'clearTop', 'snap', 'nailClick', 'zone',
 ]);
 const hasAnyFx = [
  'letRing', 'hp', 'slideLegato', 'slideShift', 'slideIn', 'slideOut', 'vibrato', 'bend', 'grace', 'lht', 'dead', 'palmMute', 'buzz',
  'nh', 'ah', 'th', 'ras', 'down', 'up', 'arpeggio', 'am', 'amDown', 'amUp', 'amMod', 'tambora', 'rht', 'ta', 'boardSlap', 'pm', 'hitDialog', 'lightMute',
  'golpe', 'bodyBrush', 'scrape', 'choke', 'muteStop',
  'staccato', 'accent', 'ghost', 'tremolo', 'wideVib', 'neckVib', 'catchBrush', 'clearTop', 'snap', 'nailClick', 'zone',
 ].some(k => activeMap[k]);
 const needsNote = new Set(['hp', 'slideLegato', 'slideShift', 'slideIn', 'slideOut', 'vibrato', 'bend', 'grace', 'lht', 'dead', 'palmMute', 'buzz', 'nh', 'ah', 'staccato', 'accent', 'ghost', 'tremolo', 'wideVib', 'snap', 'nailClick', 'zone']);
 const en = isEn();
 const langChanged = _lastPaletteLang !== en;
 if(langChanged){
  _lastPaletteLang = en;
  const palTitle = _paletteEl.querySelector('.gtp-pal-title');
  if(palTitle) palTitle.textContent = en ? 'Notation' : '记号面板';
  syncPaletteLabelModeDOM();
  const foldedSet = getFoldedGroupSet();
  _paletteEl.querySelectorAll('.gtp-pal-ghead[data-gtp-group-toggle]').forEach(gh => {
   const gid = gh.dataset.gtpGroupToggle;
   const isFolded = foldedSet.has(gid);
   const grp = PALETTE_GROUPS.find(g => g.id === gid);
   const gtitle = gh.querySelector('.gtp-pal-gtitle');
   if(grp && gtitle) gtitle.textContent = en ? (grp.enTitle || grp.title) : grp.title;
   gh.title = isFolded ? (en ? 'Expand category' : '展开此分类') : (en ? 'Collapse category' : '折叠此分类');
  });
  _paletteEl.querySelectorAll('.gtp-pal-subhead[data-zh]').forEach(sh => {
   sh.textContent = en ? (sh.dataset.en || sh.dataset.zh) : sh.dataset.zh;
  });
  const collapseBtn = _paletteEl.querySelector('[data-gtp-collapse]');
  if(collapseBtn){
   collapseBtn.title = _paletteCollapsed
    ? (en ? 'Expand palette' : '展开技巧面板')
    : (en ? 'Collapse palette to icon rail' : '收起技巧面板，给乐谱留白');
  }
 }
 for(const [id, btn] of _paletteButtons){
  const on = !!activeMap[id];
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', String(on));
  if(langChanged){
   const lblEl = btn.querySelector('.lbl');
   if(lblEl && btn.dataset.gtpLbl){
    lblEl.textContent = en ? (btn.dataset.gtpLblEn || btn.dataset.gtpLbl) : btn.dataset.gtpLbl;
   }
  }
  if(id === 'clearFx'){
   btn.classList.toggle('dimmed', !hasAnyFx);
  }else if(id === 'muteStop'){
   btn.classList.toggle('dimmed', colHasPitch(c));
  }else{
   btn.classList.toggle('dimmed', f == null && needsNote.has(id) && !on);
  }
  const vSpec = VARIANT_SPECS[id];
  if(vSpec){
   const badgeEl = btn.querySelector('.gtp-var-badge');
   if(badgeEl){
    const curV = on ? getActiveVariantValue(host, id) : null;
    const matchOpt = curV != null ? vSpec.options.find(o => o.v === curV) : null;
    let badgeTxt = matchOpt ? (en ? (matchOpt.enBadge ?? matchOpt.badge ?? '') : (matchOpt.badge || '')) : '';
    if(id === 'am' && on && c && (c.glance || c.nearBridge || c.muteHigh)){
     badgeTxt = (badgeTxt || '↓') + '+';
    }
    badgeEl.textContent = badgeTxt;
    badgeEl.hidden = !badgeTxt;
   }
  }
  const baseTip = en ? (btn.dataset.gtpTipEn || btn.dataset.gtpTip || '') : (btn.dataset.gtpTip || '');
  let finalTip = baseTip;
  if(vSpec && !/长按|Alt\+|Hold|右键|Right-Click/i.test(finalTip)){
   finalTip += en ? ' · Hold, Right-Click or Alt+Click for variants' : ' · 长按、右键或 Alt+点击选择变体';
  }
  if(toggleClearable.has(id) && on){
   finalTip += (en ? ' · Click again to remove' : ' · 再次点击取消');
  }else if(id === 'hitDialog' && on){
   finalTip += (en ? ' · Right-click to remove' : ' · 右键直接移除');
  }
  if(finalTip){
   btn.title = finalTip;
   btn.setAttribute('aria-label', finalTip);
  }
 }
 if(_touchPadEl) syncTouchPad(host, activeMap);
}

// ============================================================================
// 2b. Zero-IME On-Screen Touch Fret & Tab Input Pad (`#gtpTouchPad`)
// ============================================================================
const TOUCH_PAD_KEY = 'genmu_touchpad_v1';
let _touchPadEl = null;
let _touchPadOpen = false;
let _touchRangeLatch = false;
let _touchRepeatDelay = null;
let _touchRepeatInterval = null;

function isCoarseTouchEnv(){
 try{
  return !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
 }catch(_){
  return false;
 }
}

let _touchRepeatPointerId = null;

function stopTouchRepeat(){
 if(_touchRepeatDelay){ clearTimeout(_touchRepeatDelay); _touchRepeatDelay = null; }
 if(_touchRepeatInterval){ clearInterval(_touchRepeatInterval); _touchRepeatInterval = null; }
 _touchRepeatPointerId = null;
}

function setTouchRangeMode(on){
 _touchRangeLatch = !!on;
 global.__genmuTouchRangeLatch = _touchRangeLatch;
 const btn = _touchPadEl?.querySelector('[data-tp-act="range"]');
 if(btn){
  btn.classList.toggle('on', _touchRangeLatch);
  btn.setAttribute('aria-pressed', String(_touchRangeLatch));
 }
 return _touchRangeLatch;
}

function isTouchRangeMode(){
 return _touchRangeLatch;
}

function isTouchPadSuppressed(){
 if(typeof document === 'undefined' || !document.body) return true;
 const cl = document.body.classList;
 return cl.contains('homing') || cl.contains('showcasing') || cl.contains('scoreReading') || cl.contains('reading') || cl.contains('standLocked');
}

function applyTouchPadVisibility(){
 const visible = _touchPadOpen && !isTouchPadSuppressed();
 if(!visible){
  stopTouchRepeat();
  if(_touchRangeLatch) setTouchRangeMode(false);
 }
 if(_touchPadEl){
  _touchPadEl.hidden = !visible;
 }
 if(typeof document !== 'undefined' && document.body){
  document.body.classList.toggle('touchPadOpen', visible);
  const toggleBtn = document.getElementById('toggleTouchPad');
  if(toggleBtn){
   toggleBtn.classList.toggle('on', _touchPadOpen);
   toggleBtn.setAttribute('aria-pressed', String(_touchPadOpen));
  }
 }
}

function toggleDeadAtCursor(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return false;
 const tr = typeof activeTrackOf === 'function' ? activeTrackOf(p) : null;
 if(tr && tr.kind === 'percussion'){
  host.notify(isEn() ? 'Dead note × applies to guitar tracks' : '闷音 × 仅适用于吉他音轨');
  return false;
 }
 const b = p.bars?.[cur.i];
 if(!b) return false;
 const col = b.cols?.[cur.x];
 if(col && col.f?.[cur.s] != null){
  host.applyTechnique('dead', {});
  return true;
 }
 // Atomic single-undo dead-note insertion on empty cell (no open-string pitch audition)
 host.change(() => {
  const c = b.cols[cur.x] ??= makeColumn('pick', 76);
  c.f[cur.s] = 0;
  c.fx ??= {};
  c.fx[cur.s] = { ...(c.fx[cur.s] || {}), dead: true };
 }, true);
 host.audition(b.cols[cur.x], false);
 return true;
}

function setTouchPadOpen(open, persist = true){
 _touchPadOpen = !!open;
 if(persist){
  try{ localStorage.setItem(TOUCH_PAD_KEY, _touchPadOpen ? 'open' : 'closed'); }catch(_){}
 }
 applyTouchPadVisibility();
 if(_touchPadOpen && _defaultHost) syncTouchPad(_defaultHost);
 return _touchPadOpen;
}

function isTouchPadOpen(){
 return _touchPadOpen;
}

function syncTouchPad(rawHost, activeMap){
 if(!_touchPadEl) return;
 applyTouchPadVisibility();
 const host = normalizeHost(rawHost);
 if(!activeMap && _paletteEl && _paletteButtons.size){
  syncPalette(host);
  return;
 }
 const p = host.getProject();
 const cur = host.getPos();
 if(!p || !cur) return;
 const en = isEn();
 const b = p.bars?.[cur.i];
 const tr = typeof activeTrackOf === 'function' ? activeTrackOf(p) : null;
 const isPerc = !!(tr && tr.kind === 'percussion');
 const c = b?.cols?.[cur.x] || null;
 const f = c?.f?.[cur.s] ?? null;
 const fx = c?.fx?.[cur.s] || {};
 const pending = isPerc ? '' : (typeof global.genmuFretInput?.getPendingDigits === 'function' ? global.genmuFretInput.getPendingDigits() : '');

 const locEl = _touchPadEl.querySelector('[data-tp-loc]');
 if(locEl){
  if(isPerc){
   locEl.textContent = en
    ? `Bar ${cur.i + 1} · Lane ${cur.s + 1} (Perc)`
    : `第 ${cur.i + 1} 小节 · 通道 ${cur.s + 1}（打击乐）`;
  }else{
   let shownFret = f;
   if(f != null && !fx.dead && host.getView?.()?.absoluteFrets){
    const capos = getEffectiveCapoAt(p, cur.i, cur.x);
    if(capos[cur.s] > 0) shownFret = f + capos[cur.s];
   }
   const fretTxt = fx.dead ? '×' : (shownFret != null ? (en ? `F${shownFret}` : `${shownFret}品`) : '—');
   const pendTxt = pending ? ` [${pending}_]` : '';
   locEl.textContent = en
    ? `Bar ${cur.i + 1} · S${cur.s + 1} ${fretTxt}${pendTxt}`
    : `第 ${cur.i + 1} 小节 · ${cur.s + 1}弦 ${fretTxt}${pendTxt}`;
  }
 }
 const guitarOnlyActs = ['dead', 'tie', 'hp', 'slideLegato', 'down', 'up', 'pm', 'boardSlap'];
 for(const gAct of guitarOnlyActs){
  const gb = _touchPadEl.querySelector(`[data-tp-act="${gAct}"]`);
  if(gb) gb.disabled = isPerc;
 }

 // Update localized labels
 const labels = en ? {
  range: 'Range', insp: 'Insp', hide: 'Hide', dead: '×', erase: '⌫', rest: 'Rest', tie: 'Tie',
  up: 'Str▲', down: 'Str▼', left: '◀Beat', right: 'Beat▶', addBar: '+Bar',
  hp: 'H/P', slide: 'Slide', strumD: '↓Strum', strumU: '↑Strum', pm: 'PM', slap: 'Slap',
 } : {
  range: '框选', insp: '属性', hide: '收起', dead: '×', erase: '⌫', rest: '休止', tie: '延音',
  up: '弦▲', down: '弦▼', left: '◀拍', right: '拍▶', addBar: '+小节',
  hp: 'H/P', slide: '滑', strumD: '↓扫', strumU: '↑扫', pm: 'PM', slap: '拍板',
 };
 _touchPadEl.setAttribute('aria-label', en ? 'Touch Fret Keypad' : '触屏品位键盘');
 _touchPadEl.querySelectorAll('[data-tp-label]').forEach(el => {
  const k = el.dataset.tpLabel;
  if(labels[k]) el.textContent = labels[k];
 });

 const map = activeMap || {};
 const syncAct = (sel, isOn) => {
  const el = _touchPadEl.querySelector(sel);
  if(!el) return;
  el.classList.toggle('on', !!isOn);
  el.setAttribute('aria-pressed', String(!!isOn));
 };
 syncAct('[data-tp-act="range"]', _touchRangeLatch);
 if(activeMap){
  syncAct('[data-tp-act="dead"]', !!fx.dead);
  syncAct('[data-tp-act="tie"]', !!map.letRing);
  syncAct('[data-tp-act="rest"]', !!map.rest);
  syncAct('[data-tp-act="dur:960"]', !!map['dur:960']);
  syncAct('[data-tp-act="dur:480"]', !!map['dur:480']);
  syncAct('[data-tp-act="dur:240"]', !!map['dur:240']);
  syncAct('[data-tp-act="dur:120"]', !!map['dur:120']);
  syncAct('[data-tp-act="dot"]', !!map.dot);
  syncAct('[data-tp-act="triplet"]', !!map.triplet);
  const tpDotBtn = _touchPadEl.querySelector('[data-tp-act="dot"]');
  if(tpDotBtn) tpDotBtn.textContent = getActiveVariantValue(host, 'dot') === 2 ? '..' : '.';
  const tpTripBtn = _touchPadEl.querySelector('[data-tp-act="triplet"]');
  if(tpTripBtn){
   const tv = getActiveVariantValue(host, 'triplet');
   tpTripBtn.textContent = tv === 5 ? '5' : tv === 6 ? '6' : '3';
  }
  syncAct('[data-tp-act="hp"]', !!map.hp);
  syncAct('[data-tp-act="slideLegato"]', !!map.slideLegato);
  syncAct('[data-tp-act="down"]', !!map.down);
  syncAct('[data-tp-act="up"]', !!map.up);
  syncAct('[data-tp-act="pm"]', !!map.pm);
  syncAct('[data-tp-act="boardSlap"]', !!map.boardSlap);
 }
}

function mountTouchPad(rawHost){
 if(typeof document === 'undefined') return null;
 _defaultHost = rawHost;
 let el = document.getElementById('gtpTouchPad');
 if(!el){
  el = document.createElement('section');
  el.id = 'gtpTouchPad';
  el.className = 'gtpTouchPad';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', isEn() ? 'Touch Fret Keypad' : '触屏品位键盘');
  const scorePanel = document.getElementById('scorePanel');
  const statusBar = document.getElementById('statusBar');
  if(scorePanel && statusBar && statusBar.parentNode === scorePanel){
   scorePanel.insertBefore(el, statusBar);
  }else{
   document.body.appendChild(el);
  }
 }
 _touchPadEl = el;

 el.innerHTML = `
  <div class="tpHead">
   <span class="tpLoc mono" data-tp-loc>第 1 小节 · 1弦 —</span>
   <div class="tpHeadBtns">
    <button type="button" class="tpChip" data-tp-act="range" aria-pressed="false" data-tp-label="range">框选</button>
    <button type="button" class="tpChip" data-tp-act="insp" data-tp-label="insp">属性</button>
    <button type="button" class="tpChip" data-tp-act="hide" data-tp-label="hide">收起</button>
   </div>
  </div>
  <div class="tpRow tpDigitsRow">
   ${[0,1,2,3,4,5,6,7,8,9].map(d => `<button type="button" class="tpKey tpDigit" data-tp-digit="${d}">${d}</button>`).join('')}
   <button type="button" class="tpKey tpAction" data-tp-act="dead" aria-pressed="false" data-tp-label="dead">×</button>
   <button type="button" class="tpKey tpAction" data-tp-act="erase" data-tp-label="erase">⌫</button>
   <button type="button" class="tpKey tpAction" data-tp-act="tie" aria-pressed="false" data-tp-label="tie">延音</button>
   <button type="button" class="tpKey tpAction" data-tp-act="rest" aria-pressed="false" data-tp-label="rest">休止</button>
  </div>
  <div class="tpRow tpToolsRow">
   <div class="tpGroup tpNavGroup">
    <button type="button" class="tpKey tpNav" data-tp-nav="-1,0" data-tp-label="left">◀拍</button>
    <button type="button" class="tpKey tpNav" data-tp-nav="1,0" data-tp-label="right">拍▶</button>
    <button type="button" class="tpKey tpNav" data-tp-nav="0,-1" data-tp-label="up">弦▲</button>
    <button type="button" class="tpKey tpNav" data-tp-nav="0,1" data-tp-label="down">弦▼</button>
    <button type="button" class="tpKey tpNav" data-tp-act="bar:add" data-tp-label="addBar">+小节</button>
   </div>
   <div class="tpGroup tpDurGroup">
    <button type="button" class="tpKey tpMini" data-tp-act="dur:960" aria-pressed="false">1/4</button>
    <button type="button" class="tpKey tpMini" data-tp-act="dur:480" aria-pressed="false">1/8</button>
    <button type="button" class="tpKey tpMini" data-tp-act="dur:240" aria-pressed="false">1/16</button>
    <button type="button" class="tpKey tpMini" data-tp-act="dur:120" aria-pressed="false">1/32</button>
    <button type="button" class="tpKey tpMini has-variants" data-tp-act="dot" aria-pressed="false">.</button>
    <button type="button" class="tpKey tpMini has-variants" data-tp-act="triplet" aria-pressed="false">3</button>
   </div>
   <div class="tpGroup tpFxGroup">
    <button type="button" class="tpKey tpMini" data-tp-act="hp" aria-pressed="false" data-tp-label="hp">H/P</button>
    <button type="button" class="tpKey tpMini" data-tp-act="slideLegato" aria-pressed="false" data-tp-label="slide">滑</button>
    <button type="button" class="tpKey tpMini" data-tp-act="down" aria-pressed="false" data-tp-label="strumD">↓扫</button>
    <button type="button" class="tpKey tpMini" data-tp-act="up" aria-pressed="false" data-tp-label="strumU">↑扫</button>
    <button type="button" class="tpKey tpMini" data-tp-act="pm" aria-pressed="false" data-tp-label="pm">PM</button>
    <button type="button" class="tpKey tpMini" data-tp-act="boardSlap" aria-pressed="false" data-tp-label="slap">拍板</button>
    <button type="button" class="tpKey tpMini" data-tp-act="undo" aria-label="撤销">↶</button>
    <button type="button" class="tpKey tpMini" data-tp-act="redo" aria-label="重做">↷</button>
   </div>
  </div>`;

 // Prevent focus steal / OS virtual keyboard (IME) on every keypad touch
 el.addEventListener('pointerdown', ev => {
  const btn = ev.target.closest('button');
  if(!btn) return;
  ev.preventDefault();
  const nav = btn.dataset.tpNav;
  const tpAct = btn.dataset.tpAct;
  if(!nav && tpAct && VARIANT_SPECS[tpAct]){
   _lpConsumedBtn = null;
   const lpTarget = btn, lpPid = ev.pointerId, lpX0 = ev.clientX, lpY0 = ev.clientY;
   let lpTimer = setTimeout(() => {
    lpTimer = null;
    _lpConsumedBtn = lpTarget;
    openVariantMenu(lpTarget, _defaultHost, tpAct);
   }, 360);
   const onTpMove = mv => {
    if(lpTimer && (mv.pointerId == null || mv.pointerId === lpPid) && Math.hypot(mv.clientX - lpX0, mv.clientY - lpY0) > 8) cancelTpLp();
   };
   const cancelTpLp = () => {
    if(lpTimer){ clearTimeout(lpTimer); lpTimer = null; }
    window.removeEventListener('pointermove', onTpMove);
    window.removeEventListener('pointerup', cancelTpLp);
    window.removeEventListener('pointercancel', cancelTpLp);
    window.removeEventListener('blur', cancelTpLp);
   };
   window.addEventListener('pointermove', onTpMove);
   window.addEventListener('pointerup', cancelTpLp, { once: true });
   window.addEventListener('pointercancel', cancelTpLp, { once: true });
   window.addEventListener('blur', cancelTpLp, { once: true });
  }
  if(nav){
   const [dx, ds] = nav.split(',').map(Number);
   const host = normalizeHost(_defaultHost);
   const step = () => {
    if(isTouchPadSuppressed() || !_touchPadOpen){ stopTouchRepeat(); return; }
    global.genmuFretInput?.clearPending?.();
    resetDigitBuffer();
    host.move(dx, ds);
    syncTouchPad(host);
   };
   step();
   stopTouchRepeat();
   _touchRepeatPointerId = ev.pointerId;
   _touchRepeatDelay = setTimeout(() => {
    _touchRepeatInterval = setInterval(step, 95);
   }, 320);
  }
 });
 const stopIfOwner = ev => {
  if(_touchRepeatPointerId == null || ev.pointerId == null || ev.pointerId === _touchRepeatPointerId){
   stopTouchRepeat();
  }
 };
 window.addEventListener('pointerup', stopIfOwner);
 window.addEventListener('pointercancel', stopIfOwner);
 window.addEventListener('blur', stopTouchRepeat);
 document.addEventListener('visibilitychange', () => { if(document.hidden) stopTouchRepeat(); });

 el.addEventListener('click', ev => {
  if(_lpConsumedBtn && _lpConsumedBtn.contains(ev.target)){
   _lpConsumedBtn = null;
   return;
  }
  _lpConsumedBtn = null;
  const btn = ev.target.closest('button');
  if(!btn || btn.dataset.tpNav) return;
  const host = normalizeHost(_defaultHost);
  if(btn.dataset.tpAct && ev.altKey && VARIANT_SPECS[btn.dataset.tpAct]){
   openVariantMenu(btn, _defaultHost, btn.dataset.tpAct);
   return;
  }
  if(btn.dataset.tpDigit != null){
   const d = btn.dataset.tpDigit;
   const tr = typeof activeTrackOf === 'function' ? activeTrackOf(host.getProject()) : null;
   if(tr && tr.kind === 'percussion'){
    global.genmuFretInput?.clearPending?.();
    host.put(Number(d));
   }else if(typeof global.genmuFretInput?.digit === 'function'){
    global.genmuFretInput.digit(d);
   }else{
    host.put(Number(d));
   }
   syncTouchPad(host);
   return;
  }
  const act = btn.dataset.tpAct;
  if(!act) return;
  if(act === 'hide'){
   setTouchPadOpen(false, true);
  }else if(act === 'range'){
   const on = setTouchRangeMode(!_touchRangeLatch);
   host.notify(isEn()
    ? (on ? 'Range select active — tap another beat to select range' : 'Range select off')
    : (on ? '框选已开启 — 点击另一拍点即可选中区间' : '已关闭框选'));
  }else if(act === 'insp'){
   global.GenmuLayout?.toggleRight?.();
  }else if(act === 'erase'){
   if(typeof global.genmuFretInput?.erase === 'function') global.genmuFretInput.erase();
   else host.put(null);
  }else if(act === 'dead'){
   toggleDeadAtCursor(host);
  }else if(act === 'tie'){
   host.applyTechnique('letRing', {});
  }else if(act === 'rest'){
   if(typeof global.toggleRest === 'function') global.toggleRest();
   else host.applyTechnique('rest', {});
  }else if(act === 'undo'){
   host.undo();
  }else if(act === 'redo'){
   host.redo();
  }else{
   dispatchPaletteAction(host, act, {});
  }
  syncTouchPad(host);
 });

 // Default state: auto-open ONLY on coarse-pointer touch devices unless explicitly closed
 let saved = null;
 try{ saved = localStorage.getItem(TOUCH_PAD_KEY); }catch(_){}
 _touchPadOpen = saved === 'open' ? true : saved === 'closed' ? false : isCoarseTouchEnv();
 applyTouchPadVisibility();
 syncTouchPad(rawHost);
 return el;
}

// ============================================================================
// 3. Duration, Dynamics & Technique Actions
// ============================================================================
function getEffectiveDuration(host){
 const p = host.getProject(), cur = host.getPos();
 const b = p?.bars?.[cur.i];
 const c = b?.cols?.[cur.x];
 const r = getBeatAt(b, cur.x);
 const fx = c?.fx?.[cur.s];
 const isRest = !!(r?.rest && !colHasPitch(c));
 const isTie = !!(r?.tie && !colHasPitch(c));
 if(isRest || isTie) return { len: r.len || host.getStep(), isRest, isTie, hasNote: false, r };
 if(fx?.len && !(autoShift && r?.len)) return { len: fx.len, isRest: false, hasNote: c?.f?.[cur.s] != null, r };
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
   _pendingGridSpec = { len: clampedLen, dots: nextDots, tuplet: nextTup };
   host.setStep(clampedLen);
  }
 };
 if(!isRest && !isTie && !colHasPitch(c) && !b.hits?.some(h => h[0] === cur.x) && !b.sfx?.some(se => se[0] === cur.x)){
  setGrid();
  syncPalette(host);
  return true;
 }
 const shift = autoShift && typeof durationShift === 'function' ? durationShift(b, cur.x, clampedLen) : null;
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
     if(autoShift && updateGrid && c.fx[s].naturalLength) continue;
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
 const curTuplet = (r?.tuplet && r.tuplet > 1) ? r.tuplet : ((_pendingGridSpec.len === len && _pendingGridSpec.tuplet) ? _pendingGridSpec.tuplet : (QUINT_REV[len] ? 5 : TRIPLET_REV[len] ? 3 : 0));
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
 const sel = normSelection(host.getSelection());

 host.change(() => {
  if(sel){
   let touched = 0;
   forEachInSelection(p, sel, (bi, x, c) => {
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
   syncPalette(host);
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
  syncPalette(host);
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
  openBendDialog(host);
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
  openGraceDialog(host);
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
  openAmModDialog(host);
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
   openAmModDialog(host);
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
    const pendingTup = (!explicit && _pendingGridSpec.len === beatLen && _pendingGridSpec.tuplet) ? _pendingGridSpec.tuplet : 0;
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
    const pendingTup = (!explicit && _pendingGridSpec.len === beatLen && _pendingGridSpec.tuplet) ? _pendingGridSpec.tuplet : 0;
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

// ============================================================================
// 4. Granular Beat/Range Selection, Clipboard, Transpose & String Shift
// ============================================================================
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

  _clipboard = {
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
  return _clipboard;
 }

 // Case 2: Whole-bar region selected (single-track content edit; never deletes master bars of other tracks)
 if(region && region.hi > region.lo){
  const bars = uClone(p.bars.slice(region.lo, region.hi));
  _clipboard = {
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
  return _clipboard;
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
 _clipboard = {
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
 return _clipboard;
}

function pasteSelection(rawHost){
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return false;
 if(!_clipboard){
  host.notify('剪贴板为空，请先按 Ctrl+C 复制');
  return false;
 }

 if(_clipboard.kind === 'bars'){
  const count = _clipboard.bars.length;
  const multiTrack = Array.isArray(p.tracks) && p.tracks.length > 1;
  if(multiTrack || _clipboard.fromCut){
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
      growMasterBarEnd(p, _clipboard.bars[k]);
     }
     unlinkWholeBar(p, at + k);
     replaceBarContentLocal(p.bars[at + k], _clipboard.bars[k]);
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
   spliceMasterBarsLocal(p, at, 0, uClone(_clipboard.bars));
   cur.i = at; cur.x = 0;
   syncProjectTracks(p);
  }, false);
  host.setRegion({ lo: at, hi: at + count });
  host.notify(isEn() ? `Pasted ${count} bar(s)` : `已粘贴 ${count} 小节`);
  return true;
 }

 // Beat-level paste starting at cursor (cur.i, cur.x)
 if(!_clipboard.items.length){
  host.notify('剪贴板内无可粘贴音符');
  return false;
 }

 const originAbs = barStartTick(p, cur.i) + cur.x;
 let endPos = { i: cur.i, x: cur.x };

 host.change(() => {
  for(const item of _clipboard.items){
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

 host.setSelection(_clipboard.items.length > 1 ? { anchor: { i: cur.i, x: cur.x }, focus: endPos } : null);
 host.notify(`已粘贴 ${_clipboard.items.length} 拍`);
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

// ============================================================================
// 5. Full Guitar Pro 8 Keyboard Engine (`GTPEditor.handleKeydown(e, host)`)
// ============================================================================
function isBlockedContext(e){
 if(e.defaultPrevented) return true;
 const t = e.target;
 if(typeof document !== 'undefined'){
  if(document.querySelector('.ck-backdrop, .st-backdrop, .gtp-modal-backdrop, #gtpVariantMenu, dialog[open]')) return true;
  if(document.body?.classList.contains('showcasing') || document.body?.classList.contains('homing')) return true;
  const sc = document.getElementById('showcaseView');
  if(sc && !sc.hidden && t && typeof sc.contains === 'function' && sc.contains(t)) return true;
 }
 if(t && typeof t.closest === 'function'){
  if(t.closest('input, textarea, select, [contenteditable="true"], dialog[open], #showcaseView, #homeView')) return true;
 }else if(t && t.tagName){
  const tag = String(t.tagName).toUpperCase();
  if(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
 }
 return false;
}

function resetDigitBuffer(){
 _digits = ''; _digitAt = 0; _digitCell = '';
}

function handleKeydown(e, rawHost){
 if(!e || isBlockedContext(e)) return false;
 const host = normalizeHost(rawHost);
 const key = e.key;
 const lower = key.toLowerCase();
 const mod = !!(e.ctrlKey || e.metaKey);
 const alt = !!e.altKey;
 const shift = !!e.shiftKey;

 // Reading & Music Stand Lock guard: block all editing mutations; allow only transport & safe navigation
 if(typeof document !== 'undefined'){
  const cl = document.body?.classList;
  if(cl && (cl.contains('reading') || cl.contains('scoreReading') || cl.contains('standLocked'))){
   if(!mod && !alt && !shift){
    if(key === ' '){ e.preventDefault(); if(!e.repeat) host.togglePlay(); return true; }
    if(!cl.contains('standLocked')){
     if(key === 'ArrowRight'){ e.preventDefault(); host.move(1, 0); return true; }
     if(key === 'ArrowLeft'){ e.preventDefault(); host.move(-1, 0); return true; }
    }
   }
   return false;
  }
 }

 // ---- Ctrl/Cmd shortcuts ----
 if(mod && !alt){
  if(lower === 'z'){
   e.preventDefault();
   if(shift) host.redo(); else host.undo();
   resetDigitBuffer();
   return true;
  }
  if(lower === 'y'){
   e.preventDefault(); host.redo(); resetDigitBuffer(); return true;
  }
  if(lower === 'c' || lower === 'x'){
   const textSel = typeof window !== 'undefined' && window.getSelection ? window.getSelection().toString() : '';
   if(!textSel){
    e.preventDefault();
    if(!e.repeat) copySelection(host, lower === 'x');
    resetDigitBuffer();
    return true;
   }
  }
  if(lower === 'v'){
   e.preventDefault();
   if(!e.repeat) pasteSelection(host);
   resetDigitBuffer();
   return true;
  }
  if(!shift && lower === 'b'){
   e.preventDefault();
   if(!e.repeat){
    if(typeof global.GenmuLayout?.toggleLeft === 'function'){
     global.GenmuLayout.toggleLeft();
    }else{
     setPaletteCollapsed(!_paletteCollapsed);
    }
   }
   resetDigitBuffer();
   return true;
  }
  if(!shift && lower === 'i'){
   e.preventDefault();
   if(!e.repeat) global.GenmuLayout?.toggleRight?.();
   resetDigitBuffer();
   return true;
  }
  if(!shift && lower === 'j'){
   e.preventDefault();
   if(!e.repeat) global.GenmuLayout?.toggleDrawer?.();
   resetDigitBuffer();
   return true;
  }
  return false;
 }

 // ---- Alt + ArrowUp / ArrowDown: Transpose ±1 semitone ----
 if(alt && !mod){
  if(key === 'ArrowUp'){ e.preventDefault(); transposeSelection(host, +1); resetDigitBuffer(); return true; }
  if(key === 'ArrowDown'){ e.preventDefault(); transposeSelection(host, -1); resetDigitBuffer(); return true; }
  return false;
 }

 // ---- Shift + Arrows: Beat Range Select (L/R) & Same-Pitch String Shift (U/D) ----
 if(shift && !mod && !alt){
  if(key === 'ArrowLeft'){ e.preventDefault(); extendSelection(host, -1); resetDigitBuffer(); return true; }
  if(key === 'ArrowRight'){ e.preventDefault(); extendSelection(host, +1); resetDigitBuffer(); return true; }
  if(key === 'ArrowUp' || key === 'ArrowDown'){
   const p = host.getProject(), cur = host.getPos();
   const hasNote = p?.bars?.[cur.i]?.cols?.[cur.x]?.f?.[cur.s] != null;
   if(hasNote){
    e.preventDefault();
    shiftString(host, key === 'ArrowUp' ? -1 : +1);
    resetDigitBuffer();
    return true;
   }
  }
  if(lower === 's'){
   e.preventDefault();
   if(!e.repeat) host.applyTechnique('slideShift');
   resetDigitBuffer();
   return true;
  }
  if(lower === 'b'){
   e.preventDefault();
   if(!e.repeat) host.applyTechnique('bend');
   resetDigitBuffer();
   return true;
  }
  if(lower === 'g'){
   e.preventDefault();
   if(!e.repeat) host.applyTechnique('grace');
   resetDigitBuffer();
   return true;
  }
  if(lower === 'v'){
   e.preventDefault();
   if(!e.repeat) host.applyTechnique('vibrato', { shiftKey: true });
   resetDigitBuffer();
   return true;
  }
  if(lower === 't'){
   e.preventDefault();
   if(!e.repeat) openBeatTextDialog(host);
   resetDigitBuffer();
   return true;
  }
  if(key === 'Delete'){
   e.preventDefault();
   if(!e.repeat) host.spliceColumn(true);
   resetDigitBuffer();
   return true;
  }
  if(key === ' '){
   e.preventDefault();
   if(!e.repeat) host.playSelection();
   return true;
  }
 }

 // ---- + / = and - : Halve / Double Duration (allow Shift for '+' on US keyboards) ----
 if(!mod && !alt){
  if(key === '+' || key === '='){
   e.preventDefault();
   if(!e.repeat) stepDuration(host, +1);
   resetDigitBuffer();
   return true;
  }
  if(key === '-' || key === '_'){
   e.preventDefault();
   if(!e.repeat) stepDuration(host, -1);
   resetDigitBuffer();
   return true;
  }
 }

 if(mod || alt || shift) return false;

 // ---- Plain Navigation Arrows ----
 const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
 if(dirs[key]){
  e.preventDefault();
  if(key === 'ArrowLeft' || key === 'ArrowRight') host.setSelection(null);
  host.move(...dirs[key]);
  resetDigitBuffer();
  return true;
 }

 // ---- Transport & Audition ----
 if(key === ' '){
  e.preventDefault();
  if(!e.repeat) host.togglePlay();
  return true;
 }
 if(key === 'Enter'){
  if(!e.target?.closest?.('button, summary')){
   e.preventDefault();
   const p = host.getProject(), cur = host.getPos();
   const c = p?.bars?.[cur.i]?.cols?.[cur.x];
   if(c) host.audition(c, true);
   return true;
  }
 }
 if(key === 'Escape'){
  if(host.getSelection()){
   e.preventDefault();
   host.setSelection(null);
   return true;
  }
  if(host.getRegion()){
   e.preventDefault();
   host.setRegion(null);
   return true;
  }
  return false;
 }

 // ---- Rapid 2-Digit Fret Entry (0–24 relative, up to 36 in absolute fret mode) ----
 if(/^[0-9]$/.test(key)){
  e.preventDefault();
  const cur = host.getPos();
  const now = Date.now();
  const cellKey = `${cur.i}:${cur.x}:${cur.s}`;
  const maxEntryFret = host.getView()?.absoluteFrets ? 36 : 24;
  if(cellKey === _digitCell && (now - _digitAt) < DIGIT_TIMEOUT_MS && _digits.length === 1 && Number(_digits + key) <= maxEntryFret){
   _digits += key;
  }else{
   _digits = key;
  }
  _digitCell = cellKey;
  _digitAt = now;
  const fret = Number(_digits);
  host.put(fret);
  _digitAt = Date.now();
  return true;
 }

 // ---- Insert / Delete / Backspace ----
 if(key === 'Insert'){
  e.preventDefault();
  if(!e.repeat) host.spliceColumn(false);
  resetDigitBuffer();
  return true;
 }
 if(key === 'Delete' || key === 'Backspace'){
  e.preventDefault();
  resetDigitBuffer();
  if(e.repeat) return true;
  const sel = normSelection(host.getSelection());
  if(sel){
   const p = host.getProject();
   const slots = [];
   forEachInSelection(p, sel, (bi, x) => slots.push([bi, x]));
   if(slots.length){
    host.change(() => { for(const [bi, x] of slots) doRemoveBeatContents(p, bi, x); }, false);
   }
   host.setSelection(null);
   return true;
  }
  host.put(null);
  return true;
 }

 // ---- Dotted & Triplet ----
 if(key === '.'){ e.preventDefault(); if(!e.repeat) toggleDot(host); resetDigitBuffer(); return true; }
 if(key === '/'){ e.preventDefault(); if(!e.repeat) toggleTriplet(host); resetDigitBuffer(); return true; }

 // ---- Pro Workspace Drawer Shortcuts (plain, no modifiers) ----
 if(lower === 'g'){
  e.preventDefault();
  if(!e.repeat) global.GenmuLayout?.openDrawer?.('overview');
  resetDigitBuffer();
  return true;
 }
 if(lower === 'm'){
  e.preventDefault();
  if(!e.repeat) global.GenmuLayout?.openDrawer?.('mixer');
  resetDigitBuffer();
  return true;
 }
 if(lower === 'f'){
  e.preventDefault();
  if(!e.repeat){
   if(typeof global.GenmuLayout?.openDrawer === 'function'){
    global.GenmuLayout.openDrawer('fretboard');
   }else if(typeof document !== 'undefined'){
    document.getElementById('foldBoard')?.click();
   }
  }
  resetDigitBuffer();
  return true;
 }

 // ---- Single-Key GP8 Technique Shortcuts ----
 const techKeys = {
  r: 'rest',
  l: 'letRing',
  x: 'dead',
  h: 'hp',
  s: 'slideLegato',
  v: 'vibrato',
  n: 'nh',
  a: 'ah',
  t: 'th',
  p: 'palmMute',
  d: 'down',
  u: 'up',
 };
 if(techKeys[lower]){
  e.preventDefault();
  if(!e.repeat) host.applyTechnique(techKeys[lower]);
  resetDigitBuffer();
  return true;
 }

 return false;
}

// ============================================================================
// 6. Professional Modal Editors
// ============================================================================

// ---- 6.1 Time Signature Dialog ----
function openTimeSigDialog(rawHost){
 ensureStyles();
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const en = isEn();
 const b = p.bars[cur.i];
 const presets = [[4, 4], [3, 4], [6, 8], [2, 4], [5, 4], [7, 8], [12, 8]];
 let draftN = b.n, draftD = b.d;

 const html = `<div class="gtp-modal" id="gtpTimeSigModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Common Time Signatures' : '常用拍号'}</span>
   <div class="gtp-pills">${presets.map(([n, d]) => `<button type="button" class="gtp-pill${n === draftN && d === draftD ? ' on' : ''}" data-ts="${n}/${d}">${n}/${d}</button>`).join('')}</div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Custom Meter' : '自定义拍号'}</span>
   <div class="gtp-row">
    <input type="number" id="gtpTsN" class="gtp-input" min="1" max="32" value="${draftN}" style="width:74px" aria-label="${en ? 'Beats per bar' : '每小节拍数'}"/>
    <span style="font-size:18px;font-weight:700">/</span>
    <select id="gtpTsD" class="gtp-input" style="width:84px;margin:0" aria-label="${en ? 'Beat unit denominator' : '拍值分母'}">
     ${[2, 4, 8, 16].map(d => `<option value="${d}"${d === draftD ? ' selected' : ''}>${d}</option>`).join('')}
    </select>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Apply Scope' : '应用范围'}</span>
   <label class="gtp-row"><input type="radio" name="gtpTsScope" value="one" checked/> ${en ? `Current Bar ${cur.i + 1} only` : `仅当前第 ${cur.i + 1} 小节`}</label>
   <label class="gtp-row"><input type="radio" name="gtpTsScope" value="from"/> ${en ? `From Bar ${cur.i + 1} to end (${p.bars.length - cur.i} bars)` : `从第 ${cur.i + 1} 小节至曲尾（共 ${p.bars.length - cur.i} 小节）`}</label>
   <label class="gtp-row"><input type="radio" name="gtpTsScope" value="all"/> ${en ? `Entire score (all ${p.bars.length} bars)` : `整首曲谱（全部 ${p.bars.length} 小节）`}</label>
  </div>
 </div>`;

 host.dialog(en ? 'Time Signature' : '拍号设置', html, en ? 'Apply Meter' : '应用拍号', () => {
  const nEl = document.getElementById('gtpTsN');
  const dEl = document.getElementById('gtpTsD');
  const scope = document.querySelector('input[name="gtpTsScope"]:checked')?.value || 'one';
  const n = uClamp(Math.round(Number(nEl?.value || draftN)), 1, 32);
  const d = [2, 4, 8, 16].includes(Number(dEl?.value)) ? Number(dEl.value) : draftD;
  const newLen = Math.round(n * 3840 / d);
  const fromIdx = scope === 'all' ? 0 : cur.i;
  const toIdx = scope === 'one' ? cur.i + 1 : p.bars.length;

  host.change(() => {
   const trackList = Array.isArray(p.tracks) && p.tracks.length ? p.tracks : [p];
   const allSnaps = typeof snapshotSettledHarmonics === 'function'
    ? trackList.map(trObj => snapshotSettledHarmonics(trObj))
    : null;
   for(let i = fromIdx; i < toIdx; i++){
    const barObj = p.bars[i];
    barObj.n = n; barObj.d = d; barObj.len = newLen;
    trimBarToLen(barObj, newLen);
   }
   if(cur.x >= newLen) cur.x = 0;
   syncProjectTracks(p);
   if(allSnaps && typeof reconcileSettledHarmonics === 'function'){
    for(let ti = 0; ti < trackList.length; ti++){
     reconcileSettledHarmonics(trackList[ti], allSnaps[ti]);
    }
   }
  }, false);
  host.notify(en ? `Time signature set to ${n}/${d}` : `拍号已更新为 ${n}/${d}`);
 });

 const modal = document.getElementById('gtpTimeSigModal');
 if(!modal) return;
 const nInput = document.getElementById('gtpTsN');
 const dInput = document.getElementById('gtpTsD');
 const syncPills = () => {
  const curTag = `${nInput.value}/${dInput.value}`;
  modal.querySelectorAll('[data-ts]').forEach(btn => btn.classList.toggle('on', btn.dataset.ts === curTag));
 };
 modal.addEventListener('click', ev => {
  const pill = ev.target.closest('[data-ts]');
  if(!pill) return;
  const [n, d] = pill.dataset.ts.split('/').map(Number);
  nInput.value = n; dInput.value = d;
  syncPills();
 });
 nInput?.addEventListener('input', syncPills);
 dInput?.addEventListener('change', syncPills);
}

// ---- 6.2 Shared Spider / Partial Capo Editor Helper ----
const SPIDER_PRESET_SHORT = {
 cut_dropd:      { zh: 'Drop D 部分夹',       en: 'Drop D Cut (1-5)' },
 spider_esus4:   { zh: 'Esus4 蜘蛛夹 3–5弦',  en: 'Esus4 Spider (3-5)' },
 spider_bass:    { zh: '低音蜘蛛夹 4–6弦',    en: 'Bass Spider (4-6)' },
 spider_treble:  { zh: '高音蜘蛛夹 1–3弦',    en: 'Treble Spider (1-3)' },
 spider_dadgad:  { zh: 'DADGAD 蜘蛛夹',       en: 'DADGAD Spider (2-4)' },
 spider_open_a:  { zh: '开放和声 2–5弦',      en: 'Open Spider (2-5)' },
};

function renderSpiderCapoMarkup(prefix, en){
 const presets = getCapoPresetsList().filter(pr => pr.id !== 'none' && Array.isArray(pr.capos) && pr.capos.some(v => v > 0));
 const fretOpts = Array.from({ length: 14 }, (_, i) => {
  const f = i + 1;
  return `<option value="${f}">${en ? 'Fret ' + f : f + ' 品'}</option>`;
 }).join('');
 // Display left-to-right: 6th string (index 5) -> 1st string (index 0)
 const strCells = [5, 4, 3, 2, 1, 0].map(s => `
  <div class="gtp-capo-cell" data-capo-cell="${s}">
   <span class="gtp-capo-str">${en ? 'S' + (s + 1) : (s + 1) + ' 弦'}</span>
   <button type="button" class="gtp-capo-toggle" data-toggle-s="${s}" aria-pressed="false">${en ? 'Off' : '松'}</button>
   <input type="number" class="gtp-capo-fret" data-fret-s="${s}" min="0" max="14" value="0" aria-label="${en ? 'String ' + (s + 1) + ' capo fret' : (s + 1) + ' 弦变调夹品位'}"/>
   <button type="button" class="gtp-capo-pitch" data-try-s="${s}" title="${en ? 'Audition open string' : '点击试听空弦音'}">--</button>
  </div>`).join('');

 return `<div class="gtp-spider-pane" id="${prefix}SpiderRoot">
  <div class="gtp-capo-presets" id="${prefix}SpiderPresets">
   ${presets.map(pr => {
    const shortLbl = SPIDER_PRESET_SHORT[pr.id]?.[en ? 'en' : 'zh'] || (en ? (pr.enName || pr.name) : pr.name);
    return `<button type="button" class="gtp-pill gtp-capo-preset" data-capo-preset="${uEsc(pr.id)}" title="${uEsc(en ? (pr.enName || pr.name) : pr.name)}">${uEsc(shortLbl)}</button>`;
   }).join('')}
  </div>
  <div class="gtp-capo-uni-row">
   <span class="gtp-modal-label">${en ? 'Spider Fret' : '蜘蛛夹统一品位'}</span>
   <div class="gtp-capo-uni-ctrl">
    <button type="button" class="gtp-pill gtp-capo-step" data-uni-step="-1" aria-label="${en ? 'Lower fret' : '降一品'}">−</button>
    <select class="gtp-input gtp-capo-uni-sel" id="${prefix}SpiderFret" aria-label="${en ? 'Unified spider capo fret' : '蜘蛛夹统一品位'}">${fretOpts}</select>
    <button type="button" class="gtp-pill gtp-capo-step" data-uni-step="1" aria-label="${en ? 'Raise fret' : '升一品'}">+</button>
    <button type="button" class="gtp-pill gtp-capo-clear" data-capo-clear="1">${en ? 'Clear' : '全松'}</button>
   </div>
  </div>
  <div class="gtp-capo-matrix" id="${prefix}CapoMatrix" role="group" aria-label="${en ? 'Per-string capo clamps (6th to 1st string)' : '逐弦变调夹设置（6 弦至 1 弦）'}">
   ${strCells}
  </div>
  <div class="gtp-capo-foot">
   <span class="gtp-capo-foot-hint">${en ? '6th → 1st string · Enter independent frets for stacked dual-capo' : '6 弦 → 1 弦（吉他手视角）· 单独改品位可叠加双变调夹'}</span>
   <strong class="gtp-capo-summary mono" id="${prefix}SpiderSummary"></strong>
  </div>
 </div>`;
}

function bindSpiderCapoEditor(prefix, opts){
 const root = document.getElementById(prefix + 'SpiderRoot');
 if(!root) return { sync(){} };
 const en = !!opts.en;
 const presets = getCapoPresetsList();
 const fretSel = document.getElementById(prefix + 'SpiderFret');
 const summaryEl = document.getElementById(prefix + 'SpiderSummary');

 const initArr = normCapos(opts.getCapos());
 let spiderFret = uClamp(initArr.find(v => v > 0) || 2, 1, 14);
 if(fretSel) fretSel.value = String(spiderFret);

 function sync(skipFretInputS = -1){
  const capos = normCapos(opts.getCapos());
  const tuning = opts.getTuning() || STD_TUNING;
  const nonZero = capos.filter(v => v > 0);
  if(nonZero.length && nonZero.every(v => v === nonZero[0])){
   spiderFret = uClamp(nonZero[0], 1, 14);
  }
  if(fretSel && document.activeElement !== fretSel) fretSel.value = String(spiderFret);

  for(let s = 0; s < 6; s++){
   const cell = root.querySelector(`[data-capo-cell="${s}"]`);
   if(!cell) continue;
   const f = uClamp(capos[s] || 0, 0, 14);
   const clamped = f > 0;
   cell.classList.toggle('clamped', clamped);
   const tgl = cell.querySelector('[data-toggle-s]');
   if(tgl){
    tgl.setAttribute('aria-pressed', String(clamped));
    tgl.textContent = clamped ? (en ? 'On' : '夹') : (en ? 'Off' : '松');
   }
   const inp = cell.querySelector('[data-fret-s]');
   if(inp && skipFretInputS !== s) inp.value = String(f);
   const pitchBtn = cell.querySelector('[data-try-s]');
   if(pitchBtn) pitchBtn.textContent = uNoteOct((tuning[s] ?? STD_TUNING[s]) + f);
  }

  // Highlight matching preset when clamped string mask matches with a uniform non-zero fret
  const singleFret = nonZero.length > 0 && nonZero.every(v => v === nonZero[0]);
  const maskKey = capos.map(v => v > 0 ? '1' : '0').join('');
  root.querySelectorAll('[data-capo-preset]').forEach(btn => {
   const pr = presets.find(x => x.id === btn.dataset.capoPreset);
   const prMask = pr?.capos?.map(v => v > 0 ? '1' : '0').join('');
   btn.classList.toggle('on', Boolean(singleFret && pr && prMask === maskKey));
  });

  if(summaryEl) summaryEl.textContent = fmtCapoLabel(capos, { en, showNone: true });
 }

 function applyUnifiedFret(nextFret){
  spiderFret = uClamp(Math.round(nextFret), 1, 14);
  if(fretSel) fretSel.value = String(spiderFret);
  const cur = normCapos(opts.getCapos());
  if(cur.some(v => v > 0)){
   const next = cur.map(v => v > 0 ? spiderFret : 0);
   opts.setCapos(next);
  }
  sync();
 }

 root.addEventListener('click', ev => {
  const presetBtn = ev.target.closest('[data-capo-preset]');
  if(presetBtn){
   const pr = presets.find(x => x.id === presetBtn.dataset.capoPreset);
   if(pr && Array.isArray(pr.capos)){
    const prNZ = pr.capos.filter(v => v > 0);
    const prSingle = prNZ.length > 0 && prNZ.every(v => v === prNZ[0]);
    const next = prSingle ? pr.capos.map(v => v > 0 ? spiderFret : 0) : normCapos(pr.capos);
    opts.setCapos(next);
    sync();
   }
   return;
  }

  const stepBtn = ev.target.closest('[data-uni-step]');
  if(stepBtn){
   applyUnifiedFret(spiderFret + Number(stepBtn.dataset.uniStep));
   return;
  }

  if(ev.target.closest('[data-capo-clear]')){
   opts.setCapos([0, 0, 0, 0, 0, 0]);
   sync();
   return;
  }

  const tglBtn = ev.target.closest('[data-toggle-s]');
  if(tglBtn){
   const s = Number(tglBtn.dataset.toggleS);
   const next = normCapos(opts.getCapos());
   next[s] = next[s] > 0 ? 0 : spiderFret;
   opts.setCapos(next);
   sync();
   opts.onAudition?.(s);
   return;
  }

  const tryBtn = ev.target.closest('[data-try-s]');
  if(tryBtn){
   opts.onAudition?.(Number(tryBtn.dataset.tryS));
  }
 });

 fretSel?.addEventListener('change', () => applyUnifiedFret(Number(fretSel.value)));

 root.addEventListener('input', ev => {
  const inp = ev.target.closest('[data-fret-s]');
  if(!inp) return;
  const s = Number(inp.dataset.fretS);
  const raw = inp.value.trim();
  if(raw === '') return;
  const f = uClamp(Math.round(Number(raw) || 0), 0, 14);
  const next = normCapos(opts.getCapos());
  next[s] = f;
  opts.setCapos(next);
  sync(s);
 });

 root.addEventListener('change', ev => {
  const inp = ev.target.closest('[data-fret-s]');
  if(!inp) return;
  const s = Number(inp.dataset.fretS);
  const f = uClamp(Math.round(Number(inp.value) || 0), 0, 14);
  inp.value = String(f);
  const next = normCapos(opts.getCapos());
  next[s] = f;
  opts.setCapos(next);
  sync();
 });

 sync();
 return { sync, setSpiderFret(f){ spiderFret = uClamp(Math.round(f || 2), 1, 14); sync(); } };
}

// ---- 6.3 Tuning, Capo & Track Settings Dialog ----
function openTuningDialog(rawHost){
 ensureStyles();
 const host = normalizeHost(rawHost);
 const p = host.getProject();
 if(!p) return;
 const en = isEn();
 const tr = getActiveTrack(p) || p;
 const presets = getTuningPresets();
 const colors = getTrackColors();

 let draftTuning = [...(tr.tuning || p.tuning || STD_TUNING)];
 let draftCapos = getBaseCapos(tr).map(v => uClamp(v, 0, 14));
 let capoMode = checkUniformCapo(draftCapos) ? 'uniform' : 'spider';
 let lastSpiderCapos = capoMode === 'spider' ? [...draftCapos] : null;
 let draftName = tr.name || '钢弦木吉他';
 let draftColor = tr.color || colors[0];

 const matchedPresetIdx = presets.findIndex(pr => pr.tuning.join(',') === draftTuning.join(','));
 const initUniformFret = checkUniformCapo(draftCapos) ? draftCapos[0] : (draftCapos.find(v => v > 0) || 0);

 const html = `<div class="gtp-modal gtp-capo-modal" id="gtpTuningModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Tuning Preset' : '调弦预设'}</span>
   <select id="gtpTunePreset" style="margin:0">
    <option value="-1"${matchedPresetIdx < 0 ? ' selected' : ''}>${en ? 'Custom Tuning' : '自定义调弦'}</option>
    ${presets.map((pr, idx) => `<option value="${idx}"${idx === matchedPresetIdx ? ' selected' : ''}>${uEsc(pr.name)} · ${pr.tuning.map(uPitch).reverse().join(' ')}</option>`).join('')}
   </select>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Per-String Tuning (1st High → 6th Low)' : '六弦独立调音（1 弦高音 → 6 弦低音）'}</span>
   <div id="gtpStringRows" style="display:flex;flex-direction:column;gap:4px"></div>
  </div>
  <div class="gtp-modal-sec">
   <div class="gtp-capo-head-row">
    <span class="gtp-modal-label">${en ? 'Capo (Initial Position):' : '变调夹（初始把位）：'} <strong id="gtpCapoLabel" class="gold">${uEsc(fmtCapoLabel(draftCapos, { en, showNone: true }))}</strong></span>
   </div>
   <div class="gtp-seg" id="gtpTuneCapoTabs" role="tablist">
    <button type="button" role="tab" data-capo-mode="uniform" aria-selected="${capoMode === 'uniform'}" class="${capoMode === 'uniform' ? 'on' : ''}">${en ? 'Full Capo (All 6)' : '整夹 (全弦)'}</button>
    <button type="button" role="tab" data-capo-mode="spider" aria-selected="${capoMode === 'spider'}" class="${capoMode === 'spider' ? 'on' : ''}">${en ? 'Spider / Partial Capo' : '蜘蛛夹 / 部分夹'}</button>
   </div>
   <div id="gtpTuneUniformPane"${capoMode !== 'uniform' ? ' hidden' : ''}>
    <div class="gtp-row">
     <button type="button" class="gtp-pill" id="gtpCapoDec">−</button>
     <input type="range" id="gtpCapoRange" min="0" max="14" value="${initUniformFret}" style="flex:1"/>
     <button type="button" class="gtp-pill" id="gtpCapoInc">+</button>
     <span class="gtp-capo-val mono" id="gtpCapoUniformVal">${initUniformFret ? (en ? 'Fret ' + initUniformFret : initUniformFret + ' 品') : (en ? 'Off' : '无')}</span>
    </div>
   </div>
   <div id="gtpTuneSpiderPane"${capoMode !== 'spider' ? ' hidden' : ''}>
    ${renderSpiderCapoMarkup('gtpTune', en)}
   </div>
   <label class="gtp-capo-keep" style="margin-top:4px"><input type="checkbox" id="gtpTuneAbsFrets"${host.getView()?.absoluteFrets ? ' checked' : ''}/> <span>${en ? 'Display physical (absolute) fret numbers on TAB' : '六线谱显示真实指板绝对品数（蜘蛛夹推荐）'}</span></label>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Track Name & Color' : '轨道名称与标识色'}</span>
   <div class="gtp-row">
    <input type="text" id="gtpTrackName" class="gtp-input" maxlength="32" value="${uEsc(draftName)}" style="flex:1" aria-label="${en ? 'Track Name' : '轨道名称'}"/>
    <div class="gtp-swatches" id="gtpTrackSwatches">
     ${colors.map(col => `<button type="button" class="gtp-swatch${col === draftColor ? ' on' : ''}" data-color="${col}" style="background:${col}" title="${col}" aria-label="${en ? 'Track color ' + col : '轨道颜色 ' + col}"></button>`).join('')}
    </div>
   </div>
  </div>
 </div>`;

 host.dialog(en ? 'Tuning, Capo & Track' : '调弦、变调夹与轨道', html, en ? 'Apply' : '保存设置', () => {
  draftName = (document.getElementById('gtpTrackName')?.value || '').trim() || '钢弦木吉他';
  const uniform = checkUniformCapo(draftCapos);
  host.change(() => {
   p.tuning = [...draftTuning];
   if(uniform){
    p.capo = draftCapos[0];
    delete p.capos;
   }else{
    p.capo = 0;
    p.capos = [...draftCapos];
   }
   if(tr && tr !== p){
    tr.tuning = [...draftTuning];
    if(uniform){
     tr.capo = draftCapos[0];
     delete tr.capos;
    }else{
     tr.capo = 0;
     tr.capos = [...draftCapos];
    }
    tr.name = draftName;
    tr.color = draftColor;
   }
   syncProjectTracks(p);
  }, false);
  const insBtn = document.getElementById('insert');
  if(insBtn) insBtn.disabled = p.tuning.join() !== STD_TUNING.join();
  if(typeof paintNeck === 'function') paintNeck();
  const cLbl = fmtCapoLabel(draftCapos, { en, compact: true });
  host.notify((en ? 'Tuning: ' : '调弦：') + draftTuning.map(uPitch).reverse().join(' ') + (cLbl ? ' · ' + cLbl : ''));
 });

 const rowsEl = document.getElementById('gtpStringRows');
 const presetEl = document.getElementById('gtpTunePreset');
 const capoRange = document.getElementById('gtpCapoRange');
 const capoLabel = document.getElementById('gtpCapoLabel');
 const capoUniformVal = document.getElementById('gtpCapoUniformVal');
 const tabsEl = document.getElementById('gtpTuneCapoTabs');
 const uniformPane = document.getElementById('gtpTuneUniformPane');
 const spiderPane = document.getElementById('gtpTuneSpiderPane');
 const swatchesEl = document.getElementById('gtpTrackSwatches');
 if(!rowsEl) return;

 const spiderEditor = bindSpiderCapoEditor('gtpTune', {
  en,
  getTuning: () => draftTuning,
  getCapos: () => draftCapos,
  setCapos: next => {
   draftCapos = normCapos(next).map(v => uClamp(v, 0, 14));
   lastSpiderCapos = [...draftCapos];
   syncCapoReadout();
  },
  onAudition: s => auditionPreviewPitch(host, p, s, draftTuning, draftCapos),
 });

 function renderStringRows(){
  rowsEl.innerHTML = draftTuning.map((midi, s) => {
   const c = draftCapos[s] || 0;
   const eff = midi + c;
   return `<div class="gtp-tune-row" data-s="${s}">
    <span>${en ? 'S' + (s + 1) : (s + 1) + ' 弦'}</span>
    <span class="gtp-tune-note">${uNoteOct(midi)}${c ? ` <small style="opacity:.75">→ ${uNoteOct(eff)} (C${c})</small>` : ''}</span>
    <button type="button" class="gtp-pill" data-shift="-1" title="${en ? 'Semitone down' : '降半音'}">−</button>
    <button type="button" class="gtp-pill" data-shift="1" title="${en ? 'Semitone up' : '升半音'}">+</button>
    <button type="button" class="gtp-pill" data-try="${s}" title="${en ? 'Audition open string' : '试听此弦空弦音'}">${en ? 'Play' : '试听'}</button>
   </div>`;
  }).join('');
  const mIdx = presets.findIndex(pr => pr.tuning.join(',') === draftTuning.join(','));
  if(presetEl) presetEl.value = String(mIdx);
 }

 function syncCapoReadout(){
  if(capoLabel) capoLabel.textContent = fmtCapoLabel(draftCapos, { en, showNone: true });
  if(capoMode === 'uniform'){
   const u = draftCapos[0] || 0;
   if(capoRange) capoRange.value = String(u);
   if(capoUniformVal) capoUniformVal.textContent = u ? (en ? 'Fret ' + u : u + ' 品') : (en ? 'Off' : '无');
  }
  renderStringRows();
 }

 function setUniformFret(v){
  const u = uClamp(Math.round(v), 0, 14);
  draftCapos = Array(6).fill(u);
  syncCapoReadout();
 }

 function setMode(nextMode){
  if(nextMode === capoMode) return;
  if(capoMode === 'spider' && !checkUniformCapo(draftCapos)){
   lastSpiderCapos = [...draftCapos];
  }
  capoMode = nextMode;
  tabsEl?.querySelectorAll('[data-capo-mode]').forEach(btn => {
   const on = btn.dataset.capoMode === capoMode;
   btn.classList.toggle('on', on);
   btn.setAttribute('aria-selected', String(on));
  });
  if(uniformPane) uniformPane.hidden = capoMode !== 'uniform';
  if(spiderPane) spiderPane.hidden = capoMode !== 'spider';
  if(capoMode === 'uniform'){
   const u = checkUniformCapo(draftCapos) ? draftCapos[0] : (draftCapos.find(v => v > 0) || 0);
   setUniformFret(u);
  }else{
   if(lastSpiderCapos && !checkUniformCapo(lastSpiderCapos) && checkUniformCapo(draftCapos) && draftCapos[0] === (lastSpiderCapos.find(v => v > 0) || 0)){
    draftCapos = [...lastSpiderCapos];
   }
   spiderEditor.setSpiderFret(draftCapos.find(v => v > 0) || 2);
   spiderEditor.sync();
   syncCapoReadout();
  }
 }

 tabsEl?.addEventListener('click', ev => {
  const btn = ev.target.closest('[data-capo-mode]');
  if(btn) setMode(btn.dataset.capoMode);
 });

 rowsEl.addEventListener('click', ev => {
  const row = ev.target.closest('[data-s]');
  if(!row) return;
  const s = Number(row.dataset.s);
  const shiftBtn = ev.target.closest('[data-shift]');
  if(shiftBtn){
   draftTuning[s] = uClamp(draftTuning[s] + Number(shiftBtn.dataset.shift), 24, 88);
   renderStringRows();
   spiderEditor.sync();
   auditionPreviewPitch(host, p, s, draftTuning, draftCapos);
   return;
  }
  if(ev.target.closest('[data-try]')){
   auditionPreviewPitch(host, p, s, draftTuning, draftCapos);
  }
 });

 presetEl?.addEventListener('change', () => {
  const idx = Number(presetEl.value);
  if(idx >= 0 && presets[idx]){
   draftTuning = [...presets[idx].tuning];
   renderStringRows();
   spiderEditor.sync();
  }
 });

 capoRange?.addEventListener('input', () => setUniformFret(Number(capoRange.value)));
 document.getElementById('gtpCapoDec')?.addEventListener('click', () => setUniformFret((draftCapos[0] || 0) - 1));
 document.getElementById('gtpCapoInc')?.addEventListener('click', () => setUniformFret((draftCapos[0] || 0) + 1));

 swatchesEl?.addEventListener('click', ev => {
  const sw = ev.target.closest('[data-color]');
  if(!sw) return;
  draftColor = sw.dataset.color;
  swatchesEl.querySelectorAll('.gtp-swatch').forEach(el => el.classList.toggle('on', el === sw));
 });
 document.getElementById('gtpTuneAbsFrets')?.addEventListener('change', ev => {
  host.setView({ absoluteFrets: !!ev.target.checked });
 });

 renderStringRows();
}

function auditionPreviewPitch(host, p, s, tuning, capos){
 // Temporarily swap tuning/capo/bar.capo during synchronous audition scheduling
 const arr = normCapos(capos);
 const cur = host.getPos();
 const curBar = p?.bars?.[cur?.i];
 const savedT = p.tuning, savedC = p.capo, savedCs = p.capos;
 const hadBarCapo = !!(curBar && Object.prototype.hasOwnProperty.call(curBar, 'capo'));
 const savedBarCapo = curBar?.capo;
 try{
  p.tuning = tuning;
  if(checkUniformCapo(arr)){
   p.capo = arr[0];
   delete p.capos;
  }else{
   p.capo = 0;
   p.capos = [...arr];
  }
  if(curBar) curBar.capo = getCapoSpec(arr);
  host.previewNote(s, 0);
 }finally{
  p.tuning = savedT;
  p.capo = savedC;
  if(savedCs !== undefined) p.capos = savedCs; else delete p.capos;
  if(curBar){
   if(hadBarCapo) curBar.capo = savedBarCapo; else delete curBar.capo;
  }
 }
}

// ---- 6.4 Mid-Song Bar Capo & Spider Capo Change Dialog ----
function openBarCapoDialog(rawHost){
 ensureStyles();
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const en = isEn();
 const tr = getActiveTrack(p) || p;
 if(tr.kind === 'percussion'){
  host.notify(en ? 'Switch to a guitar track to set mid-song capo.' : '当前为琴箱打击轨，请切换到吉他轨再设置中途换夹');
  return;
 }
 const bars = tr.bars || p.bars || [];
 const barIdx = uClamp(cur.i || 0, 0, Math.max(0, bars.length - 1));
 const b = bars[barIdx];
 if(!b) return;
 const curTick = uClamp(Math.round(cur.x || 0), 0, Math.max(0, (b.len || 3840) - 1));
 const beatUnit = 3840 / (b.d || 4);
 const fmtBeatPos = tx => {
  const bv = Math.round(((tx / beatUnit) + 1) * 100) / 100;
  return en ? `Beat ${bv}` : `第 ${bv} 拍`;
 };
 const tuning = [...(tr.tuning || p.tuning || STD_TUNING)];

 let scope = (curTick > 0 && (b.capoChanges?.some(([tx]) => tx === curTick) || b.capo == null)) ? 'beat' : 'bar';

 function getInherited(forScope = scope){
  if(forScope === 'beat' && curTick > 0){
   return getEffectiveCapoAt(tr, barIdx, Math.max(0, curTick - 1));
  }
  if(barIdx === 0) return getBaseCapos(tr);
  const prevLen = Math.max(1, bars[barIdx - 1]?.len || 3840);
  return getEffectiveCapoAt(tr, barIdx - 1, prevLen - 1);
 }

 function getExplicitAtScope(forScope = scope){
  if(forScope === 'beat' && curTick > 0){
   const hit = (b.capoChanges || []).find(([tx]) => tx === curTick);
   return hit ? normCapos(hit[1]).map(v => uClamp(v, 0, 14)) : null;
  }
  return b.capo != null ? normCapos(b.capo).map(v => uClamp(v, 0, 14)) : null;
 }

 const initInherited = getInherited(scope);
 const initExplicit = getExplicitAtScope(scope);
 const initHasExplicit = initExplicit != null;

 let mode = !initHasExplicit ? 'inherit' : (checkUniformCapo(initExplicit) ? 'uniform' : 'spider');
 let uniformFret = initHasExplicit && checkUniformCapo(initExplicit)
  ? initExplicit[0]
  : uClamp(initInherited.find(v => v > 0) || 0, 0, 14);
 let spiderCapos = initHasExplicit && !checkUniformCapo(initExplicit)
  ? [...initExplicit]
  : initInherited.map(v => uClamp(v, 0, 14));

 function findSegmentEnd(){
  let end = barIdx;
  for(let bi = barIdx + 1; bi < bars.length; bi++){
   if(bars[bi]?.capo != null) break;
   end = bi;
  }
  return end;
 }

 const title = en ? `Mid-Song Capo · Bar ${barIdx + 1}` : `中途换变调夹 · 第 ${barIdx + 1} 小节`;

 const html = `<div class="gtp-modal gtp-capo-modal" id="gtpBarCapoModal">
  <div class="gtp-capo-context" id="gtpBarCapoContext"></div>
  ${curTick > 0 ? `<div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Change Position' : '生效位置'}</span>
   <div class="gtp-seg" id="gtpBarCapoScope" role="tablist">
    <button type="button" role="tab" data-capo-scope="bar" aria-selected="${scope === 'bar'}" class="${scope === 'bar' ? 'on' : ''}">${en ? `Bar ${barIdx + 1} Start` : `第 ${barIdx + 1} 小节开头`}</button>
    <button type="button" role="tab" data-capo-scope="beat" aria-selected="${scope === 'beat'}" class="${scope === 'beat' ? 'on' : ''}">${en ? `Current ${fmtBeatPos(curTick)} (Mid-Bar)` : `当前拍点（${fmtBeatPos(curTick)} · 节中换夹）`}</button>
   </div>
  </div>` : ''}
  <div class="gtp-modal-sec">
   <div class="gtp-seg" id="gtpBarCapoTabs" role="tablist">
    <button type="button" role="tab" data-bar-mode="inherit" aria-selected="${mode === 'inherit'}" class="${mode === 'inherit' ? 'on' : ''}">${en ? 'Inherit Previous' : '沿用前位'}</button>
    <button type="button" role="tab" data-bar-mode="uniform" aria-selected="${mode === 'uniform'}" class="${mode === 'uniform' ? 'on' : ''}">${en ? 'Full / Capo Off' : '整夹 / 撤夹'}</button>
    <button type="button" role="tab" data-bar-mode="spider" aria-selected="${mode === 'spider'}" class="${mode === 'spider' ? 'on' : ''}">${en ? 'Spider / Partial' : '蜘蛛 / 部分夹'}</button>
   </div>
  </div>
  <div class="gtp-modal-sec" id="gtpBarInheritPane"${mode !== 'inherit' ? ' hidden' : ''}>
   <div class="gtp-capo-note" id="gtpBarInheritText"></div>
  </div>
  <div class="gtp-modal-sec" id="gtpBarUniformPane"${mode !== 'uniform' ? ' hidden' : ''}>
   <div class="gtp-capo-head-row">
    <span class="gtp-modal-label">${en ? 'Capo Fret (0 = Capo Off):' : '整夹品位（0 品 = 撤夹）：'} <strong id="gtpBarUniLabel" class="gold"></strong></span>
    <button type="button" class="gtp-pill gtp-capo-clear" id="gtpBarCapoOffBtn">${en ? 'Capo Off' : '撤夹'}</button>
   </div>
   <div class="gtp-row">
    <button type="button" class="gtp-pill" id="gtpBarUniDec">−</button>
    <input type="range" id="gtpBarUniRange" min="0" max="14" value="${uniformFret}" style="flex:1"/>
    <button type="button" class="gtp-pill" id="gtpBarUniInc">+</button>
   </div>
   <div class="gtp-capo-preview-strip" id="gtpBarUniPitches"></div>
  </div>
  <div class="gtp-modal-sec" id="gtpBarSpiderPane"${mode !== 'spider' ? ' hidden' : ''}>
   ${renderSpiderCapoMarkup('gtpBar', en)}
  </div>
  <div class="gtp-modal-sec gtp-capo-keep-wrap">
   <label class="gtp-capo-keep" id="gtpCapoKeepRow"><input type="checkbox" id="gtpCapoKeepPitch"/> <span>${en ? 'Keep original sounding pitch (auto-convert frets in this segment)' : '保持原实音音高（自动换算本段已有品位）'}</span></label>
   <small class="gtp-capo-keep-hint" id="gtpBarKeepHint"></small>
   <label class="gtp-capo-keep" style="margin-top:2px"><input type="checkbox" id="gtpBarAbsFrets"${host.getView()?.absoluteFrets ? ' checked' : ''}/> <span>${en ? 'Display physical (absolute) fret numbers on TAB' : '六线谱显示真实指板绝对品数（蜘蛛夹推荐）'}</span></label>
  </div>
  <div class="gtp-modal-sec gtp-capo-list-sec">
   <div class="gtp-capo-list-head">
    <span class="gtp-modal-label">${en ? 'Active Mid-Song Capo Changes' : '当前轨道中途换夹列表'}</span>
    <span class="gtp-capo-count mono" id="gtpBarCapoCount">0</span>
   </div>
   <div class="gtp-capo-list" id="gtpBarCapoList"></div>
  </div>
 </div>`;

 host.dialog(title, html, en ? 'Apply' : '应用换夹', () => {
  const inheritedNow = getInherited(scope);
  const nextCapos = mode === 'inherit'
   ? [...inheritedNow]
   : mode === 'uniform'
    ? Array(6).fill(uniformFret)
    : [...spiderCapos];

  const isBeatScope = scope === 'beat' && curTick > 0;
  const keepPitch = !isBeatScope && !!document.getElementById('gtpCapoKeepPitch')?.checked;

  const applyCapoMutationOnBars = targetBars => {
   const tb = targetBars[barIdx];
   if(!tb) return;
   if(isBeatScope){
    const prevList = Array.isArray(tb.capoChanges) ? tb.capoChanges.filter(([tx]) => tx !== curTick) : [];
    if(mode !== 'inherit') prevList.push([curTick, getCapoSpec(nextCapos)]);
    prevList.sort((a, z) => a[0] - z[0]);
    if(prevList.length) tb.capoChanges = prevList;
    else delete tb.capoChanges;
   }else{
    if(mode === 'inherit') delete tb.capo;
    else tb.capo = getCapoSpec(nextCapos);
   }
  };

  const shiftPlan = [];
  if(keepPitch){
   const simTr = { capo: tr.capo, ...(Array.isArray(tr.capos) ? { capos: [...tr.capos] } : {}), bars: bars.map(bb => ({ len: bb.len, capo: bb.capo, capoChanges: Array.isArray(bb.capoChanges) ? bb.capoChanges.map(e => [e[0], Array.isArray(e[1]) ? [...e[1]] : e[1]]) : undefined })) };
   applyCapoMutationOnBars(simTr.bars);
   const startTick = isBeatScope ? curTick : 0;
   for(let bi = barIdx; bi < bars.length; bi++){
    const barObj = bars[bi];
    if(!barObj?.cols) continue;
    for(const [xKey, c] of Object.entries(barObj.cols)){
     const x = +xKey;
     if(bi === barIdx && x < startTick) continue;
     if(!c?.f) continue;
     const oldC = getEffectiveCapoAt(tr, bi, x);
     const newC = getEffectiveCapoAt(simTr, bi, x);
     for(let s = 0; s < 6; s++){
      const d = (oldC[s] || 0) - (newC[s] || 0);
      if(d === 0 || c.f[s] == null || c.fx?.[s]?.dead) continue;
      const nf = c.f[s] + d;
      if(nf < 0 || nf > 24){
       host.notify(en
        ? `Cannot keep pitch: Bar ${bi + 1} string ${s + 1} would become fret ${nf} (out of 0–24). Change aborted.`
        : `无法保持原实音：第 ${bi + 1} 小节 ${s + 1} 弦换算后为 ${nf} 品（超出 0–24 品），已取消换夹。`);
       return;
      }
      const fx = c.fx?.[s];
      if(fx?.pitch != null && fx.harmonicType === 2){
       const off = (fx.touch != null && fx.touch > c.f[s]) ? Math.round(fx.touch - c.f[s]) : 12;
       if(nf + off > 36){
        host.notify(en
         ? `Cannot keep pitch: Bar ${bi + 1} string ${s + 1} harmonic touch exceeds fret 36. Change aborted.`
         : `无法保持原实音：第 ${bi + 1} 小节 ${s + 1} 弦泛音触点超出 36 品，已取消换夹。`);
        return;
       }
      }
      if(fx?.grace && Number.isInteger(fx.grace.fret)){
       const ngf = fx.grace.fret + d;
       if(ngf < 0 || ngf > 36){
        host.notify(en
         ? `Cannot keep pitch: Bar ${bi + 1} string ${s + 1} grace fret would become ${ngf} (out of 0–36). Change aborted.`
         : `无法保持原实音：第 ${bi + 1} 小节 ${s + 1} 弦倚音品位换算后为 ${ngf} 品（超出 0–36 品），已取消换夹。`);
        return;
       }
      }
      shiftPlan.push({ bi, x, s, d });
     }
    }
   }
  }

  let shiftedCount = 0;
  host.change(() => {
   const harmSnap = typeof snapshotSettledHarmonics === 'function' ? snapshotSettledHarmonics(tr) : null;
   applyCapoMutationOnBars(bars);

   if(shiftPlan.length){
    const shiftedKeys = new Set();
    for(const item of shiftPlan){
     const c = bars[item.bi]?.cols?.[item.x];
     if(!c || c.f[item.s] == null) continue;
     const oldF = c.f[item.s];
     c.f[item.s] = oldF + item.d;
     const fx = c.fx?.[item.s];
     if(fx?.pitch != null && fx.harmonicType === 2 && fx.touch != null && fx.touch > oldF){
      fx.touch = c.f[item.s] + Math.round(fx.touch - oldF);
     }
     if(fx?.grace && Number.isInteger(fx.grace.fret)){
      fx.grace.fret = uClamp(fx.grace.fret + item.d, 0, 36);
     }
     shiftedKeys.add(`${item.bi}:${item.x}:${item.s}`);
     shiftedCount++;
    }
    for(const item of shiftPlan){
     const c = bars[item.bi]?.cols?.[item.x];
     const fx = c?.fx?.[item.s];
     if(fx?.slide && !fx.exit){
      const next = getNearby(p, { i: item.bi, x: item.x, s: item.s }, 1);
      if(next && !shiftedKeys.has(`${next.i}:${next.x}:${next.s}`)){
       fx.slide = next.f - c.f[item.s];
       if(fx.slide === 0) doDropLink(getNoteAt(p, item.bi, item.x, item.s), next);
      }
     }
     const prev = getNearby(p, { i: item.bi, x: item.x, s: item.s }, -1);
     if(prev && prev.fx.slide && !prev.fx.exit && !shiftedKeys.has(`${prev.i}:${prev.x}:${prev.s}`)){
      prev.fx.slide = c.f[item.s] - prev.f;
      if(prev.fx.slide === 0) doDropLink(prev, getNoteAt(p, item.bi, item.x, item.s));
     }
    }
   }
   if(!shiftPlan.length && harmSnap && harmSnap.size && typeof reconcileTrackHarmonics === 'function') reconcileTrackHarmonics(tr, harmSnap);
   syncProjectTracks(p);
  }, false);

  if(typeof paintNeck === 'function') paintNeck();
  host.redraw();

  if(isBeatScope){
   if(mode === 'inherit'){
    host.notify(en ? `Removed mid-bar capo change at Bar ${barIdx + 1} ${fmtBeatPos(curTick)}` : `已移除第 ${barIdx + 1} 小节 ${fmtBeatPos(curTick)} 换夹`);
   }else{
    const lbl = fmtCapoLabel(nextCapos, { en, compact: true, isMidChange: true });
    host.notify(en ? `Bar ${barIdx + 1} ${fmtBeatPos(curTick)}: ${lbl}` + (shiftedCount ? ` (${shiftedCount} notes converted)` : '') : `第 ${barIdx + 1} 小节 ${fmtBeatPos(curTick)}：${lbl}` + (shiftedCount ? `（换算 ${shiftedCount} 音）` : ''));
   }
   return;
  }
  if(mode === 'inherit'){
   host.notify(en
    ? `Bar ${barIdx + 1}: reverted to inherited capo` + (shiftedCount ? ` (${shiftedCount} notes converted)` : '')
    : `第 ${barIdx + 1} 小节已沿用前节变调夹` + (shiftedCount ? `（换算 ${shiftedCount} 音）` : ''));
  }else{
   const lbl = fmtCapoLabel(nextCapos, { en, compact: true, isMidChange: true });
   host.notify(en
    ? `Bar ${barIdx + 1}: ${lbl}` + (shiftedCount ? ` (${shiftedCount} notes converted)` : '')
    : `第 ${barIdx + 1} 小节：${lbl}` + (shiftedCount ? `（保持实音换算 ${shiftedCount} 音）` : ''));
  }
 });

 const modal = document.getElementById('gtpBarCapoModal');
 if(!modal) return;
 const ctxEl = document.getElementById('gtpBarCapoContext');
 const scopeEl = document.getElementById('gtpBarCapoScope');
 const tabsEl = document.getElementById('gtpBarCapoTabs');
 const inheritPane = document.getElementById('gtpBarInheritPane');
 const inheritText = document.getElementById('gtpBarInheritText');
 const uniformPane = document.getElementById('gtpBarUniformPane');
 const spiderPane = document.getElementById('gtpBarSpiderPane');
 const uniLabel = document.getElementById('gtpBarUniLabel');
 const uniRange = document.getElementById('gtpBarUniRange');
 const uniOffBtn = document.getElementById('gtpBarCapoOffBtn');
 const uniPitches = document.getElementById('gtpBarUniPitches');
 const keepRow = document.getElementById('gtpCapoKeepRow');
 const keepHint = document.getElementById('gtpBarKeepHint');
 const listEl = document.getElementById('gtpBarCapoList');
 const countEl = document.getElementById('gtpBarCapoCount');

 const spiderEditor = bindSpiderCapoEditor('gtpBar', {
  en,
  getTuning: () => tuning,
  getCapos: () => spiderCapos,
  setCapos: next => {
   spiderCapos = normCapos(next).map(v => uClamp(v, 0, 14));
  },
  onAudition: s => auditionPreviewPitch(host, p, s, tuning, spiderCapos),
 });

 function syncContextAndInherit(){
  const inh = getInherited(scope);
  const inhLbl = fmtCapoLabel(inh, { en, showNone: true });
  const expNow = getExplicitAtScope(scope);
  const curHas = expNow != null;
  const curLbl = curHas ? fmtCapoLabel(expNow, { en, compact: true, isMidChange: true }) : '';
  const whereLbl = scope === 'beat' && curTick > 0
   ? (en ? `Bar ${barIdx + 1} ${fmtBeatPos(curTick)}` : `第 ${barIdx + 1} 小节 ${fmtBeatPos(curTick)}`)
   : (en ? `Bar ${barIdx + 1}` : `第 ${barIdx + 1} 小节`);
  if(ctxEl){
   ctxEl.innerHTML = `<span class="gtp-capo-ctx-item"><span>${en ? 'Active before here:' : '当前生效：'}</span><strong class="mono">${uEsc(inhLbl)}</strong></span>`
    + (curHas ? `<span class="gtp-capo-ctx-badge mono">${en ? 'Set here: ' : '此处已设：'}${uEsc(curLbl)}</span>` : '');
  }
  if(inheritText){
   inheritText.textContent = en
    ? `Removes any explicit capo change at ${whereLbl} and inherits: ${inhLbl}.`
    : `移除 ${whereLbl} 的独立换夹标记，沿用前位把位：${inhLbl}。`;
  }
  if(keepRow) keepRow.hidden = scope === 'beat' && curTick > 0;
  const segEnd = findSegmentEnd();
  if(keepHint){
   keepHint.textContent = scope === 'beat' && curTick > 0
    ? (en
      ? `Mid-bar rolling capo takes effect from ${fmtBeatPos(curTick)} onward; existing relative frets remain intact and harmonics auto-sync.`
      : `节中滚夹从 ${fmtBeatPos(curTick)} 起生效，保留已有相对品位并自动同步泛音音高。`)
    : (en
      ? `Affects Bar ${barIdx + 1}${segEnd > barIdx ? '–' + (segEnd + 1) : ''} (until next capo change). Aborts safely if any fret leaves 0–36.`
      : `影响范围：第 ${barIdx + 1}${segEnd > barIdx ? '–' + (segEnd + 1) : ''} 小节（至下一处换夹前）；超出 0–36 品将自动中止。`);
  }
 }

 function syncUniform(){
  uniformFret = uClamp(Math.round(uniformFret), 0, 14);
  if(uniRange) uniRange.value = String(uniformFret);
  if(uniLabel){
   uniLabel.textContent = uniformFret === 0
    ? (en ? '0 · Capo Off' : '0 品 · 撤夹')
    : (en ? `Capo ${uniformFret}` : `Capo ${uniformFret}（${uniformFret} 品）`);
  }
  if(uniOffBtn) uniOffBtn.disabled = uniformFret === 0;
  if(uniPitches){
   uniPitches.innerHTML = [5, 4, 3, 2, 1, 0].map(s =>
    `<button type="button" class="gtp-capo-pitch-chip mono" data-uni-try="${s}" title="${en ? 'Audition open string' : '试听空弦音'}"><small>${s + 1}</small>${uNoteOct(tuning[s] + uniformFret)}</button>`
   ).join('');
  }
 }

 function renderActiveList(){
  if(!listEl) return;
  const changes = [];
  for(let bi = 0; bi < bars.length; bi++){
   if(bars[bi]?.capo != null) changes.push({ bi, tick: -1, capos: normCapos(bars[bi].capo) });
   if(Array.isArray(bars[bi]?.capoChanges)){
    for(const [tx, cs] of bars[bi].capoChanges){
     changes.push({ bi, tick: tx, capos: normCapos(cs) });
    }
   }
  }
  if(countEl) countEl.textContent = String(changes.length);
  if(!changes.length){
   listEl.innerHTML = `<div class="gtp-capo-empty">${en ? 'No mid-song capo changes on this track.' : '当前轨道尚无中途换夹标记'}</div>`;
   return;
  }
  listEl.innerHTML = changes.map(({ bi, tick, capos }) => {
   const lbl = fmtCapoLabel(capos, { en, compact: true, isMidChange: true });
   const isCur = bi === barIdx && (tick < 0 ? curTick === 0 : tick === curTick);
   const barObj = bars[bi];
   const bUnit = 3840 / (barObj?.d || 4);
   const beatTag = tick >= 0 ? (en ? ` · B${Math.round(((tick / bUnit) + 1) * 100) / 100}` : ` · ${Math.round(((tick / bUnit) + 1) * 100) / 100}拍`) : '';
   return `<div class="gtp-capo-item${isCur ? ' current' : ''}">
    <span class="gtp-capo-item-bar mono">${en ? 'Bar ' + (bi + 1) : '第 ' + (bi + 1) + ' 小节'}${beatTag}</span>
    <span class="gtp-capo-item-lbl mono">${uEsc(lbl)}</span>
    ${isCur ? `<span class="gtp-capo-item-tag">${en ? 'Here' : '当前'}</span>` : ''}
    <div class="gtp-capo-item-act">
     <button type="button" class="gtp-pill" data-jump-bar="${bi}" data-jump-tick="${tick >= 0 ? tick : 0}">${en ? 'Jump' : '跳转'}</button>
     <button type="button" class="gtp-pill gtp-capo-del" data-del-bar="${bi}" data-del-tick="${tick}">${en ? 'Remove' : '移除'}</button>
    </div>
   </div>`;
  }).join('');
 }

 function setBarMode(nextMode){
  mode = nextMode;
  tabsEl?.querySelectorAll('[data-bar-mode]').forEach(btn => {
   const on = btn.dataset.barMode === mode;
   btn.classList.toggle('on', on);
   btn.setAttribute('aria-selected', String(on));
  });
  if(inheritPane) inheritPane.hidden = mode !== 'inherit';
  if(uniformPane) uniformPane.hidden = mode !== 'uniform';
  if(spiderPane) spiderPane.hidden = mode !== 'spider';
  if(mode === 'uniform') syncUniform();
  if(mode === 'spider') spiderEditor.sync();
 }

 scopeEl?.addEventListener('click', ev => {
  const btn = ev.target.closest('[data-capo-scope]');
  if(!btn) return;
  scope = btn.dataset.capoScope === 'beat' ? 'beat' : 'bar';
  scopeEl.querySelectorAll('[data-capo-scope]').forEach(el => {
   const on = el.dataset.capoScope === scope;
   el.classList.toggle('on', on);
   el.setAttribute('aria-selected', String(on));
  });
  const exp = getExplicitAtScope(scope);
  const inh = getInherited(scope);
  if(exp){
   if(checkUniformCapo(exp)){ uniformFret = exp[0]; setBarMode('uniform'); }
   else{ spiderCapos = [...exp]; setBarMode('spider'); }
  }else{
   uniformFret = uClamp(inh.find(v => v > 0) || 0, 0, 14);
   spiderCapos = inh.map(v => uClamp(v, 0, 14));
   setBarMode('inherit');
  }
  syncContextAndInherit();
 });

 tabsEl?.addEventListener('click', ev => {
  const btn = ev.target.closest('[data-bar-mode]');
  if(btn) setBarMode(btn.dataset.barMode);
 });

 uniRange?.addEventListener('input', () => { uniformFret = Number(uniRange.value); syncUniform(); });
 document.getElementById('gtpBarUniDec')?.addEventListener('click', () => { uniformFret = uClamp(uniformFret - 1, 0, 14); syncUniform(); });
 document.getElementById('gtpBarUniInc')?.addEventListener('click', () => { uniformFret = uClamp(uniformFret + 1, 0, 14); syncUniform(); });
 uniOffBtn?.addEventListener('click', () => { uniformFret = 0; syncUniform(); });
 uniPitches?.addEventListener('click', ev => {
  const chip = ev.target.closest('[data-uni-try]');
  if(chip) auditionPreviewPitch(host, p, Number(chip.dataset.uniTry), tuning, Array(6).fill(uniformFret));
 });
 document.getElementById('gtpBarAbsFrets')?.addEventListener('change', ev => {
  host.setView({ absoluteFrets: !!ev.target.checked });
 });

 listEl?.addEventListener('click', ev => {
  const jumpBtn = ev.target.closest('[data-jump-bar]');
  if(jumpBtn){
   const targetBi = Number(jumpBtn.dataset.jumpBar);
   const targetTick = Number(jumpBtn.dataset.jumpTick) || 0;
   document.getElementById('popup')?.close();
   host.selectCell(targetBi, targetTick, cur.s);
   if(typeof paintNeck === 'function') paintNeck();
   return;
  }
  const delBtn = ev.target.closest('[data-del-bar]');
  if(delBtn){
   const targetBi = Number(delBtn.dataset.delBar);
   const targetTick = Number(delBtn.dataset.delTick);
   if(!bars[targetBi]) return;
   host.change(() => {
    const harmSnap = typeof snapshotSettledHarmonics === 'function' ? snapshotSettledHarmonics(tr) : null;
    if(targetTick >= 0){
     bars[targetBi].capoChanges = (bars[targetBi].capoChanges || []).filter(([tx]) => tx !== targetTick);
     if(!bars[targetBi].capoChanges.length) delete bars[targetBi].capoChanges;
    }else{
     delete bars[targetBi].capo;
    }
    if(harmSnap && harmSnap.size && typeof reconcileTrackHarmonics === 'function') reconcileTrackHarmonics(tr, harmSnap);
    syncProjectTracks(p);
   }, false);
   if(typeof paintNeck === 'function') paintNeck();
   if(targetBi === barIdx && ((targetTick < 0 && scope === 'bar') || (targetTick === curTick && scope === 'beat'))) setBarMode('inherit');
   syncContextAndInherit();
   renderActiveList();
   host.notify(en ? `Removed capo change on Bar ${targetBi + 1}` : `已移除第 ${targetBi + 1} 小节的换夹标记`);
  }
 });

 syncContextAndInherit();
 syncUniform();
 spiderEditor.sync();
 renderActiveList();
}

// ---- 6.4b Mid-Song Peg Detuning / Keith Banjo Tuners Dialog ----
function openPegDetuneDialog(rawHost){
 ensureStyles();
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const en = isEn();
 const tr = getActiveTrack(p) || p;
 if(tr.kind === 'percussion'){
  host.notify(en ? 'Switch to a guitar track to configure peg detuning.' : '当前为琴箱打击轨，请切换到吉他轨再设置动态拧弦');
  return;
 }
 const bars = tr.bars || p.bars || [];
 const barIdx = uClamp(cur.i || 0, 0, Math.max(0, bars.length - 1));
 const b = bars[barIdx];
 if(!b) return;
 const tick = uClamp(Math.round(cur.x || 0), 0, Math.max(0, (b.len || 3840) - 1));
 const incomingExact = getEffectiveTuningAt(tr, barIdx, tick, { excludeAt: true, exact: true });
 const incoming = incomingExact.map(v => Math.round(v));
 const existingList = Array.isArray(b.tuningChanges) ? b.tuningChanges.filter(e => e[0] === tick) : [];
 const initEntry = existingList.find(e => e[1] === cur.s) || existingList[0] || null;

 let selS = initEntry ? initEntry[1] : uClamp(cur.s ?? 5, 0, 5);
 let targetMidi = initEntry ? initEntry[2] : uClamp(incoming[selS] - 2, 15, 95);
 let rampTicks = initEntry ? (initEntry[3] || 0) : 960;

 const presets = [
  { id: 's6_d', zh: '6弦 E2↘D2', en: 'S6 E2↘D2', s: 5, midi: 38, ramp: 960 },
  { id: 's6_e', zh: '6弦 D2↗E2', en: 'S6 D2↗E2', s: 5, midi: 40, ramp: 960 },
  { id: 's5_g', zh: '5弦 A2↘G2', en: 'S5 A2↘G2', s: 4, midi: 43, ramp: 960 },
  { id: 's2_a', zh: '2弦 B3↘A3', en: 'S2 B3↘A3', s: 1, midi: 57, ramp: 480 },
  { id: 's1_d', zh: '1弦 E4↘D4', en: 'S1 E4↘D4', s: 0, midi: 62, ramp: 480 },
 ];
 const speedPresets = [
  { ticks: 0,    zh: '瞬时 0',     en: 'Instant 0' },
  { ticks: 240,  zh: '十六分 240', en: '16th (240)' },
  { ticks: 480,  zh: '八分 480',   en: '8th (480)' },
  { ticks: 960,  zh: '四分 960',   en: 'Quarter (960)' },
  { ticks: 1920, zh: '二分 1920',  en: 'Half (1920)' },
 ];

 const beatNo = (tick / 960 + 1).toFixed(2).replace(/\.00$/, '');
 const title = en ? `Peg Detuning · Bar ${barIdx + 1} Beat ${beatNo}` : `曲中动态拧弦 · 第 ${barIdx + 1} 小节 第 ${beatNo} 拍`;

 const html = `<div class="gtp-modal gtp-capo-modal" id="gtpPegDetuneModal">
  <div class="gtp-capo-context" id="gtpPegContext">
   <span class="gtp-capo-ctx-item"><span>${en ? 'Incoming tuning:' : '当前生效调弦：'}</span><strong class="mono">${incoming.map(uNoteOct).reverse().join(' ')}</strong></span>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Quick Keith-Tuner Presets' : '常用指弹拧弦预设'}</span>
   <div class="gtp-pills" id="gtpPegPresets">
    ${presets.map(pr => `<button type="button" class="gtp-pill" data-peg-preset="${pr.id}">${uEsc(en ? pr.en : pr.zh)}</button>`).join('')}
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Target String (6th Low → 1st High)' : '选择拧动琴弦（6 弦低音 → 1 弦高音）'}</span>
   <div class="gtp-pills" id="gtpPegStrings">
    ${[5, 4, 3, 2, 1, 0].map(s => `<button type="button" class="gtp-pill${s === selS ? ' on' : ''}" data-peg-s="${s}">${en ? 'S' + (s + 1) : (s + 1) + ' 弦'} ${uNoteOct(incoming[s])}</button>`).join('')}
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Target Open Pitch' : '目标空弦音高'}</span>
   <div class="gtp-row">
    <button type="button" class="gtp-pill" id="gtpPegDec">−</button>
    <strong class="gtp-tune-note mono" id="gtpPegPitchReadout" style="min-width:140px"></strong>
    <button type="button" class="gtp-pill" id="gtpPegInc">+</button>
    <button type="button" class="gtp-pill" id="gtpPegAudition">${en ? 'Audition Glide' : '试听拧弦滑音'}</button>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Glide Speed (0 = Instant Retune, > 0 = Continuous Peg Glissando)' : '拧弦滑变时长（0 = 瞬时换调，> 0 = 延音中连续滑变）'}</span>
   <div class="gtp-pills" id="gtpPegSpeeds">
    ${speedPresets.map(sp => `<button type="button" class="gtp-pill${sp.ticks === rampTicks ? ' on' : ''}" data-peg-ramp="${sp.ticks}">${uEsc(en ? sp.en : sp.zh)}</button>`).join('')}
   </div>
   <div class="gtp-row">
    <label class="gtp-modal-label" for="gtpPegRampInput">${en ? 'Custom ticks:' : '自定义 ticks：'}</label>
    <input type="number" id="gtpPegRampInput" class="gtp-input" min="0" max="15360" step="60" value="${rampTicks}" style="width:110px"/>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <label class="gtp-capo-keep"><input type="checkbox" id="gtpPegSyncHarm" checked/> <span>${en ? 'Sync downstream harmonic sounding pitches on this string' : '同步更新该弦后续泛音实音音高'}</span></label>
  </div>
  <div class="gtp-modal-sec gtp-capo-list-sec">
   <div class="gtp-capo-list-head">
    <span class="gtp-modal-label">${en ? 'Active Mid-Song Peg Changes' : '当前轨道动态拧弦列表'}</span>
    <span class="gtp-capo-count mono" id="gtpPegCount">0</span>
   </div>
   <div class="gtp-capo-list" id="gtpPegList"></div>
  </div>
 </div>`;

 host.dialog(title, html, en ? 'Apply Peg Change' : '应用拧弦', () => {
  const syncHarm = !!document.getElementById('gtpPegSyncHarm')?.checked;
  const finalRamp = uClamp(Math.round(Number(document.getElementById('gtpPegRampInput')?.value ?? rampTicks) || 0), 0, 15360);
  const curList = Array.isArray(b.tuningChanges) ? b.tuningChanges : [];
  const isReplace = curList.some(e => e[0] === tick && e[1] === selS);
  if(!isReplace && curList.length >= 64){
   host.notify(en ? 'Max 64 peg detune changes per bar reached.' : '本小节动态拧弦已达上限（64 条），请先移除旧标记。');
   return;
  }

  host.change(() => {
   const harmSnap = syncHarm && typeof snapshotSettledHarmonics === 'function'
    ? snapshotSettledHarmonics(tr, [selS])
    : null;
   b.tuningChanges = (b.tuningChanges || []).filter(e => !(e[0] === tick && e[1] === selS));
   b.tuningChanges.push([tick, selS, targetMidi, finalRamp]);
   b.tuningChanges.sort((a, z) => (a[0] - z[0]) || (a[1] - z[1]));
   if(harmSnap && typeof reconcileSettledHarmonics === 'function'){
    reconcileSettledHarmonics(tr, harmSnap);
   }
   syncProjectTracks(p);
  }, false);
  if(typeof paintNeck === 'function') paintNeck();
  host.redraw();
  const lbl = typeof formatTuningChangeLabel === 'function'
   ? formatTuningChangeLabel([tick, selS, targetMidi, finalRamp], incoming[selS])
   : `${selS + 1}→${uNoteOct(targetMidi)}`;
  host.notify(en ? `Peg detune set: ${lbl}` : `已设置动态拧弦：${lbl}`);
 });

 const modal = document.getElementById('gtpPegDetuneModal');
 if(!modal) return;
 const readoutEl = document.getElementById('gtpPegPitchReadout');
 const rampInput = document.getElementById('gtpPegRampInput');
 const listEl = document.getElementById('gtpPegList');
 const countEl = document.getElementById('gtpPegCount');

 function syncPegUI(){
  const fromM = incoming[selS];
  const d = targetMidi - fromM;
  const dStr = d === 0 ? '±0' : (d > 0 ? `+${d}` : String(d));
  if(readoutEl) readoutEl.textContent = `${uNoteOct(fromM)} → ${uNoteOct(targetMidi)} (${dStr})`;
  if(rampInput && document.activeElement !== rampInput) rampInput.value = String(rampTicks);
  modal.querySelectorAll('[data-peg-s]').forEach(btn => btn.classList.toggle('on', Number(btn.dataset.pegS) === selS));
  modal.querySelectorAll('[data-peg-ramp]').forEach(btn => btn.classList.toggle('on', Number(btn.dataset.pegRamp) === rampTicks));
 }

 function renderPegList(){
  if(!listEl) return;
  const rows = [];
  for(let bi = 0; bi < bars.length; bi++){
   const list = bars[bi]?.tuningChanges || [];
   for(let ei = 0; ei < list.length; ei++){
    rows.push({ bi, ei, entry: list[ei] });
   }
  }
  if(countEl) countEl.textContent = String(rows.length);
  if(!rows.length){
   listEl.innerHTML = `<div class="gtp-capo-empty">${en ? 'No mid-song peg detuning events on this track.' : '当前轨道尚无动态拧弦标记'}</div>`;
   return;
  }
  listEl.innerHTML = rows.map(({ bi, entry }) => {
   const [tx, s, tmVal, rT] = entry;
   const prevM = getEffectiveTuningAt(tr, bi, tx, { excludeAt: true })[s];
   const lbl = typeof formatTuningChangeLabel === 'function' ? formatTuningChangeLabel(entry, prevM) : `S${s + 1}→${uNoteOct(tmVal)}`;
   return `<div class="gtp-capo-item${bi === barIdx && tx === tick ? ' current' : ''}">
    <span class="gtp-capo-item-bar mono">${en ? `Bar ${bi + 1} @${tx}` : `第 ${bi + 1} 节 @${tx}`}</span>
    <span class="gtp-capo-item-lbl mono">${uEsc(lbl)}${rT > 0 ? ` (${rT}t)` : ''}</span>
    <div class="gtp-capo-item-act">
     <button type="button" class="gtp-pill" data-peg-jump="${bi}:${tx}:${s}">${en ? 'Jump' : '跳转'}</button>
     <button type="button" class="gtp-pill gtp-capo-del" data-peg-del="${bi}:${tx}:${s}">${en ? 'Remove' : '移除'}</button>
    </div>
   </div>`;
  }).join('');
 }

 modal.addEventListener('click', ev => {
  const preBtn = ev.target.closest('[data-peg-preset]');
  if(preBtn){
   const pr = presets.find(x => x.id === preBtn.dataset.pegPreset);
   if(pr){ selS = pr.s; targetMidi = pr.midi; rampTicks = pr.ramp; syncPegUI(); }
   return;
  }
  const sBtn = ev.target.closest('[data-peg-s]');
  if(sBtn){
   selS = Number(sBtn.dataset.pegS);
   const match = (b.tuningChanges || []).find(e => e[0] === tick && e[1] === selS);
   targetMidi = match ? match[2] : uClamp(incoming[selS] - 2, 15, 95);
   rampTicks = match ? (match[3] || 0) : 960;
   if(rampInput) rampInput.value = String(rampTicks);
   syncPegUI();
   return;
  }
  const rBtn = ev.target.closest('[data-peg-ramp]');
  if(rBtn){
   rampTicks = Number(rBtn.dataset.pegRamp);
   syncPegUI();
   return;
  }
  if(ev.target.closest('#gtpPegDec')){
   targetMidi = uClamp(targetMidi - 1, 15, 95); syncPegUI(); return;
  }
  if(ev.target.closest('#gtpPegInc')){
   targetMidi = uClamp(targetMidi + 1, 15, 95); syncPegUI(); return;
  }
  if(ev.target.closest('#gtpPegAudition')){
   const demoCol = makeColumn('pick', 84);
   demoCol.f[selS] = 0;
   demoCol.fx = { [selS]: { len: Math.max(960, rampTicks + 480) } };
   demoCol._pegPreview = { tuning: [...incomingExact], s: selS, targetMidi, rampTicks };
   host.audition(demoCol, false);
   return;
  }
  const jBtn = ev.target.closest('[data-peg-jump]');
  if(jBtn){
   const [bi, tx, s] = jBtn.dataset.pegJump.split(':').map(Number);
   document.getElementById('popup')?.close();
   host.selectCell(bi, tx, s);
   if(typeof paintNeck === 'function') paintNeck();
   return;
  }
  const dBtn = ev.target.closest('[data-peg-del]');
  if(dBtn){
   const [bi, tx, s] = dBtn.dataset.pegDel.split(':').map(Number);
   if(!bars[bi]?.tuningChanges) return;
   const syncHarm = !!document.getElementById('gtpPegSyncHarm')?.checked;
   host.change(() => {
    const harmSnap = syncHarm && typeof snapshotSettledHarmonics === 'function'
     ? snapshotSettledHarmonics(tr, [s])
     : null;
    bars[bi].tuningChanges = bars[bi].tuningChanges.filter(e => !(e[0] === tx && e[1] === s));
    if(!bars[bi].tuningChanges.length) delete bars[bi].tuningChanges;
    if(harmSnap && typeof reconcileSettledHarmonics === 'function'){
     reconcileSettledHarmonics(tr, harmSnap);
    }
    syncProjectTracks(p);
   }, false);
   if(typeof paintNeck === 'function') paintNeck();
   renderPegList();
  }
 });

 rampInput?.addEventListener('input', () => {
  rampTicks = uClamp(Math.round(Number(rampInput.value) || 0), 0, 15360);
  modal.querySelectorAll('[data-peg-ramp]').forEach(btn => btn.classList.toggle('on', Number(btn.dataset.pegRamp) === rampTicks));
 });

 syncPegUI();
 renderPegList();
}

// ---- 6.3 Section, Repeat, Ending & Bar Tempo Dialog ----
function openSectionDialog(rawHost){
 ensureStyles();
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const en = isEn();
 const b = p.bars[cur.i];
 const curTick = uClamp(Math.round(cur.x || 0), 0, Math.max(0, (b.len || 3840) - 1));
 const beatUnit = 3840 / (b.d || 4);
 const fmtBeat = tx => Math.round(((tx / beatUnit) + 1) * 100) / 100;
 const barTempo0 = b.tempo?.find(([t]) => Math.round(t) === 0)?.[1] ?? null;
 const beatTempo = curTick > 0 ? (b.tempo?.find(([t]) => Math.round(t) === curTick)?.[1] ?? null) : null;
 let midTemposDraft = (b.tempo || [])
  .filter(([t]) => Math.round(t) > 0 && Math.round(t) !== curTick)
  .map(([t, v]) => [Math.round(t), Number(v)]);
 const quickSections = ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Solo', 'Outro'];
 const quickEndings = ['', '1', '2', '1,2'];

 const renderMidTempoChips = () => {
  if(!midTemposDraft.length) return '';
  return `<div class="gtp-pills" id="gtpMidTempoList" style="margin-top:4px">${midTemposDraft.map(([tx, tv]) =>
   `<button type="button" class="gtp-pill on" data-del-mid-tempo="${tx}" title="${en ? 'Click to remove' : '点击移除此节中变速'}">${en ? `Beat ${fmtBeat(tx)}` : `第 ${fmtBeat(tx)} 拍`}: ♩=${tv} ×</button>`
  ).join('')}</div>`;
 };

 const html = `<div class="gtp-modal" id="gtpSectionModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? `Section Marker (Bar ${cur.i + 1})` : `段落标记（第 ${cur.i + 1} 小节）`}</span>
   <input type="text" id="gtpSecName" class="gtp-input" maxlength="40" value="${uEsc(b.section || '')}" placeholder="${en ? 'e.g. Intro, A, Chorus…' : '如 Intro、A、Chorus…'}"/>
   <div class="gtp-pills">${quickSections.map(lbl => `<button type="button" class="gtp-pill${b.section === lbl ? ' on' : ''}" data-sec="${lbl}">${lbl}</button>`).join('')}<button type="button" class="gtp-pill" data-sec="">${en ? 'Clear' : '清除'}</button></div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Repeat Signs' : '反复记号'}</span>
   <div class="gtp-row">
    <label class="gtp-row"><input type="checkbox" id="gtpRepStart"${b.repeatStart ? ' checked' : ''}/> ${en ? 'Repeat Start (|:)' : '反复起点 (|:)'}</label>
    <label class="gtp-row" style="margin-left:10px">${en ? 'Repeat End Count (:|)' : '反复结束次数 (:|)'}
     <input type="number" id="gtpRepEnd" class="gtp-input" min="0" max="16" value="${b.repeatEnd || 0}" style="width:64px"/>
    </label>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Volta / Alternate Endings' : '反复跳房子'}</span>
   <div class="gtp-row">
    <div class="gtp-pills">${quickEndings.map(e => `<button type="button" class="gtp-pill${(b.ending || '') === e ? ' on' : ''}" data-end="${e}">${e || (en ? 'None' : '无')}</button>`).join('')}</div>
    <input type="text" id="gtpEnding" class="gtp-input" maxlength="12" value="${uEsc(b.ending || '')}" placeholder="${en ? 'e.g. 1,2' : '如 1,2'}" style="width:78px"/>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Tempo Markers (Bar Start & Mid-Bar)' : '速度标记（小节开头 / 节中变速）'}</span>
   <div class="gtp-row">
    <label class="gtp-row"><input type="checkbox" id="gtpTempoOn"${barTempo0 != null ? ' checked' : ''}/> ${en ? 'At bar start' : '在本小节开头改变速度'}</label>
    <input type="number" id="gtpTempoVal" class="gtp-input" min="20" max="400" step="any" value="${barTempo0 ?? p.base ?? p.bpm}" style="width:76px"${barTempo0 == null ? ' disabled' : ''}/>
    <small>BPM</small>
   </div>
   ${curTick > 0 ? `<div class="gtp-row">
    <label class="gtp-row"><input type="checkbox" id="gtpBeatTempoOn"${beatTempo != null ? ' checked' : ''}/> ${en ? `At current Beat ${fmtBeat(curTick)}` : `在当前拍点（第 ${fmtBeat(curTick)} 拍）变速`}</label>
    <input type="number" id="gtpBeatTempoVal" class="gtp-input" min="20" max="400" step="any" value="${beatTempo ?? barTempo0 ?? p.base ?? p.bpm}" style="width:76px"${beatTempo == null ? ' disabled' : ''}/>
    <small>BPM</small>
   </div>` : ''}
   <div id="gtpMidTempoWrap">${renderMidTempoChips()}</div>
  </div>
 </div>`;

 host.dialog(en ? `Section & Repeats · Bar ${cur.i + 1}` : `段落与反复 · 第 ${cur.i + 1} 小节`, html, en ? 'Save Markers' : '保存标记', () => {
  const secVal = (document.getElementById('gtpSecName')?.value || '').trim();
  const repStart = !!document.getElementById('gtpRepStart')?.checked;
  const repEnd = uClamp(Math.round(Number(document.getElementById('gtpRepEnd')?.value || 0)), 0, 16);
  const endingVal = (document.getElementById('gtpEnding')?.value || '').trim();
  const tempoOn = !!document.getElementById('gtpTempoOn')?.checked;
  const rawTempoVal = Number(document.getElementById('gtpTempoVal')?.value);
  const tempoVal = uClamp(Number.isFinite(rawTempoVal) && rawTempoVal > 0 ? rawTempoVal : (p.base || 86), 20, 400);
  const beatTempoOn = curTick > 0 && !!document.getElementById('gtpBeatTempoOn')?.checked;
  const rawBeatTempoVal = Number(document.getElementById('gtpBeatTempoVal')?.value);
  const beatTempoVal = uClamp(Number.isFinite(rawBeatTempoVal) && rawBeatTempoVal > 0 ? rawBeatTempoVal : (tempoVal || p.base || 86), 20, 400);

  host.change(() => {
   if(secVal) b.section = secVal; else delete b.section;
   if(repStart) b.repeatStart = true; else delete b.repeatStart;
   if(repEnd >= 2) b.repeatEnd = repEnd; else delete b.repeatEnd;
   if(endingVal) b.ending = endingVal; else delete b.ending;
   const nextTempo = [...midTemposDraft];
   if(tempoOn) nextTempo.push([0, tempoVal]);
   if(beatTempoOn) nextTempo.push([curTick, beatTempoVal]);
   nextTempo.sort((a, z) => a[0] - z[0]);
   b.tempo = nextTempo;
   syncProjectTracks(p);
  }, false);
  host.notify(en ? `Updated markers on Bar ${cur.i + 1}` : `已更新第 ${cur.i + 1} 小节结构标记`);
 });

 const modal = document.getElementById('gtpSectionModal');
 if(!modal) return;
 const secIn = document.getElementById('gtpSecName');
 const endIn = document.getElementById('gtpEnding');
 const tOn = document.getElementById('gtpTempoOn');
 const tVal = document.getElementById('gtpTempoVal');
 const btOn = document.getElementById('gtpBeatTempoOn');
 const btVal = document.getElementById('gtpBeatTempoVal');
 const midWrap = document.getElementById('gtpMidTempoWrap');

 modal.addEventListener('click', ev => {
  const sb = ev.target.closest('[data-sec]');
  if(sb && secIn){
   secIn.value = sb.dataset.sec;
   modal.querySelectorAll('[data-sec]').forEach(el => el.classList.toggle('on', el === sb && sb.dataset.sec !== ''));
  }
  const eb = ev.target.closest('[data-end]');
  if(eb && endIn){
   endIn.value = eb.dataset.end;
   modal.querySelectorAll('[data-end]').forEach(el => el.classList.toggle('on', el === eb));
  }
  const delMt = ev.target.closest('[data-del-mid-tempo]');
  if(delMt){
   const tx = Number(delMt.dataset.delMidTempo);
   midTemposDraft = midTemposDraft.filter(([t]) => t !== tx);
   if(midWrap) midWrap.innerHTML = renderMidTempoChips();
  }
 });
 tOn?.addEventListener('change', () => { if(tVal) tVal.disabled = !tOn.checked; });
 btOn?.addEventListener('change', () => { if(btVal) btVal.disabled = !btOn.checked; });
}

// ---- 6.4 Visual SVG Fretboard Chord Picker Dialog (All 28 Chords) ----
function renderChordSVG(name, pat){
 // pat is string 6 -> string 1 (e.g. 'x32010')
 const vals = [...pat].map(ch => ch === 'x' || ch === 'X' ? null : Number(ch));
 const fretted = vals.filter(v => v != null && v > 0);
 const maxF = fretted.length ? Math.max(...fretted) : 4;
 const minF = fretted.length ? Math.min(...fretted) : 1;
 const baseFret = maxF > 4 ? minF : 1;
 const w = 78, h = 76;
 const x0 = 14, y0 = 16, dx = 10, dy = 13;
 let svg = `<svg viewBox="0 0 ${w} ${h}" width="78" height="76" aria-hidden="true">`;
 // Nut or base fret label
 if(baseFret === 1){
  svg += `<line x1="${x0 - 1}" y1="${y0}" x2="${x0 + 5 * dx + 1}" y2="${y0}" stroke="currentColor" stroke-width="2.6"/>`;
 }else{
  svg += `<text x="2" y="${y0 + 10}" font-size="9" font-family="Consolas,monospace" fill="var(--ui-accent,var(--gold,#ffbe6d))">${baseFret}fr</text>`;
  svg += `<line x1="${x0}" y1="${y0}" x2="${x0 + 5 * dx}" y2="${y0}" stroke="currentColor" stroke-opacity=".45" stroke-width="1"/>`;
 }
 // Horizontal fret wires (4 frets)
 for(let r = 1; r <= 4; r++){
  svg += `<line x1="${x0}" y1="${y0 + r * dy}" x2="${x0 + 5 * dx}" y2="${y0 + r * dy}" stroke="currentColor" stroke-opacity=".35" stroke-width="1"/>`;
 }
 // Vertical strings (6 -> 1)
 for(let i = 0; i < 6; i++){
  const sx = x0 + i * dx;
  svg += `<line x1="${sx}" y1="${y0}" x2="${sx}" y2="${y0 + 4 * dy}" stroke="currentColor" stroke-opacity="${.58 - i * .05}" stroke-width="${1.35 - i * .1}"/>`;
  const f = vals[i];
  if(f == null){
   svg += `<text x="${sx}" y="${y0 - 4}" text-anchor="middle" font-size="9" font-family="Consolas,monospace" fill="currentColor" opacity=".6">×</text>`;
  }else if(f === 0){
   svg += `<circle cx="${sx}" cy="${y0 - 7}" r="2.7" fill="none" stroke="currentColor" stroke-opacity=".75" stroke-width="1.1"/>`;
  }else{
   const rel = f - baseFret + 1;
   if(rel >= 1 && rel <= 4){
    const cy = y0 + (rel - 0.5) * dy;
    svg += `<circle cx="${sx}" cy="${cy}" r="3.9" fill="var(--ui-accent,var(--gold,#ffbe6d))"/>`;
   }
  }
 }
 svg += '</svg>';
 return svg;
}

function classifyChord(name){
 if(/sus|add/.test(name)) return 'ext';
 if(/7/.test(name)) return 'sev';
 if(/m(?!aj)/.test(name)) return 'min';
 return 'maj';
}

function openChordDialog(rawHost){
 ensureStyles();
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const en = isEn();
 const map = getShapesMap();
 const allNames = Object.keys(map);
 let selected = allNames[0] || 'C';
 let strokeMode = 'down';
 let cat = 'all';

 const nonStd = p.tuning.join(',') !== STD_TUNING.join(',');

 function insertChord(name){
  const frets = shapeToFrets(name);
  const b = p.bars[cur.i];
  if(!b) return;
  host.change(() => {
   const old = b.cols[cur.x];
   for(let s = 0; s < 6; s++) doUnlinkAt(p, cur.i, cur.x, s);
   if(old) doClearRoll(b, cur.x, old);
   const col = makeColumn(strokeMode, old?.v || 78);
   col.f = frets;
   b.cols[cur.x] = col;
   if(cur.x === 0) b.name = name;
  });
  host.audition(b.cols[cur.x], false);
  host.notify(en ? `Inserted chord ${name}` : `已填入和弦 ${name}`);
 }

 const html = `<div class="gtp-modal" id="gtpChordModal">
  ${nonStd ? `<small style="color:var(--ui-accent,var(--gold,#ffbe6d))">${en ? 'Note: Alternate tuning active; diagrams insert standard fret shapes' : '提示：当前为特殊调弦，指法图按标准品位填入'}</small>` : ''}
  <div class="gtp-row">
   <input type="search" id="gtpChordSearch" class="gtp-input" placeholder="${en ? 'Search chords, e.g. Cmaj7, Am, G/B, F♯m…' : '搜索和弦，如 Cmaj7、Am、G/B、F♯m…'}" style="flex:1" aria-label="${en ? 'Search chords' : '搜索和弦'}"/>
   <select id="gtpChordMode" class="gtp-input" style="width:94px;margin:0" aria-label="${en ? 'Stroke mode' : '填入奏法'}">
    <option value="down">${en ? 'Down ↓' : '下扫 ↓'}</option>
    <option value="pick">${en ? 'Pick' : '齐拨'}</option>
    <option value="up">${en ? 'Up ↑' : '上扫 ↑'}</option>
   </select>
  </div>
  <div class="gtp-pills" id="gtpChordCats">
   <button type="button" class="gtp-pill on" data-cat="all">${en ? `All (${allNames.length})` : `全部 (${allNames.length})`}</button>
   <button type="button" class="gtp-pill" data-cat="maj">${en ? 'Major' : '大调'}</button>
   <button type="button" class="gtp-pill" data-cat="min">${en ? 'Minor' : '小调'}</button>
   <button type="button" class="gtp-pill" data-cat="sev">${en ? '7th' : '七和弦'}</button>
   <button type="button" class="gtp-pill" data-cat="ext">${en ? 'Sus / Add' : '挂留/加九'}</button>
  </div>
  <div class="gtp-chord-grid" id="gtpChordGrid"></div>
  <div class="gtp-row" style="justify-content:space-between;padding-top:4px;border-top:1px solid var(--ui-border,var(--line,#323840))">
   <span id="gtpChordPicked">${en ? 'Selected: ' : '已选：'}<strong class="gold">${uEsc(selected)}</strong></span>
   <button type="button" class="gtp-pill" id="gtpChordTry">${en ? 'Audition Chord' : '试听和弦'}</button>
  </div>
 </div>`;

 host.dialog(en ? 'Chord Library' : '和弦指法库', html, en ? 'Insert at Beat' : '填入当前拍', () => insertChord(selected));

 const grid = document.getElementById('gtpChordGrid');
 const searchEl = document.getElementById('gtpChordSearch');
 const catsEl = document.getElementById('gtpChordCats');
 const modeEl = document.getElementById('gtpChordMode');
 const pickedEl = document.getElementById('gtpChordPicked');
 const tryBtn = document.getElementById('gtpChordTry');
 if(!grid) return;

 function auditionSelected(){
  const col = makeColumn(strokeMode, 80);
  col.f = shapeToFrets(selected);
  host.audition(col, false);
 }

 function renderGrid(){
  const q = (searchEl?.value || '').trim().toLowerCase().replace(/#/g, '♯').replace(/b/g, '♭');
  const list = allNames.filter(n => {
   if(cat !== 'all' && classifyChord(n) !== cat) return false;
   if(q && !n.toLowerCase().includes(q) && !n.toLowerCase().replace(/♯/g, '#').includes(q.replace(/♯/g, '#'))) return false;
   return true;
  });
  grid.innerHTML = list.map(name => `<button type="button" class="gtp-chord-card${name === selected ? ' on' : ''}" data-chord="${uEsc(name)}"><strong>${uEsc(name)}</strong>${renderChordSVG(name, map[name])}</button>`).join('') || `<small style="grid-column:1/-1;text-align:center;padding:18px">${en ? 'No matching chords' : '未找到匹配和弦'}</small>`;
 }

 grid.addEventListener('click', ev => {
  const card = ev.target.closest('[data-chord]');
  if(!card) return;
  selected = card.dataset.chord;
  if(pickedEl) pickedEl.innerHTML = `${en ? 'Selected: ' : '已选：'}<strong class="gold">${uEsc(selected)}</strong>`;
  grid.querySelectorAll('.gtp-chord-card').forEach(el => el.classList.toggle('on', el === card));
  auditionSelected();
 });
 grid.addEventListener('dblclick', ev => {
  const card = ev.target.closest('[data-chord]');
  if(!card) return;
  selected = card.dataset.chord;
  document.getElementById('popup')?.close();
  insertChord(selected);
 });
 searchEl?.addEventListener('input', renderGrid);
 modeEl?.addEventListener('change', () => { strokeMode = modeEl.value; });
 catsEl?.addEventListener('click', ev => {
  const b = ev.target.closest('[data-cat]');
  if(!b) return;
  cat = b.dataset.cat;
  catsEl.querySelectorAll('[data-cat]').forEach(el => el.classList.toggle('on', el === b));
  renderGrid();
 });
 tryBtn?.addEventListener('click', auditionSelected);
 renderGrid();
}

// ---- 6.5 Interactive Bend Curve Editor Modal ----
const BEND_PRESETS = [
 { id: 'quarter', zh: '¼ 音', en: '¼ Step', pts: [[0, 0], [0.35, 50], [1, 50]] },
 { id: 'half',    zh: '½ 音', en: '½ Step', pts: [[0, 0], [0.4, 100], [1, 100]] },
 { id: 'full',    zh: '全音 Full', en: 'Full (1)', pts: [[0, 0], [0.45, 200], [1, 200]] },
 { id: 'step15',  zh: '1½ 音', en: '1½ Step', pts: [[0, 0], [0.5, 300], [1, 300]] },
 { id: 'bendRel', zh: '推+回落', en: 'Bend+Rel', pts: [[0, 0], [0.35, 200], [0.55, 200], [0.88, 0], [1, 0]] },
 { id: 'prebend', zh: '预推 Pre', en: 'Pre-Bend', pts: [[0, 200], [1, 200]] },
 { id: 'preRel',  zh: '预推回落', en: 'Pre+Rel', pts: [[0, 200], [0.2, 200], [0.7, 0], [1, 0]] },
];

const BEND_SVG_GEOM = { w: 384, h: 168, padL: 36, padR: 14, padT: 14, padB: 22 };

function computeBendYBounds(pts, opts = {}){
 if(Number.isFinite(opts.lockedYMin) && Number.isFinite(opts.lockedYMax)){
  return { yMin: opts.lockedYMin, yMax: opts.lockedYMax };
 }
 const minCents = Math.min(0, ...pts.map(p => Number(p[1]) || 0));
 const maxCents = Math.max(200, ...pts.map(p => Number(p[1]) || 0));
 const yMin = Math.floor(minCents / 100) * 100;
 const yMax = Math.max(200, Math.ceil(maxCents / 100) * 100);
 return { yMin, yMax };
}

function formatBendStepLabel(cents){
 const abs = Math.abs(cents);
 const sign = cents < 0 ? '-' : cents > 0 ? '+' : '';
 if(abs === 0) return '0';
 if(abs === 50) return sign + '¼';
 if(abs === 100) return sign + '½';
 if(abs === 150) return sign + '¾';
 if(abs === 200) return sign + '1';
 if(abs === 300) return sign + '1½';
 if(abs === 400) return sign + '2';
 return sign + (abs / 200).toFixed(2).replace(/\.?0+$/, '');
}

function renderBendCurveSVG(pts, opts = {}){
 const { w, h, padL, padR, padT, padB } = BEND_SVG_GEOM;
 const iw = w - padL - padR, ih = h - padT - padB;
 const { yMin, yMax } = computeBendYBounds(pts, opts);
 const span = Math.max(100, yMax - yMin);
 const activeIdx = Number.isInteger(opts.activeIdx) ? opts.activeIdx : -1;
 const dragging = !!opts.dragging;
 const en = !!opts.en;
 const px = x => padL + uClamp(Number(x) || 0, 0, 1) * iw;
 const py = c => padT + (1 - (uClamp(Number(c) || 0, yMin, yMax) - yMin) / span) * ih;

 let svg = `<svg class="gtp-bend-svg" id="gtpBendSvg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" data-ymin="${yMin}" data-ymax="${yMax}" role="application" aria-label="${en ? 'Interactive 2D Bend Curve Editor' : '交互式二维推弦曲线编辑器'}">`;
 svg += `<defs><linearGradient id="gtpBendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--ui-accent,#ffbe6d)" stop-opacity="0.24"/><stop offset="100%" stop-color="var(--ui-accent,#ffbe6d)" stop-opacity="0.02"/></linearGradient></defs>`;

 // Vertical time gridlines (0%, 25%, 50%, 75%, 100%)
 for(let pct = 0; pct <= 100; pct += 25){
  const xx = px(pct / 100).toFixed(1);
  svg += `<line x1="${xx}" y1="${padT}" x2="${xx}" y2="${h - padB}" stroke="currentColor" stroke-opacity="${pct === 0 || pct === 100 ? '.24' : '.10'}" stroke-dasharray="${pct === 0 || pct === 100 ? '' : '2 3'}"/>`;
  svg += `<text x="${xx}" y="${h - 6}" text-anchor="middle" font-size="9" font-family="Consolas,monospace" fill="currentColor" opacity=".58">${pct}%</text>`;
 }

 // Horizontal pitch gridlines (50c minor dashed, 100c major labeled)
 const stepMinor = span <= 600 ? 50 : 100;
 for(let c = yMin; c <= yMax; c += stepMinor){
  const yy = py(c).toFixed(1);
  const isMajor = c % 100 === 0;
  const isZero = c === 0;
  svg += `<line x1="${padL}" y1="${yy}" x2="${w - padR}" y2="${yy}" stroke="currentColor" stroke-opacity="${isZero ? '.42' : isMajor ? '.18' : '.08'}" stroke-dasharray="${isZero ? '' : isMajor ? '3 3' : '1.5 3'}"/>`;
  if(isMajor){
   const lbl = c === 0 ? '0' : formatBendStepLabel(c);
   svg += `<text x="${padL - 6}" y="${(+yy + 3).toFixed(1)}" text-anchor="end" font-size="9.5" font-family="Consolas,monospace" fill="currentColor" opacity="${isZero ? '.85' : '.65'}">${lbl}</text>`;
  }
 }

 const zeroY = py(0).toFixed(1);
 if(pts.length >= 2){
  const coords = pts.map(pt => [px(pt[0]), py(pt[1])]);
  const lineD = coords.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const areaD = `${lineD} L ${coords[coords.length - 1][0].toFixed(1)} ${zeroY} L ${coords[0][0].toFixed(1)} ${zeroY} Z`;
  svg += `<path d="${areaD}" fill="url(#gtpBendFill)" pointer-events="none"/>`;
  svg += `<path d="${lineD}" fill="none" stroke="var(--ui-accent,#ffbe6d)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" pointer-events="none"/>`;
 }

 for(let idx = 0; idx < pts.length; idx++){
  const pt = pts[idx];
  const cx = px(pt[0]).toFixed(1), cy = py(pt[1]).toFixed(1);
  const isEnd = idx === 0 || idx === pts.length - 1;
  const isAct = idx === activeIdx;
  const pctVal = Math.round((Number(pt[0]) || 0) * 100);
  const stVal = ((Number(pt[1]) || 0) / 100).toFixed(2).replace(/\.?0+$/, '');
  const aria = en
   ? `Point ${idx + 1}: ${pctVal}%, ${stVal} semitones`
   : `控制点 ${idx + 1}：${pctVal}%，${stVal} 半音`;
  svg += `<g class="gtp-bend-pt${isAct ? ' active' : ''}${isAct && dragging ? ' dragging' : ''}" data-bend-pt="${idx}" tabindex="0" role="slider" aria-label="${uEsc(aria)}" aria-valuenow="${Math.round(pt[1] || 0)}" aria-valuemin="-1200" aria-valuemax="1200">`;
  svg += `<circle cx="${cx}" cy="${cy}" r="11" fill="transparent"/>`;
  svg += `<circle class="gtp-bend-ring" cx="${cx}" cy="${cy}" r="8.5"/>`;
  if(isEnd){
   svg += `<rect x="${(+cx - 4.8).toFixed(1)}" y="${(+cy - 4.8).toFixed(1)}" width="9.6" height="9.6" rx="2.4" fill="var(--ui-accent,#ffbe6d)" stroke="var(--ui-bg,#111418)" stroke-width="1.6"/>`;
  }else{
   svg += `<circle cx="${cx}" cy="${cy}" r="5.3" fill="var(--ui-accent,#ffbe6d)" stroke="var(--ui-bg,#111418)" stroke-width="1.6"/>`;
  }
  svg += '</g>';
 }
 svg += '</svg>';
 return svg;
}

function openBendDialog(rawHost){
 ensureStyles();
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const b = p.bars[cur.i];
 const c = b?.cols?.[cur.x];
 if(!c || !colHasPitch(c)) return host.notify(isEn() ? 'Select a note first to edit bend' : '请先选中一个音符再编辑推弦');
 const targetS = c.f[cur.s] != null ? cur.s : c.f.findIndex(v => v != null);
 if(targetS < 0) return;
 const en = isEn();
 const hasExisting = Array.isArray(c.fx?.[targetS]?.bend) && c.fx[targetS].bend.length >= 2;
 const existing = hasExisting
  ? c.fx[targetS].bend.map(pt => [Number(pt[0]), Number(pt[1])])
  : BEND_PRESETS[2].pts.map(pt => [...pt]);
 let draftPts = existing.map(pt => [...pt]).sort((a, z) => a[0] - z[0]);
 let bendEdited = !hasExisting;
 let activeIdx = -1;
 let dragState = null;

 const html = `<div class="gtp-modal" id="gtpBendModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? `Presets (String ${targetS + 1}, Fret ${c.f[targetS]})` : `常用推弦预设（${targetS + 1} 弦 ${c.f[targetS]} 品）`}</span>
   <div class="gtp-pills" id="gtpBendPresets">
    ${BEND_PRESETS.map(pr => `<button type="button" class="gtp-pill" data-bend-preset="${pr.id}">${uEsc(en ? pr.en : pr.zh)}</button>`).join('')}
   </div>
  </div>
  <div class="gtp-modal-sec">
   <div class="gtp-bend-head">
    <span class="gtp-modal-label">${en ? 'Interactive Pitch Curve (Drag Points)' : '交互式推弦曲线（可直接拖点）'}</span>
    <span class="gtp-bend-readout" id="gtpBendReadout">${en ? 'Drag nodes · Shift fine' : '拖动节点 · Shift 微调'}</span>
   </div>
   <div id="gtpBendSvgWrap">${renderBendCurveSVG(draftPts, { activeIdx, en })}</div>
   <span class="gtp-bend-hint">${en ? 'Drag points (¼-step / 5% snap, Shift = fine) · Click blank area to add (max 8) · Double-click / right-click interior point to delete' : '拖动节点（默认 ¼ 音 / 5% 吸附，按住 Shift 精细微调）· 点击空白加点（最多 8 点）· 双击或右键删除中间点'}</span>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Control Points (Time % · Semitones)' : '控制点（时间位置 % · 推弦半音数）'}</span>
   <div id="gtpBendPoints" style="display:flex;flex-direction:column;gap:5px;max-height:132px;overflow-y:auto"></div>
   <div class="gtp-row" style="justify-content:space-between;margin-top:4px">
    <button type="button" class="gtp-pill" id="gtpBendAddPt">${en ? '+ Add Point' : '+ 添加控制点'}</button>
    <div class="gtp-row">
     <button type="button" class="gtp-pill" id="gtpBendTry">${en ? 'Audition' : '试听推弦'}</button>
     <button type="button" class="gtp-pill" id="gtpBendRemove">${en ? 'Remove Bend' : '移除推弦'}</button>
    </div>
   </div>
  </div>
 </div>`;

 const pctOf = x => Math.round(uClamp(Number(x) || 0, 0, 1) * 100);
 const clampInteriorX = (idx, rawX) => {
  if(idx <= 0) return 0;
  if(idx >= draftPts.length - 1) return 1;
  const loPct = pctOf(draftPts[idx - 1][0]) + 1;
  const hiPct = pctOf(draftPts[idx + 1][0]) - 1;
  if(loPct > hiPct) return draftPts[idx][0];
  return uClamp(Math.round(uClamp(Number(rawX) || 0, 0, 1) * 100), loPct, hiPct) / 100;
 };
 const findAddPointInterval = () => {
  if(draftPts.length >= 8) return null;
  const lastIdx = draftPts.length - 1;
  const lastLo = pctOf(draftPts[lastIdx - 1][0]) + 1;
  const lastHi = pctOf(draftPts[lastIdx][0]) - 1;
  if(lastHi >= lastLo) return { insIdx: lastIdx, loPct: lastLo, hiPct: lastHi };
  let best = null, bestSpan = -1;
  for(let k = 1; k < draftPts.length; k++){
   const loPct = pctOf(draftPts[k - 1][0]) + 1;
   const hiPct = pctOf(draftPts[k][0]) - 1;
   if(hiPct >= loPct && (hiPct - loPct) > bestSpan){
    bestSpan = hiPct - loPct;
    best = { insIdx: k, loPct, hiPct };
   }
  }
  return best;
 };

 const normalizeBendDraft = () => {
  if(!bendEdited && hasExisting) return existing.map(pt => [...pt]);
  const clean = [...draftPts]
   .map(pt => [uClamp(Number(pt[0]) || 0, 0, 1), uClamp(Math.round(Number(pt[1]) || 0), -1200, 1200)])
   .sort((a, z) => a[0] - z[0]);
  if(clean.length >= 2){
   clean[0][0] = 0;
   clean[clean.length - 1][0] = 1;
   for(let i = 1; i < clean.length - 1; i++){
    const lo = Math.min(99, pctOf(clean[i - 1][0]) + 1);
    const hi = Math.max(lo, 99 - (clean.length - 2 - i));
    clean[i][0] = uClamp(pctOf(clean[i][0]), lo, hi) / 100;
   }
  }
  return clean;
 };

 host.dialog(en ? 'Bend Curve Editor' : '推弦编辑', html, en ? 'Apply Bend' : '应用推弦', () => {
  const clean = normalizeBendDraft();
  if(clean.length < 2) return;
  host.change(() => {
   c.fx ??= {}; c.fx[targetS] ??= {};
   c.fx[targetS].bend = clean;
   if(c.fx[targetS].zone === 'capo' || c.fx[targetS].zone === 'nut') delete c.fx[targetS].zone;
  }, false);
  host.audition(c, false);
  host.notify(en ? 'Bend applied' : '已应用推弦曲线');
 });

 const modal = document.getElementById('gtpBendModal');
 if(!modal) return;
 const svgWrap = document.getElementById('gtpBendSvgWrap');
 const ptsWrap = document.getElementById('gtpBendPoints');
 const readoutEl = document.getElementById('gtpBendReadout');

 function updateReadout(idx){
  if(!readoutEl) return;
  if(idx >= 0 && idx < draftPts.length){
   const pt = draftPts[idx];
   const pct = Math.round((Number(pt[0]) || 0) * 100);
   const st = ((Number(pt[1]) || 0) / 100).toFixed(2).replace(/\.?0+$/, '');
   const stepStr = formatBendStepLabel(Math.round(pt[1] || 0));
   readoutEl.textContent = en
    ? `#${idx + 1} · ${pct}% · ${Number(st) > 0 ? '+' : ''}${st} st (${stepStr})`
    : `#${idx + 1} · ${pct}% · ${Number(st) > 0 ? '+' : ''}${st} 半音 (${stepStr} 全音)`;
  }else{
   readoutEl.textContent = en ? 'Drag nodes · Shift fine' : '拖动节点 · Shift 微调';
  }
 }

 function syncPresetHighlight(){
  modal.querySelectorAll('[data-bend-preset]').forEach(btn => {
   const pr = BEND_PRESETS.find(x => x.id === btn.dataset.bendPreset);
   const match = pr && pr.pts.length === draftPts.length && pr.pts.every((p0, i) =>
    Math.abs(p0[0] - draftPts[i][0]) < 0.005 && Math.abs(p0[1] - draftPts[i][1]) < 1
   );
   btn.classList.toggle('on', !!match);
  });
 }

 function syncPointRowValues(idx){
  if(!ptsWrap) return;
  const xIn = ptsWrap.querySelector(`[data-pt-x="${idx}"]`);
  const sIn = ptsWrap.querySelector(`[data-pt-st="${idx}"]`);
  const pt = draftPts[idx];
  if(!pt) return;
  if(xIn) xIn.value = String(Math.round((Number(pt[0]) || 0) * 100));
  if(sIn) sIn.value = (pt[1] / 100).toFixed(2).replace(/\.?0+$/, '');
 }

 function clientToBendCoords(svgEl, clientX, clientY, yMin, yMax){
  const rect = svgEl.getBoundingClientRect();
  if(!rect.width || !rect.height) return { x: 0.5, cents: 0 };
  const { w, h, padL, padR, padT, padB } = BEND_SVG_GEOM;
  const iw = w - padL - padR, ih = h - padT - padB;
  const sx = ((clientX - rect.left) / rect.width) * w;
  const sy = ((clientY - rect.top) / rect.height) * h;
  const x = uClamp((sx - padL) / iw, 0, 1);
  const normY = 1 - (sy - padT) / ih;
  const cents = uClamp(yMin + normY * Math.max(100, yMax - yMin), -1200, 1200);
  return { x, cents };
 }

 function redrawSvgOnly(restoreFocusIdx = -1){
  if(!svgWrap) return;
  svgWrap.innerHTML = renderBendCurveSVG(draftPts, {
   activeIdx,
   dragging: !!dragState,
   lockedYMin: dragState?.yMin,
   lockedYMax: dragState?.yMax,
   en,
  });
  updateReadout(activeIdx);
  syncPresetHighlight();
  if(restoreFocusIdx >= 0){
   svgWrap.querySelector(`[data-bend-pt="${restoreFocusIdx}"]`)?.focus({ preventScroll: true });
  }
 }

 function syncBendUI(restoreFocusIdx = -1){
  redrawSvgOnly(restoreFocusIdx);
  const addBtn = document.getElementById('gtpBendAddPt');
  if(addBtn) addBtn.disabled = !findAddPointInterval();
  if(!ptsWrap) return;
  ptsWrap.innerHTML = draftPts.map((pt, idx) => {
   const isEnd = idx === 0 || idx === draftPts.length - 1;
   return `
   <div class="gtp-row" data-pt-row="${idx}">
    <span style="font-size:11px;opacity:.7;width:24px">#${idx + 1}</span>
    <input type="number" class="gtp-input" data-pt-x="${idx}" min="0" max="100" step="5" value="${pctOf(pt[0])}"${isEnd ? ' readonly disabled' : ''} style="width:68px" aria-label="${en ? 'Time percent' : '时间百分比'}"/>
    <span style="font-size:11px;opacity:.7">%</span>
    <input type="number" class="gtp-input" data-pt-st="${idx}" min="-12" max="12" step="0.25" value="${(pt[1] / 100).toFixed(2).replace(/\.?0+$/, '')}" style="width:74px" aria-label="${en ? 'Semitones' : '半音数'}"/>
    <span style="font-size:11px;opacity:.7">${en ? 'st' : '半音'}</span>
    ${!isEnd && draftPts.length > 2 ? `<button type="button" class="gtp-pill" data-pt-del="${idx}" aria-label="${en ? 'Delete point' : '删除控制点'}">×</button>` : ''}
   </div>`;
  }).join('');
 }

 function applyDragAt(clientX, clientY, shiftKey){
  if(!dragState) return;
  const svgEl = svgWrap?.querySelector('#gtpBendSvg');
  if(!svgEl) return;
  const idx = dragState.idx;
  const { x, cents } = clientToBendCoords(svgEl, clientX, clientY, dragState.yMin, dragState.yMax);
  const yStep = shiftKey ? 1 : 25;
  const snappedCents = uClamp(Math.round(cents / yStep) * yStep, -1200, 1200);
  const xStep = shiftKey ? 0.01 : 0.05;
  const snappedX = (idx === 0 || idx === draftPts.length - 1) ? (idx === 0 ? 0 : 1) : clampInteriorX(idx, Math.round(x / xStep) * xStep);
  draftPts[idx][0] = snappedX;
  draftPts[idx][1] = snappedCents;
  bendEdited = true;
  redrawSvgOnly();
  syncPointRowValues(idx);
  const addBtn = document.getElementById('gtpBendAddPt');
  if(addBtn) addBtn.disabled = !findAddPointInterval();
 }

 let lastTap = { idx: -1, time: 0, x: 0, y: 0 };

 if(svgWrap){
  svgWrap.addEventListener('pointerdown', ev => {
   if(ev.button !== 0) return;
   const svgEl = svgWrap.querySelector('#gtpBendSvg');
   if(!svgEl) return;
   const ptEl = ev.target.closest('[data-bend-pt]');
   const bounds = computeBendYBounds(draftPts);
   if(ptEl){
    ev.preventDefault();
    const idx = Number(ptEl.dataset.bendPt);
    const now = performance.now();
    if(idx > 0 && idx < draftPts.length - 1 && draftPts.length > 2 &&
       lastTap.idx === idx && (now - lastTap.time) < 450 &&
       Math.hypot(ev.clientX - lastTap.x, ev.clientY - lastTap.y) <= 12){
     lastTap = { idx: -1, time: 0, x: 0, y: 0 };
     dragState = null;
     draftPts.splice(idx, 1);
     bendEdited = true;
     activeIdx = Math.min(idx, draftPts.length - 1);
     syncBendUI();
     return;
    }
    activeIdx = idx;
    dragState = { idx, pointerId: ev.pointerId, yMin: bounds.yMin, yMax: bounds.yMax, moved: false, downX: ev.clientX, downY: ev.clientY };
    try{ svgWrap.setPointerCapture(ev.pointerId); }catch{}
    svgWrap.querySelectorAll('[data-bend-pt]').forEach(el => {
     el.classList.toggle('is-active', Number(el.dataset.bendPt) === idx);
    });
    updateReadout(idx);
    return;
   }
   // Click empty plot area -> insert new control point (max 8) and begin dragging immediately
   lastTap = { idx: -1, time: 0, x: 0, y: 0 };
   if(draftPts.length >= 8) return;
   ev.preventDefault();
   const { x, cents } = clientToBendCoords(svgEl, ev.clientX, ev.clientY, bounds.yMin, bounds.yMax);
   const stepPct = ev.shiftKey ? 1 : 5;
   const yStep = ev.shiftKey ? 1 : 25;
   const rawPct = uClamp(Math.round(x * 100), 1, 99);
   const snappedY = uClamp(Math.round(cents / yStep) * yStep, -1200, 1200);
   let insIdx = draftPts.findIndex((p0, k) => k > 0 && p0[0] > x);
   if(insIdx <= 0) insIdx = Math.max(1, draftPts.length - 1);
   const loPct = pctOf(draftPts[insIdx - 1][0]) + 1;
   const hiPct = pctOf(draftPts[insIdx][0]) - 1;
   if(loPct > hiPct) return;
   const snappedPct = Math.round(rawPct / stepPct) * stepPct;
   const clampedPct = uClamp(snappedPct, loPct, hiPct);
   draftPts.splice(insIdx, 0, [clampedPct / 100, snappedY]);
   bendEdited = true;
   activeIdx = insIdx;
   dragState = { idx: insIdx, pointerId: ev.pointerId, yMin: bounds.yMin, yMax: bounds.yMax, moved: true, downX: ev.clientX, downY: ev.clientY };
   try{ svgWrap.setPointerCapture(ev.pointerId); }catch{}
   syncBendUI();
  });

  svgWrap.addEventListener('pointermove', ev => {
   if(dragState && ev.pointerId === dragState.pointerId){
    ev.preventDefault();
    if(!dragState.moved){
     if(Math.hypot(ev.clientX - dragState.downX, ev.clientY - dragState.downY) < 2) return;
     dragState.moved = true;
     lastTap = { idx: -1, time: 0, x: 0, y: 0 };
    }
    applyDragAt(ev.clientX, ev.clientY, !!ev.shiftKey);
    return;
   }
   const ptEl = ev.target.closest('[data-bend-pt]');
   if(ptEl){
    const idx = Number(ptEl.dataset.bendPt);
    if(idx !== activeIdx){ activeIdx = idx; updateReadout(idx); }
   }
  });

  const endDrag = ev => {
   if(!dragState || ev.pointerId !== dragState.pointerId) return;
   const keepIdx = dragState.idx;
   const wasMoved = dragState.moved;
   dragState = null;
   try{ svgWrap.releasePointerCapture(ev.pointerId); }catch{}
   activeIdx = keepIdx;
   if(wasMoved){
    redrawSvgOnly();
   }else{
    lastTap = { idx: keepIdx, time: performance.now(), x: ev.clientX, y: ev.clientY };
    updateReadout(keepIdx);
   }
  };
  svgWrap.addEventListener('pointerup', endDrag);
  svgWrap.addEventListener('pointercancel', endDrag);

  const deleteInteriorHandle = ev => {
   const ptEl = ev.target.closest('[data-bend-pt]');
   if(!ptEl) return;
   const idx = Number(ptEl.dataset.bendPt);
   if(idx > 0 && idx < draftPts.length - 1 && draftPts.length > 2){
    ev.preventDefault();
    lastTap = { idx: -1, time: 0, x: 0, y: 0 };
    draftPts.splice(idx, 1);
    bendEdited = true;
    activeIdx = Math.min(idx, draftPts.length - 1);
    syncBendUI();
   }
  };
  svgWrap.addEventListener('dblclick', ev => {
   if(lastTap.idx === -1) return;
   deleteInteriorHandle(ev);
  });
  svgWrap.addEventListener('contextmenu', ev => {
   if(ev.target.closest('[data-bend-pt]')) deleteInteriorHandle(ev);
  });

  svgWrap.addEventListener('keydown', ev => {
   const ptEl = ev.target.closest('[data-bend-pt]');
   if(!ptEl) return;
   const idx = Number(ptEl.dataset.bendPt);
   if(idx < 0 || idx >= draftPts.length) return;
   const isEnd = idx === 0 || idx === draftPts.length - 1;
   if((ev.key === 'Delete' || ev.key === 'Backspace') && !isEnd && draftPts.length > 2){
    ev.preventDefault();
    draftPts.splice(idx, 1);
    bendEdited = true;
    activeIdx = Math.min(idx, draftPts.length - 1);
    syncBendUI(activeIdx);
    return;
   }
   const xStep = ev.shiftKey ? 0.01 : 0.05;
   const yStep = ev.shiftKey ? 5 : 25;
   let changed = false;
   if(ev.key === 'ArrowUp'){ draftPts[idx][1] = uClamp(draftPts[idx][1] + yStep, -1200, 1200); changed = true; }
   else if(ev.key === 'ArrowDown'){ draftPts[idx][1] = uClamp(draftPts[idx][1] - yStep, -1200, 1200); changed = true; }
   else if(ev.key === 'ArrowLeft' && !isEnd){
    draftPts[idx][0] = clampInteriorX(idx, draftPts[idx][0] - xStep);
    changed = true;
   }else if(ev.key === 'ArrowRight' && !isEnd){
    draftPts[idx][0] = clampInteriorX(idx, draftPts[idx][0] + xStep);
    changed = true;
   }
   if(changed){
    ev.preventDefault();
    bendEdited = true;
    activeIdx = idx;
    syncPointRowValues(idx);
    redrawSvgOnly(idx);
    const addBtn = document.getElementById('gtpBendAddPt');
    if(addBtn) addBtn.disabled = !findAddPointInterval();
   }
  });
 }

 modal.addEventListener('click', ev => {
  const pb = ev.target.closest('[data-bend-preset]');
  if(pb){
   const pr = BEND_PRESETS.find(x => x.id === pb.dataset.bendPreset);
   if(pr){ draftPts = pr.pts.map(pt => [...pt]); bendEdited = true; activeIdx = -1; lastTap = { idx: -1, time: 0, x: 0, y: 0 }; syncBendUI(); }
   return;
  }
  const del = ev.target.closest('[data-pt-del]');
  if(del && draftPts.length > 2){
   const delIdx = Number(del.dataset.ptDel);
   if(delIdx > 0 && delIdx < draftPts.length - 1){
    draftPts.splice(delIdx, 1);
    bendEdited = true;
    activeIdx = -1;
    syncBendUI();
   }
  }
 });
 ptsWrap?.addEventListener('input', ev => {
  const xIn = ev.target.closest('[data-pt-x]');
  if(xIn){
   const idx = Number(xIn.dataset.ptX);
   if(idx <= 0 || idx >= draftPts.length - 1){ syncPointRowValues(idx); return; }
   draftPts[idx][0] = clampInteriorX(idx, Number(xIn.value) / 100);
   bendEdited = true;
   activeIdx = idx;
   redrawSvgOnly();
   const addBtn = document.getElementById('gtpBendAddPt');
   if(addBtn) addBtn.disabled = !findAddPointInterval();
   return;
  }
  const sIn = ev.target.closest('[data-pt-st]');
  if(sIn){
   const idx = Number(sIn.dataset.ptSt);
   draftPts[idx][1] = uClamp(Math.round(Number(sIn.value) * 100), -1200, 1200);
   bendEdited = true;
   activeIdx = idx;
   redrawSvgOnly();
  }
 });
 ptsWrap?.addEventListener('change', ev => {
  const xIn = ev.target.closest('[data-pt-x]');
  if(xIn){
   const idx = Number(xIn.dataset.ptX);
   if(idx > 0 && idx < draftPts.length - 1){
    draftPts[idx][0] = clampInteriorX(idx, Number(xIn.value) / 100);
   }
   syncPointRowValues(idx);
   redrawSvgOnly();
   const addBtn = document.getElementById('gtpBendAddPt');
   if(addBtn) addBtn.disabled = !findAddPointInterval();
  }
 });
 document.getElementById('gtpBendAddPt')?.addEventListener('click', () => {
  const gap = findAddPointInterval();
  if(!gap) return;
  const { insIdx, loPct, hiPct } = gap;
  const prev = draftPts[insIdx - 1];
  const next = draftPts[insIdx];
  const midPct = uClamp(Math.round((pctOf(prev[0]) + pctOf(next[0])) / 2), loPct, hiPct);
  const midY = uClamp(Math.round((prev[1] + next[1]) / 2), -1200, 1200);
  draftPts.splice(insIdx, 0, [midPct / 100, midY]);
  bendEdited = true;
  activeIdx = insIdx;
  syncBendUI();
 });
 document.getElementById('gtpBendTry')?.addEventListener('click', () => {
  const clone = uClone(c);
  clone.fx ??= {}; clone.fx[targetS] ??= {};
  clone.fx[targetS].bend = normalizeBendDraft();
  host.audition(clone, false);
 });
 document.getElementById('gtpBendRemove')?.addEventListener('click', () => {
  document.getElementById('popup')?.close();
  host.change(() => { if(c.fx?.[targetS]) delete c.fx[targetS].bend; }, false);
  host.notify(en ? 'Bend removed' : '已移除推弦');
 });
 syncBendUI();
}

// ---- 6.6 Grace Note Editor Modal ----
function openGraceDialog(rawHost){
 ensureStyles();
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const b = p.bars[cur.i];
 const c = b?.cols?.[cur.x];
 if(!c || !colHasPitch(c)) return host.notify(isEn() ? 'Select a note first to edit grace note' : '请先选中一个音符再设置倚音');
 const targetS = c.f[cur.s] != null ? cur.s : c.f.findIndex(v => v != null);
 if(targetS < 0) return;
 const en = isEn();
 const mainFret = c.f[targetS];
 const strCapoG = getEffectiveCapoAt(p, cur.i, cur.x)[targetS] || 0;
 const absNoteHint = host.getView?.()?.absoluteFrets && strCapoG > 0
  ? (en ? ` · Relative to Capo ${strCapoG} (Board ${mainFret + strCapoG})` : ` · 相对 Capo ${strCapoG} 品（指板 ${mainFret + strCapoG} 品）`)
  : '';
 const origG = c.fx?.[targetS]?.grace || null;
 const curG = origG ? { ...origG } : { fret: Math.max(0, mainFret - 2), kind: 'hp', durTicks: 120 };
 const rawOrigDur = curG.durTicks != null && Number.isFinite(Number(curG.durTicks)) ? uClamp(Number(curG.durTicks), 30, 480) : 120;
 const curDur = Math.round(rawOrigDur);
 let graceEdited = !origG;
 const durChoices = [
  { val: 80, lbl: en ? 'Fast (80 ticks)' : '快速 (80 tick)' },
  { val: 120, lbl: en ? 'Standard (120 ticks)' : '标准 (120 tick)' },
  { val: 180, lbl: en ? 'Broad (180 ticks)' : '舒展 (180 tick)' },
 ];
 if(![80, 120, 180].includes(rawOrigDur)){
  durChoices.push({ val: rawOrigDur, lbl: en ? `Custom (${rawOrigDur} ticks)` : `原有时值 (${rawOrigDur} tick)` });
 }

 const html = `<div class="gtp-modal" id="gtpGraceModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? `Grace Fret (Target: String ${targetS + 1}, Rel Fret ${mainFret}${absNoteHint})` : `倚音品位（目标音：${targetS + 1} 弦 ${mainFret} 品${absNoteHint}）`}</span>
   <input type="number" id="gtpGraceFret" class="gtp-input" min="0" max="36" value="${uClamp(curG.fret ?? Math.max(0, mainFret - 2), 0, 36)}" style="width:90px"/>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Transition Style' : '衔接方式'}</span>
   <div class="gtp-row">
    <label class="gtp-row"><input type="radio" name="gtpGraceKind" value="hp"${(curG.kind || 'hp') === 'hp' ? ' checked' : ''}/> ${en ? 'Hammer / Pull' : '击勾弦 (H/P)'}</label>
    <label class="gtp-row"><input type="radio" name="gtpGraceKind" value="slide"${curG.kind === 'slide' ? ' checked' : ''}/> ${en ? 'Grace Slide' : '倚滑 (Slide)'}</label>
    <label class="gtp-row"><input type="radio" name="gtpGraceKind" value="pluck"${curG.kind === 'pluck' ? ' checked' : ''}/> ${en ? 'Pluck' : '轻拨重弹'}</label>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Beat Placement' : '占拍方式'}</span>
   <div class="gtp-row">
    <label class="gtp-row"><input type="radio" name="gtpGracePlace" value="beforeBeat"${curG.placement !== 'onBeat' ? ' checked' : ''}/> ${en ? 'Before Beat (slashed, main note on beat)' : '拍前短倚音（带斜线 · 主音准点落拍）'}</label>
    <label class="gtp-row"><input type="radio" name="gtpGracePlace" value="onBeat"${curG.placement === 'onBeat' ? ' checked' : ''}/> ${en ? 'On Beat (unslashed, takes beat onset)' : '占拍长倚音（无斜线 · 倚音先落拍）'}</label>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Grace Playback Preset' : '倚音演奏速度'}</span>
   <select id="gtpGraceDur" class="gtp-input" style="width:180px">
    ${durChoices.map(opt => `<option value="${opt.val}"${opt.val === rawOrigDur ? ' selected' : ''}>${uEsc(opt.lbl)}</option>`).join('')}
   </select>
  </div>
  <div class="gtp-row" style="justify-content:flex-end">
   <button type="button" class="gtp-pill" id="gtpGraceTry">${en ? 'Audition' : '试听倚音'}</button>
   <button type="button" class="gtp-pill" id="gtpGraceRemove">${en ? 'Remove Grace' : '移除倚音'}</button>
  </div>
 </div>`;

 const readDraft = () => {
  if(!graceEdited && origG) return { ...origG };
  const rawSelDur = Number(document.getElementById('gtpGraceDur')?.value ?? curDur);
  const placeVal = document.querySelector('input[name="gtpGracePlace"]:checked')?.value || 'beforeBeat';
  const out = {
   fret: uClamp(Math.round(Number(document.getElementById('gtpGraceFret')?.value ?? 0)), 0, 36),
   kind: document.querySelector('input[name="gtpGraceKind"]:checked')?.value || 'hp',
   durTicks: uClamp(Number.isFinite(rawSelDur) ? rawSelDur : curDur, 30, 480),
  };
  if(placeVal === 'onBeat') out.placement = 'onBeat';
  return out;
 };

 host.dialog(en ? 'Grace Note' : '倚音设置', html, en ? 'Apply Grace' : '应用倚音', () => {
  const g = readDraft();
  host.change(() => {
   const curNode = getNoteAt(p, cur.i, cur.x, targetS);
   if(curNode){
    const prevNode = getNearby(p, curNode, -1);
    if(prevNode && !prevNode.fx.exit && getLinkKind(prevNode, curNode)) doDropLink(prevNode, curNode);
   }
   c.fx ??= {}; c.fx[targetS] ??= {};
   delete c.fx[targetS].glideIn;
   if(c.fx[targetS].link === 'hammer' || c.fx[targetS].link === 'pull'){
    delete c.fx[targetS].link; delete c.fx[targetS].legato;
   }
   c.fx[targetS].grace = g;
  }, false);
  host.audition(c, false);
  host.notify(en ? `Grace note fret ${g.fret} applied` : `已添加 ${g.fret} 品倚音`);
 });

 document.getElementById('gtpGraceModal')?.addEventListener('input', () => { graceEdited = true; });
 document.getElementById('gtpGraceModal')?.addEventListener('change', () => { graceEdited = true; });

 document.getElementById('gtpGraceTry')?.addEventListener('click', () => {
  const clone = uClone(c);
  clone.fx ??= {}; clone.fx[targetS] ??= {};
  clone.fx[targetS].grace = readDraft();
  host.audition(clone, false);
 });
 document.getElementById('gtpGraceRemove')?.addEventListener('click', () => {
  document.getElementById('popup')?.close();
  host.change(() => { if(c.fx?.[targetS]) delete c.fx[targetS].grace; }, false);
  host.notify(en ? 'Grace note removed' : '已移除倚音');
 });
}

// ---- 6.7 AM Acoustic Modifiers Modal ----
function openAmModDialog(rawHost){
 ensureStyles();
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const b = p.bars[cur.i];
 const c = b?.cols?.[cur.x];
 if(!c || !colHasPitch(c)) return host.notify(isEn() ? 'Write notes first for AM modifiers' : '请先在当前列写入音符再设置 AM 修饰');
 const en = isEn();
 let draftMode = c.am ? (c.mode === 'down' ? 'down' : c.mode === 'up' ? 'up' : 'pick') : 'down';

 const html = `<div class="gtp-modal" id="gtpAmModModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'AM Stroke Direction' : 'AM 击弦方向'}</span>
   <div class="gtp-pills" id="gtpAmDirPills">
    <button type="button" class="gtp-pill${draftMode === 'pick' ? ' on' : ''}" data-am-dir="pick">${en ? 'AM (Strike)' : 'AM 同击'}</button>
    <button type="button" class="gtp-pill${draftMode === 'down' ? ' on' : ''}" data-am-dir="down">AM↓</button>
    <button type="button" class="gtp-pill${draftMode === 'up' ? ' on' : ''}" data-am-dir="up">AM↑</button>
   </div>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Acoustic Modifiers' : '声学触弦修饰'}</span>
   <label class="gtp-row"><input type="checkbox" id="gtpAmGlance"${c.glance ? ' checked' : ''}/> ${en ? 'Glance (lighter nail touch, shorter treble)' : '轻触 (Glance) · 指甲掠过，高音收短'}</label>
   <label class="gtp-row"><input type="checkbox" id="gtpAmBridge"${c.nearBridge ? ' checked' : ''}/> ${en ? 'Near Bridge (crisper metallic contact)' : '靠近琴桥 (Near Bridge) · 更清脆偏亮'}</label>
   <label class="gtp-row"><input type="checkbox" id="gtpAmMuteHigh"${c.muteHigh ? ' checked' : ''}/> ${en ? 'Mute High Strings (choke strings 1–3, keep bass)' : '闷住高音 (Mute High) · 收短 1–3 弦突出低音'}</label>
  </div>
  <div class="gtp-row" style="justify-content:flex-end">
   <button type="button" class="gtp-pill" id="gtpAmTry">${en ? 'Audition AM' : '试听 AM'}</button>
   <button type="button" class="gtp-pill" id="gtpAmRemove">${en ? 'Remove AM' : '取消 AM'}</button>
  </div>
 </div>`;

 const readDraft = () => ({
  mode: draftMode,
  glance: !!document.getElementById('gtpAmGlance')?.checked,
  nearBridge: !!document.getElementById('gtpAmBridge')?.checked,
  muteHigh: !!document.getElementById('gtpAmMuteHigh')?.checked,
 });

 host.dialog(en ? 'AM Nail Attack Modifiers' : 'AM 声学修饰设置', html, en ? 'Apply AM' : '应用 AM', () => {
  const d = readDraft();
  host.change(() => {
   if(c.mode === 'mute'){
    c.fx ??= {};
    for(let j = 0; j < 6; j++){
     if(c.f[j] != null && !c.fx[j]?.dead){ c.fx[j] ??= {}; c.fx[j].mute = true; }
    }
   }
   c.am = true;
   c.mode = d.mode;
   c.slap = false; c.thumb = false; delete c.tambora; delete c.boardSlap; delete c.returnStyle; delete c.arpeggio; delete c.spread; delete c.brushTicks;
   doClearRoll(b, cur.x, c);
   if(d.glance) c.glance = true; else delete c.glance;
   if(d.nearBridge) c.nearBridge = true; else delete c.nearBridge;
   if(d.muteHigh) c.muteHigh = true; else delete c.muteHigh;
  }, false);
  host.audition(c, true);
  host.notify(en ? 'AM modifiers applied' : '已更新 AM 声学修饰');
 });

 document.getElementById('gtpAmDirPills')?.addEventListener('click', ev => {
  const btn = ev.target.closest('[data-am-dir]');
  if(!btn) return;
  draftMode = btn.dataset.amDir;
  document.querySelectorAll('#gtpAmDirPills [data-am-dir]').forEach(el => el.classList.toggle('on', el === btn));
 });
 document.getElementById('gtpAmTry')?.addEventListener('click', () => {
  const d = readDraft();
  const clone = uClone(c);
  if(clone.mode === 'mute'){
   clone.fx ??= {};
   for(let j = 0; j < 6; j++){
    if(clone.f[j] != null && !clone.fx[j]?.dead){ clone.fx[j] ??= {}; clone.fx[j].mute = true; }
   }
  }
  clone.am = true; clone.mode = d.mode;
  clone.slap = false; clone.thumb = false;
  delete clone.boardSlap; delete clone.returnStyle; delete clone.arpeggio; delete clone.spread; delete clone.brushTicks; delete clone.roll;
  if(d.glance) clone.glance = true; else delete clone.glance;
  if(d.nearBridge) clone.nearBridge = true; else delete clone.nearBridge;
  if(d.muteHigh) clone.muteHigh = true; else delete clone.muteHigh;
  host.audition(clone, true);
 });
 document.getElementById('gtpAmRemove')?.addEventListener('click', () => {
  document.getElementById('popup')?.close();
  host.change(() => {
   c.am = false; c.mode = 'pick';
   delete c.glance; delete c.nearBridge; delete c.muteHigh;
  }, false);
  host.notify(en ? 'AM removed' : '已取消 AM');
 });
}

// ---- 6.8 Beat Text Annotation Dialog (b.annotations[x]) ----
function openBeatTextDialog(rawHost){
 ensureStyles();
 const host = normalizeHost(rawHost);
 const p = host.getProject(), cur = host.getPos();
 if(!p || !cur) return;
 const b = p.bars?.[cur.i];
 if(!b) return;
 const en = isEn();
 const x = cur.x;
 const curRaw = String(b.annotations?.[x] || '').replace(/(?:^|\s*·?\s*)小轮扫[2345](?=\s|$|·)/g, '').trim();
 const beatUnit = 3840 / (b.d || 4);
 const beatNum = Math.round(((x / beatUnit) + 1) * 100) / 100;
 const presets = en
  ? ['dolce', 'cresc.', 'dim.', 'rit.', 'a tempo', 'rubato', 'let ring', 'sul tasto']
  : ['柔和 dolce', '渐强 cresc.', '渐弱 dim.', '渐慢 rit.', '原速 a tempo', '自由 rubato', '保持延音', '轻柔指腹'];

 const html = `<div class="gtp-modal" id="gtpBeatTextModal">
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? `Text Annotation · Bar ${cur.i + 1}, Beat ${beatNum}` : `拍点文字标注 · 第 ${cur.i + 1} 小节 第 ${beatNum} 拍`}</span>
   <input type="text" id="gtpBeatTextInput" class="gtp-input" maxlength="200" value="${uEsc(curRaw)}" placeholder="${en ? 'Expression, fingering note, lyric cue…' : '输入表情术语、奏法提示或歌词提示…'}"/>
  </div>
  <div class="gtp-modal-sec">
   <span class="gtp-modal-label">${en ? 'Quick Expression Presets' : '常用演奏表情提示'}</span>
   <div class="gtp-pills">${presets.map(lbl => `<button type="button" class="gtp-pill${curRaw === lbl ? ' on' : ''}" data-bt-preset="${uEsc(lbl)}">${uEsc(lbl)}</button>`).join('')}</div>
  </div>
  <div class="gtp-row" style="justify-content:flex-end">
   <button type="button" class="gtp-pill" id="gtpBeatTextClear">${en ? 'Clear Annotation' : '清除标注'}</button>
  </div>
 </div>`;

 host.dialog(en ? 'Beat Text Annotation' : '拍点文字标注', html, en ? 'Save Text' : '保存标注', () => {
  const val = (document.getElementById('gtpBeatTextInput')?.value || '').trim().slice(0, 200);
  host.change(() => {
   if(val){
    b.annotations ??= {};
    b.annotations[x] = val;
   }else if(b.annotations){
    delete b.annotations[x];
    if(!Object.keys(b.annotations).length) delete b.annotations;
   }
  }, false);
  host.notify(val ? (en ? `Annotation saved: "${val}"` : `已保存拍点标注：「${val}」`) : (en ? 'Beat annotation cleared' : '已清除当前拍标注'));
 });

 const modal = document.getElementById('gtpBeatTextModal');
 const inp = document.getElementById('gtpBeatTextInput');
 modal?.addEventListener('click', ev => {
  const pb = ev.target.closest('[data-bt-preset]');
  if(pb && inp){
   inp.value = pb.dataset.btPreset;
   modal.querySelectorAll('[data-bt-preset]').forEach(el => el.classList.toggle('on', el === pb));
   inp.focus();
  }
 });
 document.getElementById('gtpBeatTextClear')?.addEventListener('click', () => {
  document.getElementById('popup')?.close();
  host.change(() => {
   if(b.annotations){
    delete b.annotations[x];
    if(!Object.keys(b.annotations).length) delete b.annotations;
   }
  }, false);
  host.notify(en ? 'Beat annotation cleared' : '已清除当前拍标注');
 });
 setTimeout(() => inp?.focus(), 0);
}

// ============================================================================
// Public API (`window.GTPEditor`)
// ============================================================================
const GTPEditor = {
 get autoShift(){ return autoShift; },
 DURATIONS,
 DYNAMICS,
 PALETTE_GROUPS,

 setHost(host){ _defaultHost = host; },
 mountPalette,
 syncPalette,
 setPaletteCollapsed,
 setPaletteLabeled,
 isPaletteLabeled,
 mountTouchPad,
 setTouchPadOpen,
 isTouchPadOpen,
 syncTouchPad,
 setTouchRangeMode,
 isTouchRangeMode,
 applyTouchPadVisibility,
 toggleDeadAtCursor,
 setGroupFolded,
 toggleGroupFolded,
 getFoldedGroups,

 normSelection,
 getSelection(host){ return normalizeHost(host).getSelection(); },
 setSelection(host, sel){ normalizeHost(host).setSelection(sel); },
 extendSelection,

 copySelection,
 pasteSelection,
 getClipboard(){ return _clipboard; },
 clearClipboard(){ _clipboard = null; },

 transposeSelection,
 shiftString,

 setDuration,
 getPendingGridSpec,
 stepDuration,
 toggleDot,
 toggleTriplet,
 setDynamic,
 reconcileRemovedTie,
 resolveSlotForTechnique,
 clearOrphanWrittenBeat,
 removeAutoDeadStrings,
 applyTechnique(host, id, opts){ return normalizeHost(host).applyTechnique(id, opts); },

 handleKeydown,
 resetDigitBuffer,

 openTimeSigDialog,
 openTuningDialog,
 openBarCapoDialog,
 openPegDetuneDialog,
 openSectionDialog,
 openChordDialog,
 openBendDialog,
 openGraceDialog,
 openAmModDialog,
 openBeatTextDialog,
 openVariantMenu,
 closeVariantMenu,
 VARIANT_SPECS,
 renderChordSVG,
};

if(typeof document !== 'undefined'){
 document.addEventListener('genmu:langchange', () => {
  if(_paletteEl && _defaultHost) syncPalette(_defaultHost);
  else if(_touchPadEl && _defaultHost) syncTouchPad(_defaultHost);
 });
}

global.GTPEditor = GTPEditor;
if(typeof module !== 'undefined' && module.exports) module.exports = GTPEditor;
})(typeof window !== 'undefined' ? window : globalThis);
