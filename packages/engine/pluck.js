


import { clamp } from '../shared/utils.js';
import { random } from '../score/clock.js';
import { std } from '../score/model.js';
import { getBank } from '../instrument/bank-provider.js';
import { getSampleResolver } from '../instrument/sample-resolver.js';
import { WOOD228_QUARANTINED, WOOD228_STEEL_CAL } from '../instrument/instrument-profile.js';
import { measuredAttack } from '../audio/attack.js';
import { steelPitchComp } from '../core/performance.js';
import { isWood228, wood228NeutralEdge } from './wood228.js';
import { trebleRatio } from './treble.js';

// Plain string excitation. All timing and velocity have already been decided.
// History belongs to the physical string, across bar lines. A fresh render
// gets its own history, including during offline export.
function planPlucks(events,p,from){
 const bank=getBank()
 const wood=typeof isWood228==='function'&&isWood228(p)
 const resolver=typeof getSampleResolver==='function'?getSampleResolver(p):null
 const isSelectable=id=>resolver?resolver.isSelectable(bank,id):Boolean(bank[id]&&!(typeof WOOD228_QUARANTINED!=='undefined'&&WOOD228_QUARANTINED.has(id)))
 const humanScale=wood?clamp((p.human??50)/50,0,1.3):1
 const timbreScale=wood?Math.max(.40,humanScale):1
 const lanes=Array.from({length:6},()=>({last:null,sequence:[],n:0}))
 let handPos=0,touchBias=0,lastHandBeat=-1e9,handStep=0
 for(const e of events){
  if(!(e.s<6)||e.chokeSuppressed)continue
  const lane=lanes[e.s],a=lane.last,f=e.fx
  lane.last=e
  if(!plainString(e))continue
  const note=e.midiOpen+e.f,open=e.f===0
  const low=e.s===5&&note>=(open?36:37)&&note<=(open?40:51)
  const original=bank[e.id]
  const nominal=v=>Math.max(.011,Math.pow(v,.85)*Math.pow(.049,.15))
  // Keep gain contributions of the player (sweeps, explicit accents, etc.).
  // Remove legacy sample-specific compensation before matching acoustic energy.
  let target=e.gain*nominal(original[2])
  if(f.pulseBass)target/=(f.bassTogether?.79:.94)*(e.id.endsWith('_3')?.88:1)
  const loud=e.velocity,prev=lane.sequence
  const candidates=[]
  const seed=(Math.floor(e.beat*17341)^Math.imul(++lane.n,2341043)^Math.imul(8353,e.s+3))>>>0
  const choose=random(seed),dice=()=>choose()*2-1
  const ideal=clamp((loud-34)/66,0,1)
  // Phrase- & chord-correlated right-hand touch state: simultaneous chord notes share
  // one hand posture and consecutive strokes evolve smoothly rather than jumping randomly.
  if(wood&&e.beat>lastHandBeat+.001){
   if(timbreScale>0){
    const dtHand=lastHandBeat>-1e8?Math.max(0,e.beat-lastHandBeat):1.5
    const corr=Math.exp(-Math.min(2.2,dtHand)/.68)
    const hRng=random((Math.floor(e.beat*9173)^Math.imul(++handStep,14017)^7919)>>>0)
    const hStep=hRng()*2-1,tStep=hRng()*2-1
    handPos=clamp(handPos*corr+hStep*Math.sqrt(Math.max(.05,1-corr*corr))*.68,-1,1)
    touchBias=clamp(touchBias*corr+tStep*Math.sqrt(Math.max(.05,1-corr*corr))*.62,-1,1)
   }else{handPos=0;touchBias=0}
   lastHandBeat=e.beat
  }
  if(low){
   const layers=[.16,.47,.26,.57,.85,.54,.97]
   for(let v=0;v<7;v++){
    let id=(open?'bo_':'bf_')+note+'_'+v
    if(wood?isSelectable(id):Boolean(bank[id]))candidates.push({id,base:note,colour:layers[v],cost:0})
   }
  }
  if(!candidates.length){
   const rel=note-std[e.s]
   if(wood){
    const center=open?0:clamp(Math.round(rel),rel<=.5?0:1,20)
    const offsets=open?[0,1,2,3]:[center,center+1,center-1,center+2,center-2,center+3,center-3]
    if(!open&&rel<=.5&&e.f<=2&&!offsets.includes(0))offsets.push(0)
    const seenK=new Set()
    for(const k of offsets){
     if(k<0||k>20||seenK.has(k))continue
     if(!open&&k===0&&!(rel<=.5&&e.f<=2))continue
     seenK.add(k)
     const shiftSemis=(std[e.s]+k)-note
     const absShift=Math.abs(shiftSemis)
     // Penalize true pitch transposition nonlinearly (large downward shifts deform body formants & stretch attacks).
     const pitchCost=absShift*.62+Math.max(0,absShift-2)*.55+(shiftSemis>1.5?(shiftSemis-1.5)*.25:0)
     const charCost=(open!==(k===0))?1.15:0
     for(let j=1;j<=3;j++){
      const id=[e.s,k,j].join('_')
      if(!isSelectable(id))continue
      const cal=resolver?resolver.getSteelCal(id):(typeof WOOD228_STEEL_CAL!=='undefined'&&WOOD228_STEEL_CAL[id])
      candidates.push({id,k,base:std[e.s]+k,colour:cal?cal[0]:[0,.22,.57,.96][j],hfDb:cal?cal[1]:null,cost:pitchCost+charCost})
     }
    }
   }else{
    const base=open?0:clamp(Math.round(rel),1,20)
    const offsets=open?[0]:[base,base+1,base-1]
    for(const k of offsets){
     if(k<0||k>20||(!open&&!k))continue
     for(let j=1;j<=3;j++){
      const id=[e.s,k,j].join('_')
      if(!bank[id]||(resolver&&resolver.isUserQuarantined(id)))continue
      candidates.push({id,base:std[e.s]+k,colour:[0,.22,.57,.96][j],cost:Math.abs(k-base)*.57})
     }
    }
   }
   // Widened quarantine-safe search when local candidates are exhausted:
   // (a) nearby native bass notes on S6, (b) all frets 0..24 on the same string,
   // (c) adjacent strings (+-1..5) with pitch-shift detune compensation.
   // Never re-introduce a quarantined sample ID!
   if(!candidates.length&&wood){
    if(low){
     const bassLayers=[.16,.47,.26,.57,.85,.54,.97]
     const prefixes=open?['bo_','bf_']:['bf_','bo_']
     for(let d=1;d<=15&&!candidates.length;d++){
      for(const nn of [note+d,note-d]){
       if(nn<36||nn>51)continue
       for(const pref of prefixes){
        for(let v=0;v<7;v++){
         const id=pref+nn+'_'+v
         if(isSelectable(id))candidates.push({id,base:nn,colour:bassLayers[v],cost:d*.85+(pref!==prefixes[0]?.35:0)})
        }
       }
      }
     }
    }
    if(!candidates.length){
     for(let k=0;k<=24;k++){
      const shiftSemis=(std[e.s]+k)-note
      const absShift=Math.abs(shiftSemis)
      const pitchCost=absShift*.62+Math.max(0,absShift-2)*.55+(open!==(k===0)?1.15:0)
      for(let j=1;j<=3;j++){
       const id=[e.s,k,j].join('_')
       if(!isSelectable(id))continue
       const cal=resolver?resolver.getSteelCal(id):(typeof WOOD228_STEEL_CAL!=='undefined'&&WOOD228_STEEL_CAL[id])
       candidates.push({id,k,base:std[e.s]+k,colour:cal?cal[0]:[0,.22,.57,.96][j],hfDb:cal?cal[1]:null,cost:pitchCost})
      }
     }
    }
    if(!candidates.length){
     const bassLayers=[.16,.47,.26,.57,.85,.54,.97]
     for(let ds=1;ds<=5&&!candidates.length;ds++){
      for(const cs of [e.s-ds,e.s+ds]){
       if(cs<0||cs>5)continue
       for(let k=0;k<=24;k++){
        const shiftSemis=(std[cs]+k)-note
        const absShift=Math.abs(shiftSemis)
        const pitchCost=absShift*.62+Math.max(0,absShift-2)*.55+ds*2.0+(open!==(k===0)?1.15:0)
        for(let j=1;j<=3;j++){
         const id=[cs,k,j].join('_')
         if(!isSelectable(id))continue
         const cal=resolver?resolver.getSteelCal(id):(typeof WOOD228_STEEL_CAL!=='undefined'&&WOOD228_STEEL_CAL[id])
         candidates.push({id,k,base:std[cs]+k,colour:cal?cal[0]:[0,.22,.57,.96][j],hfDb:cal?cal[1]:null,cost:pitchCost})
        }
       }
       if(cs===5&&!candidates.length){
        for(let nn=36;nn<=51;nn++){
         for(const pref of ['bf_','bo_']){
          for(let v=0;v<7;v++){
           const id=pref+nn+'_'+v
           if(isSelectable(id))candidates.push({id,base:nn,colour:bassLayers[v],cost:Math.abs(nn-note)*.65+ds*2.0})
          }
         }
        }
       }
      }
     }
    }
   }
  }
  if(!candidates.length){
   if(wood){e._quarantineSuppressed=true;e.gain=0}
   continue
  }
  const same=a&&a.f===e.f&&a.fx.voiced&&e.at-a.at<1.7
  if(!wood&&!same)prev.length=0
  if(wood&&prev.length&&e.at-prev.at(-1).at>1.8)prev.length=0
  const adjIdeal=clamp(ideal+(wood?.045*timbreScale*touchBias:0),0,1)
  const intentIdeal=clamp(((e.writtenVelocity??loud)-34)/66,0,1)
  const prevIntentIdeal=a?.fx?.prevIntentIdeal??intentIdeal
  const intentStep=intentIdeal-prevIntentIdeal,absIntentStep=Math.abs(intentStep)
  const strokeBreak=!a||(!!a.sweep!==!!e.sweep)||(e.sweep&&a.sweep&&!!a.fx?.up!==!!f.up)||((f.accent||0)>=6)||((f.nail??null)!==(a.fx?.nail??null))||((f.rhFinger??null)!==(a.fx?.rhFinger??null))
  // Release continuity lock on intentional expressive contrast (written velocity jump, strum direction
  // reversal, explicit accent, or nail/flesh change) while keeping steady humanized repeats cliff-free.
  const contScale=strokeBreak?clamp(.25-.80*Math.max(0,absIntentStep-.12),0,.25):clamp(1-Math.max(0,absIntentStep-.14)/.24,0,1)
  let anchorHfDb=null
  if(wood){
   let bestBase=Infinity
   for(const d of candidates){
    const cErr=Math.abs(d.colour-ideal)
    const bc=d.cost+2.25*cErr+(cErr>.36?4.5*(cErr-.36):0)
    if(bc<bestBase){bestBase=bc;anchorHfDb=d.hfDb??null}
   }
   // Hysteresis across humanization velocity jitters on unchanged written gestures:
   // compare pre-humanization intent so identical written notes never flip across a >4.2 dB cliff.
   if(!strokeBreak&&lane.lastNote&&lane.lastNote.f===e.f&&Math.abs(intentIdeal-lane.lastNote.intentIdeal)<.11&&
      !!lane.lastNote.sweep===!!e.sweep&&(lane.lastNote.nail??null)===(f.nail??null)&&(lane.lastNote.rhFinger??null)===(f.rhFinger??null)&&lane.lastNote.hfDb!=null){
    anchorHfDb=lane.lastNote.hfDb
   }
  }
  for(const d of candidates){
   const colourErr=Math.abs(d.colour-adjIdeal)
   let cost=d.cost+2.25*colourErr+(wood&&colourErr>.36?4.5*(colourErr-.36):0)+(wood?.07*timbreScale*dice():.24*dice())
   // A repeat changes the contact point more readily than the attack layer.
   // In wood228, acoustic continuity dominates capped anti-repeat pressure on steady passages
   // without suppressing intentional dynamic/strum/accent contrast.
   if(wood&&anchorHfDb!=null&&d.hfDb!=null){
    const anchorExcess=Math.max(0,Math.abs(d.hfDb-anchorHfDb)-3.2)
    cost+=.85*anchorExcess+2.20*Math.max(0,anchorExcess-1.0)
   }
   if(wood){
    if(contScale>.001&&a&&a.fx.voiced&&e.at-a.at<1.25&&(a.f===0)===open){
     cost+=contScale*2.4*Math.max(0,Math.abs((d.colour-a.fx.colour)-intentStep)-.36)
     if(a.fx.hfDb!=null&&d.hfDb!=null){
      const expJump=intentStep*(e.s<=2?9.5:7.5)+((std[e.s]+(d.k??e.f))-(a.midiOpen+a.f))*.35
      const excessDb=Math.max(0,Math.abs((d.hfDb-a.fx.hfDb)-expJump)-2.6)
      cost+=contScale*(.95*excessDb+2.40*Math.max(0,excessDb-1.2))
     }
    }
   }else if(same)cost+=1.4*Math.max(0,Math.abs(d.colour-a.fx.colour)-.39)
   let repCost=0
   for(let k=1;k<=prev.length;k++){
    const entry=prev.at(-k)
    const pid=wood?entry.id:entry
    if(pid!==d.id)continue
    if(wood){
     const age=Math.max(0,e.at-entry.at)
     if(age>2.2)continue
     const ageDecay=Math.exp(-age/.85)
     repCost+=(k===1?1.85:k===2?1.10:k===3?.48:k===4?.45:k===8?.25:.08)*ageDecay
     let run=0
     while(run<prev.length-k){
      const p1=prev.at(-1-run),p2=prev.at(-1-k-run)
      if(p1.id!==p2.id)break
      run++
     }
     if(k>1)repCost+=(.38*run+(run>=k-1?(k<=4?1.25:.60):0))*ageDecay
    }else{
     cost+=k===1?100:k===2?1.15:k===3?.52:k===4?.76:k===8?.51:.12
     // Reject a short pattern completing itself. A three-layer open note
     // must be able to reuse a take without repeating a whole motif.
     let run=0
     while(run<prev.length-k&&prev.at(-1-run)===prev.at(-1-k-run))run++
     if(k>1)cost+=.74*run+(run>=k-1?(k<=4?5.5:1.4):0)
    }
   }
   if(wood&&repCost>0)cost+=Math.min(2.45,repCost)
   d.cost=cost
  }
  let take=candidates.sort((x,y)=>x.cost-y.cost)[0]
  prev.push(wood?{id:take.id,at:e.at}:take.id);if(prev.length>18)prev.shift()
  const id=take.id,rec=bank[id]
  const rawCents=e.detune+steelPitchComp(original[3],.79)
  let playCents=rawCents-Math.round(rawCents/100)*100
  if(Math.abs(playCents)>10)playCents=0
  e.id=id;e.detune=100*(note-take.base)-rec[3]+playCents
  e.delay=Math.max(0,rec[0]*.001-.003)
  if(low&&/^b[of]_/.test(id))f.lowProjection=true
  if(wood)f.wood228=true
  f.voiced=true;f.colour=take.colour;f.hfDb=take.hfDb??null;f.prevIdeal=ideal;f.prevIntentIdeal=intentIdeal
  if(wood)lane.lastNote={f:e.f,ideal,intentIdeal,hfDb:take.hfDb??null,sweep:!!e.sweep,nail:f.nail??null,rhFinger:f.rhFinger??null}
  const hfComp=(wood&&anchorHfDb!=null&&take.hfDb!=null)?clamp((anchorHfDb-take.hfDb)*.35,-1.8,1.8):0
  f.tilt=clamp((ideal-take.colour)*(low?5.5:7.4)+hfComp,-4.4,4.4)
  const hasRhFinger=Number.isInteger(f.rhFinger)&&f.rhFinger>=0&&f.rhFinger<=4
  if(f.pluckPos!=null){
   const pos=clamp(Number(f.pluckPos),0,100)
   f.pluckPoint=pos<=50?(.055+(pos/50)*.10):(.155+((pos-50)/50)*.125)
   f.variation=wood?clamp((.65*touchBias+.35*dice())*timbreScale,-1,1):dice()
  }else if(f.zone==='tasto'||f.wood228Tasto){
   f.pluckPoint=clamp(.255+(wood?.008*timbreScale*handPos:.008*dice()),.23,.28)
   f.variation=wood?clamp((.65*touchBias+.35*dice())*timbreScale,-1,1):dice()
  }else if(hasRhFinger){
   const rhPluckBase=[.205,.165,.145,.122,.110][f.rhFinger]
   if(wood){
    f.pluckPoint=clamp(rhPluckBase+.012*timbreScale*handPos+.008*(1-ideal)+.004*timbreScale*dice(),.095,.225)
    f.variation=clamp((.65*touchBias+.35*dice())*timbreScale,-1,1)
   }else{
    f.pluckPoint=clamp(rhPluckBase+.012*dice()+.008*(1-ideal),.09,.225)
    f.variation=dice()
   }
  }else if(wood){
   const edgePos=(f.edge!=null?(f.edge-.5):0)*-.032
   f.pluckPoint=clamp(.155+.022*timbreScale*handPos+.018*(1-ideal)+edgePos+.006*timbreScale*dice(),.095,.215)
   f.variation=clamp((.65*touchBias+.35*dice())*timbreScale,-1,1)
  }else{
   f.pluckPoint=clamp(.15+.023*dice()+.011*(1-ideal),.09,.22)
   f.variation=dice()
  }
  target*=Math.pow(clamp(loud,28,127)/80,.16)
  f.target=target
  e.gain=target/rec[2]
  if(same&&a.damp==='replace'&&a.fx.hold!=='damp'&&a.fx.hold!=='lift'&&!a.fx.short&&!a.fx.strict&&
     a.end>=e.at-.028&&e.at-a.at>.035&&e.at-a.at<1.42){
   const dt=e.at-a.at
   // The fingertip first absorbs the old motion while the string is being
   // loaded. Move its last fade up to the release; never extend past it.
   // A lighter second pluck needs a more complete catch of the preceding vibration.
   const brake=clamp((a.fx.target-target)/Math.max(.001,a.fx.target),0,1)
   const contact=clamp((.010+.014*brake+.009*(1-(f.edge??.42))+.002*f.variation)*clamp(dt/.24,.56,1.26),.005,dt*.28)
   a.fx.catchTime=Math.max(contact,Math.min(.027,e.at-a.end))
   a.end=e.at
   f.repluck={id:a.id,elapsed:dt,rate:2**(a.detune/1200),strength:a.fx.target,
    catchTime:a.fx.catchTime,lead:effectivePluckLead(a,wood),hz:440*2**((note-69)/12)}
  }
  if(wood&&a&&!a.mute&&!a.fx.dead&&a.fx.hold!=='damp'&&a.fx.hold!=='lift'&&!a.fx.short&&!a.fx.strict&&a.end>=e.at-.035){
   const vdt=e.at-a.at
   if(vdt>.022&&vdt<.24){
    const vc=clamp(Math.exp(-vdt/.14),0,.90)
    f.vibCarry=Math.max(f.vibCarry||0,vc)
    if(a.damp==='replace'){
     const catchMin=clamp(.005+.003*vc,.005,.008)
     a.fx.catchTime=Math.max(a.fx.catchTime||0,catchMin)
     if(a.end>e.at)a.end=Math.max(a.at+.015,e.at)
    }
   }
  }
 }
}
function plainString(e){
 const f=e.fx
 return !e.path&&!e.mute&&!f.dead&&!f.link&&!f.legato&&!f.slide&&!f.glideIn&&!f.exit&&
    !f.body&&!f.tapH&&!f.rake&&!f.am&&!f.handTap&&!f.fullStop&&!f.fan&&!f.fanRelease&&!f.caught&&!f.blocked&&
    !f.wood228SnapPizz&&!f.wood228ChimeZone&&
    !f.entry&&!f.bend&&f.pitch==null&&typeof e.id==='string'&&/^[0-5]_\d+_[123]$/.test(e.id)
}
function pluckLead(e){return e.fx.pinch?.0038:(e.fx.pressure!=null||e.fx.pulseBass)?.0062:.0051}
function effectivePluckLead(e,wood=false){
 const base=pluckLead(e),rate=2**(e.detune/1200)
 return base*(wood&&e.fx.wood228&&rate<.92?clamp(rate,.74,1):1)
}
function sourceStart(buf,lead,rate){return Math.max(0,measuredAttack(buf)-lead*rate)}
// Measure a post-attack window, not the energy averaged across a whole sample.
// A small presence contribution compensates for picks with a very thin attack.
function takeEnergy(buf,offset,rate,window,thumb=false){
 const data=buf.getChannelData(0),sr=buf.sampleRate,i0=Math.floor(sr*offset),end=Math.min(data.length,i0+Math.round(sr*rate*window))
 let dc=0,low=0,power=0,early=0
 const k=1-Math.exp(-4*Math.PI*1250/(sr*rate)),h=1-Math.exp(-4*Math.PI*34/(sr*rate))
 let j=0,first=Math.floor(sr*rate*.045)
 for(let i=i0;i<end;i+=2){
  const x=data[i];dc+=h*(x-dc);low+=k*(x-low)
  let sq=(x-dc)**2+(thumb?.085:.47)*(x-low)**2
  power+=sq;if(i-i0<first)early+=sq
  j++
 }
 const attack=thumb?.045:.14
 return Math.max(.003,Math.sqrt((1-attack)*power/Math.max(j,1)+attack*early/Math.max(1,Math.min(j,first/2))))
}
function pluckGain(e,buf,offset,rate){
 const f=e.fx,hz=440*2**((e.midiOpen+e.f-69)/12)
 const length=clamp(e.end-e.at-.012,.053,f.thumbFilter?.19:.175)
 const power=f.airTake?takeEnergy(buf,0,rate,length,true):takeEnergy(buf,offset,rate,length,!!f.thumbFilter)
 const compensation=f.lowProjection?(hz<85?.765:.85):1
 // In wood228 mode, voice.js skips legacy topResponse(); do NOT apply trebleRatio()'s
 // +2..+3.5 dB soft-treble boost designed for topResponse() cuts! Use a gentle tilt+edge-matched
 // compensation so pp -> ff dynamic contrast stays natural and uncompressed.
 const defEdge=typeof wood228NeutralEdge==='function'&&f.wood228?wood228NeutralEdge(e):(e.s>=4?.27:e.s===3?.42:.56)
 const eqDb=.20*(f.tilt||0)+1.15*((f.edge??defEdge)-defEdge)
 const ratio=f.wood228?clamp(10**(-eqDb/20),.88,1.14):trebleRatio(e,buf,offset,rate,length)
 return f.target*compensation*ratio/power
}

export {
 planPlucks, plainString, pluckLead, effectivePluckLead, sourceStart, takeEnergy, pluckGain,
};