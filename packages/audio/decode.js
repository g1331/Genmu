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
function decode(id){
 if(typeof id==='object'){
  if(typeof id.createAsync==='function'&&typeof running!=='undefined'&&running){
   return id.createAsync()
  }
  return Promise.resolve(id.create())
 }
 if(id.startsWith('node:'))return nodeAudio(id)
 if(id.startsWith('hit_')||id.startsWith('kick_'))return impactBuffer(id)
 if(cache.has(id)){let entry=cache.get(id);cache.delete(id);cache.set(id,entry)}
 if(!cache.has(id)){
  const limit=decodeCacheLimit()
  while(cache.size>=limit)cache.delete(cache.keys().next().value)
  const bytes=decodeBase64Bytes(bank[id][4])
  cache.set(id,context().decodeAudioData(bytes.buffer).catch(e=>{cache.delete(id);throw Error('无法解码吉他录音，请用新版 Chrome 或 Edge 打开。')}))
 }
 return cache.get(id)
}
