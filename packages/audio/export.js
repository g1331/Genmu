import { editorSession } from '../shared/session.js';
import { timing } from '../score/clock.js';
import { arrangeAll } from '../core/performance.js';
import { bus, phraseGain } from './mix.js';
import { eventAudio } from '../engine/slide.js';
import { voice } from './voice.js';

export function wav(buffer){
 let n=buffer.length,data=new ArrayBuffer(44+4*n),d=new DataView(data),left=buffer.getChannelData(0),right=buffer.getChannelData(1)
 const str=(i,s)=>[...s].forEach((c,k)=>d.setUint8(i+k,c.charCodeAt(0))),u=(i,x)=>d.setUint32(i,x,true),h=(i,x)=>d.setUint16(i,x,true)
 str(0,'RIFF');u(4,36+4*n);str(8,'WAVEfmt ');u(16,16);h(20,1);h(22,2);u(24,buffer.sampleRate);u(28,buffer.sampleRate*4);h(32,4);h(34,16);str(36,'data');u(40,n*4)
 let peak=.001;for(let ch of [left,right])for(let x of ch)peak=Math.max(peak,Math.abs(x))
 let scale=32767*Math.min(2,.95/peak)
 for(let i=0;i<n;i++){d.setInt16(44+i*4,Math.round(scale*left[i]),true);d.setInt16(46+i*4,Math.round(scale*right[i]),true)}
 return new Blob([data],{type:'audio/wav'})
}
export async function renderWav(p){
 let tm=timing(p),notes=arrangeAll(p,tm,0)
 if(!notes.length)throw Error('谱面还没有音符。')
 if(tm.time>600)throw Error('单次导出上限为 10 分钟，请分段保存。')
 const ctx=new OfflineAudioContext(2,Math.ceil((tm.time+1.55)*48000),48000),b=bus(ctx,p)
 phraseGain(p,tm,b,.02,0)
 let index=0
 async function schedule(until){
  let start=index
  while(index<notes.length&&notes[index].at<until)index++
  let chunk=notes.slice(start,index)
  let buffers=await Promise.all(chunk.map(eventAudio))
  chunk.forEach((e,j)=>voice(ctx,b,e,buffers[j],.02))
  const exportEl=editorSession.getEl('export')
  if(exportEl)exportEl.textContent='渲染 '+Math.floor(index/notes.length*100)+'%'
 }
 const batch=4
 await schedule(batch+.05)
 let pending=tm.time>batch?ctx.suspend(batch):null
 let result=ctx.startRendering()
 for(let t=batch;t<tm.time;t+=batch){
  await pending;await schedule(t+batch+.05)
  if(t+batch<tm.time)pending=ctx.suspend(t+batch)
  await ctx.resume()
 }
 return wav(await result)
}
