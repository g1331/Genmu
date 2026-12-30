// Both views use the original GP beat value, even when the player extends the sound.
const ink='#eae3d5',mutedInk='#a9b1b8',rust='#ffbf77',mint='#8adbc9'
const noteValues=[1,2,4,8,16,32,64,128,256],names27=['全','二分','四分','八分','十六分','三十二分','六十四分','一百二十八分','二百五十六分']
function svgNode(parent,tag,attrs,text){
 let e=document.createElementNS('http://www.w3.org/2000/svg',tag)
 for(let [k,v] of Object.entries(attrs))e.setAttribute(k,v)
 if(text!=null)e.textContent=text
 if(parent)parent.append(e)
 return e
}
function path27(g,d,color=ink,w=1.4){return svgNode(g,'path',{d,stroke:color,'stroke-width':w,'stroke-linejoin':'round','stroke-linecap':'round',fill:'none'})}
function text27(g,x,y,t,c=ink,size=12,anchor='middle',bold=500){
 return svgNode(g,'text',{x,y,fill:c,'text-anchor':anchor,'font-size':size,'font-weight':bold},t)
}
function inferredValue(len){
 let best={den:4,dots:0,err:Infinity}
 for(let den of noteValues)for(let dots=0;dots<3;dots++){
  let err=Math.abs(3840/den*(2-2**(-dots))-len)
  if(err<best.err)best={den,dots,err}
 }
 return best
}
function hasPitch(c){return c?.f.some(n=>n!=null)}
function scoreBeats(b){
 const {beats,gaps}=inspectRhythm(b)
 const byTime=beats.map(r=>({...r,rest:!!r.rest&&!hasPitch(b.cols[r.x]),tie:!!r.tie&&!hasPitch(b.cols[r.x]),flags:Math.max(0,Math.log2(r.den)-2)}))
 for(const [x,end] of gaps)byTime.push({x,len:end-x,den:4,dots:0,flags:0,missing:true})
 return byTime.sort((a,b)=>a.x-b.x)
}
function rest27(g,x,y,d){
 let k=svgNode(g,'g',{transform:'translate('+x+' '+y+')','data-rest':d}),c=rust
 if(d<=2){
  path27(k,'M-8 0H8',c,1)
  svgNode(k,'rect',{x:-5,y:d===1?0:-5,width:10,height:5,fill:c})
 }else if(d===4){
  svgNode(k,'path',{d:'M-4 -12 L4 -4 Q-2 0 3 5 Q-4 3 -1 11 Q-10 3 0 2 L-4 -3 L0 -7Z',fill:c})
 }else{
  let n=Math.log2(d)-2,top=-3*(n-1)
  path27(k,'M'+(4+n)+' '+(top-5)+' L-1 '+(top+n*6+1),c,1.65)
  for(let l=0;l<n;l++){
   let dx=-l*1.65,dy=top+l*6-3
   path27(k,'M'+(dx-3)+' '+dy+' q4 3 8 -2',c,1.35)
   svgNode(k,'circle',{cx:dx-3,cy:dy-1,r:2.12,fill:c})
  }
 }
}
function rhythm27(g,b,evs,y){
 let group=3840/b.d*(b.n>3&&b.n%3===0&&b.d===8?3:1)
 const connected=(p,q,level)=>p&&q&&!p.rest&&!q.rest&&Math.min(p.flags,q.flags)>=level&&Math.floor(p.x/group)===Math.floor(q.x/group)
 for(let [j,e] of evs.entries()){
  let x=e.cx,h=y+25,pre=evs[j-1],post=evs[j+1],c=e.tie?mint:ink
  let groupNode=svgNode(g,'g',{'data-time':e.x,'data-duration':e.den})
  if(e.missing){
    text27(groupNode,x,y+19,'缺','#ff9984',11,'middle',600)
    continue
   }
   let title=(e.tuplet?e.tuplet+' 连音 · ':'')+(e.tie?'延音线 · ':'')+(e.dots===2?'复附点':e.dots?'附点':'')+names27[noteValues.indexOf(e.den)]+(e.rest?'休止符':'音符')
  svgNode(groupNode,'title',{},title)
  if(e.rest)rest27(groupNode,x,y+15,e.den)
  else{
   if(e.den!==1)path27(groupNode,'M'+(x+3.7)+' '+y+'V'+(h-1),c,1.3)
   svgNode(groupNode,'ellipse',{cx:x,cy:h,rx:4.3,ry:2.95,transform:'rotate(-19 '+x+' '+h+')',stroke:c,'stroke-width':1.1,fill:e.den<=2?'none':c})
   if(e.tie)path27(groupNode,'M'+(pre?pre.cx+3:x-14)+' '+(h+4)+' Q'+((pre?.cx??x-14)+x)/2+' '+(h+10)+' '+(x-2)+' '+(h+4),mint,1.6)
   for(let layer=1;layer<=e.flags;layer++){
    let ay=y+1.2+(layer-1)*5,ax=x+3.7
    if(connected(e,post,layer))path27(groupNode,'M'+ax+' '+ay+'H'+(post.cx+3.7),c,2.7)
    else if(!connected(pre,e,layer)){
     if(connected(pre,e,1)||connected(e,post,1))path27(groupNode,'M'+ax+' '+ay+'h'+(connected(e,post,1)?7:-7),c,2.7)
     else path27(groupNode,'M'+ax+' '+ay+' c0 5 9 6 6 13',c,1.95)
    }
   }
  }
  for(let d=0;d<e.dots;d++)svgNode(groupNode,'circle',{cx:x+7+d*3.5,cy:e.rest?y+16:h-1,r:1.55,fill:e.rest?rust:c})
  if(e.tuplet>1&&(!pre||pre.tuplet!==e.tuplet||Math.floor(e.x/group)!==Math.floor(pre.x/group))){
   let last=evs[Math.min(j+e.tuplet-1,evs.length-1)]
   text27(groupNode,(x+last.cx)/2,y-3,e.tuplet,mint,10)
  }
 }
}
function label27(b,i){
 let n=parts.findLast(p=>p.begin<=i)
 let section=n?.label||'曲谱';if(section.length>12)section=section.slice(0,11)+'…'
 return (b.section?section+'   ':'')+'第 '+(i+1)+' 小节'+(b.source&&b.source!==i+1?'  ·  GP '+b.source:'')+(b.guide?'  ·  示范 '+b.guide:'')
}
function barTitle27(g,b,i,left,right){
 let label=label27(b,i),space=right-left
 let cap=b.ending?'第 '+b.ending+' 房':b.repeatEnd?'反复 ×'+b.repeatEnd:b.repeatStart?'起反复':''
 let title=space<206?label.split('  ·')[0]:label
 text27(g,left+8,15,title,rust,12,'start',650)
 if(space>135)text27(g,left+Math.min(space-37,Math.max(102,title.length*7+12)),15,b.n+'/'+b.d,mutedInk,12,'start',600)
 const issue=inspectRhythm(b).message
 if(issue&&space>180)text27(g,right-9,15,issue,'#ff9984',11,'end',600)
 else if(cap&&space>227)text27(g,right-9,15,cap,mint,11,'end',600)
 if(b.ending)path27(g,'M'+(left+2)+' 21 V2 H'+(right-2),mint,.8)
}
function editMeter27(){
 const grid=$('grid')
 grid.querySelector('.metricLayer')?.remove()
 if(!grid.offsetWidth)return
 const bounds=grid.getBoundingClientRect(),width=grid.scrollWidth
 let svg=svgNode(grid,'svg',{class:'metricLayer',width,height:65})
 for(let i=page();i<Math.min(page()+barsInView,project.bars.length);i++){
  const b=project.bars[i],evs=scoreBeats(b)
  for(let e of evs){let cell=$('c'+i+'_'+e.x);if(!cell)continue
   let r=cell.getBoundingClientRect();e.cx=r.left+r.width/2-bounds.left
  }
  const first=$('c'+i+'_0'),next=$('c'+(i+1)+'_0')
  if(!first)continue
  const l=first.getBoundingClientRect().left-bounds.left,r=next?next.getBoundingClientRect().left-bounds.left:width
  barTitle27(svg,b,i,l,r)
  path27(svg,'M'+l+' 20V65','#62696b',1.2)
  rhythm27(svg,b,evs.filter(e=>Number.isFinite(e.cx)),28)
 }
}
function mark27(c,b,x){
 let a=[]
 if(c?.neckVib)a.push('颈揉')
 if(c?.roll)a.push((c.mode==='up'?'↑':'↓')+'轮'+c.roll)
 else if(c?.tapH)a.push('TH'+(Math.max(0,...c.f.filter((v,s)=>c.fx?.[s]?.tapH))||''))
 else if(Object.values(c?.fx||{}).some(f=>f.harmonicType===2))a.push('A.H.')
 else if(Object.values(c?.fx||{}).some(f=>f.verifyNode))a.push('◇?')
 else if(c?.rightTap)a.push('RHT')
 else if(c?.am)a.push('AM'+(c.mode==='down'?'↓':c.mode==='up'?'↑':''))
 else if(boardStroke(c))a.push('板拍')
 else if(c?.returnStyle==='light'&&isDeadStroke(c))a.push(c.mode==='up'?'轻↑':'轻↓')
 else if(hasMute(c))a.push((c.mode==='up'?'↑':c.mode==='down'?'↓':'')+'闷')
 else if(c?.slap)a.push('拍')
 else if(c?.mode==='down'||c?.mode==='up')a.push(c.mode==='down'?'↓':'↑')
 else if(Object.values(c?.fx||{}).some(f=>f.link==='tap'))a.push('L.H.')
 if(b.hits?.some(h=>h[0]===x))a.push(b.annotations?.[x]?.includes('Hit')?'击':b.hits.some(h=>h[0]===x&&h[2]==='pm')||project.pmBass?'PM':'●')
 return a
}
let bookCurrent=null,bookWidth=0
function bar27(g,i,b,L,W){
 const evs=scoreBeats(b),R=L+W,base=85,h=19
 const items=evs.map(e=>({...e,c:b.cols[e.x]}))
 const weights=items.map(e=>Math.max(.92,Math.min(2.55,Math.sqrt(e.len/240))))
 let total=weights.reduce((a,z)=>a+z,0),walk=L+20,step=(W-31)/total
 for(let [j,e] of items.entries()){e.cx=walk;walk+=step*weights[j]}
 let bar=svgNode(g,'g',{'data-measure':i})
 barTitle27(bar,b,i,L,R)
 for(let s=0;s<6;s++)path27(bar,'M'+L+' '+(base+s*h)+'H'+R,'#53595a',1)
 for(let [x,rep,sign] of [[L,b.repeatStart,1],[R,b.repeatEnd,-1]]){
  path27(bar,'M'+x+' '+base+'v'+(5*h),'#818686',rep?2.8:1)
  if(rep){
   path27(bar,'M'+(x+4*sign)+' '+base+'v'+(5*h),ink,1)
   for(let k of [2,3])svgNode(bar,'circle',{cx:x+8*sign,cy:base+h*k-5,r:1.6,fill:ink})
  }
 }
 rhythm27(bar,b,items,30)
 for(let [j,e] of items.entries()){
  let x=e.cx,c=e.c
  const cell=svgNode(bar,'g',{class:'beatSpot',id:'beat-'+i+'-'+e.x,'data-jump':i+','+e.x})
  let beatUnit=3840/b.d,beatNo=Math.floor(e.x/beatUnit)+1
  svgNode(cell,'title',{},e.missing?'未填时值 · 点击定位':label27(b,i)+' · 第 '+beatNo+' 拍 · '+(e.dots?'附点':'')+names27[noteValues.indexOf(e.den)]+(e.rest?'休止符':'音符')+' · 点击定位')
  let start=j?(x+items[j-1].cx)/2:L+1,end=j+1<items.length?(x+items[j+1].cx)/2:R-1
  svgNode(cell,'rect',{x:start,y:21,width:end-start,height:195,rx:4,class:'target'})
  if(e.x%beatUnit===0)text27(cell,x,72,beatNo,mutedInk,10,'middle',600)
  if(e.rest)text27(cell,x,138,'休',rust,11)
  for(let s=0;s<6;s++){
   if(c?.f[s]==null)continue
   let fx=c.fx?.[s]||{},y=base+s*h
   if(boardStroke(c)){
    let top=c.f.findIndex(m=>m!=null),bottom=c.f.findLastIndex(m=>m!=null)
    if(s===top){
     const a=base+top*h-6,z=base+bottom*h+6,u=x-5,v=x+5
     svgNode(cell,'rect',{x:u,y:a,width:10,height:z-a,fill:'#202324',stroke:rust,'stroke-width':1.5,'data-board':true})
     path27(cell,'M'+u+' '+a+'L'+v+' '+z+'M'+v+' '+a+'L'+u+' '+z,rust,1.6)
    }
    continue
   }
   let t=fx.dead?'×':String(fx.touch??c.f[s]),col=c?.returnStyle==='light'?'#a8bbb9':fx.pitch!=null?rust:fx.accent<0?'#aeb7be':ink
   const txt=text27(cell,x,y+5,t,col,15,'middle',650)
   txt.setAttribute('class','fretInk')
   if(['auto','light','grit'].includes(fx.buzzMode)&&!fx.dead&&!fx.glideIn&&fx.pitch==null)text27(cell,x-9,y-5,'B',rust,9)
   if(fx.pitch!=null)text27(cell,x+8,y-4,'◇',rust,9)
   if(fx.entry)text27(cell,x-12,y-3,fx.entry<0?'↗':'↘',rust,11)
   if(fx.vib&&!c.neckVib)text27(cell,x,y-7,'∿',rust,15)
   let n=stringNote(i,e.x,s),r=nearby(n,1),type=linkType(n,r)
   if(fx.glideIn||fx.link==='hammer'||fx.link==='pull'){
    let prev=nearby(n,-1)
    if(prev&&prev.i!==i){
     path27(cell,'M'+(L+2)+' '+(y-8)+' Q'+(x-11)+' '+(y-12)+' '+(x-5)+' '+(y-3),fx.glideIn?'#9ecbff':mint,1.2)
    }
   }
   if(!type)continue
   let next=items.find(a=>a.x===r?.x&&r?.i===i)
   let x2=next?next.cx:R-3
   if(fx.slide){
    let dir=fx.slide>0?1:-1
    if(fx.exit)x2=Math.min(x+27,R)
    path27(cell,'M'+(x+6)+' '+(y+dir*4)+' L'+Math.max(x+12,x2-6)+' '+(y-dir*4),'#9ecbff',1.6)
    if(!s||!Object.keys(c.fx).some(k=>+k<s&&c.fx[k].slide)){
     if(fx.slideLegato&&!fx.exit)path27(cell,'M'+(x+2)+' '+(y-7)+' Q'+((x+x2)/2)+' '+(y-15)+' '+(x2-2)+' '+(y-7),'#9ecbff',1.25)
     const lbl=text27(cell,(x+x2)/2,y-(fx.slideLegato?12:6),fx.exit?(fx.slide>0?'↗':'↘'):fx.slideLegato?'S':'S·','#b3d4fa',9)
     lbl.setAttribute('class','arcInk')
    }
   }else{
    path27(cell,'M'+(x+4)+' '+(y-5)+' Q'+((x+x2)/2)+' '+(y-15)+' '+(x2-4)+' '+(y-5),mint,1.25)
    let name=text27(cell,(x+x2)/2,y-6,type==='hammer'?'H':'P',mint,10,'middle',600)
    name.setAttribute('class','arcInk')
   }
  }
  mark27(c,b,e.x).forEach((t,k)=>text27(cell,x,198+13*k,t,t==='PM'?mint:rust,11,'middle',600))
 }
}
function drawBook(){
 if(!document.body.classList.contains('reading'))return
 let book=$('scorebook');book.replaceChildren();bookCurrent=null
 let w=bookWidth=Math.floor(book.clientWidth-6),i=0
 while(i<project.bars.length){
  let start=i,list=[],sum=0
  while(i<project.bars.length&&list.length<4){
   let b=project.bars[i],beats=scoreBeats(b)
   let size=Math.max(b.n===1?157:270,36+beats.reduce((v,e)=>v+(b.cols[e.x]?.am?34:Math.max(26,Math.min(50,Math.sqrt(e.len/240)*26))),0))
   if(list.length&&(sum+size>w-36||parts.some(p=>p.begin===i)))break
   list.push([i,b,size]);sum+=size;i++
  }
  let width=Math.max(sum+34,w),holder=document.createElement('div');holder.className='musicLine'
  let svg=svgNode(holder,'svg',{width,height:219,viewBox:'0 0 '+width+' 219',role:'group','aria-label':'第 '+(start+1)+' 至 '+i+' 小节'})
  text27(svg,16,15,String(start+1).padStart(2,'0'),'#889196',11)
  for(let s=0;s<6;s++)text27(svg,14,90+s*19,pitch(project.tuning[s]),mutedInk,11)
  let x=31
  for(let [idx,b,size] of list){
   let span=(width-35)*size/sum
   bar27(svg,idx,b,x,span);x+=span
  }
  if(list.length===1&&width>w+3)holder.classList.add('panLine')
  book.append(holder)
 }
 bookFollow(true)
}
function bookFollow(force=false){
 if(!document.body.classList.contains('reading'))return
 let bar=project.bars[pos.i],beats=scoreBeats(bar)
 let entry=beats.findLast(k=>k.x<=pos.x),el=$('beat-'+pos.i+'-'+(entry?.x||0))
 if(!el||(!force&&bookCurrent===el))return
 bookCurrent?.classList.remove('cursor');bookCurrent=el;el.classList.add('cursor')
 const book=$('scorebook'),line=el.closest('.musicLine')
 let br=book.getBoundingClientRect(),lr=line.getBoundingClientRect(),er=el.getBoundingClientRect()
 if(force||lr.top<br.top-1||lr.bottom>br.bottom+2)book.scrollTop+=lr.top-br.top-2
 if(er.right>lr.right||er.left<lr.left)line.scrollLeft+=er.left-lr.left-30
}
function bindBook(){
 $('reading').onclick=()=>{
  if(document.body.classList.contains('showcasing'))window.setShowcaseView?.(false)
  let active=document.body.classList.toggle('reading')
  $('editView').setAttribute('aria-pressed',String(!active))
  $('reading').setAttribute('aria-pressed',String(active))
  if(active)drawBook()
  else{drawGrid();paintNeck()}
 }
 $('scorebook').onclick=e=>{
  const t=e.target.closest('[data-jump]')
  if(!t)return
  let [i,x]=t.dataset.jump.split(',').map(Number)
  jump(i,x)
 }
 $('bookKey').onclick=()=>dialog('读谱说明','<p>上排符头表示节奏，六线谱数字表示品位。符干连一条横杠为八分音符，两条为十六分，三条为三十二分。附点延长一半时值。橙色休止符表示该声部休息，其他弦可按延音标记继续响。</p><p>H 击弦，P 勾弦，S 连滑，S· 滑后重拨，◇ 泛音，TH 拍泛音，PM 掌根击板，AM 指甲打弦。↓ 表示下扫，↑ 表示上扫。不同颜色的弧线区分击勾与延音。方框叉是指板末端与面板同拍，轻↑ 是轻闷扫。小号 B 是弦木里的手动打品标注。</p><p>反复已按播放顺序展开。GP 对应文件中的小节，示范对应慢速视频。导入时读取主要声部的节奏，其他声部合并到同一张六线谱。无时值的旧工程按相邻落点估计。点任意一拍定位，空格播放或暂停。</p>','知道了')
 let ro=new ResizeObserver(()=>{if($('scorebook').clientWidth&&Math.abs(bookWidth+6-$('scorebook').clientWidth)>1)drawBook()})
 ro.observe($('scorebook'))
}
