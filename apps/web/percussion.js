const GENMU_STRIKE_EN={
 spots:[
  {name:'Lower Bout',desc:'Near tailblock, deep warm bass'},
  {name:'Near Bridge',desc:'Below bridge, punchy attack with string ring'},
  {name:'Soundhole Rim',desc:'Outer soundhole rim, pronounced cavity resonance'},
  {name:'Upper Bout',desc:'Upper top near neck, tight and focused'},
  {name:'Side Rim',desc:'Waist side rim, crisp woody knock'}
 ],
 hands:[
  {name:'Palm Heel'},
  {name:'Finger Pad'},
  {name:'Fingertip'},
  {name:'Nail'},
  {name:'Knuckle'}
 ]
}
if(typeof window!=='undefined')window.GENMU_STRIKE_EN=GENMU_STRIKE_EN
let trial=0
function strikeDialog(){
 halt()
 const en=window.GenmuI18n?.getLang?.()==='en'
 const spotName=j=>en?GENMU_STRIKE_EN.spots[j].name:spots[j].name
 const spotDesc=j=>en?GENMU_STRIKE_EN.spots[j].desc:spots[j].desc
 const handName=j=>en?GENMU_STRIKE_EN.hands[j].name:hands[j].name
 const isEffectivePmHit=(hit,bar)=>{
  if(!hit)return false
  const kind=hit[2]||'body'
  return kind==='pm'||(!!project.pmBass&&((kind==='body'&&hit[3]==null)||(kind==='tap'&&bar?.annotations?.[hit[0]]==='底')))
 }
 let h=current().hits?.find(h=>h[0]===pos.x)
 const hitKind=h?(isEffectivePmHit(h,current())?'pm':(h[2]||'body')):'body'
 let {spot,hand,v}=hitInfo(h?(hitKind==='pm'?[h[0],h[1],'pm',2,0,h[5]]:h):[0,68,'body']),variant=0
 let tone=typeof hitToneValues==='function'?hitToneValues(h?.[5]):{transient:50,low:50,resonance:50,decay:50}
 const hasInitialTone=!!(typeof normalizeHitTone==='function'&&normalizeHitTone(tone))
 const toneSpecs=[
  {key:'transient',id:'hitToneTransient',zh:'瞬态',en:'Transient',tipZh:'起音清脆度与高频拍击瞬态（默认 50）',tipEn:'Attack snap and high-frequency click clarity (default 50)'},
  {key:'low',id:'hitToneLow',zh:'低频',en:'Low',tipZh:'琴箱低频胸腔厚度（默认 50）',tipEn:'Low-frequency chest and cavity weight (default 50)'},
  {key:'resonance',id:'hitToneResonance',zh:'共鸣',en:'Resonance',tipZh:'琴体空腔与开放弦耦合共鸣（默认 50）',tipEn:'Sympathetic body and open-string modal coupling (default 50)'},
  {key:'decay',id:'hitToneDecay',zh:'衰减',en:'Decay',tipZh:'敲击包络时长与尾音衰减（默认 50）',tipEn:'Percussion envelope duration and tail length (default 50)'}
 ]
 const toneHtml='<details class="hitToneBox" id="hitToneDetails"'+(hasInitialTone?' open':'')+'>'+
  '<summary class="hitToneSummary"><span>'+(en?'Timbre':'音色微调')+'</span><span class="hitToneBadge" id="hitToneBadge" hidden>'+(en?'Custom':'已微调')+'</span></summary>'+
  '<div class="hitToneBody"><div class="hitToneGrid">'+
  toneSpecs.map(spec=>'<label class="slider hitToneSlider" title="'+(en?spec.tipEn:spec.tipZh)+'"><span class="row"><span>'+(en?spec.en:spec.zh)+'</span><output class="gold" id="'+spec.id+'V"></output></span><input id="'+spec.id+'" data-tone-key="'+spec.key+'" aria-label="'+(en?spec.en:spec.zh)+'" type="range" min="0" max="100" value="'+tone[spec.key]+'"></label>').join('')+
  '</div><div class="hitToneFoot"><button type="button" id="resetHitTone" title="'+(en?'Reset all timbre sliders to neutral 50':'将四项音色微调复位为默认 50')+'">'+(en?'Reset':'复位')+'</button></div></div></details>'
 dialog(en?'Body Hit · Bar '+(pos.i+1):'琴箱敲击 · 第 '+(pos.i+1)+' 小节',
 '<div class="strike"><div class="strikeView">'+strikeInstrument()+
 '<div class="hitSummary"><strong id="pointTitle"></strong><span id="soundDesc"></span></div></div>'+
 '<div class="hitSetup"><b>'+(en?'Strike Position':'敲击位置')+'</b><div id="spots" class="segment">'+spots.map((l,j)=>'<button data-loc="'+j+'"><span>'+(j+1)+'</span>'+spotName(j)+'</button>').join('')+'</div>'+
 '<b>'+(en?'Contact Surface':'接触部位')+'</b><div id="hands" class="segment">'+hands.map((l,j)=>'<button data-hand="'+j+'">'+handName(j)+'</button>').join('')+'</div>'+
 '<label class="slider"><span class="row">'+(en?'Strike Force':'敲击力度')+'<span class="spacer"></span><output class="gold" id="forceV"></output></span><input id="force" type="range" min="15" max="127" value="'+v+'"></label>'+
 toneHtml+
 '<div class="row"><button class="box" id="tryHit">'+icon('sound')+(en?'Audition Hit':'试听敲击')+'</button><button id="variant" title="'+(en?'Cycle audition sample take':'仅切换试听用的录音')+'">'+(en?'Next Take':'再听一次')+'</button>'+(h?'<button type="button" id="removeHit" class="warn" style="margin-left:auto">'+(en?'Remove Hit':'移除敲击')+'</button>':'')+'</div>'+
 '<label class="hitBatch"><input type="checkbox" id="applyHits"> '+(en?'Apply to all same-type hits in score (keep individual velocities)':'应用到全曲同类敲击，保留各自力度')+'</label></div></div>',h?(en?'Apply':'应用'):(en?'Insert at Beat':'写入当前列'),()=>{
  const normTone=typeof normalizeHitTone==='function'?normalizeHitTone(tone):null
  change(()=>{
   if($('applyHits').checked){
    for(let b of project.bars)for(let e of b.hits||[]){
     const eKind=isEffectivePmHit(e,b)?'pm':(e[2]||'body')
     if(eKind!==hitKind)continue
     if(hitKind==='body'||hitKind==='tap'){e[3]=spot;e[4]=hand}
     else if(hitKind==='pm'){e[2]='pm';e[3]=2;e[4]=0}
     if(normTone){
      if(e[2]==null)e[2]=hitKind
      if(e[3]==null)e[3]=hitKind==='pm'?2:hitKind==='tap'?3:0
      if(e[4]==null)e[4]=hitKind==='pm'?0:hitKind==='tap'?2:1
      e[5]={...normTone}
     }else if(e.length>5)e.length=5
    }
   }
   const nextSpot=hitKind==='pm'?2:spot
   const nextHand=hitKind==='pm'?0:hand
   const nextHit=normTone?[pos.x,v,hitKind,nextSpot,nextHand,{...normTone}]:[pos.x,v,hitKind,nextSpot,nextHand]
   replaceHitsAt(current(),pos.x,[nextHit],step);project.withBody=true
  });audition(column(),true)
 })
 if($('removeHit'))$('removeHit').onclick=()=>{
  change(()=>replaceHitsAt(current(),pos.x,[],step))
  $('popup')?.close()
  notify(en?'Removed body hit at current beat':'已移除当前列琴箱敲击')
 }
 let play=async()=>{
  let token=++trial;context();watchLevels()
  const normTone=typeof normalizeHitTone==='function'?normalizeHitTone(tone):null
  let tuple=hitKind==='pm'
   ?(normTone?[0,v,'body',2,0,normTone]:[0,v,'body',2,0])
   :(normTone?[0,v,hitKind,spot,hand,normTone]:[0,v,hitKind,spot,hand])
  let e=hitEvent(tuple,variant,0,0,0)
  if(hitKind==='pm'){
   e.id=e.id.replace('hit_','kick_')
   e.detune*=.42
   e.fx.pm=true
  }
  let buf=await decode(e.id)
  if(token!==trial||!$('popup').open)return
  let dry={...preview,hits:preview.input}
  let cancel=voice(audio,dry,e,buf,audio.currentTime+.01)
  active=active.filter(n=>n.end>audio.currentTime);active.push({stop:cancel,s:6,end:audio.currentTime+.68})
 }
 const fixedPmGeom=hitKind==='pm'
 function ui(){
  document.querySelectorAll('[data-loc]').forEach(b=>{
   b.classList.toggle('on',+b.dataset.loc===spot)
   if(b.tagName==='BUTTON')b.disabled=fixedPmGeom
  })
  document.querySelectorAll('[data-hand]').forEach(b=>{
   b.classList.toggle('on',+b.dataset.hand===hand)
   if(b.tagName==='BUTTON')b.disabled=fixedPmGeom
  })
  for(const btn of document.querySelectorAll('.strike button[data-loc],.strike button[data-hand]'))btn.setAttribute('aria-pressed',String(btn.classList.contains('on')))
  $('pointTitle').textContent=spotName(spot)+' · '+handName(hand)
  $('soundDesc').textContent=spotDesc(spot);range('force',v);$('forceV').value=v+' / 127'
  let custom=false
  for(const spec of toneSpecs){
   const val=tone[spec.key]
   if(val!==50)custom=true
   range(spec.id,val)
   if($(spec.id+'V'))$(spec.id+'V').value=String(val)
  }
  if($('hitToneBadge'))$('hitToneBadge').hidden=!custom
  if($('resetHitTone'))$('resetHitTone').disabled=!custom
 }
 document.querySelectorAll('[data-loc]').forEach(b=>b.onclick=()=>{if(fixedPmGeom)return;spot=+b.dataset.loc;ui();listen()})
 document.querySelectorAll('[data-hand]').forEach(b=>b.onclick=()=>{if(fixedPmGeom)return;hand=+b.dataset.hand;ui();listen()})
 function listen(){play().catch(e=>notify(e.message))}
 $('force').oninput=()=>{v=+$('force').value;ui()};$('force').onchange=listen
 for(const spec of toneSpecs){
  const el=$(spec.id)
  if(!el)continue
  el.oninput=()=>{tone[spec.key]=+el.value;ui()}
  el.onchange=listen
 }
 if($('resetHitTone'))$('resetHitTone').onclick=()=>{
  tone={transient:50,low:50,resonance:50,decay:50}
  ui();listen()
 }
 $('tryHit').onclick=listen;$('variant').onclick=()=>{variant=(variant+1)%16;listen()};ui()
}
$('configureHit').onclick=strikeDialog
