// A small modal companion to the sampled strings, shared across the entire phrase.
// Each mode carries displacement and velocity. An orthogonal rotation exchanges
// energy between the collective bridge velocity and the plate, in both directions.
export function createResonanceCore(cfg){
 const clampFn=(n,l,h)=>Math.max(l,Math.min(h,n))
 const randomFn=seed=>()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
 const speedAtFn=(u,style)=>{
  switch(style){
   case 'grace':return 1.24-.48*u
   case 'steady':return 1
   case 'late':return .11+1.78*u
   case 'early':return 1.89-1.78*u
   default:return .10+5.40*u*(1-u)
  }
 }
 const {
  wood,woodModal,useBoard,H,port,sr,B,N,from,
  rubGain,hitVolume,resonate,guarded,
  airScale=1,couplingScale=1,
  sixProfilesVal,sixBoardVal,timeline
 }=cfg
 const modalReleaseFn=(e,h)=>{
  const s=e.s,[second,third,,,position]=sixProfilesVal[s]
  const edge=e.fx.edge??(s>=3?.09:.49)
  const x=e.fx.wood228&&e.fx.pluckPoint?clampFn(e.fx.pluckPoint,.08,.43):Math.min(.43,position*2**(e.f/15)+.012*Math.sin(e.beat*21+s))
  const shape=Math.sin(Math.PI*h*x)
  const db=h===1?0:h===2?second:h===3?third:third-13*Math.log10(h/3)
  const width=(s>=3?.137:.081)*(1.26-edge*.75)
  return (1+.07*(h-1))*10**(db/20)*Math.exp(-.5*width*width*(h*h-1))*
   (h===1?1:shape*1.28)*10**((edge-.45)*Math.log2(h)*.14)
 }
 const wPortAngle=.0086,wPortC=Math.cos(wPortAngle)-1,wPortS=Math.sin(wPortAngle)
 const decay=new Float64Array(N),cs=new Float64Array(N),sn=new Float64Array(N),q=new Float64Array(N),v=new Float64Array(N)
 const weights=new Float64Array(N),stop=new Float64Array(6),target=new Float64Array(6)
 stop.fill(Infinity)
 const rebound=new Int32Array(6)
 const recirc=Array.from({length:6},()=>new Float32Array(250)),period=new Int32Array(6),impulse=new Float64Array(6),sounding=new Float64Array(6)
 let brush=0,brushLow=0,palm=0,nail=0,buzz=0,knock=0,fretNoise=0,lp=0,air=0,randomUnit=randomFn(844)
 const curCapo=[...cfg.curCapo]
 const curTuning=[...cfg.curTuning]
 const openMidi=[...cfg.openMidi]
 function set(k,hz,d){
  let a=2*Math.PI*Math.min(7350,hz)/sr;cs[k]=Math.cos(a);sn[k]=Math.sin(a);decay[k]=Math.exp(-d/sr)
 }
 function tune(s,m){
  let f=440*2**((m-69)/12)
  if(useBoard){
   const profile=sixProfilesVal[s],stiffness=profile[3]*Math.max(.6,2**((m-openMidi[s])/7))
   let norm=0
   for(let h=1;h<=H;h++){
    const i=s*H+h-1,hz=f*h*Math.sqrt(1+stiffness*(h*h-1))
    const loss=woodModal?(profile[2]*1.45+(h-1)*(s<3?1.15:.78)+.03*h*h):(profile[2]+(h-1)*(s<3?.86:.58)+.023*h*h)
    set(i,hz,loss)
    weights[i]=hz>7300?0:(h%2?1:-1)/Math.pow(h,.82)
    norm+=weights[i]**2
    if(!weights[i])v[i]=q[i]=0
   }
   if(norm)for(let i=s*H;i<(s+1)*H;i++)weights[i]/=Math.sqrt(6*norm)
   return
  }
  for(let k=0;k<4;k++){
   let h=k+1,i=s*H+k;set(i,f*h*(1+.00005*h*h),1.7+.64*k+.16*s)
   weights[i]=(k%2?-1:1)*[.8,.48,.30,.20][k]/Math.sqrt(6*.999)
  }
 }
 for(let s=0;s<6;s++)tune(s,openMidi[s])
 if(woodModal)sixBoardVal.forEach(([hz,loss,w],i)=>{set(B+i,hz,loss*(i<2?1.45:1.05));weights[B+i]=airScale===1?(w/port.norm):(w/port.norm)*airScale})
 else for(let i=0;i<5;i++){set(B+i,[96,182,211,352,531][i],[15,18,23,37,48][i]);weights[B+i]=[.62,.54,-.43,.32,-.19][i]/Math.sqrt(.9994)}
 const rubbing=[]
 const upper=[[],[],[],[],[],[]]
 function thumbLifts(e){
  const f=e.fx
  return f.thumb&&!f.mute&&!f.strict&&!f.short&&f.hold!=='damp'&&f.hold!=='lift'&&!guarded?.[e.s]
 }
 function excite(e,t){
  const s=e.s,fx=e.fx
  if(s<3)return
  upper[s].length=0
  const bounce=thumbLifts(e)
  if(fx.thumb&&!bounce)return
  const reboundWire=bounce||(fx.handTap&&!e.mute&&!fx.dead&&fx.pitch==null&&fx.chimeMidi==null)
  if(!reboundWire&&(!e.sweep||e.mute||fx.am||fx.legato||fx.glideIn||fx.pitch!=null||fx.chimeMidi!=null||fx.slide))return
  const f=440*2**(((e.midiOpen??openMidi[s])+e.f-69)/12)
  const contact=(fx.up?.157:.184)+.013*Math.sin(e.beat*15.1+s)
  const strength=(e.velocity/88)**1.16*(e.f?.52:1)*(fx.fan===1?.74:1)
  const modes=bounce?[13,15,17,19,21,24,27,30,33,37,41,45,49,53,57,61,66,71,76,81,86]:
   reboundWire?[13,16,19,22,25,28,31,34,38,43,47,51,56,61]:[3,4,5,6,8,9,12,13,14,18,22,26,28,31]
  const until=bounce?Math.min(t+sr*.44,Math.round(((fx.thumbStop??Infinity)-from)*sr)):t+Math.min(sr*.49,(e.end-e.at)*sr)
  for(let i of modes){
   const hz=f*i*Math.sqrt(1+(s===3?.000018:.000013)*i*i)
   if(hz>6830)break
   const z=6.283185*hz/sr,loss=Math.exp(-(bounce?6.2+hz*.00125:(reboundWire?12:3.65)+hz*.0017)/sr)
   let body=.42+1.48*Math.exp(-(((hz-1840)/265)**2))+.68*Math.exp(-(((hz-3900)/470)**2))
   const ampVal=(reboundWire?.017*clampFn((hz-1600)/950,0,1):.027)*strength*body*Math.sin(Math.PI*i*contact)*(6/i)**.39
   const steel=bounce?ampVal*(1.02-.26*clampFn((hz-3450)/1200,0,1)):ampVal
   upper[s].push({c:Math.cos(z)*loss,sn:Math.sin(z)*loss,x:0,y:steel,begin:t,end:until})
  }
 }
 let cursor=0,index=0
 const activeOffset=[0,0,0,0,0,0],activeNoteId=[-1,-1,-1,-1,-1,-1],dampedStr=new Uint8Array(cfg.dampedStr),sympOnly=new Uint8Array(6),heldActive=new Uint8Array(6)
 function exciteSympatheticStrings(strCoup,dMask){
  const sympWindow=Math.round(sr*1.25)
  for(let lane=0;lane<6;lane++){
   if(target[lane]||dampedStr[lane]||guarded?.[lane]||(dMask&(1<<lane)))continue
   const isHeld=heldActive[lane]===1&&cursor<=stop[lane]
   const isIdle=!isHeld
   if(isIdle){
    if(cursor>stop[lane]&&activeOffset[lane]!==0){
     for(let j=0;j<H;j++){const idx=lane*H+j;v[idx]*=.15;q[idx]*=.15}
     activeOffset[lane]=0
     tune(lane,openMidi[lane])
    }
    heldActive[lane]=0
    sympOnly[lane]=1
    if(!Number.isFinite(stop[lane])||cursor>stop[lane])stop[lane]=cursor+sympWindow
    else stop[lane]=Math.max(stop[lane],cursor+sympWindow)
   }
   const laneW=(lane>=3?1.08:.82)*(isIdle?.72:1)
   for(let h=1;h<=Math.min(4,H);h++){
    const idx=lane*H+h-1
    if(weights[idx])v[idx]+=strCoup*laneW*Math.sin(1.22*h)/Math.pow(h,.95)
   }
  }
 }
 function step(length,out){
  for(let k=0;k<length;k++,cursor++){
   while(index<timeline.length&&timeline[index].at<=cursor){
    let entry=timeline[index++]
    if(entry.capo){
     for(let s=0;s<6;s++){
      const nextOpen=curTuning[s]+entry.capo[s]
      if(openMidi[s]!==nextOpen){
       curCapo[s]=entry.capo[s]
       openMidi[s]=nextOpen
       activeOffset[s]=0
       for(let j=0;j<H;j++){let i=s*H+j;v[i]*=.12;q[i]*=.12}
       tune(s,openMidi[s])
      }
     }
     continue
    }
    if(entry.peg){
     const {s,midi,smooth}=entry.peg
     const prevOpen=openMidi[s]
     curTuning[s]=midi
     openMidi[s]=curTuning[s]+curCapo[s]
     if(stop[s]<=cursor)activeOffset[s]=0
     if(Math.abs(openMidi[s]-prevOpen)>.0001){
      if(!smooth)for(let j=0;j<H;j++){let i=s*H+j;v[i]*=.35;q[i]*=.35}
      tune(s,openMidi[s]+activeOffset[s])
     }
     continue
    }
    if(entry.bend){
     const {s,offset,nid}=entry.bend
     if(activeNoteId[s]===nid&&stop[s]>cursor){
      activeOffset[s]=offset
      tune(s,openMidi[s]+offset)
     }
     continue
    }
    if(entry.rub){rubbing.push(entry.rub);continue}
    if(entry.friction){fretNoise+=(entry.s<2?.0017:.0042)*rubGain*entry.speed
     let tap=(.0035+.010*Math.abs(v[entry.s*H]))*(.5+randomUnit())*rubGain*entry.speed
     v[B+1]+=tap;v[B+3]-=.84*tap
     const nextPitch=openMidi[entry.s]+entry.offset
     activeOffset[entry.s]=entry.offset
     tune(entry.s,nextPitch);continue}
    if(entry.free){
     let n=entry.free
     if(stop[n.s]===Math.round((n.end-from)*sr)&&target[n.s]){
      activeOffset[n.s]=0;dampedStr[n.s]=0;sympOnly[n.s]=0;heldActive[n.s]=0;tune(n.s,openMidi[n.s]);stop[n.s]=Infinity;target[n.s]=0
     }
     continue
    }
    if(entry.off){let n=entry.off
     if(stop[n.s]===cursor){
      if(n.damp==='lift'){
       if(wood&&n.f>0){
        const residual=Math.min(1,(n.velocity||80)/104)**1.6*Math.exp(-2.8*Math.max(0,n.end-n.at))*rubGain
        fretNoise+=.00075*residual
        v[B+1]+=.0026*residual
        if(N>B+2)v[B+2]-=.0018*residual
       }else fretNoise+=.00085
      }
      if(n.damp==='damp')knock+=.012
      for(let j=0;j<H;j++){let i=n.s*H+j;v[i]*=.04;q[i]*=.04}
      if(n.damp==='lift'){activeOffset[n.s]=0;dampedStr[n.s]=0;sympOnly[n.s]=0;heldActive[n.s]=0;tune(n.s,openMidi[n.s]);stop[n.s]=Infinity;target[n.s]=0}
      else if(n.damp==='damp'||n.damp==='rest'||n.damp==='grip'){dampedStr[n.s]=1;sympOnly[n.s]=0;heldActive[n.s]=0}
     }
     continue
    }
    let e=entry.e,fx=e.fx,s=e.s
    if(s===6){
     if(fx.hand){
      let impulseVal=e.gain
      for(const lane of fx.adjacentStrings||[]){
       if(target[lane]||guarded?.[lane]||stop[lane]<cursor)continue
       for(let h=1;h<=H;h++){
        const i=lane*H+h-1
        if(weights[i])v[i]+=impulseVal*.11*Math.sin(1.45*h)/Math.sqrt(h)
       }
      }
      for(let i=B;i<N;i++)v[i]+=impulseVal*weights[i]*(i===B?.61:1.07)
      knock+=impulseVal*.26
     }else if(fx.body){
      const resScale=fx.hitTone&&fx.hitTone.resonance!=null?clampFn(fx.hitTone.resonance,0,100)/50:1
      const hitScale=fx.couplingHitScale!=null?fx.couplingHitScale:(hitVolume/74)
      let strength=hitScale*e.gain
      const isPalmHit=woodModal?!!(fx.pm||fx.hitHand===0):!!fx.pm
      if(isPalmHit&&strength>0)palm=Math.max(palm,sr*(.048+.018*strength))
      const spot=fx.hitSpot??(fx.golpeHit?3:fx.pm?2:0)
      if(woodModal){
       const spotW=spot===1?[0.65,1.05,1.10,1.00,0.85,0.65,0.45,0.35]:
        spot===2?[0.85,0.75,0.95,1.05,0.80,0.55,0.40,0.30]:
        spot===3?[0.30,0.45,0.75,1.05,1.00,0.85,0.65,0.50]:
        spot===4?[0.15,0.25,0.45,0.70,1.15,1.05,0.85,0.65]:
        [1.00,0.95,0.85,0.70,0.50,0.35,0.25,0.20]
       const scale=resScale===1?(fx.pm?.86:.56):(fx.pm?.86:.56)*resScale
       for(let i=B;i<N;i++)v[i]+=strength*weights[i]*scale*(spotW[i-B]??.6)
       if(!fx.chordDamped&&!fx.chokeHit&&!fx.bodyBrush&&!fx.woundScrape&&resonate&&resScale>0&&couplingScale>0&&strength>0){
        const baseStrCoup=(spot===1?.115:fx.pm||spot===0?.078:spot===2?.068:spot===3?.038:.028)*strength
        const scaledBase=couplingScale===1?baseStrCoup:baseStrCoup*couplingScale
        const strCoup=resScale===1?scaledBase:scaledBase*resScale
        exciteSympatheticStrings(strCoup,fx.deadMask||0)
       }
      }else{
       const baseScale=fx.pm?.64:.31
       const scale=resScale===1?baseScale:baseScale*resScale
       for(let i=B;i<N;i++)v[i]+=strength*weights[i]*scale
      }
      knock+=strength*(fx.pm?.22:.09)*(resScale===1?1:(.35+.65*resScale))
     }else if(fx.slap){
      buzz+=.021
      if(woodModal&&!fx.chordDamped&&resonate&&couplingScale>0){
       const hitScale=fx.couplingHitScale!=null?fx.couplingHitScale:(hitVolume/74)
       const resScale=fx.hitTone&&fx.hitTone.resonance!=null?clampFn(fx.hitTone.resonance,0,100)/50:1
       const strength=hitScale*(e.gain||.16)
       if(resScale>0&&strength>0){
        const spotW=[0.30,0.45,0.75,1.05,1.00,0.85,0.65,0.50]
        const bodyScale=.18*resScale
        for(let i=B;i<N;i++)v[i]+=strength*weights[i]*bodyScale*(spotW[i-B]??.6)
        const baseStrCoup=.013*strength
        const scaledBase=couplingScale===1?baseStrCoup:baseStrCoup*couplingScale
        const strCoup=resScale===1?scaledBase:scaledBase*resScale
        exciteSympatheticStrings(strCoup,fx.deadMask||0)
       }
      }
     }
     continue
    }
    excite(e,cursor);let contact=fx.contact??1
    let force=e.velocity/90*(fx.ghostBrush??1),held=fx.legato||fx.glideIn,sign=fx.up?-1:1
    const baseOpen=e.midiOpen??openMidi[s]
    const preBendSemis=woodModal&&Array.isArray(fx.bend)&&fx.bend.length&&(Number(fx.bend[0][0])||0)<=.0001?(Number(fx.bend[0][1])||0)/100:0
    const frequencyKey=(fx.chimeMidi??fx.pitch??(baseOpen+e.f))+preBendSemis
    activeOffset[s]=frequencyKey-baseOpen
    activeNoteId[s]=entry.nid
    dampedStr[s]=e.mute?1:0
    sympOnly[s]=0
    heldActive[s]=1
    tune(s,openMidi[s]+activeOffset[s])
    stop[s]=Math.round((e.end-from)*sr);target[s]=e.mute?1:0
    rebound[s]=thumbLifts(e)?cursor+Math.round(sr*.0024):0
    if(rebound[s]&&e.damp!=='rest')stop[s]=Math.round(((fx.thumbStop??Infinity)-from)*sr)
    if(e.continuation)continue
    if(woodModal){
     if(!e.sweep&&!e.mute&&!fx.dead&&!fx.am&&!fx.tapH&&!held){
      const woodImpulse=force*.042/Math.sqrt(Math.max(1,fx.count||1))
      v[B+2]+=woodImpulse
      v[B+3]-=woodImpulse*.78
      v[B+4]+=woodImpulse*.45
     }
     if(!held&&!e.mute&&!fx.dead){
      const prevMotion=Math.min(.25,Math.abs(v[s*H])+.4*Math.abs(v[s*H+1]))
      if(prevMotion>.012){
       knock+=prevMotion*.085*(1-(fx.edge??.45))
       v[B+2]+=prevMotion*.065
      }
     }
    }
    if(fx.am||fx.tapH||fx.dead){
     if(fx.atBoard){
      const snap=fx.strike*Math.max(.1,force-sign*v[s*H]*.4)
      buzz+=snap*.041;fretNoise+=snap*.063
      v[B]+=.059*snap;v[B+2]+=.063*snap;v[B+3]+=.092*snap;v[B+4]-=.046*snap
     }else if(fx.dead&&!fx.am&&!('ghostBrush' in fx)){
      v[B]+=.019*force;v[B+1]+=.022*force;v[B+3]+=.037*force
     }
     if(fx.tapH){
      let hit=fx.strike*Math.max(0,force-v[s*H]*1.2)/Math.sqrt(fx.count)
      buzz+=.095*hit
      fretNoise+=.108*hit
      v[B+3]+=.085*hit
     }
     if(fx.thumb){
      knock+=.044*force;buzz+=.032*force
      v[B]+=(rebound[s]?.058:.31)*force
     }
     let incoming=v[s*H]+.43*v[s*H+1],d=fx.thumb?.118:fx.rake?.17:fx.am?.235:fx.tapH?.068:.043
     let strength=Math.max(.012,force*d-sign*incoming*.23)
     if(fx.ghostBrush!=null)strength*=fx.ghostBrush*.6
     recirc[s].fill(0)
     if(fx.am){
      if(fx.rake){
       const strike=contact*Math.max(0,force-sign*incoming*.35)
       const clack=Math.max(0,strike-.25)
       nail+=.12*strike
       buzz+=.15*clack
       fretNoise+=.081*clack
       v[B+2]+=.048*strike;v[B+4]-=.063*strike
      }
      strength*=contact*(fx.rake?.36:.30)
     }
     if(fx.tapH)strength*=fx.strike*1.08/Math.sqrt(fx.count)
     if(wood&&fx.dead&&!fx.thumb&&!fx.am)strength*=.42
     impulse[s]=strength*(rebound[s]?.52:1);sounding[s]=cursor+(fx.am?820:780)
     period[s]=Math.min(249,Math.max(5,Math.round(sr/(440*2**(((fx.chimeMidi??fx.pitch??((e.midiOpen??openMidi[s])+e.f))-69)/12)))))
     nail+=strength*(wood&&!fx.am&&!fx.thumb&&!fx.tapH?.38:.55);buzz+=strength*(wood&&fx.dead&&!fx.thumb&&!fx.am?.36:.46)
    }
    if(fx.pressure!=null){
     const tap=force*(1-.32*fx.pressure)
     nail+=.022*tap*fx.pickEdge;knock+=.043*tap*(1-fx.pickEdge)
     v[B]+=.011*tap;v[B+1]+=.015*tap;v[B+3]+=.008*tap
    }
    if(fx.brush)brush+=(wood?.42:1)*fx.brush*(.055+.043*(fx.edge??.53))*force
    if(fx.edge!=null){
     const scale=wood?.45:1
     nail+=scale*force*.049*fx.edge**1.8
     knock+=force*.054*(1-fx.edge)**2
    }
    if(held)fretNoise+=(fx.link==='pull'?.015:.022)*force
    for(let j=0;j<H;j++){
      let i=s*H+j,prev=held?.69:e.mute?.02:.11
      let incident=v[i];v[i]*=prev;q[i]*=prev
      if(rebound[s]&&weights[i]){
       const h=j+1
       v[i]+=(h===1?.16:h<=4?.117:.103)*force*Math.sin(h*1.02)/Math.sqrt(h)
       continue
      }
      if(useBoard){
       if(!weights[i])continue
       if(j>=4){
        if(!e.mute&&!fx.dead&&fx.pitch==null&&fx.chimeMidi==null)v[i]+=.018*force*modalReleaseFn(e,j+1)
        continue
       }
      }
      if(fx.am){
       let kick=contact*Math.max(0,(fx.rake?.105:.053)*force-sign*incident*.32)
       v[i]+=sign*kick*Math.sin((j+1)*(fx.nearBridge?.42:1.26))
       if(Math.abs(q[i])+kick>.10)buzz+=.009*Math.min(1,kick*5)
      }
      const isPureHarmonic=fx.pitch!=null||fx.chimeMidi!=null
      let amount=fx.pressure!=null?.043-.014*fx.pressure:e.mute?.023:isPureHarmonic?.068:held?.032:.055
      if(fx.edge!=null)amount*=Math.exp((fx.edge-.5)*j*.64)
      v[i]+=amount*force*(isPureHarmonic?[1,.32,.13,.035][j]:[1,.63,-.4,.23][j])
    }
   }
   let direct=0,noise=randomUnit()*2-1,bridge=0,plate=0,str=0
   lp+=.24*(noise-lp);air+=.054*(noise-air)
   let wires=0
   for(let s=0;s<6;s++)if(cursor<sounding[s]){
    let line=recirc[s],pos=cursor%250,prev=line[(cursor+250-period[s])%250]
    let hit=impulse[s]*(noise-lp),r=hit+.62*prev
    let collision=Math.max(0,Math.abs(r)-.085)
    line[pos]=r-Math.sign(r)*.48*collision
    wires+=line[pos]+collision*.36
    impulse[s]*=.992
   }
   let rasp=0
   for(let j=rubbing.length-1;j>=0;j--){
    let r=rubbing[j],u=(cursor-r.at)/r.span
    if(u>=1){rubbing.splice(j,1);continue}
    let ratio=speedAtFn(u,r.style),speed=ratio*Math.min(1,u*14,(1-u)*14),hz=r.hz*ratio*(1+.32*lp+.13*noise)
    r.phase+=Math.min(6700,hz)*(2*Math.PI/sr)
    let ridges=hz>0&&hz<6900?Math.sin(r.phase)+(hz<3400?.32*Math.sin(2*r.phase):0):0
    r.fine+=.61*(noise-r.fine);r.slow+=.20*(r.fine-r.slow)
    const texture=woodModal&&r.s>=2?
     (.31*ridges+.56*(r.fine-r.slow))*(.65+.35*Math.cos(19*u+r.s))*(1-u*.42):
     (.11*ridges+.73*(r.fine-r.slow))
    let sample=r.gain*speed*texture
    if(r.smoothing<1){
     r.skin+=r.smoothing*(sample-r.skin)
     r.pad+=r.smoothing*(r.skin-r.pad)
     sample=r.pad
    }
    let scratch=sample-.16*r.prev;r.prev=sample
    rasp+=scratch;v[r.s*H+2]+=.017*scratch
   }
   brushLow+=.78*(noise-brushLow)
   let grain=rasp+brush*(brushLow-lp)+nail*(noise-lp)+buzz*lp+fretNoise*(noise-air)+knock*air+wires*.63
   brush*=.991;nail*=.983;buzz*=.995;knock*=.993;fretNoise*=.972
   v[B+2]+=grain*.049
   let press=palm>0?Math.min(1,palm/160):0;if(palm>0)palm--
   for(let i=0;i<N;i++){
    let s=useBoard?Math.floor(i/H):i>>2,drag=i>=B?1-press*(i===B?.00033:.0016):(cursor>stop[s]||(woodModal&&dampedStr[s]))?.996:target[s]?.997:1
    if(i<B&&rebound[s]&&cursor>=rebound[s]&&cursor<=stop[s]){
     target[s]=0
     if(woodModal&&!guarded?.[s])dampedStr[s]=0
     drag=1-(3.25+.19*(i%H))/sr
    }
    if(useBoard&&i<B){
     if(guarded?.[s])drag*=.978
     if(press)drag*=1-press*(.000065+.000014*(i%H))
    }
    let d=decay[i]*drag,x=q[i],y=v[i]
    q[i]=(cs[i]*x+sn[i]*y)*d;v[i]=(cs[i]*y-sn[i]*x)*d
    if(i<B){
     bridge+=weights[i]*v[i]
     if(rebound[s]&&cursor>=rebound[s]){
      const age=cursor-rebound[s],h=i%H+1
      direct+=v[i]*Math.max(0,Math.min(1,age/38,(stop[s]-cursor)/96))*(h===1?.49:h<4?.10:.4)
     }else str+=v[i]*(i%H===0?1:.46)
    }
    else plate+=weights[i]*v[i]
   }
   let dv=-.000032*bridge+.008*plate,dp=-.008*bridge-.000032*plate
   if(woodModal){
    dv=couplingScale===1?(wPortC*bridge+wPortS*plate):(wPortC*bridge+wPortS*couplingScale*plate)
    dp=-wPortS*bridge+wPortC*plate
    if(!resonate)dv=dp=str=plate=0
   }
   for(let i=0;i<B;i++){
    if(woodModal&&dampedStr[Math.floor(i/H)])continue
    v[i]+=weights[i]*dv
   }
   for(let i=B;i<N;i++)v[i]+=weights[i]*dp
   let zing=0
   for(let s=3;s<6;s++){
    let part=upper[s]
    if(!part.length)continue
    if(guarded?.[s]){part.length=0;continue}
    if(cursor>=part[0].end){part.length=0;continue}
    let mix=0
    for(let j=0;j<part.length;j++){
     let a=part[j],x=a.x
     a.x=x*a.c+a.y*a.sn;a.y=a.y*a.c-x*a.sn
     mix+=a.x
    }
    zing+=mix*Math.min(1,(cursor-part[0].begin)/125,(part[0].end-cursor)/94)
   }
   out[k]=Math.tanh(direct+(woodModal?.24:.20)*plate+(woodModal?.118:.092)*str+grain*.64+zing)
  }
 }
 return {
  step,
  getCursor:()=>cursor,
  probeEnergies:()=>Array.from({length:6},(_,s)=>{let en=0;for(let j=H*s;j<H*s+H;j++)en+=v[j]**2+q[j]**2;return en})
 }
}
