// A phrase keeps the six-string bridge but replaces the first-string
// contact law. All time constants below are in seconds. Bits are for
// offline ablation: hand, boundary, colour and bridge respectively.
const continuous227=15
function movingFinger(e){
 const f=e.fx
 return e.s===0&&!e.mute&&!e.sweep&&!f.am&&!f.dead&&!f.node&&!f.natural&&
  !f.octaveNode&&!f.tapH&&!f.handTap&&!f.bend&&!f.fan&&!f.rake&&
  !f.caught&&!f.brush&&!f.blocked&&f.pitch==null&&f.pressure==null
}
function firstLane(events){
 let previous,travel=.5,stroke=0,lastUpper=-Infinity
 for(const e of events){
  if(e.s!==0){
   if((e.s===1||e.s===2)&&!e.mute&&!e.sweep&&!e.fx.dead)lastUpper=e.at
   continue
  }
  if(!movingFinger(e)){previous=null;continue}
  const f=e.fx,link=f.leftVoice,dt=previous?e.at-previous.at:Infinity
  // A string crossing continues the hand motion. Ignore fingers of the same chord.
  const across=e.at-lastUpper
  const interval=across>.035&&!link?Math.min(dt,across):dt
  const quick=clamp((.36-interval)/.24,0,1)
  const restart=!previous||dt>.47||previous.end<e.at-.09
  if(restart){travel=.5;stroke=0}
  if(!link)stroke++
  const nail=f.edge??.46
  const gap=previous?Math.abs(e.f-(previous.lastFret??previous.f)):0
  // Available finger travel shrinks on a rapid return. A hammer adds
  // normal velocity, a pull adds lateral displacement at the old stop.
  const excursion=link?(f.link==='pull'?.25+.08*Math.min(3,gap):.44):
    .58+.29*(1-quick)+.08*(stroke%2?1:-1)
  travel=.34*travel+.66*excursion
  const length=2**(-(e.f+e.capo)/12)
  // Residual velocity is carried through a chain. A lateral pull adds
  // fresh energy; a hammer primarily changes the length of the string.
  const inertia=previous?.live?.motion??1
  const pull=f.link==='pull'
  const impulse=(pull?.33:.20)*clamp(e.velocity/76,.38,1.25)
  const motion=link?Math.min(1,Math.hypot(inertia*Math.exp(-1.48*dt),impulse)):1
  e.live={quick,travel,length,nail,stroke,linked:!!link,motion}
  if(continuous227&1){
   if(!f.force&&!f.accent){
    const after=previous?.fx.leftVoice
    const stress=link?(f.link==='pull'?.34:.12):after?.42:stroke%2?.64:-.68
    const level=e.roleDb||0
    // Interdependent fingers share momentum. Avoid stacking a second
    // accent on top of an existing role accent at short intervals.
    e.roleDb=level*(1-quick*(link?.66:.44))+quick*stress
   }
   if(previous&&previous.damp==='replace'&&!link&&dt>.045){
    if(previous.live&&!previous.path&&!previous.fx.force){
     // The next finger takes up the string before releasing it again.
     // A stronger following stroke needs extra excursion and preparation.
     const prep=clamp((e.velocity-60)/32,0,1)
     const repeat=gap===0?1:clamp(.51+gap*.18,.5,1)
     const liftGap=previous.fx.len&&previous.fx.hold!=='hold'&&!previous.fx.writtenRing?
      clamp(e.at-previous.notatedEnd,0,.08):0
     previous.live.seat=Math.min(.48*dt,liftGap*.9+(.016+.063*prep+.038*clamp((dt-.3)/.3,0,1))*repeat*(previous.live.linked?.55:1))
    }
    previous.fx.catchTime=Math.min(.024,.012+.008*(1-quick)+.003*(1-nail))
   }
  }
  if(link&&previous?.live&&dt<.32){
   // The pick and its left-hand destination belong to one gesture.
   const drive=clamp((.32-dt)/.16,0,1)
   if(e.linkRecovery){
    const soft=clamp((73-e.velocity)/28,0,1)
    e.gain*=e.linkRecovery**((.16+.84*soft)*Math.min(1,drive*3))
   }
   // A short chain is one stroke. Do not accent its start and
   // attenuate its destination again after computing carried energy.
   if(!f.force&&!f.accent&&f.fastContact){
    if(!previous.fx.leftVoice&&!previous.fx.force&&!previous.fx.accent)
     previous.roleDb-=Math.min(2.8*f.fastContact,Math.max(0,previous.roleDb))
    e.roleDb+=(pull?1.2:3.4)*f.fastContact
   }
   previous.live.running=Math.max(previous.live.running||0,drive)
   e.live.running=drive
  }else if(previous?.live?.running&&!restart&&previous.f!==e.f&&!e.path){
   e.live.running=previous.live.running*.74*quick
  }
  pickHead(e,previous)
  const dtNote=e.end-e.at
  // A short stopped note has a finite interval of declining fret pressure.
  // Linked and sustained notes keep their own release behavior.
  if(e.live.head&&!link&&!f.accent&&!f.force&&e.damp!=='link'){
   const compact=clamp((.53-dtNote)/.24,0,1)
   e.roleDb+=clamp((e.velocity-89)/21,0,1)*2.2
   const soft=clamp((86-e.velocity)/26,0,1)
   const touch=compact*soft*.38
   e.roleDb+=clamp((e.velocity-76)*.091,-2.4,2.1)*compact
   e.roleDb-=touch*(1.1+1.9*soft)
  }
  if(link&&(previous?.path||previous?.live?.head||previous?.fx.leftVoice))priorLink.set(e,previous)
  previous=e
 }
}
// Project the two quadratures of the old speaking length onto the new
// sine basis over the common interval. Unit-normalized overlap is a
// contraction. Missing modes and the muted section dissipate energy.
function changeLength(q,v,ratio,n){
 const x=q.slice(0,n),y=v.slice(0,n)
 const common=Math.min(1,ratio)
 const sinc=z=>Math.abs(z)<1e-7?1:Math.sin(Math.PI*z)/(Math.PI*z)
 for(let i=0;i<n;i++){
  let a=0,b=0
  for(let j=0;j<n;j++){
   const u=(i+1)*common/ratio,w=(j+1)*common
   const c=common/Math.sqrt(ratio)*(sinc(u-w)-sinc(u+w))
   a+=c*x[j];b+=c*y[j]
  }
  q[i]=a;v[i]=b
 }
}
function movingResponse(ctx,e,out,start){
 const {length,nail,travel,quick,linked}=e.live
 const hz=440*2**((e.midiOpen+e.f-69)/12)
 const short=clamp((1-length)*1.65,0,1)
 const edge=ctx.createBiquadFilter(),body=ctx.createBiquadFilter()
 edge.type='highshelf';edge.frequency.value=Math.min(4200,Math.max(1700,3.2*hz))
 // Shorter strings put the third and fourth partials near the bridge
 // presence band. Keep the initial nail transient separate from their decay.
 const openness=clamp(.62+.8*(nail-.38),.22,1)
 const bright=(nail-.5)*5+3.4*(travel-.55)+clamp((e.velocity-74)*.075,-2,2)
 const pressure=linked?(e.fx.leftVoice.carry??e.live.motion):1
 const head=e.live.head
 const reach=clamp(1.8*(travel-.46),0,1)
 const pressureDb=clamp((e.velocity-72)*.05,-.9,1.2)
 const lift=linked?1.9+pressure+clamp((72-e.velocity)*.17,-1,4)*e.live.motion:head?pressureDb-1.1-2*short+2*reach+bright-quick*short*2.5:1+bright
 const belly=ctx.createBiquadFilter()
 belly.type='peaking';belly.frequency.value=hz
 const bite=short*(linked?.65:head?0:1.6)
 // Restore the fundamental relative to the upper partials in rapid
 // position changes. Pair this with broadband attenuation below.
 const crown=clamp((hz-445)/175,0,1)*(e.live.running||0)*(linked?1-.39*e.live.motion:1)
 const balance=e.fx.vib?0:(e.live.balance||0)*(1-crown*.66)
 const core=crown*(linked?8:11)+balance
 belly.Q.value=2.1+.9*crown
 // Correct an underrepresented first mode during the attack only.
 const bodyFit=head&&e.damp!=='link'?clamp(balance*.67,-3.4,7):0
 belly.gain.setValueAtTime(-bite+(head?.3:1)*core+bodyFit,start)
 belly.gain.setTargetAtTime(-.45*bite+core,start+.035,.047)
 belly.gain.setTargetAtTime(-.24*bite+.77*core,start+.12,.107)
 const focus=ctx.createBiquadFilter()
 focus.type='peaking';focus.Q.value=.96
 focus.frequency.value=clamp(3.45*hz,1540,3300)
 focus.gain.setValueAtTime(head?-5+4*reach:linked?-.7:1.6,start)
 focus.gain.setTargetAtTime(head?-4*short+4*reach:(linked?-1:2.8)+2.1*short,start+.006,.013)
 focus.gain.setTargetAtTime(1.9*openness,start+.048+.042*travel,.065)
 focus.gain.setTargetAtTime(-1.7,start+.28,.16)
 const release=ctx.createGain()
 // The energy of a left-hand note depends on the preceding vibration.
 // For a rapid change the fingertip still couples to a moving string.
 const hammer=e.fx.link==='hammer'
 const loss=linked?Math.max(.07,e.live.motion**(hammer?.86:1.12))*(hammer?1.12:1):
  head?.78+.18*reach:.97
 const residual=linked?clamp((.52-e.live.motion)*4,0,1):0
 const level=10**(((head&&e.damp!=='link'?.17*(e.live.excess||0):0)-.13*bodyFit+(linked?1.3*e.live.motion:0)-(linked?6.7:5.5)*crown-.29*balance+residual*(hammer?2.7:1))/20)
 release.gain.setValueAtTime(loss*level,start)
 let remaining=level*loss*(1-.08*quick-.09*short)
 release.gain.setTargetAtTime(remaining,start+.031,.064)
 if(linked){
  const contact=hammer?.62+.31*pressure:.78+.16*pressure
  remaining=Math.min(remaining,loss*contact)
  release.gain.setTargetAtTime(remaining,start+.10,.12)
 }
 if(e.path&&!e.fx.entry&&e.path[0].begin>.11){
  // The slide inherits the amplitude at departure, including the pick decay.
  remaining*=.83
  release.gain.setTargetAtTime(remaining,start+.037,.054)
 }
 if(e.path)for(const [index,p] of e.path.entries()){
  // A slide consumes energy at each crossing, including on the last fret.
  const speed=clamp(.028*Math.abs(p.step)/Math.max(.03,p.at-p.begin),.35,1.4)
  // Travelling toward the nut exposes a formerly stopped, nearly
  // stationary length. Moving toward the bridge shortens the active part.
  const distance=Math.min(7,Math.abs(p.step))
  remaining*=Math.exp(-((p.step<0?.07:.01)+.02*speed)*distance)
  release.gain.setTargetAtTime(remaining,start+p.at,.031)
  const a=start+p.begin,b=start+p.at
  // A travelling fingertip absorbs the high modes. Keep the fundamental
  // continuous when the stopped length settles at a new fret.
  const friction=clamp(distance/3,.2,1)*(p.step<0?1:.45)
  const stopHz=hz*2**((p.from+p.step)/12)
  const air=ctx.createBiquadFilter()
  air.type='highshelf';air.frequency.value=stopHz*1.58
  air.gain.setValueAtTime(0,a)
  air.gain.linearRampToValueAtTime((p.step<0?-18:-10)*friction,b)
  const next=e.path[index+1]
  if(!next||start+next.begin>b+.22)air.gain.setTargetAtTime((p.step<0?-14:-8)*friction,b+.22,.19)
  if(next)air.gain.setTargetAtTime(0,start+next.begin,.008)
  air.connect(out);out=air
  for(const [filter,scale] of [[focus,3.45],[body,2],[belly,1]]){
   filter.frequency.setValueAtTime(hz*scale*2**(p.from/12),a)
   filter.frequency.exponentialRampToValueAtTime(hz*scale*2**((p.from+p.step)/12),b)
  }
 }
 if((head||e.fx.airTake&&e.f>2&&!linked)&&!e.fx.force&&e.end-e.at>.09){
  const span=e.end-e.at
  const drop=clamp((span-.09)/.16,0,1)*(e.damp==='link'?.2:1)
  const settled=remaining*(e.live.head&&!linked?.98:1)*10**(-drop*(head?.17+.038*short-.014*bodyFit:.112))
  release.gain.setTargetAtTime(settled,start+.036,.041)
  if(e.damp==='replace'||e.damp==='lift'){
   const stop=Math.min(.085,.34*span)*(e.live.seat?.83:1)
   release.gain.setTargetAtTime(0,start+span-stop,stop*.36)
  }
 }
 if(e.live.seat){
  const touch=ctx.createGain()
  touch.gain.setTargetAtTime(.025,start+Math.max(.009,e.end-e.at-e.live.seat),e.live.seat*.19)
  touch.connect(out);out=touch
 }
 const vibrato=ctx.createGain()
 if(linked){
  // Under low pressure the pad damps short wavelengths first.
  const soft=clamp((72-e.velocity)/30,0,1)
  const pad=ctx.createBiquadFilter()
  // A hammer seats the pad. A pull releases the edge of the fingertip
  // sideways and can restore upper modes even after a weak previous note.
  const lateral=hammer?0:soft*(1-e.live.motion)
  pad.type='highshelf';pad.frequency.value=hz*(hammer?2.4:3.25)
  pad.gain.setValueAtTime(-soft*9+12*lateral,start)
  pad.gain.setTargetAtTime((hammer?-12:-3)*soft+10*lateral,start+.038,.055)
  pad.connect(out);out=pad
 }
 if(e.fx.vib||e.tailVib)for(const [t,c] of vibPoints(e,e.end-e.at)){
  // The finger pad dissipates a little more at each pressure crest.
  vibrato.gain.setTargetAtTime(1-.006*Math.abs(c),start+t,.014)
 }
 if(e.live.excess){
  const damping=ctx.createBiquadFilter()
  damping.type='highshelf';damping.frequency.value=Math.max(2500,6.1*hz)
  damping.gain.setValueAtTime(-e.live.excess*.84,start)
  damping.gain.setTargetAtTime(-e.live.excess,start+.012,.017)
  damping.gain.setTargetAtTime(0,start+.15,.075)
  damping.connect(out);out=damping
 }
 edge.gain.setValueAtTime(lift,start)
 // Both source banks already lose upper partials during sustain.
 // Compensate the downstream shelf only on a freely sounding treble.
 const sustain=(head?pressureDb*.53+clamp((hz-475)/90,0,1)*2.8:0)+openness*(linked?6:e.path?5.9:3.2)-quick*short*(linked?3:5)
 edge.gain.setTargetAtTime((linked?-1.8:.4)+bright*.58+sustain,start+.014,.035)
 edge.gain.setTargetAtTime(sustain+1.2+bright*.35,start+.089,.09)
 edge.gain.setTargetAtTime(-1.5+bright*.35,start+.32,.24)
 body.type='peaking';body.Q.value=1.7;body.frequency.value=Math.min(7900,2*hz)
 body.gain.setValueAtTime(-.6+travel,start)
 body.gain.setTargetAtTime(1.5+1.6*short-.8*quick,start+.016,.023)
 body.gain.setTargetAtTime(-1.9,start+.09,.14)
 edge.connect(belly);belly.connect(body);body.connect(focus);focus.connect(release);release.connect(vibrato);vibrato.connect(out)
 return edge
}
// Only a picked note can use a recorded attack. Read both sources at
// playing pitch, align in the overlap and keep just one sustained voice.
let heads227
function contactHeads227(){
 return heads227??=Object.keys(bank).filter(k=>k.startsWith('steelHead_'))
}
function pickHead(e,previous){
 if(!(continuous227&4)||!e.fx.voiced||e.path||e.fx.leftVoice||e.fx.entry)return
 const pitch=e.midiOpen+e.f

 // Prefer the intact microphone take for long strings with a soft touch.
 if(e.f<4&&pitch<71&&(e.live.nail<.56||e.velocity<82))return
 if(e.fx.airTake&&!e.fx.vib){
  // Preserve softer full-length takes. Crossfade the stronger attacks.
  const neck=clamp((pitch-68)/8,0,1)
  const force=clamp((e.velocity-58)/38+e.live.nail-.46,0,1)
  e.live.pickMix=clamp(-.27+.95*neck+1.0*force,.16,1)
  if(pitch<72&&e.live.nail<.62&&e.velocity<94&&e.damp!=='link')return
  if(e.damp==='link')e.live.pickMix=clamp(.08+.69*neck+.56*force,.1,1)
 }
 const roll=random((e.beat*11039+e.f*173+e.live.stroke*9137)>>>0)
 let best=Infinity
 for(const id of contactHeads227()){
  if(pitch>=72&&bank[id][6][0]<71.5)continue
  const delta=Math.abs(pitch-bank[id][6][0])
  if(delta>4.2)continue
  const wanted=Math.min(.35,e.end-e.at+.04)
  // Score the original take consistently across cleanup passes. The
  // splice always uses the actual decoded length, including any trim.
  const sourceDuration=bank[id][6][3]??bank[id][5]
  const missing=Math.max(0,wanted-sourceDuration*2**((bank[id][6][0]-pitch)/12))
  const [high,noise]=quality227[id]
  const harsh=Math.max(0,noise+22)*.125+Math.max(0,high+12)*.11
  const dim=Math.max(0,-high-22)*.043
  const cost=harsh+dim+delta*.48+roll()*.73+missing*7+(previous?.live?.head===id?1.4:0)
  if(cost<best){best=cost;e.live.head=id}
 }
}
const headBuffers=new WeakMap()
function picked227(e){
 if(!headBuffers.has(e))headBuffers.set(e,splice227(e))
 return headBuffers.get(e)
}
async function splice227(e){
 const id=e.live.head
 const [body,head]=await Promise.all([e.fx.repluck?loadString(e):decode(e.id),decode(id)])
 const pitch=e.midiOpen+e.f,sr=body.sampleRate,rate=2**(e.detune/1200)
 const a=head.getChannelData(0),b=body.getChannelData(0)
 const step=2**((pitch-bank[id][6][0])/12)/rate
 const cut=Math.round(sourceStart(body,.0051,rate)*sr)
 const offset=sourceStart(head,.0051,rate*step)*sr
 const period=sr*rate/(440*2**((pitch-69)/12))
 // Keep the measured attack and decay intact until the final overlap.
 const n=Math.floor(Math.min(.42*sr*rate,(a.length-offset)/step-.014*sr*rate))
 const from=Math.max(Math.floor(.57*n),n-Math.round(.072*sr*rate))
 if(n<6*period||offset+(n+period)*step>=a.length||cut+n>=b.length)return body
 let best=-2,lag=0
 for(let j=0;j<period;j+=2){
  let xx=0,xy=0,yy=0
  for(let i=from;i<n;i+=7){
   const x=readAt(a,offset+(i+j)*step),y=b[cut+i]
   xx+=x*x;yy+=y*y;xy+=x*y
  }
  const r=xy/Math.sqrt(1e-16+xx*yy)
  if(r>best){best=r;lag=j}
 }
 const out=context().createBuffer(1,b.length,sr),y=out.getChannelData(0)
 y.set(b);y.fill(0,0,cut)
 const level=Math.min(n,Math.round(.078*sr*rate))
 const onset=sr*(.001+.003*clamp((80-e.velocity)/30,0,1))
 const scale=clamp(rmsWindow(b,cut,level)/Math.max(.002,rmsWindow(a,Math.round(offset),Math.floor(level*step))),.18,4)
 for(let i=0;i<n;i++){
  const u=clamp((i-from)/(n-from),0,1),w=1-(1-u*u*(3-2*u))*(e.live.pickMix??1)
  const x=readAt(a,offset+(i+lag)*step)*scale*Math.min(1,i/onset)
  y[cut+i]=(x*(1-w)+y[cut+i]*w)/Math.sqrt(1-2*(1-clamp(best,0,1))*w*(1-w))
 }
 // After the pick leaves, keep coherent motion across adjacent periods.
 // Symmetric taps avoid shifting timing. Do not filter the nail transient.
 const cycles=y.slice(cut,cut+n)
 const depth=clamp((e.velocity-62)/24,0,1)
 for(let i=Math.ceil(period*2)+2;i<n-period*2-2;i++){
  const time=i/(sr*rate)
  const mix=clamp((time-.003)/.008,0,1)*clamp((n-i-2*period)/(sr*rate*.047),0,1)
  const near=readAt(cycles,i-period)+readAt(cycles,i+period)
  const far=readAt(cycles,i-2*period)+readAt(cycles,i+2*period)
  const coherent=(near*1.6+far+cycles[i]*2.2)/7.4
  y[cut+i]+=mix*(.87+.10*depth)*(1-.28*clamp((time-.031)/.05,0,1))*(coherent-cycles[i])
 }
 // Estimate sustained short-wave energy separately from the nail transient.
 // Difference over ~42 microseconds, independent of buffer rate.
 let diff=0,power=0
 const lagHF=sr*rate/24000
 for(let i=Math.floor(.038*sr*rate);i<Math.min(n-lagHF-2,.105*sr*rate);i++){
  diff+=(readAt(cycles,i-lagHF)-2*cycles[i]+readAt(cycles,i+lagHF))**2
  power+=cycles[i]**2
 }
 const rough=Math.sqrt(diff/(power+1e-12))
 e.live.excess=clamp((rough-.25)*18+clamp((73-pitch)/3,0,1)*9,0,9)
 // Bound the imbalance of the lowest string mode before the body splice.
 // Measure over complete periods to avoid mistaking a phase null for a weak mode.
 const first=cut+Math.round(.017*sr*rate)
 const count=Math.min(y.length-first,Math.round(period*Math.max(3,Math.floor(.068*sr*rate/period))))
 let x=0,z=0,energy=0
 for(let i=0;i<count;i++){
  const u=2*Math.PI*i/period,v=y[first+i]
  x+=v*Math.cos(u);z+=v*Math.sin(u);energy+=v*v
 }
 const fraction=clamp(2*(x*x+z*z)/(count*energy+1e-12),.001,.999)
 const target=clamp(.36-.22*e.live.nail+.009*(e.velocity-76),.18,.66)
 e.live.balance=clamp(10*Math.log10(target*(1-fraction)/(fraction*(1-target))),-4.5,12)
 matchPartials(y,cut,Math.min(n,Math.round(.105*sr*rate)),period,sr*rate,e)
 return out
}

