import { clamp } from '../shared/utils.js';
import { random } from '../score/clock.js';
import {
 buildTuningTimeline, std, effectiveCapoAt, toneDefaults, hasAnyTapH,
 columnRightTapStrings, hasExplicitPerStringRightTap, isStringTapH, columnAutoPercLevel,
 isStringRightTap, harmonicSemitonesAboveOpen, shortStringChimeMidi, stoppedHarmonic,
 normalizeCapos, isUniformCapo, normalizeAcoustics, syncActiveTrack,
} from '../score/model.js';
import { octaveHarmonic } from '../score/import-gp.js';
import { getBank } from '../instrument/bank-provider.js';
import { WOOD228_STEEL_CAL } from '../instrument/instrument-profile.js';
import { getSampleResolver } from '../instrument/sample-resolver.js';
import { firstStringEngine } from '../audio/first-string.js';
import { melodyPlan } from '../gestures/melody.js';
import { alternatingHand, clippedStroke } from '../gestures/hands.js';
import { pluckPlan, pluckTake } from '../gestures/plucking.js';
import { contactLayer, makeFan, fingerFan, strokeSound } from '../gestures/roll.js';
import { boardStroke, isDeadStroke, quickReturn, returnScale, jointStrike, quietReturn } from '../gestures/soundboard.js';
import { pinchedChord } from '../gestures/pinch.js';
import { expression, resolveFingers } from '../gestures/fretting.js';
import { moveGestures } from '../gestures/pulse.js';
import { hitEvent } from '../engine/strike.js';
import { travel, slideJoins, connectSlides, collectSlides } from '../engine/slide.js';
import {
 isWood228, wood228PickHarmonic, wood228PickCleanString, wood228PolishStrokes, normalizePlaybackEngine,
} from '../engine/wood228.js';
import { strikeNodes } from '../engine/harmonics.js';
import { planPlucks } from '../engine/pluck.js';
import { planNodeContact, planThumbContact } from '../engine/radiation.js';
import { melodyTakes } from '../engine/takes.js';
import { planTreble } from '../engine/treble.js';
import { resonanceTrack } from '../engine/coupling.js';

