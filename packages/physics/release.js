// Extend only the stationary part of a short microphone take. Select a
// phase-aligned lag from the take itself, well before its baked-in fade.
const trebleTails=new WeakMap()
function sustainedTake(ctx,e,buf,duration){
 const rate=2**(e.detune/1200)
 if(!e.sixBody||!e.fx.airTake||e.s>2||!modalPluck(e)||buf.duration<.45||
    duration*rate<buf.duration*.76||buf.duration>2)return buf
 if(trebleTails.has(buf))return trebleTails.get(buf)
 const sr=buf.sampleRate,x=buf.getChannelData(0),end=Math.floor(buf.length*.77)
 const span=Math.floor(.056*sr),begin=end-span
 const hz=440*2**((e.midiOpen+e.f-69)/12)/rate
 const period=sr/hz
 let best=.84,lag=0,loss=0
 for(let d=Math.round(sr*.146-period);d<=sr*.146+period;d++){
  let a=0,b=0,c=0
  for(let i=begin;i<end;i+=3){
   a+=x[i]*x[i];b+=x[i-d]*x[i-d];c+=x[i]*x[i-d]
  }
  const corr=c/Math.sqrt(a*b+1e-16)
  if(corr>best&&a>1e-6){
   best=corr;lag=d;loss=clamp(.5*Math.log(b/a)*sr/d,.98,2.6)
  }
 }
 if(!lag)return buf
 const tail=ctx.createBuffer(buf.numberOfChannels,Math.floor(sr*6),sr)
 for(let ch=0;ch<buf.numberOfChannels;ch++){
  const y=tail.getChannelData(ch)
  y.set(buf.getChannelData(ch).subarray(0,end))
  const decay=Math.exp(-loss*lag/sr)
  for(let i=begin;i<y.length;i++){
   const blend=i>=end?1:.5-.5*Math.cos(Math.PI*(i-begin)/span)
   y[i]+=blend*(decay*y[i-lag]-y[i])
  }
 }
 trebleTails.set(buf,tail)
 return tail
}
// Preserve the recorded release. Dissipation is different along and across
// the soundboard. Let each band change colour without bending the pitch.
function releasedTreble(ctx,e,output,t,hz,node){
 const f=e.fx,art=f.octaveNode
 const edge=clamp(f.edge??.46,0,1),hard=clamp((e.velocity-68)/40,-.65,1)
 const position=f.pluckPoint??.17
 const phase=(e.beat*7.83+e.s*.67+position*15)
 // Two decay slopes stand in for the two transverse directions.
 // Vary partial energy only. No vibrato or pitch ramp is applied.
 const level=ctx.createGain()
 // A fretted octave is held by two contacts until the touching finger
 // clears the string. Delay full radiation without prolonging the attack.
 const initial=node?(art?.58+.12*f.nodeTouch:.91):1.02
 // A touched octave keeps vibrating after the touching finger lifts.
 // Shorten the bright contact, without taking the sustained pitch with it.
 const residual=node?(art?.93:.72):.83
 const fast=node?(art?.045+.035*f.nodeTouch:.095):.075
 const depth=node?.045:.04
 const rate=(.9+hz*.00165)*(1+.13*Math.sin(phase))
 const shape=new Float32Array(72)
 for(let i=0;i<shape.length;i++){
  const u=i/(shape.length-1),time=u*1.45
  const loss=residual+(initial-residual)*Math.exp(-time/fast)
  const exchange=1-depth*(1-Math.exp(-time/.052))*Math.exp(-time*1.45)*Math.sin(2*Math.PI*rate*time)
  shape[i]=loss*exchange
 }
 level.gain.setValueCurveAtTime(shape,t,1.45)
 level.connect(output)
 let head=level
 function band(type,freq,Q,a,b,c,tau){
  const filter=ctx.createBiquadFilter()
  filter.type=type
  filter.frequency.value=clamp(freq,80,11000)
  filter.Q.value=Q
  filter.gain.setValueAtTime(a,t)
  filter.gain.setTargetAtTime(b,t+.009,tau)
  filter.gain.setTargetAtTime(c,t+.112+.03*Math.sin(phase),.115)
  filter.connect(head);head=filter
 }
 if(node){
  // Contact suppresses short wavelengths first. The fundamental of the
  // sounding harmonic radiates quickly, with a quieter residual tail.
  band('highshelf',hz*1.5,.7,art?-3:-8,art?-3:1.6,art?-4:1,.023)
  band('peaking',hz,4,-1,art?-.45:-3.8,art?-.6:-2.8,.052)
  // The touching finger damps short waves before lifting. Keep the
  // broadband contact, but take the hard third partial out of its ring.
  if(art){
   const width=1.22-.45*f.nodeTouch
   band('peaking',hz*3,4,-5*width,-10*width,-6*width,.017)
   band('peaking',hz*2,4,-4*width,-3*width,0,.048)
  }
  band('peaking',hz*2.02,3,-2,art?-1.6:4.9,1.6*Math.cos(phase),.045)
 }else{
  band('highshelf',hz*3.3,.7,-1+2*(edge-.45),4.2+hard,5.6+hard,.025)
  // With a rigid nut the finger loss at the stopped end is absent.
  // Keep the first mode and let the third radiate instead of promoting
  // the octave across the entire low end of the treble register.
  if(!e.f){
   band('peaking',hz,3,0,.65,1,.04)
   band('peaking',hz*3,3,1,4.8,4,.032)
   return head
  }
  const mobility=clamp((515-hz)/190,0,1)
  band('peaking',hz,3,.3,-1.8-3.6*mobility,-2.4-2.7*mobility,.041)
  band('peaking',hz*2.05,2.8,1,1.25+4.3*mobility+1.4*Math.cos(phase),.65+2.4*mobility,.04)
  band('peaking',hz/position,2,-1.6,1.25,2*Math.sin(phase),.058)
 }
 return head
}

// Track a broad energy window in source time, including written sustain
// support. Reduce a second swell, never amplify a trough or pump the bus.
function passiveTail(ctx,output,buf,start,dur,offset,rate,support,until){
 const data=buf.getChannelData(0),sr=buf.sampleRate,step=.04
 const end=Math.min(dur,(buf.duration-offset)/rate)
 let floor=Infinity,cut=0,trim
 for(let t=.16;t+.05<end;t+=step){
  const a=Math.round((offset+(t-.05)*rate)*sr),b=Math.round((offset+(t+.05)*rate)*sr)
  let power=0
  for(let i=a;i<b;i+=2)power+=data[i]*data[i]
  const gain=support?clamp((t-.105)/(until-.105),0,1)*support:0
  const db=10*Math.log10(2*power/(b-a)+1e-12)+gain
  if(db < -65)break
  floor=Math.min(floor,db)
  const next=clamp(1.45*(db-floor-.38),cut,Math.min(7.5,cut+1.3))
  if(next<=cut)continue
  if(!trim){
   trim=ctx.createGain()
   trim.connect(output)
  }
  trim.gain.setValueAtTime(10**(-cut/20),start+t-step)
  trim.gain.exponentialRampToValueAtTime(10**(-next/20),start+t)
  cut=next
 }
 return trim||output
}
