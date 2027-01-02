// W3C MusicXML 4.0 Multi-Track TAB Exporter for Genmu.
// Enables lossless-intent interoperability with Guitar Pro 7/8, MuseScore 4,
// Dorico, Sibelius, TuxGuitar, Soundslice, and Flat.io.
// Supports multiple steel-string guitar tracks (exact tuning, capo, frets,
// strings, multi-voice polyphonic durations, H/P, shift & legato slides, ties,
// natural/artificial/tap harmonics, bends, dead notes, palm mute, let ring,
// vibrato, strums, unfolded-repeat protection, mid-bar non-onset tempo changes,
// fingerstyle annotations) and acoustic guitar body-percussion tracks.

import {
 isStringTapH, syncActiveTrack, effectiveCapoAt, isUniformCapo, caposEqual,
 formatCapoLabel, buildTuningTimeline, effectiveTuningAt, columnRightTapStrings,
 isWholeColumnRightTap, formatRhFinger,
} from './model.js';
import { escapeLiteralGpUserText, formatGpBeatText } from './gp-markers.js';

 const STEPS=['C','C','D','D','E','F','F','G','G','A','A','B']
 const ALTERS=[0,1,0,1,0,0,1,0,1,0,1,0]
 const TYPE_NAMES={1:'whole',2:'half',4:'quarter',8:'eighth',16:'16th',32:'32nd',64:'64th',128:'128th',256:'256th'}

 // Exact single-note durations at divisions=960 (quarter = 960, whole = 3840)
 const EXACT_SPECS=[
  {dur:3840,type:'whole',dots:0,triplet:false},
  {dur:3360,type:'half',dots:2,triplet:false},
  {dur:2880,type:'half',dots:1,triplet:false},
  {dur:1920,type:'half',dots:0,triplet:false},
  {dur:1680,type:'quarter',dots:2,triplet:false},
  {dur:1440,type:'quarter',dots:1,triplet:false},
  {dur:1280,type:'half',dots:0,triplet:true},
  {dur:960,type:'quarter',dots:0,triplet:false},
  {dur:840,type:'eighth',dots:2,triplet:false},
  {dur:768,type:'quarter',dots:0,triplet:false,tuplet:5,normal:4},
  {dur:720,type:'eighth',dots:1,triplet:false},
  {dur:640,type:'quarter',dots:0,triplet:true,tuplet:3,normal:2},
  {dur:480,type:'eighth',dots:0,triplet:false},
  {dur:420,type:'16th',dots:2,triplet:false},
  {dur:384,type:'eighth',dots:0,triplet:false,tuplet:5,normal:4},
  {dur:360,type:'16th',dots:1,triplet:false},
  {dur:320,type:'eighth',dots:0,triplet:true,tuplet:3,normal:2},
  {dur:240,type:'16th',dots:0,triplet:false},
  {dur:210,type:'32nd',dots:2,triplet:false},
  {dur:192,type:'16th',dots:0,triplet:false,tuplet:5,normal:4},
  {dur:180,type:'32nd',dots:1,triplet:false},
  {dur:160,type:'16th',dots:0,triplet:true,tuplet:3,normal:2},
  {dur:120,type:'32nd',dots:0,triplet:false},
  {dur:96,type:'32nd',dots:0,triplet:false,tuplet:5,normal:4},
  {dur:90,type:'64th',dots:1,triplet:false},
  {dur:80,type:'32nd',dots:0,triplet:true},
  {dur:60,type:'64th',dots:0,triplet:false},
  {dur:40,type:'64th',dots:0,triplet:true},
  {dur:30,type:'128th',dots:0,triplet:false},
  {dur:15,type:'256th',dots:0,triplet:false}
 ]
 const EXACT_MAP=new Map(EXACT_SPECS.map(s=>[s.dur,s]))
 const SEXT_SPECS=new Map([
  [320,{dur:320,type:'eighth',dots:0,triplet:false,tuplet:6,normal:4}],
  [160,{dur:160,type:'16th',dots:0,triplet:false,tuplet:6,normal:4}],
  [80,{dur:80,type:'32nd',dots:0,triplet:false,tuplet:6,normal:4}]
 ])
 // Clean binary & single-dotted units used for greedy tie/rest decomposition
 const GREEDY_SPECS=EXACT_SPECS.filter(s=>!s.triplet&&!s.tuplet&&s.dots<=1)
 function timeModXml(spec){
  const act=spec.tuplet||(spec.triplet?3:0)
  if(!act)return ''
  const norm=spec.normal||(act===3?2:4)
  return '<time-modification><actual-notes>'+act+'</actual-notes><normal-notes>'+norm+'</normal-notes></time-modification>'
 }

 function escXml(s){
  return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
 }

 function fmtNum(n){
  const v=Number(n)
  if(!Number.isFinite(v))return '0'
  return Math.abs(v-Math.round(v))<0.005?String(Math.round(v)):String(Number(v.toFixed(2)))
 }

 function midiToPitch(m){
  const n=Math.max(0,Math.min(127,Math.round(m)))
  const pc=n%12
  return {step:STEPS[pc],alter:ALTERS[pc],octave:Math.floor(n/12)-1}
 }

 function beatDurationSpec(len,explicitTuplet=0){
  const dur=Math.max(1,Math.round(len||480))
  if(explicitTuplet===6&&SEXT_SPECS.has(dur))return SEXT_SPECS.get(dur)
  if(EXACT_MAP.has(dur))return EXACT_MAP.get(dur)
  const triplet=[40,80,160,320,640,1280].includes(dur)
  const base=triplet?Math.round(dur*1.5):dur
  const dens=[1,2,4,8,16,32,64,128,256]
  let best={den:4,dots:0,err:Infinity}
  for(const den of dens){
   for(let dots=0;dots<3;dots++){
    const target=3840/den*(2-Math.pow(2,-dots))
    const err=Math.abs(target-base)
    if(err<best.err)best={den,dots,err}
   }
  }
  return {dur,type:TYPE_NAMES[best.den]||'eighth',dots:best.dots,triplet}
 }

 function splitDuration(rawTicks,explicitTuplet=0){
  let rem=Math.max(1,Math.round(rawTicks||0))
  if(explicitTuplet===6&&SEXT_SPECS.has(rem))return [SEXT_SPECS.get(rem)]
  if(EXACT_MAP.has(rem))return [EXACT_MAP.get(rem)]
  const out=[]
  while(rem>=15){
   if(EXACT_MAP.has(rem)){
    out.push(EXACT_MAP.get(rem))
    rem=0
    break
   }
   let picked=null
   for(const sp of GREEDY_SPECS){
    if(sp.dur<=rem){picked=sp;break}
   }
   if(!picked)break
   out.push(picked)
   rem-=picked.dur
  }
  if(rem>0){
   out.push(beatDurationSpec(rem))
  }
  return out.length?out:[beatDurationSpec(rawTicks,explicitTuplet)]
 }

 function dynamicMark(v){
  if(v<32)return 'ppp'
  if(v<46)return 'pp'
  if(v<60)return 'p'
  if(v<74)return 'mp'
  if(v<88)return 'mf'
  if(v<104)return 'f'
  if(v<118)return 'ff'
  return 'fff'
 }

 function collectTrackList(p){
  if(Array.isArray(p.tracks)&&p.tracks.length)return p.tracks
  return [{
   id:'t1',name:p.title||'Steel Guitar',kind:'guitar',
   tuning:p.tuning||[64,59,55,50,45,40],capo:p.capo||0,
   ...(Array.isArray(p.capos)?{capos:[...p.capos]}:{}),
   volume:85,pan:0,bars:p.bars||[]
  }]
 }

 // Detect bar indices whose repeat/ending markers were already unfolded into
 // linear bars (e.g. by alphaTab MidiFileGenerator on GP/MusicXML import).
 // Suppressing <repeat>/<ending> on those bars prevents 2->4->8->16 exponential
 // growth on repeated export->re-import cycles while preserving repeats on
 // freshly authored or non-unfolded sections.
 function findUnfoldedRepeatBars(masterBars){
  const suppressed=new Set()
  const sourceCounts=new Map()
  for(const mb of masterBars){
   if(Number.isInteger(mb?.source)&&mb.source>0){
    sourceCounts.set(mb.source,(sourceCounts.get(mb.source)||0)+1)
   }
  }
  for(let i=0;i<masterBars.length;i++){
   const src=masterBars[i]?.source
   if(Number.isInteger(src)&&sourceCounts.get(src)>1)suppressed.add(i)
  }
  for(let i=0;i<masterBars.length-1;i++){
   const cur=masterBars[i]?.source,nxt=masterBars[i+1]?.source
   if(Number.isInteger(cur)&&Number.isInteger(nxt)&&nxt<=cur){
    suppressed.add(i)
    suppressed.add(i+1)
    for(let j=i;j>=0;j--){
     suppressed.add(j)
     if(masterBars[j]?.source===nxt)break
    }
   }
  }
  let inUnfoldedGroup=false
  for(let i=0;i<masterBars.length;i++){
   const mb=masterBars[i]
   if(suppressed.has(i)){
    inUnfoldedGroup=true
   }else if(inUnfoldedGroup&&mb?.ending&&Number.isInteger(mb?.source)){
    suppressed.add(i)
   }else{
    inUnfoldedGroup=false
   }
  }
  return suppressed
 }

 function barBeatTimeline(b){
  const ticks=new Set([0])
  for(const k of Object.keys(b.cols||{}))ticks.add(Number(k))
  for(const r of b.rhythm||[])if(r.x>=0&&r.x<b.len)ticks.add(r.x)
  for(const h of b.hits||[])if(h[0]>=0&&h[0]<b.len)ticks.add(h[0])
  for(const se of b.sfx||[])if(se[0]>=0&&se[0]<b.len)ticks.add(se[0])
  const sorted=[...ticks].filter(t=>Number.isFinite(t)&&t>=0&&t<b.len).sort((a,c)=>a-c)
  const out=[]
  for(let j=0;j<sorted.length;j++){
   const x=sorted[j]
   const next=j+1<sorted.length?sorted[j+1]:b.len
   const r=b.rhythm?.find(k=>k.x===x)
   const len=Math.max(15,Math.min(next-x,r?.len||next-x))
   const hits=(b.hits||[]).filter(h=>h[0]===x)
   const sfx=(b.sfx||[]).filter(se=>se[0]===x)
   out.push({x,len,gap:Math.max(0,(next-x)-len),r,c:b.cols?.[x]||null,hit:hits[0]||null,hits,sfx})
  }
  return out
 }

 function percDisplay(type){
  if(type==='pm')return {step:'F',octave:4,midi:36,label:'PM'}
  if(type==='slap')return {step:'C',octave:5,midi:38,label:'拍弦'}
  if(type==='tap')return {step:'G',octave:5,midi:42,label:'敲板'}
  return {step:'A',octave:4,midi:45,label:'拍箱'}
 }

 function harmonicTouchOffset(fx,baseMidi,fret){
  if(Number.isFinite(fx.touch)&&fx.touch>fret)return fx.touch-fret
  if(Number.isFinite(fx.pitch)&&Number.isFinite(baseMidi)){
   const semi=Math.round(fx.pitch-baseMidi)
   if(semi===12)return 12
   if(semi===19)return 7
   if(semi===24)return 5
   if(semi===28)return 4
   if(semi===31)return 3
   if(semi===36)return 2
  }
  return 12
 }

 function buildBendXml(bend){
  if(!Array.isArray(bend)||bend.length<2)return ''
  const pts=bend.filter(pt=>Array.isArray(pt)&&pt.length>=2&&Number.isFinite(Number(pt[1]))).map(pt=>[Number(pt[0]),Number(pt[1])])
  if(pts.length<2)return ''
  const v0=pts[0][1]
  let vPeak=v0
  for(const [,v] of pts)if(v>vPeak)vPeak=v
  const vEnd=pts[pts.length-1][1]
  const out=[]
  if(v0>1){
   out.push('<bend><bend-alter>'+fmtNum(v0/100)+'</bend-alter><pre-bend/></bend>')
   if(vPeak-v0>1)out.push('<bend><bend-alter>'+fmtNum((vPeak-v0)/100)+'</bend-alter></bend>')
   if(vPeak-vEnd>1)out.push('<bend><bend-alter>'+fmtNum((vEnd-vPeak)/100)+'</bend-alter><release/></bend>')
  }else{
   if(vPeak>1)out.push('<bend><bend-alter>'+fmtNum(vPeak/100)+'</bend-alter></bend>')
   if(vPeak-vEnd>1)out.push('<bend><bend-alter>'+fmtNum((vEnd-vPeak)/100)+'</bend-alter><release/></bend>')
  }
  return out.join('')
 }

 function barTempoEvents(mb,barIdx,baseBpm,tempoScale){
  const byTick=new Map()
  for(const entry of mb?.tempo||[]){
   if(!Array.isArray(entry)||entry.length<2)continue
   const tx=Math.round(Number(entry[0])),tv=Number(entry[1])
   if(!Number.isFinite(tx)||tx<0||tx>=(mb.len||3840)||!Number.isFinite(tv)||tv<=0)continue
   byTick.set(tx,tv*tempoScale)
  }
  if(barIdx===0&&!byTick.has(0)){
   byTick.set(0,baseBpm)
  }
  return [...byTick.entries()].sort((a,b)=>a[0]-b[0])
 }

 function emitTempoDirection(lines,bpm,offsetTicks){
  const bpmStr=fmtNum(bpm)
  const offXml=offsetTicks>0?'<offset sound="yes">'+Math.round(offsetTicks)+'</offset>':''
  lines.push('      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>'+bpmStr+'</per-minute></metronome></direction-type>'+offXml+'<sound tempo="'+bpmStr+'"/></direction>')
 }

 // Pre-plan an entire guitar track across all bars:
 // 1. Resolve per-string durations (respecting independent fx[s].len, Let Ring, and explicit r.tie).
 // 2. Resolve intra-bar & cross-bar H/P, Shift Slide, and Legato Slide pairs on each string.
 // 3. Slice notes across barlines when fx[s].len extends into subsequent measures.
 // 4. Pack each bar into minimal non-overlapping MusicXML voices while keeping all linked
 //    note pairs (ties, H/P, slides) in the same voice and placing longer sustained notes
 //    in lower-numbered voices so Voice 1 does not emit premature stops over ringing strings.
 function planGuitarTrack(bars,masterBars){
  const barCount=masterBars.length
  const barAbsStart=new Array(barCount)
  let totalTicks=0
  for(let i=0;i<barCount;i++){
   barAbsStart[i]=totalTicks
   totalTicks+=Math.round((bars[i]||masterBars[i])?.len||3840)
  }

  const stringNotes=[[],[],[],[],[],[]]
  const allNotes=[]
  let nextNoteId=1
  let lastSoundedNotes=[]

  // Pass 1 & 2: Collect all note onsets and apply explicit r.tie extensions
  for(let i=0;i<barCount;i++){
   const b=bars[i]||masterBars[i]
   const bLen=Math.round(b.len||3840)
   const ticks=new Set()
   for(const k of Object.keys(b.cols||{}))ticks.add(Number(k))
   for(const r of b.rhythm||[])if(r.x>=0&&r.x<bLen)ticks.add(r.x)
   for(const h of b.hits||[])if(h[0]>=0&&h[0]<bLen)ticks.add(h[0])
   const sorted=[...ticks].filter(t=>Number.isFinite(t)&&t>=0&&t<bLen).sort((a,c)=>a-c)

   for(let j=0;j<sorted.length;j++){
    const x=sorted[j]
    const next=j+1<sorted.length?sorted[j+1]:bLen
    const r=b.rhythm?.find(k=>k.x===x)
    const writtenLen=Math.max(15,Math.min(bLen-x,r?.len||(next-x)))
    const c=b.cols?.[x]||null
    const activeStrings=c&&Array.isArray(c.f)?c.f.map((f,s)=>f!=null?s:-1).filter(s=>s>=0):[]
    const absStart=barAbsStart[i]+x

    if(activeStrings.length){
     const explicitLens=new Set()
     for(const s of activeStrings){
      const fx=c.fx?.[s]
      if(fx&&fx.len>0&&!fx.writtenRing)explicitLens.add(Math.round(fx.len))
     }
     const commonFxLen=explicitLens.size===1?[...explicitLens][0]:null
     const created=[]
     for(const s of activeStrings){
      const fx=c.fx?.[s]||{}
      const isLetRing=Boolean(fx.writtenRing||fx.len===0)
      let rawLen
      if(isLetRing){
       rawLen=r?.len||commonFxLen||writtenLen
      }else if(fx.len>0){
       rawLen=Math.round(fx.len)
      }else{
       rawLen=r?.len||commonFxLen||writtenLen
      }
      const note={
       id:nextNoteId++,
       barIdx:i,
       x,
       absStart,
       s,
       f:c.f[s],
       fx,
       col:c,
       isLetRing,
       rawLen:Math.max(15,Math.round(rawLen)),
       absEnd:absStart+Math.max(15,Math.round(rawLen)),
       hpOut:null,
       hpIn:null,
       slideOut:null,
       slideIn:null,
       linkNext:null,
       linkPrev:null,
       assignedVoice:-1
      }
      stringNotes[s].push(note)
      allNotes.push(note)
      created.push(note)
     }
     lastSoundedNotes=created
    }else if(r?.tie&&lastSoundedNotes.length){
     const tieEnd=absStart+Math.max(15,Math.round(r.len||writtenLen))
     const alreadyCovered=lastSoundedNotes.some(prev=>!prev.isLetRing&&prev.absStart+prev.rawLen>=tieEnd-1)
     if(!alreadyCovered){
      for(const prev of lastSoundedNotes){
       if(!prev.isLetRing&&Math.abs((prev.absStart+prev.rawLen)-absStart)<=2){
        prev.rawLen=Math.max(prev.rawLen,tieEnd-prev.absStart)
       }
      }
     }
    }
   }
  }

  // Pass 3: Clip same-string overlaps and pair H/P & Slide origins with destinations
  for(let s=0;s<6;s++){
   const list=stringNotes[s]
   for(let k=0;k<list.length;k++){
    const cur=list[k],nxt=k+1<list.length?list[k+1]:null
    const maxEnd=nxt?nxt.absStart:totalTicks
    const curBarEnd=barAbsStart[cur.barIdx]+Math.round((bars[cur.barIdx]||masterBars[cur.barIdx])?.len||3840)
    const hardCap=cur.isLetRing?Math.min(curBarEnd,maxEnd):maxEnd
    cur.absEnd=Math.max(cur.absStart+1,Math.min(cur.absStart+cur.rawLen,hardCap))

    if(nxt&&nxt.barIdx<=cur.barIdx+3){
     if(nxt.fx.link==='hammer'||nxt.fx.link==='pull'){
      cur.hpOut=nxt.fx.link
      nxt.hpIn=nxt.fx.link
      cur.linkNext=nxt
      nxt.linkPrev=cur
     }
     if(cur.fx.slide&&!cur.fx.exit){
      const kind=cur.fx.slideLegato?'legato':'shift'
      cur.slideOut=kind
      nxt.slideIn=kind
      cur.linkNext=nxt
      nxt.linkPrev=cur
     }
    }
   }
  }

  // Pass 4: Slice every note across barlines into per-bar slices
  const barSlices=Array.from({length:barCount},()=>[])
  for(const n of allNotes){
   let bi=n.barIdx
   let segStart=n.absStart
   while(segStart<n.absEnd&&bi<barCount){
    const bLen=Math.round((bars[bi]||masterBars[bi])?.len||3840)
    const bStart=barAbsStart[bi],bEnd=bStart+bLen
    const localStart=segStart-bStart
    const localEnd=Math.min(n.absEnd,bEnd)-bStart
    if(localEnd<=localStart)break
    const isFirstBarSeg=(bi===n.barIdx)
    const isLastBarSeg=(bStart+localEnd>=n.absEnd)
    barSlices[bi].push({
     note:n,
     barIdx:bi,
     x:localStart,
     dur:localEnd-localStart,
     end:localEnd,
     s:n.s,
     isTieFromPrevBar:!isFirstBarSeg,
     isTieToNextBar:!isLastBarSeg,
     isOnset:isFirstBarSeg,
     isFinalSeg:isLastBarSeg
    })
    segStart=bEnd
    bi++
   }
  }

  // Pass 5: Assign each bar's slices into non-overlapping voices preserving link continuity
  const barVoices=new Array(barCount)
  for(let i=0;i<barCount;i++){
   const slices=barSlices[i]
   if(!slices.length){
    barVoices[i]=[[]]
    continue
   }
   const byTick=new Map()
   for(const sl of slices){
    if(!byTick.has(sl.x))byTick.set(sl.x,[])
    byTick.get(sl.x).push(sl)
   }
   const sortedTicks=[...byTick.keys()].sort((a,c)=>a-c)
   const voiceEvents=[]
   const voiceEnd=[]
   const voiceReservations=[]

   const ensureVoice=idx=>{
    while(voiceEvents.length<=idx){
     voiceEvents.push([])
     voiceEnd.push(0)
     voiceReservations.push([])
    }
   }

   for(const x of sortedTicks){
    const tickSlices=byTick.get(x)
    // Group by (dur, tremolo, tapH, lht) so beat-wide MusicXML/alphaTab articulations
    // (<tremolo>, <tap/>) never bleed onto unmarked simultaneous companion strings.
    const byBucket=new Map()
    for(const sl of tickSlices){
     let reqV=-1
     if(sl.isTieFromPrevBar&&sl.note.assignedVoice>=0){
      reqV=sl.note.assignedVoice
     }else if(sl.isOnset&&sl.note.linkPrev&&sl.note.linkPrev.assignedVoice>=0){
      reqV=sl.note.linkPrev.assignedVoice
     }
     sl._reqVoice=reqV
     const isSlTapH=typeof isStringTapH==='function'?isStringTapH(sl.note.col,sl.note.s):!!sl.note.fx?.tapH
     const isSlLht=sl.note.fx?.link==='tap'
     const bKey=`${sl.dur}|${sl.note.fx?.tremolo||0}|${isSlTapH?1:0}|${isSlLht?1:0}`
     if(!byBucket.has(bKey))byBucket.set(bKey,{dur:sl.dur,slices:[]})
     byBucket.get(bKey).slices.push(sl)
    }

    const groups=[]
    for(const {dur,slices:dSlices} of byBucket.values()){
     dSlices.sort((a,c)=>a.s-c.s)
     const distinctReq=[...new Set(dSlices.map(sl=>sl._reqVoice).filter(v=>v>=0))].sort((a,c)=>a-c)
     if(distinctReq.length<=1){
      groups.push({
       x,dur,end:x+dur,
       reqVoice:distinctReq.length?distinctReq[0]:-1,
       minString:dSlices[0].s,
       slices:dSlices
      })
     }else{
      const buckets=new Map(distinctReq.map(v=>[v,[]]))
      for(const sl of dSlices){
       const targetV=sl._reqVoice>=0?sl._reqVoice:distinctReq[0]
       buckets.get(targetV).push(sl)
      }
      for(const v of distinctReq){
       const bSlices=buckets.get(v)
       if(!bSlices.length)continue
       bSlices.sort((a,c)=>a.s-c.s)
       groups.push({
        x,dur,end:x+dur,
        reqVoice:v,
        minString:bSlices[0].s,
        slices:bSlices
       })
      }
     }
    }

    // Linked groups claim their required voice first; then longer sustained durations
    // claim lower-numbered voices first (prevents Voice 1 from inserting premature rests
    // while longer strings are still ringing).
    groups.sort((a,c)=>{
     const ar=a.reqVoice>=0?0:1,cr=c.reqVoice>=0?0:1
     if(ar!==cr)return ar-cr
     if(ar===0&&a.reqVoice!==c.reqVoice)return a.reqVoice-c.reqVoice
     if(a.dur!==c.dur)return c.dur-a.dur
     return a.minString-c.minString
    })

    for(const g of groups){
     let chosen=-1
     if(g.reqVoice>=0){
      ensureVoice(g.reqVoice)
      if(voiceEnd[g.reqVoice]<=g.x)chosen=g.reqVoice
     }
     if(chosen<0){
      for(let v=0;v<voiceEvents.length;v++){
       if(voiceEnd[v]>g.x)continue
       const blocked=voiceReservations[v].some(res=>res.destTick>g.x&&g.end>res.destTick)
       if(!blocked){chosen=v;break}
      }
     }
     if(chosen<0){
      chosen=voiceEvents.length
      ensureVoice(chosen)
     }
     voiceEvents[chosen].push(g)
     voiceEnd[chosen]=g.end
     voiceReservations[chosen]=voiceReservations[chosen].filter(res=>res.destTick>g.x)
     for(const sl of g.slices){
      if(sl.isOnset)sl.note.assignedVoice=chosen
      if(sl.isFinalSeg&&sl.note.linkNext&&sl.note.linkNext.barIdx===i){
       voiceReservations[chosen].push({destTick:sl.note.linkNext.x})
      }
     }
    }
   }
   barVoices[i]=voiceEvents.length?voiceEvents:[[]]
  }

  return {barVoices}
 }

 function exportMusicXML(project){
  if(typeof syncActiveTrack==='function'&&project.tracks)syncActiveTrack(project)
  const tracks=collectTrackList(project)
  const masterBars=tracks[0]?.bars||project.bars||[]
  const suppressedRepeats=findUnfoldedRepeatBars(masterBars)
  const baseBpm=Number(project.bpm||project.base||86)
  const tempoScale=(project.base>0&&project.bpm>0)?(project.bpm/project.base):1

  const lines=[]
  lines.push('<?xml version="1.0" encoding="UTF-8"?>')
  lines.push('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">')
  lines.push('<score-partwise version="4.0">')
  lines.push('  <work><work-title>'+escXml(project.title||'未命名曲谱')+'</work-title></work>')
  lines.push('  <identification>')
  lines.push('    <encoding><software>弦木 Genmu 2.28</software><encoding-date>'+new Date().toISOString().slice(0,10)+'</encoding-date></encoding>')
  lines.push('  </identification>')
  lines.push('  <part-list>')
  tracks.forEach((tr,ti)=>{
   const pid='P'+(ti+1)
   const isPerc=tr.kind==='percussion'
   const ch=isPerc?10:(ti<9?ti+1:ti+2)
   const vol=Math.round(Math.max(0,Math.min(100,tr.volume??85)))
   const pan=Math.round(Math.max(-90,Math.min(90,(tr.pan??0)*.9)))
   lines.push('    <score-part id="'+pid+'">')
   lines.push('      <part-name>'+escXml(tr.name||(isPerc?'吉他琴箱打击':'钢弦吉他 '+(ti+1)))+'</part-name>')
   lines.push('      <score-instrument id="'+pid+'-I1"><instrument-name>'+escXml(isPerc?'Acoustic Guitar Percussion':'Acoustic Guitar (steel)')+'</instrument-name></score-instrument>')
   lines.push('      <midi-instrument id="'+pid+'-I1"><midi-channel>'+ch+'</midi-channel><midi-program>'+(isPerc?1:26)+'</midi-program><volume>'+vol+'</volume><pan>'+pan+'</pan></midi-instrument>')
   lines.push('    </score-part>')
  })
  lines.push('  </part-list>')

  const getBarCapos=(src,idx,tick=null)=>typeof effectiveCapoAt==='function'?effectiveCapoAt(src,idx,tick):Array(6).fill(src.capo||0)
  const isUniform=arr=>typeof isUniformCapo==='function'?isUniformCapo(arr):arr.every(v=>v===arr[0])
  const sameCapos=(a,b)=>typeof caposEqual==='function'?caposEqual(a,b):a.every((v,k)=>v===b[k])
  const labelCapo=(arr,opts)=>typeof formatCapoLabel==='function'
   ?formatCapoLabel(arr,opts)
   :(isUniform(arr)?(arr[0]>0?'Capo '+arr[0]:(opts?.isMidChange?'Capo Off':'')):'Spider Capo')

  tracks.forEach((tr,ti)=>{
   const pid='P'+(ti+1)
   const isPerc=tr.kind==='percussion'
   const tuning=Array.isArray(tr.tuning)&&tr.tuning.length===6?tr.tuning:[64,59,55,50,45,40]
   const bars=tr.bars||masterBars
   const trackTl=!isPerc&&typeof buildTuningTimeline==='function'?buildTuningTimeline(tr):null
   const guitarPlan=isPerc?null:planGuitarTrack(bars,masterBars)

   lines.push('  <part id="'+pid+'">')
   let prevN=-1,prevD=-1,prevDyn='',prevCapos=null

   for(let i=0;i<masterBars.length;i++){
    const b=bars[i]||masterBars[i],mb=masterBars[i]||b
    const bLen=Math.round(b.len||3840)
    const barCapos=isPerc?[0,0,0,0,0,0]:getBarCapos(tr,i)
    const uniformBarCapo=isUniform(barCapos)
    const suppressRep=suppressedRepeats.has(i)
    const emitRepStart=!suppressRep&&!!mb.repeatStart
    const emitRepEnd=!suppressRep&&!!(mb.repeatEnd&&mb.repeatEnd>0)
    const emitEnding=!suppressRep&&!!mb.ending
    const prevSameEnding=emitEnding&&i>0&&!suppressedRepeats.has(i-1)&&masterBars[i-1]?.ending===mb.ending&&!(masterBars[i-1]?.repeatEnd>0)
    const nextSameEnding=emitEnding&&i+1<masterBars.length&&!suppressedRepeats.has(i+1)&&masterBars[i+1]?.ending===mb.ending&&!emitRepEnd
    const emitEndingStart=emitEnding&&!prevSameEnding
    const emitEndingStop=emitEnding&&!nextSameEnding

    lines.push('    <measure number="'+(i+1)+'">')
    if(emitRepStart||emitEndingStart){
     let bl='      <barline location="left">'
     if(emitRepStart)bl+='<bar-style>heavy-light</bar-style>'
     if(emitEndingStart)bl+='<ending number="'+escXml(mb.ending)+'" type="start"/>'
     if(emitRepStart)bl+='<repeat direction="forward"/>'
     bl+='</barline>'
     lines.push(bl)
    }
    if(i===0||mb.n!==prevN||mb.d!==prevD){
     lines.push('      <attributes>')
     if(i===0)lines.push('        <divisions>960</divisions>')
     if(i===0)lines.push('        <key><fifths>0</fifths></key>')
     lines.push('        <time><beats>'+mb.n+'</beats><beat-type>'+mb.d+'</beat-type></time>')
     if(i===0){
      if(isPerc){
       lines.push('        <clef><sign>percussion</sign><line>2</line></clef>')
      }else{
       lines.push('        <clef><sign>TAB</sign><line>5</line></clef>')
       lines.push('        <staff-details><staff-lines>6</staff-lines>')
       // MusicXML line 1 = lowest string (String 6, index 5) up to line 6 = String 1 (index 0)
       for(let line=1;line<=6;line++){
        const s=6-line
        const midi=uniformBarCapo?tuning[s]:(tuning[s]+barCapos[s])
        const pt=midiToPitch(midi)
        lines.push('          <staff-tuning line="'+line+'"><tuning-step>'+pt.step+'</tuning-step>'+(pt.alter?'<tuning-alter>'+pt.alter+'</tuning-alter>':'')+'<tuning-octave>'+pt.octave+'</tuning-octave></staff-tuning>')
       }
       if(uniformBarCapo&&barCapos[0]>0)lines.push('          <capo>'+barCapos[0]+'</capo>')
       lines.push('        </staff-details>')
      }
     }
     lines.push('      </attributes>')
     prevN=mb.n;prevD=mb.d
    }

    if(mb.section){
     lines.push('      <direction placement="above"><direction-type><rehearsal>'+escXml(mb.section)+'</rehearsal></direction-type></direction>')
    }
    if(!isPerc){
     if(i===0&&!uniformBarCapo){
      const initLbl=labelCapo(barCapos,{en:true})
      if(initLbl)lines.push('      <direction placement="above"><direction-type><words>'+escXml(initLbl)+'</words></direction-type></direction>')
     }else if(i>0&&b.capo!=null&&prevCapos&&!sameCapos(barCapos,prevCapos)){
      const chgLbl=labelCapo(barCapos,{en:true,isMidChange:true})
      if(chgLbl)lines.push('      <direction placement="above"><direction-type><words>'+escXml(chgLbl)+'</words></direction-type></direction>')
     }
    }
    prevCapos=barCapos
    if(b.name&&!isPerc){
     const safeBarName=typeof escapeLiteralGpUserText==='function'?escapeLiteralGpUserText(b.name):b.name
     lines.push('      <direction placement="above"><direction-type><words font-weight="bold">'+escXml(safeBarName)+'</words></direction-type></direction>')
    }

    // Master tempo events for this bar (only emitted on part 1 / ti === 0)
    const pendingTempos=ti===0?barTempoEvents(mb,i,baseBpm,tempoScale):[]
    let tempoIdx=0
    const flushTemposInRange=(segStart,segEnd)=>{
     while(tempoIdx<pendingTempos.length&&pendingTempos[tempoIdx][0]<segEnd){
      const [tx,tv]=pendingTempos[tempoIdx++]
      emitTempoDirection(lines,tv,Math.max(0,tx-segStart))
     }
    }

    if(isPerc){
     const timeline=barBeatTimeline(b)
     if(!timeline.length){
      flushTemposInRange(0,bLen)
      lines.push('      <note><rest measure="yes"/><duration>'+bLen+'</duration><voice>1</voice></note>')
     }else{
      for(const item of timeline){
       const {x,len,gap,hits,sfx}=item
       const pRhy=Array.isArray(b.rhythm)?b.rhythm.find(rk=>rk&&rk.x===x):null
       const parts=splitDuration(len,pRhy?.tuplet||0)
       let curPos=x
       parts.forEach((spec,pi)=>{
        flushTemposInRange(curPos,curPos+spec.dur)
        if(pi===0&&(sfx?.length||b.annotations?.[x])){
         const pWords=typeof formatGpBeatText==='function'
          ?formatGpBeatText({userText:b.annotations?.[x]||'',sfxList:sfx?.length?sfx:null})
          :String(b.annotations?.[x]||'')
         if(pWords){
          lines.push('      <direction placement="above"><direction-type><words>'+escXml(pWords)+'</words></direction-type></direction>')
         }
        }
        const timeMod=timeModXml(spec)
        const dotsXml='<dot/>'.repeat(spec.dots)
        if(!hits.length||pi>0){
         lines.push('      <note><rest/><duration>'+spec.dur+'</duration><voice>1</voice><type>'+spec.type+'</type>'+dotsXml+timeMod+'</note>')
        }else{
         hits.forEach((h,hi)=>{
          const pd=percDisplay(h[2]||'body')
          lines.push('      <note>'+(hi>0?'<chord/>':'')+'<unpitched><display-step>'+pd.step+'</display-step><display-octave>'+pd.octave+'</display-octave></unpitched><duration>'+spec.dur+'</duration><voice>1</voice><type>'+spec.type+'</type>'+dotsXml+timeMod+(h[2]==='slap'?'<notehead>x</notehead>':'')+'</note>')
         })
        }
        curPos+=spec.dur
       })
       if(gap>=1){
        for(const gs of splitDuration(gap)){
         flushTemposInRange(curPos,curPos+gs.dur)
         const tm=timeModXml(gs)
         lines.push('      <note><rest/><duration>'+gs.dur+'</duration><voice>1</voice><type>'+gs.type+'</type>'+'<dot/>'.repeat(gs.dots)+tm+'</note>')
         curPos+=gs.dur
        }
       }
      }
      flushTemposInRange(bLen,bLen+1)
     }
    }else{
     const voices=guitarPlan.barVoices[i]
     const emittedLabelsAtTick=new Set()
     const dynByTick=new Map()
     const anchorSet=new Set()
     if(Array.isArray(b.tuningChanges)){
      for(const tc of b.tuningChanges){
       const tx=Math.round(Number(tc?.[0]))
       if(Number.isFinite(tx)&&tx>0&&tx<bLen)anchorSet.add(tx)
      }
     }
     if(Array.isArray(b.capoChanges)){
      for(const cc of b.capoChanges){
       const tx=Math.round(Number(cc?.[0]))
       if(Number.isFinite(tx)&&tx>0&&tx<bLen)anchorSet.add(tx)
      }
     }
     if(Array.isArray(b.sfx)){
      for(const se of b.sfx){
       const tx=Math.round(Number(se?.[0]))
       if(Number.isFinite(tx)&&tx>0&&tx<bLen)anchorSet.add(tx)
      }
     }
     if(b.annotations){
      for(const k of Object.keys(b.annotations)){
       const tx=Math.round(Number(k))
       if(Number.isFinite(tx)&&tx>0&&tx<bLen&&!b.cols?.[tx])anchorSet.add(tx)
      }
     }
     if(Array.isArray(b.stops)){
      for(const sx of b.stops){
       const tx=Math.round(Number(sx))
       if(Number.isFinite(tx)&&tx>0&&tx<bLen)anchorSet.add(tx)
      }
     }
     if(Array.isArray(b.rhythm)){
      for(const rk of b.rhythm){
       if(rk?.rest&&rk.x>0&&rk.x<bLen)anchorSet.add(Math.round(rk.x))
      }
     }
     const writtenTupletAt=tx=>{
      const r=(b.rhythm||[]).find(rk=>rk&&rk.x===tx)
      return r?.tuplet||0
     }
     const labelAnchorTicks=[...anchorSet].sort((a,z)=>a-z)
     const splitSpanAtAnchors=(startTick,totalDur,anchors)=>{
      const endTick=startTick+totalDur
      const cuts=anchors.filter(tx=>tx>startTick&&tx<endTick)
      if(!cuts.length)return splitDuration(totalDur,writtenTupletAt(startTick))
      const out=[]
      let pos=startTick
      for(const cut of cuts){
       if(cut>pos){
        out.push(...splitDuration(cut-pos,writtenTupletAt(pos)))
        pos=cut
       }
      }
      if(endTick>pos)out.push(...splitDuration(endTick-pos,writtenTupletAt(pos)))
      return out
     }

     const isKeepRingRestAtBar=(barObj,tickX)=>!!(
      Array.isArray(barObj.stops)&&!barObj.stops.includes(tickX)&&
      Array.isArray(barObj.rhythm)&&barObj.rhythm.some(rk=>rk.rest&&rk.x<=tickX&&rk.x+rk.len>tickX)
     )
     const isWrittenRestAtBar=(barObj,tickX)=>!isKeepRingRestAtBar(barObj,tickX)&&!!(
      (Array.isArray(barObj.rhythm)&&barObj.rhythm.some(rk=>rk.rest&&rk.x<=tickX&&rk.x+rk.len>tickX))||
      (Array.isArray(barObj.stops)&&barObj.stops.includes(tickX))
     )

     const buildTickLabels=(x,c)=>{
      const labels=[]
      const beatCapos=getBarCapos(tr,i,x)
      if(x>0&&!sameCapos(beatCapos,barCapos)){
       const midLbl=labelCapo(beatCapos,{en:true,isMidChange:true})
       if(midLbl&&!labels.includes(midLbl))labels.push(midLbl)
      }
      if(i===0&&x===0&&Array.isArray(tr.tuningCarry)&&tr.tuningCarry.length){
       const fmtM=v=>{const n=Number(v);return Math.abs(n-Math.round(n))<1e-4?String(Math.round(n)):String(Number(n.toFixed(4)))}
       for(const tc of tr.tuningCarry){
        if(!Array.isArray(tc)||tc.length<4)continue
        const s=Math.max(0,Math.min(5,Math.round(Number(tc[0])||0)))
        const fromM=Number(tc[1]),toM=Number(tc[2])
        const rem=Math.max(0,Math.min(15360,Math.round(Number(tc[3])||0)))
        if(!Number.isFinite(fromM)||!Number.isFinite(toM))continue
        const arrow=toM>fromM?'↗':toM<fromM?'↘':'→'
        const tok=rem>0?('续拧'+(s+1)+':'+fmtM(fromM)+arrow+fmtM(toM)+'('+rem+')'):('续拧'+(s+1)+':'+fmtM(fromM))
        if(!labels.includes(tok))labels.push(tok)
       }
      }
      if(Array.isArray(b.tuningChanges)&&b.tuningChanges.length){
       const prevT=typeof effectiveTuningAt==='function'?effectiveTuningAt(tr,i,x,{excludeAt:true,timeline:trackTl}):tuning
       for(const tc of b.tuningChanges){
        if(Math.round(tc[0])!==x)continue
        const s=Math.max(0,Math.min(5,Math.round(tc[1]||0)))
        const tMidi=Math.max(15,Math.min(95,Math.round(tc[2]||tuning[s])))
        const ramp=Math.max(0,Math.round(tc[3]||0))
        const arrow=ramp>0?(tMidi>prevT[s]?'↗':tMidi<prevT[s]?'↘':'↝'):'→'
        const tpt=midiToPitch(tMidi)
        const nStr=tpt.step+(tpt.alter>0?'♯':tpt.alter<0?'♭':'')+tpt.octave
        const tok='拧弦'+(s+1)+arrow+nStr+(ramp>0?'('+ramp+')':'')
        if(!labels.includes(tok))labels.push(tok)
       }
      }
      if(b.annotations?.[x]){
       const escAnn=typeof escapeLiteralGpUserText==='function'?escapeLiteralGpUserText(b.annotations[x]):b.annotations[x]
       if(escAnn)labels.push(escAnn)
      }
      if(c?.am&&!labels.some(t=>/AM/.test(t)))labels.push(c.mode==='down'?'AM↓':c.mode==='up'?'AM↑':'AM')
      if(c?.am&&c.glance&&!labels.some(t=>/轻触/.test(t)))labels.push('轻触')
      if(c?.am&&c.nearBridge&&!labels.some(t=>/琴桥/.test(t)))labels.push('琴桥')
      if(c?.am&&c.muteHigh&&!labels.some(t=>/闷住高音/.test(t)))labels.push('闷住高音')
      if(c?.tambora&&!labels.some(t=>/Tamb/.test(t)))labels.push('Tamb.')
      if(c?.thumb&&!labels.some(t=>/TA|拇指/.test(t)))labels.push('T.A.')
      if(c?.boardSlap&&!labels.some(t=>/板拍|指板/.test(t)))labels.push('拍指板与面板')
      if(c?.roll&&!labels.some(t=>/轮扫/.test(t)))labels.push('小轮扫'+c.roll)
      const rhtStrsXml=c&&(typeof columnRightTapStrings==='function'?columnRightTapStrings(c):(c.rightTap?[0]:[]))
      if(rhtStrsXml&&rhtStrsXml.length&&!labels.some(t=>/R\.H\.T/.test(t))){
       const wholeRhtXml=typeof isWholeColumnRightTap==='function'?isWholeColumnRightTap(c):!!c.rightTap
       labels.push(wholeRhtXml?'R.H.T.':('R.H.T.'+rhtStrsXml.map(si=>si+1).join(',')))
      }
      if(c?.catchBrush&&!labels.some(t=>/轻扫收弦/.test(t)))labels.push('轻扫收弦')
      if(c?.clearTop&&!labels.some(t=>/短扫留低音/.test(t)))labels.push('短扫留低音')
      if(c?.neckVib&&!labels.some(t=>/琴颈揉弦/.test(t)))labels.push('琴颈揉弦')
      if(c?.returnStyle==='light'&&!labels.some(t=>/轻闷扫/.test(t)))labels.push('轻闷扫')
      if(c?.fx){
       const openTapStrs=[]
       const snapToks=[]
       const nailStrs=[]
       const zonePairs=[]
       for(let s=0;s<6;s++){
        const fxS=c.fx[s]
        if(c.f?.[s]==null||!fxS)continue
        if(fxS.tapH&&fxS.beforeTH?.fret===0)openTapStrs.push(s+1)
        if(!fxS.dead){
         if(fxS.snap)snapToks.push((s+1)+(fxS.accent>=20?'!':''))
         if(fxS.nailClick)nailStrs.push(s+1)
         if(fxS.zone==='tasto'||fxS.zone==='bridge'||fxS.zone==='capo'||fxS.zone==='nut'){
          zonePairs.push((s+1)+':'+(fxS.zone==='tasto'?'指':fxS.zone==='bridge'?'桥':fxS.zone==='capo'?'夹':'枕'))
         }
        }
       }
       if(openTapStrs.length){
        const tok='空弦拍泛音'+openTapStrs.join(',')
        if(!labels.includes(tok))labels.push(tok)
       }
       if(snapToks.length){
        const tok='巴托克'+snapToks.join(',')
        if(!labels.includes(tok))labels.push(tok)
       }
       if(nailStrs.length){
        const tok='甲触'+nailStrs.join(',')
        if(!labels.includes(tok))labels.push(tok)
       }
       if(zonePairs.length){
        const tok='弦区'+zonePairs.join(',')
        if(!labels.includes(tok))labels.push(tok)
       }
       const graceAll=[],graceOn=[]
       for(let s=0;s<6;s++){
        const fxS=c.fx[s]
        if(c.f?.[s]==null||!fxS||fxS.dead||!fxS.grace||!Number.isInteger(fxS.grace.fret))continue
        graceAll.push(s+1)
        if(fxS.grace.placement==='onBeat')graceOn.push(s+1)
       }
       if(graceOn.length>0&&graceOn.length<graceAll.length){
        const tok='[占倚:'+graceOn.join(',')+']'
        if(!labels.includes(tok))labels.push(tok)
       }
      }
      if(Array.isArray(b.sfx)){
       const restSfxSuf=(!c&&isWrittenRestAtBar(b,x))?'!休':''
       for(const se of b.sfx){
        if(Math.round(se[0])!==x)continue
        const [,kind,vel=80,arg=0,dur=0]=se
        const vSuf=(Number.isFinite(vel)&&Math.round(vel)!==80)?(':v'+Math.max(1,Math.min(127,Math.round(vel)))):''
        let tok=''
        if(kind==='golpe')tok=(arg===1?'上':'')+'护板'+vSuf+restSfxSuf
        else if(kind==='brush')tok='擦箱'+(dur&&dur!==480?('('+Math.round(dur)+')'):'')+vSuf+restSfxSuf
        else if(kind==='scrape')tok='刮弦'+(arg===1?'↑':'↓')+(dur&&dur!==480?('('+Math.round(dur)+')'):'')+vSuf+restSfxSuf
        else if(kind==='choke')tok='切音止弦'+vSuf+restSfxSuf
        if(tok&&!labels.includes(tok))labels.push(tok)
       }
      }
      const hit=(b.hits||[]).find(h=>h[0]===x)
      if(hit){
       const hLbl=hit[2]==='pm'?'PM':hit[2]==='slap'?'拍弦':hit[2]==='tap'?'敲板':'拍箱'
       if(!labels.includes(hLbl))labels.push(hLbl)
      }
      if(!c&&isKeepRingRestAtBar(b,x)&&!labels.includes('[续休]')){
       labels.push('[续休]')
      }
      return labels
     }

     const isStandaloneNonRestSfxAt=sx=>{
      if(isWrittenRestAtBar(b,sx))return false
      if(b.cols?.[sx]?.f?.some(v=>v!=null))return false
      for(const [ck,col] of Object.entries(b.cols||{})){
       const cx=Number(ck)
       if(!(cx<sx)||!col?.f?.some(v=>v!=null))continue
       const rC=(b.rhythm||[]).find(rk=>rk.x===cx&&!rk.rest)
       const fxLens=Object.values(col.fx||{}).map(f=>f?.len).filter(v=>v>0)
       const spanEnd=cx+Math.max(rC?.len||0,fxLens.length?Math.max(...fxLens):0)
       if(spanEnd>sx)return false
      }
      return true
     }
     const emitVoice1RestGap=(startTick,gapDur)=>{
      let cur=startTick
      for(const gs of splitSpanAtAnchors(startTick,gapDur,labelAnchorTicks)){
       flushTemposInRange(cur,cur+gs.dur)
       if(!emittedLabelsAtTick.has(cur)&&!b.cols?.[cur]){
        const labels=buildTickLabels(cur,null)
        const hasSfxHere=Array.isArray(b.sfx)&&b.sfx.some(se=>Math.round(se[0])===cur)
        const inNonRestSpan=!isWrittenRestAtBar(b,cur)&&(
         (Array.isArray(b.rhythm)&&b.rhythm.some(rk=>!rk.rest&&!rk.tie&&!b.cols?.[rk.x]?.f?.some(v=>v!=null)&&rk.x<cur&&rk.x+rk.len>cur))||
         (Array.isArray(b.sfx)&&b.sfx.some(se=>{
          const sx=Math.round(se[0])
          if(!(sx<cur)||!isStandaloneNonRestSfxAt(sx))return false
          const hasNoteBetween=Object.keys(b.cols||{}).some(ck=>{const cx=Number(ck);return cx>sx&&cx<=cur&&b.cols[ck]?.f?.some(v=>v!=null)})
          const hasRestBetween=Array.isArray(b.rhythm)&&b.rhythm.some(rk=>rk.rest&&rk.x>sx&&rk.x<=cur)
          return !hasNoteBetween&&!hasRestBetween
         }))
        )
        if(isKeepRingRestAtBar(b,cur)&&!labels.includes('[续休]')){
         labels.push('[续休]')
        }else if(!hasSfxHere&&inNonRestSpan&&!labels.includes('[续响]')){
         labels.push('[续响]')
        }
        if(labels.length){
         lines.push('      <direction placement="above"><direction-type><words>'+escXml(labels.join(' · '))+'</words></direction-type></direction>')
         emittedLabelsAtTick.add(cur)
        }
       }
       const tm=timeModXml(gs)
       lines.push('      <note><rest/><duration>'+gs.dur+'</duration><voice>1</voice><type>'+gs.type+'</type>'+'<dot/>'.repeat(gs.dots)+tm+'</note>')
       cur+=gs.dur
      }
     }

     for(let vi=0;vi<voices.length;vi++){
      const vNum=vi+1
      const events=voices[vi]
      if(vi>0){
       lines.push('      <backup><duration>'+bLen+'</duration></backup>')
      }

      if(!events.length){
       if(vi===0){
        if(labelAnchorTicks.length>0||buildTickLabels(0,null).length>0){
         emitVoice1RestGap(0,bLen)
         flushTemposInRange(bLen,bLen+1)
        }else{
         flushTemposInRange(0,bLen)
         lines.push('      <note><rest measure="yes"/><duration>'+bLen+'</duration><voice>1</voice></note>')
        }
       }else{
        lines.push('      <forward><duration>'+bLen+'</duration><voice>'+vNum+'</voice></forward>')
       }
       continue
      }

      let cursor=0
      for(const g of events){
       if(g.x>cursor){
        if(vi===0){
         emitVoice1RestGap(cursor,g.x-cursor)
        }else{
         lines.push('      <forward><duration>'+Math.round(g.x-cursor)+'</duration><voice>'+vNum+'</voice></forward>')
        }
        cursor=g.x
       }

       const parts=vi===0?splitSpanAtAnchors(g.x,g.dur,labelAnchorTicks):splitDuration(g.dur,writtenTupletAt(g.x))
       const beatCapos=getBarCapos(tr,i,g.x)
       const beatTuning=typeof effectiveTuningAt==='function'?effectiveTuningAt(tr,i,g.x,{settled:true,timeline:trackTl}):tuning
       const onsetSlices=g.slices.filter(sl=>sl.isOnset)
       const repCol=onsetSlices.length?onsetSlices[0].note.col:g.slices[0].note.col

       parts.forEach((spec,pi)=>{
        const isFirstPart=(pi===0)
        const isLastPart=(pi===parts.length-1)
        const partStart=cursor
        const partEnd=cursor+spec.dur
        if(vi===0)flushTemposInRange(partStart,partEnd)

        if(!emittedLabelsAtTick.has(partStart)&&((isFirstPart&&onsetSlices.length)||(vi===0&&!b.cols?.[partStart]))){
         const labels=buildTickLabels(partStart,isFirstPart&&onsetSlices.length?repCol:null)
         if(labels.length){
          lines.push('      <direction placement="above"><direction-type><words>'+escXml(labels.join(' · '))+'</words></direction-type></direction>')
          emittedLabelsAtTick.add(partStart)
         }
        }

        if(isFirstPart&&onsetSlices.length){
         const forceVel=onsetSlices[0].note.fx?.force
         const dm=dynamicMark(forceVel!=null?forceVel:(repCol?.v||76))
         if(vi===0){
          if(dm!==prevDyn){
           lines.push('      <direction placement="below"><direction-type><dynamics><'+dm+'/></dynamics></direction-type></direction>')
           prevDyn=dm
          }
          dynByTick.set(g.x,dm)
         }else{
          const knownAtTick=dynByTick.get(g.x)||prevDyn
          if(dm!==knownAtTick){
           lines.push('      <direction placement="below"><direction-type><dynamics><'+dm+'/></dynamics></direction-type><voice>'+vNum+'</voice></direction>')
          }
         }
        }

        const timeMod=timeModXml(spec)
        const dotsXml='<dot/>'.repeat(spec.dots)

        // Emit ALL grace notes for this onset BEFORE any main chord note so <chord/>
        // never attaches a main chord tone to a preceding grace note (W3C MusicXML 4.0).
        const graceEligible=new Set()
        if(isFirstPart){
         const graceList=[]
         for(const sl of g.slices){
          const n=sl.note,fx=n.fx||{}
          if(sl.isOnset&&fx.grace&&Number.isInteger(fx.grace.fret)&&!fx.dead&&!n.hpIn&&!n.slideIn&&!fx.glideIn){
           graceEligible.add(n.s)
           graceList.push(sl)
          }
         }
         graceList.forEach((sl,gi)=>{
          const n=sl.note,s=n.s,f=n.f,fx=n.fx||{}
          const gf=Math.max(0,Math.min(36,Math.round(fx.grace.fret)))
          const gMidi=beatTuning[s]+beatCapos[s]+gf
          const gpt=midiToPitch(gMidi)
          const gKind=fx.grace.kind||'hp'
          const num=String(s+1)
          const gTech=['<string>'+num+'</string>','<fret>'+gf+'</fret>']
          const gNots=[]
          if(gKind==='hp'&&gf!==f){
           gTech.push(gf<f?'<hammer-on type="start" number="'+num+'">H</hammer-on>':'<pull-off type="start" number="'+num+'">P</pull-off>')
           gNots.push('<slur type="start" number="'+num+'"/>')
          }else if(gKind==='slide'&&gf!==f){
           gNots.push('<slur type="start" number="'+num+'"/>')
           gNots.push('<slide type="start" number="'+num+'"/>')
          }
          gNots.push('<technical>'+gTech.join('')+'</technical>')
          const graceTag=fx.grace.placement==='onBeat'?'<grace/>':'<grace slash="yes"/>'
          lines.push(
           '      <note>'+graceTag+(gi>0?'<chord/>':'')+
           '<pitch><step>'+gpt.step+'</step>'+(gpt.alter?'<alter>'+gpt.alter+'</alter>':'')+'<octave>'+gpt.octave+'</octave></pitch>'+
           '<voice>'+vNum+'</voice><type>16th</type>'+
           '<notations>'+gNots.join('')+'</notations></note>'
          )
         })
        }

        const colPitchCount=repCol&&Array.isArray(repCol.f)?repCol.f.filter((v,j)=>v!=null&&!repCol.fx?.[j]?.dead).length:g.slices.length

        g.slices.forEach((sl,ni)=>{
         const n=sl.note,s=n.s,f=n.f,fx=n.fx||{},c=n.col||{}
         const baseMidi=beatTuning[s]+beatCapos[s]+f
         const isArtHarm=fx.harmonicType===2
         const isNatHarm=!isArtHarm&&(fx.harmonicType===1||fx.pitch!=null)
         const midi=isArtHarm?baseMidi:(fx.pitch!=null?fx.pitch:baseMidi)
         const pt=midiToPitch(midi)

         const tieStop=(isFirstPart&&sl.isTieFromPrevBar)||!isFirstPart
         const tieStart=(isLastPart&&sl.isTieToNextBar)||!isLastPart
         const tieXml=(tieStop?'<tie type="stop"/>':'')+(tieStart?'<tie type="start"/>':'')

         const num=String(s+1)
         const hasGrace=graceEligible.has(s)
         const tech=['<string>'+num+'</string>','<fret>'+f+'</fret>']
         const nots=[]
         if(hasGrace&&fx.grace.fret!==f){
          const gKind=fx.grace.kind||'hp'
          if(gKind==='hp'){
           tech.push(fx.grace.fret<f?'<hammer-on type="stop" number="'+num+'"/>':'<pull-off type="stop" number="'+num+'"/>')
           nots.push('<slur type="stop" number="'+num+'"/>')
          }else if(gKind==='slide'){
           nots.push('<slur type="stop" number="'+num+'"/>')
           nots.push('<slide type="stop" number="'+num+'"/>')
          }
         }

         if(tieStop)nots.push('<tied type="stop"/>')
         if(tieStart)nots.push('<tied type="start"/>')
         if(isLastPart&&sl.isFinalSeg&&n.isLetRing)nots.push('<tied type="let-ring"/>')

         // Harmonics (Natural, Artificial with base+touching pitch, Tap Harmonic)
         if(isArtHarm){
          tech.push('<harmonic><artificial/><base-pitch/></harmonic>')
         }else if(isNatHarm){
          tech.push('<harmonic><natural/></harmonic>')
         }
         if(isFirstPart&&sl.isOnset&&(typeof isStringTapH==='function'?isStringTapH(n.col,n.s):!!fx.tapH)){
          tech.push('<tap/>')
         }

         // Paired Hammer-on / Pull-off (stop BEFORE start for chained H-P-H)
         const emitHpIn=isFirstPart&&sl.isOnset&&n.hpIn
         const emitHpOut=isLastPart&&sl.isFinalSeg&&n.hpOut
         if(emitHpIn==='hammer')tech.push('<hammer-on type="stop" number="'+num+'"/>')
         else if(emitHpIn==='pull')tech.push('<pull-off type="stop" number="'+num+'"/>')
         if(emitHpOut==='hammer')tech.push('<hammer-on type="start" number="'+num+'">H</hammer-on>')
         else if(emitHpOut==='pull')tech.push('<pull-off type="start" number="'+num+'">P</pull-off>')
         if(isFirstPart&&sl.isOnset&&fx.link==='tap')tech.push('<tap/>')

         // Paired Slurs (for H/P and Legato Slides; stop BEFORE start)
         const emitSlideIn=isFirstPart&&sl.isOnset&&n.slideIn
         const emitSlideOut=isFirstPart&&sl.isOnset&&n.slideOut
         const needSlurStop=Boolean(emitHpIn||emitSlideIn==='legato')
         const needSlurStart=Boolean(emitHpOut||emitSlideOut==='legato')
         if(needSlurStop)nots.push('<slur type="stop" number="'+num+'"/>')
         if(needSlurStart)nots.push('<slur type="start" number="'+num+'"/>')

         // Paired Slides (Shift & Legato; stop BEFORE start)
         if(emitSlideIn)nots.push('<slide type="stop" number="'+num+'"/>')
         if(emitSlideOut)nots.push('<slide type="start" number="'+num+'"/>')

         // Bends, Bartok Snap, Golpe & Left-hand fingering (onset only)
         if(isFirstPart&&sl.isOnset){
          const bendXml=buildBendXml(fx.bend)
          if(bendXml)tech.push(bendXml)
          if(fx.snap&&!fx.dead)tech.push('<snap-pizzicato/>')
          if(ni===0&&Array.isArray(b.sfx)&&b.sfx.some(se=>Math.round(se[0])===g.x&&se[1]==='golpe'))tech.push('<golpe/>')
          if(Number.isInteger(fx.finger)&&fx.finger>=0&&fx.finger<=4)tech.push('<fingering>'+(fx.finger===0?'T':Math.round(fx.finger))+'</fingering>')
          if(Number.isInteger(fx.rhFinger)&&fx.rhFinger>=0&&fx.rhFinger<=4){
           const rhLbl=typeof formatRhFinger==='function'?formatRhFinger(fx.rhFinger):['p','i','m','a','c'][fx.rhFinger]
           if(rhLbl)tech.push('<pluck>'+rhLbl+'</pluck>')
          }
         }

         nots.push('<technical>'+tech.join('')+'</technical>')

         // Ornaments: paired Vibrato + single-note Tremolo merged into one valid <ornaments>
         if(isFirstPart&&sl.isOnset){
          const orns=[]
          if(fx.vib||fx.wideVib||fx.neckVib){
           orns.push('<wavy-line type="start" number="'+num+'"/><wavy-line type="stop" number="'+num+'"/>')
          }
          if(fx.tremolo>=1&&fx.tremolo<=3&&!fx.dead){
           orns.push('<tremolo type="single">'+Math.round(fx.tremolo)+'</tremolo>')
          }
          if(orns.length)nots.push('<ornaments>'+orns.join('')+'</ornaments>')
         }

         // Articulations (heavy accent, accent, staccato)
         if(isFirstPart&&sl.isOnset){
          const arts=[]
          if(fx.accent>=20)arts.push('<strong-accent/>')
          else if(fx.accent>5)arts.push('<accent/>')
          if(fx.short)arts.push('<staccato/>')
          if(arts.length)nots.push('<articulations>'+arts.join('')+'</articulations>')
         }

         // Arpeggiate / Brush on multi-note chord onset (preserved even across split voices)
         const arpDir=(c.arpeggio==='down'||c.arpeggio==='up')?(colPitchCount>1?c.arpeggio:null):(c.mode==='down'||c.mode==='up'?c.mode:null)
         if(isFirstPart&&sl.isOnset&&arpDir&&colPitchCount>1&&!fx.dead){
          nots.push('<arpeggiate direction="'+(arpDir==='down'?'down':'up')+'"/>')
         }

         // Notehead (dead x / ghost parentheses)
         let noteheadXml=''
         if(fx.dead){
          noteheadXml=fx.accent<-5?'<notehead parentheses="yes">x</notehead>':'<notehead>x</notehead>'
         }else if(isFirstPart&&sl.isOnset&&fx.accent<-5){
          noteheadXml='<notehead parentheses="yes">normal</notehead>'
         }

         // Per-note Palm Mute (W3C MusicXML 4.0 <play><mute>palm</mute></play>)
         const playXml=(c.mode==='mute'||fx.mute)?'<play><mute>palm</mute></play>':''

         lines.push(
          '      <note>'+(ni>0?'<chord/>':'')+
          '<pitch><step>'+pt.step+'</step>'+(pt.alter?'<alter>'+pt.alter+'</alter>':'')+'<octave>'+pt.octave+'</octave></pitch>'+
          '<duration>'+spec.dur+'</duration>'+tieXml+'<voice>'+vNum+'</voice><type>'+spec.type+'</type>'+dotsXml+timeMod+
          noteheadXml+
          '<notations>'+nots.join('')+'</notations>'+
          playXml+'</note>'
         )

         // Artificial harmonic folded touching-pitch helper note (W3C MusicXML 4.0 / GP8 / alphaTab)
         if(isArtHarm&&isFirstPart&&sl.isOnset){
          const touchMidi=baseMidi+harmonicTouchOffset(fx,baseMidi,f)
          const tpt=midiToPitch(touchMidi)
          lines.push(
           '      <note><chord/>'+
           '<pitch><step>'+tpt.step+'</step>'+(tpt.alter?'<alter>'+tpt.alter+'</alter>':'')+'<octave>'+tpt.octave+'</octave></pitch>'+
           '<duration>'+spec.dur+'</duration><voice>'+vNum+'</voice><type>'+spec.type+'</type>'+dotsXml+timeMod+
           '<notations><technical><harmonic><artificial/><touching-pitch/></harmonic></technical></notations></note>'
          )
         }
        })

        cursor=partEnd
       })
      }

      if(cursor<bLen){
       if(vi===0){
        emitVoice1RestGap(cursor,bLen-cursor)
       }else{
        lines.push('      <forward><duration>'+Math.round(bLen-cursor)+'</duration><voice>'+vNum+'</voice></forward>')
       }
      }
      if(vi===0)flushTemposInRange(bLen,bLen+1)
     }
    }

    if(emitRepEnd||emitEndingStop){
     let bl='      <barline location="right">'
     if(emitRepEnd)bl+='<bar-style>light-heavy</bar-style>'
     if(emitEndingStop)bl+='<ending number="'+escXml(mb.ending)+'" type="stop"/>'
     if(emitRepEnd)bl+='<repeat direction="backward" times="'+Math.max(2,Math.round(mb.repeatEnd))+'"/>'
     bl+='</barline>'
     lines.push(bl)
    }
    lines.push('    </measure>')
   }
   lines.push('  </part>')
  })
  lines.push('</score-partwise>')
  return lines.join('\n')
 }

 function exportMusicXMLBlob(project){
  return new Blob([exportMusicXML(project)],{type:'application/vnd.recordare.musicxml+xml;charset=utf-8'})
 }

export { exportMusicXML, exportMusicXMLBlob };
