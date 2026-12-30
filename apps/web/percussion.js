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
 let h=current().hits?.find(h=>h[0]===pos.x),prev=h?h[2]||'body':'body'
 if(prev==='slap'||prev==='pm')prev='body'
 let {spot,hand,v}=hitInfo(h||[0,68,'body']),variant=0
 dialog(en?'Body Hit · Bar '+(pos.i+1):'琴箱敲击 · 第 '+(pos.i+1)+' 小节',
 '<div class="strike"><div class="strikeView">'+strikeInstrument()+
 '<div class="hitSummary"><strong id="pointTitle"></strong><span id="soundDesc"></span></div></div>'+
 '<div class="hitSetup"><b>'+(en?'Strike Position':'敲击位置')+'</b><div id="spots" class="segment">'+spots.map((l,j)=>'<button data-loc="'+j+'"><span>'+(j+1)+'</span>'+spotName(j)+'</button>').join('')+'</div>'+
 '<b>'+(en?'Contact Surface':'接触部位')+'</b><div id="hands" class="segment">'+hands.map((l,j)=>'<button data-hand="'+j+'">'+handName(j)+'</button>').join('')+'</div>'+
 '<label class="slider"><span class="row">'+(en?'Strike Force':'敲击力度')+'<span class="spacer"></span><output class="gold" id="forceV"></output></span><input id="force" type="range" min="15" max="127" value="'+v+'"></label>'+
 '<div class="row"><button class="box" id="tryHit">'+icon('sound')+(en?'Audition Hit':'试听敲击')+'</button><button id="variant" title="'+(en?'Cycle audition sample take':'仅切换试听用的录音')+'">'+(en?'Next Take':'再听一次')+'</button>'+(h?'<button type="button" id="removeHit" class="warn" style="margin-left:auto">'+(en?'Remove Hit':'移除敲击')+'</button>':'')+'</div>'+
 '<label class="hitBatch"><input type="checkbox" id="applyHits"> '+(en?'Apply to all same-type hits in score (keep individual velocities)':'应用到全曲同类敲击，保留各自力度')+'</label></div></div>',h?(en?'Apply':'应用'):(en?'Insert at Beat':'写入当前列'),()=>{
  change(()=>{
   if($('applyHits').checked)for(let b of project.bars)for(let e of b.hits||[])if((e[2]||'body')===prev){e[3]=spot;e[4]=hand}
   let b=current();b.hits=(b.hits||[]).filter(e=>e[0]!==pos.x);b.hits.push([pos.x,v,prev,spot,hand]);b.hits.sort((a,b)=>a[0]-b[0]);project.withBody=true
  });audition(column(),true)
 })
 if($('removeHit'))$('removeHit').onclick=()=>{
  change(()=>{let b=current();b.hits=(b.hits||[]).filter(e=>e[0]!==pos.x)})
  $('popup')?.close()
  notify(en?'Removed body hit at current beat':'已移除当前列琴箱敲击')
 }
 let play=async()=>{
  let token=++trial;context();watchLevels()
  let e=hitEvent([0,v,prev,spot,hand],variant,0,0,0),buf=await decode(e.id)
  if(token!==trial||!$('popup').open)return
  let dry={...preview,hits:preview.input}
  let cancel=voice(audio,dry,e,buf,audio.currentTime+.01)
  active=active.filter(n=>n.end>audio.currentTime);active.push({stop:cancel,s:6,end:audio.currentTime+.44})
 }
 function ui(){
  document.querySelectorAll('[data-loc]').forEach(b=>b.classList.toggle('on',+b.dataset.loc===spot))
  document.querySelectorAll('[data-hand]').forEach(b=>b.classList.toggle('on',+b.dataset.hand===hand))
  for(const btn of document.querySelectorAll('.strike button[data-loc],.strike button[data-hand]'))btn.setAttribute('aria-pressed',String(btn.classList.contains('on')))
  $('pointTitle').textContent=spotName(spot)+' · '+handName(hand)
  $('soundDesc').textContent=spotDesc(spot);range('force',v);$('forceV').value=v+' / 127'
 }
 document.querySelectorAll('[data-loc]').forEach(b=>b.onclick=()=>{spot=+b.dataset.loc;ui();listen()})
 document.querySelectorAll('[data-hand]').forEach(b=>b.onclick=()=>{hand=+b.dataset.hand;ui();listen()})
 function listen(){play().catch(e=>notify(e.message))}
 $('force').oninput=()=>{v=+$('force').value;ui()};$('force').onchange=listen
 $('tryHit').onclick=listen;$('variant').onclick=()=>{variant=(variant+1)%16;listen()};ui()
}
$('configureHit').onclick=strikeDialog
