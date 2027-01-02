
import { clamp } from '../shared/utils.js';
import { random } from '../score/clock.js';
import { isStringRightTap, isStringTapH } from '../score/model.js';
import { getBank } from '../instrument/bank-provider.js';
import { DEFAULT_SAMPLE_RESOLVER } from '../instrument/sample-resolver.js';
import { WOOD228_QUARANTINED } from '../instrument/instrument-profile.js';

// Phrase, pulse, then individual finger. Work in notated time before scheduling.
// Use only musical boundaries, not track names or absolute measure numbers.
export function pluckPlan(p,tm){
 const plan=new Map(),events=[],lanes=Array.from({length:6},()=>[])
 const depth=clamp(p.human/60*(p.phrase??68)/68,0,1.5)
 if(!depth)return plan
 let start=0
 const finish=()=>{
  const group=events.slice(start);start=events.length
  if(group.length<2)return
  const span=Math.max(1,group.at(-1).tick-group[0].tick)
  for(const [j,e] of group.entries()){
   let a=(e.tick-group[0].tick)/span
   // Ease into the phrase, get slightly ahead in the middle, leave space at the end.
   e.arch=Math.sin(Math.PI*a)*1.14-.45
   e.breath=(group.length<5?0:Math.sin(Math.PI*a)*(a-.30)*.016-.003*Math.sin(2*Math.PI*a))
   e.final=j===group.length-1
  }
 }
 for(const [i,b] of p.bars.entries()){
  let pulse=b.d===8&&b.n>=6&&b.n%3===0?1440:960
  for(let [key,c] of Object.entries(b.cols)){
   let x=+key,tick=tm.bars[i].tick+x
   const notes=c.f.map((v,s)=>v!=null&&!c.fx?.[s]?.dead?s:-1).filter(s=>s>=0)
   const prev=events.at(-1)
   if(!notes.length||!['pick','mute'].includes(c.mode)||c.am||c.tapH||c.roll||c.slap){finish();continue}
   if(prev&&(tick-prev.tick>pulse*1.55||!x&&(b.section||b.repeatStart)||b.stops?.some(z=>z<=x&&tm.bars[i].tick+z>prev.tick)))finish()
   const e={tick,x,c,notes,pulse,arch:0,breath:0,final:false,bar:i,time:tm.at(tick)}
   events.push(e)
   for(const s of notes)lanes[s].push(e)
  }
 }
 finish()
 for(const [s,line] of lanes.entries()){
  let rng=random(73417+181*s),motion=0
  for(let j=0;j<line.length;j++){
   const e=line[j],a=line[j-1],z=line[j+1],{c,notes,x,tick,pulse}=e,f=c.fx?.[s]||{}
   motion=.57*motion+.43*(rng()*2-1)
   if(f.link||f.glideIn||f.legato||f.slide||f.bend||f.tapH||f.dead||f.force!=null||f.accent||f.short||f.strict||
    (typeof isStringRightTap==='function'?isStringRightTap(c,s):!!f.rightTap)||
    (typeof isStringTapH==='function'?isStringTapH(c,s):false))continue
   const previous=a&&tick-a.tick<=pulse&&a.c.f[s]===c.f[s]&&a.c.fx?.[s]?.pitch===f.pitch
   const next=z&&z.tick-tick<=pulse&&z.c.f[s]===c.f[s]&&z.c.fx?.[s]?.pitch===f.pitch
   const pattern=previous||next, bass=s>=3&&s===notes.at(-1), treble=s===notes[0]&&s<=2
   const inside=notes.length>1,art=c.mode==='mute'||f.mute,ring=f.pitch!=null
   const strength=depth*clamp((c.v-20)/35,0,1)*clamp((126-c.v)/26,0,1)
   const count=x%pulse,beat=x===0?1.23:!count?(x%(2*pulse)===0?.81:.60):count===pulse/2?-.56:-.68
   const space=Math.min(a?e.time-a.time:1,z?z.time-e.time:1,.32)
   let effort=2.7*e.arch+motion*2.35
   if(pattern&&bass){
    effort+=beat*7.9+(previous?-.9:2.6)-(inside?3:0)
   }else if(pattern){
    effort+=beat*(ring?3.5:4.9)+(treble&&!inside?.5:-.55)
   }else if(art)effort+=beat*5.6+(treble?2.8:0)
   else effort+=beat*2.45+(treble&&inside?2:0)
   if(e.final&&!ring&&!f.writtenRing)effort-=1.8
   const drift=e.breath+motion*.004+(count?.0034:0)+(inside?(bass?-.0023:.0008):0)
   const offset=!x?0:clamp(drift*strength,-space*.054,space*.056)
   const chord=plan.get(c)||[];plan.set(c,chord)
   chord[s]={offset,delta:strength*effort,amount:strength,motion,pattern,bass,inside,
    lift:next&&bass&&!art&&!ring&&!f.writtenRing&&f.hold!=='hold'?clamp(space*(.041+.021*beat+.021*motion)*strength,0,.024):0,
    turn:Math.floor(rng()*19)+j}
  }
 }
 return plan
}
export function pluckTake(s,f,target,level,previous,hand,wood=false,resolver=null){
 const bank=getBank()
 // On dropped strings, use the nearest same-string recording before transposing.
 // On repeated notes choose among actual performances without cycling in a fixed order.
 const res=resolver||(typeof DEFAULT_SAMPLE_RESOLVER!=='undefined'?DEFAULT_SAMPLE_RESOLVER:null)
 let base=clamp(f,0,20)
 if(target-f<=-1.9||target-f>=1.9)base=clamp(Math.round(target),0,20)
 const collect=skipQ=>{
  let out=[]
  for(let b of [base,base+1,base-1]){
   if((b!==base&&!hand?.pattern&&!(s===5&&base===7))||b<0||b>20)continue
   if(b!==base&&Math.abs(b-target)>Math.max(1.1,Math.abs(base-target)+(s>=4&&target>=-2?1.01:.1))&&!(s===5&&base===7))continue
   for(let l of [1,2,3]){
    let id=s+'_'+b+'_'+l
    if(!bank[id])continue
    if(skipQ&&(res?res.isQuarantined(id):(typeof WOOD228_QUARANTINED!=='undefined'&&WOOD228_QUARANTINED.has(id))))continue
    let score=1.06*Math.abs(l-level)+.75*Math.abs(b-base)
    if(hand?.pattern){
     if(previous?.id===id)score+=3.9*hand.amount
     if(previous?.fx?.priorTake===id)score+=1.7*hand.amount
     if(previous?.fx?.olderTake===id)score+=.52*hand.amount
     score+=hand.amount*(.6*Math.sin((hand.turn+1)*3.317+l*1.78+b*2.07)+(l===3&&level===1?.4:0))
    }
    out.push({base:b,layer:l,score})
   }
  }
  return out
 }
 let candidates=wood?collect(true):[]
 if(!candidates.length)candidates=collect(false)
 return candidates.sort((a,b)=>a.score-b.score)[0]
}