// The crossed rectangle is a flat hand hitting the fretboard end and
// soundboard together. A following dead brush is a separate, lighter action.
import { clamp } from '../shared/utils.js';
import { contactLayer } from './roll.js';

export function isDeadStroke(c){
 return !!(c&&!c.am&&!c.tapH&&!c.thumb&&c.f.some(f=>f!=null)&&
  c.f.every((f,s)=>f==null||c.fx?.[s]?.dead||c.mode==='mute'))
}
export function boardStroke(c){
 return !!(c?.boardSlap&&c.slap&&isDeadStroke(c))
}
export function isBrush(c){return c.mode==='up'||c.mode==='down'}
export function quickReturn(ticks,seconds){return ticks>0&&ticks<=360&&seconds<=.48}
export function returnScale(prev,c,ticks,seconds,p,nailReturn=false){
 if(!isDeadStroke(c)||!isBrush(c)||c.slap||c.returnStyle==='normal')return 1
 let explicit=c.returnStyle==='light'
 let afterHit=(prev?.slap&&isDeadStroke(prev))||prev?.am
 let pair=prev&&isDeadStroke(prev)&&isBrush(prev)&&prev.mode!==c.mode
 if(!explicit&&(!(afterHit||pair)||!quickReturn(ticks,seconds)))return 1
 if(!explicit&&pair&&!afterHit&&c.mode!=='up')return 1
 if(!explicit&&((!nailReturn&&c.v>=94)||Object.values(c.fx||{}).some(f=>f.accent>0||f.force)))return 1
 const tight=clamp((.246-seconds)/.135,0,1)
 const intent=(explicit||prev?.slap) ? .69 : prev?.am ? .79 : .87
 let scale=intent*(1-.43*tight)
 // Fade out automatic softening from mf to the existing full-strength threshold.
 if(nailReturn)scale+=(1-scale)*clamp((c.v-80)/14,0,1)
 return clamp(scale*(p.backMute??50)/50,0,1)
}
export function jointStrike(events,notes,at,beat,t,level,human){
 let seed=Math.round(t/120)+Math.round(t/3840)*7,idx=Math.abs((seed*5+Math.floor(seed/8))%6)
 let angle=human*Math.sin(t*.043+idx),power=(level/82)**1.12*(1+angle*.054)
 let j=[1,5,2,4,1,5][idx],k=[0,2,6,4,2,0][idx]
 // One simultaneous gesture. Panel modes last longer than the trapped strings.
 contactLayer(events,beat,at,'slap'+j,.54*power,183+angle*68,.055,560,13300)
 contactLayer(events,beat,at+.0013+angle*.0009,'tap'+k,.63*power,260+angle*47,.064,466,7800)
 contactLayer(events,beat,at+.0007,'wood'+[2,5,2,1,5,2][idx],.27*power,144+angle*24,.172,62,1400)
 contactLayer(events,beat,at+.0016,'body'+[2,7,0,5,6,12][idx],.18*power,-115+angle*26,.193,72,790)
 for(let [i,e] of notes.entries()){
  e.fx.atBoard=true;e.fx.strike=power/Math.sqrt(notes.length)
  e.gain*=.125;e.end=Math.min(e.end,e.at+.032)
  e.fx.brush=0
 }
}
export function quietReturn(events,notes,at,beat,t,level,human,scale){
 // The departing hand barely touches the adjacent strings. No second panel
 // strike or synthetic open-string harmonic. A fast recovery spans less time.
 let idx=(Math.round(t/240)+Math.floor(t/3840))%5,angle=human*Math.sin(.07*t)
 let power=scale*(level/65)**1.21
 for(let e of notes){
  e.gain*=scale*.66;e.fx.brush=0;e.fx.ghostBrush=scale
  e.end=Math.min(e.end,e.at+.041+.015*scale)
 }
 if(power<=0)return
 let j=[2,1,4,2,3][idx]
 contactLayer(events,beat,at,'back'+j,.183*power,22+angle*86,.044+.048*scale,175,5210)
 contactLayer(events,beat,at+.002,'brush'+[2,6,1,5,3][idx],.146*power,-103+angle*60,.041+.031*scale,210,3950)
}
