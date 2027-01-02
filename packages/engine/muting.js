export function pitchedMute(c,s){
 if(c?.f?.[s]==null||c.fx?.[s]?.dead)return false
 return c.mode==='mute'||!!c.fx?.[s]?.mute
}
export function hasMute(c){return c?.f.some((f,s)=>pitchedMute(c,s))}
export function palmPluck(e,ctx,src,env,start,dur,onset){
 const fx=e.fx,pressure=fx.pressure,bright=fx.pickEdge
 const hz=440*2**((e.midiOpen+e.f-69)/12)
 // Contact does not erase the initial pick. Upper modes lose energy faster than the lowest mode.
 const lp=ctx.createBiquadFilter(),body=ctx.createBiquadFilter()
 lp.type='lowpass';lp.Q.value=.59
 lp.frequency.setValueAtTime(3600+3900*bright-1300*pressure,start)
 lp.frequency.setTargetAtTime(Math.max(1.48*hz,750+740*bright-410*pressure),start+.011,.022)
 body.type='peaking';body.frequency.value=hz;body.Q.value=1.35;body.gain.value=.85+1.22*pressure
 if(fx.wood228AmPalm){
  const nailPk=ctx.createBiquadFilter()
  nailPk.type='peaking';nailPk.frequency.value=fx.nearBridge?3100:2450;nailPk.Q.value=1.1
  nailPk.gain.setValueAtTime(4.2,start)
  nailPk.gain.setTargetAtTime(0,start+.003,.010)
  src.connect(nailPk);nailPk.connect(lp);lp.connect(body);body.connect(env)
 }else{
  src.connect(lp);lp.connect(body);body.connect(env)
 }
 let hold=Math.max(onset,Math.min(dur*.32,.051-.025*pressure+.004*(e.s/5)))
 env.gain.setValueAtTime(e.gain,start+hold)
 env.gain.exponentialRampToValueAtTime(e.gain*(.135-.095*pressure),start+dur)
}