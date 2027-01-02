// Contact inference uses the resolved note lengths. Only a touch node with
// no explicit hold or release is eligible. Never cancel a written tie.
import { clamp } from '../shared/utils.js';

export function planNodeContact(p,events){
 const lane=[],ringing=new Set(),following=new Map(),next=[]
 // An adjacent node can also be touched with the right hand. A return
 // to the same stopped position is evidence that the left hand stayed.
 for(let i=events.length-1;i>=0;i--){
  const e=events[i]
  if(e.s>=6||e.chokeSuppressed)continue
  if(e.fx.octaveNode&&next[e.s])following.set(e,next[e.s])
  next[e.s]=e
 }
 for(const n of events){
  if(n.s>=6||n.chokeSuppressed)continue
  const f=n.fx
  for(const a of ringing){
   if(a.end<=n.at||a.s===n.s){ringing.delete(a);continue}
   if(a.beat===n.beat||n.mute||n.sweep||f.tapH||f.link||f.glideIn||f.dead||
      Math.abs(n.s-a.s)>1||!f.octaveNode&&!f.natural)continue
   const gap=n.at-a.at
   if(gap<.08||a.notatedEnd>n.beat+.018)continue
   const prev=a.fx,dist=648*Math.abs(2**(-(a.f+a.capo)/12)-2**(-(n.f+n.capo)/12))
   // Adjacent natural harmonics at the same position can keep ringing.
   // A stopped octave going to a distant touch requires a left-hand release.
   if(prev.octaveNode&&f.natural&&dist>129){
    const back=following.get(a)
    if(back&&back.f===a.f&&back.fx.pitch==null&&!back.mute&&!back.fx.dead&&
       back.at-a.end<.038&&back.at-n.at<Math.max(1.1,2.5*(a.notatedEnd-a.beat))){
     if(f.force==null&&!f.accent&&!f.pinch&&!f.writtenRing&&(!f.hold||f.hold==='auto'))f.reachTouch=true
     continue
    }
    const advance=Math.min(gap*.245,.040+.00072*dist)
    const end=Math.max(a.notatedEnd,n.at-advance)
    if(end<a.end&&end>a.at+.032){
     a.end=end;a.damp='lift';prev.catchTime=clamp(advance*.33,.012,.038)
     prev.reachRelease=true
    }
    ringing.delete(a)
   }else if(prev.natural&&f.octaveNode&&dist>88){
    // A change to right-hand node contact near a ringing neighbour may
    // partially damp that neighbour. Retain a soft residual, never a hard mute.
    prev.touchAt=Math.max(a.notatedEnd-a.at,gap-.036)
    prev.touchLoss=clamp(5+(dist-88)*.087,5,19)
    ringing.delete(a)
   }
  }
  if(f.natural||f.octaveNode){
   if(p.resonate!==false&&!f.strict&&!f.writtenRing&&(!f.hold||f.hold==='auto')&&!f.short&&f.len)ringing.add(n)
   const hz=440*2**((f.pitch-69)/12)
   if(f.octaveNode){
    // Match the leading partial, not total sample RMS. On a treble
    // string the index touches the node while a second finger releases it.
    const high=clamp((hz-340)/240,0,1)
    const nail=clamp(f.edge??.47,0,1)
    const touch=clamp(.26+.48*nail+.0019*(n.velocity-78),0,1)
    f.nodeTouch=touch
    // A brighter release places more energy in the upper modes at onset.
    f.nodeBite=n.id.endsWith('_2')?1:0
    if(!f.wood228Harm)n.gain*=10**((2.55+4.4*high+.9*(touch-.5)-2.6*f.nodeBite*high)/20)
    // Share one impulse across the tapped nodes. Keep the linked
    // hammer at the level of the ringing string it comes from.
    if(f.tapH)f.tapShare=1/Math.sqrt(Math.max(1,f.count))
    else if(f.link)f.tapShare=lane[n.s]?.fx.tapShare
    if(f.tapShare)n.gain*=f.tapShare
   }else if(n.s<=2&&!n.sweep&&!f.wood228Harm){
    const last=lane[n.s]
    const repeated=last?.fx.natural===f.natural&&n.at-last.at<.48
    const l=Number(n.id.at(-1))
    const pressure=f.force==null&&f.pinch?clamp((480-hz)/90,0,1):0
    n.gain*=10**((-(repeated?2.05:.4)-(l===3?.85:0)-pressure*2.8-(f.reachTouch?3.6:0))/20)
   }
  }
  lane[n.s]=n
 }
}
// Strings plucked by the thumb have a short, bright contact and a softer
// periodic tail. Estimate the contact width from pad, velocity and the
// current position on the speaking length. The filter follows the string,
// not the absolute pitch of any particular accompaniment.
export function planThumbContact(notes){
 const nodes=notes.filter(n=>n.s<4&&!n.chokeSuppressed&&!n.sweep&&(n.fx.natural||n.fx.octaveNode))
 let i=0,until=-1
 for(const e of notes){
  if(e.s>=6||e.chokeSuppressed||!e.fx.voiced||e.sweep)continue
  const f=e.fx,hz=440*2**((e.midiOpen+e.f-69)/12)
  const explicitThumb=f.rhFinger===0&&(f.nail==null||f.nail<78)&&!e.mute&&!f.dead&&!f.tapH&&!f.handTap
  if(!explicitThumb&&(e.s<3||hz>=185))continue
  const thumbNailScale=f.nail==null?1:clamp(.28+.72*(78-f.nail)/78,.28,1)
  while(i<nodes.length&&nodes[i].at<=e.at+.052){
   const h=nodes[i++]
   until=Math.max(until,Math.min(h.end,h.at+1.15))
  }
  if(explicitThumb&&(e.s<3||hz>=185)){
   const soft=clamp(1-(f.edge??.28)-.0024*(e.velocity-76),0,1)
   const width=.45+.80*soft
   const amount=.62*thumbNailScale
   const roll=clamp(hz*(4.6-.65*soft)+280,920,2150)
   const dip=clamp(hz*2.12/(f.pluckPoint||.205),roll*1.35,4200)
   f.thumbFilter={hz,roll,dip,depth:amount*width,tau:.010+.012*(1-soft),supporting:false}
   continue
  }
  const soft=clamp(1-(f.edge??.32)-.0026*(e.velocity-76),0,1)
  const wound=clamp((188-hz)/100,.15,1)
  const supporting=until>e.at&&f.pulseBass
  let amount=(f.lowProjection?.89:.56)*(f.pulseBass?1:.59)*wound
  if(explicitThumb)amount=Math.max(amount,.55*thumbNailScale*wound)
  if(supporting)amount*=1.135
  const width=.40+.83*soft
  const roll=clamp(hz*(6.5-.78*soft)+35,320,880)
  const dip=clamp(hz*2.12/f.pluckPoint,roll*1.54,2160)
  f.thumbFilter={hz,roll,dip,depth:amount*width,tau:.009+.012*(1-soft),supporting}
 }
}
export function thumbResponse(ctx,e,output,t){
 const {hz,roll,dip,depth,tau,supporting}=e.fx.thumbFilter
 const loss=ctx.createBiquadFilter(),notch=ctx.createBiquadFilter()
 let head=loss
 if(supporting){
  // A pad-led pluck under node contact retains the release but little nail.
  const edge=ctx.createBiquadFilter()
  edge.type='highshelf';edge.frequency.value=2920
  edge.gain.setValueAtTime(-4.7*depth,t)
  edge.gain.setTargetAtTime(-1.9*depth,t+.026,.019)
  edge.connect(loss);head=edge
 }
 loss.type='highshelf';loss.frequency.value=roll
 loss.gain.setValueAtTime(-(supporting?3.1:1.3)*depth,t)
 loss.gain.setTargetAtTime(-6.2*depth,t+.004,tau)
 notch.type='peaking';notch.frequency.value=dip;notch.Q.value=1.35
 notch.gain.setValueAtTime(-2.1*depth,t)
 notch.gain.setTargetAtTime(-4.2*depth,t+.006,.023)
 loss.connect(notch)
 // The third mode of the projected winding can ring past a soft thumb
 // release. Leave the pluck transient and first two modes intact.
 if(e.fx.lowProjection){
  const third=ctx.createBiquadFilter()
  third.type='peaking';third.frequency.value=hz*3;third.Q.value=3.8
  third.gain.setValueAtTime(-.7*depth,t)
  third.gain.setTargetAtTime(-3.5*depth,t+.008,.028)
  notch.connect(third);third.connect(output)
 }else notch.connect(output)
 return head
}
export function radiateNode(ctx,v,env,e,t){
 const f=e.fx,hz=440*2**((f.pitch-69)/12)
 const touch=ctx.createBiquadFilter()
 touch.type='highshelf';touch.frequency.value=3250
 touch.gain.setValueAtTime(1.6,t)
 touch.gain.setTargetAtTime(-3.8,t+.016,.064)
 const halo=ctx.createBiquadFilter()
 halo.type='highshelf';halo.frequency.value=Math.min(11200,hz*1.51)
 if(f.octaveNode){
  const bright=f.nodeTouch-.48
  halo.gain.setValueAtTime(1+5*bright,t)
  halo.gain.setTargetAtTime(.25+4.8*bright,t+.012,.067)
 }else{
  const weight=f.directTake?-.48:e.sweep?.38:e.s<=2?1:.57
  halo.gain.setValueAtTime(-.9*weight,t)
  halo.gain.setTargetAtTime(-4.8*weight,t+.017,.065)
 }
 v.connect(touch);touch.connect(halo);halo.connect(env)
}
export function nodeEnvelope(e,param,start,dur){
 const f=e.fx,at=start+.036
 const decay=f.wood228Harm?(f.writtenRing||f.hold==='hold'?.12:.22):(f.octaveNode?.07+.48*f.nodeBite:f.writtenRing||f.hold==='hold'?.52:.82)
 const level=dt=>e.gain*Math.max(.045,Math.exp(-decay*(dt-.036)))
 param.setValueAtTime(e.gain,at)
 if(f.touchAt!=null&&f.touchAt<dur-.004){
  const u=Math.max(.036,f.touchAt),v=Math.min(dur,u+.092)
  const scale=10**(-f.touchLoss/20)
  param.exponentialRampToValueAtTime(level(u),start+u)
  param.exponentialRampToValueAtTime(level(v)*scale,start+v)
  if(v<dur)param.exponentialRampToValueAtTime(level(dur)*scale,start+dur)
 }else param.exponentialRampToValueAtTime(level(dur),start+dur)
}