function steelPitchComp(cents,scale=.79){
 const shift=Math.round(cents/100)*100
 return shift+clamp(cents-shift,-30,30)*scale
}
function steelNominalRms(rms){
 return Math.max(.011,Math.pow(rms,.85)*Math.pow(.049,.15))
}
function buildTrackTuningTimeline(p,tm){
 if(typeof buildTuningTimeline==='function')return buildTuningTimeline(p,tm)
 const base=[...(p.tuning||std)]
 return {hasChanges:false,openMidiAtTick:s=>base[s],openMidiAtSec:s=>base[s],pegDetuneForEvent:()=>null}
}
function pickHarmonicBankFallback(s,pitchMidi,velocity,layer,t,human,resolver=null){
 const bank=getBank()
 const isOk=cid=>resolver?resolver.isSelectable(bank,cid):Boolean(typeof bank!=='undefined'&&bank[cid])
 if(typeof bank!=='undefined'&&bank.rh_0_2_2){
  const prefL=velocity<78?1:velocity<98?2:3
  const tryLayers=prefL===1?[1,2,3]:prefL===2?[2,1,3]:[3,2,1]
  let srcS=s,srcP=2,chosenL=prefL,bestScore=Infinity,found=false
  for(let cs=0;cs<6;cs++){
   for(const k of [2,3,4]){
    const err=Math.abs(pitchMidi-(std[cs]+12*Math.log2(k)))
    const baseScore=err+Math.abs(cs-s)*.15
    for(let li=0;li<tryLayers.length;li++){
     const cl=tryLayers[li],cid='rh_'+cs+'_'+k+'_'+cl
     if(!isOk(cid))continue
     const score=baseScore+li*.05
     if(score<bestScore){bestScore=score;srcS=cs;srcP=k;chosenL=cl;found=true}
    }
   }
  }
  const id=found?'rh_'+srcS+'_'+srcP+'_'+chosenL:''
  const rec=id?bank[id]:null
  if(rec){
   const srcMidi=std[srcS]+12*Math.log2(srcP)
   return {
    id,
    detune:100*(pitchMidi-srcMidi)-rec[3]+human*1.45*Math.sin(13*t+s),
    gain:.024*Math.pow(velocity/84,1.06)/Math.max(.028,rec[2]),
    delay:0
   }
  }
 }
 const openId=s+'_0_'+layer
 const openRec=typeof bank!=='undefined'&&isOk(openId)?bank[openId]:null
 if(openRec){
  const partial=clamp(Math.round(2**((pitchMidi-std[s])/12)),2,6)
  return {
   id:['node',s,partial,layer].join(':'),
   detune:100*(pitchMidi-std[s]-12*Math.log2(partial))-steelPitchComp(openRec[3],.93)+human*1.9*Math.sin(13*t+s),
   gain:.38*Math.pow(velocity/88,1.2)*(s>=4?1.15:.89),
   delay:0
  }
 }
 return null
}
function performanceNotes(p,tm,from=0){
 const bank=getBank()
 const tuningTl=buildTrackTuningTimeline(p,tm)
 const sampleResolver=typeof getSampleResolver==='function'?getSampleResolver(p):null
 const selPol=sampleResolver?.profile?.selectionPolicy
 const plainSoftMax=selPol?.plain?.softMax??60
 const plainFirmMin=selPol?.plain?.firmMin??89
 const velGamma=selPol?.gamma??1.37
 const voices=melodyPlan(p,tm)
 const subtle=clamp((p.timeFeel??64)/64,0,1.35)
 const panelByBeat=new Map(),handMap=alternatingHand(p,tm),pluckMap=pluckPlan(p,tm)
 let priorStroke,priorTick=-1,priorTime=-1
 let nextColumn=new Map(),nextTime=new Map(),previous
 const strOnsetTicks=Array.from({length:6},()=>[])
 const stopTicks=[]
 for(let [i,b] of p.bars.entries()){
  const bt=tm.bars[i].tick
  for(const sx of b.stops||[])stopTicks.push(bt+sx)
  for(const sfx of b.sfx||[])if(sfx[1]==='choke')stopTicks.push(bt+sfx[0])
  if(!Array.isArray(b.stops))for(const r of b.rhythm||[])if(r.rest&&!b.cols?.[r.x]?.f?.some(f=>f!==null))stopTicks.push(bt+r.x)
  for(let [key,c] of Object.entries(b.cols))if(c.f.some(f=>f!==null)){
   const absT=bt+(+key)
   if(previous){nextColumn.set(previous,c);nextTime.set(previous,tm.at(absT))}
   previous=c
   for(let s=0;s<6;s++)if(c.f[s]!=null)strOnsetTicks[s].push(absT)
  }
 }
 for(let s=0;s<6;s++)strOnsetTicks[s].sort((a,z)=>a-z)
 stopTicks.sort((a,z)=>a-z)
 const nextStringCutoffTick=(s,t)=>{
  let cut=Infinity
  const arr=strOnsetTicks[s]
  for(let k=0;k<arr.length;k++){if(arr[k]>t){cut=arr[k];break}}
  for(let k=0;k<stopTicks.length;k++){if(stopTicks[k]>t){cut=Math.min(cut,stopTicks[k]);break}}
  return cut
 }
 const voiceGaps=new Map(),plateStateBySpot=new Map()
 const hitPoolState={tap:-1,slap:-1,wood:-1}
 const pickHitPool=(pool,idx,salt,prev)=>{
  const n=pool.length
  if(n<=1)return pool[0]
  let k=Math.floor(((idx+1)*.61803398875*n+salt)%n)
  if(k<0)k+=n
  if(pool[k]===prev)k=(k+1+(idx%Math.max(1,n-1)))%n
  return pool[k]
 }
 const HIT_TAP_POOL=[2,0,6,4,8,1,5,9,3,7,10]
 const HIT_SLAP_POOL=[4,3,1,2,5,0,6]
 const HIT_WOOD_POOL=[1,2,3,4,5,0]
 let events=[],cuts=[],chokeTimes=[],last=[],hitIndex=0,slapIndex=0,rand=random(1638),human=p.human/100
 for(let [i,b] of p.bars.entries()){
  const barCapos=typeof effectiveCapoAt==='function'?effectiveCapoAt(p,i):Array(6).fill(p.capo||0)
  const pBar=barCapos.every(v=>v===(p.capo||0))?p:{...p,tuning:p.tuning.map((v,idx)=>v+barCapos[idx]),capo:0}
  const sounding=x=>b.cols[x]?.f.some(f=>f!=null)
  for(let x of b.stops||[])if(!sounding(x))cuts.push(tm.at(tm.bars[i].tick+x))
  for(const sfx of b.sfx||[])if(sfx[1]==='choke'){const ct=tm.at(tm.bars[i].tick+sfx[0]);cuts.push(ct);chokeTimes.push(ct)}
  for(const r of b.rhythm||[])if(r.rest&&sounding(r.x)){
   const tick=tm.bars[i].tick+r.x
   voiceGaps.set(tm.at(tick),tm.at(tick+r.len))
  }
  if(p.withBody)for(let h of b.hits||[]){
   let [x,v,type='body']=h
   let beat=tm.at(tm.bars[i].tick+x)
   let j=hitIndex++
   if(beat>=from-.00001){
    let pm=type==='pm'||(p.pmBass&&((type==='body'&&h[3]==null)||(type==='tap'&&b.annotations?.[x]==='底')))
    let body=hitEvent(pm?(h[5]!=null?[x,v,'body',2,0,h[5]]:[x,v,'body',2,0]):h,j,beat,human,from)
    if(type==='tap'&&!pm&&h[4]===2){
     let v=b.cols[x]?.v??Object.values(b.cols)[0]?.v??88
     body.gain*=clamp(v/88,.45,1.05)
    }
    if(type==='tap'&&!pm&&h[4]===1)body.gain*=1.48
    const chord=b.cols[x],damped=chord&&chord.f.every((f,s)=>f==null||chord.fx?.[s]?.dead)
    let deadMask=0
    if(chord){
     if(chord.mode==='mute'||chord.mode==='choke'||chord.choke)deadMask=63
     else for(let s=0;s<6;s++)if(chord.f[s]!=null&&chord.fx?.[s]?.dead)deadMask|=1<<s
    }
    if(!pm&&h[4]===4)body.gain*=1.52
    // 68 is the original unity gain. Keep saved slider values acoustically stable.
    const palm=(p.pmLevel??toneDefaults.pmLevel)/68
    if(pm&&palm===0)continue
    if(pm){
     body.id=body.id.replace('hit_','kick_')
     body.detune*=.42
     body.gain*=palm*(damped?1.01:1.12)
     body.fx.hitSpot=2;body.fx.hitHand=0
    }
    if(deadMask)body.fx.deadMask=deadMask
    if(deadMask===63)body.fx.chordDamped=true
    if(pm){body.fx.pm=true;body.gain*=1.59*(x===0?1.06:x%1920===0?1:.94)}
    const spotKey=pm?'pm':String(body.fx.hitSpot??0)
    const prevPlate=plateStateBySpot.get(spotKey)
    let plateCarry=0,plateCount=0
    if(prevPlate){
     const dtHit=body.at-prevPlate.at
     if(dtHit>.005&&dtHit<.38){
      plateCarry=clamp(prevPlate.energy*Math.exp(-dtHit/.19),0,.85)
      plateCount=prevPlate.count+1
     }
    }
    const hitEnergy=clamp(Math.pow(v/78,.85),.35,1.25)
    plateStateBySpot.set(spotKey,{at:body.at,energy:clamp(plateCarry*.55+.72*hitEnergy,0,1.25),count:plateCount})
    if(plateCarry>0){
     body.fx.plateCarry=plateCarry
     body.fx.plateSign=plateCount%2===1?1:-1
    }
    const hitStart=events.length;events.push(body)
    const hitSalt=Math.round(beat*13)+j*3
    if(!pm&&h[4]===4){
     const tapIdx=pickHitPool(HIT_TAP_POOL,j,hitSalt,hitPoolState.tap)
     hitPoolState.tap=tapIdx
     contactLayer(events,beat,body.at,'tap'+tapIdx,.43*body.gain,580+18*Math.sin(j*2.3),.116,235,1930,true)
    }
    if(pm){
     const tapIdx=pickHitPool(HIT_TAP_POOL,j,hitSalt+1,hitPoolState.tap)
     hitPoolState.tap=tapIdx
     const slapIdx=pickHitPool(HIT_SLAP_POOL,j,hitSalt+2,hitPoolState.slap)
     hitPoolState.slap=slapIdx
     const woodIdx=pickHitPool(HIT_WOOD_POOL,j,hitSalt+3,hitPoolState.wood)
     hitPoolState.wood=woodIdx
     const pmDetuneShift=plateCarry>0?(body.fx.plateSign*14*plateCarry):0
     contactLayer(events,beat,body.at+.001,'tap'+tapIdx,body.gain*.148,110+42*Math.sin(j*1.73)+pmDetuneShift,.052,275,3650,true)
     contactLayer(events,beat,body.at,'slap'+slapIdx,body.gain*.105,45*Math.sin(j*2.17)-pmDetuneShift,.037,1170,7500,true)
     contactLayer(events,beat,body.at,'wood'+woodIdx,body.gain*.18,145+29*Math.sin(j*1.39)+pmDetuneShift,.124,78,1180,true)
    }
    const hitScale=Math.max(0,(p.hitVolume??74)/74)
    for(let k=hitStart;k<events.length;k++){
     events[k].fx.hitGain=hitScale
     if(body.fx.hitTone&&k>hitStart)events[k].fx.hitTone=body.fx.hitTone
    }
    panelByBeat.set(beat,events.slice(hitStart))
   }
  }
  if(Array.isArray(b.sfx)&&b.sfx.length){
   const hitScale=Math.max(0,(p.hitVolume??74)/74)
   for(const sfx of b.sfx){
    const [sx,kind,vel=80,arg=0,durTicks=0]=sfx
    const absTick=tm.bars[i].tick+sx
    const beat=tm.at(absTick)
    if(beat<from-.00001||hitScale<=0)continue
    const at=Math.max(from,beat+human*.002*Math.sin(absTick*.07))
    const seed=Math.abs(Math.floor(absTick/60)+i*31+kind.charCodeAt(0)*7)
    const vScale=Math.pow(clamp(vel,16,127)/82,1.12)
    if(kind==='golpe'){
     const isThumb=arg===1
     const tapId='tap'+[1,3,5,8,9][seed%5]
     const slapId='slap'+[1,2,5,6][seed%4]
     const woodId='wood'+(1+(seed%5))
     if(bank[tapId])events.push({id:tapId,beat,at,end:at+(isThumb?.042:.032),gain:.62*vScale,delay:0,detune:(isThumb?-140:180)+human*25*Math.sin(seed),s:6,fx:{body:true,hit:true,golpeHit:true,golpeThumb:isThumb,hitGain:hitScale}})
     if(bank[slapId])events.push({id:slapId,beat,at,end:at+.028,gain:.42*vScale,delay:0,detune:(isThumb?-60:220),s:6,fx:{texture:true,hit:true,low:isThumb?1350:2150,high:12600,hitGain:hitScale}})
     if(bank[woodId])events.push({id:woodId,beat,at:at+.0008,end:at+.072,gain:.18*vScale*(isThumb?1.25:.85),delay:0,detune:isThumb?-40:95,s:6,fx:{texture:true,hit:true,low:155,high:1750,hitGain:hitScale}})
    }else if(kind==='brush'){
     const rawDur=tm.at(absTick+(durTicks||480))-beat
     const swishDur=clamp(rawDur,.075,1.8)
     const bId='brush'+(seed%8),bkId='back'+(seed%6)
     if(bank[bId])events.push({id:bId,beat,at,end:at+swishDur,gain:.44*vScale,delay:0,detune:human*30*Math.sin(seed),s:6,fx:{body:true,hit:true,bodyBrush:true,hitGain:hitScale}})
     if(bank[bkId])events.push({id:bkId,beat,at:at+.004,end:at+swishDur,gain:.26*vScale,delay:0,detune:-45+human*25*Math.cos(seed),s:6,fx:{body:true,hit:true,bodyBrush:true,hitGain:hitScale}})
    }else if(kind==='scrape'){
     const isUp=arg===1
     const rawDur=tm.at(absTick+(durTicks||480))-beat
     const scrapeDur=clamp(rawDur,.075,1.6)
     const scId='scrape'+(seed%4)
     if(bank[scId])events.push({id:scId,beat,at,end:at+scrapeDur,gain:.82*vScale,delay:0,detune:0,s:6,fx:{body:true,hit:true,woundScrape:true,scrapeUp:isUp,hitGain:hitScale}})
    }else if(kind==='choke'){
     const bkId='back'+(seed%6),tapId='tap'+((seed+2)%10)
     if(bank[bkId])events.push({id:bkId,beat,at,end:at+.055,gain:.34*vScale,delay:0,detune:-95+human*20*Math.sin(seed),s:6,fx:{body:true,hit:true,chokeHit:true,hitGain:hitScale}})
     if(bank[tapId])events.push({id:tapId,beat,at:at+.001,end:at+.038,gain:.22*vScale,delay:0,detune:-120,s:6,fx:{texture:true,hit:true,low:160,high:2250,hitGain:hitScale}})
    }
   }
  }
  for(let [key,c] of Object.entries(b.cols)){
   let t=tm.bars[i].tick+(+key),beat=tm.at(t)
   const beatCapos=typeof effectiveCapoAt==='function'?effectiveCapoAt(p,i,+key):barCapos
   const beatBaseTuning=tuningTl.hasChanges?[0,1,2,3,4,5].map(idx=>tuningTl.openMidiAtTick(idx,t)):p.tuning
   const pBeat=(!tuningTl.hasChanges&&beatCapos.every(v=>v===(p.capo||0)))?p:{...p,tuning:beatBaseTuning.map((v,idx)=>v+beatCapos[idx]),capo:0}
   let order=c.f.map((f,s)=>f!=null?s:-1).filter(s=>s>=0)
   const pitchedCount=order.filter(s=>!(c.mode==='mute'||c.fx?.[s]?.dead)).length
   const arpDir=!c.tambora&&pitchedCount>=2&&(c.arpeggio==='down'||c.arpeggio==='up')?c.arpeggio:null
   const strokeDir=c.tambora?null:(arpDir||(!c.arpeggio&&(c.mode==='down'||c.mode==='up')?c.mode:null))
   let sweep=!!strokeDir
   if(strokeDir!=='up')order.reverse()
   const useSpread=!c.arpeggio||!!arpDir
   let spread=(useSpread?c.spread:null)??(arpDir?Math.min(.24,(.092+.020*Math.max(0,order.length-2))*(1+human*(rand()-.5)*.22)):sweep?(strokeDir==='down'?.054:.036)*Math.min(1,(order.length-1)/4)*(1+human*(rand()-.5)*.48):.012*human)
   const roomToNext=Math.max(.008,(nextTime.get(c)??tm.time)-beat)
   if(useSpread&&c.brushTicks){
    let written=tm.at(t+c.brushTicks)-beat
    const width=(Math.abs(order.at(-1)-order[0])||0)/5
    let stroke=c.brushTicks>65?written:Math.sqrt(written*(.009+.024*width))
    spread=Math.min(.28,stroke)*(1+human*(rand()-.5)*.39)
   }
   // A glancing strike passes the strings in a single accelerating gesture.
   // Keep its time of travel distinct from a broad brush and a flat strike.
   if(c.am){
    let span=Math.abs(order.at(-1)-order[0])||0
    let written=c.brushTicks?tm.at(t+c.brushTicks)-beat:0
    let travel=.009+.0064*span
    let seconds=(written?clamp(.56*travel+.44*written,travel*.68,travel*1.66):travel)
    spread=sweep&&span?seconds*(c.mode==='up'?.78:1)*clamp(1.38-c.v*.0045,.81,1.22)*(1+human*.19*Math.sin(t*.107)):Math.min(.004,.00094*span)
   }
   if(sweep&&!c.am&&!c.tapH&&order.length>3&&spread<.035)spread*=1+.09*(order.length-3)
   if(c.roll&&!c.am&&!c.tapH)spread=Math.min(.022,.0044*(order.length-1))
   if(c.tambora&&!c.am&&!c.tapH)spread=Math.min(.0035,.0008*Math.max(1,order.length-1))
   spread=Math.min(spread,.48*roomToNext)
   const first=events.length
   let shift=human*(rand()-.5)*.010*(c.mode==="pick"||c.mode==="mute"?.49*subtle:1)
   // A return brush follows the departing hand. Fractionally delay its
   // top string, with less displacement during very fast passages.
   if(sweep&&!c.am&&!c.tapH&&order.length>=2&&beat>0){
    let room=Math.min(.009,Math.max(0,((nextTime.get(c)??tm.time)-beat)*.055))
    shift+=room*human*((c.mode==='up'?.84:-.42)+.55*Math.sin(beat*7.1))
   }
   let dead=order.filter(s=>c.fx?.[s]?.dead).length
   const board=boardStroke(c)
   const hand=handMap.get(c)
   if(hand){
    shift=shift*(1-.67*Math.min(1,hand.hand))+hand.offset
    spread=Math.min(roomToNext*.43,spread*hand.width)
    for(let h of panelByBeat.get(beat)||[]){
     const dt=Math.max(from-h.at,hand.offset)
     h.at+=dt;h.end+=dt
    }
   }
   const plan=makeFan(c,order,beat,Math.max(beat+shift,from),from,nextTime.get(c)??tm.time,human,tm.at(t+960)-beat,priorTime)
   const pinch=(arpDir||c.tambora)?null:pinchedChord(pBeat,c,order,t,roomToNext,tm.at(t+960)-beat,pluckMap.get(c))
   // A muted backswing after a nail stroke already has a return dynamic.
   // Don't also apply the clipped alternating-hand gesture to the same X.
   const nailReturn=priorStroke?.am&&c.mode==='up'&&!c.slap&&isDeadStroke(c)&&
    c.returnStyle!=='light'&&quickReturn(t-priorTick,beat-priorTime)&&typeof isWood228==='function'&&isWood228(p)
   const recovery=returnScale(priorStroke,c,t-priorTick,beat-priorTime,p,nailReturn)
   const quiet=recovery<1||nailReturn
   if(order.length){priorStroke=c;priorTick=t;priorTime=beat}
   const clipped=!nailReturn&&hand&&hand.dead&&order.length>=2&&!c.am
   if(board)spread=.0013+.0004*order.length
   if(quiet)spread=Math.min(spread,.006+.008*recovery)
   const colHasTapH=typeof hasAnyTapH==='function'?hasAnyTapH(c):!!c.tapH
   const rhtStrings=typeof columnRightTapStrings==='function'?columnRightTapStrings(c):(c.rightTap?order.filter(s=>!c.fx?.[s]?.dead&&c.fx?.[s]?.pitch==null):[])
   const hasExplicitRht=typeof hasExplicitPerStringRightTap==='function'?hasExplicitPerStringRightTap(c):false
   const rhtTop=rhtStrings.length?Math.min(...rhtStrings):0
   if(colHasTapH){
    strikeNodes(events,c,order,t,beat,shift,from,human,p)
    if(c.tapH||order.every(s=>typeof isStringTapH==='function'?isStringTapH(c,s):!!c.fx?.[s]?.tapH))spread=.0038
    slapIndex++
   }
   const autoPerc=typeof columnAutoPercLevel==='function'
    ?columnAutoPercLevel(c)
    :(c.autoPerc===false?0:(typeof c.autoPerc==='number'&&Number.isFinite(c.autoPerc)?clamp(c.autoPerc,0,100)/100:1))
   if(!board&&!quiet&&!clipped&&(dead||c.slap)&&!c.thumb&&!colHasTapH&&!c.am&&beat>=from-.00001&&autoPerc>0){
    let j=slapIndex++,at=Math.max(from,beat+shift)
    let gain=(c.slap?.165:(sweep?.28:1)*(.044+.020*Math.min(4,dead)))*c.v/85
    if(autoPerc<1)gain*=autoPerc
    let slapDeadMask=0
    if(c.mode==='mute'||c.mode==='choke'||c.choke)slapDeadMask=63
    else for(let s=0;s<6;s++)if(c.f[s]!=null&&c.fx?.[s]?.dead)slapDeadMask|=1<<s
    const slapFx=autoPerc<1?{slap:true,autoPercScaled:true}:{slap:true}
    if(slapDeadMask)slapFx.deadMask=slapDeadMask
    if(slapDeadMask===63)slapFx.chordDamped=true
    events.push({id:'slap'+(j*3%7),beat,at,end:at+.105,gain,delay:0,detune:-40+human*65*Math.sin(j*4.3),s:6,fx:slapFx})
   }
   // Audible impact of loose muted strings still loads the bridge. Let
   // the body decay independently from the much shorter dry string note.
   if(!board&&!quiet&&!clipped&&!colHasTapH&&!c.am&&beat>=from-.00001&&order.length&&(c.slap||c.thumb||dead)&&autoPerc>0){
    let at=Math.max(from,beat+shift),j=(Math.round(t/120)+order[0]+order.length)%7
    let low=order.some(s=>s>=4),v=(c.v/88)**1.13
    let gain=(c.thumb?.154:c.slap?.39:dead===order.length?.060:.065)*(low?1:.66)*v
    if(autoPerc<1)gain*=autoPerc
    events.push({id:'body'+j,beat,at,end:at+.186,gain,delay:0,detune:-17+human*38*Math.sin(t*3.1),s:6,fx:autoPerc<1?{hand:true,autoPercScaled:true}:{hand:true}})
   }
   // One contact for the hand. A note contributes its own pitched response only.
   let impact=(p.amLevel??52)/52
   if(c.am&&c.glance)impact*=.72
   let amPercImpact=autoPerc<1?impact*autoPerc:impact
   if(c.am&&order.length&&amPercImpact>0&&beat>=from-.00001){
    // A broad hand impulse travels through the strings into the soundboard.
    // Its low modes couple even on a glancing stroke with a quiet pitched onset.
    let impulse=hitEvent([0,70,'body',2,0],Math.floor(t/240),beat,human,from)
    impulse.fx=autoPerc<1?{hand:true,autoPercScaled:true}:{hand:true}
    impulse.gain=(c.glance?.17:.18)*(p.amLevel??52)/52*(c.v/88)**.72
    if(c.muteHigh)impulse.gain*=1.12
    if(autoPerc<1)impulse.gain*=autoPerc
    events.push(impulse)
   }
   if(c.am&&order.length&&amPercImpact>0&&beat>=from-.00001){
    let closed=order.filter(s=>c.mode==='mute'||c.fx?.[s]?.mute||c.fx?.[s]?.dead).length/order.length
    let v=order.reduce((n,s)=>n+(c.fx?.[s]?.force??c.v),0)/order.length
    let j=(Math.round(t/120)*13+order[0]*3+order.length+Math.floor(beat*7))%7
    let at=Math.max(from,beat+shift),scale=[.67,1.08,.97,1.26,.89,1.05,1][j]
    let gain=amPercImpact*((sweep?.164:.178)-.052*closed)*(.6*scale+.4)*(v/86)**1.1
    if(closed>0)events.push({id:'body'+j,at,beat,end:at+.16,delay:.002,gain:.18*closed*amPercImpact*(v/86),s:6,detune:65+16*j,fx:autoPerc<1?{hand:true,autoPercScaled:true}:{hand:true}})
    events.push({id:'slap'+j,at,beat,end:at+.072,delay:.001,gain,s:6,detune:-95+human*87*Math.sin(j*2.6+t),fx:autoPerc<1?{amContact:true,closed,nearBridge:!!c.nearBridge,autoPercScaled:true}:{amContact:true,closed,nearBridge:!!c.nearBridge}})
   }
   if(c.tambora&&!c.am&&!c.tapH&&!board&&order.length&&beat>=from-.00001){
    const at=Math.max(from,beat+shift),seed=Math.floor(t/120)+order[0]
    const hitScale=Math.max(0,(p.hitVolume??74)/74)
    const bridgeHit=hitEvent([0,clamp(Math.round(c.v*.94),28,124),'body',1,0],seed,beat,human,from)
    bridgeHit.at=at;bridgeHit.end=at+.32;bridgeHit.gain*=.88
    bridgeHit.fx={...bridgeHit.fx,body:true,hit:true,tamboraHit:true,hitGain:hitScale}
    events.push(bridgeHit)
    contactLayer(events,beat,at,'wood'+(1+(Math.abs(seed)%5)),.24*(c.v/86),-65,.095,95,1850,true)
    events.at(-1).fx.hitGain=hitScale
   }
   for(let [j,s] of order.entries()){
    const strCapo=beatCapos[s],strBaseMidi=beatBaseTuning[s]
    const strTapH=typeof isStringTapH==='function'?isStringTapH(c,s):!!c.fx?.[s]?.tapH
    const strRightTap=typeof isStringRightTap==='function'?isStringRightTap(c,s):(!!c.rightTap&&!c.fx?.[s]?.dead&&c.fx?.[s]?.pitch==null)
    let f=c.f[s],fx={...c.fx?.[s],am:!!c.am},mute=c.mode==='mute'||fx.mute||fx.dead
    const rhFinger=Number.isInteger(fx.rhFinger)&&fx.rhFinger>=0&&fx.rhFinger<=4?fx.rhFinger:null
    if(rhFinger!=null)fx.rhFinger=rhFinger;else delete fx.rhFinger
    if(strTapH)fx.tapH=true
    else delete fx.tapH
    if(fx.pitch!=null){
     // Derive exact onset pitch from physical harmonic interval BEFORE slideJoins()
     const settledBase=tuningTl.hasChanges?tuningTl.openMidiAtTick(s,t,{settled:true}):strBaseMidi
     const capoShift=Number.isFinite(fx.capoShift)?fx.capoShift:0
     const semiAbove=typeof harmonicSemitonesAboveOpen==='function'
      ?harmonicSemitonesAboveOpen(fx,f,settledBase+strCapo+capoShift)
      :(fx.pitch-(settledBase+strCapo+capoShift))
     fx.pitch=strBaseMidi+strCapo+capoShift+semiAbove
    }
    if(c.tambora&&!mute&&!fx.am&&!fx.tapH)fx.tambora=true
    if(c.neckVib)fx.neckVib=true
    if(c.clearTop&&s<4&&!fx.writtenRing){fx.short=true;fx.hold??='lift'}
    if(fx.glideIn||last[s]?.fx.slide){
     const a=last[s]
     const chokeBlocked=!!(a&&chokeTimes.some(ct=>ct>a.beat+.001&&ct<=beat+.0001))
     fx.glideIn=!chokeBlocked&&slideJoins(a,{fx,f,mute,beat,midiOpen:strBaseMidi+strCapo})&&a.beat>=from-.00001
    }
    if(!mute&&!c.am&&!fx.tapH&&!fx.legato&&!fx.link&&!fx.glideIn&&!c.slap){
     // Contact duration, release edge and partial mix vary independently of velocity.
     if(fx.nail!=null){
      const rhDiff=(rhFinger!=null&&!strRightTap)?[-.07,-.02,.01,.035,.05][rhFinger]:0
      fx.edge=clamp(fx.nail/100+rhDiff,0,1)
     }else if(rhFinger!=null&&!strRightTap){
      const rhEdges=s>=3?[.22,.36,.44,.52,.56]:[.28,.48,.58,.68,.73]
      fx.edge=rhEdges[rhFinger]
      fx.rhEdgePrior=true
     }else{
      fx.edge=(sweep?(strokeDir==='up'?49:76):s>=4?27:s===3?44:61)/100
     }
    }
    if(sweep&&!arpDir&&!c.am&&!c.tapH&&!c.slap&&!fx.link&&!fx.glideIn&&order.length>1&&!c.spread)fx.brush=(strokeDir==='up'?.83:1)*(mute?.35:.39)*(1-.23*j/order.length)
    if(fx.am&&c.glance){fx.glance=true;fx.short=true}
    if(c.slap)fx.fullStop=true
    if(sweep&&s>=3&&!mute&&!fx.am&&!fx.slide&&f===0&&order.length>=3){if(fx.nail==null&&!fx.rhEdgePrior)fx.edge=.76;fx.ringBass=true}
    if(fx.am&&c.muteHigh&&s<3){fx.short=true}
    fx.thumb=c.thumb&&s===5&&fx.dead
    // A thumb X denotes the impact. Only an explicit choke keeps it down.
    if(fx.thumb&&c.mode==='mute')fx.mute=true
    fx.nearBridge=c.nearBridge&&fx.am
    fx.muteHigh=c.muteHigh&&fx.am
    if(fx.am){
     let across=j/Math.max(1,order.length-1)
     fx.contact=impact*(sweep?1.23-.39*across:1)/Math.sqrt(order.length)
     fx.nailSweep=sweep
     if(sweep&&!mute)fx.brush=impact*.16*(1-.42*across)
    }
    fx.rake=fx.am&&!mute;fx.up=strokeDir==='up'
    let at=Math.max(0,beat+shift+(j+(j?human*(rand()-.5)*.21:0))*spread/Math.max(order.length-1,1))
    if(fx.edge!=null&&fx.nail==null&&sweep&&!mute&&order.length>=4)fx.edge*=.81
    if(fx.legato&&fx.link&&roomToNext<.15)at=Math.max(0,at-.0015)
    if(fx.am&&sweep&&order.length>1){
     let q=Math.abs(s-order[0])/Math.abs(order.at(-1)-order[0])
     at=Math.max(0,beat+shift+spread*(q+.23*q*(1-q))+.0016)
    }
    if(fx.tapH){
     fx.strike=(p.tapForce??76)/76
     fx.count=order.length
     fx.lift=.009+.007*(1-c.v/127)+.007*(s/5)+.003*human*Math.sin(t*.41+s)
     at+=.0037+.001*(5-s)
    }
    if(fx.edge!=null&&fx.nail==null&&!fx.rhEdgePrior&&!sweep&&s<4)fx.edge*=.77
    if(fx.edge!=null&&fx.nail==null&&!fx.rhEdgePrior&&sweep&&order.length>=4&&s<3)fx.edge*=.83
    const upChord=fx.up&&sweep&&!mute&&!fx.am&&!fx.link&&!fx.tapH&&!c.roll&&order.length>=2
    let emphasis=expression(c,s,order,j,beat,last,nextColumn.get(c),fx,human)
    if(hand){
     emphasis+=hand.velocity*(fx.am?.61:1)*(fx.accent>0?.42:1)
     if(fx.edge!=null&&fx.nail==null)fx.edge=clamp(fx.edge+hand.contact*(.37+.17*j/Math.max(1,order.length-1)),.12,.96)
     if(fx.brush)fx.brush*=clamp(1+hand.contact*.57,.66,1.3)
    }
    if(upChord){
     // The return is a pitched gesture, not a ghost. Share one budget for
     // repeat, direction, string hierarchy and wrist load. Respect explicit
     // quiet markings or a forced per-string velocity outside this budget.
     const edge=j/Math.max(1,order.length-1)
     emphasis=clamp(.49*emphasis+(1-edge)*human*6,-.155*c.v,10)
     if(fx.edge!=null&&fx.nail==null)fx.edge=clamp(fx.edge+(.29-.115*edge)*human,.16,.86)
    }
    // Let the pitched chord lead without duplicating written dynamics or
    // exciting the palm, brush noise or glued-on legato destinations.
    if(hand?.stress&&fx.edge!=null&&!mute&&!fx.accent&&fx.force==null&&!fx.slide&&fx.pitch==null&&!fx.glideIn&&!fx.link&&!fx.legato&&!fx.tapH&&!fx.am){
     const travel=j/Math.max(1,order.length-1)
     // Let separated strokes speak longer, and keep the push short at high tempos.
     fx.stressHold=clamp(hand.interval*.34,.026,.073)
     fx.strokeStress=hand.stress*(.91+.17*Math.sin(Math.PI*travel))
     if(fx.nail==null)fx.edge=clamp(fx.edge+.074*fx.strokeStress,0,.96)
    }
    const handNote=pluckMap.get(c)?.[s]
    if(handNote){
     const h=handNote
     emphasis+=h.delta
     at=Math.max(0,at+h.offset*.39*subtle)
     if(fx.nail==null&&fx.edge!=null)fx.edge=clamp(fx.edge+h.amount*(h.delta*.0065+.078*h.motion),.1,.93)
     if(h.lift)fx.retouch=h.lift
     if(h.pattern&&h.bass&&!mute&&fx.pitch==null){fx.pulseBass=true;fx.bassTogether=h.inside}
    }
    if(pinch){
     fx.pinch=true
     const atBass=Math.max(beat>=from-.00001?from:0,beat+shift+pinch.breath*.39*subtle)
     at=atBass+pinch.byString[s]
    }
    const velocityPad=fx.link==='pull'?7:fx.legato?5:fx.glideIn?7:0
    let velocity=clamp(fx.force??(c.v+(fx.accent||0)+emphasis+human*(rand()-.5)*8-velocityPad),1,127)
    if(fx.accent<=-10&&fx.edge!=null)fx.edge=clamp(fx.edge*.72,.08,.96)
    const inShiftSlide=!!(last[s]?.fx?.slide&&!last[s]?.fx?.exit&&Math.abs((last[s].f+last[s].fx.slide)-f)<.5)
    if(fx.grace&&Number.isInteger(fx.grace.fret)&&!mute&&!fx.tapH&&fx.pitch==null&&!fx.glideIn&&!inShiftSlide&&fx.link!=='hammer'&&fx.link!=='pull'){
     const isOnBeatGrace=fx.grace.placement==='onBeat'
     const baseAt=beat>=from-.00001?Math.max(from,at):at
     const remAfterAt=(nextTime.get(c)??tm.time)-baseAt
     if(remAfterAt>.003){
     const gf=clamp(fx.grace.fret,0,36),gKind=fx.grace.kind||'hp',gTicks=clamp(Number(fx.grace.durTicks)||120,30,480)
     const gMaxDur=isOnBeatGrace?Math.min(.135,remAfterAt*.45):Math.min(.095,remAfterAt*.40)
     const gDur=clamp(tm.at(t+gTicks)-beat,Math.min(.006,gMaxDur),gMaxDur)
     const prevGuard=last[s]?Math.min(baseAt,last[s].at+.018):0
     const minStart=beat>=from-.00001?Math.max(from,prevGuard):prevGuard
     const availPre=Math.max(0,baseAt-minStart)
     let gAt,effGDur
     if(isOnBeatGrace){
      gAt=baseAt
      effGDur=gDur
     }else if(availPre>=.012){
      effGDur=Math.min(gDur,availPre)
      gAt=baseAt-effGDur
     }else{
      gAt=minStart
      effGDur=Math.min(gDur,Math.min(.045,gMaxDur))
     }
     const gVel=clamp(Math.round(velocity*(isOnBeatGrace?.88:.84)),20,118)
     const gLayer=gVel<plainSoftMax?1:gVel<plainFirmMin?2:3
     let gBase=clamp(gf,0,20);if(s===5&&gBase===7)gBase=6
     const gId=[s,gBase,gLayer].join('_'),[gDelay,,gRms,gCents]=bank[gId]
     const gSemis=(strBaseMidi+strCapo+gf)-std[s]-gBase
     const gDetune=gSemis*100-steelPitchComp(gCents,.79)+human*(rand()-.5)*3
     const gGain=.051*Math.pow(gVel/80,velGamma)/steelNominalRms(gRms)*(s>=4?1.14:.94)
     const gFx={graceNote:true,edge:fx.edge??.55}
     const gSlide=(gKind==='slide'&&gf!==f)?(f-gf):0
     if(gSlide){
      gFx.slide=gSlide;gFx.slideLegato=true;gFx.motion='grace';gFx.travelMs=Math.round(effGDur*950)
     }
     const gEv={buzz:p.buzz,capo:strCapo,midiOpen:strBaseMidi+strCapo,onsetBaseMidi:strBaseMidi,velocity:gVel,
      glide:gSlide?effGDur*.95:0,nominal:effGDur,at:gAt,sweep:false,
      notatedEnd:gAt+effGDur,barEnd:tm.at(tm.bars[i].tick+b.len),
      end:gAt+effGDur+(gSlide?.008:.004),id:gId,s,f:gf,detune:gDetune,gain:gGain,
      delay:Math.max(0,gDelay-3)/1000,mute:false,fx:gFx,beat,
      damp:gKind==='pluck'?'replace':'link'}
     last[s]=gEv
     if(gAt>=from-.00001)events.push(gEv)
     at=isOnBeatGrace?(gAt+effGDur):(availPre>=.012?baseAt:(gAt+effGDur))
     if(gSlide){fx.glideIn=true}
     else if(gKind==='hp'&&gf!==f){fx.link=gf<f?'hammer':'pull';fx.legato=true}
     }
    }
    let layer=velocity<plainSoftMax?1:velocity<plainFirmMin?2:3
    if(sweep&&last[s]?.f===f&&!mute&&fx.pitch==null&&!fx.am&&!fx.force&&beat-last[s].beat<.32&&human>.08){
     let old=last[s].id
     if(old.endsWith('_'+layer))layer=layer===3?2:layer===2&&velocity>70?3:1
     fx.repeat=true
    }
    // Keep the round-robin sample sequence stable as the accent control moves.
    if(fx.strokeStress)velocity=clamp(velocity+5.4*fx.strokeStress,1,127)
    let base=clamp(fx.pitch!=null?Math.round(fx.pitch-std[s]):f,0,20);if(s===5&&base===7)base=6
    if(handNote&&fx.pitch==null){
     let take=pluckTake(s,f,strBaseMidi+strCapo+f-std[s],layer,last[s],handNote,typeof isWood228==='function'&&isWood228(p),sampleResolver)
     base=take.base;layer=take.layer
     fx.priorTake=last[s]?.id;fx.olderTake=last[s]?.fx.priorTake
    }
    let id=[s,base,layer].join('_'),[delay,peak,rms,cents]=bank[id]
    let duration=fx.len?tm.at(t+fx.len)-beat:6.4
    let nominal=duration
    const damped=!!(mute&&!fx.dead&&!fx.am&&!c.slap&&!fx.tapH&&fx.pitch==null)
    const amPalm=!!(mute&&!fx.dead&&fx.am&&fx.pitch==null)
    if(damped){
     fx.pressure=clamp((p.mutePressure??46)*.01+.049*(handNote?.motion??0)-.003*(handNote?.delta??0),0,1)
     fx.pickEdge=fx.nail!=null?fx.nail/100:clamp((s>=4?.34:s===3?.43:.61)+.067*(handNote?.motion??0),0,1)
     const span=(.297+.025*s/5-.176*fx.pressure)*(fx.short?.61:1)
     duration=Math.min(span,Math.max(.045,nominal*.91),Math.max(.066,roomToNext*.89+.026))
    }else if(amPalm){
     fx.pressure=clamp((p.mutePressure??46)*.01+.10,.20,.95)
     fx.pickEdge=fx.nearBridge?.88:fx.glance?.46:.76
     fx.wood228AmPalm=true
     const span=(.215+.018*s/5-.105*fx.pressure)*(fx.short?.68:1)
     duration=Math.min(span,Math.max(.052,nominal*.78),Math.max(.068,roomToNext*.88+.02))
    }else if(fx.tambora){
     duration=fx.writtenRing?Math.min(duration,1.35):Math.min(duration,.46+.04*s)
    }else duration=fx.dead?.064:mute?.118:fx.short?duration*(fx.glance?.68:.43):duration
    let semis=(fx.pitch??(strBaseMidi+strCapo+f))-std[s]-base
    let detune=semis*100-steelPitchComp(cents,.79)+human*(rand()-.5)*4
    let gain=.051*Math.pow(velocity/80,velGamma)/steelNominalRms(rms)
    gain*=(damped||amPalm)?(.655+.16*fx.pressure)*(s===3?.87:s>=4?1.11:1.04):mute?.82:1
    if(fx.tambora)gain*=.82/Math.sqrt(Math.max(1,order.length*.42))
    if(fx.pulseBass)gain*=(handNote.inside?.79:.94)*(layer===3?.88:1)
    if(handNote&&s<=2&&!mute&&fx.pitch==null&&!fx.am&&Math.abs(strBaseMidi-std[s])>1)gain*=.93
    if(sweep)gain*=order.length<=2?.88:.70
    if(fx.pitch!=null)gain*=fx.tapH?.62:.62
    if(fx.dead)gain*=fx.thumb?.2:sweep&&order.length===2?.5:sweep?.31:.4
    if(fx.am){
     let backing=last[s]&&last[s].f===f&&beat-last[s].beat<.29
     gain*=amPalm?.84:mute?.46:(sweep?(order.length>3?1:.88):.86)*(backing?.75:1)
    }
    const strAuxStart=events.length
    const isChimeZone=!fx.dead&&(fx.zone==='capo'||fx.zone==='nut')
    if(isChimeZone&&typeof shortStringChimeMidi==='function'){
     const cMidi=shortStringChimeMidi(s,strBaseMidi,strCapo,fx.zone)
     if(cMidi!=null){
      fx.chimeMidi=cMidi
      fx.wood228ChimeZone=fx.zone
      const fb=pickHarmonicBankFallback(s,cMidi,velocity,layer,t,human,sampleResolver)
      if(fb){
       id=fb.id;detune=fb.detune;gain=fb.gain*1.35;delay=0;fx.node=true
       const chimeCap=fx.zone==='nut'?.42:.68
       duration=Math.min(duration,chimeCap)
       fx.maxEnd=at+chimeCap
      }
      if(beat>=from-.00001){
       const tkId='tap'+((Math.floor(t/120)+s*3)%10)
       if(bank[tkId])events.push({id:tkId,beat,at:Math.max(from,at),end:Math.max(from,at)+.020,gain:.16*(velocity/84),delay:0,detune:280,s:6,fx:{texture:true,low:2600,high:11200}})
      }
     }
    }else if(!fx.dead&&fx.zone==='bridge'){
     fx.wood228Ponticello=true
    }else if(!fx.dead&&fx.zone==='tasto'){
     fx.wood228Tasto=true
    }
    if(fx.snap&&!fx.dead&&!isChimeZone&&fx.pitch==null){
     fx.wood228SnapPizz=true
     gain*=1.16
     if(beat>=from-.00001){
      const spId='slap'+[1,2,5,6][Math.abs(Math.floor(t/60)+s*5)%4]
      if(bank[spId])events.push({id:spId,beat,at:Math.max(from,at),end:Math.max(from,at)+.056,gain:.72*Math.pow(velocity/86,1.12)*(s>=4?1.18:1.0),delay:0,detune:140+human*45*Math.sin(t+s),s:6,fx:{slap:true,wood228SlapCrack:true,snapCrack:true}})
     }
    }
    if(fx.nailClick&&!fx.dead){
     const leadSec=clamp(.021-.00005*(velocity-76),.015,.026)
     const clickAt=Math.max(from,at-leadSec)
     fx.nailPlantAt=clickAt
     if(last[s]&&last[s].end>clickAt+.004&&last[s].at<clickAt-.005){
      last[s].end=Math.max(last[s].at+.018,clickAt+.004)
      last[s].damp='damp'
     }
     if(beat>=from-.00001){
      const ncId='tap'+((Math.floor(t/120)+s*3)%7)
      if(bank[ncId])events.push({id:ncId,beat,at:clickAt,end:clickAt+.024,gain:.24*Math.pow(velocity/82,.95),delay:0,detune:185+s*22,s:6,fx:{texture:true,low:s>=3?1650:2350,high:9600,nailPlant:true}})
     }
    }
    
    if(fx.pitch!=null){
     const woodHarm=typeof isWood228==='function'&&isWood228(p)&&typeof wood228PickHarmonic==='function'
      ?wood228PickHarmonic(s,f,fx,c,pBeat,last,t,human,velocity,layer,order,mute,handNote):null
     if(woodHarm){
      id=woodHarm.id;detune=woodHarm.detune;gain=woodHarm.gain;delay=woodHarm.delay
     }else{
     const openMidi=strBaseMidi+strCapo+(fx.capoShift||0)
     const partial=Math.round(2**((fx.pitch-openMidi)/12))
     const natural=!fx.tapH&&!c.roll&&!fx.am&&!mute&&(!fx.harmonicType||fx.harmonicType===1)
     const isStopped=typeof stoppedHarmonic==='function'?stoppedHarmonic(fx,openMidi,f):octaveHarmonic(fx,openMidi,f)
     if(isStopped&&!mute){
      // The stopped length sets the harmonic. Read a projection of a real
      // fretted take, retaining the short trace of the underlying note.
      const rel=fx.pitch-12-std[s]
      const fret=[0,3,6,9,12,15,18,20].reduce((a,b)=>Math.abs(rel-a)<=Math.abs(rel-b)?a:b)
      let l=velocity<53?1:2
      if(last[s]?.id==='ah_'+s+'_'+fret+'_'+l&&human>0)l=3-l
      const ahId='ah_'+s+'_'+fret+'_'+l
      if(bank[ahId]&&(!sampleResolver||sampleResolver.isSelectable(bank,ahId))){
       id=ahId
       const [,,measured,error]=bank[id]
       fx.node=true;fx.octaveNode=true;delay=0
       detune=100*(rel-fret)-error+human*1.6*Math.sin(13*t+s)
       gain=.0295/Math.max(.038,measured)*(velocity/84)**1.12
      }else{
       const fb=pickHarmonicBankFallback(s,fx.pitch,velocity,layer,t,human,sampleResolver)
       if(fb){id=fb.id;detune=fb.detune;gain=fb.gain;delay=fb.delay;fx.node=true;fx.octaveNode=true}
      }
     }else if(natural&&partial>=2&&partial<=8&&Math.abs(fx.pitch-openMidi-12*Math.log2(partial))<.25){
      let l=layer
      if(handNote?.pattern&&last[s]?.id==='nh_'+s+'_'+partial+'_'+l)l=l===2?(handNote.motion>0?3:1):2
      const nhId='nh_'+s+'_'+partial+'_'+l
      if(bank[nhId]&&(!sampleResolver||sampleResolver.isSelectable(bank,nhId))){
       id=nhId
       const [,,rms,error]=bank[id]
       fx.node=true;fx.natural=partial;delay=0
       detune=100*(openMidi-std[s])-error+human*1.65*Math.sin(13*t+s)
       gain=.039/Math.max(.038,rms)*(velocity/84)**1.12*(s>=4?.84:1)*(partial>=4?.74:1)*(handNote?.inside?1.08:1)
      }else{
       const fb=pickHarmonicBankFallback(s,fx.pitch,velocity,layer,t,human,sampleResolver)
       if(fb){id=fb.id;detune=fb.detune;gain=fb.gain;delay=fb.delay;fx.node=true;fx.natural=partial}
      }
     }else if([2,3,4,5,6].includes(partial)&&Math.abs(fx.pitch-openMidi-12*Math.log2(partial))<.23&&bank[s+'_0_'+(fx.tapH?3:layer)]&&(!sampleResolver||sampleResolver.isSelectable(bank,s+'_0_'+(fx.tapH?3:layer)))){
      let l=fx.tapH?3:layer
      id=['node',s,partial,l].join(':')
      detune=100*(fx.pitch-std[s]-12*Math.log2(partial))-steelPitchComp(bank[s+'_0_'+l][3],.93)+human*1.9*Math.sin(13*t+s)
      gain=(fx.tapH?.365:.405)*Math.pow(velocity/88,1.2)*(s>=4?1.15:.89)
      if(fx.tapH&&partial===3)gain*=1.85
      if(fx.tapH&&partial===2)gain*=[.94,1.36,1.12,2.6,1.26,1.29][s]
      if(fx.tapH&&partial===3)gain*=[.56,.69,1.58,.97,.98,.8][s]
      if(!fx.tapH&&partial===4&&c.roll)gain*=[2.58,.71,.78,1.47,.76,.82][s]
      if(fx.tapH)gain*=(.82+.12*fx.strike)*[.78,.86,.66,.73,1.05,.96][s]
      delay=0;fx.node=true
     }else if(!mute){
      const fb=pickHarmonicBankFallback(s,fx.pitch,velocity,layer,t,human,sampleResolver)
      if(fb){id=fb.id;detune=fb.detune;gain=fb.gain;delay=fb.delay;fx.node=true}
     }
     }
    }else if(!mute){
     if(s>=4)gain*=s===5?1.17:1.14
     if(s>=4&&fx.writtenRing&&f===0&&order.length===2)gain*=1.05
     if(fx.ringBass)gain*=s===3?1.32:1.05
     if(s>=4&&sweep&&order.length===2&&order.every(j=>j>=4)&&!c.am&&!c.roll&&fx.edge!=null){
      if(fx.nail==null)fx.edge=Math.max(.55,fx.edge)
      gain*=fx.up?.83:.91
     }
     if(fx.ringBass&&c.mode==='up')gain*=1.28
     if(fx.link&&s>=4)gain*=1.13
     if(!fx.am&&sweep&&s<3&&order.length>=4&&f>0&&order.some(j=>c.f[j]===0))gain*=1.11
     if(s>=4&&fx.link==='tap')gain*=1.28
     if(s>=4&&fx.writtenRing&&f>0&&order.length>=4)gain*=1.32
     if(s<3&&sweep&&order.length>=4)gain*=.81
     if(s<3&&fx.glance)gain*=.75
     if(sweep&&order.length>=4)gain*=.90
     if(sweep&&order.length===2&&s<3)gain*=fx.am?.84:1.01
     if(!fx.am&&sweep&&s<3&&order.length===2&&fx.edge!=null){
      fx.doubleStop=true
      if(fx.nail==null)fx.edge=clamp(fx.edge+.08+.11*human*Math.sin(t*.009),0,1)
     }
     if(fx.legato||fx.glideIn)gain*=.88
    }
    if(fx.exit){fx.travelMs??=Math.min(165,nominal*350);fx.motion??='early'}
    if(strRightTap&&fx.pitch==null){
     gain*=s===rhtTop?1.04:.78
     fx.edge=.51
     fx.handTap=true
    }else if(c.tapH&&!strTapH&&!hasExplicitRht&&fx.pitch==null&&!fx.link&&!fx.glideIn){
     gain*=!mute&&order.some(lane=>(typeof isStringTapH==='function'?isStringTapH(c,lane):!!c.fx?.[lane]?.tapH)&&c.fx?.[lane]?.harmonicType===2)?.82:.49
     fx.edge=.28
     fx.handTap=true
     fx.tapHComp=true
    }
    if(!mute&&s>=4&&!sweep&&fx.writtenRing)gain*=order.length===1?.69:.50
    if(!mute&&s>=4&&fx.writtenRing&&sweep&&order.length>=4)gain*=.81
    if(!mute&&s<3&&sweep&&order.length<=2&&fx.writtenRing)gain*=.87
    if(!mute&&fx.writtenRing&&s>=4&&f===0)fx.bassPedal=true
    if(!mute&&s>=3&&sweep&&order.length===2&&order.every(z=>z>=4))gain*=.91
    if(!mute&&s<4&&fx.link&&!fx.glideIn)gain*=fx.link==='pull'?1.12:1.08
    if(fx.node&&fx.tapH)gain*=.80+.10*human*Math.sin(1.832*t+.8*s)
    if(fx.node&&!fx.tapH&&c.roll)gain*=.84
    if(fx.glance)gain*=1.0
    if(fx.am&&!fx.glance&&!mute)gain*=.82
    if(fx.link&&!fx.glideIn)gain*=fx.link==='tap'?.85:.80
    if(s<4&&!sweep&&order.length===1&&!fx.slide&&!fx.link&&!fx.am&&!fx.node)gain*=.90
    if(fx.dead&&sweep)gain*=.25
    if(fx.dead&&c.slap)gain*=.63
    if(!fx.am&&!fx.tapH&&!fx.legato&&!fx.pitch&&!sweep&&s<3&&order.length<=2)gain*=.93
    if(c.graceSlide&&fx.slide){
     if(fx.motion==null||fx.motion==='auto')fx.motion='grace'
     fx.travelMs??=Math.round(1000*Math.min(nominal*(fx.motion==='pickup'?.68:.91),.224))
     gain*=.90
    }
    if(fx.slide&&fx.motion!=='steady'&&!fx.exit)fx.motion??=Math.abs(fx.slide)>3?'late':'auto'
    if(c.clearTop&&s===5)gain*=1.39
    if(c.clearTop&&s===4)gain*=1.32
    if(fx.am&&s>=4&&fx.writtenRing)gain*=.74
    if(fx.rake&&fx.glance)gain*=.78
    if((last[s]?.fx.am||c.am)&&s<=3)fx.afterNail=true
    if(fx.afterNail&&fx.edge!=null&&fx.nail==null)fx.edge*=.65
    if(fx.afterNail&&fx.link)gain*=1.06
    if(fx.doubleStop&&fx.afterNail)fx.doubleStop=false
    let glide=fx.slide?(fx.travelMs?fx.travelMs*.001:Math.min(nominal*(fx.slideLegato?.91:.74),(.019+Math.sqrt(Math.abs(fx.slide))*.036)*clamp((nominal/.17)**.32,.71,1.51))):0
    let notatedEnd=tm.at(t+(fx.len||fx.grid||480)),barEnd=tm.at(tm.bars[i].tick+b.len)
    if(p.pmLevel!==0&&panelByBeat.get(beat)?.some(h=>h.fx.pm)&&!fx.am&&!mute&&!c.roll&&!fx.force){
     fx.palmSpace=true
    }
    const writtenVelocity=clamp(fx.force??(c.v+(fx.accent||0)),1,127)
    let event={buzz:p.buzz,capo:strCapo,midiOpen:strBaseMidi+strCapo,onsetBaseMidi:strBaseMidi,velocity,writtenVelocity,glide,nominal,at,sweep,notatedEnd,barEnd,end:Math.min(tm.time+.34,at+duration),id,s,f,detune,gain,delay:Math.max(0,delay-3)/1000,mute,fx,beat}
    for(let ak=strAuxStart;ak<events.length;ak++)if(events[ak].s>=6)events[ak].sourceEvent=event
    if(nailReturn&&fx.dead)event.nailReturn=true
    event.roleDb=voices.get(c)?.[s]??0
    last[s]=event
    const tremMarks=(fx.tremolo===1||fx.tremolo===2||fx.tremolo===3)?fx.tremolo:0
    const tremSubTicks=tremMarks===1?480:tremMarks===2?240:tremMarks===3?120:0
    const rawTremSpan=tremMarks?(fx.len>0?fx.len:(b.rhythm?.find(r=>r.x===+key)?.len||480)):0
    const nextStrCut=tremMarks?nextStringCutoffTick(s,t):Infinity
    const tremSpanTicks=tremMarks?Math.min(rawTremSpan,Math.max(0,nextStrCut-t)):0
    if(tremMarks&&!fx.dead&&!c.roll&&!fx.tapH&&!c.boardSlap&&!c.tambora&&tremSpanTicks<=tremSubTicks+15&&nextStrCut<t+rawTremSpan){
     const cutAt=tm.at(Math.max(t+15,nextStrCut))
     event.notatedEnd=Math.min(event.notatedEnd,cutAt)
     event.end=Math.min(event.end,Math.min(tm.time+.34,cutAt+.014))
     event.damp='rest'
    }
    if(tremMarks&&!fx.dead&&!c.roll&&!fx.tapH&&!c.boardSlap&&!c.tambora&&tremSpanTicks>tremSubTicks+15){
     const strokeCount=clamp(Math.floor((tremSpanTicks+15)/tremSubTicks),2,64)
     const nextSubAt=tm.at(t+tremSubTicks)
     event.notatedEnd=nextSubAt
     event.end=Math.min(tm.time+.34,nextSubAt+.014)
     event.damp='replace'
     event.fx.tremoloStroke=0
     const rhPluckBase=[.205,.165,.145,.122,.110]
     const rhNailDiff=[-.07,-.02,.01,.035,.05]
     const tremRhCycle=[3,2,1]
     const hasExplicitTremRh=fx.rhFinger!=null
     if(!hasExplicitTremRh){
      event.fx.rhFinger=tremRhCycle[0]
      if(event.fx.pluckPos==null)event.fx.pluckPoint=rhPluckBase[event.fx.rhFinger]
      if(event.fx.nail!=null)event.fx.edge=clamp(event.fx.nail/100+rhNailDiff[event.fx.rhFinger],0,1)
     }
     if(beat>=from-.00001){event.at=Math.max(from,event.at);events.push(event)}
     let prevSubId=event.id,prev2SubId=null,prevSubEv=event
     const useWood228=typeof isWood228==='function'&&isWood228(p)&&typeof wood228PickCleanString==='function'
     const anchorTremCal=useWood228?(sampleResolver?sampleResolver.getSteelCal(event.id):(typeof WOOD228_STEEL_CAL!=='undefined'?WOOD228_STEEL_CAL[event.id]:null)):null
     const anchorTremHf=anchorTremCal?anchorTremCal[1]:null
     const pattern=tremMarks===3?[1,.86,.91]:[1,.89]
     const edges=tremMarks===3?[.68,.58,.48]:[.64,.54]
     for(let k=1;k<strokeCount;k++){
      const tk=t+k*tremSubTicks
      if(tk>=nextStrCut-1)break
      const subBeat=tm.at(tk)
      const subEndTick=Math.min(nextStrCut,k===strokeCount-1?(t+tremSpanTicks):(tk+tremSubTicks))
      const subNextAt=tm.at(subEndTick)
      const subAt=Math.max(from,subBeat+human*(rand()-.5)*.0035)
      const subBaseMidi=tuningTl.hasChanges?tuningTl.openMidiAtTick(s,tk):strBaseMidi
      const subOpenMidi=subBaseMidi+strCapo
      const patScale=pattern[k%pattern.length]
      const subVel=clamp(Math.round(velocity*patScale+human*(rand()-.5)*4),12,127)
      const subFx={...fx,tremoloStroke:k}
      delete subFx.link;delete subFx.legato;delete subFx.glideIn;delete subFx.grace;delete subFx.entry;delete subFx.slide;delete subFx.bend
      if(!hasExplicitTremRh)subFx.rhFinger=tremRhCycle[k%3]
      if(subFx.pluckPos==null&&subFx.rhFinger!=null)subFx.pluckPoint=rhPluckBase[subFx.rhFinger]
      if(subFx.nail!=null){
       const diff=subFx.rhFinger!=null?rhNailDiff[subFx.rhFinger]:0
       subFx.edge=clamp(subFx.nail/100+diff,0,1)
      }else if(subFx.edge!=null){
       subFx.edge=edges[k%edges.length]
      }
      let subId=id,subDelay=delay,subDetune=detune,subGain=gain*Math.pow(patScale,1.15)
      if(fx.pitch!=null){
       const deltaSemis=subBaseMidi-strBaseMidi
       subDetune=detune+deltaSemis*100+human*(rand()-.5)*2.5
       if(subFx.pitch!=null)subFx.pitch=fx.pitch+deltaSemis
      }else if(!damped&&useWood228){
       const targetNote=subOpenMidi+f
       const take=wood228PickCleanString(s,Math.round(targetNote),f===0,(Math.round(tk)+s*31+k*17)>>>0,subVel>=plainFirmMin,subVel,prevSubId,prev2SubId,sampleResolver)
       if(!take||!bank[take.id])continue
       const rec=bank[take.id]
       subId=take.id;subDelay=rec[0]
       subDetune=100*(targetNote-take.base)-rec[3]+human*(rand()-.5)*3
       subGain=.051*Math.pow(subVel/80,velGamma)/steelNominalRms(rec[2])*(s>=4?1.14:1)
       const subCal=sampleResolver?sampleResolver.getSteelCal(subId):(typeof WOOD228_STEEL_CAL!=='undefined'?WOOD228_STEEL_CAL[subId]:null)
       if(anchorTremHf!=null&&subCal){
        subFx.tilt=clamp((anchorTremHf-subCal[1])*.35,-2.0,2.0)
       }
      }else{
       const subSemis=(subOpenMidi+f)-std[s]-base
       subDetune=subSemis*100-steelPitchComp(cents,.79)+human*(rand()-.5)*3.5
      }
      const subDt=subAt-prevSubEv.at
      if(subDt>.022&&subDt<.24){
       const vc=clamp(Math.exp(-subDt/.14),0,.90)
       subFx.vibCarry=vc
       const catchMin=clamp(.005+.003*vc,.005,.008)
       prevSubEv.fx.catchTime=Math.max(prevSubEv.fx.catchTime||0,catchMin)
       prevSubEv.end=Math.max(prevSubEv.at+.015,Math.min(prevSubEv.end,subAt))
      }
      prev2SubId=prevSubId
      prevSubId=subId
      const isLastSub=(k===strokeCount-1)||(tk+tremSubTicks>=nextStrCut-1)
      const subEnd=isLastSub
       ?Math.min(tm.time+.34,subFx.writtenRing?(subAt+duration):(subNextAt+.025))
       :Math.min(tm.time+.34,subNextAt+.014)
      const subEv={
       buzz:p.buzz,capo:strCapo,midiOpen:subOpenMidi,onsetBaseMidi:subBaseMidi,velocity:subVel,writtenVelocity:subVel,glide:0,
       nominal:Math.max(.02,subNextAt-subBeat),at:subAt,sweep:false,
       notatedEnd:subNextAt,barEnd,end:Math.max(subAt+.02,subEnd),
       id:subId,s,f,detune:subDetune,gain:subGain,delay:Math.max(0,subDelay-3)/1000,
       mute,fx:subFx,beat:subBeat,damp:isLastSub?undefined:'replace',roleDb:event.roleDb
      }
      prevSubEv=subEv
      last[s]=subEv
      if(subBeat>=from-.00001)events.push(subEv)
     }
    }else if(beat>=from-.00001){event.at=Math.max(from,event.at);events.push(event)}
   }
   if(beat>=from-.00001&&order.length){
    if(plan){
     // A simultaneous heel stroke marks the accent, after the fan pickup.
     for(let h of panelByBeat.get(beat)||[])if(h.fx.pm||h.fx.hit){
      let offset=plan.start+plan.len*.83-beat
      h.at+=offset;h.end+=offset;if(plan.harmonic)h.gain*=.48
     }
     fingerFan(events,first,c,order,beat,from,nextTime.get(c)??tm.time,human,plan)
    }
    if(board||quiet||clipped){
     const group=events.slice(first).filter(n=>n.s<6)
     if(group.length){
      if(board)jointStrike(events,group,group[0].at,beat,t,c.v,human)
      else if(clipped)clippedStroke(events,group,c,hand,t,beat,pBeat,recovery)
      else quietReturn(events,group,group[0].at,beat,t,c.v,human,recovery)
     }
    }else if(!plan&&!c.tambora)strokeSound(events,first,c,order,beat,t,from,human,(p.rub??43)/100,p.resonate!==false,pBeat)
   }
   if(autoPerc<1){
    const isPercStroke=!!(dead||c.slap||board||c.am||c.thumb||c.mode==='mute')
    for(let ck=events.length-1;ck>=first;ck--){
     const ev=events[ck],ef=ev.fx
     if(ev.s!==6||!ef||ef.hit||ef.rhtContact||ef.nailPlant||ef.snapCrack||ef.wire||ef.fingerPad||ef.autoPercScaled||/^scrape/.test(ev.id))continue
     if(ef.hand||ef.slap||ef.amContact||ef.blocked||ef.caught||(ef.texture&&isPercStroke)){
      if(autoPerc<=0)events.splice(ck,1)
      else{ev.gain*=autoPerc;ef.autoPercScaled=true}
     }
    }
   }
   for(let ck=first;ck<events.length;ck++)if(events[ck].s>=6)events[ck].stringDerived=true
  }
 }
 events.sort((a,b)=>a.at-b.at)
 // The end of a written voice can run into a rest over moving bass.
 // Keep this in score time at slow tempos, subject to normal finger releases.
 for(const e of events)if(e.s<6&&voiceGaps.has(e.notatedEnd))e.ringUntil=voiceGaps.get(e.notatedEnd)
 moveGestures(p,tm,events,from)
 resolveFingers(p,events,cuts,tm.time+.34,chokeTimes)
 // The dry contact sample ends after 64 ms. The released string can
 // still meet a rest, a hand stop or another stroke after that sample.
 let nextStop=tm.time+.34
 const stops=cuts.slice().sort((a,b)=>a-b)
 for(let i=events.length-1;i>=0;i--){
  const e=events[i]
  if(e.fx.fullStop)nextStop=Math.min(nextStop,e.at)
  if(!e.fx.thumb)continue
  while(stops.length&&stops.at(-1)>e.beat)nextStop=Math.min(nextStop,stops.pop())
  e.fx.thumbStop=Math.min(e.tailStop??Infinity,nextStop)
 }
 connectSlides(events)
 planPlucks(events,p,from)
 planNodeContact(p,events)
 planThumbContact(events)
 if(p.resonate!==false){
  const extCoup=Array.isArray(p._extCouplingEvents)&&p._extCouplingEvents.length?p._extCouplingEvents:null
  if((events.length||extCoup)&&typeof window!=='undefined'){
   const resInput=extCoup?events.concat(extCoup):events
   const resEnd=tm.time+Math.max(.42,Number(p._renderTailSec)||0)
   events.push(...resonanceTrack(p,resInput,from,resEnd,null,tm))
  }
 }
 const collected=collectSlides(events.sort((a,b)=>a.at-b.at))
 if(tuningTl.hasChanges){
  for(const e of collected){
   if(e.s<6&&e.onsetBaseMidi!=null&&!e.fx?.dead){
    const pd=tuningTl.pegDetuneForEvent(e.s,e.at,e.end,e.onsetBaseMidi)
    if(pd)e.pegDetune=pd;else delete e.pegDetune
   }
  }
 }
 const played=melodyTakes(planTreble(collected,p),p)
 if(typeof wood228PolishStrokes==='function'&&typeof isWood228==='function'&&isWood228(p)){
  wood228PolishStrokes(played,p)
 }else if(sampleResolver&&sampleResolver.profile?.quarantined?.size>0){
  for(let i=played.length-1;i>=0;i--){
   const e=played[i]
   if(e._quarantineSuppressed||(!e.fx?.model&&typeof e.id==='string'&&(sampleResolver.isUserQuarantined(e.id)||(bank[e.id]&&!sampleResolver.isSelectable(bank,e.id,{allowOfficialExcluded:true}))))){
    played.splice(i,1)
   }
  }
 }
 return played
}

