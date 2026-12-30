const assert=require('node:assert/strict')
const {launchBrowser,standaloneUrl}=require('./_browser.cjs')
;(async()=>{
 const b=await launchBrowser(),page=await b.newPage({offline:true})
 try{
  await page.goto(standaloneUrl())
  const test=await page.evaluate(async()=>{
   let p=blank();p.base=p.bpm=124;p.tuning[5]=36;p.bars=[bar()];p.resonate=true;p.withBody=false
   for(let [j,f] of [0,0,3,3,4,4,4,4].entries()){
    const c=p.bars[0].cols[j*480]=column('pick',72)
    c.f[5]=f;c.fx={5:{len:480,force:72}}
    if(j===4)c.fx[5].hold='damp'
    if(j===6)c.fx[5].dead=true
   }
   const q=performanceNotes(p,timing(p)).filter(e=>e.s===5)
   await Promise.all(q.map(eventAudio))
   return q.map(e=>[e.f,e.fx.repluck?.elapsed||0,e.fx.memory?.reduce((n,[x,y])=>n+x*x+y*y,0)??0,e.damp])
  })
  console.log(test)
  assert.deepEqual(test.map(e=>e[2]>0),[false,true,false,true,false,false,false,false])
  assert(test.every(e=>Number.isFinite(e[2])))
 }finally{await b.close()}
})().catch(e=>{console.error(e.stack.slice(0,500));process.exitCode=1})
