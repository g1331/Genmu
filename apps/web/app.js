const icons={down:'M6 9l6 6 6-6',slice:'M6 9l6 6 6-6',levels:'M5 20v-7m5 7V4m5 16V8m5 12V6',file:'M14 2H5v20h14V7z M14 2v6h5 M9 14h6m-3-3v6',folder:'M3 19V5h7l2 3h9v3M3 19l3-8h16l-3 8z',save:'M3 3h14l4 4v14H3z M7 3v6h9V3M7 21v-8h10v8',download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',home:'M5 5v14m14-14L8 12l11 7z',play:'M6 4v16l14-8z',pause:'M6 5h4v14H6zM14 5h4v14h-4z',stop:'M5 5h14v14H5z',loop:'M4 11V8q0-3 3-3h13l-3-3m3 3-3 3M20 13v3q0 3-3 3H4l3 3m-3-3 3-3',minus:'M5 12h14',plus:'M5 12h14M12 5v14',vol:'M3 9h4l5-5v16l-5-5H3z M16 8q4 4 0 8M19 5q7 7 0 14',off:'M3 9h4l5-5v16l-5-5H3z M16 9l6 6m0-6-6 6',edit:'M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4',sound:'M3 10v4m4-8v12m5-16v20m5-15v10m4-7v4',undo:'M9 5l-6 6 6 6M3 11h11q7 0 7 8',redo:'M15 5l6 6-6 6m6-6H10q-7 0-7 8',left:'M15 6l-6 6 6 6',right:'M9 6l6 6-6 6',copy:'M9 9h12v12H9zM5 15H3V3h12v2',trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',erase:'M3 14 15 2l7 7-11 11H9zM8 9l7 7M9 20h12',reset:'M4 10a8 8 0 1 1 1 7M4 4v6h6',music:'M9 17V5l11-2v12M9 17a3.5 2.5 0 1 1-7 0 3.5 2.5 0 1 1 7 0M20 15a3.5 2.5 0 1 1-7 0 3.5 2.5 0 1 1 7 0',help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3q-1 .4-1 2M12 17h.01'}
function icon(k){return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="'+(['play','pause','stop','home'].includes(k)?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[k]+'"/></svg>'}
document.querySelectorAll('[data-i]').forEach(b=>{b.insertAdjacentHTML('afterbegin',icon(b.dataset.i));if(!b.textContent)b.setAttribute('aria-label',b.title)})
for(let name in shapes)$('chord').add(new Option(name,name))
let project=example(),tm=timing(project),pos={i:0,x:0,s:5},step=480,write=false,loop=false,dirty=false,undo=[],redo=[],defaultMode='pick',defaultV=76,flashTimer,toastTimer
const current=()=>project.bars[pos.i],getCol=()=>current().cols[pos.x]||column(defaultMode,defaultV),nowAt=()=>tm.at(tm.bars[pos.i].tick+pos.x)
function notify(s){$('toast').textContent=window.GenmuI18n?.t?GenmuI18n.t(s):s;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').textContent='',4200)}
function dialog(title,html,ok,action){
 $('heading').textContent=title;$('msg').innerHTML=html;$('ok').textContent=ok;$('cancel').hidden=!action
 $('cancel').onclick=()=>$('popup').close()
 $('ok').onclick=()=>{$('popup').close();action?.()}
 window.GenmuI18n?.applyDOM?.($('popup'))
 $('popup').showModal()
}
function range(k,v){let el=$(k);el.value=v;el.style.setProperty('--v',100*(v-(+el.min||0))/((+el.max||100)-(+el.min||0))+'%')
 if($(k+'V'))$(k+'V').value=v+(k==='velocity'?' / 127':'%')}
let extended=false,neckFrets=20,neckCapoFocus=true,neckAutoStep=false,scoreTabs,savedScore,_lastNeckCapoKey=''
function isAbsoluteFretMode(){
 return !!window.ScoreCanvas?.getView?.().absoluteFrets
}
window.isAbsoluteFretMode=isAbsoluteFretMode
function activeBarCapos(barIdx=pos.i,tick=pos.x){
 if(typeof effectiveCapoAt==='function')return effectiveCapoAt(project,barIdx,tick)
 if(Array.isArray(project.capos)&&project.capos.length===6)return [...project.capos]
 return Array(6).fill(project.capo||0)
}
function activeBarTuning(barIdx=pos.i,tick=pos.x){
 if(typeof effectiveTuningAt==='function')return effectiveTuningAt(project,barIdx,tick,{settled:true})
 return Array.isArray(project?.tuning)&&project.tuning.length===6?[...project.tuning]:[...std]
}
function isUniformCapoSafe(capos){
 return typeof isUniformCapo==='function'?isUniformCapo(capos):(!Array.isArray(capos)||capos.every(v=>v===capos[0]))
}
function formatTuningHeader(barCapos,barTuning=activeBarTuning(pos.i,pos.x)){
 const isEn=typeof GenmuI18n!=='undefined'&&GenmuI18n?.getLang?.()==='en'
 const isStd=barTuning.join()==std.join()
 const pegChanged=barTuning.join()!==project.tuning.join()
 const base=(isStd?(isEn?'Standard  ':'标准调弦  '):'')+barTuning.map(pitch).reverse().join(' ')+(pegChanged?(isEn?' (Peg)':'（拧弦）'):'')
 let capoText=''
 if(typeof formatCapoLabel==='function'){
  capoText=formatCapoLabel(barCapos,{en:isEn})
 }else if(barCapos.some(c=>c>0)){
  capoText=isUniformCapoSafe(barCapos)?(isEn?'Capo '+barCapos[0]:'变调夹 '+barCapos[0]+' 品'):(isEn?'Spider Capo':'蜘蛛夹')
 }
 if(!capoText)return base
 const curB=current()
 const midMark=(curB?.capo!=null||(Array.isArray(curB?.capoChanges)&&curB.capoChanges.some(([tx])=>tx<=pos.x)))?(isEn?' (Bar)':'（本节）'):''
 return base+'  ·  '+capoText+midMark
}
function syncNeckCapo(){
 const barCapos=activeBarCapos(pos.i,pos.x)
 const barTuning=activeBarTuning(pos.i,pos.x)
 const tuningEl=$('tuning')
 if(tuningEl){
  const nextText=formatTuningHeader(barCapos,barTuning)
  if(tuningEl.textContent!==nextText)tuningEl.textContent=nextText
 }
 const maxCapo=Math.max(0,...barCapos),uniformCapo=isUniformCapoSafe(barCapos)&&maxCapo>0
 const effFrets=resolveNeckMaxFrets(barCapos)
 const spiderRefCapo=!uniformCapo&&maxCapo>0?(barCapos[pos.s]||0):0
 const capoKey=barCapos.join(',')+'|'+barTuning.join(',')+'|'+(isAbsoluteFretMode()?'abs':'rel')+'|'+neckFrets+'|'+(neckCapoFocus?'cf':'fn')+'|'+effFrets+'|'+spiderRefCapo
 if(capoKey!==_lastNeckCapoKey)paintNeck()
 else syncNeckControls(barCapos)
}
function putDisplayFret(displayVal){
 if(displayVal==null){put(null);return}
 const n=clamp(Math.round(+displayVal),0,36)
 if(!isAbsoluteFretMode()){put(n);return}
 const strCapo=activeBarCapos(pos.i,pos.x)[pos.s]||0
 if(strCapo<=0||n===0){put(n);return}
 if(n<strCapo){
  notify('该弦已夹在 '+strCapo+' 品，不可按夹子后方品位')
  refresh()
  return
 }
 put(clamp(n-strCapo,0,36))
}
window.putDisplayFret=putDisplayFret
function resolveNeckMaxFrets(barCapos=activeBarCapos(pos.i,pos.x)){
 const maxCapo=Math.max(0,...(barCapos||[0]))
 // Also ensure any active note or harmonic touch point in the current column is visible (up to physical fret 36)
 let colMaxPhys=0
 const curCol=project?.bars?.[pos.i]?.cols?.[pos.x]
 if(curCol?.f){
  for(let s=0;s<6;s++){
   const f=curCol.f[s]
   if(f==null)continue
   const sc=barCapos?.[s]||0
   if(f>0)colMaxPhys=Math.max(colMaxPhys,f+sc)
   const t=curCol.fx?.[s]?.touch
   if(Number.isFinite(t)&&t>0)colMaxPhys=Math.max(colMaxPhys,Math.round(t)+sc)
  }
 }
 const baseMax=neckFrets<=15?Math.max(15,maxCapo+12):neckFrets<=20?Math.max(20,maxCapo+15):Math.max(24,maxCapo+24)
 return Math.min(36,Math.max(baseMax,colMaxPhys))
}
function syncNeckControls(barCapos=activeBarCapos(pos.i,pos.x)){
 const en=window.GenmuI18n?.getLang?.()==='en'
 const minCapo=Math.min(...(barCapos||[0]))
 const maxCapo=Math.max(0,...(barCapos||[0]))
 const effMax=resolveNeckMaxFrets(barCapos)
 const fBtn=$('frets')
 if(fBtn){
  const relSpan=effMax-maxCapo
  fBtn.textContent=maxCapo>0&&effMax>neckFrets
   ?(en?`${effMax}f (+${relSpan})`:`${effMax} 品 (+${relSpan})`)
   :(en?`${effMax} Frets`:`${effMax} 品`)
  fBtn.title=en
   ?`Fretboard range: ${effMax} frets (click to cycle 15 / 20 / 24+)`
   :`当前显示 ${effMax} 品（点击循环切换 15 / 20 / 24+ 品，有变调夹时自动向高品延伸）`
 }
 const cfBtn=$('neckCapoFocus')
 if(cfBtn){
  cfBtn.hidden=minCapo<2
  cfBtn.classList.toggle('on',neckCapoFocus)
  cfBtn.setAttribute('aria-pressed',String(neckCapoFocus))
  cfBtn.textContent=en?(neckCapoFocus?'Capo Focus':'Full Neck'):(neckCapoFocus?'夹起视图':'全颈比例')
  cfBtn.title=en
   ?(neckCapoFocus?'Folding dead frets behind capo (click for full physical proportions)':'Showing full physical neck (click to fold dead frets behind capo)')
   :(neckCapoFocus?'已折叠变调夹后方无效品位（点击切换全颈比例）':'当前为全颈比例（点击折叠变调夹后方无效品位）')
 }
 const stepBtn=$('neckAutoStep')
 if(stepBtn){
  stepBtn.hidden=!write
  stepBtn.classList.toggle('on',neckAutoStep)
  stepBtn.setAttribute('aria-pressed',String(neckAutoStep))
  stepBtn.textContent=en?(neckAutoStep?'Auto-Step':'Chord Mode'):(neckAutoStep?'自动进拍':'和弦叠录')
  stepBtn.title=en
   ?(neckAutoStep?'Auto-Step on: advances to next musical beat after each fretboard tap':'Chord Mode: taps stack notes on the current beat (click for Auto-Step)')
   :(neckAutoStep?'自动进拍已开启：点击指板录入后按当前时值自动跳到下一拍':'和弦叠录模式：点击指板在同一拍叠加多弦音符（点击切换自动进拍）')
 }
}
function setFrets(value){
 if(typeof value==='number'&&Number.isFinite(value)){
  neckFrets=value>=24?24:value<=15?15:20
 }else{
  neckFrets=value?24:20
 }
 extended=neckFrets>=24
 syncNeckControls()
 paintNeck()
}
$('frets').onclick=()=>setFrets(neckFrets===20?24:neckFrets>=24?15:20)
if($('neckCapoFocus'))$('neckCapoFocus').onclick=()=>{neckCapoFocus=!neckCapoFocus;syncNeckControls();paintNeck()}
if($('neckAutoStep'))$('neckAutoStep').onclick=()=>{
 neckAutoStep=!neckAutoStep;syncNeckControls()
 const en=window.GenmuI18n?.getLang?.()==='en'
 notify(neckAutoStep?(en?'Auto-Step on: fretboard taps advance to next beat':'自动进拍已开启：点击指板录入后自动跳到下一拍'):(en?'Chord Mode: fretboard taps stack notes on current beat':'和弦叠录模式：点击指板在同一拍叠加多弦音符'))
}
if($('neckPrevBeat'))$('neckPrevBeat').onclick=()=>{if(window.__gtpHost?.move)window.__gtpHost.move(-1,0);else move(-1,0)}
if($('neckNextBeat'))$('neckNextBeat').onclick=()=>{if(window.__gtpHost?.move)window.__gtpHost.move(1,0);else move(1,0)}
function advanceAfterFretWrite(){
 const b=current()
 if(!b)return
 const wr=editableBeatAt(b,pos.x)
 const delta=(wr&&wr.len>0)?wr.len:step
 const nextX=pos.x+delta
 if(nextX<b.len){
  selectCell(pos.i,nextX,pos.s,true)
 }else if(pos.i+1<project.bars.length){
  selectCell(pos.i+1,0,pos.s,true)
 }
}
function paintNeck(){
 let box=$('neck'),canvas=box.querySelector('canvas')
 const barCapos=activeBarCapos(pos.i,pos.x),barTuning=activeBarTuning(pos.i,pos.x),absMode=isAbsoluteFretMode()
 const frets=resolveNeckMaxFrets(barCapos)
 const minCapo=Math.min(...barCapos),maxCapo=Math.max(0,...barCapos)
 const uniformCapo=isUniformCapoSafe(barCapos)&&maxCapo>0
 const focusCapo=neckCapoFocus&&minCapo>=2
 const playableCols=focusCapo?(frets-minCapo):frets
 const scrollW=$('neckScroll')?.clientWidth||0
 const behindW=focusCapo?clamp(30+minCapo*3.5,38,60):0
 const minCellPx=playableCols>=24?46:playableCols>=18?41:38
 const needW=Math.round(56+behindW+playableCols*minCellPx)
 box.style.minWidth=needW>Math.max(scrollW,320)?(needW+'px'):''
 syncNeckControls(barCapos)
 let w=box.clientWidth,h=box.clientHeight-28,scale=devicePixelRatio||1
 if(w<60||h<5)return
 const spiderRefCapo=!uniformCapo&&maxCapo>0?(barCapos[pos.s]||0):0
 _lastNeckCapoKey=barCapos.join(',')+'|'+barTuning.join(',')+'|'+(absMode?'abs':'rel')+'|'+neckFrets+'|'+(neckCapoFocus?'cf':'fn')+'|'+frets+'|'+spiderRefCapo
 canvas.width=w*scale;canvas.height=(h+28)*scale
 let ctx=canvas.getContext('2d');ctx.scale(scale,scale)
 box.querySelectorAll('button,span.fnum').forEach(el=>el.remove())
 let rand=random(404),edges=[-1,54]
 const hybridRatio=(k,span)=>{
  const expR=(1-2**(-k/12))/(1-2**(-span/12))
  const linR=k/span
  return .72*expR+.28*linR
 }
 if(focusCapo){
  for(let f=1;f<=minCapo;f++)edges.push(54+behindW*(f/minCapo))
  const startX=54+behindW,remW=Math.max(80,w-startX),span=Math.max(1,frets-minCapo)
  for(let f=minCapo+1;f<=frets;f++){
   edges.push(startX+remW*hybridRatio(f-minCapo,span))
  }
 }else{
  for(let f=1;f<=frets;f++)edges.push(54+(w-54)*hybridRatio(f,frets))
 }
 function fill(x,y,w,h,colors,vert=false){
  let gr=ctx.createLinearGradient(x,y,vert?x:x+w,vert?y+h:y);colors.forEach((c,j)=>gr.addColorStop(j/(colors.length-1),c));ctx.fillStyle=gr;ctx.fillRect(x,y,w,h)
 }
 ctx.fillStyle='#1b1918';ctx.fillRect(0,0,w,h+28)
 fill(0,0,w,h,['#321f19','#5d3b2b','#523526','#483022','#583829','#2a1914'],true)
 for(let j=0;j<h*11;j++){
  let x=rand()*w*1.5-w*.5,y=rand()*h
  ctx.strokeStyle=rand()>.5?'rgba(253,195,126,'+rand()*.083+')':'rgba(13,4,0,'+rand()*.29+')';ctx.lineWidth=rand()**3*1.65+.21
  ctx.beginPath();ctx.moveTo(x,y);ctx.bezierCurveTo(x+w*.14,y+rand()*6-3,x+w*.2,y+rand()*7-3,x+w*rand()*.87,y+rand()*8-4);ctx.stroke()
 }
 fill(0,0,w,h,['#120b0666','#ffdda00c','#12090130'])
 const neckEn=window.GenmuI18n?.getLang?.()==='en'
 for(let f=0;f<=frets;f++){
  let x=edges[f],r=edges[f+1],mid=(x+r)/2
  const inFolded=focusCapo&&f>0&&f<=minCapo
  if(!inFolded&&[3,5,7,9,12,15,17,19,21,24,27,29,31,36].includes(f)){
   for(let a of f%12===0?[2/6,4/6]:[.5]){
    ctx.beginPath();ctx.arc(mid,h*a,Math.min(7,h/24),0,7);ctx.fillStyle='#d1c4a7';ctx.fill();ctx.strokeStyle='#201611';ctx.lineWidth=1;ctx.stroke()
   }
  }
  if(f===0)fill(0,0,55,h,['#191614','#27211d'])
  let size=f===0?9:(inFolded?2:5)
  if(!inFolded||f===minCapo){
   ctx.fillStyle='#150c0866';ctx.fillRect(r-size/2-2,0,size+5,h)
   fill(r-size/2,0,size,h,f?['#6f6354','#e9dec6','#c3bba9','#786e61','#42382c']:['#977f65','#ffecc5','#dfcdaf','#b59f84'])
  }else{
   ctx.fillStyle='rgba(255,240,210,0.16)';ctx.fillRect(r-.5,0,1,h)
  }
  if(f===0){
   let num=document.createElement('span');num.className='fnum';num.style.left=mid+'px';num.textContent=neckEn?'Open':'空弦';box.append(num)
  }else if(focusCapo&&f<minCapo){
   // Consolidated into single Capo N label at minCapo
  }else if(focusCapo&&f===minCapo){
   let num=document.createElement('span');num.className='fnum fnumCapo';num.style.left=(54+behindW/2)+'px';num.textContent='C'+minCapo;num.title=neckEn?('Capo at fret '+minCapo):('变调夹 '+minCapo+' 品');box.append(num)
  }else if((uniformCapo||spiderRefCapo>0)&&!absMode&&f>(uniformCapo?minCapo:spiderRefCapo)){
   const refC=uniformCapo?minCapo:spiderRefCapo
   const rel=f-refC
   let num=document.createElement('span')
   num.className='fnum fnumDual'+(rel===12||rel===24?' oct':'')
   num.style.left=mid+'px'
   num.innerHTML=`<b class="rel">${rel}</b><i>${f}</i>`
   num.title=neckEn
    ?(uniformCapo?`Rel ${rel} (Board ${f})`:`S${pos.s+1} Rel ${rel} (Board ${f})`)
    :(uniformCapo?`相对 ${rel} 品（指板 ${f} 品）`:`${pos.s+1} 弦相对 ${rel} 品（指板 ${f} 品）`)
   box.append(num)
  }else{
   let num=document.createElement('span')
   num.className='fnum'+(f===12||f===24?' oct':'')
   num.style.left=mid+'px'
   num.textContent=f
   box.append(num)
  }
  for(let s=0;s<6;s++){
   const strCapo=barCapos[s]||0,effOpen=barTuning[s]+strCapo
   const behind=f>0&&strCapo>0&&f<=strCapo
   const relFret=f>0&&!behind?(f-strCapo):0
   let btn=document.createElement('button');btn.style.cssText='left:'+x+'px;width:'+Math.max(1,r-x)+'px;top:'+s*h/6+'px';btn.className=f?(behind?'behindCapo':''):'open';btn.id='f'+s+'_'+f
   btn.innerHTML='<span>'+(f?(behind?'':(absMode?f:relFret)):pitch(effOpen))+'</span>'
   if(behind){
    btn.title=neckEn?('String '+(s+1)+' Fret '+f+' (behind Capo '+strCapo+')'):((s+1)+' 弦 '+f+' 品（变调夹 '+strCapo+' 品后方）')
   }else if(f===0){
    btn.title=neckEn?('String '+(s+1)+' Open'+(strCapo>0?' (Capo '+strCapo+')':'')+' · '+pitch(effOpen)):((s+1)+' 弦 空弦'+(strCapo>0?'（Capo '+strCapo+'）':'')+' · '+pitch(effOpen))
   }else if(strCapo>0){
    btn.title=neckEn?('String '+(s+1)+' Rel Fret '+relFret+' (Board '+f+') · '+pitch(barTuning[s]+f)):((s+1)+' 弦 相对 '+relFret+' 品（指板 '+f+' 品）· '+pitch(barTuning[s]+f))
   }else{
    btn.title=neckEn?('String '+(s+1)+' Fret '+f+' · '+pitch(effOpen+f)):((s+1)+' 弦 '+f+' 品 · '+pitch(effOpen+f))
   }
   btn.setAttribute('aria-label',btn.title)
   btn.onpointerenter=()=>{$('pitch').textContent=btn.title};btn.onpointerleave=()=>$('pitch').textContent=''
   btn.onclick=()=>{
    if(behind){notify(neckEn?('String clamped at fret '+strCapo+' — cannot fret behind capo'):('该弦已夹在 '+strCapo+' 品，不可按夹子后方品位'));return}
    const targetFret=f===0?0:relFret
    if(write){
     const curCol=current().cols[pos.x]
     pos.s=s
     if(curCol&&curCol.f[s]===targetFret&&!curCol.fx?.[s]?.dead){
      put(null)
     }else{
      put(targetFret)
      if(neckAutoStep)advanceAfterFretWrite()
     }
    }else previewNote(s,targetFret)
   }
   btn.oncontextmenu=e=>{
    if(!write||behind)return
    e.preventDefault()
    if(current().cols[pos.x]?.f?.[s]!=null){pos.s=s;put(null)}
   }
   box.append(btn)
  }
 }
 for(let s=0;s<6;s++){
  let y=h*(s+.5)/6,th=1.15+.56*s
  ctx.fillStyle='#10090795';ctx.fillRect(54,y+2,w,th+1)
  fill(54,y-th/2,w,th,s<3?['#e9dfcd','#fff9ec','#938575']:['#a78055','#f6deb2','#ba8c50','#674928'],true)
  if(s>2){ctx.fillStyle='#31160041';for(let k=56;k<w;k+=1.8)ctx.fillRect(k,y-th/2,.62,th)}
 }
 // Draw realistic machined-brass & dark-rubber Capo / Spider Capo clamps directly over strings
 function drawFullCapoBar(cf){
  if(cf<=0||cf>frets)return
  const fL=edges[cf],fR=edges[cf+1],fW=fR-fL
  const barW=clamp(fW*.26,8,13),barX=fR-barW-Math.min(4.5,fW*.12)
  ctx.fillStyle='rgba(8,4,2,0.52)';ctx.fillRect(barX-2,2,barW+5,h-4)
  fill(barX+barW-3.5,3,3.5,h-6,['#1a1817','#2d2a28','#141211'])
  fill(barX,2,barW-3,h-4,['#594328','#b69054','#e7cb97','#b38a4d','#493720'])
  ctx.fillStyle='rgba(255,244,218,0.34)';ctx.fillRect(barX+Math.max(1,(barW-3)*.42),3,1,h-6)
  ctx.fillStyle='#241e1a';ctx.fillRect(barX-1,0,barW+2,3.5);ctx.fillRect(barX-1,h-3.5,barW+2,3.5)
  ctx.strokeStyle='rgba(18,10,5,0.72)';ctx.lineWidth=1;ctx.strokeRect(barX+.5,2.5,barW-1,h-5)
 }
 if(barCapos.some(c=>c>0)){
  const uniform=isUniformCapoSafe(barCapos)
  if(uniform){
   drawFullCapoBar(barCapos[0])
  }else{
   const minC=Math.min(...barCapos)
   if(minC>0)drawFullCapoBar(minC)
   const byFret=new Map()
   for(let s=0;s<6;s++){
    const cf=barCapos[s]
    if(cf>minC&&cf<=frets){
     if(!byFret.has(cf))byFret.set(cf,[])
     byFret.get(cf).push(s)
    }
   }
   const rowH=h/6
   for(const [cf,strs] of byFret){
    const fL=edges[cf],fR=edges[cf+1],fW=fR-fL
    const clampW=clamp(fW*.28,9,14),clampX=fR-clampW-Math.min(4.5,fW*.12)
    const railX=clampX+1.5
    // Slim anodized steel SpiderCapo bridge rail across neck
    ctx.fillStyle='rgba(8,4,2,0.44)';ctx.fillRect(railX-1,2,5.2,h-4)
    fill(railX,2,3.2,h-4,['#23262b','#565d67','#1e2126'])
    ctx.fillStyle='#2d3138';ctx.fillRect(railX-1.5,1,6.2,3.5);ctx.fillRect(railX-1.5,h-4.5,6.2,3.5)
    // Miniature brass individual string clamp blocks on each clamped string
    const blockH=Math.max(8,Math.min(rowH*.68,17))
    for(const s of strs){
     const y=h*(s+.5)/6,by=y-blockH/2
     ctx.fillStyle='rgba(8,4,2,0.56)';ctx.fillRect(clampX-1,by+1.5,clampW+3,blockH+1.5)
     ctx.fillStyle='#191716';ctx.fillRect(clampX+clampW-3,by+1,3,blockH-2)
     fill(clampX,by,clampW-2.5,blockH,['#654c2b','#c89e5d','#edd4a0','#b08647','#4d381e'],true)
     ctx.strokeStyle='rgba(20,12,6,0.78)';ctx.lineWidth=1;ctx.strokeRect(clampX+.5,by+.5,clampW-1,blockH-1)
     ctx.fillStyle='#f3dfb4';ctx.fillRect(railX+.8,y-1.2,1.6,2.4)
    }
   }
  }
 }
 light(getCol())
}
function light(c,hit=false){
 document.querySelectorAll('#neck .lit,#neck .litTouch').forEach(el=>el.classList.remove('lit','hit','litTouch'))
 const barCapos=activeBarCapos(pos.i,pos.x)
 c.f.forEach((f,s)=>{
  if(f!=null){
   const strCapo=barCapos[s]||0
   const disp=f===0?0:(f+strCapo)
   let btn=$('f'+s+'_'+disp);btn?.classList.add('lit');if(hit)btn?.classList.add('hit')
   const fx=c.fx?.[s]
   if(fx?.pitch!=null&&!fx.dead){
    const tNode=Number.isFinite(fx.touch)?Math.round(fx.touch):(fx.harmonicType===2?f+12:null)
    if(tNode!=null&&tNode>0){
     const tDisp=tNode+strCapo
     if(tDisp!==disp)$('f'+s+'_'+tDisp)?.classList.add('litTouch')
    }
   }
  }
 })
}
function columns(i){
 let b=project.bars[i],set=new Set(Object.keys(b.cols).map(Number))
 for(let r of b.rhythm||[])if(r.x<b.len)set.add(r.x)
 for(let [x] of inspectRhythm(b).gaps)if(Number.isInteger(x))set.add(x)
 for(let x=0;x<b.len;x+=step)set.add(x)
 for(let hit of b.hits||[])set.add(hit[0]);if(i===pos.i)set.add(pos.x)
 return [...set].sort((a,b)=>a-b)
}
let barsInView=innerWidth<710?1:2,region=null,barClipboard=null
function page(){return pos.i-pos.i%barsInView}

let parts=[],partStart=0,partKey=-1,playOrigin=0
function setupParts(){
 let list=$('sectionPicker')
 list.replaceChildren();parts=[];partKey=-1
 let marked=project.bars.some(b=>b.section)
 for(let [i,b] of project.bars.entries()){
  let last=parts.at(-1),name=b.section
  if(i&&(!name||name===last?.name)&& (marked||i%8!==0))continue
  if(last)last.end=i
  name=name||(marked?'引子':(i+1)+'–'+Math.min(i+8,project.bars.length))
  let part={name,begin:i,end:project.bars.length}
  part.label=({Intro:'引子',A2:'A₂',B2:'B₂',C2:'C₂',B3:'B₃',C3:'C₃'})[name]||name
  parts.push(part)
 }
 for(const p of parts)list.add(new Option(p.label,p.begin))
 list.disabled=parts.length<2
 if(region&&region.hi>project.bars.length)region=null
 syncRegion()
 paintOverview()
 for(let [id,bpm] of [['slow60',60],['mid92',92],['written',project.base]]){
  $(id).classList.toggle('chosen',project.bpm===bpm)
 }
 $('written').textContent=(window.GenmuI18n?.getLang?.()==='en'?'Orig ':'原速 ')+project.base
 $('playPart').disabled=!parts.length
}
function followPart(){
 const b=current(),part=parts.findLast(k=>k.begin<=pos.i)
 if(part&&partKey!==part.begin){
  partKey=part.begin
  $('sectionPicker').value=part.begin
 }
 $('guidePos').textContent=[b.source?'原谱 '+b.source:'',b.guide?'示范 '+b.guide:''].filter(Boolean).join('  ·  ')
}
$('slow60').onclick=()=>tempo(60)
$('mid92').onclick=()=>tempo(92)
$('written').onclick=()=>tempo(project.base)
$('playPart').onclick=()=>{
 let p=parts.findLast(k=>k.begin<=pos.i)
 if(!p)return
 if(running&&resumeLimit){
  setRegion(null)
  start(Math.max(0,Number.isFinite(zero)?audio.currentTime-zero:nowAt()),0,0);return
 }
 setRegion({lo:p.begin,hi:p.end});playRegion()
}

function drawPages(){
 const total=project.bars.length,first=page(),last=Math.min(first+barsInView,total)
 $('page').textContent=(first+1)+(last>first+1?'–'+last:'')+' / '+total
 $('prev').disabled=!first;$('next').disabled=last>=total
}
function drawGrid(){
 if(typeof window.__v2Redraw==='function'){window.__v2Redraw();refresh();return}
 let grid=$('grid'),count=0;grid.replaceChildren()
 let label=document.createElement('div');label.className='col label';label.innerHTML='<span>TAB</span>'+project.tuning.map((n,s)=>'<span>'+(s===0&&n===64?'e':pitch(n))+'</span>').join('');label.append(document.createElement('span'))
 let velLabel=document.createElement('span');velLabel.className='velocityLabel';velLabel.textContent='力度'
 label.append(velLabel);grid.append(label)
 for(let i=page();i<Math.min(page()+barsInView,project.bars.length);i++){
  let b=project.bars[i],unit=3840/b.d,barCapos=activeBarCapos(i)
  const issues=inspectRhythm(b)
  for(let x of columns(i)){
   let c=b.cols[x],el=document.createElement('div');el.className='col'+(!x?' start':x%unit===0?' beat':'')
   if(issues.gaps.some(([a,z])=>a<=x&&x<z))el.classList.add('unfilled')
   if(issues.collisions.some(([a,z])=>a<=x&&x<z)||issues.beats.some(r=>!r.secondary&&r.x===x&&r.x+r.len>b.len+1))el.classList.add('conflict')
   el.id='c'+i+'_'+x;el.dataset.i=i;el.dataset.x=x;count++
   let label=x%unit===0?x/unit+1:x%unit===unit/2?'&':'·'
   let head=document.createElement('button');head.className='count';head.textContent=label;head.onclick=()=>jump(i,x);el.append(head)
   for(let s=0;s<6;s++){
    let cell=document.createElement('button'),v=document.createElement('span')
    if(c?.fx?.[s]?.pitch!=null)cell.className='harm'
    if(c?.fx?.[s]?.dead&&boardStroke(c))v.className='boxHit'
    else if(c?.fx?.[s]?.dead&&c?.returnStyle==='light')v.className='softX'
    const sc=barCapos[s]||0,absG=isAbsoluteFretMode()&&sc>0
    v.textContent=c?.fx?.[s]?.dead?'×':c?.fx?.[s]?.touch!=null?(absG?c.fx[s].touch+sc:c.fx[s].touch):(c?.f[s]!=null?(absG&&c.f[s]>0?c.f[s]+sc:c.f[s]):'')
    if(pitchedMute(c,s))v.classList.add('palmNote');cell.append(v)
    cell.title=(i+1)+' 小节 · '+(s+1)+' 弦'+(c?.f[s]!=null?' · '+c.f[s]+' 品':'')
    if(octaveHarmonic(c?.fx?.[s],project.tuning[s]+(barCapos[s]||0),c?.f[s]))cell.title+=(c.fx[s].tapH?' · 拍泛音，右手拍 ':' · 人工泛音，右手轻触 ')+(c.f[s]+12)+' 品'
    if(c?.fx?.[s]?.verifyNode)cell.title+=' · 触点和导入音高不匹配，请核对原谱'
    if(pitchedMute(c,s))cell.title+=' · 掌侧闷弦'
    cell.setAttribute('aria-label',cell.title);cell.onclick=()=>{selectCell(i,x,s);if(c?.f[s]!=null){
      const n=stringNote(i,x,s),r=nearby(n,1),previous=nearby(n,-1)
      if(['hammer','pull'].includes(n.fx.link)&&previous)hearConnection(previous,n)
      else if(!n.fx.exit&&r&&linkType(n,r))hearConnection(n,r)
      else previewNote(s,c.f[s],c)
     }}
    cell.oncontextmenu=e=>{e.preventDefault();selectCell(i,x,s);put(null)}
    el.append(cell)
   }
   let a=document.createElement('button');a.className='art';a.textContent=({pick:'',down:'↓',up:'↑',mute:'闷'})[c?.mode]||'';if(c?.thumb)a.textContent='TA';else if(c?.am)a.textContent=c.f.every((f,s)=>f==null||c.fx?.[s]?.dead||c.mode==='mute')?'AM×':c.mode==='up'?'AM↑':c.mode==='down'?'AM↓':'AM';else if(c?.tapH)a.textContent='T.H.';else if(boardStroke(c))a.textContent='板拍';else if(c?.returnStyle==='light'&&isDeadStroke(c))a.textContent=c.mode==='down'?'轻↓':'轻↑';else if(c?.slap)a.textContent='拍';else if(Object.values(c?.fx||{}).some(f=>f.slide)){let f=Object.values(c.fx).filter(v=>v.slide);a.textContent=f.every(v=>v.exit)?'滑出':f.every(v=>v.slideLegato)?'连滑':f.every(v=>!v.slideLegato)?'滑拨':'滑';a.title='选中起点可编辑滑音落点'}else if(Object.values(c?.fx||{}).some(f=>f.link))a.textContent=[...new Set(Object.values(c.fx).map(f=>({pull:'P',hammer:'H',tap:'T'})[f.link]).filter(Boolean))].join('/')
   if(!c?.tapH&&Object.values(c?.fx||{}).some(f=>f.harmonicType===2))a.textContent='A.H.'
   if(Object.values(c?.fx||{}).some(f=>f.verifyNode))a.textContent='◇?'
   if(c?.roll){a.classList.add('fan');a.textContent='轮'+(c.roll===3?'³':'²')+(c.mode==='up'?'↑':'↓')}
   if(hasMute(c)&&!c.am&&!c.slap){
    if(c.mode!=='mute')a.textContent+='闷'
    a.title='掌侧轻压琴桥附近的弦，保留音高'
   }
   if(c?.catchBrush)a.textContent='扫收'
   if(typeof hasAnyRightTap==='function'?hasAnyRightTap(c):!!c?.rightTap)a.textContent='RHT'
   if(project.withBody&&b.hits?.some(h=>h[0]===x)){let dot=document.createElement('b');let k=b.hits.find(h=>h[0]===x)[2]||'body';if(k==='body'&&project.pmBass&&b.hits.find(h=>h[0]===x)[3]==null)k='pm';dot.textContent=({pm:'PM',body:'●',tap:'○',slap:'×'})[k];a.append(dot);a.title=({pm:'掌根敲音孔上方',body:'拍琴箱',tap:'敲面板',slap:'拍弦'})[k]}
   a.onclick=()=>{selectCell(i,x,pos.s);audition(getCol(),true)}
   el.append(a,velocityCell(i,x,c));grid.append(el)
  }
 }
 let widths=Array.from(grid.querySelectorAll('.col[data-i]'),el=>{
  let c=project.bars[+el.dataset.i].cols[el.dataset.x],fx=Object.values(c?.fx||{})
  return 'minmax('+(fx.some(f=>f.slide||f.link||f.glideIn)?35:barsInView===4?20:25)+'px,1fr)'
 })
 grid.style.gridTemplateColumns='29px '+widths.join(' ')
 paintLinks()
 refresh()
}
function refresh(){
 followPart();bookFollow()
 let c=getCol(),b=current(),el=$('c'+pos.i+'_'+pos.x)
 document.querySelectorAll('#grid .active,#grid .focus').forEach(n=>n.classList.remove('focus','active'))
 el?.classList.add('active');el?.children[pos.s+1].classList.add('focus')
 if(el){let box=$('sheet'),rect=el.getBoundingClientRect(),area=box.getBoundingClientRect();if(rect.left<area.left||rect.right>area.right)box.scrollLeft+=rect.left-area.left-area.width*.45}
 const en=window.GenmuI18n?.getLang?.()==='en'
 $('meter').textContent=b.n+'/'+b.d;$('location').textContent=en?('Bar '+(pos.i+1)+' · String '+(pos.s+1)):('第 '+(pos.i+1)+' 小节 · '+(pos.s+1)+' 弦')
 let hit=b.hits?.find(h=>h[0]===pos.x);$('hit').value=hit?hit[2]||'body':''
 if($('autoPercRow')){
  const hasNotesHere=hasPitch(c)
  const hasDeadOrPercStroke=hasNotesHere&&(!!c.am||!!c.slap||!!c.boardSlap||!!c.thumb||c.mode==='mute'||c.f.some((fv,si)=>fv!=null&&c.fx?.[si]?.dead)||!!hit||c.autoPerc!==undefined)
  $('autoPercRow').hidden=!hasDeadOrPercStroke
  if(hasDeadOrPercStroke){
   const pct=Math.round((typeof columnAutoPercLevel==='function'?columnAutoPercLevel(c):1)*100)
   range('autoPerc',pct)
   if($('autoPercV'))$('autoPercV').textContent=pct===0?(en?'Off':'关'):(pct+'%')
   if($('autoPercToggle')){
    const off=pct===0
    $('autoPercToggle').classList.toggle('on',off)
    $('autoPercToggle').setAttribute('aria-pressed',String(off))
    $('autoPercToggle').textContent=off?(en?'Off':'已关'):(en?'Mute':'停用')
   }
  }
 }
 let isPM=hit&&(hit[2]==='pm'||(project.pmBass&&(((!hit[2]||hit[2]==='body')&&hit[3]==null)||(hit[2]==='tap'&&b.annotations?.[pos.x]==='底'))))
 let config=hit&&hit[2]!=='slap'&&!isPM?hitInfo(hit):null
 const rawAnn=String(b.annotations?.[pos.x]||'').replace(/(?:^|\s*·?\s*)小轮扫[2345](?=\s|$|·)/g,'').trim()
 $('annotation').textContent=rawAnn
 $('annotation').title=rawAnn
 if($('beatTextBtn')){
  $('beatTextBtn').textContent=rawAnn?(rawAnn.length>14?rawAnn.slice(0,13)+'…':rawAnn):(en?'Add Text…':'添加标注…')
  $('beatTextBtn').classList.toggle('on',!!rawAnn)
 }
 if($('beatTextClear'))$('beatTextClear').hidden=!rawAnn
 $('resonate').classList.toggle('on',project.resonate!==false)
 $('pmBass').classList.toggle('on',!!project.pmBass)
 $('am').classList.toggle('on',!!c.am&&c.mode==='pick');$('amDown').classList.toggle('on',!!c.am&&c.mode==='down');$('th').classList.toggle('on',!!c.tapH)
 if($('amUp')){
  $('amUp').classList.toggle('on',!!c.am&&c.mode==='up')
  $('amUp').disabled=!c.f.some(n=>n!==null)
 }
 if($('amModBtn')){
  $('amModBtn').classList.toggle('on',!!(c.am&&(c.glance||c.nearBridge||c.muteHigh)))
  $('amModBtn').disabled=!c.f.some(n=>n!==null)
 }
 if($('muteStopBtn')){
  const hasStopHere=!hasPitch(c)&&Array.isArray(b.stops)&&b.stops.includes(pos.x)
  $('muteStopBtn').classList.toggle('on',hasStopHere)
  $('muteStopBtn').disabled=hasPitch(c)
 }
 if($('strumSpeed')){
  const strCount=c.f.filter(v=>v!=null).length
  const canSpread=strCount>=2&&(c.mode==='down'||c.mode==='up'||c.arpeggio==='down'||c.arpeggio==='up')&&!c.am&&!c.roll&&!c.tambora&&!c.tapH&&!boardStroke(c)
  $('strumSpeed').disabled=!canSpread
  if(!canSpread){
   $('strumSpeed').value='auto'
  }else if(c.brushTicks!=null&&c.brushTicks>0){
   $('strumSpeed').value='custom'
  }else if(c.spread!=null){
   const presets=[0.035,0.065,0.11,0.17]
   const matched=presets.find(pv=>Math.abs(c.spread-pv)<0.004)
   $('strumSpeed').value=matched!=null?String(matched):'custom'
  }else{
   $('strumSpeed').value='auto'
  }
 }
 $('boardSlap').classList.toggle('on',boardStroke(c))
 $('thumbAttack').classList.toggle('on',!!c.thumb)
 $('thumbAttack').disabled=!c.thumb&&(!!(c.am||c.tapH||c.slap||c.roll)||(c.f[5]!=null&&!c.fx?.[5]?.dead))
 $('lightMute').classList.toggle('on',c.returnStyle==='light'&&isDeadStroke(c))
 $('deadNote').disabled=c.f[pos.s]==null;$('deadNote').classList.toggle('on',!!c.fx?.[pos.s]?.dead)
 $('rub').disabled=project.resonate===false
 let slides=Object.values(c.fx||{}).filter(f=>f.slide)
 let sliding=c.fx?.[pos.s]?.slide?c.fx[pos.s]:slides[0]
 $('soloSlide').disabled=!sliding&&!Object.values(c.fx||{}).some(f=>f.entry)
 $('landing').disabled=!sliding
 $('landing').value=!sliding?'':!c.fx?.[pos.s]?.slide&&slides.some(f=>!!f.slideLegato!==!!sliding.slideLegato)?'mixed':sliding.slideLegato?'legato':'pick'
 if(sliding?.exit){$('landing').disabled=true;$('landing').value='exit'}
 $('landing').title=en?(c.fx?.[pos.s]?.slide?'Edit slide landing on string '+(pos.s+1)+' only':'Edit slide landing for all sliding strings on this beat'):(c.fx?.[pos.s]?.slide?'仅修改当前第 '+(pos.s+1)+' 弦的落点':'修改此列所有滑弦的落点')
 $('travelMs').disabled=!sliding;$('travelMs').value=sliding?.travelMs||0
 $('motion').disabled=!sliding;$('motion').value=sliding?.motion||'auto'
 if($('graceSlideBtn')){
  $('graceSlideBtn').disabled=!sliding
  $('graceSlideBtn').classList.toggle('on',!!(sliding&&c.graceSlide))
 }
 $('amDown').disabled=$('am').disabled=!c.f.some(n=>n!==null);$('th').disabled=!c.tapH&&!c.f.some((n,s)=>[5,7,12,19].includes(n)||c.fx?.[s]?.harmonicType===2)
 if(!c.tapH&&Object.values(c.fx||{}).some(v=>v.harmonicType===2))$('th').disabled=true
 $('configureHit').disabled=false
 const hitEn=window.GENMU_STRIKE_EN
 $('configureHit').textContent=isPM?(en?'Palm · Soundhole':'掌根 · 音孔上方'):config?(en&&hitEn?hitEn.spots[config.spot].name+' · '+hitEn.hands[config.hand].name:spots[config.spot].name+' · '+hands[config.hand].name):(en?'Hit Setup…':'敲击设置')
 let effect=c.fx?.[pos.s]||{}
 const entry=$('entry'),atFret=c.f[pos.s]
 entry.disabled=!(atFret>0)||effect.pitch!=null||!!(effect.dead||effect.tapH||effect.mute||effect.bend||effect.slide||effect.glideIn||effect.link||c.mode==='mute'||c.am||c.roll)
 entry.value=effect.entry||0
 for(let opt of entry.options)opt.disabled=atFret+Number(opt.value)<0||atFret+Number(opt.value)>36
 $('vibrato').disabled=!(c.f[pos.s]>0)||effect.pitch!=null||!!(effect.dead||effect.mute||effect.neckVib||effect.bend||c.mode==='mute')
 $('vibrato').classList.toggle('on',!!(effect.vib||effect.neckVib))
 $('single').disabled=$('handAction').disabled=c.f[pos.s]===null||!!effect.dead
 $('roll').value=c.roll||0;$('roll').classList.toggle('fan',!!c.roll)
 $('roll').disabled=!c.roll&&(!!c.am||!!c.tapH||!!c.slap||c.mode==='mute'||c.f.filter((f,s)=>f!==null&&!c.fx?.[s]?.dead&&!c.fx?.[s]?.slide&&!c.fx?.[s]?.glideIn&&!c.fx?.[s]?.link).length<2)
 $('plain').disabled=!c.roll
 $('handAction').value=effect.hold||'auto'
 $('nail').disabled=c.f[pos.s]==null||!!(c.am||c.slap||c.mode==='mute'||effect.mute||effect.dead||effect.link||effect.legato||effect.glideIn||effect.tapH)
 nailValue(effect.nail??-1)
 if($('pluckPos')){
  $('pluckPos').disabled=c.f[pos.s]==null||!!effect.dead
  pluckPosValue(effect.pluckPos??-1)
 }
 if($('releaseMs')){
  $('releaseMs').disabled=c.f[pos.s]==null||!!effect.dead
  releaseMsValue(effect.releaseMs??0)
 }
 $('buzzMode').disabled=c.f[pos.s]==null||!!(c.slap||c.tapH||c.mode==='mute'||effect.mute||effect.dead||effect.glideIn||effect.pitch!=null||effect.bend||c.glance)
 $('buzzName').textContent=en?('Str '+(pos.s+1)+' · Buzz'):((pos.s+1)+' 弦 · 打品')
 $('buzzMode').value=effect.buzzMode||'off'
 $('buzzMode').title=effect.glideIn?(en?'Set buzz on the slide start note':'在连滑起点设置打品'):(en?'Clean by default. Choose Dynamic, Light, or Heavy to enable fret buzz':'默认干净。选随力度、轻碰或突出才启用打品')
 $('buzzV').value=project.buzz?project.buzz+'%':(en?'Off':'关')
 if($('lhFinger')){
  const fDisabled=c.f[pos.s]==null||!!effect.dead
  const curFinger=Number.isInteger(effect.finger)&&effect.finger>=0&&effect.finger<=4?String(effect.finger):''
  $('lhFinger').querySelectorAll('button[data-finger]').forEach(btn=>{
   btn.disabled=fDisabled
   const on=!fDisabled&&btn.dataset.finger===curFinger
   btn.classList.toggle('on',on)
   btn.setAttribute('aria-pressed',String(on))
  })
 }
 if($('rhFinger')){
  const rfDisabled=c.f[pos.s]==null||!!effect.dead
  const curRh=Number.isInteger(effect.rhFinger)&&effect.rhFinger>=0&&effect.rhFinger<=4?String(effect.rhFinger):''
  $('rhFinger').querySelectorAll('button[data-rh-finger]').forEach(btn=>{
   btn.disabled=rfDisabled
   const on=!rfDisabled&&btn.dataset.rhFinger===curRh
   btn.classList.toggle('on',on)
   btn.setAttribute('aria-pressed',String(on))
  })
 }
 $('oneName').textContent=en?('Str '+(pos.s+1)+' · Note Vel'):((pos.s+1)+' 弦 · 单音力度')
 range('single',effect.force||0);$('singleV').value=$('single').disabled?'—':(effect.force||(en?'Auto':'自动'))
 const written=editableBeatAt(b,pos.x),rest=!!written?.rest&&!hasPitch(c)
 const hitOnly=!!hit&&!hasPitch(c)&&!rest&&!written?.tie
 const noteLength=window.GTPEditor?.autoShift?written?.len??effect.len:effect.len??written?.len
 const duration=rest||hitOnly?written?.len:effect.naturalLength?0:noteLength||0
 const lengthControl=$('length')
 lengthControl.previousElementSibling.textContent=rest?(en?'Rest Dur':'休止时值'):hitOnly?(en?'Hit Duration':'敲击时值'):(en?'Duration':'音符时值')
 lengthControl.title=hitOnly?(en?'Hit duration':'敲击时值'):(en?'Current string note duration':'当前弦音符时长')
 lengthControl.setAttribute('aria-label',lengthControl.title)
 lengthControl.options[0].disabled=rest||hitOnly
 const lenKey=(written?.tuplet===6&&[80,160,320].includes(duration))?(duration+':6'):String(duration)
 const validLenKeys=['0','96','120','160','192','210','240','320','360','384','420','480','640','720','768','840','960','1440','1680','1920','2880','3360','3840','80:6','160:6','320:6']
 lengthControl.value=validLenKeys.includes(lenKey)?lenKey:'-1'
 lengthControl.disabled=c.f[pos.s]===null&&!rest&&!hitOnly
 const barCapos=activeBarCapos(pos.i,pos.x)
 const barTuning=activeBarTuning(pos.i,pos.x)
 const strCapo=barCapos[pos.s]||0
 const strOpen=(barTuning[pos.s]??std[pos.s])+strCapo
 const isAH=typeof stoppedHarmonic==='function'?stoppedHarmonic(effect,strOpen,c.f[pos.s]):octaveHarmonic(effect,strOpen,c.f[pos.s])
 $('ah').classList.toggle('on',isAH&&!effect.tapH)
 $('ah').disabled=c.f[pos.s]==null||!!(c.slap||c.tapH||c.am||c.roll||c.mode==='mute'||effect.mute||effect.dead||effect.slide||effect.glideIn||effect.link||effect.legato||effect.bend)
 let f=c.f[pos.s],m=c.fx?.[pos.s]?.pitch??(strOpen+f)
 const absDisplay=isAbsoluteFretMode()&&strCapo>0&&f!=null&&f>0
 const dispFret=absDisplay?f+strCapo:f
 $('detail').textContent=en
  ?(boardStroke(c)?'Fretboard & Top Slap':c.returnStyle==='light'&&isDeadStroke(c)?'Light Muted':f===null?'Empty Beat':c.fx?.[pos.s]?.dead?'Dead Note':(absDisplay?'Board ':'')+'Fret '+dispFret+' · '+(c.fx?.[pos.s]?.pitch?'Harm ':'')+pitch(m)+(Math.floor(m/12)-1))
  :(boardStroke(c)?'指板末端与面板同拍':c.returnStyle==='light'&&isDeadStroke(c)?'轻闷扫':f===null?'空白谱格':c.fx?.[pos.s]?.dead?'制音':(absDisplay?'指板 ':'')+dispFret+' 品  ·  '+(c.fx?.[pos.s]?.pitch?'泛音 ':'')+pitch(m)+(Math.floor(m/12)-1))
 if(isAH){
  const ahTouch=effect.touch!=null&&effect.touch>f?(absDisplay?effect.touch+strCapo:effect.touch):(dispFret+12)
  $('detail').textContent=en
   ?('Fret '+dispFret+(effect.tapH?' · Tap ':' · Touch ')+ahTouch+(effect.tapH?' · T.H. ':' · A.H. ')+pitch(m)+(Math.floor(m/12)-1))
   :('按 '+dispFret+(effect.tapH?' · 拍 ':' · 触 ')+ahTouch+(effect.tapH?' 品 · T.H. ':' 品 · A.H. ')+pitch(m)+(Math.floor(m/12)-1))
 }
 else if(effect.verifyNode)$('detail').textContent+=en?' · Verify node':' · 触点待核'
 document.querySelectorAll('[data-m]').forEach(el=>el.classList.toggle('on',!c.am&&el.dataset.m===c.mode))
 syncNeckCapo()
 range('velocity',c.v);light(c);inspectNote(f,m,c)
 if(absDisplay){
  if($('fretValue'))$('fretValue').value=dispFret
  if($('notePos'))$('notePos').textContent=en?('Str '+(pos.s+1)+' · Board Fret '+dispFret):((pos.s+1)+' 弦  ·  指板 '+dispFret+' 品')
 }
 $('undo').disabled=!undo.length;$('redo').disabled=!redo.length
 if($('menuUndo'))$('menuUndo').disabled=!undo.length
 if($('menuRedo'))$('menuRedo').disabled=!redo.length
 const noteOnly=$('noteOnlyBlock'),emptyHint=$('emptyNoteHint')
 if(noteOnly)noteOnly.hidden=f===null
 if(emptyHint)emptyHint.hidden=f!==null
 refreshTouch();$('erase').disabled=!eraseTarget(b,pos.x,pos.s);$('clear').disabled=!b.cols[pos.x]&&!hit
 meterFeedback()
 if(!running)clock(nowAt())
 window.__v2Refresh?.()
}
let scoreVoices=new Map()
function showSaveState(){
 $('dirty').textContent=dirty?'·':''
 scoreTabs?.sync()
}
function redraw(){
 showSaveState()
 if(typeof ensureMultiTrack==='function')ensureMultiTrack(project)
 if(typeof syncActiveTrack==='function')syncActiveTrack(project)
 tm=timing(project);$('bpm').value=project.bpm;$('title').value=project.title
 scoreVoices=melodyPlan(project,tm)
 syncNeckCapo()
 range('hitVolume',project.hitVolume??74);$('hitVolume').disabled=!project.withBody;$('body').classList.toggle('on',!!project.withBody)
 for(let k in toneDefaults)range(k,project[k])
 setupParts();drawPages();drawGrid();updateTone();drawBook()
}
function snapshot(){return JSON.stringify([project,pos])}
function checkpoint(){
 halt();undo.push(snapshot());if(undo.length>100)undo.shift();redo=[];dirty=true
}
function historyMove(a,b){
 if(!a.length)return;halt();region=null;resumeLimit=0;b.push(snapshot());[project,pos]=JSON.parse(a.pop());if(typeof ensureMultiTrack==='function')ensureMultiTrack(project);dirty=JSON.stringify(project)!==savedScore;redraw()
}
function change(fn,editBeat=true){
 const count=project.bars.length,barBefore=current(),barIdxBefore=pos.i,x=pos.x,before=!!hasPitch(barBefore.cols[x]),priorTie=beatAt(barBefore,x)?.tie?beatAt(barBefore,x).len:0
 checkpoint();fn()
 const edited=current()?.cols[pos.x]
 if(edited?.thumb&&(edited.f[5]==null||!edited.fx?.[5]?.dead||edited.am||edited.tapH||edited.roll||edited.slap))delete edited.thumb
 if(project.bars.length!==count)region=null
 else if(editBeat&&current()===barBefore&&pos.x===x){
  noteTimeChanged(barBefore,x,before)
  if(priorTie&&!beatAt(barBefore,x)?.tie)window.GTPEditor?.reconcileRemovedTie?.(project,barIdxBefore,x,priorTie)
 }
 const b=current()
 if(b?.stops)b.stops=b.stops.filter(x=>!hasPitch(b.cols[x]))
 if(typeof syncActiveTrack==='function')syncActiveTrack(project)
 if(window.CommandKit?.autoDraft)CommandKit.autoDraft.schedule(project)
 redraw()
}
function selectCell(i,x,s,keepPreview=false){
 if(region&&(i<region.lo||i>=region.hi))setRegion(null)
 if(!keepPreview||running)halt(true);let old=page();pos={i,x,s};if(typeof window.__v2Redraw==='function'){refresh()}else if(old!==page()||!$('c'+i+'_'+x)){drawPages();drawGrid()}else refresh()
}
function jump(i,x){
 let was=running,limit=resumeLimit;selectCell(i,x,pos.s);if(was)start(nowAt(),i<limit&&i>=partStart?limit:0,partStart)
}
const percussionLanes=['tap','slap','body','pm']
function percussionHitAt(b,x,lane){
 const type=percussionLanes[lane]
 return b.hits?.find(h=>h[0]===x&&_normGpHitKind(h,project.pmBass)===type)
}
function eraseTarget(b,x,s){
 if(activeTrackOf(project)?.kind==='percussion')return percussionHitAt(b,x,s)
 const c=b.cols[x]
 // An empty string in a chord never selects the accompanying body hit.
 if(hasPitch(c))return c.f[s]!=null?c:null
 return b.hits?.find(h=>h[0]===x)
}
function setCellFret(c,f){
 if(c.f[pos.s]!==null)unlinkCell(pos.s)
 else{
  const ghost={i:pos.i,x:pos.x,s:pos.s},l=nearby(ghost,-1),r=nearby(ghost,1)
  if(l&&!l.fx.exit&&linkType(l,r))dropLink(l,r)
 }
 c.f[pos.s]=f
 if(c.fx)delete c.fx[pos.s]
 if(c.roll&&c.f.filter(f=>f!=null).length<2)clearRoll(c)
 if(c.tapH&&!Object.values(c.fx||{}).some(f=>f.tapH))delete c.tapH
 current().name=''
}
function eraseCell(){
 const b=current(),{x,s}=pos,c=b.cols[x],target=eraseTarget(b,x,s)
 if(!target)return
 const r=beatAt(b,x)
 const otherPitch=c?.f.some((f,i)=>f!=null&&(target!==c||i!==s))
 const otherHit=b.hits?.some(h=>h[0]===x&&h!==target)
 const keep=otherPitch||otherHit||r?.rest||r?.tie
 const implicit=keep&&!r&&target===c?rhythmEvents(b).find(e=>e.x===x):null
 const shift=!keep&&!b.stops?.includes(x)&&window.GTPEditor?.autoShift?durationShift(b,x,0):null
 change(()=>{
  if(target===c){
   setCellFret(c,null)
   if(!hasPitch(c))delete b.cols[x]
  }else{
   b.hits=b.hits.filter(h=>h!==target)
  }
  if(keep){
   // Deleting the shortest string must not resize a legacy chord or its hit.
   if(implicit&&!implicit.secondary&&rhythmEvents(b).find(e=>e.x===x)?.len!==implicit.len)pinBeat(b,implicit)
   return
  }
  delete b.cols[x]
  if(r)b.rhythm=b.rhythm.filter(e=>e.x!==x)
  if(b.stops?.includes(x))return
  if(b.annotations)delete b.annotations[x]
  if(shift&&!shift.blocked)shiftDurationTail(b,shift)
 },false)
 if(shift?.blocked)notify(window.GenmuI18n?.getLang?.()==='en'?'Erased without shifting to preserve other events.':'已擦除，为保留其他声部或记号，后续拍点未移动。')
}
function put(f){
 if(f==null)return eraseCell()
 change(()=>setCellFret(current().cols[pos.x]??=column(defaultMode,defaultV),f))
 previewNote(pos.s,f,getCol())
}
function move(dx,ds){
 let {i,x,s}=pos,cols=columns(i),idx=cols.indexOf(x)+dx
 if(idx<0&&i>0){i--;x=columns(i).at(-1)}
 else if(idx>=cols.length&&i+1<project.bars.length){i++;x=0}
 else x=cols[idx]??x
 const maxS=(typeof activeTrackOf==='function'&&activeTrackOf(project)?.kind==='percussion')?3:5
 selectCell(i,x,clamp(s+ds,0,maxS))
}
let running=false,serial=0,zero=0,paused=null,timer=0,markers=[],previewSerial=0,previous=-1
let playbackClockWorker=null,playbackClockCb=null,activePlaybackTick=null,activePlaybackResync=null,needsUiResync=false
let pendingDisconnects=[],pendingDisconnectTimer=0
let _clockLastElapsed=-1,_clockLastTotal='',_clockLastPermille=-1
function ensurePlaybackClockWorker(){
 if(playbackClockWorker)return playbackClockWorker
 if(typeof Worker!=='function'||typeof Blob!=='function'||typeof URL==='undefined'||typeof URL.createObjectURL!=='function')return null
 try{
  const src='let id=0;self.onmessage=e=>{const m=e.data;if(!m)return;if(m.cmd==="start"){clearInterval(id);id=setInterval(()=>self.postMessage("tick"),m.ms||25)}else if(m.cmd==="stop"){clearInterval(id);id=0}};'
  const url=URL.createObjectURL(new Blob([src],{type:'text/javascript'}))
  let w
  try{w=new Worker(url)}finally{URL.revokeObjectURL(url)}
  w.onmessage=()=>{const fn=playbackClockCb;if(fn)fn()}
  w.onerror=()=>{
   try{w.terminate()}catch{}
   if(playbackClockWorker===w)playbackClockWorker=null
   if(playbackClockCb&&!timer)timer=setInterval(playbackClockCb,25)
  }
  playbackClockWorker=w
  return w
 }catch{
  return null
 }
}
function startPlaybackClock(fn,ms=25){
 stopPlaybackClock()
 playbackClockCb=fn
 const w=ensurePlaybackClockWorker()
 if(w){
  w.postMessage({cmd:'start',ms})
  timer=0
 }else{
  timer=setInterval(fn,ms)
 }
}
function stopPlaybackClock(){
 playbackClockCb=null
 clearInterval(timer);timer=0
 if(playbackClockWorker){
  try{playbackClockWorker.postMessage({cmd:'stop'})}catch{}
 }
}
function queueVoiceCleanup(stopFn,atTime){
 if(typeof stopFn?.cleanup!=='function')return
 pendingDisconnects.push({cleanup:stopFn.cleanup,at:atTime})
}
function drainPendingDisconnects(now,force=false){
 if(!pendingDisconnects.length)return
 let keep=0
 for(let i=0;i<pendingDisconnects.length;i++){
  const item=pendingDisconnects[i]
  if(force||item.at<=now){
   try{item.cleanup()}catch{}
  }else{
   pendingDisconnects[keep++]=item
  }
 }
 pendingDisconnects.length=keep
}
if(typeof document!=='undefined'&&typeof document.addEventListener==='function'&&typeof window!=='undefined'&&!window.__genmuPlaybackVisBound){
 window.__genmuPlaybackVisBound=true
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden){
   if(running&&typeof activePlaybackTick==='function')activePlaybackTick()
  }else{
   if(typeof resumeAudioIfNeeded==='function')resumeAudioIfNeeded()
   if(running){
    if(typeof activePlaybackTick==='function')activePlaybackTick()
    if(typeof activePlaybackResync==='function')activePlaybackResync()
    if(typeof watchLevels==='function')watchLevels()
   }
  }
 })
}
function updateTone(){
 if(typeof syncPreviewBus==='function')syncPreviewBus(project)
 if(!preview)return
 if(preview.updateTone)preview.updateTone(project,audio.currentTime)
 else{
  preview.hits.gain.setTargetAtTime((project.hitVolume??74)/74,audio.currentTime,.015)
  preview.tone.gain.setTargetAtTime((project.tone-50)*.21,audio.currentTime,.015)
  preview.wet.gain.setTargetAtTime(project.room*.0082,audio.currentTime,.015)
 }
}
function clock(t,force=false){
 const totalTime=tm?.time||0
 const ratio=totalTime>0?clamp(t/totalTime,0,1):0
 const permille=Math.round(ratio*1000)
 if(force||permille!==_clockLastPermille){
  _clockLastPermille=permille
  $('playhead').style.left=(permille/10)+'%'
  range('seek',Math.round(ratio*100000))
 }
 const sec=Math.max(0,Math.floor(t))
 if(force||sec!==_clockLastElapsed){
  _clockLastElapsed=sec
  $('elapsed').textContent=pad(Math.floor(sec/60))+':'+pad(sec%60)
 }
 const totalSec=Math.max(0,Math.floor(totalTime+.000001))
 const totalStr=pad(Math.floor(totalSec/60))+':'+pad(totalSec%60)
 if(force||totalStr!==_clockLastTotal){
  _clockLastTotal=totalStr
  $('total').textContent=totalStr
 }
}
function halt(skipRefresh=false){
 const wasRunning=running
 $('playPart').classList.remove('hearing');$('playPart').textContent=window.GenmuI18n?.t?GenmuI18n.t('试听本段'):'试听本段'
 if(preview){let g=preview.phrasing.gain;g.cancelScheduledValues(0);g.setValueAtTime(1,audio.currentTime)}
 serial++;previewSerial++;stopPlaybackClock();activePlaybackTick=null;activePlaybackResync=null;needsUiResync=false
 running=false;document.body.classList.remove('playingNow');paused=null
 if(typeof disposeResonanceSessions==='function')disposeResonanceSessions()
 if(window.PracticeKit?.metronome)PracticeKit.metronome.cancelCountIn()
 if(window.StudioTools?.audioSync)StudioTools.audioSync.syncPause()
 if(window.ScoreCanvas)ScoreCanvas.clearPlayhead()
 const releaseAt=audio?audio.currentTime+0.18:0
 for(let n of active){n.stop();queueVoiceCleanup(n.stop,releaseAt)}
 active=[]
 if(pendingDisconnects.length){
  clearTimeout(pendingDisconnectTimer)
  pendingDisconnectTimer=setTimeout(()=>drainPendingDisconnects(audio?audio.currentTime:Infinity,true),180)
 }
 $('play').innerHTML=icon('play');$('status').textContent=''
 document.querySelector('.playing')?.classList.remove('playing')
 if(wasRunning&&!skipRefresh&&typeof refresh==='function')refresh()
}
function playVoice(e,buf,start,cycle=null){
 if(e.trackIndex==null)e.trackIndex=Number.isInteger(project?.activeTrack)?project.activeTrack:0
 watchLevels()
 const stop=voice(audio,preview,e,buf,start)
 const end=Math.max(e.end+start+.1,Number.isFinite(stop?.endAt)?stop.endAt:0)
 active.push({cycle,stop,end,s:e.s})
}
function collectSessionIds(notes){
 const ids=new Set()
 if(!Array.isArray(notes))return ids
 for(const e of notes){
  const sid=e?.id?.sessionId
  if(Number.isInteger(sid))ids.add(sid)
 }
 return ids
}
async function audition(c,includeHit=false){
 let h=includeHit&&project.withBody&&current().hits?.find(h=>h[0]===pos.x)
 let sfxAt=includeHit?(current().sfx||[]).filter(se=>se[0]===pos.x).map(se=>[0,...se.slice(1)]):[]
 if(running)halt()
 if(!h&&!sfxAt.length&&!c.f.some(n=>n!==null)){notify('当前列没有音符');return}
 context();let token=++previewSerial
 // Include the destination of the slide at its score tempo. Keep selected
 // string auditions out of any other voice or global tempo automation.
 let chord=clone(c),b={...bar(),cols:{0:chord},hits:h?[[0,...h.slice(1)]]:[],...(sfxAt.length?{sfx:sfxAt}:{})}
 let activeTempo=60/960/(tm.at(tm.bars[pos.i].tick+pos.x+1)-nowAt())
 const barCapos=activeBarCapos(pos.i,pos.x),uniformCapo=isUniformCapoSafe(barCapos)
 const trSrc=typeof activeTrackOf==='function'?activeTrackOf(project)||project:project
 let p
 if(chord._pegPreview){
  const pv=chord._pegPreview
  delete chord._pegPreview
  const pvBase=Array.isArray(pv.tuning)&&pv.tuning.length===6?pv.tuning:[...(project.tuning||std)]
  const pvCarry=[]
  for(let s=0;s<6;s++){
   if(Math.abs(pvBase[s]-Math.round(pvBase[s]))>1e-6)pvCarry.push([s,pvBase[s],pvBase[s],0])
  }
  b.tuningChanges=[[0,pv.s,Math.round(pv.targetMidi),Math.max(0,Math.round(pv.rampTicks||0))]]
  p={...project,bpm:activeTempo,tuning:pvBase.map(v=>clamp(Math.round(v),15,95)),bars:[b],capo:0}
  if(pvCarry.length)p.tuningCarry=pvCarry;else delete p.tuningCarry
  delete p.capos
 }else{
  const audTuning=typeof effectiveTuningAt==='function'?effectiveTuningAt(trSrc,pos.i,pos.x,{settled:false,exact:true}):[...(project.tuning||std)]
  const audCarry=[]
  const audChanges=[]
  if(typeof buildTuningTimeline==='function'){
   const tl=buildTuningTimeline(trSrc)
   const absStart=(tl.barStarts[pos.i]||0)+pos.x
   const maxSpan=3840
   const trBars=Array.isArray(trSrc.bars)?trSrc.bars:[]
   for(let bi=pos.i;bi<trBars.length;bi++){
    const bStart=tl.barStarts[bi]||0
    if(bStart>=absStart+maxSpan)break
    const tcs=trBars[bi]?.tuningChanges
    if(!Array.isArray(tcs))continue
    for(const e of tcs){
     const absT=bStart+Math.round(Number(e[0])||0)
     if(absT>=absStart&&absT<absStart+maxSpan){
      audChanges.push([absT-absStart,e[1],e[2],e[3]||0])
     }
    }
   }
   for(let s=0;s<6;s++){
    const hasAt0=audChanges.some(e=>e[0]===0&&e[1]===s)
    if(hasAt0){
     const inM=tl.openMidiAtTick(s,absStart,{settled:false,excludeAt:true})
     if(Math.abs(inM-Math.round(audTuning[s]))>1e-6)audCarry.push([s,inM,inM,0])
    }else{
     const act=tl.activeRampAtTick(s,absStart)
     if(act){
      audCarry.push([s,audTuning[s],act.toMidi,Math.max(1,Math.round(act.endTick-absStart))])
     }else if(Math.abs(audTuning[s]-Math.round(audTuning[s]))>1e-6){
      audCarry.push([s,audTuning[s],audTuning[s],0])
     }
    }
   }
  }
  if(audChanges.length)b.tuningChanges=audChanges.sort((u,v)=>(u[0]-v[0])||(u[1]-v[1]))
  p={...project,bpm:activeTempo,tuning:audTuning.map(v=>clamp(Math.round(v),15,95)),bars:[b],capo:uniformCapo?barCapos[0]:0}
  if(audCarry.length)p.tuningCarry=audCarry;else delete p.tuningCarry
  if(uniformCapo)delete p.capos;else p.capos=[...barCapos]
 }
 if(chord.pairDemo){
  const {s,f,x,v,fx}=chord.pairDemo
  delete chord.pairDemo
  let target=b.cols[x]=column('pick',v);target.f[s]=f
  target.fx={[s]:{...fx,len:960,hold:'lift'}}
  for(let k of ['slide','exit','slideLegato','travelMs'])delete target.fx[s][k]
  b.len=Math.max(b.len,x+960)
 }else for(let [s,fx] of Object.entries(chord.fx||{}))if(fx.slide&&!fx.exit&&chord.f[s]!=null){
  let x=fx.len=clamp(fx.len||step,1,3840),f=chord.f[s]+fx.slide
  if(f<0||f>36)continue
  b.len=Math.max(b.len,x+960)
  let d=b.cols[x]??={...column('pick',chord.v),fx:{}}
  d.f[s]=f;d.fx[s]={len:960,glideIn:!!fx.slideLegato,hold:'lift'}
 }
 const previewNotes=performanceNotes(p,timing(p))
 const contextRoles=scoreVoices.get(getCol())
 for(const e of previewNotes){
  if(e.s<6&&e.beat===0&&c.mode==='pick'&&c.f[e.s]===getCol().f[e.s]&&contextRoles)
   e.roleDb=contextRoles[e.s]??0
 }
 let ev=firstStringEngine.arrange(p,previewNotes)
 try{
  let buffers=await Promise.all(ev.map(eventAudio));if(token!==previewSerial)return
  const nowAudio=audio.currentTime
  drainPendingDisconnects(nowAudio)
  active=active.filter(n=>{
   if(n.end+0.15<=nowAudio){try{n.stop.cleanup?.()}catch{};return false}
   if(n.s>=6||c.f[n.s]!=null){n.stop();queueVoiceCleanup(n.stop,nowAudio+0.18);return false}
   return true
  })
  if(pendingDisconnects.length&&!running){
   clearTimeout(pendingDisconnectTimer)
   pendingDisconnectTimer=setTimeout(()=>{if(audio)drainPendingDisconnects(audio.currentTime,false)},200)
  }
  let base=audio.currentTime+.01
  ev.forEach((e,i)=>playVoice(e,buffers[i],base));light(c,true)
  clearTimeout(flashTimer);flashTimer=setTimeout(()=>{if(!running)light(getCol())},850)
 }catch(e){notify(e.message)}
}
function previewNote(s,f,source){
 let c={...(source||column(defaultMode,defaultV)),f:Array(6).fill(null)};c.f[s]=f;audition(c)
}
function makeMarkers(){
 markers=[]
 project.bars.forEach((b,i)=>{for(let x of columns(i))markers.push({i,x,t:tm.at(tm.bars[i].tick+x)})})
}
function showAt(t,force=false){
 if(!markers.length)return
 let l=0,h=markers.length;while(l+1<h){let j=(l+h)>>1;if(markers[j].t<=t)l=j;else h=j}
 const isHidden=typeof document!=='undefined'&&document.hidden
 if(!force&&isHidden){
  if(l!==previous){
   previous=l
   let {i,x}=markers[l]
   pos={i,x,s:pos.s}
  }
  needsUiResync=true
  return
 }
 const resync=force||needsUiResync
 if(resync)needsUiResync=false
 if(resync||l!==previous){
  previous=l;let {i,x}=markers[l],old=page()
  pos={i,x,s:pos.s}
  if(running&&!force){
   if(typeof window.__v2Follow==='function'){
    window.__v2Follow(i,x,false)
   }else if(page()!==old||!$('c'+i+'_'+x)){
    drawPages()
    drawGrid()
   }
   if(document.body.classList.contains('reading')&&typeof bookFollow==='function')bookFollow()
   const b=current(),en=window.GenmuI18n?.getLang?.()==='en'
   const mText=b.n+'/'+b.d
   if($('meter').textContent!==mText)$('meter').textContent=mText
   const lText=en?('Bar '+(pos.i+1)+' · String '+(pos.s+1)):('第 '+(pos.i+1)+' 小节 · '+(pos.s+1)+' 弦')
   if($('location').textContent!==lText)$('location').textContent=lText
   const counterEl=$('counter')
   if(counterEl){
    const unit=3840/b.d
    const cText=String(pos.i+1).padStart(3,'0')+'.'+pad(1+Math.floor(pos.x/unit))+'.'+String(pos.x%unit).padStart(3,'0')
    if(counterEl.textContent!==cText)counterEl.textContent=cText
   }
  }else{
   if(typeof window.__v2Follow==='function'){
    if(running)window.__v2Follow(i,x,force)
    refresh()
   }else if(page()!==old||!$('c'+i+'_'+x)){
    drawPages()
    drawGrid()
   }else refresh()
  }
  document.querySelector('.playing')?.classList.remove('playing')
  if(running)$('c'+i+'_'+x)?.classList.add('playing')
 }
 clock(t,force)
}
let resumeLimit=0
async function start(from=paused??nowAt(),limit=(paused!=null||running)&&from<(tm.bars[resumeLimit]?.time??tm.time)&&from+.00001>=(tm.bars[partStart]?.time??0)?resumeLimit:0,begin=limit?partStart:0,skipCountIn=false){
 if(!limit||!tm.bars[begin]||limit>project.bars.length){begin=0;limit=0}
 partStart=begin;from=playOrigin=Math.max(from,tm.bars[partStart].time)
 halt(true);context();let token=serial
 running=true;document.body.classList.add('playingNow');$('play').innerHTML=icon('pause');$('status').textContent=window.GenmuI18n?.t?GenmuI18n.t('正在加载录音…'):'正在加载录音…';zero=Infinity
 makeMarkers();previous=-1
 try{
  if(typeof syncActiveTrack==='function')syncActiveTrack(project)
  let selection=limit?(typeof sliceProject==='function'?sliceProject(project,0,limit):{...project,bars:project.bars.slice(0,limit)}):project
  let clock=limit?timing(selection):tm
  resumeLimit=limit
  $('playPart').classList.toggle('hearing',!!limit)
  if(limit)$('playPart').textContent=window.GenmuI18n?.t?GenmuI18n.t('继续全曲'):'继续全曲'
  const arrange=t=>typeof arrangeAll==='function'?arrangeAll(selection,clock,t):firstStringEngine.arrange(selection,performanceNotes(selection,clock,t),t)
  let all=arrange(from),index=0,prefetch=0,loaded=new Map()
  let currentSessionIds=collectSessionIds(all)
  if(all.some(e=>e.fx.physicalString))$('status').textContent=window.GenmuI18n?.t?GenmuI18n.t('准备一弦模型…'):'准备一弦模型…'
  if(!all.length&&!(typeof performanceNotesAll==='function'?performanceNotesAll(selection,clock):performanceNotes(selection,clock)).length)throw Error(window.GenmuI18n?.getLang?.()==='en'?'Add some notes on the score first.':'先在六线谱上写几个音符。')
  let queue=t=>{
   while(prefetch<all.length&&all[prefetch].at<t){
    let e=all[prefetch++],id=eventKey(e)
    if(!loaded.has(id))loaded.set(id,eventAudio(e))
   }
  }
  queue(from+1.8);await Promise.all(loaded.values());if(token!==serial)return
  if(!skipCountIn&&window.PracticeKit?.metronome?.countIn){
   $('status').textContent=window.GenmuI18n?.t?GenmuI18n.t('预备拍…'):'预备拍…'
   const startBar=Math.max(0,clock.bars.findLastIndex(k=>k.time<=from+.001))
   const ok=await PracticeKit.metronome.playCountIn(audio,preview.out,selection,startBar,()=>token!==serial)
   if(!ok||token!==serial)return
  }
  const metroScheduled=new Set()
  zero=audio.currentTime+.08-from;phraseGain(selection,clock,preview,zero,from);$('status').textContent=window.GenmuI18n?.t?GenmuI18n.t('播放中'):'播放中'
  const speedRatio=(project.bpm||86)/(project.base||project.bpm||86)
  if(window.StudioTools?.audioSync?.hasAudio())StudioTools.audioSync.syncPlay(from,speedRatio)
  // Prepare the opening events on the same audio clock before crossing
  // the loop boundary. Reuse ringing voices, with no extra startup delay.
  const loopStart=clock.bars[begin].time,period=clock.time-loopStart
  let nextCycle=null,wrappedCycle=false
  let lastTickPerf=performance.now(),stallBoostUntil=0
  function preloadCycle(horizon=1.2){
   const notes=arrange(loopStart)
   const ready=new Map()
   const preloadUntil=loopStart+Math.max(1.2,horizon+0.5)
   for(const e of notes){
    if(e.at>=preloadUntil)break
    const key=eventKey(e)
    if(!ready.has(key))ready.set(key,eventAudio(e))
   }
   return {notes,ready,cursor:0,guard:{cancelled:false},sessionIds:collectSessionIds(notes)}
  }
  function cancelPreloadedCycle(cycle,nowAudio){
   if(!cycle)return
   cycle.guard.cancelled=true
   active=active.filter(n=>{if(n.cycle!==cycle.guard)return true;n.stop();queueVoiceCleanup(n.stop,nowAudio+0.18);return false})
   if(typeof disposeResonanceSessions==='function'&&cycle.sessionIds){
    for(const sid of cycle.sessionIds){
     if(!currentSessionIds.has(sid))disposeResonanceSessions(sid)
    }
   }
  }
  function schedule(e,buf,offset,cycle=null){
   buf.then(data=>{if(data&&serial===token&&!cycle?.cancelled)playVoice(e,data,offset,cycle)})
      .catch(err=>{if(serial===token&&!cycle?.cancelled){halt();notify(err.message)}})
  }
  function tick(){
   if(token!==serial)return
   const nowPerf=performance.now()
   const dtMs=nowPerf-lastTickPerf
   lastTickPerf=nowPerf
   if(dtMs>120)stallBoostUntil=Math.max(stallBoostUntil,nowPerf+4000)
   const isHidden=typeof document!=='undefined'&&document.hidden
   const wideMode=isHidden||nowPerf<stallBoostUntil
   const scheduleHorizon=wideMode?2.2:0.35
   const prefetchHorizon=wideMode?4.5:2.4
   const loopLookahead=period>0?Math.min(scheduleHorizon,Math.max(0.23,period*0.75)):0.23
   const loopPrepMargin=Math.max(1.15,loopLookahead+0.35)
   const nowAudio=audio.currentTime
   let t=Math.max(playOrigin,nowAudio-zero)
   if(window.PracticeKit?.metronome?.enabled){
    PracticeKit.metronome.scheduleIfEnabled(audio,preview.out,selection,clock,zero,t,Math.min(clock.time,t+Math.max(0.35,scheduleHorizon+0.05)),metroScheduled)
   }
   if(window.StudioTools?.audioSync?.hasAudio()){
    StudioTools.audioSync.syncTick(t,(project.bpm||86)/(project.base||project.bpm||86))
   }
   if(!loop&&nextCycle){
    cancelPreloadedCycle(nextCycle,nowAudio)
    nextCycle=null
   }
   if(loop&&t>=clock.time-loopPrepMargin){
    const rampWillChange=!!window.PracticeKit?.speedTrainer?.peekNextWrap?.(project)?.bpmChanged
    if(rampWillChange){
     if(nextCycle){
      cancelPreloadedCycle(nextCycle,nowAudio)
      nextCycle=null
     }
    }else{
     nextCycle??=preloadCycle(loopLookahead)
     const upcoming=nextCycle.notes
     while(nextCycle.cursor<upcoming.length&&upcoming[nextCycle.cursor].at<Math.min(clock.time,t+loopLookahead-period)){
      const e=upcoming[nextCycle.cursor++]
      schedule(e,nextCycle.ready.get(eventKey(e))||eventAudio(e),zero+period,nextCycle.guard)
     }
    }
    if(t>=clock.time){
     if(wrappedCycle)return
     let restartedForRamp=false
     if(window.PracticeKit?.speedTrainer?.getState().enabled){
      PracticeKit.speedTrainer.onLoopWrap(project,newBpm=>{
       restartedForRamp=tempo(newBpm,{recordHistory:false,restartAtLoopStart:true,skipCountIn:true})
      })
      if(restartedForRamp){wrappedCycle=true;return}
     }
     nextCycle??=preloadCycle(loopLookahead)
     const upcoming=nextCycle.notes
     const wraps=period>0?Math.max(1,Math.floor((t-loopStart)/period)):1
     if(wraps>1){
      nextCycle.guard.cancelled=true
      active=active.filter(n=>{if(n.cycle!==nextCycle.guard)return true;n.stop();queueVoiceCleanup(n.stop,nowAudio+0.18);return false})
     }
     zero+=wraps*period;playOrigin=loopStart;t-=wraps*period;metroScheduled.clear()
     if(typeof disposeResonanceSessions==='function'){
      for(const oldSid of currentSessionIds){
       if(!nextCycle.sessionIds?.has(oldSid))disposeResonanceSessions(oldSid)
      }
     }
     currentSessionIds=nextCycle.sessionIds
     all=upcoming;index=wraps===1?nextCycle.cursor:0;prefetch=index;loaded=nextCycle.ready
     previous=-1;nextCycle=null;phraseGain(selection,clock,preview,zero,loopStart)
     if(window.StudioTools?.audioSync?.hasAudio())StudioTools.audioSync.syncSeek(loopStart,(project.bpm||86)/(project.base||project.bpm||86))
    }
   }
   if(!loop&&t>=clock.time+.44){halt();selectCell(begin,0,pos.s);resumeLimit=0;return}
   drainPendingDisconnects(nowAudio)
   if(active.length){
    let nextActive=[]
    for(let n of active){
     if(n.end+0.15<=nowAudio){try{n.stop.cleanup?.()}catch{}}
     else nextActive.push(n)
    }
    active=nextActive
   }
   if(loaded.size>160){let upcoming=new Set(all.slice(index,prefetch).map(eventKey));for(let id of loaded.keys())if(!upcoming.has(id))loaded.delete(id)}
   queue(t+prefetchHorizon)
   while(index<all.length&&all[index].at<t+scheduleHorizon){
    let e=all[index++],key=eventKey(e),buf=loaded.get(key)
    if(!buf){buf=eventAudio(e);loaded.set(key,buf)}
    schedule(e,buf,zero)
   }
   showAt(Math.min(t,clock.time-.0001))
  }
  activePlaybackTick=tick
  activePlaybackResync=()=>{
   if(token!==serial||!running||!Number.isFinite(zero))return
   showAt(Math.min(Math.max(playOrigin,audio.currentTime-zero),clock.time-.0001),true)
  }
  startPlaybackClock(tick,25);tick()
 }catch(e){if(token===serial){halt();notify(e.message)}}
}
function toggle(){
 if(!running){
  if(region&&paused==null){playRegion();return}
  start();return
 }
 let t=Number.isFinite(zero)?clamp(audio.currentTime-zero,playOrigin,(tm.bars[resumeLimit||tm.bars.length]?.time??tm.time)-.00001):nowAt()
 halt(true);paused=t;showAt(t,true)
}
$('play').onclick=toggle
$('stop').onclick=()=>{resumeLimit=0;selectCell(region?.lo??0,0,pos.s)}
$('home').onclick=()=>{setRegion(null);resumeLimit=0;jump(0,0)}
$('loop').onclick=()=>{
 $('loop').classList.toggle('on',loop=!loop)
 $('loop').setAttribute('aria-pressed',String(loop))
 if(running&&region&&(partStart!==region.lo||resumeLimit!==region.hi))playRegion()
}
$('seek').oninput=()=>{let value=+$('seek').value/100000*tm.time;let play=running;if(region&&(value<edgeTime(region.lo)||value>=edgeTime(region.hi)))setRegion(null);if((!play&&paused==null)||value>=(tm.bars[resumeLimit]?.time??tm.time)||value<(tm.bars[partStart]?.time??0))resumeLimit=0;halt();makeMarkers();showAt(value,true);paused=value;if(play)start(value)}
let oldVol=78
$('vol').oninput=()=>{let v=+$('vol').value;range('vol',v);$('mute').innerHTML=icon(v?'vol':'off');if(preview)preview.out.gain.setTargetAtTime(v/100,audio.currentTime,.009)}
$('mute').onclick=()=>{if(+$('vol').value){oldVol=+$('vol').value;$('vol').value=0}else $('vol').value=oldVol;$('vol').oninput()}
function tempo(v,opts={}){
 const recordHistory=opts.recordHistory!==false
 const restartAtLoopStart=!!opts.restartAtLoopStart
 const skipCountIn=!!opts.skipCountIn
 let was=running,limit=resumeLimit,waiting=paused!=null
 let ratio=(was&&Number.isFinite(zero)?Math.max(playOrigin,audio.currentTime-zero):(paused??nowAt()))*project.bpm
 v=clamp(Math.round(v||project.bpm),20,400)
 if(v===project.bpm)return false
 if(recordHistory){
  change(()=>project.bpm=v)
 }else{
  if(was)halt()
  project.bpm=v
  redraw()
 }
 let t=restartAtLoopStart
  ?(tm.bars[partStart]?.time??0)
  :clamp(ratio/v,limit?tm.bars[partStart].time:0,tm.time)
 if(was)start(t,limit,partStart,skipCountIn)
 else if(waiting){makeMarkers();paused=t;showAt(t,true)}
 return true
}
$('faster').onclick=()=>tempo(project.bpm+1);$('slower').onclick=()=>tempo(project.bpm-1);$('bpm').onchange=()=>tempo(+$('bpm').value)
$('title').onchange=()=>change(()=>project.title=$('title').value.trim()||(window.GenmuI18n?.getLang?.()==='en'?'Untitled':'未命名曲谱'))
$('step').onchange=()=>{halt();step=+$('step').value;drawGrid()}
$('hitVolume').oninput=()=>{project.hitVolume=+$('hitVolume').value;range('hitVolume',project.hitVolume);dirty=true;showSaveState();updateTone()}
$('hit').onchange=()=>{
 let type=$('hit').value
 change(()=>{
  replaceHitsAt(current(),pos.x,type?[[pos.x,68,type]]:[],step)
  if(type)project.withBody=true
 })
 if(type)audition(column(),true)
}
if($('autoPerc')){
 $('autoPerc').oninput=()=>{
  const pct=clamp(Math.round(+$('autoPerc').value),0,100)
  const en=window.GenmuI18n?.getLang?.()==='en'
  range('autoPerc',pct)
  if($('autoPercV'))$('autoPercV').textContent=pct===0?(en?'Off':'关'):(pct+'%')
 }
 $('autoPerc').onchange=()=>{
  const pct=clamp(Math.round(+$('autoPerc').value),0,100)
  change(()=>{
   const col=current().cols[pos.x]
   if(!col)return
   if(pct>=100)delete col.autoPerc
   else col.autoPerc=pct
  })
  audition(column(),true)
 }
}
if($('autoPercToggle'))$('autoPercToggle').onclick=()=>{
 change(()=>{
  const col=current().cols[pos.x]
  if(!col)return
  const cur=typeof columnAutoPercLevel==='function'?columnAutoPercLevel(col):1
  if(cur<=0)delete col.autoPerc
  else col.autoPerc=0
 })
 audition(column(),true)
}
for(let id of ['resonate','pmBass'])$(id).onclick=()=>{let was=running;change(()=>{if(id==='resonate')project.resonate=project.resonate===false;else{project.pmBass=!project.pmBass;project.withBody=true}});if(was)start()}
function auditionSlides(){
 let c=clone(getCol())
 c.f=c.f.map((v,s)=>(c.fx?.[s]?.entry||c.fx?.[s]?.slide)?v:null)
 audition(c,false)
}
$('soloSlide').onclick=auditionSlides
$('landing').onchange=()=>{
 const legato=$('landing').value==='legato',was=running
 change(()=>{
  let c=getCol(),selected=c.fx?.[pos.s]
  for(let j=0;j<6;j++){
   const f=c.fx?.[j]
   if(!f?.slide||f.exit||selected?.slide&&j!==pos.s)continue
   f.slideLegato=legato
   const r=nearby(stringNote(pos.i,pos.x,j),1)
   if(r&&r.f===c.f[j]+f.slide){
    r.c.fx??={};const dest=r.c.fx[j]??={}
    if(legato)dest.glideIn=true;else delete dest.glideIn
   }
  }
 })
 if(was)start();else auditionSlides()
}
for(let id of ['motion','travelMs'])$(id).onchange=()=>{
 const value=id==='motion'?$(id).value:+$(id).value,was=running
 change(()=>{let c=getCol(),sel=c.fx?.[pos.s];for(let f of sel?.slide?[sel]:Object.values(c.fx||{}))if(f.slide)f[id]=value})
 if(was)start();else audition(getCol(),true)
}
$('plain').onclick=()=>{let c=clone(getCol());delete c.roll;audition(c,true)}
function clearRoll(c){
 if(!c.roll)return
 delete c.roll
 let a=current().annotations
 if(a?.[pos.x]){
  a[pos.x]=a[pos.x].replace(/小轮扫[2345]/g,'').trim()
  if(!a[pos.x])delete a[pos.x]
 }
}
$('roll').onchange=()=>{
 let count=+$('roll').value,c=getCol()
 change(()=>{
  if(count){c.roll=count;if(c.mode==='pick')c.mode='down';delete c.tambora;delete c.arpeggio;delete c.spread;delete c.brushTicks}
  else delete c.roll
  // Clean up any legacy pre-PR44 auto-injected 小轮扫N token without polluting user annotations
  let a=current().annotations
  if(a?.[pos.x]){
   let cleaned=a[pos.x].replace(/(?:^|\s*·?\s*)小轮扫[2345](?=\s|$|·)/g,'').trim()
   if(cleaned)a[pos.x]=cleaned;else delete a[pos.x]
   if(!Object.keys(a).length)delete current().annotations
  }
 })
 audition(getCol(),true)
}
function setNailStrike(mode){
 change(()=>{
  let c=getCol(),enable=!c.am||mode!==c.mode
  if(enable&&c.mode==='mute'){
   c.fx??={}
   for(let s=0;s<6;s++){
    if(c.f[s]!=null&&!c.fx[s]?.dead){c.fx[s]??={};c.fx[s].mute=true}
   }
  }
  c.am=enable;c.mode=mode
  if(enable){
   c.slap=false;c.thumb=false;delete c.boardSlap;delete c.returnStyle;clearRoll(c)
  }
 })
 audition(getCol(),true)
}
$('am').onclick=()=>setNailStrike('pick')
$('amDown').onclick=()=>setNailStrike('down')
if($('amUp'))$('amUp').onclick=()=>setNailStrike('up')
if($('amModBtn'))$('amModBtn').onclick=()=>{if(window.GTPEditor?.openAmModDialog&&window.__gtpHost)window.GTPEditor.openAmModDialog(window.__gtpHost)}
if($('muteStopBtn'))$('muteStopBtn').onclick=()=>{if(window.GTPEditor?.applyTechnique&&window.__gtpHost)window.GTPEditor.applyTechnique(window.__gtpHost,'muteStop',{})}
if($('strumSpeed'))$('strumSpeed').onchange=()=>{
 const v=$('strumSpeed').value
 if(v==='custom')return
 change(()=>{
  let c=getCol()
  delete c.brushTicks
  if(v==='auto')delete c.spread
  else c.spread=clamp(Number(v),0.01,0.5)
 })
 audition(getCol(),true)
}
if($('graceSlideBtn'))$('graceSlideBtn').onclick=()=>{
 const c=getCol(),sliding=c.fx?.[pos.s]?.slide?c.fx[pos.s]:Object.values(c.fx||{}).find(f=>f.slide)
 if(!sliding)return
 change(()=>{
  let col=getCol()
  if(col.graceSlide)delete col.graceSlide
  else col.graceSlide=true
 })
 audition(getCol(),true)
}
if($('lhFinger'))$('lhFinger').onclick=e=>{
 const btn=e.target.closest('button[data-finger]')
 if(!btn||btn.disabled)return
 const val=btn.dataset.finger
 editFX(f=>{
  if(val===''){delete f.finger;return}
  const n=Number(val)
  if(f.finger===n)delete f.finger
  else f.finger=n
 })
}
if($('rhFinger'))$('rhFinger').onclick=e=>{
 const btn=e.target.closest('button[data-rh-finger]')
 if(!btn||btn.disabled)return
 const val=btn.dataset.rhFinger
 editFX(f=>{
  if(val===''){delete f.rhFinger;return}
  const n=Number(val)
  if(f.rhFinger===n)delete f.rhFinger
  else f.rhFinger=n
 })
}
if($('beatTextBtn'))$('beatTextBtn').onclick=()=>{if(window.GTPEditor?.openBeatTextDialog&&window.__gtpHost)window.GTPEditor.openBeatTextDialog(window.__gtpHost)}
if($('beatTextClear'))$('beatTextClear').onclick=()=>{
 const b=current()
 if(!b?.annotations?.[pos.x])return
 change(()=>{
  delete b.annotations[pos.x]
  if(!Object.keys(b.annotations).length)delete b.annotations
 },false)
}
$('ah').onclick=()=>{
 if($('ah').disabled)return
 if(window.GTPEditor?.applyTechnique&&window.__gtpHost){
  window.GTPEditor.applyTechnique(window.__gtpHost,'ah',{})
  return
 }
 const barCapos=activeBarCapos(pos.i,pos.x)
 const s=pos.s,c=getCol(),f=c.f[s],open=project.tuning[s]+(barCapos[s]||0)
 if(f==null)return
 const isCurAH=typeof stoppedHarmonic==='function'?stoppedHarmonic(c.fx?.[s],open,f):octaveHarmonic(c.fx?.[s],open,f)
 change(()=>{
  c.fx??={};let fx=c.fx[s]??={}
  if(isCurAH){
   delete fx.pitch;delete fx.harmonicType;delete fx.touch
   if(fx.beforeAH&&typeof fx.beforeAH==='object'){
    for(const k of ['pitch','harmonicType','touch','verifyNode']){
     if(Object.prototype.hasOwnProperty.call(fx.beforeAH,k)&&fx.beforeAH[k]!==undefined)fx[k]=fx.beforeAH[k]
    }
    delete fx.beforeAH
   }
  }else{
   if(fx.pitch!=null)fx.beforeAH={pitch:fx.pitch,harmonicType:fx.harmonicType,touch:fx.touch,verifyNode:fx.verifyNode}
   delete fx.touch;delete fx.verifyNode
   fx.pitch=open+f+12;fx.harmonicType=2
  }
 })
 previewNote(s,f,c)
}
$('th').onclick=()=>{
 const barCapos=activeBarCapos(pos.i,pos.x)
 change(()=>{let c=getCol();c.tapH=!c.tapH;if(c.tapH)clearRoll(c);c.fx??={}
  const stopped=Object.values(c.fx).some(f=>f.harmonicType===2)
  c.f.forEach((f,s)=>{
   if(c.fx[s]?.harmonicType===2){
    if(c.tapH)c.fx[s].tapH=true
    else delete c.fx[s].tapH
    return
   }
   if((stopped&&!c.fx[s]?.tapH)||![5,7,12,19].includes(f)||c.fx[s]?.dead)return
   let fx=c.fx[s]??={}
   if(c.tapH){fx.wasNatural=fx.pitch!=null;fx.tapH=true;fx.pitch=project.tuning[s]+(barCapos[s]||0)+({5:24,7:19,12:12,19:19})[f]}
   else if(fx.tapH){delete fx.tapH;if(!fx.wasNatural)delete fx.pitch;delete fx.wasNatural}
  })
 });audition(getCol(),true)
}
$('body').onclick=()=>{let was=running;change(()=>project.withBody=!project.withBody);if(was)start()}
$('write').onclick=()=>{
 $('write').classList.toggle('on',write=!write)
 syncNeckControls()
 const en=window.GenmuI18n?.getLang?.()==='en'
 notify(write?(en?'Fretboard Input on — click frets to write or toggle off, right-click to erase':'指板录入已开启：点击品位写入或再点取消，右键可擦除'):(en?'Fretboard is now audition-only':'指板现在只试听。'))
}
$('audition').onclick=()=>audition(getCol(),true)
$('undo').onclick=()=>historyMove(undo,redo);$('redo').onclick=()=>historyMove(redo,undo)
function editFX(fn){
 change(()=>{
  let c=getCol()
  c.fx??={};c.fx[pos.s]??={}
  fn(c.fx[pos.s])
  if(c.fx[pos.s]&&!Object.keys(c.fx[pos.s]).length)delete c.fx[pos.s]
  if(c.fx&&!Object.keys(c.fx).length)delete c.fx
 })
 audition(getCol(),true)
}
function applyContact(board){
 const old=getCol()
 const isAlready=board?boardStroke(old):(old.returnStyle==='light'&&isDeadStroke(old))
 if(!isAlready&&!isDeadStroke(old)&&old.f.some(n=>n!=null)){
  notify(window.GenmuI18n?.getLang?.()==='en'?'Select an empty beat or dead-note beat to keep existing melody.':'请选择空白列或全是 × 的制音列，保留当前旋律。');return
 }
 let added=false
 change(()=>{
  const b=current(),x=pos.x,curCol=b.cols[x]
  if(isAlready&&curCol){
   if(board){delete curCol.boardSlap;curCol.slap=false}
   else{delete curCol.returnStyle}
   if(window.GTPEditor?.removeAutoDeadStrings)window.GTPEditor.removeAutoDeadStrings(b,x,curCol)
   else if(curCol.autoDeadStroke&&isDeadStroke(curCol)){
    delete b.cols[x]
    if(!hasHitAt(b,x)&&!beatAt(b,x)?.rest&&!beatAt(b,x)?.tie)writeBeat(b,x,0)
   }
   added=false;return
  }
  const slot=window.GTPEditor?.resolveSlotForTechnique
   ?window.GTPEditor.resolveSlotForTechnique(b,x,step)
   :(()=>{const explicit=beatAt(b,x),events=rhythmEvents(b),priorEvent=events.find(r=>r.x===x)||explicit;return {explicit,isReplaceable:!priorEvent||!!explicit?.rest||!!explicit?.tie,beatLen:priorEvent?.len||(typeof fitNewBeatLen==='function'?fitNewBeatLen(b,x,step):step),legacySecondaryCover:(priorEvent?.secondary&&!(b.rhythm?.some(r=>r.x<x&&r.x+r.len>x)))?(events.find(r=>!r.secondary&&r.x<x&&r.x+r.len>x)||null):null}})()
  if(slot.legacySecondaryCover)writeBeat(b,slot.legacySecondaryCover.x,slot.legacySecondaryCover.len)
  const c=b.cols[x]??=column(board?'pick':'up',board?82:63)
  let generated=false
  if(c.f.every(n=>n==null)){c.f=[null,null,null,0,0,0];generated=true}
  c.fx??={};clearRoll(c)
  c.f.forEach((v,s)=>{if(v!=null){const fx=c.fx[s]??={len:slot.beatLen};fx.dead=true;fx.mute=false;if(generated)fx.autoDead=true}})
  c.slap=board;c.boardSlap=board;c.mode=board?'pick':c.mode==='down'?'down':'up'
  if(board)delete c.returnStyle;else c.returnStyle='light'
  if(slot.isReplaceable){
   if(slot.explicit?.tie)window.GTPEditor?.reconcileRemovedTie?.(project,pos.i,x,slot.explicit.len)
   writeBeat(b,x,slot.beatLen)
  }
  added=true
 },false)
 if(added)audition(getCol(),true)
}
$('boardSlap').onclick=()=>applyContact(true)
$('thumbAttack').onclick=()=>{
 const old=current().cols[pos.x]
 if(!old?.thumb&&old&&((old.f[5]!=null&&!old.fx?.[5]?.dead)||old.am||old.tapH||old.roll||old.slap))return
 change(()=>{
  const b=current(),x=pos.x,curCol=b.cols[x]
  if(curCol?.thumb){
   delete curCol.thumb
   if(curCol.fx?.[5]?.thumbAdded){
    delete curCol.fx[5];curCol.f[5]=null
    if(curCol.f.every(f=>f==null)){
     delete b.cols[x]
     if(window.GTPEditor?.clearOrphanWrittenBeat)window.GTPEditor.clearOrphanWrittenBeat(b,x)
     else if(!hasHitAt(b,x)&&!beatAt(b,x)?.rest&&!beatAt(b,x)?.tie)writeBeat(b,x,0)
    }
   }
   return
  }
  const slot=window.GTPEditor?.resolveSlotForTechnique
   ?window.GTPEditor.resolveSlotForTechnique(b,x,step)
   :(()=>{const explicit=beatAt(b,x),events=rhythmEvents(b),priorEvent=events.find(r=>r.x===x)||explicit;return {explicit,isReplaceable:!priorEvent||!!explicit?.rest||!!explicit?.tie,beatLen:priorEvent?.len||(typeof fitNewBeatLen==='function'?fitNewBeatLen(b,x,step):step),legacySecondaryCover:(priorEvent?.secondary&&!(b.rhythm?.some(r=>r.x<x&&r.x+r.len>x)))?(events.find(r=>!r.secondary&&r.x<x&&r.x+r.len>x)||null):null}})()
  if(slot.legacySecondaryCover)writeBeat(b,slot.legacySecondaryCover.x,slot.legacySecondaryCover.len)
  const c=b.cols[x]??=column('pick',defaultV)
  if(c.f[5]==null){
   c.f[5]=0;c.fx??={};c.fx[5]={len:slot.beatLen,dead:true,thumbAdded:true}
  }
  c.thumb=true
  if(slot.isReplaceable){
   if(slot.explicit?.tie)window.GTPEditor?.reconcileRemovedTie?.(project,pos.i,x,slot.explicit.len)
   writeBeat(b,x,slot.beatLen)
  }
 },false)
 if(getCol().f.some(f=>f!=null))audition(getCol(),true)
}
$('lightMute').onclick=()=>applyContact(false)
for(const k of ['flow','leadAccent','pmLevel','human','phrase','mutePressure','thumbLead','timeFeel','melody'])$(k).onchange=()=>{
 if(k==='melody'){scoreVoices=melodyPlan(project,tm);refresh()}
 if(running)start(Math.max(playOrigin,Number.isFinite(zero)?audio.currentTime-zero:playOrigin))
 else if(k==='thumbLead'&&getCol().f.filter(v=>v!=null).length>=2)audition(getCol())
 else if(k==='mutePressure'&&hasMute(getCol()))audition(getCol())
 else if(k==='pmLevel'&&current().hits?.some(h=>h[0]===pos.x))audition(getCol(),true)
}
$('backMute').onchange=()=>{
 if(running)start(Math.max(playOrigin,Number.isFinite(zero)?audio.currentTime-zero:playOrigin))
 else if(isDeadStroke(getCol())&&isBrush(getCol()))audition(getCol())
}
$('entry').onchange=()=>{let x=+$('entry').value;editFX(f=>{delete f.entryMs;if(x){f.entry=x;if(f.zone==='capo'||f.zone==='nut')delete f.zone}else delete f.entry})}
$('vibrato').onclick=()=>editFX(f=>{f.vib=!f.vib;if(f.vib&&(f.zone==='capo'||f.zone==='nut'))delete f.zone})
$('deadNote').onclick=()=>editFX(f=>{if(!f.dead)unlinkCell(pos.s);f.dead=!f.dead;if(!f.dead)delete f.autoDead;if(typeof reconcileP2NoteFx==='function')reconcileP2NoteFx(f)})
$('handAction').onchange=()=>{let a=$('handAction').value;editFX(f=>{if(a==='auto'){delete f.hold;delete f.grid}else{f.hold=a;f.grid=step}})}
function nailValue(v){
 const en=window.GenmuI18n?.getLang?.()==='en'
 range('nail',v);$('nailV').value=$('nail').disabled?'—':v<0?(en?'Auto':'自动'):v===0?(en?'Flesh':'指肚'):v===100?(en?'Nail':'指甲'):(en?'Nail '+v+'%':'甲 '+v+'%')
}
$('nail').oninput=()=>nailValue(+$('nail').value)
$('nail').onchange=()=>{let v=+$('nail').value;editFX(f=>{if(v<0)delete f.nail;else f.nail=v})}
function pluckPosValue(v){
 const en=window.GenmuI18n?.getLang?.()==='en'
 const raw=Math.round(v)
 range('pluckPos',raw)
 if($('pluckPos').disabled){$('pluckPosV').value='—';return}
 if(raw<0){$('pluckPosV').value=en?'Auto':'跟随';return}
 const p=clamp(raw,0,100)
 $('pluckPosV').value=p<=30?(en?'Bridge '+p+'%':'近桥 '+p+'%'):p>=70?(en?'Neck '+p+'%':'近指板 '+p+'%'):(en?p+'%':'标准 '+p+'%')
}
if($('pluckPos')){
 $('pluckPos').oninput=()=>pluckPosValue(+$('pluckPos').value)
 $('pluckPos').onchange=()=>{
  const v=Math.round(+$('pluckPos').value)
  editFX(f=>{if(v<0)delete f.pluckPos;else f.pluckPos=clamp(v,0,100)})
 }
}
function releaseMsValue(v){
 const en=window.GenmuI18n?.getLang?.()==='en'
 const raw=clamp(Math.round(v),0,350)
 range('releaseMs',raw)
 if($('releaseMs').disabled){$('releaseMsV').value='—';return}
 if(raw<=0){$('releaseMsV').value=en?'Auto':'自动';return}
 $('releaseMsV').value=Math.max(8,raw)+' ms'
}
if($('releaseMs')){
 $('releaseMs').oninput=()=>releaseMsValue(+$('releaseMs').value)
 $('releaseMs').onchange=()=>{
  const v=Math.round(+$('releaseMs').value)
  editFX(f=>{if(v<=0)delete f.releaseMs;else f.releaseMs=clamp(Math.max(8,v),8,350)})
 }
}
const PERF_RESET_FX_KEYS=['force','nail','pluckPos','releaseMs','buzzMode','motion','travelMs','entryMs']
function hasBeatPerformanceData(b,x){
 const c=b?.cols?.[x]
 if(c&&typeof c==='object'){
  if(c.spread!==undefined||c.graceSlide!==undefined||c.autoPerc!==undefined)return true
  if(c.fx&&typeof c.fx==='object'){
   for(let s=0;s<6;s++){
    const fx=c.fx[s]
    if(!fx||typeof fx!=='object')continue
    for(const pk of PERF_RESET_FX_KEYS)if(fx[pk]!==undefined)return true
    if(fx.hold!==undefined){
     const keepLetRing=fx.hold==='hold'&&(fx.naturalLength||fx.writtenRing)
     const keepExit=fx.hold==='lift'&&fx.exit
     if(!keepLetRing&&!keepExit)return true
    }
   }
  }
 }
 if(Array.isArray(b?.hits)&&b.hits.some(h=>Array.isArray(h)&&h[0]===x&&h.length>=6))return true
 return false
}
function clearBeatPerformanceData(b,x){
 let changed=false
 const c=b?.cols?.[x]
 if(c&&typeof c==='object'){
  for(const ck of ['spread','graceSlide','autoPerc']){
   if(c[ck]!==undefined){delete c[ck];changed=true}
  }
  if(c.fx&&typeof c.fx==='object'){
   for(let s=0;s<6;s++){
    const fx=c.fx[s]
    if(!fx||typeof fx!=='object')continue
    for(const pk of PERF_RESET_FX_KEYS){
     if(fx[pk]!==undefined){delete fx[pk];changed=true}
    }
    if(fx.hold!==undefined){
     const keepLetRing=fx.hold==='hold'&&(fx.naturalLength||fx.writtenRing)
     const keepExit=fx.hold==='lift'&&fx.exit
     if(!keepLetRing&&!keepExit){
      delete fx.hold
      if(fx.grid!==undefined)delete fx.grid
      changed=true
     }
    }
    if(Object.keys(fx).length===0)delete c.fx[s]
   }
   if(Object.keys(c.fx).length===0)delete c.fx
  }
 }
 if(Array.isArray(b?.hits)){
  for(const h of b.hits){
   if(Array.isArray(h)&&h[0]===x&&h.length>=6){h.length=5;changed=true}
  }
 }
 return changed
}
if($('resetBeatPerfBtn'))$('resetBeatPerfBtn').onclick=()=>{
 const en=window.GenmuI18n?.getLang?.()==='en'
 if(!hasBeatPerformanceData(current(),pos.x)){
  notify(en?'No performance overrides on this beat':'本拍当前无演绎微调')
  return
 }
 change(()=>{clearBeatPerformanceData(current(),pos.x)},false)
 notify(en?'Reset beat performance overrides (notation preserved)':'已重置本拍演绎微调（记谱与指法已保留）')
}
if($('resetTrackPerfBtn'))$('resetTrackPerfBtn').onclick=()=>{
 const en=window.GenmuI18n?.getLang?.()==='en'
 const tr=typeof activeTrackOf==='function'?activeTrackOf(project):project
 const bars=tr?.bars||project.bars||[]
 const hasAc=!!(tr?.acoustics||project.acoustics)
 let anyBeat=false
 for(const b of bars){
  if(!b)continue
  const xs=new Set([...Object.keys(b.cols||{}).map(Number),...(b.hits||[]).map(h=>h[0])])
  for(const x of xs){if(hasBeatPerformanceData(b,x)){anyBeat=true;break}}
  if(anyBeat)break
 }
 if(!anyBeat&&!hasAc){
  notify(en?'No performance or acoustics overrides on this track':'本轨当前无演绎微调或声学配置')
  return
 }
 change(()=>{
  const curTr=typeof activeTrackOf==='function'?activeTrackOf(project):project
  const curBars=curTr?.bars||project.bars||[]
  for(const b of curBars){
   if(!b)continue
   const xs=new Set([...Object.keys(b.cols||{}).map(Number),...(b.hits||[]).map(h=>h[0])])
   for(const x of xs)clearBeatPerformanceData(b,x)
  }
  if(curTr?.acoustics)delete curTr.acoustics
  if(project.acoustics)delete project.acoustics
 },false)
 updateTone()
 notify(en?'Reset track performance & body acoustics (notation preserved)':'已重置本轨演绎微调与琴体声学（记谱与指法已保留）')
}
$('single').oninput=()=>{let v=+$('single').value;range('single',v);$('singleV').value=v||(window.GenmuI18n?.getLang?.()==='en'?'Auto':'自动')}
$('single').onchange=()=>{let v=+$('single').value;editFX(f=>{if(v)f.force=v;else delete f.force})}
$('length').onchange=()=>{
 const rawVal=String($('length').value||'')
 const [lenPart,tupPart]=rawVal.split(':')
 const len=+lenPart
 const explicitTup=tupPart?+tupPart:([768,384,192,96].includes(len)?5:0)
 if(len>0&&window.GTPEditor&&window.__gtpHost){
  GTPEditor.setDuration(window.__gtpHost,len,{updateGrid:false,tuplet:explicitTup})
  return
 }
 change(()=>{
  const c=getCol()
  if(!hasPitch(c)&&beatAt(current(),pos.x)?.rest){writeBeat(current(),pos.x,len,true,false,explicitTup?{tuplet:explicitTup}:null);return}
  if(!hasPitch(c)&&hasHitAt(current(),pos.x)){if(len)writeBeat(current(),pos.x,len,false,false,explicitTup?{tuplet:explicitTup}:null);return}
  c.fx??={};c.fx[pos.s]??={}
  if(len){delete c.fx[pos.s].naturalLength;c.fx[pos.s].len=len;c.fx[pos.s].strict=true;writeBeat(current(),pos.x,len,false,false,explicitTup?{tuplet:explicitTup}:null)}
  else{delete c.fx[pos.s].len;delete c.fx[pos.s].strict;c.fx[pos.s].naturalLength=true}
 })
}
$('erase').onclick=()=>put(null)
$('prev').onclick=()=>jump(page()-barsInView,0);$('next').onclick=()=>jump(page()+barsInView,0)
function add(copy){
 if(project.bars.length>=5000)return notify(window.GenmuI18n?.getLang?.()==='en'?'Maximum 5000 bars supported.':'最多可编辑 5000 小节。')
 change(()=>{
  if(typeof insertMasterBar==='function')insertMasterBar(project,pos.i+1,copy)
  else{let b=current();project.bars.splice(pos.i+1,0,copy?clone(b):bar(b.n,b.d))}
  pos.i++;pos.x=0
 })
}
$('add').onclick=()=>add(false);$('copy').onclick=()=>add(true)
$('trash').onclick=()=>change(()=>{
 if(typeof deleteMasterBar==='function')deleteMasterBar(project,pos.i)
 else{project.bars.splice(pos.i,1);if(!project.bars.length)project.bars.push(bar())}
 pos.i=Math.min(pos.i,project.bars.length-1);pos.x=0
})
$('insert').onclick=()=>{
 let name=$('chord').value
 change(()=>{let c=getCol();for(let s=0;s<6;s++)unlinkCell(s);clearRoll(c);current().cols[pos.x]={...column(c.mode,c.v),f:shape(name)};current().name=pos.x===0?name:''})
 audition(getCol())
}
$('modes').onclick=e=>{
 let mode=e.target.dataset.m;if(!mode)return
 const curCol=current().cols[pos.x]
 if(mode==='mute'&&curCol?.am){
  change(()=>{
   curCol.fx??={}
   const wasColMute=curCol.mode==='mute'
   if(wasColMute)curCol.mode='pick'
   const nonDead=curCol.f.map((v,s)=>v!=null&&!curCol.fx?.[s]?.dead?s:-1).filter(s=>s>=0)
   const allMuted=nonDead.length>0&&nonDead.every(s=>wasColMute||curCol.fx?.[s]?.mute)
   for(const s of nonDead){
    curCol.fx[s]??={}
    if(allMuted)delete curCol.fx[s].mute
    else{
     curCol.fx[s].mute=true
     if(curCol.fx[s].zone==='capo'||curCol.fx[s].zone==='nut')delete curCol.fx[s].zone
    }
   }
  })
  if(getCol().f.some(f=>f!=null))audition(getCol(),true)
  return
 }
 defaultMode=mode;change(()=>{let c=current().cols[pos.x]??=column(mode,defaultV);c.am=false;c.slap=false;delete c.boardSlap;delete c.returnStyle;c.mode=mode;if(mode!=='up'&&mode!=='down'){clearRoll(c);if(!c.arpeggio){delete c.spread;delete c.brushTicks}}else{delete c.arpeggio}for(let fx of Object.values(c.fx||{})){fx.mute=false;if(mode==='mute'&&(fx.zone==='capo'||fx.zone==='nut'))delete fx.zone}})
 if(getCol().f.some(f=>f!=null))audition(getCol())
}
$('velocity').oninput=()=>{range('velocity',+$('velocity').value)}
$('velocity').onchange=()=>{defaultV=+$('velocity').value;change(()=>{let c=current().cols[pos.x]??=column(defaultMode,defaultV);c.v=defaultV});if(getCol().f.some(n=>n!=null))audition(getCol())}
for(let k in toneDefaults)$(k).oninput=()=>{project[k]=+$(k).value;range(k,project[k]);dirty=true;showSaveState();updateTone()}
$('pmReset').onclick=()=>{
 if(project.pmLevel===toneDefaults.pmLevel)return
 const was=running
 change(()=>{project.pmLevel=toneDefaults.pmLevel},false)
 if(was)$('pmLevel').onchange()
}
$('buzzMode').onchange=()=>{
 const m=$('buzzMode').value
 editFX(f=>{if(m==='off')delete f.buzzMode;else f.buzzMode=m})
 if(!project.buzz&&m!=='off')notify(window.GenmuI18n?.getLang?.()==='en'?'Per-note buzz saved. Global "Fret Buzz" is currently off.':'已保存单音设置。全曲「自然打品」目前关闭。')
}
const setBuzz=$('buzz').oninput
$('buzz').oninput=()=>{setBuzz();$('buzzV').value=project.buzz?project.buzz+'%':(window.GenmuI18n?.getLang?.()==='en'?'Off':'关')}
$('buzz').onchange=()=>{
 if(running)start(Math.max(playOrigin,Number.isFinite(zero)?audio.currentTime-zero:playOrigin))
 else if(getCol().f.some(f=>f!=null))audition(getCol(),true)
}
$('tapForce').onchange=()=>{
 if(running)start(Math.max(playOrigin,audio.currentTime-zero))
 else if(getCol().tapH)audition(getCol(),true)
}
$('amLevel').onchange=()=>{
 if(running)start(Math.max(playOrigin,audio.currentTime-zero))
 else if(getCol().am)audition(getCol(),true)
}
$('reset').onclick=()=>change(()=>Object.assign(project,toneDefaults))
let digits='',digitAt=0,digitCell='',absDigitTimer,digitClearTimer
function handleDigitInput(key){
 clearTimeout(absDigitTimer);clearTimeout(digitClearTimer)
 const t=Date.now(),cell=JSON.stringify(pos)
 const absMode=isAbsoluteFretMode(),strCapo=absMode?(activeBarCapos(pos.i,pos.x)[pos.s]||0):0
 const maxFret=absMode?Math.min(36,Math.max(24,24+strCapo)):24
 const next=(cell===digitCell&&t-digitAt<740&&digits.length<2&&+(digits+key)<=maxFret)?digits+key:key
 digits=next;digitCell=cell;digitAt=t
 const num=+next
 if(next.length===1&&num*10<=maxFret){
  digitClearTimer=setTimeout(()=>{
   if(digitCell===cell&&digits===next){
    digits=''
    window.GTPEditor?.syncTouchPad?.()
   }
  },760)
 }
 if(absMode&&strCapo>0){
  if(num===0){putDisplayFret(0);return}
  if(num<strCapo){
   if(next.length===1&&num*10<=maxFret&&(num*10+9)>=strCapo){
    absDigitTimer=setTimeout(()=>{
     if(digitCell===cell&&digits===next){
      digits=''
      notify('该弦已夹在 '+strCapo+' 品，不可按夹子后方品位')
      window.GTPEditor?.syncTouchPad?.()
     }
    },760)
    return
   }
   digits=''
   notify('该弦已夹在 '+strCapo+' 品，不可按夹子后方品位')
   return
  }
  putDisplayFret(num)
  return
 }
 put(num)
}
window.genmuFretInput={
 digit:key=>{
  const tr=typeof activeTrackOf==='function'?activeTrackOf(project):null
  if(tr&&tr.kind==='percussion'){
   digits='';clearTimeout(absDigitTimer);clearTimeout(digitClearTimer)
   if(typeof togglePercussionLane==='function')togglePercussionLane(pos.i,pos.x,pos.s)
   return
  }
  handleDigitInput(String(key))
 },
 erase:()=>{digits='';clearTimeout(absDigitTimer);clearTimeout(digitClearTimer);put(null)},
 getPendingDigits:()=>{
  if(!digits||digits.length!==1||(Date.now()-digitAt)>=740||JSON.stringify(pos)!==digitCell)return ''
  const absMode=isAbsoluteFretMode(),strCapo=absMode?(activeBarCapos(pos.i,pos.x)[pos.s]||0):0
  const maxFret=absMode?Math.min(36,Math.max(24,24+strCapo)):24
  return Number(digits)*10<=maxFret?digits:''
 },
 clearPending:()=>{digits='';clearTimeout(absDigitTimer);clearTimeout(digitClearTimer)}
}
document.addEventListener('change',e=>{
 if(e.target?.id!=='fretValue'||!isAbsoluteFretMode())return
 const strCapo=activeBarCapos(pos.i)[pos.s]||0
 if(strCapo<=0)return
 e.stopPropagation()
 const raw=e.target.value.trim()
 putDisplayFret(raw===''?null:clamp(Math.round(+raw),0,36))
},true)
document.addEventListener('keydown',e=>{
 if($('popup').open||document.body.classList.contains('showcasing')||e.defaultPrevented||document.querySelector('.ck-backdrop, .st-backdrop, .gtp-modal-backdrop, dialog[open]'))return
 if(e.target.matches('input:not([type=range]),select,textarea')){if(e.key==='Enter'||e.key==='Escape')e.target.blur();return}
 let key=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey
 const cl=document.body.classList
 if(cl.contains('homing')){
  if(mod&&!e.shiftKey&&key==='n'){e.preventDefault();$('new').click();return}
  if(mod&&key==='o'){e.preventDefault();$('open').click();return}
  return
 }
 const readLocked=cl.contains('scoreReading')||cl.contains('reading')||cl.contains('standLocked')
 if(!readLocked&&mod&&!e.shiftKey&&key==='n'){e.preventDefault();$('new').click();return}
 if(mod&&key==='o'){e.preventDefault();$('open').click();return}
 if(mod&&key==='s'){e.preventDefault();$('save').click();return}
 if(mod&&key==='p'){e.preventDefault();if(window.ScoreCanvas)ScoreCanvas.print();else window.print();return}
 if(!readLocked&&mod&&key==='z'){e.preventDefault();$(e.shiftKey?'redo':'undo').click();return}
 if(!readLocked&&mod&&key==='y'){e.preventDefault();$('redo').click();return}
 if(!mod&&!e.altKey){
  if(key==='l'&&e.shiftKey){e.preventDefault();if(!e.repeat)$('loop').click();return}
  if(key===' '&&e.shiftKey){e.preventDefault();if(!e.repeat)playRegion();return}
  if(key==='escape'&&cl.contains('scoreReading')){$('reading').click();return}
  if(key==='escape'&&region){setRegion(null);return}
  if(key==='f'&&!readLocked){e.preventDefault();if(!e.repeat){if(window.GenmuLayout)window.GenmuLayout.openDrawer('fretboard');else $('foldBoard').click()}return}
 }
 if(readLocked){
  if(!mod&&!e.altKey&&!e.shiftKey){
   if(key===' '){e.preventDefault();if(!e.repeat)toggle();return}
   if(!cl.contains('standLocked')&&(key==='arrowleft'||key==='arrowright')){
    e.preventDefault();move(key==='arrowleft'?-1:1,0);digits='';clearTimeout(absDigitTimer);return
   }
  }
  return
 }
 // Handle physical fret digit input in Absolute Fret mode on clamped strings before GTPEditor
 const curTrack=typeof activeTrackOf==='function'?activeTrackOf(project):null
 if(!mod&&!e.altKey&&/^\d$/.test(key)&&curTrack?.kind!=='percussion'&&isAbsoluteFretMode()&&(activeBarCapos(pos.i)[pos.s]||0)>0){
  e.preventDefault();handleDigitInput(key);return
 }
 // Delegate editing keys to unified GP8 keyboard engine when mounted
 if(window.GTPEditor&&window.__gtpHost){
  if(GTPEditor.handleKeydown(e,window.__gtpHost))return
 }
 if(!mod&&!e.altKey&&key==='enter'&&!e.target.closest('button,summary')){e.preventDefault();$('audition').click();return}
 if(mod&&['c','v'].includes(key)&&!window.getSelection().toString()){e.preventDefault();if(!e.repeat)clipboardBars(key);return}
 if(mod||e.altKey)return
 if(key===' '){e.preventDefault();if(!e.repeat)toggle();return}
 if(e.target.matches('input[type=range]')&&key.startsWith('arrow'))return
 let dirs={arrowleft:[-1,0],arrowright:[1,0],arrowup:[0,-1],arrowdown:[0,1]}
 if(dirs[key]){e.preventDefault();move(...dirs[key]);digits='';clearTimeout(absDigitTimer)}
 else if(key==='delete'||key==='backspace'){e.preventDefault();if(!e.repeat)put(null);digits='';clearTimeout(absDigitTimer)}
 else if(/^\d$/.test(key)){
  e.preventDefault();handleDigitInput(key)
 }
})
function replace(p){
 if(typeof ensureMultiTrack==='function')ensureMultiTrack(p)
 const s=p.bars[0].cols[0]?.f.findLastIndex(n=>n!==null)??5
 restoreScore({
  project:p,savedScore:JSON.stringify(p),dirty:false,undo:[],redo:[],
  pos:{i:0,x:0,s:s<0?5:s},region:null,paused:null,partStart:0,resumeLimit:0,
  step:p.bars.some(b=>Object.keys(b.cols).some(x=>+x%480===240))?240:480,
  defaultMode:'pick',defaultV:76,write:false,loop:false,
  ...(()=>{
   let maxPhys=0
   for(let bi=0;bi<p.bars.length;bi++){
    const b=p.bars[bi]
    for(const [xk,c] of Object.entries(b.cols||{})){
     const bc=typeof effectiveCapoAt==='function'?effectiveCapoAt(p,bi,+xk):Array(6).fill(p.capo||0)
     for(let si=0;si<6;si++){
      const fv=c.f[si]
      if(fv!=null&&fv>0)maxPhys=Math.max(maxPhys,fv+(bc[si]||0))
      const tv=c.fx?.[si]?.touch
      if(tv!=null&&tv>0)maxPhys=Math.max(maxPhys,tv+(bc[si]||0))
     }
    }
   }
   return {extended:maxPhys>20,neckFrets:maxPhys>20?24:20,neckCapoFocus:true,neckAutoStep:false}
  })(),
  sheetLeft:0,neckLeft:0
 })
}
$('new').onclick=()=>scoreTabs.open(blank())
$('demo').onclick=()=>scoreTabs.open(example())
$('open').onclick=()=>$('file').click()
$('file').onchange=async()=>{
 let file=$('file').files[0];$('file').value='';if(!file)return
 if(typeof window.importScoreFile==='function'){await window.importScoreFile(file);return}
}
function saveFile(blob,name){
 let url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name.replace(/[\\/:*?"<>|]/g,'_');a.click();setTimeout(()=>URL.revokeObjectURL(url),60000)
}
function inferExportFilter(name){
 const lower=String(name||'').toLowerCase()
 if(lower.endsWith('.wav'))return {filterName:'48 kHz WAV Audio',extensions:['wav'],mime:'audio/wav'}
 if(lower.endsWith('.gp'))return {filterName:'Guitar Pro Score',extensions:['gp'],mime:'application/octet-stream'}
 if(lower.endsWith('.musicxml')||lower.endsWith('.xml'))return {filterName:'MusicXML Score',extensions:['musicxml','xml'],mime:'application/vnd.recordare.musicxml+xml'}
 if(lower.endsWith('.mid')||lower.endsWith('.midi'))return {filterName:'Standard MIDI',extensions:['mid','midi'],mime:'audio/midi'}
 if(lower.endsWith('.json'))return {filterName:'Genmu Project',extensions:['json'],mime:'application/json'}
 if(lower.endsWith('.webm'))return {filterName:'WebM Video',extensions:['webm'],mime:'video/webm'}
 return {filterName:'All Files',extensions:[],mime:null}
}
function canUseWebSavePicker(){
 if(typeof window==='undefined'||typeof window.showSaveFilePicker!=='function')return false
 const custom=!/\[native code\]/.test(Function.prototype.toString.call(window.showSaveFilePicker))
 return custom||(window.isSecureContext&&/^https?:$/i.test(window.location?.protocol||''))
}
async function openWebSavePicker(safeName,filterName,extensions,mime){
 const accept=extensions.length?{[mime]:extensions.map(e=>'.'+String(e).replace(/^\./,''))}:undefined
 const pickerOpts={suggestedName:safeName}
 if(accept)pickerOpts.types=[{description:filterName,accept}]
 return await window.showSaveFilePicker(pickerOpts)
}
async function saveExportFile(blob,name,opts={}){
 const safeName=String(name||'export').replace(/[\\/:*?"<>|]/g,'_')
 const inferred=inferExportFilter(safeName)
 const filterName=opts.filterName||inferred.filterName
 const extensions=Array.isArray(opts.extensions)?opts.extensions:inferred.extensions
 const desktop=window.GenmuDesktop
 if(desktop?.isDesktop&&typeof desktop.exportFileDialog==='function'){
  const res=await desktop.exportFileDialog(blob,safeName,{filterName,extensions})
  return {
   saved:Boolean(res?.saved),
   cancelled:Boolean(res?.cancelled),
   path:res?.path||'',
   fileName:res?.fileName||safeName,
   method:'desktop'
  }
 }
 const writeToHandle=async handle=>{
  const runWrite=async ()=>{
   const writable=await handle.createWritable()
   try{
    await writable.write(blob)
    await writable.close()
   }catch(writeErr){
    if(typeof writable?.abort==='function'){
     try{ await writable.abort() }catch{}
    }
    throw writeErr
   }
  }
  if(typeof window.CommandKit?.serializeHandleWrite==='function'){
   return window.CommandKit.serializeHandleWrite(handle,runWrite)
  }
  return runWrite()
 }
 if(opts.handle&&typeof opts.handle.createWritable==='function'){
  await writeToHandle(opts.handle)
  return {saved:true,cancelled:false,path:'',fileName:opts.handle.name||safeName,method:'fsa'}
 }
 if(!opts.skipPicker&&canUseWebSavePicker()){
  try{
   const mime=opts.mime||inferred.mime||blob?.type||'application/octet-stream'
   const handle=await openWebSavePicker(safeName,filterName,extensions,mime)
   await writeToHandle(handle)
   return {saved:true,cancelled:false,path:'',fileName:handle.name||safeName,method:'fsa'}
  }catch(err){
   if(err?.name==='AbortError')return {saved:false,cancelled:true,path:'',fileName:'',method:'fsa'}
  }
 }
 saveFile(blob,safeName)
 return {saved:true,cancelled:false,path:'',fileName:safeName,method:'download'}
}
window.saveExportFile=saveExportFile
$('save').onclick=()=>{
 savedScore=JSON.stringify(project)
 saveFile(new Blob([savedScore],{type:'application/json'}),project.title+'.genmu.json')
 dirty=false;showSaveState();notify(window.GenmuI18n?.getLang?.()==='en'?'Project file downloaded — reopen via Import Score.':'已请求下载工程文件，可用「导入曲谱」重新打开。')
}
$('export').onclick=()=>exportAudio(clone(project),project.title)
async function exportAudio(p,name){
 let button=$('export')
 if(button.disabled)return
 const t=s=>window.GenmuI18n?.t?GenmuI18n.t(s):s
 const en=window.GenmuI18n?.getLang?.()==='en'
 const safeName=String((name||'score')+'.wav').replace(/[\\/:*?"<>|]/g,'_')
 const filterLabel=en?'48 kHz Stereo WAV':'48 kHz 立体声 WAV'
 let preHandle=null
 if(!(window.GenmuDesktop?.isDesktop)&&canUseWebSavePicker()){
  try{
   preHandle=await openWebSavePicker(safeName,filterLabel,['wav'],'audio/wav')
  }catch(err){
   if(err?.name==='AbortError'){notify(en?'WAV export cancelled.':'已取消导出 WAV。');return}
  }
 }
 $('exportMore').disabled=button.disabled=true;button.textContent=t('正在渲染…')
 try{
  context()
  let blob=await renderWav(p)
  const res=await saveExportFile(blob,safeName,{filterName:filterLabel,extensions:['wav'],mime:'audio/wav',handle:preHandle,skipPicker:Boolean(!preHandle&&!(window.GenmuDesktop?.isDesktop))})
  if(res.cancelled){notify(en?'WAV export cancelled.':'已取消导出 WAV。')}
  else if(res.path){notify(en?`Saved 48 kHz WAV to ${res.path}`:`已保存 48 kHz WAV 到 ${res.path}`)}
  else if(res.method==='fsa'){notify(en?`Saved 48 kHz WAV: ${res.fileName}`:`已保存 48 kHz WAV：${res.fileName}`)}
  else{notify('已生成 48 kHz 立体声 WAV。')}
 }
 catch(e){notify(e.message)}
 finally{$('exportMore').disabled=button.disabled=false;button.innerHTML=icon('download')+'<span>'+t('导出 WAV')+'</span>'}
}
$('help').onclick=()=>{
 const en=window.GenmuI18n?.getLang?.()==='en'
 if(en){
  dialog('Using Genmu 0.2.4',`<div class="guide">
<details open><summary>1. Notation & Keyboard Shortcuts</summary>
<p>Click any beat on the score and type <kbd>0–24</kbd> for fret numbers, arrow keys to move the cursor, <kbd>Delete</kbd> to erase, <kbd>Enter</kbd> to audition the current beat, <kbd>R</kbd> to toggle rest, and <kbd>F</kbd> to toggle the fretboard. Use the left notation palette or shortcuts for durations (<kbd>+</kbd> / <kbd>−</kbd>, <kbd>.</kbd> dotted, <kbd>/</kbd> triplet), articulations (<kbd>H</kbd> H/P, <kbd>S</kbd> slide, <kbd>N</kbd>/<kbd>A</kbd>/<kbd>T</kbd> harmonics, <kbd>V</kbd> vibrato, <kbd>X</kbd> dead note, <kbd>P</kbd> palm mute, <kbd>D</kbd>/<kbd>U</kbd> strum, <kbd>L</kbd> let ring / cross-bar tie), plus <kbd>Alt+↑/↓</kbd> semitone transpose and <kbd>Shift+↑/↓</kbd> same-pitch string shift.</p>
<p><kbd>Space</kbd> Play/Pause, <kbd>Shift+Space</kbd> Play Selection, <kbd>Shift+L</kbd> Toggle Loop, <kbd>Esc</kbd> Clear selection or exit Focus Read. <kbd>Ctrl+Z/Y</kbd> Undo/Redo, <kbd>Ctrl+C/V</kbd> Copy/Paste bars, <kbd>Ctrl+S</kbd> Save project, <kbd>Ctrl+O</kbd> Import, <kbd>Ctrl+P</kbd> Print / PDF, <kbd>Ctrl+K</kbd> Command Palette. Switch score tabs with <kbd>Alt+[</kbd> and <kbd>Alt+]</kbd>.</p>
</details>
<details><summary>2. Multi-Track & Acoustic Engine (wood228)</summary>
<p>The bottom Multi-Track Mixer supports multiple acoustic steel-string guitar tracks and guitar body percussion tracks (PM palm kick, body hit, top tap, string slap), with per-track tuning, capo/spider capo, Mute, Solo, Volume, Pan, Staff+TAB, and Grand Score views. Switching tracks during live playback never pauses audio.</p>
<p>The built-in <code>wood228</code> acoustic steel engine combines clean steel recordings, native 7-layer 6th-string bass, full 6-string recorded harmonics, and 48 kHz wooden room convolution (set Wood Room to 0 for dry studio sound). Fine-tune presets in the right Tone panel or audition all 49 techniques &amp; 27 body hits in Sound Showcase.</p>
</details>
<details><summary>3. Practice & Studio Tools</summary>
<p>The transport bar includes an acoustic wood metronome, 1-bar count-in, percentage speed presets, and automatic loop Speed Trainer. Pair them with drag-to-select bars on the overview ribbon and <kbd>Shift+L</kbd> loop for focused slow practice. Independently switch UI theme, score paper (White / Warm / Dark), and language via <strong>View → Language</strong>.</p>
<p>The Tools menu provides a score-aware Guitar Tuner, Audio Sync Track (local pitch-preserved reference audio), Creator Video Strip recorder, and Music Stand Lock with Bluetooth pedal page turning.</p>
</details>
<details><summary>4. Import, Export & Open-Source Licenses</summary>
<p>Imports <code>.gp</code> / <code>.gpx</code> / <code>.gp5</code> / <code>.gp4</code> / <code>.gp3</code>, <code>.musicxml</code>, and <code>.genmu.json</code> with multi-track selection and acoustic body percussion mapping. Exports 48 kHz stereo WAV, per-track WAV stems, selection WAV, native <code>.gp</code>, MusicXML 4.0, multi-track MIDI, and vector print / PDF. All scores and audio are processed 100% locally.</p>
<p><strong>Third-party notices:</strong> <a target="_blank" rel="noopener" href="https://github.com/facebookincubator/Meta-open-sound">Meta Steel Guitar</a> (CC0 1.0); percussion &amp; muted contact derived from Freesound <a target="_blank" rel="noopener" href="https://freesound.org/people/leaving.february/sounds/674811/">leaving.february</a>, <a target="_blank" rel="noopener" href="https://freesound.org/people/CVLTIV8R/sounds/800563/">CVLTIV8R</a>, <a target="_blank" rel="noopener" href="https://freesound.org/people/deadrobotmusic/sounds/570837/">deadrobotmusic</a>, <a target="_blank" rel="noopener" href="https://freesound.org/people/shatterstars/sounds/572480/">shatterstars</a> (CC0 1.0); <a target="_blank" rel="noopener" href="https://zenodo.org/records/3371780">GuitarSet 1.1.0</a> (Xi et al., 2019, <a target="_blank" rel="noopener" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>); <a target="_blank" rel="noopener" href="https://zenodo.org/records/10159492">AG-PT-set</a> (Stefani &amp; Turchet, 2023, CC BY 4.0); room IR derived from <a target="_blank" rel="noopener" href="https://www.openair.hosted.york.ac.uk/">OpenAIR</a> Spring Lane (University of York, CC BY 4.0). <em>CC BY 4.0 notice:</em> original recordings were segmented, denoised, level-normalized, and transcoded for playback; the original authors and licensors do not endorse Genmu or your use of it. Score import/export powered by <a target="_blank" rel="noopener" href="https://alphatab.net">alphaTab v1.9.0</a> (© Daniel Kuschny and Contributors, <a target="_blank" rel="noopener" href="https://mozilla.org/MPL/2.0/">MPL-2.0</a> — source code available at <a target="_blank" rel="noopener" href="https://github.com/CoderLine/alphaTab">github.com/CoderLine/alphaTab</a>). Apple WebKit Ogg Vorbis &amp; Ogg/Opus fallback decoding powered on demand by <a target="_blank" rel="noopener" href="https://github.com/eshaz/wasm-audio-decoders">@wasm-audio-decoders/ogg-vorbis v0.1.20</a> and <a target="_blank" rel="noopener" href="https://github.com/eshaz/wasm-audio-decoders">ogg-opus-decoder v1.6.16</a> (© Ethan Halsall, MIT; Xiph.Org <code>libogg</code>/<code>libvorbis</code>/<code>libopus</code>, BSD-3-Clause). Guitar Pro is a trademark of Arobas Music; Genmu is unaffiliated and not endorsed by Arobas Music.</p>
</details>
</div>`,'Got it')
  return
 }
 dialog('使用弦木 0.2.4',`<div class="guide">
<details open><summary>1. 制谱与快捷键</summary>
<p>点击谱面任意拍点输入 <kbd>0–24</kbd> 品位，方向键移动光标，<kbd>Delete</kbd> 擦除，<kbd>Enter</kbd> 试听本列，<kbd>R</kbd> 切换休止，<kbd>F</kbd> 展开或收起指板。使用左侧面板或快捷键可调整时值（<kbd>+</kbd> / <kbd>−</kbd>、<kbd>.</kbd> 附点、<kbd>/</kbd> 三连音）、奏法（<kbd>H</kbd> 击勾弦、<kbd>S</kbd> 连滑、<kbd>N</kbd>/<kbd>A</kbd>/<kbd>T</kbd> 泛音、<kbd>V</kbd> 揉弦、<kbd>X</kbd> 制音、<kbd>P</kbd> 闷音、<kbd>D</kbd>/<kbd>U</kbd> 扫弦、<kbd>L</kbd> 自然延音 / 跨小节连音），以及 <kbd>Alt+↑/↓</kbd> 半音移调与 <kbd>Shift+↑/↓</kbd> 同音换弦。</p>
<p><kbd>空格</kbd> 播放或暂停，<kbd>Shift+空格</kbd> 试听选区，<kbd>Shift+L</kbd> 循环播放，<kbd>Esc</kbd> 清除选区或退出专注读谱。<kbd>Ctrl+Z/Y</kbd> 撤销重做，<kbd>Ctrl+C/V</kbd> 复制粘贴小节或选区，<kbd>Ctrl+S</kbd> 保存工程，<kbd>Ctrl+O</kbd> 导入，<kbd>Ctrl+P</kbd> 打印或导出 PDF，<kbd>Ctrl+K</kbd> 打开命令面板。多曲谱标签支持 <kbd>Alt+[</kbd> 与 <kbd>Alt+]</kbd> 切换。</p>
</details>
<details><summary>2. 多轨与原声引擎（wood228）</summary>
<p>底部混音器支持多条原声钢弦吉他轨与吉他琴箱打击轨（PM 底鼓、拍琴箱、敲面板、拍弦），支持分轨调弦、变调夹、静音、独奏、音量、声像以及五线+TAB 与总谱视图；播放中切换轨道不中断发声。</p>
<p>内置 <code>wood228</code> 原声钢弦引擎结合干净钢弦实录、6 弦原生 7 层低音、全六弦实录泛音与 48 kHz 木房混响（右侧「木房混响」调至 0 即干声），可在右侧「音色」面板切换预设与细调，或在「音效全览」中试听 49 项技巧与 27 种琴箱敲击。</p>
</details>
<details><summary>3. 练琴与工坊工具</summary>
<p>走带区提供声学木节拍器、1 小节预备拍、按百分比变速与「循环渐加速」，配合全曲概览拖动选区与循环键可分段慢练。在<strong>视图菜单 → 语言</strong>（以及界面明暗 / 谱纸颜色）中可独立切换外观与中英文界面。</p>
<p>「工具」菜单内置吉他调音器、对照音轨（本地音频变速不变调同步对照）、录屏谱条与谱架只读锁。</p>
</details>
<details><summary>4. 导入导出与开源许可</summary>
<p>支持导入 <code>.gp</code> / <code>.gpx</code> / <code>.gp5</code> / <code>.gp4</code> / <code>.gp3</code>、<code>.musicxml</code> 与 <code>.genmu.json</code>，支持多轨选择并将打击乐轨映射为吉他琴箱敲击；支持导出 48 kHz 立体声 WAV、分轨 WAV、选区 WAV、原生 <code>.gp</code>、MusicXML 4.0、多轨 MIDI 与分页打印 / PDF。曲谱与音频均在本地处理。</p>
<p><strong>第三方素材与组件许可：</strong><a target="_blank" rel="noopener" href="https://github.com/facebookincubator/Meta-open-sound">Meta Steel Guitar</a>（CC0 1.0）；敲击与闷弦接触声衍生自 Freesound <a target="_blank" rel="noopener" href="https://freesound.org/people/leaving.february/sounds/674811/">leaving.february</a>、<a target="_blank" rel="noopener" href="https://freesound.org/people/CVLTIV8R/sounds/800563/">CVLTIV8R</a>、<a target="_blank" rel="noopener" href="https://freesound.org/people/deadrobotmusic/sounds/570837/">deadrobotmusic</a>、<a target="_blank" rel="noopener" href="https://freesound.org/people/shatterstars/sounds/572480/">shatterstars</a>（CC0 1.0）；<a target="_blank" rel="noopener" href="https://zenodo.org/records/3371780">GuitarSet 1.1.0</a>（Xi 等，2019，<a target="_blank" rel="noopener" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>）；<a target="_blank" rel="noopener" href="https://zenodo.org/records/10159492">AG-PT-set</a>（Stefani &amp; Turchet，2023，CC BY 4.0）；混响 IR 衍生自 <a target="_blank" rel="noopener" href="https://www.openair.hosted.york.ac.uk/">OpenAIR</a> Spring Lane（University of York，CC BY 4.0）。<em>CC BY 4.0 修改与免责声明：</em>本项目对上述原始音频执行了切分、降噪、响度归一化与转码处理；原作者及许可方不对本项目或下游使用作任何背书。曲谱解析与导出由 <a target="_blank" rel="noopener" href="https://alphatab.net">alphaTab v1.9.0</a> 驱动（© Daniel Kuschny and Contributors，<a target="_blank" rel="noopener" href="https://mozilla.org/MPL/2.0/">MPL-2.0</a>，源码获取地址：<a target="_blank" rel="noopener" href="https://github.com/CoderLine/alphaTab">github.com/CoderLine/alphaTab</a>）。Apple WebKit 按需 Ogg Vorbis 与 Ogg/Opus 回退解码由 <a target="_blank" rel="noopener" href="https://github.com/eshaz/wasm-audio-decoders">@wasm-audio-decoders/ogg-vorbis v0.1.20</a> 与 <a target="_blank" rel="noopener" href="https://github.com/eshaz/wasm-audio-decoders">ogg-opus-decoder v1.6.16</a> 驱动（© Ethan Halsall，MIT；Xiph.Org <code>libogg</code>/<code>libvorbis</code>/<code>libopus</code>，BSD-3-Clause）。Guitar Pro 为 Arobas Music 商标，本项目与之无关联亦未获其背书。</p>
</details>
</div>`,'知道了')
}

new ResizeObserver(paintNeck).observe($('neck'))
document.addEventListener('genmu:langchange',()=>{
 const en=window.GenmuI18n?.getLang?.()==='en'
 const t=$('tuning');if(t)t.textContent=formatTuningHeader(activeBarCapos(pos.i))
 if($('frets'))syncNeckControls()
 if($('written'))$('written').textContent=(en?'Orig ':'原速 ')+project.base
 if($('playPart'))$('playPart').textContent=running&&resumeLimit?(en?'Full Song':'继续全曲'):(en?'Play Section':'试听本段')
 if($('export')&&!$('export').disabled)$('export').innerHTML=icon('download')+'<span>'+(en?'Export WAV':'导出 WAV')+'</span>'
 if(typeof syncRegion==='function')syncRegion()
 paintNeck();refresh()
})
window.addEventListener('genmu:viewchange',()=>{syncNeckCapo();refresh()})
$('vol').oninput();replace(project)

bindNotation();bindBook()
