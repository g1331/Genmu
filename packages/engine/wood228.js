// Genmu 2.28 ("原木 · 2.28") — 100% Free Native Acoustic Guitar Engine.
// Unifies clean audited Meta Steel takes (Strings 1-5), native 7-layer bass.json
// (String 6 down to Drop C2/C#2/D2 with zero pitch-shift), anti-nasal spruce
// voicing with brief 0-14 ms steel attack sparkle, zero-compressor uncompressed
// dynamics, full native AM/body-hit percussion, and a first-party CC0 1.0 48 kHz
// 3D wood studio room IR dynamically controlled by each score's `room` parameter.

// Official wood228 quarantine set, calibration tables, body EQ, string defaults, and
// selection policy live declaratively in packages/instrument/official-wood228.json
// (compiled by packages/instrument/instrument-profile.js & resolved via sample-resolver.js).
import { clamp } from '../shared/utils.js';
import { std, normalizeAcoustics, resolveEffectiveAcoustics, stoppedHarmonic, baseCaposOf } from '../score/model.js';
import { octaveHarmonic } from '../score/import-gp.js';
import { bankProvider, getBank } from '../instrument/bank-provider.js';
import {
 getActiveInstrumentProfile, getInstrumentCacheDigest, OFFICIAL_WOOD228_PROFILE,
 WOOD228_QUARANTINED, WOOD228_HARM_CAL, WOOD228_STEEL_CAL, WOOD228_CONTACT_CAL,
} from '../instrument/instrument-profile.js';
import { getSampleResolver, DEFAULT_SAMPLE_RESOLVER, setEventResolver } from '../instrument/sample-resolver.js';
import { measuredAttack } from '../audio/attack.js';
import { steelNominalRms, steelPitchComp } from '../core/performance.js';
import { takeEnergy } from './pluck.js';

const RETIRED_PLAYBACK_ENGINES=new Set(['e16','six','hybrid','live227'])
function normalizePlaybackEngine(engine){
 if(!engine||RETIRED_PLAYBACK_ENGINES.has(engine))return 'wood228'
 return engine
}

function isWood228(p){
 if(!p)return true
 if(Array.isArray(p.tracks)&&p.tracks.length>1){
  const hasSolo=p.tracks.some(tr=>tr.solo)
  const audible=p.tracks.filter(tr=>(hasSolo?!!tr.solo:!tr.mute)&&(tr.volume??85)>0)
  const pool=audible.length?audible:p.tracks
  return pool.some(tr=>normalizePlaybackEngine(tr.firstString)==='wood228')
 }
 return normalizePlaybackEngine(p.firstString)==='wood228'
}

const wood228IrCache=new WeakMap()
const WOOD228_IR_CACHE_MAX_PER_CTX=8
const WOOD228_IR_MIN_RATE=8000
const WOOD228_IR_MAX_RATE=192000
const WOOD228_IR_MAX_SEC=5
const WOOD228_TRUSTED_IR_ASSETS=Object.freeze({
 room_wood228:Object.freeze({sampleRate:48000,channels:2,frames:45600})
})
function wood228RoomBuffer(ctx,profileOrProject){
 if(!ctx)return null
 const activeBank=bankProvider.getBank()
 const bank=activeBank||{}
 const prof=typeof getActiveInstrumentProfile==='function'?getActiveInstrumentProfile(profileOrProject):null
 const reqIrId=prof?.roomIr?.id
 const irId=(typeof reqIrId==='string'&&Object.prototype.hasOwnProperty.call(WOOD228_TRUSTED_IR_ASSETS,reqIrId))
  ?reqIrId:'room_wood228'
 const trustedMeta=WOOD228_TRUSTED_IR_ASSETS[irId]||WOOD228_TRUSTED_IR_ASSETS.room_wood228
 const rawSrcRate=Number(trustedMeta.sampleRate)
 const srcRate=(Number.isFinite(rawSrcRate)&&rawSrcRate>=WOOD228_IR_MIN_RATE&&rawSrcRate<=WOOD228_IR_MAX_RATE)?rawSrcRate:48000
 const rawTargetRate=Number(ctx.sampleRate)
 const targetRate=(Number.isFinite(rawTargetRate)&&rawTargetRate>=WOOD228_IR_MIN_RATE&&rawTargetRate<=WOOD228_IR_MAX_RATE)?rawTargetRate:srcRate
 const cacheDigest=typeof getInstrumentCacheDigest==='function'?getInstrumentCacheDigest(prof||profileOrProject):'wood228@1'
 const bankToken=bankProvider.getBankToken(activeBank)
 const cacheKey=cacheDigest+'@'+targetRate+'@'+bankToken+':'+irId
 let ctxMap=wood228IrCache.get(ctx)
 if(ctxMap&&ctxMap.has(cacheKey))return ctxMap.get(cacheKey)
 const rec=bank[irId]
 if(!rec)return null
 const peak=rec[1],raw=atob(rec[4])
 const bytes=new Uint8Array(raw.length)
 for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
 const maxAvailableFrames=Math.floor(bytes.byteLength/4)
 const maxSrcFrames=Math.min(maxAvailableFrames,Math.ceil(srcRate*WOOD228_IR_MAX_SEC))
 const declaredFrames=Math.min(Number(rec[2])||0,trustedMeta.frames||maxSrcFrames)
 const frames=Math.min(declaredFrames,maxSrcFrames)
 if(!(frames>0))return null
 const view=new DataView(bytes.buffer)
 const scale=peak/32767
 let ir
 if(targetRate===srcRate){
  // Exact 48 kHz fast path: zero extra operations, 0.000000 bit-drift.
  ir=ctx.createBuffer(2,frames,ctx.sampleRate||srcRate)
  const L=ir.getChannelData(0),R=ir.getChannelData(1)
  for(let i=0;i<frames;i++){
   L[i]=view.getInt16(i*4,true)*scale
   R[i]=view.getInt16(i*4+2,true)*scale
  }
 }else{
  // Deterministically resample 48 kHz room IR to ctx.sampleRate so ConvolverNode
  // matches context rate, physical duration (0.950 s) stays exact, and discrete
  // convolution L2 wet energy stays invariant across sample rates.
  const srcL=new Float32Array(frames),srcR=new Float32Array(frames)
  for(let i=0;i<frames;i++){
   srcL[i]=view.getInt16(i*4,true)*scale
   srcR[i]=view.getInt16(i*4+2,true)*scale
  }
  const maxOutFrames=Math.ceil(targetRate*WOOD228_IR_MAX_SEC)
  const outFrames=Math.min(maxOutFrames,Math.max(1,Math.round(frames*targetRate/srcRate)))
  ir=ctx.createBuffer(2,outFrames,targetRate)
  const dstL=ir.getChannelData(0),dstR=ir.getChannelData(1)
  const ratio=srcRate/targetRate,last=frames-1
  const energyScale=Math.sqrt(srcRate/targetRate)
  for(let i=0;i<outFrames;i++){
   const pos=i*ratio,idx=pos|0,t=pos-idx
   const i0=idx>0?idx-1:0
   const i1=idx<last?idx:last
   const i2=idx+1<last?idx+1:last
   const i3=idx+2<last?idx+2:last
   const l0=srcL[i0],l1=srcL[i1],l2=srcL[i2],l3=srcL[i3]
   const lc0=l1,lc1=.5*(l2-l0),lc2=l0-2.5*l1+2*l2-.5*l3,lc3=.5*(l3-l0)+1.5*(l1-l2)
   dstL[i]=(((lc3*t+lc2)*t+lc1)*t+lc0)*energyScale
   const r0=srcR[i0],r1=srcR[i1],r2=srcR[i2],r3=srcR[i3]
   const rc0=r1,rc1=.5*(r2-r0),rc2=r0-2.5*r1+2*r2-.5*r3,rc3=.5*(r3-r0)+1.5*(r1-r2)
   dstR[i]=(((rc3*t+rc2)*t+rc1)*t+rc0)*energyScale
  }
 }
 if(!ctxMap){ctxMap=new Map();wood228IrCache.set(ctx,ctxMap)}
 if(!ctxMap.has(cacheKey)){
  while(ctxMap.size>=WOOD228_IR_CACHE_MAX_PER_CTX){
   const oldest=ctxMap.keys().next().value
   ctxMap.delete(oldest)
  }
 }
 ctxMap.set(cacheKey,ir)
 return ir
}

function wood228WetGain(room){
 const r=clamp(room??37,0,100)
 return r<=0?0:.155*Math.pow(r/75,.85)
}

function wood228ToneDb(tone){
 return clamp(((tone??62)-62)*.12,-4.5,4.5)
}

function resolveProjectBusAcoustics(p){
 if(!p||typeof normalizeAcoustics!=='function'||typeof resolveEffectiveAcoustics!=='function')return null
 let raw=null
 if(!Array.isArray(p.tracks)||p.tracks.length<=1){
  raw=p.tracks?.[0]?.acoustics??p.acoustics
 }else{
  const hasSolo=p.tracks.some(tr=>tr.solo)
  for(let ti=0;ti<p.tracks.length;ti++){
   const tr=p.tracks[ti]
   if(!tr||tr.kind==='percussion')continue
   const audible=(hasSolo?!!tr.solo:!tr.mute)&&(tr.volume??85)>0
   if(!audible)continue
   const norm=normalizeAcoustics(tr.acoustics)
   if(norm){raw=norm;break}
  }
 }
 const norm=normalizeAcoustics(raw)
 return norm?resolveEffectiveAcoustics(norm):null
}

