import { audioSession } from './session.js';
import { editorSession } from '../shared/session.js';
import { bankProvider } from '../instrument/bank-provider.js';
import { getInstrumentCacheDigest } from '../instrument/instrument-profile.js';
import { isWood228 } from '../engine/wood228.js';
import { bus } from './mix.js';
import { nodeAudio } from '../engine/harmonics.js';
import { impactBuffer } from '../engine/strike.js';

export function setPreviewMuted(muted){
 audioSession.previewMuted=muted
 if(audioSession.preview&&audioSession.audio){
  audioSession.preview.monitor.gain.setTargetAtTime(muted?0:1,audioSession.audio.currentTime,.015)
 }
}
export function syncPreviewBus(p=editorSession.getProject()){
 const audio=audioSession.audio
 if(!audio)return
 const wantWood=isWood228(p)
 if(audioSession.preview&&!!audioSession.preview.isWood228===wantWood)return
 if(audioSession.preview){audioSession.preview.out.disconnect();audioSession.preview.monitor.disconnect()}
 // Keep the recorder on the score master. Ref Only mutes just the speakers.
 const monitor=audio.createGain()
 monitor.gain.value=audioSession.previewMuted?0:1
 monitor.connect(audio.destination)
 const preview=bus(audio,p,true,monitor,true)
 preview.monitor=monitor
 const volEl=editorSession.getEl('vol')
 preview.out.gain.value=(volEl?+volEl.value:78)/100
 audioSession.preview=preview
 editorSession.reconnectMeters()
}
export function resumeAudioIfNeeded(){
 const audio=audioSession.audio
 if(audio&&(audio.state==='suspended'||audio.state==='interrupted')){
  audio.resume().catch(()=>{})
 }
}
if(typeof window!=='undefined'&&typeof window.addEventListener==='function'&&!window.__genmuAudioUnlockBound){
 window.__genmuAudioUnlockBound=true
 const unlock=()=>resumeAudioIfNeeded()
 window.addEventListener('pointerdown',unlock,{passive:true,capture:true})
 window.addEventListener('touchend',unlock,{passive:true,capture:true})
 window.addEventListener('keydown',unlock,{passive:true,capture:true})
 if(typeof document!=='undefined'&&typeof document.addEventListener==='function'){
  document.addEventListener('visibilitychange',()=>{
   if(document.visibilityState==='visible')resumeAudioIfNeeded()
  })
 }
}
export function isMobileAudioEnv(){
 if(typeof window!=='undefined'&&typeof window.matchMedia==='function'){
  try{if(window.matchMedia('(pointer: coarse)').matches)return true}catch{}
 }
 if(typeof navigator!=='undefined'&&typeof navigator.userAgent==='string'){
  if(/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent))return true
 }
 return false
}
export function decodeCacheLimit(){
 return typeof navigator!=='undefined'&&navigator.deviceMemory&&navigator.deviceMemory<=2?200:320
}
export function decodeBase64Bytes(b64){
 if(typeof Uint8Array.fromBase64==='function'){
  try{return Uint8Array.fromBase64(b64)}catch{}
 }
 const bin=atob(b64),len=bin.length,bytes=new Uint8Array(len)
 for(let i=0;i<len;i++)bytes[i]=bin.charCodeAt(i)
 return bytes
}
export function context(){
 if(!audioSession.audio){
  const hint=isMobileAudioEnv()?'playback':'interactive'
  try{audioSession.audio=new AudioContext({sampleRate:48000,latencyHint:hint})}
  catch{
   try{audioSession.audio=new AudioContext({sampleRate:48000})}
   catch{audioSession.audio=new AudioContext()}
  }
 }
 syncPreviewBus(editorSession.getProject())
 resumeAudioIfNeeded()
 return audioSession.audio
}
export const OGG_FALLBACK_CODECS={
 vorbis:{globalKey:'ogg-vorbis-decoder',ctor:'OggVorbisDecoder',asset:'./assets/ogg-vorbis-decoder.min.js'},
 opus:{globalKey:'ogg-opus-decoder',ctor:'OggOpusDecoder',asset:'./assets/ogg-opus-decoder.min.js'}
}
export const oggScriptPromises=Object.create(null)
export const oggDecoderPromises=Object.create(null)
export const oggDecodeQueues=Object.create(null)
export const oggNativeUnsupported=Object.create(null)

