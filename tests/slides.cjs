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

  // Regression (PR #24 review blocker): in multi-hop legato slide chains (5->7->9),
  // a plain middle note must reset root bend back to 0 cents EVEN when a later note
  // in the chain also bends (Group B: bent->plain->bent vs Group A: bent->plain->plain),
  // plus multi-hop bent->bent, duration clamping, non-continuation slide-out, and vibrato coexistence.
  const multiHopCheck = await ev(async () => {
   const bend200 = [[0, 0], [0.5, 200], [1, 200]]
   const make3Hop = (b1, b2, b3, extra3 = {}) => {
    const p = blank()
    p.firstString = 'wood228'
    if (p.tracks?.[0]) { p.tracks[0].firstString = 'wood228'; p.tracks[0].withBody = false }
    p.bpm = 120; p.base = 120; p.human = 0; p.room = 0; p.resonate = false; p.buzz = 0; p.withBody = false
    p.bars = [bar()]
    p.bars[0].cols[0] = { ...column('pick', 88), f: [5,null,null,null,null,null], fx: { 0: { len: 960, slide: 2, slideLegato: true, ...(b1 ? { bend: b1 } : {}) } } }
    p.bars[0].cols[960] = { ...column('pick', 88), f: [7,null,null,null,null,null], fx: { 0: { len: 960, glideIn: true, slide: 2, slideLegato: true, ...(b2 ? { bend: b2 } : {}) } } }
    p.bars[0].cols[1920] = { ...column('pick', 88), f: [9,null,null,null,null,null], fx: { 0: { len: 960, glideIn: true, ...(b3 ? { bend: b3 } : {}), ...extra3 } } }
    p.bars[0].stops = [2880]
    return p
   }

   async function renderMono(proj) {
    const clock = timing(proj)
    const evs = arrangeAll(proj, clock, 0)
    const sr = 48000
    const ctx = new OfflineAudioContext(2, Math.ceil((clock.time + 0.35) * sr), sr)
    const b = bus(ctx, proj)
    if (typeof phraseGain === 'function') phraseGain(proj, clock, b, 0.02, 0)
    const bufs = await Promise.all(evs.map(eventAudio))
    evs.forEach((e, i) => voice(ctx, b, e, bufs[i], 0.02))
    const rendered = await ctx.startRendering()
    const L = rendered.getChannelData(0), R = rendered.getChannelData(1)
    const mono = new Float32Array(L.length)
    for (let i = 0; i < L.length; i++) mono[i] = 0.5 * (L[i] + R[i])
    const stringEvs = evs.filter(e => e.s === 0 && !e.fx.body && !e.fx.wire && !e.fx.hand && !e.fx.model)
    return { mono, sr, stringEvs }
   }

   function estimateHz(mono, sr, t0, t1, minHz = 360, maxHz = 820) {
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

   function win75(mono, sr, center) {
    return estimateHz(mono, sr, center - 0.0375, center + 0.0375)
   }

   // Group A: bent -> plain -> plain
   const rA = await renderMono(make3Hop(bend200, null, null))
   // Group B: bent -> plain -> bent
   const rB = await renderMono(make3Hop(bend200, null, bend200))
   // Group C: bent -> bent -> plain (verify beat 2 resets before bending, beat 3 resets to C#5)
   const rC = await renderMono(make3Hop(bend200, bend200, null))
   // Group C2: ramp-to-end [[0,0],[1,200]] on root -> plain middle -> bent final (same-timestamp linearRamp + setValueAtTime boundary)
   const rRampBoundary = await renderMono(make3Hop([[0, 0], [1, 200]], null, bend200))
   // Group D: bent -> plain -> bent + wideVib (verify bend reset + vibrato coexistence)
   const pD = make3Hop(bend200, null, [[0, 0], [0.25, 200], [1, 200]], { len: 1920, vib: true, wideVib: true })
   pD.bars[0].stops = [3840]
   const rD = await renderMono(pD)
   const vibTrace = []
   for (let t = 1.30; t <= 1.88; t += 0.025) vibTrace.push(estimateHz(rD.mono, rD.sr, t, t + 0.055, 520, 720))

   // Group E: non-continuation slide-out with bend (must NOT snap back to 0 at notatedEnd)
   const pExit = blank()
   pExit.firstString = 'wood228'
   if (pExit.tracks?.[0]) { pExit.tracks[0].firstString = 'wood228'; pExit.tracks[0].withBody = false }
   pExit.bpm = 120; pExit.base = 120; pExit.human = 0; pExit.room = 0; pExit.resonate = false; pExit.buzz = 0; pExit.withBody = false
   pExit.bars = [bar()]
   pExit.bars[0].cols[0] = { ...column('pick', 88), f: [5,null,null,null,null,null], fx: { 0: { len: 960, slide: -3, exit: true, hold: 'lift', bend: bend200 } } }
   const exitEvs = performanceNotes(pExit, timing(pExit)).filter(e => e.s === 0 && !e.fx.body && !e.fx.wire && !e.fx.hand)

   // Direct collectSlides clamp test: verify preceding bendDur and prior tailBend.dur clamp to next onset
   const dummyMotion = { endAt: 0.5, length: 0.08, steps: [], style: 'auto', pitch: () => 0 }
   const clamped = collectSlides([
    { s: 0, f: 5, at: 0, end: 0.52, notatedEnd: 0.55, damp: 'link', fx: { slide: 2, slideLegato: true, bend: bend200 }, motion: dummyMotion },
    { s: 0, f: 7, at: 0.5, end: 1.03, notatedEnd: 1.08, damp: 'link', continuation: true, fx: { glideIn: true, slide: 2, slideLegato: true, bend: bend200 }, motion: { ...dummyMotion, endAt: 1.0 } },
    { s: 0, f: 9, at: 1.0, end: 1.5, notatedEnd: 1.5, damp: null, continuation: true, fx: { glideIn: true } },
   ])

   return {
    groupA: {
     count: rA.stringEvs.length,
     tailBends: rA.stringEvs[0]?.tailBends || null,
     hz059: win75(rA.mono, rA.sr, 0.59),
     hz072: win75(rA.mono, rA.sr, 0.72),
     hz130: win75(rA.mono, rA.sr, 1.30),
    },
    groupB: {
     count: rB.stringEvs.length,
     tailBends: rB.stringEvs[0]?.tailBends || null,
     hz059: win75(rB.mono, rB.sr, 0.59),
     hz072: win75(rB.mono, rB.sr, 0.72),
     hz106: win75(rB.mono, rB.sr, 1.06),
     hz134: win75(rB.mono, rB.sr, 1.34),
    },
    groupC: {
     count: rC.stringEvs.length,
     tailBends: rC.stringEvs[0]?.tailBends || null,
     hz054: win75(rC.mono, rC.sr, 0.54),
     hz080: win75(rC.mono, rC.sr, 0.80),
     hz125: win75(rC.mono, rC.sr, 1.25),
    },
    rampBoundary: {
     count: rRampBoundary.stringEvs.length,
     hz059: win75(rRampBoundary.mono, rRampBoundary.sr, 0.59),
     hz072: win75(rRampBoundary.mono, rRampBoundary.sr, 0.72),
     hz134: win75(rRampBoundary.mono, rRampBoundary.sr, 1.34),
    },
    groupD: {
     count: rD.stringEvs.length,
     hz059: win75(rD.mono, rD.sr, 0.59),
     vibP2pCents: 1200 * Math.log2(Math.max(...vibTrace) / Math.max(1, Math.min(...vibTrace))),
     vibMeanHz: vibTrace.reduce((a, b) => a + b, 0) / vibTrace.length,
    },
    exitVoice: {
     count: exitEvs.length,
     tailBends: exitEvs[0]?.tailBends || null,
     bendDur: exitEvs[0]?.bendDur ?? null,
    },
    clamped: {
     count: clamped.length,
     bendDur: clamped[0]?.bendDur,
     tailBends: clamped[0]?.tailBends,
    },
   }
  })

  console.log('MULTI-HOP SLIDE+BEND CHECK:', JSON.stringify(multiHopCheck))
  // Group A: bent(5) -> plain(7) -> plain(9)
  assert.equal(multiHopCheck.groupA.count, 1, 'Group A must remain a single attack')
  assert.equal(multiHopCheck.groupA.tailBends?.length, 1, 'Group A should insert exactly one reset at beat 2')
  assert.deepEqual(multiHopCheck.groupA.tailBends[0].points, [[0, 0]])
  assert.ok(Math.abs(multiHopCheck.groupA.hz059 - 493.88) < 12, `Group A beat 2 (0.59s) must be ~493.9 Hz (got ${multiHopCheck.groupA.hz059.toFixed(1)})`)
  assert.ok(Math.abs(multiHopCheck.groupA.hz072 - 493.88) < 12, `Group A beat 2 (0.72s) must be ~493.9 Hz (got ${multiHopCheck.groupA.hz072.toFixed(1)})`)
  assert.ok(Math.abs(multiHopCheck.groupA.hz130 - 554.37) < 15, `Group A beat 3 (1.30s) must be ~554.4 Hz C#5 (got ${multiHopCheck.groupA.hz130.toFixed(1)})`)

  // Group B: bent(5) -> plain(7) -> bent(9) — exact reviewer regression!
  assert.equal(multiHopCheck.groupB.count, 1, 'Group B must remain a single attack')
  assert.equal(multiHopCheck.groupB.tailBends?.length, 2, 'Group B must have beat-2 reset + beat-3 bend')
  assert.deepEqual(multiHopCheck.groupB.tailBends[0].points, [[0, 0]])
  assert.ok(Math.abs(multiHopCheck.groupB.hz059 - 493.88) < 12, `Group B beat 2 (0.59s) must be ~493.9 Hz B4, not +200c sharp (got ${multiHopCheck.groupB.hz059.toFixed(1)})`)
  assert.ok(Math.abs(multiHopCheck.groupB.hz072 - 493.88) < 12, `Group B beat 2 (0.72s) must be ~493.9 Hz B4, not +200c sharp (got ${multiHopCheck.groupB.hz072.toFixed(1)})`)
  assert.ok(Math.abs(multiHopCheck.groupB.hz134 - 622.25) < 18, `Group B beat 3 bent plateau must reach ~622.3 Hz D#5 (+200c over fret 9 C#5) (got ${multiHopCheck.groupB.hz134.toFixed(1)})`)
  const groupBFinalRise = 1200 * Math.log2(multiHopCheck.groupB.hz134 / 554.37)
  assert.ok(groupBFinalRise > 170 && groupBFinalRise < 230, `Group B beat 3 bend must reach ~+200c over fret 9 (got ${groupBFinalRise.toFixed(1)}c)`)

  // Group C: bent(5) -> bent(7) -> plain(9)
  assert.equal(multiHopCheck.groupC.count, 1, 'Group C must remain a single attack')
  assert.ok(multiHopCheck.groupC.hz054 < 525, `Group C beat 2 early ramp (0.54s) must start from reset B4, not stuck at 554 Hz (got ${multiHopCheck.groupC.hz054.toFixed(1)})`)
  assert.ok(Math.abs(multiHopCheck.groupC.hz080 - 554.37) < 18, `Group C beat 2 bent plateau must hit ~554.4 Hz C#5 (got ${multiHopCheck.groupC.hz080.toFixed(1)})`)
  assert.ok(Math.abs(multiHopCheck.groupC.hz125 - 554.37) < 15, `Group C beat 3 plain fret 9 must reset cleanly to ~554.4 Hz C#5 (got ${multiHopCheck.groupC.hz125.toFixed(1)})`)

  // Ramp-to-end boundary [[0,0],[1,200]] -> plain -> bent
  assert.equal(multiHopCheck.rampBoundary.count, 1)
  assert.ok(Math.abs(multiHopCheck.rampBoundary.hz059 - 493.88) < 12, `Ramp-to-end boundary beat 2 (0.59s) must reset to ~493.9 Hz (got ${multiHopCheck.rampBoundary.hz059.toFixed(1)})`)
  assert.ok(Math.abs(multiHopCheck.rampBoundary.hz072 - 493.88) < 12, `Ramp-to-end boundary beat 2 (0.72s) must stay ~493.9 Hz (got ${multiHopCheck.rampBoundary.hz072.toFixed(1)})`)
  assert.ok(Math.abs(multiHopCheck.rampBoundary.hz134 - 622.25) < 18, `Ramp-to-end boundary beat 3 bent plateau must hit ~622.3 Hz (got ${multiHopCheck.rampBoundary.hz134.toFixed(1)})`)

  // Group D: bent(5) -> plain(7) -> bent(9)+wideVib
  assert.equal(multiHopCheck.groupD.count, 1, 'Group D must remain a single attack')
  assert.ok(Math.abs(multiHopCheck.groupD.hz059 - 493.88) < 12, `Group D middle plain note must stay ~493.9 Hz (got ${multiHopCheck.groupD.hz059.toFixed(1)})`)
  assert.ok(Math.abs(multiHopCheck.groupD.vibMeanHz - 622.25) < 18, `Group D final bent+vib mean must stay ~622.3 Hz (got ${multiHopCheck.groupD.vibMeanHz.toFixed(1)})`)
  assert.ok(multiHopCheck.groupD.vibP2pCents >= 14, `Group D final bent+vib must preserve vibrato modulation (got ${multiHopCheck.groupD.vibP2pCents.toFixed(1)}c)`)

  // Group E: non-continuation slide-out with bend keeps bend without spurious tailBends reset
  assert.equal(multiHopCheck.exitVoice.count, 1)
  assert.equal(multiHopCheck.exitVoice.tailBends, null, 'Non-continuation slide-out must not synthesize tailBends reset')
  assert.ok(multiHopCheck.exitVoice.bendDur > 0.45, 'Non-continuation slide-out keeps root bendDur')

  // Clamping invariants
  assert.equal(multiHopCheck.clamped.count, 1)
  assert.ok(multiHopCheck.clamped.bendDur <= 0.5 + 1e-9, `Root bendDur must clamp to next onset 0.5 (got ${multiHopCheck.clamped.bendDur})`)
  assert.ok(multiHopCheck.clamped.tailBends[0].start + multiHopCheck.clamped.tailBends[0].dur <= 1.0 + 1e-9, `Prior tailBend end must clamp to next onset 1.0 (got ${multiHopCheck.clamped.tailBends[0].start + multiHopCheck.clamped.tailBends[0].dur})`)
  assert.deepEqual(multiHopCheck.clamped.tailBends[1].points, [[0, 0]])

  assert.deepEqual(err,[])
  console.log('slide test OK')
 } finally{await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,670));process.exitCode=1})
