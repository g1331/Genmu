// Relative response by contact point and striking surface. Voiced by ear, not measured IRs.
import { editorSession } from '../shared/session.js';
import { random } from '../score/clock.js';
import { normalizeHitTone } from '../score/model.js';
import { bankProvider } from '../instrument/bank-provider.js';
import { OFFICIAL_WOOD228_PROFILE, getInstrumentCacheDigest } from '../instrument/instrument-profile.js';
import { context, decode } from '../audio/decode.js';
import { kick30 } from '../gestures/hands.js';
import { palmContact } from './palm.js';

export const spots=[
 {name:'下琴腹',desc:'面板靠近琴尾，低频饱满',a:[1,.86,.66,.48,.24,.19,.11],decay:1.12,bass:1,top:.60},
 {name:'琴桥旁',desc:'琴桥下方，起音结实，带弦的余振',a:[.71,.95,.8,.64,.4,.23,.15],decay:1,bass:.75,top:.88},
 {name:'音孔边',desc:'音孔外沿，空腔共鸣明显',a:[.83,.39,.42,.69,.45,.35,.25],decay:.92,bass:.47,top:1.07},
 {name:'上琴肩',desc:'靠近琴颈的面板，声音短而集中',a:[.27,.37,.55,.84,.59,.48,.31],decay:.72,bass:.26,top:1.19},
 {name:'侧板',desc:'琴腰侧面，木质敲击声清脆',a:[.12,.18,.3,.39,.94,.77,.5],decay:.61,bass:.11,top:1.43}
]
export const hands=[
 {name:'掌根',low:1.15,detail:.37,snap:.13,cut:1350,attack:.0028,damp:.76},
 {name:'指腹',low:.83,detail:.78,snap:.16,cut:2550,attack:.0016,damp:.9},
 {name:'指尖',low:.43,detail:.98,snap:.34,cut:4800,attack:.0008,damp:1},
 {name:'指甲',low:.13,detail:.67,snap:1.07,cut:12600,attack:.00018,damp:1.07},
 {name:'指关节',low:.6,detail:1.1,snap:.53,cut:5900,attack:.00044,damp:1.16}
]
export function hitInfo(h){
 let tap=h[2]==='tap',pm=h[2]==='pm'
 let tone=typeof normalizeHitTone==='function'?normalizeHitTone(h[5]):null
 return {spot:h[3]??(pm?2:tap?3:0),hand:h[4]??(pm?0:tap?2:1),v:h[1],tone}
}
export function hitEvent(h,j,beat,human,from){
 let {spot,hand,v,tone}=hitInfo(h),slap=h[2]==='slap',variant=(j*5)%16
 const hitPol=typeof OFFICIAL_WOOD228_PROFILE!=='undefined'?OFFICIAL_WOOD228_PROFILE.selectionPolicy?.hit:null
 const softMax=hitPol?.softMax??55,firmMin=hitPol?.firmMin??93
 let id=slap?'slap'+(j*3%7):['hit',spot,hand,variant,v<softMax?0:v<firmMin?1:2].join('_')
 let at=Math.max(from,beat+human*.003*Math.sin(j*2.27))
 let fx={body:true,hitSpot:spot,hitHand:hand}
 if(tone)fx.hitTone=tone
 const gainBreath=j===0?(human*.076*Math.cos(0)):(Math.max(.028,human*.076)*Math.cos(j*2.41+spot*.53))
 const detuneBreath=j===0?0:(Math.max(11,human*20)*Math.sin(j*4.33+spot*.37))
 return {id,beat,at,end:at+.37,gain:(slap?.22:.38)*Math.pow(v/68,1.24)*(1+gainBreath),delay:0,detune:detuneBreath,s:6,fx}
}
export const impacts=new Map()
export async function impactBuffer(id,profileOrProject){
 let ctx=context(),sr=ctx.sampleRate
 const scope=profileOrProject!==undefined?profileOrProject:editorSession.getProject()
 const digest=getInstrumentCacheDigest(scope)
 const bankToken=bankProvider.getBankToken()
 const cacheKey=digest+'@'+sr+'@'+bankToken+':'+id
 if(impacts.has(cacheKey))return impacts.get(cacheKey)
 let [,loc,contact,j,layer]=id.split('_').map(Number),spot=spots[loc],hand=hands[contact]
 let [low,tap,snap]=await Promise.all(['body'+j,'tap'+(j*7%11),'slap'+(j*3%7)].map(k=>decode(k,profileOrProject)))
 let buf=ctx.createBuffer(1,Math.floor(sr*.36),sr),data=buf.getChannelData(0)
 let l=low.getChannelData(0),t=tap.getChannelData(0),s=snap.getChannelData(0)
 let filtered=0,slow=0,r=random(47+j*883),offset=Math.floor(sr*.0014*r()),damping=spot.decay*hand.damp*(1+(r()-.5)*.10)
 let cutoff=hand.cut*spot.top*(.85+.15*layer)*(1+(r()-.5)*.18),coeff=1-Math.exp(-2*Math.PI*cutoff/sr)
 let skinTilt=1+(r()-.5)*.30,attackWidth=hand.attack*(1+(r()-.5)*.32)
 let energy=0,peak=0
 for(let i=0;i<data.length;i++){
  let time=i/sr,body=l[i]||0,tick=t[i-offset]||0,edge=s[i]||0
  slow+=.155*(edge-slow)
  let attack=hand.detail*tick*spot.top*.63*skinTilt+hand.snap*(edge-slow)*spot.top*(2-skinTilt)*Math.exp(-time*92)
  let x=hand.low*body*(.12+spot.bass)*.97+attack
  filtered+=coeff*(x-filtered)
  data[i]=filtered*Math.min(1,time/attackWidth)*Math.exp(-time*12*Math.max(0,1/damping-1))
 }
 let frequencies=[99,181,227,354,531,856,1420]
 for(let k=0;k<7;k++){
  let f=frequencies[k]*(1+(r()-.5)*.042),phase=r()*2,omega=2*Math.PI*f/sr
  let a=spot.a[k]*(.09+.063*hand.low)*(1+(r()-.5)*.40)/Math.sqrt(1+(f/cutoff)**2)
  if(contact===4&&k>1)a*=2.25
  if(contact===4&&k<2)a*=.62
  if(contact===3&&k>4)a*=1.65
  let exp=Math.exp(-(19+k*10)*(1+(r()-.5)*.14)/(sr*damping)),c=2*Math.cos(omega)*exp
  let y0=a*Math.sin(phase-omega),y1=a*Math.sin(phase)
  for(let i=0;i<data.length;i++){
   let y=c*y1-exp*exp*y0;y0=y1;y1=y
   data[i]+=y*Math.min(1,i/(sr*attackWidth))
  }
 }
 if(loc===1){
  for(let f of [110,147,196,247,330]){
   let amp=.012*(.6+r()*.45)
   for(let i=0;i<data.length;i++)data[i]+=amp*Math.sin(6.283185*f*i/sr)*Math.exp(-13*i/sr)*Math.min(i/120,1)
  }
 }
 // Stiffer edges suppress the low mode. A knuckle adds a short, woody impact.
 let hp=0,hpf=1-Math.exp(-2*Math.PI*[30,65,100,240,490][loc]/sr)
 let woodPhase=r()*Math.PI
 for(let i=0;i<data.length;i++){
  let time=i/sr;hp+=hpf*(data[i]-hp)
  data[i]-=hp*[.1,.3,.48,.83,.98][loc]
  if(contact===4){
   let a=Math.exp(-time*70)*Math.min(time*1800,1)
   data[i]+=.29*a*(Math.sin(woodPhase+6.283185*(455+loc*79)*time)+.47*Math.sin(6.283185*1041*time))
  }
  if(contact===3){
   let a=Math.exp(-time*410)*Math.min(time*6500,1)
   data[i]+=.34*a*(Math.sin(6.283185*(2250+loc*247)*time)+.65*(r()-.5))
  }
 }
 if(contact===4&&loc===0){
  // Lower bout, firm contact. Fast skin impulse followed by air and plate.
  for(let i=0;i<data.length;i++){
   let t=i/sr
   let shell=0
   for(let [f,g,k] of [[98,.87,13],[209,.52,19],[353,.21,23],[450,.14,32]]){
    shell+=g*Math.sin(6.283185*f*t+.12)*Math.exp(-t*k)
   }
   data[i]=.27*data[i]+shell*Math.min(t*600,1)
  }
 }
 if(id.startsWith('kick_'))kick30(data,sr,l,t,s,layer,r)
 else if(loc===2&&contact===0)palmContact(data,sr,l,t,s,layer,r)
 else if(loc===0&&contact===0)lowerBout(data,sr,l,layer,r)
 for(let i=0;i<data.length;i++){energy+=data[i]*data[i];peak=Math.max(peak,Math.abs(data[i]))}
 let gain=Math.min(.92/Math.max(peak,.01),(id.startsWith('kick_')?.191:loc===2&&contact===0?.125:contact===4&&loc===0?.086:.042)/Math.sqrt(energy/data.length))
 for(let i=0;i<data.length;i++)data[i]*=gain
 if(impacts.size>=140)impacts.delete(impacts.keys().next().value)
 impacts.set(cacheKey,buf)
 return buf
}