function _trackViewForPlayback(p,tr,ti,barCount){
 let bars=Array.isArray(tr.bars)?tr.bars:p.bars
 if(bars.length>barCount)bars=bars.slice(0,barCount)
 const isPerc=tr.kind==='percussion'
 let capo=tr.capo??0,capos
 if(Array.isArray(tr.capos)&&tr.capos.length===6){
  const arr=typeof normalizeCapos==='function'?normalizeCapos(tr.capos,0):[...tr.capos]
  if(typeof isUniformCapo==='function'&&isUniformCapo(arr))capo=arr[0]
  else{capo=0;capos=arr}
 }
 const tv={
  ...p,
  tracks:undefined,
  bars,
  tuning:Array.isArray(tr.tuning)&&tr.tuning.length===6?tr.tuning:[...std],
  capo,
  firstString:typeof normalizePlaybackEngine==='function'?normalizePlaybackEngine(tr.firstString):(tr.firstString??'wood228'),
  withBody:isPerc?true:!!tr.withBody,
  pmBass:!!tr.pmBass,
  hitVolume:tr.hitVolume??74,
  resonate:isPerc?false:p.resonate
 }
 if(capos)tv.capos=capos;else delete tv.capos
 if(tr.instrument&&typeof tr.instrument==='object')tv.instrument=tr.instrument
 else delete tv.instrument
 const normAc=typeof normalizeAcoustics==='function'?normalizeAcoustics(tr.acoustics):null
 if(normAc)tv.acoustics=normAc;else delete tv.acoustics
 if(Array.isArray(tr.tuningCarry)&&tr.tuningCarry.length)tv.tuningCarry=tr.tuningCarry
 else delete tv.tuningCarry
 return tv
}
function _applyTrackMix(events,tr,ti){
 const gScale=clamp((tr.volume??85)/85,0,1.5)
 const tPan=clamp((tr.pan??0)/100,-1,1)
 for(const e of events){
  if(gScale!==1){
   if(e.gain!=null)e.gain*=gScale
   if(e.fx?.voiced&&e.fx.target!=null)e.fx.target*=gScale
   if(e.fx?.palmSample&&e.fx.palmTarget!=null)e.fx.palmTarget*=gScale
  }
  if(tPan!==0){e.fx??={};e.fx.trackPan=tPan}
  e.trackIndex=ti
 }
 return events
}
function _collectTrackEvents(p,tm,from=0,useArrange=false){
 const arrange=(proj,evs)=>useArrange&&typeof firstStringEngine!=='undefined'?firstStringEngine.arrange(proj,evs,from):evs
 if(!p?.tracks||!p.tracks.length)return arrange(p,performanceNotes(p,tm,from))
 const activeIdx=Number.isInteger(p.activeTrack)?clamp(p.activeTrack,0,p.tracks.length-1):0
 if(p.tracks[activeIdx]?.bars===p.bars&&typeof syncActiveTrack==='function')syncActiveTrack(p)
 if(p.tracks.length<=1){
  const tr=p.tracks[0]
  const vol=tr.volume??85,pan=tr.pan??0
  if((tr.mute&&!tr.solo)||vol<=0)return []
  const tv=tr.kind==='percussion'?{...p,tracks:undefined,resonate:false}:p
  const raw=performanceNotes(tv,tm,from)
  if(vol===85&&pan===0){
   for(const e of raw)e.trackIndex=0
   const evs=arrange(tv,raw)
   if(evs!==raw)for(const e of evs)if(e.trackIndex==null)e.trackIndex=0
   return evs
  }
  _applyTrackMix(raw,tr,0)
  const evs=arrange(tv,raw)
  const tPan=clamp(pan/100,-1,1)
  if(evs!==raw)for(const e of evs){if(e.trackIndex==null)e.trackIndex=0;if(tPan!==0&&e.fx&&e.fx.trackPan==null)e.fx.trackPan=tPan}
  return evs
 }
 const hasSolo=p.tracks.some(tr=>tr.solo)
 const barCount=tm.bars.length
 const audibleEntries=[]
 for(let ti=0;ti<p.tracks.length;ti++){
  const tr=p.tracks[ti]
  const audible=hasSolo?!!tr.solo:!tr.mute
  if(!audible||(tr.volume??85)<=0)continue
  const tv=_trackViewForPlayback(p,tr,ti,barCount)
  if(!tv.bars.length)continue
  audibleEntries.push({tr,ti,tv})
 }
 const percRawMap=new Map()
 const firstGuitar=p.resonate!==false?audibleEntries.find(x=>x.tr.kind!=='percussion'):null
 if(firstGuitar){
  let extCouplingHits=null
  for(const entry of audibleEntries){
   if(entry.tr.kind!=='percussion'||(entry.tr.hitVolume??74)<=0)continue
   const raw=performanceNotes(entry.tv,tm,from)
   percRawMap.set(entry.ti,raw)
   const percScale=((entry.tr.hitVolume??74)/74)*clamp((entry.tr.volume??85)/85,0,1.5)
   for(const e of raw){
    if(e.s===6&&!e.chokeSuppressed&&(e.fx?.body||e.fx?.slap)){
     if(!extCouplingHits)extCouplingHits=[]
     extCouplingHits.push({...e,fx:{...e.fx,couplingHitScale:percScale}})
    }
   }
  }
  if(extCouplingHits)firstGuitar.tv._extCouplingEvents=extCouplingHits
 }
 const merged=[]
 for(const {tr,ti,tv} of audibleEntries){
  const raw=percRawMap.has(ti)?percRawMap.get(ti):performanceNotes(tv,tm,from)
  _applyTrackMix(raw,tr,ti)
  const evs=arrange(tv,raw)
  const tPan=clamp((tr.pan??0)/100,-1,1)
  if(evs!==raw)for(const e of evs){if(e.trackIndex==null)e.trackIndex=ti;if(tPan!==0&&e.fx&&e.fx.trackPan==null)e.fx.trackPan=tPan}
  for(let k=0;k<evs.length;k++)merged.push(evs[k])
 }
 merged.sort((a,b)=>a.at-b.at)
 return merged
}
function performanceNotesAll(p,tm,from=0){
 return _collectTrackEvents(p,tm,from,false)
}
function arrangeAll(p,tm,from=0){
 return _collectTrackEvents(p,tm,from,true)
}

export {
 steelPitchComp, steelNominalRms, buildTrackTuningTimeline, pickHarmonicBankFallback,
 performanceNotes, performanceNotesAll, arrangeAll,
};
