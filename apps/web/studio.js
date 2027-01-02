// Arrangement coordinates follow actual score time, including tempo changes.
function edgeTime(i){return tm.bars[i]?.time??tm.time}
function syncRegion(){
 const total=project.bars.length,en=window.GenmuI18n?.getLang?.()==='en'
 $('barTotal').textContent='/ '+total
 for(const id of ['barIn','barOut','goBar'])$(id).max=total
 $('barIn').value=(region?.lo??pos.i)+1
 $('barOut').value=region?.hi??pos.i+1
 $('markRange').textContent=region?(en?'Clear Range':'清除选区'):(en?'Range':'选区')
 $('markRange').classList.toggle('on',!!region)
 $('regionHint').textContent=region
  ?(en?'Selected '+(region.hi-region.lo)+' bar(s) · '+(edgeTime(region.hi)-edgeTime(region.lo)).toFixed(2)+' s':'已选 '+(region.hi-region.lo)+' 小节　'+(edgeTime(region.hi)-edgeTime(region.lo)).toFixed(2)+' 秒')
  :(en?'Drag overview ribbon to select bars':'在全曲概览上拖动选择小节')
 $('exportMore').title=region?(en?'Export bars '+(region.lo+1)+'–'+region.hi:'导出第 '+(region.lo+1)+'–'+region.hi+' 小节'):(en?'Export current bar':'导出当前小节')
}
function setRegion(value){
 region=value;resumeLimit=0
 syncRegion();paintOverview()
}
function paintOverview(){
 const canvas=$('overview'),w=canvas.clientWidth,h=canvas.clientHeight
 if(!w||!h)return
 const d=devicePixelRatio||1
 canvas.width=w*d;canvas.height=h*d
 const c=canvas.getContext('2d')
 c.scale(d,d)
 const cs=getComputedStyle(document.documentElement)
 const bgCol=cs.getPropertyValue('--ui-input').trim()||'#121519'
 const isLight=document.documentElement.dataset.uiTheme==='light'
 const bandA=isLight?'#e2e8f0':'#252b31',bandB=isLight?'#edf2f7':'#2d343b'
 const txtCol=cs.getPropertyValue('--ui-text-secondary').trim()||'#c3cdd3'
 const barCol=cs.getPropertyValue('--ui-signal').trim()||'#78bcb2'
 const accCol=cs.getPropertyValue('--ui-accent').trim()||'#ffd192'
 const x=i=>Math.round(edgeTime(i)/tm.time*w)
 c.fillStyle=bgCol;c.fillRect(0,0,w,h)
 const available=Math.max(1,Math.floor(w/62))
 const stride=Math.max(1,Math.ceil(parts.length/available))
 c.font='600 11px "Segoe UI","Microsoft YaHei"'
 for(let j=0;j<parts.length;j+=stride){
  const part=parts[j],left=x(part.begin),right=x(parts[j+stride]?.begin??project.bars.length)
  c.fillStyle=j/stride%2?bandA:bandB;c.fillRect(left,0,right-left-1,19)
  c.fillStyle=txtCol
  const label=stride===1?part.label:(part.begin+1)+'–'+(parts[j+stride]?.begin??project.bars.length)
  if(right-left>34)c.fillText(label,left+6,13,right-left-10)
  c.fillStyle=isLight?'#00000012':'#ffffff12';c.fillRect(left,20,1,h-20)
 }
 const peaks=new Float32Array(Math.ceil(w/3)),hits=new Uint8Array(peaks.length)
 const allTracks=Array.isArray(project.tracks)&&project.tracks.length?project.tracks:[{bars:project.bars}]
 for(const tr of allTracks){
  if(tr.mute)continue
  const tbars=tr.bars||project.bars
  for(let [i,b] of tbars.entries()){
   if(!tm.bars[i])continue
   const bin=t=>Math.min(peaks.length-1,Math.floor(tm.at(tm.bars[i].tick+Number(t))/tm.time*w/3))
   for(let [t,col] of Object.entries(b.cols||{})){
    const j=bin(t),notes=col.f.filter(n=>n!=null).length
    if(notes)peaks[j]=Math.max(peaks[j],Math.min(1,col.v/132*(.67+notes*.14)))
   }
   for(let hit of b.hits||[])hits[bin(hit[0])]=1
  }
 }
 const l=region?x(region.lo):0,r=region?x(region.hi):0
 for(let j=0;j<peaks.length;j++){
  const level=Math.max(1,Math.round((h-24)*peaks[j]))
  c.fillStyle=j*3>=l&&j*3<r?accCol:barCol
  c.fillRect(j*3,h-level-3,2,level)
  if(hits[j]){c.fillStyle=accCol;c.fillRect(j*3,h-3,2,2)}
 }
 if(typeof inspectRhythm==='function'){
  const dangerCol=cs.getPropertyValue('--ui-danger').trim()||'#ef4444'
  c.fillStyle=dangerCol
  for(let i=0;i<project.bars.length;i++){
   const ri=inspectRhythm(project.bars[i])
   if(ri&&(ri.missing>1||ri.over>1||ri.collisions.length>0)){
    const bx=x(i),bw=Math.max(3,x(i+1)-bx)
    c.fillRect(bx,19,bw,3)
   }
  }
 }
 if(region){
  c.fillStyle=isLight?'rgba(201,116,22,0.16)':'#ffbd6e22';c.fillRect(l,0,r-l,h)
  c.strokeStyle=accCol;c.strokeRect(l+.5,.5,Math.max(1,r-l-1),h-1)
 }
}
function overviewBar(ev){
 const a=$('overview').getBoundingClientRect(),t=clamp((ev.clientX-a.left)/a.width,0,1)*tm.time
 return Math.max(0,tm.bars.findLastIndex(k=>k.time<=t))
}
function playRegion(){
 const {lo,hi}=region||{lo:pos.i,hi:pos.i+1}
 if(!region)setRegion({lo,hi})
 selectCell(lo,0,pos.s);start(edgeTime(lo),hi,lo)
}
function navigateBar(i){
 const target=clamp(i,0,project.bars.length-1)
 if(region&&(target<region.lo||target>=region.hi))setRegion(null)
 jump(target,0)
 if(window.ScoreCanvas?.scrollToBeat)window.ScoreCanvas.scrollToBeat(target,0,true)
}
function bindArrangement(){
 const canvas=$('overview')
 let anchor=null,moved=false
 function drag(ev){
  if(anchor==null)return
  const here=overviewBar(ev)
  if(here!==anchor||ev.shiftKey)moved=true
  if(moved)setRegion({lo:Math.min(here,anchor),hi:Math.max(here,anchor)+1})
 }
 canvas.onpointerdown=ev=>{
  if(ev.button!==0)return
  canvas.setPointerCapture(ev.pointerId)
  anchor=ev.shiftKey?(region?.lo??pos.i):overviewBar(ev);moved=false
 }
 canvas.onpointermove=drag
 canvas.onpointercancel=()=>{anchor=null}
 canvas.onpointerup=ev=>{
  if(anchor==null)return
  drag(ev)
  if(moved)selectCell(region.lo,0,pos.s)
  else {setRegion(null);navigateBar(anchor)}
  anchor=null
 }
 canvas.onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight'].includes(e.key))return
  e.preventDefault()
  const target=clamp(pos.i+(e.key==='ArrowLeft'?-1:1),0,project.bars.length-1)
  if(e.shiftKey){
   const fixed=region?(pos.i===region.lo?region.hi-1:region.lo):pos.i
   setRegion({lo:Math.min(fixed,target),hi:Math.max(fixed,target)+1})
  }else setRegion(null)
  navigateBar(target)
 }
 new ResizeObserver(paintOverview).observe(canvas)
 $('goBar').onchange=()=>{navigateBar(Math.round(+$('goBar').value)-1);$('goBar').value=pos.i+1}
 $('sectionPicker').onchange=e=>{setRegion(null);navigateBar(+e.target.value);e.target.blur()}
 $('markRange').onclick=()=>setRegion(region?null:{lo:pos.i,hi:pos.i+1})
 for(const id of ['barIn','barOut'])$(id).onchange=()=>{
  const read=k=>clamp(Math.round(+$(k).value),1,project.bars.length)
  let lo=read('barIn'),hi=read('barOut')
  if(lo>hi){if(id==='barIn')hi=lo;else lo=hi}
  setRegion({lo:lo-1,hi})
  selectCell(lo-1,0,pos.s)
 }
 $('playRange').onclick=playRegion
}
function inspectNote(f,m,c){
 const b=current(),unit=3840/b.d,en=window.GenmuI18n?.getLang?.()==='en'
 $('counter').textContent=String(pos.i+1).padStart(3,'0')+'.'+pad(1+Math.floor(pos.x/unit))+'.'+String(pos.x%unit).padStart(3,'0')
 if(document.activeElement!==$('goBar'))$('goBar').value=pos.i+1
 if(!region)for(const id of ['barIn','barOut'])if(document.activeElement!==$(id))$(id).value=pos.i+1
 $('noteName').textContent=f==null?(en?'Empty':'空格'):c.fx?.[pos.s]?.dead?'×':pitch(m)+(Math.floor(m/12)-1)
 $('notePos').textContent=en?('Str '+(pos.s+1)+(f==null?'':'  ·  Fret '+f)):((pos.s+1)+' 弦'+(f==null?'':'  ·  '+f+' 品'))
 const balance=scoreVoices.get(c)?.[pos.s]??0
 $('voiceHint').textContent=!project.melody?(en?'Off · Keep original dynamics':'已关闭 · 保留原有强弱'):f==null?(en?'Select a note to view auto balance':'选中音符查看自动调整'):c.fx?.[pos.s]?.force!=null?(en?'Using manual note velocity':'使用手动单音力度'):balance?(en?(balance>0?'Melody +':'Accomp '):balance>0?'旋律 +':'伴奏 ')+balance.toFixed(1)+' dB':(en?'Current note · Original velocity':'当前音符 · 保持原力度')
 $('fretValue').value=f??''
 $('lowerNote').disabled=f==null||f<=0;$('raiseNote').disabled=f>=36
 $('testRoll').disabled=!c.roll
 $('exportMore').setAttribute('aria-label',$('exportMore').title)
 for(const id of ['body','pmBass','resonate'])$(id).setAttribute('aria-pressed',String($(id).classList.contains('on')))
}
// The lane edits column velocity. Individual string overrides stay intact.
function velocityCell(i,x,c){
 const cell=document.createElement('div');cell.className='velocityCell'
 if(!c?.f.some(n=>n!=null))return cell
 const bar=document.createElement('input')
 bar.type='range';bar.min=1;bar.max=127;bar.value=c.v
 bar.setAttribute('aria-label',(i+1)+' 小节 '+x+' 列力度')
 function update(){
  bar.title='拨弦力度 '+bar.value
  cell.style.setProperty('--level',bar.value/127*100+'%')
  cell.dataset.level=bar.value
 }
 update();cell.append(bar)
 bar.onpointerdown=()=>{if(running)halt()}
 bar.oninput=update
 bar.onchange=()=>{
  const v=+bar.value
  if(v===c.v)return
  selectCell(i,x,c.f[pos.s]!=null?pos.s:c.f.findIndex(n=>n!=null))
  change(()=>{c.v=v})
  audition(c,true)
 }
 return cell
}
function clipboardBars(k){
 const capoKey=()=>Array.isArray(project.capos)&&project.capos.length===6?project.capos.join():String(project.capo||0)
 if(k==='c'||k==='x'){
  const {lo,hi}=region||{lo:pos.i,hi:pos.i+1}
  barClipboard={bars:clone(project.bars.slice(lo,hi)),tuning:project.tuning.join(),capo:capoKey(),fromCut:k==='x'}
  if(k==='x'){
   change(()=>{
    for(let i=lo;i<hi&&i<project.bars.length;i++){
     if(typeof clearTrackBarContent==='function')clearTrackBarContent(project.bars[i])
     else{
      const b=project.bars[i]
      b.cols={};b.name='';delete b.hits;delete b.rhythm;delete b.stops;delete b.annotations;delete b.capoChanges;delete b.tuningChanges
     }
    }
    pos.i=clamp(lo,0,project.bars.length-1);pos.x=0
   },false)
   setRegion(null)
   return notify('已剪切 '+(hi-lo)+' 小节内容')
  }
  return notify('已复制 '+(hi-lo)+' 小节，Ctrl+V 粘贴')
 }
 if(!barClipboard)return notify('先用 Ctrl+C 复制小节')
 if(project.tuning.join()!==barClipboard.tuning||capoKey()!==barClipboard.capo)return notify('调弦或变调夹不同，无法直接粘贴指法')
 const count=barClipboard.bars.length
 const multiTrack=Array.isArray(project.tracks)&&project.tracks.length>1
 if(multiTrack||barClipboard.fromCut){
  if(pos.i+count>5000)return notify('最多 5000 小节')
  const at=pos.i
  change(()=>{
   for(let j=0;j<count;j++){
    if(at+j>=project.bars.length){
     if(typeof ensureBarCount==='function')ensureBarCount(project,at+j+1,barClipboard.bars[j])
     else project.bars.push(bar(barClipboard.bars[j]?.n||4,barClipboard.bars[j]?.d||4))
    }
    if(typeof replaceTrackBarContent==='function')replaceTrackBarContent(project.bars[at+j],barClipboard.bars[j])
    else{
     const prevId=project.bars[at+j]?.id
     const nb=clone(barClipboard.bars[j])
     if(prevId!=null)nb.id=prevId
     else delete nb.id
     project.bars[at+j]=nb
    }
   }
   pos.i=at;pos.x=0
  },false)
  setRegion({lo:at,hi:at+count})
  return
 }
 if(project.bars.length+count>5000)return notify('最多 5000 小节')
 const at=pos.i+1
 change(()=>{
  if(typeof spliceMasterBars==='function')spliceMasterBars(project,at,0,clone(barClipboard.bars))
  else{
   const ins=clone(barClipboard.bars)
   for(const b of ins)if(b&&typeof b==='object')delete b.id
   project.bars.splice(at,0,...ins)
  }
  pos.i=at;pos.x=0
 },false)
 setRegion({lo:at,hi:at+count})
}
function bindInspector(){
 const tabs=document.querySelectorAll('[data-panel]')
 for(const tab of tabs)tab.onclick=()=>{
  for(const other of tabs){
   $(other.dataset.panel+'Pane').hidden=other!==tab
   other.setAttribute('aria-pressed',String(other===tab))
  }
 }
 $('editView').onclick=()=>{
  if(document.body.classList.contains('showcasing'))window.setShowcaseView?.(false)
  if(document.body.classList.contains('scoreReading'))$('reading').click()
 }
 $('foldBoard').onclick=()=>{
  if(window.GenmuLayout){window.GenmuLayout.openDrawer('fretboard');return}
  const closed=document.querySelector('.board').classList.toggle('folded')
  $('foldBoard').setAttribute('aria-expanded',String(!closed))
  if(!closed)paintNeck()
 }
 const smallWindow=matchMedia('(max-width:1090px)')
 function fitColumns(){
  barsInView=smallWindow.matches?1:2
  $('zoom').value=barsInView
  drawPages();drawGrid()
 }
 if(smallWindow.matches)fitColumns()
 smallWindow.addEventListener('change',fitColumns)
 $('zoom').onchange=e=>{barsInView=+e.target.value;drawPages();drawGrid();e.target.blur()}
 $('testRoll').onclick=()=>audition(getCol(),true)
 const fret=$('fretValue')
 fret.onchange=()=>{
  const val=fret.value===''?null:clamp(Math.round(+fret.value),0,36)
  if(val!==getCol().f[pos.s])put(val)
 }
 $('lowerNote').onclick=()=>put(Math.max(0,getCol().f[pos.s]-1))
 $('raiseNote').onclick=()=>put((getCol().f[pos.s]??-1)+1)
 for(const id of [...Object.keys(toneDefaults),'hitVolume']){
  const input=$(id)
  let previous=null
  input.addEventListener('input',()=>{
   if(!previous)previous=snapshot()
  },true)
  input.addEventListener('change',()=>{
   if(!previous)return
   undo.push(previous);previous=null
   if(undo.length>50)undo.shift()
   redo=[];$('undo').disabled=false;$('redo').disabled=true
   if(!['tone','room','hitVolume','buzz','tapForce','amLevel'].includes(id)){
    if(running)start(Math.max(playOrigin,Number.isFinite(zero)?audio.currentTime-zero:playOrigin))
    else if(getCol().f.some(n=>n!=null))audition(getCol(),true)
   }
  })
 }
}
function bindStudio(){
 $('zoom').value=barsInView
 bindArrangement();bindInspector()
 document.addEventListener('click',e=>{
  if(e.target?.closest?.('.menuInlineRow'))return
  for(const d of document.querySelectorAll('details.menu[open]'))if(!d.querySelector('summary').contains(e.target))d.open=false
 })
 document.addEventListener('keydown',e=>{
  if(e.key!=='Escape')return
  const d=document.querySelector('details.menu[open]')
  if(d){d.open=false;d.querySelector('summary').focus();e.preventDefault()}
 },true)
 $('exportMore').onclick=async()=>{
  const {lo,hi}=region||{lo:pos.i,hi:pos.i+1}
  let p
  if(typeof sliceProject==='function'){
   p=sliceProject(project,lo,hi)
  }else{
   p=clone(project)
   // Carry the last tempo automation into the first exported bar.
   let inherited=p.base
   for(const b of p.bars.slice(0,lo))for(const [,v]of b.tempo)inherited=v
   p.bars=p.bars.slice(lo,hi)
   if(!p.bars[0].tempo.some(([x])=>x===0))p.bars[0].tempo.unshift([0,inherited])
  }
  await exportAudio(p,p.title+'_'+(lo+1)+'-'+hi)
 }
}
bindStudio()

