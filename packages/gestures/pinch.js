

import { clamp } from '../shared/utils.js';
import { isStringRightTap, isStringTapH } from '../score/model.js';

// A thumb and fingers pinch the strings as one gesture. A brush, fan or
// hammer-on already has its own contact order and never passes this gate.
export function pinchedChord(p,c,order,t,room,tempo,plan){
 if(!['pick','mute'].includes(c.mode)||order.length<2||c.spread!=null||c.brushTicks||c.roll||c.am||c.tapH||c.rightTap||c.slap||c.thumb)return
 if(order.some(s=>{
  let fx=c.fx?.[s]||{}
  return fx.legato||fx.link||fx.glideIn||fx.slide||fx.dead||fx.tapH||fx.bend||
   (typeof isStringRightTap==='function'?isStringRightTap(c,s):!!fx.rightTap)||
   (typeof isStringTapH==='function'?isStringTapH(c,s):false)
 }))return
 const pitchOf=s=>c.fx?.[s]?.pitch??(p.tuning[s]+p.capo+c.f[s])
 const bass=order.reduce((a,b)=>pitchOf(b)<pitchOf(a)?b:a)
 const rest=order.filter(s=>s!==bass),q=plan?.[bass]
 const thumb=bass>=3,person=clamp(p.human/60,0,1.4)
 const span=Math.abs(order[0]-order.at(-1)),distance=span/5
 const amount=(p.thumbLead??58)/58
 const rebound=q?.pattern?-.0016:0
 const approach=clamp((tempo/.484)**.34,.68,1.25)*clamp((room/.235)**.28,.62,1.1)
 const gesture=.107*Math.sin(t*.00127+bass*3.77)+.13*(q?.motion??0)
 const front=thumb?.0126+.004*distance+rebound:.0045+.002*distance
 const window=Math.min(room*.24,.039,Math.max(0,amount*person*approach*(1+gesture)*(front+.0029*(rest.length-1))))
 const byString=[]
 byString[bass]=0
 for(let [j,s] of rest.entries()){
  const a=rest.length===1?1:j/(rest.length-1)
  // Articulate the top notes as a compact group. Don't space all fingers evenly.
  const share=thumb?clamp(.79-.066*(rest.length-1)+.035*Math.sin(t+s),.48,.83):.41
  byString[s]=window*(share+(1-share)*a)
 }
 return {byString,bass,breath:plan?.[bass]?.offset??0}
}