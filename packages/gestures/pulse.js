

import { clamp } from '../shared/utils.js';
import { random } from '../score/clock.js';

// One score-relative pulse drives both hands, not a random walk per MIDI note.
// Adjacent beats share momentum. Rests, explicit changes and the end are anchors.
export function pulseMap(p,tm){
 const depth=clamp(p.human/60*(p.timeFeel??64)/64,0,1.75)
 const grid=[],points=new Map()
 let anchor=true,lastTick=-Infinity,lastTempo=p.base
 for(const [i,b] of p.bars.entries()){
  const start=tm.bars[i].tick,meter=b.d===8&&b.n>=6&&b.n%3===0?1440:960
  const positions=new Set(Object.keys(b.cols).map(Number))
  if(p.withBody)for(const h of b.hits||[])positions.add(h[0])
  const boundaries=new Set(b.stops||[])
  // GP expands the same tempo at the top of every bar. Keep the motion
  // continuous until a real change in speed, pause, or section begins.
  for(const [x,bpm] of b.tempo){
   if(Math.abs(bpm-lastTempo)>.0001)boundaries.add(x)
   lastTempo=bpm
  }
  for(const x of boundaries)positions.add(x)
  if(b.section||b.repeatStart||!positions.size)anchor=true
  for(const x of [...positions].sort((a,b)=>a-b)){
   if(boundaries.has(x))anchor=true
   let c=b.cols[x],t=start+x
   if(!c?.f.some(f=>f!=null)&&!(p.withBody&&b.hits?.some(h=>h[0]===x)))continue
   let v=c?.v??70,beat=tm.at(t),quarter=tm.at(t+960)-beat
   let reset=anchor||t-lastTick>meter*1.53
   grid.push({t,v,beat,x,meter,reset,quarter,anchor:!x,weight:c?.f.filter(f=>f!=null).length||1})
   anchor=false;lastTick=t
  }
 }
 const noise=random(86541)
 let drift=0,turn=0,previous=0
 for(let j=0;j<grid.length;j++){
  let e=grid[j],next=grid[j+1],prev=grid[j-1]
  const dt=prev?e.beat-prev.beat:e.quarter,gap=next?next.beat-e.beat:e.quarter
  const final=!next||next.reset
  const unit=e.quarter*e.meter/960,move=clamp(dt/unit,.09,1)
  const group=e.x%e.meter===0,sub=e.x%e.meter===e.meter/2
  if(e.reset){turn=0;drift=0;previous=0}
  // A preparatory motion carries on for several attacks. Increased density,
  // accents and release at punctuation change its direction.
  let rise=(e.v-(prev?.v??e.v))/20,build=((next?.v??e.v)-e.v)/21
  let change=(dt-gap)/Math.max(unit,.001)
  turn=(1-.37*move)*turn+Math.sqrt(move)*.59*(noise()-.5)
  const drive=clamp(.50*rise+.38*build+.33*change+.08*(e.weight-1),-.72,.78)
  drift=clamp((1-.45*move)*drift+move*(turn-drive*.37),-.78,.78)
  const lean=(final?.47:next&&grid[j+2]?.reset?.20:0)+(group?-.17:sub?.17:.055)
  const cap=Math.min(.013,.024*unit,.061*dt,.061*gap)
  const goal=depth*cap*(drift+lean)*(e.anchor?.37:1)
  const bound=Math.min(cap,Math.max(0,depth*cap))
  const step=Math.min(.0058,.029*dt)
  const shift=e.reset?0:clamp(clamp(goal,previous-step,previous+step),-bound,bound)
  previous=shift
  points.set(e.beat,{shift,colour:cap>0?shift/cap:0,reset:e.reset})
 }
 return points
}
export function moveGestures(p,tm,events,from){
 const map=pulseMap(p,tm)
 for(const e of events){
  let m=map.get(e.beat)
  if(!m)continue
  // When seeking, keep every component of a gesture together at the boundary.
  const d=e.beat<=from+.00001?0:m.shift
  const before=e.at
  e.at=Math.max(from,e.at+d)
  e.end+=e.at-before
  if(e.notatedEnd!=null)e.notatedEnd+=map.get(e.notatedEnd)?.shift??0
  if(e.s<6&&e.fx.edge!=null&&e.fx.nail==null&&!e.fx.link&&!e.fx.slide&&!e.fx.force&&!e.fx.accent&&!e.sweep){
   e.fx.edge=clamp(e.fx.edge-.037*m.colour,.055,.98)
   if(e.fx.retouch)e.fx.retouch*=1-.25*m.colour
  }
 }
}