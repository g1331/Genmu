let audio,preview,active=[],cache=new Map()
function syncPreviewBus(p=project){
 if(!audio)return
 const wantWood=typeof isWood228==='function'&&isWood228(p)
 if(preview&&!!preview.isWood228===wantWood)return
 if(preview){try{preview.out.disconnect()}catch{}}
 preview=bus(audio,p)
 preview.out.gain.value=+$('vol').value/100
 if(typeof reconnectMeters==='function')reconnectMeters()
}
function context(){
 if(!audio){audio=new AudioContext({sampleRate:48000});preview=bus(audio,project);preview.out.gain.value=+$('vol').value/100}
 else syncPreviewBus(project)
 if(audio.state==='suspended')audio.resume()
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