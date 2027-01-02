;(function(global){
'use strict';

// ============================================================================
// Genmu 2.28 — Practice Kit, Storage, Drag-Drop & MIDI Exporter (`window.PracticeKit`)
// Exclusive file: apps/web/practice.js
//
// Deliverables:
//   1. `PracticeKit.metronome`    — Sample-accurate Web Audio rosewood click
//                                   metronome + cancellable 1-bar count-in.
//   2. `PracticeKit.speedTrainer` — Percentage speed presets (25%..125%) &
//                                   automatic loop Speed Trainer with HUD badge.
//   3. `PracticeKit.recent`       — Transparent Desktop local library + uncapped
//                                   IndexedDB (`genmu_recent_v1`) library (soft cap 500, zero silent deletion).
//   4. `PracticeKit.bindDropZone` — Full-window translucent drag-and-drop loader.
//   5. `PracticeKit.exportMidi`   — Pure-JS SMF Format 1 (480 PPQ) multi-track
//                                   MIDI exporter returning `Blob('audio/midi')`.
// ============================================================================

const STD_TUNING = global.STD_TUNING || [64, 59, 55, 50, 45, 40];

const uClamp = global.uClamp || ((n, lo, hi) => Math.max(lo, Math.min(hi, n)));
const uClone = global.uClone || (x => JSON.parse(JSON.stringify(x)));

function buildTiming(p){
 if(typeof timing === 'function') return timing(p);
 let time = 0, tick = 0;
 const bpm = p.bpm || p.base || 86;
 const base = p.base || bpm;
 let rate = 60 / (bpm * 960);
 const pieces = [], bars = [];
 for(const b of p.bars || []){
  bars.push({ time, tick });
  let last = 0;
  pieces.push({ time, tick, rate });
  for(const [x, v] of b.tempo || []){
   time += (x - last) * rate;
   last = x;
   rate = 60 * base / (v * bpm * 960);
   pieces.push({ time, tick: tick + x, rate });
  }
  time += (b.len - last) * rate;
  tick += b.len;
 }
 function at(t){
  let l = 0, h = pieces.length;
  while(l + 1 < h){
   const j = (l + h) >> 1;
   if(pieces[j].tick <= t) l = j; else h = j;
  }
  const o = pieces[l] || { time: 0, tick: 0, rate };
  return o.time + (t - o.tick) * o.rate;
 }
 return { time, bars, at };
}

// ============================================================================
// Scoped Styles (Drop Overlay & Speed Trainer Badge)
// ============================================================================
let _pkStyleInjected = false;
function ensureStyles(){
 if(_pkStyleInjected || typeof document === 'undefined') return;
 if(document.getElementById('practice-kit-style')){ _pkStyleInjected = true; return; }
 _pkStyleInjected = true;
 const st = document.createElement('style');
 st.id = 'practice-kit-style';
 st.textContent = `
:where(#genmuDropOverlay){position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(10,12,15,.56);opacity:0;pointer-events:none;transition:opacity .12s ease}
:where(#genmuDropOverlay.visible){opacity:1;pointer-events:auto}
:where(#genmuDropOverlay .dropCard){display:flex;flex-direction:column;align-items:center;gap:8px;padding:24px 32px;border-radius:8px;border:1.5px dashed var(--ui-accent,var(--gold,#ffbe6d));background:var(--ui-panel,#1c2024);color:var(--ui-text,#eef1f4);box-shadow:0 16px 40px rgba(0,0,0,.44);text-align:center;max-width:min(480px,90vw)}
:where(#genmuDropOverlay .dropIcon){font-size:28px;line-height:1;color:var(--ui-accent,var(--gold,#ffbe6d))}
:where(#genmuDropOverlay .dropTitle){font-size:15.5px;font-weight:600;letter-spacing:.2px}
:where(#genmuDropOverlay .dropSub){font-size:12px;color:var(--ui-text-secondary,#98a3ad);font-family:var(--mono,Consolas,monospace)}
[data-ui-theme="light"] :where(#genmuDropOverlay){background:rgba(15,23,42,.38)}
[data-ui-theme="light"] :where(#genmuDropOverlay .dropCard){background:#ffffff;color:#1b2026;border-color:#c97416}
[data-ui-theme="light"] :where(#genmuDropOverlay .dropSub){color:#5c6672}
:where(.pk-speed-badge){display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 7px;border-radius:4px;font:600 11px var(--mono,Consolas,monospace);background:rgba(245,166,66,.14);border:1px solid rgba(245,166,66,.46);color:var(--ui-accent,var(--gold,#ffbe6d));white-space:nowrap}
:where(.pk-speed-badge:empty){display:none}
[data-ui-theme="light"] :where(.pk-speed-badge){background:rgba(201,116,22,.11);border-color:rgba(201,116,22,.42);color:#9a5208}
`;
 document.head.append(st);
}

// ============================================================================
// 1. Sample-Accurate Web Audio Acoustic Rosewood Metronome & 1-Bar Count-In
// ============================================================================
const _noiseBufCache = new WeakMap();
function getWoodNoiseBuffer(ctx){
 if(_noiseBufCache.has(ctx)) return _noiseBufCache.get(ctx);
 const sr = ctx.sampleRate || 48000;
 const len = Math.max(64, Math.ceil(sr * 0.012));
 const buf = ctx.createBuffer(1, len, sr);
 const ch = buf.getChannelData(0);
 // Deterministic seeded LCG for crisp repeatable wood-stick attack impulse
 let seed = 0x51a7c3d1;
 for(let i = 0; i < len; i++){
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  const env = Math.exp(-i / (sr * 0.0024));
  ch[i] = ((seed / 4294967296) * 2 - 1) * env;
 }
 _noiseBufCache.set(ctx, buf);
 return buf;
}

const _metroState = {
 enabled: false,
 countIn: false,
 volume: 68, // 0..100
 accentFirst: true,
};

let _activeCountInCancel = null;

function triggerClick(ctx, dest, when, accented = false, vol = _metroState.volume){
 if(!ctx) return null;
 const v = uClamp(Number.isFinite(vol) ? vol : _metroState.volume, 0, 100);
 if(v <= 0) return null;

 const out = dest || ctx.destination;
 const t = Math.max(ctx.currentTime || 0, when);
 const amp = (v / 100) * (accented ? 0.62 : 0.44);
 const f0 = accented ? 1380 : 920;
 const f1 = accented ? 2790 : 1875;

 const master = ctx.createGain();
 master.gain.setValueAtTime(1, t);
 master.connect(out);

 // Primary rosewood body resonance (18 ms crisp decay)
 const osc1 = ctx.createOscillator();
 const g1 = ctx.createGain();
 osc1.type = 'sine';
 osc1.frequency.setValueAtTime(f0 * 1.035, t);
 osc1.frequency.exponentialRampToValueAtTime(f0, t + 0.004);
 g1.gain.setValueAtTime(0.0001, t);
 g1.gain.linearRampToValueAtTime(amp, t + 0.0011);
 g1.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp * 0.065), t + 0.018);
 g1.gain.exponentialRampToValueAtTime(0.0001, t + 0.038);
 osc1.connect(g1);
 g1.connect(master);
 osc1.start(t);
 osc1.stop(t + 0.044);

 // Upper wood harmonic for acoustic clave clarity
 const osc2 = ctx.createOscillator();
 const g2 = ctx.createGain();
 osc2.type = 'triangle';
 osc2.frequency.setValueAtTime(f1, t);
 g2.gain.setValueAtTime(0.0001, t);
 g2.gain.linearRampToValueAtTime(amp * 0.28, t + 0.0009);
 g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.014);
 osc2.connect(g2);
 g2.connect(master);
 osc2.start(t);
 osc2.stop(t + 0.020);

 // Short filtered wood-tap impulse
 let noise = null;
 if(typeof ctx.createBuffer === 'function' && typeof ctx.createBufferSource === 'function'){
  noise = ctx.createBufferSource();
  noise.buffer = getWoodNoiseBuffer(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(accented ? 2450 : 1680, t);
  bp.Q.setValueAtTime(2.6, t);
  const gn = ctx.createGain();
  gn.gain.setValueAtTime(amp * 0.42, t);
  gn.gain.exponentialRampToValueAtTime(0.0001, t + 0.011);
  noise.connect(bp);
  bp.connect(gn);
  gn.connect(master);
  noise.start(t);
  noise.stop(t + 0.013);
 }

 return {
  stop(){
   try{ master.gain.setValueAtTime(0, ctx.currentTime || 0); }catch{}
   try{ osc1.stop(); }catch{}
   try{ osc2.stop(); }catch{}
   try{ noise?.stop(); }catch{}
   try{ master.disconnect(); }catch{}
  },
 };
}

function scheduleWindow(ctx, dest, p, tm, zero, fromTime, toTime, scheduledSet){
 if(!ctx || !p || !Array.isArray(p.bars) || !p.bars.length) return 0;
 if(!(toTime > fromTime)) return 0;
 const clock = tm || buildTiming(p);
 let scheduled = 0;

 for(let i = 0; i < p.bars.length; i++){
  const barStart = clock.bars[i].time;
  const barEnd = clock.bars[i + 1]?.time ?? clock.time;
  if(barEnd < fromTime - 1e-6) continue;
  if(barStart >= toTime - 1e-6) break;

  const b = p.bars[i];
  const beatUnit = 3840 / (b.d || 4);
  const beatsInBar = Math.max(1, Math.round(b.n || 4));
  for(let k = 0; k < beatsInBar; k++){
   const tick = clock.bars[i].tick + k * beatUnit;
   const bt = clock.at(tick);
   if(bt < fromTime - 1e-6 || bt >= toTime - 1e-6) continue;
   const key = `${i}:${k}`;
   if(scheduledSet){
    if(scheduledSet.has(key)) continue;
    scheduledSet.add(key);
   }
   const when = zero + bt;
   if(when >= (ctx.currentTime || 0) - 0.02){
    triggerClick(ctx, dest, when, k === 0 && _metroState.accentFirst, _metroState.volume);
    scheduled++;
   }
  }
 }
 return scheduled;
}

