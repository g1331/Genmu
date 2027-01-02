// Notated time is independent of string release, pedal-like ringing and tempo.
import { clone } from '../shared/utils.js';
import { editorSession } from '../shared/session.js';
import { std, bar, normalizeBarSfx } from './model.js';

const noteValues=[1,2,4,8,16,32,64,128,256]
function inferredValue(len){
 let best={den:4,dots:0,err:Infinity}
 for(let den of noteValues)for(let dots=0;dots<3;dots++){
  let err=Math.abs(3840/den*(2-2**(-dots))-len)
  if(err<best.err)best={den,dots,err}
 }
 return best
}
function hasPitch(c){return !!(c&&Array.isArray(c.f)&&c.f.some(n=>n!=null))}
function scoreBeats(b){
 const {beats,gaps}=inspectRhythm(b)
 const byTime=beats.map(r=>({...r,rest:!!r.rest&&!hasPitch(b.cols?.[r.x]),tie:!!r.tie&&!hasPitch(b.cols?.[r.x]),flags:Math.max(0,Math.log2(r.den)-2)}))
 for(const [x,end] of gaps)byTime.push({x,len:end-x,den:4,dots:0,flags:0,missing:true})
 return byTime.sort((a,b)=>a.x-b.x)
}
const QUINTUPLET_BEAT_LENS=[768,384,192,96]
const SEXTUPLET_BEAT_LENS=[320,160,80]
function writtenBeat(x,len,rest=false,tie=false,explicitTuplet=0){
 const isQuint=QUINTUPLET_BEAT_LENS.includes(len)&&(explicitTuplet===0||explicitTuplet===5)
 const isSext=explicitTuplet===6&&SEXTUPLET_BEAT_LENS.includes(len)
 const triplet=!isQuint&&!isSext&&[80,160,320,640,1280].includes(len)
 const scaled=isQuint?Math.round(len*5/4):isSext?Math.round(len*3/2):triplet?Math.round(len*1.5):len
 const {den,dots}=inferredValue(scaled)
 const tuplet=isQuint?5:isSext?6:triplet?3:0
 return {x,len,den,dots,tuplet,rest:!!rest,tie:!!tie}
}
function writeBeat(b,x,len,rest=false,tie=false,opts=null){
 const prevR=b.rhythm?.find(r=>r.x===x)
 const prevHasStop=Array.isArray(b.stops)&&b.stops.includes(x)
 const hasPitchAtX=!!b.cols?.[x]?.f?.some(f=>f!=null)
 const prevWasExplicitHitStop=prevHasStop&&!prevR?.rest&&!rest&&!hasPitchAtX&&len>0
 b.rhythm=(b.rhythm||[]).filter(r=>r.x!==x)
 if(len)b.rhythm.push(writtenBeat(x,len,rest,tie,opts?.tuplet||0))
 b.rhythm.sort((a,b)=>a.x-b.x)
 if(opts?.preserveStop||prevWasExplicitHitStop){
  if(b.stops)b.stops=[...new Set([...b.stops.filter(t=>t!==x),...(prevHasStop?[x]:[])])].sort((a,b)=>a-b)
 }else if(b.stops||rest){
  b.stops=[...new Set([...(b.stops||[]).filter(t=>t!==x),...(rest?[x]:[])])].sort((a,b)=>a-b)
 }
}
function beatAt(b,x){return b.rhythm?.find(r=>r.x===x)}
function hasHitAt(b,x){return !!b.hits?.some(h=>h[0]===x)}
function hasSfxAt(b,x){return !!b.sfx?.some(s=>s[0]===x)}
function editableBeatAt(b,x){
 return beatAt(b,x)??((hasHitAt(b,x)||hasSfxAt(b,x))&&!hasPitch(b.cols?.[x])?rhythmEvents(b).find(r=>r.x===x):undefined)
}
const BINARY_BEAT_LENS=[3840,3360,2880,1920,1680,1440,960,840,720,480,420,360,240,210,180,120,90,60]
const TRIPLET_BEAT_LENS=[1280,768,640,384,320,192,160,96,80]
// Clamp newly inserted beats so they neither collide with an existing next onset
// nor protrude past the barline when the active input step is wider than the room.
function fitNewBeatLen(b,x,desired){
 const want=Math.max(1,Math.round(desired||480))
 if(!b||!(b.len>x))return want
 const beats=rhythmEvents(b)
 let covered=0
 for(const r of beats){
  if(r.x>=x)break
  if(!r.secondary)covered=Math.max(covered,r.x+r.len)
 }
 let nextX=b.len
 for(const r of beats){
  if(r.x<=x)continue
  const isSec=!!(r.secondary&&r.x<covered)
  if(!isSec){nextX=r.x;break}
 }
 const room=Math.max(1,Math.round(nextX-x))
 if(want<=room)return want
 if(TRIPLET_BEAT_LENS.includes(room))return room
 const pool=TRIPLET_BEAT_LENS.includes(want)
  ?[...BINARY_BEAT_LENS,...TRIPLET_BEAT_LENS].sort((a,b)=>b-a)
  :BINARY_BEAT_LENS
 const std=pool.find(v=>v<=room)
 return std??room
}
// Strings and simultaneous hits own one written slot. A hit has no release
// instruction for the fretting hand, unlike a rest.
function replaceHitsAt(b,x,hits,len){
 const hadHit=hasHitAt(b,x)
 b.hits=(b.hits||[]).filter(h=>h[0]!==x).concat(hits).sort((a,b)=>a[0]-b[0])
 if(hadHit===!!hits.length)return
 const r=beatAt(b,x)
 if(hasPitch(b.cols?.[x])||hasSfxAt(b,x)||r?.rest||r?.tie)return
 if(hits.length){
  if(!r){
   const fitted=fitNewBeatLen(b,x,len)
   const pending=typeof globalThis!=='undefined'?globalThis.GTPEditor?.getPendingGridSpec?.():null
   const tup=(pending&&pending.len===fitted&&pending.tuplet)?pending.tuplet:0
   writeBeat(b,x,fitted,false,false,tup?{tuplet:tup}:null)
  }
 }else if(r)writeBeat(b,x,0)
}
function replaceSfxAt(b,x,sfxList,len){
 const hadSfx=hasSfxAt(b,x)
 const prevEvents=rhythmEvents(b)
 const coveredByPrimary=prevEvents.some(e=>!e.secondary&&e.x<x&&e.x+e.len>x)
 const next=[...(b.sfx||[]).filter(s=>s[0]!==x),...sfxList]
 b.sfx=typeof normalizeBarSfx==='function'?normalizeBarSfx(next,b.len||3840):next.sort((a,z)=>a[0]-z[0])
 if(!b.sfx.length)delete b.sfx
 if(hadSfx===!!sfxList.length)return
 const r=beatAt(b,x)
 if(hasPitch(b.cols?.[x])||hasHitAt(b,x)||r?.rest||r?.tie)return
 if(sfxList.length){
  if(!r&&!coveredByPrimary){
   const fitted=fitNewBeatLen(b,x,len)
   const pending=typeof globalThis!=='undefined'?globalThis.GTPEditor?.getPendingGridSpec?.():null
   const tup=(pending&&pending.len===fitted&&pending.tuplet)?pending.tuplet:0
   writeBeat(b,x,fitted,false,false,tup?{tuplet:tup}:null)
  }
 }else if(r)writeBeat(b,x,0)
}
function rhythmEvents(b){
 const beats=new Map()
 const cols=b.cols||{}
 const hits=new Set([...(b.hits||[]).map(h=>h[0]),...(b.sfx||[]).map(s=>s[0])].filter(x=>x<b.len))
 const hasHitNear=x=>{
  if(hits.has(x))return true
  for(const h of hits)if(Math.abs(h-x)<=1)return true
  return false
 }
 for(const r of b.rhythm||[]){
  if(r.len>0&&r.x<b.len&&(r.rest||r.tie||hasPitch(cols[r.x])||hasHitNear(r.x)))beats.set(r.x,r)
 }
 // Older hand-entered scores have no separate beat list. One column is
 // one onset, even when several strings have different decay times.
 let hasPitchedCols=false
 for(const [key,c] of Object.entries(cols)){
  const x=Number(key)
  if(!hasPitch(c))continue
  hasPitchedCols=true
  if(beats.has(x))continue
  const lens=Object.values(c.fx||{}).map(f=>f.len).filter(v=>v>0)
  const next=b.rhythm?.find(r=>r.x>x)
  const len=lens.length?Math.min(...lens):Math.min(480,(next?.x??b.len)-x)
  // A GP track can carry another voice under a sustained main beat.
  // Its onset is shown in TAB, but its ringing time is not another beat.
  const secondary=!!b.rhythm?.some(r=>r.x<x&&r.x+r.len>x)
  beats.set(x,{...writtenBeat(x,len),secondary})
 }
 // Hits without an explicit written beat: on hit-only bars (no pitched guitar
 // columns), span cleanly to the next onset or barline so quarter/half-note
 // percussion grooves are not capped at an eighth note. When pitched columns
 // exist, preserve the <=480 fallback so genuine missing beats still surface.
 // An overlay inside a written beat adds no time.
 const starts=[...new Set([...beats.keys(),...hits])].sort((a,b)=>a-b)
 let covered=0
 for(const [i,x] of starts.entries()){
  const r=beats.get(x)
  if(r){
   if(!r.secondary)covered=Math.max(covered,x+r.len)
  }else{
   const span=(starts[i+1]??b.len)-x
   const secondary=x<covered
   const len=(!hasPitchedCols&&!secondary)?span:Math.min(480,span)
   beats.set(x,{...writtenBeat(x,len),secondary})
   if(!secondary)covered=Math.max(covered,x+len)
  }
 }
 return starts.map(x=>beats.get(x))
}
function inspectRhythm(b){
 const beats=rhythmEvents(b),gaps=[],collisions=[]
 const hasCols=Object.values(b.cols||{}).some(c=>hasPitch(c))
 const hasHits=(Array.isArray(b.hits)&&b.hits.length>0)||(Array.isArray(b.sfx)&&b.sfx.length>0)
 // Completely empty bar is a valid whole-bar rest (matches GP8/MuseScore), never flagged red.
 if(!beats.length&&!hasCols&&!hasHits){
  return {beats,gaps:[],collisions:[],missing:0,over:0,message:'',isEmptyWholeRest:true}
 }
 let end=0
 for(const {x,len,secondary} of beats){
  if(secondary)continue
  if(x>end+1)gaps.push([end,x])
  if(x+1<end)collisions.push([x,Math.min(end,x+len)])
  end=Math.max(end,x+len)
 }
 if(end<b.len-1)gaps.push([end,b.len])
 const missing=gaps.reduce((n,[a,z])=>n+z-a,0),over=Math.max(0,end-b.len)
 const en=typeof GenmuI18n!=='undefined'&&GenmuI18n?.getLang?.()==='en'
 const label=t=>{
  const n=Math.round((t/(3840/b.d))*100)/100
  return en?(n+(n===1?' beat':' beats')):(n+' 拍')
 }
 const message=[
  missing>1?(en?'Short '+label(missing):'缺 '+label(missing)):'',
  over>1?(en?'Over '+label(over):'超 '+label(over)):'',
  collisions.length?(en?'Duration overlap':'时值重叠'):''
 ].filter(Boolean).join(' · ')
 return {beats,gaps,collisions,missing,over,message,isEmptyWholeRest:false}
}
function noteTimeChanged(b,x,before,stepArg){
 const c=b.cols?.[x],on=!!hasPitch(c),r=beatAt(b,x)
 if(before&&!on){
  if(!hasHitAt(b,x)&&!hasSfxAt(b,x))writeBeat(b,x,0)
 }else if(!before&&on){
  const defStep=stepArg!=null?stepArg:editorSession.getStep()
  const len=r?.len||fitNewBeatLen(b,x,defStep)
  const pending=typeof globalThis!=='undefined'?globalThis.GTPEditor?.getPendingGridSpec?.():null
  const tup=(!r&&pending&&pending.len===len&&pending.tuplet)?pending.tuplet:(r?.tuplet||0)
  // Record the written slot only. The performance engine may continue
  // sustaining this note until the player touches the string again.
  writeBeat(b,x,len,false,false,tup?{tuplet:tup}:null)
 }
}
// Erasing the last note or hit reduces a primary beat to zero ticks.
// Secondary voices occupy no additional time.
function durationShift(b,x,len){
 const beats=rhythmEvents(b)
 const here=beats.find(r=>r.x===x)
 if(!here||here.len===len)return null
 if(here.secondary)return len===0?null:{blocked:true}
 const next=beats.find(r=>r.x>x&&!r.secondary)
 // A continuation must not slide onto a different note when its source goes.
 if(len===0&&next?.tie)return {blocked:true}
 // Preserve intentional gaps. A pre-existing overlap has already consumed
 // part of the written duration, so don't pull the next beat back twice.
 const oldSpan=next?Math.min(here.len,next.x-x):here.len
 // Column and annotation keys must stay integral even for fractional GP lengths.
 const delta=Math.round(len-oldSpan)
 if(!delta)return null
 const from=x+oldSpan
 const ticks=[...Object.keys(b.cols||{}),...Object.keys(b.annotations||{}),
  ...(b.stops||[]),...(b.capoChanges||[]).map(c=>c[0]),...(b.tuningChanges||[]).map(c=>c[0]),
  ...(b.rhythm||[]).map(r=>r.x),...(b.hits||[]).map(h=>h[0]),...(b.sfx||[]).map(s=>s[0])].map(Number)
 // A second voice inside the edited beat stays in place. Don't collapse it
 // onto the following beat or silently turn it into a primary voice.
 if(ticks.some(t=>t>x&&t<from&&t>=x+len))return {blocked:true}
 // A single beat must not protrude past the barline in Auto shift mode.
 // Allow shortening an already-overfull beat (len < here.len) only when it
 // does not require pushing following beats forward (delta <= 0).
 if(x+len>b.len&&(len>here.len||delta>0))return {blocked:true,exceedsBar:true}
 if(!ticks.some(t=>t>=from))return null
 const overflow=delta>0&&(ticks.some(t=>t>=from&&t+delta>=b.len)||
  beats.some(r=>r.x>=from&&!r.secondary&&r.x+r.len+delta>b.len))
 if(overflow&&(!Number.isInteger(from)||!Number.isInteger(b.len)||beats.some(r=>r.x>=from&&!Number.isInteger(r.x))))return {blocked:true}
 // An implicit last beat shortened by the bar line must keep that value
 // when it moves away from the boundary.
 const tail=beats.findLast(r=>!r.secondary)
 const pin=tail&&tail.x>=from&&tail.x+tail.len===b.len&&!beatAt(b,tail.x)?tail:null
 return {delta,from,overflow,pin}
}
// Only the space up to the next beat belongs to the column. A string's
// release can extend past that beat or even past the bar line.
function pinBeat(b,r){
 if(b.rhythm?.length>=8191)return
 const next=rhythmEvents(b).find(e=>e.x>r.x&&!e.secondary)
 const len=Math.min(r.len,(next?.x??b.len)-r.x)
 b.rhythm=[...(b.rhythm||[]),writtenBeat(r.x,len)].sort((a,b)=>a.x-b.x)
}
function shiftDurationTail(b,{delta,from,overflow,pin}){
 if(pin)pinBeat(b,pin)
 if(overflow){
  const next=carryColumn(b,from,delta)
  next.len=b.len
  return next
 }
 applyTimeMap(b,t=>t>=from?t+delta:t)
}
function barSplice(b,x,n,remove){
 const z=x+n
 const map=t=>t<x?t:remove?(t<z?null:t-n):t+n
 applyTimeMap(b,map)
 if(!x)b.name=''
}
function carryColumn(b,x,size){
 // Keep whole written attacks together, including their percussion and
 // annotations. Walk back if the proposed split crosses a written beat.
 const beats=rhythmEvents(b).filter(r=>!r.secondary)
 let split=b.len-size
 for(const r of beats.slice().reverse())if(r.x>=x&&r.x<split&&r.x+r.len>split)split=r.x
 split=Math.max(x,split)
 const next=bar(b.n,b.d)
 for(const k of ['cols','hits','stops','rhythm','annotations','capoChanges','tuningChanges','sfx'])if(b[k])next[k]=clone(b[k])
 applyTimeMap(next,t=>t>=split?t-split:null)
 applyTimeMap(b,t=>t>=split?null:t>=x?t+size:t)
 if(!x)b.name=''
 return next
}
// Move annotations and percussive events on the same axis as the notes.
// Section and tempo changes stay pinned to the measure.
function applyTimeMap(b,map){
 const keyed=src=>Object.fromEntries(Object.entries(src).flatMap(([key,v])=>{
  const a=map(+key)
  return a==null?[]:[[a,v]]
 }))
 if(b.cols)b.cols=keyed(b.cols)
 if(b.annotations)b.annotations=keyed(b.annotations)
 if(b.hits)b.hits=b.hits.flatMap(([t,...v])=>{
  const a=map(t)
  return a==null?[]:[[a,...v]]
 })
 if(b.stops)b.stops=b.stops.map(map).filter(t=>t!=null)
 if(b.rhythm)b.rhythm=b.rhythm.flatMap(r=>{
  const at=map(r.x)
  return at==null?[]:[{...r,x:at}]
 })
 if(b.capoChanges){
  b.capoChanges=b.capoChanges.flatMap(([t,cs])=>{
   const a=map(t)
   return a==null?[]:[[a,cs]]
  })
  if(!b.capoChanges.length)delete b.capoChanges
 }
 if(b.tuningChanges){
  b.tuningChanges=b.tuningChanges.flatMap(([t,s,m,r])=>{
   const a=map(t)
   return a==null?[]:[[a,s,m,r??0]]
  })
  if(!b.tuningChanges.length)delete b.tuningChanges
 }
 if(b.sfx){
  b.sfx=b.sfx.flatMap(([t,...rest])=>{
   const a=map(t)
   return a==null?[]:[[a,...rest]]
  })
  if(!b.sfx.length)delete b.sfx
 }
}

export {
 noteValues, inferredValue, hasPitch, scoreBeats, QUINTUPLET_BEAT_LENS, SEXTUPLET_BEAT_LENS,
 writtenBeat, writeBeat, beatAt, hasHitAt, hasSfxAt, editableBeatAt,
 BINARY_BEAT_LENS, TRIPLET_BEAT_LENS, fitNewBeatLen, replaceHitsAt, replaceSfxAt,
 rhythmEvents, inspectRhythm, noteTimeChanged, durationShift, pinBeat, shiftDurationTail,
 barSplice, carryColumn, applyTimeMap,
};
