// Keep the GP convention: a slide belongs to its source and H/P to its arrival.
function stringNote(i,x,s){
 let c=project.bars[i]?.cols[x]
 if(c?.f[s]==null)return null
 return {i,x:+x,s,c,f:c.f[s],fx:c.fx?.[s]||{},t:tm.bars[i].tick+(+x)}
}
function nearby(n,d){
 if(!n)return null
 for(let i=n.i;i>=0&&i<project.bars.length;i+=d){
  let ticks=Object.keys(project.bars[i].cols)
  if(d<0)ticks.reverse()
  for(let x of ticks){
   if(i===n.i&&d*(+x-n.x)<=0)continue
   let q=stringNote(i,x,n.s)
   if(q)return q
  }
 }
 return null
}
function linkType(n,r){
 if(!n||n.fx.dead)return ''
 if(n.fx.exit)return n.fx.slide<0?'outDown':'outUp'
 if(n.fx.slide)return n.fx.slideLegato?'slide':'shift'
 if(r&&!r.fx.dead&&['hammer','pull'].includes(r.fx.link))return r.fx.link
 return ''
}
function techniqueName(k){
 if(window.GenmuI18n?.getLang?.()==='en'){
  return ({slide:'Legato Slide',shift:'Shift Slide',outDown:'Slide Out Down',outUp:'Slide Out Up',hammer:'Hammer-On H',pull:'Pull-Off P'})[k]||''
 }
 return ({slide:'连滑 · 落点不拨',shift:'滑音 · 落点重拨',outDown:'向低品滑出',outUp:'向高品滑出',hammer:'击弦 H',pull:'勾弦 P'})[k]||''
}
function dropLink(n,r){
 if(!n)return
 if(n.fx.slide){
  if(!n.fx.exit&&r)delete r.fx.glideIn
  if(n.fx.exit&&n.fx.hold==='lift')delete n.fx.hold
  for(let k of ['slide','slideLegato','motion','travelMs','exit'])delete n.fx[k]
  const old=n.fx.beforeSlide
  if(old){
   for(const k of ['len','short','hold','writtenRing']){
    if(old[k]==null)delete n.fx[k]
    else n.fx[k]=old[k]
   }
   delete n.fx.beforeSlide
  }
 }
 if(r&&['hammer','pull'].includes(r.fx.link)){
  delete r.fx.link;delete r.fx.legato
 }
}
function unlinkCell(s){
 let n=stringNote(pos.i,pos.x,s)
 if(!n)return
 let left=nearby(n,-1)
 if(left&&!left.fx.exit)dropLink(left,n)
 dropLink(n,nearby(n,1))
}
function refreshTouch(){
 let n=stringNote(pos.i,pos.x,pos.s),ctrl=$('touch'),r=nearby(n,1),kind=linkType(n,r)
 const isStoppedH=q=>!!(q&&q.fx.pitch!=null&&(q.fx.harmonicType===2||(q.fx.tapH&&q.f>0)))
 const openFor=q=>{
  const t=typeof activeBarTuning==='function'?activeBarTuning(q.i,q.x):project.tuning
  const cap=typeof activeBarCapos==='function'?activeBarCapos(q.i,q.x):Array(6).fill(project.capo||0)
  return (t[q.s]??std[q.s])+(cap[q.s]||0)
 }
 let usable=n&&!n.fx.dead&&(n.fx.pitch==null||isStoppedH(n))&&n.c.mode!=='mute'
 let gap=r&&r.t-n.t
 const harmPairOk=n&&r&&(typeof harmonicsCanSlide==='function'
  ?harmonicsCanSlide(n.fx,n.f,openFor(n),r.fx,r.f,openFor(r))
  :(n.fx.pitch==null&&r.fx.pitch==null))
 let pair=usable&&r&&!r.fx.dead&&harmPairOk&&r.c.mode!=='mute'&&r.f!==n.f&&gap<=3840*2&&r.fx.link!=='tap'
 showSlides(n)
 ctrl.disabled=!usable&&!kind
 for(let o of ctrl.options){
  let k=o.value
  o.disabled=k==='clear'?!kind:k==='outDown'?(!usable||!n.f):k==='outUp'?(!usable||n.f===36):!!k&&(!pair||k==='hammer'&&r.f<=n.f||k==='pull'&&r.f>=n.f)
 }
 ctrl.value=kind
 ctrl.classList.toggle('marked',!!kind)
 const en=window.GenmuI18n?.getLang?.()==='en'
 ctrl.title=kind?techniqueName(kind):n&&r?(en?'Link Str '+(n.s+1)+' '+n.f+' → '+r.f:'连接 '+(n.s+1)+' 弦 '+n.f+' → '+r.f+' 品'):(en?'Select the starting note to link to the next note on the same string':'选择前一个音，连接到同弦的下一音')
 if(n){
  let before=nearby(n,-1),prev=linkType(before,n)
  let desc=kind?techniqueName(kind):n.fx.link==='tap'?(en?'LH Tap T':'左手点弦 T'):prev&&!before.fx.exit?techniqueName(prev):n.fx.vib?(en?'Vibrato':'揉弦'):n.fx.bend?(en?'Bend':'推弦'):''
  if(desc)$('detail').textContent+=' · '+desc
 }
}
function changeTouch(kind,n=stringNote(pos.i,pos.x,pos.s),r=nearby(n,1)){
 if(!n)return
 change(()=>{
  dropLink(n,r)
  if(!kind||kind==='clear')return
  n.c.fx??={};let f=n.c.fx[n.s]??={}
  if(['slide','shift','outUp','outDown'].includes(kind)){
   const {len,short,hold,writtenRing}=f
   f.beforeSlide={len,short,hold,writtenRing}
   delete f.entry;delete f.entryMs
  }
  if(kind==='outUp'||kind==='outDown'){
   f.slide=kind==='outDown'?-Math.min(n.f,3):Math.min(36-n.f,3)
   f.exit=true;f.hold='lift';f.len=f.len||step;f.slideLegato=false
   if(f.zone==='capo'||f.zone==='nut')delete f.zone
   return
  }
  if(!r)return
  f.len=r.t-n.t;delete f.short;delete f.writtenRing
  if(f.hold==='lift'||f.hold==='damp')delete f.hold
  r.c.fx??={};let landing=r.c.fx[n.s]??={}
  delete landing.grace
  if(kind==='hammer'||kind==='pull'){
   if(f.zone==='capo'||f.zone==='nut')delete f.zone
   landing.link=kind;landing.legato=true
   if(landing.zone==='capo'||landing.zone==='nut')delete landing.zone
  }else{
   f.slide=r.f-n.f;f.slideLegato=kind==='slide'
   if(f.zone==='capo'||f.zone==='nut')delete f.zone
   delete landing.entry;delete landing.entryMs
   if(f.slideLegato){
    landing.glideIn=true
    if(landing.zone==='capo'||landing.zone==='nut')delete landing.zone
   }else delete landing.glideIn
  }
 })
 if(kind==='hammer'||kind==='pull'||kind==='slide'||kind==='shift')hearConnection(n,r)
 else previewNote(n.s,n.f,n.c)
}
function hearConnection(n,r){
 if(!n||!r)return
 let c=column('pick',n.c.v),s=n.s
 c.f[s]=n.f;c.fx={[s]:{...n.c.fx?.[s],len:r.t-n.t}}
 delete c.fx[s].link;delete c.fx[s].legato;delete c.fx[s].glideIn
 c.pairDemo={s,f:r.f,x:r.t-n.t,v:r.c.v,fx:{...r.fx}}
 audition(c)
}
function paintLinks(){
 const grid=$('grid'),ns='http://www.w3.org/2000/svg'
 grid.querySelectorAll('.tabLinks,.metricLayer').forEach(layer=>layer.remove())
 if(!grid.offsetWidth)return
 let svg=document.createElementNS(ns,'svg')
 let width=grid.scrollWidth,height=grid.offsetHeight
 svg.setAttribute('width',width);svg.setAttribute('height',height)
 svg.setAttribute('aria-hidden','true');svg.setAttribute('class','tabLinks')
 let bounds=grid.getBoundingClientRect()
 function element(k,attrs,parent=svg){
  let tag=document.createElementNS(ns,k)
  for(let [a,b] of Object.entries(attrs))tag.setAttribute(a,b)
  parent.append(tag);return tag
 }
 function curve(type,x,y,end,s,dir,carry){
  let col=type==='hammer'||type==='pull'?'#7fe2cf':type==='shift'?'#ffca86':'#9dc8ff'
  let group=element('g',{'data-gesture':type,'data-string':s+1,stroke:col,fill:'none','stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round'})
  let draw=d=>element('path',{d},group)
  let center=(x+end)/2
  if(type==='hammer'||type==='pull'){
   draw('M '+x+' '+(y-4)+' Q '+center+' '+(y-16)+' '+end+' '+(y-4))
   element('text',{x:center,y:y-7,fill:col},group).textContent=type==='hammer'?'H':'P'
  }else{
   let y1=y+dir*5,y2=y-dir*5
   draw('M '+x+' '+y1+' L '+end+' '+y2)
   if(type.startsWith('out'))draw('M '+(end-5)+' '+(y2+dir*.3)+' L '+end+' '+y2+' L '+(end-2)+' '+(y2+dir*4.4))
   if(type==='slide'&&!carry)draw('M '+(x-1)+' '+(y-8)+' Q '+center+' '+(y-16)+' '+(end+1)+' '+(y-8))
   if(type==='shift')element('circle',{cx:end-1,cy:y2,r:1.9,fill:col,stroke:'none'},group)
  }
 }
 for(let el of grid.querySelectorAll('.col[data-i]')){
  for(let s=0;s<6;s++){
   let n=stringNote(+el.dataset.i,+el.dataset.x,s)
   if(!n)continue
   let btn=el.children[s+1],b=btn.getBoundingClientRect(),x=b.left-bounds.left+b.width/2,y=b.top-bounds.top+b.height/2
   let r=nearby(n,1),kind=linkType(n,r),before=nearby(n,-1),incoming=linkType(before,n)
   let tags=[]
   if(kind)tags.push(techniqueName(kind))
   if(incoming&&!before.fx.exit)tags.push('接续'+techniqueName(incoming))
   if(incoming&&before.i<page()&&!before.fx.exit){
    curve(incoming,31,y,x-9,s,n.f>before.f?1:-1,true)
   }
   if(kind){
    let dest=!n.fx.exit&&r&&$('c'+r.i+'_'+r.x)?.children[s+1]
    let end=dest?dest.getBoundingClientRect().left-bounds.left+dest.offsetWidth/2-9:Math.min(width-3,x+(n.fx.exit?25:30))
    if(end-x>=14)curve(kind,x+10,y,end,s,(n.fx.slide||0)>0?1:-1,!dest)
   }
   if(n.fx.entry){
    element('text',{x:x-11,y:y-3,fill:'#87cdd9','data-gesture':'entry'},svg).textContent=n.fx.entry<0?'↗':'↘'
    tags.push('滑入')
   }
   let stamp=n.fx.link==='tap'?'T':n.fx.bend?'B↗':n.fx.vib?'∿':null
   if(stamp){
    element('text',{x,y:y-8,fill:'#ffc788','data-gesture':stamp},svg).textContent=stamp
    tags.push(stamp==='T'?'左手点弦':stamp==='∿'?'揉弦':'推弦')
   }
   let base=btn.dataset.base??=btn.title
   btn.title=[base,...tags].join(' · ');btn.setAttribute('aria-label',btn.title)
  }
 }
 grid.append(svg);editMeter27()
}
function bindNotation(){
 bindSlideEditor()
 $('touch').onchange=()=>changeTouch($('touch').value)
 $('symbols').onclick=()=>{
  if(window.GenmuI18n?.getLang?.()==='en'){
   dialog('TAB Notation Legend','<div class="keyList"><b>H　P</b><span>Arc linking two notes on the same string: H = Hammer-On, P = Pull-Off.</span><b>╱　╲</b><span>Ascending or descending slide. Arc indicates Legato Slide (no re-pick); dot indicates Shift Slide (re-pick); arrow indicates Slide Out.</span><b>T　◇</b><span>Left-hand Tap and Harmonics. T.H. = Tap Harmonic, A.H. = Artificial Harmonic, RHT = Right-Hand Tap.</span><b>B↗　∿</b><span>String Bend and Vibrato.</span><b>↓　↑　×</b><span>Downstroke, Upstroke, and Dead Note. Ras.² / Ras.³ indicate 2- or 3-finger Rasgueado.</span><b>PM　AM</b><span>PM = Palm kick above soundhole; AM = Nail strike; AM↓ = Nail brush strum.</span></div><p>Select either the start or destination note to configure Legato / Pick / Remove in String Slides on the right panel. Use Slide In for single-note grace slides, and String Link for H/P and Slide Out. Changes save with the project.</p>','Got it')
   return
  }
  dialog('六线谱奏法','<div class="keyList"><b>H　P</b><span>弧线连接同一根弦上的两个音。H 是击弦，P 是勾弦。</span><b>╱　╲</b><span>向高品、低品滑动。蓝色弧线表示滑到后不拨，金色斜线末端的小点表示重拨。箭头表示直接滑出。</span><b>T　◇</b><span>左手点弦、泛音。谱下的 T.H. 表示拍泛音，RHT 表示右手点弦。</span><b>B↗　∿</b><span>推弦、揉弦。</span><b>↓　↑　×</b><span>下扫、上扫、制音。轮² 和轮³ 表示连续两次或三次短扫。</span><b>PM　AM</b><span>PM 敲音孔上方，AM 用指甲打弦，AM↓ 让指甲依次扫响多根弦。</span></div><p>选起点或落点，在右侧「同弦滑音」选连滑、重拨或移除。单音起滑用「起音滑入」。击勾弦和滑出在「接下一音」里设置。改动随工程保存。</p>','知道了')
 }
 let resize=new ResizeObserver(()=>paintLinks());resize.observe($('grid'))
 document.fonts.ready.then(paintLinks)
}