function isTokenCancelled(token){
 if(!token) return false;
 if(typeof token === 'function') return !!token();
 if(typeof token === 'object') return !!(token.cancelled || token.aborted);
 return false;
}

function cancelCountIn(){
 if(_activeCountInCancel){
  const fn = _activeCountInCancel;
  _activeCountInCancel = null;
  fn();
 }
}

function playCountIn(ctx, dest, p, barIdx = 0, cancelToken = null, onBeat = null){
 cancelCountIn();
 if(!ctx || !p || !Array.isArray(p.bars) || !p.bars.length){
  return Promise.resolve(true);
 }
 if(isTokenCancelled(cancelToken)) return Promise.resolve(false);

 const idx = uClamp(Math.floor(barIdx || 0), 0, p.bars.length - 1);
 const b = p.bars[idx];
 const beatsInBar = Math.max(1, Math.round(b.n || 4));
 const beatUnit = 3840 / (b.d || 4);
 const clock = buildTiming(p);
 const barTick = clock.bars[idx].tick;
 const barStart = clock.at(barTick);
 const nextBeatTime = clock.at(barTick + beatUnit);
 const beatSec = Math.max(0.1, nextBeatTime - barStart);

 const lead = 0.035;
 const startAt = (ctx.currentTime || 0) + lead;
 const handles = [];
 const timers = [];
 let done = false;

 return new Promise(resolve => {
  function finish(ok){
   if(done) return;
   done = true;
   if(_activeCountInCancel === abortNow) _activeCountInCancel = null;
   for(const tid of timers) clearTimeout(tid);
   if(!ok){
    for(const h of handles) h?.stop();
   }
   resolve(ok);
  }
  function abortNow(){ finish(false); }
  _activeCountInCancel = abortNow;

  if(cancelToken && typeof cancelToken.addEventListener === 'function'){
   cancelToken.addEventListener('abort', abortNow, { once: true });
  }

  for(let k = 0; k < beatsInBar; k++){
   const clickAt = startAt + k * beatSec;
   handles.push(triggerClick(ctx, dest, clickAt, k === 0 && _metroState.accentFirst, _metroState.volume));
   if(typeof onBeat === 'function'){
    const ms = Math.max(0, Math.round((clickAt - (ctx.currentTime || 0)) * 1000));
    timers.push(setTimeout(() => {
     if(done || isTokenCancelled(cancelToken)){ abortNow(); return; }
     onBeat(k + 1, beatsInBar);
    }, ms));
   }
  }

  // Poll cancelToken lightly if plain object/function token was supplied
  if(cancelToken && typeof cancelToken.addEventListener !== 'function'){
   const poll = setInterval(() => {
    if(done){ clearInterval(poll); return; }
    if(isTokenCancelled(cancelToken)){ clearInterval(poll); abortNow(); }
   }, 35);
   timers.push(poll);
  }

  // Resolve right on beat 1 of the actual bar
  const endAt = startAt + beatsInBar * beatSec;
  const totalMs = Math.max(0, Math.round((endAt - (ctx.currentTime || 0)) * 1000));
  timers.push(setTimeout(() => {
   if(isTokenCancelled(cancelToken)) finish(false);
   else finish(true);
  }, totalMs));
 });
}

const metronome = {
 get enabled(){ return _metroState.enabled; },
 set enabled(v){ _metroState.enabled = !!v; },
 get countIn(){ return _metroState.countIn; },
 set countIn(v){ _metroState.countIn = !!v; },
 get volume(){ return _metroState.volume; },
 set volume(v){ _metroState.volume = uClamp(Math.round(Number(v) || 0), 0, 100); },
 get accentFirst(){ return _metroState.accentFirst; },
 set accentFirst(v){ _metroState.accentFirst = !!v; },

 setEnabled(v){ _metroState.enabled = !!v; return _metroState.enabled; },
 setCountIn(v){ _metroState.countIn = !!v; return _metroState.countIn; },
 setVolume(v){ _metroState.volume = uClamp(Math.round(Number(v) || 0), 0, 100); return _metroState.volume; },
 getState(){ return { ..._metroState }; },

 triggerClick,
 scheduleWindow,
 scheduleIfEnabled(ctx, dest, p, tm, zero, fromTime, toTime, scheduledSet){
  if(!_metroState.enabled) return 0;
  return scheduleWindow(ctx, dest, p, tm, zero, fromTime, toTime, scheduledSet);
 },
 playCountIn,
 cancelCountIn,
};

// ============================================================================
// 2. Percentage Speed Presets & Loop Speed Trainer (`PracticeKit.speedTrainer`)
// ============================================================================
const SPEED_PRESETS = [25, 50, 60, 75, 85, 90, 100, 110, 125];

const _stState = {
 enabled: false,
 startPct: 70,
 endPct: 100,
 stepPct: 5,
 currentPct: 70,
 loopsDone: 0,
};

let _badgeEl = null;

function bpmForPct(projectOrBase, pct){
 const base = typeof projectOrBase === 'number'
  ? projectOrBase
  : (projectOrBase?.base || projectOrBase?.bpm || 86);
 return uClamp(Math.round(base * (Number(pct) || 100) / 100), 20, 400);
}

function pctForBpm(projectOrBase, bpm){
 const base = typeof projectOrBase === 'number'
  ? projectOrBase
  : (projectOrBase?.base || projectOrBase?.bpm || 86);
 return Math.round(((Number(bpm) || base) / base) * 100);
}

function pkIsEn(){
 return typeof GenmuI18n !== 'undefined' && GenmuI18n?.getLang?.() === 'en';
}

function formatBadge(){
 if(!_stState.enabled) return '';
 return pkIsEn()
  ? `Speed ${_stState.currentPct}% → ${_stState.endPct}%`
  : `渐加速 ${_stState.currentPct}% → ${_stState.endPct}%`;
}

function updateBadge(el){
 const node = el || _badgeEl || (typeof document !== 'undefined' ? document.getElementById('speedTrainerBadge') : null);
 if(!node) return;
 ensureStyles();
 node.classList.add('pk-speed-badge');
 const txt = formatBadge();
 node.textContent = txt;
 node.hidden = !txt;
 if(txt){
  node.title = pkIsEn()
   ? `Loop Speed Trainer: +${_stState.stepPct}% per loop, target ${_stState.endPct}%`
   : `循环渐加速：每遍 +${_stState.stepPct}%，目标 ${_stState.endPct}%`;
 }
}

function configureSpeedTrainer(opts = {}){
 if(opts.startPct != null) _stState.startPct = uClamp(Math.round(Number(opts.startPct)), 20, 200);
 if(opts.endPct != null) _stState.endPct = uClamp(Math.round(Number(opts.endPct)), 20, 200);
 if(_stState.endPct < _stState.startPct) _stState.endPct = _stState.startPct;
 if(opts.stepPct != null) _stState.stepPct = uClamp(Math.round(Number(opts.stepPct)), 1, 50);
 if(opts.currentPct != null){
  _stState.currentPct = uClamp(Math.round(Number(opts.currentPct)), _stState.startPct, _stState.endPct);
 }else if(opts.startPct != null){
  _stState.currentPct = _stState.startPct;
 }
 if(opts.enabled != null){
  const turningOn = !!opts.enabled && !_stState.enabled;
  _stState.enabled = !!opts.enabled;
  if(turningOn){
   _stState.currentPct = _stState.startPct;
   _stState.loopsDone = 0;
  }
 }
 updateBadge();
 return { ..._stState };
}

function peekNextWrap(project){
 if(!_stState.enabled) return null;
 const nextPct = Math.min(_stState.endPct, _stState.currentPct + _stState.stepPct);
 const nextBpm = bpmForPct(project, nextPct);
 const curBpm = (project && typeof project === 'object' && Number.isFinite(project.bpm))
  ? Math.round(project.bpm)
  : bpmForPct(project, _stState.currentPct);
 return {
  pct: nextPct,
  bpm: nextBpm,
  prevBpm: curBpm,
  bpmChanged: nextBpm !== curBpm,
  reachedEnd: nextPct >= _stState.endPct,
 };
}

function onLoopWrap(project, onTempoChange){
 if(!_stState.enabled) return null;
 const prevBpm = (project && typeof project === 'object' && Number.isFinite(project.bpm))
  ? Math.round(project.bpm)
  : bpmForPct(project, _stState.currentPct);
 _stState.loopsDone++;
 _stState.currentPct = Math.min(_stState.endPct, _stState.currentPct + _stState.stepPct);
 const bpm = bpmForPct(project, _stState.currentPct);
 const bpmChanged = bpm !== prevBpm;
 if(bpmChanged){
  if(typeof onTempoChange === 'function'){
   onTempoChange(bpm, _stState.currentPct);
  }else if(project && typeof project === 'object'){
   project.bpm = bpm;
  }
 }
 updateBadge();
 return {
  pct: _stState.currentPct,
  bpm,
  prevBpm,
  bpmChanged,
  reachedEnd: _stState.currentPct >= _stState.endPct,
  loopsDone: _stState.loopsDone,
  badgeText: formatBadge(),
 };
}

