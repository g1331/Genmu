// Gesture in string coordinates. A right-hand fan is a moving wrist plus
// staggered finger extensions. Intersections are resolved per string, so a
// bass can be released while a higher string is still under the fingers.
import { clamp } from '../shared/utils.js';
import { hasAnyTapH, isStringRightTap, std } from '../score/model.js';
import { getBank } from '../instrument/bank-provider.js';
import { hitEvent } from '../engine/strike.js';

export function makeFan(c,order,beat,firstAt,from,next,amount,tickSec,previousAt){
 const hasTapH=typeof hasAnyTapH==='function'?hasAnyTapH(c):!!c.tapH
 if(!c.roll||order.length<2||hasTapH||c.am||c.slap||c.tambora||c.mode==='mute')return null
 const strings=order.filter(s=>c.f[s]!=null&&!c.fx?.[s]?.dead&&!c.fx?.[s]?.mute&&!c.fx?.[s]?.link&&!c.fx?.[s]?.glideIn&&!c.fx?.[s]?.slide&&!(typeof isStringRightTap==='function'&&isStringRightTap(c,s)))
 if(strings.length<2)return null
 const count=clamp(Math.round(c.roll),2,5),lo=strings[0],span=Math.abs(strings.at(-1)-lo),width=span/5
 const harmonic=strings.every(s=>c.fx?.[s]?.pitch!=null)
 const variation=amount*Math.sin(beat*14.1+lo*1.2)
 const weights=count===5?[.36,.52,.70,.92,1]:count===4?[.38,.56,.78,1]:count===3?[.43,.71,1]:[.53,1]
 const available=Math.max(.002,next-beat)
 const baseLen=count===5?(.136+.072*width):count===4?(.108+.064*width):count===3?(.078+.058*width):(.040+.042*width)
 let len=baseLen*(harmonic?1.43:1)*(1+.045*variation)
 len*=clamp((tickSec/.92)**.58,.55,1.2)
 if(c.brushTicks>65)len*=1.10
 const maxFrac=count===5?.72:count===4?.64:.52
 len=Math.min(len,available*maxFrac)
 if(len<.012)return null
 let lead=Math.min(len*(harmonic?.81:.61),firstAt-from,Math.max(0,(firstAt-previousAt)*.49))
 let start=Math.max(from,firstAt-Math.max(0,lead))
 const contacts=new Map(),individual=[]
 const shifts=count===5?[0,.19+.015*variation,.38,.575-.015*variation,.78]
  :count===4?[0,.245+.018*variation,.495-.015*variation,.745]
  :count===3?[0,.36+.025*variation,.705]:[0,.54]
 const sweeps=count===5?[.19,.185,.185,.19,.21]
  :count===4?[.23,.22,.22,.24]
  :count===3?[.30,.284,.295]:[.40,.46]
 const baseUp=c.mode==='up'
 for(let [i,s] of strings.entries()){
  const x=Math.abs(s-lo)/span,actions=[]
  for(let k=0;k<count;k++){
   const isReturn5=(count===5&&k===4)
   const passUp=isReturn5?!baseUp:baseUp
   const px=isReturn5?(1-x):x
   // Leading fingertips graze the near side. On wide ordinary strokes the
   // wrist has advanced beyond the outer bass by the index finger's pass.
   let near=count>=3&&k===count-1&&!isReturn5&&width>.7&&!harmonic&&strings.length>=5?.12:0
   let far=span<3?1:k===count-1?1:k===0?.64:k===1&&count>=4?.78:.88
   if(px<near||px>far)continue
   let arc=(px-near)/(far-near),speedup=arc*(1.26-.26*arc)
   let shift=shifts[k]
   let sweep=sweeps[k]
   const at=start+len*(shift+sweep*speedup)
   const depth=weights[k]*(.78+.22*Math.sin(Math.PI*(.13+.76*arc)))
   const dwell=Math.min(.16*len,(.0022+.0045*depth)*(s>=3?1.21:.83))
   actions.push({k,at,depth,release:at+dwell,s,arc,passUp})
  }
  for(let [i,step] of actions.entries()){
   step.next=actions[i+1]?.at
   step.final=!step.next
   individual.push(step)
  }
  contacts.set(s,actions)
 }
 return {start,len,contacts,individual,harmonic,count}
}
export function fingerFan(events,first,c,order,beat,from,next,amount,plan){
 if(!plan)return
 const graceByStr=new Map()
 for(const ge of events.slice(first))if(ge.s<6&&ge.fx?.graceNote)graceByStr.set(ge.s,ge)
 const notes=events.slice(first).filter(e=>e.s<6&&!e.fx?.graceNote&&plan.contacts.has(e.s))
 const up=c.mode==='up'
 const endIntensity=(c.v/92)**.94/Math.sqrt(Math.max(1,notes.length/2))
 for(let e of notes){
  const a=plan.contacts.get(e.s)
  const initial=e.gain
  for(let point of a){
   const {k,at,release,depth,arc,final}=point
   const strokeUp=point.passUp!=null?point.passUp:up
   let seed=13*e.s+5*k+Math.round(e.beat*37)
   let noise=(.038+.063*depth)*endIntensity*(final?.70:1)*(e.s>=3?1:.73)
   const len=Math.min(final?.019:Math.max(.004,point.next-at-.001),.011+.010*depth)
   let id=(strokeUp?'back':'brush')+(seed%(strokeUp?6:8))
   contactLayer(events,beat,at,id,noise,(e.s-2)*-84+(k-1)*61+amount*65*Math.sin(seed),len,e.s>=3?310:710,final?5400:5650)
   events.at(-1).delay=.007+.0021*(seed%7)
   if(!final){
    // Very little free vibration exists until the next fingertip. Do
    // not stack extra chord attacks, or excite a full harmonic each time.
    const gap=point.next-release
    if(gap>.003){
     let voiced=clamp((gap-.003)/.063,0,1)
     let tail=Math.min(.037,gap*.81)
     let gain=initial*depth*(.037+.20*voiced)*(plan.harmonic?.62:1)
     events.push({...e,at:release,end:release+tail,mute:true,sweep:false,gain,
      velocity:e.velocity*depth*.50,nominal:tail,buzz:0,
      fx:{node:e.fx.node,pitch:e.fx.pitch,graze:true,short:true,strict:true,fan:k+1,up:strokeUp,brush:.31+depth*.38}})
    }
   }else{
    e.at=release;e.fx.fan=k+1;e.fx.fanRelease=true;e.fx.up=strokeUp
    const ge=graceByStr.get(e.s)
    if(ge){
     const rem=Math.max(.004,next-release)
     const gDur=clamp(ge.nominal||.025,Math.min(.006,rem*.40),Math.min(.095,rem*.40))
     ge.at=release
     ge.nominal=gDur
     ge.notatedEnd=release+gDur
     ge.end=release+gDur+(ge.fx.slide?.008:.004)
     if(ge.fx.slide){ge.glide=gDur*.95;ge.fx.travelMs=Math.round(gDur*950)}
     e.at=release+gDur
    }
    e.gain=initial*(k<plan.count-1?.74:1)*(.80+.21*depth)*(plan.harmonic?(e.f===5?.82:.91):.93)
    if(e.fx.edge!=null&&e.fx.nail==null)e.fx.edge=.47+.21*arc
    e.fx.brush=.12*depth
    // Preserve ringing durations but anchor explicitly short notes to
    // their notated end, even after the first beat's pick-up.
    e.end=Math.max(e.at+.004,Math.min(e.end+Math.max(0,release-beat),Math.max(e.end,next)))
   }
  }
 }
 // Low wooden strain is distinct from the brief nail accents.
 for(let k=0;k<plan.count;k++){
  const pass=plan.individual.filter(q=>q.k===k)
  const a=pass[0],z=pass.at(-1)
  if(!a)continue
  let id=(Math.floor(beat*61)+2*k+order[0])%6
  const passScale=plan.count>=4?(3/plan.count):1
  contactLayer(events,beat,a.at,'back'+id,(k===plan.count-1?.061:.083)*endIntensity*passScale,55*k-100,
   Math.max(.026,z.at-a.at+.022),150,3500)
  if(k<plan.count-1)contactLayer(events,beat,a.at,'wood'+[2,5,1,2,5,1][id],endIntensity*passScale*(.048+.035*k),114+33*k,Math.min(.093,plan.len*.68),86,910)
 }
}