function wood228Bus(ctx,p,master=true,destination=ctx.destination,enableMeters=false){
 const diagLayer=p?._wood228Diag?.layer||null
 const profile=typeof getActiveInstrumentProfile==='function'?getActiveInstrumentProfile(p):null
 const eq=profile?.bodyEq
 const cavEq=eq?.[0]||{type:'peaking',frequency:105,Q:1.2,gain:1.6}
 const boxEq=eq?.[1]||{type:'peaking',frequency:225,Q:1.4,gain:-1.5}
 const spruceEq=eq?.[2]||{type:'peaking',frequency:540,Q:1.3,gain:1.5}
 const denasalEq=eq?.[3]||{type:'peaking',frequency:1150,Q:1.2,gain:-2.5}
 const glareEq=eq?.[4]||{type:'peaking',frequency:2950,Q:1.15,gain:-.25}
 const effAc=resolveProjectBusAcoustics(p)
 const input=ctx.createGain(),stringInput=ctx.createGain(),sum=ctx.createGain()
 // Shared anti-nasal spruce body voicing for Strings 1-5 plain plucks & legato.
 // Special techniques (AM, hits, harmonics, slides, palm mutes) enter `input` / `hits`
 // directly so AM attack snap and 40-85 Hz body-hit chest thump remain 100% intact.
 const cav=ctx.createBiquadFilter(),box=ctx.createBiquadFilter(),spruce=ctx.createBiquadFilter(),denasal=ctx.createBiquadFilter(),glare=ctx.createBiquadFilter()
 cav.type=cavEq.type;cav.frequency.value=cavEq.frequency;cav.Q.value=cavEq.Q;cav.gain.value=effAc?cavEq.gain+effAc.cavDb:cavEq.gain
 box.type=boxEq.type;box.frequency.value=boxEq.frequency;box.Q.value=boxEq.Q;box.gain.value=effAc?boxEq.gain+effAc.boxDb:boxEq.gain
 spruce.type=spruceEq.type;spruce.frequency.value=spruceEq.frequency;spruce.Q.value=spruceEq.Q;spruce.gain.value=effAc?spruceEq.gain+effAc.spruceDb:spruceEq.gain
 denasal.type=denasalEq.type;denasal.frequency.value=denasalEq.frequency;denasal.Q.value=denasalEq.Q;denasal.gain.value=effAc?denasalEq.gain+effAc.denasalDb:denasalEq.gain
 glare.type=glareEq.type;glare.frequency.value=glareEq.frequency;glare.Q.value=glareEq.Q;glare.gain.value=effAc?glareEq.gain+effAc.glareDb:glareEq.gain
 stringInput.connect(cav);cav.connect(box);box.connect(spruce);spruce.connect(denasal);denasal.connect(glare);glare.connect(sum)
 input.connect(sum)

 const dcHp=ctx.createBiquadFilter(),tone=ctx.createBiquadFilter()
 dcHp.type='highpass';dcHp.frequency.value=24;dcHp.Q.value=.707
 tone.type='highshelf';tone.frequency.value=2800;tone.gain.value=effAc?clamp(wood228ToneDb(p.tone)+effAc.toneDb,-6.5,6.5):wood228ToneDb(p.tone)
 sum.connect(dcHp);dcHp.connect(tone)

 // First-party CC0 1.0 48 kHz 3D wood studio room IR (RT60=0.66s, 240 Hz HPF, 6.2 kHz LPF, rLR~=0.82).
 // `conv.normalize=false` keeps unit-L2 IR calibration exact across live & offline rendering.
 const conv=ctx.createConvolver(),wet=ctx.createGain()
 conv.normalize=false
 const ir=wood228RoomBuffer(ctx,profile||p)
 if(ir)conv.buffer=ir
 const irSendScale=Number.isFinite(profile?.roomIr?.sendScale)?clamp(profile.roomIr.sendScale,0,2):1
 const dryDiag=!!(diagLayer&&diagLayer!=='full_mix'&&diagLayer!=='room_ir')
 wet.gain.value=dryDiag?0:(irSendScale===1?wood228WetGain(p.room):wood228WetGain(p.room)*irSendScale)

 // Transparent safety peak guard ONLY (zero compression/pumping on normal acoustic playing).
 const lim=ctx.createDynamicsCompressor()
 lim.threshold.value=-1.8;lim.knee.value=3;lim.ratio.value=20;lim.attack.value=.0015;lim.release.value=.045
 if(diagLayer!=='room_ir')tone.connect(lim)
 if(ir&&!dryDiag){tone.connect(conv);conv.connect(wet);wet.connect(lim)}
 let rawInput=null
 if(diagLayer==='raw_sample'){
  rawInput=ctx.createGain()
  rawInput.connect(lim)
 }

 const phrasing=ctx.createGain(),out=ctx.createGain()
 lim.connect(phrasing)
 if(master){
  // Strictly linear below 0.80 (-1.9 dBFS); softly rounds only 1-ms simultaneous percussion spikes
  // so exported WAVs keep natural ~20-21 dB acoustic crest without 3 dB peak-normalization drop.
  const guard=ctx.createWaveShaper()
  guard.curve=Float32Array.from({length:16385},(_,i)=>{
   const x=(i/8192-1)*2.0,a=Math.abs(x)
   return a<=.80?x:Math.sign(x)*(.80+.18*Math.tanh((a-.80)/.18))
  })
  phrasing.connect(guard);guard.connect(out)
 }else phrasing.connect(out)
 out.connect(destination)

 const trackAnalysers=new Map()
 function tapTrack(ti,node){
  if(!enableMeters||ti==null||!node||typeof ctx.createAnalyser!=='function')return
  let entry=trackAnalysers.get(ti)
  if(!entry){
   const sumNode=ctx.createGain(),analyser=ctx.createAnalyser()
   analyser.fftSize=512;sumNode.connect(analyser)
   entry={sumNode,analyser,data:new Float32Array(analyser.fftSize),peak:0}
   trackAnalysers.set(ti,entry)
  }
  try{node.connect(entry.sumNode)}catch{}
 }

 const hits=ctx.createGain(),hitAir=ctx.createBiquadFilter(),hitBox=ctx.createBiquadFilter(),hitWood=ctx.createBiquadFilter()
 hits.gain.value=1
 // Place body hits inside the same wooden soundbox as the strings (104 Hz Helmholtz air cavity + 235 Hz anti-cardboard cut + 520 Hz spruce warmth)
 // while keeping >2 kHz percussive snap intact.
 hitAir.type='peaking';hitAir.frequency.value=104;hitAir.Q.value=1.25;hitAir.gain.value=1.1
 hitBox.type='peaking';hitBox.frequency.value=235;hitBox.Q.value=1.3;hitBox.gain.value=-1.4
 hitWood.type='peaking';hitWood.frequency.value=520;hitWood.Q.value=1.2;hitWood.gain.value=1.0
 hits.connect(hitAir);hitAir.connect(hitBox);hitBox.connect(hitWood);hitWood.connect(sum)
 const trackHits=new Map()
 function hitInput(ti,initialGain=1){
  const key=ti??0
  let node=trackHits.get(key)
  if(!node){
   node=ctx.createGain()
   node.gain.value=Math.max(0,initialGain??1)
   node.connect(hits)
   trackHits.set(key,node)
   tapTrack(key,node)
  }
  return node
 }

 return {
  input,stringInput,rawInput,diagLayer,out,roomSend:(ir&&!dryDiag)?conv:null,wet,tone,conv,hits,hitInput,tapTrack,trackAnalysers,phrasing,air:null,
  isWood228:true,
  updateTone(proj,t){
   hits.gain.setTargetAtTime(1,t,.015)
   if(Array.isArray(proj?.tracks)&&proj.tracks.length){
    const activeIdx=Number.isInteger(proj.activeTrack)?clamp(proj.activeTrack,0,proj.tracks.length-1):0
    const activeTr=proj.tracks[activeIdx]
    if(activeTr&&proj.hitVolume!=null&&proj.bars===activeTr.bars)activeTr.hitVolume=proj.hitVolume
    for(let ti=0;ti<proj.tracks.length;ti++){
     const g=Math.max(0,(proj.tracks[ti].hitVolume??74)/74)
     const existing=trackHits.get(ti)
     if(existing)existing.gain.setTargetAtTime(g,t,.015)
     else hitInput(ti,g)
    }
   }else{
    const g=Math.max(0,(proj?.hitVolume??74)/74)
    for(const node of trackHits.values())node.gain.setTargetAtTime(g,t,.015)
   }
   const nextAc=resolveProjectBusAcoustics(proj)
   cav.gain.setTargetAtTime(nextAc?cavEq.gain+nextAc.cavDb:cavEq.gain,t,.015)
   box.gain.setTargetAtTime(nextAc?boxEq.gain+nextAc.boxDb:boxEq.gain,t,.015)
   spruce.gain.setTargetAtTime(nextAc?spruceEq.gain+nextAc.spruceDb:spruceEq.gain,t,.015)
   denasal.gain.setTargetAtTime(nextAc?denasalEq.gain+nextAc.denasalDb:denasalEq.gain,t,.015)
   glare.gain.setTargetAtTime(nextAc?glareEq.gain+nextAc.glareDb:glareEq.gain,t,.015)
   tone.gain.setTargetAtTime(nextAc?clamp(wood228ToneDb(proj.tone)+nextAc.toneDb,-6.5,6.5):wood228ToneDb(proj.tone),t,.015)
   wet.gain.setTargetAtTime(irSendScale===1?wood228WetGain(proj.room):wood228WetGain(proj.room)*irSendScale,t,.015)
  }
 }
}

function wood228NeutralEdge(e){
 const s=e.s
 const spec=typeof OFFICIAL_WOOD228_PROFILE!=='undefined'?OFFICIAL_WOOD228_PROFILE.strings?.[s]:null
 if(spec)return e.sweep?spec.neutralEdgeSweep:spec.neutralEdgePlain
 if(e.sweep)return s>=4?.25:s===3?.35:.39
 return s>=4?.27:s===3?.34:.43
}

function wood228PluckPosToPoint(pos){
 const p=clamp(Number(pos),0,100)
 return p<=50?(.055+(p/50)*.10):(.155+((p-50)/50)*.125)
}

