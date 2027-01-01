// Plan the stopped-string gestures only after rests, tied durations and
// legato destinations have been resolved. This state is per playback pass.
function planTreble(notes,p){
 const wood=!!p&&typeof isWood228==='function'&&isWood228(p)
 const lanes=[]
 for(let e of notes){
  if(e.s>=6)continue
  const f=e.fx,s=e.s,prev=lanes[s],fret=e.f
  lanes[s]=e
  if(e.mute||f.dead||f.pitch!=null||f.node||f.tapH||f.handTap||f.am||f.tambora||f.fullStop||f.rake||f.caught||f.fan||f.fanRelease||f.bend||f.blocked||f.wood228SnapPizz||f.wood228ChimeZone){
   if(wood&&!f.dead&&f.pitch==null&&!f.wood228ChimeZone&&!f.handTap&&!(f.pressure!=null&&!f.am&&!f.tapH&&!f.caught&&!f.fan&&!e.path)){
    const allowWood=!e.mute&&!f.am&&!f.tambora&&!f.rake&&!f.fan&&!f.fanRelease&&!f.graze&&!f.fullStop&&!e.path&&!f.wood228SnapPizz
    wood228CleanEvent(e,prev?.id,{setWood228:allowWood})
   }
   continue
  }
  if(s<=2&&(f.voiced||f.link||e.path||f.entry))f.topString=true
  const from=prev?.lastFret??prev?.f
  if((f.link==='hammer'||f.link==='pull')&&prev&&prev.damp==='link'&&
     prev.fx.hold!=='damp'&&prev.fx.hold!=='lift'&&!prev.fx.short&&!prev.mute&&!prev.fx.dead&&
     prev.fx.pitch==null&&e.at-prev.end<.018&&from!==fret&&e.at>prev.at+.009){
    const hold=e.at-prev.at
    f.leftVoice={from,gap:Math.abs(fret-from),hold,old:prev.id,velocity:prev.velocity,
       rate:2**(prev.detune/1200),oldPitch:prev.midiOpen+from,priorSlide:!!prev.path}
  }
  // A GP slide-in starts below/above the written note. It has one attack.
  // Keep the written column intact for the fretboard, coupling and navigation.
  if(f.entry&&!e.path&&!f.link&&e.f>0&&Number.isFinite(f.entry)){
   let start=clamp(fret+Math.round(f.entry),0,36)
   if(start!==fret){
    const dt=e.end-e.at,n=Math.abs(start-fret)
    const span=clamp(f.entryMs||62+27*Math.sqrt(n),30,420)*.001
    let len=Math.min(.74*dt,span),offset=Math.min(dt*.08,span*.24)
    let a={...e,f:start,glide:len,fx:{...f,slide:fret-start,motion:'auto',slideLegato:true}}
    const motion=fretMotion(a)
    e.path=[{begin:offset,at:offset+len,from:0,step:fret-start,motion,open:false}]
    e.lastFret=fret;e.f=start;e.vibStart=offset+len
   }
  }
  if(!e.path&&!f.leftVoice){
   if(wood&&!f.voiced)wood228CleanEvent(e,prev?.id,{setWood228:true})
   continue
  }
  if(!/^[0-5]_\d+_[123]$/.test(e.id))continue
  if(wood){
   if(!wood228CleanEvent(e,prev?.id,{forceReselect:true,clampErr:3,setWood228:!!(f.leftVoice&&!e.path)}))continue
   if(e.path)f.wood228Slide=true
   if(e.path&&s<3)e.gain*=f.entry?.815:.86
   if(f.leftVoice){
    let a=f.leftVoice
    const remaining=clamp(a.velocity/Math.max(1,e.velocity),.42,1.4)*Math.exp(-1.85*a.hold)
    a.carry=clamp(remaining,.04,1)
    e.gain*=f.link==='hammer'?.94+.13*a.carry:.89+.18*a.carry
   }
   continue
  }
  // Minimize retuning of the body and attack but never replace an open note
  // with a fretted note, or a fretted note with an open note.
  const note=e.midiOpen+e.f,old=bank[e.id]
  let k=e.f===0?0:clamp(Math.round(note-std[s]),1,20)
  if(s===5&&k===7)k=6
  let layer=Number(e.id.at(-1))
  let id=[s,k,layer].join('_')
  const rec=bank[id]
  if(!rec)continue
  const cents=e.detune+steelPitchComp(old[3],.79)
  const err=clamp(cents-Math.round(cents/100)*100,-3,3)
  e.gain*=Math.max(.011,old[2]**.85*.049**.15)/Math.max(.011,rec[2]**.85*.049**.15)
  e.id=id;e.delay=Math.max(0,rec[0]/1000-.003)
  e.detune=(note-std[s]-k)*100-steelPitchComp(rec[3],.94)+err
  if(e.path&&s<3)e.gain*=f.entry?.815:.86
  if(f.leftVoice){
   let a=f.leftVoice
   const remaining=clamp(a.velocity/Math.max(1,e.velocity),.42,1.4)*Math.exp(-1.85*a.hold)
   a.carry=clamp(remaining,.04,1)
   
   e.gain*=f.link==='hammer'?.94+.13*a.carry:.89+.18*a.carry
  }
 }
 return notes
}
// A finger rocks about a biased rest position. The wrist accelerates,
 // eases off and changes its excursion each time it returns to rest.
