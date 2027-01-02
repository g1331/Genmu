// Modal body resonance Worker host & track scheduler.
// Pure DSP core lives in packages/engine/resonance-core.js; standalone Worker entry in packages/workers/resonance.worker.js.
import { clamp } from '../shared/utils.js';
import {
 std, baseCaposOf, baseTuningOf, effectiveCapoAt, buildTuningTimeline, resolveEffectiveAcoustics,
} from '../score/model.js';
import { decodeBase64Bytes, context } from '../audio/decode.js';
import { sixProfiles, sixBoard, sixPort } from '../physics/modal-guitar.js';
import { isWood228 } from './wood228.js';
import { createResonanceCore } from './resonance-core.js';

export const RESONANCE_WORKER_B64=typeof __GENMU_RESONANCE_WORKER_B64__!=='undefined'?__GENMU_RESONANCE_WORKER_B64__:''
export const resonanceWorkerHost=(()=>{
 let worker=null,failed=false,reqSeq=0,sessionSeq=0,workerChunksCompleted=0,workerInitCount=0,workerMode='none'
 const pending=new Map()
 const activeSessions=new Set()
 function failWorker(){
  failed=true
  if(worker){
   try{worker.terminate()}catch{}
   worker=null
  }
  activeSessions.clear()
  for(const job of pending.values())job.reject(Error('RESONANCE_WORKER_FAILED'))
  pending.clear()
 }
 function ensureWorker(){
  if(failed)return null
  if(worker)return worker
  if(typeof Worker!=='function')return null
  try{
   const workerUrl=typeof window!=='undefined'&&window.__GENMU_WORKER_URLS__?.resonance
   if(workerUrl){
    worker=new Worker(workerUrl)
    workerMode='url'
   }else if(RESONANCE_WORKER_B64&&typeof Blob==='function'&&typeof URL!=='undefined'&&typeof URL.createObjectURL==='function'){
    const bytes=typeof decodeBase64Bytes==='function'
     ?decodeBase64Bytes(RESONANCE_WORKER_B64)
     :Uint8Array.from(atob(RESONANCE_WORKER_B64),c=>c.charCodeAt(0))
    const url=URL.createObjectURL(new Blob([bytes],{type:'text/javascript;charset=utf-8'}))
    try{worker=new Worker(url)}finally{URL.revokeObjectURL(url)}
    workerMode='blob'
   }else{
    return null
   }
   worker.onmessage=({data})=>{
    if(!data||data.type!=='chunk')return
    const job=pending.get(data.reqId)
    if(!job)return
    pending.delete(data.reqId)
    if(data.disposed)job.resolve(null)
    else if(data.error)job.reject(Error(data.error))
    else{
     workerChunksCompleted++
     job.resolve(data.pcm)
    }
   }
   worker.onerror=failWorker
   return worker
  }catch{
   failed=true
   return null
  }
 }
 function nextSessionId(){return ++sessionSeq}
 function initSession(sessionId,cfg){
  const w=ensureWorker()
  if(!w)return false
  workerInitCount++
  activeSessions.add(sessionId)
  w.postMessage({type:'init',sessionId,cfg})
  return true
 }
 function requestChunk(sessionId,expectedCursor,length,isLast){
  const w=ensureWorker()
  if(!w)return Promise.reject(Error('RESONANCE_WORKER_UNAVAILABLE'))
  const reqId=++reqSeq
  return new Promise((resolve,reject)=>{
   pending.set(reqId,{sessionId,resolve,reject})
   if(isLast)activeSessions.delete(sessionId)
   w.postMessage({type:'chunk',sessionId,reqId,expectedCursor,length,isLast})
  })
 }
 function disposeSession(sessionId){
  activeSessions.delete(sessionId)
  for(const [reqId,job] of pending.entries()){
   if(job.sessionId===sessionId){
    pending.delete(reqId)
    job.resolve(null)
   }
  }
  if(worker){
   try{worker.postMessage({type:'dispose',sessionId})}catch{}
  }
 }
 function disposeAll(){
  activeSessions.clear()
  for(const job of pending.values())job.resolve(null)
  pending.clear()
  if(worker){
   try{worker.postMessage({type:'disposeAll'})}catch{}
  }
 }
 function stats(){
  return {
   workerChunksCompleted,
   workerInitCount,
   failed,
   activeSessions:activeSessions.size,
   mode:workerMode
  }
 }
 function _forceFailForTest(){failWorker()}
 function _resetForTest(){
  if(worker){
   try{worker.terminate()}catch{}
   worker=null
  }
  failed=false
  workerMode='none'
  workerChunksCompleted=0
  workerInitCount=0
  activeSessions.clear()
  for(const job of pending.values())job.resolve(null)
  pending.clear()
 }
 return {nextSessionId,initSession,requestChunk,disposeSession,disposeAll,activeCount:()=>activeSessions.size,stats,_forceFailForTest,_resetForTest}
})()
export function disposeResonanceSessions(sessionId=null){
 if(sessionId!=null)resonanceWorkerHost.disposeSession(sessionId)
 else resonanceWorkerHost.disposeAll()
}
function cloneResonanceEventForWorker(e){
 const fxIn=e.fx||{},fxOut={}
 for(const k in fxIn){
  const val=fxIn[k]
  if(typeof val==='function')continue
  if(k==='adjacentStrings'&&Array.isArray(val))fxOut[k]=[...val]
  else if(k==='bend'&&Array.isArray(val))fxOut[k]=val.map(pt=>Array.isArray(pt)?[pt[0],pt[1]]:pt)
  else if(k==='hitTone'&&val&&typeof val==='object')fxOut[k]={resonance:val.resonance}
  else if(val==null||typeof val!=='object')fxOut[k]=val
 }
 return {
  s:e.s,f:e.f,at:e.at,end:e.end,beat:e.beat,gain:e.gain,velocity:e.velocity,
  mute:e.mute,sweep:e.sweep,damp:e.damp,continuation:e.continuation,
  modal:e.modal,roleDb:e.roleDb,midiOpen:e.midiOpen,fx:fxOut
 }
}
function cloneTimelineForWorker(timeline){
 return timeline.map(entry=>{
  if(entry.capo)return {at:entry.at,capo:[...entry.capo]}
  if(entry.peg)return {at:entry.at,peg:{...entry.peg}}
  if(entry.bend)return {at:entry.at,bend:{...entry.bend}}
  if(entry.rub)return {at:entry.at,rub:{...entry.rub}}
  if(entry.friction)return {at:entry.at,friction:1,s:entry.s,speed:entry.speed,offset:entry.offset}
  if(entry.free)return {at:entry.at,free:{s:entry.free.s,end:entry.free.end}}
  if(entry.off)return {at:entry.at,off:cloneResonanceEventForWorker(entry.off)}
  return {at:entry.at,e:cloneResonanceEventForWorker(entry.e),nid:entry.nid}
 })
}
export function resonanceTrack(p,events,from,end,probe,tm){
 const wood=typeof isWood228==='function'&&isWood228(p)
 if(wood&&(!Array.isArray(sixBoard)||!sixBoard.length||!Array.isArray(sixProfiles)||typeof sixPort!=='function')){
  throw Error('wood228 modal resonance requires sixBoard, sixProfiles, and sixPort from packages/physics/modal-guitar.js')
 }
 const woodModal=wood
 const useBoard=woodModal,H=woodModal?8:4
 const port=useBoard?sixPort():null
 const sr=16000,B=6*H,N=B+(useBoard?sixBoard.length:5)
 const baseCapo=typeof baseCaposOf==='function'?baseCaposOf(p):(Array.isArray(p.capos)&&p.capos.length===6?[...p.capos]:Array(6).fill(p.capo||0))
 const curCapo=[...baseCapo]
 const curTuning=typeof baseTuningOf==='function'?baseTuningOf(p):[...(p.tuning||std)]
 const capoSchedule=[]
 if(tm&&Array.isArray(tm.bars)&&Array.isArray(p.bars)&&typeof effectiveCapoAt==='function'){
  let prev=baseCapo
  for(let bi=0;bi<Math.min(p.bars.length,tm.bars.length);bi++){
   const b=p.bars[bi],bt=tm.bars[bi]
   const ticks=[0]
   if(Array.isArray(b?.capoChanges)&&b.capoChanges.length){
    for(const entry of b.capoChanges){
     const tx=Math.round(Number(entry?.[0]))
     if(Number.isFinite(tx)&&tx>0&&tx<(b.len||3840))ticks.push(tx)
    }
   }
   ticks.sort((a,b)=>a-b)
   for(let ti=0;ti<ticks.length;ti++){
    if(ti>0&&ticks[ti]===ticks[ti-1])continue
    const tx=ticks[ti]
    const next=effectiveCapoAt(p,bi,tx)
    const changed=next.some((val,s)=>val!==prev[s])
    if(!changed&&!(bi===0&&tx===0))continue
    const tSec=tx===0?bt.time:tm.at(bt.tick+tx)
    if(tSec<=from+.00001){
     for(let s=0;s<6;s++)curCapo[s]=next[s]
    }else if(tSec<end){
     capoSchedule.push({at:Math.max(0,Math.round((tSec-from)*sr)),capo:[...next]})
    }
    prev=next
   }
  }
 }
 const tuningSchedule=[]
 if(tm&&Array.isArray(tm.bars)&&Array.isArray(p.bars)&&typeof buildTuningTimeline==='function'){
  const tl=buildTuningTimeline(p,tm)
  if(tl.hasChanges){
   for(let s=0;s<6;s++){
    curTuning[s]=tl.openMidiAtSec(s,from)
    for(const seg of tl.byStr[s]){
     if(seg.endSec<=from+.00001)continue
     if(seg.startSec>=end)break
     if(seg.endSec<=seg.startSec+.002){
      if(seg.startSec>=from&&seg.startSec<end){
       tuningSchedule.push({at:Math.max(0,Math.round((seg.startSec-from)*sr)),peg:{s,midi:seg.toMidi,smooth:false}})
      }
     }else{
      const knots=Array.isArray(seg.secKnots)&&seg.secKnots.length>=2?seg.secKnots:[[seg.startSec,seg.fromMidi],[seg.endSec,seg.toMidi]]
      for(let ki=0;ki<knots.length-1;ki++){
       const [t0,m0]=knots[ki],[t1,m1]=knots[ki+1]
       const segSpan=t1-t0
       if(segSpan<=.0001)continue
       const steps=clamp(Math.ceil(segSpan/.025),1,64)
       for(let k=1;k<=steps;k++){
        const u=k/steps,tSec=t0+segSpan*u
        if(tSec<from||tSec>=end)continue
        tuningSchedule.push({at:Math.max(0,Math.round((tSec-from)*sr)),peg:{s,midi:m0+(m1-m0)*u,smooth:true}})
       }
      }
     }
    }
   }
   tuningSchedule.sort((a,b)=>a.at-b.at)
  }
 }
 const openMidi=Array.from({length:6},(_,s)=>curTuning[s]+curCapo[s])
 const timeline=[...capoSchedule,...tuningSchedule],rubGain=(p.rub??43)/43
 // Approximate travelling fingertip on the winding. Spacing in mm per wrap.
 function scrape(e,to,until,dt,pressure){
  if(!rubGain||dt<=0||e.f===to)return
  const s=e.s,spacing=[0,0,.151,.193,.253,.308][s]
  const strCapo=e.capo??curCapo[s]
  let distance=648*Math.abs(2**(-(e.f+strCapo)/12)-2**(-(to+strCapo)/12))
  let span=Math.max(1,Math.round(sr*dt)),at=Math.max(0,Math.round((until-dt-from)*sr))
  let speed=distance*(e.shift?.fraction??1)/dt
  const unloaded=spacing&&e.shift?.grip&&!e.motion
  if(unloaded)pressure*=Math.sqrt(clamp(distance/100,.35,1))
  const smoothing=unloaded?1-Math.exp(-2*Math.PI*(2450+2200*clamp(pressure,0,1))/sr):1
  timeline.push({at,rub:{s,at,span,smoothing,skin:0,pad:0,phase:0,prev:0,slow:0,fine:0,hz:spacing?speed/spacing:0,style:e.motion?.style||'auto',
    gain:rubGain*pressure*Math.min(1.45,speed/870)*(spacing?(woodModal&&e.shift?.grip?.034:.017):.0016)*Math.sqrt(e.velocity/84)}})
 }
 let nextNid=1
 for(let e of events){
  if(e.chokeSuppressed)continue
  const nid=nextNid++
  let at=Math.max(0,Math.round((e.at-from)*sr))
  timeline.push({at,e,nid})
  if(e.s<6&&e.damp&&e.damp!=='link'&&e.damp!=='replace')timeline.push({at:Math.round((e.end-from)*sr),off:e})
  if(e.shift&&(e.chokedAt==null||e.shift.until<=e.chokedAt+.001))scrape(e,e.shift.to,e.shift.until,e.shift.dt,e.shift.pressure??.54)
  if(e.s<6&&e.mute&&!e.fx.strict&&e.fx.hold!=='damp'&&e.chokedAt==null){
   timeline.push({at:Math.round((Math.max(e.end,Math.min(e.notatedEnd,e.at+.45))-from)*sr),free:e})
  }
  if(e.s<6&&e.fx.slide){
   let dt=e.motion.length,endAt=e.motion.endAt
   if(e.chokedAt!=null&&endAt>e.chokedAt+.001){
    const startAt=endAt-dt
    if(e.chokedAt<=startAt+.001)dt=0
    else{endAt=e.chokedAt;dt=endAt-startAt}
   }
   if(dt>0){
    scrape(e,e.f+e.fx.slide,endAt,dt,1)
    const evOpen=e.midiOpen??openMidi[e.s]
    const baseOffset=(e.fx.pitch!=null?e.fx.pitch:(evOpen+e.f))-evOpen
    const fullStart=e.motion.endAt-e.motion.length
    for(let step of e.motion.steps){
     const stepSec=fullStart+e.motion.length*step.u
     if(e.chokedAt!=null&&stepSec>e.chokedAt+.0005)continue
     timeline.push({at:Math.round((stepSec-from)*sr),friction:1,s:e.s,speed:step.speed,offset:baseOffset+step.offset})
    }
   }
  }
  if(woodModal&&e.s<6&&Array.isArray(e.fx.bend)&&e.fx.bend.length){
   const rawEnd=(Number.isFinite(e.notatedEnd)&&e.notatedEnd>e.at)?Math.min(e.end,e.notatedEnd):e.end
   const bDur=Math.max(.002,rawEnd-e.at)
   const evOpen=e.midiOpen??openMidi[e.s]
   const baseOffset=(e.fx.pitch!=null?e.fx.pitch:(evOpen+e.f))-evOpen
   const pts=e.fx.bend
   for(let pi=0;pi<pts.length;pi++){
    const x0=clamp(Number(pts[pi][0])||0,0,1),c0=(Number(pts[pi][1])||0)/100
    const t0=e.at+bDur*x0
    if(x0>.0001&&t0>=from&&t0<end&&(e.chokedAt==null||t0<=e.chokedAt+.0005))timeline.push({at:Math.max(0,Math.round((t0-from)*sr)),bend:{s:e.s,offset:baseOffset+c0,nid}})
    if(pi+1<pts.length){
     const x1=clamp(Number(pts[pi+1][0])||0,0,1),c1=(Number(pts[pi+1][1])||0)/100
     const spanSec=bDur*(x1-x0)
     if(spanSec>.015&&Math.abs(c1-c0)>.03){
      const steps=clamp(Math.ceil(spanSec/.015),2,48)
      for(let k=1;k<steps;k++){
       const u=k/steps,tk=t0+spanSec*u
       if(tk>=from&&tk<end&&(e.chokedAt==null||tk<=e.chokedAt+.0005))timeline.push({at:Math.max(0,Math.round((tk-from)*sr)),bend:{s:e.s,offset:baseOffset+c0+(c1-c0)*u,nid}})
      }
     }
    }
   }
  }
 }
 timeline.sort((a,b)=>a.at-b.at||(b.capo?1:0)-(a.capo?1:0)||(b.peg?1:0)-(a.peg?1:0)||Number(!!a.e)-Number(!!b.e))
 const dampedStr=new Uint8Array(6)
 // Recover per-string damped state prior to `from` on mid-song seeks & segmented offline renders.
 if(woodModal&&from>.0001&&tm&&Array.isArray(tm.bars)&&Array.isArray(p.bars)){
  const priorEvs=[]
  for(let bi=0;bi<Math.min(p.bars.length,tm.bars.length);bi++){
   const b=p.bars[bi],bt=tm.bars[bi]
   if(!b||bt.time>from+.00001)break
   for(const sx of (b.stops||[])){
    const tSec=tm.at(bt.tick+sx)
    if(tSec<=from+.00001)priorEvs.push({t:tSec,all:1})
   }
   for(const se of (b.sfx||[])){
    if(se?.[1]==='choke'){
     const tSec=tm.at(bt.tick+(Number(se[0])||0))
     if(tSec<=from+.00001)priorEvs.push({t:tSec,all:1})
    }
   }
   if(!b.cols)continue
   const xs=Object.keys(b.cols).map(Number).sort((a,b)=>a-b)
   for(const tx of xs){
    const c=b.cols[tx]
    if(!c)continue
    const tSec=tm.at(bt.tick+tx)
    if(tSec>from+.00001)break
    if(c.mode==='choke'||c.choke||c.mode==='rest'){
     priorEvs.push({t:tSec,all:1})
     continue
    }
    const allMuted=c.mode==='mute'
    for(let s=0;s<6;s++){
     if(c.f?.[s]==null)continue
     const fx=c.fx?.[s]||{}
     const lenTicks=fx.len||c.len||480
     const endSec=tm.at(bt.tick+tx+lenTicks)
     if(allMuted||fx.dead){
      priorEvs.push({t:tSec,s,damp:1})
      const releaseSec=fx.dead?Math.min(endSec,tSec+.068):endSec
      if(!fx.strict&&fx.hold!=='damp'&&releaseSec<=from+.00001){
       priorEvs.push({t:releaseSec,s,damp:0})
      }
     }else{
      priorEvs.push({t:tSec,s,damp:0})
      if(endSec<=from+.00001){
       if(fx.hold==='damp'||fx.strict)priorEvs.push({t:endSec,s,damp:1})
       else if(fx.hold==='lift')priorEvs.push({t:endSec,s,damp:0})
      }
     }
    }
   }
  }
  priorEvs.sort((a,b)=>a.t-b.t||(a.all?1:0)-(b.all?1:0))
  for(const pe of priorEvs){
   if(pe.all)dampedStr.fill(1)
   else dampedStr[pe.s]=pe.damp
  }
 }
 const guarded=p.guard?Array.from({length:6},(_,s)=>!!p.guard[s]):null
 const rawAc=Array.isArray(p.tracks)&&p.tracks.length===1?(p.tracks[0]?.acoustics??p.acoustics):p.acoustics
 const effAc=woodModal&&typeof resolveEffectiveAcoustics==='function'?resolveEffectiveAcoustics(rawAc):null
 const airScale=effAc&&!effAc.isNeutral?effAc.airScale:1
 const couplingScale=effAc&&!effAc.isNeutral?effAc.couplingScale:1
 function makeCoreCfg(forWorker){
  return {
   wood,woodModal,useBoard,H,port,sr,B,N,from,
   rubGain,
   hitVolume:p.hitVolume??74,
   resonate:p.resonate!==false,
   guarded,
   airScale,
   couplingScale,
   curCapo:[...curCapo],
   curTuning:[...curTuning],
   openMidi:[...openMidi],
   dampedStr:Array.from(dampedStr),
   sixProfilesVal:typeof sixProfiles!=='undefined'?sixProfiles:null,
   sixBoardVal:typeof sixBoard!=='undefined'?sixBoard:null,
   timeline:forWorker?cloneTimelineForWorker(timeline):timeline
  }
 }
 const sessionId=resonanceWorkerHost.nextSessionId()
 let syncCore=null,workerReady=false,usedSync=false,scratch=null
 let recoveryChain=Promise.resolve()
 function ensureSyncCore(){
  if(!syncCore)syncCore=createResonanceCore(makeCoreCfg(false))
  return syncCore
 }
 const step=sr
 function recoverSyncBlock(targetCursor,length){
  usedSync=true
  const core=ensureSyncCore()
  if(core.getCursor()>targetCursor)throw Error('琴体振动块调度顺序错误')
  while(core.getCursor()<targetCursor){
   const gap=Math.min(step,targetCursor-core.getCursor())
   if(!scratch||scratch.length<gap)scratch=new Float32Array(Math.max(step,gap))
   core.step(gap,scratch.subarray(0,gap))
  }
  const buf=context().createBuffer(1,length,sr)
  core.step(length,buf.getChannelData(0))
  if(probe)probe(core.probeEnergies())
  return buf
 }
 let blocks=[],size=Math.round((end-from)*sr)
 for(let i=0;i<size;i+=step){
  let offset=from+i/sr,n=Math.min(step,size-i)
  const isLast=i+n>=size
  // Each block advances the shared oscillator state exactly once.
  let rendered=null,pendingPromise=null
  function queueSyncRecovery(){
   usedSync=true
   const recovered=recoveryChain.then(()=>{
    if(rendered)return rendered
    return (rendered=recoverSyncBlock(i,n))
   })
   recoveryChain=recovered.catch(()=>{})
   return recovered
  }
  let id={
   sessionId,
   create:()=>{
    if(rendered)return rendered
    usedSync=true
    const core=ensureSyncCore()
    if(core.getCursor()!==i)throw Error('琴体振动块调度顺序错误')
    const buf=context().createBuffer(1,n,sr)
    core.step(n,buf.getChannelData(0))
    if(probe)probe(core.probeEnergies())
    return rendered=buf
   },
   createAsync:()=>{
    if(rendered)return Promise.resolve(rendered)
    if(pendingPromise)return pendingPromise
    if(probe||usedSync){
     pendingPromise=queueSyncRecovery().catch(err=>{pendingPromise=null;throw err})
     return pendingPromise
    }
    if(!workerReady){
     workerReady=resonanceWorkerHost.initSession(sessionId,makeCoreCfg(true))
    }
    if(!workerReady){
     pendingPromise=queueSyncRecovery().catch(err=>{pendingPromise=null;throw err})
     return pendingPromise
    }
    pendingPromise=resonanceWorkerHost.requestChunk(sessionId,i,n,isLast).then(pcm=>{
     if(!pcm){pendingPromise=null;return null}
     const buf=context().createBuffer(1,pcm.length,sr)
     buf.getChannelData(0).set(pcm)
     rendered=buf
     return buf
    },err=>{
     if(err&&(err.message==='RESONANCE_WORKER_FAILED'||err.message==='RESONANCE_WORKER_UNAVAILABLE')){
      workerReady=false
      return queueSyncRecovery().catch(recErr=>{pendingPromise=null;throw recErr})
     }
     pendingPromise=null
     throw err
    })
    return pendingPromise
   }
  }
  blocks.push({id,s:7,at:offset,beat:offset,end:offset+n/sr,gain:1,fx:{model:true}})
 }
 return blocks
}
export function modelVoice(ctx,b,e,buf,zero){
 let src=ctx.createBufferSource(),gain=ctx.createGain(),pan=null
 src.buffer=buf
 gain.gain.value=e.gain??1
 src.connect(gain)
 if(e.fx?.trackPan){
  pan=ctx.createStereoPanner();pan.pan.value=clamp(e.fx.trackPan,-1,1)
  gain.connect(pan);pan.connect(b.input)
 }else gain.connect(b.input)
 if(b.tapTrack&&e.trackIndex!=null)b.tapTrack(e.trackIndex,gain)
 const start=zero+e.at,late=Math.max(0,ctx.currentTime-start)
 const isLive=typeof OfflineAudioContext==='undefined'||!(ctx instanceof OfflineAudioContext)
 const cleanup=()=>{
  if(!isLive)return
  try{src.disconnect()}catch{}
  try{gain.disconnect()}catch{}
  if(pan)try{pan.disconnect()}catch{}
 }
 if(late>=buf.duration){
  cleanup()
  const noop=()=>{}
  if(isLive)noop.cleanup=cleanup
  return noop
 }
 src.start(start+late,late)
 const stopFn=()=>{try{gain.gain.setTargetAtTime(0,ctx.currentTime,.006);src.stop(ctx.currentTime+.04)}catch{}}
 stopFn.endAt=start+buf.duration
 if(isLive)stopFn.cleanup=cleanup
 return stopFn
}
