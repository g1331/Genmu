/* Genmu GTP Editor — Palette Spec, Bravura Glyphs, Pure Helpers & Host Adapter */
;(function(global){
'use strict';

const G = (global.__genmuEditor = global.__genmuEditor || {});
const S = (G.state = G.state || {
 _defaultHost: null,
 _selection: null,
 _clipboard: null,
 _paletteEl: null,
 _paletteCollapsed: false,
 _paletteButtons: new Map(),
 _digits: '',
 _digitAt: 0,
 _digitCell: '',
 _lastStep: 480,
 _variantMenuEl: null,
 _variantMenuAC: null,
 _variantMenuStateKey: '',
 _variantMenuAnchor: null,
 _lpConsumedBtn: null,
 _pendingGridSpec: { len: 0, dots: 0, tuplet: 0 },
 autoShift: true,
 _paletteLabeled: true,
 _lastPaletteLang: null,
 _foldedGroups: null,
 _touchPadEl: null,
 _touchPadOpen: false,
 _touchRangeLatch: false,
 _touchRepeatDelay: null,
 _touchRepeatInterval: null,
 _touchRepeatPointerId: null,
});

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


// ---- Host Adapter ----
function normalizeHost(raw){
 const h = raw || S._defaultHost || {};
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
   return el ? (+el.value || S._lastStep) : S._lastStep;
  },
  setStep(val){
   const v = uClamp(Math.round(val || 480), 60, 3840);
   S._lastStep = v;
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
   return S._selection;
  },
  setSelection(sel){
   S._selection = sel ? uClone(sel) : null;
   if(h.setSelection){ h.setSelection(S._selection); }
   else if(typeof ScoreCanvas !== 'undefined' && ScoreCanvas?.updateCursor){
    ScoreCanvas.updateCursor(adapter.getPos(), G.normSelection(S._selection));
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
    G.syncPalette(adapter);
    return;
   }
   if(typeof change === 'function'){
    change(fn, editBeat);
    G.syncPalette(adapter);
    return;
   }
   fn();
   adapter.redraw();
   G.syncPalette(adapter);
  },
  put(fret){
   if(h.put){ h.put(fret); G.syncPalette(adapter); return; }
   if(typeof put === 'function'){ put(fret); G.syncPalette(adapter); return; }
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
   if(h.selectCell){ h.selectCell(i, x, s); G.syncPalette(adapter); return; }
   if(typeof selectCell === 'function'){ selectCell(i, x, s); G.syncPalette(adapter); return; }
   const cur = adapter.getPos();
   cur.i = i; cur.x = x; cur.s = s;
   adapter.redraw();
   G.syncPalette(adapter);
  },
  move(dx, ds){
   if(h.move){ h.move(dx, ds); G.syncPalette(adapter); return; }
   if(typeof move === 'function'){ move(dx, ds); G.syncPalette(adapter); return; }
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
   const sel = G.normSelection(adapter.getSelection());
   if(sel && typeof setRegion === 'function' && typeof playRegion === 'function'){
    setRegion({ lo: sel.fromBar, hi: sel.toBar + 1 });
    playRegion();
    return;
   }
   if(typeof playRegion === 'function') playRegion();
  },
  undo(){
   if(h.undo){ h.undo(); G.syncPalette(adapter); return; }
   byId('undo')?.click();
   G.syncPalette(adapter);
  },
  redo(){
   if(h.redo){ h.redo(); G.syncPalette(adapter); return; }
   byId('redo')?.click();
   G.syncPalette(adapter);
  },
  addBar(){
   if(h.addBar){ h.addBar(); G.syncPalette(adapter); return; }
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
   if(typeof add === 'function'){ add(false); G.syncPalette(adapter); return; }
   adapter.change(() => {
    const b = p.bars[cur.i];
    spliceMasterBarsLocal(p, cur.i + 1, 0, [makeBar(b?.n || 4, b?.d || 4)]);
    cur.i++; cur.x = 0;
    syncProjectTracks(p);
   }, false);
  },
  copyBar(){
   if(h.copyBar){ h.copyBar(); G.syncPalette(adapter); return; }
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
   if(typeof add === 'function'){ add(true); G.syncPalette(adapter); return; }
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
   if(h.deleteBar){ h.deleteBar(); G.syncPalette(adapter); return; }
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
   if(h.toggleRest){ h.toggleRest(); G.syncPalette(adapter); return; }
   if(typeof toggleRest === 'function'){ toggleRest(); G.syncPalette(adapter); return; }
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
   if(h.spliceColumn){ h.spliceColumn(remove); G.syncPalette(adapter); return; }
   if(typeof spliceColumn === 'function'){ spliceColumn(remove); G.syncPalette(adapter); return; }
   adapter.notify(remove ? '无法删除当前列' : '无法插入列');
  },
  applyTechnique(id, opts){
   if(h.applyTechnique){
    const res = h.applyTechnique(id, opts);
    if(res !== false){ G.syncPalette(adapter); return res; }
   }
   return G.applyTechniqueInternal(adapter, id, opts);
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


const AUTO_SHIFT_KEY = 'genmu_auto_shift';
try{ S.autoShift = localStorage.getItem(AUTO_SHIFT_KEY) !== 'off'; }catch{}
const PAL_LABEL_KEY = 'genmu_pal_labels_v1';
try{ S._paletteLabeled = localStorage.getItem(PAL_LABEL_KEY) !== 'icons'; }catch{}
const PAL_FOLDED_KEY = 'genmu_pal_folded_v1';
const DEFAULT_FOLDED_GROUPS = ['bar'];
const PALETTE_GROUP_IDS = new Set(PALETTE_GROUPS.map(g => g.id));
const TOUCH_PAD_KEY = 'genmu_touchpad_v1';

Object.assign(G, {
 NOTE_NAMES, STD_TUNING, FALLBACK_TUNINGS, FALLBACK_CAPO_PRESETS, FALLBACK_TRACK_COLORS,
 FALLBACK_SHAPES, DURATIONS, DOTTED_LENS, DOUBLE_DOTTED_LENS, TRIPLET_MAP, TRIPLET_REV,
 QUINT_MAP, QUINT_REV, SEXT_MAP, DYNAMICS, NH_OFFSETS, PRIMARY_NH_FRETS, AH_NODE_CYCLE,
 TH_NODE_CYCLE, AH_NODE_SEMITONES, DIGIT_TIMEOUT_MS,
 uClamp, uClone, uPitch, uNoteOct, uEsc, isEn,
 getCapoPresetsList, normCapos, checkUniformCapo, checkCaposEqual, getBaseCapos,
 getEffectiveCapoAt, getEffectiveTuningAt, getCapoSpec, _formatStrRanges, fmtCapoLabel,
 getShapesMap, shapeToFrets, getTuningPresets, getTrackColors,
 makeColumn, makeBar, colHasPitch, colIsDeadStroke, colIsBoardStroke, colIsOctaveHarmonic,
 getBeatAt, inferDenDots, setWrittenBeat, hasTieBetween, tieChainEndAbs, reconcileRemovedTie,
 resolveSlotForTechnique, clearOrphanWrittenBeat, removeAutoDeadStrings, barStartTick,
 findPrevSoundingBeat, getActiveTrack, syncProjectTracks, clearBarContentLocal,
 replaceBarContentLocal, unlinkWholeBar, growMasterBarEnd, spliceMasterBarsLocal,
 getBarColumns, getNoteAt, getNearby, getLinkKind, doDropLink, doUnlinkAt, doClearRoll,
 doRemoveBeatContents, clipBeat, trimBarToLen, nearestDynamic,
 normalizeHost, stepColPos,
 BRAVURA_GLYPHS, bravuraSvg, customPalSvg, DYN_GLYPH_MAP, DIRECT_BRAVURA_MAP,
 renderPaletteIcon, PALETTE_GROUPS, VARIANT_SPECS,
 AUTO_SHIFT_KEY, PAL_LABEL_KEY, PAL_FOLDED_KEY, DEFAULT_FOLDED_GROUPS, PALETTE_GROUP_IDS, TOUCH_PAD_KEY,
});
})(typeof window !== 'undefined' ? window : globalThis);