function vibPoints(e,dur){
 const f=e.fx,neck=f.neckVib||e.neckTail,wide=f.wideVib||e.tailWideVib
 const frettedHarm=(e.lastFret??e.f)>0&&(f.harmonicType===2||(f.tapH&&e.f>0))
 if(!neck&&(e.mute||f.dead||(f.pitch!=null&&!frettedHarm)||(e.lastFret??e.f)===0&&!f.vib&&!wide))return []
 const tail=e.tailVib||e.tailWideVib||e.neckTail||f.entry&&(f.vib||f.wideVib)
 const start=tail?Math.max(e.vibStart||0,e.path?.at(-1)?.at||0,e.harmSlides?.at(-1)?.at||0):0
 const limit=Math.min(8,(e.path&&!tail)?e.path[0].begin:(e.harmSlides&&!tail)?e.harmSlides[0].begin:dur)
 const avail=limit-start
 if(avail<.165)return []
 const r=random((Math.round(e.beat*2887)+74903+(neck?0:19*(e.lastFret??e.f)))>>>0)
 const begin=start+Math.min(avail*.29,(neck?.17:.095)+r()*.065)
 const intensity=clamp((e.velocity||72)/78,.64,1.18)
 const depth=(neck?13.5:(f.wideVib||e.tailWideVib)?17.5:8.7)*(.76+.33*r())*Math.min(1,avail/.51)*intensity
 // A short fretted length is more sensitive to a given excursion.
 // Only shape explicitly written finger vibrato, never plain notes.
 const finger=e.live&&!neck&&(continuous227&1)
 const shortening=finger?clamp(1-2**(-((e.lastFret??e.f)+e.capo)/12),0,.72):0
 const rate=(neck?3.15:4.35)+.69*r()+1.48*shortening
 const compliance=1+((f.wideVib||e.tailWideVib)?.12:.93)*shortening
 const points=[[begin,0]]
 let t=begin,cycle=0
 while(t<limit){
  const d=(.97+.15*r())/(rate*(.82+.21*(1-Math.exp(-cycle*1.15))))
  const top=.21+r()*.085,down=.60+.09*r()
  const size=depth*compliance*(.78+r()*.36)*(cycle===0?.73:1)
  for(let j=1;j<=28;j++){
   const u=j/28,at=t+d*u
   if(at>=limit)break
   const fade=Math.min(1,(limit-at)/Math.min(.119,avail*.24))
   const envelope=(1-Math.exp(-11*(at-begin)))*Math.exp(-(neck?.45:.27)*(at-begin))*fade
   const arch=u<top?Math.sin(Math.PI*.5*u/top):u<down?Math.cos(Math.PI*.5*(u-top)/(down-top)):
     -(neck?.92:.49)*Math.sin(Math.PI*(u-down)/(1-down))
   points.push([at,size*arch*envelope])
  }
  t+=d;cycle++
 }
 points.push([limit,0]);return points
}
function fingerVibrato(e,v,env,start,dur,ctx,additive){
 const pts=vibPoints(e,dur)
 if(!pts.length)return null
 if(additive&&typeof ctx?.createConstantSource==='function'){
  const lfo=ctx.createConstantSource()
  lfo.offset.setValueAtTime(0,start)
  for(const [t,cents] of pts)lfo.offset.linearRampToValueAtTime(cents,start+t)
  lfo.connect(v.detune)
  lfo.start(start)
  return lfo
 }
 const base=e.path?0:e.detune
 for(const [t,cents] of pts)v.detune.linearRampToValueAtTime(base+cents,start+t)
 return null
}
function topResponse(ctx,e,dry,t,dur){
 const f=e.fx,hard=f.link==='hammer',pull=f.link==='pull',slide=!!e.path
 const {nail,soft,bodyGain,fundGain}=trebleProfile(e)
 if(f.directTake)return directResponse(ctx,e,dry,t,dur)
 const stroke=e.sweep||f.brush||f.doubleStop
 const intensity=stroke?.23:1,air=stroke?.30:1
 const colour=ctx.createBiquadFilter(),body=ctx.createBiquadFilter()
 const presence=ctx.createBiquadFilter(),fundamental=ctx.createBiquadFilter()
 // The soundboard stays in place when the vibrating length changes.
 // Keep the bright, brief release; reduce prolonged high partials separately.
 const hz=440*2**((e.midiOpen+e.f-69)/12)
 const bite=(hard?-3.9:pull?-2.35:1.15+2.8*(nail-.5)-soft)
 colour.type='highshelf';colour.frequency.value=3100
 colour.gain.setValueAtTime(bite*air,t)
 colour.gain.setTargetAtTime((-3.9-2.6*soft+3.8*(nail-.5))*air,t+.017,.038)
 presence.type='peaking';presence.frequency.value=3040;presence.Q.value=1.05
 presence.gain.setValueAtTime(-1.1*air,t)
 presence.gain.setTargetAtTime(-(3.1+soft*2)*air,t+.009,.032)
 body.type='peaking';body.frequency.value=hz*2.12;body.Q.value=1.42
 body.gain.value=bodyGain*intensity
 fundamental.type='peaking';fundamental.Q.value=2.9
 fundamental.frequency.setValueAtTime(hz,t)
 fundamental.gain.setValueAtTime((slide?.55:.28)*intensity,t)
 fundamental.gain.setTargetAtTime(fundGain*intensity,t+.011,.043)
 if(slide)for(const p of e.path){
  const hz0=hz*2**(p.from/12),hz1=hz0*2**(p.step/12)
  fundamental.frequency.setValueAtTime(hz0,t+p.begin)
  fundamental.frequency.exponentialRampToValueAtTime(hz1,t+p.at)
  body.frequency.setValueAtTime(hz0*2.12,t+p.begin)
  body.frequency.exponentialRampToValueAtTime(hz1*2.12,t+p.at)
 }
 // Contact pressure also changes upper-partial loss while rocking.
 if(f.vib||e.tailVib)for(const [time,c] of vibPoints(e,dur)){
  if(time>.085)body.gain.linearRampToValueAtTime(-(1.8+soft*1.45+.085*c)*intensity,t+time)
 }
 colour.connect(presence);presence.connect(body);body.connect(fundamental);fundamental.connect(dry)
 return colour
}
// Excite a quiet portion of the target take with a short projected residual
// from the string already moving under the finger. No right-hand pick attack.
const priorLink=new WeakMap(),linkBuffers=new WeakMap()
function leftRecording(e){
 if(!linkBuffers.has(e))linkBuffers.set(e,renderLink(e))
 return linkBuffers.get(e)
}
async function renderLink(e){
 const f=e.fx,a=f.leftVoice,hammer=f.link==='hammer'
 const previous=priorLink.get(e),project=e.live&&(continuous227&2)
 const [rec,old,hit]=await Promise.all([decode(e.id),previous?.live?.head?picked227(previous):previous?.path?slideRecording(previous):previous?leftRecording(previous):decode(a.old),a.hit?decode(a.hit):null])
 const sr=rec.sampleRate,rate=2**(e.detune/1200)
 const hz=440*2**((e.midiOpen+e.f-69)/12),oldHz=440*2**((a.oldPitch-69)/12)
 const data=rec.getChannelData(0),before=old.getChannelData(0)
 const oldRate=previous?.path?1:a.rate
 const prior=(previous?.live?.head?sourceStart(old,.0051,oldRate):previous?0:measuredAttack(old))+Math.max(0,a.hold-(project?.003:.007))*oldRate
 const offset=Math.round((measuredAttack(rec)+(hammer?.064:.041)*rate)*sr)
 const portion=Math.min(data.length-offset,Math.ceil(sr*rate*(e.end-e.at+.21)))
 const out=context().createBuffer(1,Math.max(1,portion),sr),y=out.getChannelData(0)
 if(portion<1)return out
 let cap=Math.min(portion,Math.floor(sr*.135*rate)),rms=rmsWindow(data,offset,cap)
 let scale=clamp(bank[e.id][2]/Math.max(.002,rms),.23,2.65)
 const seed=random((Math.floor(e.beat*4291)+e.s*17+e.f*37+3889)>>>0)
 const amp=bank[e.id][2]
 const seedPhase=seed()*Math.PI
 const oldN=Math.max(12,Math.round((project?4:2.25)*old.sampleRate/oldHz))
 const components=[]
 for(let k=1;k<=5;k++){
  let re=0,im=0
  for(let j=0;j<oldN;j++){
   const ph=2*Math.PI*k*oldHz*j/old.sampleRate
   let sample=readAt(before,prior*old.sampleRate-j*oldRate)*(1-Math.cos(2*Math.PI*j/oldN))
   re+=sample*Math.cos(ph);im+=sample*Math.sin(ph)
  }
  let phase=Math.atan2(im,re)
  const residual=clamp(Math.hypot(re,im)*2/oldN/Math.max(.003,bank[a.old]?.[2]||.05),0,1.45)
  const excitation=(hammer?.57:.75)*Math.sin(Math.PI*k*clamp(1-2**(-a.gap/12),.056,.48))/k
  components.push([phase,(a.priorSlide?.09:.29)*residual*a.carry/(1+.09*k),excitation,2*Math.PI*k*hz])
 }
 if(project){
  const q=[],v=[]
  for(const [phase,carry] of components){
   q.push(carry*Math.cos(phase));v.push(carry*Math.sin(phase))
  }
  changeLength(q,v,oldHz/hz,q.length)
  components.forEach((c,k)=>{
   c[0]=Math.atan2(v[k],q[k])+.003*2*Math.PI*(k+1)*oldHz
   c[1]=Math.hypot(q[k],v[k])
  })
 }
 const gap=Math.min(1,a.gap/6),w=2*Math.PI*(hammer?1850:3380)/sr
 let r=0,lp=0,last=0
 for(let i=0;i<portion;i++){
  const t=i/(sr*rate)
  let x=data[i+offset]*scale
  if(t<.145){
   const z=seed()*2-1
   r+=.60*(z-r);lp+=.145*(r-lp)
   let ring=0
   for(const [phase,carry,rel,om] of components){
    let theta=om*(t+.000068*(1-Math.exp(-t*85)))
    ring+=(carry*Math.cos(theta+phase)+rel*Math.sin(theta+seedPhase))*Math.exp(-t*(29+om*.00082))
   }
   const tail=Math.min(1,(.145-t)/.014)
   const contact=(r-lp)*(hammer?1.2:.87)*Math.exp(-t*(hammer?270:162))
     +Math.sin(w*i)*Math.exp(-t*510)*(hammer?.82:.32)
   // A quick change transfers existing motion before the new mode settles.
   const fast=f.fastContact||0
   const active=e.live&&(continuous227&2)
   const energy=active?(hammer?.38:.49)*(1-.19*fast):(hammer?.48:.69)*(1-.65*fast)
   x*=1-(1-energy)*Math.exp(-t*(69-31*fast))
   x+=amp*(ring*(active?.91:f.directTake?.47:1)+contact*(active?.47+.36*e.live.motion:.88+.32*gap)*(f.directTake?.28:1))*tail
  }
  last+=clamp((hammer?.46:.72)+t*2.9,.32,1)*(x-last)
  y[i]=last
 }
 if(f.directTake&&hit)matchHammer(e,rec,hit,y,rate,sr)
 if(f.directTake&&!hammer)fingerRelease(e,y,rate,sr)
 if(project&&e.f>0&&a.hold<.21&&e.live.motion>.57)
  await matchLinkedDecay(e,previous,y,rate,sr,hz,hammer)
 return out
}

