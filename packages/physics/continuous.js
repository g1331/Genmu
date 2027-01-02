// A shared response over sounding pitch and vibrating length. No fret-indexed profiles.
import { SR } from './player.js';

export function continuousResponse(e,model){
 const pitch=Math.log2(440*2**((e.open+e.fret-69)/12)/440)
 const lengthLog=e.fret/12-.5
 const x=Math.max(-.65,Math.min(.65,.72*pitch+.28*lengthLog))
 const rows=model.weights.map(row=>row.map(([a,b,c])=>a+b*x+c*(x*x-.125)))
 return {attack:rows[0],decay:rows.slice(1)}
}
export function airGesture(e,index,model){
 const response=continuousResponse(e,model)
 // Contact variations are sampled together, preserving correlations across partials.
 const choice=model.gestures[(index*7+Math.round(e.v))%model.gestures.length]
 const hz=440*2**((e.open+e.fret-69)/12)
 const stopRatio=2**(e.fret/12)
 const offset=choice.colour[2]*.009
 // A travelling release excites adjacent modes unequally. Allow the
 // finger's width and displacement to move the spectral minima together.
 const point=(.14+offset)*stopRatio
 const times=[0,35,80,150,250,400,600,850,1100,1400]
 for(let j=0;j<12;j++){
  const h=j+1,khz=h*hz/1000
  const drive=Math.hypot(Math.sin(Math.PI*point*h),.23)
  const notch=h<3?0:Math.min(0,6*Math.log10(drive/.82))
  response.attack[j]+=choice.colour[j]+notch
  for(let k=0;k<times.length;k++){
   const t=times[k]/1000
   // Rapid loss of high partials at the contact, slower loss afterwards.
   const early=1-Math.exp(-t/.076)
   const relative=Math.max(0,khz-.8)
   const loss=Math.min(10,early*(relative*1.15+.12*Math.max(0,h-4)))
   response.decay[k][j]+=choice.motion[k][j]-loss
  }
 }
 response.attack.push(-4,-6,-8,-10)
 return {...e,response,contact:choice.noise.map(v=>2.6*v)}
}

// Offline energy prediction. Compensate the transfer function before exciting
// the string. No automatic gain control during sustain.
export function balancePlucks(events,probe,guarded=false){
 for(const e of events){
  const start=e.at+720,last=Math.min(e.end,e.at+5760,probe.length)
  let power=0
  for(let t=start;t<last;t++)power+=probe[t]*probe[t]
  const level=Math.sqrt(power/Math.max(1,last-start))
  const ratio=.062*e.g/Math.max(level,.001)
  e.excitation=Math.max(.38,Math.min(guarded?4.8:2.9,ratio**(guarded?.94:.86)))
 }
}
// Two low resonances from the air recordings. Accumulate bridge impulses,
// allowing a previous note's body response to ring through the next attack.
export function radiateBridge(samples,events,modes){
 for(const e of events){
  const hz=440*2**((e.open+e.fret-69)/12)
  const scale=.062*e.g*Math.min(1.1,(440/hz)**1.7)
  for(const [freq,tau,amp] of modes){
   const radius=Math.exp(-1/(tau*SR))
   const c=2*radius*Math.cos(2*Math.PI*freq/SR)
   let last=0,now=scale*amp*Math.sin(2*Math.PI*freq/SR)
   const end=Math.min(samples.length,e.at+Math.ceil(7*tau*SR))
   for(let t=e.at;t<end;t++){
    samples[t]+=now
    const next=c*now-radius*radius*last
    last=now;now=next
   }
  }
 }
 return samples
}
