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
  assert.deepEqual(err,[])
  console.log('25 percussion combinations, monitor, write, cancel and mobile OK')
 }finally{await b.close()}
})().catch(e=>{console.error(e.stack.slice(0,530));process.exitCode=1})
