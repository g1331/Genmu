// Offline partial-envelope transfer. Only the magnitudes of the reference
// enter the output. Keep the waveguide phase, noise, contact and late decay.
function shapeNoteBody(input,reference,events,strength=.78){
 const sr=48000,output=input.slice(),hop=384,half=hop*2
 if(input.length!==reference.length)throw Error('Reference timeline mismatch')
 const window=Float64Array.from({length:2*half},(_,i)=>.5-.5*Math.cos(Math.PI*i/half))
 const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x)
 for(const [idx,e] of events.entries()){
  const size=Math.min(e.end,events[idx+1]?.at??input.length,input.length)-e.at
  if(size<3*half)continue
  const hz=440*2**((e.open+e.fret-69)/12)
  const finish=Math.min(size-336,.54*sr),start=Math.min(1920,size*.22)
  const rise=Math.min(.048*sr,size*.22),fall=Math.min(.24*sr,size*.31)
  const bins=Array.from({length:12},(_,h)=>{
   const w=2*Math.PI*hz*(h+1)/sr
   return [Float64Array.from(window,(_,i)=>Math.cos(w*i)),Float64Array.from(window,(_,i)=>Math.sin(w*i))]
  })
  const previous=new Float64Array(bins.length)
  const delta=new Float64Array(size)
  for(let center=half;center<finish+half&&center+half<=size;center+=hop){
   const offset=center-half
   let p=0,q=0
   const partials=bins.map(([cos,sin])=>{
    let x=0,y=0,u=0,v=0
    for(let j=0;j<window.length;j+=2){
     const t=e.at+offset+j
     const a=input[t]*window[j],b=reference[t]*window[j]
     x+=a*cos[j];y+=a*sin[j];u+=b*cos[j];v+=b*sin[j]
    }
    const power=x*x+y*y,ref=u*u+v*v
    p+=power;q+=ref
    return {x,y,power,ref}
   })
   if(p<1e-8||q<1e-8)continue
   const gains=partials.map(({power,ref},h)=>{
    const db=10*Math.log10((ref/q+.00008)/(power/p+.00008))
    const limit=h===0?2.5:h===1?12:8
    const target=strength*Math.max(-limit,Math.min(limit,db))
    previous[h]+=(target-previous[h])*(center===half?1:.45)
    return 10**(previous[h]/20)
   })
   const norm=Math.sqrt(p/partials.reduce((s,a,h)=>s+a.power*gains[h]**2,0))
   partials.forEach(({x,y},h)=>{
    const [cos,sin]=bins[h]
    // Hann projection at half rate and fourfold overlap-add.
    const factor=(gains[h]*norm-1)*2/half
    for(let j=0;j<window.length;j++)delta[offset+j]+=factor*(x*cos[j]+y*sin[j])*window[j]
   })
  }
  for(let i=Math.ceil(start);i<finish;i++){
   const mix=smooth((i-start)/rise)*smooth((finish-i)/fall)
   output[e.at+i]+=mix*delta[i]
  }
 }
 return output
}
module.exports={shapeNoteBody}
