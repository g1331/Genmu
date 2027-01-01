function collectScoreProblems(){
 const list=[]
 const bars=project?.bars||[]
 for(let i=0;i<bars.length;i++){
  const b=bars[i],a=inspectRhythm(b)
  if(!a.message)continue
  const points=[...a.gaps,...a.collisions].map(v=>v[0])
  for(const r of a.beats)if(!r.secondary&&r.x+r.len>b.len+1)points.push(r.x)
  points.sort((u,v)=>u-v)
  list.push({i,a,points,firstX:points[0]??0})
 }
 return list
}
window.collectScoreProblems=collectScoreProblems
function meterFeedback(){
 const b=current(),r=inspectRhythm(b),x=pos.x
 const en=window.GenmuI18n?.getLang?.()==='en'
 const t=s=>window.GenmuI18n?.t?GenmuI18n.t(s):s
 const allIssues=collectScoreProblems()
 const badge=$('barCheck')
 const prevBtn=$('prevProblem'),nextBtn=$('nextProblem'),listBtn=$('barProblemsBtn')
 if(r.message){
  const idx=allIssues.findIndex(p=>p.i===pos.i)
  const suffix=allIssues.length>1?` (${idx+1}/${allIssues.length})`:''
  badge.textContent=t(r.message)+suffix
  badge.classList.add('problem')
  badge.classList.remove('hasIssues')
  badge.title=en?'Current bar has rhythm issue — click to jump to next (F8) or right-click to list all':'当前小节拍数异常 — 点击跳至下一处 (F8)，右键查看全部异常小节'
 }else if(allIssues.length>0){
  badge.textContent=en?(`${allIssues.length} bar issue${allIssues.length>1?'s':''}`):(`${allIssues.length} 处拍数异常`)
  badge.classList.remove('problem')
  badge.classList.add('hasIssues')
  badge.title=en?'Other bars have meter issues — click to jump there (F8)':'曲谱中共有 '+allIssues.length+' 个小节拍数异常 — 点击立即跳过去 (F8)'
 }else{
  badge.textContent=t('拍数完整')
  badge.classList.remove('problem','hasIssues')
  badge.title=en?'All bars have complete meter':'全曲小节拍数完整'
 }
 if(prevBtn)prevBtn.hidden=allIssues.length===0
 if(nextBtn)nextBtn.hidden=allIssues.length===0
 if(listBtn)listBtn.hidden=allIssues.length===0
 $('restNote').classList.toggle('on',!!beatAt(b,x)?.rest&&!hasPitch(b.cols[x]))
 $('clear').disabled=!b.cols[x]&&!b.hits?.some(h=>h[0]===x)&&!beatAt(b,x)
 $('removeColumn').title=en?'Delete current beat and shift following beats left':'删除当前列并前移后续内容，最多到下一列'
 $('insertColumn').title=en?'Insert one grid beat at cursor and shift following beats right':'在光标处插入一个网格时值，右移本小节后续内容'
}
function jumpToProblemEntry(entry,x,idx,total){
 const en=window.GenmuI18n?.getLang?.()==='en'
 const t=s=>window.GenmuI18n?.t?GenmuI18n.t(s):s
 const msg=t(entry.a.message)
 selectCell(entry.i,x,pos.s)
 if(window.ScoreCanvas?.scrollToBeat)window.ScoreCanvas.scrollToBeat(entry.i,x,true)
 notify(en
  ?(`Bar ${entry.i+1} (${idx+1}/${total}) · ${msg}`)
  :(`第 ${entry.i+1} 小节 (${idx+1}/${total}) · ${msg}`))
}
function locateProblem(dir=1){
 const en=window.GenmuI18n?.getLang?.()==='en'
 const list=collectScoreProblems()
 if(!list.length){notify(en?'All bars have complete meter':'全曲小节时值完整');return false}
 const stepDir=dir<0?-1:1
 // 1. Try another problem point inside the current bar first when moving forward/backward
 const curEntryIdx=list.findIndex(p=>p.i===pos.i)
 if(curEntryIdx>=0){
  const curEntry=list[curEntryIdx]
  if(stepDir>0){
   const nextX=curEntry.points.find(t=>t>pos.x)
   if(nextX!=null){jumpToProblemEntry(curEntry,nextX,curEntryIdx,list.length);return true}
  }else{
   const prevX=[...curEntry.points].reverse().find(t=>t<pos.x)
   if(prevX!=null){jumpToProblemEntry(curEntry,prevX,curEntryIdx,list.length);return true}
  }
 }
 // 2. Jump to next/previous problematic bar cyclically
 let targetIdx
 if(stepDir>0){
  targetIdx=list.findIndex(p=>p.i>pos.i)
  if(targetIdx<0)targetIdx=0
 }else{
  targetIdx=-1
  for(let k=list.length-1;k>=0;k--){if(list[k].i<pos.i){targetIdx=k;break}}
  if(targetIdx<0)targetIdx=list.length-1
 }
 const target=list[targetIdx]
 jumpToProblemEntry(target,target.firstX,targetIdx,list.length)
 return true
}
function openProblemsDialog(){
 const en=window.GenmuI18n?.getLang?.()==='en'
 const t=s=>window.GenmuI18n?.t?GenmuI18n.t(s):s
 const list=collectScoreProblems()
 if(!list.length){notify(en?'All bars have complete meter':'全曲小节时值完整');return}
 const rows=list.map(it=>`<button type="button" class="probJumpRow" data-prob-bar="${it.i}" data-prob-x="${it.firstX}"><b>${en?'Bar ':'第 '}${it.i+1}${en?'':' 小节'}</b><span>${t(it.a.message)}</span></button>`).join('')
 dialog(
  en?`Meter Issues (${list.length} bar${list.length>1?'s':''})`:`全曲拍数异常小节（共 ${list.length} 处）`,
  `<p style="margin:0 0 10px">${en?'Click any bar below to jump directly to the missing or overfull beat. Shortcut: F8 / Shift+F8.':'点击任意小节立即跳转并定位到缺拍/超拍位置；随时可按 F8 / Shift+F8 顺序切换。'}</p><div class="probJumpList">${rows}</div>`,
  en?'Close':'关闭'
 )
 $('msg').querySelectorAll('[data-prob-bar]').forEach((btn,idx)=>{
  btn.onclick=()=>{
   const bi=+btn.dataset.probBar,bx=+btn.dataset.probX
   $('popup').close()
   const entry=list[idx]||{i:bi,a:inspectRhythm(project.bars[bi])}
   jumpToProblemEntry(entry,bx,idx,list.length)
  }
 })
}
window.locateProblem=locateProblem
window.openProblemsDialog=openProblemsDialog
function removeContents(b,x){
 for(let s=0;s<6;s++)unlinkCell(s)
 delete b.cols[x]
 if(b.annotations)delete b.annotations[x]
 if(b.hits)b.hits=b.hits.filter(h=>h[0]!==x)
 writeBeat(b,x,0)
 if(!x)b.name=''
}
function toggleRest(){
 const b=current(),x=pos.x,r=editableBeatAt(b,x)
 const remove=r?.rest&&!hasPitch(b.cols[x])
 const len=r?.len||(typeof fitNewBeatLen==='function'?fitNewBeatLen(b,x,step):step)
 const pending=window.GTPEditor?.getPendingGridSpec?.()
 const tup=(!r&&pending&&pending.len===len&&pending.tuplet)?pending.tuplet:(r?.tuplet||0)
 change(()=>{
  if(r?.tie)window.GTPEditor?.reconcileRemovedTie?.(project,pos.i,x,r.len)
  if(hasHitAt(b,x)&&!hasPitch(b.cols[x])&&!r?.tie){
   writeBeat(b,x,len,!remove,false,tup?{tuplet:tup}:null)
   return
  }
  removeContents(b,x)
  if(!remove)writeBeat(b,x,len,true,false,tup?{tuplet:tup}:null)
 },false)
}
function spliceColumn(remove){
 const b=current(),x=pos.x
 const starts=[...Object.keys(b.cols).map(Number),...(b.hits||[]).map(h=>h[0]),...(b.rhythm||[]).map(r=>r.x),...Object.keys(b.annotations||{}).map(Number),...(b.stops||[]),...(b.capoChanges||[]).map(c=>c[0]),...(b.tuningChanges||[]).map(c=>c[0])]
 const distance=Math.min(b.len,...starts.filter(t=>t>x))-x
 const size=remove?Math.min(distance,editableBeatAt(b,x)?.len||step):step
 if(!remove&&(x+size>b.len||starts.some(t=>t>=b.len-size)||rhythmEvents(b).some(r=>!r.secondary&&r.x>=x&&r.x+r.len+size>b.len))){
  const en=window.GenmuI18n?.getLang?.()==='en'
  if(project.bars.length>=5000||x+size>b.len)return notify(en?'Not enough space in this bar. Use a smaller grid or add a bar.':'剩余位置不足，请换用更小的网格或添加小节。')
  halt()
  dialog(
   en?'Current Bar Is Full':'当前小节已满',
   en?'<p>Inserting a beat moves overflowing notes and hits to the start of a new bar. Following bars shift right by one measure, while tempo marks stay at their beats.</p>':'<p>插入一列后，多出的音符和敲击会移到新增小节开头。后续原谱整体后移一小节，速度标记留在原拍点。</p>',
   en?'Insert & Add Bar':'插入并新增小节',
   ()=>{
    change(()=>{
     const carried=carryColumn(b,x,size)
     if(typeof spliceMasterBars==='function')spliceMasterBars(project,pos.i+1,0,[carried])
     else project.bars.splice(pos.i+1,0,carried)
    },false)
   }
  )
  return
 }
 if(remove&&size<=0)return
 change(()=>{
  const tr=typeof activeTrackOf==='function'?activeTrackOf(project)||project:project
  const harmSnap=typeof snapshotSettledHarmonics==='function'&&tr?.bars?.some(tb=>tb?.tuningChanges?.length)?snapshotSettledHarmonics(tr):null
  if(remove)removeContents(b,x)
  barSplice(b,x,size,remove)
  if(harmSnap&&harmSnap.size&&typeof reconcileSettledHarmonics==='function')reconcileSettledHarmonics(tr,harmSnap)
 },false)
}
function bindColumns(){
 $('insertColumn').onclick=()=>spliceColumn(false)
 $('removeColumn').onclick=()=>spliceColumn(true)
 $('barCheck').onclick=()=>locateProblem(1)
 $('barCheck').oncontextmenu=e=>{e.preventDefault();openProblemsDialog()}
 if($('prevProblem'))$('prevProblem').onclick=()=>locateProblem(-1)
 if($('nextProblem'))$('nextProblem').onclick=()=>locateProblem(1)
 if($('barProblemsBtn'))$('barProblemsBtn').onclick=()=>openProblemsDialog()
 if($('menuLocateProblem'))$('menuLocateProblem').onclick=()=>locateProblem(1)
 $('restNote').onclick=toggleRest
 $('clear').onclick=()=>change(()=>removeContents(current(),pos.x))
 document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.repeat||$('popup').open||document.body.classList.contains('reading')||document.body.classList.contains('scoreReading')||document.body.classList.contains('standLocked')||document.body.classList.contains('showcasing')||document.body.classList.contains('homing')||document.querySelector('.ck-backdrop, .st-backdrop, .gtp-modal-backdrop, dialog[open]')||e.target.closest('select,input,textarea'))return
  if(e.ctrlKey||e.metaKey||e.altKey)return
  if(e.key==='F8'){e.preventDefault();locateProblem(e.shiftKey?-1:1);return}
  if(e.key==='Insert'){e.preventDefault();spliceColumn(false)}
  if(e.key==='Delete'&&e.shiftKey){e.preventDefault();spliceColumn(true)}
  if(e.key.toLowerCase()==='r'){e.preventDefault();toggleRest()}
 },true)
}
bindColumns()