// A parallel tap after the monitor gain. Do not double-route it to speakers.
let meters=null,meterSplitter=null,animateUntil=0,meterFrame=0
let _meterOffTheme=null,_meterOffCol='#353c42',_meterLastDraw=0
function isMobileMeterThrottle(){
 if(typeof window==='undefined')return false
 if(window.innerWidth<=820)return true
 if(typeof window.matchMedia==='function'){
  try{if(window.matchMedia('(pointer: coarse)').matches)return true}catch{}
 }
 return false
}
function reconnectMeters(){
 if(meterSplitter&&preview){try{preview.monitor.connect(meterSplitter)}catch{}}
}
function watchLevels(){
 if(!meters){
  meterSplitter=audio.createChannelSplitter(2)
  preview.monitor.connect(meterSplitter)
  meters=[0,1].map(ch=>{
   const meter=audio.createAnalyser()
   meter.fftSize=2048;meterSplitter.connect(meter,ch)
   return {meter,data:new Float32Array(meter.fftSize),peak:0}
  })
 }
 animateUntil=performance.now()+4000
 if(typeof document!=='undefined'&&document.hidden)return
 if(!meterFrame)meterFrame=requestAnimationFrame(meterTick)
}
function drawTrackMeterCanvas(cvs,peak,offCol){
 const ctx=cvs?.getContext?.('2d')
 if(!ctx)return
 const segs=12,w=cvs.width||72,h=cvs.height||10,gap=2
 const sw=Math.max(2,Math.floor((w-(segs-1)*gap)/segs))
 const pos=peak>.0008?clamp(segs+5.2*Math.log10(peak+1e-6),0,segs):0
 ctx.clearRect(0,0,w,h)
 for(let j=0;j<segs;j++){
  ctx.fillStyle=j<pos?(j<9?'#4fd1a5':j<11?'#ffba65':'#ff776b'):offCol
  ctx.fillRect(j*(sw+gap),1,sw,h-2)
 }
}
function meterTick(ts){
 if(typeof document!=='undefined'&&document.hidden){
  meterFrame=0
  return
 }
 const now=typeof ts==='number'&&ts>0?ts:performance.now()
 if(isMobileMeterThrottle()&&now-_meterLastDraw<40){
  meterFrame=running||now<animateUntil||meters.some(m=>m.peak>.004)?requestAnimationFrame(meterTick):0
  return
 }
 _meterLastDraw=now
 const curTheme=document.documentElement.dataset.uiTheme||''
 if(_meterOffTheme!==curTheme){
  _meterOffTheme=curTheme
  _meterOffCol=getComputedStyle(document.documentElement).getPropertyValue('--ui-meter-off').trim()||'#353c42'
 }
 const ctx=$('meterOut')?.getContext?.('2d')
 const offCol=_meterOffCol
 if(ctx){
  for(const [i,track]of meters.entries()){
   track.meter.getFloatTimeDomainData(track.data)
   let max=0
   for(const x of track.data)max=Math.max(max,Math.abs(x))
   track.peak=Math.max(max,track.peak*.87)
   const pos=clamp(23+10*Math.log10(track.peak+1e-6),0,23)
   for(let j=0;j<23;j++){
    ctx.fillStyle=j<pos?(j<19?'#73d5b5':j<22?'#ffba65':'#ff776b'):offCol
    ctx.fillRect(j*8,i*19,6,14)
   }
  }
 }
 let trackAlive=false
 const ta=preview?.trackAnalysers
 if(ta){
  for(const [,entry] of ta.entries()){
   entry.analyser.getFloatTimeDomainData(entry.data)
   let tmax=0
   for(let k=0;k<entry.data.length;k++){
    const a=Math.abs(entry.data[k])
    if(a>tmax)tmax=a
   }
   entry.peak=Math.max(tmax,entry.peak*.86)
   if(entry.peak>.004)trackAlive=true
  }
 }
 document.querySelectorAll('canvas.trackMeterCanvas[data-track-meter]').forEach(cvs=>{
  const ti=Number(cvs.dataset.trackMeter)
  const pk=ta?.get(ti)?.peak||0
  drawTrackMeterCanvas(cvs,pk,offCol)
 })
 meterFrame=running||performance.now()<animateUntil||meters.some(m=>m.peak>.004)||trackAlive?requestAnimationFrame(meterTick):0
}