// Keep the left-hand contact. Bring in a free vibration only after the
// pick transient, correlated with the projected modes at the new pitch.
async function matchLinkedDecay(e,previous,y,rate,sr,hz,hammer){
 const portion=y.length
 const held=e.end-e.at
 const pitch=e.midiOpen+e.f
 const ids=contactHeads227()
 let best=Infinity,chosen
 for(const id of ids){
  const shift=pitch-bank[id][6][0]
  const available=bank[id][5]*2**(-shift/12)-.056
  if(Math.abs(shift)>3.25||available<.078)continue
  const cost=.28*Math.abs(shift)+8*Math.max(0,Math.min(.22,held)-available)+(id===previous?.live?.head ? .75 : 0)
  if(cost<best){best=cost;chosen=id}
 }
 if(!chosen)return
 const take=await decode(chosen),mic=take.getChannelData(0)
 const step=take.sampleRate*2**((pitch-bank[chosen][6][0])/12)/(rate*sr)
 const start=Math.floor(take.sampleRate*.047)
 const period=sr*rate/hz
 const count=Math.min(portion,Math.floor((mic.length-start)/step-period-3))
 if(count<period*4)return
 const size=Math.min(count,Math.round(.045*rate*sr))
 let gain=0,lag=0,corr=-1
 for(let j=0;j<period;j+=2){
  let xy=0,xx=0,yy=0
  for(let i=0;i<size;i+=5){
   const x=readAt(mic,start+(i+j)*step)
   xy+=x*y[i];xx+=x*x;yy+=y[i]*y[i]
  }
  const score=xy/Math.sqrt(xx*yy+1e-12)
  if(score>corr){corr=score;lag=j;gain=Math.min(4,Math.sqrt(yy/(xx+1e-10)))}
 }
 const energy=rmsWindow(y,0,size)
 for(let i=0;i<count;i++){
  const w=(hammer?.57:.78)*Math.min(1,i/(.008*sr*rate),(count-i)/(.055*sr*rate))
  const x=readAt(mic,start+(i+lag)*step)*gain
  y[i]=((1-w)*y[i]+w*x)/Math.sqrt(1-2*(1-clamp(corr,0,1))*w*(1-w))
 }
 const trim=clamp(energy/Math.max(.0001,rmsWindow(y,0,size)),.72,1.5)
 for(let i=0;i<count;i++)y[i]*=1+(trim-1)*Math.min(1,(count-i)/(.038*sr*rate))
}

