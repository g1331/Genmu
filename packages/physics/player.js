// 48 kHz folded digital waveguide. All parameters shared across scores.
import micResponse from './radiation.json';
import bodyModes from './body.json';
import profile from './profile.json';

export const SR=48000
// The worklet renders B. The short B-to-C difference is decoded only on
// the main thread, where base64 decoding is available.
const attacks=profile.attackKeys
const contactCache=new Map()
function contactNoise(take){
 if(!contactCache.has(take)){
  const shorts=new Int16Array(Uint8Array.from(atob(take.attack),c=>c.charCodeAt(0)).buffer)
  contactCache.set(take,Float32Array.from(shorts,v=>v/4400))
 }
 return contactCache.get(take)
}
// A later event in the room recording must not mask a new string attack.
// Apply one smooth taper to the residual only, never to the vibrating string.
function cleanContact(a){
 const power=(lo,hi)=>{
  let sum=0
  for(let j=lo;j<hi;j++)sum+=a[j]*a[j]
  return sum/(hi-lo)
 }
 const start=power(0,400)
 const later=Math.max(power(400,800),power(800,1200),power(1200,1600))
 if(later<=start)return a
 const attenuation=.75*Math.sqrt(start/later)
 return a.map((x,j)=>{
  const u=Math.max(0,Math.min(1,(j-260)/165))
  return x*(1+(attenuation-1)*u*u*(3-2*u))
 })
}
// Differentiate at the native 24 kHz rate. Doing this after interpolation
// with a different history on odd samples creates an image near Nyquist.
function contactAt48(a,nail){
 const x=a.map((v,i)=>v+(.48+nail)*(v-(a[i-1]??0)))
 const out=new Float32Array(x.length*2)
 const taps=24
 for(let i=-taps;i<=taps;i++){
  const w=Math.PI*i/taps
  const gain=(i===0?.80:2*Math.sin(.40*Math.PI*i)/(Math.PI*i))*(.42+.5*Math.cos(w)+.08*Math.cos(2*w))
  for(let j=Math.ceil(Math.max(0,-i/2));j<x.length&&2*j+i<out.length;j++)out[2*j+i]+=x[j]*gain
 }
 for(let i=0;i<out.length;i++){
  const u=Math.min(1,i/96,(out.length-1-i)/384)
  out[i]*=u*u*(3-2*u)
 }
 return out
}
// Normalize the finite-width excitation without the former pickup EQ.
function releaseWave(e,params,i){
 const hz=440*2**((e.open+e.fret-69)/12),period=SR/hz
 const nearby=micResponse.slice().sort((a,b)=>Math.abs(Math.log(a.hz/hz))-Math.abs(Math.log(b.hz/hz)))
 const close=nearby.filter(t=>Math.abs(Math.log2(t.hz/hz))*12<1.1)
 const take=close.length?close[i%Math.min(4,close.length)]:nearby[0]
 const mic=take.db
 const length=648*2**(-e.fret/12)
 const pick=(params.position+3.5*Math.sin(4.12*i+1.7*e.g))/length
 const effort=Math.max(-1,Math.min(1,(e.g-.85)*5))
 const nail=Math.max(0,Math.min(1,params.nail+.09*Math.sin(i*3.99+e.v)+.19*effort))
 // Match the first-order allpass phase curvature to inharmonicity B.
 const omega=2*Math.PI/period
 const B=(params.touch?.stiffness??profile.stiffness)*(410/length)**2
 const c=6*B*period/(omega*omega)
 let D=Math.cbrt(c)
 for(let j=0;j<5;j++)D-=(D**3-D-c)/(3*D*D-1)
 const travel=period-2*Math.atan(D*Math.tan(omega/2))/omega
 const size=Math.floor(travel),fraction=travel-size
 const slope=params.touch?.slope??profile.slope*1.42
 const damping=Math.min(.26,slope/(8.686*hz*omega**2))
 const scale=3.8/params.t60
 const loss=Math.exp(-(60/params.t60-slope)/(8.686*hz))
 const fast=Math.max(0,(profile.loss[0]-60/3.8)*scale*1.6/(8.686*hz))
 const depth=params.depth*e.g/.88*(.91+.09*Math.sin(i*2.5+1.75))*(1+.24*effort)*(e.excitation??1)
 const init=new Float32Array(size+32)
 // Project a finite-width contact onto the travelling wave. The microphone
 // spectrum supplies a prior for radiated force; displacement falls as 1/h.
 for(let h=1;h<=profile.harmonics.length;h++){
  const angle=Math.PI*pick*h
  // Distribute the impulse over the fingertip. A moving release also
  // excites the quadrature component near a displacement node.
  const coupling=Math.sin(angle)
  const spread=.35*Math.min(1,h/4)
  const weight=Math.sqrt(coupling**2+spread**2)/(1+spread**2)**.5
  const phase=Math.atan2(spread*Math.cos(angle),coupling)+params.body*profile.phases[i%attacks.length][h-1]
  const delta=h===1?0:3.8*effort*Math.cos(h*1.65)+.86*Math.log2(h)*(nail-.52)*4+2.4*Math.sin(2.67*h+4*i)
  // The mic prior already includes a pick-position notch. Blend out
  // redundant attenuation and restore radiation lost in the delay loop.
  const lossComp=Math.min(6,.062*slope*(h*h-1))
  const db=profile.harmonics[h-1]+lossComp+delta+params.body*profile.trim[h-1]
  const correction=h<=12?Math.max(-8,Math.min(8,mic[3][h-1]-profile.harmonics[h-1])):0
  let level=params.touch?blendTouch(params.touch,params.nail,0,h-1):db+.34*params.body*correction
  const adjustment=e.response?.attack[h-1]??params.fretMap?.[e.fret-1]?.[h-1]
  if(params.touch && adjustment!=null)level+=4*params.nail*(1-params.nail)*adjustment
  const amp=depth*.335*10**(level/20)/h*(h===1?1:Math.sqrt(weight*1.28))
  for(let j=0;j<size+32;j++)init[j]+=amp*Math.sin(omega*h*((j<size?j:j-size-32)+.5)+phase)
 }
 return {...e,init,hz,damping,loss,fast,depth,nail,dispersion:(1-D)/(1+D),
  frac:(1-fraction)/(1+fraction),speed:1/(SR*(params.touch?.005+.002*nail:.017-.01*nail)),
  transient:params.texture?(e.contact??(params.touch?params.touch.noise.pad.map((x,k)=>x*(1-params.nail)+params.nail*params.touch.noise.nail[k]):contactNoise(take))):null,
  curve:radiation(hz,profile.curves[i%attacks.length],slope,mic,params.touch,params.nail,e.response)}
}
// Time-varying radiation correction on the outgoing wave only. The DC-free
// Fourier kernel samples one period at 32 locations. No secondary pitched source.
function blendTouch(t,nail,k,h){
 return t.pad[k][h]*(1-nail)+t.nail[k][h]*nail
}
function radiation(hz,curve,slope,mic,touch,nail,response){
 const windows=touch?touch.windows:profile.windows
 const offsets=new Int16Array(32)
 const frameSize=240
 const rows=windows.map((t,k)=>{
  const taps=new Float32Array(32)
  for(let m=0;m<32;m++){
   offsets[m]=Math.round(m*SR/hz/32)
   for(let j=0;j<12;j++){
    if(touch){
     const extra=response?response.decay[Math.min(k,response.decay.length-1)][j]:0
     const shift=blendTouch(touch,nail,k,j)-blendTouch(touch,nail,0,j)+extra*4*nail*(1-nail)
     const gain=(10**(shift/20)-1)/.74
     taps[m]+=gain*Math.cos(2*Math.PI*(j+1)*m/32)/16
     continue
    }
    const db=curve[k][j]+(Math.min(120,t)-20)*(.001*(profile.loss[0]+slope*((j+1)**2-1)))
    const corrected=db+Math.max(0,t-120)*profile.loss[j]*.001
    const row=Math.min(mic.length-1,Math.floor(t/10))
    const detail=mic[row][j]-mic[3][j]+(row-3)*.01*profile.loss[j]
    const blend=.58*Math.max(0,Math.min(1,(mic.length*10+75-t)/100))
    const gain=10**(Math.max(-11,Math.min(8,corrected*(1-blend)+detail*blend))*.051)-1
    taps[m]+=gain*Math.cos(2*Math.PI*(j+1)*m/32)/16
   }
  }
  return taps
 })
 const filters=[]
 for(let t=0;t<=windows.at(-1)+20;t+=frameSize/48){
  const ms=Math.max(0,t-20),i=windows.findIndex(v=>v>ms)
  const a=i<0?rows.length-1:i-1,b=i<0?a:i
  const f=a===b?0:(ms-windows[a])/(windows[b]-windows[a])
  filters.push(rows[a].map((x,j)=>x+(rows[b][j]-x)*f))
 }
 return {filters,offsets,frameSize}
}
// Four mutually coupled paths and two short all-pass diffusers. The room
// continues through the next strike; its tuning does not change with a fret.
function nearRoom(){
 const buf=new Float32Array(4096),b=new Float32Array(4096),c=new Float32Array(4096),d=new Float32Array(4096)
 const short=new Float32Array(1024),long=new Float32Array(1024)
 let ma=0,mb=0,mc=0,md=0
 return function(x,n){
  const k=n&4095,j=n&1023
  const p=short[(j-173)&1023]-.63*x
  short[j]=x+.63*p
  const q=long[(j-479)&1023]-.52*p
  long[j]=p+.52*q
  ma+=.62*(buf[(k-1061)&4095]-ma)
  mb+=.59*(b[(k-1349)&4095]-mb)
  mc+=.53*(c[(k-1801)&4095]-mc)
  md+=.48*(d[(k-2113)&4095]-md)
  const mid=(ma+mb+mc+md)*.5
  buf[k]=q+.77*(mid-ma)
  b[k]=p+.73*(mid-mb)
  c[k]=-q+.76*(mid-mc)
  d[k]=x+.73*(mid-md)
  return (ma-mb+mc+md)*.5
 }
}
export function stringPlayer(module,ref,params){
 const w=new WebAssembly.Instance(module).exports
 w.reset()
 const pcm=new Float32Array(w.memory.buffer,w.output(),128)
 const initial=new Float32Array(w.memory.buffer,w.initial(),1024)
 const shape=new Float32Array(w.memory.buffer,w.snapshot(),129)
 // Tap statistics constrain poles, not absolute bridge mobility.
 bodyModes.forEach(([freq,width,prom,level],i)=>{
  const theta=2*Math.PI*freq/SR
  const radius=Math.exp(-Math.PI*width/SR)
  const weight=Math.min(1.35,Math.sqrt(prom/6)*10**((level-6)/68))
  const s=.00145*Math.sqrt(params.body*weight)
  const radiation=weight*(freq<350?1.5:freq<500?.53:freq<1600?.69:1.16)
  w.mode(i,radius*Math.cos(theta),radius*Math.sin(theta),s,Math.sqrt(1-s*s),
    s?2*(1-radius)*radiation/s:0)
 })
 const events=ref.events.map((e,i)=>releaseWave(e,params,i))
 if(params.guardContact&&params.texture)for(const e of events){
  // The acoustic efficiency of a vibrating string is not the gain of nail noise.
  const weight=Math.min(1,2.5/(e.excitation??1))
  e.transient=cleanContact(e.transient).map(x=>x*weight)
  if(params.clean){
   const x=contactAt48(e.transient,e.nail)
   const level=e.depth*(.007+.012*e.nail)
   // Limit the loudest 8 ms of contact against the planned string level.
   let peak=0
   for(let j=0;j+384<=x.length;j+=96)peak=Math.max(peak,rms(x,j,j+384))
   const gain=Math.min(level,.062*e.g*.30/Math.max(peak,1e-8))
   // Once the finger has left the string, a second prolonged scrape
   // from the residual should not ride on top of the ringing string.
   e.tip=params.smoothReturn?x.map((v,i)=>{
    const age=Math.max(0,(i-336)/SR-.005)
    return v*gain*(.39+.12*e.nail)*Math.exp(-age/.012)
   }):x.map(v=>v*gain)
  }
 }
 // Short, decorrelated paths from a nearby microphone. The delay lengths
 // are in samples, independent of pitch. Keep the tail through each change.
 const history=new Float32Array(8192),room=new Float32Array(8192)
 const diffuse=nearRoom()
 let n=0,index=-1
 const end=events[events.length-1].end
 function block(dest){
  let i=0
  while(i<dest.length){
   if(events[index+1]?.at===n){
    const e=events[++index]
    initial.set(e.init)
    w.pluck(e.init.length-32,e.frac,e.dispersion,e.loss,e.damping,params.body,e.speed,e.fast,.2*e.depth*Math.sqrt(89/params.position),params.smoothReturn?1:0)
   }
   const next=events[index+1]?.at??Infinity
   const release=events[index]?.end??end
   const stop=Math.min(next,next-288>n?next-288:Infinity,n<release?release:Infinity)
   const count=Math.min(dest.length-i,128,stop-n)
   w.block(count,next-n<=288?.53:n>=release?.963:1)
   for(let j=0;j<count;j++,n++,i++){
    const e=events[index]
    let y=pcm[j]
    history[n&8191]=y
    if(e){
     const {filters,offsets,frameSize}=e.curve
     const u=(n-e.at)/frameSize,ix=Math.min(filters.length-2,Math.floor(u)),r=Math.min(1,u-ix)
     const a=filters[ix],b=filters[ix+1]
     let v=0
     for(let m=0;m<32;m++)v+=history[(n-offsets[m])&8191]*(a[m]+(b[m]-a[m])*r)
     y+=params.body*v
     if(params.smoothReturn){
      const fade=Math.min(1,(n-e.at)/72)
      y*=fade*fade*(3-2*fade)
     }
    }
    if(next-n<120){const u=(next-n)/120;y*=u*u*(3-2*u)}
    // A fingertip approaches the still vibrating string before release.
    const hit=next-n<=336?events[index+1]:e
    if(hit&&params.texture){
     const t=n-hit.at+336,k=t>>1,a=hit.transient
     if(hit.tip){
      y+=params.texture*(hit.tip[t]??0)
     }else if(k<a.length-1){
      const v=(t&1)?(a[k]+a[k+1])*.5:a[k]
      const prev=k>0?a[k-1]:0
      const release=params.touch?v:v+(.48+hit.nail)*(v-prev)
      y+=params.texture*hit.depth*(params.touch?.016:.007+.012*hit.nail)*release
     }
    }
    const r=n&8191
    const walls=.145*room[(r-257)&8191]-.092*room[(r-577)&8191]+
       .065*room[(r-905)&8191]-.058*room[(r-1371)&8191]+
       .046*room[(r-1973)&8191]+.038*room[(r-2551)&8191]-.03*room[(r-3693)&8191]
    room[r]=pcm[j]+walls*.82
    // Short-term relaxation at the bridge, then a slower decay.
    const age=e?(n-e.at)/SR:0
    const settle=1-.19*(1-Math.exp(-age*8))
    const late=.11*room[(r-4201)&8191]-.097*room[(r-5691)&8191]+.07*room[(r-7841)&8191]
    dest[i]=params.dry?y*settle:(y+params.body*(walls+.22*late+.102*diffuse(pcm[j],n)))*settle
   }
  }
 }
 return {block,shape:()=>{w.snapshot();return shape},position:()=>n}
}

export function render(module,ref,params){
 const a=new Float32Array(ref.audio.length)
 const player=stringPlayer(module,ref,params)
 player.block(a)
 return a
}
export function rms(a,start=0,end=a.length){
 let p=0
 for(let i=start;i<end;i++)p+=a[i]*a[i]
 return Math.sqrt(p/(end-start))
}
export function match(ref,raw){
 const peak=x=>x.reduce((m,v)=>Math.max(m,Math.abs(v)),0)
 const ratio=rms(ref.audio)/rms(raw)
 const gain=Math.min(.84/Math.max(peak(ref.audio),peak(raw)*ratio),.09/rms(ref.audio))
 return [gain,gain*ratio]
}
export function unpack(data){
 for(const ref of Object.values(data)){
  const shorts=new Int16Array(Uint8Array.from(atob(ref.pcm),c=>c.charCodeAt(0)).buffer)
  ref.audio=Float32Array.from(shorts,v=>v/32767)
  const decode=x=>Float32Array.from(new Int16Array(Uint8Array.from(atob(x),c=>c.charCodeAt(0)).buffer),v=>v/32767)
  ref.alternate=decode(ref.board)
  if(ref.monitor)ref.processed=decode(ref.monitor)
 }
 return data
}