function applyPreset(project, pct, onTempoChange){
 const cleanPct = uClamp(Math.round(Number(pct) || 100), 20, 250);
 const bpm = bpmForPct(project, cleanPct);
 if(typeof onTempoChange === 'function'){
  onTempoChange(bpm, cleanPct);
 }else if(project && typeof project === 'object'){
  project.bpm = bpm;
 }
 return { pct: cleanPct, bpm };
}

const speedTrainer = {
 PRESETS: SPEED_PRESETS,
 get enabled(){ return _stState.enabled; },
 set enabled(v){ configureSpeedTrainer({ enabled: !!v }); },
 get startPct(){ return _stState.startPct; },
 set startPct(v){ configureSpeedTrainer({ startPct: v }); },
 get endPct(){ return _stState.endPct; },
 set endPct(v){ configureSpeedTrainer({ endPct: v }); },
 get stepPct(){ return _stState.stepPct; },
 set stepPct(v){ configureSpeedTrainer({ stepPct: v }); },
 get currentPct(){ return _stState.currentPct; },
 set currentPct(v){ configureSpeedTrainer({ currentPct: v }); },

 getState(){ return { ..._stState }; },
 configure: configureSpeedTrainer,
 setEnabled(v){ return configureSpeedTrainer({ enabled: !!v }); },
 reset(){
  _stState.currentPct = _stState.startPct;
  _stState.loopsDone = 0;
  updateBadge();
  return { ..._stState };
 },
 bpmForPct,
 pctForBpm,
 applyPreset,
 peekNextWrap,
 onLoopWrap,
 formatBadge,
 mountBadge(el){ _badgeEl = el; updateBadge(el); return el; },
 updateBadge,
};

// ============================================================================
// 3. Managed Local Library & Uncapped IndexedDB Library (`PracticeKit.recent`)
// ============================================================================
const RECENT_DB = 'genmu_recent_v1';
const RECENT_STORE = 'scores';
const RECENT_MAX = 500;

let _dbPromise = null;
let _lastRecentTs = 0;
let _scoreIdSeq = 0;
const _desktopEntriesById = new Map();
const _recentSaveQueues = new Map();

function enqueueRecentSave(key, task){
 const k = key == null || key === '' ? '__default__' : String(key);
 const prev = _recentSaveQueues.get(k) || Promise.resolve();
 const next = prev.catch(() => {}).then(task);
 const tail = next.then(() => {}, () => {});
 _recentSaveQueues.set(k, tail);
 tail.finally(() => {
  if(_recentSaveQueues.get(k) === tail) _recentSaveQueues.delete(k);
 });
 return next;
}

function isDesktopLibraryAvailable(){
 return !!(global.GenmuDesktop && global.GenmuDesktop.isDesktop);
}

function decodeBase64Utf8(b64){
 const bin = atob(b64);
 const bytes = new Uint8Array(bin.length);
 for(let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
 if(typeof TextDecoder !== 'undefined'){
  return new TextDecoder('utf-8').decode(bytes);
 }
 let out = '';
 for(let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
 return out;
}

function looksLikeDesktopScorePath(value){
 const s = String(value || '');
 if(!s || s.startsWith('score_')) return false;
 return s.includes('/') || s.includes('\\') || /\.json$/i.test(s);
}

function makeStorageError(message, cause){
 const err = new Error(message || 'IndexedDB storage operation failed');
 err.code = 'IDB_STORAGE_ERROR';
 if(cause !== undefined) err.cause = cause;
 return err;
}

function openRecentDB(){
 if(typeof indexedDB === 'undefined'){
  return Promise.reject(makeStorageError('IndexedDB is unavailable in this environment'));
 }
 if(_dbPromise) return _dbPromise;
 _dbPromise = new Promise((resolve, reject) => {
  try{
   const req = indexedDB.open(RECENT_DB, 1);
   req.onupgradeneeded = () => {
    const db = req.result;
    if(!db.objectStoreNames.contains(RECENT_STORE)){
     const store = db.createObjectStore(RECENT_STORE, { keyPath: 'id' });
     store.createIndex('updatedAt', 'updatedAt', { unique: false });
    }
   };
   req.onsuccess = () => {
    const db = req.result;
    db.onclose = () => { _dbPromise = null; };
    db.onversionchange = () => {
     try{ db.close(); }catch{}
     _dbPromise = null;
    };
    resolve(db);
   };
   req.onerror = () => {
    _dbPromise = null;
    reject(makeStorageError(req.error?.message || 'Failed to open IndexedDB library', req.error));
   };
   req.onblocked = () => {
    _dbPromise = null;
    reject(makeStorageError('IndexedDB library open was blocked'));
   };
  }catch(err){
   _dbPromise = null;
   reject(makeStorageError(err?.message || 'Failed to open IndexedDB library', err));
  }
 });
 return _dbPromise;
}

function generateScoreId(){
 if(typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'){
  return 'score_' + crypto.randomUUID().replace(/-/g, '');
 }
 _scoreIdSeq = (_scoreIdSeq + 1) >>> 0;
 const ts = Date.now().toString(36);
 const rnd = Math.random().toString(36).slice(2, 10);
 return `score_${ts}_${_scoreIdSeq.toString(36)}_${rnd}`;
}

function isValidScoreId(val){
 return typeof val === 'string' && val.trim().length > 0 && val.trim().length <= 128 && !/[\x00-\x1f<>:"/\\|?*]/.test(val.trim());
}

function getScoreId(p){
 if(!p || typeof p !== 'object') return '';
 for(const cand of [p.scoreId, p._scoreId, p._recentId]){
  if(isValidScoreId(cand)) return cand.trim();
 }
 return '';
}

function ensureScoreId(p, preferredId){
 if(!p || typeof p !== 'object') return '';
 const id = isValidScoreId(preferredId) ? preferredId.trim() : (getScoreId(p) || generateScoreId());
 p.scoreId = id;
 return id;
}

// Legacy title-hash helper retained strictly for deduplicating pre-existing records on migration.
function stableScoreId(title){
 const clean = String(title || 'untitled').trim().toLowerCase().slice(0, 48);
 let h = 2166136261;
 for(let i = 0; i < clean.length; i++){
  h ^= clean.charCodeAt(i);
  h = Math.imul(h, 16777619);
 }
 return 'score_' + (h >>> 0).toString(36);
}

function idbReq(req){
 return new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error || makeStorageError('IndexedDB request failed'));
 });
}

function idbTxDone(tx){
 return new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(makeStorageError(tx.error?.message || 'IndexedDB transaction failed', tx.error));
  tx.onabort = () => reject(makeStorageError(tx.error?.message || 'IndexedDB transaction aborted', tx.error));
 });
}

function idbGetAll(db){
 const tx = db.transaction(RECENT_STORE, 'readonly');
 return idbReq(tx.objectStore(RECENT_STORE).getAll());
}

async function readBrowserRecentRows(){
 try{
  const db = await openRecentDB();
  const rows = await idbGetAll(db);
  return (Array.isArray(rows) ? rows : []).map(r => ({
   id: r.id,
   scoreId: r.data?.scoreId || r.id,
   title: r.title,
   barsCount: r.barsCount,
   tracksCount: r.tracksCount,
   updatedAt: r.updatedAt,
   source: 'browser',
  }));
 }catch{
  return [];
 }
}

async function recentSave(p, opts = {}){
 if(!p || typeof p !== 'object') throw makeStorageError('Invalid score project');
 const id = ensureScoreId(p, opts.id);
 const snapshot = uClone(p);
 snapshot.scoreId = id;
 const title = String(snapshot.title || '未命名曲谱');
 const barsCount = Array.isArray(snapshot.bars) ? snapshot.bars.length : 0;
 const tracksCount = Array.isArray(snapshot.tracks) && snapshot.tracks.length ? snapshot.tracks.length : 1;

 return enqueueRecentSave(id, async () => {
  const updatedAt = Math.max(Date.now(), _lastRecentTs + 1);
  _lastRecentTs = updatedAt;

  // On Desktop, transparent managed files on disk are the source of truth
  if(isDesktopLibraryAvailable() && !opts.forceBrowser){
   const desktop = global.GenmuDesktop;
   const boundPath = typeof desktop.getProjectPath === 'function' ? desktop.getProjectPath(p) : null;
   if(boundPath){
    return { id: boundPath, scoreId: id, path: boundPath, title, barsCount, tracksCount, updatedAt, source: 'desktop' };
   }
   if(opts.persistToLibrary && typeof desktop.importToLibrary === 'function'){
    const res = await desktop.importToLibrary(p, { ...opts, content: JSON.stringify(snapshot) });
    if(res?.saved && res.path){
     return {
      id: res.path,
      scoreId: id,
      path: res.path,
      fileName: res.fileName || '',
      title,
      barsCount,
      tracksCount,
      updatedAt,
      source: 'desktop',
     };
    }
    throw makeStorageError(res?.error || 'Desktop library did not confirm score write');
   }
   return {
    id,
    scoreId: id,
    title,
    barsCount,
    tracksCount,
    updatedAt,
    source: 'desktop',
    unsaved: true,
   };
  }

  const record = { id, title, barsCount, tracksCount, updatedAt, data: snapshot };

  const db = await openRecentDB();
  try{
   const tx = db.transaction(RECENT_STORE, 'readwrite');
   const store = tx.objectStore(RECENT_STORE);
   const putReq = store.put(record);
   const done = idbTxDone(tx);
   await new Promise((resolve, reject) => {
    putReq.onerror = () => reject(makeStorageError(putReq.error?.message || 'IndexedDB write failed', putReq.error));
    done.then(resolve, reject);
   });
   // Never silently auto-delete user scores!
   return { id, scoreId: id, title, barsCount, tracksCount, updatedAt, source: 'browser' };
  }catch(err){
   if(err?.name === 'InvalidStateError') _dbPromise = null;
   throw (err?.code === 'IDB_STORAGE_ERROR' ? err : makeStorageError(err?.message || 'IndexedDB write failed', err));
  }
 });
}