function wood228VoiceChain(ctx,e,output,start){
 const bank=getBank()
 const s=e.s,f=e.fx
 let head=output
 const add=(type,freq,q,gain)=>{
  const b=ctx.createBiquadFilter()
  b.type=type;b.frequency.value=freq;if(q!=null)b.Q.value=q;b.gain.value=gain
  b.connect(head);head=b;return b
 }
 const hz=440*2**(((e.midiOpen??std[s])+(e.f||0)-69)/12)
 const vel=clamp(e.velocity??80,20,127),velNorm=clamp((vel-36)/78,0,1)
 const soft=clamp((84-vel)/38,0,1)
 const shortening=clamp(1-2**(-((e.f||0)+(e.capo||0))/12),0,.72)
 const defaultEdge=wood228NeutralEdge(e)
 const edge=f.edge??defaultEdge,edgeDelta=edge-defaultEdge
 const tilt=f.tilt||0
 const semiShift=bank[e.id]?clamp((e.detune+(bank[e.id][3]||0))/100,-6,6):0
 const plainAttack=!f.link&&!f.legato&&!f.glideIn
 const accentPush=clamp(((f.accent||0)/14)+(e.sweep&&!e.mute?(f.up?.16:.48)*clamp((vel-72)/30,0,1.15):0),0,1.15)
 const vibCarry=clamp(Number(f.vibCarry)||0,0,.90),vibCut=vibCarry>.05?vibCarry:0
 const noteDur=Math.max(0,(e.end??start)-(e.at??start))
 const effPluckPoint=f.pluckPoint||(f.pluckPos!=null?wood228PluckPosToPoint(f.pluckPos):((f.wood228Tasto||f.zone==='tasto')?.255:0))

 // 1. Calibrated dynamic pluck touch & two-stage radiative upper-partial decay (skips explicit ponticello).
 if((f.voiced||f.edge!=null)&&!f.wood228Ponticello){
  const shelfHz=s<=2?2250:1550
  const hasNail=f.nail!=null
  const atkGain=(hasNail
   ?clamp(8.0*edgeDelta+.50*tilt-.90*soft+.75*accentPush,-7.5,6.5)
   :clamp(5.4*edgeDelta+.50*tilt-.90*soft+.75*accentPush,-6.0,5.0))-2.2*vibCut
  const thumbRelax=(f.thumbFilter&&(s>=3||f.rhFinger===0))?.55*Math.min(.9,f.thumbFilter.depth||0):0
  const earlyLoss=Math.max(.1,.55+1.05*soft+.65*shortening+(e.f===0?-.35:0)-thumbRelax)
  const earlySusGain=hasNail
   ?clamp(5.8*edgeDelta+.32*tilt+.30*accentPush-earlyLoss,-7.8,4.8)
   :clamp(3.4*edgeDelta+.32*tilt+.30*accentPush-earlyLoss,-6.2,3.4)
  const tau1=clamp(.068-.028*shortening-(s>=3?.012:0),.028,.078)
  const sh=add('highshelf',shelfHz,.7,atkGain)
  sh.gain.setValueAtTime(atkGain,start)
  sh.gain.setTargetAtTime(earlySusGain,start+.014,tau1)
  if(noteDur>.30){
   const lateSusGain=clamp(earlySusGain-(.85+1.05*shortening),hasNail?-8.2:-6.8,hasNail?3.6:2.4)
   const tau2=clamp(.42-.14*shortening,.22,.46)
   sh.gain.setTargetAtTime(lateSusGain,start+.14,tau2)
  }
  if(effPluckPoint&&(f.voiced||f.pluckPos!=null)){
   const combHz=clamp(hz/effPluckPoint,420,7600)
   const combInit=clamp(-1.15+.40*(f.variation||0),-1.7,-.55)
   const pk=add('peaking',combHz,1.35,combInit)
   if(noteDur>.30){
    pk.gain.setValueAtTime(combInit,start)
    pk.gain.setTargetAtTime(-.45,start+.16,.35)
   }
  }
  if(f.thumbFilter&&(s>=3||f.rhFinger===0)){
   const tf=f.thumbFilter,depth=Math.min(.9,tf.depth||0)
   if(depth>.05){
    const th=add('highshelf',tf.roll,.7,-.55*depth)
    th.gain.setValueAtTime(-.55*depth,start)
    th.gain.setTargetAtTime(-1.75*depth,start+.008,tf.tau||.016)
    if(tf.dip){
     const dp=add('peaking',tf.dip,1.35,-.55*depth)
     dp.gain.setValueAtTime(-.55*depth,start)
     dp.gain.setTargetAtTime(-1.25*depth,start+.008,tf.tau||.018)
    }
   }
  }
 }
 if(f.pluckPos!=null&&!f.wood228Ponticello){
  const pos=clamp(Number(f.pluckPos),0,100)
  if(!(f.voiced||f.edge!=null)&&effPluckPoint){
   const combHz=clamp(hz/effPluckPoint,420,7600)
   const combInit=clamp(-1.15+.40*(f.variation||0),-1.7,-.55)
   const pk=add('peaking',combHz,1.35,combInit)
   if(noteDur>.30){
    pk.gain.setValueAtTime(combInit,start)
    pk.gain.setTargetAtTime(-.45,start+.16,.35)
   }
  }
  const posTiltDb=(50-pos)/50*2.8
  if(Math.abs(posTiltDb)>1e-4){
   add('highshelf',2300,.7,posTiltDb)
  }
 }

 // 2. Altered-tuning / large-transposition formant & steel-air compensation.
 if(semiShift<-1.25){
  add('peaking',170,1.15,clamp(.42*(semiShift+1.0),-2.2,0))
  const airRec=clamp(-.54*(semiShift+1.0),0,2.4)
  const recSh=add('highshelf',3500,.7,airRec)
  recSh.gain.setValueAtTime(airRec,start)
  recSh.gain.setTargetAtTime(airRec*.55,start+.016,.080)
 }else if(semiShift>1.5){
  add('peaking',215,1.1,clamp(.32*(semiShift-1.2),0,1.4))
  add('highshelf',4600,.7,clamp(-.45*(semiShift-1.2),-1.8,0))
 }

 // Native 7-layer bass.json String 6 (`bo_`/`bf_`): full 40-100 Hz fundamental + dynamic bronze onset.
 const woundSusFloor=clamp(.95+.45*velNorm+.25*accentPush,.85,1.55)
 if(s===5&&/^b[of]_/.test(e.id)){
  add('peaking',78,1.0,.8)
  add('peaking',235,1.3,-1.5)
  add('peaking',520,1.2,1.0)
  add('peaking',1150,1.2,-1.6)
  const brOnset=clamp(1.25+1.55*velNorm+1.15*edgeDelta+.55*accentPush-1.8*vibCut,.1,3.1)
  const br=add('peaking',2450,.95,brOnset)
  br.gain.setValueAtTime(brOnset,start)
  br.gain.setTargetAtTime(woundSusFloor,start+.008,.055)
  if(plainAttack){
   const atkGain=clamp(.75+1.75*velNorm+1.0*edgeDelta+.45*accentPush-1.8*vibCut,-1.5,2.6)
   const atk=add('peaking',2200,1.1,atkGain)
   atk.gain.setValueAtTime(atkGain,start)
   atk.gain.setTargetAtTime(0,start+.002,.008)
  }
  return head
 }
 // Strings 1-5 (and high-fret String 6 fallback) enter `b.stringInput` which already carries
 // the shared spruce anti-nasal voicing (105/+1.6, 225/-1.5, 540/+1.5, 1150/-2.5, 2950/-0.25).
 if(e.sweep&&!f.am&&plainAttack){
  // Preserve clear staggered right-hand sweep definition across chord strings.
  const swGain=clamp(1.0+1.4*velNorm+.85*edgeDelta+.40*accentPush,.45,2.5)
  const sw=add('peaking',2600,1.2,swGain)
  sw.gain.setValueAtTime(swGain,start)
  sw.gain.setTargetAtTime(0,start+.003,.015)
 }
 if(s<=2){
  add('highshelf',6200,.7,-.65)
  if(plainAttack){
   const spGain=clamp(-.3+2.2*velNorm+1.5*edgeDelta+.35*accentPush-2.6*vibCut,-3.2,2.6)
   const sp=add('peaking',3650,1.35,spGain)
   sp.gain.setValueAtTime(spGain,start)
   sp.gain.setTargetAtTime(0,start+.002,.008+.003*velNorm)
  }
  if(e.id.endsWith('_3'))add('highshelf',6400,.7,-1.6)
 }else if(s===3){
  const brOnset=clamp(1.3+1.6*velNorm+1.1*edgeDelta+.5*accentPush-1.8*vibCut,.1,3.0)
  const br=add('peaking',2750,.95,brOnset)
  br.gain.setValueAtTime(brOnset,start)
  br.gain.setTargetAtTime(woundSusFloor+.10,start+.008,.052)
 }else if(s===4){
  add('peaking',105,1.1,1.9)
  const brOnset=clamp(1.15+1.45*velNorm+1.0*edgeDelta+.45*accentPush-1.8*vibCut,.1,2.7)
  const br=add('peaking',2600,.95,brOnset)
  br.gain.setValueAtTime(brOnset,start)
  br.gain.setTargetAtTime(woundSusFloor,start+.008,.055)
 }else{
  add('peaking',105,1.1,1.5)
  const brOnset=clamp(1.05+1.35*velNorm+.9*edgeDelta+.45*accentPush-1.8*vibCut,.1,2.5)
  const br=add('peaking',2600,.95,brOnset)
  br.gain.setValueAtTime(brOnset,start)
  br.gain.setTargetAtTime(woundSusFloor-.10,start+.008,.056)
 }
 return head
}

// Unified 6-string real recorded harmonics (GiaFer Taylor 114 CE, AG-PT-set, CC BY 4.0)
// for ALL three harmonic techniques in wood228: Natural (NH & rolled), Artificial (AH),
// and Tapped Harmonics (tapH). Eliminates synthetic comb-filter `node:*`, muffled `nh_*`/`ah_*`,
// and harsh `stoppedNode` high-passed noise paste.
function wood228PickHarmonic(s,f,fx,c,p,last,t,human,velocity,layer,order,mute,handNote){
 const bank=getBank()
 if(!bank.rh_0_2_2||mute)return null
 const res=typeof getSampleResolver==='function'?getSampleResolver(p):null
 const isHarmOk=cid=>res?res.isSelectable(bank,cid):Boolean(bank[cid]&&!(typeof WOOD228_QUARANTINED!=='undefined'&&WOOD228_QUARANTINED.has(cid)))
 const pol=res?.profile?.selectionPolicy
 const openMidi=p.tuning[s]+p.capo+(fx.capoShift||0)
 const isOctave=typeof stoppedHarmonic==='function'?stoppedHarmonic(fx,openMidi,f):octaveHarmonic(fx,openMidi,f)
 // Keep 6-string rasgueado rolled natural harmonics (`c.roll`, rapid chordal harmonic fans) on the same Meta Steel
 // guitar (`node:*` + `fingerFan`), while allowing rolled stopped/artificial harmonics to use real `rh_*` takes.
 if(c.roll&&!fx.tapH&&!isOctave)return null
 const natural=!fx.tapH&&!c.roll&&!fx.am&&(!fx.harmonicType||fx.harmonicType===1)
 const partial=Math.round(2**((fx.pitch-openMidi)/12))
 const isNaturalPitch=partial>=2&&partial<=8&&Math.abs(fx.pitch-openMidi-12*Math.log2(partial))<.28
 if(!isOctave&&!isNaturalPitch)return null

 let srcS=s,srcPartial=2
 if(isOctave||fx.tapH){
  // Pick the same-string real harmonic partial (P2, P3, or P4) closest in pitch
  // so transposition stays tiny (<= +-3.5 semitones across the entire neck).
  let bestErr=Infinity
  for(const k of [2,3,4]){
   const err=Math.abs(fx.pitch-(std[s]+12*Math.log2(k)))
   if(err<bestErr){bestErr=err;srcPartial=k}
  }
  // Multi-node harp harmonics (+5/+9/+7 high up the neck) can exceed std[s]+24 by >3.5 st;
  // pick the closest-pitch real harmonic take on a nearby string to avoid extreme pitch stretching.
  if(bestErr>3.5){
   let bestScore=Infinity
   for(let cs=0;cs<6;cs++){
    for(const k of [2,3,4]){
     if(!isHarmOk('rh_'+cs+'_'+k+'_2')&&!isHarmOk('rh_'+cs+'_'+k+'_1')&&!isHarmOk('rh_'+cs+'_'+k+'_3'))continue
     const err=Math.abs(fx.pitch-(std[cs]+12*Math.log2(k)))
     const score=err+Math.abs(cs-s)*.15
     if(score<bestScore){bestScore=score;srcS=cs;srcPartial=k}
    }
   }
  }
 }else{
  srcPartial=partial<=2?2:partial===3?3:4
 }

 const kind=isOctave?(fx.tapH?'tapAH':'ah'):natural?'nh':fx.tapH?'tapH':(c.roll?'roll':'nh')
 const isSingleBell=(kind==='nh'||kind==='ah')
 const prefix='rh_'+srcS+'_'+srcPartial+'_'
 const singleSoft=pol?.singleHarmonic?.softMax??78
 const singleFirm=pol?.singleHarmonic?.firmMin??98
 const singleAltMax=pol?.singleHarmonic?.repeatAltMax??96
 const otherSoft=pol?.otherHarmonic?.softMax??56
 const otherFirm=pol?.otherHarmonic?.firmMin??88
 let l
 if(isSingleBell){
  // Velvety bell-first layer selection for NH/AH: keep soft & lyrical harp harmonics on pure,
  // low-click L1 (v < 78) and balanced L2 (78 <= v < 98), alternating L1 <-> L2 on same-string
  // repeats < 96 instead of jumping into harsh-nail L3 (reserved for forceful accents v >= 98).
  l=velocity<singleSoft?1:velocity<singleFirm?2:3
  if(last[s]?.id===prefix+l&&human>0){
   l=velocity<singleAltMax?(l===1?2:1):(l===3?2:3)
  }
 }else{
  l=velocity<otherSoft?1:velocity<otherFirm?2:3
  if(last[s]?.id===prefix+l&&human>0){
   l=l===2?(velocity>72?3:1):2
  }
 }
 let id=prefix+l
 if(!isHarmOk(id)){
  let found=null
  const altLayers=l===1?[2,3]:l===2?[1,3]:[2,1]
  for(const al of altLayers){
   if(isHarmOk(prefix+al)){found={id:prefix+al,cs:srcS,k:srcPartial,l:al};break}
  }
  if(!found){
   let bestScore=Infinity
   const tryLayers=[l,...altLayers]
   for(let cs=0;cs<6;cs++){
    for(const k of [2,3,4]){
     const err=Math.abs(fx.pitch-(std[cs]+12*Math.log2(k)))
     const baseScore=err+Math.abs(cs-s)*.15
     for(let li=0;li<tryLayers.length;li++){
      const cl=tryLayers[li],cid='rh_'+cs+'_'+k+'_'+cl
      if(!isHarmOk(cid))continue
      const sc=baseScore+li*.05
      if(sc<bestScore){bestScore=sc;found={id:cid,cs,k,l:cl}}
     }
    }
   }
  }
  if(!found)return null
  id=found.id;srcS=found.cs;srcPartial=found.k;l=found.l
 }
 const rec=bank[id]
 if(!rec)return null

 const srcMidi=std[srcS]+12*Math.log2(srcPartial)
 const detune=100*(fx.pitch-srcMidi)-rec[3]+human*1.45*Math.sin(13*t+s)
 const cal=res?res.getHarmCal(id):WOOD228_HARM_CAL[id]
 const rms=isSingleBell&&cal?Math.max(.028,cal[1]):Math.max(.030,rec[2])
 let target=.044

 if(isOctave){
  fx.octaveNode=true
  // Balanced cleanly alongside regular steel-string plucks (~-3.0 dB vs prior hot level)
  // so cascading NH <-> AH harp scales and tapAH sit naturally without jumping out.
  target=(fx.tapH?.033:.0225)*Math.pow(velocity/84,1.06)*(s>=4?.94:1)
 }else if(natural){
  fx.natural=partial
  // Delicate acoustic harmonic level (~-2.7 dB rendered vs prior hot level) balanced cleanly
  // against adjacent plain plucks; gentle velocity curve (1.06) avoids note-to-note drops.
  target=.0215*Math.pow(velocity/84,1.06)*(s>=4?.94:1)*(partial>=4?.93:1)*(handNote?.inside?1.04:1)
 }else if(fx.tapH){
  const countScale=1/Math.sqrt(Math.max(1,order.length))
  const strike=clamp(Number(fx.strike??1),0,2)
  target=.037*Math.pow(velocity/88,1.15)*(.96+.04*strike)*countScale*(s>=4?.96:1.05)
 }else{
  // On 6-string rolled harmonics (`c.roll`), let the top strings (S1/S2) soar brightly over the roll
  // just like real flamenco/fingerstyle rasgueado harmonics.
  const rollTilt=c.roll?(s===0?1.45:s===1?1.18:s===2?1.02:.86):1
  const countScale=c.roll?1/Math.sqrt(Math.max(1,order.length*.55)):1
  target=.037*Math.pow(velocity/86,1.12)*countScale*rollTilt*(s>=4?.92:1)*(partial>=4?.94:1)
 }

 // Compensate pure L1 takes (+0.5 dB) so L1 <-> L2 round-robin stays seamless without volume dips.
 if(isSingleBell&&l===1)target*=1.06

 fx.node=true
 fx.wood228Harm=kind
 if(isSingleBell&&cal)fx.wood228HarmClick=cal[2]
 return {id,detune,gain:target/rms,delay:0}
}

