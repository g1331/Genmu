;(function(global){
'use strict';

// ============================================================================
// Genmu 2.28 Phase 2 — Studio Power-Tools (`window.StudioTools`)
// Exclusive file: apps/web/tuner-sync.js
//
// Deliverables:
//   1. `StudioTools.openTuner(host)`         — Score-aware Chromatic & Target-Tuning
//                                              Guitar Tuner (YIN 55–1100 Hz, ±4¢ lock,
//                                              wood228 reference tone pegs).
//   2. `StudioTools.audioSync`               — Native HTMLAudioElement (`preservesPitch`)
//                                              reference sync track with A/B compare &
//                                              collapsible dock bar.
//   3. `StudioTools.openCreatorStudio(host)` — Scrolling TAB Canvas overlay
//                                              (white / chroma-green #00b140 /
//                                              dark) + native MediaRecorder `.webm`.
//   4. `StudioTools.standMode`               — iPad Music-Stand Read-Lock (`standLocked`)
//                                              with touch HUD + Bluetooth page-turner
//                                              pedal (`PageDown` / `PageUp`).
// ============================================================================

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const STD_TUNING = [64, 59, 55, 50, 45, 40];

let _defaultHost = null;
let _stylesInjected = false;

function uClamp(n, lo, hi){ return Math.max(lo, Math.min(hi, n)); }
function uEsc(s){
 return String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function midiToNoteName(midi){
 const m = Math.round(midi);
 const pc = ((m % 12) + 12) % 12;
 const oct = Math.floor(m / 12) - 1;
 return NOTE_NAMES[pc] + oct;
}
function midiToFreq(midi, a4 = 440){
 return a4 * Math.pow(2, (midi - 69) / 12);
}
function freqToMidiFloat(freq, a4 = 440){
 return 69 + 12 * Math.log2(freq / a4);
}
function formatClock(sec){
 const s = Math.max(0, Math.floor(Number(sec) || 0));
 const m = Math.floor(s / 60);
 const r = s % 60;
 return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}
function safeFilename(name){
 return String(name || 'genmu').replace(/[\\/:*?"<>|]/g, '_').trim() || 'genmu';
}
function resolveCaposAt(source, barIdx = 0, tick = 0){
 if(typeof effectiveCapoAt === 'function') return effectiveCapoAt(source, barIdx, tick);
 let cur = Array.isArray(source?.capos) && source.capos.length === 6
  ? source.capos.map(v => uClamp(Math.round(+v || 0), 0, 14))
  : Array(6).fill(uClamp(Math.round(source?.capo ?? 0), 0, 14));
 const bars = source?.bars || [];
 const lim = Math.min(Math.max(0, barIdx | 0), bars.length - 1);
 for(let k = 0; k <= lim; k++){
  const bar = bars[k];
  const changes = [[0, bar?.capo], ...(bar?.capoChanges || [])];
  for(const [at, bc] of changes){
   if(bc == null || (k === lim && at > tick)) continue;
   cur = Array.isArray(bc) && bc.length === 6
    ? bc.map(v => uClamp(Math.round(+v || 0), 0, 14))
    : Array(6).fill(uClamp(Math.round(+bc || 0), 0, 14));
  }
 }
 return cur;
}
function isUniformCapoList(capos){
 if(typeof isUniformCapo === 'function') return isUniformCapo(capos);
 return !Array.isArray(capos) || capos.length !== 6 || capos.every(v => v === capos[0]);
}
function formatCapoText(capos, opts = {}){
 if(typeof formatCapoLabel === 'function') return formatCapoLabel(capos, opts);
 const arr = Array.isArray(capos) && capos.length === 6 ? capos : Array(6).fill(uClamp(Math.round(+capos || 0), 0, 14));
 if(isUniformCapoList(arr)) return arr[0] > 0 ? `Capo ${arr[0]}` : '';
 return (opts.en ? 'Spider C' : '蜘蛛 C') + Math.max(...arr);
}

// ----------------------------------------------------------------------------
// Host Adapter (works with explicit host OR Genmu globals seamlessly)
// ----------------------------------------------------------------------------
function normalizeHost(raw){
 const h = raw || _defaultHost || {};
 const dom = typeof document !== 'undefined' ? document : null;
 const byId = id => dom ? dom.getElementById(id) : null;

 return {
  _raw: h,
  getProject(){
   if(typeof h.getProject === 'function') return h.getProject();
   if(typeof project !== 'undefined') return project;
   return global.project || null;
  },
  getActiveTrack(){
   if(typeof h.getActiveTrack === 'function') return h.getActiveTrack();
   const p = this.getProject();
   if(!p) return null;
   if(typeof activeTrackOf === 'function') return activeTrackOf(p);
   if(Array.isArray(p.tracks) && p.tracks.length){
    const idx = Number.isInteger(p.activeTrack) ? uClamp(p.activeTrack, 0, p.tracks.length - 1) : 0;
    return p.tracks[idx];
   }
   return p;
  },
  getTiming(){
   if(typeof h.getTiming === 'function') return h.getTiming();
   if(typeof tm !== 'undefined' && tm) return tm;
   const p = this.getProject();
   if(p && typeof timing === 'function') return timing(p);
   return buildFallbackTiming(p);
  },
  getPos(){
   if(typeof h.getPos === 'function') return h.getPos();
   if(typeof pos !== 'undefined' && pos) return pos;
   return { i: 0, x: 0, s: 0 };
  },
  previewNote(s, f = 0, source){
   if(typeof h.previewNote === 'function'){ h.previewNote(s, f, source); return; }
   if(typeof previewNote === 'function'){ previewNote(s, f, source); return; }
   // Minimal fallback tone if completely standalone without wood228
   const p = this.getProject();
   const tr = this.getActiveTrack();
   const tuning = (Array.isArray(tr?.tuning) && tr.tuning.length === 6) ? tr.tuning : (p?.tuning || STD_TUNING);
   const barCapos = resolveCaposAt(tr || p, this.getPos()?.i || 0);
   const midi = (tuning[s] ?? STD_TUNING[s]) + (barCapos[s] || 0) + f;
   playFallbackPluck(midiToFreq(midi));
  },
  notify(msg){
   if(typeof h.notify === 'function'){ h.notify(msg); return; }
   if(typeof notify === 'function'){ notify(msg); return; }
   const el = byId('toast');
   if(el){ el.textContent = msg; }
  },
  isPlaying(){
   if(typeof h.isPlaying === 'function') return !!h.isPlaying();
   if(typeof running !== 'undefined') return !!running;
   return !!(dom && dom.body.classList.contains('playingNow'));
  },
  isLooping(){
   if(typeof h.isLooping === 'function') return !!h.isLooping();
   if(typeof loop !== 'undefined') return !!loop;
   return !!byId('loop')?.classList.contains('on');
  },
  togglePlay(){
   if(typeof h.togglePlay === 'function'){ h.togglePlay(); return; }
   if(typeof toggle === 'function'){ toggle(); return; }
   byId('play')?.click();
  },
  start(from){
   if(typeof h.start === 'function'){ h.start(from); return; }
   if(typeof start === 'function'){ start(from); return; }
   if(!this.isPlaying()) byId('play')?.click();
  },
  halt(){
   if(typeof h.halt === 'function'){ h.halt(); return; }
   if(typeof halt === 'function'){ halt(); return; }
   if(this.isPlaying()) byId('play')?.click();
  },
  toggleLoop(){
   if(typeof h.toggleLoop === 'function'){ h.toggleLoop(); return; }
   byId('loop')?.click();
  },
  getPlaybackTime(){
   if(typeof h.getPlaybackTime === 'function') return h.getPlaybackTime();
   if(typeof running !== 'undefined' && running && typeof audio !== 'undefined' && audio && typeof zero !== 'undefined' && Number.isFinite(zero)){
    return Math.max(0, audio.currentTime - zero);
   }
   if(typeof paused !== 'undefined' && paused != null) return Math.max(0, paused);
   if(typeof nowAt === 'function') return Math.max(0, nowAt());
   return 0;
  },
  getSpeedRatio(){
   if(typeof h.getSpeedRatio === 'function') return h.getSpeedRatio();
   const p = this.getProject();
   if(p && p.bpm && p.base) return uClamp(p.bpm / p.base, 0.25, 4);
   return 1;
  },
  ensureAudioContext(){
   if(typeof h.ensureAudioContext === 'function') return h.ensureAudioContext();
   if(typeof context === 'function') return context();
   if(typeof audio !== 'undefined' && audio) return audio;
   return null;
  },
  getAudioContext(){
   if(typeof h.getAudioContext === 'function') return h.getAudioContext();
   if(typeof audio !== 'undefined' && audio) return audio;
   return null;
  },
  getAudioTapNode(){
   if(typeof h.getAudioTapNode === 'function') return h.getAudioTapNode();
   if(typeof preview !== 'undefined' && preview?.out) return preview.out;
   return null;
  },
  setGenmuMuted(muted){
   if(typeof h.setGenmuMuted === 'function'){ h.setGenmuMuted(!!muted); return; }
   if(typeof setPreviewMuted === 'function') setPreviewMuted(!!muted);
  },
  saveFile(blob, name){
   if(typeof h.saveFile === 'function'){ h.saveFile(blob, name); return; }
   if(typeof saveFile === 'function'){ saveFile(blob, name); return; }
   const url = URL.createObjectURL(blob);
   const a = document.createElement('a');
   a.href = url;
   a.download = safeFilename(name);
   document.body.append(a);
   a.click();
   a.remove();
   setTimeout(() => URL.revokeObjectURL(url), 60000);
  },
 };
}

function buildFallbackTiming(p){
 const bars = [];
 let time = 0, tick = 0;
 const bpm = p?.bpm || p?.base || 86;
 const base = p?.base || bpm;
 let rate = 60 / (bpm * 960);
 const pieces = [];
 for(const b of p?.bars || []){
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
  if(!pieces.length) return 0;
  let l = 0, h = pieces.length;
  while(l + 1 < h){
   const j = (l + h) >> 1;
   if(pieces[j].tick <= t) l = j; else h = j;
  }
  const o = pieces[l];
  return o.time + (t - o.tick) * o.rate;
 }
 return { time, bars, at };
}

function playFallbackPluck(freq){
 if(typeof AudioContext === 'undefined' && typeof webkitAudioContext === 'undefined') return;
 try{
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0.001, ctx.currentTime);
  g.gain.linearRampToValueAtTime(0.24, ctx.currentTime + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0005, ctx.currentTime + 1.35);
  osc.connect(g);
  g.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 1.4);
  osc.onended = () => { try{ ctx.close(); }catch{} };
 }catch{}
}

// ----------------------------------------------------------------------------
// Scoped Styles
// ----------------------------------------------------------------------------
function ensureStyles(){
 if(_stylesInjected || typeof document === 'undefined') return;
 if(document.getElementById('studio-tools-style')){ _stylesInjected = true; return; }
 _stylesInjected = true;
 const st = document.createElement('style');
 st.id = 'studio-tools-style';
 st.textContent = `
/* Modal Backdrop & Shell */
.st-backdrop{position:fixed;inset:0;z-index:9200;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(10,12,15,.56)}
html[data-ui-theme="light"] .st-backdrop{background:rgba(15,23,42,.38)}
.st-modal{position:relative;display:flex;flex-direction:column;width:min(660px,96vw);max-height:92vh;overflow:hidden;border-radius:8px;border:1px solid var(--ui-border-strong,#434b55);background:var(--ui-panel,#1c2024);color:var(--ui-text,#eef1f4);box-shadow:0 16px 40px rgba(0,0,0,.46)}
.st-modal.st-wide{width:min(1120px,96vw)}
.st-head{display:flex;align-items:center;gap:10px;padding:11px 16px;border-bottom:1px solid var(--ui-border,#323840);background:var(--ui-panel-alt,#181c20)}
.st-head h3{margin:0;font-size:15px;font-weight:650;letter-spacing:.15px}
.st-sub{font-size:12px;color:var(--ui-text-secondary,#98a3ad);font-family:var(--mono,Consolas,monospace)}
.st-close{margin-left:auto;width:28px;height:28px;padding:0;border-radius:6px;border:1px solid transparent;background:transparent;color:var(--ui-text-secondary,#98a3ad);font-size:18px;line-height:1;cursor:pointer}
.st-close:hover{background:var(--ui-hover,rgba(255,255,255,.08));color:var(--ui-text,#fff)}
.st-body{padding:14px 16px;overflow:auto;display:flex;flex-direction:column;gap:12px}

/* Tuner */
.st-tuner-top{display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:space-between;padding:8px 10px;border-radius:6px;background:var(--ui-panel-alt,#181c20);border:1px solid var(--ui-border,#323840)}
.st-pill{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:4px;border:1px solid var(--ui-border,#323840);background:var(--ui-elevated,#252a30);color:var(--ui-text,#eef1f4);font-size:12px;cursor:pointer;transition:background-color .1s ease,border-color .1s ease,color .1s ease}
.st-pill.on{border-color:var(--ui-accent-border,rgba(245,166,66,.5));background:var(--ui-accent-soft,rgba(245,166,66,.16));color:var(--ui-accent,#f5a642)}
.st-pill.sig{border-color:rgba(16,185,129,.48);background:rgba(16,185,129,.14);color:#10b981}
.st-meter-card{display:flex;flex-direction:column;align-items:center;gap:9px;padding:14px 14px 12px;border-radius:6px;border:1px solid var(--ui-border,#323840);background:var(--ui-canvas,#14171a)}
.st-meter-card.in-tune{border-color:var(--ui-signal,#10b981);background:rgba(16,185,129,.06);box-shadow:none}
.st-readout-row{display:flex;align-items:baseline;justify-content:center;gap:14px;flex-wrap:wrap}
.st-note-big{font:700 42px/1 var(--mono,Consolas,monospace);letter-spacing:-1px;color:var(--ui-text,#eef1f4);min-width:88px;text-align:center}
.st-meter-card.in-tune .st-note-big{color:#10b981}
.st-freq-col{display:flex;flex-direction:column;gap:3px;min-width:126px}
.st-hz{font:600 13.5px var(--mono,Consolas,monospace);color:var(--ui-text-secondary,#98a3ad)}
.st-cents-num{font:700 14.5px var(--mono,Consolas,monospace);color:var(--ui-accent,#f5a642)}
.st-meter-card.in-tune .st-cents-num{color:#10b981}
.st-hint-badge{font-size:12px;font-weight:600;padding:2px 8px;border-radius:4px;background:var(--ui-elevated,#252a30);color:var(--ui-text-secondary,#98a3ad)}
.st-meter-card.in-tune .st-hint-badge{background:rgba(16,185,129,.16);color:#10b981}
.st-gauge-wrap{width:100%;max-width:520px}
.st-gauge-svg{width:100%;height:76px;display:block}
.st-mic-bar{display:flex;align-items:center;gap:10px;width:100%;max-width:520px}
.st-lvl-track{flex:1;height:5px;border-radius:3px;background:var(--ui-elevated,#252a30);overflow:hidden}
.st-lvl-fill{height:100%;width:0%;background:var(--ui-signal,#10b981);transition:width 60ms linear}
.st-pegs{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:7px}
.st-peg{display:flex;flex-direction:column;align-items:center;gap:2px;padding:8px 6px;border-radius:6px;border:1px solid var(--ui-border,#323840);background:var(--ui-elevated,#252a30);color:var(--ui-text,#eef1f4);cursor:pointer;height:auto;transition:border-color .1s ease,background-color .1s ease}
.st-peg:hover{border-color:var(--ui-accent,#f5a642);background:var(--ui-elevated-hover,#2e343c)}
.st-peg:active{transform:translateY(0.5px)}
.st-peg.active{border-color:var(--ui-accent,#f5a642);background:var(--ui-accent-soft,rgba(245,166,66,.16))}
.st-peg.locked{box-shadow:0 0 0 2px var(--ui-accent,#f5a642)}
.st-peg.tuned{border-color:#10b981;background:rgba(16,185,129,.14)}
.st-peg-str{font-size:11px;color:var(--ui-text-secondary,#98a3ad)}
.st-peg-note{font:700 17px/1.1 var(--mono,Consolas,monospace)}
.st-peg-hz{font:500 10.5px var(--mono,Consolas,monospace);color:var(--ui-text-muted,#7b8691)}
.st-err{padding:8px 11px;border-radius:6px;border:1px solid var(--ui-danger-border,rgba(248,113,113,.45));background:var(--ui-danger-soft,rgba(248,113,113,.14));color:var(--ui-danger,#f87171);font-size:12.5px}

/* Audio Sync Dock Bar */
.st-sync-bar{border:1px solid var(--ui-border,#323840);border-radius:6px;background:var(--ui-panel,#1c2024);color:var(--ui-text,#eef1f4);font-size:12.5px;overflow:hidden}
.st-sync-head{display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--ui-panel-alt,#181c20);cursor:pointer;user-select:none}
.st-sync-head strong{font-size:12.5px;font-weight:600}
.st-sync-status{font-size:11.5px;color:var(--ui-text-secondary,#98a3ad);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;font-family:var(--mono,Consolas,monospace)}
.st-sync-body{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;padding:8px 10px;border-top:1px solid var(--ui-border,#323840)}
.st-sync-bar.collapsed .st-sync-body{display:none}
.st-sync-group{display:inline-flex;align-items:center;gap:4px}
.st-sync-btn{height:27px;padding:0 8px;border-radius:6px;border:1px solid var(--ui-border,#323840);background:var(--ui-elevated,#252a30);color:var(--ui-text,#eef1f4);font-size:12px;cursor:pointer}
.st-sync-btn:hover{border-color:var(--ui-border-strong,#434b55);background:var(--ui-elevated-hover,#2e343c)}
.st-sync-btn.on{border-color:var(--ui-accent-border,rgba(245,166,66,.5));background:var(--ui-accent-soft,rgba(245,166,66,.16));color:var(--ui-accent,#f5a642);font-weight:600}
.st-sync-btn.danger:hover{border-color:var(--ui-danger-border,rgba(248,113,113,.5));color:var(--ui-danger,#f87171)}
.st-sync-offset{min-width:66px;text-align:center;font:600 12px var(--mono,Consolas,monospace);color:var(--ui-accent,#f5a642);cursor:pointer;padding:2px 6px;border-radius:4px;background:var(--ui-input,#101316);border:1px solid var(--ui-border,#323840)}
.st-sync-seg{display:inline-flex;padding:2px;border-radius:6px;background:var(--ui-input,#101316);border:1px solid var(--ui-border,#323840);gap:2px}
.st-sync-seg button{height:23px;padding:0 8px;border-radius:4px;border:none;background:transparent;color:var(--ui-text-secondary,#98a3ad);font-size:11.5px;cursor:pointer}
.st-sync-seg button.on{background:var(--ui-accent,#f5a642);color:var(--ui-accent-ink,#24190d);font-weight:600}
.st-sync-vol{width:76px}

/* Creator Studio */
.st-creator-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:space-between}
.st-creator-stage{position:relative;border-radius:6px;overflow:hidden;border:1px solid var(--ui-border-strong,#434b55);background:#0d1014;display:flex;align-items:center;justify-content:center}
.st-creator-stage canvas{width:100%;height:auto;display:block;max-height:60vh;object-fit:contain}
.st-rec-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#ef4444;animation:stPulse 1s infinite}
@keyframes stPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.82)}}
.st-btn-rec{background:#dc2626!important;color:#fff!important;border-color:#ef4444!important;font-weight:600}
.st-btn-rec:hover{background:#ef4444!important}
.st-check{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--ui-text-secondary,#98a3ad);cursor:pointer;user-select:none}

/* Music-Stand Read-Lock Floating Touch HUD */
#stStandHud{position:fixed;left:50%;bottom:54px;transform:translateX(-50%);z-index:9100;display:none;align-items:center;gap:8px;padding:8px 12px;border-radius:8px;border:1px solid var(--ui-border-strong,#434b55);background:var(--ui-panel,#1c2024);box-shadow:0 12px 32px rgba(0,0,0,.44);max-width:96vw}
html[data-ui-theme="light"] #stStandHud{background:#ffffff}
body.standLocked #stStandHud{display:flex}
#stStandHud button{min-width:50px;height:44px;padding:0 14px;border-radius:6px;border:1px solid var(--ui-border,#323840);background:var(--ui-elevated,#252a30);color:var(--ui-text,#eef1f4);font-size:13.5px;font-weight:600;touch-action:manipulation;cursor:pointer}
#stStandHud button.primary{background:var(--ui-accent,#f5a642);color:var(--ui-accent-ink,#24190d);border-color:transparent;min-width:78px}
#stStandHud button.on{border-color:var(--ui-accent,#f5a642);background:var(--ui-accent-soft,rgba(245,166,66,.2));color:var(--ui-accent,#f5a642)}
#stStandHud .st-stand-tag{font-size:11.5px;color:var(--ui-text-secondary,#98a3ad);padding:0 4px;white-space:nowrap}
@media(max-width:640px){.st-pegs{grid-template-columns:repeat(3,minmax(0,1fr))}#stStandHud{gap:6px;padding:7px 9px}#stStandHud button{height:40px;padding:0 10px;font-size:13px}#stStandHud .st-stand-tag{display:none}}
`;
 document.head.append(st);
}

// ============================================================================
// 1. Score-Aware Chromatic & Target-Tuning Guitar Tuner
// ============================================================================

/**
 * Pure YIN autocorrelation pitch detector (de Cheveigné & Kawahara 2002).
 * Detects fundamental frequencies in [minFreq, maxFreq] (default 55–1100 Hz).
 */
function detectPitchYIN(buf, sampleRate, opts = {}){
 const minFreq = opts.minFreq ?? 55;
 const maxFreq = opts.maxFreq ?? 1100;
 const threshold = opts.threshold ?? 0.15;
 const rmsGate = opts.rmsGate ?? 0.008;

 const n = buf?.length || 0;
 if(n < 256 || !sampleRate) return { freq: null, clarity: 0, rms: 0 };

 // RMS & DC-offset removal
 let mean = 0;
 for(let i = 0; i < n; i++) mean += buf[i];
 mean /= n;

 let sumSq = 0;
 for(let i = 0; i < n; i++){
  const v = buf[i] - mean;
  sumSq += v * v;
 }
 const rms = Math.sqrt(sumSq / n);
 if(rms < rmsGate) return { freq: null, clarity: 0, rms };

 const half = Math.floor(n / 2);
 // Allow a small search margin around [minFreq, maxFreq] so boundary notes
 // (e.g. A1 = 55 Hz slightly flat, or 1100 Hz slightly sharp) lock reliably.
 const tauMin = Math.max(2, Math.floor(sampleRate / (maxFreq * 1.04)));
 const tauMax = Math.min(half - 2, Math.ceil(sampleRate / (minFreq * 0.96)));
 if(tauMax <= tauMin) return { freq: null, clarity: 0, rms };

 // Difference function & Cumulative Mean Normalized Difference Function (CMNDF)
 const cmndf = new Float32Array(tauMax + 2);
 cmndf[0] = 1;
 let runningSum = 0;
 for(let tau = 1; tau <= tauMax + 1; tau++){
  let diff = 0;
  for(let j = 0; j < half; j++){
   const d = (buf[j] - mean) - (buf[j + tau] - mean);
   diff += d * d;
  }
  runningSum += diff;
  cmndf[tau] = runningSum > 0 ? (diff * tau) / runningSum : 1;
 }

 // Step 1: First dip below threshold (prevents octave errors)
 let bestTau = -1;
 for(let tau = tauMin; tau <= tauMax; tau++){
  if(cmndf[tau] < threshold){
   while(tau + 1 <= tauMax && cmndf[tau + 1] < cmndf[tau]) tau++;
   bestTau = tau;
   break;
  }
 }

 // Step 2: Soft fallback to global minimum if clean harmonic signal is slightly above 0.15
 if(bestTau < 0){
  let minVal = 0.28;
  for(let tau = tauMin; tau <= tauMax; tau++){
   if(cmndf[tau] < minVal && cmndf[tau] <= cmndf[tau - 1] && cmndf[tau] <= cmndf[tau + 1]){
    minVal = cmndf[tau];
    bestTau = tau;
   }
  }
 }

 if(bestTau < tauMin) return { freq: null, clarity: 0, rms };

 // Parabolic interpolation around bestTau for sub-sample precision (< 0.5 cent)
 const y0 = cmndf[bestTau - 1];
 const y1 = cmndf[bestTau];
 const y2 = cmndf[bestTau + 1];
 const denom = 2 * (y0 - 2 * y1 + y2);
 let betterTau = bestTau;
 if(Math.abs(denom) > 1e-12){
  const shift = (y0 - y2) / denom;
  if(Math.abs(shift) < 1) betterTau = bestTau + shift;
 }

 const freq = sampleRate / betterTau;
 if(!Number.isFinite(freq) || freq < minFreq * 0.97 || freq > maxFreq * 1.03){
  return { freq: null, clarity: 0, rms };
 }
 return { freq, clarity: uClamp(1 - y1, 0, 1), rms };
}

let _activeTunerClose = null;

function openTuner(rawHost){
 if(typeof document === 'undefined') return null;
 if(_activeTunerClose){ _activeTunerClose(); _activeTunerClose = null; }
 ensureStyles();

 const host = normalizeHost(rawHost);
 const proj = host.getProject();
 const track = host.getActiveTrack();
 const rawTuning = (Array.isArray(track?.tuning) && track.tuning.length === 6)
  ? [...track.tuning]
  : (Array.isArray(proj?.tuning) && proj.tuning.length === 6 ? [...proj.tuning] : [...STD_TUNING]);
 const curBarIdx = host.getPos()?.i || 0;
 const isActiveMirrored = track && proj && track.bars === proj.bars;
 const capoSource = isActiveMirrored
  ? { ...track, capo: proj.capo ?? track.capo ?? 0, capos: Array.isArray(proj.capos) ? proj.capos : (proj.capo ? undefined : track.capos) }
  : (track || proj);
 const activeCapos = resolveCaposAt(capoSource, curBarIdx);
 const hasCapo = activeCapos.some(c => c > 0);
 const isSpiderCapo = hasCapo && !isUniformCapoList(activeCapos);
 const isEn = typeof GenmuI18n !== 'undefined' && GenmuI18n?.getLang?.() === 'en';
 const capoCompactLabel = hasCapo ? formatCapoText(activeCapos, { en: isEn, compact: true }) : '';

 let applyCapo = hasCapo;
 let a4Hz = 440;
 let lockedString = -1; // -1 = auto nearest target string
 let micActive = false;
 let micStream = null;
 let micCtx = null;
 let micAnalyser = null;
 let micSource = null;
 let micBuf = null;
 let rafId = 0;
 let lastValidAt = 0;
 const recentFreqs = [];
 let smoothedCents = 0;

 function getTargets(){
  // String index 0 = 1st string (high e) .. 5 = 6th string (low E)
  return rawTuning.map((m, s) => {
   const strCapo = applyCapo ? (activeCapos[s] || 0) : 0;
   return {
    s,
    stringNo: s + 1,
    openMidi: m,
    capo: strCapo,
    targetMidi: m + strCapo,
    note: midiToNoteName(m + strCapo),
    freq: midiToFreq(m + strCapo, a4Hz),
   };
  });
 }

 function formatTuningSummary(){
  const lowToHigh = rawTuning.slice().reverse().map(midiToNoteName).join(' ');
  if(!hasCapo) return lowToHigh;
  const capoLabel = formatCapoText(activeCapos, { en: isEn });
  return capoLabel ? `${lowToHigh} · ${capoLabel}` : lowToHigh;
 }

 const backdrop = document.createElement('div');
 backdrop.className = 'st-backdrop';
 backdrop.id = 'stTunerBackdrop';
 backdrop.innerHTML = `
  <div class="st-modal" role="dialog" aria-modal="true" aria-label="${isEn ? 'Guitar Tuner' : '吉他调音器'}">
   <div class="st-head">
    <h3>${isEn ? 'Guitar Tuner' : '吉他调音器'}</h3>
    <span class="st-sub" id="stTunerTuning">${uEsc(formatTuningSummary())}</span>
    <button type="button" class="st-close" id="stTunerClose" aria-label="${isEn ? 'Close' : '关闭'}">×</button>
   </div>
   <div class="st-body">
    <div class="st-tuner-top">
     <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <button type="button" class="primary" id="stMicBtn">${isEn ? 'Start Mic' : '开启麦克风'}</button>
      <button type="button" class="st-pill" id="stArpBtn" title="${isEn ? 'Play reference tones from string 6 to 1' : '依次试听 6 弦到 1 弦参考音'}">${isEn ? 'Arpeggiate 6 Strings' : '依次听 6 弦'}</button>
      ${hasCapo ? `<button type="button" class="st-pill on" id="stCapoToggle" title="${isEn ? 'Toggle whether target pitches include capo' : '切换校音目标是否叠加变调夹'}">${isEn ? `With Capo · ${uEsc(capoCompactLabel)}` : `含变调夹 · ${uEsc(capoCompactLabel)}`}</button>` : ''}
     </div>
     <div style="display:flex;align-items:center;gap:6px">
      <span class="st-sub">A4</span>
      <select id="stA4Select" aria-label="${isEn ? 'Reference Pitch A4' : '标准音频率 A4'}" style="height:28px;font-size:12px;padding:0 6px;border-radius:6px">
       <option value="432">432 Hz</option>
       <option value="438">438 Hz</option>
       <option value="440" selected>440 Hz</option>
       <option value="442">442 Hz</option>
       <option value="444">444 Hz</option>
      </select>
     </div>
    </div>

    <div class="st-err" id="stTunerErr" hidden></div>

    <div class="st-meter-card" id="stMeterCard">
     <div class="st-readout-row">
      <div class="st-note-big" id="stDetectedNote">—</div>
      <div class="st-freq-col">
       <div class="st-hz" id="stDetectedHz">${isEn ? 'Waiting for signal…' : '等待信号…'}</div>
       <div class="st-cents-num" id="stDetectedCents">0.0 ¢</div>
      </div>
      <div class="st-hint-badge" id="stTuneHint">${isEn ? 'Click a peg for reference tone or start mic' : '点击弦钮听参考音，或开启麦克风'}</div>
     </div>

     <div class="st-gauge-wrap">
      <svg class="st-gauge-svg" viewBox="0 0 520 78" aria-label="${isEn ? 'Cents deviation meter (-50 to +50 cents)' : '音分偏差指示表 (-50 到 +50 音分)'}">
       <defs>
        <linearGradient id="stZoneGrad" x1="0" x2="1" y1="0" y2="0">
         <stop offset="0%" stop-color="#f87171" stop-opacity="0.22"/>
         <stop offset="38%" stop-color="#f5a642" stop-opacity="0.18"/>
         <stop offset="46%" stop-color="#10b981" stop-opacity="0.34"/>
         <stop offset="54%" stop-color="#10b981" stop-opacity="0.34"/>
         <stop offset="62%" stop-color="#f5a642" stop-opacity="0.18"/>
         <stop offset="100%" stop-color="#f87171" stop-opacity="0.22"/>
        </linearGradient>
       </defs>
       <rect x="20" y="24" width="480" height="22" rx="4" fill="url(#stZoneGrad)" stroke="currentColor" stroke-opacity="0.16"/>
       <!-- ±4 cent emerald sweet spot -->
       <rect x="240.8" y="22" width="38.4" height="26" rx="3" fill="#10b981" fill-opacity="0.24" stroke="#10b981" stroke-width="1.3"/>
       <!-- Scale ticks -->
       <g stroke="currentColor" stroke-opacity="0.45" stroke-width="1.2">
        <line x1="20" y1="20" x2="20" y2="50"/>
        <line x1="140" y1="22" x2="140" y2="48"/>
        <line x1="212" y1="24" x2="212" y2="46"/>
        <line x1="260" y1="15" x2="260" y2="54" stroke="#10b981" stroke-width="2" stroke-opacity="0.9"/>
        <line x1="308" y1="24" x2="308" y2="46"/>
        <line x1="380" y1="22" x2="380" y2="48"/>
        <line x1="500" y1="20" x2="500" y2="50"/>
       </g>
       <g fill="currentColor" fill-opacity="0.65" font-family="Consolas,monospace" font-size="11" text-anchor="middle">
        <text x="20" y="68">-50¢</text>
        <text x="140" y="68">-25¢</text>
        <text x="260" y="68" fill="#10b981" font-weight="700">0¢ (±4¢)</text>
        <text x="380" y="68">+25¢</text>
        <text x="500" y="68">+50¢</text>
       </g>
       <!-- Dynamic Needle -->
       <g id="stNeedle" transform="translate(260 0)">
        <polygon points="0,12 -7,24 7,24" fill="#f5a642" id="stNeedleHead"/>
        <line x1="0" y1="22" x2="0" y2="52" stroke="#f5a642" stroke-width="3.2" stroke-linecap="round" id="stNeedleStem"/>
       </g>
      </svg>
     </div>

     <div class="st-mic-bar">
      <span class="st-sub" id="stTargetInfo">${isEn ? 'Target string: Auto-detect nearest' : '目标弦：自动匹配最近琴弦'}</span>
      <div class="st-lvl-track" title="${isEn ? 'Microphone input level' : '麦克风输入电平'}"><div class="st-lvl-fill" id="stMicLvl"></div></div>
      <button type="button" class="st-pill" id="stUnlockBtn" hidden>${isEn ? 'Unlock' : '取消锁定'}</button>
     </div>
    </div>

    <div>
     <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
      <span class="st-sub">${isEn ? 'Click peg to audition reference tone, double-click to lock string' : '点击弦钮试听参考音，双击锁定单弦'}</span>
      <span class="st-sub" id="stLockLabel">${isEn ? 'Auto-match 6 strings' : '自动匹配 6 弦'}</span>
     </div>
     <div class="st-pegs" id="stPegs"></div>
    </div>
   </div>
  </div>
 `;

 document.body.append(backdrop);

 const micBtn = backdrop.querySelector('#stMicBtn');
 const arpBtn = backdrop.querySelector('#stArpBtn');
 const capoBtn = backdrop.querySelector('#stCapoToggle');
 const a4Select = backdrop.querySelector('#stA4Select');
 const errEl = backdrop.querySelector('#stTunerErr');
 const cardEl = backdrop.querySelector('#stMeterCard');
 const noteEl = backdrop.querySelector('#stDetectedNote');
 const hzEl = backdrop.querySelector('#stDetectedHz');
 const centsEl = backdrop.querySelector('#stDetectedCents');
 const hintEl = backdrop.querySelector('#stTuneHint');
 const needleG = backdrop.querySelector('#stNeedle');
 const needleHead = backdrop.querySelector('#stNeedleHead');
 const needleStem = backdrop.querySelector('#stNeedleStem');
 const targetInfoEl = backdrop.querySelector('#stTargetInfo');
 const micLvlEl = backdrop.querySelector('#stMicLvl');
 const unlockBtn = backdrop.querySelector('#stUnlockBtn');
 const lockLabelEl = backdrop.querySelector('#stLockLabel');
 const pegsEl = backdrop.querySelector('#stPegs');

 let arpTimers = [];
 function clearArpTimers(){
  for(const t of arpTimers) clearTimeout(t);
  arpTimers = [];
 }

 function showError(msg){
  if(!msg){ errEl.hidden = true; errEl.textContent = ''; return; }
  errEl.hidden = false;
  errEl.textContent = msg;
 }

 function renderPegs(activeStr = -1, tunedStr = -1){
  const targets = getTargets();
  // Display low-to-high (6弦 → 1弦) left to right, intuitive for guitarists
  const order = [5, 4, 3, 2, 1, 0];
  pegsEl.innerHTML = order.map(s => {
   const t = targets[s];
   const cls = ['st-peg'];
   if(s === activeStr) cls.push('active');
   if(s === lockedString) cls.push('locked');
   if(s === tunedStr) cls.push('tuned');
   const pegTag = isSpiderCapo && applyCapo && t.capo > 0
    ? (isEn ? `Str ${t.stringNo} · C${t.capo}` : `${t.stringNo} 弦 · C${t.capo}`)
    : (isEn ? `Str ${t.stringNo}` : `${t.stringNo} 弦`);
   return `<button type="button" class="${cls.join(' ')}" data-str="${s}" title="${isEn ? `Click to audition Str ${t.stringNo} (${t.note} · ${t.freq.toFixed(1)} Hz); double-click to lock` : `点击试听 ${t.stringNo} 弦 (${t.note} · ${t.freq.toFixed(1)} Hz)，双击锁定校音目标`}">
    <span class="st-peg-str">${uEsc(pegTag)}</span>
    <span class="st-peg-note">${uEsc(t.note)}</span>
    <span class="st-peg-hz">${t.freq.toFixed(1)} Hz</span>
   </button>`;
  }).join('');
  unlockBtn.hidden = lockedString < 0;
  if(lockedString >= 0){
   const t = targets[lockedString];
   lockLabelEl.textContent = isEn ? `Locked: Str ${t.stringNo} ${t.note}` : `已锁定：${t.stringNo} 弦 ${t.note}`;
  }else{
   lockLabelEl.textContent = isEn ? 'Auto-match 6 strings' : '自动匹配 6 弦';
  }
 }

 function setNeedle(cents, inTune){
  const clamped = uClamp(cents, -50, 50);
  const x = 260 + (clamped / 50) * 240;
  needleG.setAttribute('transform', `translate(${x.toFixed(1)} 0)`);
  const color = inTune ? '#10b981' : (Math.abs(cents) <= 15 ? '#f5a642' : '#f87171');
  needleHead.setAttribute('fill', color);
  needleStem.setAttribute('stroke', color);
  cardEl.classList.toggle('in-tune', !!inTune);
 }

 function playStringRef(s){
  const targets = getTargets();
  const t = targets[s];
  if(!t) return;
  // When user chose "不含变调夹", still honor open string via host.previewNote(s, 0)
  // if this string has no active capo offset, else play pure unclamped open frequency
  if(applyCapo || !(activeCapos[s] > 0)){
   host.previewNote(s, 0);
  }else{
   playFallbackPluck(t.freq);
  }
  renderPegs(s, -1);
  targetInfoEl.textContent = isEn ? `Reference: Str ${t.stringNo} ${t.note} (${t.freq.toFixed(1)} Hz)` : `参考音：${t.stringNo} 弦 ${t.note} (${t.freq.toFixed(1)} Hz)`;
 }

 pegsEl.addEventListener('click', ev => {
  const btn = ev.target.closest('[data-str]');
  if(!btn) return;
  playStringRef(Number(btn.dataset.str));
 });
 pegsEl.addEventListener('dblclick', ev => {
  const btn = ev.target.closest('[data-str]');
  if(!btn) return;
  const s = Number(btn.dataset.str);
  lockedString = lockedString === s ? -1 : s;
  renderPegs(s, -1);
 });
 unlockBtn.addEventListener('click', () => {
  lockedString = -1;
  renderPegs(-1, -1);
 });

 arpBtn.addEventListener('click', () => {
  clearArpTimers();
  [5, 4, 3, 2, 1, 0].forEach((s, idx) => {
   arpTimers.push(setTimeout(() => playStringRef(s), idx * 420));
  });
 });

 capoBtn?.addEventListener('click', () => {
  applyCapo = !applyCapo;
  capoBtn.classList.toggle('on', applyCapo);
  capoBtn.textContent = applyCapo
   ? (isEn ? `With Capo · ${capoCompactLabel}` : `含变调夹 · ${capoCompactLabel}`)
   : (isEn ? 'Open Pitch' : '空弦原调');
  renderPegs(-1, -1);
 });

 a4Select.addEventListener('change', () => {
  a4Hz = Number(a4Select.value) || 440;
  renderPegs(-1, -1);
 });

 function stopMic(){
  micActive = false;
  if(rafId){ cancelAnimationFrame(rafId); rafId = 0; }
  recentFreqs.length = 0;
  if(micSource){ try{ micSource.disconnect(); }catch{} micSource = null; }
  if(micAnalyser){ try{ micAnalyser.disconnect(); }catch{} micAnalyser = null; }
  if(micStream){
   try{ micStream.getTracks().forEach(tr => tr.stop()); }catch{}
   micStream = null;
  }
  if(micCtx){
   try{ micCtx.close(); }catch{}
   micCtx = null;
  }
  micBtn.textContent = isEn ? 'Start Mic' : '开启麦克风';
  micBtn.classList.add('primary');
  micBtn.classList.remove('st-btn-rec');
  micLvlEl.style.width = '0%';
 }

 function micLoop(){
  if(!micActive || !micAnalyser || !micBuf) return;
  micAnalyser.getFloatTimeDomainData(micBuf);
  const res = detectPitchYIN(micBuf, micCtx.sampleRate, { minFreq: 55, maxFreq: 1100 });
  const levelPct = uClamp(Math.round(Math.min(1, res.rms * 7.5) * 100), 0, 100);
  micLvlEl.style.width = levelPct + '%';

  const now = performance.now();
  if(res.freq){
   lastValidAt = now;
   recentFreqs.push(res.freq);
   if(recentFreqs.length > 5) recentFreqs.shift();
   // Median filter rejects single-frame octave jumps
   const sorted = recentFreqs.slice().sort((a, b) => a - b);
   const medFreq = sorted[Math.floor(sorted.length / 2)];

   const midiFloat = freqToMidiFloat(medFreq, a4Hz);
   const nearestMidi = Math.round(midiFloat);
   const detectedName = midiToNoteName(nearestMidi);

   const targets = getTargets();
   let target = targets[0];
   if(lockedString >= 0){
    target = targets[lockedString];
   }else{
    let bestDist = Infinity;
    for(const t of targets){
     const dist = Math.abs(midiFloat - t.targetMidi);
     if(dist < bestDist){ bestDist = dist; target = t; }
    }
   }

   // Use target string cents when within ±2.5 semitones of target, else chromatic cents
   const rawTargetCents = (midiFloat - target.targetMidi) * 100;
   const nearTarget = Math.abs(rawTargetCents) <= 250 || lockedString >= 0;
   const displayCents = nearTarget ? rawTargetCents : (midiFloat - nearestMidi) * 100;
   smoothedCents = smoothedCents * 0.55 + displayCents * 0.45;
   const inTune = nearTarget && Math.abs(smoothedCents) <= 4;

   noteEl.textContent = detectedName;
   hzEl.textContent = `${medFreq.toFixed(1)} Hz`;
   const sign = smoothedCents >= 0 ? '+' : '';
   centsEl.textContent = `${sign}${smoothedCents.toFixed(1)} ¢`;
   targetInfoEl.textContent = isEn ? `Nearest: Str ${target.stringNo} ${target.note} (${target.freq.toFixed(1)} Hz)` : `最近目标：${target.stringNo} 弦 ${target.note} (${target.freq.toFixed(1)} Hz)`;

   if(inTune){
    hintEl.textContent = isEn ? `Str ${target.stringNo} in tune` : `${target.stringNo} 弦已校准`;
   }else if(smoothedCents < -4){
    hintEl.textContent = isEn
     ? (smoothedCents < -50 ? `Very flat · Tighten Str ${target.stringNo} ↑` : 'Flat · Tighten ↑')
     : (smoothedCents < -50 ? `偏低较多 · 拧紧 ${target.stringNo} 弦 ↑` : `偏低 · 拧紧 ↑`);
   }else{
    hintEl.textContent = isEn
     ? (smoothedCents > 50 ? `Very sharp · Loosen Str ${target.stringNo} ↓` : 'Sharp · Loosen ↓')
     : (smoothedCents > 50 ? `偏高较多 · 放松 ${target.stringNo} 弦 ↓` : `偏高 · 放松 ↓`);
   }
   setNeedle(smoothedCents, inTune);
   renderPegs(target.s, inTune ? target.s : -1);
  }else if(now - lastValidAt > 1400){
   hintEl.textContent = isEn ? 'Pluck a single string…' : '请拨响单根琴弦…';
   cardEl.classList.remove('in-tune');
  }

  rafId = requestAnimationFrame(micLoop);
 }

 async function startMic(){
  showError('');
  if(!navigator?.mediaDevices?.getUserMedia){
   showError(isEn ? 'Microphone capture is unavailable in this environment (requires HTTPS or desktop app with media permissions). You can still click string pegs below for reference tones.' : '当前浏览器或运行环境不支持麦克风采集（需要 HTTPS 或本地桌面环境，且启用媒体设备权限）。您仍可点击下方弦钮听标准参考音。');
   return;
  }
  micBtn.disabled = true;
  micBtn.textContent = isEn ? 'Requesting Mic…' : '正在请求麦克风…';
  try{
   const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
     echoCancellation: false,
     noiseSuppression: false,
     autoGainControl: false,
    },
   });
   if(!document.body.contains(backdrop)){
    stream.getTracks().forEach(t => t.stop());
    return;
   }
   const AC = window.AudioContext || window.webkitAudioContext;
   const ctx = new AC();
   if(ctx.state === 'suspended') await ctx.resume();
   const source = ctx.createMediaStreamSource(stream);
   const analyser = ctx.createAnalyser();
   analyser.fftSize = 4096;
   analyser.smoothingTimeConstant = 0;
   source.connect(analyser);

   micStream = stream;
   micCtx = ctx;
   micSource = source;
   micAnalyser = analyser;
   micBuf = new Float32Array(analyser.fftSize);
   micActive = true;
   lastValidAt = performance.now();
   smoothedCents = 0;
   recentFreqs.length = 0;

   micBtn.textContent = isEn ? 'Stop Mic' : '停止麦克风';
   micBtn.classList.remove('primary');
   micBtn.classList.add('st-btn-rec');
   hintEl.textContent = isEn ? 'Mic active — pluck a single string' : '麦克风已开启，请拨响单根琴弦';
   rafId = requestAnimationFrame(micLoop);
  }catch(err){
   const name = err?.name || '';
   if(name === 'NotAllowedError' || name === 'PermissionDeniedError'){
    showError(isEn ? 'Microphone permission denied. Allow mic access in browser settings or click string pegs below for reference tones.' : '麦克风权限被拒绝。请在浏览器地址栏左侧允许麦克风访问后重试，或点击下方弦钮使用参考音校音。');
   }else if(name === 'NotFoundError' || name === 'DevicesNotFoundError'){
    showError(isEn ? 'No microphone device found. Connect a mic or click string pegs below for reference tones.' : '未检测到可用的麦克风设备。请连接麦克风后重试，或点击下方弦钮听标准音校音。');
   }else if(name === 'NotReadableError'){
    showError(isEn ? 'Microphone is currently in use by another application.' : '麦克风正被其他应用占用，无法读取音频输入。');
   }else{
    showError((isEn ? 'Failed to start microphone: ' : '无法启动麦克风：') + (err?.message || (isEn ? 'Unknown error' : '未知错误')));
   }
   stopMic();
  }finally{
   micBtn.disabled = false;
  }
 }

 micBtn.addEventListener('click', () => {
  if(micActive) stopMic();
  else startMic();
 });

 function close(){
  clearArpTimers();
  stopMic();
  document.removeEventListener('keydown', onKey, true);
  backdrop.remove();
  if(_activeTunerClose === close) _activeTunerClose = null;
 }
 function onKey(e){
  if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); close(); }
 }
 backdrop.querySelector('#stTunerClose').addEventListener('click', close);
 backdrop.addEventListener('click', e => { if(e.target === backdrop) close(); });
 document.addEventListener('keydown', onKey, true);

 _activeTunerClose = close;
 renderPegs(-1, -1);
 setNeedle(0, false);

 return { close, startMic, stopMic, playStringRef };
}

