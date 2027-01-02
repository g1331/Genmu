// Fold the actual open string period. The partials that have a node under
// the touching finger add in phase. Adjacent modes mostly cancel.
import { editorSession } from '../shared/session.js';
import { bankProvider } from '../instrument/bank-provider.js';
import { getInstrumentCacheDigest } from '../instrument/instrument-profile.js';
import { std, isStringTapH } from '../score/model.js';
import { context, decode } from '../audio/decode.js';
import { hitEvent } from './strike.js';

export const nodeBuffers=new Map()
export async function nodeAudio(id,profileOrProject){
 const ctx=context()
 const activeBank=bankProvider.getBank()
 const bank=activeBank||{}
 const scope=profileOrProject!==undefined?profileOrProject:editorSession.getProject()
 const digest=getInstrumentCacheDigest(scope)
 const bankToken=bankProvider.getBankToken(activeBank)
 const cacheKey=digest+'@'+ctx.sampleRate+'@'+bankToken+':'+id
 if(nodeBuffers.has(cacheKey))return nodeBuffers.get(cacheKey)
 const job=(async()=>{
  let [,s,n,l]=id.split(':').map(Number),key=s+'_0_'+l,raw=await decode(key,profileOrProject)
  let [ms,,,cents]=bank[key],sr=raw.sampleRate,src=raw.getChannelData(0)
  let period=sr/(440*2**((std[s]-69+cents/100)/12)),hop=period/n
  let start=Math.round(sr*(ms*.001+.018)),len=Math.min(src.length-start-Math.ceil(3*period)-2,sr*5)
  let b=ctx.createBuffer(1,len,sr),a=b.getChannelData(0)
  for(let h=0;h<n*3;h++){
   let shift=h*hop,base=Math.floor(shift)+start,mix=shift-Math.floor(shift)
   let w=(h<n||h>=2*n?.25:.5)/n
   for(let i=0;i<len;i++)a[i]+=w*(src[base+i]*(1-mix)+src[base+i+1]*mix)
  }
  let rms=0,count=Math.min(Math.floor(sr*.35),len)
  for(let j=0;j<count;j++)rms+=a[j]*a[j]
  let scale=Math.min(18,.063/Math.max(.002,Math.sqrt(rms/count)))
  for(let j=0;j<len;j++)a[j]*=scale
  return b
 })()
 job.catch(()=>{
  if(nodeBuffers.get(cacheKey)===job)nodeBuffers.delete(cacheKey)
 })
 if(nodeBuffers.size>36)nodeBuffers.delete(nodeBuffers.keys().next().value)
 nodeBuffers.set(cacheKey,job)
 return job
}
// One hand landing, several strings. The order and force of each contact are
// separate from the common strike. Rebound unlocks the sustained harmonics.
export function strikeNodes(events,c,order,t,beat,shift,from,human,p){
 const hit=order.filter(s=>typeof isStringTapH==='function'?isStringTapH(c,s):!!c.fx?.[s]?.tapH)
 if(!hit.length||beat<from-.00001)return
 let v=hit.reduce((sum,s)=>sum+(c.fx?.[s]?.force??c.v),0)/hit.length
 let weight=(p.tapForce??76)/76*(v/88)**1.15
 if(weight<=0)return
 let count=hit.length,slot=(Math.round(t/120)+hit[0]+Math.floor(beat*5))%16
 let at=Math.max(from,beat+shift),angle=human*Math.sin(slot*7.31),near=(c.fx?.[hit[0]]?.touch??c.f[hit[0]])>=17
 let strength=weight*(.58+.42*Math.sqrt(count/6))*(1+angle*.10)
 let body=hitEvent([0,72,'tap',near?2:3,1],slot,beat,0,from)
 body.at=at;body.end=at+.24;body.fx={hand:true};body.gain=strength*(near?.55:.49)
 // Let the edge of the hand graze unscored strings next to the grip.
 // Written strings already have their own response.
 const lo=Math.min(...order),hi=Math.max(...order)
 body.fx.adjacentStrings=[]
 for(let s=0;s<6;s++){
  if(c.f[s]!=null||p.guard?.[s]||c.guard?.[s]||c.fx?.[s]?.hold==='damp'||c.fx?.[s]?.dead)continue
  if(s>=lo-1&&s<=hi+1&&hit.some(h=>Math.abs(h-s)<=count))
   body.fx.adjacentStrings.push(s)
 }
 body.detune=-118+angle*52
 events.push(body)
 if(near){
  let low=hitEvent([0,64,'body',2,0],slot,beat,0,from)
  low.fx={hand:true};low.gain=.49*strength;events.push(low)
 }
 // The pad also lands on the fingerboard or near the soundhole.
 let pad=[0,2,4,6][slot%4]
 events.push({at,beat,end:at+.088,s:6,id:'tap'+pad,delay:.001,
  gain:strength*(near?.76:.69),detune:angle*67-(near?140:60),fx:{fingerPad:true}})
 let j=(slot*3+2)%7
 events.push({at:at+.0014,beat,end:at+.093,s:6,id:'slap'+j,delay:.001,
  gain:strength*.89*[.68,1,.95,1.28,.86,1,1][j],detune:angle*96+74,fx:{wire:true}})
}
// Equalisation common to both the realtime and offline paths. Separate
// air, wood and string response before the room and bus compressor.
export function bridgeResponse(ctx,input,output){
 let current=input
 function filter(type,f,q,db){
  let stage=ctx.createBiquadFilter()
  stage.type=type;stage.frequency.value=f;stage.Q.value=q;stage.gain.value=db
  current.connect(stage);current=stage
 }
 filter('highpass',48,.71,0)
 filter('peaking',154,1.82,.14)
 filter('peaking',326,1.02,-1.0)
 filter('peaking',628,2.15,.4)
 filter('peaking',879,1.68,-1.5)
 filter('peaking',1750,2.1,2.25)
 filter('peaking',3210,1.4,-1.18)
 filter('highshelf',6350,.72,1.0)
 current.connect(output)
}
