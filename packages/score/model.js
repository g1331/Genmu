import { STD_TUNING, clamp, pitch, clone } from '../shared/utils.js';
import { writeBeat } from './rhythm.js';

const std=STD_TUNING,toneDefaults={melody:55,tone:62,human:60,room:37,rub:43,amLevel:52,tapForce:76,buzz:36,backMute:50,flow:72,leadAccent:62,pmLevel:33,phrase:68,mutePressure:46,thumbLead:58,timeFeel:64}
const TUNINGS={
 'Standard':[64,59,55,50,45,40],
 'Drop D':[64,59,55,50,45,38],
 'Drop C♯':[64,59,54,49,44,37],
 'Drop C':[64,59,55,50,45,36],
 'DADGAD':[62,57,55,50,45,38],
 'Open D':[62,57,54,50,45,38],
 'Open G':[62,59,55,50,43,38],
 'C G D G A D':[62,57,55,50,43,36],
 'Half-Step Down':[63,58,54,49,44,39]
}
const TRACK_COLORS=['#d97706','#0d9488','#2563eb','#9333ea','#e11d48','#4f46e5']
const CAPO_PRESETS=[
 {id:'none',name:'无变调夹',enName:'No Capo',desc:'全 6 弦开放',capos:[0,0,0,0,0,0]},
 {id:'cut_dropd',name:'Drop D 部分夹 (1–5弦 2品)',enName:'Drop-D Cut Capo (1-5 @2)',desc:'6 弦开放低音 E，1–5 弦夹 2 品',capos:[2,2,2,2,2,0]},
 {id:'spider_esus4',name:'Esus4 蜘蛛夹 (3–5弦 2品)',enName:'Esus4 Spider (3-5 @2)',desc:'3–5 弦夹 2 品，空弦和声呈 Esus4 色彩',capos:[0,0,2,2,2,0]},
 {id:'spider_bass',name:'低音蜘蛛夹 (4–6弦 2品)',enName:'Bass Spider (4-6 @2)',desc:'4–6 弦夹 2 品，高音 1–3 弦开放延音',capos:[0,0,0,2,2,2]},
 {id:'spider_treble',name:'高音蜘蛛夹 (1–3弦 2品)',enName:'Treble Spider (1-3 @2)',desc:'1–3 弦夹 2 品，低音 4–6 弦原调开放',capos:[2,2,2,0,0,0]},
 {id:'spider_dadgad',name:'DADGAD 蜘蛛夹 (2–4弦 2品)',enName:'DADGAD Spider (2-4 @2)',desc:'2–4 弦夹 2 品，外侧 1、5、6 弦开放共鸣',capos:[0,2,2,2,0,0]},
 {id:'spider_open_a',name:'开放和声蜘蛛夹 (2–5弦 2品)',enName:'Open Spider (2-5 @2)',desc:'2–5 弦夹 2 品，1 弦与 6 弦双 E 开放共鸣',capos:[0,2,2,2,2,0]}
]
function normalizeCapos(val,fallback=0){
 if(Array.isArray(val)&&val.length===6){
  return val.map(v=>clamp(Math.round(+v||0),0,14))
 }
 if(typeof val==='number'&&Number.isFinite(val)){
  const c=clamp(Math.round(val),0,14)
  return [c,c,c,c,c,c]
 }
 if(fallback!=null&&fallback!==val)return normalizeCapos(fallback,0)
 return [0,0,0,0,0,0]
}
function isUniformCapo(capos){
 if(!Array.isArray(capos)||capos.length!==6)return true
 const c=capos[0]
 for(let i=1;i<6;i++)if(capos[i]!==c)return false
 return true
}
function caposEqual(a,b){
 if(!Array.isArray(a)||!Array.isArray(b)||a.length!==6||b.length!==6)return false
 for(let i=0;i<6;i++)if(a[i]!==b[i])return false
 return true
}
function baseCaposOf(source){
 if(Array.isArray(source?.capos)&&source.capos.length===6)return normalizeCapos(source.capos,0)
 return normalizeCapos(source?.capo||0,0)
}
function effectiveCapoAt(source,barIdx=0,tick=null){
 let cur=baseCaposOf(source)
 const bars=source?.bars||[]
 const end=Math.min(Number.isFinite(barIdx)?Math.floor(barIdx):0,bars.length-1)
 for(let k=0;k<=end;k++){
  const b=bars[k]
  if(b?.capo!=null)cur=normalizeCapos(b.capo,cur)
  if(Array.isArray(b?.capoChanges)&&b.capoChanges.length){
   for(const [tx,cs] of b.capoChanges){
    if(k<end||(tick!=null&&tx<=tick)||(tick==null&&tx<=0))cur=normalizeCapos(cs,cur)
   }
  }
 }
 return cur
}
function capoSpecFromArray(capos){
 const arr=normalizeCapos(capos,0)
 return isUniformCapo(arr)?arr[0]:arr
}
function formatCapoLabel(capos,opts={}){
 const arr=normalizeCapos(capos,0)
 const en=!!opts.en,compact=!!opts.compact,isMidChange=!!opts.isMidChange,showNone=!!opts.showNone
 if(isUniformCapo(arr)){
  const c=arr[0]
  if(c===0){
   if(isMidChange)return en?'Capo Off':'撤夹'
   return showNone?(en?'No Capo':'无'):''
  }
  return 'Capo '+c
 }
 const dash=en?'-':'–'
 const fmtRanges=idxs=>{
  const sorted=[...idxs].sort((a,b)=>a-b).map(s=>s+1)
  const parts=[]
  let i=0
  while(i<sorted.length){
   let j=i
   while(j+1<sorted.length&&sorted[j+1]===sorted[j]+1)j++
   parts.push(i===j?String(sorted[i]):sorted[i]+dash+sorted[j])
   i=j+1
  }
  return parts.join(',')
 }
 const groupByFret=minThreshold=>{
  const map=new Map()
  for(let s=0;s<6;s++){
   const f=arr[s]
   if(f>minThreshold){
    if(!map.has(f))map.set(f,[])
    map.get(f).push(s)
   }
  }
  return [...map.entries()].sort((a,b)=>a[0]-b[0])
 }
 const minF=Math.min(...arr)
 if(minF>0){
  const hi=groupByFret(minF)
  if(hi.length===1){
   const [hiF,hiStrs]=hi[0],hiRanges=fmtRanges(hiStrs)
   return en?`C${minF} + Spider C${hiF} (${hiRanges})`:`C${minF} + 蜘蛛 C${hiF} (${hiRanges})`
  }
  return `C${minF} + `+hi.map(([f,strs])=>`C${f}(${fmtRanges(strs)})`).join(' + ')
 }
 const groups=groupByFret(0)
 if(groups.length===1){
  const [f,strs]=groups[0],ranges=fmtRanges(strs)
  if(compact)return en?`Spider C${f} (${ranges})`:`蜘蛛 C${f} (${ranges})`
  return en?`Spider Capo ${f} (str ${ranges})`:`蜘蛛夹 ${f}品 (${ranges}弦)`
 }
 return groups.map(([f,strs])=>`C${f}(${fmtRanges(strs)})`).join(' + ')
}
const HARMONIC_NODE_SEMITONES={12:12,7:19,19:19,5:24,24:24,4:28,9:28,16:28,3:31}
const NH_FRET_SEMITONES={12:12,7:19,19:19,5:24,24:24,4:28,9:28,16:28,3:31}
const VALID_STOPPED_HARM_DELTAS=new Set([12,19,24,28,31,34,36])
const VALID_PLUCK_ZONES=['tasto','bridge','capo','nut']
const VALID_BODY_PRESETS=['neutral','om-fingerstyle','dreadnought','parlor','warm-studio']
const ACOUSTICS_KEYS=['bodyWarmth','topBrightness','airResonance','stringCoupling']
const ACOUSTICS_DEFAULT=50
const BODY_PRESET_OFFSETS={
 neutral:{bodyWarmth:0,topBrightness:0,airResonance:0,stringCoupling:0,cavDb:0,boxDb:0,spruceDb:0,denasalDb:0,glareDb:0,toneDb:0},
 'om-fingerstyle':{bodyWarmth:-4,topBrightness:10,airResonance:6,stringCoupling:16,cavDb:-.3,boxDb:-.9,spruceDb:1.1,denasalDb:.9,glareDb:.65,toneDb:.6},
 dreadnought:{bodyWarmth:24,topBrightness:-6,airResonance:18,stringCoupling:12,cavDb:2.2,boxDb:-1.5,spruceDb:.6,denasalDb:-.4,glareDb:-.5,toneDb:-.4},
 parlor:{bodyWarmth:-12,topBrightness:6,airResonance:-14,stringCoupling:-8,cavDb:-1.6,boxDb:.7,spruceDb:1.6,denasalDb:.6,glareDb:.25,toneDb:-.2},
 'warm-studio':{bodyWarmth:16,topBrightness:-18,airResonance:10,stringCoupling:6,cavDb:1.3,boxDb:-.6,spruceDb:1.2,denasalDb:-.8,glareDb:-1.6,toneDb:-1.4}
}
function normalizeAcoustics(raw){
 if(raw==null||typeof raw!=='object'||Array.isArray(raw))return null
 const out={}
 let nonNeutral=false
 if(typeof raw.bodyPreset==='string'&&VALID_BODY_PRESETS.includes(raw.bodyPreset)&&raw.bodyPreset!=='neutral'){
  out.bodyPreset=raw.bodyPreset
  nonNeutral=true
 }
 for(const k of ACOUSTICS_KEYS){
  if(raw[k]==null)continue
  const n=Number(raw[k])
  if(!Number.isFinite(n))continue
  const v=clamp(Math.round(n),0,100)
  if(v!==ACOUSTICS_DEFAULT){out[k]=v;nonNeutral=true}
 }
 return nonNeutral?out:null
}
function acousticsValues(raw){
 const pick=k=>{
  const n=raw?.[k]
  return typeof n==='number'&&Number.isFinite(n)?clamp(Math.round(n),0,100):ACOUSTICS_DEFAULT
 }
 const bodyPreset=(typeof raw?.bodyPreset==='string'&&VALID_BODY_PRESETS.includes(raw.bodyPreset))?raw.bodyPreset:'neutral'
 return {
  bodyPreset,
  bodyWarmth:pick('bodyWarmth'),
  topBrightness:pick('topBrightness'),
  airResonance:pick('airResonance'),
  stringCoupling:pick('stringCoupling')
 }
}
function resolveEffectiveAcoustics(raw){
 const norm=normalizeAcoustics(raw)
 if(!norm){
  return {
   isNeutral:true,
   bodyPreset:'neutral',
   bodyWarmth:50,
   topBrightness:50,
   airResonance:50,
   stringCoupling:50,
   cavDb:0,
   boxDb:0,
   spruceDb:0,
   denasalDb:0,
   glareDb:0,
   toneDb:0,
   airScale:1,
   couplingScale:1
  }
 }
 const vals=acousticsValues(norm)
 const preset=BODY_PRESET_OFFSETS[vals.bodyPreset]||BODY_PRESET_OFFSETS.neutral
 const effWarmth=clamp(vals.bodyWarmth+preset.bodyWarmth,0,100)
 const effBright=clamp(vals.topBrightness+preset.topBrightness,0,100)
 const effAir=clamp(vals.airResonance+preset.airResonance,0,100)
 const effCoupling=clamp(vals.stringCoupling+preset.stringCoupling,0,100)
 const wDelta=(vals.bodyWarmth-50)/50
 const bDelta=(vals.topBrightness-50)/50
 const airScale=effAir<=50?(effAir/50):(1+.45*((effAir-50)/50))
 const couplingScale=effCoupling<=50?(effCoupling/50):(1+.75*((effCoupling-50)/50))
 return {
  isNeutral:false,
  bodyPreset:vals.bodyPreset,
  bodyWarmth:effWarmth,
  topBrightness:effBright,
  airResonance:effAir,
  stringCoupling:effCoupling,
  cavDb:clamp(preset.cavDb+wDelta*2.6,-4.5,4.5),
  boxDb:clamp(preset.boxDb+wDelta*-.9,-4.5,4.5),
  spruceDb:clamp(preset.spruceDb+wDelta*1.1-bDelta*.35,-4.5,4.5),
  denasalDb:clamp(preset.denasalDb+bDelta*.85,-4.5,4.5),
  glareDb:clamp(preset.glareDb+bDelta*2.4,-4.5,4.5),
  toneDb:clamp(preset.toneDb+bDelta*2.4,-4.5,4.5),
  airScale,
  couplingScale
 }
}
const VALID_BAR_SFX_KINDS=['golpe','brush','scrape','choke']
const RH_FINGER_LABELS=['p','i','m','a','c']
function normalizeRhFinger(val){
 if(val===null||val===undefined||val==='')return null
 if(typeof val==='number'){
  return Number.isInteger(val)&&val>=0&&val<=4?val:null
 }
 if(typeof val==='string'){
  const s=val.trim().toLowerCase()
  const idx=RH_FINGER_LABELS.indexOf(s)
  return idx>=0?idx:null
 }
 return null
}
function formatRhFinger(val){
 const n=normalizeRhFinger(val)
 return n!=null?RH_FINGER_LABELS[n]:null
}
const HIT_TONE_KEYS=['transient','low','resonance','decay']
const HIT_TONE_DEFAULT=50
function normalizeHitTone(raw){
 if(raw==null||typeof raw!=='object'||Array.isArray(raw))return null
 const out={}
 let nonNeutral=false
 for(const k of HIT_TONE_KEYS){
  if(raw[k]==null)continue
  const n=Number(raw[k])
  if(!Number.isFinite(n))continue
  const v=clamp(Math.round(n),0,100)
  if(v!==HIT_TONE_DEFAULT){out[k]=v;nonNeutral=true}
 }
 return nonNeutral?out:null
}
function hitToneValues(raw){
 const pick=k=>{
  const n=raw?.[k]
  return typeof n==='number'&&Number.isFinite(n)?clamp(Math.round(n),0,100):HIT_TONE_DEFAULT
 }
 return {transient:pick('transient'),low:pick('low'),resonance:pick('resonance'),decay:pick('decay')}
}
function columnAutoPercLevel(c){
 if(!c||c.autoPerc===undefined||c.autoPerc===null||c.autoPerc===true)return 1
 if(c.autoPerc===false)return 0
 if(typeof c.autoPerc==='number'&&Number.isFinite(c.autoPerc))return clamp(c.autoPerc,0,100)/100
 return 1
}
const BEHIND_NUT_CHIME_MIDI=[86,83,80,88,84,81]
function shortStringChimeMidi(s,openBaseMidi,effCapo,zone){
 const si=clamp(Math.round(Number(s)||0),0,5)
 if(zone==='nut')return BEHIND_NUT_CHIME_MIDI[si]
 if(zone==='capo'){
  const c=clamp(Math.round(Number(effCapo)||0),0,14)
  if(c<2)return BEHIND_NUT_CHIME_MIDI[si]
  const base=Number.isFinite(openBaseMidi)?openBaseMidi:std[si]
  return clamp(base-12*Math.log2(1-Math.pow(2,-c/12)),60,108)
 }
 return null
}
function normalizeBarSfx(rawList,barLen=3840){
 if(!Array.isArray(rawList)||!rawList.length)return []
 const maxTick=Math.max(0,Math.round(barLen)-1)
 const dedup=new Map()
 for(const entry of rawList){
  if(!Array.isArray(entry)||entry.length<2)continue
  const tx=Math.round(Number(entry[0]))
  const kind=String(entry[1]||'')
  if(!Number.isFinite(tx)||tx<0||tx>maxTick||!VALID_BAR_SFX_KINDS.includes(kind))continue
  const vel=entry[2]==null?80:clamp(Math.round(Number(entry[2])),1,127)
  if(!Number.isFinite(vel))continue
  let arg=entry[3]==null?0:Math.round(Number(entry[3]))
  if(kind==='golpe'||kind==='scrape')arg=arg===1?1:0
  else arg=0
  let dur=0
  if(kind==='brush'||kind==='scrape'){
   const rawDur=entry[4]==null?480:Math.round(Number(entry[4]))
   dur=clamp(Number.isFinite(rawDur)?rawDur:480,60,15360)
  }
  dedup.set(`${tx}:${kind}`,[tx,kind,vel,arg,dur])
 }
 return [...dedup.values()].sort((a,z)=>(a[0]-z[0])||(VALID_BAR_SFX_KINDS.indexOf(a[1])-VALID_BAR_SFX_KINDS.indexOf(z[1])))
}
function reconcileP2NoteFx(fx){
 if(!fx||typeof fx!=='object')return fx
 if(fx.snap===false)delete fx.snap
 if(fx.nailClick===false)delete fx.nailClick
 if(fx.zone==null||fx.zone===''||fx.zone==='normal')delete fx.zone
 if(fx.dead){
  delete fx.snap
  delete fx.nailClick
  delete fx.zone
  delete fx.rightTap
  return fx
 }
 if(fx.zone==='nut'||fx.zone==='capo'){
  delete fx.snap
  delete fx.mute
  delete fx.tremolo
  delete fx.bend
  delete fx.vib
  delete fx.wideVib
  delete fx.link
  delete fx.legato
  delete fx.slide
  delete fx.slideLegato
  delete fx.glideIn
  delete fx.exit
  delete fx.motion
  delete fx.travelMs
  delete fx.entry
  delete fx.entryMs
  delete fx.pitch
  delete fx.harmonicType
  delete fx.touch
  delete fx.verifyNode
  delete fx.tapH
  delete fx.rightTap
  delete fx.beforeTH
  delete fx.beforeAH
  delete fx.wasNatural
  delete fx.wasFrettedTH
  delete fx.capoShift
  return fx
 }
 if(fx.snap&&(fx.pitch!=null||fx.harmonicType!=null||fx.tapH||fx.tremolo)){
  delete fx.snap
 }
 return fx
}
function migrateColumnMuteForChimes(c,chimeStrings){
 if(!c||c.mode!=='mute')return c
 const skip=new Set(Array.isArray(chimeStrings)?chimeStrings:[])
 c.mode='pick'
 c.fx??={}
 for(let j=0;j<6;j++){
  if(c.f?.[j]==null)continue
  const f=c.fx[j]
  if(f?.dead||skip.has(j)||f?.zone==='capo'||f?.zone==='nut'){
   if(f)delete f.mute
  }else{
   c.fx[j]??={}
   c.fx[j].mute=true
  }
 }
 return c
}
function clearColumnChimesForMute(c){
 if(!c||!c.fx)return c
 for(let j=0;j<6;j++){
  const f=c.fx[j]
  if(f&&(f.zone==='capo'||f.zone==='nut'))delete f.zone
 }
 return c
}
function stoppedHarmonic(fx,openMidi,f){
 if(!fx||f==null||fx.pitch==null)return false
 if(fx.harmonicType===2)return true
 if(fx.harmonicType===4&&(fx.beforeTH?.fret===0||(Number.isFinite(fx.touch)&&Math.abs(fx.touch-f)<1)))return false
 if(fx.tapH&&f>0&&fx.harmonicType!==1){
  const delta=Math.round(fx.pitch-(openMidi+f))
  return VALID_STOPPED_HARM_DELTAS.has(delta)
 }
 return false
}
function harmonicNodeOffset(fx,fret,openMidiFallback=null){
 if(!fx||fret==null||fx.pitch==null)return null
 const isOpenTap=fx.harmonicType===4&&(fx.beforeTH?.fret===0||(Number.isFinite(fx.touch)&&Math.abs(fx.touch-fret)<1))
 const isStopped=!isOpenTap&&(fx.harmonicType===2||(fx.tapH&&fret>0&&fx.harmonicType!==1&&(fx.touch==null||fx.touch>fret)))
 if(isStopped){
  if(Number.isFinite(fx.touch)&&fx.touch>fret)return Math.round(fx.touch-fret)
  if(fx.harmonicType===2&&fx.touch==null)return 12
  if(openMidiFallback!=null){
   const d=Math.round(fx.pitch-(openMidiFallback+fret))
   if(d===12)return 12
   if(d===19)return 7
   if(d===24)return 5
   if(d===28)return 9
   if(d===31)return 3
  }
  return 12
 }
 if(Number.isFinite(fx.touch)&&fx.touch>0)return Math.round(fx.touch)
 return Math.round(fret)
}
function harmonicSemitonesAboveOpen(fx,fret,settledOpenFallback=null){
 if(!fx||fx.pitch==null||fret==null)return fret??0
 const isOpenTap=fx.harmonicType===4&&(fx.beforeTH?.fret===0||(Number.isFinite(fx.touch)&&Math.abs(fx.touch-fret)<1))
 const isStopped=!isOpenTap&&(fx.harmonicType===2||(fx.tapH&&fret>0&&fx.harmonicType!==1&&(fx.touch==null||fx.touch>fret)))
 if(isStopped){
  const off=harmonicNodeOffset(fx,fret,settledOpenFallback)
  const semi=HARMONIC_NODE_SEMITONES[off]
  if(semi!=null)return fret+semi
 }
 if((fx.harmonicType===1&&!fx.verifyNode)||isOpenTap||(!fx.harmonicType&&!fx.verifyNode&&fx.pitch!=null)){
  const nf=(Number.isFinite(fx.touch)&&fx.touch>0&&Math.abs(fx.touch-fret)<1)?Math.round(fx.touch):Math.round(fret)
  if(NH_FRET_SEMITONES[nf]!=null&&((fx.harmonicType===1&&!fx.verifyNode)||isOpenTap||settledOpenFallback==null||Math.abs((fx.pitch-settledOpenFallback)-NH_FRET_SEMITONES[nf])<=2.5)){
   return NH_FRET_SEMITONES[nf]
  }
 }
 return settledOpenFallback!=null?(fx.pitch-settledOpenFallback):12
}
function noteSoundingMidiAt(fx,fret,onsetOpen,settledOpen=onsetOpen){
 if(fret==null)return null
 const shift=Number.isFinite(fx?.capoShift)?fx.capoShift:0
 if(!fx||fx.pitch==null)return onsetOpen+shift+fret
 return onsetOpen+shift+harmonicSemitonesAboveOpen(fx,fret,settledOpen+shift)
}
function harmonicsCanSlide(aFx,aFret,aOpen,bFx,bFret,bOpen){
 const aHarm=aFx?.pitch!=null,bHarm=bFx?.pitch!=null
 if(!aHarm&&!bHarm)return true
 if(aHarm!==bHarm)return false
 if(!stoppedHarmonic(aFx,aOpen,aFret)||!stoppedHarmonic(bFx,bOpen,bFret))return false
 const oa=harmonicNodeOffset(aFx,aFret,aOpen)
 const ob=harmonicNodeOffset(bFx,bFret,bOpen)
 return oa!=null&&oa===ob
}
function baseTuningOf(source){
 if(Array.isArray(source?.tuning)&&source.tuning.length===6){
  return source.tuning.map((v,i)=>Number.isFinite(+v)?clamp(Math.round(+v),15,95):std[i])
 }
 return [...std]
}
function buildTuningTimeline(source,tm=null){
 const base=baseTuningOf(source)
 const bars=Array.isArray(source?.bars)?source.bars:[]
 const byStr=Array.from({length:6},()=>[])
 const active=Array(6).fill(null)
 const cur=[...base]
 let hasChanges=false
 const barStarts=[]
 let accTick=0
 for(let bi=0;bi<bars.length;bi++){
  barStarts.push(accTick)
  accTick+=(bars[bi]?.len>0?bars[bi].len:3840)
 }
 const tempoTicks=[]
 if(tm&&Array.isArray(tm.bars)){
  for(let bi=0;bi<Math.min(bars.length,tm.bars.length);bi++){
   const bt=tm.bars[bi],b=bars[bi]
   if(!Array.isArray(b?.tempo))continue
   for(const [tx] of b.tempo){
    const tk=bt.tick+Math.round(Number(tx)||0)
    if(tk>0)tempoTicks.push(tk)
   }
  }
  tempoTicks.sort((a,z)=>a-z)
 }
 const fillSecKnots=seg=>{
  if(!tm||typeof tm.at!=='function')return
  seg.startSec=tm.at(seg.startTick)
  seg.endSec=seg.endTick>seg.startTick?tm.at(seg.endTick):seg.startSec
  if(seg.endTick<=seg.startTick){
   seg.secKnots=[[seg.startSec,seg.toMidi]]
   return
  }
  const knots=[[seg.startSec,seg.fromMidi]]
  const span=seg.endTick-seg.startTick
  for(const tk of tempoTicks){
   if(tk<=seg.startTick)continue
   if(tk>=seg.endTick)break
   const frac=(tk-seg.startTick)/span
   knots.push([tm.at(tk),seg.fromMidi+(seg.toMidi-seg.fromMidi)*frac])
  }
  knots.push([seg.endSec,seg.toMidi])
  seg.secKnots=knots
 }
 // Seed optional fractional cross-bar ramp carry from sliceProject()
 if(Array.isArray(source?.tuningCarry)&&source.tuningCarry.length){
  for(const c of source.tuningCarry){
   if(!Array.isArray(c)||c.length<4)continue
   const s=Math.round(Number(c[0]))
   const fromMidi=clamp(Number(c[1]),15,95)
   const toMidi=clamp(Number(c[2]),15,95)
   const remTicks=clamp(Math.round(Number(c[3])||0),0,15360)
   if(s<0||s>5||!Number.isFinite(fromMidi)||!Number.isFinite(toMidi))continue
   const seg={startTick:0,endTick:remTicks,fromMidi,toMidi,isCarry:true}
   byStr[s].push(seg)
   active[s]=seg
   cur[s]=toMidi
   hasChanges=true
  }
 }
 for(let bi=0;bi<bars.length;bi++){
  const b=bars[bi]
  const barStart=tm&&tm.bars?.[bi]?tm.bars[bi].tick:barStarts[bi]
  if(!Array.isArray(b?.tuningChanges)||!b.tuningChanges.length)continue
  const sorted=b.tuningChanges.slice().sort((a,z)=>(a[0]-z[0])||(a[1]-z[1]))
  for(const entry of sorted){
   if(!Array.isArray(entry)||entry.length<3)continue
   const tx=Math.max(0,Math.round(Number(entry[0])||0))
   const s=Math.round(Number(entry[1]))
   const toMidi=clamp(Math.round(Number(entry[2])),15,95)
   const rampTicks=clamp(Math.round(Number(entry[3])||0),0,15360)
   if(s<0||s>5||!Number.isFinite(toMidi))continue
   const startTick=barStart+tx
   let fromMidi=cur[s]
   const prev=active[s]
   if(prev){
    if(startTick>=prev.endTick){
     fromMidi=prev.toMidi
    }else if(startTick>prev.startTick&&prev.endTick>prev.startTick){
     fromMidi=prev.fromMidi+(prev.toMidi-prev.fromMidi)*((startTick-prev.startTick)/(prev.endTick-prev.startTick))
     prev.endTick=startTick
     prev.toMidi=fromMidi
    }else{
     // Same startTick (e.g., bar-0 override replacing a carry or duplicate): replace prev cleanly
     fromMidi=prev.fromMidi
     byStr[s].pop()
    }
   }
   const seg={startTick,endTick:startTick+rampTicks,fromMidi,toMidi}
   byStr[s].push(seg)
   active[s]=seg
   cur[s]=toMidi
   hasChanges=true
  }
 }
 if(tm){
  for(let s=0;s<6;s++){
   for(const seg of byStr[s])fillSecKnots(seg)
  }
 }
 function openMidiAtTick(s,absTick,opts={}){
  const segs=byStr[s]
  if(!hasChanges||!segs.length)return base[s]
  const settled=!!opts.settled
  const excludeAt=!!opts.excludeAt
  if(excludeAt&&absTick===0){
   return segs[0].isCarry?segs[0].fromMidi:base[s]
  }
  // Binary search for the last segment matching startTick < absTick (excludeAt) or startTick <= absTick
  let lo=0,hi=segs.length-1,idx=-1
  while(lo<=hi){
   const mid=(lo+hi)>>1
   const st=segs[mid].startTick
   if(excludeAt?(st<absTick):(st<=absTick)){idx=mid;lo=mid+1}
   else hi=mid-1
  }
  if(idx<0)return base[s]
  const seg=segs[idx]
  if(seg.endTick<=seg.startTick)return seg.toMidi
  if(absTick>=seg.endTick)return seg.toMidi
  if(settled)return seg.toMidi
  if(absTick<=seg.startTick)return seg.fromMidi
  return seg.fromMidi+(seg.toMidi-seg.fromMidi)*((absTick-seg.startTick)/(seg.endTick-seg.startTick))
 }
 function activeRampAtTick(s,absTick){
  const segs=byStr[s]
  if(!hasChanges||!segs.length)return null
  let lo=0,hi=segs.length-1,idx=-1
  while(lo<=hi){
   const mid=(lo+hi)>>1
   if(segs[mid].startTick<=absTick){idx=mid;lo=mid+1}
   else hi=mid-1
  }
  if(idx<0)return null
  const seg=segs[idx]
  return (seg.endTick>seg.startTick&&absTick>=seg.startTick&&absTick<seg.endTick)?seg:null
 }
 function openMidiAtSec(s,sec){
  if(!hasChanges||!byStr[s].length||!tm)return base[s]
  let val=base[s]
  for(const seg of byStr[s]){
   if(sec<seg.startSec)break
   if(seg.endSec<=seg.startSec){
    val=seg.toMidi
   }else if(sec<=seg.startSec){
    val=seg.fromMidi
   }else if(sec>=seg.endSec){
    val=seg.toMidi
   }else{
    const knots=seg.secKnots
    if(knots&&knots.length>=2){
     let found=false
     for(let k=0;k<knots.length-1;k++){
      const [t0,m0]=knots[k],[t1,m1]=knots[k+1]
      if(sec<=t1||k===knots.length-2){
       val=t1>t0?(m0+(m1-m0)*clamp((sec-t0)/(t1-t0),0,1)):m1
       found=true
       break
      }
     }
     if(!found)val=seg.toMidi
    }else{
     val=seg.fromMidi+(seg.toMidi-seg.fromMidi)*((sec-seg.startSec)/(seg.endSec-seg.startSec))
    }
   }
  }
  return val
 }
 function pegDetuneForEvent(s,startSec,endSec,onsetBaseMidi){
  if(!hasChanges||!byStr[s].length||!tm)return null
  const hiSec=endSec+.28
  const times=new Set([startSec])
  let anyOverlap=false
  for(const seg of byStr[s]){
   if(seg.endSec<startSec-.0001)continue
   if(seg.startSec>hiSec)break
   anyOverlap=true
   if(seg.startSec>startSec&&seg.startSec<=hiSec){
    if(seg.endSec<=seg.startSec+.0005)times.add(Math.max(startSec,seg.startSec-.001))
    times.add(seg.startSec)
   }
   if(Array.isArray(seg.secKnots)){
    for(const [kt] of seg.secKnots){
     if(kt>startSec&&kt<=hiSec)times.add(kt)
    }
   }
   if(seg.endSec>startSec&&seg.endSec<=hiSec)times.add(seg.endSec)
  }
  if(!anyOverlap)return null
  times.add(hiSec)
  const sorted=[...times].sort((a,z)=>a-z)
  const pts=[]
  let maxAbs=0
  for(const ts of sorted){
   const m=openMidiAtSec(s,ts)
   const c=Math.round((m-onsetBaseMidi)*1000)/10
   if(Math.abs(c)>maxAbs)maxAbs=Math.abs(c)
   pts.push([Math.max(0,ts-startSec),c])
  }
  return maxAbs>=.5?pts:null
 }
 return {base,byStr,barStarts,hasChanges,openMidiAtTick,activeRampAtTick,openMidiAtSec,pegDetuneForEvent}
}
function _evalTuningStateAt(source,barIdx=0,tick=null,opts={}){
 const tl=opts.timeline||buildTuningTimeline(source)
 const bars=source?.bars||[]
 const end=Math.min(Number.isFinite(barIdx)?Math.max(0,Math.floor(barIdx)):0,Math.max(0,bars.length-1))
 const targetBarStart=tl.barStarts[end]||0
 const queryAbs=targetBarStart+(tick!=null&&Number.isFinite(tick)?tick:0)
 const exact=Array.from({length:6},(_,s)=>tl.openMidiAtTick(s,queryAbs,opts))
 const activeRamps=Array.from({length:6},(_,s)=>{
  const seg=tl.activeRampAtTick(s,queryAbs)
  return seg?{fromMidi:seg.fromMidi,toMidi:seg.toMidi,startAbs:seg.startTick,endAbs:seg.endTick}:null
 })
 return {exact,activeRamps,queryAbs}
}
function effectiveTuningAt(source,barIdx=0,tick=null,opts={}){
 const st=_evalTuningStateAt(source,barIdx,tick,opts)
 return opts.exact?st.exact:st.exact.map(v=>Math.round(v))
}
function snapshotSettledHarmonics(tr,strings=null){
 const bars=tr?.bars||[]
 const strSet=Array.isArray(strings)?new Set(strings):null
 const tl=buildTuningTimeline(tr)
 const snap=new Map()
 let runningCapo=baseCaposOf(tr)
 for(let bi=0;bi<bars.length;bi++){
  const b=bars[bi]
  if(b?.capo!=null)runningCapo=normalizeCapos(b.capo,runningCapo)
  const barCapo=runningCapo
  const hasCapoChanges=Array.isArray(b?.capoChanges)&&b.capoChanges.length>0
  if(hasCapoChanges){
   for(const [,cs] of b.capoChanges)runningCapo=normalizeCapos(cs,runningCapo)
  }
  if(!b?.cols)continue
  const barStart=tl.barStarts[bi]||0
  for(const [xk,col] of Object.entries(b.cols)){
   const cx=Number(xk)
   if(!col?.fx)continue
   const absTick=barStart+cx
   let capos=null
   for(let s=0;s<6;s++){
    if(strSet&&!strSet.has(s))continue
    const fx=col.fx[s]
    if(fx&&fx.pitch!=null){
     if(!capos){
      if(hasCapoChanges){
       capos=barCapo
       for(const [tx,cs] of b.capoChanges){
        if(tx<=cx)capos=normalizeCapos(cs,capos)
       }
      }else capos=barCapo
     }
     const shift=Number.isFinite(fx.capoShift)?Math.round(fx.capoShift):0
     snap.set(fx,{s,oldSettled:Math.round(tl.openMidiAtTick(s,absTick,{settled:true}))+(capos[s]||0)+shift})
    }
   }
  }
 }
 return snap
}
function reconcileTrackHarmonics(tr,snap=null,strings=null,opts=null){
 const bars=tr?.bars||[]
 const strSet=Array.isArray(strings)?new Set(strings):null
 const tl=buildTuningTimeline(tr)
 const hasSnap=snap instanceof Map
 const includeNewStructured=!!opts?.includeNewStructured
 let runningCapo=baseCaposOf(tr)
 for(let bi=0;bi<bars.length;bi++){
  const b=bars[bi]
  if(b?.capo!=null)runningCapo=normalizeCapos(b.capo,runningCapo)
  const barCapo=runningCapo
  const hasCapoChanges=Array.isArray(b?.capoChanges)&&b.capoChanges.length>0
  if(hasCapoChanges){
   for(const [,cs] of b.capoChanges)runningCapo=normalizeCapos(cs,runningCapo)
  }
  if(!b?.cols)continue
  const barStart=tl.barStarts[bi]||0
  for(const [xk,col] of Object.entries(b.cols)){
   const cx=Number(xk)
   if(!col?.fx)continue
   const absTick=barStart+cx
   let capos=null
   for(let s=0;s<6;s++){
    if(strSet&&!strSet.has(s))continue
    const fx=col.fx[s]
    const fret=col.f?.[s]
    if(!fx||fx.pitch==null||fret==null)continue
    const isStructured=(fx.harmonicType===1&&!fx.verifyNode)||fx.harmonicType===2||fx.harmonicType===4||(fx.tapH&&fret>0)
    if(hasSnap&&!snap.has(fx)){
     if(!includeNewStructured||!isStructured)continue
    }
    if(!capos){
     if(hasCapoChanges){
      capos=barCapo
      for(const [tx,cs] of b.capoChanges){
       if(tx<=cx)capos=normalizeCapos(cs,capos)
      }
     }else capos=barCapo
    }
    const shift=Number.isFinite(fx.capoShift)?Math.round(fx.capoShift):0
    const newSettledOpen=Math.round(tl.openMidiAtTick(s,absTick,{settled:true}))+(capos[s]||0)+shift
    if(hasSnap&&snap.has(fx)&&newSettledOpen===snap.get(fx).oldSettled)continue
    if(isStructured){
     const semi=harmonicSemitonesAboveOpen(fx,fret,newSettledOpen)
     fx.pitch=Math.round(newSettledOpen+semi)
    }else if(hasSnap&&snap.has(fx)){
     const delta=newSettledOpen-snap.get(fx).oldSettled
     if(delta!==0)fx.pitch+=delta
    }
   }
  }
 }
}
function reconcileSettledHarmonics(tr,snap){
 if(!snap)return
 if(snap instanceof Map){
  if(!snap.size)return
  reconcileTrackHarmonics(tr,snap)
  return
 }
 if(!Array.isArray(snap)||!snap.length)return
 const bars=tr?.bars||[]
 const tl=buildTuningTimeline(tr)
 for(const item of snap){
  const col=bars[item.bi]?.cols?.[item.cx]
  const fx=col?.fx?.[item.s]
  if(!fx||fx.pitch==null)continue
  const absTick=(tl.barStarts[item.bi]||0)+item.cx
  const newSettled=Math.round(tl.openMidiAtTick(item.s,absTick,{settled:true}))
  const delta=newSettled-item.oldSettled
  if(delta!==0)fx.pitch+=delta
 }
}
function formatTuningChangeLabel(entry,prevMidi=null,opts={}){
 if(!Array.isArray(entry)||entry.length<3)return ''
 const s=clamp(Math.round(Number(entry[1])||0),0,5)
 const targetMidi=clamp(Math.round(Number(entry[2])||std[s]),15,95)
 const rampTicks=Math.max(0,Math.round(Number(entry[3])||0))
 const strSym=['①','②','③','④','⑤','⑥'][s]
 const noteName=pitch(((targetMidi%12)+12)%12)+(Math.floor(targetMidi/12)-1)
 const arrow=rampTicks>0?(prevMidi!=null&&targetMidi>prevMidi?'↗':prevMidi!=null&&targetMidi<prevMidi?'↘':'↝'):'→'
 return strSym+arrow+noteName
}
function hasExplicitPerStringRightTap(c){
 if(!c||!Array.isArray(c.f)||!c.fx)return false
 for(let s=0;s<6;s++){
  if(c.f[s]==null)continue
  const fx=c.fx[s]
  if(!fx||fx.dead||fx.pitch!=null||fx.harmonicType!=null||fx.tapH)continue
  if(fx.rightTap===true)return true
 }
 return false
}
function isStringRightTap(c,s){
 if(!c||!Array.isArray(c.f)||s<0||s>5||c.f[s]==null)return false
 const fx=c.fx?.[s]
 if(fx?.dead||fx?.pitch!=null||fx?.harmonicType!=null||fx?.tapH)return false
 if(fx?.rightTap===false)return false
 if(hasExplicitPerStringRightTap(c))return fx?.rightTap===true
 return c.rightTap===true
}
function columnRightTapStrings(c){
 const out=[]
 if(!c||!Array.isArray(c.f))return out
 for(let s=0;s<6;s++)if(isStringRightTap(c,s))out.push(s)
 return out
}
function hasAnyRightTap(c){
 return columnRightTapStrings(c).length>0
}
function isWholeColumnRightTap(c){
 const rht=columnRightTapStrings(c)
 if(!rht.length)return false
 let activePitched=0
 for(let s=0;s<6;s++){
  if(c.f[s]!=null&&!c.fx?.[s]?.dead)activePitched++
 }
 return activePitched>0&&rht.length===activePitched
}
function migrateColumnRightTap(c,excludeString=-1){
 if(!c||!c.rightTap)return false
 const hadExplicit=hasExplicitPerStringRightTap(c)
 c.fx??={}
 if(!hadExplicit){
  for(let j=0;j<6;j++){
   if(j===excludeString||c.f?.[j]==null)continue
   const jFx=c.fx[j]
   if(jFx?.dead||jFx?.pitch!=null||jFx?.harmonicType!=null||jFx?.tapH||jFx?.rightTap===false)continue
   c.fx[j]??={}
   c.fx[j].rightTap=true
  }
 }
 delete c.rightTap
 return true
}
function hasExplicitPerStringTapH(c){
 if(!c||!Array.isArray(c.f)||!c.fx)return false
 for(let s=0;s<6;s++){
  if(c.f[s]!=null&&!c.fx[s]?.dead&&c.fx[s]?.tapH===true)return true
 }
 return false
}
function isStringTapH(c,s){
 if(!c||!Array.isArray(c.f)||s<0||s>5||c.f[s]==null)return false
 const fx=c.fx?.[s]
 if(fx?.dead||fx?.tapH===false)return false
 if(hasExplicitPerStringTapH(c))return fx?.tapH===true
 if(c.tapH!==true)return false
 return fx?.pitch!=null||fx?.harmonicType!=null
}
function hasAnyTapH(c){
 if(!c||!Array.isArray(c.f))return false
 for(let s=0;s<6;s++)if(isStringTapH(c,s))return true
 return false
}
if(typeof globalThis!=='undefined'){
 globalThis.HARMONIC_NODE_SEMITONES=HARMONIC_NODE_SEMITONES
 globalThis.NH_FRET_SEMITONES=NH_FRET_SEMITONES
 globalThis.stoppedHarmonic=stoppedHarmonic
 globalThis.harmonicNodeOffset=harmonicNodeOffset
 globalThis.harmonicSemitonesAboveOpen=harmonicSemitonesAboveOpen
 globalThis.noteSoundingMidiAt=noteSoundingMidiAt
 globalThis.harmonicsCanSlide=harmonicsCanSlide
 globalThis.baseTuningOf=baseTuningOf
 globalThis.buildTuningTimeline=buildTuningTimeline
 globalThis.reconcileTrackHarmonics=reconcileTrackHarmonics
 globalThis.effectiveTuningAt=effectiveTuningAt
 globalThis.snapshotSettledHarmonics=snapshotSettledHarmonics
 globalThis.reconcileSettledHarmonics=reconcileSettledHarmonics
 globalThis.formatTuningChangeLabel=formatTuningChangeLabel
 globalThis.hasExplicitPerStringRightTap=hasExplicitPerStringRightTap
 globalThis.isStringRightTap=isStringRightTap
 globalThis.columnRightTapStrings=columnRightTapStrings
 globalThis.hasAnyRightTap=hasAnyRightTap
 globalThis.isWholeColumnRightTap=isWholeColumnRightTap
 globalThis.migrateColumnRightTap=migrateColumnRightTap
 globalThis.hasExplicitPerStringTapH=hasExplicitPerStringTapH
 globalThis.isStringTapH=isStringTapH
 globalThis.hasAnyTapH=hasAnyTapH
 globalThis.HIT_TONE_KEYS=HIT_TONE_KEYS
 globalThis.HIT_TONE_DEFAULT=HIT_TONE_DEFAULT
 globalThis.normalizeHitTone=normalizeHitTone
 globalThis.hitToneValues=hitToneValues
 globalThis.columnAutoPercLevel=columnAutoPercLevel
 globalThis.RH_FINGER_LABELS=RH_FINGER_LABELS
 globalThis.normalizeRhFinger=normalizeRhFinger
 globalThis.formatRhFinger=formatRhFinger
 globalThis.VALID_PLUCK_ZONES=VALID_PLUCK_ZONES
 globalThis.VALID_BODY_PRESETS=VALID_BODY_PRESETS
 globalThis.ACOUSTICS_KEYS=ACOUSTICS_KEYS
 globalThis.ACOUSTICS_DEFAULT=ACOUSTICS_DEFAULT
 globalThis.normalizeAcoustics=normalizeAcoustics
 globalThis.acousticsValues=acousticsValues
 globalThis.resolveEffectiveAcoustics=resolveEffectiveAcoustics
}
const shapes={C:'x32010',Cmaj7:'x32000',Cadd9:'x32033','G/B':'x20033',G:'320033',G7:'320001',Am:'x02210',Am7:'x02010',Fmaj7:'xx3210',F:'133211',Dm:'xx0231',Dm7:'xx0211',D:'xx0232',Dsus4:'xx0233',Dsus2:'xx0230','D/F♯':'200232',Em:'022000',Em7:'022033',E:'022100',E7:'020100',A:'x02220',A7:'x02020',Asus2:'x02200',B7:'x21202',Bm:'x24432',Bm7:'x24232','B♭':'x13331','F♯m':'244222'}
const shape=name=>[...shapes[name]].reverse().map(v=>v==='x'?null:+v)
function tuningLabel(t){
 if(!Array.isArray(t)||t.length!==6)return 'Standard'
 const key=t.join(',')
 for(const [name,arr] of Object.entries(TUNINGS))if(arr.join(',')===key)return name
 return t.map(pitch).reverse().join(' ')
}
const ALLOWED_TRACK_INSTRUMENT_KEYS=new Set([
 'id','hash','name','version','engine','quarantined','userQuarantined',
 'roomIr','bodyEq','strings','overrides','selectionPolicy'
])
function normalizeTrackInstrument(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null
 const out={}
 if(typeof raw.id==='string'&&raw.id.trim())out.id=raw.id.trim().slice(0,128)
 if(typeof raw.hash==='string'&&raw.hash.trim())out.hash=raw.hash.trim().slice(0,128)
 if(typeof raw.name==='string'&&raw.name.trim())out.name=raw.name.trim().slice(0,200)
 if(typeof raw.version==='string'&&raw.version.trim())out.version=raw.version.trim().slice(0,64)
 if(typeof raw.engine==='string'&&raw.engine.trim())out.engine=raw.engine.trim().slice(0,64)
 for(const qKey of ['quarantined','userQuarantined']){
  if(Array.isArray(raw[qKey])){
   const cleaned=[]
   const seen=new Set()
   for(const item of raw[qKey]){
    if(typeof item==='string'&&item.length>0&&item.length<=64&&!seen.has(item)){
     seen.add(item)
     cleaned.push(item)
     if(cleaned.length>=4096)break
    }
   }
   if(cleaned.length)out[qKey]=cleaned
  }
 }
 // Bundled room IR PCM metadata (sampleRate/channels/frames/durationSec) is strictly read-only;
 // only safe bounded scalar sendScale and trusted asset id may be stored on a score profile.
 if(raw.roomIr&&typeof raw.roomIr==='object'&&!Array.isArray(raw.roomIr)){
  const irOut={}
  if(raw.roomIr.id==='room_wood228')irOut.id='room_wood228'
  if(raw.roomIr.sendScale!==undefined&&raw.roomIr.sendScale!==null){
   const sc=Number(raw.roomIr.sendScale)
   if(Number.isFinite(sc))irOut.sendScale=clamp(sc,0,2)
  }
  if(Object.keys(irOut).length)out.roomIr=irOut
 }
 for(const k of ['bodyEq','strings','overrides','selectionPolicy']){
  if(raw[k]!==undefined&&raw[k]!==null&&typeof raw[k]==='object')out[k]=clone(raw[k])
 }
 return Object.keys(out).length?out:null
}
const _BAR_ID_SEQ_RE=/^b([1-9]\d{0,11})$/
function _isValidBarId(id){
 return typeof id==='string'&&id.length>0&&id.length<=64
}
function _barIdSeqNum(id){
 if(!_isValidBarId(id))return 0
 const m=_BAR_ID_SEQ_RE.exec(id)
 return m?Number(m[1]):0
}
function _createBarIdAllocator(){
 const used=new Set()
 let maxNum=0
 const addId=id=>{
  if(!_isValidBarId(id))return
  used.add(id)
  const n=_barIdSeqNum(id)
  if(n>maxNum)maxNum=n
 }
 const addBars=list=>{
  if(!Array.isArray(list))return
  for(const b of list)addId(b?.id)
 }
 const addProject=barsOrProject=>{
  if(Array.isArray(barsOrProject)){
   addBars(barsOrProject)
  }else if(barsOrProject&&typeof barsOrProject==='object'){
   addBars(barsOrProject.bars)
   if(Array.isArray(barsOrProject.tracks)){
    for(const tr of barsOrProject.tracks)addBars(tr?.bars)
   }
  }
 }
 const next=()=>{
  let cand='b'+(++maxNum)
  while(used.has(cand))cand='b'+(++maxNum)
  used.add(cand)
  return cand
 }
 return {used,addId,addBars,addProject,next}
}
function nextBarId(barsOrProject){
 const alloc=_createBarIdAllocator()
 alloc.addProject(barsOrProject)
 return alloc.next()
}
function ensureBarIds(p){
 if(!p||typeof p!=='object')return p
 const master=Array.isArray(p.tracks)&&p.tracks.length
  ?(p.tracks[Number.isInteger(p.activeTrack)?clamp(p.activeTrack,0,p.tracks.length-1):0]?.bars||p.bars)
  :p.bars
 if(!Array.isArray(master))return p
 const alloc=_createBarIdAllocator()
 alloc.addBars(master)
 if(Array.isArray(p.tracks))for(const tr of p.tracks)alloc.addBars(tr?.bars)
 const seen=new Set()
 for(let i=0;i<master.length;i++){
  const b=master[i]
  if(!b||typeof b!=='object')continue
  if(_isValidBarId(b.id)&&!seen.has(b.id)){
   seen.add(b.id)
  }else{
   const cand=alloc.next()
   b.id=cand
   seen.add(cand)
  }
 }
 if(Array.isArray(p.tracks)){
  for(const tr of p.tracks){
   if(!Array.isArray(tr?.bars)||tr.bars===master)continue
   for(let i=0;i<Math.min(master.length,tr.bars.length);i++){
    if(tr.bars[i]&&master[i])tr.bars[i].id=master[i].id
   }
  }
 }
 return p
}
function bar(n=4,d=4,id=null){
 const b={n,d,len:n*3840/d,cols:{},name:'',tempo:[]}
 if(_isValidBarId(id))b.id=id
 return b
}
function column(mode='pick',v=76){return {mode,v,f:Array(6).fill(null)}}
let _trackSeq=0
function makeTrack(kind='guitar',opts={}){
 const k=kind==='percussion'?'percussion':'guitar'
 const en=opts.lang==='en'
 const seq=++_trackSeq
 let trackCapo=opts.capo??0,trackCapos
 if(Array.isArray(opts.capos)&&opts.capos.length===6){
  const arr=normalizeCapos(opts.capos,0)
  if(isUniformCapo(arr))trackCapo=arr[0]
  else{trackCapo=0;trackCapos=arr}
 }else if(Array.isArray(opts.capo)&&opts.capo.length===6){
  const arr=normalizeCapos(opts.capo,0)
  if(isUniformCapo(arr))trackCapo=arr[0]
  else{trackCapo=0;trackCapos=arr}
 }
 const tr={
  id:opts.id??('tr_'+seq),
  name:opts.name??(k==='percussion'?(en?'Body Percussion':'琴体打击乐'):(en?'Acoustic Guitar':'原声吉他')),
  kind:k,
  tuning:opts.tuning!==undefined?(Array.isArray(opts.tuning)?[...opts.tuning]:opts.tuning):[...std],
  capo:trackCapo,
  volume:opts.volume??85,
  pan:opts.pan??0,
  mute:opts.mute??false,
  solo:opts.solo??false,
  firstString:opts.firstString??'wood228',
  withBody:opts.withBody??(k==='percussion'),
  pmBass:opts.pmBass??false,
  hitVolume:opts.hitVolume??74,
  color:opts.color??TRACK_COLORS[(seq-1)%TRACK_COLORS.length],
  bars:opts.bars!==undefined?opts.bars:[bar()]
 }
 if(trackCapos)tr.capos=trackCapos
 const normAc=normalizeAcoustics(opts.acoustics)
 if(normAc)tr.acoustics=normAc
 const normInst=normalizeTrackInstrument(opts.instrument)
 if(normInst)tr.instrument=normInst
 return tr
}
const _trackBasePitch=new WeakMap()
function _mirrorTrackToTop(p,tr){
 p.bars=tr.bars
 p.tuning=tr.tuning
 if(Array.isArray(tr.tuning)&&tr.tuning.length===6){
  _trackBasePitch.set(tr,{tuning:baseTuningOf(tr),capos:baseCaposOf(tr)})
 }
 if(Array.isArray(tr.tuningCarry)&&tr.tuningCarry.length)p.tuningCarry=tr.tuningCarry.map(e=>[...e])
 else delete p.tuningCarry
 if(Array.isArray(tr.capos)&&tr.capos.length===6){
  const arr=normalizeCapos(tr.capos,0)
  if(isUniformCapo(arr)){
   tr.capo=arr[0]
   delete tr.capos
   p.capo=arr[0]
   delete p.capos
  }else{
   tr.capo=0
   tr.capos=arr
   p.capo=0
   p.capos=[...arr]
  }
 }else{
  delete tr.capos
  p.capo=tr.capo
  delete p.capos
 }
 p.firstString=tr.firstString??'wood228'
 p.withBody=tr.kind==='percussion'?true:!!tr.withBody
 p.pmBass=!!tr.pmBass
 p.hitVolume=tr.hitVolume??74
 const normAc=normalizeAcoustics(tr.acoustics)
 if(normAc){tr.acoustics=normAc;p.acoustics={...normAc}}
 else{delete tr.acoustics;delete p.acoustics}
 return p
}
function _syncMasterBarMeta(src,dst){
 if(_isValidBarId(src?.id))dst.id=src.id
 dst.n=src.n
 dst.d=src.d
 dst.len=src.len
 dst.tempo=Array.isArray(src.tempo)?src.tempo.map(t=>[t[0],t[1]]):[]
 if(src.section!=null&&src.section!=='')dst.section=src.section;else delete dst.section
 if(src.repeatStart)dst.repeatStart=true;else delete dst.repeatStart
 if(src.repeatEnd!=null)dst.repeatEnd=src.repeatEnd;else delete dst.repeatEnd
 if(src.ending!=null&&src.ending!=='')dst.ending=src.ending;else delete dst.ending
 if(dst.len>0){
  if(dst.cols)for(const x of Object.keys(dst.cols))if(+x>=dst.len)delete dst.cols[x]
  if(dst.annotations){
   for(const x of Object.keys(dst.annotations))if(+x>=dst.len)delete dst.annotations[x]
   if(!Object.keys(dst.annotations).length)delete dst.annotations
  }
  if(dst.hits)dst.hits=dst.hits.filter(h=>h[0]<dst.len)
  if(dst.stops)dst.stops=dst.stops.filter(t=>t<=dst.len)
  if(dst.rhythm)dst.rhythm=dst.rhythm.filter(r=>r.x<dst.len).map(r=>r.x+r.len>dst.len?{...r,len:dst.len-r.x}:r)
  if(dst.capoChanges){
   dst.capoChanges=dst.capoChanges.filter(([t])=>t<dst.len)
   if(!dst.capoChanges.length)delete dst.capoChanges
  }
  if(dst.tuningChanges){
   dst.tuningChanges=dst.tuningChanges.filter(([t])=>t<dst.len)
   if(!dst.tuningChanges.length)delete dst.tuningChanges
  }
  if(dst.sfx){
   dst.sfx=normalizeBarSfx(dst.sfx,dst.len)
   if(!dst.sfx.length)delete dst.sfx
  }
 }
 return dst
}
function activeTrackOf(p){
 if(!p)return null
 if(!Array.isArray(p.tracks)||!p.tracks.length)return p
 const idx=Number.isInteger(p.activeTrack)?clamp(p.activeTrack,0,p.tracks.length-1):0
 return p.tracks[idx]
}
function ensureMultiTrack(p,opts={}){
 if(!p||typeof p!=='object')return p
 p.format='genmu2'
 const en=opts?.lang==='en'
 if(!Array.isArray(p.tracks)||!p.tracks.length){
  const bars=p.bars!==undefined?p.bars:[bar()]
  const tuning=p.tuning!==undefined?p.tuning:[...std]
  const tr=makeTrack('guitar',{
   id:'tr_1',
   name:en?'Acoustic Guitar':'原声吉他',
   tuning,
   capo:p.capo??0,
   ...(Array.isArray(p.capos)?{capos:p.capos}:{}),
   volume:85,
   pan:0,
   mute:false,
   solo:false,
   firstString:p.firstString??'wood228',
   withBody:p.withBody??true,
   pmBass:p.pmBass??false,
   hitVolume:p.hitVolume??74,
   ...(p.acoustics!=null?{acoustics:p.acoustics}:{}),
   ...(p.instrument!=null?{instrument:p.instrument}:{}),
   color:TRACK_COLORS[0],
   bars
  })
  // Preserve direct reference so mutations to p.bars / p.tuning stay linked.
  tr.bars=bars
  tr.tuning=tuning
  p.tracks=[tr]
  p.activeTrack=0
  ensureBarIds(p)
  return _mirrorTrackToTop(p,tr)
 }
 p.activeTrack=Number.isInteger(p.activeTrack)?clamp(p.activeTrack,0,p.tracks.length-1):0
 p.tracks=p.tracks.map((t,i)=>{
  const isPerc=t?.kind==='percussion'
  const fb=i===p.activeTrack?p:null
  const out={
   ...t,
   id:t?.id??('tr_'+(i+1)),
   name:t?.name??(isPerc?(en?'Body Percussion':'琴体打击乐'):(i===0?(en?'Acoustic Guitar':'原声吉他'):((en?'Acoustic Guitar ':'原声吉他 ')+(i+1)))),
   kind:t?.kind??'guitar',
   tuning:t?.tuning!==undefined?t.tuning:(Array.isArray(fb?.tuning)?[...fb.tuning]:[...std]),
   capo:t?.capo??(isPerc?0:(fb?.capo??0)),
   volume:t?.volume??85,
   pan:t?.pan??0,
   mute:t?.mute??false,
   solo:t?.solo??false,
   firstString:t?.firstString??(fb?.firstString??'wood228'),
   withBody:t?.withBody??(isPerc?true:(fb?.withBody??false)),
   pmBass:t?.pmBass??(fb?.pmBass??false),
   hitVolume:t?.hitVolume??(fb?.hitVolume??74),
   color:t?.color??TRACK_COLORS[i%TRACK_COLORS.length],
   bars:t?.bars!==undefined?t.bars:[bar()],
   ...(Array.isArray(t?.tuningCarry)&&t.tuningCarry.length?{tuningCarry:t.tuningCarry.map(e=>[...e])}:{})
  }
  const trNormInst=t?.instrument!==undefined?normalizeTrackInstrument(t.instrument):null
  if(trNormInst)out.instrument=trNormInst
  else if(t?.instrument===null)delete out.instrument
  const trNormAc=t?.acoustics!==undefined?normalizeAcoustics(t.acoustics):(!isPerc&&fb?.acoustics!=null?normalizeAcoustics(fb.acoustics):null)
  if(trNormAc)out.acoustics=trNormAc
  else delete out.acoustics
  if(Array.isArray(t?.capos)&&t.capos.length===6){
   const arr=normalizeCapos(t.capos,0)
   if(isUniformCapo(arr)){out.capo=arr[0];delete out.capos}
   else{out.capo=0;out.capos=arr}
  }else if(isPerc){
   delete out.capos
  }else if(t?.capos===undefined&&Array.isArray(fb?.capos)&&fb.capos.length===6&&!t?.capo){
   const arr=normalizeCapos(fb.capos,0)
   if(isUniformCapo(arr)){out.capo=arr[0];delete out.capos}
   else{out.capo=0;out.capos=arr}
  }else{
   delete out.capos
  }
  return out
 })
 const tr=p.tracks[p.activeTrack]
 const topMissing=p.bars===undefined
 const pointingToOther=!topMissing&&p.tracks.some((t,i)=>i!==p.activeTrack&&t.bars===p.bars)
 if(!topMissing&&!pointingToOther){
  tr.bars=p.bars
  if(p.tuning!==undefined)tr.tuning=p.tuning
  if(Array.isArray(p.capos)&&p.capos.length===6){
   const arr=normalizeCapos(p.capos,0)
   if(isUniformCapo(arr)){tr.capo=arr[0];delete tr.capos}
   else{tr.capo=0;tr.capos=arr}
  }else if(p.capo!==undefined&&(p.capo!==0||!Array.isArray(tr.capos))){
   tr.capo=p.capo
   delete tr.capos
  }
  if(p.firstString!==undefined)tr.firstString=p.firstString
  if(p.withBody!==undefined)tr.withBody=tr.kind==='percussion'?true:p.withBody
  if(p.pmBass!==undefined)tr.pmBass=p.pmBass
  if(p.hitVolume!==undefined)tr.hitVolume=p.hitVolume
  if(p.acoustics!==undefined){
   const topNormAc=normalizeAcoustics(p.acoustics)
   if(topNormAc)tr.acoustics=topNormAc
   else delete tr.acoustics
  }
 }
 ensureBarIds(p)
 return _mirrorTrackToTop(p,tr)
}
function syncActiveTrack(p){
 if(!p||typeof p!=='object')return p
 if(!Array.isArray(p.tracks)||!p.tracks.length)return ensureMultiTrack(p)
 p.activeTrack=Number.isInteger(p.activeTrack)?clamp(p.activeTrack,0,p.tracks.length-1):0
 const tr=p.tracks[p.activeTrack]
 const cachedBase=_trackBasePitch.get(tr)
 const prevTuning=cachedBase?cachedBase.tuning:baseTuningOf(tr)
 const prevCapos=cachedBase?cachedBase.capos:baseCaposOf(tr)
 const nextTuning=(Array.isArray(p.tuning)&&p.tuning.length===6)
  ?p.tuning.map((v,i)=>Number.isFinite(+v)?clamp(Math.round(+v),15,95):std[i])
  :baseTuningOf(tr)
 const nextCapos=(Array.isArray(p.capos)&&p.capos.length===6)
  ?normalizeCapos(p.capos,0)
  :(p.capo!=null?normalizeCapos(p.capo,0):baseCaposOf(tr))
 const activePitchChanged=tr.kind!=='percussion'&&(nextTuning.some((v,i)=>v!==prevTuning[i])||!caposEqual(prevCapos,nextCapos))
 const prevSnapTrack=activePitchChanged?{...tr,tuning:prevTuning,capo:isUniformCapo(prevCapos)?prevCapos[0]:0,capos:isUniformCapo(prevCapos)?undefined:prevCapos}:null
 const activeSnap=prevSnapTrack?snapshotSettledHarmonics(prevSnapTrack):null
 if(Array.isArray(p.bars)&&p.bars.length)tr.bars=p.bars
 if(Array.isArray(p.tuning)&&p.tuning.length===6)tr.tuning=p.tuning
 if(Array.isArray(p.capos)&&p.capos.length===6){
  const arr=normalizeCapos(p.capos,0)
  if(isUniformCapo(arr)){tr.capo=arr[0];delete tr.capos}
  else{tr.capo=0;tr.capos=arr}
 }else{
  if(p.capo!=null)tr.capo=p.capo
  delete tr.capos
 }
 if(activePitchChanged){
  reconcileTrackHarmonics(tr,activeSnap||new Map(),null,{includeNewStructured:true})
 }else if(tr.kind!=='percussion'&&Array.isArray(tr.bars)&&tr.bars.some(b=>b?.cols&&Object.values(b.cols).some(c=>c?.fx&&Object.values(c.fx).some(fx=>fx&&fx.pitch!=null&&((fx.harmonicType===1&&!fx.verifyNode)||fx.harmonicType===2||fx.harmonicType===4||fx.tapH))))){
  reconcileTrackHarmonics(tr,new Map(),null,{includeNewStructured:true})
 }
 _trackBasePitch.set(tr,{tuning:nextTuning,capos:nextCapos})
 tr.firstString=p.firstString??'wood228'
 if(p.withBody!=null)tr.withBody=tr.kind==='percussion'?true:!!p.withBody
 if(p.pmBass!=null)tr.pmBass=!!p.pmBass
 if(p.hitVolume!=null)tr.hitVolume=p.hitVolume
 if(p.acoustics!==undefined){
  const syncNormAc=normalizeAcoustics(p.acoustics)
  if(syncNormAc)tr.acoustics=syncNormAc
  else delete tr.acoustics
 }
 const master=tr.bars
 ensureBarIds(p)
 for(let i=0;i<p.tracks.length;i++){
  const other=p.tracks[i]
  if(other===tr)continue
  if(!Array.isArray(other.bars))other.bars=[]
  const hadTuningState=other.bars.some(b=>b?.tuningChanges?.length||b?.capo!=null||b?.capoChanges?.length)||(Array.isArray(other.tuningCarry)&&other.tuningCarry.length>0)
  const harmSnap=hadTuningState?snapshotSettledHarmonics(other):null
  let structureChanged=other.bars.length!==master.length
  while(other.bars.length<master.length){
   const sb=master[other.bars.length]
   other.bars.push(_syncMasterBarMeta(sb,bar(sb.n,sb.d)))
  }
  if(other.bars.length>master.length)other.bars.length=master.length
  for(let k=0;k<master.length;k++){
   const ob=other.bars[k]
   const prevLen=ob?.len
   const prevTcCount=ob?.tuningChanges?.length||0
   const prevCcCount=ob?.capoChanges?.length||0
   _syncMasterBarMeta(master[k],ob)
   if(ob.len!==prevLen||(ob.tuningChanges?.length||0)!==prevTcCount||(ob.capoChanges?.length||0)!==prevCcCount)structureChanged=true
  }
  if(structureChanged&&harmSnap&&harmSnap.size)reconcileTrackHarmonics(other,harmSnap)
 }
 return _mirrorTrackToTop(p,tr)
}
function selectTrack(p,idx){
 ensureMultiTrack(p)
 syncActiveTrack(p)
 p.activeTrack=clamp(Math.round(idx),0,p.tracks.length-1)
 return _mirrorTrackToTop(p,p.tracks[p.activeTrack])
}
function addTrack(p,kind='guitar',opts={}){
 ensureMultiTrack(p)
 syncActiveTrack(p)
 const master=p.tracks[p.activeTrack].bars
 const k=kind==='percussion'?'percussion':'guitar'
 let idNum=p.tracks.length+1
 while(p.tracks.some(t=>t.id==='tr_'+idNum))idNum++
 const en=opts?.lang==='en'
 const sameCount=p.tracks.filter(t=>t.kind===k).length
 const defaultName=k==='percussion'
  ?(sameCount?((en?'Body Percussion ':'琴体打击乐 ')+(sameCount+1)):(en?'Body Percussion':'琴体打击乐'))
  :((en?'Acoustic Guitar ':'原声吉他 ')+(sameCount+1))
 const bars=Array.isArray(opts.bars)&&opts.bars.length===master.length
  ?opts.bars.map((ob,idx)=>_syncMasterBarMeta(master[idx],ob))
  :master.map(sb=>_syncMasterBarMeta(sb,bar(sb.n,sb.d)))
 const tr=makeTrack(k,{
  id:opts.id??('tr_'+idNum),
  name:opts.name??defaultName,
  tuning:opts.tuning??[...std],
  capo:opts.capo??0,
  ...(Array.isArray(opts.capos)?{capos:opts.capos}:{}),
  volume:opts.volume??85,
  pan:opts.pan??0,
  mute:opts.mute??false,
  solo:opts.solo??false,
  firstString:opts.firstString??(p.firstString??'wood228'),
  withBody:opts.withBody??(k==='percussion'),
  pmBass:opts.pmBass??false,
  hitVolume:opts.hitVolume??74,
  ...(opts.acoustics!=null?{acoustics:opts.acoustics}:{}),
  ...(opts.instrument!=null?{instrument:opts.instrument}:{}),
  color:opts.color??TRACK_COLORS[p.tracks.length%TRACK_COLORS.length],
  bars
 })
 tr.bars=bars
 p.tracks.push(tr)
 if(opts.select!==false)selectTrack(p,p.tracks.length-1)
 return tr
}
function removeTrack(p,idx){
 ensureMultiTrack(p)
 syncActiveTrack(p)
 if(p.tracks.length<=1)return false
 const i=clamp(Math.round(idx),0,p.tracks.length-1)
 p.tracks.splice(i,1)
 const next=p.activeTrack>=p.tracks.length?p.tracks.length-1:(p.activeTrack>i?p.activeTrack-1:p.activeTrack)
 p.activeTrack=next
 _mirrorTrackToTop(p,p.tracks[next])
 return true
}
function cloneMasterBarLayout(refBar,copyMeta=false){
 const nb=bar(refBar?.n||4,refBar?.d||4)
 if(refBar?.len>0)nb.len=refBar.len
 if(copyMeta&&refBar)_syncMasterBarMeta(refBar,nb)
 return nb
}
function clearTrackBarContent(b){
 if(!b||typeof b!=='object')return b
 b.cols={}
 b.name=''
 delete b.hits
 delete b.rhythm
 delete b.stops
 delete b.annotations
 delete b.capoChanges
 delete b.tuningChanges
 delete b.sfx
 return b
}
function replaceTrackBarContent(dst,src){
 if(!dst||typeof dst!=='object')return dst
 clearTrackBarContent(dst)
 if(!src||typeof src!=='object')return dst
 const c=clone(src)
 dst.cols=c.cols&&typeof c.cols==='object'?c.cols:{}
 dst.name=typeof c.name==='string'?c.name:''
 if(Array.isArray(c.hits)&&c.hits.length)dst.hits=c.hits
 if(Array.isArray(c.rhythm)&&c.rhythm.length)dst.rhythm=c.rhythm
 if(Array.isArray(c.stops))dst.stops=c.stops
 if(c.annotations&&typeof c.annotations==='object'&&Object.keys(c.annotations).length)dst.annotations=c.annotations
 if(Array.isArray(c.capoChanges)&&c.capoChanges.length)dst.capoChanges=c.capoChanges
 if(Array.isArray(c.tuningChanges)&&c.tuningChanges.length)dst.tuningChanges=c.tuningChanges
 if(Array.isArray(c.sfx)&&c.sfx.length)dst.sfx=c.sfx
 if(dst.len>0){
  for(const x of Object.keys(dst.cols))if(+x>=dst.len)delete dst.cols[x]
  if(dst.annotations){
   for(const x of Object.keys(dst.annotations))if(+x>=dst.len)delete dst.annotations[x]
   if(!Object.keys(dst.annotations).length)delete dst.annotations
  }
  if(dst.hits){
   dst.hits=dst.hits.filter(h=>h[0]<dst.len)
   if(!dst.hits.length)delete dst.hits
  }
  if(dst.stops){
   dst.stops=dst.stops.filter(t=>t<dst.len)
  }
  if(dst.rhythm){
   dst.rhythm=dst.rhythm.filter(r=>r.x<dst.len).map(r=>r.x+r.len>dst.len?{...r,len:dst.len-r.x}:r)
   if(!dst.rhythm.length)delete dst.rhythm
  }
  if(dst.capoChanges){
   dst.capoChanges=dst.capoChanges.filter(([t])=>t<dst.len)
   if(!dst.capoChanges.length)delete dst.capoChanges
  }
  if(dst.tuningChanges){
   dst.tuningChanges=dst.tuningChanges.filter(([t])=>t<dst.len)
   if(!dst.tuningChanges.length)delete dst.tuningChanges
  }
  if(dst.sfx){
   dst.sfx=normalizeBarSfx(dst.sfx,dst.len)
   if(!dst.sfx.length)delete dst.sfx
  }
 }
 return dst
}
function ensureBarCount(p,targetCount,refBar=null){
 ensureMultiTrack(p)
 syncActiveTrack(p)
 const goal=clamp(Math.round(targetCount),1,5000)
 const master=p.tracks[p.activeTrack].bars
 while(master.length<goal){
  const ref=refBar||master.at(-1)||bar()
  const newId=nextBarId(p)
  for(const tr of p.tracks){
   const nb=cloneMasterBarLayout(ref,false)
   nb.id=newId
   tr.bars.push(nb)
  }
 }
 _mirrorTrackToTop(p,p.tracks[p.activeTrack])
 return master.length
}
function spliceMasterBars(p,at,deleteCount=0,insertActiveBars=[],opts={}){
 ensureMultiTrack(p)
 syncActiveTrack(p)
 const activeIdx=p.activeTrack
 const len=p.tracks[activeIdx].bars.length
 const pos=clamp(Math.round(at),0,len)
 const del=clamp(Math.round(deleteCount||0),0,len-pos)
 const ins=Array.isArray(insertActiveBars)?insertActiveBars:[]
 if(len-del+ins.length>5000)return false
 const copyMeta=opts.copyMeta!==false
 const preserveDeleted=opts.preserveDeletedIds===true
 const reservedIds=new Set()
 const alloc=_createBarIdAllocator()
 for(const tr of p.tracks){
  for(let i=0;i<tr.bars.length;i++){
   const id=tr.bars[i]?.id
   if(_isValidBarId(id)){
    alloc.addId(id)
    if(!preserveDeleted||i<pos||i>=pos+del)reservedIds.add(id)
   }
  }
 }
 for(const sb of ins)alloc.addId(sb?.id)
 const batchIds=new Set()
 const slotIds=new Array(ins.length)
 for(let k=0;k<ins.length;k++){
  const cand=ins[k]?.id
  if(_isValidBarId(cand)&&!reservedIds.has(cand)&&!batchIds.has(cand)){
   slotIds[k]=cand
  }else{
   slotIds[k]=alloc.next()
  }
  batchIds.add(slotIds[k])
 }
 const fallbackBarId=(len-del+ins.length===0)?alloc.next():null
 for(let ti=0;ti<p.tracks.length;ti++){
  const tr=p.tracks[ti]
  let toInsert
  if(ti===activeIdx){
   toInsert=ins
  }else if(Array.isArray(opts.perTrackBars?.[ti])){
   toInsert=opts.perTrackBars[ti]
  }else{
   toInsert=ins.map(sb=>cloneMasterBarLayout(sb,copyMeta))
  }
  for(let k=0;k<toInsert.length;k++){
   if(toInsert[k]&&slotIds[k])toInsert[k].id=slotIds[k]
  }
  const hadPitchChanges=tr.bars.some(b=>b?.tuningChanges?.length||b?.capo!=null||b?.capoChanges?.length)||(Array.isArray(tr.tuningCarry)&&tr.tuningCarry.length>0)||(Array.isArray(toInsert)&&toInsert.some(b=>b?.tuningChanges?.length||b?.capo!=null||b?.capoChanges?.length))
  const harmSnap=hadPitchChanges?snapshotSettledHarmonics(tr):null
  tr.bars.splice(pos,del,...toInsert)
  if(!tr.bars.length)tr.bars.push(bar(4,4,fallbackBarId))
  if(hadPitchChanges)reconcileTrackHarmonics(tr,harmSnap,null,{includeNewStructured:true})
 }
 ensureBarIds(p)
 _mirrorTrackToTop(p,p.tracks[activeIdx])
 return true
}
function insertMasterBar(p,at,copy=false){
 ensureMultiTrack(p)
 syncActiveTrack(p)
 const len=p.tracks[p.activeTrack].bars.length
 if(len>=5000)return false
 const pos=clamp(Math.round(at),0,len)
 const refIdx=clamp(pos>0?pos-1:0,0,len-1)
 const refBar=p.tracks[p.activeTrack].bars[refIdx]
 const freshBarId=nextBarId(p)
 for(const tr of p.tracks){
  const src=tr.bars[refIdx]
  const hadPitchChanges=tr.bars.some(b=>b?.tuningChanges?.length||b?.capo!=null||b?.capoChanges?.length)||(Array.isArray(tr.tuningCarry)&&tr.tuningCarry.length>0)
  const harmSnap=hadPitchChanges?snapshotSettledHarmonics(tr):null
  const srcTl=copy&&src&&hadPitchChanges?buildTuningTimeline(tr):null
  const nb=copy&&src?clone(src):cloneMasterBarLayout(refBar,false)
  nb.id=freshBarId
  if(srcTl&&harmSnap&&nb?.cols){
   const srcStart=srcTl.barStarts[refIdx]||0
   for(const [xk,col] of Object.entries(nb.cols)){
    if(!col?.fx)continue
    const cx=Number(xk)
    const absT=srcStart+cx
    const srcCapos=effectiveCapoAt(tr,refIdx,cx)
    for(let s=0;s<6;s++){
     const fx=col.fx[s]
     if(fx&&fx.pitch!=null)harmSnap.set(fx,{s,oldSettled:Math.round(srcTl.openMidiAtTick(s,absT,{settled:true}))+(srcCapos[s]||0)})
    }
   }
  }
  tr.bars.splice(pos,0,nb)
  if(hadPitchChanges)reconcileTrackHarmonics(tr,harmSnap,null,{includeNewStructured:true})
 }
 _mirrorTrackToTop(p,p.tracks[p.activeTrack])
 return true
}
function deleteMasterBar(p,at){
 ensureMultiTrack(p)
 syncActiveTrack(p)
 const len=p.tracks[p.activeTrack].bars.length
 const pos=clamp(Math.round(at),0,len-1)
 return spliceMasterBars(p,pos,1,[])
}
function sliceProject(p,lo,hi){
 const copy=clone(p)
 ensureMultiTrack(copy)
 syncActiveTrack(copy)
 const total=copy.bars.length
 const a=clamp(Math.round(lo),0,total-1),z=clamp(Math.round(hi),a+1,total)
 let inherited=copy.base
 for(const b of copy.bars.slice(0,a))for(const [,v] of b.tempo||[])inherited=v
 for(const tr of copy.tracks){
  const inheritedCapo=effectiveCapoAt(tr,a,0)
  if(isUniformCapo(inheritedCapo)){tr.capo=inheritedCapo[0];delete tr.capos}
  else{tr.capo=0;tr.capos=inheritedCapo}
  const tl=buildTuningTimeline(tr)
  const queryAbs=tl.barStarts[a]||0
  const exactNow=Array.from({length:6},(_,s)=>tl.openMidiAtTick(s,queryAbs,{settled:false}))
  const exactIncoming=Array.from({length:6},(_,s)=>tl.openMidiAtTick(s,queryAbs,{settled:false,excludeAt:true}))
  tr.tuning=exactNow.map(v=>clamp(Math.round(v),15,95))
  tr.bars=tr.bars.slice(a,z)
  const carry=[]
  for(let s=0;s<6;s++){
   const hasTick0Override=Array.isArray(tr.bars[0]?.tuningChanges)&&tr.bars[0].tuningChanges.some(e=>Math.round(e[0])===0&&Math.round(e[1])===s)
   if(hasTick0Override){
    if(Math.abs(exactIncoming[s]-tr.tuning[s])>1e-6){
     carry.push([s,exactIncoming[s],exactIncoming[s],0])
    }
   }else{
    const seg=tl.activeRampAtTick(s,queryAbs)
    if(seg){
     carry.push([s,exactNow[s],seg.toMidi,Math.max(1,Math.round(seg.endTick-queryAbs))])
    }else if(Math.abs(exactNow[s]-tr.tuning[s])>1e-6){
     carry.push([s,exactNow[s],exactNow[s],0])
    }
   }
  }
  if(carry.length)tr.tuningCarry=carry
  else delete tr.tuningCarry
  if(!tr.bars[0].tempo.some(([x])=>x===0))tr.bars[0].tempo.unshift([0,inherited])
 }
 return _mirrorTrackToTop(copy,copy.tracks[copy.activeTrack])
}
function blank(opts={}){
 const en=opts?.lang==='en'
 return ensureMultiTrack({format:'genmu2',title:opts?.title??(en?'Untitled':'未命名曲谱'),bpm:86,base:86,tuning:[...std],capo:0,resonate:true,withBody:true,pmBass:false,hitVolume:74,bars:[bar()],...toneDefaults},opts)
}
function example(opts={}){
 const en=opts?.lang==='en'
 let p=blank(opts);p.title=en?'Twilight Breeze':'暮色里的风';p.bpm=p.base=88;p.bars=[]
 for(let [i,name] of ['Cmaj7','G/B','Am7','Fmaj7','Cadd9','G','Am7','Fmaj7','Dm7','G7','C'].entries()){
  let b=bar(),f=shape(name),bass=f.findLastIndex(v=>v!==null);b.name=name;p.bars.push(b)
  if(i<4||i===8){
   let lines=[[bass,0],[3],[2],[1],[0],[2],[1],[2]]
   if(i===2)lines[4]=[4,0]
   if(i===3||i===8)lines=[[3,0],[2],[1],[0],[1],[2],[0],[1]]
   lines.forEach((strings,j)=>{
    let c=b.cols[j*480]=column('pick',[85,56,63,69,81,55,72,59][j])
    for(let s of strings)c.f[s]=f[s]
    if(j===4&&i===0)c.f[0]=3
    if(j===4&&i===1)c.f[0]=2
    if(j===4&&i===2)c.f[0]=0
    if(j===6&&i===3)c.f[0]=1
   })
  }else if(i===10){b.cols[0]={...column('down',78),f,spread:.19,fx:{0:{len:3840}}}}
  else {
   const slots=[[0,'down',93,960],[2,'down',83,480],[3,'up',61,960],[5,'up',65,480],[6,'down',98,480],[7,'up',59,480]]
   for(let [j,m,v,dur] of slots){
    if(i===9&&j>=5)continue
    if(i===6&&j===2)m='mute'
    if(i===7&&j===7)continue
    if(i===5&&j===0)v=84
    if(i===7&&j===6){v=89;dur=960}
    if(i===9&&j===3)dur=2400
    let notes=f.map((v,s)=>m==='up'&&s>(j===3?2:3)?null:v)
    const firstS=notes.findIndex(n=>n!=null)
    b.cols[j*480]={...column(m,v),f:notes,fx:firstS>=0?{[firstS]:{len:dur}}:{}}
   }
  }
 }
 p.bars[4].hits=[[0,60],[960,51,'tap'],[1920,58],[2880,54,'slap']]
 p.bars[5].hits=[[0,59],[960,56,'tap'],[1920,60],[2880,50,'slap']]
 p.bars[6].hits=[[0,62],[960,66,'slap'],[1920,56],[2880,52,'tap']]
 p.bars[7].hits=[[0,62],[960,56,'tap'],[1920,54]]
 return syncActiveTrack(p)
}
function exampleDuo(opts={}){
 // 100% original royalty-free multi-track showcase (Key of C major, 86 BPM):
 // Track 0: Lead Fingerstyle Guitar (Capo 0, pan -20) — singable pentatonic/add9 melody with H-on & slides
 // Track 1: Companion Shimmer Guitar (Capo 5 exact C-key voicings, pan +24) — airy breathing swells
 // Track 2: Pure Acoustic Guitar Body Percussion (gentle PM kick + backbeat slap, pan 0)
 const p=blank(opts)
 const en=opts?.lang==='en'
 p.title=en?'Morning Light · Duo':'双吉他与琴箱 · 晨光'
 p.bpm=p.base=86

 function mkBeat(notes,v=74,mode='pick',extra={}){
  const c={...column(mode,v),fx:{},...extra}
  for(const [s,f,fx] of notes){
   c.f[s]=f
   if(fx)c.fx[s]={...fx}
  }
  return c
 }
 function buildBars(defs){
  return defs.map(d=>{
   const b=bar(4,4)
   b.name=d.name||''
   if(d.section)b.section=d.section
   d.cols.forEach(([tick,col],idx)=>{
    b.cols[tick]=col
    const nextTick=idx+1<d.cols.length?d.cols[idx+1][0]:b.len
    writeBeat(b,tick,nextTick-tick)
   })
   return b
  })
 }

 // Track 0: Lead Acoustic Fingerstyle (zero avoid-note clashes; smooth voice-leading & phrasing)
 const leadBars=buildBars([
  // Bar 1: Cadd9 — warm open sunlight motif (E4 · G4 | D4 C4->hD4)
  {name:'Cadd9',section:'A',cols:[
   [0,    mkBeat([[4,3,{len:1920}],[2,0,{len:960}],[0,0,{len:1440}]],82)],
   [480,  mkBeat([[3,2,{len:480}]],58)],
   [960,  mkBeat([[2,0,{len:480}]],62)],
   [1440, mkBeat([[0,3,{len:480}]],78)],
   [1920, mkBeat([[4,3,{len:1920}],[1,3,{len:960}]],80)],
   [2400, mkBeat([[2,0,{len:480}]],58)],
   [2880, mkBeat([[1,1,{len:480}]],74)],
   [3360, mkBeat([[1,3,{len:480,link:'hammer',legato:true}]],76)]
  ]},
  // Bar 2: G/B — lyrical resolution (D4 -> G4 -> D4 B3 | A3)
  {name:'G/B',cols:[
   [0,    mkBeat([[4,2,{len:1920}],[2,0,{len:960}],[1,3,{len:960}]],80)],
   [480,  mkBeat([[3,0,{len:480}]],56)],
   [960,  mkBeat([[0,3,{len:960}]],82)],
   [1440, mkBeat([[2,0,{len:480}]],58)],
   [1920, mkBeat([[4,2,{len:1920}],[1,3,{len:480}]],76)],
   [2400, mkBeat([[1,0,{len:480}]],72)],
   [2880, mkBeat([[2,2,{len:960}]],76)],
   [3360, mkBeat([[3,0,{len:480}]],56)]
  ]},
  // Bar 3: Am7 — tender ascent (C4 · D4 | E4 -> G4)
  {name:'Am7',cols:[
   [0,    mkBeat([[4,0,{len:1920}],[3,2,{len:960}],[1,1,{len:1440}]],80)],
   [480,  mkBeat([[2,0,{len:480}]],56)],
   [960,  mkBeat([[3,2,{len:480}]],58)],
   [1440, mkBeat([[1,3,{len:480,link:'hammer',legato:true}]],76)],
   [1920, mkBeat([[4,0,{len:1920}],[0,0,{len:960}]],82)],
   [2400, mkBeat([[2,0,{len:480}]],58)],
   [2880, mkBeat([[0,3,{len:960}]],80)],
   [3360, mkBeat([[1,1,{len:480}]],62)]
  ]},
  // Bar 4: Fmaj7 -> G6 — smooth breath back into Section B
  {name:'Fmaj7',cols:[
   [0,    mkBeat([[3,3,{len:1920}],[2,2,{len:960}],[0,0,{len:960}]],80)],
   [480,  mkBeat([[1,1,{len:480}]],64)],
   [960,  mkBeat([[2,2,{len:480}]],68)],
   [1440, mkBeat([[1,1,{len:480}]],70)],
   [1920, mkBeat([[5,3,{len:1920}],[2,0,{len:960}],[1,3,{len:960}]],82)],
   [2400, mkBeat([[3,0,{len:480}]],58)],
   [2880, mkBeat([[1,0,{len:960}]],74)],
   [3360, mkBeat([[2,0,{len:480}]],60)]
  ]},
  // Bar 5: Cadd9 (Section B) — bright climbing peak (G4 -> slide A4 -> G4 | E4 -> D4 E4)
  {name:'Cadd9',section:'B',cols:[
   [0,    mkBeat([[4,3,{len:1920}],[2,0,{len:960}],[0,3,{len:960,slide:2,slideLegato:true}]],84)],
   [480,  mkBeat([[3,2,{len:480}]],60)],
   [960,  mkBeat([[0,5,{len:480,glideIn:true}]],82)],
   [1440, mkBeat([[0,3,{len:480}]],78)],
   [1920, mkBeat([[4,3,{len:1920}],[0,0,{len:960}]],82)],
   [2400, mkBeat([[2,0,{len:480}]],60)],
   [2880, mkBeat([[1,3,{len:480}]],76)],
   [3360, mkBeat([[0,0,{len:480}]],78)]
  ]},
  // Bar 6: G/B — warm echo phrase (D4 · E4 | D4 -> B3)
  {name:'G/B',cols:[
   [0,    mkBeat([[4,2,{len:1920}],[3,0,{len:960}],[1,3,{len:1440}]],82)],
   [480,  mkBeat([[2,0,{len:480}]],58)],
   [960,  mkBeat([[3,0,{len:480}]],58)],
   [1440, mkBeat([[0,0,{len:480}]],78)],
   [1920, mkBeat([[4,2,{len:1920}],[1,3,{len:960}]],80)],
   [2400, mkBeat([[2,0,{len:480}]],58)],
   [2880, mkBeat([[1,0,{len:960}]],76)],
   [3360, mkBeat([[2,0,{len:480}]],56)]
  ]},
  // Bar 7: Am7 -> Fmaj7 — gentle cadential landing
  {name:'Am7',cols:[
   [0,    mkBeat([[4,0,{len:1920}],[3,2,{len:960}],[1,1,{len:960}]],80)],
   [480,  mkBeat([[2,0,{len:480}]],58)],
   [960,  mkBeat([[0,0,{len:480}]],78)],
   [1440, mkBeat([[1,3,{len:480}]],74)],
   [1920, mkBeat([[3,3,{len:1920}],[2,2,{len:960}],[1,1,{len:960}]],80)],
   [2400, mkBeat([[0,0,{len:480}]],72)],
   [2880, mkBeat([[1,3,{len:480}]],74)],
   [3360, mkBeat([[1,1,{len:480}]],68)]
  ]},
  // Bar 8: Cadd9 — sunlit rolled chord + 12th-fret natural harmonic chime (G4, B4, E5)
  {name:'Cadd9',cols:[
   [0,    mkBeat([[4,3,{len:3840}],[3,2,{len:1920}],[2,0,{len:1920}],[1,3,{len:1920}],[0,0,{len:1920}]],80,'down',{spread:.15})],
   [1920, mkBeat([
    [2,12,{len:1920,pitch:std[2]+12,touch:12,harmonicType:1}],
    [1,12,{len:1920,pitch:std[1]+12,touch:12,harmonicType:1}],
    [0,12,{len:1920,pitch:std[0]+12,touch:12,harmonicType:1}]
   ],72)]
  ]}
 ])
 p.bars=leadBars
 p.tracks[0].name=en?'Lead Acoustic Guitar':'主奏原声吉他'
 p.tracks[0].volume=88
 p.tracks[0].pan=-20
 p.tracks[0].withBody=false
 p.tracks[0].color=TRACK_COLORS[0]
 syncActiveTrack(p)

 // Track 1: Companion Guitar @ Capo 5 (open strings A4-E4-C4-G3-D3-A2)
 // Exact C-major voicings: Cadd9=G shape, G/B=D shape, Am7=Em7 shape, Fmaj7=Cmaj7 shape
 // Sparse, high-register breathing chords & chimes so both guitars interlock cleanly
 const compBars=leadBars.map((sb,i)=>{
  const b=_syncMasterBarMeta(sb,bar(sb.n,sb.d))
  b.name=sb.name
  const add=(tick,notes,v=58,mode='pick',extra={})=>{b.cols[tick]=mkBeat(notes,v,mode,extra)}
  if(i===0||i===4){
   // Cadd9 (G shape @ Capo 5: s3:0=G3, s2:0=C4, s1:3=G4, s0:3=C5)
   add(0,    [[3,0,{len:1920}],[2,0,{len:1920}],[1,3,{len:1920}]],58,'down',{spread:.09})
   add(1920, [[1,3,{len:960}],[0,3,{len:960}]],56)
   add(2880, [[2,0,{len:960}],[1,3,{len:960}]],52)
  }else if(i===1||i===5){
   // G/B (D shape @ Capo 5: s3:0=G3, s2:2=D4, s1:3=G4, s0:2=B4)
   add(0,    [[3,0,{len:1920}],[2,2,{len:1920}],[1,3,{len:1920}]],56,'down',{spread:.09})
   add(1920, [[1,3,{len:960}],[0,2,{len:960}]],56)
   add(2880, [[2,2,{len:960}]],50)
  }else if(i===2){
   // Am7 (Em7 shape @ Capo 5: s3:0=G3, s2:0=C4, s1:3=G4, s0:0=A4)
   add(0,    [[3,0,{len:1920}],[2,0,{len:1920}],[0,0,{len:1920}]],58,'down',{spread:.09})
   add(1920, [[2,0,{len:1920}],[1,3,{len:1920}],[0,0,{len:1920}]],56)
  }else if(i===3){
   // Fmaj7 (Cmaj7 shape @ Capo 5: s4:3=F3, s3:2=A3, s2:0=C4, s1:0=E4) -> G (D shape)
   add(0,    [[4,3,{len:1920}],[3,2,{len:1920}],[2,0,{len:1920}],[1,0,{len:1920}]],58,'down',{spread:.09})
   add(1920, [[3,0,{len:1920}],[2,2,{len:1920}],[1,3,{len:1920}],[0,2,{len:1920}]],58,'down',{spread:.09})
  }else if(i===6){
   // Am7 -> Fmaj7
   add(0,    [[3,0,{len:1920}],[2,0,{len:1920}],[0,0,{len:1920}]],58,'down',{spread:.09})
   add(1920, [[4,3,{len:1920}],[3,2,{len:1920}],[2,0,{len:1920}],[1,0,{len:1920}]],58,'down',{spread:.09})
  }else{
   // Bar 8: Gentle airy Cadd9 swell holding full bar
   add(0,    [[3,0,{len:3840}],[2,0,{len:3840}],[1,3,{len:3840}],[0,3,{len:3840}]],60,'down',{spread:.16})
  }
  return b
 })
 addTrack(p,'guitar',{name:en?'Companion Guitar · Capo 5':'伴奏吉他 · Capo 5',capo:5,volume:64,pan:24,withBody:false,color:TRACK_COLORS[1],bars:compBars,select:false})

 // Track 2: Pure acoustic guitar body percussion (tasteful, breathing acoustic groove)
 const percBars=leadBars.map((sb,i)=>{
  const b=_syncMasterBarMeta(sb,bar(sb.n,sb.d))
  if(i===0||i===1){
   // Intro A: soft warm palm kick only on 1 & 3
   b.hits=[[0,52,'pm',2,0],[1920,46,'pm',2,0]]
  }else if(i===2||i===3){
   // Add gentle backbeat finger-slap on 2 & 4
   b.hits=[[0,56,'pm',2,0],[960,46,'slap',3,1],[1920,52,'pm',2,0],[2880,48,'slap',3,1]]
  }else if(i<7){
   // Section B: light syncopated acoustic pocket (kick 1, slap 2, soft kick 3.5, slap 4)
   b.hits=[[0,60,'pm',2,0],[960,52,'slap',3,1],[2400,50,'pm',2,0],[2880,54,'slap',3,1]]
  }else{
   // Bar 8: single soft kick on 1, leave open space for harmonic tail
   b.hits=[[0,54,'pm',2,0]]
  }
  return b
 })
 addTrack(p,'percussion',{name:en?'Body Percussion':'琴体打击乐',volume:68,pan:0,withBody:true,pmBass:true,color:TRACK_COLORS[2],bars:percBars,select:false})
 selectTrack(p,0)
 return p
}