// ============================================================================
// 2. Original Audio Sync Reference Track (`StudioTools.audioSync`)
// ============================================================================
const _syncState = {
 audioEl: null,
 objectUrl: null,
 fileName: '',
 duration: 0,
 offsetMs: 0,    // -2000..+2000 ms (positive = audio starts earlier into track; target = scoreOrigSec + offsetMs/1000)
 volume: 80,     // 0..100
 mode: 'mix',    // 'mix' | 'ref' | 'genmu'
 rate: 1.0,
 playing: false,
 lastScoreSec: 0,
 lastSeekPerf: 0,
 delayTimer: null,
 host: null,
 mountedBars: new Set(),
};

function syncNowPerf(){
 return typeof performance !== 'undefined' && typeof performance.now === 'function'
  ? performance.now()
  : Date.now();
}

// Convert tempo-scaled score playback time (seconds at current BPM) to
// original-tempo backing audio position (seconds at base BPM) + alignment offset.
function scoreToOrigSec(scoreSec, speedRatio = _syncState.rate){
 const r = uClamp(Number(speedRatio) || 1, 0.25, 4.0);
 return Math.max(0, Number(scoreSec) || 0) * r;
}

function scoreToAudioSec(scoreSec, speedRatio = _syncState.rate){
 return scoreToOrigSec(scoreSec, speedRatio) + _syncState.offsetMs / 1000;
}

