// Broad, compliant palm at the rim. The pressure pulse is spread in time.
// The fastest contact excites the wood and skin, then the air and back continue
// to move after pressure has started to relax. The shared modes run in parallel.
function palmContact(data,sr,raw,wood,edge,layer,rand){
 const force=[.68,1,1.22][layer],jitter=rand()-.5
 const duration=(.0042+.0012*jitter)/force,follow=duration*1.18+.001*rand()
 const size=Math.round(.016*sr),pulse=new Float32Array(size)
 const modeHz=[83.8+4.2*jitter,164+4.7*jitter,202+3*jitter,322,492,816,1310]
 let slow=0,high=0,colour=0
 for(let i=0;i<data.length;i++){
  const t=i/sr,press=Math.min(1,t/.00055)
  if(i<size){
   const a=Math.min(1,t/duration),b=clamp((t-follow)/(.0026/force),0,1)
   pulse[i]=(2*Math.sin(Math.PI*a)**2-.39*Math.sin(Math.PI*b)**2)/(sr*duration)
  }
  const x=raw[i]||0,w=wood[i]||0
  slow+=.028*(x-slow);high+=.26*(w-high);colour+=.37*((edge[i]||0)-colour)
  data[i]=press*((x-slow)*.38*Math.exp(-t*19)+(.61*high+.29*w+.16*colour)*Math.exp(-t*48)*force)
 }
 for(let [k,hz] of modeHz.entries()){
  let decay=[13,16,34,48,63,88,101][k]*(1+.10*jitter)
  let amp=[1.22,.77,.185,.14,.095,.088,.059][k]*((k<2?1:force)*(1+.06*jitter))
  let z=2*Math.PI*hz/sr,rot=Math.cos(z),sin=Math.sin(z),q=0,v=0
  let loss=Math.exp(-decay/sr)
  for(let i=0;i<data.length;i++){
   let t=i/sr
   if(i<size)v+=amp*pulse[i]
   let d=t<.022&&k>=2?loss*.99957:loss
   let real=q*rot+v*sin;v=(v*rot-q*sin)*d;q=real*d
   data[i]+=q
  }
 }
}