// Estimate the change in early energy introduced by the treble voicing.
// Run a short copy of the same resonances on the recording at playback pitch.
// The gain correction acts on the note as a whole, not the course of a note.
function trebleRatio(e,buf,offset,rate,window){
 if(e.fx.directTake)return 1
 if(!e.fx.topString||e.sweep||e.fx.brush||e.fx.doubleStop)return 1
 const {hz,soft,nail,bodyGain,fundGain}=trebleProfile(e)
 const x=buf.getChannelData(0),sr=buf.sampleRate*rate
 const start=Math.floor(offset*buf.sampleRate),end=Math.min(x.length,start+Math.round(sr*window))
 function bell(hz,q,gain){
  const omega=2*Math.PI*Math.min(hz,sr*.44)/sr
  const A=10**(gain/40),a=Math.sin(omega)/(2*q),inv=1/(1+a/A)
  const k0=(1+a*A)*inv,k1=-2*Math.cos(omega)*inv,k2=(1-a*A)*inv,d2=(1-a/A)*inv
  let h=0,j=0
  return v=>{let z=k0*v+h;h=k1*(v-z)+j;j=k2*v-d2*z;return z}
 }
 const fundamental=bell(hz,2.9,fundGain*.91),body=bell(hz*2.12,1.42,bodyGain)
 const mid=bell(3040,1.05,-2.8-1.65*soft),hi=bell(5200,.55,-2.5-1.5*soft+2*(nail-.5))
 let before=0,after=0
 for(let i=start;i<end;i++){
  const v=x[i],y=fundamental(body(mid(hi(v))))
  const w=i-start<.018*sr?.47:1
  before+=w*v*v;after+=w*y*y
 }
 const correction=clamp(Math.sqrt((before+.0001)/(after+.0001)),.76,1.52)
 // With no finger damping, the high partials outlive this short measurement.
 return e.f===0?correction**.36:correction
}
function trebleProfile(e){
 const f=e.fx,soft=clamp((87-e.velocity)/36,0,1)
 return {hz:440*2**((e.midiOpen+e.f-69)/12),soft,nail:f.edge??.52,bodyGain:-(1.8+soft*1.45),fundGain:e.s===2?.74:1.72}
}