function ensureAudioElement(){
 if(_syncState.audioEl) return _syncState.audioEl;
 if(typeof Audio === 'undefined' && typeof document === 'undefined') return null;
 const el = typeof Audio !== 'undefined' ? new Audio() : document.createElement('audio');
 el.preload = 'auto';
 applyPitchPreservation(el);
 el.addEventListener('ended', () => {
  _syncState.playing = false;
  refreshSyncBars();
 });
 _syncState.audioEl = el;
 return el;
}

function applyPitchPreservation(el){
 if(!el) return;
 try{ el.preservesPitch = true; }catch{}
 try{ el.webkitPreservesPitch = true; }catch{}
 try{ el.mozPreservesPitch = true; }catch{}
}

function clearSyncDelay(){
 if(_syncState.delayTimer != null){
  clearTimeout(_syncState.delayTimer);
  _syncState.delayTimer = null;
 }
}

function applySyncMix(){
 const el = _syncState.audioEl;
 const mode = _syncState.mode;
 if(el){
  el.volume = uClamp(_syncState.volume / 100, 0, 1);
  el.muted = mode === 'genmu';
 }
 const host = normalizeHost(_syncState.host);
 // Only mute Genmu when audio is actually loaded and user selects 'ref'
 host.setGenmuMuted(hasAudio() && mode === 'ref');
}