// A link can be edited from either end. Grab the two actual notes on
// the selected string, never the next column or another voice of the chord.
function currentPair(side){
 const n=stringNote(pos.i,pos.x,pos.s)
 return side==='prev'?[nearby(n,-1),n]:[n,nearby(n,1)]
}
function slideReason(a,b){
 const en=window.GenmuI18n?.getLang?.()==='en'
 if(!a||!b)return en?'No adjacent note':'没有相邻音'
 const openFor=q=>{
  const t=typeof activeBarTuning==='function'?activeBarTuning(q.i,q.x):project.tuning
  const cap=typeof activeBarCapos==='function'?activeBarCapos(q.i,q.x):Array(6).fill(project.capo||0)
  return (t[q.s]??std[q.s])+(cap[q.s]||0)
 }
 const harmCompat=typeof harmonicsCanSlide==='function'
  ?harmonicsCanSlide(a.fx,a.f,openFor(a),b.fx,b.f,openFor(b))
  :(a.fx.pitch==null&&b.fx.pitch==null)
 if(!harmCompat||[a,b].some(q=>q.fx.dead||q.fx.mute||q.fx.bend||q.c.slap||q.c.mode==='mute'||q.c.am||q.c.roll||q.c.tambora||q.fx.link==='tap'))return en?'Technique conflict':'奏法冲突'
 if(a.f===b.f)return en?'Same fret':'同品无需滑音'
 if(a.fx.entry||b.fx.entry)return en?'Clear slide-in first':'先取消起音滑入'
 if(b.t-a.t>7680)return en?'Notes too far apart':'两音间隔过长'
 if(a.fx.exit)return en?'Clear slide-out first':'先移除滑出'
 if(['hammer','pull'].includes(b.fx.link))return en?'Clear H/P first':'先移除击勾弦'
 return ''
}
function showSlides(n){
 $('slideEditor').hidden=!n
 if(!n)return
 const en=window.GenmuI18n?.getLang?.()==='en'
 $('slideString').textContent=en?('Str '+(n.s+1)+' · Fret '+n.f):((n.s+1)+' 弦 · '+n.f+' 品')
 for(let side of ['prev','next']){
  const [a,b]=currentPair(side),row=$('slide-'+side)
  const state=a?.fx.slide&&!a.fx.exit&&b&&a.f+a.fx.slide===b.f?(a.fx.slideLegato?'slide':'shift'):''
  const exit=side==='next'&&n.fx.exit
  const why=exit?'':slideReason(a,b)
  const active=!!state||exit
  const title=side==='prev'?(en?'Slide from previous note':'从上一音滑入'):(en?'Slide to next note':'滑到下一音')
  row.querySelector('span').textContent=exit?(en?'Out':'滑出'):side==='prev'?(en?'From':'滑入'):(en?'To':'滑到')
  row.querySelector('b').textContent=exit?(n.fx.slide<0?(en?'Down':'低品'):(en?'Up':'高品')):a&&b?a.f+' → '+b.f:'—'
  row.title=why||title
  const buttons=row.querySelectorAll('button')
  for(const btn of buttons){
   const op=btn.dataset.slide
   btn.hidden=!!(exit&&op!=='clear')||!!(why&&!active)
   btn.disabled=op==='clear'?!active:!!why||!!exit
   btn.setAttribute('aria-pressed',String(state===op))
   btn.title=op==='clear'?(en?'Remove this slide, keep notes':'移除此处滑音，保留音符'):title+(op==='slide'?(en?', legato landing':'，落点不拨'):(en?', re-pick landing':'，落点重拨'))
  }
  row.querySelector('small').textContent=why&&!active?why:''
 }
}
function editSlide(side,kind){
 const [a,b]=currentPair(side)
 if(!a)return
 if(kind==='clear'){
  if(!a.fx.slide)return
  const exit=a.fx.exit
  change(()=>dropLink(a,exit?null:b))
  if(!exit&&b)hearConnection(a,b)
  return
 }
 const why=slideReason(a,b)
 if(why)return notify(why)
 if(!a.fx.slide)return changeTouch(kind,a,b)
 change(()=>{
  a.fx.slideLegato=kind==='slide'
  b.c.fx??={};const f=b.c.fx[b.s]??={}
  if(a.fx.slideLegato)f.glideIn=true
  else delete f.glideIn
 })
 hearConnection(a,b)
}
function bindSlideEditor(){
 for(const side of ['prev','next']){
  const row=$('slide-'+side)
  for(const btn of row.querySelectorAll('button'))btn.onclick=()=>editSlide(side,btn.dataset.slide)
 }
}
