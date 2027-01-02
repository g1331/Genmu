// Project the last few periods of the previous *recording* on its vibrating
// modes. Carry only what survives fingertip damping, never a second full voice.
import { clamp } from '../shared/utils.js';
import { decode } from '../audio/decode.js';
import { sourceStart, takeEnergy } from './pluck.js';

export function stringMemory(e,buf){
 const f=e.fx,q=f.repluck,x=buf.getChannelData(0),sr=buf.sampleRate
 const offset=sourceStart(buf,q.lead,q.rate),step=q.rate*sr/24000
 const at=(offset+q.rate*(q.elapsed-q.catchTime))*sr
 const count=Math.floor(2.3*24000/q.hz)
 const power=takeEnergy(buf,offset,q.rate,clamp(q.elapsed-.012,.053,.175))
 const modes=[]
 const relative=clamp(q.strength/Math.max(.002,f.target),.05,1.75)
 for(let h=1;h<=5;h++){
  let re=0,im=0,om=2*Math.PI*q.hz*h/24000
  for(let i=1;i<=count;i++){
   const a=at-i*step,j=Math.floor(a)
   if(j<0||j+1>=x.length)continue
   const z=(x[j]+(x[j+1]-x[j])*(a-j))*(1-Math.cos(i*2*Math.PI/count))
   re+=z*Math.cos(om*i);im+=z*Math.sin(om*i)
  }
  const decay=.66*Math.exp(-q.catchTime*(43+18*h))*(.84+.22*(f.edge??.42))
  const scale=relative*decay*2/(count*power)
  modes.push([re*scale,im*scale,q.hz*h])
 }
 return modes
}
export async function loadString(e){
 const [buf,prior]=await Promise.all([decode(e.id),decode(e.fx.repluck.id)])
 e.fx.memory=stringMemory(e,prior)
 return buf
}
export function releaseMemory(ctx,e,node,start,dur,gain){
 const f=e.fx
 if(!f.memory)return
 const sr=24000,n=Math.min(Math.floor(.138*sr),Math.floor(dur*sr))
 if(n<20)return
 const buf=ctx.createBuffer(1,n,sr),x=buf.getChannelData(0)
 const a=Math.min(.28,f.target/Math.max(gain,.0001))
 for(const [re,im,hz] of f.memory){
  const w=2*Math.PI*hz/sr
  let p=re,v=im,c=Math.cos(w)*Math.exp(-(21+hz*.022)/sr),s=Math.sin(w)*Math.exp(-(21+hz*.022)/sr)
  for(let i=0;i<n;i++){
   x[i]+=a*p*Math.min(1,i/(.002*sr),(n-1-i)/(.009*sr))
   let q=p*c+v*s;v=v*c-p*s;p=q
  }
 }
 const src=ctx.createBufferSource()
 src.buffer=buf;src.connect(node);src.start(start)
}
export function pluckColour(ctx,e,output,start){
 const f=e.fx,hz=440*2**((e.midiOpen+e.f-69)/12)
 const top=ctx.createBiquadFilter(),mid=ctx.createBiquadFilter()
 top.type='highshelf';top.frequency.value=f.lowProjection?945:1760
 top.gain.setValueAtTime(f.tilt+1.7,start)
 top.gain.setTargetAtTime(f.tilt*.7,start+.012,.022)
 mid.type='peaking';mid.frequency.value=clamp(hz/f.pluckPoint,390,5400);mid.Q.value=1.45
 mid.gain.value=-1.8+1.25*f.variation
 top.connect(mid);mid.connect(output)
 return top
}

