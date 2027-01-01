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
function context(){
 if(!audio)audio=new AudioContext({sampleRate:48000})
 syncPreviewBus(project)
 resumeAudioIfNeeded()
 return audio
}
function decode(id){
 if(typeof id==='object')return Promise.resolve(id.create())
 if(id.startsWith('node:'))return nodeAudio(id)
 if(id.startsWith('hit_')||id.startsWith('kick_'))return impactBuffer(id)
 if(cache.has(id)){let entry=cache.get(id);cache.delete(id);cache.set(id,entry)}
 if(!cache.has(id)){
  if(cache.size>=92)cache.delete(cache.keys().next().value)
  let bytes=Uint8Array.from(atob(bank[id][4]),c=>c.charCodeAt(0))
  cache.set(id,context().decodeAudioData(bytes.buffer).catch(e=>{cache.delete(id);throw Error('无法解码吉他录音，请用新版 Chrome 或 Edge 打开。')}))
 }
 return cache.get(id)
}
