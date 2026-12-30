function random(seed){return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)}
function timing(p){
 let time=0,tick=0,rate=60/(p.bpm*960),pieces=[],bars=[]
 for(let b of p.bars){
  bars.push({time,tick});let last=0;pieces.push({time,tick,rate})
  for(let [x,v] of b.tempo){
   time+=(x-last)*rate;last=x;rate=60*p.base/(v*p.bpm*960)
   pieces.push({time,tick:tick+x,rate})
  }
  time+=(b.len-last)*rate;tick+=b.len
 }
 function at(t){let l=0,h=pieces.length;while(l+1<h){let j=(l+h)>>1;if(pieces[j].tick<=t)l=j;else h=j}let o=pieces[l];return o.time+(t-o.tick)*o.rate}
 return {time,bars,at}
}