const assert=require('node:assert/strict'),fs=require('node:fs')
const {launchBrowser,standaloneUrl}=require('./_browser.cjs')
const SHOTS=process.argv.includes('--screenshots')
;(async()=>{
 const b=await launchBrowser()
 try{
  const p=await b.newPage({offline:true,locale:'zh-CN',viewport:{width:1440,height:860}})
  const err=[]
  p.on('pageerror',e=>err.push(e.message))
  p.setDefaultTimeout(4500)
  await p.goto(standaloneUrl())
  const ev=f=>p.evaluate(f),click=s=>p.click(s)
  const action=id=>click('[data-gtp-act="'+id+'"]')
  // A free-ringing open string followed by a sixteenth-note kick.
  await click('#editView')
  await ev(()=>{
   const score=blank(),bar1=bar(4,4)
   score.bars=[bar1];score.bpm=score.base=120;score.resonate=true
   for(const [x,len] of [[0,1920],[2160,1440],[3600,240]]){
    const c=bar1.cols[x]=column('pick',76)
    c.f[0]=0;c.fx={0:{len}}
    writeBeat(bar1,x,len)
   }
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   selectCell(0,1920,4);redraw()
  })
  const meter=()=>ev(()=>inspectRhythm(current()))
  assert.equal((await meter()).missing,240)
  await action('dur:240');await action('pm')
  assert.equal((await meter()).message,'')
  assert.equal(await p.inputValue('#length'),'240')
  assert(await p.isEnabled('#length'))
  // Fixed positions still allow deliberately overlapping beats.
  await action('autoShift')
  await action('dur:480')
  assert.deepEqual((await meter()).collisions,[[2160,2400]])
  await p.selectOption('#length','240')
  await action('dot')
  assert.equal(await ev(()=>beatAt(current(),1920).len),360)
  await action('dot');await action('triplet')
  assert.equal((await meter()).missing,80)
  await action('dur:120');await action('triplet')
  assert.deepEqual(await ev(()=>{
   const {len,den,dots,tuplet,flags}=scoreBeats(current()).find(r=>r.x===1920)
   return [len,den,dots,tuplet,flags]
  }),[80,32,0,3,3])
  await action('dur:240')
  await action('autoShift')
  await action('letRing');await action('letRing')
  assert.equal((await meter()).message,'')
  const saved=await ev(()=>JSON.stringify(project))
  await p.evaluate(s=>{
   window.__gtpHost.openProject(validate(JSON.parse(s)));selectCell(0,1920,4);redraw()
  },saved)
  assert.equal((await meter()).message,'')
  assert.deepEqual(await ev(()=>{
   const b=current(),tm=timing(project),events=arrangeAll(project,tm)
   const hit=tm.at(1920),prior=events.find(e=>e.s===0&&e.beat===0)
   return [beatAt(b,1920).len,!!b.cols[1920],!!b.stops?.includes(1920),
    events.some(e=>e.fx.pm&&e.beat===hit),prior.end>hit+.05]
  }),[240,false,false,true,true])
  await action('rest');await action('rest')
  assert.equal(await ev(()=>current().hits.length),1)
  assert.equal(await ev(()=>current().stops.includes(1920)),false)
  await action('pm')
  assert.equal((await meter()).missing,240)
  await click('#undo')
  assert.equal((await meter()).message,'')
  await ev(()=>{selectCell(0,0,0);redraw()})
  await action('pm')
  assert.equal((await meter()).beats.length,4)
  await ev(()=>put(null))
  assert.equal(await ev(()=>beatAt(current(),0).len),1920)
  assert.equal((await meter()).message,'')
  // Clipping at the end of a bar must shorten the stem flags as well.
  assert.deepEqual(await ev(()=>{
   GTPEditor.copySelection(window.__gtpHost)
   selectCell(0,3600,0);GTPEditor.pasteSelection(window.__gtpHost)
   const r=scoreBeats(current()).find(r=>r.x===3600)
   return [r.len,r.den,r.flags,hasHitAt(current(),3600)]
  }),[240,16,2,true])
  // Moving an old hit into the cursor position is not a new hit at the grid length.
  assert.deepEqual(await ev(()=>{
   const p=blank(),b=bar(4,4);p.bars=[b]
   b.cols[0]=column();b.cols[0].f[0]=0;writeBeat(b,0,480)
   b.hits=[[480,78,'pm'],[720,78,'pm']]
   syncActiveTrack(p);window.__gtpHost.openProject(p);selectCell(0,0,0)
   window.__gtpHost.setStep(480);spliceColumn(true)
   const first=editableBeatAt(current(),0)
   GTPEditor.copySelection(window.__gtpHost)
   selectCell(0,1920,0);GTPEditor.pasteSelection(window.__gtpHost)
   return [first.len,!!beatAt(current(),0),beatAt(current(),1920)?.len]
  }),[240,false,240])
  // Load copyright-free multi-track Duo demo and select its acoustic body percussion track
  await click('#fileMenu summary');await click('#demoDuo')
  await ev(()=>{selectTrack(project,2);selectCell(0,960,0);redraw()})
  await click('[data-panel="gesture"]');await click('#configureHit')
  if(SHOTS){fs.mkdirSync('test-results',{recursive:true});await p.locator('#popup').screenshot({path:'test-results/body.png'})}
  for(let i=0;i<5;i++){
   await click('.strikePin[data-loc="'+i+'"]')
   for(let j=0;j<5;j++){
    await click('[data-hand="'+j+'"]')
    const [spot,hand]=await ev(()=>[+document.querySelector('#spots .on').dataset.loc,+document.querySelector('#hands .on').dataset.hand])
    assert.equal(spot,i);assert.equal(hand,j)
   }
  }
  await click('#tryHit')
  await p.waitForFunction(()=>meters.some(x=>x.peak>.0001))
  if(SHOTS)await p.locator('#popup').screenshot({path:'test-results/rim.png'})
  await click('#ok')
  assert(await ev(()=>beatAt(current(),960)?.len===step))
  assert.deepEqual(await ev(()=>{
   const host=window.__gtpHost
   selectCell(0,1440,0);host.setStep(240);host.put(0)
   selectCell(0,1440,1);host.setStep(480);host.put(0)
   const a=beatAt(current(),1440)?.len
   host.put(null);const b=beatAt(current(),1440)?.len
   selectCell(0,1440,0);host.put(null)
   selectCell(0,960,0);redraw()
   return [a,b,!!beatAt(current(),1440)]
  }),[240,240,false])
  const inspect=()=>ev(()=>current().hits.find(h=>h[0]===pos.x))
  assert.deepEqual((await inspect()).slice(3,5),[4,4])
  await click('#configureHit')
  await click('[data-hand="0"]')
  await click('#cancel')
  assert.deepEqual((await inspect()).slice(3,5),[4,4])
  await p.setViewportSize({width:390,height:844})
  await click('#configureHit')
  assert(await ev(()=>$('popup').scrollWidth<=$('popup').clientWidth+1))
  await click('.strikePin[data-loc="0"]');await click('#ok')
  assert.equal((await inspect())[3],0)
  // Erase only the selected lane, then close the slot once its last hit goes.
  await ev(()=>{
   const b=project.bars[0]=bar()
   b.hits=[[0,75,'pm'],[0,65,'tap'],[240,82,'slap'],[480,72,'body']]
   for(const x of [0,240,480])writeBeat(b,x,240)
   syncActiveTrack(project);selectCell(0,0,0);redraw();$('scoreViewport').focus()
  })
  const lanes=()=>ev(()=>current().hits.map(h=>[h[0],h[2]]))
  await p.keyboard.press('Delete');await p.keyboard.press('Delete')
  assert.deepEqual(await lanes(),[[0,'pm'],[240,'slap'],[480,'body']])
  await ev(()=>{selectCell(0,0,3);redraw()})
  await p.keyboard.press('Delete')
  assert.deepEqual(await lanes(),[[0,'slap'],[240,'body']])
  assert.deepEqual(await ev(()=>current().rhythm.map(r=>r.x)),[0,240])
  await p.keyboard.press('Control+z')
  assert.deepEqual(await lanes(),[[0,'pm'],[240,'slap'],[480,'body']])
  // On older percussion tracks an unspecified body hit is drawn on the PM lane.
  await ev(()=>{
   project.pmBass=true
   current().hits=[[0,80],[0,99,'body',0,1],[240,81,'tap']]
   selectCell(0,0,2);redraw()
  })
  await p.keyboard.press('Delete')
  assert.deepEqual(await ev(()=>current().hits),[[0,80],[240,81,'tap']])
  await ev(()=>{selectCell(0,0,3);redraw()})
  await p.keyboard.press('Delete')
  assert.deepEqual(await lanes(),[[0,'tap']])
  // Regression: inserting PM, boardSlap, lightMute, or TA into narrow gaps must
  // clamp beat duration to available room and write/clean explicit b.rhythm entries.
  await ev(()=>{
   const score=blank(),b=bar(4,4)
   score.bars=[b];score.bpm=score.base=120
   for(const [x,len] of [[0,480],[480,240],[720,240],[960,240],[1200,240],[1440,240],[1680,240],[2160,240],[2400,480],[3120,240],[3360,480]]){
    const c=b.cols[x]=column('pick',76);c.f[5]=0;c.fx={5:{len}}
    writeBeat(b,x,len)
   }
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   window.__gtpHost.setStep(480);selectCell(0,1920,4);redraw()
  })
  await action('pm')
  assert.deepEqual(await ev(()=>[beatAt(current(),1920)?.len,inspectRhythm(current()).collisions]),[240,[]])
  await ev(()=>{selectCell(0,2880,4);redraw()})
  await action('boardSlap')
  assert.deepEqual(await ev(()=>[beatAt(current(),2880)?.len,current().cols[2880]?.fx?.[3]?.len,inspectRhythm(current()).message]),[240,240,''])
  await action('boardSlap')
  assert.deepEqual(await ev(()=>[!!current().cols[2880],!!beatAt(current(),2880),inspectRhythm(current()).missing]),[false,false,240])
  await action('lightMute')
  assert.deepEqual(await ev(()=>[beatAt(current(),2880)?.len,current().cols[2880]?.fx?.[3]?.len,inspectRhythm(current()).message]),[240,240,''])
  await action('lightMute')
  assert.deepEqual(await ev(()=>[!!current().cols[2880],!!beatAt(current(),2880)]),[false,false])
  await ev(()=>{selectCell(0,2880,5);redraw()})
  await action('ta')
  assert.deepEqual(await ev(()=>[beatAt(current(),2880)?.len,current().cols[2880]?.fx?.[5]?.len,inspectRhythm(current()).message]),[240,240,''])
  await action('ta')
  assert.deepEqual(await ev(()=>[!!current().cols[2880],!!beatAt(current(),2880)]),[false,false])
  // Regression M1: applying & toggling off palette techniques preserves legacy column duration (960) with step=480.
  for(const tech of ['boardSlap','lightMute','ta']){
   await ev(()=>{
    const score=blank(),b=bar(4,4)
    score.bars=[b];b.cols[0]=column('pick',76);b.cols[0].f[3]=0;b.cols[0].fx={3:{len:960,dead:true}}
    writeBeat(b,960,2880,true)
    syncActiveTrack(score);window.__gtpHost.openProject(score)
    window.__gtpHost.setStep(480);selectCell(0,0,3);redraw()
   })
   await action(tech);await action(tech)
   assert.deepEqual(await ev(()=>[rhythmEvents(current()).find(r=>r.x===0)?.len,!!beatAt(current(),0),inspectRhythm(current()).missing]),[960,false,0])
  }
  // Regression M2: applying techniques to an imported secondary voice or a standalone hit
  // under a legacy primary column keeps it secondary (zero collisions).
  for(const tech of ['boardSlap','lightMute','ta']){
   await ev(()=>{
    const score=blank(),b=bar(4,4)
    score.bars=[b];b.cols[0]=column('pick',76);b.cols[0].f[0]=3;writeBeat(b,0,960)
    b.cols[480]=column('pick',76);b.cols[480].f[3]=0;b.cols[480].fx={3:{len:240,dead:true}}
    writeBeat(b,960,2880,true)
    syncActiveTrack(score);window.__gtpHost.openProject(score)
    window.__gtpHost.setStep(480);selectCell(0,480,3);redraw()
   })
   await action(tech)
   assert.deepEqual(await ev(()=>[rhythmEvents(current()).find(r=>r.x===480)?.secondary,!!beatAt(current(),480),inspectRhythm(current()).collisions]),[true,false,[]])
   await ev(()=>{
    const score=blank(),b=bar(4,4)
    score.bars=[b];b.cols[0]=column('pick',76);b.cols[0].f[0]=3;b.cols[0].fx={0:{len:960}}
    b.hits=[[480,70,'body']]
    syncActiveTrack(score);window.__gtpHost.openProject(score)
    window.__gtpHost.setStep(480);selectCell(0,480,4);redraw()
   })
   await action(tech)
   assert.deepEqual(await ev(()=>[rhythmEvents(current()).find(r=>r.x===480)?.secondary,beatAt(current(),0)?.len,inspectRhythm(current()).collisions]),[true,960,[]])
  }
  await ev(()=>{
   const score=blank(),b=bar(4,4)
   score.bars=[b];b.cols[0]=column('pick',76);b.cols[0].f[0]=3;b.cols[0].fx={0:{len:960}}
   b.hits=[[480,70,'body']]
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   window.__gtpHost.setStep(480);selectCell(0,480,4);redraw()
  })
  await ev(()=>$('boardSlap').click())
  assert.deepEqual(await ev(()=>[rhythmEvents(current()).find(r=>r.x===480)?.secondary,beatAt(current(),0)?.len,inspectRhythm(current()).collisions]),[true,960,[]])
  // Regression M3: Clear FX cleans orphaned b.rhythm so next note takes current step (960, not stale 240).
  for(const tech of ['boardSlap','lightMute','ta']){
   await ev(()=>{
    const score=blank(),b=bar(4,4);score.bars=[b]
    syncActiveTrack(score);window.__gtpHost.openProject(score)
    window.__gtpHost.setStep(240);selectCell(0,0,4);redraw()
   })
   await action(tech)
   await action('clearFx')
   assert.deepEqual(await ev(()=>[!!current().cols[0],!!beatAt(current(),0)]),[false,false])
   await ev(()=>{window.__gtpHost.setStep(960);put(3)})
   assert.equal(await ev(()=>beatAt(current(),0)?.len),960)
  }
  // Regression M7: toggling off generated Board Slap keeps manually added, re-entered, or un-dead-noted strings.
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b]
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   window.__gtpHost.setStep(480);selectCell(0,0,0);redraw()
  })
  await action('boardSlap')
  await ev(()=>{put(3);current().cols[0].fx[0]={len:480,dead:true};syncActiveTrack(project);redraw()})
  await action('boardSlap')
  assert.deepEqual(await ev(()=>[current().cols[0]?.f,beatAt(current(),0)?.len]),[[3,null,null,null,null,null],480])
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b]
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   window.__gtpHost.setStep(480);selectCell(0,0,3);redraw()
  })
  await action('boardSlap')
  for(const s of [3,4,5]){
   await p.evaluate(s=>{selectCell(0,0,s);put(3);redraw()},s)
   await action('dead')
  }
  await action('boardSlap')
  assert.deepEqual(await ev(()=>[current().cols[0]?.f,beatAt(current(),0)?.len]),[[null,null,null,3,3,3],480])
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b]
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   window.__gtpHost.setStep(480);selectCell(0,0,3);redraw()
  })
  await action('boardSlap')
  await action('dead')
  await action('clearFx')
  assert.deepEqual(await ev(()=>[current().cols[0]?.f,!!current().cols[0]?.fx?.[3]?.dead,beatAt(current(),0)?.len]),[[null,null,null,0,null,null],false,480])
  // Light Mute parity + legacy autoDeadStroke-only fallback cleanup
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b]
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   window.__gtpHost.setStep(480);selectCell(0,0,3);redraw()
  })
  await action('lightMute')
  for(const s of [3,4,5]){
   await p.evaluate(s=>{selectCell(0,0,s);put(2);redraw()},s)
   await action('dead')
  }
  await action('lightMute')
  assert.deepEqual(await ev(()=>[current().cols[0]?.f,beatAt(current(),0)?.len]),[[null,null,null,2,2,2],480])
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b]
   b.cols[0]=column('pick',82);b.cols[0].f=[null,null,null,0,0,0];b.cols[0].slap=true;b.cols[0].boardSlap=true;b.cols[0].autoDeadStroke=true
   b.cols[0].fx={3:{len:480,dead:true},4:{len:480,dead:true},5:{len:480,dead:true}};writeBeat(b,0,480)
   syncActiveTrack(score);window.__gtpHost.openProject(score);selectCell(0,0,3);redraw()
  })
  await action('boardSlap')
  assert.deepEqual(await ev(()=>[!!current().cols[0],!!beatAt(current(),0)]),[false,false])
  // Regression M10: adding/removing PM preserves simultaneous body/slap/tap hits and keeps palette PM state accurate (including tap-only).
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b];score.pmBass=true
   b.hits=[[0,88,'tap']]
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   window.__gtpHost.setStep(480);selectCell(0,0,4);redraw()
  })
  assert.equal(await p.locator('[data-gtp-act="pm"]').getAttribute('aria-pressed'),'false')
  await action('pm')
  assert.equal(await p.locator('[data-gtp-act="pm"]').getAttribute('aria-pressed'),'true')
  await action('pm')
  assert.equal(await p.locator('[data-gtp-act="pm"]').getAttribute('aria-pressed'),'false')
  assert.deepEqual(await ev(()=>current().hits.map(h=>h[2])),['tap'])
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b];score.pmBass=false
   b.hits=[[0,70,'body'],[0,80,'slap']]
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   window.__gtpHost.setStep(480);selectCell(0,0,4);redraw()
  })
  await action('pm')
  assert.deepEqual(await ev(()=>current().hits.map(h=>h[2]).sort()),['body','pm','slap'])
  await action('pm')
  assert.deepEqual(await ev(()=>current().hits.map(h=>h[2]).sort()),['body','slap'])
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b];score.pmBass=true
   b.hits=[[0,70,'body',0,1],[0,80,'slap'],[0,88,'tap']]
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   window.__gtpHost.setStep(480);selectCell(0,0,4);redraw()
  })
  assert.equal(await p.locator('[data-gtp-act="pm"]').getAttribute('aria-pressed'),'false')
  await action('pm')
  assert.equal(await p.locator('[data-gtp-act="pm"]').getAttribute('aria-pressed'),'true')
  assert.deepEqual(await ev(()=>current().hits.map(h=>h[2]).sort()),['body','pm','slap','tap'])
  await action('pm')
  assert.equal(await p.locator('[data-gtp-act="pm"]').getAttribute('aria-pressed'),'false')
  assert.deepEqual(await ev(()=>current().hits.map(h=>h[2]).sort()),['body','slap','tap'])
  // Regression m1 & m5: legacy hit parity between palette & legacy buttons, and TA eligibility guard.
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b]
   b.hits=[[0,75,'body'],[480,75,'body']]
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   window.__gtpHost.setStep(240);selectCell(0,0,4);redraw()
  })
  await ev(()=>$('boardSlap').click())
  assert.deepEqual(await ev(()=>[current().cols[0]?.fx?.[3]?.len,!!beatAt(current(),0)]),[480,false])
  await ev(()=>$('boardSlap').click())
  assert.deepEqual(await ev(()=>[!!current().cols[0],rhythmEvents(current()).find(r=>r.x===0)?.len,!!beatAt(current(),0)]),[false,480,false])
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b]
   b.cols[0]=column('pick',76);b.cols[0].f[5]=3;b.cols[0].fx={5:{len:960}}
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   window.__gtpHost.setStep(480);selectCell(0,0,5);redraw()
  })
  const taBefore=await ev(()=>[JSON.stringify(project),undo.length])
  await action('ta')
  assert.deepEqual(await ev(()=>[JSON.stringify(project),undo.length,!!beatAt(current(),0)]),[taBefore[0],taBefore[1],false])
  // Issue #46: percussion track hit-only bars (sparse/quarter/half hits without b.rhythm) must not falsely underflow.
  assert.deepEqual(await ev(()=>{
   const duo=exampleDuo()
   const percIssues=duo.tracks[2].bars.flatMap((b,i)=>{
    const r=inspectRhythm(b)
    return r.message?[[i+1,r.message]]:[]
   })
   const b=bar(4,4)
   delete b.cols
   b.hits=[[0,80,'pm',2,0],[960,72,'slap',3,1],[1920,80,'pm',2,0],[2880,72,'slap',3,1]]
   const r=inspectRhythm(b)
   return [percIssues,r.missing,r.over,r.beats.map(bt=>bt.len)]
  }),[[],0,0,[960,960,960,960]])
  // Issue #52: Hit Setup 4 timbre sliders + Reset + Beat Inspector Auto Perc (EN/ZH, 0px overflow, undo/redo).
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b];score.withBody=true
   const c=b.cols[0]=column('down',84)
   c.f=[null,null,null,0,0,0];c.slap=true
   c.fx={3:{len:480,dead:true},4:{len:480,dead:true},5:{len:480,dead:true}}
   b.hits=[[0,82,'body',0,1]]
   writeBeat(b,0,480)
   const cPlain=b.cols[480]=column('pick',76)
   cPlain.f=[0,null,null,null,null,null];cPlain.fx={0:{len:480}}
   writeBeat(b,480,480)
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   selectCell(0,0,4);redraw()
  })
  await p.setViewportSize({width:1440,height:860})
  await click('[data-panel="gesture"]')
  // Auto Perc row visible on dead/slap+hit beat, hidden on plain pitched beat without hit
  assert.equal(await ev(()=>$('autoPercRow').hidden),false)
  await click('#autoPercToggle')
  assert.equal(await ev(()=>current().cols[0].autoPerc),0)
  assert.equal(await ev(()=>$('autoPercToggle').getAttribute('aria-pressed')),'true')
  await p.keyboard.press('Control+z')
  assert.equal(await ev(()=>current().cols[0].autoPerc),undefined)
  await p.keyboard.press('Control+y')
  assert.equal(await ev(()=>current().cols[0].autoPerc),0)
  await ev(()=>{
   const el=$('autoPerc');el.value='40'
   el.dispatchEvent(new Event('input',{bubbles:true}))
   el.dispatchEvent(new Event('change',{bubbles:true}))
  })
  assert.equal(await ev(()=>current().cols[0].autoPerc),40)
  assert.equal(await ev(()=>$('rightInspector').scrollWidth<=$('rightInspector').clientWidth+1),true)
  // Plain pitched beat hides Auto Perc row
  await ev(()=>{selectCell(0,480,0);redraw()})
  assert.equal(await ev(()=>$('autoPercRow').hidden),true)
  await ev(()=>{selectCell(0,0,4);redraw()})
  // Hit Setup dialog: 4 timbre sliders, live audition, persist h[5], undo/redo, Reset omits h[5]
  await click('#configureHit')
  assert.equal(await ev(()=>$('hitToneDetails').open),false)
  await click('#hitToneDetails summary')
  assert.equal(await ev(()=>$('hitToneDetails').open),true)
  await ev(()=>{
   for(const [id,val] of [['hitToneTransient','85'],['hitToneLow','75'],['hitToneResonance','25'],['hitToneDecay','20']]){
    const el=$(id);el.value=val
    el.dispatchEvent(new Event('input',{bubbles:true}))
    el.dispatchEvent(new Event('change',{bubbles:true}))
   }
  })
  assert.equal(await ev(()=>$('popup').scrollWidth<=$('popup').clientWidth+1),true)
  await click('#ok')
  assert.deepEqual(await ev(()=>current().hits.find(h=>h[0]===0)[5]),{transient:85,low:75,resonance:25,decay:20})
  // Re-opening Hit Setup auto-expands Timbre when customized, and Reset restores neutral (omitting h[5])
  await click('#configureHit')
  assert.equal(await ev(()=>$('hitToneDetails').open),true)
  await click('#resetHitTone')
  assert.deepEqual(await ev(()=>['hitToneTransient','hitToneLow','hitToneResonance','hitToneDecay'].map(id=>+$(id).value)),[50,50,50,50])
  await click('#ok')
  assert.equal(await ev(()=>current().hits.find(h=>h[0]===0).length),5)
  await p.keyboard.press('Control+z')
  assert.deepEqual(await ev(()=>current().hits.find(h=>h[0]===0)[5]),{transient:85,low:75,resonance:25,decay:20})
  // Bilingual EN + mobile 390px 0px overflow verification
  await ev(()=>{GenmuI18n.setLang('en');refresh()})
  assert.equal(await ev(()=>document.querySelector('label[for="autoPerc"]').textContent.trim()),'Auto Perc')
  await p.setViewportSize({width:390,height:844})
  await click('#configureHit')
  assert.equal(await ev(()=>document.querySelector('#hitToneDetails summary span').textContent.trim()),'Timbre')
  assert.equal(await ev(()=>$('popup').scrollWidth<=$('popup').clientWidth+1),true)
  await click('#cancel')
  await ev(()=>{GenmuI18n.setLang('zh');refresh()})
  // PR #57 P1-1 regression: Hit Setup must preserve 'slap' and 'pm' hit kinds (including batch apply & PM default 2/0)
  await p.setViewportSize({width:1440,height:860})
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b];score.withBody=true
   b.hits=[[0,88,'slap',0,1],[480,84,'pm'],[960,76,'slap']]
   for(const x of [0,480,960])writeBeat(b,x,480)
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   selectCell(0,0,0);redraw()
  })
  await click('#configureHit')
  await click('#hitToneDetails summary')
  await ev(()=>{
   for(const [id,val] of [['hitToneTransient','80'],['hitToneDecay','25']]){
    const el=$(id);el.value=val
    el.dispatchEvent(new Event('input',{bubbles:true}))
    el.dispatchEvent(new Event('change',{bubbles:true}))
   }
   $('applyHits').checked=true
  })
  await click('#tryHit')
  await click('#ok')
  assert.deepEqual(await ev(()=>current().hits.filter(h=>h[0]===0||h[0]===960)),[
   [0,88,'slap',0,1,{transient:80,decay:25}],
   [960,76,'slap',0,1,{transient:80,decay:25}]
  ])
  // Existing 'pm' hit initializes UI to Soundhole Rim (2) / Palm Heel (0) and preserves 'pm' kind + tone
  await ev(()=>{selectCell(0,480,0);redraw()})
  await click('#configureHit')
  assert.deepEqual(await ev(()=>[+document.querySelector('#spots .on').dataset.loc,+document.querySelector('#hands .on').dataset.hand]),[2,0])
  await click('#hitToneDetails summary')
  await ev(()=>{
   for(const [id,val] of [['hitToneLow','85'],['hitToneDecay','15']]){
    const el=$(id);el.value=val
    el.dispatchEvent(new Event('input',{bubbles:true}))
    el.dispatchEvent(new Event('change',{bubbles:true}))
   }
  })
  await click('#tryHit')
  await click('#ok')
  assert.deepEqual(await ev(()=>current().hits.find(h=>h[0]===480)),[480,84,'pm',2,0,{low:85,decay:15}])
  // PR #57 Round 2 regression: legacy implicit PM hits (pmBass=true with [x,v] or [x,v,'body']) stay PM and isolate batch apply from explicit body hits
  await ev(()=>{
   const score=blank(),b=bar(4,4);score.bars=[b];score.withBody=true;score.pmBass=true
   b.hits=[[0,88],[480,76,'body'],[960,72,'body',0,1]]
   for(const x of [0,480,960])writeBeat(b,x,480)
   syncActiveTrack(score);window.__gtpHost.openProject(score)
   selectCell(0,0,0);redraw()
  })
  await click('#configureHit')
  assert.deepEqual(await ev(()=>[+document.querySelector('#spots .on').dataset.loc,+document.querySelector('#hands .on').dataset.hand]),[2,0])
  await click('#hitToneDetails summary')
  await ev(()=>{
   const el=$('hitToneTransient');el.value='80'
   el.dispatchEvent(new Event('input',{bubbles:true}))
   el.dispatchEvent(new Event('change',{bubbles:true}))
   $('applyHits').checked=true
  })
  await click('#ok')
  assert.deepEqual(await ev(()=>current().hits),[
   [0,88,'pm',2,0,{transient:80}],
   [480,76,'pm',2,0,{transient:80}],
   [960,72,'body',0,1]
  ])
  assert.deepEqual(err,[])
  console.log('25 percussion combinations, monitor, write, cancel and mobile OK')
 }finally{await b.close()}
})().catch(e=>{console.error(e.stack.slice(0,530));process.exitCode=1})
