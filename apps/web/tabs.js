// Only inactive tabs own an editor state. The active one lives in the editor
// itself, so switching tabs never copies a score or its undo stack.
function captureScore(){
 return {
  project,savedScore,dirty,undo,redo,pos,region,paused,partStart,resumeLimit,
  step,defaultMode,defaultV,write,loop,extended,
  sheetLeft:$('sheet')?.scrollLeft||0,neckLeft:$('neckScroll')?.scrollLeft||0,
  viewportTop:$('scoreViewport')?.scrollTop||0,
  bookTop:document.body.classList.contains('reading')?$('scorebook')?.scrollTop??null:null
 }
}
function restoreScore(state){
 halt();digits='';digitCell=''
 clearTimeout(toastTimer);$('toast').textContent=''
 ;({project,savedScore,dirty,undo,redo,pos,region,paused,partStart,resumeLimit,
   step,defaultMode,defaultV,write,loop}=state)
 if(typeof ensureMultiTrack==='function')ensureMultiTrack(project)
 $('step').value=step
 $('write').classList.toggle('on',write)
 $('loop').classList.toggle('on',loop)
 $('loop').setAttribute('aria-pressed',String(loop))
 $('insert').disabled=project.tuning.join()!==std.join()
 const en=window.GenmuI18n?.getLang?.()==='en'
 $('insert').title=$('insert').disabled?(en?'Preset chord shapes require standard tuning':'预设指法仅用于标准调弦'):''
 if($('sheet'))$('sheet').scrollLeft=0
 redraw();setFrets(state.extended)
 if(paused!=null)clock(paused)
 if($('neckScroll'))$('neckScroll').scrollLeft=state.neckLeft||0
 if(state.sheetLeft&&$('sheet'))$('sheet').scrollLeft=state.sheetLeft
 if(state.viewportTop&&$('scoreViewport'))$('scoreViewport').scrollTop=state.viewportTop
 if(state.bookTop!=null&&$('scorebook'))$('scorebook').scrollTop=state.bookTop
}

