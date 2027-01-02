import { decodeScoreText } from './import-gp.js';
import {
 VALID_BODY_PRESETS, ACOUSTICS_KEYS, normalizeAcoustics, isUniformCapo,
 normalizeTrackInstrument, ensureMultiTrack, toneDefaults, VALID_BAR_SFX_KINDS, ensureBarIds,
} from './model.js';

export function validate(p){
 const decode=s=>typeof decodeScoreText==='function'?decodeScoreText(s):s
 const num=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b,check=x=>{if(!x)throw Error('工程格式或数值有误，未替换当前曲谱。')}
 const FORBIDDEN_KEYS=new Set(['__proto__','constructor','prototype'])
 const VALID_STR_KEYS=new Set(['0','1','2','3','4','5'])
 const VALID_HIT_TONE_KEYS=new Set(['transient','low','resonance','decay'])
 const VALID_ACOUSTICS_PRESETS=new Set(typeof VALID_BODY_PRESETS!=='undefined'?VALID_BODY_PRESETS:['neutral','om-fingerstyle','dreadnought','parlor','warm-studio'])
 const VALID_ACOUSTICS_KEYS=new Set(typeof ACOUSTICS_KEYS!=='undefined'?ACOUSTICS_KEYS:['bodyWarmth','topBrightness','airResonance','stringCoupling'])
 const checkRawAcoustics=raw=>{
  if(raw===undefined||raw===null)return
  check(typeof raw==='object'&&!Array.isArray(raw))
  checkNoBadKeys(raw)
  for(const k of Object.getOwnPropertyNames(raw)){
   check(k==='bodyPreset'||VALID_ACOUSTICS_KEYS.has(k))
   const v=raw[k]
   if(k==='bodyPreset'){
    if(v!=null)check(typeof v==='string'&&VALID_ACOUSTICS_PRESETS.has(v))
   }else{
    if(v!=null)check(typeof v==='number'&&num(v,0,100))
   }
  }
 }
 const validateAcousticsField=obj=>{
  if(obj.acoustics===undefined||obj.acoustics===null){delete obj.acoustics;return}
  checkRawAcoustics(obj.acoustics)
  const norm=typeof normalizeAcoustics==='function'?normalizeAcoustics(obj.acoustics):null
  if(norm)obj.acoustics=norm
  else delete obj.acoustics
 }
 const checkNoBadKeys=(o,depth=0)=>{
  if(!o||typeof o!=='object')return
  check(depth<=8)
  for(const k of Object.getOwnPropertyNames(o)){
   check(!FORBIDDEN_KEYS.has(k))
   const v=o[k]
   if(v&&typeof v==='object')checkNoBadKeys(v,depth+1)
  }
 }
 const isCapoArray=a=>Array.isArray(a)&&a.length===6&&a.every(n=>Number.isInteger(n)&&num(n,0,14))
 const uniformCapo=a=>typeof isUniformCapo==='function'?isUniformCapo(a):a.every(v=>v===a[0])
 const validateCaposField=obj=>{
  if(obj.capos===undefined||obj.capos===null){delete obj.capos;return}
  check(isCapoArray(obj.capos))
  if(uniformCapo(obj.capos)){obj.capo=obj.capos[0];delete obj.capos}
  else{obj.capo=0;obj.capos=[...obj.capos]}
 }
 check(p&&typeof p==='object'&&(p.format==='genmu1'||p.format==='genmu2'))
 check(typeof p.title==='string'&&p.title.length<=200&&num(p.bpm,20,400)&&num(p.base,1,500)&&['tone','room','human'].every(k=>num(p[k],0,100)))
 if(p.scoreId!=null)check(typeof p.scoreId==='string'&&p.scoreId.length>0&&p.scoreId.length<=128&&!/[\x00-\x1f<>:"/\\|?*]/.test(p.scoreId))
 const syncNormObj=(dst,norm)=>{
  for(const k of Object.getOwnPropertyNames(dst)){
   if(!Object.prototype.hasOwnProperty.call(norm,k))delete dst[k]
  }
  for(const k of Object.getOwnPropertyNames(norm)){
   if(dst[k]!==norm[k])dst[k]=norm[k]
  }
 }
 if(p.instruments!==undefined&&p.instruments!==null){
  check(typeof p.instruments==='object'&&!Array.isArray(p.instruments))
  checkNoBadKeys(p.instruments)
  for(const ik of Object.getOwnPropertyNames(p.instruments)){
   check(ik.length>0&&ik.length<=128)
   const iv=p.instruments[ik]
   check(iv&&typeof iv==='object'&&!Array.isArray(iv))
   if(typeof normalizeTrackInstrument==='function'){
    const normIv=normalizeTrackInstrument(iv)
    if(normIv)syncNormObj(iv,normIv)
    else delete p.instruments[ik]
   }
  }
 }
 p.title=decode(p.title)
 check(p.title.length<=200)
 validateCaposField(p)
 checkRawAcoustics(p.acoustics)
 const checkRawBarIds=bars=>{
  if(!Array.isArray(bars))return
  for(const b of bars){
   if(b&&typeof b==='object'&&b.id!=null)check(typeof b.id==='string'&&b.id.length>0&&b.id.length<=64)
  }
 }
 if(!Array.isArray(p.tracks)){
  check(Array.isArray(p.tuning)&&p.tuning.length===6&&p.tuning.every(n=>Number.isInteger(n)&&num(n,15,95))&&num(p.capo,0,30))
  check(Array.isArray(p.bars)&&p.bars.length>0&&p.bars.length<=5000)
  checkRawBarIds(p.bars)
 }else{
  check(p.tracks.length>0&&p.tracks.length<=32)
  checkRawBarIds(p.bars)
  for(const tr of p.tracks){
   check(tr&&typeof tr==='object')
   if(tr.tuning!==undefined)check(Array.isArray(tr.tuning)&&tr.tuning.length===6&&tr.tuning.every(n=>Number.isInteger(n)&&num(n,15,95)))
   validateCaposField(tr)
   checkRawAcoustics(tr.acoustics)
   if(tr.capo!==undefined)check(num(tr.capo,0,30))
   if(tr.bars!==undefined){
    check(Array.isArray(tr.bars)&&tr.bars.length>0&&tr.bars.length<=5000)
    checkRawBarIds(tr.bars)
   }
  }
 }
 ensureMultiTrack(p)
 // Legacy saved projects keep their original clean playback.
 p.buzz??=0;check(num(p.buzz,0,100))
 for(let k of ['phrase','mutePressure','thumbLead','timeFeel']){p[k]??=toneDefaults[k];check(num(p[k],0,100))}
 p.flow??=72;check(num(p.flow,0,100))
 p.leadAccent??=toneDefaults.leadAccent;check(num(p.leadAccent,0,100))
 p.melody??=toneDefaults.melody;check(num(p.melody,0,100))
 p.pmLevel??=toneDefaults.pmLevel;check(num(p.pmLevel,0,100))
 p.backMute??=50;check(num(p.backMute,0,100))
 p.tapForce??=toneDefaults.tapForce;check(num(p.tapForce,0,100))
 p.amLevel??=toneDefaults.amLevel;check(num(p.amLevel,0,100))
 p.rub??=toneDefaults.rub;check(num(p.rub,0,100))
 if(p.hitVolume!=null)check(num(p.hitVolume,0,100))
 if(p.guard!=null)check(Array.isArray(p.guard)&&p.guard.length===6&&p.guard.every(g=>typeof g==='boolean'))
 if(p.firstString!=null)check(['wood228','classic','e16','six','hybrid','live227'].includes(p.firstString))
 function validateBar(b){
  check(b&&typeof b==='object'&&!Array.isArray(b)&&num(b.n,1,64)&&num(b.d,1,128)&&num(b.len,1,245760)&&typeof b.name==='string'&&Array.isArray(b.tempo)&&b.tempo.length<=128&&b.tempo.every(e=>Array.isArray(e)&&e.length>=2&&num(e[0],0,b.len)&&num(e[1],1,1000)))
  if(b.id!=null)check(typeof b.id==='string'&&b.id.length>0&&b.id.length<=64)
  b.name=decode(b.name)
  if(b.section!=null){
   check(typeof b.section==='string')
   b.section=decode(b.section)
   check(b.section.length<=80)
  }
  if(b.repeatStart!=null)check(typeof b.repeatStart==='boolean')
  if(b.repeatEnd!=null)check(num(b.repeatEnd,0,64))
  if(b.ending!=null)check(typeof b.ending==='string'&&b.ending.length<=40)
  if(b.capo===undefined||b.capo===null){
   delete b.capo
  }else if(Array.isArray(b.capo)){
   check(isCapoArray(b.capo))
   b.capo=uniformCapo(b.capo)?b.capo[0]:[...b.capo]
  }else{
   check(Number.isInteger(b.capo)&&num(b.capo,0,14))
  }
  if(b.capoChanges===undefined||b.capoChanges===null){
   delete b.capoChanges
  }else{
   check(Array.isArray(b.capoChanges)&&b.capoChanges.length<=32)
   b.capoChanges=b.capoChanges.map(entry=>{
    check(Array.isArray(entry)&&entry.length===2&&num(entry[0],0,b.len))
    const tx=Math.round(entry[0]),cs=entry[1]
    if(Array.isArray(cs)){
     check(isCapoArray(cs))
     return [tx,uniformCapo(cs)?cs[0]:[...cs]]
    }
    check(Number.isInteger(cs)&&num(cs,0,14))
    return [tx,cs]
   }).sort((a,c)=>a[0]-c[0])
   if(!b.capoChanges.length)delete b.capoChanges
  }
  if(b.tuningChanges===undefined||b.tuningChanges===null){
   delete b.tuningChanges
  }else{
   check(Array.isArray(b.tuningChanges)&&b.tuningChanges.length<=64)
   const dedup=new Map()
   for(const entry of b.tuningChanges){
    check(Array.isArray(entry)&&(entry.length===3||entry.length===4))
    check(num(entry[0],0,b.len-1)&&Number.isInteger(entry[1])&&num(entry[1],0,5)&&Number.isInteger(entry[2])&&num(entry[2],15,95))
    const ramp=entry.length>=4&&entry[3]!=null?entry[3]:0
    check(num(ramp,0,15360))
    const norm=[Math.round(entry[0]),entry[1],entry[2],Math.round(ramp)]
    dedup.set(`${norm[0]}:${norm[1]}`,norm)
   }
   b.tuningChanges=[...dedup.values()].sort((a,c)=>(a[0]-c[0])||(a[1]-c[1]))
   if(!b.tuningChanges.length)delete b.tuningChanges
  }
  if(b.sfx===undefined||b.sfx===null){
   delete b.sfx
  }else{
   check(Array.isArray(b.sfx)&&b.sfx.length<=512)
   const validSfxKinds=typeof VALID_BAR_SFX_KINDS!=='undefined'?VALID_BAR_SFX_KINDS:['golpe','brush','scrape','choke']
   const dedupSfx=new Map()
   for(const entry of b.sfx){
    check(Array.isArray(entry)&&entry.length>=2&&entry.length<=5)
    check(num(entry[0],0,b.len-1)&&typeof entry[1]==='string'&&validSfxKinds.includes(entry[1]))
    const tx=Math.round(entry[0]),kind=entry[1]
    const vel=entry.length>=3&&entry[2]!=null?entry[2]:80
    check(num(vel,1,127))
    const arg=entry.length>=4&&entry[3]!=null?entry[3]:0
    check(Number.isInteger(arg)&&(kind==='golpe'||kind==='scrape'?(arg===0||arg===1):arg===0))
    const dur=entry.length>=5&&entry[4]!=null?entry[4]:((kind==='brush'||kind==='scrape')?480:0)
    if(kind==='brush'||kind==='scrape')check(num(dur,60,15360))
    else check(num(dur,0,0))
    dedupSfx.set(`${tx}:${kind}`,[tx,kind,Math.round(vel),arg,Math.round(dur)])
   }
   b.sfx=[...dedupSfx.values()].sort((a,c)=>(a[0]-c[0])||(validSfxKinds.indexOf(a[1])-validSfxKinds.indexOf(c[1])))
   if(!b.sfx.length)delete b.sfx
  }
  if(b.rhythm)check(Array.isArray(b.rhythm)&&b.rhythm.length<8192&&b.rhythm.every(r=>num(r.x,0,b.len)&&num(r.len,0,Math.max(3840,b.len))&&num(r.den,1,512)&&num(r.dots,0,4)&&(r.tuplet==null||(Number.isInteger(r.tuplet)&&num(r.tuplet,0,32)))))
  if(b.hits){
   check(Array.isArray(b.hits)&&b.hits.length<2048)
   for(const h of b.hits){
    check(Array.isArray(h)&&h.length>=2&&h.length<=6)
    const [x,v,type='body',loc=0,contact=1]=h
    check(Number.isInteger(loc)&&num(loc,0,4)&&Number.isInteger(contact)&&num(contact,0,4)&&num(x,0,b.len)&&num(v,1,127)&&['body','slap','tap','pm'].includes(type))
    if(h.length===6){
     const rawTone=h[5]
     if(rawTone===undefined||rawTone===null){
      h.length=5
     }else{
      check(typeof rawTone==='object'&&!Array.isArray(rawTone))
      checkNoBadKeys(rawTone)
      const cleanTone={}
      let hasNonNeutral=false
      for(const tk of Object.getOwnPropertyNames(rawTone)){
       check(VALID_HIT_TONE_KEYS.has(tk))
       const tv=rawTone[tk]
       check(typeof tv==='number'&&num(tv,0,100))
       if(tv!==50){cleanTone[tk]=tv;hasNonNeutral=true}
      }
      if(hasNonNeutral)h[5]=cleanTone
      else h.length=5
     }
    }
   }
  }
  check(b.cols&&typeof b.cols==='object'&&!Array.isArray(b.cols))
  const colKeys=Object.getOwnPropertyNames(b.cols)
  check(colKeys.length<=2048)
  for(const x of colKeys){
   check(!FORBIDDEN_KEYS.has(x)&&/^\d+$/.test(x))
   const c=b.cols[x]
   check(c&&typeof c==='object'&&!Array.isArray(c))
   if(c.boardSlap!=null)check(typeof c.boardSlap==='boolean')
   if(c.autoPerc!==undefined)check(typeof c.autoPerc==='boolean'||(typeof c.autoPerc==='number'&&num(c.autoPerc,0,100)))
   if(c.returnStyle!=null)check(['light','normal'].includes(c.returnStyle))
   if(c.roll!=null)check(c.roll===2||c.roll===3||c.roll===4||c.roll===5)
   if(c.tambora!=null)check(typeof c.tambora==='boolean')
   if(c.catchBrush!=null)check(typeof c.catchBrush==='boolean')
   if(c.clearTop!=null)check(typeof c.clearTop==='boolean')
   if(c.rightTap!=null)check(typeof c.rightTap==='boolean')
   if(c.tapH!=null)check(typeof c.tapH==='boolean')
   if(c.neckVib!=null)check(typeof c.neckVib==='boolean')
   if(c.graceSlide!=null)check(typeof c.graceSlide==='boolean')
   if(c.glance!=null)check(typeof c.glance==='boolean')
   if(c.nearBridge!=null)check(typeof c.nearBridge==='boolean')
   if(c.muteHigh!=null)check(typeof c.muteHigh==='boolean')
   if(c.arpeggio!=null)check(c.arpeggio==='down'||c.arpeggio==='up')
   if(c.brushTicks!=null)check(num(c.brushTicks,0,4800))
   check(Number.isInteger(+x)&&num(+x,0,b.len-1)&&['pick','down','up','mute'].includes(c.mode)&&num(c.v,1,127)&&Array.isArray(c.f)&&c.f.length===6&&c.f.every(f=>f===null||Number.isInteger(f)&&num(f,0,36)))
   check(c.spread==null||num(c.spread,0,.5))
   if(c.fx!=null){
    check(typeof c.fx==='object'&&!Array.isArray(c.fx))
    for(const sk of Object.getOwnPropertyNames(c.fx)){
     check(!FORBIDDEN_KEYS.has(sk)&&VALID_STR_KEYS.has(sk))
     const fx=c.fx[sk]
     check(fx&&typeof fx==='object'&&!Array.isArray(fx))
     checkNoBadKeys(fx)
     for(let k of ['slide','accent','len'])check(fx[k]==null||num(fx[k],-100,10000000))
     if(fx.pitch!=null)check(num(fx.pitch,0,127))
     if(fx.capoShift!=null){
      check(Number.isInteger(fx.capoShift)&&fx.capoShift!==0&&num(fx.capoShift,-14,14))
      const isOpenHarmShift=fx.pitch!=null&&!fx.dead&&fx.harmonicType!==2&&!(fx.tapH&&fx.beforeTH?.fret!==0&&fx.harmonicType!==1&&fx.harmonicType!==4)
      check(isOpenHarmShift)
     }
     if(fx.verifyNode!=null)check(typeof fx.verifyNode==='boolean'&&(!fx.verifyNode||(fx.harmonicType===1&&num(fx.pitch,15,127)&&!fx.dead)))
     if(fx.travelMs!=null)check(num(fx.travelMs,0,650))
     if(fx.entry!=null)check(Number.isInteger(fx.entry)&&num(fx.entry,-3,3))
     if(fx.entryMs!=null)check(num(fx.entryMs,0,650))
     if(fx.slideLegato!=null)check(typeof fx.slideLegato==='boolean')
     if(fx.slide!=null)check(Number.isInteger(fx.slide)&&Math.abs(fx.slide)<=36)
     if(fx.buzzMode!=null)check(['auto','off','light','grit'].includes(fx.buzzMode))
     if(fx.nail!=null)check(num(fx.nail,0,100))
     if(fx.pluckPos!=null)check(num(fx.pluckPos,0,100))
     if(fx.releaseMs!=null)check(num(fx.releaseMs,8,350))
     if(fx.force!=null)check(num(fx.force,1,127))
     if(fx.finger!=null)check(Number.isInteger(fx.finger)&&num(fx.finger,0,4))
     if(fx.rhFinger!=null)check(Number.isInteger(fx.rhFinger)&&num(fx.rhFinger,0,4))
     if(fx.short!=null)check(typeof fx.short==='boolean')
     if(fx.rightTap!=null)check(typeof fx.rightTap==='boolean')
     if(fx.tapH!=null)check(typeof fx.tapH==='boolean')
     if(fx.wideVib!=null)check(typeof fx.wideVib==='boolean')
     if(fx.neckVib!=null)check(typeof fx.neckVib==='boolean')
     if(fx.tremolo!=null)check(fx.tremolo===1||fx.tremolo===2||fx.tremolo===3)
     if(fx.snap!=null){
      check(typeof fx.snap==='boolean')
      if(fx.snap){
       check(!fx.dead&&fx.pitch==null&&fx.harmonicType==null&&!fx.tapH&&!fx.tremolo&&fx.zone!=='nut'&&fx.zone!=='capo')
      }else delete fx.snap
     }
     if(fx.nailClick!=null){
      check(typeof fx.nailClick==='boolean')
      if(fx.nailClick)check(!fx.dead)
      else delete fx.nailClick
     }
     if(fx.zone!=null){
      check((fx.zone==='tasto'||fx.zone==='bridge'||fx.zone==='capo'||fx.zone==='nut')&&!fx.dead)
      if(fx.zone==='capo'||fx.zone==='nut'){
       check(c.mode!=='mute'&&fx.pitch==null&&fx.harmonicType==null&&!fx.tapH&&!fx.bend&&!fx.slide&&!fx.glideIn&&!fx.link&&!fx.snap&&!fx.mute&&!fx.tremolo)
      }
     }
     if(fx.touch!=null)check(Number.isInteger(fx.touch)&&num(fx.touch,0,36))
     if(fx.harmonicType===2&&c.f[+sk]!=null){
      const effTouch=fx.touch??(c.f[+sk]+12)
      check(Number.isInteger(effTouch)&&effTouch>c.f[+sk]&&num(effTouch,1,36))
     }
     if(fx.grace!=null){
      check(typeof fx.grace==='object'&&!Array.isArray(fx.grace))
      check(Number.isInteger(fx.grace.fret)&&num(fx.grace.fret,0,36))
      check(fx.grace.kind==null||['hp','slide','pluck'].includes(fx.grace.kind))
      check(fx.grace.durTicks==null||num(fx.grace.durTicks,30,480))
      check(fx.grace.placement==null||['beforeBeat','onBeat'].includes(fx.grace.placement))
     }
     if(fx.bend)check(Array.isArray(fx.bend)&&fx.bend.length<=200&&fx.bend.every(([t,v])=>num(t,0,1)&&num(v,-4800,4800)))
    }
   }
  }
  if(b.annotations!=null){
   check(typeof b.annotations==='object'&&!Array.isArray(b.annotations))
   const annKeys=Object.getOwnPropertyNames(b.annotations)
   check(annKeys.length<=512)
   for(const ak of annKeys){
    check(!FORBIDDEN_KEYS.has(ak)&&/^\d+$/.test(ak))
    const tx=Number(ak)
    check(Number.isInteger(tx)&&num(tx,0,b.len))
    const av=b.annotations[ak]
    check(typeof av==='string'&&av.length<=200)
   }
  }
  // GP records the first voice's rests even while another voice plays.
  // Preserve notation, but only a silent column can stop the entire instrument.
  if(b.stops!=null){
   check(Array.isArray(b.stops)&&b.stops.length<=2048&&b.stops.every(t=>num(t,0,b.len)))
   b.stops=b.stops.filter(x=>!b.cols[x]?.f.some(f=>f!=null))
  }
 }
 check(Array.isArray(p.tracks)&&p.tracks.length>0&&p.tracks.length<=32)
 check(Number.isInteger(p.activeTrack)&&p.activeTrack>=0&&p.activeTrack<p.tracks.length)
 for(const tr of p.tracks){
  check(tr&&typeof tr==='object')
  check(typeof tr.id==='string'&&tr.id.length>0&&tr.id.length<=64)
  check(typeof tr.name==='string')
  tr.name=decode(tr.name)
  check(tr.name.length<=80)
  check(tr.kind==='guitar'||tr.kind==='percussion')
  check(Array.isArray(tr.tuning)&&tr.tuning.length===6&&tr.tuning.every(n=>Number.isInteger(n)&&num(n,15,95)))
  if(tr.tuningCarry===undefined||tr.tuningCarry===null){
   delete tr.tuningCarry
  }else{
   check(Array.isArray(tr.tuningCarry)&&tr.tuningCarry.length<=6)
   for(const c of tr.tuningCarry){
    check(Array.isArray(c)&&c.length===4&&Number.isInteger(c[0])&&num(c[0],0,5)&&num(c[1],15,95)&&num(c[2],15,95)&&Number.isInteger(c[3])&&num(c[3],0,15360))
   }
  }
  validateCaposField(tr)
  check(num(tr.capo,0,30))
  check(num(tr.volume,0,100))
  check(num(tr.pan,-100,100))
  check(typeof tr.mute==='boolean'&&typeof tr.solo==='boolean')
  if(tr.withBody!=null)check(typeof tr.withBody==='boolean')
  if(tr.pmBass!=null)check(typeof tr.pmBass==='boolean')
  if(tr.hitVolume!=null)check(num(tr.hitVolume,0,100))
  if(tr.firstString!=null)check(['wood228','classic','e16','six','hybrid','live227'].includes(tr.firstString))
  if(tr.instrument!==undefined&&tr.instrument!==null){
   check(typeof tr.instrument==='object'&&!Array.isArray(tr.instrument))
   checkNoBadKeys(tr.instrument)
   if(tr.instrument.id!=null)check(typeof tr.instrument.id==='string'&&tr.instrument.id.length<=128)
   if(tr.instrument.hash!=null)check(typeof tr.instrument.hash==='string'&&tr.instrument.hash.length<=128)
   if(tr.instrument.name!=null)check(typeof tr.instrument.name==='string'&&tr.instrument.name.length<=200)
   if(tr.instrument.roomIr!=null){
    check(typeof tr.instrument.roomIr==='object'&&!Array.isArray(tr.instrument.roomIr))
    if(tr.instrument.roomIr.sendScale!=null)check(typeof tr.instrument.roomIr.sendScale==='number'&&num(tr.instrument.roomIr.sendScale,0,2))
   }
   if(tr.instrument.quarantined!=null){
    check(Array.isArray(tr.instrument.quarantined)&&tr.instrument.quarantined.length<=4096&&tr.instrument.quarantined.every(q=>typeof q==='string'&&q.length>0&&q.length<=64))
   }
   if(tr.instrument.userQuarantined!=null){
    check(Array.isArray(tr.instrument.userQuarantined)&&tr.instrument.userQuarantined.length<=4096&&tr.instrument.userQuarantined.every(q=>typeof q==='string'&&q.length>0&&q.length<=64))
   }
   if(typeof normalizeTrackInstrument==='function'){
    const normInst=normalizeTrackInstrument(tr.instrument)
    if(normInst)syncNormObj(tr.instrument,normInst)
    else delete tr.instrument
   }
  }
  validateAcousticsField(tr)
  if(tr.color!=null)check(typeof tr.color==='string'&&/^#[0-9a-fA-F]{3,8}$/.test(tr.color))
  check(Array.isArray(tr.bars)&&tr.bars.length>0&&tr.bars.length<=5000)
  for(const b of tr.bars)validateBar(b)
 }
 validateCaposField(p)
 validateAcousticsField(p)
 if(typeof ensureBarIds==='function')ensureBarIds(p)
 check(Array.isArray(p.tuning)&&p.tuning.length===6&&p.tuning.every(n=>Number.isInteger(n)&&num(n,15,95))&&num(p.capo,0,30))
 check(Array.isArray(p.bars)&&p.bars.length>0&&p.bars.length<=5000)
 return p
}
