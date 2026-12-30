// Choose the sounding length and the physical string independently. When a
// player tunes high E down to C, F, F# and G should not all use the F take.
function melodyTakes(events,p){
 const wood=!!p&&typeof isWood228==='function'&&isWood228(p)
 const last=[],count=[],prevShort=[],ringing=new Map()
 const thumb=new Set(events.filter(e=>e.s>=3&&e.s<6&&!e.sweep&&!e.mute&&!e.fx.dead).map(e=>e.beat))
 for(const e of events){
  if(e.s>=6)continue
  const s=e.s,f=e.fx,prev=last[s],duration=e.end-e.at
  last[s]=e
  if(f.pressure!=null&&!f.dead&&!f.am&&!f.tapH&&!f.handTap&&!f.caught&&!f.fan&&!e.path){
   palmTake(e,prev);continue
  }
  if(e.s>=3)continue
  if(e.sweep||f.brush||e.mute||f.tapH||f.handTap||f.rake||f.link==='tap'||f.fan||f.fullStop||f.caught||f.am||f.fanRelease||f.bend||f.dead)continue
  if(wood&&f.wood228Harm)continue
  const node=f.natural&&f.natural>=2&&f.natural<=4
  if(f.octaveNode){
   f.touchSource='mn_'+s+'_2_'+(e.velocity<64?1:2)
   continue
  }
  // In wood228 mode, keep plain plucks, legato, slides, and unified Taylor harmonics
  // on wood228's clean native banks instead of stitching mp_ / GuitarSet air_ guitars.
  if(wood&&!node)continue
  if(!node&&(!f.topString||!f.voiced&&!f.leftVoice&&!e.path))continue
  let base=node?f.natural:clamp(e.f+(e.f?e.capo:0),0,20)
  // The mp bank has a persistent even-partial notch at two adjacent
  // source pitches across all three layers. Use one nearest intact take.
  if(e.sixBody&&!node&&!e.path&&s===0&&e.midiOpen+e.f>=74){
   const nearest=clamp(e.midiOpen+e.f-std[s],1,20)
   base=nearest===14?13:nearest===15?16:nearest
  }
  const key=(node?'mn_':'mp_')+s+'_'+base+'_'
  const shift=e.midiOpen-std[s]+(node?0:e.f-base)
  if(Math.abs(shift)>8)continue
  const pitch=2**(shift/12)
  let i=3
  const ids=[1,2,3].filter(l=>bank[key+l]&&bank[key+l][5]>duration*pitch+.105)
  if(ids.length>1&&!e.path&&!f.leftVoice){
   const pool=ids.filter(l=>prev?.id!==key+l&&prevShort[s]!==key+l)
   const takes=pool.length?pool:ids.filter(l=>prev?.id!==key+l)
   const r=random((Math.floor(e.beat*4312)+3113*base+9137*s+Math.imul(count[s]||0,13871))>>>0)
   i=takes[Math.floor(r()*takes.length)]
  }
  const id=key+i,rec=bank[id],old=bank[e.id]
  if(!rec||!old)continue
  const cents=e.detune+old[3],err=clamp(cents-Math.round(cents/100)*100,-3.5,3.5)
  if(f.repluck&&prev?.fx.directTake){
   f.repluck.id=prev.id;f.repluck.rate=2**(prev.detune/1200)
  }
  if(f.leftVoice&&prev?.fx.directTake){
   f.leftVoice.old=prev.id;f.leftVoice.rate=2**(prev.detune/1200)
   if(e.sixBody&&prev.fx.leftVoice&&!prev.path)priorLink.set(e,prev)
  }
  f.directTake=true
  f.colour=clamp((e.velocity-36)/65,.1,1)
  f.tilt=clamp((e.velocity-76)*.088,-3.6,3.1)
  e.id=id;e.delay=0;e.detune=shift*100-rec[3]+err
  if(!f.voiced)e.gain*=old[2]/rec[2]
  if(node){
   f.edge??=.46
   // Light inner voices played against a thumb stroke. Leave written
   // accents, forced velocities and the top of an isolated arpeggio intact.
   const backing=thumb.has(e.beat)&&f.force==null&&!f.accent
   e.gain*=f.natural===2?[.74,1,.81][s]:.9
   if(backing&&s===2)e.gain*=.61
  }else if(f.voiced){
   const sustain=clamp((e.velocity-62)/31,0,1)
   f.target*=10**((-.58-1.9*sustain-(s===2?1:0))/20)
  }else if(e.path){
   e.gain*=1.12
  }else if(f.link==='pull'){
   e.gain*=.92
  }
  if(f.leftVoice&&!node){
   const a=f.leftVoice
   const hit=clamp(Math.round(e.midiOpen+e.f-64),1,18)
   if(f.link==='hammer'&&bank['mh_'+hit]){
    a.hit='mh_'+hit
    a.hitRate=2**((std[s]+base-64-hit+(rec[3]-bank[a.hit][3])/100)/12)
   }
  }
  // A second finger arriving on a sounding unison shares its energy.
  // Keep the leading voice intact when a hammer lands partway through it.
  let partner
  if(e.sixBody&&!node&&!e.path&&!f.bend&&f.pitch==null){
   const pitch=e.midiOpen+e.f,other=ringing.get(pitch)
   if(other&&other.s!==s&&Math.min(other.end,e.end)-e.at>.045){
    partner=other
    if(f.leftVoice&&!f.accent&&f.force==null)e.gain*=Math.SQRT1_2
    if(Math.abs(other.at-e.at)<.035)f.unison=other.fx.unison=true
   }
   ringing.set(pitch,e)
  }
  if(!node)micTake(e,prev,prevShort[s],Math.floor(e.beat*3411)+4117*s+2339*base+12601*(count[s]||0),partner?.fx.micOrigin)
  count[s]=(count[s]||0)+1;prevShort[s]=prev?.id
 }
 return events
}
// The closed length changes the pitch of the harmonic. Add the measured
// release of a touched string and keep the fretted take for its long modes.
async function stoppedNode(e){
 const [ring,touch]=await Promise.all([decode(e.id),decode(e.fx.touchSource)])
 const sr=ring.sampleRate,x=ring.getChannelData(0),a=touch.getChannelData(0)
 const len=Math.min(x.length,Math.ceil((e.end-e.at+.35)*sr*2**(e.detune/1200)))
 const out=context().createBuffer(1,Math.max(1,len),sr),y=out.getChannelData(0)
 const shift=(e.fx.pitch-std[e.s]-12)-(e.detune+bank[e.fx.touchSource][3])/100
 const rate=2**(shift/12)
 let j=Math.max(0,measuredAttack(touch)*sr-120),air=0,wood=0
 const level=clamp(e.velocity/83,.55,1.22)
 const k=1-Math.exp(-2*Math.PI*2100/sr)
 for(let i=0;i<len;i++){
  const t=i/sr
  let v=readAt(a,j);j+=rate
  air+=k*(v-air);wood+=.035*(v-wood)
  const lift=.016+.01*(1-e.fx.nodeTouch)
  y[i]=x[i]*(1-.34*Math.exp(-t/.012))+Math.min(1,t/.0015)*level*
    ((v-air)*1.43*Math.exp(-t/lift)+(v-wood)*.24*Math.exp(-t/.015))
 }
 return out
}
// An impact is taken from an actual change of stopped length. Match it
// to the target's steady recording in phase, never starting a second pick.
function matchHammer(e,rec,hit,signal,rate,sr){
 const a=e.fx.leftVoice,src=hit.getChannelData(0),u=a.hitRate
 const hz=440*2**((e.midiOpen+e.f-69)/12)
 const length=Math.min(signal.length,Math.round(sr*Math.min(.24*rate,.285/u)))
 const start=Math.round(length*.39),span=Math.min(length-start,Math.round(sr*.035*rate))
 if(span<32)return
 const cycle=Math.round(sr*rate/hz)
 let best=-2,lag=0
 for(let j=0;j<cycle;j+=2){
  let xx=0,xy=0,yy=0
  for(let n=0;n<span;n+=3){
   const p=readAt(src,(start+n)*u),q=signal[start+n+j]||0
   xx+=p*p;xy+=p*q;yy+=q*q
  }
  const score=xy/Math.sqrt(xx*yy+1e-15)
  if(score>best){best=score;lag=j}
 }
 const scale=clamp(rmsWindow(signal,start,span)/Math.max(.002,rmsWindow(src,Math.floor(start*u),Math.floor(span*u))),.46,1.54)
 const force=clamp(.92+.035*a.gap+.12*a.carry,.9,1.2)
 for(let i=0;i<signal.length;i++){
  const t=i/sr/rate,z=clamp((i-start)/(length-start),0,1)
  const contact=readAt(src,i*u)*scale*force
  const w=(e.live&&(continuous227&2)?.48:1)*(1-z*z*(3-2*z))*(.9-.15*a.carry)*clamp(1-.085*(a.gap-1),.46,1)
  signal[i]=(signal[i+lag]||0)*(1-w)+contact*w
  if(t<.01)signal[i]*=.77+.23*t/.01
 }
}
// A pull-off sends the string sideways at the departing fret. The short
// delay is a fraction of the new period determined by the released length.
function fingerRelease(e,data,rate,sr){
 const a=e.fx.leftVoice,hz=440*2**((e.midiOpen+e.f-69)/12)
 const pluck=clamp(1-2**(-a.gap/12),.046,.43)
 const offset=clamp(sr*rate*pluck/hz,1,160)
 const k=1-Math.exp(-2*Math.PI*(1150+hz*2.0)/(sr*rate))
 let last=0
 for(let i=data.length-1;i>=0;i--){
  const t=i/(sr*rate)
  const d=readAt(data,i+offset)-data[i]
  data[i]+=d*(.19+.24*Math.exp(-t/.042))
 }
 for(let i=0;i<data.length;i++){
  const t=i/(sr*rate);last+=k*(data[i]-last)
  data[i]=(last*.22+data[i]*.78)*(.79+.21*Math.exp(-t/.06))
 }
}

