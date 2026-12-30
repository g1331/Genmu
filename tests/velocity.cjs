const fs=require('node:fs'),assert=require('node:assert/strict')
const {launchBrowser,standaloneUrl}=require('./_browser.cjs')
const DUMP=process.argv.includes('--dump')
;(async()=>{
 const b=await launchBrowser(),page=await b.newPage({offline:true})
 try{
  const v=require('../instrument.json').version
  await page.goto(standaloneUrl())
  let results=await page.evaluate(async()=>{
   let out=[]
   for(let bpm of [60,124,180])for(let [s,f,open] of [[0,0,64],[1,7,59],[2,0,55],[3,3,50],[4,0,43],[5,0,36],[5,2,36],[5,3,36],[5,0,37],[5,0,40],[5,8,37]]){
    let p=blank();p.base=p.bpm=bpm;p.bars=[];p.tuning[s]=open;p.resonate=true;p.withBody=false
    let vel=[38,50,62,74,86,98,110,122]
    for(let i=0;i<3;i++){
     const b=bar()
     for(let j=0;j<8;j++){const c=b.cols[j*480]=column('pick',vel[j]);c.f[s]=f;c.fx={[s]:{len:480,force:vel[j]}}}
     p.bars.push(b)
    }
    let tm=timing(p),ee=performanceNotes(p,tm).filter(e=>e.s===s)
    let ctx=new OfflineAudioContext(2,(tm.time+.15)*48000,48000),bus1=bus(ctx,p)
    phraseGain(p,tm,bus1,.02,0)
    let buffers=await Promise.all(ee.map(eventAudio));ee.forEach((e,i)=>voice(ctx,bus1,e,buffers[i],.02))
    let signal=(await ctx.startRendering()).getChannelData(0)
    let n=Math.floor(48000*Math.min(.19,30/bpm*.86))
    const sample=(e,i)=>{let at=Math.floor((e.at+.02)*48000),power=0;for(let k=0;k<n;k++)power+=signal[at+k]**2
     return [+e.velocity,+(10*Math.log10(power/n)).toFixed(3),e.id]}
    out.push({bpm,s,f,open,x:ee.map(sample)})
   }
   return out
  })
  if(DUMP){fs.mkdirSync('test-results',{recursive:true});fs.writeFileSync('test-results/velocity-'+v+'.json',JSON.stringify(results))}
  let flips=0,steps=0,worst=0
  for(let r of results){
   let n=0
   for(let [i,[level,db,id]] of r.x.entries())if(i%8){steps++;assert(Number.isFinite(db));let delta=db-r.x[i-1][1];if(delta<0){flips++;n++};worst=Math.min(delta,worst)}
   if(n>=3)console.log(v,r.bpm,r.s,r.f,r.open,n)
  }
  console.log(v,steps,flips,worst);assert(steps===693&&worst> -1&&flips<=8)
 }finally{await b.close()}
})().catch(e=>{console.error(e.stack.slice(0,330));process.exitCode=1})
