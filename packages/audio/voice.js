import { clamp } from '../shared/utils.js';
import { audioSession } from './session.js';
import { measuredAttack } from './attack.js';
import { getBank } from '../instrument/bank-provider.js';
import { DEFAULT_SAMPLE_RESOLVER } from '../instrument/sample-resolver.js';
import { WOOD228_HARM_CAL } from '../instrument/instrument-profile.js';
import { steelNominalRms } from '../core/performance.js';
import { modelVoice } from '../engine/coupling.js';
import { travel } from '../engine/slide.js';
import { fingerVibrato, topResponse } from '../engine/treble.js';
import { effectivePluckLead, pluckGain, sourceStart, takeEnergy } from '../engine/pluck.js';
import {
 wood228VoiceChain, wood228PonticelloChain, wood228TastoChain,
 wood228TapStringVoice, wood228RightTapVoice, wood228SnapPizzVoice,
 wood228TamboraVoice, wood228DeadVoice, wood228HarmonicChain,
} from '../engine/wood228.js';
import { pluckColour, releaseMemory } from '../engine/string-memory.js';
import { thumbResponse, radiateNode, nodeEnvelope } from '../engine/radiation.js';
import { softPalm } from '../engine/acoustic.js';
import { palmPluck } from '../engine/muting.js';
import { attachFretContact } from '../gestures/contact.js';

