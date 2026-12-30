const {launchBrowser,standaloneUrl}=require('./_browser.cjs')
;(async()=>{
 const b=await launchBrowser(),page=await b.newPage({offline:true})
 try{
  await page.goto(standaloneUrl())
  const x=await page.evaluate(async()=>{
   let reports=[]
   for(let bpm of [60,126,180])for(let tune of [0,-2])for(let hold of ['auto','hold','lift','writtenRing','strict']){
    const p=blank()
    p.base=p.bpm=bpm;p.bars=[bar(),bar()];p.tuning[0]+=tune;p.capo=1
    function add(b,x,s,f,fx){
     const c=p.bars[b].cols[x]??=column('pick',80);c.f[s]=f;c.fx??={};c.fx[s]={len:480,...fx}
    }
    const flags=hold==='writtenRing'||hold==='strict'?{[hold]:true}:{hold}
    add(0,2880,1,12,{pitch:p.tuning[1]+13,harmonicType:1,...flags})
    add(0,3360,0,3,{pitch:p.tuning[0]+16,harmonicType:2,...flags})
    add(1,1440,1,12,{pitch:p.tuning[1]+13,harmonicType:1})
    add(1,1920,0,2,{})
    add(1,2400,5,0,{})
    add(1,2880,5,0,{})
    add(1,3360,4,3,{});add(1,3360,3,2,{});p.bars[1].cols[3360].mode='down'
    const tm=timing(p),evt=performanceNotes(p,tm)
    const str=evt.filter(e=>e.s<6),a=str[0],h=str[1],z=str[2]
    if(!a.fx.natural||!h.fx.octaveNode||!Number.isFinite(h.fx.nodeTouch))throw Error('node selection')
    if(hold!=='auto'&&(h.fx.reachRelease||a.fx.touchAt!=null))throw Error('explicit hold overwritten')
    if(hold==='auto'&&(!h.fx.reachRelease||a.fx.touchAt==null||h.end<tm.bars[1].time+.12||h.end>=z.at))throw Error('reach '+[bpm,tune,h.end,z.at,h.fx.reachRelease,a.fx.touchAt,a.at,h.at,a.notatedEnd])
    if(hold==='lift'&&h.end>tm.bars[1].time+.001)throw Error('lift')
    if(str.filter(e=>e.s===5).some(e=>!e.fx.thumbFilter)||str.some(e=>e.sweep&&e.fx.thumbFilter))throw Error('thumb')
    if(evt.some(e=>e.fx.texture&&e.beat<str[6].beat&&e.beat>=str[4].beat))throw Error('extra brush')
    if(!evt.some(e=>e.fx.texture&&e.beat===str[6].beat))throw Error('missing sweep contact')
    if(hold==='auto'){
     const ctx=new OfflineAudioContext(1,Math.ceil((tm.time+.3)*48000),48000),mix=bus(ctx,p)
     const buffers=await Promise.all(evt.map(eventAudio))
     evt.forEach((e,i)=>voice(ctx,mix,e,buffers[i],.02))
     const y=(await ctx.startRendering()).getChannelData(0)
     let f=440*2**((h.fx.pitch-69)/12)
     let top=0,pitch=0
     for(let k=-18;k<=18;k++){
      let re=0,im=0
      for(let i=0;i<9530;i++){
       let u=i*2*Math.PI*(f+k)/48000,x=y[Math.round((h.at+.071)*48000)+i]*Math.sin(i*Math.PI/9530)**2
       re+=x*Math.cos(u);im+=x*Math.sin(u)
      }
      if(re*re+im*im>top){top=re*re+im*im;pitch=f+k}
     }
     if(!y.every(Number.isFinite)||Math.abs(pitch-f)>4||!top)throw Error('pitch '+pitch+' '+f)
     reports.push([bpm,tune,+f.toFixed(2),+pitch.toFixed(2),+(h.end-h.at).toFixed(3)])
    }
   }
   return reports
  })
  console.log('30 fixtures passed, 6 renders',x)
 }finally{await b.close()}
})().catch(e=>{console.error(e.stack.slice(0,400));process.exitCode=1})


