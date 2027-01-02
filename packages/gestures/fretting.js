// Follow the left hand in score time. A note length is not proof of a lift.
// A written rest, explicit release and same-string replacement outrank inference.
import { clamp } from '../shared/utils.js';
import { isWood228 } from '../engine/wood228.js';

export function resolveFingers(p,events,cuts,final,chokes=[]){
 const held=Array(6),groups=new Map()
 const hasFinger=v=>Number.isInteger(v)&&v>=0
 
 for(let e of events)if(e.s<6){
  if(!groups.has(e.beat))groups.set(e.beat,[])
  groups.get(e.beat).push(e)
 }
 function stop(e,t,why){
  if(!e||t>e.end+.0001)return
  e.end=Math.max(e.at+.002,Math.min(t,e.end))
  e.damp=why
 }
 function canReach(frets){
  if(!frets.length)return true
  let min=Math.min(...frets),max=Math.max(...frets)
  // Count a repeated fret as a possible barré. Estimate spread along a 648 mm neck.
  return new Set(frets).size<=4&&648*(2**(-min/12)-2**(-max/12))<=129
 }
 let boundaries=[...new Set([...groups.keys(),...cuts,...chokes])].sort((a,b)=>a-b)
 const rests=new Set(cuts),chokeSet=new Set(chokes)
 for(let t of boundaries){
  let chord=groups.get(t)||[],next=chord.map(e=>e.s)
  let fingers=chord.filter(e=>e.f>0&&!e.fx.dead&&(e.fx.pitch==null||e.fx.harmonicType===2)).map(e=>e.f)
  for(let n of held){
   if(!n||n.end<=t-.08)continue
   if(chokeSet.has(t)||chord.some(e=>e.fx.fullStop)){
    if(n.beat<t-.0001){
     if(n.at>=t-.001){
      n.end=n.at+.002;n.gain=0;n.chokedAt=n.end;n.chokeSuppressed=true;n.damp='damp'
      if(n.fx){delete n.fx.palmTarget;delete n.fx.palmSample;delete n.fx.voiced}
     }else{
      stop(n,t,'damp');n.chokedAt=n.end
     }
     if(held[n.s]===n)held[n.s]=null
     continue
    }
   }
   if(next.includes(n.s))continue
   if(n.s<2&&chord.some(e=>e.fx.muteHigh)){stop(n,t,'damp');continue}
   if(rests.has(t)&&n.fx.hold!=='hold'&&!n.fx.writtenRing&&(t>=n.notatedEnd-.02||!n.fx.len)){stop(n,t,'rest');continue}
   if(n.at>=t||n.mute||n.fx.hold==='hold'||n.fx.strict||n.fx.writtenRing||(n.fx.pitch!=null&&n.fx.harmonicType!==2))continue
   if(n.fx.len&&t<n.notatedEnd-.015){if(n.f>0)fingers.push(n.f);continue}
   if(n.f>0){
    const reassign=hasFinger(n.fx.finger)&&chord.some(e=>e.fx.finger===n.fx.finger&&e.f!==n.f)
    if(reassign||!canReach([...fingers,n.f]))stop(n,t-.018,'lift')
    else if(chord.length>=3&&!chord.some(e=>e.fx.thumb)&&chord.some(e=>e.fx.dead||e.sweep))stop(n,t-.014,'grip')
    else fingers.push(n.f)
   }
   if(n.s>=4&&n.f>0&&chord.some(e=>e.s>=4&&!e.mute&&e.s!==n.s))stop(n,t-.007,'bass')
  }
  for(let e of chord){
   let prior=held[e.s]
   if(prior){
    let move=e.at-prior.at
    if(e.fx.nailPlantAt!=null&&e.fx.nailPlantAt>prior.at+.005){
     stop(prior,e.fx.nailPlantAt+.004,'damp')
    }else if(!prior.chokedAt){
     if(e.fx.link||e.fx.glideIn){
      if(!prior.mute&&!prior.fx.strict&&!prior.damp&&prior.fx.hold!=='lift'&&prior.fx.hold!=='damp'&&move<1.5){
       prior.end=prior.fx.maxEnd!=null?Math.min(e.at,prior.fx.maxEnd):e.at
      }
     }
     if(prior.fx.slide&&Math.abs(prior.notatedEnd-e.at)<.08){
      prior.end=prior.fx.maxEnd!=null?Math.min(e.at,prior.fx.maxEnd):e.at
     }
     stop(prior,e.at,e.fx.link||e.fx.glideIn?'link':'replace')
    }
   }
   let action=e.fx.hold
   if(!e.mute&&!e.fx.slide&&!e.fx.short&&!e.fx.tambora){
    if(action==='lift'||action==='damp'){
     e.end=Math.min(final,e.notatedEnd);e.damp=action
    }else if(action==='hold'||e.fx.writtenRing||e.fx.naturalLength)e.end=final
    else if(p.resonate!==false&&!e.fx.strict){
     // The hand can keep fretting across a compatible change of string.
     if(e.f===0||(e.fx.pitch!=null&&e.fx.harmonicType!==2))e.end=final
     else if(e.fx.octaveNode)e.end=Math.min(final,e.notatedEnd+clamp(3.5*(e.notatedEnd-e.beat),1.34,3.1))
     else if(!e.fx.len)e.end=Math.min(final,Math.max(e.ringUntil??e.notatedEnd,Math.min(e.notatedEnd+1.45,e.barEnd+.92)))
     else e.end=Math.min(final,Math.max(e.ringUntil??e.notatedEnd,Math.min(e.notatedEnd+.92,e.barEnd+.26)))
    }
   }
   if(e.fx.maxEnd!=null)e.end=Math.min(e.end,e.fx.maxEnd)
   held[e.s]=e
  }
 }
 for(const e of events)if(e.s<6){
  if(e.fx?.maxEnd!=null)e.end=Math.min(e.end,e.fx.maxEnd)
  if(e.chokedAt!=null){e.end=Math.min(e.end,e.chokedAt);e.damp='damp'}
 }
 // A fretted grip displaced as a unit is stronger evidence of sliding
 // contact than an isolated change of fret. Even two frets can span 4 cm.
 const isWood=(typeof isWood228==='function'&&isWood228(p))
 const gripCovered=new Set()
 if(isWood){
  const lane=[]
  for(const t of boundaries){
   if(rests.has(t)||chokeSet.has(t))lane.fill(null)
   const chord=groups.get(t)||[],movements=new Map()
   for(const e of chord){
    const a=lane[e.s]
    lane[e.s]=e
    if(!a||!a.f||!e.f||a.mute||e.mute||a.fx.strict||a.fx.short||
       a.fx.pitch!=null||e.fx.pitch!=null||a.fx.slide||e.fx.link||e.fx.glideIn||
       a.fx.dead||e.fx.dead||a.fx.hold&&a.fx.hold!=='auto'||a.damp==='rest'||
       hasFinger(a.fx.finger)&&hasFinger(e.fx.finger)&&a.fx.finger!==e.fx.finger)continue
    const delta=e.f-a.f
    if(Math.abs(delta)<2||e.at-a.at>4.4)continue
    if(!movements.has(delta))movements.set(delta,[])
    movements.get(delta).push([a,e])
   }
   for(const move of movements.values()){
    if(move.length<2)continue
    // A still-fretted finger anchors the hand. A nearby chord change
    // can pivot around it without dragging the bass across the winding.
    const anchored=lane.some(n=>n&&n.beat<t&&n.f>0&&!n.mute&&!n.fx.dead&&
     n.fx.pitch==null&&!n.fx.slide&&n.end>t+.055&&
     move.every(([from,to])=>Math.max(Math.abs(from.f-n.f),Math.abs(to.f-n.f))<=3))
    const pair=move.filter(([a,e])=>a.s>=2&&e.at-a.end<.055&&e.at-a.at<.85)
     .sort(([a],[b])=>b.s-a.s)[0]
    if(!pair)continue
    const [a,e]=pair
    const cap=a.capo??p.capo??0
    const mm=648*Math.abs(2**(-(a.f+cap)/12)-2**(-(e.f+cap)/12))
    const dt=Math.min(.096,.026+mm*.00085,(e.at-a.at)*.38)
     // Open upper voices can ring through a released bass grip. Reduce
     // sliding pressure when no upper finger needs to travel with it.
     const freeTop=lane.slice(0,3).some(n=>n&&n.f===0&&n.end>t&&!n.mute)
     // A short reposition under ringing open strings can be lifted clear.
     // As travel increases there is less time to unload the fingertip.
     const loaded=clamp((mm-30)/65,0,1)
     // A pivot only brushes the last part of the winding on landing.
     // Shorten distance and time together to preserve travel speed.
     const fraction=anchored ? .65 : 1
     if(dt>.018){
      if(isWood)for(const [mFrom] of move)gripCovered.add(mFrom)
      const multiScale=isWood?Math.min(1.22,1+.11*(move.length-2)):1
      a.shift={to:e.f,dt:dt*fraction,until:e.at-.005,grip:true,fraction,
       pressure:(freeTop ? .08+.6*loaded : 1.15)*multiScale}
     }
   }
  }
 }
 // Prevent overlapping same-string dry sources, including a changed stroke direction.
 let last=[]
 for(let e of events)if(e.s<6){
  let a=last[e.s]
  if(a)a.tailStop=e.at
  // A loose position change can brush a wound string. A detached lift or a
  // hammer/pull has no sustained longitudinal contact.
  if(a&&!(isWood&&gripCovered.has(a))&&a.f>0&&e.f>0&&!a.mute&&!e.mute&&!a.fx.slide&&!e.fx.link&&!e.fx.glideIn&&
   !a.fx.short&&!a.fx.strict&&(!a.fx.hold||a.fx.hold==='auto')&&
   !a.damp?.match(/lift|rest|damp|grip|bass/)&&e.at-a.end<(isWood&&a.s>=3?.055:.035)&&e.at-a.at<.85&&
   a.fx.pitch==null&&e.fx.pitch==null&&Math.abs(e.f-a.f)>=3&&
   !(hasFinger(e.fx.finger)&&hasFinger(a.fx.finger)&&e.fx.finger!==a.fx.finger)){
    let dt=Math.min(.084,.024+.006*Math.abs(e.f-a.f),(e.at-a.at)*.32)
    if(!a.shift&&dt>.014)a.shift={to:e.f,dt,until:e.at}
  }
  if(a&&!a.chokedAt&&e.fx.nailPlantAt!=null&&e.fx.nailPlantAt>a.at+.005&&a.end>e.fx.nailPlantAt+.004){
   a.end=Math.max(a.at+.002,e.fx.nailPlantAt+.004);a.damp='damp'
  }else if(a&&!a.chokedAt&&a.end>=e.at-.012){a.end=Math.max(a.at+.002,e.at-(a.fx.retouch||0));a.damp=e.fx.link||e.fx.glideIn?'link':'replace'}
  if(a&&a.chokedAt!=null){a.end=Math.min(a.end,a.chokedAt);a.damp='damp'}
  last[e.s]=e
 }
 if(chokes.length){
  for(const ct of chokes){
   for(const e of events){
    if(!(e.beat<ct-.0001))continue
    if(e.s<6){
     if(e.at>=ct-.001){
      e.end=e.at+.002;e.gain=0;e.chokedAt=e.end;e.chokeSuppressed=true;e.damp='damp'
      if(e.fx){delete e.fx.palmTarget;delete e.fx.palmSample;delete e.fx.voiced}
     }else if(e.end>ct+.0001){
      e.end=Math.max(e.at+.002,ct);e.chokedAt=e.end;e.damp='damp'
     }
     if(e.chokedAt!=null&&e.shift&&e.shift.until>e.chokedAt+.001)delete e.shift
    }else if(e.stringDerived){
     if(e.at>=ct-.001){
      e.end=e.at+.002;e.gain=0;e.chokedAt=e.end;e.chokeSuppressed=true
     }else if(e.fx?.node&&e.end>ct+.0001){
      e.end=Math.max(e.at+.002,ct);e.chokedAt=e.end
     }
    }
   }
   for(const e of events){
    if(e.s>=6&&e.sourceEvent?.chokeSuppressed&&!e.chokeSuppressed){
     e.end=e.at+.002;e.gain=0;e.chokedAt=e.end;e.chokeSuppressed=true
    }
   }
  }
 }
}


