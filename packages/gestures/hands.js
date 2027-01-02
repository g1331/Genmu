// Group by notated sixteenths, including a change of bar. Timing is
// expressed relative to the written attack, never cumulatively rescaled.
import { clamp } from '../shared/utils.js';
import { random } from '../score/clock.js';
import { toneDefaults, std } from '../score/model.js';
import { getBank } from '../instrument/bank-provider.js';
import { isDeadStroke, isBrush } from './soundboard.js';
import { contactLayer } from './roll.js';

export function alternatingHand(p,tm){
 const plan=new Map(),depth=(p.flow??72)/100*(p.human/69)
 
 let chain=[]
 function solve(){
  const n=chain.length
  if(n<4){chain=[];return}
  let lead=chain[0].tick,noise=random((lead*859+17371)>>>0),bias=0,speed=0
  for(let [j,e] of chain.entries()){
   const {tick,local,c,span,up}=e
   let interval=tm.at(tick+240)-tm.at(tick)
   let before=chain[j-1],after=chain[j+1]
   const strong=(local%960===0),mid=local%480===0,dead=isDeadStroke(c)
   const following=after&&after.local%960===0,load=span/5
   // Reversal after a deep chord takes longer. A light backswing
   // leaves time for the next accent, often spanning fewer strings.
   const reach=before?(Math.abs(e.first-before.last)+.55*before.span)/5:0
   let turn=(up?.051:-.029)+.051*(reach-.31)+(before&&!isDeadStroke(before.c)?.013:-.010)
   let weight=(strong?.89:mid?.30:-.22)+.22*load+(c.v-80)/54+(up?-.15:0)
   speed=.46*speed+.54*(noise()-.5)
   bias=.59*bias+.071*speed+.032*(noise()-.5)
   const hand=clamp(depth,0,1.38)*(c.am?.55:1)
   const unit=Math.min(.19,interval)
   const shape=(j===0||!local)?0:(strong?.34:j===n-1?.68:1)
   const offset=hand*unit*shape*clamp(turn+bias+(following?-.028:0)+.039*speed,-.118,.116)
   let effort=weight+.44*speed+.29*(noise()-.5)+(following?-.30:0)
   let velocity=hand*(effort*8.1-(up?1.45:0))
   const contact=hand*(.19*effort+.085*speed-(up?.025:0))
   const width=clamp(1+hand*(.13*load-.13*speed-.11*effort-(up?.11:0)),.59,1.25)
   // Direction changes identify a run. Meter decides which reversals carry
   // weight. A pickup or the isolated chord after the run is not a new downbeat.
   const meter=p.bars[e.bar],pulse=meter.d===8&&meter.n>=6&&meter.n%3===0?1440:960
   const head=local%pulse===0&&n-j>=4&&chain[j+3].bar===e.bar
   const groupStart=j<pulse/240
   let stress=0
   if(head&&!dead&&!c.am&&!c.boardSlap&&c.f.filter(f=>f!=null).length>=2){
    const weight=!local?1.12:groupStart?1:local%(2*pulse)===0?.82:.65
    const written=clamp((c.v-35)/34,0,1)*clamp((127-c.v)/23,0,1)
    stress=weight*written*(p.leadAccent??toneDefaults.leadAccent)/62*clamp(hand/.68,0,1.12)*clamp(1+.27*speed,.87,1.13)
   }
   plan.set(c,{offset,velocity,contact,width,hand,interval,up,dead,stress,at:tick,first:j===0,index:j,count:n,bar:e.bar,x:local})
  }
  chain=[]
 }
 for(let [i,b] of p.bars.entries())for(let [x,c] of Object.entries(b.cols)){
  let local=+x,tick=tm.bars[i].tick+local
  let strings=c.f.map((f,k)=>f==null?-1:k).filter(k=>k>=0)
  if(!strings.length||!isBrush(c)||c.tapH||c.roll||c.slap||c.spread>.064||c.brushTicks>112){solve();continue}
  const up=c.mode==='up',prev=chain.at(-1)
  if(prev&&(tick-prev.tick!==240||up===prev.up))solve()
  if(!up)strings.reverse()
  const first=strings[0],last=strings.at(-1)
  chain.push({c,local,tick,up,first,last,span:Math.abs(last-first),bar:i})
 }
 solve()
 return plan
}
// In a tightly damped stroke, only a small length of string near the hand
// vibrates freely. The partial fades as pressure builds at the next reversal.
export function clippedStroke(events,group,c,hand,t,beat,p,quiet){
 const bank=getBank()
 const e=group[0],s=Math.max(...group.map(a=>a.s)),at=e.at
 const j=(Math.floor(t/240)*13+s*5)%7
 const strength=(c.v/80)**.91*(1+hand.contact)*(quiet<1?quiet:1)
 const speed=clamp((.25-hand.interval)/.146,0,1),short=1-.28*speed
 let gain=strength*(hand.up?.80:.95)
 for(let n of group){
  n.gain*=.51*(quiet<1?quiet:1)
  n.fx.brush=0;n.fx.ghostBrush=(quiet<1?quiet:1)*.48
  n.end=Math.min(n.end,n.at+.043*short)
 }
 if(!(gain>0))return
 if(p.resonate!==false){
  let partial=s>=4?5:3,layer=(j%2)+1
  let id=['node',s,partial,layer].join(':')
  let detune=(p.tuning[s]+p.capo-std[s])*100-bank[s+'_0_'+layer][3]+hand.contact*21
  events.push({id,beat,at:at+.001,delay:0,s:6,detune,end:at+.104*short,gain:.82*gain,fx:{node:true,caught:true}})
 }
 contactLayer(events,beat,at,'tap'+[2,6,0,4,6,2,4][j],.125*gain,112+hand.contact*340,.058*short,545,4400)
 contactLayer(events,beat,at,'slap'+[5,1,3,4,1,2,5][j],.148*gain,83+hand.contact*370,.047*short,1260,8400)
 contactLayer(events,beat,at,'brush'+j,.118*gain,-142+hand.contact*310,.036*short,720,6200)
 events.at(-1).delay=.009
}
// The broad palm compresses the top above the soundhole, with a short
// impact followed by a slower coupled air/top decay. Keep this voicing
// independent of AM, nail knocks and tapped harmonics.
export function kick30(data,sr,raw,tap,edge,layer,rand){
 const force=[.76,1,1.16][layer],jitter=rand()-.5,skin=rand()-.5,disp=rand()-.5
 let f=97.8+2.8*jitter,dur=(.0038+.0012*jitter)/force
 let low=0,hp=0,sl=0
 for(let i=0;i<data.length;i++){
  let t=i/sr,r=raw[i]||0,k=tap[i]||0,n=edge[i]||0
  low+=.021*(r-low);hp+=.24*(k-hp);sl+=.34*(n-sl)
  const onset=Math.min(1,t/(.0006+.00018*skin))
  data[i]=onset*((r-low)*(.74-.09*skin)*Math.exp(-t*20)+((.58+.10*skin)*hp+(.23+.05*disp)*k+(.36-.06*skin)*sl)*force*Math.exp(-t*(42+6*disp)))
 }
 const modes=[[f,.91,6.12*(1+.06*disp)],[f+2.2+.6*disp,1.42,48],[195+6.5*jitter,.50,12.9*(1+.07*skin)],[210+7*disp,.29,26],
   [356+11*disp,.295,33],[528+16*skin,.22,48],[876+26*disp,.181,81],[1402+42*skin,.114,124]]
 for(let [k,[hz,g,decay]] of modes.entries()){
  let y=0,x=0
  const w=2*Math.PI*hz/sr,r=Math.exp(-decay/sr),c=Math.cos(w)*r,z=Math.sin(w)*r
  let length=dur*(k>3?.29:k>1?.68:1)
  for(let i=0;i<data.length;i++){
   let t=i/sr
   if(t<length)x+=g*(k>2?force:1)*2*Math.sin(Math.PI*t/length)**2/(sr*length)
   if(k<2&&t>dur*1.23&&t<dur*2.23)x-=.32*g*Math.sin(Math.PI*(t/dur-1.23))**2/(sr*dur)
   let next=y*c+x*z;x=x*c-y*z;y=next
   data[i]+=y
  }
 }
 for(let i=0;i<data.length;i++)data[i]*=Math.min(1,(data.length-i)/(sr*.049))
}