function hasAudio(){
 return !!(_syncState.audioEl && _syncState.objectUrl);
}

function loadFile(file){
 if(!file) return Promise.reject(new Error('未选择音频文件'));
 const el = ensureAudioElement();
 if(!el) return Promise.reject(new Error('当前环境不支持原生音频播放'));

 clearSyncDelay();
 try{ el.pause(); }catch{}
 if(_syncState.objectUrl){
  try{ URL.revokeObjectURL(_syncState.objectUrl); }catch{}
 }

 const url = URL.createObjectURL(file);
 _syncState.objectUrl = url;
 _syncState.fileName = file.name || '原曲音频';
 _syncState.duration = 0;
 _syncState.playing = false;

 applyPitchPreservation(el);
 el.src = url;
 el.playbackRate = _syncState.rate;
 applySyncMix();
 refreshSyncBars();

 return new Promise((resolve, reject) => {
  const onLoaded = () => {
   cleanup();
   _syncState.duration = Number.isFinite(el.duration) ? el.duration : 0;
   applyPitchPreservation(el);
   applySyncMix();
   refreshSyncBars();
   resolve({ name: _syncState.fileName, duration: _syncState.duration });
  };
  const onErr = () => {
   cleanup();
   unload();
   const en = typeof GenmuI18n !== 'undefined' && GenmuI18n?.getLang?.() === 'en';
   reject(new Error(en
    ? 'Unable to decode selected audio file. Please use MP3 / WAV / M4A / OGG / FLAC.'
    : '无法解码所选音频文件，请使用 MP3 / WAV / M4A / OGG / FLAC 格式。'));
  };
  function cleanup(){
   el.removeEventListener('loadedmetadata', onLoaded);
   el.removeEventListener('error', onErr);
  }
  el.addEventListener('loadedmetadata', onLoaded, { once: true });
  el.addEventListener('error', onErr, { once: true });
  try{ el.load(); }catch{}
 });
}

function unload(){
 clearSyncDelay();
 if(_syncState.audioEl){
  try{ _syncState.audioEl.pause(); }catch{}
  try{ _syncState.audioEl.removeAttribute('src'); _syncState.audioEl.load(); }catch{}
 }
 if(_syncState.objectUrl){
  try{ URL.revokeObjectURL(_syncState.objectUrl); }catch{}
 }
 _syncState.objectUrl = null;
 _syncState.fileName = '';
 _syncState.duration = 0;
 _syncState.playing = false;
 _syncState.mode = 'mix';
 normalizeHost(_syncState.host).setGenmuMuted(false);
 refreshSyncBars();
}

function setRate(speedRatio){
 const r = uClamp(Number(speedRatio) || 1, 0.25, 4.0);
 _syncState.rate = r;
 const el = _syncState.audioEl;
 if(el){
  applyPitchPreservation(el);
  try{ el.playbackRate = r; }catch{}
 }
 return r;
}

function setOffsetMs(ms){
 const v = uClamp(Math.round(Number(ms) || 0), -2000, 2000);
 _syncState.offsetMs = v;
 if(hasAudio() && _syncState.playing){
  syncPlay(_syncState.lastScoreSec, _syncState.rate);
 }
 refreshSyncBars();
 return v;
}

function setVolume(vol){
 const v = uClamp(Math.round(Number(vol) || 0), 0, 100);
 _syncState.volume = v;
 applySyncMix();
 refreshSyncBars();
 return v;
}

function setMode(mode){
 if(!['mix', 'ref', 'genmu'].includes(mode)) return _syncState.mode;
 _syncState.mode = mode;
 applySyncMix();
 refreshSyncBars();
 return mode;
}

function syncPlay(scoreSec = 0, speedRatio = _syncState.rate){
 _syncState.lastScoreSec = Math.max(0, Number(scoreSec) || 0);
 setRate(speedRatio);
 if(!hasAudio()) return;

 const el = _syncState.audioEl;
 clearSyncDelay();
 _syncState.playing = true;
 applyPitchPreservation(el);
 applySyncMix();

 const targetSec = scoreToAudioSec(_syncState.lastScoreSec, _syncState.rate);
 _syncState.lastSeekPerf = syncNowPerf();
 if(targetSec < 0){
  try{ el.pause(); el.currentTime = 0; }catch{}
  const waitMs = Math.max(0, Math.round((-targetSec / _syncState.rate) * 1000));
  _syncState.delayTimer = setTimeout(() => {
   _syncState.delayTimer = null;
   if(!_syncState.playing || !hasAudio()) return;
   _syncState.lastSeekPerf = syncNowPerf();
   try{ el.currentTime = 0; }catch{}
   el.play()?.catch(() => {});
  }, waitMs);
  return;
 }

 if(_syncState.duration > 0 && targetSec >= _syncState.duration - 0.02){
  try{ el.pause(); }catch{}
  return;
 }

 try{ el.currentTime = Math.max(0, targetSec); }catch{}
 el.play()?.catch(() => {});
}