async function recentList(opts = {}){
 const limit = Number.isFinite(opts?.limit) && opts.limit > 0 ? Math.floor(opts.limit) : RECENT_MAX;
 const browserRows = await readBrowserRecentRows();

 if(isDesktopLibraryAvailable() && typeof global.GenmuDesktop.listLibraryScores === 'function'){
  try{
   const rawFiles = await global.GenmuDesktop.listLibraryScores();
   _desktopEntriesById.clear();
   const desktopRows = [];
   const desktopIds = new Set();
   const desktopScoreIds = new Set();
   const desktopTitles = new Set();

   for(const item of Array.isArray(rawFiles) ? rawFiles : []){
    if(!item || !item.path) continue;
    const entry = {
     id: String(item.id || item.path),
     scoreId: item.scoreId ? String(item.scoreId) : '',
     path: String(item.path),
     fileName: String(item.fileName || ''),
     title: String(item.title || item.fileName || '未命名曲谱'),
     barsCount: Number(item.barsCount) || 0,
     tracksCount: Number(item.tracksCount) || 1,
     updatedAt: Number(item.updatedAt) || 0,
     sizeBytes: Number(item.sizeBytes) || 0,
     source: 'desktop',
    };
    _desktopEntriesById.set(entry.id, entry);
    _desktopEntriesById.set(entry.path, entry);
    desktopIds.add(entry.id);
    if(entry.scoreId) desktopScoreIds.add(entry.scoreId);
    desktopTitles.add(entry.title.trim().toLowerCase());
    desktopRows.push(entry);
   }

   // Merge any non-duplicate legacy browser entries so older scores remain reachable
   const merged = [...desktopRows];
   for(const br of browserRows){
    const key = String(br.title || '').trim().toLowerCase();
    const isLegacyTitleHash = br.id === stableScoreId(br.title);
    if(desktopIds.has(br.id) || desktopScoreIds.has(br.id) || (br.scoreId && desktopScoreIds.has(br.scoreId))) continue;
    if(isLegacyTitleHash && key && desktopTitles.has(key)) continue;
    merged.push(br);
   }
   merged.sort((a, z) => z.updatedAt - a.updatedAt);
   return merged.slice(0, limit);
  }catch{
   // Fall back cleanly to IndexedDB if desktop IPC fails
  }
 }

 browserRows.sort((a, z) => z.updatedAt - a.updatedAt);
 return browserRows.slice(0, limit);
}

async function recentLoad(idOrPath){
 if(!idOrPath) return null;
 const key = String(idOrPath);

 if(isDesktopLibraryAvailable() && typeof global.GenmuDesktop.readLocalFileB64 === 'function'){
  const cached = _desktopEntriesById.get(key);
  const targetPath = cached ? cached.path : (looksLikeDesktopScorePath(key) ? key : null);
  if(targetPath){
   try{
    const b64 = await global.GenmuDesktop.readLocalFileB64(targetPath);
    const text = decodeBase64Utf8(b64);
    const proj = JSON.parse(text);
    if(proj && typeof proj === 'object'){
     if(typeof global.GenmuDesktop.setProjectPath === 'function'){
      global.GenmuDesktop.setProjectPath(proj, targetPath);
     }
     return proj;
    }
   }catch{
    if(cached) return null;
   }
  }
 }

 try{
  const db = await openRecentDB();
  const tx = db.transaction(RECENT_STORE, 'readonly');
  const rec = await idbReq(tx.objectStore(RECENT_STORE).get(key));
  if(!rec?.data) return null;
  const loaded = uClone(rec.data);
  if(!getScoreId(loaded) && isValidScoreId(rec.id)){
   loaded.scoreId = rec.id;
  }
  return loaded;
 }catch{
  return null;
 }
}

async function recentRemove(idOrPath){
 if(!idOrPath) return false;
 const key = String(idOrPath);

 if(isDesktopLibraryAvailable() && typeof global.GenmuDesktop.deleteLibraryScore === 'function'){
  const cached = _desktopEntriesById.get(key);
  const targetPath = cached ? cached.path : (looksLikeDesktopScorePath(key) ? key : null);
  if(targetPath){
   await global.GenmuDesktop.deleteLibraryScore(targetPath);
   _desktopEntriesById.delete(key);
   _desktopEntriesById.delete(targetPath);
   return true;
  }
 }

 return enqueueRecentSave(key, async () => {
  const db = await openRecentDB();
  const tx = db.transaction(RECENT_STORE, 'readwrite');
  tx.objectStore(RECENT_STORE).delete(key);
  await idbTxDone(tx);
  return true;
 });
}

async function recentClear(){
 _desktopEntriesById.clear();
 try{
  const db = await openRecentDB();
  const tx = db.transaction(RECENT_STORE, 'readwrite');
  tx.objectStore(RECENT_STORE).clear();
  await idbTxDone(tx);
 }catch{}
}

async function recentGetStorageInfo(){
 if(isDesktopLibraryAvailable() && typeof global.GenmuDesktop.getLibraryDir === 'function'){
  try{
   const dir = await global.GenmuDesktop.getLibraryDir();
   return {
    mode: 'desktop',
    dir: dir || '',
    canOpenDir: typeof global.GenmuDesktop.openLibraryDir === 'function',
   };
  }catch{}
 }
 return {
  mode: 'browser',
  dir: null,
  canOpenDir: false,
 };
}

const recent = {
 DB_NAME: RECENT_DB,
 MAX_ITEMS: RECENT_MAX,
 generateScoreId,
 getScoreId,
 ensureScoreId,
 save: recentSave,
 list: recentList,
 load: recentLoad,
 remove: recentRemove,
 clear: recentClear,
 getStorageInfo: recentGetStorageInfo,
 openDir(){
  if(isDesktopLibraryAvailable() && typeof global.GenmuDesktop.openLibraryDir === 'function'){
   return global.GenmuDesktop.openLibraryDir();
  }
  return Promise.resolve(false);
 },
};

// ============================================================================
// 4. Full-Window Drag-and-Drop Loader (`PracticeKit.bindDropZone(onFile)`)
// ============================================================================
let _unbindDrop = null;

function hasDraggedFiles(dt){
 if(!dt) return false;
 if(dt.types){
  for(const t of dt.types) if(t === 'Files') return true;
 }
 return !!(dt.files && dt.files.length);
}

function bindDropZone(onFile, opts = {}){
 if(typeof window === 'undefined' || typeof document === 'undefined') return () => {};
 if(_unbindDrop){ _unbindDrop(); _unbindDrop = null; }
 ensureStyles();

 const customLabel = opts.label || '';
 const resolveLabel = () => customLabel || (pkIsEn() ? 'Drop score file to import' : '松开导入曲谱文件');
 let overlay = document.getElementById('genmuDropOverlay');
 if(!overlay){
  overlay = document.createElement('div');
  overlay.id = 'genmuDropOverlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `<div class="dropCard"><div class="dropIcon">♪</div><div class="dropTitle">${resolveLabel()}</div><div class="dropSub">.gp · .gpx · .gp5 · .gp4 · .gp3 · .musicxml · .genmu.json</div></div>`;
  document.body.append(overlay);
 }

 let dragDepth = 0;
 function show(){
  const titleEl = overlay.querySelector('.dropTitle');
  if(titleEl) titleEl.textContent = resolveLabel();
  overlay.classList.add('visible');
  overlay.setAttribute('aria-hidden', 'false');
 }
 function hide(){
  dragDepth = 0;
  overlay.classList.remove('visible');
  overlay.setAttribute('aria-hidden', 'true');
 }

 function onDragEnter(e){
  if(!hasDraggedFiles(e.dataTransfer)) return;
  e.preventDefault();
  dragDepth++;
  show();
 }
 function onDragOver(e){
  if(!hasDraggedFiles(e.dataTransfer)) return;
  e.preventDefault();
  if(e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
 }
 function onDragLeave(e){
  if(dragDepth <= 0) return;
  dragDepth--;
  if(dragDepth <= 0) hide();
 }
 function onDrop(e){
  if(!hasDraggedFiles(e.dataTransfer)){ hide(); return; }
  e.preventDefault();
  const files = Array.from(e.dataTransfer.files || []);
  hide();
  if(!files.length || typeof onFile !== 'function') return;
  if(opts.multi){
   for(const f of files) onFile(f);
  }else{
   onFile(files[0]);
  }
 }

 window.addEventListener('dragenter', onDragEnter);
 window.addEventListener('dragover', onDragOver);
 window.addEventListener('dragleave', onDragLeave);
 window.addEventListener('drop', onDrop);
 window.addEventListener('dragend', hide);
 window.addEventListener('blur', hide);

 _unbindDrop = () => {
  window.removeEventListener('dragenter', onDragEnter);
  window.removeEventListener('dragover', onDragOver);
  window.removeEventListener('dragleave', onDragLeave);
  window.removeEventListener('drop', onDrop);
  window.removeEventListener('dragend', hide);
  window.removeEventListener('blur', hide);
  hide();
 };
 return _unbindDrop;
}

// ============================================================================
// 5. Pure-JS Standard Multi-Track MIDI Exporter (SMF Format 1, 480 PPQ)
// ============================================================================
const MIDI_PPQ = 480; // Genmu uses 960 ticks/quarter -> divide by 2 exactly
const GUITAR_PROGRAM_STEEL = 25; // GM 25 = Acoustic Guitar (steel)
const DRUM_CHANNEL = 9; // 0-based channel 9 = MIDI Channel 10
const DRUM_NOTE_MAP = { pm: 36, slap: 38, body: 45, tap: 42 };

function utf8Bytes(str){
 if(typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(String(str || '')));
 const out = [];
 const s = String(str || '');
 for(let i = 0; i < s.length; i++){
  const code = s.charCodeAt(i);
  if(code < 0x80) out.push(code);
  else if(code < 0x800) out.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F));
  else out.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
 }
 return out;
}

