// Resolve the musical onset per recording instead of using the first non-zero
// sample. A recording can include a quiet touch well before the release.
const pickStarts=new WeakMap()
export function measuredAttack(buf){
 if(pickStarts.has(buf))return pickStarts.get(buf)
 const x=buf.getChannelData(0),sr=buf.sampleRate,n=Math.min(x.length,Math.floor(sr*.132)),width=Math.ceil(sr*.0025)
 let e=0,pk=0,at=0
 const energy=new Float32Array(n)
 for(let j=0;j<n;j++){
  e+=x[j]*x[j]-(j>=width?x[j-width]*x[j-width]:0)
  energy[j]=e
  if(e>pk)pk=e
 }
 while(at<n-1&&energy[at]<pk*.0484)at++
 let time=Math.max(0,(at-.5*width)/sr)
 pickStarts.set(buf,time)
 return time
}