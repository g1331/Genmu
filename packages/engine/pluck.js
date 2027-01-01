


// Plain string excitation. All timing and velocity have already been decided.
// History belongs to the physical string, across bar lines. A fresh render
// gets its own history, including during offline export.
function planPlucks(events,p,from){
 const wood=typeof isWood228==='function'&&isWood228(p)
 const lanes=Array.from({length:6},()=>({last:null,sequence:[],n:0}))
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
  if(low){
   const layers=[.16,.47,.26,.57,.85,.54,.97]
   for(let v=0;v<7;v++){
    let id=(open?'bo_':'bf_')+note+'_'+v
    if(bank[id])candidates.push({id,base:note,colour:layers[v],cost:0})
   }
  }
  if(!candidates.length){
   const rel=note-std[e.s],base=open?0:clamp(Math.round(rel),1,20)
   const offsets=wood?(open?[0,1,2]:[base,base+1,base-1,base+2,base-2]):(open?[0]:[base,base+1,base-1])
   for(const k of offsets){
    if(k<0||k>20||(!wood&&!open&&!k))continue
    for(let j=1;j<=3;j++){
     const id=[e.s,k,j].join('_')
     if(!bank[id])continue
     if(wood&&WOOD228_QUARANTINED.has(id))continue
     candidates.push({id,base:std[e.s]+k,colour:[0,.22,.57,.96][j],cost:Math.abs(k-base)*.57})
    }
   }
   // Safety fallback if every neighbor was quarantined
   if(!candidates.length){
    for(const k of open?[0]:[base,base+1,base-1]){
     if(k<0||k>20||(!open&&!k))continue
     for(let j=1;j<=3;j++){
      const id=[e.s,k,j].join('_')
      if(bank[id])candidates.push({id,base:std[e.s]+k,colour:[0,.22,.57,.96][j],cost:k===base?0:.57})
     }
    }
   }
  }
  if(!candidates.length)continue
  const same=a&&a.f===e.f&&a.fx.voiced&&e.at-a.at<1.7
  if(!same)prev.length=0
  for(const d of candidates){
   let cost=d.cost+2.25*Math.abs(d.colour-ideal)+.24*dice()
   // A repeat changes the contact point more readily than the attack layer.
   // Penalise jumping from the softest take straight to the hardest one.
   if(same)cost+=1.4*Math.max(0,Math.abs(d.colour-a.fx.colour)-.39)
   for(let k=1;k<=prev.length;k++){
    if(prev.at(-k)!==d.id)continue
    cost+=k===1?100:k===2?1.15:k===3?.52:k===4?.76:k===8?.51:.12
    // Reject a short pattern completing itself. A three-layer open note
    // must be able to reuse a take without repeating a whole motif.
    let run=0
    while(run<prev.length-k&&prev.at(-1-run)===prev.at(-1-k-run))run++
    if(k>1)cost+=.74*run+(run>=k-1?(k<=4?5.5:1.4):0)
   }
   d.cost=cost
  }
  let take=candidates.sort((x,y)=>x.cost-y.cost)[0]
  prev.push(take.id);if(prev.length>18)prev.shift()
  const id=take.id,rec=bank[id]
  const rawCents=e.detune+steelPitchComp(original[3],.79)
  let playCents=rawCents-Math.round(rawCents/100)*100
  if(Math.abs(playCents)>10)playCents=0
  e.id=id;e.detune=100*(note-take.base)-rec[3]+playCents
  e.delay=Math.max(0,rec[0]*.001-.003)
  if(low)f.lowProjection=true
  if(wood)f.wood228=true
  f.voiced=true;f.colour=take.colour
  f.tilt=clamp((ideal-take.colour)*(low?5.5:7.4),-4.4,4.4)
  f.pluckPoint=clamp(.15+.023*dice()+.011*(1-ideal),.09,.22)
  f.variation=dice()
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
    catchTime:a.fx.catchTime,lead:pluckLead(a),hz:440*2**((note-69)/12)}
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
function pluckLead(e){return e.fx.pinch?.0038:e.fx.pulseBass?.0062:.0051}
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
 return f.target*compensation*trebleRatio(e,buf,offset,rate,length)/power
}