export function contactLayer(events,beat,at,id,gain,tune,len,low,high,hit=false){
 if(gain<=0)return
 events.push({beat,at,id,s:6,gain,detune:tune,delay:0,end:at+len,fx:{texture:true,low,high,hit}})
}
export function strokeSound(events,first,c,order,beat,t,from,amount,rub,pResonates=true,p){
 const bank=getBank()
 const notes=events.slice(first).filter(e=>e.s<6)
 if(!notes.length)return
 const a=notes[0],up=c.mode==='up',n=notes.length,dead=notes.every(e=>e.fx.dead)
 const seed=Math.round(t/120)*13+order[0]*5+n+Math.round(beat*17),v=(c.v/88)**1.16
 const at=a.at,j=seed%6,tilt=amount*Math.sin(t+seed)*94
 let vel=v*(.96+.055*Math.cos(beat*23))
 if(c.thumb){
  // Thumb drives a wound string into the frets. The other fingers
  // brush only the notated muted strings just after contact.
  const thumb=notes.find(e=>e.fx.thumb)
  const strike=thumb?.at??at
  const muted=notes.filter(e=>e!==thumb&&e.fx.dead)
  contactLayer(events,beat,strike,'slap'+[1,5,2,4,1,5][j],.083*vel,95+tilt,.036,620,5100)
  contactLayer(events,beat,strike+.001,'tap'+j,.105*vel,150+tilt,.038,330,1480)
  if(thumb)thumb.fx.trapped=true
  if(muted.length){
   contactLayer(events,beat,strike+.004,'back'+j,.040*vel,88+tilt,.042,1740,7100)
   for(const e of muted){e.gain*=.40;e.fx.trapped=true}
  }
  return
 }
 if(c.catchBrush){
  contactLayer(events,beat,Math.max(from,at-.034),'back'+j,.145*v,tilt-100,.055,300,5900)
 }
 const tapNotes=notes.filter(e=>e.fx.tapH)
 const rhtNotes=notes.filter(e=>e.fx.handTap&&!e.fx.tapHComp)
 const emitRhtContact=()=>{
  const rhtAt=rhtNotes[0].at
  const rhtAvgV=rhtNotes.reduce((sum,e)=>sum+(e.writtenVelocity??c.v),0)/rhtNotes.length
  const rhtV=(rhtAvgV/88)**1.16
  const rhtVel=rhtV*(.96+.055*Math.cos(beat*23))
  let tap=hitEvent([0,65,'tap',2,1],seed,beat,amount,from)
  tap.fx={hand:true,rhtContact:true};tap.gain=.55*rhtVel;events.push(tap)
  contactLayer(events,beat,rhtAt,'wood'+(1+j%5),.32*rhtV,-80,.137,68,2700)
  events.at(-1).fx.rhtContact=true
  contactLayer(events,beat,rhtAt,'brush'+seed%8,.22*rhtV,-120,.071,930,8400)
  events.at(-1).fx.rhtContact=true
 }
 if(tapNotes.length){
  const tapStrike=Number(tapNotes[0]?.fx?.strike??0)
  contactLayer(events,beat,at,'back'+j,tapStrike*vel*.149,tilt+290,.068,3700,12500)
  contactLayer(events,beat,at,'brush'+seed%8,tapStrike*vel*.235,tilt+124,.073,2100,11500)
  if(rhtNotes.length)emitRhtContact()
  return
 }
 if(!c.am&&!a.mute&&a.s>=4&&n===2&&a.sweep){
  contactLayer(events,beat,at,'back'+j,.17*vel,tilt-112,.073,2150,12300)
 }
 if(c.am)return
 if(a.sweep&&n>=3&&!dead&&a.fx.fan==null&&a.fx.edge!=null){
  contactLayer(events,beat,at,'brush'+seed%8,vel*.10,tilt,.058,2750,12000)
 }
 if(n===2&&a.sweep&&order.every(s=>s>=4)&&!dead){
  contactLayer(events,beat,at+.004,'brush'+seed%8,(up?.173:.115)*vel,tilt+132,.074,1740,11950)
  contactLayer(events,beat,at,'back'+j,.167*vel,tilt+105,.076,3850,11700)
 }
 if(n===1&&a.s>=4&&!a.mute&&!a.fx.glideIn&&(a.sweep||a.fx.link)){
  contactLayer(events,beat,at+.002,'brush'+seed%8,vel*(a.fx.pulseBass?.034:a.fx.link?.097:.157),tilt+170,.038,3200,11700)
 }
 if(dead&&a.sweep&&!c.slap){
  // The last hand position sets which overtones survive contact. Drive
  // short modes with the real rake, not another plucked or pitched note.
  let energy=vel*(n>=3?.31:.34)*(up?.89:1)
  if(pResonates&&p&&n>=2){
   // The light touch damps the fundamental sooner than the surviving
   // partial. Keep the ringing component short and tie it to the actual tuning.
   let s=Math.max(...order),partial=s>=4?(up&&seed%3===1?3:5):2
   let layer=seed%2+1,detune=(p.tuning[s]+p.capo-std[s])*100-bank[s+'_0_'+layer][3]+tilt*.29
   let gain=vel*(s>=4?.33:.20)*(1+amount*.19*Math.sin(seed*55))
   events.push({id:['node',s,partial,layer].join(':'),beat,at:at+.0028,delay:0,s:6,detune,
    end:at+.108+.014*Math.sin(seed*9),gain,fx:{node:true,caught:true}})
  }
  events.push({id:'brush'+seed%8,beat,at,s:6,detune:tilt-75,delay:0,end:at+.134,gain:energy,
    fx:{blocked:true,spread:Math.abs(order[0]-order.at(-1)),bass:order.some(s=>s>=4),up}})
 }
 if(n===2&&dead&&a.sweep){
  if(order.every(s=>s>=4)){
   contactLayer(events,beat,at+.002,'brush'+(seed+2)%8,.34*vel,tilt-170,.087,920,11300)
   contactLayer(events,beat,at,'wood'+(1+j%5),.24*vel,tilt+33,.063,600,4400)
  }
  contactLayer(events,beat,at,'brush'+seed%8,vel*(up?.114:.119),tilt+72,.093,510,8600)
  if(a.s>=4||order.includes(5))contactLayer(events,beat,at,'wood'+(1+j%5),.050*vel,tilt-126,.091,460,3900)
 }
 if(c.slap){
  contactLayer(events,beat,at,'brush'+seed%8,.49*vel,tilt+160,.082,610,12100)
  contactLayer(events,beat,at+.002,'wood'+(j%5+1),.77*vel,tilt+112,.108,160,5300)
 }
 if(rhtNotes.length){
  emitRhtContact()
 }
 // Picked bass samples already include the real release. A back brush
 // needs a moving hand, not just an isolated thumb on a wound string.
 if(a.sweep&&!a.mute&&a.s>=4&&n===1&&!a.fx.link&&!a.fx.glideIn){
  contactLayer(events,beat,at,'back'+j,.11*vel,tilt+115,.049,1400,10400)
 }
 if(n===1&&a.s>=3&&!a.fx.legato&&!a.fx.glideIn&&!a.mute&&a.sweep){
  contactLayer(events,beat,at,'brush'+seed%8,.088*vel,tilt,.073,1850,11500)
 }
 if(c.slap||c.catchBrush||(dead&&!a.sweep&&n>=3)){
  let thud=hitEvent([0,72,'body',2,0],seed,beat,amount,from)
  thud.fx={hand:true};thud.gain=vel*(c.catchBrush?.55:c.slap?.42:.29)
  events.push(thud)
 }
 if(dead&&a.sweep&&n===2&&order.every(s=>s<4)){
  contactLayer(events,beat,at,'wood'+(1+j%5),.205*vel,tilt,.102,110,3100)
 }
 if(dead&&(!a.sweep||c.slap)){
  let force=n>=3?.28:.145
  contactLayer(events,beat,at,'wood'+(1+j%5),vel*force,tilt-58,.16,69,2850)
  if(n>=3)contactLayer(events,beat,at+.002,'brush'+seed%8,vel*.205,tilt-115,.075,355,9000)
 }else if(a.sweep&&n>=2){
  // Natural transients only. Muted rakes retain more soundboard energy.
  let strokes=new Map()
  for(let e of notes)if(!e.fx.link&&!e.fx.glideIn){
   let pass=e.fx.fan||0
   strokes.set(pass,Math.min(strokes.get(pass)??Infinity,e.at))
  }
  for(let [k,when] of strokes){
   let gain=dead?(up?.16:.19):(n>=4?.052:order.every(s=>s>=3)?.205:.1)*(up?.88:1)
   let id=up?'back'+((j+k)%6):'brush'+((seed+3*k)%8)
   if(!dead&&n>=4&&order.some(s=>c.f[s]===0))gain*=1.54
   if(notes.some(e=>e.fx.afterNail))gain*=.32
   contactLayer(events,beat,when,id,vel*gain*(k&&k!==c.roll?.69:1),tilt+(up?155:-35)+k*46,dead?.093:k?.038:.063,dead?105:850,dead?3700:10400)
  }
 }
 const slide=notes.find(e=>Math.abs(e.fx.slide)>=3)
 if(slide&&slide.glide>.034){
  let start=Math.max(at,slide.at+slide.nominal-slide.glide)
  contactLayer(events,beat,start,'scrape'+(seed%4),rub*(pResonates?.166:0)*(slide.s>=3?1:.48),tilt-45,Math.min(.085,slide.glide),740,6750)
 }
}

