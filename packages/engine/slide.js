// Calculations in finger travel, not pitch. Speed is the derivative of
// normalized distance. Map that distance to the exponentially spaced frets.
import { clamp } from '../shared/utils.js';
import { random } from '../score/clock.js';
import { harmonicsCanSlide, std } from '../score/model.js';
import { getBank } from '../instrument/bank-provider.js';
import { getEventResolver } from '../instrument/sample-resolver.js';
import { decode, context } from '../audio/decode.js';
import { audioSession } from '../audio/session.js';
import { steelPitchComp } from '../core/performance.js';
import { stoppedNode } from './takes.js';
import { leftRecording } from './treble.js';
import { loadString } from './string-memory.js';
import { wood228PickCleanString } from './wood228.js';
import { sourceStart } from './pluck.js';

function travel(u,style){
 switch(style){
  case 'grace':return u*(1.24-.24*u)
  case 'steady':return u
  case 'late':return u*(.11+.89*u)
  case 'early':return u*(1.89-.89*u)
  default:return u*(.10+.90*u*(3-2*u))
 }
}
function speedAt(u,style){
 switch(style){
  case 'grace':return 1.24-.48*u
  case 'steady':return 1
  case 'late':return .11+1.78*u
  case 'early':return 1.89-1.78*u
  default:return .10+5.40*u*(1-u)
 }
}
function fretMotion(e){
 const n=e.fx.slide,style=e.fx.motion||'auto',length=Math.min(e.glide,.92*(e.end-e.at))
 const pitch=u=>-12*Math.log2(1+(2**(-n/12)-1)*travel(u,style))
 const steps=[]
 for(let k=1;k<=Math.min(36,Math.abs(n));k++){
  let lo=0,hi=1
  for(let j=0;j<15;j++){
   let mid=(lo+hi)/2
   if(Math.abs(pitch(mid))<k-.43)lo=mid;else hi=mid
  }
  steps.push({u:hi,offset:k*Math.sign(n),speed:speedAt(hi,style)})
 }
 const endAt=style==='pickup'&&e.fx.slideLegato?Math.min(e.end,e.at+Math.min(.011,.09*(e.end-e.at))+length):e.end
 return {steps,style,length,pitch,endAt}
}
// Determine the connection from the outgoing gesture. A changed destination,
// a rest or a stopped string invalidates the original imported target flag.
function harmonicSlideDelta(e){
 if(!e||e.fx?.pitch==null)return null
 if(e.fx.harmonicType===2||(e.fx.tapH&&e.f>0)){
  const open=e.midiOpen??0
  return Math.round(e.fx.pitch-(open+e.f))
 }
 return null
}
function slideJoins(a,e){
 if(!(a&&!a.chokedAt&&!e?.chokeSuppressed&&a.fx.slide&&a.fx.slideLegato&&!a.mute&&!e.mute&&
   a.f+a.fx.slide===e.f&&
   !a.fx.short&&!['damp','lift'].includes(a.fx.hold)&&
   (!a.fx.len||Math.abs(a.notatedEnd-e.beat)<.055)))return false
 if(a.fx.pitch==null&&e.fx.pitch==null)return true
 if(typeof harmonicsCanSlide==='function'){
  return harmonicsCanSlide(a.fx,a.f,a.midiOpen??0,e.fx,e.f,e.midiOpen??0)
 }
 const da=harmonicSlideDelta(a),de=harmonicSlideDelta(e)
 return da!=null&&da===de
}
function connectSlides(notes){
 let last=[]
 for(let e of notes)if(e.s<6){
  let a=last[e.s]
  if(e.fx.glideIn&&slideJoins(a,e)&&Math.abs(e.at-a.end)<.002&&a.damp==='link'){
   e.continuation=true
  }
  if(e.fx.slide)e.motion=fretMotion(e)
  last[e.s]=e
 }
}
// Coupling still sees every fret and damping change. The recorded string,
// by contrast, has just one phase, one amplitude envelope and one attack.
function bendActionDur(e){
 const rawEnd=(Number.isFinite(e.notatedEnd)&&e.notatedEnd>e.at)?Math.min(e.end,e.notatedEnd):e.end
 return Math.max(.002,rawEnd-e.at)
}
function bendEndCents(pts){
 return Array.isArray(pts)&&pts.length?Number(pts[pts.length-1]?.[1])||0:0
}
function collectSlides(notes){
 let roots=[],bendEnds=[],result=[]
 for(let n of notes){
  if(n.s>=6){result.push(n);continue}
  let v=roots[n.s]
  const isHarm=n.fx?.pitch!=null
  if(!n.continuation||(!v?.path&&!v?.harmSlides)){
   if(!n.motion){result.push(n);roots[n.s]=null;bendEnds[n.s]=0;continue}
   v=roots[n.s]=isHarm?{...n,harmSlides:[]}:{...n,path:[]}
   if(Array.isArray(n.fx?.bend)&&n.fx.bend.length){
    v.bendDur=bendActionDur(n)
    bendEnds[n.s]=bendEndCents(n.fx.bend)
   }else{
    bendEnds[n.s]=0
   }
   result.push(v)
  }else{
   const onset=Math.max(0,n.at-v.at)
   if(v.tailBends?.length){
    const prev=v.tailBends[v.tailBends.length-1]
    prev.dur=Math.min(prev.dur,Math.max(0,onset-prev.start))
   }else if(v.bendDur!=null){
    v.bendDur=Math.min(v.bendDur,onset)
   }
   v.end=n.end;v.damp=n.damp;v.tailStop=n.tailStop;if(n.chokedAt!=null)v.chokedAt=n.chokedAt
   v.tailVib=n.fx.vib;v.tailWideVib=n.fx.wideVib;v.neckTail=n.fx.neckVib;v.vibStart=onset;v.lastFret=n.f
   if(Array.isArray(n.fx?.bend)&&n.fx.bend.length){
    if(!v.tailBends)v.tailBends=[]
    v.tailBends.push({
     start:onset,
     dur:bendActionDur(n),
     points:n.fx.bend.map(([x,c])=>[x,c])
    })
    bendEnds[n.s]=bendEndCents(n.fx.bend)
   }else if(bendEnds[n.s]!==0){
    if(!v.tailBends)v.tailBends=[]
    v.tailBends.push({start:onset,dur:0,points:[[0,0]]})
    bendEnds[n.s]=0
   }
  }
  if(n.motion){
   if(v.harmSlides){
    v.harmSlides.push({
     begin:Math.max(0,n.motion.endAt-n.motion.length-v.at),
     at:Math.max(0,n.motion.endAt-v.at),
     fromSemis:n.f-v.f,
     step:n.fx.slide,
     style:n.motion.style
    })
   }else{
    v.path.push({begin:n.motion.endAt-n.motion.length-v.at,at:n.motion.endAt-v.at,
      from:n.f-v.f,step:n.fx.slide,motion:n.motion,open:n.f+n.fx.slide===0})
   }
  }
 }
 return result
}
// Build one mono voice. The original attack is used only once. Wrist travel
// selects fret contacts, then a phase-aligned steady portion from that physical
// string and fret supplies the changing spectrum after the hand arrives.
const eventKey=e=>e.fx.touchSource||e.path||e.fx.repluck||e.fx.leftVoice?e:e.id
const eventAudio=(e,opts)=>{
 if(e.fx.touchSource)return stoppedNode(e)
 if(e.path)return slideRecording(e)
 if(e.fx.leftVoice)return leftRecording(e)
 if(e.fx.repluck)return loadString(e)
 if(opts?.offline&&e.fx?.model&&typeof e.id?.create==='function'){
  if(audioSession.hasCustomDecode){
   audioSession.notifyDecode(e.id,opts.profileOrProject)
   return Promise.resolve(e.id.create())
  }
  return decode(e.id,opts)
 }
 return opts!==undefined?decode(e.id,opts):decode(e.id)
}
const readAt=(x,t)=>{let a=Math.floor(t),v=x[a]||0;return v+((x[a+1]||0)-v)*(t-a)}
function rmsWindow(a,at,len){
 let sum=0
 for(let i=0;i<len;i+=3)sum+=(a[i+at]||0)**2
 return Math.sqrt(sum*3/len+1e-10)
}
async function slideRecording(e){
 const bank=getBank()
 const s=e.s
 const direct=!!e.fx.directTake
 const bassTake=/^b[of]_/.test(e.id)
 const woodSlide=!!e.fx.wood228Slide
 const resolver=typeof getEventResolver==='function'?getEventResolver(e):null
 const parts=e.id.split('_')
 const base=bassTake?(Number(parts[1])-std[s]):Number(parts[direct?2:1])
 const rawLayer=Number(parts[direct?3:2])
 const layer=bassTake?(rawLayer>=5?3:rawLayer>=2?2:1):rawLayer
 const recCents=woodSlide?bank[e.id][3]:steelPitchComp(bank[e.id][3],.79)
 const tuning=direct?e.midiOpen-std[s]:(e.detune+recCents)/100+base-e.f
 const toMidi=f=>std[s]+tuning+f
 const stages=[]
 for(let [i,p] of e.path.entries()){
  const direction=Math.sign(p.step),dur=p.at-p.begin
  // Crown contacts happen at the geometric fret position. Finger pressure,
  // string gauge and travel direction shift the release a little.
  for(const [ix,k] of p.motion.steps.entries()){
   let fret=e.f+p.from+k.offset
   let target,targetMidi=null
   if(woodSlide&&!direct&&typeof wood228PickCleanString==='function'){
    const midi=Math.round(toMidi(fret))
    const take=wood228PickCleanString(s,midi,fret===0,(Math.round(e.beat*37)+s*11+fret*5+ix)>>>0,layer>=3,e.velocity??80,null,null,resolver)
    if(take&&bank[take.id]){target=take.id;targetMidi=take.base}
   }
   if(!target){
    if(woodSlide&&!direct){
     target=e.id
     targetMidi=bassTake?Number(parts[1]):(std[Number(parts[0])]+Number(parts[1]))
    }else{
     let rawBase=clamp(s<3&&fret>0?Math.max(1,Math.round(fret+tuning)):fret,0,20)
     if(rawBase===7&&s===5)rawBase=6
     if(direct)rawBase=clamp(fret+(fret>0?e.capo:0),0,20)
     target=direct?['mp',s,rawBase,3].join('_'):[s,rawBase,Math.min(layer,2)].join('_')
    }
   }
   const last=ix===Math.abs(p.step)-1
   const softness=Math.max(.04,1/Math.max(1,Math.abs(p.step)))
   let u=clamp(k.u+(last?.19:0)*softness+Math.sin((ix+7)*32.79+e.beat*4+s)*.022*softness,.012,.993)
   const at=p.begin+u*dur
   stages.push({fret,target,targetMidi,at,last,direction,step:Math.abs(p.step),speed:k.speed,exit:i===e.path.length-1&&e.fx.exit})
  }
 }
 const ids=[...new Set([e.id,...stages.filter(k=>k.last&&!k.exit).map(k=>k.target)])]
 const all=await Promise.all(ids.map(decode))
 if(e.fx.leftVoice)all[0]=await leftRecording(e)
 let raw=new Map(all.map((b,i)=>[ids[i],b.getChannelData(0)]))
 const sr=all[0].sampleRate,fade=Math.ceil(sr*.008)
 let extraBend=0
 if(Array.isArray(e.fx?.bend)&&e.fx.bend.length){
  const maxC=Math.max(0,...e.fx.bend.map(pt=>Number(pt?.[1])||0))
  if(maxC>0)extraBend+=(Math.pow(2,maxC/1200)-1)*Math.max(.002,e.bendDur??(e.end-e.at))
 }
 if(e.tailBends?.length){
  for(const tb of e.tailBends){
   const maxC=Math.max(0,...(tb.points||[]).map(pt=>Number(pt?.[1])||0))
   if(maxC>0)extraBend+=(Math.pow(2,maxC/1200)-1)*Math.max(.002,(e.end-e.at)-Math.max(0,tb.start))
  }
 }
 if(Array.isArray(e.pegDetune)&&e.pegDetune.length){
  const maxC=Math.max(0,...e.pegDetune.map(pt=>Number(pt?.[1])||0))
  if(maxC>0)extraBend+=(Math.pow(2,maxC/1200)-1)*Math.max(.002,e.end-e.at)
 }
 const end=Math.min(e.end-e.at+extraBend+.20,12)
 const audio=context().createBuffer(1,Math.max(1,Math.ceil(sr*end)),sr)
 const y=audio.getChannelData(0)
 let ptr=(e.delay+(e.fx.handTap?.015:e.fx.edge!=null?.004*(1-e.fx.edge)**2:0))*sr
 let rate=2**(e.detune/1200),startRate=rate,amp=1,lp=0,j=0
 if(e.fx.leftVoice)ptr=0
 else if(s<3)ptr=sourceStart(all[0],e.fx.airTake?.009:.0045,rate)*sr
 const src=raw.get(e.id)
 const noise=random((Math.floor(e.beat*1591)+s*73+4201)>>>0)
 let ripple=0,smooth=0,drag=0,click=0,clickV=0
 const depth=bank[e.id][2],edge=e.s>=2?1:.65
 const damp=1-Math.exp(-1/(sr*(s>=3?.00068:.00112)))
 let current,hold=0,amount=0,shiver=0,slideTone=0
 for(let i=0;i<y.length;i++){
  const t=i/sr
  while(j<stages.length&&t>=stages[j].at){
   const stage=stages[j++]
   current=stage
   hold=stage.at
   let desired=Math.pow(2,(stage.fret-e.f)/12)*startRate
   amount=desired
   const velocity=clamp(stage.speed,.25,1.55)
   amp*=stage.exit?.60:1-(s<3?.029:.036)*velocity
   drag=clamp(.20+.19*velocity+.15*noise(),.16,.63)
   const press=depth*(.25+.37*noise())*edge*velocity
   click+=press*(direct?.26:1);clickV+=press*(noise()-.5)*(direct?.28:1)
  }
  // On a fretted steel string, the contact changes the vibrating length
  // quickly. Only a small elastic overshoot survives the next collision.
  if(current){
   let age=t-hold
   const overshoot=(.0013+.0012*current.direction)*Math.exp(-age*168)
   rate+=(amount*(1+overshoot)-rate)*damp
  }
  // A moving fingertip damps high modes even between two fret crowns.
  // Fret positions determine the pitch steps, speed determines friction.
  const next=stages[j]
  const proximity=next?clamp(1-(next.at-t)/.021,0,1):0
  shiver+=(proximity-shiver)*(proximity>shiver?.016:.0018)
  ptr+=rate
  const v=readAt(src,ptr),n=noise()*2-1
  ripple+=.64*(n-ripple);smooth+=.26*(ripple-smooth)
  lp+=(v-lp)*(.56-.29*drag)
  clickV-=.047*click;clickV*=.971;click+=clickV
  let touch=depth*edge*drag*(ripple-smooth)*1.95+click*.42
  const leaving=j<stages.length?clamp(1-(stages[j].at-t)/.005,0,1):0
  slideTone+=(v-slideTone)*(s<3?.23:.31)
  const soften=(s<3?.66:.28)*shiver
  const source=(lp*(.74*drag)+v*(1-.74*drag))*(1-soften)+slideTone*soften
  y[i]=source*amp*(1-.46*drag-.08*leaving-.12*shiver)+touch*(direct?.19:s<3?.72:1)
  drag*=.994
 }
 // Match the landing to a quiet window, never to the pick transient.
 for(let [k,st] of stages.entries()){
  if(!st.last||st.exit||!raw.has(st.target))continue
  let a=raw.get(st.target),str=bank[st.target],from=Math.floor(st.at*sr)
  let stop=Math.min(y.length,Math.floor((stages[k+1]?.at??end)*sr))
  let span=stop-from
  if(span<sr*.024)continue
  const targetRate=st.targetMidi!=null
   ?2**((toMidi(st.fret)-st.targetMidi-str[3]/100)/12)
   :2**((st.fret+tuning-Number(st.target.split('_')[direct?2:1])-str[3]/100)/12)
  const phase=Math.round(sr/(440*2**((toMidi(st.fret)-69)/12)))
  let sampleStart=Math.round((direct?clamp(st.at*.70+.057,.074,.28):((s<3?.070:.093)+.023*noise()+str[0]/1000))*sr)
  let window=Math.min(span,Math.round(.024*sr),Math.max(phase*2,430))
  let best=-2,off=0
  for(let x=0;x<Math.round(phase*targetRate)+3;x+=2){
   let ab=0,aa=0,bb=0
   for(let t=0;t<window;t+=6){
    let b=readAt(a,sampleStart+x+t*targetRate),v=y[from+t]
    ab+=b*v;aa+=v*v;bb+=b*b
   }
   let c=ab/Math.sqrt(aa*bb+1e-16)
   if(c>best){off=x;best=c}
  }
  const before=rmsWindow(y,from,window),after=rmsWindow(a,sampleStart+off,direct?Math.floor(window*targetRate):window)
  const scale=clamp((direct?before*.82+depth*.19:before*.63+depth*(s<3?.30:.24))/after,.14,Math.min(3,depth/Math.max(.002,str[2])*1.35))
  const cross=Math.min(span*.57,sr*((direct?.023:.013)+.006*Math.min(st.step/5,1)))
  let idx=sampleStart+off
  for(let t=0;t<span;t++){
   let age=t/sr,blend=Math.min(1,t/cross)
   const ease=blend*blend*(3-2*blend)
   let settle=.0018*st.direction*Math.exp(-age/.023)
   let mix=ease*(k+1===stages.length?(direct?1:.95):.68)
   if(k+1<stages.length)mix*=Math.min(1,(span-t)/fade)
   let tail=readAt(a,idx)*scale
   y[from+t]=y[from+t]*(1-mix)+tail*mix
   idx+=targetRate*(1+settle)
  }
 }
 return audio
}

export {
 travel, speedAt, fretMotion, harmonicSlideDelta, slideJoins, connectSlides,
 bendActionDur, bendEndCents, collectSlides, eventKey, eventAudio, readAt, rmsWindow, slideRecording,
};

