// Shared by the offline experiment and the editor worker. Never mutate score events.
import { render } from './player.js';
import { balancePlucks } from './continuous.js';

export function smoothString(wasm,plan){
 if(new WebAssembly.Instance(wasm).exports.pluck.length!==10)throw Error('一弦模型与渲染器版本不匹配')
 const events=plan.events.map(({at,end,open,fret,g,v})=>({at,end,open,fret,g,v}))
 const ref={audio:new Float32Array(plan.frames),events}
 const params={depth:.78,nail:.5,position:89,texture:0,t60:3.8,body:.74,smoothReturn:true}
 balancePlucks(events,render(wasm,ref,params),true)
 const samples=render(wasm,ref,{...params,texture:1,guardContact:true,clean:true})
 if(!samples.every(Number.isFinite))throw Error('一弦模型输出异常')
 return samples
}