// The lower bout gives under the heel. Drive the air and plate during
// compression, then unload the plate with a smaller opposing impulse.
export function lowerBout(x,sr,raw,layer,rng){
 const strength=[.8,1,1.22][layer],flex=rng()-.5,skinMix=rng()-.5,disp=rng()-.5
 const dt=(.005+.0018*flex)/strength,rebound=1.3+.12*disp
 const modes=[[87+4.5*flex,.86,12.7*(1+.08*disp)],[169+6*flex,.20,26*(1+.08*skinMix)],[214+6*disp,.14,31],[338+9*disp,.083,34],[488+14*skinMix,.057,53]]
 let warm=0,skin=0
 for(let i=0;i<x.length;i++){
  const t=i/sr
  warm+=.057*((raw[i]||0)-warm)
  skin+=.14*(x[i]-skin)
  const rise=Math.min(1,t/(.0016+.0004*flex))
  x[i]=rise*((.56+.09*skinMix)*warm+(.53-.08*skinMix)*skin+strength*(.16+.05*disp)*(x[i]-skin)*Math.exp(-49*t))
 }
 for(const [hz,gain,loss] of modes){
  const w=2*Math.PI*hz/sr,k=Math.exp(-loss/sr),a=Math.cos(w)*k,b=Math.sin(w)*k
  let v=0,q=0
  for(let i=0;i<x.length;i++){
   const u=i/(dt*sr)
   if(u<1)v+=gain*(1-Math.cos(u*2*Math.PI))/(dt*sr)
   if(u>rebound&&u<rebound+1)v-=gain*.19*(1-Math.cos((u-rebound)*2*Math.PI))/(dt*sr)
   const y=q*a+v*b;v=v*a-q*b;q=y
   x[i]+=y
  }
 }
 for(let i=0;i<x.length;i++)x[i]*=Math.min(1,(x.length-i)/(sr*.034))
}