function syncPause(){
 clearSyncDelay();
 _syncState.playing = false;
 if(_syncState.audioEl){
  try{ _syncState.audioEl.pause(); }catch{}
 }
}

function syncSeek(scoreSec = 0, speedRatio = _syncState.rate){
 _syncState.lastScoreSec = Math.max(0, Number(scoreSec) || 0);
 setRate(speedRatio);
 if(!hasAudio()) return;
 if(_syncState.playing){
  syncPlay(_syncState.lastScoreSec, _syncState.rate);
  return;
 }
 const el = _syncState.audioEl;
 const targetSec = scoreToAudioSec(_syncState.lastScoreSec, _syncState.rate);
 const clamped = _syncState.duration > 0
  ? uClamp(targetSec, 0, Math.max(0, _syncState.duration - 0.01))
  : Math.max(0, targetSec);
 _syncState.lastSeekPerf = syncNowPerf();
 try{ el.currentTime = clamped; }catch{}
}

function syncTick(scoreSec, speedRatio){
 _syncState.lastScoreSec = Math.max(0, Number(scoreSec) || 0);
 if(!hasAudio() || !_syncState.playing || _syncState.delayTimer != null) return;
 if(speedRatio != null && Math.abs(speedRatio - _syncState.rate) > 0.005){
  setRate(speedRatio);
 }
 const el = _syncState.audioEl;
 const expected = scoreToAudioSec(_syncState.lastScoreSec, _syncState.rate);
 if(expected < 0){
  if(!el.paused){ try{ el.pause(); }catch{} }
  return;
 }
 if(_syncState.duration > 0 && expected >= _syncState.duration - 0.02){
  if(!el.paused){ try{ el.pause(); }catch{} }
  return;
 }
 if(el.seeking || el.paused) return;
 const nowPerf = syncNowPerf();
 // Brief settle cooldown after initial play or corrective seek avoids feedback loops
 if(nowPerf - _syncState.lastSeekPerf < 220) return;
 const driftTol = Math.max(0.11, 0.12 * _syncState.rate);
 if(Math.abs((el.currentTime || 0) - expected) > driftTol){
  _syncState.lastSeekPerf = nowPerf;
  try{ el.currentTime = expected; }catch{}
 }
}

function getSyncState(){
 return {
  loaded: hasAudio(),
  name: _syncState.fileName,
  duration: _syncState.duration,
  offsetMs: _syncState.offsetMs,
  volume: _syncState.volume,
  mode: _syncState.mode,
  rate: _syncState.rate,
  playing: _syncState.playing,
 };
}

function refreshSyncBars(){
 for(const entry of _syncState.mountedBars){
  if(!entry.root || !entry.root.isConnected){
   _syncState.mountedBars.delete(entry);
   continue;
  }
  entry.render();
 }
}

function mountBar(el, rawHost){
 if(!el || typeof document === 'undefined') return null;
 ensureStyles();
 if(rawHost) _syncState.host = rawHost;
 const host = normalizeHost(rawHost || _syncState.host);
 const enNow = () => typeof GenmuI18n !== 'undefined' && GenmuI18n?.getLang?.() === 'en';

 el.innerHTML = `
  <div class="st-sync-bar" data-st-sync-bar>
   <div class="st-sync-head" data-action="toggle" role="button" tabindex="0" aria-expanded="true">
    <span data-el="chev">▾</span>
    <strong data-el="title">对照音轨</strong>
    <span class="st-sync-status" data-el="status">未载入音频</span>
   </div>
   <div class="st-sync-body">
    <div class="st-sync-group">
     <button type="button" class="st-sync-btn" data-action="load" data-el="loadBtn">载入音频…</button>
     <input type="file" accept=".mp3,.wav,.m4a,.ogg,.aac,.flac,audio/*" hidden data-el="file"/>
    </div>
    <div class="st-sync-group" data-el="offsetGroup" title="对齐偏移（正值提前，负值延后，点击数字归零）">
     <span class="st-sub" data-el="offsetLbl">偏移</span>
     <button type="button" class="st-sync-btn" data-nudge="-50">-50</button>
     <button type="button" class="st-sync-btn" data-nudge="-10">-10</button>
     <button type="button" class="st-sync-offset" data-action="resetOffset" data-el="offset" title="点击归零">0 ms</button>
     <button type="button" class="st-sync-btn" data-nudge="10">+10</button>
     <button type="button" class="st-sync-btn" data-nudge="50">+50</button>
    </div>
    <div class="st-sync-seg" data-el="modeGroup" role="group" aria-label="监听模式">
     <button type="button" data-mode="mix" class="on">混合</button>
     <button type="button" data-mode="ref">仅对照</button>
     <button type="button" data-mode="genmu">仅弦木</button>
    </div>
    <div class="st-sync-group">
     <span class="st-sub" data-el="volLbl">音轨音量</span>
     <input type="range" min="0" max="100" value="80" class="st-sync-vol" data-el="vol" aria-label="对照音轨音量"/>
     <span class="st-sub" data-el="volText" style="min-width:34px">80%</span>
    </div>
    <button type="button" class="st-sync-btn danger" data-action="remove" data-el="remove" hidden>移除</button>
   </div>
  </div>
 `;

 const root = el.querySelector('[data-st-sync-bar]');
 const chevEl = root.querySelector('[data-el="chev"]');
 const headEl = root.querySelector('[data-action="toggle"]');
 const titleEl = root.querySelector('[data-el="title"]');
 const loadBtn = root.querySelector('[data-el="loadBtn"]');
 const offsetGroup = root.querySelector('[data-el="offsetGroup"]');
 const modeGroup = root.querySelector('[data-el="modeGroup"]');
 const offsetLbl = root.querySelector('[data-el="offsetLbl"]');
 const volLbl = root.querySelector('[data-el="volLbl"]');
 const statusEl = root.querySelector('[data-el="status"]');
 const fileInput = root.querySelector('[data-el="file"]');
 const offsetEl = root.querySelector('[data-el="offset"]');
 const volInput = root.querySelector('[data-el="vol"]');
 const volText = root.querySelector('[data-el="volText"]');
 const removeBtn = root.querySelector('[data-el="remove"]');
 const modeBtns = [...root.querySelectorAll('[data-mode]')];

 function render(){
  const en = enNow();
  if(titleEl) titleEl.textContent = en ? 'Audio Sync' : '对照音轨';
  if(loadBtn) loadBtn.textContent = en ? 'Load Audio…' : '载入音频…';
  if(offsetLbl) offsetLbl.textContent = en ? 'Offset' : '偏移';
  if(offsetGroup) offsetGroup.title = en ? 'Alignment offset (+ earlier, - later; click value to reset)' : '对齐偏移（正值提前，负值延后，点击数字归零）';
  if(offsetEl) offsetEl.title = en ? 'Click to reset to 0 ms' : '点击归零';
  if(modeGroup) modeGroup.setAttribute('aria-label', en ? 'Monitoring Mode' : '监听模式');
  if(volInput) volInput.setAttribute('aria-label', en ? 'Audio Sync Track Volume' : '对照音轨音量');
  if(volLbl) volLbl.textContent = en ? 'Track Vol' : '音轨音量';
  if(removeBtn) removeBtn.textContent = en ? 'Remove' : '移除';
  const modeNames = en ? { mix: 'Mix', ref: 'Ref Only', genmu: 'Genmu Only' } : { mix: '混合', ref: '仅对照', genmu: '仅弦木' };
  const loaded = hasAudio();
  if(loaded){
   const dur = _syncState.duration > 0 ? ` (${formatClock(_syncState.duration)})` : '';
   const modeLabel = modeNames[_syncState.mode] || modeNames.mix;
   statusEl.textContent = `${_syncState.fileName}${dur} · ${modeLabel} · ${_syncState.offsetMs >= 0 ? '+' : ''}${_syncState.offsetMs} ms`;
  }else{
   statusEl.textContent = en ? 'No audio loaded (MP3 / WAV / M4A / OGG / FLAC)' : '未载入音频（支持 MP3 / WAV / M4A / OGG / FLAC）';
  }
  offsetEl.textContent = `${_syncState.offsetMs >= 0 ? '+' : ''}${_syncState.offsetMs} ms`;
  volInput.value = String(_syncState.volume);
  volInput.style.setProperty('--v', _syncState.volume + '%');
  volText.textContent = _syncState.volume + '%';
  removeBtn.hidden = !loaded;
  for(const b of modeBtns){
   b.textContent = modeNames[b.dataset.mode] || b.textContent;
   b.classList.toggle('on', b.dataset.mode === _syncState.mode);
   b.setAttribute('aria-pressed', String(b.dataset.mode === _syncState.mode));
  }
 }

 function toggleCollapse(force){
  const collapsed = root.classList.toggle('collapsed', force);
  chevEl.textContent = collapsed ? '▸' : '▾';
  headEl.setAttribute('aria-expanded', String(!collapsed));
 }

 headEl.addEventListener('click', () => toggleCollapse());
 headEl.addEventListener('keydown', e => {
  if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); toggleCollapse(); }
 });

 root.querySelector('[data-action="load"]').addEventListener('click', () => fileInput.click());
 fileInput.addEventListener('change', async () => {
  const f = fileInput.files?.[0];
  fileInput.value = '';
  if(!f) return;
  try{
   const info = await loadFile(f);
   host.notify(enNow() ? `Loaded Audio Sync track: ${info.name}` : `已载入对照音轨：${info.name}`);
   if(host.isPlaying()){
    syncPlay(host.getPlaybackTime(), host.getSpeedRatio());
   }
  }catch(err){
   host.notify(err.message || (enNow() ? 'Failed to load audio file' : '音频载入失败'));
  }
 });

 root.querySelectorAll('[data-nudge]').forEach(btn => {
  btn.addEventListener('click', () => {
   setOffsetMs(_syncState.offsetMs + Number(btn.dataset.nudge));
  });
 });
 offsetEl.addEventListener('click', () => setOffsetMs(0));

 for(const b of modeBtns){
  b.addEventListener('click', () => setMode(b.dataset.mode));
 }

 volInput.addEventListener('input', () => setVolume(Number(volInput.value)));
 removeBtn.addEventListener('click', () => {
  unload();
  host.notify('已移除对照音轨');
 });

 const entry = { root, render, setCollapsed: toggleCollapse };
 _syncState.mountedBars.add(entry);
 render();
 return entry;
}

const audioSync = {
 loadFile,
 unload,
 hasAudio,
 setOffsetMs,
 setVolume,
 setMode,
 syncPlay,
 syncPause,
 syncSeek,
 syncTick,
 setRate,
 scoreToOrigSec,
 scoreToAudioSec,
 getState: getSyncState,
 mountBar,
 setHost(h){ _syncState.host = h; },
};

// ============================================================================
// 3. Follow-Along Recording Strip Mode
// ============================================================================
let _activeCreatorClose = null;

function buildCreatorTimeline(p, tm){
 const events = [];
 const barMarkers = [];
 if(!p || !Array.isArray(p.bars) || !p.bars.length){
  return { events, barMarkers, totalSec: 4, tuning: [...STD_TUNING], capos: [0, 0, 0, 0, 0, 0] };
 }
 const tr = (typeof activeTrackOf === 'function') ? activeTrackOf(p)
  : (Array.isArray(p.tracks) && p.tracks.length ? p.tracks[uClamp(p.activeTrack || 0, 0, p.tracks.length - 1)] : p);
 const tuning = (Array.isArray(tr?.tuning) && tr.tuning.length === 6) ? tr.tuning : (p.tuning || STD_TUNING);
 const capoSource = tr?.bars === p.bars ? p : (tr || p);
 const initCapos = typeof baseCaposOf === 'function' ? baseCaposOf(capoSource) : resolveCaposAt(capoSource, 0);
 const clock = tm || buildFallbackTiming(p);

 for(let i = 0; i < p.bars.length; i++){
  const b = p.bars[i];
  const barCapos = resolveCaposAt(capoSource, i);
  const changes = (b.capoChanges || []).filter(([x]) => x > 0).map(([x]) => ({
   x, time: clock.at(clock.bars[i].tick + x), capos: resolveCaposAt(capoSource, i, x),
  }));
  const barStart = clock.bars[i]?.time ?? 0;
  const barEnd = clock.bars[i + 1]?.time ?? clock.time;
  barMarkers.push({
   bar: i,
   time: barStart,
   endTime: barEnd,
   chord: b.name || '',
   section: b.section || '',
   capos: barCapos,
   changes,
   n: b.n || 4,
   d: b.d || 4,
  });

  const beatUnit = 3840 / (b.d || 4);
  const beats = Math.max(1, Math.round(b.n || 4));
  const beatTimes = [];
  for(let k = 0; k < beats; k++){
   beatTimes.push(clock.at(clock.bars[i].tick + k * beatUnit));
  }
  barMarkers[barMarkers.length - 1].beatTimes = beatTimes;

  const colKeys = Object.keys(b.cols || {}).map(Number).sort((a, z) => a - z);
  let nextChange = 0, noteCapos = barCapos;
  for(const x of colKeys){
   while(nextChange < changes.length && changes[nextChange].x <= x) noteCapos = changes[nextChange++].capos;
   const c = b.cols[x];
   if(!c || !Array.isArray(c.f) || !c.f.some(v => v != null)) continue;
   const t = clock.at(clock.bars[i].tick + x);
   const notes = [];
   const techs = new Set();
   const en = typeof GenmuI18n !== 'undefined' && GenmuI18n?.getLang?.() === 'en';
   if(c.am) techs.add(c.mode === 'down' ? 'AM↓' : 'AM');
   else if(c.thumb) techs.add('TA');
   else if(c.tapH) techs.add('T.H.');
   else if(c.boardSlap) techs.add(en ? 'Slap' : '板拍');
   else if(c.roll) techs.add(en ? 'Ras.' : '轮扫');
   else if(c.mode === 'down') techs.add('↓');
   else if(c.mode === 'up') techs.add('↑');
   else if(c.mode === 'mute') techs.add('P.M.');

   for(let s = 0; s < 6; s++){
    const f = c.f[s];
    if(f == null) continue;
    const fx = c.fx?.[s] || {};
    const midi = fx.pitch != null ? fx.pitch : (tuning[s] + (noteCapos[s] || 0) + f);
    if(fx.link === 'hammer') techs.add('H');
    if(fx.link === 'pull') techs.add('P');
    if(fx.slide) techs.add('S');
    if(fx.vib || fx.neckVib) techs.add('∿');
    if(fx.harmonicType === 1) techs.add('N.H.');
    if(fx.harmonicType === 2) techs.add('A.H.');
    notes.push({
     s,
     f,
     dead: !!fx.dead,
     harm: fx.pitch != null,
     mute: c.mode === 'mute' || !!fx.mute,
     label: fx.dead ? '×' : (fx.touch != null ? `${fx.touch}◇` : (fx.pitch != null ? `${f}◇` : String(f))),
     noteName: fx.dead ? '' : midiToNoteName(midi),
    });
   }
   events.push({
    bar: i,
    x,
    time: t,
    chord: b.name || '',
    notes,
    tech: [...techs].slice(0, 3).join(' '),
    hit: (b.hits || []).find(h => h[0] === x)?.[2] || '',
   });
  }

  for(const h of b.hits || []){
   if(b.cols?.[h[0]]) continue;
   const t = clock.at(clock.bars[i].tick + h[0]);
   events.push({
    bar: i,
    x: h[0],
    time: t,
    chord: b.name || '',
    notes: [],
    tech: h[2] === 'pm' ? 'PM' : h[2] === 'slap' ? '拍弦' : h[2] === 'tap' ? '敲板' : '拍箱',
    hit: h[2] || 'body',
   });
  }
 }

 events.sort((a, b) => a.time - b.time);
 return { events, barMarkers, totalSec: Math.max(1, clock.time || 4), tuning, capos: initCapos };
}

