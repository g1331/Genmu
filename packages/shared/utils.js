// Pure zero-DOM shared utilities for Genmu core, audio, AI, and web layers.
export const STD_TUNING=[64,59,55,50,45,40]
export const PITCH_NAMES=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B']
export function uClamp(n,lo,hi){return Math.max(lo,Math.min(hi,n))}
export const clamp=uClamp
export function uClone(x){return JSON.parse(JSON.stringify(x))}
export const clone=uClone
export function uEsc(s){
 return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
}
export function pitch(n){return PITCH_NAMES[((n%12)+12)%12]}
export function pad(n){return String(n).padStart(2,'0')}