// Studio-clean, pitch-tracked harmonic voicing for real `rh_*` recordings.
// Every harmonic gets a pitch-tracked sub-fundamental HPF (killing <120 Hz rumble & mains hum)
// and a smooth pitch-aware upper LPF ceiling (silencing >9-12 kHz hiss while keeping partials
// up to 6.5*f0 crystalline). NH & AH route through `b.stringInput` (shared spruce body) + room halo;
// `tapH` & `roll` bypass the 1150 Hz spruce dip so high-fret tapped & rolled P4 bells stay radiant.
function wood228HarmonicChain(ctx,v,env,e,start){
 const kind=e.fx.wood228Harm
 const pitch=e.fx.pitch||67
 const f0=440*2**((pitch-69)/12)
 let head=env
 const add=(type,freq,q,gain)=>{
  const b=ctx.createBiquadFilter()
  b.type=type;b.frequency.value=freq;if(q!=null)b.Q.value=q;if(gain!=null)b.gain.value=gain
  b.connect(head);head=b;return b
 }
 // Pitch-tracked sub-fundamental HPF kills mic rumble & sub-f0 noise cleanly on every register.
 const hpHz=Math.max(95,Math.min(1800,f0*.70))
 add('highpass',hpHz,.72,null)
 // Pitch-aware gentle LPF ceiling preserves pure steel shimmer up to 6.5*f0 while silencing HF hiss.
 const lpHz=Math.min(11500,Math.max(5500,f0*6.5))
 add('lowpass',lpHz,.65,null)

 if(kind==='roll'){
  add('peaking',clamp(f0*3.0,2600,4800),1.2,2.0)
  add('peaking',clamp(f0*4.5,4200,6800),1.1,1.2)
 }else if(kind==='tapH'){
  // Pure singing metallic rebound ring blooming AFTER the fret-slap impact (`onset = fx.lift`).
  add('peaking',clamp(f0*3.0,2200,4400),1.2,1.6)
  if(hpHz<290)add('peaking',360,1.0,.8)
 }else if(kind==='tapAH'){
  // Warm, glowing tapped octave harmonic blooming out of its underlying fretted steel string.
  add('peaking',clamp(f0*2.6,2000,4200),1.2,1.1)
  if(hpHz<290)add('peaking',360,1.0,.8)
 }else{
  // Studio-clean crystalline harmonic voicing for single NH & AH:
  // 1) Keep warm-register harmonics balanced while trimming low-mid thickness when below HPF crossover.
  if(hpHz<290){
   const lowMidGain=pitch>=70?-1.2:pitch>=66?-.5:.6
   add('peaking',340,1.0,lowMidGain)
  }
  // 2) Restore singing 2nd-partial glass clarity (counteracts b.stringInput's 1150 Hz -3.2 dB dip).
  add('peaking',1350,.95,2.2)
  // 3) Pitch-aware harmonic presence (replaces blunt +4.2 dB broadband 4.8-24 kHz hiss shelf!):
  //    Illuminates actual 3rd-4.6th harmonic shimmer strictly below `lpHz`, while clicky L2/L3 takes
  //    still suppress only the initial 0-12 ms nail spike before opening smoothly into pure bell ring.
  const clickDb=e.fx.wood228HarmClick??-14
  const excessClick=Math.max(0,clickDb+12)
  const clickCut=excessClick>0?clamp(-2.0-excessClick*.48,-8.5,-2.0):0
  const presHz=clamp(f0*3.0,2400,4800)
  const presTarget=kind==='ah'?2.5:2.3
  const bellPres=add('peaking',presHz,1.25,presTarget)
  if(clickCut<0){
   bellPres.gain.setValueAtTime(clickCut*.45,start)
   bellPres.gain.setTargetAtTime(presTarget,start+.005,.012)
  }
  const airHz=Math.min(lpHz*.78,clamp(f0*4.6,4000,6600))
  const airTarget=1.4
  const shimmer=add('peaking',airHz,1.15,airTarget)
  if(clickCut<0){
   shimmer.gain.setValueAtTime(clickCut*.8,start)
   shimmer.gain.setTargetAtTime(airTarget,start+.006,.016)
  }
 }
 v.connect(head)
}

// Punchy woody-bronze damped steel-string voice for `xx` dead-note strokes & vertical slap-mutes in wood228.
// Uses onset-aligned real `mu_*` muted guitar recordings with crisp steel-on-fret bite.
function wood228DeadVoice(ctx,v,env,e,start,dur){
 const s=e.s,ghost=e.fx.ghostBrush!=null?clamp(e.fx.ghostBrush,.35,1):1
 const isSlap=!!e.fx.wood228SlapDead,isAmDead=!!e.fx.wood228AmDead
 const lp=ctx.createBiquadFilter(),warm=ctx.createBiquadFilter(),bite=ctx.createBiquadFilter()
 lp.type='lowpass';lp.Q.value=.62
 const hiStart=isAmDead?(e.fx.nearBridge?8200:7200):isSlap?(s>=4?5600:6800):((s>=4?3400:4400)*(.80+.20*ghost))
 const hiEnd=isAmDead?2600:isSlap?(s>=4?2200:2800):((s>=4?1350:1750)*(.82+.18*ghost))
 lp.frequency.setValueAtTime(hiStart,start)
 lp.frequency.setTargetAtTime(hiEnd,start+.003,isAmDead?.014:isSlap?.016:.014)
 warm.type='peaking';warm.frequency.value=isAmDead?210:(s>=4?220:290);warm.Q.value=1.1;warm.gain.value=isAmDead?-1.8:isSlap?-.8:1.8
 bite.type='peaking';bite.frequency.value=isAmDead?3450:isSlap?3250:2350;bite.Q.value=1.2;bite.gain.value=isAmDead?5.4:isSlap?4.6:2.6
 bite.gain.setValueAtTime(isAmDead?5.4:isSlap?4.6:2.6,start)
 bite.gain.setTargetAtTime(0,start+.003,isAmDead?.014:isSlap?.016:.012)
 v.connect(lp);lp.connect(warm);warm.connect(bite);bite.connect(env)
 // The mu recording already decays. Keep the wire audible through a light backswing.
 const back=e.nailReturn
 env.gain.setValueAtTime(e.gain,start+(back?Math.min(.016,dur*.35):Math.min(.005,dur*.16)))
 env.gain.exponentialRampToValueAtTime(e.gain*(isAmDead?.012:isSlap?.015:back?.30:.022),start+dur)
}

// Bartok Snap Pizzicato voice: vertical upward pull snapping wire onto nickel fret crown.
function wood228SnapPizzVoice(ctx,v,env,e,start,dur){
 const s=e.s,vel=clamp((e.velocity||92)/90,.7,1.35)
 const baseDetune=e.path?0:e.detune
 if(!e.path&&!e.fx.bend?.length&&!e.fx.tailBends?.length){
  v.detune.setValueAtTime(baseDetune+18*vel,start)
  v.detune.setTargetAtTime(baseDetune,start+.0015,.014)
 }
 let head=env
 const add=(type,freq,q,gain)=>{
  const b=ctx.createBiquadFilter()
  b.type=type;b.frequency.value=freq;if(q!=null)b.Q.value=q;if(gain!=null)b.gain.value=gain
  b.connect(head);head=b;return b
 }
 const clang=add('peaking',2950,1.05,5.2*vel)
 clang.gain.setValueAtTime(5.2*vel,start)
 clang.gain.setTargetAtTime(1.4,start+.005,.048)
 const sheen=add('highshelf',5400,.7,2.8*vel)
 sheen.gain.setValueAtTime(2.8*vel,start)
 sheen.gain.setTargetAtTime(.4,start+.004,.036)
 add('peaking',185,1.2,-2.0)
 if(s===5&&/^b[of]_/.test(e.id))add('peaking',82,1.0,1.6)
 v.connect(head)
 env.gain.setValueAtTime(e.gain,start+dur)
}

// Sul Ponticello (near-bridge pluck) post-chain EQ: thinned fundamental, glassy upper-harmonic saddle bite.
function wood228PonticelloChain(ctx,e,dst){
 const f0=440*2**(((e.midiOpen??std[e.s])+(e.f||0)-69)/12)
 let head=dst
 const add=(type,freq,q,gain)=>{
  const b=ctx.createBiquadFilter()
  b.type=type;b.frequency.value=freq;if(q!=null)b.Q.value=q;if(gain!=null)b.gain.value=gain
  b.connect(head);head=b;return b
 }
 add('highpass',clamp(f0*1.75,180,920),.82,null)
 add('peaking',clamp(f0,82,780),1.35,-8.5)
 add('peaking',3600,1.0,8.2)
 add('highshelf',5400,.7,6.8)
 return head
}

