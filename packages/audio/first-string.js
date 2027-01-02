// The standalone file carries its own worker, WASM and calibrated parameters.
// Only eligible notes reach the worker. The original score and shared bus stay intact.
import { decodeBase64Bytes } from './decode.js';
import { bus } from './mix.js';
import { voice } from './voice.js';
import { eventAudio } from '../engine/slide.js';
import { normalizePlaybackEngine } from '../engine/wood228.js';

const FIRST_STRING_WORKER_B64=typeof __GENMU_FIRST_STRING_WORKER_B64__!=='undefined'?__GENMU_FIRST_STRING_WORKER_B64__:''

export const firstStringEngine=(()=>{
 const jobs=new Map()
 let worker,sequence=0
 function compute(plan,reference){
  if(!worker){
   const workerUrl=typeof window!=='undefined'&&window.__GENMU_WORKER_URLS__?.firstString
   if(workerUrl){
    worker=new Worker(workerUrl)
   }else if(FIRST_STRING_WORKER_B64&&typeof Blob==='function'&&typeof URL!=='undefined'&&typeof URL.createObjectURL==='function'){
    const bytes=decodeBase64Bytes(FIRST_STRING_WORKER_B64)
    const url=URL.createObjectURL(new Blob([bytes],{type:'text/javascript;charset=utf-8'}))
    try{worker=new Worker(url)}finally{URL.revokeObjectURL(url)}
   }else{
    return Promise.reject(Error('一弦模型启动失败，请切回经典音色。'))
   }
   worker.onmessage=({data:{key,error,pcm}})=>{
    const job=jobs.get(key)
    jobs.delete(key)
    if(error)job.reject(Error(error));else job.resolve(pcm)
   }
   worker.onerror=()=>{
    worker.terminate();worker=null
    for(const job of jobs.values())job.reject(Error('一弦模型启动失败，请切回经典音色。'))
    jobs.clear()
   }
  }
  const key=++sequence
  return new Promise((resolve,reject)=>{
   jobs.set(key,{resolve,reject})
   worker.postMessage({key,plan,reference},[reference.buffer])
  })
 }
 function eligible(e){
  const f=e.fx
  return e.s===0&&!e.sweep&&!e.mute&&!e.path&&!e.pegDetune&&!f.entry&&!f.exit&&!f.link&&!f.slide&&
   !f.glideIn&&!f.bend&&!f.vib&&!f.neckVib&&!e.tailVib&&!e.neckTail&&!f.natural&&!f.octaveNode&&
   !f.am&&!f.tapH&&!f.handTap&&!f.brush&&!f.rake&&!f.fan&&!f.dead&&!f.model&&!f.legato&&
   !f.caught&&!f.fullStop&&!f.leftVoice&&f.pitch==null&&f.pressure==null&&
   e.midiOpen>=40&&e.midiOpen+e.f<=88&&e.end-e.at>=.045&&e.end-e.at<=10&&e.velocity>0
 }
 const sr=48000
 function power(x){
  let p=0
  for(let i=0;i<x.length;i++)p+=x[i]*x[i]
  return Math.sqrt(p/x.length)
 }
 async function sound(notes,options,at,end){
  const origin=notes[0].at-.085
  const frames=Math.ceil((end-origin)*sr)
  const events=notes.map(e=>({open:e.midiOpen,fret:e.f,at:Math.round((e.at-origin)*sr),
   end:Math.round((e.end-origin)*sr),v:e.velocity,g:.86*e.velocity/82}))
  // Follow the same reference projection and post-bus gain matching as the lab.
  const buffers=await Promise.all(notes.map(eventAudio))
  async function mix(buf,gain){
   const ctx=new OfflineAudioContext(2,frames,sr),b=bus(ctx,options,false)
   if(buf){
    const s=ctx.createBufferSource(),amp=ctx.createGain()
    s.buffer=buf;amp.gain.value=gain;s.connect(amp);amp.connect(b.input);s.start()
   }else notes.forEach((e,i)=>voice(ctx,b,{...e,roleDb:0,fx:{...e.fx}},buffers[i],-origin))
   const y=await ctx.startRendering(),r=y.getChannelData(1)
   return y.getChannelData(0).map((v,i)=>(v+r[i])*.5)
  }
  const reference=await mix(),target=power(reference)
  const pcm=await compute({events,frames},reference)
  const buffer=new AudioBuffer({numberOfChannels:1,length:frames,sampleRate:sr})
  buffer.copyToChannel(pcm,0)
  let gain=1
  for(let pass=0;pass<2;pass++)gain*=target/power(await mix(buffer,gain))
  if(!Number.isFinite(gain)||!pcm.every(Number.isFinite))throw Error('一弦音量异常，请切回经典音色。')
  const clip=pcm.subarray(Math.round((at-origin)*sr))
  const y=new AudioBuffer({numberOfChannels:1,length:clip.length,sampleRate:sr})
  const out=y.getChannelData(0)
  // Apply per-note balance after matching, so the gain calibration cannot undo it.
  let next=1,level=10**((notes[0].roleDb??0)/20),nextLevel=level
  for(let i=0;i<out.length;i++){
   if(next<notes.length&&i>=(notes[next].at-at-.006)*sr)nextLevel=10**((notes[next++].roleDb??0)/20)
   level+=(nextLevel-level)*.012
   out[i]=clip[i]*gain*level*Math.min(1,i/48,(out.length-i-1)/480)
  }
  return y
 }
 function arrange(p,notes,from=0){
  const effEngine=typeof normalizePlaybackEngine==='function'?normalizePlaybackEngine(p?.firstString):p?.firstString
  if(effEngine!=='e16')return notes
  const result=[],options={tone:p.tone,room:p.room,hitVolume:p.hitVolume,firstString:'e16'}
  let group=[]
  // Bound render-ahead cost and working memory. Stop a phrase at an
  // intervening gesture, keeping slide landings and their original attack.
  function flush(boundary=Infinity){
   if(!group.length)return
   const part=group,at=Math.max(from,part[0].at-.007)
   const last=part.at(-1)
   const end=Math.max(last.end,Math.min(last.end+.14,boundary))
   let pending
   const id={create:()=>pending??=sound(part,options,at,end)}
   result.push({s:0,at,end,id,fx:{physicalString:true}})
   group=[]
  }
  for(const e of notes){
   if(e.s!==0){result.push(e);continue}
   const previous=group.at(-1)
   const plain=eligible(e)
   if(previous&&(!plain||e.at-previous.end>.65||e.at-group[0].at>4||
                 e.at-previous.at<1/sr))flush(e.at)
   if(plain)group.push(e)
   else result.push(e)
  }
  flush()
  return result.sort((a,b)=>a.at-b.at)
 }
 return {arrange,eligible}
})()