function encodeVLQ(value){
 let v = Math.max(0, Math.round(value));
 const bytes = [v & 0x7F];
 while((v >>= 7) > 0) bytes.push((v & 0x7F) | 0x80);
 bytes.reverse();
 return bytes;
}

function u16be(n){ return [(n >> 8) & 0xFF, n & 0xFF]; }
function u32be(n){ return [(n >>> 24) & 0xFF, (n >>> 16) & 0xFF, (n >>> 8) & 0xFF, n & 0xFF]; }

function metaEvent(type, payload){
 return [0xFF, type & 0xFF, ...encodeVLQ(payload.length), ...payload];
}

function buildMidiTrackChunk(events){
 // Sort by tick ascending, then priority (Meta=0, Setup/CC/PC=1, NoteOff=2, NoteOn=3)
 events.sort((a, z) => (a.tick - z.tick) || (a.prio - z.prio) || (a.order - z.order));
 const body = [];
 let lastTick = 0;
 for(const ev of events){
  const tick = Math.max(lastTick, Math.round(ev.tick));
  const delta = tick - lastTick;
  lastTick = tick;
  body.push(...encodeVLQ(delta), ...ev.bytes);
 }
 // End of Track meta event
 body.push(0x00, 0xFF, 0x2F, 0x00);
 // 'MTrk' + length + body
 return [0x4D, 0x54, 0x72, 0x6B, ...u32be(body.length), ...body];
}

function genmuToMidiTick(genmuTick){
 return Math.round(genmuTick / 2);
}

function encodeTempoBytes(bpm){
 const safeBpm = uClamp(Number(bpm) || 86, 10, 500);
 const usPerQuarter = Math.round(60000000 / safeBpm);
 return metaEvent(0x51, [(usPerQuarter >> 16) & 0xFF, (usPerQuarter >> 8) & 0xFF, usPerQuarter & 0xFF]);
}

function encodeTimeSigBytes(n, d){
 const nn = uClamp(Math.round(n || 4), 1, 64);
 const dd = uClamp(Math.round(Math.log2(d || 4)), 0, 7);
 return metaEvent(0x58, [nn, dd, 24, 8]);
}

function normalizeMidiCapos(val, fallback = 0){
 if(Array.isArray(val) && val.length === 6){
  return val.map(v => uClamp(Math.round(+v || 0), 0, 14));
 }
 if(typeof val === 'number' && Number.isFinite(val)){
  const c = uClamp(Math.round(val), 0, 14);
  return [c, c, c, c, c, c];
 }
 if(fallback != null && fallback !== val) return normalizeMidiCapos(fallback, 0);
 return [0, 0, 0, 0, 0, 0];
}

function resolveMidiCapoAt(source, barIdx, tick){
 if(typeof effectiveCapoAt === 'function'){
  return effectiveCapoAt(source, barIdx, tick);
 }
 let cur = Array.isArray(source?.capos) && source.capos.length === 6
  ? normalizeMidiCapos(source.capos, 0)
  : normalizeMidiCapos(source?.capo || 0, 0);
 const bars = source?.bars || [];
 const end = Math.min(Number.isFinite(barIdx) ? Math.floor(barIdx) : 0, bars.length - 1);
 for(let k = 0; k <= end; k++){
  const b = bars[k];
  if(b?.capo != null) cur = normalizeMidiCapos(b.capo, cur);
  if(Array.isArray(b?.capoChanges) && b.capoChanges.length){
   const sorted = b.capoChanges.slice().sort((a, z) => (a[0] || 0) - (z[0] || 0));
   for(const [tx, cs] of sorted){
    if(k < end || (tick != null && tx <= tick) || (tick == null && tx <= 0)){
     cur = normalizeMidiCapos(cs, cur);
    }
   }
  }
 }
 return cur;
}

function normalizeTracksForMidi(p){
 if(Array.isArray(p.tracks) && p.tracks.length){
  // Sync active track snapshot without mutating caller's project
  const activeIdx = uClamp(p.activeTrack || 0, 0, p.tracks.length - 1);
  return p.tracks.map((tr, idx) => {
   if(idx === activeIdx){
    const activeCapos = Array.isArray(p.capos) ? p.capos : (p.capo ? undefined : tr.capos);
    return {
     ...tr,
     bars: p.bars || tr.bars,
     tuning: p.tuning || tr.tuning || STD_TUNING,
     tuningCarry: p.tuningCarry ?? tr.tuningCarry,
     capo: p.capo ?? tr.capo ?? 0,
     capos: activeCapos,
     withBody: tr.kind === 'percussion' ? true : (p.withBody ?? tr.withBody),
     pmBass: p.pmBass ?? tr.pmBass,
    };
   }
   return tr;
  });
 }
 return [{
  id: 'track_0',
  name: p.title || 'Steel Acoustic Guitar',
  kind: 'guitar',
  tuning: p.tuning || STD_TUNING,
  tuningCarry: p.tuningCarry,
  capo: p.capo || 0,
  capos: Array.isArray(p.capos) ? p.capos : undefined,
  volume: 85,
  pan: 0,
  mute: false,
  solo: false,
  withBody: p.withBody !== false,
  pmBass: !!p.pmBass,
  bars: p.bars || [],
 }];
}

function collectPercEvents(bars, pmBass, orderRef, seenHits, includeHits = true){
 const events = [];
 let barTick = 0;
 for(const b of bars){
  if(includeHits) for(const h of b.hits || []){
   const [x, rawV, rawType = 'body', loc] = h;
   let kind = rawType || 'body';
   if(kind === 'body' && pmBass && loc == null) kind = 'pm';
   else if(kind === 'tap' && pmBass && b.annotations?.[x] === '底') kind = 'pm';
   const note = DRUM_NOTE_MAP[kind] ?? DRUM_NOTE_MAP.body;
   const vel = uClamp(Math.round(rawV ?? 72), 1, 127);
   const onTick = genmuToMidiTick(barTick + x);
   if(seenHits){
    const key = `${onTick}:${note}`;
    if(seenHits.has(key)) continue;
    seenHits.add(key);
   }
   const offTick = onTick + 120; // 16th note percussive impulse
   events.push({ tick: onTick, prio: 3, order: orderRef.n++, bytes: [0x90 | DRUM_CHANNEL, note, vel] });
   events.push({ tick: offTick, prio: 2, order: orderRef.n++, bytes: [0x80 | DRUM_CHANNEL, note, 0] });
  }
  for(const sfx of b.sfx || []){
   const [sx, kind, rawV = 80, arg = 0, durTicks = 0] = sfx;
   const note = kind === 'golpe' ? (arg === 1 ? 76 : 37)
    : kind === 'brush' ? 82
    : kind === 'scrape' ? (arg === 1 ? 74 : 73)
    : kind === 'choke' ? 42
    : null;
   if(note == null) continue;
   const vel = uClamp(Math.round(rawV ?? 80), 1, 127);
   const onTick = genmuToMidiTick(barTick + sx);
   if(seenHits){
    const key = `${onTick}:${note}`;
    if(seenHits.has(key)) continue;
    seenHits.add(key);
   }
   const offTick = onTick + Math.max(90, genmuToMidiTick(durTicks || 240));
   events.push({ tick: onTick, prio: 3, order: orderRef.n++, bytes: [0x90 | DRUM_CHANNEL, note, vel] });
   events.push({ tick: offTick, prio: 2, order: orderRef.n++, bytes: [0x80 | DRUM_CHANNEL, note, 0] });
  }
  barTick += b.len;
 }
 return events;
}