export {
 std, toneDefaults, TUNINGS, TRACK_COLORS, CAPO_PRESETS,
 normalizeCapos, isUniformCapo, caposEqual, baseCaposOf, effectiveCapoAt, capoSpecFromArray, formatCapoLabel,
 HARMONIC_NODE_SEMITONES, NH_FRET_SEMITONES, VALID_STOPPED_HARM_DELTAS, VALID_PLUCK_ZONES,
 VALID_BODY_PRESETS, ACOUSTICS_KEYS, ACOUSTICS_DEFAULT, BODY_PRESET_OFFSETS,
 normalizeAcoustics, acousticsValues, resolveEffectiveAcoustics,
 VALID_BAR_SFX_KINDS, RH_FINGER_LABELS, normalizeRhFinger, formatRhFinger,
 HIT_TONE_KEYS, HIT_TONE_DEFAULT, normalizeHitTone, hitToneValues, columnAutoPercLevel,
 BEHIND_NUT_CHIME_MIDI, shortStringChimeMidi, normalizeBarSfx, reconcileP2NoteFx,
 migrateColumnMuteForChimes, clearColumnChimesForMute, stoppedHarmonic, harmonicNodeOffset,
 harmonicSemitonesAboveOpen, noteSoundingMidiAt, harmonicsCanSlide,
 baseTuningOf, buildTuningTimeline, _evalTuningStateAt, effectiveTuningAt,
 snapshotSettledHarmonics, reconcileTrackHarmonics, reconcileSettledHarmonics, formatTuningChangeLabel,
 hasExplicitPerStringRightTap, isStringRightTap, columnRightTapStrings, hasAnyRightTap,
 isWholeColumnRightTap, migrateColumnRightTap, hasExplicitPerStringTapH, isStringTapH, hasAnyTapH,
 shapes, shape, tuningLabel, ALLOWED_TRACK_INSTRUMENT_KEYS, normalizeTrackInstrument,
 nextBarId, ensureBarIds, bar, column, makeTrack, _trackBasePitch, _mirrorTrackToTop, _syncMasterBarMeta,
 activeTrackOf, ensureMultiTrack, syncActiveTrack, selectTrack, addTrack, removeTrack,
 cloneMasterBarLayout, clearTrackBarContent, replaceTrackBarContent, ensureBarCount,
 spliceMasterBars, insertMasterBar, deleteMasterBar, sliceProject, blank, example, exampleDuo,
};
