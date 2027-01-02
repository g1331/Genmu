/* Genmu GTP Editor — GP8 Keyboard Engine & Rapid 0-24 Fret Digit Entry */
;(function(global){
'use strict';

const G = (global.__genmuEditor = global.__genmuEditor || {});
const S = G.state;
const {
 DIGIT_TIMEOUT_MS, uClamp, isEn,
 getBarColumns, colHasPitch, doRemoveBeatContents, setPaletteCollapsed,
 normSelection, forEachInSelection, normalizeHost,
} = G;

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
 S._digits = ''; S._digitAt = 0; S._digitCell = '';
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
    if(!e.repeat) G.copySelection(host, lower === 'x');
    resetDigitBuffer();
    return true;
   }
  }
  if(lower === 'v'){
   e.preventDefault();
   if(!e.repeat) G.pasteSelection(host);
   resetDigitBuffer();
   return true;
  }
  if(!shift && lower === 'b'){
   e.preventDefault();
   if(!e.repeat){
    if(typeof global.GenmuLayout?.toggleLeft === 'function'){
     global.GenmuLayout.toggleLeft();
    }else{
     setPaletteCollapsed(!S._paletteCollapsed);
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
  if(key === 'ArrowUp'){ e.preventDefault(); G.transposeSelection(host, +1); resetDigitBuffer(); return true; }
  if(key === 'ArrowDown'){ e.preventDefault(); G.transposeSelection(host, -1); resetDigitBuffer(); return true; }
  return false;
 }

 // ---- Shift + Arrows: Beat Range Select (L/R) & Same-Pitch String Shift (U/D) ----
 if(shift && !mod && !alt){
  if(key === 'ArrowLeft'){ e.preventDefault(); G.extendSelection(host, -1); resetDigitBuffer(); return true; }
  if(key === 'ArrowRight'){ e.preventDefault(); G.extendSelection(host, +1); resetDigitBuffer(); return true; }
  if(key === 'ArrowUp' || key === 'ArrowDown'){
   const p = host.getProject(), cur = host.getPos();
   const hasNote = p?.bars?.[cur.i]?.cols?.[cur.x]?.f?.[cur.s] != null;
   if(hasNote){
    e.preventDefault();
    G.shiftString(host, key === 'ArrowUp' ? -1 : +1);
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
   if(!e.repeat) G.openBeatTextDialog(host);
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
   if(!e.repeat) G.stepDuration(host, +1);
   resetDigitBuffer();
   return true;
  }
  if(key === '-' || key === '_'){
   e.preventDefault();
   if(!e.repeat) G.stepDuration(host, -1);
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
  if(cellKey === S._digitCell && (now - S._digitAt) < DIGIT_TIMEOUT_MS && S._digits.length === 1 && Number(S._digits + key) <= maxEntryFret){
   S._digits += key;
  }else{
   S._digits = key;
  }
  S._digitCell = cellKey;
  S._digitAt = now;
  const fret = Number(S._digits);
  host.put(fret);
  S._digitAt = Date.now();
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
 if(key === '.'){ e.preventDefault(); if(!e.repeat) G.toggleDot(host); resetDigitBuffer(); return true; }
 if(key === '/'){ e.preventDefault(); if(!e.repeat) G.toggleTriplet(host); resetDigitBuffer(); return true; }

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


Object.assign(G, {
 isBlockedContext,
 resetDigitBuffer,
 handleKeydown,
});
})(typeof window !== 'undefined' ? window : globalThis);
