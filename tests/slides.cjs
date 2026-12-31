const assert=require('node:assert/strict'),fs=require('node:fs')
const {launchBrowser,standaloneUrl}=require('./_browser.cjs')
const SHOTS=process.argv.includes('--screenshots')
;(async()=>{
 const browser=await launchBrowser()
 const err=[]
 try{
  const page=await browser.newPage({offline:true,locale:'zh-CN',viewport:{width:1450,height:960}})
  page.on('pageerror',e=>err.push(e.message))
  page.setDefaultTimeout(4600)
  await page.goto(standaloneUrl())
  await page.click('#editView')
  await page.waitForSelector('#scoreViewport .scSvg')
  const ev=fn=>page.evaluate(fn), pair=async(side,kind)=>page.click('#slide-'+side+' [data-slide="'+kind+'"]')
  // Build clean royalty-free slide test fixture (string 0: fret 8 -> 8 -> 7 across bar 0..1)
  await ev(()=>{
   const p=blank();p.bpm=126;p.base=126;p.bars=[bar(),bar()]
   const c0=p.bars[0].cols[1440]=column('pick',82);c0.f[0]=8;c0.fx={0:{len:960}}
   const c1=p.bars[0].cols[2400]=column('pick',82);c1.f[0]=8;c1.f[3]=5;c1.fx={0:{len:480},3:{len:480}}
   const c2=p.bars[0].cols[2880]=column('pick',80);c2.f[0]=7;c2.fx={0:{len:480}}
   replace(p);selectCell(0,2880,0)
  })
  console.log(await page.locator('#slideEditor').innerText())
  const snap=async()=>await ev(()=>[project.bars[0].cols[2400].fx[0],project.bars[0].cols[2880].fx[0],project.bars[0].cols[2400].fx[3]])
  const old=await snap()
  const perf=async()=>ev(()=>performanceNotes(project,timing(project)).filter(e=>e.s===0).slice(0,3).map(e=>[e.f,e.path?.length||0,e.fx.glideIn||false]))
  const before=await perf();assert.deepEqual(before,[[8,0,false],[8,0,false],[7,0,false]])
  await pair('prev','slide')
  const after=await perf();console.log(before,after)
  assert.deepEqual(after[1],[8,1,false]);assert.deepEqual((await snap())[1].glideIn,true)
  if(SHOTS){fs.mkdirSync('test-results',{recursive:true});await page.locator('aside.panel').screenshot({path:'test-results/slides.png'})}
  await pair('prev','shift');assert.equal((await snap())[0].slideLegato,false)
  assert.deepEqual((await perf())[2],[7,0,false])
  await pair('prev','clear');assert.deepEqual(await snap(),old)
  await page.click('#undo');assert.equal((await snap())[0].slide,-1)
  await page.click('#redo');assert.deepEqual(await snap(),old)
  await ev(()=>selectCell(0,2400,0))
  await pair('next','slide')
  assert.deepEqual(await perf(),after)
  await ev(()=>selectCell(0,2880,0));await pair('prev','clear')
  assert.deepEqual(await snap(),old)
  await ev(()=>selectCell(0,2880,0))
  await page.selectOption('#entry','-1')
  assert.equal((await snap())[1].entry,-1);await page.selectOption('#entry','0');assert.deepEqual(await snap(),old)
  await ev(()=>selectCell(0,2400,0));await page.selectOption('#touch','outDown')
  await pair('next','clear');assert.deepEqual(await snap(),old)
  await page.setViewportSize({width:390,height:844});await ev(()=>selectCell(0,2880,0))
  await pair('prev','slide');assert.deepEqual(await perf(),after)
  await pair('prev','clear');assert.deepEqual(await snap(),old)
  assert.equal(await ev(()=>document.documentElement.scrollWidth),390)
  await ev(()=>{const p=blank();p.bars=[bar(),bar()];for(let i=0;i<2;i++){let c=p.bars[i].cols[i?0:3360]=column('pick',80);c.f[0]=i?5:3;c.fx={0:{len:480}}}replace(p);selectCell(1,0,0)})
  await pair('prev','slide')
  assert.deepEqual(await ev(()=>performanceNotes(project,tm).filter(e=>e.s===0).map(e=>[e.f,e.lastFret])),[[3,5]])
  await pair('prev','clear')
  assert.deepEqual(await ev(()=>performanceNotes(project,tm).filter(e=>e.s===0).map(e=>e.f)),[3,5])

  // Regression: collectSlides() must preserve destination fx.bend on merged legato slides
  // with single attack, starting at landing time over destination note's original duration.
  const slideBendCheck = await ev(async () => {
   const makeProj = (bendPoints) => {
    const p = blank()
    p.bpm = 120; p.base = 120; p.resonate = false; p.room = 0; p.withBody = false
    p.bars = [bar()]
    // Beat 0 (0.00s..0.50s): string 0 fret 5 (A4 = 440 Hz) legato slide +2 -> fret 7
    const c0 = p.bars[0].cols[0] = column('pick', 88)
    c0.f[0] = 5
    c0.fx = { 0: { len: 960, slide: 2, slideLegato: true } }
    // Beat 1 (0.50s..1.50s, dur=1.00s): string 0 fret 7 (B4 = 493.88 Hz) with destination bend
    const c1 = p.bars[0].cols[960] = column('pick', 88)
    c1.f[0] = 7
    c1.fx = { 0: { len: 1920, glideIn: true, ...(bendPoints ? { bend: bendPoints } : {}) } }
    // Tick 2880 (1.50s): rest stop
    p.bars[0].stops = [2880]
    return p
   }

   const bendCurve = [[0, 0], [0.25, 0], [0.55, 200], [1, 200]]
   const pBend = makeProj(bendCurve)
   const pPlain = makeProj(null)

   const notesBend = performanceNotes(pBend, timing(pBend)).filter(e => e.s === 0 && !e.fx.body && !e.fx.wire && !e.fx.hand)
   const notesPlain = performanceNotes(pPlain, timing(pPlain)).filter(e => e.s === 0 && !e.fx.body && !e.fx.wire && !e.fx.hand)

   // Also verify 3-note legato chain: 5 -> 7(bend +200 hold) -> 9(no bend) resets cleanly at 9
   const pChain = blank()
   pChain.bpm = 120; pChain.base = 120; pChain.resonate = false; pChain.room = 0; pChain.withBody = false
   pChain.bars = [bar()]
   pChain.bars[0].cols[0] = { ...column('pick', 84), f: [5,null,null,null,null,null], fx: { 0: { len: 960, slide: 2, slideLegato: true } } }
   pChain.bars[0].cols[960] = { ...column('pick', 84), f: [7,null,null,null,null,null], fx: { 0: { len: 960, glideIn: true, slide: 2, slideLegato: true, bend: [[0,0],[0.5,200],[1,200]] } } }
   pChain.bars[0].cols[1920] = { ...column('pick', 84), f: [9,null,null,null,null,null], fx: { 0: { len: 960, glideIn: true } } }
   pChain.bars[0].stops = [2880]
   const notesChain = performanceNotes(pChain, timing(pChain)).filter(e => e.s === 0 && !e.fx.body && !e.fx.wire && !e.fx.hand)

   // Render real 48 kHz audio for both pBend and pPlain and measure pitch trajectory (Hz)
   async function renderMono(proj) {
    const clock = timing(proj)
    const evs = performanceNotes(proj, clock)
    const sr = 48000
    const ctx = new OfflineAudioContext(2, Math.ceil((clock.time + 0.5) * sr), sr)
    const b = bus(ctx, proj)
    const bufs = await Promise.all(evs.map(eventAudio))
    evs.forEach((e, i) => voice(ctx, b, e, bufs[i], 0.02))
    const rendered = await ctx.startRendering()
    const L = rendered.getChannelData(0), R = rendered.getChannelData(1)
    const mono = new Float32Array(L.length)
    for (let i = 0; i < L.length; i++) mono[i] = 0.5 * (L[i] + R[i])
    return { mono, sr }
   }

   function estimateHz(mono, sr, t0, t1, minHz = 360, maxHz = 660) {
    const i0 = Math.floor((t0 + 0.02) * sr), i1 = Math.min(mono.length, Math.floor((t1 + 0.02) * sr))
    const n = i1 - i0
    const minLag = Math.floor(sr / maxHz), maxLag = Math.ceil(sr / minHz)
    let bestLag = minLag, bestCorr = -Infinity
    for (let lag = minLag; lag <= maxLag; lag++) {
     let num = 0, denA = 0, denB = 0
     for (let i = 0; i < n - lag; i += 2) {
      const a = mono[i0 + i], b = mono[i0 + i + lag]
      num += a * b; denA += a * a; denB += b * b
     }
     const corr = num / Math.sqrt(denA * denB + 1e-16)
     if (corr > bestCorr) { bestCorr = corr; bestLag = lag }
    }
    return sr / bestLag
   }

   const rBend = await renderMono(pBend)
   const rPlain = await renderMono(pPlain)

   return {
    bendEventCount: notesBend.length,
    plainEventCount: notesPlain.length,
    chainEventCount: notesChain.length,
    chainTailBends: notesChain[0]?.tailBends || null,
    originFret: notesBend[0]?.f,
    lastFret: notesBend[0]?.lastFret,
    pathLen: notesBend[0]?.path?.length || 0,
    tailBends: notesBend[0]?.tailBends || null,
    // Pitch trajectory (Hz):
    // Window 1 (0.08..0.24s): pre-slide A4 (~440 Hz)
    // Window 2 (0.56..0.72s): landed B4 (~494 Hz) before bend ramp begins at 0.75s
    // Window 3 (1.12..1.38s): bent C#5 (~554 Hz) on pBend vs steady B4 (~494 Hz) on pPlain
    bendHzPre: estimateHz(rBend.mono, rBend.sr, 0.08, 0.24),
    bendHzLand: estimateHz(rBend.mono, rBend.sr, 0.56, 0.72),
    bendHzPeak: estimateHz(rBend.mono, rBend.sr, 1.12, 1.38),
    plainHzLand: estimateHz(rPlain.mono, rPlain.sr, 0.56, 0.72),
    plainHzTail: estimateHz(rPlain.mono, rPlain.sr, 1.12, 1.38),
   }
  })

  console.log('SLIDE+BEND CHECK:', JSON.stringify(slideBendCheck))
  assert.equal(slideBendCheck.bendEventCount, 1, 'Legato slide into destination bend must remain a single voice event (single attack)')
  assert.equal(slideBendCheck.plainEventCount, 1)
  assert.equal(slideBendCheck.originFret, 5)
  assert.equal(slideBendCheck.lastFret, 7)
  assert.equal(slideBendCheck.pathLen, 1)
  assert.equal(slideBendCheck.tailBends?.length, 1, 'collectSlides must retain destination fx.bend in tailBends')
  assert.ok(Math.abs(slideBendCheck.tailBends[0].start - 0.5) < 0.02, 'tailBend must start at landing time (~0.50s)')
  assert.ok(Math.abs(slideBendCheck.tailBends[0].dur - 1.0) < 0.02, 'tailBend must use destination original duration (~1.00s)')
  // 3-note chain: single event with bend on beat 1 + reset back to 0 cents at beat 2
  assert.equal(slideBendCheck.chainEventCount, 1)
  assert.equal(slideBendCheck.chainTailBends?.length, 2)
  assert.deepEqual(slideBendCheck.chainTailBends[1].points, [[0, 0]])
  // Pitch trajectory assertions (A4=440 Hz -> B4=493.88 Hz -> C#5=554.37 Hz)
  assert.ok(Math.abs(slideBendCheck.bendHzPre - 440) < 18, `Pre-slide pitch should stay ~440 Hz (got ${slideBendCheck.bendHzPre.toFixed(1)})`)
  assert.ok(Math.abs(slideBendCheck.bendHzLand - 493.9) < 18, `Landing pitch before bend ramp should be ~494 Hz (got ${slideBendCheck.bendHzLand.toFixed(1)})`)
  assert.ok(Math.abs(slideBendCheck.bendHzPeak - 554.4) < 22, `Bent plateau should reach ~554 Hz (+200 cents) (got ${slideBendCheck.bendHzPeak.toFixed(1)})`)
  assert.ok(Math.abs(slideBendCheck.plainHzTail - 493.9) < 18, `Plain slide without bend should stay ~494 Hz (got ${slideBendCheck.plainHzTail.toFixed(1)})`)
  const centsRise = 1200 * Math.log2(slideBendCheck.bendHzPeak / slideBendCheck.bendHzLand)
  assert.ok(centsRise > 165 && centsRise < 235, `Expected ~+200 cent rise from landing to bend peak (got ${centsRise.toFixed(1)} cents)`)

  assert.deepEqual(err,[])
  console.log('slide test OK')
 } finally{await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,670));process.exitCode=1})
