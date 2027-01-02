// Pure zero-DOM note-link helpers.
// Keep the GP convention: a slide belongs to its source and H/P to its arrival.
function _linksProject(proj){
 return proj!==undefined?proj:(typeof project!=='undefined'?project:null)
}
function _linksTiming(timeMap,proj){
 if(timeMap!==undefined)return timeMap
 if(typeof tm!=='undefined'&&tm)return tm
 const p=_linksProject(proj)
 return p&&typeof timing==='function'?timing(p):null
}
function stringNote(i,x,s,proj,timeMap){
 const p=_linksProject(proj)
 const c=p?.bars?.[i]?.cols?.[x]
 if(c?.f?.[s]==null)return null
 const clock=_linksTiming(timeMap,p)
 const barTick=clock?.bars?.[i]?.tick??0
 return {i,x:+x,s,c,f:c.f[s],fx:c.fx?.[s]||{},t:barTick+(+x)}
}
function nearby(n,d,proj,timeMap){
 if(!n)return null
 const p=_linksProject(proj)
 const bars=p?.bars
 if(!Array.isArray(bars))return null
 for(let i=n.i;i>=0&&i<bars.length;i+=d){
  let ticks=Object.keys(bars[i].cols||{})
  if(d<0)ticks.reverse()
  for(let x of ticks){
   if(i===n.i&&d*(+x-n.x)<=0)continue
   let q=stringNote(i,x,n.s,p,timeMap)
   if(q)return q
  }
 }
 return null
}
function linkType(n,r){
 if(!n||n.fx.dead)return ''
 if(n.fx.exit)return n.fx.slide<0?'outDown':'outUp'
 if(n.fx.slide)return n.fx.slideLegato?'slide':'shift'
 if(r&&!r.fx.dead&&['hammer','pull'].includes(r.fx.link))return r.fx.link
 return ''
}
function dropLink(n,r){
 if(!n)return
 if(n.fx.slide){
  if(!n.fx.exit&&r)delete r.fx.glideIn
  if(n.fx.exit&&n.fx.hold==='lift')delete n.fx.hold
  for(let k of ['slide','slideLegato','motion','travelMs','exit'])delete n.fx[k]
  const old=n.fx.beforeSlide
  if(old){
   for(const k of ['len','short','hold','writtenRing']){
    if(old[k]==null)delete n.fx[k]
    else n.fx[k]=old[k]
   }
   delete n.fx.beforeSlide
  }
 }
 if(r&&['hammer','pull'].includes(r.fx.link)){
  delete r.fx.link;delete r.fx.legato
 }
}
function unlinkCell(s,curPos,proj,timeMap){
 const loc=curPos!==undefined?curPos:(typeof pos!=='undefined'?pos:null)
 if(!loc)return
 let n=stringNote(loc.i,loc.x,s,proj,timeMap)
 if(!n)return
 let left=nearby(n,-1,proj,timeMap)
 if(left&&!left.fx.exit)dropLink(left,n)
 dropLink(n,nearby(n,1,proj,timeMap))
}
