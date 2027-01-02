let audio,preview,active=[],cache=new Map()
let previewMuted=false
function setPreviewMuted(muted){
 previewMuted=muted
 if(preview)preview.monitor.gain.setTargetAtTime(muted?0:1,audio.currentTime,.015)
}
function syncPreviewBus(p=project){
 if(!audio)return
 const wantWood=typeof isWood228==='function'&&isWood228(p)
 if(preview&&!!preview.isWood228===wantWood)return
 if(preview){preview.out.disconnect();preview.monitor.disconnect()}
 // Keep the recorder on the score master. Ref Only mutes just the speakers.
 const monitor=audio.createGain()
 monitor.gain.value=previewMuted?0:1
 monitor.connect(audio.destination)
 preview=bus(audio,p,true,monitor,true)
 preview.monitor=monitor
 preview.out.gain.value=+$('vol').value/100
 if(typeof reconnectMeters==='function')reconnectMeters()
}
function resumeAudioIfNeeded(){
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
function isMobileAudioEnv(){
 if(typeof window!=='undefined'&&typeof window.matchMedia==='function'){
  try{if(window.matchMedia('(pointer: coarse)').matches)return true}catch{}
 }
 if(typeof navigator!=='undefined'&&typeof navigator.userAgent==='string'){
  if(/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent))return true
 }
 return false
}
function decodeCacheLimit(){
 return typeof navigator!=='undefined'&&navigator.deviceMemory&&navigator.deviceMemory<=2?200:320
}
function decodeBase64Bytes(b64){
 if(typeof Uint8Array.fromBase64==='function'){
  try{return Uint8Array.fromBase64(b64)}catch{}
 }
 const bin=atob(b64),len=bin.length,bytes=new Uint8Array(len)
 for(let i=0;i<len;i++)bytes[i]=bin.charCodeAt(i)
 return bytes
}
function context(){
 if(!audio){
  const hint=isMobileAudioEnv()?'playback':'interactive'
  try{audio=new AudioContext({sampleRate:48000,latencyHint:hint})}
  catch{
   try{audio=new AudioContext({sampleRate:48000})}
   catch{audio=new AudioContext()}
  }
 }
 syncPreviewBus(project)
 resumeAudioIfNeeded()
 return audio
}
const OGG_FALLBACK_CODECS={
 vorbis:{globalKey:'ogg-vorbis-decoder',ctor:'OggVorbisDecoder',asset:'./assets/ogg-vorbis-decoder.min.js'},
 opus:{globalKey:'ogg-opus-decoder',ctor:'OggOpusDecoder',asset:'./assets/ogg-opus-decoder.min.js'}
}
const oggScriptPromises=Object.create(null)
const oggDecoderPromises=Object.create(null)
const oggDecodeQueues=Object.create(null)
const oggNativeUnsupported=Object.create(null)

function detectOggCodec(bytes){
 if(!bytes||bytes.length<4)return null
 if(bytes[0]!==0x4f||bytes[1]!==0x67||bytes[2]!==0x67||bytes[3]!==0x53)return null
 const scan=bytes.subarray(0,Math.min(bytes.length,96))
 let head=''
 for(let i=0;i<scan.length;i++)head+=String.fromCharCode(scan[i])
 if(head.includes('OpusHead'))return 'opus'
 if(head.includes('\x01vorbis'))return 'vorbis'
 return null
}
function loadOggDecoderCtor(codec){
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
function getOggDecoder(codec){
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
function enqueueOggDecode(codec,task){
 const prev=oggDecodeQueues[codec]||Promise.resolve()
 const next=prev.then(task,task)
 oggDecodeQueues[codec]=next.then(()=>{},()=>{})
 return next
}
function copyChannelsToBuffer(buf,channelData,length){
 for(let c=0;c<channelData.length;c++){
  const src=channelData[c]
  const view=src.length===length?src:src.subarray(0,length)
  if(typeof buf.copyToChannel==='function')buf.copyToChannel(view,c)
  else buf.getChannelData(c).set(view)
 }
 return buf
}
function linearResampleBuffer(ctx,channelData,length,srcRate,targetRate){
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
async function decodedToAudioBuffer(ctx,decoded){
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
async function decodeOggViaWasm(bytes,codec,ctx){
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
async function decodeAudioBytes(bytes){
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
function decodeCacheKey(id,profileOrProject,sampleRate){
 const sr=Number(sampleRate)||(audio&&audio.sampleRate)||48000
 const scope=profileOrProject!==undefined?profileOrProject:(typeof project!=='undefined'?project:null)
 const digest=typeof getInstrumentCacheDigest==='function'?getInstrumentCacheDigest(scope):'wood228@1'
 return digest+'@'+sr+':'+id
}
function decode(id,profileOrProject){
 if(typeof id==='object'){
  if(typeof id.createAsync==='function'&&typeof running!=='undefined'&&running){
   return id.createAsync()
  }
  return Promise.resolve(id.create())
 }
 if(id.startsWith('node:'))return nodeAudio(id,profileOrProject)
 if(id.startsWith('hit_')||id.startsWith('kick_'))return impactBuffer(id,profileOrProject)
 const ctx=audio||context()
 const key=decodeCacheKey(id,profileOrProject,ctx.sampleRate)
 if(cache.has(key)){let entry=cache.get(key);cache.delete(key);cache.set(key,entry)}
 if(!cache.has(key)){
  const limit=decodeCacheLimit()
  while(cache.size>=limit)cache.delete(cache.keys().next().value)
  const bytes=decodeBase64Bytes(bank[id][4])
  cache.set(key,decodeAudioBytes(bytes).catch(()=>{
   cache.delete(key)
   const en=typeof window!=='undefined'&&window.GenmuI18n?.getLang?.()==='en'
   throw Error(en?'Unable to decode guitar audio sample. Please refresh or try a modern browser.':'无法解码吉他录音，请刷新重试或更换新版浏览器。')
  }))
 }
 return cache.get(key)
}
