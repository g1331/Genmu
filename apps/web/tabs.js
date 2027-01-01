// Only inactive tabs own an editor state. The active one lives in the editor
// itself, so switching tabs never copies a score or its undo stack.
function captureScore(){
 return {
  project,savedScore,dirty,undo,redo,pos,region,paused,partStart,resumeLimit,
  step,defaultMode,defaultV,write,loop,extended,neckFrets,neckCapoFocus,neckAutoStep,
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
 if(typeof state.neckCapoFocus==='boolean')neckCapoFocus=state.neckCapoFocus
 if(typeof state.neckAutoStep==='boolean')neckAutoStep=state.neckAutoStep
 redraw();setFrets(state.neckFrets??state.extended)
 if(paused!=null)clock(paused)
 if($('neckScroll'))$('neckScroll').scrollLeft=state.neckLeft||0
 if(state.sheetLeft&&$('sheet'))$('sheet').scrollLeft=state.sheetLeft
 if(state.viewportTop&&$('scoreViewport'))$('scoreViewport').scrollTop=state.viewportTop
 if(state.bookTop!=null&&$('scorebook'))$('scorebook').scrollTop=state.bookTop
}

function bindScoreTabs(){
 const list=$('scoreTabs'),tabs=[]
 let selected=null,tabSeq=0,committingSave=false
 function nextTabId(){
  tabSeq+=1
  return 'tab_'+Date.now().toString(36)+'_'+tabSeq.toString(36)+'_'+Math.random().toString(36).slice(2,6)
 }
 function ensureTabScoreId(p){
  if(!p||typeof p!=='object')return ''
  if(window.PracticeKit?.recent?.ensureScoreId)return window.PracticeKit.recent.ensureScoreId(p)
  if(typeof p.scoreId==='string'&&p.scoreId.trim())return p.scoreId.trim()
  const fallback='score_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,10)
  p.scoreId=fallback
  return fallback
 }
 function findTabById(tabId){
  if(!tabId)return selected
  return tabs.find(t=>t.id===tabId)||null
 }
 function flushOutgoingTab(tab){
  if(!tab)return
  const proj=tab===selected?project:tab.state?.project
  const isDirty=tab===selected?dirty:!!tab.state?.dirty
  if(proj&&isDirty&&window.CommandKit?.autoDraft?.flushTab){
   window.CommandKit.autoDraft.flushTab(tab.id,proj)
  }
 }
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
  if(!committingSave){
   const histMoved=tab.lastUndoLen!==undo.length||tab.lastRedoLen!==redo.length
   const becameDirty=!tab.dirty&&!!dirty
   if(histMoved||becameDirty){
    tab.editRev+=1
   }else if(tab.inFlightSaves>0){
    const curJson=JSON.stringify(project)
    if(curJson!==tab.lastSeenJson){
     tab.editRev+=1
     tab.lastSeenJson=curJson
    }
   }
  }
  tab.lastUndoLen=undo.length
  tab.lastRedoLen=redo.length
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
   const outgoing=selected
   if(outgoing){
    outgoing.state=captureScore()
    flushOutgoingTab(outgoing)
   }
   markActive(tab)
   const st=tab.state
   tab.state=null
   tab.lastUndoLen=st?.undo?.length??0
   tab.lastRedoLen=st?.redo?.length??0
   restoreScore(st)
  }
  if(focus)tab.button.focus({preventScroll:true})
  reveal()
 }
 function close(tab){
  function remove(){
   const i=tabs.indexOf(tab)
   if(i<0)return
   tabs.splice(i,1);tab.node.remove()
   if(window.CommandKit?.clearTabFileHandle)window.CommandKit.clearTabFileHandle(tab.id)
   if(window.CommandKit?.autoDraft?.clear)window.CommandKit.autoDraft.clear(tab.id).catch(()=>{})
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
  const outgoing=selected
  if(outgoing){
   outgoing.state=captureScore()
   flushOutgoingTab(outgoing)
  }
  if(p&&typeof p==='object'){
   ensureTabScoreId(p)
   if(p===project&&!dirty&&undo.length===0){
    if(typeof ensureMultiTrack==='function')ensureMultiTrack(project)
    if(typeof syncActiveTrack==='function')syncActiveTrack(project)
    savedScore=JSON.stringify(project)
   }
  }
  const node=document.createElement('div')
  node.className='scoreTab'
  const id=nextTabId()
  node.dataset.tabId=id
  node.innerHTML='<button role="tab" aria-controls="scorePanel"><span></span></button><button class="scoreClose" tabindex="-1">×</button>'
  const button=node.firstElementChild
  const tab={
   id,node,button,label:button.firstElementChild,close:node.lastElementChild,
   alias:cleanAlias,original:p?.title,
   editRev:0,saveSeq:0,lastCommittedSaveSeq:0,inFlightSaves:0,
   lastUndoLen:0,lastRedoLen:0,lastSeenJson:''
  }
  button.onclick=e=>{select(tab,!e.detail);if(e.detail)button.blur()}
  tab.close.onclick=()=>close(tab)
  node.onauxclick=e=>{if(e.button===1){e.preventDefault();close(tab)}}
  tabs.push(tab);list.append(node)
  markActive(tab)
  if(p===project){
   tab.lastUndoLen=undo.length
   tab.lastRedoLen=redo.length
   sync()
  }else {
   replace(p)
   tab.lastUndoLen=undo.length
   tab.lastRedoLen=redo.length
   if(typeof window.setHomeView==='function'&&document.body.classList.contains('homing'))window.setHomeView(false)
  }
  if(opts?.markDirty){
   tab.editRev+=1
   dirty=true
   if(typeof showSaveState==='function')showSaveState()
   sync()
  }
  reveal()
  return tab.id
 }
 function markEdited(tabId){
  const tab=findTabById(tabId)
  if(!tab)return 0
  tab.editRev+=1
  if(tab===selected&&tab.inFlightSaves>0){
   tab.lastSeenJson=JSON.stringify(project)
  }
  return tab.editRev
 }
 function beginSave(tabId){
  const tab=findTabById(tabId)
  if(!tab)return null
  const isActive=tab===selected
  const targetProj=isActive?project:tab.state?.project
  if(!targetProj||typeof targetProj!=='object')return null
  if(typeof syncActiveTrack==='function')syncActiveTrack(targetProj)
  ensureTabScoreId(targetProj)
  const jsonText=JSON.stringify(targetProj)
  if(tab.inFlightSaves>0&&jsonText!==tab.lastSeenJson){
   tab.editRev+=1
  }
  tab.inFlightSaves+=1
  tab.saveSeq+=1
  tab.lastSeenJson=jsonText
  return {
   tabId:tab.id,
   editRev:tab.editRev,
   saveSeq:tab.saveSeq,
   project:targetProj,
   jsonText,
   settled:false
  }
 }
 function commitSave(token,savedJsonOverride){
  if(!token||!token.tabId)return {committed:false,stale:false,clean:false}
  if(token.settled)return {committed:false,stale:true,tabId:token.tabId,clean:false}
  token.settled=true
  const tab=tabs.find(t=>t.id===token.tabId)||null
  if(!tab)return {committed:false,closed:true,stale:false,clean:false}
  tab.inFlightSaves=Math.max(0,tab.inFlightSaves-1)
  if(token.saveSeq<tab.lastCommittedSaveSeq){
   return {committed:false,stale:true,tabId:tab.id,clean:false}
  }
  const savedJson=typeof savedJsonOverride==='string'?savedJsonOverride:token.jsonText
  const isActive=tab===selected
  const curProj=isActive?project:tab.state?.project
  if(isActive&&typeof syncActiveTrack==='function'&&curProj)syncActiveTrack(curProj)
  const curJson=curProj?JSON.stringify(curProj):''
  const superseded=token.saveSeq<tab.saveSeq
  const unchanged=!superseded&&tab.editRev===token.editRev&&curJson===savedJson
  tab.lastCommittedSaveSeq=token.saveSeq
  if(isActive){
   savedScore=savedJson
   dirty=!unchanged
   tab.lastSeenJson=curJson
   committingSave=true
   try{
    if(typeof showSaveState==='function')showSaveState()
    else sync()
   }finally{
    committingSave=false
   }
  }else{
   if(tab.state){
    tab.state.savedScore=savedJson
    tab.state.dirty=!unchanged
   }
   tab.lastSeenJson=curJson
   tab.dirty=!unchanged
   tab.node.classList.toggle('unsaved',tab.dirty)
   syncTabLabels(tab,tab.state?.project,tab.dirty)
  }
  return {committed:true,stale:false,superseded,tabId:tab.id,isActive,clean:unchanged,dirty:!unchanged}
 }
 function abortSave(token){
  if(!token||!token.tabId||token.settled)return
  token.settled=true
  const tab=tabs.find(t=>t.id===token.tabId)||null
  if(tab)tab.inFlightSaves=Math.max(0,tab.inFlightSaves-1)
 }
 function getActiveId(){
  return selected?.id||null
 }
 function getActiveTabInfo(){
  if(!selected)return null
  return {id:selected.id,name:selected.name,dirty:!!dirty,editRev:selected.editRev,project}
 }
 function getAllTabStates(){
  return tabs.map(t=>{
   const active=t===selected
   return {
    id:t.id,
    active,
    dirty:active?!!dirty:!!t.state?.dirty,
    editRev:t.editRev,
    project:active?project:(t.state?.project||null)
   }
  })
 }
 function hasTab(tabId){
  return tabs.some(t=>t.id===tabId)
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
 return {open,sync,getActiveId,getActiveTabInfo,getAllTabStates,hasTab,markEdited,beginSave,commitSave,abortSave}
}
scoreTabs=bindScoreTabs()