function bindScoreTabs(){
 const list=$('scoreTabs'),tabs=[]
 let selected=null
 function reveal(){
  if(!selected)return
  const node=selected.node
  const left=node.offsetLeft,right=left+node.offsetWidth
  if(left<list.scrollLeft)list.scrollLeft=left
  else if(right>list.scrollLeft+list.clientWidth)list.scrollLeft=right-list.clientWidth
 }
 function updateDocTitle(tab){
  if(!tab||!tab.name)return
  const appName=window.GenmuI18n?.getLang()==='en'?'Genmu':'弦木'
  const next=(dirty?'• ':'')+tab.name+' — '+appName
  if(document.title!==next)document.title=next
 }
 function formatTabTip(name,trackCount,barCount,isDirty){
  const en=window.GenmuI18n?.getLang?.()==='en'
  if(en){
   return name+' · '+trackCount+(trackCount===1?' track':' tracks')+' · '+barCount+(barCount===1?' bar':' bars')+(isDirty?' · Unsaved':'')
  }
  return name+' · '+trackCount+' 轨 · '+barCount+' 小节'+(isDirty?' · 未保存':'')
 }
 function syncTabLabels(tab,proj,isDirty){
  if(!tab)return
  const en=window.GenmuI18n?.getLang?.()==='en'
  const closeTip=(en?'Close ':'关闭 ')+tab.name
  if(tab.close.title!==closeTip){
   tab.close.title=closeTip
   tab.close.setAttribute('aria-label',closeTip)
  }
  const trackCount=proj?.tracks?.length||1
  const barCount=proj?.bars?.length||0
  const tip=formatTabTip(tab.name,trackCount,barCount,isDirty)
  if(tab.button.title!==tip){
   tab.button.title=tip
   tab.button.setAttribute('aria-label',tip)
  }
 }
 function sync(){
  const tab=selected
  if(!tab)return
  const en=window.GenmuI18n?.getLang?.()==='en'
  const rawTitle=tab.alias&&project.title===tab.original?tab.alias:project.title
  const coerced=rawTitle==null?'':String(rawTitle)
  const title=(typeof decodeScoreText==='function'?decodeScoreText(coerced):coerced)||(en?'Untitled':'未命名曲谱')
  let changed=false
  if(tab.title!==title){
   tab.title=title
   const existing=new Set(tabs.filter(t=>t!==tab).map(t=>t.name))
   let n=1
   tab.name=title
   while(existing.has(tab.name))tab.name=title+' ('+(++n)+')'
   tab.label.textContent=tab.name
   changed=true
  }
  if(tab.dirty!==dirty){
   tab.dirty=dirty
   tab.node.classList.toggle('unsaved',dirty)
   changed=true
  }
  syncTabLabels(tab,project,dirty)
  updateDocTitle(tab)
  if(changed)reveal()
 }
 function markActive(tab){
  selected=tab
  for(const t of tabs){
   t.button.tabIndex=t===tab?0:-1
   t.button.setAttribute('aria-selected',String(t===tab))
   t.node.classList.toggle('current',t===tab)
  }
  $('scorePrev').hidden=$('scoreNext').hidden=tabs.length<2
 }
 function select(tab,focus=false){
  if(tab!==selected){
   document.activeElement?.blur()
   if(selected)selected.state=captureScore()
   markActive(tab)
   restoreScore(tab.state);tab.state=null
  }
  if(focus)tab.button.focus({preventScroll:true})
  reveal()
 }
 function close(tab){
  function remove(){
   const i=tabs.indexOf(tab)
   if(i<0)return
   tabs.splice(i,1);tab.node.remove()
   if(tab===selected)selected=null
   if(!tabs.length){open(blank());return}
   if(!selected)select(tabs[Math.min(i,tabs.length-1)],true)
   else{markActive(selected);reveal()}
  }
  if(!tab.dirty)return remove()
  const en=window.GenmuI18n?.getLang?.()==='en'
  dialog(
   en?'Close Score?':'关闭曲谱？',
   en?'<p>"<b id="closingScore"></b>" has unsaved changes. Closing will discard them.</p>':'<p>「<b id="closingScore"></b>」还有未保存的修改。关闭后这些修改将丢失。</p>',
   en?'Discard & Close':'放弃修改并关闭',
   remove
  )
  $('closingScore').textContent=tab.name
  $('cancel').focus()
 }
 function open(p,alias=''){
  const opts=alias&&typeof alias==='object'?alias:null
  const cleanAlias=typeof alias==='string'?alias:(opts&&typeof opts.alias==='string'?opts.alias:'')
  document.activeElement?.blur()
  if(selected)selected.state=captureScore()
  const node=document.createElement('div')
  node.className='scoreTab'
  node.innerHTML='<button role="tab" aria-controls="scorePanel"><span></span></button><button class="scoreClose" tabindex="-1">×</button>'
  const button=node.firstElementChild
  const tab={node,button,label:button.firstElementChild,close:node.lastElementChild,alias:cleanAlias,original:p?.title}
  button.onclick=e=>{select(tab,!e.detail);if(e.detail)button.blur()}
  tab.close.onclick=()=>close(tab)
  node.onauxclick=e=>{if(e.button===1){e.preventDefault();close(tab)}}
  tabs.push(tab);list.append(node)
  markActive(tab)
  if(p===project)sync()
  else {
   replace(p)
   if(typeof window.setHomeView==='function'&&document.body.classList.contains('homing'))window.setHomeView(false)
  }
  if(opts?.markDirty){
   dirty=true
   if(typeof showSaveState==='function')showSaveState()
   sync()
  }
  reveal()
 }
 function cycle(delta,focus=false){
  select(tabs[(tabs.indexOf(selected)+delta+tabs.length)%tabs.length],focus)
 }
 $('scorePrev').onclick=()=>cycle(-1)
 $('scoreNext').onclick=()=>cycle(1)
 $('scoreNew').onclick=()=>$('new').click()
 list.ondblclick=e=>{if(e.target===list)$('new')?.click()}
 const scoreBar=$('scoreBar')
 if(scoreBar)scoreBar.ondblclick=e=>{if(e.target===scoreBar)$('new')?.click()}
 document.addEventListener('genmu:langchange',()=>{
  for(const t of tabs){
   if(t===selected)syncTabLabels(t,project,dirty)
   else syncTabLabels(t,t.state?.project,!!t.dirty)
  }
  updateDocTitle(selected)
  if($('insert'))$('insert').title=$('insert').disabled?(window.GenmuI18n?.getLang?.()==='en'?'Preset chord shapes require standard tuning':'预设指法仅用于标准调弦'):''
 })
 list.onkeydown=e=>{
  if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return
  if(e.key==='ArrowLeft'||e.key==='ArrowRight')cycle(e.key==='ArrowLeft'?-1:1,true)
  else if(e.key==='Home'||e.key==='End')select(e.key==='Home'?tabs[0]:tabs.at(-1),true)
  else if(e.key==='Delete'){if(!e.repeat)close(selected)}
  else return
  e.preventDefault()
 }
 list.addEventListener('wheel',e=>{
  if(e.ctrlKey||e.deltaX||list.scrollWidth<=list.clientWidth)return
  list.scrollLeft+=e.deltaY*(e.deltaMode?28:1)
  e.preventDefault()
 },{passive:false})
 document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||$('popup').open||!e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return
  if(e.code!=='BracketLeft'&&e.code!=='BracketRight')return
  e.preventDefault();cycle(e.code==='BracketLeft'?-1:1)
 })
 window.addEventListener('beforeunload',e=>{
  if(tabs.some(t=>t.dirty)||$('title').value!==project.title){e.preventDefault();e.returnValue=true}
 })
 open(project)
 new ResizeObserver(reveal).observe(list)
 return {open,sync}
}
scoreTabs=bindScoreTabs()
