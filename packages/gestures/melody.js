// Estimate voices in score time. A moving line can run below a repeated
// high pedal. Neither fret number nor string number establishes its role.
export function melodyPlan(p,tm){
 const result=new Map(),amount=(p.melody??55)/100
 if(!amount)return result
 let phrase=[]
 function finish(){
  for(let j=0;j<phrase.length;j++){
   const {tick,notes,c}=phrase[j]
   const window=[]
   for(const direction of [-1,1]){
    for(let i=j+direction;phrase[i]&&Math.abs(phrase[i].tick-tick)<=1920&&Math.abs(i-j)<=8;i+=direction)
     window.push(phrase[i])
   }
   if(window.length<2)continue
   // Require evidence of simultaneous voices, or a recurring accompaniment
   // interleaved with a contrasting register. Leave bare scales alone.
   const nearby=window.flatMap(x=>x.notes)
   const harmony=notes.length>1||window.some(x=>x.notes.length>1)
   const repeats=n=>nearby.filter(y=>y.key===n.key).length
   const pedal=n=>repeats(n)>=Math.max(2,window.length*.48)
   const ranked=notes.map(n=>{
    const others=nearby.filter(y=>y.key!==n.key)
    const above=others.some(y=>y.pitch>=n.pitch+5)
    const below=others.some(y=>y.pitch<=n.pitch-5)
    const supported=notes.some(y=>y.pitch<=n.pitch-4)||below
    const fixed=pedal(n)
    let line=0
    for(const dir of [-1,1]){
     let best=0
     for(const x of window){
      if((x.tick-tick)*dir<=0)continue
      for(const y of x.notes){
       const distance=Math.abs(n.pitch-y.pitch)
       if(distance>7||!distance)continue
       const closeness=distance<=2?1:distance<=5?.82:.46
       best=Math.max(best,closeness*(n.s===y.s?1:.82)*Math.min(1,960/Math.abs(x.tick-tick)))
      }
     }
     line+=best*.5
    }
    // Reward contour and a supporting lower voice. A changing inner voice
    // outranks a static chord tone even if the latter is physically higher.
    const score=1.5*line+(supported?.72:0)+(n===notes[0]?.24:0)
     +(n.fx.link||n.fx.slide||n.fx.vib?.42:0)-(fixed?1.25:0)
    return {...n,above,below,supported,fixed,line,score}
   }).sort((a,b)=>b.score-a.score)
   const best=ranked[0]
   if(nearby.every(y=>notes.some(n=>n.key===y.key)))continue
   const hasPedal=nearby.some(y=>pedal(y)&&Math.abs(y.pitch-best.pitch)>=5)
   if(!harmony&&!hasPedal&&!(best.fixed&&(best.above||best.below)))continue
   const shared=ranked.length>1&&ranked[1].score>best.score-.26
   const clear=!best.fixed&&(best.supported||best.line>.34||hasPedal)
   const row=[]
   for(const n of ranked){
    if(n.fx.force!=null||n.fx.accent||n.fx.strict)continue
    let db=0
    if(n===best&&clear)db=amount*(shared?1.1:1.9+1.3*n.line)
    else if((clear&&!shared)||(n.fixed&&(n.above||n.below)))db=-amount*(n.fixed?1.9:1.35)
    if(db)row[n.s]=db
   }
   if(row.length)result.set(c,row)
  }
  phrase=[]
 }
 for(const [i,b] of p.bars.entries()){
  if(b.section||b.repeatStart)finish()
  for(const [x,c] of Object.entries(b.cols)){
   const tick=tm.bars[i].tick+Number(x)
   if(phrase.length&&(tick-phrase.at(-1).tick>1920||b.stops?.some(t=>t<=+x&&tm.bars[i].tick+t>phrase.at(-1).tick)))finish()
   if(c.mode!=='pick'||c.roll||c.am||c.tapH||c.slap||c.boardSlap)continue
   const notes=[]
   c.f.forEach((f,s)=>{
    const fx=c.fx?.[s]||{}
    if(f==null||fx.dead||fx.mute||fx.tapH)return
    const pitch=fx.pitch??(p.tuning[s]+p.capo+f)
    notes.push({s,pitch,fx,key:s+'/'+pitch})
   })
   if(notes.length)phrase.push({tick,c,notes:notes.sort((a,b)=>b.pitch-a.pitch)})
  }
 }
 finish()
 return result
}
