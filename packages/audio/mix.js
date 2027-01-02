import { clamp } from '../shared/utils.js';
import { random } from '../score/clock.js';
import { isWood228, wood228Bus } from '../engine/wood228.js';
import { bridgeResponse } from '../engine/harmonics.js';
import { airPath } from '../engine/acoustic.js';

export function bus(ctx,p,master=true,destination=ctx.destination,enableMeters=false){
 if(typeof isWood228==='function'&&isWood228(p))return wood228Bus(ctx,p,master,destination,enableMeters)
 let input=ctx.createGain(),tone=ctx.createBiquadFilter(),conv=ctx.createConvolver(),wet=ctx.createGain(),lim=ctx.createDynamicsCompressor(),out=ctx.createGain()
 let body=ctx.createBiquadFilter(),edge=ctx.createBiquadFilter()
 body.type='peaking';body.frequency.value=263;body.Q.value=1.05;body.gain.value=-1.0
 edge.type='peaking';edge.frequency.value=1470;edge.Q.value=.86;edge.gain.value=.25
 tone.type='highshelf';tone.frequency.value=2460;tone.gain.value=(p.tone-50)*.21
 bridgeResponse(ctx,input,body);body.connect(edge);edge.connect(tone);tone.connect(lim)
 const roomLow=ctx.createBiquadFilter(),roomHigh=ctx.createBiquadFilter()
 roomLow.type='highpass';roomLow.frequency.value=154;roomLow.Q.value=.58
 roomHigh.type='lowpass';roomHigh.frequency.value=7800;roomHigh.Q.value=.6
 tone.connect(roomLow);roomLow.connect(roomHigh);roomHigh.connect(conv);conv.connect(wet);wet.connect(lim)
 let r=random(182),ir=ctx.createBuffer(2,Math.round(ctx.sampleRate*1.24),ctx.sampleRate)
 for(let ch=0;ch<2;ch++){
  let a=ir.getChannelData(ch),prev=0
  for(let i=440;i<a.length;i++){let t=i/ctx.sampleRate;prev=prev*.72+(r()-.5)*.28;a[i]=prev*Math.exp(-7.3*t)}
  for(let t of [.006,.011,.016,.028,.044,.075,.10]){
   let i=Math.round(t*ctx.sampleRate),amp=1.5*Math.exp(-19*t)
   a[i]+=amp;a[i+1]+=.62*amp
  }
  for(let t of [.019,.025,.037,.061])a[Math.floor((t+r()*.005)*ctx.sampleRate)]+=1.55
 }
 // An early reflection and dense, shared decay. Avoid the disconnect
 // between hard-muted close mic notes without leaving dry notes ringing.
 const a=ir.getChannelData(0),right=ir.getChannelData(1)
 for(let i=0;i<right.length;i++){
   let left=a[i],r=right[i],common=.57*(left+r)
   a[i]=common+.395*left;right[i]=common+.395*r
 }
 conv.buffer=ir;wet.gain.value=p.room*.0082
 lim.threshold.value=-18.4;lim.knee.value=10;lim.ratio.value=2.1;lim.attack.value=.005;lim.release.value=.052
 const phrasing=ctx.createGain()
 lim.connect(phrasing)
 if(master){
  // Raise quiet material after the compressor. Keep the transfer linear
  // below the knee and round only the tallest transient peaks.
  const ceiling=ctx.createWaveShaper()
  ceiling.curve=Float32Array.from({length:16385},(_,i)=>{
   const x=(i/8192-1)*2.4,a=Math.abs(x)
   return a<=.68?x:Math.sign(x)*(.68+.27*Math.tanh((a-.68)/.27))
  })
  phrasing.connect(ceiling);ceiling.connect(out)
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
 let hits=ctx.createGain();hits.gain.value=1;hits.connect(input)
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
  input,out,roomSend:roomLow,wet,tone,conv,hits,hitInput,tapTrack,trackAnalysers,phrasing,air:airPath(ctx,input,p.room??37),
  isWood228:false,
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
   tone.gain.setTargetAtTime((proj.tone-50)*.21,t,.015)
   wet.gain.setTargetAtTime(proj.room*.0082,t,.015)
  }
 }
}
// Preserve written changes in phrase dynamics after the shared compressor.
// Use the typical stroke per bar. A lone accent does not pump the whole mix.
export function phraseGain(p,tm,b,zero,from){
 const vol=b.phrasing.gain
 vol.cancelScheduledValues(0)
 if(b.isWood228){vol.setValueAtTime(1,zero+from);return}
 let medians
 if(Array.isArray(p.tracks)&&p.tracks.length>1){
  const hasSolo=p.tracks.some(tr=>tr.solo)
  const audible=p.tracks.filter(tr=>(hasSolo?!!tr.solo:!tr.mute)&&(tr.volume??85)>0)
  medians=Array.from({length:tm.bars.length},(_,i)=>{
   let strokes=[]
   for(const tr of audible){
    const bar=tr.bars?.[i]
    if(!bar?.cols)continue
    for(const c of Object.values(bar.cols))if(c.f.some(f=>f!==null))strokes.push(c.v)
   }
   strokes.sort((a,b)=>a-b)
   return strokes.length?strokes[Math.floor(strokes.length/2)]:0
  })
 }else{
  medians=p.bars.map(bar=>{
   let strokes=Object.values(bar.cols).filter(c=>c.f.some(f=>f!==null)).map(c=>c.v).sort((a,b)=>a-b)
   return strokes.length?strokes[Math.floor(strokes.length/2)]:0
  })
 }
 const base=Math.min(86,Math.max(0,...medians))
 let previous=1,begin=zero+from,started=false
 for(let [i,v] of medians.entries()){
  const t=zero+tm.bars[i].time
  let gain=v?10**(-Math.min(9,.070*Math.max(0,base-v))/20):previous
  if(t<=begin+.000001){previous=gain;continue}
  if(!started){vol.setValueAtTime(previous,begin);started=true}
  if(Math.abs(gain-previous)<.0001)continue
  let duration=Math.min(.125,(t-(zero+tm.bars[i-1].time))*.4)
  vol.setValueAtTime(previous,Math.max(begin,t-duration))
  vol.exponentialRampToValueAtTime(gain,t)
  previous=gain
 }
 if(!started)vol.setValueAtTime(previous,begin)
}