export function detectOggCodec(bytes){
 if(!bytes||bytes.length<4)return null
 if(bytes[0]!==0x4f||bytes[1]!==0x67||bytes[2]!==0x67||bytes[3]!==0x53)return null
 const scan=bytes.subarray(0,Math.min(bytes.length,96))
 let head=''
 for(let i=0;i<scan.length;i++)head+=String.fromCharCode(scan[i])
 if(head.includes('OpusHead'))return 'opus'
 if(head.includes('\x01vorbis'))return 'vorbis'
 return null
}
export function loadOggDecoderCtor(codec){
 const meta=OGG_FALLBACK_CODECS[codec]
 if(!meta)return Promise.reject(Error('Unsupported Ogg fallback codec: '+codec))
 const existing=globalThis?.[meta.globalKey]?.[meta.ctor]
 if(typeof existing==='function')return Promise.resolve(existing)
 if(!oggScriptPromises[codec]){
  oggScriptPromises[codec]=new Promise((resolve,reject)=>{
   if(typeof document==='undefined'||typeof document.createElement!=='function'){
    reject(Error('Ogg fallback decoder script loader requires a browser document'))
    return
   }
   let url=(typeof window!=='undefined'&&window.__GENMU_OGG_DECODER_URLS__?.[codec])||meta.asset
   let blobUrl=null
   const inlineB64=typeof window!=='undefined'&&window.__GENMU_INLINE_OGG_DECODERS__?.[codec]
   if(typeof inlineB64==='string'&&inlineB64.length&&typeof Blob==='function'&&typeof URL!=='undefined'&&typeof URL.createObjectURL==='function'){
    const scriptBytes=decodeBase64Bytes(inlineB64)
    blobUrl=URL.createObjectURL(new Blob([scriptBytes],{type:'text/javascript;charset=utf-8'}))
    url=blobUrl
   }
   const revoke=()=>{if(blobUrl){try{URL.revokeObjectURL(blobUrl)}catch{}blobUrl=null}}
   const sc=document.createElement('script')
   sc.src=url
   sc.charset='UTF-8'
   sc.async=true
   sc.onload=()=>{
    revoke()
    const ctor=globalThis?.[meta.globalKey]?.[meta.ctor]
    if(typeof ctor==='function')resolve(ctor)
    else reject(Error('Ogg fallback decoder global missing after loading '+meta.asset))
   }
   sc.onerror=()=>{
    revoke()
    if(sc.parentNode)sc.parentNode.removeChild(sc)
    reject(Error('Failed to load Ogg fallback decoder script: '+meta.asset))
   }
   ;(document.head||document.documentElement).appendChild(sc)
  }).catch(err=>{
   delete oggScriptPromises[codec]
   throw err
  })
 }
 return oggScriptPromises[codec]
}
export function getOggDecoder(codec){
 if(!oggDecoderPromises[codec]){
  oggDecoderPromises[codec]=loadOggDecoderCtor(codec).then(async Ctor=>{
   const dec=new Ctor()
   await dec.ready
   return dec
  }).catch(err=>{
   delete oggDecoderPromises[codec]
   throw err
  })
 }
 return oggDecoderPromises[codec]
}
export function enqueueOggDecode(codec,task){
 const prev=oggDecodeQueues[codec]||Promise.resolve()
 const next=prev.then(task,task)
 oggDecodeQueues[codec]=next.then(()=>{},()=>{})
 return next
}
export function copyChannelsToBuffer(buf,channelData,length){
 for(let c=0;c<channelData.length;c++){
  const src=channelData[c]
  const view=src.length===length?src:src.subarray(0,length)
  if(typeof buf.copyToChannel==='function')buf.copyToChannel(view,c)
  else buf.getChannelData(c).set(view)
 }
 return buf
}
export function linearResampleBuffer(ctx,channelData,length,srcRate,targetRate){
 const outLen=Math.max(1,Math.round(length*targetRate/srcRate))
 const out=ctx.createBuffer(channelData.length,outLen,targetRate)
 const ratio=srcRate/targetRate,last=length-1
 for(let c=0;c<channelData.length;c++){
  const src=channelData[c],dst=out.getChannelData(c)
  for(let i=0;i<outLen;i++){
   const pos=i*ratio,idx=pos|0,frac=pos-idx
   const a=src[idx<last?idx:last],b=src[idx+1<last?idx+1:last]
   dst[i]=a+(b-a)*frac
  }
 }
 return out
}
export async function decodedToAudioBuffer(ctx,decoded){
 const channels=decoded.channelData.length
 const length=decoded.samplesDecoded
 const srcRate=Number(decoded.sampleRate)||ctx.sampleRate||48000
 const targetRate=Number(ctx.sampleRate)||srcRate
 if(srcRate===targetRate){
  return copyChannelsToBuffer(ctx.createBuffer(channels,length,srcRate),decoded.channelData,length)
 }
 const OfflineCtx=typeof OfflineAudioContext!=='undefined'?OfflineAudioContext:(typeof webkitOfflineAudioContext!=='undefined'?webkitOfflineAudioContext:null)
 if(OfflineCtx){
  try{
   const rawBuf=copyChannelsToBuffer(ctx.createBuffer(channels,length,srcRate),decoded.channelData,length)
   const outLen=Math.max(1,Math.round(length*targetRate/srcRate))
   const off=new OfflineCtx(channels,outLen,targetRate)
   const node=off.createBufferSource()
   node.buffer=rawBuf
   node.connect(off.destination)
   node.start(0)
   const rendered=off.startRendering()
   if(rendered&&typeof rendered.then==='function')return await rendered
  }catch{}
 }
 try{
  return linearResampleBuffer(ctx,decoded.channelData,length,srcRate,targetRate)
 }catch{
  return copyChannelsToBuffer(ctx.createBuffer(channels,length,srcRate),decoded.channelData,length)
 }
}
export async function decodeOggViaWasm(bytes,codec,ctx){
 const decoded=await enqueueOggDecode(codec,async ()=>{
  const dec=await getOggDecoder(codec)
  try{
   return await dec.decodeFile(bytes)
  }catch(err){
   try{await dec.reset()}catch{}
   throw err
  }
 })
 if(!decoded||!Array.isArray(decoded.channelData)||!decoded.channelData.length||!(decoded.samplesDecoded>0)){
  throw Error('WASM Ogg decoder returned empty audio ('+codec+')')
 }
 return decodedToAudioBuffer(ctx,decoded)
}
export async function decodeAudioBytes(bytes){
 const ctx=context()
 const oggCodec=detectOggCodec(bytes)
 const forceFallback=typeof window!=='undefined'&&Boolean(window.__GENMU_FORCE_OGG_FALLBACK__)
 if(oggCodec&&(forceFallback||oggNativeUnsupported[oggCodec])){
  return decodeOggViaWasm(bytes,oggCodec,ctx)
 }
 try{
  // Pass a fresh copy so WebKit detaching the buffer on rejection never corrupts `bytes`.
  const copy=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)
  return await ctx.decodeAudioData(copy)
 }catch(nativeErr){
  if(oggCodec){
   const buf=await decodeOggViaWasm(bytes,oggCodec,ctx)
   oggNativeUnsupported[oggCodec]=true
   return buf
  }
  throw nativeErr
 }
}
export function decodeCacheKey(id,profileOrProject,sampleRate,bankObj){
 const sr=Number(sampleRate)||(audioSession.audio&&audioSession.audio.sampleRate)||48000
 const scope=profileOrProject!==undefined?profileOrProject:editorSession.getProject()
 const digest=getInstrumentCacheDigest(scope)
 const bankToken=bankProvider.getBankToken(bankObj)
 return digest+'@'+sr+'@'+bankToken+':'+id
}
function resolveDecodeArgs(profileOrProjectOrOpts,maybeOpts){
 if(maybeOpts&&typeof maybeOpts==='object'){
  return {profileOrProject:profileOrProjectOrOpts,offline:maybeOpts.offline===true}
 }
 if(
  profileOrProjectOrOpts&&
  typeof profileOrProjectOrOpts==='object'&&
  !Array.isArray(profileOrProjectOrOpts)&&
  'offline' in profileOrProjectOrOpts&&
  !profileOrProjectOrOpts.officialExcluded&&
  !Array.isArray(profileOrProjectOrOpts.bars)&&
  !Array.isArray(profileOrProjectOrOpts.tracks)&&
  !profileOrProjectOrOpts.instrument
 ){
  return {
   profileOrProject:profileOrProjectOrOpts.profileOrProject,
   offline:profileOrProjectOrOpts.offline===true
  }
 }
 return {profileOrProject:profileOrProjectOrOpts,offline:false}
}
function decodeImpl(id,profileOrProjectOrOpts,maybeOpts){
 const {profileOrProject,offline}=resolveDecodeArgs(profileOrProjectOrOpts,maybeOpts)
 audioSession.notifyDecode(id,profileOrProject)
 if(typeof id==='object'){
  if(!offline&&typeof id.createAsync==='function'&&editorSession.isRunning()){
   return id.createAsync()
  }
  return Promise.resolve(id.create())
 }
 if(id.startsWith('node:'))return nodeAudio(id,profileOrProject)
 if(id.startsWith('hit_')||id.startsWith('kick_'))return impactBuffer(id,profileOrProject)
 const ctx=audioSession.audio||context()
 const cache=audioSession.cache
 const activeBank=bankProvider.getBank()
 const bank=activeBank||{}
 const key=decodeCacheKey(id,profileOrProject,ctx.sampleRate,activeBank)
 if(cache.has(key)){let entry=cache.get(key);cache.delete(key);cache.set(key,entry)}
 if(!cache.has(key)){
  const limit=decodeCacheLimit()
  while(cache.size>=limit)cache.delete(cache.keys().next().value)
  const bytes=decodeBase64Bytes(bank[id][4])
  let pending
  pending=decodeAudioBytes(bytes).catch(()=>{
   if(cache.get(key)===pending)cache.delete(key)
   const en=typeof window!=='undefined'&&window.GenmuI18n?.getLang?.()==='en'
   throw Error(en?'Unable to decode guitar audio sample. Please refresh or try a modern browser.':'无法解码吉他录音，请刷新重试或更换新版浏览器。')
  })
  cache.set(key,pending)
 }
 return cache.get(key)
}
audioSession.setDecodeImpl(decodeImpl)

export function decode(id,profileOrProject,opts){
 if(opts!==undefined)return audioSession.decodeFn(id,profileOrProject,opts)
 if(profileOrProject!==undefined)return audioSession.decodeFn(id,profileOrProject)
 return audioSession.decodeFn(id)
}
