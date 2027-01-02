import { pitch, clamp } from '../shared/utils.js';
import { editorSession } from '../shared/session.js';
import {
 std, bar, column, normalizeBarSfx, NH_FRET_SEMITONES, hasExplicitPerStringRightTap,
 reconcileTrackHarmonics, blank, syncActiveTrack, makeTrack, TRACK_COLORS, _mirrorTrackToTop,
} from './model.js';
import { isPercussionTrack, companionTracks, companionHit } from './percussion.js';
import { parseGpBeatText } from './gp-markers.js';
import { validate } from './validate.js';

const _SCORE_NAMED_ENTITIES={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '}
function decodeScoreText(s){
 if(s==null)return ''
 let out=String(s)
 if(out.includes('&')){
  const decodeOnce=str=>str.replace(/&(#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);/g,(m,body)=>{
   if(body[0]==='#'){
    const cp=body[1]==='x'||body[1]==='X'?parseInt(body.slice(2),16):parseInt(body.slice(1),10)
    if(cp===0xA0)return ' '
    if(cp>=0x20&&cp<=0x10FFFF&&cp!==0x7F&&(cp<0xD800||cp>0xDFFF))return String.fromCodePoint(cp)
    return m
   }
   const named=_SCORE_NAMED_ENTITIES[body.toLowerCase()]
   return named!==undefined?named:m
  })
  for(let pass=0;pass<2;pass++){
   const next=decodeOnce(out)
   if(next===out)break
   out=next
  }
 }
 return out.replace(/[\r\n\t]+/g,' ').trim()
}
function gpTracks(score){
 return score.tracks.flatMap((t,i)=>t.staves.map((s,j)=>{
  const trackName=decodeScoreText(t.name)||'吉他'
  return {s,label:(i+1)+' · '+trackName+(t.staves.length>1?' / '+(j+1):'')+'  ('+s.tuning.map(pitch).reverse().join(' ')+')'}
 })).filter(o=>!o.s.isPercussion&&o.s.tuning.length===6)
}
function isBodyTrackName(name){
 return /body[ _-]*(?:hit|tap|perc)|敲击琴箱|拍箱|琴箱击打/i.test(decodeScoreText(name))
}
function _normGpHitKind(h,pmBass=false){
 let k=h?.[2]||'body'
 if(k==='body'&&pmBass&&h?.[3]==null)k='pm'
 return k
}
function bodyTracks(score){
 return score.tracks.filter(t=>isBodyTrackName(t.name)).flatMap(t=>t.staves.filter(s=>s.isPercussion))
}
function gpAllTracks(score){
 const list=[]
 score.tracks.forEach((t,i)=>{
  const rawName=decodeScoreText(t.name)
  t.staves.forEach((s,j)=>{
   const suffix=t.staves.length>1?' / '+(j+1):''
   if(!s.isPercussion&&s.tuning.length===6){
    const tuning=Array.from(s.tuning),capo=s.capo||0
    const name=rawName||'原声吉他'
    list.push({
     kind:'guitar',
     staff:s,
     s,
     trackIndex:i,
     staffIndex:j,
     name,
     label:(i+1)+' · '+name+suffix+'  ('+tuning.map(pitch).reverse().join(' ')+(capo?' · Capo '+capo:'')+')',
     capo,
     tuning,
     isMute:!!t.playbackInfo?.isMute,
     isBody:false
    })
   }else if(isPercussionTrack(t,s)){
    const name=rawName||'琴体打击乐'
    list.push({
     kind:'percussion',
     staff:s,
     s,
     trackIndex:i,
     staffIndex:j,
     name,
     label:(i+1)+' · '+name+suffix+'  (琴体打击乐)',
     capo:0,
     tuning:[...std],
     isMute:!!t.playbackInfo?.isMute,
     isBody:isBodyTrackName(rawName)
    })
   }
  })
 })
 return list
}
function octaveHarmonic(fx,open,f){
 return fx?.harmonicType===2&&fx.pitch===open+f+12
}
function staffSpan(st){
 let first=null,last=null,minNormal=Infinity
 for(let k=0;k<st.bars.length;k++){
  for(const v of st.bars[k].voices)for(const bt of v.beats){
   if(!bt.notes.length)continue
   if(bt.graceType>0&&bt.graceType!==3)continue
   const startTick=bt.displayStart!=null&&bt.displayStart>=0?bt.displayStart:bt.playbackStart
   const pos=[k,Math.round(startTick)]
   if(!first||pos[0]<first[0]||(pos[0]===first[0]&&pos[1]<first[1]))first=pos
   if(!last||pos[0]>last[0]||(pos[0]===last[0]&&pos[1]>last[1]))last=pos
   for(const n of bt.notes)if(n.harmonicType!==1)minNormal=Math.min(minNormal,n.fret)
  }
 }
 return {first,last,minNormal}
}
function continuationStaves(score,staff,allowedSet=null){
 const base=staffSpan(staff)
 if(!base.last)return []
 const tune=Array.from(staff.tuning),baseCapo=staff.capo||0
 const cands=[]
 for(const t of score.tracks)for(const s of t.staves){
  if(s===staff||s.isPercussion||s.tuning.length!==6)continue
  if(allowedSet&&!allowedSet.has(s))continue
  if(!s.tuning.every((v,i)=>v===tune[i]))continue
  const delta=(s.capo||0)-baseCapo
  if(!delta)continue
  const sp=staffSpan(s)
  if(!sp.first||(sp.first[1]>0&&sp.minNormal+delta<0))continue
  cands.push({staff:s,delta,capo:s.capo||0,first:sp.first,last:sp.last})
 }
 cands.sort((a,b)=>a.first[0]-b.first[0]||a.first[1]-b.first[1])
 const chain=[]
 let prevLast=base.last
 for(const c of cands){
  if(c.first[0]>prevLast[0]||(c.first[0]===prevLast[0]&&c.first[1]>prevLast[1])){
   chain.push(c);prevLast=c.last
  }
 }
 return chain
}
function _masterBarFromSegment(segment){
 const k=segment.masterBar.index,m=segment.masterBar,b=bar(m.timeSignatureNumerator,m.timeSignatureDenominator)
 b.source=k+1
 if(m.section){
  const sec=(decodeScoreText(m.section.text)||decodeScoreText(m.section.marker)).slice(0,40)
  if(sec)b.section=sec
 }
 b.len=segment.end-segment.start
 if(b.len<=0)return null
 if(m.isRepeatStart)b.repeatStart=true
 if(m.isRepeatEnd)b.repeatEnd=m.repeatCount
 if(m.alternateEndings)b.ending=Array.from({length:8},(_,idx)=>m.alternateEndings&(1<<idx)?idx+1:null).filter(Boolean).join(',')
 b.rhythm=[]
 b.tempo=segment.tempoChanges.map(t=>[Math.round(t.tick-segment.start),t.tempo]).filter(([x,v])=>x>=0&&x<b.len&&v>0)
 return b
}
function _importGuitarTrackData(score,g,staff,opts={}){
 const conts=opts.mergeScrollCapo!==false?continuationStaves(score,staff,opts.allowedSet||null):[]
 const allStaves=[staff,...conts.map(c=>c.staff)]
 const thumbKey=allStaves.some(st=>st.bars.some(b=>b.voices.some(v=>v.beats.some(bt=>/拇指击[ -]*M/.test(bt.text||'')))))
 const body=opts.inlineBody?bodyTracks(score):[]
 const companions=opts.inlineCompanions?companionTracks(score):[]
 const capo=staff.capo||0
 const baseTuning=Array.isArray(staff.stringTuning?.tunings)&&staff.stringTuning.tunings.length===6
  ?staff.stringTuning.tunings.slice()
  :[...std]
 const activeTuning=baseTuning.slice()
 const importedTuningCarry=[]
 let activeCapo=capo
 let held=Array(6),absolute=0,notes=0,sfxCount=0,withBody=body.length>0,percussionSource=companions.length?'GP':null
 const bars=[]
 for(let segment of g.tickLookup.masterBars){
  if(bars.length>=5000)break
  const k=segment.masterBar.index,b=_masterBarFromSegment(segment)
  if(!b)continue
  for(let kit of companions)for(let voice of kit.bars[k]?.voices||[])for(let beat of voice.beats)for(let note of beat.notes){
   const hit=companionHit(note.realValue,beat.dynamics,clamp(Math.round(beat.playbackStart),0,b.len-1))
   if(!hit)continue
   b.hits??=[];b.hits.push(hit);withBody=true
  }
  for(let kit of body){
   for(let voice of kit.bars[k]?.voices||[])for(let beat of voice.beats){
    if(!beat.notes.length)continue
    let matched=false
    if(opts.inlineCompanions){
     const bx=clamp(Math.round(beat.playbackStart),0,b.len-1)
     for(let note of beat.notes){
      const hit=companionHit(note.realValue,beat.dynamics,bx)
      if(!hit)continue
      b.hits??=[];b.hits.push(hit);matched=true
     }
    }
    if(!matched){
     b.hits??=[];b.hits.push([clamp(Math.round(beat.playbackStart),0,b.len-1),clamp(54+beat.dynamics*7,42,118)])
    }
   }
  }
  // Build non-overlapping staff slices for this bar (supports mid-song Scroll Capo tracks).
  const slices=[]
  const segList=[{staff,delta:0,capo,first:[0,0]},...conts]
  for(let si=0;si<segList.length;si++){
   const cur=segList[si],nxt=segList[si+1]
   if(k<cur.first[0])continue
   if(nxt&&k>nxt.first[0])continue
   const minX=k===cur.first[0]?cur.first[1]:0
   const maxX=nxt&&k===nxt.first[0]?nxt.first[1]:b.len
   if(maxX<=minX)continue
   const validCapo=cur.capo>=0&&cur.capo<=14
   let segDelta=cur.capo-activeCapo
   if(si>0&&validCapo){
    if(minX===0){
     if(activeCapo!==cur.capo){
      b.capo=cur.capo
      activeCapo=cur.capo
     }
     segDelta=0
    }else if(activeCapo!==cur.capo){
     // Native mid-bar rolling-capo change (e.g. Glider Capo moving mid-measure)
     b.capoChanges??=[]
     b.capoChanges.push([minX,cur.capo])
     activeCapo=cur.capo
     segDelta=0
    }else{
     segDelta=0
    }
   }else if(minX===0&&activeCapo!==capo&&validCapo){
    b.capo=capo
    activeCapo=capo
    segDelta=0
   }
   slices.push({src:cur.staff.bars[k],delta:segDelta,minX,maxX})
  }
  const pendingBarTuning=[]
  const barTickMarkers=new Map()
  const keepRingRestTicks=new Set()
  const soundingSpans=[]
  const flushPendingTuning=upToTick=>{
   pendingBarTuning.sort((a,c)=>a.tick-c.tick)
   let write=0
   for(let pi=0;pi<pendingBarTuning.length;pi++){
    const item=pendingBarTuning[pi]
    if(item.tick<=upToTick){
     activeTuning[item.s]=item.midi
    }else{
     pendingBarTuning[write++]=item
    }
   }
   pendingBarTuning.length=write
  }
  for(const sl of slices){
   const src=sl.src,delta=sl.delta
   if(!src)continue
   const beatWrittenStart=bt=>(bt.displayStart!=null&&bt.displayStart>=0?bt.displayStart:bt.playbackStart)
   const beatWrittenDur=bt=>(bt.displayDuration>0?bt.displayDuration:bt.playbackDuration)
   const firstVoice=src.voices.find(v=>v.beats.some(bt=>!bt.isEmpty&&!bt.isRest&&!(bt.graceType>0&&bt.graceType!==3)&&Math.round(beatWrittenStart(bt))>=sl.minX&&Math.round(beatWrittenStart(bt))<sl.maxX))||src.voices[0]
   let beats=src.voices.flatMap(v=>v.beats).sort((a,b)=>(beatWrittenStart(a)-beatWrittenStart(b))||((b.graceType>0&&b.graceType!==3?1:0)-(a.graceType>0&&a.graceType!==3?1:0))||(a.playbackStart-b.playbackStart))
   const extHits=opts.externalPercHits?.get(k)||null
   const pendingGrace=new Map()
   for(let bt of beats){
    if(bt.graceType>0&&bt.graceType!==3&&bt.notes.length){
     let target=bt.nextBeat
     while(target&&target.graceType>0&&target.graceType!==3)target=target.nextBeat
     if(target&&!target.isEmpty){
      const gMap=pendingGrace.get(target)||{byString:new Map()}
      for(const gn of bt.notes){
       if(gn.isDead)continue
       const gs=6-gn.string
       if(gs<0||gs>5)continue
       const gKind=(gn.slideOutType===1||gn.slideOutType===2)?'slide':gn.hammerPullDestination?'hp':'pluck'
       const gEntry={fret:clamp(Math.round(gn.fret+delta),0,36),kind:gKind,durTicks:clamp(Math.round(bt.playbackDuration||120),30,480)}
       if(bt.graceType===1)gEntry.placement='onBeat'
       gMap.byString.set(gs,gEntry)
      }
      const gTag=decodeScoreText(bt.text)
      if(gTag&&typeof parseGpBeatText==='function'){
       const gParsed=parseGpBeatText(gTag,{hasNotes:true})
       if(Array.isArray(gParsed.onBeatGraceStrings)){
        for(const [gs,ge] of gMap.byString.entries()){
         if(gParsed.onBeatGraceStrings.includes(gs))ge.placement='onBeat'
         else delete ge.placement
        }
       }
      }
      if(gMap.byString.size)pendingGrace.set(target,gMap)
     }
     continue
    }
    const pg=pendingGrace.get(bt)||null
    let x=clamp(Math.round(beatWrittenStart(bt)),0,b.len-1)
    const effDur=beatWrittenDur(bt)
    if(x<sl.minX||x>=sl.maxX)continue
    if(!b.name&&bt.chord?.name){
     const chord=decodeScoreText(bt.chord.name).slice(0,40)
     if(chord)b.name=chord
    }
    let tag=decodeScoreText(bt.text)
    const hasDeadStr6=bt.notes.some(n=>6-n.string===5&&n.isDead)
    const isLegatoSlide=n=>!!(n&&(n.slideOutType===2||(n.slideOutType===1&&n.slideTarget&&n.slurDestination===n.slideTarget)))
    const hasSlideLegatoBeat=bt.notes.some(n=>{
     let cur=n
     while(cur){
      if(cur.slideTarget&&cur.slideTarget.fret!==cur.fret&&isLegatoSlide(cur))return true
      cur=cur.tieDestination
     }
     return false
    })
    const parsed=typeof parseGpBeatText==='function'
     ?parseGpBeatText(tag,{thumbKey,hasNotes:bt.notes.length>0,hasSlideLegato:hasSlideLegatoBeat,thumbEligible:hasDeadStr6})
     :{am:/^AM(?:$|[ +，\n])|此处AM/.test(tag),amDir:null,glance:tag.includes('轻触'),nearBridge:tag.includes('琴桥'),muteHigh:tag.includes('闷住高音'),thumb:thumbKey&&/(?:^M$|底\+M|拇指击[ -]*M)/.test(tag),tambora:/(?:^|\s)Tamb\.(?:$|\s)/.test(tag),boardSlap:/拍指板与面板|指板拍|拍板止弦/.test(tag),roll:+(tag.match(/小轮扫([2345])/)?.[1]||0),tremoloMap:null,tuningChanges:[],rightTap:tag.includes('R.H.T.'),catchBrush:tag.includes('轻扫收弦'),clearTop:tag.includes('短扫留低音'),returnStyle:tag.includes('轻闷扫')?'light':null,neckVib:tag.includes('琴颈揉弦'),graceSlide:tag.includes('倚滑'),pickupSlide:tag.includes('起音即滑'),pm:/^PM(?:$|[ +，\n])|掌根敲音孔/.test(tag)||tag.endsWith(' PM'),hitBoard:tag.includes('Hit 击板'),slapPrefix:/^拍(?:$|[\s+，,/·\-—(（\n]|泛音|弦|板|打|击|指板|面板|琴箱|琴体|箱|音孔|扫|闷|止|\d+\s*品)/.test(tag),userText:tag}
    if(parsed.snapMap||parsed.nailClickStrings?.length||parsed.zoneMap||parsed.rightTapStrings?.length||parsed.rightTap){
     let tm=barTickMarkers.get(x)
     if(!tm){tm={snapMap:{},nailClickStrings:new Set(),zoneMap:{},rightTapStrings:new Set(),rightTapAll:false};barTickMarkers.set(x,tm)}
     if(parsed.snapMap)Object.assign(tm.snapMap,parsed.snapMap)
     if(parsed.nailClickStrings?.length)for(const ns of parsed.nailClickStrings)tm.nailClickStrings.add(ns)
     if(parsed.zoneMap)Object.assign(tm.zoneMap,parsed.zoneMap)
     if(parsed.rightTapStrings?.length)for(const rs of parsed.rightTapStrings)tm.rightTapStrings.add(rs)
     if(parsed.rightTap&&!parsed.rightTapStrings?.length)tm.rightTapAll=true
    }
    flushPendingTuning(x)
    if(bars.length===0&&x===0&&Array.isArray(parsed.tuningCarry)&&parsed.tuningCarry.length){
     for(const tc of parsed.tuningCarry){
      const [cs,cFrom,cTo,cRem]=tc
      const idx=importedTuningCarry.findIndex(e=>e[0]===cs)
      const entry=[cs,cFrom,cTo,cRem]
      if(idx>=0)importedTuningCarry[idx]=entry
      else importedTuningCarry.push(entry)
      activeTuning[cs]=cRem>0?cTo:cFrom
     }
    }
    if(Array.isArray(parsed.tuningChanges)&&parsed.tuningChanges.length){
     b.tuningChanges??=[]
     for(const entry of parsed.tuningChanges){
      const [ts,tMidi,tRamp,explicitTick]=entry
      const tcTick=Number.isInteger(explicitTick)?clamp(explicitTick,0,Math.max(0,b.len-1)):x
      b.tuningChanges=b.tuningChanges.filter(e=>!(e[0]===tcTick&&e[1]===ts))
      b.tuningChanges.push([tcTick,ts,tMidi,tRamp||0])
      if(tcTick<=x)activeTuning[ts]=tMidi
      else pendingBarTuning.push({tick:tcTick,s:ts,midi:tMidi})
     }
     b.tuningChanges.sort((u,v)=>(u[0]-v[0])||(u[1]-v[1]))
    }
    let hasGolpeSfxAtX=false
    if(Array.isArray(parsed.sfxList)&&parsed.sfxList.length){
     b.sfx??=[]
     for(const entry of parsed.sfxList){
      const [sKind,sVel,sArg,sDur,explicitTick]=entry
      const sTick=Number.isInteger(explicitTick)?clamp(explicitTick,0,Math.max(0,b.len-1)):x
      if(sKind==='golpe')hasGolpeSfxAtX=true
      b.sfx.push([sTick,sKind,sVel??80,sArg??0,sDur??0])
      sfxCount++
     }
     b.sfx=typeof normalizeBarSfx==='function'?normalizeBarSfx(b.sfx,b.len):b.sfx
    }
    if(parsed.userText){b.annotations??={};b.annotations[x]=parsed.userText}
    if(Array.isArray(parsed.offsetAnnotations)&&parsed.offsetAnnotations.length){
     b.annotations??={}
     for(const [oaTick,oaTxt] of parsed.offsetAnnotations){
      const tk=clamp(Math.round(oaTick),0,Math.max(0,b.len-1))
      if(oaTxt)b.annotations[tk]=oaTxt
     }
    }
    const hasSfxOnBeat=!!(Array.isArray(parsed.sfxList)&&parsed.sfxList.length)
    const isKeepRingRestSlot=!!(bt.isRest&&parsed.sfxKeepRingRest)
    const isNonRestSfxSlot=bt.isRest&&!isKeepRingRestSlot&&((hasSfxOnBeat&&!parsed.sfxRest)||!!parsed.sfxKeepRing)
    if(isKeepRingRestSlot){
     b.stops??=[]
     keepRingRestTicks.add(x)
    }
    if(bt.voice===firstVoice&&effDur>0&&!bt.isEmpty){
     const prevR=b.rhythm.length?b.rhythm[b.rhythm.length-1]:null
     const prevHasPitch=!!(prevR&&b.cols?.[prevR.x]?.f?.some(v=>v!=null))
     if(bt.isRest&&parsed.sfxKeepRing&&!isKeepRingRestSlot&&!hasSfxOnBeat&&!parsed.userText&&prevR&&!prevR.rest&&!prevR.tie&&!prevHasPitch&&!b.cols?.[x]&&!(b.hits||[]).some(h=>h[0]===x)&&prevR.x+prevR.len===x){
      prevR.len=Math.min(sl.maxX-prevR.x,prevR.len+effDur)
     }else{
      b.rhythm.push({x,len:Math.min(sl.maxX-x,effDur),den:bt.duration>0?bt.duration:1,
       dots:bt.dots||0,tuplet:bt.tupletNumerator>1?bt.tupletNumerator:0,rest:isNonRestSfxSlot?false:bt.isRest,
       tie:bt.notes.length>0&&bt.notes.every(n=>n.isTieDestination)})
     }
    }
    if(bt.isRest&&!isNonRestSfxSlot&&!isKeepRingRestSlot&&!bt.isEmpty&&bt.voice===firstVoice&&bt.playbackDuration>=240){b.stops??=[];b.stops.push(x)}
    let am=parsed.am
    let pm=parsed.pm
    let tapText=parsed.slapPrefix&&bt.notes.some(n=>n.harmonicType)
    let tapH=bt.notes.some(n=>n.harmonicType===4||(n.harmonicType&&bt.tap))||tapText
    const hasExtKind=kind=>!!(extHits&&extHits.some(eh=>Math.abs(eh.x-x)<=15&&eh.kind===kind))
    const findHitByKind=kind=>b.hits?.find(h=>h[0]===x&&_normGpHitKind(h)===kind)
    if(parsed.hitBoard&&!hasExtKind('body')){
     const hit=findHitByKind('body')
     withBody=true;b.hits??=[];if(hit)hit.splice(1,4,110,'body',0,4);else b.hits.push([x,110,'body',0,4])
    }
    if(pm&&!hasExtKind('pm')){
     const hit=findHitByKind('pm')||b.hits?.find(h=>h[0]===x&&h[2]==null&&h[3]==null)
     withBody=true;b.hits??=[];if(hit)hit.splice(2,3,'pm',2,0);else b.hits.push([x,72,'pm',2,0])
    }
    if(!parsed.hitBoard&&!pm&&bt.golpe&&!hasGolpeSfxAtX&&!am&&!tapH&&!bt.slap&&!parsed.slapPrefix&&!parsed.boardSlap&&!hasExtKind('tap')&&!findHitByKind('tap')){
     withBody=true;b.hits??=[];b.hits.push([x,58,'tap',2,bt.golpe===1?1:2])
    }
    if(!bt.notes.length)continue
    if(effDur>0)soundingSpans.push([x,x+effDur])
    let mode=['pick','up','down','up','down'][bt.brushType]||'pick'
    if(am&&mode==='pick'&&parsed.amDir)mode=parsed.amDir
    let vel=[30,42,53,63,76,88,102,115][bt.dynamics]||79
    if(mode==='pick'&&bt.notes.length&&bt.notes.every(n=>n.isPalmMute&&!n.isDead))mode='mute'
    const hasExplicitTapNote=bt.notes.some(qn=>qn.harmonicType===4)
    for(let n of bt.notes){
     let s=6-n.string;if(s<0||s>5)continue
     if(n.isTieDestination&&held[s]){
       const h=held[s];if(h.fx.len)h.fx.len=Math.max(1,Math.round(absolute+x+effDur-h.start))
       if((n.slideOutType===4&&n.fret>0)||(n.slideOutType===3&&n.fret<36)){
        h.fx.slide=n.slideOutType===4?-Math.min(3,n.fret):Math.min(3,36-n.fret)
        h.fx.exit=true;h.fx.slideLegato=false;h.fx.hold='lift'
       }else if(n.slideTarget&&n.slideTarget.fret!==n.fret){
        h.fx.slide=n.slideTarget.fret-n.fret;h.fx.slideLegato=isLegatoSlide(n)
        if(h.fx.slideLegato&&h.pickupSlide)h.fx.motion='pickup'
       }
       continue
     }
     let c=b.cols[x]??={...column(mode,vel),fx:{}}
     if(am){
      c.am=true
      if(parsed.amDir&&c.mode==='pick')c.mode=parsed.amDir
      if(parsed.glance)c.glance=true
      if(parsed.nearBridge)c.nearBridge=true
      if(parsed.muteHigh)c.muteHigh=true
     }
     if(parsed.roll)c.roll=parsed.roll
     else if(bt.rasgueado>0){
      const r=bt.rasgueado
      c.roll=r<=2?2:r<=13?3:r<=16?4:5
     }
     if(parsed.tambora)c.tambora=true
     if(parsed.catchBrush)c.catchBrush=true
     if(parsed.clearTop)c.clearTop=true
     if(parsed.rightTap&&!parsed.rightTapStrings?.length)c.rightTap=true
     if(parsed.neckVib)c.neckVib=true
     if(parsed.boardSlap){c.boardSlap=true;c.slap=true}
     if(parsed.returnStyle==='light')c.returnStyle='light'
     if(parsed.graceSlide)c.graceSlide=true
     if(parsed.thumb&&s===5&&n.isDead)c.thumb=true
     if((parsed.slapPrefix&&!tapH)||bt.slap)c.slap=true
     if(tapH)c.tapH=true
     if(bt.brushType===3||bt.brushType===4)c.arpeggio=bt.brushType===3?'up':'down'
     if(bt.brushDuration>0&&mode!=='pick')c.brushTicks=bt.brushDuration
     else if(bt.brushType>=3)c.spread=.098
     const tuneDelta=activeTuning[s]-baseTuning[s]
     const rawHarmShift=parsed.harmCapoShiftMap?parsed.harmCapoShiftMap[s]:0
     const isOpenHarmImport=n.harmonicType===1||(n.harmonicType===4&&n.fret===0)
     let harmCapoShift=(isOpenHarmImport&&Number.isInteger(rawHarmShift)&&rawHarmShift!==0&&rawHarmShift>=-14&&rawHarmShift<=14)?rawHarmShift:0
     const keepNodeFret=delta!==0&&isOpenHarmImport
     const dispFret=keepNodeFret?n.fret:(n.fret+delta)
     c.f[s]=clamp(Math.round(dispFret),0,36)
     const fromGraceHp=!!(n.hammerPullOrigin?.beat?.graceType>0)
     const fromGraceSlide=!!(n.slideOrigin?.beat?.graceType>0)
     const realHpOrigin=fromGraceHp?null:n.hammerPullOrigin
     let fx=c.fx[s]={len:n.isLetRing?0:Math.max(1,Math.round(effDur)),dead:!!n.isDead,short:!!n.isStaccato,mute:!!n.isPalmMute,legato:!!realHpOrigin||!!n.isLeftHandTapped||!!(bt.tap&&!n.harmonicType),accent:n.isGhost?-20:n.accentuated===2?24:n.accentuated?12:0,vib:!!n.vibrato}
     if(parsed.tremoloMap){
      if(parsed.tremoloMap[s]>=1&&!n.isDead)fx.tremolo=clamp(parsed.tremoloMap[s],1,3)
     }else if(bt.tremoloPicking?.marks>=1&&!n.isDead){
      fx.tremolo=clamp(bt.tremoloPicking.marks,1,3)
     }
     if(!n.isDead){
      if(parsed.snapMap?.[s]&&!n.harmonicType&&!fx.tremolo){
       fx.snap=true
       if(parsed.snapMap[s]!=='heavy'&&fx.accent===24)fx.accent=0
      }
      if(parsed.nailClickStrings?.includes(s))fx.nailClick=true
      if(parsed.zoneMap?.[s]){
       const z=parsed.zoneMap[s]
       if(z==='tasto'||z==='bridge'||(!n.harmonicType&&!fx.tremolo&&!fx.snap&&!fx.mute&&c.mode!=='mute'&&!n.bendPoints?.length&&!fx.slide&&!fx.link&&!fx.glideIn)){
        fx.zone=z
       }
      }
     }
     if(pg?.byString?.has(s)){
      fx.grace={...pg.byString.get(s)}
      if(Array.isArray(parsed.onBeatGraceStrings)){
       if(parsed.onBeatGraceStrings.includes(s))fx.grace.placement='onBeat'
       else delete fx.grace.placement
      }
     }
     const baseShiftDelta=keepNodeFret?delta:0
     let totalCapoShift=baseShiftDelta+harmCapoShift
     if(harmCapoShift!==0){
      const shiftedOpen=Math.round(activeTuning[s])+(activeCapo||0)+totalCapoShift
      if(shiftedOpen<15||shiftedOpen>95){
       harmCapoShift=0
       totalCapoShift=baseShiftDelta
      }
     }
     if(totalCapoShift!==0)fx.capoShift=totalCapoShift
     if(vel!==c.v)fx.force=vel // simultaneous voices can have independent dynamics
     if(c.clearTop&&s===5)fx.travelMs=226
     if(parsed.rightTapStrings?.includes(s)&&!n.isDead&&!n.harmonicType){
      fx.rightTap=true
     }
     if((c.rightTap||fx.rightTap)&&s===5&&n.slideOutType===4)fx.travelMs=96
     if(c.neckVib)fx.neckVib=true
     if(n.isLetRing)fx.writtenRing=true
     if(Number.isInteger(n.leftHandFinger)&&n.leftHandFinger>=0&&n.leftHandFinger<=4)fx.finger=n.leftHandFinger
     if(Number.isInteger(n.rightHandFinger)&&n.rightHandFinger>=0&&n.rightHandFinger<=4)fx.rhFinger=n.rightHandFinger
     if(realHpOrigin)fx.link=n.fret>realHpOrigin.fret?'hammer':'pull'
     if((n.isLeftHandTapped||(bt.tap&&!n.harmonicType))&&!fx.link)fx.link='tap'
     if(!fromGraceSlide&&isLegatoSlide(n.slideOrigin))fx.glideIn=true
     if(n.slideInType===1&&n.fret>0)fx.entry=-Math.min(n.fret>2?2:1,n.fret)
     else if(n.slideInType===2&&n.fret<36)fx.entry=Math.min(2,36-n.fret)
     if(n.vibrato===2)fx.wideVib=true
     const noteTapH=n.harmonicType===4||(n.harmonicType&&(tapText||(bt.tap&&!hasExplicitTapNote)))
     if(noteTapH){
      fx.tapH=true
      if(n.harmonicType===4){
       if(n.fret===0)c.f[s]=clamp(Math.round(n.harmonicValue+dispFret),0,36)
       else c.f[s]=clamp(Math.round(dispFret),0,36)
      }
     }
     if(n.bendPoints?.length){
      const bpts=[]
      for(const pt of n.bendPoints){
       const x=clamp(Math.round(pt.offset*100)/6000,0,1),c=pt.value*50
       const prev=bpts[bpts.length-1]
       if(prev&&Math.abs(prev[0]-x)<1e-6&&prev[1]===c)continue
       bpts.push([x,c])
      }
      if(bpts.length===1)bpts.push([1,bpts[0][1]])
      if(bpts[0][0]>0&&bpts[0][1]>0)bpts.unshift([0,bpts[0][1]])
      fx.bend=bpts
     }
     if((n.slideOutType===4&&n.fret>0)||(n.slideOutType===3&&n.fret<36)){
      fx.slide=n.slideOutType===4?-Math.min(3,n.fret):Math.min(3,36-n.fret)
      fx.exit=true;fx.slideLegato=false;fx.hold='lift'
     }else if(n.slideTarget&&n.slideTarget.fret!==n.fret){fx.slide=n.slideTarget.fret-n.fret;fx.slideLegato=isLegatoSlide(n)}
     if(fx.slide&&fx.slideLegato&&parsed.pickupSlide)fx.motion='pickup'
     if(n.harmonicType){
      const openTapNode=n.harmonicType===4&&n.fret===0
      const openTapFret=openTapNode?clamp(Math.round(n.harmonicValue+dispFret),0,36):0
      if(openTapNode){
       fx.harmonicType=4
       fx.touch=openTapFret
       fx.beforeTH={kind:'open',fret:0}
       const nhSemi=(typeof NH_FRET_SEMITONES!=='undefined'&&NH_FRET_SEMITONES[openTapFret]!=null)?NH_FRET_SEMITONES[openTapFret]:null
       let candPitch=nhSemi!=null?(Math.round(activeTuning[s])+(activeCapo||0)+totalCapoShift+nhSemi):(n.realValue+tuneDelta+totalCapoShift)
       if(harmCapoShift!==0&&(candPitch<15||candPitch>127)){
        harmCapoShift=0;totalCapoShift=baseShiftDelta
        if(totalCapoShift!==0)fx.capoShift=totalCapoShift;else delete fx.capoShift
        candPitch=nhSemi!=null?(Math.round(activeTuning[s])+(activeCapo||0)+totalCapoShift+nhSemi):(n.realValue+tuneDelta+totalCapoShift)
       }
       fx.pitch=candPitch
      }else{
       if(n.harmonicType===1){
        const isAmbiguousGp5=n.harmonicValue===12&&n.fret!==12
        const nhNodeFret=Math.round(c.f[s])
        const nhSemi1=(!isAmbiguousGp5&&typeof NH_FRET_SEMITONES!=='undefined'&&NH_FRET_SEMITONES[nhNodeFret]!=null)?NH_FRET_SEMITONES[nhNodeFret]:null
        let candPitch=nhSemi1!=null?(Math.round(activeTuning[s])+(activeCapo||0)+totalCapoShift+nhSemi1):(n.realValue+tuneDelta+harmCapoShift)
        if(harmCapoShift!==0&&(candPitch<15||candPitch>127)){
         harmCapoShift=0;totalCapoShift=baseShiftDelta
         if(totalCapoShift!==0)fx.capoShift=totalCapoShift;else delete fx.capoShift
         candPitch=nhSemi1!=null?(Math.round(activeTuning[s])+(activeCapo||0)+totalCapoShift+nhSemi1):(n.realValue+tuneDelta)
        }
        fx.pitch=candPitch
       }else{
        fx.pitch=n.realValue+tuneDelta
       }
       if(n.harmonicType===1&&n.harmonicValue>0&&n.harmonicValue<=24&&Math.abs(n.harmonicValue-n.fret)<1)fx.touch=n.harmonicValue
       if(noteTapH&&n.harmonicType===1&&Array.isArray(parsed.openTapStrings)&&parsed.openTapStrings.includes(s)){
        fx.beforeTH={kind:'open',fret:0}
       }
       if(n.harmonicType===4&&n.fret>0){
        fx.harmonicType=2
        if(n.harmonicValue>0&&n.harmonicValue!==12)fx.touch=clamp(Math.round(dispFret+n.harmonicValue),0,36)
       }else{
        fx.harmonicType=n.harmonicType
        if(n.harmonicType===2&&n.harmonicValue>0&&n.harmonicValue!==12){
         fx.touch=clamp(Math.round(dispFret+n.harmonicValue),0,36)
        }
       }
      }
      // Some GP5 node labels are outside the reader's mapping. Keep the raw
      // fret visible and surface ambiguous metadata rather than guessing AH.
      if(n.harmonicType===1&&n.harmonicValue===12&&n.fret!==12)fx.verifyNode=true
     }
     held[s]={start:absolute+x,fx,pickupSlide:parsed.pickupSlide};notes++
    }
   }
  }
  for(const [tx,tm] of barTickMarkers.entries()){
   const c=b.cols[tx]
   if(!c)continue
   for(const [sStr,snapVal] of Object.entries(tm.snapMap)){
    const s=+sStr,fx=c.fx?.[s]
    if(c.f[s]==null||!fx||fx.dead||fx.snap||fx.pitch!=null||fx.tremolo)continue
    fx.snap=true
    if(snapVal!=='heavy'&&fx.accent===24)fx.accent=0
   }
   for(const s of tm.nailClickStrings){
    const fx=c.fx?.[s]
    if(c.f[s]==null||!fx||fx.dead||fx.nailClick)continue
    fx.nailClick=true
   }
   for(const [sStr,z] of Object.entries(tm.zoneMap)){
    const s=+sStr,fx=c.fx?.[s]
    if(c.f[s]==null||!fx||fx.dead||fx.zone)continue
    if(z==='tasto'||z==='bridge'||(fx.pitch==null&&!fx.tremolo&&!fx.snap&&!fx.mute&&c.mode!=='mute'&&!fx.bend&&!fx.slide&&!fx.link&&!fx.glideIn)){
     fx.zone=z
    }
   }
   if(tm.rightTapStrings&&tm.rightTapStrings.size){
    for(const s of tm.rightTapStrings){
     const fx=c.fx?.[s]
     if(c.f[s]==null||!fx||fx.dead||fx.pitch!=null||fx.harmonicType!=null||fx.tapH)continue
     fx.rightTap=true
    }
    delete c.rightTap
   }else if(tm.rightTapAll&&!(typeof hasExplicitPerStringRightTap==='function'&&hasExplicitPerStringRightTap(c))){
    c.rightTap=true
   }
  }
  flushPendingTuning(Infinity)
  if(b.rhythm.length){
   const restRuns=[...b.rhythm].filter(r=>r.rest&&r.len>0).sort((a,z)=>a.x-z.x)
   let ri=0
   while(ri<restRuns.length){
    const runStart=restRuns[ri].x
    let runEnd=restRuns[ri].x+restRuns[ri].len
    while(ri+1<restRuns.length&&Math.abs(restRuns[ri+1].x-runEnd)<=2){
     ri++;runEnd=Math.max(runEnd,restRuns[ri].x+restRuns[ri].len)
    }
    if((runEnd-runStart)>=240&&!keepRingRestTicks.has(runStart)&&!(b.stops||[]).includes(runStart)){
     b.stops??=[];b.stops.push(runStart)
    }
    ri++
   }
  }
  if(b.stops&&b.stops.length){
   b.stops=[...new Set(b.stops)].filter(sx=>!soundingSpans.some(([s0,s1])=>s0<=sx&&s1>sx)).sort((a,z)=>a-z)
   if(!b.stops.length&&!keepRingRestTicks.size)delete b.stops
  }
  bars.push(b);absolute+=b.len
 }
 if((bars.some(b=>b.tuningChanges?.length)||importedTuningCarry.length)&&typeof reconcileTrackHarmonics==='function'){
  const tmpTr={tuning:baseTuning,capo:capo||0,bars}
  if(importedTuningCarry.length)tmpTr.tuningCarry=importedTuningCarry
  reconcileTrackHarmonics(tmpTr)
 }
 const pmBass=bars.some(b=>b.hits?.some(h=>!h[2]&&b.annotations?.[h[0]]?.startsWith('底')))
 if(/弦木 2\.(?:[6789]|1[012])/.test(score.instructions||'')&&bars.length===106){
  let last=0
  for(let [i,b] of bars.entries()){
   if(i<105){
    last++
    if(b.source===10&&last===14)last=10
    if(b.source===35&&last===42)last=38
    if(b.source===39)last=42
    b.guide=last
   }
  }
 }
 return {bars,notes,sfxCount,withBody,pmBass,percussionSource,conts,tuningCarry:importedTuningCarry}
}
function _importPercussionTrackData(g,staff,isBody=false){
 const bars=[]
 let hitCount=0,sfxCount=0
 const beatWrittenStart=bt=>(bt.displayStart!=null&&bt.displayStart>=0?bt.displayStart:bt.playbackStart)
 const beatWrittenDur=bt=>(bt.displayDuration>0?bt.displayDuration:bt.playbackDuration)
 for(const segment of g.tickLookup.masterBars){
  if(bars.length>=5000)break
  const k=segment.masterBar.index,b=_masterBarFromSegment(segment)
  if(!b)continue
  const src=staff.bars[k]
  if(src){
   const firstVoice=src.voices.find(v=>v.beats.some(bt=>!bt.isEmpty&&!bt.isRest))||src.voices[0]
   const seen=new Set()
   for(const voice of src.voices){
    for(const beat of voice.beats){
     const x=clamp(Math.round(beatWrittenStart(beat)),0,b.len-1)
     const effDur=beatWrittenDur(beat)
     const tag=decodeScoreText(beat.text)
     const parsed=tag&&typeof parseGpBeatText==='function'?parseGpBeatText(tag):{userText:tag,sfxList:null}
     let emittedSfxAtX=false
     if(Array.isArray(parsed.sfxList)&&parsed.sfxList.length){
      b.sfx??=[]
      for(const entry of parsed.sfxList){
       const [sKind,sVel,sArg,sDur,explicitTick]=entry
       const sTick=Number.isInteger(explicitTick)?clamp(explicitTick,0,Math.max(0,b.len-1)):x
       b.sfx.push([sTick,sKind,sVel??80,sArg??0,sDur??0])
       if(sTick===x)emittedSfxAtX=true
       sfxCount++
      }
      b.sfx=typeof normalizeBarSfx==='function'?normalizeBarSfx(b.sfx,b.len):b.sfx
     }
     if(parsed.userText){b.annotations??={};b.annotations[x]=parsed.userText}
     if(Array.isArray(parsed.offsetAnnotations)&&parsed.offsetAnnotations.length){
      b.annotations??={}
      for(const [oaTick,oaTxt] of parsed.offsetAnnotations){
       const tk=clamp(Math.round(oaTick),0,Math.max(0,b.len-1))
       if(oaTxt)b.annotations[tk]=oaTxt
      }
     }
     let emittedHitAtX=false
     if(beat.notes.length){
      for(const note of beat.notes){
       const hit=companionHit(note.realValue,beat.dynamics,x)
       if(hit){
        const key=hit[0]+':'+hit[2]+':'+hit[3]+':'+hit[4]
        if(seen.has(key)){emittedHitAtX=true;continue}
        seen.add(key)
        b.hits??=[];b.hits.push(hit)
        emittedHitAtX=true
        hitCount++
       }else if(isBody){
        const key=x+':body'
        if(seen.has(key)){emittedHitAtX=true;continue}
        seen.add(key)
        b.hits??=[];b.hits.push([x,clamp(54+beat.dynamics*7,42,118),'body',0,1])
        emittedHitAtX=true
        hitCount++
       }
      }
     }
     if(voice===firstVoice&&effDur>0&&!beat.isEmpty){
      b.rhythm.push({x,len:Math.min(b.len-x,effDur),den:beat.duration>0?beat.duration:1,
       dots:beat.dots||0,tuplet:beat.tupletNumerator>1?beat.tupletNumerator:0,rest:beat.isRest||!(emittedHitAtX||emittedSfxAtX),tie:false})
     }
    }
   }
   if(b.hits)b.hits.sort((a,b)=>a[0]-b[0])
  }
  bars.push(b)
 }
 return {bars,hitCount,sfxCount}
}
function fromGP(score,staff,name,usePercussion=false){
 const a=editorSession.getAlphaTab(),midi=new a.midi.MidiFile(),g=new a.midi.MidiFileGenerator(score,new a.Settings(),new a.midi.AlphaSynthMidiFileHandler(midi))
 g.generate()
 const data=_importGuitarTrackData(score,g,staff,{mergeScrollCapo:true,inlineBody:true,inlineCompanions:usePercussion})
 if(!data.notes&&!data.sfxCount)throw Error('这条轨道没有可演奏的吉他音符，请换一轨。')
 const p=blank()
 p.title=(decodeScoreText(score.title)||decodeScoreText(name)||'未命名曲谱').slice(0,60)
 const trName=decodeScoreText(staff?.track?.name)
 if(trName&&p.tracks?.[0])p.tracks[0].name=trName.slice(0,60)
 p.tuning=Array.from(staff.tuning)
 p.capo=staff.capo||0
 p.base=p.bpm=score.tempo||100
 p.bars=data.bars
 if(data.tuningCarry?.length){
  p.tuningCarry=data.tuningCarry
  if(p.tracks?.[0])p.tracks[0].tuningCarry=data.tuningCarry
 }
 p.withBody=data.withBody
 if(data.pmBass)p.pmBass=true
 if(data.percussionSource)p.percussionSource=data.percussionSource
 syncActiveTrack(p)
 return validate(p)
}
function fromGPProject(score,opts={}){
 const {name='',staffIndices=null,mergeScrollCapo=true,includePercussion=true}=opts||{}
 const all=gpAllTracks(score)
 if(!all.length)throw Error('没有找到可导入的六弦吉他或打击乐轨道。')
 let selected=Array.isArray(staffIndices)&&staffIndices.length
  ?staffIndices.map(idx=>all[idx]).filter(Boolean)
  :all.slice()
 if(!includePercussion)selected=selected.filter(item=>item.kind!=='percussion')
 if(!selected.length)throw Error('所选轨道为空，请至少选择一条六弦吉他或打击乐轨道。')
 const a=editorSession.getAlphaTab(),midi=new a.midi.MidiFile(),g=new a.midi.MidiFileGenerator(score,new a.Settings(),new a.midi.AlphaSynthMidiFileHandler(midi))
 g.generate()
 const guitarEntries=selected.filter(item=>item.kind==='guitar')
 const percEntries=selected.filter(item=>item.kind==='percussion')
 const allowedGuitars=new Set(guitarEntries.map(item=>item.staff))
 const consumed=new Set()
 const tracks=[]
 const guitarTracks=[]
 const importedPercs=[]
 const externalPercHits=new Map()
 for(const item of percEntries){
  const data=_importPercussionTrackData(g,item.staff,item.isBody)
  if(!data.hitCount&&!data.sfxCount)continue
  importedPercs.push({item,data})
  for(const b of data.bars){
   if(!b.hits?.length)continue
   const k=(b.source||1)-1
   let arr=externalPercHits.get(k)
   if(!arr){arr=[];externalPercHits.set(k,arr)}
   for(const h of b.hits){
    const kind=_normGpHitKind(h,true)
    if(!arr.some(eh=>eh.x===h[0]&&eh.kind===kind))arr.push({x:h[0],kind})
   }
  }
 }
 for(const item of guitarEntries){
  if(consumed.has(item.staff))continue
  const data=_importGuitarTrackData(score,g,item.staff,{
   mergeScrollCapo,
   allowedSet:allowedGuitars,
   inlineBody:false,
   inlineCompanions:false,
   externalPercHits
  })
  for(const c of data.conts)consumed.add(c.staff)
  if(!data.notes&&!data.sfxCount)continue
  const tr=makeTrack('guitar',{
   id:'tr_'+(tracks.length+1),
   name:(decodeScoreText(item.name)||'原声吉他').slice(0,60),
   tuning:item.tuning,
   capo:item.capo,
   volume:85,
   pan:0,
   mute:item.isMute,
   solo:false,
   firstString:'wood228',
   withBody:data.withBody,
   pmBass:data.pmBass,
   hitVolume:74,
   color:TRACK_COLORS[tracks.length%TRACK_COLORS.length],
   bars:data.bars
  })
  if(data.tuningCarry?.length)tr.tuningCarry=data.tuningCarry
  tracks.push(tr)
  guitarTracks.push(tr)
 }
 // Gentle automatic stereo placement for 2+ acoustic guitars
 if(guitarTracks.length===2){
  guitarTracks[0].pan=-22
  guitarTracks[1].pan=22
 }else if(guitarTracks.length>=3){
  for(let i=0;i<guitarTracks.length;i++){
   guitarTracks[i].pan=Math.round(-28+56*i/(guitarTracks.length-1))
  }
 }
 for(const {item,data} of importedPercs){
  const tr=makeTrack('percussion',{
   id:'tr_'+(tracks.length+1),
   name:(decodeScoreText(item.name)||'琴体打击乐').slice(0,60),
   tuning:[...std],
   capo:0,
   volume:85,
   pan:0,
   mute:item.isMute,
   solo:false,
   firstString:'wood228',
   withBody:true,
   pmBass:true,
   hitVolume:74,
   color:TRACK_COLORS[tracks.length%TRACK_COLORS.length],
   bars:data.bars
  })
  if(data.tuningCarry?.length)tr.tuningCarry=data.tuningCarry
  tracks.push(tr)
 }
 if(!tracks.length)throw Error('所选轨道没有可演奏的吉他音符或打击乐，请换一轨。')
 const p=blank()
 p.title=(decodeScoreText(score.title)||decodeScoreText(name)||'未命名曲谱').slice(0,60)
 p.base=p.bpm=score.tempo||100
 p.tracks=tracks
 p.activeTrack=0
 if(tracks.some(tr=>tr.kind==='percussion'))p.percussionSource='GP'
 _mirrorTrackToTop(p,tracks[0])
 syncActiveTrack(p)
 return validate(p)
}

export {
 decodeScoreText, gpTracks, isBodyTrackName, _normGpHitKind, bodyTracks, gpAllTracks,
 octaveHarmonic, staffSpan, continuationStaves, fromGP, fromGPProject,
};