// Sul Tasto (over-fingerboard pluck) post-chain EQ: warm, round fundamental-led voicing with gentle HF roll-off.
function wood228TastoChain(ctx,e,dst){
 const f0=440*2**(((e.midiOpen??std[e.s])+(e.f||0)-69)/12)
 let head=dst
 const add=(type,freq,q,gain)=>{
  const b=ctx.createBiquadFilter()
  b.type=type;b.frequency.value=freq;if(q!=null)b.Q.value=q;if(gain!=null)b.gain.value=gain
  b.connect(head);head=b;return b
 }
 add('peaking',clamp(f0,95,460),1.15,1.8)
 add('peaking',380,.95,2.6)
 add('highshelf',2300,.7,-4.6)
 return head
}

// Vertical single-finger / flat-hand slap-struck real steel string voice (`R.H.T.` & `tapH` bass companion).
// Unlike horizontal finger-plucking, striking vertically straight onto the fretboard drives the steel wire
// into the nickel fret crown (+8 cent impact tension kick, bright 2.6-6 kHz bronze-on-fret clang, full
// uncompressed sustaining string body, zero muddy cardboard thud or horizontal brush scrape).
function wood228RightTapVoice(ctx,v,env,e,start,dur){
 const bank=getBank()
 const s=e.s,isTapHComp=e.fx.wood228RightTap==='tapH'
 const vel=clamp((e.velocity||86)/92,.65,1.25)
 const baseDetune=e.path?0:e.detune,pitchKick=(isTapHComp?8.2:7.8)*vel
 v.detune.setValueAtTime(baseDetune+pitchKick,start)
 v.detune.setTargetAtTime(baseDetune,start+.002,.020)

 let head=env
 // Normalize per-take attack-window energy against whole-file RMS (matching plain-pluck
 // `pluckGain` / `wood228Nail`) so fallback L3/high-fret takes stay consistent in loudness.
 if(!isTapHComp&&!e.path&&v.buffer&&bank[e.id]&&typeof takeEnergy==='function'&&typeof measuredAttack==='function'){
  const rate=2**(e.detune/1200)
  const off=Math.max(0,measuredAttack(v.buffer)-.0028*rate)
  const win=clamp(dur-.012,.06,.175)
  const power=takeEnergy(v.buffer,off,rate,win,s>=4)
  const nominal=steelNominalRms(bank[e.id][2])
  const cal=ctx.createGain()
  cal.gain.value=clamp(nominal/Math.max(.003,power),.55,1.45)
  cal.connect(head);head=cal
 }
 const add=(type,freq,q,gain)=>{
  const b=ctx.createBiquadFilter()
  b.type=type;b.frequency.value=freq;if(q!=null)b.Q.value=q;if(gain!=null)b.gain.value=gain
  b.connect(head);head=b;return b
 }
 // Crisp vertical steel-on-fret clang + open metallic shimmer fading smoothly into natural steel sustain.
 const clangAtk=(isTapHComp?4.8:3.4)*vel,clangSus=isTapHComp?1.8:.8,clangTau=isTapHComp?.055:.032
 const clang=add('peaking',2750,1.0,clangAtk)
 clang.gain.setValueAtTime(clangAtk,start)
 clang.gain.setTargetAtTime(clangSus,start+.006,clangTau)
 const sheenAtk=(isTapHComp?2.4:1.8)*vel,sheenSus=isTapHComp?.5:.25,sheenTau=isTapHComp?.042:.028
 const sheen=add('highshelf',5200,.7,sheenAtk)
 sheen.gain.setValueAtTime(sheenAtk,start)
 sheen.gain.setTargetAtTime(sheenSus,start+.004,sheenTau)
 add('peaking',195,1.2,-2.2)
 if(s===5&&/^b[of]_/.test(e.id)){
  add('peaking',78,1.0,1.1)
  add('peaking',1150,1.2,-1.6)
 }
 v.connect(head)
 env.gain.setValueAtTime(e.gain,start+dur)
}

// Tambora bridge-strike voice: warm, fundamental-heavy, fast-decaying percussive chord resonance
// struck with the right-hand thumb/palm near the saddle (no bright fingernail attack).
function wood228TamboraVoice(ctx,v,env,e,start,dur){
 const s=e.s,vel=clamp((e.velocity||84)/92,.55,1.3)
 const baseDetune=e.path?0:e.detune
 v.detune.setValueAtTime(baseDetune+6.0*vel,start)
 v.detune.setTargetAtTime(baseDetune,start+.002,.022)
 const f0=440*2**(((e.midiOpen??std[s])+(e.f||0)-69)/12)
 let head=env
 const add=(type,freq,q,gain)=>{
  const b=ctx.createBiquadFilter()
  b.type=type;b.frequency.value=freq;if(q!=null)b.Q.value=q;if(gain!=null)b.gain.value=gain
  b.connect(head);head=b;return b
 }
 const lp=add('lowpass',s>=4?2100:2550,.62,null)
 lp.frequency.setValueAtTime(s>=4?2100:2550,start)
 lp.frequency.setTargetAtTime(s>=4?980:1240,start+.006,.042)
 add('peaking',clamp(f0,82,360),1.15,3.4)
 add('peaking',165,1.1,2.0)
 add('highshelf',3200,.7,-5.5)
 v.connect(head)
 const hold=Math.min(.014,dur*.15)
 env.gain.setValueAtTime(e.gain,start+hold)
 env.gain.exponentialRampToValueAtTime(Math.max(.00001,e.gain*.075),start+dur)
}

// Clean audited native string take selector (same-guitar `bass.json` on S6, non-quarantined
// `steel.json` on S1-S5). Used across all wood228 non-plain string techniques (L.H. tap, H/P,
// slides, bends, AM, rasgueado, rightTap, tapH companions) so ZERO quarantined takes are used.
function wood228PickCleanString(s,note,open,seed,preferFirm=false,velocity=null,prevId=null,prev2Id=null,resolver=null){
 const bank=getBank()
 const res=resolver||(typeof DEFAULT_SAMPLE_RESOLVER!=='undefined'?DEFAULT_SAMPLE_RESOLVER:null)
 const isOk=cid=>res?res.isSelectable(bank,cid):Boolean(bank[cid]&&!WOOD228_QUARANTINED.has(cid))
 const pol=res?.profile?.selectionPolicy
 const plainSoft=pol?.plain?.softMax??60
 const plainFirm=pol?.plain?.firmMin??89
 const bassOrder=pol?.bassOrder
 if(s===5&&note>=(open?36:37)&&note<=(open?40:51)){
  let order
  if(velocity!=null){
   order=(preferFirm||velocity>=plainFirm)?(bassOrder?.firm||[4,5,3,6]):velocity<plainSoft?(bassOrder?.soft||[0,2,1,3]):(bassOrder?.mid||[2,3,1,5])
  }else{
   order=preferFirm?(bassOrder?.defaultFirm||[4,5,3,6]):(bassOrder?.default||[2,3,4,5])
  }
  const prefix=(open?'bo_':'bf_')+note+'_'
  let layers=order.filter(v=>isOk(prefix+v))
  if(!layers.length){
   layers=[0,1,2,3,4,5,6].filter(v=>isOk(prefix+v))
  }
  if(layers.length){
   const nonRepeat=(prevId||prev2Id)?layers.filter(v=>prefix+v!==prevId&&prefix+v!==prev2Id):layers
   const nonPrev=prevId?layers.filter(v=>prefix+v!==prevId):layers
   const pool=nonRepeat.length?nonRepeat:(nonPrev.length?nonPrev:layers)
   const v=pool[Math.abs(seed)%pool.length]
   return {id:prefix+v,base:note}
  }
 }
 const rel=note-std[s],base=open?0:clamp(Math.round(rel),rel<=.5?0:1,20)
 const offsets=open?[0,1,2,3]:[base,base+1,base-1,base+2,base-2,base+3,base-3]
 if(!open&&rel<=.5&&!offsets.includes(0))offsets.push(0)
 const velLayer=velocity!=null?(preferFirm||velocity>=plainFirm?3:velocity<plainSoft?1:2):(preferFirm?3:2)
 const layerOrder=velLayer===3?[3,2,1]:velLayer===1?[1,2,3]:[2,3,1]
 const prevCal=prevId?(res?res.getSteelCal(prevId):WOOD228_STEEL_CAL[prevId]):null
 const cands=[],seenK=new Set()
 for(const k of offsets){
  if(k<0||k>20||seenK.has(k))continue
  if(!open&&k===0&&!(rel<=.5))continue
  seenK.add(k)
  const shiftSemis=(std[s]+k)-note
  const absShift=Math.abs(shiftSemis)
  const pCost=absShift*1.6+Math.max(0,absShift-2)*.8+(shiftSemis>1.5?(shiftSemis-1.5)*.4:0)+(open!==(k===0)?.65:0)
  for(const l of layerOrder){
   const id=[s,k,l].join('_')
   if(!isOk(id))continue
   const lCost=l===velLayer?0:Math.abs(l-velLayer)===1?.3:1.1
   const rCost=(prevId&&id===prevId?1.45:0)+(prev2Id&&id===prev2Id?.90:0)
   const cal=res?res.getSteelCal(id):WOOD228_STEEL_CAL[id]
   const hfCost=(prevCal&&cal)?Math.max(0,Math.abs(cal[1]-prevCal[1])-3.4)*.95:0
   cands.push({id,base:std[s]+k,cost:pCost+lCost+rCost+hfCost})
  }
 }
 if(!cands.length){
  for(let d=0;d<=24&&!cands.length;d++){
   const ks=d?[base+d,base-d]:[base]
   for(const k of ks){
    if(k<0||k>24)continue
    for(const l of layerOrder){
     const id=[s,k,l].join('_')
     if(isOk(id))cands.push({id,base:std[s]+k,cost:Math.abs(k-base)*2})
    }
   }
  }
 }
 if(!cands.length&&s===5){
  const prefixes=open?['bo_','bf_']:['bf_','bo_']
  for(let d=1;d<=15&&!cands.length;d++){
   for(const nn of [note+d,note-d]){
    if(nn<36||nn>51)continue
    for(const pref of prefixes){
     for(const v of [2,3,4,5,1,0,6]){
      const id=pref+nn+'_'+v
      if(isOk(id))cands.push({id,base:nn,cost:d*1.8+(pref!==prefixes[0]?.4:0)})
     }
    }
   }
  }
 }
 if(!cands.length){
  for(let ds=1;ds<=5&&!cands.length;ds++){
   for(const cs of [s-ds,s+ds]){
    if(cs<0||cs>5)continue
    for(let k=0;k<=24;k++){
     const absShift=Math.abs((std[cs]+k)-note)
     for(const l of layerOrder){
      const id=[cs,k,l].join('_')
      if(!isOk(id))continue
      const lCost=l===velLayer?0:Math.abs(l-velLayer)===1?.3:1.1
      cands.push({id,base:std[cs]+k,cost:absShift*1.6+ds*2.5+lCost})
     }
    }
    if(cs===5&&!cands.length){
     for(let nn=36;nn<=51;nn++){
      for(const pref of ['bf_','bo_']){
       for(const v of [2,3,4,5,1,0,6]){
        const id=pref+nn+'_'+v
        if(isOk(id))cands.push({id,base:nn,cost:Math.abs(nn-note)*1.6+ds*2.5})
       }
      }
     }
    }
   }
  }
 }
 if(!cands.length)return null
 cands.sort((a,b)=>a.cost-b.cost)
 const top=cands.slice(0,Math.min(3,cands.length))
 if(prevId||prev2Id){
  const fresh=top.find(c=>c.id!==prevId&&c.id!==prev2Id&&c.cost-top[0].cost<1.2)
  if(fresh)return fresh
  if(prevId&&top.length>1&&top[0].id===prevId&&top[1].cost-top[0].cost<1.0)return top[1]
 }
 return velocity!=null?top[0]:top[Math.abs(seed)%top.length]
}

