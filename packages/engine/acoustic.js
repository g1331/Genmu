// The hand rests on the string. A pitched palm mute has its own recording,
// separate from a stopped X, a slap or a palm strike on the soundboard.
import { clamp } from '../shared/utils.js';
import { random } from '../score/clock.js';
import { std } from '../score/model.js';
import { getBank } from '../instrument/bank-provider.js';

export function palmTake(e,prev,resolver=null){
 const bank=getBank()
 const f=e.fx,s=e.s,base=clamp(e.f+(e.f?e.capo:0),0,20)
 const k='mu_'+s+'_'+base+'_'
 const r=random((Math.round(e.beat*5519)+s*3593+e.f*719+39)>>>0)
 let i=1+Math.floor(3*r())
 if(k+i===prev?.id)i=i%3+1
 let id=k+i
 if(resolver&&!resolver.isSelectable(bank,id)){
  const alt=[1,2,3].find(al=>resolver.isSelectable(bank,k+al))
  if(!alt)return
  id=k+alt
 }
 const m=bank[id],shift=e.midiOpen+e.f-std[s]-base
 if(!m||Math.abs(shift)>8)return
 const cents=clamp(e.detune-Math.round(e.detune/100)*100+clamp(bank[e.id][3],-30,30)*.79,-3.2,3.2)
 f.palmSample=true
 const contact=clamp(1-f.pressure*.87-.33*f.pickEdge,.1,1)
 f.flex=contact
 f.palmTarget=.025*(e.velocity/76)**1.36*(s>3?1.11:s===3?.91:.81)*(e.sweep?.74:1)*(1-.15*f.pressure)
 e.id=id;e.detune=shift*100-m[3]+cents;e.delay=0
}
// Pressure acts over an area. A partial whose wavelength is short compared
// with the contact loses more energy before the fundamental is stopped.
export function softPalm(ctx,src,env,e,start,dur,onset){
 const f=e.fx,edge=f.pickEdge,p=f.pressure
 const hz=440*2**((e.midiOpen+e.f-69)/12)
 const lp=ctx.createBiquadFilter(),tip=ctx.createBiquadFilter()
 lp.type='lowpass';lp.Q.value=-3.4
 lp.frequency.setValueAtTime(Math.max(hz*2,3300+2900*edge-650*p),start)
 lp.frequency.setTargetAtTime(Math.max(hz*1.39,640+520*edge-340*p),start+.009,.014+.013*f.flex)
 tip.type='highshelf';tip.frequency.value=1280
 tip.gain.setValueAtTime(.2+6*(edge-.55)-1.8*p,start)
 tip.gain.setTargetAtTime(-3.4-3*p,start+.014,.031)
 src.connect(lp);lp.connect(tip);tip.connect(env)
 // Natural damping is already present. Pressure modifies that decay about
 // the measured medium-pressure performance instead of applying it twice.
 const hold=Math.max(onset,Math.min(dur*.55,.043))
 env.gain.setValueAtTime(e.gain,start+hold)
 env.gain.exponentialRampToValueAtTime(e.gain*Math.exp(-Math.max(-3.8,14*(p-.59))*(dur-hold)),start+dur)
}
export function micTake(e,prev,prevShort,seed,otherOrigin,resolver=null){
 const bank=getBank()
 const s=e.s,f=e.fx,note=e.midiOpen+e.f
 if(note<51||note>76||f.link||f.leftVoice)return
 const isOk=cid=>resolver?resolver.isSelectable(bank,cid):Boolean(bank[cid])
 const base=clamp(note-std[s],-5,20)
 const key='air_'+s+'_'+base+'_'
 const maxShift=6
 const ids=[1,2,3].filter(i=>isOk(key+i)&&Math.abs(bank[key+i][6][0]-note)<=maxShift)
 if(!ids.length)return
 const r=random(seed)
 const options=ids.map(i=>{
  const id=key+i,m=bank[id]
  const [p,origin]=m[6]
  const delta=note-p
  // A unison can use a shorter release margin when the other string
  // carries the decay. Never prefer a clipped note to a repeated take.
  const margin=otherOrigin==null?.057:.018
  const short=m[5]*2**(-delta/12)<Math.min(2.6,e.end-e.at+margin)
  // Different string banks can point to the same microphone recording.
  // Avoid a delayed copy of that waveform on a simultaneous unison.
  const cost=(otherOrigin===origin?10:0)+(short?24:0)+Math.abs(delta)*.21+(prev?.fx.micOrigin===origin?6:0)+(prevShort===id?1.4:0)+r()
  return {id,m,origin,cost,delta,short}
 })
 // Slow unisons may outlast every alternative in the current bank.
 // Neighbouring keys can include longer cuts of a different take.
 if(otherOrigin!=null&&options.every(o=>o.origin===otherOrigin||o.short)){
  for(const offset of [-1,1,-2,2]){
   for(let i=1;i<=3;i++){
    const id='air_'+s+'_'+(base+offset)+'_'+i,m=isOk(id)?bank[id]:null
    if(!m)continue
    const [p,origin]=m[6],delta=note-p
    if(origin===otherOrigin||Math.abs(delta)>Math.min(2,maxShift))continue
    if(m[5]*2**(-delta/12)<Math.min(2.6,e.end-e.at+.018))continue
    const cost=2+Math.abs(delta)+.15*Math.abs(offset)+(prev?.fx.micOrigin===origin?3:0)
    options.push({id,m,origin,delta,cost})
   }
  }
 }
 const {m,id,origin,delta}=options.sort((a,b)=>a.cost-b.cost)[0]
 const cents=e.detune+bank[e.id][3]
 f.micOrigin=origin;f.airTake=true
 // Differences in the actual first 0.14 s after the body filters and room.
 // Indexed by microphone take, independent of score, tempo or key.
 const trimDb={16:-.43,159:.52,123:-.34,35:-.22,37:.19}
 if(f.voiced)f.target*=10**((trimDb[origin]||0)/20)
 e.detune=delta*100-m[3]+clamp(cents-Math.round(cents/100)*100,-3.5,3.5)
 e.id=id
}
// One pressure input drives short soundboard modes and two sets of early
// reflections. Both survive the instant at which the finger stops the string.
// A single shared impulse keeps this path identical in playback and export.
export function airPath(ctx,output,room){
 const src=ctx.createGain(),mix=ctx.createGain(),conv=ctx.createConvolver(),sr=ctx.sampleRate
 const ir=ctx.createBuffer(2,Math.ceil(sr*.33),sr)
 const rand=random(14482)
 for(let j=0;j<2;j++){
  const x=ir.getChannelData(j)
  let brown=0
  for(let i=0;i<x.length;i++){
   const t=i/sr
   brown=.73*brown+.27*(2*rand()-1)
   if(t>.012)x[i]=brown*.014*Math.exp(-13*t)*Math.sqrt(room/37)
  }
  for(const [k,hz] of [99,186,212,282,368,475,642,836,1209].entries()){
   const w=2*Math.PI*hz/sr,decay=[21,22,26,38,48,54,62,89,113][k]
   const loss=Math.exp(-decay/sr),c=Math.cos(w)*loss,s=Math.sin(w)*loss
   let a=0,b=[.09,.28,.26,.15,.19,.15,.17,.23,.18][k]*2*decay/sr*(k%2?-1:1)
   const off=Math.floor(sr*(.00057+j*.00007))
   for(let i=off;i<x.length;i++){
    x[i]+=a
    const v=c*a+s*b;b=c*b-s*a;a=v
   }
  }
  for(const [t,y] of [[.0031,.103],[.0073,-.079],[.0142,.062],[.0224,.049],[.032,-.048],[.053,.043],[.074,.031]]){
   const off=Math.round(sr*(t+(j-.5)*(.0006+t*.039)))
   for(let i=0;i<9;i++)x[i+off]+=y*.315*Math.exp(-i*.33)*Math.sqrt(room/37)
  }
 }
 conv.normalize=false;conv.buffer=ir
 const low=ctx.createBiquadFilter()
 low.type='lowpass';low.frequency.value=4200;low.Q.value=-1
 src.connect(low);low.connect(conv);conv.connect(mix);mix.gain.value=.84;mix.connect(output)
 return src
}
