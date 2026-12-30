// W3C MusicXML 4.0 Multi-Track TAB Exporter for Genmu.
// Enables lossless-intent interoperability with Guitar Pro 7/8, MuseScore 4,
// Dorico, Sibelius, TuxGuitar, Soundslice, and Flat.io.
// Supports multiple steel-string guitar tracks (exact tuning, capo, frets,
// strings, H/P, slides, harmonics, dead notes, vibrato, strums, repeats,
// tempo changes, fingerstyle annotations) and acoustic guitar body-percussion tracks.

(function(){
 const STEPS=['C','C','D','D','E','F','F','G','G','A','A','B']
 const ALTERS=[0,1,0,1,0,0,1,0,1,0,1,0]
 const TYPE_NAMES={1:'whole',2:'half',4:'quarter',8:'eighth',16:'16th',32:'32nd',64:'64th',128:'128th',256:'256th'}

 function escXml(s){
  return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
 }

 function midiToPitch(m){
  const n=Math.max(0,Math.min(127,Math.round(m)))
  const pc=n%12
  return {step:STEPS[pc],alter:ALTERS[pc],octave:Math.floor(n/12)-1}
 }

 function beatDurationSpec(len){
  const dur=Math.max(15,Math.round(len||480))
  const triplet=[160,320,640,1280].includes(dur)
  const base=triplet?Math.round(dur*1.5):dur
  const dens=[1,2,4,8,16,32,64]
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

 function barBeatTimeline(b){
  const ticks=new Set([0])
  for(const k of Object.keys(b.cols||{}))ticks.add(Number(k))
  for(const r of b.rhythm||[])if(r.x>=0&&r.x<b.len)ticks.add(r.x)
  for(const h of b.hits||[])if(h[0]>=0&&h[0]<b.len)ticks.add(h[0])
  const sorted=[...ticks].filter(t=>t>=0&&t<b.len).sort((a,c)=>a-c)
  const out=[]
  for(let j=0;j<sorted.length;j++){
   const x=sorted[j]
   const next=j+1<sorted.length?sorted[j+1]:b.len
   const r=b.rhythm?.find(k=>k.x===x)
   const len=Math.max(15,Math.min(next-x,r?.len||next-x))
   out.push({x,len,gap:Math.max(0,(next-x)-len),r,c:b.cols?.[x]||null,hit:b.hits?.find(h=>h[0]===x)||null})
  }
  return out
 }

 function percDisplay(type){
  if(type==='pm')return {step:'F',octave:4,midi:36,label:'PM'}
  if(type==='slap')return {step:'C',octave:5,midi:38,label:'拍弦'}
  if(type==='tap')return {step:'G',octave:5,midi:42,label:'敲板'}
  return {step:'A',octave:4,midi:45,label:'拍箱'}
 }

 function exportMusicXML(project){
  if(typeof syncActiveTrack==='function'&&project.tracks)syncActiveTrack(project)
  const tracks=collectTrackList(project)
  const masterBars=tracks[0]?.bars||project.bars||[]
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
   lines.push('  <part id="'+pid+'">')
   let prevN=-1,prevD=-1,prevDyn='',prevCapos=null
   let slideOpen=Array(6).fill(false)

   for(let i=0;i<bars.length;i++){
    const b=bars[i],mb=masterBars[i]||b
    const barCapos=isPerc?[0,0,0,0,0,0]:getBarCapos(tr,i)
    const uniformBarCapo=isUniform(barCapos)
    lines.push('    <measure number="'+(i+1)+'">')
    if(mb.repeatStart){
     lines.push('      <barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>')
    }
    if(mb.ending){
     lines.push('      <barline location="left"><ending number="'+escXml(mb.ending)+'" type="start"/></barline>')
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

    if(i===0&&ti===0){
     const bpm=Math.round(project.bpm||project.base||86)
     lines.push('      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>'+bpm+'</per-minute></metronome></direction-type><sound tempo="'+bpm+'"/></direction>')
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
     lines.push('      <direction placement="above"><direction-type><words font-weight="bold">'+escXml(b.name)+'</words></direction-type></direction>')
    }

    const timeline=barBeatTimeline(b)
    if(!timeline.length){
     lines.push('      <note><rest measure="yes"/><duration>'+Math.round(b.len)+'</duration><voice>1</voice></note>')
    }

    for(const item of timeline){
     const {x,len,gap,c,hit}=item
     const tempoAt=(mb.tempo||[]).find(([tx])=>tx===x)
     if(tempoAt&&ti===0){
      const tBpm=Math.round(tempoAt[1])
      lines.push('      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>'+tBpm+'</per-minute></metronome></direction-type><sound tempo="'+tBpm+'"/></direction>')
     }
     // Preserve fingerstyle gestures & annotations as standard MusicXML words
     const labels=[]
     const beatCapos=isPerc?[0,0,0,0,0,0]:getBarCapos(tr,i,x)
     if(!isPerc&&x>0&&!sameCapos(beatCapos,barCapos)){
      const midLbl=labelCapo(beatCapos,{en:true,isMidChange:true})
      if(midLbl&&!labels.includes(midLbl))labels.push(midLbl)
     }
     if(b.annotations?.[x])labels.push(b.annotations[x])
     if(c?.am&&!labels.some(t=>/AM/.test(t)))labels.push(c.mode==='down'?'AM↓':c.mode==='up'?'AM↑':'AM')
     if(c?.thumb&&!labels.some(t=>/TA|拇指/.test(t)))labels.push('T.A.')
     if(c?.boardSlap&&!labels.some(t=>/板拍|指板/.test(t)))labels.push('拍指板与面板')
     if(c?.roll&&!labels.some(t=>/轮扫/.test(t)))labels.push('小轮扫'+c.roll)
     if(c?.rightTap&&!labels.some(t=>/R\.H\.T/.test(t)))labels.push('R.H.T.')
     if(c?.returnStyle==='light'&&!labels.some(t=>/轻闷扫/.test(t)))labels.push('轻闷扫')
     if(hit&&!isPerc){
      const hLbl=hit[2]==='pm'?'PM':hit[2]==='slap'?'拍弦':hit[2]==='tap'?'敲板':'拍箱'
      if(!labels.includes(hLbl))labels.push(hLbl)
     }
     if(labels.length){
      lines.push('      <direction placement="above"><direction-type><words>'+escXml(labels.join(' · '))+'</words></direction-type></direction>')
     }

     const spec=beatDurationSpec(len)
     const timeMod=spec.triplet?'<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>':''
     const dotsXml='<dot/>'.repeat(spec.dots)

     if(isPerc){
      if(!hit){
       lines.push('      <note><rest/><duration>'+spec.dur+'</duration><voice>1</voice><type>'+spec.type+'</type>'+dotsXml+timeMod+'</note>')
      }else{
       const pd=percDisplay(hit[2]||'body')
       lines.push('      <note><unpitched><display-step>'+pd.step+'</display-step><display-octave>'+pd.octave+'</display-octave></unpitched><duration>'+spec.dur+'</duration><voice>1</voice><type>'+spec.type+'</type>'+dotsXml+timeMod+(hit[2]==='slap'?'<notehead>x</notehead>':'')+'</note>')
      }
     }else{
      const activeStrings=c?c.f.map((f,s)=>f!=null?s:-1).filter(s=>s>=0):[]
      if(!activeStrings.length){
       lines.push('      <note><rest/><duration>'+spec.dur+'</duration><voice>1</voice><type>'+spec.type+'</type>'+dotsXml+timeMod+'</note>')
      }else{
       const dm=dynamicMark(c.v||76)
       if(dm!==prevDyn){
        lines.push('      <direction placement="below"><direction-type><dynamics><'+dm+'/></dynamics></direction-type></direction>')
        prevDyn=dm
       }
       activeStrings.forEach((s,ni)=>{
        const f=c.f[s],fx=c.fx?.[s]||{}
        const midi=fx.pitch!=null?fx.pitch:(tuning[s]+beatCapos[s]+f)
        const pt=midiToPitch(midi)
        const tech=['<string>'+(s+1)+'</string>','<fret>'+f+'</fret>']
        const nots=[]
        if(fx.pitch!=null){
         tech.push('<harmonic>'+(fx.harmonicType===2?'<artificial/>':'<natural/>')+'</harmonic>')
        }
        if(fx.link==='hammer')tech.push('<hammer-on type="stop" number="1">H</hammer-on>')
        if(fx.link==='pull')tech.push('<pull-off type="stop" number="1">P</pull-off>')
        if(fx.link==='tap')tech.push('<tap/>')
        if(slideOpen[s]){
         nots.push('<slide type="stop" number="'+(s+1)+'"/>')
         slideOpen[s]=false
        }
        if(fx.slide&&!fx.exit){
         nots.push('<slide type="start" number="'+(s+1)+'"/>')
         slideOpen[s]=true
        }
        if(fx.vib||fx.neckVib)nots.push('<ornaments><wavy-line type="start"/></ornaments>')
        if(ni===0&&(c.mode==='down'||c.mode==='up')&&activeStrings.length>1){
         nots.push('<arpeggiate direction="'+(c.mode==='down'?'down':'up')+'"/>')
        }
        if(c.mode==='mute'||fx.mute)tech.push('<stopped/>')
        nots.unshift('<technical>'+tech.join('')+'</technical>')
        lines.push(
         '      <note>'+(ni>0?'<chord/>':'')+
         '<pitch><step>'+pt.step+'</step>'+(pt.alter?'<alter>'+pt.alter+'</alter>':'')+'<octave>'+pt.octave+'</octave></pitch>'+
         '<duration>'+spec.dur+'</duration><voice>1</voice><type>'+spec.type+'</type>'+dotsXml+timeMod+
         (fx.dead?'<notehead>x</notehead>':'')+
         '<notations>'+nots.join('')+'</notations></note>'
        )
       })
      }
     }
     if(gap>=15){
      const gs=beatDurationSpec(gap)
      lines.push('      <note><rest/><duration>'+gs.dur+'</duration><voice>1</voice><type>'+gs.type+'</type>'+'<dot/>'.repeat(gs.dots)+'</note>')
     }
    }

    if(mb.repeatEnd){
     lines.push('      <barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward" times="'+mb.repeatEnd+'"/></barline>')
    }
    if(mb.ending){
     lines.push('      <barline location="right"><ending number="'+escXml(mb.ending)+'" type="stop"/></barline>')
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

 if(typeof window!=='undefined'){
  window.exportMusicXML=exportMusicXML
  window.exportMusicXMLBlob=exportMusicXMLBlob
 }
 if(typeof globalThis!=='undefined'){
  globalThis.exportMusicXML=exportMusicXML
  globalThis.exportMusicXMLBlob=exportMusicXMLBlob
 }
})();