// Match the tail to the spectrum at the end of contact. Measure complex
// amplitudes over whole cycles in the actual take. Preserve the recorded
// phase trajectory. No independent oscillator, pitch modulation or loop.
function matchPartials(y,cut,n,period,sr,e){
 const frames=Math.min(y.length-cut,Math.ceil(sr*Math.min(.78,e.end-e.at+.04)))
 if(frames<n+period*5)return
 const hop=Math.max(8,Math.round(period*2)),r=hop*2
 const original=y.slice(cut,cut+frames)
 const blend=clamp(1-e.live.length,.14,.68)*(e.fx.vib?1:.44)
 for(let k=2;k<=6;k++){
  const w=2*Math.PI*k/period
  const cw=Math.cos(w),sw=Math.sin(w)
  let a=1,b=0,prevX=0,prevY=0,target=0
  const real=new Float32Array(frames),imag=new Float32Array(frames)
  for(let i=0;i<frames;i++){
   real[i]=a;imag[i]=b
   const next=cw*a-sw*b;b=sw*a+cw*b;a=next
  }
  for(let j=Math.max(r,Math.round(n*.38));j<frames-r;j+=hop){
   let x=0,z=0
   for(let i=j-r;i<j+r;i++){
    const sample=original[i]*(1-Math.abs(i-j)/r)
    x+=sample*real[i];z+=sample*imag[i]
   }
   x*=2/r;z*=2/r
   const power=Math.hypot(x,z)
   if(j<n*.55){target=Math.max(target,power);continue}
   const age=(j-n*.55)/sr
   const envelope=target*Math.exp(-age*(2.2+.23*k))
   const gain=clamp(envelope/Math.max(.002,power)-1,0,4.8)*blend*
     Math.min(1,age/.021,(frames-r-j)/(.022*sr),Math.max(0,(.73-j/sr)/.2))
   const dx=(gain*x-prevX)/hop,dy=(gain*z-prevY)/hop
   for(let i=j-hop;i<j;i++){
    prevX+=dx;prevY+=dy
    y[cut+i]+=real[i]*prevX+imag[i]*prevY
   }
  }
 }
}