function pickRecorderMime(){
 if(typeof MediaRecorder === 'undefined') return '';
 const candidates = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
 ];
 for(const m of candidates){
  try{
   if(typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m)) return m;
  }catch{}
 }
 return '';
}

function openCreatorStudio(rawHost){
 if(typeof document === 'undefined') return null;
 if(_activeCreatorClose && !_activeCreatorClose()) return null;
 ensureStyles();

 const host = normalizeHost(rawHost);
 const proj = host.getProject();
 const tmObj = host.getTiming();
 const timeline = buildCreatorTimeline(proj, tmObj);
 // Keep the neck scale fixed across frames, including high-position passages.
 let frets = 15;
 for(const ev of timeline.events) for(const note of ev.notes) frets = Math.max(frets, note.f);

 let bgMode = 'dark'; // 'white' | 'chroma-green' | 'dark'
 let layoutPreset = 'bar'; // 'bar' (1280x420 lower-third) | 'full' (1280x720)
 let pxPerSec = 190;
 let previewPlaying = false;
 let previewOriginPerf = 0;
 let previewOriginScore = host.getPlaybackTime();
 let curTime = previewOriginScore;
 let rafId = 0;

 // Recording state
 let recorder = null;
 let recStartPerf = 0;
 let recTapNode = null;
 let recMediaDest = null;
 let recStream = null;
 let isRecording = false;

 const isEn = typeof GenmuI18n !== 'undefined' && GenmuI18n?.getLang?.() === 'en';
 const backdrop = document.createElement('div');
 backdrop.className = 'st-backdrop';
 backdrop.id = 'stCreatorBackdrop';
 backdrop.innerHTML = `
  <div class="st-modal st-wide" role="dialog" aria-modal="true" aria-label="${isEn ? 'Creator Video Strip' : '录屏谱条'}">
   <div class="st-head">
    <h3>${isEn ? 'Creator Video Strip' : '录屏谱条'}</h3>
    <span class="st-sub">${uEsc(proj?.title || (isEn ? 'Untitled Score' : '未命名曲谱'))}</span>
    <button type="button" class="st-close" id="stCreatorClose" aria-label="${isEn ? 'Close' : '关闭'}">×</button>
   </div>
   <div class="st-body">
    <div class="st-creator-bar">
     <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <button type="button" class="primary" id="stCrPlay">${isEn ? 'Play Preview' : '播放预览'}</button>
      <button type="button" class="st-pill" id="stCrRestart">${isEn ? 'Restart' : '回到开头'}</button>
      <button type="button" class="st-pill st-btn-rec" id="stCrRec">${isEn ? '● Record .webm' : '● 开始录制 .webm'}</button>
      <span class="st-sub" id="stCrRecTime" hidden><i class="st-rec-dot"></i> ${isEn ? 'REC' : '录制中'} <span id="stCrRecClock">00:00</span></span>
     </div>
     <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <div class="st-sync-seg" id="stCrBgSeg" role="group" aria-label="${isEn ? 'Background mode' : '背景模式'}">
       <button type="button" data-bg="dark" class="on">${isEn ? 'Dark BG' : '深色底'}</button>
       <button type="button" data-bg="white">${isEn ? 'White BG' : '白色底'}</button>
       <button type="button" data-bg="chroma-green">${isEn ? 'Chroma Green #00B140' : '绿幕 #00B140'}</button>
      </div>
      <div class="st-sync-seg" id="stCrSizeSeg" role="group" aria-label="${isEn ? 'Aspect ratio' : '画幅比例'}">
       <button type="button" data-sz="bar" class="on">${isEn ? 'Bar 1280×420' : '底栏 1280×420'}</button>
       <button type="button" data-sz="full">${isEn ? 'Full 1280×720' : '全幅 1280×720'}</button>
      </div>
     </div>
    </div>

    <div class="st-creator-stage">
     <canvas id="stCreatorCanvas" width="1280" height="420"></canvas>
    </div>

    <div class="st-creator-bar">
     <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
      <label class="st-check"><input type="checkbox" id="stCrWithAudio" checked/> ${isEn ? 'Record Genmu Audio' : '同步录制弦木音频'}</label>
      <label class="st-check"><input type="checkbox" id="stCrAutoPlay" checked/> ${isEn ? 'Auto-Play on Record' : '开始录制时自动播放'}</label>
      <label class="st-check">${isEn ? 'Scroll Speed' : '卷动速度'} <input type="range" id="stCrSpeed" min="110" max="320" value="190" style="width:90px"/></label>
     </div>
     <span class="st-sub" id="stCrStatus">${isEn ? 'Ready · 30 fps WebM Recording' : '就绪 · 30 fps WebM 录制'}</span>
    </div>
   </div>
  </div>
 `;

 document.body.append(backdrop);

 const canvas = backdrop.querySelector('#stCreatorCanvas');
 const ctx2d = canvas.getContext('2d');
 const playBtn = backdrop.querySelector('#stCrPlay');
 const restartBtn = backdrop.querySelector('#stCrRestart');
 const recBtn = backdrop.querySelector('#stCrRec');
 const recTimeEl = backdrop.querySelector('#stCrRecTime');
 const recClockEl = backdrop.querySelector('#stCrRecClock');
 const statusEl = backdrop.querySelector('#stCrStatus');
 const withAudioChk = backdrop.querySelector('#stCrWithAudio');
 const autoPlayChk = backdrop.querySelector('#stCrAutoPlay');
 const speedSlider = backdrop.querySelector('#stCrSpeed');

 function getPalette(){
  if(bgMode === 'white'){
   return {
    bg: '#ffffff',
    cardBg: '#f4f6f9',
    cardBorder: '#d2dae3',
    ink: '#15191f',
    muted: '#5e6875',
    staff: '#9aa4b0',
    barline: '#2e3540',
    accent: '#c97416',
    teal: '#0f766e',
    playhead: '#e11d48',
    pillBg: '#ffffff',
    activeFill: '#f59e0b',
    activeInk: '#1c1205',
    fretBoardBg: '#241a15',
   };
  }
  if(bgMode === 'chroma-green'){
   return {
    bg: '#00b140',
    cardBg: 'rgba(14,18,22,0.88)',
    cardBorder: 'rgba(255,255,255,0.22)',
    ink: '#ffffff',
    muted: '#c4d0da',
    staff: 'rgba(255,255,255,0.45)',
    barline: 'rgba(255,255,255,0.85)',
    accent: '#ffbe6d',
    teal: '#5eead4',
    playhead: '#fde047',
    pillBg: '#12161c',
    activeFill: '#fde047',
    activeInk: '#171204',
    fretBoardBg: 'rgba(24,18,14,0.92)',
   };
  }
  return {
   bg: '#12151a',
   cardBg: '#1b2027',
   cardBorder: '#313844',
   ink: '#f3f1e9',
   muted: '#96a1ad',
   staff: '#46505c',
   barline: '#838e9b',
   accent: '#ffbe6d',
   teal: '#4fd1a5',
   playhead: '#ffbe6d',
   pillBg: '#1b2027',
   activeFill: '#ffbe6d',
   activeInk: '#1f1509',
   fretBoardBg: '#241c17',
  };
 }

 function drawRoundedRect(c, x, y, w, h, r){
  c.beginPath();
  c.roundRect ? c.roundRect(x, y, w, h, r) : c.rect(x, y, w, h);
 }

 function findActiveEvent(t){
  let active = null;
  for(const ev of timeline.events){
   if(ev.time <= t + 0.001) active = ev;
   else break;
  }
  if(active && t - active.time > 1.8) return null;
  return active;
 }

 function findActiveBar(t){
  let b = timeline.barMarkers[0] || null;
  for(const m of timeline.barMarkers){
   if(m.time <= t + 0.001) b = m;
   else break;
  }
  return b;
 }

 function drawFrame(t){
  const W = canvas.width;
  const H = canvas.height;
  const pal = getPalette();
  const isFull = layoutPreset === 'full';
  const playX = Math.round(W * 0.24);

  // 1. Backdrop
  ctx2d.fillStyle = pal.bg;
  ctx2d.fillRect(0, 0, W, H);

  // For chroma-green, put a sleek semi-opaque dark studio strip behind TAB & top bar so text keys cleanly
  const padX = 28;
  const topH = 74;
  const tabY = topH + 22;
  const tabH = isFull ? 256 : 262;
  const strGap = 36;
  const strTop = tabY + 46;

  // Top Header / Active Chord & Sounding Note Strip
  drawRoundedRect(ctx2d, padX, 16, W - padX * 2, topH - 12, 12);
  ctx2d.fillStyle = pal.cardBg;
  ctx2d.fill();
  ctx2d.strokeStyle = pal.cardBorder;
  ctx2d.lineWidth = 1.5;
  ctx2d.stroke();

  const curBar = findActiveBar(t);
  const curEv = findActiveEvent(t);

  ctx2d.fillStyle = pal.ink;
  ctx2d.font = '700 22px "Segoe UI","Microsoft YaHei",sans-serif';
  ctx2d.textAlign = 'left';
  ctx2d.textBaseline = 'middle';
  const titleText = proj?.title || '未命名曲谱';
  ctx2d.fillText(titleText, padX + 18, 46, 320);

  // Tuning + Capo + BPM badge
  let curCapos = curBar?.capos || timeline.capos;
  for(const change of curBar?.changes || []){
   if(change.time > t + 0.001) break;
   curCapos = change.capos;
  }
  const capoLabel = curCapos.some(c => c > 0) ? formatCapoText(curCapos, { compact: true, en: isEn }) : '';
  const tuneStr = timeline.tuning.slice().reverse().map(midiToNoteName).join(' ') + (capoLabel ? ` · ${capoLabel}` : '');
  ctx2d.fillStyle = pal.muted;
  ctx2d.font = '600 14px Consolas,monospace';
  ctx2d.fillText(`${tuneStr}  ·  ${proj?.bpm || 86} BPM`, padX + 350, 46, W - 2 * padX - 780);

  // Active Chord & Sounding Notes strip on right
  const chordName = curBar?.chord || curEv?.chord || '—';
  const soundingNotes = curEv?.notes?.filter(n => !n.dead).map(n => n.noteName).join(' · ') || '—';
  const techTag = curEv?.tech ? `  [${curEv.tech}]` : '';

  drawRoundedRect(ctx2d, W - padX - 420, 24, 404, 44, 9);
  ctx2d.fillStyle = bgMode === 'white' ? '#e7ecf3' : 'rgba(255,255,255,0.07)';
  ctx2d.fill();

  ctx2d.fillStyle = pal.accent;
  ctx2d.font = '700 21px Consolas,"Segoe UI",sans-serif';
  ctx2d.fillText(chordName, W - padX - 404, 46);

  ctx2d.fillStyle = pal.teal;
  ctx2d.font = '600 16px Consolas,"Microsoft YaHei",monospace';
  ctx2d.fillText(`${soundingNotes}${techTag}`, W - padX - 280, 46, 250);

  // 2. TAB Stage Container
  drawRoundedRect(ctx2d, padX, tabY, W - padX * 2, tabH, 14);
  ctx2d.fillStyle = pal.cardBg;
  ctx2d.fill();
  ctx2d.strokeStyle = pal.cardBorder;
  ctx2d.lineWidth = 1.5;
  ctx2d.stroke();

  ctx2d.save();
  drawRoundedRect(ctx2d, padX + 2, tabY + 2, W - padX * 2 - 4, tabH - 4, 12);
  ctx2d.clip();

  // 6 TAB Strings
  for(let s = 0; s < 6; s++){
   const y = strTop + s * strGap;
   ctx2d.strokeStyle = pal.staff;
   ctx2d.lineWidth = 1.2 + s * 0.24;
   ctx2d.beginPath();
   ctx2d.moveTo(padX + 58, y);
   ctx2d.lineTo(W - padX - 10, y);
   ctx2d.stroke();
  }

  // Barlines, beat ticks, measure numbers & chord labels
  const visMin = t - (playX - padX) / pxPerSec - 0.5;
  const visMax = t + (W - playX) / pxPerSec + 0.5;

  for(const bm of timeline.barMarkers){
   if(bm.endTime < visMin) continue;
   if(bm.time > visMax) break;
   const x = playX + (bm.time - t) * pxPerSec;

   // Beat guide ticks
   for(let k = 1; k < (bm.beatTimes?.length || 0); k++){
    const bx = playX + (bm.beatTimes[k] - t) * pxPerSec;
    if(bx < padX + 58 || bx > W - padX) continue;
    ctx2d.strokeStyle = pal.staff;
    ctx2d.globalAlpha = 0.26;
    ctx2d.lineWidth = 1;
    ctx2d.beginPath();
    ctx2d.moveTo(bx, strTop);
    ctx2d.lineTo(bx, strTop + 5 * strGap);
    ctx2d.stroke();
    ctx2d.globalAlpha = 1;
   }

   if(x >= padX + 56 && x <= W - padX){
    ctx2d.strokeStyle = pal.barline;
    ctx2d.lineWidth = 2;
    ctx2d.beginPath();
    ctx2d.moveTo(x, strTop);
    ctx2d.lineTo(x, strTop + 5 * strGap);
    ctx2d.stroke();

    ctx2d.fillStyle = pal.muted;
    ctx2d.font = '600 13px Consolas,monospace';
    ctx2d.textAlign = 'left';
    ctx2d.fillText(String(bm.bar + 1), x + 5, tabY + 20);

    if(bm.chord){
     ctx2d.fillStyle = pal.accent;
     ctx2d.font = '700 15px "Segoe UI",sans-serif';
     ctx2d.fillText(bm.chord, x + 32, tabY + 20);
    }
   }
  }

  // Glowing Beat Playhead
  const phGrad = ctx2d.createLinearGradient(playX - 24, 0, playX + 24, 0);
  phGrad.addColorStop(0, 'rgba(255,190,109,0)');
  phGrad.addColorStop(0.5, bgMode === 'white' ? 'rgba(225,29,72,0.16)' : 'rgba(255,190,109,0.20)');
  phGrad.addColorStop(1, 'rgba(255,190,109,0)');
  ctx2d.fillStyle = phGrad;
  ctx2d.fillRect(playX - 24, tabY + 10, 48, tabH - 20);

  ctx2d.strokeStyle = pal.playhead;
  ctx2d.lineWidth = 3;
  ctx2d.beginPath();
  ctx2d.moveTo(playX, tabY + 12);
  ctx2d.lineTo(playX, tabY + tabH - 12);
  ctx2d.stroke();

  // Scrolling Fret Numbers & Techniques
  ctx2d.textAlign = 'center';
  ctx2d.textBaseline = 'middle';
  for(const ev of timeline.events){
   if(ev.time < visMin) continue;
   if(ev.time > visMax) break;
   const x = playX + (ev.time - t) * pxPerSec;
   if(x < padX + 54 || x > W - padX + 20) continue;

   const dt = Math.abs(ev.time - t);
   const isHitNow = dt < 0.095;

   for(const n of ev.notes){
    const y = strTop + n.s * strGap;
    const wPill = n.label.length >= 2 ? 32 : 24;
    const hPill = 24;

    if(isHitNow){
     // Glow halo
     ctx2d.beginPath();
     ctx2d.arc(x, y, 18, 0, Math.PI * 2);
     ctx2d.fillStyle = bgMode === 'white' ? 'rgba(245,158,11,0.26)' : 'rgba(255,190,109,0.28)';
     ctx2d.fill();
    }

    drawRoundedRect(ctx2d, x - wPill / 2, y - hPill / 2, wPill, hPill, 6);
    ctx2d.fillStyle = isHitNow ? pal.activeFill : pal.pillBg;
    ctx2d.fill();
    if(isHitNow || n.harm){
     ctx2d.strokeStyle = isHitNow ? pal.activeFill : pal.teal;
     ctx2d.lineWidth = 1.5;
     ctx2d.stroke();
    }

    ctx2d.fillStyle = isHitNow ? pal.activeInk : (n.harm ? pal.teal : (n.dead ? pal.muted : pal.ink));
    ctx2d.font = isHitNow ? '800 17px Consolas,monospace' : '700 16px Consolas,monospace';
    ctx2d.fillText(n.label, x, y + 0.5);
   }

   if(ev.tech){
    ctx2d.fillStyle = isHitNow ? pal.accent : pal.teal;
    ctx2d.font = '700 12.5px Consolas,"Microsoft YaHei",sans-serif';
    ctx2d.fillText(ev.tech, x, strTop + 5 * strGap + 24);
   }
  }

  // Left fixed string labels mask
  ctx2d.fillStyle = pal.cardBg;
  ctx2d.fillRect(padX + 2, tabY + 2, 56, tabH - 4);
  ctx2d.strokeStyle = pal.cardBorder;
  ctx2d.lineWidth = 1;
  ctx2d.beginPath();
  ctx2d.moveTo(padX + 58, tabY + 10);
  ctx2d.lineTo(padX + 58, tabY + tabH - 10);
  ctx2d.stroke();

  ctx2d.fillStyle = pal.accent;
  ctx2d.font = '700 13px Consolas,monospace';
  ctx2d.textAlign = 'center';
  ctx2d.fillText('TAB', padX + 30, tabY + 22);
  for(let s = 0; s < 6; s++){
   const y = strTop + s * strGap;
   ctx2d.fillStyle = pal.muted;
   ctx2d.font = '700 14px Consolas,monospace';
   ctx2d.fillText(NOTE_NAMES[((timeline.tuning[s] % 12) + 12) % 12], padX + 30, y);
  }
  ctx2d.restore();

  // 3. Optional Full-Mode Live Fretboard & Progress Footer (1280x720)
  if(isFull){
   const neckY = tabY + tabH + 24;
   const neckH = 260;
   drawRoundedRect(ctx2d, padX, neckY, W - padX * 2, neckH, 14);
   ctx2d.fillStyle = pal.fretBoardBg;
   ctx2d.fill();
   ctx2d.strokeStyle = pal.cardBorder;
   ctx2d.lineWidth = 1.5;
   ctx2d.stroke();

   const fLeft = padX + 64;
   const fW = W - padX * 2 - 86;
   const nTop = neckY + 28;
   const nStrGap = 36;

   // Fret wires & inlays
   for(let f = 0; f <= frets; f++){
    const fx = fLeft + (f / frets) * fW;
    ctx2d.strokeStyle = f === 0 ? '#e7d5b5' : 'rgba(220,205,180,0.34)';
    ctx2d.lineWidth = f === 0 ? 5 : 2;
    ctx2d.beginPath();
    ctx2d.moveTo(fx, nTop - 8);
    ctx2d.lineTo(fx, nTop + 5 * nStrGap + 8);
    ctx2d.stroke();

    if(f > 0 && [0, 3, 5, 7, 9].includes(f % 12)){
     const mx = fLeft + ((f - 0.5) / frets) * fW;
     ctx2d.fillStyle = 'rgba(235,222,195,0.45)';
     if(f % 12 === 0){
      ctx2d.beginPath(); ctx2d.arc(mx, nTop + 1.5 * nStrGap, 6, 0, Math.PI * 2); ctx2d.fill();
      ctx2d.beginPath(); ctx2d.arc(mx, nTop + 3.5 * nStrGap, 6, 0, Math.PI * 2); ctx2d.fill();
     }else{
      ctx2d.beginPath(); ctx2d.arc(mx, nTop + 2.5 * nStrGap, 6, 0, Math.PI * 2); ctx2d.fill();
     }
    }
    if(f > 0){
     ctx2d.fillStyle = '#c5b7a5';
     ctx2d.font = '600 12px Consolas,monospace';
     ctx2d.textAlign = 'center';
     ctx2d.fillText(String(f), fLeft + ((f - 0.5) / frets) * fW, neckY + neckH - 16);
    }
   }

   // Strings
   for(let s = 0; s < 6; s++){
    const y = nTop + s * nStrGap;
    ctx2d.strokeStyle = s < 3 ? '#e8dfd0' : '#cfa062';
    ctx2d.lineWidth = 1.4 + s * 0.45;
    ctx2d.beginPath();
    ctx2d.moveTo(fLeft, y);
    ctx2d.lineTo(fLeft + fW, y);
    ctx2d.stroke();

    ctx2d.fillStyle = '#d5c6b0';
    ctx2d.font = '700 13px Consolas,monospace';
    ctx2d.textAlign = 'center';
    ctx2d.fillText(NOTE_NAMES[((timeline.tuning[s] % 12) + 12) % 12], padX + 34, y);
   }

   // Lit active notes on fretboard
   if(curEv){
    for(const n of curEv.notes){
     const y = nTop + n.s * nStrGap;
     const cx = n.f === 0 ? fLeft - 14 : fLeft + ((n.f - 0.5) / frets) * fW;
     ctx2d.beginPath();
     ctx2d.arc(cx, y, 14, 0, Math.PI * 2);
     ctx2d.fillStyle = pal.activeFill;
     ctx2d.fill();
     ctx2d.fillStyle = pal.activeInk;
     ctx2d.font = '800 13px Consolas,monospace';
     ctx2d.textAlign = 'center';
     ctx2d.textBaseline = 'middle';
     ctx2d.fillText(n.dead ? '×' : String(n.f), cx, y + 0.5);
    }
   }
  }

  // Bottom minimal time/progress strip
  const footY = H - 24;
  ctx2d.fillStyle = pal.muted;
  ctx2d.font = '600 13px Consolas,monospace';
  ctx2d.textAlign = 'left';
  ctx2d.fillText(`${isEn ? 'Bar' : '小节'} ${((curBar?.bar ?? 0) + 1)} / ${timeline.barMarkers.length || 1}   ${formatClock(t)} / ${formatClock(timeline.totalSec)}`, padX + 6, footY);
  ctx2d.textAlign = 'right';
  ctx2d.fillText((isEn ? 'Genmu ' : '弦木 Genmu ') + GENMU_BUILD_VERSION, W - padX - 6, footY);
 }

 function tick(){
  if(host.isPlaying()){
   curTime = host.getPlaybackTime();
   previewPlaying = false;
  }else if(previewPlaying){
   const elapsed = (performance.now() - previewOriginPerf) / 1000;
   curTime = previewOriginScore + elapsed;
   if(curTime >= timeline.totalSec){
    curTime = 0;
    previewOriginScore = 0;
    previewOriginPerf = performance.now();
   }
  }
  playBtn.textContent = (host.isPlaying() || previewPlaying) ? (isEn ? 'Pause Preview' : '暂停预览') : (isEn ? 'Play Preview' : '播放预览');
  if(isRecording && recClockEl){
   const txt = formatClock((performance.now() - recStartPerf) / 1000);
   if(recClockEl.textContent !== txt) recClockEl.textContent = txt;
  }
  drawFrame(curTime);
  rafId = requestAnimationFrame(tick);
 }

 function startPlayback(){
  if(host.isPlaying()) return;
  if(typeof host._raw.start === 'function' || typeof start === 'function'){
   host.start(curTime);
  }else{
   previewPlaying = true;
   previewOriginScore = curTime;
   previewOriginPerf = performance.now();
  }
 }

 function pausePlayback(){
  if(host.isPlaying()) host.halt();
  previewPlaying = false;
 }

 playBtn.addEventListener('click', () => {
  if(host.isPlaying() || previewPlaying) pausePlayback();
  else startPlayback();
 });

 restartBtn.addEventListener('click', () => {
  const was = host.isPlaying() || previewPlaying;
  pausePlayback();
  curTime = 0;
  previewOriginScore = 0;
  if(was) startPlayback();
 });

 backdrop.querySelector('#stCrBgSeg').addEventListener('click', ev => {
  const b = ev.target.closest('[data-bg]');
  if(!b) return;
  bgMode = b.dataset.bg;
  backdrop.querySelectorAll('#stCrBgSeg button').forEach(el => el.classList.toggle('on', el === b));
 });

 backdrop.querySelector('#stCrSizeSeg').addEventListener('click', ev => {
  const b = ev.target.closest('[data-sz]');
  if(!b) return;
  if(isRecording){ host.notify('录制期间请勿切换分辨率'); return; }
  layoutPreset = b.dataset.sz;
  canvas.width = 1280;
  canvas.height = layoutPreset === 'full' ? 720 : 420;
  backdrop.querySelectorAll('#stCrSizeSeg button').forEach(el => el.classList.toggle('on', el === b));
 });

 speedSlider.addEventListener('input', () => { pxPerSec = Number(speedSlider.value) || 190; });

 function cleanupRecordingTap(){
  recorder = null;
  isRecording = false;
  recBtn.disabled = false;
  recBtn.textContent = isEn ? '● Record .webm' : '● 开始录制 .webm';
  recTimeEl.hidden = true;
  if(recTapNode && recMediaDest){
   try{ recTapNode.disconnect(recMediaDest); }catch{}
  }
  recTapNode = null;
  recMediaDest = null;
  if(recStream){
   try{ recStream.getTracks().forEach(tr => tr.stop()); }catch{}
   recStream = null;
  }
 }

 function stopRecording(download = true){
  if(!isRecording || !recorder) return;
  isRecording = false;
  // Do not start another take until the last dataavailable and stop have fired.
  recBtn.disabled = true;
  const activeRec = recorder;
  if(!download){
   activeRec.onstop = null;
   activeRec.ondataavailable = null;
   activeRec.onerror = null;
   try{ if(activeRec.state !== 'inactive') activeRec.stop(); }catch{}
   cleanupRecordingTap();
   return;
  }
  try{
   if(activeRec.state !== 'inactive') activeRec.stop();
  }catch{
   cleanupRecordingTap();
  }
 }

 function startRecording(){
  if(recorder) return;
  if(typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function'){
   host.notify(isEn ? 'Your browser does not support MediaRecorder. Please use latest Chrome or Edge.' : '当前浏览器不支持原生 MediaRecorder 录屏，请使用最新版 Chrome 或 Edge。');
   return;
  }
  try{
   recStream = canvas.captureStream(30);

   if(withAudioChk.checked){
    const audioCtx = host.ensureAudioContext();
    const tapNode = host.getAudioTapNode();
    if(!audioCtx || !tapNode || typeof audioCtx.createMediaStreamDestination !== 'function')
     throw new Error(isEn ? 'Genmu audio capture is unavailable.' : '无法录制弦木音频。');
    recMediaDest = audioCtx.createMediaStreamDestination();
    recTapNode = tapNode;
    recTapNode.connect(recMediaDest);
    recStream.addTrack(recMediaDest.stream.getAudioTracks()[0]);
   }

   const mime = pickRecorderMime();
   const options = mime ? { mimeType: mime, videoBitsPerSecond: 5_000_000 } : { videoBitsPerSecond: 5_000_000 };
   const recChunks = [];
   recorder = new MediaRecorder(recStream, options);

   recorder.ondataavailable = ev => {
    if(ev.data && ev.data.size > 0) recChunks.push(ev.data);
   };
   recorder.onstop = async () => {
    const blob = new Blob(recChunks, { type: mime || 'video/webm' });
    cleanupRecordingTap();
    if(blob.size > 0){
     const tag = bgMode === 'chroma-green'
      ? (isEn ? '_chroma' : '_绿幕')
      : bgMode === 'white'
       ? (isEn ? '_white' : '_白底')
       : '';
     const fname = `${safeFilename(proj?.title || 'genmu')}${isEn ? '_strip' : '_跟随谱'}${tag}.webm`;
     if(typeof global.saveExportFile === 'function'){
      let res;
      try{
       res = await global.saveExportFile(blob, fname, { filterName: 'WebM Video', extensions: ['webm'], mime: mime || 'video/webm' });
      }catch(err){
       statusEl.textContent = (isEn ? 'Could not save recording. ' : '录屏保存失败。') + err.message;
       host.notify(statusEl.textContent);
       return;
      }
      if(res?.cancelled){
       statusEl.textContent = isEn ? 'Recording save cancelled' : '已取消保存录屏';
       host.notify(isEn ? 'Recording save cancelled' : '已取消保存录屏');
       return;
      }
      const loc = res?.path || res?.fileName || fname;
      statusEl.textContent = isEn
       ? `Saved ${loc} (${(blob.size / 1048576).toFixed(2)} MB)`
       : `已保存 ${loc}（${(blob.size / 1048576).toFixed(2)} MB）`;
      host.notify(isEn ? `Saved recording: ${loc}` : `已保存录屏：${loc}`);
      return;
     }
     host.saveFile(blob, fname);
     statusEl.textContent = isEn
      ? `Saved ${fname} (${(blob.size / 1048576).toFixed(2)} MB)`
      : `已保存 ${fname}（${(blob.size / 1048576).toFixed(2)} MB）`;
     host.notify(isEn ? `Saved recording: ${fname}` : `已保存录屏：${fname}`);
    }
   };
   recorder.onerror = () => {
    recorder.onstop = null;
    cleanupRecordingTap();
    host.notify(isEn ? 'Error during recording' : '录制过程中发生错误');
   };

   recorder.start(250);
   isRecording = true;
   recStartPerf = performance.now();
   recBtn.textContent = isEn ? '■ Stop & Save .webm' : '■ 停止并保存 .webm';
   recTimeEl.hidden = false;
   statusEl.textContent = isEn ? `Recording (${mime || 'video/webm'})…` : `正在录制 (${mime || 'video/webm'})…`;

   if(autoPlayChk.checked && !host.isPlaying() && !previewPlaying){
    startPlayback();
   }
  }catch(err){
   cleanupRecordingTap();
   host.notify((isEn ? 'Unable to start recording: ' : '无法启动录制：') + (err?.message || (isEn ? 'Unknown error' : '未知错误')));
  }
 }

 recBtn.addEventListener('click', () => {
  if(isRecording) stopRecording(true);
  else startRecording();
 });

 function close(){
  if(isRecording){
   const discard = global.confirm(isEn
    ? 'Discard this recording and close? Cancel to continue recording, then use Stop & Save to keep it.'
    : '丢弃本次录制并关闭？选择“取消”可继续录制，之后点击“停止并保存”保留视频。');
   if(!discard) return false;
   stopRecording(false);
  }
  pausePlayback();
  if(rafId){ cancelAnimationFrame(rafId); rafId = 0; }
  document.removeEventListener('keydown', onKey, true);
  backdrop.remove();
  if(_activeCreatorClose === close) _activeCreatorClose = null;
  return true;
 }
 function onKey(e){
  if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); close(); }
  else if(e.key === ' ' && !e.target.matches('input,button,select')){
   e.preventDefault();
   playBtn.click();
  }
 }
 backdrop.querySelector('#stCreatorClose').addEventListener('click', close);
 backdrop.addEventListener('click', e => { if(e.target === backdrop) close(); });
 document.addEventListener('keydown', onKey, true);

 _activeCreatorClose = close;
 try{ document.activeElement?.blur?.(); }catch{}
 rafId = requestAnimationFrame(tick);

 return { close, startRecording, stopRecording, setBackdrop(m){ bgMode = m; } };
}

