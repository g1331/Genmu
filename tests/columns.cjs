const assert=require('node:assert/strict'),fs=require('node:fs')
const {launchBrowser,standaloneUrl}=require('./_browser.cjs')
const SHOTS=process.argv.includes('--screenshots')
;(async()=>{
 const b=await launchBrowser()
 try{
  const p=await b.newPage({offline:true,locale:'zh-CN',viewport:{width:1440,height:900}})
  p.setDefaultTimeout(5000)
  const errors=[];p.on('pageerror',e=>errors.push(e.message))
  await p.goto(standaloneUrl())
  await p.click('#editView')
  await p.waitForSelector('#scoreViewport .scSvg')
  const ev=f=>p.evaluate(f),click=s=>p.click(s),key=s=>p.keyboard.press(s)
  const rhythm=()=>ev(()=>inspectRhythm(current()))
  // Verify built-in royalty-free demos have valid rhythm
  const report=await ev(()=>[example(),exampleDuo()].map(s=>s.bars.flatMap((b,i)=>{
   const r=inspectRhythm(b);return r.message?[[i+1,r.message]]:[]
  })))
  console.log('Royalty-free scores rhythm check',report.map(a=>a.length))
  assert.deepEqual(report,[[],[]])
  await click('#fileMenu summary');await click('#new')
  const emptyRhythm=await rhythm()
  // Completely blank bar is a valid whole-bar rest (isEmptyWholeRest: true, missing: 0);
  // keep backward tolerance while rhythm.js transitions.
  assert.ok(
   (emptyRhythm.isEmptyWholeRest&&emptyRhythm.missing===0&&emptyRhythm.message==='')||emptyRhythm.missing===3840,
   'Unexpected empty bar rhythm: '+JSON.stringify(emptyRhythm)
  )
  await ev(()=>{selectCell(0,0,0);$('scoreViewport').focus()})
  await key('3')
  assert.equal((await rhythm()).missing,3360)
  await key('ArrowDown');await key('5')
  assert.equal((await rhythm()).missing,3360)
  await key('Delete');assert.equal((await rhythm()).missing,3360)
  await key('ArrowRight');await key('r')
  assert.deepEqual(await ev(()=>current().stops),[480])
  await p.selectOption('#length','960')
  assert.equal((await rhythm()).missing,2400)
  await p.selectOption('#length','480')
  await p.locator('#length').blur()
  assert.equal((await rhythm()).missing,2880)
  await key('ArrowRight');await key('7')
  await key('ArrowRight');await key('9')
  await key('ArrowLeft');await key('Insert')
  assert.deepEqual(await ev(()=>Object.keys(current().cols)),['0','1440','1920'])
  await key('8')
  assert.equal((await rhythm()).missing,1440)
  await key('Shift+Delete')
  assert.deepEqual(await ev(()=>Object.keys(current().cols)),['0','960','1440'])
  assert.equal(await ev(()=>getCol().f[1]),7)
  await click('#editMenu summary');await click('#clear')
  assert.deepEqual(await ev(()=>Object.keys(current().cols)),['0','1440'])
  await click('#undo');await click('#undo')
  assert.equal(await ev(()=>getCol().f[1]),8)
  await click('#redo')
  assert.equal(await ev(()=>getCol().f[1]),7)
  await click('#barCheck')
  assert.equal(await ev(()=>pos.x),1920)
  await key('3')
  // With Auto shift ON, lengthening the last beat past the barline is blocked.
  await p.selectOption('#length','3840')
  assert.equal((await rhythm()).over,0)
  assert.equal(await p.inputValue('#length'),'480')
  // Turning Auto shift OFF still allows deliberately overfull beats.
  await click('[data-gtp-act="autoShift"]')
  await p.selectOption('#length','3840')
  assert.equal((await rhythm()).over,1920)
  assert((await p.innerText('#barCheck')).includes('超'))
  // Turning Auto shift back ON still permits shortening an already overfull beat.
  await click('[data-gtp-act="autoShift"]')
  await p.selectOption('#length','1920')
  assert.equal((await rhythm()).message,'')
  const original=await ev(()=>JSON.stringify(project))
  await click('#editMenu summary');await click('#insertColumn')
  await click('#cancel')
  assert.equal(await ev(()=>JSON.stringify(project)),original)
  await click('#editMenu summary');await click('#insertColumn');await click('#ok')
  assert.equal(await ev(()=>project.bars.length),2)
  assert.equal(await ev(()=>project.bars[1].cols[0].f[1]),3)
  await click('#undo')
  assert.equal(await ev(()=>JSON.stringify(project)),original)
  await click('#editMenu summary');await click('#clear')
  assert.equal((await rhythm()).missing,1920)
  await click('#reading');assert(/(缺|Miss)/i.test(await p.innerText('#scoreViewport')))
  await click('#editView')
  if(SHOTS){fs.mkdirSync('test-results',{recursive:true});await p.screenshot({path:'test-results/rhythm.png'})}
  await ev(()=>{const p=blank();p.bars=[bar(3,4),bar(6,8),bar(1,4)];replace(p)})
  for(const [i,n] of [[0,6],[1,6],[2,2]]){
   await p.evaluate(i=>selectCell(i,0,0),i)
   for(let j=0;j<n;j++){await key('r');if(j<n-1)await key('ArrowRight')}
   assert.equal((await rhythm()).message,'')
  }
  await ev(()=>{replace(blank());selectCell(0,0,0)})
  await p.selectOption('#step','320')
  await p.locator('#step').blur()
  for(let j=0;j<12;j++){await key('4');if(j<11)await key('ArrowRight')}
  assert.equal((await rhythm()).message,'')
  await ev(()=>validate(clone(project)))
  // Two sixteenths of space left. Lengthen a kick and a chord in one track.
  const act=id=>click('[data-gtp-act="'+id+'"]')
  const shift=p.locator('[data-gtp-act="autoShift"]')
  assert.equal(await shift.getAttribute('aria-pressed'),'true')
  // Only erasing the last sound closes the beat. The grid is deliberately
  // different from the written sixteenth, and the next beat is a rest.
  await ev(()=>{
   const p=exampleDuo(),b=p.bars[0]=bar()
   for(const [x,len] of [[0,480],[480,240],[720,480],[1200,2400]]){
    writeBeat(b,x,len,x===720)
    if(x===720)continue
    const c=b.cols[x]=column();c.f[0]=3
    if(x===480)c.f[1]=5
   }
   b.hits=[[480,80,'pm'],[3600,70,'tap']]
   b.annotations={480:'kick',1200:'next'};b.capoChanges=[[1200,2]]
   syncActiveTrack(p);replace(p);selectCell(0,480,0);window.__gtpHost.setStep(960);redraw()
  })
  const untouched=()=>ev(()=>JSON.stringify([project.bars.slice(1),project.tracks.slice(1)]))
  const neighbours=await untouched()
  await key('Delete')
  assert.equal(await ev(()=>current().cols[480].f[1]),5)
  await key('Delete') // empty string with another string still sounding
  assert.equal(await ev(()=>current().hits.length),2)
  await key('ArrowDown');await key('Delete')
  assert.deepEqual(await ev(()=>[current().annotations[480],current().stops,beatAt(current(),480).len]),['kick',[720],240])
  const kick=await ev(()=>JSON.stringify(project))
  await key('Delete')
  assert.deepEqual(await ev(()=>{
   const b=validate(clone(project)).bars[0]
   return [b.stops,beatAt(b,480).rest,b.annotations,b.capoChanges,b.hits[0][0],beatAt(b,3360).len]
  }),[[480],true,{960:'next'},[[960,2]],3360,240])
  assert.equal((await rhythm()).missing,240)
  assert.equal(await untouched(),neighbours)
  await click('#undo');assert.equal(await ev(()=>JSON.stringify(project)),kick)
  await click('#redo')
  await ev(()=>{selectCell(0,0,0);redraw()})
  await act('autoShift');await key('Delete')
  assert.deepEqual(await ev(()=>current().stops),[480])
  await click('#undo');await act('autoShift');await key('Backspace')
  assert.deepEqual(await ev(()=>current().stops),[0])
  assert.equal(await untouched(),neighbours)
  // Key repeat must not erase the note that just slid under the cursor.
  await ev(()=>{
   const p=blank(),b=p.bars[0]=bar()
   for(const x of [0,480,960]){const c=b.cols[x]=column();c.f[0]=x/480;writeBeat(b,x,480)}
   syncActiveTrack(p);replace(p);selectCell(0,0,0);redraw()
  })
  await p.keyboard.down('Delete');await p.keyboard.down('Delete');await p.keyboard.up('Delete')
  assert.deepEqual(await ev(()=>Object.values(current().cols).map(c=>c.f[0])),[1,2])
  // A legacy chord keeps its original span whichever string is erased first.
  for(const [s,len,expected] of [[0,240,960],[1,240,960],[0,960,480],[1,960,480]]){
   await p.evaluate(({s,len})=>{
    const p=blank(),b=p.bars[0]=bar()
    const c=b.cols[480]=column();c.f[0]=3;c.f[1]=5;c.fx={0:{len},1:{len:1920}}
    b.cols[1200]=column();b.cols[1200].f[0]=1
    syncActiveTrack(p);replace(p);selectCell(0,480,s);redraw()
   },{s,len})
   await key('Delete');await key(s?'ArrowUp':'ArrowDown');await key('Delete')
   assert.deepEqual(await ev(()=>Object.keys(current().cols)),[String(expected)])
  }
  await ev(()=>{
   const p=blank(),b=p.bars[0]=bar()
   const c=b.cols[480]=column();c.f[0]=3;c.f[1]=5;c.fx={0:{len:4320},1:{len:4800}}
   syncActiveTrack(p);replace(p);selectCell(0,480,0);redraw()
  })
  await key('Delete')
  assert.deepEqual(await ev(()=>{
   const b=validate(JSON.parse(JSON.stringify(project))).bars[0]
   return [beatAt(b,480).len,b.cols[480].fx[1].len]
  }),[3360,4800])
  await ev(()=>{
   const p=blank(),b=p.bars[0]=bar()
   b.hits=[[480,80,'body']];b.stops=[480]
   b.cols[960]=column();b.cols[960].f[0]=3;writeBeat(b,960,480)
   writeBeat(b,1440,480,false,true)
   syncActiveTrack(p);replace(p);selectCell(0,480,0);redraw()
  })
  await key('Delete')
  assert.deepEqual(await ev(()=>[current().stops,Object.keys(current().cols)]),[[480],['960']])
  await ev(()=>{selectCell(0,960,0);redraw()});await key('Delete')
  assert.equal(await ev(()=>beatAt(current(),1440)?.tie),true)
  // A chord's written value is independent of the selected string's gate.
  await ev(()=>{
   const p=blank(),b=p.bars[0]=bar()
   for(const x of [0,1440]){
    const c=b.cols[x]=column();c.f[0]=3;c.f[1]=5
    writeBeat(b,x,480)
   }
   writeBeat(b,480,480,false,true);writeBeat(b,960,480,false,true)
   b.cols[0].fx={0:{len:1440},1:{len:1440}}
   syncActiveTrack(p);replace(p);selectCell(0,0,0);redraw()
  })
  await key('-')
  assert.deepEqual(await ev(()=>{
   const b=current(),tm=timing(project),n=performanceNotes(project,tm).find(e=>e.s===0)
   return [b.rhythm.map(r=>r.x),b.cols[0].fx[1].len,n.end>tm.at(1440)]
  }),[[0,960,1440,1920],1920,true])
  await key('ArrowDown');await key('=');await key('ArrowUp');await key('=')
  assert.deepEqual(await ev(()=>current().rhythm.map(r=>r.x)),[0,240,720,1200])
  await ev(()=>{selectCell(0,240,0);redraw()})
  await act('dur:240')
  assert.equal(await ev(()=>current().cols[0].fx[0].len),960)
  // Imported secondary voices remain inside the primary beat across round trips.
  assert.deepEqual(await ev(()=>{
   const b=bar()
   for(const x of [0,480,960]){b.cols[x]=column();b.cols[x].f[0]=3}
   writeBeat(b,0,960);writeBeat(b,960,480)
   const blocked=durationShift(b,0,480).blocked
   for(const len of [1920,960]){shiftDurationTail(b,durationShift(b,0,len));writeBeat(b,0,len)}
   return [blocked,Object.keys(b.cols).map(Number),rhythmEvents(b)[1].secondary]
  }),[true,[0,480,960],true])
  // Keep integer column keys and preserve a legacy stop and implicit tail.
  assert.deepEqual(await ev(()=>{
   const b=bar();b.cols[0]=column();b.cols[0].f[0]=0
   b.hits=[[3600,75,'pm']];b.stops=[3600];writeBeat(b,0,480)
   shiftDurationTail(b,durationShift(b,0,240))
   writeBeat(b,0,480.3)
   const blocked=durationShift(b,0,3840).blocked
   return [b.stops,b.hits[0][0],beatAt(b,3360).len,blocked]
  }),[[3360],3360,240,true])
  await ev(()=>{
   const p=exampleDuo(),b=p.bars[0]=bar()
   for(const [x,len] of [[0,480],[480,240],[720,240],[960,480],[1440,1920]]){
    writeBeat(b,x,len,x===960)
    if(x===480)b.hits=[[480,75,'pm']]
    else if(x!==960){const c=b.cols[x]=column();c.f[0]=0;c.f[1]=3}
   }
   b.annotations={720:'A'};b.capoChanges=[[1440,1]];b.tempo=[[960,100]]
   syncActiveTrack(p);replace(p);selectCell(0,480,3);redraw()
  })
  const snapshot=()=>ev(()=>JSON.stringify(project))
  const initial=await snapshot()
  const positions=()=>ev(()=>{
   const b=current()
   return [Object.keys(b.cols).map(Number),b.stops,b.hits[0][0],+Object.keys(b.annotations)[0],b.capoChanges[0][0],b.tempo[0][0]]
  })
  await act('dur:480')
  assert.deepEqual(await positions(),[[0,960,1680],[1200],480,960,1680,960])
  await click('#undo');assert.equal(await snapshot(),initial)
  await click('#redo')
  await ev(()=>{selectCell(0,960,0);redraw()})
  await p.selectOption('#length','480')
  assert.deepEqual(await positions(),[[0,960,1920],[1440],480,960,1920,960])
  assert.equal((await rhythm()).message,'')
  assert.deepEqual(JSON.parse(await snapshot()).tracks[1],JSON.parse(initial).tracks[1])
  await p.locator('#length').blur()
  await key('+')
  assert.deepEqual(await positions(),[[0,960,1680],[1200],480,960,1680,960])
  await act('dot');assert.equal((await rhythm()).missing,120)
  await act('dot');await act('triplet');assert.equal((await rhythm()).missing,320)
  await act('dur:480')
  const full=await snapshot()
  await p.selectOption('#length','960')
  await click('#cancel')
  assert.equal(await snapshot(),full)
  assert.equal(await p.inputValue('#length'),'480')
  await act('dur:960');await click('#ok')
  assert.deepEqual(await ev(()=>{
   const p=validate(clone(project))
   return [p.bars[1].cols[0].f[1],p.bars[1].rhythm[0].len,Object.keys(p.tracks[1].bars[1].cols)]
  }),[3,1920,[]])
  await click('#undo');assert.equal(await snapshot(),full)
  await act('autoShift');assert.equal(await snapshot(),full)
  await act('dur:960')
  assert.deepEqual((await rhythm()).collisions,[[1440,1920]])
  // Regression: new beats & Auto-shift edits must fit remaining room before next onset / barline.
  await act('autoShift')
  await ev(()=>{
   const p=blank(),b=p.bars[0]=bar(4,4)
   for(const [x,len] of [[0,480],[480,480],[960,960],[1920,480],[2400,480]]){
    const c=b.cols[x]=column();c.f[0]=0;writeBeat(b,x,len)
   }
   syncActiveTrack(p);replace(p);selectCell(0,3360,2);window.__gtpHost.setStep(960);redraw()
  })
  await key('0')
  assert.deepEqual(await ev(()=>[beatAt(current(),3360)?.len,inspectRhythm(current()).over,inspectRhythm(current()).missing]),[480,0,480])
  await p.selectOption('#length','960')
  assert.deepEqual(await ev(()=>[beatAt(current(),3360)?.len,inspectRhythm(current()).over]),[480,0])
  await act('autoShift')
  await p.selectOption('#length','960')
  assert.equal((await rhythm()).over,480)
  await act('autoShift')
  await p.locator('#length').blur()
  await key('+')
  assert.deepEqual(await ev(()=>[beatAt(current(),3360)?.len,inspectRhythm(current()).over]),[480,0])
  // Narrow gap and tail clamping (notes, rests, and no spurious triplets in straight bars).
  await ev(()=>{
   const p=blank(),b=p.bars[0]=bar(4,4)
   for(const [x,len] of [[0,480],[720,240],[960,1680]]){
    const c=b.cols[x]=column();c.f[0]=0;writeBeat(b,x,len)
   }
   syncActiveTrack(p);replace(p);selectCell(0,480,0);window.__gtpHost.setStep(480);redraw()
  })
  await key('2')
  assert.deepEqual(await ev(()=>[beatAt(current(),480)?.len,inspectRhythm(current()).collisions]),[240,[]])
  await act('autoShift')
  await key('Delete');await key('r')
  assert.deepEqual(await ev(()=>[beatAt(current(),480)?.len,beatAt(current(),480)?.rest,inspectRhythm(current()).collisions]),[240,true,[]])
  await ev(()=>{selectCell(0,2640,0);window.__gtpHost.setStep(1920);redraw()})
  await key('5')
  assert.deepEqual(await ev(()=>[beatAt(current(),2640)?.len,inspectRhythm(current()).over]),[960,0])
  assert.deepEqual(await ev(()=>{
   const b=bar(4,4)
   writeBeat(b,0,320,true);writeBeat(b,320,320,true);writeBeat(b,960,480,true)
   const exactTriplet=fitNewBeatLen(b,640,480)
   const b2=bar(4,4)
   writeBeat(b2,0,280,true);writeBeat(b2,960,480,true)
   const noSpuriousTriplet=fitNewBeatLen(b2,280,960)
   return [exactTriplet,noSpuriousTriplet]
  }),[320,480])
  // Regression M4: shortening an overlapping overfull beat must not trigger Shift+Add Bar
  // when the shortened beat still protrudes past the barline with a positive tail shift.
  await act('autoShift')
  assert.equal(await shift.getAttribute('aria-pressed'),'true')
  await ev(()=>{
   const p=blank(),b=p.bars[0]=bar(4,4)
   b.cols[2880]=column();b.cols[2880].f[0]=0;writeBeat(b,2880,3840)
   b.cols[3360]=column();b.cols[3360].f[0]=2;writeBeat(b,3360,480)
   syncActiveTrack(p);replace(p);selectCell(0,2880,0);redraw()
  })
  const m4Before=await snapshot(),m4Undo=await ev(()=>undo.length)
  await p.selectOption('#length','1920')
  assert.equal(await snapshot(),m4Before)
  assert.deepEqual(await ev(()=>[undo.length,project.bars.length,$('popup').open]),[m4Undo,1,false])
  // Regression m2 & m3: empty-bar tie fits remaining ticks (<120) and legacy source pins before extending.
  await ev(()=>{
   const p=blank(),b0=bar(4,4),b1=bar(3,4)
   b0.cols[0]=column();b0.cols[0].f[0]=3;b0.cols[0].fx={0:{len:480}}
   p.bars=[b0,b1];syncActiveTrack(p);replace(p);selectCell(0,480,0);window.__gtpHost.setStep(480);redraw()
  })
  await act('letRing')
  assert.deepEqual(await ev(()=>[beatAt(project.bars[0],0)?.len,beatAt(project.bars[0],480)?.tie,project.bars[0].cols[0].fx[0].len,inspectRhythm(project.bars[0]).collisions]),[480,true,960,[]])
  await ev(()=>{selectCell(1,2800,0);window.__gtpHost.setStep(80);redraw()})
  await act('letRing')
  assert.deepEqual(await ev(()=>[beatAt(project.bars[1],2800)?.len,beatAt(project.bars[1],2800)?.tie,inspectRhythm(project.bars[1]).over]),[80,true,0])
  // Regression M5: replacing a tie reconciles tied strings, preserves independent longer strings,
  // and skips intermediate secondary voices when resolving the tie source.
  await ev(()=>{
   const p=blank(),b=p.bars[0]=bar(4,4)
   b.cols[0]=column();b.cols[0].f[0]=5;b.cols[0].f[1]=3
   b.cols[0].fx={0:{len:480},1:{len:1920}};writeBeat(b,0,480)
   syncActiveTrack(p);replace(p);selectCell(0,480,0);window.__gtpHost.setStep(480);redraw()
  })
  await act('letRing')
  assert.deepEqual(await ev(()=>[current().cols[0].fx[0].len,current().cols[0].fx[1].len]),[960,1920])
  await act('ta')
  assert.deepEqual(await ev(()=>[current().cols[0].fx[0].len,current().cols[0].fx[1].len]),[480,1920])
  await act('ta')
  assert.deepEqual(await ev(()=>[current().cols[0].fx[0].len,current().cols[0].fx[1].len,!!current().cols[480],!!beatAt(current(),480)]),[480,1920,false,false])
  await act('letRing')
  assert.deepEqual(await ev(()=>[current().cols[0].fx[0].len,current().cols[0].fx[1].len]),[960,1920])
  await key('2')
  assert.deepEqual(await ev(()=>[current().cols[0].fx[0].len,current().cols[0].fx[1].len]),[480,1920])
  await ev(()=>{
   const p=blank(),b=p.bars[0]=bar(4,4)
   b.cols[0]=column();b.cols[0].f[0]=3;b.cols[0].fx={0:{len:1440}};writeBeat(b,0,960)
   b.cols[480]=column();b.cols[480].f[1]=5;b.cols[480].fx={1:{len:480}}
   writeBeat(b,960,480,false,true)
   syncActiveTrack(p);replace(p);selectCell(0,960,0);window.__gtpHost.setStep(480);redraw()
  })
  await act('ta')
  assert.deepEqual(await ev(()=>[current().cols[0].fx[0].len,current().cols[480].fx[1].len]),[960,480])
  // Regression M5a: independent sustain ending right at tie chain end (960+960=1920) and short original sustain (240<480).
  for(const repl of ['ta','boardSlap','lightMute','rest','clearFx','letRing']){
   await ev(()=>{
    const p=blank(),b=p.bars[0]=bar(4,4)
    b.cols[0]=column();b.cols[0].f[0]=5;b.cols[0].f[1]=3;b.cols[0].f[2]=1
    b.cols[0].fx={0:{len:960},1:{len:1920},2:{len:240}};writeBeat(b,0,960)
    syncActiveTrack(p);replace(p);selectCell(0,960,0);window.__gtpHost.setStep(960);redraw()
   })
   await act('letRing')
   assert.deepEqual(await ev(()=>[current().cols[0].fx[0].len,current().cols[0].fx[1].len,current().cols[0].fx[2].len]),[1920,1920,1920])
   await act(repl)
   assert.deepEqual(await ev(()=>[current().cols[0].fx[0].len,current().cols[0].fx[1].len,current().cols[0].fx[2].len]),[960,1920,240])
  }
  // Regression: replacing a 1-tick tie must terminate immediately (no tieChainEndAbs infinite loop).
  for(const repl of ['ta','boardSlap','lightMute','rest']){
   await ev(()=>{
    const p=blank(),b=p.bars[0]=bar(4,4)
    b.cols[0]=column();b.cols[0].f[0]=3;b.cols[0].fx={0:{len:480}};writeBeat(b,0,480)
    writeBeat(b,481,480,true)
    syncActiveTrack(p);replace(p);selectCell(0,480,0);window.__gtpHost.setStep(480);redraw()
   })
   await act('letRing')
   assert.equal(await ev(()=>beatAt(current(),480)?.len),1)
   await act(repl)
   assert.equal(await ev(()=>current().cols[0].fx[0].len),480)
  }
  // Regression: extending an imported/untracked tie chain with a new tie must still trim back to 480 when both ties are removed.
  for(const repl of ['ta','rest','letRing']){
   await ev(()=>{
    const p=blank(),b=p.bars[0]=bar(4,4)
    b.cols[0]=column();b.cols[0].f[0]=3;b.cols[0].fx={0:{len:960}};writeBeat(b,0,480)
    writeBeat(b,480,480,false,true)
    syncActiveTrack(p);replace(p);selectCell(0,960,0);window.__gtpHost.setStep(480);redraw()
   })
   await act('letRing')
   assert.equal(await ev(()=>current().cols[0].fx[0].len),1440)
   await act(repl)
   assert.equal(await ev(()=>current().cols[0].fx[0].len),960)
   await ev(()=>{selectCell(0,480,0);redraw()})
   await act(repl)
   assert.equal(await ev(()=>current().cols[0].fx[0].len),480)
  }
  // Regression m4: '+' shortening shortcut must never lengthen 60/80/90-tick beats (including tied beat with Auto shift OFF)
  // and must not desync step on an empty slot at 120.
  for(const [startLen,expectedLen] of [[60,60],[80,80],[90,90]]){
   await p.evaluate(len=>{
    const p=blank(),b=p.bars[0]=bar(4,4)
    b.cols[0]=column();b.cols[0].f[0]=0;writeBeat(b,0,len);writeBeat(b,len,480,true)
    syncActiveTrack(p);replace(p);selectCell(0,0,0);redraw()
   },startLen)
   await key('+')
   assert.equal(await ev(()=>beatAt(current(),0)?.len),expectedLen)
  }
  await act('autoShift')
  await ev(()=>{
   const p=blank(),b=p.bars[0]=bar(4,4)
   b.cols[0]=column();b.cols[0].f[0]=0;b.cols[0].fx={0:{len:300}};writeBeat(b,0,60)
   writeBeat(b,60,240,false,true)
   syncActiveTrack(p);replace(p);selectCell(0,0,0);redraw()
  })
  await key('+')
  assert.deepEqual(await ev(()=>[beatAt(current(),0)?.len,inspectRhythm(current()).collisions]),[60,[]])
  await ev(()=>{
   const p=blank();replace(p);selectCell(0,0,0);window.__gtpHost.setStep(120);redraw()
  })
  await key('+')
  assert.equal(await ev(()=>step),120)
  await p.reload();await click('#editView')
  assert.equal(await shift.getAttribute('aria-pressed'),'false')
  assert.deepEqual(errors,[])
  console.log('Missing / overfull bars, rests, chord, insert, delete, undo, 3/4, 6/8, pickup and tuplets OK')
 }finally{await b.close()}
})().catch(e=>{console.error(e.stack.slice(0,520));process.exitCode=1})
