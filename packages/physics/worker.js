const stringModule=new WebAssembly.Module(Uint8Array.from(atob(binary),c=>c.charCodeAt(0)))
self.onmessage=({data:{key,plan,reference}})=>{
 try{
  const raw=smoothString(stringModule,plan)
  const pcm=shapeNoteBody(raw,reference,plan.events)
  self.postMessage({key,pcm},[pcm.buffer])
 }catch(e){self.postMessage({key,error:e.message})}
}