// ============================================================================
// 4. iPad Music-Stand Read-Lock & Bluetooth Page-Turner Pedal
// ============================================================================
let _standHost = null;
let _pedalBound = false;
let _standHudEl = null;

function findScoreScrollTarget(){
 if(typeof document === 'undefined') return null;
 const candidates = [
  document.querySelector('.scoreViewport'),
  document.getElementById('scorebook'),
  document.getElementById('sheet'),
  document.querySelector('#scoreStage'),
 ];
 for(const el of candidates){
  if(el && el.offsetParent !== null && el.scrollHeight > el.clientHeight + 8) return el;
 }
 for(const el of candidates){
  if(el && el.offsetParent !== null) return el;
 }
 return null;
}

function turnScorePage(dir){
 if(typeof document === 'undefined') return false;
 const stepDir = dir >= 0 ? 1 : -1;
 const vp = findScoreScrollTarget();
 if(!vp){
  const delta = Math.round((window.innerHeight || 720) * 0.85) * stepDir;
  window.scrollBy({ top: delta, behavior: 'smooth' });
  return true;
 }

 // If ScoreCanvas A4 pages exist inside viewport, snap cleanly page-by-page!
 const pages = [...vp.querySelectorAll('.scorePage')];
 if(pages.length > 1){
  const curTop = vp.scrollTop;
  const vpRect = vp.getBoundingClientRect();
  const offsets = pages.map(p => Math.round(p.getBoundingClientRect().top - vpRect.top + curTop));
  let curIdx = 0;
  for(let i = 0; i < offsets.length; i++){
   if(offsets[i] <= curTop + 28) curIdx = i;
  }
  const targetIdx = uClamp(curIdx + stepDir, 0, offsets.length - 1);
  vp.scrollTo({ top: Math.max(0, offsets[targetIdx] - 12), behavior: 'smooth' });
  return true;
 }

 const delta = Math.round(Math.max(240, vp.clientHeight * 0.85)) * stepDir;
 vp.scrollBy({ top: delta, behavior: 'smooth' });
 return true;
}

