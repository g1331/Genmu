'use strict';
// Pure zero-DOM bidirectional score TimeMap (tick <-> seconds + bar/beat lookup).
// Keeps exact floating-point arithmetic parity with legacy timing(p).
function createTimeMap(p,opts={}){
 const barList=Array.isArray(p?.bars)&&p.bars.length
  ?p.bars
  :(Array.isArray(p?.tracks)&&p.tracks[p.activeTrack||0]?.bars)||[]
 const bpm=Number.isFinite(p?.bpm)&&p.bpm>0?p.bpm:(Number.isFinite(p?.base)&&p.base>0?p.base:86)
 const base=Number.isFinite(p?.base)&&p.base>0?p.base:bpm
 let time=0,tick=0,rate=60/(bpm*960),pieces=[],bars=[]
 for(let bi=0;bi<barList.length;bi++){
  const b=barList[bi]
  const n=Number.isFinite(b?.n)&&b.n>0?b.n:4
  const d=Number.isFinite(b?.d)&&b.d>0?b.d:4
  const bLen=Number.isFinite(b?.len)&&b.len>0?b.len:n*3840/d
  const barStartTime=time,barStartTick=tick
  let last=0
  pieces.push({time,tick,rate})
  for(let [x,v] of (b?.tempo||[])){
   time+=(x-last)*rate;last=x;rate=60*base/(v*bpm*960)
   pieces.push({time,tick:tick+x,rate})
  }
  time+=(bLen-last)*rate;tick+=bLen
  bars.push({
   time:barStartTime,
   tick:barStartTick,
   endTime:time,
   endTick:tick,
   len:bLen,
   n,
   d,
   id:b?.id??null
  })
 }
 const totalTicks=tick
 function tickToSec(t){
  if(!pieces.length)return 0
  let l=0,h=pieces.length
  while(l+1<h){
   let j=(l+h)>>1
   if(pieces[j].tick<=t)l=j
   else h=j
  }
  let o=pieces[l]
  return o.time+(t-o.tick)*o.rate
 }
 function secToTick(sec){
  if(!pieces.length)return 0
  const s=opts.clamp?Math.max(0,Math.min(time,sec)):sec
  let l=0,h=pieces.length
  while(l+1<h){
   let j=(l+h)>>1
   if(pieces[j].time<=s)l=j
   else h=j
  }
  let o=pieces[l]
  return o.rate>0?o.tick+(s-o.time)/o.rate:o.tick
 }
 function locate(t){
  if(!bars.length){
   return {barIndex:0,bar:null,barId:null,tick:t,tickInBar:t,beat:1,quarterBeat:1+t/960,timeSec:tickToSec(t)}
  }
  let l=0,h=bars.length
  while(l+1<h){
   let j=(l+h)>>1
   if(bars[j].tick<=t)l=j
   else h=j
  }
  const entry=bars[l],barObj=barList[l]||null
  const tickInBar=t-entry.tick
  const beatUnit=3840/(entry.d||4)
  return {
   barIndex:l,
   bar:barObj,
   barId:barObj?.id??entry.id??null,
   tick:t,
   tickInBar,
   beat:1+tickInBar/beatUnit,
   quarterBeat:1+tickInBar/960,
   timeSec:tickToSec(t)
  }
 }
 function locateSec(sec){
  const t=secToTick(sec)
  return locate(t)
 }
 return {time,totalTicks,bars,pieces,at:tickToSec,tickToSec,secToTick,locate,locateSec}
}
if(typeof globalThis!=='undefined'){
 globalThis.createTimeMap=createTimeMap
}
if(typeof module!=='undefined'&&module.exports){
 module.exports={createTimeMap}
}