function voiceImpl(ctx,b,e,buf,zero){
 const bank=getBank()
 const diagLayer=b?.diagLayer||null
 if(diagLayer&&diagLayer!=='full_mix'&&diagLayer!=='room_ir'){
  const ef=e.fx||{}
  const isCoupling=!!(ef.model||ef.physicalString)
  const isHit=!isCoupling&&!!(ef.body||ef.hit||ef.slap||ef.hand)
  const isPitchedAux=!isCoupling&&!isHit&&!!(ef.wood228Harm||ef.wood228TapBody||ef.node||ef.pitch!=null)
  const isString=!isCoupling&&!isHit&&(e.s<6||isPitchedAux)
  const isContact=!isCoupling&&!isHit&&!isString&&e.s>=6
  if(diagLayer==='raw_sample'&&!isString)return ()=>{}
  if(diagLayer==='processed_string'&&!isString)return ()=>{}
  if(diagLayer==='body_coupling'&&!isCoupling)return ()=>{}
  if(diagLayer==='contact_friction'&&!isContact)return ()=>{}
  if(diagLayer==='body_hits'&&!isHit)return ()=>{}
 }
 if(e.fx.physicalString){
  const source=ctx.createBufferSource(),env=ctx.createGain()
  let pan=null
  source.buffer=buf;source.connect(env)
  if(e.fx.trackPan){
   pan=ctx.createStereoPanner();pan.pan.value=clamp(e.fx.trackPan,-1,1)
   env.connect(pan);pan.connect(b.input)
  }else env.connect(b.input)
  if(b.tapTrack&&e.trackIndex!=null)b.tapTrack(e.trackIndex,env)
  const start=zero+e.at,late=Math.max(0,ctx.currentTime-start)
  const isLive=typeof OfflineAudioContext==='undefined'||!(ctx instanceof OfflineAudioContext)
  const cleanup=()=>{
   if(!isLive)return
   try{source.disconnect()}catch{}
   try{env.disconnect()}catch{}
   if(pan)try{pan.disconnect()}catch{}
  }
  if(late>=buf.duration){
   cleanup()
   const noop=()=>{}
   if(isLive)noop.cleanup=cleanup
   return noop
  }
  source.start(start+late,late)
  const stopFn=()=>{try{env.gain.setTargetAtTime(0,ctx.currentTime,.005);source.stop(ctx.currentTime+.03)}catch{}}
  stopFn.endAt=start+buf.duration
  if(isLive)stopFn.cleanup=cleanup
  return stopFn
 }
 if(e.fx.model)return modelVoice(ctx,b,e,buf,zero)
 if(e.chokeSuppressed||(e.nailReturn&&e.gain===0))return ()=>{}
 let moving=false
 let start=zero+e.at,dur=Math.max(.002,e.end-e.at),v=ctx.createBufferSource(),env=ctx.createGain(),pan=ctx.createStereoPanner(),fx=e.fx
 const baseDetune=e.path?0:e.detune
 const plateCarry=(diagLayer!=='raw_sample'&&fx.body&&fx.plateCarry>.02)?clamp(Number(fx.plateCarry)||0,0,.85):0
 const plateSign=fx.plateSign||1
 const plateDetune=(!e.path&&plateCarry>0)?(plateSign*(12+12*plateCarry)*Math.min(1,plateCarry/.25)):0
 v.buffer=buf;v.detune.setValueAtTime(baseDetune+plateDetune,start)
 if(e.path)moving=true
 const activeTailBends=Array.isArray(e.tailBends)?e.tailBends.filter(tb=>tb?.points?.length):[]
 const hasHarmSlides=!!(!e.path&&Array.isArray(e.harmSlides)&&e.harmSlides.length)
 const hasPegDetune=!!(Array.isArray(e.pegDetune)&&e.pegDetune.length)
 const hasBend=!!(fx.bend?.length||activeTailBends.length)
 if(fx.bend?.length){
  const rawEnd=(Number.isFinite(e.notatedEnd)&&e.notatedEnd>e.at)?Math.min(e.end,e.notatedEnd):e.end
  let bendDur=Math.max(0,e.bendDur??Math.max(.002,rawEnd-e.at))
  if(activeTailBends.length)bendDur=Math.min(bendDur,Math.max(0,Number(activeTailBends[0].start)||0))
  const firstX=clamp(Number(fx.bend[0][0])||0,0,1),firstC=Number(fx.bend[0][1])||0
  if(firstX===0&&firstC!==0)v.detune.setValueAtTime(baseDetune+firstC,start)
  for(let i=0;i<fx.bend.length;i++){
   const x=clamp(Number(fx.bend[i][0])||0,0,1),c=Number(fx.bend[i][1])||0
   if(i===0&&x===0)continue
   v.detune.linearRampToValueAtTime(baseDetune+c,start+bendDur*x)
  }
 }
 if(activeTailBends.length){
  for(let k=0;k<activeTailBends.length;k++){
   const tb=activeTailBends[k]
   const tbOffset=Math.max(0,Number(tb.start)||0),tbStart=start+tbOffset
   let tbDur=Math.max(0,Number(tb.dur)||0)
   if(k+1<activeTailBends.length){
    const nextOffset=Math.max(0,Number(activeTailBends[k+1].start)||0)
    tbDur=Math.min(tbDur,Math.max(0,nextOffset-tbOffset))
   }
   const firstX=clamp(Number(tb.points[0][0])||0,0,1),firstC=Number(tb.points[0][1])||0
   v.detune.setValueAtTime(baseDetune+(firstX>0?0:firstC),tbStart)
   for(let i=0;i<tb.points.length;i++){
    const x=clamp(Number(tb.points[i][0])||0,0,1),c=Number(tb.points[i][1])||0
    if(i===0&&x===0)continue
    v.detune.linearRampToValueAtTime(baseDetune+c,tbStart+tbDur*x)
   }
  }
 }
 let harmSlideNode=null
 if(hasHarmSlides&&typeof ctx?.createConstantSource==='function'){
  harmSlideNode=ctx.createConstantSource()
  harmSlideNode.offset.setValueAtTime(0,start)
  for(const seg of e.harmSlides){
   const bOff=Math.max(0,Number(seg.begin)||0),eOff=Math.max(bOff+.002,Number(seg.at)||bOff+.01)
   const fromC=(Number(seg.fromSemis)||0)*100,stepS=Number(seg.step)||0
   harmSlideNode.offset.setValueAtTime(fromC,start+bOff)
   const steps=16
   for(let j=1;j<=steps;j++){
    const u=j/steps
    const trv=typeof travel==='function'?travel(u,seg.style||'auto'):u
    const semis=-12*Math.log2(1+(2**(-stepS/12)-1)*trv)
    harmSlideNode.offset.linearRampToValueAtTime(fromC+semis*100,start+bOff+(eOff-bOff)*u)
   }
  }
  harmSlideNode.connect(v.detune)
  harmSlideNode.start(start)
 }
 let pegNode=null
 if(hasPegDetune&&typeof ctx?.createConstantSource==='function'){
  pegNode=ctx.createConstantSource()
  const p0=e.pegDetune[0]
  const p0Off=Math.max(0,Number(p0[0])||0),p0C=Number(p0[1])||0
  pegNode.offset.setValueAtTime(p0Off>0?0:p0C,start)
  if(p0Off>0)pegNode.offset.setValueAtTime(p0C,start+p0Off)
  for(let i=1;i<e.pegDetune.length;i++){
   const off=Math.max(0,Number(e.pegDetune[i][0])||0),c=Number(e.pegDetune[i][1])||0
   pegNode.offset.linearRampToValueAtTime(c,start+off)
  }
  pegNode.connect(v.detune)
  pegNode.start(start)
 }
 let vibNode=null
 if(fx.vib||fx.wideVib||fx.neckVib||e.tailVib||e.tailWideVib||e.neckTail)vibNode=fingerVibrato(e,v,env,start,dur,ctx,hasBend||hasHarmSlides||hasPegDetune)
 let sustainDb=0,sustainAt=0
 if(fx.voiced){
  const rate=2**(e.detune/1200)
  const lead=effectivePluckLead(e,b.isWood228)
  e.gain=pluckGain(e,buf,sourceStart(buf,lead,rate),rate)
  if(b.isWood228&&fx.wood228&&e.s===5&&/^b[of]_/.test(e.id))e.gain*=1.18
 }
 if(b.isWood228&&fx.wood228&&fx.link&&!fx.voiced){
  e.gain*=fx.link==='hammer'?.90:.86
 }
 if(fx.palmSample){
  const rate=2**(e.detune/1200)
  const power=takeEnergy(buf,0,rate,clamp(dur,.054,.167))
  e.gain=fx.palmTarget/power
 }
 const useWood=!!(b.isWood228&&fx.wood228)
 // Align nail sweeps to the recorded release. The bank-wide RMS misses
 // large differences between the short attacks of adjacent velocity layers.
 let nailOffset
 if(e.wood228Nail&&dur<.25){
  const rate=2**(e.detune/1200)
  // Blend back to the original timing and sustained level over 150–250 ms.
  const weight=Math.min(1,(.25-dur)/.10)
  nailOffset=weight*sourceStart(buf,.003,rate)+(1-weight)*(e.delay+.001)
  const nominal=steelNominalRms(bank[e.id][2])
  const power=takeEnergy(buf,nailOffset,rate,clamp(dur,.05,.12))
  e={...e,gain:e.gain*clamp(nominal/power,.55,1.4)**weight}
 }
 const rawDiag=diagLayer==='raw_sample'
 let dry=rawDiag?env:(useWood?wood228VoiceChain(ctx,e,env,start):(fx.voiced?pluckColour(ctx,e,env,start):env))
 if(!rawDiag&&!useWood&&fx.thumbFilter)dry=thumbResponse(ctx,e,dry,start)
 if(!rawDiag&&!useWood&&fx.topString)dry=topResponse(ctx,e,dry,start,dur)
 if(!rawDiag&&fx.wood228Ponticello&&typeof wood228PonticelloChain==='function')dry=wood228PonticelloChain(ctx,e,dry)
 if(!rawDiag&&fx.wood228Tasto&&fx.pluckPos==null&&typeof wood228TastoChain==='function')dry=wood228TastoChain(ctx,e,dry)
 if(fx.pulseBass&&!fx.voiced&&e.s>=3&&!e.path){
  // Model radiation in absolute Hz separately from the winding. Transposing
  // a whole recording otherwise moves the strong air/top modes with the note.
  const hz=440*2**((e.midiOpen+e.f-69)/12)
  const low=ctx.createBiquadFilter(),second=ctx.createBiquadFilter(),top=ctx.createBiquadFilter()
  low.type='peaking';low.frequency.value=hz;low.Q.value=1.94
  low.gain.value=hz<90?6.8:hz<123?2.1:.4
  const lowOpen=hz<90&&/^5_0_/.test(e.id)
  second.type='peaking';second.frequency.value=2*hz;second.Q.value=2.8
  second.gain.value=lowOpen?(e.id.endsWith('_1')?-3.7:-6.7):hz<120?-2.2:0
  top.type='highshelf';top.frequency.value=520
  const dark=e.id.endsWith('_3')?-7:e.id.endsWith('_2')?-2.3:.5
  top.gain.setValueAtTime(dark*.33,start);top.gain.setTargetAtTime(dark,start+.006,.021)
  low.connect(second);second.connect(top);top.connect(env);dry=low
 }
 if(fx.palmSpace&&e.s>=3&&!e.path){
  let weight=ctx.createGain()
  weight.gain.setValueAtTime(.64,start)
  weight.gain.setTargetAtTime(1,start+.014,.034)
  weight.connect(dry);dry=weight
 }
 let onset=fx.rake?.0038:fx.glideIn?.011:fx.link==='pull'?.003:fx.legato?.004:fx.tapH?fx.lift:.001
 if(fx.natural||fx.octaveNode)onset=.0025
 if(b.isWood228&&fx.wood228Harm){
  // On tapped harmonics (`tapH`/`tapAH`), preserve real physical `fx.lift` (9-20 ms rebound bloom AFTER
  // the percussive finger+string fret-slap impact!). On single NH/AH, clean low-click takes keep crisp
  // 5.6-6.0 ms gossamer steel-touch onset while clickier L2/L3 takes bloom smoothly over 7.8 ms.
  const isClicky=(fx.wood228HarmClick??-14)>-12
  onset=fx.tapH?(fx.lift||.013):fx.wood228Harm==='roll'?.0022:fx.wood228Harm==='ah'?(isClicky?.0072:.0056):(isClicky?.0078:.0060)
 }
 if(b.isWood228&&fx.wood228Dead)onset=.0012
 if(b.isWood228&&fx.wood228TapBody)onset=fx.tapBodyKind==='tapAH'?.0022:.0014
 if(fx.tambora)onset=.0024
 if(fx.pulseBass&&!moving&&!fx.bend&&!fx.vib&&!fx.neckVib&&!hasPegDetune){
  const attack=Math.min(6,.9+Math.max(0,e.velocity-48)*.095)
  v.detune.setValueAtTime(e.detune+attack,start)
  v.detune.setTargetAtTime(e.detune,start+.005,.035)
 }
 let release=fx.pressure!=null?.025:fx.wood228TapBody?.035:e.mute?.046:fx.body||fx.slap?.07:fx.slide?.056:fx.pitch!=null?.30:.17
 if(fx.glance)onset=.0045
 if(fx.edge!=null){
  onset=.00065+.008*(1-fx.edge)**2+(fx.repeat?.0012:0)
  if(useWood&&!e.mute&&((e.sweep&&e.velocity>=82)||(fx.accent||0)>=6||e.velocity>=90)){
   const maxWoodOnset=(e.sweep&&!fx.up)||(fx.accent||0)>=6?.0014:.0024
   onset=Math.min(onset,maxWoodOnset)
  }
 }
 if(useWood&&fx.vibCarry>.05&&!e.mute&&!fx.dead&&!fx.am&&!fx.handTap){
  const carryOnset=.0008+.0026*clamp(Number(fx.vibCarry)||0,0,.90)
  onset=Math.max(onset,carryOnset)
 }
 if(fx.handTap)onset=(b.isWood228&&fx.wood228RightTap)?.0014:.007
 if(fx.directTake&&!fx.leftVoice)onset=fx.natural?.0013:.0018
 if(fx.palmSample)onset=.016+.016*fx.flex
 if(fx.airTake&&!fx.leftVoice)onset=.003+.004*(1-(fx.edge??.47))
 if(fx.leftVoice)onset=fx.link==="hammer"?.00065:.00125
 if(fx.body||fx.slap||fx.amContact||fx.hand||fx.wire)onset=.0004+(plateCarry>0?.00045*plateCarry:0)
 const hitTone=!rawDiag&&fx.hitTone&&(fx.body||fx.hit||fx.slap)?fx.hitTone:null
 const htTrans=hitTone&&hitTone.transient!=null?(clamp(hitTone.transient,0,100)-50)/50:0
 const htLow=hitTone&&hitTone.low!=null?(clamp(hitTone.low,0,100)-50)/50:0
 const htRes=hitTone&&hitTone.resonance!=null?(clamp(hitTone.resonance,0,100)-50)/50:0
 const htDecay=hitTone&&hitTone.decay!=null?(clamp(hitTone.decay,0,100)-50)/50:0
 if(hitTone){
  if(htTrans<0)onset=.0004+(-htTrans)*.0038
  else if(htTrans>0)onset=Math.max(.0002,.0004*(1-.5*htTrans))
  if(htDecay<0){
   const dScale=Math.pow(.24,-htDecay)
   dur=Math.max(onset+.012,Math.min(dur,dur*dScale))
   release=Math.max(.012,release*Math.pow(.32,-htDecay))
  }else if(htDecay>0){
   const dScale=1+.85*htDecay
   const maxPlay=Math.max(.04,(buf?.duration||.36)-.004)
   release=Math.min(maxPlay*.30,release*(1+.55*htDecay))
   dur=Math.min(Math.max(onset+.02,maxPlay-release),dur*dScale)
  }
 }
 if(fx.wood228SnapPizz)onset=.0008
 if(fx.wood228Ponticello&&!fx.leftVoice)onset=.0010
 if(fx.wood228ChimeZone)onset=.0016
 if(fx.bodyBrush)onset=Math.min(.022,dur*.25)
 if(fx.woundScrape)onset=Math.min(.016,dur*.2)
 let hard=!!e.damp
 if(hard){
  const isSingleWoodHarm=b.isWood228&&(fx.wood228Harm==='nh'||fx.wood228Harm==='ah')
  let taper=Math.min(dur*.4,fx.catchTime??(isSingleWoodHarm?(e.damp==='link'?.032:e.damp==='lift'?.052:.044):(b.isWood228&&fx.wood228Harm?(e.damp==='link'?.014:e.damp==='lift'?.040:.026):(e.damp==='link'?.004:e.damp==='lift'?.021:e.damp==='damp'?.013:.008))))
  dur-=taper;release=taper
 }
 if(fx.releaseMs!=null&&Number.isFinite(fx.releaseMs)){
  release=clamp(fx.releaseMs/1000,.008,.35)
 }
 if(e.tailStop!=null)release=Math.max(b.isWood228?.006:0,Math.min(release,e.tailStop-e.at-dur))
 onset=Math.min(dur*.8,onset)
 env.gain.setValueAtTime(0,start);env.gain.linearRampToValueAtTime(e.gain,start+onset)
 if(moving)env.gain.setValueAtTime(e.gain,start+dur)
 if(fx.pm){
  v.connect(env);env.gain.setValueAtTime(e.gain,start+dur)
 }else if(fx.graze){
  const hp=ctx.createBiquadFilter(),lp=ctx.createBiquadFilter()
  hp.type='highpass';hp.frequency.value=360;hp.Q.value=.48
  lp.frequency.value=2940;lp.Q.value=.42
  v.connect(hp);hp.connect(lp);lp.connect(env)
  env.gain.exponentialRampToValueAtTime(.000001,start+dur)
 }else if(fx.caught){
  const band=ctx.createBiquadFilter();band.type='lowpass';band.frequency.value=2890;band.Q.value=.61
  v.connect(band);band.connect(env)
  env.gain.setValueAtTime(e.gain,start+.009)
  env.gain.exponentialRampToValueAtTime(e.gain*.02,start+dur)
 }else if(fx.blocked){
  // Damped wire harmonics and top modes are excited by the same initial pulse.
  const driver=ctx.createGain()
  driver.gain.setValueAtTime(1,start)
  driver.gain.exponentialRampToValueAtTime(.001,start+.039)
  v.connect(driver)
  const bands=b.isWood228
   ?(fx.bass?[[185,4.2,.65],[340,4.8,1.05],[740,5.2,.75],[1520,5.5,.55],[2750,5.0,.28]]:[[280,4.2,.75],[680,5.0,.68],[1450,5.5,.52],[2650,5.0,.25]])
   :(fx.bass?[[208,23,.34],[348,26,2.35],[694,23,.74],[1326,50,2.16],[2470,8,.28]]:[[350,20,.92],[780,18,.76],[1340,36,1.16],[2920,10,.41]])
  for(let [f,q,level] of bands){
   const bp=ctx.createBiquadFilter(),amp=ctx.createGain()
   bp.type='bandpass';bp.Q.value=q;bp.frequency.value=f*(1+.009*Math.sin(e.beat*5.4+f))
   amp.gain.value=level*(fx.up&&f<300?.78:1)
   driver.connect(bp);bp.connect(amp);amp.connect(env)
  }
  env.gain.setValueAtTime(e.gain,start+dur)
 }else if(fx.texture){
  let hp=ctx.createBiquadFilter(),lp=ctx.createBiquadFilter()
  hp.type='highpass';hp.frequency.value=fx.low;hp.Q.value=.64;lp.frequency.value=fx.high;lp.Q.value=.62
  v.connect(hp);hp.connect(lp);lp.connect(env)
  if(b.isWood228&&fx.wood228Snap){
   // Razor-tight exponential percussive transient (drops -30 dB smoothly over dur, no flat noise plateau).
   const hold=Math.min(.0035,dur*.15)
   env.gain.setValueAtTime(e.gain,start+hold)
   env.gain.exponentialRampToValueAtTime(Math.max(.000001,e.gain*.025),start+dur)
  }else{
   env.gain.setValueAtTime(e.gain,start+dur*.49)
   env.gain.linearRampToValueAtTime(.000001,start+dur)
  }
 }else if(fx.fingerPad){
  let hp=ctx.createBiquadFilter();hp.type='highpass';hp.frequency.value=96;hp.Q.value=.5
  v.connect(hp);hp.connect(env)
  env.gain.setValueAtTime(e.gain,start+.014);env.gain.exponentialRampToValueAtTime(.00001,start+dur)
 }else if(fx.wire){
  let hp=ctx.createBiquadFilter()
  hp.type='highpass';hp.frequency.value=860;hp.Q.value=.74
  if(b.isWood228&&fx.wood228WireLp){
   let lp=ctx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=fx.wood228WireLp;lp.Q.value=.62
   v.connect(hp);hp.connect(lp);lp.connect(env)
  }else{
   v.connect(hp);hp.connect(env)
  }
  env.gain.setValueAtTime(e.gain,start+.012);env.gain.exponentialRampToValueAtTime(.00002,start+dur)
 }else if(b.isWood228&&fx.wood228TapBody){
  wood228TapStringVoice(ctx,v,env,e,start,dur)
 }else if(b.isWood228&&fx.wood228RightTap){
  wood228RightTapVoice(ctx,v,env,e,start,dur)
 }else if(fx.wood228SnapPizz&&typeof wood228SnapPizzVoice==='function'){
  wood228SnapPizzVoice(ctx,v,env,e,start,dur)
 }else if(fx.wood228ChimeZone){
  const hz=440*2**(((fx.chimeMidi??84)-69)/12)
  const hp=ctx.createBiquadFilter(),pk=ctx.createBiquadFilter()
  hp.type='highpass';hp.frequency.value=Math.max(420,hz*.65);hp.Q.value=.72
  pk.type='peaking';pk.frequency.value=Math.min(7200,hz*2);pk.Q.value=1.4;pk.gain.value=3.2
  v.connect(hp);hp.connect(pk);pk.connect(env)
  env.gain.setValueAtTime(e.gain,start+Math.min(.02,dur*.15))
  env.gain.exponentialRampToValueAtTime(Math.max(.00001,e.gain*.04),start+dur)
 }else if(fx.golpeHit){
  const hp=ctx.createBiquadFilter(),pk=ctx.createBiquadFilter(),sh=ctx.createBiquadFilter()
  hp.type='highpass';hp.frequency.value=fx.golpeThumb?620:950;hp.Q.value=.7
  pk.type='peaking';pk.frequency.value=fx.golpeThumb?2300:3400;pk.Q.value=1.3;pk.gain.value=5.5
  sh.type='highshelf';sh.frequency.value=5800;sh.gain.value=3.2
  v.connect(hp);hp.connect(pk);pk.connect(sh);sh.connect(env)
  env.gain.setValueAtTime(e.gain,start+Math.min(.004,dur*.2))
  env.gain.exponentialRampToValueAtTime(Math.max(.00001,e.gain*.015),start+dur)
 }else if(fx.bodyBrush){
  if(buf.duration>0.04&&dur>buf.duration*.85){
   v.loop=true;v.loopStart=Math.min(.02,buf.duration*.12);v.loopEnd=Math.max(v.loopStart+.02,buf.duration*.88)
  }
  const hp=ctx.createBiquadFilter(),bp=ctx.createBiquadFilter()
  hp.type='highpass';hp.frequency.value=260;hp.Q.value=.65
  bp.type='bandpass';bp.Q.value=.85
  bp.frequency.setValueAtTime(780,start)
  bp.frequency.linearRampToValueAtTime(2450,start+dur*.45)
  bp.frequency.linearRampToValueAtTime(920,start+dur)
  v.connect(hp);hp.connect(bp);bp.connect(env)
  env.gain.setValueAtTime(e.gain,start+Math.max(onset,dur-Math.min(.045,dur*.3)))
  env.gain.exponentialRampToValueAtTime(Math.max(.00001,e.gain*.015),start+dur)
  env.gain.exponentialRampToValueAtTime(.000001,start+dur+release)
 }else if(fx.woundScrape){
  if(buf.duration>0.04&&dur>buf.duration*.85){
   v.loop=true;v.loopStart=Math.min(.015,buf.duration*.1);v.loopEnd=Math.max(v.loopStart+.02,buf.duration*.88)
  }
  const c0=fx.scrapeUp?-420:420,c1=fx.scrapeUp?420:-420
  v.detune.setValueAtTime(c0,start)
  v.detune.linearRampToValueAtTime(c1,start+dur)
  const hp=ctx.createBiquadFilter(),bp=ctx.createBiquadFilter()
  hp.type='highpass';hp.frequency.value=380;hp.Q.value=.65
  bp.type='bandpass';bp.Q.value=1.4
  bp.frequency.setValueAtTime(fx.scrapeUp?850:3800,start)
  bp.frequency.linearRampToValueAtTime(fx.scrapeUp?3800:850,start+dur)
  v.connect(hp);hp.connect(bp);bp.connect(env)
  env.gain.setValueAtTime(e.gain,start+Math.max(onset,dur-Math.min(.035,dur*.25)))
  env.gain.exponentialRampToValueAtTime(Math.max(.00001,e.gain*.015),start+dur)
  env.gain.exponentialRampToValueAtTime(.000001,start+dur+release)
 }else if(fx.chokeHit){
  const hp=ctx.createBiquadFilter(),lp=ctx.createBiquadFilter()
  hp.type='highpass';hp.frequency.value=140;hp.Q.value=.65
  lp.type='lowpass';lp.frequency.value=2400;lp.Q.value=.62
  v.connect(hp);hp.connect(lp);lp.connect(env)
  env.gain.setValueAtTime(e.gain,start+Math.min(.008,dur*.2))
  env.gain.exponentialRampToValueAtTime(Math.max(.00001,e.gain*.018),start+dur)
 }else if(fx.tambora&&typeof wood228TamboraVoice==='function'){
  wood228TamboraVoice(ctx,v,env,e,start,dur)
 }else if(b.isWood228&&fx.wood228SlapCrack){
  const hp=ctx.createBiquadFilter(),pk=ctx.createBiquadFilter()
  hp.type='highpass';hp.frequency.value=620;hp.Q.value=.64
  pk.type='peaking';pk.frequency.value=3200;pk.Q.value=1.0;pk.gain.value=4.4
  v.connect(hp);hp.connect(pk);pk.connect(env)
  env.gain.setValueAtTime(e.gain,start+dur*.55)
  env.gain.exponentialRampToValueAtTime(Math.max(.000001,e.gain*.05),start+dur)
 }else if(fx.amContact){
  let hp=ctx.createBiquadFilter(),lp=ctx.createBiquadFilter()
  hp.type='highpass';hp.frequency.value=465-165*fx.closed;hp.Q.value=.57
  lp.frequency.value=fx.nearBridge?9400:7200;lp.Q.value=.55
  v.connect(hp);hp.connect(lp);lp.connect(env)
  env.gain.setValueAtTime(e.gain,start+.012)
  env.gain.exponentialRampToValueAtTime(.00001,start+dur)
 }else if(fx.pressure!=null){
  if(fx.palmSample)softPalm(ctx,v,env,e,start,dur,onset);else palmPluck(e,ctx,v,env,start,dur,onset)
 }else if(e.mute){
  if(b.isWood228&&fx.wood228Dead){
   wood228DeadVoice(ctx,v,env,e,start,dur)
  }else{
   let lp=ctx.createBiquadFilter();lp.frequency.value=fx.dead?1450:1550;lp.Q.value=.25;v.connect(lp);lp.connect(env)
   if(fx.dead&&!fx.trapped){let hp=ctx.createBiquadFilter();hp.type='highpass';hp.frequency.value=2350;hp.Q.value=.3;v.connect(hp);hp.connect(env)}
   env.gain.exponentialRampToValueAtTime(e.gain*(fx.dead?.006:.055),start+dur)
  }
 }
 else {
  if(b.isWood228&&fx.wood228Harm){
   wood228HarmonicChain(ctx,v,env,e,start)
  }else if(fx.natural||fx.octaveNode){
   radiateNode(ctx,v,env,e,start)
  }else if(fx.pitch!=null){
   let hz=440*2**((fx.pitch-69)/12),lp=ctx.createBiquadFilter(),bp=ctx.createBiquadFilter()
   lp.frequency.value=fx.node?Math.min(13500,Math.max(4650,hz*10)):hz*3
   if(fx.node){
    lp.frequency.setValueAtTime(fx.tapH?11400:6200,start)
    lp.frequency.setTargetAtTime(hz*(fx.tapH?5.8:4.6),start+.038,.112)
   }
   if(fx.fanRelease&&fx.node){
    lp.frequency.cancelScheduledValues(0)
    lp.frequency.setValueAtTime(3100,start)
    lp.frequency.setTargetAtTime(Math.min(1710,Math.max(810,hz*1.48)),start+.017,.028)
   }
   lp.Q.value=.52
   bp.type='peaking';bp.frequency.value=hz;bp.Q.value=4;bp.gain.value=1.3
   v.connect(lp);lp.connect(bp);bp.connect(env)
  }
  else if(fx.rake){
   let bright=ctx.createBiquadFilter();bright.type='highshelf';bright.frequency.value=fx.nearBridge?1480:2100
   bright.gain.setValueAtTime(fx.nearBridge?5.2:fx.glance?-6:fx.nailSweep?-3.1:-3,start);bright.gain.setTargetAtTime(fx.nearBridge?-.7:-4.1,start+.012,.046)
   v.connect(bright);bright.connect(dry)
  }else if(fx.edge!=null&&!useWood){
   let hi=ctx.createBiquadFilter(),edge=fx.edge
   let hand=fx.doubleStop?1.2:e.s>=4&&e.sweep?7:e.sweep&&e.s<3?-1:0
   hi.type='highshelf';hi.frequency.value=1760
   hi.gain.setValueAtTime((fx.voiced?-7.3+14*edge:-12+18*edge)+hand,start)
   hi.gain.setTargetAtTime(-3.6+6.1*edge+.6*hand-(fx.fanRelease?4:0),start+.018,.076)
   if(fx.doubleStop||e.s>=4&&e.sweep){
    let wood=ctx.createBiquadFilter();wood.type='peaking'
    wood.frequency.value=fx.doubleStop?1870:522;wood.Q.value=fx.doubleStop?2.1:1.3
    wood.gain.value=fx.doubleStop?1.68:3.8;v.connect(wood);wood.connect(hi)
   }else v.connect(hi)
   hi.connect(dry)
  }else if(fx.legato&&e.s>=4){
   let grit=ctx.createBiquadFilter();grit.type='highshelf';grit.frequency.value=690;grit.gain.value=3.9
   v.connect(grit);grit.connect(dry)
  }else if(fx.afterNail&&fx.link){
   let damp=ctx.createBiquadFilter();damp.type='highshelf';damp.frequency.value=1350;damp.gain.value=-4
   v.connect(damp);damp.connect(dry)
  }else v.connect(dry)
  if(moving){
   // Contact losses are baked into the rendered string. Never ramp back to the picked level.
  }else if((fx.natural||fx.octaveNode)&&dur>.092){
   nodeEnvelope(e,env.gain,start,dur)
  }else if(b.isWood228&&fx.wood228Harm){
   // Real Taylor 114 CE harmonics carry natural 2-3.5 s acoustic decay; hold level cleanly without artificial swell.
   env.gain.setValueAtTime(e.gain,start+dur)
  }else if(fx.fanRelease&&fx.node&&dur>.075){
   env.gain.setValueAtTime(e.gain,start+.046)
   env.gain.exponentialRampToValueAtTime(e.gain*(e.f===5?.76:.85),start+Math.min(dur,.169))
  }else if(fx.bassPedal&&dur>.19){
   env.gain.setValueAtTime(e.gain,start+.127)
   env.gain.exponentialRampToValueAtTime(e.gain*Math.max(.09,Math.exp(-.94*(dur-.127))),start+dur)
  }else if(fx.tapH&&dur>onset+.024){
   env.gain.linearRampToValueAtTime(e.gain*1.11,start+onset+.020)
   env.gain.exponentialRampToValueAtTime(e.gain*(fx.node&&e.f===19?.9:.68),start+dur)
  }else if(e.ringUntil&&fx.airTake&&dur>.25&&!e.mute&&!fx.short&&fx.hold!=='damp'&&fx.hold!=='lift'){
   // The microphone take already decays. Applying a second release across
   // a secondary voice's rest can bury the chord under the moving bass.
   const rate=2**(e.detune/1200),t=Math.min(.76,dur-.085)
   const early=takeEnergy(buf,.04*rate,rate,.09)
   const late=takeEnergy(buf,t*rate,rate,.08)
   const loss=20*Math.log10(early/Math.max(.0001,late))
   const support=clamp(.8*(loss-10*t),0,8)
   sustainDb=support;sustainAt=t
   const sustain=e.gain*10**(support/20)
   env.gain.setValueAtTime(e.gain,start+.105)
   env.gain.exponentialRampToValueAtTime(sustain,start+sustainAt)
   env.gain.setValueAtTime(sustain,start+dur)
  }else if(e.nominal&&dur>e.nominal+.02&&fx.len){
   env.gain.setValueAtTime(e.gain,start+e.nominal)
   env.gain.exponentialRampToValueAtTime(e.gain*(fx.pitch!=null?.81:e.f===0?.62:.45),start+dur)
  }else env.gain.setValueAtTime(e.gain,start+dur)
 }
 if(hitTone&&htDecay!==0){
  env.gain.cancelScheduledValues(start)
  env.gain.setValueAtTime(0,start)
  if(e.gain>0){
   const peakGain=Math.max(.000001,e.gain)
   env.gain.linearRampToValueAtTime(peakGain,start+onset)
   if(htDecay<0){
    const holdAt=start+Math.min(.006,dur*.22)
    const tailRatio=Math.max(.02,.03+.55*(1+htDecay))
    env.gain.setValueAtTime(peakGain,Math.max(start+onset,holdAt))
    env.gain.exponentialRampToValueAtTime(Math.max(.000001,peakGain*tailRatio),start+dur)
    env.gain.exponentialRampToValueAtTime(.000001,start+dur+release)
   }else{
    const liftStart=start+Math.min(.016,dur*.18)
    const tailBoost=1+1.35*htDecay
    env.gain.setValueAtTime(peakGain,Math.max(start+onset,liftStart))
    env.gain.linearRampToValueAtTime(peakGain*tailBoost,start+dur)
    env.gain.exponentialRampToValueAtTime(.000001,start+dur+release)
   }
  }
 }else if(fx.catchTime&&hard){
  const t=start+dur
  env.gain.setTargetAtTime(0,t,release*.24)
  env.gain.setValueAtTime(0,t+release)
 }else if(b.isWood228&&fx.wood228Harm&&hard){
  // Smooth exponential decay instead of an abrupt 8 ms linear scissors cutoff on ringing harmonics.
  env.gain.setTargetAtTime(0,start+dur,release*.28)
  env.gain.setValueAtTime(0,start+dur+release)
 }else if(hard)env.gain.linearRampToValueAtTime(0,start+dur+release)
 else env.gain.exponentialRampToValueAtTime(.000001,start+dur+release)
 const basePan=fx.wood228Pan!=null?fx.wood228Pan:e.s>=6?0:(2.5-e.s)*(b.isWood228?.135:.037)
 pan.pan.value=fx.trackPan?clamp(fx.trackPan+basePan*(1-Math.abs(fx.trackPan)),-1,1):basePan
 let route=pan
 if(e.roleDb){
  route=ctx.createGain();route.gain.value=10**(e.roleDb/20);pan.connect(route)
 }
 const woodStr=(useWood&&!(e.s===5&&/^b[of]_/.test(e.id))||(b.isWood228&&(fx.wood228Harm==='nh'||fx.wood228Harm==='ah'||fx.wood228Harm==='tapAH'||(fx.wood228TapBody&&!(fx.origS===5&&/^b[of]_/.test(e.id)))||(fx.wood228RightTap&&!(e.s===5&&/^b[of]_/.test(e.id))))))&&b.stringInput
 let dest,usedHitInput=false,hg=null,hSend=null,send=null
 if(rawDiag&&b.rawInput){
  dest=b.rawInput
 }else if(fx.body||fx.hit){
  if(b.hits===b.input){
   dest=b.hits
  }else if(e.trackIndex!=null&&typeof b.hitInput==='function'){
   dest=b.hitInput(e.trackIndex,fx.hitGain)
   usedHitInput=true
  }else if(fx.hitGain!=null&&fx.hitGain!==1){
   hg=ctx.createGain();hg.gain.value=Math.max(0,fx.hitGain);hg.connect(b.hits);dest=hg
  }else{
   dest=b.hits
  }
 }else{
  dest=woodStr?b.stringInput:b.input
 }
 route.connect(dest)
 if(b.tapTrack&&e.trackIndex!=null&&!usedHitInput)b.tapTrack(e.trackIndex,(fx.body||fx.hit)?dest:route)
 if(!rawDiag&&b.isWood228&&fx.wood228Harm&&b.roomSend){
  // Subtle shared wood-room halo survives same-string stop without making harmonics sound wetter than chords.
  hSend=ctx.createGain();hSend.gain.value=fx.wood228Harm==='tapH'?.18:(fx.wood228Harm==='nh'||fx.wood228Harm==='ah')?.58:.48
  route.connect(hSend);hSend.connect(b.roomSend)
 }
 let offset=e.path?0:e.delay+(fx.node?0:fx.rake?(fx.nailSweep?.001:.003):fx.edge!=null?.004*(1-fx.edge)**2:fx.glideIn?.074:fx.handTap?.015:fx.link==='pull'?.022:fx.legato?.042:fx.pitch!=null?.008:0)
 if(fx.voiced||fx.pinch||fx.pressure!=null||fx.pulseBass||(!e.sweep&&fx.edge!=null&&!fx.slide&&!fx.legato&&!fx.link&&!fx.rake&&!e.path&&!fx.fan&&!e.mute)){
  const rate=2**(e.detune/1200)
  const lead=effectivePluckLead(e,b.isWood228)
  offset=Math.max(0,measuredAttack(buf)-lead*rate)
 }
 if(b.isWood228&&fx.wood228&&!fx.leftVoice&&!e.path&&!fx.voiced&&!fx.rake&&!fx.handTap&&!e.mute&&fx.pitch==null&&(fx.legato||fx.link||fx.glideIn)){
  const rate=2**(e.detune/1200)
  const skip=fx.glideIn?.074:fx.link==='pull'?.022:.042
  offset=Math.min(Math.max(0,buf.duration-.05),measuredAttack(buf)+skip*rate)
 }
 if(fx.leftVoice||e.path||fx.touchSource||fx.palmSample||fx.airTake)offset=0
 if(nailOffset!=null)offset=nailOffset
 if(b.isWood228&&fx.wood228Dead){
  offset=Math.max(0,measuredAttack(buf)-.0020*2**(e.detune/1200))
 }
 if(b.isWood228&&fx.wood228TapBody){
  offset=Math.max(0,measuredAttack(buf)-(fx.tapBodyKind==='tapAH'?.0020:.0028)*2**(e.detune/1200))
 }
 if(b.isWood228&&fx.wood228RightTap&&!e.path){
  offset=Math.max(0,measuredAttack(buf)-.0028*2**(e.detune/1200))
 }
 if(b.isWood228&&fx.wood228Offset!=null){
  offset=Math.min(Math.max(0,buf.duration-.035),fx.wood228Offset)
 }
 if(b.isWood228&&fx.wood228Harm&&bank[e.id]){
  // For `tapH`/`tapAH`, skip the plucked attack so the fret-slap + underlying string + rebound (`fx.lift`) leads cleanly;
  // for single NH/AH, trim initial nail-click spike (deeper skip on high-click L2/L3 takes) so the pure bell blooms!
  const isTap=fx.wood228Harm==='tapH'||fx.wood228Harm==='tapAH'
  const clickTrim=(!isTap&&fx.wood228Harm!=='roll'&&(fx.wood228HarmClick??-12)>-5)?-.0018:0
  const lead=isTap?-.0055:fx.wood228Harm==='roll'?.0035:(.0006+clickTrim)
  const harmCal=typeof DEFAULT_SAMPLE_RESOLVER!=='undefined'?DEFAULT_SAMPLE_RESOLVER.getHarmCal(e.id):(typeof WOOD228_HARM_CAL!=='undefined'?WOOD228_HARM_CAL[e.id]:null)
  const baseOnset=(harmCal&&!isTap&&fx.wood228Harm!=='roll')?harmCal[0]:bank[e.id][0]
  offset=Math.max(0,(baseOnset*.001-lead)*2**(e.detune/1200))
 }
 if(b.air&&(fx.directTake||fx.palmSample||fx.touchSource||fx.tapH||fx.adjacentStrings||fx.wire||fx.thumb))route.connect(b.air)
 let target=pan
 if(!rawDiag&&fx.strokeStress){
  const push=ctx.createGain(),strength=fx.strokeStress
  const presence=fx.palmSpace&&e.s<3?.205:.147
  push.gain.setValueAtTime(10**(presence*strength),start)
  push.gain.setTargetAtTime(1,start+fx.stressHold,.028)
  push.connect(target);target=push
 }
 if(!rawDiag&&fx.memory)releaseMemory(ctx,e,dry,start,dur,e.gain)
 if(plateCarry>0){
  let head=target
  const lm=ctx.createBiquadFilter()
  lm.type='peaking';lm.frequency.value=180+plateSign*18;lm.Q.value=1.6;lm.gain.value=plateSign*1.15*plateCarry
  lm.connect(head);head=lm
  const tc=ctx.createBiquadFilter()
  tc.type='highshelf';tc.frequency.value=2800
  const tcInit=(-1.6+.55*plateSign)*plateCarry
  tc.gain.setValueAtTime(tcInit,start)
  tc.gain.setTargetAtTime(-.35*plateCarry,start+.004,.016)
  tc.connect(head);head=tc
  target=head
 }
 if(hitTone&&(htLow!==0||htTrans!==0||htRes!==0)){
  let head=target
  if(htRes!==0){
   const pk=ctx.createBiquadFilter()
   pk.type='peaking';pk.frequency.value=215;pk.Q.value=2.1;pk.gain.value=htRes*4.2
   pk.connect(head);head=pk
  }
  if(htTrans!==0){
   const hs=ctx.createBiquadFilter()
   hs.type='highshelf';hs.frequency.value=3000
   if(htTrans>0){
    hs.gain.setValueAtTime(htTrans*10.5,start)
    hs.gain.setTargetAtTime(htTrans*8.0,start+.010,.018)
   }else{
    hs.gain.value=htTrans*9.0
   }
   hs.connect(head);head=hs
  }
  if(htLow!==0){
   const ls=ctx.createBiquadFilter()
   ls.type='lowshelf';ls.frequency.value=125;ls.gain.value=htLow*8.5
   ls.connect(head);head=ls
  }
  target=head
 }
 if(!rawDiag)attachFretContact(ctx,env,target,e,buf,start,offset)
 else env.connect(target)
 v.start(start,offset);v.stop(start+dur+release)
 if(vibNode)vibNode.stop(start+dur+release)
 if(harmSlideNode)harmSlideNode.stop(start+dur+release)
 if(pegNode)pegNode.stop(start+dur+release)
 const isLive=typeof OfflineAudioContext==='undefined'||!(ctx instanceof OfflineAudioContext)
 const stopFn=()=>{let now=ctx.currentTime;env.gain.cancelScheduledValues(now);env.gain.setTargetAtTime(0,now,.007);try{v.stop(now+.04)}catch{}if(vibNode)try{vibNode.stop(now+.04)}catch{}if(harmSlideNode)try{harmSlideNode.stop(now+.04)}catch{}if(pegNode)try{pegNode.stop(now+.04)}catch{}}
 stopFn.endAt=start+dur+release
 if(isLive){
  stopFn.cleanup=()=>{
   try{v.disconnect()}catch{}
   if(vibNode)try{vibNode.disconnect()}catch{}
   if(harmSlideNode)try{harmSlideNode.disconnect()}catch{}
   if(pegNode)try{pegNode.disconnect()}catch{}
   try{env.disconnect()}catch{}
   try{pan.disconnect()}catch{}
   if(route&&route!==pan)try{route.disconnect()}catch{}
   if(hSend)try{hSend.disconnect()}catch{}
   if(send)try{send.disconnect()}catch{}
   if(hg)try{hg.disconnect()}catch{}
  }
 }
 return stopFn
}

audioSession.setVoiceImpl(voiceImpl)

export function voice(ctx,b,e,buf,zero){
 const stopFn=audioSession.voiceFn(ctx,b,e,buf,zero)
 audioSession.notifyVoice(e,stopFn)
 return stopFn
}