function encodeMidiBytes(project, tm){
 if(!project || !Array.isArray(project.bars)) throw new Error('无效的曲谱工程对象');

 const tracks = normalizeTracksForMidi(project);
 const masterBars = project.bars.length ? project.bars : (tracks[0]?.bars || []);
 const bpmScale = (project.bpm && project.base) ? (project.bpm / project.base) : 1;

 const chunks = [];
 const orderRef = { n: 0 };

 // ---- Track 0: Master Tempo Map, Time Signatures, Title & Section Markers ----
 const metaEvents = [];
 metaEvents.push({ tick: 0, prio: 0, order: orderRef.n++, bytes: metaEvent(0x03, utf8Bytes(project.title || 'Genmu Score')) });

 // Check if bar 0 has an explicit tempo at tick 0
 const bar0Tempo0List = (masterBars[0]?.tempo || []).filter(([x, v]) => x === 0 && Number.isFinite(v) && v > 0);
 const bar0Tempo0 = bar0Tempo0List.length ? bar0Tempo0List[bar0Tempo0List.length - 1][1] : null;
 const initBpm = bar0Tempo0 != null ? bar0Tempo0 * bpmScale : (project.bpm || project.base || 86);
 metaEvents.push({ tick: 0, prio: 0, order: orderRef.n++, bytes: encodeTempoBytes(initBpm) });

 let accTick = 0;
 let prevN = -1, prevD = -1;
 for(let i = 0; i < masterBars.length; i++){
  const b = masterBars[i];
  const mTick = genmuToMidiTick(accTick);
  if(b.n !== prevN || b.d !== prevD){
   metaEvents.push({ tick: mTick, prio: 0, order: orderRef.n++, bytes: encodeTimeSigBytes(b.n, b.d) });
   prevN = b.n; prevD = b.d;
  }
  if(b.section){
   metaEvents.push({ tick: mTick, prio: 0, order: orderRef.n++, bytes: metaEvent(0x06, utf8Bytes(b.section)) });
  }
  for(const [x, v] of b.tempo || []){
   if(!Number.isFinite(v) || v <= 0) continue;
   if(i === 0 && x === 0) continue; // Already emitted initial tempo
   metaEvents.push({ tick: genmuToMidiTick(accTick + x), prio: 0, order: orderRef.n++, bytes: encodeTempoBytes(v * bpmScale) });
  }
  accTick += b.len;
 }
 chunks.push(buildMidiTrackChunk(metaEvents));

 // ---- Musical & Percussion Tracks ----
 const MELODIC_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
 const chPool = new Map(MELODIC_CHANNELS.map(ch => [ch, { spans: [], hasBend: false, bendMaxSemi: 0, ownerTrack: -1, notes: [] }]));
 const midiWarnings = [];
 encodeMidiBytes.lastWarnings = midiWarnings;
 const spansOverlap = (aList, bList) => {
  for(const a of aList){
   for(const b of bList){
    if(a.start < b.end && b.start < a.end) return true;
   }
  }
  return false;
 };
 const overlapTicks = (aList, bList) => {
  let tot = 0;
  for(const a of aList){
   for(const b of bList){
    const lo = Math.max(a.start, b.start), hi = Math.min(a.end, b.end);
    if(hi > lo) tot += (hi - lo);
   }
  }
  return tot;
 };
 const allocChannelForSpans = (spans, wantsBend, trackIdx, preferSameTrack = false) => {
  // 1. Prefer a completely unused melodic channel
  for(const ch of MELODIC_CHANNELS){
   const st = chPool.get(ch);
   if(!st.spans.length && !st.hasBend && st.ownerTrack < 0) return { ch, reused: false, conflict: false };
  }
  if(!wantsBend){
   // 2a. Non-bending: prefer non-bending channel with zero overlap, then idle previously-bending channel with zero overlap
   for(const ch of MELODIC_CHANNELS){
    const st = chPool.get(ch);
    if(!st.hasBend && !spansOverlap(st.spans, spans)) return { ch, reused: true, conflict: false };
   }
   for(const ch of MELODIC_CHANNELS){
    const st = chPool.get(ch);
    if(st.hasBend && !spansOverlap(st.spans, spans)) return { ch, reused: true, conflict: false };
   }
  }else{
   // 2b. Bending: prefer a channel with zero time overlap (existing bending channel first to spare non-bending pool)
   for(const ch of MELODIC_CHANNELS){
    const st = chPool.get(ch);
    if(st.hasBend && !spansOverlap(st.spans, spans)) return { ch, reused: true, conflict: false };
   }
   for(const ch of MELODIC_CHANNELS){
    const st = chPool.get(ch);
    if(!st.hasBend && !spansOverlap(st.spans, spans)) return { ch, reused: true, conflict: false };
   }
  }
  // 3. Hard MIDI 1.0 15-channel ceiling reached: pick minimum-overlap channel and report MIDI_CHANNEL_LIMIT
  let bestCh = MELODIC_CHANNELS[MELODIC_CHANNELS.length - 1];
  let bestScore = Infinity;
  for(const ch of MELODIC_CHANNELS){
   const st = chPool.get(ch);
   const ov = overlapTicks(st.spans, spans);
   const crossTrackPenalty = (preferSameTrack && st.ownerTrack !== trackIdx) ? 1e9 : 0;
   const typePenalty = wantsBend ? (!st.hasBend ? 5e8 : 0) : (st.hasBend ? 5e8 : 0);
   const sc = ov + crossTrackPenalty + typePenalty;
   if(sc < bestScore){ bestScore = sc; bestCh = ch; }
  }
  return { ch: bestCh, reused: true, conflict: true };
 };

 // Shared Channel-10 dedup set (key: `${midiTick}:${drumNote}`) so dedicated
 // percussion tracks and guitar inline body hits both export cleanly while
 // avoiding duplicate same-tick same-note hits.
 const seenPercHits = new Set();
 const companionPercBars = [];
 const trackPlans = [];

 // Pass 1: Analyze every track & finalize global channel allocation BEFORE encoding any track
 for(let ti = 0; ti < tracks.length; ti++){
  const tr = tracks[ti];
  const bars = tr.bars || masterBars;

  if(tr.kind === 'percussion'){
   trackPlans.push({ kind: 'percussion', ti, tr, bars });
   continue;
  }

  // Guitar track
  const tuning = tr.tuning || project.tuning || STD_TUNING;
  const volCC = uClamp(Math.round((tr.volume ?? 85) / 100 * 127), 0, 127);
  const panCC = uClamp(Math.round(((tr.pan ?? 0) + 100) / 200 * 127), 0, 127);

  // Gather per-string pitched notes in absolute Genmu ticks using canonical buildTuningTimeline
  const rawPerString = Array.from({ length: 6 }, () => []);
  const deadOnsets = Array.from({ length: 6 }, () => []);
  const capoSource = tr.bars ? tr : { ...tr, bars };
  const tuningSource = capoSource;
  const tl = typeof buildTuningTimeline === 'function' ? buildTuningTimeline(tuningSource) : null;
  const openAt = (s, absTick, opts) => tl
   ? tl.openMidiAtTick(s, absTick, opts)
   : (tuning[s] ?? STD_TUNING[s]);
  const barStops = [];
  const tremRestStops = [];
  let barTick = 0;
  let hasHits = false;
  let hasSfx = false;

  for(let barIdx = 0; barIdx < bars.length; barIdx++){
   const b = bars[barIdx];
   if(b.hits?.length) hasHits = true;
   if(Array.isArray(b.sfx) && b.sfx.length){
    hasSfx = true;
    for(const se of b.sfx){
     if(se[1] === 'choke' && Number.isFinite(se[0]) && se[0] >= 0 && se[0] < b.len){
      barStops.push(barTick + se[0]);
      tremRestStops.push(barTick + se[0]);
     }
    }
   }
   if(Array.isArray(b.stops)){
    for(const sx of b.stops){
     if(Number.isFinite(sx) && sx >= 0 && sx < b.len) barStops.push(barTick + sx);
    }
   }
   if(Array.isArray(b.rhythm)){
    for(const r of b.rhythm){
     if(r && r.rest && Number.isFinite(r.x) && r.x >= 0 && r.x < b.len){
      const colAtRest = b.cols?.[r.x];
      if(!colAtRest || !Array.isArray(colAtRest.f) || !colAtRest.f.some(v => v != null)){
       tremRestStops.push(barTick + r.x);
      }
     }
    }
   }
   const sortedCols = Object.entries(b.cols || {})
    .map(([k, c]) => [Number(k), c])
    .sort((a, z) => a[0] - z[0]);

   for(const [x, c] of sortedCols){
    if(!c || !Array.isArray(c.f)) continue;
    const beatCapos = resolveMidiCapoAt(capoSource, barIdx, x);
    const beatObj = b.rhythm?.find(r => r.x === x);
    for(let s = 0; s < 6; s++){
     const fret = c.f[s];
     if(fret == null) continue;
     const fx = c.fx?.[s] || {};
     if(fx.dead){
      deadOnsets[s].push(barTick + x);
      continue;
     }
     const vel = uClamp(Math.round((fx.force ?? c.v ?? 76) + (fx.snap ? 14 : 0)), 1, 127);
     const writtenLen = fx.len || ((fx.writtenRing || fx.hold === 'hold') ? Math.max(beatObj?.len || 480, b.len - x) : (beatObj?.len || 480));
     rawPerString[s].push({
      startGenmu: barTick + x,
      lenGenmu: Math.max(60, writtenLen),
      fret,
      fx,
      vel,
      beatCapo: beatCapos[s] || 0,
      isTambora: !!c.tambora,
      isRoll: !!(c.roll >= 2),
      isBoardSlap: !!c.boardSlap,
     });
    }
   }
   barTick += b.len;
  }
  barStops.sort((a, z) => a - z);
  tremRestStops.sort((a, z) => a - z);
  for(let s = 0; s < 6; s++) deadOnsets[s].sort((a, z) => a - z);

  const AH_SEMI = { 12: 12, 7: 19, 19: 19, 5: 24, 24: 24, 4: 28, 9: 28, 16: 28, 3: 31 };
  const NH_SEMI = { 12: 12, 7: 19, 19: 19, 5: 24, 24: 24, 4: 28, 9: 28, 16: 28 };
  const resolveSemiAboveOpen = (s, parentStartG, fret, fx, beatCapo) => {
   const capoShift = Number.isFinite(fx.capoShift) ? fx.capoShift : 0;
   if(fx.pitch != null){
    const settledBase = openAt(s, parentStartG, { settled: true });
    if(typeof harmonicSemitonesAboveOpen === 'function'){
     return capoShift + harmonicSemitonesAboveOpen(fx, fret, settledBase + beatCapo + capoShift);
    }
    return fx.pitch - (settledBase + beatCapo);
   }
   if(fx.harmonicType === 2){
    const nodeOff = (fx.touch != null && fx.touch > fret) ? (fx.touch - fret) : 12;
    return capoShift + fret + (AH_SEMI[Math.round(nodeOff)] ?? 12);
   }
   if(fx.harmonicType === 1){
    return capoShift + (NH_SEMI[fret] ?? fret);
   }
   return capoShift + fret;
  };

  // Resolve bounded per-string note intervals first (including rests & dead notes),
  // expand tremolo inside bounded window using parent's fixed harmonic interval,
  // and collect exact pitch-bend trajectories per note.
  const finalPerString = Array.from({ length: 6 }, () => []);
  const strNeedsBend = new Array(6).fill(false);
  const strMaxSemi = new Array(6).fill(0);

  for(let s = 0; s < 6; s++){
   const rawNotes = rawPerString[s];
   rawNotes.sort((a, z) => a.startGenmu - z.startGenmu);
   const expanded = [];
   for(let j = 0; j < rawNotes.length; j++){
    const cur = rawNotes[j];
    const next = rawNotes[j + 1];
    let endGenmu = cur.startGenmu + cur.lenGenmu;
    if(next && endGenmu > next.startGenmu){
     endGenmu = Math.max(cur.startGenmu + 15, next.startGenmu);
    }
    for(const dTick of deadOnsets[s]){
     if(dTick > cur.startGenmu && dTick < endGenmu){
      endGenmu = Math.max(cur.startGenmu + 15, dTick);
      break;
     }
    }
    for(const stTick of barStops){
     if(stTick > cur.startGenmu && stTick < endGenmu){
      endGenmu = Math.max(cur.startGenmu + 15, stTick);
      break;
     }
    }
    const semiAboveOpen = resolveSemiAboveOpen(s, cur.startGenmu, cur.fret, cur.fx, cur.beatCapo);
    let tremEndGenmu = endGenmu;
    for(const rtTick of tremRestStops){
     if(rtTick > cur.startGenmu && rtTick < tremEndGenmu){
      tremEndGenmu = Math.max(cur.startGenmu + 15, rtTick);
      break;
     }
    }
    const availLen = tremEndGenmu - cur.startGenmu;
    const tremMarks = (!cur.isTambora && !cur.isRoll && !cur.isBoardSlap && !cur.fx.tapH &&
     (cur.fx.tremolo === 1 || cur.fx.tremolo === 2 || cur.fx.tremolo === 3))
     ? cur.fx.tremolo
     : 0;
    const subTicks = tremMarks === 1 ? 480 : tremMarks === 2 ? 240 : tremMarks === 3 ? 120 : 0;
    if(tremMarks && availLen > subTicks + 15){
     const cnt = uClamp(Math.floor((availLen + 15) / subTicks), 2, 64);
     for(let k = 0; k < cnt; k++){
      const subStart = cur.startGenmu + k * subTicks;
      const subEnd = k === cnt - 1 ? tremEndGenmu : Math.min(tremEndGenmu, cur.startGenmu + (k + 1) * subTicks);
      if(subEnd <= subStart) break;
      const subVel = uClamp(Math.round(cur.vel * (k % 3 === 0 ? 1 : k % 3 === 1 ? 0.87 : 0.92)), 1, 127);
      expanded.push({ startGenmu: subStart, endGenmu: subEnd, semiAboveOpen, beatCapo: cur.beatCapo, vel: subVel, fx: cur.fx });
     }
    }else{
     expanded.push({ startGenmu: cur.startGenmu, endGenmu: tremMarks ? tremEndGenmu : endGenmu, semiAboveOpen, beatCapo: cur.beatCapo, vel: cur.vel, fx: cur.fx });
    }
   }

   const segs = tl ? tl.byStr[s] : [];
   for(const n of expanded){
    const onsetBase = openAt(s, n.startGenmu, { settled: false });
    const chimeZone = n.fx?.zone === 'capo' || n.fx?.zone === 'nut';
    const rawPitch = (chimeZone && typeof shortStringChimeMidi === 'function')
     ? shortStringChimeMidi(s, onsetBase, n.beatCapo, n.fx.zone)
     : (onsetBase + n.beatCapo + n.semiAboveOpen);
    const midiPitch = uClamp(Math.round(rawPitch), 0, 127);
    const initSemi = chimeZone ? 0 : (rawPitch - midiPitch);
    const overlapping = chimeZone ? [] : segs.filter(seg =>
     (seg.endTick > seg.startTick && seg.endTick > n.startGenmu && seg.startTick < n.endGenmu) ||
     (seg.endTick <= seg.startTick && seg.startTick > n.startGenmu && seg.startTick < n.endGenmu)
    );
    const pbPoints = [];
    if(Math.abs(initSemi) > 1e-4 || overlapping.length){
     strNeedsBend[s] = true;
     const sampleTicks = new Set([n.startGenmu, n.endGenmu]);
     for(const seg of overlapping){
      if(seg.endTick <= seg.startTick){
       sampleTicks.add(seg.startTick);
      }else{
       const segLo = Math.max(n.startGenmu, seg.startTick);
       const segHi = Math.min(n.endGenmu, seg.endTick);
       const steps = 8;
       for(let k = 0; k <= steps; k++){
        sampleTicks.add(segLo + ((segHi - segLo) * k) / steps);
       }
      }
     }
     const sortedT = [...sampleTicks].sort((a, z) => a - z);
     for(const gTick of sortedT){
      const openNow = openAt(s, gTick, { settled: false });
      const semiDelta = (rawPitch + (openNow - onsetBase)) - midiPitch;
      if(Math.abs(semiDelta) > strMaxSemi[s]) strMaxSemi[s] = Math.abs(semiDelta);
      pbPoints.push({ gTick, semiDelta });
     }
    }
    finalPerString[s].push({
     startGenmu: n.startGenmu,
     endGenmu: n.endGenmu,
     midiPitch,
     vel: n.vel,
     pbPoints,
    });
   }
  }

  // Isolate bending strings across the global 15-melodic-channel pool with interval reuse.
  const nonBendSpans = [];
  for(let s = 0; s < 6; s++){
   if(!strNeedsBend[s]){
    for(const n of finalPerString[s]) nonBendSpans.push({ start: n.startGenmu, end: n.endGenmu });
   }
  }
  const hasNonBendingNotes = nonBendSpans.length > 0;
  const hasAnyBending = strNeedsBend.some(Boolean);
  let baseCh = 0;
  if(hasNonBendingNotes || !hasAnyBending){
   const alloc = allocChannelForSpans(nonBendSpans, false, ti, false);
   baseCh = alloc.ch;
   const st = chPool.get(baseCh);
   st.spans.push(...nonBendSpans);
   if(st.ownerTrack < 0) st.ownerTrack = ti;
   if(alloc.conflict){
    midiWarnings.push({ code: 'MIDI_CHANNEL_LIMIT', trackIndex: ti, channel: baseCh, message: `Track ${ti + 1} exceeded 15 melodic MIDI channels.` });
   }
  }

  const strChannel = new Array(6).fill(baseCh);
  for(let s = 0; s < 6; s++){
   if(!strNeedsBend[s]) continue;
   const sSpans = finalPerString[s].map(n => ({ start: n.startGenmu, end: n.endGenmu }));
   const alloc = allocChannelForSpans(sSpans, true, ti, true);
   strChannel[s] = alloc.ch;
   const st = chPool.get(alloc.ch);
   st.spans.push(...sSpans);
   st.hasBend = true;
   st.bendMaxSemi = Math.max(st.bendMaxSemi, strMaxSemi[s]);
   if(st.ownerTrack < 0) st.ownerTrack = ti;
   if(alloc.conflict){
    midiWarnings.push({ code: 'MIDI_CHANNEL_LIMIT', trackIndex: ti, string: s, channel: alloc.ch, message: `Track ${ti + 1} string ${s + 1} exceeded 15 simultaneous melodic MIDI channels.` });
   }
  }

  for(let s = 0; s < 6; s++){
   const cCh = strChannel[s];
   const st = chPool.get(cCh);
   for(const n of finalPerString[s]){
    st.notes.push({
     trackIdx: ti,
     onTick: genmuToMidiTick(n.startGenmu),
     volCC,
     panCC,
     hasPb: n.pbPoints.length > 0,
    });
   }
  }

  trackPlans.push({
   kind: 'guitar',
   ti,
   tr,
   bars,
   volCC,
   panCC,
   hasHits,
   hasSfx,
   finalPerString,
   strChannel,
   baseCh,
   hasNonBendingNotes,
   hasAnyBending,
  });
 }

 // Pass 2: Finalize single global pitch-bend sensitivity & ownership-boundary controller state per channel
 const globalChPbRange = new Map();
 const chOnsetOwners = new Map(); // ch -> Map(midiTick -> Set<trackIdx>) for cross-track handoff ordering
 const trackBoundaryCCs = new Map(); // trackIdx -> array of { tick, ch, initProgram, initRpn, rangeSemis, volCC, panCC, resetPb }
 const pushBoundary = (trackIdx, item) => {
  if(!trackBoundaryCCs.has(trackIdx)) trackBoundaryCCs.set(trackIdx, []);
  trackBoundaryCCs.get(trackIdx).push(item);
 };

 for(const ch of MELODIC_CHANNELS){
  const st = chPool.get(ch);
  if(st.ownerTrack < 0) continue;
  const onsetMap = new Map();
  for(const item of st.notes){
   if(!onsetMap.has(item.onTick)) onsetMap.set(item.onTick, new Set());
   onsetMap.get(item.onTick).add(item.trackIdx);
  }
  chOnsetOwners.set(ch, onsetMap);
  const rangeSemis = st.hasBend ? uClamp(Math.ceil(Math.max(2, st.bendMaxSemi)), 2, 96) : 2;
  globalChPbRange.set(ch, rangeSemis);
  if(st.hasBend && rangeSemis > 12){
   midiWarnings.push({ code: 'MIDI_WIDE_PITCH_BEND', trackIndex: st.ownerTrack, channel: ch, semitones: rangeSemis, message: `Channel ${ch} requires ±${rangeSemis} semitones pitch-bend sensitivity.` });
  }
  const ownerPlan = trackPlans.find(tp => tp.ti === st.ownerTrack);
  st.notes.sort((a, z) => (a.onTick - z.onTick) || (a.trackIdx - z.trackIdx));
  if(!st.notes.length){
   pushBoundary(st.ownerTrack, {
    tick: 0, ch, initProgram: true, initRpn: st.hasBend, rangeSemis,
    volCC: ownerPlan ? ownerPlan.volCC : 108,
    panCC: ownerPlan ? ownerPlan.panCC : 64,
    resetPb: false,
   });
   continue;
  }
  let curOwner = -1;
  let curVol = -1;
  let curPan = -1;
  let initialized = false;
  for(const item of st.notes){
   if(!initialized){
    initialized = true;
    curOwner = item.trackIdx;
    curVol = item.volCC;
    curPan = item.panCC;
    pushBoundary(item.trackIdx, {
     tick: 0, ch, initProgram: true, initRpn: st.hasBend, rangeSemis,
     volCC: item.volCC, panCC: item.panCC, resetPb: false,
    });
   }else if(item.trackIdx !== curOwner){
    const needCtrl = item.volCC !== curVol || item.panCC !== curPan;
    const resetPb = st.hasBend && !item.hasPb;
    if(needCtrl || resetPb){
     pushBoundary(item.trackIdx, {
      tick: item.onTick, ch, initProgram: false, initRpn: false, rangeSemis,
      volCC: needCtrl ? item.volCC : null,
      panCC: needCtrl ? item.panCC : null,
      resetPb,
     });
    }
    curOwner = item.trackIdx;
    curVol = item.volCC;
    curPan = item.panCC;
   }
  }
 }

 // Pass 3: Emit track chunks using finalized global channel sensitivity & boundary controllers
 for(const plan of trackPlans){
  const { ti, tr, bars } = plan;
  if(plan.kind === 'percussion'){
   const events = [
    { tick: 0, prio: 0, order: orderRef.n++, bytes: metaEvent(0x03, utf8Bytes(tr.name || 'Guitar Percussion')) },
    { tick: 0, prio: 1, order: orderRef.n++, bytes: [0xB0 | DRUM_CHANNEL, 7, uClamp(Math.round((tr.volume ?? 85) / 100 * 127), 0, 127)] },
    ...collectPercEvents(bars, tr.pmBass ?? project.pmBass, orderRef, seenPercHits),
   ];
   chunks.push(buildMidiTrackChunk(events));
   continue;
  }

  const events = [
   { tick: 0, prio: 0, order: orderRef.n++, bytes: metaEvent(0x03, utf8Bytes(tr.name || `Guitar ${ti + 1}`)) },
  ];

  const emitPB = (cCh, tick, semis, prio) => {
   const rangeSemis = globalChPbRange.get(cCh) || 2;
   const v14 = uClamp(Math.round(8192 + (semis / rangeSemis) * 8191), 0, 16383);
   events.push({ tick, prio, order: orderRef.n++, bytes: [0xE0 | cCh, v14 & 0x7F, (v14 >> 7) & 0x7F] });
  };

  for(const bd of (trackBoundaryCCs.get(ti) || [])){
   const prio = bd.tick === 0 ? 1 : 1.5;
   if(bd.initProgram){
    events.push({ tick: 0, prio: 1, order: orderRef.n++, bytes: [0xC0 | bd.ch, GUITAR_PROGRAM_STEEL] });
   }
   if(bd.volCC != null){
    events.push({ tick: bd.tick, prio, order: orderRef.n++, bytes: [0xB0 | bd.ch, 7, bd.volCC] });
   }
   if(bd.panCC != null){
    events.push({ tick: bd.tick, prio, order: orderRef.n++, bytes: [0xB0 | bd.ch, 10, bd.panCC] });
   }
   if(bd.initRpn){
    events.push(
     { tick: 0, prio: 1, order: orderRef.n++, bytes: [0xB0 | bd.ch, 101, 0] },
     { tick: 0, prio: 1, order: orderRef.n++, bytes: [0xB0 | bd.ch, 100, 0] },
     { tick: 0, prio: 1, order: orderRef.n++, bytes: [0xB0 | bd.ch, 6, bd.rangeSemis] },
     { tick: 0, prio: 1, order: orderRef.n++, bytes: [0xB0 | bd.ch, 38, 0] },
     { tick: 0, prio: 1, order: orderRef.n++, bytes: [0xB0 | bd.ch, 101, 127] },
     { tick: 0, prio: 1, order: orderRef.n++, bytes: [0xB0 | bd.ch, 100, 127] }
    );
   }
   if(bd.resetPb){
    emitPB(bd.ch, bd.tick, 0, 2.4);
   }
  }

  for(let s = 0; s < 6; s++){
   const cCh = plan.strChannel[s];
   const notes = plan.finalPerString[s];
   const onsetMap = chOnsetOwners.get(cCh);
   for(let j = 0; j < notes.length; j++){
    const cur = notes[j];
    const onTick = genmuToMidiTick(cur.startGenmu);
    let offTick = Math.max(onTick + 1, genmuToMidiTick(cur.endGenmu));
    // If another track takes over the same channel at this exact offTick, complete outgoing
    // NoteOff & PB reset 1 MIDI tick earlier so cross-track MTrk merge order never clobbers onset PB.
    const nextOwners = onsetMap?.get(offTick);
    if(nextOwners && [...nextOwners].some(oti => oti !== ti) && offTick > onTick + 1){
     offTick -= 1;
    }
    if(cur.pbPoints.length){
     emitPB(cCh, onTick, cur.pbPoints[0].semiDelta, 2.6);
    }
    events.push({ tick: onTick, prio: 3, order: orderRef.n++, bytes: [0x90 | cCh, cur.midiPitch, cur.vel] });
    if(cur.pbPoints.length){
     let lastTick = onTick;
     let lastSemi = cur.pbPoints[0].semiDelta;
     for(let pi = 1; pi < cur.pbPoints.length; pi++){
      const pt = cur.pbPoints[pi];
      const mTick = uClamp(genmuToMidiTick(pt.gTick), onTick, offTick);
      if(mTick === lastTick && Math.abs(pt.semiDelta - lastSemi) < 1e-4) continue;
      if(mTick === onTick) continue;
      const prio = mTick >= offTick ? 1.8 : 2.5;
      emitPB(cCh, mTick, pt.semiDelta, prio);
      lastTick = mTick;
      lastSemi = pt.semiDelta;
     }
     events.push({ tick: offTick, prio: 2, order: orderRef.n++, bytes: [0x80 | cCh, cur.midiPitch, 0] });
     emitPB(cCh, offTick, 0, 2.5);
    }else{
     events.push({ tick: offTick, prio: 2, order: orderRef.n++, bytes: [0x80 | cCh, cur.midiPitch, 0] });
    }
   }
  }

  chunks.push(buildMidiTrackChunk(events));

  const includeHits = plan.hasHits && (tr.withBody ?? project.withBody) !== false;
  if(includeHits || plan.hasSfx){
   companionPercBars.push({ bars, pmBass: tr.pmBass ?? project.pmBass, includeHits });
  }
 }

 // Companion guitar-body percussion track for guitar tracks with inline body hits or bar SFX
 if(companionPercBars.length){
  const percEvents = [];
  for(const src of companionPercBars){
   percEvents.push(...collectPercEvents(src.bars, src.pmBass, orderRef, seenPercHits, src.includeHits));
  }
  if(percEvents.length){
   const events = [
    { tick: 0, prio: 0, order: orderRef.n++, bytes: metaEvent(0x03, utf8Bytes('Guitar Body Percussion')) },
    ...percEvents,
   ];
   chunks.push(buildMidiTrackChunk(events));
  }
 }

 // Build SMF Header: 'MThd' + length(6) + format(1) + ntrks + division(480)
 const header = [
  0x4D, 0x54, 0x68, 0x64,
  0x00, 0x00, 0x00, 0x06,
  ...u16be(1),
  ...u16be(chunks.length),
  ...u16be(MIDI_PPQ),
 ];

 let totalLen = header.length;
 for(const c of chunks) totalLen += c.length;
 const out = new Uint8Array(totalLen);
 out.set(header, 0);
 let offset = header.length;
 for(const c of chunks){
  out.set(c, offset);
  offset += c.length;
 }
 return out;
}

function exportMidi(project, tm){
 const bytes = encodeMidiBytes(project, tm);
 exportMidi.lastWarnings = [...(encodeMidiBytes.lastWarnings || [])];
 if(typeof Blob !== 'undefined'){
  return new Blob([bytes], { type: 'audio/midi' });
 }
 return bytes;
}

// ============================================================================
// Public API (`window.PracticeKit`)
// ============================================================================
const PracticeKit = {
 metronome,
 speedTrainer,
 recent,
 bindDropZone,
 encodeMidiBytes,
 exportMidi,
 DRUM_NOTE_MAP,
 MIDI_PPQ,
};

global.PracticeKit = PracticeKit;
if(typeof module !== 'undefined' && module.exports) module.exports = PracticeKit;
})(typeof window !== 'undefined' ? window : globalThis);