// A velocity residual in MIDI units. Keep explicit per-note choices authoritative.
export function expression(c,s,order,j,beat,previous,next,fx,variation){
 const count=order.length,top=Math.min(...order),bass=Math.max(...order)
 const first=previous[s],age=first?Math.max(0,beat-first.beat):10
 const changed=!first||first.f!==c.f[s],continues=next&&next.f[s]!=null&&next.f[s]!==c.f[s]
 const goingUp=c.mode==='up',brush=goingUp||c.mode==='down'
 let delta=0
 if(count>=2){
  if(s===top)delta+=(changed?5:2)+(continues?3:0)
  else if(s===bass&&bass>=4)delta+=brush?(goingUp?-6:4):2
  else delta-=count>=4?11:5
  if(brush)delta+=(1-j/(count-1))*6-3
  if(s!==top&&!changed&&continues===false)delta-=3
 }
 if(age<.21&&!changed)delta-=goingUp?9:4
 if(age>.48&&s>=4&&c.f[s]===0)delta+=3
 if(fx.link||fx.glideIn){
  let remaining=(first?.velocity??c.v)*Math.exp(-age*(first?.mute?12:1.28))
  let hand=fx.link==='hammer'?14:fx.link==='pull'?10:6
  delta+=clamp(.44*remaining+hand-.41*c.v,-20,8)
 }
 if(fx.am)delta+=fx.dead?4:(j===0?5:-2)
 if(c.mode==='up')delta-=4
 return delta*variation
}