const wood228Cleaned=new WeakSet()
function wood228CleanEvent(e,prevId=null,opts=null){
 const bank=getBank()
 if(!e||!(e.s<6)||wood228Cleaned.has(e))return false
 const f=e.fx
 if(f.model||f.dead||f.pitch!=null||f.wood228Harm||f.palmSample||f.directTake||f.airTake||f.voiced)return false
 const isBassId=typeof e.id==='string'&&/^b[of]_\d+_\d+$/.test(e.id)
 if(typeof e.id!=='string'||(!/^[0-5]_\d+_[123]$/.test(e.id)&&!isBassId))return false
 const old=bank[e.id]
 if(!old)return false
 const res=opts?.resolver||(typeof DEFAULT_SAMPLE_RESOLVER!=='undefined'?DEFAULT_SAMPLE_RESOLVER:null)
 const s=e.s,note=e.midiOpen+e.f,open=e.f===0
 const inBassRange=s===5&&note>=(open?36:37)&&note<=(open?40:51)
 const isSelectableNow=res?res.isSelectable(bank,e.id):Boolean(bank[e.id]&&!WOOD228_QUARANTINED.has(e.id))
 const isQuarantined=!isSelectableNow
 const compScale=opts?.prevCompScale??.79
 const rawCents=e.detune+steelPitchComp(old[3],compScale)
 let playCents=rawCents-Math.round(rawCents/100)*100
 if(Math.abs(playCents)>10)playCents=0
 if(opts?.clampErr!=null)playCents=clamp(playCents,-opts.clampErr,opts.clampErr)
 const wantBass=inBassRange&&!opts?.noBass&&!isBassId
 if(!wantBass&&!isQuarantined&&!opts?.forceReselect){
  const baseMidi=isBassId?Number(e.id.split('_')[1]):(std[s]+Number(e.id.split('_')[1]))
  e.detune=100*(note-baseMidi)-old[3]+playCents
  if(opts?.setWood228)f.wood228=true
  if(e.path){
   f.wood228Slide=true
   if(typeof setEventResolver==='function'&&res)setEventResolver(e,res)
  }
  wood228Cleaned.add(e)
  return true
 }
 const seed=(Math.floor(e.beat*17341)^Math.imul(s+3,8353)^Math.imul(e.f+7,2657))>>>0
 const take=wood228PickCleanString(s,note,open,seed,!!opts?.preferFirm,e.velocity??80,prevId,null,res)
 if(!take||!bank[take.id]){
  if(isQuarantined){e._quarantineSuppressed=true;e.gain=0}
  return false
 }
 const rec=bank[take.id]
 e.gain*=steelNominalRms(old[2])/steelNominalRms(rec[2])
 e.id=take.id
 e.delay=Math.max(0,rec[0]*.001-.003)
 e.detune=100*(note-take.base)-rec[3]+playCents
 if(opts?.setWood228||(e.path&&!f.wood228RightTap&&!f.am&&!f.rake&&!e.mute&&!f.fan&&!f.fullStop&&s===5&&/^b[of]_/.test(take.id)))f.wood228=true
 if(e.path){
  f.wood228Slide=true
  if(typeof setEventResolver==='function'&&res)setEventResolver(e,res)
 }
 wood228Cleaned.add(e)
 return true
}

// Physical underlying steel-string resonance coupled into every tapped harmonic (`tapH`/`tapAH`).
// When a guitarist slaps a string over a fret wire, the finger cannot isolate a zero-width
// mathematical node: the actual open/fretted speaking length ALSO vibrates at `f0` + metallic
// wire-on-fret overtones from t=0, damping faster than the sustaining harmonic bell while
// fusing fret-slap impact and harmonic ring into one real acoustic steel guitar event.
function wood228TapStringVoice(ctx,v,env,e,start,dur){
 const s=e.fx.origS??2,isAH=e.fx.tapBodyKind==='tapAH'
 const pitchKick=isAH?5.2:7.5
 v.detune.setValueAtTime(e.detune+pitchKick,start)
 v.detune.setTargetAtTime(e.detune,start+.002,.020)

 let head=env
 const add=(type,freq,q,gain)=>{
  const b=ctx.createBiquadFilter()
  b.type=type;b.frequency.value=freq;if(q!=null)b.Q.value=q;if(gain!=null)b.gain.value=gain
  b.connect(head);head=b;return b
 }
 if(isAH){
  // Tapped artificial harmonic (`tapAH`): shares the same vertical fretboard-slap DNA
  // as chordal `tapH`—crisp string-on-fret rebound bite + warm fretted-string body blooming into octave AH.
  const lp=add('lowpass',5200,.60,null)
  lp.frequency.setValueAtTime(5200,start)
  lp.frequency.setTargetAtTime(1750,start+.010,.085)
  const tapBite=add('peaking',2650,1.1,3.2)
  tapBite.gain.setValueAtTime(3.2,start)
  tapBite.gain.setTargetAtTime(.8,start+.005,.030)
 }else{
  // Full-hand chordal tapped harmonic (`tapH`): crisp steel-on-fret clang
  // + live metallic wire shimmer + real open-string `f0` chord body fusing into the harmonic bell.
  const lp=add('lowpass',s>=4?6800:8600,.58,null)
  lp.frequency.setValueAtTime(s>=4?6800:8600,start)
  lp.frequency.setTargetAtTime(s>=4?2150:2950,start+.014,.165)
  const clang=add('peaking',3100,1.0,5.2)
  clang.gain.setValueAtTime(5.2,start)
  clang.gain.setTargetAtTime(2.2,start+.008,.072)
  const sheen=add('highshelf',5600,.7,2.2)
  sheen.gain.setValueAtTime(2.2,start)
  sheen.gain.setTargetAtTime(.4,start+.006,.048)
  if(s>=4)add('peaking',195,1.2,-1.8)
  if(s===5&&/^b[of]_/.test(e.id)){
   add('peaking',80,1.0,1.2)
   add('peaking',1150,1.2,-1.6)
  }
 }
 v.connect(head)
 const hold=Math.min(isAH?.004:.008,dur*.15)
 env.gain.setValueAtTime(e.gain,start+hold)
 env.gain.exponentialRampToValueAtTime(Math.max(.000001,e.gain*(isAH?.18:.30)),start+dur)
}