function ensureStandHud(){
 if(typeof document === 'undefined') return null;
 ensureStyles();
 if(_standHudEl && _standHudEl.isConnected) return _standHudEl;

 const hud = document.createElement('div');
 hud.id = 'stStandHud';
 hud.setAttribute('role', 'toolbar');
 hud.setAttribute('aria-label', '谱架只读模式控制条');
 hud.innerHTML = `
  <button type="button" data-stand="prev" aria-label="上一页">◀ 上一页</button>
  <button type="button" class="primary" data-stand="play" aria-label="播放或暂停">播放</button>
  <button type="button" data-stand="loop" aria-label="循环开关">循环</button>
  <button type="button" data-stand="next" aria-label="下一页">下一页 ▶</button>
  <span class="st-stand-tag">支持踏板翻页</span>
  <button type="button" data-stand="unlock" aria-label="退出谱架锁定">解锁</button>
 `;
 document.body.append(hud);

 hud.addEventListener('click', ev => {
  const btn = ev.target.closest('[data-stand]');
  if(!btn) return;
  const act = btn.dataset.stand;
  const host = normalizeHost(_standHost);
  if(act === 'prev') turnScorePage(-1);
  else if(act === 'next') turnScorePage(1);
  else if(act === 'play'){ host.togglePlay(); syncStandHud(); }
  else if(act === 'loop'){ host.toggleLoop(); syncStandHud(); }
  else if(act === 'unlock') toggleLock(false);
 });

 _standHudEl = hud;
 if(typeof MutationObserver !== 'undefined'){
  new MutationObserver(() => {
   if(document.body.classList.contains('standLocked')) syncStandHud();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
 }
 syncStandHud();
 return hud;
}

function syncStandHud(){
 if(!_standHudEl) return;
 const en = typeof GenmuI18n !== 'undefined' && GenmuI18n?.getLang?.() === 'en';
 const host = normalizeHost(_standHost);
 const prevBtn = _standHudEl.querySelector('[data-stand="prev"]');
 const playBtn = _standHudEl.querySelector('[data-stand="play"]');
 const loopBtn = _standHudEl.querySelector('[data-stand="loop"]');
 const nextBtn = _standHudEl.querySelector('[data-stand="next"]');
 const tagEl = _standHudEl.querySelector('.st-stand-tag');
 const unlockBtn = _standHudEl.querySelector('[data-stand="unlock"]');
 _standHudEl.setAttribute('aria-label', en ? 'Music Stand Read-Lock Controls' : '谱架只读模式控制条');
 if(prevBtn){
  prevBtn.textContent = en ? '◀ Prev' : '◀ 上一页';
  prevBtn.setAttribute('aria-label', en ? 'Previous page' : '上一页');
 }
 if(playBtn){
  playBtn.textContent = host.isPlaying() ? (en ? 'Pause' : '暂停') : (en ? 'Play' : '播放');
  playBtn.setAttribute('aria-label', en ? 'Play or pause' : '播放或暂停');
 }
 if(loopBtn){
  loopBtn.textContent = en ? 'Loop' : '循环';
  loopBtn.setAttribute('aria-label', en ? 'Toggle loop' : '循环开关');
  loopBtn.classList.toggle('on', host.isLooping());
 }
 if(nextBtn){
  nextBtn.textContent = en ? 'Next ▶' : '下一页 ▶';
  nextBtn.setAttribute('aria-label', en ? 'Next page' : '下一页');
 }
 if(tagEl) tagEl.textContent = en ? 'Pedal Ready' : '支持踏板翻页';
 if(unlockBtn){
  unlockBtn.textContent = en ? 'Unlock' : '解锁';
  unlockBtn.setAttribute('aria-label', en ? 'Exit Music Stand Lock' : '退出谱架锁定');
 }
}

function isReadingOrStandActive(){
 if(typeof document === 'undefined') return false;
 const cl = document.body.classList;
 return cl.contains('standLocked') || cl.contains('reading') || cl.contains('scoreReading') || cl.contains('readingUnified');
}

function onPedalKeydown(e){
 if(e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
 if(e.key !== 'PageDown' && e.key !== 'PageUp') return;
 if(e.target && e.target.matches && e.target.matches('input,textarea,select')) return;
 if(document.querySelector('.st-backdrop, #ckPaletteBackdrop, dialog[open]')) return;
 if(!isReadingOrStandActive()) return;
 e.preventDefault();
 turnScorePage(e.key === 'PageDown' ? 1 : -1);
}

function bindPedal(host){
 if(host) _standHost = host;
 if(_pedalBound || typeof document === 'undefined') return;
 _pedalBound = true;
 document.addEventListener('keydown', onPedalKeydown);
}

function toggleLock(force){
 if(typeof document === 'undefined') return false;
 ensureStyles();
 bindPedal();
 const locked = typeof force === 'boolean'
  ? document.body.classList.toggle('standLocked', force)
  : document.body.classList.toggle('standLocked');
 if(locked){
  ensureStandHud();
  syncStandHud();
  normalizeHost(_standHost).notify('已开启谱架只读锁（PageUp / PageDown 翻页）');
 }else{
  normalizeHost(_standHost).notify('已解除谱架只读锁');
 }
 if(typeof window !== 'undefined' && typeof CustomEvent === 'function'){
  window.dispatchEvent(new CustomEvent('genmu:standlock', { detail: { locked } }));
 }
 return locked;
}

const standMode = {
 toggleLock,
 isLocked(){ return typeof document !== 'undefined' && document.body.classList.contains('standLocked'); },
 pageNext(){ return turnScorePage(1); },
 pagePrev(){ return turnScorePage(-1); },
 bindPedal,
 syncHud: syncStandHud,
 setHost(h){ _standHost = h; },
};

// Auto-bind Bluetooth pedal listener & i18n refresh immediately in browser contexts
if(typeof document !== 'undefined'){
 bindPedal();
 document.addEventListener('genmu:langchange', () => {
  syncStandHud();
  refreshSyncBars();
 });
}

// ============================================================================
// Public Export (`window.StudioTools`)
// ============================================================================
const StudioTools = {
 setHost(host){
  _defaultHost = host;
  audioSync.setHost(host);
  standMode.setHost(host);
 },
 openTuner,
 detectPitchYIN,
 audioSync,
 openCreatorStudio,
 standMode,
};

global.StudioTools = StudioTools;
if(typeof module !== 'undefined' && module.exports) module.exports = StudioTools;
})(typeof window !== 'undefined' ? window : globalThis);
