'use strict';
// Pure zero-DOM shared utilities for Genmu core, audio, AI, and web layers.
const STD_TUNING=[64,59,55,50,45,40]
const PITCH_NAMES=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B']
function uClamp(n,lo,hi){return Math.max(lo,Math.min(hi,n))}
const clamp=uClamp
function uClone(x){return JSON.parse(JSON.stringify(x))}
const clone=uClone
function uEsc(s){
 return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
}
function pitch(n){return PITCH_NAMES[((n%12)+12)%12]}
function pad(n){return String(n).padStart(2,'0')}
if(typeof globalThis!=='undefined'){
 globalThis.STD_TUNING=STD_TUNING
 globalThis.uClamp=uClamp
 globalThis.uClone=uClone
 globalThis.uEsc=uEsc
}
if(typeof module!=='undefined'&&module.exports){
 module.exports={STD_TUNING,PITCH_NAMES,uClamp,clamp,uClone,clone,uEsc,pitch,pad}
}