// Unified fingerstyle-calibrated vertical-slap, strum & `xx` muted-strum polishing for wood228:
//   0. Restore uncompressed multi-string strum loudness (undoing legacy -6..-9 dB bus-comp cuts).
//   0b. Unified Vertical Slap Physics across ALL four percussive-string techniques:
//       - Tapped Harmonics (`tapH`/`tapAH`): real underlying steel-string body (`wood228TapBody`)
//         + live steel-on-fret clang (chordal `tapH`) or warm fretted body (single-note `tapAH`).
//       - Single-finger Vertical Slap-Struck Notes (`rightTap` / `R.H.T.`): native clean strings with
//         vertical fret-collision rebound (`wood228RightTapVoice`), crisp wire-on-fret crack, subtle
//         accidental harmonic shimmer, and removal of boomy cardboard `hit`/`wood`/`brush` mud.
//       - Percussive Slap-Mute (`c.slap` + `fullStop`) & Fingerboard Slap (`boardSlap` / `atBoard`):
//         eliminate stacked sub-400 Hz cardboard thuds, fix `atBoard` +16 dB dead-string overshoot,
//         and deliver crisp metallic steel-wire-on-fret snare snap.
//   1-3. Upgrade `xx` dead-note strums to onset-aligned real `mu_*`, normalize `brush`/`back`,
//        replace synthetic `node:*` (`fx.caught`), and de-ring `fx.blocked`.
function wood228PolishStrokes(events,p){
 const bank=getBank()
 if(!isWood228(p))return events
 const res=typeof getSampleResolver==='function'?getSampleResolver(p):null
 const BRIGHT_SLAPS=['slap5','slap1','slap2','slap6']
 const byBeat=new Map()
 for(const e of events){
  if(e.fx.model||e.chokeSuppressed)continue
  const k=Math.round(e.beat*1000)
  let g=byBeat.get(k)
  if(!g){g={deadStr:[],normStr:[],normSweep:0,fan:0,tapH:0,tapHHarms:[],handTapStr:[],tapHCompStr:[],tex:[],wire:[],pad:[],hand:[],slapEv:[],isUp:false,ghost:1};byBeat.set(k,g)}
  if(e.s<6){
   if(e.fx.dead&&!e.fx.thumb){
    g.deadStr.push(e)
    if(e.fx.up)g.isUp=true
    if(e.fx.ghostBrush!=null)g.ghost=Math.min(g.ghost,e.fx.ghostBrush)
   }else if(e.sweep&&!e.mute&&!e.fx.am&&!e.fx.tambora&&!e.fx.wood228Harm){
    g.normSweep++
    g.normStr.push(e)
    if(e.fx.up)g.isUp=true
   }
   if(e.fx.fan)g.fan++
   if(e.fx.tapH){
    g.tapH++
    if(e.fx.wood228Harm==='tapH'||e.fx.wood228Harm==='tapAH')g.tapHHarms.push(e)
   }else if(e.fx.tapHComp&&e.fx.pitch==null&&!e.mute){
    g.tapHCompStr.push(e)
   }else if(e.fx.handTap&&e.fx.pitch==null&&!e.mute){
    g.handTapStr.push(e)
   }
  }else if(e.fx.texture&&!e.fx.hit){
   g.tex.push(e)
  }else if(e.fx.wire){
   g.wire.push(e)
  }else if(e.fx.fingerPad){
   g.pad.push(e)
  }else if(e.fx.hand){
   g.hand.push(e)
  }else if(e.fx.slap){
   g.slapEv.push(e)
  }
 }

 const lastDead=[],lastRht=[],extra=[]
 for(const [beatKey,g] of byBeat.entries()){
  const deadCount=g.deadStr.length
  const hasDeadSweep=g.deadStr.some(e=>e.sweep)
  const hasAtBoard=g.deadStr.some(e=>e.fx.atBoard)
  const hasFullStopDead=deadCount>0&&!hasAtBoard&&g.deadStr.some(e=>e.fx.fullStop)
  const hasFan=g.fan>0
  const hasTapH=g.tapH>0
  const isTapAH=g.tapHHarms.length>0&&g.tapHHarms.every(e=>e.fx.wood228Harm==='tapAH')
  const isRightTap=g.handTapStr.length>0
  const isUp=g.isUp

  // 0. Restore natural perceived loudness on multi-string pitched strums (`sweep`):
  //    Legacy `performance.js` + `expression()` + zero `roleDb` stack -6 to -9 dB of attenuation
  //    on 4-6 string strums (designed for a heavy bus compressor). Without it, 5-string strums
  //    (e.g. full 5-string chord sweeps) sat -4 to -6 dB weaker than adjacent fingerpicked notes.
  if(g.normStr.length>=2&&!hasFan){
   const n=g.normStr.length
   for(const e of g.normStr){
    const lift=n>=4?(e.s<3?2.15:1.78):n===3?(e.s<3?1.52:1.38):1.16
    if(e.fx.voiced&&e.fx.target!=null)e.fx.target*=lift
    else e.gain*=lift
   }
  }

  // 0b. Real tapped-harmonic physics (`tapH` / `tapAH`): couple actual open/fretted steel-string
  //     body (`wood228TapBody`) + vertical slap rebound on co-occurring bass strings + contextual wire/pad.
  if(g.tapHHarms.length){
   const tapCount=g.tapHHarms.length
   for(const e of g.tapHHarms){
    const origS=e.s,isOct=e.fx.wood228Harm==='tapAH'
    const isOpen=!isOct||e.f===0
    const baseMidi=e.midiOpen+(isOct?e.f:0)
    const take=wood228PickCleanString(origS,baseMidi,isOpen,beatKey*13+origS*7,!isOct,null,null,null,res)
    if(!take)continue
    const rec=bank[take.id]
    const rawDur=Math.max(.08,e.end-e.at)
    const dur=Math.min(rawDur,isOct?.26:(origS>=4?.40:.32))
    const vel=clamp(e.velocity||84,28,127)
    const rawStrike=clamp(Number(e.fx.strike??((p.tapForce??76)/76)),0,2)
    if(rawStrike<=0)continue
    const strikeScale=Math.pow(rawStrike,.85)
    const bodyTarget=(isOct
     ?(.022*Math.pow(vel/84,1.12)/Math.sqrt(Math.max(1,tapCount))*(origS===2?1.04:origS===1?.95:.86))
     :(.039*Math.pow(vel/88,1.15)/Math.sqrt(Math.max(1,tapCount))*(origS>=4?1.10:origS===3?.98:.90)))*strikeScale
    extra.push({
     id:take.id,
     beat:e.beat,
     at:e.at,
     end:e.at+dur,
     s:6,
     f:isOct?e.f:0,
     capo:e.capo,
     midiOpen:e.midiOpen,
     velocity:vel,
     delay:0,
     detune:100*(baseMidi-take.base)-rec[3]+(Math.sin(beatKey*.017+origS)*2.2),
     gain:bodyTarget/Math.max(.015,rec[2]),
     fx:{
      wood228TapBody:true,
      origS,
      tapBodyKind:e.fx.wood228Harm,
      wood228Pan:(2.5-origS)*.135
     }
    })
   }
   // Co-occurring left-hand fretted companion strings under legacy column `c.tapH` (never independent `fx.rightTap`)
   for(const e of g.tapHCompStr){
    const baseMidi=e.midiOpen+e.f
    const take=wood228PickCleanString(e.s,baseMidi,e.f===0,beatKey*17+e.s*5,!isTapAH,null,null,null,res)
    if(take&&bank[take.id]){
     const old=bank[e.id],rec=bank[take.id]
     e.id=take.id;e.delay=0
     e.detune=100*(baseMidi-take.base)-rec[3]
     if(old)e.gain*=old[2]/Math.max(.015,rec[2])
     wood228Cleaned.add(e)
    }
    if(!isTapAH){
     // On chordal power `tapH`, give the slapped bass strings true vertical-slap rebound!
     e.fx.wood228RightTap='tapH'
     e.gain*=1.26
    }else{
     e.fx.wood228=true
    }
   }
   // Shared vertical-slap fretboard & wire impact across BOTH `tapH` and `tapAH`:
   // Tapped artificial harmonics (`tapAH`) are still physically slapped onto the wooden fretboard
   // and nickel fret wire—keep full tactile fretboard wood knock + crisp wire-on-fret rebound!
   for(const w of g.wire){
    if(w.id==='slap0'||w.id==='slap4')w.id=BRIGHT_SLAPS[Math.abs(beatKey)%BRIGHT_SLAPS.length]
    if(isTapAH){
     w.gain*=1.14
     w.fx.wood228WireLp=8200
    }else{
     w.gain*=1.22
     w.fx.wood228Offset=.003
    }
   }
   for(const pd of g.pad){
    pd.gain*=isTapAH?1.45:.96
   }
   for(const h of g.hand){
    if(!h.fx.rhtContact)h.gain*=isTapAH?1.35:.78
   }
   // When a `tapAH` beat starts on a non-harmonic bass string (`a.fx.strike === 0` in roll.js),
   // restore the missing subtle finger-on-fretboard & string-contact slap layer so `tapAH` shares
   // the tactile fretboard-slap presence of `tapH` without harsh plastic wash.
   if(isTapAH&&g.tex.filter(tx=>!tx.fx.rhtContact).length===0&&g.tapHHarms.length){
    const ref=g.tapHHarms[0]
    const refStrike=clamp(Number(ref.fx.strike??((p.tapForce??76)/76)),0,2)
    if(refStrike>0){
     const velScale=Math.pow(clamp(ref.velocity||76,32,127)/84,1.12)*refStrike
     const bId='brush'+((Math.abs(beatKey*5)+2)%8),cal=res?res.getContactCal(bId):WOOD228_CONTACT_CAL[bId]
     if(bank[bId]&&cal){
      extra.push({
       id:bId,beat:ref.beat,at:ref.at,end:ref.at+.048,s:6,delay:0,detune:85+Math.sin(beatKey*.19)*40,
       gain:.15*cal[1]*velScale,
       fx:{texture:true,low:1500,high:7800,wood228Snap:.016,wood228Offset:cal[0]}
      })
     }
     const wId='wood'+(1+(Math.abs(beatKey)%5))
     if(bank[wId]){
      extra.push({
       id:wId,beat:ref.beat,at:ref.at,end:ref.at+.115,s:6,delay:0,detune:120+Math.sin(beatKey*.11)*35,
       gain:.24*velScale,
       fx:{texture:true,low:110,high:2400}
      })
     }
    }
   }
  }

  // 0c. Single-finger / flat-hand vertical slap-struck real notes (`c.rightTap` / `R.H.T.`):
  //     Calibrated to plain-pluck / L.H.-tap loudness parity across p/mf/f velocities and strings 1-6,
  //     while keeping crisp vertical fret-collision rebound, subtle wire-on-fret snap, and clean sustain.
  if(isRightTap){
   const nTap=g.handTapStr.length
   const at0=g.handTapStr[0].at,beat0=g.handTapStr[0].beat
   const strScale=[.040,.042,.044,.053,.067,.057]
   let avgVel=0
   for(const e of g.handTapStr){
    if(e.chokeSuppressed){e.gain=0;continue}
    const vel=clamp(e.velocity||86,32,127)
    avgVel+=vel
    const baseMidi=e.midiOpen+e.f
    const isOpen=e.f===0
    if(!e.path){
     const take=wood228PickCleanString(e.s,baseMidi,isOpen,beatKey*19+e.s*11,vel>=88,vel,lastRht[e.s],null,res)
     if(take&&bank[take.id]){
      const rec=bank[take.id]
      lastRht[e.s]=take.id
      e.id=take.id;e.delay=0
      e.detune=100*(baseMidi-take.base)-rec[3]
      const singleTrim=nTap===1&&e.s<3?.90:1
      const target=(strScale[e.s]??.044)*Math.pow(vel/80,1.36)*singleTrim
      e.gain=target/steelNominalRms(rec[2])
      wood228Cleaned.add(e)
     }
    }
    e.fx.wood228RightTap=true
    // Whisper-subtle accidental 12th/19th fret harmonic shimmer naturally excited by vertical fretboard slap!
    if(isOpen&&bank.rh_0_2_2){
     const rhId='rh_'+e.s+'_2_'+(vel>86?3:2),rhRec=bank[rhId]
     if(rhRec&&(!res||res.isSelectable(bank,rhId))){
      const srcMidi=std[e.s]+12,hPitch=e.midiOpen+12
      extra.push({
       id:rhId,beat:e.beat,at:e.at+.006,end:Math.min(e.end,e.at+.18),s:6,f:12,capo:e.capo,midiOpen:e.midiOpen,
       velocity:e.velocity,delay:0,detune:100*(hPitch-srcMidi)-rhRec[3],
       gain:(.0075*Math.pow(vel/80,1.25)/Math.sqrt(Math.max(1,nTap)))/Math.max(.03,rhRec[2]),
       fx:{wood228Harm:'tapH',wood228Pan:(2.5-e.s)*.135}
      })
     }
    }
   }
   avgVel/=nTap
   const vScale=Math.pow(avgVel/80,1.36)
   // Balanced tactile fretboard strike (`hand`/`wood`) + crisp wire-on-fret crack without drowning string body!
   for(const h of g.hand){
    if(h.fx.rhtContact||!hasTapH)h.gain*=.34
   }
   for(const tx of g.tex){
    if(hasTapH&&!tx.fx.rhtContact)continue
    if(/^wood/.test(tx.id)){
     tx.gain*=.22*(.85+.15*Math.sqrt(nTap))
     tx.fx.low=160;tx.fx.high=2800
     tx.end=Math.min(tx.end,tx.at+.065)
    }else if(/^brush/.test(tx.id)){
     tx.gain*=.35;tx.fx.low=1200;tx.fx.high=8600;tx.fx.wood228Snap=.014;tx.end=Math.min(tx.end,tx.at+.045)
    }
   }
   // Crisp metallic steel-string-hitting-fret-wire snap (natural percussive envelope — no wood228Snap!)
   const slapId=BRIGHT_SLAPS[Math.abs(beatKey*7+nTap)%BRIGHT_SLAPS.length]
   if(bank[slapId]){
    extra.push({
     id:slapId,beat:beat0,at:at0,end:at0+.056,s:6,delay:0,detune:120+Math.sin(beatKey*.13)*45,
     gain:.25*vScale*(.85+.15*Math.sqrt(nTap/3)),
     fx:{texture:true,low:880,high:11800}
    })
   }
  }

  // 1. Real onset-aligned damped steel strings (`mu_{s}_{base}_{l}`) for `xx` dead-note strokes,
  //    preserving full punchy `atBoard` (`boardSlap`) and crisp `slapDead` fret-snap!
  for(const e of g.deadStr){
   if(e.chokeSuppressed){e.gain=0;continue}
   const s=e.s,base=clamp(e.f+(e.f?e.capo:0),0,15)
   let l=1+((Math.floor(e.beat*19)+s*3+base)%3)
   const prefix='mu_'+s+'_'+base+'_'
   if(lastDead[s]===prefix+l)l=l%3+1
   let id=prefix+l
   if(res&&!res.isSelectable(bank,id)){
    const alt=[1,2,3].find(al=>res.isSelectable(bank,prefix+al))
    id=alt?(prefix+alt):''
   }
   const rec=id?bank[id]:null
   if(rec){
    lastDead[s]=id
    e.id=id;e.delay=0
    e.detune=clamp((e.midiOpen+e.f-std[s]-base)*100-rec[3],-500,500)
    e.fx.wood228Dead=true
    if(e.fx.atBoard){
     // `boardSlap`: crisp metallic wire-on-fret slap supporting `jointStrike` without muddying it.
     e.fx.wood228SlapDead=true
     const target=.036*Math.pow(clamp(e.velocity,24,127)/82,1.12)/Math.sqrt(Math.max(1,deadCount))
     e.gain=target/Math.max(.015,rec[2])
     e.end=Math.max(e.at+.024,Math.min(e.end,e.at+.038))
    }else if(hasFullStopDead){
     // `c.slap` percussive slap-mute: crisp steel-strings-smashing-fretboard bite!
     e.fx.wood228SlapDead=true
     const target=.052*Math.pow(clamp(e.velocity,24,127)/84,1.15)*(s>=4?1.08:.94)/Math.sqrt(Math.max(1,deadCount))
     e.gain=target/Math.max(.015,rec[2])
     e.end=Math.max(e.at+.026,Math.min(e.end,e.at+.044))
    }else if(e.fx.am){
     // `AM + ×` dead-note nail attack: crisp damped-wire nail flick, zero open-string pitch bleed!
     e.fx.wood228AmDead=true
     const modScale=e.fx.nearBridge?1.14:e.fx.glance?.82:1
     const target=.058*Math.pow(clamp(e.velocity,24,127)/84,1.15)*modScale*(s>=4?1.08:.96)/Math.sqrt(Math.max(1,deadCount))
     e.gain=target/Math.max(.015,rec[2])
     e.end=Math.max(e.at+.026,Math.min(e.end,e.at+(e.sweep?.044:.036)))
    }else if(e.nailReturn){
     // Preserve quietReturn's gate and use the recovery as an energy ratio.
     const target=.054*Math.pow(e.velocity/84,1.15)*Math.sqrt((e.fx.ghostBrush??1)/deadCount)
     e.gain=target/Math.max(.015,rec[2])
    }else{
     const ghost=e.fx.ghostBrush!=null?clamp(e.fx.ghostBrush,.35,1):1
     const dirScale=e.fx.up?.90:1.12
     const target=.054*Math.pow(clamp(e.velocity,24,127)/84,1.15)*ghost*dirScale*(s>=4?1.15:s===3?.95:.78)/Math.sqrt(Math.max(1,deadCount))
     e.gain=target/Math.max(.015,rec[2])
     const maxDur=(s>=4?.048:.038)*(e.fx.up?.80:1)*(.82+.18*ghost)
     e.end=Math.max(e.at+.022,Math.min(e.end,e.at+maxDur))
    }
    if(e.chokedAt!=null)e.end=Math.min(e.end,e.chokedAt)
   }
  }

  // 1b. Balance `slapDead` (`c.slap`) & `boardSlap` (`atBoard`) percussion layers:
  //     NEVER apply `wood228Snap` to `slap*`/`tap*`/`wood*`/`body*` (their peaks sit at 6-28 ms and
  //     already carry natural percussive decay; wood228Snap crushed them by -7 to -12 dB before peak!).
  if(hasFullStopDead){
   for(const h of g.hand)h.gain*=.72
   for(const sl of g.slapEv){
    if(sl.id==='slap0'||sl.id==='slap4')sl.id=BRIGHT_SLAPS[Math.abs(beatKey)%BRIGHT_SLAPS.length]
    sl.gain*=3.2
    sl.fx.wood228SlapCrack=true
    sl.end=Math.min(sl.end,sl.at+.085)
   }
   let woodSeen=0,slapBrushSeen=0
   for(const tx of g.tex){
    if(/^wood/.test(tx.id)){
     tx.gain*=woodSeen===0?.65:.25
     tx.fx.low=140;tx.fx.high=4800
     woodSeen++
    }else if(res?res.getContactCal(tx.id):WOOD228_CONTACT_CAL[tx.id]){
     const cal=res?res.getContactCal(tx.id):WOOD228_CONTACT_CAL[tx.id]
     tx.fx.wood228Offset=cal[0];tx.gain*=cal[1]*(slapBrushSeen===0?.62:.18)
     tx.fx.low=950;tx.fx.high=9800;tx.fx.wood228Snap=.016
     tx.end=Math.min(tx.end,tx.at+.048)
     slapBrushSeen++
    }
   }
  }else if(hasAtBoard){
   // Preserve 100% of `jointStrike`'s punchy fingerboard+soundboard slap loudness (~-16 dB percussive peak)
   // while upgrading dull `slap0/4` to bright metallic `slap5/1/2/6`.
   for(const tx of g.tex){
    if(/^slap/.test(tx.id)){
     if(tx.id==='slap0'||tx.id==='slap4')tx.id=BRIGHT_SLAPS[Math.abs(beatKey)%BRIGHT_SLAPS.length]
     tx.gain*=1.32
    }else if(/^tap/.test(tx.id)){
     tx.gain*=1.05
    }else if(/^wood/.test(tx.id)){
     tx.gain*=.95
    }
   }
  }

  // 2. Refine `fx.texture` friction layers while 100% preserving real strumming feel,
  //    rasgueado fan sweep (`hasFan`), and tapped-harmonic fret-slap clack (`hasTapH`):
  //    - Only tame brittle > 6.4-7.8 kHz plastic hiss & redundant stacked duplicates.
  //    - Never strip duration or presence so strums keep lively sweeping motion!
  if(!hasFullStopDead&&!hasAtBoard&&!isRightTap){
   let brushSeen=0
   for(const e of g.tex){
    const cal=res?res.getContactCal(e.id):WOOD228_CONTACT_CAL[e.id]
    const isSlap=/^slap/.test(e.id)
    const isWoodTap=/^(tap|wood)/.test(e.id)
    if(cal){
     if(hasFan){
      // Keep authentic 3-pass rasgueado sweep feel intact; just gently tame > 6.4 kHz hiss.
      e.gain*=.92
      e.fx.high=Math.min(e.fx.high,6400)
     }else if(hasTapH){
      // Preserve 100% percussive finger-and-string-slapping-fret impact on tapH!
      e.gain*=.98
      e.fx.high=Math.min(e.fx.high,9200)
     }else if(hasDeadSweep){
      e.fx.wood228Offset=cal[0]
      e.gain*=cal[1]
      if(brushSeen>=1){
       e.gain*=.22
      }else{
       // Full-bodied, punchy acoustic muted-strum groove ("CHUK-ka") with crisp steel rake
       // and natural 42-56 ms decay (removes 90 ms 12 kHz plastic wash without killing rhythm!).
       e.gain*=isUp?.92:1.12
       e.fx.low=isUp?420:260
       e.fx.high=isUp?7400:7800
       e.fx.wood228Snap=.016
       e.end=Math.min(e.end,e.at+(isUp?.044:.056))
      }
     }else{
      // Normal pitched strums: KEEP lively sweeping motion across strings (`0.72x`, full sweep duration!),
      // only trim redundant 3rd/4th stacked duplicates and soften brittle > 6.4 kHz plastic edge.
      if(brushSeen>=2){
       e.gain*=.18
      }else if(brushSeen===1){
       e.gain*=.38
       e.fx.high=Math.min(e.fx.high,6000)
      }else{
       e.gain*=.72
       e.fx.low=Math.min(e.fx.low,520)
       e.fx.high=Math.min(e.fx.high,6400)
      }
     }
     brushSeen++
    }else if(isSlap&&hasDeadSweep){
     // Crisp percussive wire-on-fret clack for xx muted strums (tame > 7.4 kHz spike only)
     e.gain*=isUp?.85:1.02
     e.fx.low=680
     e.fx.high=isUp?7200:7600
     e.fx.wood228Snap=.015
     e.end=Math.min(e.end,e.at+(isUp?.040:.048))
    }else if(isWoodTap&&hasDeadSweep){
     e.gain*=.94
     e.fx.low=Math.min(e.fx.low,220)
     e.fx.high=Math.min(e.fx.high,4400)
    }
   }
  }
 }

 // 3. Replace 104 ms synthetic `node:*` (`fx.caught`), de-ring `fx.blocked`, and guarantee
 //    ZERO pitched non-dead string events remain on quarantined `s_k_l` takes (safety net for
 //    edge cases like handTap+slide, handTap+mute, or palmTake fallback).
 const baseCapos=typeof baseCaposOf==='function'?baseCaposOf(p):Array(6).fill(p.capo||0)
 const lastClean=[]
 for(const e of events){
  if(e.s<6&&!e.fx.model){
   const prev=lastClean[e.s]
   if(!e.fx.dead&&e.fx.pitch==null&&!e.fx.wood228ChimeZone){
    wood228CleanEvent(e,prev?.id,{setWood228:false,resolver:res})
    if(e.fx.rake&&e.fx.nailSweep&&!e.path&&bank[e.id])e.wood228Nail=true
    if(e.fx.leftVoice&&prev&&(res?res.isQuarantined(e.fx.leftVoice.old):WOOD228_QUARANTINED.has(e.fx.leftVoice.old))&&!(res?res.isQuarantined(prev.id):WOOD228_QUARANTINED.has(prev.id))){
     e.fx.leftVoice.old=prev.id
     e.fx.leftVoice.rate=2**(prev.detune/1200)
    }
   }
   lastClean[e.s]=e
  }
  if(e.fx.caught&&typeof e.id==='string'&&e.id.startsWith('node:')&&bank.rh_0_3_2){
   const parts=e.id.split(':').map(Number)
   const s=clamp(parts[1]||0,0,5),l=clamp(parts[3]||2,1,3)
   let rid='rh_'+s+'_3_'+l
   if(res&&!res.isSelectable(bank,rid)){
    const alt=[1,2,3].find(al=>res.isSelectable(bank,'rh_'+s+'_3_'+al))
    rid=alt?('rh_'+s+'_3_'+alt):''
   }
   const rec=rid?bank[rid]:null
   if(rec){
    e.id=rid;e.delay=0
    e.detune=(p.tuning[s]+baseCapos[s]-std[s])*100-rec[3]
    e.gain=(.013/Math.max(.03,rec[2]))*clamp(e.gain/.35,.4,1.3)
    e.end=Math.min(e.end,e.at+.048)
   }
  }else if(e.fx.blocked){
   e.gain*=.68
   const cal=res?res.getContactCal(e.id):WOOD228_CONTACT_CAL[e.id]
   if(cal){e.fx.wood228Offset=cal[0];e.gain*=cal[1]}
   e.end=Math.min(e.end,e.at+.062)
  }
 }
 if(extra.length)events.push(...extra)
 for(let i=events.length-1;i>=0;i--){
  const e=events[i]
  if(e.chokeSuppressed){e.gain=0;if(e.fx){delete e.fx.palmTarget;delete e.fx.palmSample;delete e.fx.voiced}}
  else if(e.chokedAt!=null)e.end=Math.min(e.end,e.chokedAt)
  if(res&&e.fx&&!e.fx.model){
   if(e.fx.leftVoice&&(res.isQuarantined(e.fx.leftVoice.old)||(bank[e.fx.leftVoice.old]&&!res.isSelectable(bank,e.fx.leftVoice.old)))){
    delete e.fx.leftVoice
   }
   if(e.fx.repluck&&(res.isQuarantined(e.fx.repluck.id)||(bank[e.fx.repluck.id]&&!res.isSelectable(bank,e.fx.repluck.id)))){
    delete e.fx.repluck
   }
  }
  const blockedByQuarantine=Boolean(
   e._quarantineSuppressed||
   (res&&!e.fx?.model&&typeof e.id==='string'&&(res.isQuarantined(e.id)||(bank[e.id]&&!res.isSelectable(bank,e.id))))
  )
  if(blockedByQuarantine){
   if(!e._quarantineSuppressed&&e.s<6&&!e.fx?.dead&&e.fx?.pitch==null&&typeof e.id==='string'){
    wood228Cleaned.delete(e)
    if(e.fx)delete e.fx.voiced
    if(wood228CleanEvent(e,null,{forceReselect:true,resolver:res})&&!e._quarantineSuppressed&&res.isSelectable(bank,e.id)){
     continue
    }
   }
   events.splice(i,1)
  }
 }
 return events
}

export {
 RETIRED_PLAYBACK_ENGINES, normalizePlaybackEngine, isWood228,
 wood228IrCache, WOOD228_IR_CACHE_MAX_PER_CTX, WOOD228_IR_MIN_RATE, WOOD228_IR_MAX_RATE,
 WOOD228_IR_MAX_SEC, WOOD228_TRUSTED_IR_ASSETS,
 wood228RoomBuffer, wood228WetGain, wood228ToneDb, resolveProjectBusAcoustics, wood228Bus,
 wood228NeutralEdge, wood228PluckPosToPoint, wood228VoiceChain, wood228PickHarmonic,
 wood228HarmonicChain, wood228DeadVoice, wood228SnapPizzVoice, wood228PonticelloChain,
 wood228TastoChain, wood228RightTapVoice, wood228TamboraVoice, wood228PickCleanString,
 wood228Cleaned, wood228CleanEvent, wood228TapStringVoice, wood228PolishStrokes,
};
