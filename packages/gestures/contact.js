// One-sided normal contact at a fret, approximated by the first three modes.
// The pickup/mic waveform is only a proxy for transverse amplitude, not a
// direct measurement of string height. Ratios below are dimensionless.
import { clamp } from '../shared/utils.js';
import { getBank } from '../instrument/bank-provider.js';
import { readAt } from '../engine/slide.js';

export function contactWindows(e,level){
 const f=e.fx,s=e.s,mode=f.buzzMode||'off'
 if(!(level>0)||s>=6||e.mute||f.pitch!=null||f.dead||f.tapH||f.fullStop||f.glance||f.blocked||f.caught||f.bend||mode==='off')return []
 const dur=e.end-e.at,manual=mode!=='auto',amount=level*.01
 const v=e.velocity/94,wind=s/5,down=f.am?1.13:f.link==='hammer'?1.12:f.link==='pull'?.93:e.sweep?(f.up?.89:.97):1
 const scale=(e.f===0?.94:1)*(.785+.255*wind)*(1+.08*((f.edge??.53)-.5))
 const normal=Math.pow(v,1.35)*scale*down
 let segments=[]
 function windowAt(t,until,fretted,ratio,kind){
  let bias=1+.04*Math.sin(1.73*fretted+.73*s)
  let amp=manual?(mode==='grit'?1.59:1.26)*clamp(.62+.39*v,.94,1.12):normal*ratio*bias
  const travel=kind==='slide'
  let limit=manual?.934:(1.14-.53*amount)*(travel?.86:kind==='lift'?.68:1)
  if(fretted+e.capo>=24||fretted<0||amp<limit*.96||until-t<.012)return
  let hz=440*2**((e.midiOpen+fretted-69)/12)
  if(hz>1450||hz<22)return
  segments.push({t,duration:Math.min(until-t,kind==='start'?.195:travel?.081:.042),hz,amp,limit,kind,
    gain:(manual?(mode==='grit'?1.15:.94):1.23)*Math.pow(amount/.36,.78),wind,fret:fretted})
 }
 // The moving finger already changes the pitch and loses energy at each wire.
 // Allow a short loose contact only as pressure is restored on landing.
 let first=e.path?.[0]
 windowAt(.001,first?first.begin:dur,e.f,1,'start')
 if(e.path)for(let [j,k] of e.path.entries()){
  if(e.fx.exit&&j===e.path.length-1)continue
  let landed=k.at+.002,next=e.path[j+1]?.begin??dur
  windowAt(landed,next,e.f+k.from+k.step,1.155+.032*Math.min(6,Math.abs(k.step)),'slide')
 }
 if(!first&&e.f>0&&dur>.21&&dur<.85&&['lift','grip'].includes(e.damp)&&!manual){
  windowAt(dur-.027,dur,e.f,1.23*Math.exp(-.68*dur),'lift')
 }
 return segments
}
export function fretPulse(ctx,e,buf,offset){
 const bank=getBank()
 const sr=ctx.sampleRate,x=buf.getChannelData(0),windows=contactWindows(e,e.buzz)
 if(!windows.length)return
 let depth=Math.max(.004,bank[e.id][2]),pieces=[]
 for(let w of windows){
  const {hz,amp,limit,wind,fret,kind}=w,period=sr/hz,n=Math.ceil(sr*w.duration)
  const base=(offset+w.t)*buf.sampleRate,inc=buf.sampleRate/sr*(e.path?1:2**(e.detune/1200))
  const angle=2*Math.PI/period,slope=1/(.088+.167*wind)*(kind==='slide'?2.3:kind==='lift'?3:1)
  let old=0,charge=1,edge=0,last=-period,contacts=[],slide=kind==='slide'
  let phi=.67+.58*Math.sin(fret*1.32+e.s*.88),a=0
  for(let i=0;i<n;i++){
   const t=i/sr,p=angle*i
   const sample=readAt(x,base+i*inc)/depth
   a+=.09*(Math.abs(sample)-a)
   const wobble=.13*Math.sin(2.001*p+phi)*Math.exp(-18*t)+.081*Math.sin(3.006*p-.78)*Math.exp(-25*t)
   let drive=amp*charge*Math.exp(-slope*t)*(.92+.13*Math.min(a,1.5))
   const height=drive*(Math.sin(p-.58+.45*(1-wind))+wobble+.025*clamp(sample,-2.8,2.8))
   // Only a transition into contact transfers an impulse. Collision reduces
   // subsequent excursions and the strength of the source below.
   if(height>limit&&old<=limit&&i-last>period*.61){
    let impulse=clamp((height-old)/angle,.07,1.5)*.27+Math.sqrt(Math.max(0,drive-limit)+.008)*.87
    let power=Math.min(1.12,impulse)*(slide?.76:kind==='lift'?.26:1)
    contacts.push([i,power])
    charge*=1-.045*power
    edge+=power*power
    last=i
   }
   old=height
   if(drive<limit*.66&&i>period)break
  }
  if(!contacts.length)continue
  let signal=ctx.createBuffer(1,n,sr),y=signal.getChannelData(0)
  // Each impulse excites a short, damped bridge and wire response. Its
  // spectrum changes with contact point, string length and local velocity.
  for(let [j,[i,power]] of contacts.entries()){
   const shift=1+.064*Math.sin((fret+2)*1.41+j*.8)
   const peak=Math.round((2570+wind*480)/hz)
   const modes=[[hz*(peak+.17)*shift,.0022+.00075*wind,.52],
    [(3940+fret*27-270*wind)*shift,.00148,-.66],
    [(5820+e.s*156)*shift,.00072,.46],[1500+hz*.83,.0029,.31]]
   for(let [freq,tau,gain] of modes){
    let d=Math.exp(-1/(tau*sr)),coef=2*d*Math.cos(2*Math.PI*freq/sr),dec=d*d
    let b=0,c=gain*depth*w.gain*power*1.34*Math.sin(2*Math.PI*freq/sr)
    for(let z=i;z<Math.min(n,i+Math.ceil(sr*tau*6));z++){
     y[z]+=c
     let y1=coef*c-dec*b;b=c;c=y1
    }
   }
  }
  for(let k=1;k<=Math.min(n,Math.ceil(sr*.002));k++)y[n-k]*=(k-1)/(sr*.002)
  pieces.push({signal,t:w.t,hits:contacts.length,first:contacts[0][0]/sr,last:contacts.at(-1)[0]/sr,
    loss:Math.min(.115,.017*edge*Math.min(w.gain,1.3)),kind})
 }
 return pieces.length?pieces:null
}
export function attachFretContact(ctx,env,pan,e,buf,start,offset){
 let pieces=fretPulse(ctx,e,buf,offset)
 if(!pieces){env.connect(pan);return}
 const coupling=ctx.createGain()
 env.connect(coupling);coupling.connect(pan)
 let level=1
 for(let part of pieces){
  const tap=ctx.createBufferSource()
  tap.buffer=part.signal;tap.connect(env);tap.start(start+part.t)
  let t=start+part.t+part.first
  coupling.gain.setValueAtTime(level,t)
  level*=1-part.loss
  coupling.gain.linearRampToValueAtTime(level,t+Math.min(.013,part.last-part.first+.003))
 }
}
